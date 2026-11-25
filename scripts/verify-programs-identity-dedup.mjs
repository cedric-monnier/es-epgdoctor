// Direct tests for queryProgramsInRange (models/programs.js) — the
// real root-cause fix for Cédric's bug report (2026-08-25): "il y a
// un bug dans ton analyse et la timeline. sur INA j'ai des programems
// en erreur, sans info alors que via API, adsever recupere les infos
// completes du dit programme." Confirmed via /channel-history on the
// real "Un grand blessé" program: a schedule correction between two
// checks writes a genuinely new (start_at, end_at) row (insert-only
// design) — the OLD per-exact-slot dedup this function used to do
// left the earlier, incomplete/erroring row visible forever, since
// its own exact slot was never revisited by a later check. Fixed by
// deduping on program_id (models/program-identities.js — the same
// persistent identity the V1 API context endpoint already used)
// instead, for any row that has one.
//
// A real, semantics-faithful fake D1 — not a fixed canned response.
// Given a flat array of raw program rows, it actually implements the
// real bySlotStmt query's own SQL semantics (GROUP BY (start_at,
// end_at) with MAX(checked_at)/MAX(id)) in JS for the fallback path,
// and calls the REAL production dedupeByProgramIdCluster (imported
// directly, not re-implemented here — Cédric, 2026-09-18, real fourth
// incident on this exact function: a re-implementation is exactly
// the kind of "semantics-faithful fake" that can silently drift from
// what production actually does) for the identity path.

import { queryProgramsInRange, dedupeByProgramIdCluster, resolveOverlapsByRecency } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function overlaps(row, sinceIso, untilIso) {
  return row.start_at != null && row.end_at != null && row.end_at > sinceIso && row.start_at < untilIso;
}

function makeFakeD1(allRows) {
  // Assigns a real, stable, unique id to any row that doesn't already
  // have one explicitly set — the real fake needs this to faithfully
  // simulate MAX(id) as a tie-breaker (see below), and most existing
  // test cases below never needed to care about id before this fix.
  allRows = allRows.map((r, i) => (r.id != null ? r : { ...r, id: i + 1 }));
  return {
    prepare(sql) {
      // Cédric, 2026-09-18, real FOURTH production incident, real
      // annotated screenshot ("les heatmap sont tjrs fausses [...]
      // meme la frise dit le contraire") — the real query's own
      // identity path is no longer a single SQL statement at all:
      // it's now a real plain filtered SELECT (ORDER BY program_id,
      // start_at, no window function), deduplicated afterward in
      // real JS by TEMPORAL PROXIMITY (dedupeByProgramIdCluster) —
      // not identity alone — so a real recurring show's own
      // program_id can legitimately span several real, genuinely
      // distinct occurrences within the same real requested window.
      const isIdentityQuery = /SELECT id, program_id, title/i.test(sql) && /program_id IS NOT NULL/i.test(sql);
      const isSlotQuery = /program_id IS NULL/i.test(sql) && /PARTITION BY start_at, end_at/i.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isIdentityQuery) {
                // args: channelId, sinceIso, untilIso
                const [channelId, sinceIso, untilIso] = args;
                const inWindow = allRows
                  .filter((r) => r.channel_id === channelId && r.program_id != null && overlaps(r, sinceIso, untilIso))
                  .sort((a, b) => (a.program_id < b.program_id ? -1 : a.program_id > b.program_id ? 1 : (a.start_at < b.start_at ? -1 : a.start_at > b.start_at ? 1 : 0)));
                return { results: dedupeByProgramIdCluster(inWindow) };
              }
              if (isSlotQuery) {
                // args: channelId, sinceIso, untilIso
                const [channelId, sinceIso, untilIso] = args;
                const inWindow = allRows.filter((r) => r.channel_id === channelId && r.program_id == null && overlaps(r, sinceIso, untilIso));
                const bySlot = new Map();
                for (const r of inWindow) {
                  const key = r.start_at + '|' + r.end_at;
                  const cur = bySlot.get(key);
                  if (!cur || r.checked_at > cur.checked_at || (r.checked_at === cur.checked_at && r.id > cur.id)) bySlot.set(key, r);
                }
                return { results: [...bySlot.values()] };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

// =======================================================================
// The real bug: a schedule correction (new start_at/end_at) between
// two checks must not leave the OLD, erroring version visible once a
// NEWER, complete version of the SAME program (same program_id) has
// been checked more recently — even though their exact (start_at,
// end_at) never matches.
// =======================================================================
{
  const rows = [
    {
      channel_id: 'Ina 70', program_id: 'prog-abc-123',
      title: null, subtitle: null, description: null, category: null,
      start_at: '2026-08-25T15:35:00.000Z', end_at: '2026-08-25T16:43:00.000Z',
      duration_seconds: null, image_url: null, language: null, has_error: 1,
      checked_at: '2026-08-25T14:00:00.000Z', // earlier check
    },
    {
      channel_id: 'Ina 70', program_id: 'prog-abc-123',
      title: 'Un grand blessé', subtitle: 'Il sème la discorde entre un mari et sa femme...', description: 'Fiction — INA', category: '["Fiction"]',
      start_at: '2026-08-25T15:37:00.000Z', end_at: '2026-08-25T16:45:00.000Z', // slightly corrected timing
      duration_seconds: 4080, image_url: 'https://x/img.jpg', language: 'fr', has_error: 0,
      checked_at: '2026-08-25T18:00:00.000Z', // later, real most-recent check
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'Ina 70', sinceIso: '2026-08-25T00:00:00.000Z', untilIso: '2026-08-27T00:00:00.000Z' });
  const matches = results.filter((r) => r.title === 'Un grand blessé' || r.has_error === true);

  check('exactly ONE entry for this program, not two (the old error-state ghost is gone)', results.filter((r) => Math.abs(Date.parse(r.start) - Date.parse('2026-08-25T15:35:00.000Z')) < 10 * 60 * 1000).length === 1);
  check('the surviving entry is the REAL, complete, later-checked version, not the earlier error one', results.some((r) => r.title === 'Un grand blessé' && r.has_error === false));
  check('the old, incomplete, earlier-checked version is genuinely gone, not just deprioritized', !results.some((r) => r.has_error === true && r.title == null));
}

// =======================================================================
// Fallback path: programs WITHOUT a resolved program_id keep the
// ORIGINAL exact-(start_at,end_at) dedup — unchanged behavior, no
// regression for that minority case (resolution failures, or rows
// that predate migration 0012).
// =======================================================================
{
  const rows = [
    {
      channel_id: 'chan1', program_id: null,
      title: 'Old Version', subtitle: null, description: null, category: null,
      start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T10:30:00.000Z',
      duration_seconds: 1800, image_url: null, language: null, has_error: 1,
      checked_at: '2026-08-25T09:00:00.000Z',
    },
    {
      channel_id: 'chan1', program_id: null,
      title: 'Fresh Version', subtitle: null, description: null, category: null,
      start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T10:30:00.000Z', // EXACT same slot
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-08-25T11:00:00.000Z',
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'chan1', sinceIso: '2026-08-25T00:00:00.000Z', untilIso: '2026-08-26T00:00:00.000Z' });

  check('fallback path still picks the freshest row for an exact slot, exactly as before', results.length === 1 && results[0].title === 'Fresh Version');
}

// =======================================================================
// Cédric, 2026-09-18, real THIRD production incident, real severity
// ("il manque enormement de programems, pourtant listés [...] notre
// outil devient inutilisable") — the exact real bug the SECOND fix
// (2026-09-17) had itself introduced: a program_id whose real newer
// row (later checked_at) has since drifted to a completely different
// real day must NOT erase a real, genuinely in-window OLDER row for
// that same identity. Confirmed directly against real production
// data (a real systematic multi-hour gap repeating on several real
// distinct days). This test used to assert the OPPOSITE (that the
// in-window row was correctly dropped) — that was itself the real
// bug, not a real feature; inverted here to match the real fix.
// =======================================================================
{
  const rows = [
    {
      channel_id: 'chan1', program_id: 'prog-drift',
      title: 'In Window', subtitle: null, description: null, category: null,
      start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T10:30:00.000Z',
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-08-25T09:00:00.000Z',
    },
    {
      channel_id: 'chan1', program_id: 'prog-drift',
      title: 'Rescheduled far away', subtitle: null, description: null, category: null,
      start_at: '2026-08-30T10:00:00.000Z', end_at: '2026-08-30T10:30:00.000Z', // a genuinely different real occurrence, well outside the window queried below
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-08-25T11:00:00.000Z', // more recently checked, but for a genuinely different real slot
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'chan1', sinceIso: '2026-08-25T00:00:00.000Z', untilIso: '2026-08-26T00:00:00.000Z' });

  check('a real, genuinely in-window row is genuinely still shown, not silently erased by a real newer row for the same identity that has since drifted to a completely different real day', results.length === 1 && results[0].title === 'In Window');

  const resultsElsewhere = await queryProgramsInRange(db, { channelId: 'chan1', sinceIso: '2026-08-30T00:00:00.000Z', untilIso: '2026-08-31T00:00:00.000Z' });
  check('querying the real drifted row\u2019s own real actual window genuinely returns IT instead', resultsElsewhere.length === 1 && resultsElsewhere[0].title === 'Rescheduled far away');
}

// =======================================================================
// Mixed channel: identity-based and fallback rows coexist correctly,
// each program appears exactly once, sorted by start time.
// =======================================================================
{
  const rows = [
    {
      channel_id: 'chan1', program_id: 'prog-1',
      title: 'With Identity', subtitle: null, description: null, category: null,
      start_at: '2026-08-25T08:00:00.000Z', end_at: '2026-08-25T08:30:00.000Z',
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-08-25T07:00:00.000Z',
    },
    {
      channel_id: 'chan1', program_id: null,
      title: 'Without Identity', subtitle: null, description: null, category: null,
      start_at: '2026-08-25T09:00:00.000Z', end_at: '2026-08-25T09:30:00.000Z',
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-08-25T07:00:00.000Z',
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'chan1', sinceIso: '2026-08-25T00:00:00.000Z', untilIso: '2026-08-26T00:00:00.000Z' });

  check('both an identity-based row and a fallback row are returned together', results.length === 2);
  check('results are sorted by start time, mixing both paths seamlessly', results[0].title === 'With Identity' && results[1].title === 'Without Identity');
}

// =======================================================================
// Cédric, 2026-09-17, real production bug report (screenshot: the
// real Frise for ADRENALINE SPICA LIFE showing "Affaire Buelens"
// twice, identical 20:28–21:08 start/end) — the exact real bug this
// whole fix is for. Two real rows share the SAME program_id (the
// same real resolved identity) AND the exact same real checked_at
// (the source feed's own real XML genuinely carried two entries for
// the same real episode with slightly different timing, both landing
// in the same real check) — the OLD query's join on
// (program_id, checked_at) matched both; only MAX(id) as a real
// tie-breaker can tell them apart.
// =======================================================================
{
  const rows = [
    {
      channel_id: 'ADRENALINE SPICA LIFE', program_id: 'prog-buelens',
      title: 'Affaire Buelens', subtitle: null, description: 'First real reported timing', category: null,
      start_at: '2026-09-17T20:28:50.924Z', end_at: '2026-09-17T21:08:37.671Z',
      duration_seconds: 2387, image_url: null, language: 'fr', has_error: 0,
      checked_at: '2026-09-17T18:03:00.000Z', id: 501, // the SAME real checked_at as the row below
    },
    {
      channel_id: 'ADRENALINE SPICA LIFE', program_id: 'prog-buelens',
      title: 'Affaire Buelens', subtitle: null, description: 'Second real reported timing, same real checked_at', category: null,
      start_at: '2026-09-17T20:28:50.924Z', end_at: '2026-09-17T21:08:37.671Z',
      duration_seconds: 2387, image_url: null, language: 'fr', has_error: 0,
      checked_at: '2026-09-17T18:03:00.000Z', id: 502, // genuinely later id — this is the real row that must win
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'ADRENALINE SPICA LIFE', sinceIso: '2026-09-17T18:00:00.000Z', untilIso: '2026-09-17T22:00:00.000Z' });

  check('the exact real bug scenario (same program_id, same checked_at) genuinely returns exactly ONE row, not a real duplicate block on the Frise', results.length === 1);
  check('the real surviving row is genuinely the one with the higher real id (MAX(id) tie-breaker), not an arbitrary one', results[0] && results[0].description === 'Second real reported timing, same real checked_at');
}

// =======================================================================
// Cédric, 2026-09-18, real FOURTH production incident, real annotated
// screenshot: "les heatmap sont tjrs fausses : ca affiche des cases
// horaires vides alors que c'est bien rempli dans le xml, meme la
// frise dit le contraire." Confirmed directly against real production
// data (channel 4747, "Una nuova vita al sole"): a real recurring
// show's own real program_id (resolveProgramIdentities' own real
// fuzzy-by-title path) can legitimately span several real, genuinely
// distinct airings hours apart within the very same real requested
// week — the THIRD fix's own PARTITION BY program_id kept only the
// single real most-recently-checked row for the whole real identity,
// silently erasing every other real, perfectly valid airing. ALL real
// distinct occurrences (gap > MATCH_TOLERANCE_MS between consecutive
// real start_at values) must now genuinely survive together.
// =======================================================================
{
  const rows = [
    { channel_id: 'chan-4747', program_id: 'prog-una-nuova-vita', title: 'Una nuova vita al sole (lundi 19h50)', start_at: '2026-09-14T19:50:00.000Z', end_at: '2026-09-14T20:43:00.000Z', checked_at: '2026-09-14T19:00:00.000Z' },
    { channel_id: 'chan-4747', program_id: 'prog-una-nuova-vita', title: 'Una nuova vita al sole (mardi 01h40)', start_at: '2026-09-15T01:40:00.000Z', end_at: '2026-09-15T02:33:00.000Z', checked_at: '2026-09-15T01:00:00.000Z' },
    { channel_id: 'chan-4747', program_id: 'prog-una-nuova-vita', title: 'Una nuova vita al sole (samedi 08h19)', start_at: '2026-09-19T08:19:00.000Z', end_at: '2026-09-19T09:12:00.000Z', checked_at: '2026-09-19T08:00:00.000Z' },
    { channel_id: 'chan-4747', program_id: 'prog-una-nuova-vita', title: 'Una nuova vita al sole (samedi 18h15)', start_at: '2026-09-19T18:15:00.000Z', end_at: '2026-09-19T19:08:00.000Z', checked_at: '2026-09-19T18:00:00.000Z' },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'chan-4747', sinceIso: '2026-09-14T00:00:00.000Z', untilIso: '2026-09-21T00:00:00.000Z' });

  check('all 4 real genuinely distinct occurrences of the real same recurring program_id genuinely survive together across the real full week', results.length === 4);
  check('the real Saturday 08h19 occurrence \u2014 the exact real slot the real Frise showed but the real Heatmap dropped \u2014 is genuinely present', results.some((r) => r.title.includes('08h19')));
  check('results genuinely stay sorted by real start time even with 4 real occurrences of the real same program_id mixed in', results[0].title.includes('lundi') && results[3].title.includes('18h15'));
}

// =======================================================================
// Cédric, 2026-09-25, real production bug report ("l'affichage de la
// frise des programmes a a nouveau ce bug d'empilements de
// programmes, c'est une regression" — channel JDS TV, Fri 25 Sep,
// 15:00-19:00). Confirmed directly against real production D1 data: an
// orphaned row with program_id IS NULL from an OLD check (2026-09-08)
// and a real IDENTIFIED row for the exact same (start_at, end_at) slot
// from a NEWER check (2026-09-24) both survived to the final merge —
// each one's own dedup logic (byIdentityRawStmt/dedupeByProgramIdCluster
// for the identified row, the bySlotStmt ROW_NUMBER partition for the
// orphaned row) only ever looks within its own path, never across the
// two. A genuinely new class of duplicate, distinct from every one
// fixed 2026-09-17/18 (all WITHIN one path).
// =======================================================================
{
  const rows = [
    {
      channel_id: 'JDSTV', program_id: null,
      title: 'Hexagone : Les Capétiens', subtitle: null, description: null, category: null,
      start_at: '2026-09-25T15:01:32.000Z', end_at: '2026-09-25T15:52:23.000Z',
      duration_seconds: 3051, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-08T13:01:01.433Z', id: 1834588, // real orphaned row, never resolved to an identity
    },
    {
      channel_id: 'JDSTV', program_id: 'prog-hexagone-capetiens',
      title: 'Hexagone : Les Capétiens', subtitle: 'L’histoire de France à travers ses routes', description: null, category: null,
      start_at: '2026-09-25T15:01:32.000Z', end_at: '2026-09-25T15:52:23.000Z', // exact same real slot
      duration_seconds: 3051, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-24T09:00:57.440Z', id: 7270216, // real newer check, correctly identified
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'JDSTV', sinceIso: '2026-09-25T15:00:00.000Z', untilIso: '2026-09-25T19:00:00.000Z' });
  const matches = results.filter((r) => r.title === 'Hexagone : Les Capétiens');

  check('the real JDS TV empilement bug: exactly ONE entry for this slot, not two', matches.length === 1);
  check('the surviving entry is the real IDENTIFIED row, not the orphaned NULL-program_id one', matches[0] && matches[0].subtitle === 'L’histoire de France à travers ses routes');
}

// =======================================================================
// The orphaned-vs-identified cross-path fix must not swallow a real
// orphaned row that has no identified counterpart at all — the
// fallback path stays exactly as before for every slot that's
// genuinely never been identified.
// =======================================================================
{
  const rows = [
    {
      channel_id: 'JDSTV', program_id: null,
      title: 'Never Identified', subtitle: null, description: null, category: null,
      start_at: '2026-09-25T20:00:00.000Z', end_at: '2026-09-25T20:30:00.000Z',
      duration_seconds: 1800, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-08T13:01:01.433Z',
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'JDSTV', sinceIso: '2026-09-25T00:00:00.000Z', untilIso: '2026-09-26T00:00:00.000Z' });

  check('an orphaned row with no identified counterpart still survives, unaffected by the cross-path fix', results.length === 1 && results[0].title === 'Never Identified');
}

// =======================================================================
// Cédric, 2026-09-25, real SECOND report the same day, after the first
// fix above was deployed and the bug persisted: "deployé et tjrs meme
// pb ... il ne peut pas y avoir de doublons ni d'orphelins ou
// l'ingestion est completement buggué." Confirmed directly against
// real JDS TV production data: 7 separate real checks across
// 2026-09-24/25 each reported an internally coherent (non-overlapping)
// schedule for the same real 4h window, but the schedule was being
// actively revised as a live event approached — each check's own
// programs resolved to a genuinely DIFFERENT program_id (title/timing
// drifted past program-identities.js's own fuzzy-match tolerance), so
// every version survived byIdentityRawStmt/dedupeByProgramIdCluster on
// its own merits (never a per-identity bug) and only overlapped once
// merged together on the same real timeline — 44 real rows crammed
// into one real 4h window. resolveOverlapsByRecency must resolve this
// directly: two DIFFERENT real identities whose ranges genuinely
// overlap can never both be real; the more recently checked one wins.
// =======================================================================
{
  const rows = [
    // An older check's coarse placeholder block for the whole evening.
    {
      channel_id: 'JDSTV', program_id: 'prog-pape-papamobile',
      title: 'Le pape Léon XIV en papamobile à Paris', subtitle: null, description: null, category: null,
      start_at: '2026-09-25T14:15:06.000Z', end_at: '2026-09-25T16:55:06.000Z',
      duration_seconds: 9600, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-24T09:00:57.440Z', // older check
    },
    // A newer check's real, finer-grained breakdown of the exact same window — a genuinely different identity, overlapping the block above.
    {
      channel_id: 'JDSTV', program_id: 'prog-je-vous-salue-marie',
      title: 'Je vous salue Marie', subtitle: 'Entretien avec le Pape François', description: null, category: null,
      start_at: '2026-09-25T14:20:27.000Z', end_at: '2026-09-25T15:59:45.000Z',
      duration_seconds: 5958, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-25T10:01:06.772Z', // newer check, genuinely overlaps the block above
    },
    // A real, genuinely non-overlapping program from the same newer check — must survive untouched.
    {
      channel_id: 'JDSTV', program_id: 'prog-souffle-notre-dame',
      title: 'Le Souffle de Notre-Dame', subtitle: null, description: null, category: null,
      start_at: '2026-09-25T18:46:26.000Z', end_at: '2026-09-25T19:12:32.000Z',
      duration_seconds: 1566, image_url: null, language: null, has_error: 0,
      checked_at: '2026-09-25T10:01:06.772Z',
    },
  ];
  const db = makeFakeD1(rows);
  const results = await queryProgramsInRange(db, { channelId: 'JDSTV', sinceIso: '2026-09-25T14:00:00.000Z', untilIso: '2026-09-25T20:00:00.000Z' });

  check('the real second, bigger JDS TV pile-up: the older overlapping placeholder block is gone', !results.some((r) => r.title === 'Le pape Léon XIV en papamobile à Paris'));
  check('the newer, overlapping, genuinely different-identity program wins instead', results.some((r) => r.title === 'Je vous salue Marie'));
  check('a real non-overlapping program from either check is never touched by overlap resolution', results.some((r) => r.title === 'Le Souffle de Notre-Dame'));
  check('exactly 2 real programs survive for this window, not 3 stacked on top of each other', results.length === 2);
}

// =======================================================================
// Direct unit tests for resolveOverlapsByRecency itself — the general
// mechanism the fix above relies on.
// =======================================================================
{
  const older = { id: 1, title: 'Older', start_at: '2026-09-25T10:00:00.000Z', end_at: '2026-09-25T11:00:00.000Z', checked_at: '2026-09-24T00:00:00.000Z' };
  const newerOverlapping = { id: 2, title: 'Newer overlapping', start_at: '2026-09-25T10:30:00.000Z', end_at: '2026-09-25T11:30:00.000Z', checked_at: '2026-09-25T00:00:00.000Z' };
  const winners = resolveOverlapsByRecency([older, newerOverlapping]);
  check('resolveOverlapsByRecency: two overlapping rows keep only the more recently checked one', winners.length === 1 && winners[0].title === 'Newer overlapping');

  const nonOverlappingA = { id: 3, title: 'A', start_at: '2026-09-25T08:00:00.000Z', end_at: '2026-09-25T09:00:00.000Z', checked_at: '2026-09-20T00:00:00.000Z' };
  const nonOverlappingB = { id: 4, title: 'B', start_at: '2026-09-25T09:00:00.000Z', end_at: '2026-09-25T10:00:00.000Z', checked_at: '2026-09-25T00:00:00.000Z' };
  const winners2 = resolveOverlapsByRecency([nonOverlappingA, nonOverlappingB]);
  check('resolveOverlapsByRecency: two genuinely non-overlapping rows both survive, regardless of recency', winners2.length === 2);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
