// The real MCP server (lib/mcp-server.js) — Cédric's explicit request
// to actually build MCP for es-epgdoctor, not just prepare for it.
// Tests the JSON-RPC protocol handling (initialize, notifications,
// tools/list, tools/call), the tool catalogue mirroring the real REST
// operations (see API_ENDPOINTS in lib/api-docs.js for the current
// count — checked dynamically below against MCP_TOOLS.length rather
// than a hardcoded number, so this file never needs updating just
// because a new tool was added), and — the whole point of the
// dissociated key system — that an api-mode-only key is denied on MCP
// tool calls even with every scope granted, and vice versa.

import { handleMcpMessage, MCP_TOOLS } from '../src/lib/mcp-server.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeEnv({ sources = [], programRows = [], iabTagRows = [], monetizationRows = [], adLoadDailyRows = [], broadpeakToken } = {}) {
  const kvStore = new Map();
  kvStore.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) kvStore.set(`source:${s.id}`, JSON.stringify(s));
  return {
    EPGDOCTOR_USERS: {
      async get(k) { return kvStore.has(k) ? kvStore.get(k) : null; },
      async put(k, v) { kvStore.set(k, v); },
    },
    ...(broadpeakToken ? { BROADPEAK_TOKEN: broadpeakToken } : {}),
    DB: {
      prepare(sql) {
        const isProgramsSelect = /SELECT title, subtitle, description, category/i.test(sql);
        // The exact query getContentIabTagsForTitles (models/content-iab-tags.js)
        // issues — this is the query the missing-import bug never even
        // reached, since the ReferenceError fired before any query ran.
        const isIabTagsSelect = /SELECT title, iab_tags FROM content_iab_tags WHERE channel_id = \?/i.test(sql);
        const isMonetizationDaily = /FROM monetization_daily WHERE channel_id = \?/i.test(sql) && !/SELECT DISTINCT/i.test(sql);
        const isMonetizationPlatforms = /SELECT DISTINCT platform FROM monetization_daily/i.test(sql);
        const isAdLoadDaily = /FROM ad_load_daily WHERE channel_id = \?/i.test(sql);
        const hasPlatformFilter = /AND platform = \?/.test(sql);
        return {
          bind(...args) {
            return {
              async all() {
                if (isProgramsSelect) return { results: programRows };
                if (isIabTagsSelect) {
                  const [channelId, ...titles] = args;
                  return { results: iabTagRows.filter((r) => r.channel_id === channelId && titles.includes(r.title)) };
                }
                if (isMonetizationDaily) {
                  const [channelId, platform] = args;
                  let results = monetizationRows.filter((r) => r.channel_id === channelId);
                  if (hasPlatformFilter && platform) results = results.filter((r) => r.platform === platform);
                  return { results };
                }
                if (isMonetizationPlatforms) {
                  const [channelId] = args;
                  const platforms = [...new Set(monetizationRows.filter((r) => r.channel_id === channelId).map((r) => r.platform))].sort();
                  return { results: platforms.map((platform) => ({ platform })) };
                }
                if (isAdLoadDaily) {
                  const [channelId] = args;
                  return { results: adLoadDailyRows.filter((r) => r.channel_id === channelId) };
                }
                return { results: [] };
              },
              async run() { return {}; },
            };
          },
        };
      },
    },
  };
}

const mcpFullAuth = { authorized: true, scopes: ['channels:read', 'channels:write', 'quality:read', 'ad-load:read'], accessModes: ['mcp'] };
// Cédric, 2026-09-25: "refait au passge une analyse de ces apis et
// tools MCP pour verifier tout changement dans nos formats, appels et
// data" — this fixture is the actual regression guard for a real bug
// this audit uncovered: getContentIabTagsForTitles was called by
// get_channel_programs's handler but never imported in
// lib/mcp-server.js, which would throw a raw ReferenceError (a
// protocol-level crash, not a clean isError:true) for any MCP caller
// with content:read — and mcpFullAuth above never carried that scope,
// which is exactly why the bug went undetected until this audit.
const mcpFullAuthWithContent = { authorized: true, scopes: ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'content:read', 'monetization:read'], accessModes: ['mcp'] };
const mcpReadOnlyAuth = { authorized: true, scopes: ['channels:read'], accessModes: ['mcp'] };
const mcpNoScopesAuth = { authorized: true, scopes: [], accessModes: ['mcp'] };
const apiOnlyFullScopesAuth = { authorized: true, scopes: ['channels:read', 'channels:write', 'quality:read', 'ad-load:read', 'content:read', 'monetization:read'], accessModes: ['api'] }; // every scope, wrong mode

// =======================================================================
// Core JSON-RPC protocol methods
// =======================================================================
{
  const env = makeFakeEnv();
  const res = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, env, mcpFullAuth, '1.9.0');
  check('initialize returns a real protocol version', res.result.protocolVersion === '2024-11-05');
  check('initialize reports serverInfo with the real app name and threaded-through version', res.result.serverInfo.name === 'es-epgdoctor' && res.result.serverInfo.version === '1.9.0');
  check('initialize declares tools capability', res.result.capabilities.tools !== undefined);
}

{
  const env = makeFakeEnv();
  const res = await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, env, mcpFullAuth, '1.9.0');
  check('a notification (no id) returns null — no response body expected per the JSON-RPC/MCP spec', res === null);
}

{
  const env = makeFakeEnv();
  const res = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, env, mcpReadOnlyAuth, '1.9.0');
  check('tools/list returns every real tool, matching MCP_TOOLS exactly', res.result.tools.length === MCP_TOOLS.length);
  check('the new get_channel_monetization tool is genuinely present in the catalogue, not just added to REST', res.result.tools.some((t) => t.name === 'get_channel_monetization'));
  check('tools/list is NOT filtered by the caller\u2019s own scopes — a read-only key still sees the write tool listed', res.result.tools.some((t) => t.name === 'refresh_channel'));
  check('every tool carries a real inputSchema, not a placeholder', res.result.tools.every((t) => t.inputSchema && t.inputSchema.type === 'object'));
}

{
  const env = makeFakeEnv();
  const malformed1 = await handleMcpMessage({ notARealMessage: true }, env, mcpFullAuth, '1.9.0');
  check('a message missing jsonrpc/method -> a real JSON-RPC invalid-request error, not a throw', malformed1.error && malformed1.error.code === -32600);
  const malformed2 = await handleMcpMessage(null, env, mcpFullAuth, '1.9.0');
  check('a null message -> the same clean error, not a throw', malformed2.error && malformed2.error.code === -32600);
  const malformed3 = await handleMcpMessage([1, 2, 3], env, mcpFullAuth, '1.9.0');
  check('an array instead of an object -> the same clean error', malformed3.error && malformed3.error.code === -32600);
}

// =======================================================================
// tools/call — unknown tool
// =======================================================================
{
  const env = makeFakeEnv();
  const res = await handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'not_a_real_tool', arguments: {} } }, env, mcpFullAuth, '1.9.0');
  check('an unknown tool name -> a real JSON-RPC method-not-found error', res.error && res.error.code === -32601);
}

// =======================================================================
// The core dissociation test — the entire reason this system exists.
// A key with EVERY scope but the wrong access mode must be denied on
// every single tool, and a key with the right mode but no scopes must
// be denied too (scope AND mode are both independently required).
// =======================================================================
{
  const env = makeFakeEnv();
  for (const tool of MCP_TOOLS) {
    const args = tool.name === 'refresh_channel' ? { channel_id: 'x' }
      : tool.name === 'get_channel_programs' ? { channel_id: 'x', since: '2026-08-01T00:00:00.000Z', until: '2026-08-02T00:00:00.000Z' }
      : tool.name === 'get_channel_quality' ? { channel_id: 'x', range: '90d' }
      : tool.name === 'get_channel_heatmap' || tool.name === 'get_channel_ad_fill_rate' ? { channel_id: 'x', week_start: '2026-08-17' }
      : { channel_id: 'x' };

    const wrongModeRes = await handleMcpMessage({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: tool.name, arguments: args } }, env, apiOnlyFullScopesAuth, '1.9.0');
    check(`an api-mode-only key (even with EVERY scope granted) is denied calling MCP tool "${tool.name}" — the actual dissociation enforcement`, wrongModeRes.result.isError === true);
  }
}

{
  const env = makeFakeEnv();
  const res = await handleMcpMessage({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'list_channels', arguments: {} } }, env, mcpNoScopesAuth, '1.9.0');
  check('a real mcp-mode key with NO scopes granted is still denied — scope and mode are both independently required', res.result.isError === true);
}

// =======================================================================
// Real tool execution — a properly-scoped, properly-moded key gets
// real results from the same underlying functions the REST routes use
// =======================================================================
{
  const testSource = { id: 'kv1', url: 'https://x.test/feed.xml', name: 'Test Ch', provider: 'OKAST', channelId: 'chan1', logoUrl: null, format: 'xmltv', lastCheckedAt: '2026-08-24T10:00:00.000Z', hasErrors: false };
  const env = makeFakeEnv({ sources: [testSource] });
  const res = await handleMcpMessage({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'list_channels', arguments: {} } }, env, mcpFullAuth, '1.9.0');
  check('a real, properly-authorized tool call succeeds', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('the tool result contains real channel data, correctly field-narrowed (no internal id/url leaked)', parsed.channels[0].channel_id === 'chan1' && !('id' in parsed.channels[0]) && !('url' in parsed.channels[0]));
}

{
  const programRows = [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '[]', image_url: 'https://example.test/show-a.png' }];
  const env = makeFakeEnv({ programRows });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'get_channel_programs', arguments: { channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' } } },
    env, mcpFullAuth, '1.9.0'
  );
  check('get_channel_programs succeeds with real data', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('real program data comes back, correctly shaped', parsed.programs[0].title === 'Show A');
  // Cédric, 2026-09-07: "as tu ajouté aussi dans le MCP?" — genuinely
  // missed the first time (1.9.31), since this MCP surface has its
  // own separate duplicate toPublicProgram rather than importing
  // routes/v1-api.js's own one.
  check('image_url is genuinely exposed here too, not just in the REST route', parsed.programs[0].image_url === 'https://example.test/show-a.png');
}

{
  // Tool-level validation errors surface as isError:true text, never
  // as a thrown exception out of handleMcpMessage itself.
  const env = makeFakeEnv();
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'get_channel_programs', arguments: { channel_id: 'chan1', since: 'not-a-date', until: '2026-08-25T00:00:00.000Z' } } },
    env, mcpFullAuth, '1.9.0'
  );
  check('a real validation failure inside a tool -> isError:true with a real message, not a protocol-level crash', res.result.isError === true && res.result.content[0].text.includes('ISO 8601'));
}

// =======================================================================
// Regression: the real missing-import bug this audit found.
// get_channel_programs's handler calls getContentIabTagsForTitles when
// the caller has content:read (mcp mode) — before this fix, that
// function was never imported in lib/mcp-server.js at all, so this
// exact call path threw a raw ReferenceError instead of a clean
// isError:true. mcpFullAuth (used everywhere above) never carried
// content:read, which is precisely why this went undetected until now.
// =======================================================================
{
  const programRows = [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '[]', image_url: null }];
  const iabTagRows = [{ channel_id: 'chan1', title: 'Show A', iab_tags: JSON.stringify([{ code: '647', label: 'Drama' }]) }];
  const env = makeFakeEnv({ programRows, iabTagRows });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'get_channel_programs', arguments: { channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' } } },
    env, mcpFullAuthWithContent, '1.9.0'
  );
  check('get_channel_programs with content:read genuinely calls getContentIabTagsForTitles without throwing — the real fix for the missing-import bug this audit found', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('the real IAB tags for the title come back correctly, proving the call path actually executed (not just avoided crashing)', Array.isArray(parsed.programs[0].iab_tags) && parsed.programs[0].iab_tags[0].code === '647');
}

{
  // Control case: without content:read, the same tool still succeeds
  // and simply omits the enrichment — channels:read alone remains the
  // real gate on program access itself.
  const programRows = [{ title: 'Show A', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '[]', image_url: null }];
  const env = makeFakeEnv({ programRows, iabTagRows: [{ channel_id: 'chan1', title: 'Show A', iab_tags: '[]' }] });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'get_channel_programs', arguments: { channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' } } },
    env, mcpFullAuth, '1.9.0'
  );
  const parsed = JSON.parse(res.result.content[0].text);
  check('without content:read, get_channel_programs still succeeds and simply never attaches iab_tags at all', res.result.isError === false && !('iab_tags' in parsed.programs[0]));
}

// =======================================================================
// channel_uuid — Cédric, 2026-08-25: "je veux modifier l'api pour que
// cela soit basé sur l'uuid, sa persistance est garantie". Applied to
// REST at the time but genuinely never carried over to this MCP
// surface until this audit — every channel-scoped tool must now
// accept channel_uuid as a real alternative to channel_id.
// =======================================================================
{
  const testSource = { id: 'real-uuid-1', url: 'https://x.test/feed.xml', name: 'Test Ch', provider: 'OKAST', channelId: 'chan1', logoUrl: null, format: 'xmltv', lastCheckedAt: '2026-08-24T10:00:00.000Z', hasErrors: false };
  const env = makeFakeEnv({ sources: [testSource] });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'get_channel_quality', arguments: { channel_uuid: 'real-uuid-1', range: '90d' } } },
    env, mcpFullAuth, '1.9.0'
  );
  check('get_channel_quality genuinely resolves a real channel_uuid to its channel_id, not just channel_id directly', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('the resolved real channel_id (not the uuid) is what’s echoed back in the tool result', parsed.channel_id === 'chan1');
}

{
  const env = makeFakeEnv({ sources: [{ id: 'real-uuid-1', channelId: 'chan1' }] });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'get_channel_quality', arguments: { channel_uuid: 'totally-unknown-uuid', range: '90d' } } },
    env, mcpFullAuth, '1.9.0'
  );
  check('an unknown channel_uuid -> a real isError:true, not a crash or a silently empty success', res.result.isError === true);
}

{
  // Every channel-scoped tool must accept channel_uuid, not just the
  // one spot-checked above — checked dynamically across MCP_TOOLS
  // itself so a future tool that forgets this convention fails here
  // rather than shipping unnoticed.
  const channelScopedTools = MCP_TOOLS.filter((t) => t.inputSchema.properties && 'channel_id' in t.inputSchema.properties);
  for (const tool of channelScopedTools) {
    check(`"${tool.name}" declares channel_uuid as a real alternative input, not just channel_id`, 'channel_uuid' in tool.inputSchema.properties);
    check(`"${tool.name}" no longer hard-requires channel_id (channel_uuid must be a genuine alternative)`, !tool.inputSchema.required.includes('channel_id'));
  }
}

// =======================================================================
// get_channel_monetization — the new tool this segment's request
// ("exposer en lecture les nouvelles données de monetisation") adds.
// Real revenue data, distinct from get_channel_ad_load's structural
// avail inventory.
// =======================================================================
{
  const monetizationRows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 100, impressions: 90, gross_revenue: 12.5, operating_cost: 2.5, net_revenue: 10, device_type: 'CTV' },
  ];
  const env = makeFakeEnv({ monetizationRows });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 24, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
    env, mcpFullAuthWithContent, '1.9.0'
  );
  check('get_channel_monetization succeeds with real data', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('real computed stats come back, correctly shaped', parsed.stats && parsed.stats.totals.net_revenue === 10);
  check('platform defaults to "all" when not supplied', parsed.platform === 'all');
  check('platforms lists the real distinct platforms actually imported for the channel', JSON.stringify(parsed.platforms) === JSON.stringify(['rakuten']));
  check('platform_labels is the real shared label map, not a placeholder', parsed.platform_labels && parsed.platform_labels.rakuten);
}

{
  // A channel with no imported revenue at all is a valid, common
  // state — stats: null, never an error.
  const env = makeFakeEnv({ monetizationRows: [] });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
    env, mcpFullAuthWithContent, '1.9.0'
  );
  check('a channel with no imported monetization rows still succeeds', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('stats is honestly null, never a fabricated empty object', parsed.stats === null);
}

{
  // A key with mcp mode but missing monetization:read is denied, same
  // dissociation enforcement as every other scoped tool.
  const noMonetizationAuth = { authorized: true, scopes: ['channels:read', 'content:read'], accessModes: ['mcp'] };
  const env = makeFakeEnv({ monetizationRows: [] });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 26, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
    env, noMonetizationAuth, '1.9.0'
  );
  check('an mcp-mode key without monetization:read is denied get_channel_monetization, even with other scopes granted', res.result.isError === true);
}

// =======================================================================
// ssai_totals / ssai_configured / ssai_warning on get_channel_monetization
// and get_channel_ad_load — Cédric, 2026-09-25, right after confirming
// the Broadpeak SSAI integration works in production: "il faut du coup
// revoir MCP et api pour prendre en compte cela et retourner des infos
// differentes selon les demandes." Same shared fetchSsaiCrossReference
// (lib/broadpeak.js) REST already exercises — here just confirming the
// MCP mirror threads the exact same three fields through, not a
// separate/divergent implementation.
// =======================================================================
{
  const monetizationRows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 100, impressions: 90, gross_revenue: 12.5, operating_cost: 2.5, net_revenue: 10, device_type: 'CTV' },
  ];
  const sources = [{ id: 'src1', channelId: 'chan1', broadpeakServiceId: 75008 }];
  const env = makeFakeEnv({ monetizationRows, sources, broadpeakToken: 'tok' });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ adInsertionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 30 }], adImpressionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 28 }] }),
    });
    const res = await handleMcpMessage(
      { jsonrpc: '2.0', id: 27, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
      env, mcpFullAuthWithContent, '1.9.0'
    );
    check('get_channel_monetization (MCP) succeeds with a configured Broadpeak channel', res.result.isError === false);
    const parsed = JSON.parse(res.result.content[0].text);
    check('ssai_configured true, real summed totals aligned to stats.period, no warning', parsed.ssai_configured === true && parsed.ssai_warning === null && parsed.ssai_totals.insertions === 30 && parsed.ssai_totals.impressions === 28);
    check('ssai_by_platform (additive, 2026-09-25) carries the single (legacy, unnamed) platform’s own matching totals', Array.isArray(parsed.ssai_by_platform) && parsed.ssai_by_platform.length === 1 && parsed.ssai_by_platform[0].platform === null && parsed.ssai_by_platform[0].totals.insertions === 30);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // Cédric, 2026-09-25, right after shipping the single-serviceId
  // version: "chaque chaine avec BPK est donc distribuable sur
  // plusieurs plateformes. j'ai des codes service ID differents dans ce
  // cas la" — a real multi-platform channel through the MCP mirror too.
  const monetizationRows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 100, impressions: 90, gross_revenue: 12.5, operating_cost: 2.5, net_revenue: 10, device_type: 'CTV' },
  ];
  const sources = [{ id: 'src-multi', channelId: 'chan1', broadpeakServices: [{ platform: 'Rakuten TV', serviceId: 111 }, { platform: 'Xiaomi TV+', serviceId: 222 }] }];
  const env = makeFakeEnv({ monetizationRows, sources, broadpeakToken: 'tok' });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('serviceIds=111')) {
        return { ok: true, json: async () => ({ adInsertionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 30 }], adImpressionsChart: [{ key: '2026-09-01T00:00:00.000Z', value: 28 }] }) };
      }
      return { ok: false, status: 503, text: async () => 'down' };
    };
    const res = await handleMcpMessage(
      { jsonrpc: '2.0', id: 271, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
      env, mcpFullAuthWithContent, '1.9.0'
    );
    const parsed = JSON.parse(res.result.content[0].text);
    check('multi-platform (MCP): ssai_totals sums only the platform that succeeded, warning names only the failed one', res.result.isError === false && parsed.ssai_totals.insertions === 30 && parsed.ssai_warning.includes('Xiaomi TV+'));
    check('multi-platform (MCP): ssai_by_platform reports both platforms individually', parsed.ssai_by_platform.length === 2 && parsed.ssai_by_platform.find((p) => p.platform === 'Rakuten TV').totals.insertions === 30 && parsed.ssai_by_platform.find((p) => p.platform === 'Xiaomi TV+').totals === null);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // No broadpeakServiceId on the source -> not configured, same as REST.
  const monetizationRows = [
    { channel_id: 'chan1', platform: 'rakuten', report_date: '2026-09-01', currency: 'EUR', plays: 100, impressions: 90, gross_revenue: 12.5, operating_cost: 2.5, net_revenue: 10, device_type: 'CTV' },
  ];
  const sources = [{ id: 'src1', channelId: 'chan1', broadpeakServiceId: null }];
  const env = makeFakeEnv({ monetizationRows, sources });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 28, method: 'tools/call', params: { name: 'get_channel_monetization', arguments: { channel_id: 'chan1' } } },
    env, mcpFullAuthWithContent, '1.9.0'
  );
  const parsed = JSON.parse(res.result.content[0].text);
  check('get_channel_monetization (MCP) without a serviceId -> ssai_configured false, ssai_totals null', res.result.isError === false && parsed.ssai_configured === false && parsed.ssai_totals === null);
}

{
  const adLoadDailyRows = [{ channel_id: 'chan1', date: '2026-08-24', avails_number: 100, avails_duration_s: 13000 }];
  const sources = [{ id: 'src2', channelId: 'chan1', broadpeakServiceId: 75008 }];
  const env = makeFakeEnv({ adLoadDailyRows, sources, broadpeakToken: 'tok' });
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ adInsertionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 40 }], adImpressionsChart: [{ key: '2026-08-24T00:00:00.000Z', value: 37 }] }),
    });
    const res = await handleMcpMessage(
      { jsonrpc: '2.0', id: 29, method: 'tools/call', params: { name: 'get_channel_ad_load', arguments: { channel_id: 'chan1' } } },
      env, mcpFullAuth, '1.9.0'
    );
    check('get_channel_ad_load (MCP) succeeds with a configured Broadpeak channel', res.result.isError === false);
    const parsed = JSON.parse(res.result.content[0].text);
    check('real avail stats come back alongside real summed SSAI totals for the same period, no warning', parsed.stats !== null && parsed.ssai_configured === true && parsed.ssai_warning === null && parsed.ssai_totals.insertions === 40 && parsed.ssai_totals.impressions === 37);
    check('ssai_by_platform (additive, 2026-09-25) carries the single (legacy, unnamed) platform’s own matching totals', Array.isArray(parsed.ssai_by_platform) && parsed.ssai_by_platform.length === 1 && parsed.ssai_by_platform[0].platform === null && parsed.ssai_by_platform[0].totals.insertions === 40);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  // Configured but genuinely no avail data imported for this channel —
  // stats is null, so there's no period to cross-reference yet.
  const sources = [{ id: 'src3', channelId: 'chan1', broadpeakServiceId: 75008 }];
  const env = makeFakeEnv({ adLoadDailyRows: [], sources });
  const res = await handleMcpMessage(
    { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'get_channel_ad_load', arguments: { channel_id: 'chan1' } } },
    env, mcpFullAuth, '1.9.0'
  );
  check('get_channel_ad_load (MCP) succeeds even with no avail data at all', res.result.isError === false);
  const parsed = JSON.parse(res.result.content[0].text);
  check('configured but nothing to compare yet -> ssai_configured true, ssai_totals still null, no warning', parsed.stats === null && parsed.ssai_configured === true && parsed.ssai_totals === null && parsed.ssai_warning === null);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
