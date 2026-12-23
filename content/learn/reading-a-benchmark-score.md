---
title: How to read a benchmark score
summary: Five questions to ask before you believe any number on a leaderboard.
order: 60
stage: judge
nav: Reading a benchmark score
---

Leaderboards present scores as though they were measurements of a single thing
called ability. They are not. Each one is a specific test, run by a specific
party, under conditions that are usually unstated. Here are the five questions
that matter, roughly in order of how often they change the answer.

## 1. Who ran it?

A score from the organisation that trained the model is a different kind of
claim from a score produced by someone independent. Vendor numbers are not
usually dishonest, but they are produced by people who chose the prompt, the
sampling settings, the number of attempts and which results to publish. Those
choices are worth several points.

This is why this site keeps vendor-reported scores but excludes them from any
median, and marks every one of them. A vendor figure is often the only number
available for a new release, which makes it useful and makes labelling it
essential.

## 2. Could the model have seen the questions?

Most benchmarks are published on GitHub. Training sets are scraped from the
internet. You can see the problem.

A benchmark that has been public and unchanged for years is partly a memory
test by now. MMLU came out in 2020; HumanEval in 2021. When a model scores well
on them, you cannot separate "can reason about this" from "has seen this".

The benchmarks that resist this hold questions back or replace them on a
schedule — LiveBench rotates monthly, LiveCodeBench only uses problems
published after a cut-off date. When a fresh benchmark and a stale one
disagree about a model, believe the fresh one.

## 3. How many items are there?

This one is easy to check and almost always ignored.

GPQA Diamond has 198 questions, so one question is worth half a point. AIME has
fifteen problems per paper, so a single lucky guess moves the score about seven
points. When two models are three points apart on AIME, you have learned
nothing at all.

Ask whether the gap you are looking at is bigger than one or two items. If a
source does not say how many runs it averaged, assume one.

## 4. Is everyone already at the ceiling?

A benchmark stops being informative once good models cluster at the top. Every
capable model now scores above 80% on HumanEval, so the remaining differences
are mostly noise about which few problems each one happens to fumble.

Saturation is why a benchmark's age matters beyond contamination: the field
moves past it. A high MMLU score in 2026 tells you a model is not broken. It
does not rank anything.

## 5. What precision was it measured at?

Nearly every published score is measured on full-precision weights. Almost
nobody runs those locally — you run a 4-bit quantisation that is a quarter of
the size.

So every benchmark number you read describes a model you are not running. The
gap is usually small for factual tasks and larger for writing quality, but
"usually small" is an impression, not a measurement, because very few people
publish quantised evaluations at all. This is the single biggest gap in public
benchmarking for local use, and it is why this site records the precision of
every score it stores and refuses to imply otherwise.

## The shortest version

A score is a claim about *one test, run once, by someone, on weights that are
probably not the ones you will use*. Read two independent sources before
believing a ranking, prefer the fresher benchmark, ignore gaps smaller than a
couple of items, and treat any single number with the suspicion you would
give a single customer review.
