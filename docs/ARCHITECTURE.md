# Architecture

How a number gets from a vendor's specification sheet to a pixel, and which
rules keep it honest on the way.

If you read one thing here, read **[The three invariants](#the-three-invariants)**.
Everything else is in service of those.

**Counts** (models, devices, pages, tests) live in one place only —
`docs/ROADMAP.md` § Where things stand — and `npm run verify` checks that
table against the data. They are deliberately absent from prose here so there
is nothing to drift.

---

## The premise

> **Compute, don't collect. Automate, don't curate.**

Almost everything this project needs is derivable from primary sources, so a
script derives it. Memory footprints are arithmetic over a model's own
`config.json`. Generation speed follows from a device's memory bandwidth. Only
three kinds of thing genuinely require a person: which models are worth
tracking, what a licence means in practice, and reading a leaderboard that
publishes no data.

That split is the architecture. Everything below is a consequence of it.

---

## Data flow

```mermaid
flowchart TD
  subgraph external["Primary sources"]
    HF["HuggingFace API<br/>+ config.json"]
    BENCH["EvalPlus · Aider<br/>RULER"]
    SPEC["Vendor spec sheets<br/>(read by a human)"]
  end

  subgraph curated["Hand-edited data — judgement"]
    REG["registry.json<br/>what to track, aliases, licences"]
    DEV["devices.json"]
    ENG["engines.json<br/>the only tuned constants"]
    SRC["sources.json · benchmarks.json · profiles.json"]
  end

  subgraph ingest["src/ingest — the only layer with I/O"]
    ARCH["arch.ts<br/>config → ModelArch"]
    MATCH["match.ts<br/>strict name matching"]
    VERIFY["verify.ts<br/>the gate"]
  end

  subgraph generated["Generated data — never hand-edited"]
    MODELS["models.json"]
    RATINGS["ratings.json"]
    CTX["context.json"]
  end

  subgraph core["src/core — pure, no I/O, fully tested"]
    MEM["memory.ts"]
    SPEED["speed.ts"]
    FIT["fit.ts"]
    RAT["ratings.ts"]
    PROF["profiles.ts"]
  end

  subgraph out["site/ — static pages"]
    APP["index.html + bundle.js<br/>the fit engine"]
    PAGES["models/ · learn/ · map"]
  end

  HF --> ARCH
  BENCH --> MATCH
  SPEC -.read by hand.-> DEV
  REG --> ARCH
  REG --> MATCH
  ARCH --> MODELS
  MATCH --> RATINGS
  MATCH --> CTX
  MODELS --> VERIFY
  RATINGS --> VERIFY
  CTX --> VERIFY
  VERIFY -->|blocks a bad refresh| core
  DEV --> core
  ENG --> core
  SRC --> core
  MEM --> FIT
  SPEED --> FIT
  FIT --> PROF
  RAT --> PROF
  core -->|esbuild bundles| APP
  core -->|generators read at build time| PAGES
```

Two things to notice:

- **`src/core` is downstream of all data and upstream of all output.** It never
  fetches, never reads a file at runtime, and never sees a process. The site
  and the test suite import the same functions, so they cannot disagree about a
  number.
- **`verify` sits between the pipeline and everything else.** A refresh that
  produces impossible data fails there rather than reaching the site.

---

## The three layers

| Layer | May depend on | Enforced by |
|---|---|---|
| `src/core` | nothing but itself and `data/*.json` | `src/__tests__/architecture.test.ts` |
| `src/ingest` | `src/core` | — |
| `src/eval` | `src/core` | — (design only; see `docs/EVAL-HARNESS.md`) |
| `src/web`, `scripts` | `src/core` | the same test |

Dependencies point inward only. The rules are **tested, not just written
down**, because this project already had a violation nobody noticed: the core
test suite imported an ingest module, which imports `node:fs`, and every test
still passed. `architecture.test.ts` now asserts that `src/core` contains no
`node:` import, no `fetch`, no `process.env`, and no import from an outer
layer — and that `src/web` does not reimplement any of the maths.

### Why `src/core` is kept pure

Three payoffs, all load-bearing:

1. **It bundles into a browser.** `esbuild` turns it into `site/bundle.js`, so
   the page recomputes a fit live as you drag the context slider. A single
   `node:` import would break that.
2. **It is testable without a network.** The whole suite runs in well under a
   second, which is why the maths gets changed with confidence.
3. **Same inputs, same answer.** Everything arrives as an argument, so a figure
   on the site can always be reproduced.

---

## The three invariants

### 1. Never invent a number

Not a benchmark score, not a parameter count, not a tokens-per-second figure.
If a value cannot be read from a primary source or computed from values that
were, the field stays empty and the gap is reported.

An empty cell is a visible, fixable problem. A plausible wrong number is
invisible and propagates into every page. This has happened repeatedly, and
every time it looked fine:

| What went wrong | How it was caught |
|---|---|
| Hand-entered Qwen3 context said 32768; the real value is 40960 | the pipeline diffed against the live config |
| Alias `mistral:7b` matched EvalPlus's `Mistral-7B` — the **base** model — attaching its HumanEval+ of 23.8 to the v0.3 instruct tune | reading the per-row `matchedAs` field |
| Aider's file is not date-ordered, so taking the first row gave Qwen2.5-Coder-32B a pass@2 of 8 instead of 16.4 | the number looked absurd |
| A bare `sliding_window` read as "all layers windowed" would have understated Gemma 2's KV cache by a third | adding the model and checking the layout |

The UI consequence: a model with no data shows a **designed empty state**, never
a blank or a zero. "Nobody measured this" and "this scored badly" must never
look the same.

### 2. One source of truth for the maths

`src/web/app.ts` imports `src/core` and is bundled into `site/bundle.js`. It
does not reimplement a footprint calculation in JavaScript, and
`src/__tests__/architecture.test.ts` checks that it has not started to.
`site/` is the deploy root and contains no TypeScript.

### 3. Provenance, or it is not data

Every rating carries `sourceUrl`, `retrievedAt`, and `matchedAs` — the source's
own spelling of the model name, which exists so a human can audit the match.
`verify` rejects a row without provenance. Vendor-reported scores are kept,
flagged `selfReported`, and excluded from independent medians.

---

## Generated versus hand-edited

The boundary is strict, and it is the thing newcomers get wrong.

| Hand-edited — judgement | Generated — edits are reverted |
|---|---|
| `registry.json` — what to track, canonical ids, aliases, what a licence means | `models.json` |
| `devices.json` — specifications read by a person | `ratings.json` |
| `engines.json` — the only empirically tuned constants in the project | `context.json` |
| `sources.json`, `benchmarks.json`, `profiles.json` | everything under `site/` |

`models.seed.json` is a third category: a hand-entered fixture the tests pin
against, deliberately allowed to drift from reality.

Tuned constants live in `data/engines.json` rather than in code, so
recalibrating the speed model is a data change rather than a release.

---

## Where the non-obvious reasoning lives

Four places where a simpler-looking approach is wrong. Each carries a comment
explaining why; please keep them.

| File | The subtlety |
|---|---|
| `core/memory.ts` | The KV cache is what makes "does it fit?" depend on context length. Sliding-window layers cap their own contribution at the window, which is why Gemma 3 27B needs 2.9 GB at 32k and not 15.5 GB. |
| `core/quants.ts` | Q4_K_M is **4.83** bits per weight, not 4.0. Using the nominal figure is a 20% error that wrongly promises an 8 GB card room. |
| `core/speed.ts` | Decode is bandwidth-bound and uses **active** parameters; memory uses **total**. That asymmetry is the whole story of MoE. Partial offload combines bandwidth **harmonically**, which reproduces the observed cliff — an arithmetic average would predict a gentle slope. |
| `core/speed.ts` (validity) | Decode is bandwidth-bound only from a few billion parameters up. Below that the per-token floor dominates and is not modelled, so estimates past `validatedCeilingTps` are flagged rather than capped — capping would mean inventing a floor nobody has measured. |
| `ingest/arch.ts` | Hybrid architectures are refused, not guessed. Granite 4.0-H is `{mamba: 28, attention: 4}`; counting "not sliding" as "full attention" overstated its KV cache eightfold. |
| `core/ratings.ts` | A relative placing needs a real sample. Min-max over two models awards exactly 0 and 100, which once gave Llama 3.1 8B a coding score of zero for being the lower of two. |

---

## Extension points

| To add | Edit | Then |
|---|---|---|
| A model | `data/registry.json` | `npm run refresh:models` — the pipeline derives everything else |
| A device | `data/devices.json` | `npm run verify`; see `.claude/commands/add-device.md` |
| A rating source | `data/sources.json`, plus an adapter in `src/ingest/ratings.ts` if it is machine-readable | `npm run refresh:ratings` |
| A benchmark description | `data/benchmarks.json` | `npm run build:learn` — the glossary page regenerates |
| A task profile | `data/profiles.json` | `npm run build` |
| An article | `content/learn/*.md` with frontmatter, including `stage:` | `npm run build` — the sidebar on every Guide page lists it. An article with no known stage is refused |
| The navigation | `scripts/shell.ts`, `site/shell.css`, `src/web/nav.ts` | `npm run build` — it also rewrites the sidebar inside `site/index.html` |
| An architecture picture | a file in `scripts/visuals/` and its line in `scripts/visuals/index.ts` | `npm run build` |
| A command or code sample | `src/web/commands.ts` | `npm run build` — it changes on every model page |
| A Guide section | `scripts/guide.ts` | `npm run build` |
| A page type | a generator in `scripts/`, using `scripts/shell.ts` | add it to the `build` script |

---

## What catches a mistake

Four nets, in the order they fire:

1. **`npm run typecheck`** — the data files parse into the declared types.
2. **`npm test`** — the compute core, including decode estimates pinned
   against reported real-world tokens/s bands, and the layering rules.
3. **`npm run verify`** — structure, internal consistency
   (`activeParams <= params`, attention layers summing to the layer count,
   ratings carrying provenance), plausibility, and a sweep of the whole
   model × device × context matrix for impossible output.
4. **`npm run check:links`** — every internal link, plus the canonical URL in
   the hand-written `index.html` matching `scripts/site-config.ts`. Catches
   the failure a generated multi-page site is most prone to: a relative path
   right from one directory depth and wrong from another.

CI runs all four before deploying, and the refresh workflow runs them before
opening its pull request.

**What none of them catch: layout.** No automated check here renders a page.
Visual review is a human job, and `docs/ROADMAP.md` tracks it as one.

---

## Deliberate omissions

Recorded so they are not mistaken for oversights. Full list with reasoning in
`docs/LIMITATIONS.md`.

- **No database.** The dataset is a few hundred KB changing once a day, and
  keeping it in git makes it fixable by pull request.
- **No framework.** The site is static HTML with one bundled script. Only the
  fit engine needs JavaScript at all.
- **No fuzzy name matching.** Tried and reverted: it attached
  `DeepSeek-R1-Distill-Qwen-32B` scores to `Qwen3-32B`.
- **No single quality score per model.** Ratings are too sparse and too
  incomparable; per-dimension published scores with sources are shown instead.
- **No multi-GPU, and no sustained-versus-burst speed.** Two 3090s are not a
  48 GB device, and a laptop GPU throttles.

---

## Related documents

| | |
|---|---|
| `CLAUDE.md` | the contract for the agent that maintains this |
| `docs/ROADMAP.md` | decisions and their reasons, what is next, what was rejected |
| `docs/LIMITATIONS.md` | every place the numbers are knowingly wrong |
| `docs/SITE-REDESIGN.md` | the agreed new layout, and which parts are built |
| `docs/HOSTING.md` | deployment, the automation split, keeping it private |
| `docs/EVAL-HARNESS.md` | the proposed quantised-quality harness, and its risks |
| `CONTRIBUTING.md` | which files you may edit, and the one rule |
