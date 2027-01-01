---
title: A failed ranks-cache write must not fail the query
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D2; B10)
---

`engine/cli.js:43-45`: an unwritable `OPENGOOGLE_HOME`, or two processes sharing `ranks.json.tmp`, throws although the ranks are already in memory. Use a per-process tmp name and turn a write failure into a warning on stderr.

**Done when:** Both B10 pins become `ok()`.
