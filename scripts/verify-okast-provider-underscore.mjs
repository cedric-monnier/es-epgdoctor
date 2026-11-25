import { normalize } from '../src/lib/normalizer.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- The exact real-world shape Cédric reported: a live OKAST channel
// ("ADRENALINE SPICA LIFE") whose <tv> root uses source_info_name
// (underscore) rather than the XMLTV-DTD-standard source-info-name
// (hyphen) every fixture we'd tested against before this used. Before
// the fix, provider silently came back null for this exact feed —
// which meant isOkastChannel() (client/adload-view.js) never had a
// working provider signal for it, and the Ad Load Profile import
// button simply never appeared. ---
{
  const raw = readFileSync(new URL('../fixtures/xmltv-okast-underscore-source.xml', import.meta.url), 'utf8');
  const { pivot, format, parseError } = normalize(raw);

  check('real OKAST feed (underscore attribute): parses without error', parseError === null);
  check('real OKAST feed: format detected as xmltv_generic', format === 'xmltv_generic');
  check('real OKAST feed: provider is "OKAST Channels", not null — the underscore variant IS read', pivot.source.provider === 'OKAST Channels');
  check('real OKAST feed: channel_id extracted correctly regardless of the provider fix', pivot.source.channel_id === 'ADRENALINE SPICA LIFE');
}

// --- Regression guard: the pre-existing hyphenated DTD-standard
// attribute (every fixture used before this bug was found) must keep
// working exactly as before — the fix is additive, not a replacement. ---
{
  const raw = readFileSync(new URL('../fixtures/xmltv-generic-sample.xml', import.meta.url), 'utf8');
  const { pivot } = normalize(raw);
  check('pre-existing hyphenated source-info-name fixture: still reads "Radio Times" correctly', pivot.source.provider === 'Radio Times');
}

// --- Both attribute spellings present at once (shouldn't happen in
// practice, but the priority order should be deterministic and
// documented, not accidental) — hyphenated/DTD-standard wins. ---
{
  const xml = '<?xml version="1.0"?><tv source-info-name="Hyphen Wins" source_info_name="Underscore Loses"><channel id="c1"><display-name>C</display-name></channel><programme start="20260101100000 +0000" stop="20260101103000 +0000" channel="c1"><title>T</title></programme></tv>';
  const { pivot } = normalize(xml);
  check('both attribute spellings present: hyphenated (DTD-standard) takes priority', pivot.source.provider === 'Hyphen Wins');
}

// --- Neither attribute present: provider is null, not a crash. ---
{
  const xml = '<?xml version="1.0"?><tv><channel id="c1"><display-name>C</display-name></channel><programme start="20260101100000 +0000" stop="20260101103000 +0000" channel="c1"><title>T</title></programme></tv>';
  const { pivot } = normalize(xml);
  check('neither attribute present: provider is null, no crash', pivot.source.provider === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
