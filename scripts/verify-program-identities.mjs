import { resolveProgramIdentities, MATCH_TOLERANCE_MS } from '../src/models/program-identities.js';

function makeFakeD1() {
  const identities = new Map(); // id -> row
  const programs = new Map(); // key: channel_id|checked_at|title|start_at -> program_id

  return {
    _identities: identities,
    _programs: programs,
    prepare(sql) {
      const isIdentitySelect = /SELECT id, match_key, title, last_seen_start_at, last_seen_end_at FROM program_identities/i.test(sql);
      const isIdentityInsert = /INSERT INTO program_identities/i.test(sql);
      const isIdentityUpdate = /UPDATE program_identities SET/i.test(sql);
      const isProgramsUpdate = /UPDATE programs SET program_id/i.test(sql);
      return {
        bind(...args) {
          return {
            async run() {
              if (isIdentityInsert) {
                const [id, channelId, matchKey, title, lastSeenStartAt, lastSeenEndAt, firstSeenAt, lastSeenAt] = args;
                const conflictKey = matchKey ? channelId + '|' + matchKey : null;
                if (conflictKey) {
                  const existing = [...identities.values()].find((r) => r.channel_id === channelId && r.match_key === matchKey);
                  if (existing) {
                    existing.title = title;
                    existing.last_seen_start_at = lastSeenStartAt;
                    existing.last_seen_end_at = lastSeenEndAt;
                    existing.last_seen_at = lastSeenAt;
                    return { meta: { changes: 1 } };
                  }
                }
                identities.set(id, { id, channel_id: channelId, match_key: matchKey, title, last_seen_start_at: lastSeenStartAt, last_seen_end_at: lastSeenEndAt, first_seen_at: firstSeenAt, last_seen_at: lastSeenAt });
              }
              if (isIdentityUpdate) {
                const [title, lastSeenStartAt, lastSeenEndAt, lastSeenAt, id] = args;
                const row = identities.get(id);
                if (row) { row.title = title; row.last_seen_start_at = lastSeenStartAt; row.last_seen_end_at = lastSeenEndAt; row.last_seen_at = lastSeenAt; }
              }
              if (isProgramsUpdate) {
                const [programId, channelId, checkedAt, title, startAt] = args;
                programs.set(`${channelId}|${checkedAt}|${title}|${startAt}`, programId);
              }
              return { meta: { changes: 1 } };
            },
            async all() {
              if (isIdentitySelect) {
                const [channelId, minIso, maxIso] = args;
                const results = [...identities.values()].filter((r) => r.channel_id === channelId && r.last_seen_start_at >= minIso && r.last_seen_start_at <= maxIso);
                return { results };
              }
              return { results: [] };
            },
          };
        },
      };
    },
    async batch(stmts) { return Promise.all(stmts.map((s) => s.run())); },
  };
}

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// 1. Exact uid match — re-checked, same uid -> same program_id
// =======================================================================
{
  const db = makeFakeD1();
  const p = { title: 'Le Journal', start: '2026-08-25T20:00:00.000Z', uid: 'okast-uuid-abc', id_scheme: 'okast_uuid' };

  await resolveProgramIdentities(db, { channelId: 'chan1', checkedAt: '2026-08-25T10:00:00.000Z', programs: [p] });
  const firstId = db._programs.get('chan1|2026-08-25T10:00:00.000Z|Le Journal|2026-08-25T20:00:00.000Z');
  check('a new identity is created on first sight', typeof firstId === 'string' && firstId.length > 0);

  await resolveProgramIdentities(db, { channelId: 'chan1', checkedAt: '2026-08-25T14:00:00.000Z', programs: [p] });
  const secondId = db._programs.get('chan1|2026-08-25T14:00:00.000Z|Le Journal|2026-08-25T20:00:00.000Z');
  check('a re-check with the SAME source uid resolves to the exact same program_id', firstId === secondId);
  check('exactly one identity row exists in program_identities, not two', db._identities.size === 1);
}

// =======================================================================
// 2. No uid, same title+start_at exactly -> same program_id
// =======================================================================
{
  const db = makeFakeD1();
  const p = { title: 'Sans Uid Show', start: '2026-08-25T21:00:00.000Z', uid: null, id_scheme: 'none' };
  await resolveProgramIdentities(db, { channelId: 'chan2', checkedAt: '2026-08-25T09:00:00.000Z', programs: [p] });
  const firstId = db._programs.get('chan2|2026-08-25T09:00:00.000Z|Sans Uid Show|2026-08-25T21:00:00.000Z');

  await resolveProgramIdentities(db, { channelId: 'chan2', checkedAt: '2026-08-25T13:00:00.000Z', programs: [p] });
  const secondId = db._programs.get('chan2|2026-08-25T13:00:00.000Z|Sans Uid Show|2026-08-25T21:00:00.000Z');
  check('no source uid, but identical title+start_at re-checked -> same program_id (exact fuzzy match)', firstId === secondId);
}

// =======================================================================
// 3. No uid, same title, start_at shifted WITHIN tolerance -> same program_id
// =======================================================================
{
  const db = makeFakeD1();
  const original = { title: 'Corrected Show', start: '2026-08-25T22:00:00.000Z', uid: null, id_scheme: 'unknown' };
  await resolveProgramIdentities(db, { channelId: 'chan3', checkedAt: '2026-08-25T09:00:00.000Z', programs: [original] });
  const firstId = db._programs.get('chan3|2026-08-25T09:00:00.000Z|Corrected Show|2026-08-25T22:00:00.000Z');

  // Shifted by 1 hour -- well within the 3h tolerance
  const corrected = { title: 'Corrected Show', start: '2026-08-25T23:00:00.000Z', uid: null, id_scheme: 'unknown' };
  await resolveProgramIdentities(db, { channelId: 'chan3', checkedAt: '2026-08-25T13:00:00.000Z', programs: [corrected] });
  const secondId = db._programs.get('chan3|2026-08-25T13:00:00.000Z|Corrected Show|2026-08-25T23:00:00.000Z');
  check('a real schedule correction (1h shift, within the 3h tolerance) still resolves to the SAME program_id -- the actual property this whole design exists for', firstId === secondId);

  // A THIRD check, matched against the now-updated last_seen_start_at (23:00), shifted again by another hour to 00:00 the next day
  const correctedAgain = { title: 'Corrected Show', start: '2026-08-26T00:00:00.000Z', uid: null, id_scheme: 'unknown' };
  await resolveProgramIdentities(db, { channelId: 'chan3', checkedAt: '2026-08-25T16:00:00.000Z', programs: [correctedAgain] });
  const thirdId = db._programs.get('chan3|2026-08-25T16:00:00.000Z|Corrected Show|2026-08-26T00:00:00.000Z');
  check('a SECOND correction, matched against the identity\u2019s own UPDATED last_seen_start_at (not the original stale sighting), still resolves to the same identity', firstId === thirdId);
}

// =======================================================================
// 4. No uid, same title, start_at shifted BEYOND tolerance -> different program_id
// =======================================================================
{
  const db = makeFakeD1();
  const original = { title: 'Replaced Show', start: '2026-08-25T10:00:00.000Z', uid: null, id_scheme: 'none' };
  await resolveProgramIdentities(db, { channelId: 'chan4', checkedAt: '2026-08-25T05:00:00.000Z', programs: [original] });
  const firstId = db._programs.get('chan4|2026-08-25T05:00:00.000Z|Replaced Show|2026-08-25T10:00:00.000Z');

  // Shifted by 6 hours -- well beyond the 3h tolerance -> a genuinely new identity, not force-matched
  const farShifted = { title: 'Replaced Show', start: '2026-08-25T16:00:00.000Z', uid: null, id_scheme: 'none' };
  await resolveProgramIdentities(db, { channelId: 'chan4', checkedAt: '2026-08-25T12:00:00.000Z', programs: [farShifted] });
  const secondId = db._programs.get('chan4|2026-08-25T12:00:00.000Z|Replaced Show|2026-08-25T16:00:00.000Z');
  check('a shift well beyond tolerance (6h) is treated as a genuinely different program, not force-matched to the old identity', firstId !== secondId);
}

// =======================================================================
// 5. Multiple distinct programs (different titles) in the same batch never cross-match
// =======================================================================
{
  const db = makeFakeD1();
  const batch1 = [
    { title: 'Show A', start: '2026-08-25T08:00:00.000Z', uid: null, id_scheme: 'none' },
    { title: 'Show B', start: '2026-08-25T09:00:00.000Z', uid: null, id_scheme: 'none' },
  ];
  await resolveProgramIdentities(db, { channelId: 'chan5', checkedAt: '2026-08-25T01:00:00.000Z', programs: batch1 });
  const idA = db._programs.get('chan5|2026-08-25T01:00:00.000Z|Show A|2026-08-25T08:00:00.000Z');
  const idB = db._programs.get('chan5|2026-08-25T01:00:00.000Z|Show B|2026-08-25T09:00:00.000Z');
  check('two genuinely different titles in the same batch get two distinct identities', idA !== idB);
}

// =======================================================================
// 6. Multiple SAME-title airings the same day (reruns) each keep their own distinct identity
// =======================================================================
{
  const db = makeFakeD1();
  const batch = [
    { title: 'Rerun Show', start: '2026-08-25T06:00:00.000Z', uid: null, id_scheme: 'none' },
    { title: 'Rerun Show', start: '2026-08-25T18:00:00.000Z', uid: null, id_scheme: 'none' }, // 12h apart, well beyond tolerance -- a genuinely separate airing
  ];
  const result = await resolveProgramIdentities(db, { channelId: 'chan6', checkedAt: '2026-08-25T01:00:00.000Z', programs: batch });
  const id1 = db._programs.get('chan6|2026-08-25T01:00:00.000Z|Rerun Show|2026-08-25T06:00:00.000Z');
  const id2 = db._programs.get('chan6|2026-08-25T01:00:00.000Z|Rerun Show|2026-08-25T18:00:00.000Z');
  check('two same-title airings far apart in the same batch resolve to two DISTINCT identities, not merged into one', id1 !== id2);
  check('the resolution result correctly reports 2 created, 0 matched for this fresh batch', result.created === 2 && result.matched === 0);
}

// =======================================================================
// 7. Two NEW same-title programs close together in ONE batch never both claim the same slot
// =======================================================================
{
  const db = makeFakeD1();
  // Seed one existing identity.
  await resolveProgramIdentities(db, { channelId: 'chan7', checkedAt: '2026-08-25T01:00:00.000Z', programs: [
    { title: 'Close Pair', start: '2026-08-25T10:00:00.000Z', uid: null, id_scheme: 'none' },
  ] });
  const seededId = db._programs.get('chan7|2026-08-25T01:00:00.000Z|Close Pair|2026-08-25T10:00:00.000Z');

  // Now a batch with TWO close same-title candidates, both within tolerance of the seeded identity's last_seen_start_at.
  const result = await resolveProgramIdentities(db, { channelId: 'chan7', checkedAt: '2026-08-25T05:00:00.000Z', programs: [
    { title: 'Close Pair', start: '2026-08-25T10:30:00.000Z', uid: null, id_scheme: 'none' }, // closer -- should claim the existing identity
    { title: 'Close Pair', start: '2026-08-25T11:30:00.000Z', uid: null, id_scheme: 'none' }, // further -- must get its OWN new identity, not double-claim
  ] });
  const claimant = db._programs.get('chan7|2026-08-25T05:00:00.000Z|Close Pair|2026-08-25T10:30:00.000Z');
  const other = db._programs.get('chan7|2026-08-25T05:00:00.000Z|Close Pair|2026-08-25T11:30:00.000Z');
  check('the closer candidate claims the existing seeded identity', claimant === seededId);
  check('the second, further candidate does NOT also claim the same identity -- gets its own new one instead', other !== seededId && other !== claimant);
  check('resolution correctly reports 1 matched (the closer one) + 1 created (the one that lost the claim)', result.matched === 1 && result.created === 1);
}

// --- Cédric, 2026-09-07, real production evidence (Canal 32): the
// exact same real broadcast slot reported with a genuinely different
// title on two separate real checks (title/subtitle literally
// swapped) — a title-exact fuzzy match alone created a genuinely new
// identity every time. Confirms the new exact-schedule match path
// (tried before the title+tolerance fallback) recognizes this as the
// SAME real program regardless of the title drift. ---
{
  const db = makeFakeD1();
  await resolveProgramIdentities(db, { channelId: 'chan8', checkedAt: '2026-09-05T10:00:00.000Z', programs: [
    { title: 'Le Grand JT des Territoires', start: '2026-09-07T16:00:00.000Z', end: '2026-09-07T16:30:00.000Z', uid: null, id_scheme: 'none' },
  ] });
  const originalId = db._programs.get('chan8|2026-09-05T10:00:00.000Z|Le Grand JT des Territoires|2026-09-07T16:00:00.000Z');

  const result = await resolveProgramIdentities(db, { channelId: 'chan8', checkedAt: '2026-09-07T18:00:00.000Z', programs: [
    { title: 'Le Grand JT des Territoires du samedi 5 septembre 2026', start: '2026-09-07T16:00:00.000Z', end: '2026-09-07T16:30:00.000Z', uid: null, id_scheme: 'none' },
  ] });
  const reCheckedId = db._programs.get('chan8|2026-09-07T18:00:00.000Z|Le Grand JT des Territoires du samedi 5 septembre 2026|2026-09-07T16:00:00.000Z');

  check('a genuinely different title at the exact same schedule still resolves to the SAME real identity — the actual bug this fix exists for', reCheckedId === originalId);
  check('this exact-schedule match is genuinely reported as "matched", not "created" — a real second identity was never made', result.matched === 1 && result.created === 0);
  check('exactly one real identity row exists overall, not two, despite the genuinely different title', db._identities.size === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
