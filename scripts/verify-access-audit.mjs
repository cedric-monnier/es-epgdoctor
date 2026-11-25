// The unified access audit log (models/access-audit.js), mirroring
// es-adserving's own mcp_audit_logs mechanism: an access_channel
// column ('api' today, 'mcp' reserved for the future MCP layer), a
// 48h retention window matching the reference system's own
// deliberate choice, and — critically — never persisting the raw
// Authorization header or the API key itself.

import { recordAccess, listAccessAudit, cleanupOldAccessAudit } from '../src/models/access-audit.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1(rows = []) {
  const inserted = [];
  return {
    prepare(sql) {
      const isInsert = /INSERT INTO access_audit_log/i.test(sql);
      const isDelete = /DELETE FROM access_audit_log/i.test(sql);
      const stmt = {
        async run() {
          if (isInsert) inserted.push(stmt._args);
          return { meta: { changes: isDelete ? 0 : 1 } };
        },
        async all() { return { results: rows }; },
      };
      return { ...stmt, bind: (...args) => { stmt._args = args; return stmt; } };
    },
    _inserted: inserted,
  };
}

// =======================================================================
// recordAccess — best-effort, never leaks the raw Authorization header
// =======================================================================
{
  const db = makeFakeD1();
  await recordAccess(db, { keyId: 'k1', keyLabel: 'Partner X', accessChannel: 'api', method: 'GET', endpoint: '/v1/api/channels', statusCode: 200 });
  check('a real INSERT is attempted', db._inserted.length === 1);
  const boundArgs = db._inserted[0];
  check('key_id and key_label are recorded (safe identifiers, not the secret itself)', boundArgs.includes('k1') && boundArgs.includes('Partner X'));
  check('access_channel is recorded', boundArgs.includes('api'));
  check('the raw Authorization header / bearer token is NEVER among the bound values — only key_id/label are ever passed in', !boundArgs.some((a) => typeof a === 'string' && a.startsWith('Bearer ')));
}

{
  const brokenDb = { prepare() { throw new Error('D1 unavailable'); } };
  await recordAccess(brokenDb, { keyId: 'k1', accessChannel: 'api', method: 'GET', endpoint: '/x', statusCode: 200 });
  check('a D1 failure during logging never throws out of recordAccess — it must never break the request it observes', true);
}

{
  await recordAccess(null, { keyId: 'k1', accessChannel: 'api', method: 'GET', endpoint: '/x', statusCode: 200 });
  check('no db configured at all -> no throw', true);
}

// =======================================================================
// query_string / if_none_match / etag / result_count — migration
// 0015, Cédric 2026-08-25: "l'adserver appelle et recois des 304,
// pourquoi?" / "je n'i pas ces infos. tu devrais ameliorer notre
// section de log afin d'avoir acces a tout cela."
// =======================================================================
{
  const db = makeFakeD1();
  await recordAccess(db, {
    keyId: 'k1', keyLabel: 'Ad Server', accessChannel: 'api', method: 'GET', endpoint: '/v1/api/channels/context', statusCode: 304,
    queryString: '?channel_uuid=abc&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z',
    ifNoneMatch: '"real-etag-from-client"',
    etag: '"real-etag-computed-by-us"',
    resultCount: null,
  });
  const boundArgs = db._inserted[0];
  check('the real query string (since/until/channel_uuid) is recorded, not dropped', boundArgs.includes('?channel_uuid=abc&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z'));
  check('the real If-None-Match the CLIENT sent is recorded, distinguishable from our own computed ETag', boundArgs.includes('"real-etag-from-client"'));
  check('the real ETag WE computed/returned is recorded separately from what the client sent', boundArgs.includes('"real-etag-computed-by-us"'));
  check('a genuinely null result_count (no body on a 304) is stored as null, not coerced to 0 or dropped', boundArgs.includes(null));
}

{
  // Every existing call site (e.g. /mcp, or any /v1/api/* route
  // without an ETag) must keep working unchanged with these new
  // fields simply omitted — never a required parameter.
  const db = makeFakeD1();
  await recordAccess(db, { keyId: 'k1', accessChannel: 'mcp', method: 'POST', endpoint: '/mcp:initialize', statusCode: 200 });
  const boundArgs = db._inserted[0];
  check('an existing call site that never passes the new fields still inserts cleanly, with them as null', boundArgs.filter((a) => a === null).length >= 4);
}

// =======================================================================
// listAccessAudit — the admin-facing view, with the same channel
// filter es-adserving's own audit UI offers
// =======================================================================
{
  const rows = [{ key_id: 'k1', key_label: 'Partner X', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200, created_at: '2026-08-24T10:00:00.000Z' }];
  const db = makeFakeD1(rows);
  const { entries } = await listAccessAudit(db, { accessChannel: 'api' });
  check('a real result set comes back', entries.length === 1 && entries[0].endpoint === '/v1/api/channels');
}

{
  const db = makeFakeD1([]);
  const { entries } = await listAccessAudit(db);
  check('no rows yet -> an empty array, not an error', Array.isArray(entries) && entries.length === 0);
}

{
  const { entries } = await listAccessAudit(null);
  check('no db configured -> empty array, no throw', entries.length === 0);
}

// =======================================================================
// cleanupOldAccessAudit — the 48h retention cron job
// =======================================================================
{
  const db = makeFakeD1();
  const result = await cleanupOldAccessAudit(db);
  check('cleanup runs without throwing and returns a deleted count', typeof result.deleted === 'number');
}

{
  check('cleanup with no db configured -> a clean no-op, not a throw', (await cleanupOldAccessAudit(null)).deleted === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
