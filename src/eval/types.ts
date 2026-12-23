/**
 * Eval harness data model. See docs/EVAL-HARNESS.md for the design and the
 * risks; this file fixes the shape of what a run produces.
 *
 * Nothing here runs yet. It is written first because the provenance fields are
 * the part that decides whether the results are worth anything, and they are
 * easier to argue about as types than as prose.
 */

/** A single prompt and the constraints its completion must satisfy. */
export interface EvalPrompt {
  /** The dataset's own identifier, so a result can be traced back to a row. */
  key: string;
  prompt: string;
  /**
   * Constraint ids, e.g. `length_constraints:number_words`. Each maps to a
   * verifier function; an unrecognised id must fail loudly rather than be
   * skipped, or a model gets credit for a constraint nobody checked.
   */
  instructionIds: string[];
  /** Per-constraint arguments, positionally matched to `instructionIds`. */
  kwargs: Record<string, unknown>[];
}

/** One constraint checked against one completion. */
export interface ConstraintOutcome {
  instructionId: string;
  passed: boolean;
  /** Why it failed, for debugging a verifier rather than blaming the model. */
  detail?: string;
}

export interface PromptResult {
  key: string;
  completion: string;
  outcomes: ConstraintOutcome[];
  /** All constraints satisfied. IFEval's strict per-prompt measure. */
  strictPass: boolean;
  /** Tokens generated, from the backend, for the speed figure. */
  outputTokens: number;
  /** Generation wall time in milliseconds. */
  durationMs: number;
}

/**
 * Everything needed to reproduce a run.
 *
 * This is the whole reason the harness is worth building. A score without this
 * block is an anecdote, and the project already refuses third-party ratings
 * that arrive without provenance — our own cannot be held to a lower standard.
 */
export interface RunProvenance {
  /** Our canonical model id, e.g. `qwen3-4b`. */
  modelId: string;
  /** The quantisation actually loaded, e.g. `q4_k_m`. */
  quantId: string;
  /** The backend's own identifier for the weights — a digest where available. */
  modelDigest?: string;
  /** `ollama` or `llama-cpp-server`, plus its version string. */
  backend: string;
  backendVersion: string;
  /** Device id from data/devices.json, so the speed figure has a machine. */
  deviceId: string;
  /** Dataset and the exact revision read. */
  dataset: string;
  datasetRevision: string;
  /** Fixed and recorded: a different temperature is a different experiment. */
  sampling: { temperature: number; seed: number; maxTokens: number };
  /**
   * How reasoning traces were handled. Must be identical across every quant in
   * a sweep or the comparison means nothing.
   */
  thinkingPolicy: 'disabled' | 'stripped' | 'included';
  startedAt: string;
  harnessVersion: string;
}

export interface EvalRun {
  provenance: RunProvenance;
  results: PromptResult[];
  /** Prompts attempted; a resumed run may hold fewer than the dataset. */
  attempted: number;
  /** Share of prompts where every constraint passed. */
  strictAccuracy: number;
  /** Share of individual constraints passed, a finer-grained view. */
  constraintAccuracy: number;
  /** Measured generation rate, the by-product that calibrates the speed model. */
  decodeTps: number;
  /**
   * Verifier ids encountered but not implemented. Must be empty for a run to
   * be publishable: a silently skipped constraint inflates the score.
   */
  unimplemented: string[];
}

/** What a backend must provide. One method, so a second backend is cheap. */
export interface Backend {
  readonly name: string;
  version(): Promise<string>;
  generate(
    prompt: string,
    opts: { temperature: number; seed: number; maxTokens: number },
  ): Promise<{ text: string; outputTokens: number; durationMs: number }>;
}

/** A verifier: does this completion satisfy this constraint? */
export type Verifier = (completion: string, kwargs: Record<string, unknown>) => ConstraintOutcome;
