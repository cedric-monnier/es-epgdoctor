// Source du module client week-view.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
export const file = "week-view.js";
export const exportName = "WEEK_VIEW_JS";
export const header =
  '// week-view.js (client) — full weekly calendar grid for the Analyse tab,\n' +
  '// alongside the existing Frise (single day, linear) and Heatmap (7 days,\n' +
  '// aggregated metrics only). Real program blocks, positioned by real\n' +
  '// day/time, sized by real duration.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
// week-view.js (client) — vue "Semaine" de l'onglet Analyse (Cédric,
// 2026-08-26 : "je voudrais avoir une option pour voir une semaine
// complete, sous la forme d'un calendrier"). Complète la Frise (un
// jour, linéaire, très détaillée) et la Heatmap (7 jours, mais
// uniquement des métriques agrégées, jamais les vrais programmes) :
// une vraie grille 7 jours × heures, avec les vrais titres positionnés
// à leur vrai créneau, hauteur proportionnelle à la vraie durée.
// Aperçu visuel validé par Cédric avant implémentation
// (apercu-calendrier-hebdomadaire.html) — un seul toggle Frise/Semaine
// sur la même carte que la Frise, jamais deux cartes séparées.

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_VIEW_PX_PER_HOUR = 45;
const WEEK_VIEW_PX_PER_MIN = WEEK_VIEW_PX_PER_HOUR / 60;
// Réutilise les mêmes clés tl_day_0..6 que la Frise (0=Dim) —
// simplement réordonnées en Lun-d'abord ici, la vue Semaine étant
// toujours ancrée sur un lundi (snapToMondayIso).
function weekViewDayLabels() {
  return [1, 2, 3, 4, 5, 6, 0].map((i) => t('tl_day_' + i));
}
const WEEK_VIEW_QUERY_LIMIT = 5000; // même plafond que la Heatmap pour la même fenêtre de 7 jours (HEATMAP_QUERY_LIMIT, routes/programs.js)

function weekViewDefaultStart() {
  return snapToMondayIso(new Date());
}

// Coquille initiale, vide — remplie par weekViewRefresh() une fois le
// premier fetch résolu (motif déjà établi partout ailleurs : Heatmap,
// DNA, Ad Load).
function weekViewGridShell() {
  return '<div class="week-view-wrap" id="weekViewWrap"><div class="empty">' + WEEK_VIEW_LOADING_LABEL + '</div></div>' +
    '<div class="tl-details hidden" id="weekViewDetails"></div>';
}

const WEEK_VIEW_LOADING_LABEL = t('week_view_loading');
const WEEK_VIEW_NO_DATA_LABEL = t('week_view_no_data');
const WEEK_VIEW_LOADING_ERROR_LABEL = t('week_view_loading_error');
const WEEK_VIEW_NETWORK_ERROR_LABEL = t('week_view_network_error');
const WEEK_VIEW_TRUNCATED_NOTICE = t('week_view_truncated_notice_prefix') + WEEK_VIEW_QUERY_LIMIT + t('week_view_truncated_notice_suffix');

// Programme -> {day, topPx, heightPx} par rapport au vrai lundi
// weekStartMs de la semaine affichée. Un programme qui déborde sur le
// jour suivant (chevauche minuit) est tronqué visuellement à la fin
// de sa colonne — cas rare, simplification déjà acceptée ailleurs
// dans l'app plutôt qu'une vraie logique de découpage en deux blocs.
function weekViewPosition(program, weekStartMs) {
  const startMs = Date.parse(program.start);
  const endMs = Date.parse(program.end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null;
  const dayIndex = Math.floor((startMs - weekStartMs) / DAY_MS);
  if (dayIndex < 0 || dayIndex > 6) return null; // hors de la semaine affichée (ne devrait pas arriver, le fetch est déjà borné, mais défensif)

  const dayStartMs = weekStartMs + dayIndex * DAY_MS;
  const minutesFromDayStart = (startMs - dayStartMs) / 60000;
  const dayEndMs = dayStartMs + DAY_MS;
  const clampedEndMs = Math.min(endMs, dayEndMs);
  const durationMinutes = (clampedEndMs - startMs) / 60000;

  return {
    day: dayIndex,
    topPx: Math.round(minutesFromDayStart * WEEK_VIEW_PX_PER_MIN),
    heightPx: Math.max(14, Math.round(durationMinutes * WEEK_VIEW_PX_PER_MIN)), // 14px plancher — un créneau de 1-2 min resterait sinon illisible/injustement invisible
  };
}

let weekViewPrograms = [];

function weekViewRenderGrid(weekStartMs, programs, truncated) {
  const wrap = document.getElementById('weekViewWrap');
  if (!wrap) return;
  weekViewPrograms = programs || [];

  if (!weekViewPrograms.length) {
    wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_NO_DATA_LABEL + '</div>';
    return;
  }

  const todayOff = tzOffsetMs(Date.now());
  const todayStartMs = Math.floor((Date.now() + todayOff) / DAY_MS) * DAY_MS - todayOff;
  const todayIndex = Math.round((todayStartMs - weekStartMs) / DAY_MS);
  const isCurrentWeek = todayIndex >= 0 && todayIndex <= 6;

  let html = (truncated ? '<p class="hint" style="margin-bottom:10px;">' + WEEK_VIEW_TRUNCATED_NOTICE + '</p>' : '');
  html += '<div class="week-cal-wrap" id="weekCalWrap"><div class="week-cal-grid">';
  html += '<div class="week-cal-day-head corner"></div>';
  const dayLabels = weekViewDayLabels();
  for (let d = 0; d < 7; d++) {
    const dayMs = weekStartMs + d * DAY_MS;
    const dt = tzShift(dayMs);
    const isToday = isCurrentWeek && d === todayIndex;
    html += '<div class="week-cal-day-head' + (isToday ? ' is-today' : '') + '"><div class="dow">' + dayLabels[d] + '</div><div class="dom">' + String(dt.getUTCDate()).padStart(2, '0') + '</div></div>';
  }

  html += '<div class="week-cal-hour-col" id="weekCalHourRuler" style="grid-row:2; height:' + (24 * WEEK_VIEW_PX_PER_HOUR) + 'px;"></div>';

  const byDay = [[], [], [], [], [], [], []];
  weekViewPrograms.forEach((p, idx) => {
    const pos = weekViewPosition(p, weekStartMs);
    if (pos) byDay[pos.day].push({ p, pos, idx });
  });

  for (let d = 0; d < 7; d++) {
    html += '<div class="week-cal-day-col" style="grid-column:' + (d + 2) + '; grid-row:2; height:' + (24 * WEEK_VIEW_PX_PER_HOUR) + 'px;">';
    for (const { p, pos, idx } of byDay[d]) {
      const isShort = pos.heightPx < 32;
      const cls = p.has_error ? ' error' : (isShort ? ' short' : '');
      html += '<div class="week-cal-block' + cls + '" style="top:' + pos.topPx + 'px; height:' + pos.heightPx + 'px;" title="' + esc(p.title || '') + '" onclick="weekViewShowDetails(' + idx + ')">';
      html += '<div class="t">' + esc(p.title || t('tl_untitled')) + '</div>';
      if (!isShort) html += '<div class="h">' + tlFmtHM(Date.parse(p.start)) + '\u2013' + tlFmtHM(Date.parse(p.end)) + '</div>';
      html += '</div>';
    }
    html += '</div>';
  }

  if (isCurrentWeek) {
    const nowMinutes = (Date.now() - todayStartMs) / 60000;
    const topPx = Math.round(nowMinutes * WEEK_VIEW_PX_PER_MIN);
    html += '<div class="week-cal-now-line" style="grid-column:' + (todayIndex + 2) + '; grid-row:2; top:' + topPx + 'px;"></div>';
  }

  html += '</div></div>';
  wrap.innerHTML = html;

  const ruler = document.getElementById('weekCalHourRuler');
  if (ruler) {
    let rulerHtml = '';
    for (let h = 0; h < 24; h++) {
      rulerHtml += '<div class="week-cal-hour-label" style="top:' + (h * WEEK_VIEW_PX_PER_HOUR - 6) + 'px;">' + String(h).padStart(2, '0') + ':00</div>';
    }
    ruler.innerHTML = rulerHtml;
  }

  // Défilement par défaut proche de l'heure actuelle (semaine en
  // cours) ou du début de matinée (autre semaine) plutôt qu'à minuit
  // — même raisonnement que dans l'aperçu validé.
  const calWrap = document.getElementById('weekCalWrap');
  if (calWrap) {
    const scrollHour = isCurrentWeek ? tzShift(Date.now()).getUTCHours() : 6;
    calWrap.scrollTop = Math.max(0, scrollHour * WEEK_VIEW_PX_PER_HOUR - 40);
  }
}

// Détail au clic — version allégée du détail de la Frise (sans les
// coupures publicitaires, hors de propos dans une vue d'ensemble déjà
// dense). Même structure tl-details-* pour rester visuellement
// cohérent avec la Frise et "Programmes les plus rediffusés".
window.weekViewShowDetails = function (idx) {
  const p = weekViewPrograms[idx];
  if (!p) return;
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
  html += '<div class="tl-details-meta">' + tlFmtDay(startMs) + ' ' + tlFmtHM(startMs) + '\u2013' + tlFmtHM(endMs) + ' ' + tzLabel(startMs) + ' \u00b7 ' + minutes + ' min \u00b7 ' + esc(t('tl_genre_label')) + esc(catText) + (p.language ? ' \u00b7 ' + esc(p.language) : '') + '</div>';
  if (p.description) html += '<div class="tl-details-desc">' + esc(p.description) + '</div>';
  html += '</div>';

  const details = document.getElementById('weekViewDetails');
  if (details) {
    details.innerHTML = html;
    details.classList.remove('hidden');
  }
};

async function weekViewRefresh(channelId) {
  const input = document.getElementById('weekStart');
  const wrap = document.getElementById('weekViewWrap');
  if (!input || !wrap || !input.value) return;

  let weekStartMs = Date.parse(input.value + 'T00:00:00.000Z');
  if (tzIsLocal() && !Number.isNaN(weekStartMs)) { const [wy, wm, wd] = input.value.split('-').map(Number); weekStartMs = tzWallToMs(wy, wm, wd, 0, 0); } // lundi 00:00 dans le fuseau affiché
  if (Number.isNaN(weekStartMs)) return;
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + 7 * DAY_MS).toISOString();

  wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_LOADING_LABEL + '</div>';
  const detailsEl = document.getElementById('weekViewDetails');
  if (detailsEl) detailsEl.classList.add('hidden');

  try {
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(channelId) + '&since=' + encodeURIComponent(sinceIso) + '&until=' + encodeURIComponent(untilIso) + '&limit=' + WEEK_VIEW_QUERY_LIMIT,
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      wrap.innerHTML = '<div class="empty">' + esc(errData.error || WEEK_VIEW_LOADING_ERROR_LABEL) + '</div>';
      return;
    }
    const data = await res.json();
    weekViewRenderGrid(weekStartMs, data.programs, data.truncated);
  } catch {
    wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_NETWORK_ERROR_LABEL + '</div>';
  }
}

// Chargement paresseux — un vrai fetch de semaine ne part que la
// première fois que l'onglet "Semaine" est vraiment ouvert, jamais au
// simple chargement de la Frise (le cas par défaut, pour qui n'ouvre
// jamais Semaine).
let weekViewHasLoadedOnce = false;

function initWeekView(channelId) {
  weekViewHasLoadedOnce = false;
  const toggle = document.getElementById('tlViewToggle');
  if (!toggle || typeof toggle.querySelectorAll !== 'function') return;

  const friseView = document.getElementById('tlFriseView');
  const weekView = document.getElementById('tlWeekView');
  const friseNav = document.getElementById('tlFriseNav');
  const weekNav = document.getElementById('tlWeekNav');
  const friseHint = document.getElementById('tlFriseHint');
  const weekHint = document.getElementById('tlWeekHint');

  toggle.querySelectorAll('.view-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      toggle.querySelectorAll('.view-toggle-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const isWeek = view === 'week';
      if (friseView) friseView.classList.toggle('hidden', isWeek);
      if (weekView) weekView.classList.toggle('hidden', !isWeek);
      if (friseNav) friseNav.classList.toggle('hidden', isWeek);
      if (weekNav) weekNav.classList.toggle('hidden', !isWeek);
      if (friseHint) friseHint.classList.toggle('hidden', isWeek);
      if (weekHint) weekHint.classList.toggle('hidden', !isWeek);
      if (isWeek && !weekViewHasLoadedOnce) {
        weekViewHasLoadedOnce = true;
        weekViewRefresh(channelId);
      }
    });
  });

  const dateInput = document.getElementById('weekStart');
  const prevBtn = document.getElementById('weekPrevBtn');
  const nextBtn = document.getElementById('weekNextBtn');
  const todayBtn = document.getElementById('weekTodayBtn');
  if (!dateInput) return;

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    weekViewRefresh(channelId);
  });
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      weekViewRefresh(channelId);
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      weekViewRefresh(channelId);
    });
  }
  if (todayBtn) {
    todayBtn.addEventListener('click', () => {
      dateInput.value = weekViewDefaultStart();
      weekViewRefresh(channelId);
    });
  }
}
`;
