/**
 * Fit engine UI.
 *
 * Lives in src/web rather than site/ because site/ is the deploy root: a
 * TypeScript entry point sitting there would be served as a public file.
 *
 * Imports the same compute core the test suite covers, so the page and
 * `npm test` can never disagree about the numbers.
 */
import {
  DEVICES,
  ENGINES,
  MODELS,
  RATINGS,
  RATING_SOURCES,
  defaultEngineFor,
  getDevice,
  getEngine,
  getRatingSource,
} from '../core/data.js';
import { rollup, summarise } from '../core/ratings.js';
import { EFFECTIVE_CONTEXT, PROFILES, getEffectiveContext, getProfile } from '../core/data.js';
import { matchProfile, uncoveredPriorities, type MatchResult } from '../core/profiles.js';
import { DEFAULT_QUANT_ID, getQuant } from '../core/quants.js';
import { quantsFor } from '../core/builds.js';
import { formatBytes } from '../core/memory.js';
import { bestQuantFor, computeFit, formatContext, usableMemory, usabilityBand } from '../core/fit.js';
import {
  DIMENSION_LABELS,
  type Device,
  type DimensionRollup,
  type Engine,
  type FitResult,
  type KvPrecision,
  type EffectiveContext,
  type Quant,
  type TrackedModel,
} from '../core/types.js';
import { onMachineChanged, rememberMachine, rememberedMachine } from './nav.js';

const CONTEXTS = [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144];

interface Row {
  model: TrackedModel;
  quant: Quant;
  fit: FitResult;
  recommended: boolean;
  /** Context actually used: the request clamped to the model's maximum. */
  ctx: number;
}

/**
 * Per-model rating roll-ups, computed once.
 *
 * Normalisation is relative to the whole tracked set, so it must be done over
 * all ratings at once rather than per row.
 */
/** Measured effective context, by model id. Sparse: most models are unmeasured. */
const CONTEXT = new Map<string, EffectiveContext>(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c]));

const ROLLUPS = new Map<string, DimensionRollup[]>(
  MODELS.map((m) => [m.id, rollup(m.id, RATINGS, RATING_SOURCES)]),
);

const state = {
  deviceId: 'apple-m4-16gb',
  engineId: 'llama-cpp-metal',
  ctxIndex: 2,
  kv: 'f16' as KvPrecision,
  selectedId: 'llama-3.1-8b',
  /** Empty means "no task filter": show everything that runs. */
  profileId: '',
};

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// ---------------------------------------------------------------------------
// Compute
// ---------------------------------------------------------------------------

function context(): number {
  return CONTEXTS[state.ctxIndex] ?? 8192;
}

/**
 * One row per model: the quant we would recommend, or — when nothing fits —
 * Q4_K_M so the row can still show how far over budget it lands. Showing the
 * overshoot is more useful than hiding the model.
 */
/**
 * Task matches for the selected profile, keyed by model id.
 *
 * Returns an empty map when no task is selected, so every call site can treat
 * "no profile" as "no opinion" rather than special-casing it.
 */
function profileMatches(
  device: Device,
  engine: Engine,
  ctx: number,
): Map<string, MatchResult> {
  const profile = state.profileId ? getProfile(state.profileId) : undefined;
  if (!profile) return new Map();
  const matches = matchProfile({
    profile, models: MODELS, device, engine,
    quant: getQuant(DEFAULT_QUANT_ID), context: Math.max(ctx, profile.requires.minContext ?? 0),
    ratings: RATINGS, sources: RATING_SOURCES, effectiveContext: CONTEXT,
  });
  return new Map(matches.map((m) => [m.modelId, m]));
}

function buildRows(device: Device, engine: Engine, ctx: number): Row[] {
  return MODELS.map((model) => {
    // Never size a model for more context than its positional embeddings
    // support: the slider goes to 256k, most models stop at 128k, and showing
    // a footprint for a context the model cannot accept is just a wrong number.
    const c = Math.min(ctx, model.arch.maxContext);
    const eff = CONTEXT.get(model.id)?.effectiveTokens;
    const rec = bestQuantFor(model.arch, quantsFor(model), device, engine, c, state.kv);
    if (rec) return { model, quant: rec.quant, fit: rec.fit, recommended: true, ctx: c };
    const quant = getQuant('q4_k_m');
    return {
      model,
      quant,
      fit: computeFit({
        arch: model.arch, quant, device, engine, context: c, kvPrecision: state.kv,
        ...(eff !== undefined ? { effectiveContext: eff } : {}),
      }),
      recommended: false,
      ctx: c,
    };
  }).sort((a, b) => {
    const runs = (r: Row) => (r.fit.verdict === 'wont-run' ? 0 : 1);
    if (runs(a) !== runs(b)) return runs(b) - runs(a);
    if (!runs(a)) return a.fit.memory.total - b.fit.memory.total;
    return b.fit.speed.decodeTps - a.fit.speed.decodeTps;
  });
}

// ---------------------------------------------------------------------------
// Render: controls
// ---------------------------------------------------------------------------

const VENDOR_LABEL: Record<string, string> = {
  apple: 'Apple Silicon', nvidia: 'NVIDIA', amd: 'AMD', generic: 'CPU only',
  intel: 'Intel', qualcomm: 'Qualcomm',
};

function renderDeviceSelect() {
  const sel = $<HTMLSelectElement>('device');
  const order = ['apple', 'nvidia', 'amd', 'generic', 'intel', 'qualcomm'];
  sel.innerHTML = order
    .filter((v) => DEVICES.some((d) => d.vendor === v))
    .map((v) => {
      const opts = DEVICES.filter((d) => d.vendor === v)
        .map((d) => `<option value="${d.id}">${d.name}</option>`)
        .join('');
      return `<optgroup label="${VENDOR_LABEL[v] ?? v}">${opts}</optgroup>`;
    })
    .join('');
  // Until someone chooses, the results are for an example machine and say so.
  // Preselecting the real entry meant its owner could never choose it: picking
  // the option already selected fires no change event.
  if (!rememberedMachine()) {
    sel.insertAdjacentHTML(
      'afterbegin',
      `<option value="">Example: ${getDevice(state.deviceId).name}</option>`,
    );
  }
  showDevice();
}

/** Point the picker at the current machine, or at the example entry if it is still there. */
function showDevice() {
  const sel = $<HTMLSelectElement>('device');
  sel.value = sel.options[0]?.value === '' ? '' : state.deviceId;
}

function renderEngineSelect(device: Device) {
  const sel = $<HTMLSelectElement>('engine');
  sel.innerHTML = ENGINES.map((e) => `<option value="${e.id}">${e.name}</option>`).join('');
  if (!ENGINES.some((e) => e.id === state.engineId)) state.engineId = defaultEngineFor(device).id;
  sel.value = state.engineId;
}

// ---------------------------------------------------------------------------
// Render: summary tiles
// ---------------------------------------------------------------------------

function renderTiles(device: Device, rows: Row[]) {
  const budget = usableMemory(device);
  const runnable = rows.filter((r) => r.fit.verdict === 'comfortable' || r.fit.verdict === 'tight');
  const top = runnable[0];
  const interactive = runnable.filter((r) => r.fit.speed.decodeTps >= 30).length;

  $('tiles').innerHTML = `
    <div class="tile">
      <dt>Memory budget</dt>
      <dd>${formatBytes(budget).replace(' GB', '')}<span class="unit">GB</span></dd>
      <div class="sub">of ${formatBytes(device.memory)} ${device.kind === 'unified' ? 'unified' : device.kind === 'cpu' ? 'system RAM' : 'VRAM'}</div>
    </div>
    <div class="tile">
      <dt>Bandwidth</dt>
      <dd>${device.bandwidthGBs}<span class="unit">GB/s</span></dd>
      <div class="sub">sets the speed ceiling</div>
    </div>
    <div class="tile">
      <dt>Models that fit</dt>
      <dd>${runnable.length}<span class="unit">of ${rows.length}</span></dd>
      <div class="sub">${interactive} at 30+ tokens/s</div>
    </div>
    <div class="tile">
      <dt>Fastest that fits</dt>
      <dd style="font-size:17px">${top ? top.model.name.replace(/ \(MoE\)/, '') : 'None'}</dd>
      <div class="sub clip">${top ? `${top.quant.label} · ${top.fit.speed.decodeTps.toFixed(0)} tok/s` : 'Try a shorter context'}</div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Render: results table
// ---------------------------------------------------------------------------

const VERDICT_LABEL: Record<string, string> = {
  comfortable: 'Comfortable', tight: 'Tight', offload: 'Offloads', 'wont-run': 'Will not run',
};

function meter(fit: FitResult, budget: Bytes): string {
  const { weights, kvCache, overhead, logits, total } = fit.memory;
  const pct = (total / budget) * 100;
  const scale = Math.min(1, budget / total); // over budget: scale to the track
  const w = (weights / budget) * 100 * scale;
  const k = (kvCache / budget) * 100 * scale;
  const o = ((overhead + logits) / budget) * 100 * scale;

  const over = total > budget
    ? `<span class="over" style="width:${Math.min(60, (1 - budget / total) * 100)}%"></span>` : '';

  return `<div class="meter-cell">
    <div class="meter-top">
      <span class="meter-total">${formatBytes(total)}</span>
      <span class="meter-pct">${pct > 999 ? '>999' : pct.toFixed(0)}% of budget</span>
    </div>
    <div class="track">
      <span class="seg w" style="width:${w.toFixed(2)}%"></span>
      <span class="seg k" style="width:${k.toFixed(2)}%"></span>
      <span class="seg o last" style="width:${o.toFixed(2)}%"></span>
      ${over}
    </div>
  </div>`;
}

type Bytes = number;

/**
 * Ratings cell.
 *
 * A model with no ratings is UNRATED, not bad: it shows a dash and a reason,
 * never a zero or an empty bar that reads as a low score.
 */
function ratingCell(m: TrackedModel): string {
  const rolls = ROLLUPS.get(m.id) ?? [];
  if (!rolls.length) return '<span class="unrated">not yet rated</span>';

  const sum = summarise(rolls);
  const sources = new Set(rolls.flatMap((r) => r.sourceIds)).size;

  // Without a large enough shared benchmark there is no meaningful placing,
  // so show what the sources actually published instead of a bar.
  if (!sum) {
    const first = rolls[0]!.raw[0]!;
    const more = rolls.reduce((n, r) => n + r.raw.length, 0) - 1;
    return `<div class="rating">
      <span class="rraw">${first.score}${first.scale.kind === 'elo' ? '' : '%'} <span class="rraw-b">${first.benchmark}</span></span>
      <span class="rmeta">${more > 0 ? `+${more} more · ` : ''}${sources} source${sources === 1 ? '' : 's'}</span>
    </div>`;
  }

  // The number is shown beside the bar because a relative placing of 0 is a
  // real result — Mistral Nemo genuinely has the worst measured long context
  // of the models tracked here — and a zero-width bar is indistinguishable
  // from no data at all.
  return `<div class="rating">
    <div class="rrow-bar">
      <div class="rbar" title="Placing relative to the other models tracked here, not an absolute score">
        <span class="rfill conf-${sum.confidence}" style="width:${sum.score.toFixed(0)}%"></span>
      </div>
      <span class="rnum">${sum.score.toFixed(0)}</span>
    </div>
    <span class="rmeta">${sum.dimensions} dim · ${sum.sources} source${sum.sources === 1 ? '' : 's'}</span>
  </div>`;
}

function badges(m: TrackedModel): string {
  const out: string[] = [];
  if (m.isMoe) out.push('<span class="badge moe">MoE</span>');
  if (m.capabilities.vision) out.push('<span class="badge">Vision</span>');
  if (m.capabilities.reasoning) out.push('<span class="badge">Reasoning</span>');
  if (m.capabilities.toolCalling) out.push('<span class="badge">Tools</span>');
  const ec = getEffectiveContext(m.id);
  if (ec && ec.effectiveBound !== 'at-least' && ec.effectiveTokens < ec.claimedTokens) {
    out.push(
      `<span class="badge warn" title="RULER measured ${formatContext(ec.effectiveTokens)} usable against ${formatContext(ec.claimedTokens)} advertised${ec.selfReported ? ' (vendor-reported)' : ''}">usable to ${formatContext(ec.effectiveTokens)}</span>`,
    );
  }
  const lic = m.license.commercialUse === 'yes'
    ? m.license.spdx
    : `${m.license.spdx} (conditional)`;
  out.push(`<span class="badge">${lic}</span>`);
  return out.join('');
}

/**
 * Suitability cell for the selected task.
 *
 * Shows the first blocking reason rather than a score, because that is what
 * the reader can act on: "no tool calling" and "too slow on this device" have
 * completely different remedies.
 */
function suitabilityCell(match: MatchResult | undefined): string {
  if (!match) return '';
  if (match.verdict === 'unsuitable') {
    return `<span class="suit bad" title="${match.fails.join(' · ')}">${match.fails[0] ?? 'Unsuitable'}</span>`;
  }
  // Show the actual score, not a badge. "Measured" says evidence exists; the
  // number says whether it is any good, and those are different facts.
  const top = match.evidence[0];
  const detail = top
    ? `${top.benchmark} ${top.score}%${match.evidence.length > 1 ? ` +${match.evidence.length - 1}` : ''}`
    : 'nothing measured for this task';
  return `<span class="suit ${match.verdict}">
    <i class="dot"></i>Meets requirements
    <span class="suit-why">${detail}</span>
  </span>`;
}

function renderRows(rows: Row[], budget: Bytes, matches: Map<string, MatchResult>) {
  $('rows').innerHTML = rows
    .map((r) => {
      const v = r.fit.verdict;
      const tps = v === 'wont-run' ? '—' : r.fit.speed.decodeTps.toFixed(0);
      // An estimate past the engine's validated ceiling is extrapolation, so
      // it is labelled in the cell rather than only in the detail panel.
      const feel = v === 'wont-run'
        ? ''
        : r.fit.speed.beyondValidatedRange
          ? '<abbr title="Beyond the range the speed model is validated for: per-token overhead dominates below roughly 1-2B parameters and is not modelled.">unvalidated</abbr>'
          : usabilityBand(r.fit.speed.decodeTps);
      const params = (r.model.arch.params / 1e9).toFixed(1);
      const active = r.model.isMoe ? ` · ${(r.model.arch.activeParams / 1e9).toFixed(1)}B active` : '';
      return `<tr data-id="${r.model.id}" tabindex="0" role="button"
                  aria-selected="${r.model.id === state.selectedId}">
        <td>
          <span class="m-name">${r.model.name.replace(/ \(MoE\)/, '')}</span>
          <span class="m-meta"><span class="mono">${params}B${active}</span>${badges(r.model)}<a class="m-link" href="./models/${r.model.id}.html">full page</a></span>
        </td>
        <td class="quant">${r.quant.label}${r.recommended ? '' : '<br><span class="feel">none fits</span>'}</td>
        <td>${meter(r.fit, budget)}</td>
        <td><span class="chip ${v}"><i class="dot"></i>${VERDICT_LABEL[v]}</span></td>
        <td class="num"><span class="tps">${tps}</span><span class="feel">${feel}</span></td>
        <td class="rate-cell">${ratingCell(r.model)}</td>
        ${matches.size ? `<td class="suit-cell">${suitabilityCell(matches.get(r.model.id))}</td>` : ''}
      </tr>`;
    })
    .join('');

  for (const tr of Array.from($('rows').querySelectorAll<HTMLElement>('tr'))) {
    const pick = () => { state.selectedId = tr.dataset.id!; render(); };
    tr.addEventListener('click', (e) => {
      // Let the "full page" link navigate instead of selecting the row.
      if ((e.target as HTMLElement).closest('a')) return;
      pick();
    });
    tr.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
        e.preventDefault(); pick();
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Render: detail panel
// ---------------------------------------------------------------------------

function renderDetail(row: Row, device: Device, engine: Engine, ctx: number) {
  const { memory } = row.fit;
  const budget = usableMemory(device);
  $('d-name').textContent = row.model.name.replace(/ \(MoE\)/, '');
  $('d-who').textContent =
    `${row.quant.label} · ${formatContext(ctx)} context · ${engine.name} · ${device.name}`;

  const line = (color: string, label: string, bytes: number) =>
    `<tr><td><span class="k"><i class="swatch" style="background:${color}"></i>${label}</span></td>
         <td>${formatBytes(bytes)}</td></tr>`;

  $('d-brk').innerHTML = [
    line('var(--series-weights)', 'Weights', memory.weights),
    line('var(--series-kv)', `KV cache at ${formatContext(ctx)}`, memory.kvCache),
    line('var(--series-overhead)', 'Runtime and scratch', memory.overhead + memory.logits),
    `<tr class="sum"><td>Total needed</td><td>${formatBytes(memory.total)}</td></tr>`,
    `<tr><td style="color:var(--ink-2)">Available on this device</td>
         <td style="color:var(--ink-2)">${formatBytes(budget)}</td></tr>`,
  ].join('');

  const notes = [...row.fit.notes];
  if (row.fit.verdict !== 'wont-run') {
    notes.unshift(
      `Generates about ${row.fit.speed.decodeTps.toFixed(0)} tokens/s (${usabilityBand(row.fit.speed.decodeTps)}), ` +
      `first token after roughly ${row.fit.speed.ttftSeconds < 1
        ? `${(row.fit.speed.ttftSeconds * 1000).toFixed(0)} ms`
        : `${row.fit.speed.ttftSeconds.toFixed(1)} s`} on a 1k prompt.`,
    );
  }
  const ec = CONTEXT.get(row.model.id);
  if (ec) {
    const bound = ec.effectiveBound === 'at-least' ? 'at least ' : '';
    notes.push(
      `Measured effective context: ${bound}${formatContext(ec.effectiveTokens)} of ` +
        `${formatContext(ec.claimedTokens)} advertised (RULER` +
        `${ec.selfReported ? ', reported by the model authors' : ''})` +
        `${ec.needsRopeScaling ? '. Reaching the advertised length needs rope scaling enabled.' : '.'}`,
    );
  }
  if (row.model.license.restrictions) notes.push(row.model.license.restrictions);

  renderRatings(row.model);

  $('d-notes').innerHTML = notes
    .map((n) => {
      const cls = /will not|exceed|does not fit/i.test(n) ? 'bad'
        : /little headroom|slowdown|degrades|not fit/i.test(n) ? 'warn' : '';
      return `<li class="${cls}">${n}</li>`;
    })
    .join('');
}

/**
 * Ratings panel for the selected model.
 *
 * Shows the range and the source count beside every median, because the whole
 * point of tracking several agencies is to reveal where they disagree rather
 * than average it away.
 */
function renderRatings(model: TrackedModel) {
  const rolls = ROLLUPS.get(model.id) ?? [];
  const head = $('r-sub');
  const body = $('r-body');

  if (!rolls.length) {
    head.textContent = 'No independent ratings yet';
    body.innerHTML = `<p class="empty">
      No source in our registry has published an independent score for this
      model. That means <strong>unrated</strong>, not poor. Vendor-reported
      figures are excluded from these medians on purpose.
    </p>`;
    return;
  }

  const sum = summarise(rolls);
  const sources = new Set(rolls.flatMap((r) => r.sourceIds)).size;
  head.textContent = sum
    ? `${sum.dimensions} dimension${sum.dimensions === 1 ? '' : 's'} · ${sum.sources} source${sum.sources === 1 ? '' : 's'} · ${sum.confidence} coverage`
    : `${rolls.length} dimension${rolls.length === 1 ? '' : 's'} · ${sources} source${sources === 1 ? '' : 's'} · published scores only`;

  body.innerHTML = rolls
    .map((r) => {
      const disputed = r.n >= 2 && (r.spread ?? 0) >= 40;
      const rows = r.raw
        .map((x) => {
          const name = getRatingSource(x.sourceId)?.name ?? x.sourceId;
          const unit = x.scale.kind === 'elo' ? '' : '%';
          return `<div class="rrow">
            <span class="rrow-b">${x.benchmark}</span>
            <span class="rrow-s">${x.score}${unit}</span>
            <span class="rrow-src">${name}</span>
          </div>`;
        })
        .join('');

      // The relative bar appears only where the sample supports it.
      const bar =
        r.comparable && r.median !== undefined
          ? `<div class="dim-track" title="Relative placing, range across sources">
               <span class="dim-range" style="left:${(r.min ?? 0).toFixed(1)}%;width:${Math.max(1.5, r.spread ?? 0).toFixed(1)}%"></span>
               <span class="dim-median" style="left:${r.median.toFixed(1)}%"></span>
             </div>`
          : '';

      return `<div class="dim">
        <div class="dim-head">
          <span class="dim-name">${DIMENSION_LABELS[r.dimension]}</span>
          <span class="dim-n">${r.n} source${r.n === 1 ? '' : 's'}${disputed ? ' · disputed' : ''}</span>
        </div>
        ${bar}
        ${rows}
      </div>`;
    })
    .join('');

  const note = sum
    ? `Bars show placing <em>relative to the other models tracked here</em> on that
       benchmark, not an absolute score.`
    : `Too few tracked models share these benchmarks for a relative placing to mean
       anything, so the published scores are shown on their own.`;

  body.insertAdjacentHTML(
    'beforeend',
    `<p class="rnote">${note} Every score was measured on full-precision
     weights, so none of them describes the quantised build you would run.</p>`,
  );
}

// ---------------------------------------------------------------------------
// Render: footprint-vs-context chart
// ---------------------------------------------------------------------------

const CH = { w: 440, h: 210, l: 46, r: 12, t: 14, b: 30 };

function renderChart(row: Row, device: Device, engine: Engine) {
  const budget = usableMemory(device);
  const maxCtx = Math.max(2048, Math.min(row.model.arch.maxContext, 262144));
  const pts: { ctx: number; total: number }[] = [];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const ctx = Math.round(1024 + (maxCtx - 1024) * (i / steps));
    const f = computeFit({
      arch: row.model.arch, quant: row.quant, device, engine, context: ctx, kvPrecision: state.kv,
    });
    pts.push({ ctx, total: f.memory.total });
  }

  const yMax = Math.max(budget * 1.25, pts[pts.length - 1]!.total * 1.05);
  const px = (c: number) => CH.l + ((c - 1024) / (maxCtx - 1024)) * (CH.w - CH.l - CH.r);
  const py = (b: number) => CH.h - CH.b - (b / yMax) * (CH.h - CH.t - CH.b);

  const gbStep = yMax / 1024 / 1024 / 1024 > 60 ? 20 : yMax / 1024 / 1024 / 1024 > 24 ? 10 : 4;
  const gridLines: string[] = [];
  for (let gb = 0; gb * 1024 ** 3 <= yMax; gb += gbStep) {
    const y = py(gb * 1024 ** 3);
    gridLines.push(
      `<line class="grid" x1="${CH.l}" y1="${y.toFixed(1)}" x2="${CH.w - CH.r}" y2="${y.toFixed(1)}"></line>
       <text x="${CH.l - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${gb}</text>`,
    );
  }

  const ticks = [1024, 8192, 32768, 131072, 262144].filter((t) => t >= 1024 && t <= maxCtx);
  if (!ticks.includes(maxCtx)) ticks.push(maxCtx);
  const xLabels = ticks
    .map((t) => `<text x="${px(t).toFixed(1)}" y="${CH.h - CH.b + 15}" text-anchor="middle">${formatContext(t)}</text>`)
    .join('');

  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${px(p.ctx).toFixed(1)},${py(p.total).toFixed(1)}`).join(' ');
  const area = `${line} L${px(pts[pts.length - 1]!.ctx).toFixed(1)},${(CH.h - CH.b).toFixed(1)} L${px(pts[0]!.ctx).toFixed(1)},${(CH.h - CH.b).toFixed(1)} Z`;
  const by = py(budget);
  const last = pts[pts.length - 1]!;

  $('cliff').innerHTML = `
    ${gridLines.join('')}
    <path class="area" d="${area}"></path>
    <line class="budget" x1="${CH.l}" y1="${by.toFixed(1)}" x2="${CH.w - CH.r}" y2="${by.toFixed(1)}"></line>
    <text class="budget-label" x="${CH.w - CH.r}" y="${(by - 5).toFixed(1)}" text-anchor="end">budget ${formatBytes(budget)}</text>
    <path class="line" d="${line}"></path>
    <circle class="end" cx="${px(last.ctx).toFixed(1)}" cy="${py(last.total).toFixed(1)}" r="3.5"></circle>
    <line class="axis" x1="${CH.l}" y1="${CH.h - CH.b}" x2="${CH.w - CH.r}" y2="${CH.h - CH.b}"></line>
    <text x="${CH.l - 7}" y="${CH.t + 2}" text-anchor="end">GB</text>
    ${xLabels}
    <g id="cross-g"></g>
    <rect class="hit" id="hit" x="${CH.l}" y="${CH.t}" width="${CH.w - CH.l - CH.r}" height="${CH.h - CH.t - CH.b}"></rect>`;

  const firstOver = pts.find((p) => p.total > budget);
  $('c-sub').textContent = firstOver
    ? `${row.model.name.replace(/ \(MoE\)/, '')} at ${row.quant.label} stops fitting past ${formatContext(firstOver.ctx)}`
    : `${row.model.name.replace(/ \(MoE\)/, '')} at ${row.quant.label} fits at every context this model supports`;

  // crosshair + tooltip
  const svg = document.getElementById('cliff') as unknown as SVGSVGElement;
  const tip = $('tip');
  const crossG = svg.querySelector('#cross-g')!;
  const hit = svg.querySelector('#hit')!;

  const move = (ev: Event) => {
    const e = ev as MouseEvent;
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * CH.w;
    let nearest = pts[0]!;
    for (const p of pts) if (Math.abs(px(p.ctx) - sx) < Math.abs(px(nearest.ctx) - sx)) nearest = p;
    const cx = px(nearest.ctx), cy = py(nearest.total);
    crossG.innerHTML =
      `<line class="cross" x1="${cx.toFixed(1)}" y1="${CH.t}" x2="${cx.toFixed(1)}" y2="${CH.h - CH.b}"></line>
       <circle class="end" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5"></circle>`;
    tip.classList.add('on');
    tip.style.left = `${(cx / CH.w) * 100}%`;
    tip.style.top = `${(cy / CH.h) * 100}%`;
    tip.textContent = `${formatContext(nearest.ctx)} · ${formatBytes(nearest.total)}${nearest.total > budget ? ' · over' : ''}`;
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('mouseleave', () => { tip.classList.remove('on'); crossG.innerHTML = ''; });
}

/**
 * The explanatory note under the task selector.
 *
 * Says how many models qualify, names the pitfall for the task, and — the part
 * that keeps this honest — names the priorities that NO tracked model has a
 * score for, so a short candidate list is not mistaken for a confident one.
 */
function renderProfileNote(matches: Map<string, MatchResult>) {
  const box = $('profile-note');
  const profile = state.profileId ? getProfile(state.profileId) : undefined;
  if (!profile || !matches.size) {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  const list = [...matches.values()];
  const ok = list.filter((m) => m.verdict !== 'unsuitable');
  const withEvidence = ok.filter((m) => m.evidence.length > 0);
  const uncovered = uncoveredPriorities(profile, list);

  box.innerHTML = `
    <p class="pn-head"><strong>${ok.length} of ${list.length}</strong> tracked models meet the
    hard requirements for ${profile.name.toLowerCase()} on this machine${
      withEvidence.length
        ? `, and ${withEvidence.length} ${withEvidence.length === 1 ? 'has' : 'have'} a published score relevant to it`
        : ', though none has a published score relevant to it'
    }.</p>
    <p class="pn-pit"><span class="pn-label">What usually goes wrong</span> ${profile.pitfall}</p>
    ${
      uncovered.length
        ? `<p class="pn-gap"><span class="pn-label">Not measured by anyone we track</span>
           ${uncovered.map((d) => DIMENSION_LABELS[d]).join(', ')}. Ranking below is by hard
           requirements and speed only.</p>`
        : ''
    }
    <p class="pn-link"><a href="./learn/tasks.html#${profile.id}">What this task demands</a> ·
    <a href="./learn/benchmarks.html">which benchmarks predict it</a></p>`;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

function render() {
  const device = getDevice(state.deviceId);

  // Keep the engine plausible for the device: switching to a Mac should not
  // leave CUDA selected.
  const engineOk = (() => {
    if (device.vendor === 'apple') return /metal|mlx|cpu|ollama/.test(state.engineId);
    if (device.kind === 'cpu') return /cpu|ollama/.test(state.engineId);
    return !/metal|mlx/.test(state.engineId);
  })();
  if (!engineOk) state.engineId = defaultEngineFor(device).id;

  const engine = getEngine(state.engineId);
  const ctx = context();

  showDevice();
  $<HTMLSelectElement>('engine').value = state.engineId;
  $<HTMLSelectElement>('kv').value = state.kv;
  $('ctx-val').textContent = `${formatContext(ctx)} tokens`;

  let rows = buildRows(device, engine, ctx);
  const budget = usableMemory(device);
  const matches = profileMatches(device, engine, ctx);

  // With a task selected, order by suitability first: a faster model that
  // cannot do the job is not a better answer.
  if (matches.size) {
    const RANK = { measured: 0, viable: 1, unsuitable: 2 } as const;
    rows = [...rows].sort((a, b) => {
      const ra = RANK[matches.get(a.model.id)?.verdict ?? 'unsuitable'];
      const rb = RANK[matches.get(b.model.id)?.verdict ?? 'unsuitable'];
      return ra - rb || b.fit.speed.decodeTps - a.fit.speed.decodeTps;
    });
  }

  renderTiles(device, rows);
  renderRows(rows, budget, matches);
  renderProfileNote(matches);
  $('suit-th').hidden = matches.size === 0;

  const selected = rows.find((r) => r.model.id === state.selectedId) ?? rows[0]!;
  state.selectedId = selected.model.id;
  renderDetail(selected, device, engine, selected.ctx);
  if (selected.ctx < ctx) {
    $('d-notes').insertAdjacentHTML(
      'afterbegin',
      `<li class="warn">This model supports at most ${formatContext(selected.model.arch.maxContext)} context, so figures are shown at its ceiling rather than the ${formatContext(ctx)} requested.</li>`,
    );
  }
  renderChart(selected, device, engine);
}

function renderProfileSelect() {
  const sel = $<HTMLSelectElement>('profile');
  sel.innerHTML =
    '<option value="">Everything that runs</option>' +
    PROFILES.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  sel.value = state.profileId;
}

/**
 * Start from the machine chosen last time, if it is still one we track. A
 * stored id can outlive its device, and getDevice throws on an unknown one, so
 * a stale id is forgotten rather than trusted.
 */
function restoreDevice() {
  const saved = rememberedMachine();
  if (!saved) return;
  const device = DEVICES.find((d) => d.id === saved.id);
  if (device) state.deviceId = device.id;
  // Written back even when it matches, in case the device has been renamed.
  rememberMachine(device ?? null);
}

function init() {
  restoreDevice();
  renderDeviceSelect();
  renderProfileSelect();
  renderEngineSelect(getDevice(state.deviceId));

  $('device').addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    if (!sel.value) return;
    state.deviceId = sel.value;
    if (sel.options[0]?.value === '') sel.remove(0);
    renderEngineSelect(getDevice(state.deviceId));
    rememberMachine(getDevice(state.deviceId));
    render();
  });
  // Changed in another tab, or on a later page before coming Back to this one.
  // Without this the sidebar would name one machine and the picker another.
  onMachineChanged(() => {
    const saved = rememberedMachine();
    if (!saved || saved.id === state.deviceId || !DEVICES.some((d) => d.id === saved.id)) return;
    state.deviceId = saved.id;
    renderDeviceSelect();
    renderEngineSelect(getDevice(state.deviceId));
    render();
  });
  $('engine').addEventListener('change', (e) => {
    state.engineId = (e.target as HTMLSelectElement).value; render();
  });
  $('profile').addEventListener('change', (e) => {
    state.profileId = (e.target as HTMLSelectElement).value; render();
  });
  $('kv').addEventListener('change', (e) => {
    state.kv = (e.target as HTMLSelectElement).value as KvPrecision; render();
  });
  $('context').addEventListener('input', (e) => {
    state.ctxIndex = Number((e.target as HTMLInputElement).value); render();
  });
  $<HTMLInputElement>('context').value = String(state.ctxIndex);

  render();
}

init();
