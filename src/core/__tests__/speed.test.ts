import { describe, expect, it } from 'vitest';
import { bytesPerToken, effectiveBandwidthGBs, estimateSpeed, usabilityBand } from '../speed.js';
import { getQuant } from '../quants.js';
import { getDevice, getEngine } from '../data.js';
import type { ModelArch } from '../types.js';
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

describe('bytesPerToken', () => {
  it('uses ACTIVE params, which is the whole point of MoE', () => {
    const dense = bytesPerToken(arch('qwen3-32b'), q4, 4096);
    const moe = bytesPerToken(arch('qwen3-30b-a3b'), q4, 4096);
    // Similar total size, ~10x fewer active params -> far less to read.
    expect(dense / moe).toBeGreaterThan(4);
  });

  it('grows with context because the KV cache is re-read every token', () => {
    const a = arch('llama-3.1-8b');
    expect(bytesPerToken(a, q4, 32768)).toBeGreaterThan(bytesPerToken(a, q4, 1024));
  });
});

describe('effectiveBandwidthGBs', () => {
  it('returns full bandwidth when fully resident', () => {
    const d = getDevice('rtx-4090-24gb');
    expect(effectiveBandwidthGBs(d, 1)).toBe(d.bandwidthGBs);
  });

  it('falls off a cliff rather than degrading linearly', () => {
    // THE key behaviour. With 90% resident, an arithmetic average would predict
    // ~90% of peak. The harmonic reality is far worse, which matches the widely
    // reported experience that a model one layer too large becomes unusable.
    const d = getDevice('rtx-4090-24gb'); // 1008 GB/s VRAM, 16 GB/s PCIe
    const eff = effectiveBandwidthGBs(d, 0.9);
    const arithmetic = 0.9 * d.bandwidthGBs + 0.1 * 16;
    expect(eff).toBeLessThan(arithmetic / 5);
    expect(eff).toBeLessThan(160); // under 16% of peak despite 90% resident
  });

  it('is unaffected by residency on unified memory', () => {
    const d = getDevice('apple-m4-max-64gb');
    expect(effectiveBandwidthGBs(d, 0.5)).toBe(d.bandwidthGBs);
  });
});

describe('estimateSpeed — validation against reported real-world figures', () => {
  // These bands come from published community measurements. They are the
  // calibration anchors for the model: if a code change moves an estimate out
  // of its band, the change is wrong until proven otherwise.

  it('RTX 3070 8GB on a 7B Q4 lands in the reported 40-80 tok/s band', () => {
    const s = estimateSpeed({
      arch: arch('mistral-7b-v0.3'),
      quant: q4,
      device: getDevice('rtx-3070-8gb'),
      engine: cuda,
      context: 4096,
    });
    expect(s.decodeTps).toBeGreaterThan(40);
    expect(s.decodeTps).toBeLessThan(80);
  });

  it('RTX 5090 32GB on a 32B Q4 is in the right order of magnitude', () => {
    // Reported ~40-55 tok/s. Our purely theoretical estimate runs somewhat
    // optimistic because it assumes peak bandwidth; the band is widened to
    // reflect that known bias rather than hiding it.
    const s = estimateSpeed({
      arch: arch('qwen3-32b'),
      quant: q4,
      device: getDevice('rtx-5090-32gb'),
      engine: cuda,
      context: 4096,
    });
    expect(s.decodeTps).toBeGreaterThan(35);
    expect(s.decodeTps).toBeLessThan(80);
  });

  it('Apple M4 Pro on an 8B Q4 lands near the reported 35-45 tok/s', () => {
    const s = estimateSpeed({
      arch: arch('qwen3-8b'),
      quant: q4,
      device: getDevice('apple-m4-pro-48gb'),
      engine: metal,
      context: 4096,
    });
    expect(s.decodeTps).toBeGreaterThan(25);
    expect(s.decodeTps).toBeLessThan(50);
  });

  it('M1 8GB on a 3B Q4 is usable but not fast', () => {
    const s = estimateSpeed({
      arch: arch('llama-3.2-3b'),
      quant: q4,
      device: getDevice('apple-m1-8gb'),
      engine: metal,
      context: 2048,
    });
    expect(s.decodeTps).toBeGreaterThan(8);
    expect(s.decodeTps).toBeLessThan(40);
  });

  it('CPU-only inference is an order of magnitude slower than a GPU', () => {
    const common = { arch: arch('llama-3.1-8b'), quant: q4, context: 2048 };
    const gpu = estimateSpeed({ ...common, device: getDevice('rtx-4090-24gb'), engine: cuda });
    const cpu = estimateSpeed({
      ...common,
      device: getDevice('cpu-ddr5-6000-32gb'),
      engine: getEngine('llama-cpp-cpu'),
    });
    expect(gpu.decodeTps / cpu.decodeTps).toBeGreaterThan(8);
  });
});

describe('estimateSpeed — structural properties', () => {
  it('reports modelled confidence when there is no measurement', () => {
    const s = estimateSpeed({
      arch: arch('qwen3-8b'), quant: q4, device: getDevice('rtx-3090-24gb'), engine: cuda, context: 2048,
    });
    expect(s.confidence).toBe('modelled');
  });

  it('decode slows monotonically as the conversation grows', () => {
    const base = { arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-3090-24gb'), engine: cuda };
    const speeds = [1024, 8192, 32768, 131072].map(
      (context) => estimateSpeed({ ...base, context }).decodeTps,
    );
    for (let i = 1; i < speeds.length; i++) {
      expect(speeds[i]!).toBeLessThan(speeds[i - 1]!);
    }
    // And the long-context penalty is severe, not cosmetic.
    expect(speeds[0]! / speeds[3]!).toBeGreaterThan(2);
  });

  it('prefill is far faster than decode, as it is compute- not bandwidth-bound', () => {
    const s = estimateSpeed({
      arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-4090-24gb'), engine: cuda, context: 2048,
    });
    expect(s.prefillTps).toBeGreaterThan(s.decodeTps * 5);
  });

  it('TTFT scales with prompt length', () => {
    const base = { arch: arch('llama-3.1-8b'), quant: q4, device: getDevice('rtx-4090-24gb'), engine: cuda, context: 8192 };
    const short = estimateSpeed({ ...base, promptTokens: 500 });
    const long = estimateSpeed({ ...base, promptTokens: 5000 });
    expect(long.ttftSeconds / short.ttftSeconds).toBeCloseTo(10, 1);
  });

  it('a lower quant is faster, because there is less to read', () => {
    const base = { arch: arch('llama-3.1-8b'), device: getDevice('rtx-3090-24gb'), engine: cuda, context: 4096 };
    const q8 = estimateSpeed({ ...base, quant: getQuant('q8_0') });
    const q4s = estimateSpeed({ ...base, quant: getQuant('q4_k_m') });
    expect(q4s.decodeTps).toBeGreaterThan(q8.decodeTps);
  });
});

describe('usabilityBand', () => {
  it('maps the reported fluency thresholds', () => {
    expect(usabilityBand(120)).toBe('instant');
    expect(usabilityBand(45)).toBe('interactive');
    expect(usabilityBand(20)).toBe('usable');
    expect(usabilityBand(8)).toBe('sluggish');
    expect(usabilityBand(2)).toBe('painful');
  });
});
