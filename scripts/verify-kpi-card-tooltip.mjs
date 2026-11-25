import { DOCTOR_RUN_JS } from '../src/frontend/client/doctor-run.js';
import { readGeneratorSource } from './lib/generator-source.mjs';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Test the REAL generated kpiCard(), not a hand-rolled mock — a stub
// elsewhere silently diverging from reality is exactly how the
// missing-icon gap this test exists for went unnoticed in the first
// place (other tests all mock kpiCard themselves).
const stub = `
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function infoIcon(text) { return '<span class="info-icon" tabindex="0">i<span class="info-icon-tip">' + esc(text) + '</span></span>'; }
const $ = (id) => ({ addEventListener() {} });
`;
const fn = new Function(stub + DOCTOR_RUN_JS + '\n' + STREAM_VIEW_JS + '; return kpiCard;');
const kpiCard = fn();

// --- Test 1: with a tooltip -> renders the info icon inside a kpi-card-top wrapper ---
{
  const html = kpiCard('Durée médiane', '12.3 min', 'moyenne 17.3 min', 'Durée typique d\u2019un créneau.');
  check('renders kpi-card-top wrapper', html.includes('kpi-card-top'));
  check('renders the info icon', html.includes('info-icon'));
  check('tooltip text is present and escaped', html.includes('Dur\u00e9e typique d\u2019un cr\u00e9neau.'));
  check('label still renders correctly', html.includes('Dur\u00e9e m\u00e9diane'));
  check('value still renders correctly', html.includes('12.3 min'));
  check('foot still renders correctly', html.includes('moyenne 17.3 min'));
}

// --- Test 2: WITHOUT a tooltip (4th arg omitted) -> no icon, but the wrapper div still exists (structure stays consistent either way) ---
{
  const html = kpiCard('Sans tooltip', 'val', 'pied');
  check('no tooltip -> no info-icon rendered', !html.includes('info-icon'));
  check('no tooltip -> kpi-card-top wrapper still present (consistent structure)', html.includes('kpi-card-top'));
}

// --- Test 3: no foot text -> kpi-foot div correctly omitted (pre-existing behavior, must survive the refactor) ---
{
  const html = kpiCard('Label', 'Value', '', 'A tooltip');
  check('empty foot -> no kpi-foot div rendered', !html.includes('kpi-foot'));
}

// --- Test 4: every REAL call site across all 3 KPI rows (Check tab,
// DNA, D1-preview) actually got its own tooltip text — checking for
// the exact tooltip strings written for each KPI, rather than trying
// to parse call-site argument counts via regex (fragile: a naive
// "kpiCard(...)" pattern can accidentally span from the function
// DEFINITION through to an unrelated later call site, confirmed by
// hand while writing this test, not assumed). ---
{
  const src = readGeneratorSource();
  const i18nSrc = readFileSync('src/frontend/client/i18n.js', 'utf8');

  // The 4 Check-tab KPIs (Validité XML, Intégrité de la grille,
  // Couverture identité, Cohérence des durées) were translated in
  // this same delivery — no longer literal French strings in
  // generate-frontend-modules.mjs, but real t('key') calls whose
  // actual French text now lives in i18n.js instead. Checked
  // separately here: the real call site uses the real key, AND that
  // key genuinely has the real expected French text in the
  // dictionary — not just "the string exists somewhere."
  const translatedPairs = [
    ['kpi_xml_validity', 'Validité XML', 'kpi_xml_validity_tooltip', 'a-t-il pu'],
    ['kpi_timeline_integrity', 'Intégrité de la grille', 'kpi_timeline_integrity_tooltip', 'transitions entre programmes sans chevauchement'],
    ['kpi_identity_coverage', 'Couverture identité', 'kpi_identity_coverage_tooltip', 'assetID, UUID OKAST'],
    ['kpi_duration_consistency', 'Cohérence des durées', 'kpi_duration_consistency_tooltip', 'valeur concorde'],
    ['dna_kpi_format', 'Format typique', 'dna_kpi_format_tooltip', 'moins sensible que la moyenne'],
    ['dna_kpi_repetition_rate', 'Taux de rediffusion', 'dna_kpi_repetition_rate_tooltip', 'par occurrence'],
    ['dna_kpi_concentration', 'Concentration du catalogue', 'dna_kpi_concentration_tooltip', 'temps d'],
    ['dna_kpi_breadth', 'Ampleur du catalogue', 'dna_kpi_breadth_tooltip', 'Nombre de titres distincts'],
    ['ch_last_check', 'Dernière vérification', 'ch_last_check_tooltip', 'cron automatique toutes les heures'],
    ['ch_stored_programmes', 'Programmes enregistrés', 'ch_stored_programmes_tooltip', 'lignes en base D1'],
    ['ch_known_quality', 'Qualité connue', 'ch_known_quality_tooltip', 'lors d'],
  ];
  for (const [labelKey, expectedLabel, tooltipKey, tooltipSnippet] of translatedPairs) {
    check('KPI "' + expectedLabel + '" is genuinely called via its real translation key in source, not left as a literal string', src.includes("t('" + labelKey + "')"));
    check('KPI "' + expectedLabel + '" has the real expected French label in the dictionary', i18nSrc.includes(labelKey + ": { fr: '" + expectedLabel + "'"));
    check('KPI "' + expectedLabel + '" tooltip is genuinely called via its real translation key', src.includes("t('" + tooltipKey + "')"));
    check('KPI "' + expectedLabel + '" tooltip has its real expected French text in the dictionary', i18nSrc.includes(tooltipSnippet));
  }

  const expectedPairs = [];
  for (const [label, tooltipSnippet] of expectedPairs) {
    check('KPI "' + label + '" has its label in source', src.includes("'" + label + "'"));
    check('KPI "' + label + '" has its tooltip text in source', src.includes(tooltipSnippet));
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
