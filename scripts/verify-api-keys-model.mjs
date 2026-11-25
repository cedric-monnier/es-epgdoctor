// The partner API key model (models/api-keys.js), redesigned to
// mirror es-adserving's own proven mechanism (V6.3.8-V6.7.8): hashed
// secrets (never stored in plaintext), named granular scopes rather
// than a coarse read/read_write flag, and an accessModes array that
// is the actual dissociation boundary between REST and a future MCP
// layer — a key without 'api' in its modes can never authenticate
// against /v1/api/*, mirroring "REST rejects MCP-only keys, MCP
// rejects API-only keys" from the reference system.

import { createApiKey, listApiKeys, revokeApiKey, deleteApiKey, updateApiKeyScopes, resolveApiKeyAuth, hasScope, KNOWN_SCOPES } from '../src/models/api-keys.js';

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
    _store: store,
  };
}

function fakeRequest(token) {
  return { headers: { get: (h) => (h === 'Authorization' ? 'Bearer ' + token : null) } };
}

// =======================================================================
// Creation — hashed storage, the core security property this whole
// redesign exists for
// =======================================================================
{
  const kv = makeFakeKv();
  const key = await createApiKey(kv, { label: 'Partner A', scopes: ['channels:read'], accessModes: ['api'] });
  check('a real, non-empty token is generated', typeof key.token === 'string' && key.token.length > 20);
  check('the token uses a distinct prefix from internal user tokens (epgd_api_ vs epgd_)', key.token.startsWith('epgd_api_'));
  check('the returned key object also carries a tokenPrefix for display purposes', key.tokenPrefix === key.token.slice(0, 17));

  const storedRaw = kv._store.get(`apikey:${key.id}`);
  check('the raw token is NEVER present anywhere in the stored record', !storedRaw.includes(key.token));
  check('a real SHA-256 hash IS stored instead (64 hex chars)', JSON.parse(storedRaw).tokenHash.length === 64);

  const reverseIndexKeys = [...kv._store.keys()].filter((k) => k.startsWith('apikeytoken:'));
  check('the reverse index is keyed by the HASH, not the raw token', reverseIndexKeys[0] === `apikeytoken:${JSON.parse(storedRaw).tokenHash}` && !reverseIndexKeys[0].includes(key.token));
}

// =======================================================================
// Scopes — named and granular, unknown values silently dropped rather
// than stored as an unenforceable typo
// =======================================================================
{
  const kv = makeFakeKv();
  const key = await createApiKey(kv, { label: 'Partner B', scopes: ['channels:read', 'channels:write', 'billing:write'], accessModes: ['api'] });
  check('recognized scopes are kept', key.scopes.includes('channels:read') && key.scopes.includes('channels:write'));
  check('an unrecognized scope (billing:write does not exist in this API) is silently dropped, not stored as a fake grant', !key.scopes.includes('billing:write'));
  check('duplicate scopes in the request are deduplicated', (await createApiKey(kv, { label: 'dup', scopes: ['channels:read', 'channels:read'] })).scopes.length === 1);
  check('KNOWN_SCOPES is exported and non-empty, the single source of truth for what a scope even means', Array.isArray(KNOWN_SCOPES) && KNOWN_SCOPES.length > 0);
}

// =======================================================================
// Access modes — the actual REST/MCP dissociation mechanism
// =======================================================================
{
  const kv = makeFakeKv();
  const apiOnlyKey = await createApiKey(kv, { label: 'API only', scopes: ['channels:read'], accessModes: ['api'] });
  check('an api-mode key carries exactly that mode', apiOnlyKey.accessModes.includes('api'));

  const noModesKey = await createApiKey(kv, { label: 'No modes specified', scopes: ['channels:read'], accessModes: [] });
  check('a key created with no access modes at all defaults to api (never a key that authenticates against nothing)', noModesKey.accessModes.includes('api'));

  const bogusModeKey = await createApiKey(kv, { label: 'Bogus mode', scopes: ['channels:read'], accessModes: ['superadmin'] });
  check('an unrecognized access mode is dropped, falling back to the safe default rather than silently granting an unknown mode', bogusModeKey.accessModes.includes('api'));
}

// =======================================================================
// listApiKeys — never leaks the token OR its hash
// =======================================================================
{
  const kv = makeFakeKv();
  await createApiKey(kv, { label: 'A', scopes: ['channels:read'], accessModes: ['api'] });
  const list = await listApiKeys(kv);
  check('listApiKeys never includes tokenHash', list.every((k) => k.tokenHash === undefined));
  check('listApiKeys never includes a raw token field either', list.every((k) => k.token === undefined));
  check('listApiKeys DOES include the display-safe tokenPrefix', list[0].tokenPrefix.startsWith('epgd_api_'));
  check('listApiKeys includes scopes and accessModes for real inspection', Array.isArray(list[0].scopes) && Array.isArray(list[0].accessModes));
}

// =======================================================================
// resolveApiKeyAuth + hasScope — the actual enforcement boundary
// =======================================================================
{
  const kv = makeFakeKv();
  const readKey = await createApiKey(kv, { label: 'Reader', scopes: ['channels:read'], accessModes: ['api'] });
  const writeKey = await createApiKey(kv, { label: 'Writer', scopes: ['channels:read', 'channels:write'], accessModes: ['api'] });

  const readAuth = await resolveApiKeyAuth(fakeRequest(readKey.token), { EPGDOCTOR_USERS: kv });
  check('a read-scope key authorizes with the right scopes', readAuth.authorized === true && readAuth.scopes.includes('channels:read'));
  check('hasScope correctly grants channels:read', hasScope(readAuth, 'channels:read') === true);
  check('hasScope correctly DENIES channels:write for a key that never had it', hasScope(readAuth, 'channels:write') === false);

  const writeAuth = await resolveApiKeyAuth(fakeRequest(writeKey.token), { EPGDOCTOR_USERS: kv });
  check('hasScope correctly grants channels:write for a key that has it', hasScope(writeAuth, 'channels:write') === true);

  const noAuth = await resolveApiKeyAuth({ headers: { get: () => null } }, { EPGDOCTOR_USERS: kv });
  check('no Authorization header -> not authorized, no throw', noAuth.authorized === false);
  check('hasScope on an unauthorized result is always false, never throws', hasScope(noAuth, 'channels:read') === false);

  const bogusAuth = await resolveApiKeyAuth(fakeRequest('totally-made-up-token'), { EPGDOCTOR_USERS: kv });
  check('an unrecognized (never-hashed-to-a-match) token -> not authorized', bogusAuth.authorized === false);
}

// =======================================================================
// Cross-system isolation — an internal user token must NEVER
// authenticate against this system, even sharing the same KV store
// =======================================================================
{
  const kv = makeFakeKv();
  await kv.put('token:epgd_internal_session_token_123', 'some-internal-user-id');
  const crossAuth = await resolveApiKeyAuth(fakeRequest('epgd_internal_session_token_123'), { EPGDOCTOR_USERS: kv });
  check('an internal app user token never authenticates against the partner API key system', crossAuth.authorized === false);
}

// =======================================================================
// Revocation vs deletion
// =======================================================================
{
  const kv = makeFakeKv();
  const key = await createApiKey(kv, { label: 'To be revoked', scopes: ['channels:read'], accessModes: ['api'] });

  check('revokeApiKey succeeds on a real key', (await revokeApiKey(kv, key.id)) === true);
  const authAfterRevoke = await resolveApiKeyAuth(fakeRequest(key.token), { EPGDOCTOR_USERS: kv });
  check('a revoked key can no longer authenticate', authAfterRevoke.authorized === false);
  const listAfterRevoke = await listApiKeys(kv);
  check('a revoked key still appears in the list (visible for audit), just marked inactive', listAfterRevoke[0].active === false && listAfterRevoke[0].revokedAt !== null);

  const key2 = await createApiKey(kv, { label: 'To be deleted', scopes: ['channels:read'], accessModes: ['api'] });
  check('deleteApiKey succeeds on a real key', (await deleteApiKey(kv, key2.id)) === true);
  const listAfterDelete = await listApiKeys(kv);
  check('a deleted key is completely gone from the list', !listAfterDelete.some((k) => k.id === key2.id));

  check('revoking/deleting a non-existent id returns false, not a throw', (await revokeApiKey(kv, 'fake')) === false && (await deleteApiKey(kv, 'fake')) === false);
}

// =======================================================================
// updateApiKeyScopes — the fix for the real gap Cédric hit: the
// "EPG_doc" MCP connector's key was missing monetization:read, and
// until this, the only way to add a scope was delete-and-recreate,
// which rotates the token. This must change scopes WITHOUT touching
// the token, its hash, or the reverse hash->id index at all.
// =======================================================================
{
  const kv = makeFakeKv();
  const key = await createApiKey(kv, { label: 'EPG_doc connector', scopes: ['channels:read', 'ad-load:read'], accessModes: ['mcp'] });
  const rawBefore = kv._store.get(`apikey:${key.id}`);
  const tokenHashBefore = JSON.parse(rawBefore).tokenHash;

  const updated = await updateApiKeyScopes(kv, key.id, ['channels:read', 'ad-load:read', 'monetization:read']);
  check('the scopes are genuinely updated', updated.scopes.includes('monetization:read') && updated.scopes.includes('channels:read') && updated.scopes.includes('ad-load:read'));
  check('updateApiKeyScopes never returns the tokenHash, same convention as every other read', updated.tokenHash === undefined);

  const rawAfter = kv._store.get(`apikey:${key.id}`);
  check('the stored tokenHash is byte-for-byte unchanged — the whole point of this over delete+recreate', JSON.parse(rawAfter).tokenHash === tokenHashBefore);

  const reverseIndexAfter = await kv.get(`apikeytoken:${tokenHashBefore}`);
  check('the reverse hash->id index still resolves to this same key — nothing about auth for the existing token changed', reverseIndexAfter === key.id);

  const authAfter = await resolveApiKeyAuth(fakeRequest(key.token), { EPGDOCTOR_USERS: kv });
  check('the ORIGINAL token — never reissued — now authorizes with the newly added scope, with zero reconfiguration needed on the caller side', authAfter.authorized === true && hasScope(authAfter, 'monetization:read', 'mcp') === true);
  check('accessModes is left untouched by a scopes-only update', authAfter.accessModes.includes('mcp') && !authAfter.accessModes.includes('api'));

  check('an unrecognized scope in the update is silently dropped, same as at creation', !(await updateApiKeyScopes(kv, key.id, ['bogus:scope'])).scopes.includes('bogus:scope'));
  check('updating a non-existent id returns null, not a throw', (await updateApiKeyScopes(kv, 'does-not-exist', ['channels:read'])) === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
