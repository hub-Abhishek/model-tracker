import { describe, expect, it } from 'vitest';
import { quantsFor } from '../builds.js';
import { MODELS, getModel } from '../data.js';
import { weightBytes } from '../memory.js';
import { parameterShares } from '../shares.js';

describe('quantsFor', () => {
  it('sizes a build from its real file', () => {
    const m = getModel('qwen3-8b');
    for (const d of m.downloads!) {
      const q = quantsFor(m).find((x) => x.id === d.quant)!;
      expect(weightBytes(m.arch, q)).toBeCloseTo(d.bytes, -1);
    }
  });

  it('never offers a GGUF level nobody has published', () => {
    for (const m of MODELS.filter((x) => x.downloads?.length)) {
      const have = new Set(m.downloads!.map((d) => d.quant));
      for (const q of quantsFor(m).filter((x) => x.family === 'gguf')) expect(have.has(q.id), `${m.id} ${q.id}`).toBe(true);
    }
  });

  it('offers only the original weights when they ship already quantised', () => {
    const q = quantsFor(getModel('gpt-oss-20b')).filter((x) => x.family === 'gguf' || x.family === 'native');
    expect(q.map((x) => x.id)).toEqual(['mxfp4']);
  });
});

describe('parameterShares', () => {
  it('accounts for all of Qwen3 8B', () => {
    const s = parameterShares(getModel('qwen3-8b').arch)!;
    expect(s.feedforward).toBeCloseTo(0.664, 3);
    expect(Object.values(s).reduce((a, b) => a + b)).toBeCloseTo(1, 3);
  });

  it('says nothing when the parts do not add up', () => {
    // The published count includes a vision tower that the config's text part does not describe.
    expect(parameterShares(getModel('gemma-3-4b').arch)).toBeUndefined();
  });

  it('never claims more than the whole, for any model', () => {
    for (const m of MODELS) {
      const s = parameterShares(m.arch);
      if (s) expect(Object.values(s).reduce((a, b) => a + b), m.id).toBeLessThan(1.006);
    }
  });
});
