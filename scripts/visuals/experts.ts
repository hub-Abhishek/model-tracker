import type { ModelArch } from '../../src/core/types.js';

/**
 * Every expert in one layer, with as many lit as each token uses. Which ones
 * light up depends on the token, so the lit ones are spread out and the
 * caption says they are an example.
 */
export function experts(a: ModelArch): string {
  const { experts: total, active } = a.moe!;
  const lit = new Set(Array.from({ length: active }, (_, i) => Math.floor(((i + 0.5) * total) / active)));
  const cells = Array.from({ length: total }, (_, i) => `<i class="${lit.has(i) ? 'q' : 'off'}"></i>`).join('');
  return `<div class="vis vis-experts"><div role="img" aria-label="${total} experts, ${active} used for each token">${cells}</div>
<p class="vis-key"><span><i class="q"></i>${active} used for this token</span><span><i class="off"></i>${total - active} skipped</span></p>
<p class="note">An example. The model picks a different ${active} for each token.</p></div>`;
}
