---
title: Fix query matching for mixed and accented text
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D2; B1, B7, B14, B16)
---

`key()` glues Latin to Han, so mixed EN+中文 queries (B7) and mixed titles (B14) lose their Latin match. Accented EN bridge terms never bridge (B1). The takeaway fallback matches inside Latin words, which also hides real misses from the dogfood log (B16). Do d10 first or with it: the navigator has its own copy of `key()`.

**Done when:** The B1, B7, B14 and B16 pins in `test.js` become `ok()`; `node test-live.js` passes.
