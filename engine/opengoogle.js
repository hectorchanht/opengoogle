'use strict'
// OpenGoogle engine — Turn 1 v1: ranked retrieval over the Dawn vault/canon, provenance on every result.
//
// Division of labour (one owner per fact):
//  - The Canon Navigator (agent-board navigator.js) owns the concept map: nodes, EN/ZH aliases,
//    locations, and the EN↔ZH bridge (mined pairs + its curated canon-glossary.json).
//    This engine reads that map; it never re-extracts aliases or keeps a second glossary.
//  - This engine owns ranking: the vault link graph, PageRank with TrustRank seeds
//    (the canon tier is the trusted seed set), bridge-term specificity, freshness, and provenance.
//    It is the ONE scorer: the navigator's query() and the board's /api/canon/search both call search().
//
// Pure functions apart from fs reads in linkGraph/provenance. No dependencies, no build.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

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

// ---- link graph over vault files ----
// Edges: [[Wiki Link]] / [[Wiki Link|label]] / [[Wiki Link#heading]] resolved by file name,
// and [text](relative/path.md) resolved against the linking file's folder. Self-links dropped.
// mentions: a file name written in running text ("see PIN.md") is a weaker edge. Each pair counts
// once, at its best class. A name held by several files (AGENTS.md, sources.md) means the one in the
// same folder or none; `copies` (mirror files) are never what a name means.
// out: file → Map(target → weight).
const EDGE = { link: 1, mention: 0.3 }
const NAME_MAX = 120
const nfc = s => s.normalize('NFC')

// Files named in text by their full name, extension included: the longest known name that ends at
// each ".md" and does not start inside a word, so "Ship Pipeline.md" is not also "Pipeline.md".
function mentionsIn(text, resolve) {
  const t = nfc(text), hits = new Set()
  for (const m of t.matchAll(/\.md(?![\p{L}\p{N}_-])/gu)) {
    const end = m.index + 3
    for (let i = Math.max(0, end - NAME_MAX); i < m.index; i++) {
      if (i > 0 && /[\p{L}\p{N}_-]/u.test(t[i]) && /[\p{L}\p{N}_-]/u.test(t[i - 1])) continue
      const to = resolve(t.slice(i, end))
      if (to !== undefined) { if (to) hits.add(to); break }
    }
  }
  return hits
}

function linkGraph(root, files, { mentions = false, copies = new Set() } = {}) {
  const set = new Set(files)
  const byFile = new Map()
  if (mentions) for (const f of files) if (!copies.has(f)) { const b = nfc(path.basename(f)); byFile.set(b, [...byFile.get(b) || [], f]) }
  // → the file a name means when written in `from`; null = a known name that means no single file.
  const named = from => name => {
    const c = byFile.get(name)
    return c && (c.find(x => path.posix.dirname(x) === path.posix.dirname(from)) || (c.length === 1 ? c[0] : null))
  }
  const byName = new Map()
  for (const f of files) { const b = key(path.basename(f, '.md')); if (!byName.has(b)) byName.set(b, f) }
  const out = new Map(files.map(f => [f, new Map()]))
  for (const f of files) {
    let t
    try { t = fs.readFileSync(path.join(root, f), 'utf8') } catch { continue }
    for (const m of t.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      const to = byName.get(key(m[1].replace(/\.md$/, '')))
      if (to && to !== f) out.get(f).set(to, EDGE.link)
    }
    for (const m of t.matchAll(/\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/i.test(m[1])) continue
      let rel
      try { rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), decodeURIComponent(m[1]))) } catch { continue }
      if (set.has(rel) && rel !== f) out.get(f).set(rel, EDGE.link)
    }
    if (!mentions) continue
    // Links and web addresses are read above or point elsewhere: they are not mentions.
    const plain = t.replace(/\[\[[^\]]*\]\]|\]\([^)]*\)|[a-z][a-z0-9+.-]*:\/\/[^\s)>\]]+/gi, ' ')
    for (const to of mentionsIn(plain, named(f))) if (to !== f && !out.get(f).has(to)) out.get(f).set(to, EDGE.mention)
  }
  return { files, out }
}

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
    p = { tables: bridgeTables(map), names: (map.nodes || []).map(n => [key(n.title), ...n.aliases.en, ...n.aliases.zh]) }
    prepared.set(map, p)
  }
  return p
}

// Rank every node for q. Score = match × form weight + tier + authority + mirrors + freshness.
// A bridged form's weight falls with how many nodes it names (its df): a bridge term that
// tags hundreds of nodes ("gate" → one Cantonese phrase) carries almost no signal; a
// specific one (注意力閘 ↔ attention gate) carries nearly as much as the query itself.
function search(map, ranks, q, { limit = 10, now = Date.now() } = {}) {
  const { tables, names } = prepare(map)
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
  const scored = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    let best = 0, bestForm = null
    for (const f of forms) for (const a of names[i]) {
      const s = matchScore(f.form, a) * f.weight
      if (s > best) { best = s; bestForm = f }
    }
    if (!best && n.takeaway) {
      const tk = key(n.takeaway)
      for (const f of forms) if (f.form.length >= 2 && tk.includes(f.form) && 15 * f.weight > best) { best = 15 * f.weight; bestForm = { ...f, how: f.how + '+takeaway' } }
    }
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

// ---- provenance: tie every result location to the exact bytes it came from ----
// Adds md5 of the file and the source line's text, read now. A missing file or a line that no
// longer holds the node's title is reported as stale — never dropped quietly.
const md5Cache = new Map()
function fileFacts(root, rel) {
  if (md5Cache.has(root + '\0' + rel)) return md5Cache.get(root + '\0' + rel)
  let facts
  try {
    const buf = fs.readFileSync(path.join(root, rel))
    facts = { md5: crypto.createHash('md5').update(buf).digest('hex'), lines: buf.toString('utf8').split('\n') }
  } catch { facts = null }
  md5Cache.set(root + '\0' + rel, facts)
  return facts
}
function withProvenance(result, root) {
  for (const r of result.results) {
    const tk = key(r.title)
    for (const p of r.provenance) {
      const f = fileFacts(root, p.file)
      if (!f) { p.md5 = null; p.text = null; p.stale = 'file missing'; continue }
      p.md5 = f.md5
      p.text = (f.lines[p.line - 1] || '').trim().slice(0, 240)
      // A file node sits at line 1 and is named by its file name, not its first line.
      const ok = key(p.text).includes(tk) || (p.line === 1 && key(path.basename(p.file, '.md')).includes(tk))
      p.stale = ok ? false : 'line no longer names this node'
    }
  }
  return result
}
function clearCache() { md5Cache.clear() }

// ---- index: the graph + ranks for one navigator map ----
// Links only. With mention edges (2026-12-31) known-item search on the real canon got no better and the
// top result of about 3 in 10 real queries changed, so only the lifecycle grader reads mentions.
// Seeds = files holding canon-tier nodes (dawn-anatomy registers + canon MEMORY.md).
const RANKS_VERSION = 2 // 2 = carries mtime (freshness); a cache of another version is rebuilt
function buildRanks(map, root) {
  const files = [...new Set(map.nodes.flatMap(n => n.locations.map(l => l.file)))].sort()
  const seeds = [...new Set(map.nodes.filter(n => n.tier === 'canon').flatMap(n => n.locations.filter(l => l.tier === 'canon').map(l => l.file)))].sort()
  const graph = linkGraph(root, files)
  const pr = pagerank(graph, { seeds })
  let edges = 0
  for (const s of graph.out.values()) edges += s.size
  // mtime per file for the freshness signal. The navigator signature covers every source mtime,
  // so ranks cached per signature never carry a stale mtime.
  const mtime = {}
  for (const f of files) { try { mtime[f] = Math.round(fs.statSync(path.join(root, f)).mtimeMs) } catch {} }
  return { version: RANKS_VERSION, signature: map.signature, files: files.length, seeds: seeds.length, edges, iterations: pr.iterations, authority: pr.authority, mtime }
}

module.exports = { W, EDGE, RANKS_VERSION, key, checkMap, linkGraph, pagerank, formsOf, bridgeTables, prepare, freshnessOf, matchScore, search, withProvenance, buildRanks, clearCache }
