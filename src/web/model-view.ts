/**
 * The parts of a model page that depend on the visitor's machine, as HTML.
 *
 * Pure functions of the page's data. The generator calls them for an example
 * machine, so the page is complete without JavaScript, and model.ts calls them
 * again when the visitor picks their own. One definition means the two cannot
 * disagree.
 */
import { esc } from './html.js';
import { computerSnippets, tuneMlx, tuneTrl, type Build, type Snippet } from './commands.js';

/** The fit engine's answer for one machine, worked out at build time. */
export interface Row {
  id: string;
  name: string;
  vendor: string;
  /** Recommended quant id; null when nothing fits in fast memory. */
  quant: string | null;
  need: string;
  usable: string;
  verdict: 'comfortable' | 'tight' | 'no';
  /** Tokens a second, rounded. Null when past the range the speed model holds for. */
  tps: number | null;
  maxContext: string;
  /** A related model that does fit, when this one does not. */
  instead?: { id: string; name: string } | undefined;
}

export interface PageData {
  id: string;
  name: string;
  repo: string;
  gated: boolean;
  mlxRepo?: string | undefined;
  builds: Record<string, Build>;
  rows: Row[];
}

/** Decimal, because that is what download pages and file managers show. */
export const fileSize = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;

export const stat = (label: string, value: string, sub: string): string =>
  `<div class="stat"><dt>${esc(label)}</dt><dd>${esc(value)}</dd><dd class="stat-sub">${esc(sub)}</dd></div>`;

export const speedStat = (tps: number | null, sub = 'tokens a second, estimated'): string =>
  tps === null
    ? stat('Speed', 'Very fast', 'too small for our estimate to hold')
    : stat('Speed', `About ${tps}`, sub);

/** A row of tool buttons over their code. Without JavaScript every block shows. */
export function snippets(list: Snippet[]): string {
  if (!list.length) return '';
  const buttons = list.length > 1
    ? `<div class="seg" role="group" aria-label="Tool">${list
        .map((s, i) => `<button type="button" data-tool="${i}" aria-pressed="${i === 0}">${esc(s.label)}</button>`)
        .join('')}</div>`
    : '';
  const blocks = list.map((s, i) => `<div class="snip${i === 0 ? ' on' : ''}" data-snip="${i}">
<div class="code"><div class="code-head"><span>${list.length > 1 ? `<span class="snip-name">${esc(s.label)}: </span>` : ''}${esc(s.where)}</span><button type="button" class="copy">Copy</button></div>
<pre tabindex="0"><code>${esc(s.code)}</code></pre></div>
<p class="note">${esc(s.note).replace(/`([^`]+)`/g, '<code>$1</code>')}</p></div>`).join('\n');
  return `<div class="snippets">${buttons}\n${blocks}</div>`;
}

const FIT = {
  comfortable: 'fits comfortably',
  tight: 'fits, but only just',
  no: 'does not fit',
} as const;

export const fitLine = (r: Row): string => `${r.name}: ${FIT[r.verdict]}`;

export function runOnComputer(d: PageData, r: Row): string {
  const build = r.quant ? d.builds[r.quant] : undefined;
  if (r.verdict === 'no') {
    return `<h3 class="fit fit-no">${esc(fitLine(r))}</h3>
<p>Even the smallest version we would recommend needs ${esc(r.need)}, and this machine has ${esc(r.usable)} to give.
${r.instead ? `<a href="./${esc(r.instead.id)}.html">${esc(r.instead.name)}</a> is related and does fit.` : ''}
You can also <a href="../index.html#device">see everything that fits this machine</a>, or choose Cloud GPU above.</p>`;
  }
  return `<h3 class="fit fit-${r.verdict}">${esc(fitLine(r))}</h3>
<dl class="stats">${stat('Memory needed', r.need, `of ${r.usable} usable`)}${speedStat(r.tps)}${
    build ? stat('Download', fileSize(build.bytes), `version ${build.label}`) : ''
  }</dl>
<p>These figures are for 8k of context. Up to about ${esc(r.maxContext)} fits in memory.</p>
${build
    ? snippets(computerSnippets(build, { apple: r.vendor === 'apple', mlxRepo: d.mlxRepo }))
    : `<p class="empty-state"><strong>No download we can point you to.</strong> We found no ready-made version under this model's exact name.</p>`}`;
}

export function tuneOnComputer(d: PageData, r: Row): string {
  if (r.vendor === 'apple' && d.mlxRepo) {
    return `<p>We do not calculate the memory this needs yet, so ${esc(r.name)} may not be enough.</p>${snippets([tuneMlx(d.mlxRepo)])}`;
  }
  if (r.vendor === 'nvidia') {
    return `<p>This loads the full-size model, which needs far more memory than running a small version. We do not calculate how much yet, so ${esc(r.name)} may not be enough.</p>${snippets([tuneTrl(d.repo, d.id, d.gated)])}`;
  }
  return `<p>We have no instructions for fine-tuning this model on ${esc(r.name)}. A cloud GPU is the simplest way.</p>
<p><button type="button" class="button" data-go="cloud">Show me the cloud version</button></p>`;
}
