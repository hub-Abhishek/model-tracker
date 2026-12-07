/**
 * Fit engine UI.
 *
 * Imports the same compute core the test suite covers, so the page and
 * `npm test` can never disagree about the numbers.
 */
import { DEVICES, ENGINES, MODELS, defaultEngineFor, getDevice, getEngine } from '../src/core/data.js';
import { QUANTS, getQuant } from '../src/core/quants.js';
import { formatBytes } from '../src/core/memory.js';
import { bestQuantFor, computeFit, formatContext, usableMemory, usabilityBand } from '../src/core/fit.js';
import type { Device, Engine, FitResult, KvPrecision, Quant, TrackedModel } from '../src/core/types.js';

const CONTEXTS = [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144];

interface Row {
  model: TrackedModel;
  quant: Quant;
  fit: FitResult;
  recommended: boolean;
  /** Context actually used: the request clamped to the model's maximum. */
  ctx: number;
}

const state = {
  deviceId: 'apple-m4-16gb',
  engineId: 'llama-cpp-metal',
  ctxIndex: 2,
  kv: 'f16' as KvPrecision,
  selectedId: 'llama-3.1-8b',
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
function buildRows(device: Device, engine: Engine, ctx: number): Row[] {
  return MODELS.map((model) => {
    // Never size a model for more context than its positional embeddings
    // support: the slider goes to 256k, most models stop at 128k, and showing
    // a footprint for a context the model cannot accept is just a wrong number.
    const c = Math.min(ctx, model.arch.maxContext);
    const rec = bestQuantFor(model.arch, QUANTS, device, engine, c, state.kv);
    if (rec) return { model, quant: rec.quant, fit: rec.fit, recommended: true, ctx: c };
    const quant = getQuant('q4_k_m');
    return {
      model,
      quant,
      fit: computeFit({ arch: model.arch, quant, device, engine, context: c, kvPrecision: state.kv }),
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
  sel.value = state.deviceId;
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

function badges(m: TrackedModel): string {
  const out: string[] = [];
  if (m.isMoe) out.push('<span class="badge moe">MoE</span>');
  if (m.capabilities.vision) out.push('<span class="badge">Vision</span>');
  if (m.capabilities.reasoning) out.push('<span class="badge">Reasoning</span>');
  if (m.capabilities.toolCalling) out.push('<span class="badge">Tools</span>');
  const lic = m.license.commercialUse === 'yes'
    ? m.license.spdx
    : `${m.license.spdx} (conditional)`;
  out.push(`<span class="badge">${lic}</span>`);
  return out.join('');
}

function renderRows(rows: Row[], budget: Bytes) {
  $('rows').innerHTML = rows
    .map((r) => {
      const v = r.fit.verdict;
      const tps = v === 'wont-run' ? '—' : r.fit.speed.decodeTps.toFixed(0);
      const feel = v === 'wont-run' ? '' : usabilityBand(r.fit.speed.decodeTps);
      const params = (r.model.arch.params / 1e9).toFixed(1);
      const active = r.model.isMoe ? ` · ${(r.model.arch.activeParams / 1e9).toFixed(1)}B active` : '';
      return `<tr data-id="${r.model.id}" tabindex="0" role="button"
                  aria-selected="${r.model.id === state.selectedId}">
        <td>
          <span class="m-name">${r.model.name.replace(/ \(MoE\)/, '')}</span>
          <span class="m-meta"><span class="mono">${params}B${active}</span>${badges(r.model)}</span>
        </td>
        <td class="quant">${r.quant.label}${r.recommended ? '' : '<br><span class="feel">none fits</span>'}</td>
        <td>${meter(r.fit, budget)}</td>
        <td><span class="chip ${v}"><i class="dot"></i>${VERDICT_LABEL[v]}</span></td>
        <td class="num"><span class="tps">${tps}</span><span class="feel">${feel}</span></td>
      </tr>`;
    })
    .join('');

  for (const tr of Array.from($('rows').querySelectorAll<HTMLElement>('tr'))) {
    const pick = () => { state.selectedId = tr.dataset.id!; render(); };
    tr.addEventListener('click', pick);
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
  if (row.model.license.restrictions) notes.push(row.model.license.restrictions);

  $('d-notes').innerHTML = notes
    .map((n) => {
      const cls = /will not|exceed|does not fit/i.test(n) ? 'bad'
        : /little headroom|slowdown|degrades|not fit/i.test(n) ? 'warn' : '';
      return `<li class="${cls}">${n}</li>`;
    })
    .join('');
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

  $<HTMLSelectElement>('device').value = state.deviceId;
  $<HTMLSelectElement>('engine').value = state.engineId;
  $<HTMLSelectElement>('kv').value = state.kv;
  $('ctx-val').textContent = `${formatContext(ctx)} tokens`;

  const rows = buildRows(device, engine, ctx);
  const budget = usableMemory(device);

  renderTiles(device, rows);
  renderRows(rows, budget);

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

function init() {
  renderDeviceSelect();
  renderEngineSelect(getDevice(state.deviceId));

  $('device').addEventListener('change', (e) => {
    state.deviceId = (e.target as HTMLSelectElement).value;
    renderEngineSelect(getDevice(state.deviceId));
    render();
  });
  $('engine').addEventListener('change', (e) => {
    state.engineId = (e.target as HTMLSelectElement).value; render();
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
