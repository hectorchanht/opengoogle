---
title: Add structured data and a sitemap entry
created: 2026-12-29
severity: low
source: .planning/audits/drift-2026-12-29.md (D12)
---

The page has title, description, canonical and social preview, but no JSON-LD and no sitemap entry. A new `sitemap.xml` must also go on the `_routes.json` allowlist, or it answers 404. Listing the host in the dawnstudio.app sitemap is a change in that repo.

**Done when:** The JSON-LD validates and a sitemap that lists the page answers 200.
