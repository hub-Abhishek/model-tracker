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
| `HF_TOKEN` | Two things: reads gated Llama and Gemma configs directly instead of via the ungated mirrors, and raises the API rate limit. The second matters more as the registry grows — a refresh costs about six requests per model, so the registry already runs to a few hundred requests and unauthenticated limits start to bite. The pipeline paces itself and retries a 429 with backoff, but a token removes the problem. |
| `ANTHROPIC_API_KEY` | Only for the weekly agent pass. Delete `agent-review.yml` if you do not want it. |

### Why Pages over the alternatives

| Option | Verdict |
|---|---|
| **GitHub Pages** | Chosen. Free, static, zero config beyond one setting, and the data is already in git. |
| Cloudflare Pages / Netlify / Vercel | Equally fine, marginally faster globally, but adds an account and a dashboard for no capability this project needs. Worth switching to only if you later want edge functions. |
| A server with a database | Wrong shape. The dataset is ~400KB of JSON that changes once a day and is meant to be publicly readable. A database would add cost and ops while removing the "fixable by pull request" property that makes the data trustworthy. |

A custom domain later is one `CNAME` file; nothing else changes.

## Keeping it private

**The thing to know first: a private repository does not give you a private
site.** These are two separate switches, and GitHub only couples them at the
top of its pricing:

| Plan | Pages from a private repo? | Is the published site private? |
|---|---|---|
| Free | No — public repos only | n/a |
| Pro / Team | Yes | **No. The site is still public.** |
| Enterprise Cloud | Yes | Yes, with access control limited to people who can read the repo |

So on anything below Enterprise Cloud, publishing to Pages means publishing to
the world. Verify against GitHub's own docs before paying for anything; the
above is from third-party summaries and plan terms change.

### Option 1 — local only *(recommended for "private for now")*

Free, and genuinely private. Nothing is served to anyone.

1. **Repo → Settings → General → Danger Zone → Change visibility → Private.**
   On the Free plan this also unpublishes the Pages site, because Free cannot
   publish Pages from a private repo. That is the behaviour you want here.
2. **Repo → Settings → Pages → Source: None.** Belt and braces, and it stops
   the deploy workflow trying.
3. Optionally disable the workflow: **Actions → Deploy site → ⋯ → Disable
   workflow.** The nightly data refresh is separate and keeps working.
4. Work locally: `npm run build && npm run serve` → <http://localhost:8731>.

You lose nothing but the public URL. Every page is static, so a local preview
is identical to the deployed one.

### Option 2 — a genuinely private URL

If you want it reachable from your phone or shareable with two people but not
public, GitHub is the wrong host. Put the same `site/` directory behind an
authenticating proxy:

- **Cloudflare Pages + Cloudflare Access** — a Zero Trust policy allowing
  specific email addresses. The free tier has historically covered small
  numbers of users; check current limits. The build command is
  `npm ci && npm run build`, output directory `site`.
- **Netlify** with password protection, or **Vercel** with deployment
  protection. Both are paid features.

Nothing in this project assumes GitHub. The deploy workflow is 40 lines and the
site is plain static files.

### Option 3 — public but unlisted

Not privacy, obscurity. Use it only as a stopgap while you decide.

```bash
PRIVATE=1 npm run build
```

Adds `noindex, nofollow` to every generated page, replaces `robots.txt` with a
blanket `Disallow: /`, and deletes `sitemap.xml` so no crawler is handed a list
of pages. **Anyone with the URL can still read everything**, and well-behaved
crawlers are the only ones that honour robots.txt.

### If it has already been public

It has been, so: search engines may have crawled it, and the Internet Archive
may hold a copy. Making the repo private removes the live site but not those
caches. If that matters, request removal through Google Search Console and the
Archive's own process. For this project the exposure is a public dataset about
public models, so there is probably nothing to undo — but decide that
deliberately rather than by default.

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
