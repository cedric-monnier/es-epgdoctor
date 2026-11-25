// GET /channel-ad-epg-crossref — Cédric's request: the "EPG × charge
// publicitaire" widget should navigate through time (past/future)
// like every other Ads-tab widget, rather than always showing the
// channel's whole merged ad-load history at once. This is a SEPARATE
// function from buildAdLoadResponsePayload (which still feeds the
// main "Ad Load Profile" card, unscoped, unchanged) — tests the
// week-scoping, the "always 7 EPG days even with sparse ad-load
// data" behavior (the whole point of being able to browse into a
// future week where EPG exists but nothing's been imported yet),
// and that stats never get a fabricated zero for a day with no real
// ad-load row.

import { handleGetAdEpgCrossRef } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-ad-epg-crossref');
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

function makeFakeD1({ dailyRows = [], breakRows = [], programRows = [] } = {}) {
  return {
    prepare(sql) {
      const isDailySelect = /FROM ad_load_daily/i.test(sql);
      const isBreaksSelect = /FROM ad_load_breaks/i.test(sql);
      const isProgramsSelect = /SELECT title, subtitle, description, category/i.test(sql);
      // queryProgramsInRange now runs TWO real queries in parallel
      // (identity-based dedup for program_id-having rows, plus the
      // original exact-slot fallback for rows without one — see
      // models/programs.js, 2026-08-25). This mock's programRows carry
      // no program_id, so only the fallback (program_id IS NULL) path
      // should ever see them; the identity path must see none, or
      // this mock would double every program row.
      const isIdentityProgramsSelect = isProgramsSelect && /program_id IS NOT NULL/i.test(sql);
      const stmt = {
        async all() {
          if (isDailySelect) return { results: dailyRows };
          if (isBreaksSelect) return { results: breakRows };
          if (isIdentityProgramsSelect) return { results: [] };
          if (isProgramsSelect) return { results: programRows };
          return { results: [] };
        },
        async run() { return { meta: { changes: 0 } }; },
      };
      return { ...stmt, bind: () => stmt };
    },
  };
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'] };

// =======================================================================
// Validation and access control
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const missingParams = await handleGetAdEpgCrossRef({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('missing week_start -> 400', missingParams.status === 400);

  const forbidden = await handleGetAdEpgCrossRef({}, env, fakeUrl({ channel_id: 'chanForbidden', week_start: '2026-08-17' }), restrictedAuth);
  check('a channel outside the restricted auth\u2019s allowlist -> 403', forbidden.status === 403);
}

// =======================================================================
// Always 7 EPG days, even with sparse (or zero) ad-load data — the
// whole point of being able to navigate to a future week
// =======================================================================
{
  const env = {
    DB: makeFakeD1({
      dailyRows: [{ date: '2026-08-18', avails_number: 100, avails_duration_s: 13000 }], // Tuesday only
      programRows: [{ title: 'X', start_at: '2026-08-17T10:00:00.000Z', end_at: '2026-08-17T10:30:00.000Z', category: '[]' }], // Monday only
    }),
  };
  const res = await handleGetAdEpgCrossRef({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-17' }), unrestrictedAuth);
  const body = await res.json();

  check('200', res.status === 200);
  check('epg_daily always covers all 7 days of the requested week', body.epg_daily.length === 7);
  check('epg_daily includes Monday with its real EPG data, even with zero ad-load that day', body.epg_daily.find((d) => d.date === '2026-08-17').program_count === 1);
  check('epg_daily includes Sunday too — the week\u2019s LAST day, easy to get an off-by-one on', body.epg_daily.some((d) => d.date === '2026-08-23'));

  check('stats.series only contains the ONE day that actually has ad-load data — never a fabricated zero for the other 6', body.stats.series.length === 1 && body.stats.series[0].date === '2026-08-18');
  check('the real ad-load value for that one day is untouched', body.stats.series[0].avails_number === 100);
}

// =======================================================================
// A future week with EPG but genuinely zero ad-load data at all —
// epg_daily still returns 7 days, stats itself is null (nothing to compute)
// =======================================================================
{
  const env = {
    DB: makeFakeD1({
      programRows: [{ title: 'Future show', start_at: '2026-09-01T10:00:00.000Z', end_at: '2026-09-01T10:30:00.000Z', category: '[]' }],
    }),
  };
  const res = await handleGetAdEpgCrossRef({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-09-01' }), unrestrictedAuth);
  const body = await res.json();
  check('a future week with EPG but zero ad-load imports -> still 200 with a real 7-day epg_daily', res.status === 200 && body.epg_daily.length === 7);
  check('epg_daily correctly reflects the real future EPG program', body.epg_daily.find((d) => d.date === '2026-09-01').program_count === 1);
}

// =======================================================================
// Week-start snapping — a mid-week date still resolves to that week's Monday
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const res = await handleGetAdEpgCrossRef({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-19' }), unrestrictedAuth); // a Wednesday
  const body = await res.json();
  check('a mid-week date snaps to that week\u2019s Monday, matching every other week-scoped route\u2019s own convention', body.epg_daily[0].date === '2026-08-17');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
