---
title: Fix the two minor known bugs
created: 2026-12-29
severity: low
source: .planning/audits/drift-2026-12-29.md (D2; B6, B19)
---

`scripts/dawn-chrome.mjs` passes a percent-encoded repo path when a folder name has a space: use `fileURLToPath`. `pagerank` counts a repeated seed twice: remove repeats on entry.

**Done when:** The B6 and B19 pins become `ok()`.
