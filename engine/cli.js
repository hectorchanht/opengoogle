#!/usr/bin/env node
'use strict'
// OpenGoogle CLI — search the Dawn canon on this machine.
//   node engine/cli.js "<query>"          ranked results with provenance
//   node engine/cli.js --json "<query>"   the same as JSON
//   node engine/cli.js --status           navigator map + rank index facts
//   --rebuild                             run the navigator's source check first (else read its map as is)
// The concept map comes from the Canon Navigator (~/agent-board/navigator.js): the board's tick
// rebuilds it (a no-op when the vault is unchanged). Inside the board, GET /api/canon/search is
// the same engine with the map already in memory. Ranks are cached per navigator signature
// in $OPENGOOGLE_HOME (default ~/.opengoogle), outside this public repo: canon text never lands here.
const fs = require('fs')
const path = require('path')
const os = require('os')
const og = require('./opengoogle.js')

// The navigator lives in the board checkout: ~/agent-board/navigator.js (OPENGOOGLE_NAVIGATOR overrides).
function navigatorPath() {
  const cands = [process.env.OPENGOOGLE_NAVIGATOR, path.join(os.homedir(), 'agent-board', 'navigator.js')].filter(Boolean)
  const hit = cands.find(p => fs.existsSync(p))
  if (!hit) throw new Error('Canon Navigator not found; set OPENGOOGLE_NAVIGATOR. Tried: ' + cands.join(', '))
  return hit
}

// The board's tick keeps the navigator map fresh (navigator.rebuild every REBUILD_MS), so a query
// only reads it: no vault walk, no 10 s cold build per query. rebuild: true runs the source check
// first (CLI --rebuild); a missing map is always built. Ranks are memoised per map object in this
// process and cached per navigator signature on disk.
let memo = null
function open({ nav = require(navigatorPath()), rebuild = false } = {}) {
  let map = rebuild ? null : nav.read()
  if (!map) { nav.rebuild(); map = nav.read() }
  if (!map) throw new Error('navigator produced no map (root ' + nav.VAULT + ')')
  if (memo && memo.map === map) return { nav, map, ranks: memo.ranks }
  const problems = og.checkMap(map)
  if (problems.length) throw new Error('navigator map breaks the contract: ' + problems.join('; '))
  const home = process.env.OPENGOOGLE_HOME || path.join(os.homedir(), '.opengoogle')
  const file = path.join(home, 'ranks.json')
  let ranks = null
  try { ranks = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
  if (!ranks || ranks.signature !== map.signature || ranks.version !== og.RANKS_VERSION) {
    ranks = og.buildRanks(map, map.root)
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(ranks))
    fs.renameSync(file + '.tmp', file)
  }
  memo = { map, ranks }
  return { nav, map, ranks }
}

function run(q, { limit = 8, nav, rebuild = false, now } = {}) {
  const { map, ranks } = open({ nav, rebuild })
  return og.withProvenance(og.search(map, ranks, q, { limit, now }), map.root)
}

module.exports = { navigatorPath, open, run }

if (require.main === module) {
  const args = process.argv.slice(2)
  const flag = f => { const i = args.indexOf(f); return i >= 0 && !!args.splice(i, 1) }
  const json = flag('--json'), rebuild = flag('--rebuild')
  const q = args.join(' ')
  if (!q || q === '--status') {
    const { map, ranks } = open({ rebuild })
    console.log(JSON.stringify({ navigator: navigatorPath(), root: map.root, nodes: map.nodes.length, bridgeTerms: Object.keys(map.bridge).length,
      signature: map.signature, builtAt: new Date(map.builtAt).toISOString(), rankedFiles: ranks.files, seeds: ranks.seeds, edges: ranks.edges, iterations: ranks.iterations }, null, 1))
  } else {
    const r = run(q, { rebuild })
    if (json) console.log(JSON.stringify(r, null, 1))
    else {
      console.log('forms: ' + r.forms.map(f => f.form + (f.how === 'direct' ? '' : ` (via ${f.via}, w=${f.weight}, df=${f.df})`)).join(' | '))
      for (const x of r.results) {
        console.log(`#${x.rank}  ${x.score}  ${x.title}  [${x.tier}] ${x.id}  match=${x.signals.match} auth=${x.signals.authority} fresh=${x.signals.freshness} via ${x.matched.how}:${x.matched.form}`)
        for (const p of x.provenance) console.log(`      ${p.file}:${p.line}  md5=${p.md5}${p.stale ? '  STALE: ' + p.stale : ''}`)
      }
    }
  }
}
