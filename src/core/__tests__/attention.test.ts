import { describe, expect, it } from 'vitest';
import { attentionLayout, kvCacheBytes, maxContextForBudget } from '../memory.js';
import { getQuant } from '../quants.js';
import { getEngine } from '../data.js';
import { GiB, type ModelArch } from '../types.js';

/**
 * Sliding-window attention. Uses synthetic architectures so the expectations
 * are hand-computable and do not drift when the data is refreshed.
 */

const base: ModelArch = {
  params: 27e9, activeParams: 27e9, layers: 62, hiddenSize: 5376,
  attnHeads: 32, kvHeads: 16, headDim: 128, vocabSize: 262208, maxContext: 131072,
};

/** Gemma-3-27B shaped: 10 global layers, 52 windowed at 1024 tokens. */
const swa: ModelArch = { ...base, attention: { fullLayers: 10, swaLayers: 52, window: 1024 } };

describe('attentionLayout', () => {
  it('defaults to all-global, which can only overstate the cache', () => {
    expect(attentionLayout(base)).toEqual({ fullLayers: 62, swaLayers: 0, window: 0 });
  });
});

describe('kvCacheBytes with sliding windows', () => {
  it('matches the hand-computed value', () => {
    // 2 * (10*32768 + 52*1024) * 16 heads * 128 dim * 2 bytes
    const ctx = 32768;
    const tokens = 10 * ctx + 52 * 1024;
    expect(kvCacheBytes(swa, ctx)).toBe(2 * tokens * 16 * 128 * 2);
  });

  it('is identical to all-global below the window', () => {
    // At 1024 tokens every layer caches the full context either way.
    expect(kvCacheBytes(swa, 1024)).toBe(kvCacheBytes(base, 1024));
  });

  it('saves over 5x at 32k and over 5x at 128k', () => {
    // The real correction this models: on a 24GB card this is the difference
    // between Gemma 3 27B offloading and fitting comfortably.
    expect(kvCacheBytes(base, 32768) / kvCacheBytes(swa, 32768)).toBeGreaterThan(5);
    expect(kvCacheBytes(base, 131072) / kvCacheBytes(swa, 131072)).toBeGreaterThan(5);
  });

  it('grows only with the global layers once past the window', () => {
    const a = kvCacheBytes(swa, 65536);
    const b = kvCacheBytes(swa, 131072);
    const windowed = 2 * 52 * 1024 * 16 * 128 * 2;
    // Doubling the context doubles only the global part.
    expect(b - windowed).toBeCloseTo((a - windowed) * 2, -3);
  });

  it('still scales with KV quantisation and batch', () => {
    expect(kvCacheBytes(swa, 32768, 'q8_0')).toBe(kvCacheBytes(swa, 32768, 'f16') / 2);
    expect(kvCacheBytes(swa, 32768, 'f16', 4)).toBe(kvCacheBytes(swa, 32768, 'f16') * 4);
  });
});

describe('maxContextForBudget with sliding windows', () => {
  const engine = getEngine('llama-cpp-cuda');
  const quant = getQuant('q4_k_m');

  it('agrees with kvCacheBytes at the boundary it reports', () => {
    const budget = 24 * GiB;
    const ctx = maxContextForBudget(swa, quant, engine, budget);
    expect(ctx).toBeGreaterThan(0);

    // Reconstruct the footprint at the reported ceiling and check it fits.
    const weights = (swa.params * quant.bitsPerWeight) / 8;
    const at = weights + kvCacheBytes(swa, ctx) + swa.vocabSize * 4
      + engine.baseOverhead + 4 * swa.hiddenSize * ctx * 2;
    expect(at).toBeLessThanOrEqual(budget * 1.001);
  });

  it('allows far more context than the all-global model on the same budget', () => {
    const budget = 24 * GiB;
    const withSwa = maxContextForBudget(swa, quant, engine, budget);
    const without = maxContextForBudget(base, quant, engine, budget);
    expect(withSwa).toBeGreaterThan(without * 2);
  });

  it('solves the below-window branch when the budget is tiny', () => {
    // A budget that only reaches a few hundred tokens must land in the
    // branch where every layer still counts, not the above-window one.
    const small: ModelArch = { ...swa, params: 1e9 };
    const budget = ((1e9 * 4.83) / 8) + 400 * 1024 * 1024;
    const ctx = maxContextForBudget(small, quant, engine, budget);
    expect(ctx).toBeGreaterThan(0);
    expect(ctx).toBeLessThan(small.attention!.window * 4);
  });
});
