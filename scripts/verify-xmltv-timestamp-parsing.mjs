import { normalize } from '../src/lib/normalizer.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function wrapXml(startAttr, stopAttr) {
  return `<?xml version="1.0"?><tv><channel id="c1"><display-name>Test</display-name></channel>
<programme start="${startAttr}" stop="${stopAttr}" channel="c1"><title>T</title></programme></tv>`;
}

function firstProgram(xml) {
  const { pivot, parseError } = normalize(xml);
  if (parseError) throw new Error('unexpected parseError: ' + parseError);
  return pivot.programs[0];
}

// --- Test 1: standard XMLTV numeric format with timezone — the exact case that used to fail ---
{
  const p = firstProgram(wrapXml('20260821065936 +0200', '20260821071233 +0200'));
  check('start correctly converted to UTC (06:59:36 +0200 -> 04:59:36Z)', p.start === '2026-08-21T04:59:36.000Z');
  check('end correctly converted too (was previously NEVER handled at all, even the old fallback only touched start)', p.end === '2026-08-21T05:12:33.000Z');
}

// --- Test 2: negative timezone offset ---
{
  const p = firstProgram(wrapXml('20260821065936 -0500', '20260821071233 -0500'));
  check('negative offset (-0500) correctly converted to UTC (add 5h)', p.start === '2026-08-21T11:59:36.000Z');
}

// --- Test 3: no timezone at all -> treated as UTC ---
{
  const p = firstProgram(wrapXml('20260821065936', '20260821071233'));
  check('no timezone present -> treated as UTC directly', p.start === '2026-08-21T06:59:36.000Z');
}

// --- Test 4: existing ISO-8601-style timestamps (what every real fixture so far actually uses) still work ---
{
  const p = firstProgram(wrapXml('2026-08-21T06:59:36.080+0200', '2026-08-21T07:12:33.840+0200'));
  check('ISO-8601-ish style (with milliseconds) still parses correctly, unaffected by the new fallback', p.start === '2026-08-21T04:59:36.080Z');
}

// --- Test 5: genuinely invalid timestamp -> null, not a throw or a garbage date ---
{
  const p = firstProgram(wrapXml('not-a-real-timestamp', 'also-not-one'));
  check('genuinely invalid timestamp -> start is null, not a crash or garbage date', p.start === null);
}

// --- Test 6: empty/missing attribute -> null ---
{
  const xml = `<?xml version="1.0"?><tv><channel id="c1"><display-name>Test</display-name></channel>
<programme channel="c1"><title>T</title></programme></tv>`;
  const p = firstProgram(xml);
  check('missing start attribute entirely -> null, not a throw', p.start === null);
}

// --- Test 7: real fixtures completely unaffected (all still parse the same programs with the same non-null start times) ---
{
  const fixtures = ['xmltv-multi-icon.xml', 'xmltv-canal32-sample.xml', 'xmltv-generic-sample.xml', 'xmltv-multi-title.xml'];
  for (const f of fixtures) {
    const raw = readFileSync('fixtures/' + f, 'utf8');
    const { pivot } = normalize(raw);
    const allHaveStart = pivot.programs.every((p) => p.start != null);
    check('real fixture "' + f + '": every program still gets a valid start time', allHaveStart);
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
