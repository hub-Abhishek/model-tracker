---
title: What the quantisation labels actually mean
summary: Why Q4_K_M is not 4 bits, which levels are safe, and what degrades first.
order: 30
stage: fit
nav: Quantisation labels
---

Quantisation stores each weight in fewer bits so the model fits in less memory.
The labels are cryptic and the arithmetic is widely got wrong, in a direction
that matters: people believe a model will fit when it will not.

## The names lie, slightly

`Q4_K_M` does not mean 4 bits per weight. llama.cpp's K-quants keep some
tensors — attention and embeddings, which are sensitive — at higher precision
and squeeze the rest harder. The whole-model average lands near **4.83 bits**.

That 20% error is enough to matter. An 8B model at a nominal 4 bits computes to
4.0GB; at the real 4.83 it is 4.85GB. On an 8GB card, with a KV cache to pay
for as well, that difference decides whether the model loads.

Useful effective figures:

| Label | Real bits/weight | Quality |
|---|---|---|
| `Q8_0` | 8.5 | indistinguishable from full precision |
| `Q6_K` | 6.56 | indistinguishable in practice |
| `Q5_K_M` | 5.67 | very close; a good default |
| `Q4_K_M` | 4.83 | the standard choice; small, consistent losses |
| `IQ4_XS` | 4.25 | similar to Q4 with better compression |
| `Q3_K_M` | 3.89 | noticeably worse |
| `Q2_K` | 3.35 | usually not worth running |

A rough rule: **parameters in billions × 0.6 ≈ gigabytes at Q4**. A 14B model
is about 8.5GB of weights.

## Where the sweet spot is

Quality is flat from full precision down to about Q5, degrades gently to Q4,
and falls off below that.

This has an under-appreciated consequence: above roughly Q5-Q6, extra precision
buys you nothing you can measure and **costs you speed**. Generation is limited
by memory bandwidth, so a model at Q8 reads nearly twice the bytes per token as
the same model at Q4 and generates roughly half as fast, for identical answers.
Running a small model at full precision because you have spare memory is
strictly worse than running it at Q5.

The other rule of thumb, which holds up well: **a smaller model at Q4 usually
beats a larger one at Q2.** If a 32B model only fits at Q2, run a 14B at Q4
instead.

## What degrades first

Not what people expect. Quantisation damage shows up roughly in this order:

1. **Long-context coherence.** Losing the thread over many thousands of tokens
   appears before anything else.
2. **Prose quality.** Writing goes bland and repetitive. This is why creative
   work deserves Q5 or above while factual tasks are fine at Q4.
3. **Instruction and format compliance.** Output drifts from the requested
   schema — which matters enormously if something downstream parses it.
4. **Multilingual ability**, especially in less-represented languages.
5. **Factual accuracy**, last. It is the most robust of the lot.

Public benchmarks measure mostly category 5 and barely touch 1 through 3, which
is why quantisation looks cheaper in benchmark tables than it feels in use.

## The KV cache is quantisable too, and often should be

Separate setting, frequently overlooked. Dropping the KV cache from `f16` to
`q8_0` halves its memory for very little quality cost, and at long context the
cache can exceed the weights. If you want a long context and are short of
memory, quantise the cache before you quantise the weights further.

## MLX, AWQ and GPTQ

Not everything is GGUF. On Apple Silicon, MLX 4-bit is roughly equivalent to
Q4_K_M and often faster. For GPU serving with vLLM, AWQ and GPTQ 4-bit fill the
same role. The arithmetic is the same; only the labels and the tooling differ.
