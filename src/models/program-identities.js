// models/program-identities.js — persistent program identity,
// Cédric's explicit decision (2026-08-25): build an internal
// identifier now (UUID + fuzzy title/schedule matching) rather than
// wait on providers to add their own persistent program ids. This is
// the concrete answer to the OKAST Ad Server V7 context endpoint
// spec's own blocking question (section 10) for the PROGRAM half of
// it — see migrations/0011_ad_load_breaks_stable_id.sql for the
// separate, unrelated AD BREAK half (a different data source
// entirely, resolved differently: OKAST's own future persistent
// break id, not a fuzzy match, since a break's own schedule shift is
// harder to disambiguate from a genuinely new break than a program's
// is from a genuinely new program).
//
// programs itself is NEVER touched here beyond writing its own
// program_id column after the fact — it stays fully insert-only, per
// migrations/0001_init.sql's own deliberate design (change-detection
// needs old and new snapshot rows to coexist). This module runs as a
// SEPARATE resolution pass, once per check/refresh, right after
// insertPrograms has already written the fresh batch.

// A first-pass approximation, not calibrated against real correction
// patterns yet — documented as a literal constant (same posture as
// every other un-calibrated threshold in this codebase, e.g.
// buildProgrammingInsights' own thresholds) rather than buried logic,
// so it's easy to find and retune once real usage shows whether a
// genuine schedule correction typically falls well inside or outside
// this window.
export const MATCH_TOLERANCE_MS = 3 * 60 * 60 * 1000; // 3 hours

function isUsableUid(program) {
  return Boolean(program.uid) && program.id_scheme && program.id_scheme !== 'none' && program.id_scheme !== 'unknown';
}

/**
 * Resolves a stable program_id for every program in a freshly-checked
 * batch, creating a new identity where none exists yet and updating
 * an existing one's own last-seen title/start_at otherwise. Writes
 * BOTH program_identities (the registry) and programs.program_id (so
 * the rest of the app, including the future context endpoint, can
 * read program_id directly off programs without a join).
 *
 * Matching, per program, in priority order:
 *   1. Exact match by (channel_id, uid) when the program carries a
 *      genuinely usable source id (id_scheme not 'none'/'unknown') —
 *      immune to schedule corrections entirely, the strong path.
 *   2. Cédric, 2026-09-07, real production evidence (Canal 32): exact
 *      match on (start_at, end_at) alone, regardless of title — see
 *      migration 0016's own full comment. A real feed can genuinely
 *      report a slightly different title for the exact same real
 *      broadcast slot between two checks (confirmed directly: title
 *      and subtitle literally swapped between two checks in Canal
 *      32's own feed) — requiring an exact title match on top of the
 *      schedule match (the OLD fuzzy path below) meant this alone
 *      created a genuinely new identity every single time the title
 *      drifted, even though the schedule never changed at all. Two
 *      genuinely different real programs sharing the identical exact
 *      start AND end on one real channel is realistically never true
 *      for a linear EPG (a channel airs one program at a time) — a
 *      far safer signal than title.
 *   3. Otherwise, fuzzy match: same title, existing identity's own
 *      last_seen_start_at within MATCH_TOLERANCE_MS of this program's
 *      start — the closest unclaimed candidate wins. Processed in
 *      start-time order so an earlier program in the batch always
 *      gets first claim on the closest existing identity, and a
 *      candidate is never matched to two different programs in the
 *      same batch.
 *   4. No match found by any path -> a brand new identity.
 *
 * The candidate-identity query is bounded to a window around this
 * batch's own start_at range (not a channel's entire identity
 * history, which can span the full 90-day retention window) — cheap
 * even for a channel with a long, dense history.
 *
 * @returns {{ resolved: number, created: number, matched: number }}
 */
export async function resolveProgramIdentities(db, { channelId, checkedAt, programs }) {
  if (!channelId || !programs || !programs.length) return { resolved: 0, created: 0, matched: 0 };

  const withStart = programs
    .map((p, i) => ({ p, i, startMs: Date.parse(p.start) }))
    .filter((x) => x.p && x.p.title && !Number.isNaN(x.startMs));
  if (!withStart.length) return { resolved: 0, created: 0, matched: 0 };

  const minMs = Math.min(...withStart.map((x) => x.startMs)) - MATCH_TOLERANCE_MS;
  const maxMs = Math.max(...withStart.map((x) => x.startMs)) + MATCH_TOLERANCE_MS;

  const candidatesRes = await db
    .prepare(`SELECT id, match_key, title, last_seen_start_at, last_seen_end_at FROM program_identities WHERE channel_id = ? AND last_seen_start_at >= ? AND last_seen_start_at <= ?`)
    .bind(channelId, new Date(minMs).toISOString(), new Date(maxMs).toISOString())
    .all();
  const candidates = candidatesRes.results || [];

  const byMatchKey = new Map(candidates.filter((c) => c.match_key).map((c) => [c.match_key, c]));
  const fuzzyPool = candidates.filter((c) => !c.match_key);
  const claimedFuzzy = new Set();

  const ordered = withStart.slice().sort((a, b) => a.startMs - b.startMs);

  const newIdentities = []; // { id, matchKey, title, startAt, endAt }
  const updatedIdentities = []; // { id, title, startAt, endAt }
  const programUpdates = []; // { programId, channelId, checkedAt, title, startAt }
  let created = 0;
  let matched = 0;

  for (const { p, startMs } of ordered) {
    const usableUid = isUsableUid(p) ? p.uid : null;
    let identityId;

    if (usableUid && byMatchKey.has(usableUid)) {
      identityId = byMatchKey.get(usableUid).id;
      updatedIdentities.push({ id: identityId, title: p.title, startAt: p.start, endAt: p.end });
      matched++;
    } else if (usableUid) {
      identityId = crypto.randomUUID();
      byMatchKey.set(usableUid, { id: identityId, match_key: usableUid, title: p.title, last_seen_start_at: p.start, last_seen_end_at: p.end });
      newIdentities.push({ id: identityId, matchKey: usableUid, title: p.title, startAt: p.start, endAt: p.end });
      created++;
    } else {
      let exactScheduleMatch = null;
      for (const c of fuzzyPool) {
        if (claimedFuzzy.has(c.id)) continue;
        if (c.last_seen_start_at === p.start && c.last_seen_end_at === p.end) {
          exactScheduleMatch = c;
          break; // exact match on the real schedule itself — no need to keep looking for a "closer" one, there shouldn't be a second real candidate sharing this exact same slot
        }
      }

      if (exactScheduleMatch) {
        identityId = exactScheduleMatch.id;
        claimedFuzzy.add(exactScheduleMatch.id);
        updatedIdentities.push({ id: identityId, title: p.title, startAt: p.start, endAt: p.end });
        matched++;
      } else {
        let best = null;
        let bestDelta = Infinity;
        for (const c of fuzzyPool) {
          if (claimedFuzzy.has(c.id) || c.title !== p.title) continue;
          const delta = Math.abs(Date.parse(c.last_seen_start_at) - startMs);
          if (delta <= MATCH_TOLERANCE_MS && delta < bestDelta) {
            best = c;
            bestDelta = delta;
          }
        }
        if (best) {
          identityId = best.id;
          claimedFuzzy.add(best.id);
          updatedIdentities.push({ id: identityId, title: p.title, startAt: p.start, endAt: p.end });
          matched++;
        } else {
          identityId = crypto.randomUUID();
          newIdentities.push({ id: identityId, matchKey: null, title: p.title, startAt: p.start, endAt: p.end });
          created++;
        }
      }
    }

    programUpdates.push({ programId: identityId, title: p.title, startAt: p.start });
  }

  const batch = [];

  if (newIdentities.length) {
    // Real uid-backed identities use INSERT ... ON CONFLICT DO UPDATE
    // (safe against a genuinely concurrent check on the same channel
    // racing to create the same uid's identity first) — fuzzy-path
    // identities (matchKey null) never hit a real SQL conflict on
    // this UNIQUE(channel_id, match_key) constraint (SQLite treats
    // every NULL as distinct), so a plain INSERT is correct for them
    // too, just via the exact same statement.
    const insertStmt = db.prepare(
      `INSERT INTO program_identities (id, channel_id, match_key, title, last_seen_start_at, last_seen_end_at, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(channel_id, match_key) DO UPDATE SET
         title = excluded.title,
         last_seen_start_at = excluded.last_seen_start_at,
         last_seen_end_at = excluded.last_seen_end_at,
         last_seen_at = excluded.last_seen_at`
    );
    for (const r of newIdentities) {
      batch.push(insertStmt.bind(r.id, channelId, r.matchKey, r.title, r.startAt, r.endAt, checkedAt, checkedAt));
    }
  }

  if (updatedIdentities.length) {
    const updateStmt = db.prepare(`UPDATE program_identities SET title = ?, last_seen_start_at = ?, last_seen_end_at = ?, last_seen_at = ? WHERE id = ?`);
    for (const r of updatedIdentities) {
      batch.push(updateStmt.bind(r.title, r.startAt, r.endAt, checkedAt, r.id));
    }
  }

  // programs stays insert-only — this only ever fills in the
  // program_id column on the rows THIS SAME check just inserted,
  // matched by the same natural key insertPrograms itself wrote them
  // with (channel_id + checked_at + title + start_at). A duplicate
  // title+start_at within one feed (rare, but not impossible) updates
  // more than one row identically — harmless, since they'd resolve to
  // the same identity anyway given the same signature.
  const programUpdateStmt = db.prepare(
    `UPDATE programs SET program_id = ? WHERE channel_id = ? AND checked_at = ? AND title = ? AND start_at = ?`
  );
  for (const r of programUpdates) {
    batch.push(programUpdateStmt.bind(r.programId, channelId, checkedAt, r.title, r.startAt));
  }

  if (batch.length) await db.batch(batch);

  return { resolved: programUpdates.length, created, matched };
}
