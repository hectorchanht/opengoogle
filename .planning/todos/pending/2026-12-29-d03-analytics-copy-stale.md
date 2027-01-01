---
title: Re-inline the current Dawn Analytics module
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D3; B17, B18)
---

`index.html` carries v1.3.0; canonical is v1.5.0 (`duration_s` replaces `duration_bucket`). B17 (quoted text leaks past an apostrophe) and B18 (opt-out in another tab) are still open upstream, as dawn-analytics todos `error-scrub-leaks-typed-text` and `opt-out-in-another-tab`: fix there, then re-inline here. Tests in sections 15, 18 and 20 pin v1.3.0 behaviour and need updating.

**Done when:** `node scripts/check-inline.mjs <index.html>` in dawn-analytics exits 0, and a CI step here fails when the copy goes stale.
