import { handleChannelDnaTrend } from '../src/routes/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Same "programs table" fake D1 shape as verify-channel-content-route.mjs
// — mirrored here rather than shared, matching this codebase's own
// precedent of small per-test fixtures over a shared test-utils module.
function makeFakeD1(programs) {
  return {
    prepare(sql) {
      // Cédric, 2026-09-18, real THIRD production incident — same
      // real fix as verify-channel-content-route.mjs: byIdentityStmt/
      // bySlotStmt now share the exact same real bind() shape, so
      // this fake must genuinely distinguish the two real queries
      // itself or every real program here (all with a resolved
      // program_id) would be counted twice.
      // Cédric, 2026-09-18, real FOURTH production incident — same
      // real fix as verify-channel-content-route.mjs: the real
      // identity query's own leading columns changed shape (temporal-
      // proximity dedup now happens afterward in real JS, not in
      // this real SQL — see dedupeByProgramIdCluster, models/programs.js).
      const isProgramsSelect = /SELECT id, program_id, title/.test(sql) && /program_id IS NOT NULL/.test(sql);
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
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/channel-dna-trend');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };

// Week of Mon 2026-08-03: title A airs twice (repeated within that week).
// Week of Mon 2026-08-10: title B airs once (not repeated).
// The week before that (Mon 2026-07-27) has nothing at all.
const SAMPLE_PROGRAMS = [
  { channel_id: 'chanAllowed', title: 'A', start_at: '2026-08-04T10:00:00.000Z', end_at: '2026-08-04T10:30:00.000Z', category: ['Documentaire'] },
  { channel_id: 'chanAllowed', title: 'A', start_at: '2026-08-04T20:00:00.000Z', end_at: '2026-08-04T20:30:00.000Z', category: ['Documentaire'] },
  { channel_id: 'chanAllowed', title: 'B', start_at: '2026-08-11T10:00:00.000Z', end_at: '2026-08-11T10:30:00.000Z', category: ['Cuisine'] },
  { channel_id: 'chan-other', title: 'A', start_at: '2026-08-04T10:00:00.000Z', end_at: '2026-08-04T10:30:00.000Z', category: [] },
];

// --- Validation ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const noChannel = await handleChannelDnaTrend({}, env, fakeUrl({ week_start: '2026-08-10' }), unrestrictedAuth);
  check('missing channel_id -> 400', noChannel.status === 400);

  const noWeekStart = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanAllowed' }), unrestrictedAuth);
  check('missing week_start -> 400', noWeekStart.status === 400);

  const badWeekStart = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: 'not-a-date' }), unrestrictedAuth);
  check('unparseable week_start -> 400', badWeekStart.status === 400);

  const forbidden = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanForbidden', week_start: '2026-08-10' }), restrictedAuth);
  check('forbidden channel -> 403', forbidden.status === 403);

  const noDb = await handleChannelDnaTrend({}, {}, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-10' }), unrestrictedAuth);
  check('no D1 binding -> 500', noDb.status === 500);
}

// --- Real round trip ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const res = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-11', periods: '3' }), unrestrictedAuth);
  check('200', res.status === 200);
  const body = await res.json();
  check('exactly 3 periods returned (as requested)', body.trend.length === 3);
  check('labels are the 3 consecutive Mondays ending at the anchor week, oldest first', body.trend.map((t) => t.label).join(',') === '2026-07-27,2026-08-03,2026-08-10');

  const emptyWeek = body.trend[0];
  check('the empty week (no programs at all) -> unique_title_count 0, not a crash on an empty buildDna()', emptyWeek.unique_title_count === 0);

  const repeatedWeek = body.trend[1];
  check('the week with title A airing twice -> unique_title_count 1, repetition_rate_pct > 0 (a real repeat within that week)', repeatedWeek.unique_title_count === 1 && repeatedWeek.repetition_rate_pct > 0);

  const singleWeek = body.trend[2];
  check('the week with title B airing once -> unique_title_count 1, repetition_rate_pct 0 (no repeat that week)', singleWeek.unique_title_count === 1 && singleWeek.repetition_rate_pct === 0);

  check('chan-other\u2019s programs never leak into chanAllowed\u2019s own weekly counts', repeatedWeek.unique_title_count === 1);
}

// --- periods param bounds ---
{
  const env = { DB: makeFakeD1(SAMPLE_PROGRAMS) };
  const tooMany = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-11', periods: '50' }), unrestrictedAuth);
  const tooManyBody = await tooMany.json();
  check('an excessive periods count is capped rather than honored literally', tooManyBody.trend.length <= 12);

  const defaultPeriods = await handleChannelDnaTrend({}, env, fakeUrl({ channel_id: 'chanAllowed', week_start: '2026-08-11' }), unrestrictedAuth);
  const defaultBody = await defaultPeriods.json();
  check('omitting periods entirely falls back to the default (7)', defaultBody.trend.length === 7);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
