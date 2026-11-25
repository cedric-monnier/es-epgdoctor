// Static confirmation that index.js genuinely wires the OAuth
// integration routes correctly: the two internal-only adapter
// endpoints (/internal/oauth/mcp/resolve, /status), the public RFC
// 9728 discovery endpoint, and — critically — that POST /mcp now
// resolves auth via resolveMcpAuth (the dual-token resolver), not the
// old single-token resolveApiKeyAuth directly. A routing mistake here
// (e.g. /mcp silently reverting to the old resolver) would quietly
// break OAuth-issued JWTs while every existing test built against
// mock auth objects would keep passing — worth a dedicated static
// check, same convention as the other wiring tests in this suite.

import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// =======================================================================
// /mcp uses the dual-token resolver, not the old single-token one
// =======================================================================
{
  check('resolveMcpAuth is imported from the dedicated dual-token module', indexSrc.includes("import { resolveMcpAuth } from './lib/mcp-auth.js'"));
  const mcpBlockStart = indexSrc.indexOf("pathname === '/mcp' && request.method === 'POST'");
  const mcpBlockEnd = indexSrc.indexOf('\n    }\n\n', mcpBlockStart);
  const mcpBlock = indexSrc.slice(mcpBlockStart, mcpBlockEnd > -1 ? mcpBlockEnd : mcpBlockStart + 2500);
  check('POST /mcp genuinely calls resolveMcpAuth, not resolveApiKeyAuth directly \u2014 the actual point where OAuth-issued JWTs become acceptable here', mcpBlock.includes('resolveMcpAuth(request, env, ctx)'));
  check('POST /mcp still enforces the mcp access mode on whatever resolveMcpAuth returns, for either token kind', mcpBlock.includes("accessModes.includes('mcp')"));
}

// =======================================================================
// The two internal-only OAuth adapter routes
// =======================================================================
{
  check('handleOAuthMcpResolve/handleOAuthMcpStatus are imported from the dedicated adapter module', indexSrc.includes("import { handleOAuthMcpResolve, handleOAuthMcpStatus } from './routes/oauth-mcp-adapter.js'"));
  check('POST /internal/oauth/mcp/resolve is routed', indexSrc.includes("pathname === '/internal/oauth/mcp/resolve' && request.method === 'POST'"));
  check('POST /internal/oauth/mcp/status is routed', indexSrc.includes("pathname === '/internal/oauth/mcp/status' && request.method === 'POST'"));
}

// =======================================================================
// The public RFC 9728 discovery endpoint
// =======================================================================
{
  check('GET /.well-known/oauth-protected-resource is routed', indexSrc.includes("pathname === '/.well-known/oauth-protected-resource' && request.method === 'GET'"));
  const discoveryBlockStart = indexSrc.indexOf("pathname === '/.well-known/oauth-protected-resource'");
  const discoveryBlock = indexSrc.slice(discoveryBlockStart, discoveryBlockStart + 700);
  check('the discovery response advertises authorization_servers, the actual field a conformant MCP client looks for', discoveryBlock.includes('authorization_servers'));
  check('the discovery response is built from configured env values (MCP_RESOURCE_URL/OAUTH_ISSUER_URL), never a hardcoded URL that would silently go stale on a domain change', discoveryBlock.includes('env.MCP_RESOURCE_URL') && discoveryBlock.includes('env.OAUTH_ISSUER_URL'));
  check('an unconfigured deployment (no OAuth env vars set yet) degrades to a clear 503 rather than advertising a broken/empty authorization_servers list', discoveryBlock.includes('503'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
