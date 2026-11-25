// Generated as a plain JS source file (unlike channels.js/doctor-run.js,
// which are generated via scripts/generate-frontend-modules.mjs) —
// same posture as adload-view.js/stream-view.js/content-view.js: a
// real template-literal export, edited directly.

export const MONETIZATION_VIEW_JS = `
// monetization-view.js — "Monétisation" tab: import a per-platform
// revenue spreadsheet (a partner's own export — Rakuten via Patrick
// Spica Productions is the first real one, 2026-09-25) and show the
// resulting revenue summary for a channel.
//
// This is REVENUE data (money actually generated), a genuinely
// separate concern from the Ad Load Profile (adload-view.js —
// scheduled/structural avail inventory, never revenue, see that
// file's own header). The two are complementary, not overlapping: Ad
// Load says how much inventory exists, this says how much of it
// actually monetized. No OKAST-only gating here either, unlike Ad
// Load — see refreshMonetizationTab at the bottom.
//
// Cédric, 2026-09-25: "il faut referencer cela comme la monetisation
// sur Rakuten [...] on aura d'autres plateformes potentiellement, donc
// il faudra a un moment que cela soit un selecteur de plateforme" —
// platform is a first-class dimension here, chosen explicitly by the
// person at import time (never guessed from the file's own shape,
// since different partners can report the same platform and the same
// partner can report several) and filterable afterward via a second
// selector once more than one platform has data for a channel.
//
// XLSX parsing happens entirely client-side via SheetJS (window.XLSX,
// loaded in markup/shell.js's <head>) — the Worker itself only ever
// receives already-normalized JSON rows, never raw spreadsheet bytes.
// Bundling a full xlsx-parsing library into the Worker just for an
// occasional monthly import would be a permanent tax on every request
// this app serves; parsing in the browser, where the library is
// already loaded on demand by the browser's own cache, has no such cost.

// Known platform ids/labels — MUST mirror lib/monetization.js's own
// PLATFORM_LABELS exactly (duplicated here rather than fetched, since
// this needs to populate a <select> before any network round trip
// happens; the server is still the source of truth for which
// normalizer actually exists for a given id — an unimplemented one
// simply returns a clear "not recognized yet" error on import, handled
// like any other import error below).
const MONETIZATION_PLATFORM_LABELS = {
  rakuten: 'Rakuten',
  pluto_tv: 'Pluto TV',
  samsung_tv_plus: 'Samsung TV Plus',
  xiaomi: 'Xiaomi',
  tcl: 'TCL',
  other: 'Autre',
};

function monetizationPlatformLabel(id, labelsFromServer) {
  return (labelsFromServer && labelsFromServer[id]) || MONETIZATION_PLATFORM_LABELS[id] || id;
}

// ISO-ish currency code (as stats.currency now carries it, see
// lib/monetization.js's own computeMonetizationStats) -> the display
// symbol/label the KPIs, chart and calendar actually show. Cédric,
// 2026-09-25: "le graphique n'a pas de legende ni d'unités (on ne sait
// pas que c'est en euros)" — the fix isn't just showing SOME symbol
// everywhere, it's showing the REAL one the imported file said, rather
// than the '€' this used to hardcode regardless of what was imported.
// Falls back to the raw code itself (e.g. 'CHF') for a currency with
// no short symbol of its own, rather than inventing one.
const MONETIZATION_CURRENCY_SYMBOLS = { EUR: '€', USD: '$', GBP: '£', JPY: '¥' };
function monetizationCurrencySymbol(code) {
  if (!code) return '€';
  return MONETIZATION_CURRENCY_SYMBOLS[code] || code;
}

// ---------------------------------------------------------------------
// Trend chart — one line (net revenue/day). Cédric, 2026-09-25: "le
// graphique n'a pas de legende ni d'unités [...] Ajoute un hover sur
// chaque point avec la valeur et unité correcte" — axis min/max and
// the center label now carry the real currency, and every point gets a
// hover tooltip (same mechanic as adLoadTrendChart/adLoadTooltipHtml
// in adload-view.js: a larger invisible hit-circle per point, an
// absolutely-positioned tooltip div following the cursor). Still no
// windowed navigation, unlike Ad Load's own chart — a monetization
// report stays day-granularity and arrives monthly, nowhere near the
// hundreds of hourly points that justified navigation there.
// ---------------------------------------------------------------------
function monetizationTrendChart(series, currencySymbol) {
  if (!series || series.length < 2) return '';
  const W = 600, H = 140, padL = 40, padR = 10, padT = 10, padB = 20;
  const values = series.map((s) => s.net_revenue);
  const minV = Math.min(0, ...values);
  const maxV = Math.max(...values) || 1;
  const spanV = maxV - minV || 1;
  const innerW = W - padL - padR, innerH = H - padT - padB;

  const points = series.map((s, i) => ({
    x: padL + (i / (series.length - 1)) * innerW,
    y: padT + innerH - ((s.net_revenue - minV) / spanV) * innerH,
    i,
  }));

  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none">';
  svg += '<line x1="' + padL + '" y1="' + (padT + innerH) + '" x2="' + (W - padR) + '" y2="' + (padT + innerH) + '" stroke="var(--line)" stroke-width="1"/>';
  svg += '<text x="2" y="' + (padT + 4) + '" fill="var(--gray)" style="font-family:Outfit,sans-serif; font-size:9px;">' + esc(maxV.toFixed(2)) + ' ' + esc(currencySymbol) + '</text>';
  svg += '<text x="2" y="' + (padT + innerH + 4) + '" fill="var(--gray)" style="font-family:Outfit,sans-serif; font-size:9px;">' + esc(minV.toFixed(2)) + ' ' + esc(currencySymbol) + '</text>';
  svg += '<polyline points="' + points.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
  for (const p of points) {
    svg += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="2.5" fill="var(--accent)"/>';
    svg += '<circle class="ad-load-trend-hit" data-idx="' + p.i + '" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="9" fill="transparent"/>';
  }
  svg += '</svg>';

  let html = '<div class="ad-load-trend" id="monetizationTrendContainer">' + svg;
  html += '<div class="ad-load-trend-tooltip hidden" id="monetizationTrendTooltip"></div>';
  html += '</div>';
  html += '<div class="ad-load-trend-labels"><span>' + esc(formatLocalizedShortDate(series[0].date)) + '</span><span>' + t('monetization_net_revenue_per_day') + ' (' + esc(currencySymbol) + ')</span><span>' + esc(formatLocalizedShortDate(series[series.length - 1].date)) + '</span></div>';
  return html;
}

// Tooltip content for one trend-chart point — date + that day's net
// revenue with its real unit, same "date first, value with unit"
// shape as adLoadTooltipHtml's own tooltip. Cédric, 2026-09-25: "Les
// dates affcihées sur le hover dans le graph ne suivant pas la bonne
// langue" (was a raw unformatted ISO string, e.g. "2026-08-20", never
// localized at all) "ajoute au passge le jour (lundi, mardi...) devant
// la date" — formatLocalizedDateWithWeekday (client/utils.js) covers
// both in one call: the active locale's day/month order AND the full
// weekday name, with year since a single hovered point has no other
// visible cue for which year it falls in.
function monetizationTrendTooltipHtml(s, currencySymbol) {
  return '<div class="ad-load-trend-tooltip-date">' + esc(formatLocalizedDateWithWeekday(s.date, true)) + '</div>' +
    '<div>' + t('monetization_tooltip_net_revenue_label') + ' ' + s.net_revenue.toFixed(2) + ' ' + esc(currencySymbol) + '</div>';
}

// (Re)binds hover listeners on every point's hit-circle every time the
// trend chart is (re)inserted — same reasoning/positioning approach as
// adload-view.js's own bindAdLoadTrendHover: coordinates come from the
// real mouse event relative to the container, never the SVG's own
// viewBox space. Distinct container/tooltip ids from Ad Load's own
// (monetizationTrend* vs adLoadTrend*) since both tabs' markup can
// exist in the DOM at once.
function initMonetizationTrendHover(series, currencySymbol) {
  const container = document.getElementById('monetizationTrendContainer');
  const tooltip = document.getElementById('monetizationTrendTooltip');
  if (!container || !tooltip || typeof container.querySelectorAll !== 'function') return;
  container.querySelectorAll('.ad-load-trend-hit').forEach((dot) => {
    const idx = Number(dot.dataset.idx);
    const s = series[idx];
    if (!s) return;
    const show = (evt) => {
      const rect = container.getBoundingClientRect();
      tooltip.innerHTML = monetizationTrendTooltipHtml(s, currencySymbol);
      tooltip.classList.remove('hidden');
      tooltip.style.left = (evt.clientX - rect.left + 10) + 'px';
      tooltip.style.top = (evt.clientY - rect.top + 10) + 'px';
    };
    dot.addEventListener('mousemove', show);
    dot.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
  });
}

// ---------------------------------------------------------------------
// Daily revenue calendar — Cédric, 2026-09-25, three passes:
// 1) first version: "il nous faut illustrer le volume d'argent genere
//    par jour, en reutilisant la mecanique des maps" — a whole-period
//    grid (columns=weeks, rows=weekday), reusing .hm-cell/.hm-detail.
// 2) seeing it live: "tu devais utiliser le meme composant qu'i
//    affcihe un point, comme ttes les autres heatmap" — read (after
//    his own follow-up answers) as wanting the other heatmaps' real
//    week-by-week navigator, not just their CSS classes. Rebuilt as a
//    single navigable week.
// 3) immediately after seeing THAT: "tu as fait n'importe quoi sur la
//    heatmap monetisation!! je veux le composant heatmap avec en X les
//    jours du lundi au dimanche, en y les dates, et la couleur suivant
//    le revenu." — an explicit, concrete spec, no more guessing:
//    columns (X) = Monday..Sunday (fixed, 7), rows (Y) = one per
//    calendar week of the WHOLE imported period, each labeled by its
//    own date, color = revenue. Built exactly that — back to a
//    whole-period grid like pass 1, but correctly oriented (weekday
//    across the top, not down the side) and with a real per-cell
//    click-to-detail, still on the shared .hm-cell/.hm-detail/
//    .hm-legend classes and HM_RAMPS.revenue ramp. Row/date labels use
//    formatLocalizedShortDate (utils.js) rather than a hand-rolled
//    day/month order, per Cédric's separate, broader request the same
//    day: "les dates doivent suivre le format selon la langue".
// ---------------------------------------------------------------------
const MON_CAL_DAY_LABELS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

function monRevenueColorFor(v, maxV) {
  if (v == null) return 'var(--line)';
  if (!maxV) return HM_RAMPS.revenue[0];
  const pct = Math.min(100, Math.round((v / maxV) * 100));
  const idx = Math.min(HM_RAMPS.revenue.length - 1, Math.floor((pct / 101) * HM_RAMPS.revenue.length));
  return HM_RAMPS.revenue[idx];
}

// Card markup — title + info icon, the .hm-legend, then the grid
// container and the detail line below it. No week navigator this
// time: the whole imported period is shown at once, as rows.
function monetizationRevenueCalendarCardHtml() {
  let html = '<div style="margin-top:16px;">';
  html += '<div class="widget-header" style="margin-bottom:8px;"><h3 style="margin:0; font-size:15px;">' + esc(t('monetization_daily_calendar_title')) + '</h3>' +
    infoIcon(t('monetization_daily_calendar_tooltip')) + '</div>';
  html += '<div class="hm-legend">' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:var(--line);"></span>' + t('monetization_cal_legend_no_data') + '</span>' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:' + HM_RAMPS.revenue[0] + ';"></span>' + t('monetization_cal_legend_low') + '</span>' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:' + HM_RAMPS.revenue[HM_RAMPS.revenue.length - 1] + ';"></span>' + t('monetization_cal_legend_high') + '</span>' +
    '</div>';
  html += '<div id="monCalGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="monCalDetail">' + t('monetization_cal_detail_placeholder') + '</div>';
  html += '</div>';
  return html;
}

// One header row (weekday names, X axis) then one .hm-row-7 per
// calendar week covering the imported period (Y axis, oldest week
// first — same left-to-right/top-to-bottom chronological convention as
// the trend chart above it), snapped to the Monday on/before the first
// imported day and the Sunday on/after the last one so a partial week
// at either end still draws as a full 7-day row.
function monCalRenderGrid(dailySeries, currencySymbol) {
  const grid = document.getElementById('monCalGrid');
  if (!grid) return;
  const byDate = new Map(dailySeries.map((s) => [s.date, s.net_revenue]));
  const maxV = Math.max(0, ...dailySeries.map((s) => s.net_revenue));

  const first = new Date(dailySeries[0].date + 'T00:00:00Z');
  const last = new Date(dailySeries[dailySeries.length - 1].date + 'T00:00:00Z');
  const firstDow = (first.getUTCDay() + 6) % 7; // 0=Monday
  const lastDow = (last.getUTCDay() + 6) % 7;
  const firstMondayMs = first.getTime() - firstDow * 86400000;
  const lastSundayMs = last.getTime() + (6 - lastDow) * 86400000;
  const weekCount = Math.round((lastSundayMs - firstMondayMs) / 86400000 + 1) / 7;

  let html = '<div class="hm-hours-7"><div></div>';
  for (let d = 0; d < 7; d++) {
    html += '<div class="hm-hour-label">' + MON_CAL_DAY_LABELS[d] + '</div>';
  }
  html += '</div>';

  for (let w = 0; w < weekCount; w++) {
    const weekStartMs = firstMondayMs + w * 7 * 86400000;
    html += '<div class="hm-row-7">';
    html += '<div class="hm-day-label">' + esc(formatLocalizedShortDate(new Date(weekStartMs))) + '</div>';
    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(weekStartMs + d * 86400000);
      const iso = cellDate.toISOString().slice(0, 10);
      const v = byDate.has(iso) ? byDate.get(iso) : null;
      const label = v == null ? t('monetization_cal_no_data') : v.toFixed(2) + ' ' + currencySymbol;
      html += '<button type="button" class="hm-cell" style="background:' + monRevenueColorFor(v, maxV) + '" data-date="' + iso + '" data-value="' + (v == null ? '' : v) + '" title="' + esc(formatLocalizedShortDate(cellDate, true)) + ' : ' + esc(label) + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  const detail = document.getElementById('monCalDetail');
  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      if (!detail) return;
      const iso = cell.dataset.date;
      const raw = cell.dataset.value;
      // Cédric, 2026-09-25: "PAreil si je click sur une case des
      // heatmaps, corrige le format de date et ajoute le nom du jour" —
      // same weekday-name addition as the trend-chart hover tooltip
      // above, via the same shared helper.
      const dateLabel = formatLocalizedDateWithWeekday(iso, true);
      detail.textContent = raw === ''
        ? dateLabel + ' \\u2014 ' + t('monetization_cal_no_data')
        : dateLabel + ' \\u2014 ' + Number(raw).toFixed(2) + ' ' + currencySymbol;
    });
  });
}

function initMonetizationRevenueCalendar(dailySeries, currencySymbol) {
  if (!dailySeries || dailySeries.length < 2) return;
  monCalRenderGrid(dailySeries, currencySymbol);
}

// ---------------------------------------------------------------------
// Device breakdown table — reuses the existing generic .rule-table
// styling (content-view.js's own comparison tables) rather than
// inventing new table CSS for what is structurally the same kind of
// widget: a short, sorted list of rows with a numeric column.
// ---------------------------------------------------------------------
function monetizationDeviceTableHtml(byDevice, currencySymbol) {
  if (!byDevice || !byDevice.length) return '';
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr>' +
    '<th>' + esc(t('monetization_device_col')) + '</th>' +
    '<th>' + esc(t('monetization_plays_col')) + '</th>' +
    '<th>' + esc(t('monetization_impressions_col')) + '</th>' +
    '<th>' + esc(t('monetization_net_revenue_col')) + ' (' + esc(currencySymbol) + ')</th>' +
    '<th>' + esc(t('monetization_share_col')) + '</th>' +
    '</tr></thead><tbody>';
  for (const d of byDevice) {
    html += '<tr><td>' + esc(d.device_type) + '</td><td>' + d.plays.toLocaleString() + '</td><td>' + d.impressions.toLocaleString() + '</td><td>' + d.net_revenue.toFixed(2) + '</td><td>' + d.share_pct.toFixed(1) + '%</td></tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function monetizationStatsBody(stats) {
  if (!stats) return '<div class="empty">' + t('monetization_empty_no_data') + '</div>';
  // stats.currency is the real code the imported file itself carried
  // (lib/monetization.js's computeMonetizationStats), never a hardcoded
  // guess — see monetizationCurrencySymbol's own header comment.
  const cur = monetizationCurrencySymbol(stats.currency);

  let html = '<div class="kpi-row">';
  html += kpiCard(t('monetization_kpi_net_revenue'), stats.totals.net_revenue.toFixed(2) + ' ' + cur, '', t('monetization_kpi_net_revenue_tooltip'));
  html += kpiCard(t('monetization_kpi_gross_revenue'), stats.totals.gross_revenue.toFixed(2) + ' ' + cur, '', t('monetization_kpi_gross_revenue_tooltip'));
  html += kpiCard(t('monetization_kpi_plays'), stats.totals.plays.toLocaleString(), '', t('monetization_kpi_plays_tooltip'));
  html += kpiCard(t('monetization_kpi_impressions'), stats.totals.impressions.toLocaleString(), '', t('monetization_kpi_impressions_tooltip'));
  html += kpiCard(t('monetization_kpi_rpm'), stats.rpm_net != null ? stats.rpm_net.toFixed(2) + ' ' + cur : '—', '', t('monetization_kpi_rpm_tooltip'));
  html += '</div>';

  html += monetizationTrendChart(stats.daily_series, cur);

  html += '<div class="hint" style="margin-top:10px;">' + t('monetization_imported_period') + ' ' + esc(stats.period.start) + ' → ' + esc(stats.period.end) +
    ' (' + stats.period.days + ' ' + t('adload_day_word') + (stats.period.days > 1 ? 's' : '') + ')' +
    (stats.currency_mixed ? ' — ' + t('monetization_currency_mixed_hint') : '') + '</div>';

  if (stats.daily_series && stats.daily_series.length > 1) {
    html += monetizationRevenueCalendarCardHtml();
  }

  if (stats.by_device && stats.by_device.length > 1) {
    // Cédric, 2026-09-25 : "affiche la repartition par device dans une
    // collapsable fermeé par defaut" — native <details> (no "open"
    // attribute -> closed by default), same disclosure-triangle pattern
    // already used for the raw pivot sample (doctor-run.js's
    // "details.raw") and the SCTE-35 event rows (stream-view.js's
    // "stream-track-scte-details"), rather than a bespoke show/hide
    // toggle: no JS wiring needed, the browser handles open/close state.
    html += '<details class="mon-device-details"><summary>' + esc(t('monetization_by_device_title')) + '</summary>';
    html += monetizationDeviceTableHtml(stats.by_device, cur);
    html += '</details>';
  }

  return html;
}

// Consolidates every place that (re)inserts monetizationStatsBody's
// HTML into #monetizationBody — monetizationRefresh and initMonetization's
// own import-success handler both used to do this inline and neither
// wired the trend hover or the calendar's click-to-detail, since those
// didn't exist yet. One function now, so neither call site can forget
// either wiring step again.
function renderMonetizationBody(stats) {
  const body = document.getElementById('monetizationBody');
  if (!body) return;
  body.innerHTML = monetizationStatsBody(stats);
  if (stats) {
    const cur = monetizationCurrencySymbol(stats.currency);
    initMonetizationTrendHover(stats.daily_series, cur);
    initMonetizationRevenueCalendar(stats.daily_series, cur);
  }
}

// ---------------------------------------------------------------------
// Platform selectors — one to pick WHICH platform a freshly-uploaded
// file belongs to (always offers every known platform, since the very
// first import for a channel has nothing imported yet), and one
// to pick which already-imported platform(s) to VIEW (only ever offers
// platforms this channel actually has data for, plus "Toutes
// plateformes" once there's more than one — no dead options).
// ---------------------------------------------------------------------
function monetizationImportPlatformOptionsHtml() {
  return Object.keys(MONETIZATION_PLATFORM_LABELS)
    .map((id) => '<option value="' + esc(id) + '">' + esc(MONETIZATION_PLATFORM_LABELS[id]) + '</option>')
    .join('');
}

function monetizationViewPlatformOptionsHtml(platforms, labels, current) {
  let html = '';
  if (platforms.length > 1) {
    html += '<option value="all"' + (current === 'all' ? ' selected' : '') + '>' + esc(t('monetization_all_platforms')) + '</option>';
  }
  for (const p of platforms) {
    html += '<option value="' + esc(p) + '"' + (current === p ? ' selected' : '') + '>' + esc(monetizationPlatformLabel(p, labels)) + '</option>';
  }
  return html;
}

// ---------------------------------------------------------------------
// SSAI heatmap (Broadpeak) — Cédric, 2026-09-25: "on peut raffiner
// notre heatmap et redescendre à l'heure plutôt que la journée" for
// channels OKAST has direct Broadpeak SSAI access to (Adrenaline/SPICA
// first — see models/sources.js's broadpeakServiceId). REAL ad
// insertions/impressions, hour by hour — a genuinely different,
// complementary data source from the daily revenue calendar just above
// (which is stuck at day granularity for lack of any hourly data from
// Rakuten or any other partner's own report). Most channels simply
// don't have this access at all — GET /channel-ssai-heatmap reports
// that as ssai_configured:false, a normal state this card renders as a
// short explanatory line, never as an error or a big empty grid.
//
// Same hm-grid/HM_RAMPS mechanics as the Analyse tab's own weekly
// heatmap (client/heatmap.js) and the Ad Load tab's fill-rate heatmap
// (client/adload-view.js) — genuinely the third card built on that
// same day×hour grid CSS, just reading two different real series
// (insertions/impressions) instead of a single 0-100 percentage.
// HM_RAMPS itself lives in heatmap.js, concatenated AFTER this file in
// the bundle (frontend/index.js) — safe to reference here anyway,
// exactly like this file's own monRevenueColorFor already does
// (HM_RAMPS.revenue), since every top-level const in the concatenated
// script is fully assigned by the time any of these functions is
// actually CALLED (tab activation, always after the whole script has
// run once).
//
// Cédric, 2026-09-25: "on a un selecteur qui propose de voir soit
// l'insertion, soit l'impression. Ca serait mieux que chaque case
// affiche cela sous la forme d'un carré coupé en deux selon la
// diagonale: partie haute colorée par insertion, la partie basse par
// impression. un clic sur ce carré donne en details les chiffres
// insertions, impressions, et le ratio donc de render rate" — replaces
// the single-metric select (one metric visible at a time) with both
// metrics always visible per cell, so the drop-off between the two
// (the whole point of "render rate") is directly visible as a
// lighter-vs-darker split rather than something you'd have to toggle
// back and forth to compare.

function ssaiHmDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

// Pale -> deep ramp reused from HM_RAMPS.ssai (added to client/heatmap.js's
// own ramp table) — null (no Broadpeak point for this exact hour, see
// buildSsaiHeatmap's own header, lib/ssai-heatmap.js) renders as the
// same neutral grey every other heatmap in this app uses for "no data",
// never a fake zero.
function ssaiHmScale(values) {
  const pos = values.filter((v) => typeof v === 'number' && v > 0);
  if (!pos.length) return { min: 0, max: 0 };
  return { min: Math.min(...pos), max: Math.max(...pos) };
}

// 2026-10-08 (v1.9.99) : echelle LOGARITHMIQUE entre la plus petite valeur
// non nulle et le maximum de la semaine. Lineaire puis racine carree
// laissaient encore un pic (ex. 3 000 pour une moyenne de 10) ecraser
// presque toute la grille dans 1-2 teintes. 0 reel = teinte la plus pale
// uniquement ; null = gris "pas de donnee".
function ssaiHmColorFor(v, scale) {
  if (v == null) return 'var(--line)';
  const ramp = HM_RAMPS.ssai;
  if (!scale || !scale.max || v <= 0) return ramp[0];
  const span = Math.log(scale.max / scale.min);
  const frac = span > 0 ? Math.log(v / scale.min) / span : 1;
  const idx = 1 + Math.floor(Math.max(0, Math.min(1, frac)) * (ramp.length - 2));
  return ramp[Math.min(ramp.length - 1, idx)];
}

// v / v0 as a real percentage, or null when there's genuinely nothing
// to divide by (either value missing, or 0 insertions — a real state,
// not an error: Broadpeak simply recorded no insertion attempt at all
// that hour, so "how much of it rendered" has no meaningful answer).
function ssaiHmRenderRatePct(insertions, impressions) {
  if (insertions == null || impressions == null || insertions === 0) return null;
  return (impressions / insertions) * 100;
}

// Session-only current SSAI heatmap platform selection — same "reset
// naturally via the fallback check in ssaiHeatmapRefresh, not
// explicitly per channel load" posture as monetizationCurrentPlatform
// just below. A DIFFERENT axis entirely from that one: this picks a
// Broadpeak DISTRIBUTION platform (Rakuten TV, Xiaomi TV+, TCL, Plex...
// — models/sources.js's broadpeakServices), never an imported REVENUE
// report source — same underlying "platform" word, unrelated concepts.
let ssaiHmCurrentPlatform = 'all';

function ssaiHmPlatformOptionsHtml(platforms, current) {
  let html = '<option value="all">' + esc(t('ssai_hm_platform_all')) + '</option>';
  html += platforms.map((p) => (
    '<option value="' + esc(p || '') + '"' + (p === current ? ' selected' : '') + '>' + esc(p || t('ssai_hm_platform_unnamed')) + '</option>'
  )).join('');
  return html;
}

function ssaiHeatmapCardHtml() {
  let html = '<div class="card" id="ssaiHeatmapCard" style="margin-top:16px;">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + esc(t('ssai_hm_title')) + '</h3>' + infoIcon(t('ssai_hm_tooltip')) + '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;" id="ssaiHmControls">';
  html += '<select id="ssaiHmViewSelect" class="hidden"><option value="split">' + esc(t('ssai_hm_metric_split')) + '</option><option value="perbreak">' + esc(t('ssai_hm_metric_perbreak')) + '</option></select>';
  html += '<select id="ssaiHmPlatformSelect" class="hidden"></select>';
  html += '<button type="button" class="icon-btn" id="ssaiHmPrevWeekBtn" title="' + esc(t('hm_prev_week_title')) + '">← ' + esc(t('week')) + '</button>';
  html += '<input type="date" id="ssaiHmWeekStart" value="' + ssaiHmDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="ssaiHmNextWeekBtn" title="' + esc(t('hm_next_week_title')) + '">' + esc(t('week')) + ' →</button>';
  html += '<button type="button" class="icon-btn" id="ssaiHmTodayBtn" title="' + esc(t('hm_back_to_week_title')) + '">' + esc(t('today')) + '</button>';
  html += '</div></div>';
  html += '<p class="hint" id="ssaiHmHint" style="margin-bottom:10px;"></p>';
  html += '<div style="margin-bottom:8px;"><button type="button" class="icon-btn" id="ssaiHmDiagBtn" title="' + esc(t('ssai_hm_diag_title')) + '">' + esc(t('ssai_hm_diag_btn')) + '</button></div>';
  html += '<div id="ssaiHmDiag" class="hidden" style="font-size:12px; margin-bottom:10px; overflow-x:auto;"></div>';
  html += '<div id="ssaiHmTotals" style="font-size:13px; margin-bottom:8px;"></div>';
  html += '<div id="ssaiHmPerBreakChart"></div>';
  html += '<div id="ssaiHmGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="ssaiHmDetail">' + esc(t('hm_detail_placeholder')) + '</div>';
  html += '</div>';
  return html;
}

// Impressions par coupure (2026-09-30, mockup A1) — troisieme metrique
// de la heatmap SSAI : impressions de l'heure / coupures de l'heure,
// calculees cote serveur (lib/ssai-heatmap.js, computeImpressionsPerBreak).
// Corrige le biais "une heure tres chargee produit mecaniquement plus
// d'impressions" : on lit la presence moyenne du public a chaque coupure.
let ssaiHmMetric = 'split';
let ssaiHmLastData = null;

function ssaiHmFmt(v) {
  return v == null ? '\\u2014' : String(v).replace('.', ',');
}

// Heure locale de Paris pour une heure UTC donnee, a la date du debut de
// semaine affichee (gere l'heure d'ete). Purement indicatif (axe).
function ssaiHmParisHour(weekStartIso, hDisplay) {
  const h = (((hDisplay - tzHourShift()) % 24) + 24) % 24; // heure affichee -> heure UTC
  try {
    const base = new Date(weekStartIso + 'T00:00:00Z');
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), h));
    const part = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Paris' }).formatToParts(d).find((x) => x.type === 'hour');
    return Number(part.value) % 24;
  } catch {
    return h;
  }
}

function ssaiHmPerBreakChartHtml(pb, weekStartIso) {
  const hourly = pb.hourly;
  const vals = hourly.filter((v) => v != null);
  if (!vals.length || pb.overall == null) return '';
  const H = 150;
  const maxV = Math.max(...vals, pb.overall) * 1.12;
  const px = (v) => Math.max(2, Math.round((v / maxV) * H));
  const top3 = vals.slice().sort((a, b) => b - a).slice(0, 3);
  let bars = '';
  let axis = '';
  for (let h = 0; h < 24; h++) {
    const v = hourly[h];
    const label = v != null && top3.includes(v) ? '<div style="font-size:10px; text-align:center; height:14px; white-space:nowrap;">' + esc(ssaiHmFmt(v)) + '</div>' : '<div style="height:14px;"></div>';
    const bar = v == null
      ? '<div style="height:2px; background:var(--line);"></div>'
      : '<div title="' + esc(h + 'h ' + tzLabel() + ' : ' + ssaiHmFmt(v) + ' ' + t('ssai_hm_perbreak_unit')) + '" style="height:' + px(v) + 'px; background:' + (v >= pb.overall ? 'var(--green)' : 'var(--gray)') + '; border-radius:3px 3px 0 0;"></div>';
    bars += '<div style="flex:1 1 0; display:flex; flex-direction:column; justify-content:flex-end; height:' + (H + 14) + 'px;">' + label + bar + '</div>';
    axis += '<div style="flex:1 1 0; font-size:10px; color:var(--gray); line-height:1.2;">' + (h % 2 === 0 ? h + 'h<br><span style="color:var(--amber);">' + ssaiHmParisHour(weekStartIso, h) + 'h</span>' : '') + '</div>';
  }
  const avgBottom = 34 + px(pb.overall);
  let html = '<div style="margin:6px 0 14px;">';
  html += '<div style="font-size:13px; margin-bottom:6px;"><strong>' + esc(t('ssai_hm_perbreak_title')) + '</strong> \\u00b7 ' + esc(t('ssai_hm_perbreak_avg')) + ' <strong>' + esc(ssaiHmFmt(pb.overall)) + '</strong></div>';
  html += '<div style="position:relative; padding-left:0;">';
  html += '<div style="position:absolute; left:0; right:0; bottom:' + avgBottom + 'px; border-top:1.5px dashed var(--amber); pointer-events:none;"></div>';
  html += '<div style="display:flex; gap:4px; align-items:flex-end; border-bottom:1px solid var(--line);">' + bars + '</div>';
  html += '<div style="display:flex; gap:4px; margin-top:6px;">' + axis + '</div>';
  html += '</div>';
  html += '<div style="display:flex; gap:16px; flex-wrap:wrap; font-size:12px; color:var(--gray); margin-top:8px;">' +
    '<span><span style="display:inline-block; width:10px; height:10px; background:var(--green); border-radius:2px; margin-right:6px;"></span>' + esc(t('ssai_hm_perbreak_above')) + '</span>' +
    '<span><span style="display:inline-block; width:10px; height:10px; background:var(--gray); border-radius:2px; margin-right:6px;"></span>' + esc(t('ssai_hm_perbreak_below')) + '</span>' +
    '<span>' + tzLabel() + ' \\u00b7 <span style="color:var(--amber);">Paris</span></span></div>';
  html += '</div>';
  return html;
}

function ssaiHmRenderPerBreakGrid(data) {
  const grid = document.getElementById('ssaiHmGrid');
  const pb = data.per_break;
  const heatmap = data.heatmap;
  const maxV = ssaiHmScale(pb.grid.flat());
  let html = '<div class="hm-hours"><div></div>';
  for (let h = 0; h < 24; h++) html += '<div class="hm-hour-label">' + (h % 3 === 0 ? h : '') + '</div>';
  html += '</div>';
  for (let d = 0; d < 7; d++) {
    html += '<div class="hm-row"><div class="hm-day-label">' + esc(heatmap.days[d]) + '</div>';
    for (let h = 0; h < 24; h++) {
      const v = pb.grid[d][h];
      const title = esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h : ' + (v == null ? esc(t('hm_no_data')) : esc(ssaiHmFmt(v)) + ' ' + esc(t('ssai_hm_perbreak_unit')));
      html += '<button type="button" class="hm-cell" data-day="' + d + '" data-hour="' + h + '" title="' + title + '" style="background:' + ssaiHmColorFor(v, maxV) + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;
  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const imp = heatmap.impressions[d][h];
      const br = pb.breaks[d][h];
      const v = pb.grid[d][h];
      const txt = v == null
        ? t('ssai_hm_perbreak_na')
        : (imp + ' ' + t('ssai_hm_metric_impressions') + ' \\u00f7 ' + br + ' ' + t('ssai_hm_perbreak_breaks') + ' = ' + ssaiHmFmt(v) + ' ' + t('ssai_hm_perbreak_unit'));
      document.getElementById('ssaiHmDetail').textContent = heatmap.days[d] + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h \\u00b7 ' + txt;
    });
  });
}

// Choisit le rendu selon la metrique : 'split' = la grille historique
// (insertions / impressions en diagonale), 'perbreak' = le graphique 24 h
// + la grille de ratios. Sans per_break (pas de coupures detaillees cette
// semaine), retombe toujours sur 'split'.
// Totaux de la semaine affichee (2026-10-08) : somme des cases non nulles.
function ssaiHmRenderTotals(heatmap) {
  const box = document.getElementById('ssaiHmTotals');
  if (!box) return;
  if (!heatmap) { box.innerHTML = ''; return; }
  const sum = (g) => g.flat().reduce((a, v) => a + (typeof v === 'number' ? v : 0), 0);
  const ins = sum(heatmap.insertions);
  const imp = sum(heatmap.impressions);
  const rate = ins > 0 ? (imp / ins * 100).toFixed(1) + '% ' + t('ssai_hm_render_rate') : '';
  box.innerHTML = '<strong>' + esc(t('ssai_hm_totals_week')) + '</strong> : ' + ins.toLocaleString() + ' ' + esc(t('ssai_hm_metric_insertions').toLowerCase()) + ' \u00b7 ' + imp.toLocaleString() + ' ' + esc(t('ssai_hm_metric_impressions').toLowerCase()) + (rate ? ' \u00b7 ' + esc(rate) : '');
}

// Copie de data avec les grilles 7x24 (UTC cote serveur) reindexees vers le
// fuseau affiche (switch global UTC / heure locale, 2026-11-10).
function ssaiHmLocalize(data) {
  if (!tzIsLocal() || !data) return data;
  const ws = (document.getElementById('ssaiHmWeekStart') || {}).value;
  const g = (grid) => tzRemapWeekGrid(grid, ws, null);
  const out = Object.assign({}, data);
  if (data.heatmap) out.heatmap = Object.assign({}, data.heatmap, { insertions: g(data.heatmap.insertions), impressions: g(data.heatmap.impressions) });
  if (data.per_break) out.per_break = Object.assign({}, data.per_break, { grid: g(data.per_break.grid), breaks: g(data.per_break.breaks), hourly: tzRotate24(data.per_break.hourly) });
  return out;
}

function ssaiHmRenderCurrent(rawData) {
  ssaiHmLastData = rawData;
  ssaiHmRenderTotals(rawData.heatmap);
  const data = ssaiHmLocalize(rawData);
  const metricSelect = document.getElementById('ssaiHmViewSelect');
  const chart = document.getElementById('ssaiHmPerBreakChart');
  const hint = document.getElementById('ssaiHmHint');
  const hasPb = !!(data.per_break && data.per_break.overall != null);
  if (metricSelect) {
    if (hasPb) { metricSelect.classList.remove('hidden'); metricSelect.value = ssaiHmMetric; } else { metricSelect.classList.add('hidden'); }
  }
  if (!hasPb) ssaiHmMetric = 'split';
  if (hasPb && ssaiHmMetric === 'perbreak') {
    const weekStartIso = document.getElementById('ssaiHmWeekStart').value;
    if (chart) chart.innerHTML = ssaiHmPerBreakChartHtml(data.per_break, weekStartIso);
    if (hint) hint.textContent = t('ssai_hm_perbreak_hint');
    ssaiHmRenderPerBreakGrid(data);
  } else {
    if (chart) chart.innerHTML = '';
    if (hint) hint.textContent = t('ssai_hm_hint');
    ssaiHmRenderGrid(data.heatmap);
  }
}

function ssaiHmRenderGrid(heatmap) {
  const grid = document.getElementById('ssaiHmGrid');
  const insertions = heatmap.insertions;
  const impressions = heatmap.impressions;
  // ONE shared scale across both metrics — not one max per metric —
  // so the split cell's two halves stay visually comparable: a
  // noticeably lighter bottom half genuinely means fewer impressions
  // than insertions (a real render-rate drop), never just impressions
  // having its own, differently-scaled ramp.
  const maxV = ssaiHmScale(insertions.flat().concat(impressions.flat()));

  let html = '<div class="hm-hours">';
  html += '<div></div>';
  for (let h = 0; h < 24; h++) {
    html += '<div class="hm-hour-label">' + (h % 3 === 0 ? h : '') + '</div>';
  }
  html += '</div>';

  for (let d = 0; d < 7; d++) {
    html += '<div class="hm-row">';
    html += '<div class="hm-day-label">' + esc(heatmap.days[d]) + '</div>';
    for (let h = 0; h < 24; h++) {
      const vIns = insertions[d][h];
      const vImp = impressions[d][h];
      const insLabel = vIns == null ? t('hm_no_data') : String(vIns);
      const impLabel = vImp == null ? t('hm_no_data') : String(vImp);
      const title = esc(heatmap.days[d]) + ' ' + h + 'h–' + ((h + 1) % 24) + 'h : ' + esc(t('ssai_hm_metric_insertions')) + ' ' + esc(insLabel) + ', ' + esc(t('ssai_hm_metric_impressions')) + ' ' + esc(impLabel);
      html += '<button type="button" class="hm-cell hm-cell-split" data-day="' + d + '" data-hour="' + h + '" title="' + title + '">' +
        '<span class="hm-cell-tri-top" style="background:' + ssaiHmColorFor(vIns, maxV) + '"></span>' +
        '<span class="hm-cell-tri-bottom" style="background:' + ssaiHmColorFor(vImp, maxV) + '"></span>' +
        '</button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const vIns = insertions[d][h];
      const vImp = impressions[d][h];
      const ratePct = ssaiHmRenderRatePct(vIns, vImp);
      const insText = (vIns == null ? t('hm_no_data') : vIns) + ' ' + t('ssai_hm_metric_insertions');
      const impText = (vImp == null ? t('hm_no_data') : vImp) + ' ' + t('ssai_hm_metric_impressions');
      const rateText = ratePct == null ? t('ssai_hm_render_rate_na') : ratePct.toFixed(1) + '% ' + t('ssai_hm_render_rate');
      document.getElementById('ssaiHmDetail').textContent = esc(heatmap.days[d]) + ' ' + h + 'h–' + ((h + 1) % 24) + 'h · ' + insText + ' · ' + impText + ' · ' + rateText;
    });
  });
}

async function ssaiHeatmapRefresh(channelId) {
  const card = document.getElementById('ssaiHeatmapCard');
  if (!card) return;
  const grid = document.getElementById('ssaiHmGrid');
  const hint = document.getElementById('ssaiHmHint');
  const controls = document.getElementById('ssaiHmControls');
  const platformSelect = document.getElementById('ssaiHmPlatformSelect');
  const weekStart = document.getElementById('ssaiHmWeekStart').value;
  if (!weekStart) return;

  grid.innerHTML = '<div class="empty">' + esc(t('hm_loading')) + '</div>';
  ssaiHmRenderTotals(null);
  try {
    const res = await fetch(
      '/channel-ssai-heatmap?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart) + '&platform=' + encodeURIComponent(ssaiHmCurrentPlatform),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      grid.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    if (!data.ssai_configured) {
      // The overwhelmingly common case — most channels have no
      // Broadpeak access at all. A short explanatory line, controls
      // hidden entirely rather than a week selector over an empty
      // grid nobody can do anything useful with.
      if (controls) controls.style.display = 'none';
      hint.textContent = '';
      grid.innerHTML = '<div class="empty">' + esc(t('ssai_hm_not_configured')) + '</div>';
      return;
    }
    if (controls) controls.style.display = '';
    // Cédric, 2026-09-25, right after shipping the original single-
    // serviceId version: "chaque chaine avec BPK est donc distribuable
    // sur plusieurs plateformes. j'ai des codes service ID differents
    // dans ce cas la" — the platform picker only earns its place on
    // screen once there's an actual choice to make (same "only show if
    // length > 1" convention as the device-breakdown collapsible just
    // above in this same tab); a channel with zero or one configured
    // platform never sees it at all. If the channel just changed and
    // the previously-selected platform doesn't exist on this one,
    // fall back to 'all' rather than silently querying a platform name
    // that belongs to a different channel.
    const platforms = data.platforms || [];
    if (platformSelect) {
      if (platforms.length > 1) {
        if (ssaiHmCurrentPlatform !== 'all' && !platforms.includes(ssaiHmCurrentPlatform)) {
          ssaiHmCurrentPlatform = 'all';
        }
        platformSelect.innerHTML = ssaiHmPlatformOptionsHtml(platforms, ssaiHmCurrentPlatform);
        platformSelect.classList.remove('hidden');
      } else {
        ssaiHmCurrentPlatform = 'all';
        platformSelect.classList.add('hidden');
      }
    }
    if (!data.heatmap) {
      hint.textContent = data.ssai_warning ? t('ssai_hm_warning_prefix') + data.ssai_warning : '';
      grid.innerHTML = '<div class="empty">' + esc(t('ssai_hm_no_data')) + '</div>';
      return;
    }
    ssaiHmRenderCurrent(data);
  } catch {
    grid.innerHTML = '<div class="empty">' + esc(t('week_view_network_error')) + '</div>';
  }
}

// Diagnostic Broadpeak (2026-10-08) : pour chaque plateforme / serviceId,
// somme et nombre de points de CHAQUE serie *Chart renvoyee par Broadpeak
// sur la semaine affichee, a comparer avec le dashboard Broadpeak.
async function ssaiHmRunDiagnostic(channelId) {
  const box = document.getElementById('ssaiHmDiag');
  const weekStart = document.getElementById('ssaiHmWeekStart').value;
  if (!box || !weekStart) return;
  box.classList.remove('hidden');
  box.innerHTML = '<div class="empty">' + esc(t('hm_loading')) + '</div>';
  try {
    const res = await fetch(
      '/channel-ssai-heatmap?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart) + '&platform=all&diagnostic=1',
      { headers: authHeaders() }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { box.innerHTML = '<div class="empty">' + esc(data.error || t('adload_loading_error')) + '</div>'; return; }
    const list = data.diagnostic || [];
    if (!list.length) { box.innerHTML = '<div class="empty">' + esc(t('ssai_hm_no_data')) + '</div>'; return; }
    let out = '<p class="hint">' + esc(t('ssai_hm_diag_hint')) + '</p>';
    list.forEach((d) => {
      out += '<div style="margin-top:8px;"><strong>' + esc(d.platform || t('ssai_hm_platform_unnamed')) + '</strong> \u00b7 ' + esc(d.service_id || '') + '</div>';
      if (d.error) out += '<div class="empty">' + esc(d.error) + '</div>';
      if (!d.summary) return;
      out += '<table class="data-table"><thead><tr><th>' + esc(t('ssai_hm_diag_series')) + '</th><th>' + esc(t('ssai_hm_diag_points')) + '</th><th>' + esc(t('ssai_hm_diag_sum')) + '</th><th>' + esc(t('ssai_hm_diag_nonzero')) + '</th><th>' + esc(t('ssai_hm_diag_range')) + '</th><th>' + esc(t('ssai_hm_diag_dups')) + '</th></tr></thead><tbody>';
      Object.keys(d.summary.charts).forEach((name) => {
        const c = d.summary.charts[name];
        out += '<tr><td>' + esc(name) + '</td><td>' + c.points + '</td><td>' + esc(String(c.sum)) + '</td><td>' + c.nonzero + '</td><td>' + esc((c.first_key || '') + ' \u2192 ' + (c.last_key || '')) + '</td><td>' + c.duplicate_keys + '</td></tr>';
      });
      out += '</tbody></table>';
    });
    box.innerHTML = out;
  } catch {
    box.innerHTML = '<div class="empty">' + esc(t('week_view_network_error')) + '</div>';
  }
}

function initSsaiHeatmap(channelId) {
  const dateInput = document.getElementById('ssaiHmWeekStart');
  if (!dateInput) return;
  const diagBtn = document.getElementById('ssaiHmDiagBtn');
  if (diagBtn) diagBtn.addEventListener('click', () => ssaiHmRunDiagnostic(channelId));
  // Reset to 'all' on every fresh channel load — this function runs
  // once per channel, and a platform name selected on a PREVIOUS
  // channel could easily not exist on this one; the very first fetch
  // below must never send a stale platform name that belongs to a
  // different channel (the server genuinely 400s on an unknown one,
  // unlike the unrelated revenue-platform selector just above, which
  // tolerates it silently — this one is deliberately strict).
  ssaiHmCurrentPlatform = 'all';
  ssaiHmMetric = 'split';
  const metricSelect = document.getElementById('ssaiHmViewSelect');
  if (metricSelect) {
    metricSelect.addEventListener('change', () => {
      ssaiHmMetric = metricSelect.value === 'perbreak' ? 'perbreak' : 'split';
      if (ssaiHmLastData) ssaiHmRenderCurrent(ssaiHmLastData);
    });
  }
  const platformSelect = document.getElementById('ssaiHmPlatformSelect');
  const todayBtn = document.getElementById('ssaiHmTodayBtn');
  const prevWeekBtn = document.getElementById('ssaiHmPrevWeekBtn');
  const nextWeekBtn = document.getElementById('ssaiHmNextWeekBtn');

  if (platformSelect) {
    platformSelect.addEventListener('change', () => {
      ssaiHmCurrentPlatform = platformSelect.value;
      ssaiHeatmapRefresh(channelId);
    });
  }

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    ssaiHeatmapRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = ssaiHmDefaultWeekStart();
    ssaiHeatmapRefresh(channelId);
  });
  prevWeekBtn.addEventListener('click', () => {
    if (!dateInput.value) return;
    const current = new Date(dateInput.value + 'T00:00:00Z');
    dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
    ssaiHeatmapRefresh(channelId);
  });
  nextWeekBtn.addEventListener('click', () => {
    if (!dateInput.value) return;
    const current = new Date(dateInput.value + 'T00:00:00Z');
    dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
    ssaiHeatmapRefresh(channelId);
  });

  ssaiHeatmapRefresh(channelId);
}

// Session-only current view selection, per channel — reset whenever a
// different channel is loaded (renderMonetization always rebuilds this
// from scratch), same "no persistence beyond the current session"
// posture as adLoadSpotLengthS (client/adload-view.js).
let monetizationCurrentPlatform = 'all';

function renderMonetization(channelId) {
  if (!channelId) return '';

  let html = '<div class="card">';
  html += '<div class="widget-header"><h3 style="margin-bottom:0;">' + esc(t('tab_monetization')) + '</h3>' +
    infoIcon(t('monetization_tab_tooltip')) +
    '</div>';
  html += '<p class="hint" style="margin-bottom:10px;">' + t('monetization_hint') + '</p>';

  html += '<div class="ad-load-import-row">';
  html += '<label class="ad-load-spot-length-row" style="margin:0;">' + t('monetization_import_platform_label') + ' <select id="monetizationImportPlatformSelect">' + monetizationImportPlatformOptionsHtml() + '</select></label>';
  html += '<input type="file" id="monetizationFileInput" accept=".xlsx,.xls" class="hidden">';
  html += '<button type="button" class="btn btn-ghost" id="monetizationImportBtn">' + t('monetization_import_btn') + '</button>';
  html += '<span class="hint" id="monetizationImportStatus" style="margin:0;"></span>';
  html += '</div>';

  html += '<div id="monetizationViewRow"></div>';
  html += '<div id="monetizationBody">' + t('loading') + '</div>';
  html += '</div>';
  html += ssaiHeatmapCardHtml();
  return html;
}

// (Re)builds the platform-view row (selector + master-only delete
// button) — separate from the KPI body below it, since this only
// needs to change when the SET of platforms changes (a fresh import of
// a not-yet-seen platform), not on every ordinary refresh.
function renderMonetizationViewRow(platforms, labels) {
  const wrap = document.getElementById('monetizationViewRow');
  if (!wrap) return;
  if (!platforms.length) {
    wrap.innerHTML = '';
    return;
  }
  if (!platforms.includes(monetizationCurrentPlatform) && monetizationCurrentPlatform !== 'all') {
    monetizationCurrentPlatform = platforms.length > 1 ? 'all' : platforms[0];
  }
  let html = '<div class="ad-load-import-row" style="margin-top:6px;">';
  html += '<label class="ad-load-spot-length-row" style="margin:0;">' + t('monetization_view_platform_label') + ' <select id="monetizationViewPlatformSelect">' + monetizationViewPlatformOptionsHtml(platforms, labels, monetizationCurrentPlatform) + '</select></label>';
  if (IS_ADMIN) {
    html += '<button type="button" class="btn btn-ghost" id="monetizationDeleteBtn" style="color:var(--red); border-color:var(--red);">' + t('monetization_delete_imported_btn') + '</button>';
  }
  html += '</div>';
  wrap.innerHTML = html;
}

function renderMonetizationImportWarnings(warnings) {
  if (!warnings || !warnings.length) return '';
  if (warnings.length === 1) return ' ' + esc(warnings[0]);
  return '<ul style="margin:6px 0 0; padding-left:18px;">' + warnings.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>';
}

async function monetizationRefresh(channelId) {
  const body = document.getElementById('monetizationBody');
  if (!body) return;
  try {
    const res = await fetch(
      '/channel-monetization?channel_id=' + encodeURIComponent(channelId) + '&platform=' + encodeURIComponent(monetizationCurrentPlatform),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      body.innerHTML = '<div class="empty">' + esc(errData.error || t('monetization_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    renderMonetizationViewRow(data.platforms || [], data.platform_labels);
    initMonetizationViewSelect(channelId);
    initMonetizationDeleteBtn(channelId);
    renderMonetizationBody(data.stats);
  } catch {
    body.innerHTML = '<div class="empty">' + t('adload_generic_network_error') + '</div>';
  }
}

function initMonetizationViewSelect(channelId) {
  const select = document.getElementById('monetizationViewPlatformSelect');
  if (!select) return;
  select.addEventListener('change', () => {
    monetizationCurrentPlatform = select.value;
    monetizationRefresh(channelId);
  });
}

function initMonetizationDeleteBtn(channelId) {
  const deleteBtn = document.getElementById('monetizationDeleteBtn');
  if (!deleteBtn) return;
  deleteBtn.addEventListener('click', async () => {
    const ok = await showConfirmModal(
      t('monetization_confirm_delete_title'),
      t('monetization_confirm_delete_desc'),
      t('users_delete')
    );
    if (!ok) return;
    deleteBtn.disabled = true;
    try {
      const res = await fetch(
        '/channel-monetization?channel_id=' + encodeURIComponent(channelId) + '&platform=' + encodeURIComponent(monetizationCurrentPlatform),
        { method: 'DELETE', headers: authHeaders() }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const body = document.getElementById('monetizationBody');
        if (body) body.innerHTML = '<div class="empty">' + esc(data.error || t('monetization_delete_error')) + '</div>';
        return;
      }
      monetizationCurrentPlatform = 'all';
      monetizationRefresh(channelId);
    } finally {
      deleteBtn.disabled = false;
    }
  });
}

// Reads the uploaded file as an ArrayBuffer and hands it to SheetJS
// (window.XLSX) — cellDates:true so date cells arrive as real JS Date
// objects (JSON.stringify turns those into ISO strings automatically
// when POSTed, see lib/monetization.js's own toDateOnly for the
// matching server-side read). Only the FIRST sheet is read — every
// real export seen so far (the Rakuten/Spica report) is single-sheet;
// revisit if a future platform's export genuinely needs more than one.
function parseWorkbookFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read-error'));
    reader.onload = () => {
      try {
        if (typeof XLSX === 'undefined') {
          reject(new Error('xlsx-lib-missing'));
          return;
        }
        const data = new Uint8Array(reader.result);
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });
        resolve(rows);
      } catch (e) {
        reject(e);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

function initMonetization(channelId) {
  if (!channelId) return;

  const fileInput = document.getElementById('monetizationFileInput');
  const importBtn = document.getElementById('monetizationImportBtn');
  const platformSelect = document.getElementById('monetizationImportPlatformSelect');
  const status = document.getElementById('monetizationImportStatus');
  if (!fileInput || !importBtn || !platformSelect) return;

  importBtn.addEventListener('click', () => fileInput.click());
  const importBtnOriginalHtml = importBtn.innerHTML;

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;

    importBtn.disabled = true;
    importBtn.innerHTML = '<span class="btn-spinner"></span>' + t('monetization_reading_file');
    status.textContent = '';
    status.className = 'hint';
    try {
      const rawRows = await parseWorkbookFile(file);
      if (!rawRows.length) {
        status.textContent = t('monetization_empty_file');
        status.className = 'hint err';
        return;
      }

      importBtn.innerHTML = '<span class="btn-spinner"></span>' + t('monetization_importing_prefix') + rawRows.length + t('monetization_importing_suffix');
      const res = await fetch('/channel-monetization-import', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId, platform: platformSelect.value, rows: rawRows, source_file: file.name }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.innerHTML = '<strong>' + esc(data.error || t('monetization_import_error')) + '</strong>' +
          (data.warnings && data.warnings.length ? renderMonetizationImportWarnings(data.warnings) : '');
        status.className = 'hint err';
      } else {
        const platformLabel = monetizationPlatformLabel(platformSelect.value, data.platform_labels);
        const warnCount = data.warnings ? data.warnings.length : 0;
        let html = '<strong>' + data.imported + ' ' + t('monetization_row_word') + (data.imported > 1 ? 's' : '') + ' ' + t('monetization_imported_suffix') + '</strong>' +
          ' — ' + esc(platformLabel) + '.';
        if (data.stats && data.stats.period) {
          html += ' ' + t('adload_period_covered_prefix') + esc(data.stats.period.start) + ' → ' + esc(data.stats.period.end) + '.';
        }
        if (warnCount) html += renderMonetizationImportWarnings(data.warnings);
        status.innerHTML = html;
        status.className = warnCount ? 'hint warn' : 'hint';

        monetizationCurrentPlatform = platformSelect.value;
        renderMonetizationViewRow(data.platforms || [], data.platform_labels);
        initMonetizationViewSelect(channelId);
        initMonetizationDeleteBtn(channelId);
        renderMonetizationBody(data.stats);
      }
    } catch (e) {
      status.textContent = e && e.message === 'xlsx-lib-missing' ? t('monetization_xlsx_lib_missing') : t('adload_generic_network_error');
      status.className = 'hint err';
    } finally {
      importBtn.disabled = false;
      importBtn.innerHTML = importBtnOriginalHtml;
      fileInput.value = '';
    }
  });

  monetizationRefresh(channelId);
  initSsaiHeatmap(channelId);
}

// Orchestrates the whole Monétisation tab — mirrors refreshContentTab's
// (client/content-view.js) simple "eligible = Boolean(channelId)"
// gating, deliberately NOT the OKAST-only gating refreshAdsTab uses for
// Ad Load Profile: a distribution partner can report monetization for
// any channel regardless of feed provider.
function refreshMonetizationTab(channelId) {
  const tabBtn = document.getElementById('monetizationTabBtn');
  const container = document.getElementById('monetizationResults');
  const eligible = Boolean(channelId);

  if (tabBtn) {
    tabBtn.classList.toggle('hidden', !eligible);
    if (!eligible && tabBtn.classList.contains('active')) {
      activateTab('analyse');
    }
  }

  if (container) {
    container.innerHTML = eligible ? renderMonetization(channelId) : '';
    if (eligible) initMonetization(channelId);
  }
}
`;
