// Static confirmation that index.js genuinely wires /mcp through
// resolveApiKeyAuth AND checks the 'mcp' access mode specifically —
// not just "authorized", which would let an api-mode-only key
// through and defeat the entire point of the dissociated key system.
// A routing mistake here would be a real security/design regression,
// not just a broken feature — worth the same dedicated static check
// as /v1/api/*'s own wiring test.

import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// =======================================================================
// Correct route, correct import, correct mode check
// =======================================================================
{
  check('handleMcpMessage is imported from the real MCP server module', indexSrc.includes("import { handleMcpMessage } from './lib/mcp-server.js'"));
  check('POST /mcp is routed', indexSrc.includes("pathname === '/mcp' && request.method === 'POST'"));

  const mcpBlockStart = indexSrc.indexOf("pathname === '/mcp'");
  const mcpBlockEnd = indexSrc.indexOf('\n    }\n\n', mcpBlockStart);
  const mcpBlock = indexSrc.slice(mcpBlockStart, mcpBlockEnd > -1 ? mcpBlockEnd : mcpBlockStart + 2000);

  check('the /mcp handler genuinely checks accessModes.includes(\'mcp\') — not just apiKeyAuth.authorized, which alone would let an api-only key through', mcpBlock.includes("accessModes.includes('mcp')"));
  check('an unauthorized or wrong-mode request is rejected with a real JSON-RPC-shaped error (jsonrpc:2.0), not this app\u2019s own {data} REST envelope — /mcp speaks JSON-RPC even for auth failures', mcpBlock.includes("jsonrpc: '2.0'") && mcpBlock.includes('401'));
  check('malformed JSON in the request body is handled explicitly (parse error), not left to throw uncaught', mcpBlock.includes('-32700'));
  check('a JSON-RPC notification (handleMcpMessage returning null) gets a 202 with no body, not a JSON null response', mcpBlock.includes('202') && mcpBlock.includes('mcpResponse === null'));
}

// =======================================================================
// Unified audit trail — /mcp calls are logged with access_channel:'mcp',
// distinct from /v1/api/*'s own 'api' channel, non-blocking
// =======================================================================
{
  const mcpBlockStart = indexSrc.indexOf("pathname === '/mcp'");
  const mcpBlockEnd = indexSrc.indexOf('\n    }\n\n', mcpBlockStart);
  const mcpBlock = indexSrc.slice(mcpBlockStart, mcpBlockEnd > -1 ? mcpBlockEnd : mcpBlockStart + 2000);

  check('the /mcp block records access with accessChannel: \'mcp\' explicitly', mcpBlock.includes("accessChannel: 'mcp'"));
  check('the audit write is non-blocking (ctx.waitUntil), same convention as /v1/api/*\u2019s own audit call', /ctx\.waitUntil\(recordAccess\(/.test(mcpBlock));
  check('the tool name is folded into the logged endpoint for tools/call — otherwise every audit row would just read a generic "/mcp" with no way to tell which tool was actually invoked', mcpBlock.includes("'/mcp:tools/call:'"));
}

// =======================================================================
// KNOWN_ACCESS_MODES genuinely includes 'mcp' now — the UI's disabled
// checkbox claim ("(bientôt)") would otherwise be false advertising
// once this route exists
// =======================================================================
{
  const apiKeysSrc = readFileSync(new URL('../src/models/api-keys.js', import.meta.url), 'utf8');
  check('KNOWN_ACCESS_MODES genuinely includes both api and mcp now that a real MCP consumer exists', apiKeysSrc.includes("['api', 'mcp']"));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
