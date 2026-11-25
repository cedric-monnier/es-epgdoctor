// Static confirmation that the three public documentation routes
// (/v1/api/openapi.json, /v1/api/docs, /v1/api/postman.json) are
// genuinely public — declared BEFORE resolveApiKeyAuth's own check in
// index.js, so a prospective partner can read the docs and grab the
// OpenAPI spec / Postman collection before they even have a key. A
// routing mistake here (accidentally requiring auth) would silently
// break the whole point of having public docs; worth a dedicated
// static check the same way verify-v1-api-wiring.mjs already checks
// the auth-gated routes' own dissociation boundary.

import { readFileSync } from 'fs';
import { buildOpenApiSpec, buildApiDocsHtml } from '../src/lib/api-docs.js';
import { buildPostmanExports } from '../src/lib/postman-export.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// =======================================================================
// Genuinely public — declared before the auth check, not behind it
// =======================================================================
{
  const authCheckIdx = indexSrc.indexOf('resolveApiKeyAuth(request, env, ctx)');
  check('resolveApiKeyAuth is actually called somewhere in the /v1/api/* block', authCheckIdx > -1);

  const openApiRouteIdx = indexSrc.indexOf("'/v1/api/openapi.json'");
  const docsRouteIdx = indexSrc.indexOf("'/v1/api/docs'");
  const postmanRouteIdx = indexSrc.indexOf("'/v1/api/postman.json'");
  check('the openapi.json route is declared, and BEFORE the auth check', openApiRouteIdx > -1 && openApiRouteIdx < authCheckIdx);
  check('the docs route is declared, and BEFORE the auth check', docsRouteIdx > -1 && docsRouteIdx < authCheckIdx);
  check('the postman.json route is declared, and BEFORE the auth check', postmanRouteIdx > -1 && postmanRouteIdx < authCheckIdx);
}

// =======================================================================
// Correct imports and live (not stale-file) generation
// =======================================================================
{
  check('buildOpenApiSpec/buildApiDocsHtml are imported from the dissociated docs module', indexSrc.includes("import { buildOpenApiSpec, buildApiDocsHtml } from './lib/api-docs.js'"));
  check('buildPostmanExports is imported from the dedicated export module', indexSrc.includes("import { buildPostmanExports } from './lib/postman-export.js'"));
  check('VERSION is imported and threaded through to the spec builder, not hardcoded separately', indexSrc.includes("import { VERSION } from './version.js'") && indexSrc.includes('buildOpenApiSpec(VERSION)'));
  check('the HTML docs route calls buildApiDocsHtml live at request time, mirroring es-adserving\u2019s own live /docs route rather than serving a static file', indexSrc.includes('buildApiDocsHtml(VERSION)'));
}

// =======================================================================
// Response shapes are correct — the openapi/postman routes return the
// real spec/collection, not this app's own {data, meta} envelope
// (an external-standard document should never be wrapped)
// =======================================================================
{
  const spec = buildOpenApiSpec('1.8.0');
  check('buildOpenApiSpec produces a real, directly-serializable OpenAPI document (no app-specific envelope)', spec.openapi === '3.0.3' && spec.info && spec.paths);

  const html = buildApiDocsHtml('1.8.0');
  check('buildApiDocsHtml produces real standalone HTML, not JSON', html.startsWith('<!DOCTYPE html>'));

  const { collection } = buildPostmanExports(spec);
  check('buildPostmanExports produces a real, directly-importable Postman collection (no app-specific envelope)', collection.info && collection.info.schema.includes('postman') && Array.isArray(collection.item));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
