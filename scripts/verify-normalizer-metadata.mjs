import { normalize } from '../src/lib/normalizer.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function wrapXml(programmeInner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<tv source-info-name="Test Source">
  <channel id="chanX"><display-name>Chan X</display-name></channel>
  <programme start="20260821100000 +0000" stop="20260821103000 +0000" channel="chanX">
    <title lang="en">Test Programme</title>
    ${programmeInner}
  </programme>
</tv>`;
}

function firstProgram(xml) {
  const { pivot, parseError } = normalize(xml);
  if (parseError) throw new Error('unexpected parseError: ' + parseError);
  return pivot.programs[0];
}

// --- Rating: DTD-compliant shape (system + <value>) ---
{
  const p = firstProgram(wrapXml('<rating system="TVPG"><value>TV-14</value></rating>'));
  check('DTD rating: system extracted', p.rating.system === 'TVPG');
  check('DTD rating: value extracted', p.rating.value === 'TV-14');
}

// --- Rating: "Playout" flavor's bare-number shape (no system, no <value>) ---
{
  const p = firstProgram(wrapXml('<rating>3</rating>'));
  check('bare rating: system is null (none declared)', p.rating.system === null);
  check('bare rating: numeric value correctly captured as text, not dropped', p.rating.value === '3');
}

// --- Rating: absent entirely ---
{
  const p = firstProgram(wrapXml(''));
  check('no <rating> tag at all -> rating is null, not an empty object', p.rating === null);
}

// --- Production date: full YYYYMMDD ---
{
  const p = firstProgram(wrapXml('<date>20110101</date>'));
  check('full date YYYYMMDD -> "2011-01-01"', p.production_date === '2011-01-01');
}

// --- Production date: YYYYMM only ---
{
  const p = firstProgram(wrapXml('<date>201105</date>'));
  check('year-month YYYYMM -> "2011-05"', p.production_date === '2011-05');
}

// --- Production date: YYYY only ---
{
  const p = firstProgram(wrapXml('<date>2011</date>'));
  check('year-only YYYY -> "2011"', p.production_date === '2011');
}

// --- Production date: absent ---
{
  const p = firstProgram(wrapXml(''));
  check('no <date> tag -> production_date is null', p.production_date === null);
}

// --- Episode: season.episode, no part (real-world shape, matches fixtures) ---
{
  const p = firstProgram(wrapXml('<episode-num system="xmltv_ns">0.4.0</episode-num>'));
  check('season 0-indexed 0 -> human season 1', p.episode.season === 1);
  check('episode 0-indexed 4 -> human episode 5', p.episode.episode === 5);
  check('part 0-indexed 0, no total -> part index 1, total null', p.episode.part.index === 1 && p.episode.part.total === null);
}

// --- Episode: season.episode only (no part component at all) ---
{
  const p = firstProgram(wrapXml('<episode-num system="xmltv_ns">2.9</episode-num>'));
  check('season/episode without any part component -> season 3', p.episode.season === 3);
  check('season/episode without any part component -> episode 10', p.episode.episode === 10);
  check('no part component present -> part is null', p.episode.part === null);
}

// --- Episode: "N/M" part range format (never seen in real fixtures — synthetic, per XMLTV spec) ---
{
  const p = firstProgram(wrapXml('<episode-num system="xmltv_ns">1.5.0/2</episode-num>'));
  check('part "0/2" -> part 1 of 2 (index 0-based +1, total as declared)', p.episode.part.index === 1 && p.episode.part.total === 2);
}

// --- Episode: season/episode ALSO using "N/M" range format ---
{
  const p = firstProgram(wrapXml('<episode-num system="xmltv_ns">0/1.4/26</episode-num>'));
  check('season as "0/1" range -> only the index (0) matters for season number -> 1', p.episode.season === 1);
  check('episode as "4/26" range -> only the index (4) matters -> episode 5', p.episode.episode === 5);
}

// --- Episode: blank middle field (XMLTV allows omitting a field, e.g. ".4.") ---
{
  const p = firstProgram(wrapXml('<episode-num system="xmltv_ns">.4.</episode-num>'));
  check('blank season field -> season null (not 1 or 0)', p.episode.season === null);
  check('episode still parsed despite blank season', p.episode.episode === 5);
}

// --- Episode: no xmltv_ns tag at all (only onscreen/assetID present) ---
{
  const p = firstProgram(wrapXml('<episode-num system="onscreen">5</episode-num>'));
  check('no xmltv_ns episode-num -> episode is null', p.episode === null);
}

// --- Episode: no episode-num tag at all ---
{
  const p = firstProgram(wrapXml(''));
  check('no <episode-num> tag whatsoever -> episode is null', p.episode === null);
}

// --- Image dimensions: present ---
{
  const p = firstProgram(wrapXml('<icon src="http://x/img.jpg" width="1920" height="1080"/>'));
  check('image_width extracted as a number', p.image_width === 1920);
  check('image_height extracted as a number', p.image_height === 1080);
}

// --- Image dimensions: icon present but no width/height attributes ---
{
  const p = firstProgram(wrapXml('<icon src="http://x/img.jpg"/>'));
  check('icon without width/height -> both null, not NaN or 0', p.image_width === null && p.image_height === null);
}

// --- Image dimensions: no icon at all ---
{
  const p = firstProgram(wrapXml(''));
  check('no <icon> tag -> dimensions null', p.image_width === null && p.image_height === null);
}

// --- "Playout" flavour (id + subtitle, structural detection — see
// normalizer.js's isPlayoutFlavour) gets the same rating/date
// extraction too ---
{
  const playoutXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv source-info-name="Playout Test">
  <channel id="chanY"><display-name>Chan Y</display-name></channel>
  <programme start="20260821100000 +0000" stop="20260821103000 +0000" channel="chanY">
    <title>Titre Playout</title>
    <id>abc123</id>
    <subtitle>Sous-titre</subtitle>
    <rating>4</rating>
    <date>20200615</date>
  </programme>
</tv>`;
  const { pivot, format } = normalize(playoutXml);
  check('Playout flavour correctly detected', format === 'xmltv_playout');
  const p = pivot.programs[0];
  check('Playout rating extraction works identically to generic flavour', p.rating.value === '4' && p.rating.system === null);
  check('Playout production_date extraction works', p.production_date === '2020-06-15');
  check('Playout episode is always null (no xmltv_ns in this flavour)', p.episode === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
