---
title: Free resources worth your time
summary: Leaderboards, tools and reading that are genuinely free and genuinely useful.
order: 99
stage: reference
nav: Free resources
---

Everything here is free to use without an account. Where a source has a bias
worth knowing about, it is stated — that is the point of annotating a list
rather than just linking it.

## Leaderboards

**[Artificial Analysis](https://artificialanalysis.ai/leaderboards/models)** —
an independent composite intelligence index plus independently measured speed
and price across a few hundred models. The best single starting point. Note
that it is oriented toward hosted API models; open-weight coverage is good but
not exhaustive, and the composite index hides which underlying evaluations
moved.

**[LMArena](https://lmarena.ai/leaderboard)** — Elo from blind human pairwise
votes. The only large-scale measure of what people actually prefer. Remember
that preference rewards length, formatting and confident tone; look for the
style-controlled variant, which differs substantially from the raw board.

**[LM Council](https://lmcouncil.ai/benchmarks)** — aggregates around eighteen
independently run benchmarks, positioned explicitly against vendor
self-reports. Useful as a cross-check when a lab's own numbers look generous.

**[LiveBench](https://livebench.ai/)** — questions drawn from recent sources and
rotated monthly, with ground-truth answers rather than a judge model. The most
contamination-resistant general leaderboard, and therefore the best tie-breaker
when static benchmarks disagree.

**[Aider Polyglot](https://aider.chat/docs/leaderboards/)** — code editing
across several languages. Report the edit-format compliance column alongside
the pass rate; for local models it is the more predictive of the two.

**[Berkeley Function Calling Leaderboard](https://gorilla.cs.berkeley.edu/leaderboard.html)**
— tool-calling reliability, including multi-turn and knowing when not to call
anything. Essential if you intend to run local agents.

**[EvalPlus](https://evalplus.github.io/leaderboard.html)** — HumanEval+ and
MBPP+, the strengthened versions. Covers an unusually large number of open
models, which makes it good for comparing small ones even though the underlying
tasks are easy and old.

**[Open LLM Leaderboard](https://huggingface.co/spaces/open-llm-leaderboard/open_llm_leaderboard)**
— archived, so it misses recent releases, but it remains the only source that
evaluated thousands of open models under one harness. Still the best place to
compare two older open models fairly.

## Measuring your own machine

**[LocalScore](https://huggingface.co/Mozilla/LocalScore)** — Mozilla's open
benchmark for prompt processing, generation speed and time to first token on
your own hardware, with a public leaderboard. The right tool for checking
whether this site's estimates match your reality.

**[llama.cpp](https://github.com/ggml-org/llama.cpp)** — the engine most local
inference runs on, directly or otherwise. Its `llama-bench` tool is the
standard way to measure a model on a machine, and its discussions are where
quantisation trade-offs actually get worked out.

**[Ollama](https://ollama.com/)** and **[LM Studio](https://lmstudio.ai/)** —
the easiest routes to running a model. Ollama is a CLI and server, LM Studio a
desktop app; both wrap llama.cpp. LM Studio is free but not open source.

**[MLX](https://github.com/ml-explore/mlx)** — Apple's array framework. On
Apple Silicon, MLX builds are often faster than GGUF for the same quantisation.

## Reading

**[Hugging Face model cards](https://huggingface.co/models?pipeline_tag=text-generation&sort=trending)**
— the primary source for everything this site derives. Reading a `config.json`
directly is the fastest way to learn what actually determines a model's memory
footprint.

**[r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/)** — the centre of the
local-model community, and the only place where quantisation quality and
real-world speeds get discussed at volume. Anecdotal by nature; treat
individual reports as individual reports.

**[The Transformer Inference Arithmetic post](https://kipp.ly/transformer-inference-arithmetic/)**
by Carol Chen — the clearest explanation of why generation is
memory-bandwidth-bound and prompt processing is compute-bound. The reasoning
behind this site's speed model.

**[NVIDIA RULER](https://github.com/NVIDIA/RULER)** — the repository, worth
reading for the methodology even if you never run it, because it explains why
advertised context length is not usable context length.

## Datasets you can reuse

This project's own data is published at `/data/` under CC BY 4.0: model
architectures, device specifications, ratings with provenance, and the
benchmark registry behind these articles. If you are building something
similar, take it rather than re-deriving it.
