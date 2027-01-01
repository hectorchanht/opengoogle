#!/usr/bin/env node
'use strict'
// DawnFind map builder: products.json → robots.txt and sitemaps → pages → the map the page searches.
//   node find/build.js [--out map.json] [--products <url or file>]
// The map has the shape engine/opengoogle.js reads (checkMap) and its ranks come from the same pagerank().
// A scheduled job runs this (.github/workflows/dawnfind-map.yml). It writes nothing when a check fails,
// so the last good map stays published.
// Everything read here is public. Hosts are an allowlist: a product's own host, the host it redirects to,
// and the host its home page names as canonical. robots.txt and noindex are obeyed on our own sites too.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const cheerio = require('cheerio')
const robotsParser = require('robots-parser')
const og = require('../engine/opengoogle.js')

const AGENT = 'DawnFind'
const UA = AGENT + '/1.0 (+https://opengoogle.dawnstudio.app/)'
const PRODUCTS = 'https://dawnstudio.app/products.json'
const MAX_LOSS = 0.2        // a run that loses more than a fifth of the pages fails
const MAX_SITEMAPS = 50     // per site, index files included
const BODY_CHARS = 500      // page text kept per page, after the description
const SHARED = 0.5          // a target linked from more than half of a site's pages, or of the sites, is a template link
const SHARED_MIN = 4        // below this many pages "more than half" says nothing
const PRIVATE = /\/Users\/|Dawn Knowledge Base|file:\/\//i

const md5 = s => crypto.createHash('md5').update(s).digest('hex')
const clean = s => String(s || '').replace(/\s+/g, ' ').trim()
const cut = (s, n) => { s = clean(s); return s.length <= n ? s : s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '').replace(/\s+\S{0,20}$/, '') }

/** One spelling per address: https, no fragment, no trailing slash except on the root. null = not a web address. */
function norm(href, base) {
  let u
  try { u = new URL(href, base) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  u.protocol = 'https:'; u.hash = ''; u.username = ''; u.password = ''
  if (u.pathname !== '/') u.pathname = u.pathname.replace(/\/+$/, '') || '/'
  return u.href
}
const hostOf = u => new URL(u).host

/** Sitemap text → { kind, entries: [{ url, lastmod }] }. kind null = not a sitemap: a 200 page of HTML is not one. */
function parseSitemap(text) {
  const $ = cheerio.load(String(text || ''), { xml: true })
  const root = $.root().children().get(0)
  const kind = root && (root.name === 'urlset' || root.name === 'sitemapindex') ? root.name : null
  if (!kind) return { kind: null, entries: [] }
  const entries = $(root).children(kind === 'urlset' ? 'url' : 'sitemap').toArray()
    .map(e => ({ url: clean($(e).children('loc').first().text()), lastmod: Date.parse(clean($(e).children('lastmod').first().text())) || 0 })).filter(e => e.url)
  return { kind, entries }
}

/** A page's own facts. Links and text leave out the header, footer and menus every page shares. */
function parsePage(html, url) {
  const $ = cheerio.load(html)
  const meta = n => clean($(`meta[name="${n}" i]`).first().attr('content'))
  const canonical = norm($('link[rel~="canonical" i]').first().attr('href') || '', url)
  const noindex = /\b(noindex|none)\b/i.test(meta('robots') + ' ' + meta(AGENT))
  const title = clean($('head > title').first().text()) || clean($('title').first().text())
  const desc = meta('description') || clean($('meta[property="og:description"]').first().attr('content'))
  const lang = clean($('html').attr('lang')).toLowerCase()
  const h1 = clean($('h1').first().text())
  $('script,style,noscript,template,svg,iframe,header,footer,nav,[role="navigation"],[data-dawn-chrome],[hidden],[aria-hidden="true"]').remove()
  const links = [...new Set($('a[href]').toArray().filter(a => !/\bnofollow\b/i.test($(a).attr('rel') || '')).map(a => norm($(a).attr('href'), url)).filter(Boolean))]
  $('h1,h2,h3,h4,p,li,td,th,div,section,article,br,button,dt,dd').after(' ')
  return { canonical, noindex, title, desc, lang, h1, links, text: clean($('body').text()) }
}

/** Times a job wrote are not edit dates: one lastmod on most of a site's pages, or the time of the read itself. */
function realDates(entries, now) {
  const n = new Map()
  for (const e of entries) n.set(e.lastmod, (n.get(e.lastmod) || 0) + 1)
  return new Map(entries.map(e => [e.url, e.lastmod && e.lastmod < now - 3600000 && !(entries.length >= SHARED_MIN && n.get(e.lastmod) > entries.length * SHARED) ? e.lastmod : 0]))
}

async function pool(items, size, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) } }))
  return out
}

/** → { status, url, type, robots, body }; status 0 = no answer. 429, 5xx and silence are asked again. */
async function fetchPage(url, { tries = 3, wait = 1500 } = {}) {
  let last = { status: 0, url, type: '', robots: '', body: '' }
  for (let t = 0; t < tries; t++) {
    if (t) await new Promise(r => setTimeout(r, wait * 2 ** (t - 1)))
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xml;q=0.9,*/*;q=0.5' }, signal: AbortSignal.timeout(25000) })
      last = { status: r.status, url: r.url || url, type: r.headers.get('content-type') || '', robots: r.headers.get('x-robots-tag') || '', body: await r.text() }
      if (r.status !== 429 && r.status < 500) return last
    } catch { /* asked again */ }
  }
  return last
}

/** Read every site. get(url) is fetchPage, or a stub in the tests. → { pages, sites, hosts } */
async function crawl(products, { get = fetchPage, now = Date.now(), size = 16, log = () => {} } = {}) {
  const owner = new Map()   // allowlist: host → product slug
  const list = products.filter(p => p.url && p.status !== 'gelled')
  for (const p of list) owner.set(hostOf(p.url), p.slug)
  const robots = new Map()
  const allowed = async url => {
    const o = new URL(url).origin
    if (!robots.has(o)) robots.set(o, get(o + '/robots.txt').then(r => {
      // No file = all allowed. No answer or a server error = nothing allowed (RFC 9309).
      if (r.status === 0 || r.status === 429 || r.status >= 500) return { ok: () => false, maps: [] }
      const p = robotsParser(o + '/robots.txt', r.status === 200 && !/html/i.test(r.type) ? r.body : '')
      return { ok: u => p.isAllowed(u, AGENT) !== false, maps: p.getSitemaps() }
    }))
    return robots.get(o)
  }

  // 1. home pages first: they name the hosts
  const homes = await pool(list, size, async p => {
    const r = await get(p.url)
    const ok = r.status === 200 && /html/i.test(r.type)
    const page = ok ? parsePage(r.body, r.url) : null
    return { p, r, page, ok }
  })
  for (const { p, r, page, ok } of homes) if (ok) for (const u of [r.url, page.canonical]) if (u && !owner.has(hostOf(u))) owner.set(hostOf(u), p.slug)

  // 2. sitemaps → the addresses to read
  const wanted = new Map()  // address → { site, lastmod, home }
  const sites = await pool(homes, size, async ({ p, r, page, ok }) => {
    const site = { slug: p.slug, name: p.name, url: p.url, sitemap: false, pages: 0 }
    if (!ok) { site.error = 'home page answered ' + (r.status || 'nothing'); return site }
    const home = norm(page.canonical && owner.get(hostOf(page.canonical)) === p.slug && new URL(page.canonical).pathname === new URL(r.url).pathname ? page.canonical : r.url)
    site.url = home
    const origins = [...new Set([new URL(r.url).origin, new URL(home).origin])]
    const queue = (await Promise.all(origins.map(async o => [...(await allowed(o + '/')).maps, o + '/sitemap.xml']))).flat()
    const seen = new Set(), entries = []
    while (queue.length && seen.size < MAX_SITEMAPS) {
      const u = norm(queue.shift())
      if (!u || seen.has(u) || owner.get(hostOf(u)) !== p.slug) continue
      seen.add(u)
      const s = await get(u), m = s.status === 200 && owner.has(hostOf(s.url)) ? parseSitemap(s.body) : { kind: null }
      if (!m.kind) continue
      site.sitemap = true
      if (m.kind === 'sitemapindex') queue.push(...m.entries.map(e => e.url))
      else entries.push(...m.entries)
    }
    const dates = realDates(entries, now)
    wanted.set(home, { site: p.slug, lastmod: 0, home: true })
    for (const e of entries) {
      const u = norm(e.url)
      if (!u || owner.get(hostOf(u)) !== p.slug) { site.outside = (site.outside || 0) + 1; continue }
      const w = wanted.get(u)
      if (w) w.lastmod = w.lastmod || dates.get(e.url)
      else wanted.set(u, { site: p.slug, lastmod: dates.get(e.url), home: false })
    }
    return site
  })
  log(`${list.length} sites, ${wanted.size} addresses`)

  // 3. the pages
  const skipped = {}, skip = why => { skipped[why] = (skipped[why] || 0) + 1; return null }
  // Take one address per site in turn, so the parallel reads are spread over the hosts.
  const turn = {}, order = [...wanted].map(e => [turn[e[1].site] = (turn[e[1].site] || 0) + 1, e]).sort((a, b) => a[0] - b[0]).map(x => x[1])
  const got = await pool(order, size, async ([url, w]) => {
    if (!(await allowed(url)).ok(url)) return skip('robots.txt')
    const r = await get(url)
    if (r.status !== 200) return skip('status ' + r.status)
    if (!/html/i.test(r.type)) return skip('not html')
    const at = norm(r.url)
    if (owner.get(hostOf(at)) !== w.site) return skip('redirects off the site')
    if (at !== url && !(await allowed(at)).ok(at)) return skip('robots.txt')
    const page = parsePage(r.body, at)
    if (page.noindex || /\b(noindex|none)\b/i.test(r.robots)) return skip('noindex')
    if (!page.title) return skip('no title')
    const c = page.canonical
    return { ...page, ...w, asked: url, at, url: c && owner.get(hostOf(c)) === w.site ? c : at, md5: md5(r.body) }
  })
  // One entry per canonical address; the page that sits at that address wins.
  const pages = new Map()
  for (const p of got) if (p) {
    const q = pages.get(p.url)
    if (!q) pages.set(p.url, { ...p, names: new Set([p.asked, p.at, p.url]) })
    else {
      const names = new Set([...q.names, p.asked, p.at]), home = q.home || p.home
      pages.set(p.url, { ...(q.at !== q.url && p.at === p.url ? p : q), home, names }); skip('same canonical address')
    }
  }
  const count = {}
  for (const p of pages.values()) count[p.site] = (count[p.site] || 0) + 1
  for (const s of sites) s.pages = count[s.slug] || 0
  return { pages: [...pages.values()].sort((a, b) => (a.url < b.url ? -1 : 1)), sites, hosts: [...owner.keys()].sort(), skipped }
}

/** Links between pages as the engine's graph. Template links do not vote, whether or not they sit in a <footer>. */
function webGraph(pages) {
  const at = new Map()
  for (const p of pages) for (const n of p.names || [p.url]) at.set(n, p.url)
  const siteOf = new Map(pages.map(p => [p.url, p.site])), size = {}, byPage = new Map(), bySite = new Map()
  const raw = new Map(pages.map(p => [p.url, [...new Set(p.links.map(l => at.get(l)).filter(t => t && t !== p.url))]]))
  for (const p of pages) {
    size[p.site] = (size[p.site] || 0) + 1
    for (const t of raw.get(p.url)) {
      const k = p.site + ' ' + t
      byPage.set(k, (byPage.get(k) || 0) + 1)
      if (siteOf.get(t) !== p.site) { if (!bySite.has(t)) bySite.set(t, new Set()); bySite.get(t).add(p.site) }
    }
  }
  const nSites = Object.keys(size).length
  const template = (site, t) => (size[site] >= SHARED_MIN && byPage.get(site + ' ' + t) > size[site] * SHARED) ||
    (nSites >= SHARED_MIN && siteOf.get(t) !== site && bySite.get(t).size > nSites * SHARED)
  const out = new Map(pages.map(p => [p.url, new Map(raw.get(p.url).filter(t => !template(p.site, t)).map(t => [t, og.EDGE.link]))]))
  return { files: pages.map(p => p.url), out }
}

/** Pages → the published map: nodes in the engine's shape, each with its authority (a) and edit date (m). */
function toMap({ pages, sites }, products, now = Date.now(), last = null) {
  const bySlug = new Map(products.map(p => [p.slug, p]))
  const pr = og.pagerank(webGraph(pages), { seeds: pages.filter(p => p.home).map(p => p.url) })
  const nodes = pages.map(p => {
    const prod = p.home ? bySlug.get(p.site) : null
    // Names: the title, its first part (the rest is usually the site's name), the heading; for a home page the product's own words.
    const names = [p.title.split(/\s+[|·–—-]\s+/)[0], p.h1.length <= 120 ? p.h1 : '', ...(prod ? [prod.name, ...String(prod.keys || '').split(/\s+/)] : [])]
    const aliases = { en: [], zh: [] }, self = og.key(p.title)
    for (const k of new Set(names.map(og.key))) if (k.length > 1 && k !== self) aliases[/\p{Script=Han}/u.test(k) ? 'zh' : 'en'].push(k)
    const desc = cut(p.desc || p.text, 300), zh = prod && prod.descZh ? cut(prod.descZh, 200) : ''
    const tier = p.home ? 'home' : 'page'
    return { id: 'df-' + md5(p.url).slice(0, 10), title: cut(p.title, 200), tier, site: p.site, lang: p.lang, desc, ...(zh && zh !== desc ? { zh } : {}),
      aliases, takeaway: clean([desc, zh, cut(p.text, BODY_CHARS)].join(' ')), primary: { file: p.url, line: 1 }, locations: [{ file: p.url, line: 1, tier }],
      md5: p.md5, a: +pr.authority[p.url].toFixed(5), m: p.lastmod || 0 }
  })
  // A site that gave no page at all (down, or refusing this reader) keeps what the last map had, with the date of that read.
  const list = sites.map(s => {
    const old = !s.pages && last && last.sites.find(o => o.slug === s.slug && o.pages)
    if (!old) return { slug: s.slug, name: s.name, url: s.url, pages: s.pages, sitemap: s.sitemap }
    nodes.push(...last.nodes.filter(n => n.site === s.slug))
    return { ...old, read: old.read || last.builtAt }
  })
  nodes.sort((a, b) => (a.primary.file < b.primary.file ? -1 : 1))
  return { version: 1, builtAt: now, signature: md5(JSON.stringify(nodes)), sites: list, bridge: {}, nodes }
}
/** Hosts of sites kept from the last map: they passed the allowlist when they were read. */
const keptHosts = map => map.sites.filter(s => s.read).map(s => hostOf(s.url))

/** What stops a map from being published. [] = publish. */
function problems(map, hosts, last) {
  const bad = [], ok = new Set(hosts)
  for (let i = 0; i === 0 || i < map.nodes.length; i += 50) bad.push(...og.checkMap({ ...map, nodes: map.nodes.slice(i, i + 50) }))
  if (!map.nodes.length) bad.push('the map is empty')
  for (const n of map.nodes) for (const l of [n.primary, ...n.locations]) {
    const u = /^https:\/\//.test(l.file) ? norm(l.file) : null
    if (!u) bad.push('not a public address: ' + l.file)
    else if (!ok.has(hostOf(u))) bad.push('host outside the allowlist: ' + l.file)
  }
  const hit = map.nodes.find(n => PRIVATE.test(JSON.stringify(n)))
  if (hit) bad.push('a path of the private vault or of a computer is in ' + hit.primary.file)
  if (last && map.nodes.length < last.nodes.length * (1 - MAX_LOSS)) bad.push(`${map.nodes.length} pages, the last map has ${last.nodes.length}: more than a fifth is gone`)
  return [...new Set(bad)]
}

/** One node per line, so a daily commit stores only the pages that changed. */
const write = map => { const { nodes, ...head } = map; return JSON.stringify(head).slice(0, -1) + ',"nodes":[\n' + nodes.map(n => JSON.stringify(n)).join(',\n') + '\n]}\n' }

module.exports = { AGENT, norm, parseSitemap, parsePage, realDates, crawl, webGraph, toMap, keptHosts, problems, write }

if (require.main === module) (async () => {
  const arg = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d }
  const out = path.resolve(arg('--out', path.join(__dirname, '..', 'map.json'))), from = arg('--products', PRODUCTS)
  const r = /^https:/.test(from) ? await fetchPage(from) : { status: 200, body: fs.readFileSync(from, 'utf8') }
  if (r.status !== 200) throw new Error(from + ' answered ' + r.status)
  const { products } = JSON.parse(r.body)
  const last = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null
  const read = await crawl(products, { log: console.log }), map = toMap(read, products, Date.now(), last)
  const without = read.sites.filter(s => !s.sitemap && !s.error).map(s => s.slug), down = read.sites.filter(s => !s.pages)
  console.log(`${map.nodes.length} pages from ${read.sites.length - down.length} sites; last map: ${last ? last.nodes.length : 'none'}`)
  console.log('not read: ' + JSON.stringify(read.skipped))
  console.log(`no sitemap (${without.length}): ${without.join(' ')}`)
  const note = process.env.GITHUB_ACTIONS ? '::warning title=site not read::' : 'site not read: '
  for (const s of down) { const kept = map.sites.find(k => k.slug === s.slug).read; console.log(`${note}${s.slug}: ${s.error || 'no page could be read'}; ${kept ? 'kept as read on ' + new Date(kept).toISOString().slice(0, 10) : 'not in the map'}`) }
  const bad = problems(map, [...read.hosts, ...keptHosts(map)], last)
  if (bad.length) { console.error((process.env.GITHUB_ACTIONS ? '::error title=map not published::' : 'map not published: ') + bad.slice(0, 10).join('; ')); process.exit(1) }
  fs.writeFileSync(out + '.tmp', write(map)); fs.renameSync(out + '.tmp', out)
  console.log('wrote ' + out)
})().catch(e => { console.error(e); process.exit(1) })
