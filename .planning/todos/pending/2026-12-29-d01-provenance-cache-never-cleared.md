---
title: Clear or key the provenance cache so the board returns true MD5s
created: 2026-12-29
severity: high
source: .planning/audits/drift-2026-12-29.md (D1, B4)
---

`fileFacts` in `engine/opengoogle.js:235-245` caches MD5 and lines until `clearCache()`, which nothing calls. In the board, an edited canon file keeps its old MD5 and a moved line is wrongly flagged stale. Key the cache on mtime and size (one stat per file), so no host has to remember to clear it. The board must restart to load the fix.

**Done when:** The B4 pin in `test.js:279` becomes an `ok()`, and a test edits a file, rebuilds the map and gets the new MD5 with `stale: false`.
