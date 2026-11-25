// The new audit-log pagination and filters — Cédric, 2026-08-25: "il
// faudrait ajouter les outils de pagination et filtre dans l'onglet
// api & mcp, pour les logs." Cursor-based pagination (`before`, an
// ISO created_at) rather than a raw SQL OFFSET, because the table is
// insert-heavy and unbounded within its 48h retention window — an
// OFFSET page can silently skip or repeat rows if new entries land
// between two page loads, a cursor on the sort key itself can't.

import { listAccessAudit } from '../src/models/access-audit.js';
import { handleApiKeys } from '../src/routes/api-keys.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// A real in-memory fake that genuinely applies WHERE/ORDER BY/LIMIT —
// not a canned response, so filtering, cursoring, and the "one extra
// row to detect hasMore" trick are actually exercised.
function makeFakeD1(rows) {
  return {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              let filtered = [...rows];
              let pi = 0;
              if (/access_channel = \?/.test(sql)) {
                const v = params[pi++];
                filtered = filtered.filter((r) => r.access_channel === v);
              }
              if (/status_code < 400/.test(sql)) {
                filtered = filtered.filter((r) => r.status_code < 400);
              } else if (/status_code >= 400/.test(sql)) {
                filtered = filtered.filter((r) => r.status_code >= 400);
              }
              if (/endpoint LIKE \?/.test(sql)) {
                const v = params[pi++].replace(/%/g, '');
                filtered = filtered.filter((r) => r.endpoint.includes(v));
              }
              if (/created_at < \?/.test(sql)) {
                const v = params[pi++];
                filtered = filtered.filter((r) => r.created_at < v);
              }
              filtered.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
              const limit = params[params.length - 1];
              return { results: filtered.slice(0, limit) };
            },
          };
        },
      };
    },
  };
}

const ROWS = [
  { key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200, created_at: '2026-08-25T10:00:00.000Z' },
  { key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 404, created_at: '2026-08-25T09:00:00.000Z' },
  { key_id: 'k2', key_label: 'MCP Client', access_channel: 'mcp', method: 'POST', endpoint: '/mcp', status_code: 200, created_at: '2026-08-25T08:00:00.000Z' },
  { key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/quality', status_code: 200, created_at: '2026-08-25T07:00:00.000Z' },
  { key_id: 'k1', key_label: 'Ad Server', access_channel: 'api', method: 'GET', endpoint: '/v1/api/channels', status_code: 200, created_at: '2026-08-25T06:00:00.000Z' },
];

// =======================================================================
// listAccessAudit — real filters
// =======================================================================
{
  const { entries } = await listAccessAudit(makeFakeD1(ROWS), { status: 'error' });
  check('a real status:error filter returns only the real >=400 rows', entries.length === 1 && entries[0].status_code === 404);
}

{
  const { entries } = await listAccessAudit(makeFakeD1(ROWS), { status: 'success' });
  check('a real status:success filter returns only the real <400 rows', entries.length === 4 && entries.every((e) => e.status_code < 400));
}

{
  const { entries } = await listAccessAudit(makeFakeD1(ROWS), { endpointSearch: 'quality' });
  check('a real endpoint substring filter matches only the real matching rows', entries.length === 1 && entries[0].endpoint === '/v1/api/quality');
}

{
  const { entries } = await listAccessAudit(makeFakeD1(ROWS), { accessChannel: 'api', status: 'success' });
  check('real filters genuinely combine (channel AND status), not just the last one applied', entries.length === 3 && entries.every((e) => e.access_channel === 'api' && e.status_code < 400));
}

// =======================================================================
// Cursor-based pagination — the real core of what makes "Suivant"/
// "Précédent" work without ever skipping or repeating a real row
// =======================================================================
{
  const { entries, hasMore } = await listAccessAudit(makeFakeD1(ROWS), { limit: 2 });
  check('page 1 (limit 2) returns the real 2 most recent rows, newest first', entries.length === 2 && entries[0].created_at === '2026-08-25T10:00:00.000Z' && entries[1].created_at === '2026-08-25T09:00:00.000Z');
  check('a real hasMore is reported true when more rows genuinely exist beyond this page', hasMore === true);
}

{
  // The real "Suivant" flow: before = the last row's own created_at from page 1.
  const { entries, hasMore } = await listAccessAudit(makeFakeD1(ROWS), { limit: 2, before: '2026-08-25T09:00:00.000Z' });
  check('page 2, using a real cursor from page 1\u2019s last row, continues exactly where page 1 left off — no skip, no repeat', entries.length === 2 && entries[0].created_at === '2026-08-25T08:00:00.000Z' && entries[1].created_at === '2026-08-25T07:00:00.000Z');
  check('hasMore is still true — one real row remains beyond page 2', hasMore === true);
}

{
  const { entries, hasMore } = await listAccessAudit(makeFakeD1(ROWS), { limit: 2, before: '2026-08-25T07:00:00.000Z' });
  check('the real last page returns the one remaining row', entries.length === 1);
  check('hasMore is genuinely false once every real row has been paged through', hasMore === false);
}

{
  const { entries, hasMore } = await listAccessAudit(makeFakeD1(ROWS), { limit: 500 });
  check('a limit comfortably past the real row count never reports a phantom hasMore', entries.length === 5 && hasMore === false);
}

// =======================================================================
// The real HTTP route — query params genuinely reach the model
// =======================================================================
function fakeRequest() {
  return { method: 'GET', json: async () => ({}) };
}

{
  const env = { DB: makeFakeD1(ROWS), EPGDOCTOR_USERS: {} };
  const url = new URL('https://x.test/admin/api-keys/audit?status=error&limit=10');
  const res = await handleApiKeys(fakeRequest(), env, '/admin/api-keys/audit', url);
  const data = await res.json();
  check('the real status query param genuinely reaches the model through the route', data.entries.length === 1 && data.entries[0].status_code === 404);
  check('the real route response carries has_more, not just entries', 'has_more' in data);
}

{
  const env = { DB: makeFakeD1(ROWS), EPGDOCTOR_USERS: {} };
  const url = new URL('https://x.test/admin/api-keys/audit?endpoint=quality');
  const res = await handleApiKeys(fakeRequest(), env, '/admin/api-keys/audit', url);
  const data = await res.json();
  check('the real endpoint query param genuinely reaches the model through the route', data.entries.length === 1 && data.entries[0].endpoint === '/v1/api/quality');
}

{
  const env = { DB: makeFakeD1(ROWS), EPGDOCTOR_USERS: {} };
  const url = new URL('https://x.test/admin/api-keys/audit?before=' + encodeURIComponent('2026-08-25T09:00:00.000Z') + '&limit=2');
  const res = await handleApiKeys(fakeRequest(), env, '/admin/api-keys/audit', url);
  const data = await res.json();
  check('the real before cursor query param genuinely reaches the model through the route', data.entries.length === 2 && data.entries[0].created_at === '2026-08-25T08:00:00.000Z');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
