# Contributing

The quickest useful contribution is a **data correction**. If a number here is
wrong, that matters more than a feature.

## Before anything else

```bash
npm ci
npm run typecheck && npm test && npm run verify
```

`verify` checks structure, internal consistency and plausibility, then sweeps
the whole model × device matrix for impossible output. It must pass.

## The one rule

**Never invent a number.** Not a benchmark score, not a parameter count, not a
tokens-per-second figure. If a value cannot be read from a primary source or
computed from values that were, leave the field empty and let it be reported.

An empty cell is a visible, fixable problem. A plausible wrong number is
invisible and propagates into every page. Both of these happened during
development and both looked fine:

- Hand-entered Qwen3 context lengths said 32768. The real value is 40960.
- The alias `mistral:7b` matched EvalPlus's `Mistral-7B`, which is the *base*
  model, and attached its HumanEval+ of 23.8 to the v0.3 instruct tune.

## Which files you may edit

| Edit by hand | Generated — edits are reverted |
|---|---|
| `data/registry.json` — which models to track, ids, aliases, licence meaning | `data/models.json` |
| `data/devices.json` — hardware specifications | `data/ratings.json` |
| `data/engines.json` — engine calibration factors | `data/context.json` |
| `data/sources.json`, `data/benchmarks.json`, `data/profiles.json` | everything under `site/` |

To add a model, add an entry to `data/registry.json` and run
`npm run refresh:models`. That is the whole job; the pipeline derives the rest.

## Specific guidance

- **Adding a model** — see `.claude/commands/add-model.md`. It is written for an
  agent but the checklist applies to anyone.
- **Adding a device** — see `.claude/commands/add-device.md`. Memory bandwidth
  is the field to get right; it sets the speed ceiling directly.
- **A rating** — must carry `sourceUrl` and `retrievedAt`. The verifier rejects
  rows without them. Mark anything from a vendor's own card `selfReported`.
- **An alias** — must name one exact model, never a family or a version-less
  form. Prefer too few. A missed match leaves a reported blank; a wrong match
  corrupts data silently.
- **Engine efficiency factors** — only with measurements, and
  `src/core/__tests__/speed.test.ts` pins estimates against reported
  real-world bands. If a test fails, the change is wrong until proven
  otherwise.

## Prose

`content/learn/` takes articles. Keep them short, specific, and willing to say
what a benchmark does *not* tell you — that is the point of the section. No
affiliate links, and no recommending a product without saying what it costs.

## Where the reasoning lives

`docs/ROADMAP.md` records decisions and why, including ideas that were
considered and rejected. Read it before proposing something structural; it may
already have been argued out. `docs/LIMITATIONS.md` lists every place the
numbers are knowingly wrong.
