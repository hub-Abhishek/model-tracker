import { describe, expect, it } from 'vitest';
import { EFFECTIVE_CONTEXT, MODELS, RATINGS, RATING_SOURCES, getDevice, getEffectiveContext, getEngine, getProfile } from '../data.js';
import { computeFit } from '../fit.js';
import { matchProfile } from '../profiles.js';
import { getQuant } from '../quants.js';
import { parseLength } from '../../ingest/ruler.js';
import type { EffectiveContext } from '../types.js';

const q4 = getQuant('q4_k_m');
const cuda = getEngine('llama-cpp-cuda');

describe('parseLength', () => {
  it('reads plain, at-least and below forms', () => {
    expect(parseLength('128K')).toEqual({ tokens: 131072, bound: 'exact' });
    expect(parseLength('>128K')).toEqual({ tokens: 131072, bound: 'at-least' });
    expect(parseLength('<4K')).toEqual({ tokens: 4096, bound: 'below' });
    expect(parseLength('64k')).toEqual({ tokens: 65536, bound: 'exact' });
    expect(parseLength('1M')).toEqual({ tokens: 1048576, bound: 'exact' });
  });

  it('rejects anything it cannot read instead of guessing', () => {
    // A blank cell or a "TBD" must not become a number.
    for (const bad of ['', 'TBD', '-', 'n/a', 'about 32K']) {
      expect(parseLength(bad), bad).toBeUndefined();
    }
  });
});

describe('the ingested context data', () => {
  it('references only tracked models and carries provenance', () => {
    const ids = new Set(MODELS.map((m) => m.id));
    for (const c of EFFECTIVE_CONTEXT) {
      expect(ids.has(c.modelId), c.modelId).toBe(true);
      expect(c.sourceUrl).toMatch(/^https?:\/\//);
      expect(c.retrievedAt.length).toBeGreaterThan(9);
    }
  });

  it('never claims an effective length above the claimed one', () => {
    for (const c of EFFECTIVE_CONTEXT) {
      expect(c.effectiveTokens, c.modelId).toBeLessThanOrEqual(c.claimedTokens);
    }
  });

  it('flags rope scaling whenever it exceeds the native maximum', () => {
    // Qwen3's config says 40960 while RULER tested a YaRN-extended 128k.
    // Reporting the larger number without saying why would promise context
    // the shipped config does not allow.
    for (const c of EFFECTIVE_CONTEXT) {
      if (c.effectiveTokens > c.nativeMaxContext) {
        expect(c.needsRopeScaling, c.modelId).toBe(true);
        expect(c.note, c.modelId).toMatch(/rope scaling|YaRN/i);
      }
    }
  });

  it('marks vendor-reported RULER rows as self-reported', () => {
    // The README footnotes say the Qwen3 figures come from the model authors,
    // not the RULER team. Every Qwen3 row must say so.
    for (const c of EFFECTIVE_CONTEXT) {
      if (c.modelId.startsWith('qwen3')) expect(c.selfReported, c.modelId).toBe(true);
    }
  });
});

describe('computeFit with a known effective context', () => {
  const arch = MODELS.find((m) => m.id === 'qwen3-8b')!.arch;
  const device = getDevice('rtx-5090-32gb');

  it('warns when the requested context exceeds the measured one', () => {
    const f = computeFit({
      arch, quant: q4, device, engine: cuda, context: 32768, effectiveContext: 16384,
    });
    expect(f.notes.join(' ')).toMatch(/effective context is only/i);
  });

  it('stays quiet when the context is within the measured one', () => {
    const f = computeFit({
      arch, quant: q4, device, engine: cuda, context: 8192, effectiveContext: 65536,
    });
    expect(f.notes.join(' ')).not.toMatch(/effective context/i);
  });

  it('says nothing at all when nothing has been measured', () => {
    // Absence of a measurement must not read as a warning OR as reassurance.
    const f = computeFit({ arch, quant: q4, device, engine: cuda, context: 32768 });
    expect(f.notes.join(' ')).not.toMatch(/effective context/i);
  });
});

describe('task matching with effective context', () => {
  function run(profileId: string, deviceId: string, ctx: number, withContext: boolean) {
    const map = new Map<string, EffectiveContext>(
      withContext ? EFFECTIVE_CONTEXT.map((c) => [c.modelId, c]) : [],
    );
    return matchProfile({
      profile: getProfile(profileId)!, models: MODELS,
      device: getDevice(deviceId), engine: cuda, quant: q4, context: ctx,
      ratings: RATINGS, sources: RATING_SOURCES, effectiveContext: map,
    });
  }

  it('rejects a model whose measured context falls short, even though it fits', () => {
    // The case only a measurement catches. Qwen3-8B advertises 128k (reachable
    // with rope scaling) and holds a 128k cache comfortably on a 256GB
    // machine, so neither the config check nor the memory check fires. RULER
    // measured it at 64k.
    const profile = {
      id: 'x', name: 'X', summary: '', requires: { minContext: 131072 },
      priorities: [], keyBenchmarks: [], pitfall: '',
    };
    const common = {
      models: MODELS, device: getDevice('apple-m3-ultra-256gb'),
      engine: cuda, quant: q4, context: 131072,
      ratings: RATINGS, sources: RATING_SOURCES,
    };

    const withData = matchProfile({
      ...common, profile,
      effectiveContext: new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c])),
    }).find((x) => x.modelId === 'qwen3-8b')!;

    const withoutData = matchProfile({ ...common, profile })
      .find((x) => x.modelId === 'qwen3-8b')!;

    // With the measurement: rejected, and for the right reason.
    expect(withData.fails.some((f) => /measured effective context/i.test(f))).toBe(true);
    expect(withData.verdict).toBe('unsuitable');

    // Without it: rejected only on the native config limit, which is a
    // different and less accurate story.
    expect(withoutData.fails.some((f) => /measured effective context/i.test(f))).toBe(false);
  });

  it('accepts a rope-scaled length the native config does not reach', () => {
    // Qwen3-14B: native 40960, advertises 128k, RULER measured ">128K". It
    // must pass a 64k requirement, with the rope-scaling caveat stated.
    const profile = {
      id: 'y', name: 'Y', summary: '', requires: { minContext: 65536 },
      priorities: [], keyBenchmarks: [], pitfall: '',
    };
    const m = matchProfile({
      profile, models: MODELS, device: getDevice('apple-m3-ultra-256gb'),
      engine: cuda, quant: q4, context: 65536,
      ratings: RATINGS, sources: RATING_SOURCES,
      effectiveContext: new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c])),
    }).find((x) => x.modelId === 'qwen3-14b')!;

    expect(m.fails).toEqual([]);
    expect(m.meets.join(' ')).toMatch(/rope scaling enabled/);
  });

  it('does not reject on an at-least bound', () => {
    // RULER wrote ">128K" for Qwen3-14B: that is a floor, not a ceiling, and
    // must never be read as a limit.
    const ms = run('long-summarisation', 'apple-m3-ultra-256gb', 131072, true);
    const m = ms.find((x) => x.modelId === 'qwen3-14b')!;
    expect(m.fails.some((f) => /measured effective context/i.test(f))).toBe(false);
  });

  it('reports the vendor-reported caveat when it rejects on one', () => {
    const profile = {
      id: 'z', name: 'Z', summary: '', requires: { minContext: 131072 },
      priorities: [], keyBenchmarks: [], pitfall: '',
    };
    const ms = matchProfile({
      profile, models: MODELS, device: getDevice('apple-m3-ultra-256gb'),
      engine: cuda, quant: q4, context: 131072,
      ratings: RATINGS, sources: RATING_SOURCES,
      effectiveContext: new Map(EFFECTIVE_CONTEXT.map((c) => [c.modelId, c])),
    });
    const m = ms.find((x) => x.modelId === 'qwen3-8b')!;
    const msg = m.fails.find((f) => /measured effective context/i.test(f));
    expect(msg).toBeDefined();
    expect(msg).toMatch(/vendor-reported/i);
  });
});

describe('getEffectiveContext', () => {
  it('returns undefined for an unmeasured model rather than a default', () => {
    expect(getEffectiveContext('llama-3.1-8b')).toBeUndefined();
    expect(getEffectiveContext('qwen3-8b')).toBeDefined();
  });
});
