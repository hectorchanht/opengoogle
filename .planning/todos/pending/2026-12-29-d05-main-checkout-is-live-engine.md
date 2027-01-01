---
title: State and guard that local main is the board's live engine
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D5)
---

The board requires `engine/` from this repo's main checkout, so a local merge runs there after the next restart, whether or not CI saw it. Local `main` was 10 commits ahead of `origin/main` on 2026-12-29. Write this down (README, d06), push the waiting commits, and decide whether the board should load a pinned copy.

**Done when:** README names the coupling; `main` equals `origin/main` with green CI; the pinning decision is recorded.
