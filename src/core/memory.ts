import {
  KV_BYTES,
  MiB,
  type AttentionLayout,
  type Bytes,
  type Engine,
  type KvPrecision,
  type MemoryBreakdown,
  type ModelArch,
  type Quant,
} from './types.js';

export interface MemoryQuery {
  arch: ModelArch;
  quant: Quant;
  /** Context length in tokens to size the KV cache for. */
  context: number;
  kvPrecision?: KvPrecision;
  engine: Engine;
  /** Concurrent sequences. 1 for a single chat; higher for a served endpoint. */
  batch?: number;
}

/**
 * Quantised weight bytes.
 *
 * Note this uses TOTAL params, not active params: every expert in an MoE must
 * be resident even though only a few are read per token. This asymmetry
 * (all params for memory, active params for speed) is the whole story of why
 * MoE models are attractive locally — and getting it backwards in either
 * direction produces nonsense.
 */
export function weightBytes(arch: ModelArch, quant: Quant): Bytes {
  return (arch.params * quant.bitsPerWeight) / 8;
}

/**
 * Resolve a model's attention layout, defaulting to all-global.
 *
 * Defaulting to full attention is the conservative choice: it can only
 * overstate the cache, never promise a fit that does not exist.
 */
export function attentionLayout(arch: ModelArch): AttentionLayout {
  return arch.attention ?? { fullLayers: arch.layers, swaLayers: 0, window: 0 };
}

/**
 * Tokens cached per KV head, summed across layers.
 *
 * Full-attention layers cache the whole context. Sliding-window layers cache
 * at most their window, so past that point they stop growing — which is
 * exactly why gpt-oss (12 sliding layers at a 128-token window, 12 full) is
 * far cheaper at 128k context than its layer count suggests.
 */
function cachedTokens(arch: ModelArch, context: number): number {
  const { fullLayers, swaLayers, window } = attentionLayout(arch);
  const windowed = window > 0 ? Math.min(context, window) : context;
  return fullLayers * context + swaLayers * windowed;
}

/**
 * KV cache bytes at a given context length.
 *
 *   2 (K and V) x cachedTokens x kvHeads x headDim x bytesPerElement
 *
 * This is the term that makes "does it fit?" context-dependent, and the term
 * casual guides omit. A model that needs 5GB of weights can need another 16GB
 * of cache at 128k context — so "Qwen3-8B runs in 6GB" is true at 2k and
 * false by a wide margin at full context.
 *
 * Two architectural features cut it sharply, and both are modelled:
 *  - grouped-query attention, where `kvHeads < attnHeads`;
 *  - sliding-window layers, which cap their own contribution at the window.
 */
export function kvCacheBytes(
  arch: ModelArch,
  context: number,
  kvPrecision: KvPrecision = 'f16',
  batch = 1,
): Bytes {
  const bytesPerElement = KV_BYTES[kvPrecision];
  return 2 * cachedTokens(arch, context) * arch.kvHeads * arch.headDim * bytesPerElement * batch;
}

/**
 * Output logits buffer: one fp32 value per vocabulary entry, for the single
 * position being decoded.
 *
 * This is small in absolute terms even for Gemma's 262k vocabulary (1 MiB), so
 * it never decides whether a model fits. It is included for completeness and
 * because the picture changes during prefill: computing logits for every
 * prompt position would cost vocabSize x promptLen x 4 bytes, which is
 * gigabytes at long context. Engines avoid that by only materialising logits
 * for the last position, which is exactly why we do not model it here.
 */
export function logitsBytes(arch: ModelArch, batch = 1): Bytes {
  return arch.vocabSize * 4 * batch;
}

/**
 * Engine runtime plus activation scratch.
 *
 * Decomposed rather than fudged as a flat percentage:
 *  - `engine.baseOverhead` covers the CUDA/Metal context and allocator.
 *  - the scratch term scales with hidden size and context, which is how
 *    llama.cpp's compute buffer actually behaves.
 *
 * The 2-byte element and the 4x multiplier approximate the largest concurrent
 * activation tensors (attention scores plus the MLP intermediate). This is the
 * least precise part of the model and is deliberately isolated here so that
 * real measurements can correct one function rather than the whole file.
 */
export function overheadBytes(
  arch: ModelArch,
  context: number,
  engine: Engine,
  batch = 1,
): Bytes {
  const scratch = 4 * arch.hiddenSize * context * 2 * batch;
  return engine.baseOverhead + scratch;
}

/** Full memory breakdown for a model/quant/context/engine combination. */
export function computeMemory(q: MemoryQuery): MemoryBreakdown {
  const { arch, quant, context, engine } = q;
  const batch = q.batch ?? 1;
  const kvPrecision = q.kvPrecision ?? 'f16';

  const weights = weightBytes(arch, quant);
  const kvCache = kvCacheBytes(arch, context, kvPrecision, batch);
  const logits = logitsBytes(arch, batch);
  const overhead = overheadBytes(arch, context, engine, batch);

  return {
    weights,
    kvCache,
    logits,
    overhead,
    total: weights + kvCache + logits + overhead,
  };
}

/**
 * Largest context length whose full working set still fits in `budget`.
 *
 * Solved directly rather than by search: everything except the KV cache and
 * the activation scratch is constant in `context`, and both of those are
 * linear in it, so one division gives the answer.
 */
export function maxContextForBudget(
  arch: ModelArch,
  quant: Quant,
  engine: Engine,
  budget: Bytes,
  kvPrecision: KvPrecision = 'f16',
  batch = 1,
): number {
  const fixed =
    weightBytes(arch, quant) + logitsBytes(arch, batch) + engine.baseOverhead;
  const remaining = budget - fixed;
  if (remaining <= 0) return 0;

  const { fullLayers, swaLayers, window } = attentionLayout(arch);
  const kvUnit = 2 * arch.kvHeads * arch.headDim * KV_BYTES[kvPrecision] * batch;
  const scratchPerToken = 4 * arch.hiddenSize * 2 * batch;

  // Sliding-window layers make the cost piecewise: below the window every
  // layer grows with context, above it only the full-attention layers do.
  // Solve each branch and keep the one whose answer lands in its own range.
  const belowSlope = (fullLayers + swaLayers) * kvUnit + scratchPerToken;
  const below = Math.floor(remaining / belowSlope);
  if (swaLayers === 0 || window <= 0 || below <= window) {
    return Math.max(0, Math.min(below, arch.maxContext));
  }

  const aboveFixed = swaLayers * window * kvUnit;
  const aboveSlope = fullLayers * kvUnit + scratchPerToken;
  if (aboveSlope <= 0) return Math.max(0, Math.min(arch.maxContext, arch.maxContext));
  const above = Math.floor((remaining - aboveFixed) / aboveSlope);
  return Math.max(0, Math.min(above, arch.maxContext));
}

/** Formatting helper: bytes -> "7.4 GB" style string using binary units. */
export function formatBytes(b: Bytes): string {
  if (b < MiB) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 * MiB) return `${(b / MiB).toFixed(0)} MB`;
  return `${(b / (1024 * MiB)).toFixed(1)} GB`;
}
