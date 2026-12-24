import type { AttentionLayout, ModelArch } from '../core/types.js';

/**
 * HF `config.json` -> ModelArch.
 *
 * Every value here is copied or computed from the config; nothing is guessed.
 * Where a field is genuinely absent the function reports it rather than
 * substituting a plausible number, because a wrong architecture silently
 * produces wrong memory figures for every device.
 */

export interface ArchResult {
  arch?: ModelArch;
  /** Fields the config did not supply. Non-empty means do not trust `arch`. */
  missing: string[];
  warnings: string[];
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/**
 * Multimodal configs nest the language model under `text_config`, with the
 * top level describing the vision tower. Reading the top level for a Gemma 3
 * vision model would pick up the wrong layer count entirely.
 */
function textConfig(cfg: Record<string, unknown>): Record<string, unknown> {
  const nested = cfg['text_config'];
  return nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : cfg;
}

/**
 * Reduce the config's attention description to layer counts.
 *
 * Two encodings exist in the wild:
 *  - `layer_types`: an explicit per-layer array ("sliding_attention" /
 *    "full_attention"), which is exact and preferred.
 *  - `sliding_window` plus `sliding_window_pattern: N`, meaning one global
 *    layer every N.
 * A config with `sliding_window: null` has no sliding window at all, whatever
 * other keys suggest.
 */
export function attentionFrom(
  cfg: Record<string, unknown>,
  layers: number,
  maxContext?: number,
  /** Known global-layer interval from the registry, when the config omits it. */
  patternOverride?: number,
): { layout?: AttentionLayout; warnings: string[]; unmodellable?: boolean } {
  const warnings: string[] = [];
  const t = textConfig(cfg);
  const window = num(t['sliding_window']);

  // LFM2 names its attention layers positionally in `full_attn_idxs` and
  // makes the rest short convolutions with a fixed `conv_L_cache`. Same
  // problem as `layer_types: mamba`, different spelling.
  if (Array.isArray(t['full_attn_idxs']) || num(t['conv_L_cache']) !== undefined) {
    return {
      warnings: [
        'config declares convolutional layers (full_attn_idxs / conv_L_cache). Only a subset ' +
          'of layers holds a KV cache and the rest carry a fixed convolution state, which the ' +
          'memory model does not represent. Skipped.',
      ],
      unmodellable: true,
    };
  }

  // A looped (recurrent-depth) transformer applies the same block more than
  // once per token: Nanbeige4.3 sets `num_loops: 2`, NVIDIA's Dory2 sets
  // `n_recurrent_loops: 4`. `num_hidden_layers` then describes the weights,
  // not the work. Every pass writes its own KV entries, so the cache is a
  // multiple of the layer count, and each pass re-reads the weights, so
  // decode is a multiple of the modelled bytes per token. Both errors run in
  // the unsafe direction - footprint understated, speed overstated - and
  // nothing downstream could detect either.
  const loops = num(t['num_loops']) ?? num(t['n_recurrent_loops']);
  if (loops !== undefined && loops > 1) {
    return {
      warnings: [
        `config declares a looped architecture (${loops} passes over the same layers). ` +
          'KV cache and bytes-per-token are both multiples of what num_hidden_layers implies, ' +
          'which the memory and speed models do not represent. Skipped.',
      ],
      unmodellable: true,
    };
  }

  // Qwen2.5 and Qwen3 declare `sliding_window` but switch it off with
  // `use_sliding_window: false`. Reading the window alone marked all 64 of
  // Qwen2.5-Coder-32B's layers as windowed, which is simply wrong. The
  // explicit flag wins over the presence of a window size.
  if (t['use_sliding_window'] === false) {
    if (window !== undefined && window > 0) {
      warnings.push('sliding_window is set but use_sliding_window is false; treating as full attention');
    }
    return { warnings };
  }

  // A window at or above the model's maximum context never actually slides,
  // so recording it would imply a saving that does not exist.
  if (window !== undefined && maxContext !== undefined && window >= maxContext) {
    warnings.push(
      `sliding_window ${window} is >= max_position_embeddings ${maxContext}; inert, treating as full attention`,
    );
    return { warnings };
  }

  const types = t['layer_types'];
  if (Array.isArray(types) && types.length) {
    // Hybrid architectures list layer kinds we do not model. Granite 4.0-H is
    // `{mamba: 28, attention: 4}` and only the 4 attention layers hold a KV
    // cache; the mamba layers carry a fixed recurrent state independent of
    // context. Counting "not sliding" as "full attention" would have reported
    // 32 cache-bearing layers instead of 4 — an eightfold overstatement, and
    // precisely the architecture such a model is chosen for.
    //
    // Refuse rather than guess. The memory model has no concept of a
    // context-independent state, so any answer here would be fiction.
    const KNOWN = /^(full_attention|sliding_attention|chunked_attention)$/;
    const unknown = [...new Set(types.map(String))].filter((x) => !KNOWN.test(x));
    if (unknown.length) {
      return {
        warnings: [
          `layer_types contains kinds this project does not model (${unknown.join(', ')}). ` +
            'Hybrid state-space and convolutional layers hold a fixed-size state rather than a ' +
            'KV cache that grows with context, so the memory model does not apply. Skipped.',
        ],
        unmodellable: true,
      };
    }

    const swaLayers = types.filter((x) => String(x).includes('sliding')).length;
    const fullLayers = types.length - swaLayers;
    if (types.length !== layers) {
      warnings.push(`layer_types has ${types.length} entries but num_hidden_layers is ${layers}`);
    }
    if (swaLayers === 0) return { warnings };
    if (window === undefined) {
      warnings.push('layer_types marks sliding layers but sliding_window is absent; ignoring');
      return { warnings };
    }
    return { layout: { fullLayers, swaLayers, window }, warnings };
  }

  if (window === undefined || window <= 0) return { warnings };

  const pattern = num(t['sliding_window_pattern']) ?? patternOverride;
  if (pattern && pattern > 1) {
    const fullLayers = Math.floor(layers / pattern);
    return { layout: { fullLayers, swaLayers: layers - fullLayers, window }, warnings };
  }
  if (pattern === 1) {
    // Every layer global.
    return { warnings };
  }

  // A bare `sliding_window` with neither a pattern nor `layer_types` is
  // genuinely ambiguous across families: for Mistral v0.1 every layer really
  // was windowed, while Gemma 2 alternates local and global one-for-one with
  // no key saying so. Assuming "all windowed" would UNDERSTATE Gemma 2's KV
  // cache by about a third — the direction that promises a fit which does not
  // exist. So: model no sliding window, report it, and let the registry state
  // the pattern where it is known and cited.
  warnings.push(
    `sliding_window ${window} present with no sliding_window_pattern or layer_types; ` +
      'attention layout is ambiguous, so none is modelled (conservative). Add ' +
      'slidingWindowPattern to data/registry.json if the real pattern is known.',
  );
  return { warnings };
}

/**
 * Parameters actually read per decoded token.
 *
 * For a dense model this is the total. For MoE it is the total minus the
 * experts that are not routed to:
 *
 *   inactive_per_layer = (experts - experts_per_tok) x 3 x hidden x moe_inter
 *
 * The 3 covers the gate, up and down projections of each expert. This is an
 * approximation — it ignores shared experts and any non-uniform expert
 * sizing — so a vendor-published figure in the registry overrides it.
 */
export function activeParamsFrom(
  cfg: Record<string, unknown>,
  totalParams: number,
  layers: number,
  hiddenSize: number,
): { active: number; isMoe: boolean; warnings: string[] } {
  const t = textConfig(cfg);
  const experts = num(t['num_experts']) ?? num(t['num_local_experts']) ?? num(t['n_routed_experts']);
  const perTok = num(t['num_experts_per_tok']);
  const moeInter = num(t['moe_intermediate_size']) ?? num(t['intermediate_size']);

  if (!experts || !perTok || !moeInter || experts <= perTok) {
    return { active: totalParams, isMoe: false, warnings: [] };
  }

  const inactivePerLayer = (experts - perTok) * 3 * hiddenSize * moeInter;
  const active = totalParams - inactivePerLayer * layers;
  const warnings: string[] = [];
  if (active <= 0 || active > totalParams) {
    warnings.push(
      `computed active params (${active}) implausible for ${totalParams} total; falling back to total`,
    );
    return { active: totalParams, isMoe: true, warnings };
  }
  return { active, isMoe: true, warnings };
}

/** Feed-forward shape, for the architecture diagram. Absent fields stay absent. */
function feedForwardFrom(t: Record<string, unknown>, isMoe: boolean): Pick<ModelArch, 'ffnSize' | 'moe'> {
  const dense = num(t['intermediate_size']);
  if (!isMoe) return dense ? { ffnSize: dense } : {};
  const experts = num(t['num_experts']) ?? num(t['num_local_experts']) ?? num(t['n_routed_experts']);
  const active = num(t['num_experts_per_tok']);
  const expertSize = num(t['moe_intermediate_size']) ?? dense;
  return experts && active && expertSize ? { moe: { experts, active, expertSize } } : {};
}

export function archFromConfig(
  cfg: Record<string, unknown>,
  totalParams: number | undefined,
  /** From the registry: one global layer every N, where the config is silent. */
  slidingWindowPattern?: number,
): ArchResult {
  const t = textConfig(cfg);
  const missing: string[] = [];
  const warnings: string[] = [];

  const layers = num(t['num_hidden_layers']);
  const hiddenSize = num(t['hidden_size']);
  const attnHeads = num(t['num_attention_heads']);
  const vocabSize = num(t['vocab_size']);
  const maxContext = num(t['max_position_embeddings']);

  if (layers === undefined) missing.push('num_hidden_layers');
  if (hiddenSize === undefined) missing.push('hidden_size');
  if (attnHeads === undefined) missing.push('num_attention_heads');
  if (vocabSize === undefined) missing.push('vocab_size');
  if (maxContext === undefined) missing.push('max_position_embeddings');
  if (totalParams === undefined) missing.push('safetensors.total (parameter count)');
  if (missing.length) return { missing, warnings };

  // Pre-GQA configs omit num_key_value_heads; it then equals attnHeads.
  const kvHeads = num(t['num_key_value_heads']) ?? attnHeads!;
  // head_dim is stated explicitly by newer models and is NOT always the
  // quotient, so only fall back to the quotient when it is absent.
  const stated = num(t['head_dim']);
  const headDim = stated ?? hiddenSize! / attnHeads!;
  if (stated === undefined) warnings.push('head_dim absent; derived as hidden_size / num_attention_heads');

  const { layout, warnings: attnWarn, unmodellable } = attentionFrom(
    cfg, layers!, maxContext!, slidingWindowPattern,
  );
  warnings.push(...attnWarn);
  if (unmodellable) {
    // A refusal, not a gap: publishing a footprint for an architecture the
    // model cannot represent would be inventing a number.
    return { missing: ['a representable attention layout'], warnings };
  }

  const { active, isMoe, warnings: moeWarn } = activeParamsFrom(
    cfg, totalParams!, layers!, hiddenSize!,
  );
  warnings.push(...moeWarn);

  const arch: ModelArch = {
    params: totalParams!,
    activeParams: active,
    layers: layers!,
    hiddenSize: hiddenSize!,
    attnHeads: attnHeads!,
    kvHeads,
    headDim,
    vocabSize: vocabSize!,
    maxContext: maxContext!,
    ...(layout ? { attention: layout } : {}),
    ...feedForwardFrom(t, isMoe),
    ...(typeof t['tie_word_embeddings'] === 'boolean'
      ? { tiedEmbeddings: t['tie_word_embeddings'] }
      : typeof cfg['tie_word_embeddings'] === 'boolean'
        ? { tiedEmbeddings: cfg['tie_word_embeddings'] }
        : {}),
  };

  return { arch, missing, warnings, ...(isMoe ? {} : {}) };
}

export function isMoeConfig(cfg: Record<string, unknown>): boolean {
  const t = textConfig(cfg);
  const experts = num(t['num_experts']) ?? num(t['num_local_experts']) ?? num(t['n_routed_experts']);
  const perTok = num(t['num_experts_per_tok']);
  return Boolean(experts && perTok && experts > perTok);
}
