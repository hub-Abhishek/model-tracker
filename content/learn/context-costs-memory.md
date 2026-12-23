---
title: Why context length costs memory
summary: The KV cache is what makes "does it fit?" depend on how long your conversation is.
order: 40
stage: fit
nav: Context and memory
---

"Qwen3-8B runs in 6GB" is true at a short context and badly false at a long
one. The reason is the KV cache, and it is the single most common omission in
guides about running models locally.

## What the cache is

As a model generates, it keeps the key and value vectors for every token it has
seen so it does not recompute them. That store grows linearly with context:

```
KV bytes = 2 × layers × kv_heads × head_dim × context × bytes_per_element
```

The weights are a fixed cost. The cache is a cost per token of conversation,
and at long context it can dwarf the weights. Llama 3.1 8B at Q4 is about
4.8GB of weights; its cache at the full 128k context is over 16GB.

So the honest answer to "will this model fit?" is always "at what context?"

## Why modern models are much cheaper

Two architectural features do most of the work, and they explain why two models
of the same size can differ by 5x in long-context memory.

**Grouped-query attention** lets several attention heads share one set of
key-value heads. Qwen2.5-Coder-7B has 28 attention heads but only 4 KV heads —
a sevenfold saving over caching per head. Almost every current model does this.

**Sliding-window attention** goes further. Some layers only attend to a recent
window and cache just that window, no matter how long the conversation. Gemma 3
runs roughly one global layer per five local ones with a 1024-token window;
gpt-oss alternates twelve global layers with twelve windowed at 128 tokens.

The effect is dramatic. Gemma 3 27B at 32k context needs about 2.9GB of cache,
not the 15.5GB you would compute by treating every layer as global. On a 24GB
card that is the difference between the model offloading to system RAM — and
becoming unusably slow — and fitting comfortably.

If you are choosing a model for long-document work, its attention layout
matters more than its parameter count.

## Context also slows generation down

Less widely known: the cache is re-read for **every token generated**. Since
generation is limited by memory bandwidth, speed decays as the conversation
grows. A model that starts at 40 tokens per second may be at 15 by 64k tokens.
Nothing is wrong; there is simply more to read per token.

This is why a long-context setup can feel fine for ten messages and sluggish by
message fifty.

## Advertised context is not usable context

The last trap, and the expensive one. A model's config states the context its
positional embeddings support. Whether it can *use* that context is a separate
empirical question, and the answer is often no — effective and advertised
lengths routinely differ by a factor of four or more. RULER measures this.

So it is entirely possible to pay 16GB of memory for a 128k context, slow your
generation down by two thirds, and get worse answers than you would have had at
32k. Check the effective length first, then size your memory to that.

## Practical moves, in order

1. **Only ask for the context you need.** It is not free, in memory or speed.
2. **Quantise the cache to `q8_0`.** Roughly halves it at very little quality
   cost. The best memory saving available to most people.
3. **Prefer a model with sliding-window attention** for long-document work.
4. **Check the effective length** before paying for the advertised one.
5. If it still does not fit, **drop the context before dropping the quant** —
   losing context hurts less than losing weight precision.
