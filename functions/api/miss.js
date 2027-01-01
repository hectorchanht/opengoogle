// POST /api/miss { words: [...] } — the words of a search that found nothing, counted per day.
// What is stored: word, day, count. No address, no id, no time of day, no full query. The page already
// drops words with a digit or an @; this checks again, because anyone can post here.
const MAX_ROWS = 20000 // new words stop being added beyond this, so a flood cannot grow the table

export function wordsOf(body) {
  const list = body && Array.isArray(body.words) ? body.words : []
  return [...new Set(list.filter(w => typeof w === 'string').map(w => w.normalize('NFKC').toLowerCase()))]
    .filter(w => w.length >= 2 && w.length <= 24 && /^[\p{L}\p{M}]+$/u.test(w)).slice(0, 6)
}

export async function onRequestPost({ request, env }) {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 })
  if (Number(request.headers.get('content-length') || 0) > 1024) return new Response(null, { status: 413 })
  let words = []
  try { words = wordsOf(JSON.parse((await request.text()).slice(0, 1024))) } catch { return new Response(null, { status: 400 }) }
  if (!words.length) return done
  if (!env.DB) return new Response(null, { status: 503 }) // said, not hidden: the count is not being kept
  const day = new Date().toISOString().slice(0, 10)
  const put = env.DB.prepare('INSERT INTO miss (word, day, n) SELECT ?1, ?2, 1 WHERE (SELECT COUNT(*) FROM miss) < ?3 OR EXISTS (SELECT 1 FROM miss WHERE word = ?1 AND day = ?2) ON CONFLICT (word, day) DO UPDATE SET n = n + 1')
  await env.DB.batch(words.map(w => put.bind(w, day, MAX_ROWS)))
  return done
}
