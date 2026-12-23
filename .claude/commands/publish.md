---
description: Build, verify and deploy the site
allowed-tools: Bash(npm run *), Bash(npx *), Bash(git *), Read, Edit, Write
---

Build and publish the site. **Verification gates the publish** — a broken
dataset must never reach the web.

## 1. Gate

```bash
npm run typecheck && npm test && npm run verify
```

If any of these fail, stop and fix. Do not publish past a failure, and do not
publish "just the site" while the data is bad: the page is a view over the
data.

## 2. Build

```bash
npm run build:site
```

This bundles `src/core` plus `src/web/app.ts` into `site/bundle.js` with esbuild,
inlining `data/*.json`. So the bundle is the dataset: **rebuilding is required
after any data refresh**, or the site shows stale numbers while the repo looks
up to date. This is the most common mistake in this workflow.

Confirm the bundle actually changed if the data did:

```bash
ls -l site/bundle.js && git status --short site/
```

## 3. Deploy

GitHub Pages deploys `site/` from `main` via `.github/workflows/deploy.yml`,
so publishing is a push:

```bash
git add -A && git commit -m "..." && git push
```

For a local preview instead:

```bash
npm run serve   # http://localhost:8731
```

See `docs/HOSTING.md` for the deployment options and their trade-offs.

## 4. Check the published page

Load it and confirm: the model count matches `data/models.json`, the "last
refreshed" date is today's refresh, and a model you know changed shows its new
figures. A successful deploy of a stale bundle looks exactly like a successful
deploy.
