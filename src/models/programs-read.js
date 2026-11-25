// programs-read.js — lecture des programmes (fenêtre de dates, dédoublonnage par cluster, résolution des chevauchements). Garde ici l'état configurable (LOOP_CLUSTER_SPLIT, OVERLAP_TOLERANCE_MS).
// (Extrait de models/programs.js en 1.10.86 — aucun changement de comportement.)

import { explainD1SchemaError } from '../lib/http.js';
import { MATCH_TOLERANCE_MS } from './program-identities.js';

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
