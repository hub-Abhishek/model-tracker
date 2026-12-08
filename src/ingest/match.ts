import type { TrackedModel } from '../core/types.js';

/**
 * Matching a leaderboard's model name to ours.
 *
 * This is the single most error-prone step in the pipeline, and the reason
 * competing datasets cannot be joined: the ecosystem names the same weights
 * a dozen ways. "Qwen2.5-Coder-32B-Instruct", "qwen2p5-coder-32b-instruct",
 * "fireworks_ai/accounts/fireworks/models/qwen2p5-coder-32b-instruct" and
 * "Qwen2.5 Coder 32B" are one model.
 *
 * The rule here is strict matching only — exact normalised equality against
 * the canonical id, the repo name, or a declared alias. Fuzzy matching was
 * tried and rejected: it silently attached "DeepSeek-R1-Distill-Qwen-32B"
 * scores to "Qwen3-32B". A missed match costs a blank cell and shows up in
 * the unmatched report; a wrong match corrupts the data invisibly.
 *
 * KNOWN RESIDUAL RISK, documented because it is easy to believe otherwise:
 * `normaliseName` strips "instruct", so a base model and its instruct tune
 * normalise to the SAME key. That is deliberate — sources routinely omit the
 * suffix, and without it "Qwen2.5-Coder-32B" would not match our
 * "Qwen2.5-Coder-32B-Instruct" — but it means base/instruct cannot be
 * distinguished, and omitting a version-less alias does not prevent a match
 * on that string if the display name reduces to it. Every match is therefore
 * checked by hand against the source's own page before a refresh is accepted;
 * the per-row `matchedAs` field exists for exactly that audit.
 */

/** Lowercase, strip provider prefixes, punctuation and common decorations. */
export function normaliseName(raw: string): string {
  let s = raw.toLowerCase().trim();
  s = s.replace(/\s*\(.*?\)\s*/g, ' ');              // "(prev)", "(Nov 2024)"
  s = s.split('/').pop() ?? s;                        // provider path prefixes
  s = s.replace(/\b(instruct|it|chat|hf)\b/g, '');    // interchangeable suffixes
  s = s.replace(/2p5/g, '25');                        // fireworks spells 2.5 as 2p5
  s = s.replace(/[^a-z0-9]/g, '');
  return s;
}

export interface Matcher {
  /** Returns our canonical model id, or undefined when nothing matches. */
  match(name: string): string | undefined;
}

export function buildMatcher(models: TrackedModel[]): Matcher {
  const index = new Map<string, string>();
  const add = (key: string, id: string) => {
    const k = normaliseName(key);
    if (!k) return;
    // First writer wins, so a canonical id is never displaced by an alias.
    if (!index.has(k)) index.set(k, id);
  };

  for (const m of models) {
    add(m.id, m.id);
    add(m.hfRepo, m.id);
    add(m.name, m.id);
    for (const a of m.aliases) add(a, m.id);
  }

  return {
    match(name: string) {
      return index.get(normaliseName(name));
    },
  };
}
