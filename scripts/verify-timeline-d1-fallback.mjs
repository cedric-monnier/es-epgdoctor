// Confirms handleDoctor() still works, with a sensible fallback, when
// D1 isn't provisioned at all (env.DB missing) — should use the raw
// pivot reshaped into the same lean format, not error out.

import { handleDoctor } from '../src/routes/doctor.js';

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test Feed">
  <channel id="chanNoD1"><display-name lang="en">No D1 Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="chanNoD1">
    <title lang="en">Fallback Title</title>
    <category lang="en">Sciences</category>
  </programme>
</tv>`;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const fakeRequest = { json: async () => ({ content: XML }) };
const fakeEnvNoD1 = {}; // no DB binding at all

const unrestrictedAuth = { authorized: true, isMaster: true, channelIds: null, canAddChannels: true };
const res = await handleDoctor(fakeRequest, fakeEnvNoD1, unrestrictedAuth);
check('response still succeeds without D1', res.status === 200);

const body = await res.json();
check('timeline_programs falls back to the raw pivot (reshaped)', body.timeline_programs.length === 1 && body.timeline_programs[0].title === 'Fallback Title');
check('fallback shape matches the D1 query shape (same keys)', 'start' in body.timeline_programs[0] && 'end' in body.timeline_programs[0] && 'category' in body.timeline_programs[0]);
check('report.programs unaffected either way', body.programs.length === 1);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
