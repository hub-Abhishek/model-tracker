import { writeFile } from 'node:fs/promises';
import { archFromConfig } from './arch.js';
import { discoverQuantRepos, fetchConfig, fetchFiles, fetchModelInfo, findMlxRepo, licenseFromTags, type FetchOpts } from './hf.js';
import { QUANTS } from '../core/quants.js';
import type { Download, LicenseInfo, TrackedModel } from '../core/types.js';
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
  links?: TrackedModel['links'];
  videos?: TrackedModel['videos'];
}

const curatedExtras = (e: RegistryEntry): Pick<TrackedModel, 'links' | 'videos'> => ({
  ...(e.links ? { links: e.links } : {}),
  ...(e.videos ? { videos: e.videos } : {}),
});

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

/**
 * The quantised builds of one model in a repo's file list.
 *
 * A file counts only when its name is exactly the model's name plus a quant
 * (and a part number for a split build). Repos hold other things under similar
 * names: vision towers, small draft models, and mixed recipes such as
 * …-Q8_0-f16.gguf. One draft model was read as a 0.9GB gpt-oss 20B.
 */
export function downloadsFrom(
  modelName: string,
  repo: string,
  files: { path: string; size: number }[],
): Download[] {
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const whole = new Map<string, Download>();
  const split = new Map<string, Download>();
  for (const f of files) {
    const name = f.path.split('/').pop() ?? '';
    const m = /^(.+?)[.-]((?:I?Q\d(?:_[A-Z0-9]+)*)|f16|bf16|mxfp4)(-\d{5}-of-\d{5})?\.gguf$/i.exec(name);
    if (!m?.[1] || !m[2] || flat(m[1]) !== flat(modelName)) continue;
    const quant = m[2].toLowerCase();
    if (!QUANT_IDS.has(quant)) continue;
    const into = m[3] ? split : whole;
    const d = into.get(quant) ?? { quant, repo, bytes: 0, parts: 0 };
    d.bytes += f.size;
    d.parts += 1;
    into.set(quant, d);
  }
  // Some repos publish the same build both whole and split. One file is easier.
  return [...new Map([...split, ...whole]).values()];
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

      const modelName = entry.hfRepo.split('/')[1] ?? entry.name;
      const quantRepos = await discoverQuantRepos(modelName, opts);
      // The maker's own build first, then the most downloaded. Two repos, since
      // makers often publish only a few of the levels.
      const owner = `${entry.hfRepo.split('/')[0]}/`;
      const repos = [
        ...quantRepos.gguf.filter((r) => r.startsWith(owner)),
        ...quantRepos.gguf.filter((r) => !r.startsWith(owner)),
      ].slice(0, 2);
      const byQuant = new Map<string, Download>();
      for (const repo of repos) {
        const files = await fetchFiles(repo, opts).catch(() => []);
        for (const d of downloadsFrom(modelName, repo, files)) if (!byQuant.has(d.quant)) byQuant.set(d.quant, d);
      }
      const downloads = byQuant.size ? [...byQuant.values()].sort((a, b) => b.bytes - a.bytes) : prev?.downloads;
      const quants = [...byQuant.keys()].sort();
      const availableQuants = quants.length ? quants : (prev?.availableQuants ?? []);
      const mlxRepo = await findMlxRepo(modelName, opts);
      if (!quants.length && prev) {
        report.warnings.push({
          id: entry.id,
          warning: 'no GGUF repo matched; kept the previous quant list',
        });
      }
      for (const mlx of quantRepos.mlx.length ? ['mlx-4bit', 'mlx-8bit'] : mlxRepo ? ['mlx-4bit'] : []) {
        if (!availableQuants.includes(mlx)) availableQuants.push(mlx);
      }
      const shipped = (cfg['quantization_config'] as { quant_method?: string } | undefined)?.quant_method;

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
        ...(downloads?.length ? { downloads } : {}),
        ...(mlxRepo ? { mlxRepo } : {}),
        ...(shipped && QUANT_IDS.has(shipped) ? { nativeQuant: shipped } : {}),
        ...(info.gated ? { gated: true } : {}),
        ...curatedExtras(entry),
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
          ...curatedExtras(entry),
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
