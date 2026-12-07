---
description: Add a GPU or Apple Silicon machine to the device database
argument-hint: <device name> (e.g. RTX 5070 12GB)
allowed-tools: Bash(npm run *), Bash(npx *), Read, Edit, Write, WebSearch
---

Add `$ARGUMENTS` to `data/devices.json`.

Devices change rarely, so this file is hand-curated. Accuracy of **memory
bandwidth** matters most: it sets the generation-speed ceiling directly, and an
error there is an error in every tokens/s figure for that machine.

## 1. Find the specifications

Search for the vendor's own page or a specification database. You need:

| Field | Notes |
|---|---|
| `memoryGB` | binary GiB; a "24GB" card is 24 |
| `bandwidthGBs` | **decimal** GB/s, vendor theoretical peak. Get this right. |
| `tflopsFp16` | dense FP16 tensor throughput. Affects prompt processing only, so approximation is tolerable — but never quote a sparsity-doubled figure as dense. |
| `kind` | `unified` (Apple, Strix Halo), `discrete` (dGPU), `cpu` |
| `memoryUsableFraction` | see below |
| `systemRamGB`, `offloadBandwidthGBs` | discrete GPUs only, for the offload model |
| `releaseYear`, `msrpUsd` | msrp optional |

Cross-check bandwidth against a sibling already in the file: a new mid-range
card should not out-run a 4090.

## 2. Pick `memoryUsableFraction` by precedent

Match what comparable entries use rather than inventing a value:

- discrete NVIDIA/AMD: `0.90`–`0.93`, higher on larger cards
- Apple 8GB: `0.68`; 16–24GB: `0.72`–`0.74`; 48–64GB: `0.77`–`0.78`;
  128GB+: `0.80`–`0.82`
- CPU: `0.80`

Apple is lower because unified memory is shared with the OS and the GPU wired
limit is a fraction of the total.

## 3. Add, then check the speed estimate is credible

```bash
npm run verify && npx tsx scripts/demo.ts
```

The verifier catches structural problems. It cannot catch a plausible-but-wrong
bandwidth, so do this yourself: pick a model and check the predicted tokens/s
against what people report for that card. Expect our estimate to run
**optimistic**, since it assumes theoretical peak — roughly 10-20% high is
right, 3x high means the bandwidth figure is wrong.

If the device is a new class of hardware (a first unified-memory x86 part, a
new interconnect), consider whether `src/core/speed.ts` models it at all
before adding it, and say so rather than letting it produce a confident
number the model cannot support.
