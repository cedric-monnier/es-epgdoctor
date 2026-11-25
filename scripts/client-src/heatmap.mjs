// Source du module client heatmap.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// heatmap.js (client) — weekly day x hour grid (Analyse tab), one
// selectable metric (density / freshness / quality) coloring each
// cell. Complements the Timeline (one relevé, precise) with a
// zoomed-out multi-day view — same channel_id, same D1-backed
// /channel-heatmap route, same week-picker pattern as the DNA selector.
// ---------------------------------------------------------------------
export const file = "heatmap.js";
export const exportName = "HEATMAP_JS";
export const header =
  '// heatmap.js (client) — weekly day x hour grid (Analyse tab), hourly\n' +
  '// granularity (24 columns). Reuses the same D1-backed aggregation\n' +
  '// pattern as dna-view.js\'s week/90d selector — one fetch per\n' +
  '// metric/week change, GET /channel-heatmap does the aggregation\n' +
  '// server-side (lib/heatmap.js).\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
const HM_RAMPS = {
  density: ['#E6F1FB', '#B5D4F4', '#85B7EB', '#378ADD', '#185FA5', '#0C447C', '#042C53'],
  freshness: ['#EAF3DE', '#C0DD97', '#97C459', '#639922', '#3B6D11', '#27500A', '#173404'],
  quality: ['#FCEBEB', '#F7C1C1', '#F09595', '#E24B4A', '#A32D2D', '#791F1F', '#501313'],
  // Red (bad fill rate) -> green (good fill rate) — the ad-fill
  // heatmap's own gradient (client/adload-view.js's adFillHmColorFor).
  // A DIFFERENT hue family from the other three ramps above on
  // purpose: this one answers "good or bad", not "more or less of a
  // neutral quantity", so the familiar red/green convention reads
  // faster than density's blue scale would for the same question.
  fillrate: ['#A32D2D', '#E24B4A', '#F09595', '#FFD966', '#97C459', '#639922', '#27500A'],
  // Pale -> deep gold/amber — the Monétisation tab's daily revenue
  // calendar (client/monetization-view.js's monRevenueColorFor).
  // Money gets its own hue family too, distinct from all four ramps
  // above, echoing this app's own --gold accent color rather than
  // reusing density's blue (a neutral count) for a currency amount.
  // Cédric, 2026-09-25: "il nous faut illustrer le volume d'argent
  // genere par jour, en reutilisant la mecanique des maps".
  revenue: ['#FEF6DC', '#FCE8AE', '#FAD877', '#F5C242', '#D9A017', '#A8790E', '#6E4E08'],
  // Teal, distinct from every ramp above (blue density, green
  // freshness, red quality, red/green fillrate, gold revenue) — the
  // Monétisation tab's hourly SSAI heatmap (client/monetization-view.js's
  // ssaiHmColorFor). Cédric, 2026-09-25: "on peut raffiner notre
  // heatmap et redescendre à l'heure plutôt que la journée" for
  // channels with a Broadpeak serviceId configured — real ad
  // insertions/impressions, not money and not a percentage, so neither
  // revenue's gold nor density's blue fit; a fresh hue keeps this
  // heatmap visually distinct from the other three the person can see
  // in the very same app.
  ssai: ['#E6FBF6', '#B8F0E2', '#7FE0C8', '#3FC4A6', '#1F9A82', '#106E5B', '#083F35'],
};
const HM_HINTS = {
  density: t('hm_hint_density'),
  freshness: t('hm_hint_freshness'),
  quality: t('hm_hint_quality'),
};
const HM_DETAIL_LABELS = { density: t('hm_detail_label_density'), freshness: t('hm_detail_label_freshness'), quality: t('hm_detail_label_quality') };

function hmDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

function hmColorFor(metric, v) {
  if (v == null) return 'var(--line)';
  const ramp = HM_RAMPS[metric];
  const idx = Math.min(ramp.length - 1, Math.floor(v / 101 * ramp.length));
  return ramp[idx];
}

function renderHeatmap(channelId) {
  if (!channelId) return '';
  let html = '<div class="card">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + esc(t('hm_weekly_view_title')) + '</h3>' + infoIcon(t('hm_weekly_view_tooltip')) + '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;">';
  html += '<select id="hmMetricSelect">';
  html += '<option value="density">' + esc(t('hm_metric_density')) + '</option>';
  html += '<option value="freshness">' + esc(t('hm_metric_freshness')) + '</option>';
  html += '<option value="quality">' + esc(t('hm_metric_quality')) + '</option>';
  html += '</select>';
  html += '<button type="button" class="icon-btn" id="hmPrevWeekBtn" title="' + esc(t('hm_prev_week_title')) + '">\u2190 ' + esc(t('week')) + '</button>';
  html += '<input type="date" id="hmWeekStart" value="' + hmDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="hmNextWeekBtn" title="' + esc(t('hm_next_week_title')) + '">' + esc(t('week')) + ' \u2192</button>';
  html += '<button type="button" class="icon-btn" id="hmTodayBtn" title="' + esc(t('hm_back_to_week_title')) + '">' + esc(t('today')) + '</button>';
  html += '</div></div>';
  html += '<p class="hint" id="hmHint" style="margin-bottom:10px;"></p>';
  html += '<p class="hint hidden" id="hmEmptyWeekHint" style="margin-bottom:10px;"></p>';
  html += '<div id="hmGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="hmDetail">' + esc(t('hm_detail_placeholder')) + '</div>';
  html += '</div>';
  return html;
}

function hmRenderGrid(heatmapRaw, metric) {
  const grid = document.getElementById('hmGrid');
  // Switch global UTC / heure locale : la grille serveur est en heures UTC.
  const heatmap = tzIsLocal() ? Object.assign({}, heatmapRaw, { [metric]: tzRemapWeekGrid(heatmapRaw[metric], (document.getElementById('hmWeekStart') || {}).value, null) }) : heatmapRaw;
  document.getElementById('hmHint').textContent = HM_HINTS[metric];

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
      const v = heatmap[metric][d][h];
      const label = v == null ? '' : v + '%';
      html += '<button type="button" class="hm-cell" style="background:' + hmColorFor(metric, v) + '" data-day="' + d + '" data-hour="' + h + '" title="' + esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h : ' + (v == null ? esc(t('hm_no_data')) : label) + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const v = heatmap[metric][d][h];
      const text = v == null
        ? esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h \u00b7 ' + esc(t('hm_no_data_for_slot'))
        : esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h \u00b7 ' + v + '% ' + HM_DETAIL_LABELS[metric];
      document.getElementById('hmDetail').textContent = text;
    });
    // Cédric, 2026-08-25 : "sur la vue hebdomadaire zjoute un double
    // clic sur chaque case, qui positionne alors la frise sur le
    // creneau horaire ainsi selectionné." Double-clic distinct du
    // simple clic ci-dessus (qui reste inchangé, affiche toujours le
    // détail du créneau) — reconstruit une vraie date UTC depuis le
    // lundi de la semaine affichée (#hmWeekStart) + le jour/heure
    // relatifs de la case, puis réutilise tlJumpTo (timeline.js,
    // toujours concaténé AVANT heatmap.js dans le bundle final —
    // voir frontend/index.js — donc déjà accessible ici sans import)
    // — le même vrai chemin de navigation que le sélecteur de date de
    // la frise elle-même, jamais une logique de saut dupliquée.
    cell.addEventListener('dblclick', () => {
      const weekStart = document.getElementById('hmWeekStart').value;
      if (!weekStart || typeof tlJumpTo !== 'function') return;
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const [y, m, dayNum] = weekStart.split('-').map(Number);
      tlJumpTo(tzWallToMs(y, m, dayNum + d, h, 0));
      const timelineCard = document.getElementById('timelineRuler');
      if (timelineCard) timelineCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
}

// A week where genuinely nothing touched a single cell — density all
// zero. Good enough as "empty" without also checking freshness/quality
// (those stay null under slightly different conditions — a degenerate
// zero-duration entry, an untitled programme — that don't matter here):
// any real programme with real airtime pushes at least one density
// cell above zero, so all-zero density reliably means "no programmes
// this week" for the purpose of deciding whether to offer a jump
// elsewhere.
function hmIsWeekEmpty(heatmap) {
  return heatmap.density.every((row) => row.every((v) => v === 0));
}

// Cédric's report, 2026-09-28: a freshly-added channel ("Viaggi &
// Sapori") showed real programmes on the Frise but an entirely empty
// Vue hebdomadaire underneath it on the very same tab — read as
// "encore un bug de la gestion des programmes." Traced with real
// data, not assumed: buildHeatmap (lib/heatmap.js) aggregates exactly
// what it's given and was verified correct against the real D1 rows
// for both weeks involved (the channel's own 7-day span of coverage,
// and the empty week before it). The actual gap is that this card and
// the Frise never agreed on which week to show by default — the Frise
// (timeline.js) bootstraps around whatever programmes a live check
// actually found (which can be days out for a channel whose feed only
// starts publishing later), while this heatmap always resets to
// hmDefaultWeekStart(), the REAL current calendar week, with nothing
// anywhere telling the person the two panels were looking at two
// different weeks. Rather than silently guess or auto-jump (a person
// deliberately parked on an old week to compare against a quiet
// period shouldn't be yanked elsewhere), this surfaces the same
// "EPG disponible jusqu'au" fact already shown in the channel
// cartouche (GET /channel-latest-epg-date, models/programs.js's
// getLatestEpgDate — the exact same route, not a new query) right on
// the empty grid itself, with a one-click way to go look. Best-effort
// and fire-and-forget from hmRefresh below, same posture as
// tlFetchAndRenderAdBreaks (timeline.js): never blocks or errors the
// grid itself if the lookup fails.
async function hmMaybeShowEmptyWeekHint(channelId, weekStart, heatmap) {
  const hint = document.getElementById('hmEmptyWeekHint');
  if (!hint) return;
  hint.classList.add('hidden');
  hint.innerHTML = '';
  if (!channelId || !hmIsWeekEmpty(heatmap)) return;

  let latestEpgDate = null;
  try {
    const res = await fetch('/channel-latest-epg-date?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      latestEpgDate = data.latest_epg_date || null;
    }
  } catch {
    // best-effort — the hint simply won't show
  }
  if (!latestEpgDate) return;

  const latestWeekStart = snapToMondayIso(new Date(latestEpgDate));
  // The person may have already navigated elsewhere while this fetch
  // was in flight (rapid week-navigation clicks) — a stale hint
  // pointing at the wrong "here" would be worse than none.
  const dateInput = document.getElementById('hmWeekStart');
  if (!dateInput || dateInput.value !== weekStart) return;
  if (latestWeekStart === weekStart) return; // the latest coverage IS this week — genuinely empty, nothing to jump to

  const formatted = formatLocalizedShortDate(new Date(latestEpgDate), true);
  hint.innerHTML = esc(t('hm_empty_week_notice')) + ' ' + esc(t('ch_epg_available_until')) + ' <b>' + esc(formatted) + '</b>. ' +
    '<button type="button" class="icon-btn" id="hmJumpToDataBtn">' + esc(t('hm_jump_to_data_btn')) + '</button>';
  hint.classList.remove('hidden');
  document.getElementById('hmJumpToDataBtn').addEventListener('click', () => {
    dateInput.value = latestWeekStart;
    hmRefresh(channelId);
  });
}

async function hmRefresh(channelId) {
  const grid = document.getElementById('hmGrid');
  const metric = document.getElementById('hmMetricSelect').value;
  const weekStart = document.getElementById('hmWeekStart').value;
  if (!weekStart) return;

  grid.innerHTML = '<div class="empty">' + esc(t('hm_loading')) + '</div>';
  const emptyHint = document.getElementById('hmEmptyWeekHint');
  if (emptyHint) { emptyHint.classList.add('hidden'); emptyHint.innerHTML = ''; }
  try {
    const res = await fetch(
      '/channel-heatmap?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      grid.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    hmRenderGrid(data.heatmap, metric);
    if (data.truncated) {
      document.getElementById('hmHint').textContent += t('hm_truncated_suffix');
    }
    hmMaybeShowEmptyWeekHint(channelId, weekStart, data.heatmap); // fire-and-forget
  } catch {
    grid.innerHTML = '<div class="empty">' + esc(t('week_view_network_error')) + '</div>';
  }
}

function initHeatmap(channelId) {
  const select = document.getElementById('hmMetricSelect');
  if (!select) return; // no channelId — card wasn't rendered

  const dateInput = document.getElementById('hmWeekStart');
  const todayBtn = document.getElementById('hmTodayBtn');
  const prevWeekBtn = document.getElementById('hmPrevWeekBtn');
  const nextWeekBtn = document.getElementById('hmNextWeekBtn');

  select.addEventListener('change', () => hmRefresh(channelId));
  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    hmRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = hmDefaultWeekStart();
    hmRefresh(channelId);
  });
  // Same "always relative to what's currently in the input, so
  // repeated clicks walk continuously" convention as every other
  // week-scoped widget in this app.
  if (prevWeekBtn) {
    prevWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      hmRefresh(channelId);
    });
  }
  if (nextWeekBtn) {
    nextWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      hmRefresh(channelId);
    });
  }

  hmRefresh(channelId);
}
`;
