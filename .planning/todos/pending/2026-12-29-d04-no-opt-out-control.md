---
title: Give visitors a working analytics opt-out
created: 2026-12-29
severity: medium
source: .planning/audits/drift-2026-12-29.md (D4)
---

The page comment promises an opt-out in the footer or settings, but nothing calls `DA.setOptOut`. The footer is the shared Dawn chrome, so check whether the control belongs there before adding one only here.

**Done when:** A visitor can turn analytics off and on again on the page, in both languages, and a test covers it.
