// The cron execution log (lib/cron-log.js) — built for one specific
// diagnostic gap: a Cloudflare CPU-time-limit kill never reaches any
// try/catch or console.error, however much logging exists inside the
// code being killed. This tests the core mechanism: a "started" entry
// written BEFORE heavy work begins, completed/failed AFTER — so a run
// that gets killed mid-flight leaves a visibly incomplete entry
// rather than no trace at all.

import { startCronRun, completeCronRun, failCronRun, getCronLog } from '../src/lib/cron-log.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
  };
}

// =======================================================================
// Basic start -> complete cycle
// =======================================================================
{
  const kv = makeFakeKv();
  const id = await startCronRun(kv, 'channel-refresh');
  check('startCronRun returns a real id', !!id);

  let log = await getCronLog(kv);
  check('the log has exactly one entry right after starting', log.length === 1);
  check('the entry records the right kind', log[0].kind === 'channel-refresh');
  check('started_at is a real ISO timestamp', !Number.isNaN(Date.parse(log[0].started_at)));
  check('completed_at is null until completion — this IS the signal a CPU-kill would leave permanently', log[0].completed_at === null);

  await completeCronRun(kv, id, { attempted: 20, succeeded: 18, invalid: 1, failed: 1 });
  log = await getCronLog(kv);
  check('after completion, completed_at is set', log[0].completed_at !== null);
  check('the result summary is attached', log[0].result.succeeded === 18);
  check('no error on a clean completion', log[0].error === null);
}

// =======================================================================
// The core diagnostic case: a run that starts but never completes
// (simulating a CPU-limit kill mid-flight) must remain visibly
// incomplete, distinguishable from every other run in the same log.
// =======================================================================
{
  const kv = makeFakeKv();
  const completedId = await startCronRun(kv, 'channel-refresh');
  await completeCronRun(kv, completedId, { attempted: 20, succeeded: 20, invalid: 0, failed: 0 });

  const killedId = await startCronRun(kv, 'channel-refresh');
  // deliberately never completed or failed — simulates the hard platform termination

  const log = await getCronLog(kv);
  check('both runs are visible in the log', log.length === 2);
  const completed = log.find((e) => e.id === completedId);
  const killed = log.find((e) => e.id === killedId);
  check('the completed run shows a real completed_at', completed.completed_at !== null);
  check('the "killed" run has a started_at but NO completed_at — this asymmetry is the whole diagnostic value', killed.started_at !== null && killed.completed_at === null);
}

// =======================================================================
// Explicit failure path (a real thrown error, not a CPU kill)
// =======================================================================
{
  const kv = makeFakeKv();
  const id = await startCronRun(kv, 'channel-refresh');
  await failCronRun(kv, id, 'KV outage in listSources');
  const log = await getCronLog(kv);
  check('an explicit failure still gets a completed_at (it DID finish — just badly)', log[0].completed_at !== null);
  check('the real error message is captured', log[0].error === 'KV outage in listSources');
  check('a failed run has no result summary', log[0].result === null);
}

// =======================================================================
// Log rotation — capped at a bounded size, never grows unbounded
// =======================================================================
{
  const kv = makeFakeKv();
  for (let i = 0; i < 35; i++) {
    const id = await startCronRun(kv, 'retention-cleanup');
    await completeCronRun(kv, id, { ok: true });
  }
  const log = await getCronLog(kv);
  check('the log is capped at MAX_LOG_ENTRIES (30), not growing unbounded across many runs', log.length === 30);
}

// =======================================================================
// Best-effort — never throws, degrades cleanly
// =======================================================================
{
  check('startCronRun with no kv at all -> null, no throw', await startCronRun(null, 'channel-refresh') === null);
  await completeCronRun(null, 'some-id', { ok: true }); // must not throw
  await failCronRun(null, 'some-id', 'error'); // must not throw
  check('null kv throughout never throws', true);
}

{
  const brokenKv = { async get() { throw new Error('KV read failed'); }, async put() { throw new Error('KV write failed'); } };
  const id = await startCronRun(brokenKv, 'channel-refresh');
  check('a KV read/write failure during start -> no throw (id may be null or set, but never crashes the caller)', true);
  await completeCronRun(brokenKv, id, { ok: true }); // must not throw
  check('a KV failure during completion never throws either', true);
}

{
  const kv = makeFakeKv();
  await kv.put('cron_log', 'not valid json{{{');
  const log = await getCronLog(kv);
  check('corrupted stored JSON -> starts fresh with an empty array, not a throw', Array.isArray(log) && log.length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
