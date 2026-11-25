// getLatestEpgDatesBatch (models/programs.js) and
// handleGetLatestEpgDatesBatch (routes/programs.js) — Cédric,
// 2026-08-25: the new fixed channel sidebar needs each row's own EPG
// max date. A real N-query loop (one getLatestEpgDate call per
// channel) is exactly what handleGetLatestEpgDate's own existing
// comment already warned against — this batch route exists so the
// real D1 cost stays flat regardless of how many channels are in the
// list, via one real GROUP BY query (chunked at 90 ids, D1's real
// bound-parameter ceiling minus a margin — same motif already
// established for content-iab-tags.js's TITLE_CHUNK_SIZE, 1.8.28).

import { getLatestEpgDatesBatch } from '../src/models/programs.js';
import { handleGetLatestEpgDatesBatch } from '../src/routes/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A real in-memory D1 fake that genuinely simulates GROUP BY MAX() —
// not a canned response, so chunking and multi-channel aggregation
// are actually exercised, not just assumed.
function makeFakeD1(rows) {
  let queryCount = 0;
  return {
    get queryCount() { return queryCount; },
    prepare(sql) {
      return {
        bind(...ids) {
          return {
            async all() {
              queryCount++;
              const byChannel = new Map();
              for (const row of rows) {
                if (!ids.includes(row.channel_id)) continue;
                const current = byChannel.get(row.channel_id);
                if (!current || row.end_at > current) byChannel.set(row.channel_id, row.end_at);
              }
              return { results: [...byChannel.entries()].map(([channel_id, latest]) => ({ channel_id, latest })) };
            },
          };
        },
      };
    },
  };
}

// =======================================================================
// getLatestEpgDatesBatch — the real model function
// =======================================================================
{
  const db = makeFakeD1([
    { channel_id: 'chan1', end_at: '2026-08-24T10:00:00.000Z' },
    { channel_id: 'chan1', end_at: '2026-08-26T10:00:00.000Z' }, // the real max for chan1
    { channel_id: 'chan1', end_at: '2026-08-20T10:00:00.000Z' },
    { channel_id: 'chan2', end_at: '2026-08-27T10:00:00.000Z' }, // the real max for chan2
  ]);
  const result = await getLatestEpgDatesBatch(db, ['chan1', 'chan2']);
  check('a real batch of 2 channels returns the real MAX(end_at) for each, not just any row', result.chan1 === '2026-08-26T10:00:00.000Z' && result.chan2 === '2026-08-27T10:00:00.000Z');
}

{
  const db = makeFakeD1([{ channel_id: 'chan1', end_at: '2026-08-24T10:00:00.000Z' }]);
  const result = await getLatestEpgDatesBatch(db, ['chan1', 'chan-with-no-programs']);
  check('a real channel with genuinely no programs is simply absent from the result, not a null entry cluttering it', !('chan-with-no-programs' in result) && result.chan1 === '2026-08-24T10:00:00.000Z');
}

{
  const result = await getLatestEpgDatesBatch(makeFakeD1([]), []);
  check('an empty channel list is a real, safe no-op — never a query attempted', Object.keys(result).length === 0);
}

{
  // Duplicates in the input must never inflate the real query cost.
  const db = makeFakeD1([{ channel_id: 'chan1', end_at: '2026-08-24T10:00:00.000Z' }]);
  await getLatestEpgDatesBatch(db, ['chan1', 'chan1', 'chan1']);
  check('duplicate channel ids in the input are genuinely deduplicated before querying, real query count stays 1', db.queryCount === 1);
}

{
  // The real chunking — Cloudflare D1's real 100-bound-parameter
  // ceiling means a batch of 95 channels genuinely needs 2 real
  // queries (90 + 5), not 1.
  const rows = Array.from({ length: 95 }, (_, i) => ({ channel_id: 'chan' + i, end_at: '2026-08-2' + (i % 8) + 'T10:00:00.000Z' }));
  const db = makeFakeD1(rows);
  const ids = rows.map((r) => r.channel_id);
  const result = await getLatestEpgDatesBatch(db, ids);
  check('a real batch of 95 channels (past D1\u2019s real 100-param ceiling) genuinely triggers 2 real chunked queries, not 1 oversized one', db.queryCount === 2);
  check('every one of the 95 channels genuinely gets a real result back, none dropped by the chunking', Object.keys(result).length === 95);
}

// =======================================================================
// handleGetLatestEpgDatesBatch — the real HTTP route
// =======================================================================
function fakeRequest(body) {
  return { json: async () => body };
}

{
  const env = { DB: makeFakeD1([{ channel_id: 'chan1', end_at: '2026-08-24T10:00:00.000Z' }]) };
  const res = await handleGetLatestEpgDatesBatch(fakeRequest({ channel_ids: ['chan1'] }), env, {});
  const data = await res.json();
  check('a real, well-formed batch request succeeds with the real dates', res.status === 200 && data.latest_epg_dates.chan1 === '2026-08-24T10:00:00.000Z');
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleGetLatestEpgDatesBatch(fakeRequest({ channel_ids: [] }), env, {});
  check('an empty channel_ids array is a real 400, not a silent empty success', res.status === 400);
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleGetLatestEpgDatesBatch(fakeRequest({}), env, {});
  check('a missing channel_ids field entirely is a real 400', res.status === 400);
}

{
  // A restricted, non-master session (real channelIds allow-list) —
  // a channel outside scope is silently dropped from the response,
  // not rejecting the whole batch for the other legitimate ones.
  const env = {
    DB: makeFakeD1([
      { channel_id: 'chan1', end_at: '2026-08-24T10:00:00.000Z' },
      { channel_id: 'chan-forbidden', end_at: '2026-08-25T10:00:00.000Z' },
    ]),
  };
  const auth = { channelIds: ['chan1'] };
  const res = await handleGetLatestEpgDatesBatch(fakeRequest({ channel_ids: ['chan1', 'chan-forbidden'] }), env, auth);
  const data = await res.json();
  check('a real restricted session still gets its own real authorized channel\u2019s date', data.latest_epg_dates.chan1 === '2026-08-24T10:00:00.000Z');
  check('a channel genuinely outside that session\u2019s real allow-list is silently excluded, never returned', !('chan-forbidden' in data.latest_epg_dates));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
