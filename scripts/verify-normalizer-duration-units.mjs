// Cédric, 2026-09-07, real production feed evidence (Ardivision, XML
// pasted in full): "j'ai des cas où le mteur dit qu'il n'y a aucne
// durée sur des evenemenst programmes, alors que le xml en a bien."
// The real root cause: <length units="minutes"> was the only real
// unit ever recognized (src/lib/normalizer.js) — a real feed
// declaring <length units="seconds"> (confirmed on Ardivision's own
// live feed) was silently never matched at all, duration_seconds
// stayed null for every single one of its programs, and
// doctor.js's own duration_field_present_count (the real denominator
// behind the "Cohérence des durées" KPI) stayed at 0 — exactly what
// produces the "Aucun champ durée déclaré" text Cédric was seeing,
// even though the real XML genuinely carried a duration value the
// whole time.

import { normalize } from '../src/lib/normalizer.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// The xmltv_playout variant — <id> + <subtitle> present on the first
// programme (isPlayoutFlavour's own real condition) — genuinely
// matches Cédric's own real Ardivision feed shape.
function playoutXml(lengthTag) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-09-06" source_info_name="OKAST Channels">
  <channel id="Ardivision"><display-name>Ardivision</display-name></channel>
  <programme start="2026-09-06T22:00:00.000+0000" stop="2026-09-07T00:00:00.000+0000" channel="Ardivision">
    <id>Bains de Minuit - 18/09/1987</id>
    <title lang="fr">Bains de Minuit</title>
    <subtitle lang="fr">A real subtitle</subtitle>
    ${lengthTag}
  </programme>
</tv>`;
}

// The xmltv_generic variant — no <id>/<subtitle> pair on the first
// programme — takes the other real code path (normalizeXmltvGeneric),
// which had the identical real gap and needed the identical real fix.
function genericXml(lengthTag) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-09-06">
  <channel id="chan1"><display-name>Generic Channel</display-name></channel>
  <programme start="2026-09-06T22:00:00.000+0000" stop="2026-09-07T00:00:00.000+0000" channel="chan1">
    <title lang="fr">A Generic Programme</title>
    ${lengthTag}
  </programme>
</tv>`;
}

// --- Test 1: the REAL bug — units="seconds", the exact real Ardivision case ---
{
  const result = normalize(playoutXml('<length units="seconds">4750</length>'));
  check('the real xmltv_playout parser is genuinely used for this real feed shape', result.format === 'xmltv_playout');
  check('units="seconds" is genuinely recognized now — this is the real bug Cédric reported', result.pivot.programs[0].duration_seconds === 4750);
}

{
  const result = normalize(genericXml('<length units="seconds">4750</length>'));
  check('the real xmltv_generic parser had the identical real gap, fixed identically', result.pivot.programs[0].duration_seconds === 4750);
}

// --- Test 2: units="minutes" — the case that already worked, must genuinely still work (no regression) ---
{
  const result = normalize(playoutXml('<length units="minutes">30</length>'));
  check('units="minutes" genuinely still converts correctly (30min = 1800s) — no regression on the case that already worked', result.pivot.programs[0].duration_seconds === 1800);
}

{
  const result = normalize(genericXml('<length units="minutes">30</length>'));
  check('units="minutes" genuinely still works on the generic parser too', result.pivot.programs[0].duration_seconds === 1800);
}

// --- Test 3: no <length> element at all — genuinely null, not 0 (0 would falsely look like a real declared zero-duration bug) ---
{
  const result = normalize(playoutXml(''));
  check('no real <length> element at all -> genuinely null, not 0 or NaN', result.pivot.programs[0].duration_seconds === null);
}

// --- Test 4: a genuinely unsupported/unknown unit (e.g. "hours") -> null, not silently misinterpreted as seconds or minutes ---
{
  const result = normalize(playoutXml('<length units="hours">2</length>'));
  check('a real unrecognized unit ("hours") genuinely produces null, not a silently wrong value', result.pivot.programs[0].duration_seconds === null);
}

// --- Test 5: a genuinely malformed (non-numeric) length value must produce null, never NaN — NaN != null is true in JS, which would have silently been treated as "a real duration WAS declared" by every downstream check ---
{
  const result = normalize(playoutXml('<length units="seconds">not-a-number</length>'));
  const d = result.pivot.programs[0].duration_seconds;
  check('a real malformed (non-numeric) length value genuinely produces null, never NaN', d === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
