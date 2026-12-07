import {
  type Dimension,
  type DimensionRollup,
  type Rating,
  type RatingSource,
} from './types.js';

/**
 * Third-party ratings: combining several agencies' scores without pretending
 * they agree.
 *
 * The problem these functions solve: a dozen organisations publish model
 * scores on incomparable scales (Elo near 1000-1400, pass rates 0-100, index
 * scores 0-100), measured at different times, on benchmarks of very different
 * contamination resistance, some by the model's own vendor. Averaging the raw
 * numbers would be meaningless; picking one source would be arbitrary.
 *
 * So: normalise within each (source, benchmark) across the models we track,
 * then report the MEDIAN together with the RANGE and the source count. Where
 * agencies disagree, the spread says so instead of being averaged away.
 */

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/**
 * Minimum number of models sharing a benchmark before a relative placing is
 * worth showing.
 *
 * Min-max normalisation over a tiny series is actively misleading: with two
 * models it awards exactly 0 and 100. During development this gave Llama 3.1
 * 8B a coding score of 0 purely for being the lower of two models EvalPlus
 * and our registry had in common. Below this threshold we show the published
 * scores and no bar.
 */
export const MIN_COMPARABLE_SERIES = 5;

/** Key identifying one comparable series of measurements. */
function seriesKey(r: Rating): string {
  return `${r.sourceId}::${r.benchmark}`;
}

/**
 * Map every rating onto 0-100 **relative to the other models we track on that
 * same benchmark**.
 *
 * This is a deliberate choice with a real limitation. An absolute mapping is
 * impossible for Elo (no meaningful floor or ceiling) and misleading for a
 * pass rate (0-100 is the theoretical range, but every tracked model may sit
 * between 30 and 70, so absolute scaling would compress all the signal).
 * Relative normalisation keeps the ordering and the gaps meaningful.
 *
 * The limitation: a normalised value is only comparable **within this
 * dataset**, and it shifts when models are added or removed. It is never a
 * claim about a model in absolute terms, and it must not be presented as one.
 *
 * A series with fewer than 2 models cannot be normalised and maps to 50 —
 * flagged by `n` so the UI can show the raw score instead.
 */
export function normalise(ratings: Rating[]): Map<Rating, number> {
  const bySeries = new Map<string, Rating[]>();
  for (const r of ratings) {
    const k = seriesKey(r);
    const list = bySeries.get(k);
    if (list) list.push(r);
    else bySeries.set(k, [r]);
  }

  const out = new Map<Rating, number>();
  for (const list of bySeries.values()) {
    // A series is keyed by (source, benchmark); distinct models within it are
    // what make a placing meaningful.
    if (new Set(list.map((r) => r.modelId)).size < MIN_COMPARABLE_SERIES) continue;
    const scores = list.map((r) => r.rawScore);
    const lo = Math.min(...scores);
    const hi = Math.max(...scores);
    for (const r of list) {
      out.set(r, hi === lo ? 50 : ((r.rawScore - lo) / (hi - lo)) * 100);
    }
  }
  return out;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ---------------------------------------------------------------------------
// Roll-up
// ---------------------------------------------------------------------------

export interface RollupOptions {
  /** Drop scores the model's own vendor reported. Default true. */
  independentOnly?: boolean;
  /** Reference date for staleness, ISO. Defaults to today. */
  asOf?: string;
}

/**
 * Collapse one model's ratings into one row per dimension.
 *
 * Several benchmarks can feed one dimension (HumanEval+ and Aider Polyglot
 * both measure coding), and each contributes its own normalised value. The
 * median across them is the headline; the range is kept beside it.
 */
export function rollup(
  modelId: string,
  all: Rating[],
  sources: RatingSource[],
  opts: RollupOptions = {},
): DimensionRollup[] {
  const independentOnly = opts.independentOnly ?? true;
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const asOf = opts.asOf ? new Date(opts.asOf) : new Date();

  // Normalise across the WHOLE dataset, not just this model's rows: a
  // relative score is only meaningful against the other models.
  const norm = normalise(all);

  const mine = all.filter((r) => {
    if (r.modelId !== modelId) return false;
    if (!independentOnly) return true;
    const src = sourceById.get(r.sourceId);
    return !r.selfReported && (src ? src.independent : false);
  });

  const byDim = new Map<Dimension, Rating[]>();
  for (const r of mine) {
    const list = byDim.get(r.dimension);
    if (list) list.push(r);
    else byDim.set(r.dimension, [r]);
  }

  const rollups: DimensionRollup[] = [];
  for (const [dimension, rs] of byDim) {
    // Only ratings in a large enough series get a normalised value.
    const normalised = rs
      .map((r) => norm.get(r))
      .filter((v): v is number => v !== undefined);

    const dates = rs
      .map((r) => r.measuredAt ?? r.retrievedAt)
      .filter((d): d is string => Boolean(d))
      .map((d) => new Date(d).getTime())
      .filter((t) => Number.isFinite(t));
    const freshest = dates.length ? Math.max(...dates) : undefined;

    const comparable = normalised.length > 0;

    rollups.push({
      dimension,
      n: new Set(rs.map((r) => r.sourceId)).size,
      sourceIds: [...new Set(rs.map((r) => r.sourceId))],
      benchmarks: [...new Set(rs.map((r) => r.benchmark))],
      raw: rs.map((r) => ({
        sourceId: r.sourceId,
        benchmark: r.benchmark,
        score: r.rawScore,
        scale: r.scale,
      })),
      comparable,
      ...(comparable
        ? {
            median: median(normalised),
            min: Math.min(...normalised),
            max: Math.max(...normalised),
            spread: Math.max(...normalised) - Math.min(...normalised),
          }
        : {}),
      allFullPrecision: rs.every(
        (r) => r.precision === 'bf16' || r.precision === 'fp16' || r.precision === 'fp8',
      ),
      ...(freshest !== undefined
        ? { freshestDays: Math.round((asOf.getTime() - freshest) / 86_400_000) }
        : {}),
    });
  }

  return rollups.sort((a, b) => b.n - a.n || a.dimension.localeCompare(b.dimension));
}

// ---------------------------------------------------------------------------
// Headline figure
// ---------------------------------------------------------------------------

export interface QualitySummary {
  /** Median of the per-dimension medians, 0-100 within this dataset. */
  score: number;
  /** Distinct sources behind it. */
  sources: number;
  /** Dimensions covered. */
  dimensions: number;
  /**
   * How much to trust it. One source on one dimension is not a quality
   * rating, and the UI must not draw it like one.
   */
  confidence: 'thin' | 'partial' | 'broad';
  /** True when no contributing score was measured on quantised weights. */
  fullPrecisionOnly: boolean;
}

/**
 * A single quality figure, or nothing.
 *
 * Returns undefined rather than a number when there is not enough to say.
 * The temptation is to always produce a score so every row has one; that is
 * how a tracker starts lying.
 */
export function summarise(rollups: DimensionRollup[]): QualitySummary | undefined {
  // Only dimensions with a statistically meaningful placing can contribute a
  // headline figure. Without one we return nothing rather than averaging
  // degenerate 0s and 100s into a confident-looking number.
  const usable = rollups.filter((r) => r.comparable && r.median !== undefined);
  if (!usable.length) return undefined;

  const sources = new Set(usable.flatMap((r) => r.sourceIds)).size;
  const dimensions = usable.length;
  const confidence =
    sources >= 3 && dimensions >= 3 ? 'broad' : sources >= 2 || dimensions >= 2 ? 'partial' : 'thin';

  return {
    score: median(usable.map((r) => r.median!)),
    sources,
    dimensions,
    confidence,
    fullPrecisionOnly: usable.every((r) => r.allFullPrecision),
  };
}

/** Sources that disagree most about a model, for surfacing in the UI. */
export function contested(rollups: DimensionRollup[], threshold = 40): DimensionRollup[] {
  return rollups.filter((r) => r.n >= 2 && (r.spread ?? 0) >= threshold);
}
