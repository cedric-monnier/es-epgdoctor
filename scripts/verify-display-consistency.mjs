// 1.10.47 — /admin/diagnose-display-consistency : lecture seule, signale les chaînes dont
// l'affichage dépend de la fenêtre (cas des contenus en boucle) et laisse les chaînes saines à « cohérent ».
import { DatabaseSync } from 'node:sqlite';
import { handleDiagnoseDisplayConsistency, countOverlaps } from '../src/routes/display-consistency.js';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE programs(id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT, program_id TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT, start_at TEXT, end_at TEXT, duration_seconds INT, image_url TEXT, language TEXT, has_error INT, checked_at TEXT)`);
const ins = db.prepare('INSERT INTO programs(channel_id,program_id,title,start_at,end_at,checked_at) VALUES (?,?,?,?,?,?)');
const H = 3600000, base = Date.parse('2026-11-02T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

// Chaîne saine : une grille unique, un relevé par jour qui couvre sa journée, identités distinctes.
for (let d = 0; d < 6; d++) for (let h = 0; h < 24; h++) ins.run('SAINE', 'p-' + d + '-' + h, 'Prog ' + d + '-' + h, iso(base + d * 24 * H + h * H), iso(base + d * 24 * H + (h + 1) * H), iso(base + d * 24 * H + 4 * H));

// Chaîne en boucle : même program_id toutes les 2 h, chaque jour vu par son propre relevé.
for (let d = 0; d < 6; d++) for (let k = 0; k < 12; k++) ins.run('BOUCLE', 'loop-1', 'Boucle', iso(base + d * 24 * H + k * 2 * H), iso(base + d * 24 * H + (k * 2 + 1) * H), iso(base + d * 24 * H + 4 * H));

const d1 = { prepare(sql) { const st = db.prepare(sql); return { bind(...a) { return { async all() { return { results: st.all(...a) }; } }; } }; } };
const call = async (qs) => (await handleDiagnoseDisplayConsistency(new Request('https://x/y'), { DB: d1 }, new URL('https://x/admin/diagnose-display-consistency?' + qs))).json();

const r = await call('channels=SAINE,BOUCLE&days=6&end=2026-11-08');
const saine = r.channels.find((c) => c.channel_id === 'SAINE');
const boucle = r.channels.find((c) => c.channel_id === 'BOUCLE');
check('lecture seule annoncée', r.read_only === true);
check('chaîne saine : cohérente (jour = semaine = période)', saine.consistent === true && saine.lost_in_week === 0 && saine.lost_in_long === 0);
check('chaîne saine : aucun chevauchement', saine.overlaps_day_views === 0 && saine.overlaps_week_views === 0 && saine.overlaps_long_view === 0);
check('chaîne en boucle : incohérence détectée (programmes perdus en vue large)', boucle.consistent === false && (boucle.lost_in_week + boucle.lost_in_long) > 0);
check('chaîne en boucle : exemples fournis', boucle.lost_samples.length > 0 && boucle.worst_days.length > 0);
check('countOverlaps : deux programmes qui se recouvrent', countOverlaps([{ start: '2026-01-01T00:00:00Z', end: '2026-01-01T02:00:00Z' }, { start: '2026-01-01T01:00:00Z', end: '2026-01-01T03:00:00Z' }]) === 1);
check('countOverlaps : recouvrement de 1 s (ProdifTV) = 0, pas un empilement visible', countOverlaps([{ start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:01Z' }, { start: '2026-01-01T01:00:00Z', end: '2026-01-01T02:00:00Z' }]) === 0);
check('countOverlaps : programmes bout à bout = 0', countOverlaps([{ start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z' }, { start: '2026-01-01T01:00:00Z', end: '2026-01-01T02:00:00Z' }]) === 0);
const before = db.prepare('SELECT COUNT(*) n FROM programs').get().n;
await call('channel_id=BOUCLE&days=3&end=2026-11-06');
check('aucune écriture en base', db.prepare('SELECT COUNT(*) n FROM programs').get().n === before);

if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
