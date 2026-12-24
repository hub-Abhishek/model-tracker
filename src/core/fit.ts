import { computeMemory, formatBytes, maxContextForBudget, weightBytes } from './memory.js';
import { estimateSpeed, usabilityBand } from './speed.js';
import {
  type Bytes,
  type Device,
  type Engine,
  type FitResult,
  type FitVerdict,
  type KvPrecision,
  type ModelArch,
  type Quant,
} from './types.js';

export interface FitQuery {
  arch: ModelArch;
  quant: Quant;
  device: Device;
  engine: Engine;
  context: number;
  promptTokens?: number;
  kvPrecision?: KvPrecision;
  batch?: number;
  /**
   * Measured effective context in tokens, where known (RULER). Passed in
   * rather than looked up so this module stays free of data imports.
   *
   * Without it we can tell you what a 128k context costs but not whether the
   * model can use it — which is how someone ends up paying 16GB of KV cache
   * for context that degrades the answer.
   */
  effectiveContext?: number;
}

/** Memory the device can actually hand to a model. */
export function usableMemory(device: Device): Bytes {
  return device.memory * device.memoryUsableFraction;
}

/** Comfortable if we leave at least this much of the budget unused. */
const COMFORT_HEADROOM = 0.9;

/**
 * Answer the only question that matters: will this model run on this machine,
 * and will it be pleasant?
 *
 * Returns a verdict, the memory breakdown behind it, a speed estimate that
 * accounts for any offload, and the largest context that would still fit — so
 * the UI can say "drop to 16k context and it fits" rather than only "no".
 */
export function computeFit(q: FitQuery): FitResult {
  const { arch, quant, device, engine, context } = q;
  const batch = q.batch ?? 1;
  const kvPrecision = q.kvPrecision ?? 'f16';
  const notes: string[] = [];

  const memory = computeMemory({ arch, quant, context, engine, batch, kvPrecision });
  const budget = usableMemory(device);
  const pressure = memory.total / budget;

  const systemRam = device.systemRam ?? 0;
  const totalAvailable = device.kind === 'discrete' ? budget + systemRam : budget;

  let verdict: FitVerdict;
  let residentFraction = 1;

  if (memory.total <= budget * COMFORT_HEADROOM) {
    verdict = 'comfortable';
  } else if (memory.total <= budget) {
    verdict = 'tight';
    notes.push(
      'Fits, but with little headroom. A longer prompt or another GPU application may push it over.',
    );
  } else if (memory.total <= totalAvailable) {
    verdict = 'offload';
    // Weights are what get split across the memory boundary; the KV cache and
    // scratch stay on the accelerator, so they come out of the budget first.
    const nonWeight = memory.kvCache + memory.logits + memory.overhead;
    const weightBudget = Math.max(0, budget - nonWeight);
    residentFraction = Math.max(0, Math.min(1, weightBudget / memory.weights));
    notes.push(
      `Only ~${Math.round(residentFraction * 100)}% of the weights fit in fast memory; ` +
        'the rest stream over PCIe each token. Expect a large slowdown, not a small one.',
    );
  } else {
    verdict = 'wont-run';
    residentFraction = 0;
  }

  const speed = estimateSpeed({
    arch,
    quant,
    device,
    engine,
    context,
    residentFraction,
    kvPrecision,
    ...(q.promptTokens !== undefined ? { promptTokens: q.promptTokens } : {}),
  });

  const maxContextInMemory = maxContextForBudget(
    arch,
    quant,
    engine,
    budget,
    kvPrecision,
    batch,
  );

  // --- advisory notes ------------------------------------------------------
  if (verdict !== 'wont-run' && maxContextInMemory < arch.maxContext) {
    notes.push(
      `Full ${formatContext(arch.maxContext)} context will not fit on this device; ` +
        `${formatContext(maxContextInMemory)} is the practical ceiling.`,
    );
  }

  if (memory.kvCache > memory.weights * 0.5 && verdict !== 'wont-run') {
    notes.push(
      `The KV cache (${formatBytes(memory.kvCache)}) is a large share of the footprint at this ` +
        'context length. Quantising it to q8_0 would roughly halve it with minimal quality cost.',
    );
  }

  if (verdict === 'wont-run') {
    const weightsOnly = weightBytes(arch, quant);
    if (weightsOnly <= budget) {
      notes.push(
        'The weights alone would fit — it is the context length that does not. Try a shorter context.',
      );
    } else {
      notes.push('The weights alone exceed available memory. A smaller model or lower quant is needed.');
    }
  }

  if (quant.qualityTier === 'severe') {
    notes.push(
      'This quantisation level degrades quality substantially. A smaller model at Q4 is usually better than a large one at Q2.',
    );
  }

  if (device.kind === 'unified') {
    notes.push(
      `Unified memory: this budget (${formatBytes(budget)} of ${formatBytes(device.memory)}) is shared with the OS and other apps.`,
    );
  }

  if (speed.beyondValidatedRange) {
    notes.push(
      `The speed estimate above (${speed.decodeTps.toFixed(0)} tokens/s) is beyond the range this ` +
        `model is validated for. Decode is treated as memory-bandwidth-bound, which stops holding for ` +
        `very small models: per-token overhead takes over and is not modelled. Read it as "very fast", ` +
        'not as a figure.',
    );
  }

  // The warning this project exists to be able to give: you can afford the
  // memory, and the model still cannot use the context.
  if (q.effectiveContext !== undefined && context > q.effectiveContext) {
    notes.push(
      `Measured effective context is only ${formatContext(q.effectiveContext)}, below the ` +
        `${formatContext(context)} requested. The memory above is real, but quality degrades past ` +
        `the effective length — a shorter context is likely to give better answers for less memory.`,
    );
  }

  return { verdict, memory, usableMemory: budget, pressure, speed, maxContextInMemory, notes };
}

export function formatContext(tokens: number): string {
  if (tokens >= 1024 * 1024) return `${(tokens / (1024 * 1024)).toFixed(0)}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1024)}k`;
  return String(tokens);
}

/**
 * Above this, extra precision buys no measurable output quality while costing
 * memory and — because decode is bandwidth-bound — real speed. Running a 1B
 * model at F32 is strictly worse than running it at Q5: same answers, a
 * third of the tokens per second. Full-precision quants stay selectable
 * manually; they are simply never *recommended*.
 *
 * Between Q8 and the 16-bit formats, with room to spare: sized from real files,
 * a small model's Q8 comes out well above its nominal 8.5.
 */
export const RECOMMEND_MAX_BITS = 12;

/** Best to worst. Quality tier dominates bit count in recommendations. */
const TIER_PREFERENCE: Quant['qualityTier'][] = [
  'near-lossless',
  'good',
  'degraded',
];

/**
 * Pick the quant to actually recommend for a device.
 *
 * Objective, in order:
 *   1. the best quality TIER that has any option fitting at all;
 *   2. within that tier, a comfortable fit over a tight one;
 *   3. within that, the FEWEST bits — because tier already captures quality,
 *      so anything beyond it is pure speed loss.
 *
 * Rule 3 is the counter-intuitive one and the reason this is not simply
 * "highest precision that fits": Q5_K_S and Q8_0 produce indistinguishable
 * output, but Q5_K_S decodes ~50% faster. Rule 1 beating rule 2 is deliberate
 * too — a tight IQ4_XS is better advice than a comfortable Q3_K_S, because
 * users can free memory far more easily than they can recover lost quality.
 */
export function bestQuantFor(
  arch: ModelArch,
  quants: Quant[],
  device: Device,
  engine: Engine,
  context: number,
  kvPrecision: KvPrecision = 'f16',
): { quant: Quant; fit: FitResult } | undefined {
  const eligible = quants.filter(
    (qt) =>
      engine.quantFamilies.includes(qt.family) &&
      qt.bitsPerWeight <= RECOMMEND_MAX_BITS &&
      TIER_PREFERENCE.includes(qt.qualityTier),
  );

  for (const tier of TIER_PREFERENCE) {
    const inTier = eligible
      .filter((qt) => qt.qualityTier === tier)
      .sort((a, b) => a.bitsPerWeight - b.bitsPerWeight);

    let tightInTier: { quant: Quant; fit: FitResult } | undefined;

    for (const quant of inTier) {
      const fit = computeFit({ arch, quant, device, engine, context, kvPrecision });
      if (fit.verdict === 'comfortable') return { quant, fit };
      if (fit.verdict === 'tight' && !tightInTier) tightInTier = { quant, fit };
    }
    if (tightInTier) return tightInTier;
  }
  return undefined;
}

export { usabilityBand };
