import type { ModelArch } from '../../src/core/types.js';

const n = (x: number) => x.toLocaleString('en-GB');

/** One token widened, processed, and narrowed again, drawn to scale. */
export function widen(a: ModelArch): string {
  const w = ((a.hiddenSize / a.ffnSize!) * 100).toFixed(1);
  const bar = (width: string, cls: string, text: string) =>
    `<div><i class="${cls}" style="width:${width}%"></i><span>${text}</span></div>`;
  return `<div class="vis vis-widen" role="img" aria-label="${n(a.hiddenSize)} numbers widened to ${n(a.ffnSize!)} and narrowed back">
${bar(w, 'q2', `${n(a.hiddenSize)} numbers in`)}${bar('100', 'q', `${n(a.ffnSize!)} while working`)}${bar(w, 'q2', `${n(a.hiddenSize)} numbers out`)}</div>`;
}
