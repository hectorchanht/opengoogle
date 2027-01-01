#!/usr/bin/env node
'use strict'
// OpenGoogle lifecycle — which canon entries the score would promote or demote, and why. DRY RUN:
// it writes a report and a log, and never touches the vault.
//   node engine/lifecycle.js           grade now, write the report, print the counts
//   node engine/lifecycle.js --list    also print every move with its reason (canon file names: keep it local)
//
// No second scorer: every score is opengoogle.pagerank over opengoogle.linkGraph. What is added here:
//  - Peer score. Canon files are the TrustRank seeds, so each one gets rank just for being a seed.
//    A canon file is therefore scored with itself taken out of the seed set (Eigenfactor's rule: a
//    citation to yourself counts zero). 1 = the average file.
//  - Bars with hysteresis. Promote bar = median peer score of the canon files other canon files cite;
//    demote bar = half of it.
//  - Second evidence. Promote also needs citations from 2 folders; demote also needs the file itself
//    to be unchanged for STALE_DAYS (Penguin 4.0: never demote on inbound links alone). A canon file
//    under the bar but recently changed is "watch".
//  - Mirror-tier files are copies of canon, so they are not graded, and a copy is no extra endorser.
// The handpicks are never an input. handpickCheck() compares the result with them afterwards.
//
// The board's canon tick runs this when the canon signature changed (agent-board canonsearch.refreshTick).
// Files, in $OPENGOOGLE_HOME (default ~/.opengoogle), outside this public repo:
//   lifecycle-latest.json   the last report; its `at` is the heartbeat
//   lifecycle-log.jsonl     one line each time a move enters or leaves the list
const fs = require('fs')
const path = require('path')
const os = require('os')
const og = require('./opengoogle.js')

const VERSION = 1
const STALE_DAYS = 30
const MIN_FOLDERS = 2
const DAY = 86400000
const PICKS_DIR = '❤️ 反應珍藏/' // Hector's reacted replies, one note each, `reaction:` in the frontmatter

const median = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0 }
const r2 = x => +x.toFixed(2)

// A file's tier is the best tier any of its nodes gives it.
function tiersOf(map) {
  const order = { canon: 0, mirror: 1, vault: 2 }, tier = {}
  for (const n of map.nodes) for (const l of n.locations) if (!(l.file in tier) || order[l.tier] < order[tier[l.file]]) tier[l.file] = l.tier
  return tier
}

function grade(map, { now = Date.now(), root = map.root } = {}) {
  const tier = tiersOf(map)
  const files = Object.keys(tier).sort()
  const canon = files.filter(f => tier[f] === 'canon')
  const graph = og.linkGraph(root, files)
  const citedBy = new Map(files.map(f => [f, []]))
  let edges = 0
  for (const [from, tos] of graph.out) for (const to of tos) { edges++; if (tier[from] !== 'mirror') citedBy.get(to).push(from) }

  const N = files.length, score = {}
  // No other canon file to start from = nobody to endorse it (an empty seed set would mean "all files").
  for (const f of canon) score[f] = canon.length > 1 ? og.pagerank(graph, { seeds: canon.filter(c => c !== f) }).rank[f] * N : 0
  const all = canon.length ? og.pagerank(graph, { seeds: canon }).rank : {}
  for (const f of files) if (tier[f] === 'vault') score[f] = (all[f] || 0) * N

  const cited = canon.filter(f => score[f] > 0)
  const bar = { promote: median(cited.map(f => score[f])) }
  bar.demote = bar.promote / 2

  const facts = f => {
    let ageDays = null
    try { ageDays = Math.floor((now - fs.statSync(path.join(root, f)).mtimeMs) / DAY) } catch {}
    return { file: f, score: r2(score[f]), citedBy: citedBy.get(f), ageDays }
  }
  const promote = [], demote = [], watch = [], near = []
  // No canon file cites another: there is no bar, so nothing may move.
  if (bar.promote > 0) {
    for (const f of files) {
      if (tier[f] === 'vault' && score[f] > 0) {
        const x = facts(f), folders = new Set(x.citedBy.map(c => path.posix.dirname(c))).size
        const high = score[f] >= bar.promote, wide = folders >= MIN_FOLDERS
        const why = `score ${x.score} ${high ? '>=' : '<'} promote bar ${r2(bar.promote)}; cited from ${folders} folder(s), ${MIN_FOLDERS} needed`
        ;(high && wide ? promote : near).push({ ...x, why })
      } else if (tier[f] === 'canon' && score[f] < bar.demote) {
        const x = facts(f), old = x.ageDays !== null && x.ageDays >= STALE_DAYS
        const why = `score ${x.score} < demote bar ${r2(bar.demote)}; ${x.ageDays === null ? 'age unknown' : 'unchanged for ' + x.ageDays + ' day(s)'}, ${STALE_DAYS} needed`
        ;(old ? demote : watch).push({ ...x, why })
      }
    }
  }
  const byScore = (a, b) => b.score - a.score || (a.file < b.file ? -1 : 1)
  for (const l of [promote, demote, watch, near]) l.sort(byScore)
  return {
    version: VERSION, dryRun: true, signature: map.signature, at: new Date(now).toISOString(),
    counts: { files: N, edges, canon: canon.length, mirror: files.filter(f => tier[f] === 'mirror').length, vault: files.filter(f => tier[f] === 'vault').length,
      canonCitedByCanon: cited.length, vaultCitedByCanon: promote.length + near.length },
    bar: { promote: r2(bar.promote), demote: r2(bar.demote), staleDays: STALE_DAYS, minFolders: MIN_FOLDERS },
    promote, demote, watch, near,
  }
}

// Compare a report with the handpicks. Two questions, misses included:
//  - of the notes Hector reacted to, how many would the score promote, or reach at all?
//  - of the canon files it would demote, how many hold a ruling marked GOLD under Hector's name?
function handpickCheck(map, report, { root = map.root } = {}) {
  const text = f => { try { return fs.readFileSync(path.join(root, f), 'utf8') } catch { return '' } }
  const picks = Object.keys(tiersOf(map)).filter(f => f.startsWith(PICKS_DIR) && /^---\n[\s\S]*?^reaction:\s*\S/m.test(text(f)))
  const has = list => { const s = new Set(list.map(x => x.file)); return picks.filter(f => s.has(f)).length }
  const gold = f => text(f).split('\n').some(l => /Hector/.test(l) && /\bGOLD\b/.test(l))
  const promoted = has(report.promote)
  return { picks: picks.length, promoted, missed: picks.length - promoted, reached: promoted + has(report.near), demoted: report.demote.length, demotedWithGold: report.demote.filter(x => gold(x.file)).length }
}

const homeDir = () => process.env.OPENGOOGLE_HOME || path.join(os.homedir(), '.opengoogle')
const latestFile = () => path.join(homeDir(), 'lifecycle-latest.json')
const logFile = () => path.join(homeDir(), 'lifecycle-log.jsonl')
function latest() { try { return JSON.parse(fs.readFileSync(latestFile(), 'utf8')) } catch { return null } }

// Is the last report about another canon, or from older rules? A newer report is not due: the board
// keeps this module in memory, and after an update it must not ask for the same run every minute.
function due(map) { const l = latest(); return !l || l.signature !== map.signature || !(l.version >= VERSION) }

function run({ nav = require(require('./cli.js').navigatorPath()), now = Date.now() } = {}) {
  const map = nav.read()
  if (!map) throw new Error('no navigator map yet; run the navigator first')
  const problems = og.checkMap(map)
  if (problems.length) throw new Error('navigator map breaks the contract: ' + problems.join('; '))
  const prev = latest()
  const report = grade(map, { now })
  report.handpicks = handpickCheck(map, report)
  const names = (r, k) => new Set(((r && r[k]) || []).map(x => x.file))
  const change = { at: report.at, signature: report.signature, counts: report.counts, bar: report.bar, handpicks: report.handpicks }
  let moved = !prev
  for (const k of ['promote', 'demote']) {
    const was = names(prev, k), is = names(report, k)
    change[k] = { total: is.size, entered: report[k].filter(x => !was.has(x.file)), left: [...was].filter(f => !is.has(f)) }
    if (change[k].entered.length || change[k].left.length) moved = true
  }
  fs.mkdirSync(homeDir(), { recursive: true })
  // Log first: if the report write fails, the next run logs the change again instead of losing it.
  if (moved) fs.appendFileSync(logFile(), JSON.stringify(change) + '\n')
  fs.writeFileSync(latestFile() + '.tmp', JSON.stringify(report, null, 1))
  fs.renameSync(latestFile() + '.tmp', latestFile())
  return { report, logged: moved }
}

module.exports = { VERSION, STALE_DAYS, MIN_FOLDERS, tiersOf, grade, handpickCheck, latest, due, run }

if (require.main === module) {
  const { report: r, logged } = run()
  console.log(JSON.stringify({ dryRun: true, at: r.at, ...r.counts, bar: r.bar, promote: r.promote.length, demote: r.demote.length, watch: r.watch.length, near: r.near.length, handpicks: r.handpicks, logged }))
  if (process.argv.includes('--list')) for (const k of ['promote', 'near', 'demote', 'watch']) for (const x of r[k]) console.log(`${k}\t${x.file}\t${x.why}`)
}
