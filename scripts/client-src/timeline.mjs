// Source du module client timeline.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// timeline.js (client) — horizontal EPG timeline: X-axis is time, one
// 4-hour window fills the page width, each program is a positioned
// block (image + title). Lives in the Analyse tab, alongside the DNA
// profile — both operate on the same last-analyzed report.programs.
// ---------------------------------------------------------------------
export const file = "timeline.js";
export const exportName = "TIMELINE_JS";
export const header =
  '// timeline.js (client) — horizontal EPG timeline (Analyse tab).\n' +
  '// One 4h window fills the page width; each program is a block\n' +
  '// positioned by exact start/end (finer than the 5-minute grid the\n' +
  '// ruler shows) with a 16:9 thumbnail + title. Overlapping programs\n' +
  '// (bad data — Doctor already flags these) are not stacked into\n' +
  '// multiple rows in v1; they simply overlap visually.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
let tlPrograms = [];
let tlChannelId = null;
let tlErrorStarts = new Set(); // start (ISO) of programs Doctor flagged as an error, on THIS check only
let tlWindowStart = null; // ms epoch (UTC), start of the visible 4h window
let tlLoadedStart = null; // ms epoch — bounds of what's currently in tlPrograms
let tlLoadedEnd = null;
// Ad break markers overlay (Cédric's explicit request) — deliberately
// NOT cached incrementally like tlLoadedStart/tlLoadedEnd above:
// break volume per 4h window is typically tiny, so a fresh fetch
// every time the window changes is cheap and far simpler than
// duplicating that whole range-caching machinery for a purely
// decorative overlay. Never blocks program rendering — fetched in
// parallel, rendered separately once it lands (see
// tlFetchAndRenderAdBreaks below).
let tlAdBreaks = [];
// SCTE-35 markers seen in the stream while someone played it (Stream
// tab, 1.9.105) and the intervals during which a session was watching.
let tlStreamEvents = [];
let tlStreamCoverage = [];
const TL_SCTE_MATCH_MS = 10000;
const TL_SCTE_SHIFT_MS = 90000;
const TL_WINDOW_MS = 4 * 60 * 60 * 1000;
// 1.10.51 : sous ce seuil (% de la fenêtre de 4 h, ~11 px), la vignette est un simple trait (sans image ni titre) pour ne pas paraître empiéter sur sa voisine.
const TL_NARROW_PCT = 0.8;
const TL_HOUR_MS = 60 * 60 * 1000;
// Cédric, 2026-08-30 : traduction complète de la Frise/Semaine —
// TL_DAY_NAMES/TL_MONTH_NAMES en fonctions (pas de vraies const
// figées) puisque la langue peut changer en cours de session
// (sélecteur FR/EN dans l'en-tête, sans rechargement) — une vraie
// const évaluée une seule fois au chargement resterait figée dans la
// langue initiale.
function tlDayNames() {
  return [0, 1, 2, 3, 4, 5, 6].map((i) => t('tl_day_' + i));
}
function tlMonthNames() {
  return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => t('tl_month_' + i));
}

function tlFmtHM(ms) {
  return tzHM(ms);
}

function tlFmtDay(ms) {
  const d = tzShift(ms);
  return tlDayNames()[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + tlMonthNames()[d.getUTCMonth()];
}

const LEFT_ARROW = '\u2190';
const RIGHT_ARROW = '\u2192';
const TODAY_LABEL = t('today');
const WEEK_TOGGLE_TOOLTIP = t('tl_week_toggle_tooltip');

function renderTimeline(programs, channelId) {
  const usable = (programs || []).filter((p) => p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)));
  // Render the shell even with zero programs as long as there's a
  // channelId to bootstrap from (channel picked from the memorized
  // list, no live check) — initTimeline() fills it in via its own
  // fetch. Only truly empty (no programs AND no channelId) skips the
  // card entirely.
  if (!usable.length && !channelId) return '';

  let html = '<div class="card">';
  html += '<div class="tl-header">';
  // Cedric, 2026-08-26 : nouveau toggle Frise/Semaine sur la meme
  // carte -- jamais deux cartes separees, jamais visibles en meme
  // temps. Frise reste le comportement historique par defaut.
  html += '<div style="display:flex; align-items:center; gap:8px;">';
  html += '<div class="view-toggle" id="tlViewToggle">';
  html += '<button type="button" class="view-toggle-btn active" data-view="frise">' + esc(t('tl_frise_tab')) + '</button>';
  html += '<button type="button" class="view-toggle-btn" data-view="week">' + esc(t('week')) + '</button>';
  html += '</div>';
  html += infoIcon(WEEK_TOGGLE_TOOLTIP);
  html += '</div>';
  html += '<div class="tl-nav" id="tlFriseNav">';
  html += '<button class="icon-btn" id="timelinePrevBtn" title="' + esc(t('tl_prev_4h_title')) + '">' + LEFT_ARROW + ' 4h</button>';
  html += '<span class="tl-window-label" id="timelineWindowLabel"></span>';
  html += '<button class="icon-btn" id="timelineNextBtn" title="' + esc(t('tl_next_4h_title')) + '">4h ' + RIGHT_ARROW + '</button>';
  html += '<button class="icon-btn" id="timelineTodayBtn" title="' + esc(t('tl_back_to_now_title')) + '">' + TODAY_LABEL + '</button>';
  html += '<input type="datetime-local" id="timelineDateJump" title="' + esc(t('tl_date_jump_title')) + '">';
  html += '</div>';
  html += '<div class="tl-nav hidden" id="tlWeekNav">';
  html += '<button class="icon-btn" id="weekPrevBtn" title="' + esc(t('tl_prev_week_title')) + '">' + LEFT_ARROW + ' ' + esc(t('week')) + '</button>';
  html += '<input type="date" id="weekStart" value="' + weekViewDefaultStart() + '">';
  html += '<button class="icon-btn" id="weekNextBtn" title="' + esc(t('tl_next_week_title')) + '">' + esc(t('week')) + ' ' + RIGHT_ARROW + '</button>';
  html += '<button class="icon-btn" id="weekTodayBtn" title="' + esc(t('tl_back_to_week_title')) + '">' + TODAY_LABEL + '</button>';
  html += '</div>';
  html += '</div>';
  html += '<p class="hint" id="tlFriseHint" style="margin-bottom:10px;">' + t('tl_frise_hint') + '</p>';
  html += '<p class="hint hidden" id="tlWeekHint" style="margin-bottom:10px;">' + t('tl_week_hint') + '</p>';

  html += '<div id="tlFriseView">';
  html += '<div class="tl-ruler" id="timelineRuler"></div>';
  html += '<div class="tl-adbreaks-ruler" id="timelineAdBreaksRuler"></div>';
  html += '<div class="tl-streambreaks-ruler hidden" id="timelineStreamBreaksRuler"></div>';
  html += '<div class="tl-stream-legend hidden" id="timelineStreamLegend"></div>';
  html += '<div class="tl-track-wrap">';
  html += '<div class="tl-track" id="timelineTrack"></div>';
  html += '</div>';
  html += '<div class="tl-details hidden" id="timelineDetails"></div>';
  html += '</div>';

  html += '<div id="tlWeekView" class="hidden">' + weekViewGridShell() + '</div>';

  html += '</div>';
  return html;
}

function tlRenderWindow() {
  const windowEnd = tlWindowStart + TL_WINDOW_MS;

  let rulerHtml = '';
  for (let h = 0; h <= 4; h++) {
    const leftPct = (h / 4) * 100;
    const isEdge = h === 0 || h === 4;
    rulerHtml += '<div class="tl-tick' + (isEdge ? ' tl-tick-edge' : '') + '" style="left:' + leftPct + '%;">';
    if (h < 4) rulerHtml += '<span class="tl-tick-label">' + tlFmtHM(tlWindowStart + h * TL_HOUR_MS) + '</span>';
    rulerHtml += '</div>';
    if (h < 4) {
      const halfPct = ((h + 0.5) / 4) * 100;
      rulerHtml += '<div class="tl-tick tl-tick-minor" style="left:' + halfPct + '%;"></div>';
    }
  }
  document.getElementById('timelineRuler').innerHTML = rulerHtml;

  const visible = tlPrograms
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => {
      const s = Date.parse(p.start), e = Date.parse(p.end);
      return e > tlWindowStart && s < windowEnd;
    });

  let blocksHtml = '';
  for (const { p, idx } of visible) {
    const realStart = Date.parse(p.start);
    const realEnd = Date.parse(p.end);
    const s = Math.max(realStart, tlWindowStart);
    const e = Math.min(realEnd, windowEnd);
    const leftPct = ((s - tlWindowStart) / TL_WINDOW_MS) * 100;
    const widthPct = Math.max(0.3, ((e - s) / TL_WINDOW_MS) * 100);
    const label = esc(p.title || t('tl_untitled')) + ' (' + tlFmtHM(realStart) + '\u2013' + tlFmtHM(realEnd) + ')';
    const img = p.image_url
      ? '<img class="tl-block-img" src="' + esc(p.image_url) + '" loading="lazy" onerror="this.classList.add(\\'tl-block-img-broken\\')">'
      : '<div class="tl-block-img tl-block-noimg"></div>';
    // Current-check errors from Doctor's flags (tlErrorStarts) OR
    // has_error persisted in D1 itself (historical blocks loaded via
    // /channel-history, which never went through THIS check's own
    // validation pass but carry their own stored flag — see
    // migrations/0003_error_flag.sql).
    const errorClass = ((tlErrorStarts.has(p.start) || p.has_error === true) ? ' tl-block-error' : '') + (widthPct < TL_NARROW_PCT ? ' tl-block-narrow' : '');
    blocksHtml += '<div class="tl-block' + errorClass + '" data-idx="' + idx + '" style="left:' + leftPct + '%; width:' + widthPct + '%;" title="' + label + '" onclick="tlShowDetails(this, ' + idx + ')">' +
      img +
      '<span class="tl-block-title">' + esc(p.title || t('tl_untitled')) + '</span>' +
      '</div>';
  }
  document.getElementById('timelineTrack').innerHTML = blocksHtml || '<div class="empty">' + esc(t('tl_empty_window')) + '</div>';

  document.getElementById('timelineWindowLabel').textContent = tlFmtDay(tlWindowStart) + ' \u00b7 ' + tlFmtHM(tlWindowStart) + '\u2013' + tlFmtHM(windowEnd);

  if (tlChannelId) {
    // History extension available — always let the user try; an empty
    // window speaks for itself rather than a permanently disabled button.
    document.getElementById('timelinePrevBtn').disabled = false;
    document.getElementById('timelineNextBtn').disabled = false;
  } else {
    // No channel_id on this report (malformed feed) — can't query
    // history, so fall back to the original static-bounds behavior.
    const dataStart = Math.floor(Date.parse(tlPrograms[0].start) / TL_HOUR_MS) * TL_HOUR_MS;
    const dataEnd = Date.parse(tlPrograms[tlPrograms.length - 1].end);
    document.getElementById('timelinePrevBtn').disabled = tlWindowStart <= dataStart;
    document.getElementById('timelineNextBtn').disabled = windowEnd >= dataEnd;
  }

  // The selected block (if any) may have scrolled out of the current
  // window — hide its detail panel rather than show a stale program.
  document.getElementById('timelineDetails').classList.add('hidden');
}

// Renders whatever is currently in tlAdBreaks against the CURRENTLY
// visible window — a separate pass from tlRenderWindow above,
// deliberately: tlAdBreaks arrives asynchronously (tlFetchAndRenderAdBreaks
// below) and may not be ready yet when tlRenderWindow itself first
// runs for a given window, so the two can't always be combined into
// one HTML string. Writes into #timelineAdBreaksOverlay, a STABLE
// sibling of #timelineTrack (see renderTimeline's own tl-track-wrap)
// that tlRenderWindow's own innerHTML rewrite never touches.
function tlRenderAdBreaks() {
  const ruler = document.getElementById('timelineAdBreaksRuler');
  if (!ruler) return;
  const windowEnd = tlWindowStart + TL_WINDOW_MS;

  let markersHtml = '';
  for (const b of tlAdBreaks) {
    const startMs = Date.parse(b.break_start);
    if (Number.isNaN(startMs)) continue;
    const durationMs = (b.break_duration_s || 0) * 1000;
    const endMs = startMs + durationMs;
    if (endMs <= tlWindowStart || startMs >= windowEnd) continue; // clipped out of the visible window entirely

    // Stream check: a break announced in the calendar while a session
    // was watching, with no SCTE-35 marker seen near it, is a missing
    // marker (red). Outside every watched interval nothing is claimed.
    const nearest = tlNearestStreamOut(startMs);
    const watched = tlStreamCoverage.some((c) => startMs >= Date.parse(c.start) && startMs <= Date.parse(c.end));
    const missing = watched && (nearest === null || Math.abs(nearest) > TL_SCTE_SHIFT_MS);
    const missCls = missing ? ' tl-adbreak-missing' : '';
    const missTip = missing ? ' \u2014 ' + t('tl_scte_tip_missing') : '';

    const clippedStart = Math.max(startMs, tlWindowStart);
    const leftPct = ((clippedStart - tlWindowStart) / TL_WINDOW_MS) * 100;
    const tipDate = tlFmtDay(startMs) + ' ' + tlFmtHM(startMs);

    if (durationMs > 0) {
      // A known duration -> a blue horizontal line (2px, in CSS)
      // spanning the break's real extent, clipped to the visible
      // window the same way programme blocks already are above.
      const clippedEnd = Math.min(endMs, windowEnd);
      const widthPct = Math.max(0.1, ((clippedEnd - clippedStart) / TL_WINDOW_MS) * 100);
      const tip = tipDate + ' \u2014 ' + Math.round(durationMs / 1000) + 's' + (b.avails_number ? ', ' + b.avails_number + ' avail' + (b.avails_number > 1 ? 's' : '') : '');
      markersHtml += '<div class="tl-adbreak-line' + missCls + '" style="left:' + leftPct + '%; width:' + widthPct + '%;" title="' + esc(tip + missTip) + '"></div>';
    } else {
      // No usable duration (missing/zero) -> a single 3px dot at the
      // break's start point instead of a zero-width line — Cédric's
      // explicit request for this exact fallback.
      const tip = tipDate + ' \u2014 ' + t('tl_unknown_duration');
      markersHtml += '<div class="tl-adbreak-dot' + missCls + '" style="left:' + leftPct + '%;" title="' + esc(tip + missTip) + '"></div>';
    }
  }
  ruler.innerHTML = markersHtml;
  tlRenderStreamBreaks();
}

// Signed gap (ms) between a calendar break start and the nearest
// SCTE-35 break-start marker seen in the stream; null when none.
function tlNearestStreamOut(startMs) {
  let best = null;
  for (const e of tlStreamEvents) {
    if (e.kind !== 'out') continue;
    const d = Date.parse(e.at) - startMs;
    if (best === null || Math.abs(d) < Math.abs(best)) best = d;
  }
  return best;
}

// Second lane under the imported breaks: one dot per SCTE-35 marker
// actually seen in the stream. Green = matches a calendar break (within
// 10 s), amber = shifted (within 90 s), blue = not in the calendar.
function tlRenderStreamBreaks() {
  const lane = document.getElementById('timelineStreamBreaksRuler');
  const legend = document.getElementById('timelineStreamLegend');
  if (!lane) return;
  const windowEnd = tlWindowStart + TL_WINDOW_MS;
  const outs = tlStreamEvents.filter((e) => e.kind === 'out');
  const hasData = outs.length > 0 || tlStreamCoverage.length > 0;
  // A channel with a stream URL always gets the lane, so the SCTE check
  // is discoverable: with no session in the window it says how to fill it.
  const src = (typeof sourcesAll !== 'undefined' && tlChannelId) ? sourcesAll.find((x) => x.channelId === tlChannelId) : null;
  const hasStream = Boolean(src && src.playerUrl);
  if (hasData || hasStream) lane.classList.remove('hidden'); else lane.classList.add('hidden');
  if (legend) { if (hasData || hasStream) legend.classList.remove('hidden'); else legend.classList.add('hidden'); }
  if (!hasData) {
    lane.innerHTML = '';
    if (legend) legend.innerHTML = hasStream ? '<span class="tl-sl-item">' + esc(t('tl_scte_empty')) + '</span>' : '';
    return;
  }
  let html = '';
  for (const e of outs) {
    const ms = Date.parse(e.at);
    if (Number.isNaN(ms) || ms < tlWindowStart || ms > windowEnd) continue;
    let nearest = null;
    for (const b of tlAdBreaks) {
      const d = ms - Date.parse(b.break_start);
      if (!Number.isNaN(d) && (nearest === null || Math.abs(d) < Math.abs(nearest))) nearest = d;
    }
    let cls = 'extra';
    let verdict = t('tl_scte_tip_extra');
    if (nearest !== null && Math.abs(nearest) <= TL_SCTE_MATCH_MS) { cls = 'ok'; verdict = t('tl_scte_tip_ok'); }
    else if (nearest !== null && Math.abs(nearest) <= TL_SCTE_SHIFT_MS) { cls = 'shift'; verdict = t('tl_scte_tip_shift') + ' ' + (nearest > 0 ? '+' : '') + Math.round(nearest / 1000) + ' s'; }
    const tip = tlFmtHM(ms) + (e.approx ? ' ~' : '') + ' \u2014 ' + (e.label || 'SCTE-35') + (e.duration_s != null ? ', ' + Math.round(e.duration_s) + ' s' : '') + ' \u2014 ' + verdict;
    const leftPct = ((ms - tlWindowStart) / TL_WINDOW_MS) * 100;
    html += '<div class="tl-streambreak-dot ' + cls + '" style="left:' + leftPct + '%;" title="' + esc(tip) + '"></div>';
  }
  lane.innerHTML = html;
  if (legend) {
    legend.innerHTML = '<span class="tl-sl-item"><i class="tl-streambreak-dot ok"></i>' + esc(t('tl_scte_leg_ok')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-streambreak-dot shift"></i>' + esc(t('tl_scte_leg_shift')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-streambreak-dot extra"></i>' + esc(t('tl_scte_leg_extra')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-adbreak-line tl-adbreak-missing tl-sl-line"></i>' + esc(t('tl_scte_leg_missing')) + '</span>';
  }
}

// Fetches break-level ad data (GET /channel-ad-load-breaks, already
// built for the Ads tab's own cross-reference — see routes/adload.js)
// for whatever window is CURRENTLY visible, then renders it as an
// overlay on the Timeline. No-ops silently for a channel with no
// break data at all (an empty array renders nothing) or no channelId
// yet. Guards against a race on rapid navigation: if the window has
// already moved on by the time this response lands, the now-stale
// result is discarded rather than painted onto the wrong window.
// SCTE-35 markers seen in the stream (Stream tab sessions) and the
// watched intervals, for the same window. Best effort: any failure just
// leaves the second lane hidden.
async function tlFetchStreamScte(windowStart, windowEnd) {
  const empty = { events: [], coverage: [] };
  try {
    const res = await fetch(
      '/channel-stream-scte?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(windowStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(windowEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (!res.ok) return empty;
    const data = await res.json();
    return { events: Array.isArray(data.events) ? data.events : [], coverage: Array.isArray(data.coverage) ? data.coverage : [] };
  } catch {
    return empty;
  }
}

async function tlFetchAndRenderAdBreaks(windowStart, windowEnd) {
  if (!tlChannelId) return;
  const streamPromise = tlFetchStreamScte(windowStart, windowEnd); // issued alongside the breaks request, not after it
  let breaks = [];
  try {
    const res = await fetch(
      '/channel-ad-load-breaks?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(windowStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(windowEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (res.ok) {
      const data = await res.json();
      breaks = data.breaks || [];
    }
  } catch {
    // best-effort — a failed/missing fetch just means no markers this time, never blocks the programme timeline itself
  }
  const streamResult = await streamPromise;
  const streamEvents = streamResult.events;
  const streamCoverage = streamResult.coverage;
  if (tlWindowStart !== windowStart) return; // the person has already navigated elsewhere — this response is stale
  tlAdBreaks = breaks;
  tlStreamEvents = streamEvents;
  tlStreamCoverage = streamCoverage;
  tlRenderAdBreaks();
}

window.tlShowDetails = function (el, idx) {
  const p = tlPrograms[idx];
  if (!p) return;

  document.querySelectorAll('.tl-block-active').forEach((e) => e.classList.remove('tl-block-active'));
  el.classList.add('tl-block-active');

  const startMs = Date.parse(p.start);
  const endMs = Date.parse(p.end);
  const minutes = Math.round((endMs - startMs) / 60000);
  const catText = (p.category && p.category.length) ? p.category.join(', ') : '\u2014';
  const imgHtml = p.image_url
    ? '<img src="' + esc(p.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">'
    : '';

  let html = '<div class="tl-details-img">' + imgHtml + '</div>';
  html += '<div class="tl-details-body">';
  html += '<div class="tl-details-title">' + esc(p.title || t('tl_untitled')) + '</div>';
  if (p.subtitle) html += '<div class="tl-details-subtitle">' + esc(p.subtitle) + '</div>';
  html += '<div class="tl-details-meta">' + tlFmtHM(startMs) + '\u2013' + tlFmtHM(endMs) + ' ' + tzLabel(startMs) + ' \u00b7 ' + minutes + ' min \u00b7 ' + esc(t('tl_genre_label')) + esc(catText) + (p.language ? ' \u00b7 ' + esc(p.language) : '') + '</div>';
  if (p.description) html += '<div class="tl-details-desc">' + esc(p.description) + '</div>';

  // Coupures publicitaires posées sur ce programme (Cédric's explicit
  // request) — matched from tlAdBreaks, the same array already
  // feeding the timeline's own overlay markers (tlFetchAndRenderAdBreaks),
  // by whether a break's START time falls within THIS programme's own
  // [start, end) window. Deliberately matched on start time alone
  // (not full overlap with the break's own duration) — simpler, no
  // duration-based edge case to reason about, and matches what "posé
  // sur le contenu" visually means: the marker's own start point
  // sitting over this programme block. Reuses whatever tlAdBreaks
  // currently holds for the visible window rather than a fresh
  // fetch — a click is a fast, synchronous action and the overlay's
  // own background fetch has almost always already landed by the
  // time someone reacts to what they see and clicks a block.
  const breaksHere = tlAdBreaks
    .filter((b) => {
      const bStart = Date.parse(b.break_start);
      return !Number.isNaN(bStart) && bStart >= startMs && bStart < endMs;
    })
    .sort((a, b) => Date.parse(a.break_start) - Date.parse(b.break_start));
  if (breaksHere.length) {
    html += '<div class="tl-details-adbreaks">';
    html += '<div class="tl-details-adbreaks-title">' + esc(t('tl_ad_breaks_title')) + ' (' + breaksHere.length + ')</div>';
    html += '<ul class="tl-details-adbreaks-list">';
    for (const b of breaksHere) {
      const bStart = Date.parse(b.break_start);
      const durationS = b.break_duration_s || 0;
      const durationLabel = durationS > 0 ? Math.round(durationS) + 's' : t('tl_unknown_duration');
      const availsLabel = b.avails_number ? ' \u00b7 ' + b.avails_number + ' avail' + (b.avails_number > 1 ? 's' : '') : '';
      html += '<li>' + tlFmtHM(bStart) + ' \u2014 ' + esc(durationLabel) + esc(availsLabel) + '</li>';
    }
    html += '</ul>';
    html += '</div>';
  }

  html += '</div>';

  const details = document.getElementById('timelineDetails');
  details.innerHTML = html;
  details.classList.remove('hidden');
};

function tlMergePrograms(newPrograms) {
  const existingStarts = new Set(tlPrograms.map((p) => p.start));
  const usable = (newPrograms || []).filter((p) =>
    p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)) && !existingStarts.has(p.start)
  );
  if (!usable.length) return;
  tlPrograms = tlPrograms.concat(usable).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function tlSetLoadingUi(loading) {
  document.getElementById('timelinePrevBtn').disabled = loading;
  document.getElementById('timelineNextBtn').disabled = loading;
  if (loading) document.getElementById('timelineTrack').innerHTML = '<div class="empty">' + esc(t('tl_loading_history')) + '</div>';
}

// Fetches only the missing slice of history when navigating past what's
// already loaded — never re-fetches a range already in tlPrograms.
async function tlEnsureRangeLoaded(newWindowStart, newWindowEnd) {
  if (!tlChannelId) return;

  let fetchStart = null, fetchEnd = null;
  if (newWindowStart < tlLoadedStart) {
    fetchStart = newWindowStart;
    fetchEnd = tlLoadedStart;
  } else if (newWindowEnd > tlLoadedEnd) {
    fetchStart = tlLoadedEnd;
    fetchEnd = newWindowEnd;
  } else {
    return; // fully covered by what's already in memory
  }

  tlSetLoadingUi(true);
  try {
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(fetchStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(fetchEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (res.ok) {
      const data = await res.json();
      tlMergePrograms(data.programs || []);
    }
  } catch {
    // best-effort — if the fetch fails, just show what was already loaded
  }
  tlLoadedStart = Math.min(tlLoadedStart, fetchStart);
  tlLoadedEnd = Math.max(tlLoadedEnd, fetchEnd);
}

async function tlShift(dir) {
  const newWindowStart = tlWindowStart + dir * TL_WINDOW_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd); // fire-and-forget — decorative overlay, never blocks the programme timeline
}

// Interprète une valeur brute d'<input type="datetime-local">
// ("YYYY-MM-DDTHH:MM") comme si elle était DÉJÀ en UTC — jamais la
// conversion automatique du navigateur (qui l'interpréterait comme
// l'heure locale de la personne). La frise entière raisonne déjà en
// UTC partout ailleurs (tlFmtHM/tlFmtDay utilisent getUTCHours/
// getUTCDate, jamais leurs équivalents locaux, avec le hint explicite
// "Horaires en UTC — le flux tel que diffusé, pas ajusté à un fuseau
// audience.") — traiter cette saisie différemment créerait un
// décalage silencieux entre ce que la personne tape et ce qu'elle
// voit ensuite affiché.
function tlDatetimeLocalValueToUtcMs(value) {
  const [datePart, timePart] = value.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [h, min] = (timePart || '00:00').split(':').map(Number);
  return tzWallToMs(y, m, d, h, min);
}

// Jumps to an arbitrary moment — Cédric, 2026-08-25: "sur la frise
// temporelle, ajoute un selecteur de date pour naviguer plus
// facilement." Same real pattern as tlToday()/tlShift() below (snap
// to the hour, tlEnsureRangeLoaded, re-render, refresh the ad-break
// overlay) — a genuine navigation path, not a special case bolted on
// separately. Also the real landing point for the heatmap's own
// double-click-to-jump (initAdHeatmap, adload-view.js) — one shared
// function, not two ways of moving the timeline that could drift
// apart.
async function tlJumpTo(ms) {
  const newWindowStart = Math.floor(ms / TL_HOUR_MS) * TL_HOUR_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd);
}

// Jumps straight to "now" (snapped to the hour, same convention
// initTimeline's own bootstrap already uses) — Cédric's explicit
// request for a dedicated button next to the ← 4h / 4h → navigator,
// so getting back to the present after navigating around doesn't
// require repeated clicks counting back through however many windows
// were stepped through.
async function tlToday() {
  const now = Date.now();
  const newWindowStart = Math.floor(now / TL_HOUR_MS) * TL_HOUR_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd);
}

// Forces a fresh reread of the CURRENTLY visible window — used by the
// Analyse header's "Actualiser" button, after a POST /channel-refresh
// has just inserted new rows into D1 for this channel. Plain
// navigation (tlEnsureRangeLoaded via tlShift) deliberately never
// re-fetches a range it already considers loaded — exactly the
// behavior that would make a just-completed refresh invisible without
// this. Discards any extended history from prior navigation; the
// window itself stays put, only its data is asked for again.
async function tlReload() {
  if (!tlChannelId) return;
  tlPrograms = [];
  tlLoadedStart = tlWindowStart;
  tlLoadedEnd = tlWindowStart;
  await tlEnsureRangeLoaded(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
}

async function initTimeline(programs, channelId, errorStarts) {
  tlChannelId = channelId || null;
  tlErrorStarts = new Set(errorStarts || []);
  tlPrograms = (programs || [])
    .filter((p) => p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)))
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  document.getElementById('timelinePrevBtn').addEventListener('click', () => tlShift(-1));
  document.getElementById('timelineNextBtn').addEventListener('click', () => tlShift(1));
  document.getElementById('timelineTodayBtn').addEventListener('click', () => tlToday());
  const dateJumpInput = document.getElementById('timelineDateJump');
  if (dateJumpInput) {
    dateJumpInput.addEventListener('change', () => {
      if (!dateJumpInput.value) return;
      tlJumpTo(tlDatetimeLocalValueToUtcMs(dateJumpInput.value));
    });
  }

  if (tlPrograms.length) {
    tlLoadedStart = Date.parse(tlPrograms[0].start);
    tlLoadedEnd = Date.parse(tlPrograms[tlPrograms.length - 1].end);
    tlWindowStart = Math.floor(tlLoadedStart / TL_HOUR_MS) * TL_HOUR_MS;
    tlRenderWindow();
    tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  } else if (tlChannelId) {
    // Channel picked from the memorized list (or a post-refresh
    // reload) — no live check to anchor on. Bootstrap around "now"
    // through the exact same D1-backed extension path used for
    // navigation, rather than a separate code path: seed loaded
    // bounds as a zero-width point so tlEnsureRangeLoaded sees the
    // whole target window as missing and fetches all of it.
    const now = Date.now();
    tlWindowStart = Math.floor(now / TL_HOUR_MS) * TL_HOUR_MS;
    tlLoadedStart = tlWindowStart;
    tlLoadedEnd = tlWindowStart;
    await tlEnsureRangeLoaded(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
    tlRenderWindow();
    tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  }
}
`;
