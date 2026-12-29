---
title: Keep one copy of key()
created: 2026-12-29
severity: low
source: .planning/audits/drift-2026-12-29.md (D10)
---

`key()`, `HAN`, `EMOJI` and `STOP` are copied in agent-board `navigator.js:39-50` and `:117`. Reuse this engine's `key` there, since the navigator already loads the engine, or compare both copies in `test-live.js`.

**Done when:** One definition is left, or `test-live.js` fails when the two differ.
