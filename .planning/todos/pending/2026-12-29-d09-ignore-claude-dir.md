---
title: Ignore .claude/ and remove merged worktrees
created: 2026-12-29
severity: low
source: .planning/audits/drift-2026-12-29.md (D9)
---

Add a `.gitignore` with `.claude/`. Nine worktrees from the coverage passes are merged into `main` and can be removed once no session uses them. Until then, run dup-sweep in a clean worktree: in the main checkout it counts the copies.

**Done when:** `git status` is clean in the main checkout, and dup-sweep there gives the same count as in a clean worktree.
