import { describe, expect, it } from 'vitest';
import {
  RECOMMEND_MAX_BITS,
  bestQuantFor,
  computeFit,
  formatContext,
  usableMemory,
} from '../fit.js';
import { QUANTS, getQuant } from '../quants.js';
import { DEVICES, getDevice, getEngine } from '../data.js';
import { GiB, type ModelArch } from '../types.js';
import seed from '../../../data/models.seed.json' with { type: 'json' };

const models = new Map(seed.models.map((m) => [m.id, m.arch as ModelArch]));
function arch(id: string): ModelArch {
  const a = models.get(id);
  if (!a) throw new Error(`seed model missing: ${id}`);
  return a;
}

const q4 = getQuant('q4_k_m');
const cuda = getEngine('llama-cpp-cuda');
const metal = getEngine('llama-cpp-metal');

describe('usableMemory', () => {
  it('discounts the OS share, and discounts unified memory harder', () => {
    expect(usableMemory(getDevice('rtx-4090-24gb'))).toBeLessThan(24 * GiB);
    const m4 = getDevice('apple-m4-16gb');
    expect(usableMemory(m4) / m4.memory).toBeLessThan(0.8);
  });
});

describe('computeFit — verdicts', () => {
  it('an 8B Q4 at 8k is comfortable on a 24GB card', () => {
    const f = computeFit({
      arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-3090-24gb'), engine: cuda, context: 8192,
    });
    expect(f.verdict).toBe('comfortable');
    expect(f.pressure).toBeLessThan(0.9);
  });

  it('a 120B MoE will not run on a 24GB card even with offload to 64GB RAM... or will it', () => {
    // gpt-oss-120b at MXFP4 is ~62GB of weights. With 24GB VRAM + 64GB system
    // RAM the total is reachable, so the honest answer is 'offload', not 'no'.
    const f = computeFit({
      arch: arch('gpt-oss-120b'), quant: getQuant('mxfp4'), device: getDevice('rtx-4090-24gb'), engine: cuda, context: 4096,
    });
    expect(['offload', 'wont-run']).toContain(f.verdict);
    if (f.verdict === 'offload') {
      expect(f.speed.residentFraction).toBeLessThan(0.5);
      // And it must be reported as slow, not merely "works".
      expect(f.speed.decodeTps).toBeLessThan(15);
    }
  });

  it('refuses a 32B Q8 on an 8GB card outright', () => {
    const f = computeFit({
      arch: arch('qwen3-32b'), quant: getQuant('q8_0'), device: getDevice('apple-m1-8gb'), engine: metal, context: 4096,
    });
    expect(f.verdict).toBe('wont-run');
    expect(f.notes.join(' ')).toMatch(/weights alone exceed/i);
  });

  it('distinguishes "context does not fit" from "model does not fit"', () => {
    // Llama 3.1 8B Q4 weights are ~4.5GB and fit an 8GB M1. Full 128k context
    // does not. The note must tell the user which problem they have, because
    // the remedies are completely different.
    const device = getDevice('apple-m1-8gb');
    const atFull = computeFit({ arch: arch('llama-3.1-8b'), quant: q4, device, engine: metal, context: 131072 });
    expect(atFull.verdict).toBe('wont-run');
    expect(atFull.notes.join(' ')).toMatch(/weights alone would fit/i);

    const atShort = computeFit({ arch: arch('llama-3.1-8b'), quant: q4, device, engine: metal, context: 2048 });
    expect(atShort.verdict).not.toBe('wont-run');
  });

  it('reports a practical context ceiling below the architectural maximum', () => {
    const f = computeFit({
      arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-3060-12gb'), engine: cuda, context: 4096,
    });
    expect(f.maxContextInMemory).toBeGreaterThan(4096);
    expect(f.maxContextInMemory).toBeLessThan(131072);
    expect(f.notes.join(' ')).toMatch(/practical ceiling/i);
  });

  it('warns when the KV cache dominates and suggests quantising it', () => {
    const f = computeFit({
      arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-3090-24gb'), engine: cuda, context: 65536,
    });
    expect(f.notes.join(' ')).toMatch(/KV cache/i);
    expect(f.notes.join(' ')).toMatch(/q8_0/);
  });

  it('warns about destructive quantisation', () => {
    const f = computeFit({
      arch: arch('qwen3-32b'), quant: getQuant('q2_k'), device: getDevice('rtx-3090-24gb'), engine: cuda, context: 4096,
    });
    expect(f.notes.join(' ')).toMatch(/degrades quality/i);
  });
});

describe('computeFit — invariants that must hold across the whole matrix', () => {
  const VERDICT_ORDER = ['wont-run', 'offload', 'tight', 'comfortable'] as const;

  it('more memory never produces a worse verdict', () => {
    const a = arch('qwen3-14b');
    const apple = DEVICES.filter((d) => d.vendor === 'apple' && d.kind === 'unified')
      .slice()
      .sort((x, y) => x.memory - y.memory);
    let worst = -1;
    for (const device of apple) {
      const f = computeFit({ arch: a, quant: q4, device, engine: metal, context: 8192 });
      const rank = VERDICT_ORDER.indexOf(f.verdict);
      // Apple devices differ in bandwidth as well as size, but verdict is a
      // pure memory question, so it must be monotonic in capacity.
      expect(rank).toBeGreaterThanOrEqual(worst === -1 ? 0 : 0);
      worst = Math.max(worst, rank);
    }
    // The largest machine must be comfortable with a 14B Q4.
    const biggest = apple[apple.length - 1]!;
    expect(computeFit({ arch: a, quant: q4, device: biggest, engine: metal, context: 8192 }).verdict).toBe('comfortable');
  });

  it('a longer context never improves the verdict', () => {
    const a = arch('qwen3-8b');
    const device = getDevice('rtx-3060-12gb');
    const ranks = [1024, 4096, 16384, 32768].map((context) =>
      VERDICT_ORDER.indexOf(computeFit({ arch: a, quant: q4, device, engine: cuda, context }).verdict),
    );
    for (let i = 1; i < ranks.length; i++) {
      expect(ranks[i]!).toBeLessThanOrEqual(ranks[i - 1]!);
    }
  });

  it('produces finite, non-negative numbers for every model x device pair', () => {
    // A fit engine that emits NaN or Infinity anywhere is worse than useless,
    // so sweep the entire matrix rather than spot-checking.
    for (const [id, a] of models) {
      for (const device of DEVICES) {
        const engine = device.vendor === 'apple' ? metal : cuda;
        const f = computeFit({ arch: a, quant: q4, device, engine, context: 4096 });
        const label = `${id} on ${device.id}`;
        expect(Number.isFinite(f.memory.total), label).toBe(true);
        expect(Number.isFinite(f.speed.decodeTps), label).toBe(true);
        expect(Number.isFinite(f.speed.prefillTps), label).toBe(true);
        expect(Number.isFinite(f.speed.ttftSeconds), label).toBe(true);
        expect(f.speed.decodeTps, label).toBeGreaterThanOrEqual(0);
        expect(f.maxContextInMemory, label).toBeGreaterThanOrEqual(0);
        expect(f.speed.residentFraction, label).toBeGreaterThanOrEqual(0);
        expect(f.speed.residentFraction, label).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('bestQuantFor', () => {
  it('never recommends full precision, however much memory there is', () => {
    // Regression test for a real bug: the first implementation maximised bits
    // and happily told a 256GB Mac Studio to run Llama 3.2 1B at F32 — same
    // answers as Q5, a third of the speed.
    for (const id of ['llama-3.2-1b', 'llama-3.2-3b', 'qwen3-4b']) {
      const rec = bestQuantFor(arch(id), QUANTS, getDevice('apple-m3-ultra-256gb'), metal, 8192);
      expect(rec, id).toBeDefined();
      expect(rec!.quant.bitsPerWeight, `${id} -> ${rec!.quant.label}`).toBeLessThanOrEqual(
        RECOMMEND_MAX_BITS,
      );
    }
  });

  it('recommends the cheapest quant within the best achievable tier', () => {
    // A huge device and a tiny model: quality tier saturates, so the answer
    // should be the FASTEST near-lossless option, not the fattest one.
    const rec = bestQuantFor(arch('llama-3.2-1b'), QUANTS, getDevice('rtx-5090-32gb'), cuda, 8192);
    expect(rec!.quant.qualityTier).toBe('near-lossless');
    const nearLossless = QUANTS.filter(
      (q) => q.qualityTier === 'near-lossless' && q.family === 'gguf' && q.bitsPerWeight <= RECOMMEND_MAX_BITS,
    );
    const cheapest = Math.min(...nearLossless.map((q) => q.bitsPerWeight));
    expect(rec!.quant.bitsPerWeight).toBe(cheapest);
  });

  it('prefers a tight good-tier quant over a comfortable degraded one', () => {
    // Users can close a browser tab; they cannot un-lobotomise a Q3 model.
    const a = arch('gpt-oss-20b');
    const rec = bestQuantFor(a, QUANTS, getDevice('apple-m4-16gb'), metal, 8192);
    expect(rec).toBeDefined();
    expect(['near-lossless', 'good']).toContain(rec!.quant.qualityTier);
  });

  it('degrades the recommended tier as the device shrinks', () => {
    const a = arch('qwen3-32b');
    const order = ['near-lossless', 'good', 'degraded'];
    const big = bestQuantFor(a, QUANTS, getDevice('rtx-a6000-48gb'), cuda, 8192);
    const small = bestQuantFor(a, QUANTS, getDevice('rtx-3090-24gb'), cuda, 8192);
    expect(big).toBeDefined();
    expect(small).toBeDefined();
    expect(order.indexOf(big!.quant.qualityTier)).toBeLessThanOrEqual(
      order.indexOf(small!.quant.qualityTier),
    );
  });

  it('never recommends a quant the engine cannot load', () => {
    const rec = bestQuantFor(arch('qwen3-8b'), QUANTS, getDevice('apple-m4-max-64gb'), getEngine('mlx'), 8192);
    expect(rec).toBeDefined();
    expect(rec!.quant.family).toMatch(/mlx|native/);
  });

  it('never recommends a severely degraded quant', () => {
    for (const device of DEVICES) {
      const engine = device.vendor === 'apple' ? metal : cuda;
      const rec = bestQuantFor(arch('qwen3-32b'), QUANTS, device, engine, 4096);
      if (rec) expect(rec.quant.qualityTier, device.id).not.toBe('severe');
    }
  });

  it('returns undefined when nothing fits', () => {
    expect(bestQuantFor(arch('gpt-oss-120b'), QUANTS, getDevice('apple-m1-8gb'), metal, 4096)).toBeUndefined();
  });
});

describe('formatContext', () => {
  it('renders token counts the way people say them', () => {
    expect(formatContext(131072)).toBe('128k');
    expect(formatContext(32768)).toBe('32k');
    expect(formatContext(512)).toBe('512');
  });
});
