import { describe, expect, it } from 'vitest';
import { MIN_COMPARABLE_SERIES, contested, normalise, rollup, summarise } from '../ratings.js';
import type { Rating, RatingSource } from '../types.js';

const SOURCES: RatingSource[] = [
  { id: 'a', name: 'A', url: 'https://a', kind: 'automated-benchmark', dimensions: ['coding'], access: 'file', contaminationResistant: false, refreshCadence: 'monthly', independent: true, notes: '' },
  { id: 'b', name: 'B', url: 'https://b', kind: 'automated-benchmark', dimensions: ['coding'], access: 'file', contaminationResistant: true, refreshCadence: 'monthly', independent: true, notes: '' },
  { id: 'vendor', name: 'Vendor', url: 'https://v', kind: 'vendor-reported', dimensions: ['coding'], access: 'manual', contaminationResistant: false, refreshCadence: 'static', independent: false, notes: '' },
];

const r = (o: Partial<Rating> & Pick<Rating, 'modelId' | 'sourceId' | 'rawScore'>): Rating => ({
  dimension: 'coding', benchmark: 'bench', scale: { kind: 'pass-rate', min: 0, max: 100 },
  precision: 'bf16', retrievedAt: '2026-12-01', sourceUrl: 'https://x', selfReported: false, ...o,
});

/** A series of `n` models with evenly spaced scores on one benchmark. */
function series(n: number, sourceId = 'a', benchmark = 'bench'): Rating[] {
  return Array.from({ length: n }, (_, i) =>
    r({ modelId: `m${i + 1}`, sourceId, benchmark, rawScore: (i / (n - 1)) * 100 }),
  );
}

describe('normalise', () => {
  it('maps a large enough series onto 0-100 relative to the other models', () => {
    const rs = series(5);
    const n = normalise(rs);
    expect(n.get(rs[0]!)).toBe(0);
    expect(n.get(rs[2]!)).toBe(50);
    expect(n.get(rs[4]!)).toBe(100);
  });

  it('refuses to normalise a series that is too small to mean anything', () => {
    // Regression test. With two models, min-max awards exactly 0 and 100 —
    // which gave Llama 3.1 8B a coding score of 0 for being the lower of the
    // two models EvalPlus and our registry had in common.
    const rs = series(MIN_COMPARABLE_SERIES - 1);
    const n = normalise(rs);
    for (const x of rs) expect(n.get(x)).toBeUndefined();
  });

  it('normalises each (source, benchmark) separately', () => {
    // Elo near 1200 and a pass rate near 40 must not be scaled together.
    const pass = series(5, 'a', 'pass');
    const elo = Array.from({ length: 5 }, (_, i) =>
      r({ modelId: `m${i + 1}`, sourceId: 'b', benchmark: 'elo',
          rawScore: 1100 + i * 50, scale: { kind: 'elo', min: 0, max: 2000 } }),
    );
    const n = normalise([...pass, ...elo]);
    expect(n.get(pass[0]!)).toBe(0);
    expect(n.get(pass[4]!)).toBe(100);
    expect(n.get(elo[0]!)).toBe(0);
    expect(n.get(elo[4]!)).toBe(100);
  });

  it('does not crash on a single-model series', () => {
    const rs = [r({ modelId: 'm1', sourceId: 'a', rawScore: 42 })];
    expect(normalise(rs).get(rs[0]!)).toBeUndefined();
  });
});

describe('rollup', () => {
  // Two sources that rank m1 at opposite extremes, each over a series large
  // enough to normalise.
  const all = [
    r({ modelId: 'm1', sourceId: 'a', benchmark: 'x', rawScore: 100 }),
    ...Array.from({ length: 4 }, (_, i) =>
      r({ modelId: `f${i}`, sourceId: 'a', benchmark: 'x', rawScore: i * 10 })),
    r({ modelId: 'm1', sourceId: 'b', benchmark: 'y', rawScore: 0 }),
    ...Array.from({ length: 4 }, (_, i) =>
      r({ modelId: `f${i}`, sourceId: 'b', benchmark: 'y', rawScore: 10 + i * 10 })),
  ];

  it('always keeps the published scores, comparable or not', () => {
    const [dim] = rollup('m1', all, SOURCES);
    expect(dim!.raw).toHaveLength(2);
    expect(dim!.raw.map((x) => x.score).sort()).toEqual([0, 100]);
  });

  it('marks a dimension incomparable when no series is large enough', () => {
    const small = [
      r({ modelId: 'm1', sourceId: 'a', rawScore: 50 }),
      r({ modelId: 'm2', sourceId: 'a', rawScore: 10 }),
    ];
    const [dim] = rollup('m1', small, SOURCES);
    expect(dim!.comparable).toBe(false);
    expect(dim!.median).toBeUndefined();
    expect(dim!.raw).toHaveLength(1);
  });

  it('reports the range when sources disagree, not just an average', () => {
    const [dim] = rollup('m1', all, SOURCES);
    expect(dim!.n).toBe(2);
    expect(dim!.min).toBe(0);
    expect(dim!.max).toBe(100);
    expect(dim!.spread).toBe(100);
    expect(dim!.median).toBe(50);
  });

  it('excludes vendor-reported scores by default', () => {
    const withVendor = [...all, r({ modelId: 'm1', sourceId: 'vendor', benchmark: 'z', rawScore: 99, selfReported: true })];
    expect(rollup('m1', withVendor, SOURCES)[0]!.n).toBe(2);
    expect(rollup('m1', withVendor, SOURCES, { independentOnly: false })[0]!.n).toBe(3);
  });

  it('flags a dimension measured on quantised weights', () => {
    const q = [
      r({ modelId: 'm1', sourceId: 'a', rawScore: 50, precision: 'quantised', quantId: 'q4_k_m' }),
      r({ modelId: 'm2', sourceId: 'a', rawScore: 10, precision: 'quantised', quantId: 'q4_k_m' }),
    ];
    expect(rollup('m1', q, SOURCES)[0]!.allFullPrecision).toBe(false);
  });

  it('returns nothing for a model with no ratings', () => {
    expect(rollup('unknown', all, SOURCES)).toEqual([]);
  });
});

describe('summarise', () => {
  it('returns undefined rather than inventing a score', () => {
    expect(summarise([])).toBeUndefined();
  });

  it('returns undefined when nothing is comparable', () => {
    // The important case: scores exist but no placing is meaningful. Better
    // no headline figure than a confident one built from two data points.
    const s = summarise(rollup('m1', [
      r({ modelId: 'm1', sourceId: 'a', rawScore: 100 }),
      r({ modelId: 'm2', sourceId: 'a', rawScore: 0 }),
    ], SOURCES));
    expect(s).toBeUndefined();
  });

  it('calls one source on one dimension thin', () => {
    const s = summarise(rollup('m1', series(5), SOURCES));
    expect(s!.confidence).toBe('thin');
    expect(s!.sources).toBe(1);
  });

  it('calls three sources across three dimensions broad', () => {
    const rs: Rating[] = [];
    for (const dim of ['coding', 'reasoning', 'math'] as const) {
      for (const src of ['a', 'b', 'vendor'] as const) {
        rs.push(r({ modelId: 'm1', sourceId: src, dimension: dim, benchmark: `${src}-${dim}`, rawScore: 80 }));
        for (let i = 0; i < MIN_COMPARABLE_SERIES; i++) {
          rs.push(r({ modelId: `f${i}`, sourceId: src, dimension: dim, benchmark: `${src}-${dim}`, rawScore: i * 15 }));
        }
      }
    }
    const s = summarise(rollup('m1', rs, SOURCES, { independentOnly: false }));
    expect(s!.confidence).toBe('broad');
    expect(s!.dimensions).toBe(3);
  });
});

describe('contested', () => {
  it('surfaces only dimensions where several sources disagree sharply', () => {
    const rs = [
      r({ modelId: 'm1', sourceId: 'a', benchmark: 'x', rawScore: 100 }),
      ...Array.from({ length: 4 }, (_, i) => r({ modelId: `f${i}`, sourceId: 'a', benchmark: 'x', rawScore: i * 10 })),
      r({ modelId: 'm1', sourceId: 'b', benchmark: 'y', rawScore: 0 }),
      ...Array.from({ length: 4 }, (_, i) => r({ modelId: `f${i}`, sourceId: 'b', benchmark: 'y', rawScore: 10 + i * 10 })),
    ];
    expect(contested(rollup('m1', rs, SOURCES))).toHaveLength(1);
    expect(contested(rollup('m1', rs, SOURCES), 150)).toHaveLength(0);
  });

  it('never flags an incomparable dimension, which has no spread', () => {
    const rs = [
      r({ modelId: 'm1', sourceId: 'a', benchmark: 'x', rawScore: 100 }),
      r({ modelId: 'm1', sourceId: 'b', benchmark: 'y', rawScore: 0 }),
    ];
    expect(contested(rollup('m1', rs, SOURCES))).toHaveLength(0);
  });
});
