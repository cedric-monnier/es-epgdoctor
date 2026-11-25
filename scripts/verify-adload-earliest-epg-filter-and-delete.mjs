// Two related requests from Cédric in the same message:
// 1. "revois aussi l'import: ca ne sert à rien d'importer des données
//    ads qui sont antérieures aux premiers evenemnts EPG en base" —
//    tested via filterRowsBeforeEarliestEpg (lib/adload.js) and its
//    wiring into every import route.
// 2. "ajouter un bouton pour supprimer ttes les données ads importées
//    sur une chaine" — tested via DELETE /channel-ad-load and
//    deleteAllAdLoadForChannel (models/adload.js).

import { filterRowsBeforeEarliestEpg } from '../src/lib/adload.js';
import { handleImportAdLoadAuto, handleDeleteAdLoad } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// filterRowsBeforeEarliestEpg — pure function, no DB
// =======================================================================
{
  const rows = [
    { date: '2026-07-28', avails_number: 5 },
    { date: '2026-07-30', avails_number: 6 },
    { date: '2026-08-01', avails_number: 7 },
    { date: '2026-08-05', avails_number: 8 },
  ];
  const { kept, skipped } = filterRowsBeforeEarliestEpg(rows, 'date', '2026-08-01T10:00:00.000Z');
  check('rows strictly before the earliest EPG date are dropped', skipped === 2);
  check('a row on the SAME calendar day as the earliest EPG program is KEPT (day-granularity, not exact timestamp — the EPG program starts at 10:00, this row is still the same day)', kept.some((r) => r.date === '2026-08-01'));
  check('rows on/after the earliest EPG date are all kept, in original order', kept.map((r) => r.date).join(',') === '2026-08-01,2026-08-05');
}

{
  const rows = [{ date: '2026-08-01' }];
  check('no earliest EPG date known (null) -> nothing filtered, everything kept', filterRowsBeforeEarliestEpg(rows, 'date', null).kept.length === 1);
  check('...skipped is 0 in that case, not undefined', filterRowsBeforeEarliestEpg(rows, 'date', null).skipped === 0);
}

{
  const rows = [{ break_start: '2026-08-01T05:00:00.000Z' }, { break_start: '2026-07-15T05:00:00.000Z' }];
  const { kept, skipped } = filterRowsBeforeEarliestEpg(rows, 'break_start', '2026-08-01T00:00:00.000Z');
  check('works identically for break rows (break_start as the date key), not just daily/hourly rows', skipped === 1 && kept.length === 1);
}

{
  const rowWithoutDate = [{ avails_number: 5 }]; // malformed row, no date field at all
  const { kept, skipped } = filterRowsBeforeEarliestEpg(rowWithoutDate, 'date', '2026-08-01T00:00:00.000Z');
  check('a row with no usable date of its own is kept, not silently dropped — that\u2019s a different problem for the parser\u2019s own warnings to flag, not this filter\u2019s job', kept.length === 1 && skipped === 0);
}

{
  check('empty/null rows array -> no throw, empty kept', filterRowsBeforeEarliestEpg([], 'date', '2026-08-01').kept.length === 0);
  check('null rows -> no throw', filterRowsBeforeEarliestEpg(null, 'date', '2026-08-01').kept.length === 0);
}

// =======================================================================
// End-to-end through the unified import route
// =======================================================================

function makeFakeD1(earliestEpgIso) {
  const daily = new Map();
  return {
    daily,
    prepare(sql) {
      const isEarliestQuery = /SELECT MIN\(start_at\)/.test(sql);
      const isDailyUpsert = /INSERT INTO ad_load_daily/i.test(sql);
      const isDailySelect = /SELECT date, avails_number, avails_duration_s FROM ad_load_daily/i.test(sql);
      const stmt = {
        async run() {
          if (isDailyUpsert) return { meta: { changes: 1 } };
          return { meta: { changes: 0 } };
        },
        async all() {
          if (isEarliestQuery) return { results: [{ earliest: earliestEpgIso }] };
          if (isDailySelect) return { results: [] };
          return { results: [] };
        },
      };
      return { ...stmt, bind: () => stmt };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const dailyCsv = 'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n' +
  '2026-07-15,80,10000,3.5,02:46:40\n' + // before the channel's earliest EPG (2026-08-01) -> must be filtered
  '2026-08-01,100,13750,4.29,03:49:10\n' + // same day as earliest EPG -> kept
  '2026-08-02,120,16500,5.00,04:35:00\n'; // after -> kept

{
  const env = { DB: makeFakeD1('2026-08-01T10:00:00.000Z') };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('import succeeds', res.status === 200);
  check('only the 2 rows on/after the earliest EPG date are actually imported (not all 3 in the file)', body.imported === 2);
  check('a warning explains what was skipped and why, naming the actual date', body.warnings.some((w) => w.includes('1 ligne') && w.includes('2026-08-01') && w.includes('EPG')));
}

{
  // A channel with NO EPG history at all yet -> nothing filtered, every row imported.
  const env = { DB: makeFakeD1(null) };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('a brand-new channel (no EPG history yet) -> ALL 3 rows imported, nothing filtered', body.imported === 3);
  check('no ROW-FILTERING warning appears when there was nothing to filter against (a separate, pre-existing "no EPG coverage at all" warning may still legitimately fire here — that\u2019s a different signal, not what this test checks)', !body.warnings.some((w) => w.includes('ignorée')));
}

{
  // Every row in the file predates the channel's earliest EPG program -> a clear error, nothing imported.
  const allOldCsv = 'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n' +
    '2026-01-01,50,5000,2,01:23:20\n' +
    '2026-01-02,60,6000,2,01:40:00\n';
  const env = { DB: makeFakeD1('2026-08-01T00:00:00.000Z') };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: allOldCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('every row predates the earliest EPG date -> 400, not a silent "0 rows imported" success', res.status === 400);
  check('the error clearly explains nothing was importable', body.error.includes('rien à importer') || body.error.includes('antérieures'));
}

// =======================================================================
// DELETE /channel-ad-load — the "start over" button
// =======================================================================
{
  const deletedCounts = {};
  const env = {
    DB: {
      prepare(sql) {
        const table = ['ad_load_daily', 'ad_load_hourly', 'ad_load_breaks'].find((t) => sql.includes(t));
        return {
          bind: () => ({
            async run() {
              deletedCounts[table] = (deletedCounts[table] || 0) + 1;
              return { meta: { changes: table === 'ad_load_daily' ? 12 : table === 'ad_load_hourly' ? 5 : 850 } };
            },
          }),
        };
      },
    },
  };
  const url = new URL('http://x/channel-ad-load?channel_id=chan1');
  const res = await handleDeleteAdLoad({ url: url.toString() }, env, unrestrictedAuth);
  const body = await res.json();
  check('200', res.status === 200);
  check('all three tables were actually targeted for deletion, not just one', deletedCounts.ad_load_daily === 1 && deletedCounts.ad_load_hourly === 1 && deletedCounts.ad_load_breaks === 1);
  check('the response reports real per-table counts, an honest confirmation rather than a bare "done"', body.deleted.daily === 12 && body.deleted.hourly === 5 && body.deleted.breaks === 850);
}

{
  const env = { DB: { prepare: () => ({ bind: () => ({ async run() { return { meta: { changes: 0 } }; } }) }) } };
  const url = new URL('http://x/channel-ad-load');
  const res = await handleDeleteAdLoad({ url: url.toString() }, env, unrestrictedAuth);
  check('missing channel_id -> 400', res.status === 400);
}

{
  // Access control gate lives in index.js's own dispatch (same convention as deleteSource) — confirm it's actually there.
  const { readFileSync } = await import('fs');
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const blockIdx = indexSrc.indexOf("'/channel-ad-load' && request.method === 'DELETE'");
  const nearbyBlock = indexSrc.slice(blockIdx, blockIdx + 200);
  check('DELETE /channel-ad-load is gated on auth.isMaster in index.js, same as deleteSource', nearbyBlock.includes('auth.isMaster'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
