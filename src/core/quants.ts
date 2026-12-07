import type { Quant } from './types.js';

/**
 * Effective bits-per-weight for common quantisation schemes.
 *
 * These are *measured averages* over a whole model, not the nominal bit width
 * in the name. llama.cpp's K-quants keep attention and embedding tensors at
 * higher precision than the headline number implies, so Q4_K_M lands near
 * 4.83 bpw rather than 4.0 — a 20% error if you use the nominal value, which
 * is enough to wrongly tell someone a model fits in 8GB.
 *
 * Figures track the llama.cpp quantisation tables and published GGUF file
 * sizes divided by parameter count. Revise them against real file sizes when
 * the ingest layer sees a mismatch.
 */
export const QUANTS: Quant[] = [
  // --- full / near-full precision -----------------------------------------
  { id: 'f32',      label: 'F32',      bitsPerWeight: 32,   family: 'native', qualityTier: 'lossless' },
  { id: 'bf16',     label: 'BF16',     bitsPerWeight: 16,   family: 'native', qualityTier: 'lossless' },
  { id: 'f16',      label: 'F16',      bitsPerWeight: 16,   family: 'gguf',   qualityTier: 'lossless' },

  // --- GGUF legacy / 8-bit -------------------------------------------------
  { id: 'q8_0',     label: 'Q8_0',     bitsPerWeight: 8.5,  family: 'gguf',   qualityTier: 'near-lossless' },

  // --- GGUF K-quants (the mainstream choices) ------------------------------
  { id: 'q6_k',     label: 'Q6_K',     bitsPerWeight: 6.56, family: 'gguf',   qualityTier: 'near-lossless' },
  { id: 'q5_k_m',   label: 'Q5_K_M',   bitsPerWeight: 5.67, family: 'gguf',   qualityTier: 'near-lossless' },
  { id: 'q5_k_s',   label: 'Q5_K_S',   bitsPerWeight: 5.52, family: 'gguf',   qualityTier: 'good' },
  { id: 'q4_k_m',   label: 'Q4_K_M',   bitsPerWeight: 4.83, family: 'gguf',   qualityTier: 'good' },
  { id: 'q4_k_s',   label: 'Q4_K_S',   bitsPerWeight: 4.57, family: 'gguf',   qualityTier: 'good' },
  { id: 'q3_k_m',   label: 'Q3_K_M',   bitsPerWeight: 3.89, family: 'gguf',   qualityTier: 'degraded' },
  { id: 'q3_k_s',   label: 'Q3_K_S',   bitsPerWeight: 3.49, family: 'gguf',   qualityTier: 'degraded' },
  { id: 'q2_k',     label: 'Q2_K',     bitsPerWeight: 3.35, family: 'gguf',   qualityTier: 'severe' },

  // --- GGUF importance-matrix quants --------------------------------------
  { id: 'iq4_xs',   label: 'IQ4_XS',   bitsPerWeight: 4.25, family: 'gguf',   qualityTier: 'good' },
  { id: 'iq3_xxs',  label: 'IQ3_XXS',  bitsPerWeight: 3.06, family: 'gguf',   qualityTier: 'degraded' },
  { id: 'iq2_xxs',  label: 'IQ2_XXS',  bitsPerWeight: 2.06, family: 'gguf',   qualityTier: 'severe' },

  // --- native 4-bit float (gpt-oss ships in this) --------------------------
  { id: 'mxfp4',    label: 'MXFP4',    bitsPerWeight: 4.25, family: 'native', qualityTier: 'good' },

  // --- MLX (Apple Silicon) -------------------------------------------------
  { id: 'mlx-8bit', label: 'MLX 8-bit', bitsPerWeight: 8.5, family: 'mlx',    qualityTier: 'near-lossless' },
  { id: 'mlx-6bit', label: 'MLX 6-bit', bitsPerWeight: 6.5, family: 'mlx',    qualityTier: 'near-lossless' },
  { id: 'mlx-4bit', label: 'MLX 4-bit', bitsPerWeight: 4.5, family: 'mlx',    qualityTier: 'good' },

  // --- GPU-native quants for vLLM / ExLlama --------------------------------
  { id: 'awq-4bit',  label: 'AWQ 4-bit',  bitsPerWeight: 4.25, family: 'awq',  qualityTier: 'good' },
  { id: 'gptq-4bit', label: 'GPTQ 4-bit', bitsPerWeight: 4.25, family: 'gptq', qualityTier: 'good' },
];

const BY_ID = new Map(QUANTS.map((q) => [q.id, q]));

export function getQuant(id: string): Quant {
  const q = BY_ID.get(id);
  if (!q) throw new Error(`Unknown quant id: ${id}`);
  return q;
}

export function findQuant(id: string): Quant | undefined {
  return BY_ID.get(id);
}

/** The quant most people should default to: best quality per byte. */
export const DEFAULT_QUANT_ID = 'q4_k_m';
