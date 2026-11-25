// The documentation (help page §14 and README) must cite every Slack message the code can send.
import { readFileSync } from 'node:fs';
import { HELP_HTML } from '../src/frontend/help.js';
let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const slackSrc = readFileSync(new URL('../src/lib/slack.js', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const events = new Set();
for (const m of slackSrc.matchAll(/event: '([a-z_]+\.[a-z_]+)'/g)) events.add(m[1]);
for (const m of slackSrc.matchAll(/'(user\.[a-z_]+)': '/g)) events.add(m[1]);
for (const m of slackSrc.matchAll(/event: ok \? '([a-z0-9_.]+)' : '([a-z0-9_.]+)'/g)) { events.add(m[1]); events.add(m[2]); }
check('found the messages in lib/slack.js', events.size >= 20);
check('help page has the Slack section and its table of contents entry', HELP_HTML.includes('id="slack"') && HELP_HTML.includes('href="#slack"'));
const helpText = HELP_HTML.slice(HELP_HTML.indexOf('id="slack"'));
for (const e of events) {
  check('help cites ' + e, helpText.includes(e));
  check('README cites ' + e, readme.includes(e));
}
for (const v of ['D1_LIMIT_MB', 'DIGEST_UTC_HOUR', 'STREAM_PROBE_ENABLED', 'SLACK_NOTIFY_SECRET', 'OKAST_API_KEY']) check('help and README explain ' + v, helpText.includes(v) && readme.includes(v));
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
