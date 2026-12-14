// OpenGoogle seam tests — `node test.js`. CI runs this on every push; it fails if any seam breaks.
// Seams: (1) the Canon Navigator map contract, (2) the vault link graph, (3) PageRank/TrustRank,
// (4) bridged query forms and their specificity weight, (5) the acceptance test
// (注意力閘 ≡ "attention gate" → same node), (6) provenance on every result, (7) the public page STATUS,
// (8) freshness as its own signal, (9) per-map query tables, (10) the CLI reads the map, never rebuilds per query.
// (11) coverage burn: key/matchScore tiers, link syntaxes, pagerank edge cases, search ordering, the ranks cache, known bugs.
// The fixture map test/fixture-nav.json was produced by the real navigator from test/fixture-vault;
// test-live.js runs the same acceptance against the real vault on Dawn's machine.
'use strict'
const fs = require('fs')
const path = require('path')
const og = require('./engine/opengoogle.js')

let failed = 0, passed = 0
function ok(cond, name) { if (cond) passed++; else { failed++; console.error('FAIL ' + name) } }

const ROOT = path.join(__dirname, 'test', 'fixture-vault')
const map = JSON.parse(fs.readFileSync(path.join(__dirname, 'test', 'fixture-nav.json'), 'utf8'))
const PIN_RULE = 'cn-e01962690e'

// --- (1) navigator map contract ---
ok(og.checkMap(map).length === 0, 'fixture map meets the navigator contract: ' + og.checkMap(map).join('; '))
ok(og.checkMap({ version: 2, nodes: [], bridge: {} }).some(p => /version/.test(p)), 'contract rejects an unknown map version')
ok(og.checkMap({ version: 1, nodes: [{ id: 'x' }], bridge: {} }).some(p => /node shape/.test(p)), 'contract rejects a malformed node')
ok(og.checkMap(null).length > 0, 'contract rejects a missing map')

// --- (2) link graph ---
const files = [...new Set(map.nodes.flatMap(n => n.locations.map(l => l.file)))].sort()
const g = og.linkGraph(ROOT, files)
const pin = 'Dawn Knowledge Base/dawn-anatomy/PIN.md'
const gates = 'Dawn Knowledge Base/dawn-anatomy/human-gates.md'
const ship = 'Dawn Knowledge Base/dawn-anatomy/Ship Pipeline.md'
ok(g.out.get(pin).has(ship), '[[Ship Pipeline]] wikilink resolves by file name')
ok(g.out.get(pin).has(gates), '[text](human-gates.md) relative link resolves')
ok(g.out.get(gates).has(pin) && g.out.get(ship).has(pin), 'back-links to [[PIN]] resolve')
ok(![...g.out.values()].some((s, i) => s.has(files[i])), 'no self-links')

// --- (3) PageRank / TrustRank ---
const pr = og.pagerank(g, { seeds: [pin, gates, ship] })
const total = Object.values(pr.rank).reduce((a, b) => a + b, 0)
ok(Math.abs(total - 1) < 1e-9, 'ranks sum to 1 (' + total + ')')
ok(pr.iterations > 0 && pr.iterations < 200, 'power iteration converges (' + pr.iterations + ' iterations)')
ok(pr.authority[pin] === 1, 'PIN (most linked-to seed) holds top authority')
ok(pr.rank['notes/stall words.md'] < pr.rank[pin] / 10, 'an unlinked non-seed note gets almost no authority')
const uni = og.pagerank({ files: ['a', 'b'], out: new Map([['a', new Set(['b'])], ['b', new Set(['a'])]]) })
ok(Math.abs(uni.rank.a - 0.5) < 1e-9, 'no seeds → uniform teleport (symmetric pair splits 50/50)')
ok(og.pagerank({ files: [], out: new Map() }).iterations === 0, 'empty graph is not an error')

// --- (4) query forms ---
const tables = og.bridgeTables(map)
const f1 = [...og.formsOf('注意力閘', tables).values()]
ok(f1[0].how === 'direct' && f1.some(f => f.form === 'attention gate' && f.how === 'bridged'), '注意力閘 bridges to "attention gate"')
const f2 = [...og.formsOf('attention gate', tables).values()]
ok(f2.some(f => f.form === '注意力閘'), '"attention gate" bridges to 注意力閘')
ok(og.formsOf('', tables).size === 0 && og.formsOf('***', tables).size === 0, 'empty query has no forms')

// --- (5) acceptance: both surfaces → the same node, at PIN ---
const ranks = og.buildRanks(map, ROOT)
const zh = og.withProvenance(og.search(map, ranks, '注意力閘'), ROOT)
const en = og.withProvenance(og.search(map, ranks, 'attention gate'), ROOT)
ok(zh.results[0] && zh.results[0].id === PIN_RULE, '注意力閘 → top result is the PIN attention-gate rule (got ' + (zh.results[0] && zh.results[0].title) + ')')
ok(en.results[0] && en.results[0].id === PIN_RULE, '"attention gate" → top result is the PIN attention-gate rule (got ' + (en.results[0] && en.results[0].title) + ')')
ok(zh.results[0].provenance[0].file === pin && en.results[0].provenance[0].file === pin, 'both resolve to the same location (PIN.md)')
const noisy = en.forms.find(f => f.form === '停咗嗰個機')
const good = en.forms.find(f => f.form === '注意力閘')
ok(noisy && good && noisy.weight < good.weight, 'a bridge term naming many nodes weighs less than a specific one (' + (noisy && noisy.weight) + ' < ' + (good && good.weight) + ')')
ok(og.search(map, ranks, 'zzzz nothing here').results.length === 0, 'a query naming nothing returns no results, not noise')
const deploy = og.search(map, ranks, 'deploy gate')
ok(deploy.results[0].title.startsWith('Deploy gate'), 'a direct query still wins over bridged noise ("deploy gate")')

// --- (6) provenance on every result ---
const allResults = [...zh.results, ...en.results]
ok(allResults.length > 0, 'acceptance queries return results')
for (const r of allResults) {
  ok(r.provenance.length > 0, 'result ' + r.id + ' carries provenance')
  for (const p of r.provenance) {
    ok(typeof p.file === 'string' && p.line >= 1 && /^[0-9a-f]{32}$/.test(p.md5 || ''), 'provenance ' + r.id + ' has file, line, md5: ' + JSON.stringify(p))
    ok(p.stale === false, 'provenance ' + r.id + ' ' + p.file + ':' + p.line + ' points at a line that names it')
    ok(p.md5 === require('crypto').createHash('md5').update(fs.readFileSync(path.join(ROOT, p.file))).digest('hex'), 'provenance md5 matches the file bytes')
  }
  ok(r.signals && typeof r.signals.match === 'number' && typeof r.signals.authority === 'number', 'result ' + r.id + ' shows its score signals')
}
// A moved line is reported stale, never silently trusted.
og.clearCache()
const fake = { query: 'x', forms: [], results: [{ id: 'z', title: 'Not On That Line', provenance: [{ file: pin, line: 3, tier: 'canon' }, { file: 'gone.md', line: 2, tier: 'vault' }] }] }
og.withProvenance(fake, ROOT)
ok(fake.results[0].provenance[0].stale === 'line no longer names this node', 'a line that no longer names the node is flagged stale')
ok(fake.results[0].provenance[1].stale === 'file missing' && fake.results[0].provenance[1].md5 === null, 'a missing file is flagged, not dropped')

// --- (7) the public page tells the truth ---
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
const i18n = JSON.parse(/const I18N=(\{.*?\});\n/s.exec(html)[1])
ok(!/No engine is built yet/.test(i18n.statusBody.en), 'STATUS no longer claims no engine exists')
ok(/Turn 1 v1/.test(i18n.statusBody.en) && /第一轉 v1/.test(i18n.statusBody.zh) && /Turn 1 v1/.test(i18n.status.en), 'STATUS names Turn 1 v1 in both languages')
ok(/freshness/.test(i18n.statusBody.en) && /dogfood/.test(i18n.statusBody.en), 'STATUS names the freshness signal and the dogfood gate')
ok(/not public|not yet public/i.test(i18n.statusBody.en), 'STATUS says the engine is not public yet (dogfood gate)')
ok(/<link rel="canonical"/.test(html) && /og:image/.test(html), 'page keeps its canonical link and media card')
ok(!fs.readdirSync(path.join(__dirname, 'test')).some(f => /canon-nav\.json$|ranks\.json$/.test(f)), 'no real canon index is committed to this public repo')

// --- (8) freshness: its own signal, small, ordered by file age ---
const NOW = Date.UTC(2026, 11, 7)
const DAY = 86400000
ok(og.freshnessOf(NOW, NOW) === og.W.freshness, 'a file edited now adds the full freshness weight')
ok(Math.abs(og.freshnessOf(NOW - og.W.halfLifeDays * DAY, NOW) - og.W.freshness / 2) < 1e-9, 'one half-life old adds half')
ok(og.freshnessOf(undefined, NOW) === 0 && og.freshnessOf(NOW + DAY, NOW) === og.W.freshness, 'unknown mtime adds nothing; a future mtime is capped at full')
ok(ranks.version === og.RANKS_VERSION && files.every(f => ranks.mtime[f] > 0), 'ranks carry their version and an mtime for every ranked file')
ok(zh.results.every(r => typeof r.signals.freshness === 'number'), 'every result shows its freshness signal')
const ageRanks = { ...ranks, mtime: { ...ranks.mtime } }
for (const f of files) ageRanks.mtime[f] = NOW - 365 * DAY
const oldTop = og.search(map, ageRanks, 'gate', { now: NOW, limit: 20 }).results
const notes = 'notes/stall words.md'
ageRanks.mtime[notes] = NOW
const freshRun = og.search(map, ageRanks, 'gate', { now: NOW, limit: 20 }).results
const gateNote = freshRun.find(r => r.provenance[0].file === notes)
const gateNoteOld = oldTop.find(r => r.provenance[0].file === notes)
ok(gateNote && gateNoteOld && gateNote.score > gateNoteOld.score && gateNote.signals.freshness > 3.9, 'touching a file lifts its nodes by the freshness signal (' + (gateNoteOld && gateNoteOld.score) + ' → ' + (gateNote && gateNote.score) + ')')
ok(freshRun[0].id === oldTop[0].id, 'freshness reorders near-ties only: the best match still leads (' + freshRun[0].title + ')')
ok(og.search(map, ageRanks, '注意力閘', { now: NOW }).results[0].id === PIN_RULE, 'the acceptance holds when the PIN is a year old and a rival note is fresh')

// --- (9) per-map query tables are built once per map object ---
ok(og.prepare(map) === og.prepare(map), 'the same map reuses its prepared tables')
ok(og.prepare(JSON.parse(JSON.stringify(map))) !== og.prepare(map), 'a rebuilt map (new object) gets fresh tables')

// --- (10) the CLI reads the navigator's map; it rebuilds only when asked or when there is none ---
{
  const os = require('os')
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'og-home-'))
  const prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = home
  const cli = require('./engine/cli.js')
  const liveMap = { ...map, root: ROOT }
  let rebuilds = 0, stored = null
  const nav = { VAULT: ROOT, read: () => stored, rebuild: () => { rebuilds++; stored = liveMap; return { changed: true } } }
  const r1 = cli.run('attention gate', { nav })
  ok(rebuilds === 1 && r1.results[0].id === PIN_RULE, 'no map yet → the CLI builds it once, then answers')
  const r2 = cli.run('注意力閘', { nav })
  ok(rebuilds === 1 && r2.results[0].id === PIN_RULE, 'a query with a map on hand does not rebuild (board tick owns rebuilds)')
  cli.run('x', { nav, rebuild: true })
  ok(rebuilds === 2, '--rebuild forces the navigator source check')
  ok(JSON.parse(fs.readFileSync(path.join(home, 'ranks.json'), 'utf8')).version === og.RANKS_VERSION, 'ranks cache is written outside the repo, versioned')
  const cliSrc = fs.readFileSync(path.join(__dirname, 'engine', 'cli.js'), 'utf8')
  ok(!/worktrees/.test(cliSrc) && /'agent-board', 'navigator\.js'/.test(cliSrc), 'the navigator is found at ~/agent-board/navigator.js, not a worktree')
  let threw = ''
  try { cli.open({ nav: { VAULT: ROOT, read: () => ({ version: 9, nodes: [], bridge: {} }), rebuild() {} } }) } catch (e) { threw = e.message }
  ok(/breaks the contract/.test(threw), 'a map of the wrong shape fails loudly, never an empty answer')
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome
  fs.rmSync(home, { recursive: true, force: true })
}

// --- (11) coverage burn 2026-12-14: seams the sections above reach only indirectly ---
// known(): a bug found by this burn, reported, not fixed here (test files only). It logs while the
// bug holds and does not fail CI; once product code is fixed it says so, and the check should
// then move to ok().
let known = 0
function knownBug(bugHolds, name) { if (bugHolds) { known++; console.error('KNOWN-BUG ' + name) } else console.error('FIXED? ' + name + ' — promote to ok()') }
{
  // key(): the normalisation contract shared with the navigator
  ok(og.key('Ｈｅｌｌｏ') === 'hello', 'key: NFKC folds full-width Latin and lowercases')
  ok(og.key('🚀 Ship **Pipeline**') === 'ship pipeline', 'key: emoji and markdown marks become spaces, then collapse')
  ok(og.key('注意力 閘') === '注意力閘' && og.key('gate 閘') === 'gate閘', 'key: spaces next to Han are removed')
  ok(og.key(null) === '' && og.key(undefined) === '' && og.key(42) === '42', 'key: non-strings do not throw')

  // matchScore(): the five match tiers
  ok(og.matchScore('attention gate', 'attention gate') === 100, 'matchScore: exact = 100')
  ok(og.matchScore('gate', 'attention gate') === 68, 'matchScore: whole-word inside alias = 70 minus a length penalty')
  ok(og.matchScore('gat', 'attention gate') === 0, 'matchScore: Latin partial words do not match')
  ok(og.matchScore('注意力', '注意力閘') === 70, 'matchScore: Han substring matches without word bounds')
  ok(og.matchScore('the attention gate rule', 'attention gate') === 45, 'matchScore: alias inside a longer query = 45')
  ok(og.matchScore('gate attention', 'the attention gate') === 40, 'matchScore: every content word present, any order = 40')
  ok(og.matchScore('a', 'x a') > 0 && og.matchScore('gate', 'g') === 0, 'matchScore: an alias shorter than 2 chars never matches inside the query')
  const pen = og.matchScore('gate', 'gate ' + 'x'.repeat(400))
  ok(pen === 40, 'matchScore: the length penalty is capped at 30 (got ' + pen + ')')

  // checkMap(): remaining contract branches
  ok(og.checkMap({ version: 1, nodes: 'x', bridge: {} }).some(p => /nodes must be an array/.test(p)), 'contract rejects non-array nodes')
  ok(og.checkMap({ version: 1, nodes: [] }).some(p => /bridge/.test(p)), 'contract rejects a missing bridge')
  const okNode = map.nodes[0]
  ok(og.checkMap({ version: 1, nodes: [{ ...okNode, primary: { file: 'x.md', line: 0 } }], bridge: {} }).some(p => /node shape/.test(p)), 'contract rejects primary.line < 1')

  // linkGraph(): link syntaxes the fixture does not exercise
  const os = require('os')
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'og-vault-'))
  fs.mkdirSync(path.join(vault, 'sub'))
  const w = (f, t) => fs.writeFileSync(path.join(vault, f), t)
  w('A.md', '[[B|label]] [[B#Heading]] [[sub/C]] [[C.md]] [x](https://e.com/B.md) [y](mailto:B.md) [z](sub/Space%20Name.md) [bad](%E0%A4%A.md) [[A]] [self](A.md) [[Nope]]')
  w('B.md', '[up](../A.md) [here](./A.md#top)')
  w('sub/C.md', '[back](../A.md) [sib](Space%20Name.md)')
  w('sub/Space Name.md', 'no links')
  const vfiles = ['A.md', 'B.md', 'sub/C.md', 'sub/Space Name.md', 'missing.md']
  const vg = og.linkGraph(vault, vfiles)
  ok(vg.out.get('A.md').has('B.md'), 'linkGraph: [[B|label]] and [[B#Heading]] resolve to B.md')
  ok(vg.out.get('A.md').has('sub/C.md'), 'linkGraph: [[C.md]] resolves by base name across folders')
  ok(vg.out.get('A.md').has('sub/Space Name.md'), 'linkGraph: percent-encoded relative links are decoded')
  ok(vg.out.get('A.md').size === 3, 'linkGraph: URL schemes, a malformed escape, self-links and unknown targets add no edge (got ' + [...vg.out.get('A.md')] + ')')
  ok(vg.out.get('B.md').size === 1 && vg.out.get('B.md').has('A.md'), 'linkGraph: ./A.md#top resolves; ../A.md escaping the vault root adds no edge')
  ok(vg.out.get('sub/C.md').has('A.md') && vg.out.get('sub/C.md').has('sub/Space Name.md'), 'linkGraph: ../ and sibling relative links resolve against the linking folder')
  ok(vg.out.get('missing.md').size === 0, 'linkGraph: an unreadable file is skipped, not an error')
  ok([...og.formsOf('[[x]]', og.bridgeTables({ bridge: {} })).keys()].join() === 'x', 'formsOf: markdown marks in a query are dropped')

  // pagerank(): seeds that are not in the graph fall back to uniform teleport; dangling mass is kept
  const dg = { files: ['a', 'b', 'c'], out: new Map([['a', new Set(['b'])], ['b', new Set()], ['c', new Set(['b'])]]) }
  const ghost = og.pagerank(dg, { seeds: ['not-a-file'] })
  const gsum = Object.values(ghost.rank).reduce((x, y) => x + y, 0)
  ok(Math.abs(gsum - 1) < 1e-9 && ghost.authority.b === 1, 'pagerank: unknown seeds → uniform teleport, dangling node keeps mass, ranks sum to 1')
  const seeded = og.pagerank(dg, { seeds: ['a'] })
  ok(seeded.rank.c < 1e-9, 'pagerank: with a seed, a node nothing links to and that is not a seed gets ~0')

  // search(): limit, tie-break, tier boost, locations cap, takeaway fallback
  const mk = (id, title, extra = {}) => ({ id, title, tier: 'vault', aliases: { en: [og.key(title)], zh: [] }, primary: { file: id + '.md', line: 1 }, locations: [{ file: id + '.md', line: 1, tier: 'vault' }], ...extra })
  const locs = n => Array.from({ length: n }, (_, i) => ({ file: 'f' + i + '.md', line: 1, tier: 'vault' }))
  const sm = { version: 1, bridge: {}, nodes: [
    mk('n2', 'Widget'), mk('n1', 'Widget'), mk('n3', 'Widget', { tier: 'canon' }),
    mk('n4', 'Widget', { locations: locs(9) }), mk('n5', 'Other', { takeaway: 'mentions the widget once' }),
  ] }
  ok(og.checkMap(sm).length === 0, 'synthetic search map meets the contract')
  const sr = og.search(sm, {}, 'widget', { now: 0 }).results
  ok(sr[0].id === 'n3' && sr[0].signals.tier === 8, 'search: canon tier boost lifts an equal match to the top')
  ok(sr[1].id === 'n4' && sr[1].signals.locations === og.W.locationsCap, 'search: mirror locations count, capped at locationsCap')
  ok(sr[2].id === 'n1' && sr[3].id === 'n2', 'search: equal scores break ties by id, so results are stable')
  ok(sr[4].id === 'n5' && sr[4].matched.how === 'direct+takeaway' && sr[4].signals.match === 15, 'search: a takeaway mention ranks last with match 15, labelled +takeaway')
  ok(og.search(sm, {}, 'widget', { limit: 2 }).results.length === 2 && sr.every((r, i) => r.rank === i + 1), 'search: limit caps results; ranks are 1-based and contiguous')
  ok(og.search(sm, null, 'widget').results.length === 5, 'search: missing ranks object is tolerated (authority/freshness 0)')

  // Bugs found by this burn (reported, product code untouched):
  // B1: formsOf splits Latin segments on [^a-z0-9' -], so an EN bridge term with an accented
  //     letter ("café") is never looked up and never bridges, though key() keeps é.
  const bt = og.bridgeTables({ bridge: { 'café': ['咖啡'] } })
  knownBug(!og.formsOf('café', bt).has('咖啡'), 'B1 formsOf: EN bridge terms with non-ASCII letters (café → 咖啡) never bridge')
  // B2: checkMap accepts a node with locations: [], but search() then scores it with
  //     locations = -1 and returns it with empty provenance ("provenance on every result" breaks).
  const empty = { version: 1, bridge: {}, nodes: [mk('e1', 'Lonely', { locations: [] })] }
  const er = og.checkMap(empty).length === 0 && og.search(empty, {}, 'lonely').results[0]
  knownBug(er && (er.signals.locations < 0 || er.provenance.length === 0), 'B2 search: a node with no locations passes the contract, scores locations=-1 and has no provenance')

  // cli.open(): the ranks cache must be rebuilt when the map changes
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'og-home2-'))
  const prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = home
  const cli = require('./engine/cli.js')
  const rf = path.join(home, 'ranks.json')
  fs.writeFileSync(rf, JSON.stringify({ version: og.RANKS_VERSION, signature: map.signature, authority: { bogus: 1 }, mtime: {} }))
  const c1 = cli.open({ nav: { VAULT: ROOT, read: () => ({ ...map, root: ROOT }), rebuild() {} } })
  ok(c1.ranks.authority.bogus === 1, 'cli.open: a ranks cache with the same signature and version is reused, not rebuilt')
  fs.writeFileSync(rf, JSON.stringify({ version: og.RANKS_VERSION - 1, signature: map.signature, authority: { bogus: 1 } }))
  const c2 = cli.open({ nav: { VAULT: ROOT, read: () => ({ ...map, root: ROOT }), rebuild() {} } })
  ok(!c2.ranks.authority.bogus && c2.ranks.version === og.RANKS_VERSION, 'cli.open: a ranks cache of another version is rebuilt')
  const sameObj = { ...map, root: ROOT }
  const navSame = { VAULT: ROOT, read: () => sameObj, rebuild() {} }
  ok(cli.open({ nav: navSame }).ranks === cli.open({ nav: navSame }).ranks, 'cli.open: the same map object reuses in-process ranks')
  let threw = ''
  try { cli.open({ nav: { VAULT: '/nowhere', read: () => null, rebuild() {} } }) } catch (e) { threw = e.message }
  ok(/produced no map/.test(threw), 'cli.open: a navigator that yields no map fails loudly')
  // B3: a map without a signature (checkMap does not require one) matches any cached ranks.json
  //     that also lacks one (undefined === undefined), so ranks never rebuild when the vault changes.
  fs.writeFileSync(rf, JSON.stringify({ version: og.RANKS_VERSION, authority: { stale: 1 }, mtime: {} }))
  const unsigned = { ...map, root: ROOT }; delete unsigned.signature
  const c3 = cli.open({ nav: { VAULT: ROOT, read: () => unsigned, rebuild() {} } })
  knownBug(og.checkMap(unsigned).length === 0 && c3.ranks.authority.stale === 1, 'B3 cli.open: an unsigned map reuses any unsigned ranks.json forever (stale authority)')

  // cli.navigatorPath(): env override and loud failure
  const prevNav = process.env.OPENGOOGLE_NAVIGATOR
  process.env.OPENGOOGLE_NAVIGATOR = rf
  ok(cli.navigatorPath() === rf, 'navigatorPath: OPENGOOGLE_NAVIGATOR wins when the file exists')
  if (prevNav === undefined) delete process.env.OPENGOOGLE_NAVIGATOR; else process.env.OPENGOOGLE_NAVIGATOR = prevNav
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome

  // B4: withProvenance caches md5 + lines per file for the life of the process, so in a
  //     long-running host (the board's /api/canon/search) an edited file keeps its old md5 and
  //     a moved line is never flagged stale, unless the host calls clearCache().
  og.clearCache()
  w('P.md', 'Title Line\n')
  const pv = () => og.withProvenance({ results: [{ id: 'p', title: 'Title Line', provenance: [{ file: 'P.md', line: 1 }] }] }, vault).results[0].provenance[0]
  const before = pv()
  w('P.md', 'something else entirely\n')
  const after = pv()
  knownBug(after.md5 === before.md5 && after.stale === false, 'B4 withProvenance: file edits are invisible until clearCache() (stale md5, stale line not flagged)')
  og.clearCache()
  const fresh = pv()
  ok(fresh.md5 !== before.md5 && fresh.stale === 'line no longer names this node', 'withProvenance: after clearCache() an edited line is flagged stale')

  fs.rmSync(vault, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
}

// --- (12) the CLI entry point end to end: a real `node engine/cli.js` process against a stub navigator ---
{
  const os = require('os')
  const { spawnSync } = require('child_process')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-cli-'))
  const navFile = path.join(tmp, 'navigator.js')
  const counter = path.join(tmp, 'rebuilds')
  // The stub serves the fixture map with this repo's fixture vault as root, and counts rebuilds on disk.
  fs.writeFileSync(navFile, `
const fs = require('fs')
const map = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(__dirname, 'test', 'fixture-nav.json'))}, 'utf8'))
map.root = ${JSON.stringify(ROOT)}
module.exports = { VAULT: map.root, read: () => map, rebuild() { fs.appendFileSync(${JSON.stringify(counter)}, 'x') } }
`)
  const env = { ...process.env, OPENGOOGLE_NAVIGATOR: navFile, OPENGOOGLE_HOME: path.join(tmp, 'home'), HOME: tmp }
  const runCli = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'engine', 'cli.js'), ...args], { env, encoding: 'utf8' })
  const rebuilds = () => { try { return fs.readFileSync(counter, 'utf8').length } catch { return 0 } }

  const js = runCli('--json', 'attention', 'gate')
  let parsed = null
  try { parsed = JSON.parse(js.stdout) } catch {}
  ok(js.status === 0 && parsed && parsed.results[0].id === PIN_RULE, 'cli main: --json prints parseable results, multi-word args joined into one query')
  ok(parsed && parsed.results.every(r => r.provenance.length && r.provenance.every(p => /^[0-9a-f]{32}$/.test(p.md5))), 'cli main: --json results carry provenance with md5')
  ok(fs.existsSync(path.join(tmp, 'home', 'ranks.json')), 'cli main: ranks.json lands in OPENGOOGLE_HOME')

  const js2 = runCli('attention', '--json', 'gate')
  let p2 = null
  try { p2 = JSON.parse(js2.stdout) } catch {}
  ok(p2 && parsed && p2.query === 'attention gate' && parsed.query === 'attention gate', 'cli main: a flag in the middle of the query is removed, not searched for')

  const txt = runCli('attention gate')
  ok(txt.status === 0 && /^forms: /.test(txt.stdout) && /^#1 /m.test(txt.stdout) && txt.stdout.includes(PIN_RULE), 'cli main: plain output lists forms then ranked lines')
  ok(/^ {6}\S.*:\d+ {2}md5=[0-9a-f]{32}/m.test(txt.stdout), 'cli main: plain output prints file:line md5 under each result')

  const st = runCli('--status')
  let s = null
  try { s = JSON.parse(st.stdout) } catch {}
  ok(st.status === 0 && s && s.navigator === navFile && s.nodes === map.nodes.length && s.root === ROOT, 'cli main: --status reports navigator path, root and node count')
  ok(s && typeof s.rankedFiles === 'number' && !isNaN(Date.parse(s.builtAt)), 'cli main: --status reports rank facts and an ISO builtAt')
  const bare = runCli()
  ok(bare.status === 0 && JSON.parse(bare.stdout).nodes === map.nodes.length, 'cli main: no query prints status instead of an empty search')

  ok(rebuilds() === 0, 'cli main: plain queries never ask the navigator to rebuild')
  runCli('--rebuild', '--json', 'gate')
  ok(rebuilds() === 1, 'cli main: --rebuild runs the navigator source check once')

  // No navigator anywhere → a loud, actionable error and a non-zero exit, never an empty answer.
  const lost = spawnSync(process.execPath, [path.join(__dirname, 'engine', 'cli.js'), 'gate'],
    { env: { ...env, OPENGOOGLE_NAVIGATOR: path.join(tmp, 'missing.js') }, encoding: 'utf8' })
  ok(lost.status !== 0 && /Canon Navigator not found; set OPENGOOGLE_NAVIGATOR/.test(lost.stderr), 'cli main: no navigator → non-zero exit naming OPENGOOGLE_NAVIGATOR')

  fs.rmSync(tmp, { recursive: true, force: true })
}

// --- (13) coverage burn 3, 2026-12-14: bridge directions, n-gram caps, buildRanks seeds, page i18n ---
{
  const os = require('os')
  // formsOf(): ZH → EN direction, the n-gram windows, digit-only runs
  const t = og.bridgeTables({ bridge: { 'focus': ['專注'], 'a b c d e': ['五字'], 'a b c d e f': ['六字'], '1234': ['數字'],
    'long': ['一二三四五六七八九十甲乙'], 'longer': ['一二三四五六七八九十甲乙丙'] } })
  const fz = og.formsOf('我要專注', t)
  ok(fz.get('focus') && fz.get('focus').how === 'bridged' && fz.get('focus').via === '專注', 'formsOf: a Han substring inside a longer ZH query bridges to EN, via the substring')
  ok(og.formsOf('x a b c d e y', t).has('五字'), 'formsOf: a 5-word EN bridge term inside the query bridges')
  ok(!og.formsOf('a b c d e f', t).has('六字'), 'formsOf: EN n-grams stop at 5 words (a 6-word term is never looked up)')
  ok(og.formsOf('一二三四五六七八九十甲乙', t).has('long') && !og.formsOf('一二三四五六七八九十甲乙丙', t).has('longer'), 'formsOf: Han substrings stop at 12 characters')
  ok(og.formsOf('1234', t).has('數字') && og.formsOf('1234', t).size === 2, 'formsOf: a digit-only EN term bridges; a digit-only run is not a Han run')
  const dup = og.formsOf('focus 專注', t)
  ok(dup.get('專注').how === 'bridged' && dup.size === 3, 'formsOf: a form reached twice is kept once (first way in wins)')

  // matchScore(): the "alias inside query" tier for Han aliases (no word bounds)
  ok(og.matchScore('人類注意力閘規則', '注意力閘') === 45, 'matchScore: a Han alias inside a longer Han query = 45')
  ok(og.matchScore('注意', '注意力閘') === 70, 'matchScore: a 2-char Han query inside an alias matches (70, short penalty)')

  // search(): bridged form weight and df
  const mk = (id, title, zh = []) => ({ id, title, tier: 'vault', aliases: { en: [og.key(title)], zh }, primary: { file: id + '.md', line: 1 }, locations: [{ file: id + '.md', line: 1, tier: 'vault' }] })
  const bm = { version: 1, bridge: { 'focus': ['專注'], 'orphan': ['孤兒'] }, nodes: [mk('b1', 'Deep Focus'), mk('b2', 'Focus Mode'), mk('b3', 'Other', ['專注'])] }
  const bs = og.search(bm, {}, '專注')
  const bf = bs.forms.find(f => f.form === 'focus')
  ok(bf && bf.df === 2 && Math.abs(bf.weight - 1 / (1 + Math.log10(3))) < 1e-3, 'search: a bridged form weighs 1/(1+log10(1+df)) by the nodes it names (df=2)')
  ok(bs.results[0].id === 'b3' && bs.results[0].matched.how === 'direct', 'search: the direct ZH alias outranks EN nodes reached through the bridge')
  ok(bs.results.filter(r => r.matched.how === 'bridged').length === 2, 'search: EN nodes reached through the bridge still come back, labelled bridged')
  const orphan = og.search(bm, {}, '孤兒').forms.find(f => f.form === 'orphan')
  ok(orphan && orphan.df === 0 && orphan.weight === 0.95, 'search: a bridged form naming no node is capped at weight 0.95, never above direct')

  // withProvenance(): a file node at line 1 is named by its file name, not its first line
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'og-vault3-'))
  fs.writeFileSync(path.join(vault, 'Quiet Hours.md'), '---\ntags: x\n---\n')
  og.clearCache()
  const wp = og.withProvenance({ results: [{ id: 'q', title: 'Quiet Hours', provenance: [{ file: 'Quiet Hours.md', line: 1 }, { file: 'Quiet Hours.md', line: 2 }, { file: 'Quiet Hours.md', line: 99 }] }] }, vault).results[0].provenance
  ok(wp[0].stale === false && wp[0].text === '---', 'withProvenance: line 1 of a file named after the node is not stale, whatever the line says')
  ok(wp[1].stale === 'line no longer names this node', 'withProvenance: the file-name fallback holds only for line 1')
  ok(wp[2].text === '' && wp[2].stale === 'line no longer names this node' && /^[0-9a-f]{32}$/.test(wp[2].md5), 'withProvenance: a line past the end is empty and flagged stale, md5 still given')
  fs.writeFileSync(path.join(vault, 'Long.md'), 'Long ' + 'x'.repeat(500) + '\n')
  ok(og.withProvenance({ results: [{ id: 'l', title: 'Long', provenance: [{ file: 'Long.md', line: 1 }] }] }, vault).results[0].provenance[0].text.length === 240, 'withProvenance: source text is cut at 240 chars')

  // buildRanks(): seeds are canon-tier locations of canon nodes only; files deduped; edges counted; missing files get no mtime
  fs.writeFileSync(path.join(vault, 'C.md'), '[[M]] [[V]]')
  fs.writeFileSync(path.join(vault, 'M.md'), '[[C]]')
  fs.writeFileSync(path.join(vault, 'V.md'), '')
  const node = (id, tier, locs) => ({ id, title: id, tier, aliases: { en: [], zh: [] }, primary: locs[0], locations: locs })
  const rm = { version: 1, bridge: {}, signature: 'sig-x', nodes: [
    node('c', 'canon', [{ file: 'C.md', line: 1, tier: 'canon' }, { file: 'M.md', line: 1, tier: 'mirror' }]),
    node('v', 'vault', [{ file: 'V.md', line: 1, tier: 'canon' }, { file: 'C.md', line: 1, tier: 'canon' }]),
    node('g', 'vault', [{ file: 'Gone.md', line: 1, tier: 'vault' }]),
  ] }
  const br = og.buildRanks(rm, vault)
  ok(br.files === 4 && br.seeds === 1, 'buildRanks: files are deduped; only canon-tier locations of canon nodes seed TrustRank (got files=' + br.files + ' seeds=' + br.seeds + ')')
  ok(br.edges === 3 && br.signature === 'sig-x', 'buildRanks: counts link edges and carries the map signature')
  ok(br.authority['C.md'] === 1 && br.authority['V.md'] < br.authority['M.md'] + 1e-12 && br.authority['Gone.md'] < 1e-9, 'buildRanks: the seed file has top authority; an unlinked non-seed has ~0')
  ok(!('Gone.md' in br.mtime) && br.mtime['C.md'] > 0, 'buildRanks: a missing file gets no mtime (freshness 0), present files do')

  // B5: checkMap samples only the first 50 nodes, so a malformed node at #51 passes the contract
  //     and search() then throws a TypeError from prepare() instead of the loud contract message.
  const many = { version: 1, bridge: {}, nodes: Array.from({ length: 50 }, (_, i) => mk('m' + i, 'Item ' + i)).concat([{ id: 'bad', title: 'Bad' }]) }
  let b5 = ''
  try { og.search(many, {}, 'item') } catch (e) { b5 = e.constructor.name }
  knownBug(og.checkMap(many).length === 0 && b5 === 'TypeError', 'B5 checkMap: only the first 50 nodes are checked; a malformed node #51 passes and search() crashes with TypeError')

  // index.html: every data-i18n key the page uses has both languages, so a language switch never leaves stale text
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
  const i18n = JSON.parse(/const I18N=(\{.*?\});\n/s.exec(html)[1])
  const used = [...new Set([...html.matchAll(/data-i18n="([^"]+)"/g)].map(m => m[1]))]
  const missing = used.filter(k => !(i18n[k] && i18n[k].en && i18n[k].zh))
  ok(used.length > 0 && missing.length === 0, 'index.html: every data-i18n key has en and zh text (missing: ' + missing.join(',') + ')')
  const langs = [...new Set([...html.matchAll(/data-lang="([^"]+)"/g)].map(m => m[1]))].sort()
  ok(langs.join() === 'en,zh', 'index.html: the language toggle offers exactly en and zh')
  ok(Object.values(i18n).every(v => typeof v.en === 'string' && typeof v.zh === 'string'), 'index.html: every I18N entry is an {en, zh} string pair')

  og.clearCache()
  fs.rmSync(vault, { recursive: true, force: true })
}

// --- (14) coverage burn 4: scripts/dawn-chrome.mjs (the CI gate wrapper) offline, with fetch stubbed ---
// The wrapper fetches the shared component and runs it; its job is "never a silent pass". A preload
// replaces fetch, so these runs need no network and never touch dawnstudio.app.
{
  const os = require('os')
  const { spawnSync } = require('child_process')
  const { pathToFileURL } = require('url')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-chrome-'))
  const preload = path.join(tmp, 'stub-fetch.mjs')
  fs.writeFileSync(preload, `import fs from 'node:fs'
globalThis.fetch = async (url, opts) => {
  fs.writeFileSync(process.env.STUB_LOG, JSON.stringify({ url: String(url), headers: (opts && opts.headers) || {} }))
  if (process.env.STUB_MODE === 'reject') throw new Error('network down')
  const status = Number(process.env.STUB_STATUS || 200)
  return { ok: status < 400, status, text: async () => process.env.STUB_BODY || '' }
}
`)
  const script = path.join(__dirname, 'scripts', 'dawn-chrome.mjs')
  const log = path.join(tmp, 'fetch.json'), seen = path.join(tmp, 'seen.json')
  // the stub component records its own path and argv, then behaves as told
  const comp = (out, code) => `import fs from 'node:fs'
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ self: process.argv[1], args: process.argv.slice(2) }))
${out}
process.exit(${code})`
  const runChrome = (args, env) => spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, script, ...args],
    { encoding: 'utf8', env: { ...process.env, STUB_LOG: log, ...env } })

  const okRun = runChrome(['check'], { STUB_BODY: comp("console.log('dawn-chrome: OK (2 files)')", 0) })
  const okSeen = JSON.parse(fs.readFileSync(seen, 'utf8'))
  ok(okRun.status === 0 && /dawn-chrome: OK \(2 files\)/.test(okRun.stdout), 'dawn-chrome: component OK → exit 0, its stdout passed through')
  ok(okSeen.args[0] === 'check' && okSeen.args[1] === __dirname, 'dawn-chrome: component runs as `<cmd> <repo root>` (' + okSeen.args.join(' ') + ')')
  ok(!fs.existsSync(okSeen.self), 'dawn-chrome: the fetched component and its temp dir are removed after the run')
  const fl = JSON.parse(fs.readFileSync(log, 'utf8'))
  ok(fl.url === 'https://dawnstudio.app/lib/dawn-chrome/v1/dawn-chrome.mjs' && fl.headers['cache-control'] === 'no-cache',
    'dawn-chrome: fetches the v1 component uncached (a canon change is seen at once)')
  ok(!/@|mail/i.test(JSON.stringify(fl.headers)), 'dawn-chrome: request headers carry no personal detail')

  const silent = runChrome(['check'], { STUB_BODY: comp("console.log('nothing to say')", 0) })
  ok(silent.status === 1 && /component did not run/.test(silent.stderr), 'dawn-chrome: check exit 0 without "dawn-chrome: OK" is a failure, never a silent pass')
  const defCmd = runChrome([], { STUB_BODY: comp('', 0) })
  ok(defCmd.status === 1 && JSON.parse(fs.readFileSync(seen, 'utf8')).args[0] === 'check', 'dawn-chrome: no argument means check (and the OK guard applies)')
  const sync = runChrome(['sync'], { STUB_BODY: comp("console.log('wrote 2 files')", 0) })
  ok(sync.status === 0 && /wrote 2 files/.test(sync.stdout), 'dawn-chrome: sync needs no OK line; exit 0 passes')
  const drift = runChrome(['check'], { STUB_BODY: comp("console.error('dawn-chrome: index.html header drifted')", 3) })
  ok(drift.status === 3 && /header drifted/.test(drift.stderr), 'dawn-chrome: the component exit code and stderr pass through (drift fails CI)')
  const http = runChrome(['check'], { STUB_STATUS: '503' })
  ok(http.status === 1 && /cannot fetch .*HTTP 503/.test(http.stderr), 'dawn-chrome: an HTTP error fetching the component fails loudly with the status')
  const down = runChrome(['check'], { STUB_MODE: 'reject' })
  ok(down.status !== 0 && /network down/.test(down.stderr), 'dawn-chrome: a network failure exits non-zero (exit ' + down.status + ')')
  // B6: the repo root comes from new URL(import.meta.url).pathname, which stays percent-encoded,
  //     so a checkout under a folder with a space (or non-ASCII) hands the component a path that does not exist.
  const spaced = path.join(tmp, 'my repo')
  fs.mkdirSync(path.join(spaced, 'scripts'), { recursive: true })
  fs.copyFileSync(script, path.join(spaced, 'scripts', 'dawn-chrome.mjs'))
  spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, path.join(spaced, 'scripts', 'dawn-chrome.mjs'), 'check'],
    { encoding: 'utf8', env: { ...process.env, STUB_LOG: log, STUB_BODY: comp("console.log('dawn-chrome: OK')", 0) } })
  const spacedRoot = JSON.parse(fs.readFileSync(seen, 'utf8')).args[1]
  knownBug(spacedRoot !== spaced && !fs.existsSync(spacedRoot), 'B6 dawn-chrome.mjs: a repo path with a space reaches the component percent-encoded (' + spacedRoot + ')')
  fs.rmSync(tmp, { recursive: true, force: true })

  // search(): a query that normalises to nothing (punctuation, emoji) returns no forms and no results
  const empty = og.search(map, null, ' ?!… 🙂 ')
  ok(empty.forms.length === 0 && empty.results.length === 0, 'search: a punctuation/emoji-only query returns nothing, not every node')
}

if (known) console.error(known + ' known bug(s) reported above (not counted as failures)')
console.log(passed + ' passed, ' + failed + ' failed')
process.exit(failed ? 1 : 0)
