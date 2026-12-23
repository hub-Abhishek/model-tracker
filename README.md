# model-tracker

An open database and **fit engine** for LLMs that run on local hardware.

> **Live:** <https://hub-abhishek.github.io/model-tracker/>
> Static pages throughout; only the fit engine itself needs JavaScript.
> Open data at [`/data/`](https://hub-abhishek.github.io/model-tracker/data/models.json).
> Current counts and what is weak: [docs/ROADMAP.md](docs/ROADMAP.md) § Where things stand.

Not another "best local LLM" listicle. The question this answers is:

> I have a 16GB M4 MacBook / an RTX 3060 / a 64GB Ryzen box.
> What is the best model I can *actually* run, at what quantisation,
> at what context length, how fast, and under what licence?

## Why this exists

Three kinds of resource exist today and each covers one axis:

| | quality | hardware fit | speed |
|---|---|---|---|
| HF leaderboards, Arena | yes | no | no |
| LocalScore, modelfit.io | no | no | yes |
| "Best local LLM 2026" blog posts | vaguely | guessed | guessed |

Nobody joins them. Worse, the listicles disagree with each other on basic
facts — a single search returns posts citing both "Qwen3.8 27B" and "Qwen 3.6
27B" for the same size class — and go stale within weeks.

## The idea that makes this tractable

Most of what you need is **computable, not collectable**.

**Memory is deterministic arithmetic.** Given a model's `config.json` you can
compute its footprint exactly:

```
total ≈ weights(params × bits/8)
      + kv_cache(2 × layers × kv_heads × head_dim × ctx × kv_bits/8)
      + logits + activation scratch
```

The KV cache term is the one casual guides omit, and it is why "Qwen3-8B fits
in 6GB" is true at 2k context and badly false at 128k. See
[src/core/memory.ts](src/core/memory.ts).

**Decode speed is largely predictable from memory bandwidth.** Generating a
token means streaming every *active* weight plus the whole KV cache through
the ALUs once; the arithmetic is trivial by comparison. So:

```
tok/s ≈ (bandwidth / bytes_read_per_token) × efficiency
```

This is why the project can launch with **full device × model coverage and
zero benchmark submissions** — the usual cold-start killer for sites like
this. Real measurements then calibrate one `efficiency` term per engine
rather than filling an empty table cell by cell. See
[src/core/speed.ts](src/core/speed.ts).

Two consequences fall straight out of the same maths:

- **MoE models use total params for memory but active params for speed.** A
  30B-A3B model needs the memory of a 30B and decodes like a 3B.
- **Partial offload falls off a cliff, not a slope.** Times add, so effective
  bandwidth is the *harmonic* combination. With 90% of a model still on a
  4090, you get under 16% of peak bandwidth — which matches the widely
  reported experience that one layer too many makes a model unusable.

## Maintained by an agent

The data goes stale in weeks, so the maintenance loop *is* the product. It is
split by cost and by what each half is good at:

| | Nightly, free, deterministic | Weekly, paid, judgement |
|---|---|---|
| **Runs** | `refresh-data.yml` | `agent-review.yml`, or `/refresh-ratings` locally |
| **Does** | fetch architectures and machine-readable scores, recompute, verify, open a PR | read leaderboards with no API, pick new models to track, recalibrate speed |

The nightly job opens a pull request rather than committing, because an
architecture change silently alters every memory figure on the site — Qwen3's
context moving from 32768 to 40960 changes what fits on a 16GB Mac.

`CLAUDE.md` is the contract and `docs/ROADMAP.md` carries decisions across
sessions. Slash commands in `.claude/commands/` are the real documentation for
each workflow:

```
/refresh-models    /refresh-ratings    /add-model <repo>    /add-device
/calibrate-speed   /check-data         /publish             /roadmap
```

## Status

```
npm install
npm test            # compute core, layering rules, real-world speed bands
npm run typecheck
npm run refresh     # pull live data from HuggingFace + rating sources
npm run verify      # offline: structure, consistency, plausibility, doc counts
npm run build       # REQUIRED after a refresh; the bundle is the dataset
npm run check:links # internal links + the canonical URL
npm run check:docs  # every path, script and command the docs name
npm run serve       # http://localhost:8731
npx tsx scripts/demo.ts
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it fits together and
[docs/HOSTING.md](docs/HOSTING.md) for deployment. Counts live in
[docs/ROADMAP.md](docs/ROADMAP.md) so they have one place to be wrong.

### What the pipeline caught in its first run

The argument for generating rather than hand-maintaining, in one list. Every
one of these was a plausible-looking wrong number:

- Qwen3's real `max_position_embeddings` is **40960**; hand-entered as 32768.
- Gemma 3 27B's KV cache at 32k context is **2.9 GB, not 15.5 GB** — it runs
  10 global layers and 52 windowed at 1024 tokens. On a 24GB card that is the
  difference between "offload, unusable" and "comfortable".
- Qwen declares `sliding_window` *and* `use_sliding_window: false`. Reading
  the window alone marked all 64 of Qwen2.5-Coder-32B's layers as windowed.
- The alias `mistral:7b` matched EvalPlus's `Mistral-7B`, which is the **base**
  model, and attached its HumanEval+ of 23.8 to the v0.3 instruct tune.
- Aider's leaderboard file is not date-ordered; taking the first record gave
  Qwen2.5-Coder-32B a pass@2 of 8 instead of 16.4.

Sample output for an Apple M4 16GB at 8k context:

```
model                     quant    needs    verdict        tok/s  feel
Llama 3.2 1B Instruct     Q5_K_M   1.4 GB   comfortable       73  instant
gpt-oss 20B (MoE)         IQ4_XS   11.1 GB  tight             36  interactive
Llama 3.2 3B Instruct     Q5_K_M   3.4 GB   comfortable       26  usable
Qwen3 8B                  Q5_K_M   7.0 GB   comfortable       12  sluggish
Qwen3 32B                 Q4_K_M   21.0 GB  wont run           —
```

## The Guide

Benchmark literacy is most of what someone needs to use this data well, so it
ships with the data. Part of the Guide is generated from the dataset, so the
guidance cannot drift from what the engine uses.

It has five sections — the basics, what fits, how good is it, build your own,
and reference — and can be read in order or dipped into. The order matters
because a newcomer's problem is not missing information: the vocabulary
normally arrives before the reason for it. Each article declares its section in
frontmatter (`stage:`), and the front page, the sidebar and the previous and
next links are all generated from that, so they cannot drift from the articles
that exist. An article declaring no known section fails the build rather than
becoming an orphan page nothing links to.

- **[The Guide's front page](site/learn/index.html)** — every page, in reading
  order.
- **[Which benchmark means what](site/learn/benchmarks.html)** — generated from
  `data/benchmarks.json`. Every benchmark we track, grouped by whether it tells
  you anything about a model you can actually run, each with what it does *not*
  measure.
- **[Matching a model to a job](site/learn/tasks.html)** — generated from
  `data/profiles.json`.
- Eight hand-written explainers: what running a model locally means, running
  your first one, what the quantisation labels mean, why context costs memory,
  reading a benchmark score, which benchmarks matter locally, training a tiny
  model of your own, and a curated list of free resources.

The opinionated claim, in one line: **the famous benchmarks are useless for
picking a local model** — MMLU and HumanEval are saturated, AIME and SWE-bench
have floor effects where everything local scores near zero. What discriminates
in the 1B-70B range is reliability: instruction following, edit-format
compliance, tool-call correctness, effective context length.

## Matching models to tasks

Ten task profiles, each splitting what can be checked from what can only be
estimated:

- **Hard requirements** — tool calling, image input, context the model supports
  *and* the device can hold, licence terms, a latency floor. Verifiable, so
  these decide viability. The two context failures are reported differently
  because the remedies differ: "supports only 32k" versus "only 4k fits on this
  device".
- **Priorities** — the quality dimensions that matter, used only to order what
  already qualifies, with unmeasured ones named as gaps.

There is no per-task quality score, because with ratings this sparse it would
be mostly invented. The verdict is `measured` (evidence exists — read it) or
`viable` (nobody measured anything relevant), never `recommended`.

## Ratings from several agencies

The quality axis is modelled as **many sources across many dimensions**,
because the sources disagree and averaging them away would be the lie.

`data/sources.json` registers 10 of them with the two properties that decide
what a score is worth as first-class fields: `independent` (is the publisher
also the model's vendor?) and `contaminationResistant` (can the model have
trained on the questions?). Two publish machine-readable data today —
EvalPlus and Aider Polyglot — and the rest need an agent pass.

Three rules keep it honest:

1. **A relative placing needs a real sample.** Min-max over two models awards
   exactly 0 and 100. That gave Llama 3.1 8B a coding score of *zero* for
   being the lower of the two models EvalPlus and our registry had in common.
   Below five models sharing a benchmark, no bar is drawn and the published
   scores are shown instead.
2. **Vendor-reported scores are kept but excluded** from independent medians.
3. **No published score describes the build you would run.** They are measured
   on full-precision weights; `Rating.precision` makes it impossible to imply
   otherwise by accident.

A model with no bar is **unrated, not bad** — currently 14 of 19.

## Design rules

1. **Everything is a cited fact or documented arithmetic.** No vibes. Fields
   that are estimates say so (`confidence`, `*Estimated`).
2. **Never attribute an fp16 benchmark score to a quantised build.** The
   `QualityScore.precision` field makes this impossible to do by accident.
3. **Empty beats fabricated.** `scores` is empty across the seed dataset
   because guessing benchmark numbers would poison the one thing this project
   is meant to get right.
4. **Hand-tuned constants live in `data/`, not in code**, so a calibration
   pass is a data PR rather than a release.
5. **Publish the error bars.** [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
   lists every place the engine is knowingly wrong. It is also where a fixed
   limitation keeps its entry, with what the failure looked like.
6. **Generated and hand-edited data never mix.** Editing `models.json` by hand
   gets silently reverted; `registry.json` is where judgement lives.

## Architecture

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is the canonical description: the
data flow, the three layers and what enforces them, the three invariants, and
the extension points. The short version is that `src/core` is pure and
downstream of all data, `src/ingest` is the only layer with I/O, and `verify`
sits between the two so a bad refresh cannot reach the site.

## Layout

```
data/
  devices.json        36 GPUs and Apple Silicon configs (curated, GiB + GB/s)
  engines.json        per-engine calibration factors (the only tuned numbers)
  models.seed.json    19 architectures, hand-entered from HF config.json
data/
  registry.json       HAND-EDITED: which models to track + every judgement call
  devices.json        HAND-EDITED: 36 GPU and Apple Silicon configs
  engines.json        HAND-EDITED: per-engine calibration factors
  sources.json        HAND-EDITED: the 10 rating agencies and how to read each
  models.json         GENERATED by refresh:models
  ratings.json        GENERATED by refresh:ratings (+ preserved agent rows)
src/core/             pure, tested, no I/O
  types.ts            the data model
  quants.ts           effective bits-per-weight for 22 quant schemes
  memory.ts           footprint arithmetic incl. sliding-window attention
  speed.ts            bandwidth/compute speed model
  fit.ts              verdicts, advisory notes, quant recommendation
  ratings.ts          normalisation and multi-source roll-up
src/ingest/           the pipeline; all I/O lives here
site/                 the page, bundled from src/core
docs/LIMITATIONS.md   where the numbers are wrong, and by how much
docs/HOSTING.md       deployment and the automation split
```

## Licence

Code [Apache-2.0](LICENSE). Data [CC BY 4.0](LICENSE-DATA.md). The dataset is
meant to be reused — if you are building something similar, take it.

Note that the **models** carry their own licences, which are not all
permissive: Llama has a monthly-active-user clause and Gemma a use policy. Each
model's terms are recorded in the data and shown on its page.

See [CONTRIBUTING.md](CONTRIBUTING.md) — the most useful contribution is a data
correction.
