// OpenGoogle seam tests — `node test.js`. CI runs this on every push; it fails if any seam breaks.
// Seams: (1) the Canon Navigator map contract, (2) the vault link graph, (3) PageRank/TrustRank,
// (4) bridged query forms and their specificity weight, (5) the acceptance test
// (注意力閘 ≡ "attention gate" → same node), (6) provenance on every result, (7) the public page STATUS,
// (8) freshness as its own signal, (9) per-map query tables, (10) the CLI reads the map, never rebuilds per query.
// (11) coverage burn: key/matchScore tiers, link syntaxes, pagerank edge cases, search ordering, the ranks cache, known bugs.
// (16) coverage burn 6: path-style wikilinks (B9), pagerank params, corrupt ranks cache, stop words, tier boosts.
// (17) coverage burn 7: STALE output, default navigator path, ranks-cache write failures (B10), contract holes (B11), link syntaxes (B12), emoji titles (B13).
// (18) coverage burn 8: mixed-script titles (B14), long source lines (B15), takeaway word bounds (B16), analytics batching/fallbacks and two privacy holes (B17, B18).
// (21) lifecycle dry run: promote/demote on the same scorer, second evidence, edit dates, held rulings, handpick check, log once per change.
// (22) mention edges: file names in running text, ambiguous names, weights.
// (24) kind and fixed bar: what a file says it is blocks a move; the bar changes only when a review is recorded.
// (23) generated text: cites nothing, only where it says itself that a job wrote it.
// (25) DawnFind: the page script, spreading over sites, what is kept of a search, the published map.
// (24) dogfood review: words that stand apart in a rule, lookup by node id.
// The fixture map test/fixture-nav.json was produced by the real navigator from test/fixture-vault;
// test-live.js runs the same acceptance against the real vault on Dawn's machine.
'use strict'
const fs = require('fs')
const path = require('path')
const og = require('./engine/opengoogle.js')

let failed = 0, passed = 0
function ok(cond, name) { if (cond) passed++; else { failed++; console.error('FAIL ' + name) } }

// One-node builders for hand-made maps
const mk = (id, title, zh = []) => ({ id, title, tier: 'vault', aliases: { en: [og.key(title)], zh }, primary: { file: id + '.md', line: 1 }, locations: [{ file: id + '.md', line: 1, tier: 'vault' }] })
const node = (id, title, extra) => ({ id, title, tier: 'vault', aliases: { en: [], zh: [] }, primary: { file: id + '.md', line: 1 }, locations: [{ file: id + '.md', line: 1, tier: 'vault' }], ...extra })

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
ok(/Turn 2 v1 is live/.test(i18n.statusBody.en) && /第二轉 v1 已於 2027-01-01 上線/.test(i18n.statusBody.zh), 'STATUS names Turn 2 v1 as live in both languages')
ok(/Turn 1 v1/.test(i18n.statusBody.en) && /freshness/.test(i18n.statusBody.en) && /dogfood gate/.test(i18n.statusBody.en), 'STATUS names the engine, its freshness signal and the dogfood gate')
for (const l of ['en', 'zh']) {
  ok(/DawnFind/.test(i18n.r1[l]) && /2027-01-01/.test(i18n.r1[l]) && /DawnFind/.test(i18n.statusBody[l]), 'ROADMAP and STATUS both name what Turn 2 shipped (' + l + ')')
  ok(!/not public|not built|next is|未公開|尚未建造/.test(i18n.r1[l] + i18n.statusBody[l]), 'neither still says the search is not public (' + l + ')')
}
for (const k of ['statusBody', 'r1']) ok(html.split(i18n[k].en).length === 3, 'the text of ' + k + ' on the page equals its English entry')
ok(!/OpenGoogle/.test(html.replace(/OpenGoogleRank/g, '')), 'the public page does not carry the founding name')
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

// --- (15) coverage burn 5, 2026-12-14: mixed-language queries, prepare() cache, page scripts, test-live skip ---
{
  const os = require('os')
  const vm = require('vm')
  const { spawnSync } = require('child_process')

  // B7: key() removes the space between Latin and Han ("deploy gate 注意力" → "deploy gate注意力"), and the
  //     direct form then has Han in it, so matchScore() never word-matches its Latin part. A mixed query
  //     loses every direct Latin hit; only bridged forms remain. Canon queries mix EN and 中文 all the time.
  const wm = { version: 1, bridge: {}, nodes: [mk('w', 'Widget')] }
  ok(og.search(wm, null, 'widget').results.length === 1, 'search: a plain Latin query finds its node (baseline for B7)')
  ok(og.search(wm, null, '說明').results.length === 0, 'search: an unrelated Han word alone finds nothing')
  const mixed = og.search(wm, null, 'widget 說明').results.length + og.search(wm, null, '說明 widget').results.length
  knownBug(mixed === 0, 'B7 search: a mixed EN+中文 query ("widget 說明") drops the direct Latin match (key() glues Latin to Han)')
  const fx = og.search(map, null, '注意力 deploy gate').results
  const dg = fx.find(r => r.title.startsWith('Deploy gate'))
  knownBug(!fx[0].title.startsWith('Deploy gate') && (!dg || dg.matched.how !== 'direct'), 'B7 fixture: "注意力 deploy gate" does not match the Deploy gate node directly, though "deploy gate" ranks it first (top: ' + fx[0].title + ')')

  // B8: prepare() caches names per map object; a host that edits map.nodes in place (push a node) keeps the
  //     old names array, and search() then crashes with TypeError instead of seeing the new node.
  const pm = { version: 1, bridge: {}, nodes: [mk('a', 'Alpha')] }
  og.search(pm, null, 'alpha')
  pm.nodes.push(mk('z', 'Zebra'))
  let b8 = ''
  try { og.search(pm, null, 'zebra') } catch (e) { b8 = e.constructor.name }
  knownBug(b8 === 'TypeError', 'B8 prepare: a map edited in place after its first search crashes search() with TypeError (stale cached names)')
  ok(og.search({ ...pm, nodes: [...pm.nodes] }, null, 'zebra').results[0].id === 'z', 'search: a copied map sees the added node (the supported way to change a map)')

  // cli.run(): default limit is 8
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'og-home5-'))
  const prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = home
  const cli = require('./engine/cli.js')
  const many = { ...map, root: ROOT }
  const navMany = { VAULT: ROOT, read: () => many, rebuild() {} }
  const full = og.search(many, null, 'gate', { limit: 100 }).results.length
  const r8 = cli.run('gate', { nav: navMany })
  ok(full > 8 ? r8.results.length === 8 : r8.results.length === full, 'cli.run: returns at most 8 results by default (' + r8.results.length + ' of ' + full + ')')
  ok(cli.run('gate', { nav: navMany, limit: 2 }).results.length === 2, 'cli.run: limit is passed through')
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome
  fs.rmSync(home, { recursive: true, force: true })

  // test-live.js: with no navigator it must exit 2 and say SKIP, never pass silently
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-live-'))
  const live = spawnSync(process.execPath, [path.join(__dirname, 'test-live.js')],
    { encoding: 'utf8', env: { ...process.env, HOME: tmp, OPENGOOGLE_NAVIGATOR: path.join(tmp, 'missing.js'), OPENGOOGLE_HOME: path.join(tmp, 'h') } })
  ok(live.status === 2 && /SKIP \(cannot run here\)/.test(live.stderr) && !/passed/.test(live.stdout), 'test-live.js: no navigator → exit 2 with SKIP, no pass count')
  fs.rmSync(tmp, { recursive: true, force: true })

  // index.html scripts, run in a vm against a stub browser (no network: sendBeacon/fetch are captured).
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1])
  ok(scripts.length === 2, 'index.html: two inline scripts (i18n, analytics)')
  function browser({ dnt = '0', ls = {}, width = 1280, beacon = true } = {}) {
    const store = { ...ls }, sent = [], listeners = {}, docListeners = {}, els = []
    const on = t => (k, fn) => { (t[k] = t[k] || []).push(fn) }
    class Blob { constructor(parts) { this.text = parts.join('') } }
    const ctx = {
      innerWidth: width,
      localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } },
      addEventListener: on(listeners),
      Blob, URL, JSON, Math, Date, String, Object, parseInt, setInterval: () => 1, clearInterval() {},
      crypto: { randomUUID: () => 'uuid-' + (sent.length + Math.random()).toString(36) },
      navigator: { doNotTrack: dnt, sendBeacon: beacon ? (url, blob) => { sent.push({ url, body: JSON.parse(blob.text) }); return true } : undefined },
      fetch: (url, o) => { sent.push({ url, body: JSON.parse(o.body), fetch: true }); return { catch() {} } },
      location: { pathname: '/', href: 'https://dawnstudio.app/opengoogle/', origin: 'https://dawnstudio.app', host: 'dawnstudio.app' },
      document: { documentElement: { lang: 'en' }, addEventListener: on(docListeners), querySelectorAll: () => els, visibilityState: 'visible' },
    }
    ctx.window = ctx // in a browser, window is the global object
    vm.createContext(ctx)
    vm.runInContext(scripts[1], ctx)
    const events = () => sent.flatMap(s => s.body.batch)
    return { ctx, store, sent, events, listeners, docListeners, DA: ctx.DA }
  }

  // privacy guardrails on every event
  const b = browser()
  b.DA.track('cta_click', { cta_id: 'x', $ip: '1.2.3.4', $set: { email: 'a@b.co' } })
  b.DA.flush()
  const evs = b.events()
  ok(evs.length === 3 && evs.map(e => e.event).join() === 'session_start,pageview,cta_click', 'analytics: init sends session_start, pageview, then tracked events (' + evs.map(e => e.event) + ')')
  ok(evs.every(e => e.properties.$ip === '0.0.0.0' && e.properties.$geoip_disable === true && e.properties.$process_person_profile === false), 'analytics: every event masks IP, disables geoip and person profiles')
  const cta = evs[2].properties
  ok(cta.cta_id === 'x' && cta.$ip === '0.0.0.0' && !('$set' in cta), 'analytics: caller props cannot set $-prefixed keys ($ip, $set)')
  ok(b.sent[0].url === 'https://us.i.posthog.com/batch/' && evs.every(e => e.distinct_id === b.store['dawn-anon-id']), 'analytics: batches go to the PostHog batch endpoint under the stored anon id')
  const mob = browser({ width: 600 }); mob.DA.flush()
  ok(evs[0].properties.platform === 'desktop' && mob.events()[0].properties.platform === 'mobile' && evs[0].properties.game === 'opengoogle', 'analytics: events carry game and a width-bucketed platform')

  // opt-out paths: DNT, stored opt-out, setOptOut
  const dnt = browser({ dnt: '1' })
  dnt.DA.track('x', {}); dnt.DA.flush()
  ok(dnt.sent.length === 0 && !('dawn-anon-id' in dnt.store), 'analytics: Do Not Track → nothing sent, no anon id stored')
  const off = browser({ ls: { 'dawn-analytics-off': '1' } })
  off.DA.track('x', {}); off.DA.flush()
  ok(off.sent.length === 0, 'analytics: a stored opt-out → nothing sent')
  const so = browser()
  so.DA.setOptOut(true)
  const n = so.sent.length
  so.DA.track('after', {}); so.DA.flush()
  ok(so.sent.length === n && so.store['dawn-analytics-off'] === '1' && !('dawn-anon-id' in so.store), 'analytics: setOptOut stops sending, stores the flag and forgets the anon id')
  ok(so.events().some(e => e.event === 'analytics_optout'), 'analytics: the opt-out itself is the last event sent')

  // returning visitor, session end, error scrubbing, error cap
  const DAYMS = 86400000
  const ret = browser({ ls: { 'dawn-anon-id': 'old-id', 'dawn-last-visit': String(Date.now() - 3 * DAYMS) } })
  ret.DA.flush()
  const rv = ret.events().find(e => e.event === 'return_visit')
  ok(rv && rv.properties.days_since_last === 3 && rv.distinct_id === 'old-id' && rv.properties.is_returning === true, 'analytics: a returning visitor keeps their id and reports days since last visit')
  ret.listeners.pagehide[0]()
  const end = ret.events().find(e => e.event === 'session_end')
  ok(end && end.properties.duration_bucket === '<60', 'analytics: pagehide flushes session_end with a duration bucket')
  const er = browser()
  er.listeners.error[0]({ message: 'Uncaught SyntaxError: Unexpected token "secret-typed" for joe@example.com at https://x.io/a?token=abc order 1234567', filename: 'https://dawnstudio.app/opengoogle/app.js?v=9#h', lineno: 3, colno: 4 })
  const ee = er.events().find(e => e.event === 'error')
  ok(ee && !/secret-typed|joe@|token=|1234567|Uncaught/.test(ee.properties.message) && /\[email\]/.test(ee.properties.message), 'analytics: error messages lose quoted text, emails, URL queries and long numbers (' + (ee && ee.properties.message) + ')')
  ok(ee && ee.properties.source === '/opengoogle/app.js', 'analytics: same-origin error source is a path, no query or fragment')
  for (let i = 0; i < 9; i++) er.listeners.error[0]({ message: 'boom ' + i, filename: '', lineno: i })
  er.listeners.error[0]({ message: 'boom 0', filename: '', lineno: 0 })
  ok(er.events().filter(e => e.event === 'error').length === 5, 'analytics: at most 5 error events per page load')
  er.listeners.error[0]({ message: '', filename: 'img.png' })
  ok(er.events().filter(e => e.event === 'error').length === 5, 'analytics: a bare resource Event is not reported as an error')
  const rj = browser()
  rj.listeners.unhandledrejection[0]({ reason: 42 })
  ok(rj.events().some(e => e.event === 'error' && e.properties.error_kind === 'rejection' && e.properties.message === 'non-error rejection'), 'analytics: a non-Error rejection is reported without its value')

  // outbound and cta clicks: the destination host only
  const ck = browser()
  const click = target => ck.docListeners.click[0]({ target })
  const anchor = href => ({ getAttribute: () => null, parentNode: null, closest: () => ({ href }) })
  click(anchor('https://github.com/hectorchanht/opengoogle?q=secret'))
  click(anchor('/opengoogle/#status'))
  click({ getAttribute: k => (k === 'data-cta' ? 'hero' : null), parentNode: null, closest: () => null })
  ck.DA.flush()
  const out = ck.events().filter(e => e.event === 'outbound')
  ok(out.length === 1 && out[0].properties.dest === 'github.com', 'analytics: an outbound link reports its host only; a same-site link is not outbound')
  ok(ck.events().some(e => e.event === 'cta_click' && e.properties.cta_id === 'hero'), 'analytics: a data-cta click is tracked by its id')

  // resetId: a new id afterwards; fetch fallback when sendBeacon is missing
  const rs = browser()
  const oldId = rs.store['dawn-anon-id']
  const newId = rs.DA.resetId()
  ok(newId && newId !== oldId && rs.store['dawn-anon-id'] === newId, 'analytics: resetId stores and returns a new anon id')
  const fb = browser({ beacon: false })
  fb.DA.flush()
  ok(fb.sent.length === 1 && fb.sent[0].fetch, 'analytics: without sendBeacon events go out via fetch')

  // setLang (script 1): switches every data-i18n element and the toggle's aria-pressed
  const i18n = JSON.parse(/const I18N=(\{.*?\});\n/s.exec(html)[1])
  const k0 = Object.keys(i18n)[0]
  const el = (attrs) => ({ attrs, textContent: '', getAttribute(k) { return this.attrs[k] }, setAttribute(k, v) { this.attrs[k] = v }, addEventListener(t, fn) { this.onclick = fn } })
  const txt = el({ 'data-i18n': k0 }), en = el({ 'data-lang': 'en' }), zh = el({ 'data-lang': 'zh' }), unknown = el({ 'data-i18n': 'no-such-key' })
  unknown.textContent = 'keep'
  const doc = { documentElement: { lang: '' }, querySelectorAll: s => (s === '[data-i18n]' ? [txt, unknown] : s === '[data-lang]' ? [en, zh] : []) }
  const lctx = vm.createContext({ document: doc, localStorage: { getItem: () => null, setItem() {} }, navigator: { language: 'en' }, JSON })
  try { vm.runInContext(scripts[0], lctx) } catch (e) {}
  zh.onclick && zh.onclick()
  ok(doc.documentElement.lang === 'zh-Hant' && txt.textContent === i18n[k0].zh, 'setLang: zh sets lang=zh-Hant and swaps every data-i18n text')
  ok(zh.attrs['aria-pressed'] === 'true' && en.attrs['aria-pressed'] === 'false', 'setLang: the pressed state follows the chosen language')
  ok(unknown.textContent === 'keep', 'setLang: an element with an unknown key keeps its text')
  en.onclick && en.onclick()
  ok(doc.documentElement.lang === 'en' && txt.textContent === i18n[k0].en, 'setLang: en switches back')
}

// --- (16) coverage burn 6, 2026-12-14: path-style wikilinks, link-graph ambiguity, pagerank params,
// corrupt ranks cache, matchScore stop words, tier boosts ---
{
  const os = require('os')
  // linkGraph: Obsidian path-style wikilinks ([[Folder/Note]]), embeds, duplicate basenames
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'og-vault6-'))
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(vault, f)), { recursive: true }); fs.writeFileSync(path.join(vault, f), t) }
  w('A.md', 'see [[Sub/Target]] and [[📜 Canon/PIN.md]]\n')
  w('Sub/Target.md', 'x\n')
  w('📜 Canon/PIN.md', 'x\n')
  w('E.md', '![[Target]]\n')
  w('one/Dup.md', 'x\n'); w('two/Dup.md', 'x\n'); w('D.md', '[[Dup]]\n')
  const lg = og.linkGraph(vault, ['A.md', 'Sub/Target.md', '📜 Canon/PIN.md', 'E.md', 'one/Dup.md', 'two/Dup.md', 'D.md'])
  ok(lg.out.get('E.md').has('Sub/Target.md'), 'linkGraph: an embed ![[Target]] counts as a link')
  ok(lg.out.get('D.md').has('one/Dup.md') && !lg.out.get('D.md').has('two/Dup.md'), 'linkGraph: an ambiguous basename resolves to the first file in list order')
  knownBug(!lg.out.get('A.md').has('Sub/Target.md'), 'B9 linkGraph: a path-style wikilink [[Sub/Target]] is dropped (resolved by key of the whole path, not the basename)')
  knownBug(!lg.out.get('A.md').has('📜 Canon/PIN.md'), 'B9 linkGraph: [[📜 Canon/PIN.md]] (a form the real vault uses for canon seeds) adds no edge')

  // pagerank: d and maxIter are honoured
  const chain = { files: ['a', 'b', 'c'], out: new Map([['a', new Set(['b'])], ['b', new Set(['c'])], ['c', new Set()]]) }
  const d0 = og.pagerank(chain, { seeds: ['a'], d: 0 })
  ok(d0.rank.a === 1 && d0.rank.b === 0 && d0.rank.c === 0, 'pagerank: d=0 → rank is the teleport vector (all on the seed)')
  const capped = og.pagerank(chain, { maxIter: 1 })
  ok(capped.iterations === 1, 'pagerank: maxIter caps the iterations reported')
  const pr2 = og.pagerank(chain)
  ok(Math.abs(Object.values(pr2.rank).reduce((x, y) => x + y, 0) - 1) < 1e-9 && pr2.authority.c === 1, 'pagerank: a chain with a dangling sink sums to 1 and the sink holds top authority')
  const ghost = og.pagerank({ files: ['a'], out: new Map([['a', new Set(['nowhere'])]]) })
  ok(Math.abs(ghost.rank.a - 1) < 1e-9, 'pagerank: an edge to a file outside the graph is ignored (treated as dangling)')

  // cli.open: a corrupt ranks.json is rebuilt, a nested home is created, no .tmp is left
  const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'og-home6-')), 'deep', 'er')
  const prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = home
  const cli = require('./engine/cli.js')
  const m1 = { ...map, root: ROOT }
  cli.open({ nav: { VAULT: ROOT, read: () => m1, rebuild() {} } })
  const rf = path.join(home, 'ranks.json')
  ok(fs.existsSync(rf) && !fs.existsSync(rf + '.tmp'), 'cli.open: a missing nested OPENGOOGLE_HOME is created; the write leaves no .tmp')
  fs.writeFileSync(rf, '{not json')
  const m2 = { ...map, root: ROOT }
  const c = cli.open({ nav: { VAULT: ROOT, read: () => m2, rebuild() {} } })
  ok(c.ranks.version === og.RANKS_VERSION && JSON.parse(fs.readFileSync(rf, 'utf8')).version === og.RANKS_VERSION, 'cli.open: a corrupt ranks.json is rebuilt, not a crash')
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome

  // matchScore 40-tier: stop words and ≤2-char words do not count as content words
  ok(og.matchScore('gate of the human', 'human attention gate') === 40, 'matchScore: stop words are ignored in the all-words tier')
  ok(og.matchScore('ai gate', 'human attention gate') === 0, 'matchScore: a ≤2-char word leaves one content word → no all-words match')
  ok(og.matchScore('gate human', 'human attention gate') === 40, 'matchScore: word order does not matter in the all-words tier')

  // search: tier boosts (canon 8, mirror 4, vault 0, unknown 0)
  const tm = { version: 1, bridge: {}, nodes: ['canon', 'mirror', 'vault', 'weird'].map(t => ({ id: t, title: 'Zeta', tier: t, aliases: { en: ['zeta'], zh: [] }, primary: { file: t + '.md', line: 1 }, locations: [{ file: t + '.md', line: 1, tier: t }] })) }
  const tr = og.search(tm, null, 'zeta').results
  const tb = Object.fromEntries(tr.map(r => [r.id, r.signals.tier]))
  ok(tb.canon === 8 && tb.mirror === 4 && tb.vault === 0 && tb.weird === 0, 'search: tier boost canon 8 / mirror 4 / vault 0 / unknown 0')
  ok(tr.map(r => r.id).join() === 'canon,mirror,vault,weird', 'search: equal matches order by tier, then id')
}

// --- (17) coverage burn 7, 2026-12-21: STALE output, default navigator path, ranks-cache write failures,
// contract holes, link syntaxes, a killed chrome component ---
{
  const os = require('os')
  const { spawnSync } = require('child_process')
  const { pathToFileURL } = require('url')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-b7-'))
  const node = (id, title, file, line) => ({ id, title, tier: 'vault', aliases: { en: [], zh: [] }, primary: { file, line }, locations: [{ file, line, tier: 'vault' }] })
  const thrown = f => { try { f(); return null } catch (e) { return e } }

  // The plain CLI output must say STALE: it is the only warning a terminal reader gets.
  // The navigator is found through HOME, as on Dawn's machine, with OPENGOOGLE_NAVIGATOR unset.
  const vault = path.join(tmp, 'vault'), fakeHome = path.join(tmp, 'user')
  fs.mkdirSync(vault); fs.mkdirSync(path.join(fakeHome, 'agent-board'), { recursive: true })
  fs.writeFileSync(path.join(vault, 'moved.md'), 'intro\nsomething else now\n')
  fs.writeFileSync(path.join(vault, 'kept.md'), 'intro\nWidget kept\n')
  const staleMap = { version: 1, signature: 'b7', root: vault, builtAt: 0, bridge: {},
    nodes: [node('m', 'Widget moved', 'moved.md', 2), node('g', 'Widget gone', 'gone.md', 1), node('k', 'Widget kept', 'kept.md', 2)] }
  const navFile = path.join(fakeHome, 'agent-board', 'navigator.js')
  fs.writeFileSync(navFile, 'module.exports = { VAULT: ' + JSON.stringify(vault) + ', read: () => (' + JSON.stringify(staleMap) + '), rebuild() {} }')
  const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome }
  delete env.OPENGOOGLE_NAVIGATOR; delete env.OPENGOOGLE_HOME
  const cliRun = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'engine', 'cli.js'), ...args], { env, encoding: 'utf8' })
  const out = cliRun('widget')
  const lineOf = f => out.stdout.split('\n').find(l => l.includes(f + ':')) || ''
  ok(out.status === 0 && /STALE: line no longer names this node$/.test(lineOf('moved.md')), 'cli main: plain output marks a moved line STALE with the reason')
  ok(/md5=null {2}STALE: file missing$/.test(lineOf('gone.md')), 'cli main: plain output marks a missing file STALE')
  ok(lineOf('kept.md') && !/STALE/.test(lineOf('kept.md')), 'cli main: a line that still names its node is not marked')
  const st = cliRun('--status')
  ok(st.status === 0 && JSON.parse(st.stdout).navigator === navFile, 'navigatorPath: without OPENGOOGLE_NAVIGATOR the CLI finds ~/agent-board/navigator.js')
  ok(fs.existsSync(path.join(fakeHome, '.opengoogle', 'ranks.json')), 'cli.open: without OPENGOOGLE_HOME ranks are cached in ~/.opengoogle')

  // cli.run: `now` reaches the freshness signal
  const cli = require('./engine/cli.js')
  const prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = path.join(tmp, 'home')
  const nav = { VAULT: vault, read: () => staleMap, rebuild() {} }
  const freshAt = now => cli.run('widget kept', { nav, now }).results.find(r => r.id === 'k').signals.freshness
  const mt = cli.open({ nav }).ranks.mtime['kept.md']
  ok(freshAt(mt) === og.W.freshness && freshAt(mt + og.W.halfLifeDays * 86400000) === og.W.freshness / 2, 'cli.run: now is passed through to the freshness signal')

  // B10: the ranks cache is only an optimisation, but a cache that cannot be written loses the answer.
  const asFile = path.join(tmp, 'home-is-a-file')
  fs.writeFileSync(asFile, '')
  process.env.OPENGOOGLE_HOME = asFile
  const wErr = thrown(() => cli.run('widget', { nav: { ...nav, read: () => ({ ...staleMap, signature: 'b10' }) } }))
  knownBug(wErr && /EEXIST|ENOTDIR/.test(wErr.code), 'B10 cli.open: an unwritable ranks cache fails the whole query (' + (wErr && wErr.code) + '), though the ranks are already in memory')
  // B10, second way in: every process writes the same ranks.json.tmp. Replay the interleaving where
  // another process renames that file away between our write and our rename.
  process.env.OPENGOOGLE_HOME = path.join(tmp, 'race')
  const realRename = fs.renameSync
  let rErr
  fs.renameSync = (a, b) => { realRename(a, b); return realRename(a, b) }
  try { rErr = thrown(() => cli.run('widget', { nav: { ...nav, read: () => ({ ...staleMap, signature: 'b10-race' }) } })) } finally { fs.renameSync = realRename }
  knownBug(rErr && rErr.code === 'ENOENT', 'B10 cli.open: two processes rebuilding ranks at once share one ranks.json.tmp; the slower one crashes (' + (rErr && rErr.code) + ')')
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome

  // B11: checkMap promises a list of problems; on these shapes it throws, or passes a map that crashes search().
  const nullNode = thrown(() => og.checkMap({ version: 1, bridge: {}, nodes: [null] }))
  knownBug(nullNode instanceof TypeError, 'B11 checkMap: a null node throws TypeError instead of being reported')
  const objNodes = thrown(() => og.checkMap({ version: 1, bridge: {}, nodes: {} }))
  knownBug(objNodes instanceof TypeError, 'B11 checkMap: nodes as an object throws TypeError before "must be an array" is returned')
  const badBridge = { version: 1, bridge: { gate: null }, nodes: [] }
  knownBug(og.checkMap(badBridge).length === 0 && thrown(() => og.search(badBridge, {}, 'x')) instanceof TypeError, 'B11 checkMap: a bridge term whose value is not a list passes the contract, then search() throws TypeError')

  // B12: Markdown links the graph does not see
  fs.writeFileSync(path.join(vault, 'L.md'), '[a](kept.md "a title")\n')
  fs.writeFileSync(path.join(vault, 'S.md'), '[b](<two words.md>)\n')
  fs.writeFileSync(path.join(vault, 'T.md'), '| [[kept\\|label]] |\n')
  fs.writeFileSync(path.join(vault, 'two words.md'), 'x\n')
  const lg = og.linkGraph(vault, ['L.md', 'S.md', 'T.md', 'kept.md', 'two words.md'])
  ok(lg.out.get('T.md').has('kept.md'), 'linkGraph: an escaped pipe in a table cell ([[kept\\|label]]) still resolves')
  knownBug(!lg.out.get('L.md').has('kept.md'), 'B12 linkGraph: a link with a title, [a](kept.md "a title"), adds no edge')
  knownBug(!lg.out.get('S.md').has('two words.md'), 'B12 linkGraph: an angle-bracket link, [b](<two words.md>), adds no edge')

  // B13: key() of an emoji-only title is '', and every line includes ''
  const emo = og.withProvenance({ results: [{ title: '🔥', provenance: [{ file: 'kept.md', line: 2 }] }] }, vault).results[0].provenance[0]
  knownBug(emo.stale === false, 'B13 withProvenance: a node titled only with emoji/punctuation is never flagged stale')

  // pagerank: an empty vault is an empty answer, not NaN
  const none = og.pagerank({ files: [], out: new Map() })
  ok(none.iterations === 0 && Object.keys(none.rank).length === 0 && Object.keys(none.authority).length === 0, 'pagerank: no files → empty ranks')

  // dawn-chrome: a component killed by a signal has no exit code; that must not read as success
  const preload = path.join(tmp, 'stub.mjs')
  fs.writeFileSync(preload, "globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => \"console.log('dawn-chrome: OK'); process.kill(process.pid, 'SIGKILL'); setTimeout(() => {}, 5000)\" })\n")
  const killed = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, path.join(__dirname, 'scripts', 'dawn-chrome.mjs'), 'check'], { encoding: 'utf8' })
  ok(killed.status === 1, 'dawn-chrome: a component killed by a signal → exit 1, even after it printed OK (exit ' + killed.status + ')')

  og.clearCache()
  fs.rmSync(tmp, { recursive: true, force: true })
}

// --- (18) coverage burn 8, 2026-12-21: mixed-script titles, long source lines, takeaway word bounds,
// analytics batching, fallbacks and privacy edges ---
{
  const os = require('os')
  const vm = require('vm')
  const mapOf = (...nodes) => ({ version: 1, signature: 'b8', bridge: {}, nodes })
  const ids = (m, q) => og.search(m, null, q).results.map(r => r.id)

  // B14: key() glues Latin to Han, so a Latin phrase in a mixed title has no word bound on that side.
  // (B7 is the same glue on the query side.)
  const mt = mapOf(node('mix', '注意力閘 Attention Gate'), node('sep', '注意力閘 / x'))
  ok(ids(mt, '注意力閘').sort().join() === 'mix,sep', 'search: the Han half of a mixed title matches')
  ok(ids(mt, '注意力閘 Attention Gate')[0] === 'mix', 'search: a mixed title typed in full matches exactly')
  knownBug(!ids(mt, 'attention gate').includes('mix'), 'B14 search: the Latin half of a mixed title ("注意力閘 Attention Gate") is not found by "attention gate" unless the navigator also lists it as an alias')

  // B15: the staleness check reads the 240-char display excerpt, not the source line
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'og-b8-'))
  fs.writeFileSync(path.join(vault, 'long.md'), 'intro\n' + 'x '.repeat(100) + 'Near Title\n' + 'x '.repeat(200) + 'Far Title\n')
  const prov = (title, line) => og.withProvenance({ results: [{ title, provenance: [{ file: 'long.md', line }] }] }, vault).results[0].provenance[0]
  ok(prov('Near Title', 2).stale === false, 'withProvenance: a title inside the first 240 chars of a long line is not stale')
  knownBug(prov('Far Title', 3).stale === 'line no longer names this node', 'B15 withProvenance: a title past char 240 of its own line is falsely flagged stale')
  fs.rmSync(vault, { recursive: true, force: true })
  og.clearCache()

  // B16: matchScore keeps Latin word bounds; the takeaway fallback does not
  const tk = mapOf(node('t', 'Alpha', { takeaway: 'Investigate the start of a delegated task' }))
  ok(ids(tk, 'start').join() === 't', 'search: a whole word in the takeaway matches')
  ok(ids(tk, 'x').length === 0, 'search: a one-character query never matches through the takeaway')
  knownBug(ids(tk, 'art').join() === 't', 'B16 search: the takeaway fallback matches inside Latin words ("art" finds "start")')

  // --- analytics script against a stub browser (no network) ---
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8')
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1]
  function browser({ beacon = () => true, storage, ls = {} } = {}) {
    const store = { ...ls }, sent = [], on = {}, docOn = {}, timers = []
    const clock = { now: Date.UTC(2026, 11, 21) }
    class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])) } static now() { return clock.now } }
    let n = 0
    const ctx = {
      innerWidth: 1280, URL, Date: FakeDate,
      Blob: class { constructor(parts) { this.text = parts.join('') } },
      localStorage: storage || { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } },
      addEventListener: (k, fn) => { on[k] = fn },
      setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length }, clearInterval: id => { timers[id - 1].cleared = true },
      crypto: { randomUUID: () => 'uuid-' + ++n },
      navigator: { sendBeacon: (url, blob) => { const r = beacon(); if (r) sent.push({ via: 'beacon', batch: JSON.parse(blob.text).batch }); return r } },
      fetch: (url, o) => { sent.push({ via: 'fetch', keepalive: o.keepalive, batch: JSON.parse(o.body).batch }); return Promise.resolve() },
      location: { pathname: '/', href: 'https://opengoogle.dawnstudio.app/', origin: 'https://opengoogle.dawnstudio.app', host: 'opengoogle.dawnstudio.app' },
      document: { documentElement: { lang: 'en' }, addEventListener: (k, fn) => { docOn[k] = fn }, visibilityState: 'visible' },
    }
    ctx.window = ctx
    vm.createContext(ctx)
    vm.runInContext(script, ctx)
    return { ctx, store, sent, on, docOn, timers, clock, DA: ctx.DA, events: name => sent.flatMap(s => s.batch).filter(e => !name || e.event === name) }
  }

  // batching: page load queues 2 events (session_start, pageview)
  const q = browser()
  for (let i = 0; i < 7; i++) q.DA.track('t', { i })
  ok(q.sent.length === 0, 'analytics: 9 queued events wait for the timer')
  q.DA.track('t', { i: 7 })
  ok(q.sent.length === 1 && q.sent[0].batch.length === 10, 'analytics: the 10th queued event sends one batch of 10')
  q.DA.track('late', {})
  ok(q.timers.length === 1 && q.timers[0].ms === 5000, 'analytics: one flush timer, every 5 s')
  q.timers[0].fn(); q.timers[0].fn()
  ok(q.sent.length === 2 && q.events('late').length === 1, 'analytics: the timer sends what is queued, once; an empty queue sends nothing')
  q.DA.track('hide', {})
  q.docOn.visibilitychange()
  ok(q.events('hide').length === 0, 'analytics: becoming visible does not flush')
  q.ctx.document.visibilityState = 'hidden'; q.docOn.visibilitychange()
  ok(q.events('hide').length === 1, 'analytics: hiding the tab flushes the queue')

  // transport and storage failures must never break the page
  const refused = browser({ beacon: () => false }); refused.DA.flush()
  ok(refused.sent.length === 1 && refused.sent[0].via === 'fetch' && refused.sent[0].keepalive === true, 'analytics: a refused beacon falls back to a keepalive fetch')
  const throwing = browser({ beacon: () => { throw new Error('blocked') } }); throwing.DA.flush()
  ok(throwing.sent.length === 1 && throwing.sent[0].via === 'fetch', 'analytics: a throwing beacon falls back to fetch')
  const deny = () => { throw new Error('SecurityError') }
  const noStore = browser({ storage: { getItem: deny, setItem: deny, removeItem: deny } }); noStore.DA.flush()
  ok(noStore.events('session_start').length === 1 && noStore.events()[0].distinct_id, 'analytics: blocked localStorage does not break the page script')

  // session end: once, with the right bucket
  const bucketAt = sec => { const s = browser(); s.clock.now += sec * 1000; s.on.pagehide(); s.on.pagehide(); const e = s.events('session_end'); return e.length + ':' + e[0].properties.duration_bucket }
  ok([59, 60, 299, 300, 899, 900].map(bucketAt).join() === '1:<60,1:60-300,1:60-300,1:300-900,1:300-900,1:>900', 'analytics: session_end is sent once; bucket edges at 60, 300 and 900 s')

  // identity and opt-out edges
  const o = browser()
  o.DA.setOptOut(true)
  ok(o.timers[0].cleared === true && o.DA.resetId() === '' && !('dawn-anon-id' in o.store), 'analytics: after opt-out the timer stops and resetId returns "" without minting an id')
  o.DA.setOptOut(false); o.DA.track('back', {}); o.DA.flush()
  ok(!('dawn-analytics-off' in o.store) && o.events('back').length === 0, 'analytics: opting back in clears the flag and takes effect only on the next load')
  const rid = browser(), firstId = rid.store['dawn-anon-id'], firstSession = rid.DA._state.sessionId
  rid.DA.resetId(); rid.DA.track('after', {}); rid.DA.flush()
  const after = rid.events('after')[0]
  ok(rid.events('pageview')[0].distinct_id === firstId && after.distinct_id === rid.store['dawn-anon-id'] && after.distinct_id !== firstId, 'analytics: resetId sends the queue under the old id, later events under the new one')
  ok(after.properties.session_id !== firstSession && after.properties.is_returning === false, 'analytics: resetId starts a new session as a new visitor')

  // error capture
  const errs = (...evs) => { const e = browser(); evs.forEach(x => e.on.error(x)); return e.events('error').map(x => x.properties) }
  const same = { message: 'boom', filename: 'https://cdn.example.com/a.js?token=s3cret#f', lineno: 1, colno: 2 }
  const dd = errs(same, same)
  ok(dd.length === 1 && dd[0].source === 'https://cdn.example.com/a.js', 'analytics: a repeated error is sent once; another origin keeps origin + path, never the query')
  ok(errs({ message: 'x'.repeat(500) })[0].message.length === 200, 'analytics: error messages are cut at 200 chars')
  ok(errs({ message: 'Uncaught Error: outer', error: new TypeError('inner') })[0].message === 'TypeError: inner', 'analytics: the error object wins over the event message')
  // B17: the quoted-run regex pairs the apostrophe of "Can't" with the opening quote of the typed value
  const leak = errs({ message: "Can't parse 'my typed secret'" })[0].message
  knownBug(/my typed secret/.test(leak), 'B17 analytics scrub: an apostrophe before a quoted value lets the quoted (user-typed) text through (' + leak + ')')
  // B18: only track() re-reads the opt-out flag; a queue from before an opt-out in another tab still goes out
  const two = browser()
  two.store['dawn-analytics-off'] = '1'
  two.timers[0].fn(); two.on.pagehide()
  knownBug(two.events().length > 0, 'B18 analytics: after an opt-out in another tab, this tab still sends (' + two.events().map(e => e.event).join() + ')')
}

// --- (19) coverage burn 9, 2026-12-29: functions/_middleware.js, the gate that keeps repo-only files off the live site ---
// Cloudflare Pages uploads the whole repo; this function alone turns the private part into 404s. Pages bundles
// its JSON imports; plain Node wants an import attribute, so a temp copy gets the JSON inlined. A child process
// runs the real function against a stub `next` and `env.ASSETS` and reports back as JSON (no network).
{
  const os = require('os')
  const { spawnSync } = require('child_process')
  const { pathToFileURL } = require('url')
  const routes = JSON.parse(fs.readFileSync(path.join(__dirname, '_routes.json'), 'utf8'))
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'dawn-publish.json'), 'utf8'))
  const src = fs.readFileSync(path.join(__dirname, 'functions', '_middleware.js'), 'utf8')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-gate-'))
  function gate(requests, over = {}) {
    const json = { '../_routes.json': { ...routes, ...over.routes }, '../dawn-publish.json': { ...config, ...over.config } }
    const inlined = src.replace(/^import (\w+) from '([^']+)';$/gm, (_, name, file) => `const ${name} = ${JSON.stringify(json[file])};`)
    const mod = path.join(tmp, 'mw.mjs'), run = path.join(tmp, 'run.mjs')
    fs.writeFileSync(mod, inlined)
    fs.writeFileSync(run, `import { onRequest } from ${JSON.stringify(pathToFileURL(mod).href)}
const out = []
for (const [method, url] of ${JSON.stringify(requests)}) {
  const asked = []
  const res = await onRequest({ request: new Request(url, { method }), next: () => new Response('NEXT'),
    env: { ASSETS: { fetch: async u => { asked.push(String(u)); return new Response('NOT-FOUND-PAGE') } } } })
  out.push({ status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers), asked })
}
console.log(JSON.stringify(out))`)
    const r = spawnSync(process.execPath, [run], { encoding: 'utf8' })
    if (r.status !== 0) { ok(false, 'publish gate: the middleware runs under Node: ' + r.stderr); return requests.map(() => ({ headers: {}, asked: [] })) }
    return JSON.parse(r.stdout)
  }
  const HOST = 'https://' + config.host
  const get = (paths, over) => gate(paths.map(p => ['GET', HOST + p]), over)
  const wrong = (paths, served, over) => { const rs = get(paths, over); return paths.filter((_, i) => (rs[i].body === 'NEXT') !== served) }

  // every file in the checkout that is not on the allowlist must answer 404, whatever gets added later
  const walk = d => fs.readdirSync(path.join(__dirname, d), { withFileTypes: true }).flatMap(e =>
    /^(\.git|\.codegraph|\.claude|node_modules|\.DS_Store)$/.test(e.name) ? [] : e.isDirectory() ? walk(d + e.name + '/') : ['/' + d + e.name])
  const site = ['/index.html', '/404.html', ...routes.exclude.filter(p => /\.\w+$/.test(p))]
  const repoOnly = walk('').filter(f => !site.includes(f))
  ok(repoOnly.includes('/engine/cli.js') && repoOnly.includes('/test/fixture-nav.json') && repoOnly.some(f => f.startsWith('/.planning/')), 'publish gate: the walk sees the private files (' + repoOnly.length + ')')
  let bad = wrong(repoOnly.map(encodeURI), false)
  ok(bad.length === 0, 'publish gate: every repo-only file answers 404: ' + bad.join(' '))
  bad = wrong(['/engine/cli', '/engine/cli.js/', '/engine/cli%2Ejs', '//engine/cli.js', '/engine/', '/engine/rank.js/../cli.js', '/engine/cli.js?x=/og.png', '/og.png/../test.js', '/og.pngx', '/README', '/nope'], false)
  ok(bad.length === 0, 'publish gate: other spellings of private paths, look-alikes and unknown paths answer 404 too: ' + bad.join(' '))

  // the site itself
  bad = wrong([...site, ...routes.exclude, '/index', '/404/', '/?utm=x'], true)
  ok(bad.length === 0, 'publish gate: every published path, and the spellings Pages redirects, is served: ' + bad.join(' '))
  ok(site.every(f => fs.existsSync(path.join(__dirname, f))), 'publish gate: every allowlisted file exists in the repo')
  ok(!routes.exclude.some(p => p.includes('*')) && routes.include.join() === '/*', 'publish gate: the function sees every path; no wildcard on the allowlist')
  ok(config.private.every(p => !routes.exclude.includes('/' + p)), 'publish gate: files declared private are not on the allowlist')
  const page = ['index.html', '404.html'].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n')
  const refs = [...page.matchAll(/(?:src|href|content)="([^"]+)"/g)].map(m => m[1].replace(HOST, '')).filter(u => /^\/(?!\/)/.test(u))
  bad = wrong([...new Set(refs)], true)
  ok(refs.includes('/og.png') && bad.length === 0, 'publish gate: every local file the pages link to is published: ' + bad.join(' '))

  // the 404 answer
  const [g, h] = gate([['GET', HOST + '/engine/cli.js?a=1'], ['HEAD', HOST + '/engine/cli.js']])
  ok(g.status === 404 && g.body === 'NOT-FOUND-PAGE' && g.asked.join() === HOST + '/404', 'publish gate: a private path gets the site 404 page with status 404, never the file asked for')
  ok(h.status === 404 && h.body === '', 'publish gate: HEAD on a private path is a 404 with no body')
  ok(/^text\/html/.test(g.headers['content-type']) && g.headers['cache-control'] === 'no-store' && g.headers['x-content-type-options'] === 'nosniff', 'publish gate: the 404 is HTML, not cached, not sniffed')

  // rules this repo does not use yet, but the shared function supports
  const over = { routes: { exclude: ['/docs/*'] }, config: { functions: ['/api/*'] } }
  ok(wrong(['/docs/a', '/docs/a/b.html', '/api/x'], true, over).length === 0 && wrong(['/docsx', '/apix', '/'], false, over).length === 0, 'publish gate: "/x/*" rules and declared functions pass, look-alike prefixes do not')
  fs.rmSync(tmp, { recursive: true, force: true })
}

// --- (20) coverage burn 9: gaps found by mutation testing (code changed on purpose, suite still green) ---
{
  const os = require('os')
  const vm = require('vm')
  const mapOf = (nodes, bridge = {}) => ({ version: 1, signature: 'b9', bridge, nodes })

  // checkMap: each field the engine reads is required on its own, not only all of them at once
  const drop = {
    id: n => { delete n.id }, title: n => { delete n.title }, tier: n => { delete n.tier }, aliases: n => { delete n.aliases },
    'aliases.en': n => { delete n.aliases.en }, 'aliases.zh': n => { delete n.aliases.zh }, primary: n => { delete n.primary },
    'primary.file': n => { delete n.primary.file }, 'primary.line': n => { delete n.primary.line }, locations: n => { delete n.locations },
  }
  const missed = Object.keys(drop).filter(f => { const n = JSON.parse(JSON.stringify(map.nodes[0])); drop[f](n); return og.checkMap(mapOf([n])).length !== 1 })
  ok(missed.length === 0, 'contract: a node missing any single field is rejected: ' + missed.join(', '))
  ok(og.checkMap({ version: 1, nodes: [], bridge: 'x' }).length === 1, 'contract: a bridge that is not an object is rejected')

  // the ranking weights, as numbers: the other tests read them from W, so a changed weight would pass
  ok(JSON.stringify(og.W) === '{"authority":12,"locations":1,"locationsCap":4,"freshness":4,"halfLifeDays":30}', 'weights: authority 12, one point per mirror up to 4, freshness 4 with a 30-day half-life')
  const loc = n => Array.from({ length: n }, (_, i) => ({ file: i + '.md', line: 1, tier: 'vault' }))
  const sig = (n, ranks) => og.search(mapOf([n]), ranks, 'widget', { now: 0 }).results[0]
  ok([1, 2, 3, 5, 6].map(n => sig(node('w', 'Widget', { locations: loc(n) })).signals.locations).join() === '0,1,2,4,4', 'search: each extra location adds 1, capped at 4')
  const s = sig(node('w', 'Widget', { tier: 'canon', locations: loc(2) }), { authority: { 'w.md': 0.5 } })
  ok(s.signals.authority === 6 && s.score === 100 + 8 + 6 + 1, 'search: score = match + tier + authority + locations + freshness (got ' + s.score + ')')

  // takeaway fallback: worth 15, scaled by the form weight, from two characters up
  const tk = mapOf([node('t', 'Alpha', { takeaway: 'use a zz widget 注意 here' })], { gadget: ['注意'] })
  const direct = og.search(tk, null, 'widget').results[0], bridged = og.search(tk, null, 'gadget')
  ok(direct.signals.match === 15 && direct.matched.how === 'direct+takeaway', 'search: a takeaway hit is worth 15')
  ok(bridged.results[0].signals.match === +(15 * 0.95).toFixed(3) && bridged.results[0].matched.how === 'bridged+takeaway', 'search: a bridged takeaway hit is scaled by the form weight')
  ok(og.search(tk, null, 'zz').results.length === 1, 'search: a two-character query reaches the takeaway')
  ok(og.search(mapOf(Array.from({ length: 12 }, (_, i) => node('n' + i, 'Widget'))), null, 'widget').results.length === 10, 'search: 10 results by default')

  // cli.run: the same check in section 15 has too few fixture hits to reach the limit
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'og-home9-')), prevHome = process.env.OPENGOOGLE_HOME
  process.env.OPENGOOGLE_HOME = home
  const many = { ...mapOf(Array.from({ length: 12 }, (_, i) => node('n' + i, 'Widget'))), root: ROOT }
  ok(require('./engine/cli.js').run('widget', { nav: { VAULT: ROOT, read: () => many, rebuild() {} } }).results.length === 8, 'cli.run: 8 results by default when more match')
  if (prevHome === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = prevHome
  fs.rmSync(home, { recursive: true, force: true })

  // matchScore length limits, at the limit
  ok(og.matchScore('ab c', 'ab') === 45 && og.matchScore('a bc', 'a') === 0 && og.matchScore('ab', 'a') === 0, 'matchScore: alias-in-query needs a query of 4+ and an alias of 2+ characters')
  ok(og.matchScore('ant bee', 'bee the ant') === 40, 'matchScore: three-letter words count as content words')

  // withProvenance: the same relative path under two roots is two files
  const roots = ['One', 'Two'].map(t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'og-b9-')); fs.writeFileSync(path.join(d, 'a.md'), '   ' + t + '  \n'); return d })
  const texts = roots.map((d, i) => og.withProvenance({ results: [{ title: ['One', 'Two'][i], provenance: [{ file: 'a.md', line: 1 }] }] }, d).results[0].provenance[0])
  ok(texts.map(p => p.text + p.stale).join() === 'Onefalse,Twofalse' && texts[0].md5 !== texts[1].md5, 'withProvenance: file facts are kept per root, and the line text is trimmed')
  roots.forEach(d => fs.rmSync(d, { recursive: true, force: true }))
  og.clearCache()

  // B19: a file listed twice in seeds is counted in the divisor twice but gets its teleport share once
  const g = { files: ['a', 'b'], out: new Map([['a', new Set(['b'])], ['b', new Set(['a'])]]) }
  const total = seeds => Object.values(og.pagerank(g, { seeds }).rank).reduce((x, y) => x + y, 0)
  ok(Math.abs(total(['a', 'b']) - 1) < 1e-6, 'pagerank: rank sums to 1 with distinct seeds')
  knownBug(Math.abs(total(['a', 'a']) - 1) > 0.01, 'B19 pagerank: a repeated seed breaks "rank sums to 1" (sum ' + total(['a', 'a']).toFixed(2) + '); buildRanks removes repeats, so only a direct caller hits it')

  // --- analytics script against a stub browser (no network) ---
  const script = [...fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1]
  const siteInit = /DA\.init\(\{ game: 'opengoogle'[^)]*\)/
  ok(siteInit.test(script), 'analytics: the page starts the module with its own slug')
  function browser({ width = 1280, ls = {}, init, uuid = true } = {}) {
    const store = { ...ls }, sent = [], on = {}, docOn = {}, capture = {}, timers = []
    let n = 0
    const ctx = {
      innerWidth: width, URL, Blob: class { constructor(p) { this.text = p.join('') } },
      localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } },
      addEventListener: (k, fn) => { on[k] = fn }, setInterval: fn => timers.push(fn), clearInterval() {},
      crypto: uuid ? { randomUUID: () => 'uuid-' + ++n } : {},
      navigator: { sendBeacon: (url, b) => { sent.push(JSON.parse(b.text).batch); return true } },
      location: { pathname: '/', href: 'https://opengoogle.dawnstudio.app/', origin: 'https://opengoogle.dawnstudio.app', host: 'opengoogle.dawnstudio.app' },
      document: { documentElement: { lang: 'en' }, addEventListener: (k, fn, c) => { docOn[k] = fn; capture[k] = c }, visibilityState: 'visible' },
    }
    ctx.window = ctx
    vm.createContext(ctx)
    vm.runInContext(init ? script.replace(siteInit, `DA.init(${init})`) : script, ctx)
    const events = name => { ctx.DA.flush(); return sent.flat().filter(e => !name || e.event === name) }
    return { ctx, store, sent, on, docOn, capture, timers, DA: ctx.DA, events, props: name => events(name).map(e => e.properties) }
  }

  ok([640, 641, 1024, 1025, 0].map(w => browser({ width: w }).props('pageview')[0].platform).join() === 'mobile,tablet,tablet,desktop,mobile', 'analytics: platform edges at 640 and 1024 px')
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(browser({ uuid: false }).store['dawn-anon-id']), 'analytics: without crypto.randomUUID the id is still a v4 UUID')
  const first = browser(), again = browser({ ls: { 'dawn-anon-id': 'old' } })
  ok(first.props('session_start')[0].is_returning === false && Math.abs(first.store['dawn-last-visit'] - Date.now()) < 60000, 'analytics: a first visit is not returning, and its time is stored for the next one')
  ok(first.events('return_visit').length === 0 && again.events('return_visit').length === 0, 'analytics: no return_visit without a known last visit')
  first.DA.init({ game: 'other' })
  ok(first.events('session_start').length === 1 && first.timers.length === 1 && first.DA._state.game === 'opengoogle', 'analytics: a second init is ignored')
  const bare = browser({ init: '{ errors: false }' })
  ok(!bare.on.error && !bare.on.unhandledrejection && bare.on.pagehide, 'analytics: errors: false adds no error listeners')
  const p0 = bare.props('pageview')[0]
  ok(p0.product_type === 'game' && p0.game === '' && p0.game_version === '' && p0.lang === 'en', 'analytics: product type defaults to game; missing fields are empty, not undefined')
  const idle = browser(); idle.DA.flush(); idle.DA.flush()
  ok(idle.sent.length === 1, 'analytics: flushing an empty queue sends no request')

  // opt-out: nothing leaves afterwards, by any route
  const off = browser(); off.DA.setOptOut(true)
  const n0 = off.sent.length
  off.on.pagehide(); off.on.error({ message: 'late' }); off.DA.track('late', {}); off.timers[0]()
  ok(off.sent.length === n0, 'analytics: after opt-out, leaving the page, errors and events send nothing')
  const other = browser(); other.DA.flush(); other.store['dawn-analytics-off'] = '1'; other.DA.track('x', {})
  delete other.store['dawn-analytics-off']; other.DA.track('y', {})
  ok(other.events('x').length === 0 && other.events('y').length === 0, 'analytics: an opt-out seen by track() drops that event and holds until the next load')
  const stored = browser({ ls: { 'dawn-analytics-off': '1', 'dawn-anon-id': 'old' } })
  ok(stored.DA.resetId() === '' && !('dawn-anon-id' in stored.store), 'analytics: resetId while opted out deletes a left-over id')

  // error capture
  const errs = (...evs) => { const e = browser(); evs.forEach(x => e.on.error(x)); return e.props('error') }
  const at = errs({ message: 'boom', lineno: 7, colno: 9 }, { message: 'boom', lineno: 8, colno: '9' }, { message: 'boom' })
  ok(at.map(e => e.line + ':' + e.col).join() === '7:9,8:0,0:0', 'analytics: the same message on another line is another error; line and col are numbers or 0')
  ok(errs({ message: '' }, null, { message: 5 }).length === 0 && errs({ message: '', error: new Error('real') })[0].message === 'Error: real', 'analytics: an empty event is not an error, unless it carries an error object')
  ok(errs({ message: 'mail Ann@Example.IO at HTTPS://X.com/a?token=abc id 12345 code 1234' })[0].message === 'mail [email] at HTTPS://X.com/a id # code 1234', 'analytics: scrubbing ignores case, takes 2-letter domains and starts at 5 digits')
  const rej = browser(); rej.on.unhandledrejection({ reason: 'plain' }); rej.on.unhandledrejection(null)
  rej.on.unhandledrejection({ get reason() { throw new Error('x') } })
  ok(rej.props('error').map(e => [e.error_kind, e.message, e.line, e.col].join('/')).join() === 'rejection/plain/0/0,rejection/non-error rejection/0/0,rejection/unreadable rejection/0/0', 'analytics: string, empty and unreadable rejections are all reported, none throws')

  // clicks
  const c = browser(), el = (cta, parentNode, href) => ({ getAttribute: () => cta, parentNode, closest: () => (href ? { href } : null) })
  c.docOn.click({ target: el(null, el('inner', el('outer', c.ctx.document))) })
  ok(c.props('cta_click').map(e => e.cta_id).join() === 'inner', 'analytics: a click counts once, for the nearest data-cta')
  c.docOn.click({ target: { parentNode: c.ctx.document } })
  for (const h of ['mailto:a@b.co', 'https://opengoogle.dawnstudio.app/x', '#top', 'http://[bad']) c.docOn.click({ target: el(null, null, h) })
  ok(c.events('outbound').length === 0 && c.events('cta_click').length === 1, 'analytics: text nodes, mail, same-site and malformed links are not outbound')
  ok(c.capture.click === true, 'analytics: clicks are read in the capture phase, so a handler that stops the event does not hide them')
}

// --- (22) mention edges: a file named in running text, for the grader only ---
{
  const os = require('os'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-mention-')), put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t) }
  put('A.md', 'see `dir/PIN.md`, Ship Pipeline.md and [[Both]], Both.md again. Not XPIN.md, GATE.mdx, A.md or https://x.co/URL.md')
  for (const f of ['PIN.md', 'Ship Pipeline.md', 'Pipeline.md', 'Both.md', 'XPIN.mdx', 'GATE.md', 'URL.md', 'mirror/PIN.md']) put(f, '')
  put('one/AGENTS.md', ''); put('two/AGENTS.md', ''); put('one/n.md', 'AGENTS.md'); put('three/n.md', 'AGENTS.md')
  const files = ['A.md', 'PIN.md', 'Ship Pipeline.md', 'Pipeline.md', 'Both.md', 'GATE.md', 'URL.md', 'mirror/PIN.md', 'one/AGENTS.md', 'two/AGENTS.md', 'one/n.md', 'three/n.md']
  const on = og.linkGraph(root, files, { mentions: true, copies: new Set(['mirror/PIN.md']) }).out, off = og.linkGraph(root, files).out
  ok(JSON.stringify([...on.get('A.md')].sort()) === JSON.stringify([['Both.md', 1], ['PIN.md', 0.3], ['Ship Pipeline.md', 0.3]]), 'mentions: whole file names only, a link outweighs a mention of the same file ' + JSON.stringify([...on.get('A.md')]))
  ok([...on.get('one/n.md').keys()].join() === 'one/AGENTS.md' && on.get('three/n.md').size === 0, 'mentions: a name several files hold means the one in the same folder, or none')
  ok([...off.get('A.md').keys()].join() === 'Both.md', 'mentions: off by default, so search ranks by links only')
  const w = og.pagerank({ files: ['a', 'b', 'c'], out: new Map([['a', new Map([['b', 1], ['c', 0.25]])]]) }, { seeds: ['a'] })
  ok(Math.abs(w.rank.b / w.rank.c - 4) < 1e-6 && Math.abs(w.rank.a + w.rank.b + w.rank.c - 1) < 1e-9, 'pagerank: rank splits by edge weight and still sums to 1')
  fs.rmSync(root, { recursive: true, force: true })
}

// --- (23) generated text cites nothing, by its own marker only ---
{
  const os = require('os'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-written-')), put = (f, t) => fs.writeFileSync(path.join(root, f), t)
  const block = (name, end = name) => `<!-- ${name}:BEGIN (generated by list.py --emit, 2026-12-23) -->\n| B.md | [b](B.md) |\n<!-- ${end}:END -->`
  put('filed.md', '# Drift\n\nFiled by the nightly drift sweep (dawn-drift-sweep), 2026-11-25 04:15 CST.\n\nB.md')
  put('origin.md', '# Drift\n\nOrigin: nightly drift sweep `dawn-drift-sweep`, Sun 2026-11-22 04:15 CST.\nB.md')
  put('block.md', block('REG') + '\nby hand: C.md'); put('both.md', block('REG') + '\nby hand: B.md')
  put('open.md', block('REG', 'OTHER'))                                                            // never closed: nothing is dropped
  put('person.md', "# Idea\n\nFiled: 2026-11-21 23:07 CST, from Hector's direct order (see side-chat).\nB.md") // a person's note
  put('late.md', 'B.md\n'.repeat(12) + 'Filed by the nightly drift sweep (dawn-drift-sweep), 2026-11-25 04:15 CST.') // quotes a stamp, is not stamped
  put('list.md', '- B.md\n- C.md'); put('B.md', ''); put('C.md', '')                                 // a bare list is not a marker
  const files = ['filed.md', 'origin.md', 'block.md', 'both.md', 'open.md', 'person.md', 'late.md', 'list.md', 'B.md', 'C.md']
  const g = og.linkGraph(root, files, { mentions: true, written: true }), to = f => [...g.out.get(f).keys()].sort().join()
  ok(to('filed.md') === '' && to('origin.md') === '', 'generated: a file with a run stamp in its head cites nothing')
  ok(to('block.md') === 'C.md' && to('both.md') === 'B.md', 'generated: a marked block cites nothing, the text around it still does')
  ok(to('open.md') === 'B.md' && to('person.md') === 'B.md' && to('late.md') === 'B.md' && to('list.md') === 'B.md,C.md', 'generated: no full marker, no guess: the text counts as written')
  ok(g.generated.join() === 'filed.md,origin.md,block.md,both.md', 'generated: the graph names the files it read less of (' + g.generated + ')')
  const all = og.linkGraph(root, files, { mentions: true })
  ok(all.out.get('filed.md').has('B.md') && !all.generated.length, 'generated: off by default, so search reads what it read before')
  fs.rmSync(root, { recursive: true, force: true })
}

// --- (24) dogfood review 2027-01-01: words that stand apart in a rule, and lookup by node id ---
{
  const mk = (id, title, takeaway = '') => ({ id, title, tier: 'canon', aliases: { en: [og.key(title)], zh: [] }, takeaway, primary: { file: 'x.md', line: 1, tier: 'canon' }, locations: [{ file: 'x.md', line: 1, tier: 'canon' }] })
  const m = { version: 1, bridge: {}, nodes: [
    mk('cn-00000000a1', 'Contracts at boundaries', 'validate at the edge, then fail fast and say it loudly'),
    mk('cn-00000000a2', 'Loudly does it', 'a job that must never fail in silence'),
    mk('cn-00000000a3', 'Phrase', 'they fail loudly here'),
    mk('cn-00000000a4', 'Failure', 'loudly failing'),
    mk('cn-00000000a6', 'Corner', '唔好generic，badges 有 frames'),
    mk('cn-00000000a5', '精衛', 'the Jingwei bird fills the sea, a legend'),
  ] }
  const hit = q => og.search(m, null, q).results
  ok(hit('fail loudly').map(r => r.id).join() === 'cn-00000000a3,cn-00000000a2,cn-00000000a1', 'words: a phrase first, then a rule whose title holds one of the words, then body only; "failing" is not "fail"')
  ok(hit('fail loudly')[1].matched.how === 'direct+words' && hit('fail loudly')[1].signals.match === 11 && hit('fail loudly')[2].signals.match === 8, 'words: labelled +words and always below a phrase in the body')
  ok(hit('badge frame')[0].id === 'cn-00000000a6' && hit('generic corner')[0].id === 'cn-00000000a6', 'words: a plural is its singular, and Latin glued to Han is still a word')
  ok(hit('fail loudly tomorrow').length === 0, 'words: one word missing is still a miss (it reaches the miss log)')
  ok(hit('精衛 legend')[0].id === 'cn-00000000a5', 'words: Han and Latin words match apart')
  ok(hit('the edge of silence').length === 0, 'words: stop words do not fill a gap')
  const byId = hit('cn-00000000a4')
  ok(byId.length === 1 && byId[0].id === 'cn-00000000a4' && byId[0].matched.how === 'id', 'a node id finds exactly that node')
  ok(hit('cn').length === 0, 'part of an id finds nothing')
}

// --- (25) DawnFind: the page's script on a small map, its privacy rules, and the published map itself ---
{
  const vm = require('vm'), os = require('os'), cp = require('child_process'), df = require('./dawnfind.js'), rank = require('./engine/rank.js')
  ok(og.search === rank.search && og.pagerank === rank.pagerank && !/require\(/.test(fs.readFileSync(path.join(__dirname, 'engine/rank.js'), 'utf8')), 'one scorer: the canon search and DawnFind run the same function, and it needs no Node module')
  const ctx = vm.createContext({}); vm.runInContext(fs.readFileSync(path.join(__dirname, 'engine/rank.js'), 'utf8'), ctx)
  ok(typeof ctx.OpenGoogleRank.search === 'function', 'engine/rank.js runs in a page, as a global')

  const node = (site, i, title, more = {}) => { const file = `https://${site}.test/${i}`; return { id: site + i, title, tier: 'page', site, aliases: { en: [], zh: [] }, takeaway: '', desc: '', primary: { file, line: 1 }, locations: [{ file, line: 1, tier: 'page' }], a: 0, m: 0, md5: 'x', ...more } }
  const small = { version: 1, bridge: {}, sites: [], nodes: [...Array.from({ length: 30 }, (_, i) => node('big', i, 'signal report ' + i, { a: 1 })), node('tiny', 1, 'notes', { takeaway: 'one signal report here 免費學習英文' })] }
  const r = df.find(small, df.ranksOf(small), 'signal report'), s = df.spread(r.results)
  ok(r.results.findIndex(x => x.node.site === 'tiny') >= 10, 'without spreading, the small site is not in the first ten')
  ok(s.shown.slice(0, 10).map(x => x.node.site).join() === 'big,big,tiny' && s.more.big.length === 28, 'a large site takes two of the first ten, the small one is there, the rest wait behind "more"')
  ok(s.shown.length + s.more.big.length === r.results.length, 'spreading loses no result')
  ok(df.find(small, df.ranksOf(small), 'how do I find the signal report').results.length === 31, 'a question is asked again without its question words when nothing holds it')
  ok(df.find(small, df.ranksOf(small), '學習免費').results[0]?.node.site === 'tiny', 'Chinese words in another order are asked again as words')

  ok(df.missWords('Zebra joe@x.co 4111 a1b zebra 法律 x').join() === 'zebra,法律', 'miss words: no digit, no @, no repeat, no single letter')
  ok(df.missWords('a b@c d').length === 0 && df.missWords('４１１ ＠').length === 0 && df.missWords('ab cd ef gh ij kl mn').length === 6, 'miss words: full-width digits count as digits; at most six')
  ok(df.href('javascript:alert(1)') === null && df.href('https://a.test/') !== null, 'only an https address becomes a link')
  ok(JSON.stringify(df.marks('A <b>law</b> lawful', 'law')) === JSON.stringify([['A <b>', false], ['law', true], ['</b> lawful', false]]) && df.marks('x', '(((').length === 1, 'marks: whole words only, and a query is never a pattern')
  ok(Object.keys(df.T.en).join() === Object.keys(df.T.zh).join(), 'every line of the results page exists in both languages')
  ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(fs.readFileSync(path.join(__dirname, 'dawnfind.js'), 'utf8')), 'page text from the map is never written as markup')
  ok(!/location\.(href|search)/.test(html.slice(html.indexOf('/* Dawn Analytics — landing')).replace(/new URL\(a\.href, location\.href\)/, '')), 'analytics records the page address without ?q=')

  // the counter: what is stored is a word, a day and a number
  const src = fs.readFileSync(path.join(__dirname, 'functions/api/miss.js'), 'utf8')
  const ask = `const calls=[];const DB={prepare:q=>({bind:(...a)=>[q,...a]}),batch:async l=>{calls.push(...l)}};const send=(b,h={},env={DB})=>onRequestPost({env,request:new Request('https://d.test/api/miss',{method:'POST',body:b,headers:h})}).then(r=>r.status);
    const out=[await send('{"words":["Zebra","a1b","x@y","zebra","法律","two words"]}',{origin:'https://d.test'}),await send('{"words":["x1"]}'),await send('{bad'),await send('{"words":["ok"]}',{origin:'https://evil.test'}),await send('{"words":["ok"]}',{},{}),await send(JSON.stringify({words:['ok'],pad:'x'.repeat(2000)}))];console.log(JSON.stringify({out,calls}))`
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'og-miss-')), 'm.mjs'); fs.writeFileSync(f, src + ask)
  const m = JSON.parse(cp.execFileSync(process.execPath, [f], { encoding: 'utf8' })); fs.rmSync(path.dirname(f), { recursive: true })
  ok(m.out.slice(0, 5).join() === '204,204,400,403,503' && m.out[5] !== 204, 'miss counter: bad text, another origin, too much text and a missing store are each refused aloud (' + m.out + ')')
  ok(m.calls.length === 2 && m.calls.map(c => c[1]).join() === 'zebra,法律' && m.calls.every(c => /^\d{4}-\d\d-\d\d$/.test(c[2]) && c.length === 4), 'miss counter: it stores words and a day, nothing else')

  // the map in this repo is public pages only, whoever committed it
  const pub = JSON.parse(fs.readFileSync(path.join(__dirname, 'map.json'), 'utf8')), hosts = new Set(pub.sites.map(x => new URL(x.url).host))
  const files = pub.nodes.flatMap(n => [n.primary.file, ...n.locations.map(l => l.file)])
  ok(files.every(x => /^https:\/\//.test(x) && hosts.has(new URL(x).host)), 'map.json: every page is on a listed Dawn site')
  ok(!/\/Users\/|Dawn Knowledge Base|file:\/\//.test(JSON.stringify(pub)), 'map.json: no canon or vault path')
  ok(pub.nodes.length > 1000 && Math.abs(Math.max(...pub.nodes.map(n => n.a)) - 1) < 1e-6 && pub.builtAt > Date.UTC(2027, 0, 1), 'map.json: ' + pub.nodes.length + ' pages, ranked, dated')
  const top = q => df.spread(df.find(pub, df.ranksOf(pub), q).results).shown[0]?.node.site
  ok(top('usd to eur') === 'moneyrate' && top('法律') === 'openlaw', 'map.json: an English and a Chinese search find the page they should (' + top('usd to eur') + ', ' + top('法律') + ')')
  const ten = df.spread(df.find(pub, df.ranksOf(pub), 'law').results).shown.slice(0, 10).map(x => x.node.site)
  ok(ten.includes('realufo') && ten.includes('openlaw') && ten.filter(x => x === 'realufo').length <= 2, 'map.json: RealUFO and a small site share the first ten (' + ten + ')')
}

// --- (21) lifecycle dry run: promote/demote on top of the one scorer ---
{
  const os = require('os'), cp = require('child_process')
  const src = fs.readFileSync(path.join(__dirname, 'engine', 'lifecycle.js'), 'utf8')
  ok(/og\.pagerank\(/.test(src) && !/dangling|maxIter|new Float64Array/.test(src), 'lifecycle: uses the engine pagerank, holds no second scorer')
  const lc = require('./engine/lifecycle.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-lifecycle-'))
  const root = path.join(tmp, 'vault'), NOW = Date.UTC(2027, 0, 1), DAY = 86400000
  const tier = {}
  const put = (f, t, body, ageDays = 1) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true })
    fs.writeFileSync(path.join(root, f), body); tier[f] = t
    const s = (NOW - ageDays * DAY) / 1000; fs.utimesSync(path.join(root, f), s, s)
  }
  put('canon/A.md', 'canon', '[[wide]]')
  put('canon/B.md', 'canon', '[[one-folder]]')
  put('canon/C.md', 'canon', '[[A]] [[B]] [[one-folder]]', 90)          // cites, nobody cites it, old
  put('canon/D.md', 'canon', 'Hector (GOLD) ruling [[wide]]', 91)                // uncited, old, holds a ruling
  put('canon/E.md', 'canon', '[[one-folder]]', 3)                              // uncited, just changed
  put('law/F.md', 'canon', '[[wide]]', 92)
  put('notes/wide.md', 'vault', 'x')                                    // cited from canon/ and law/
  put('notes/one-folder.md', 'vault', 'x')                              // cited twice, from canon/ only
  put('notes/loner.md', 'vault', '[[loner2]]'); put('notes/loner2.md', 'vault', '[[loner]]') // cite only each other
  put('mirror/copy.md', 'mirror', '[[one-folder]]')                     // a copy is no extra endorser
  put('❤️ 反應珍藏/p1.md', 'vault', '---\nreaction: ❤️\n---\n# p1')
  put('❤️ 反應珍藏/00.md', 'vault', 'the shelf index, not a pick')
  const mapOf = () => ({ version: 1, signature: 's1', root, bridge: {}, nodes: Object.entries(tier).map(([file, t], i) => ({ id: 'n' + i, title: file, tier: t, aliases: { en: [], zh: [] }, primary: { file, line: 1, tier: t }, locations: [{ file, line: 1, tier: t }] })) })
  const r = lc.grade(mapOf(), { now: NOW }); const list = k => r[k].map(x => x.file).sort().join()
  ok(list('promote') === 'notes/wide.md', 'lifecycle: promotes the note canon cites from two folders (' + list('promote') + ')')
  ok(list('near') === 'notes/one-folder.md' && r.near[0].score >= r.bar.promote, 'lifecycle: one folder (plus a mirror copy) is not enough; a closed pair of notes scores nothing')
  ok(list('demote') === 'canon/C.md,law/F.md', 'lifecycle: demotes uncited canon that is also old (' + list('demote') + ')')
  ok(list('watch') === 'canon/E.md', 'lifecycle: uncited but just changed is watched, never demoted on links alone')
  ok(r.bar.demote < r.bar.promote && [...r.promote, ...r.demote].every(x => /bar/.test(x.why) && /needed/.test(x.why)), 'lifecycle: hysteresis, and every move says why')
  ok(r.demote.every(x => x.score === 0), 'lifecycle: a canon file gets no score from being its own seed')
  ok(list('held') === 'canon/D.md' && /GOLD/.test(r.held[0].why), 'lifecycle: a file with a GOLD ruling is held, never a demotion (' + list('held') + ')')
  const h = lc.handpickCheck(mapOf(), r)
  ok(h.picks === 1 && h.promoted === 0 && h.missed === 1 && h.reached === 0 && h.demoted === 2 && h.demotedWithGold === 0 && h.held === 1, 'lifecycle: the handpick check counts misses, demotions and held rulings ' + JSON.stringify(h))
  const bare = mapOf(); bare.nodes = bare.nodes.filter(n => /E|D/.test(n.title))
  const b = lc.grade(bare, { now: NOW })
  ok(b.promote.length + b.demote.length + b.watch.length === 0, 'lifecycle: with no citations inside canon there is no bar, so nothing moves')

  // edit dates: a shared file time is a batch write, so the date the text states stands in, if any
  const dv = path.join(tmp, 'dates'), at = (f, body, days) => { fs.mkdirSync(dv, { recursive: true }); fs.writeFileSync(path.join(dv, f), body); const s = (NOW - days * DAY) / 1000; fs.utimesSync(path.join(dv, f), s, s) }
  at('own.md', 'x 2026-01-01', 40); at('hub.md', '[[cited]] [[cited2]]', 2); at('cited.md', '[[cited2]]', 3); at('cited2.md', '[[cited]]', 4)
  at('stated.md', 'a 2026-10-01, b 2026-10-20, plan 2027-06-01', 35); at('silent.md', 'no date', 35)
  at('copied.md', 'since 2026-09-01', 10); at('copied2.md', 'x', 10)
  const names = ['own.md', 'hub.md', 'cited.md', 'cited2.md', 'stated.md', 'silent.md', 'copied.md', 'copied2.md'], ed = lc.editDates(dv, [...names, 'gone.md'])
  ok(ed['own.md'].from === 'file time' && ed['own.md'].edited === NOW - 40 * DAY, 'editDates: a file time of its own is the edit date')
  ok(ed['stated.md'].edited === Date.UTC(2026, 9, 20), 'editDates: in a batch write, the newest date the text states stands in; a later plan date does not')
  ok(ed['silent.md'].edited === null && ed['gone.md'].edited === null, 'editDates: no stated date, or no file, is unknown')
  const dm = { version: 1, signature: 'd', root: dv, bridge: {}, nodes: names.map((file, i) => ({ id: 'd' + i, title: file, tier: 'canon', aliases: { en: [], zh: [] }, primary: { file, line: 1, tier: 'canon' }, locations: [{ file, line: 1, tier: 'canon' }] })) }
  const dr = lc.grade(dm, { now: NOW }), got = k => dr[k].map(x => x.file).sort().join()
  ok(got('demote') === 'own.md,stated.md' && got('watch') === 'copied.md,copied2.md,hub.md,silent.md', 'lifecycle: no edit date, or a recent write over an old stated date, is only watched (' + got('demote') + ' / ' + got('watch') + ')')
  // mentions reach the grader: named in running text by canon in two folders is two weak citations
  put('notes/named.md', 'vault', 'x'); put('canon/A.md', 'canon', '[[wide]] see named.md'); put('law/F.md', 'canon', '[[wide]] and named.md', 92)
  const mr = lc.grade(mapOf(), { now: NOW }), nx = [...mr.promote, ...mr.near].find(x => x.file === 'notes/named.md')
  ok(nx && nx.citedBy.length === 2 && nx.score > 0 && nx.score < [...mr.promote, ...mr.near].find(x => x.file === 'notes/wide.md').score && mr.counts.mentions === 2, 'lifecycle: a plain-text mention is a citation, weaker than a link')

  // a job's own list is no endorsement: the same mention from a stamped canon file does not count
  put('canon/A.md', 'canon', 'Filed by the nightly sweep (x-sweep), 2026-12-01 04:15 CST.\n[[wide]] see named.md')
  const gr = lc.grade(mapOf(), { now: NOW }), gn = [...gr.promote, ...gr.near].find(x => x.file === 'notes/named.md')
  ok(gr.counts.generated === 1 && gn.citedBy.join() === 'law/F.md', 'lifecycle: a generated canon file endorses nothing (' + gn.citedBy + ')')
  put('canon/A.md', 'canon', '[[wide]] see named.md')

  // (24) kind: the file's own first lines, and nothing else
  const kinds = { '# X — Research Report': 'report', '# 甲 — 研究報告（v1）': 'report', '# X\n\n> 類型：研究報告': 'report', '# Night — wave state': 'state', '# 引擎 — 狀態檔 (每輪更新)': 'state',
    '# Fill\n## This job — the fill': 'brief', '# Dossier\n## Dossier to produce (standard)': 'brief', '# RESTORE RUNBOOK — from zero': 'runbook', '# MAP.md — the one-page map of Dawn': 'map', '# Gap\n**What it is:** a standing sweep of x': 'method' }
  const wrongKind = Object.entries(kinds).filter(([t, k]) => (lc.kindOf(t) || {}).kind !== k)
  ok(!wrongKind.length, 'kind: a title, a type line or a job heading names the kind ' + JSON.stringify(wrongKind))
  const noKind = ['# Reporting rules', '# Roadmap', '# Report writing law', '# States of matter', 'the report says so', '# X\n'.padEnd(40, '\n') + '> 類型：研究報告', ''].filter(t => lc.kindOf(t))
  ok(!noKind.length, 'kind: a word inside another, in running text or far down names none ' + JSON.stringify(noKind))
  // the same files as above, now saying what they are: the score is unchanged, the move is not made
  const was = [tier['canon/C.md'], fs.readFileSync(path.join(root, 'canon/C.md'), 'utf8')]
  put('notes/wide.md', 'vault', '# Wide — research report'); put('canon/C.md', 'canon', '# RUNBOOK\n' + was[1], 90)
  const kr = lc.grade(mapOf(), { now: NOW }), kw = kr.near.find(x => x.file === 'notes/wide.md'), kc = kr.held.find(x => x.file === 'canon/C.md')
  ok(!kr.promote.some(x => x.file === 'notes/wide.md') && kw.kind === 'report' && kw.score >= kr.bar.promote && /says it is a report/.test(kw.why), 'kind: a report is not promoted, however often it is cited')
  ok(kr.demote.map(x => x.file).join() === 'law/F.md' && kc.kind === 'runbook', 'kind: a runbook is held, a file that names no kind still moves')
  ok(lc.handpickCheck(mapOf(), kr).held === 1, 'kind: the handpick check still counts GOLD rulings only')
  put('canon/C.md', 'canon', '# Work queue\n' + was[1], 90); put('notes/wide.md', 'vault', '# RUNBOOK')
  const ks = lc.grade(mapOf(), { now: NOW })
  ok(ks.demote.some(x => x.file === 'canon/C.md') && ks.promote.some(x => x.file === 'notes/wide.md'), 'kind: it only stops a move against the kind, it never makes one or stops the other way')
  put('notes/wide.md', 'vault', 'x'); put('canon/C.md', 'canon', was[1], 90)

  // the CLI end to end: report + log, once per change, vault untouched
  const home = path.join(tmp, 'home'), navFile = path.join(tmp, 'nav.js'), mapFile = path.join(tmp, 'map.json')
  fs.writeFileSync(mapFile, JSON.stringify(mapOf())); fs.writeFileSync(navFile, 'module.exports = { read: () => JSON.parse(require("fs").readFileSync(' + JSON.stringify(mapFile) + ', "utf8")) }')
  const shot = () => JSON.stringify(Object.keys(tier).map(f => [f, fs.statSync(path.join(root, f)).mtimeMs, fs.readFileSync(path.join(root, f), 'utf8')]))
  const before = shot(), cli = () => JSON.parse(cp.execFileSync(process.execPath, [path.join(__dirname, 'engine', 'lifecycle.js')], { env: { ...process.env, OPENGOOGLE_HOME: home, OPENGOOGLE_NAVIGATOR: navFile }, encoding: 'utf8' }))
  const c1 = cli(), c2 = cli()
  const log = fs.readFileSync(path.join(home, 'lifecycle-log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  ok(c1.logged === true && c2.logged === false && log.length === 1 && log[0].promote.entered[0].file === 'notes/wide.md', 'lifecycle: a move is logged once, when it enters')
  ok(shot() === before, 'lifecycle: dry run leaves every vault file as it was')
  const keep = process.env.OPENGOOGLE_HOME; process.env.OPENGOOGLE_HOME = home
  ok(lc.due(mapOf()) === false && lc.due({ ...mapOf(), signature: 's2' }) === true, 'lifecycle: due only when the canon changed')
  const lf = path.join(home, 'lifecycle-latest.json'), as = v => { fs.writeFileSync(lf, JSON.stringify({ signature: 's1', version: v })); return lc.due(mapOf()) }
  ok(as(lc.VERSION + 1) === false && as(lc.VERSION - 1) === true && as(undefined) === true, 'lifecycle: older rules are due, a newer report is not')
  // (24) the bar: taken when a review is recorded, kept until the next
  fs.unlinkSync(lf)
  const nav = { read: mapOf }, later = d => NOW + d * DAY, bar = d => lc.run({ nav, now: later(d) }).report.bar
  const free = bar(0), rev = (name, rows) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(rows)); return f }
  ok(free.review === null && free.promote === free.present, 'bar: before any review it is the present median')
  const one = rev('r1.json', [{ file: 'a', move: 'promote', right: true }, { file: 'b', move: 'demote', right: false }, { file: 'c', move: 'control', right: true }])
  const rec = lc.recordReview(one, { nav, now: later(0) })
  ok(rec.tally.promote.right === 1 && rec.tally.demote.judged === 1 && rec.tally.demote.right === 0, 'review: right and wrong are counted per move')
  ok(lc.due(mapOf()) === true, 'review: a recorded review makes the last report due')
  const b0 = bar(0)
  delete tier['canon/B.md']; delete tier['canon/E.md'] // two files leave the canon
  const b1 = bar(1)
  ok(b1.present !== b0.present && b1.promote === b0.promote && b1.demote === b0.demote && b1.review === rec.at, 'bar: files leave, the median moves, the bar does not ' + JSON.stringify([b0, b1]))
  ok(lc.due(mapOf()) === false, 'review: once graded, nothing is due')
  const fails = f => { try { f(); return '' } catch (e) { return e.message } }
  ok(/already recorded/.test(fails(() => lc.recordReview(one, { nav, now: later(2) }))) && bar(2).promote === b0.promote, 'review: the same review twice is refused, the bar stays')
  ok([[], [{ file: 'a', move: 'promote' }], [{ file: 'a', move: 'control', right: true }]].every((x, i) => /not a review/.test(fails(() => lc.recordReview(rev('bad' + i, x), { nav })))), 'review: no verdict, no move judged = not a review')
  lc.recordReview(rev('r2.json', [{ file: 'a', move: 'promote', right: false }]), { nav, now: later(3) })
  const b3 = bar(3)
  ok(b3.promote === b1.present && b3.promote !== b0.promote, 'bar: the next review takes it anew')
  fs.appendFileSync(path.join(home, 'lifecycle-reviews.jsonl'), '{"at":\n')
  ok(/holds no review/.test(fails(() => bar(4))), 'bar: a broken review line stops the run, no other bar is guessed')
  if (keep === undefined) delete process.env.OPENGOOGLE_HOME; else process.env.OPENGOOGLE_HOME = keep
  fs.rmSync(tmp, { recursive: true, force: true })
}

if (known) console.error(known + ' known bug(s) reported above (not counted as failures)')
console.log(passed + ' passed, ' + failed + ' failed')
process.exit(failed ? 1 : 0)
