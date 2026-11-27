// 1.10.92 — tableau « Programmes » (Analyse) : vignette dans la ligne + détail au clic, comme DNA / frise.
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
ck('le code client est du JS valide', (() => { try { new Function(PROGRAMS_TABLE_JS); return true; } catch (e) { console.log(e.message); return false; } })());
ck('vignette dans la ligne (repeated-thumb)', PROGRAMS_TABLE_JS.includes('class="repeated-thumb"'));
ck('clic = bascule du détail (toggleRepeatedItem)', PROGRAMS_TABLE_JS.includes('onclick="toggleRepeatedItem(this)"'));
ck('panneau de détail identique à la frise (tl-details)', PROGRAMS_TABLE_JS.includes('tl-details repeated-details hidden') && PROGRAMS_TABLE_JS.includes('tl-details-img') && PROGRAMS_TABLE_JS.includes('tl-details-desc'));
ck('pastilles de problème conservées dans la ligne', PROGRAMS_TABLE_JS.includes("'<span class=\"tag\">'"));
const xml = '<?xml version="1.0"?><tv><channel id="c1"><display-name>C1</display-name></channel><programme start="20261127100000 +0000" stop="20261127110000 +0000" channel="c1"><title>Film</title><desc>' + 'x'.repeat(900) + '</desc><icon src="https://img.example/a.jpg"/></programme></tv>';
const { pivot, format, parseError } = normalize(xml);
const r = runDoctor(pivot, format, parseError);
const row = r.programs && r.programs[0];
ck('la ligne du rapport porte la description (raccourcie à 500) et l\'image', row && row.description && row.description.length === 500 && row.image_url === 'https://img.example/a.jpg');
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
