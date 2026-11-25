// content-view.js — Content Intelligence, Phase 1 (Exposure +
// Rotation). Lives in its own dedicated tab (markup/tab-content.js),
// positioned before Ads — selector-first: pick a title from the
// dropdown, see its analysis below. Two entry points into that
// selector, as discussed: (1) picking directly from the dropdown once
// on the tab, (2) clicking a title in the DNA "Programmes les plus
// rediffusés" list, which switches to this tab AND pre-selects that
// exact title (window.goToContentIntelligence).
//
// Reuses tlFmtDay/tlFmtHM (client/timeline.js), fmtHours and
// snapToMondayIso (client/dna-view.js / client/utils.js) rather than
// re-implementing date/duration formatting — same cross-fragment
// "hoisted forward reference" pattern already used throughout this
// app (all fragments are concatenated into the same script, see
// frontend/index.js).
//
// Period selector (day/week/90d, since 1.7.2) — mirrors the DNA
// scope-row exactly (same dna-scope-row markup/CSS, same date-input-
// doubles-as-day-or-week-start behavior) so it looks and behaves like
// the one place in this app people already know, rather than a new
// pattern to learn. Drives every widget on this tab: currently just
// Exposure + Rotation (Phase 1), but buildContentUrl below is the
// single place that turns "whatever the selector currently says" into
// a request, so later widgets read from the same selector state
// rather than each growing their own range-handling.
//
// Title list is period-aware (since 1.7.4) — GET /channel-content-titles
// (routes/content.js), which shares its range resolution with
// /channel-content itself, so the two can never quietly disagree on
// what "day"/"week"/"90d" means. Before this, the selector was always
// populated from /channel-dna's 90-day most_repeated list regardless
// of the period actually selected — picking "day" still showed a
// 90-day list, often including titles that hadn't even aired on the
// chosen day at all (Cédric's report).

export const CONTENT_VIEW_JS = `
function fmtMinutesLabel(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = Math.round(totalMinutes % 60);
  return h > 0 ? h + 'h ' + String(m).padStart(2, '0') : m + ' min';
}

// A minimal inline SVG line — no library, same "SVG, no library"
// convention already established by dna-view.js's own donutChart.
// Highlights the LAST point (the current period's own value) with a
// small dot, since that's the number the KPI card's own big value
// already shows — the sparkline's job is just "how did we get here",
// not to duplicate that number a second time visually. Needs at least
// 2 points to mean anything as a trend; returns '' below that rather
// than a single dot pretending to be a line.
function renderSparkline(values) {
  if (!values || values.length < 2) return '';
  const w = 80;
  const h = 22;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const range = max - min || 1; // avoid a divide-by-zero when every value is identical (e.g. all zeros) — renders as a flat line instead, still informative
  const stepX = w / (values.length - 1);
  const points = values.map((v, i) => ({ x: i * stepX, y: h - ((v - min) / range) * h }));
  const pointsStr = points.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  const last = points[points.length - 1];
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" preserveAspectRatio="none">' +
    '<polyline points="' + pointsStr + '" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>' +
    '<circle cx="' + last.x.toFixed(1) + '" cy="' + last.y.toFixed(1) + '" r="2" fill="var(--accent)"/>' +
    '</svg>';
}

// Same idea as buildContentUrl, for /channel-content-trend instead —
// null for range=90d (the route itself rejects it: no earlier data
// exists within this app's own 90-day retention window to trend
// from, same limitation as the period-over-period comparison
// checkbox) or when the date input isn't ready yet.
function buildContentTrendUrl(channelId, title) {
  const rangeSelect = document.getElementById('contentRangeSelect');
  const dateInput = document.getElementById('contentDatePick');
  const range = rangeSelect ? rangeSelect.value : 'week';
  if (range !== 'day' && range !== 'week') return null;
  if (!dateInput || !dateInput.value) return null;
  const param = range === 'day' ? 'date' : 'week_start';
  return '/channel-content-trend?channel_id=' + encodeURIComponent(channelId) + '&title=' + encodeURIComponent(title) + '&range=' + range + '&' + param + '=' + encodeURIComponent(dateInput.value);
}

// Groups a flat one-entry-per-day calendar array (buildContentIntelligence's
// own "calendar" field) into Monday-starting week rows of exactly 7
// cells each, for the week-row heatmap layout from the original
// design doc ("Week 1: \u2591 \u2588 \u2588 \u2591 \u2588 \u2588 \u2588"). Leading/trailing cells
// that fall outside the requested period (e.g. the period starts on a
// Wednesday) stay null — a genuinely different state from a real day
// with 0 airings, rendered as a blank cell rather than a colored one.
function groupCalendarIntoWeeks(calendar) {
  if (!calendar || !calendar.length) return [];
  const weeks = [];
  let currentRow = null;
  for (const day of calendar) {
    const d = new Date(day.date + 'T00:00:00.000Z');
    const dow = d.getUTCDay(); // 0=Sun..6=Sat
    const mondayIndex = dow === 0 ? 6 : dow - 1; // 0=Mon..6=Sun
    if (!currentRow || mondayIndex === 0) {
      if (currentRow) weeks.push(currentRow);
      currentRow = new Array(7).fill(null);
    }
    currentRow[mondayIndex] = day;
  }
  if (currentRow) weeks.push(currentRow);
  return weeks;
}

const CONTENT_CALENDAR_DAY_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

// Color intensity relative to the MAX count observed within this
// specific calendar (not a fixed universal scale) — same reasoning as
// the hourly Ad Load heatmap's own adHmColorFor: a raw airing count
// has no natural ceiling to normalize against, the question this view
// answers is "constant or concentrated WITHIN this period", not a
// comparison to some universal benchmark. Reuses HM_RAMPS
// (client/heatmap.js) rather than a separate color scale — same
// cross-fragment reference already established for the hourly Ad Load
// heatmap (adload-view.js's own adHmColorFor).
function contentCalendarColorFor(count, maxCount) {
  if (!count) return 'var(--line)';
  if (!maxCount) return HM_RAMPS.density[0];
  const pct = Math.min(100, Math.round((count / maxCount) * 100));
  const idx = Math.min(HM_RAMPS.density.length - 1, Math.floor((pct / 101) * HM_RAMPS.density.length));
  return HM_RAMPS.density[idx];
}

// Merged with the former standalone "Chronologie" widget (removed —
// the two answered the same question: which days this content aired,
// and how many times. Chronologie's own extra value (exact airing
// times) is folded into this widget's tooltips instead of duplicating
// a near-identical day-by-day view twice in a row. "timeline" (still
// computed server-side, buildContentIntelligence's own "timeline"
// field) supplies those times; "calendar" supplies the zero-inclusive
// day list and grid grouping — the two are complementary inputs to
// ONE widget now, not two separate ones.
//
// A single-day period isn't meaningfully a "calendar" (nothing to
// group into weeks) — falls back to a plain one-line summary of that
// day's actual airing times instead of showing nothing at all (this
// used to be Chronologie's whole job for range=day).
function renderContentCalendarBlock(calendar, timeline) {
  if (!calendar || !calendar.length) return '';
  const timesByDate = new Map((timeline || []).map((day) => [day.date, day.starts]));

  const header = '<div class="widget-header" style="margin-top:14px; margin-bottom:6px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_calendar_title')) + '</h3>' +
    infoIcon(t('cv_calendar_tooltip')) +
    '</div>';

  if (calendar.length === 1) {
    const day = calendar[0];
    const times = timesByDate.get(day.date) || [];
    let html = header;
    if (day.count > 0) {
      const timesText = times.map((iso) => tlFmtHM(Date.parse(iso))).join(', ');
      html += '<div class="hint" style="margin:0;">' + esc(day.date) + ' : ' + day.count + ' ' + (day.count > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + (timesText ? ' \u2014 ' + esc(timesText) : '') + '</div>';
    } else {
      html += '<div class="hint" style="margin:0;">' + esc(t('cv_no_airing_that_day')) + '</div>';
    }
    return html;
  }

  const weeks = groupCalendarIntoWeeks(calendar);
  const maxCount = Math.max(0, ...calendar.map((d) => d.count));

  let html = header;
  html += '<div class="content-calendar">';
  html += '<div class="content-calendar-row content-calendar-header"><span class="content-calendar-week-label"></span>';
  for (const label of CONTENT_CALENDAR_DAY_LABELS) html += '<span class="content-calendar-day-label">' + label + '</span>';
  html += '</div>';
  weeks.forEach((week, i) => {
    html += '<div class="content-calendar-row"><span class="content-calendar-week-label">S' + (i + 1) + '</span>';
    for (const day of week) {
      if (!day) {
        html += '<span class="content-calendar-cell content-calendar-cell-empty"></span>';
      } else {
        const times = timesByDate.get(day.date) || [];
        const timesText = times.length ? ' \u2014 ' + times.map((iso) => tlFmtHM(Date.parse(iso))).join(', ') : '';
        const title = esc(day.date) + ' : ' + day.count + ' ' + (day.count > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + esc(timesText);
        html += '<span class="content-calendar-cell" style="background:' + contentCalendarColorFor(day.count, maxCount) + '" title="' + title + '"></span>';
      }
    }
    html += '</div>';
  });
  html += '</div>';
  return html;
}

// A simple "this content vs the channel" comparison table, one row
// per daypart — the design document's own framing ("disproportionately
// programmed in prime time") needs both numbers side by side to read
// at all; showing just this title's own % would say nothing about
// whether that's typical for the channel or not.
function renderContentDaypartsBlock(dayparts) {
  if (!dayparts || !dayparts.length) return '';
  let html = '<div class="widget-header" style="margin-top:14px; margin-bottom:6px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_dayparts_title')) + '</h3>' +
    infoIcon(t('cv_dayparts_tooltip')) +
    '</div>';
  html += '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th>' + esc(t('dna_daypart_col_slot')) + '</th><th>' + esc(t('cv_this_content')) + '</th><th>' + esc(t('cv_channel')) + '</th></tr></thead><tbody>';
  for (const d of dayparts) {
    html += '<tr><td>' + esc(d.label) + '</td><td>' + d.pct + '%</td><td>' + (d.channel_pct != null ? d.channel_pct + '%' : '\u2014') + '</td></tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

// Cédric's own "back-to-back vs standalone" framing from the original
// design doc — simple KPI row, no new visual vocabulary needed.
function renderContentSchedulingBlock(scheduling) {
  if (!scheduling) return '';
  let html = '<div class="widget-header" style="margin-top:14px; margin-bottom:8px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_scheduling_title')) + '</h3>' +
    infoIcon(t('cv_scheduling_tooltip')) +
    '</div>';
  html += '<div class="kpi-row">';
  html += kpiCard(t('cv_standalone_airings'), scheduling.standalone_pct + '%', '', t('cv_standalone_airings_tooltip'));
  html += kpiCard(t('cv_back_to_back'), scheduling.back_to_back_pct + '%', '', t('cv_back_to_back_tooltip'));
  if (scheduling.duration) {
    html += kpiCard(t('cv_typical_duration'), scheduling.duration.avg_minutes + ' min', '\u00b1 ' + scheduling.duration.stdev_minutes + ' min', t('cv_typical_duration_tooltip_prefix') + scheduling.duration.min_minutes + t('cv_typical_duration_tooltip_mid') + scheduling.duration.max_minutes + ').');
  }
  html += '</div>';
  return html;
}

// Cross-references this title's own airing HOURS against the hourly
// Ad Load table (routes/content.js fetches it unconditionally; stays
// null for any non-OKAST channel or one with nothing imported yet —
// see buildContentAdEnvironment, lib/content-intelligence.js). A
// different question from per-program ad exposure (which avail
// interrupted THIS airing — not answerable without break-level data):
// "how heavy is the ad load, on average, during the hours when this
// content typically airs, vs the channel's own average".
//
// Prefers the PRECISE break-level measurement (adExposure —
// buildContentAdExposure, real break_start-vs-program-window join)
// when it exists, falling back to the hourly estimate (adEnvironment)
// otherwise — the two are never both shown at once, to avoid two
// numbers answering slightly different versions of the same question
// side by side. In practice only the hourly estimate exists until a
// real OKAST break-level export exists (see
// migrations/0006_ad_load_breaks.sql); adExposure is built and tested
// against a self-generated synthetic fixture in the meantime, ready
// to take over the moment real break data is imported for a channel.
function renderContentAdEnvironmentBlock(adExposure, adEnvironment) {
  if (!adExposure && !adEnvironment) return '';

  let html = '<div class="widget-header" style="margin-top:14px; margin-bottom:8px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_ad_environment_title')) + '</h3>' +
    infoIcon(adExposure
      ? t('cv_ad_environment_tooltip_precise')
      : t('cv_ad_environment_tooltip_estimate')) +
    '</div>';

  if (adExposure) {
    html += '<div class="kpi-row">';
    html += kpiCard(t('cv_breaks_during_content'), adExposure.breaks_count, adExposure.avails_count ? adExposure.avails_count + ' spots' : '', t('cv_breaks_during_content_tooltip'));
    html += kpiCard(t('cv_ads_per_minute'), adExposure.ad_seconds_per_minute + ' s', t('cv_channel_prefix') + adExposure.channel_ad_seconds_per_minute + ' s', t('cv_ads_per_minute_tooltip'));
    html += '</div>';
    html += '<div class="hint" style="margin:0;">' + t('cv_precise_measure_prefix') + adExposure.breaks_count + ' ' + (adExposure.breaks_count > 1 ? t('cv_breaks_found_plural') : t('cv_breaks_found_singular')) + t('cv_precise_measure_suffix') + '</div>';
  } else {
    html += '<div class="kpi-row">';
    html += kpiCard(t('cv_breaks_per_hour'), adEnvironment.avg_avails, t('cv_channel_prefix') + adEnvironment.channel_avg_avails, t('cv_breaks_per_hour_tooltip'));
    html += kpiCard(t('cv_ad_duration_per_hour'), fmtMinutesLabel(adEnvironment.avg_avails_duration_s / 60), t('cv_channel_prefix') + fmtMinutesLabel(adEnvironment.channel_avg_avails_duration_s / 60), t('cv_ad_duration_per_hour_tooltip'));
    html += '</div>';
    html += '<div class="hint" style="margin:0;">' + t('cv_hourly_estimate_prefix') + adEnvironment.matched_hours + ' ' + (adEnvironment.matched_hours > 1 ? t('cv_hourly_slots_plural') : t('cv_hourly_slots_singular')) + t('cv_hourly_estimate_suffix') + '</div>';
  }
  return html;
}

// Reuses dnaCard/dnaBarRow (client/dna-view.js, same concatenated
// script — cross-fragment reference already established throughout
// this file) rather than a new visual vocabulary. Its own dnaCard()s
// (Avant/Après, Environnement avant/après) are already real,
// separate, top-level .card boxes — this function's own return value
// must NEVER be wrapped in another .card by its caller (see
// renderContentIntelligenceBody's own wrapCard() usage), or it would
// nest a card inside a card — exactly what Cédric asked to eliminate
// everywhere (2026-08-25): "chaque widget se trouve dans le meme
// cadre, dififficle de differencier."
function renderContentContextBlock(context) {
  if (!context) return '';

  if (!context.top_lead_in.length && !context.top_lead_out.length) {
    return '<div class="card"><div class="empty">' + esc(t('cv_no_context_available')) + '</div></div>';
  }

  let html = '<div class="two-col">';
  const leadInBody = context.top_lead_in.length
    ? context.top_lead_in.map((neighbor) => dnaBarRow(neighbor.name, neighbor.pct, neighbor.pct + '%')).join('')
    : '<div class="empty">' + esc(t('cv_no_data')) + '</div>';
  html += dnaCard(t('cv_lead_in_title'), t('cv_lead_in_tooltip'), leadInBody);

  const leadOutBody = context.top_lead_out.length
    ? context.top_lead_out.map((neighbor) => dnaBarRow(neighbor.name, neighbor.pct, neighbor.pct + '%')).join('')
    : '<div class="empty">' + esc(t('cv_no_data')) + '</div>';
  html += dnaCard(t('cv_lead_out_title'), t('cv_lead_out_tooltip'), leadOutBody);
  html += '</div>';

  if (context.lead_in_categories.length || context.lead_out_categories.length) {
    html += '<div class="two-col">';
    const leadInCatBody = context.lead_in_categories.length
      ? context.lead_in_categories.map((c) => dnaBarRow(c.name, c.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_usable_category')) + '</div>';
    html += dnaCard(t('cv_lead_in_categories_title'), t('cv_lead_in_categories_tooltip'), leadInCatBody);

    const leadOutCatBody = context.lead_out_categories.length
      ? context.lead_out_categories.map((c) => dnaBarRow(c.name, c.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_usable_category')) + '</div>';
    html += dnaCard(t('cv_lead_out_categories_title'), t('cv_lead_out_categories_tooltip'), leadOutCatBody);
    html += '</div>';
  }

  return html;
}

// "Pistes d'analyse" — Phase 4, the closing synthesis. Deterministic,
// threshold-based observations drawn from the axes already computed
// above (Exposure, Rotation, Dayparts, Scheduling), phrased as
// OBSERVATION -> IMPLICATION -> OPTION, never "error -> fix" and never
// an automatic value judgment — same tone and same mechanics as
// dna-view.js's buildProgrammingInsights (channel-level) and
// adload-view.js's buildAdLoadInsights, which this is directly modeled
// on. At most one recommendation per axis, naturally keeping this
// short without separate ranking/truncation logic. Thresholds are a
// FIRST PASS, not calibrated against real usage — documented as
// literal numbers so they're easy to find and retune together once
// real usage shows whether they're right.
function buildContentInsights(content) {
  const insights = [];

  // Axis 1 — rotation pace vs the channel's own median re-air
  // interval (pooled across every title). Needs a real rotation value
  // AND a real channel baseline to compare against — either missing
  // means there's nothing trustworthy to compare.
  if (content.rotation && content.channel_baseline && content.channel_baseline.median_reair_interval_hours != null && content.channel_baseline.median_reair_interval_hours > 0) {
    const titleHours = content.rotation.median_reair_hours;
    const channelHours = content.channel_baseline.median_reair_interval_hours;
    const ratio = titleHours / channelHours;
    if (ratio < 0.5) {
      insights.push({
        title: t('cv_insight_faster_rotation_title'),
        body: t('cv_insight_rotation_body_prefix') + fmtHours(titleHours) + t('cv_insight_rotation_body_mid') + fmtHours(channelHours) + t('cv_insight_faster_rotation_body_suffix'),
      });
    } else if (ratio > 2) {
      insights.push({
        title: t('cv_insight_slower_rotation_title'),
        body: t('cv_insight_rotation_body_prefix') + fmtHours(titleHours) + t('cv_insight_rotation_body_mid') + fmtHours(channelHours) + t('cv_insight_slower_rotation_body_suffix'),
      });
    }
  }

  // Axis 2 — share of total channel airtime this one title occupies.
  if (content.exposure && content.exposure.channel_airtime_share_pct != null && content.exposure.channel_airtime_share_pct > 15) {
    const share = content.exposure.channel_airtime_share_pct;
    insights.push({
      title: t('cv_insight_high_share_title'),
      body: t('cv_insight_high_share_body_prefix') + share + t('cv_insight_high_share_body_suffix'),
    });
  }

  // Axis 3 — the daypart where this title over-indexes MOST relative
  // to the channel's own distribution in that same daypart. Needs a
  // real gap (not just a slightly higher share) and a genuinely
  // nonzero presence in that daypart to say anything meaningful.
  if (content.dayparts && content.dayparts.length) {
    let biggestGap = null;
    for (const d of content.dayparts) {
      if (d.channel_pct == null || d.pct <= 0) continue;
      const gap = d.pct - d.channel_pct;
      if (!biggestGap || gap > biggestGap.gap) biggestGap = { d, gap };
    }
    if (biggestGap && biggestGap.gap > 25) {
      insights.push({
        title: t('cv_insight_daypart_concentration_title'),
        body: t('cv_insight_daypart_body_prefix') + biggestGap.d.pct + t('cv_insight_daypart_body_mid') + biggestGap.d.label.toLowerCase() + t('cv_insight_daypart_body_mid2') + biggestGap.d.channel_pct + t('cv_insight_daypart_body_suffix'),
      });
    }
  }

  // Axis 4 — back-to-back concentration (S\u00e9quencement). Two
  // mutually exclusive readings: frequently chained (marathon/block),
  // or the opposite extreme (always standalone despite a real sample
  // of airings — "0%" isn't meaningful with just 1-2 airings, hence
  // the sample-size guard).
  if (content.scheduling) {
    const b2b = content.scheduling.back_to_back_pct;
    if (b2b > 50) {
      insights.push({
        title: t('cv_insight_back_to_back_title'),
        body: b2b + t('cv_insight_back_to_back_body_suffix'),
      });
    } else if (b2b === 0 && content.exposure && content.exposure.airings >= 4) {
      insights.push({
        title: t('cv_insight_always_standalone_title'),
        body: t('cv_insight_always_standalone_body_prefix') + content.exposure.airings + t('cv_insight_always_standalone_body_suffix'),
      });
    }
  }

  // Axis 5 — metadata completeness. Flags the WORST-filled field, only
  // once there's a real sample to judge a PATTERN from (3+ airings —
  // a single airing's field being present or absent isn't a pattern,
  // matching the same "don't judge on too little" discipline as every
  // other axis here). Deliberately NOT a value judgment about the
  // provider — phrased as a possible data-completeness observation,
  // same "could be intentional or could be worth checking" framing as
  // every other axis.
  if (content.metadata_quality && content.metadata_quality.sample_size >= 3) {
    let worst = null;
    for (const f of content.metadata_quality.fields) {
      if (!worst || f.pct < worst.pct) worst = f;
    }
    if (worst && worst.pct < 50) {
      insights.push({
        title: t('cv_insight_incomplete_metadata_title'),
        body: t('cv_insight_incomplete_metadata_body_prefix') + worst.pct + t('cv_insight_incomplete_metadata_body_mid') + worst.label.toLowerCase() + t('cv_insight_incomplete_metadata_body_suffix'),
      });
    }
  }

  return insights.slice(0, 5); // belt-and-braces cap — at most 5 can realistically fire today (one per mutually exclusive axis), kept explicit for when a future axis is added
}

// Own card, gold-bordered via 'next-layer-card' — same dnaCard()
// treatment as dna-view.js's "Pistes de programmation" (channel-level)
// and adload-view.js's "Pistes publicitaires", for visual consistency
// across every recommendations section in the app rather than this
// one looking like a bolt-on subsection.
function renderContentInsightsBlock(content) {
  const insights = buildContentInsights(content);
  if (!insights.length) return '';
  let body = '<p class="hint" style="margin-bottom:10px;">' + esc(t('cv_insights_body_intro')) + '</p>';
  body += insights.map((ins) =>
    '<div class="insight-item"><div class="insight-title">' + esc(ins.title) + '</div><div class="insight-body">' + esc(ins.body) + '</div></div>'
  ).join('');
  return dnaCard(t('cv_insights_card_title'), t('cv_insights_card_tooltip'), body, 'next-layer-card');
}

// Enveloppe un bloc de contenu dans sa propre .card de premier
// niveau — jamais si le bloc est vide (une fonction comme
// renderContentDetailsBlock retourne '' quand il n'y a rien à
// afficher ; envelopper '' produirait une boîte vide inutile).
// Cédric, retour direct sur l'interface (2026-08-25) : "chaque widget
// se trouve dans le meme cadre, dififficle de differencier. la page
// ads est mieux construite, chaque widget est dans une box isolée."
function wrapCard(innerHtml) {
  return innerHtml ? '<div class="card">' + innerHtml + '</div>' : '';
}

function renderContentIntelligenceBody(content, truncated, trend) {
  if (!content) {
    return '<div class="card"><div class="empty">' + esc(t('cv_no_airing_for_selected_period')) + '</div></div>';
  }
  const e = content.exposure;
  const r = content.rotation;
  // Sparklines — only meaningful with a real multi-period series
  // (renderSparkline itself no-ops below 2 points); '' otherwise, so
  // kpiCard simply omits the sparkline row rather than showing a
  // broken/empty one. Only these two KPIs get one — the two clearest
  // "did this go up or down" numbers here; Rotation intervals, %
  // shares, and day-count ratios don't read as naturally as a trend
  // line the same way a plain count/sum does.
  const airingsSparkline = trend ? renderSparkline(trend.map((t) => t.airings)) : '';
  const minutesSparkline = trend ? renderSparkline(trend.map((t) => t.total_minutes)) : '';

  let html = '<div class="content-intel">';
  if (truncated) {
    html += '<p class="hint" style="margin-bottom:10px;">' + esc(t('cv_truncated_notice')) + '</p>';
  }

  html += wrapCard(renderContentDetailsBlock(content.title, content.details));
  html += wrapCard(renderContentMetadataQualityBlock(content.metadata_quality));
  html += wrapCard(renderContentIabTagsBlock(content.title));

  // Exposition + Rotation — leur propre .card côte à côte (two-col),
  // même motif que "Format & rythme" + "Rotation" dans dna-view.js.
  let exposureBody = '<div class="widget-header" style="margin-bottom:8px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_exposure_title')) + '</h3>' +
    infoIcon(t('cv_exposure_tooltip')) +
    '</div>';
  exposureBody += '<div class="kpi-row">';
  exposureBody += kpiCard(t('cv_airings'), e.airings, '', t('cv_airings_tooltip') + (airingsSparkline ? t('dna_trend_below_suffix') : ''), airingsSparkline);
  exposureBody += kpiCard(t('cv_airtime'), fmtMinutesLabel(e.total_minutes), '', t('cv_airtime_tooltip') + (minutesSparkline ? t('dna_trend_below_suffix') : ''), minutesSparkline);
  exposureBody += kpiCard(t('cv_channel_share'), e.channel_airtime_share_pct != null ? e.channel_airtime_share_pct + '%' : '\u2014', '', t('cv_channel_share_tooltip'));
  exposureBody += kpiCard(t('cv_active_days'), e.active_days + ' / ' + e.total_days, '', t('cv_active_days_tooltip_prefix') + e.total_days + t('cv_active_days_tooltip_suffix'));
  exposureBody += '</div>';
  exposureBody += '<div class="hint" style="margin-bottom:0;">' + t('cv_first_aired') + esc(tlFmtDay(Date.parse(e.first_aired)) + ' ' + tlFmtHM(Date.parse(e.first_aired))) + ' \u00b7 ' + t('cv_last_aired') + esc(tlFmtDay(Date.parse(e.last_aired)) + ' ' + tlFmtHM(Date.parse(e.last_aired))) + ' (UTC)</div>';

  let rotationBody;
  if (r) {
    const baselineHours = content.channel_baseline && content.channel_baseline.median_reair_interval_hours;
    rotationBody = '<div class="widget-header" style="margin-bottom:8px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('dna_card_rotation_title')) + '</h3>' +
      infoIcon(t('cv_rotation_tooltip')) +
      '</div>';
    rotationBody += '<div class="kpi-row">';
    rotationBody += kpiCard(t('cv_median_interval'), fmtHours(r.median_reair_hours), baselineHours != null ? t('cv_channel_prefix') + fmtHours(baselineHours) : '', t('cv_median_interval_tooltip'));
    rotationBody += kpiCard(t('cv_shortest_gap'), fmtHours(r.shortest_reair_hours), '', t('cv_shortest_gap_tooltip'));
    rotationBody += kpiCard(t('cv_longest_gap'), fmtHours(r.longest_reair_hours), '', t('cv_longest_gap_tooltip'));
    rotationBody += kpiCard(t('dna_reairs_under_24h'), r.reair_under_24h_pct + '%', r.reair_under_6h_pct + '% < 6h', t('cv_reair_pct_tooltip'));
    rotationBody += '</div>';
  } else {
    rotationBody = '<div class="widget-header" style="margin-bottom:8px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('dna_card_rotation_title')) + '</h3></div>';
    rotationBody += '<div class="hint" style="margin-bottom:0;">' + esc(t('cv_single_airing_note')) + '</div>';
  }

  html += '<div class="two-col">';
  html += '<div class="card">' + exposureBody + '</div>';
  html += '<div class="card">' + rotationBody + '</div>';
  html += '</div>';

  html += wrapCard(renderContentCalendarBlock(content.calendar, content.timeline));
  html += wrapCard(renderContentDaypartsBlock(content.dayparts));
  html += wrapCard(renderContentSchedulingBlock(content.scheduling));
  html += wrapCard(renderContentAdEnvironmentBlock(content.ad_exposure, content.ad_environment));
  // renderContentContextBlock, like renderContentInsightsBlock below,
  // already builds its own real dnaCard()s internally (Avant/Après +
  // Environnement avant/après) — wrapping it again here would nest a
  // .card inside a .card, the exact pattern this whole restructuring
  // exists to remove.
  html += renderContentContextBlock(content.context);
  // renderContentInsightsBlock uses dnaCard() internally already —
  // wrapping it again here would double-nest a .card inside a .card.
  html += renderContentInsightsBlock(content);

  html += '</div>';
  return html;
}

function renderContentTitleOptions(titles) {
  let html = '<option value="">\u2014 ' + esc(t('cv_choose_a_title')) + ' \u2014</option>';
  for (const r of titles || []) {
    html += '<option value="' + esc(r.title) + '">' + esc(r.title) + ' (\u00d7' + r.count + ')</option>';
  }
  return html;
}

// Same list length cap as dna-view.js's own MAX_AIRINGS_SHOWN (its
// "most repeated" airings list) — same kind of list here, same
// convention rather than a second magic number.
const MAX_CONTENT_AIRINGS_SHOWN = 12;

// Reuses the EXACT visual component dna-view.js's repeatedItemRow
// already builds for its expanded detail panel (.tl-details classes)
// — Cédric asked for this specific component, not a new one, when a
// title is selected here. Only difference: always shown (no
// collapse/expand toggle — repeatedItemRow's own "hidden" + click-to-
// toggle behavior belongs to that list view, not this dedicated tab
// where the title is already the whole point of being here).
// IAB Content Taxonomy tags — Cédric's explicit request: enrich the
// context passed to the real Ad Server's decision process with
// standardized content categorization, on top of what has always
// been purely editorial data. Assigned per TITLE (not per individual
// airing — a recurring show always keeps the same tags), auto-mapped
// by default from the existing editorial category, adjustable by
// hand per title (models/content-iab-tags.js, lib/iab-taxonomy.js).
// Master-only, same gating as every other admin-level control in
// this app.
//
// One fetch per CHANNEL (GET /admin/content-iab-tags), not per
// title — the response already carries every tagged/untagged title
// for the whole channel plus the known IAB category catalogue in a
// single call, so switching between titles never needs a second
// round trip; only re-fetched when the channel itself changes or
// right after a save/auto-map actually changes something.
let contentIabTagsCache = null; // { channelId, taggedByTitle: Map<title, {iab_tags, source}>, knownCategories, taxonomyVersion }

// Partage de la requete en vol : l'onglet DNA (refreshIabMappingSummary)
// et cet onglet demandent la meme URL au meme moment ; un seul appel
// part et les deux consommateurs recoivent { ok, json() } sur le meme
// corps decode une fois. (1.10.43 : 2 appels de 2 s et 1 s sur
// CANAL32 -> un seul.)
const iabTagsInflight = new Map();
function fetchIabTagsShared(channelId) {
  const key = String(channelId);
  let p = iabTagsInflight.get(key);
  if (!p) {
    p = fetch('/admin/content-iab-tags?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() })
      .then(async (res) => {
        const ok = !!res.ok;
        const body = ok ? await res.json() : null;
        return { ok, json: async () => body };
      });
    iabTagsInflight.set(key, p);
    const clear = () => { iabTagsInflight.delete(key); };
    p.then(clear, clear);
  }
  return p;
}

async function loadContentIabTagsCache(channelId) {
  if (!IS_ADMIN || !channelId) {
    contentIabTagsCache = null;
    return;
  }
  try {
    const res = await fetchIabTagsShared(channelId);
    if (!res.ok) {
      contentIabTagsCache = null;
      return;
    }
    const data = await res.json();
    const taggedByTitle = new Map((data.tagged || []).map((t) => [t.title, { iab_tags: t.iab_tags, source: t.source }]));
    contentIabTagsCache = {
      channelId,
      taggedByTitle,
      knownCategories: data.known_iab_categories || [],
      taxonomyVersion: data.iab_taxonomy_version || '',
    };
  } catch {
    contentIabTagsCache = null;
  }
}

function renderContentIabTagsBlock(title) {
  // Master-only (both the gate here and the server-side routes
  // themselves) — a non-master session simply never sees this block,
  // rather than showing it disabled/read-only, matching how the rest
  // of this app hides master-only controls outright instead of
  // graying them out. contentIabTagsCache is only ever populated for
  // the channel currently being viewed (loadContentIabTagsCache),
  // so its own channelId is the correct source of truth here — the
  // content-intelligence payload itself never carries channel_id.
  if (!IS_ADMIN || !contentIabTagsCache) return '';

  const known = contentIabTagsCache.knownCategories;
  if (!known.length) return '';
  const existing = contentIabTagsCache.taggedByTitle.get(title);
  const currentCodes = new Set((existing ? existing.iab_tags : []).map((tag) => tag.code));

  let html = '<div class="widget-header" style="margin-top:14px; margin-bottom:6px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_iab_tags_title')) + '</h3>' +
    infoIcon(t('cv_iab_tags_tooltip_prefix') + esc(contentIabTagsCache.taxonomyVersion) + t('cv_iab_tags_tooltip_suffix')) +
    '</div>';

  if (existing && existing.iab_tags.length) {
    html += '<div class="iab-tags-current">';
    html += existing.iab_tags.map((tag) => '<span class="tag iab-tag" title="' + esc(tag.code) + '">' + esc(tag.label) + '</span>').join('');
    html += '</div>';
    html += '<div class="hint" style="margin-bottom:10px;">' + (existing.source === 'manual' ? esc(t('cv_iab_adjusted_manually')) : esc(t('cv_iab_auto_mapped'))) + '</div>';
  } else {
    html += '<div class="empty" style="margin-bottom:10px;">' + esc(t('cv_iab_no_tags_yet')) + '</div>';
  }

  html += '<div class="iab-tags-picker" id="iabTagsPicker">';
  html += known.map((c) =>
    '<label class="iab-tag-checkbox"><input type="checkbox" value="' + esc(c.code) + '"' + (currentCodes.has(c.code) ? ' checked' : '') + '> ' + esc(c.label) + '</label>'
  ).join('');
  html += '</div>';
  html += '<button type="button" class="btn btn-ghost" id="iabTagsSaveBtn">' + esc(t('save')) + '</button>';
  html += '<span class="hint" id="iabTagsSaveStatus" style="margin-left:10px;"></span>';
  return html;
}

// Wires the save button for the CURRENTLY rendered title's picker —
// called after every render, same "re-wire against the fresh DOM"
// posture as every other dynamically re-rendered block in this app
// (e.g. adload-view.js's own trend-chart nav). Re-fetches the whole
// channel cache after a successful save (not just patching the one
// title client-side) — cheap enough at this scale, and keeps the
// cache genuinely authoritative rather than trusting a hand-rolled
// local patch to stay in sync with what the server actually stored.
function initContentIabTagsBlock(channelId, title) {
  const saveBtn = document.getElementById('iabTagsSaveBtn');
  const picker = document.getElementById('iabTagsPicker');
  const status = document.getElementById('iabTagsSaveStatus');
  if (!saveBtn || !picker) return;

  saveBtn.addEventListener('click', async () => {
    const codes = [...picker.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.value);
    saveBtn.disabled = true;
    status.textContent = t('iab_saving');
    status.className = 'hint';
    try {
      const res = await fetch('/admin/content-iab-tags/set', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId, title, tags: codes.map((code) => ({ code })) }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || t('cv_iab_save_error');
        status.className = 'hint err';
      } else {
        status.textContent = t('cv_iab_saved_prefix') + codes.length + ' ' + (codes.length > 1 ? t('cv_iab_tags_plural') : t('cv_iab_tags_singular')) + ').';
        status.className = 'hint';
        await loadContentIabTagsCache(channelId);
      }
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
    } finally {
      saveBtn.disabled = false;
    }
  });
}

function renderContentDetailsBlock(title, details) {
  if (!details) return '';
  const catText = (details.category && details.category.length) ? details.category.join(', ') : '\u2014';
  // Cédric, 2026-09-08 : "ajoute les eventuels tag IAB positionné a
  // cote des genres" — même vrai cache déjà chargé pour
  // renderContentIabTagsBlock (le bloc d'édition complet plus bas sur
  // cette même page) ; ici juste un rappel compact en ligne, pas un
  // second picker. Master-only comme tout le reste des tags IAB dans
  // cette page (renderContentIabTagsBlock's own !IS_ADMIN guard) —
  // jamais montré à une session non-master, jamais affiché du tout
  // quand le titre n'a encore aucun tag assigné (pas de "IAB : —"
  // qui alourdirait la ligne pour rien).
  const iabTagged = (IS_ADMIN && contentIabTagsCache) ? contentIabTagsCache.taggedByTitle.get(title) : null;
  const iabText = (iabTagged && iabTagged.iab_tags.length) ? iabTagged.iab_tags.map((tag) => tag.label).join(', ') : '';
  let html = '<div class="widget-header" style="margin-bottom:6px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_details_title')) + '</h3></div>';
  let inner = '<div class="tl-details-img">' + (details.image_url ? '<img src="' + esc(details.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</div>';
  inner += '<div class="tl-details-body">';
  inner += '<div class="tl-details-title">' + esc(title) + '</div>';
  if (details.subtitle) inner += '<div class="tl-details-subtitle">' + esc(details.subtitle) + '</div>';
  // "duration_minutes" here is a single concrete occurrence (first
  // non-empty found, see buildContentIntelligence), not a computed
  // average — labeled explicitly so it doesn't read as contradicting
  // "Durée type" further down (Scheduling), which IS a true average
  // across every airing and can legitimately differ from any one
  // single occurrence.
  inner += '<div class="tl-details-meta">' + (details.duration_minutes != null ? details.duration_minutes + ' min ' + t('cv_observed_duration_suffix') + ' \u00b7 ' : '') + esc(t('tl_genre_label')) + esc(catText) + (iabText ? esc(t('cv_iab_inline_label')) + esc(iabText) : '') + (details.language ? ' \u00b7 ' + esc(details.language) : '') + '</div>';
  if (details.description) inner += '<div class="tl-details-desc">' + esc(details.description) + '</div>';
  if (details.airings && details.airings.length) {
    const shown = details.airings.slice(0, MAX_CONTENT_AIRINGS_SHOWN).map((a) => {
      const ms = Date.parse(a.start);
      return tlFmtDay(ms) + ' ' + tlFmtHM(ms);
    }).join(', ');
    const overflow = details.airings.length > MAX_CONTENT_AIRINGS_SHOWN ? ' +' + (details.airings.length - MAX_CONTENT_AIRINGS_SHOWN) + t('dna_more_suffix') : '';
    inner += '<div class="repeated-airings"><strong>' + details.airings.length + ' ' + (details.airings.length > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + '</strong> ' + t('cv_utc_selected_period_suffix') + ' : ' + esc(shown) + esc(overflow) + '</div>';
  }
  inner += '</div>';
  return html + '<div class="tl-details">' + inner + '</div>';
}

// "Détails" above shows the FIRST non-empty value found for each
// field — can make a title look fully described even when the
// provider only sent a given field once out of many airings. This
// shows how many of the title's own airings ACTUALLY had each field
// filled, so that gap is visible rather than papered over.
function renderContentMetadataQualityBlock(metadataQuality) {
  if (!metadataQuality || !metadataQuality.fields || !metadataQuality.fields.length) return '';
  let html = '<div class="widget-header" style="margin-top:14px; margin-bottom:6px;"><h3 style="margin:0; font-size:13.5px;">' + esc(t('cv_metadata_quality_title')) + '</h3>' +
    infoIcon(t('cv_metadata_quality_tooltip_prefix') + metadataQuality.sample_size + ' ' + (metadataQuality.sample_size > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + t('cv_metadata_quality_tooltip_suffix')) +
    '</div>';
  for (const f of metadataQuality.fields) {
    html += dnaBarRow(f.label, f.pct, f.filled + '/' + metadataQuality.sample_size);
  }
  return html;
}

// 'day' -> today's date; 'week'/anything else -> that week's Monday
// (snapToMondayIso, client/utils.js) — same default-date convention
// DNA's own dnaDefaultWeekStart already uses for its week picker.
function contentDefaultDate(mode) {
  return mode === 'day' ? new Date().toISOString().slice(0, 10) : snapToMondayIso(new Date());
}

// The single place that turns "whatever the period selector currently
// says" into a /channel-content query string — every widget on this
// tab reads the period through this function rather than each one
// re-implementing range handling. Returns null if the date input
// doesn't have a usable value yet (e.g. mid-typing), signaling the
// caller to skip the fetch rather than send a request that would 400.
function buildContentUrl(channelId, title) {
  const rangeSelect = document.getElementById('contentRangeSelect');
  const dateInput = document.getElementById('contentDatePick');
  const range = rangeSelect ? rangeSelect.value : 'week';
  let url = '/channel-content?channel_id=' + encodeURIComponent(channelId) + '&title=' + encodeURIComponent(title) + '&range=' + range;
  if (range === 'day') {
    if (!dateInput || !dateInput.value) return null;
    url += '&date=' + encodeURIComponent(dateInput.value);
  } else if (range === 'week') {
    if (!dateInput || !dateInput.value) return null;
    url += '&week_start=' + encodeURIComponent(dateInput.value);
  }
  return url;
}

// Same idea as buildContentUrl, for /channel-content-titles instead —
// kept separate (not a shared "base + optional title" helper) since
// the two endpoints take genuinely different parameters (one needs a
// title, one lists them); conflating them would make both harder to
// read for a few shared lines.
function buildContentTitlesUrl(channelId) {
  const rangeSelect = document.getElementById('contentRangeSelect');
  const dateInput = document.getElementById('contentDatePick');
  const range = rangeSelect ? rangeSelect.value : 'week';
  let url = '/channel-content-titles?channel_id=' + encodeURIComponent(channelId) + '&range=' + range;
  if (range === 'day') {
    if (!dateInput || !dateInput.value) return null;
    url += '&date=' + encodeURIComponent(dateInput.value);
  } else if (range === 'week') {
    if (!dateInput || !dateInput.value) return null;
    url += '&week_start=' + encodeURIComponent(dateInput.value);
  }
  return url;
}

// Shifts the currently-selected period back by exactly one period
// length (previous day, or previous week) — the comparison the
// "Comparer à la période précédente" checkbox promises. Returns null
// for range=90d: no meaningful "previous 90d" exists within this
// app's own 90-day retention window (models/programs.js's
// RETENTION_DAYS) — there's nothing further back to compare against,
// so the checkbox is hidden entirely in that mode (see refreshContentTab).
function buildPreviousPeriodUrl(channelId, title) {
  const rangeSelect = document.getElementById('contentRangeSelect');
  const dateInput = document.getElementById('contentDatePick');
  const range = rangeSelect ? rangeSelect.value : 'week';
  if (range === '90d') return null;
  if (!dateInput || !dateInput.value) return null;

  const currentMs = Date.parse(dateInput.value + 'T00:00:00.000Z');
  if (range === 'day') {
    const prevDate = new Date(currentMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return '/channel-content?channel_id=' + encodeURIComponent(channelId) + '&title=' + encodeURIComponent(title) + '&range=day&date=' + encodeURIComponent(prevDate);
  }
  if (range === 'week') {
    const prevWeekStart = new Date(currentMs - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return '/channel-content?channel_id=' + encodeURIComponent(channelId) + '&title=' + encodeURIComponent(title) + '&range=week&week_start=' + encodeURIComponent(prevWeekStart);
  }
  return null;
}

function contentDeltaLabel(curr, prev) {
  if (curr == null || prev == null) return '\u2014';
  const diff = Math.round((curr - prev) * 10) / 10;
  if (diff === 0) return '=';
  return (diff > 0 ? '+' : '') + diff;
}

// Compact "current vs previous period" comparison — key Exposure/
// Rotation numbers only, not a second full detail view (this is meant
// as a quick glance, not doubling every widget on the page for a
// second full deep-dive).
function renderPeriodComparisonBlock(current, previous) {
  if (!current) return '';
  if (!previous) {
    return dnaCard(t('cv_vs_previous_period_title'), t('cv_vs_previous_period_tooltip'), '<div class="empty">' + esc(t('cv_no_airing_previous_period')) + '</div>', 'next-layer-card');
  }
  const currRot = current.rotation ? current.rotation.median_reair_hours : null;
  const prevRot = previous.rotation ? previous.rotation.median_reair_hours : null;

  let body = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th></th><th>' + esc(t('cv_current')) + '</th><th>' + esc(t('cv_previous')) + '</th><th>' + esc(t('cv_delta')) + '</th></tr></thead><tbody>';
  body += '<tr><td>' + esc(t('cv_airings')) + '</td><td>' + current.exposure.airings + '</td><td>' + previous.exposure.airings + '</td><td>' + contentDeltaLabel(current.exposure.airings, previous.exposure.airings) + '</td></tr>';
  body += '<tr><td>' + esc(t('cv_airtime')) + '</td><td>' + fmtMinutesLabel(current.exposure.total_minutes) + '</td><td>' + fmtMinutesLabel(previous.exposure.total_minutes) + '</td><td>' + contentDeltaLabel(current.exposure.total_minutes, previous.exposure.total_minutes) + ' min</td></tr>';
  body += '<tr><td>' + esc(t('cv_channel_share')) + '</td><td>' + (current.exposure.channel_airtime_share_pct != null ? current.exposure.channel_airtime_share_pct + '%' : '\u2014') + '</td><td>' + (previous.exposure.channel_airtime_share_pct != null ? previous.exposure.channel_airtime_share_pct + '%' : '\u2014') + '</td><td>' + contentDeltaLabel(current.exposure.channel_airtime_share_pct, previous.exposure.channel_airtime_share_pct) + '</td></tr>';
  body += '<tr><td>' + esc(t('cv_median_rotation_interval')) + '</td><td>' + (currRot != null ? fmtHours(currRot) : '\u2014') + '</td><td>' + (prevRot != null ? fmtHours(prevRot) : '\u2014') + '</td><td>' + (currRot != null && prevRot != null ? contentDeltaLabel(currRot, prevRot) + 'h' : '\u2014') + '</td></tr>';
  body += '</tbody></table></div>';
  return dnaCard(t('cv_vs_previous_period_title'), t('cv_vs_previous_period_tooltip'), body, 'next-layer-card');
}

// Compact side-by-side comparison of TWO titles over the SAME
// currently-selected period — REPLACES the detailed single-title view
// rather than layering onto it (two full detail views stacked would
// be far too much scrolling for what's meant as a quick side-by-side
// glance).
// Compact "A vs B" comparison insights — same deterministic,
// threshold-based spirit as buildContentInsights above, but reading
// head-to-head between the two SELECTED titles rather than one title
// against the channel baseline. Cédric, 2026-09-02: "la comparaison
// entre deux programmes est tres pauvre [...] pousser l'analyse et
// proposer plus de résultats."
function buildContentComparisonInsights(contentA, contentB, titleA, titleB) {
  if (!contentA || !contentB) return [];
  const insights = [];
  const eA = contentA.exposure, eB = contentB.exposure;
  const rA = contentA.rotation, rB = contentB.rotation;
  const sA = contentA.scheduling, sB = contentB.scheduling;

  // Axis 1 — which title carries more airtime, and by how much.
  if (eA.total_minutes > 0 && eB.total_minutes > 0) {
    const ratio = eA.total_minutes / eB.total_minutes;
    if (ratio >= 1.5 || ratio <= 1 / 1.5) {
      const [biggerTitle, smallerTitle, r] = ratio >= 1.5 ? [titleA, titleB, ratio] : [titleB, titleA, 1 / ratio];
      insights.push({
        title: t('cv_cmp_insight_airtime_gap_title'),
        body: esc(biggerTitle) + t('cv_cmp_insight_airtime_gap_body_mid') + Math.round(r * 10) / 10 + t('cv_cmp_insight_airtime_gap_body_mid2') + esc(smallerTitle) + t('cv_cmp_insight_airtime_gap_body_suffix'),
      });
    }
  }

  // Axis 2 — rotation speed, same 2x threshold as buildContentInsights' own axis 1.
  if (rA && rB && rA.median_reair_hours > 0 && rB.median_reair_hours > 0) {
    const ratio = rA.median_reair_hours / rB.median_reair_hours;
    if (ratio >= 2 || ratio <= 0.5) {
      const [faster, fasterTitle, slowerTitle] = ratio <= 0.5 ? [rA, titleA, titleB] : [rB, titleB, titleA];
      insights.push({
        title: t('cv_cmp_insight_rotation_gap_title'),
        body: esc(fasterTitle) + t('cv_cmp_insight_rotation_gap_body_mid') + fmtHours(faster.median_reair_hours) + t('cv_cmp_insight_rotation_gap_body_mid2') + esc(slowerTitle) + '.',
      });
    }
  }

  // Axis 3 — dominant daypart, only when it genuinely differs AND both
  // titles actually have a clear one (>=35% of their own airtime) —
  // two titles that are BOTH spread thin across every daypart have
  // nothing meaningful to contrast here.
  if (contentA.dayparts && contentB.dayparts) {
    const topA = contentA.dayparts.reduce((a, b) => (b.pct > a.pct ? b : a));
    const topB = contentB.dayparts.reduce((a, b) => (b.pct > a.pct ? b : a));
    if (topA.key !== topB.key && topA.pct >= 35 && topB.pct >= 35) {
      insights.push({
        title: t('cv_cmp_insight_daypart_split_title'),
        body: esc(titleA) + t('cv_cmp_insight_daypart_split_body_mid1') + topA.label + t('cv_cmp_insight_daypart_split_body_mid2') + esc(titleB) + t('cv_cmp_insight_daypart_split_body_mid1') + topB.label + t('cv_cmp_insight_daypart_split_body_suffix'),
      });
    }
  }

  // Axis 4 — back-to-back scheduling gap (marathon/block programming
  // for one, not the other) — same 30-point-gap bar as a genuinely
  // different pattern, not sampling noise on a handful of airings.
  if (sA && sB) {
    const gap = sA.back_to_back_pct - sB.back_to_back_pct;
    if (Math.abs(gap) >= 30) {
      const [moreChained, chainedPct, otherTitle] = gap > 0 ? [titleA, sA.back_to_back_pct, titleB] : [titleB, sB.back_to_back_pct, titleA];
      insights.push({
        title: t('cv_cmp_insight_scheduling_gap_title'),
        body: esc(moreChained) + t('cv_cmp_insight_scheduling_gap_body_mid') + chainedPct + t('cv_cmp_insight_scheduling_gap_body_mid2') + esc(otherTitle) + '.',
      });
    }
  }

  return insights;
}

// Dual comparison bar — the new core pattern for
// renderContentTitleComparisonBlock below, replacing a flat
// two-column table of raw numbers for every metric where a bar
// genuinely conveys the gap better than reading two figures side by
// side (Cédric, 2026-09-03: "juste un widget d'analyse, on doit
// pouvoir faire mieux non?"). Not every metric qualifies — a date or
// a min-max range isn't a single magnitude a bar can represent
// honestly, those stay as plain text below the bars instead of being
// forced into this shape. Scaled to the larger of the two real
// values, not to 100%, so the shorter bar's length stays meaningful
// relative to the other rather than always filling out to some
// unrelated ceiling. overrideA/overrideB let one specific row (the
// single-airing rotation case below) show explanatory text instead
// of a bar+dash when there's genuinely no numeric value to plot.
function cmpBarMetric(label, valA, valB, fmt, overrideA, overrideB) {
  const dash = '\u2014';
  const hasA = valA != null, hasB = valB != null;
  const max = Math.max(hasA ? valA : 0, hasB ? valB : 0) || 1;
  const pctA = hasA ? Math.min(100, (valA / max) * 100) : 0;
  const pctB = hasB ? Math.min(100, (valB / max) * 100) : 0;
  const textA = overrideA != null ? overrideA : (hasA ? fmt(valA) : dash);
  const textB = overrideB != null ? overrideB : (hasB ? fmt(valB) : dash);
  return '<div class="cmp-metric"><div class="cmp-metric-label">' + esc(label) + '</div>' +
    '<div class="cmp-bar-row"><div class="cmp-bar-track"><div class="cmp-bar-fill a" style="width:' + pctA + '%"></div></div><div class="cmp-bar-value">' + esc(textA) + '</div></div>' +
    '<div class="cmp-bar-row"><div class="cmp-bar-track"><div class="cmp-bar-fill b" style="width:' + pctB + '%"></div></div><div class="cmp-bar-value">' + esc(textB) + '</div></div>' +
    '</div>';
}

function renderContentTitleComparisonBlock(contentA, contentB, titleA, titleB) {
  const eA = contentA ? contentA.exposure : null;
  const eB = contentB ? contentB.exposure : null;
  const rA = contentA ? contentA.rotation : null;
  const rB = contentB ? contentB.rotation : null;
  const sA = contentA ? contentA.scheduling : null;
  const sB = contentB ? contentB.scheduling : null;
  const dA = sA ? sA.duration : null;
  const dB = sB ? sB.duration : null;
  const dash = '\u2014';
  const pct = (v) => v + '%';
  const hrs = (v) => fmtHours(v);

  // Legend once at the top — position (first row = A, second row = B)
  // stays consistent through every metric below, so a single legend
  // establishes the color mapping rather than repeating it per row.
  let body = '<div class="cmp-legend"><span><span class="swatch a"></span><span class="name">' + esc(titleA) + '</span></span><span><span class="swatch b"></span><span class="name">' + esc(titleB) + '</span></span></div>';

  body += '<h4>' + esc(t('cv_exposure_title')) + '</h4>';
  body += cmpBarMetric(t('cv_airings'), eA ? eA.airings : null, eB ? eB.airings : null, (v) => String(v));
  body += cmpBarMetric(t('cv_airtime'), eA ? eA.total_minutes : null, eB ? eB.total_minutes : null, (v) => fmtMinutesLabel(v));
  body += cmpBarMetric(t('cv_channel_share'), eA && eA.channel_airtime_share_pct != null ? eA.channel_airtime_share_pct : null, eB && eB.channel_airtime_share_pct != null ? eB.channel_airtime_share_pct : null, pct);
  // Active days shown as % of the (shared) period covered — a fair
  // bar even though the raw fraction's own denominator isn't plotted
  // directly, since both titles are compared over the same period.
  body += cmpBarMetric(t('cv_active_days'), eA ? Math.round((eA.active_days / eA.total_days) * 1000) / 10 : null, eB ? Math.round((eB.active_days / eB.total_days) * 1000) / 10 : null, (v) => v + '%',
    eA ? eA.active_days + '/' + eA.total_days : undefined, eB ? eB.active_days + '/' + eB.total_days : undefined);
  if (eA || eB) {
    body += '<p class="hint" style="margin:10px 0 0;">' +
      esc(titleA) + ' : ' + (eA ? esc(tlFmtDay(Date.parse(eA.first_aired)) + ' \u2192 ' + tlFmtDay(Date.parse(eA.last_aired))) : dash) +
      ' \u00b7 ' + esc(titleB) + ' : ' + (eB ? esc(tlFmtDay(Date.parse(eB.first_aired)) + ' \u2192 ' + tlFmtDay(Date.parse(eB.last_aired))) : dash) +
      '</p>';
  }

  body += '<h4>' + esc(t('dna_card_rotation_title')) + '</h4>';
  body += cmpBarMetric(t('cv_median_rotation_interval'), rA ? rA.median_reair_hours : null, rB ? rB.median_reair_hours : null, hrs,
    !rA && eA && eA.airings === 1 ? t('cv_single_airing_note') : undefined, !rB && eB && eB.airings === 1 ? t('cv_single_airing_note') : undefined);
  body += cmpBarMetric(t('cv_shortest_gap'), rA ? rA.shortest_reair_hours : null, rB ? rB.shortest_reair_hours : null, hrs);
  body += cmpBarMetric(t('cv_longest_gap'), rA ? rA.longest_reair_hours : null, rB ? rB.longest_reair_hours : null, hrs);
  body += cmpBarMetric(t('dna_reairs_under_24h'), rA ? rA.reair_under_24h_pct : null, rB ? rB.reair_under_24h_pct : null, pct);
  body += cmpBarMetric(t('cv_cmp_reairs_under_6h'), rA ? rA.reair_under_6h_pct : null, rB ? rB.reair_under_6h_pct : null, pct);

  body += '<h4>' + esc(t('cv_scheduling_title')) + '</h4>';
  body += cmpBarMetric(t('cv_standalone_airings'), sA ? sA.standalone_pct : null, sB ? sB.standalone_pct : null, pct);
  body += cmpBarMetric(t('cv_back_to_back_airings'), sA ? sA.back_to_back_pct : null, sB ? sB.back_to_back_pct : null, pct);
  body += cmpBarMetric(t('cv_typical_duration'), dA ? dA.avg_minutes : null, dB ? dB.avg_minutes : null, (v) => v + ' min');
  if (dA || dB) {
    body += '<p class="hint" style="margin:10px 0 0;">' + esc(t('cv_cmp_duration_range')) + ' \u2014 ' +
      esc(titleA) + ' : ' + (dA ? dA.min_minutes + '\u2013' + dA.max_minutes + ' min' : dash) +
      ' \u00b7 ' + esc(titleB) + ' : ' + (dB ? dB.min_minutes + '\u2013' + dB.max_minutes + ' min' : dash) +
      '</p>';
  }

  // Dayparts side by side — reuses dnaBarRow (client/dna-view.js, same
  // concatenated script) for the same visual language as everywhere
  // else airtime-by-daypart is shown, rather than a third bespoke bar
  // style just for this one comparison.
  if (contentA && contentB && contentA.dayparts && contentB.dayparts) {
    body += '<h4>' + esc(t('cv_dayparts_title')) + '</h4>';
    body += '<div class="two-col">';
    body += '<div><div class="hint" style="margin-bottom:6px;">' + esc(titleA) + '</div>' + contentA.dayparts.map((d) => dnaBarRow(d.label, d.pct)).join('') + '</div>';
    body += '<div><div class="hint" style="margin-bottom:6px;">' + esc(titleB) + '</div>' + contentB.dayparts.map((d) => dnaBarRow(d.label, d.pct)).join('') + '</div>';
    body += '</div>';
  }

  const insights = buildContentComparisonInsights(contentA, contentB, titleA, titleB);
  if (insights.length) {
    body += '<h4>' + esc(t('cv_cmp_insights_title')) + '</h4>';
    body += insights.map((ins) =>
      '<div class="insight-item"><div class="insight-title">' + esc(ins.title) + '</div><div class="insight-body">' + ins.body + '</div></div>'
    ).join('');
  }

  if (!contentA || !contentB) {
    const missingTitle = !contentA ? titleA : titleB;
    body += '<p class="hint" style="margin-top:10px; margin-bottom:0;">' + esc(missingTitle) + ' ' + esc(t('cv_no_airing_selected_period')) + '</p>';
  }
  return '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + esc(t('cv_title_comparison_title')) + '</h3>' +
    infoIcon(t('cv_title_comparison_tooltip')) +
    '</div>' + body + '</div>';
}

async function loadContentTitleComparison(channelId, titleA, titleB) {
  const container = document.getElementById('contentResults');
  if (!container) return;
  const urlA = buildContentUrl(channelId, titleA);
  const urlB = buildContentUrl(channelId, titleB);
  if (!urlA || !urlB) return;

  container.innerHTML = '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>';
  try {
    const [resA, resB] = await Promise.all([
      fetch(urlA, { headers: authHeaders() }),
      fetch(urlB, { headers: authHeaders() }),
    ]);
    const [dataA, dataB] = await Promise.all([resA.json(), resB.json()]);
    if (!resA.ok || !resB.ok) {
      const errMsg = (!resA.ok && dataA.error) || (!resB.ok && dataB.error) || t('adload_loading_error');
      container.innerHTML = '<div class="card"><div class="empty">' + esc(errMsg) + '</div></div>';
      return;
    }
    container.innerHTML = renderContentTitleComparisonBlock(dataA.content, dataB.content, titleA, titleB);
  } catch {
    container.innerHTML = '<div class="card"><div class="empty">' + esc(t('adload_generic_network_error')) + '</div></div>';
  }
}

async function loadContentIntelligence(channelId, title) {
  const container = document.getElementById('contentResults');
  if (!container) return;
  if (!title) {
    container.innerHTML = '';
    return;
  }

  // Title-comparison mode REPLACES the normal single-title view
  // entirely — checked first, before anything else here runs.
  const compareTitleCheck = document.getElementById('contentCompareTitleCheck');
  const compareTitleSelect = document.getElementById('contentCompareTitleSelect');
  if (compareTitleCheck && compareTitleCheck.checked && compareTitleSelect && compareTitleSelect.value) {
    await loadContentTitleComparison(channelId, title, compareTitleSelect.value);
    return;
  }

  const url = buildContentUrl(channelId, title);
  if (!url) return;
  container.innerHTML = '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>';
  try {
    const trendUrl = buildContentTrendUrl(channelId, title);
    // Fetched in parallel with the main content, not chained after it
    // — sparklines are decorative, so a slow or failed trend fetch
    // shouldn't add latency to (or block) the primary view any more
    // than necessary. Wrapped in its own try/catch below so a failure
    // here never surfaces as an error for the primary request that
    // may have already succeeded.
    const [res, trendRes] = await Promise.all([
      fetch(url, { headers: authHeaders() }),
      trendUrl ? fetch(trendUrl, { headers: authHeaders() }).catch(() => null) : Promise.resolve(null),
    ]);
    const data = await res.json();
    if (!res.ok) {
      container.innerHTML = '<div class="card"><div class="empty">' + esc(data.error || t('adload_loading_error')) + '</div></div>';
      return;
    }
    let trend = null;
    if (trendRes && trendRes.ok) {
      try {
        const trendData = await trendRes.json();
        trend = trendData.trend;
      } catch {
        // sparklines are decorative — a malformed trend response just means no sparkline, not a broken page
      }
    }

    let html = renderContentIntelligenceBody(data.content, data.truncated, trend);

    const comparePeriodCheck = document.getElementById('contentComparePeriodCheck');
    if (comparePeriodCheck && comparePeriodCheck.checked && data.content) {
      const prevUrl = buildPreviousPeriodUrl(channelId, title);
      if (prevUrl) {
        try {
          const prevRes = await fetch(prevUrl, { headers: authHeaders() });
          const prevData = await prevRes.json();
          // Supplementary — a failed or non-ok second fetch shouldn't
          // blank out the primary view that already succeeded above.
          if (prevRes.ok) html += renderPeriodComparisonBlock(data.content, prevData.content);
        } catch {
          // same reasoning — swallow, primary view already rendered
        }
      }
    }

    container.innerHTML = html;
    initContentIabTagsBlock(channelId, title);
  } catch {
    container.innerHTML = '<div class="card"><div class="empty">' + esc(t('adload_generic_network_error')) + '</div></div>';
  }
}

// (Re)populates the title selector for whichever period is CURRENTLY
// selected — the actual fix for Cédric's report: this used to always
// fetch /channel-dna?range=90d regardless of the period picker,
// meaning the list never matched what "day"/"week" mode actually
// showed. Also repopulates #contentCompareTitleSelect (the second
// title, for title-vs-title comparison) with the exact same list —
// one fetch, two selectors kept in sync, rather than a second
// independent fetch for the comparison selector alone.
//
// Preserves whatever title(s) were already selected across the
// rebuild (Cédric's second report: changing the period was silently
// dropping the current selection back to "— Choisir un titre —").
// Replacing a <select>'s innerHTML does NOT keep the previous
// selection — the browser falls back to whichever option (if any)
// carries the "selected" attribute, which renderContentTitleOptions
// never sets — so the previous value is captured before rebuilding
// and restored after, defensively re-added as an option if the new
// period's title list doesn't happen to include it (same pattern
// goToContentIntelligence already uses): the title may genuinely not
// have aired in the newly-selected period, but the person is still
// allowed to look at that — an explicit "no data this period" state
// the app already renders gracefully — rather than being silently
// bumped back to blank. The restored selection's analysis is then
// reloaded for the new period, so the person sees the SAME title's
// data recomputed, not a page that went empty.
async function refreshContentTitleList(channelId) {
  const select = document.getElementById('contentTitleSelect');
  const compareSelect = document.getElementById('contentCompareTitleSelect');
  const results = document.getElementById('contentResults');
  if (!select) return;

  const previousTitle = select.value;
  const previousCompareTitle = compareSelect ? compareSelect.value : '';

  select.dataset.channelId = channelId;

  const url = buildContentTitlesUrl(channelId);
  if (!url) {
    // date input not ready yet — nothing to fetch, and nothing yet to preserve either.
    if (results) results.innerHTML = '';
    return;
  }

  select.innerHTML = '<option value="">' + esc(t('cv_loading_titles')) + '</option>';
  if (compareSelect) compareSelect.innerHTML = '<option value="">' + esc(t('cv_loading_titles')) + '</option>';
  try {
    const res = await fetch(url, { headers: authHeaders() });
    const data = await res.json();
    const titles = (res.ok && data.titles) || [];
    select.innerHTML = renderContentTitleOptions(titles);
    if (compareSelect) compareSelect.innerHTML = renderContentTitleOptions(titles);

    if (previousTitle) {
      const hasOption = Array.prototype.some.call(select.options, (o) => o.value === previousTitle);
      if (!hasOption) select.innerHTML = '<option value="' + esc(previousTitle) + '">' + esc(previousTitle) + '</option>' + select.innerHTML;
      select.value = previousTitle;
    }
    if (compareSelect && previousCompareTitle) {
      const hasCompareOption = Array.prototype.some.call(compareSelect.options, (o) => o.value === previousCompareTitle);
      if (!hasCompareOption) compareSelect.innerHTML = '<option value="' + esc(previousCompareTitle) + '">' + esc(previousCompareTitle) + '</option>' + compareSelect.innerHTML;
      compareSelect.value = previousCompareTitle;
    }
  } catch {
    select.innerHTML = '<option value="">' + esc(t('cv_titles_loading_error')) + '</option>';
    if (compareSelect) compareSelect.innerHTML = '<option value="">' + esc(t('cv_titles_loading_error')) + '</option>';
    if (results) results.innerHTML = '';
    return;
  }

  // Reload the restored selection's analysis for the new period —
  // this is what makes the preservation actually visible: the person
  // sees the SAME title's data, freshly computed for the period they
  // just picked, rather than a blank page. loadContentIntelligence
  // itself already handles delegating to the title-vs-title
  // comparison view when that checkbox is on (it reads
  // #contentCompareTitleSelect's value directly), so no separate
  // branching is needed here. Nothing to reload when nothing was
  // previously selected — a fresh tab open, not a period change.
  if (select.value) {
    await loadContentIntelligence(channelId, select.value);
  } else if (results) {
    results.innerHTML = '';
  }
}

// Orchestrates the whole Content tab from a single call site — same
// design as adload-view.js's refreshAdsTab: toggles the tab button's
// visibility (hidden until a channel is actually loaded — nothing to
// select from otherwise), (re)populates the title selector for the
// current period (refreshContentTitleList), and wires every control's
// listener exactly once (guarded by data-wired — these elements
// persist across repeated calls, only the title selector's OPTIONS
// are rebuilt each time, so re-attaching listeners every call would
// stack duplicate handlers instead of replacing one).
//
// The period-control listeners deliberately read the channel id from
// select.dataset.channelId AT THE TIME THEY FIRE, not from this
// function's own channelId parameter captured in the closure — since
// they're wired only ONCE (data-wired), a listener closing over the
// parameter would keep using whichever channel was active the very
// FIRST time this ran, silently going stale after switching channels.
// select.dataset.channelId, by contrast, is written fresh on every
// single call below, so reading it live always reflects reality.
//
// Called from the same three places that already call refreshAdsTab:
// a fresh check, picking a memorized channel, and "Actualiser".
async function refreshContentTab(channelId) {
  const tabBtn = document.getElementById('contentTabBtn');
  const select = document.getElementById('contentTitleSelect');
  const rangeSelect = document.getElementById('contentRangeSelect');
  const dateInput = document.getElementById('contentDatePick');
  const todayBtn = document.getElementById('contentTodayBtn');
  const prevPeriodBtn = document.getElementById('contentPrevPeriodBtn');
  const nextPeriodBtn = document.getElementById('contentNextPeriodBtn');
  const comparePeriodCheck = document.getElementById('contentComparePeriodCheck');
  const compareTitleCheck = document.getElementById('contentCompareTitleCheck');
  const compareTitleField = document.getElementById('contentCompareTitleField');
  const compareTitleSelect = document.getElementById('contentCompareTitleSelect');
  const results = document.getElementById('contentResults');
  const eligible = Boolean(channelId);

  if (tabBtn) {
    tabBtn.classList.toggle('hidden', !eligible);
    // The Content tab was the active one and just became ineligible
    // (e.g. switched to a channel context with no channelId at all) —
    // left as-is, it would show a stale selector behind a now-hidden,
    // unclickable tab button. Redirect to Analyse rather than leave
    // that dangling — same reasoning as refreshAdsTab's own guard.
    if (!eligible && tabBtn.classList.contains('active')) {
      activateTab('analyse');
    }
  }

  // IAB tags cache — master-only, loaded fresh for whichever channel
  // is now active. Fire-and-forget: never awaited here, since neither
  // the title list nor the tab itself should wait on it — a title's
  // own IAB block simply renders empty (renderContentIabTagsBlock's
  // own !contentIabTagsCache guard) if this hasn't resolved yet by
  // the time someone picks a title, no different in spirit from the
  // trend/comparison fetches elsewhere in this same flow that are
  // also never blocking. The channel-wide auto-map button and the
  // keyword-rules panel themselves moved to the Analyse tab
  // (dna-view.js, initIabAutoMapButton/initKeywordRulesPanel) —
  // Cédric's explicit request (2026-08-25): "les deux fonctions
  // devraient etre au niveau de l'analyse pas des programmes."
  if (eligible && IS_ADMIN) loadContentIabTagsCache(channelId);

  if (select && select.dataset.wired !== 'true') {
    select.dataset.wired = 'true';
    select.addEventListener('change', () => {
      loadContentIntelligence(select.dataset.channelId, select.value);
    });
  }

  if (dateInput && dateInput.value === '') dateInput.value = contentDefaultDate(rangeSelect ? rangeSelect.value : 'week');

  if (rangeSelect && rangeSelect.dataset.wired !== 'true') {
    rangeSelect.dataset.wired = 'true';
    if (dateInput) dateInput.classList.toggle('hidden', rangeSelect.value === '90d');
    if (todayBtn) todayBtn.classList.toggle('hidden', rangeSelect.value === '90d');
    if (prevPeriodBtn) prevPeriodBtn.classList.toggle('hidden', rangeSelect.value === '90d');
    if (nextPeriodBtn) nextPeriodBtn.classList.toggle('hidden', rangeSelect.value === '90d');
    // No meaningful "previous 90d" exists within this app's own
    // 90-day retention window — hide the checkbox entirely in that
    // mode rather than let it sit there implying a comparison that
    // can't actually be computed.
    if (comparePeriodCheck && comparePeriodCheck.parentElement) comparePeriodCheck.parentElement.classList.toggle('hidden', rangeSelect.value === '90d');
    rangeSelect.addEventListener('change', () => {
      const mode = rangeSelect.value;
      if (dateInput) {
        dateInput.classList.toggle('hidden', mode === '90d');
        // Re-snapped to the new mode's own convention (a plain date
        // for 'day', that week's Monday for 'week') rather than left
        // showing whatever the OTHER mode's value happened to be.
        if (mode !== '90d') dateInput.value = contentDefaultDate(mode);
      }
      if (todayBtn) todayBtn.classList.toggle('hidden', mode === '90d');
      if (prevPeriodBtn) prevPeriodBtn.classList.toggle('hidden', mode === '90d');
      if (nextPeriodBtn) nextPeriodBtn.classList.toggle('hidden', mode === '90d');
      if (comparePeriodCheck && comparePeriodCheck.parentElement) {
        comparePeriodCheck.parentElement.classList.toggle('hidden', mode === '90d');
        // Unchecked too when hidden — a checked-but-hidden checkbox
        // whose comparison silently stops being fetched would be a
        // confusing dangling state the person can no longer see or
        // toggle back.
        if (mode === '90d') comparePeriodCheck.checked = false;
      }
      refreshContentTitleList(select.dataset.channelId);
    });
  }

  if (dateInput && dateInput.dataset.wired !== 'true') {
    dateInput.dataset.wired = 'true';
    dateInput.addEventListener('change', () => {
      // Re-snap whatever was manually picked to that week's Monday in
      // week mode — keeps the input's own displayed value truthful
      // about the week the server will actually return, same reasoning
      // as dnaWeekStart's own change handler in dna-view.js.
      if (rangeSelect && rangeSelect.value === 'week' && dateInput.value) {
        dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
      }
      refreshContentTitleList(select.dataset.channelId);
    });
  }

  if (todayBtn && todayBtn.dataset.wired !== 'true') {
    todayBtn.dataset.wired = 'true';
    todayBtn.addEventListener('click', () => {
      if (dateInput) dateInput.value = contentDefaultDate(rangeSelect ? rangeSelect.value : 'week');
      refreshContentTitleList(select.dataset.channelId);
    });
  }

  // Shifts the date/week picker by whole units of whatever the
  // CURRENT mode is (1 day in "day" mode, 7 days — one full week — in
  // "week" mode) — always relative to whatever is currently in the
  // input, so repeated clicks walk continuously rather than always
  // jumping relative to today. Cédric's explicit request: the raw
  // date input alone technically already supported picking a future
  // date directly, but wasn't discoverable as a way to navigate
  // forward/backward through the channel's own known EPG history
  // (which can extend 7-14 days ahead in a real feed, not just to
  // today).
  function shiftContentPeriod(deltaUnits) {
    if (!dateInput || !dateInput.value) return;
    const mode = rangeSelect ? rangeSelect.value : 'week';
    const deltaDays = mode === 'day' ? deltaUnits : deltaUnits * 7;
    const current = new Date(dateInput.value + 'T00:00:00Z');
    const shifted = new Date(current.getTime() + deltaDays * 24 * 60 * 60 * 1000);
    dateInput.value = mode === 'week' ? snapToMondayIso(shifted) : shifted.toISOString().slice(0, 10);
    refreshContentTitleList(select.dataset.channelId);
  }

  if (prevPeriodBtn && prevPeriodBtn.dataset.wired !== 'true') {
    prevPeriodBtn.dataset.wired = 'true';
    prevPeriodBtn.addEventListener('click', () => shiftContentPeriod(-1));
  }
  if (nextPeriodBtn && nextPeriodBtn.dataset.wired !== 'true') {
    nextPeriodBtn.dataset.wired = 'true';
    nextPeriodBtn.addEventListener('click', () => shiftContentPeriod(1));
  }

  if (comparePeriodCheck && comparePeriodCheck.dataset.wired !== 'true') {
    comparePeriodCheck.dataset.wired = 'true';
    comparePeriodCheck.addEventListener('change', () => {
      if (select && select.value) loadContentIntelligence(select.dataset.channelId, select.value);
    });
  }

  if (compareTitleCheck && compareTitleCheck.dataset.wired !== 'true') {
    compareTitleCheck.dataset.wired = 'true';
    compareTitleCheck.addEventListener('change', () => {
      if (compareTitleField) compareTitleField.classList.toggle('hidden', !compareTitleCheck.checked);
      if (select && select.value) loadContentIntelligence(select.dataset.channelId, select.value);
    });
  }

  if (compareTitleSelect && compareTitleSelect.dataset.wired !== 'true') {
    compareTitleSelect.dataset.wired = 'true';
    compareTitleSelect.addEventListener('change', () => {
      if (compareTitleCheck && compareTitleCheck.checked && select && select.value) {
        loadContentIntelligence(select.dataset.channelId, select.value);
      }
    });
  }

  if (!eligible) {
    if (select) {
      select.innerHTML = '<option value="">\u2014 ' + esc(t('cv_choose_a_title')) + ' \u2014</option>';
      select.dataset.channelId = '';
    }
    if (results) results.innerHTML = '';
    return;
  }

  await refreshContentTitleList(channelId);
}

// The second entry point: a title clicked in DNA's "Programmes les
// plus rediffusés" list switches to the Content tab AND pre-selects
// that exact title. Global (window.*) rather than addEventListener,
// same reason as dna-view.js's own window.toggleRepeatedItem — an
// inline onclick="..." attribute survives an innerHTML replacement
// that a previously-attached listener would not.
window.goToContentIntelligence = async function (btn) {
  const title = btn.dataset.title;
  const channelId = btn.dataset.channelId;
  if (!title || !channelId) return;
  activateTab('content');

  const select = document.getElementById('contentTitleSelect');
  if (select) {
    // The title SHOULD already be an option if the tab's current
    // period actually includes this title's airing(s) — but DNA's own
    // scope (current check / week / 90d) can differ from whatever
    // period is set here, so it isn't guaranteed. Defensive: add it
    // rather than silently failing to select anything if the two
    // periods happened to disagree.
    const hasOption = Array.prototype.some.call(select.options, (o) => o.value === title);
    if (!hasOption) {
      select.innerHTML = '<option value="' + esc(title) + '">' + esc(title) + '</option>' + select.innerHTML;
    }
    select.value = title;
    select.dataset.channelId = channelId;
  }

  // The period selector keeps whatever it was already set to (don't
  // reset someone's current "day"/"90d" choice just because they
  // clicked a different title) — buildContentUrl reads it fresh at
  // fetch time regardless.
  await loadContentIntelligence(channelId, title);
};
`;
