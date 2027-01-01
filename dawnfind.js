// DawnFind, the page's own script. The scorer is engine/rank.js (OpenGoogleRank), the same one that ranks
// Dawn's canon; this file never scores. It loads map.json, runs the search in the browser, spreads the
// results over the sites and draws them. Node loads the top half for the tests.
(function (root, make) {
  const rank = typeof module === 'object' && module.exports ? require('./engine/rank.js') : root.OpenGoogleRank
  const api = make(rank)
  if (typeof module === 'object' && module.exports) module.exports = api
  else { root.DawnFind = api; api.start(root) }
})(typeof self === 'undefined' ? globalThis : self, function (rank) {
  'use strict'
  const PAGE = 10, PER_SITE = 2
  // Words of a question that say nothing about its subject. Dropped only when the whole query finds nothing.
  const ASK = new Set('how what why when where who which do does did i my me you your can could should is are was be it about find show tell the a an and of to in on for with'.split(' '))

  /** The published map keeps each page's authority and edit date on its node; the scorer wants them by address. */
  function ranksOf(map) {
    const authority = {}, mtime = {}
    for (const n of map.nodes) { authority[n.primary.file] = n.a; mtime[n.primary.file] = n.m }
    return { authority, mtime }
  }

  /** Chinese is written without spaces, so a phrase no page holds in one piece is asked again as words. */
  function looser(q) {
    let words = q.split(/\s+/)
    if (/\p{Script=Han}/u.test(q) && typeof Intl !== 'undefined' && Intl.Segmenter) words = [...new Intl.Segmenter('zh-Hant', { granularity: 'word' }).segment(q)].filter(s => s.isWordLike).map(s => s.segment)
    const kept = words.filter(w => !ASK.has(rank.key(w)))
    const next = (kept.length ? kept : words).join(' ')
    return next && next !== q ? next : null
  }
  /** → every result in the scorer's order, each with its node. */
  function find(map, ranks, q, now) {
    const ask = s => rank.search(map, ranks, s, { limit: map.nodes.length, now }).results
    let asked = q, results = ask(q)
    if (!results.length) { const l = looser(q); if (l) { asked = l; results = ask(l) } }
    const byId = nodes(map)
    return { asked, results: results.map(r => ({ ...r, node: byId.get(r.id) })) }
  }
  const index = new WeakMap()
  function nodes(map) { if (!index.has(map)) index.set(map, new Map(map.nodes.map(n => [n.id, n]))); return index.get(map) }

  /** A large site does not fill the page: two results per site, in order; the others wait behind "more from this site". */
  function spread(results, per = PER_SITE) {
    const seen = {}, shown = [], more = {}
    for (const r of results) {
      const s = r.node.site
      seen[s] = (seen[s] || 0) + 1
      if (seen[s] <= per) shown.push(r)
      else (more[s] = more[s] || []).push(r)
    }
    return { shown, more }
  }

  /** What may be kept of a search that found nothing: its words, never one with a digit or an @. */
  function missWords(q) {
    return [...new Set(String(q).split(/\s+/).filter(w => !/[\d@]/.test(w.normalize('NFKC'))).flatMap(w => rank.key(w).split(' ')))]
      .filter(w => w.length >= 2 && w.length <= 24 && !/\p{N}/u.test(w)).slice(0, 6)
  }

  /** Text cut at the words of the query: [[text, isHit], …]. Drawn as text nodes, so page text is never markup. */
  function marks(text, q) {
    const words = [...new Set([rank.key(q), ...q.split(/\s+/).map(rank.key)])].filter(w => w.length > 1 && !ASK.has(w)).sort((a, b) => b.length - a.length)
    if (!words.length) return [[text, false]]
    const re = new RegExp('(' + words.map(w => /\p{Script=Han}/u.test(w) ? w : '(?<![\\p{L}\\p{N}])' + w + '(?![\\p{L}\\p{N}])').join('|') + ')', 'giu')
    return text.split(re).map((t, i) => [t, i % 2 === 1]).filter(x => x[0])
  }
  /** Only a web address becomes a link, whatever the map holds. */
  const href = u => (/^https:\/\//.test(u) ? u : null)

  const T = {
    en: {
      n: (n, s) => `${n.toLocaleString('en')} ${n === 1 ? 'page' : 'pages'} on ${s} ${s === 1 ? 'site' : 'sites'}`, corpus: (n, s, d) => `Searches ${n.toLocaleString('en')} public pages on ${s} Dawn sites, read on ${d}.`,
      match: 'Match', authority: 'Authority', freshness: 'Freshness', why: 'Why it ranks here', more: (n, s) => `${n} more from ${s}`, next: 'More results', again: 'Try again',
      how: { direct: 'Your words name this page.', words: 'The page holds all your words, apart from each other.', text: 'Your words stand together in the page’s text.' },
      sum: s => `Score ${s}: the three signals added up. Authority comes from links between Dawn pages, freshness from the page’s edit date.`, nodate: 'The site gives no edit date, so freshness is 0.',
      read: d => `Read on ${d}`, md5: 'MD5 of what was read', asked: q => `No page holds the whole phrase. Results for: ${q}`,
      none: q => `No Dawn page matches “${q}”.`, tip: 'Try fewer words, or the other language. Only public Dawn pages are searched, not the whole web.', fail: 'The map of pages did not load, so nothing was searched.', title: q => `${q} · DawnFind`,
    },
    zh: {
      n: (n, s) => `${s} 個網站，共 ${n.toLocaleString('en')} 頁`, corpus: (n, s, d) => `搜尋 ${s} 個 Dawn 網站，共 ${n.toLocaleString('en')} 個公開頁面，讀取日期 ${d}。`,
      match: '吻合', authority: '權威', freshness: '新鮮度', why: '排名原因', more: (n, s) => `${s} 另有 ${n} 項`, next: '更多結果', again: '再試',
      how: { direct: '所查字詞見於此頁名稱。', words: '所查字詞全部見於此頁，但並不相連。', text: '所查字詞相連見於此頁內文。' },
      sum: s => `總分 ${s}，即三項訊號之和。權威來自 Dawn 頁面之間的連結，新鮮度來自頁面修改日期。`, nodate: '該網站未提供修改日期，故新鮮度為 0。',
      read: d => `讀取日期 ${d}`, md5: '讀取內容的 MD5', asked: q => `沒有頁面載有整個詞組。以下為此查詢的結果：${q}`,
      none: q => `沒有 Dawn 頁面符合「${q}」。`, tip: '可減少字詞，或改用另一語言。此處只搜尋公開的 Dawn 頁面，並非整個網絡。', fail: '頁面地圖未能載入，因此未有搜尋。', title: q => `${q} · DawnFind`,
    },
  }

  function start(win) {
    const doc = win.document, $ = id => doc.getElementById(id)
    const form = $('find'), box = $('q'), out = $('results'), say = $('say'), corpus = $('corpus'), about = $('about'), go = $('go')
    if (!form) return
    let map = null, ranks = null, loading = null, turn = 0
    const lang = () => (/^zh/i.test(doc.documentElement.lang) ? 'zh' : 'en'), t = () => T[lang()]
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }
    const day = ms => new Date(ms).toLocaleDateString(lang() === 'zh' ? 'zh-HK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    const num = n => String(+n.toFixed(1))
    const query = () => (new URLSearchParams(win.location.search).get('q') || '').trim().slice(0, 200)

    function load() {
      return loading || (loading = win.fetch('/map.json').then(r => { if (!r.ok) throw new Error('map.json ' + r.status); return r.json() }).then(m => {
        const bad = rank.checkMap(m)
        if (bad.length) throw new Error('map.json: ' + bad[0])
        map = m; ranks = ranksOf(m); facts()
      }).catch(e => { loading = null; throw e }))
    }
    function facts() {
      if (!map) return
      corpus.textContent = t().corpus(map.nodes.length, map.sites.filter(s => s.pages).length, day(map.builtAt))
      corpus.classList.remove('wait')
    }

    function text(parent, str, q) { for (const [s, hit] of marks(str, q)) parent.append(hit ? el('mark', '', s) : s); return parent }
    function item(r, q) {
      const n = r.node, s = r.signals, li = el('li', 'hit'), url = href(n.primary.file), site = map.sites.find(x => x.slug === n.site)
      const from = el('p', 'from'); from.append(el('b', '', site ? site.name : n.site), el('span', '', url ? decode(url) : ''))
      const h = el('h3'), a = el('a'); if (url) a.href = url; text(a, n.title, q); h.append(a)
      li.append(from, h)
      const desc = lang() === 'zh' && n.zh ? n.zh : n.desc
      if (desc) li.append(text(el('p', 'desc'), desc, q))
      const d = el('details', 'why'), sum = el('summary'), sig = el('span', 'sig')
      for (const k of ['match', 'authority', 'freshness']) { const x = el('span', '', t()[k] + ' '); x.append(el('b', '', num(s[k]))); sig.append(x) }
      sum.append(sig, el('span', 'ask', t().why)); d.append(sum)
      const how = /words/.test(r.matched.how) ? 'words' : /takeaway/.test(r.matched.how) ? 'text' : 'direct'
      d.append(el('p', '', t().how[how] + ' ' + t().sum(num(r.score)) + (n.m ? '' : ' ' + t().nodate)))
      const src = el('p', 'src', t().read(day((site && site.read) || map.builtAt)) + ' · ' + t().md5 + ' '); src.append(el('code', '', n.md5)); d.append(src)
      li.append(d)
      return li
    }
    const decode = u => { try { return decodeURI(u).replace(/^https:\/\//, '').replace(/\/$/, '') } catch { return u } }
    function button(label, fn) { const b = el('button', 'more', label); b.type = 'button'; b.addEventListener('click', fn); return b }

    function draw(q) {
      const { asked, results } = find(map, ranks, q), { shown, more } = spread(results)
      out.replaceChildren()
      if (!results.length) { say.textContent = t().none(q); out.append(el('p', 'tip', t().tip)); return false }
      say.textContent = t().n(results.length, new Set(results.map(r => r.node.site)).size)
      if (asked !== q) out.append(el('p', 'tip', t().asked(asked)))
      const ol = el('ol'); out.append(ol)
      let at = 0
      const open = {}   // site → its "more" row: it sits under the last result of that site on the page
      const page = focus => {
        let first = null
        for (const r of shown.slice(at, at + PAGE)) {
          const li = item(r, asked), s = r.node.site, rest = more[s]
          ol.append(li); first = first || li
          if (!rest || !rest.length) continue
          if (open[s]) open[s].remove()
          const row = open[s] = el('li', 'rest'), name = (map.sites.find(x => x.slug === s) || { name: s }).name
          const b = button(t().more(rest.length, name), () => {
            const part = rest.splice(0, PAGE).map(x => item(x, asked)); row.before(...part)
            if (rest.length) b.textContent = t().more(rest.length, name); else row.remove()
            part[0].querySelector('a').focus()
          })
          row.append(b); li.after(row)
        }
        at += PAGE
        if (focus && first) first.querySelector('a').focus()
      }
      page()
      if (at < shown.length) { const b = button(t().next, () => { page(true); if (at >= shown.length) b.remove() }); b.classList.add('next'); out.append(b) }
      return true
    }

    function skeleton() {
      const ol = el('ol', 'sk'); ol.setAttribute('aria-hidden', 'true')
      for (let i = 0; i < 5; i++) { const li = el('li', 'hit'); for (const c of ['s1', 's2', 's3', 's4']) li.append(el('i', c)); ol.append(li) }
      out.replaceChildren(ol); say.textContent = ''
    }
    async function show({ count = false } = {}) {
      const q = query(), mine = ++turn
      if (box.value.trim() !== q) box.value = q
      about.hidden = !!q; out.hidden = !q; doc.body.classList.toggle('asked', !!q)
      doc.title = q ? t().title(q) : home
      if (!q) { say.textContent = ''; out.replaceChildren(); busy(false); return }
      if (!map) { skeleton(); busy(true) }
      try { await load() } catch (e) {
        if (mine !== turn) return
        busy(false); say.textContent = t().fail; out.replaceChildren(button(t().again, () => show({ count }))); return
      }
      if (mine !== turn) return
      busy(false)
      const found = draw(q)
      if (count) kept(q, found)
    }
    const busy = on => { go.disabled = on; go.setAttribute('aria-busy', on) }
    /** Counts only: found or not. Of a search that found nothing, its words, to our own address, with no id. */
    function kept(q, found) {
      const DA = win.DA
      if (DA && DA.track) DA.track('search', { found })
      try { if (win.navigator.doNotTrack === '1' || win.localStorage.getItem('dawn-analytics-off') === '1') return } catch { /* no storage: no opt-out to read */ }
      const words = found ? [] : missWords(q)
      if (words.length) win.fetch('/api/miss', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ words }), keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {})
    }

    const home = doc.title
    form.addEventListener('submit', e => {
      e.preventDefault()
      const q = box.value.trim(), u = new URL(win.location.href)
      if (q) u.searchParams.set('q', q); else u.searchParams.delete('q')
      u.hash = ''
      if (u.href !== win.location.href) win.history.pushState(null, '', u)
      box.blur(); show({ count: true })
    })
    win.addEventListener('popstate', () => show())
    new win.MutationObserver(() => { facts(); if (map || !query()) show(); }).observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] })
    show({ count: true })
    load().catch(() => { corpus.textContent = ''; corpus.classList.remove('wait') })
  }

  return { PAGE, PER_SITE, T, ranksOf, looser, find, spread, missWords, marks, href, start }
})
