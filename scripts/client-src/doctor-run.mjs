// Source du module client doctor-run.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// doctor-run.js (client) — the "Analyser" button + report rendering.
// ---------------------------------------------------------------------
export const file = "doctor-run.js";
export const exportName = "DOCTOR_RUN_JS";
export const header =
  '// doctor-run.js (client) — the "Analyser" button: calls /doctor,\n' +
  '// renders the report cards, wires up the Constats/Programmes tables.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
// Codes en clés fixes, jamais traduits (matchés côté serveur/schema) —
// seul le LABEL affiché change de langue. t() retombe sur la clé
// elle-même si absente (voir i18n.js) ; si le format lui-même n'est
// reconnu par aucune clé (déjà un fallback avant l'i18n : ||
// report.format), on retombe sur le code brut plutôt que d'afficher
// une clé de traduction illisible.
function formatLabel(fmt) {
  const key = 'format_' + fmt;
  const translated = t(key);
  return translated === key ? fmt : translated;
}

function stat(num, lbl) {
  return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>';
}

function kpiCard(label, value, foot, tooltip, sparklineSvg) {
  return '<div class="kpi-card"><div class="kpi-card-top"><div class="kpi-label">' + esc(label) + '</div>' +
    (tooltip ? infoIcon(tooltip) : '') + '</div><div class="kpi-value">' + esc(value) + '</div>' +
    (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') +
    (sparklineSvg ? '<div class="kpi-sparkline">' + sparklineSvg + '</div>' : '') + '</div>';
}

function issueLabel(code) {
  const key = 'issue_' + code;
  const translated = t(key);
  return translated === key ? code : translated;
}

// Aggregates issue INSTANCES (one per program, for codes like
// MISSING_TITLE) alongside issue TYPES that are already aggregated
// upstream (EMPTY_DESCRIPTIONS etc. — one issue object per feed,
// count baked into the message text) into a single "top 3 by count"
// summary — the two shapes need different counting, not just a
// group-by-code tally, or a one-per-feed aggregate would always lose
// to a one-per-program code with only 2-3 occurrences. Relies on
// SEVERITY_ORDER from issues-table.js (loaded earlier in the
// concatenated client bundle — see frontend/index.js).
// Cédric, 2026-08-25 : "dans le check, la section pb detecté dit 1
// sans catégories puis plus loin 316 contenus sans catégorie. ce
// n'est pas coherent (pareil pour autre type de pb)." The real bug:
// aggregated issue codes (MISSING_CATEGORY, DURATION_FIELD_UNRELIABLE,
// EMPTY_DESCRIPTIONS, MISSING_IMAGE, UNRESOLVABLE_IDS — see doctor.js's
// own "one issue per category, not one per program" comment) only
// ever produce ONE issue object per report, however many programs are
// really affected — entry.count++ was counting that one OBJECT, not
// the real affected-program count doctor.js now also carries as a
// genuine field on each of those (issue.affected_count). Falls back
// to counting the object itself (the pre-existing, still-correct
// behavior) for every other code, which already gets one real issue
// object per actual occurrence (MISSING_TITLE, OVERLAP, GAP, etc.).
function summarizeTopIssues(issues) {
  const byCode = new Map();
  for (const issue of issues) {
    const entry = byCode.get(issue.code) || { code: issue.code, severity: issue.severity, count: 0 };
    entry.count += issue.affected_count ?? 1;
    if (SEVERITY_ORDER[issue.severity] < SEVERITY_ORDER[entry.severity]) entry.severity = issue.severity;
    byCode.set(issue.code, entry);
  }
  return [...byCode.values()].sort((a, b) => b.count - a.count).slice(0, 3);
}

// Cédric, 2026-08-25 : multilingue FR/EN — étape "onglet Check".
// r.rule/r.observed/r.action (ruleEngineTable ci-dessous) ainsi que
// le TEXTE de chaque issue (issue.message, "Constats détaillés" plus
// bas) viennent directement de doctor.js, CÔTÉ SERVEUR — les
// traduire nécessiterait un vrai mécanisme i18n serveur (savoir la
// langue préférée avant de générer la réponse), un chantier distinct
// de celui-ci (i18n client uniquement pour l'instant). Restent donc
// en français pour cette livraison ; seuls les labels/titres/boutons
// autour d'eux, générés côté client ici, sont traduits.
function coverageLabel(status) {
  const key = 'coverage_' + status;
  const translated = t(key);
  return translated === key ? status : translated;
}
function coverageChip(label, status) {
  return '<span class="coverage-chip coverage-' + status + '">' + esc(label) + ' · ' + coverageLabel(status) + '</span>';
}

const RULE_STATUS_BADGE = { pass: 'ok', warn: 'warning', fail: 'error', na: 'neutral' };
const RULE_STATUS_LABEL = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', na: 'N/A' };
// 1.10.63 : texte traduit si doctor.js a fourni l\u2019identifiant stable (rule_id / observed_id / action_id / params), sinon texte fran\u00e7ais du serveur.
function tf(key, params, fallback) {
  const v = t(key);
  if (v === key) return fallback;
  return String(v).replace(/\\{(\\w+)\\}/g, (m, k) => (params && params[k] != null ? params[k] : m));
}
// 1.10.66 : erreur de r\u00e9cup\u00e9ration de la source traduite selon la langue de l\u2019interface (error_code + error_params fournis par le serveur).
function serverErrorText(data, fallback) {
  if (!data) return fallback;
  if (data.error_code) {
    const p = data.error_params || {};
    const body = tf(data.error_code, p, null);
    if (body) return t('fetch_err_prefix') + ' ' + body;
  }
  return data.error || fallback;
}
function issueMessage(issue) {
  return tf('im_' + issue.code, issue.params, issue.message);
}
function issueAction(issue) {
  return issue.action ? tf('ra_' + issue.code, null, issue.action) : null;
}
function ruleEngineTable(rules) {
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th>' + t('rule_col_rule') + '</th><th>' + t('rule_col_observed') + '</th><th>' + t('rule_col_status') + '</th><th>' + t('rule_col_action') + '</th></tr></thead><tbody>';
  for (const r of rules) {
    html += '<tr><td>' + esc(r.rule_id ? tf('rule_' + r.rule_id, null, r.rule) : r.rule) + '</td><td class="rule-observed">' + esc(r.observed_id && r.observed_id !== 'ratio' && r.observed_id !== 'pct' ? tf('ro_' + r.observed_id, r.observed_params, r.observed) : r.observed) + '</td>' +
      '<td><span class="badge badge-' + RULE_STATUS_BADGE[r.status] + '">' + RULE_STATUS_LABEL[r.status] + '</span></td>' +
      '<td class="rule-action">' + (r.action ? esc(r.action_id ? tf('ra_' + r.action_id, null, r.action) : r.action) : '—') + '</td></tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function metadataCompletenessBody(s) {
  let html = '<p class="hint" style="margin-bottom:10px;">' + t('metadata_completeness_hint') + '</p>';
  html += dnaBarRow(t('field_description'), 100 - s.empty_description_pct, (100 - s.empty_description_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_category'), 100 - s.missing_category_pct, (100 - s.missing_category_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_image'), 100 - s.missing_image_pct, (100 - s.missing_image_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_usable_id'), s.identity_coverage_pct, s.identity_coverage_pct + '%');
  html += dnaBarRow(t('field_rating'), 100 - s.missing_rating_pct, (100 - s.missing_rating_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_production_date'), 100 - s.missing_production_date_pct, (100 - s.missing_production_date_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_image_dimensions'), 100 - s.missing_artwork_dimensions_pct, (100 - s.missing_artwork_dimensions_pct).toFixed(1).replace('.0', '') + '%');
  return html;
}

function renderReport(report) {
  const s = report.summary;
  const fmtLabel = formatLabel(report.format);

  // A fresh live check supersedes the lightweight D1-only preview
  // (loadCheckD1Preview, channels.js) — hide it rather than show both
  // side by side once the real thing is available.
  const d1Preview = document.getElementById('checkD1Preview');
  if (d1Preview) {
    d1Preview.classList.add('hidden');
    d1Preview.innerHTML = '';
  }

  let html = '<div class="card">';
  html += '<div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:6px;">';
  html += '<span class="badge badge-fmt">' + esc(fmtLabel) + '</span>';
  html += report.valid
    ? '<span class="badge badge-ok">' + t('check_valid') + '</span>'
    : '<span class="badge badge-error">' + t('check_errors_detected') + '</span>';
  html += '<span class="badge badge-neutral">' + tzLabel() + '</span>';
  html += '</div>';

  if (report.channel) {
    html += '<div class="hint">' + t('check_channel_label') + ' ' + esc(report.channel.channel_name || report.channel.channel_id || '—') +
      (report.channel.provider ? ' · ' + t('check_provider_label') + ' ' + esc(report.channel.provider) : '') +
      (s ? ' · ' + s.program_count + ' ' + t('check_program_word') + (s.program_count > 1 ? 's' : '') : '') + '</div>';
  }

  if (s) {
    html += '<div class="kpi-row">';
    html += kpiCard(t('kpi_xml_validity'), report.valid ? 'Pass' : 'Fail', report.valid ? t('kpi_no_blocking_errors') : t('kpi_blocking_errors_detected'), t('kpi_xml_validity_tooltip'));
    html += kpiCard(
      t('kpi_timeline_integrity'),
      s.timeline_integrity_pct != null ? s.timeline_integrity_pct + '%' : '—',
      s.timeline_integrity_pct != null ? s.overlap_count + ' ' + t('kpi_overlap_short') + ' · ' + s.gap_count + ' ' + t('kpi_gap_short') : t('kpi_not_enough_transitions'),
      t('kpi_timeline_integrity_tooltip')
    );
    html += kpiCard(t('kpi_identity_coverage'), s.identity_coverage_pct + '%', t('kpi_usable_identifier'), t('kpi_identity_coverage_tooltip'));
    html += kpiCard(
      t('kpi_duration_consistency'),
      s.duration_consistency_pct != null ? s.duration_consistency_pct + '%' : '—',
      s.duration_consistency_pct != null ? s.duration_field_present_count + ' ' + t('kpi_programs_with_duration_field') : t('kpi_no_duration_field'),
      t('kpi_duration_consistency_tooltip')
    );
    html += '</div>';

    if (s.time_range) {
      const startMs = Date.parse(s.time_range.start);
      const endMs = Date.parse(s.time_range.end);
      const periodLabel = !Number.isNaN(startMs) && !Number.isNaN(endMs)
        ? tlFmtDay(startMs) + ' ' + tlFmtHM(startMs) + ' \u2192 ' + tlFmtDay(endMs) + ' ' + tlFmtHM(endMs) + ' ' + tzLabel(endMs)
        : esc(s.time_range.start) + ' \u2192 ' + esc(s.time_range.end);
      html += '<div class="hint">' + t('ch_covered_period') + ' ' + periodLabel + '</div>';
    }
  }
  html += '</div>';

  // Chaque widget ci-dessous devient sa propre .card de premier
  // niveau, plus jamais imbriquée dans le grand cadre du résumé
  // ci-dessus — Cédric, retour direct sur l'interface (2026-08-25) :
  // "chaque widget se trouve dans le meme cadre, dififficle de
  // differencier. la page ads est mieux construite, chaque widget
  // est dans une box isolée." Même motif déjà utilisé par
  // renderAdLoad (adload-view.js), pris comme référence.
  if (s) {
    if (report.dna && report.dna.coverage) {
      let coverageBody = '<p class="hint" style="margin-bottom:8px;">' + t('coverage_support_hint') + '</p>';
      coverageBody += '<div class="coverage-chips">';
      coverageBody += coverageChip(t('field_category_short'), report.dna.coverage.category);
      coverageBody += coverageChip(t('field_image'), report.dna.coverage.image);
      coverageBody += coverageChip(t('field_language'), report.dna.coverage.language);
      coverageBody += coverageChip(t('field_rating'), report.dna.rating_mix && report.dna.rating_mix.length ? 'yes' : 'no');
      coverageBody += coverageChip(t('field_franchise'), report.dna.franchise_groups && report.dna.franchise_groups.length ? 'yes' : 'no');
      coverageBody += '</div>';
      html += dnaCard(t('coverage_support_title'), t('coverage_support_desc'), coverageBody);
    }

    html += '<div class="two-col">';
    html += dnaCard(t('metadata_completeness_title'), t('metadata_completeness_desc'), metadataCompletenessBody(s));

    let issuesDetectedBody = report.issues.length === 0
      ? '<div class="empty">' + t('no_issues_detected') + '</div>'
      : '<div class="issue-summary-row">' + summarizeTopIssues(report.issues).map((top) => (
          '<div class="issue-summary-card issue-summary-' + top.severity + '"><div class="issue-summary-num">' + top.count + '</div><div class="issue-summary-label">' + esc(issueLabel(top.code)) + '</div></div>'
        )).join('') + '</div>';
    html += dnaCard(t('issues_detected_title'), t('issues_detected_desc'), issuesDetectedBody);
    html += '</div>';
  }

  if (report.rule_engine && report.rule_engine.length) {
    html += dnaCard(t('rule_engine_title'), t('rule_engine_desc'), ruleEngineTable(report.rule_engine));
  }

  html += '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + t('detailed_findings_title') + '</h3>' + infoIcon(t('detailed_findings_tooltip')) + '</div>';
  if (report.issues.length === 0) {
    html += '<div class="empty">' + t('no_issues_detected') + '</div>';
  } else {
    html += '<div class="filter-row">';
    html += '  <input type="text" id="issuesSearch" placeholder="' + t('issues_search_placeholder') + '">';
    html += '  <select id="issuesSeverityFilter">';
    html += '    <option value="">' + t('issues_all_severities') + '</option>';
    html += '    <option value="error">' + t('severity_error') + '</option>';
    html += '    <option value="warning">' + t('severity_warning') + '</option>';
    html += '    <option value="info">' + t('severity_info') + '</option>';
    html += '  </select>';
    html += '  <button class="btn btn-ghost" id="issuesClearFiltersBtn">' + t('clear') + '</button>';
    html += '  <button class="btn btn-ghost" id="issuesExportBtn" title="' + t('issues_export_tooltip') + '">' + t('issues_export_xlsx') + '</button>';
    html += '</div>';
    html += '<div class="result-line" id="issuesResultLine"></div>';
    html += '<div class="pagination-row">';
    html += '  <div class="pagination" id="issuesPaginationTop"></div>';
    html += '  <label class="page-size"><span>' + t('per_page') + '</span>';
    html += '    <select id="issuesPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option></select>';
    html += '  </label>';
    html += '</div>';
    html += '<div class="issue-list" id="issuesList"></div>';
    html += '<div class="pagination" id="issuesPagination"></div>';
  }
  html += '</div>';

  if (report.programs && report.programs.length) {
    html += '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + t('programs_title') + '</h3>' + infoIcon(t('programs_tooltip')) + '</div>';
    html += '<p class="hint" style="margin-bottom:12px;">' + t('programs_locate_hint') + '</p>';
    html += '<div class="filter-row">';
    html += '  <input type="text" id="progSearch" placeholder="' + t('programs_search_placeholder') + '">';
    html += '  <select id="progFlagFilter">';
    html += '    <option value="">' + t('programs_filter_all') + '</option>';
    html += '    <option value="any">' + t('programs_filter_any_issue') + '</option>';
    html += '    <option value="missingImage">' + t('programs_filter_no_image') + '</option>';
    html += '    <option value="missingCategory">' + t('programs_filter_no_category') + '</option>';
    html += '    <option value="missingDescription">' + t('programs_filter_no_description') + '</option>';
    html += '    <option value="missingTitle">' + t('programs_filter_missing_title') + '</option>';
    html += '    <option value="missingTime">' + t('programs_filter_incomplete_time') + '</option>';
    html += '    <option value="invalidRange">' + t('programs_filter_invalid_range') + '</option>';
    html += '    <option value="zeroDuration">' + t('programs_filter_zero_duration') + '</option>';
    html += '    <option value="durationMismatch">' + t('programs_filter_duration_mismatch') + '</option>';
    html += '    <option value="overlap">' + t('programs_filter_overlap') + '</option>';
    html += '    <option value="unresolvableId">' + t('programs_filter_unresolvable_id') + '</option>';
    html += '  </select>';
    // Cédric, 2026-09-04: "il serait bien de pouvoir exporter en JSON
    // la liste des programmes qui ont au moins une erreur. une option
    // a ajouter dans la barre de filtres, une icone simple, entre le
    // filtre et le bouton effacer." Deliberately independent of
    // whatever filter/search is currently applied — this exports
    // every real program with at least one flag set (hasAnyFlag,
    // already the exact same real check the "any" filter option above
    // already uses), not just whatever's currently visible on screen.
    html += '  <button class="icon-btn" id="progExportErrorsBtn" title="' + esc(t('programs_export_errors_title')) + '">\u2b07</button>';
    html += '  <button class="btn btn-ghost" id="progClearFiltersBtn">' + t('clear') + '</button>';
    html += '</div>';
    html += '<div class="result-line" id="progResultLine"></div>';
    html += '<div class="pagination-row">';
    html += '  <div class="pagination" id="progPaginationTop"></div>';
    html += '  <label class="page-size"><span>' + t('per_page') + '</span>';
    html += '    <select id="progPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option></select>';
    html += '  </label>';
    html += '</div>';
    html += '<div id="progList"></div>';
    html += '<div class="pagination" id="progPagination"></div>';
    html += '</div>';
  }

  // Moved to the end of the report (was first) — the analysis results
  // themselves are what people scan first; the raw source is a
  // reference to check afterward, not the headline.
  html += renderSourceViewer(report);

  if (report.pivot_sample) {
    html += '<div class="card"><details class="raw"><summary>' + t('pivot_sample_summary') + '</summary>';
    html += '<pre>' + esc(JSON.stringify(report.pivot_sample, null, 2)) + '</pre></details></div>';
  }

  $('results').innerHTML = html;
  $('results').classList.remove('hidden');

  initSourceViewer(report);
  if (report.issues.length > 0) initIssuesTable(report.issues);
  if (report.programs && report.programs.length) initProgramsTable(report.programs);

  // Analyse tab — channel header + timeline + DNA, rendered into its
  // own container so switching tabs doesn't require re-running
  // anything; all three operate on this same report. Timeline uses
  // report.timeline_programs (D1 re-read server-side, see
  // routes/doctor.js) rather than report.programs — the latter
  // carries validation flags that only exist from the fresh parse and
  // don't belong in a "what does D1 actually have" view. Those flags
  // still inform the timeline's per-block error marker below, keyed
  // by start time, since D1 doesn't store validation state at all.
  const analyseChannelId = report.channel && report.channel.channel_id;

  // Shared header builder (client/channels.js) so this live-check path
  // and the memorized-channel-picker path render an identical header —
  // logo comes from the already-loaded sources catalog (sourcesAll),
  // not from the check itself (nothing parsed ever carries a logo).
  const matchingSource = analyseChannelId ? sourcesAll.find((s) => s.channelId === analyseChannelId) : null;
  if (analyseChannelId && report.latest_epg_date && typeof noteLatestEpgDate === 'function') noteLatestEpgDate(analyseChannelId, report.latest_epg_date);
  const analyseHeaderHtml = report.channel
    ? renderAnalyseChannelHeader(
        analyseChannelId,
        report.channel.channel_name || report.channel.channel_id,
        report.channel.provider,
        matchingSource && matchingSource.logoUrl,
        report.summary ? { periodLabel: periodSpanLabel(report.summary.time_range), programCount: report.summary.program_count } : null,
        matchingSource && matchingSource.playerUrl,
        matchingSource && matchingSource.id,
        report.latest_epg_date,
        matchingSource && matchingSource.hasErrors
      )
    : '';

  const ERROR_FLAG_KEYS = ['missingTitle', 'missingTime', 'invalidRange', 'zeroDuration'];
  const errorStarts = (report.programs || [])
    .filter((p) => p.flags && ERROR_FLAG_KEYS.some((k) => p.flags[k]))
    .map((p) => p.start)
    .filter(Boolean);

  // Header goes to the persistent slot above the tabs (markup/shell.js's
  // CHANNEL_HEADER_SLOT), not into analyseResults — written
  // unconditionally (even '' ) so switching to a channel-less state
  // doesn't leave a stale header from whatever was loaded before.
  const headerWrapEl = $('analyseHeaderWrap');
  if (headerWrapEl) headerWrapEl.innerHTML = analyseHeaderHtml;

  const analyseHtml = renderTimeline(report.timeline_programs, analyseChannelId) + renderHeatmap(analyseChannelId) + renderDna(report.dna, analyseChannelId, true);
  if (analyseHtml) {
    $('analyseResults').innerHTML = analyseHtml;
    $('analyseResults').classList.remove('hidden');
    $('analyseEmpty').classList.add('hidden');
    initAnalyseRefreshButton(analyseChannelId);
    initAnalyseDeleteChannelButton(matchingSource && matchingSource.id, report.channel.channel_name || report.channel.channel_id);
    initTimeline(report.timeline_programs, analyseChannelId, errorStarts);
    initWeekView(analyseChannelId);
    initHeatmap(analyseChannelId);
    initDna(analyseChannelId, report.dna, true);
    initAnalyseVideoPlayer(matchingSource && matchingSource.playerUrl);
  }
  // Ads tab — separate from analyseHtml above (a dedicated tab, not a
  // card inside Analyse, since 1.6.12), but driven by the exact same
  // fresh-check data. refreshAdsTab handles its own eligibility check
  // (isOkastChannel) and tab-button visibility — nothing here needs to
  // duplicate that decision.
  refreshAdsTab(analyseChannelId, report.channel && report.channel.provider, report.format);
  // Content tab — same reasoning, no OKAST gating (any channel can
  // have programming to analyze, unlike Ad Load).
  refreshContentTab(analyseChannelId);
  // Stream tab, 2026-09-15 — same real driving data (a fresh check
  // may have just set/changed playerUrl), own eligibility check
  // (does sourcesAll's own matching source have a real playerUrl).
  refreshStreamTab(analyseChannelId);
  // Monétisation tab, 2026-09-25 — same reasoning as Content: no
  // OKAST-only gating, any channel can have a distribution partner
  // reporting revenue for it.
  refreshMonetizationTab(analyseChannelId);
}

// Shared by both #runBtn (full editable form, adding/re-checking by
// URL or pasted content) and #checkReadOnlyRunBtn (the read-only
// "reader" panel, re-analyzing whichever channel was last selected
// from the grid) — one analysis flow, two entry points, rather than
// duplicating this whole fetch/error-handling block for the second
// button. Both buttons get disabled/re-enabled together since only
// one of the two cards is ever visible at a time anyway.
async function runAnalysis(url, raw) {
  if (!url && !raw) {
    $('statusLine').textContent = t('check_url_or_paste_required');
    $('statusLine').className = 'status-line err';
    return;
  }
  const runBtn = $('runBtn');
  const readOnlyBtn = $('checkReadOnlyRunBtn');
  runBtn.disabled = true;
  if (readOnlyBtn) readOnlyBtn.disabled = true;
  $('statusLine').textContent = t('check_analysis_in_progress');
  $('statusLine').className = 'status-line';
  try {
    const res = await fetch('/doctor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + CURRENT_KEY,
      },
      body: JSON.stringify(url ? { url } : { content: raw }),
    });
    if (res.status === 401) {
      localStorage.removeItem(STORAGE_KEY);
      CURRENT_KEY = null;
      $('gate').classList.remove('hidden');
      $('app').classList.add('hidden');
      throw new Error(t('check_access_revoked'));
    }
    // Read as text first rather than calling res.json() blindly — if
    // Cloudflare's edge (or the Worker crashing hard enough to bypass
    // our own error handling entirely) returns an HTML error page
    // instead of JSON, res.json() throws a cryptic browser-native
    // "Unexpected token '<'" with no indication of what actually went
    // wrong. Surfacing the real response snippet instead usually shows
    // the Cloudflare error code (e.g. "Error 1101" = Worker threw an
    // exception, "1102" = CPU time exceeded) directly in the status
    // line, which is far more actionable than a JS syntax error.
    const bodyText = await res.text();
    let data;
    try {
      data = JSON.parse(bodyText);
    } catch {
      const snippet = bodyText.trim().slice(0, 160).replace(/\s+/g, ' ');
      throw new Error(
        t('check_invalid_server_response_prefix') + res.status + t('check_invalid_server_response_suffix') + snippet + (bodyText.length > 160 ? '\u2026' : '') + '"'
      );
    }
    if (!res.ok) throw new Error(serverErrorText(data, t('check_generic_server_error')));
    $('statusLine').textContent = '';
    renderReport(data);
    // 1.10.79 — après une analyse par URL, la chaîne est mémorisée côté serveur : on la sélectionne pour afficher aussitôt ses champs complémentaires (logo, lecteur, plateformes, OKAST…), qui restaient cachés sur « Nouveau lien ».
    if (url) {
      loadSources().then(() => {
        const saved = sourcesAll.find((s) => s.url === url.trim());
        if (saved && typeof selectSourceInCheckForm === 'function') selectSourceInCheckForm(saved);
      });
    }
  } catch (e) {
    $('statusLine').textContent = e.message;
    $('statusLine').className = 'status-line err';
  } finally {
    runBtn.disabled = false;
    if (readOnlyBtn) readOnlyBtn.disabled = false;
  }
}

$('runBtn').addEventListener('click', () =>
  runAnalysis($('epgUrl').value.trim(), $('epgRaw').value.trim())
);

// The read-only panel never lets a restricted user type a URL — it
// only ever re-runs whatever channel was last selected from the
// memorized-channels grid, whose URL selectSourceInCheckForm already
// wrote into the (possibly hidden, for this user) #epgUrl field. That
// shared field is the single source of truth for "which URL", so this
// button doesn't need its own separate storage for it.
$('checkReadOnlyRunBtn').addEventListener('click', () =>
  runAnalysis($('epgUrl').value.trim(), '')
);
`;
