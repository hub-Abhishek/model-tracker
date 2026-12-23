# Eval harness — design sketch

**Status: proposed, not built.** This document exists to be argued with before
any compute is spent.

## What an eval harness is

A harness is the plumbing that turns *"run benchmark X on model Y"* into a
reproducible, comparable number. It is not the benchmark, and it is not the
model. It is the four boring steps between them:

1. **Load** the dataset — for IFEval, 541 prompts, each with a list of
   machine-checkable constraints.
2. **Generate** — send each prompt to a model under fixed sampling settings and
   collect the completion.
3. **Score** — check each constraint programmatically. "Write exactly 150
   words" is verified by counting words, not by asking another model.
4. **Record** — the score *plus* everything needed to reproduce it: dataset
   revision, engine version, quantisation, sampling parameters, date.

Step 4 is the part people skip and the reason published scores so often fail to
replicate. The same benchmark run two ways gives different numbers: temperature,
maximum tokens, the prompt template, and whether reasoning traces are stripped
all move the result by several points.

### The requirement that makes this feasible

**Our numbers do not need to be comparable to Google's. They need to be
comparable to each other.**

We are not trying to establish that Qwen3-4B scores 0.72 on IFEval in some
absolute sense — Artificial Analysis and LiveBench already do that kind of work
with more compute. We are measuring one thing nobody measures:

> How much quality does the Q4 you actually download lose against the Q8 you
> do not?

For that, every run only has to be identical to the other runs in the same
sweep. That is a far weaker requirement than matching a published figure, and
it is what turns an infeasible ambition into three hours of unattended compute.

## Shape

```
src/eval/
  types.ts            the data model (written — see the file)
  runner.ts           the loop: load -> generate -> score -> append
  backends/ollama.ts  talks to the local Ollama HTTP API
  tasks/ifeval.ts     dataset loader + the ~25 constraint verifiers
  cli.ts              proposed: npm run eval -- --model qwen3:4b --quant q4_k_m --task ifeval
data/evals.json       GENERATED. Raw per-prompt outcomes with full provenance.
```

Results flow into the existing ratings pipeline as a source whose id is this
project, with `precision: 'quantised'` and the `quantId` set — so a measured Q4
figure can never be confused with a published bf16 one.

## Decisions, and why

**Backend: the Ollama HTTP API first.** Installed in one command, exposes
`/api/generate`, and returns `eval_count` and `eval_duration`, so tokens/s
comes free with every run and feeds the speed calibration from the same
compute. A llama.cpp-server backend can follow; the interface is one method.

**Sampling is fixed and deterministic.** Temperature 0, fixed seed, a stated
token cap. A rerun must reproduce the number or the harness is not doing its
job.

**Provenance is mandatory, exactly as it is for third-party ratings.** If we
flag other people's vendor-reported figures, our own measurements have to
survive the same scrutiny: dataset revision, engine version, model digest,
sampling parameters, and the date.

**Runs are resumable.** Each prompt's outcome is appended as it completes, so a
three-hour sweep survives a closed laptop.

**One family first.** Qwen3-4B at Q8_0, Q6_K, Q5_K_M, Q4_K_M, Q3_K_M. If the
degradation curve is flat, that is a finding worth one sentence and not worth a
hundred hours.

## Cost, measured rather than guessed

541 prompts × roughly 200 output tokens at the ~55 tok/s this project predicts
for a 4B Q4 model on an M4 Pro ≈ **35 minutes per quantisation**, so under
three hours for a five-point curve. The prediction is itself unvalidated, which
the first run also fixes.

## Risks, stated up front

**Re-implementing the IFEval verifiers is the bulk of the work.** Around 25
instruction types (`length_constraints:number_words`,
`detectable_format:json_format`, and so on). If a verifier is wrong, our scores
are wrong in a novel way that no external comparison would catch. Mitigation:
each verifier gets unit tests derived from the dataset's own `kwargs`, and the
verifier suite is testable with no model running at all.

**Reasoning traces break length constraints.** Qwen3 emits `<think>` blocks,
which will fail "write exactly 150 words" for reasons unrelated to
quantisation. A single documented policy — strip the block, or disable thinking
— must apply identically across every quant in a sweep, or the comparison is
meaningless.

**One harness, one machine, one run.** Results will carry no confidence
interval unless prompts are repeated, and at temperature 0 repetition tells us
little. The honest framing for a first publication is "measured once on this
hardware with this harness", not "the quantisation penalty is N".

**We become a source, with the bias that implies.** We would be publishing
measurements that support an argument we have already made in the learning
section — that quantisation costs more than benchmark tables suggest. If the
data contradicts that, it gets published unchanged.

## What this is not

Not a replacement for public leaderboards, not an attempt to re-verify frontier
models, and not a general eval platform. It answers one question that the
existing sources structurally cannot, because they all evaluate full-precision
weights.
