import { writeFile } from 'node:fs/promises';
import { buildMatcher } from './match.js';
import type { Rating, RatingSource } from '../core/types.js';
import { loadCurrentModels } from './current.js';
import { fetchRuler, writeContextFile } from './ruler.js';
import sourcesJson from '../../data/sources.json' with { type: 'json' };

/**
 * Ratings refresh.
 *
 * Only sources with `access: "api"` or `"file"` are fetched here. The rest
 * (LiveBench, LMArena, BFCL, Artificial Analysis) publish on pages with no
 * data endpoint and need an agent pass — see `.claude/commands/refresh-ratings.md`.
 *
 * Every row written carries a sourceUrl and a retrievedAt. A rating without
 * provenance is not a rating.
 */

const UA = 'model-tracker/0.1 (open local-LLM database)';

export interface RatingsReport {
  written: number;
  sources: { id: string; count: number; matched: number }[];
  unmatched: { sourceId: string; name: string }[];
  failed: { id: string; reason: string }[];
  /** Effective-context findings, which also land in data/context.json. */
  context: { modelId: string; claimed: number; effective: number; selfReported: boolean }[];
}

async function getText(url: string): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 25_000);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

// ---------------------------------------------------------------------------
// EvalPlus: HumanEval+ / MBPP+
// ---------------------------------------------------------------------------

interface EvalPlusEntry {
  'pass@1'?: { humaneval?: number; 'humaneval+'?: number; mbpp?: number; 'mbpp+'?: number };
  link?: string;
  size?: number;
}

async function fetchEvalPlus(
  src: RatingSource,
  match: (n: string) => string | undefined,
  unmatched: { sourceId: string; name: string }[],
): Promise<Rating[]> {
  const raw = JSON.parse(await getText(src.dataUrl!)) as Record<string, EvalPlusEntry>;
  const today = new Date().toISOString();
  const out: Rating[] = [];

  for (const [name, entry] of Object.entries(raw)) {
    const id = match(name);
    if (!id) {
      unmatched.push({ sourceId: src.id, name });
      continue;
    }
    // The "+" variants only: they add test cases that catch lucky passes, so
    // the plain figures are strictly less informative.
    for (const [bench, key] of [
      ['HumanEval+', 'humaneval+'],
      ['MBPP+', 'mbpp+'],
    ] as const) {
      const score = entry['pass@1']?.[key];
      if (typeof score !== 'number') continue;
      out.push({
        modelId: id,
        sourceId: src.id,
        dimension: 'coding',
        benchmark: bench,
        rawScore: score,
        scale: { kind: 'pass-rate', min: 0, max: 100 },
        precision: 'unknown',
        retrievedAt: today,
        sourceUrl: src.url,
        selfReported: false,
        matchedAs: name,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Aider Polyglot: code editing
// ---------------------------------------------------------------------------

async function fetchAider(
  src: RatingSource,
  match: (n: string) => string | undefined,
  unmatched: { sourceId: string; name: string }[],
): Promise<Rating[]> {
  const text = await getText(src.dataUrl!);
  const today = new Date().toISOString();
  const out: Rating[] = [];

  // Minimal YAML read: the file is a flat list of `- key: value` records, so
  // a dependency-free split on the record separator is enough and avoids
  // pulling a parser in for one file.
  interface Run { name: string; id: string; pass2: number; wellFormed: number; date?: string }
  const runs: Run[] = [];

  for (const block of text.split(/\n(?=- )/)) {
    const field = (k: string): string | undefined =>
      new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm').exec(block)?.[1]?.trim();

    const name = field('model');
    const pass2 = Number(field('pass_rate_2'));
    const wellFormed = Number(field('percent_cases_well_formed'));
    const date = field('date');
    if (!name || !Number.isFinite(pass2)) continue;

    const id = match(name);
    if (!id) {
      if (!unmatched.some((u) => u.sourceId === src.id && u.name === name)) {
        unmatched.push({ sourceId: src.id, name });
      }
      continue;
    }
    runs.push({ name, id, pass2, wellFormed, ...(date ? { date } : {}) });
  }

  // A model appears several times with different harness settings, and the
  // file is NOT ordered by date — taking the first record gave
  // Qwen2.5-Coder-32B a pass@2 of 8 instead of its real score. Keep the
  // latest-dated run per model, breaking ties on the better score.
  const best = new Map<string, Run>();
  for (const r of runs) {
    const cur = best.get(r.id);
    if (!cur) { best.set(r.id, r); continue; }
    const newer = (r.date ?? '') > (cur.date ?? '');
    const sameDate = (r.date ?? '') === (cur.date ?? '');
    if (newer || (sameDate && r.pass2 > cur.pass2)) best.set(r.id, r);
  }

  for (const { name, id, pass2, wellFormed, date } of best.values()) {
    out.push({
      modelId: id, sourceId: src.id, dimension: 'coding',
      benchmark: 'Aider Polyglot pass@2',
      rawScore: pass2,
      scale: { kind: 'pass-rate', min: 0, max: 100 },
      precision: 'unknown',
      ...(date ? { measuredAt: date } : {}),
      retrievedAt: today, sourceUrl: src.url, selfReported: false, matchedAs: name,
    });

    if (Number.isFinite(wellFormed)) {
      out.push({
        modelId: id, sourceId: src.id, dimension: 'instruction-following',
        benchmark: 'Aider edit-format compliance',
        rawScore: wellFormed,
        scale: { kind: 'percentage', min: 0, max: 100 },
        precision: 'unknown',
        ...(date ? { measuredAt: date } : {}),
        retrievedAt: today, sourceUrl: src.url, selfReported: false, matchedAs: name,
        note: 'Share of tasks where the model produced a well-formed edit. Small models fail this far more often than they fail the reasoning.',
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------

export async function refreshRatings(out = 'data/ratings.json'): Promise<RatingsReport> {
  const sources = sourcesJson.sources as unknown as RatingSource[];
  const models = await loadCurrentModels();
  const matcher = buildMatcher(models);
  const match = (n: string) => matcher.match(n);

  const report: RatingsReport = { written: 0, sources: [], unmatched: [], failed: [], context: [] };
  const all: Rating[] = [];

  const adapters: Record<string, typeof fetchEvalPlus> = {
    evalplus: fetchEvalPlus,
    'aider-polyglot': fetchAider,
  };

  for (const src of sources) {
    const adapter = adapters[src.id];
    if (!adapter || !src.dataUrl) continue;
    try {
      const ratings = await adapter(src, match, report.unmatched);
      all.push(...ratings);
      report.sources.push({
        id: src.id,
        count: ratings.length,
        matched: new Set(ratings.map((r) => r.modelId)).size,
      });
    } catch (err) {
      report.failed.push({ id: src.id, reason: err instanceof Error ? err.message : String(err) });
    }
  }

  // RULER is a file source too, but it produces a capability file as well as
  // rating rows, so it does not fit the common adapter shape.
  try {
    const ruler = await fetchRuler();
    all.push(...ruler.ratings);
    await writeContextFile(ruler.findings, models);
    report.sources.push({
      id: 'ruler',
      count: ruler.ratings.length,
      matched: new Set(ruler.ratings.map((r) => r.modelId)).size,
    });
    for (const n of ruler.unmatched) report.unmatched.push({ sourceId: 'ruler', name: n });
    report.context = ruler.findings.map((f) => ({
      modelId: f.modelId,
      claimed: f.claimedTokens,
      effective: f.effectiveTokens,
      selfReported: f.selfReported,
    }));
  } catch (err) {
    report.failed.push({ id: 'ruler', reason: err instanceof Error ? err.message : String(err) });
  }

  // Preserve rows from agent-maintained sources, which this script does not
  // fetch and must never delete.
  const machineSourceIds = new Set(report.sources.map((s) => s.id));
  const existing = JSON.parse(
    await import('node:fs/promises').then((fs) => fs.readFile(out, 'utf8')).catch(() => '{"ratings":[]}'),
  ) as { ratings?: Rating[] };
  const manual = (existing.ratings ?? []).filter((r) => !machineSourceIds.has(r.sourceId));
  all.push(...manual);

  report.written = all.length;
  await writeFile(
    out,
    `${JSON.stringify(
      {
        $comment: [
          'Third-party model ratings.',
          'Rows from machine-readable sources are regenerated by `npm run refresh:ratings`.',
          'Rows from agent-maintained sources (access: scrape/manual in data/sources.json)',
          'are preserved across refreshes and added by `/refresh-ratings`.',
          'Every row must carry sourceUrl and retrievedAt.',
        ],
        generatedAt: new Date().toISOString(),
        ratings: all,
      },
      null,
      2,
    )}\n`,
  );
  return report;
}
