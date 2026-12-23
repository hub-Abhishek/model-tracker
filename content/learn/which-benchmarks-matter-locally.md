---
title: Which benchmarks matter for local models
summary: The famous ones mostly do not. Here is what actually predicts whether a small model will work for you.
order: 70
stage: judge
nav: Which benchmarks matter
---

Most benchmark coverage is written about frontier models, where the interesting
question is which lab is ahead. If you are choosing between a 4B and a 32B
model to run on your own machine, that coverage is close to useless, for a
specific and fixable reason.

## The two failure modes

A benchmark gives you no signal when all candidates land in the same place.
That happens at both ends.

**Saturation.** Every capable model scores above 80% on HumanEval and within a
few points of each other on MMLU. The differences left are noise. These
benchmarks were informative in 2022 and are now a check that nothing is
broken.

**Floor effects.** The opposite problem, and the one that catches people
comparing local models. On SWE-bench Verified, nearly everything you can run at
home scores in the low single digits. On AIME and GPQA, most models under about
30B sit at the multiple-choice chance baseline. Every candidate scores
approximately zero, so the ranking is noise again.

Between those two is a narrow band of tests that actually separate small
models. They are not the famous ones.

## What does discriminate

**Instruction following (IFEval).** Can the model produce exactly 150 words, or
valid JSON, or avoid a forbidden phrase? Verified mechanically, no judge model,
no bias. Deeply unglamorous and the best single predictor of whether a small
model will survive in a pipeline that parses its output. Small models fail here
constantly while scoring respectably on reasoning tests.

**Edit-format compliance (Aider Polyglot's second metric).** Not the pass rate —
the percentage of tasks where the model emitted a *well-formed* edit. A model at
70% compliance wastes nearly a third of your agent's turns on retries,
regardless of how well it reasons. This is the most common way local coding
setups disappoint, and it is measured directly.

**Tool-call correctness, especially irrelevance detection (BFCL).** Whether the
model calls the right function with the right arguments, and crucially whether
it refrains from calling one when it should just answer. Spurious tool calls
break agent loops in ways that are genuinely hard to debug, and small models
make them often.

**Effective context length (RULER).** The context a model can actually use, as
opposed to the number in its config. These differ routinely by 4x or more. This
one matters especially here: this site will happily compute the memory cost of a
128k context, and paying 16GB of KV cache for a context the model cannot use is
a common and expensive mistake.

## The pattern

The useful benchmarks measure **reliability**, not intelligence. That makes
sense once you notice how local models actually fail. They rarely fail by being
unable to reason about your problem. They fail by producing output in the wrong
shape, forgetting an instruction three turns in, calling a tool that does not
exist, or quietly losing the thread at 40k tokens.

Capability benchmarks measure the ceiling. For a small model, what you feel
every day is the floor.

## A practical procedure

1. Start with the **hard requirements**: does it support tool calling, does it
   accept images, does it fit on your machine at the context you need, is the
   licence usable for your purpose. These are checkable facts and they
   eliminate most candidates immediately.
2. Among what survives, check **reliability** — IFEval, edit-format compliance,
   tool-call accuracy — before any reasoning or knowledge score.
3. Use capability benchmarks only to break ties, and only fresh ones.
4. Then test on your own task with about twenty real examples. This beats every
   leaderboard, and it is the step people skip.

The [benchmark reference](benchmarks.html) grades all twenty tests we track by
exactly this standard, and says what each one does not measure.
