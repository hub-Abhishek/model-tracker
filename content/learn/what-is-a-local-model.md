---
title: What running a model locally actually means
summary: What you gain, what you give up, and the three numbers that decide everything.
order: 10
stage: orient
nav: What running locally means
---

Running a model locally means a file of numbers sits on your disk and a program
on your machine reads it to produce text. Nothing leaves the machine. There is
no account, no API key, and no per-token cost. That is the whole idea; the rest
is consequences.

## What you actually get

**Privacy that is structural rather than promised.** The text never reaches
anyone else's computer, so there is no policy to trust and no breach to worry
about. For anything involving client data, medical notes, unpublished work or
your own correspondence, this is often the only property that matters.

**No marginal cost.** Once it runs, it runs. This changes what is sensible to
attempt: classifying forty thousand records, or re-running a prompt two hundred
times to see how stable the output is, are reasonable locally and expensive
through an API.

**It works offline, and it does not change under you.** A hosted model can be
updated, deprecated or re-tuned between Tuesday and Wednesday, and your
carefully tested prompt quietly stops behaving. A file on your disk does not.

## What you give up

A model small enough to run on one machine is **meaningfully weaker** than the
best hosted models, and being clear-eyed about this saves a lot of wasted
effort. Expect worse multi-step reasoning, more invented facts, weaker
performance outside English, and a much shorter useful context than the
advertised one.

The frontier is also not standing still, so the gap is better understood as a
lag than a fixed distance: a good local model today is roughly where hosted
models were a while ago, and that distance is what you are trading for the
three properties above.

The practical consequence is that **the question is never "is this as good as
the hosted one".** It is "is this good enough for this specific job", and for
extraction, classification, summarising, drafting, rewriting, autocomplete and
simple tool calling the answer is frequently yes.

## The vocabulary, once

- **Weights** — the file. Several gigabytes of numbers; the model itself.
- **Parameters** — how many numbers. "8B" means eight billion. More parameters
  generally means more capable and always means more memory.
- **Quantisation** — storing each weight in fewer bits to make the file
  smaller. This is why a "4-bit" build of a model is about a quarter the size
  of the original.
- **Tokens** — the chunks text is split into, a word being roughly one to two.
  Models are measured in tokens per second.
- **Context** — how many tokens the model can have in front of it at once:
  your prompt, any documents, and everything said so far.
- **KV cache** — working memory the model keeps for every token in the
  context. It is separate from the weights, it grows as the conversation does,
  and forgetting it is the single most common reason a model that "fits" does
  not.
- **Runner** — the program that loads the weights and generates text.
  llama.cpp, Ollama, LM Studio, vLLM and MLX are runners.

## The three numbers that decide everything

Everything on this site reduces to an interaction between three figures:

1. **Parameter count** — sets how much memory the weights need and how much
   data must be read for each token, which sets speed.
2. **Bits per weight** — the quantisation. Multiplies the first number.
3. **Context length** — sets the KV cache, which is paid *on top of* the
   weights and grows while you use it.

The first two are usually quoted. The third is usually not, and it is the one
that turns a model that loaded fine into one that stops halfway through a long
document. Hence the two pages on [what the quantisation labels
mean](quantisation.html) and [why context costs memory](context-costs-memory.html).

## What "it runs" has to mean

Two conditions, and both are required:

- **It fits.** Weights plus KV cache plus overhead are under what your machine
  can give it. If it does not fit, the runner either refuses or spills to much
  slower memory, and the second case is worse because it looks like it worked.
- **It is fast enough to tolerate.** Speed is set mainly by memory bandwidth,
  not by how new your processor is, because generating each token means reading
  every weight it uses. This site reports roughly 60 tokens/s and above as
  *instant*, 30 as *interactive*, 15 as *usable*, and below 5 as *painful* —
  those are reading-speed judgements, not measurements.

The fit engine computes both for every combination of model, quantisation,
device and context length, which is what this whole project is for.
