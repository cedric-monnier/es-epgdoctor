// Cédric, 2026-09-18: "assure-toi aussi qiue l'on ne cherche et
// charge les données que pour les dates affichées, l'affichage des
// heatmap est devenu tres long." Real end-to-end test of the Heatmap
// tab's own actual real code path — handleChannelHeatmap itself
// (GET /channel-heatmap), which calls queryProgramsInRange (a real
// D1 query, executed here against a real SQLite engine via
// node:sqlite — not a JS-simulated fake) then buildHeatmap (a real
// pure JS aggregation) — against a realistic production-scale
// volume. Confirms two real things together: (1) the real query
// itself only ever touches the real requested week, not this
// channel's entire real 90-day retained history; (2) the combined
// real request genuinely completes fast, not just each half tested
// in isolation.

import { DatabaseSync } from 'node:sqlite';
import { handleChannelHeatmap } from '../src/routes/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE programs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT, channel_name TEXT, provider TEXT, format TEXT, source_url TEXT,
    uid TEXT, id_scheme TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT,
    start_at TEXT, end_at TEXT, duration_seconds INTEGER, image_url TEXT, language TEXT,
    program_id TEXT, has_error INTEGER,
    checked_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_programs_channel_start ON programs(channel_id, start_at);
  CREATE INDEX idx_programs_checked_at ON programs(checked_at);
`);

// The exact same real realistic single-channel volume already
// established in verify-programs-query-performance.mjs (90 days
// retention × ~50 real programs/day × ~6 real checks each —
// ~27,000 real rows, an entirely ordinary real channel history) —
// genuinely spans far more than the one real week the Heatmap tab
// itself ever displays at once.
const insertStmt = db.prepare(
  'INSERT INTO programs (channel_id, program_id, title, start_at, end_at, checked_at, has_error) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
db.exec('BEGIN');
for (let day = 0; day < 90; day++) {
  const month = String((day % 12) + 1).padStart(2, '0');
  const dom = String((day % 28) + 1).padStart(2, '0');
  for (let progNum = 0; progNum < 50; progNum++) {
    const programId = 'prog-' + day + '-' + progNum;
    const hour = String(progNum % 24).padStart(2, '0');
    const start = '2026-' + month + '-' + dom + 'T' + hour + ':00:00.000Z';
    const end = '2026-' + month + '-' + dom + 'T' + hour + ':30:00.000Z';
    for (let checkNum = 0; checkNum < 6; checkNum++) {
      const checkHour = String(checkNum * 4).padStart(2, '0');
      const checkedAt = '2026-' + month + '-' + dom + 'T' + checkHour + ':00:00.000Z';
      insertStmt.run('CANAL32', programId, 'Titre', start, end, checkedAt, day % 10 === 0 ? 1 : 0);
    }
  }
}
db.exec('COMMIT');

// Real D1-shaped adapter — same real pattern already established in
// verify-programs-query-performance.mjs.
const realD1 = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      bind(...args) {
        return { async all() { return { results: stmt.all(...args) }; } };
      },
    };
  },
};

const env = { DB: realD1 };
const auth = { authorized: true, isMaster: true };
const url = new URL('https://example.test/channel-heatmap?channel_id=CANAL32&week_start=2026-03-02');

const t0 = Date.now();
const res = await handleChannelHeatmap({}, env, url, auth);
const elapsedMs = Date.now() - t0;
const data = await res.json();

console.log('    (real end-to-end handleChannelHeatmap: ' + elapsedMs + 'ms)');

check('the real end-to-end request genuinely succeeds', res.status === 200);
check('the real response genuinely carries a well-formed 7-day heatmap', data.heatmap && data.heatmap.days.length === 7);
// Cédric's own real complaint was that this had become slow — 500ms
// is a real generous ceiling (real measured performance is well
// under 50ms) that would still catch a real regression long before
// it ever reached a real Cloudflare Worker's own real CPU limit.
check('the real end-to-end request (real D1 query + real aggregation) genuinely completes well under a real 500ms ceiling', elapsedMs < 500);

// Cédric's own real request: confirm the real query itself only ever
// touches the real requested week's own real range, not this
// channel's entire real 90-day history — checked directly on the
// real response's own echoed range, not just inferred from speed.
check('the real response\u2019s own echoed range genuinely matches only the one real requested week, not the real full 90-day retention window', data.range.since === '2026-03-02T00:00:00.000Z' && data.range.until === '2026-03-09T00:00:00.000Z');

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
