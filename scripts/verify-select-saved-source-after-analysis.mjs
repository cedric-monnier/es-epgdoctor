// 1.10.79 — après analyse par URL, la chaîne mémorisée est sélectionnée : champs complémentaires visibles (Cédric, 2026-11-24).
import { SOURCES_JS } from '../src/frontend/client/sources.js';
import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
ck('runAnalysis sélectionne la source mémorisée après chargement', /loadSources\(\)\.then\(\(\) => \{[^}]*sourcesAll\.find\(\(s\) => s\.url === url\.trim\(\)\)[^}]*selectSourceInCheckForm\(saved\)/.test(DOCTOR_RUN_JS) || /loadSources\(\)\.then[\s\S]{0,260}selectSourceInCheckForm\(saved\)/.test(DOCTOR_RUN_JS));
const all = SOURCES_JS + CHANNELS_JS + DOCTOR_RUN_JS;
ck('selectSourceInCheckForm affiche les champs via updateSourceFieldsVisibility', /function selectSourceInCheckForm[\s\S]{0,300}updateSourceFieldsVisibility\(\)/.test(all));
ck('les champs complémentaires dépendent d’une source sélectionnée (url non vide)', /sourceLogoField'\)\.classList\.toggle\('hidden', !url \|\| !IS_ADMIN\)/.test(SOURCES_JS));
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
