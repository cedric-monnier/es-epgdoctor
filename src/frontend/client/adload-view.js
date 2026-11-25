// adload-view.js — "Ad Load Profile" card in the Analyse tab: import a
// daily SCTE avail-count CSV and show the resulting structural profile
// (avail count/duration/load — inventory, never "ad served" or
// revenue, see the hint text below for why that distinction matters).
//
// Import is gated to channels produced by OKAST — the button (and the
// whole card, including a previously-imported profile) simply doesn't
// render otherwise, per Cédric's instruction. isOkastChannel checks
// BOTH signals available on a source record: the XML's own
// source-info-name metadata (`provider`) and the detected feed format
// (`format`) — a channel can be OKAST by either without the other
// (e.g. XMLTV-generic feed for a channel that's still OKAST-produced
// editorially), so this is deliberately an OR, not an AND.

export const ADLOAD_VIEW_JS = `
function isOkastChannel(provider, format) {
  // Substring match, not equality — a real OKAST export identifies
  // itself as "OKAST Channels" (confirmed directly on a live channel,
  // not just "OKAST" alone), and other phrasings are plausible too.
  // format === 'okast_json' stays an exact match: that value is a
  // fixed internal format tag this codebase controls itself (see
  // normalizer.js), not free text from an external source, so there's
  // no real-world spelling variance to defend against there.
  return (typeof provider === 'string' && provider.trim().toUpperCase().includes('OKAST')) || format === 'okast_json';
}

// Trend chart, deliberately just ONE series (avails/day) — not a
// second overlapping line for avail duration, which stays close
// enough to constant day to day (see the KPI's own sigma) that a
// second line would sit almost exactly on top of the first and add
// visual noise rather than information. No charting library: same
// dependency-free inline-SVG approach as dna-view.js's donutChart,
// themed with the same CSS vars so it matches both light and dark
// mode automatically.
//
// Each day gets its own x-axis tick (day-of-month) rather than just
// the period's start/end labels — up to ~31 points shown one-by-one;
// beyond that, thinned proportionally so labels don't collide into
// unreadable soup (the exact full date range still appears below the
// chart either way, via the existing start/end labels).
//
// A larger invisible hit-circle sits on top of each smaller visible
// dot — 2.5px is too small a target to hover reliably, 9px is a much
// more forgiving target without visually cluttering the line itself.
// series may be either the day-level stats.series (one point per
// date) or the hourly_trend.series the backend builds from break-
// level data (one point per date+hour) — detected by the presence of
// '.hour' on each entry, not a separate flag, since the two shapes
// are otherwise structurally identical (date, avails_number, load_pct)
// and this keeps every call site from having to track which mode it's
// in. Automatic switch, no selector — Cédric's explicit choice, once
// break-level data made hourly resolution possible and the chart was
// still stuck showing one point per day regardless.
function adLoadTrendChart(series, avgAvailsPerPoint) {
  if (!series || series.length < 2) return '';
  const isHourly = series[0].hour != null;
  // Vertical bars, same visual language as the "Où les coupures sont
  // trop rapprochées" hour strip (adLoadSpacingHourStripHtml): flex
  // columns, rounded tops, theme colours, dashed reference line, label
  // only on the peak. Cédric, 2026-10-01: "adopte pour ce graph le meme
  // design de barres verticales". Each column is its own hover target
  // (.ad-load-trend-hit + data-idx) so initAdLoadTrendTooltip is unchanged.
  const BAR_H = 130;
  const values = series.map((s) => Number(s.avails_number) || 0);
  const maxV = Math.max(...values, 1);
  const peakIdx = values.indexOf(Math.max(...values));
  const avg = avgAvailsPerPoint || 0;
  const labelStep = isHourly ? 6 : Math.max(1, Math.ceil(series.length / 31));
  const gap = series.length > 60 ? 1 : 3;

  let svg = '<div style="position:relative; padding-left:26px;">';
  // y-axis: max and 0
  svg += '<div style="position:absolute; left:0; top:14px; font-size:9px; color:var(--gray);">' + esc(String(maxV)) + '</div>';
  svg += '<div style="position:absolute; left:0; top:' + (14 + BAR_H - 10) + 'px; font-size:9px; color:var(--gray);">0</div>';
  svg += '<div style="display:flex; align-items:flex-end; gap:' + gap + 'px; position:relative; height:' + (BAR_H + 14) + 'px; border-bottom:1px solid var(--line);">';
  if (avg > 0 && avg <= maxV) {
    const ly = Math.round((avg / maxV) * BAR_H);
    svg += '<div style="position:absolute; left:0; right:0; bottom:' + ly + 'px; border-top:1px dashed var(--gray); opacity:.7; pointer-events:none;"></div>';
  }
  series.forEach((s, i) => {
    const v = values[i];
    const h = v > 0 ? Math.max(2, Math.round((v / maxV) * BAR_H)) : 0;
    const above = !avg || v >= avg;
    const showVal = i === peakIdx && v > 0;
    svg += '<div class="ad-load-trend-hit" data-idx="' + i + '" style="flex:1 1 0; min-width:0; height:100%; display:flex; flex-direction:column; justify-content:flex-end; align-items:center;">'
      + (showVal ? '<div style="font-size:9.5px; font-weight:700; color:var(--text); height:14px; line-height:14px; white-space:nowrap;">' + esc(String(v)) + '</div>' : '')
      + '<div style="width:100%; height:' + h + 'px; background:var(--blue); opacity:' + (above ? '1' : '.45') + '; border-radius:3px 3px 0 0;"></div></div>';
  });
  svg += '</div>';
  // x-axis labels
  svg += '<div style="display:flex; gap:' + gap + 'px; height:14px; margin-top:3px;">';
  series.forEach((s, i) => {
    let lab = '';
    if (isHourly) {
      const hp = tzHourPoint(s.date, s.hour);
      if (hp.hour === 0) lab = String(hp.date).slice(8, 10) + '/' + String(hp.date).slice(5, 7);
      else if (hp.hour % labelStep === 0) lab = String(hp.hour).padStart(2, '0') + 'h';
    } else if (i % labelStep === 0) {
      lab = String(s.date).slice(8, 10);
    }
    svg += '<div style="flex:1 1 0; min-width:0; position:relative;"><span style="position:absolute; left:50%; transform:translateX(-50%); font-size:8.5px; color:var(--gray); white-space:nowrap;' + (isHourly && Number(s.hour) === 0 ? ' font-weight:700; color:var(--text);' : '') + '">' + esc(lab) + '</span></div>';
  });
  svg += '</div>';
  svg += '</div>';

  let html = '<div class="ad-load-trend" id="adLoadTrendContainer">' + svg;
  html += '<div class="ad-load-trend-tooltip hidden" id="adLoadTrendTooltip"></div>';
  html += '</div>';
  // adLoadTrendNavPointLabel (below) already builds the exact
  // "date[+hour]" label this needs, via formatLocalizedShortDate — one
  // shared function instead of a second, hand-rolled copy that could
  // drift out of sync with it on locale (Cédric, 2026-09-25: "les
  // dates doivent suivre le format selon la langue").
  const startLabel = adLoadTrendNavPointLabel(series[0]);
  const endLabel = adLoadTrendNavPointLabel(series[series.length - 1]);
  html += '<div class="ad-load-trend-labels"><span>' + esc(startLabel) + '</span><span>' + (isHourly ? t('adload_breaks_per_hour') : t('adload_breaks_per_day')) + '</span><span>' + esc(endLabel) + '</span></div>';
  return html;
}

// Tooltip content for one point — genuinely "analytical" per Cédric's
// request, not just the bare number already visible on the line: the
// date, the point's own avail count with its signed deviation from
// the reference average (so a spike or dip reads immediately as
// "+12% vs moyenne" rather than requiring a mental subtraction
// against the KPI card above), and that point's theoretical load %.
// avgAvailsPerPoint must already be the RIGHT reference for whatever
// granularity 's' itself is at (a hourly average for hourly points, a
// daily average for daily points) — comparing an hourly count against
// a daily average would be meaningless, so the caller (adLoadStatsBody)
// is responsible for passing the matching one.
function adLoadTooltipHtml(s, avgAvailsPerPoint) {
  let deltaHtml = '';
  if (avgAvailsPerPoint) {
    const deltaPct = Math.round(((s.avails_number - avgAvailsPerPoint) / avgAvailsPerPoint) * 1000) / 10;
    const sign = deltaPct >= 0 ? '+' : '';
    const cls = deltaPct >= 0 ? 'ad-load-trend-tooltip-up' : 'ad-load-trend-tooltip-down';
    deltaHtml = ' <span class="' + cls + '">(' + sign + deltaPct + '% ' + t('adload_vs_average') + ')</span>';
  }
  let html = '<div class="ad-load-trend-tooltip-date">' + esc(adLoadTrendNavPointLabel(s)) + '</div>';
  html += '<div>' + s.avails_number + ' ' + t('adload_breaks_word') + deltaHtml + '</div>';
  html += '<div>' + t('adload_load_label') + ' ' + s.load_pct + '%</div>';
  return html;
}

// (Re)binds hover listeners on every point's hit-circle every time the
// trend chart is (re)inserted — same reasoning as
// initAdLoadInventoryControls: a fresh render drops whatever listeners
// were on the old SVG along with it. Positioned from the real mouse
// event's coordinates relative to the container (not the SVG's own
// viewBox coordinate system, which doesn't map 1:1 to screen pixels
// once the SVG is scaled to its rendered width) — far simpler than
// converting between the two coordinate spaces.
// Shared by adLoadStatsBody (rendering) and every initAdLoadTrendTooltip
// call site (hover wiring) — one place decides which series/average
// the trend chart is ACTUALLY showing, so the two can never disagree
// about which mode is active. hourlyTrend wins whenever it has at
// least 2 points (adLoadTrendChart itself no-ops below that, same
// threshold here keeps the two in lockstep).
function resolveTrendSeriesAndAvg(stats, hourlyTrend) {
  if (hourlyTrend && hourlyTrend.series && hourlyTrend.series.length >= 2) {
    return { series: hourlyTrend.series, avg: hourlyTrend.avg_avails_per_hour };
  }
  return { series: stats ? stats.series : null, avg: stats ? stats.avails_per_day_avg : null };
}

// Client-side windowed navigation for the trend chart — added on
// Cédric's explicit report: with break-level data imported over
// several weeks, the chart was cramming hundreds of hourly points
// into one static, unreadable view with no way to navigate. The full
// series is already entirely loaded client-side (no server-side
// pagination for this data, see buildAdLoadResponsePayload) —
// navigation is pure client-side windowing, no extra network round
// trip needed, same "already have it, just show a different slice"
// posture as timeline.js's own cached-range navigation, just simpler
// since there's no history extension to fetch here.
//
// Hourly view: one week (7×24=168 points) at a time — same weekly
// granularity every other navigable widget in this app already uses
// (EPG × charge publicitaire, the hourly heatmap). Daily view: no
// windowing at all — far fewer points at that granularity (one per
// day, not per hour), so there's rarely a real need to page through
// it; Cédric's own report was specifically about the hourly view.
const AD_LOAD_TREND_HOURLY_WINDOW_DAYS = 7;

let adLoadTrendFullSeries = null;
let adLoadTrendWindowStart = 0; // index into adLoadTrendFullSeries

function adLoadTrendWindowSize(series) {
  if (!series || !series.length) return 0;
  const isHourly = series[0].hour != null;
  return isHourly ? AD_LOAD_TREND_HOURLY_WINDOW_DAYS * 24 : series.length;
}

// Cédric, 2026-09-25, from a real screenshot of this exact label
// showing "10/03 00h" (month/day, US order) while the app itself was
// in French: this used to hand-build "MM/DD" by slicing the raw ISO
// string, always in that fixed order no matter which language was
// selected — formatLocalizedShortDate (utils.js) now defers the actual
// day/month order to the browser's own Intl formatting for the real
// current locale instead.
function adLoadTrendNavPointLabel(s) {
  const isHourly = s.hour != null;
  if (isHourly) {
    const hp = tzHourPoint(s.date, s.hour);
    return formatLocalizedShortDate(hp.date) + ' ' + String(hp.hour).padStart(2, '0') + 'h';
  }
  return formatLocalizedShortDate(s.date);
}

// Renders the nav controls (only when the full series actually
// exceeds the visible window — no dead buttons when everything
// already fits) + the chart itself for the CURRENTLY visible slice.
// Defaults to the MOST RECENT window whenever a genuinely new series
// arrives (detected by reference — a fresh fetch/import always
// produces a new array, a nav-button click reuses the existing one),
// same "today first" convention every other navigable widget in this
// app already follows; otherwise keeps whatever window position
// navigation last left it at, clamped in case the series itself
// shrank (a re-import with less data) since then.
function adLoadTrendSectionHtml(fullSeries, avgAvailsPerPoint) {
  if (!fullSeries || fullSeries.length < 2) return '';
  const isNewSeries = adLoadTrendFullSeries !== fullSeries;
  adLoadTrendFullSeries = fullSeries;
  const windowSize = adLoadTrendWindowSize(fullSeries);
  const maxStart = Math.max(0, fullSeries.length - windowSize);
  adLoadTrendWindowStart = isNewSeries ? maxStart : Math.min(Math.max(0, adLoadTrendWindowStart), maxStart);

  const visible = fullSeries.slice(adLoadTrendWindowStart, adLoadTrendWindowStart + windowSize);
  const needsNav = fullSeries.length > windowSize;
  const isHourly = fullSeries[0].hour != null;

  let html = '<div id="adLoadTrendWrap">';
  if (needsNav) {
    html += '<div class="ad-load-trend-nav">';
    html += '<button type="button" class="icon-btn" id="adLoadTrendPrevBtn"' + (adLoadTrendWindowStart <= 0 ? ' disabled' : '') + '>\u2190 ' + (isHourly ? t('adload_week') : t('adload_previous')) + '</button>';
    html += '<span class="ad-load-trend-nav-label">' + esc(adLoadTrendNavPointLabel(visible[0])) + ' \u2192 ' + esc(adLoadTrendNavPointLabel(visible[visible.length - 1])) + '</span>';
    html += '<button type="button" class="icon-btn" id="adLoadTrendNextBtn"' + (adLoadTrendWindowStart + windowSize >= fullSeries.length ? ' disabled' : '') + '>' + (isHourly ? t('adload_week') : t('adload_next')) + ' \u2192</button>';
    html += '</div>';
  }
  html += adLoadTrendChart(visible, avgAvailsPerPoint);
  html += '</div>';
  return html;
}

// Wires BOTH the nav buttons (if present) AND the hover tooltip on
// the currently-rendered chart — one call replaces what
// initAdLoadTrendTooltip alone used to do at every call site, so
// neither of the two entry points (adLoadRefresh, initAdLoad's own
// import handler) has to separately remember to also wire
// navigation. Re-renders just #adLoadTrendWrap on a nav click (not
// the whole card), then re-wires itself against the fresh DOM.
function initAdLoadTrendNav(fullSeries, avgAvailsPerPoint) {
  if (!fullSeries || fullSeries.length < 2) return;
  const windowSize = adLoadTrendWindowSize(fullSeries);

  const rerender = () => {
    const wrap = document.getElementById('adLoadTrendWrap');
    if (!wrap) return;
    wrap.outerHTML = adLoadTrendSectionHtml(adLoadTrendFullSeries, avgAvailsPerPoint);
    initAdLoadTrendNav(adLoadTrendFullSeries, avgAvailsPerPoint);
  };

  const prevBtn = document.getElementById('adLoadTrendPrevBtn');
  const nextBtn = document.getElementById('adLoadTrendNextBtn');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      adLoadTrendWindowStart = Math.max(0, adLoadTrendWindowStart - windowSize);
      rerender();
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      adLoadTrendWindowStart = Math.min(Math.max(0, fullSeries.length - windowSize), adLoadTrendWindowStart + windowSize);
      rerender();
    });
  }

  const visible = fullSeries.slice(adLoadTrendWindowStart, adLoadTrendWindowStart + windowSize);
  initAdLoadTrendTooltip(visible, avgAvailsPerPoint);
}

function initAdLoadTrendTooltip(series, avgAvailsPerPoint) {
  const container = document.getElementById('adLoadTrendContainer');
  const tooltip = document.getElementById('adLoadTrendTooltip');
  if (!container || !tooltip || typeof container.querySelectorAll !== 'function') return;

  const dots = container.querySelectorAll('.ad-load-trend-hit');
  dots.forEach((dot) => {
    const idx = Number(dot.getAttribute('data-idx'));
    const s = series[idx];
    if (!s) return;
    const show = (evt) => {
      const rect = container.getBoundingClientRect();
      tooltip.innerHTML = adLoadTooltipHtml(s, avgAvailsPerPoint);
      tooltip.classList.remove('hidden');
      tooltip.style.left = (evt.clientX - rect.left + 10) + 'px';
      tooltip.style.top = (evt.clientY - rect.top + 10) + 'px';
    };
    dot.addEventListener('mouseenter', show);
    dot.addEventListener('mousemove', show);
    dot.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
  });
}

// Potential ad-SLOT inventory — how many standard-length commercial
// spots the imported avail duration could theoretically hold. This is
// NOT an impression count: an impression means one ad actually shown
// to one viewer, which needs audience/reach data this app has no
// access to (see the tooltip wired at the call site). Spot length is
// deliberately never hardcoded — the standard commercial-unit length
// varies by market (30s is the most common global default, but 15s/
// 20s are common too, notably in some European markets), so Cédric
// picks it per session via the input below rather than this code
// silently assuming one.
//
// Computed per DAY (that day's avail duration ÷ spot length), then
// averaged — not by multiplying the two already-averaged headline
// KPIs (avails/day × avg duration) together, which would introduce
// aggregation bias whenever avails/day varies meaningfully day to
// day. Same "global figure reconciles with total airtime" discipline
// already used server-side for avail_duration_avg_s (lib/adload.js).
//
// Both a discrete count (Math.floor — the real number of spots that
// can physically air, since a half-spot isn't sellable) and a
// continuous equivalent (no rounding — better for comparing capacity
// over time without a break-boundary rounding artifact) are computed;
// which one is more useful depends on what the number is actually
// used for, so both are shown rather than picking one.
function computeInventoryStats(series, spotLengthS) {
  if (!series || !series.length || !spotLengthS || spotLengthS <= 0) return null;

  let totalDiscrete = 0;
  let totalContinuous = 0;
  let minDiscrete = Infinity;
  let maxDiscrete = -Infinity;
  for (const s of series) {
    const discrete = Math.floor(s.avails_duration_s / spotLengthS);
    const continuous = s.avails_duration_s / spotLengthS;
    totalDiscrete += discrete;
    totalContinuous += continuous;
    if (discrete < minDiscrete) minDiscrete = discrete;
    if (discrete > maxDiscrete) maxDiscrete = discrete;
  }
  const n = series.length;

  return {
    spot_length_s: spotLengthS,
    // Rounded UP (Math.ceil), not to the nearest decimal — Cédric's
    // call: for a CAPACITY estimate, under-stating how many spots
    // fit is the more misleading direction to round toward (it reads
    // as "less inventory than there really is"), so these round up
    // to whole spots rather than to one decimal place. Only applies
    // to the continuous-derived figures (avg/week/month); min/max are
    // already whole numbers from the per-day Math.floor above and
    // don't need separate rounding.
    spots_per_day_discrete_avg: Math.ceil(totalDiscrete / n),
    spots_per_day_discrete_min: minDiscrete,
    spots_per_day_discrete_max: maxDiscrete,
    spots_per_day_continuous_avg: Math.ceil(totalContinuous / n),
    // Extrapolations from the daily average — projections, not a
    // genuinely-measured week/month when the imported period is
    // shorter than that (the KPI foot text says so explicitly).
    spots_per_week_est: Math.ceil((totalContinuous / n) * 7),
    spots_per_month_est: Math.ceil((totalContinuous / n) * 30),
  };
}

function adLoadInventoryBody(series, spotLengthS) {
  const inv = computeInventoryStats(series, spotLengthS);
  if (!inv) return '<div class="empty">' + t('adload_not_enough_data') + '</div>';

  let html = '<div class="kpi-row">';
  html += kpiCard(
    t('adload_spots_per_day_discrete'),
    inv.spots_per_day_discrete_avg,
    'min ' + inv.spots_per_day_discrete_min + ' \u00b7 max ' + inv.spots_per_day_discrete_max,
    t('adload_spots_per_day_discrete_tooltip_prefix') + spotLengthS + t('adload_spots_per_day_discrete_tooltip_suffix')
  );
  html += kpiCard(
    t('adload_spots_per_day_continuous'),
    inv.spots_per_day_continuous_avg,
    '',
    t('adload_spots_per_day_continuous_tooltip')
  );
  html += kpiCard(
    t('adload_weekly_estimate'),
    inv.spots_per_week_est,
    t('adload_extrapolated'),
    t('adload_weekly_estimate_tooltip')
  );
  html += kpiCard(
    t('adload_monthly_estimate'),
    inv.spots_per_month_est,
    t('adload_extrapolated'),
    t('adload_monthly_estimate_tooltip')
  );
  html += '</div>';
  return html;
}

let adLoadSpotLengthS = 30; // session default — most common global standard commercial-unit length; adjustable per session via the input, never silently assumed elsewhere

// ---------------------------------------------------------------------
// Hourly "avail pressure" heatmap — Cédric asked to reuse the existing
// weekly heatmap component (client/heatmap.js's day×hour grid) rather
// than build something new from scratch, to answer "is ad pressure
// flat through the day or concentrated at certain hours". Same
// .hm-grid-wrap/.hm-hours/.hm-row/.hm-cell CSS classes as the DNA
// heatmap — those are purely structural/layout, not metric-specific,
// so reusing them directly keeps visual consistency for free rather
// than duplicating that CSS under new class names.
//
// HM_RAMPS (the color gradient array) is defined in client/heatmap.js,
// not here — this relies on both fragments being concatenated into
// the SAME script (see frontend/index.js's CLIENT_SCRIPT array, which
// already includes HEATMAP_JS), the same cross-fragment "hoisted
// forward reference" pattern already used elsewhere in this app (e.g.
// auth.js calling loadUsers()/loadSources(), defined in later
// fragments) — not a copy-paste, a genuine shared global.
//
// Scaffolding built ahead of a real hourly export — see
// parseAdLoadHourlyCsv's header comment in lib/adload.js for why the
// import format below is provisional, not confirmed.
function adHmDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

// Color intensity is relative to the WEEK's own observed max, not a
// fixed 0-100 scale like the DNA heatmap's %-based metrics — avail
// counts per hour have no natural upper bound to normalize against.
// This means the same raw count can render as a different shade on
// two different weeks; that's intentional; the question this view
// answers is "constant or concentrated WITHIN this week", not
// "how does this compare to some universal ceiling".
function adHmColorFor(v, maxV) {
  if (v == null) return 'var(--line)';
  if (!maxV) return HM_RAMPS.density[0];
  const pct = Math.min(100, Math.round((v / maxV) * 100));
  const idx = Math.min(HM_RAMPS.density.length - 1, Math.floor((pct / 101) * HM_RAMPS.density.length));
  return HM_RAMPS.density[idx];
}

function renderAdLoadHeatmap(channelId) {
  if (!channelId) return '';
  let html = '<div class="card">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + t('adload_hourly_pressure_title') + '</h3>' +
    infoIcon(t('adload_hourly_pressure_tooltip')) +
    '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;">';
  html += '<button type="button" class="icon-btn" id="adHmPrevWeekBtn" title="' + t('adload_prev_week_title') + '">\\u2190 ' + t('week') + '</button>';
  html += '<input type="date" id="adHmWeekStart" value="' + adHmDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="adHmNextWeekBtn" title="' + t('adload_next_week_title') + '">' + t('week') + ' \\u2192</button>';
  html += '<button type="button" class="icon-btn" id="adHmTodayBtn" title="' + t('adload_back_to_current_week') + '">' + t('today') + '</button>';
  html += '</div></div>';
  html += '<div id="adHmGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="adHmDetail">' + t('adload_click_cell_hint') + '</div>';
  html += '</div>';
  return html;
}

function adHmRenderGrid(heatmap) {
  const grid = document.getElementById('adHmGrid');
  if (!grid) return;
  const avails = tzRemapWeekGrid(heatmap.avails, (document.getElementById('adHmWeekStart') || {}).value, null);
  const known = avails.flat().filter((v) => v != null);
  const maxV = known.length ? Math.max(...known) : 0;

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
      const v = avails[d][h];
      const label = v == null ? t('adload_no_data') : v + ' avail' + (v > 1 ? 's' : '');
      html += '<button type="button" class="hm-cell" style="background:' + adHmColorFor(v, maxV) + '" data-day="' + d + '" data-hour="' + h + '" title="' + esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h : ' + label + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const v = avails[d][h];
      const text = v == null
        ? esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h \\u00b7 ' + t('adload_no_data_hour')
        : esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h \\u00b7 ' + v + ' avail' + (v > 1 ? 's' : '');
      document.getElementById('adHmDetail').textContent = text;
    });
  });
}

async function adHmRefresh(channelId) {
  const grid = document.getElementById('adHmGrid');
  const weekStartInput = document.getElementById('adHmWeekStart');
  if (!grid || !weekStartInput || !weekStartInput.value) return;

  grid.innerHTML = '<div class="empty">' + t('loading') + '</div>';
  try {
    const res = await fetch(
      '/channel-ad-load-hourly?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStartInput.value),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      grid.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    adHmRenderGrid(data.heatmap);
  } catch {
    grid.innerHTML = '<div class="empty">' + t('adload_network_error_retry') + '</div>';
  }
}

function initAdLoadHeatmap(channelId) {
  const dateInput = document.getElementById('adHmWeekStart');
  if (!dateInput) return; // card wasn't rendered — same OKAST/channelId gating as the rest of the Ad Load Profile card

  const todayBtn = document.getElementById('adHmTodayBtn');
  const prevWeekBtn = document.getElementById('adHmPrevWeekBtn');
  const nextWeekBtn = document.getElementById('adHmNextWeekBtn');

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    adHmRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = adHmDefaultWeekStart();
    adHmRefresh(channelId);
  });
  // Same "always relative to what's currently in the input, so
  // repeated clicks walk continuously" reasoning as the DNA and
  // Content tabs' own equivalent buttons — Cédric's explicit request,
  // once he confirmed the Timeline already handled this fine but the
  // week-based date pickers elsewhere didn't make forward navigation
  // discoverable.
  if (prevWeekBtn) {
    prevWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      adHmRefresh(channelId);
    });
  }
  if (nextWeekBtn) {
    nextWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      adHmRefresh(channelId);
    });
  }

  adHmRefresh(channelId);
}

// ---------------------------------------------------------------------
// Ad Server fill-rate heatmap — Cédric's explicit first objective for
// the Ad Server integration: compare scheduled SCTE breaks against
// what the Ad Server actually did with them (GET /channel-ad-fill-heatmap,
// routes/adload.js), as a day x hour grid mirroring the "Pression
// publicitaire horaire" heatmap above — same markup classes, own
// independent state/ids, own week navigator.
// ---------------------------------------------------------------------

function adFillHmDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

// Cédric's own confirmed 3-state distinction must stay visually
// legible, not collapse into a single gradient: an hour where EVERY
// scheduled break got NO_REQUEST (the player never even asked the ad
// server) is a genuinely different finding from a real-but-low fill
// rate (real requests landed, just not commercially filled) — the
// FIRST is a technical integration gap, the SECOND is a commercial
// one. Rendered as a neutral gray rather than folded into the red end
// of the fill-rate gradient, which would visually equate "no data at
// all" with "bad fill rate" — two different findings that would
// otherwise look identical at a glance.
function adFillHmColorFor(cell) {
  if (!cell) return 'var(--line)'; // no breaks scheduled this hour at all — nothing to measure
  if (cell.total_breaks === cell.no_request) return 'var(--gray)';
  const pct = cell.fill_rate_pct || 0;
  const ramp = HM_RAMPS.fillrate;
  const idx = Math.min(ramp.length - 1, Math.floor((pct / 101) * ramp.length));
  return ramp[idx];
}

function renderAdFillRateHeatmap(channelId) {
  if (!channelId) return '';
  let html = '<div class="card">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + t('adload_fill_rate_title') + '</h3>' +
    infoIcon(t('adload_fill_rate_tooltip')) +
    '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;">';
  html += '<button type="button" class="icon-btn" id="adFillHmPrevWeekBtn" title="' + t('adload_prev_week_title') + '">\\u2190 ' + t('week') + '</button>';
  html += '<input type="date" id="adFillHmWeekStart" value="' + adFillHmDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="adFillHmNextWeekBtn" title="' + t('adload_next_week_title') + '">' + t('week') + ' \\u2192</button>';
  html += '<button type="button" class="icon-btn" id="adFillHmTodayBtn" title="' + t('adload_back_to_current_week') + '">' + t('today') + '</button>';
  html += '</div></div>';
  html += '<div class="hm-legend">' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:var(--gray);"></span>' + t('adload_legend_no_request') + '</span>' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:' + HM_RAMPS.fillrate[0] + ';"></span>' + t('adload_legend_poorly_filled') + '</span>' +
    '<span class="hm-legend-item"><span class="hm-legend-swatch" style="background:' + HM_RAMPS.fillrate[HM_RAMPS.fillrate.length - 1] + ';"></span>' + t('adload_legend_well_filled') + '</span>' +
    '</div>';
  html += '<div id="adFillHmGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="adFillHmDetail">' + t('adload_click_cell_hint') + '</div>';
  html += '</div>';
  return html;
}

function adFillHmRenderGrid(heatmap) {
  const grid = document.getElementById('adFillHmGrid');
  if (!grid) return;
  const cells = tzRemapWeekGrid(heatmap.cells, (document.getElementById('adFillHmWeekStart') || {}).value, null);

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
      const cell = cells[d][h];
      const label = !cell
        ? t('adload_no_break_scheduled')
        : cell.total_breaks === cell.no_request
          ? cell.total_breaks + ' ' + t('adload_break_word') + (cell.total_breaks > 1 ? 's' : '') + ', ' + t('adload_no_request_sent')
          : cell.fill_rate_pct + '% ' + t('adload_filled_word') + ' (' + cell.filled + '/' + cell.total_breaks + ')';
      html += '<button type="button" class="hm-cell" style="background:' + adFillHmColorFor(cell) + '" data-day="' + d + '" data-hour="' + h + '" title="' + esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h : ' + label + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.hm-cell').forEach((cellEl) => {
    cellEl.addEventListener('click', () => {
      const d = Number(cellEl.dataset.day);
      const h = Number(cellEl.dataset.hour);
      const cell = cells[d][h];
      const text = !cell
        ? esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h \\u00b7 ' + t('adload_no_break_scheduled')
        : esc(heatmap.days[d]) + ' ' + h + 'h\\u2013' + ((h + 1) % 24) + 'h \\u00b7 ' + cell.filled + ' ' + t('adload_filled_plural_word') + (cell.filled > 1 ? 's' : '') + ', ' + cell.not_filled + ' ' + t('adload_not_filled_word') + (cell.not_filled > 1 ? 's' : '') + ', ' + cell.no_request + ' ' + t('adload_no_request_word') + ' (' + t('adload_out_of') + ' ' + cell.total_breaks + ' ' + t('adload_break_word') + (cell.total_breaks > 1 ? 's' : '') + ')';
      document.getElementById('adFillHmDetail').textContent = text;
    });
  });
}

async function adFillHmRefresh(channelId) {
  const grid = document.getElementById('adFillHmGrid');
  const weekStartInput = document.getElementById('adFillHmWeekStart');
  if (!grid || !weekStartInput || !weekStartInput.value) return;

  grid.innerHTML = '<div class="empty">' + t('loading') + '</div>';
  try {
    const res = await fetch(
      '/channel-ad-fill-heatmap?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStartInput.value),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      grid.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    if (!data.heatmap) {
      grid.innerHTML = '<div class="empty">' + t('adload_no_breaks_this_week') + '</div>';
      return;
    }
    adFillHmRenderGrid(data.heatmap);
    // A warning here means the heatmap is technically real but
    // uninterpretable AS a fill-rate finding — every cell would show
    // NO_REQUEST simply because the Ad Server itself couldn't be
    // reached, not because nothing was requested. Surfaced directly
    // in the detail line rather than silently, so this never reads as
    // "100% technical failure across the board" when it's actually
    // "the fetch itself failed".
    if (data.ad_serving_warning) {
      const detail = document.getElementById('adFillHmDetail');
      if (detail) detail.textContent = '\u26a0 ' + data.ad_serving_warning;
    }
  } catch {
    grid.innerHTML = '<div class="empty">' + t('adload_network_error_retry') + '</div>';
  }
}

function initAdFillRateHeatmap(channelId) {
  const dateInput = document.getElementById('adFillHmWeekStart');
  if (!dateInput) return;

  const todayBtn = document.getElementById('adFillHmTodayBtn');
  const prevWeekBtn = document.getElementById('adFillHmPrevWeekBtn');
  const nextWeekBtn = document.getElementById('adFillHmNextWeekBtn');

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    adFillHmRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = adFillHmDefaultWeekStart();
    adFillHmRefresh(channelId);
  });
  if (prevWeekBtn) {
    prevWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      adFillHmRefresh(channelId);
    });
  }
  if (nextWeekBtn) {
    nextWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      adFillHmRefresh(channelId);
    });
  }

  adFillHmRefresh(channelId);
}

// Break-spacing alert (2026-09-30, Cédric: detect intervals shorter than
// the ~12 min platforms ask for). Shown only when at least one interval
// is under the target; the headline is stronger when the AVERAGE itself
// is under it. All numbers come from computeBreakSpacing (lib/adload.js).
var adLoadSpacingTarget = null;
var adLoadCurrentChannelId = null;
function adLoadSetSpacingTarget(v) {
  const n = Number(v);
  adLoadSpacingTarget = Number.isFinite(n) && n >= 1 && n <= 60 ? n : null;
  if (adLoadCurrentChannelId) adLoadRefresh(adLoadCurrentChannelId);
}

function adLoadFmtSeconds(sec) {
  const s = Math.round(sec);
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ' min' + (r ? ' ' + String(r).padStart(2, '0') + ' s' : '');
}

function adLoadSpacingSwatch(color, label, hatched) {
  const bg = hatched ? 'repeating-linear-gradient(45deg,' + color + ' 0 3px,transparent 3px 6px)' : color;
  return '<span><span style="display:inline-block; width:10px; height:10px; background:' + bg + '; border:1px solid ' + color + '; border-radius:2px; margin-right:6px;"></span>' + label + '</span>';
}

// Histogramme des ecarts (une barre par minute entiere, derniere = 30+),
// chevauchements a part (hachures) : ils ne sont PAS un ecart mesurable.
function adLoadSpacingHistogramHtml(bs) {
  const hist = bs.histogram || [];
  const maxN = Math.max(1, bs.overlap_count || 0, ...hist);
  const H = 150;
  const target = bs.target_minutes;
  const forb = bs.forbidden_max_minutes;
  const bar = (n, color, hatched, title) => {
    const h = n ? Math.max(2, Math.round((n / maxN) * H)) : 0;
    const bg = hatched ? 'repeating-linear-gradient(45deg,' + color + ' 0 4px,transparent 4px 8px)' : color;
    return '<div title="' + esc(title) + '" style="flex:1 1 0; display:flex; flex-direction:column; justify-content:flex-end; height:' + H + 'px;">' +
      '<div style="height:' + h + 'px; background:' + bg + '; border-top:' + (hatched ? '1px solid ' + color : 'none') + '; border-radius:2px 2px 0 0;"></div></div>';
  };
  let bars = bar(bs.overlap_count || 0, 'var(--blue)', true, t('adload_spacing_tile_overlap') + ' : ' + (bs.overlap_count || 0));
  bars += '<div style="width:10px; flex:none;"></div>';
  let labels = '<div style="flex:1 1 0;"></div><div style="width:10px; flex:none;"></div>';
  for (let x = 0; x < hist.length; x++) {
    const last = x === hist.length - 1;
    const color = x < forb ? 'var(--red)' : (x < target ? 'var(--amber)' : 'var(--green)');
    const label = (last ? x + '+' : x + '\\u2013' + (x + 1)) + ' min : ' + hist[x];
    bars += bar(hist[x], color, false, label);
    labels += '<div style="flex:1 1 0; font-size:10px; color:var(--gray); text-align:center;">' + (x % 5 === 0 || last ? (last ? x + '+' : x) : '') + '</div>';
  }
  const n = hist.length + 1;
  const pos = (m) => 'calc((100% - 10px) * ' + (1 + m) + ' / ' + n + ' + 10px)';
  let html = '<div style="position:relative; padding-top:22px;">';
  html += '<div style="position:absolute; left:' + pos(forb) + '; top:0; bottom:30px; border-left:1.5px dashed var(--red); pointer-events:none;"></div>';
  html += '<div style="position:absolute; left:' + pos(forb) + '; top:0; transform:translateX(-100%); padding-right:5px; font-size:10px; color:var(--red); white-space:nowrap;">' + esc(t('adload_spacing_marker_forbidden')) + '</div>';
  if (target > forb) {
    html += '<div style="position:absolute; left:' + pos(target) + '; top:0; bottom:30px; border-left:1.5px dashed var(--green); pointer-events:none;"></div>';
    html += '<div style="position:absolute; left:' + pos(target) + '; top:0; padding-left:5px; font-size:10px; color:var(--green); white-space:nowrap;">' + esc(t('adload_spacing_marker_target')) + ' ' + target + ' min</div>';
  }
  html += '<div style="display:flex; gap:2px; align-items:flex-end; border-bottom:1px solid var(--line);">' + bars + '</div>';
  html += '<div style="display:flex; gap:2px; margin-top:5px;">' + labels + '</div>';
  html += '<div style="display:flex; justify-content:space-between; font-size:10px; color:var(--gray); margin-top:3px;"><span>\\u2191 ' + esc(t('adload_spacing_axis_overlap')) + '</span><span>' + esc(t('adload_spacing_axis_minutes')) + ' \\u2192</span></div>';
  html += '</div>';
  html += '<div style="display:flex; gap:16px; flex-wrap:wrap; font-size:12px; color:var(--gray); margin-top:10px;">' +
    adLoadSpacingSwatch('var(--red)', esc(t('adload_spacing_legend_forbidden'))) +
    adLoadSpacingSwatch('var(--amber)', esc(t('adload_spacing_legend_below'))) +
    adLoadSpacingSwatch('var(--green)', esc(t('adload_spacing_legend_ok'))) +
    adLoadSpacingSwatch('var(--blue)', esc(t('adload_spacing_legend_overlap')), true) + '</div>';
  return html;
}

// Part d'intervalles sous la cible, par heure UTC (une PART, pas un compte :
// un compte brut ne distingue pas une heure mal reglee d'une heure chargee).
function adLoadSpacingHourStripHtml(bs) {
  const shortH = tzRotate24(bs.short_by_hour_utc || []);
  const totH = tzRotate24(bs.intervals_by_hour_utc || []);
  if (!totH.length) return '';
  const H = 100;
  let bars = '';
  let axis = '';
  for (let h = 0; h < 24; h++) {
    const tot = totH[h] || 0;
    const share = tot ? shortH[h] / tot : null;
    const color = share == null ? 'var(--line)' : (share >= 0.85 ? 'var(--red)' : (share >= 0.5 ? 'var(--amber)' : 'var(--gray)'));
    const label = share != null && (share >= 0.85 || share < 0.3) ? '<div style="font-size:10px; text-align:center; height:14px;">' + Math.round(share * 100) + '</div>' : '<div style="height:14px;"></div>';
    const title = h + 'h ' + tzLabel() + ' : ' + (share == null ? t('hm_no_data') : shortH[h] + ' / ' + tot + ' (' + Math.round(share * 100) + '%)');
    bars += '<div title="' + esc(title) + '" style="flex:1 1 0; display:flex; flex-direction:column; justify-content:flex-end; height:' + (H + 14) + 'px;">' + label +
      '<div style="height:' + (share == null ? 2 : Math.max(2, Math.round(share * H))) + 'px; background:' + color + '; border-radius:3px 3px 0 0;"></div></div>';
    axis += '<div style="flex:1 1 0; font-size:10px; color:var(--gray);">' + (h % 2 === 0 ? h + 'h' : '') + '</div>';
  }
  let html = '<div style="position:relative;">';
  html += '<div style="position:absolute; left:0; right:0; top:' + (14 + Math.round(H * 0.5)) + 'px; border-top:1px dashed var(--gray); pointer-events:none;"></div>';
  html += '<div style="display:flex; gap:3px; align-items:flex-end; border-bottom:1px solid var(--line);">' + bars + '</div>';
  html += '<div style="display:flex; gap:3px; margin-top:5px;">' + axis + '</div></div>';
  html += '<div style="display:flex; gap:16px; flex-wrap:wrap; font-size:12px; color:var(--gray); margin-top:8px;">' +
    adLoadSpacingSwatch('var(--red)', '\\u2265 85 %') + adLoadSpacingSwatch('var(--amber)', '50\\u201385 %') + adLoadSpacingSwatch('var(--gray)', '&lt; 50 %') +
    '<span>' + esc(t('adload_spacing_hour_note')) + '</span></div>';
  return html;
}

function adLoadSpacingTableHtml(bs) {
  const fmt = (iso) => esc(tzMdHmsLabel(iso));
  const kindLabel = { chained: t('adload_spacing_kind_chained'), forbidden: t('adload_spacing_kind_forbidden'), below: t('adload_spacing_kind_below') };
  const kindColor = { chained: 'var(--red)', forbidden: 'var(--red)', below: 'var(--amber)' };
  const tag = (label, color) => '<span style="font-size:12px; color:' + color + '; border:1px solid ' + color + '; border-radius:5px; padding:2px 7px; white-space:nowrap;">' + esc(label) + '</span>';
  let rows = '';
  (bs.worst_intervals || []).slice(0, 5).forEach((w) => {
    rows += '<tr><td>' + fmt(w.from) + ' \\u2192 ' + fmt(w.to).slice(6) + '</td><td style="text-align:right;">' + adLoadFmtSeconds(w.interval_s) + '</td><td style="text-align:right;">' + adLoadFmtSeconds(w.content_s) + '</td><td style="text-align:right;">' + (w.prev_duration_s != null ? adLoadFmtSeconds(w.prev_duration_s) : '\\u2014') + '</td><td style="text-align:right;">' + tag(kindLabel[w.kind] || w.kind, kindColor[w.kind] || 'var(--amber)') + '</td></tr>';
  });
  (bs.overlap_examples || []).slice(0, 3).forEach((o) => {
    rows += '<tr><td>' + fmt(o.from) + ' \\u2192 ' + fmt(o.to).slice(6) + '</td><td style="text-align:right;">' + adLoadFmtSeconds(o.gap_s) + '</td><td style="text-align:right;">\\u2014</td><td style="text-align:right;">' + adLoadFmtSeconds(o.prev_duration_s) + '</td><td style="text-align:right;">' + tag(t('adload_spacing_kind_overlap'), 'var(--blue)') + '</td></tr>';
  });
  if (!rows) return '';
  let html = '<table class="adload-spacing-table" style="width:100%; border-collapse:collapse; font-size:13px;"><thead><tr style="color:var(--gray); font-size:11px; text-transform:uppercase; text-align:left;"><th>' + esc(t('adload_spacing_col_pair')) + '</th><th style="text-align:right;">' + esc(t('adload_spacing_col_gap')) + '</th><th style="text-align:right;">' + esc(t('adload_spacing_col_content')) + '</th><th style="text-align:right;">' + esc(t('adload_spacing_col_prev')) + '</th><th style="text-align:right;">' + esc(t('adload_spacing_col_kind')) + '</th></tr></thead><tbody>' + rows + '</tbody></table>';
  html += '<p class="hint" style="margin-top:8px;">' + t('adload_spacing_table_note') + '</p>';
  return html;
}

function adLoadSpacingCardHtml(bs) {
  if (!bs) return '';
  let inner = '<div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap; margin-bottom:12px; font-size:13px;">' +
    '<label>' + t('adload_spacing_target_label') + ' : <input type="number" id="adLoadSpacingTarget" min="1" max="60" step="1" value="' + esc(String(bs.target_minutes)) + '" style="width:64px;" onchange="adLoadSetSpacingTarget(this.value)"></label>' +
    '<span class="hint">' + esc(t('adload_spacing_fixed_note')) + ' ' + bs.forbidden_max_minutes + ' min</span></div>';
  inner += '<div class="kpi-row">';
  inner += kpiCard(t('adload_spacing_tile_avg'), bs.avg_interval_min + ' min', t('adload_spacing_s2s') + ' ' + bs.avg_start_to_start_min + ' min \\u00b7 ' + bs.intervals_count + ' ' + t('adload_spacing_intervals') + (bs.gaps_excluded ? ' \\u00b7 ' + bs.gaps_excluded + ' ' + t('adload_spacing_holes') : ''), t('adload_spacing_tooltip'));
  inner += kpiCard(t('adload_spacing_tile_median'), bs.median_interval_min + ' min', 'min ' + bs.min_interval_min + ' \\u00b7 max ' + bs.max_interval_min, '');
  inner += kpiCard(t('adload_spacing_tile_below') + ' ' + bs.target_minutes + ' min', bs.below_target_pct + '%', bs.below_target_count + ' ' + t('adload_spacing_intervals'), '');
  inner += kpiCard(t('adload_spacing_tile_forbidden'), bs.forbidden_count, bs.forbidden_pct + '%' + (bs.chained_count ? ' \\u00b7 ' + bs.chained_count + ' ' + t('adload_spacing_chained_word') : ''), t('adload_spacing_forbidden_tooltip'));
  inner += kpiCard(t('adload_spacing_tile_overlap'), bs.overlap_count, bs.overlap_pct + '% \\u00b7 ' + t('adload_spacing_overlap_foot'), t('adload_spacing_overlap_tooltip'));
  inner += '</div>';
  inner += '<h4 style="margin:16px 0 4px;">' + esc(t('adload_spacing_hist_title')) + '</h4>' + adLoadSpacingHistogramHtml(bs);
  const strip = adLoadSpacingHourStripHtml(bs);
  if (strip) inner += '<h4 style="margin:18px 0 6px;">' + esc(t('adload_spacing_hour_title')) + '</h4>' + strip;
  const table = adLoadSpacingTableHtml(bs);
  if (table) inner += '<h4 style="margin:18px 0 6px;">' + esc(t('adload_spacing_table_title')) + '</h4>' + table;
  return '<div style="margin-top:14px;">' + dnaCard(t('adload_spacing_card_title'), t('adload_spacing_tooltip'), inner) + '</div>';
}

// hourlyTrend, when present (break-level data exists for the
// channel — see computeHourlyTrendSeries, lib/adload.js), takes over
// the trend chart's own x-axis automatically, no selector (Cédric's
// explicit choice). The KPI row above the chart stays computed from
// 'stats' regardless — a whole-period average is still meaningful
// even once the chart itself zooms into hourly detail.
function adLoadStatsBody(stats, hourlyTrend, breakSpacing) {
  if (!stats) {
    return '<div class="empty">' + t('adload_empty_no_data') + '</div>';
  }

  let html = '<div class="kpi-row">';
  html += kpiCard(
    t('adload_breaks_per_day_kpi'),
    stats.avails_per_day_avg,
    'min ' + stats.avails_per_day_min + ' \\u00b7 max ' + stats.avails_per_day_max,
    t('adload_breaks_per_day_tooltip')
  );
  html += kpiCard(
    t('adload_breaks_per_hour_kpi'),
    stats.avails_per_hour_avg,
    '',
    t('adload_breaks_per_hour_tooltip')
  );
  html += kpiCard(
    t('adload_avg_duration'),
    stats.avail_duration_avg_s != null ? stats.avail_duration_avg_s + ' s' : '\\u2014',
    stats.avail_duration_stdev_s != null ? '\\u03c3 ' + stats.avail_duration_stdev_s + ' s' : '',
    t('adload_avg_duration_tooltip')
  );
  html += kpiCard(
    t('adload_theoretical_load'),
    stats.load_pct_avg + '%',
    'min ' + stats.load_pct_min + '% \\u00b7 max ' + stats.load_pct_max + '%',
    t('adload_theoretical_load_tooltip')
  );
  if (breakSpacing) {
    html += kpiCard(
      t('adload_spacing_kpi'),
      breakSpacing.avg_interval_min + ' min',
      breakSpacing.below_target_pct + '% ' + t('adload_spacing_foot_below') + ' ' + breakSpacing.target_minutes + ' min \\u00b7 min ' + breakSpacing.min_interval_min + ' min',
      t('adload_spacing_tooltip')
    );
  }
  html += '</div>';
  html += adLoadSpacingCardHtml(breakSpacing);

  const trend = resolveTrendSeriesAndAvg(stats, hourlyTrend);
  html += adLoadTrendSectionHtml(trend.series, trend.avg);
  if (hourlyTrend && hourlyTrend.series && hourlyTrend.series.length >= 2) {
    html += '<p class="hint" style="margin-top:2px;">' + t('adload_hourly_view_note') + '</p>';
  }

  html += '<div class="hint" style="margin-top:10px;">' + t('adload_imported_period') + ' ' + esc(stats.period.start) + ' \\u2192 ' + esc(stats.period.end) +
    ' (' + stats.period.days + ' ' + t('adload_day_word') + (stats.period.days > 1 ? 's' : '') + ')</div>';

  // Inventory section — separate from the coupures KPIs above by
  // design: those describe what's PROGRAMMED (a count of ad breaks),
  // this describes a DERIVED capacity estimate that depends on an
  // assumption (spot length) the person controls. Keeping them
  // visually distinct avoids implying the inventory numbers are as
  // directly-observed as the coupures ones.
  html += '<div class="ad-load-inventory">';
  html += '<div class="widget-header" style="margin-top:16px;"><h3 style="margin:0; font-size:15px;">' + t('adload_potential_inventory_title') + '</h3>' +
    infoIcon(t('adload_potential_inventory_tooltip')) +
    '</div>';
  html += '<label class="ad-load-spot-length-row">' + t('adload_spot_length_label') + ' <select id="adLoadSpotLengthSelect">';
  for (const s of [60, 45, 30, 15, 10]) {
    html += '<option value="' + s + '"' + (s === adLoadSpotLengthS ? ' selected' : '') + '>' + s + 's</option>';
  }
  html += '</select></label>';
  html += '<div id="adLoadInventoryBody">' + adLoadInventoryBody(stats.series, adLoadSpotLengthS) + '</div>';
  html += '</div>';

  return html;
}

// (Re)binds the spot-length select every time adLoadStatsBody's markup
// is (re)inserted — initial load, a re-import, or switching channels
// all replace #adLoadBody's innerHTML wholesale, which drops whatever
// listener was on the old select along with it. A fixed set of
// standard commercial-unit lengths (60/45/30/15/10s) rather than a
// free-text field — these ARE the real-world standard spot lengths,
// an arbitrary number wouldn't correspond to anything sellable.
function initAdLoadInventoryControls(series) {
  const select = document.getElementById('adLoadSpotLengthSelect');
  const body = document.getElementById('adLoadInventoryBody');
  if (!select || !body) return;

  select.addEventListener('change', () => {
    const v = Number(select.value);
    if (!Number.isFinite(v) || v <= 0) return;
    adLoadSpotLengthS = v;
    body.innerHTML = adLoadInventoryBody(series, adLoadSpotLengthS);
  });
}

// ---------------------------------------------------------------------
// "Pistes publicitaires" — deterministic, threshold-based observations
// synthesized from the Ad Load Profile's own already-computed stats.
// Same discipline as dna-view.js's buildProgrammingInsights: always
// OBSERVATION -> IMPLICATION -> OPTION, never "error -> fix", never an
// automatic value judgment — a channel with a fixed avail-duration
// policy or a high theoretical load isn't wrong, it's a choice, and
// the phrasing always leaves room for that reading. Thresholds are a
// FIRST PASS, not calibrated against real channel data — documented
// as literal numbers so they're easy to find and retune once real
// usage shows whether they're right.
//
// Deliberately built from stats alone, never from the derived
// spot-inventory numbers (computeInventoryStats) — those depend on a
// spot-length the person picks interactively, and insights that
// silently reworded themselves every time that dropdown changed would
// read as flaky rather than analytical.

// Same Monday-snap convention already used throughout this app
// (snapToMondayIso/snapToMondayMs) — reused here purely as a stable
// "which week does this date belong to" bucket key, not for any UI
// week-picker purpose. Deliberately NOT strict ISO-8601 week
// numbering (which has its own year-boundary edge cases) — this only
// needs to count distinct weekly cycles, not compute a display-worthy
// week number.
function mondayOfWeek(dateStr) {
  const d = new Date(dateStr + 'T00:00:00.000Z');
  const day = d.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d.toISOString().slice(0, 10);
}
function distinctWeekCount(dates) {
  return new Set((dates || []).map(mondayOfWeek)).size;
}
// See Axis 5 below for why this is far stricter than the 3-day floor
// (MIN_GROUP_DAYS, defined further down for the EPG correlation axes)
// used elsewhere in this file.
const MIN_WEEKS_FOR_WEEKEND_AXIS = 8;

function buildAdLoadInsights(stats) {
  const insights = [];

  // Axis 1 — coupure duration stability: is duration policy essentially
  // fixed, meaning any load variation comes from break COUNT alone?
  if (stats.avail_duration_avg_s != null && stats.avail_duration_stdev_s != null && stats.avail_duration_avg_s > 0) {
    const relStdevPct = (stats.avail_duration_stdev_s / stats.avail_duration_avg_s) * 100;
    if (relStdevPct < 3) {
      insights.push({
        title: t('adload_insight_fixed_duration_title'),
        body: t('adload_insight_fixed_duration_body_prefix') + stats.avail_duration_avg_s + t('adload_insight_fixed_duration_body_mid') + stats.avail_duration_stdev_s + t('adload_insight_fixed_duration_body_suffix'),
      });
    }
  }

  // Axis 2 — regulatory headroom, informational only — never phrased
  // as legal advice, and explicitly hedged: daily aggregates can't
  // verify per-window compliance (would need the hourly heatmap's
  // real data, once it exists — see renderAdLoadHeatmap above).
  if (stats.load_pct_max != null) {
    if (stats.load_pct_max >= 18) {
      insights.push({
        title: t('adload_insight_load_high_title'),
        body: t('adload_insight_load_high_body_prefix') + stats.load_pct_max + t('adload_insight_load_high_body_mid') + stats.load_pct_avg + t('adload_insight_load_high_body_suffix'),
      });
    } else {
      insights.push({
        title: t('adload_insight_load_headroom_title'),
        body: t('adload_insight_load_headroom_body_prefix') + stats.load_pct_max + t('adload_insight_load_headroom_body_suffix'),
      });
    }
  }

  // Axis 3 — day-to-day load variability.
  if (stats.load_pct_max != null && stats.load_pct_min != null) {
    const spread = Math.round((stats.load_pct_max - stats.load_pct_min) * 10) / 10;
    if (spread > 4) {
      insights.push({
        title: t('adload_insight_variable_load_title'),
        body: t('adload_insight_variable_load_body_prefix') + stats.load_pct_min + t('adload_insight_variable_load_body_mid') + stats.load_pct_max + t('adload_insight_variable_load_body_mid2') + spread + t('adload_insight_variable_load_body_suffix'),
      });
    } else {
      insights.push({
        title: t('adload_insight_stable_load_title'),
        body: t('adload_insight_stable_load_body_prefix') + stats.load_pct_min + t('adload_insight_stable_load_body_mid') + stats.load_pct_max + t('adload_insight_stable_load_body_mid2') + spread + ' ' + t('adload_point_word') + (spread > 1 ? 's' : '') + t('adload_insight_stable_load_body_suffix'),
      });
    }
  }

  // Axis 4 — trend across the imported period (first half vs second
  // half of coupures/day). Needs at least 8 days so each half has a
  // meaningful size (4+ days) — shorter periods are left alone rather
  // than risk reading noise as a trend.
  if (stats.series && stats.series.length >= 8) {
    const n = stats.series.length;
    const half = Math.floor(n / 2);
    const mean = (arr) => arr.reduce((s, r) => s + r.avails_number, 0) / arr.length;
    const firstAvg = mean(stats.series.slice(0, half));
    const secondAvg = mean(stats.series.slice(n - half));
    const deltaPct = firstAvg > 0 ? Math.round(((secondAvg - firstAvg) / firstAvg) * 1000) / 10 : 0;
    if (Math.abs(deltaPct) >= 10) {
      const dir = deltaPct > 0 ? t('adload_trend_up') : t('adload_trend_down');
      insights.push({
        title: t('adload_insight_trend_title_prefix') + dir + t('adload_insight_trend_title_suffix'),
        body: t('adload_insight_trend_body_prefix') + (Math.round(firstAvg * 10) / 10) + t('adload_insight_trend_body_mid') + (Math.round(secondAvg * 10) / 10) + t('adload_insight_trend_body_mid2') + (deltaPct > 0 ? '+' : '') + deltaPct + t('adload_insight_trend_body_suffix'),
      });
    } else {
      insights.push({
        title: t('adload_insight_stable_trend_title'),
        body: t('adload_insight_stable_trend_body'),
      });
    }
  }

  // Axis 5 — weekday vs weekend, prepared ahead of having enough data
  // to trust it. Deliberately gated on DISTINCT WEEKS covered, not
  // just day count like axes 3/4 above — a weekday/weekend split is
  // tied to a weekly CYCLE, so with only 2-3 weekends in the sample a
  // single unusual Saturday could look like "the pattern" when it's
  // really just that one date. MIN_WEEKS_FOR_WEEKEND_AXIS (8) matches
  // the same "8-12 semaines minimum" caution already discussed for
  // this exact axis before it was built — a typical current import
  // (2-3 weeks) will correctly produce NO insight here yet; this
  // starts firing on its own, with no further code changes, the
  // moment enough weeks have actually been imported.
  if (stats.series && distinctWeekCount(stats.series.map((s) => s.date)) >= MIN_WEEKS_FOR_WEEKEND_AXIS) {
    const weekdayLoads = [];
    const weekendLoads = [];
    for (const s of stats.series) {
      const dow = new Date(s.date + 'T00:00:00.000Z').getUTCDay(); // 0=dim, 6=sam
      (dow === 0 || dow === 6 ? weekendLoads : weekdayLoads).push(s.load_pct);
    }
    // A secondary per-bucket floor — the week-count gate above is the
    // real guard, this just protects against a pathological case (e.g.
    // most days missing ad-load data despite spanning 8+ calendar weeks).
    if (weekdayLoads.length >= 5 && weekendLoads.length >= 5) {
      const avg = (arr) => Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10;
      const weekdayAvg = avg(weekdayLoads);
      const weekendAvg = avg(weekendLoads);
      if (Math.abs(weekendAvg - weekdayAvg) >= 2) {
        const dir = weekendAvg > weekdayAvg ? t('adload_higher_on_weekend') : t('adload_lower_on_weekend');
        insights.push({
          title: t('adload_insight_weekend_title'),
          body: t('adload_insight_weekend_body_prefix') + distinctWeekCount(stats.series.map((s) => s.date)) + t('adload_insight_weekend_body_mid') + dir + t('adload_insight_weekend_body_mid2') + weekendAvg + t('adload_insight_weekend_body_mid3') + weekdayAvg + t('adload_insight_weekend_body_suffix'),
        });
      }
    }
  }

  return insights.slice(0, 6); // belt-and-braces cap, mirrors dna-view.js's own pattern
}

// ---------------------------------------------------------------------
// EPG × Ad Load cross-reference — the part identified from the very
// first analysis of this feature as "where it gets genuinely
// interesting": even without per-avail timestamps, having avails
// aggregated PER DAY (lib/adload.js) lets us line each day up against
// that same day's programming structure (lib/daily-epg-profile.js,
// server-joined in routes/adload.js's handleGetAdLoad) to see whether
// ad pressure tracks programming or is independent of it.
// ---------------------------------------------------------------------

function adCrossRefDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

function renderAdLoadCrossReferenceCard(channelId) {
  if (!channelId) return '';
  let html = '<div class="card">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + t('adload_crossref_title') + '</h3>' +
    infoIcon(t('adload_crossref_tooltip')) +
    '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;">';
  html += '<button type="button" class="icon-btn" id="adCrossRefPrevWeekBtn" title="' + t('adload_prev_week_title') + '">\\u2190 ' + t('week') + '</button>';
  html += '<input type="date" id="adCrossRefWeekStart" value="' + adCrossRefDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="adCrossRefNextWeekBtn" title="' + t('adload_next_week_title') + '">' + t('week') + ' \\u2192</button>';
  html += '<button type="button" class="icon-btn" id="adCrossRefTodayBtn" title="' + t('adload_back_to_current_week') + '">' + t('today') + '</button>';
  html += '</div></div>';
  html += '<p class="hint" style="margin-bottom:10px;">' + t('adload_crossref_hint') + '</p>';
  html += '<div id="adLoadCrossRefBody"><div class="empty">' + t('loading') + '</div></div>';
  html += '</div>';
  return html;
}

// stats.series only ever contains days that actually HAVE ad-load
// data (never a fabricated zero for the rest) — matched here by DATE
// (not positional array index, the bug this replaces) since it can
// now be shorter than epgDaily's own fixed 7-day week. A day with
// real EPG but no ad-load import — the common case when browsing
// into a future week, the whole reason this widget can navigate at
// all now — must show a dash in the ad columns, not silently borrow
// some OTHER day's numbers via a mismatched index.
function adLoadCrossReferenceBody(stats, epgDaily, truncated) {
  if (!epgDaily || !epgDaily.length) {
    return '<div class="empty">' + t('adload_no_epg_this_week') + '</div>';
  }
  if (!epgDaily.some((d) => d.program_count > 0)) {
    return '<div class="empty">' + t('adload_no_epg_this_week') + '</div>';
  }

  let html = '';
  if (truncated) {
    html += '<p class="hint" style="margin-bottom:10px;">' + t('adload_truncated_notice') + '</p>';
  }
  const adByDate = new Map((stats && stats.series ? stats.series : []).map((s) => [s.date, s]));
  html += '<div class="rule-table-wrap"><table class="rule-table"><thead><tr>' +
    '<th>' + t('adload_col_day') + '</th><th>' + t('adload_col_avg_slot') + '</th><th>' + t('adload_col_unique_titles') + '</th><th>' + t('adload_col_top_category') + '</th><th>' + t('adload_breaks_per_hour') + '</th><th>' + t('adload_col_load') + '</th>' +
    '</tr></thead><tbody>';
  for (const epg of epgDaily) {
    const ad = adByDate.get(epg.date);
    const hasEpg = epg.program_count > 0;
    html += '<tr>' +
      '<td>' + esc(epg.date) + '</td>' +
      '<td>' + (hasEpg && epg.avg_slot_minutes != null ? esc(epg.avg_slot_minutes + ' min') : '\\u2014') + '</td>' +
      '<td>' + (hasEpg ? esc(String(epg.unique_title_count)) : '\\u2014') + '</td>' +
      '<td>' + (hasEpg && epg.top_category ? esc(epg.top_category.name + ' (' + epg.top_category.pct + '%)') : '\\u2014') + '</td>' +
      '<td>' + (ad ? esc((Math.round((ad.avails_number / 24) * 10) / 10) + ' /h') : '\\u2014') + '</td>' +
      '<td>' + (ad ? esc(ad.load_pct + '%') : '\\u2014') + '</td>' +
      '</tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

// Fetches the week-scoped cross-reference (GET /channel-ad-epg-crossref,
// routes/adload.js) for whatever week is currently in the picker —
// deliberately independent of the main "Ad Load Profile" card's own
// stats (which cover the whole merged history, no navigation), so
// this widget's own week can be browsed freely without affecting or
// being affected by that one.
async function adCrossRefRefresh(channelId) {
  const body = document.getElementById('adLoadCrossRefBody');
  const weekStartInput = document.getElementById('adCrossRefWeekStart');
  if (!body || !weekStartInput || !weekStartInput.value) return;

  body.innerHTML = '<div class="empty">' + t('loading') + '</div>';
  try {
    const res = await fetch(
      '/channel-ad-epg-crossref?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStartInput.value),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      body.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    body.innerHTML = adLoadCrossReferenceBody(data.stats, data.epg_daily, data.epg_daily_truncated);
  } catch {
    body.innerHTML = '<div class="empty">' + t('adload_network_error_retry') + '</div>';
  }
}

function initAdLoadCrossReference(channelId) {
  const dateInput = document.getElementById('adCrossRefWeekStart');
  if (!dateInput) return;

  const todayBtn = document.getElementById('adCrossRefTodayBtn');
  const prevWeekBtn = document.getElementById('adCrossRefPrevWeekBtn');
  const nextWeekBtn = document.getElementById('adCrossRefNextWeekBtn');

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    adCrossRefRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = adCrossRefDefaultWeekStart();
    adCrossRefRefresh(channelId);
  });
  if (prevWeekBtn) {
    prevWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      adCrossRefRefresh(channelId);
    });
  }
  if (nextWeekBtn) {
    nextWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      adCrossRefRefresh(channelId);
    });
  }

  adCrossRefRefresh(channelId);
}

// Splits days into a "low" and "high" group by the given metric
// (median split), and compares average charge (load_pct) between the
// two groups — the mechanism behind each correlation axis below. Only
// days with BOTH a usable metric value and matching ad-load data
// count; returns null rather than a misleading result if either group
// would end up too small to say anything meaningful (MIN_GROUP_DAYS).
// This is a correlation on whatever period happens to be imported —
// deliberately phrased as "observed on this period", never "proven"
// or "causal", in every insight built from it below.
const MIN_GROUP_DAYS = 3;
function correlateLoadAgainst(epgDaily, series, metricFn) {
  const pairs = [];
  for (let i = 0; i < epgDaily.length; i++) {
    const m = metricFn(epgDaily[i]);
    const ad = series[i];
    if (m == null || !ad) continue;
    pairs.push({ metric: m, load: ad.load_pct });
  }
  if (pairs.length < MIN_GROUP_DAYS * 2) return null;

  const sorted = [...pairs].sort((a, b) => a.metric - b.metric);
  const half = Math.floor(sorted.length / 2);
  const lowGroup = sorted.slice(0, half);
  const highGroup = sorted.slice(sorted.length - half);
  if (lowGroup.length < MIN_GROUP_DAYS || highGroup.length < MIN_GROUP_DAYS) return null;

  const avg = (g) => Math.round((g.reduce((s, x) => s + x.load, 0) / g.length) * 10) / 10;
  return { lowAvg: avg(lowGroup), highAvg: avg(highGroup), n: sorted.length };
}

// Correlation axes from Cédric's own original list — implemented here:
// slot length and catalogue diversity (both directly computable from
// daily-epg-profile.js's output). Deliberately NOT implemented yet:
// "sport vs documentaire" (needs a specific category name assumption
// that varies per channel/provider, not generalizable the way slot
// length or title count are) and "week-end vs semaine" (needs several
// full weeks of imported data to be trustworthy — same caution already
// applied to weekday-pattern detection elsewhere in this codebase; a
// single 3-week import isn't enough to tell a real pattern from noise).
function buildEpgCorrelationInsights(stats, epgDaily) {
  if (!epgDaily || epgDaily.length < MIN_GROUP_DAYS * 2) return [];
  const insights = [];

  const slotCorr = correlateLoadAgainst(epgDaily, stats.series, (d) => (d.program_count > 0 ? d.avg_slot_minutes : null));
  if (slotCorr && Math.abs(slotCorr.highAvg - slotCorr.lowAvg) >= 2) {
    const dir = slotCorr.highAvg > slotCorr.lowAvg ? t('adload_higher') : t('adload_lower');
    insights.push({
      title: t('adload_insight_slot_corr_title'),
      body: t('adload_insight_slot_corr_body_prefix') + dir + t('adload_insight_slot_corr_body_mid') + slotCorr.highAvg + t('adload_insight_slot_corr_body_mid2') + slotCorr.lowAvg + t('adload_insight_slot_corr_body_mid3') + slotCorr.n + t('adload_insight_corr_body_suffix'),
    });
  }

  const diversityCorr = correlateLoadAgainst(epgDaily, stats.series, (d) => (d.program_count > 0 ? d.unique_title_count : null));
  if (diversityCorr && Math.abs(diversityCorr.highAvg - diversityCorr.lowAvg) >= 2) {
    const dir = diversityCorr.highAvg > diversityCorr.lowAvg ? t('adload_higher') : t('adload_lower');
    insights.push({
      title: t('adload_insight_diversity_corr_title'),
      body: t('adload_insight_diversity_corr_body_prefix') + dir + t('adload_insight_diversity_corr_body_mid') + diversityCorr.highAvg + t('adload_insight_slot_corr_body_mid2') + diversityCorr.lowAvg + t('adload_insight_diversity_corr_body_mid3') + diversityCorr.n + t('adload_insight_diversity_corr_body_suffix'),
    });
  }

  return insights;
}

// Its own card, gold-bordered via 'next-layer-card' — same dnaCard()
// treatment as dna-view.js's "Pistes de programmation" (the DNA
// insights engine this one is modeled on), for visual consistency
// between the two recommendation sections rather than one looking
// like a bolt-on subsection and the other a first-class card.
function adLoadInsightsCard(stats, epgDaily) {
  const insights = buildAdLoadInsights(stats).concat(buildEpgCorrelationInsights(stats, epgDaily || []));
  if (!insights.length) return '';
  let body = '<p class="hint" style="margin-bottom:10px;">' + t('adload_insights_hint') + '</p>';
  body += insights.map((ins) =>
    '<div class="insight-item"><div class="insight-title">' + esc(ins.title) + '</div><div class="insight-body">' + esc(ins.body) + '</div></div>'
  ).join('');
  return dnaCard(t('adload_insights_title'), t('adload_insights_tooltip'), body, 'next-layer-card');
}

function renderAdLoad(channelId, provider, format) {
  if (!channelId || !isOkastChannel(provider, format)) return '';

  let html = '<div class="card">';
  html += '<div class="widget-header"><h3 style="margin-bottom:0;">Ad Load Profile</h3>' +
    infoIcon(t('adload_profile_tooltip')) +
    '</div>';
  html += '<p class="hint" style="margin-bottom:10px;">' + t('adload_profile_hint') + '</p>';

  html += '<div class="ad-load-import-row">';
  html += '<input type="file" id="adLoadFileInput" accept=".csv" class="hidden">';
  html += '<button type="button" class="btn btn-ghost" id="adLoadImportBtn">' + t('adload_import_btn') + '</button>';
  // Synchro des ad breaks depuis l'API OKAST : seulement si la chaîne a un identifiant FAST OKAST (onglet Check).
  const okastSrc = (typeof sourcesAll !== 'undefined' ? sourcesAll : []).find((x) => x.channelId === channelId && x.okastFastChannelUuid);
  if (okastSrc) {
    html += '<button type="button" class="btn btn-ghost" id="adLoadOkastSyncBtn">' + t('adload_okast_sync_btn') + '</button>';
  }
  // Master-only, same access level as deleteSourceBtn (client/sources.js).
  // A real, full-size text button — not an icon-style one — with
  // wording spelled out in full (Cédric's explicit request: no icon,
  // clear text), so the destructive action reads unambiguously rather
  // than relying on a 🗑 glyph to carry the meaning.
  if (IS_ADMIN) {
    html += '<button type="button" class="btn btn-ghost" id="adLoadDeleteBtn" style="color:var(--red); border-color:var(--red);">' + t('adload_delete_imported_btn') + '</button>';
  }
  html += '<span class="hint" id="adLoadImportStatus" style="margin:0;"></span>';
  html += '</div>';
  html += '<p class="hint" style="margin-top:2px; margin-bottom:10px;">' + t('adload_format_detection_hint') + '</p>';

  html += '<div id="adLoadBody">' + t('loading') + '</div>';
  html += '</div>';
  html += renderAdLoadCrossReferenceCard(channelId);
  html += renderAdLoadHeatmap(channelId);
  html += renderAdFillRateHeatmap(channelId);
  // Insights are their own placeholder, filled in whenever stats
  // load/reload (adLoadRefresh below, and a successful import) — same
  // "populate once async data lands" pattern as #adLoadBody itself,
  // kept as a separate container specifically so the insights card
  // can be its OWN gold-bordered card (dnaCard + 'next-layer-card'),
  // not nested inside the Ad Load Profile card.
  html += '<div id="adLoadInsightsWrap"></div>';
  return html;
}

async function adLoadRefresh(channelId) {
  const body = document.getElementById('adLoadBody');
  if (!body) return;
  adLoadCurrentChannelId = channelId;
  try {
    const res = await fetch('/channel-ad-load?channel_id=' + encodeURIComponent(channelId) + (adLoadSpacingTarget ? '&target_minutes=' + adLoadSpacingTarget : ''), { headers: authHeaders() });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      body.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    body.innerHTML = adLoadStatsBody(data.stats, data.hourly_trend, data.break_spacing);
    // The EPG × Ad Load cross-reference card manages its own
    // independent week-scoped state now (initAdLoadCrossReference /
    // adCrossRefRefresh, called separately) — no longer populated
    // from this card's own (unscoped, whole-history) payload.
    const insightsWrap = document.getElementById('adLoadInsightsWrap');
    if (insightsWrap) insightsWrap.innerHTML = data.stats ? adLoadInsightsCard(data.stats, data.epg_daily) : '';
    if (data.stats) {
      // Inventory (spots/jour) stays keyed on the day-level series
      // deliberately — a "spots per day" estimate wouldn't mean
      // anything computed per-hour instead, unrelated to which
      // granularity the trend chart itself happens to be showing.
      initAdLoadInventoryControls(data.stats.series);
      const trend = resolveTrendSeriesAndAvg(data.stats, data.hourly_trend);
      initAdLoadTrendNav(trend.series, trend.avg);
    }
  } catch {
    body.innerHTML = '<div class="empty">' + t('adload_generic_network_error') + '</div>';
  }
}

// Cédric, 2026-08-25 : "ecrire plus de details" — une vraie liste,
// pas un seul texte concaténé, quand plusieurs avertissements
// arrivent d'un même import (lignes antérieures au premier programme
// EPG connu, colonne mal nommée détectée, etc.).
function renderAdLoadImportWarnings(warnings) {
  if (!warnings || !warnings.length) return '';
  if (warnings.length === 1) return ' ' + esc(warnings[0]);
  return '<ul style="margin:6px 0 0; padding-left:18px;">' + warnings.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>';
}

function initAdLoad(channelId, provider, format) {
  if (!channelId || !isOkastChannel(provider, format)) return;

  const fileInput = document.getElementById('adLoadFileInput');
  const importBtn = document.getElementById('adLoadImportBtn');
  const status = document.getElementById('adLoadImportStatus');
  if (!fileInput || !importBtn) return;

  importBtn.addEventListener('click', () => fileInput.click());

  const importBtnOriginalHtml = importBtn.innerHTML;

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;

    // Cédric, 2026-08-25 : "quand je fait des import de csv add,
    // c'est long et sans retour sur ce qu'il se passe. il faut
    // ameliorer les message set ecrire plus de details. avoir ausi
    // une animation sur le bouton importer, et le bloquer pendant le
    // process." Le bouton lui-même porte le spinner et le texte
    // d'état — pas seulement status à côté, qui pouvait passer
    // inaperçu si l'attention était ailleurs pendant un import long.
    importBtn.disabled = true;
    importBtn.innerHTML = '<span class="btn-spinner"></span>' + t('adload_reading_file');
    status.textContent = '';
    status.className = 'hint';
    try {
      const csv = await file.text();
      importBtn.innerHTML = '<span class="btn-spinner"></span>' + t('adload_importing_prefix') + Math.round(csv.length / 1024) + t('adload_importing_suffix');
      // Single unified endpoint — detects the file's own shape
      // (daily-aggregate vs break-level) server-side rather than
      // making the person pick a matching button (Cédric's explicit
      // request: one import for the whole screen).
      const res = await fetch('/channel-ad-load-import', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId, csv }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.innerHTML = '<strong>' + esc(data.error || t('adload_import_error')) + '</strong>' +
          (data.warnings && data.warnings.length ? renderAdLoadImportWarnings(data.warnings) : '');
        status.className = 'hint err';
      } else if (data.detected_format === 'asrun') {
        // As run (playout) : alimente l'EPG du PASSÉ, pas la charge pub —
        // résumé d'import dédié, rien à rafraîchir côté Ads.
        const a = data.asrun || {};
        let html = '<strong>' + data.imported + ' ' + t('adload_asrun_imported') + '</strong>';
        if (a.period) html += ' \\u2014 ' + t('adload_period_covered_prefix') + esc(String(a.period.start).slice(0, 10)) + ' \\u2192 ' + esc(String(a.period.end).slice(0, 10)) + '.';
        html += ' ' + t('adload_asrun_hint');
        if (data.warnings && data.warnings.length) html += renderAdLoadImportWarnings(data.warnings);
        status.innerHTML = html;
        status.className = data.warnings && data.warnings.length ? 'hint warn' : 'hint';
      } else {
        const formatLabels = { breaks: t('adload_format_breaks'), hourly: t('adload_format_hourly'), daily: t('adload_format_daily') };
        const unitLabels = { breaks: t('adload_break_word'), hourly: t('adload_hour_word'), daily: t('adload_day_word') };
        const unit = unitLabels[data.detected_format] || t('adload_day_word');
        const formatLabel = formatLabels[data.detected_format] || t('adload_format_daily');
        const warnCount = data.warnings ? data.warnings.length : 0;

        // Cédric : "ecrire plus de details" — format détecté nommé
        // explicitement (pas juste déduit du pluriel de l'unité),
        // plage de dates réellement couverte quand disponible
        // (data.stats.period, déjà calculée côté serveur pour la
        // carte quotidienne — jamais recalculée ici), et les
        // avertissements affichés directement dans l'écran plutôt
        // que seulement dans la console (une personne ne devrait pas
        // avoir à ouvrir les devtools pour savoir que des lignes ont
        // été ignorées).
        let html = '<strong>' + data.imported + ' ' + unit + (data.imported > 1 ? 's' : '') + ' ' + t('adload_imported_suffix') + (data.imported > 1 ? 's' : '') + '</strong>' +
          ' \\u2014 ' + t('adload_format_detected_prefix') + esc(formatLabel) + '.';
        if (data.stats && data.stats.period) {
          html += ' ' + t('adload_period_covered_prefix') + esc(data.stats.period.start) + ' \\u2192 ' + esc(data.stats.period.end) + '.';
        }
        if (warnCount) {
          html += renderAdLoadImportWarnings(data.warnings);
        }
        status.innerHTML = html;
        status.className = warnCount ? 'hint warn' : 'hint';
        document.getElementById('adLoadBody').innerHTML = adLoadStatsBody(data.stats, data.hourly_trend, data.break_spacing);
        // The cross-reference card manages its own independent week —
        // a fresh import may have just added data for whatever week
        // is currently displayed there, so it gets its own re-fetch
        // too, same reasoning as the two heatmaps right below it.
        adCrossRefRefresh(channelId);
        const insightsWrap = document.getElementById('adLoadInsightsWrap');
        if (insightsWrap) insightsWrap.innerHTML = data.stats ? adLoadInsightsCard(data.stats, data.epg_daily) : '';
        if (data.stats) {
          initAdLoadInventoryControls(data.stats.series);
          const trend = resolveTrendSeriesAndAvg(data.stats, data.hourly_trend);
          initAdLoadTrendNav(trend.series, trend.avg);
        }
        // The hourly heatmap derives itself from break-level data when
        // it exists (see handleGetAdLoadHourly, routes/adload.js) — a
        // fresh import of ANY format may change what that derivation
        // sees for the currently-displayed week, so it needs its own
        // re-fetch too rather than waiting for the person to touch the
        // week picker themselves. Same reasoning for the fill-rate
        // heatmap right below it — new breaks means new cross-reference
        // material against the Ad Server.
        adHmRefresh(channelId);
        adFillHmRefresh(channelId);
      }
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
    } finally {
      importBtn.disabled = false;
      importBtn.innerHTML = importBtnOriginalHtml;
      fileInput.value = '';
    }
  });

  const okastBtn = document.getElementById('adLoadOkastSyncBtn');
  if (okastBtn) {
    const okastBtnHtml = okastBtn.innerHTML;
    okastBtn.addEventListener('click', async () => {
      okastBtn.disabled = true;
      importBtn.disabled = true;
      okastBtn.innerHTML = '<span class="btn-spinner"></span>' + t('adload_okast_syncing');
      status.textContent = '';
      status.className = 'hint';
      try {
        const res = await fetch('/channel-ad-load-okast-sync', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ channel_id: channelId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          status.innerHTML = '<strong>' + esc(data.error || t('adload_import_error')) + '</strong>';
          status.className = 'hint err';
        } else {
          let msg = '<strong>' + t('adload_okast_sync_done_prefix') + data.fetched + ' ' + t('adload_okast_sync_read') + '</strong> (' + esc(data.start) + ' \\u2192 ' + esc(data.end) + ')';
          if (data.deleted) msg += ' \\u2014 ' + data.deleted + ' ' + t('adload_okast_sync_removed');
          status.innerHTML = msg;
          status.className = 'hint';
          adLoadRefresh(channelId);
          adCrossRefRefresh(channelId);
          adHmRefresh(channelId);
          adFillHmRefresh(channelId);
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
      } finally {
        okastBtn.disabled = false;
        importBtn.disabled = false;
        okastBtn.innerHTML = okastBtnHtml;
      }
    });
  }

  const deleteBtn = document.getElementById('adLoadDeleteBtn');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      const ok = await showConfirmModal(
        t('adload_confirm_delete_title'),
        t('adload_confirm_delete_desc'),
        t('users_delete')
      );
      if (!ok) return;
      deleteBtn.disabled = true;
      status.textContent = t('adload_deleting');
      status.className = 'hint';
      try {
        const res = await fetch('/channel-ad-load?channel_id=' + encodeURIComponent(channelId), {
          method: 'DELETE',
          headers: authHeaders(),
        });
        const data = await res.json();
        if (!res.ok) {
          status.textContent = data.error || t('adload_delete_error');
          status.className = 'hint err';
        } else {
          const d = data.deleted || {};
          const total = (d.daily || 0) + (d.hourly || 0) + (d.breaks || 0);
          status.textContent = total + ' ' + t('adload_row_word') + (total > 1 ? 's' : '') + ' ' + t('adload_deleted_word') + (total > 1 ? 's' : '') +
            ' (' + (d.daily || 0) + ' ' + t('adload_format_daily') + ', ' + (d.hourly || 0) + ' ' + t('adload_format_hourly') + ', ' + (d.breaks || 0) + ' ' + t('adload_format_breaks') + ').';
          status.className = 'hint';
          // Same full refresh posture as a successful import — every
          // widget this data could have fed (daily stats, EPG
          // cross-reference, insights, hourly heatmap) needs to reflect
          // the now-empty state rather than keep showing stale numbers.
          document.getElementById('adLoadBody').innerHTML = adLoadStatsBody(null);
          adCrossRefRefresh(channelId);
          const insightsWrap = document.getElementById('adLoadInsightsWrap');
          if (insightsWrap) insightsWrap.innerHTML = '';
          adHmRefresh(channelId);
          adFillHmRefresh(channelId);
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
      } finally {
        deleteBtn.disabled = false;
      }
    });
  }

  adLoadRefresh(channelId);
  initAdLoadCrossReference(channelId);
  initAdLoadHeatmap(channelId);
  initAdFillRateHeatmap(channelId);
}

// Orchestrates the whole Ads tab from a single call site — used by
// every place that already loads a channel's Analyse view (a fresh
// check, picking a memorized channel, or "Actualiser") instead of
// each of those three repeating the same "render into #adsResults,
// init it, toggle the tab button" sequence. Replaces what used to be
// an ad-load card embedded directly in the Analyse tab's own HTML
// (pre-1.6.12) — the whole point of the split (Cédric's request) was
// exactly this: one place that knows whether the tab should exist at
// all for the current channel, not that decision duplicated at every
// call site.
function refreshAdsTab(channelId, provider, format) {
  const tabBtn = document.getElementById('adsTabBtn');
  const container = document.getElementById('adsResults');
  const eligible = Boolean(channelId) && isOkastChannel(provider, format);

  if (tabBtn) {
    tabBtn.classList.toggle('hidden', !eligible);
    // The Ads tab was the active one and just became ineligible (e.g.
    // switched from an OKAST channel to one that isn't) — left as-is,
    // it would show stale content behind a now-hidden, unclickable tab
    // button. Redirect to Analyse rather than leave that dangling.
    if (!eligible && tabBtn.classList.contains('active')) {
      activateTab('analyse');
    }
  }

  if (container) {
    container.innerHTML = eligible ? renderAdLoad(channelId, provider, format) : '';
    if (eligible) initAdLoad(channelId, provider, format);
  }
}
`;
