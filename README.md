# model-tracker

An open database and **fit engine** for LLMs that run on local hardware.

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

## Status

Working: the compute core, 36 devices, 19 seed models, 51 tests.

```
npm install
npm test            # 51 tests, incl. validation against reported real-world tok/s
npm run typecheck
npx tsx scripts/demo.ts   # see what the engine actually says
```

Sample output for an Apple M4 16GB at 8k context:

```
model                     quant    needs    verdict        tok/s  feel
Llama 3.2 1B Instruct     Q5_K_M   1.4 GB   comfortable       73  instant
gpt-oss 20B (MoE)         IQ4_XS   11.1 GB  tight             36  interactive
Llama 3.2 3B Instruct     Q5_K_M   3.4 GB   comfortable       26  usable
Qwen3 8B                  Q5_K_M   7.0 GB   comfortable       12  sluggish
Qwen3 32B                 Q4_K_M   21.0 GB  wont run           —
```

Not built yet: the HF ingest pipeline (`src/ingest/`), the web UI, and
quality scores.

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
   lists every place the engine is knowingly wrong — currently including a
   significant one: sliding-window attention is not yet modelled, so we
   overstate KV cache for Gemma 3, Mistral and gpt-oss.

## Layout

```
data/
  devices.json        36 GPUs and Apple Silicon configs (curated, GiB + GB/s)
  engines.json        per-engine calibration factors (the only tuned numbers)
  models.seed.json    19 architectures, hand-entered from HF config.json
src/core/
  types.ts            the data model
  quants.ts           effective bits-per-weight for 22 quant schemes
  memory.ts           footprint arithmetic
  speed.ts            bandwidth/compute speed model
  fit.ts              verdicts, advisory notes, quant recommendation
docs/LIMITATIONS.md   where the numbers are wrong, and by how much
```

## Licence

Code Apache-2.0. Data CC BY 4.0. The dataset is meant to be reused — if you
are building something similar, take it.
