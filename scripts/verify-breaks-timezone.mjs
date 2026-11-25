// SCTE « ad break » (date + start_time nu) : horaires en HEURE DE PARIS,
// convertis en UTC à l'import (Cédric, 2026-10-01 ; preuve : croisement avec
// l'as run Spica). Vérifie conversion, heure d'été/hiver, option UTC, date UTC,
// et le remplacement des anciennes lignes décalées lors d'un réimport.
import { parseAdLoadBreaksCsv, zonedWallTimeToUtcMs } from '../src/lib/adload.js';
import { handleImportAdLoadAuto } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }
const iso = (d, t, tz = 'Europe/Paris') => new Date(zonedWallTimeToUtcMs(d, t, tz)).toISOString();

check('été (CEST, +2) : 07:00:00 Paris -> 05:00:00Z', iso('2026-09-08', '07:00:00') === '2026-09-08T05:00:00.000Z');
check('minuit Paris du 1er juin -> 22:00Z la veille', iso('2026-06-01', '00:00:00') === '2026-05-31T22:00:00.000Z');
check('cas réel Spica : 00:16:23 -> 22:16:23Z (fin de programme as run)', iso('2026-06-01', '00:16:23') === '2026-05-31T22:16:23.000Z');
check('hiver (CET, +1) : 07:00:00 le 26/10 -> 06:00:00Z', iso('2026-10-26', '07:00:00') === '2026-10-26T06:00:00.000Z');
check('juste avant le retour à l’heure d’hiver (01:30 le 25/10) -> 23:30Z', iso('2026-10-25', '01:30:00') === '2026-10-24T23:30:00.000Z');
check('passage à l’heure d’été (03:30 le 29/03) -> 01:30Z', iso('2026-03-29', '03:30:00') === '2026-03-29T01:30:00.000Z');
check('fuseau UTC : inchangé', iso('2026-09-08', '07:00:00', 'UTC') === '2026-09-08T07:00:00.000Z');

const H = 'date,adbreak_name,start_time,duration_s\n';
const csv = H + '2026-06-01,Tunnel Pub - 3,00:07:02,137.921\n2026-06-01,Tunnel Pub - 1,00:16:23,137.663\n';
const d0 = parseAdLoadBreaksCsv(csv);
check('par défaut (1.9.101) : lu en UTC, tel quel', d0.timezone === 'UTC' && d0.rows[0].break_start === '2026-06-01T00:07:02.000Z' && d0.rows[0].date === '2026-06-01' && !d0.warnings.some((w) => /converti/.test(w)));
const r = parseAdLoadBreaksCsv(csv, { timezone: 'Europe/Paris' });
check('option Europe/Paris (anciens exports) : converti en UTC', r.timezone === 'Europe/Paris' && r.rows[0].break_start === '2026-05-31T22:07:02.000Z');
check('date de la ligne = date UTC de l’instant (31/05), plus la date murale', r.rows[0].date === '2026-05-31');
check('avertissement de conversion affiché', r.warnings.some((w) => /Europe\/Paris.*UTC/.test(w)));
const u = parseAdLoadBreaksCsv(csv, { timezone: 'UTC' });
check('option UTC : lu tel quel, sans avertissement de conversion', u.rows[0].break_start === '2026-06-01T00:07:02.000Z' && !u.warnings.some((w) => /converti/.test(w)));
const bad = parseAdLoadBreaksCsv(csv, { timezone: 'Mars/Phobos' });
check('fuseau inconnu : repli sur le défaut (UTC) avec avertissement', bad.timezone === 'UTC' && bad.warnings.some((w) => /inconnu/.test(w)));
const prov = parseAdLoadBreaksCsv('date,break_start,break_duration_s\n2026-06-01,2026-06-01T10:00:00Z,60\n');
check('format provisoire (break_start ISO) : jamais converti', prov.rows[0].break_start === '2026-06-01T10:00:00.000Z');

// --- réimport : les anciennes lignes décalées (+2 h) sont remplacées, pas doublonnées
const store = new Map();
const db = {
  prepare(sql) {
    return {
      bind(...a) {
        return {
          async run() {
            if (/DELETE FROM ad_load_breaks/i.test(sql)) {
              const [ch, min, max] = a; let n = 0;
              for (const [k, v] of [...store]) if (v.channel_id === ch && v.break_start >= min && v.break_start <= max) { store.delete(k); n++; }
              return { meta: { changes: n } };
            }
            if (/INSERT INTO ad_load_breaks/i.test(sql)) {
              store.set(a[0] + '|' + a[3], { channel_id: a[0], break_start: a[3] });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
          async all() { return { results: [] }; },
        };
      },
    };
  },
  async batch(stmts) { for (const s of stmts) await s.run(); return []; },
};
// anciennes lignes : heure murale lue comme UTC (décalées de +2 h)
store.set('ch|2026-06-01T00:07:02.000Z', { channel_id: 'ch', break_start: '2026-06-01T00:07:02.000Z' });
store.set('ch|2026-06-01T00:16:23.000Z', { channel_id: 'ch', break_start: '2026-06-01T00:16:23.000Z' });
const auth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const res = await handleImportAdLoadAuto(new Request('http://x', { method: 'POST', body: JSON.stringify({ channel_id: 'ch', csv, timezone: 'Europe/Paris' }) }), { DB: db }, auth);
const j = await res.json().catch(() => ({}));
const keys = [...store.keys()].sort();
check('réimport : 2 lignes en base (les 2 anciennes remplacées, pas 4)', keys.length === 2 && keys.every((k) => k.includes('2026-05-31T22:')));
check('avertissement « remplacées » présent', (j.warnings || []).some((w) => /remplacée/.test(w)));
console.log(failures ? '\n' + failures + ' check(s) FAILED.' : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
