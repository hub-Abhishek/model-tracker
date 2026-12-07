---
description: Add a model to the tracked registry
argument-hint: <huggingface-repo> (e.g. Qwen/Qwen3-Next-80B-A3B)
allowed-tools: Bash(npm run *), Bash(npx *), Bash(curl *), Read, Edit, Write, WebSearch
---

Add `$ARGUMENTS` to the tracked registry.

Adding the registry entry is the entire job — the pipeline derives everything
else. Do **not** hand-enter layer counts, parameter counts or context lengths.

## 1. Check it belongs here

This project tracks models that **plausibly run on one consumer machine**.
Rough bar: under ~130B total parameters, or an MoE whose weights fit in 128GB
at 4-bit. A 400B dense model does not belong, however good it is.

Also skip: base models without an instruct tune, merges, and fine-tunes of
something already tracked unless they are widely used in their own right.

## 2. Read the real config

```bash
curl -s "https://huggingface.co/api/models/$ARGUMENTS" | python3 -I -m json.tool | head -40
curl -s "https://huggingface.co/$ARGUMENTS/raw/main/config.json" | head -60
```

Note whether the repo is **gated**. If the raw config returns HTML rather than
JSON, find an ungated re-upload of the same weights and set `configMirror`.
Confirm the mirror's layer count and hidden size match the vendor's published
figures before trusting it.

## 3. Write the registry entry

Append to `data/registry.json`:

```json
{ "id": "<family>-<size>", "hfRepo": "$ARGUMENTS", "family": "<family>",
  "name": "<Vendor's own display name>",
  "aliases": ["<exact alternative spellings only>"],
  "license": { "spdx": "...", "commercialUse": "yes|conditional|no|unclear",
               "restrictions": "<plain-language, only if conditional>" },
  "capabilities": { "toolCalling": false, "reasoning": false, "vision": false } }
```

Judgement calls, which is why this file is hand-edited:

- **`id`** — lowercase, stable, survives upstream renames. Match the existing
  scheme (`qwen3-8b`, `gpt-oss-20b`).
- **`aliases`** — how leaderboards and Ollama spell it. **One exact model
  only.** Re-read CLAUDE.md rule 6; a wrong alias silently corrupts ratings.
- **`license.commercialUse`** — read the actual licence, not the SPDX tag.
  `conditional` covers Llama's 700M-MAU clause and Gemma's use policy. Use
  `unclear` rather than guessing, and say why in `restrictions`.
- **`capabilities`** — from the model card. `reasoning` means it emits a
  thinking trace; `toolCalling` means the chat template supports tools.
- **`activeParams`** — only for an MoE, and only when the vendor publishes a
  figure. Include the citation in `source`. Our estimate is used otherwise.

## 4. Refresh and check

```bash
npm run refresh:models && npm run verify && npm test
```

Then look at it in a real fit context:

```bash
npx tsx scripts/demo.ts
```

Sanity-check the new row: does its Q4 footprint look right for its parameter
count (roughly `params x 0.6` GB)? Does it fit the machines you would expect?
An obviously wrong number here means the config was misread.

## 5. Ratings

```bash
npm run refresh:ratings
```

A new model usually has no independent scores yet. That is fine and expected —
leave the dimensions empty rather than filling them from the vendor's card
alone. If you do add vendor figures, mark them `selfReported: true`.
