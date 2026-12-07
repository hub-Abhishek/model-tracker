import { describe, expect, it } from 'vitest';
import {
  computeMemory,
  kvCacheBytes,
  logitsBytes,
  maxContextForBudget,
  weightBytes,
} from '../memory.js';
import { getQuant } from '../quants.js';
import { getEngine } from '../data.js';
import { GiB, MiB, type ModelArch } from '../types.js';
import seed from '../../../data/models.seed.json' with { type: 'json' };

const models = new Map(seed.models.map((m) => [m.id, m.arch as ModelArch]));
function arch(id: string): ModelArch {
  const a = models.get(id);
  if (!a) throw new Error(`seed model missing: ${id}`);
  return a;
}

const llamacpp = getEngine('llama-cpp-cuda');

describe('weightBytes', () => {
  it('uses effective bits-per-weight, not the nominal name', () => {
    const a = arch('llama-3.1-8b');
    const q4 = getQuant('q4_k_m');
    // 8.03e9 params * 4.83 bits / 8 = ~4.85 GB. If we had used a nominal 4.0
    // bits we would get ~4.01 GB and wrongly promise an 8GB card more room.
    const gb = weightBytes(a, q4) / GiB;
    expect(gb).toBeGreaterThan(4.4);
    expect(gb).toBeLessThan(4.6);
  });

  it('scales linearly with bits-per-weight', () => {
    const a = arch('qwen3-8b');
    const q8 = weightBytes(a, getQuant('q8_0'));
    const q4 = weightBytes(a, getQuant('q4_k_m'));
    expect(q8 / q4).toBeCloseTo(8.5 / 4.83, 4);
  });

  it('counts ALL params for MoE, not just active ones', () => {
    // A 30B-A3B model must still fit 30B worth of weights in memory.
    const moe = arch('qwen3-30b-a3b');
    const q4 = getQuant('q4_k_m');
    const gb = weightBytes(moe, q4) / GiB;
    expect(gb).toBeGreaterThan(17);
    expect(gb).toBeLessThan(19);
  });
});

describe('kvCacheBytes', () => {
  it('scales linearly with context', () => {
    const a = arch('llama-3.1-8b');
    expect(kvCacheBytes(a, 8192) / kvCacheBytes(a, 2048)).toBeCloseTo(4, 5);
  });

  it('matches hand-computed value for Llama 3.1 8B at 4k', () => {
    // 2 * 32 layers * 8 kv heads * 128 head dim * 4096 ctx * 2 bytes
    const expected = 2 * 32 * 8 * 128 * 4096 * 2;
    expect(kvCacheBytes(arch('llama-3.1-8b'), 4096)).toBe(expected);
    expect(expected / MiB).toBeCloseTo(512, 0);
  });

  it('shrinks proportionally with KV quantisation', () => {
    const a = arch('llama-3.1-8b');
    expect(kvCacheBytes(a, 8192, 'q8_0')).toBe(kvCacheBytes(a, 8192, 'f16') / 2);
    expect(kvCacheBytes(a, 8192, 'q4_0')).toBe(kvCacheBytes(a, 8192, 'f16') / 4);
  });

  it('rewards grouped-query attention', () => {
    // Qwen2.5-Coder-7B has 4 kv heads vs 28 attention heads: a 7x saving
    // versus a hypothetical full multi-head config.
    const a = arch('qwen2.5-coder-7b');
    const gqa = kvCacheBytes(a, 32768);
    const mha = kvCacheBytes({ ...a, kvHeads: a.attnHeads }, 32768);
    expect(mha / gqa).toBeCloseTo(7, 1);
  });

  it('dominates the footprint at long context', () => {
    // The headline claim this project exists to correct: a model whose weights
    // fit easily does NOT necessarily fit at full context.
    const a = arch('llama-3.1-8b');
    const weights = weightBytes(a, getQuant('q4_k_m'));
    const kv = kvCacheBytes(a, 131072);
    expect(kv).toBeGreaterThan(weights * 3);
  });
});

describe('logitsBytes', () => {
  it('stays negligible even for a 262k vocabulary', () => {
    // Guards against the intuition that a huge vocab blows the memory budget:
    // single-position decode logits are ~1 MiB, not ~1 GiB. Documented so that
    // nobody "optimises" this term thinking it matters.
    expect(logitsBytes(arch('gemma-3-4b')) / MiB).toBeCloseTo(1, 1);
    expect(logitsBytes(arch('mistral-7b-v0.3')) / MiB).toBeCloseTo(0.125, 2);
  });

  it('is dwarfed by the KV cache in every seed model', () => {
    for (const [id, a] of models) {
      expect(logitsBytes(a), id).toBeLessThan(kvCacheBytes(a, 2048));
    }
  });
});

describe('computeMemory', () => {
  it('total equals the sum of its parts', () => {
    const m = computeMemory({
      arch: arch('qwen3-8b'),
      quant: getQuant('q4_k_m'),
      context: 8192,
      engine: llamacpp,
    });
    expect(m.total).toBeCloseTo(m.weights + m.kvCache + m.logits + m.overhead, 5);
  });

  it('scales the KV cache with batch size', () => {
    const base = { arch: arch('qwen3-8b'), quant: getQuant('q4_k_m'), context: 4096, engine: llamacpp };
    const b1 = computeMemory({ ...base, batch: 1 });
    const b4 = computeMemory({ ...base, batch: 4 });
    expect(b4.kvCache).toBe(b1.kvCache * 4);
    // Weights are shared across sequences and must NOT scale.
    expect(b4.weights).toBe(b1.weights);
  });

  it('puts an 8B Q4 model at 8k context in the 6GB range', () => {
    const m = computeMemory({
      arch: arch('llama-3.1-8b'),
      quant: getQuant('q4_k_m'),
      context: 8192,
      engine: llamacpp,
    });
    const gb = m.total / GiB;
    expect(gb).toBeGreaterThan(5.5);
    expect(gb).toBeLessThan(7);
  });
});

describe('maxContextForBudget', () => {
  it('agrees with computeMemory at the boundary', () => {
    const a = arch('llama-3.1-8b');
    const quant = getQuant('q4_k_m');
    const budget = 12 * GiB;
    const ctx = maxContextForBudget(a, quant, llamacpp, budget);
    expect(ctx).toBeGreaterThan(0);

    const atLimit = computeMemory({ arch: a, quant, context: ctx, engine: llamacpp });
    expect(atLimit.total).toBeLessThanOrEqual(budget);

    // One more token's worth of slack should not exist: stepping well past the
    // reported ceiling must overflow the budget.
    if (ctx < a.maxContext) {
      const over = computeMemory({ arch: a, quant, context: ctx + 1024, engine: llamacpp });
      expect(over.total).toBeGreaterThan(budget);
    }
  });

  it('never promises more than the model architecture supports', () => {
    const a = arch('phi-4-14b'); // maxContext 16384
    const ctx = maxContextForBudget(a, getQuant('q4_k_m'), llamacpp, 256 * GiB);
    expect(ctx).toBe(a.maxContext);
  });

  it('returns 0 when the weights alone do not fit', () => {
    const ctx = maxContextForBudget(arch('gpt-oss-120b'), getQuant('q8_0'), llamacpp, 8 * GiB);
    expect(ctx).toBe(0);
  });
});
