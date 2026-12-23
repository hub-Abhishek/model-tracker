import { describe, expect, it } from 'vitest';
import { archFromConfig, attentionFrom } from '../arch.js';

/**
 * Attention-layout parsing, with emphasis on the cases where guessing would
 * produce a confidently wrong memory figure.
 */

const base = {
  num_hidden_layers: 32, hidden_size: 768, num_attention_heads: 12,
  num_key_value_heads: 4, vocab_size: 100352, max_position_embeddings: 32768,
};

describe('hybrid architectures are refused, not guessed', () => {
  it('refuses layer_types containing mamba', () => {
    // Granite 4.0-H: {mamba: 28, attention: 4}. Only 4 layers hold a KV cache.
    // Treating "not sliding" as "full attention" reported 32 — an eightfold
    // overstatement of the very thing the architecture exists to avoid.
    const cfg = {
      ...base,
      layer_types: [...Array(28).fill('mamba'), ...Array(4).fill('attention')],
    };
    const r = attentionFrom(cfg, 32);
    expect(r.unmodellable).toBe(true);
    expect(r.layout).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/mamba/);
  });

  it('refuses a config declaring convolutional layers', () => {
    // LFM2 names its attention layers positionally and makes the rest short
    // convolutions with a fixed conv_L_cache — the same problem, spelled
    // differently, so it needs its own check.
    const r = attentionFrom({ ...base, full_attn_idxs: [2, 5, 8, 10, 12, 14], conv_L_cache: 3 }, 16);
    expect(r.unmodellable).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/convolution/i);
  });

  it('propagates the refusal out of archFromConfig, producing no arch at all', () => {
    // The whole point: a model we cannot represent must yield nothing, not a
    // plausible-looking footprint.
    const cfg = { ...base, layer_types: [...Array(28).fill('mamba'), ...Array(4).fill('attention')] };
    const { arch, missing } = archFromConfig(cfg, 340e6);
    expect(arch).toBeUndefined();
    expect(missing.join(' ')).toMatch(/representable attention layout/);
  });

  it('refuses a looped architecture, which no other check catches', () => {
    // Nanbeige4.3-3B states 22 plain attention layers and `num_loops: 2`, so
    // every check above passes and the model looks ordinary. It is not: both
    // passes write KV entries and both re-read the weights, so the footprint
    // would be understated and the speed overstated. Both errors run in the
    // unsafe direction, which is why this is a refusal rather than a warning.
    const r = attentionFrom({ ...base, num_loops: 2 }, 32);
    expect(r.unmodellable).toBe(true);
    expect(r.layout).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/looped/);
  });

  it('refuses a looped architecture spelled n_recurrent_loops', () => {
    // NVIDIA's Dory2 spelling. It also declares linear_attention layers, so
    // the layer_types check would catch it too; this exists so the loop check
    // does not depend on that coincidence.
    const r = attentionFrom({ ...base, n_recurrent_loops: 4 }, 32);
    expect(r.unmodellable).toBe(true);
  });

  it('accepts a config that states one loop, which is just a plain model', () => {
    const r = attentionFrom({ ...base, num_loops: 1 }, 32);
    expect(r.unmodellable).toBeFalsy();
  });

  it('still accepts the layer kinds it does model', () => {
    const cfg = {
      ...base, sliding_window: 128,
      layer_types: Array.from({ length: 32 }, (_, i) => (i % 2 ? 'full_attention' : 'sliding_attention')),
    };
    const r = attentionFrom(cfg, 32);
    expect(r.unmodellable).toBeFalsy();
    expect(r.layout).toEqual({ fullLayers: 16, swaLayers: 16, window: 128 });
  });
});

describe('ambiguous sliding windows', () => {
  it('models none when the pattern is unstated, and says why', () => {
    // Gemma 2 and Gemma 3 270M both state a window with no pattern. Assuming
    // "every layer" understates their cache, which is the unsafe direction.
    const r = attentionFrom({ ...base, sliding_window: 4096 }, 42);
    expect(r.layout).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/ambiguous/i);
  });

  it('uses a registry-supplied pattern when given one', () => {
    const r = attentionFrom({ ...base, sliding_window: 512 }, 18, 32768, 6);
    expect(r.layout).toEqual({ fullLayers: 3, swaLayers: 15, window: 512 });
  });

  it('honours use_sliding_window: false over the window itself', () => {
    const r = attentionFrom({ ...base, sliding_window: 131072, use_sliding_window: false }, 64);
    expect(r.layout).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/use_sliding_window is false/);
  });

  it('ignores a window at or above the maximum context, which never slides', () => {
    const r = attentionFrom({ ...base, sliding_window: 32768 }, 32, 32768);
    expect(r.layout).toBeUndefined();
    expect(r.warnings.join(' ')).toMatch(/inert/i);
  });
});
