import type { ModelArch } from '../../src/core/types.js';

const n = (x: number) => x.toLocaleString('en-GB');

/**
 * How many layers see everything and how many see only recent text. Grouped by
 * kind, not drawn in order: we hold the two counts, not the sequence.
 */
export function window(a: ModelArch): string {
  const { fullLayers, swaLayers, window: size } = a.attention!;
  const row = (count: number, cls: string, title: string, sub: string) =>
    `<div class="vis-row"><p><strong>${title}</strong> ${sub}</p><div>${`<i class="${cls}"></i>`.repeat(count)}</div></div>`;
  return `<div class="vis vis-window" role="img" aria-label="${fullLayers} layers look back at everything; ${swaLayers} layers look back at the last ${n(size)} tokens only">
${row(swaLayers, 'q', `${swaLayers} layers`, `look back ${n(size)} tokens at most`)}
${row(fullLayers, 'kv', `${fullLayers} layers`, 'look back at everything')}</div>`;
}
