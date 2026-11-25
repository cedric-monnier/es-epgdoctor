// Stream tab "Lecteur & QoE" (1.9.102) — pure KPI maths, rendering,
// error mapping, and that the page wiring (markup + bundle) exists.
let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }

const { UTILS_JS } = await import('../src/frontend/client/utils.js');
const { I18N_JS } = await import('../src/frontend/client/i18n.js');
const { STREAM_VIEW_JS } = await import('../src/frontend/client/stream-view.js');
const { STREAM_PLAYER_JS } = await import('../src/frontend/client/stream-player.js');
const { STREAM_CHARTS_JS } = await import('../src/frontend/client/stream-charts.js');
const { TAB_STREAM } = await import('../src/frontend/markup/tab-stream.js');
const { HTML_PAGE } = await import('../src/frontend/index.js');

const stub = 'let sourcesAll = []; function tlFmtDay() { return "20 oct."; } function tlFmtHM() { return "14:50"; } function authHeaders() { return {}; } function activateTab() {} function infoIcon() { return ""; } function kpiCard(l, v, f, tip, sp) { return "<div class=\\"kpi-card\\">" + esc(l) + esc(v) + esc(f) + (sp || "") + "</div>"; }';
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + STREAM_VIEW_JS + '\n' + STREAM_CHARTS_JS + '\n' + STREAM_PLAYER_JS +
  '\nmodule.exports = { splayerComputeKpis, splayerRenderKpis, splayerRenderNetLog, splayerDescribeError, splayerFileName, splayerSetLog: (l) => { splayerNetLog = l; }, splayerRecommend, splayerRenderSessionsTable, splayerRenderRecommendations, splayerSessionVerdict, splayerMedian, splayerEnsureAudioRunning, splayerDiagnoseUrl, splayerTimeLabel, splayerFmtClock, splayerSetSwitchLog: (l) => { splayerSwitchLog = l; }, splayerSetSamples: (l) => { splayerSamples = l; }, splayerSetZones: (l) => { splayerStallZones = l; }, splayerRenderCharts, splayerMatchWindow, splayerFriseSvg, splayerStuckReason, splayerTrend, splayerRenderTrends, splayerSwitchPath, splayerSwitchCount, scLoudnessRange, scChart, scSparkline, scChannelBars, splayerBrowserName, splayerPrettyCodec, splayerRenderTracks, splayerRenderManifest, splayerRenderLog, splayerLog, splayerSessionDetail };';
const fn = new Function('module', 'document', 'localStorage', 'fetch', 'window', combined);
const mod = { exports: {} };
const el = () => ({ addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, innerHTML: '' });
fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} }, async () => ({}), {});
const m = mod.exports;

const k = m.splayerComputeKpis({
  loadLatency: 1.87, bufferingTime: 3.2, streamBandwidth: 3600000, estimatedBandwidth: 21000000,
  width: 1920, height: 1080, droppedFrames: 14, decodedFrames: 1000,
  stateHistory: [{ state: 'buffering' }, { state: 'playing' }, { state: 'buffering' }, { state: 'playing' }],
  switchHistory: [{}, {}, {}],
}, { liveLatencySec: 9.4, bufferAheadSec: 12 });
check('startup kept', k.startupSec === 1.87);
check('initial buffering is not a rebuffer: 1 stall counted, bufferingTime fallback', k.bufferingCount === 1 && k.bufferingSec === 3.2);
const withDur = m.splayerComputeKpis({ bufferingTime: 25.4, stateHistory: [{ state: 'buffering', duration: 24 }, { state: 'playing', duration: 30 }, { state: 'buffering', duration: 1.4 }, { state: 'playing', duration: 10 }] }, {});
check('stall time excludes the initial load (24 s ignored)', withDur.bufferingCount === 1 && Math.abs(withDur.bufferingSec - 1.4) < 1e-9);
check('never started playing: no stall counted', m.splayerComputeKpis({ bufferingTime: 5, stateHistory: [{ state: 'buffering' }] }, {}).bufferingCount === 0);
check('resolution formatted', k.resolution === '1920x1080');
check('dropped pct 1.4', Math.abs(k.droppedPct - 1.4) < 1e-9);
check('3 switches', k.switches === 3);
const empty = m.splayerComputeKpis(null, null);
check('empty stats safe', empty.startupSec === null && empty.bufferingCount === 0 && empty.droppedPct === 0 && empty.resolution === null);

const html = m.splayerRenderKpis(k);
check('6 KPI cards', (html.match(/class="kpi-card"/g) || []).length === 6);
check('Mbit/s with comma decimal', html.includes('3,60 Mbit/s'));
check('empty KPIs render dashes', m.splayerRenderKpis(empty).includes('—'));

check('empty net log message', m.splayerRenderNetLog().includes('empty'));
m.splayerSetLog([
  { at: '14:50:01', kind: 'playlist', uri: 'https://x/a/index.m3u8', file: 'index.m3u8', status: 200, bytes: 1200, ms: 80 },
  { at: '14:50:03', kind: 'segment', uri: 'https://x/a/seg2.ts', file: 'seg2.ts', status: 503, bytes: 0, ms: 1640 },
  { at: '14:50:02', kind: 'segment', uri: 'https://x/a/seg1.ts', file: 'seg1.ts', status: 200, bytes: 1000000, ms: 400 },
]);
const net = m.splayerRenderNetLog();
check('segment size shown in Ko', net.includes('976,6 Ko'));
check('failed request row flagged with its status', net.includes('splayer-row-fail') && net.includes('>503<'));
check('newest first', net.indexOf('seg1.ts') < net.indexOf('seg2.ts') && net.indexOf('seg2.ts') < net.indexOf('index.m3u8'));
check('playlist size and duration', /index\.m3u8<\/td><td>200<\/td><td>1,2 Ko<\/td><td>80 ms/.test(net));
check('file name from uri', m.splayerFileName('https://h/c/d/master.m3u8?x=1') === 'master.m3u8');
check('CORS-ish error mapped', m.splayerDescribeError({ code: 1002 }).includes('CORS'));
check('HTTP error mapped', m.splayerDescribeError({ code: 1001 }).includes('HTTP'));

check('markup has the three panes, sub tabs, charts and inspector', ['streamSubTabs', 'streamPlayerPane', 'streamScteLoudPane', 'streamHistoryPane', 'splayerVideo', 'splayerKpis', 'splayerCharts', 'splayerBottomTabs', 'splayerBottomBody', 'splayerLoudKpis', 'splayerCalendar', 'splayerStopBtn', 'splayerAbortBtn', 'splayerQuality'].every((id) => TAB_STREAM.includes('id="' + id + '"')));
check('static analysis is gone from the markup', ['streamStaticPane', 'streamRunCheckBtn', 'streamResults', 'data-stream-sub="static"'].every((x) => !TAB_STREAM.includes(x)));
check('bundle contains player module', HTML_PAGE.includes('splayerStart'));
check('shaka not loaded eagerly in the page', !/<script[^>]+shaka/i.test(HTML_PAGE));
try { new Function(STREAM_PLAYER_JS); check('player JS parses', true); } catch (e) { check('player JS parses: ' + e.message, false); }

// ---- Phase 2: recommendations + sessions table ----
const mk = (o) => ({ duration_s: 600, started_at: '2026-10-20T12:00:00Z', metrics: Object.assign({ startupSec: 1.8, bufferingCount: 0, bufferingSec: 0, playedBps: 3600000, estimatedBps: 21000000, switches: 1, dropped: 0, decoded: 1000, errors: [], failedRequests: 0 }, o) });
check('no sessions -> no recommendation', m.splayerRecommend([]).length === 0);
check('short sessions ignored', m.splayerRecommend([{ duration_s: 5, metrics: {} }]).length === 0);
const okRec = m.splayerRecommend([mk({}), mk({})]);
check('healthy sessions -> single OK finding', okRec.length === 1 && okRec[0].severity === 'ok');
const bad = m.splayerRecommend([mk({ bufferingSec: 60, bufferingCount: 4 }), mk({ errors: ['x'] }), mk({ startupSec: 5 }), mk({ failedRequests: 2 })]);
const sevs = bad.map((r) => r.severity);
check('errors ranked first', bad[0].severity === 'error');
check('buffering 2.5% flagged as warning', bad.some((r) => r.title === 'Mises en tampon trop fréquentes' && r.severity === 'warning'));
check('buffering 10% flagged as error', m.splayerRecommend([mk({ bufferingSec: 60, bufferingCount: 4 })]).some((r) => r.title === 'Mises en tampon trop fréquentes' && r.severity === 'error'));
check('median startup ignores one outlier', !bad.some((r) => r.title === 'Démarrage lent'));
check('slow median startup flagged', m.splayerRecommend([mk({ startupSec: 5 }), mk({ startupSec: 4 })]).some((r) => r.title === 'Démarrage lent'));
check('failed requests flagged', bad.some((r) => r.title === 'Requêtes en échec'));
check('no ok finding when problems exist', !sevs.includes('ok'));
check('margin rule needs half the sessions', m.splayerRecommend([mk({ estimatedBps: 4000000 }), mk({}), mk({})]).every((r) => r.title !== 'Marge de débit faible'));
check('margin rule fires at half', m.splayerRecommend([mk({ estimatedBps: 4000000 }), mk({})]).some((r) => r.title === 'Marge de débit faible'));
check('switches per hour rule', m.splayerRecommend([mk({ switches: 40 })]).some((r) => r.title === 'Qualité instable'));
check('dropped frames info', m.splayerRecommend([mk({ dropped: 100 })]).some((r) => r.severity === 'info'));
check('median helper', m.splayerMedian([3, 1, 2]) === 2 && m.splayerMedian([1, 2, 3, 4]) === 2.5 && m.splayerMedian([]) === null);
check('verdict error on errors', m.splayerSessionVerdict(mk({ errors: ['x'] })) === 'error');
check('verdict warning at 3% buffering', m.splayerSessionVerdict(mk({ bufferingSec: 18 })) === 'warning');
check('verdict ok', m.splayerSessionVerdict(mk({})) === 'ok');
const tbl = m.splayerRenderSessionsTable([mk({ bufferingCount: 2, bufferingSec: 3.2, resolution: '1920x1080' })]);
check('sessions table row rendered with expandable detail', tbl.includes('10:00') && tbl.includes('2 (3,2 s)') && tbl.includes('data-splayer-row="0"') && tbl.includes('data-splayer-detail="0"') && tbl.includes('data-splayer-export'));
check('empty sessions message', m.splayerRenderSessionsTable([]).includes('class="empty"'));
check('history container in markup', TAB_STREAM.includes('id="splayerHistory"'));

// ---- Formats follow the interface language ----
{
  const fnEn = new Function('module', 'document', 'localStorage', 'fetch', 'window', combined);
  const modEn = { exports: {} };
  fnEn(modEn, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: (k) => (k === 'es_locale' ? 'en' : null), setItem() {} }, async () => ({}), {});
  const en = modEn.exports;
  const kEn = en.splayerComputeKpis({ streamBandwidth: 3600000, estimatedBandwidth: 21000000, switchHistory: [{}], droppedFrames: 14, decodedFrames: 1000, loadLatency: 1.87 }, {});
  const htmlEn = en.splayerRenderKpis(kEn);
  check('EN: decimal point and Mbps', htmlEn.includes('21.00 Mbps') && htmlEn.includes('3.60 Mbps'));
  check('EN: percent without space', htmlEn.includes('1.4%'));
  check('EN: seconds with point', htmlEn.includes('1.9 s'));
  check('EN: startup badge and target', htmlEn.includes('Good') && htmlEn.includes('target &lt; 3 s'));
  en.splayerSetLog([{ at: '14:50:02', kind: 'segment', uri: 'u', file: 'seg1.ts', status: 200, bytes: 1024 * 1024, ms: 400 }]);
  check('EN: MB unit', en.splayerRenderNetLog().includes('1.0 MB'));
  m.splayerSetSwitchLog([{ t: 0, height: 1080, bps: 3600000 }, { t: 60, height: 720, bps: 2000000 }, { t: 120, height: 1080, bps: 3600000 }]);
  check('switch count ignores the initial selection', m.splayerSwitchCount() === 2);
  check('switch path', m.splayerSwitchPath() === '1080p → 720p → 1080p');
  const kSw = m.splayerRenderKpis(k);
  check('FR: ABR switches tile with the sequence', kSw.includes('Bascules ABR') && kSw.includes('1080p → 720p → 1080p'));
  check('FR: percent with space, comma', kSw.includes('1,4 %'));
  m.splayerSetSwitchLog([]);
  check('no switch yet', m.splayerSwitchCount() === 0);
}
// ---- Loudness recommendations ----
{
  const mk2 = (o, d = 600) => ({ duration_s: d, started_at: '2026-10-20T12:00:00Z', metrics: Object.assign({ startupSec: 1.8, bufferingCount: 0, bufferingSec: 0, playedBps: 3600000, estimatedBps: 21000000, switches: 1, dropped: 0, decoded: 1000, errors: [], failedRequests: 0 }, o) });
  check('loudness off target flagged', m.splayerRecommend([mk2({ lufsIntegrated: -19.5 }), mk2({ lufsIntegrated: -20 })]).some((r) => r.title === 'Loudness hors cible'));
  check('loudness within ±1 LU is fine', m.splayerRecommend([mk2({ lufsIntegrated: -23.4 })]).every((r) => r.title !== 'Loudness hors cible'));
  check('short sessions ignored for loudness', m.splayerRecommend([mk2({ lufsIntegrated: -10 }, 30)]).every((r) => r.title !== 'Loudness hors cible'));
  check('peak near 0 dBFS reported', m.splayerRecommend([mk2({ peakDb: -0.2 })]).some((r) => r.title === 'Pic audio proche de la saturation'));
}
// ---- Audio context safety (a suspended context must never capture the element) ----
{
  check('running context -> true at once', await m.splayerEnsureAudioRunning({ state: 'running' }, 50) === true);
  check('no context -> false', await m.splayerEnsureAudioRunning(null, 50) === false);
  const stuck = { state: 'suspended', resume: () => new Promise(() => {}) };
  check('context that never resumes -> false after timeout', await m.splayerEnsureAudioRunning(stuck, 30) === false);
  const ok = { state: 'suspended', resume() { return Promise.resolve().then(() => { ok.state = 'running'; }); } };
  check('context that resumes -> true', await m.splayerEnsureAudioRunning(ok, 200) === true);
  const refuses = { state: 'suspended', resume: () => Promise.reject(new Error('x')) };
  check('refused resume -> false', await m.splayerEnsureAudioRunning(refuses, 200) === false);
}
// ---- URL diagnosis ----
{
  const mkFn = (fetchImpl) => { const f = new Function('module', 'document', 'localStorage', 'fetch', 'window', combined); const mm = { exports: {} }; f(mm, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} }, fetchImpl, {}); return mm.exports; };
  const cors = mkFn(async (u, o) => { if (o && o.mode === 'no-cors') return {}; throw new TypeError('Failed to fetch'); });
  check('diagnosis: no CORS headers', (await cors.splayerDiagnoseUrl('u')).includes('CORS'));
  const down = mkFn(async () => { throw new TypeError('Failed to fetch'); });
  check('diagnosis: unreachable', (await down.splayerDiagnoseUrl('u')).includes('injoignable'));
  const h403 = mkFn(async () => ({ ok: false, status: 403 }));
  check('diagnosis: HTTP status', (await h403.splayerDiagnoseUrl('u')).includes('403'));
  const fine = mkFn(async () => ({ ok: true, status: 200 }));
  check('diagnosis: playlist fine', (await fine.splayerDiagnoseUrl('u')).includes('accessible'));
}
// ---- Control bar time label (the native bar showed 596523:14:07 on a live stream) ----
check('live: no duration shown, elapsed clock only', m.splayerTimeLabel(true, 63, 1e9, 2147483647) === 'Direct · en lecture depuis 1:03');
check('live label never contains the huge media duration', !m.splayerTimeLabel(true, 63, 1e9, 2147483647).includes('596523'));
check('VOD: position / duration', m.splayerTimeLabel(false, 0, 65, 3725) === '1:05 / 1:02:05');
check('VOD with absurd duration falls back to position only', m.splayerTimeLabel(false, 0, 65, 2147483647) === '1:05');
check('VOD with unknown duration', m.splayerTimeLabel(false, 0, 7, NaN) === '0:07');
check('clock formats hours', m.splayerFmtClock(3725) === '1:02:05' && m.splayerFmtClock(59) === '0:59');
check('markup has own controls and no native controls attribute', TAB_STREAM.includes('id="splayerPlayBtn"') && TAB_STREAM.includes('id="splayerFsBtn"') && !/<video[^>]*\scontrols/.test(TAB_STREAM));

// ---- Charts (1.9.108) ----
{
  check('empty charts show the waiting message', m.splayerRenderCharts().includes('empty'));
  const samples = [];
  for (let i = 0; i <= 120; i++) samples.push({ t: i, est: 7200000, played: i < 60 ? 3600000 : 2000000, ahead: i > 40 && i < 46 ? 0 : 18, short: -21 + Math.sin(i / 5) });
  m.splayerSetSamples(samples);
  m.splayerSetSwitchLog([{ t: 0, height: 1080, bps: 3600000 }, { t: 60, height: 720, bps: 2000000 }]);
  m.splayerSetZones([{ x1: 41, x2: 46 }, { x1: 100, x2: null }]);
  const charts = m.splayerRenderCharts();
  check('two SVG charts rendered', (charts.match(/<svg class="sc-chart"/g) || []).length === 2);
  check('estimated and played series drawn', (charts.match(/<path d="M/g) || []).length >= 4);
  check('switch marker with a title', charts.includes('<title>bascule 720p</title>'));
  check('stall zones drawn in red, open zone runs to the end', (charts.match(/fill="var\(--red\)" opacity="0.22"/g) || []).length === 2);
  check('axis shows the session length', charts.includes('2:00'));
  check('legend and stall note', charts.includes('Zones rouges') && charts.includes('débit du flux joué'));
  check('svg is responsive (viewBox, no fixed width attribute)', charts.includes('viewBox="0 0 520 170"') && !/<svg[^>]*\swidth=/.test(charts));
  const sp = m.scSparkline([1, 2, 3, 2, 4], 'red');
  check('sparkline path', sp.includes('<path') && m.scSparkline([1], 'red') === '');
  check('sparkline flat series does not divide by zero', !m.scSparkline([2, 2, 2], 'red').includes('NaN'));
  const lra = m.scLoudnessRange(samples.map((x) => x.short));
  check('LRA computed from short-term values', lra > 0.5 && lra < 3);
  check('LRA needs enough data', m.scLoudnessRange([-20, -21]) === null);
  const bars = m.scChannelBars([{ name: 'L', db: -19, label: '-19 dB' }, { name: 'LFE', db: -34, label: '-34 dB' }, { name: 'C', db: null }], -60);
  check('channel bars: width follows level', bars.includes('width:68%') && bars.includes('width:43%') && bars.includes('—'));
  m.splayerSetSamples([]); m.splayerSetZones([]); m.splayerSetSwitchLog([]);
}
// ---- Calendar vs markers ----
{
  const base = Date.parse('2026-10-20T12:00:00Z');
  const brk = (offS, dur) => ({ break_start: new Date(base + offS * 1000).toISOString(), break_duration_s: dur });
  const cov = [{ s: base, e: base + 2000 * 1000 }];
  const rows = m.splayerMatchWindow([brk(300, 120), brk(900, 120), brk(1500, 120), brk(5000, 120), brk(-3000, 60)], [base + 302000, base + 950000], cov, base + 2000 * 1000);
  check('rows sorted by time', rows[0].startMs < rows[1].startMs);
  const byOff = (o) => rows.find((r) => r.startMs === base + o * 1000);
  check('marker within 10 s -> ok', byOff(300).status === 'ok');
  check('marker within 90 s -> shifted, with the delta', byOff(900).status === 'shift' && byOff(900).deltaS === 50);
  check('watched, past, no marker -> missing', byOff(1500).status === 'missing');
  check('future break -> upcoming', byOff(5000).status === 'upcoming');
  check('past break outside any watched period -> not watched, never missing', byOff(-3000).status === 'unwatched');
  check('a break that just started is not yet missing', m.splayerMatchWindow([brk(1990, 60)], [], cov, base + 2000 * 1000)[0].status === 'upcoming');
  const svg = m.splayerFriseSvg(rows, [base + 302000, base + 950000, base + 1200000], cov, base - 3600000, base + 2000 * 1000, [{ start: new Date(base - 600000).toISOString(), end: new Date(base + 1800000).toISOString(), title: 'Journal du matin' }, { start: new Date(base + 1800000).toISOString(), end: new Date(base + 5400000).toISOString(), title: 'Autre' }]);
  check('mini frise: programmes lane with the current programme highlighted', svg.includes('Journal du matin') && svg.includes('fill="var(--gold)"') && svg.includes('>Programmes<'));
  check('mini frise: expected bars, seen dots, now line, watched band', svg.includes('<rect x=') && (svg.match(/<circle/g) || []).length === 3 && svg.includes('stroke="var(--red)"') && svg.includes('Flux observé'));
  check('mini frise: seen marker outside the calendar is blue', svg.includes('fill="var(--blue)" stroke'));
  check('frise markup in the SCTE pane', TAB_STREAM.includes('id="splayerFrise"') && TAB_STREAM.includes('id="splayerFriseNav"') && !TAB_STREAM.includes('splayerOpenFriseBtn'));
}
// ---- Stuck player diagnosis ----
{
  const r = (o) => Object.assign({ currentTime: 0, videoWidth: 0, bufferedSec: 0, errorCode: 0 }, o);
  check('playing normally -> not stuck', m.splayerStuckReason(r({ currentTime: 12, videoWidth: 1280, bufferedSec: 8 })) === null);
  check('nothing buffered -> no data', m.splayerStuckReason(r({})) === 'nodata');
  check('data buffered but no start', m.splayerStuckReason(r({ bufferedSec: 6 })) === 'nostart');
  check('audio runs, no picture', m.splayerStuckReason(r({ currentTime: 5, videoWidth: 0, bufferedSec: 6 })) === 'novideo');
  check('decode error wins', m.splayerStuckReason(r({ errorCode: 3, bufferedSec: 6 })) === 'error');
  check('stuck messages exist in both languages', ['nodata', 'nostart', 'novideo', 'error'].every((k) => I18N_JS.includes('splayer_wd_' + k)));
}
// ---- Trends and history ----
{
  check('trend up', m.splayerTrend([1, 1, 1, 1, 2, 2, 2, 2]) === 'up');
  check('trend down', m.splayerTrend([4, 4, 3, 3, 2, 2, 1, 1]) === 'down');
  check('trend flat', m.splayerTrend([2, 2, 2, 2, 2.02, 2, 2, 2]) === 'flat');
  check('trend with too few points is flat', m.splayerTrend([1, 5]) === 'flat');
  const mkS = (i, o) => ({ id: i, duration_s: 600, started_at: '2026-10-' + (10 + i) + 'T12:00:00Z', user_agent: 'Mozilla/5.0 Chrome/126.0 Safari/537', metrics: Object.assign({ startupSec: 1.5 + i * 0.1, bufferingCount: i, playedBps: 3600000, lufsIntegrated: -22 }, o) });
  const trends = m.splayerRenderTrends([mkS(1), mkS(2), mkS(3), mkS(4), mkS(5), mkS(6)]);
  check('four trend tiles with sparklines', (trends.match(/class="kpi-card"/g) || []).length === 4 && (trends.match(/sc-spark/g) || []).length >= 3);
  check('no trends for a single session', m.splayerRenderTrends([mkS(1)]) === '');
  const detail = m.splayerSessionDetail(mkS(1, { requests: 412, failedRequests: 1, avgSegmentBps: 21000000, scteSeen: 4, dropped: 14, liveLatencySec: 9.4, switchPath: '1080p → 720p → 1080p', errors: ['x'] }));
  check('session detail: network, player, SCTE, export', detail.includes('412 requêtes') && detail.includes('21,00 Mbit/s') && detail.includes('Chrome 126') && detail.includes('4 marqueur(s)') && detail.includes('1080p → 720p') && detail.includes('Exporter en JSON'));
  check('browser name parsing', m.splayerBrowserName('Mozilla/5.0 Edg/125.0.1 Chrome/125.0') === 'Edge 125' && m.splayerBrowserName('Mozilla/5.0 Firefox/127.0') === 'Firefox 127' && m.splayerBrowserName('Version/17.4 Safari/605') === 'Safari 17');
  check('codec names', m.splayerPrettyCodec('avc1.640028') === 'H.264' && m.splayerPrettyCodec('mp4a.40.2') === 'AAC' && m.splayerPrettyCodec('hvc1.1.6') === 'H.265');
  check('manifest tab empty then filled', m.splayerRenderManifest().includes('empty'));
  check('event log empty then filled', m.splayerRenderLog().includes('empty'));
  m.splayerLog('Mise en tampon');
  check('event log lists events', m.splayerRenderLog().includes('Mise en tampon'));
  check('tracks tab without a player', m.splayerRenderTracks().includes('empty'));
}
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
