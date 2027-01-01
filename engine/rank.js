// OpenGoogle ranking: the scorer, with no file access, so Node and a browser run the same bytes.
// engine/opengoogle.js adds the vault's files to it (link graph, provenance) for the canon search;
// DawnFind (dawnfind.js) gives it the map of public pages. There is no second scorer.
// In a browser it is the global OpenGoogleRank. No dependencies, no build.
(function (root, make) {
  const api = make()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.OpenGoogleRank = api
})(typeof self === 'undefined' ? globalThis : self, function () {
'use strict'

// ---- text normalisation (same contract as the navigator's key(): lower, NFKC, Han unspaced) ----
const HAN = /\p{Script=Han}/u
const hasHan = s => HAN.test(s)
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu
function key(s) {
  const n = String(s || '').normalize('NFKC').replace(EMOJI, ' ').replace(/[*_`#>\[\]"“”'‘’]/g, ' ')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
  return hasHan(n) ? n.replace(/ (?=\p{Script=Han})|(?<=\p{Script=Han}) /gu, '') : n
}
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'in', 'on', 'for', 'is', 'his', 'our', 'with', 'as', 'by', 'this', 'that'])

// ---- the navigator map contract ----
// Fails loudly when the map is not the shape this engine reads, so a navigator format change
// breaks the tests instead of silently returning nothing.
function checkMap(map) {
  const p = []
  if (!map || typeof map !== 'object') return ['map is not an object']
  if (map.version !== 1) p.push('map.version must be 1, got ' + map.version)
  if (!Array.isArray(map.nodes)) p.push('map.nodes must be an array')
  if (!map.bridge || typeof map.bridge !== 'object') p.push('map.bridge must be an object')
  for (const n of (map.nodes || []).slice(0, 50)) {
    if (!n.id || !n.title || !n.tier || !n.aliases || !Array.isArray(n.aliases.en) || !Array.isArray(n.aliases.zh) ||
        !n.primary || !n.primary.file || !(n.primary.line >= 1) || !Array.isArray(n.locations)) { p.push('node shape wrong: ' + JSON.stringify(n).slice(0, 120)); break }
  }
  return p
}

// Edge classes: a link, and a file name written in running text (linkGraph explains the second).
const EDGE = { link: 1, mention: 0.3 }

// ---- PageRank with TrustRank seeds ----
// Power iteration. Teleport goes to the seed set (uniform over all files when there are no seeds);
// dangling mass goes the same way. A file splits its rank over its edges by weight (Reasonable
// Surfer); a plain Set of targets weighs 1 each. Returns rank per file (sums to 1) and authority (rank / max, 0..1).
function pagerank(graph, { seeds = [], d = 0.85, tol = 1e-10, maxIter = 200 } = {}) {
  const files = graph.files, N = files.length
  if (!N) return { rank: {}, authority: {}, iterations: 0 }
  const idx = new Map(files.map((f, i) => [f, i]))
  const seedIdx = seeds.map(s => idx.get(s)).filter(i => i !== undefined)
  const tele = new Float64Array(N)
  if (seedIdx.length) for (const i of seedIdx) tele[i] = 1 / seedIdx.length
  else tele.fill(1 / N)
  const outs = files.map(f => {
    const o = graph.out.get(f) || [], es = (o instanceof Map ? [...o] : [...o].map(t => [t, 1])).map(([t, w]) => [idx.get(t), w]).filter(e => e[0] !== undefined && e[1] > 0)
    const sum = es.reduce((a, e) => a + e[1], 0)
    return es.map(([j, w]) => [j, w / sum])
  })
  let r = Float64Array.from(tele), it = 0
  for (; it < maxIter; it++) {
    const nx = new Float64Array(N)
    let dangling = 0
    for (let i = 0; i < N; i++) {
      const o = outs[i]
      if (!o.length) { dangling += r[i]; continue }
      for (const [j, w] of o) nx[j] += r[i] * w
    }
    let diff = 0
    for (let i = 0; i < N; i++) {
      nx[i] = d * (nx[i] + dangling * tele[i]) + (1 - d) * tele[i]
      diff += Math.abs(nx[i] - r[i])
    }
    r = nx
    if (diff < tol) { it++; break }
  }
  let max = 0
  for (let i = 0; i < N; i++) if (r[i] > max) max = r[i]
  const rank = {}, authority = {}
  for (let i = 0; i < N; i++) { rank[files[i]] = r[i]; authority[files[i]] = max ? r[i] / max : 0 }
  return { rank, authority, iterations: it }
}

// ---- query forms ----
// The query itself plus every other-language term the navigator's bridge gives for it.
// Hash lookups over Latin word n-grams (1–5) and Han substrings (2–12), as the navigator does.
function bridgeTables(map) {
  const en2zh = new Map(), zh2en = new Map()
  for (const [en, zhs] of Object.entries(map.bridge || {})) for (const zh of zhs) {
    if (!en2zh.has(en)) en2zh.set(en, new Set()); en2zh.get(en).add(zh)
    if (!zh2en.has(zh)) zh2en.set(zh, new Set()); zh2en.get(zh).add(en)
  }
  return { en2zh, zh2en }
}
function formsOf(q, tables) {
  const qk = key(q)
  const forms = new Map()
  if (!qk) return forms
  forms.set(qk, { form: qk, how: 'direct', via: null })
  const add = (to, via) => { if (!forms.has(to)) forms.set(to, { form: to, how: 'bridged', via }) }
  for (const seg of qk.split(/[^a-z0-9' -]+|\s{2,}/)) {
    const w = seg.trim().split(' ').filter(Boolean)
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j <= Math.min(w.length, i + 5); j++) {
      const g = w.slice(i, j).join(' '), hit = tables.en2zh.get(g)
      if (hit) for (const z of hit) add(z, g)
    }
  }
  for (const run of qk.match(/[\p{Script=Han}0-9]+/gu) || []) {
    if (!hasHan(run)) continue
    for (let i = 0; i < run.length; i++) for (let j = i + 2; j <= Math.min(run.length, i + 12); j++) {
      const g = run.slice(i, j), hit = tables.zh2en.get(g)
      if (hit) for (const e of hit) add(e, g)
    }
  }
  return forms
}

// How well one query form names one alias, 0..100.
function matchScore(f, a) {
  if (a === f) return 100
  if (hasHan(f) ? a.includes(f) : (' ' + a + ' ').includes(' ' + f + ' ')) return 70 - Math.min(30, Math.floor((a.length - f.length) / 4))
  if (f.length >= 4 && a.length >= 2 && (hasHan(a) ? f.includes(a) : (' ' + f + ' ').includes(' ' + a + ' '))) return 45
  if (!hasHan(f)) {
    const fw = f.split(' ').filter(w => w.length > 2 && !STOP.has(w))
    if (fw.length >= 2 && fw.every(w => (' ' + a + ' ').includes(' ' + w + ' '))) return 40
  }
  return 0
}

// Text for the last-resort word match: key() glues Latin to Han ("唔好generic"), so they are parted again,
// and a plural is read as its singular (Harman's S-stemmer, the plain -s case).
const SEAM = /(?<=\p{Script=Han})(?=[^\p{Script=Han}\s])|(?<=[^\p{Script=Han}\s])(?=\p{Script=Han})/gu
const wordText = k => ' ' + k.replace(SEAM, ' ').replace(/(?<![\p{L}\p{N}])([a-z]{2,}[^suiy\P{L}])s(?![\p{L}\p{N}])/gu, '$1') + ' '
// The query is split on spaces first: 經 律 is two words, though key() would glue them.
// One word alone is no evidence here: the form match already covers it.
function wordsOf(q) {
  const out = new Set(String(q || '').split(/\s+/).flatMap(p => wordText(key(p)).split(' ')).filter(w => w && !STOP.has(w)))
  return out.size > 1 ? [...out] : []
}
const holds = (text, w) => text.includes(hasHan(w) ? w : ' ' + w + ' ')
// Every word of the query stands somewhere in the rule (title, aliases, body), apart and in any order:
// 8, up to 14 by the share of words its names hold. Always below a phrase in the body (15).
function wordScore(words, names, body) {
  if (!words.length || !words.every(w => holds(names, w) || holds(body, w))) return 0
  return 8 + 6 * words.filter(w => holds(names, w)).length / words.length
}

const TIER_BOOST = { canon: 8, mirror: 4, vault: 0 }
const W = { authority: 12, locations: 1, locationsCap: 4, freshness: 4, halfLifeDays: 30 }
const DAY = 86400000

// Freshness, a signal of its own (founding brief: PageRank + TrustRank + edge policy + freshness):
// W.freshness × 0.5^(age / half-life), age = now − mtime of the node's primary file. A file
// edited today adds the full weight, one untouched for a month half of it. Small on purpose:
// it orders near-ties, it never outvotes a match. Unknown mtime → 0, said in the signal.
function freshnessOf(mtimeMs, now) {
  if (!(mtimeMs > 0)) return 0
  const age = Math.max(0, now - mtimeMs) / DAY
  return W.freshness * Math.pow(0.5, age / W.halfLifeDays)
}

// Per-map query tables, built once per map object and reused by every query on it
// (19k nodes on the real canon: rebuilding them per query cost ~200 ms).
const prepared = new WeakMap()
function prepare(map) {
  let p = prepared.get(map)
  if (!p) {
    const names = (map.nodes || []).map(n => [key(n.title), ...n.aliases.en, ...n.aliases.zh]), bodies = (map.nodes || []).map(n => key(n.takeaway))
    p = { tables: bridgeTables(map), names, bodies, nameWords: names.map(a => wordText(a.join(' | '))), bodyWords: bodies.map(wordText) }
    prepared.set(map, p)
  }
  return p
}

// Rank every node for q (a node id finds that node). Score = match × form weight + tier + authority + mirrors + freshness.
// A bridged form's weight falls with how many nodes it names (its df): a bridge term that
// tags hundreds of nodes ("gate" → one Cantonese phrase) carries almost no signal; a
// specific one (注意力閘 ↔ attention gate) carries nearly as much as the query itself.
function search(map, ranks, q, { limit = 10, now = Date.now() } = {}) {
  const { tables, names, bodies, nameWords, bodyWords } = prepare(map)
  const forms = [...formsOf(q, tables).values()]
  if (!forms.length) return { query: q, forms: [], results: [] }
  const nodes = map.nodes || []
  for (const f of forms) {
    if (f.how === 'direct') { f.weight = 1; continue }
    let df = 0
    for (const ns of names) if (ns.some(a => matchScore(f.form, a) > 0)) df++
    f.df = df
    f.weight = Math.min(0.95, 1 / (1 + Math.log10(1 + df)))
  }
  const auth = (ranks && ranks.authority) || {}
  const mtime = (ranks && ranks.mtime) || {}
  const words = wordsOf(q), id = String(q).trim()
  const scored = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    let best = 0, bestForm = null
    for (const f of forms) for (const a of names[i]) {
      const s = matchScore(f.form, a) * f.weight
      if (s > best) { best = s; bestForm = f }
    }
    if (n.id === id) { best = 100; bestForm = { ...forms[0], how: 'id' } } // agents quote a result by its id
    if (!best && bodies[i]) {
      const tk = bodies[i]
      for (const f of forms) if (f.form.length >= 2 && tk.includes(f.form) && 15 * f.weight > best) { best = 15 * f.weight; bestForm = { ...f, how: f.how + '+takeaway' } }
    }
    if (!best && (best = wordScore(words, nameWords[i], bodyWords[i]))) bestForm = { ...forms[0], how: 'direct+words' }
    if (!best) continue
    const a = auth[n.primary.file] || 0
    const signals = {
      match: +best.toFixed(3),
      tier: TIER_BOOST[n.tier] || 0,
      authority: +(W.authority * a).toFixed(3),
      locations: Math.min(W.locationsCap, (n.locations.length - 1) * W.locations),
      freshness: +freshnessOf(mtime[n.primary.file], now).toFixed(3),
    }
    scored.push({ score: +(signals.match + signals.tier + signals.authority + signals.locations + signals.freshness).toFixed(3), signals, form: bestForm, node: n })
  }
  scored.sort((x, y) => y.score - x.score || (x.node.id < y.node.id ? -1 : 1))
  return {
    query: q,
    forms: forms.map(f => ({ form: f.form, how: f.how, via: f.via, weight: +f.weight.toFixed(3), df: f.df })),
    results: scored.slice(0, limit).map((s, i) => ({
      rank: i + 1, score: s.score, signals: s.signals, id: s.node.id, title: s.node.title, tier: s.node.tier,
      matched: { form: s.form.form, how: s.form.how, via: s.form.via },
      aliases: s.node.aliases,
      provenance: s.node.locations.map(l => ({ file: l.file, line: l.line, tier: l.tier })),
    })),
  }
}

return { W, EDGE, key, checkMap, pagerank, formsOf, bridgeTables, prepare, freshnessOf, matchScore, search }
})
