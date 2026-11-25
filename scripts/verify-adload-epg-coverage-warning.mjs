// Cédric's exact question: "l'import vérifie bien à ne pas créer de
// doublons ni de data sur des jours que l'on n'a pas en dans D1 pour
// la chaine?" — the duplicate half was already true (upsert on the
// right composite key, tested elsewhere); the SECOND half was a real
// gap: nothing previously checked whether the channel being imported
// into actually had any EPG program history in D1 for the same
// period. checkEpgCoverageWarning (routes/adload.js) closes that gap
// as a WARNING (not a hard block — importing ad-load data ahead of a
// channel's first EPG check is legitimate), surfaced on every import
// route, not just the unified one.

import { readFileSync } from 'fs';
import {
  handleImportAdLoadAuto,
  handleImportAdLoad,
  handleImportAdLoadHourly,
  handleImportAdLoadBreaks,
} from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const breaksCsv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');
const dailyCsv = 'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n2026-08-01,100,13750,4.29,03:49:10\n';
const hourlyCsv = 'date,hour,adbreaks_number,adbreaks_duration_s\n2026-08-01,20,9,1235\n';

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

// fakePrograms: array of {channel_id, start_at, end_at} — a real EPG
// presence check, not just a stubbed always-true/always-false.
// programsQueryThrows: simulates a broken `programs` table, to prove
// the guard degrades to "no warning" rather than failing the import.
function makeFakeD1(fakePrograms, programsQueryThrows) {
  const daily = new Map();
  const hourly = new Map();
  const breaks = new Map();
  return {
    prepare(sql) {
      const isProgramsSelect = /SELECT title, subtitle, description, category/.test(sql);
      const isDailyUpsert = /INSERT INTO ad_load_daily/i.test(sql);
      const isHourlyUpsert = /INSERT INTO ad_load_hourly/i.test(sql);
      const isBreaksUpsert = /INSERT INTO ad_load_breaks/i.test(sql);
      const isDailySelect = /SELECT date, avails_number, avails_duration_s FROM ad_load_daily/i.test(sql);
      const isBreaksSelectAll = /SELECT date, break_start, break_duration_s, avails_number FROM ad_load_breaks WHERE channel_id = \?\s*ORDER/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isDailyUpsert) {
                const [channelId, date] = args;
                daily.set(channelId + '|' + date, true);
              }
              if (isHourlyUpsert) {
                const [channelId, date, hour] = args;
                hourly.set(channelId + '|' + date + '|' + hour, true);
              }
              if (isBreaksUpsert) {
                const [channelId, , breakStart] = args;
                breaks.set(channelId + '|' + breakStart, true);
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isProgramsSelect) {
                if (programsQueryThrows) throw new Error('D1_ERROR: no such table: programs: SQLITE_ERROR');
                const [channelId, sinceIso, untilIso] = args;
                const matches = (fakePrograms || []).filter((p) => p.channel_id === channelId && p.end_at > sinceIso && p.start_at < untilIso);
                return { results: matches.slice(0, 1) };
              }
              if (isDailySelect) return { results: [] };
              if (isBreaksSelectAll) return { results: [] };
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
// The unified route (/channel-ad-load-import) — every format
// =======================================================================
{
  const env = { DB: makeFakeD1([]) }; // zero EPG programs anywhere
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('import still SUCCEEDS despite no EPG coverage — this is a warning, not a hard block', res.status === 200);
  check('a clear warning names the real problem (no EPG history for this channel/period)', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
  check('the warning includes the actual date range that was checked', body.warnings.some((w) => w.includes('2026-08-10') && w.includes('2026-08-23')));
}

{
  // Same file, but this time the channel DOES have at least one real EPG program somewhere inside the covered period.
  const fakePrograms = [{ channel_id: 'chan1', start_at: '2026-08-15T10:00:00.000Z', end_at: '2026-08-15T10:30:00.000Z' }];
  const env = { DB: makeFakeD1(fakePrograms) };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('real EPG coverage exists for the period -> no coverage warning at all', !body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

{
  // The channel has SOME EPG history, but for a completely different, non-overlapping period — must still warn.
  const fakePrograms = [{ channel_id: 'chan1', start_at: '2020-01-01T10:00:00.000Z', end_at: '2020-01-01T10:30:00.000Z' }];
  const env = { DB: makeFakeD1(fakePrograms) };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('EPG history exists for the channel but NOT for the imported period -> still warns (checked by DATE RANGE, not just channel existence)', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

{
  // A DIFFERENT channel has EPG coverage for the exact same dates — must never leak across channels.
  const fakePrograms = [{ channel_id: 'chan-other', start_at: '2026-08-15T10:00:00.000Z', end_at: '2026-08-15T10:30:00.000Z' }];
  const env = { DB: makeFakeD1(fakePrograms) };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('another channel\u2019s EPG coverage never counts for THIS channel_id — the exact "wrong channel" mistake this guard exists to catch', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

// =======================================================================
// A broken `programs` table must never block the ad-load import itself
// =======================================================================
{
  const env = { DB: makeFakeD1([], true) }; // programs query throws
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('a broken programs table does NOT fail the ad-load import — best-effort, the import is the actual point of the request', res.status === 200);
  check('no coverage warning is fabricated when the check itself could not run', !body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

// =======================================================================
// Daily-format detection through the unified route also gets the guard
// =======================================================================
{
  const env = { DB: makeFakeD1([]) };
  const res = await handleImportAdLoadAuto({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('a daily-aggregate import with no EPG coverage also warns', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

// =======================================================================
// Every format-specific route (not just the unified one) carries the
// same guard — Cédric's own report ("notre écran doit fonctionner")
// implies every path into these tables should behave consistently
// =======================================================================
{
  const env = { DB: makeFakeD1([]) };
  const res = await handleImportAdLoad({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('handleImportAdLoad (the format-specific daily route) also carries the guard', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chan1', csv: hourlyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('handleImportAdLoadHourly (the format-specific hourly route) also carries the guard', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('handleImportAdLoadBreaks (the format-specific breaks route) also carries the guard', body.warnings.some((w) => w.includes('Aucune diffusion EPG connue')));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
