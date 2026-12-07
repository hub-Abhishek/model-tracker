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

async function get(url: string, opts: FetchOpts = {}): Promise<Response> {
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

export async function fetchModelInfo(repo: string, opts: FetchOpts = {}): Promise<HfModelInfo> {
  const res = await get(`${API}/models/${repo}`, opts);
  if (!res.ok) throw new Error(`HF ${res.status} for ${repo}`);
  return (await res.json()) as HfModelInfo;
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
  const DERIVATIVE = /abliterat|uncensor|heretic|brilliance|neo-max|turbo|merge|lora|distill-|horror|erotic/i;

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
