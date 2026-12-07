---
description: Tune engine efficiency factors against real measurements
allowed-tools: Bash(npm run *), Bash(npx *), Read, Edit, Write, WebSearch, WebFetch
---

Calibrate the speed model against real measurements.

Every tokens/s figure on the site is currently `confidence: 'modelled'` —
derived from theoretical peak bandwidth, with no measurement behind it for any
specific device. This command is how that improves.

## What you are allowed to change

**Only `decodeEfficiency` and `prefillEfficiency` in `data/engines.json`.**

These are the designated calibration knobs. Everything else in the speed model
is first-principles physics and must not be bent to fit data:

- Do **not** adjust a device's `bandwidthGBs` to make a prediction match. That
  field is a vendor specification, not a free parameter.
- Do **not** add a per-device fudge factor. If one device is consistently off,
  either its specification is wrong or the model is missing something real —
  find out which and say so.
- Do **not** change the formulas in `src/core/speed.ts` to fit a handful of
  reports.

## Gather measurements

Collect reported tokens/s for a known model, quant, device and context. Useful
sources: LocalScore, modelfit.io, r/LocalLLaMA threads, and Jeff Geerling's
benchmarks. Record the context length — speed decays with it, and a report
without one is nearly useless.

Prefer several independent reports per device over one careful one. Discard
anything that does not state the quant.

## Compare

```bash
npx tsx scripts/demo.ts
```

For each measurement, compute `measured / predicted`. Then:

- **Ratio consistently ~0.8 across many devices on one engine** — the engine's
  `decodeEfficiency` is too high. Adjust it.
- **Ratio varies wildly between devices on the same engine** — do **not**
  average it away. Something structural is missing. Large dies are known to sit
  further below peak bandwidth than small ones, which the current single
  per-engine factor cannot express. Record the finding in
  `docs/LIMITATIONS.md` rather than hiding it in a fudged constant.
- **Measured faster than predicted** — suspicious. Check the report is not a
  prompt-processing figure, a batched throughput number, or a different quant.

## After changing a factor

```bash
npm test
```

`src/core/__tests__/speed.test.ts` pins estimates against reported real-world
bands. **If a test now fails, the change is wrong until proven otherwise** —
those bands are the calibration anchors. If you believe a band itself is wrong,
change it in the same commit with the measurement that justifies it, in the
comment.

Finally, update `docs/LIMITATIONS.md` § 3 to say what is now calibrated and
what is still purely modelled, and note in the commit which engines moved and
on what evidence.
