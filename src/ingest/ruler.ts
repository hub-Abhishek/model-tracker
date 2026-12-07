import { writeFile } from 'node:fs/promises';
import { buildMatcher } from './match.js';
import { loadCurrentModels } from './current.js';
import type { Rating } from '../core/types.js';

/**
 * RULER: effective context length.
 *
 * The highest-leverage dataset for this project specifically. We compute what
 * a long context COSTS in memory; RULER says whether that context is usable at
 * all. The two differ routinely by 4x, so without this the site will happily
 * price up a 128k context a model cannot actually use.
 *
 * RULER defines "effective length" as the longest tested length at which a
 * model still beats a fixed quality threshold (Llama-2-7B's accuracy at 4K,
 * 85.6%). That is a cited, reproducible definition rather than a vibe, which
 * is why it is worth ingesting.
 *
 * IMPORTANT, and easy to miss: a `*` on a model name in that table means the
 * numbers were **reported by the model's own authors**, not measured by the
 * RULER team. The README footnotes say so for Qwen3, Qwen2.5-1M, EXAONE and
 * others — and Qwen3 happens to be most of what we can match. Those rows are
 * marked selfReported so they stay out of independent medians.
 */

const README = 'https://raw.githubusercontent.com/NVIDIA/RULER/main/README.md';
const SOURCE_URL = 'https://github.com/NVIDIA/RULER';

/** How a reported length relates to the real one. */
export type Bound = 'exact' | 'at-least' | 'below';

export interface ContextFinding {
  modelId: string;
  /** Context the model advertises, as RULER recorded it. */
  claimedTokens: number;
  /** Longest length that still cleared RULER's quality threshold. */
  effectiveTokens: number;
  effectiveBound: Bound;
  /** True when the model's own authors produced the numbers. */
  selfReported: boolean;
  matchedAs: string;
  retrievedAt: string;
  /** Per-length accuracy, for the ratings rows. */
  byLength: { tokens: number; accuracy: number }[];
}

/** "128K" -> 131072, ">128K" -> at-least 131072, "<4K" -> below 4096. */
export function parseLength(raw: string): { tokens: number; bound: Bound } | undefined {
  const m = /^([<>]?)\s*(\d+(?:\.\d+)?)\s*([kKmM])?$/.exec(raw.trim());
  if (!m) return undefined;
  const mult = m[3]?.toLowerCase() === 'm' ? 1024 * 1024 : m[3] ? 1024 : 1;
  const tokens = Math.round(Number(m[2]) * mult);
  const bound: Bound = m[1] === '>' ? 'at-least' : m[1] === '<' ? 'below' : 'exact';
  return { tokens, bound };
}

/** The accuracy columns, in the order the table presents them. */
const COLUMN_TOKENS = [4096, 8192, 16384, 32768, 65536, 131072];

export interface RulerReport {
  findings: ContextFinding[];
  ratings: Rating[];
  unmatched: string[];
}

export async function fetchRuler(): Promise<RulerReport> {
  const res = await fetch(README, { headers: { 'User-Agent': 'model-tracker/0.1' } });
  if (!res.ok) throw new Error(`RULER README: HTTP ${res.status}`);
  const text = await res.text();

  const models = await loadCurrentModels();
  const matcher = buildMatcher(models);
  const byId = new Map(models.map((m) => [m.id, m]));
  const today = new Date().toISOString();

  const findings: ContextFinding[] = [];
  const ratings: Rating[] = [];
  const unmatched: string[] = [];

  for (const line of text.split('\n')) {
    if (!line.includes('|')) continue;
    // Rows name the model as a markdown link, then an optional parenthesised
    // size, then claimed and effective lengths.
    const m = /^\s*\[([^\]]+)\]\([^)]*\)\s*(?:\([^)]*\))?\s*\|([^|]*)\|([^|]*)\|(.*)$/.exec(line);
    if (!m) continue;

    const rawName = m[1]!.trim();
    const selfReported = rawName.endsWith('*');
    const name = rawName.replace(/\*+$/, '');

    const claimed = parseLength(m[2]!);
    const effective = parseLength(m[3]!);
    if (!claimed || !effective) continue;

    const id = matcher.match(name);
    if (!id) {
      if (!unmatched.includes(name)) unmatched.push(name);
      continue;
    }
    if (findings.some((f) => f.modelId === id)) continue; // first row wins

    // Accuracy cells, stripping the <ins> markers that denote "above threshold".
    const cells = m[4]!.split('|').map((c) => c.replace(/<\/?ins>/g, '').trim());
    const byLength: { tokens: number; accuracy: number }[] = [];
    COLUMN_TOKENS.forEach((tokens, i) => {
      const v = Number(cells[i]);
      if (Number.isFinite(v)) byLength.push({ tokens, accuracy: v });
    });

    findings.push({
      modelId: id,
      claimedTokens: claimed.tokens,
      effectiveTokens: effective.tokens,
      effectiveBound: effective.bound,
      selfReported,
      matchedAs: rawName,
      retrievedAt: today,
      byLength,
    });

    // One rating per tested length, so the long-context dimension is populated
    // with real numbers rather than only a derived ceiling.
    const model = byId.get(id);
    for (const { tokens, accuracy } of byLength) {
      ratings.push({
        modelId: id,
        sourceId: 'ruler',
        dimension: 'long-context',
        benchmark: `RULER at ${tokens >= 1024 ? `${Math.round(tokens / 1024)}k` : tokens}`,
        rawScore: accuracy,
        scale: { kind: 'percentage', min: 0, max: 100 },
        // RULER evaluates the released weights at full precision.
        precision: model ? 'bf16' : 'unknown',
        retrievedAt: today,
        sourceUrl: SOURCE_URL,
        selfReported,
        matchedAs: rawName,
        ...(selfReported
          ? { note: "Reported by the model's own authors, not measured by the RULER team." }
          : {}),
      });
    }
  }

  return { findings, ratings, unmatched };
}

/**
 * Write the effective-context file.
 *
 * Kept separate from ratings.json because this is consumed as a *capability*
 * by the fit engine and the task matcher, not as a score to be ranked.
 */
export async function writeContextFile(
  findings: ContextFinding[],
  models: Awaited<ReturnType<typeof loadCurrentModels>>,
  out = 'data/context.json',
): Promise<void> {
  const entries = findings.map((f) => {
    const model = models.find((m) => m.id === f.modelId);
    const native = model?.arch.maxContext ?? 0;
    // RULER records the context a model advertises, which for Qwen3 means the
    // YaRN-extended 128k rather than the 40960 in its config. Saying so beats
    // silently reporting an effective length above our own stated maximum.
    const needsRopeScaling = native > 0 && f.effectiveTokens > native;
    return {
      modelId: f.modelId,
      claimedTokens: f.claimedTokens,
      effectiveTokens: f.effectiveTokens,
      effectiveBound: f.effectiveBound,
      nativeMaxContext: native,
      needsRopeScaling,
      selfReported: f.selfReported,
      matchedAs: f.matchedAs,
      sourceId: 'ruler',
      sourceUrl: SOURCE_URL,
      retrievedAt: f.retrievedAt,
      ...(needsRopeScaling
        ? {
            note:
              `RULER tested up to ${Math.round(f.claimedTokens / 1024)}k, above this build's native ` +
              `${Math.round(native / 1024)}k, so reaching it requires rope scaling (YaRN) to be enabled.`,
          }
        : {}),
    };
  });

  await writeFile(
    out,
    `${JSON.stringify(
      {
        $comment: [
          'GENERATED by `npm run refresh:ratings` — do not hand-edit.',
          'Effective context length from RULER, which defines it as the longest tested',
          "length still clearing a fixed quality threshold (Llama-2-7B's accuracy at 4K).",
          '',
          'effectiveBound: "exact" | "at-least" (RULER wrote >128K) | "below" (wrote <4K).',
          'selfReported: the numbers came from the model authors, not the RULER team —',
          '  true for Qwen3, Qwen2.5-1M and EXAONE per the README footnotes.',
          "needsRopeScaling: the claimed length exceeds this build's native",
          '  max_position_embeddings, so it is only reachable with YaRN enabled.',
        ],
        generatedAt: new Date().toISOString(),
        context: entries,
      },
      null,
      2,
    )}\n`,
  );
}
