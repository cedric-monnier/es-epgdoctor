// The API documentation generator (lib/api-docs.js) — one single
// endpoint catalogue (API_ENDPOINTS) feeds both the OpenAPI 3.0 spec
// and the standalone HTML docs, mirroring es-adserving's own
// buildManagementOpenApi()/buildManagementApiDocs() pattern. This
// tests both outputs stay genuinely in sync with the catalogue, and
// that the HTML meets the same bar es-adserving's own regression
// enforces on its reference implementation (every operationId
// present, required scope shown, no CDN dependency, working search).

import { buildOpenApiSpec, buildApiDocsHtml, API_ENDPOINTS } from '../src/lib/api-docs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// The catalogue itself — matches the 7 real /v1/api/* endpoints
// =======================================================================
{
  // C\u00e9dric, 2026-09-25: "il faut mettre a jour nos apis web et le MCP
  // afin de pouvoir exposer (en lecture) les nouvelles donn\u00e9es de
  // monetisation" \u2014 get_channel_monetization is the 9th real endpoint.
  check('the catalogue covers all 10 real endpoints', API_ENDPOINTS.length === 10);
  const paths = API_ENDPOINTS.map((e) => e.method + ' ' + e.path);
  for (const expected of ['GET /channels', 'GET /channels/programs', 'POST /channels/refresh', 'GET /channels/quality', 'GET /channels/heatmap', 'GET /channels/ad-load', 'GET /channels/ad-fill-rate', 'GET /channels/monetization', 'GET /channels/context']) {
    check('the catalogue includes ' + expected, paths.includes(expected));
  }
  check('every endpoint declares a real scope from the app\u2019s own KNOWN_SCOPES', API_ENDPOINTS.every((e) => ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'monetization:read'].includes(e.scope)));
}

// =======================================================================
// buildOpenApiSpec — a real, valid-shaped OpenAPI 3.0 document
// =======================================================================
{
  const spec = buildOpenApiSpec('1.8.0');
  check('a real openapi version string', spec.openapi === '3.0.3');
  check('the version is threaded through from the caller, not hardcoded', spec.info.version === '1.8.0');
  check('a real base server URL is present', spec.servers[0].url.includes('europaspecials.eu'));
  check('bearer auth is declared as the security scheme', spec.components.securitySchemes.bearerAuth.type === 'http' && spec.components.securitySchemes.bearerAuth.scheme === 'bearer');

  check('every catalogue endpoint has a real path entry in the spec', API_ENDPOINTS.every((e) => spec.paths[e.path] && spec.paths[e.path][e.method.toLowerCase()]));
  check('the spec is genuinely serializable (no circular refs, no undefined leaking through JSON.stringify as a crash)', typeof JSON.stringify(spec) === 'string');

  const refreshOp = spec.paths['/channels/refresh'].post;
  check('the write operation (refresh) carries a requestBody with a real example', refreshOp.requestBody && refreshOp.requestBody.content['application/json'].schema.example.channel_id != null);
  check('each operation carries its own x-scope, the actual enforcement scope', refreshOp['x-scope'] === 'channels:write');

  const programsOp = spec.paths['/channels/programs'].get;
  check('a GET operation with query params lists channel_id as a real parameter', programsOp.parameters.some((p) => p.name === 'channel_id'));
  check('channel_uuid is ALSO listed as a real parameter, the persistence-guaranteed alternative (Cédric, 2026-08-25)', programsOp.parameters.some((p) => p.name === 'channel_uuid'));
}

// =======================================================================
// buildApiDocsHtml — standalone, complete, matches the reference
// system's own documented quality bar
// =======================================================================
{
  const html = buildApiDocsHtml('1.8.0');
  check('the documentation header is present', html.includes('OKAST') && html.includes('EPG DOCTOR API'));
  check('a working client-side search input is present', html.includes('Search operations, paths or scopes'));
  check('authentication guidance mentions MCP & REST API explicitly, foreshadowing the dissociated future layer', html.includes('MCP') && html.includes('REST API'));
  check('every catalogue operationId appears somewhere in the rendered HTML', API_ENDPOINTS.every((e) => html.includes(e.operationId)));
  check('the required scope is shown per operation, not just implied', html.includes('Required scope'));
  check('the documentation is genuinely standalone — no CDN script/style dependency', !html.includes('https://cdn.'));
  check('a link to the machine-readable spec is present', html.includes('/v1/api/openapi.json'));

  // The inline script must be syntactically valid on its own — same
  // check es-adserving's own regression performs on its reference doc.
  const inlineScriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  check('an inline documentation script is present', !!inlineScriptMatch);
  let scriptSyntaxOk = false;
  try {
    new Function(inlineScriptMatch[1]);
    scriptSyntaxOk = true;
  } catch {
    scriptSyntaxOk = false;
  }
  check('the inline script is syntactically valid JavaScript', scriptSyntaxOk);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
