// doctor.js
// Runs structural + quality checks over a normalized pivot EPG and
// produces a severity-tagged report. Never throws — a malformed feed
// is exactly the kind of input this tool exists to describe.

const GAP_WARN_SECONDS = 60; // gaps under this are treated as rounding noise, not real holes

// The flags below that are actually ERROR severity (vs warning/info) —
// single source of truth for anything that needs to know "does this
// program have a genuine error", not just any flag. Consumed by
// routes/doctor.js when computing has_error for D1 persistence, and
// mirrored (necessarily — can't share a JS module with generated
// browser code) in the client's timeline error-marker logic. Keep
// both in sync if this list ever changes.
export const ERROR_SEVERITY_FLAGS = ['missingTitle', 'missingTime', 'invalidRange', 'zeroDuration'];

export function hasErrorFlag(flags) {
  return Boolean(flags) && ERROR_SEVERITY_FLAGS.some((k) => flags[k]);
}

function pct(n, total) {
  if (!total) return 0;
  return Math.round((n / total) * 1000) / 10; // one decimal
}

// Suggested remediation per issue code — surfaced as the "Action"
// column in the Quality rule table (client-side). Centralized here
// rather than passed at each pushIssue call site, so every issue
// automatically gets one and the full set stays reviewable in one
// place instead of scattered across ~10 call sites.
const ISSUE_ACTIONS = {
  PARSE_ERROR: 'Corriger le flux XML/JSON à la source avant tout traitement.',
  NO_PROGRAMS: 'Vérifier que la source contient bien un flux EPG structuré.',
  EMPTY_FEED: 'Vérifier la fenêtre demandée au fournisseur — flux valide mais vide.',
  MISSING_TITLE: 'Récupérer le titre depuis un champ de repli (ID, description) ou corriger à la source.',
  MISSING_TIME: 'Corriger les horaires manquants à la source — sans eux, ce programme ne sera jamais résolu.',
  INVALID_TIME_RANGE: "Vérifier si l'entrée est un ticker/item permanent volontaire, sinon corriger à la source.",
  ZERO_DURATION: 'Calculer la durée depuis start/end plutôt que de se fier au champ duration.',
  OVERLAP: 'Inspecter les événements en conflit — la source déclare deux programmes simultanés.',
  GAP: "Vérifier auprès du fournisseur si le trou est volontaire ou un défaut d'export.",
  EMPTY_DESCRIPTIONS: 'Enrichir la source, ou accepter la limite pour un usage nécessitant une description.',
  MISSING_CATEGORY: "Enrichir la source si le genre est nécessaire en aval (ex : ADN de contenu).",
  MISSING_IMAGE: "Enrichir la source si l'image est nécessaire pour l'affichage.",
  UNRESOLVABLE_IDS: 'Construire un identifiant déterministe de repli (ex : titre + horaire) pour ces programmes.',
  DURATION_FIELD_UNRELIABLE: 'Toujours calculer la durée depuis start/end plutôt que depuis ce champ.',
};

function pushIssue(issues, severity, code, message, extra = {}) {
  issues.push({ severity, code, message, action: ISSUE_ACTIONS[code] || null, ...extra });
}

/**
 * @param {object|null} pivot - output of normalizer.normalize().pivot
 * @param {string} format
 * @param {string|null} parseError
 * @returns {object} report
 */
export function runDoctor(pivot, format, parseError) {
  const issues = [];

  if (parseError) {
    pushIssue(issues, 'error', 'PARSE_ERROR', parseError);
    return {
      format,
      valid: false,
      channel: null,
      summary: null,
      issues,
    };
  }

  if (!pivot || !Array.isArray(pivot.programs)) {
    pushIssue(issues, 'error', 'NO_PROGRAMS', 'Aucun programme exploitable trouvé dans la source.');
    return { format, valid: false, channel: pivot?.source ?? null, summary: null, issues };
  }

  const programs = pivot.programs;
  const total = programs.length;

  if (total === 0) {
    pushIssue(issues, 'error', 'EMPTY_FEED', 'Le flux est valide mais ne contient aucun programme.');
    return { format, valid: false, channel: pivot.source, summary: null, issues };
  }

  let emptyDesc = 0;
  let missingCategory = 0;
  let missingImage = 0;
  let missingTitle = 0;
  let missingStartEnd = 0;
  let invalidRange = 0;
  let invalidRangeUnparseable = 0; // 1.10.89 : dates illisibles (vraie erreur) ; fin ≤ début avec dates valides = avertissement
  let zeroDurationBug = 0;
  let durationFieldMismatch = 0;
  let durationFieldPresentCount = 0; // denominator for duration_consistency_pct — only programs that actually declared a duration field, not the whole feed
  let missingRating = 0;
  let missingProductionDate = 0;
  let missingArtworkDimensions = 0;
  const idSchemeBreakdown = {};
  const DURATION_TOLERANCE_SECONDS = 90; // absorbs XMLTV's minute-level rounding

  // One row per program, flagged with exactly the same conditions used
  // for the aggregate counts above — this is what powers the drill-down
  // "which programs?" table client-side, so the two views can never
  // drift out of sync with each other.
  const rowsByIndex = new Map();

  for (const p of programs) {
    const unresolvableId = p.id_scheme === 'none' || p.id_scheme === 'unknown';
    const row = {
      index: p.raw_index,
      title: p.title || '',
      subtitle: p.subtitle || null,
      start: p.start,
      end: p.end,
      category: p.category || [],
      image_url: p.image_url || null,
      // 1.10.92 : pour le panneau de détail du tableau « Programmes » (description raccourcie pour ne pas alourdir le rapport).
      description: p.description ? String(p.description).slice(0, 500) : null,
      flags: {
        missingTitle: false,
        missingDescription: !p.description || !p.description.trim(),
        missingCategory: !p.category || p.category.length === 0,
        missingImage: !p.image_url,
        unresolvableId,
        missingTime: false,
        invalidRange: false,
        zeroDuration: false,
        durationMismatch: false,
        overlap: false,
      },
    };
    rowsByIndex.set(p.raw_index, row);

    if (!p.title || !p.title.trim()) {
      missingTitle++;
      row.flags.missingTitle = true;
      pushIssue(issues, 'error', 'MISSING_TITLE', 'Programme sans titre.', {
        program_index: p.raw_index,
      });
    }
    if (!p.description || !p.description.trim()) emptyDesc++;
    if (!p.category || p.category.length === 0) missingCategory++;
    if (!p.image_url) missingImage++;
    if (!p.rating || !p.rating.value) missingRating++;
    if (!p.production_date) missingProductionDate++;
    if (!(p.image_width && p.image_height)) missingArtworkDimensions++;

    idSchemeBreakdown[p.id_scheme] = (idSchemeBreakdown[p.id_scheme] || 0) + 1;

    if (!p.start || !p.end) {
      missingStartEnd++;
      row.flags.missingTime = true;
      pushIssue(issues, 'error', 'MISSING_TIME', `Horaire incomplet pour "${p.title || '(sans titre)'}".`, {
        params: { title: p.title || '' },
        program_index: p.raw_index,
        program_title: p.title,
      });
      continue; // no point checking range/overlap for this one
    }

    const startMs = Date.parse(p.start);
    const endMs = Date.parse(p.end);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      invalidRange++;
      const unparseable = Number.isNaN(startMs) || Number.isNaN(endMs);
      if (unparseable) invalidRangeUnparseable++;
      row.flags.invalidRange = true;
      pushIssue(
        issues,
        unparseable ? 'error' : 'warning',
        'INVALID_TIME_RANGE',
        `Plage horaire nulle ou invalide pour "${p.title || '(sans titre)'}" (fin ≤ début) — si intentionnel (ex: item "permanent"/ticker), ce programme ne pourra jamais être résolu comme "en cours de diffusion".`,
        { params: { title: p.title || '' }, program_index: p.raw_index, program_title: p.title }
      );
      continue;
    }

    if (p.duration_seconds != null) {
      durationFieldPresentCount++;
      const actualSeconds = Math.round((endMs - startMs) / 1000);
      const diff = Math.abs(p.duration_seconds - actualSeconds);
      if (p.duration_seconds === 0 && actualSeconds > 30) {
        // The exact bug pattern already confirmed in production OKAST data:
        // duration:0 while start/end imply real airtime.
        zeroDurationBug++;
        row.flags.zeroDuration = true;
        pushIssue(
          issues,
          'error',
          'ZERO_DURATION',
          `"${p.title || '(sans titre)'}" : duration=0 alors que l'écart start/end vaut ${actualSeconds}s.`,
          { params: { title: p.title || '', seconds: actualSeconds }, program_index: p.raw_index, program_title: p.title }
        );
      } else if (diff > DURATION_TOLERANCE_SECONDS) {
        // Field disagrees with start/end beyond rounding noise — aggregated
        // below rather than spamming one issue per program.
        durationFieldMismatch++;
        row.flags.durationMismatch = true;
      }
    }
  }

  // Overlap / gap analysis on the subset with usable start+end, in schedule order.
  const timed = programs
    .filter((p) => p.start && p.end && !Number.isNaN(Date.parse(p.start)) && !Number.isNaN(Date.parse(p.end)))
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  let overlapCount = 0;
  let gapCount = 0;
  let gapTotalSeconds = 0;

  for (let i = 1; i < timed.length; i++) {
    const prev = timed[i - 1];
    const cur = timed[i];
    const prevEnd = Date.parse(prev.end);
    const curStart = Date.parse(cur.start);
    const diffSeconds = Math.round((curStart - prevEnd) / 1000);

    if (diffSeconds < 0) {
      overlapCount++;
      rowsByIndex.get(cur.raw_index).flags.overlap = true;
      pushIssue(
        issues,
        'warning',
        'OVERLAP',
        `Chevauchement entre "${prev.title}" et "${cur.title}" (${Math.abs(diffSeconds)}s).`,
        { params: { prev: prev.title || '', cur: cur.title || '', seconds: Math.abs(diffSeconds) }, program_index: cur.raw_index, program_title: cur.title }
      );
    } else if (diffSeconds > GAP_WARN_SECONDS) {
      gapCount++;
      gapTotalSeconds += diffSeconds;
      pushIssue(
        issues,
        'info',
        'GAP',
        `Trou de ${Math.round(diffSeconds / 60)} min entre "${prev.title}" et "${cur.title}".`,
        { params: { prev: prev.title || '', cur: cur.title || '', minutes: Math.round(diffSeconds / 60) }, program_index: cur.raw_index, program_title: cur.title }
      );
    }
  }

  // Aggregate quality warnings (one issue per category, not one per program).
  // Cédric, 2026-08-25 : "dans le check, la section pb detecté dit 1
  // sans catégories puis plus loin 316 contenus sans catégorie. ce
  // n'est pas coherent (pareil pour autre type de pb)." Real bug in
  // the TOP summary card (summarizeTopIssues, generate-frontend-modules.mjs),
  // not here — it was counting real issue OBJECTS (always 1 for
  // these aggregated codes, by design), not the real affected-program
  // count already baked into each one's own message text. Each
  // aggregated issue below now also carries that same real count as
  // a genuine field (affected_count), not just prose — summarizeTopIssues
  // sums THIS instead of literally counting array entries.
  if (emptyDesc > 0) {
    pushIssue(
      issues,
      'warning',
      'EMPTY_DESCRIPTIONS',
      `${emptyDesc}/${total} programmes (${pct(emptyDesc, total)}%) sans description exploitable.`,
      { affected_count: emptyDesc, params: { count: emptyDesc, total, pct: pct(emptyDesc, total) } }
    );
  }
  if (missingCategory > 0) {
    pushIssue(
      issues,
      'warning',
      'MISSING_CATEGORY',
      `${missingCategory}/${total} programmes (${pct(missingCategory, total)}%) sans catégorie/genre.`,
      { affected_count: missingCategory, params: { count: missingCategory, total, pct: pct(missingCategory, total) } }
    );
  }
  if (missingImage > 0) {
    pushIssue(
      issues,
      'info',
      'MISSING_IMAGE',
      `${missingImage}/${total} programmes (${pct(missingImage, total)}%) sans image.`,
      { affected_count: missingImage, params: { count: missingImage, total, pct: pct(missingImage, total) } }
    );
  }
  const unresolvableIds = (idSchemeBreakdown.none || 0) + (idSchemeBreakdown.unknown || 0);
  if (unresolvableIds > 0) {
    pushIssue(
      issues,
      'warning',
      'UNRESOLVABLE_IDS',
      `${unresolvableIds}/${total} programmes (${pct(unresolvableIds, total)}%) avec un identifiant absent ou non reconnu — réconciliation avec Content UUID impossible pour ceux-ci sans matching par titre.`,
      { affected_count: unresolvableIds, params: { count: unresolvableIds, total, pct: pct(unresolvableIds, total) } }
    );
  }
  if (durationFieldMismatch > 0) {
    pushIssue(
      issues,
      'warning',
      'DURATION_FIELD_UNRELIABLE',
      `${durationFieldMismatch}/${total} programmes (${pct(durationFieldMismatch, total)}%) ont un champ duration qui diverge de l'écart start/end de plus de ${DURATION_TOLERANCE_SECONDS}s — préférer calculer la durée depuis start/end plutôt que de se fier à ce champ.`,
      { affected_count: durationFieldMismatch, params: { count: durationFieldMismatch, total, pct: pct(durationFieldMismatch, total), tolerance: DURATION_TOLERANCE_SECONDS } }
    );
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;

  const timeRange = timed.length
    ? { start: timed[0].start, end: timed[timed.length - 1].end }
    : null;

  // Headline percentages — same underlying counts computed above,
  // reduced to a single number each for KPI-card display (Check tab
  // header + Analyse tab "EPG Quality"). null means "not enough data
  // to compute", not "0%" — a real distinction the client must not
  // collapse (e.g. a 1-program feed has no timeline transitions to
  // measure integrity over at all).
  const transitionCount = Math.max(0, timed.length - 1);
  const timelineIntegrityPct = transitionCount > 0 ? pct(transitionCount - overlapCount - gapCount, transitionCount) : null;
  const identityCoveragePct = pct(total - unresolvableIds, total);
  const durationConsistencyPct =
    durationFieldPresentCount > 0
      ? pct(durationFieldPresentCount - zeroDurationBug - durationFieldMismatch, durationFieldPresentCount)
      : null;

  // Quality rule engine — the SAME checks above, reduced to one row
  // per RULE TYPE (not one per occurrence, unlike `issues`) for a
  // scannable "state of every check at a glance" table. `status` uses
  // 3 states: pass (nothing found), warn (found, but not error-severity
  // in the checks above), fail (found, and IS error-severity) — plus
  // 'na' when there's genuinely not enough data to judge (mirrors the
  // headline % null-handling above).
  function statusForCount(count, isErrorSeverity) {
    if (count === 0) return 'pass';
    return isErrorSeverity ? 'fail' : 'warn';
  }
  // `rule_id` / `observed_id` / `observed_params` / `action_id` : identifiants STABLES ajoutés pour que le client affiche
  // ce tableau dans la langue choisie (FR/EN) ; `rule`, `observed` et `action` restent les textes français (repli).
  const RULE = (rule_id, rule, observed, observed_id, observed_params, status, action, action_id) => ({
    rule_id, rule, observed, observed_id, observed_params, status, action: action || null, action_id: action ? action_id : null,
  });
  const ratio = (n) => ({ n, total });
  const ruleEngine = [
    RULE('xml_validity', 'Validité XML/JSON', 'Bien formé', 'well_formed', {}, 'pass', null, null),
    RULE('grid_continuity', 'Continuité de la grille',
      transitionCount > 0 ? `${overlapCount} chevauchement(s), ${gapCount} trou(s) sur ${transitionCount} transition(s)` : 'Pas assez de transitions à mesurer',
      transitionCount > 0 ? 'grid' : 'grid_none', { overlaps: overlapCount, gaps: gapCount, transitions: transitionCount },
      transitionCount === 0 ? 'na' : overlapCount > 0 ? 'fail' : gapCount > 0 ? 'warn' : 'pass',
      overlapCount > 0 ? ISSUE_ACTIONS.OVERLAP : gapCount > 0 ? ISSUE_ACTIONS.GAP : null, overlapCount > 0 ? 'OVERLAP' : 'GAP'),
    RULE('program_identity', 'Identité des programmes', `${identityCoveragePct}% identifiant exploitable`, 'identity', { pct: identityCoveragePct },
      unresolvableIds === 0 ? 'pass' : 'warn', unresolvableIds > 0 ? ISSUE_ACTIONS.UNRESOLVABLE_IDS : null, 'UNRESOLVABLE_IDS'),
    RULE('duration_consistency', 'Cohérence des durées',
      durationConsistencyPct != null ? `${durationConsistencyPct}% cohérentes (${durationFieldPresentCount} déclarées)` : 'Aucun champ durée déclaré',
      durationConsistencyPct != null ? 'duration' : 'duration_none', { pct: durationConsistencyPct, declared: durationFieldPresentCount },
      durationConsistencyPct == null ? 'na' : zeroDurationBug > 0 ? 'fail' : durationFieldMismatch > 0 ? 'warn' : 'pass',
      zeroDurationBug > 0 ? ISSUE_ACTIONS.ZERO_DURATION : durationFieldMismatch > 0 ? ISSUE_ACTIONS.DURATION_FIELD_UNRELIABLE : null, zeroDurationBug > 0 ? 'ZERO_DURATION' : 'DURATION_FIELD_UNRELIABLE'),
    RULE('missing_titles', 'Titres manquants', `${missingTitle}/${total}`, 'ratio', ratio(missingTitle), statusForCount(missingTitle, true), missingTitle > 0 ? ISSUE_ACTIONS.MISSING_TITLE : null, 'MISSING_TITLE'),
    RULE('missing_times', 'Horaires manquants', `${missingStartEnd}/${total}`, 'ratio', ratio(missingStartEnd), statusForCount(missingStartEnd, true), missingStartEnd > 0 ? ISSUE_ACTIONS.MISSING_TIME : null, 'MISSING_TIME'),
    RULE('invalid_ranges', 'Plages horaires invalides', `${invalidRange}/${total}`, 'ratio', ratio(invalidRange), (invalidRangeUnparseable > 0 ? 'fail' : statusForCount(invalidRange, false)), invalidRange > 0 ? ISSUE_ACTIONS.INVALID_TIME_RANGE : null, 'INVALID_TIME_RANGE'),
    RULE('missing_descriptions', 'Descriptions manquantes', `${pct(emptyDesc, total)}%`, 'pct', { pct: pct(emptyDesc, total) }, statusForCount(emptyDesc, false), emptyDesc > 0 ? ISSUE_ACTIONS.EMPTY_DESCRIPTIONS : null, 'EMPTY_DESCRIPTIONS'),
    RULE('missing_categories', 'Catégories manquantes', `${pct(missingCategory, total)}%`, 'pct', { pct: pct(missingCategory, total) }, statusForCount(missingCategory, false), missingCategory > 0 ? ISSUE_ACTIONS.MISSING_CATEGORY : null, 'MISSING_CATEGORY'),
    RULE('missing_images', 'Images manquantes', `${pct(missingImage, total)}%`, 'pct', { pct: pct(missingImage, total) }, statusForCount(missingImage, false), missingImage > 0 ? ISSUE_ACTIONS.MISSING_IMAGE : null, 'MISSING_IMAGE'),
    RULE('missing_rating', 'Classification (rating) manquante', `${pct(missingRating, total)}%`, 'pct', { pct: pct(missingRating, total) }, statusForCount(missingRating, false), missingRating > 0 ? 'Enrichir la source si la classification est nécessaire en aval.' : null, 'MISSING_RATING'),
    RULE('missing_production_date', 'Date de production manquante', `${pct(missingProductionDate, total)}%`, 'pct', { pct: pct(missingProductionDate, total) }, statusForCount(missingProductionDate, false), missingProductionDate > 0 ? 'Enrichir la source si la date de production est nécessaire en aval.' : null, 'MISSING_PRODUCTION_DATE'),
    RULE('missing_image_dimensions', 'Dimensions image manquantes', `${pct(missingArtworkDimensions, total)}%`, 'pct', { pct: pct(missingArtworkDimensions, total) }, statusForCount(missingArtworkDimensions, false), missingArtworkDimensions > 0 ? "Enrichir la source si la validation des dimensions d'image est nécessaire." : null, 'MISSING_DIMENSIONS'),
  ];

  return {
    format,
    valid: errorCount === 0,
    channel: pivot.source,
    summary: {
      program_count: total,
      time_range: timeRange,
      empty_description_count: emptyDesc,
      empty_description_pct: pct(emptyDesc, total),
      missing_category_count: missingCategory,
      missing_category_pct: pct(missingCategory, total),
      missing_image_count: missingImage,
      missing_image_pct: pct(missingImage, total),
      missing_title_count: missingTitle,
      invalid_time_range_count: invalidRange,
      zero_duration_bug_count: zeroDurationBug,
      duration_field_mismatch_count: durationFieldMismatch,
      duration_field_present_count: durationFieldPresentCount,
      missing_rating_count: missingRating,
      missing_rating_pct: pct(missingRating, total),
      missing_production_date_count: missingProductionDate,
      missing_production_date_pct: pct(missingProductionDate, total),
      missing_artwork_dimensions_count: missingArtworkDimensions,
      missing_artwork_dimensions_pct: pct(missingArtworkDimensions, total),
      id_scheme_breakdown: idSchemeBreakdown,
      overlap_count: overlapCount,
      gap_count: gapCount,
      gap_total_seconds: gapTotalSeconds,
      // Headline KPIs — see comment above.
      timeline_integrity_pct: timelineIntegrityPct,
      identity_coverage_pct: identityCoveragePct,
      duration_consistency_pct: durationConsistencyPct,
    },
    issues,
    rule_engine: ruleEngine,
    programs: Array.from(rowsByIndex.values()).sort((a, b) => a.index - b.index),
  };
}
