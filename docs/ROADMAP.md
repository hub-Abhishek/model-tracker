# Roadmap and decision log

The running record of what was decided, what is done, and what matters next.
Kept because this project is built across sessions with an agent that starts
each one cold: without this file, context is re-derived or lost.

**Conventions.** Decisions are dated and never deleted, only superseded.
Pending items say who proposed them, so a suggestion of Claude's is not
mistaken for a commitment of the owner's. Items marked *(owner)* cannot be
done from a session.

**Live:** <https://hub-abhishek.github.io/model-tracker/> · repo
<https://github.com/hub-abhishek/model-tracker> · Last updated **2026-12-07**

---

## Where things stand

| | |
|---|---|
| Models tracked | 19 |
| Devices | 36 |
| Ratings held | 42, across 9 models — **10 of 19 have none** |
| Effective-context measurements | 5, all vendor-reported |
| Rating sources registered | 11; **3 automated**, 6 need an agent, 1 cannot be automated |
| Pages published | 31 |
| Tests | 106, plus `verify` over 2052 fit cells |
| Speed figures | all modelled, **none measured** |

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

**Site.** 31 pages: the fit engine, 19 model pages plus an index, the learning
section, a generated site map, a 404. Canonical and Open Graph tags, automatic
internal-link checking, shared page shell.

**Maintenance.** `CLAUDE.md`, 9 slash commands, nightly refresh that opens a
PR, a weekly agent workflow, Pages deploy that gates on the full test suite.

**Shipped.** Live on GitHub Pages with LICENSE, LICENSE-DATA, CONTRIBUTING, and
public `/data/` dumps.

---

## Next, in order

### 1. Add 10-15 more models — *the highest-leverage work available*

Four things improve at once, which is why this outranks scraping another
source:

- more choices on the site;
- **more ratings for free** — EvalPlus alone lists 43 open models we do not
  track, and the matchers would hit them immediately;
- **more RULER coverage for free** — it has tested far more than our five;
- **it unblocks the ratings UI** — relative bars need five models sharing a
  benchmark, and we are below that threshold, so no bar renders anywhere. That
  feature is built and dormant purely for want of sample size.

Cost: `data/registry.json` entries plus a refresh. Candidates: the Qwen2.5
7B/14B/32B instruct line, DeepSeek-Coder-V2-Lite, CodeLlama 7B/13B, Llama 3.3
70B, Phi-4-mini, Mistral Nemo, Gemma 2 9B/27B, Qwen3-1.7B.

### 2. Visual review *(owner)*

Now one click. I cannot render a page from a session — only fetch its HTML — so
every layout judgement to date is inference from markup. Specific doubt: the
main table has 7 columns at ~1070px minimum, and Ratings and &ldquo;For this
task&rdquo; probably compete; one likely belongs in the detail panel.

### 3. Agent pass on the remaining rating sources

LiveBench, BFCL, EQ-Bench and LM Council all cover models we track and need an
agent reading the rendered page. LMArena cannot be automated at all — both
`lmarena.ai` and `arena.ai` answer automated requests with a Cloudflare
challenge — so it needs a browser and manual entry.

### 4. Speed calibration *(deferred by the owner)*

Every tokens/s figure is modelled from theoretical peak bandwidth and runs
optimistic, measurably so on large dies: we predict ~61 tok/s for an RTX 5090
on a 32B Q4 against reported 40-55. LocalScore and modelfit.io have the data.
`/calibrate-speed` is written for it.

---

## Later

5. **&ldquo;New this week&rdquo; view.** A fit engine is consulted once per
   hardware purchase; a freshness feed is what creates repeat visits. Cheap now
   that `releasedAt` is ingested.
6. **More devices.** 36 entries skip most laptop GPUs, older generations and
   non-Apple ARM. Laptop variants throttle and are not modelled separately.
7. **`HF_TOKEN`** *(owner)*. Six models read their architecture from ungated
   mirrors. It works; a token removes the indirection.
8. **Crowdsourced tokens/s.** Would make speed `measured` rather than
   `modelled`. Needs storage, moderation and a gaming-resistant design — a
   product decision, not a task.
9. **Quantised-precision evaluations.** The biggest gap in public benchmarking
   for local use: every published score is full precision and nobody measures
   what Q4 costs. Running these ourselves is a project of its own.
10. **Vision-tower memory.** Multimodal footprints are a lower bound.
11. **Multi-GPU.** Not modelled. Two 3090s are not a 48GB device.

---

## Open questions for the owner

1. **Privacy.** Now being handled — see `docs/HOSTING.md` § Keeping it private.
   A private repository does **not** give a private site; Pages sites are
   public on every plan below Enterprise Cloud.
2. **Enable the weekly agent workflow?** Costs money per run and needs
   `ANTHROPIC_API_KEY` in repository secrets. The nightly refresh is free and
   independent of it.
3. **Should the learning section accept outside contributions?** It is prose,
   so it needs an editorial line if others write it.

---

## Decisions

| Date | Decision | Why |
|---|---|---|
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
| 2026-12-07 | **One roadmap file, not a separate backlog** — move pending items to GitHub Issues once the repo is pushed | A second markdown file is a second thing to keep in sync, with no gain while there is one maintainer. Issues earn their place when there is a repo, because they link to PRs and the nightly workflow can reference them; a file cannot. Decisions and rejected ideas stay here either way — those are narrative, and Issues are bad at narrative. |
| 2026-12-07 | **Site map generated by scanning the built site**, not hand-written | A hand-kept map is wrong within two commits. Also covers the repository layout, grouped by who may edit each file. |
| 2026-12-07 | **Effective context is a capability, not a rating** — own file, consumed by the fit engine and task matcher | It changes advice rather than being ranked. Also means absence reads as "unmeasured" rather than as a score of zero. |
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
