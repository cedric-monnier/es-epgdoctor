// Import « as run » (playout) -> EPG du passé. Vérifie lib/asrun.js et
// importAsRunCore/handleImportAsRun (routes/adload.js) : doublons, habillages,
// plancher de date, titres, trous, non-chevauchement avec l'EPG réelle,
// idempotence au réimport, et détection depuis l'import unifié.
import { isAsRunCsv, parseAsRunCsv } from '../src/lib/asrun.js';
import { detectAdLoadCsvFormat } from '../src/lib/adload.js';
import { handleImportAsRun, handleImportAdLoadAuto } from '../src/routes/adload.js';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }

const H = 'day,title,custom_id,start_time,end_time,duration (sec),cuepoints,number_of_ad_breaks\n';
const rows = [
  '2026-05-31, JINGLE_2_Camion,JINGLE_2_Camion,2026-05-31 22:00:00.000Z,2026-05-31 22:00:08.000Z,8,no,0', // avant plancher + habillage
  '2026-06-01,Programme de nuit_PLA_SBR_0012,PLA_SBR_0012,2026-05-31 22:00:08.001Z,2026-05-31 22:16:23.322Z,837,no,0', // 31/05 UTC < plancher
  '2026-06-01,Programme de nuit_PLA_SBR_0013,PLA_SBR_0013,2026-06-01 00:00:00.000Z,2026-06-01 00:16:15.000Z,837,no,0',
  '2026-06-01,COUNTDOWN_Circuit_1m,COUNTDOWN_Circuit_1m,2026-06-01 00:16:15.001Z,2026-06-01 00:17:15.000Z,60,no,0', // habillage
  '2026-06-01, 06_EE_0021,06_EE_0021,2026-06-01 04:08:25.996Z,2026-06-01 05:07:29.999Z,3130,yes,0',
  '2026-06-01, 06_EE_0021,06_EE_0021,2026-06-01 04:08:25.996Z,2026-06-01 05:07:29.999Z,3130,yes,0', // doublon exact
  '2026-06-01,Justice rendue_L\'affaire Bletry_08_QJSF_0002,08_QJSF_0002,2026-06-01 20:30:00.000Z,2026-06-01 21:08:00.000Z,1891,yes,0', // trou 15 h avant
  '2026-06-02,Justice rendue_L\'affaire Bletry_08_QJSF_0002,08_QJSF_0002,2026-06-02 20:30:00.000Z,2026-06-02 21:08:00.000Z,1891,yes,0', // même custom_id, autre jour = autre diffusion
];
const csv = H + rows.join('\n') + '\n';

check('format as run reconnu par l’en-tête', isAsRunCsv(csv));
check('les autres formats ne sont pas pris pour un as run', !isAsRunCsv('date,adbreaks_number\n2026-08-01,10\n') && !isAsRunCsv('adbreak_name,start_time,duration_s\nx,00:00:00,60\n'));

const r = parseAsRunCsv(csv);
check('4 diffusions gardées (doublon, habillages et avant 1er juin écartés)', r.programs.length === 4);
check('doublon exact compté', r.stats.duplicates_in_file === 1);
check('2 habillages écartés (jingle 8 s hors plancher compte comme plancher, countdown 60 s)', r.stats.fillers_skipped === 1 && r.stats.before_since === 2);
check('même custom_id un autre jour = diffusion distincte', r.programs.filter((p) => p.uid === '08_QJSF_0002').length === 2);
check('titre nettoyé : code retiré, espaces retirés', r.programs[0].title === 'Programme de nuit' && r.programs[1].title === '06_EE_0021');
check('titre composé séparé par un tiret', r.programs.some((p) => p.title === 'Justice rendue – L\'affaire Bletry'));
check('id_scheme none (le custom_id se répète : jamais un match_key)', r.programs.every((p) => p.id_scheme === 'none'));
check('durée = fin - début (contenu + pub), pub déduite = écart', r.programs[1].duration_seconds === 3544 && r.programs[1].ad_seconds === 414);
check('horaires en ISO UTC', r.programs[0].start === '2026-06-01T00:00:00.000Z');
check('trous > 10 min détectés', r.stats.holes >= 2);
check('plancher surchargeable (since = null garde 31/05)', parseAsRunCsv(csv, { since: null }).programs.length === 5);

// --- route, avec un faux D1 -------------------------------------------------
function makeD1({ realEpgStart = null } = {}) {
  const inserted = [];
  return {
    inserted,
    prepare(sql) {
      return {
        bind(...a) {
          return {
            _a: a, _sql: sql,
            async all() {
              if (/MIN\(start_at\)/i.test(sql)) return { results: [{ earliest: realEpgStart }] };
              if (/SELECT start_at FROM programs WHERE channel_id = \? AND format/i.test(sql)) {
                const [, , min, max] = a;
                return { results: inserted.filter((x) => x.start_at >= min && x.start_at <= max).map((x) => ({ start_at: x.start_at })) };
              }
              if (/SELECT channel_name, provider/i.test(sql)) return { results: [{ channel_name: 'SPICA', provider: 'okast' }] };
              return { results: [] };
            },
          };
        },
      };
    },
    async batch(stmts) {
      for (const s of stmts) {
        // INSERT INTO programs (channel_id, channel_uuid, channel_name, provider, format, source_url, uid, id_scheme, title, ...
        const a = s._a;
        inserted.push({ channel_id: a[0], channel_name: a[2], provider: a[3], format: a[4], uid: a[6], id_scheme: a[7], title: a[8], start_at: a[12], end_at: a[13], duration_seconds: a[14], program_id: null });
      }
      return [];
    },
  };
}
const auth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const post = (env, body) => handleImportAsRun(new Request('http://x/channel-asrun-import', { method: 'POST', body: JSON.stringify(body) }), env, auth);

{
  const db = makeD1({ realEpgStart: '2026-06-02T00:00:00.000Z' }); // vraie EPG à partir du 2 juin
  const res = await post({ DB: db }, { channel_id: 'ch1', csv });
  const j = await res.json();
  check('import OK (200)', res.status === 200);
  check('seules les diffusions AVANT la vraie EPG sont insérées (3 sur 4)', j.imported === 3 && db.inserted.length === 3);
  check('1 diffusion écartée car couverte par l’EPG réelle, signalée', j.asrun.overlap_with_epg === 1 && j.warnings.some((w) => /EPG réelle|XML/.test(w)));
  check('format asrun, program_id NULL, chaîne et fournisseur repris', db.inserted.every((x) => x.format === 'asrun' && x.program_id === null && x.channel_name === 'SPICA'));
  const again = await post({ DB: db }, { channel_id: 'ch1', csv });
  const j2 = await again.json();
  check('réimport idempotent : rien de nouveau, aucun doublon', again.status === 400 && db.inserted.length === 3 && /Rien de nouveau/.test(j2.error));
}
{
  const db = makeD1({ realEpgStart: null });
  const res = await post({ DB: db }, { channel_id: 'ch1', csv });
  const j = await res.json();
  check('sans EPG réelle : tout est importé (4)', j.imported === 4 && db.inserted.length === 4);
  check('résumé : trous signalés, plancher indiqué', j.asrun.holes >= 2 && j.asrun.since === '2026-06-01');
}
{
  const res = await post({ DB: makeD1() }, { channel_id: 'ch1', csv: 'date,adbreaks_number\n2026-08-01,10\n' });
  check('un autre format est refusé sur la route dédiée', res.status === 400);
}
{
  const db = makeD1({ realEpgStart: null });
  const res = await handleImportAdLoadAuto(new Request('http://x', { method: 'POST', body: JSON.stringify({ channel_id: 'ch1', csv }) }), { DB: db }, auth);
  const j = await res.json();
  check('l’import unifié (bouton Ads) route l’as run vers le bon traitement', res.status === 200 && j.detected_format === 'asrun' && db.inserted.length === 4);
}
console.log(failures ? '\n' + failures + ' check(s) FAILED.' : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
