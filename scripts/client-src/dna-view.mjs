// Source du module client dna-view.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// dna-view.js (client) — renders the report.dna profile computed by
// lib/dna.js: category mix, dayparting, duration profile, repetition,
// keywords, languages. Reuses the stat()/esc() helpers already defined
// by doctor-run.js/utils.js — safe forward/global reference, same as
// every other fragment in this file.
// ---------------------------------------------------------------------
export const file = "dna-view.js";
export const exportName = "DNA_VIEW_JS";
export const header =
  '// dna-view.js (client) — renders report.dna (see lib/dna.js):\n' +
  '// category mix, dayparting, duration profile, repetition rate,\n' +
  '// dominant keywords, language mix. One snapshot in, one profile out\n' +
  '// — see lib/dna.js\'s header comment for the v1 scope decision.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
function dnaBarRow(label, valuePct, valueText) {
  return '<div class="dna-bar-row">' +
    '<div class="dna-bar-label" title="' + esc(label) + '">' + esc(label) + '</div>' +
    '<div class="dna-bar-track"><div class="dna-bar-fill" style="width:' + Math.min(100, valuePct) + '%"></div></div>' +
    '<div class="dna-bar-value">' + esc(valueText != null ? valueText : valuePct + '%') + '</div>' +
    '</div>';
}

// Ring/donut chart — SVG, no library. Uses var(--accent) rather than
// a fixed color so the active arc stays visible in both themes
// (--accent swaps navy -> gold in dark mode already, same rule the
// rest of the app relies on for exactly this reason).
function donutChart(pctValue, centerLabel, centerSubLabel) {
  const r = 46;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, pctValue));
  const offset = circumference * (1 - clamped / 100);
  return '<svg viewBox="0 0 120 120" width="120" height="120">' +
    '<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="14"/>' +
    '<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="var(--accent)" stroke-width="14" stroke-dasharray="' + circumference.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" stroke-linecap="round" transform="rotate(-90 60 60)"/>' +
    '<text x="60" y="56" text-anchor="middle" fill="var(--text)" style="font-family:Fraunces,serif; font-size:22px; font-weight:600;">' + esc(centerLabel) + '</text>' +
    '<text x="60" y="73" text-anchor="middle" fill="var(--gray)" style="font-family:Outfit,sans-serif; font-size:9px;">' + esc(centerSubLabel) + '</text>' +
    '</svg>';
}

// Every DNA "widget" is its own card with a title + (i) tooltip —
// mirrors the mockup's per-metric card layout instead of one long
// scroll of sections inside a single mega-card.
function dnaCard(title, tooltipText, innerHtml, extraClass) {
  return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '">' +
    '<div class="widget-header"><h3 style="margin:0;">' + esc(title) + '</h3>' + infoIcon(tooltipText) + '</div>' +
    innerHtml +
    '</div>';
}

function fmtHours(h) {
  if (h == null) return null;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return whole + 'h ' + String(mins).padStart(2, '0');
}

// Synthesizes the 4 headline KPIs (format, catalogue breadth /
// concentration, rediffusion) into one plain-language sentence — a
// first pass at what was earlier proposed as "libellés qualitatifs"
// (discussed but left unimplemented pending calibration). Thresholds
// below are a STARTING POINT, not calibrated against real channel
// data — documented explicitly here, as actual numbers rather than
// buried magic constants, so they're easy to find and retune together
// once real usage shows whether they're too strict/lenient.
function synthesizeDnaKpiSentence(dna) {
  // Degenerate case: genuinely no program data to characterize.
  // Without this guard, the thresholds below still "match" something
  // (0% concentration falls into the "large catalogue" bucket, 0%
  // rediffusion falls into "contenu majoritairement inédit") and
  // produce a confidently-worded but nonsensical sentence like "large
  // catalogue (0 titre)" — misleading rather than merely unhelpful.
  if (!dna.unique_title_count) {
    return t('dna_kpi_sentence_no_data');
  }

  const parts = [];

  const m = dna.median_duration_minutes;
  const formatLabel = m == null ? null : m < 15 ? t('dna_format_very_short') : m < 45 ? t('dna_format_standard') : m < 90 ? t('dna_format_long') : t('dna_format_very_long');
  parts.push(formatLabel ? t('dna_grid_in_format') + formatLabel : t('dna_grid'));

  const c = dna.top5_airtime_pct;
  const concLabel = c > 60 ? t('dna_conc_few_titles') : c > 30 ? t('dna_conc_moderate') : t('dna_conc_large_catalogue');
  parts.push(concLabel + ' (' + dna.unique_title_count + ' ' + (dna.unique_title_count > 1 ? t('dna_titles_plural') : t('dna_titles_singular')) + ')');

  let sentence = parts.join(', ');

  // Explicit caveat rather than a number when the sample is too short
  // to trust (is_short_sample — see the 48h threshold in dna.js): a
  // misleadingly confident-sounding % here would undermine the whole
  // sentence's credibility, exactly the trap the earlier "échantillon
  // court" KPI-foot warning already exists to avoid.
  if (dna.is_short_sample) {
    sentence += t('dna_kpi_sentence_short_sample_suffix');
  } else if (dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    const repLabel = r < 20 ? t('dna_repeat_mostly_new') : r < 50 ? t('dna_repeat_moderate') : t('dna_repeat_high');
    sentence += ', ' + repLabel;
  }

  return sentence + '.';
}

// "Programming Insights & Recommendations" — deterministic, threshold-
// based observations synthesized from the DNA metrics already
// computed above, phrased as OBSERVATION -> IMPLICATION -> OPTION,
// never "error -> fix" and never an automatic value judgment ("this
// is bad"). A channel deliberately built around a handful of core
// titles isn't wrong, it's a choice — the phrasing always leaves room
// for that reading rather than asserting a problem. At most one
// recommendation per axis (repeat pressure, catalogue concentration,
// daypart differentiation), which naturally keeps this within 3-5
// items without separate ranking/truncation logic being needed yet.
// Thresholds are a FIRST PASS, not calibrated against real channel
// data — documented as literal numbers so they're easy to find and
// retune together once real usage shows whether they're right.
function buildProgrammingInsights(dna) {
  const insights = [];

  // Axis 1 — repeat pressure. Only evaluated with enough time span to
  // trust the underlying number (same is_short_sample guard already
  // used by the Rotation card's own caveat) — a recommendation built
  // on a number we already know isn't reliable yet would be worse
  // than no recommendation at all.
  if (!dna.is_short_sample && dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    if (r > 60) {
      const intervalClause = dna.median_reair_interval_hours != null
        ? t('dna_insight_high_repeat_interval_prefix') + fmtHours(dna.median_reair_interval_hours)
        : '';
      insights.push({
        title: t('dna_insight_high_repeat_title'),
        body: r + t('dna_insight_high_repeat_body_mid') + intervalClause + t('dna_insight_high_repeat_body_suffix'),
      });
    } else if (r < 20) {
      insights.push({
        title: t('dna_insight_low_repeat_title'),
        body: t('dna_insight_low_repeat_body_prefix') + r + t('dna_insight_low_repeat_body_suffix'),
      });
    }
  }

  // Axis 2 — catalogue concentration. Requires MORE than 5 unique
  // titles before evaluating "top 5" concentration at all — with 5 or
  // fewer titles total, "the top 5" trivially IS the whole catalogue
  // (100% by construction), which would flag "forte concentration" on
  // a channel where that framing is meaningless, not a real finding.
  if (dna.top5_airtime_pct != null && dna.unique_title_count > 5) {
    const c = dna.top5_airtime_pct;
    if (c > 60) {
      insights.push({
        title: t('dna_insight_high_conc_title'),
        body: t('dna_insight_high_conc_body_prefix') + c + t('dna_insight_high_conc_body_suffix'),
      });
    } else if (c < 25) {
      insights.push({
        title: t('dna_insight_low_conc_title'),
        body: t('dna_insight_low_conc_body_prefix') + c + t('dna_insight_low_conc_body_mid') + dna.unique_title_count + t('dna_insight_low_conc_body_suffix'),
      });
    }
  }

  // Axis 3 — daypart differentiation, made possible by Daypart DNA
  // (1.5.43). Needs at least 2 dayparts carrying real data with a
  // known dominant category — comparing "the schedule at 3am" to "the
  // schedule at 8pm" needs both to actually exist in the sample.
  if (dna.daypart_dna) {
    const withData = dna.daypart_dna.filter((d) => d.program_count > 0 && d.top_category);
    if (withData.length >= 2) {
      const distinctTopCategories = new Set(withData.map((d) => d.top_category.name));
      if (distinctTopCategories.size === 1) {
        const catName = [...distinctTopCategories][0];
        insights.push({
          title: t('dna_insight_low_differentiation_title'),
          body: '"' + catName + '"' + t('dna_insight_low_differentiation_body_suffix'),
        });
      } else {
        const detail = withData.map((d) => d.label.split(' ')[0] + ' : ' + d.top_category.name).join(', ');
        insights.push({
          title: t('dna_insight_good_differentiation_title'),
          body: t('dna_insight_good_differentiation_body_prefix') + detail + t('dna_insight_good_differentiation_body_suffix'),
        });
      }
    }
  }

  return insights.slice(0, 5); // belt-and-braces cap — at most 3 can realistically fire today (one per mutually exclusive axis), kept explicit for when a future axis is added
}

// One "most repeated" row: thumbnail + title + count badge (right-
// justified) + chevron, collapsible to reveal the same detail layout
// as the timeline's own click-to-detail panel (tl-details classes,
// reused as-is for visual consistency rather than a parallel style).
const MAX_AIRINGS_SHOWN = 12;
function repeatedItemRow(r, idx, channelId) {
  const thumbHtml = r.image_url
    ? '<img class="repeated-thumb" src="' + esc(r.image_url) + '" loading="lazy" onerror="this.outerHTML=\\'<div class=&quot;repeated-thumb repeated-thumb-empty&quot;></div>\\'">'
    : '<div class="repeated-thumb repeated-thumb-empty"></div>';

  let html = '<div class="repeated-item">';
  html += '<button type="button" class="repeated-row" onclick="toggleRepeatedItem(this)">';
  html += thumbHtml;
  html += '<span class="repeated-title">' + esc(r.title) + '</span>';
  html += '<span class="tag repeated-count">x' + r.count + '</span>';
  html += '<span class="repeated-chevron">\u2304</span>';
  html += '</button>';

  const catText = (r.category && r.category.length) ? r.category.join(', ') : '\u2014';
  let detailsInner = '<div class="tl-details-img">' + (r.image_url ? '<img src="' + esc(r.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</div>';
  detailsInner += '<div class="tl-details-body">';
  detailsInner += '<div class="tl-details-title">' + esc(r.title) + '</div>';
  if (r.subtitle) detailsInner += '<div class="tl-details-subtitle">' + esc(r.subtitle) + '</div>';
  detailsInner += '<div class="tl-details-meta">' + (r.duration_minutes != null ? r.duration_minutes + ' min · ' : '') + esc(t('tl_genre_label')) + esc(catText) + (r.language ? ' · ' + esc(r.language) : '') + '</div>';
  if (r.description) detailsInner += '<div class="tl-details-desc">' + esc(r.description) + '</div>';
  if (r.airings && r.airings.length) {
    const shown = r.airings.slice(0, MAX_AIRINGS_SHOWN).map((a) => {
      const ms = Date.parse(a.start);
      return tlFmtDay(ms) + ' ' + tlFmtHM(ms);
    }).join(', ');
    const overflow = r.airings.length > MAX_AIRINGS_SHOWN ? ' +' + (r.airings.length - MAX_AIRINGS_SHOWN) + t('dna_more_suffix') : '';
    detailsInner += '<div class="repeated-airings"><strong>' + r.airings.length + ' ' + (r.airings.length > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + '</strong> (' + tzLabel() + ') : ' + esc(shown) + esc(overflow) + '</div>';
  }
  // Content Intelligence entry point (Phase 1 — Exposure + Rotation).
  // Switches to the dedicated Content tab and pre-selects this exact
  // title there (window.goToContentIntelligence, client/content-view.js)
  // rather than expanding inline — the tab has its own selector as the
  // primary entry point, this is the second one. Only rendered when a
  // channelId is actually known (defensive — repeatedItemRow always
  // receives one in practice, both call sites in renderDnaBody pass it
  // through).
  if (channelId) {
    detailsInner += '<button type="button" class="btn btn-ghost" style="margin-top:10px;" data-title="' + esc(r.title) + '" data-channel-id="' + esc(channelId) + '" onclick="goToContentIntelligence(this)">' + esc(t('dna_analyze_this_content')) + '</button>';
  }
  detailsInner += '</div>';

  html += '<div class="tl-details repeated-details hidden">' + detailsInner + '</div>';
  html += '</div>';
  return html;
}

window.toggleRepeatedItem = function (btn) {
  const item = btn.closest('.repeated-item');
  if (!item) return;
  const details = item.querySelector('.repeated-details');
  const chevron = btn.querySelector('.repeated-chevron');
  const willOpen = details.classList.contains('hidden');
  details.classList.toggle('hidden', !willOpen);
  if (chevron) chevron.textContent = willOpen ? '\u2303' : '\u2304';
};

// 1.10.70 : carte visuelle de programme (m\u00eame logique que le d\u00e9tail de la frise : visuel 16:9, titre, m\u00e9ta).
function dnaProgramCards(items, badgeFn) {
  let html = '<div class="dna-pcards">';
  for (const it of items) {
    const img = it.image_url
      ? '<img src="' + esc(it.image_url) + '" loading="lazy" onerror="this.style.visibility=\\'hidden\\'">'
      : '';
    const cat = it.category && it.category.length ? it.category.slice(0, 2).join(', ') : '';
    html += '<div class="dna-pcard"><div class="dna-pcard-img">' + img + '<span class="tag dna-pcard-badge">' + esc(badgeFn(it)) + '</span></div>' +
      '<div class="dna-pcard-title">' + esc(it.title) + '</div>' +
      '<div class="dna-pcard-meta">' + esc((it.duration_minutes != null ? it.duration_minutes + ' min' : '') + (it.duration_minutes != null && cat ? ' \u00b7 ' : '') + cat) + '</div></div>';
  }
  return html + '</div>';
}

function renderDnaBody(dna, channelId, trend) {
  if (!dna) return '<div class="card"><div class="empty">' + esc(t('dna_no_data_for_period')) + '</div></div>';

  const uniqueTitleSparkline = trend ? renderSparkline(trend.map((t) => t.unique_title_count)) : '';
  const repetitionRateSparkline = trend ? renderSparkline(trend.map((t) => t.repetition_rate_pct)) : '';
  const top5Sparkline = trend ? renderSparkline(trend.map((t) => t.top5_airtime_pct)) : '';

  let html = '<div class="card">';
  html += '<p class="dna-kpi-summary">' + esc(synthesizeDnaKpiSentence(dna)) + '</p>';
  html += '<div class="kpi-row">';
  html += kpiCard(t('dna_kpi_format'), dna.median_duration_minutes != null ? dna.median_duration_minutes + ' min' : '—', dna.mean_duration_minutes != null ? t('dna_kpi_format_foot_prefix') + dna.mean_duration_minutes + ' min' : '', t('dna_kpi_format_tooltip'));
  html += kpiCard(t('dna_kpi_repetition_rate'), dna.repetition_rate_pct + '%', dna.is_short_sample ? t('dna_short_sample_warning') : dna.repeat_airtime_pct + t('dna_kpi_repetition_rate_foot_suffix'), t('dna_kpi_repetition_rate_tooltip') + (repetitionRateSparkline ? t('dna_trend_below_suffix') : ''), repetitionRateSparkline);
  html += kpiCard(t('dna_kpi_concentration'), dna.top5_airtime_pct + '%', t('dna_kpi_concentration_foot_prefix') + dna.top10_airtime_pct + '%', t('dna_kpi_concentration_tooltip') + (top5Sparkline ? t('dna_trend_below_suffix') : ''), top5Sparkline);
  html += kpiCard(t('dna_kpi_breadth'), dna.unique_title_count, dna.airings_per_asset != null ? dna.airings_per_asset + t('dna_kpi_breadth_foot_suffix') : '', t('dna_kpi_breadth_tooltip') + (uniqueTitleSparkline ? t('dna_trend_below_suffix') : ''), uniqueTitleSparkline);
  html += '</div>';
  html += '</div>';

  // --- Format & rythme + Rotation, side by side ---
  let formatBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_format_body_intro')) + '</p>';
  if (dna.duration_histogram && dna.duration_histogram.length > 1) {
    formatBody += '<p class="hint" style="margin-bottom:8px;">' + esc(t('dna_format_body_quintiles_note')) + '</p>';
    for (const b of dna.duration_histogram) formatBody += dnaBarRow(b.label + ' min', b.pct, b.count + ' ' + (b.count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')));
  } else {
    for (const d of dna.duration_profile) formatBody += dnaBarRow(d.label, d.pct, d.count + ' ' + (d.count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')));
  }

  if (dna.format_extremes) {
    formatBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_shortest')) + '</div>' + dnaProgramCards(dna.format_extremes.shortest, (it) => it.duration_minutes + ' min');
    formatBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_longest')) + '</div>' + dnaProgramCards(dna.format_extremes.longest, (it) => it.duration_minutes + ' min');
  }

  let rotationBody = '<div style="display:flex; align-items:center; gap:20px; flex-wrap:wrap;">';
  rotationBody += donutChart(dna.repeat_airtime_pct, dna.repeat_airtime_pct + '%', t('dna_donut_rediffusion_label'));
  rotationBody += '<div style="flex:1; min-width:160px; display:flex; flex-direction:column; gap:6px; font-size:12.5px;">';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_programmes_plural_cap')) + '</span><strong>' + dna.program_count + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_unique_titles')) + '</span><strong>' + dna.unique_title_count + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_median_reair_interval')) + '</span><strong>' + (fmtHours(dna.median_reair_interval_hours) || '—') + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_reairs_under_24h')) + '</span><strong>' + (dna.reairs_within_24h_pct != null ? dna.reairs_within_24h_pct + '%' : '—') + '</strong></div>';
  rotationBody += '</div></div>';
  if (dna.is_short_sample) {
    rotationBody += '<div class="short-sample-note">' + esc(t('dna_short_sample_note_prefix')) + fmtHours(dna.sample_span_hours) + esc(t('dna_short_sample_note_suffix')) + '</div>';
  }

  if (dna.rotation_leaders && dna.rotation_leaders.length) {
    rotationBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_fastest_rotation')) + '</div>' + dnaProgramCards(dna.rotation_leaders, (it) => (fmtHours(it.median_interval_hours) || '') + ' \u00b7 x' + it.count);
  }

  html += '<div class="two-col">';
  html += dnaCard(t('dna_card_format_title'), t('dna_card_format_tooltip'), formatBody);
  html += dnaCard(t('dna_card_rotation_title'), t('dna_card_rotation_tooltip'), rotationBody);
  html += '</div>';

  // --- Catalogue breadth & concentration + Schedule architecture, side by side ---
  let breadthBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_breadth_body_intro')) + '</p>';
  breadthBody += dnaBarRow(t('dna_top5_titles'), dna.top5_airtime_pct);
  breadthBody += dnaBarRow(t('dna_top10_titles'), dna.top10_airtime_pct);
  // Only shown past 10 unique titles — below that, "top 20" is
  // trivially identical to "top 10" (or even top 5), adding a row
  // that repeats the same number rather than new information.
  if (dna.unique_title_count > 10) breadthBody += dnaBarRow(t('dna_top20_titles'), dna.top20_airtime_pct);
  breadthBody += '<div style="display:flex; justify-content:space-between; margin-top:10px; font-size:12.5px;"><span class="hint" style="margin:0;">' + esc(t('dna_unique_titles')) + '</span><strong>' + dna.unique_title_count + '</strong></div>';
  breadthBody += '<div style="display:flex; justify-content:space-between; font-size:12.5px;"><span class="hint" style="margin:0;">' + esc(t('dna_airings_per_title')) + '</span><strong>' + (dna.airings_per_asset != null ? dna.airings_per_asset : '—') + '</strong></div>';

  const histForRange = (dna.duration_histogram && dna.duration_histogram.length) ? dna.duration_histogram : null;
  const shortestLabel = histForRange ? histForRange[0].label : dna.duration_profile[0]?.label;
  const longestLabel = histForRange ? histForRange[histForRange.length - 1].label : dna.duration_profile[dna.duration_profile.length - 1]?.label;
  let scheduleBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_schedule_body_intro')) + '</p>';
  scheduleBody += '<div style="display:flex; flex-direction:column; gap:6px; font-size:12.5px;">';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_mean_duration')) + '</span><strong>' + (dna.mean_duration_minutes != null ? dna.mean_duration_minutes + ' min' : '—') + '</strong></div>';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_median_duration')) + '</span><strong>' + (dna.median_duration_minutes != null ? dna.median_duration_minutes + ' min' : '—') + '</strong></div>';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_shortest_to_longest')) + '</span><strong>' + esc((shortestLabel || '—') + ' \u2192 ' + (longestLabel || '—')) + '</strong></div>';
  // Schedule Architecture — blocs homogènes + taux d'alternance,
  // seulement si assez de programmes chronologiquement situés pour que
  // ça veuille dire quelque chose (voir MIN_PROGRAMS_FOR_SCHEDULE_ARCHITECTURE
  // côté serveur, buildScheduleArchitecture retourne null en dessous).
  if (dna.schedule_architecture) {
    const sa = dna.schedule_architecture;
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_homogeneous_blocks')) + '</span><strong>' + sa.block_count + '</strong></div>';
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_avg_block_length')) + '</span><strong>' + sa.avg_block_length_programs + ' ' + (sa.avg_block_length_programs > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) + '</strong></div>';
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_longest_block')) + '</span><strong>' + esc((sa.longest_block.category || t('dna_no_category')) + ' \u00b7 ' + sa.longest_block.program_count + ' ' + t('dna_programmes_plural')) + '</strong></div>';
    if (sa.alternation_pct != null) {
      scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_alternation_rate')) + '</span><strong>' + sa.alternation_pct + '%</strong></div>';
    }
  }
  scheduleBody += '</div>';

  html += '<div class="two-col">';
  html += dnaCard(t('dna_card_breadth_title'), t('dna_card_breadth_tooltip'), breadthBody);
  html += dnaCard(t('dna_card_schedule_title'), t('dna_card_schedule_tooltip'), scheduleBody);
  html += '</div>';

  // --- Daypart DNA — "what's actually airing in each slice", including
  // its own "Antenne" column (pct_of_total) for how much airtime each
  // slice gets — a separate "Profil horaire" card showing exactly that
  // same per-slice % as bars used to sit here too (removed: pure
  // duplication of that one column, nothing this table doesn't already
  // say). One row per daypart: durée médiane, titres uniques,
  // concentration, et catégorie dominante — le genre d'écart qui peut
  // distinguer une chaîne "sport l'après-midi, nature la nuit" d'une
  // programmation uniforme 24/7, invisible dans un simple % d'antenne. ---
  if (dna.daypart_dna && dna.daypart_dna.some((d) => d.program_count > 0)) {
    let daypartDnaBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_daypart_body_intro')) + '</p>';
    daypartDnaBody += '<div class="rule-table-wrap"><table class="rule-table"><thead><tr>' +
      '<th>' + esc(t('dna_daypart_col_slot')) + '</th><th>' + esc(t('dna_daypart_col_airtime')) + '</th><th>' + esc(t('dna_median_duration')) + '</th><th>' + esc(t('dna_unique_titles')) + '</th><th>' + esc(t('dna_daypart_col_concentration')) + '</th><th>' + esc(t('dna_daypart_col_dominant_category')) + '</th>' +
      '</tr></thead><tbody>';
    for (const d of dna.daypart_dna) {
      const hasData = d.program_count > 0;
      daypartDnaBody += '<tr>' +
        '<td>' + esc(d.label) + '</td>' +
        '<td>' + esc(d.pct_of_total + '%') + '</td>' +
        '<td>' + (hasData && d.median_duration_minutes != null ? esc(d.median_duration_minutes + ' min') : '\u2014') + '</td>' +
        '<td>' + (hasData ? esc(String(d.unique_title_count)) : '\u2014') + '</td>' +
        '<td>' + (hasData ? esc(d.top5_airtime_pct + '%') : '\u2014') + '</td>' +
        '<td>' + (d.top_category ? esc(d.top_category.name + ' (' + d.top_category.pct + '%)') : '\u2014') + '</td>' +
        '</tr>';
    }
    daypartDnaBody += '</tbody></table></div>';
    html += dnaCard(t('dna_card_daypart_title'), t('dna_card_daypart_tooltip'), daypartDnaBody);
  }

  // --- Category mix + Rating mix, side by side ---
  if (dna.top_categories.length || dna.rating_mix.length) {
    let categoryBody = dna.top_categories.length
      ? dna.top_categories.map((c) => dnaBarRow(c.name, c.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_usable_category')) + '</div>';
    let ratingBody = dna.rating_mix.length
      ? dna.rating_mix.map((r) => dnaBarRow(r.value, r.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_rating_variance')) + '</div>';
    if (dna.rating_mix.length) {
      ratingBody += dna.rating_system
        ? '<div class="hint" style="margin-top:8px;">' + esc(t('dna_rating_scale_declared_prefix')) + '<strong>' + esc(dna.rating_system) + '</strong></div>'
        : '<div class="short-sample-note">' + esc(t('dna_rating_scale_not_declared')) + '</div>';
    }

    html += '<div class="two-col">';
    html += dnaCard(t('dna_card_category_title'), t('dna_card_category_tooltip'), categoryBody);
    html += dnaCard(t('dna_card_rating_title'), t('dna_card_rating_tooltip'), ratingBody);
    html += '</div>';
  }

  if (dna.franchise_groups && dna.franchise_groups.length) {
    let franchiseBody = '<p class="hint" style="margin-bottom:8px;">' + esc(t('dna_franchise_body_intro')) + '</p>';
    for (const f of dna.franchise_groups) franchiseBody += dnaBarRow(f.name, f.pct, f.distinct_episode_count + ' ' + (f.distinct_episode_count > 1 ? t('dna_distinct_episodes_plural') : t('dna_distinct_episodes_singular')));
    html += dnaCard(t('dna_card_franchise_title'), t('dna_card_franchise_tooltip'), franchiseBody);
  }

  if (dna.most_repeated.length) {
    let repeatedBody = '<div class="repeated-list">';
    for (let i = 0; i < dna.most_repeated.length; i++) repeatedBody += repeatedItemRow(dna.most_repeated[i], i, channelId);
    repeatedBody += '</div>';
    html += dnaCard(t('dna_card_most_repeated_title'), t('dna_card_most_repeated_tooltip'), repeatedBody);
  }

  if (dna.languages.length) {
    let langBody = dna.languages.map((l) => dnaBarRow(l.name, l.pct)).join('');
    html += dnaCard(t('dna_card_languages_title'), t('dna_card_languages_tooltip'), langBody);
  }

  if (dna.top_keywords.length) {
    let kwBody = '<div class="dna-keywords">';
    for (const k of dna.top_keywords) kwBody += '<span class="tag" title="' + k.count + ' ' + t('dna_occurrences') + '">' + esc(k.word) + '</span>';
    kwBody += '</div>';
    html += dnaCard(t('dna_card_keywords_title'), t('dna_card_keywords_tooltip'), kwBody);
  }

  // --- Programming Insights & Recommendations — closing synthesis,
  // deliberately last: everything above is descriptive ("voici les
  // chiffres"), this section alone is prescriptive ("voici ce que ça
  // implique"). Only rendered when at least one axis actually has
  // something to say — an empty "no insights" card would be noise. ---
  const insights = buildProgrammingInsights(dna);
  if (insights.length) {
    let insightsBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_insights_body_intro')) + '</p>';
    insightsBody += insights.map((ins) =>
      '<div class="insight-item"><div class="insight-title">' + esc(ins.title) + '</div><div class="insight-body">' + esc(ins.body) + '</div></div>'
    ).join('');
    html += dnaCard(t('dna_card_insights_title'), t('dna_card_insights_tooltip'), insightsBody, 'next-layer-card');
  }

  return html;
}

function dnaDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

function renderDna(dna, channelId, hasLiveCheck) {
  // hasLiveCheck: true from a fresh /doctor run (dna may still be null
  // if the feed had no programs — preserve the original "nothing to
  // show" behavior in that case). False when entering via the
  // memorized channel picker: no live parse happened at all, so
  // "Aujourd'hui" (the live-check mode) wouldn't mean anything —
  // default straight to "Une semaine".
  if (!dna && !hasLiveCheck && !channelId) return '';
  if (!dna && hasLiveCheck) return '';

  let html = '<div class="card">';
  html += '<div class="widget-header"><h3 style="margin-bottom:0;">' + esc(t('dna_title')) + '</h3>' + infoIcon(t('dna_title_tooltip')) + '</div>';
  html += '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_subtitle')) + '</p>';

  if (channelId) {
    html += '<div class="dna-scope-row">';
    html += '<label>' + esc(t('dna_period_label')) + ' <select id="dnaScopeSelect">';
    if (hasLiveCheck) html += '<option value="current">' + esc(t('today')) + '</option>';
    html += '<option value="week"' + (hasLiveCheck ? '' : ' selected') + '>' + esc(t('dna_scope_week')) + '</option>';
    html += '<option value="90d">' + esc(t('dna_scope_90d')) + '</option>';
    html += '</select></label>';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaPrevWeekBtn" title="' + esc(t('hm_prev_week_title')) + '">\u2190 ' + esc(t('week')) + '</button>';
    html += '<input type="date" id="dnaWeekStart" class="' + (hasLiveCheck ? 'hidden' : '') + '" value="' + dnaDefaultWeekStart() + '">';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaNextWeekBtn" title="' + esc(t('hm_next_week_title')) + '">' + esc(t('week')) + ' \u2192</button>';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaTodayBtn" title="' + esc(t('hm_back_to_week_title')) + '">' + esc(t('today')) + '</button>';
    html += '</div>';
  }

  // Tags IAB (mapping auto + règles mots-clés) — déplacés ici depuis
  // l'onglet Programmes sur demande explicite de Cédric (2026-08-25) :
  // "l'interface est tres confuse. lancer le mapping et reglage mot
  // cles devraient etre sur la meme ligne. les deux fonctions
  // devraient etre au niveau de l'analyse pas des programmes." Les
  // deux actions sur une seule ligne flex (voir .iab-mapping-row,
  // styles.js) ; le panneau de règles reste un panneau dépliable
  // séparé juste en dessous, pas sur cette même ligne (il porte son
  // propre formulaire, pas juste un bouton). Généré directement ici
  // (pas de toggle hidden/visible après coup comme avant) — renderDna
  // est déjà régénérée avec le bon channelId à chaque appel, donc
  // channelId && IS_ADMIN suffit comme condition, sans classe hidden
  // séparée à gérer.
  if (channelId && IS_ADMIN) {
    html += '<div class="iab-mapping-row">';
    html += '<button type="button" class="btn btn-ghost" id="iabAutoMapBtn">' + esc(t('dna_iab_auto_map_btn')) + '</button>';
    html += '<button type="button" class="btn btn-ghost" id="iabKeywordRulesToggleBtn">' + esc(t('dna_iab_keyword_rules_btn')) + '</button>';
    // Cédric, 2026-08-25 : "ca me dit 76 titres taggué, 45 sans
    // tags, mais aune possibilité de faire moi meme le complement de
    // tagging. je t'ai deja demandé de remplir cette zone." Bouton
    // toujours présent dans le markup (comme les deux autres) —
    // libellé et compte réels remplis par refreshIabMappingSummary
    // une fois le fetch résolu, pas de condition d'affichage
    // séparée à gérer ici.
    html += '<button type="button" class="btn btn-ghost hidden" id="iabUntaggedToggleBtn">' + esc(t('iab_complete_manually')) + '</button>';
    html += '<span class="hint" id="iabAutoMapStatus"></span>';
    html += '</div>';
    // Récapitulatif persistant — Cédric, 2026-08-25 : "une analyse
    // IAB est sauvegardé non? pourquoi ne rien affichier sur els
    // resultats actuels?" iabAutoMapStatus (au-dessus) reste vide
    // tant qu'on n'a pas cliqué sur le bouton dans CETTE session ;
    // celui-ci se charge dès l'ouverture de l'onglet, reflète l'état
    // réellement sauvegardé en base, indépendamment de tout clic.
    html += '<div class="hint" id="iabMappingSummary" style="margin-top:6px;"></div>';
    // Panneau de complétion manuelle — accordéon d'un item par titre
    // non tagué, réutilisant exactement le même motif visuel/JS que
    // "Programmes les plus rediffusés" (repeated-item/repeated-details/
    // repeated-chevron, window.toggleRepeatedItem) plutôt qu'un
    // nouveau composant. Chaque item ouvre son propre sélecteur de
    // tags + bouton Enregistrer — réutilise /admin/content-iab-tags/set,
    // déjà utilisée par le panneau par-titre de l'onglet Programmes.
    html += '<div class="iab-untagged-panel hidden" id="iabUntaggedPanel">';
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('dna_iab_untagged_hint')) + '</div>';
    // Cédric, 2026-08-25 (memocar, un EPG sans aucune donnée de
    // catégorie exploitable) : "il faudrait une option pour mapper
    // tous sur une categorie à choisir." Une seule catégorie
    // appliquée à TOUS les titres restants en un clic — réutilise
    // /admin/content-iab-tags/set-bulk, une vraie transaction D1
    // atomique, pas une boucle de 99 requêtes séparées côté client.
    html += '<div class="iab-untagged-bulk-row">';
    html += '<select id="iabUntaggedBulkCategorySelect"></select>';
    html += '<button type="button" class="btn btn-ghost" id="iabUntaggedBulkApplyBtn">' + esc(t('dna_iab_bulk_apply_btn')) + '</button>';
    html += '<span class="hint" id="iabUntaggedBulkStatus"></span>';
    html += '</div>';
    html += '<div class="repeated-list" id="iabUntaggedList"></div>';
    html += '</div>';
    html += '<div class="iab-keyword-rules-panel hidden" id="iabKeywordRulesPanel">';
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('dna_iab_keyword_rules_hint')) + '</div>';
    html += '<div id="iabKeywordRulesList"></div>';
    html += '<div class="iab-keyword-rules-add">';
    html += '<input type="text" id="iabKeywordRuleInput" placeholder="' + esc(t('dna_iab_keyword_placeholder')) + '">';
    html += '<select id="iabKeywordRuleCategorySelect"></select>';
    html += '<button type="button" class="btn btn-ghost" id="iabKeywordRuleAddBtn">' + esc(t('add')) + '</button>';
    html += '</div>';
    html += '<span class="hint" id="iabKeywordRuleStatus"></span>';
    html += '</div>';
  }

  html += '</div>';
  html += '<div id="dnaBody">' + (dna ? renderDnaBody(dna, channelId) : '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>') + '</div>';
  return html;
}

async function dnaRefresh(channelId, initialDna) {
  const select = document.getElementById('dnaScopeSelect');
  const body = document.getElementById('dnaBody');
  if (!select || !body) return;

  const scope = select.value;
  if (scope === 'current') {
    // "Aujourd'hui" (value="current", renamed from "Ce relevé" on
    // Cédric's request — clearer wording) is an ad-hoc live-check
    // snapshot, not a repeatable weekly bucket — there's no meaningful
    // "previous current-check" to trend against, so this mode never
    // gets sparklines (matches the Content tab's own "current"
    // exclusion for the same reason).
    body.innerHTML = renderDnaBody(initialDna, channelId);
    return;
  }

  let url = '/channel-dna?channel_id=' + encodeURIComponent(channelId) + '&range=' + scope;
  let weekStart = null;
  if (scope === 'week') {
    weekStart = document.getElementById('dnaWeekStart').value;
    if (!weekStart) return;
    url += '&week_start=' + encodeURIComponent(weekStart);
  }

  body.innerHTML = '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>';
  try {
    // Trend fetched in parallel with the main DNA request, never
    // chained after it — sparklines are decorative, so a slow or
    // failed trend fetch shouldn't add latency to (or block) the
    // primary view. week-only: range=90d has the same limitation the
    // Content tab's own trend already has (no earlier data exists
    // within this app's own 90-day retention window to compare a
    // "previous 90d" against).
    const trendUrl = scope === 'week' ? '/channel-dna-trend?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart) : null;
    const [res, trendRes] = await Promise.all([
      fetch(url, { headers: authHeaders() }),
      trendUrl ? fetch(trendUrl, { headers: authHeaders() }).catch(() => null) : Promise.resolve(null),
    ]);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      body.innerHTML = '<div class="card"><div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div></div>';
      return;
    }
    const data = await res.json();
    let trend = null;
    if (trendRes && trendRes.ok) {
      try {
        const trendData = await trendRes.json();
        trend = trendData.trend;
      } catch {
        // sparklines are decorative — a malformed trend response just means no sparkline, not a broken page
      }
    }
    let bodyHtml = renderDnaBody(data.dna, channelId, trend);
    if (data.truncated) {
      bodyHtml = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_truncated_notice')) + '</p>' + bodyHtml;
    }
    body.innerHTML = bodyHtml;
  } catch {
    body.innerHTML = '<div class="card"><div class="empty">' + esc(t('week_view_network_error')) + '</div></div>';
  }
}

// ---------------------------------------------------------------------
// Tags IAB (mapping auto + règles mots-clés) — déplacés ici depuis
// content-view.js (onglet Programmes) sur demande explicite de Cédric
// (2026-08-25) : "l'interface est tres confuse. lancer le mapping et
// reglage mot cles devraient etre sur la meme ligne. les deux
// fonctions devraient etre au niveau de l'analyse pas des
// programmes." Markup généré par renderDna elle-même (voir plus
// haut, condition channelId && IS_ADMIN) ; le câblage vit ici,
// appelé depuis initDna. loadContentIabTagsCache/loadContentIntelligence
// (content-view.js) sont de vraies function declarations, donc
// hoisted et accessibles ici quel que soit l'ordre de concaténation
// du bundle final — même motif déjà utilisé par repeatedItemRow plus
// haut dans ce fichier, qui appelle goToContentIntelligence
// (content-view.js aussi) de la même façon.
// ---------------------------------------------------------------------
let keywordRulesCache = null; // { rules: [...], knownCategories: [...] } | null — global, pas par chaîne (la table n'a pas de channel_id)

// Cédric, 2026-08-25 (memocar) : "le bouton qui doit affcicher les
// tags de l'iAB ets vide". Deux vrais problèmes, jamais le même :
// (1) fetch() n'avait aucun timeout — si la réponse ne revient
// jamais du tout (pas d'erreur explicite, juste rien), l'await ne se
// termine jamais, et le panneau reste bloqué sur "Chargement…" pour
// toujours, sans qu'aucune erreur ne soit jamais levée à gérer. Un
// AbortController avec une vraie limite de temps garantit que cet
// await se termine toujours, dans un sens ou dans l'autre.
// (2) Un échec (timeout ou réponse non-ok) laissait keywordRulesCache
// à null, mais renderKeywordRulesList/renderKeywordRuleCategorySelect
// faisaient un early return silencieux sur ce cas — aucun message
// d'erreur visible nulle part, juste rien qui se passe. Corrigé plus
// bas, dans ces deux fonctions et dans le handler de clic.
const KEYWORD_RULES_FETCH_TIMEOUT_MS = 8000;

async function loadKeywordRulesCache() {
  if (!IS_ADMIN) {
    keywordRulesCache = null;
    return;
  }
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), KEYWORD_RULES_FETCH_TIMEOUT_MS);
    const res = await fetch('/admin/iab-keyword-rules', { headers: authHeaders(), signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) {
      keywordRulesCache = null;
      return;
    }
    const data = await res.json();
    keywordRulesCache = { rules: data.rules || [], knownCategories: data.known_iab_categories || [] };
  } catch {
    keywordRulesCache = null;
  }
}

function renderKeywordRulesList() {
  const list = document.getElementById('iabKeywordRulesList');
  if (!list) return;
  if (!keywordRulesCache) {
    list.innerHTML = '<div class="empty">' + esc(t('iab_rules_loading_error')) + '</div>';
    return;
  }
  if (!keywordRulesCache.rules.length) {
    list.innerHTML = '<div class="empty" style="margin-bottom:8px;">' + esc(t('iab_no_rules_yet')) + '</div>';
    return;
  }
  list.innerHTML = keywordRulesCache.rules.map((r) =>
    '<div class="iab-keyword-rule-item">' +
      '<span class="tag iab-tag">' + esc(r.keyword) + ' \u2192 ' + esc(r.iab_label) + '</span>' +
      '<button type="button" class="btn btn-ghost iab-keyword-rule-delete" data-rule-id="' + esc(String(r.id)) + '">' + esc(t('users_delete')) + '</button>' +
    '</div>'
  ).join('');
}

function renderKeywordRuleCategorySelect() {
  const select = document.getElementById('iabKeywordRuleCategorySelect');
  if (!select) return;
  if (!keywordRulesCache) {
    select.innerHTML = '<option value="" disabled selected>' + esc(t('iab_error_retry')) + '</option>';
    return;
  }
  select.innerHTML = keywordRulesCache.knownCategories.map((c) =>
    '<option value="' + esc(c.code) + '">' + esc(c.label) + '</option>'
  ).join('');
}

function initKeywordRulesPanel() {
  const toggleBtn = document.getElementById('iabKeywordRulesToggleBtn');
  const panel = document.getElementById('iabKeywordRulesPanel');
  const list = document.getElementById('iabKeywordRulesList');
  const addBtn = document.getElementById('iabKeywordRuleAddBtn');
  const input = document.getElementById('iabKeywordRuleInput');
  const status = document.getElementById('iabKeywordRuleStatus');
  if (!toggleBtn || !panel) return;

  if (toggleBtn.dataset.wired !== 'true') {
    toggleBtn.dataset.wired = 'true';
    toggleBtn.addEventListener('click', async () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      if (opening && !keywordRulesCache) {
        status.textContent = t('hm_loading');
        status.className = 'hint';
        await loadKeywordRulesCache();
        if (!keywordRulesCache) {
          status.textContent = t('iab_rules_loading_error');
          status.className = 'hint err';
        } else {
          status.textContent = '';
        }
        renderKeywordRulesList();
        renderKeywordRuleCategorySelect();
      }
    });
  }

  if (addBtn && addBtn.dataset.wired !== 'true') {
    addBtn.dataset.wired = 'true';
    addBtn.addEventListener('click', async () => {
      const keyword = (input.value || '').trim();
      const select = document.getElementById('iabKeywordRuleCategorySelect');
      const iabCode = select ? select.value : '';
      if (!keyword || !iabCode) {
        status.textContent = t('iab_keyword_and_category_required');
        status.className = 'hint err';
        return;
      }
      addBtn.disabled = true;
      status.textContent = t('iab_adding');
      status.className = 'hint';
      try {
        const res = await fetch('/admin/iab-keyword-rules', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ keyword, iab_code: iabCode }),
        });
        const data = await res.json();
        if (!res.ok) {
          status.textContent = data.error || t('users_generic_error');
          status.className = 'hint err';
        } else {
          status.textContent = t('iab_rule_added');
          status.className = 'hint';
          input.value = '';
          await loadKeywordRulesCache();
          renderKeywordRulesList();
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
      } finally {
        addBtn.disabled = false;
      }
    });
  }

  if (list && list.dataset.wired !== 'true') {
    list.dataset.wired = 'true';
    list.addEventListener('click', async (e) => {
      const btn = e.target.closest('.iab-keyword-rule-delete');
      if (!btn) return;
      const ruleId = btn.dataset.ruleId;
      btn.disabled = true;
      status.textContent = t('iab_deleting');
      status.className = 'hint';
      try {
        const res = await fetch('/admin/iab-keyword-rules/' + encodeURIComponent(ruleId), {
          method: 'DELETE',
          headers: authHeaders(),
        });
        const data = await res.json();
        if (!res.ok) {
          status.textContent = data.error || t('iab_delete_error');
          status.className = 'hint err';
          btn.disabled = false;
        } else {
          status.textContent = t('iab_rule_deleted');
          status.className = 'hint';
          await loadKeywordRulesCache();
          renderKeywordRulesList();
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
        btn.disabled = false;
      }
    });
  }
}

// Câble le bouton "Lancer le mapping IAB automatique" — channelId
// passé directement (contrairement à l'ancienne version dans
// content-view.js, qui le lisait depuis select.dataset.channelId, le
// sélecteur de titre de l'onglet Programmes — ici channelId est déjà
// le paramètre de initDna lui-même).
// Récapitulatif persistant des tags IAB déjà sauvegardés — Cédric,
// 2026-08-25 : "une analyse IAB est sauvegardé non? pourquoi ne rien
// affichier sur els resultats actuels?" et "il faut ici lister au
// moins les catégories non mappées pour faciliter le travail. là il
// faut devner, pointless!" Un vrai fetch, pas de cache partagé (rien
// d'autre ne consomme cette réponse) — appelé au chargement de
// l'onglet (initDna) et re-rafraîchi après un auto-map réussi, donc
// toujours le reflet réel de l'état sauvegardé en base, jamais
// seulement un message éphémère de session.
// Cache partagé de la dernière réponse de /admin/content-iab-tags —
// alimenté par refreshIabMappingSummary, consommé par
// renderIabUntaggedList (le panneau de complétion manuelle
// ci-dessous). Un seul fetch sert les deux usages, pas de requête
// séparée pour la liste des titres non tagués.
let iabMappingData = null;

async function refreshIabMappingSummary(channelId) {
  const el = document.getElementById('iabMappingSummary');
  const untaggedToggleBtn = document.getElementById('iabUntaggedToggleBtn');
  if (!el || !channelId) return;
  try {
    const res = typeof fetchIabTagsShared === 'function'
      ? await fetchIabTagsShared(channelId)
      : await fetch('/admin/content-iab-tags?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (!res.ok) {
      el.textContent = '';
      return;
    }
    const data = await res.json();
    iabMappingData = data;
    const taggedCount = (data.tagged || []).length;
    const manualCount = (data.tagged || []).filter((tag) => tag.source === 'manual').length;
    const untaggedCount = (data.untagged_titles || []).length;

    let html = taggedCount + ' ' + (taggedCount > 1 ? t('iab_titles_tagged_plural') : t('iab_titles_tagged_singular')) +
      (manualCount ? t('iab_manual_adjust_prefix') + manualCount + (manualCount > 1 ? t('iab_manual_adjust_plural') : t('iab_manual_adjust_singular')) + ')' : '') +
      ' \u00b7 ' + untaggedCount + ' ' + t('iab_untagged_suffix');

    const unmapped = data.unmapped_categories || [];
    if (unmapped.length) {
      html += ' ' + t('iab_unmapped_categories_prefix') +
        unmapped.map((u) => esc(u.category) + ' (' + u.title_count + ')').join(', ') + '.';
    }
    if (data.untagged_no_category_count) {
      html += ' ' + data.untagged_no_category_count + ' ' + (data.untagged_no_category_count > 1 ? t('iab_no_category_plural') : t('iab_no_category_singular')) +
        ' ' + t('iab_no_category_suffix');
    }
    el.innerHTML = html;

    // Cédric, 2026-08-25 : "ca me dit 76 titres taggué, 45 sans
    // tags, mais aune possibilité de faire moi meme le complement de
    // tagging." Le bouton n'existe (visible) que s'il y a réellement
    // quelque chose à compléter — pas de bouton pointant vers une
    // liste vide.
    if (untaggedToggleBtn) {
      if (untaggedCount > 0) {
        untaggedToggleBtn.textContent = t('iab_complete_manually') + ' (' + untaggedCount + ')';
        untaggedToggleBtn.classList.remove('hidden');
      } else {
        untaggedToggleBtn.classList.add('hidden');
      }
    }
    // La liste elle-même n'est reconstruite que si le panneau est
    // déjà ouvert (ex: après un enregistrement qui vient de
    // rafraîchir le récapitulatif) — sinon renderIabUntaggedList()
    // s'en charge à l'ouverture, pas la peine de la construire à
    // chaque refresh silencieux du récapitulatif.
    const panel = document.getElementById('iabUntaggedPanel');
    if (panel && !panel.classList.contains('hidden')) {
      renderIabUntaggedList();
    }
  } catch {
    el.textContent = '';
  }
}

// Construit l'accordéon des titres non tagués depuis le cache
// iabMappingData déjà chargé par refreshIabMappingSummary — jamais
// un fetch séparé. Réutilise exactement le même motif visuel/JS que
// "Programmes les plus rediffusés" (repeated-item/repeated-details/
// repeated-chevron, window.toggleRepeatedItem déjà défini plus haut
// dans ce même fichier généré).
function renderIabUntaggedList() {
  const list = document.getElementById('iabUntaggedList');
  const bulkSelect = document.getElementById('iabUntaggedBulkCategorySelect');
  if (!list || !iabMappingData) return;
  const untagged = iabMappingData.untagged_titles || [];
  const knownCategories = iabMappingData.known_iab_categories || [];
  // Cédric, 2026-08-25 (memocar) : "il faudrait une option pour
  // mapper tous sur une categorie à choisir." Rempli à chaque rendu
  // de la liste (pas seulement à l'ouverture), pour rester
  // synchronisé avec le vrai état — même source de vérité
  // (iabMappingData) que l'accordéon juste en dessous.
  if (bulkSelect) {
    bulkSelect.innerHTML = knownCategories.map((c) =>
      '<option value="' + esc(c.code) + '">' + esc(c.label) + '</option>'
    ).join('');
  }
  if (!untagged.length) {
    list.innerHTML = '<div class="empty">' + esc(t('iab_all_titles_tagged')) + '</div>';
    return;
  }
  list.innerHTML = untagged.map((title) => {
    const catHint = (title.categories && title.categories.length) ? title.categories.join(', ') : t('iab_no_editorial_category');
    let html = '<div class="repeated-item">';
    html += '<button type="button" class="repeated-row" onclick="toggleRepeatedItem(this)">';
    html += '<span class="repeated-title">' + esc(title.title) + '</span>';
    html += '<span class="hint" style="margin-left:auto; margin-right:8px;">' + esc(catHint) + '</span>';
    html += '<span class="repeated-chevron">\u2304</span>';
    html += '</button>';
    html += '<div class="tl-details repeated-details hidden">';
    html += '<div class="iab-tags-picker">';
    html += knownCategories.map((c) => '<label class="iab-tag-checkbox"><input type="checkbox" value="' + esc(c.code) + '"> ' + esc(c.label) + '</label>').join('');
    html += '</div>';
    html += '<button type="button" class="btn btn-ghost iab-untagged-save-btn" data-title="' + esc(title.title) + '">' + esc(t('save')) + '</button>';
    html += '<span class="hint iab-untagged-save-status" style="margin-left:10px;"></span>';
    html += '</div>';
    html += '</div>';
    return html;
  }).join('');
}

function initIabUntaggedPanel(channelId) {
  const toggleBtn = document.getElementById('iabUntaggedToggleBtn');
  const panel = document.getElementById('iabUntaggedPanel');
  const list = document.getElementById('iabUntaggedList');
  const bulkApplyBtn = document.getElementById('iabUntaggedBulkApplyBtn');
  const bulkSelect = document.getElementById('iabUntaggedBulkCategorySelect');
  const bulkStatus = document.getElementById('iabUntaggedBulkStatus');
  if (!toggleBtn || !panel || !list) return;

  if (toggleBtn.dataset.wired !== 'true') {
    toggleBtn.dataset.wired = 'true';
    toggleBtn.addEventListener('click', () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      if (opening) renderIabUntaggedList();
    });
  }

  // Cédric, 2026-08-25 (memocar, un EPG sans aucune donnée de
  // catégorie exploitable — refaire ça un par un pour 99 titres est
  // trop fastidieux) : "il faudrait une option pour mapper tous sur
  // une categorie à choisir." Une vraie confirmation avant l'action
  // (showConfirmModal, même motif déjà établi ailleurs pour les
  // actions destructives/irréversibles) — annonce le nombre réel de
  // titres concernés, pas un chiffre vague. Réutilise
  // /admin/content-iab-tags/set-bulk (1.8.33) — une vraie transaction
  // D1 atomique, jamais une boucle de requêtes séparées côté client.
  if (bulkApplyBtn && bulkApplyBtn.dataset.wired !== 'true') {
    bulkApplyBtn.dataset.wired = 'true';
    bulkApplyBtn.addEventListener('click', async () => {
      const code = bulkSelect ? bulkSelect.value : '';
      const knownCategories = (iabMappingData && iabMappingData.known_iab_categories) || [];
      const category = knownCategories.find((c) => c.code === code);
      const untaggedTitles = ((iabMappingData && iabMappingData.untagged_titles) || []).map((title) => title.title);
      if (!code || !category) {
        bulkStatus.textContent = t('iab_choose_category');
        bulkStatus.className = 'hint err';
        return;
      }
      if (!untaggedTitles.length) {
        bulkStatus.textContent = t('iab_no_untagged_title_to_map');
        bulkStatus.className = 'hint';
        return;
      }
      const confirmed = await showConfirmModal(
        t('iab_map_remaining_titles'),
        t('iab_apply_confirm_prefix') + category.label + t('iab_apply_confirm_mid') + untaggedTitles.length + ' ' + (untaggedTitles.length > 1 ? t('dna_titles_plural') : t('dna_titles_singular')) + t('iab_apply_confirm_suffix'),
        t('iab_map_button_prefix') + untaggedTitles.length + ' ' + (untaggedTitles.length > 1 ? t('dna_titles_plural') : t('dna_titles_singular'))
      );
      if (!confirmed) return;

      bulkApplyBtn.disabled = true;
      bulkStatus.textContent = t('iab_mapping_in_progress');
      bulkStatus.className = 'hint';
      try {
        const res = await fetch('/admin/content-iab-tags/set-bulk', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ channel_id: channelId, titles: untaggedTitles, tags: [{ code }] }),
        });
        const data = await res.json();
        if (!res.ok) {
          bulkStatus.textContent = data.error || t('users_generic_error');
          bulkStatus.className = 'hint err';
          bulkApplyBtn.disabled = false;
          return;
        }
        bulkStatus.textContent = data.tagged_count + ' ' + (data.tagged_count > 1 ? t('iab_titles_mapped_plural') : t('iab_titles_mapped_singular')) + t('iab_mapped_to_prefix') + category.label + t('iab_mapped_to_suffix');
        bulkStatus.className = 'hint';
        // Rafraîchit le récapitulatif global — qui recharge aussi
        // iabMappingData, donc renderIabUntaggedList() (déjà appelée
        // dedans quand le panneau est ouvert) reconstruit la liste
        // avec la vraie liste vide, plutôt que de la vider ici à la
        // main en pariant qu'elle correspond exactement à ce qui a
        // été envoyé.
        await refreshIabMappingSummary(channelId);
        loadContentIabTagsCache(channelId);
      } catch {
        bulkStatus.textContent = t('adload_generic_network_error');
        bulkStatus.className = 'hint err';
      } finally {
        bulkApplyBtn.disabled = false;
      }
    });
  }

  if (list.dataset.wired === 'true') return;
  list.dataset.wired = 'true';
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('.iab-untagged-save-btn');
    if (!btn) return;
    const title = btn.dataset.title;
    const details = btn.closest('.repeated-details');
    const codes = Array.from(details.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => ({ code: cb.value }));
    const status = details.querySelector('.iab-untagged-save-status');
    if (!codes.length) {
      status.textContent = t('iab_choose_at_least_one_tag');
      status.className = 'hint err';
      return;
    }
    btn.disabled = true;
    status.textContent = t('iab_saving');
    status.className = 'hint';
    try {
      const res = await fetch('/admin/content-iab-tags/set', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId, title, tags: codes }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || t('users_generic_error');
        status.className = 'hint err';
        btn.disabled = false;
        return;
      }
      // Retire directement l'item de la liste plutôt que de tout
      // reconstruire — plus réactif, et évite de reconstruire 44
      // autres items pour un seul qui vient de changer d'état.
      const item = btn.closest('.repeated-item');
      if (item) item.remove();
      // Rafraîchit aussi le récapitulatif global (compte "sans tag"
      // + libellé du bouton), et le cache des tags par-titre (onglet
      // Programmes) — best-effort, même logique que l'auto-map.
      refreshIabMappingSummary(channelId);
      loadContentIabTagsCache(channelId);
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
      btn.disabled = false;
    }
  });
}

function initIabAutoMapButton(channelId) {
  const btn = document.getElementById('iabAutoMapBtn');
  if (!btn || btn.dataset.wired === 'true') return;
  btn.dataset.wired = 'true';
  btn.addEventListener('click', async () => {
    const status = document.getElementById('iabAutoMapStatus');
    if (!channelId) return;
    btn.disabled = true;
    status.textContent = t('iab_mapping_in_progress');
    status.className = 'hint';
    try {
      const res = await fetch('/admin/content-iab-tags/auto-map', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || t('users_generic_error');
        status.className = 'hint err';
      } else {
        const byKeyword = data.mapped_by_keyword || 0;
        status.textContent = data.mapped + ' ' + (data.mapped > 1 ? t('iab_titles_mapped_plural') : t('iab_titles_mapped_singular')) +
          (byKeyword ? t('iab_via_keyword_rule_prefix') + byKeyword + t('iab_via_keyword_rule_suffix') : '') +
          ' \u00b7 ' + data.skipped_manual + ' ' + t('iab_already_manually_adjusted') + ' \u00b7 ' + data.skipped_no_match + ' ' + t('iab_no_category_or_keyword');
        status.className = 'hint';
        // Rafraîchit le cache des tags IAB par titre (onglet
        // Programmes) — best-effort, jamais bloquant : l'utilisateur
        // n'est peut-être même pas sur cet onglet en ce moment.
        loadContentIabTagsCache(channelId);
        // Rafraîchit aussi le récapitulatif persistant juste
        // au-dessus, pour qu'il reflète immédiatement le nouvel état
        // sauvegardé, pas seulement au prochain chargement d'onglet.
        refreshIabMappingSummary(channelId);
      }
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
    } finally {
      btn.disabled = false;
    }
  });
}

function initDna(channelId, initialDna, hasLiveCheck) {
  initIabAutoMapButton(channelId);
  initKeywordRulesPanel();
  initIabUntaggedPanel(channelId);
  refreshIabMappingSummary(channelId);

  const select = document.getElementById('dnaScopeSelect');
  if (!select) return; // no channelId — selector wasn't rendered, "current" is all there is

  const dateInput = document.getElementById('dnaWeekStart');
  const todayBtn = document.getElementById('dnaTodayBtn');
  const prevWeekBtn = document.getElementById('dnaPrevWeekBtn');
  const nextWeekBtn = document.getElementById('dnaNextWeekBtn');

  // Shifts the week picker by whole weeks (7-day steps) — always
  // relative to whatever is CURRENTLY in the input, so repeated clicks
  // walk continuously backward/forward rather than always jumping
  // relative to today. Re-uses the exact same Monday-snap the date
  // input's own change handler already applies, so the displayed
  // value stays truthful about the week the server will actually
  // return no matter how it got there (typed, "Aujourd'hui", or these
  // buttons). Cédric's explicit request — the raw date input alone
  // technically already supported picking a future date (typing one
  // in directly works), but wasn't discoverable as a way to navigate
  // forward/backward through the channel's own known EPG history.
  function shiftWeek(deltaWeeks) {
    if (!dateInput.value) return;
    const current = new Date(dateInput.value + 'T00:00:00Z');
    const shifted = new Date(current.getTime() + deltaWeeks * 7 * 24 * 60 * 60 * 1000);
    dateInput.value = snapToMondayIso(shifted);
    dnaRefresh(channelId, initialDna);
  }

  select.addEventListener('change', () => {
    const isWeek = select.value === 'week';
    dateInput.classList.toggle('hidden', !isWeek);
    todayBtn.classList.toggle('hidden', !isWeek);
    if (prevWeekBtn) prevWeekBtn.classList.toggle('hidden', !isWeek);
    if (nextWeekBtn) nextWeekBtn.classList.toggle('hidden', !isWeek);
    dnaRefresh(channelId, initialDna);
  });
  dateInput.addEventListener('change', () => {
    // Re-snap whatever was manually picked to that week's Monday —
    // keeps the input's own displayed value truthful about the week
    // the server will actually return, rather than showing e.g. a
    // Wednesday while the grid silently renders the containing
    // Mon-Sun week.
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    dnaRefresh(channelId, initialDna);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = dnaDefaultWeekStart();
    dnaRefresh(channelId, initialDna);
  });
  if (prevWeekBtn) prevWeekBtn.addEventListener('click', () => shiftWeek(-1));
  if (nextWeekBtn) nextWeekBtn.addEventListener('click', () => shiftWeek(1));

  // Channel-only entry (no live check): dnaBody starts as "Chargement…"
  // and needs an actual fetch to populate it — the live-check path
  // already has real content from renderDnaBody(dna) in the initial
  // HTML, no redundant fetch needed there.
  if (!hasLiveCheck) dnaRefresh(channelId, initialDna);
}
`;
