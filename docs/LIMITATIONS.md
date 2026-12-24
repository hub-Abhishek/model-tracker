# Known limitations of the fit engine

This file exists because a calculator that hides its error bars is worse than
no calculator. Everything below is a case where our numbers are knowingly
wrong or incomplete. If you are reading this to decide whether to trust a
figure on the site, start here.

## 1. Sliding-window attention — FIXED, but verify new models

**Status: resolved for the tracked models.** Kept here because it shows what
the failure looked like and what to watch for.

`kvCacheBytes()` previously assumed every layer caches the full context. It
now reads `attention: { fullLayers, swaLayers, window }` from each model's
config and caps the windowed layers at their window.

The correction was large. Gemma 3 27B at 32k context on a 24GB card:

| | KV cache | Verdict |
|---|---|---|
| before | 15.5 GB | offload (unusable) |
| after | 2.9 GB | comfortable |

Gemma 3 12B at 128k moved from offload to comfortable on the same card.

Two parsing traps the ingest now handles, both of which produced wrong data
before they were caught:

- Qwen2.5 and Qwen3 set `sliding_window` **and** `use_sliding_window: false`.
  Reading the window alone marked all 64 of Qwen2.5-Coder-32B's layers as
  windowed. The flag wins.
- A window at or above `max_position_embeddings` never slides; recording it
  would imply a saving that does not exist.

An earlier version of this file also claimed Mistral uses sliding-window
attention. **It does not** — Mistral Small 3's config has
`sliding_window: null`. That claim was wrong.

Remaining gap: a model whose config expresses its layout some third way would
fall back to all-global, which overstates rather than understates. Check the
`attention` field after adding any new family.

## 2. Ratings are sparse, and quantised quality is still unmeasured

Ratings now come from real sources with provenance, but coverage is thin and
uneven. Three distinct limitations:

**Coverage.** Three of the eleven registered sources publish machine-readable
data (EvalPlus, Aider Polyglot and RULER), covering the coding, instruction-
following and long-context dimensions. The rest — LiveBench, LMArena, BFCL,
Artificial Analysis, LM Council, EQ-Bench — need an agent pass per release, and
two of them cannot be automated at all: lmarena.ai answers automated requests
with a Cloudflare challenge, and Artificial Analysis and LM Council render from
React Server Component streams that change shape on every redeploy. A model
with no ratings is **unrated, not bad**, and the UI must never imply otherwise.

**Effective context is measured for five models, and self-reported for all
five.** RULER's table marks vendor-reported rows with an asterisk; every Qwen3
row — which is all we can currently match — is one. They are flagged, excluded
from independent medians, and labelled in the UI. The other fourteen models
have no effective-context measurement, which means unmeasured: their advertised
context may or may not be usable, and we do not know.

**Precision.** Published scores are almost always measured at bf16 while users
run Q4. `Rating.precision` keeps that visible, but it also means we cannot
answer the question people most want answered: how much does Q4 actually cost
this model? Doing it properly means running evals ourselves on quantised
weights. Nothing here estimates it.

**Normalisation is relative, not absolute.** A normalised 0-100 value is a
model's placing *among the models this project tracks* on that one benchmark.
It shifts when models are added or removed, and it is never a claim about a
model in absolute terms. Elo has no meaningful floor or ceiling, and absolute
scaling of a pass rate would compress all the signal into a narrow band, so
relative placing is the honest option — but it must be labelled as such.

`Quant.qualityTier` remains a coarse judgement-based band, not a measurement.

## 3. Speed figures are modelled, not measured

Every `SpeedEstimate` currently carries `confidence: 'modelled'`. The decode
model is first-principles (bandwidth / bytes-per-token) and validated against
published community measurements in `src/core/__tests__/speed.test.ts`, but
no figure on the site comes from a run on that specific device.

Known bias: estimates assume *theoretical peak* bandwidth, so they run
optimistic on large dies. The RTX 5090 on a 32B Q4 is a documented case —
we predict ~61 tok/s against a reported 40–55.

Prefill/TTFT is weaker than decode. It depends on `tflopsFp16`, which is
inconsistently specified across vendors (dense vs sparse, with or without
tensor cores), and on a `prefillEfficiency` factor that is a rough guess.
**Trust decode; treat TTFT as an order-of-magnitude hint.**

## 4. The speed model does not hold for very small models

**Impact: severe below ~1-2B parameters. Disclosed on the site, not corrected.**

Decode is modelled as memory-bandwidth-bound, which is right from a few
billion parameters upward. It is wrong for the sub-billion tier, where the
per-token floor dominates: kernel launch latency, sampling, and the fact that
layers must run sequentially. None of that is modelled.

Unbounded, the formula produces figures that single-stream decode cannot
reach:

| Model shape | Device | Predicted |
|---|---|---|
| ~270M | RTX 4090 | **3186 tok/s** |
| ~270M | Apple M4 Pro | 805 tok/s |
| ~750M | RTX 4090 | 911 tok/s |

It also goes non-monotonic in a revealing way: a 750M model and a 1.24B model
predict almost the same rate, because at 4k context the KV cache term swamps
the difference in weights.

Rather than cap these to an invented floor, each engine declares a
`validatedCeilingTps` in `data/engines.json` and any estimate above it is
flagged `beyondValidatedRange` and labelled **unvalidated** in the UI. The
ceiling is a round bound, chosen because single-stream local rates above ~200
tok/s are rarely reported — it is a disclosure threshold, not a measurement.

Fixing this properly needs two things: a real per-token overhead term, and
measurements to set it from. It is the strongest argument for doing the
deferred speed calibration, and the reason small models cannot be tracked
credibly until it is done.

## 5. The offload model is directionally right but crude

`effectiveBandwidthGBs` correctly makes partial offload fall off a cliff
rather than degrade linearly, which is the behaviour that matters. But it
assumes a clean split of weights by fraction, ignores which specific layers
land where, ignores whether the KV cache itself got evicted, and uses a
single derated PCIe figure rather than the real link width and generation.

## 6. Activation/scratch memory is the weakest term

`overheadBytes` uses `4 x hiddenSize x context x 2 bytes` plus a per-engine
constant. The shape is right — it scales with hidden size and context, as
llama.cpp's compute buffer does — but the multiplier is fitted by eye. It is
isolated in one small function precisely so a real measurement can correct it
without touching anything else.

## 7. Device figures are vendor specifications

Bandwidth and memory come from spec sheets, not measurement. Real achievable
bandwidth is lower, which is what `decodeEfficiency` absorbs. Laptop variants
of the same chip thermally throttle and are not separately modelled.

`memoryUsableFraction` is an estimate of OS overhead, and on Apple Silicon it
approximates a limit the user can actually change (`iogpu.wired_limit_mb`).

The Raspberry Pi 5 uses its maker's 17 GB/s bandwidth figure and the same CPU
efficiency as a desktop. Nobody has checked that efficiency on a Pi.

## 8. Multi-GPU is not modelled at all

Single device only. Two 3090s are not a 48GB device: tensor parallelism adds
interconnect costs this model has no concept of.

## 9. Coverage

The seed dataset stops at models released up to mid-2026 and was entered by
hand. Anything newer must come from the ingest pipeline. The device list is
36 entries and skips most laptop GPUs, older generations, and non-Apple ARM.

## 10. Whole architecture classes are refused, and the share is growing

The memory model assumes every layer holds a KV cache proportional to context,
and the speed model assumes decode reads each weight once per token. Two
classes of model break those assumptions, and both are refused outright rather
than approximated:

- **Hybrid state-space and convolutional** — Mamba layers, `conv_L_cache`,
  `full_attn_idxs`. Only some layers cache; the rest carry a fixed state.
  Counting every layer overstated Granite 4.0-H's cache eightfold.
- **Looped / recurrent-depth** — `num_loops`, `n_recurrent_loops`. The same
  block runs several times per token, so both the cache and the bytes read per
  token are multiples of what `num_hidden_layers` implies. This one is the
  more dangerous of the two: the config otherwise looks completely ordinary,
  and every other check passes.

This is not a rare corner. Of the small models trending on HuggingFace in
December 2026, LiquidAI's LFM3-1.7B, NVIDIA's Dory2 4B and Nanbeige4.3-3B are
all unrepresentable for one of these reasons. Edge-targeted models are exactly
where these architectures are being adopted, so the small end of the tier —
the part this project most wants to cover — is where coverage will erode
first. Representing them means adding a per-layer state term to the memory
model and a passes-per-token factor to the speed model; until then, a refusal
with a reason is the honest output.
