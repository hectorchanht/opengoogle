// OpenGoogle live acceptance — `node test-live.js` on Dawn's machine (needs the vault + Canon Navigator).
// The real-canon half of the Turn 1 acceptance; CI cannot run it (the canon is private), so it is
// run before every STATUS change and its output is quoted in the board result note.
// Exit 0 = pass, 1 = fail, 2 = cannot run here (said loudly, never a silent pass).
'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
let cli
try { cli = require('./engine/cli.js'); cli.navigatorPath() } catch (e) { console.error('SKIP (cannot run here): ' + e.message); process.exit(2) }

let failed = 0, passed = 0
function ok(cond, name) { if (cond) { passed++; console.log('ok   ' + name) } else { failed++; console.error('FAIL ' + name) } }

const { map, ranks } = cli.open()
console.log(`navigator ${cli.navigatorPath()} · ${map.nodes.length} nodes · ${ranks.files} files ranked · ${ranks.edges} links · ${ranks.seeds} canon seeds`)
const zh = cli.run('注意力閘')
const en = cli.run('attention gate')
const top = r => r.results[0] || {}
ok(top(zh).id && top(zh).id === top(en).id, `注意力閘 and "attention gate" → same node (${top(zh).id} / ${top(en).id})`)
ok(/attention gate/i.test(top(zh).title || ''), 'that node is the attention-gate rule: ' + top(zh).title)
ok(top(zh).provenance && /dawn-anatomy\/PIN\.md$/.test(top(zh).provenance[0].file), 'its primary location is the canon PIN: ' + (top(zh).provenance && top(zh).provenance[0].file + ':' + top(zh).provenance[0].line))
for (const r of [...zh.results, ...en.results]) for (const p of r.provenance) {
  const buf = fs.readFileSync(path.join(map.root, p.file))
  ok(p.md5 === crypto.createHash('md5').update(buf).digest('hex') && p.stale === false, `provenance ${r.id} ${p.file}:${p.line} md5=${p.md5}`)
}
console.log(passed + ' passed, ' + failed + ' failed')
process.exit(failed ? 1 : 0)
