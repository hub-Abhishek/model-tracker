---
description: Refresh third-party model ratings from all sources
allowed-tools: Bash(npm run *), Bash(npx *), Bash(curl *), Read, Edit, Write, WebSearch, WebFetch
---

Refresh the quality ratings. This has two halves, and the second is the part
only an agent can do.

## 1. Machine-readable sources

```bash
npm run refresh:ratings
```

This fetches every source in `data/sources.json` with `access: "api"` or
`"file"` (currently EvalPlus and Aider Polyglot) and rewrites their rows.
Rows from `scrape`/`manual` sources are **preserved**, never deleted.

## 2. Review the unmatched report

The run lists source names it could not match to a tracked model. Most are
models we do not track — ignore those. You are looking for one case only: a
model we **do** track, named differently by the source.

**Before adding an alias, be certain it is the same weights.** Re-read
CLAUDE.md rule 6. Specifically:

- A version-less name (`Mistral-7B`, `Qwen2.5-Coder`) is almost never safe.
- `-Base` and `-Instruct` are different models. So are `v0.2` and `v0.3`.
- A distill is not its parent: `DeepSeek-R1-Distill-Qwen-32B` is not `Qwen3-32B`.

Add safe aliases to `data/registry.json`, then re-run **both** refreshes:
aliases reach the matcher through `data/models.json`, so models alone is not
enough.

```bash
npm run refresh:models && npm run refresh:ratings
```

## 3. Agent-only sources

These publish on pages with no data endpoint. Work through them one at a time;
do not try to do all of them in one pass.

Check `data/sources.json` for the current list and each source's notes. For
each one you update:

1. Fetch the leaderboard page.
2. Extract scores **only** for models in `data/registry.json`.
3. Append rows to `data/ratings.json` with every field populated:
   `sourceUrl` pointing at the page you actually read, `retrievedAt` today,
   `measuredAt` when the source states it, `precision` (`bf16` unless the
   source says the weights were quantised), and `matchedAs` with the source's
   own spelling of the name.
4. `selfReported: true` for anything from a vendor's own card.

If a page has changed shape and you cannot read it reliably, **stop and say
so**. Do not estimate a score from a chart, and do not carry forward an old
number with a new `retrievedAt` — that fakes freshness.

## 4. Verify and report

```bash
npm run verify && npm test
```

Report: rows per source, models now covered, models still with no ratings at
all, and any dimension where sources disagree sharply (`contested()` in
`src/core/ratings.ts` finds these). Disagreement is a finding worth surfacing,
not a problem to smooth over.
