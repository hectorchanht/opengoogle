#!/usr/bin/env node
'use strict'
// OpenGoogle CLI — search the Dawn canon on this machine.
//   node engine/cli.js "<query>"          ranked results with provenance
//   node engine/cli.js --json "<query>"   the same as JSON
//   node engine/cli.js --status           navigator map + rank index facts
// The concept map comes from the Canon Navigator (agent-board navigator.js): its own rebuild()
// keeps it fresh (a no-op when the vault is unchanged). Ranks are cached per navigator signature
// in $OPENGOOGLE_HOME (default ~/.opengoogle), outside this public repo: canon text never lands here.
const fs = require('fs')
const path = require('path')
const os = require('os')
const og = require('./opengoogle.js')

function navigatorPath() {
  const cands = [process.env.OPENGOOGLE_NAVIGATOR,
    path.join(os.homedir(), 'agent-board', 'navigator.js'),
    path.join(os.homedir(), 'agent-board', '.claude', 'worktrees', 'canon-navigator', 'navigator.js')].filter(Boolean)
  const hit = cands.find(p => fs.existsSync(p))
  if (!hit) throw new Error('Canon Navigator not found; set OPENGOOGLE_NAVIGATOR. Tried: ' + cands.join(', '))
  return hit
}

function open() {
  const nav = require(navigatorPath())
  nav.rebuild()
  const map = nav.read()
  const problems = og.checkMap(map)
  if (problems.length) throw new Error('navigator map breaks the contract: ' + problems.join('; '))
  const home = process.env.OPENGOOGLE_HOME || path.join(os.homedir(), '.opengoogle')
  const file = path.join(home, 'ranks.json')
  let ranks = null
  try { ranks = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
  if (!ranks || ranks.signature !== map.signature) {
    ranks = og.buildRanks(map, map.root)
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(ranks))
    fs.renameSync(file + '.tmp', file)
  }
  return { nav, map, ranks }
}

function run(q, { limit = 8 } = {}) {
  const { map, ranks } = open()
  return og.withProvenance(og.search(map, ranks, q, { limit }), map.root)
}

module.exports = { navigatorPath, open, run }

if (require.main === module) {
  const args = process.argv.slice(2)
  const json = args[0] === '--json' && args.shift()
  const q = args.join(' ')
  if (!q || q === '--status') {
    const { map, ranks } = open()
    console.log(JSON.stringify({ navigator: navigatorPath(), root: map.root, nodes: map.nodes.length, bridgeTerms: Object.keys(map.bridge).length,
      signature: map.signature, rankedFiles: ranks.files, seeds: ranks.seeds, edges: ranks.edges, iterations: ranks.iterations }, null, 1))
  } else {
    const r = run(q)
    if (json) console.log(JSON.stringify(r, null, 1))
    else {
      console.log('forms: ' + r.forms.map(f => f.form + (f.how === 'direct' ? '' : ` (via ${f.via}, w=${f.weight}, df=${f.df})`)).join(' | '))
      for (const x of r.results) {
        console.log(`#${x.rank}  ${x.score}  ${x.title}  [${x.tier}] ${x.id}  match=${x.signals.match} auth=${x.signals.authority} via ${x.matched.how}:${x.matched.form}`)
        for (const p of x.provenance) console.log(`      ${p.file}:${p.line}  md5=${p.md5}${p.stale ? '  STALE: ' + p.stale : ''}`)
      }
    }
  }
}
