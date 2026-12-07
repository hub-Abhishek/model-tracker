---
description: Refresh model architectures from HuggingFace and review the diff
allowed-tools: Bash(npm run *), Bash(npx *), Bash(curl *), Read, Edit, Write
---

Refresh the model architecture data, then **review it like a code review** —
the diff is the point, not the refresh.

## 1. Run it

```bash
npm run refresh:models
```

Exit 1 means something needs judgement. That is normal, not a failure.

## 2. Read the change list

Every architecture field that moved is printed. For each one, decide whether
it is real:

- **`maxContext` changed** — usually real; vendors revise context support.
  Confirm against the live config before accepting.
- **`params` changed by a few hundred** — a re-upload with a tweaked tensor.
  Harmless.
- **`params` changed by millions** — the repo was replaced with a different
  model, or we are reading the wrong field. Investigate before accepting.
- **`layers`, `hiddenSize`, `kvHeads`, `headDim` changed** — treat as
  suspicious. These almost never change for a released model. Verify with:
  ```bash
  curl -s "https://huggingface.co/<repo>/raw/main/config.json" | head -40
  ```
- **`attention` appeared or vanished** — this changes long-context memory by
  5x or more. Check `sliding_window`, `use_sliding_window` and `layer_types`
  in the live config yourself.

## 3. Handle the warnings

See CLAUDE.md § "When a refresh reports problems" for the expected ones. Act
only on the unexpected.

If a model failed entirely, its **previous architecture is kept** and curated
fields are still applied. The dataset loses freshness, not correctness. Decide
whether to add a `configMirror` to `data/registry.json`.

## 4. Verify and report

```bash
npm run verify && npm test
```

Then tell the user, briefly:
- how many models refreshed
- which fields changed, and whether you judged each real
- anything still needing a decision

Do **not** commit unless the user asks. If they do, mention the notable data
changes in the commit message — a silent architecture change is exactly what
a future reader will want to find.
