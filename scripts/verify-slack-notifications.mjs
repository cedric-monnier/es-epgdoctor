// Slack notifications via the es-slack service binding (1.10.19).
import { notifySlack, notifyRefreshFailures, slackRunwayLow, slackRunwayRecovered, slackCronFailed, FETCH_FAILED_THRESHOLD } from '../src/lib/slack.js';
import { checkEpgRunwayAndAlert } from '../src/lib/epg-runway-alert.js';

let failures = 0;
const check = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + '— ' + l); if (!c) failures++; };
const store = new Map();
const kv = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
const sent = [];
const slack = (status = 200) => ({ fetch: async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status }); } });
const base = { MCP_RESOURCE_URL: 'https://es-epgdoctor.example.workers.dev/mcp' };

check('no binding: does nothing and never throws', (await notifySlack({}, { event: 'x.y', title: 't' })) === false);
check('a throwing binding never propagates', (await notifySlack({ SLACK: { fetch: async () => { throw new Error('boom'); } } }, { event: 'x.y', title: 't' })) === false);
check('a refusing binding returns false', (await notifySlack({ SLACK: slack(500) }, { event: 'x.y', title: 't' })) === false);
sent.length = 0;
await notifySlack({ SLACK: slack(), SLACK_NOTIFY_SECRET: 's3' }, { event: 'x.y', title: 't' });
check('source is epgdoctor and the optional bearer is sent', sent[0].body.source === 'epgdoctor' && sent[0].init.headers.Authorization === 'Bearer s3' && sent[0].url === 'https://slack.internal/internal/notify');

// --- fetch.failed (1.10.90): dès le premier échec, une fois par incident, puis une récupération ---
sent.length = 0;
const env = { ...base, EPGDOCTOR_USERS: kv, SLACK: slack() };
const fail = (names) => ({ failures: names.map((n) => ({ name: n, url: 'https://secret.example/feed?token=abc', kind: 'threw', reason: 'x' })) });
check('threshold is 1 (alert on the first failure)', FETCH_FAILED_THRESHOLD === 1);
await notifyRefreshFailures(env, fail(['Memocar']));
check('first failure: one error message', sent.length === 1 && sent[0].body.event === 'fetch.failed' && sent[0].body.level === 'error');
check('cause shown in the message', /Memocar — x/.test(sent[0].body.lines[0]));
check('no URL / token in the message', !JSON.stringify(sent[0].body).includes('secret.example') && !JSON.stringify(sent[0].body).includes('token'));
await notifyRefreshFailures(env, fail(['Memocar']));
check('still failing: silence (one message per incident)', sent.length === 1);
await notifyRefreshFailures(env, { failures: [] });
check('back to normal: one success message in the same thread', sent.length === 2 && sent[1].body.event === 'fetch.recovered' && sent[1].body.threadKey === sent[0].body.threadKey);
await notifyRefreshFailures(env, { failures: [] });
check('nothing more afterwards', sent.length === 2);

// --- panne systémique : un seul message groupé, avec mention fournisseur, URL masquées ---
sent.length = 0;
const kv2 = { store: new Map(), async get(k) { return this.store.get(k) ?? null; }, async put(k, v) { this.store.set(k, v); } };
const env2 = { ...base, EPGDOCTOR_USERS: kv2, SLACK: slack() };
const many = { failures: ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => ({ name: n, url: 'https://x.example/f?token=zz', kind: 'threw', reason: 'La source a répondu 500 https://x.example/f?token=zz fin' })) };
await notifyRefreshFailures(env2, many);
check('6 failures at once: ONE grouped message', sent.length === 1 && /6 sources EPG en échec/.test(sent[0].body.title));
check('systemic wording', /panne probable côté fournisseur/.test(sent[0].body.title));
check('URL and token masked in the reasons', !JSON.stringify(sent[0].body).includes('token') && /\[url\]/.test(sent[0].body.lines[0]));
await notifyRefreshFailures(env2, many);
check('same failures next day: silence', sent.length === 1);

// --- runway: Slack goes out on a state change even when the e-mail path is broken ---
sent.length = 0;
check('runway low message wording and thread', await (async () => { await slackRunwayLow({ ...base, SLACK: slack() }, [{ name: 'Memocar', channelId: 'c1', latestEpgDate: '2026-10-23T08:00:00Z' }]); const b = sent[sent.length - 1].body; return b.event === 'channel.runway_low' && b.level === 'warning' && b.threadKey === 'epg-runway' && /Memocar/.test(b.lines[0]); })());
await slackRunwayRecovered({ ...base, SLACK: slack() }, [{ name: 'Memocar', channelId: 'c1', latestEpgDate: '2026-10-25T08:00:00Z' }]);
check('runway recovered is a success in the same thread', sent[sent.length - 1].body.level === 'success' && sent[sent.length - 1].body.threadKey === 'epg-runway');
await slackCronFailed({ ...base, SLACK: slack() }, 'channel-refresh', 'x'.repeat(900));
check('cron.failed truncates the error', sent[sent.length - 1].body.event === 'cron.failed' && sent[sent.length - 1].body.fields[1].value.length === 300);
check('lines are capped at 10 + a remainder line', (await (async () => { await slackRunwayLow({ ...base, SLACK: slack() }, Array.from({ length: 14 }, (_, i) => ({ name: 'C' + i, channelId: 'c' + i, latestEpgDate: null }))); return sent[sent.length - 1].body.lines.length === 11; })()));
check('checkEpgRunwayAndAlert still works without D1 (guard)', (await checkEpgRunwayAndAlert({ SLACK: slack() })).checked === 0);

// --- the real runway check: Slack on each state change, even if the e-mail send fails ---
{
  const st = new Map([['sources:index', JSON.stringify(['a'])], ['source:a', JSON.stringify({ id: 'a', name: 'Channel A', channelId: 'chanA', url: 'http://fake.test/a.xml' })]]);
  const kvr = { get: async (k) => (st.has(k) ? st.get(k) : null), put: async (k, v) => { st.set(k, v); }, delete: async (k) => { st.delete(k); } };
  const mkDb = (latest) => ({ prepare() { return { bind(...ids) { return { async all() { return { results: ids.filter((id) => latest[id]).map((id) => ({ channel_id: id, latest: latest[id] })) }; } }; } }; } });
  const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
  const brokenEmail = async () => { throw new Error('smtp not configured'); };
  sent.length = 0;
  const e1 = { ...base, DB: mkDb({ chanA: hours(5) }), EPGDOCTOR_USERS: kvr, SLACK: slack() };
  let threw = false;
  try { await checkEpgRunwayAndAlert(e1, brokenEmail); } catch { threw = true; }
  check('runway low: Slack message sent although the e-mail path throws', sent.length === 1 && sent[0].body.event === 'channel.runway_low' && threw);
  await checkEpgRunwayAndAlert({ ...e1, DB: mkDb({ chanA: hours(5) }) }, async () => ({ ok: true }));
  check('still low on the next run: no second Slack message', sent.length === 1);
  await checkEpgRunwayAndAlert({ ...e1, DB: mkDb({ chanA: hours(80) }) }, async () => ({ ok: true }));
  check('recovered: one success message', sent.length === 2 && sent[1].body.event === 'channel.runway_recovered');
}

if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
