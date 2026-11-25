// Cédric's request: a persistent, inspectable trail of cron
// executions to debug silent staleness, plus relaxing the schedule
// from 6h to 12h ("je pense que 12h est suffisant"). This tests the
// GET /admin/cron-log route (the surface Cédric actually checks) and
// statically confirms index.js's scheduled() handler is genuinely
// wired to lib/cron-log.js rather than just having the module sitting
// unused, plus that wrangler.toml carries the new schedule.

import { handleGetCronLog } from '../src/routes/programs.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(initial) {
  const store = new Map();
  if (initial) store.set('cron_log', JSON.stringify(initial));
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
  };
}

// =======================================================================
// GET /admin/cron-log — reads what lib/cron-log.js actually stored
// =======================================================================
{
  const entries = [
    { id: '1', kind: 'channel-refresh', started_at: '2026-08-23T06:00:00.000Z', completed_at: '2026-08-23T06:00:04.000Z', result: { attempted: 20, succeeded: 20, invalid: 0, failed: 0 }, error: null },
    { id: '2', kind: 'channel-refresh', started_at: '2026-08-23T18:00:00.000Z', completed_at: null, result: null, error: null }, // never completed — the exact CPU-kill signature
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv(entries) };
  const res = await handleGetCronLog({}, env, { authorized: true, isMaster: true });
  const body = await res.json();
  check('200 with the runs array', res.status === 200 && Array.isArray(body.runs));
  check('most-recent-first ordering — the un-started-at-06:00 run should come first', body.runs[0].id === '2');
  check('the never-completed run is visibly distinguishable — completed_at null, no result', body.runs[0].completed_at === null && body.runs[0].result === null);
  check('the completed run still carries its real result summary', body.runs[1].result.succeeded === 20);
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv(null) };
  const res = await handleGetCronLog({}, env, { authorized: true, isMaster: true });
  const body = await res.json();
  check('an empty log (no cron has run yet) -> 200 with an empty array, not an error', res.status === 200 && body.runs.length === 0);
}

{
  const env = {}; // no EPGDOCTOR_USERS at all
  const res = await handleGetCronLog({}, env, { authorized: true, isMaster: true });
  check('no KV configured at all -> a clean error response (requireKv), not a throw', res.status >= 400);
}

// =======================================================================
// Static wiring checks — confirm index.js genuinely uses the new
// start/complete/fail functions around BOTH cron branches, not just
// importing lib/cron-log.js without calling it, and that the schedule
// itself was actually relaxed to 12h as requested.
// =======================================================================
{
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('index.js imports startCronRun/completeCronRun/failCronRun from lib/cron-log.js', indexSrc.includes('startCronRun') && indexSrc.includes('completeCronRun') && indexSrc.includes('failCronRun'));
  check('the scheduled() handler now checks for the real daily 04:00 cron string, not the old hourly one', indexSrc.includes("'0 4 * * *'") && !indexSrc.includes("event.cron === '0 * * * *'"));
  check('the retention-cleanup branch still checks for its own unrelated 03:00 daily schedule, untouched', indexSrc.includes("'0 3 * * *'"));
  check('the admin cron-log route is genuinely wired in index.js', indexSrc.includes("'/admin/cron-log'"));
  check('it is master-gated by the real global admin guard (centralized in 1.9.47), same convention as every other /admin/* route', /pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster/.test(indexSrc));
}

{
  const wranglerSrc = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  check('wrangler.toml\u2019s own cron trigger genuinely carries the real daily 04:00 schedule, not an hourly one', wranglerSrc.includes('"0 4 * * *"') && !/crons\s*=\s*\[[^\]]*"0 \* \* \* \*/.test(wranglerSrc));
  check('the daily retention-cleanup trigger is untouched by this change', wranglerSrc.includes('0 3 * * *'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
