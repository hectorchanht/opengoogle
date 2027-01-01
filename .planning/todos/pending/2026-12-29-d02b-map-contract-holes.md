---
title: Make checkMap cover every field the engine reads
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D2; B2, B3, B5, B8, B11)
---

`checkMap` samples 50 nodes and accepts empty `locations`, a missing `signature`, and non-list bridge values; null nodes throw. Check all nodes and those fields, and report problems instead of throwing. B8 (map edited in place) needs its own decision: document maps as immutable, or detect the change.

**Done when:** The B2, B3, B5, B8 and B11 pins become `ok()`; time the full check on the real map (about 20k nodes) and note it.
