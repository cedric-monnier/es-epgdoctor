// Cédric's explicit request: "notre écran doit fonctionner avec un
// import CSV. cet import est soit composé que de nb par jours d'ad
// breaks (version initiale de fichiers que j'ai déjà) ou de fichiers
// détaillés avec la liste complète des ads break (fichier que nous
// testons nous-même pour avancer)". This tests the single unified
// import route (handleImportAdLoadAuto, /channel-ad-load-import) end
// to end: it must recognize which of the two real file shapes was
// uploaded and persist it correctly, and the daily "Ad Load Profile"
// card must merge break-level data in wherever it exists rather than
// only ever showing the daily-aggregate numbers.

import { readFileSync } from 'fs';
import { handleImportAdLoadAuto, handleGetAdLoad } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const breaksCsv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');
const dailyCsv = 'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n' +
  '2026-08-01,100,13750,4.29,03:49:10\n' +
  '2026-08-02,120,16500,5.00,04:35:00\n';

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };

// A fake D1 backing all three tables at once — real enough round trip
// (insert via the exact same SQL the real upsert functions issue,
// read back via the exact same SELECT the real getters issue) so the
// merge logic in buildAdLoadResponsePayload is genuinely exercised,
// not just assumed.
function makeFakeD1() {
  const daily = new Map(); // key: channel_id|date
  const breaks = new Map(); // key: channel_id|break_start
  return {
    _daily: daily,
    _breaks: breaks,
    prepare(sql) {
      const isDailyUpsert = /INSERT INTO ad_load_daily/i.test(sql);
      const isDailySelect = /SELECT date, avails_number, avails_duration_s FROM ad_load_daily/i.test(sql);
      const isBreaksUpsert = /INSERT INTO ad_load_breaks/i.test(sql);
      const isBreaksSelectAll = /SELECT date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id FROM ad_load_breaks WHERE channel_id = \?\s*ORDER/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isDailyUpsert) {
                const [channelId, channelUuid, date, availsNumber, availsDurationS, importedAt] = args;
                daily.set(channelId + '|' + date, { channel_id: channelId, channel_uuid: channelUuid, date, avails_number: availsNumber, avails_duration_s: availsDurationS, imported_at: importedAt });
              }
              if (isBreaksUpsert) {
                const [channelId, channelUuid, date, breakStart, breakDurationS, availsNumber, breakName, stableId, okastBreakId, importedAt] = args;
                const existing = breaks.get(channelId + '|' + breakStart);
                breaks.set(channelId + '|' + breakStart, {
                  channel_id: channelId, channel_uuid: channelUuid, date, break_start: breakStart, break_duration_s: breakDurationS,
                  avails_number: availsNumber, break_name: breakName,
                  stable_id: existing ? existing.stable_id : stableId,
                  okast_break_id: okastBreakId ?? (existing ? existing.okast_break_id : null),
                  imported_at: importedAt,
                });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isDailySelect) {
                const [channelId] = args;
                const rows = [...daily.values()].filter((r) => r.channel_id === channelId).sort((a, b) => a.date.localeCompare(b.date));
                return { results: rows.map(({ date, avails_number, avails_duration_s }) => ({ date, avails_number, avails_duration_s })) };
              }
              if (isBreaksSelectAll) {
                const [channelId] = args;
                const rows = [...breaks.values()].filter((r) => r.channel_id === channelId).sort((a, b) => a.break_start.localeCompare(b.break_start));
                return { results: rows.map(({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id }) => ({ date, break_start, break_duration_s, avails_number, break_name, stable_id, okast_break_id })) };
              }
              return { results: [] };
            },
          };
        },
      };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

// =======================================================================
// Format detection + correct delegation
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('a real daily-aggregate file -> detected as "daily"', res.status === 200 && body.detected_format === 'daily');
  check('persisted to ad_load_daily, not ad_load_breaks', env.DB._daily.size === 2 && env.DB._breaks.size === 0);
  check('the response already carries computed stats (no second round trip needed)', body.stats && body.stats.period.days === 2);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('a real break-level file -> detected as "breaks"', res.status === 200 && body.detected_format === 'breaks');
  check('persisted to ad_load_breaks, not ad_load_daily', env.DB._breaks.size > 500 && env.DB._daily.size === 0);
  check('the response ALSO carries computed daily stats, derived entirely from the breaks just imported', body.stats && body.stats.period.days === 14);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: 'foo,bar\n1,2\n' }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('an unrecognized file -> 400 with a clear "format not recognized" message, not a silent misparse', res.status === 400 && body.error.includes('non reconnu'));
  check('the response echoes back what header WAS found, so the mismatch is diagnosable', body.error.includes('foo,bar'));
}

// =======================================================================
// Access control — same as every other Ad Load route
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const forbidden = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chanForbidden', csv: dailyCsv }) }, env, restrictedAuth);
  check('forbidden channel -> 403', forbidden.status === 403);
  check('nothing written for a forbidden channel', env.DB._daily.size === 0);

  const missingChannelId = await handleImportAdLoadAuto({ json: async () => ({ csv: dailyCsv }) }, env, unrestrictedAuth);
  check('missing channel_id -> 400', missingChannelId.status === 400);

  const missingCsv = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1' }) }, env, unrestrictedAuth);
  check('missing csv -> 400', missingCsv.status === 400);

  const badJson = await handleImportAdLoadAuto({ json: async () => { throw new Error('bad'); } }, env, unrestrictedAuth);
  check('invalid JSON body -> 400', badJson.status === 400);
}

// =======================================================================
// The actual point: daily stats MERGE break-level data in, exactly
// Cédric's real scenario (daily-aggregate files for most history,
// break-level detail for a subset of dates)
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  // Real daily-aggregate history for Aug 1-2.
  await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  // Break-level detail arrives LATER for Aug 2 specifically (a more precise re-measurement of a day already covered by the daily file).
  const breaksForAug2 = 'date,break_start,break_duration_s,adbreaks_number\n' +
    '2026-08-02,2026-08-02T10:00:00.000Z,60,5\n' +
    '2026-08-02,2026-08-02T20:00:00.000Z,90,7\n';
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksForAug2 }) }, env, unrestrictedAuth);
  const body = await res.json();

  check('period now spans BOTH the original daily-only date (Aug 1) and the break-covered one (Aug 2) — merged, not replaced', body.stats.period.start === '2026-08-01' && body.stats.period.end === '2026-08-02');

  const aug2Series = body.stats.series.find((s) => s.date === '2026-08-02');
  check('Aug 2 now reflects the PRECISE break-derived total (5+7=12 avails), not the original daily-aggregate figure (120)', aug2Series.avails_number === 12);

  const aug1Series = body.stats.series.find((s) => s.date === '2026-08-01');
  check('Aug 1 still reflects the original daily-aggregate figure (100) — never touched by an import that only covered Aug 2', aug1Series.avails_number === 100);
}

{
  // Same merge behavior confirmed via the plain GET route too, not just right after an import.
  const env = { DB: makeFakeD1() };
  await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: 'date,break_start,break_duration_s,adbreaks_number\n2026-08-02,2026-08-02T10:00:00.000Z,60,5\n2026-08-02,2026-08-02T20:00:00.000Z,90,7\n' }) }, env, unrestrictedAuth);

  const res = await handleGetAdLoad({}, env, new URL('http://x/channel-ad-load?channel_id=chan1'), unrestrictedAuth);
  const body = await res.json();
  const aug2 = body.stats.series.find((s) => s.date === '2026-08-02');
  check('GET (not just the import response) also reflects the merged, break-preferred numbers for Aug 2', aug2.avails_number === 12);
}


// =======================================================================
// The real bug Cedric hit: a genuine Ina 70 export
// (fixtures/ad_break_scte_report-real-ina70-2026-08-01-2026-08-25.csv,
// 2617 rows, the real OKAST column shape) sent through the FULL
// unified import route end to end -- not just detectAdLoadCsvFormat or
// parseAdLoadBreaksCsv in isolation, which both already worked
// individually and hid the real bug (detectAdLoadCsvFormat's own
// routing check hadn't been updated to recognize the real format's
// header, so a genuine file silently fell through to the daily-import
// branch and failed there with "aucune ligne exploitable").
// =======================================================================
{
  const realCsv = readFileSync(new URL('../fixtures/ad_break_scte_report-real-ina70-2026-08-01-2026-08-25.csv', import.meta.url), 'utf8');
  const env = { DB: makeFakeD1() };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'INA70', csv: realCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('the real Ina 70 export imports successfully through the full unified route — this exact request is what failed with "aucune ligne exploitable" before the fix', res.status === 200);
  check('it is correctly detected as “breaks”, not misrouted to “daily”', body.detected_format === 'breaks');
  check('all 2617 real rows are imported, not zero', body.imported === 2617);
  check('every row landed in ad_load_breaks, none in ad_load_daily (confirms real persistence, not just a successful-looking response)', env.DB._breaks.size === 2617 && env.DB._daily.size === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
