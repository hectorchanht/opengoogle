---
title: Judge staleness on the full source line
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D2; B13, B15)
---

`withProvenance` tests the 240-character excerpt, so a title further along its line is flagged stale (21 of 35 such flags were false on 2026-12-21). A title made only of emoji is never flagged (B13). Test the full line and cut only the displayed text.

**Done when:** The B13 and B15 pins become `ok()`.
