// stream-player.js — Stream tab, "Lecteur & QoE" sub-tab (1.9.102,
// phase 1 of the simple-abr-player integration). Cédric, 2026-10-20:
// "je ne suis pas satisfait de l'onglet stream [...] propose moi son
// integration afin d'avoir plus d'analyse sur un stream" -> "ok,
// phase 1!". Plays the channel's own player_url with Shaka (loaded
// on demand from cdnjs — never on the initial page load) and shows
// live QoE indicators plus a network log. Playback happens in the
// person's browser, so the CDN must allow CORS; when it does not, the
// error is surfaced as such instead of a generic failure.
//
// Template literal rules apply (see generate-frontend-modules.mjs
// notes): no backticks, no dollar-brace, no backslashes in here.
export const STREAM_PLAYER_JS = `
const SHAKA_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.7.11/shaka-player.compiled.js';
const SPLAYER_NET_LOG_MAX = 60;
const SPLAYER_LOUD_TARGET = -23;
const SPLAYER_STATS_INTERVAL_MS = 1000;

let splayerShakaPromise = null;
let splayerPlayer = null;
const SPLAYER_LIVE_CONFIG = {
  // Safari : Shaka lit sinon le HLS en natif (useNativeHlsOnSafari: true par défaut), le
  // navigateur télécharge alors lui-même les segments et ni les marqueurs SCTE, ni les statistiques,
  // ni le volume ne sont visibles. Le mode MSE de Shaka les rend de nouveau lisibles.
  streaming: { rebufferingGoal: 4, bufferingGoal: 20, bufferBehind: 30, useNativeHlsOnSafari: false, preferNativeHls: false },
};
let splayerTimer = null;
// Vumètres : boucle rapide dédiée (100 ms), indépendante du rafraîchissement
// à 1 s du reste de l'onglet. Dernier bloc de 100 ms seulement, canaux L et R.
const SPLAYER_VU_INTERVAL_MS = 100;
let splayerVuTimer = null;
function splayerVuTick() {
  if (typeof vuMetersUpdate !== 'function') return;
  vuMetersUpdate(splayerMeter ? splayerMeter.channelLevels(1).slice(0, 2) : []);
}
function splayerVuStop() {
  if (splayerVuTimer) { clearInterval(splayerVuTimer); splayerVuTimer = null; }
  if (typeof vuMetersClear === 'function') vuMetersClear();
}
let splayerNetLog = [];
let splayerErrors = [];
let splayerStartedAt = 0;
let splayerSwitches = [];
let splayerSessionChannel = null;
let splayerMarkers = [];
let splayerPdtBySeg = {};
let splayerAudioCtx = null;
let splayerProc = null;
let splayerMeter = null;
let splayerFailedRequests = 0;
let splayerHistorySessions = [];
const SPLAYER_MIN_SESSION_S = 10;
let splayerSamples = [];
let splayerSwitchLog = [];
let splayerEventLog = [];
let splayerStallZones = [];
let splayerManifestText = '';
let splayerPlayedOnce = false;
let splayerBufferMin = null;
let splayerErrorsRecovered = 0;
let splayerRequestCount = 0;
let splayerSegRateSum = 0;
let splayerSegRateCount = 0;
let splayerSubTab = 'player';
let splayerWatchdogTimers = [];
let splayerAudioDisabled = false;
let splayerBottomTab = 'overview';

function splayerLoadShaka() {
  if (typeof window !== 'undefined' && window.shaka) return Promise.resolve(window.shaka);
  if (splayerShakaPromise) return splayerShakaPromise;
  splayerShakaPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHAKA_SRC;
    s.onload = () => (window.shaka ? resolve(window.shaka) : reject(new Error('shaka')));
    s.onerror = () => { splayerShakaPromise = null; reject(new Error('shaka-load')); };
    document.head.appendChild(s);
  });
  return splayerShakaPromise;
}

// Number formatting follows the interface language (decimal comma in
// French, point in English) and the unit labels do too.
function splayerNum(v, digits) {
  const tag = getLocale() === 'en' ? 'en-US' : 'fr-FR';
  return Number(v).toLocaleString(tag, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function splayerFmtMbps(bps) {
  if (!bps || !isFinite(bps)) return '—';
  return splayerNum(bps / 1e6, 2) + ' ' + t('splayer_unit_mbps');
}

function splayerFmtSec(v) {
  if (v == null || !isFinite(v)) return '—';
  return splayerNum(v, 1) + ' s';
}

function splayerFmtPct(v) {
  return splayerNum(v, 1) + (getLocale() === 'en' ? '%' : ' %');
}

function splayerPlural(n, singularKey, pluralKey) {
  return t(n === 1 ? singularKey : pluralKey);
}

// Pure: derive the displayed indicators from a Shaka stats object
// plus a few playback readings, so the maths is testable without a
// browser.
function splayerComputeKpis(stats, extra) {
  const st = stats || {};
  const ex = extra || {};
  const history = st.stateHistory || [];
  // The very first buffering state is the initial load, not a stall:
  // only buffering after playback first started counts as a rebuffer.
  const firstPlaying = history.findIndex((h) => h.state === 'playing');
  const stalls = firstPlaying < 0 ? [] : history.slice(firstPlaying + 1).filter((h) => h.state === 'buffering');
  const bufferingEvents = stalls.length;
  const hasDurations = stalls.some((h) => typeof h.duration === 'number');
  const stallSec = hasDurations ? stalls.reduce((a, h) => a + (h.duration || 0), 0) : (firstPlaying < 0 ? 0 : (st.bufferingTime || 0));
  const startup = (typeof st.loadLatency === 'number' && isFinite(st.loadLatency)) ? st.loadLatency : null;
  const dropped = st.droppedFrames || 0;
  const decoded = st.decodedFrames || 0;
  return {
    startupSec: startup,
    bufferingCount: bufferingEvents,
    bufferingSec: stallSec,
    playedBps: st.streamBandwidth || 0,
    estimatedBps: st.estimatedBandwidth || 0,
    resolution: (st.width && st.height) ? (st.width + 'x' + st.height) : null,
    dropped: dropped,
    decoded: decoded,
    droppedPct: decoded > 0 ? (dropped / decoded) * 100 : 0,
    switches: (st.switchHistory || []).length,
    liveLatencySec: ex.liveLatencySec == null ? null : ex.liveLatencySec,
    bufferAheadSec: ex.bufferAheadSec == null ? null : ex.bufferAheadSec,
  };
}

// ---- Rendering helpers shared by the three sub-tabs ----

// Writes innerHTML only when it changed, so a 1 s refresh does not
// reset scroll positions or text selections.
function splayerSet(id, html) {
  const el = document.getElementById(id);
  if (!el) return;
  if (el._splLast === html) return;
  el._splLast = html;
  el.innerHTML = html;
}

function splayerSwitchCount() {
  return Math.max(0, splayerSwitchLog.length - 1);
}

function splayerSwitchPath() {
  const labels = [];
  for (const s of splayerSwitchLog) {
    const l = s.height ? s.height + 'p' : splayerFmtMbps(s.bps);
    if (!labels.length || labels[labels.length - 1] !== l) labels.push(l);
  }
  if (labels.length > 5) return labels.slice(0, 2).join(' → ') + ' … ' + labels.slice(-2).join(' → ');
  return labels.join(' → ');
}

function splayerRenderKpis(k) {
  let html = '';
  const slow = k.startupSec != null && k.startupSec >= 3;
  const startFoot = k.startupSec == null ? t('splayer_startup_target') : (slow ? t('splayer_startup_slow') : t('splayer_startup_good')) + ' · ' + t('splayer_startup_target');
  html += kpiCard(t('splayer_kpi_startup'), splayerFmtSec(k.startupSec), startFoot, t('splayer_kpi_startup_tip'));
  html += kpiCard(t('splayer_kpi_buffering'), String(k.bufferingCount), splayerFmtSec(k.bufferingSec) + ' ' + t('splayer_kpi_buffering_foot'), t('splayer_kpi_buffering_tip'));
  html += kpiCard(t('splayer_kpi_dropped'), String(k.dropped), splayerFmtPct(k.droppedPct) + ' ' + t('splayer_kpi_dropped_foot'), t('splayer_kpi_dropped_tip'));
  const sw = splayerSwitchCount();
  html += kpiCard(t('splayer_kpi_switches'), String(sw), sw > 0 ? splayerSwitchPath() : (splayerSwitchLog.length ? splayerSwitchPath() : '—'), t('splayer_kpi_switches_tip'));
  html += kpiCard(t('splayer_kpi_estimated'), splayerFmtMbps(k.estimatedBps), t('splayer_kpi_stream_rate') + ' ' + splayerFmtMbps(k.playedBps), t('splayer_kpi_estimated_tip'));
  html += kpiCard(t('splayer_kpi_buffer'), splayerFmtSec(k.bufferAheadSec), splayerBufferMin == null ? '—' : t('splayer_kpi_buffer_min') + ' ' + splayerFmtSec(splayerBufferMin), t('splayer_kpi_buffer_tip'));
  return html;
}

function splayerRenderCharts() {
  if (splayerSamples.length < 2) return '<div class="empty">' + esc(t('splayer_chart_waiting')) + '</div>';
  const xMax = Math.max(10, splayerSamples[splayerSamples.length - 1].t);
  const mb = (v) => (v || 0) / 1e6;
  // The estimate can be far above what the ladder offers; the axis is
  // sized on the played bitrate (x3 headroom) and the estimate is clipped.
  let maxBr = 0.5, maxEst = 0;
  for (const s of splayerSamples) { maxBr = Math.max(maxBr, mb(s.played)); maxEst = Math.max(maxEst, mb(s.est)); }
  maxBr = Math.max(maxBr, Math.min(maxEst, maxBr * 3));
  const markers = splayerSwitchLog.slice(1).map((s) => ({ x: s.t, color: 'var(--amber)', label: t('splayer_chart_switch') + ' ' + (s.height ? s.height + 'p' : splayerFmtMbps(s.bps)) }));
  const bitrate = scChart({
    width: 520, height: 170, xMax: xMax, yMin: 0, yMax: scNiceMax(maxBr * 1.1), yTicks: 4,
    fmtY: (v) => splayerNum(v, v < 10 && v % 1 ? 1 : 0),
    series: [
      { points: splayerSamples.map((s) => [s.t, mb(s.est)]), color: 'var(--blue)', area: true },
      { points: splayerSamples.map((s) => [s.t, mb(s.played)]), color: 'var(--green)', step: true },
    ],
    markers: markers, ariaLabel: t('splayer_chart_bitrate'),
  });
  let maxBuf = 5;
  for (const s of splayerSamples) if (s.ahead != null) maxBuf = Math.max(maxBuf, s.ahead);
  const zones = splayerStallZones.map((z) => ({ x1: z.x1, x2: z.x2 == null ? xMax : z.x2, color: 'var(--red)' }));
  const buffer = scChart({
    width: 520, height: 150, xMax: xMax, yMin: 0, yMax: scNiceMax(maxBuf * 1.1), yTicks: 4,
    fmtY: (v) => splayerNum(v, 0),
    series: [{ points: splayerSamples.filter((s) => s.ahead != null).map((s) => [s.t, s.ahead]), color: 'var(--blue)', area: true }],
    zones: zones, ariaLabel: t('splayer_chart_buffer'),
  });
  let html = '<div class="splayer-chart-grid">';
  html += '<div><div class="splayer-chart-title">' + esc(t('splayer_chart_bitrate')) + '</div>' + bitrate;
  html += '<div class="sc-legend"><span><i class="sc-sw" style="background:var(--blue)"></i>' + esc(t('splayer_chart_estimated')) + '</span><span><i class="sc-sw" style="background:var(--green)"></i>' + esc(t('splayer_chart_played')) + '</span><span><i class="sc-sw" style="background:var(--amber)"></i>' + esc(t('splayer_chart_switch')) + '</span></div></div>';
  html += '<div><div class="splayer-chart-title">' + esc(t('splayer_chart_buffer')) + '</div>' + buffer;
  html += '<div class="sc-legend"><span><i class="sc-sw" style="background:var(--red);opacity:.5"></i>' + esc(t('splayer_chart_stall_note')) + '</span></div></div>';
  return html + '</div>';
}

function splayerPrettyCodec(c) {
  if (!c) return '';
  const k = String(c).toLowerCase();
  if (k.indexOf('avc') === 0) return 'H.264';
  if (k.indexOf('hvc') === 0 || k.indexOf('hev') === 0) return 'H.265';
  if (k.indexOf('av01') === 0) return 'AV1';
  if (k.indexOf('vp09') === 0 || k.indexOf('vp9') === 0) return 'VP9';
  if (k.indexOf('mp4a') === 0) return 'AAC';
  if (k.indexOf('ac-3') === 0) return 'AC-3';
  if (k.indexOf('ec-3') === 0) return 'E-AC-3';
  if (k.indexOf('opus') === 0) return 'Opus';
  return String(c);
}

function splayerActiveTrack() {
  try {
    const tracks = splayerPlayer.getVariantTracks();
    return tracks.find((x) => x.active) || null;
  } catch { return null; }
}

function splayerRenderMeta(k) {
  if (!splayerPlayer) return '';
  let live = false;
  try { live = splayerPlayer.isLive(); } catch { /* not ready */ }
  const tr = splayerActiveTrack();
  let html = '';
  if (live) {
    html += '<span class="splayer-live">● ' + esc(t('splayer_live_badge')) + '</span>';
    if (k.liveLatencySec != null) html += '<span>' + esc(splayerFill(t('splayer_behind_live'), { s: splayerNum(k.liveLatencySec, 1) })) + '</span>';
  }
  if (tr) {
    const codecs = [tr.videoCodec, tr.audioCodec].filter(Boolean).map(splayerPrettyCodec).join(' + ');
    html += '<span>' + esc([tr.height ? tr.height + 'p' : null, splayerFmtMbps(tr.bandwidth), codecs].filter(Boolean).join(' · ')) + '</span>';
  }
  return html;
}

function splayerFillQuality() {
  const sel = document.getElementById('splayerQuality');
  if (!sel || !splayerPlayer) return;
  let tracks = [];
  try { tracks = splayerPlayer.getVariantTracks(); } catch { return; }
  const heights = [];
  for (const tr of tracks) if (tr.height && heights.indexOf(tr.height) < 0) heights.push(tr.height);
  heights.sort((a, b) => b - a);
  const sig = heights.join(',');
  if (sel.dataset.sig === sig) return;
  sel.dataset.sig = sig;
  let html = '<option value="auto">' + esc(t('splayer_quality_auto')) + '</option>';
  for (const h of heights) html += '<option value="' + h + '">' + h + 'p</option>';
  sel.innerHTML = html;
  sel.disabled = heights.length < 2;
}

function splayerChooseQuality(value) {
  if (!splayerPlayer) return;
  try {
    if (value === 'auto') { splayerPlayer.configure({ abr: { enabled: true } }); return; }
    const h = Number(value);
    const cands = splayerPlayer.getVariantTracks().filter((x) => x.height === h).sort((a, b) => b.bandwidth - a.bandwidth);
    if (!cands.length) return;
    splayerPlayer.configure({ abr: { enabled: false } });
    splayerPlayer.selectVariantTrack(cands[0], true);
  } catch { /* the choice is best effort */ }
}

// ---- Bottom tabs of the player pane ----
const SPLAYER_BOTTOM_TABS = ['overview', 'tracks', 'network', 'manifest', 'device', 'log'];

function splayerRenderOverview() {
  const recovered = splayerErrorsRecovered;
  const avg = splayerSegRateCount > 0 ? splayerSegRateSum / splayerSegRateCount : 0;
  let html = '<div class="splayer-ov">';
  html += '<span><b>' + esc(splayerFill(t('splayer_ov_requests'), { n: splayerRequestCount })) + '</b></span>';
  html += '<span>' + esc(recovered > 0 ? splayerFill(t('splayer_ov_recovered'), { n: recovered }) : t('splayer_ov_no_errors')) + '</span>';
  html += '<span>' + esc(splayerFill(t('splayer_ov_avg_rate'), { x: avg > 0 ? splayerFmtMbps(avg) : '—' })) + '</span>';
  html += '</div>';
  return html + splayerRenderErrors();
}

function splayerRenderTracks() {
  if (!splayerPlayer) return '<div class="empty">' + esc(t('splayer_net_empty')) + '</div>';
  let tracks = [];
  try { tracks = splayerPlayer.getVariantTracks().slice().sort((a, b) => b.bandwidth - a.bandwidth); } catch { /* none */ }
  if (!tracks.length) return '<div class="empty">' + esc(t('splayer_net_empty')) + '</div>';
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th>' + esc(t('splayer_tr_res')) + '</th><th>' + esc(t('splayer_tr_bw')) + '</th><th>' + esc(t('splayer_tr_codecs')) + '</th><th>' + esc(t('splayer_tr_fps')) + '</th><th>' + esc(t('splayer_tr_active')) + '</th></tr></thead><tbody>';
  for (const tr of tracks) {
    const codecs = [tr.videoCodec, tr.audioCodec].filter(Boolean).map(splayerPrettyCodec).join(' + ');
    html += '<tr><td>' + esc(tr.width && tr.height ? tr.width + 'x' + tr.height : (tr.height ? tr.height + 'p' : '—')) + '</td><td>' + esc(splayerFmtMbps(tr.bandwidth)) + '</td><td>' + esc(codecs || '—') + '</td><td>' + (tr.frameRate ? esc(splayerNum(tr.frameRate, 0)) : '—') + '</td><td>' + (tr.active ? '<span class="badge badge-ok">●</span>' : '') + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}

function splayerRenderNetLog() {
  if (!splayerNetLog.length) return '<div class="empty">' + esc(t('splayer_net_empty')) + '</div>';
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th>' + esc(t('splayer_net_col_time')) + '</th><th>' + esc(t('splayer_net_col_kind')) + '</th><th>' + esc(t('splayer_net_col_file')) + '</th><th>' + esc(t('splayer_net_col_status')) + '</th><th>' + esc(t('splayer_net_col_size')) + '</th><th>' + esc(t('splayer_net_col_ms')) + '</th></tr></thead><tbody>';
  for (let i = splayerNetLog.length - 1; i >= 0; i--) {
    const r = splayerNetLog[i];
    const failed = r.status !== 200;
    html += '<tr' + (failed ? ' class="splayer-row-fail"' : '') + '><td>' + esc(r.at) + '</td><td>' + esc(r.kind) + '</td><td title="' + esc(r.uri) + '">' + esc(r.file) + '</td><td>' + esc(String(r.status)) + '</td><td>' + (r.bytes ? esc(splayerBytes(r.bytes)) : '0 ' + esc(t('splayer_unit_b'))) + '</td><td>' + Math.round(r.ms) + ' ms</td></tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function splayerBytes(n) {
  if (n >= 1048576) return splayerNum(n / 1048576, 1) + ' ' + t('splayer_unit_mb');
  return splayerNum(n / 1024, 1) + ' ' + t('splayer_unit_kb');
}

function splayerRenderManifest() {
  if (!splayerManifestText) return '<div class="empty">' + esc(t('splayer_manifest_empty')) + '</div>';
  return '<pre class="splayer-pre">' + esc(splayerManifestText) + '</pre>';
}

function splayerBrowserName(ua) {
  const s = String(ua || '');
  const ver = (token) => {
    const i = s.indexOf(token);
    if (i < 0) return null;
    let j = i + token.length;
    let digits = '';
    while (j < s.length && s.charAt(j) >= '0' && s.charAt(j) <= '9') { digits += s.charAt(j); j++; }
    return digits || null;
  };
  const pairs = [['Edg/', 'Edge'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Version/', 'Safari']];
  for (const p of pairs) {
    const v = ver(p[0]);
    if (v) return p[1] + ' ' + v;
  }
  return s.slice(0, 40);
}

function splayerRenderDevice() {
  const rows = [];
  const nav = (typeof navigator !== 'undefined') ? navigator : {};
  rows.push([t('splayer_dev_browser'), splayerBrowserName(nav.userAgent)]);
  if (typeof screen !== 'undefined' && screen.width) rows.push([t('splayer_dev_screen'), screen.width + 'x' + screen.height + ' @' + (window.devicePixelRatio || 1) + 'x']);
  if (nav.hardwareConcurrency) rows.push([t('splayer_dev_cores'), String(nav.hardwareConcurrency)]);
  if (nav.connection && nav.connection.effectiveType) rows.push([t('splayer_dev_net'), nav.connection.effectiveType + (nav.connection.downlink ? ' · ' + splayerNum(nav.connection.downlink, 1) + ' ' + t('splayer_unit_mbps') : '')]);
  rows.push([t('splayer_dev_lang'), nav.language || '—']);
  rows.push([t('splayer_dev_shaka'), (typeof window !== 'undefined' && window.shaka && window.shaka.Player && window.shaka.Player.version) ? String(window.shaka.Player.version) : '—']);
  rows.push([t('splayer_dev_audio'), splayerMeter ? t('splayer_dev_audio_on') : t('splayer_dev_audio_off')]);
  const codecs = [];
  try {
    const probes = [['H.264', 'video/mp4; codecs="avc1.640028"'], ['H.265', 'video/mp4; codecs="hvc1.1.6.L93.B0"'], ['VP9', 'video/webm; codecs="vp09.00.10.08"'], ['AV1', 'video/mp4; codecs="av01.0.05M.08"'], ['AAC', 'audio/mp4; codecs="mp4a.40.2"'], ['E-AC-3', 'audio/mp4; codecs="ec-3"']];
    for (const p of probes) if (window.MediaSource && MediaSource.isTypeSupported(p[1])) codecs.push(p[0]);
  } catch { /* unknown */ }
  rows.push([t('splayer_dev_codecs'), codecs.join(', ') || '—']);
  let html = '<div class="rule-table-wrap"><table class="rule-table"><tbody>';
  for (const r of rows) html += '<tr><td><b>' + esc(r[0]) + '</b></td><td>' + esc(r[1]) + '</td></tr>';
  return html + '</tbody></table></div>';
}

function splayerRenderLog() {
  if (!splayerEventLog.length) return '<div class="empty">' + esc(t('splayer_log_empty')) + '</div>';
  let html = '<div class="rule-table-wrap"><table class="rule-table"><tbody>';
  for (let i = splayerEventLog.length - 1; i >= 0; i--) {
    html += '<tr><td style="white-space:nowrap;">' + esc(splayerEventLog[i].at) + '</td><td>' + esc(splayerEventLog[i].msg) + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}

function splayerRenderBottom() {
  switch (splayerBottomTab) {
    case 'tracks': return splayerRenderTracks();
    case 'network': return splayerRenderNetLog();
    case 'manifest': return splayerRenderManifest();
    case 'device': return splayerRenderDevice();
    case 'log': return splayerRenderLog();
    default: return splayerRenderOverview();
  }
}

function splayerSelectBottomTab(which) {
  if (SPLAYER_BOTTOM_TABS.indexOf(which) < 0) return;
  splayerBottomTab = which;
  const btns = document.querySelectorAll('#splayerBottomTabs [data-splayer-bt]');
  for (const b of btns) b.classList.toggle('active', b.dataset.splayerBt === which);
  splayerSet('splayerBottomBody', splayerRenderBottom());
}

function splayerLog(msg) {
  splayerEventLog.push({ at: tzHMS(Date.now()), msg: msg });
  if (splayerEventLog.length > 200) splayerEventLog.shift();
}

function splayerRenderErrors() {
  if (!splayerErrors.length) return '';
  let html = '<div class="issue-list">';
  for (const e of splayerErrors.slice(-5)) {
    html += '<div class="issue"><span class="badge badge-error">' + esc(t('severity_error')) + '</span><div>' + esc(e) + '</div></div>';
  }
  return html + '</div>';
}

// ---- Loudness (BS.1770 / EBU R128), measured on the audio played ----
function splayerFmtLufs(v) {
  if (v == null || !isFinite(v)) return '—';
  return splayerNum(v, 1) + ' LUFS';
}

// Resolves true only when the context is really running. A media
// element routed through a suspended AudioContext is silent and can
// stall, so the element is never wired into the graph unless this
// returns true.
function splayerEnsureAudioRunning(ctx, timeoutMs) {
  if (!ctx) return Promise.resolve(false);
  if (ctx.state === 'running') return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    setTimeout(() => finish(ctx.state === 'running'), timeoutMs);
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') p.then(() => finish(ctx.state === 'running'), () => finish(false));
    } catch { finish(false); }
  });
}

// Called synchronously from the Start click, before any await, so the
// browser still sees the user gesture and lets the context run.
function splayerPrepareAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!splayerAudioCtx) splayerAudioCtx = new AC();
    if (splayerAudioCtx.state === 'suspended') splayerAudioCtx.resume();
  } catch { /* loudness stays unavailable; playback is unaffected */ }
}

async function splayerSetupLoudness(video) {
  splayerMeter = null;
  try {
    const ok = await splayerEnsureAudioRunning(splayerAudioCtx, 600);
    if (!ok) return; // never touch the element when the audio graph cannot run
    // One media-element source per element, for the page lifetime; it
    // stays wired to the speakers so the sound is unchanged.
    if (!video._splSource) {
      video._splSource = splayerAudioCtx.createMediaElementSource(video);
      video._splSource.connect(splayerAudioCtx.destination);
    }
    splayerTeardownProcessor();
    splayerMeter = createLoudnessMeter(splayerAudioCtx.sampleRate, 6);
    const proc = splayerAudioCtx.createScriptProcessor(4096, 6, 1);
    proc.onaudioprocess = (e) => {
      const chans = [];
      for (let c = 0; c < e.inputBuffer.numberOfChannels; c++) chans.push(e.inputBuffer.getChannelData(c));
      splayerMeter.process(chans, e.inputBuffer.length);
    };
    video._splSource.connect(proc);
    proc.connect(splayerAudioCtx.destination);
    splayerProc = proc;
  } catch (e) {
    splayerMeter = null; // loudness stays unavailable; playback is unaffected
  }
}

function splayerTeardownProcessor() {
  if (splayerProc) {
    try { splayerProc.onaudioprocess = null; splayerProc.disconnect(); } catch { /* already disconnected */ }
    splayerProc = null;
  }
}

function splayerLoudChart() {
  const pts = splayerSamples.filter((s) => s.short != null).map((s) => [s.t, s.short]);
  if (pts.length < 2) return '<div class="empty">' + esc(t('splayer_sl_nodata')) + '</div>';
  const xMax = Math.max(10, splayerSamples[splayerSamples.length - 1].t);
  const vals = pts.map((p) => p[1]);
  const lo = Math.floor((Math.min(SPLAYER_LOUD_TARGET - 4, Math.min.apply(null, vals)) - 1) / 5) * 5;
  const hi = Math.ceil((Math.max(SPLAYER_LOUD_TARGET + 4, Math.max.apply(null, vals)) + 1) / 5) * 5;
  const svg = scChart({
    width: 900, height: 190, xMax: xMax, yMin: lo, yMax: hi, yTicks: Math.max(2, Math.round((hi - lo) / 5)),
    fmtY: (v) => splayerNum(v, 0),
    series: [{ points: pts, color: 'var(--blue)' }],
    bands: [{ y1: SPLAYER_LOUD_TARGET - 1, y2: SPLAYER_LOUD_TARGET + 1, color: 'var(--green)' }],
    ariaLabel: t('splayer_sl_chart'),
  });
  return svg + '<div class="sc-legend"><span><i class="sc-sw" style="background:var(--green);opacity:.5"></i>' + esc(t('splayer_sl_band')) + '</span></div>';
}

function splayerRenderLoudKpis() {
  if (!splayerMeter) return { html: '<div class="empty">' + esc(t('splayer_sl_nodata')) + '</div>', verdict: '' };
  const integ = splayerMeter.integrated();
  const off = integ != null ? integ - SPLAYER_LOUD_TARGET : null;
  const inTarget = off != null && Math.abs(off) <= 1;
  const foot = off == null ? t('splayer_loud_target') : t('splayer_loud_target_pm') + ' · ' + (off > 0 ? '+' : '') + splayerNum(off, 1) + ' LU';
  let html = '';
  html += kpiCard(t('splayer_loud_integrated'), splayerFmtLufs(integ), foot, t('splayer_loud_integrated_tip'));
  html += kpiCard(t('splayer_loud_short'), splayerFmtLufs(splayerMeter.shortTerm()), t('splayer_loud_window_3s'), t('splayer_loud_short_tip'));
  const pk = splayerMeter.peakDb();
  html += kpiCard(t('splayer_loud_peak'), pk == null ? '—' : splayerNum(pk, 1) + ' dBFS', t('splayer_loud_peak_foot') + (pk != null && pk > -1 ? ' · ' + t('splayer_loud_peak_high') : ''), t('splayer_loud_peak_tip'));
  const lra = scLoudnessRange(splayerSamples.map((s) => s.short));
  html += kpiCard(t('splayer_loud_lra'), lra == null ? '—' : splayerNum(lra, 1) + ' LU', 'LRA', t('splayer_loud_lra_tip'));
  const verdict = off == null ? '' : '<span class="badge ' + (inTarget ? 'badge-ok' : 'badge-warning') + '" style="margin-left:8px;">' + esc(inTarget ? t('splayer_sl_in_target') : t('splayer_sl_off_target')) + '</span>';
  return { html: html, verdict: verdict };
}

// ---- Mini Frise: expected breaks (calendar) vs markers seen ----
const SPLAYER_FRISE_WINDOW_MS = 4 * 3600 * 1000;
let splayerFrise = { startMs: null, breaks: [], events: [], coverage: [], programs: [], loadedAt: 0, loading: false };

// The window opens at the moment the page is built: the past was not
// watched, so there is nothing to show there (earlier windows stay
// reachable with the back button).
function splayerFriseDefaultStart() {
  return Math.floor(Date.now() / 60000) * 60000;
}

// Pure: status of each calendar break in the window. ok within 10 s of
// a marker, shift within 90 s, missing only when somebody was watching
// (coverage) and the break is past, unwatched otherwise, upcoming when
// it has not happened yet.
function splayerMatchWindow(breaks, outsMs, coverage, nowMs) {
  const rows = [];
  for (const b of (breaks || [])) {
    const startMs = Date.parse(b.break_start);
    if (Number.isNaN(startMs)) continue;
    let best = null;
    for (const at of outsMs) {
      const d = at - startMs;
      if (best === null || Math.abs(d) < Math.abs(best.d)) best = { d: d, at: at };
    }
    const watched = (coverage || []).some((c) => startMs >= c.s && startMs <= c.e);
    let status;
    if (best && Math.abs(best.d) <= 10000) status = 'ok';
    else if (best && Math.abs(best.d) <= 90000) status = 'shift';
    else if (startMs + 90000 > nowMs) status = 'upcoming';
    else if (watched) status = 'missing';
    else status = 'unwatched';
    rows.push({ startMs: startMs, durationS: b.break_duration_s || 0, seenMs: (status === 'ok' || status === 'shift') ? best.at : null, deltaS: best ? Math.round(best.d / 1000) : null, status: status });
  }
  rows.sort((x, y) => x.startMs - y.startMs);
  return rows;
}

// Server events merged with the markers of the session being played
// (not saved yet), duplicates within 3 s dropped.
function splayerFriseOuts() {
  const all = [];
  for (const e of splayerFrise.events) if (e.kind === 'out') all.push(Date.parse(e.at));
  for (const m of splayerMarkers) if (m.kind === 'out') all.push(m.at_ms);
  all.sort((x, y) => x - y);
  const out = [];
  for (const v of all) if (!Number.isNaN(v) && (!out.length || v - out[out.length - 1] > 3000)) out.push(v);
  return out;
}

function splayerFriseCoverage() {
  const cov = splayerFrise.coverage.map((c) => ({ s: Date.parse(c.start), e: Date.parse(c.end) }));
  if (splayerPlayer && splayerSessionChannel) cov.push({ s: splayerStartedAt, e: Date.now() });
  return cov;
}

function splayerFriseSvg(rows, outs, coverage, startMs, nowMs, programs) {
  const W = 900, H = 150, padL = 70, padR = 12;
  const iw = W - padL - padR;
  const endMs = startMs + SPLAYER_FRISE_WINDOW_MS;
  const X = (ms) => padL + ((Math.min(Math.max(ms, startMs), endMs) - startMs) / SPLAYER_FRISE_WINDOW_MS) * iw;
  const hm = (ms) => tzHM(ms);
  const laneP = 10, laneE = 58, laneS = 98, laneH = 30;
  let svg = '<svg class="sc-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(t('splayer_frise_title')) + '">';
  const label = (y, key) => '<text x="' + (padL - 8) + '" y="' + (y + 19) + '" class="sc-axis" text-anchor="end">' + esc(t(key)) + '</text>';
  svg += label(laneP, 'splayer_frise_programs') + label(laneE, 'splayer_frise_expected') + label(laneS, 'splayer_frise_seen');
  for (const y of [laneP, laneE, laneS]) svg += '<rect x="' + padL + '" y="' + y + '" width="' + iw + '" height="' + laneH + '" fill="var(--bg)" rx="4"/>';
  let pi = 0;
  for (const pr of (programs || [])) {
    const ps = Date.parse(pr.start), pe = Date.parse(pr.end);
    if (Number.isNaN(ps) || Number.isNaN(pe) || pe <= startMs || ps >= endMs) continue;
    const x1 = X(ps), x2 = X(pe);
    const current = nowMs >= ps && nowMs < pe;
    svg += '<rect x="' + (x1 + 0.5).toFixed(1) + '" y="' + (laneP + 2) + '" width="' + Math.max(2, x2 - x1 - 1).toFixed(1) + '" height="' + (laneH - 4) + '" rx="3" fill="' + (current ? 'var(--gold)' : 'var(--blue)') + '" opacity="' + (current ? '0.9' : (pi % 2 ? '0.22' : '0.32')) + '"><title>' + esc(hm(ps) + ' \u2013 ' + hm(pe) + ' \u00b7 ' + (pr.title || '')) + '</title></rect>';
    if (x2 - x1 > 46) svg += '<text x="' + (x1 + 5).toFixed(1) + '" y="' + (laneP + 19) + '" class="sc-prog-label">' + esc(String(pr.title || '').slice(0, Math.max(3, Math.floor((x2 - x1) / 6.2)))) + '</text>';
    pi++;
  }
  for (const c of coverage) {
    if (c.e <= startMs || c.s >= endMs) continue;
    svg += '<rect x="' + X(c.s).toFixed(1) + '" y="' + laneS + '" width="' + Math.max(2, X(c.e) - X(c.s)).toFixed(1) + '" height="' + laneH + '" fill="var(--blue)" opacity="0.12"><title>' + esc(t('splayer_frise_watched')) + '</title></rect>';
  }
  for (let h = 0; h <= 4; h++) {
    const ms = startMs + h * 3600000;
    const x = X(ms).toFixed(1);
    svg += '<line x1="' + x + '" x2="' + x + '" y1="6" y2="132" class="sc-grid"/>';
    svg += '<text x="' + x + '" y="146" class="sc-axis" text-anchor="middle">' + hm(ms) + '</text>';
  }
  const colors = { ok: 'var(--green)', shift: 'var(--amber)', missing: 'var(--red)', unwatched: 'var(--gray)', upcoming: 'var(--gray)' };
  for (const r of rows) {
    if (r.startMs + r.durationS * 1000 < startMs || r.startMs > endMs) continue;
    const w = Math.max(5, X(r.startMs + r.durationS * 1000) - X(r.startMs));
    svg += '<rect x="' + X(r.startMs).toFixed(1) + '" y="' + (laneE + 6) + '" width="' + w.toFixed(1) + '" height="18" rx="3" fill="' + colors[r.status] + '" opacity="' + (r.status === 'unwatched' || r.status === 'upcoming' ? '0.45' : '0.9') + '"><title>' + esc(hm(r.startMs) + ' \u00b7 ' + r.durationS + ' s \u00b7 ' + splayerCalLabel(r)) + '</title></rect>';
  }
  for (const at of outs) {
    if (at < startMs || at > endMs) continue;
    let best = null;
    for (const r of rows) { const d = at - r.startMs; if (best === null || Math.abs(d) < Math.abs(best)) best = d; }
    const col = best !== null && Math.abs(best) <= 10000 ? 'var(--green)' : (best !== null && Math.abs(best) <= 90000 ? 'var(--amber)' : 'var(--blue)');
    svg += '<circle cx="' + X(at).toFixed(1) + '" cy="' + (laneS + 15) + '" r="5" fill="' + col + '" stroke="var(--surface)" stroke-width="2"><title>' + esc(tzHMS(at)) + '</title></circle>';
  }
  if (nowMs >= startMs && nowMs <= endMs) svg += '<line x1="' + X(nowMs).toFixed(1) + '" x2="' + X(nowMs).toFixed(1) + '" y1="4" y2="134" stroke="var(--red)" stroke-width="1.5"/>';
  return svg + '</svg>';
}

function splayerFriseLegend() {
  const dot = (c, label) => '<span><i class="sc-sw" style="background:' + c + '"></i>' + esc(label) + '</span>';
  return '<div class="sc-legend">' + dot('var(--green)', t('splayer_frise_l_ok')) + dot('var(--amber)', t('splayer_frise_l_shift')) + dot('var(--red)', t('splayer_frise_l_missing')) + dot('var(--blue)', t('splayer_frise_l_extra')) + dot('var(--gray)', t('splayer_frise_l_pending')) + '</div>';
}

function splayerCalLabel(r) {
  if (r.status === 'ok') return 'OK';
  if (r.status === 'shift') return splayerFill(t('splayer_cal_shift'), { s: Math.abs(r.deltaS) });
  if (r.status === 'missing') return t('splayer_cal_missing');
  if (r.status === 'unwatched') return t('splayer_cal_unwatched');
  return t('splayer_cal_upcoming');
}

function splayerRenderFrise() {
  const channelId = streamCurrentChannelId;
  if (!channelId) return;
  const now = Date.now();
  if (splayerFrise.startMs == null) splayerFrise.startMs = splayerFriseDefaultStart();
  const startMs = splayerFrise.startMs;
  const endMs = startMs + SPLAYER_FRISE_WINDOW_MS;
  const rows = splayerMatchWindow(splayerFrise.breaks, splayerFriseOuts(), splayerFriseCoverage(), now);
  const outs = splayerFriseOuts();
  const day = (ms) => tzDayMonth(ms);
  const hm = (ms) => tzHM(ms);
  const label = day(startMs) + ' ' + hm(startMs) + ' \u2013 ' + hm(endMs) + ' ' + tzLabel(startMs);
  splayerSet('splayerFriseNav', '<button type="button" class="btn btn-ghost" data-splayer-frise="-1">' + esc(t('splayer_frise_prev')) + '</button><span class="splayer-frise-label">' + esc(label) + '</span><button type="button" class="btn btn-ghost" data-splayer-frise="1">' + esc(t('splayer_frise_next')) + '</button><button type="button" class="btn btn-ghost" data-splayer-frise="0">' + esc(t('splayer_frise_today')) + '</button>');
  splayerSet('splayerFrise', splayerFriseSvg(rows, outs, splayerFriseCoverage(), startMs, now, splayerFrise.programs) + splayerFriseLegend());
  const inWin = rows.filter((r) => r.startMs >= startMs && r.startMs < endMs && r.status !== 'unwatched');
  splayerSet('splayerCalendar', splayerRenderCalendar(inWin));
}

function splayerRenderCalendar(rows) {
  if (!rows.length) return '<div class="empty">' + esc(t('splayer_cal_empty')) + '</div>';
  const hm = (ms) => tzHMS(ms);
  let html = '<div class="rule-table-wrap splayer-scroll"><table class="rule-table"><thead><tr><th>' + esc(t('splayer_cal_planned')) + '</th><th>' + esc(t('splayer_scte_col_duration')) + '</th><th>' + esc(t('splayer_cal_seen')) + '</th><th>' + esc(t('splayer_sess_col_result')) + '</th></tr></thead><tbody>';
  for (const r of rows) {
    const cls = r.status === 'ok' ? 'badge-ok' : (r.status === 'shift' ? 'badge-warning' : (r.status === 'missing' ? 'badge-error' : 'badge-neutral'));
    html += '<tr><td>' + esc(hm(r.startMs)) + '</td><td>' + (r.durationS ? esc(splayerNum(r.durationS, 0) + ' s') : '\u2014') + '</td><td>' + (r.seenMs ? esc(hm(r.seenMs)) : '\u2014') + '</td><td><span class="badge ' + cls + '">' + esc(splayerCalLabel(r)) + '</span></td></tr>';
  }
  return html + '</tbody></table></div>';
}

async function splayerLoadFrise() {
  const channelId = streamCurrentChannelId;
  if (!channelId || splayerFrise.loading) return;
  if (splayerFrise.startMs == null) splayerFrise.startMs = splayerFriseDefaultStart();
  const startMs = splayerFrise.startMs;
  const since = encodeURIComponent(new Date(startMs).toISOString());
  const until = encodeURIComponent(new Date(startMs + SPLAYER_FRISE_WINDOW_MS).toISOString());
  splayerFrise.loading = true;
  try {
    const [b, e, pg] = await Promise.all([
      fetch('/channel-ad-load-breaks?channel_id=' + encodeURIComponent(channelId) + '&since=' + since + '&until=' + until, { headers: authHeaders() }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch('/channel-stream-scte?channel_id=' + encodeURIComponent(channelId) + '&since=' + since + '&until=' + until, { headers: authHeaders() }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch('/channel-history?channel_id=' + encodeURIComponent(channelId) + '&since=' + since + '&until=' + until, { headers: authHeaders() }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    if (channelId === streamCurrentChannelId && startMs === splayerFrise.startMs) {
      splayerFrise.breaks = b.breaks || [];
      splayerFrise.events = e.events || [];
      splayerFrise.coverage = e.coverage || [];
      splayerFrise.programs = pg.programs || [];
      splayerFrise.loadedAt = Date.now();
    }
  } catch { /* the lane stays as it was */ }
  splayerFrise.loading = false;
  splayerRenderFrise();
}

function splayerFriseNavigate(dir) {
  if (dir === 0) splayerFrise.startMs = null;
  else splayerFrise.startMs = (splayerFrise.startMs == null ? splayerFriseDefaultStart() : splayerFrise.startMs) + dir * SPLAYER_FRISE_WINDOW_MS;
  splayerFrise.breaks = []; splayerFrise.events = []; splayerFrise.coverage = []; splayerFrise.programs = [];
  splayerRenderFrise();
  splayerLoadFrise();
}

let splayerScteOpen = {};
function splayerScteKey(m) { return m.kind + ':' + Math.round(m.at_ms / 1000); }

// Current state of the break, from the markers seen so far: in a break
// (OUT without a later IN, still inside its announced duration) or
// programme content.
function splayerScteStatusHtml() {
  const now = Date.now();
  let last = null;
  for (let i = splayerMarkers.length - 1; i >= 0; i--) {
    if (splayerMarkers[i].at_ms <= now + 1000) { last = splayerMarkers[i]; break; }
  }
  const inBreak = last && last.kind === 'out' && (last.duration_s == null || now < last.at_ms + last.duration_s * 1000 + 2000);
  const hm = (ms) => tzHMS(ms);
  let head;
  let sub = '';
  if (inBreak) {
    head = t('splayer_scte_state_break');
    if (last.duration_s != null) {
      const left = Math.max(0, Math.round((last.at_ms + last.duration_s * 1000 - now) / 1000));
      sub = splayerFill(t('splayer_scte_state_break_sub'), { at: hm(last.at_ms), dur: splayerNum(last.duration_s, 0), left: left });
    } else {
      sub = splayerFill(t('splayer_scte_state_break_nodur'), { at: hm(last.at_ms) });
    }
  } else {
    head = t('splayer_scte_state_content');
    sub = last ? splayerFill(t('splayer_scte_state_last'), { kind: last.kind === 'out' ? t('splayer_scte_out') : t('splayer_scte_in'), at: hm(last.at_ms) }) : '';
  }
  const counts = {};
  for (const m of splayerMarkers) for (const sr of (m.srcs || [{ label: m.label, source: m.source }])) {
    const k = (sr.source === 'ts' ? 'TS' : 'HLS') + ' ' + sr.label;
    counts[k] = (counts[k] || 0) + 1;
  }
  const list = Object.keys(counts).map((k) => k + ' ×' + counts[k]).join(', ');
  return '<div class="scte-state ' + (inBreak ? 'scte-state-break' : 'scte-state-content') + '"><b>' + esc(head) + '</b>' + (sub ? ' — ' + esc(sub) : '') + '</div>'
    + (splayerMarkers.length ? '<div class="scte-counts">' + esc(splayerFill(t('splayer_scte_counts'), { n: splayerMarkers.length })) + ' ' + esc(list) + '</div>' : '');
}

function splayerScteDetailHtml(m) {
  let html = '<div class="scte-detail">';
  for (const sr of (m.srcs || [])) {
    html += '<div class="scte-src"><div class="scte-src-title">' + esc((sr.source === 'ts' ? 'TS' : 'HLS') + ' · ' + sr.label) + '</div>';
    if (sr.fields && sr.fields.length) {
      html += '<dl class="scte-fields">';
      for (const f of sr.fields) html += '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>';
      html += '</dl>';
    }
    if (sr.raw) html += '<pre class="scte-raw">' + esc(sr.raw) + '</pre>';
    html += '</div>';
  }
  return html + '</div>';
}

function splayerRenderMarkers() {
  const status = splayerScteStatusHtml();
  if (!splayerMarkers.length) return status + '<div class="empty">' + esc(t('splayer_scte_waiting')) + '</div>';
  let html = status + '<div class="rule-table-wrap splayer-scroll"><table class="rule-table"><thead><tr><th></th><th>' + esc(t('splayer_scte_col_time')) + '</th><th>' + esc(t('splayer_scte_col_source')) + '</th><th>' + esc(t('splayer_scte_col_kind')) + '</th><th>' + esc(t('splayer_scte_col_details')) + '</th><th>' + esc(t('splayer_scte_col_duration')) + '</th></tr></thead><tbody>';
  for (let i = splayerMarkers.length - 1; i >= 0; i--) {
    const m = splayerMarkers[i];
    const key = splayerScteKey(m);
    const open = !!splayerScteOpen[key];
    const when = tzHMS(m.at_ms) + (m.approx ? ' ~' : '');
    const srcs = (m.srcs && m.srcs.length ? m.srcs : [{ label: m.label, source: m.source }]);
    const srcText = srcs.map((x) => (x.source === 'ts' ? 'TS ' : 'HLS ') + x.label).join(' + ');
    const detail = (srcs.find((x) => x.summary) || {}).summary || m.label;
    const pill = '<span class="scte-pill scte-pill-' + m.kind + '">' + (m.kind === 'out' ? 'OUT' : 'IN') + '</span>';
    html += '<tr class="scte-row" data-scte-key="' + esc(key) + '" style="cursor:pointer;"><td class="splayer-chev">' + (open ? '▾' : '▸') + '</td><td>' + esc(when) + '</td><td>' + esc(srcText) + '</td><td>' + pill + '</td><td>' + esc(detail) + '</td><td>' + (m.duration_s != null ? esc(splayerNum(m.duration_s, 1) + ' s') : '—') + '</td></tr>';
    if (open) html += '<tr class="scte-detail-row"><td></td><td colspan="5">' + splayerScteDetailHtml(m) + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}

function splayerRenderScteDecoder() {
  const inp = document.getElementById('splayerScteDecInput');
  const out = document.getElementById('splayerScteDecOut');
  if (!inp || !out) return;
  const text = inp.value.trim();
  if (!text) { out.innerHTML = ''; return; }
  const dec = stscDecodeText(text);
  if (!dec.ok) { out.innerHTML = '<div class="empty">' + esc(t(dec.error === 'format' ? 'splayer_scte_dec_badfmt' : 'splayer_scte_dec_badsec')) + '</div>'; return; }
  let html = '<div class="scte-state scte-state-content"><b>' + esc(dec.desc.summary) + '</b></div><dl class="scte-fields">';
  for (const f of dec.desc.fields) html += '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>';
  out.innerHTML = html + '</dl>';
}

function splayerRenderLoudness() {
  const k = splayerRenderLoudKpis();
  splayerSet('splayerLoudHead', '<h3 style="margin:0;">' + esc(t('splayer_sl_loud_title')) + k.verdict + '</h3>');
  splayerSet('splayerLoudKpis', k.html);
  splayerSet('splayerLoudChart', splayerMeter ? '<div class="splayer-chart-title">' + esc(t('splayer_sl_chart')) + '</div>' + splayerLoudChart() : '');
}

function splayerRenderScteLoudPane() {
  splayerRenderFrise();
  if (Date.now() - splayerFrise.loadedAt > 60000) splayerLoadFrise();
  splayerSet('splayerScte', splayerRenderMarkers());
}

function splayerCollectMarkers(shakaNs, type, response) {
  try {
    const T = shakaNs.net.NetworkingEngine.RequestType;
    if (!response.data) return;
    if (type === T.MANIFEST) {
      const text = new TextDecoder().decode(response.data);
      if (!splayerManifestText || text.indexOf('#EXT-X-STREAM-INF') >= 0) splayerManifestText = text.slice(0, 20000);
      if (text.indexOf('#EXTINF') < 0) return; // master playlist or non-HLS
      const info = stscParsePlaylist(text, response.uri);
      if (Object.keys(splayerPdtBySeg).length > 600) splayerPdtBySeg = {};
      Object.assign(splayerPdtBySeg, info.pdtBySeg);
      stscMerge(splayerMarkers, info.markers);
    } else if (type === T.SEGMENT) {
      const view = new Uint8Array(response.data);
      if (view.length < 188 * 4 || view[0] !== 0x47) return; // not MPEG-TS
      const copy = view.slice();
      const uri = response.uri;
      const original = response.originalUri;
      const fetchedAtMs = Date.now();
      setTimeout(() => {
        try {
          const analysis = analyzeTsSegment(copy);
          const segStartMs = stscSegmentStartMs(splayerPdtBySeg, uri, original);
          stscMerge(splayerMarkers, stscMarkersFromAnalysis(analysis, { segStartMs: segStartMs, fetchedAtMs: fetchedAtMs }));
        } catch { /* one undecodable segment never stops the monitor */ }
      }, 0);
    }
  } catch { /* marker detection is best effort */ }
}

// Own control bar: the native one shows a meaningless duration for a
// live stream (Shaka exposes a huge media duration), so time is shown
// as "Live + elapsed" for live and "position / duration" for VOD.
function splayerFmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const rr = String(r).padStart(2, '0');
  return h > 0 ? h + ':' + mm + ':' + rr : m + ':' + rr;
}

// Pure: the label text for the control bar.
function splayerTimeLabel(isLive, elapsedSec, positionSec, durationSec) {
  if (isLive) return t('splayer_live') + ' \u00b7 ' + t('splayer_playing_for') + ' ' + splayerFmtClock(elapsedSec);
  if (!isFinite(durationSec) || durationSec <= 0 || durationSec > 86400) return splayerFmtClock(positionSec);
  return splayerFmtClock(positionSec) + ' / ' + splayerFmtClock(durationSec);
}

function splayerSyncControls() {
  const video = document.getElementById('splayerVideo');
  if (!video) return;
  const playBtn = document.getElementById('splayerPlayBtn');
  if (playBtn) playBtn.textContent = video.paused ? '\u25b6' : '\u23f8';
  const muteBtn = document.getElementById('splayerMuteBtn');
  if (muteBtn) muteBtn.textContent = video.muted ? '\ud83d\udd07' : '\ud83d\udd0a';
  const label = document.getElementById('splayerTimeLabel');
  if (label) {
    if (!splayerPlayer) { label.textContent = ''; return; }
    let live = false;
    try { live = splayerPlayer.isLive(); } catch { /* not ready */ }
    // Live: the session label already shows the elapsed time.
    label.textContent = live ? '' : splayerTimeLabel(false, 0, video.currentTime, video.duration);
  }
}

function splayerKindOfRequestType(shakaNs, type) {
  const T = shakaNs.net.NetworkingEngine.RequestType;
  if (type === T.MANIFEST) return 'playlist';
  if (type === T.SEGMENT) return 'segment';
  if (type === T.LICENSE) return 'license';
  return 'other';
}

function splayerFileName(uri) {
  try {
    const u = new URL(uri);
    const parts = u.pathname.split('/');
    return parts[parts.length - 1] || u.host;
  } catch { return uri; }
}

// Tells apart "the server does not send CORS headers" from "the server
// cannot be reached" and from an HTTP error, by asking the browser
// twice: a normal request (needs CORS) and a no-cors one (opaque but
// proves the server answered).
async function splayerDiagnoseUrl(url) {
  // The app wraps the global fetch and turns any network failure into a
  // synthetic 503 (utils.js), which would hide a CORS refusal: use the
  // untouched native fetch here.
  const rawFetch = (typeof __nativeFetch === 'function') ? __nativeFetch : fetch;
  try {
    const res = await rawFetch(url, { method: 'GET', cache: 'no-store' });
    if (!res.ok) return t('splayer_diag_http') + ' ' + res.status;
    return t('splayer_diag_playlist_ok');
  } catch {
    try {
      await rawFetch(url, { method: 'GET', mode: 'no-cors', cache: 'no-store' });
      return t('splayer_diag_cors');
    } catch {
      return t('splayer_diag_unreachable');
    }
  }
}

function splayerDescribeError(err) {
  const code = err && err.code;
  // 1001 BAD_HTTP_STATUS, 1002 HTTP_ERROR, 1003 TIMEOUT
  if (code === 1002 || code === 1003) return t('splayer_err_cors') + ' (' + code + ')';
  if (code === 1001) return t('splayer_err_http') + ' (' + code + ')';
  return (err && err.message) ? err.message : t('splayer_err_generic') + ' (' + code + ')';
}

function splayerLatencyNow() {
  try {
    if (splayerPlayer && splayerPlayer.isLive()) {
      const d = splayerPlayer.getPlayheadTimeAsDate();
      if (d) return (Date.now() - d.getTime()) / 1000;
    }
  } catch { /* not live */ }
  return null;
}

function splayerBufferAhead(video) {
  let ahead = null;
  try {
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.currentTime >= video.buffered.start(i) && video.currentTime <= video.buffered.end(i)) ahead = video.buffered.end(i) - video.currentTime;
    }
  } catch { /* no buffer yet */ }
  return ahead;
}

// One sample per tick feeds the charts; the series is thinned when it
// grows very long so a multi-hour session stays light.
function splayerRecordSample(k, ahead, buffering) {
  const tSec = (Date.now() - splayerStartedAt) / 1000;
  let short = null;
  if (splayerMeter) {
    const v = splayerMeter.shortTerm();
    if (v != null && isFinite(v) && v > -70) short = v;
  }
  splayerSamples.push({ t: tSec, est: k.estimatedBps, played: k.playedBps, ahead: ahead, short: short });
  if (splayerSamples.length > 2400) splayerSamples = splayerSamples.filter((x, i) => i % 2 === 0);
  if (ahead != null && splayerPlayedOnce) splayerBufferMin = splayerBufferMin == null ? ahead : Math.min(splayerBufferMin, ahead);
  const open = splayerStallZones.length && splayerStallZones[splayerStallZones.length - 1].x2 == null;
  if (buffering && !open) { splayerStallZones.push({ x1: tSec, x2: null }); splayerLog(t('splayer_ev_buffering')); }
  else if (!buffering && open) { splayerStallZones[splayerStallZones.length - 1].x2 = tSec; splayerLog(t('splayer_ev_resumed')); }
}


// ---- Relance automatique d'un flux figé (nuit du 20 au 21/10 : lecture
// bloquée à 02:25 UTC au début d'une coupure pub, 2 h 39 de buffering sans
// aucune reprise). Pure : à partir du temps écoulé sans progression de
// currentTime et de l'étape déjà tentée, dit quoi faire maintenant.
//   étape 1 (>= 20 s) : retryStreaming() — relance les requêtes du moteur
//   étape 2 (>= 45 s) : saut au bord du direct
//   étape 3 (>= 90 s) : rechargement complet du manifeste, puis on
//                        recommence à l'étape 2 (nouveau rechargement
//                        au plus toutes les 120 s si le blocage dure)
const SPLAYER_STALL_STEPS = [
  { afterSec: 20, action: 'retry' },
  { afterSec: 45, action: 'live-edge' },
  { afterSec: 90, action: 'reload' },
];
function splayerStallDecide(stuckSec, stepDone) {
  for (let i = SPLAYER_STALL_STEPS.length - 1; i >= 0; i--) {
    const st = SPLAYER_STALL_STEPS[i];
    if (stuckSec >= st.afterSec && stepDone < i + 1) return { step: i + 1, action: st.action };
  }
  return null;
}

let splayerProgress = { ct: -1, at: 0, step: 0 };
let splayerStallRecoveries = 0;
let splayerSourceUrl = '';

function splayerRecoverNow(video, decision, stuckSec) {
  const label = splayerFill(t('splayer_stall_' + decision.action.replace('-', '_')), { s: Math.round(stuckSec) });
  splayerStallRecoveries++;
  splayerLog(label);
  if (splayerErrors.length < 60) splayerErrors.push(label);
  try {
    if (decision.action === 'retry') {
      if (typeof splayerPlayer.retryStreaming === 'function') splayerPlayer.retryStreaming();
    } else if (decision.action === 'live-edge') {
      const r = splayerPlayer.seekRange();
      if (r && isFinite(r.end)) video.currentTime = Math.max(r.start, r.end - 3);
    } else if (decision.action === 'reload' && splayerSourceUrl) {
      splayerPlayer.load(splayerSourceUrl).catch(() => {});
    }
    video.play().catch(() => {});
  } catch { /* la relance suivante prendra le relais */ }
}

// Appelée chaque seconde par splayerTick.
function splayerWatchProgress(video) {
  const now = Date.now();
  if (video.paused || video.ended || !splayerPlayedOnce) { splayerProgress = { ct: video.currentTime, at: now, step: 0 }; return; }
  if (Math.abs(video.currentTime - splayerProgress.ct) > 0.05) { splayerProgress = { ct: video.currentTime, at: now, step: 0 }; return; }
  const decision = splayerStallDecide((now - splayerProgress.at) / 1000, splayerProgress.step);
  if (!decision) return;
  splayerRecoverNow(video, decision, (now - splayerProgress.at) / 1000);
  splayerProgress.step = decision.step;
  // Après un rechargement complet, on repart de l'étape 2 dans 120 s.
  if (decision.action === 'reload') { splayerProgress.step = 1; splayerProgress.at = now - 45000; }
}

function splayerTick() {
  splayerSyncControls();
  const video = document.getElementById('splayerVideo');
  if (!splayerPlayer || !video) return;
  const ahead = splayerBufferAhead(video);
  const k = splayerComputeKpis(splayerPlayer.getStats(), { liveLatencySec: splayerLatencyNow(), bufferAheadSec: ahead });
  let buffering = false;
  try { buffering = splayerPlayedOnce && splayerPlayer.isBuffering(); } catch { /* not ready */ }
  splayerRecordSample(k, ahead, buffering);
  splayerWatchProgress(video);
  splayerRender(k);
}

function splayerRender(k) {
  const sess = document.getElementById('splayerSessionLabel');
  if (sess && splayerPlayer) sess.textContent = t('splayer_session_live') + ' · ' + splayerFmtClock((Date.now() - splayerStartedAt) / 1000);
  splayerFillQuality();
  if (splayerSubTab === 'player') {
    splayerSet('splayerMeta', splayerRenderMeta(k));
    splayerSet('splayerKpis', splayerRenderKpis(k));
    splayerSet('splayerCharts', splayerRenderCharts());
    splayerRenderLoudness();
    splayerSet('splayerBottomBody', splayerRenderBottom());
  } else if (splayerSubTab === 'scte') {
    splayerRenderScteLoudPane();
  }
}

// Pure: what a stuck player looks like, from a few video readings.
// Returns null when playback is fine.
function splayerStuckReason(r) {
  if (r.errorCode) return 'error';
  if (r.currentTime > 0.5 && r.videoWidth === 0) return 'novideo';
  if (r.currentTime > 0.5) return null;
  if (r.bufferedSec <= 0.1) return 'nodata';
  return 'nostart';
}

function splayerVideoReading(video) {
  let buffered = 0;
  try { for (let i = 0; i < video.buffered.length; i++) buffered += video.buffered.end(i) - video.buffered.start(i); } catch { /* none */ }
  return { currentTime: video.currentTime, videoWidth: video.videoWidth, bufferedSec: buffered, readyState: video.readyState, paused: video.paused, errorCode: video.error ? video.error.code : 0 };
}

function splayerClearWatchdog() {
  for (const id of splayerWatchdogTimers) clearTimeout(id);
  splayerWatchdogTimers = [];
}

// A player that shows nothing is diagnosed instead of left black:
// after 6 s the audio measurement is switched off (a stuck audio
// graph is the one thing this tab adds to the stream) and playback is
// retried; after 14 s the likely cause is written in the status line.
function splayerArmWatchdog(video) {
  splayerClearWatchdog();
  const sessionStart = splayerStartedAt;
  const status = () => document.getElementById('splayerStatus');
  splayerWatchdogTimers.push(setTimeout(() => {
    if (!splayerPlayer || sessionStart !== splayerStartedAt) return;
    const r = splayerVideoReading(video);
    if (splayerStuckReason(r) === null) return;
    splayerLog(t('splayer_wd_retry') + ' (readyState ' + r.readyState + ', ' + splayerNum(r.bufferedSec, 1) + ' s)');
    if (splayerMeter || splayerProc) {
      splayerTeardownProcessor();
      splayerMeter = null;
      splayerAudioDisabled = true;
      splayerLog(t('splayer_wd_audio_off'));
    }
    try { video.play().catch(() => {}); } catch { /* ignore */ }
  }, 6000));
  splayerWatchdogTimers.push(setTimeout(() => {
    if (!splayerPlayer || sessionStart !== splayerStartedAt) return;
    const r = splayerVideoReading(video);
    const why = splayerStuckReason(r);
    if (why === null) return;
    const tr = splayerActiveTrack();
    const codecs = tr ? [tr.videoCodec, tr.audioCodec].filter(Boolean).join(' + ') : '';
    const msg = t('splayer_wd_' + why) + (codecs ? ' (' + codecs + ')' : '');
    splayerLog(msg);
    const el = status();
    if (el) { el.textContent = msg; el.className = 'status-line err'; }
  }, 14000));
}

function splayerWatchVideoEvents(video) {
  for (const ev of ['waiting', 'stalled', 'error', 'loadedmetadata', 'canplay', 'emptied']) {
    video.addEventListener(ev, () => {
      if (!splayerPlayer) return;
      splayerLog('video: ' + ev + (ev === 'error' && video.error ? ' ' + video.error.code : ''));
    });
  }
}

function splayerSetButtons(running) {
  const startBtn = document.getElementById('splayerStartBtn');
  const stopBtn = document.getElementById('splayerStopBtn');
  const abortBtn = document.getElementById('splayerAbortBtn');
  const label = document.getElementById('splayerSessionLabel');
  if (startBtn) startBtn.classList.toggle('hidden', running);
  if (stopBtn) stopBtn.classList.toggle('hidden', !running);
  if (abortBtn) abortBtn.classList.toggle('hidden', !running);
  if (label) label.classList.toggle('hidden', !running);
}

// save = false discards the session (nothing is sent to the server).
async function splayerStop(save) {
  const shouldSave = save !== false;
  splayerClearWatchdog();
  if (splayerTimer) { clearInterval(splayerTimer); splayerTimer = null; }
  splayerVuStop();
  const status = document.getElementById('splayerStatus');
  const hadSession = Boolean(splayerPlayer && splayerSessionChannel);
  const payload = shouldSave ? splayerBuildSessionPayload() : null;
  if (hadSession) splayerLog(t('splayer_ev_stop'));
  if (payload) {
    splayerSessionChannel = null;
    splayerSaveSession(payload).then(() => { if (payload.channel_id === streamCurrentChannelId) splayerLoadHistory(); });
    if (status) { status.textContent = t('splayer_saved'); status.className = 'status-line'; }
  } else if (hadSession && status) {
    status.textContent = shouldSave ? t('splayer_too_short') : t('splayer_aborted');
    status.className = 'status-line';
  }
  splayerTeardownProcessor();
  if (splayerPlayer) {
    try { await splayerPlayer.destroy(); } catch { /* already gone */ }
    splayerPlayer = null;
  }
  splayerSetButtons(false);
}

function splayerResetSession() {
  splayerAudioDisabled = false;
  splayerNetLog = [];
  splayerErrors = [];
  splayerSwitches = [];
  splayerSwitchLog = [];
  splayerSamples = [];
  splayerStallZones = [];
  splayerEventLog = [];
  splayerManifestText = '';
  splayerPlayedOnce = false;
  splayerProgress = { ct: -1, at: Date.now(), step: 0 };
  splayerStallRecoveries = 0;
  splayerBufferMin = null;
  splayerErrorsRecovered = 0;
  splayerRequestCount = 0;
  splayerSegRateSum = 0;
  splayerSegRateCount = 0;
  splayerMarkers = [];
  splayerScteOpen = {};
  splayerPdtBySeg = {};
  splayerFailedRequests = 0;
  const q = document.getElementById('splayerQuality');
  if (q) { q.dataset.sig = ''; q.innerHTML = '<option value="auto">' + esc(t('splayer_quality_auto')) + '</option>'; q.disabled = true; }
}

async function splayerStart() {
  const channelId = streamCurrentChannelId;
  const source = channelId ? sourcesAll.find((s) => s.channelId === channelId) : null;
  const status = document.getElementById('splayerStatus');
  const video = document.getElementById('splayerVideo');
  if (!source || !source.playerUrl || !video) return;
  splayerPrepareAudio();
  await splayerStop();
  splayerResetSession();
  splayerStartedAt = Date.now();
  splayerSessionChannel = channelId;
  splayerSourceUrl = source.playerUrl;
  if (status) { status.textContent = t('splayer_loading'); status.className = 'status-line'; }
  let shakaNs;
  try {
    shakaNs = await splayerLoadShaka();
  } catch {
    if (status) { status.textContent = t('splayer_err_load_lib'); status.className = 'status-line err'; }
    return;
  }
  shakaNs.polyfill.installAll();
  if (!shakaNs.Player.isBrowserSupported()) {
    if (status) { status.textContent = t('splayer_err_unsupported'); status.className = 'status-line err'; }
    return;
  }
  const player = new shakaNs.Player();
  await player.attach(video);
  // Réglages live (21/10/2026) : avec les valeurs par défaut de Shaka le
  // lecteur se place au bord du direct et ne garde que 0 à 1 s de tampon
  // sur cette chaîne SSAI (playlists de quelques segments) : arrêts
  // permanents, alors que le mini player (video.js) garde ~16 s d'avance.
  // On retient du retard sur le direct (30 s) et on ne reprend qu'avec un
  // tampon de 6 s. Mesuré sur Memocar : tampon moyen 0,7 s -> 16 s, temps
  // figé divisé par deux.
  player.configure(SPLAYER_LIVE_CONFIG);
  // Gap jumps are logged: a hole between segments is a classic cause of stalls.
  player.addEventListener('gapjumped', () => { splayerLog(t('splayer_ev_gapjump')); });
  await splayerSetupLoudness(video);
  splayerPlayer = player;
  player.getNetworkingEngine().registerResponseFilter((type, response) => {
    const kind = splayerKindOfRequestType(shakaNs, type);
    const bytes = response.data ? response.data.byteLength : 0;
    splayerRequestCount++;
    if (kind === 'segment' && bytes > 0 && response.timeMs > 0) {
      splayerSegRateSum += (bytes * 8) / (response.timeMs / 1000);
      splayerSegRateCount++;
    }
    splayerNetLog.push({
      at: tzHMS(Date.now()),
      kind: kind,
      uri: response.uri,
      file: splayerFileName(response.uri),
      status: 200,
      bytes: bytes,
      ms: response.timeMs || 0,
    });
    if (splayerNetLog.length > SPLAYER_NET_LOG_MAX) splayerNetLog.shift();
    splayerCollectMarkers(shakaNs, type, response);
  });
  player.addEventListener('error', (evt) => {
    const d = evt.detail || {};
    splayerErrors.push(splayerDescribeError(d));
    splayerLog(t('splayer_ev_error') + ' ' + splayerDescribeError(d));
    if (d.severity === 1) splayerErrorsRecovered++;
    if (d.code === 1001 || d.code === 1002 || d.code === 1003) {
      splayerFailedRequests++;
      const data = d.data || [];
      const uri = String(data[0] || '');
      splayerNetLog.push({
        at: tzHMS(Date.now()),
        kind: splayerKindOfRequestType(shakaNs, data[4]),
        uri: uri, file: splayerFileName(uri),
        status: d.code === 1001 ? (Number(data[1]) || 0) : (d.code === 1003 ? 'timeout' : 'error'),
        bytes: 0, ms: 0,
      });
      splayerRequestCount++;
      if (splayerNetLog.length > SPLAYER_NET_LOG_MAX) splayerNetLog.shift();
    }
  });
  player.addEventListener('adaptation', () => {
    const tr = splayerActiveTrack();
    if (!tr) return;
    splayerSwitchLog.push({ t: (Date.now() - splayerStartedAt) / 1000, height: tr.height || 0, bps: tr.bandwidth || 0 });
    if (splayerSwitchLog.length > 1) splayerLog(t('splayer_ev_switch') + ' ' + (tr.height ? tr.height + 'p' : splayerFmtMbps(tr.bandwidth)));
  });
  splayerSetButtons(true);
  splayerLog(t('splayer_ev_load'));
  splayerTimer = setInterval(splayerTick, SPLAYER_STATS_INTERVAL_MS);
  if (splayerVuTimer) clearInterval(splayerVuTimer);
  splayerVuTimer = setInterval(splayerVuTick, SPLAYER_VU_INTERVAL_MS);
  try {
    await player.load(source.playerUrl);
    splayerFillQuality();
    try { await video.play(); } catch { /* autoplay refused: person presses play */ }
    splayerArmWatchdog(video);
    if (status) { status.textContent = ''; status.className = 'status-line'; }
  } catch (err) {
    const base = splayerDescribeError(err);
    splayerErrors.push(base);
    if (status) { status.textContent = base; status.className = 'status-line err'; }
    const network = err && (err.code === 1001 || err.code === 1002 || err.code === 1003 || err.category === 1);
    if (network) {
      const verdict = await splayerDiagnoseUrl(source.playerUrl);
      splayerErrors.push(verdict);
      if (status) status.textContent = base + ' — ' + verdict;
    }
  }
  splayerTick();
}

function splayerMedian(values) {
  const v = values.filter((x) => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function splayerFill(str, vars) {
  let out = str;
  for (const key of Object.keys(vars)) out = out.split('{' + key + '}').join(String(vars[key]));
  return out;
}

// Pure: turns stored sessions into a ranked list of findings. Each
// finding is { severity: 'error'|'warning'|'info'|'ok', title, detail }.
function splayerRecommend(sessions) {
  const valid = (sessions || []).filter((s) => s && s.duration_s >= SPLAYER_MIN_SESSION_S && s.metrics);
  const out = [];
  if (!valid.length) return out;
  const n = valid.length;
  const totalDur = valid.reduce((a, s) => a + s.duration_s, 0);

  const withErrors = valid.filter((s) => (s.metrics.errors || []).length > 0).length;
  if (withErrors > 0) {
    out.push({ severity: 'error', title: t('splayer_rec_errors_title'), detail: splayerFill(t('splayer_rec_errors_detail'), { a: withErrors, n: n }) });
  }

  const bufSec = valid.reduce((a, s) => a + (s.metrics.bufferingSec || 0), 0);
  const bufCount = valid.reduce((a, s) => a + (s.metrics.bufferingCount || 0), 0);
  const bufPct = totalDur > 0 ? (bufSec / totalDur) * 100 : 0;
  if (bufPct > 2) {
    out.push({
      severity: bufPct > 5 ? 'error' : 'warning',
      title: t('splayer_rec_buffering_title'),
      detail: splayerFill(t('splayer_rec_buffering_detail'), { pct: splayerNum(bufPct, 1), c: bufCount, n: n }),
    });
  }

  const failed = valid.reduce((a, s) => a + (s.metrics.failedRequests || 0), 0);
  if (failed > 0) {
    out.push({ severity: 'warning', title: t('splayer_rec_failed_title'), detail: splayerFill(t('splayer_rec_failed_detail'), { f: failed, n: n }) });
  }

  const startup = splayerMedian(valid.map((s) => s.metrics.startupSec));
  if (startup != null && startup > 3) {
    out.push({ severity: 'warning', title: t('splayer_rec_startup_title'), detail: splayerFill(t('splayer_rec_startup_detail'), { s: splayerNum(startup, 1) }) });
  }

  const tight = valid.filter((s) => s.metrics.playedBps > 0 && s.metrics.estimatedBps > 0 && s.metrics.estimatedBps < s.metrics.playedBps * 1.3).length;
  if (tight * 2 >= n && tight > 0) {
    out.push({ severity: 'warning', title: t('splayer_rec_margin_title'), detail: splayerFill(t('splayer_rec_margin_detail'), { a: tight, n: n }) });
  }

  const switches = valid.reduce((a, s) => a + (s.metrics.switches || 0), 0);
  const perHour = totalDur > 0 ? switches / (totalDur / 3600) : 0;
  if (perHour > 20) {
    out.push({ severity: 'warning', title: t('splayer_rec_switches_title'), detail: splayerFill(t('splayer_rec_switches_detail'), { h: Math.round(perHour) }) });
  }

  const dropped = valid.reduce((a, s) => a + (s.metrics.dropped || 0), 0);
  const decoded = valid.reduce((a, s) => a + (s.metrics.decoded || 0), 0);
  if (decoded > 0 && (dropped / decoded) * 100 > 3) {
    out.push({ severity: 'info', title: t('splayer_rec_dropped_title'), detail: splayerFill(t('splayer_rec_dropped_detail'), { pct: splayerNum((dropped / decoded) * 100, 1) }) });
  }

  const loudVals = valid.filter((x) => x.duration_s >= 60 && typeof x.metrics.lufsIntegrated === 'number').map((x) => x.metrics.lufsIntegrated);
  const loudMed = splayerMedian(loudVals);
  if (loudMed != null && Math.abs(loudMed - SPLAYER_LOUD_TARGET) > 1) {
    out.push({ severity: 'warning', title: t('splayer_rec_loud_title'), detail: splayerFill(t('splayer_rec_loud_detail'), { v: splayerNum(loudMed, 1), d: (loudMed > SPLAYER_LOUD_TARGET ? '+' : '') + splayerNum(loudMed - SPLAYER_LOUD_TARGET, 1) }) });
  }
  const peaks = valid.map((x) => x.metrics.peakDb).filter((v) => typeof v === 'number');
  if (peaks.length && Math.max.apply(null, peaks) > -1) {
    out.push({ severity: 'info', title: t('splayer_rec_peak_title'), detail: splayerFill(t('splayer_rec_peak_detail'), { v: splayerNum(Math.max.apply(null, peaks), 1) }) });
  }

  if (!out.length) {
    out.push({ severity: 'ok', title: t('splayer_rec_ok_title'), detail: splayerFill(t('splayer_rec_ok_detail'), { n: n }) });
  }
  const rank = { error: 4, warning: 3, info: 2, ok: 1 };
  return out.sort((a, b) => rank[b.severity] - rank[a.severity]);
}

function splayerSessionVerdict(s) {
  const m = s.metrics || {};
  if ((m.errors || []).length > 0) return 'error';
  const bufPct = s.duration_s > 0 ? ((m.bufferingSec || 0) / s.duration_s) * 100 : 0;
  if (bufPct > 5) return 'error';
  if (bufPct > 2 || (m.failedRequests || 0) > 0) return 'warning';
  return 'ok';
}

function splayerFmtDuration(sec) {
  const m = Math.floor(sec / 60);
  const r = Math.round(sec % 60);
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function splayerRenderRecommendations(sessions) {
  const recs = splayerRecommend(sessions);
  if (!recs.length) return '<div class="empty">' + esc(t('splayer_rec_none')) + '</div>';
  let html = '<div class="issue-list">';
  for (const r of recs) {
    const cls = r.severity === 'ok' ? 'badge-ok' : 'badge-' + r.severity;
    const label = r.severity === 'ok' ? 'OK' : streamSeverityLabel(r.severity);
    html += '<div class="issue"><span class="badge ' + cls + '">' + esc(label) + '</span><div><b>' + esc(r.title) + '</b><div class="hint">' + esc(r.detail) + '</div></div></div>';
  }
  return html + '</div>';
}

// Pure: 'up' | 'down' | 'flat' from values ordered oldest to newest.
function splayerTrend(values) {
  const v = values.filter((x) => typeof x === 'number' && isFinite(x));
  if (v.length < 4) return 'flat';
  const half = Math.floor(v.length / 2);
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const first = avg(v.slice(0, half));
  const last = avg(v.slice(v.length - half));
  const base = Math.max(Math.abs(first), 0.0001);
  const change = (last - first) / base;
  if (change > 0.05) return 'up';
  if (change < -0.05) return 'down';
  return 'flat';
}

function splayerTrendLabel(dir) {
  return dir === 'up' ? t('splayer_trend_up') : (dir === 'down' ? t('splayer_trend_down') : t('splayer_trend_flat'));
}

function splayerRenderTrends(sessions) {
  if (!sessions || sessions.length < 2) return '';
  const chrono = sessions.slice(0, 12).reverse();
  const col = (fn) => chrono.map(fn);
  const startups = col((s) => (s.metrics || {}).startupSec);
  const perHour = col((s) => (s.duration_s > 0 ? (((s.metrics || {}).bufferingCount || 0) / s.duration_s) * 3600 : null));
  const rates = col((s) => (s.metrics || {}).playedBps / 1e6);
  const louds = col((s) => (s.metrics || {}).lufsIntegrated);
  const med = (a) => splayerMedian(a);
  const mean = (a) => { const v = a.filter((x) => typeof x === 'number' && isFinite(x) && x > 0); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
  const n = chrono.length;
  const foot = (dir) => splayerTrendLabel(dir);
  let html = '<div class="kpi-row">';
  html += kpiCard(t('splayer_h_startup'), splayerFmtSec(med(startups)), splayerFill(t('splayer_h_last_n'), { n: n }), '', scSparkline(startups, 'var(--blue)'));
  const ph = med(perHour);
  html += kpiCard(t('splayer_h_rebuf_hour'), ph == null ? '—' : splayerNum(ph, 1), foot(splayerTrend(perHour)), '', scSparkline(perHour, 'var(--amber)'));
  const mr = mean(rates);
  html += kpiCard(t('splayer_h_rate'), mr == null ? '—' : splayerFmtMbps(mr * 1e6), foot(splayerTrend(rates)), '', scSparkline(rates, 'var(--green)'));
  const lm = med(louds);
  html += kpiCard(t('splayer_h_loud'), lm == null ? '—' : splayerFmtLufs(lm), t('splayer_loud_target'), '', scSparkline(louds, 'var(--blue)'));
  return html + '</div>';
}

function splayerSessionDetail(s) {
  const m = s.metrics || {};
  const rate = m.avgSegmentBps ? splayerFmtMbps(m.avgSegmentBps) : '—';
  let html = '<div class="splayer-detail">';
  html += '<div><b>' + esc(t('splayer_d_network')) + '</b> ' + esc(splayerFill(t('splayer_d_network_v'), { req: m.requests == null ? '—' : m.requests, fail: m.failedRequests || 0, rate: rate })) + '</div>';
  html += '<div><b>' + esc(t('splayer_d_player')) + '</b> ' + esc(splayerFill(t('splayer_d_player_v'), { ua: splayerBrowserName(s.user_agent), dropped: m.dropped == null ? '—' : m.dropped, lat: splayerFmtSec(m.liveLatencySec) })) + (m.switchPath ? ' · ' + esc(m.switchPath) : '') + '</div>';
  html += '<div><b>' + esc(t('splayer_d_scte')) + '</b> ' + esc(m.scteSeen == null ? '—' : splayerFill(t('splayer_d_scte_v'), { n: m.scteSeen })) + '</div>';
  if ((m.errors || []).length) html += '<div><b>' + esc(t('splayer_d_errors')) + '</b> ' + esc(m.errors.join(' | ')) + '</div>';
  html += '<div><button type="button" class="btn btn-ghost" data-splayer-export="' + esc(String(s.id)) + '">' + esc(t('splayer_d_export')) + '</button></div>';
  return html + '</div>';
}

function splayerRenderSessionsTable(sessions) {
  if (!sessions || !sessions.length) return '<div class="empty">' + esc(t('splayer_sessions_empty')) + '</div>';
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th></th><th>' + esc(t('splayer_sess_col_date')) + '</th><th>' + esc(t('splayer_sess_col_dur')) + '</th><th>' + esc(t('splayer_sess_col_start')) + '</th><th>' + esc(t('splayer_sess_col_buf')) + '</th><th>' + esc(t('splayer_sess_col_rate')) + '</th><th>' + esc(t('splayer_sess_col_sw')) + '</th><th>' + esc(t('splayer_sess_col_scte')) + '</th><th>' + esc(t('splayer_sess_col_loud')) + '</th><th>' + esc(t('splayer_sess_col_result')) + '</th></tr></thead><tbody>';
  sessions.forEach((s, i) => {
    const m = s.metrics || {};
    const v = splayerSessionVerdict(s);
    const verdictLabel = v === 'ok' ? 'OK' : (v === 'warning' ? t('splayer_verdict_warning') : t('splayer_verdict_error'));
    const ms = Date.parse(s.started_at);
    const when = Number.isNaN(ms) ? esc(s.started_at) : esc(tlFmtDay(ms) + ' ' + tlFmtHM(ms));
    html += '<tr class="splayer-sess-row" data-splayer-row="' + i + '" style="cursor:pointer;"><td class="splayer-chev">▸</td><td>' + when + '</td><td>' + splayerFmtDuration(s.duration_s) + '</td><td>' + esc(splayerFmtSec(m.startupSec)) + '</td><td>' + (m.bufferingCount || 0) + ' (' + esc(splayerFmtSec(m.bufferingSec || 0)) + ')</td><td>' + esc(splayerFmtMbps(m.playedBps)) + '</td><td>' + (m.switches || 0) + '</td><td>' + (m.scteSeen == null ? '—' : m.scteSeen) + '</td><td>' + esc(splayerFmtLufs(m.lufsIntegrated)) + '</td><td><span class="badge badge-' + v + '">' + esc(verdictLabel) + '</span></td></tr>';
    html += '<tr class="splayer-detail-row hidden" data-splayer-detail="' + i + '"><td colspan="10">' + splayerSessionDetail(s) + '</td></tr>';
  });
  return html + '</tbody></table></div>';
}

async function splayerLoadHistory() {
  const channelId = streamCurrentChannelId;
  const box = document.getElementById('splayerHistory');
  if (!channelId || !box) return;
  try {
    const res = await fetch('/channel-stream-sessions?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || t('check_generic_server_error'));
    splayerHistorySessions = data.sessions || [];
  } catch (e) {
    splayerHistorySessions = [];
  }
  box.innerHTML =
    '<div class="card"><h3 style="margin:0 0 8px;">' + esc(t('splayer_rec_title')) + '</h3>' + splayerRenderRecommendations(splayerHistorySessions) + '</div>' +
    splayerRenderTrends(splayerHistorySessions) +
    '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + esc(t('splayer_sessions_title')) + '</h3><span class="hint">' + esc(t('splayer_h_kept')) + '</span><button type="button" class="btn btn-primary" id="splayerNewSessionBtn">' + esc(t('splayer_h_new')) + '</button></div>' + splayerRenderSessionsTable(splayerHistorySessions) + '</div>';
}

function splayerExportSession(id) {
  const s = splayerHistorySessions.find((x) => String(x.id) === String(id));
  if (!s) return;
  try {
    const blob = new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'stream-session-' + s.id + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch { /* export is best effort */ }
}

// Builds the payload for a finished session from the live player.
function splayerBuildSessionPayload() {
  if (!splayerPlayer || !splayerSessionChannel) return null;
  const durationS = Math.round((Date.now() - splayerStartedAt) / 1000);
  if (durationS < SPLAYER_MIN_SESSION_S) return null;
  const k = splayerComputeKpis(splayerPlayer.getStats(), { liveLatencySec: splayerLatencyNow(), bufferAheadSec: null });
  const lra = scLoudnessRange(splayerSamples.map((s) => s.short));
  return {
    channel_id: splayerSessionChannel,
    started_at: new Date(splayerStartedAt).toISOString(),
    duration_s: durationS,
    scte_events: stscToPayload(splayerMarkers),
    metrics: {
      startupSec: k.startupSec, bufferingCount: k.bufferingCount, bufferingSec: k.bufferingSec,
      playedBps: k.playedBps, estimatedBps: k.estimatedBps, switches: splayerSwitchCount(),
      dropped: k.dropped, decoded: k.decoded, liveLatencySec: k.liveLatencySec, resolution: k.resolution,
      lufsIntegrated: splayerMeter ? splayerMeter.integrated() : null,
      lufsMomentaryMax: splayerMeter ? splayerMeter.momentaryMax() : null,
      peakDb: splayerMeter ? splayerMeter.peakDb() : null,
      lraLu: lra,
      bufferMinSec: splayerBufferMin,
      avgSegmentBps: splayerSegRateCount > 0 ? splayerSegRateSum / splayerSegRateCount : null,
      scteSeen: splayerMarkers.filter((m) => m.kind === 'out').length,
      switchPath: splayerSwitchPath(),
      errors: splayerErrors.slice(0, 5), requests: splayerRequestCount, failedRequests: splayerFailedRequests,
    },
  };
}

function splayerSaveSession(payload) {
  if (!payload) return Promise.resolve();
  return fetch('/channel-stream-session', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

function streamSelectSubTab(which) {
  if (['player', 'scte', 'history'].indexOf(which) < 0) which = 'player';
  splayerSubTab = which;
  const panes = { player: 'streamPlayerPane', scte: 'streamScteLoudPane', history: 'streamHistoryPane' };
  for (const key of Object.keys(panes)) {
    const el = document.getElementById(panes[key]);
    if (el) el.classList.toggle('hidden', key !== which);
  }
  const btns = document.querySelectorAll('#streamSubTabs [data-stream-sub]');
  for (const b of btns) b.classList.toggle('active', b.dataset.streamSub === which);
  if (which === 'scte') { splayerRenderScteLoudPane(); splayerLoadFrise(); }
  if (which === 'player' && splayerPlayer) splayerTick();
  if (which === 'history') splayerLoadHistory();
}

// Called by refreshStreamTab: a channel switch must stop playback.
function streamPlayerSetChannel(channelId) {
  splayerStop();
  splayerFrise = { startMs: null, breaks: [], events: [], coverage: [], programs: [], loadedAt: 0, loading: false };
  splayerResetSession();
  if (typeof vuMetersClear === 'function') vuMetersClear();
  for (const id of ['splayerMeta', 'splayerKpis', 'splayerCharts', 'splayerBottomBody', 'splayerLoudHead', 'splayerLoudKpis', 'splayerLoudChart', 'splayerFriseNav', 'splayerFrise', 'splayerCalendar', 'splayerScte', 'splayerHistory']) {
    const el = document.getElementById(id);
    if (el) { el._splLast = null; el.innerHTML = ''; }
  }
  const status = document.getElementById('splayerStatus');
  if (status) { status.textContent = ''; status.className = 'status-line'; }
  if (channelId) {
    splayerSet('splayerBottomBody', splayerRenderBottom());
    splayerLoadHistory();
  }
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
  const subTabsEl = document.getElementById('streamSubTabs');
  if (subTabsEl) {
    subTabsEl.addEventListener('click', (evt) => {
      const b = evt.target.closest('[data-stream-sub]');
      if (b) streamSelectSubTab(b.dataset.streamSub);
    });
  }
  const bottomEl = document.getElementById('splayerBottomTabs');
  if (bottomEl) {
    bottomEl.addEventListener('click', (evt) => {
      const b = evt.target.closest('[data-splayer-bt]');
      if (b) splayerSelectBottomTab(b.dataset.splayerBt);
    });
  }
  const histEl = document.getElementById('splayerHistory');
  if (histEl) {
    histEl.addEventListener('click', (evt) => {
      const exp = evt.target.closest('[data-splayer-export]');
      if (exp) { splayerExportSession(exp.dataset.splayerExport); return; }
      if (evt.target.closest('#splayerNewSessionBtn')) { streamSelectSubTab('player'); return; }
      const row = evt.target.closest('[data-splayer-row]');
      if (!row) return;
      const detail = histEl.querySelector('[data-splayer-detail="' + row.dataset.splayerRow + '"]');
      if (!detail) return;
      const open = detail.classList.toggle('hidden') === false;
      const chev = row.querySelector('.splayer-chev');
      if (chev) chev.textContent = open ? '▾' : '▸';
    });
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pagehide', () => { splayerSaveSession(splayerBuildSessionPayload()); });
  }
  const vEl = document.getElementById('splayerVideo');
  if (vEl) {
    vEl.addEventListener('play', splayerSyncControls);
    vEl.addEventListener('pause', splayerSyncControls);
    vEl.addEventListener('volumechange', splayerSyncControls);
    vEl.addEventListener('playing', () => {
      if (splayerPlayer && !splayerPlayedOnce) { splayerPlayedOnce = true; splayerLog(t('splayer_ev_play')); }
    });
  }
  if (vEl) splayerWatchVideoEvents(vEl);
  const qEl = document.getElementById('splayerQuality');
  if (qEl) qEl.addEventListener('change', () => splayerChooseQuality(qEl.value));
  const playEl = document.getElementById('splayerPlayBtn');
  if (playEl) playEl.addEventListener('click', () => {
    const v = document.getElementById('splayerVideo');
    if (!v || !splayerPlayer) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  });
  const muteEl = document.getElementById('splayerMuteBtn');
  if (muteEl) muteEl.addEventListener('click', () => {
    const v = document.getElementById('splayerVideo');
    if (v) v.muted = !v.muted;
  });
  const fsEl = document.getElementById('splayerFsBtn');
  if (fsEl) fsEl.addEventListener('click', () => {
    const box = document.getElementById('splayerBox');
    if (!box) return;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    const req = box.requestFullscreen || box.webkitRequestFullscreen;
    if (req) req.call(box);
  });
  const startEl = document.getElementById('splayerStartBtn');
  if (startEl) startEl.addEventListener('click', splayerStart);
  const stopEl = document.getElementById('splayerStopBtn');
  if (stopEl) stopEl.addEventListener('click', () => splayerStop(true));
  const abortEl = document.getElementById('splayerAbortBtn');
  if (abortEl) abortEl.addEventListener('click', () => splayerStop(false));
  const scteEl = document.getElementById('splayerScte');
  if (scteEl) scteEl.addEventListener('click', (evt) => {
    const row = evt.target.closest('[data-scte-key]');
    if (!row) return;
    const key = row.dataset.scteKey;
    splayerScteOpen[key] = !splayerScteOpen[key];
    splayerSet('splayerScte', splayerRenderMarkers());
  });
  const decBtn = document.getElementById('splayerScteDecBtn');
  if (decBtn) decBtn.addEventListener('click', splayerRenderScteDecoder);
  const decInp = document.getElementById('splayerScteDecInput');
  if (decInp) decInp.addEventListener('input', splayerRenderScteDecoder);
  const friseNav = document.getElementById('splayerFriseNav');
  if (friseNav) friseNav.addEventListener('click', (evt) => {
    const b = evt.target.closest('[data-splayer-frise]');
    if (b) splayerFriseNavigate(Number(b.dataset.splayerFrise));
  });
}
`;
