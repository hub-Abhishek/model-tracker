---
title: Running your first model
summary: What to install, which model to start with, and how to tell whether it is working.
order: 20
stage: orient
nav: Running your first model
---

This is the shortest useful version. It deliberately contains no commands that
will have changed by the time you read it — every runner below has current
instructions on its own site, and a copied command that has rotted is worse
than a link.

## Pick a runner

**[Ollama](https://ollama.com)** — the easiest start. One install, one command
to pull a model, one to talk to it, and it exposes a local API that most
tools can point at. It chooses the quantisation for you, which is convenient
now and something you will want to override later.

**[LM Studio](https://lmstudio.ai)** — a graphical application. Browse models,
see sizes against your actual memory before downloading, adjust settings in a
panel rather than a config file. The best choice if you would rather not use a
terminal. Free, but not open source.

**[llama.cpp](https://github.com/ggml-org/llama.cpp)** — what the other two are
built on. Choose this when you want to control the quantisation, the KV cache
precision and how many layers go on the GPU. More work, more control, and the
place where new model support usually lands first.

On an Apple machine, **[MLX](https://github.com/ml-explore/mlx-lm)** is worth
knowing about as an alternative to llama.cpp. For serving many requests at once
on an NVIDIA GPU — not what this page is about — the answer is vLLM.

## Start with something you know fits

The most useful habit is to make your first run boring. Pick a model the
[fit engine](../index.html) says is *comfortable* on your machine at the
context you want, not one that is *tight*. Then if something goes wrong, you
know it is not memory, and you have eliminated the most common cause before
you start.

For most machines that means something in the 3B to 8B range at Q4 or Q5.
On 8GB or less, start between 1B and 4B. Use the engine rather than this
sentence — it knows your device and this paragraph does not.

Two things to check on the model you choose, both of which cause confusing
failures rather than obvious ones:

- **It is an instruct or chat tune, not a base model.** A base model continues
  text instead of answering; it is not broken, it is doing its job, and it will
  look broken.
- **Its licence permits what you intend.** Several widely used models are free
  to run but conditional for commercial use. Every model page here states the
  licence and what the condition is.

## What working looks like

Text should stream out at around reading speed or faster. The first words may
take a moment — that is the prompt being processed, and it gets longer with
longer prompts — but once generation starts it should be steady.

Then try the things that will actually show you the limits: ask for output in a
strict format and see whether it holds; give it a long document and ask
something that needs the middle of it; ask something you can verify and watch
what a confident wrong answer looks like. Doing this early with a small model
builds the right instincts faster than reading about it.

## The four things that go wrong first

**It loaded but is unbearably slow.** Almost always it did not really fit, and
part of the model is being read from slow memory or disk. Drop to a smaller
quantisation or a smaller model; a smaller model at Q4 beats a larger one
squeezed to Q2.

**It worked, then got slow or failed partway through a long conversation.**
The KV cache growing. You chose a context length at load time and the cost of
it is paid as you fill it. [Why context length costs
memory](context-costs-memory.html) covers this.

**It ignores your formatting instructions.** Partly the model being small,
partly the chat template. Each model expects its prompt wrapped a particular
way, and a runner using the wrong template degrades quality in a way that looks
like stupidity rather than misconfiguration.

**It is worse than you expected.** Calibrate before concluding. A 7B model is
not a hosted frontier model and will not become one; the question is whether it
is good enough for the specific job. [How to read a benchmark
score](reading-a-benchmark-score.html) is about judging that, and [Matching a
model to a job](tasks.html) is about the job.

## Next

Once something is running, the pages on [quantisation](quantisation.html) and
[context](context-costs-memory.html) are the ones that pay for themselves
immediately: they are the difference between choosing a build by
guesswork and choosing it by arithmetic.
