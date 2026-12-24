/**
 * HuggingFace Hub client.
 *
 * Plain fetch against the public REST API — no SDK, no Python. Two endpoints
 * carry everything we need:
 *   /api/models/{repo}          metadata, exact parameter count, file list
 *   /{repo}/raw/main/config.json  the architecture
 *
 * The raw file is gated for some repos (Gemma) while the API is not, so the
 * architecture read falls back to the API's embedded `config` and then to
 * whatever we already have on disk. Nothing is ever invented to fill a gap.
 */

const UA = 'model-tracker/0.1 (open local-LLM database; +https://github.com/)';
const API = 'https://huggingface.co/api';

export interface HfModelInfo {
  id: string;
  author?: string;
  gated?: false | 'auto' | 'manual';
  downloads?: number;
  likes?: number;
  createdAt?: string;
  lastModified?: string;
  tags?: string[];
  cardData?: { license?: string; license_name?: string; license_link?: string };
  config?: Record<string, unknown>;
  safetensors?: { total?: number; parameters?: Record<string, number> };
  siblings?: { rfilename: string }[];
}

export interface FetchOpts {
  /** HF token, for gated repos the user has accepted. Optional. */
  token?: string;
  timeoutMs?: number;
}

/**
 * Request pacing and 429 handling.
 *
 * A refresh costs roughly six requests per tracked model — metadata, config,
 * two quant searches, and metadata for the repos those find. At 34 models that
 * is around 200 requests in a few seconds, which is enough for the
 * unauthenticated API to start answering 429, and the cost grows with every
 * model added.
 *
 * So: serialise requests with a small gap, and retry a 429 with backoff,
 * honouring Retry-After when the server sends it. A token raises the limits
 * substantially, which is the real fix for a large registry.
 */
const MIN_GAP_MS = Number(process.env['HF_MIN_GAP_MS'] ?? 120);
const MAX_RETRIES = 4;

let lastRequestAt = 0;
let chain: Promise<unknown> = Promise.resolve();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run `fn` after the others, never less than MIN_GAP_MS since the last call. */
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = MIN_GAP_MS - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    return fn();
  });
  // Keep the chain alive even when a link rejects, or one failure would stall
  // every later request.
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function once(url: string, opts: FetchOpts): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  try {
    return await fetch(url, {
      signal: ctl.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function get(url: string, opts: FetchOpts = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await queued(() => once(url, opts));
    if (res.status !== 429 || attempt >= MAX_RETRIES) return res;

    const retryAfter = Number(res.headers.get('retry-after'));
    const backoff = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : 1000 * 2 ** attempt;
    await sleep(Math.min(backoff, 30_000));
  }
}

export async function fetchModelInfo(repo: string, opts: FetchOpts = {}): Promise<HfModelInfo> {
  const res = await get(`${API}/models/${repo}`, opts);
  if (!res.ok) throw new Error(`HF ${res.status} for ${repo}`);
  return (await res.json()) as HfModelInfo;
}

/** Every file in a repo with its real size. The `/api/models` listing has names only. */
export async function fetchFiles(repo: string, opts: FetchOpts = {}): Promise<{ path: string; size: number }[]> {
  const res = await get(`${API}/models/${repo}/tree/main?recursive=true`, opts);
  if (!res.ok) throw new Error(`HF ${res.status} for the files of ${repo}`);
  return (await res.json()) as { path: string; size: number }[];
}

/**
 * The 4-bit MLX conversion of a model, if there is one under its exact name.
 * mlx-community is the namespace mlx-lm's own docs use.
 */
export async function findMlxRepo(modelName: string, opts: FetchOpts = {}): Promise<string | undefined> {
  const repo = `mlx-community/${modelName}-4bit`;
  const res = await get(`${API}/models/${repo}`, opts);
  // The Hub redirects renamed repos, so check that this is what came back.
  return res.ok && ((await res.json()) as HfModelInfo).id === repo ? repo : undefined;
}

/**
 * The model's `config.json`.
 *
 * Returns undefined rather than throwing when the repo is gated: the caller
 * then keeps the architecture it already has and reports the repo as needing
 * a token, which is a far better outcome than a half-populated record.
 */
export async function fetchConfig(
  repo: string,
  opts: FetchOpts = {},
): Promise<Record<string, unknown> | undefined> {
  const res = await get(`https://huggingface.co/${repo}/raw/main/config.json`, opts);
  if (!res.ok) return undefined;
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined; // gated repos answer with an HTML login page
  }
}

/**
 * Quantised builds available for a model.
 *
 * Searches the Hub for companion repos and keeps those that look like a
 * straight conversion of this model rather than a derivative. The filter is
 * deliberately strict: an "abliterated" or "Brilliance-Power-X12-NEO-MAX"
 * repo is a different model with different behaviour, and listing it as a
 * quant of ours would be wrong.
 */
export async function discoverQuantRepos(
  modelName: string,
  opts: FetchOpts = {},
): Promise<{ gguf: string[]; mlx: string[] }> {
  const out = { gguf: [] as string[], mlx: [] as string[] };
  // The primary guard is the exact-name equality below, which already rejects
  // anything with extra words. This list is belt-and-braces for odd cases.
  //
  // `distill-` was in it and had to come out: it rejected every legitimate
  // DeepSeek-R1-Distill-*-GGUF repo, which is a family we track, leaving those
  // models with no quantisations listed at all.
  const DERIVATIVE = /abliterat|uncensor|heretic|brilliance|neo-max|turbo|merge|lora|horror|erotic/i;

  for (const [kind, suffix] of [
    ['gguf', 'GGUF'],
    ['mlx', 'MLX'],
  ] as const) {
    const url = `${API}/models?search=${encodeURIComponent(`${modelName}-${suffix}`)}&limit=20&sort=downloads&direction=-1`;
    const res = await get(url, opts);
    if (!res.ok) continue;
    const list = (await res.json()) as { id: string; downloads?: number }[];
    const base = modelName.toLowerCase().replace(/[^a-z0-9]/g, '');
    out[kind] = list
      .filter((m) => {
        const [, name = ''] = m.id.split('/');
        if (DERIVATIVE.test(name)) return false;
        const flat = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        // The repo name must be our model's name plus the quant suffix, not
        // merely contain it: "DeepSeek-R1-0528-Qwen3-8B" contains "Qwen3-8B".
        return flat === `${base}${suffix.toLowerCase()}`;
      })
      .map((m) => m.id);
  }
  return out;
}

/** SPDX-ish licence id from the repo's tags, which are more reliable than cardData. */
export function licenseFromTags(info: HfModelInfo): string | undefined {
  const tag = (info.tags ?? []).find((t) => t.startsWith('license:'));
  return tag?.slice('license:'.length) ?? info.cardData?.license;
}
