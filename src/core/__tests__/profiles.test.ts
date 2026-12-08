import { describe, expect, it } from 'vitest';
import { matchProfile, uncoveredPriorities } from '../profiles.js';
import {
  BENCHMARKS,
  MODELS,
  PROFILES,
  RATINGS,
  RATING_SOURCES,
  getDevice,
  getEngine,
  getProfile,
} from '../data.js';
import { getQuant } from '../quants.js';
import { DIMENSION_LABELS, type Dimension } from '../types.js';

const q4 = getQuant('q4_k_m');
const cuda = getEngine('llama-cpp-cuda');
const metal = getEngine('llama-cpp-metal');

function run(profileId: string, deviceId: string, context = 32768) {
  const profile = getProfile(profileId)!;
  const device = getDevice(deviceId);
  return matchProfile({
    profile, models: MODELS, device,
    engine: device.vendor === 'apple' ? metal : cuda,
    quant: q4, context, ratings: RATINGS, sources: RATING_SOURCES,
  });
}

describe('data integrity of the new registries', () => {
  it('every profile priority is a known dimension', () => {
    const known = new Set(Object.keys(DIMENSION_LABELS) as Dimension[]);
    for (const p of PROFILES) {
      for (const d of p.priorities) expect(known.has(d), `${p.id} -> ${d}`).toBe(true);
    }
  });

  it('every keyBenchmark resolves to a benchmark we describe', () => {
    const ids = new Set(BENCHMARKS.map((b) => b.id));
    for (const p of PROFILES) {
      for (const b of p.keyBenchmarks) expect(ids.has(b), `${p.id} -> ${b}`).toBe(true);
    }
  });

  it('every benchmark declares what it does NOT measure', () => {
    // The field that keeps the guidance honest, so it is not optional in practice.
    for (const b of BENCHMARKS) {
      expect(b.doesNotMeasure.length, b.id).toBeGreaterThan(20);
      expect(b.gotcha.length, b.id).toBeGreaterThan(20);
    }
  });

  it('a saturated benchmark is never marked highly relevant for local models', () => {
    for (const b of BENCHMARKS) {
      if (b.saturated) expect(b.localRelevance, b.id).not.toBe('high');
    }
  });
});

describe('hard requirements decide viability', () => {
  it('rejects text-only models for an image task', () => {
    const matches = run('vision-documents', 'rtx-4090-24gb');
    for (const m of matches) {
      const model = MODELS.find((x) => x.id === m.modelId)!;
      if (!model.capabilities.vision) {
        expect(m.verdict, m.modelId).toBe('unsuitable');
        expect(m.fails.join(' ')).toMatch(/cannot read images/i);
      }
    }
    // And at least one vision model should survive.
    expect(matches.some((m) => m.verdict !== 'unsuitable')).toBe(true);
  });

  it('rejects models with no tool calling for a coding agent', () => {
    const matches = run('coding-agent', 'rtx-4090-24gb');
    const noTools = MODELS.filter((m) => !m.capabilities.toolCalling).map((m) => m.id);
    for (const id of noTools) {
      expect(matches.find((m) => m.modelId === id)!.verdict, id).toBe('unsuitable');
    }
  });

  it('distinguishes "model cannot" from "this machine cannot"', () => {
    // Long summarisation needs 64k. On a small device a capable model should
    // fail for a DEVICE reason, which has a different remedy than a model
    // that simply does not support the context.
    const small = run('long-summarisation', 'apple-m1-8gb', 131072);
    const deviceLimited = small.filter((m) => m.fails.some((f) => /fits on this device/.test(f)));
    expect(deviceLimited.length).toBeGreaterThan(0);

    const big = run('long-summarisation', 'apple-m3-ultra-256gb', 131072);
    expect(big.filter((m) => m.verdict !== 'unsuitable').length).toBeGreaterThan(
      small.filter((m) => m.verdict !== 'unsuitable').length,
    );
  });

  it('enforces the latency floor, which differs sharply by task', () => {
    // Isolated with two synthetic profiles identical except for the floor, so
    // the assertion tests the logic rather than today's data. Real profiles
    // vary context as well as latency, which confounds the two.
    const device = getDevice('rtx-3060-12gb');
    const common = {
      models: MODELS, device, engine: cuda, quant: q4, context: 8192,
      ratings: RATINGS, sources: RATING_SOURCES,
    };
    const base = { id: 'x', name: 'X', summary: '', priorities: [], keyBenchmarks: [], pitfall: '' };

    const strict = matchProfile({ ...common, profile: { ...base, requires: { minDecodeTps: 80 } } });
    const lax = matchProfile({ ...common, profile: { ...base, requires: { minDecodeTps: 5 } } });

    const strictOk = new Set(strict.filter((m) => m.verdict !== 'unsuitable').map((m) => m.modelId));
    const laxOk = new Set(lax.filter((m) => m.verdict !== 'unsuitable').map((m) => m.modelId));

    // A higher floor can only ever admit fewer models, never more.
    expect(strictOk.size).toBeLessThan(laxOk.size);
    for (const id of strictOk) expect(laxOk.has(id), id).toBe(true);

    // And the failure message names the floor that was missed.
    const rejected = strict.find((m) => !strictOk.has(m.modelId) && m.decodeTps > 5)!;
    expect(rejected.fails.some((f) => /below the 80/.test(f))).toBe(true);
  });

  it('a model that does not fit at all is unsuitable for everything', () => {
    const matches = run('chat-assistant', 'apple-m1-8gb', 8192);
    const huge = matches.find((m) => m.modelId === 'gpt-oss-120b')!;
    expect(huge.verdict).toBe('unsuitable');
  });
});

describe('ratings reorder but never decide', () => {
  it('calls a model with no measured priority viable, not recommended', () => {
    // The key honesty property: absence of evidence is not evidence of
    // unsuitability, and it is not a recommendation either.
    const matches = run('creative-writing', 'rtx-4090-24gb', 16384);
    const ok = matches.filter((m) => m.verdict !== 'unsuitable');
    expect(ok.length).toBeGreaterThan(0);
    for (const m of ok) {
      if (m.measuredPriorities === 0) {
        expect(m.verdict).toBe('viable');
        expect(m.unknowns.length).toBeGreaterThan(0);
      }
    }
  });

  it('marks a model measured only with evidence and no failures', () => {
    const matches = run('coding-agent', 'rtx-4090-24gb');
    for (const m of matches.filter((x) => x.verdict === 'measured')) {
      expect(m.fails).toEqual([]);
      expect(m.evidence.length).toBeGreaterThan(0);
    }
  });

  it('does not treat a bad score as an endorsement', () => {
    // Regression test. Gemma 3 27B's Aider pass@2 is 4.9%, among the worst
    // measured, yet it clears every hard requirement for a coding agent on a
    // 4090. It must be reported as measured — evidence exists — and its
    // actual score must be available, never hidden behind a positive label.
    const matches = run('coding-agent', 'rtx-4090-24gb');
    const g = matches.find((m) => m.modelId === 'gemma-3-27b');
    if (g && g.verdict !== 'unsuitable') {
      expect(g.verdict).toBe('measured');
      const aider = g.evidence.find((e) => /Aider Polyglot/.test(e.benchmark));
      expect(aider).toBeDefined();
      expect(aider!.score).toBeLessThan(10);
    }
  });

  it('never reports evidence from a dimension the profile does not prioritise', () => {
    for (const profile of PROFILES) {
      const wanted = new Set(profile.priorities);
      for (const m of run(profile.id, 'rtx-4090-24gb')) {
        for (const e of m.evidence) expect(wanted.has(e.dimension), `${profile.id}/${m.modelId}`).toBe(true);
      }
    }
  });

  it('reports unknowns for priorities nobody has measured', () => {
    const profile = getProfile('rag-qa')!;
    const matches = run('rag-qa', 'rtx-4090-24gb');
    // `long-context` was the example here until RULER was ingested, at which
    // point this test failed — correctly, because the gap had been filled.
    // `reasoning` is used instead: its only sources (LiveBench, Artificial
    // Analysis) cannot be read automatically, so nothing supplies it.
    const uncovered = uncoveredPriorities(profile, matches);
    expect(uncovered).toContain('reasoning');
    expect(uncovered).not.toContain('long-context');
  });
});

describe('ordering', () => {
  it('puts measured before viable before unsuitable', () => {
    const RANK = { measured: 0, viable: 1, unsuitable: 2 } as const;
    for (const profile of PROFILES) {
      const matches = run(profile.id, 'rtx-4090-24gb');
      for (let i = 1; i < matches.length; i++) {
        expect(RANK[matches[i]!.verdict]).toBeGreaterThanOrEqual(RANK[matches[i - 1]!.verdict]);
      }
    }
  });

  it('produces a result for every model, for every profile, on every device', () => {
    for (const profile of PROFILES) {
      for (const deviceId of ['apple-m1-8gb', 'rtx-4090-24gb', 'apple-m4-max-128gb', 'cpu-ddr4-3200-64gb']) {
        const matches = run(profile.id, deviceId);
        expect(matches).toHaveLength(MODELS.length);
        for (const m of matches) {
          expect(Number.isFinite(m.decodeTps), `${profile.id}/${deviceId}/${m.modelId}`).toBe(true);
          expect(m.meets.length + m.fails.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
