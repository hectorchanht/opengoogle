---
title: Resolve path-style, titled and angle-bracket links
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D2; B9, B12)
---

`linkGraph` drops `[[Sub/Target]]`, `[a](x.md "title")` and `[b](<two words.md>)`. Some of the dropped links point at canon seed files, so authority is computed on an incomplete graph. Try the vault-relative path first, then the basename. Bump `RANKS_VERSION`, or cached ranks keep the old graph.

**Done when:** The B9 and B12 pins become `ok()`; edge counts before and after on the real vault are noted.
