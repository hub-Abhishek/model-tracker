import { writeFile } from 'node:fs/promises';
import { archFromConfig } from './arch.js';
import { discoverQuantRepos, fetchConfig, fetchModelInfo, licenseFromTags, type FetchOpts } from './hf.js';
import { QUANTS } from '../core/quants.js';
import type { LicenseInfo, TrackedModel } from '../core/types.js';
import { loadCurrentModels } from './current.js';
import registryJson from '../../data/registry.json' with { type: 'json' };

/**
 * Model refresh.
 *
 * Reads the curated registry, pulls each model's architecture from
 * HuggingFace, and writes data/models.json.
 *
 * The contract: this script never invents a value and never silently drops a
 * model. When a repo cannot be read it keeps whatever is already on disk and
 * reports the model as needing attention, so a network hiccup degrades the
 * dataset's freshness rather than its correctness.
 */

interface RegistryEntry {
  id: string;
  hfRepo: string;
  family: string;
  name: string;
  aliases: string[];
  license: LicenseInfo;
  capabilities: { toolCalling: boolean; reasoning: boolean; vision: boolean };
  activeParams?: { value: number; source: string };
  /** Ungated re-upload to read config.json from when the canonical repo is gated. */
  configMirror?: string;
  /**
   * One global attention layer every N, for families whose config states a
   * sliding window but not the pattern. Cite the source in the registry.
   */
  slidingWindowPattern?: number;
}

export interface RefreshReport {
  updated: string[];
  unchanged: string[];
  /** Models that could not be refreshed, with the reason. Needs a human. */
  failed: { id: string; reason: string }[];
  /** Differences from what we had. The interesting output of a refresh. */
  changes: { id: string; field: string; was: unknown; now: unknown }[];
  warnings: { id: string; warning: string }[];
  gated: string[];
}

const QUANT_IDS = new Set(QUANTS.map((q) => q.id));

/** GGUF filenames encode the quant: ...-Q4_K_M.gguf, ...-IQ4_XS.gguf */
function quantsFromFilenames(files: string[]): string[] {
  const found = new Set<string>();
  for (const f of files) {
    const m = /[.-]((?:I?Q\d(?:_[A-Z0-9]+)*)|f16|bf16|mxfp4)\b/i.exec(f);
    if (!m?.[1]) continue;
    const id = m[1].toLowerCase();
    if (QUANT_IDS.has(id)) found.add(id);
  }
  return [...found].sort();
}

export async function refreshModels(opts: FetchOpts & { out?: string } = {}): Promise<RefreshReport> {
  const registry = registryJson.models as unknown as RegistryEntry[];
  const previous = new Map((await loadCurrentModels()).map((m) => [m.id, m]));

  const report: RefreshReport = {
    updated: [], unchanged: [], failed: [], changes: [], warnings: [], gated: [],
  };
  const out: TrackedModel[] = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const entry of registry) {
    const prev = previous.get(entry.id);
    try {
      const info = await fetchModelInfo(entry.hfRepo, opts);
      if (info.gated) report.gated.push(entry.id);

      // The API's embedded `config` is trimmed and lacks the architecture, so
      // it is not a usable fallback. Order: canonical repo, then an ungated
      // mirror of the same weights, then give up and keep what we have.
      let cfg = await fetchConfig(entry.hfRepo, opts);
      let archSource = entry.hfRepo;
      if (!cfg && entry.configMirror) {
        cfg = await fetchConfig(entry.configMirror, opts);
        if (cfg) {
          archSource = entry.configMirror;
          report.warnings.push({
            id: entry.id,
            warning: `architecture read from the ungated mirror ${entry.configMirror}; parameter count still from ${entry.hfRepo}`,
          });
        }
      }
      if (!cfg) {
        throw new Error(
          entry.configMirror
            ? 'config.json unavailable from the canonical repo and its mirror'
            : 'config.json is gated; set HF_TOKEN or add a configMirror to the registry',
        );
      }
      void archSource;

      const { arch, missing, warnings } = archFromConfig(
        cfg,
        info.safetensors?.total,
        entry.slidingWindowPattern,
      );
      for (const w of warnings) report.warnings.push({ id: entry.id, warning: w });
      if (!arch) throw new Error(`config missing required fields: ${missing.join(', ')}`);

      // A vendor-published active-param figure beats our estimate.
      if (entry.activeParams) arch.activeParams = entry.activeParams.value;

      const quantRepos = await discoverQuantRepos(entry.hfRepo.split('/')[1] ?? entry.name, opts);
      const ggufFiles: string[] = [];
      for (const repo of quantRepos.gguf.slice(0, 2)) {
        const q = await fetchModelInfo(repo, opts).catch(() => undefined);
        ggufFiles.push(...(q?.siblings ?? []).map((s) => s.rfilename));
      }
      const quants = quantsFromFilenames(ggufFiles);
      const availableQuants = quants.length ? quants : (prev?.availableQuants ?? []);
      if (!quants.length && prev) {
        report.warnings.push({
          id: entry.id,
          warning: 'no GGUF repo matched; kept the previous quant list',
        });
      }
      for (const mlx of quantRepos.mlx.length ? ['mlx-4bit', 'mlx-8bit'] : []) {
        if (!availableQuants.includes(mlx)) availableQuants.push(mlx);
      }

      const model: TrackedModel = {
        id: entry.id,
        name: entry.name,
        family: entry.family,
        hfRepo: entry.hfRepo,
        aliases: entry.aliases,
        arch,
        isMoe: arch.activeParams < arch.params,
        releasedAt: (info.createdAt ?? prev?.releasedAt ?? today).slice(0, 10),
        license: {
          ...entry.license,
          spdx: licenseFromTags(info) ?? entry.license.spdx,
        },
        availableQuants,
        scores: prev?.scores ?? [],
        capabilities: entry.capabilities,
        updatedAt: today,
      };

      // Report every architecture field that moved: a changed layer count or
      // context length silently alters every memory figure on the site.
      if (prev) {
        const fields: (keyof typeof arch)[] = [
          'params', 'activeParams', 'layers', 'hiddenSize', 'attnHeads',
          'kvHeads', 'headDim', 'vocabSize', 'maxContext',
        ];
        for (const f of fields) {
          if (prev.arch[f] !== arch[f]) {
            report.changes.push({ id: entry.id, field: `arch.${f}`, was: prev.arch[f], now: arch[f] });
          }
        }
        const pa = JSON.stringify(prev.arch.attention ?? null);
        const na = JSON.stringify(arch.attention ?? null);
        if (pa !== na) report.changes.push({ id: entry.id, field: 'arch.attention', was: pa, now: na });
        report.updated.push(entry.id);
      } else {
        report.updated.push(entry.id);
      }

      out.push(model);
    } catch (err) {
      report.failed.push({ id: entry.id, reason: err instanceof Error ? err.message : String(err) });
      if (prev) {
        // Keep the stale architecture, but still apply the curated fields:
        // those come from the registry and are correct regardless of whether
        // the fetch worked. Otherwise an alias fix would never reach a gated
        // model, which is how a bad rating match survived three refreshes.
        out.push({
          ...prev,
          name: entry.name,
          family: entry.family,
          aliases: entry.aliases,
          license: entry.license,
          capabilities: entry.capabilities,
        });
      }
    }
  }

  const path = opts.out ?? 'data/models.json';
  await writeFile(
    path,
    `${JSON.stringify(
      {
        $comment: [
          'GENERATED by `npm run refresh:models` — do not hand-edit.',
          'Architecture and parameter counts come from the HuggingFace API and each',
          "model's config.json. Curated fields (id, aliases, licence meaning,",
          'capability flags) come from data/registry.json: edit that instead.',
          `Last refreshed ${today}.`,
        ],
        generatedAt: new Date().toISOString(),
        models: out,
      },
      null,
      2,
    )}\n`,
  );

  return report;
}
