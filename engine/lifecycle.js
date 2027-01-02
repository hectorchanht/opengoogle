#!/usr/bin/env node
'use strict'
// OpenGoogle lifecycle — which canon entries the score would promote or demote, and why. DRY RUN:
// it writes a report and a log, and never touches the vault.
//   node engine/lifecycle.js           grade now, write the report, print the counts
//   node engine/lifecycle.js --list    also print every move with its reason (canon file names: keep it local)
//   node engine/lifecycle.js --record-review <review.json>   keep the review, take the bar anew, grade
//
// No second scorer: every score is opengoogle.pagerank over opengoogle.linkGraph. What is added here:
//  - Peer score. Canon files are the TrustRank seeds, so each one gets rank just for being a seed.
//    A canon file is therefore scored with itself taken out of the seed set (Eigenfactor's rule: a
//    citation to yourself counts zero). 1 = the average file.
//  - Bars with hysteresis. Promote bar = median peer score of the canon files other canon files cite;
//    demote bar = half of it. The median moves when files leave, so it is taken when a review is recorded
//    and stays until the next one (recordReview); `bar.present` shows where it would be now.
//  - Kind. Citations show use, not what a file is. A note that says it is a report, a brief or a work
//    state is never a promotion, a canon file that says it is a runbook, a method or a map never a
//    demotion. The rule is data, engine/kinds.json, which dawn-ai's md_grader.py reads too.
//  - Second evidence. Promote also needs citations from 2 folders; demote also needs the file itself
//    to be unchanged for STALE_DAYS (Penguin 4.0: never demote on inbound links alone). A canon file
//    under the bar but recently changed, or with no edit date, is "watch".
//  - Edit dates. A file time shared to the minute with another file is a batch write (a copy job),
//    not an edit. The newest date the file itself states, up to that write, then stands in.
//  - Rulings. A canon file that holds a line marked GOLD under Hector's name is never a demotion,
//    whatever its score; it is listed as "held".
//  - Text that says a job wrote it (a run stamp, a generated block) cites nothing: opengoogle.writtenText.
//  - Mirror-tier files are copies of canon, so they are not graded, and a copy is no extra endorser.
// The handpicks are never an input. handpickCheck() compares the result with them afterwards.
//
// The board's canon tick runs this when the canon signature changed (agent-board canonsearch.refreshTick).
// Files, in $OPENGOOGLE_HOME (default ~/.opengoogle), outside this public repo:
//   lifecycle-latest.json   the last report; its `at` is the heartbeat
//   lifecycle-log.jsonl     one line each time a move enters or leaves the list
//   lifecycle-reviews.jsonl one line per recorded review; the last one holds the bar in force
const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const og = require('./opengoogle.js')

const KINDS = require('./kinds.json')

const VERSION = 4 // 2 = mention edges, edit dates, rulings held; 3 = generated text cites nothing; 4 = fixed bar, kind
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

const readText = (root, f) => { try { return fs.readFileSync(path.join(root, f), 'utf8') } catch { return '' } }
const holdsRuling = text => text.split('\n').some(l => /Hector/.test(l) && /\bGOLD\b/.test(l))

// → { kind, standing } as the file's own first lines say, or null.
const kindRules = KINDS.rules.map(r => ({ ...r, re: new RegExp(r.line, 'i') }))
function kindOf(text) {
  for (const l of text.split('\n', KINDS.lines)) for (const r of kindRules) if (r.re.test(l)) return { kind: r.kind, standing: r.standing }
  return null
}

// → { file: { written, edited, from } } in ms. written = the file time. edited = that time when it is
// the file's own, else the newest date the text states up to it, else null.
function editDates(root, files) {
  const written = {}, perMinute = new Map(), out = {}
  for (const f of files) {
    try { written[f] = fs.statSync(path.join(root, f)).mtimeMs } catch { continue }
    const m = Math.floor(written[f] / 60000); perMinute.set(m, (perMinute.get(m) || 0) + 1)
  }
  for (const f of files) {
    const w = written[f]
    if (w === undefined) { out[f] = { written: null, edited: null, from: 'unreadable' }; continue }
    if (perMinute.get(Math.floor(w / 60000)) === 1) { out[f] = { written: w, edited: w, from: 'file time' }; continue }
    const stated = (readText(root, f).match(/(?<!\d)20\d\d-\d\d-\d\d(?!\d)/g) || []).concat(path.basename(f).match(/20\d\d-\d\d-\d\d/g) || []).map(d => Date.parse(d)).filter(d => d <= w)
    out[f] = stated.length ? { written: w, edited: Math.max(...stated), from: 'date in the text' } : { written: w, edited: null, from: 'batch write' }
  }
  return out
}

// fixed: the last recorded review ({ at, bar }), or null = take the bar from the present canon.
function grade(map, { now = Date.now(), root = map.root, fixed = null } = {}) {
  const tier = tiersOf(map)
  const files = Object.keys(tier).sort()
  const canon = files.filter(f => tier[f] === 'canon')
  const graph = og.linkGraph(root, files, { mentions: true, written: true, copies: new Set(files.filter(f => tier[f] === 'mirror')) })
  const citedBy = new Map(files.map(f => [f, []]))
  let edges = 0, mentions = 0
  for (const [from, tos] of graph.out) for (const [to, w] of tos) { w === og.EDGE.mention ? mentions++ : edges++; if (tier[from] !== 'mirror') citedBy.get(to).push(from) }

  const N = files.length, score = {}
  // No other canon file to start from = nobody to endorse it (an empty seed set would mean "all files").
  for (const f of canon) score[f] = canon.length > 1 ? og.pagerank(graph, { seeds: canon.filter(c => c !== f) }).rank[f] * N : 0
  const all = canon.length ? og.pagerank(graph, { seeds: canon }).rank : {}
  for (const f of files) if (tier[f] === 'vault') score[f] = (all[f] || 0) * N

  const cited = canon.filter(f => score[f] > 0)
  const present = median(cited.map(f => score[f]))
  const bar = { promote: fixed ? fixed.bar : present }
  bar.demote = bar.promote / 2

  const dates = editDates(root, files), days = t => t === null ? null : Math.floor((now - t) / DAY)
  const facts = f => ({ file: f, score: r2(score[f]), citedBy: citedBy.get(f), ageDays: days(dates[f].edited), ageFrom: dates[f].from })
  const promote = [], demote = [], watch = [], near = [], held = []
  // No canon file cites another: there is no bar, so nothing may move.
  if (present > 0) {
    for (const f of files) {
      if (tier[f] === 'vault' && score[f] > 0) {
        const x = facts(f), folders = new Set(x.citedBy.map(c => path.posix.dirname(c))).size
        const high = score[f] >= bar.promote, wide = folders >= MIN_FOLDERS
        const why = `score ${x.score} ${high ? '>=' : '<'} promote bar ${r2(bar.promote)}; cited from ${folders} folder(s), ${MIN_FOLDERS} needed`
        const k = high && wide && kindOf(readText(root, f)), passing = k && !k.standing
        ;(high && wide && !passing ? promote : near).push({ ...x, ...(passing && { kind: k.kind }), why: passing ? `${why}; says it is a ${k.kind}, never promoted` : why })
      } else if (tier[f] === 'canon' && score[f] < bar.demote) {
        // The stated date may miss a later edit, so the last write must be old as well.
        const x = facts(f), old = x.ageDays !== null && x.ageDays >= STALE_DAYS && days(dates[f].written) >= STALE_DAYS
        const why = `score ${x.score} < demote bar ${r2(bar.demote)}; ${x.ageDays === null ? 'edit date unknown' : `last edit ${x.ageDays} day(s) ago (${x.ageFrom}), last write ${days(dates[f].written)}`}, ${STALE_DAYS} needed`
        const text = old ? readText(root, f) : '', k = kindOf(text)
        if (holdsRuling(text)) held.push({ ...x, why: why + '; holds a GOLD ruling, never demoted' })
        else if (k && k.standing) held.push({ ...x, kind: k.kind, why: `${why}; says it is a ${k.kind}, never demoted` })
        else (old ? demote : watch).push({ ...x, why })
      }
    }
  }
  const byScore = (a, b) => b.score - a.score || (a.file < b.file ? -1 : 1)
  for (const l of [promote, demote, watch, near, held]) l.sort(byScore)
  return {
    version: VERSION, dryRun: true, signature: map.signature, at: new Date(now).toISOString(),
    counts: { files: N, edges, mentions, generated: graph.generated.length, canon: canon.length, mirror: files.filter(f => tier[f] === 'mirror').length, vault: files.filter(f => tier[f] === 'vault').length,
      canonCitedByCanon: cited.length, vaultCitedByCanon: promote.length + near.length },
    bar: { promote: r2(bar.promote), demote: r2(bar.demote), staleDays: STALE_DAYS, minFolders: MIN_FOLDERS, present: r2(present), review: fixed ? fixed.at : null },
    promote, demote, watch, near, held,
    present, // unrounded: what recordReview keeps
  }
}

// Compare a report with the handpicks. Two questions, misses included:
//  - of the notes Hector reacted to, how many would the score promote, or reach at all?
//  - of the canon files it would demote, how many hold a ruling marked GOLD under Hector's name?
//    Zero by rule since version 2, so it only tests the rule; `held` says how many that rule kept.
function handpickCheck(map, report, { root = map.root } = {}) {
  const text = f => readText(root, f)
  const picks = Object.keys(tiersOf(map)).filter(f => f.startsWith(PICKS_DIR) && /^---\n[\s\S]*?^reaction:\s*\S/m.test(text(f)))
  const has = list => { const s = new Set(list.map(x => x.file)); return picks.filter(f => s.has(f)).length }
  const promoted = has(report.promote)
  return { picks: picks.length, promoted, missed: picks.length - promoted, reached: promoted + has(report.near), demoted: report.demote.length, demotedWithGold: report.demote.filter(x => holdsRuling(text(x.file))).length, held: report.held.filter(x => !x.kind).length }
}

const homeDir = () => process.env.OPENGOOGLE_HOME || path.join(os.homedir(), '.opengoogle')
const latestFile = () => path.join(homeDir(), 'lifecycle-latest.json')
const logFile = () => path.join(homeDir(), 'lifecycle-log.jsonl')
function latest() { try { return JSON.parse(fs.readFileSync(latestFile(), 'utf8')) } catch { return null } }

const reviewsFile = () => path.join(homeDir(), 'lifecycle-reviews.jsonl')
// Every recorded review, oldest first. A line that cannot be read stops the run: a guessed bar would move files.
function reviews() {
  let t
  try { t = fs.readFileSync(reviewsFile(), 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  return t.split('\n').filter(Boolean).map((l, i) => {
    let r
    try { r = JSON.parse(l) } catch { r = null }
    if (!r || !r.at || !(r.bar > 0)) throw new Error(`${reviewsFile()} line ${i + 1} holds no review; repair it before grading`)
    return r
  })
}
const lastReview = () => reviews().pop() || null

// Keep a review's result and take the bar from the canon as it is now. file = [{ file, move, right }, …],
// move = promote | demote | anything else for a control. The same review twice is refused: it would move the bar.
function recordReview(file, { nav = navigator(), now = Date.now() } = {}) {
  const bytes = fs.readFileSync(file), rows = JSON.parse(bytes), md5 = crypto.createHash('md5').update(bytes).digest('hex')
  const bad = !Array.isArray(rows) || !rows.length || rows.some(r => !r || !r.file || !r.move || typeof r.right !== 'boolean')
  if (bad) throw new Error('not a review: every row needs file, move and right (true or false)')
  if (!rows.some(r => r.move === 'promote' || r.move === 'demote')) throw new Error('not a review: it judges no move')
  if (reviews().some(r => r.md5 === md5)) throw new Error('this review is already recorded; the bar stays')
  const tally = {}
  for (const r of rows) { const t = tally[r.move] || (tally[r.move] = { judged: 0, right: 0 }); t.judged++; if (r.right) t.right++ }
  const { present } = grade(readMap(nav), { now })
  if (!(present > 0)) throw new Error('no canon file cites another, so there is no bar to take')
  const review = { at: new Date(now).toISOString(), file: path.resolve(file), md5, tally, bar: present }
  fs.mkdirSync(homeDir(), { recursive: true })
  fs.appendFileSync(reviewsFile(), JSON.stringify(review) + '\n')
  return review
}

// Is the last report about another canon, from older rules, or from before the last review? A newer report is not due: the board
// keeps this module in memory, and after an update it must not ask for the same run every minute.
function due(map) {
  const l = latest(), v = lastReview()
  return !l || l.signature !== map.signature || !(l.version >= VERSION) || (!!v && (l.bar || {}).review !== v.at)
}

const navigator = () => require(require('./cli.js').navigatorPath())
function readMap(nav) {
  const map = nav.read()
  if (!map) throw new Error('no navigator map yet; run the navigator first')
  const problems = og.checkMap(map)
  if (problems.length) throw new Error('navigator map breaks the contract: ' + problems.join('; '))
  return map
}

function run({ nav = navigator(), now = Date.now() } = {}) {
  const map = readMap(nav)
  const prev = latest()
  const { present, ...report } = grade(map, { now, fixed: lastReview() })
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

module.exports = { VERSION, STALE_DAYS, MIN_FOLDERS, tiersOf, editDates, kindOf, grade, handpickCheck, latest, lastReview, recordReview, due, run }

if (require.main === module) {
  const at = process.argv.indexOf('--record-review')
  if (at > 0) console.log(JSON.stringify({ recorded: recordReview(process.argv[at + 1] || '') }))
  const { report: r, logged } = run()
  console.log(JSON.stringify({ dryRun: true, at: r.at, ...r.counts, bar: r.bar, promote: r.promote.length, demote: r.demote.length, watch: r.watch.length, near: r.near.length, held: r.held.length, handpicks: r.handpicks, logged }))
  if (process.argv.includes('--list')) for (const k of ['promote', 'near', 'demote', 'held', 'watch']) for (const x of r[k]) console.log(`${k}\t${x.file}\t${x.why}`)
}
