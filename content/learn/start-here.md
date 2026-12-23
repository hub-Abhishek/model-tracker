---
title: Start here
summary: A path through this, in order, for someone who has not run a model on their own machine before.
order: 0
spine: true
---

If you are new to this, the honest problem is not that the information is
missing. It is that almost all of it is written for people who already know
which question they are asking, and the vocabulary arrives before the reason
for it. This path is an attempt to fix the order.

## What you will be able to answer

By the end you should be able to work out, without asking anyone:

- whether a given model will run on your machine, and at what context length;
- which quantisation to download, and why the obvious choice is usually wrong;
- what a benchmark score does and does not tell you about a model this size;
- which model to pick for the specific thing you want to do.

Four questions, four stages. Each stage is short, and the pieces are ordered so
nothing uses a term it has not already explained.

## Before you read anything

Open the [fit engine](../index.html), pick your machine from the list, and look
at what comes back. Nothing on that page will fully make sense yet — that is
the point. You will recognise the columns one at a time as you go, and having
seen the real numbers for your own hardware first makes the rest concrete
rather than abstract.

If your machine is not in the list, pick the closest one and
[tell us](https://github.com/hub-abhishek/model-tracker/issues) what is
missing.

## How long this takes

Under an hour of reading for the whole path. Stage 1 alone is enough to get a
model running. Stages 2 and 3 are what stop you wasting a weekend on a model
that was never going to work, and they are the ones most guides skip.

## One thing worth knowing up front

A model you can run at home is **not** a frontier model, and no amount of
tuning will make it one. What it is instead: free to run, private, available
offline, unchanging under you, and — for a surprising number of real jobs —
entirely sufficient. The useful skill is knowing which jobs those are, which is
most of what this path teaches.
