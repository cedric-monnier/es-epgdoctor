// normalizer.js — when <title> is genuinely empty, fall back to
// <id> if it carries a real, human-readable label. Cédric, 2026-08-25
// (his own real Ina 70 feed, pasted in full): "apres À bout portant :
// Alain Barrière [...] la frise affiche 11 minutes de contenu sans
// titre, sans infos..." Confirmed on the real feed: the culprit
// programme ("INA 70 - BA - Madelen 30fps (2026)", a house
// ident/promo) carries a genuinely empty <title>, empty <subtitle>,
// empty <desc>, no usable <episode-num> — but <id> IS a real label,
// never a technical/opaque value, in every occurrence of this exact
// pattern in the real feed.
//
// Ina 70's own real feed uses <subtitle> (no hyphen), which
// isPlayoutFlavour() (normalizer.js) reads as the signal for the
// "Playout" flavor — not xmltv_generic, despite the channel's own
// name and general shape looking otherwise generic. Both parsers get
// the same fallback for defensiveness, but this file tests against
// the REAL flavor Ina 70's feed actually parses as, using an extract
// copied verbatim from Cédric's own pasted feed (not a synthetic
// approximation) — a wrong-parser assumption here would silently
// test nothing real, exactly the kind of mistake this fix itself was
// nearly shipped with.

import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Verbatim extract from Cédric's pasted feed (2026-08-25): the real
// "À bout portant" -> "Bande annonce" -> "BA - Madelen 30fps" ->
// "Transition" sequence around 13:00-14:00 UTC.
const REAL_INA_EXTRACT = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE tv SYSTEM "xmltv.dtd">
<tv date="2026-08-25" source_info_name="OKAST Channels">
    <channel id="Ina 70">
  <display-name>Ina 70</display-name>
</channel>
    <programme start="2026-08-25T13:00:02.400+0000" stop="2026-08-25T13:47:47.763+0000" channel="Ina 70">
  <id>À bout portant : Alain Barrière</id>
  <title lang="fr">À bout portant : Alain Barrière</title>
  <subtitle lang="fr">Émission du 20/08/1969</subtitle>
  <category lang="en">News Magazine</category>
  <length units="seconds">2670</length>
</programme><programme start="2026-08-25T13:47:47.764+0000" stop="2026-08-25T13:48:50.931+0000" channel="Ina 70">
  <id>INA 70 - Bande annonce générale 1</id>
  <title lang="fr">INA 70 - Bande annonce générale 1</title>
  <subtitle lang="en"/>
  <desc lang="fr"></desc>
  <length units="seconds">63</length>
</programme><programme start="2026-08-25T13:48:50.932+0000" stop="2026-08-25T13:59:59.999+0000" channel="Ina 70">
  <id>INA 70 - BA - Madelen 30fps (2026)</id>
  <title lang="fr"></title>
  <subtitle lang="en"/>
  <desc lang="fr"></desc>
  <episode-num/>
  <length units="seconds">671</length>
</programme><programme start="2026-08-25T14:00:00.000+0000" stop="2026-08-25T14:00:02.400+0000" channel="Ina 70">
  <id>INA 70 - Transition</id>
  <title lang="fr">INA 70 - Transition</title>
  <length units="seconds">2</length>
</programme>
</tv>`;

{
  const { pivot, format, parseError } = normalize(REAL_INA_EXTRACT);
  check('Ina 70\u2019s real feed is genuinely detected as xmltv_playout (its own <subtitle> without a hyphen is the real signal, not xmltv_generic)', format === 'xmltv_playout');
  check('no parse error on a real, well-formed extract', parseError === null);
  check('all 4 real programmes present', pivot.programs.length === 4);

  const ghost = pivot.programs.find((p) => p.start === '2026-08-25T13:48:50.932Z');
  check('the real culprit programme is found at its real timestamp', !!ghost);
  check('its title now falls back to <id>\u2019s real, human-readable label \u2014 not left blank', ghost.title === 'INA 70 - BA - Madelen 30fps (2026)');
  check('id_scheme for this fallback is genuinely \u2019unknown\u2019 (a real label, never mistaken for a structured technical id)', ghost.id_scheme === 'unknown');

  const before = pivot.programs.find((p) => p.title === 'À bout portant : Alain Barrière');
  const after = pivot.programs.find((p) => p.title === 'INA 70 - Transition');
  check('a real, non-empty title (À bout portant) is never touched by the fallback', before && before.title === 'À bout portant : Alain Barrière');
  check('another real, non-empty title (Transition) is never touched by the fallback either', after && after.title === 'INA 70 - Transition');

  // The actual, end-to-end confirmation of what Cédric reported: this
  // program no longer trips MISSING_TITLE once it has a real fallback
  // title, exactly what "sans titre, sans infos" in the timeline was
  // reporting.
  const report = runDoctor(pivot, format, parseError);
  check('runDoctor produces a real report against this fixed pivot without throwing', !!report);
  if (report.issues) {
    check('MISSING_TITLE is no longer raised for this programme now that it has a real fallback title', !report.issues.some((i) => i.code === 'MISSING_TITLE' && i.details && i.details.program_index === ghost.raw_index));
  }
}

{
  // Defensive symmetry check: a programme with BOTH <title> and <id>
  // genuinely empty must still end up with title: '' — this fix only
  // ever fills a gap, never invents content from nothing.
  const bothEmptyXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE tv SYSTEM "xmltv.dtd">
<tv date="2026-08-25" source_info_name="OKAST Channels">
    <channel id="Ina 70"><display-name>Ina 70</display-name></channel>
    <programme start="2026-08-25T00:00:00.000+0000" stop="2026-08-25T00:00:10.000+0000" channel="Ina 70">
  <id></id>
  <title lang="fr"></title>
  <subtitle lang="en"/>
  <length units="seconds">10</length>
</programme>
</tv>`;
  const { pivot } = normalize(bothEmptyXml);
  check('when <id> is ALSO genuinely empty, title correctly stays \u2019\u2019 \u2014 never fabricated from nothing', pivot.programs[0].title === '');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
