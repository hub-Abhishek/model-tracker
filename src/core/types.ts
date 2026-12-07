/**
 * Core data model for the local-LLM fit engine.
 *
 * Design rule: everything in here is either (a) a fact copied verbatim from an
 * authoritative source (HF `config.json`, a vendor spec sheet, a licence file)
 * or (b) derived from those facts by documented arithmetic. Nothing is a vibe.
 * Fields that are estimates are named `*Estimated` or carry a `confidence`.
 */

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

/** Bytes. Use this everywhere internally; format only at the edges. */
export type Bytes = number;

export const KiB = 1024;
export const MiB = 1024 * 1024;
export const GiB = 1024 * 1024 * 1024;
/** Vendors quote bandwidth in decimal GB/s, so keep that separate from GiB. */
export const GB = 1_000_000_000;

// ---------------------------------------------------------------------------
// Model architecture (lifted from HF config.json)
// ---------------------------------------------------------------------------

/**
 * The subset of a model's architecture that determines memory and speed.
 * Every field here maps to a key in a HuggingFace `config.json`, so the
 * ingest layer can populate it without human judgement.
 */
export interface ModelArch {
  /** Total parameter count, including experts that are not active per token. */
  params: number;
  /**
   * Parameters actually read per decoded token. Equals `params` for a dense
   * model; much smaller for MoE. This is the single most important field for
   * speed, and the reason MoE models feel fast locally.
   */
  activeParams: number;
  /** `num_hidden_layers` */
  layers: number;
  /** `hidden_size` */
  hiddenSize: number;
  /** `num_attention_heads` */
  attnHeads: number;
  /**
   * `num_key_value_heads`. Equals `attnHeads` for multi-head attention;
   * smaller under grouped-query attention (GQA), which shrinks the KV cache
   * proportionally. Omitted in older configs -> ingest defaults it to attnHeads.
   */
  kvHeads: number;
  /**
   * `head_dim` when present, else `hiddenSize / attnHeads`. Newer models
   * (Llama 3+, Qwen3) set this explicitly and it is *not* always the quotient,
   * so never recompute it when the config states it.
   */
  headDim: number;
  /** `vocab_size`. Drives the logits buffer, which is non-trivial at 150k+. */
  vocabSize: number;
  /** `max_position_embeddings` — the ceiling for any context slider. */
  maxContext: number;
}

// ---------------------------------------------------------------------------
// Quantisation
// ---------------------------------------------------------------------------

/**
 * A weight quantisation scheme.
 *
 * `bitsPerWeight` is the *effective* average across the whole tensor set, not
 * the nominal name: llama.cpp's "Q4_K_M" keeps some tensors at higher
 * precision, so it lands near 4.83 bpw rather than 4.0. Using the nominal
 * number is the most common way these calculators go wrong.
 */
export interface Quant {
  id: string;
  /** Human label, e.g. "Q4_K_M". */
  label: string;
  bitsPerWeight: number;
  family: 'gguf' | 'mlx' | 'awq' | 'gptq' | 'bnb' | 'native';
  /**
   * Rough, honest quality note. We do NOT claim measured benchmark deltas at
   * quant level unless we have actually run them; see `QualityScore.precision`.
   */
  qualityTier: 'lossless' | 'near-lossless' | 'good' | 'degraded' | 'severe';
}

/** Bytes per element for the KV cache. */
export type KvPrecision = 'f16' | 'q8_0' | 'q4_0';

export const KV_BYTES: Record<KvPrecision, number> = {
  f16: 2,
  q8_0: 1,
  q4_0: 0.5,
};

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

/**
 * `unified` = CPU and GPU share one pool (Apple Silicon, Strix Halo). The OS
 * caps how much the GPU may wire down, so usable < total.
 * `discrete` = dedicated VRAM, with system RAM reachable only over PCIe.
 */
export type MemoryKind = 'unified' | 'discrete' | 'cpu';

export interface Device {
  id: string;
  name: string;
  vendor: 'nvidia' | 'amd' | 'apple' | 'intel' | 'qualcomm' | 'generic';
  kind: MemoryKind;
  /** Total memory in the GPU-addressable pool. */
  memory: Bytes;
  /**
   * Fraction of `memory` a model may actually occupy, accounting for the OS,
   * display framebuffer, and (on Apple) the iogpu wired-memory limit.
   */
  memoryUsableFraction: number;
  /** Theoretical peak memory bandwidth, decimal GB/s as vendors quote it. */
  bandwidthGBs: number;
  /** Dense fp16 compute, TFLOPS. Drives prefill, not decode. */
  tflopsFp16: number;
  /** System RAM available for offload. Absent/0 for a pure accelerator. */
  systemRam?: Bytes;
  /** Bandwidth of the offload path (PCIe for discrete, N/A for unified). */
  offloadBandwidthGBs?: number;
  releaseYear: number;
  /** Rough street price in USD, for price/performance views. Optional. */
  msrpUsd?: number;
}

// ---------------------------------------------------------------------------
// Inference engines
// ---------------------------------------------------------------------------

/**
 * Engines differ in how close they get to theoretical bandwidth and how much
 * scratch memory they reserve. These factors are the one place we encode
 * empirical calibration, and they are the knobs real benchmark submissions
 * will tune. Kept in data/engines.json so they can be revised without a code
 * change.
 */
export interface Engine {
  id: string;
  name: string;
  /** Fraction of theoretical bandwidth achieved during decode. 0..1 */
  decodeEfficiency: number;
  /** Fraction of theoretical FLOPS achieved during prefill. 0..1 */
  prefillEfficiency: number;
  /** Fixed runtime/context allocation before any model is loaded. */
  baseOverhead: Bytes;
  /** Quant families this engine can load. */
  quantFamilies: Quant['family'][];
}

// ---------------------------------------------------------------------------
// Computed results
// ---------------------------------------------------------------------------

export interface MemoryBreakdown {
  /** Quantised weights. */
  weights: Bytes;
  /** KV cache at the requested context length. */
  kvCache: Bytes;
  /** Output logits buffer: vocabSize * 4 bytes. */
  logits: Bytes;
  /** Engine runtime + activation scratch. */
  overhead: Bytes;
  /** Sum of the above. */
  total: Bytes;
}

export type FitVerdict =
  /** Fits with headroom to spare. */
  | 'comfortable'
  /** Fits, but with little room for the OS or a longer prompt. */
  | 'tight'
  /** Exceeds GPU memory; some layers spill to system RAM. Expect a cliff. */
  | 'offload'
  /** Does not fit even with offload. */
  | 'wont-run';

export interface SpeedEstimate {
  /** Decoded tokens per second (generation speed). */
  decodeTps: number;
  /** Prompt processing rate, tokens per second. */
  prefillTps: number;
  /** Seconds to first token for a prompt of the given length. */
  ttftSeconds: number;
  /**
   * How much to trust the above. `modelled` means pure arithmetic with no
   * measurement behind it for this device/model pair.
   */
  confidence: 'measured' | 'calibrated' | 'modelled';
  /** Fraction of the model resident in fast memory. 1 = fully on GPU. */
  residentFraction: number;
}

export interface FitResult {
  verdict: FitVerdict;
  memory: MemoryBreakdown;
  /** Bytes the device can actually devote to the model. */
  usableMemory: Bytes;
  /** memory.total / usableMemory. >1 means offload. */
  pressure: number;
  speed: SpeedEstimate;
  /** Largest context (in tokens) that still fits fully in fast memory. */
  maxContextInMemory: number;
  /** Human-readable caveats worth surfacing in the UI. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// The tracked model record
// ---------------------------------------------------------------------------

export interface QualityScore {
  benchmark: string;
  score: number;
  /**
   * CRITICAL honesty field. Published scores are nearly always measured at
   * full precision, while users run Q4. We never silently attribute an fp16
   * score to a quantised build.
   */
  precision: 'bf16' | 'fp16' | 'fp8' | 'quantised' | 'unknown';
  /** Quant id when `precision` is 'quantised'. */
  quantId?: string;
  source: string;
  selfReported: boolean;
}

export interface LicenseInfo {
  spdx: string;
  /** Plain-language answer to "can I use this at work?" */
  commercialUse: 'yes' | 'conditional' | 'no' | 'unclear';
  /** e.g. the Llama 700M-MAU clause, or a Gemma use policy. */
  restrictions?: string;
}

export interface TrackedModel {
  /** Our canonical id, e.g. "qwen3-8b". Stable across renames. */
  id: string;
  /** Display name. */
  name: string;
  /** Family for grouping, e.g. "qwen3". */
  family: string;
  /** HuggingFace repo id for the base weights. */
  hfRepo: string;
  /**
   * Other ids and repo names this model is known by. Essential: the ecosystem
   * renames models constantly and published comparisons disagree on names.
   */
  aliases: string[];
  arch: ModelArch;
  /** True if params are split across experts. */
  isMoe: boolean;
  releasedAt: string;
  license: LicenseInfo;
  /** Quant ids with a known published build, by engine family. */
  availableQuants: string[];
  scores: QualityScore[];
  capabilities: {
    toolCalling: boolean;
    reasoning: boolean;
    vision: boolean;
    /** Context the model is actually reliable at, if known to differ from max. */
    effectiveContext?: number;
  };
  /** When our record was last refreshed from source. */
  updatedAt: string;
}
