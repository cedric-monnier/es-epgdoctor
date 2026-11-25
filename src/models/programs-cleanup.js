// programs-cleanup.js — rétention et nettoyage : suppression au-delà de la rétention, doublons, relevés redondants, créneaux d'identité en double.
// (Extrait de models/programs.js en 1.10.86 — aucun changement de comportement.)

import { insertPrograms } from './programs-write.js';
import { queryProgramsInRange } from './programs-read.js';
import { diagnoseChannelIdentityCoverage } from './programs-stats.js';

export const RETENTION_DAYS = 180; // 6 mois (Cédric, 2026-09-30) — était 90

/**
 * Deletes rows older than cutoffIso in bounded batches rather than one
 * giant DELETE — a single unbounded statement risks timing out once
 * there's genuinely a lot to purge (e.g. the first cleanup after 90
 * days of active use). Each batch targets a LIMITed subquery (portable
 * standard SQL — "DELETE ... LIMIT" itself isn't guaranteed available
 * on every SQLite build) and loops until a batch comes back smaller
 * than requested, meaning nothing old is left.
 */
export async function deleteOlderThan(db, cutoffIso, batchSize = 2000) {
  let totalDeleted = 0;
  // Safety cap, not an expected ceiling — 500 batches * 2000 rows is
  // 1M rows in one cron run; if that's ever not enough, batchSize or
  // the retention window itself needs revisiting, not a bigger loop.
  const MAX_BATCHES = 500;

  for (let i = 0; i < MAX_BATCHES; i++) {
    const res = await db
      .prepare('DELETE FROM programs WHERE id IN (SELECT id FROM programs WHERE checked_at < ? LIMIT ?)')
      .bind(cutoffIso, batchSize)
      .run();
    const changed = res.meta?.changes ?? 0;
    totalDeleted += changed;
    if (changed < batchSize) break; // fewer than a full batch = nothing old left
  }
  return { deleted: totalDeleted };
}

/** Called from the scheduled (cron) handler — see src/index.js. */
export async function runRetentionCleanup(db) {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return deleteOlderThan(db, cutoff);
}

// Cédric, 2026-09-07: "il ya un trou dans la frise, entre 17h et 20
// maintenant, pourtant la densité dit 100%" — traced to real
// production evidence (Canal 32's own /channel-heatmap and
// /channel-history JSON, pasted in full): dozens of rows sharing the
// exact same channel_id/title/start_at/end_at/checked_at, already
// sitting in D1 from before insertPrograms' own dedup-at-insert fix
// (1.9.34) existed. That fix only ever prevents FUTURE duplicate
// writes — it genuinely cannot touch rows already persisted. And
// unlike the initially-assumed "self-healing on the next check"
// (wrong, corrected here): a live EPG feed generally only reports
// upcoming programs, not ones that have already aired — a fresh
// check run today never re-writes a row for a time slot already in
// the past, so the OLD duplicate batch for that exact slot is never
// superseded by a newer checked_at and just sits there forever
// (confirmed directly: Cédric re-ran "Actualiser" on Canal 32 and
// genuinely saw no change at all).
//
// One-time, global (not scoped to one channel — the same underlying
// feed-duplication bug could plausibly affect other channels too,
// never yet reported simply because nobody looked at their own raw
// JSON as closely as Canal 32's was here) cleanup: keeps the single
// lowest-rowid row per real (channel_id, start_at, end_at, checked_at)
// group, deletes every other row in that same group. Cédric,
// 2026-09-07: "base la déduplication sur les horaires seuls" — title
// deliberately dropped from this grouping key after real production
// evidence showed it running once and reporting 0 deleted, even
// though genuine duplicates existed: the same real broadcast slot had
// been reported with a genuinely different title on separate real
// checks (title/subtitle literally swapped), so a title-inclusive key
// never recognized them as the same real duplicate group in the first
// place — the same real fix already applied to insertPrograms's own
// dedup-at-insert key and resolveProgramIdentities's own exact-schedule
// match path (see migration 0016's own full comment). checked_at
// deliberately stays IN the key — this cleanup targets duplicates
// written within the SAME real check, not across different ones
// (that's what the read-side MAX(checked_at)-per-slot logic already
// handles). Genuinely safe to run more than once — a table with no
// duplicates left simply reports 0 deleted, never throws or misbehaves.
//
// Cédric, 2026-09-08, real code-analysis finding: this originally ran
// a single unbounded GROUP BY across the entire programs table in one
// call — the exact same query shape that genuinely hit D1's own
// memory ceiling elsewhere in this file once real duplicate volume
// grew large enough ("D1_ERROR: out of memory: SQLITE_NOMEM", see
// collapseRedundantProgramSnapshots's own comment for the full real
// incident). Never actually reproduced here — but flagged and fixed
// proactively rather than waiting for it to happen for real a second
// time. Restructured into the exact same real bounded-batch shape
// already established by collapseRedundantProgramSnapshots and
// collapseDuplicateIdentitySlots right below: each batch finds a
// small number of real (channel_id, start_at, end_at, checked_at)
// groups that still have more than one row, cleans each one
// individually within a real batched D1 call, and repeats until
// nothing real is left or a safety cap is hit.
export async function deleteDuplicatePrograms(db, batchSize = 200) {
  let totalDeleted = 0;
  const MAX_BATCHES = 200;

  for (let i = 0; i < MAX_BATCHES; i++) {
    const candidatesRes = await db
      .prepare(
        `SELECT channel_id, start_at, end_at, checked_at FROM programs
         GROUP BY channel_id, start_at, end_at, checked_at
         HAVING COUNT(*) > 1
         LIMIT ?`
      )
      .bind(batchSize)
      .all();
    const groups = candidatesRes.results || [];
    if (!groups.length) break;

    const stmt = db.prepare(
      `DELETE FROM programs
       WHERE channel_id = ? AND start_at = ? AND end_at = ? AND checked_at = ?
       AND id NOT IN (
         SELECT MIN(id) FROM programs WHERE channel_id = ? AND start_at = ? AND end_at = ? AND checked_at = ?
       )`
    );
    const batchResults = await db.batch(
      groups.map((g) => stmt.bind(g.channel_id, g.start_at, g.end_at, g.checked_at, g.channel_id, g.start_at, g.end_at, g.checked_at))
    );
    for (const r of batchResults) totalDeleted += (r.meta && r.meta.changes) || 0;

    if (groups.length < batchSize) break; // fewer than a full batch = nothing genuinely duplicated left
  }

  return { deleted: totalDeleted };
}

// Cédric, 2026-09-07: "tjrs deleted 0" — even after the title was
// dropped from deleteDuplicatePrograms's own grouping key. A real,
// precise diagnostic rather than another speculative code change: if
// the "duplicate" rows genuinely share the same channel_id/start_at/
// end_at but DIFFERENT checked_at values (i.e. one row per separate
// real check over time, not several rows from a single batch), this
// cleanup's own real WHERE clause (checked_at included, by design —
// see its own comment) would correctly never touch them, since it
// only ever targets duplicates written within the SAME check. This
// read-only query surfaces exactly that distinction directly, so the
// next real fix (if one is needed) is based on real evidence, not
// another guess.
// Cédric, 2026-09-08, real code-analysis finding: this GROUP BY runs
// across the entire programs table with no WHERE clause — the same
// real query shape that genuinely hit D1's own memory ceiling
// elsewhere in this file once real duplicate volume grew large enough
// ("D1_ERROR: out of memory: SQLITE_NOMEM", see
// collapseRedundantProgramSnapshots's own comment for the full real
// incident). The caller (handleDiagnoseDuplicatePrograms) already
// wraps this in a real try/catch, so a genuine D1 memory error here
// was never a crash — just an unhelpful 500. Real fix: an optional
// channelId narrows the GROUP BY's own real input set directly,
// rather than merely handling the failure more gracefully after the
// fact — same real precedent already established by
// diagnoseChannelIdentityCoverage right below.
export async function diagnoseDuplicatePrograms(db, limit = 20, channelId = null) {
  const whereClause = channelId ? 'WHERE channel_id = ?' : '';
  const stmt = db.prepare(
    `SELECT channel_id, start_at, end_at,
            COUNT(*) as row_count,
            COUNT(DISTINCT checked_at) as distinct_checked_at,
            COUNT(DISTINCT program_id) as distinct_program_ids
     FROM programs
     ${whereClause}
     GROUP BY channel_id, start_at, end_at
     HAVING COUNT(*) > 1
     ORDER BY row_count DESC
     LIMIT ?`
  );
  const res = channelId ? await stmt.bind(channelId, limit).all() : await stmt.bind(limit).all();
  return { groups: res.results || [] };
}

// Cédric, 2026-09-08: real production evidence (channel "Ina 70",
// surfaced by diagnoseDuplicatePrograms above): 133 real rows sharing
// the exact same channel_id/start_at/end_at, but genuinely only ONE
// distinct program_id among them — the identity system (1.9.36's own
// fix) was never the problem here at all; it correctly recognized
// every single one of these 133 checks as the same real program. The
// real issue: this insert-only table (deliberately, per
// migrations/0001's own header) writes a fresh row on EVERY check,
// even when genuinely nothing changed — 133 real re-confirmations of
// an unchanged broadcast slot, none of them carrying any real new
// information. queryProgramsInRange's own byIdentityStmt already
// logically collapses these to the single freshest row per
// program_id at READ time (MAX(checked_at) per identity) — so this
// cleanup changes NOTHING about what's actually displayed; it only
// removes physical rows that were already invisible to every real
// read query, but that every real query still had to scan and group
// to arrive at that same result. That's the real, concrete
// explanation for Cédric's own reported "l'affichage de cette map
// est super long" — more dead rows to sift through on every single
// request, not a new regression.
//
// Real production evidence, second round: a first version of this
// function ran one single unbounded GROUP BY across the ENTIRE
// programs table and genuinely hit Cloudflare D1's own real memory
// ceiling ("D1_ERROR: out of memory: SQLITE_NOMEM") — the real bug
// had clearly been running long enough, across enough channels, to
// accumulate more redundant rows than one query could safely group in
// memory at once. Restructured into real bounded batches (same real
// precedent already established by deleteOlderThan just above, for
// the exact same class of problem — a single unbounded DELETE risking
// exhaustion once there's genuinely a lot to process): each batch
// finds a small number of real program_ids that still have more than
// one row (a simple GROUP BY + HAVING, no JOIN, real index-friendly
// via idx_programs_identity_dedup's own (program_id, checked_at)
// ordering — genuinely lighter than the original query's own
// correlated JOIN + outer GROUP BY), then deletes each one's own
// redundant rows individually within a real batched D1 call. A safety
// cap (MAX_BATCHES) bounds total real work per invocation, same
// posture as deleteOlderThan's own — if that's ever not enough,
// batchSize needs revisiting, not a bigger loop.
//
// Deliberately separate from deleteDuplicatePrograms (which targets
// same-check duplicates via a strict checked_at match) — this targets
// the different real case: many DIFFERENT real checks over time, all
// resolved to the identical identity, none of them ever superseding
// the others because none of them ever needed to (byIdentityStmt
// already picks the freshest by itself) — but their sheer physical
// count is a real, measurable cost regardless.
//
// Genuinely safe: for any real program_id with more than one row,
// keeps only the single row with the real freshest checked_at (ties
// broken by the real lowest id) — deleting the rest can never change
// a single real read result, since byIdentityStmt was already
// ignoring them. Rows with no program_id at all (never resolved to an
// identity) are untouched — deleteDuplicatePrograms's own
// bySlotStmt-path dedup already covers those on its own terms.
export async function collapseRedundantProgramSnapshots(db, batchSize = 200) {
  let totalDeleted = 0;
  const MAX_BATCHES = 200;
  // 2026-10-08 : même correction que collapseRedundantProgramSnapshotsForChannel
  // (voir son commentaire) — seules les lignes d'une MÊME diffusion
  // (plages horaires qui se chevauchent) sont fusionnées ; les
  // rediffusions d'un même contenu (même program_id) sont conservées.
  // Un program_id légitimement présent plusieurs fois restant
  // « candidat » après nettoyage, on pagine par curseur sur program_id
  // plutôt que de relire indéfiniment les mêmes candidats.
  let cursor = '';

  for (let i = 0; i < MAX_BATCHES; i++) {
    const candidatesRes = await db
      .prepare(
        `SELECT program_id FROM programs
         WHERE program_id IS NOT NULL AND program_id > ?
         GROUP BY program_id
         HAVING COUNT(*) > 1
         ORDER BY program_id
         LIMIT ?`
      )
      .bind(cursor, batchSize)
      .all();
    const programIds = (candidatesRes.results || []).map((r) => r.program_id);
    if (!programIds.length) break;

    const stmt = db.prepare(
      `DELETE FROM programs
       WHERE program_id = ?
       AND start_at IS NOT NULL AND end_at IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM programs p2
         WHERE p2.program_id = programs.program_id
           AND p2.channel_id IS programs.channel_id
           AND p2.id != programs.id
           AND p2.start_at IS NOT NULL AND p2.end_at IS NOT NULL
           AND p2.start_at < programs.end_at AND p2.end_at > programs.start_at
           AND (p2.checked_at > programs.checked_at
                OR (p2.checked_at = programs.checked_at AND p2.id < programs.id))
       )`
    );
    const batchResults = await db.batch(programIds.map((programId) => stmt.bind(programId)));
    for (const r of batchResults) totalDeleted += (r.meta && r.meta.changes) || 0;

    cursor = programIds[programIds.length - 1];
    if (programIds.length < batchSize) break; // fewer than a full batch = nothing left to scan
  }

  return { deleted: totalDeleted };
}

// Cédric, 2026-09-25: "il faut dedoublonner et netoyer la base des
// doublons, c'est ingerable" — two separate asks. The cleanup above
// (collapseRedundantProgramSnapshots) handled the "nettoyer" half as a
// one-off pass across the whole historical table (production evidence,
// same day: 5 966 404 → 96 213 rows, ~7 GB → ~155 MB, distinct
// program_id count unchanged at 63 674 throughout — proof no real
// program was ever touched, only physical duplicate rows). This
// function is the "dedoublonner" half: called automatically after
// EVERY check (routes/doctor.js's runCheckAndPersist, right after
// resolveProgramIdentities) so the table stays clean going forward
// instead of silently re-accumulating the exact same redundancy over
// the following weeks.
//
// Deliberately NOT a change to insertPrograms's own insert-only write
// path, and deliberately NOT a change to the also-fragile
// resolveProgramIdentities (models/program-identities.js) — both stay
// exactly as they are, insert-only, no dedup at write time. This is
// the same real cleanup query as collapseRedundantProgramSnapshots
// above, just scoped to ONE channel_id right after that channel's own
// check instead of the whole table on a delayed, manual, whole-table
// pass. Scoping to a single channel keeps this genuinely cheap and
// safe to run unconditionally on every check: a channel's own row
// count is now, post-cleanup, always small (its accumulated history
// since its own last cleanup, never the whole table), so no batching
// loop is needed here the way the whole-table version above needs one
// — real production evidence already confirmed a single channel's
// full collapse (even the heaviest channel, ~480k rows, pre-cleanup)
// completes in one D1 call well under D1's own per-statement ceiling.
//
// Best-effort by design, same posture as resolveProgramIdentities's
// own call site: a failure here must never fail a check that has
// already succeeded and already persisted real data — the next check
// naturally retries this same cleanup for the same channel, since
// nothing about this function is destructive of anything the app
// actually reads (byIdentityStmt in queryProgramsInRange already only
// ever reads the single freshest row per program_id — see this file's
// own header on collapseRedundantProgramSnapshots for the full
// invariant this relies on).
export async function collapseRedundantProgramSnapshotsForChannel(db, channelId) {
  if (!channelId) return { deleted: 0 };
  // Pass 1 — same program_id, several snapshots OF THE SAME AIRING: keep
  // the freshest. 2026-10-08 (Cédric, Voyages & Saveurs / Radio Times) :
  // l'identité (match_key = assetID) est UNIQUE par chaîne, donc toutes
  // les rediffusions d'un même contenu partagent un program_id. L'ancien
  // critère « même program_id → ne garder que la ligne la plus récente »
  // effaçait donc toutes les rediffusions sauf une : une chaîne qui
  // tourne en boucle (6 h de grille par jour au lieu de 24 h) perdait
  // l'essentiel de sa grille à chaque contrôle. Deux lignes ne sont
  // désormais « la même diffusion » que si leurs plages horaires se
  // chevauchent (une chaîne linéaire ne diffuse qu'un programme à la
  // fois : deux diffusions distinctes ne peuvent pas se chevaucher ; une
  // correction d'horaire, elle, chevauche l'ancienne). La plus ancienne
  // des deux est supprimée ; départage : checked_at le plus récent, puis
  // id le plus petit (comme avant).
  const res = await db
    .prepare(
      `DELETE FROM programs
       WHERE channel_id = ?
       AND program_id IS NOT NULL
       AND start_at IS NOT NULL AND end_at IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM programs p2
         WHERE p2.program_id = programs.program_id
           AND p2.id != programs.id
           AND p2.start_at IS NOT NULL AND p2.end_at IS NOT NULL
           AND p2.start_at < programs.end_at AND p2.end_at > programs.start_at
           AND (p2.checked_at > programs.checked_at
                OR (p2.checked_at = programs.checked_at AND p2.id < programs.id))
       )`
    )
    .bind(channelId)
    .run();
  let deleted = (res.meta && res.meta.changes) || 0;

  // Pass 2 (2026-09-30) — same exact slot (channel_id, start_at, end_at),
  // regardless of program_id. Pass 1 alone left two families behind,
  // confirmed on production (channel 4161: 8 188 duplicated slots /
  // 9 202 surplus rows table-wide): (a) an older row with program_id
  // NULL (captured before identity resolution succeeded) next to a newer
  // row of the same slot that has one — pass 1 never touches NULL rows
  // and never sees them as superseded; (b) same slot with a different
  // program_id per row (pre-1.9.36 identity fossils). Cédric's own rule
  // ("base la déduplication sur les horaires seuls") makes the exact
  // slot the key. A real schedule correction changes start/end, so it is
  // never matched here. Keeper: freshest checked_at, then a row that has
  // a program_id, then lowest id.
  const res2 = await db
    .prepare(
      `DELETE FROM programs
       WHERE channel_id = ?
       AND id IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (
             PARTITION BY start_at, end_at
             ORDER BY checked_at DESC, (program_id IS NULL) ASC, id ASC
           ) AS rn
           FROM programs WHERE channel_id = ?
         ) WHERE rn > 1
       )`
    )
    .bind(channelId, channelId)
    .run();
  deleted += (res2.meta && res2.meta.changes) || 0;
  return { deleted };
}

// Cédric, 2026-09-08: real production evidence (Canal 32,
// surfaced by diagnoseDuplicatePrograms's own third real run): rows
// sharing the exact same channel_id/start_at/end_at, but this time
// with as many DISTINCT program_ids as rows (76 rows, 76 distinct
// program_ids) — a genuinely different real case from both cleanups
// above. deleteDuplicatePrograms targets same-check duplicates
// (identical checked_at); collapseRedundantProgramSnapshots targets
// many real checks resolved to the SAME identity. This is neither:
// these are the real leftover fossils of the pre-1.9.36 identity bug
// itself — every one of these rows dates from before that fix
// shipped, back when a title drifting between checks (even with an
// unchanged real schedule) made resolveProgramIdentities mint a
// genuinely new identity every single time, never recognizing any of
// them as the same real program. 1.9.36 stops this from happening
// going forward, but — as already flagged honestly in its own
// changelog entry — never retroactively merges identities already
// created before it shipped.
//
// Genuinely safe to collapse the same way as the rest of this
// project's own real dedup work (Cédric's own explicit "base la
// déduplication sur les horaires seuls"): since these rows share the
// literal exact same real start_at AND end_at, this was never a real
// schedule correction (the one legitimate case insert-only history
// exists to preserve, per migrations/0001's own header) — it's
// purely the bug's own fossil trail. Keeps only the single row with
// the real freshest checked_at per (channel_id, start_at, end_at),
// regardless of which program_id it happens to carry, deletes the
// rest. Same real bounded-batch posture as collapseRedundantProgramSnapshots
// right above (real production evidence already showed an unbounded
// GROUP BY over this whole table can genuinely hit D1's own memory
// ceiling) — each batch finds a small number of still-duplicated real
// slots (the same real query shape diagnoseDuplicatePrograms already
// runs safely), then cleans each one individually within a real
// batched D1 call.
export async function collapseDuplicateIdentitySlots(db, batchSize = 200) {
  let totalDeleted = 0;
  const MAX_BATCHES = 200;

  for (let i = 0; i < MAX_BATCHES; i++) {
    const candidatesRes = await db
      .prepare(
        `SELECT channel_id, start_at, end_at FROM programs
         GROUP BY channel_id, start_at, end_at
         HAVING COUNT(*) > 1
         LIMIT ?`
      )
      .bind(batchSize)
      .all();
    const slots = candidatesRes.results || [];
    if (!slots.length) break;

    const stmt = db.prepare(
      `DELETE FROM programs
       WHERE channel_id = ? AND start_at = ? AND end_at = ?
       AND id NOT IN (
         SELECT id FROM programs WHERE channel_id = ? AND start_at = ? AND end_at = ? ORDER BY checked_at DESC, id ASC LIMIT 1
       )`
    );
    const batchResults = await db.batch(
      slots.map((s) => stmt.bind(s.channel_id, s.start_at, s.end_at, s.channel_id, s.start_at, s.end_at))
    );
    for (const r of batchResults) totalDeleted += (r.meta && r.meta.changes) || 0;

    if (slots.length < batchSize) break; // fewer than a full batch = nothing genuinely duplicated left
  }

  return { deleted: totalDeleted };
}
