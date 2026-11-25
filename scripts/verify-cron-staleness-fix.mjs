// Reproduces Cédric's exact bug report — "le cron de refresh semble
// pas marcher: je vois des chaines pas rafraichies depuis 16h". Root
// cause, found by reading runCheckAndPersist (routes/doctor.js):
// normalize() returns pivot:null on ANY parse failure (a temporarily
// broken feed, a provider outage serving an HTML error page instead
// of XML/JSON), and the sources-upsert call — the ONLY place
// lastCheckedAt gets written — was gated on `pivot` being truthy.
// A feed that starts failing to parse would never have lastCheckedAt
// touched again, while ALSO never throwing (so refreshAllChannels'
// own try/catch counted it as succeeded, not failed) — a silent
// failure mode invisible in the cron's own bookkeeping.

import { runCheckAndPersist } from '../src/routes/doctor.js';
import { refreshAllChannels } from '../src/routes/programs.js';
import { listSources } from '../src/models/sources.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Mirrors the real KV shape upsertSource() (models/sources.js) expects
// to find an EXISTING source: not just source:<id>/sources:index, but
// also sourceurl:<sha256 of the URL> -> id, the dedup index it looks
// up FIRST to decide "update this existing record" vs. "this is a
// brand-new URL, create a fresh one". Omitting this key was a real bug
// in an earlier draft of this exact test file — without it,
// upsertSource silently created a SEPARATE new record under a fresh
// random id (since it found no existing match), leaving the original
// untouched, which made lastCheckedAt look like it was never updated
// even though the real application code was already correct at that
// point. A fake KV that's missing a key real usage always has isn't a
// faithful fake — it's a different, easier scenario the code never
// actually faces in production.
async function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) {
    store.set(`source:${s.id}`, JSON.stringify(s));
    store.set(`sourceurl:${await sha256Hex(s.url.trim())}`, s.id);
  }
  return {
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
    _dump: () => store,
  };
}

function makeFakeD1() {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async run() {
              return { meta: { changes: 1 } };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
    async batch(statements) {
      for (const s of statements) await s.run();
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

const XML_OK = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-21" source-info-name="Test Provider">
  <channel id="chanOK"><display-name lang="en">OK Channel</display-name></channel>
  <programme start="2026-08-21T10:00:00.000+0000" stop="2026-08-21T10:30:00.000+0000" channel="chanOK">
    <title lang="en">Test Programme</title>
  </programme>
</tv>`;

const HTML_ERROR_PAGE = `<!DOCTYPE html><html><head><title>503 Service Unavailable</title></head><body>Provider is down for maintenance.</body></html>`;

// --- The actual bug: a KNOWN channel whose feed starts returning an
// HTML error page (provider outage) instead of XML must still get
// lastCheckedAt updated to now, and hasErrors flipped to true — not
// silently skipped. ---
{
  const existingSource = {
    id: 'src1',
    url: 'http://fake.test/broken-feed.xml',
    name: 'Known Good Channel',
    provider: 'OKAST',
    format: 'okast_json',
    channelId: 'chan-known',
    logoUrl: 'https://x/logo.png',
    playerUrl: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    lastCheckedAt: '2026-08-20T08:00:00.000Z', // 16h+ stale, matching the report
    hasErrors: false,
  };
  const kv = await makeFakeKv([existingSource]);
  const env = { EPGDOCTOR_USERS: kv, DB: makeFakeD1() };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => HTML_ERROR_PAGE });
  let checkResult;
  try {
    checkResult = await runCheckAndPersist(env, { url: existingSource.url });
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('the check itself does NOT throw on a parse failure (this is expected, normal behavior — the bug was elsewhere)', checkResult !== undefined);
  check('report.valid is false for the HTML error page', checkResult.report.valid === false);

  const updatedRaw = await kv.get('source:src1');
  const updated = JSON.parse(updatedRaw);
  check('lastCheckedAt WAS updated despite the parse failure (the actual fix)', updated.lastCheckedAt !== existingSource.lastCheckedAt);
  check('lastCheckedAt is genuinely recent (within the last few seconds), not just "different"', Date.now() - Date.parse(updated.lastCheckedAt) < 10000);
  check('hasErrors flipped to true, reflecting the real parse failure', updated.hasErrors === true);
  check('the previously-known name is PRESERVED, not overwritten with a blank/URL fallback', updated.name === 'Known Good Channel');
  check('the previously-known channelId is PRESERVED (nothing to extract from a null pivot)', updated.channelId === 'chan-known');
  check('the previously-known provider is PRESERVED', updated.provider === 'OKAST');
  check('the previously-known format is PRESERVED, not clobbered with a failure placeholder like "unknown"', updated.format === 'okast_json');
  check('the previously-known logoUrl is untouched (never derived from the feed anyway)', updated.logoUrl === 'https://x/logo.png');
}

// --- A channel that RECOVERS (feed valid again after a prior failure) still updates normally — the fix doesn't break the happy path ---
{
  const existingSource = {
    id: 'src2',
    url: 'http://fake.test/recovered-feed.xml',
    name: 'Recovering Channel',
    provider: null,
    format: 'unknown',
    channelId: null,
    logoUrl: null,
    playerUrl: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    lastCheckedAt: '2026-08-20T08:00:00.000Z',
    hasErrors: true,
  };
  const kv = await makeFakeKv([existingSource]);
  const env = { EPGDOCTOR_USERS: kv, DB: makeFakeD1() };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => XML_OK });
  try {
    await runCheckAndPersist(env, { url: existingSource.url });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const updated = JSON.parse(await kv.get('source:src2'));
  check('a recovered feed correctly picks up the real channelId/provider/format now that parsing succeeds', updated.channelId === 'chanOK' && updated.provider === 'Test Provider' && updated.format !== 'unknown');
  check('hasErrors flips back to false on recovery', updated.hasErrors === false);
}

// --- refreshAllChannels: the cron's own bookkeeping must categorize
// invalid (parsed but failed) separately from failed (threw) and
// succeeded (parsed fine) — this is what makes the failure mode
// VISIBLE via `wrangler tail` going forward, not just fixed silently. ---
{
  const sources = [
    { id: 'good', url: 'http://fake.test/good.xml', name: 'Good Channel', provider: null, channelId: 'c-good', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'broken', url: 'http://fake.test/broken.xml', name: 'Broken Feed Channel', provider: null, channelId: 'c-broken', logoUrl: null, createdAt: '', lastCheckedAt: '' },
    { id: 'unreachable', url: 'http://fake.test/unreachable.xml', name: 'Unreachable Channel', provider: null, channelId: 'c-unreachable', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  ];
  const kv = await makeFakeKv(sources);
  const env = { EPGDOCTOR_USERS: kv, DB: makeFakeD1() };

  const fakeFetch = async (urlStr) => {
    if (urlStr.includes('broken')) return { ok: true, body: null, text: async () => HTML_ERROR_PAGE };
    if (urlStr.includes('unreachable')) throw new Error('fetch failed: connection refused');
    return { ok: true, body: null, text: async () => XML_OK };
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch;
  // Cédric, 2026-09-03: "notre cron de rafraîchissement n'est tjrs
  // pas optimal. j'ai pris l'abonnement payant, donc les D1 et KV ne
  // sont plus si limités." MAX_CHANNELS_PER_CRON_RUN raised from 1 to
  // 500 (routes/programs.js) — see that constant's own comment for
  // the full real history. All 3 real channels here comfortably fit
  // under the new cap, so one real cron pass now genuinely attempts
  // all 3 at once, matching real production behavior on the paid
  // plan — not the 3-separate-hourly-invocations behavior this test
  // used to confirm.
  let result;
  try {
    result = await refreshAllChannels(env);
  } finally {
    globalThis.fetch = originalFetch;
  }

  check('all 3 real channels are genuinely attempted in a single real pass', result.attempted === 3);
  check('exactly 1 succeeded cleanly', result.succeeded === 1);
  check('exactly 1 categorized as invalid (parsed, but the feed itself failed) — the state that was previously silently counted as "succeeded"', result.invalid === 1);
  check('exactly 1 categorized as failed (the request itself threw)', result.failed === 1);
  check('failures array records both the invalid and the threw case, with a real reason each', result.failures.length === 2 && result.failures.every((f) => f.reason));
  check('the invalid failure is attributed to the right channel', result.failures.some((f) => f.url.includes('broken') && f.kind === 'invalid'));
  check('the threw failure is attributed to the right channel', result.failures.some((f) => f.url.includes('unreachable') && f.kind === 'threw'));

  // The whole point: the "broken" channel's lastCheckedAt DID get
  // updated even though its feed failed to parse — confirmed via
  // listSources() itself, the same function the channel picker grid
  // reads from.
  const allSources = await listSources(kv);
  const brokenAfter = allSources.find((s) => s.id === 'broken');
  check('the broken channel\u2019s lastCheckedAt is genuinely recent after the cron run, not left stale', brokenAfter && Date.now() - Date.parse(brokenAfter.lastCheckedAt) < 10000);
  check('the broken channel is flagged hasErrors:true, visible in the channel grid\u2019s own error badge', brokenAfter && brokenAfter.hasErrors === true);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
