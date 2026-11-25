// Reproduces Cédric's exact bug report: "D1_ERROR: no such table:
// ad_load_breaks: SQLITE_ERROR". Root cause: migrations/0006_ad_load_breaks.sql
// existed in the delivered code but was never actually run against
// the real D1 instance — a migration shipped but not applied, the
// SAME class of problem previously diagnosed as "no such column" (see
// models/programs.js's own history). explainD1SchemaError (lib/http.js)
// centralizes the fix so every D1 call site benefits, not just the one
// that happened to get hit first.

import { readFileSync } from 'fs';
import { explainD1SchemaError } from '../src/lib/http.js';
import {
  handleImportAdLoadBreaks,
  handleGetAdLoadBreaks,
  handleImportAdLoadHourly,
  handleGetAdLoadHourly,
  handleImportAdLoad,
  handleGetAdLoad,
} from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const breaksCsv = readFileSync(new URL('../fixtures/ad-load-breaks-sample.csv', import.meta.url), 'utf8');
const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

function makeBrokenD1(tableName) {
  const throwSchemaError = () => {
    throw new Error('D1_ERROR: no such table: ' + tableName + ': SQLITE_ERROR');
  };
  return {
    prepare() {
      return {
        bind() {
          return {
            async run() {
              throwSchemaError();
            },
            async all() {
              throwSchemaError();
            },
          };
        },
      };
    },
    async batch() {
      throwSchemaError();
    },
  };
}

// =======================================================================
// explainD1SchemaError itself
// =======================================================================
{
  const tableErr = new Error('D1_ERROR: no such table: ad_load_breaks: SQLITE_ERROR');
  const explained = explainD1SchemaError(tableErr);
  check('"no such table" is recognized as a schema-desync error', explained.message.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));
  check('the original raw SQLITE_ERROR text is preserved inside the actionable message, not discarded', explained.message.includes('no such table: ad_load_breaks'));
  check('names the exact wrangler command to run, not just "run a migration"', explained.message.includes('wrangler d1 execute') && explained.message.includes('--remote'));

  const columnErr = new Error('D1_ERROR: no such column: has_error: SQLITE_ERROR');
  check('"no such column" (the original diagnosed case) is STILL recognized after generalizing to also cover tables', explainD1SchemaError(columnErr).message.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));

  const unrelatedErr = new Error('UNIQUE constraint failed: sources.url');
  check('an UNRELATED D1 error is passed through completely unchanged, not misdiagnosed as a schema issue', explainD1SchemaError(unrelatedErr) === unrelatedErr);
}

// =======================================================================
// End-to-end: the exact route Cédric actually hit
// =======================================================================
{
  const env = { DB: makeBrokenD1('ad_load_breaks') };
  const res = await handleImportAdLoadBreaks({ json: async () => ({ channel_id: 'chan1', csv: breaksCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('import: 500, not an unhandled crash', res.status === 500);
  check('import: the actionable message reaches the response, not the raw SQLITE_ERROR alone', body.error.includes('Migration(s) pas encore appliqu\u00e9e(s)'));
}

{
  const env = { DB: makeBrokenD1('ad_load_breaks') };
  const url = new URL('http://x/channel-ad-load-breaks?channel_id=chan1&since=2026-08-10T00:00:00.000Z&until=2026-08-24T00:00:00.000Z');
  const res = await handleGetAdLoadBreaks({}, env, url, unrestrictedAuth);
  const body = await res.json();
  check('get: a missing table on READ also surfaces the actionable message, not an unhandled exception (this path had NO try/catch at all before the fix)', res.status === 500 && body.error.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));
}

// =======================================================================
// Same protection extended to the daily and hourly Ad Load routes —
// not just the one Cédric happened to hit first
// =======================================================================
{
  const env = { DB: makeBrokenD1('ad_load_hourly') };
  const res = await handleImportAdLoadHourly({ json: async () => ({ channel_id: 'chan1', csv: 'date,hour,adbreaks_number,adbreaks_duration_s\n2026-08-17,5,2,300\n' }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('hourly import: also protected', res.status === 500 && body.error.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));

  const getUrl = new URL('http://x/channel-ad-load-hourly?channel_id=chan1&week_start=2026-08-17');
  const getRes = await handleGetAdLoadHourly({}, env, getUrl, unrestrictedAuth);
  const getBody = await getRes.json();
  check('hourly get: also protected (previously unguarded entirely)', getRes.status === 500 && getBody.error.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));
}

{
  const env = { DB: makeBrokenD1('ad_load_daily') };
  const dailyCsv = 'date,adbreaks_number,adbreaks_global_duration_s,adbreaks_minutes_per_hour,adbreaks_global_duration_time\n2026-08-17,10,1000,1,00:16:40\n';
  const res = await handleImportAdLoad({ json: async () => ({ channel_id: 'chan1', csv: dailyCsv }) }, env, unrestrictedAuth);
  const body = await res.json();
  check('daily import: also protected', res.status === 500 && body.error.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));

  const getUrl = new URL('http://x/channel-ad-load?channel_id=chan1');
  const getRes = await handleGetAdLoad({}, env, getUrl, unrestrictedAuth);
  const getBody = await getRes.json();
  check('daily get: also protected (previously unguarded entirely — buildAdLoadResponsePayload had no try/catch around it)', getRes.status === 500 && getBody.error.includes('Sch\u00e9ma D1 d\u00e9synchronis\u00e9'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
