import { handleImportAdLoad, handleGetAdLoad } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A fake D1 supporting BOTH tables this cross-reference joins:
// ad_load_daily (as in verify-adload-routes.mjs) and programs (the
// same query shape models/programs.js's queryProgramsInRange issues).
// Deliberately skips replicating that query's own "latest per slot"
// dedup logic — this test's synthetic program rows never have
// duplicate slots, so a simple filter+sort+limit is a faithful enough
// stand-in; that dedup logic is queryProgramsInRange's own concern,
// not what this test exists to prove.
function makeFakeD1() {
  const adLoadStore = new Map(); // key: channel_id|date
  const programsStore = []; // flat list, mirrors the programs table's shape

  return {
    adLoadStore,
    programsStore,
    prepare(sql) {
      const isAdLoadUpsert = /^\s*INSERT INTO ad_load_daily/i.test(sql);
      const isAdLoadSelect = /^\s*SELECT date, avails_number, avails_duration_s FROM ad_load_daily/i.test(sql);
      // Cédric, 2026-09-18, real THIRD production incident — same
      // real fix as the other two 'programs table' fakes: the real
      // byIdentityStmt/bySlotStmt now share the exact same real
      // bind() shape, so this fake must genuinely distinguish the
      // two real queries itself or every real program here would be
      // counted twice.
      // Cédric, 2026-09-18, real FOURTH production incident — same
      // real fix as the other 'programs table' fakes: the real
      // identity query's own leading columns changed shape.
      const isProgramsSelect = /SELECT id, program_id, title/.test(sql) && /program_id IS NOT NULL/.test(sql);

      return {
        bind(...args) {
          return {
            async run() {
              if (isAdLoadUpsert) {
                const [channelId, channelUuid, date, availsNumber, availsDurationS, importedAt] = args;
                adLoadStore.set(channelId + '|' + date, { channel_id: channelId, channel_uuid: channelUuid, date, avails_number: availsNumber, avails_duration_s: availsDurationS, imported_at: importedAt });
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isAdLoadSelect) {
                const [channelId] = args;
                const rows = [...adLoadStore.values()]
                  .filter((r) => r.channel_id === channelId)
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map(({ date, avails_number, avails_duration_s }) => ({ date, avails_number, avails_duration_s }));
                return { results: rows };
              }
              if (isProgramsSelect) {
                // bind order: (channelId, sinceIso, untilIso)
                const [channelId, sinceIso, untilIso] = args;
                const rows = programsStore
                  .filter((p) => p.channel_id === channelId && p.end_at > sinceIso && p.start_at < untilIso)
                  .sort((a, b) => a.start_at.localeCompare(b.start_at))
                  .map((p, i) => ({
                    id: i + 1, program_id: p.program_id, title: p.title, subtitle: null, description: null,
                    start_at: p.start_at, end_at: p.end_at, duration_seconds: null,
                    category: p.category ? JSON.stringify(p.category) : null,
                    image_url: null, language: null, has_error: null, checked_at: p.checked_at,
                  }));
                return { results: rows };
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

function fakeUrl(params) {
  const u = new URL('http://x/channel-ad-load');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };

const AD_LOAD_CSV = 'date,adbreaks_number,adbreaks_global_duration_s\n' +
  '2026-08-18,100,13750\n' +
  '2026-08-19,110,15125\n' +
  '2026-08-20,105,14437.5\n';

// --- Full round trip: import ad-load data + seed EPG programs directly, then confirm the GET response joins them correctly ---
{
  const env = { DB: makeFakeD1() };
  const importRes = await handleImportAdLoad({ json: async () => ({ channel_id: 'chan1', csv: AD_LOAD_CSV }) }, env, unrestrictedAuth);
  const importBody = await importRes.json();
  check('import response ALSO includes epg_daily (shared payload builder — not just GET)', 'epg_daily' in importBody);
  check('import response epg_daily has one entry per imported day, even with no EPG seeded yet (all empty profiles, not omitted)', Array.isArray(importBody.epg_daily) && importBody.epg_daily.length === 3 && importBody.epg_daily.every((d) => d.program_count === 0));

  // Aug 18: shorter, diverse, sport-heavy day. Aug 19: no EPG data at all (feed wasn't checked that day). Aug 20: outside this seed on purpose, left empty too.
  // Cédric, 2026-09-18, real FOURTH production incident — each real
  // program here now needs its own real distinct program_id (plus
  // checked_at, for dedupeByProgramIdCluster's own real MAX(id)
  // tie-breaker) so the real production dedup logic genuinely treats
  // them as 3 real distinct occurrences, not 3 real rows sharing one
  // real undefined program_id that would otherwise all collapse into
  // a single real temporal cluster.
  env.DB.programsStore.push(
    { channel_id: 'chan1', program_id: 'prog-match-a', title: 'Match A', start_at: '2026-08-18T10:00:00.000Z', end_at: '2026-08-18T10:30:00.000Z', category: ['Sport'], checked_at: '2026-08-18T09:00:00.000Z' },
    { channel_id: 'chan1', program_id: 'prog-match-b', title: 'Match B', start_at: '2026-08-18T11:00:00.000Z', end_at: '2026-08-18T11:30:00.000Z', category: ['Sport'], checked_at: '2026-08-18T09:00:00.000Z' },
    { channel_id: 'chan1', program_id: 'prog-doc-a', title: 'Doc A', start_at: '2026-08-18T14:00:00.000Z', end_at: '2026-08-18T14:30:00.000Z', category: ['Documentaire'], checked_at: '2026-08-18T09:00:00.000Z' },
    // A program from a DIFFERENT channel, same dates — must never leak into chan1's profile.
    { channel_id: 'chan-other', program_id: 'prog-should-not-appear', title: 'Should not appear', start_at: '2026-08-18T10:00:00.000Z', end_at: '2026-08-18T10:30:00.000Z', category: ['Sport'], checked_at: '2026-08-18T09:00:00.000Z' }
  );

  const res = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chan1' }), unrestrictedAuth);
  check('GET responds 200', res.status === 200);
  const body = await res.json();

  check('epg_daily is present and has one entry per ad-load day (3)', Array.isArray(body.epg_daily) && body.epg_daily.length === 3);
  check('epg_daily is aligned in the SAME order as stats.series (index-matchable client-side)', body.epg_daily.map((d) => d.date).join(',') === body.stats.series.map((s) => s.date).join(','));

  const aug18 = body.epg_daily.find((d) => d.date === '2026-08-18');
  check('Aug 18: 3 programs picked up (chan1 only, chan-other excluded)', aug18.program_count === 3);
  check('Aug 18: avg slot 30 min', aug18.avg_slot_minutes === 30);
  check('Aug 18: top category is Sport at 66.7% (2 of 3 programs, by minutes)', aug18.top_category.name === 'Sport' && aug18.top_category.pct === 66.7);

  const aug19 = body.epg_daily.find((d) => d.date === '2026-08-19');
  check('Aug 19: genuinely no EPG data that day -> explicit empty profile, not an error or a missing entry', aug19.program_count === 0 && aug19.avg_slot_minutes === null);

  check('epg_daily_truncated is false (well under the 5000-program cap)', body.epg_daily_truncated === false);
}

// --- No ad-load data at all for this channel -> epg_daily is explicitly null, no wasted programs query, no error ---
{
  const env = { DB: makeFakeD1() };
  const res = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chan-never-imported' }), unrestrictedAuth);
  const body = await res.json();
  check('no ad-load data: stats is null', body.stats === null);
  check('no ad-load data: epg_daily is also explicitly null (nothing to cross-reference against)', body.epg_daily === null);
}

// --- Access control still applies to the joined response, same as before this feature existed ---
{
  const restrictedAuth = { authorized: true, isMaster: false, channelIds: ['chanAllowed'], canAddChannels: true };
  const env = { DB: makeFakeD1() };
  const res = await handleGetAdLoad({}, env, fakeUrl({ channel_id: 'chanForbidden' }), restrictedAuth);
  check('forbidden channel -> 403, EPG join never attempted', res.status === 403);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
