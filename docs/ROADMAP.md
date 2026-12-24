# Roadmap and decision log

The running record of what was decided, what is done, and what matters next.
Kept because this project is built across sessions with an agent that starts
each one cold: without this file, context is re-derived or lost.

**Conventions.** Decisions are dated and never deleted, only superseded.
Pending items say who proposed them, so a suggestion of Claude's is not
mistaken for a commitment of the owner's. Items marked *(owner)* cannot be
done from a session.

**Live:** <https://hub-abhishek.github.io/model-tracker/> · repo
<https://github.com/hub-abhishek/model-tracker> · Last updated **2026-12-23**

---

## Start here (new session)

Read this section, then § Where things stand, then § Next. `CLAUDE.md` is
loaded automatically and carries the rules; this section carries the state.

**What this is.** A fit engine: *what will actually run on my machine, at what
quantisation, how fast, under what licence, and how good is it?* Live at
<https://hub-abhishek.github.io/model-tracker/>. Deployed from `main` on push.

**Before changing anything:**

```bash
npm ci
npm run typecheck && npm test && npm run verify
npm run build && npm run check:links
```

**Orientation, in order:**

1. `docs/ARCHITECTURE.md` — the data flow, the three layers, the three
   invariants. Read it before touching `src/`.
2. This file, § Where things stand and § Next.
3. `docs/LIMITATIONS.md` — nine places the numbers are knowingly wrong. Check
   it before "fixing" something that is a documented trade-off.

**The traps, learned the hard way.** Each of these produced a confidently
wrong number that looked fine:

- A config's `sliding_window` means different things per family. Qwen sets it
  with `use_sliding_window: false`; Gemma states it with no pattern; hybrids
  (`mamba`, `full_attn_idxs`) only cache on some layers and are refused
  outright. Never infer a layout — read the config.
- An alias must name one exact model. `mistral:7b` matched EvalPlus's *base*
  `Mistral-7B` and attributed its score to the instruct tune.
- Read a source's footnotes. RULER marks vendor-reported rows with an
  asterisk, and every row we can match is one.
- Speed below roughly 1-2B parameters is extrapolation, flagged
  `beyondValidatedRange`. Do not "fix" it by capping to an invented floor.
- Check output, not just exit codes. Several silent failures in this repo were
  found only by reading a table and noticing a number was absurd.

**Counts live only in § Where things stand**, and `npm run verify` checks that
table against the data. Do not restate them in prose.

**A good first task if you want one:** § Next item 1 is a visual review the
owner has to do, so start at item 2 or 3. Item 5 (the quantised-quality
harness) is designed but unbuilt and is the highest-value work available —
`docs/EVAL-HARNESS.md` has the design and the risks.

---

## Who this is for

**Purpose.** Help someone with a particular machine choose a model to run, and
show why.

**The first target.** Someone who has a machine and has heard of Ollama or LM
Studio, but does not know which model to download. They know roughly what they
want it for. They do not know what a quant or a KV cache is, and should not
need to before getting a useful answer.

When a page, a default or a label has to favour somebody, it favours them.
Two other groups are served, but do not set the defaults:

- **Complete beginners** get the learning section.
- **Experts** get the full table, the engine and KV cache settings, and the
  open data.

This does not relax the rule against implying quality we cannot support. Most
tracked models have no ratings, so helping someone choose means naming facts
("largest that fits comfortably"), not declaring a best model.

---

## Where things stand

| | |
|---|---|
| Models tracked | 42 |
| Devices | 38 |
| Ratings held | 58, across 12 models (8 with independent scores) — **30 of 42 have none** |
| Effective-context measurements | 7; 5 vendor-reported, 2 independent |
| Rating sources registered | 11; **3 automated**, 6 need an agent, 1 cannot be automated |
| Pages published | 58 |
| Tests | 146, plus `verify` over the whole fit matrix |
| Speed figures | all modelled, **none measured**; below ~1-2B the model does not hold and says so |
| Smallest model tracked | 268M (Gemma 3 270M, FunctionGemma 270M) |

The two honest weak points: **most models have no quality data**, and **no
speed figure has been checked against a real machine**.

---

## Done

**Engine.** Memory arithmetic including sliding-window attention; bandwidth-bound
decode and compute-bound prefill; the offload cliff; fit verdicts and advisory
notes; quantisation recommendation that optimises for quality tier then speed.

**Data pipeline.** Architectures from the HuggingFace API and each
`config.json`, with an ungated-mirror fallback; quant discovery; strict
name matching; diff reporting on every refresh; `verify` as the gate between a
bad refresh and a wrong site.

**Site map.** `map.html` answers both halves of "what lives where": the page
list and repo layout, and — added 2026-12-22 — how a visitor actually reaches
each page, by walking the published HTML's link graph from the front page.
It reports the click distance of every page and names any page nothing links
to, which `check:links` cannot catch, because an orphan has no broken link.
The map and 404 are excluded as link sources on purpose: the map points at
everything, so counting it would put the whole site two clicks out and hide
the only signal worth having.

**Navigation.** A collapsible sidebar on every page, and a slide-out menu on
phones: Find a model, Models, Guide. Its markup comes only from
`scripts/shell.ts`; `scripts/build-nav.ts` writes it into the hand-written front
page, and `check:links` fails if that copy is stale. It remembers the visitor's
machine in the browser. Without JavaScript every link is still there.

**Model pages.** Each asks where you want to run the model (your computer, a
cloud GPU, a Raspberry Pi), then splits into Use it and Build with it. Commands
come from templates in `src/web/commands.ts`, downloads and their sizes from
HuggingFace, and the architecture diagram from the config. Its pictures live in
`scripts/visuals/` and can be replaced one at a time. No snippet has been run.

**The Guide.** Eight hand-written explainers plus two references generated from
the dataset, in five sections: the basics, what fits, how good is it, build your
own, reference. `scripts/guide.ts` reads the sections and order from each
article's frontmatter and feeds both the Guide's front page and the sidebar. It
refuses an article that declares no known stage, because an orphan page has no
broken link for `check:links` to find. The old Start here address redirects.

**Ratings.** 11 sources registered with `independent` and
`contaminationResistant` as first-class fields. EvalPlus, Aider Polyglot and
RULER automated. Vendor-reported scores kept, labelled, and excluded from
independent medians. Relative placings suppressed below a real sample size.

**Effective context.** RULER ingested into `data/context.json`, feeding fit
warnings, task requirements and a row badge — so the site can refuse a
long-context task because a model was *measured* not to work there.

**Guidance.** 20 benchmarks graded by what they measure, what they do not, and
whether they say anything about locally runnable models. 10 task profiles with
checkable requirements and pitfalls. Five explainers plus two generated
references.

**Site.** The fit engine, a page per model plus an index, the learning
section, a generated site map, a 404. Canonical and Open Graph tags, automatic
internal-link checking, shared page shell.

**Maintenance.** `CLAUDE.md`, 9 slash commands, data refreshed on request with
`/refresh-ratings` and `/add-model`, Pages deploy that gates on the full test suite.

**Shipped.** Live on GitHub Pages with LICENSE, LICENSE-DATA, CONTRIBUTING, and
public `/data/` dumps.

---

## Next, in order

~~### 1. Add 10-15 more models~~ **Done 2026-12-07.** 19 → 34. The multiplier
held: ratings 42 → 58, effective-context measurements 5 → 7, and the dormant
relative-placing UI now renders for 7 models where it previously rendered for
none, because 8 of 10 benchmark series crossed the five-model threshold.

Every one of the 58 matches was audited by hand against the source's own
naming. Mistral Nemo turned out to be the clearest demonstration of the
effective-context feature yet: 16k measured against 128k advertised, an 8x gap,
and independently measured rather than vendor-reported.

### 0. Site redesign *(agreed with the owner, 2026-12-23)*

**Built:** the sidebar, the merged Guide, and the model page with its
architecture visuals, for every model. **Next:** the home page short list. Design, mockups and what must be solved first:
`docs/SITE-REDESIGN.md`. It replaces the layout that item 1 would have reviewed.

### 1. Visual review *(owner)*

Now one click. I cannot render a page from a session — only fetch its HTML — so
every layout judgement to date is inference from markup. Specific doubt: the
main table has 7 columns at ~1070px minimum, and Ratings and &ldquo;For this
task&rdquo; probably compete; one likely belongs in the detail panel.

### 2. Agent pass on the remaining rating sources

LiveBench, BFCL, EQ-Bench and LM Council all cover models we track and need an
agent reading the rendered page. LMArena cannot be automated at all — both
`lmarena.ai` and `arena.ai` answer automated requests with a Cloudflare
challenge — so it needs a browser and manual entry.

### 3. Speed calibration *(deferred by the owner — but now blocking the small-model tier)*

Every tokens/s figure is modelled from theoretical peak bandwidth and runs
optimistic, measurably so on large dies: we predict ~61 tok/s for an RTX 5090
on a 32B Q4 against reported 40-55.

It is worse than optimistic below ~1-2B parameters, where the bandwidth-bound
assumption fails outright: unbounded, the formula predicts over 3000 tok/s for
a 270M model on a 4090. Those estimates are now flagged **unvalidated** rather
than capped to an invented floor, but the tier cannot be served properly until
there is a real per-token overhead term — and that needs measurements.

The cheapest unblock is one run on the owner's M4 Pro 24GB (see § Open
questions). LocalScore and modelfit.io cover GPUs.

### 4. Small models (sub-1B to 3B) — *partly done 2026-12-22*

Added: Qwen3-0.6B, Gemma 3 270M, SmolLM2-360M, SmolLM3-3B. 34 → 38 models.

**Second pass, 2026-12-22, chosen by what people actually download rather than
by size alone — 38 → 42 models.** Three of the four are narrow-purpose, which
was the point: a 270M model that only emits tool calls is a real deployment,
and the fit engine should be able to price it.

| Added | Params | What it is for | Why it was picked |
|---|---|---|---|
| `openbmb/MiniCPM5-2B` | 2.52B | on-device assistant, tool use, 128k context | 1.3M downloads, 1.4k likes; plain Llama architecture with 2 KV heads, so the cache is tiny |
| `Qwen/Qwen3-Coder-30B-A3B-Instruct` | 30.5B total / 3.35B active | coding agents | 1.5M downloads; the MoE asymmetry is the whole story — 18.3 GB resident, then it decodes like a 3B |
| `google/functiongemma-270m-it` | 268M | tool calling only | 1.2k likes; the smallest useful model in the set, and gated, so it uses the same ungated-mirror path as Gemma 3 270M |
| `WeiboAI/VibeThinker-1.5B` | 1.78B | competition maths and algorithm problems | MIT licence, 559 likes, and it claims AIME24/25 scores above the original DeepSeek-R1 at 1/400th the size — exactly the kind of claim § 5's harness exists to check |

None of the four has an independent rating, so the coverage gap widened from
26 of 38 to **30 of 42**. That is the cost of adding models and it is stated
rather than hidden; closing it is item 2, not item 4.

**Refused, and this is the finding that matters.** Three of the small models
trending on HuggingFace this month cannot be represented at all. LFM3-1.7B is
convolutional-hybrid, like LFM2 before it. NVIDIA's Dory2 4B is hybrid *and*
looped. Nanbeige4.3-3B is the dangerous one: 22 plain attention layers, GQA, no
`layer_types`, nothing unusual anywhere — except `num_loops: 2`, which means
every layer runs twice per token. Both the KV cache and the bytes read per
token are double what `num_hidden_layers` implies, and both errors run in the
unsafe direction. Every existing check passed it. The parser now refuses
looped configs, with tests against the real upstream configs; see
`docs/LIMITATIONS.md` § 10.

**Not added, and this needs architecture work first:** LFM2-350M/1.2B and the
Granite 4.0-H family are hybrids. Only 6 of LFM2's 16 layers and 4 of Granite's
32 hold a KV cache; the rest carry a fixed state independent of context. The
parser would have counted every layer, overstating Granite's cache eightfold.
It now refuses them outright. Representing them needs a third category —
`statefulLayers` — in `AttentionLayout`, plus a memory term for a
context-independent state. Hybrids are a growing share of the small tier, so
this will matter more over time.

### 5. Measure what nobody measures — quantised quality *(design written)*

`docs/EVAL-HARNESS.md`. Every published score is full-precision; everyone runs
Q4; the gap is unmeasured everywhere. The feasible first slice is IFEval (541
prompts, verified programmatically, no judge model) across five quantisations
of one model — about three hours on the owner's M4 Pro, and it yields tokens/s
as a by-product, which calibrates the speed model from the same compute.

The key realisation that makes it tractable: our numbers do not have to be
comparable to Google's, only to each other.

### 6. Everything else below was renumbered

Qwen3-0.6B has over 10 million downloads, more than most models we track, and
the smallest thing in our registry is 1.24B. Three pieces of work, in order:

1. The speed floor above — without it the tier's headline numbers are absurd.
2. Add the models: Qwen3-0.6B, Gemma 3 270M, SmolLM2-360M, SmolLM3-3B,
   LFM2-350M/1.2B, Granite 4.0 350M. All verified to exist with real parameter
   counts and licences.
3. **Devices are the bigger gap.** Small models exist to run on phones,
   Raspberry Pis, CPU-only boxes and in the browser; we have one generic CPU
   entry and nothing else. A 270M model's whole point is hardware we do not
   model.

---

## Later

6. **&ldquo;New this week&rdquo; view.** A fit engine is consulted once per
   hardware purchase; a freshness feed is what creates repeat visits. Cheap now
   that `releasedAt` is ingested.
7. **More devices.** Now the weakest axis relative to models: 36 entries skip most laptop GPUs, older generations and
   non-Apple ARM. Laptop variants throttle and are not modelled separately.
8. **`HF_TOKEN`** *(owner)*. Six models read their architecture from ungated
   mirrors. It works; a token removes the indirection.
9. **Crowdsourced tokens/s.** Would make speed `measured` rather than
   `modelled`. Needs storage, moderation and a gaming-resistant design — a
   product decision, not a task.
10. **Quantised-precision evaluations.** The biggest gap in public benchmarking
   for local use: every published score is full precision and nobody measures
   what Q4 costs. Running these ourselves is a project of its own.
11. **Vision-tower memory.** Multimodal footprints are a lower bound.
12. **Multi-GPU.** Not modelled. Two 3090s are not a 48GB device.

---

## Open questions for the owner

1. **Privacy.** Now being handled — see `docs/HOSTING.md` § Keeping it private.
   A private repository does **not** give a private site; Pages sites are
   public on every plan below Enterprise Cloud.
2. **Two or three Ollama runs on your M4 Pro?** Now the highest-value thing
   available, because it anchors both the general optimism and the small-model
   floor. `ollama run --verbose llama3.2:1b` prints an eval rate; predictions
   to compare against are in the session notes.
3. **Turn off the weekly agent workflow too?** It is scheduled for Mondays and
   fails every time, because the repository has no `ANTHROPIC_API_KEY`.
4. **Should the learning section accept outside contributions?** It is prose,
   so it needs an editorial line if others write it.

---

## Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-23 | **No scheduled refresh.** Two ways to update: refresh the scores, or add a model. Supersedes the nightly refresh of 2026-12-07 | The owner saw no point in a daily run. Little changes from day to day, and the job had never managed to open its pull request. |
| 2026-12-23 | **Sizes come from the real files**, and only published builds are recommended | The average bits per weight was wrong where it mattered: gpt-oss 20B is a 12.1GB file, so it does not fit a 16GB M4 as the site had claimed. We also recommended levels nobody had published. |
| 2026-12-23 | **Training a tiny model lives in the Guide**, not on model pages. Supersedes the staged path of 2026-12-22: the Guide has five named sections and no separate Start here | Content that would be the same for every model belongs in the Guide. Start here and Learn introduced the same path twice. Order still comes from frontmatter. |
| 2026-12-23 | **Three sections in a collapsible sidebar**: Find a model, Models, Guide; see `docs/SITE-REDESIGN.md` | The top bar mixed a tool, a list, an instruction and a maintenance page, and Start here and Learn introduced the same path twice. |
| 2026-12-23 | **The model page asks where you want to run it**, then splits into Use it and Build with it | Local, cloud and Raspberry Pi need different figures and code. Most visitors only want to run the model, so fine-tuning and training get their own tab. |
| 2026-12-23 | **Architecture visuals are swappable pieces** that receive only architecture data | The owner wants to replace them with better ones later. Mixture-of-experts and sliding-window models need different pictures anyway. |
| 2026-12-23 | **The first target is someone with a machine who does not know which model to download**; see § Who this is for | The site had become a tool, a database and a course at once, with a menu listing all three and no order between them. Naming one visitor gives navigation and defaults something to be judged against. Sharpens the 2026-12-07 fit-engine positioning rather than replacing it. |
| 2026-12-07 | Position as a **hardware fit engine**, not a leaderboard | The question people have is "what runs on *my* machine", and nobody joins quality, fit and speed. Chosen over a freshness feed, a quality-per-GB board, and crowdsourced benchmarks. |
| 2026-12-07 | **Static site + git-tracked data** | Dataset is ~400KB changing once a day. A database would add cost and ops while removing the "fixable by pull request" property. |
| 2026-12-07 | **All TypeScript, single package**, no Python | HF API is plain JSON over HTTP; the fit maths must run client-side for live sliders. One toolchain lowers maintenance burden, which is risk #1. |
| 2026-12-07 | **Agent-maintained**, split: nightly deterministic script vs weekly judgement pass | Different costs and different competences. The script fetches and verifies; the agent judges. |
| 2026-12-07 | Nightly refresh **opens a PR**, never auto-commits | An architecture change silently alters every memory figure. Qwen3's context moving 32768 → 40960 changes what fits on a 16GB Mac. |
| 2026-12-07 | **GitHub Pages** for hosting | Free, static, one setting, data already in git. Alternatives add an account for no capability needed. |
| 2026-12-07 | **Never invent a number**; empty beats plausible-but-wrong | An empty cell is a visible, fixable problem. A wrong number propagates into every page. Enforced by `npm run verify`. |
| 2026-12-07 | Ratings are **multi-source, multi-dimension**, with spread shown | Sources disagree; averaging that away is the lie. `independent` and `contaminationResistant` are first-class fields. |
| 2026-12-07 | A **relative placing needs ≥5 models** sharing a benchmark | Min-max over two models awards 0 and 100. It gave Llama 3.1 8B a coding score of *zero* for being the lower of two. |
| 2026-12-07 | Task matching: **hard requirements decide, ratings only reorder** | Capability flags and the fit engine are reliable; ratings are sparse. A per-profile weighted score would be mostly invented. |
| 2026-12-07 | Verdict word is **`measured`**, not `recommended` | Having been measured is not being good. The old label marked Gemma 3 27B "recommended" for coding agents on the strength of an Aider score of 4.9%. |
| 2026-12-07 | **Learning section** as static pages, half generated from the dataset | Benchmark guidance must never drift from the data the engine uses. Separate pages, not tabs, because search is how people arrive. |
| 2026-12-22 | The site map reports **click distance and orphans**, with itself excluded as a link source | A map that lists pages answers "what exists" but not "how would anyone get there". Excluding the map from the graph is what makes the answer mean anything — otherwise every page is two clicks from the front page by way of the map. |
| 2026-12-22 | The learning section is a **staged path**, generated from each article's `stage:` frontmatter | A newcomer's problem is ordering, not missing information. Generating the order means the path on Start here and on the index cannot disagree with the articles that exist, and an article with no stage fails the build instead of becoming a page nothing links to. |
| 2026-12-22 | Refuse **looped / recurrent-depth** architectures outright, as with hybrids | `num_loops: 2` makes the KV cache and the bytes read per token double what `num_hidden_layers` says, and the config is otherwise indistinguishable from a plain transformer. Approximating it would understate footprint and overstate speed at the same time. |
| 2026-12-22 | Pick small models by **download and like counts**, not by vendor novelty | The tier is full of near-identical sizes; attention is the only signal available that reflects what people actually run. Narrow-purpose models qualify on the same basis as general ones. |
| 2026-12-22 | `scripts/demo.ts` reads the **generated dataset**, not `data/models.seed.json` | Five documents send you to the demo to sanity-check a newly added model, and reading the pinned fixture meant a new model could never appear there. The fixture's job is to pin tests, not to describe the dataset. |
| 2026-12-07 | **One roadmap file, not a separate backlog** — move pending items to GitHub Issues once the repo is pushed | A second markdown file is a second thing to keep in sync, with no gain while there is one maintainer. Issues earn their place when there is a repo, because they link to PRs and the nightly workflow can reference them; a file cannot. Decisions and rejected ideas stay here either way — those are narrative, and Issues are bad at narrative. |
| 2026-12-07 | **Site map generated by scanning the built site**, not hand-written | A hand-kept map is wrong within two commits. Also covers the repository layout, grouped by who may edit each file. |
| 2026-12-07 | **Effective context is a capability, not a rating** — own file, consumed by the fit engine and task matcher | It changes advice rather than being ranked. Also means absence reads as "unmeasured" rather than as a score of zero. |
| 2026-12-22 | **Where the speed model stops holding is disclosed, not capped** | Unbounded it predicts >3000 tok/s for a 270M model. Capping would mean choosing a per-token floor nobody has measured — inventing a number to hide a known one. Each engine declares `validatedCeilingTps` and anything above it is labelled unvalidated. |
| 2026-12-07 | **The layering rules are tested, not just documented** (`src/__tests__/architecture.test.ts`) | A written rule is worth little: the core test suite already imported an ingest module, which imports `node:fs`, and every test still passed. The test asserts `src/core` has no `node:` import, no `fetch`, no `process.env` and no outward dependency, and that `src/web` does not reimplement the maths. |
| 2026-12-07 | **An ambiguous `sliding_window` is modelled as no sliding window**, with the pattern stated in the registry where known | A bare window with no pattern means "all layers" for Mistral v0.1 but 1:1 alternating for Gemma 2. Assuming all-windowed understates Gemma 2's KV cache by about a third — the direction that promises a fit which does not exist. |
| 2026-12-07 | **The site's base URL lives in `scripts/site-config.ts`**, and `check:links` asserts the hand-written `index.html` agrees | One definition, enforced by a check rather than by indirection. A hand-written page cannot import a module, so the alternative was silent rot. |
| 2026-12-07 | **Empty states are designed, not blank** — a dashed box saying what is missing and why | A blank cell and a bad score must never look the same. Applies to ratings, effective context and quant availability alike. |
| 2026-12-07 | **Honour rope scaling when deciding reachable context** | Qwen3 advertises 128k against a native 40960, and RULER tested the YaRN-extended build. Treating the native figure as a hard ceiling made a config clamp masquerade as a device memory limit, and made the measured limit unreachable. |

---

## Explicitly not doing

Recorded so these are not re-proposed.

- **A database.** Decided against; see the decisions table.
- **A scraper for React Server Component pages** (Artificial Analysis, LM
  Council). The payload shape changes on every redeploy. An agent reading the
  rendered page is the robust path.
- **Fuzzy model-name matching.** Tried and reverted: it attached
  `DeepSeek-R1-Distill-Qwen-32B` scores to `Qwen3-32B`. Strict matching only;
  a missed match is reported, a wrong one is silent.
- **A single quality score per model.** Ratings are too sparse and too
  incomparable. Shown as per-dimension published scores with sources instead.
- **A separate `BACKLOG.md`.** One file, with Issues taking over the pending
  list after the repo is pushed. See the decisions table.
- **Delegating the frontend to a subagent.** The blocker is that nobody has
  seen the page render, which a subagent shares; and the remaining work is
  entangled with `src/core` types, so a cold agent would re-derive context the
  main session already has.
