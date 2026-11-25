// /admin/api-keys/* CRUD (routes/api-keys.js) — master-only management
// of the partner API credentials that authenticate against /v1/api/*,
// redesigned around named scopes and access_modes rather than a
// single coarse read/read_write flag, plus /admin/api-keys/audit for
// the unified access audit trail.

import { handleApiKeys } from '../src/routes/api-keys.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

function fakeRequest(method, body) {
  return { method, json: async () => body };
}

function fakeUrl(params) {
  const u = new URL('http://x/admin/api-keys/audit');
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u;
}

// =======================================================================
// Create — the only response that ever includes the real token
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv() };
  const missingScopes = await handleApiKeys(fakeRequest('POST', { label: 'Partner X' }), env, '/admin/api-keys');
  check('creating a key with no scopes -> 400, not a silent default', missingScopes.status === 400);

  const emptyScopes = await handleApiKeys(fakeRequest('POST', { label: 'Partner X', scopes: [] }), env, '/admin/api-keys');
  check('an empty scopes array -> 400', emptyScopes.status === 400);

  const allBogusScopes = await handleApiKeys(fakeRequest('POST', { label: 'Partner X', scopes: ['bogus:scope'] }), env, '/admin/api-keys');
  check('scopes that are all unrecognized -> 400 (nothing valid to grant)', allBogusScopes.status === 400);

  const res = await handleApiKeys(fakeRequest('POST', { label: 'Partner X', scopes: ['channels:read', 'channels:write'], access_modes: ['api'], all_channels: true }), env, '/admin/api-keys');
  const body = await res.json();
  check('a valid creation -> 201 with the real token', res.status === 201 && body.key.token.startsWith('epgd_api_'));
  check('the created key has the requested scopes', body.key.scopes.includes('channels:read') && body.key.scopes.includes('channels:write'));
  check('the created key has the requested access modes', body.key.accessModes.includes('api'));
}

// =======================================================================
// List — never leaks the raw token, exposes the known scope/mode catalogue
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv() };
  await handleApiKeys(fakeRequest('POST', { label: 'A', scopes: ['channels:read'], all_channels: true }), env, '/admin/api-keys');
  await handleApiKeys(fakeRequest('POST', { label: 'B', scopes: ['channels:read', 'channels:write'], all_channels: true }), env, '/admin/api-keys');

  const res = await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys');
  const body = await res.json();
  check('200 with both created keys listed', res.status === 200 && body.keys.length === 2);
  check('no raw token ever appears in a list response', body.keys.every((k) => k.token === undefined));
  check('no token hash ever appears in a list response either', body.keys.every((k) => k.tokenHash === undefined));
  check('the response includes the known scope catalogue, useful for an admin UI building a picker', Array.isArray(body.known_scopes) && body.known_scopes.includes('channels:read'));
  check('the response includes the known access mode catalogue too', Array.isArray(body.known_access_modes) && body.known_access_modes.includes('api'));
}

// =======================================================================
// Revoke and delete — two distinct actions with different audit implications
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv() };
  const created = await (await handleApiKeys(fakeRequest('POST', { label: 'To revoke', scopes: ['channels:read'], all_channels: true }), env, '/admin/api-keys')).json();
  const keyId = created.key.id;

  const revokeRes = await handleApiKeys({ method: 'POST' }, env, `/admin/api-keys/${keyId}/revoke`);
  const revokeBody = await revokeRes.json();
  check('revoking a real key succeeds', revokeRes.status === 200 && revokeBody.revoked === true);

  const listAfterRevoke = await (await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys')).json();
  check('a revoked key still appears in the list (visible for audit)', listAfterRevoke.keys.length === 1 && listAfterRevoke.keys[0].active === false);

  const revokeUnknown = await handleApiKeys({ method: 'POST' }, env, '/admin/api-keys/does-not-exist/revoke');
  check('revoking an unknown id -> 404, not a throw', revokeUnknown.status === 404);

  const deleteRes = await handleApiKeys({ method: 'DELETE' }, env, `/admin/api-keys/${keyId}`);
  const deleteBody = await deleteRes.json();
  check('deleting a real key succeeds', deleteRes.status === 200 && deleteBody.deleted === true);

  const listAfterDelete = await (await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys')).json();
  check('a deleted key is completely gone from the list', listAfterDelete.keys.length === 0);

  const deleteUnknown = await handleApiKeys({ method: 'DELETE' }, env, '/admin/api-keys/does-not-exist');
  check('deleting an unknown id -> 404, not a throw', deleteUnknown.status === 404);
}

// =======================================================================
// PATCH /admin/api-keys/:id/scopes — edit an existing key's scopes
// without touching its token. Cédric, 2026-09-28: the "EPG_doc" MCP
// connector's key was missing monetization:read, and the only path on
// record (revoke/delete + recreate) would have rotated its token,
// breaking the connector's already-configured credential for nothing.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv() };
  const created = await (await handleApiKeys(fakeRequest('POST', { label: 'EPG_doc', scopes: ['channels:read', 'ad-load:read'], access_modes: ['mcp'], all_channels: true }), env, '/admin/api-keys')).json();
  const keyId = created.key.id;
  const originalToken = created.key.token;

  const missingScopes = await handleApiKeys(fakeRequest('PATCH', {}), env, `/admin/api-keys/${keyId}/scopes`);
  check('PATCH with no scopes at all -> 400, not a silent no-op', missingScopes.status === 400);

  const allBogus = await handleApiKeys(fakeRequest('PATCH', { scopes: ['bogus:scope'] }), env, `/admin/api-keys/${keyId}/scopes`);
  check('PATCH with only unrecognized scopes -> 400 (nothing valid to grant)', allBogus.status === 400);

  const patchRes = await handleApiKeys(fakeRequest('PATCH', { scopes: ['channels:read', 'ad-load:read', 'monetization:read'] }), env, `/admin/api-keys/${keyId}/scopes`);
  const patchBody = await patchRes.json();
  check('a valid scopes PATCH -> 200 with the updated scopes', patchRes.status === 200 && patchBody.key.scopes.includes('monetization:read'));
  check('the PATCH response never includes a token or tokenHash — this is an edit, not a re-issue', patchBody.key.token === undefined && patchBody.key.tokenHash === undefined);

  const listAfterPatch = await (await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys')).json();
  check('the key list reflects the new scope', listAfterPatch.keys.find((k) => k.id === keyId).scopes.includes('monetization:read'));
  check('the original token prefix is unchanged — same key, not a new one', listAfterPatch.keys.find((k) => k.id === keyId).tokenPrefix === originalToken.slice(0, 17));

  const patchUnknown = await handleApiKeys(fakeRequest('PATCH', { scopes: ['channels:read'] }), env, '/admin/api-keys/does-not-exist/scopes');
  check('PATCHing scopes on an unknown id -> 404, not a throw', patchUnknown.status === 404);
}

// =======================================================================
// GET /admin/api-keys/audit — the unified access audit view
// =======================================================================
{
  const auditRows = [
    { key_id: 'k1', key_label: 'Partner X', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200, created_at: '2026-08-24T10:00:00.000Z' },
  ];
  const fakeD1 = {
    prepare() {
      const stmt = { async all() { return { results: auditRows }; }, async run() { return {}; } };
      return { ...stmt, bind: () => stmt };
    },
  };
  const env = { EPGDOCTOR_USERS: makeFakeKv(), DB: fakeD1 };

  const res = await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys/audit', fakeUrl({ channel: 'api' }));
  const body = await res.json();
  check('200 with the real audit entries', res.status === 200 && body.entries.length === 1);
  check('the audit entry reflects the real recorded access', body.entries[0].endpoint === '/v1/api/channels');
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv() }; // no DB configured
  const res = await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys/audit', fakeUrl({}));
  check('no D1 configured -> a clean error response, not a throw', res.status >= 400);
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv() };
  const notFound = await handleApiKeys({ method: 'GET' }, env, '/admin/api-keys/some-id/unrecognized-action', fakeUrl({}));
  check('an unrecognized sub-path -> 404, not a crash', notFound.status === 404);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
