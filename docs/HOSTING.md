# Hosting and automation

## Recommendation: GitHub Pages

The site is a static page plus a bundle, and the dataset lives in git. That
makes Pages the natural fit — free, no account to manage, and the deploy is a
push. `.github/workflows/deploy.yml` already does it.

### One-time setup

```bash
# from the project root
gh repo create model-tracker --public --source=. --push     # or create it in the UI
```

Then in the repository: **Settings → Pages → Source: GitHub Actions**. That is
the only click required. The next push to `main` publishes to
`https://<user>.github.io/model-tracker/`.

Optional secrets (**Settings → Secrets and variables → Actions**):

| Secret | Why |
|---|---|
| `HF_TOKEN` | Read gated Llama and Gemma configs directly instead of via the ungated mirrors. Not required — mirrors work. |
| `ANTHROPIC_API_KEY` | Only for the weekly agent pass. Delete `agent-review.yml` if you do not want it. |

### Why Pages over the alternatives

| Option | Verdict |
|---|---|
| **GitHub Pages** | Chosen. Free, static, zero config beyond one setting, and the data is already in git. |
| Cloudflare Pages / Netlify / Vercel | Equally fine, marginally faster globally, but adds an account and a dashboard for no capability this project needs. Worth switching to only if you later want edge functions. |
| A server with a database | Wrong shape. The dataset is ~400KB of JSON that changes once a day and is meant to be publicly readable. A database would add cost and ops while removing the "fixable by pull request" property that makes the data trustworthy. |

A custom domain later is one `CNAME` file; nothing else changes.

## Running it locally

Everything works offline except the two refresh commands.

```bash
npm install
npm run serve        # http://localhost:8731
```

The usual loop:

```bash
npm run refresh         # models + ratings + verify
npm run build:site      # REQUIRED after any refresh
npm run serve
```

`build:site` matters because esbuild inlines `data/*.json` into
`site/bundle.js`. **The bundle is the dataset.** Skipping the rebuild leaves
the page showing yesterday's numbers while the repo looks current — the most
likely mistake in this workflow, which is why the deploy job rebuilds rather
than trusting the committed bundle.

## The automation, and why it is split

Maintenance is deliberately two loops with different costs and cadences.

### Nightly, free, deterministic — `refresh-data.yml`

Fetches architectures from HuggingFace and scores from the machine-readable
rating sources, recomputes everything, runs the full verification, and **opens
a pull request**.

It opens a PR rather than committing because an architecture change silently
alters every memory figure on the site. Qwen3's context length moving from
32768 to 40960 changes what fits on a 16GB Mac. That deserves a glance from a
human or an agent, and the PR body carries a review checklist and the refresh
log.

To let it commit straight to `main`, run it manually with `autocommit: true`.

The job fails, and proposes nothing, if `verify` fails. Bad data never reaches
a PR, let alone the site.

### Weekly, paid, judgement — `agent-review.yml`

Runs Claude Code for the work a script cannot do: reading LiveBench, LMArena,
BFCL and Artificial Analysis, which publish on pages with no data endpoint;
finding newly released models worth tracking; recalibrating the speed model
against community measurements.

Scoped to one task and at most two sources per run, both to control cost and
because a narrow diff is reviewable. Delete the file to turn it off — the
nightly refresh does not depend on it.

### Doing it from your machine instead

You do not need either workflow. The same maintenance runs locally:

```bash
npm run refresh && npm run build:site     # the nightly job
claude "/refresh-ratings"                 # the weekly agent pass
```

This is a reasonable way to start: run it by hand for a few weeks, see which
parts actually need attention, then enable the schedules. The workflows exist
so the project survives you losing interest for a month, not because the
automation must be on from day one.

## What the deploy publishes

Alongside the page, `deploy.yml` copies the dataset to `/data/` so anyone can
reuse it:

```
/data/models.json      architectures, licences, quant availability
/data/devices.json     GPU and Apple Silicon specifications
/data/engines.json     per-engine calibration factors
/data/ratings.json     third-party scores with provenance
/data/sources.json     the rating sources and how to read each
/data/registry.json    the curated tracking list
```

Code is Apache-2.0 and data CC BY 4.0, which is the point: the dataset is
meant to be the citable artefact, not a moat.
