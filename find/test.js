'use strict'
// Map builder tests — `node find/test.js`. No network: get() answers from a table of pages.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const b = require('./build.js')
const og = require('../engine/opengoogle.js')

const NOW = Date.UTC(2027, 0, 1)
const html = (title, body = '', head = '') => `<!doctype html><html lang="en"><head><title>${title}</title>${head}</head><body><header><a href="/shared">menu</a></header><main>${body}</main><footer><a href="/shared">foot</a></footer></body></html>`
const urlset = (...u) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.map(x => `<url><loc>${[].concat(x)[0]}</loc>${Array.isArray(x) ? `<lastmod>${x[1]}</lastmod>` : ''}</url>`).join('')}</urlset>`
// table: address → body | { status, url, type, robots, body }
const web = (table, asked = []) => async url => {
  asked.push(url)
  const v = table[url]
  if (v === undefined) return { status: 404, url, type: 'text/html', robots: '', body: html('404') }
  const o = typeof v === 'string' ? { body: v } : v
  return { status: 200, url, type: /^<\?xml/.test(o.body) ? 'application/xml' : /^User-agent/i.test(o.body) ? 'text/plain' : 'text/html', robots: '', ...o }
}
const P = (slug, url = `https://${slug}.test/`, more = {}) => ({ slug, name: slug, url, status: 'live', ...more })
const urls = r => r.pages.map(p => p.url)
const run = (products, table, asked) => b.crawl(products, { get: web(table, asked), now: NOW })

test('hosts are an allowlist: a sitemap, a link or a redirect cannot bring in another host', async () => {
  const asked = []
  const r = await run([P('a')], {
    'https://a.test/': html('A', '<a href="https://evil.test/x">x</a>'),
    'https://a.test/sitemap.xml': urlset('https://a.test/one', 'https://evil.test/x', 'https://a.test/away'),
    'https://a.test/one': html('One'), 'https://evil.test/x': html('Evil'),
    'https://a.test/away': { url: 'https://evil.test/x', body: html('Evil') },
  }, asked)
  assert.deepEqual(urls(r), ['https://a.test/', 'https://a.test/one'])
  assert.ok(!asked.some(u => u.includes('evil')), 'the other host was never asked')
  const map = b.toMap(r, [P('a')], NOW)
  assert.deepEqual(b.problems(map, r.hosts), [])
  map.nodes[1].locations[0].file = 'https://evil.test/x'
  assert.match(b.problems(map, r.hosts).join(), /outside the allowlist/)
})

test('a canon or vault path stops the map, wherever in the map it sits', async () => {
  const r = await run([P('a')], { 'https://a.test/': html('A') })
  const make = () => b.toMap(r, [P('a')], NOW)
  for (const file of ['Dawn Knowledge Base/dawn-anatomy/PIN.md', 'file:///x', '/etc/x']) { const m = make(); m.nodes[0].primary.file = file; assert.match(b.problems(m, r.hosts).join(), /not a public address/, file) }
  const m = make(); m.nodes[0].takeaway = 'see /Users/someone/notes'
  assert.match(b.problems(m, r.hosts).join(), /private vault/)
})

test('only XML with a urlset or a sitemapindex is a sitemap', async () => {
  assert.equal(b.parseSitemap(html('Home')).kind, null)
  assert.equal(b.parseSitemap('').kind, null)
  assert.equal(b.parseSitemap('<?xml version="1.0"?><rss><channel/></rss>').kind, null)
  assert.deepEqual(b.parseSitemap(urlset('https://a.test/?a=1&amp;b=2')).entries.map(e => e.url), ['https://a.test/?a=1&b=2'])
  const r = await run([P('a')], { 'https://a.test/': html('A'), 'https://a.test/sitemap.xml': html('Home, answered for every path') })
  assert.equal(r.sites[0].sitemap, false)
  assert.deepEqual(urls(r), ['https://a.test/'], 'the site is still found by its home page')
})

test('a sitemap index is followed, once, and a loop ends', async () => {
  const idx = '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://a.test/s1.xml</loc></sitemap><sitemap><loc>https://a.test/sitemap.xml</loc></sitemap></sitemapindex>'
  const r = await run([P('a')], { 'https://a.test/': html('A'), 'https://a.test/sitemap.xml': idx, 'https://a.test/s1.xml': urlset('https://a.test/one'), 'https://a.test/one': html('One') })
  assert.deepEqual(urls(r), ['https://a.test/', 'https://a.test/one'])
})

test("a sitemap on the product's own domain counts, by canonical and by redirect", async () => {
  const canon = await run([P('a', 'https://a.dawn.test/')], {
    'https://a.dawn.test/': html('A', '', '<link rel="canonical" href="https://a.test/">'), 'https://a.dawn.test/robots.txt': 'User-agent: *\nAllow: /\nSitemap: https://a.test/sitemap.xml',
    'https://a.test/': html('A', '', '<link rel="canonical" href="https://a.test/">'), 'https://a.test/sitemap.xml': urlset('https://a.test/', 'https://a.test/one/'), 'https://a.test/one': html('One'),
  })
  assert.deepEqual(urls(canon), ['https://a.test/', 'https://a.test/one'])
  assert.equal(canon.pages.filter(p => p.home).length, 1, 'one home page, not one per domain')
  const moved = await run([P('a', 'https://a.dawn.test/')], {
    'https://a.dawn.test/': { url: 'https://a.test/', body: html('A') }, 'https://a.test/': html('A'), 'https://a.test/sitemap.xml': urlset('https://a.test/one'), 'https://a.test/one': html('One'),
  })
  assert.deepEqual(urls(moved), ['https://a.test/', 'https://a.test/one'])
})

test('a site with no sitemap is listed as such; a dead site is reported, not silently gone', async () => {
  const r = await run([P('a'), P('dead'), P('idea', 'https://idea.test/', { status: 'gelled' })], { 'https://a.test/': html('A'), 'https://dead.test/': { status: 503, body: '' } })
  assert.deepEqual(r.sites.map(s => [s.slug, s.sitemap, s.pages, s.error || '']), [['a', false, 1, ''], ['dead', false, 0, 'home page answered 503']])
})

test('robots.txt and noindex are obeyed; robots.txt without an answer closes the site', async () => {
  const pages = { 'https://a.test/': html('A'), 'https://a.test/sitemap.xml': urlset('https://a.test/shut/x', 'https://a.test/meta', 'https://a.test/head', 'https://a.test/ok'),
    'https://a.test/shut/x': html('Shut'), 'https://a.test/ok': html('Ok'), 'https://a.test/meta': html('M', '', '<meta name="robots" content="noindex, follow">'), 'https://a.test/head': { body: html('H'), robots: 'noindex' } }
  const r = await run([P('a')], { ...pages, 'https://a.test/robots.txt': 'User-agent: *\nDisallow: /shut/' })
  assert.deepEqual(urls(r), ['https://a.test/', 'https://a.test/ok'])
  assert.deepEqual(r.skipped, { 'robots.txt': 1, noindex: 2 })
  const down = await run([P('a')], { ...pages, 'https://a.test/robots.txt': { status: 503, body: '' } })
  assert.deepEqual(urls(down), [])
})

test('links in the header and footer do not count, nor a menu that has no such element', () => {
  const p = b.parsePage(html('A', '<a href="/one#part">1</a> <a href="/two" rel="nofollow">2</a>'), 'https://a.test/')
  assert.deepEqual(p.links, ['https://a.test/one'])
  const page = (n, links) => ({ url: 'https://a.test/' + n, site: 'a', links: links.map(l => 'https://a.test/' + l) })
  const g = b.webGraph([page('1', ['menu', '2']), page('2', ['menu']), page('3', ['menu']), page('menu', []), page('5', ['menu'])])
  assert.deepEqual([...g.out.get('https://a.test/1').keys()], ['https://a.test/2'])
  // the same link from most of the sites: the fleet strip, one page per site
  const sites = ['a', 'b', 'c', 'd', 'e'].map(s => ({ url: `https://${s}.test/`, site: s, links: s === 'e' ? [] : ['https://e.test/', ...(s === 'a' ? ['https://b.test/'] : [])] }))
  assert.deepEqual([...b.webGraph(sites).out.get('https://a.test/').keys()], ['https://b.test/'])
})

test('a page reached by two addresses is one entry, and links to either address reach it', async () => {
  const c = '<link rel="canonical" href="https://a.test/one">'
  const r = await run([P('a')], { 'https://a.test/': html('A', '<a href="/one?x=1">one</a>'), 'https://a.test/sitemap.xml': urlset('https://a.test/one?x=1', 'https://a.test/one/'), 'https://a.test/one?x=1': html('Copy', '', c), 'https://a.test/one': html('One', '', c) })
  assert.deepEqual(r.pages.map(p => [p.url, p.title]), [['https://a.test/', 'A'], ['https://a.test/one', 'One']])
  assert.deepEqual([...b.webGraph(r.pages).out.get('https://a.test/').keys()], ['https://a.test/one'])
})

test('a date a job wrote is not an edit date', () => {
  const e = (n, d) => ({ url: 'u' + n, lastmod: d && Date.parse(d) })
  const d = b.realDates([e(1, '2026-12-11'), e(2, '2026-12-11'), e(3, '2026-12-11'), e(4, '2026-11-02')], NOW)
  assert.deepEqual([...d.values()], [0, 0, 0, Date.parse('2026-11-02')])
  assert.equal(b.realDates([e(1, '2026-12-31T23:59:58Z')], NOW).get('u1'), 0, 'the time of the read')
})

test('a run that loses more than a fifth of the pages is a problem; a fifth is not', () => {
  const node = i => ({ id: 'df-' + i, title: 't', tier: 'page', aliases: { en: [], zh: [] }, primary: { file: 'https://a.test/' + i, line: 1 }, locations: [{ file: 'https://a.test/' + i, line: 1 }] })
  const map = n => ({ version: 1, bridge: {}, nodes: Array.from({ length: n }, (_, i) => node(i)) })
  assert.deepEqual(b.problems(map(80), ['a.test'], map(100)), [])
  assert.match(b.problems(map(79), ['a.test'], map(100)).join(), /more than a fifth/)
  assert.match(b.problems(map(0), ['a.test']).join(), /empty/)
  const m = map(60); delete m.nodes[55].title
  assert.match(b.problems(m, ['a.test']).join(), /node shape/, 'node 56 is checked too')
})

test('the written map is what the engine reads, and a product is found in both languages', async () => {
  const prod = P('law', 'https://law.test/', { name: 'OpenLaw', descZh: '將法律變做人人睇得明嘅說話。', keys: 'openlaw 法律 law' })
  const r = await run([prod], { 'https://law.test/': html('OpenLaw — plain law', '<h1>Know your rights</h1><p>Tenancy and work.</p>', '<meta name="description" content="The law everyone needs.">') })
  const map = JSON.parse(b.write(b.toMap(r, [prod], NOW)))
  assert.deepEqual(b.problems(map, r.hosts), [])
  for (const q of ['法律', 'openlaw', 'know your rights', 'tenancy', '人人睇得明']) assert.equal(og.search(map, null, q).results[0]?.provenance[0].file, 'https://law.test/', q)
  assert.equal(map.nodes[0].a, 1)
  assert.match(map.nodes[0].md5, /^[0-9a-f]{32}$/)
})

test('a site that answers 403 keeps its last pages with the date of that read; the next good read replaces them', async () => {
  const up = { 'https://a.test/': html('A'), 'https://b.dawn.test/': html('B', '', '<link rel="canonical" href="https://b.test/">'), 'https://b.test/': html('B') }
  const list = [P('a'), P('b', 'https://b.dawn.test/')], make = async (table, last, now) => { const r = await run(list, table); return [b.toMap(r, list, now, last), r] }
  const [one] = await make(up, null, NOW)
  const shut = { ...up, 'https://b.dawn.test/': { status: 403, body: 'no' } }
  const [two, r2] = await make(shut, one, NOW + 864e5), [three] = await make(shut, two, NOW + 2 * 864e5)
  for (const m of [two, three]) assert.deepEqual(m.sites.map(s => [s.slug, s.pages, s.read || 0]), [['a', 1, 0], ['b', 1, NOW]], 'the date is that of the real read')
  assert.deepEqual(two.nodes.map(n => n.primary.file), ['https://a.test/', 'https://b.test/'])
  assert.match(b.problems(two, r2.hosts).join(), /outside the allowlist/)
  assert.deepEqual(b.problems(two, [...r2.hosts, ...b.keptHosts(two)], one), [])
  const [four] = await make(up, three, NOW + 3 * 864e5)
  assert.equal(four.sites[1].read, undefined)
  const [gone] = await make({ 'https://a.test/': html('A') }, null, NOW)
  assert.equal(gone.nodes.length, 1, 'nothing to keep without a last map')
})
