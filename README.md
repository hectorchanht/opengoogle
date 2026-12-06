# OpenGoogle

Dawn's search-and-ranking app. Live: https://opengoogle.dawnstudio.app/

Status: Turn 1 v0 — the inward engine ranks the Dawn vault/canon on Dawn's own machine, provenance on every result. Not public yet (Turn 2 waits on the dogfood gate).

## Engine (Turn 1 v0)
- `engine/opengoogle.js` — ranking: vault link graph (`[[wikilinks]]` + relative `.md` links), PageRank with TrustRank seeds (canon-tier files), bridge-term specificity (a bridge term naming many nodes weighs less), provenance (file, line, MD5, source line; stale lines flagged, never dropped).
- `engine/cli.js` — `node engine/cli.js "<query>"` (`--json`, `--status`).
- The concept map is **not** built here. It comes from the Canon Navigator (agent-board `navigator.js`, its own `canon-glossary.json` for EN↔ZH gaps). Set `OPENGOOGLE_NAVIGATOR` to its path if it is not under `~/agent-board`. Ranks are cached per navigator signature in `$OPENGOOGLE_HOME` (default `~/.opengoogle`) — canon text never lands in this public repo.

## Tests
- `node test.js` — seam tests on a synthetic fixture vault (`test/fixture-vault`, map built by the real navigator into `test/fixture-nav.json`). CI runs it on every push.
- `node test-live.js` — the acceptance on the real canon (注意力閘 ≡ "attention gate" → same node at PIN, provenance verified against disk). Needs the vault; exit 2 = cannot run here.
