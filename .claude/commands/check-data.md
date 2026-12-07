---
description: Verify the committed data and code without fetching anything
allowed-tools: Bash(npm run *), Bash(npx *), Read
---

Full offline health check. Fetches nothing, so it is safe and fast.

```bash
npm run typecheck && npm test && npm run verify
```

What each one covers:

- **typecheck** — the data files parse into the declared types.
- **test** — the compute core, including decode estimates pinned against
  reported real-world tokens/s bands and the sliding-window arithmetic.
- **verify** — structure, internal consistency (`activeParams <= params`,
  `kvHeads <= attnHeads`, attention layers summing to the layer count),
  rating provenance, and a sweep of the whole model x device x context matrix
  for non-finite or negative output.

Then look at real output, because the checks above cannot catch a number that
is merely absurd:

```bash
npx tsx scripts/demo.ts
```

Scan for: a recommended quant that nobody would run, a footprint that does not
match the parameter count, a model that fits a machine it obviously should not,
tokens/s that differs from a sibling device by more than their bandwidth ratio.

Report what passed, what warned, and anything in the demo output that looks
wrong even though it passed. A warning that has been there for a while and is
expected (gated repos, derived `head_dim`) is worth stating as expected rather
than re-raising as new.
