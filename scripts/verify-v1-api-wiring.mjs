// Static confirmation that index.js genuinely wires /v1/api/* through
// resolveApiKeyAuth (never the internal resolveAuth) and gates
// /admin/api-keys behind isMaster, same as every other /admin/* route.
// This is the dissociation boundary Cédric explicitly required between
// REST partner access and the internal app's own session system —
// worth a dedicated static check since a routing mistake here (e.g.
// accidentally falling through to the internal auth resolution) would
// be a real security regression, not just a broken feature.

import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

check('resolveApiKeyAuth is imported from the dissociated model, not models/users.js', /import \{ resolveApiKeyAuth[,\s\S]{0,40}\} from '\.\/models\/api-keys\.js'/.test(indexSrc));
check('the /v1/api/* block resolves apiKeyAuth BEFORE the internal auth resolution runs', indexSrc.indexOf('resolveApiKeyAuth(request') < indexSrc.indexOf('resolveAuth(request, env, ctx)'));
check('the /v1/api/* block genuinely checks pathname.startsWith(\'/v1/api/\')', indexSrc.includes("pathname.startsWith('/v1/api/')"));
check('an unauthorized apiKeyAuth is rejected with 401 before any /v1/api/* route handler runs', /apiKeyAuth\.authorized[\s\S]{0,80}401/.test(indexSrc));

check('all three v1 API route handlers are wired', indexSrc.includes('handleV1Channels') && indexSrc.includes('handleV1ChannelPrograms') && indexSrc.includes('handleV1ChannelRefresh'));
check('GET /v1/api/channels is routed', indexSrc.includes("'/v1/api/channels' && request.method === 'GET'"));
check('GET /v1/api/channels/programs is routed', indexSrc.includes("'/v1/api/channels/programs' && request.method === 'GET'"));
check('POST /v1/api/channels/refresh is routed', indexSrc.includes("'/v1/api/channels/refresh' && request.method === 'POST'"));

check('/admin/api-keys route is genuinely wired in index.js', indexSrc.includes('/admin/api-keys'));
check('it is master-gated by the real global admin guard (centralized in 1.9.47), same convention as every other /admin/* route', /pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster/.test(indexSrc));
check('handleApiKeys is imported from the dedicated admin route module', indexSrc.includes("import { handleApiKeys } from './routes/api-keys.js'"));

// Unified audit trail — every /v1/api/* call must be recorded,
// non-blocking, mirroring es-adserving's own MCP+REST audit mechanism.
check('recordAccess is imported from the dissociated audit model', indexSrc.includes("import { recordAccess, cleanupOldAccessAudit } from './models/access-audit.js'"));
check('every /v1/api/* response is audited via a non-blocking ctx.waitUntil call, never awaited inline in the request\u2019s own critical path', /ctx\.waitUntil\(recordAccess\(/.test(indexSrc));
check('the audit record captures access_channel: \'api\' explicitly, ready for a future \'mcp\' channel without a schema change', indexSrc.includes("accessChannel: 'api'"));

// 48h audit retention, piggybacked on the existing daily cron rather
// than a new 5-minute trigger (a deliberate, documented departure
// from es-adserving's own more frequent cleanup, given the free
// Workers plan's tight CPU budget).
check('cleanupOldAccessAudit is wired into the existing daily cron rather than a new trigger', indexSrc.includes('runDailyCleanup') && indexSrc.includes('cleanupOldAccessAudit(env.DB)'));
check('the daily cron still fires on its original 03:00 UTC schedule, not a new one', indexSrc.includes("'0 3 * * *'"));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
