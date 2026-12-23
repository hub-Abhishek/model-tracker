/**
 * One static page per tracked model, plus an index.
 *
 * Why these exist: the fit engine answers "what runs on my machine", but the
 * question people arrive from a search engine with is "will <model> run on
 * <my card>". A page per model answers that without JavaScript, is linkable,
 * and is how a project like this gets found at all.
 *
 * Every figure is derived from the dataset at build time. Where something has
 * not been measured the page says so explicitly — a blank cell and a bad score
 * must never look the same.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import {
  BENCHMARKS, DEVICES, EFFECTIVE_CONTEXT, MODELS, PROFILES, RATINGS, RATING_SOURCES,
  getDevice, getEngine, getEffectiveContext, getRatingSource,
} from '../src/core/data.js';
import { QUANTS, getQuant } from '../src/core/quants.js';
import { bestQuantFor, computeFit, formatContext, usabilityBand } from '../src/core/fit.js';
import { formatBytes, kvCacheBytes, weightBytes } from '../src/core/memory.js';
import { rollup } from '../src/core/ratings.js';
import { matchProfile } from '../src/core/profiles.js';
import { DIMENSION_LABELS, type Dimension, type TrackedModel } from '../src/core/types.js';
import { empty, esc, shell } from './shell.js';

/** A spread of real machines rather than every device: readable beats complete. */
const REFERENCE_DEVICES = [
  'apple-m1-8gb', 'apple-m4-16gb', 'apple-m4-pro-48gb', 'apple-m4-max-128gb',
  'rtx-3060-12gb', 'rtx-4060-ti-16gb', 'rtx-3090-24gb', 'rtx-4090-24gb',
  'rtx-5090-32gb', 'cpu-ddr5-6000-32gb',
];

const SHOWN_QUANTS = ['q8_0', 'q6_k', 'q5_k_m', 'q4_k_m', 'iq4_xs', 'q3_k_m'];
const REFERENCE_CONTEXT = 8192;
const CONTEXT_MAP = new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c]));

const VERDICT_LABEL: Record<string, string> = {
  comfortable: 'Comfortable', tight: 'Tight', offload: 'Offloads', 'wont-run': 'Will not run',
};

function engineFor(deviceId: string) {
  const d = getDevice(deviceId);
  return getEngine(
    d.vendor === 'apple' ? 'llama-cpp-metal' : d.kind === 'cpu' ? 'llama-cpp-cpu' : 'llama-cpp-cuda',
  );
}

const billions = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 2 : 1)}B`;

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function factTiles(m: TrackedModel): string {
  const ec = CONTEXT_MAP.get(m.id);
  const attn = m.arch.attention;
  const tiles: [string, string, string?][] = [
    ['Parameters', billions(m.arch.params), m.isMoe ? `${billions(m.arch.activeParams)} active per token` : 'dense'],
    ['Context (config)', formatContext(m.arch.maxContext), 'max_position_embeddings'],
    [
      'Context (measured)',
      ec ? `${ec.effectiveBound === 'at-least' ? '≥' : ''}${formatContext(ec.effectiveTokens)}` : 'not measured',
      ec
        ? `RULER${ec.selfReported ? ', vendor-reported' : ''}${
            ec.needsRopeScaling ? ', needs rope scaling' : ''
          }`
        : 'no source has tested this model',
    ],
    ['Q4_K_M weights', formatBytes(weightBytes(m.arch, getQuant('q4_k_m'))), 'before any KV cache'],
    [
      'Attention',
      attn && attn.swaLayers > 0 ? `${attn.fullLayers} global + ${attn.swaLayers} windowed` : `${m.arch.layers} global`,
      attn && attn.swaLayers > 0 ? `${formatContext(attn.window)} window — much cheaper at long context` : `${m.arch.kvHeads} of ${m.arch.attnHeads} heads cached (GQA)`,
    ],
    ['Licence', m.license.spdx, m.license.commercialUse === 'yes' ? 'commercial use, no conditions' : `commercial use: ${m.license.commercialUse}`],
  ];
  return `<dl class="tiles">${tiles
    .map(
      ([k, v, sub]) => `<div class="tile"><dt>${esc(k)}</dt><dd>${esc(v)}</dd>${
        sub ? `<div class="sub">${esc(sub)}</div>` : ''
      }</div>`,
    )
    .join('')}</dl>`;
}

function runTable(m: TrackedModel): string {
  const rows = REFERENCE_DEVICES.map((id) => {
    const device = getDevice(id);
    const engine = engineFor(id);
    const ec = CONTEXT_MAP.get(m.id)?.effectiveTokens;
    const rec = bestQuantFor(m.arch, QUANTS, device, engine, REFERENCE_CONTEXT);
    const quant = rec?.quant ?? getQuant('q4_k_m');
    const fit = rec?.fit ?? computeFit({
      arch: m.arch, quant, device, engine, context: REFERENCE_CONTEXT,
      ...(ec !== undefined ? { effectiveContext: ec } : {}),
    });
    const runs = fit.verdict !== 'wont-run';
    return `<tr>
  <td>${esc(device.name)}</td>
  <td>${rec ? esc(quant.label) : '<span class="muted">none fits</span>'}</td>
  <td>${esc(formatBytes(fit.memory.total))}</td>
  <td><span class="v v-${fit.verdict}">${esc(VERDICT_LABEL[fit.verdict] ?? fit.verdict)}</span></td>
  <td class="n">${runs ? fit.speed.decodeTps.toFixed(0) : '—'}</td>
  <td class="muted">${
    !runs
      ? ''
      : fit.speed.beyondValidatedRange
        ? '<span class="badge warn">unvalidated</span>'
        : esc(usabilityBand(fit.speed.decodeTps))
  }</td>
  <td class="n">${runs ? esc(formatContext(fit.maxContextInMemory)) : '—'}</td>
</tr>`;
  }).join('\n');

  return `<table class="map">
<thead><tr>
  <th>Device</th><th>Best quant</th><th>Needs</th><th>Fit</th>
  <th class="n">Tok/s</th><th>Feel</th><th class="n">Max context</th>
</tr></thead>
<tbody>${rows}</tbody>
</table>
<p class="note">At ${formatContext(REFERENCE_CONTEXT)} context, f16 KV cache, llama.cpp. &ldquo;Best quant&rdquo;
is the cheapest option in the highest quality tier that fits. Speed is modelled from device
bandwidth, not measured, and runs optimistic on large GPUs. A row marked
<span class="badge warn">unvalidated</span> is past the range the model holds for: decode is
treated as bandwidth-bound, which stops being true for very small models, where per-token
overhead takes over and is not modelled.</p>`;
}

function memoryTables(m: TrackedModel): string {
  const quantRows = SHOWN_QUANTS.map((id) => {
    const q = getQuant(id);
    return `<tr><td>${esc(q.label)}</td><td class="n">${esc(formatBytes(weightBytes(m.arch, q)))}</td><td class="muted">${esc(q.qualityTier)}</td></tr>`;
  }).join('');

  const contexts = [2048, 8192, 32768, 65536, 131072].filter((c) => c <= m.arch.maxContext);
  if (!contexts.includes(m.arch.maxContext)) contexts.push(m.arch.maxContext);
  const ctxRows = contexts
    .map(
      (c) => `<tr><td>${esc(formatContext(c))}</td>
<td class="n">${esc(formatBytes(kvCacheBytes(m.arch, c, 'f16')))}</td>
<td class="n">${esc(formatBytes(kvCacheBytes(m.arch, c, 'q8_0')))}</td></tr>`,
    )
    .join('');

  return `<div class="two-col">
<div>
<h3>Weights by quantisation</h3>
<table class="map"><thead><tr><th>Quant</th><th class="n">Size</th><th>Quality</th></tr></thead>
<tbody>${quantRows}</tbody></table>
</div>
<div>
<h3>KV cache by context</h3>
<table class="map"><thead><tr><th>Context</th><th class="n">f16</th><th class="n">q8_0</th></tr></thead>
<tbody>${ctxRows}</tbody></table>
<p class="note">Add the cache to the weights. Quantising the cache to q8_0 roughly halves it
at little quality cost, and is usually the cheapest way to make a long context fit.</p>
</div>
</div>`;
}

function ratingsSection(m: TrackedModel): string {
  const rolls = rollup(m.id, RATINGS, RATING_SOURCES, { independentOnly: false });
  if (!rolls.length) {
    return empty(
      'No published scores yet.',
      'No source in our registry has tested this model. That means unrated, not poor — see the benchmark guide for why coverage of small open models is thin.',
    );
  }

  const blocks = rolls
    .map((r) => {
      const rows = r.raw
        .map((x) => {
          const src = getRatingSource(x.sourceId);
          const bench = BENCHMARKS.find((b) => b.name === x.benchmark || x.benchmark.startsWith(b.name));
          const vendor = RATINGS.some(
            (rr) => rr.modelId === m.id && rr.benchmark === x.benchmark && rr.selfReported,
          );
          return `<tr>
  <td>${bench ? `<a href="../learn/benchmarks.html#${bench.id}">${esc(x.benchmark)}</a>` : esc(x.benchmark)}</td>
  <td class="n">${x.score}${x.scale.kind === 'elo' ? '' : '%'}</td>
  <td class="muted">${src ? `<a href="${esc(src.url)}">${esc(src.name)}</a>` : esc(x.sourceId)}${
    vendor ? ' <span class="badge warn">vendor-reported</span>' : ''
  }</td>
</tr>`;
        })
        .join('');
      return `<h3>${esc(DIMENSION_LABELS[r.dimension])}</h3>
<table class="map"><tbody>${rows}</tbody></table>`;
    })
    .join('\n');

  const measured = new Set(rolls.map((r) => r.dimension));
  const gaps = (Object.keys(DIMENSION_LABELS) as Dimension[]).filter((d) => !measured.has(d));

  return `${blocks}
<h3>Not measured</h3>
<p class="note">${gaps.map((d) => esc(DIMENSION_LABELS[d])).join(' · ')}</p>
<p class="note">Scores are measured on full-precision weights, so none of them
describes the quantised build you would actually run. Vendor-reported figures are
labelled and excluded from any comparison.</p>`;
}

function tasksSection(m: TrackedModel): string {
  const device = getDevice('rtx-4090-24gb');
  const engine = getEngine('llama-cpp-cuda');
  const rows = PROFILES.map((profile) => {
    const [match] = matchProfile({
      profile, models: [m], device, engine, quant: getQuant('q4_k_m'),
      context: Math.max(REFERENCE_CONTEXT, profile.requires.minContext ?? 0),
      ratings: RATINGS, sources: RATING_SOURCES, effectiveContext: CONTEXT_MAP,
    });
    const ok = match!.verdict !== 'unsuitable';
    return `<tr>
  <td><a href="../learn/tasks.html#${profile.id}">${esc(profile.name)}</a></td>
  <td><span class="v ${ok ? 'v-comfortable' : 'v-wont-run'}">${ok ? 'Meets requirements' : 'No'}</span></td>
  <td class="muted">${esc(ok ? (match!.meets[0] ?? '') : (match!.fails[0] ?? ''))}</td>
</tr>`;
  }).join('\n');

  return `<table class="map">
<thead><tr><th>Task</th><th>On an RTX 4090</th><th>Reason</th></tr></thead>
<tbody>${rows}</tbody></table>
<p class="note">Hard requirements only — tool calling, image input, context the model
supports and the card can hold, and a latency floor. Meeting them is not a judgement
about quality, which mostly has not been measured.</p>`;
}

// ---------------------------------------------------------------------------

function modelPage(m: TrackedModel): string {
  const ec = CONTEXT_MAP.get(m.id);
  const kind = m.isMoe ? `mixture-of-experts, ${billions(m.arch.activeParams)} active` : 'dense';
  const caps = [
    m.capabilities.toolCalling ? 'tool calling' : '',
    m.capabilities.reasoning ? 'reasoning traces' : '',
    m.capabilities.vision ? 'image input' : '',
  ].filter(Boolean);

  const body = `${factTiles(m)}

<h2>Will it run?</h2>
${runTable(m)}

<h2>Memory</h2>
${memoryTables(m)}

<h2>Published scores</h2>
${ratingsSection(m)}

<h2>Suitable tasks</h2>
${tasksSection(m)}

<h2>Details</h2>
<table class="map"><tbody>
<tr><td>Family</td><td>${esc(m.family)}</td></tr>
<tr><td>HuggingFace</td><td><a href="https://huggingface.co/${esc(m.hfRepo)}">${esc(m.hfRepo)}</a></td></tr>
<tr><td>Released</td><td>${esc(m.releasedAt)}</td></tr>
<tr><td>Layers</td><td>${m.arch.layers}</td></tr>
<tr><td>Hidden size</td><td>${m.arch.hiddenSize}</td></tr>
<tr><td>Attention heads</td><td>${m.arch.attnHeads} (${m.arch.kvHeads} KV, head dim ${m.arch.headDim})</td></tr>
<tr><td>Vocabulary</td><td>${m.arch.vocabSize.toLocaleString('en-GB')}</td></tr>
<tr><td>Capabilities</td><td>${caps.length ? esc(caps.join(', ')) : '<span class="muted">text generation only</span>'}</td></tr>
<tr><td>Quantisations seen</td><td>${m.availableQuants.length ? m.availableQuants.map((q) => `<code>${esc(q)}</code>`).join(' ') : '<span class="muted">none found</span>'}</td></tr>
<tr><td>Licence</td><td>${esc(m.license.spdx)}${m.license.restrictions ? ` — ${esc(m.license.restrictions)}` : ''}</td></tr>
<tr><td>Also known as</td><td class="muted">${m.aliases.length ? esc(m.aliases.join(', ')) : '—'}</td></tr>
<tr><td>Data refreshed</td><td>${esc(m.updatedAt)}</td></tr>
</tbody></table>`;

  // Without the rope-scaling clause this reads as nonsense: "advertises 40k,
  // measured usable to 64k". The config ceiling and the tested ceiling are
  // different builds of the same weights.
  const ecLine = ec
    ? ec.needsRopeScaling
      ? ` With rope scaling (YaRN) enabled it reaches ${formatContext(ec.claimedTokens)}, and an independent benchmark measured it usable to ${formatContext(ec.effectiveTokens)} of that${
          ec.selfReported ? ' (vendor-reported)' : ''
        }.`
      : ` An independent benchmark measured it usable to ${formatContext(ec.effectiveTokens)}${
          ec.selfReported ? ' (vendor-reported)' : ''
        }.`
    : '';

  return shell({
    title: m.name,
    path: `models/${m.id}.html`,
    description: `Will ${m.name} run on your machine? Memory needs, best quantisation and estimated speed across 10 GPUs and Macs, plus published benchmark scores.`,
    depth: 1,
    section: 'models',
    wide: true,
    eyebrow: 'Model',
    search: `Hardware requirements and performance estimates for ${m.name}, a ${billions(m.arch.params)} ${kind} open-weight language model. Shows which GPUs and Apple Silicon machines can run it, at what quantisation, how much memory it needs including KV cache, estimated tokens per second, published benchmark scores with sources, and which tasks it meets the requirements for. Licence ${m.license.spdx}.`,
    lede: `${billions(m.arch.params)} parameters, ${esc(kind)}. Advertises ${formatContext(m.arch.maxContext)} context.${ecLine} Licensed ${esc(m.license.spdx)}.`,
    body,
  });
}

function indexPage(): string {
  const rows = [...MODELS]
    .sort((a, b) => a.arch.params - b.arch.params)
    .map((m) => {
      const device = getDevice('rtx-4090-24gb');
      const rec = bestQuantFor(m.arch, QUANTS, device, getEngine('llama-cpp-cuda'), REFERENCE_CONTEXT);
      const ratings = rollup(m.id, RATINGS, RATING_SOURCES, { independentOnly: false });
      const ec = getEffectiveContext(m.id);
      return `<tr>
  <td><a href="./${m.id}.html">${esc(m.name)}</a>${m.isMoe ? ' <span class="badge moe">MoE</span>' : ''}</td>
  <td class="n">${esc(billions(m.arch.params))}</td>
  <td class="n">${esc(formatBytes(weightBytes(m.arch, getQuant('q4_k_m'))))}</td>
  <td class="n">${esc(formatContext(m.arch.maxContext))}</td>
  <td class="n">${ec ? esc(`${ec.effectiveBound === 'at-least' ? '≥' : ''}${formatContext(ec.effectiveTokens)}`) : '<span class="muted">—</span>'}</td>
  <td>${esc(m.license.spdx)}</td>
  <td class="n">${ratings.length ? `${ratings.reduce((n, r) => n + r.raw.length, 0)}` : '<span class="muted">0</span>'}</td>
  <td class="muted">${rec ? esc(rec.quant.label) : 'does not fit'}</td>
</tr>`;
    })
    .join('\n');

  return shell({
    title: 'Models',
    path: 'models/index.html',
    depth: 1,
    section: 'models',
    wide: true,
    eyebrow: 'Reference · generated',
    search: `Every language model tracked by model-tracker, with parameter count, size at Q4 quantisation, advertised and measured context length, licence, how many published benchmark scores we hold, and the quantisation we would recommend. Links to a page per model with per-device hardware requirements.`,
    lede: `${MODELS.length} models, smallest first. Q4 size is weights only — add the KV cache for your context length.`,
    body: `<table class="map">
<thead><tr>
  <th>Model</th><th class="n">Params</th><th class="n">Q4 size</th>
  <th class="n">Context</th><th class="n">Measured</th><th>Licence</th>
  <th class="n">Scores</th><th>On a 4090</th>
</tr></thead>
<tbody>${rows}</tbody></table>
<p class="note">&ldquo;Measured&rdquo; is the effective context an independent benchmark found
usable, where one has tested it; a dash means unmeasured, not unlimited.
&ldquo;Scores&rdquo; counts published benchmark figures we hold, including vendor-reported
ones. Zero means nobody we track has tested it.</p>`,
  });
}

async function main() {
  await mkdir('site/models', { recursive: true });
  for (const m of MODELS) await writeFile(`site/models/${m.id}.html`, modelPage(m));
  await writeFile('site/models/index.html', indexPage());
  console.log(`built ${MODELS.length} model pages + index`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
