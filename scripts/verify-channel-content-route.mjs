import { handleChannelContent, handleChannelContentTitles, handleChannelContentTrend } from '../src/routes/content.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Same "programs table" fake D1 shape as verify-epg-adload-cross-reference.mjs
// (FROM programs p ... query pattern) — mirrored here rather than
// shared, matching this codebase's existing precedent of small
// per-test fixtures over a shared test-utils module. Second optional
// arg adds ad_load_hourly rows, for the ad-environment cross-reference;
// third adds ad_load_breaks rows, for the precise ad_exposure one.
function makeFakeD1(programs, adLoadHourlyRows, adLoadBreaksRows) {
  return {
    prepare(sql) {
      // Cédric, 2026-09-18, real FOURTH production incident — the
      // real identity query is no longer a single SELECT with these
      // exact real leading columns; it's now "SELECT id, program_id,
      // title, ..." (temporal-proximity dedup now happens
      // afterward in real JS, not in this real SQL at all — see
      // dedupeByProgramIdCluster, models/programs.js). This fixture's
      // own real programs never carry a program_id at all, so the
      // real dedup logic itself is a genuine no-op here regardless —
      // only the real detection regex needed to change.
      const isIdentitySelect = /SELECT id, program_id, title/.test(sql) && /program_id IS NOT NULL/.test(sql);
      const isProgramsSelect = isIdentitySelect;
      const isAdLoadHourlySelect = /FROM ad_load_hourly/.test(sql);
      const isAdLoadBreaksSelect = /FROM ad_load_breaks/.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isProgramsSelect) {
                const [channelId, sinceIso, untilIso, , limit] = args;
                const rows = programs
                  .filter((p) => p.channel_id === channelId && p.end_at > sinceIso && p.start_at < untilIso)
                  .sort((a, b) => a.start_at.localeCompare(b.start_at))
                  .slice(0, limit)
                  .map((p) => ({
                    title: p.title, subtitle: null, description: null,
                    start_at: p.start_at, end_at: p.end_at, duration_seconds: null,
                    category: p.category ? JSON.stringify(p.category) : null,
                    image_url: null, language: null, has_error: null,
                  }));
                return { results: rows };
              }
              if (isAdLoadHourlySelect) {
                const [channelId, sinceDate, untilDate] = args;
                const rows = (adLoadHourlyRows || [])
                  .filter((r) => r.channel_id === channelId && r.date >= sinceDate && r.date < untilDate)
                  .map((r) => ({ date: r.date, hour: r.hour, avails_number: r.avails_number, avails_duration_s: r.avails_duration_s }));
                return { results: rows };
              }
              if (isAdLoadBreaksSelect) {
                const [channelId, sinceIso, untilIso] = args;
                const rows = (adLoadBreaksRows || [])
                  .filter((r) => r.channel_id === channelId && r.break_start >= sinceIso && r.break_start < untilIso)
                  .map((r) => ({ date: r.date, break_start: r.break_start, break_duration_s: r.break_duration_s, avails_number: r.avails_number }));
                return { results: rows };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-content');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}
function fakeTitlesUrl(params) {
  const u = new URL('http://x/channel-content-titles');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}
function fakeTrendUrl(params) {
  const u = new URL('http://x/channel-content-trend');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };

const SAMPLE_PROGRAMS = [
  { channel_id: 'chanAllowed', title: 'El ADN Perdido', start_at: '2026-08-12T14:30:00.000Z', end_at: '2026-08-12T15:22:00.000Z', category: ['Documentaire'] },
  { channel_id: 'chanAllowed', title: 'El ADN Perdido', start_at: '2026-08-13T14:30:00.000Z', end_at: '2026-08-13T15:22:00.000Z', category: ['Documentaire'] },
  { channel_id: 'chanAllowed', title: 'Autre Programme', start_at: '2026-08-12T00:00:00.000Z', end_at: '2026-08-12T00:25:00.000Z', category: ['Autre'] },
  // A different channel's programs with the SAME title — must never leak in.
  { channel_id: 'chan-other', title: 'El ADN Perdido', start_at: '2026-08-12T14:30:00.000Z', end_at: '2026-08-12T15:22:00.000Z', category: ['Documentaire'] },
];

// --- Validation ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const noChannel = await handleChannelContent({}, env, fakeUrl({ title: 'X', range: '90d' }), unrestrictedAuth);
  check('missing channel_id -> 400', noChannel.status === 400);

  const noTitle = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', range: '90d' }), unrestrictedAuth);
  check('missing title -> 400', noTitle.status === 400);

  const badRange = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'X', range: 'bogus' }), unrestrictedAuth);
  check('invalid range -> 400', badRange.status === 400);

  const weekNoStart = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'X', range: 'week' }), unrestrictedAuth);
  check('range=week without week_start -> 400', weekNoStart.status === 400);

  const noDb = await handleChannelContent({}, {}, fakeUrl({ channel_id: 'chanAllowed', title: 'X', range: '90d' }), unrestrictedAuth);
  check('no D1 binding -> 500', noDb.status === 500);
}

// --- Access control ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const forbidden = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanForbidden', title: 'El ADN Perdido', range: '90d' }), restrictedAuth);
  check('forbidden channel -> 403', forbidden.status === 403);
}

// --- Real round trip, week range ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), restrictedAuth);
  check('week range: 200', res.status === 200);
  const body = await res.json();
  check('week range: content is present with the right title', body.content && body.content.title === 'El ADN Perdido');
  check('week range: 2 airings picked up, chan-other excluded', body.content.exposure.airings === 2);
  check('week range: response includes the resolved date range', body.range && body.range.since && body.range.until);
  check('week range: not truncated (well under the 5000-program cap)', body.truncated === false);
}

// --- Real round trip, 90d range ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: '90d' }), unrestrictedAuth);
  const body = await res.json();
  check('90d range: 200 and content present (real dates within the 90-day lookback)', res.status === 200 && body.content !== undefined);
}

// --- Title with zero airings for this channel -> content: null, not an error ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'Ce Titre N\'existe Pas', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('title never aired on this channel this week: 200, content is explicitly null', res.status === 200 && body.content === null);
}

// --- Real round trip, day range ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day', date: '2026-08-12' }), unrestrictedAuth);
  check('day range: 200', res.status === 200);
  const body = await res.json();
  check('day range: resolves to exactly a 24h UTC window', body.range.since === '2026-08-12T00:00:00.000Z' && body.range.until === '2026-08-13T00:00:00.000Z');
  check('day range: only the ONE airing that actually happened on Aug 12 is picked up', body.content.exposure.airings === 1);
}

{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const missingDate = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day' }), unrestrictedAuth);
  check('day range without date -> 400', missingDate.status === 400);

  const badDate = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day', date: 'not-a-date' }), unrestrictedAuth);
  check('day range with an unparseable date -> 400', badDate.status === 400);
}

// =======================================================================
// GET /channel-content-titles — the fix itself: the title list must
// reflect whichever period is ACTUALLY selected (day/week/90d), not
// always be a fixed 90-day list regardless of what the person picked.
// =======================================================================

// --- Validation (shares resolveContentRange with handleChannelContent, so error messages/shapes match exactly) ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const noChannel = await handleChannelContentTitles({}, env, fakeTitlesUrl({ range: '90d' }), unrestrictedAuth);
  check('titles: missing channel_id -> 400', noChannel.status === 400);

  const badRange = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanAllowed', range: 'bogus' }), unrestrictedAuth);
  check('titles: invalid range -> 400', badRange.status === 400);

  const forbidden = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanForbidden', range: '90d' }), restrictedAuth);
  check('titles: forbidden channel -> 403', forbidden.status === 403);

  const noDb = await handleChannelContentTitles({}, {}, fakeTitlesUrl({ channel_id: 'chanAllowed', range: '90d' }), unrestrictedAuth);
  check('titles: no D1 binding -> 500', noDb.status === 500);
}

// --- The actual bug: a day where only ONE of the two titles aired must list only that one, not both (which the old always-90d behavior would have shown) ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanAllowed', range: 'day', date: '2026-08-12' }), unrestrictedAuth);
  check('day range: 200', res.status === 200);
  const body = await res.json();
  check('day range (Aug 12): lists BOTH titles that actually aired that day', body.titles.length === 2 && body.titles.some((t) => t.title === 'El ADN Perdido') && body.titles.some((t) => t.title === 'Autre Programme'));

  const resAug13 = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanAllowed', range: 'day', date: '2026-08-13' }), unrestrictedAuth);
  const bodyAug13 = await resAug13.json();
  check('day range (Aug 13): lists ONLY the one title that aired that day — not both, proving this is period-aware, not a fixed 90-day list', bodyAug13.titles.length === 1 && bodyAug13.titles[0].title === 'El ADN Perdido');
}

// --- A title aired only ONCE in the period is still listed — no count>1 filter like buildDna's most_repeated ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanAllowed', range: 'day', date: '2026-08-12' }), unrestrictedAuth);
  const body = await res.json();
  const autreProgramme = body.titles.find((t) => t.title === 'Autre Programme');
  check('a title with only 1 airing that day is still listed (unlike most_repeated\u2019s count>1 filter — a single airing is still worth selecting)', autreProgramme && autreProgramme.count === 1);
}

// --- Different channel's airings never leak into this channel's counts, AND counts are sorted with the most-aired title first ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContentTitles({}, env, fakeTitlesUrl({ channel_id: 'chanAllowed', range: '90d' }), unrestrictedAuth);
  const body = await res.json();
  const elAdn = body.titles.find((t) => t.title === 'El ADN Perdido');
  check('El ADN Perdido counted at exactly 2 (chanAllowed\u2019s own airings only) — chan-other\u2019s 3rd airing of the same title never leaks in', elAdn && elAdn.count === 2);
  check('90d range: sorted with the most-aired title first', body.titles[0].title === 'El ADN Perdido');
}

// --- Ad environment cross-reference — GET /channel-content always
// attempts the ad_load_hourly lookup, regardless of provider, and
// feeds it into buildContentIntelligence's optional 5th param. ---
{
  const adLoadHourlyRows = [
    { channel_id: 'chanAllowed', date: '2026-08-12', hour: 14, avails_number: 9, avails_duration_s: 300 },
    { channel_id: 'chanAllowed', date: '2026-08-13', hour: 14, avails_number: 7, avails_duration_s: 250 },
    { channel_id: 'chanAllowed', date: '2026-08-12', hour: 0, avails_number: 1, avails_duration_s: 20 },
  ];
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS, adLoadHourlyRows) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('ad_environment present: real hourly rows overlap this title\u2019s own airing hour (14h)', res.status === 200 && body.content.ad_environment !== null);
  check('ad_environment: matched_hours reflects the 2 real overlapping slots (Aug 12 14h, Aug 13 14h)', body.content.ad_environment.matched_hours === 2);
}

{
  // A channel with genuinely no ad_load_hourly rows at all (non-OKAST, or nothing imported) -> ad_environment stays null, request still succeeds normally.
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS, []) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('no ad_load_hourly rows at all: request still succeeds, ad_environment is null (not an error)', res.status === 200 && body.content.ad_environment === null);
}

// --- Ad exposure cross-reference (precise, break-level) — GET
// /channel-content always attempts the ad_load_breaks lookup too,
// regardless of provider, feeding buildContentIntelligence's optional
// 6th param. ---
{
  const adLoadBreaksRows = [
    { channel_id: 'chanAllowed', date: '2026-08-12', break_start: '2026-08-12T14:45:00.000Z', break_duration_s: 60, avails_number: 4 }, // inside El ADN Perdido's Aug 12 airing (14:30-15:22)
    { channel_id: 'chanAllowed', date: '2026-08-13', break_start: '2026-08-13T15:00:00.000Z', break_duration_s: 90, avails_number: 6 }, // inside El ADN Perdido's Aug 13 airing
    { channel_id: 'chanAllowed', date: '2026-08-12', break_start: '2026-08-12T00:10:00.000Z', break_duration_s: 30, avails_number: 2 }, // inside "Autre Programme" only
  ];
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS, [], adLoadBreaksRows) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('ad_exposure present: real break rows overlap this title\u2019s own airing windows', res.status === 200 && body.content.ad_exposure !== null);
  check('ad_exposure: breaks_count reflects exactly the 2 breaks that actually fall within El ADN Perdido\u2019s two airings (not the 3rd, in \u00abAutre Programme\u00bb)', body.content.ad_exposure.breaks_count === 2);
  check('ad_exposure: ad_seconds sums those 2 matched breaks (60+90=150)', body.content.ad_exposure.ad_seconds === 150);
}

{
  // A channel with genuinely no ad_load_breaks rows at all (the overwhelmingly common case until a real OKAST break-level export exists) -> ad_exposure stays null, request still succeeds normally.
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS, [], []) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('no ad_load_breaks rows at all: request still succeeds, ad_exposure is null (not an error)', res.status === 200 && body.content.ad_exposure === null);
}

{
  // Both ad_environment (hourly) and ad_exposure (precise break-level) can be present SIMULTANEOUSLY — they're independent optional fields, not mutually exclusive.
  const adLoadHourlyRows = [{ channel_id: 'chanAllowed', date: '2026-08-12', hour: 14, avails_number: 9, avails_duration_s: 300 }];
  const adLoadBreaksRows = [{ channel_id: 'chanAllowed', date: '2026-08-12', break_start: '2026-08-12T14:45:00.000Z', break_duration_s: 60, avails_number: 4 }];
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS, adLoadHourlyRows, adLoadBreaksRows) };
  const res = await handleChannelContent({}, env, fakeUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'week', week_start: '2026-08-10' }), unrestrictedAuth);
  const body = await res.json();
  check('both ad_environment and ad_exposure present together when both data sources exist for the period', body.content.ad_environment !== null && body.content.ad_exposure !== null);
}

// =======================================================================
// GET /channel-content-trend — feature request: sparkline data across
// a series of periods
// =======================================================================

// --- Validation ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const noChannel = await handleChannelContentTrend({}, env, fakeTrendUrl({ title: 'X', range: 'day', date: '2026-08-12' }), unrestrictedAuth);
  check('trend: missing channel_id -> 400', noChannel.status === 400);

  const noTitle = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', range: 'day', date: '2026-08-12' }), unrestrictedAuth);
  check('trend: missing title -> 400', noTitle.status === 400);

  const badRange = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'X', range: '90d', date: '2026-08-12' }), unrestrictedAuth);
  check('trend: range=90d rejected — no meaningful "previous 90d" within the retention window', badRange.status === 400);

  const noDate = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'X', range: 'day' }), unrestrictedAuth);
  check('trend: range=day without date -> 400', noDate.status === 400);

  const noWeekStart = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'X', range: 'week' }), unrestrictedAuth);
  check('trend: range=week without week_start -> 400', noWeekStart.status === 400);

  const forbidden = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanForbidden', title: 'X', range: 'day', date: '2026-08-12' }), restrictedAuth);
  check('trend: forbidden channel -> 403', forbidden.status === 403);
}

// --- Real round trip, day mode ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day', date: '2026-08-13', periods: '3' }), unrestrictedAuth);
  check('trend: 200', res.status === 200);
  const body = await res.json();
  check('trend: exactly 3 periods returned (as requested)', body.trend.length === 3);
  check('trend: labels are the 3 consecutive days ending at the anchor date, oldest first', body.trend.map((t) => t.label).join(',') === '2026-08-11,2026-08-12,2026-08-13');
  check('trend: Aug 12 shows the real airing that day', body.trend[1].airings === 1);
  check('trend: Aug 11 (no real airing) shows an explicit 0, not omitted', body.trend[0].airings === 0);
}

// --- periods param bounds ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const tooMany = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day', date: '2026-08-13', periods: '50' }), unrestrictedAuth);
  const tooManyBody = await tooMany.json();
  check('trend: an excessive periods count is capped rather than honored literally', tooManyBody.trend.length <= 12);

  const invalidPeriods = await handleChannelContentTrend({}, env, fakeTrendUrl({ channel_id: 'chanAllowed', title: 'El ADN Perdido', range: 'day', date: '2026-08-13', periods: 'not-a-number' }), unrestrictedAuth);
  const invalidBody = await invalidPeriods.json();
  check('trend: a non-numeric periods value falls back to the default (7) rather than erroring', invalidBody.trend.length === 7);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
