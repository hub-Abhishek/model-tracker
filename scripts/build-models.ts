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
import { quantsFor } from '../src/core/builds.js';
import { getQuant } from '../src/core/quants.js';
import { bestQuantFor, computeFit, formatContext, usableMemory } from '../src/core/fit.js';
import { formatBytes, kvCacheBytes, weightBytes } from '../src/core/memory.js';
import { rollup } from '../src/core/ratings.js';
import { matchProfile } from '../src/core/profiles.js';
import { DIMENSION_LABELS, type Device, type Dimension, type TrackedModel } from '../src/core/types.js';
import type { Build } from '../src/web/commands.js';
import { cloudSnippets, computerSnippets, tuneTrl } from '../src/web/commands.js';
import {
  fileSize, fitLine, runOnComputer, snippets, speedStat, stat, tuneOnComputer,
  type PageData, type Row,
} from '../src/web/model-view.js';
import { architecture } from './architecture.js';
import { empty, esc, shell } from './shell.js';

/** The machine a page answers for until the visitor picks theirs. Same as the front page. */
const EXAMPLE_DEVICE = 'apple-m4-16gb';
/** Bigger first: the smaller Pi holds less and runs at the same speed. */
const PI_DEVICES = ['raspberry-pi-5-16gb', 'raspberry-pi-5-8gb'] as const;
/** Cards to size a rented machine by: a common size, then the largest we track. */
const CLOUD_DEVICES = ['rtx-4090-24gb', 'rtx-a6000-48gb'] as const;
/** Below this, usabilityBand calls the speed painful, so suggest something smaller. */
const SLOWEST_WORTH_USING = 5;
const REFERENCE_CONTEXT = 8192;
const CONTEXT_MAP = new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c]));

function engineFor(device: Device) {
  return getEngine(
    device.vendor === 'apple' ? 'llama-cpp-metal' : device.kind === 'cpu' ? 'llama-cpp-cpu' : 'llama-cpp-cuda',
  );
}

const billions = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 2 : 1)}B`;

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

const recommend = (m: TrackedModel, device: Device) =>
  bestQuantFor(m.arch, quantsFor(m), device, engineFor(device), REFERENCE_CONTEXT);

/** The largest smaller model of the same family that fits, and is fast enough. */
function relative(m: TrackedModel, device: Device, minTps = 0): TrackedModel | undefined {
  return MODELS
    .filter((x) => x.family === m.family && x.arch.params < m.arch.params)
    .sort((a, b) => b.arch.params - a.arch.params)
    .find((x) => (recommend(x, device)?.fit.speed.decodeTps ?? -1) >= minTps);
}

function row(m: TrackedModel, device: Device): Row {
  const rec = recommend(m, device);
  // Nothing fits: size the smallest build we would still recommend, so the
  // page can say how far off it is.
  const fit = rec?.fit ?? computeFit({
    arch: m.arch, device, engine: engineFor(device), context: REFERENCE_CONTEXT,
    quant: quantsFor(m)
      .filter((q) => q.family === 'gguf' || q.family === 'native')
      .filter((q) => q.qualityTier !== 'severe')
      .sort((a, b) => a.bitsPerWeight - b.bitsPerWeight)[0] ?? getQuant('q4_k_m'),
  });
  const instead = rec ? undefined : relative(m, device);
  return {
    id: device.id, name: device.name, vendor: device.vendor,
    quant: rec?.quant.id ?? null,
    need: formatBytes(fit.memory.total),
    usable: formatBytes(usableMemory(device)),
    verdict: !rec ? 'no' : fit.verdict === 'comfortable' ? 'comfortable' : 'tight',
    tps: fit.speed.beyondValidatedRange ? null : Math.max(1, Math.round(fit.speed.decodeTps)),
    maxContext: formatContext(Math.min(fit.maxContextInMemory, m.arch.maxContext)),
    ...(instead ? { instead: { id: instead.id, name: instead.name } } : {}),
  };
}

function pageData(m: TrackedModel): PageData {
  return {
    id: m.id, name: m.name, repo: m.hfRepo, gated: m.gated ?? false, mlxRepo: m.mlxRepo,
    builds: Object.fromEntries((m.downloads ?? []).map((d): [string, Build] => [
      d.quant, { label: getQuant(d.quant).label, repo: d.repo, bytes: d.bytes, parts: d.parts },
    ])),
    rows: DEVICES.map((d) => row(m, d)),
  };
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function links(m: TrackedModel): string {
  const files = m.downloads?.length ? mostOffered(m) : undefined;
  return [
    { label: 'Hugging Face', url: `https://huggingface.co/${m.hfRepo}` },
    ...(m.links ?? []),
    ...(files ? [{ label: 'Download files', url: `https://huggingface.co/${files}` }] : []),
  ].map((l) => `<a href="${esc(l.url)}">${esc(l.label)}</a>`).join('\n');
}

/** The repo holding most of the builds we list, which is where to send someone to browse. */
function mostOffered(m: TrackedModel): string | undefined {
  const count = new Map<string, number>();
  for (const d of m.downloads ?? []) count.set(d.repo, (count.get(d.repo) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function machinePicker(): string {
  const groups: [string, (d: Device) => boolean][] = [
    ['Apple Silicon', (d) => d.vendor === 'apple'],
    ['NVIDIA', (d) => d.vendor === 'nvidia'],
    ['AMD', (d) => d.vendor === 'amd'],
    ['Other', (d) => !['apple', 'nvidia', 'amd'].includes(d.vendor)],
  ];
  return `<div class="machine-field js-only"><label for="machine">Your machine</label>
<select id="machine" data-example="${EXAMPLE_DEVICE}"><option value="">Example: ${esc(getDevice(EXAMPLE_DEVICE).name)}</option>${groups
    .map(([label, is]) => `<optgroup label="${label}">${DEVICES.filter(is)
      .map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</optgroup>`)
    .join('')}</select></div>`;
}

interface Place { sub: string; run: string; tune: string }

function cloud(m: TrackedModel): Place {
  const quant = quantsFor(m).find((q) => q.id === m.nativeQuant) ?? getQuant('bf16');
  const context = Math.min(REFERENCE_CONTEXT, m.arch.maxContext);
  const tries = CLOUD_DEVICES.map((id) => {
    const device = getDevice(id);
    return { device, fit: computeFit({ arch: m.arch, quant, device, engine: getEngine('vllm'), context }) };
  });
  const hit = tries.find((t) => t.fit.verdict === 'comfortable' || t.fit.verdict === 'tight');
  const { device, fit } = hit ?? tries[tries.length - 1]!;
  const size = `${Math.round(device.memory / 1024 ** 3)} GB`;
  return {
    sub: hit ? `Rent a card with ${size} and run the full model.` : `Needs more than one ${size} card at full size.`,
    run: `<h2>Run it on a cloud GPU</h2>
<dl class="stats">${stat('Memory needed', formatBytes(fit.memory.total), `${m.nativeQuant ? 'as its makers ship it' : 'full precision'}, ${formatContext(context)} context`)}${
      hit
        ? stat('Card to rent', size, `such as an ${device.name.replace(/ \d+GB$/, '')}`) +
          speedStat(fit.speed.beyondValidatedRange ? null : Math.round(fit.speed.decodeTps), 'tokens a second on that card, estimated')
        : stat('Card to rent', `Over ${size}`, 'larger than any single card we track')
    }</dl>
<p>Any provider that rents the card will do. Open a terminal on the rented machine and start the server below. Shut the machine down when you finish, or you keep paying.</p>
${snippets(cloudSnippets({ repo: m.hfRepo, gated: m.gated ?? false, vision: m.capabilities.vision, context }))}`,
    tune: `<p>We do not calculate the memory this needs yet. Expect more than running it takes.</p>
${snippets([tuneTrl(m.hfRepo, m.id, m.gated ?? false)])}`,
  };
}

function pi(m: TrackedModel, data: PageData): Place {
  const rows = PI_DEVICES.map((id) => data.rows.find((r) => r.id === id)!);
  const best = rows[0]!;
  const build = best.quant ? data.builds[best.quant] : undefined;
  const slow = best.verdict === 'no' || (best.tps !== null && best.tps < SLOWEST_WORTH_USING);
  const better = slow ? relative(m, getDevice(PI_DEVICES[0]), SLOWEST_WORTH_USING) : undefined;
  const betterLine = !slow ? '' : better
    ? `<p><a href="./${better.id}.html">${esc(better.name)}</a> is a better match for a Pi. It is from the same family and much smaller.</p>`
    : `<p><a href="../index.html#device">Find a model that suits a Pi</a> by choosing it as your machine.</p>`;
  const tune = `<p>A Raspberry Pi is not the place to fine-tune a model. Do it on a cloud GPU, then copy the finished model across.</p>
<p class="js-only"><button type="button" class="button" data-go="cloud">Show me the cloud version</button></p>`;
  if (best.verdict === 'no') {
    return {
      sub: 'Too big for any Pi.', tune,
      run: `<h2>Run it on a Raspberry Pi</h2>
<p>It does not fit. It needs ${esc(best.need)}, and a 16GB Raspberry Pi 5 has ${esc(best.usable)} to give.</p>${betterLine}`,
    };
  }
  const small = rows[1]!;
  return {
    sub: slow ? 'It fits a 16GB Pi 5, but slowly.' : 'It runs on a Pi 5.', tune,
    run: `<h2>Run it on a Raspberry Pi</h2>
<dl class="stats">${stat('Memory needed', best.need, `of ${best.usable} usable on a 16GB Pi 5`)}${speedStat(best.tps)}${
      build ? stat('Download', fileSize(build.bytes), `version ${build.label}`) : ''
    }</dl>
<p>${small.verdict === 'no'
      ? 'An 8GB Pi 5 cannot hold it.'
      : small.quant === best.quant
        ? 'An 8GB Pi 5 holds it too, at the same speed.'
        : `An 8GB Pi 5 needs a smaller version, ${esc(getQuant(small.quant!).label)}.`}</p>
${betterLine}
${build ? snippets(computerSnippets(build, { apple: false }).filter((x) => x.label !== 'LM Studio')) : ''}`,
  };
}

function versions(m: TrackedModel, data: PageData): string {
  const builds = (m.downloads ?? []).filter((d) => getQuant(d.quant).qualityTier !== 'severe');
  const versionRows = builds.map((d) => {
    const q = getQuant(d.quant);
    return `<tr><td><a href="https://huggingface.co/${esc(d.repo)}">${esc(q.label)}</a></td><td class="n">${fileSize(d.bytes)}</td><td>${esc(q.qualityTier)}</td><td class="muted">${esc(d.repo.split('/')[0]!)}</td></tr>`;
  }).join('');
  const machineRows = data.rows.map((r) =>
    `<tr><td>${esc(r.name)}</td><td>${r.quant ? esc(getQuant(r.quant).label) : '<span class="muted">none fits</span>'}</td><td class="n">${esc(r.need)}</td><td class="n">${r.verdict === 'no' ? '—' : r.tps ?? '<span class="muted">very fast</span>'}</td></tr>`,
  ).join('');
  return `${versionRows ? `<div class="table-box"><table class="map"><caption>Downloads</caption>
<thead><tr><th>Version</th><th class="n">Download</th><th>Quality</th><th>Made by</th></tr></thead>
<tbody>${versionRows}</tbody></table></div>
<p class="note">Real file sizes, read from Hugging Face. &ldquo;Made by&rdquo; is who published the file, which is often not the model's own maker.</p>` : ''}
<details><summary>How it does on all ${DEVICES.length} machines we track</summary>
<div class="table-box"><table class="map">
<thead><tr><th>Machine</th><th>Version</th><th class="n">Needs</th><th class="n">Tokens a second</th></tr></thead>
<tbody>${machineRows}</tbody></table></div>
<p class="note">At ${formatContext(REFERENCE_CONTEXT)} context, using llama.cpp. Speeds are estimates from each machine's memory bandwidth, not measurements, and run optimistic on large cards.</p></details>
<details><summary>Memory for longer conversations</summary>${contextTable(m)}</details>
<details><summary>Which jobs it can do</summary>${tasksSection(m)}</details>
<details><summary>Technical details</summary>${details(m)}</details>`;
}

function contextTable(m: TrackedModel): string {
  const contexts = [2048, 8192, 32768, 65536, 131072].filter((c) => c <= m.arch.maxContext);
  if (!contexts.includes(m.arch.maxContext)) contexts.push(m.arch.maxContext);
  return `<div class="table-box"><table class="map"><thead><tr><th>Context</th><th class="n">Normal (f16)</th><th class="n">Squeezed (q8_0)</th></tr></thead>
<tbody>${contexts.map((c) => `<tr><td>${esc(formatContext(c))}</td>
<td class="n">${esc(formatBytes(kvCacheBytes(m.arch, c, 'f16')))}</td>
<td class="n">${esc(formatBytes(kvCacheBytes(m.arch, c, 'q8_0')))}</td></tr>`).join('')}</tbody></table></div>
<p class="note">This is the KV cache, which comes on top of the model itself. <a href="../learn/context-costs-memory.html">Why context length costs memory</a></p>`;
}

function videos(m: TrackedModel, tab: 'use' | 'build'): string {
  const list = (m.videos ?? []).filter((v) => v.tab === tab);
  return list.length ? `<section><h2>Watch</h2><div class="videos">${list
    .map((v) => `<a href="${esc(v.url)}"><i aria-hidden="true"></i><span><span>${esc(v.about)}</span><strong>${esc(v.title)}</strong><span>${esc(v.channel)}, YouTube</span></span></a>`)
    .join('')}</div><p class="note">Chosen by title and channel. We have not watched them all.</p></section>` : '';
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

function details(m: TrackedModel): string {
  const caps = capabilities(m);
  return `<table class="map"><tbody>
<tr><td>Family</td><td>${esc(m.family)}</td></tr>
<tr><td>HuggingFace</td><td><a href="https://huggingface.co/${esc(m.hfRepo)}">${esc(m.hfRepo)}</a></td></tr>
<tr><td>Released</td><td>${esc(m.releasedAt)}</td></tr>
<tr><td>Layers</td><td>${m.arch.layers}</td></tr>
<tr><td>Hidden size</td><td>${m.arch.hiddenSize}</td></tr>
<tr><td>Attention heads</td><td>${m.arch.attnHeads} (${m.arch.kvHeads} KV, head dim ${m.arch.headDim})</td></tr>
<tr><td>Vocabulary</td><td>${m.arch.vocabSize.toLocaleString('en-GB')}</td></tr>
<tr><td>Capabilities</td><td>${caps.length ? esc(caps.join(', ')) : '<span class="muted">text generation only</span>'}</td></tr>
<tr><td>Versions seen</td><td>${m.availableQuants.length ? m.availableQuants.map((q) => `<code>${esc(q)}</code>`).join(' ') : '<span class="muted">none found</span>'}</td></tr>
<tr><td>Licence</td><td>${esc(m.license.spdx)}${m.license.restrictions ? ` — ${esc(m.license.restrictions)}` : ''}</td></tr>
<tr><td>Also known as</td><td class="muted">${m.aliases.length ? esc(m.aliases.join(', ')) : '—'}</td></tr>
<tr><td>Data refreshed</td><td>${esc(m.updatedAt)}</td></tr>
</tbody></table>`;
}

const capabilities = (m: TrackedModel): string[] => [
  m.capabilities.reasoning ? 'reasoning' : '',
  m.capabilities.toolCalling ? 'tool use' : '',
  m.capabilities.vision ? 'image input' : '',
].filter(Boolean);

const joinWords = (xs: string[]): string =>
  xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

const LICENCE: Record<string, string> = {
  yes: 'commercial use allowed', conditional: 'commercial use with conditions',
  no: 'no commercial use', unclear: 'commercial use unclear',
};

function modelPage(m: TrackedModel): string {
  const ec = CONTEXT_MAP.get(m.id);
  const kind = m.isMoe ? `mixture-of-experts, ${billions(m.arch.activeParams)} active` : 'dense';
  const caps = joinWords(capabilities(m));
  const data = pageData(m);
  const example = data.rows.find((r) => r.id === EXAMPLE_DEVICE)!;
  const onCloud = cloud(m);
  const onPi = pi(m, data);
  const released = new Date(m.releasedAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  // The config's ceiling and the tested ceiling can be different builds of the
  // same weights, so "advertises 40k, usable to 64k" needs the clause between.
  const contextLine = ec
    ? `<p>${ec.selfReported ? 'Its makers report' : 'An independent test found'} that it stays reliable up to ${ec.effectiveBound === 'at-least' ? 'at least ' : ''}${formatContext(ec.effectiveTokens)} of context on RULER, a long-text test${
        ec.needsRopeScaling ? `. Its normal limit is ${formatContext(m.arch.maxContext)}; going past that needs a setting called rope scaling` : ''
      }.</p>`
    : '';

  const place = (id: string, title: string, sub: string, subId = '') =>
    `<button type="button" data-place-button="${id}" aria-pressed="${id === 'computer'}"><strong>${title}</strong><span${subId ? ` id="${subId}"` : ''}>${esc(sub)}</span></button>`;

  const body = `<nav class="links" aria-label="Elsewhere">
${links(m)}
</nav>

<section class="js-only" aria-labelledby="where-h">
<h2 id="where-h">Where do you want to run it?</h2>
<p class="muted-p">Your choice changes the instructions in both tabs.</p>
<div class="places" role="group" aria-labelledby="where-h">
${place('computer', 'My computer', fitLine(example), 'computer-sub')}
${place('cloud', 'Cloud GPU', onCloud.sub)}
${place('pi', 'Raspberry Pi', onPi.sub)}
</div>
</section>

<div class="tabs js-only" role="tablist" aria-label="About this model">
<button type="button" role="tab" id="tab-use" aria-controls="use" aria-selected="true">Use it</button>
<button type="button" role="tab" id="tab-build" aria-controls="build" aria-selected="false">Build with it</button>
</div>

<div role="tabpanel" id="use" aria-labelledby="tab-use" class="panel">
<section id="run">
<div data-place="computer"><h2>Run it on your computer</h2>
${machinePicker()}
<div id="run-computer" aria-live="polite">${runOnComputer(data, example)}</div></div>
<div data-place="cloud">${onCloud.run}</div>
<div data-place="pi">${onPi.run}</div>
</section>

<section id="how-good"><h2>How good is it?</h2>
${contextLine}
${ratingsSection(m)}
<p><a href="../learn/reading-a-benchmark-score.html">How to read a benchmark score</a></p></section>

<section id="how-its-built"><h2>How it's built</h2>
<p class="muted-p js-only">Select a part to see what it does. Drawn from the model's own config file.</p>
${architecture(m.arch)}</section>

<section id="versions"><h2>Versions and machines</h2>
${versions(m, data)}</section>
${videos(m, 'use')}
</div>

<div role="tabpanel" id="build" aria-labelledby="tab-build" class="panel">
<section id="fine-tune"><h2>Fine-tune it</h2>
<p>Teach it your own examples. This trains a small add-on, called a LoRA, instead of changing the whole model.</p>
<div data-place="computer" id="tune-computer" aria-live="polite">${tuneOnComputer(data, example)}</div>
<div data-place="cloud"><h3 class="nojs-only">On a cloud GPU</h3>${onCloud.tune}</div>
<div data-place="pi"><h3 class="nojs-only">On a Raspberry Pi</h3>${onPi.tune}</div>
</section>
<section id="train"><h2>See how one is trained</h2>
<p>Training a model like this from nothing takes far more than a home machine. The Guide shows how to train a tiny one that works the same way. <a href="../learn/train-your-own.html">Train a tiny model of your own</a></p></section>
${videos(m, 'build')}
</div>
<script type="application/json" id="model-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

  return shell({
    title: m.name,
    path: `models/${m.id}.html`,
    description: `Will ${m.name} run on your machine? How to download and run it, the memory it needs, estimated speed, how it is built, and published scores.`,
    depth: 1,
    section: 'models',
    wide: true,
    crumbs: [{ label: 'All models', href: './index.html' }, { label: m.name }],
    script: 'model.js',
    head: '<link rel="stylesheet" href="../model.css">',
    search: `How to run ${m.name}, a ${billions(m.arch.params)} ${kind} open-weight language model, on your own computer, a cloud GPU or a Raspberry Pi. Commands for Ollama, LM Studio and llama.cpp, which GPUs and Apple Silicon machines can hold it, how much memory it needs, estimated tokens per second, a diagram of its architecture, fine-tuning code, and published benchmark scores with sources. Licence ${m.license.spdx}.`,
    lede: `${billions(m.arch.params)} parameters${m.isMoe ? `, ${billions(m.arch.activeParams)} used per token` : ''}. ${caps ? `${caps[0]!.toUpperCase()}${esc(caps.slice(1))}. ` : ''}Licence: ${esc(m.license.spdx)}, ${LICENCE[m.license.commercialUse]}. Released ${released}.`,
    body,
  });
}

function indexPage(): string {
  const rows = [...MODELS]
    .sort((a, b) => a.arch.params - b.arch.params)
    .map((m) => {
      const device = getDevice('rtx-4090-24gb');
      const rec = bestQuantFor(m.arch, quantsFor(m), device, getEngine('llama-cpp-cuda'), REFERENCE_CONTEXT);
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
