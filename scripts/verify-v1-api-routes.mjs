// The partner-facing REST API surface (/v1/api/*) — Cédric's request
// for an external partner integration, with an MCP server to be
// layered on top later using its own dissociated token system.
// Redesigned around named scopes (channels:read, channels:write)
// rather than a coarse read/read_write flag, mirroring es-adserving's
// own scope model. Tests the three endpoints: channels list, programs
// grid, and the refresh action (channels:write scope only) — plus the
// deliberate field narrowing (no internal XML source URL, no internal
// KV record id exposed to a partner) and per-operation scope
// enforcement.

import { handleV1Channels, handleV1ChannelPrograms, handleV1ChannelRefresh } from '../src/routes/v1-api.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
  };
}

function makeFakeD1(programRows) {
  return {
    prepare(sql) {
      const isProgramsSelect = /SELECT title, subtitle, description, category/i.test(sql);
      // queryProgramsInRange now runs TWO real queries in parallel
      // (identity-based dedup for program_id-having rows, plus the
      // original exact-slot fallback for rows without one — see
      // models/programs.js, 2026-08-25). This mock's programRows carry
      // no program_id, so only the fallback (program_id IS NULL) path
      // should ever see them.
      const isIdentitySelect = isProgramsSelect && /program_id IS NOT NULL/i.test(sql);
      const stmt = {
        async all() { return { results: isIdentitySelect ? [] : (isProgramsSelect ? programRows : []) }; },
        async run() { return {}; },
      };
      return { ...stmt, bind: () => stmt };
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/v1/api/channels/programs');
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

const readOnlyAuth = { authorized: true, scopes: ['channels:read'], accessModes: ['api'], label: 'Partner Read', keyId: 'k1' };
const fullAuth = { authorized: true, scopes: ['channels:read', 'channels:write'], accessModes: ['api'], label: 'Partner Full', keyId: 'k2' };
const noScopesAuth = { authorized: true, scopes: [], accessModes: ['api'], label: 'Partner Empty', keyId: 'k3' };

const testSource = {
  id: 'internal-kv-id-abc', // now DELIBERATELY exposed too, as channel_uuid (Cédric, 2026-08-25: "je veux modifier l'api pour que cela soit basé sur l'uuid, sa persistance est garantie") — but never under its own raw field name `id`, and never in place of channel_id, only alongside it
  url: 'https://secret.internal/feed.xml', // must NEVER appear in any public response
  name: 'Test Channel',
  provider: 'OKAST',
  channelId: 'chan1',
  logoUrl: 'https://logo.example/x.png',
  format: 'xmltv',
  lastCheckedAt: '2026-08-24T10:00:00.000Z',
  hasErrors: false,
};

// =======================================================================
// GET /v1/api/channels — field narrowing AND scope enforcement
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource, { id: 'no-channel-yet', url: 'https://x.test', name: 'Unchecked' }]) };

  const denied = await handleV1Channels({}, env, new URL('http://x/v1/api/channels'), noScopesAuth);
  check('a key without channels:read is denied with a clear 403', denied.status === 403);

  const res = await handleV1Channels({}, env, new URL('http://x/v1/api/channels'), readOnlyAuth);
  const body = await res.json();
  check('200 with a real channels array for a properly-scoped key', res.status === 200 && Array.isArray(body.data.channels));
  check('only sources with a real channel_id are listed (a never-checked source has none)', body.data.channels.length === 1);
  check('meta.count matches the real array length', body.meta.count === 1);

  const chan = body.data.channels[0];
  check('channel_id is exposed as the public identifier', chan.channel_id === 'chan1');
  check('channel_uuid is ALSO exposed now, as the app\u2019s own canonical, persistence-guaranteed id — deliberately, not the same thing as the internal `id` field name being leaked', chan.channel_uuid === 'internal-kv-id-abc');
  check('name/provider/format/status fields are all present', chan.name === 'Test Channel' && chan.provider === 'OKAST' && chan.format === 'xmltv' && chan.has_errors === false);
  check('the raw internal field name `id` itself is never used directly — only under the explicit, documented channel_uuid name', !('id' in chan));
  check('the internal XML source URL is NEVER exposed to a partner', !('url' in chan) && !JSON.stringify(body).includes('secret.internal'));
}

// =======================================================================
// GET /v1/api/channels/programs — validation, scope enforcement, and
// the real data shape
// =======================================================================
{
  const programRows = [
    { title: 'Show A', subtitle: null, description: 'A description', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '["Docu"]', image_url: 'https://example.test/show-a.png' },
    { title: 'Show B', subtitle: null, description: null, start_at: '2026-08-24T11:00:00.000Z', end_at: '2026-08-24T11:30:00.000Z', category: '[]', image_url: null },
  ];
  const env = { DB: makeFakeD1(programRows) };

  const denied = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' }), noScopesAuth);
  check('a key without channels:read is denied with a clear 403', denied.status === 403);

  const missingParams = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1' }), readOnlyAuth);
  check('missing since/until -> 400', missingParams.status === 400);

  const badDate = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: 'not-a-date', until: '2026-08-25T00:00:00.000Z' }), readOnlyAuth);
  check('an unparseable date -> 400', badDate.status === 400);

  const reversedRange = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-25T00:00:00.000Z', until: '2026-08-24T00:00:00.000Z' }), readOnlyAuth);
  check('until before since -> 400', reversedRange.status === 400);

  const tooWide = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-01-01T00:00:00.000Z', until: '2026-12-31T00:00:00.000Z' }), readOnlyAuth);
  check('a range wider than the allowed maximum -> 400, not an unbounded D1 scan', tooWide.status === 400);

  const res = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' }), readOnlyAuth);
  const body = await res.json();
  check('200 with the real programs for a valid range', res.status === 200 && body.data.programs.length === 2);
  check('program fields are correctly shaped (title/start/end/category)', body.data.programs[0].title === 'Show A' && body.data.programs[0].start === '2026-08-24T10:00:00.000Z' && Array.isArray(body.data.programs[0].category));
  check('meta echoes the requested since/until', body.meta.since === '2026-08-24T00:00:00.000Z');
  // Cédric, 2026-09-07: "notre API n'exporte pas les images des
  // programmes, peut tu ajouter cela?" — genuinely present now, both
  // when the real D1 row has one and when it genuinely doesn't.
  check('a real program\u2019s image_url is genuinely exposed now — the real point of this fix', body.data.programs[0].image_url === 'https://example.test/show-a.png');
  check('a real program with genuinely no image_url exposes a real null, not undefined/omitted', body.data.programs[1].image_url === null);
}

// =======================================================================
// POST /v1/api/channels/refresh — the channels:write-only action endpoint
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource]) };
  const fakeRequestJson = (body) => ({ json: async () => body });

  const deniedForReadOnly = await handleV1ChannelRefresh(fakeRequestJson({ channel_id: 'chan1' }), env, null, readOnlyAuth);
  check('a key with only channels:read is denied the refresh action with a clear 403', deniedForReadOnly.status === 403);

  const missingChannelId = await handleV1ChannelRefresh(fakeRequestJson({}), env, null, fullAuth);
  check('a properly-scoped key with no channel_id in the body -> 400', missingChannelId.status === 400);

  const unknownChannel = await handleV1ChannelRefresh(fakeRequestJson({ channel_id: 'chan-does-not-exist' }), env, null, fullAuth);
  check('a properly-scoped key refreshing an unknown channel_id -> 404, not a throw', unknownChannel.status === 404);

  const badJson = await handleV1ChannelRefresh({ json: async () => { throw new Error('bad json'); } }, env, null, fullAuth);
  check('malformed JSON body -> 400, not a throw', badJson.status === 400);
}

// =======================================================================
// channel_uuid as an alternative to channel_id — Cédric's explicit
// direction (2026-08-25): "je veux modifier l'api pour que cela soit
// basé sur l'uuid, sa persistance est garantie." Same resolution
// mechanism as the admin content-iab-tags routes, now shared via
// models/sources.js's own resolveChannelId.
// =======================================================================
{
  const programRows = [
    { title: 'Show A', subtitle: null, description: 'A description', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '["Docu"]' },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource]), DB: makeFakeD1(programRows) };
  const url = fakeUrl({ channel_uuid: testSource.id, since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' });
  const res = await handleV1ChannelPrograms({}, env, url, readOnlyAuth);
  const body = await res.json();
  check('GET programs works with channel_uuid instead of channel_id, resolving to the real underlying channel_id', res.status === 200 && Array.isArray(body.data.programs));
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource]), DB: makeFakeD1([]) };
  const url = fakeUrl({ channel_uuid: 'totally-unknown-uuid', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' });
  const res = await handleV1ChannelPrograms({}, env, url, readOnlyAuth);
  check('an unknown channel_uuid is rejected with a clear 400, not a silent empty result', res.status === 400);
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([testSource]) };
  const fakeRequestJson = (body) => ({ json: async () => body });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, body: null, text: async () => '<?xml version="1.0"?><tv><channel id="chan1"><display-name>Test</display-name></channel></tv>' });
  let res;
  try {
    res = await handleV1ChannelRefresh(fakeRequestJson({ channel_uuid: testSource.id }), env, null, fullAuth);
  } finally {
    globalThis.fetch = originalFetch;
  }
  check('POST refresh also accepts channel_uuid in the body, not just channel_id — resolved to the real channel_id before the source lookup', res.status !== 400 && res.status !== 404);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
