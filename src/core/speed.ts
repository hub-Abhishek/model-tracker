import { kvCacheBytes, weightBytes } from './memory.js';
import {
  GB,
  type Bytes,
  type Device,
  type Engine,
  type KvPrecision,
  type ModelArch,
  type Quant,
  type SpeedEstimate,
} from './types.js';

/**
 * Speed model.
 *
 * Two regimes, governed by different hardware limits:
 *
 *  DECODE (token generation) is memory-bandwidth-bound. Generating one token
 *  requires streaming every active weight and the whole KV cache through the
 *  arithmetic units once, and the arithmetic itself is trivial by comparison.
 *  So:
 *      tok/s  ~=  bandwidth / bytes_read_per_token  x  efficiency
 *
 *  PREFILL (prompt processing) is compute-bound, because all prompt tokens are
 *  processed in parallel and weights are reused across them:
 *      tok/s  ~=  FLOPS / (2 x active_params)  x  efficiency
 *
 * The decode formula is why this project can launch with full device x model
 * coverage and no benchmark data: given a device's bandwidth and a model's
 * size, the answer is arithmetic. Real submissions then calibrate the single
 * `efficiency` term rather than filling an empty table cell by cell.
 */

export interface SpeedQuery {
  arch: ModelArch;
  quant: Quant;
  device: Device;
  engine: Engine;
  /** Context position at which to estimate decode speed. */
  context: number;
  /** Prompt length for the TTFT calculation. */
  promptTokens?: number;
  kvPrecision?: KvPrecision;
  /**
   * Fraction of the model resident in fast memory (1 = fully on GPU).
   * Computed by the fit layer; pass 1 when the model fits.
   */
  residentFraction?: number;
}

/**
 * Bytes that must be read to produce one token.
 *
 * Uses ACTIVE params: an MoE model reads only the routed experts per token,
 * which is exactly why a 74B-A9B model decodes at roughly the speed of a dense
 * 9B while needing the memory of a 74B.
 *
 * The KV term matters more than people expect — it is re-read in full for
 * every token, so decode speed decays measurably as a conversation grows.
 * Modelling it is what lets us show the long-context slowdown honestly.
 */
export function bytesPerToken(
  arch: ModelArch,
  quant: Quant,
  context: number,
  kvPrecision: KvPrecision = 'f16',
): Bytes {
  const activeWeights = (arch.activeParams * quant.bitsPerWeight) / 8;
  return activeWeights + kvCacheBytes(arch, context, kvPrecision);
}

/**
 * Effective bandwidth when part of the model has spilled to system RAM.
 *
 * Reading a token's worth of weights means reading the GPU-resident share at
 * VRAM speed and the rest over PCIe. Those happen in sequence, so the times
 * add and the effective rate is the harmonic (not arithmetic) combination:
 *
 *     1 / B_eff  =  f/B_fast  +  (1-f)/B_slow
 *
 * Arithmetic averaging here would be the classic mistake: it predicts a gentle
 * slope, whereas reality falls off a cliff. With 20% of a model on a 60 GB/s
 * PCIe path, the harmonic result is dominated by that 20%, which matches the
 * widely reported experience that a model one layer too big becomes unusable.
 */
export function effectiveBandwidthGBs(
  device: Device,
  residentFraction: number,
): number {
  if (residentFraction >= 1 || device.kind === 'unified' || device.kind === 'cpu') {
    return device.bandwidthGBs;
  }
  const slow = device.offloadBandwidthGBs ?? 16; // PCIe 4.0 x16 ~ 32 GB/s, derated
  const f = Math.max(0, Math.min(1, residentFraction));
  if (f <= 0) return slow;
  return 1 / (f / device.bandwidthGBs + (1 - f) / slow);
}

export function estimateSpeed(q: SpeedQuery): SpeedEstimate {
  const { arch, quant, device, engine, context } = q;
  const kvPrecision = q.kvPrecision ?? 'f16';
  const residentFraction = q.residentFraction ?? 1;
  const promptTokens = q.promptTokens ?? 1024;

  // --- decode: bandwidth-bound ---------------------------------------------
  const perToken = bytesPerToken(arch, quant, context, kvPrecision);
  const bwBytesPerSec = effectiveBandwidthGBs(device, residentFraction) * GB;
  const decodeTps = (bwBytesPerSec / perToken) * engine.decodeEfficiency;

  // --- prefill: compute-bound ----------------------------------------------
  // 2 FLOPs per parameter per token (one multiply, one add) in the forward pass.
  const flopsPerToken = 2 * arch.activeParams;
  const availableFlops = device.tflopsFp16 * 1e12 * engine.prefillEfficiency;
  let prefillTps = availableFlops / flopsPerToken;

  // When offloading, prefill is throttled by the transfer path too: weights
  // must still cross PCIe, so it cannot outrun the effective bandwidth regime.
  if (residentFraction < 1) {
    const bandwidthCeiling =
      (bwBytesPerSec / ((arch.activeParams * quant.bitsPerWeight) / 8)) * 8;
    prefillTps = Math.min(prefillTps, bandwidthCeiling);
  }

  const ttftSeconds = promptTokens / prefillTps;

  return {
    decodeTps,
    prefillTps,
    ttftSeconds,
    confidence: 'modelled',
    // Disclosed, not corrected. Below roughly 1-2B parameters the per-token
    // floor — kernel launches, sampling, sequential layer dependency —
    // dominates the bandwidth term, and none of it is modelled here. Capping
    // the figure would mean choosing a floor we have not measured, so instead
    // the caller is told the estimate has left the range the model is good for.
    beyondValidatedRange: decodeTps > engine.validatedCeilingTps,
    residentFraction,
  };
}

/**
 * Interactivity bands, from reported user thresholds: conversation reads as
 * fluid above ~15 tok/s and genuinely interactive above ~30.
 */
export function usabilityBand(
  decodeTps: number,
): 'instant' | 'interactive' | 'usable' | 'sluggish' | 'painful' {
  if (decodeTps >= 60) return 'instant';
  if (decodeTps >= 30) return 'interactive';
  if (decodeTps >= 15) return 'usable';
  if (decodeTps >= 5) return 'sluggish';
  return 'painful';
}
