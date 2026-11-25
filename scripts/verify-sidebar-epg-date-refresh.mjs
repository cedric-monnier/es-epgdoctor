// 1.10.80 — la date max d'EPG de la liste des chaînes suit les dates fraîches (Cédric, 2026-11-24).
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
ck('noteLatestEpgDate défini', /function noteLatestEpgDate\(channelId, iso\)/.test(CHANNELS_JS));
ck('cache périmé après 2 min', /cacheStale = Date\.now\(\) - latestEpgDatesCacheAt > 120000/.test(CHANNELS_JS));
ck('patchLatestEpgDateLine met le cache à jour', /function patchLatestEpgDateLine\(latestEpgDate, channelId\)[\s\S]{0,260}if \(channelId\) noteLatestEpgDate/.test(CHANNELS_JS));
ck('le refresh met le cache à jour', /noteLatestEpgDate\(channelId, data\.latest_epg_date\)/.test(CHANNELS_JS));
ck('le check live met le cache à jour', /noteLatestEpgDate\(analyseChannelId, report\.latest_epg_date\)/.test(DOCTOR_RUN_JS));
// Comportement : on exécute les fonctions avec un DOM minimal
const src = CHANNELS_JS.match(/let latestEpgDatesCache = \{\};[\s\S]*?function noteLatestEpgDate[\s\S]*?\n\}\n/)[0];
const cell = { dataset: { epgMaxFor: 'tv78' }, classList: { toggle() {} }, textContent: '11/24' };
const list = { querySelectorAll: () => [cell] };
const run = new Function('document', 'applyLatestEpgDates', 'fmt', src + '; noteLatestEpgDate("tv78","2026-11-25T23:00:00Z"); return latestEpgDatesCache;');
const cache = run({ getElementById: () => list }, (l) => l.querySelectorAll().forEach((el) => { el.textContent = cache2(); }), null);
function cache2() { return 'rafraîchi'; }
ck('le cache reçoit la nouvelle date', cache.tv78 === '2026-11-25T23:00:00Z');
ck('la cellule du bandeau est repeinte', cell.textContent === 'rafraîchi');
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
