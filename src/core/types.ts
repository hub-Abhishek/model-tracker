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
 * How a model's layers cache attention.
 *
 * Several modern architectures interleave *local* (sliding-window) layers with
 * *global* ones: gpt-oss alternates 12 sliding layers at a 128-token window
 * with 12 full-attention layers, and Gemma 3 runs roughly 5 local per global.
 * Only the full-attention layers pay for the whole context, so treating every
 * layer as global overstates their KV cache badly at long context.
 *
 * HF `config.json` states this as either a `layer_types` array or a
 * `sliding_window` plus a pattern; the ingest layer reduces both to counts.
 */
export interface AttentionLayout {
  /** Layers caching the full context. */
  fullLayers: number;
  /** Layers caching only `window` tokens. */
  swaLayers: number;
  /** Window size in tokens. Meaningless when swaLayers is 0. */
  window: number;
}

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
  /**
   * Attention layout. Absent means "assume every layer is full attention",
   * which is correct for plain Llama/Qwen/Mistral and conservative elsewhere.
   */
  attention?: AttentionLayout;
  /** `intermediate_size`: width of a dense feed-forward layer. Not used by the fit maths. */
  ffnSize?: number;
  /** Expert layout of a mixture-of-experts model. */
  moe?: { experts: number; active: number; expertSize: number };
  /**
   * `tie_word_embeddings`: the output layer reuses the embedding table. Absent
   * when the config does not say, because the default differs per family.
   */
  tiedEmbeddings?: boolean;
}

/** One quantised build that can really be downloaded, with its real size. */
export interface Download {
  quant: string;
  repo: string;
  /** Exact bytes, summed over all parts. */
  bytes: Bytes;
  /** Number of files the build is split into. Ollama cannot pull more than one. */
  parts: number;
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
  /**
   * Decode rate above which our model is extrapolating rather than
   * predicting. See the note in data/engines.json: the bandwidth-bound
   * assumption fails for very small models, where per-token overhead
   * dominates and is not modelled.
   */
  validatedCeilingTps: number;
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
  /**
   * True when `decodeTps` exceeds the engine's validated ceiling, i.e. the
   * bandwidth-bound assumption no longer holds and the figure is an
   * extrapolation. Shown rather than silently capped, because capping to an
   * unmeasured floor would be inventing a number.
   */
  beyondValidatedRange: boolean;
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
  /** GGUF builds found on HuggingFace, one per quant, the maker's own first. */
  downloads?: Download[];
  /** A 4-bit MLX conversion, when one with exactly this model's name exists. */
  mlxRepo?: string;
  /** Set when the maker ships the weights already quantised (gpt-oss: mxfp4). */
  nativeQuant?: string;
  /** The weights need a HuggingFace account that has accepted the licence. */
  gated?: boolean;
  /** Hand-picked in the registry. Optional: most models have none. */
  links?: { label: string; url: string }[];
  videos?: { title: string; channel: string; url: string; about: string; tab: 'use' | 'build' }[];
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

// ---------------------------------------------------------------------------
// Ratings: third-party quality measurements
// ---------------------------------------------------------------------------

/**
 * The axes people actually choose a local model on. Deliberately coarser than
 * the benchmark list: several benchmarks roll up into one dimension, and a
 * dimension is only shown when at least one source measured it.
 */
export type Dimension =
  | 'general'
  | 'reasoning'
  | 'knowledge'
  | 'math'
  | 'coding'
  | 'agentic'
  | 'tool-use'
  | 'instruction-following'
  | 'long-context'
  | 'multilingual'
  | 'creative-writing'
  | 'human-preference'
  | 'safety';

export const DIMENSION_LABELS: Record<Dimension, string> = {
  general: 'General ability',
  reasoning: 'Reasoning',
  knowledge: 'Knowledge',
  math: 'Maths',
  coding: 'Coding',
  agentic: 'Agentic tasks',
  'tool-use': 'Tool calling',
  'instruction-following': 'Instruction following',
  'long-context': 'Long context',
  multilingual: 'Multilingual',
  'creative-writing': 'Creative writing',
  'human-preference': 'Human preference',
  safety: 'Safety',
};

/** Raw scales are incomparable, so each score carries its own. */
export type ScaleKind = 'percentage' | 'pass-rate' | 'elo' | 'index' | 'score';

/**
 * A rating source — an "agency" that publishes model scores.
 *
 * `independent` and `contaminationResistant` are the two properties that
 * decide how much a score is worth, so they are first-class fields rather
 * than prose. A vendor's own report of its own model is kept, clearly marked,
 * never silently mixed with independent measurement.
 */
export interface RatingSource {
  id: string;
  name: string;
  url: string;
  kind: 'automated-benchmark' | 'human-preference' | 'aggregate-index' | 'usage' | 'vendor-reported';
  dimensions: Dimension[];
  /** How our ingest gets the numbers. 'manual' needs a human or an agent. */
  access: 'api' | 'file' | 'scrape' | 'manual';
  /** Machine-readable endpoint, when there is one. */
  dataUrl?: string;
  /** Does the benchmark resist training-set contamination (fresh questions)? */
  contaminationResistant: boolean;
  refreshCadence: 'continuous' | 'monthly' | 'irregular' | 'static';
  /** False when the publisher also makes the models it scores. */
  independent: boolean;
  license?: string;
  notes: string;
}

/** One measurement: one model, one source, one benchmark. */
export interface Rating {
  modelId: string;
  sourceId: string;
  dimension: Dimension;
  /** The specific test, e.g. "HumanEval+" or "Polyglot pass@2". */
  benchmark: string;
  rawScore: number;
  scale: { kind: ScaleKind; min: number; max: number };
  /**
   * The precision the score was measured at. Nearly always full precision,
   * while users run Q4 — so this field is what stops us implying that a
   * quantised build scores what the bf16 weights scored.
   */
  precision: QualityScore['precision'];
  quantId?: string;
  /** When the source ran the test, if stated. */
  measuredAt?: string;
  /** When our ingest read it. */
  retrievedAt: string;
  sourceUrl: string;
  selfReported: boolean;
  /** How the source's model name was matched to ours, when non-obvious. */
  matchedAs?: string;
  note?: string;
}

/**
 * Several sources' view of one dimension for one model.
 *
 * `spread` is the point of this shape: when sources disagree, the honest
 * output is a range and a count, not a single confident number.
 */
export interface DimensionRollup {
  dimension: Dimension;
  /** Number of distinct sources contributing. */
  n: number;
  sourceIds: string[];
  benchmarks: string[];
  /**
   * The published scores themselves, always present. These are what a source
   * actually reported and are meaningful on their own ("16.4% pass@2"), so
   * they are the primary output rather than a derived index.
   */
  raw: { sourceId: string; benchmark: string; score: number; scale: Rating['scale'] }[];
  /**
   * Whether a relative placing is statistically meaningful here. False when
   * too few models share the benchmark: min-max over two models awards 0 and
   * 100, which reads as "terrible" and "best" when it only means "lower" and
   * "higher". When false, `median`/`min`/`max`/`spread` are absent and only
   * `raw` should be shown.
   */
  comparable: boolean;
  /** Median of the normalised 0-100 values. Only when `comparable`. */
  median?: number;
  min?: number;
  max?: number;
  /** max - min. Large values mean the sources do not agree. */
  spread?: number;
  /** True when every contributing score was measured at full precision. */
  allFullPrecision: boolean;
  /** Age in days of the most recent contributing measurement, when known. */
  freshestDays?: number;
}

// ---------------------------------------------------------------------------
// Benchmarks and task profiles
// ---------------------------------------------------------------------------

/**
 * What a benchmark measures, and — more usefully — what it does not.
 *
 * `localRelevance` is the field that earns this type its place. Most famous
 * benchmarks cannot distinguish a 4B from a 32B model, either because every
 * capable model is near the ceiling (MMLU, HumanEval) or because nothing in
 * local reach is above chance (AIME, SWE-bench). The tests that discriminate
 * in the 1B-70B range are the unglamorous ones.
 */
export interface BenchmarkInfo {
  id: string;
  name: string;
  url: string;
  dimension: Dimension;
  format: 'multiple-choice' | 'pass-rate' | 'exact-answer' | 'elo' | 'agentic' | 'judge-scored';
  itemCount?: number;
  measures: string;
  doesNotMeasure: string;
  /** Risk that the questions have leaked into training data. */
  contaminationRisk: 'low' | 'medium' | 'high';
  /** True when capable models cluster near the ceiling. */
  saturated: boolean;
  /** Risk that the score is noise, usually from a small item count. */
  varianceRisk: 'low' | 'medium' | 'high';
  /** Whether it tells you anything useful about locally runnable models. */
  localRelevance: 'high' | 'medium' | 'low';
  gotcha: string;
}

/** Hard, machine-checkable requirements of a task. */
export interface ProfileRequirements {
  toolCalling?: boolean;
  vision?: boolean;
  reasoning?: boolean;
  /** Minimum context the task needs, in tokens. */
  minContext?: number;
  /** Must be usable commercially without extra conditions. */
  commercialUse?: boolean;
  /** Interactivity floor, in generated tokens per second. */
  minDecodeTps?: number;
}

export interface TaskProfile {
  id: string;
  name: string;
  summary: string;
  requires: ProfileRequirements;
  /** Quality dimensions that matter here, most important first. */
  priorities: Dimension[];
  /** Benchmark ids that actually predict success at this task. */
  keyBenchmarks: string[];
  /** The practical failure mode a score cannot express. */
  pitfall: string;
}

/**
 * How well one model suits one task on one machine.
 *
 * Deliberately not a score, and deliberately not a recommendation.
 *
 * The verdict answers only "can this model do this job on this machine?",
 * which we can check. It does NOT answer "is it good at it", which we mostly
 * cannot: ratings are sparse and cover few dimensions.
 *
 * An earlier version used `recommended` for "meets requirements and has
 * relevant scores". That was wrong in a way worth recording: it marked Gemma 3
 * 27B as recommended for coding-agent work on the strength of *having* an
 * Aider score, when the score was 4.9% — among the worst measured. Having
 * been measured is not the same as being good. So the state is now `measured`,
 * a statement about evidence rather than quality, and the scores themselves
 * are surfaced for the reader to judge.
 */
export interface ProfileMatch {
  modelId: string;
  /** Hard requirements satisfied, phrased for display. */
  meets: string[];
  /** Hard requirements not satisfied. Any entry makes the model unsuitable. */
  fails: string[];
  /** Priorities with no independent measurement for this model. */
  unknowns: string[];
  /** Published scores relevant to this task's priorities. */
  evidence: { dimension: Dimension; benchmark: string; score: number; sourceId: string }[];
  /**
   * `unsuitable` — fails a hard requirement; trustworthy and disqualifying.
   * `measured`   — meets every hard requirement AND somebody has published a
   *                score for a dimension this task cares about. Read the
   *                score; it may be bad.
   * `viable`     — meets every hard requirement, but nobody has measured
   *                anything relevant. Not a warning, just a gap.
   */
  verdict: 'measured' | 'viable' | 'unsuitable';
}

/**
 * Measured effective context, from RULER.
 *
 * Separate from a Rating because it is consumed as a capability — the fit
 * engine and the task matcher act on it — rather than ranked as a score.
 */
export interface EffectiveContext {
  modelId: string;
  /** Context the source recorded the model as advertising. */
  claimedTokens: number;
  /** Longest tested length still clearing the quality threshold. */
  effectiveTokens: number;
  /** "at-least" when the source wrote >128K; "below" when it wrote <4K. */
  effectiveBound: 'exact' | 'at-least' | 'below';
  /** Our own config-derived maximum, for comparison. */
  nativeMaxContext: number;
  /** True when the claimed length exceeds the native one (needs YaRN). */
  needsRopeScaling: boolean;
  selfReported: boolean;
  matchedAs: string;
  sourceId: string;
  sourceUrl: string;
  retrievedAt: string;
  note?: string;
}
