---
title: Move CI off Node 20 and the v4 actions
created: 2026-12-29
severity: low
source: .planning/audits/drift-2026-12-29.md (D11)
---

`test.yml` uses Node 20, past end of life, while `dawn-publish.yml` uses 24. Use one supported version, and move `checkout` and `setup-node` to current majors. `smoke.yml` is vendored from dawn-test-kit and `dawn-publish.yml` is shared: change those upstream.

**Done when:** `test.yml` runs green on a supported Node version.
