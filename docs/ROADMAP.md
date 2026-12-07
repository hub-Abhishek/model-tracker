# Roadmap and decision log

The running record of what was decided, what shipped, and what is still open.
Kept because this project is built across sessions with an agent that starts
each one cold: without this file, context is re-derived or lost.

**Convention.** Decisions are dated and never deleted, only superseded.
Pending items carry who proposed them, so a suggestion of Claude's is not
mistaken for a commitment of the owner's.

Last updated: **2026-12-07**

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

---

## Shipped

- **Compute core** — memory arithmetic (incl. sliding-window attention), bandwidth-bound decode model, fit verdicts, quant recommendation. 92 tests.
- **Web UI** — device/engine/context/KV controls, ranked table, memory breakdown, footprint-vs-context chart, ratings column, task selector.
- **Ingest** — architectures from the HF API + `config.json`, ungated-mirror fallback for gated repos, quant discovery, diff reporting. `data/registry.json` holds all judgement.
- **Ratings** — 11 registered sources; EvalPlus and Aider Polyglot fetched automatically with provenance.
- **Agent maintenance** — `CLAUDE.md`, 7 slash commands, 3 GitHub Actions workflows.
- **Benchmark registry** — 20 benchmarks graded by what they measure, what they don't, and whether they say anything about locally runnable models.
- **Task profiles** — 10 profiles with checkable requirements, priorities and pitfalls.
- **Learning section** — 5 articles plus 2 references generated from the dataset.

---

## Pending

Ordered by my estimate of value per effort. Everything here is **proposed by
Claude** unless marked otherwise; none of it is committed.

### High value

1. **Agent pass on the scrape-only rating sources.**
   14 of 19 models have no ratings at all, and the coverage that exists is
   almost entirely coding. LiveBench, LMArena, BFCL, Artificial Analysis and
   LM Council all cover models we track. This is the single biggest gap between
   what the site promises and what it shows.
   *Blocked by nothing. Run `/refresh-ratings` and work the agent-only half.*

2. **RULER effective-context data.**
   The highest-leverage single dataset for this project specifically. We
   compute what a long context costs in memory; RULER says whether it is
   usable. Without it the site can recommend paying 16GB of KV cache for a
   context the model cannot use — a failure mode we document but cannot yet
   detect.

3. **Speed calibration against real measurements.**
   Every tokens/s figure is `confidence: 'modelled'`. Estimates assume
   theoretical peak bandwidth and run optimistic, measurably so on large dies
   (RTX 5090 on a 32B: we predict ~61, reports say 40-55). LocalScore and
   modelfit.io have the data. `/calibrate-speed` is written for this.

4. **Push to GitHub and enable Pages.** *(owner action)*
   Nothing is deployed. The repo is local-only; `gh` is not installed here.
   Needs a repo name, a visibility decision, and one settings click.

### Medium value

5. **Model detail pages for search.**
   One page per model, statically generated, is how a project like this gets
   found. The generator already exists for the learning section.

6. **"New this week" view.**
   A fit engine is consulted once per hardware purchase. A freshness feed is
   what creates repeat visits, and it was the second-ranked positioning option
   on day one. Cheap now that `releasedAt` is ingested.

7. **More devices.** 36 entries skip most laptop GPUs, older generations and
   non-Apple ARM. Laptop variants thermally throttle and are not modelled
   separately.

8. **`HF_TOKEN` for gated configs.** *(owner action)*
   Six models (Llama, Gemma) read their architecture from ungated mirrors. It
   works, but a token removes a layer of indirection and the associated
   verification burden.

### Lower value, or needs a decision first

9. **Crowdsourced tokens/s submissions.** Would make speed figures `measured`
   rather than `modelled`. Needs persistent storage, moderation, and a
   gaming-resistant design. A real product decision, not a task.

10. **Quantised-precision evaluations.** The biggest gap in public benchmarking
    for local use: every published score is full-precision, and nobody
    measures what Q4 costs. Fixing it properly means running evals ourselves,
    which is a project of its own.

11. **Vision-tower memory.** Multimodal footprints are a lower bound; image
    tokens and the vision encoder are not modelled.

12. **Multi-GPU.** Not modelled at all. Two 3090s are not a 48GB device.

---

## Open questions for the owner

1. **Repo name and visibility** for the GitHub push, and whether I should
   create and push it.
2. **Enable the weekly agent workflow?** It costs money per run and needs
   `ANTHROPIC_API_KEY` in repository secrets. The nightly refresh is free and
   independent of it.
3. **Breadth or depth next** — more models tracked, or better ratings on the
   19 already there? My view: depth. 14 of 19 unrated is a more visible
   weakness than a missing model.
4. **Should the learning section accept outside contributions?** It is prose,
   so it needs an editorial line if others write it.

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
