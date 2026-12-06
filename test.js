// OpenGoogle seam tests — `node test.js`. CI runs this on every push; it fails if any seam breaks.
// Seams: (1) the Canon Navigator map contract, (2) the vault link graph, (3) PageRank/TrustRank,
// (4) bridged query forms and their specificity weight, (5) the acceptance test
// (注意力閘 ≡ "attention gate" → same node), (6) provenance on every result, (7) the public page STATUS.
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
ok(/Turn 1 v0/.test(i18n.statusBody.en) && /第一轉 v0/.test(i18n.statusBody.zh), 'STATUS names Turn 1 v0 in both languages')
ok(/not public|not yet public/i.test(i18n.statusBody.en), 'STATUS says the engine is not public yet (dogfood gate)')
ok(/<link rel="canonical"/.test(html) && /og:image/.test(html), 'page keeps its canonical link and media card')
ok(!fs.readdirSync(path.join(__dirname, 'test')).some(f => /canon-nav\.json$|ranks\.json$/.test(f)), 'no real canon index is committed to this public repo')

console.log(passed + ' passed, ' + failed + ' failed')
process.exit(failed ? 1 : 0)
