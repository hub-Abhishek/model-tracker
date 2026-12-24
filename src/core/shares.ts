import type { ModelArch } from './types.js';

export type Part = 'embedding' | 'attention' | 'feedforward' | 'output';

/** How far the parts may miss the published count before we say nothing. */
const TOLERANCE = 0.005;

/**
 * Where a model's parameters sit, as fractions of the published total.
 *
 * Counts the four parts from the config and compares the sum with the
 * published count. Undefined when they disagree: a vision tower, or a layer
 * this formula does not know, would otherwise be hidden inside the shares.
 * What is left within tolerance is normalisation layers and biases.
 */
export function parameterShares(arch: ModelArch): Record<Part, number> | undefined {
  const { params, layers, hiddenSize: h, attnHeads, kvHeads, headDim, vocabSize, ffnSize, moe } = arch;
  const attention = layers * (2 * h * attnHeads * headDim + 2 * h * kvHeads * headDim);
  // Three matrices per feed-forward block: gate, up and down. A mixture adds
  // a small router that scores every expert.
  const feedforward = moe
    ? layers * (moe.experts * 3 * h * moe.expertSize + h * moe.experts)
    : ffnSize
      ? layers * 3 * h * ffnSize
      : 0;
  if (!feedforward) return undefined;
  const embedding = vocabSize * h;

  // Try what the config says first, then the other way: some files store the
  // table twice although the config calls it shared (Qwen3 0.6B and 1.7B), and
  // the published count includes the copy.
  const first = arch.tiedEmbeddings ?? true;
  const options = [first, !first];
  for (const tied of options) {
    const output = tied ? 0 : embedding;
    const sum = attention + feedforward + embedding + output;
    if (Math.abs(sum - params) / params <= TOLERANCE) {
      return {
        embedding: embedding / params,
        attention: attention / params,
        feedforward: feedforward / params,
        output: output / params,
      };
    }
  }
  return undefined;
}
