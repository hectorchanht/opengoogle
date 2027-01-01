# OpenGoogle

**[繁體中文](README.md) | [English](README.en.md)**

Dawn's search-and-ranking app. Live: https://opengoogle.dawnstudio.app/

Status: Turn 1 v1 — the engine is the one ranker behind every canon lookup on Dawn's own machine (the Canon Navigator's `query()` and the agent board's `/api/canon/search`), provenance on every result. Not public yet (Turn 2 waits on the dogfood gate: a week of agent lookups, misses logged by the board).

## Engine (Turn 1 v1)
- `engine/opengoogle.js` — ranking: vault link graph (`[[wikilinks]]` + relative `.md` links), PageRank with TrustRank seeds (canon-tier files), bridge-term specificity (a bridge term naming many nodes weighs less), freshness (its own small signal: primary file age, 30-day half-life), provenance (file, line, MD5, source line; stale lines flagged, never dropped).
- `engine/cli.js` — `node engine/cli.js "<query>"` (`--json`, `--status`, `--rebuild`). Reads the navigator's map as built; the board's `canon-nav` tick rebuilds it, never a query.
- `engine/lifecycle.js` — dry run of promote/demote on the same scores (`--list` prints each move and its reason). It writes a report and a log in `$OPENGOOGLE_HOME`, never the vault. The board's `canon-nav` tick runs it when the canon changes. It also reads mentions (a file named in running text, weight 0.3 against 1 for a link); search ranks by links only. A file time shared by a batch write is not an edit date, and a canon file holding a GOLD ruling is never a demotion. Its picks are checked against the founder's handpicks, which are never an input.
- On the board: `curl -s 'localhost:3232/api/canon/search?q=<query>'` — same engine, map and ranks already in memory; zero-result queries land in the board's miss log (`/api/canon/search/misses`).
- The concept map is **not** built here. It comes from the Canon Navigator (`~/agent-board/navigator.js`, its own `canon-glossary.json` for EN↔ZH gaps); the navigator's `query()` delegates here, so there is one scorer. Set `OPENGOOGLE_NAVIGATOR` only if the board is elsewhere. Ranks are cached per navigator signature in `$OPENGOOGLE_HOME` (default `~/.opengoogle`) — canon text never lands in this public repo.

## Tests
- `node test.js` — seam tests on a synthetic fixture vault (`test/fixture-vault`, map built by the real navigator into `test/fixture-nav.json`). CI runs it on every push.
- `node test-live.js` — the acceptance on the real canon (注意力閘 ≡ "attention gate" → same node at PIN, provenance verified against disk). Needs the vault; exit 2 = cannot run here.
