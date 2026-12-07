# Known limitations of the fit engine

This file exists because a calculator that hides its error bars is worse than
no calculator. Everything below is a case where our numbers are knowingly
wrong or incomplete. If you are reading this to decide whether to trust a
figure on the site, start here.

## 1. Sliding-window attention is not modelled (overstates some KV caches)

**Impact: significant. Affects Gemma 3, Mistral, gpt-oss, Phi-3-small.**

`kvCacheBytes()` assumes every layer caches the full context. Several modern
architectures interleave *local* (sliding-window) layers with *global* ones —
Gemma 3 uses roughly a 5:1 local:global ratio with a 1024-token window — so
only the global layers pay for the full context.

Consequence: we tell you Gemma 3 27B needs ~16.6 GB of KV cache at 32k
context, when the real figure is a small fraction of that. **We currently
make sliding-window models look worse than they are.**

Fixing this needs two fields that are present in HF `config.json` but not yet
in our `ModelArch`: `sliding_window` and the layer-type pattern. The ingest
layer should populate them, after which `kvCacheBytes` becomes a weighted sum
over the two layer kinds. Until then, treat long-context footprints for the
affected families as an upper bound.

## 2. Quality scores are absent, and quantised quality is unmeasured

`scores` is empty for every model. Two separate problems:

- We have not yet ingested published benchmark results.
- Published results are almost always measured at bf16, while users run Q4.
  The `QualityScore.precision` field exists so we never silently attribute an
  fp16 score to a quantised build, but it also means we cannot currently
  answer "how much worse is Q4 than Q8 for this model?" — the question people
  most want answered. Doing it properly requires running evals ourselves.

`Quant.qualityTier` is a coarse, judgement-based band, not a measurement.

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

## 4. The offload model is directionally right but crude

`effectiveBandwidthGBs` correctly makes partial offload fall off a cliff
rather than degrade linearly, which is the behaviour that matters. But it
assumes a clean split of weights by fraction, ignores which specific layers
land where, ignores whether the KV cache itself got evicted, and uses a
single derated PCIe figure rather than the real link width and generation.

## 5. Activation/scratch memory is the weakest term

`overheadBytes` uses `4 x hiddenSize x context x 2 bytes` plus a per-engine
constant. The shape is right — it scales with hidden size and context, as
llama.cpp's compute buffer does — but the multiplier is fitted by eye. It is
isolated in one small function precisely so a real measurement can correct it
without touching anything else.

## 6. Device figures are vendor specifications

Bandwidth and memory come from spec sheets, not measurement. Real achievable
bandwidth is lower, which is what `decodeEfficiency` absorbs. Laptop variants
of the same chip thermally throttle and are not separately modelled.

`memoryUsableFraction` is an estimate of OS overhead, and on Apple Silicon it
approximates a limit the user can actually change (`iogpu.wired_limit_mb`).

## 7. Multi-GPU is not modelled at all

Single device only. Two 3090s are not a 48GB device: tensor parallelism adds
interconnect costs this model has no concept of.

## 8. Coverage

The seed dataset stops at models released up to mid-2026 and was entered by
hand. Anything newer must come from the ingest pipeline. The device list is
36 entries and skips most laptop GPUs, older generations, and non-Apple ARM.
