import { computeFit, usabilityBand } from './fit.js';
import { rollup } from './ratings.js';
import { formatContext } from './fit.js';
import {
  type Device,
  type EffectiveContext,
  type Dimension,
  type Engine,
  type ProfileMatch,
  type Quant,
  type Rating,
  type RatingSource,
  type TaskProfile,
  type TrackedModel,
} from './types.js';

/**
 * Matching models to what someone actually wants to do.
 *
 * The honest shape of this problem: we can check hard requirements with high
 * confidence (capability flags from the model card, context from the config,
 * licence terms, and our own speed estimate), but quality ratings are sparse
 * and mostly cover coding. So a per-profile weighted quality score would be
 * largely invented.
 *
 * Therefore: hard requirements decide viability, published scores only reorder
 * what is already viable, and every unmeasured priority is reported as an
 * unknown rather than silently treated as average. A reader can then see the
 * difference between "this model is wrong for the job" and "nobody has
 * measured whether it is good at the job".
 */

export interface MatchQuery {
  profile: TaskProfile;
  models: TrackedModel[];
  device: Device;
  engine: Engine;
  quant: Quant;
  /** Context to evaluate at. Clamped per model to its maximum. */
  context: number;
  ratings: Rating[];
  sources: RatingSource[];
  /**
   * Measured effective context per model id, where known. A long-context task
   * is the case where this matters most: a model can advertise 128k, hold it
   * in memory, and still be unusable there.
   */
  effectiveContext?: Map<string, EffectiveContext>;
}

export interface MatchResult extends ProfileMatch {
  /** Generated tokens per second on this device, for ordering. */
  decodeTps: number;
  /** Count of priorities with at least one published score. */
  measuredPriorities: number;
}

export function matchProfile(q: MatchQuery): MatchResult[] {
  const { profile, device, engine, quant, ratings, sources } = q;
  const req = profile.requires;

  const results = q.models.map((model): MatchResult => {
    const effective = q.effectiveContext?.get(model.id);

    // Where a source tested a rope-scaled build (Qwen3 advertises 128k against
    // a native 40960), that length is genuinely reachable with YaRN enabled.
    // The ceiling has to be raised everywhere at once: `maxContextForBudget`
    // clamps its answer to `arch.maxContext`, so leaving the native figure in
    // place made a config clamp masquerade as a device memory limit, and the
    // measured limit below could never bind.
    const ropeExtended = effective?.needsRopeScaling
      ? Math.max(model.arch.maxContext, effective.claimedTokens)
      : model.arch.maxContext;
    const reachArch = ropeExtended === model.arch.maxContext
      ? model.arch
      : { ...model.arch, maxContext: ropeExtended };

    const context = Math.min(q.context, ropeExtended);
    const fit = computeFit({
      arch: reachArch, quant, device, engine, context,
      ...(effective ? { effectiveContext: effective.effectiveTokens } : {}),
    });

    const meets: string[] = [];
    const fails: string[] = [];

    // --- capability flags: from the model card, reliable ------------------
    if (req.toolCalling !== undefined) {
      if (model.capabilities.toolCalling) meets.push('Supports tool calling');
      else fails.push('No tool-calling support in its chat template');
    }
    if (req.vision !== undefined) {
      if (model.capabilities.vision) meets.push('Accepts images');
      else fails.push('Text only — cannot read images');
    }
    if (req.reasoning !== undefined) {
      if (model.capabilities.reasoning) meets.push('Emits a reasoning trace');
      else fails.push('No reasoning mode');
    }

    // --- context: three separate limits, in increasing subtlety ----------
    //
    // 1. what the config allows (possibly extended with rope scaling),
    // 2. what this device can hold,
    // 3. what the model has been MEASURED to handle.
    //
    // They have different remedies, so they are reported separately. Collapsing
    // them into "context too short" would hide which one the user can fix.
    if (req.minContext !== undefined) {
      if (ropeExtended < req.minContext) {
        fails.push(
          `Supports only ${formatContext(model.arch.maxContext)} context; this task needs ${formatContext(req.minContext)}`,
        );
      } else if (fit.maxContextInMemory < req.minContext) {
        // The distinction that matters: the model could do it, this machine
        // cannot hold it. Different problem, different fix.
        fails.push(
          `Needs ${formatContext(req.minContext)} context, but only ${formatContext(fit.maxContextInMemory)} fits on this device`,
        );
      } else if (
        effective &&
        effective.effectiveBound !== 'at-least' &&
        effective.effectiveTokens < req.minContext
      ) {
        // Fits in memory and the config allows it, but it has been measured
        // not to work there. A distinct and more useful finding than either
        // of the two above, and invisible without RULER.
        fails.push(
          `Advertises ${formatContext(model.arch.maxContext)} but measured effective context is ` +
            `${formatContext(effective.effectiveTokens)}, below the ${formatContext(req.minContext)} this task needs` +
            (effective.selfReported ? ' (vendor-reported measurement)' : ''),
        );
      } else {
        const ropeNote =
          effective?.needsRopeScaling && req.minContext > model.arch.maxContext
            ? ' with rope scaling enabled'
            : '';
        meets.push(
          effective
            ? `Holds ${formatContext(req.minContext)} context${ropeNote}, within its measured effective ${formatContext(effective.effectiveTokens)}`
            : `Holds ${formatContext(req.minContext)} context on this device`,
        );
      }
    }

    // --- licence ----------------------------------------------------------
    if (req.commercialUse) {
      if (model.license.commercialUse === 'yes') meets.push(`${model.license.spdx}: commercial use without conditions`);
      else fails.push(`${model.license.spdx}: commercial use is ${model.license.commercialUse}`);
    }

    // --- speed ------------------------------------------------------------
    const runs = fit.verdict !== 'wont-run';
    if (!runs) {
      fails.push('Does not fit on this device at all');
    } else if (req.minDecodeTps !== undefined) {
      if (fit.speed.decodeTps >= req.minDecodeTps) {
        meets.push(`${fit.speed.decodeTps.toFixed(0)} tokens/s (${usabilityBand(fit.speed.decodeTps)})`);
      } else {
        fails.push(
          `${fit.speed.decodeTps.toFixed(0)} tokens/s is below the ${req.minDecodeTps} this task needs`,
        );
      }
    }

    // --- evidence, only where it exists ----------------------------------
    const rolls = rollup(model.id, ratings, sources);
    const byDim = new Map(rolls.map((r) => [r.dimension, r]));
    const evidence: MatchResult['evidence'] = [];
    const unknowns: string[] = [];

    for (const dimension of profile.priorities) {
      const roll = byDim.get(dimension);
      if (!roll) {
        unknowns.push(dimension);
        continue;
      }
      for (const raw of roll.raw) {
        evidence.push({ dimension, benchmark: raw.benchmark, score: raw.score, sourceId: raw.sourceId });
      }
    }

    const measuredPriorities = profile.priorities.length - unknowns.length;

    // `measured` is a claim about evidence, not quality. A model can clear
    // every requirement, have a published score, and that score can be awful.
    // Ranking by evidence-presence while calling it a recommendation would
    // promote exactly the models that happen to have been tested.
    const verdict: ProfileMatch['verdict'] = fails.length
      ? 'unsuitable'
      : measuredPriorities > 0
        ? 'measured'
        : 'viable';

    return {
      modelId: model.id, meets, fails, unknowns, evidence, verdict,
      decodeTps: runs ? fit.speed.decodeTps : 0,
      measuredPriorities,
    };
  });

  const RANK: Record<ProfileMatch['verdict'], number> = { measured: 0, viable: 1, unsuitable: 2 };
  return results.sort((a, b) => {
    if (RANK[a.verdict] !== RANK[b.verdict]) return RANK[a.verdict] - RANK[b.verdict];
    if (a.verdict === 'unsuitable') return a.fails.length - b.fails.length;
    // Within a verdict, more evidence first, then faster.
    if (a.measuredPriorities !== b.measuredPriorities) return b.measuredPriorities - a.measuredPriorities;
    return b.decodeTps - a.decodeTps;
  });
}

/** Dimensions a profile cares about that no tracked model has a score for. */
export function uncoveredPriorities(
  profile: TaskProfile,
  matches: MatchResult[],
): Dimension[] {
  return profile.priorities.filter((d) =>
    matches.every((m) => !m.evidence.some((e) => e.dimension === d)),
  );
}
