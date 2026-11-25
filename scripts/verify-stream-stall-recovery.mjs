// Relance automatique d'un flux figé (nuit du 20 au 21/10/2026 : lecture
// bloquée à 02:25 UTC au début d'une coupure pub, jamais reprise).
let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }
const { UTILS_JS } = await import('../src/frontend/client/utils.js');
const { I18N_JS } = await import('../src/frontend/client/i18n.js');
const { STREAM_VIEW_JS } = await import('../src/frontend/client/stream-view.js');
const { STREAM_PLAYER_JS } = await import('../src/frontend/client/stream-player.js');
const { STREAM_CHARTS_JS } = await import('../src/frontend/client/stream-charts.js');

const stub = 'let sourcesAll = []; function tlFmtDay() { return ""; } function tlFmtHM() { return ""; } function authHeaders() { return {}; } function activateTab() {} function infoIcon() { return ""; } function kpiCard() { return ""; }';
const combined = UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + STREAM_VIEW_JS + '\n' + STREAM_CHARTS_JS + '\n' + STREAM_PLAYER_JS +
  '\nmodule.exports = { splayerStallDecide, splayerWatchProgress, setup: (p, url) => { splayerPlayer = p; splayerSourceUrl = url; splayerPlayedOnce = true; splayerProgress = { ct: -1, at: Date.now(), step: 0 }; }, rewind: (ms) => { splayerProgress.at -= ms; }, errors: () => splayerErrors, recoveries: () => splayerStallRecoveries };';
const mod = { exports: {} };
new Function('module', 'document', 'localStorage', 'fetch', 'window', combined)(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} }, async () => ({}), {});
const m = mod.exports;

check('no action before 20 s', m.splayerStallDecide(19, 0) === null);
check('20 s: retry streaming', m.splayerStallDecide(20, 0).action === 'retry');
check('45 s: jump to live edge', m.splayerStallDecide(45, 1).action === 'live-edge');
check('90 s: reload', m.splayerStallDecide(90, 2).action === 'reload');
check('a step already done is not repeated', m.splayerStallDecide(30, 1) === null);
check('a late first check goes straight to the strongest step reached', m.splayerStallDecide(100, 0).action === 'reload');

const calls = [];
const player = { retryStreaming: () => calls.push('retry'), seekRange: () => ({ start: 0, end: 100 }), load: (u) => { calls.push('load:' + u); return Promise.resolve(); } };
const video = { currentTime: 50, paused: false, ended: false, play: () => Promise.resolve() };
m.setup(player, 'http://x/index.m3u8');
m.splayerWatchProgress(video); // first reading, currentTime 50 differs from -1 => progress
check('progressing playback triggers nothing', calls.length === 0);
m.rewind(25000); m.splayerWatchProgress(video);
check('frozen 25 s: retryStreaming called', calls.join() === 'retry');
m.rewind(25000); m.splayerWatchProgress(video);
check('frozen 50 s: seek to live edge (currentTime = end - 3)', video.currentTime === 97);
video.currentTime = 97; m.splayerWatchProgress(video);
m.rewind(50000); // still stuck at 97 for a long time
m.rewind(60000); m.splayerWatchProgress(video);
check('frozen > 90 s: stream reloaded from its URL', calls.includes('load:http://x/index.m3u8'));
check('recoveries are counted and written to the session errors', m.recoveries() >= 3 && m.errors().length >= 3 && m.errors()[0].includes('Lecture fig'));
video.paused = true; calls.length = 0; m.rewind(200000); m.splayerWatchProgress(video);
check('a paused video is never "recovered"', calls.length === 0);
check('live config holds the playhead back and keeps a real buffer (Shaka defaults gave 0-1 s buffer on Memocar)', !STREAM_PLAYER_JS.includes('defaultPresentationDelay') && STREAM_PLAYER_JS.includes('rebufferingGoal: 4') && STREAM_PLAYER_JS.includes('useNativeHlsOnSafari: false') && STREAM_PLAYER_JS.includes('player.configure(SPLAYER_LIVE_CONFIG)'));
console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' FAILED');
process.exit(failures === 0 ? 0 : 1);
