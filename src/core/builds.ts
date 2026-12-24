import { QUANTS } from './quants.js';
import type { Quant, TrackedModel } from './types.js';

/**
 * The quants to consider for one model, sized from the files that exist.
 *
 * The table in quants.ts holds averages. They are close for most models and
 * wrong for some: gpt-oss ships already quantised, so every GGUF of it is
 * about 12GB whatever the label says, and small models keep a large embedding
 * at higher precision. Where we know a file's real size, its bits per weight
 * follow from it, and every memory and speed figure follows from that.
 *
 * A GGUF level nobody has published is left out, so we never recommend a
 * download that does not exist. Other families pass through unchanged, since
 * we only read file lists for GGUF.
 */
export function quantsFor(model: TrackedModel): Quant[] {
  const files = new Map(model.downloads?.map((d) => [d.quant, d.bytes]));
  if (!files.size) return QUANTS;
  // Weights the maker already quantised gain nothing from another label.
  const only = model.nativeQuant && files.has(model.nativeQuant) ? model.nativeQuant : undefined;
  return QUANTS.flatMap((q) => {
    if (q.family !== 'gguf' && q.family !== 'native') return [q];
    const bytes = files.get(q.id);
    if (bytes === undefined || (only && q.id !== only)) return [];
    return [{ ...q, bitsPerWeight: (bytes * 8) / model.arch.params }];
  });
}
