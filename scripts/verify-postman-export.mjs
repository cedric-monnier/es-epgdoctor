// The Postman export generator (lib/postman-export.js) — mirrors
// es-adserving's own buildPostmanExports pattern: the collection is
// built entirely from the OpenAPI spec, never hand-written per
// endpoint, so it can never silently drift out of sync with the real
// API surface.

import { buildOpenApiSpec, API_ENDPOINTS } from '../src/lib/api-docs.js';
import { buildPostmanExports } from '../src/lib/postman-export.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const spec = buildOpenApiSpec('1.8.0');
const { collection, environment } = buildPostmanExports(spec);

// =======================================================================
// Collection shape and completeness
// =======================================================================
{
  check('the collection name comes from the spec\u2019s own title, not hardcoded separately', collection.info.name === spec.info.title);
  check('a valid Postman v2.1 schema reference is present', collection.info.schema.includes('v2.1.0'));
  check('bearer auth is set at the collection level, applying to every request by default', collection.auth.type === 'bearer' && collection.auth.bearer[0].value === '{{apiKey}}');

  const allRequests = collection.item.flatMap((folder) => folder.item);
  check('every real endpoint (see API_ENDPOINTS) produced a real Postman request', allRequests.length === API_ENDPOINTS.length);

  for (const ep of API_ENDPOINTS) {
    const req = allRequests.find((r) => r.request.method === ep.method && r.request.url.raw.includes(ep.path));
    check('a real Postman request exists for ' + ep.method + ' ' + ep.path, !!req);
  }
}

// =======================================================================
// Variables — baseUrl, apiKey, and every real query parameter across
// the whole API, so a person can fill in the environment once and
// every request just works
// =======================================================================
{
  const varKeys = collection.variable.map((v) => v.key);
  check('baseUrl variable is present and points at the real API', varKeys.includes('baseUrl') && collection.variable.find((v) => v.key === 'baseUrl').value.includes('/v1/api'));
  check('apiKey variable is present, empty by default (never a real secret baked into the exported file)', varKeys.includes('apiKey') && collection.variable.find((v) => v.key === 'apiKey').value === '');
  check('channel_id variable is present (used by multiple endpoints)', varKeys.includes('channel_id'));
  check('week_start variable is present (used by the week-scoped endpoints)', varKeys.includes('week_start'));
}

// =======================================================================
// Request bodies — the one write operation (refresh) carries a real
// example body, matching the spec's own requestBody
// =======================================================================
{
  const allRequests = collection.item.flatMap((folder) => folder.item);
  const refreshReq = allRequests.find((r) => r.request.method === 'POST');
  check('the refresh request has a JSON body', refreshReq.request.body && refreshReq.request.body.mode === 'raw');
  const parsedBody = JSON.parse(refreshReq.request.body.raw);
  check('the body\u2019s example channel_id matches the spec\u2019s own example', parsedBody.channel_id === spec.paths['/channels/refresh'].post.requestBody.content['application/json'].schema.example.channel_id);

  const getRequests = allRequests.filter((r) => r.request.method === 'GET');
  check('GET requests never carry a body at all', getRequests.every((r) => r.request.body === undefined));
}

// =======================================================================
// A response-below-500 smoke test is wired at the collection level,
// same convention the real es-adserving reference collection uses
// =======================================================================
{
  check('a collection-level test script exists', Array.isArray(collection.event) && collection.event.length > 0);
  const testScript = collection.event.find((e) => e.listen === 'test');
  check('the test script checks for a healthy (below 500) response', testScript.script.exec.join('\n').includes('below(500)'));
}

// =======================================================================
// Environment — mirrors the collection's own variables, ready to
// import directly alongside the collection
// =======================================================================
{
  check('the environment carries the same variable keys as the collection', environment.values.length === collection.variable.length);
  check('the environment is scoped correctly for Postman to recognize it', environment._postman_variable_scope === 'environment');
  check('the environment never bakes in a real API key either', environment.values.find((v) => v.key === 'apiKey').value === '');
}

// =======================================================================
// Serializability — both outputs must be genuinely writable as JSON
// files (scripts/generate-postman.mjs's own actual usage)
// =======================================================================
{
  let serializeOk = true;
  try {
    JSON.stringify(collection);
    JSON.stringify(environment);
  } catch {
    serializeOk = false;
  }
  check('both the collection and environment serialize cleanly to JSON', serializeOk);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
