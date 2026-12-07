---
description: Update the roadmap and decision log
allowed-tools: Read, Edit, Write, Bash(git log *), Bash(git diff *)
---

Bring `docs/ROADMAP.md` up to date.

This file is how the project survives being built across sessions by an agent
that starts each one cold. Keeping it accurate is worth more than keeping it
tidy.

## What to add

1. **Decisions** made since the last update, each with a date and the *reason*.
   The reason is the valuable part: a decision without its rationale gets
   re-litigated in three weeks. Never delete a decision — supersede it with a
   later row.

2. **Shipped** items, as one line each.

3. **Pending** items, re-ordered by value per effort if that has changed.
   Anything you propose is marked as proposed by Claude. Do not promote your
   own suggestion to a decision; only the owner's agreement does that.

4. **Open questions** for the owner. Keep these short and genuinely blocking.
   Remove ones that have been answered, recording the answer as a decision.

5. **Explicitly not doing** — add anything that was considered and rejected,
   with why. This section exists to stop the same idea being re-proposed every
   few sessions.

## How to find what changed

```bash
git log --oneline -20
```

Read the commit bodies: this project's commits record data corrections and
reasoning, not just file lists.

## Rules

- A bug that was found and fixed belongs in the commit history and, if it
  revealed something about the domain, in `docs/LIMITATIONS.md`. It does not
  belong in the roadmap unless it changed a decision.
- Do not pad. A roadmap nobody reads is worse than none, and the main way that
  happens is listing everything imaginable as pending.
- Update the "Last updated" date.
