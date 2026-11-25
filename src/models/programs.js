// programs.js — D1-backed persistence for every analyzed program.
// Insert-only (see migrations/0001_init.sql header for why no dedup on
// write). Storage growth is bounded by two things, not one: 90-day
// retention (deleteOlderThan/runRetentionCleanup, below), and, since
// 2026-09-25, an automatic post-check cleanup
// (collapseRedundantProgramSnapshotsForChannel, called from
// routes/doctor.js right after every check) that removes the
// redundant re-confirmation rows a channel's own repeated checks
// otherwise pile up between retention runs — see that function's own
// comment for why this is a cheap, additive, per-channel pass rather
// than a change to the insert path itself.

import { explainD1SchemaError } from '../lib/http.js';
import { MATCH_TOLERANCE_MS } from './program-identities.js';

export const RETENTION_DAYS = 180; // 6 mois (Cédric, 2026-09-30) — était 90

/**
 * Batch-inserts every program from one check as a single D1 batch —
 * far cheaper than one INSERT per program for a feed with hundreds of
 * entries. Never throws on partial failure of the surrounding request:
 * callers should wrap this in ctx.waitUntil(...).catch(() => {}), same
 * as every other best-effort side write in this codebase (sources
 * upsert, KV touches).
 *
 * channelUuid is the app's own canonical channel identifier — a
 * memorized source record's own `id` (already a real
 * crypto.randomUUID(), see models/sources.js), resolved by the caller
 * BEFORE calling this (runCheckAndPersist resolves it via upsertSource's
 * own return value; see migrations/0007_channel_uuid.sql for why this
 * exists at all — Cédric's explicit request that channel_id, whose
 * format varies by provider with no uniqueness guarantee, stop being
 * the join/filter key). Nullable: a check run from pasted content (no
 * URL) never creates a source record, so there's no stable UUID to
 * resolve for that ad-hoc case — a real, honest NULL, not a bug.
 * channelId itself is UNCHANGED here — still written, still exactly
 * what it always was, just no longer what any query joins/filters on.
 */
export async function insertPrograms(db, { programs, channelId, channelUuid, channelName, provider, format, sourceUrl, checkedAt }) {
  if (!programs || !programs.length) return { inserted: 0 };

  // Cédric, 2026-09-07: "base la déduplication sur les horaires
  // seuls" — real production evidence (Canal 32) showed the exact
  // same real broadcast slot reported with a genuinely different
  // title between checks (title/subtitle literally swapped), so a
  // title-inclusive key here missed those as "different programs"
  // even though they share the identical real start/end. Two
  // genuinely different real programs sharing the identical exact
  // start AND end on one real channel is realistically never true for
  // a linear EPG (a channel airs one program at a time) — a far safer
  // signal than title, which the real feed evidence shows can
  // genuinely vary between checks for the same real broadcast.
  const seen = new Set();
  const deduped = [];
  let duplicatesSkipped = 0;
  for (const p of programs) {
    // \u0000 as a separator, not a plain string concat — a real start
    // value ending right where an end value begins could otherwise
    // produce a genuine false-positive collision with a naive '+'
    // join; a null byte can never appear in a real ISO timestamp, so
    // this is a genuinely safe, unambiguous composite key.
    const key = (p.start || '') + '\u0000' + (p.end || '');
    if (seen.has(key)) {
      duplicatesSkipped++;
      continue;
    }
    seen.add(key);
    deduped.push(p);
  }

  const stmt = db.prepare(
    `INSERT INTO programs
      (channel_id, channel_uuid, channel_name, provider, format, source_url, uid, id_scheme, title, subtitle, description, category, start_at, end_at, duration_seconds, image_url, language, checked_at, has_error, series_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );

  const batch = deduped.map((p) =>
    stmt.bind(
      channelId || null,
      channelUuid || null,
      channelName || null,
      provider || null,
      format || null,
      sourceUrl || null,
      p.uid || null,
      p.id_scheme || null,
      p.title || null,
      p.subtitle || null,
      p.description || null,
      p.category && p.category.length ? JSON.stringify(p.category) : null,
      p.start || null,
      p.end || null,
      p.duration_seconds ?? null,
      p.image_url || null,
      p.language || null,
      checkedAt,
      // has_error: caller (routes/doctor.js) computes this from Doctor's
      // ERROR_SEVERITY_FLAGS before calling insertPrograms — null here
      // means "not computed", not "no error" (see migrations/0003).
      p.has_error != null ? (p.has_error ? 1 : 0) : null,
      // Ad Server request (2026-09-08), migrations/0017.
      p.series_id || null
    )
  );

  await db.batch(batch);
  return { inserted: batch.length, duplicatesSkipped };
}

/**
 * Programs for one channel, overlapping [sinceIso, untilIso), deduped
 * to the freshest KNOWN version of each program — not the freshest
 * version of each exact (start_at, end_at) slot.
 *
 * Cédric, 2026-08-25: "il y a un bug dans ton analyse et la timeline.
 * sur INA j'ai des programems en erreur, sans info alors que via API,
 * adsever recupere les infos completes du dit programme." Root cause:
 * insert-only means a schedule correction between two checks (even a
 * few seconds' drift in start_at/end_at, common with real EPG feeds)
 * writes a genuinely NEW row rather than updating the old one. The
 * OLD per-(start_at, end_at)-exact dedup this function used to do
 * would then treat the corrected row as a completely unrelated slot
 * — the earlier, possibly-incomplete/erroring row's own exact slot
 * is never revisited by a later check, so it just sits there
 * forever, alongside the corrected one, never superseded. The V1 API
 * context endpoint (queryProgramsForContext, below) never had this
 * problem because it already keys off program_id (models/
 * program-identities.js — persistent identity, tolerant of exactly
 * this kind of schedule drift) instead of the raw (start_at, end_at)
 * pair — this is that same fix, applied here too, now that virtually
 * every real program has a resolved program_id (resolveProgramIdentities
 * runs on every check).
 *
 * Two-part query, not one: programs WITH a resolved program_id are
 * deduped by that identity (freshest checked_at across ALL its known
 * versions, wherever their timing landed — genuinely the same logic
 * queryProgramsForContext already uses); programs WITHOUT one (
 * resolution failed, or a row predates migration 0012) fall back to
 * the original exact-slot dedup — unchanged behavior for that
 * minority case, since there's no stable identity to key off for
 * them. Results merged and sorted in JS rather than a single more
 * complex SQL statement — easier to reason about and test than one
 * query trying to express both rules with a CASE/COALESCE.
 *
 * Shape matches report.programs (start/end, not start_at/end_at) so
 * client code — timeline or DNA aggregation — never has to special-
 * case "live check data" vs "D1 history". Includes description/
 * duration_seconds/language too: the timeline ignores what it doesn't
 * need, and buildDna() (lib/dna.js) needs all of it.
 */
export async function queryProgramsInRange(db, { channelId, sinceIso, untilIso, limit = 500, light = false }) {
  if (!channelId || !sinceIso || !untilIso) return [];

  // Cédric, 2026-09-17, real production bug report (screenshot: real
  // duplicate/overlapping blocks on the Frise for ADRENALINE SPICA
  // LIFE — "Affaire Buelens" showing twice, identical start/end).
  // Real root cause: the sub-query below used to group ONLY by
  // program_id (MAX(checked_at) per program_id), then joined back on
  // (program_id, checked_at) — if the SAME real program_id genuinely
  // has more than one real row at the exact same checked_at (two
  // genuinely different start_at/end_at pairs the source feed itself
  // reported for what resolveProgramIdentities' own fuzzy-by-title
  // fallback path resolved to the same real identity — see that
  // function's own comment on why the exact-schedule match can't
  // always apply), that join matched EVERY one of them, not just one.
  //
  // Cédric, 2026-09-17, SAME DAY, real second production incident —
  // "toute l'application est en err 500" — the FIRST real fix for the
  // bug above (a correlated sub-query) was only ever validated
  // against a 2-row synthetic fixture — never against a real
  // production-scale volume, and took over 300 real seconds at
  // realistic scale. Replaced with a real window function
  // (ROW_NUMBER() OVER PARTITION BY program_id).
  //
  // Cédric, 2026-09-18, real FOURTH production incident, real
  // annotated screenshot: "les heatmap sont tjrs fausses : ca affiche
  // des cases horaires vides alors que c'est bien rempli dans le xml,
  // meme la frise dit le contraire." Confirmed directly: querying a
  // real narrow window (one real day's 4-hour slot) genuinely
  // returned every real program; querying the real wider window the
  // Heatmap tab itself actually uses (a full real week) genuinely
  // DROPPED several of those exact same real programs — while OTHER
  // real airings of the very same real recurring title, elsewhere in
  // that same real week, showed up in their place. The real
  // yesterday's fix above (filter the window before ranking) was
  // correct for what it targeted, but PARTITION BY program_id alone
  // still assumes a real program_id maps to exactly one real
  // occurrence in time — true for a real schedule correction between
  // two checks (the ORIGINAL real bug this whole chain started from,
  // a few real minutes of drift), false for a real recurring show
  // whose real fuzzy-matched identity (resolveProgramIdentities' own
  // real title-based fallback path) can legitimately span several
  // real, genuinely distinct airings hours or days apart within the
  // very same real requested window. PARTITION BY program_id kept
  // only the real single most-recently-checked row for the WHOLE
  // real identity, silently erasing every other real, perfectly
  // valid airing of that same real program_id still inside the real
  // window.
  //
  // The real fix: no longer decided in SQL. Every real matching row
  // is fetched (a real simple filter + sort, no window function —
  // if anything cheaper than before), then deduplicated in JS by
  // REAL TEMPORAL PROXIMITY per program_id (dedupeByProgramIdCluster
  // below) — the same real MATCH_TOLERANCE_MS (3h) resolveProgramIdentities
  // itself already uses to decide "is this genuinely the same real
  // occurrence, or a new one": two real rows chained within that real
  // tolerance of each other are treated as the real same occurrence
  // (keep the more recently checked — the original real "Un grand
  // blessé" schedule-correction case), rows further apart are real
  // genuinely distinct occurrences and are BOTH kept.
  // light (1.10.42) : la description et l'image pèsent l'essentiel des octets d'une semaine de programmes
  // (CANAL32 : 3 862 lignes, 760 Ko avant même les autres colonnes). Les analyses qui ne les lisent pas
  // (tendance DNA, heatmap, contenu, croisement pub) les demandent à NULL : la forme des objets ne change pas,
  // seuls les octets transférés de D1 vers le Worker diminuent.
  const descCol = light ? 'NULL AS description' : 'description';
  const imgCol = light ? 'NULL AS image_url' : 'image_url';
  const byIdentityRawStmt = db.prepare(
    `SELECT id, program_id, title, subtitle, ${descCol}, category, start_at, end_at,
            duration_seconds, ${imgCol}, language, has_error, checked_at
     FROM programs
     WHERE channel_id = ?
       AND program_id IS NOT NULL
       AND start_at IS NOT NULL AND end_at IS NOT NULL
       AND end_at > ? AND start_at < ?
     ORDER BY program_id, start_at`
  );

  // Cédric, 2026-09-17: same real defensive fix applied here too,
  // same real MAX(id) tie-breaker. This path never actually had the
  // 2026-09-18 real "drift"/"recurring show" bugs above — its own
  // real partition key IS (start_at, end_at) itself, already unique
  // per real occurrence by construction (two real genuinely distinct
  // airings can't share an exact start AND end), so a single
  // most-recent winner per key is always the real correct real
  // answer, never a case of legitimately-multiple real occurrences
  // colliding under one real key.
  // checked_at and id are carried in the outer SELECT (not just used
  // internally by the window function) — Cédric, 2026-09-25, second
  // real report the same day: resolveOverlapsByRecency (below) needs
  // every candidate's own real checked_at/id to compare recency across
  // BOTH paths, not just within this one.
  const bySlotStmt = db.prepare(
    `SELECT title, subtitle, ${descCol}, category, start_at, end_at,
            duration_seconds, ${imgCol}, language, has_error, checked_at, id
     FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY start_at, end_at ORDER BY checked_at DESC, id DESC) as rn
       FROM programs
       WHERE channel_id = ?
         AND program_id IS NULL
         AND start_at IS NOT NULL AND end_at IS NOT NULL
         AND end_at > ? AND start_at < ?
     ) ranked
     WHERE rn = 1`
  );

  let byIdentityRawResults, bySlotResults;
  try {
    [{ results: byIdentityRawResults }, { results: bySlotResults }] = await Promise.all([
      byIdentityRawStmt.bind(channelId, sinceIso, untilIso).all(),
      bySlotStmt.bind(channelId, sinceIso, untilIso).all(),
    ]);
  } catch (e) {
    // "no such column"/"no such table" specifically means the deployed
    // code expects a schema newer than what's actually on this D1
    // instance (a migration got shipped in code but never run against
    // the real database — proven to happen more than once, not just
    // theoretical: see CHANGELOG). explainD1SchemaError (lib/http.js)
    // turns a raw SQLITE_ERROR stack trace into something actionable
    // from the response alone — every consumer of this function
    // (channel-history, channel-dna, channel-heatmap) benefits from
    // one fix here rather than three separate ones.
    throw explainD1SchemaError(e);
  }

  const byIdentityResults = dedupeByProgramIdCluster(byIdentityRawResults || []);

  // Cédric, 2026-09-25, real production bug report ("l'affichage de la
  // frise des programmes a a nouveau ce bug d'empilements de
  // programmes, c'est une regression" — channel JDS TV, Fri 25 Sep,
  // 15:00-19:00), and a real SECOND report the same day after the first
  // fix shipped ("deployé et tjrs meme pb ... il ne peut pas y avoir de
  // doublons ni d'orphelins ou l'ingestion est completement buggué").
  // Confirmed directly against real production D1 data, twice:
  //
  // 1. A real row from a 2026-09-08 check that never got a resolved
  //    program_id (resolution failed, or predates this channel's own
  //    program_id coverage) never naturally goes away, while a LATER
  //    real check (2026-09-24) of the exact same real slot correctly
  //    resolved one and flows through byIdentityRawStmt instead — both
  //    queries run independently, neither one's own dedup logic ever
  //    looks at the other's rows, so BOTH survived (first fix, same
  //    day, now folded into the general fix below).
  //
  // 2. A real, much bigger mechanism behind the SAME screenshot, found
  //    by comparing every real distinct checked_at for JDS TV's own
  //    15:00-19:00 window individually: EACH real check's own batch is
  //    genuinely internally coherent — zero overlap within any single
  //    check, confirmed directly (7 checks across 2026-09-24/25, none
  //    internally overlapping). The real pile-up only ever appears once
  //    DIFFERENT checks are merged: JDS TV's real schedule was being
  //    actively revised program-by-program as a live event approached,
  //    so a later check's programs differed enough from an earlier
  //    check's (title and/or timing beyond program-identities.js's own
  //    real fuzzy-match tolerance) to resolve to a genuinely different
  //    real identity — never retroactively recognized as "the same slot,
  //    revised", never superseding the earlier check's own now-stale
  //    version. Both versions kept their own resolved program_id, both
  //    survived byIdentityRawStmt/dedupeByProgramIdCluster untouched
  //    (each internally correct — this was never a per-identity dedup
  //    bug), and only overlapped once stacked together on the same real
  //    timeline (44 real rows crammed into one real 4h window).
  //
  // Real fix, replacing the narrower 09-25 same-day fix above: a real
  // linear channel only ever airs one program at a time, so ANY two
  // surviving rows whose real time ranges genuinely overlap — whatever
  // their own program_id, or lack of one — can never both be real. This
  // can no longer be decided per-identity or per-exact-slot alone; it's
  // decided once, across the WHOLE real result set, by the same real
  // "freshest check wins" rule already governing every other "which
  // version is true" decision in this file: the most recently checked
  // report of a real time range is authoritative, and a real older
  // report a real newer one has since overlapped is superseded, not a
  // genuinely separate real broadcast. Subsumes the narrower exact-slot
  // fix (an exact-slot duplicate is just a full overlap) without a
  // separate special case for it.
  const merged = resolveOverlapsByRecency([...byIdentityResults, ...(bySlotResults || [])]);
  merged.sort((a, b) => (a.start_at < b.start_at ? -1 : a.start_at > b.start_at ? 1 : 0));

  return merged.slice(0, limit).map((row) => ({
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    start: row.start_at,
    end: row.end_at,
    duration_seconds: row.duration_seconds,
    category: row.category ? JSON.parse(row.category) : [],
    image_url: row.image_url,
    language: row.language,
    // null = "not computed at insert time" (row predates migration
    // 0003, or has_error was never attached), NOT "no error" — callers
    // aggregating quality must exclude null, not count it as clean.
    has_error: row.has_error == null ? null : Boolean(row.has_error),
  }));
}

/** Deduplicates real rows sharing a real program_id by REAL TEMPORAL
 * PROXIMITY, not by identity alone. Rows are already sorted
 * (program_id, start_at) by the real caller's own SQL ORDER BY.
 * Within each real program_id group, consecutive rows are chained
 * into the same real cluster while their real start_at gap stays
 * within MATCH_TOLERANCE_MS (the exact real tolerance
 * resolveProgramIdentities itself already uses to decide "same real
 * occurrence" when it assigns this program_id in the first place) —
 * only the real most-recently-checked row (MAX(id) as a real
 * tie-breaker) survives per real cluster. A real gap wider than that
 * starts a genuinely new real cluster, so BOTH real rows survive —
 * exactly the real distinction between "the same real occurrence,
 * corrected a few real minutes since the last check" (the ORIGINAL
 * real bug this whole chain started from) and "a real, genuinely
 * different real occurrence of the same recurring real program,
 * hours or days apart, that just happens to share this real
 * program_id" (2026-09-18's own real bug). */
// 1.10.49 : interrupteur de retour arrière (LOOP_CLUSTER_SPLIT = "0" rétablit le regroupement par chaîne historique).
let loopClusterSplit = true;
export function configureLoopClusterSplit(env) {
  const raw = env && env.LOOP_CLUSTER_SPLIT;
  loopClusterSplit = !(raw === '0' || raw === 0 || raw === false || raw === 'false');
}
export function dedupeByProgramIdCluster(rows) {
  const winners = [];
  let i = 0;
  while (i < rows.length) {
    const programId = rows[i].program_id;
    let j = i + 1;
    while (j < rows.length && rows[j].program_id === programId) j++;
    // rows[i..j) — one real program_id's own real rows, already
    // sorted by start_at within it (the real SQL ORDER BY above).
    let clusterStart = i;
    // 1.10.49 : checked_at déjà présents dans la grappe courante (une ligne par relevé au plus).
    let seenChecks = loopClusterSplit ? new Set([rows[i].checked_at]) : null;
    for (let k = i + 1; k <= j; k++) {
      let isClusterBoundary = k === j || (Date.parse(rows[k].start_at) - Date.parse(rows[k - 1].start_at)) > MATCH_TOLERANCE_MS;
      // 1.10.49 : un relevé qui a déjà une ligne dans la grappe porte ici une AUTRE diffusion (rediffusion rapprochée,
      // chaînes en boucle) : elle ouvre une nouvelle grappe au lieu d'allonger la chaîne sur toute la fenêtre.
      if (!isClusterBoundary && seenChecks && seenChecks.has(rows[k].checked_at)) isClusterBoundary = true;
      if (!isClusterBoundary && seenChecks) seenChecks.add(rows[k].checked_at);
      if (isClusterBoundary) {
        // 2026-10-08 (Cédric: « il faut affiner ») : chaque contrôle insère
        // le feed COMPLET ; deux lignes de même program_id portant le MÊME
        // checked_at figurent donc ensemble dans le même feed, ce sont deux
        // diffusions distinctes (rediffusion rapprochée d'un contenu court :
        // Trailers…), jamais deux versions d'une même diffusion. Seules des
        // lignes de contrôles DIFFÉRENTS peuvent être des versions
        // successives (correction d'horaire). On garde donc, dans la grappe,
        // toutes les lignes du contrôle le plus récent (une par créneau
        // exact, id le plus grand) ; les lignes plus anciennes sont des
        // versions dépassées. Un seul programme dans le contrôle le plus
        // récent = comportement historique (une seule gagnante).
        let freshest = rows[clusterStart].checked_at;
        for (let m = clusterStart + 1; m < k; m++) if (rows[m].checked_at > freshest) freshest = rows[m].checked_at;
        const bySlot = new Map();
        for (let m = clusterStart; m < k; m++) {
          const r = rows[m];
          if (r.checked_at !== freshest) continue;
          const key = r.start_at + '\u0000' + r.end_at;
          const prev = bySlot.get(key);
          if (!prev || r.id > prev.id) bySlot.set(key, r);
        }
        for (const r of bySlot.values()) winners.push(r);
        clusterStart = k;
        if (seenChecks && k < j) seenChecks = new Set([rows[k].checked_at]);
      }
    }
    i = j;
  }
  return winners;
}

// Cédric, 2026-11-21 : N7 TV et TVR (diffuseur ProdifTV) écrivent chaque programme avec 1 seconde de chevauchement
// sur le suivant (90 % des paires consécutives d'un même relevé : « 22:00:00-22:06:00 » puis « 22:05:59-22:31:55 »).
// Avec un test de chevauchement strict, ces deux programmes RÉELS d'un même relevé étaient pris pour concurrents :
// le plus récent id gagnait, son voisin était écarté, un sur deux disparaissait (mesuré : 50 % des programmes du
// relevé affichés sur N7, 53 % sur TVR, contre ~100 % sur CANAL32 et tv78), et lequel disparaissait dépendait des
// lignes présentes dans la fenêtre (d'où des vues jour / semaine différentes). Deux lignes ne sont désormais
// concurrentes que si leur recouvrement dépasse la tolérance (10 s par défaut) OU couvre plus de la moitié du plus
// court des deux (un jingle de 6 s entièrement recouvert reste un doublon). Les vrais doublons (relevés successifs
// d'une grille décalée) se recouvrent de plusieurs minutes : inchangés. Retour arrière sans redéployer :
// variable OVERLAP_TOLERANCE_MS = "0" (ancien comportement strict, code historique intact).
export const DEFAULT_OVERLAP_TOLERANCE_MS = 10000;
let overlapToleranceMs = DEFAULT_OVERLAP_TOLERANCE_MS;
/** Lit OVERLAP_TOLERANCE_MS (ms ; "0" = comportement strict historique). Appelé au début de chaque requête / cron. */
export function configureOverlapTolerance(env) {
  const raw = env && env.OVERLAP_TOLERANCE_MS;
  const n = raw === undefined || raw === null || raw === '' ? DEFAULT_OVERLAP_TOLERANCE_MS : Number(raw);
  overlapToleranceMs = Number.isFinite(n) && n >= 0 ? n : DEFAULT_OVERLAP_TOLERANCE_MS;
}

function conflictsWithTolerance(a, b, tolMs) {
  const ov = Math.min(a.e, b.e) - Math.max(a.s, b.s);
  if (!(ov > 0)) return false;
  return ov > tolMs || ov * 2 > Math.min(a.e - a.s, b.e - b.s);
}

/** Resolves real overlapping time ranges ACROSS the whole candidate set
 * — regardless of program_id, or lack of one — by real recency. Cédric,
 * 2026-09-25, real second production report the same day ("il ne peut
 * pas y avoir de doublons ni d'orphelins"): a real linear channel airs
 * exactly one program at a time, so two surviving rows whose real
 * ranges genuinely overlap can never both be real — whichever one was
 * checked more recently is the real current understanding of that real
 * slot, and the other is a real stale version a newer check has since
 * superseded (a genuinely revised schedule, e.g. a live event's
 * programming firmed up closer to air time), not a second genuinely
 * simultaneous real broadcast. This is deliberately separate from
 * dedupeByProgramIdCluster above (which only ever resolves rows already
 * known to share the SAME real identity, by real gap-in-time, not by
 * real overlap) — this pass runs across DIFFERENT identities too
 * (including orphaned rows with no identity at all), which is exactly
 * the real case dedupeByProgramIdCluster can't see.
 *
 * A real greedy interval selection, freshest real checked_at first (real
 * id as a real tie-breaker, same convention as dedupeByProgramIdCluster's
 * own): a candidate is kept unless it genuinely overlaps an already-kept,
 * strictly fresher real winner. Two real rows that don't actually
 * overlap in time (e.g. real genuinely distinct occurrences of the same
 * real recurring show, hours or days apart) are never in competition at
 * all and both always survive, regardless of processing order.
 */
export function resolveOverlapsByRecency(rows, toleranceMs = overlapToleranceMs) {
  const ordered = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      if (a.r.checked_at !== b.r.checked_at) return a.r.checked_at > b.r.checked_at ? -1 : 1;
      const aId = a.r.id ?? 0;
      const bId = b.r.id ?? 0;
      if (aId !== bId) return aId > bId ? -1 : 1;
      return a.i - b.i; // stable for genuinely identical checked_at/id (shouldn't happen, but never crash over it)
    })
    .map((x) => x.r);

  // Cédric, 2026-11-20 : « l'affichage de la partie d'analyse devient très long, plusieurs minutes ». L'ancienne
  // boucle comparait chaque ligne à TOUS les gagnants déjà retenus (O(n²) : 87 ms pour 3 000 diffusions, 1,9 s pour
  // 8 000, des dizaines de secondes pour les 38 000 lignes d'une grosse chaîne, et la table grossit à chaque
  // vérification). Les gagnants retenus ne se chevauchent jamais entre eux (une ligne n'entre que si elle ne
  // chevauche aucun gagnant) : triés par début, ils le sont aussi par fin. Un seul gagnant peut donc chevaucher la
  // ligne examinée — le premier dont la fin dépasse son début — retrouvé par recherche dichotomique (O(log n)).
  // Une ligne dont la fin n'est pas postérieure au début casse cet ordre : l'ancienne boucle, identique en
  // résultat, reste utilisée dans ce cas (donnée anormale).
  if (toleranceMs > 0) {
    const tolerant = resolveOverlapsWithTolerance(ordered, toleranceMs);
    if (tolerant) return tolerant;
    // horodatages illisibles : comportement strict historique ci-dessous
  }
  if (ordered.some((r) => !(r.end_at > r.start_at))) return resolveOverlapsByRecencyLinear(ordered);
  const winners = []; // triés par start_at (donc par end_at), sans chevauchement
  for (const row of ordered) {
    let lo = 0;
    let hi = winners.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (winners[mid].end_at > row.start_at) hi = mid;
      else lo = mid + 1;
    }
    if (lo < winners.length && winners[lo].start_at < row.end_at) continue; // chevauche un gagnant plus frais
    winners.splice(lo, 0, row);
  }
  // Même ordre de sortie que l'ancienne boucle : par fraîcheur décroissante (l'ordre d'insertion).
  const kept = new Set(winners);
  return ordered.filter((r) => kept.has(r));
}

// Même sélection gloutonne (fraîcheur décroissante, id décroissant) mais avec la notion de « concurrent » tolérante
// ci-dessus. Les gagnants (triés par début) ne se recouvrent que de quelques secondes : seuls les quelques voisins
// immédiats de la position d'insertion peuvent être concurrents, d'où une recherche dichotomique puis un balayage
// local (O(n log n), comme la version stricte). Renvoie null si un horodatage est illisible.
function resolveOverlapsWithTolerance(ordered, tolMs) {
  const info = new Map();
  const odd = new Map(); // lignes anormales (fin <= début, p. ex. fin du flux corrompue : 29 sur N7) : règle stricte historique
  for (const r of ordered) {
    const s = Date.parse(r.start_at);
    const e = Date.parse(r.end_at);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) info.set(r, { s, e });
    else if (typeof r.start_at === 'string' && typeof r.end_at === 'string') odd.set(r, true);
    else return null;
  }
  const strictOverlap = (a, b) => a.start_at < b.end_at && b.start_at < a.end_at;
  const winners = []; // { r, s, e } triés par s (lignes normales)
  const oddWinners = [];
  for (const row of ordered) {
    if (odd.has(row)) {
      // même règle que l'ancienne boucle : conflit avec tout gagnant plus frais qu'elle chevauche strictement
      if (winners.some((w) => strictOverlap(row, w.r)) || oddWinners.some((w) => strictOverlap(row, w))) continue;
      oddWinners.push(row);
      continue;
    }
    const cand = info.get(row);
    let lo = 0;
    let hi = winners.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (winners[mid].s < cand.s) lo = mid + 1;
      else hi = mid;
    }
    let conflict = oddWinners.some((w) => strictOverlap(row, w));
    for (let i = lo - 1; i >= 0 && i >= lo - 8 && !conflict; i--) conflict = conflictsWithTolerance(winners[i], cand, tolMs);
    for (let i = lo; i < winners.length && winners[i].s < cand.e && !conflict; i++) conflict = conflictsWithTolerance(winners[i], cand, tolMs);
    if (conflict) continue;
    winners.splice(lo, 0, { r: row, s: cand.s, e: cand.e });
  }
  const kept = new Set([...winners.map((w) => w.r), ...oddWinners]);
  return ordered.filter((r) => kept.has(r));
}

function resolveOverlapsByRecencyLinear(ordered) {
  const winners = [];
  for (const row of ordered) {
    const overlapsAFresherWinner = winners.some((w) => row.start_at < w.end_at && w.start_at < row.end_at);
    if (!overlapsAFresherWinner) winners.push(row);
  }
  return winners;
}

/**
 * Reads programs in [sinceIso, untilIso) for the Ad Server context
 * endpoint (/v1/api/channels/context, routes/v1-api.js) — same
 * overlap semantics as queryProgramsInRange above, but a genuinely
 * DIFFERENT deduplication rule, not a refactor of that shared
 * function: only programs from the channel's own MOST RECENT check
 * are ever returned (checked_at = the real MAX(checked_at) for this
 * channel_id — every program from one check shares the exact same
 * checked_at, set once in routes/doctor.js, never per-row), not a
 * per-(start_at,end_at) "most recent wins" merge across DIFFERENT
 * checks the way queryProgramsInRange does.
 *
 * This is what makes the spec's own acceptance criterion #7 ("une
 * correction ou suppression de grille est observable au prochain
 * snapshot") actually true: a program that's been depublished from
 * the source feed simply stops appearing in the channel's newest
 * check's own batch, so it's never returned here again — the
 * per-(start_at,end_at) merge queryProgramsInRange uses would instead
 * keep returning a depublished program's OLD row forever, since
 * nothing ever tells it that row's own (start_at,end_at) combination
 * is now genuinely gone rather than merely unconfirmed by the latest
 * check.
 *
 * Also has an extra hard requirement queryProgramsInRange doesn't:
 * program_id must be non-null, since the whole point of this endpoint
 * is a snapshot of PERSISTENTLY IDENTIFIED programs (see
 * models/program-identities.js). A program from the latest check that
 * doesn't yet have a resolved program_id (resolution failed, or
 * hasn't run yet) is excluded entirely.
 *
 * No LIMIT — the spec's own contract requires an unpaginated, complete
 * snapshot for any window within its own max-7-day bound (enforced by
 * the caller, not here); a channel's real program count in a 7-day
 * window is always small enough (well under a thousand rows even for
 * a dense schedule) that this is safe.
 */
export async function queryProgramsForContext(db, { channelId, sinceIso, untilIso }) {
  if (!channelId || !sinceIso || !untilIso) return [];

  const stmt = db.prepare(
    `SELECT p.program_id, p.title, p.subtitle, p.description, p.category, p.image_url, p.start_at, p.end_at, p.checked_at, p.series_id
     FROM programs p
     WHERE p.channel_id = ?
       AND p.program_id IS NOT NULL
       AND p.start_at IS NOT NULL AND p.end_at IS NOT NULL
       AND p.end_at > ? AND p.start_at < ?
       AND p.checked_at = (SELECT MAX(checked_at) FROM programs WHERE channel_id = ?)
     ORDER BY p.start_at ASC`
  );

  let results;
  try {
    ({ results } = await stmt.bind(channelId, sinceIso, untilIso, channelId).all());
  } catch (e) {
    throw explainD1SchemaError(e);
  }
  return (results || []).map((row) => ({
    program_id: row.program_id,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    category: row.category ? JSON.parse(row.category) : [],
    image_url: row.image_url,
    start: row.start_at,
    end: row.end_at,
    checked_at: row.checked_at,
    // Ad Server request (2026-09-08), migrations/0017.
    series_id: row.series_id || null,
  }));
}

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

/** Lightweight diagnostic — confirms persistence is actually working
 * and shows growth trends, without needing a full history/query UI.
 *
 * approx_content_bytes is a LOWER BOUND on real disk usage: it sums
 * the text columns' byte lengths but excludes row/page overhead,
 * indexes, and WAL — useful as a growth-trend signal, not a substitute
 * for the real number. D1 blocks PRAGMA page_count/page_size queries
 * (SQLITE_AUTH) even though page_size alone is allowed, so there's no
 * way to compute the real figure from inside the Worker. For the
 * authoritative size, run outside the Worker:
 *   wrangler d1 info es-epgdoctor-programs --config wrangler.toml
 */
export async function getDbStats(db) {
  const row = await db
    .prepare(
      `SELECT
         COUNT(*) as total_rows,
         COUNT(DISTINCT channel_id) as distinct_channels,
         MIN(checked_at) as oldest_checked_at,
         MAX(checked_at) as newest_checked_at,
         SUM(
           COALESCE(LENGTH(title), 0) + COALESCE(LENGTH(subtitle), 0) +
           COALESCE(LENGTH(description), 0) + COALESCE(LENGTH(category), 0) +
           COALESCE(LENGTH(image_url), 0)
         ) as approx_content_bytes,
         SUM(CASE WHEN program_id IS NOT NULL THEN 1 ELSE 0 END) as rows_with_program_id,
         SUM(CASE WHEN program_id IS NULL THEN 1 ELSE 0 END) as rows_without_program_id
       FROM programs`
    )
    .first();
  const totalRows = row?.total_rows ?? 0;
  const rowsWithProgramId = row?.rows_with_program_id ?? 0;
  return {
    total_rows: totalRows,
    distinct_channels: row?.distinct_channels ?? 0,
    oldest_checked_at: row?.oldest_checked_at ?? null,
    newest_checked_at: row?.newest_checked_at ?? null,
    approx_content_bytes: row?.approx_content_bytes ?? 0,
    retention_days: RETENTION_DAYS,
    // Cédric, 2026-08-25: "peut etre doit on vider la base des
    // programmes et laisser faire le refresh par chaine?" — this is
    // the real number needed to answer that without guessing. Only
    // rows WITHOUT a resolved program_id still use the old
    // exact-(start_at,end_at) fallback dedup in queryProgramsInRange
    // (1.8.24) — they're the only ones a wipe-and-refresh could still
    // meaningfully help; rows that already have one are already
    // correctly deduped by the 1.8.24 fix, wipe or not.
    rows_with_program_id: rowsWithProgramId,
    rows_without_program_id: row?.rows_without_program_id ?? 0,
    program_id_coverage_pct: totalRows > 0 ? Math.round((rowsWithProgramId / totalRows) * 1000) / 10 : null,
  };
}

// Cédric, 2026-09-08: real production evidence — the Ad Server calls
// GET /v1/api/channels/context for a real channel and genuinely gets
// 0 results, while that same channel's own Frise/Analyse tab shows
// real programs fine. The real, likely explanation:
// queryProgramsForContext requires program_id IS NOT NULL (the Ad
// Server needs a real stable identifier per program), while the
// Frise's own read path (queryProgramsInRange) doesn't — a channel
// whose most recent check's own resolveProgramIdentities call
// genuinely failed (routes/doctor.js wraps it in a real silent
// try/catch, deliberately best-effort so a resolution failure never
// fails an otherwise-successful check) would show real data in the
// UI while still returning 0 here. This read-only diagnostic
// confirms or refutes that directly, scoped to ONE real channel,
// rather than guessing from the global rows_with_program_id already
// in getDbStats above (which can't tell you about a single channel's
// own most recent check).
export async function diagnoseChannelIdentityCoverage(db, channelId) {
  const row = await db
    .prepare(
      `SELECT
         MAX(checked_at) as latest_checked_at,
         COUNT(*) as total_programs,
         SUM(CASE WHEN program_id IS NOT NULL THEN 1 ELSE 0 END) as with_program_id,
         SUM(CASE WHEN program_id IS NULL THEN 1 ELSE 0 END) as without_program_id
       FROM programs
       WHERE channel_id = ? AND checked_at = (SELECT MAX(checked_at) FROM programs WHERE channel_id = ?)`
    )
    .bind(channelId, channelId)
    .first();
  return {
    channel_id: channelId,
    latest_checked_at: row?.latest_checked_at ?? null,
    total_programs: row?.total_programs ?? 0,
    with_program_id: row?.with_program_id ?? 0,
    without_program_id: row?.without_program_id ?? 0,
  };
}

// The furthest-in-the-future point this app currently has EPG
// coverage for on a channel — Cédric's own observation: a real XMLTV
// feed typically publishes 7-14 days ahead, and while nothing in this
// app's own read path (queryProgramsInRange, /channel-history,
// /channel-heatmap) ever capped navigation to "today", that
// possibility wasn't visible anywhere. Surfaced in the channel
// cartouche after a live check or a refresh (routes/doctor.js,
// handleChannelRefresh) so the actual extent of what's stored is
// always in view rather than something the person has to go looking
// for by navigating the Timeline forward.
//
// MAX(end_at) rather than MAX(start_at) — the true extent of
// coverage is where the LAST known program actually ENDS, not where
// it starts (a program starting late in the day but running for
// hours would understate coverage if measured by its own start).
export async function getLatestEpgDate(db, channelId) {
  if (!channelId) return null;
  try {
    const res = await db.prepare(`SELECT MAX(end_at) as latest FROM programs WHERE channel_id = ?`).bind(channelId).all();
    const latest = res.results && res.results[0] && res.results[0].latest;
    return latest || null;
  } catch {
    return null;
  }
}

/**
 * Cédric, 2026-08-25 — the new fixed channel sidebar (>3 memorized
 * channels): "en dessous de last update la date max d'EPG" for EVERY
 * row, not just the one being viewed. A real N-query loop here (one
 * getLatestEpgDate per channel) is exactly what handleGetLatestEpgDate's
 * own comment above already warned against — "that would multiply
 * this query across however many channels are memorized on every
 * single grid load, working directly against the CPU-budget
 * reduction just applied to the cron." One real GROUP BY query for
 * the whole batch instead — same total D1 read cost regardless of
 * how many channels are in the list, not linear in channel count.
 * IN (...) with bound placeholders, never string-interpolated
 * channel_ids — SQL injection prevention, not just style.
 *
 * Chunked at 90 ids per query — Cloudflare D1's real ceiling is 100
 * bound parameters per query (see content-iab-tags.js's own
 * TITLE_CHUNK_SIZE, 1.8.28 — same real limit, same deliberate
 * margin), not a real risk today with how many channels this app
 * realistically has memorized, but cheap to guard against up front
 * rather than waiting for it to actually happen.
 */
const EPG_DATE_BATCH_CHUNK_SIZE = 90;

export async function getLatestEpgDatesBatch(db, channelIds) {
  const ids = [...new Set((channelIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const out = {};
  const chunks = [];
  for (let i = 0; i < ids.length; i += EPG_DATE_BATCH_CHUNK_SIZE) chunks.push(ids.slice(i, i + EPG_DATE_BATCH_CHUNK_SIZE));

  await Promise.all(chunks.map(async (chunk) => {
    const placeholders = chunk.map(() => '?').join(',');
    try {
      const res = await db
        .prepare(`SELECT channel_id, MAX(end_at) as latest FROM programs WHERE channel_id IN (${placeholders}) GROUP BY channel_id`)
        .bind(...chunk)
        .all();
      for (const row of res.results || []) out[row.channel_id] = row.latest || null;
    } catch {
      // best-effort, per chunk — a failure on one chunk shouldn't blank out dates already resolved for the others
    }
  }));
  return out;
}

/**
 * The freshest checked_at across the WHOLE channel — never limited to
 * any requested window. Ad Server, 2026-08-25: "meta.source_updated_at
 * must be a non-empty string pour memocar" — queryProgramsForContext's
 * own program.updated_at (= checked_at) already reflects the
 * channel-wide freshest check when the requested window DOES have
 * programs/breaks in it (it filters on exactly that MAX already — see
 * queryProgramsForContext above); the gap is a channel with genuinely
 * NO programs and NO breaks in the requested window, where
 * source_updated_at had nothing to derive itself from at all. This is
 * that same channel-wide freshest-check value, decoupled from any
 * specific window, for exactly that fallback case.
 */
export async function getLastCheckedAt(db, channelId) {
  if (!channelId) return null;
  try {
    const res = await db.prepare(`SELECT MAX(checked_at) as latest FROM programs WHERE channel_id = ?`).bind(channelId).all();
    const latest = res.results && res.results[0] && res.results[0].latest;
    return latest || null;
  } catch {
    return null;
  }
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

// ---------------------------------------------------------------------
// As run (diffusé réel) — passé de l'EPG reconstitué depuis le playout
// (lib/asrun.js). Stocké dans `programs` avec format = 'asrun' et
// program_id NULL : toutes les vues existantes (frise, analyse, charge
// pub × EPG) le lisent sans changement, mais il reste hors de la
// résolution d'identités (le custom_id se répète à chaque rediffusion)
// et hors du contexte Ad Server (qui ne lit que les lignes avec
// program_id). Aucun nettoyage existant n'y touche : les collapses ne
// visent que program_id non nul ou des (start_at, end_at) identiques,
// et on ne réinsère jamais un créneau déjà présent.
// ---------------------------------------------------------------------
export const ASRUN_FORMAT = 'asrun';

/** Premier début d'une VRAIE EPG (hors as run) pour la chaîne, ou null. */
export async function getEarliestRealEpgStart(db, channelId) {
  if (!channelId) return null;
  const r = await db
    .prepare(`SELECT MIN(start_at) AS earliest FROM programs WHERE channel_id = ? AND (format IS NULL OR format != ?)`)
    .bind(channelId, ASRUN_FORMAT)
    .all();
  return (r.results && r.results[0] && r.results[0].earliest) || null;
}

/** Débuts (ISO) déjà importés en as run sur [minIso, maxIso], pour ne jamais dupliquer. */
export async function getAsRunStarts(db, channelId, minIso, maxIso) {
  const r = await db
    .prepare(`SELECT start_at FROM programs WHERE channel_id = ? AND format = ? AND start_at >= ? AND start_at <= ?`)
    .bind(channelId, ASRUN_FORMAT, minIso, maxIso)
    .all();
  return new Set((r.results || []).map((x) => x.start_at));
}

/** channel_name/provider déjà connus pour la chaîne (dernière ligne), best effort. */
export async function getChannelLabels(db, channelId) {
  try {
    const r = await db
      .prepare(`SELECT channel_name, provider FROM programs WHERE channel_id = ? AND (format IS NULL OR format != ?) ORDER BY id DESC LIMIT 1`)
      .bind(channelId, ASRUN_FORMAT)
      .all();
    const row = r.results && r.results[0];
    return { channelName: (row && row.channel_name) || null, provider: (row && row.provider) || null };
  } catch {
    return { channelName: null, provider: null };
  }
}
