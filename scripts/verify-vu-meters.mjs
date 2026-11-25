// Vumètres verticaux autonomes sous la barre d'icônes (Cédric, 2026-10-20).
import { VU_METERS_JS } from '../src/frontend/client/vu-meters.js';
import { HTML_PAGE } from '../src/frontend/index.js';
import { TAB_STREAM } from '../src/frontend/markup/tab-stream.js';
import { AUTH_JS } from '../src/frontend/client/auth.js';
import { STREAM_PLAYER_JS } from '../src/frontend/client/stream-player.js';

let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }

const root = { innerHTML: '', _c: new Set(['hidden']), classList: null };
root.classList = { add: (c) => root._c.add(c), remove: (c) => root._c.delete(c), contains: (c) => root._c.has(c) };
const doc = { getElementById: (id) => (id === 'vuMeters' ? root : null) };
const mod = { exports: {} };
new Function('module', 'document', VU_METERS_JS + '\nmodule.exports = { vuMetersUpdate, vuMetersClear, vuMetersHtml, vuMetersSetEnabled };')(mod, doc);
const { vuMetersUpdate, vuMetersClear, vuMetersHtml, vuMetersSetEnabled } = mod.exports;

vuMetersUpdate([{ name: 'L', db: -18 }, { name: 'R', db: -18 }]);
check('not an admin (component not enabled): nothing is rendered and it stays hidden', root.classList.contains('hidden') && root.innerHTML === '');
vuMetersSetEnabled(true);
check('admin: enabling shows the empty L/R bars right away', !root.classList.contains('hidden') && (root.innerHTML.match(/class="vu-ch"/g) || []).length === 2);
vuMetersSetEnabled(false);
check('disabling hides and empties it again', root.classList.contains('hidden') && root.innerHTML === '');
vuMetersSetEnabled(true);

vuMetersUpdate([{ name: 'L', db: -18 }, { name: 'R', db: -30 }]);
check('2 channels: component shown with one vertical bar each', !root.classList.contains('hidden') && (root.innerHTML.match(/class="vu-ch"/g) || []).length === 2);
check('bar heights follow the level (-18 dB of -60 floor = 70%)', root.innerHTML.includes('height:70.0%') && root.innerHTML.includes('height:50.0%'));
check('hot level turns the bar red', vuMetersHtml([{ name: 'L', db: -1 }]).includes('vu-hot'));
vuMetersUpdate([{ name: 'L', db: -18 }]);
check('no usable level: still shown, two empty L/R bars', !root.classList.contains('hidden') && (root.innerHTML.match(/class="vu-ch"/g) || []).length === 2 && root.innerHTML.includes('height:0.0%'));
vuMetersUpdate([{ name: 'L', db: -18 }, { name: 'R', db: -18 }]);
vuMetersClear();
check('clear resets to empty bars, still visible', !root.classList.contains('hidden') && root.innerHTML.includes('height:0.0%'));
check('placed in the rail column right after the tabs nav, outside any tab panel', /id="tabsRail"[\s\S]*?<\/nav>\s*<div class="vu-meters hidden" id="vuMeters"/.test(HTML_PAGE) && HTML_PAGE.indexOf('id="vuMeters"') < HTML_PAGE.indexOf('id="appMain"'));
check('the Loudness tab no longer holds the channel bars', !TAB_STREAM.includes('splayerLoudChannels') && !STREAM_PLAYER_JS.includes('splayerLoudChannels'));
check('markup starts hidden, auth.js enables it for admins only', HTML_PAGE.includes('class="vu-meters hidden" id="vuMeters"') && AUTH_JS.includes('vuMetersSetEnabled(IS_ADMIN)'));
check('the player only pushes levels to the component', STREAM_PLAYER_JS.includes('vuMetersUpdate('));
vuMetersUpdate([{ name: 'L', db: -20 }, { name: 'R', db: -21 }, { name: 'C', db: -10 }, { name: 'LFE', db: -30 }]);
check('only L and R are displayed, other channels are dropped', (root.innerHTML.match(/class="vu-ch"/g) || []).length === 2 && !root.innerHTML.includes('>LFE<') && !root.innerHTML.includes('>C<'));
check('the player refreshes the meters on a dedicated fast timer (100 ms), last 100 ms block only', STREAM_PLAYER_JS.includes('SPLAYER_VU_INTERVAL_MS = 100') && STREAM_PLAYER_JS.includes('channelLevels(1)') && STREAM_PLAYER_JS.includes('setInterval(splayerVuTick'));
check('the fast timer is stopped (and the meters cleared) when the session ends', /splayerVuTimer\) \{ clearInterval\(splayerVuTimer\)/.test(STREAM_PLAYER_JS) && STREAM_PLAYER_JS.includes('  splayerVuStop();'));
console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
