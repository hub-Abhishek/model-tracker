import type { ModelArch } from '../../src/core/types.js';

/** Which query heads share each stored key and value head. */
export function heads(a: ModelArch): string {
  const each = a.attnHeads / a.kvHeads;
  const group = `<div class="vis-group"><div>${'<i class="q"></i>'.repeat(each)}</div><i class="kv"></i></div>`;
  const label = a.kvHeads === a.attnHeads
    ? `${a.attnHeads} query heads, each with its own key and value head`
    : `${a.attnHeads} query heads sharing ${a.kvHeads} key and value heads, ${each} to each`;
  return `<div class="vis vis-heads"><div role="img" aria-label="${label}" style="--cols:${Math.min(a.kvHeads, 8)}">${group.repeat(a.kvHeads)}</div>
<p class="vis-key"><span><i class="q"></i>${a.attnHeads} query heads</span><span><i class="kv"></i>${a.kvHeads} stored key and value head${a.kvHeads === 1 ? '' : 's'}</span></p></div>`;
}
