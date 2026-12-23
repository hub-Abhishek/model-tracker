import { readdir, readFile } from 'node:fs/promises';
import { DEVICES, ENGINES, MODELS } from '../core/data.js';
import { QUANTS, getQuant } from '../core/quants.js';
import { computeFit } from '../core/fit.js';
import { weightBytes } from '../core/memory.js';
import type { Rating, RatingSource, TrackedModel } from '../core/types.js';

/**
 * Data verification. Runs offline against the committed files.
 *
 * This is the gate that stands between a bad refresh and a wrong website. It
 * checks structure, internal consistency, and plausibility — the last being
 * the one that catches a parser that silently started reading the wrong field.
 */

type Fail = { severity: 'error' | 'warn'; where: string; message: string };

export async function verify(): Promise<number> {
  const fails: Fail[] = [];
  const err = (where: string, message: string) => fails.push({ severity: 'error', where, message });
  const warn = (where: string, message: string) => fails.push({ severity: 'warn', where, message });

  // --- models --------------------------------------------------------------
  const ids = new Set<string>();
  for (const m of MODELS as TrackedModel[]) {
    const at = `model:${m.id}`;
    if (ids.has(m.id)) err(at, 'duplicate id');
    ids.add(m.id);

    const a = m.arch;
    if (a.activeParams > a.params) err(at, `activeParams ${a.activeParams} exceeds params ${a.params}`);
    if (a.kvHeads > a.attnHeads) err(at, `kvHeads ${a.kvHeads} exceeds attnHeads ${a.attnHeads}`);
    if (a.attnHeads % a.kvHeads !== 0) warn(at, `attnHeads ${a.attnHeads} is not a multiple of kvHeads ${a.kvHeads}`);
    for (const f of ['params', 'layers', 'hiddenSize', 'vocabSize', 'maxContext', 'headDim'] as const) {
      if (!Number.isFinite(a[f]) || a[f] <= 0) err(at, `${f} is not a positive number: ${a[f]}`);
    }
    if (a.attention) {
      const { fullLayers, swaLayers, window } = a.attention;
      if (fullLayers + swaLayers !== a.layers) {
        err(at, `attention layers ${fullLayers}+${swaLayers} does not equal layers ${a.layers}`);
      }
      if (swaLayers > 0 && window <= 0) err(at, 'sliding layers declared with no window size');
    }
    if (m.isMoe !== a.activeParams < a.params) {
      warn(at, `isMoe=${m.isMoe} disagrees with activeParams<params`);
    }

    // Plausibility: a 7B model's Q4 weights must land near 4GB. A parser that
    // started reading the wrong field usually shows up here first.
    const q4 = weightBytes(a, getQuant('q4_k_m')) / 1024 ** 3;
    const expected = (a.params * 4.83) / 8 / 1024 ** 3;
    if (Math.abs(q4 - expected) > 0.01) err(at, 'weightBytes disagrees with params x bpw');
    if (a.params > 2e9 && a.maxContext < 2048) warn(at, `suspiciously small maxContext ${a.maxContext}`);

    for (const q of m.availableQuants) {
      if (!QUANTS.some((x) => x.id === q)) err(at, `unknown quant id in availableQuants: ${q}`);
    }
    // Not a fit-engine problem: bestQuantFor works from the global quant table
    // filtered by what the engine can load, and never consults this list. It
    // is informational — shown on the model page — so an empty one means the
    // GGUF discovery found nothing, not that anything is broken.
    if (!m.availableQuants.length) {
      warn(at, 'no published quantisations found; the model page will show none');
    }
  }

  // --- devices -------------------------------------------------------------
  const devIds = new Set<string>();
  for (const d of DEVICES) {
    const at = `device:${d.id}`;
    if (devIds.has(d.id)) err(at, 'duplicate id');
    devIds.add(d.id);
    if (d.memoryUsableFraction <= 0 || d.memoryUsableFraction > 1) err(at, 'memoryUsableFraction out of range');
    if (d.bandwidthGBs <= 0) err(at, 'bandwidth must be positive');
    if (d.kind === 'discrete' && !d.systemRam) warn(at, 'discrete GPU with no systemRam; offload cannot be modelled');
    if (d.kind === 'unified' && d.memoryUsableFraction > 0.85) warn(at, 'unified memory fraction looks optimistic');
  }

  // --- ratings -------------------------------------------------------------
  const sources = JSON.parse(await readFile('data/sources.json', 'utf8')) as { sources: RatingSource[] };
  const srcIds = new Set(sources.sources.map((s) => s.id));
  const ratings = await readFile('data/ratings.json', 'utf8')
    .then((t) => (JSON.parse(t) as { ratings?: Rating[] }).ratings ?? [])
    .catch(() => [] as Rating[]);

  for (const r of ratings) {
    const at = `rating:${r.modelId}/${r.sourceId}/${r.benchmark}`;
    if (!ids.has(r.modelId)) err(at, `references unknown model ${r.modelId}`);
    if (!srcIds.has(r.sourceId)) err(at, `references unknown source ${r.sourceId}`);
    if (!r.sourceUrl) err(at, 'missing sourceUrl: a rating without provenance is not a rating');
    if (!r.retrievedAt) err(at, 'missing retrievedAt');
    if (!Number.isFinite(r.rawScore)) err(at, `rawScore is not a number: ${r.rawScore}`);
    if (r.rawScore < r.scale.min || r.rawScore > r.scale.max) {
      err(at, `rawScore ${r.rawScore} outside its declared scale ${r.scale.min}-${r.scale.max}`);
    }
  }

  // --- effective context ---------------------------------------------------
  const ctxFile = await readFile('data/context.json', 'utf8')
    .then((t) => (JSON.parse(t) as { context?: Record<string, unknown>[] }).context ?? [])
    .catch(() => [] as Record<string, unknown>[]);

  for (const c of ctxFile as unknown as {
    modelId: string; claimedTokens: number; effectiveTokens: number;
    nativeMaxContext: number; needsRopeScaling: boolean; sourceUrl?: string; retrievedAt?: string;
  }[]) {
    const at = `context:${c.modelId}`;
    if (!ids.has(c.modelId)) err(at, `references unknown model ${c.modelId}`);
    if (!c.sourceUrl || !c.retrievedAt) err(at, 'missing provenance');
    if (!(c.effectiveTokens > 0)) err(at, `effectiveTokens is not positive: ${c.effectiveTokens}`);
    if (c.effectiveTokens > c.claimedTokens) {
      err(at, `effective ${c.effectiveTokens} exceeds claimed ${c.claimedTokens}`);
    }
    // Not an error: a source may test a rope-scaled build. But it must be
    // flagged, or we would silently promise more context than the config allows.
    if (c.effectiveTokens > c.nativeMaxContext && !c.needsRopeScaling) {
      err(at, 'effective context exceeds native max without needsRopeScaling set');
    }
  }

  // --- the fit matrix ------------------------------------------------------
  // The end-to-end check: every model on every device must produce finite
  // numbers. This is what actually protects the site.
  let cells = 0;
  for (const m of MODELS) {
    for (const d of DEVICES) {
      const engine = ENGINES.find((e) =>
        d.vendor === 'apple' ? e.id === 'llama-cpp-metal' : d.kind === 'cpu' ? e.id === 'llama-cpp-cpu' : e.id === 'llama-cpp-cuda',
      )!;
      for (const ctx of [2048, 32768, Math.min(131072, m.arch.maxContext)]) {
        const f = computeFit({ arch: m.arch, quant: getQuant('q4_k_m'), device: d, engine, context: ctx });
        cells++;
        if (!Number.isFinite(f.memory.total) || !Number.isFinite(f.speed.decodeTps)) {
          err(`fit:${m.id}/${d.id}@${ctx}`, 'non-finite output');
        }
        if (f.speed.decodeTps < 0) err(`fit:${m.id}/${d.id}@${ctx}`, 'negative tokens/s');
      }
    }
  }

  // --- documentation ------------------------------------------------------
  // Counts are stated in exactly one place — docs/ROADMAP.md § Where things
  // stand — and checked here. Scattering them through prose produced eleven
  // stale figures across five files before this existed; the fix was to
  // remove them from prose, and the guard is so the one remaining copy cannot
  // quietly rot too.
  const roadmap = await readFile('docs/ROADMAP.md', 'utf8').catch(() => '');
  if (roadmap) {
    const stated = (label: string): number | undefined => {
      const m = new RegExp(`\\|\\s*${label}\\s*\\|\\s*(\\d+)`, 'i').exec(roadmap);
      return m?.[1] ? Number(m[1]) : undefined;
    };
    const pages = (await readdir('site', { recursive: true }) as string[])
      .filter((f) => typeof f === 'string' && f.endsWith('.html')).length;

    const expectations: [string, number, number | undefined][] = [
      ['Models tracked', MODELS.length, stated('Models tracked')],
      ['Devices', DEVICES.length, stated('Devices')],
      ['Ratings held', ratings.length, stated('Ratings held')],
      ['Pages published', pages, stated('Pages published')],
    ];
    for (const [label, actual, claimed] of expectations) {
      if (claimed === undefined) {
        warn('docs/ROADMAP.md', `no "${label}" row found in the status table`);
      } else if (claimed !== actual) {
        err('docs/ROADMAP.md', `status table says ${label} = ${claimed}, actual is ${actual}`);
      }
    }

    // The checks above read each row's leading number, which left the prose
    // after it unguarded: the Ratings row claimed "22 of 34 have none" while
    // the truth was 26 of 38, and adding four models would have made it 30 of
    // 42. The coverage gap is the most quoted figure in this file, so it gets
    // its own check.
    const coverage = /(\d+)\s+of\s+(\d+)\s+have none/i.exec(roadmap);
    if (!coverage) {
      warn('docs/ROADMAP.md', 'no "N of M have none" coverage claim found in the status table');
    } else {
      const rated = new Set(ratings.map((r) => r.modelId));
      const unrated = MODELS.filter((m) => !rated.has(m.id)).length;
      if (Number(coverage[1]) !== unrated || Number(coverage[2]) !== MODELS.length) {
        err(
          'docs/ROADMAP.md',
          `status table says ${coverage[1]} of ${coverage[2]} models have no rating, ` +
            `actual is ${unrated} of ${MODELS.length}`,
        );
      }
    }
  }

  // --- report --------------------------------------------------------------
  const errors = fails.filter((f) => f.severity === 'error');
  const warns = fails.filter((f) => f.severity === 'warn');

  console.log(
    `Verified ${MODELS.length} models, ${DEVICES.length} devices, ${ratings.length} ratings, ` +
      `${ctxFile.length} context measurements, ${cells} fit cells`,
  );
  for (const f of errors) console.log(`  ERROR  ${f.where}: ${f.message}`);
  for (const f of warns) console.log(`  warn   ${f.where}: ${f.message}`);

  if (errors.length) {
    console.log(`\n${errors.length} error(s). The data is not safe to publish.`);
    return 1;
  }
  console.log(warns.length ? `\n${warns.length} warning(s), no errors.` : '\nAll checks passed.');
  return 0;
}
