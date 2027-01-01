# OpenGoogle

**[繁體中文](README.md) | [English](README.en.md)**

Dawn 的搜尋與排名 app。線上：https://opengoogle.dawnstudio.app/

狀態：Turn 1 v1 — 此引擎是 Dawn 自家機器上所有 canon 查詢背後的唯一 ranker（Canon Navigator 的 `query()` 及 agent board 的 `/api/canon/search`），每項結果均附 provenance。尚未公開（Turn 2 須待 dogfood gate：agent 實際查詢一星期，由 board 記錄 miss）。

## 引擎（Turn 1 v1）
- `engine/opengoogle.js` — 排名：vault 連結圖（`[[wikilinks]]` + 相對 `.md` 連結）、帶 TrustRank seed（canon 級檔案）的 PageRank、bridge term 專指度（指向多個 node 的 bridge term 權重較低）、新鮮度（獨立的小訊號：主檔案的年齡，半衰期 30 日）、provenance（檔案、行號、MD5、來源行；過時的行會標示，絕不刪去）。
- `engine/cli.js` — `node engine/cli.js "<query>"`（`--json`、`--status`、`--rebuild`）。按現狀讀取 navigator 已建好的 map；重建由 board 的 `canon-nav` tick 負責，絕不由查詢觸發。
- `engine/lifecycle.js` — 用同一套分數試行升降級（dry run；`--list` 列出每項升降及理由）。只在 `$OPENGOOGLE_HOME` 寫報告及紀錄，從不改動 vault。canon 有變時由 board 的 `canon-nav` tick 執行。它亦計算提及（正文中寫出檔名，權重 0.3，連結為 1）；搜尋排名只計連結。批次寫入的檔案時間不當作修改日期；載有 GOLD 裁定的 canon 檔案絕不列入降級。結果會與創辦人親手挑選的內容核對，而該批內容從不作為輸入。
- 在 board 上：`curl -s 'localhost:3232/api/canon/search?q=<query>'` — 同一引擎，map 及排名已在記憶體內；零結果的查詢會記入 board 的 miss log（`/api/canon/search/misses`）。
- Concept map **不**在此建立。它來自 Canon Navigator（`~/agent-board/navigator.js`，以其自己的 `canon-glossary.json` 補足 EN↔ZH 缺口）；navigator 的 `query()` 委派至此，因此只有一個 scorer。只有 board 位於別處時才須設定 `OPENGOOGLE_NAVIGATOR`。排名按 navigator signature 快取於 `$OPENGOOGLE_HOME`（預設 `~/.opengoogle`）— canon 文字絕不會進入此公開 repo。

## 測試
- `node test.js` — 在合成的 fixture vault 上執行 seam test（`test/fixture-vault`，其 map 由真正的 navigator 建成 `test/fixture-nav.json`）。CI 於每次 push 執行。
- `node test-live.js` — 在真實 canon 上驗收（注意力閘 ≡ "attention gate" → PIN 處的同一個 node，provenance 已對照磁碟核實）。需要該 vault；exit 2 = 無法在此執行。
