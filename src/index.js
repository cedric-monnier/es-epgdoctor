// index.js — Worker entry point. Routing only: every actual handler
// lives in routes/*.js, every KV/D1-backed model in models/*.js, every
// pure/stateless piece of logic in lib/*.js. New route? Add its
// handler module under routes/ and wire one branch here.

import { HTML_PAGE } from './frontend/index.js';
import { HELP_HTML } from './frontend/help.js';
import { VERSION } from './version.js';
import { buildOpenApiSpec, buildApiDocsHtml } from './lib/api-docs.js';
import { buildPostmanExports } from './lib/postman-export.js';
import { resolveAuth } from './models/users.js';
import { runRetentionCleanup } from './models/programs.js';
import { handleDoctor } from './routes/doctor.js';
import { handleListSources, handleUpdateSource, handleDeleteSource, handleMergeDuplicateSources } from './routes/sources.js';
import { handleUsers, handlePresence, handleMigrateChannelUuid } from './routes/users.js';
import { handleLogin, handleSendPasswordSetup, handleSetPassword, handleImpersonateUser } from './routes/auth.js';
import { handleAssetRoute } from './routes/assets.js';
import { configureOverlapTolerance, configureLoopClusterSplit } from './models/programs.js';
import { handleDiagnoseDisplayConsistency } from './routes/display-consistency.js';
import { handleDbStats, handleCleanupDuplicatePrograms, handleDiagnoseDuplicatePrograms, handleDiagnoseChannelIdentity, handleCollapseRedundantPrograms, handleCollapseDuplicateIdentitySlots, handleChannelHistory, handleChannelDna, handleChannelDnaTrend, handleChannelHeatmap, handleChannelRefresh, handleGetLatestEpgDate, handleGetLatestEpgDatesBatch, handleGetCronLog, refreshAllChannels } from './routes/programs.js';
import { handleChannelContent, handleChannelContentTitles, handleChannelContentTrend } from './routes/content.js';
import { handleImportAdLoad, handleGetAdLoad, handleImportAdLoadHourly, handleGetAdLoadHourly, handleImportAdLoadBreaks, handleGetAdLoadBreaks, handleImportAdLoadAuto, handleOkastAdBreaksSync, handleImportAsRun, handleDeleteAdLoad, handleGetAdFillRateHeatmap, handleGetAdEpgCrossRef } from './routes/adload.js';
import { handleImportMonetization, handleGetMonetization, handleDeleteMonetization, handleGetSsaiHeatmap } from './routes/monetization.js';
import { checkEpgRunwayAndAlert } from './lib/epg-runway-alert.js';
import { notifyRefreshFailures, slackCronFailed } from './lib/slack.js';
import { runWatchdog } from './lib/watchdog.js';
import { runDigest } from './lib/digest.js';
import { runStreamProbe } from './lib/stream-probe.js';
import { runOkastAdBreaksSync } from './lib/okast-adbreaks.js';
import { json, corsHeaders } from './lib/http.js';
import { startCronRun, completeCronRun, failCronRun, getCronLog } from './lib/cron-log.js';
import { resolveApiKeyAuth, KNOWN_SCOPES } from './models/api-keys.js';
import { recordAccess, cleanupOldAccessAudit } from './models/access-audit.js';
import { handleChannelStreamSessionSave, handleChannelStreamSessions, handleChannelStreamScte } from './routes/stream.js';
import { pruneOldStreamSessions } from './models/stream-sessions.js';
import { pruneOldStreamScteEvents } from './models/stream-scte-events.js';
import { handleApiKeys } from './routes/api-keys.js';
import { handleListContentIabTags, handleAutoMapContentIabTags, handleSetContentIabTags, handleSetContentIabTagsBulk } from './routes/content-iab-tags.js';
import { handleListKeywordRules, handleAddKeywordRule, handleDeleteKeywordRule } from './routes/iab-keyword-rules.js';
import { handleV1Channels, handleV1ChannelPrograms, handleV1ChannelRefresh, handleV1ChannelQuality, handleV1ChannelHeatmap, handleV1ChannelAdLoad, handleV1ChannelAdFillRate, handleV1ChannelMonetization, handleV1ChannelSsaiHeatmap, handleV1ChannelContext } from './routes/v1-api.js';
import { handleMcpMessage } from './lib/mcp-server.js';
import { handleImageProxy } from './lib/image-proxy.js';
import { resolveMcpAuth } from './lib/mcp-auth.js';
import { handleOAuthMcpResolve, handleOAuthMcpStatus } from './routes/oauth-mcp-adapter.js';

export default {
  async fetch(request, env, ctx) {
    configureOverlapTolerance(env);
    configureLoopClusterSplit(env);
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders() });
    }

    if (pathname === '/' && request.method === 'GET') {
      return new Response(HTML_PAGE, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    // Cédric, 2026-08-25: "ajoute dans le header un bouton avec une
    // icone help, qui amene sur une page d'aide complete qui decrit
    // le systeme et presente les pages et composants." Public — same
    // posture as /v1/api/docs just below: documentation shouldn't
    // require a session to read.
    if (pathname === '/help' && request.method === 'GET') {
      return new Response(HELP_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    // PWA shell assets — public, no auth needed.
    const assetResponse = handleAssetRoute(pathname, request.method);
    if (assetResponse) return assetResponse;

    // /v1/api/* — the partner-facing REST API, a separate versioned
    // namespace with its OWN auth resolution (resolveApiKeyAuth,
    // models/api-keys.js). Deliberately dissociated from the internal
    // session/DOCTOR_KEY system resolved below for every other
    // route — a valid internal session token never works here, and a
    // partner API key never works below. This split exists so a
    // future MCP layer, built on top of this REST API, can introduce
    // its own third, independent token system without any of the
    // three ever being conflated (Cédric's explicit request).
    // 1.10.81 : relais d'images des cartes MCP Apps. Public (un <img> ne peut pas envoyer d'en-tête) mais protégé par
    // signature HMAC : seules les URLs mises par l'application dans une carte sont servies (lib/image-proxy.js).
    if (pathname === '/img') return handleImageProxy(request, env, url);

    if (pathname.startsWith('/v1/api/')) {
      // Public documentation surface — no API key required, so a
      // prospective partner can read the docs (and grab the OpenAPI
      // spec / Postman collection) before they even have a key.
      // Mirrors es-adserving's own live /v1/api/docs route, which
      // calls its doc-builder directly at request time rather than
      // serving a static file — same here: buildOpenApiSpec/
      // buildApiDocsHtml always reflect the currently deployed
      // VERSION, never a stale generated artifact.
      if (pathname === '/v1/api/openapi.json' && request.method === 'GET') {
        return json(buildOpenApiSpec(VERSION));
      }
      if (pathname === '/v1/api/docs' && request.method === 'GET') {
        return new Response(buildApiDocsHtml(VERSION), { headers: { 'Content-Type': 'text/html; charset=utf-8', ...corsHeaders() } });
      }
      if (pathname === '/v1/api/postman.json' && request.method === 'GET') {
        const { collection } = buildPostmanExports(buildOpenApiSpec(VERSION));
        return json(collection);
      }
      if (pathname === '/v1/api/postman-environment.json' && request.method === 'GET') {
        const { environment } = buildPostmanExports(buildOpenApiSpec(VERSION));
        return json(environment);
      }

      const apiKeyAuth = await resolveApiKeyAuth(request, env, ctx);
      if (!apiKeyAuth.authorized) {
        return json({ error: 'Clé API invalide, révoquée ou absente.' }, 401);
      }

      let response;
      if (pathname === '/v1/api/channels' && request.method === 'GET') {
        response = await handleV1Channels(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/programs' && request.method === 'GET') {
        response = await handleV1ChannelPrograms(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/refresh' && request.method === 'POST') {
        response = await handleV1ChannelRefresh(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/quality' && request.method === 'GET') {
        response = await handleV1ChannelQuality(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/heatmap' && request.method === 'GET') {
        response = await handleV1ChannelHeatmap(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/ad-load' && request.method === 'GET') {
        response = await handleV1ChannelAdLoad(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/ad-fill-rate' && request.method === 'GET') {
        response = await handleV1ChannelAdFillRate(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/monetization' && request.method === 'GET') {
        response = await handleV1ChannelMonetization(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/ssai-heatmap' && request.method === 'GET') {
        response = await handleV1ChannelSsaiHeatmap(request, env, url, apiKeyAuth);
      } else if (pathname === '/v1/api/channels/context' && request.method === 'GET') {
        response = await handleV1ChannelContext(request, env, url, apiKeyAuth);
      } else {
        response = json({ error: 'Not found' }, 404);
      }

      // Every /v1/api/* call is audited — success or failure — mirroring
      // es-adserving's own unified MCP+REST audit trail (access_channel
      // distinguishes the two once the MCP layer exists). Non-blocking
      // so logging can never slow down or break the actual response;
      // never logs the raw Authorization header, only the key's own id
      // and label (see models/access-audit.js's own header comment).
      //
      // query_string/if_none_match/etag/result_count (migration 0015)
      // — Cédric, 2026-08-25: "l'adserver appelle et recois des 304,
      // pourquoi?" / "je n'i pas ces infos. tu devrais ameliorer notre
      // section de log afin d'avoir acces a tout cela." if_none_match
      // comes straight off the real request header (available here
      // regardless of which handler ran); etag/result_count come off
      // the RESPONSE headers the handler itself set (X-Result-Count,
      // added to /channels/context's own 200 response) — reading them
      // here means no handler signature has to change just to report
      // its own audit fields.
      ctx.waitUntil(recordAccess(env.DB, {
        keyId: apiKeyAuth.keyId,
        keyLabel: apiKeyAuth.label,
        accessChannel: 'api',
        method: request.method,
        endpoint: pathname,
        statusCode: response.status,
        queryString: url.search || null,
        ifNoneMatch: request.headers.get('If-None-Match'),
        etag: response.headers.get('ETag'),
        resultCount: response.headers.get('X-Result-Count') != null ? Number(response.headers.get('X-Result-Count')) : null,
      }));

      return response;
    }

    // /mcp — the real MCP server, in-process (see lib/mcp-server.js's
    // own header for why no service binding is needed here — no
    // cross-Worker fetch happens anywhere in this path). Uses
    // resolveMcpAuth (lib/mcp-auth.js), which accepts EITHER our own
    // raw epgd_api_... Bearer token (delegating unchanged to
    // resolveApiKeyAuth, same as before) OR a signed at+jwt access
    // token issued by the shared OKAST OAuth server once a client has
    // completed that flow — verified entirely locally, no round trip
    // back to the OAuth server. Either way, the 'mcp' access mode is
    // still required — a key valid for REST but missing this mode is
    // denied here, exactly the dissociation Cédric asked for from the
    // start.
    if (pathname === '/mcp' && request.method === 'POST') {
      const apiKeyAuth = await resolveMcpAuth(request, env, ctx);
      if (!apiKeyAuth.authorized || !Array.isArray(apiKeyAuth.accessModes) || !apiKeyAuth.accessModes.includes('mcp')) {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Clé API invalide, révoquée, absente, ou sans le mode MCP.' } }, 401);
      }

      let message;
      try {
        message = await request.json();
      } catch {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } }, 400);
      }

      const mcpResponse = await handleMcpMessage(message, env, apiKeyAuth, VERSION);

      // Same unified audit trail as /v1/api/*, this time with
      // access_channel:'mcp' — the column has been ready for this
      // since 1.7.41; this is simply the first real traffic to
      // populate it. Every JSON-RPC request goes through the SAME
      // physical /mcp endpoint, so the actual method (and tool name,
      // for tools/call) is folded into the logged endpoint string —
      // otherwise every row in the audit would just read "/mcp" with
      // no way to tell initialize apart from a real tool invocation.
      const auditEndpoint = message && message.method === 'tools/call' && message.params?.name
        ? '/mcp:tools/call:' + message.params.name
        : '/mcp' + (message && message.method ? ':' + message.method : '');
      ctx.waitUntil(recordAccess(env.DB, {
        keyId: apiKeyAuth.keyId,
        keyLabel: apiKeyAuth.label,
        accessChannel: 'mcp',
        method: 'POST',
        endpoint: auditEndpoint,
        statusCode: mcpResponse ? 200 : 202,
      }));

      if (mcpResponse === null) {
        // a notification — no response body at all, per the JSON-RPC/MCP spec
        return new Response(null, { status: 202, headers: corsHeaders() });
      }
      return json(mcpResponse);
    }

    // The two internal-only endpoints the shared OKAST OAuth server
    // calls (via a Cloudflare service binding, never publicly) to
    // resolve and re-verify our own partner API keys — see
    // routes/oauth-mcp-adapter.js's own header and
    // brief-epgdoctor-oauth-integration.md for the full contract.
    // Protected entirely by the signed X-OKAST-OAuth-Assertion header
    // checked inside each handler — there is no separate shared
    // secret guarding these routes at the routing layer itself.
    if (pathname === '/internal/oauth/mcp/resolve' && request.method === 'POST') {
      return handleOAuthMcpResolve(request, env);
    }
    if (pathname === '/internal/oauth/mcp/status' && request.method === 'POST') {
      return handleOAuthMcpStatus(request, env);
    }

    // RFC 9728 Protected Resource Metadata — lets a conformant MCP
    // client (Claude Desktop's own custom-connector flow, for one)
    // discover the shared OAuth server automatically instead of
    // requiring a manually-pasted Bearer token. Public, no auth
    // required — this is discovery metadata, not a credential.
    if (pathname === '/.well-known/oauth-protected-resource' && request.method === 'GET') {
      const resource = String(env.MCP_RESOURCE_URL || '').replace(/\/$/, '');
      const issuer = String(env.OAUTH_ISSUER_URL || '').replace(/\/$/, '');
      if (!resource || !issuer) {
        return json({ error: 'MCP OAuth resource discovery is not configured on this deployment.' }, 503);
      }
      return json({
        resource,
        authorization_servers: [issuer],
        scopes_supported: KNOWN_SCOPES,
        bearer_methods_supported: ['header'],
      });
    }

    // Cédric, 2026-09-04: "il faut que l'utilisateur entre son email
    // et son mot de passe, pas uniquement une clé comme maintenant,
    // c'est pas tres secure." Genuinely public — by definition,
    // neither of these can require the bearer token every route below
    // this point requires, since that's exactly what they exist to
    // obtain (or, for /set-password, what they exist to let someone
    // choose their own password before ever having one). See
    // routes/auth.js's own top comment.
    if (pathname === '/login' && request.method === 'POST') {
      return handleLogin(request, env, ctx);
    }
    if (pathname === '/set-password' && request.method === 'POST') {
      return handleSetPassword(request, env, ctx);
    }

    // Every route below requires a valid bearer token — master key or an
    // active per-user token.
    const auth = await resolveAuth(request, env, ctx);

    if (pathname === '/whoami' && request.method === 'GET') {
      if (!auth.authorized) return json({ authorized: false }, 401);
      return json({ authorized: true, isMaster: auth.isMaster, name: auth.name, canAddChannels: auth.canAddChannels, isAdmin: auth.isAdmin === true });
    }

    if (!auth.authorized) {
      return json({ error: 'Non autorisé.' }, 401);
    }

    // Cédric, 2026-09-08: real code-analysis finding, not a bug report
    // — every single /admin/* route required its own individually
    // pasted `if (!auth.isMaster) return json(...)` guard (confirmed
    // by a real audit: 21+ real occurrences, all present, none
    // missing today). That's a genuine structural risk regardless of
    // today's clean state: one forgotten paste on a future admin
    // route would silently expose it, with no test or reviewer able
    // to catch it just by reading that route's own code in isolation.
    // A single real check here, covering every real /admin/* path
    // before any individual route is even reached, makes that class
    // of mistake structurally impossible rather than a matter of
    // remembering — every real route below this point has had its
    // own individual guard removed as this was added (confirmed empty
    // via a real end-to-end sweep of every real /admin/* path, not
    // just assumed from reading the code).
    // Un utilisateur admin garde l'accès aux outils de contenu (tags IAB et règles de
    // mots-clés) ; tout le reste de /admin/* (utilisateurs, clés API, maintenance) reste
    // réservé à la clé maître.
    const adminContentPath = pathname.startsWith('/admin/content-iab-tags') || pathname.startsWith('/admin/iab-keyword-rules');
    if (pathname.startsWith('/admin/') && !auth.isMaster && !(auth.isAdmin === true && adminContentPath)) {
      return json({ error: 'Réservé à la clé maître.' }, 403);
    }

    if (pathname === '/doctor' && request.method === 'POST') {
      return handleDoctor(request, env, auth);
    }

    if (pathname === '/sources' && request.method === 'GET') {
      return handleListSources(request, env, auth);
    }

    if (pathname === '/presence' && request.method === 'GET') {
      return handlePresence(request, env, auth);
    }

    if (pathname === '/channel-history' && request.method === 'GET') {
      return handleChannelHistory(request, env, url, auth);
    }

    if (pathname === '/channel-latest-epg-date' && request.method === 'GET') {
      return handleGetLatestEpgDate(request, env, url, auth);
    }

    if (pathname === '/channels-latest-epg-dates' && request.method === 'POST') {
      return handleGetLatestEpgDatesBatch(request, env, auth);
    }

    if (pathname === '/channel-dna' && request.method === 'GET') {
      return handleChannelDna(request, env, url, auth);
    }

    if (pathname === '/channel-dna-trend' && request.method === 'GET') {
      return handleChannelDnaTrend(request, env, url, auth);
    }

    if (pathname === '/channel-content' && request.method === 'GET') {
      return handleChannelContent(request, env, url, auth);
    }

    if (pathname === '/channel-content-titles' && request.method === 'GET') {
      return handleChannelContentTitles(request, env, url, auth);
    }

    if (pathname === '/channel-content-trend' && request.method === 'GET') {
      return handleChannelContentTrend(request, env, url, auth);
    }

    if (pathname === '/channel-heatmap' && request.method === 'GET') {
      return handleChannelHeatmap(request, env, url, auth);
    }

    if (pathname === '/channel-refresh' && request.method === 'POST') {
      return handleChannelRefresh(request, env, auth);
    }

    if (pathname === '/channel-stream-session' && request.method === 'POST') {
      return handleChannelStreamSessionSave(request, env, auth);
    }

    if (pathname === '/channel-stream-sessions' && request.method === 'GET') {
      return handleChannelStreamSessions(request, env, auth, url);
    }

    if (pathname === '/channel-stream-scte' && request.method === 'GET') {
      return handleChannelStreamScte(request, env, auth, url);
    }

    if (pathname === '/channel-ad-load' && request.method === 'POST') {
      return handleImportAdLoad(request, env, auth);
    }

    if (pathname === '/channel-ad-load' && request.method === 'GET') {
      return handleGetAdLoad(request, env, url, auth);
    }

    if (pathname === '/channel-ad-load-hourly' && request.method === 'POST') {
      return handleImportAdLoadHourly(request, env, auth);
    }

    if (pathname === '/channel-ad-load-hourly' && request.method === 'GET') {
      return handleGetAdLoadHourly(request, env, url, auth);
    }

    if (pathname === '/channel-ad-load-breaks' && request.method === 'POST') {
      return handleImportAdLoadBreaks(request, env, auth);
    }

    if (pathname === '/channel-ad-load-breaks' && request.method === 'GET') {
      return handleGetAdLoadBreaks(request, env, url, auth);
    }

    if (pathname === '/channel-ad-fill-heatmap' && request.method === 'GET') {
      return handleGetAdFillRateHeatmap(request, env, url, auth);
    }

    if (pathname === '/channel-ad-epg-crossref' && request.method === 'GET') {
      return handleGetAdEpgCrossRef(request, env, url, auth);
    }

    if (pathname === '/channel-asrun-import' && request.method === 'POST') {
      return handleImportAsRun(request, env, auth);
    }

    if (pathname === '/channel-ad-load-okast-sync' && request.method === 'POST') {
      return handleOkastAdBreaksSync(request, env, auth);
    }
    if (pathname === '/channel-ad-load-import' && request.method === 'POST') {
      return handleImportAdLoadAuto(request, env, auth);
    }

    if (pathname === '/channel-ad-load' && request.method === 'DELETE') {
      if (!auth.isMaster && auth.isAdmin !== true) return json({ error: 'Réservé aux administrateurs.' }, 403);
      return handleDeleteAdLoad(request, env, auth);
    }

    if (pathname === '/channel-monetization-import' && request.method === 'POST') {
      return handleImportMonetization(request, env, auth);
    }

    if (pathname === '/channel-monetization' && request.method === 'GET') {
      return handleGetMonetization(request, env, url, auth);
    }

    if (pathname === '/channel-monetization' && request.method === 'DELETE') {
      if (!auth.isMaster && auth.isAdmin !== true) return json({ error: 'Réservé aux administrateurs.' }, 403);
      return handleDeleteMonetization(request, env, auth);
    }

    if (pathname === '/channel-ssai-heatmap' && request.method === 'GET') {
      return handleGetSsaiHeatmap(request, env, url, auth);
    }

    if (pathname.startsWith('/sources/') && request.method === 'PATCH') {
      if (!auth.isMaster && auth.isAdmin !== true) return json({ error: 'Réservé aux administrateurs.' }, 403);
      return handleUpdateSource(request, env, pathname);
    }

    if (pathname.startsWith('/sources/') && request.method === 'DELETE') {
      if (!auth.isMaster && auth.isAdmin !== true) return json({ error: 'Réservé aux administrateurs.' }, 403);
      return handleDeleteSource(request, env, pathname);
    }

    if (pathname.match(/^\/admin\/users\/[^/]+\/send-password-setup$/) && request.method === 'POST') {
      return handleSendPasswordSetup(request, env, pathname);
    }

    if (pathname.match(/^\/admin\/users\/[^/]+\/impersonate$/) && request.method === 'POST') {
      return handleImpersonateUser(request, env, pathname, ctx);
    }

    if (pathname === '/admin/users' || pathname.startsWith('/admin/users/')) {
      return handleUsers(request, env, pathname, ctx);
    }

    if (pathname === '/admin/migrate-channel-uuid' && request.method === 'POST') {
      return handleMigrateChannelUuid(request, env, auth);
    }

    if (pathname === '/admin/merge-duplicate-sources' && request.method === 'POST') {
      return handleMergeDuplicateSources(request, env);
    }

    if (pathname === '/admin/db-stats' && request.method === 'GET') {
      return handleDbStats(request, env);
    }

    if (pathname === '/admin/cleanup-duplicate-programs' && request.method === 'POST') {
      return handleCleanupDuplicatePrograms(request, env);
    }

    if (pathname === '/admin/diagnose-duplicate-programs' && request.method === 'GET') {
      return handleDiagnoseDuplicatePrograms(request, env, url);
    }

    if (pathname === '/admin/diagnose-display-consistency' && request.method === 'GET') {
      return handleDiagnoseDisplayConsistency(request, env, url);
    }

    if (pathname === '/admin/diagnose-channel-identity' && request.method === 'GET') {
      return handleDiagnoseChannelIdentity(request, env, url);
    }

    if (pathname === '/admin/collapse-redundant-programs' && request.method === 'POST') {
      return handleCollapseRedundantPrograms(request, env);
    }

    if (pathname === '/admin/collapse-duplicate-identity-slots' && request.method === 'POST') {
      return handleCollapseDuplicateIdentitySlots(request, env);
    }

    if (pathname === '/admin/cron-log' && request.method === 'GET') {
      return handleGetCronLog(request, env, auth);
    }

    if (pathname.startsWith('/admin/api-keys')) {
      return handleApiKeys(request, env, pathname, url);
    }

    // Content-level IAB Content Taxonomy tagging (migrations/0010,
    // models/content-iab-tags.js) — Cédric's explicit request to
    // attach IAB tags to content, keyed by title, to enrich the
    // context passed to the real Ad Server's own decision process.
    // Master-only, same convention as every other /admin/* route.
    if (pathname === '/admin/content-iab-tags' && request.method === 'GET') {
      return handleListContentIabTags(request, env, url);
    }
    if (pathname === '/admin/content-iab-tags/auto-map' && request.method === 'POST') {
      return handleAutoMapContentIabTags(request, env);
    }
    if (pathname === '/admin/content-iab-tags/set' && request.method === 'POST') {
      return handleSetContentIabTags(request, env);
    }
    if (pathname === '/admin/content-iab-tags/set-bulk' && request.method === 'POST') {
      return handleSetContentIabTagsBulk(request, env);
    }

    // Keyword-rule fallback for IAB mapping (migrations/0013,
    // models/iab-keyword-rules.js) — Cédric's explicit request
    // (2026-08-25): "pas de LLM à ce stade. mais un outil pour
    // compléter les tables de mapping." A genuinely separate,
    // secondary path from content-iab-tags above — only ever
    // consulted by runAutoMapForChannel when a title's own category
    // yields nothing at all. Master-only, same convention as every
    // other /admin/* route.
    if (pathname === '/admin/iab-keyword-rules' && request.method === 'GET') {
      return handleListKeywordRules(request, env);
    }
    if (pathname === '/admin/iab-keyword-rules' && request.method === 'POST') {
      return handleAddKeywordRule(request, env);
    }
    if (pathname.startsWith('/admin/iab-keyword-rules/') && request.method === 'DELETE') {
      return handleDeleteKeywordRule(request, env, pathname);
    }

    return json({ error: 'Not found' }, 404);
  },

  // Two Cron Triggers share this handler (see wrangler.toml's
  // [triggers] section) — distinguished by event.cron, since the
  // retention cleanup and the channel refresh are unrelated jobs that
  // just happen to both run on a schedule. Each is independently
  // best-effort: a failure in one must never block or be conflated
  // with the other.
  //
  // Both go through runScheduledWithLog (below), which writes a
  // "started" entry to KV (lib/cron-log.js) BEFORE the actual work
  // begins, then a "completed"/"failed" entry after. This exists for
  // one specific gap console.error alone can't cover: a Cloudflare
  // CPU-time-limit kill is a hard platform termination that never
  // reaches this function's own try/catch, no matter how much logging
  // sits inside the code being killed. A "started" entry with no
  // matching completion, visible via GET /cron-log, IS that signal.
  async scheduled(event, env, ctx) {
    configureOverlapTolerance(env);
    configureLoopClusterSplit(env);
    if (!env.DB) return;
    if (event.cron === '0 3 * * *') {
      ctx.waitUntil(runScheduledWithLog(env, 'retention-cleanup', () => runDailyCleanup(env)));
    } else if (event.cron === '0 4 * * *') {
      // Daily since 2026-09-25 (was hourly, 1.9.5-1.9.67) — Cédric: "le
      // check peut etre quotiden sans pb, aucun besoin toutes les
      // heures car on peut le forcer si besoin". See wrangler.toml's
      // own comment on this trigger for the real production evidence
      // (insert-only `programs` was ~27x redundant, directly
      // proportional to check frequency) — the manual "Actualiser"
      // button already covers the "I need this one checked right now"
      // case, unaffected by this change.
      // Les deux travaux s'enchaînent dans le même waitUntil : le journal des crons (KV) est lu puis réécrit en
      // entier, deux écritures simultanées s'écraseraient.
      ctx.waitUntil((async () => {
        await runScheduledWithLog(env, 'channel-refresh', () => runChannelRefreshAndEpgRunwayCheck(env));
        // Ad breaks OKAST (lib/okast-adbreaks.js) : grille de diffusion des 3 derniers jours et des 30 prochains,
        // pour les chaînes qui ont un identifiant FAST OKAST. Sans la clé OKAST_API_KEY, ne fait rien.
        await runScheduledWithLog(env, 'okast-adbreaks-sync', () => runOkastAdBreaksSync(env));
      })());
    } else if (event.cron === '0 10,16,22 * * *') {
      // 1.10.93 : actualisations supplémentaires (avec celle de 04:00 UTC : toutes les 6 h). Même travail que la
      // grande de 04:00 (relecture des sources + alerte de couverture EPG), sans la synchro OKAST, quotidienne.
      ctx.waitUntil(runScheduledWithLog(env, 'channel-refresh', () => runChannelRefreshAndEpgRunwayCheck(env)));
    } else if (event.cron === '*/5 * * * *') {
      // Sonde de flux en direct (lib/stream-probe.js) : lit les playlists HLS, alerte Slack après
      // deux échecs de suite. Désactivable avec STREAM_PROBE_ENABLED = "0".
      ctx.waitUntil(runStreamProbe(env).catch((e) => console.error('[cron] stream probe failed', String(e))));
    } else if (event.cron === '30 * * * *') {
      // Surveillance horaire : pas de ligne dans le journal des crons (30 entrées max, il serait
      // noyé en une journée) ; ses propres échecs ne remontent jamais.
      ctx.waitUntil(runWatchdog(env).catch((e) => console.error('[cron] watchdog failed', String(e))));
      // Résumé quotidien Slack : une fois par jour, à l'heure UTC DIGEST_UTC_HOUR (6 par défaut).
      const digestHour = Number.isInteger(Number(env.DIGEST_UTC_HOUR)) && env.DIGEST_UTC_HOUR !== undefined ? Number(env.DIGEST_UTC_HOUR) : 6;
      if (new Date(event.scheduledTime).getUTCHours() === digestHour) ctx.waitUntil(runDigest(env));
    }
  },
};

// Shared by both cron branches above — logs a started/completed/failed
// entry to KV around whatever work function is passed in, in addition
// to the existing console.log/console.error output (still useful for
// `wrangler tail` when watching a run live). Per-channel results (a
// channel whose feed structurally fails to parse, vs one whose check
// request itself threw) are logged too — see refreshAllChannels' own
// three-way succeeded/invalid/failed split, routes/programs.js — so a
// channel repeatedly showing up in invalid/failures points at "go look
// at this one feed", not just "something, somewhere, is wrong".
// Combines the three independent daily cleanup jobs (90-day program
// retention, 48h access-audit retention — models/access-audit.js's
// own RETENTION_HOURS — and, since 2026-09-15, the Stream tab's own
// 15-day session/SCTE-marker retention, models/stream-sessions.js and
// models/stream-scte-events.js) into a single cron branch. Deliberately
// piggybacked on the EXISTING daily 03:00 UTC cron rather than adding
// a third, more frequent trigger the way es-adserving's own reference
// mechanism does (a 5-minute cron for its own 48h audit retention) —
// on the free Workers plan's already-tight CPU budget (see the
// "CPU Workers" section of the README), an additional frequent
// trigger works directly against the very problem this app's cron
// staleness investigation (1.7.37/1.7.40) was solving. A daily sweep
// means audit rows can sit for up to ~72h before deletion rather than
// a strict 48h, which is an acceptable trade for this app's own scale.
async function runDailyCleanup(env) {
  const [programsResult, auditResult, streamSessionsResult, streamScteResult] = await Promise.all([
    runRetentionCleanup(env.DB),
    cleanupOldAccessAudit(env.DB),
    pruneOldStreamSessions(env.DB),
    pruneOldStreamScteEvents(env.DB),
  ]);
  return { programs_deleted: programsResult.deleted, access_audit_deleted: auditResult.deleted, stream_sessions_deleted: streamSessionsResult.deleted, stream_scte_events_deleted: streamScteResult.deleted };
}

// Runs the real channel refresh, then a genuinely separate, best-effort
// EPG-runway alert check right after it (lib/epg-runway-alert.js) —
// Cédric, 2026-09-03: "je voudrais pouvoir etre alerté quand une EPG
// à moins d'une journée de data dans le futur." Deliberately its own
// try/catch here, not left to propagate into runScheduledWithLog's
// own — an EPG-runway check failure (most likely cause in practice:
// SMTP not yet fully configured, see README) must never mark the
// channel-refresh run itself as failed in GET /admin/cron-log, since
// the actual refresh above it may well have succeeded cleanly. Uses
// whatever refreshAllChannels just wrote to D1 this same run purely
// incidentally — the runway check itself re-reads current D1 state
// for EVERY memorized channel via getLatestEpgDatesBatch, not just
// the ones refreshAllChannels happened to touch this particular hour,
// so it stays accurate even for channels that weren't due for a
// refresh yet.
async function runChannelRefreshAndEpgRunwayCheck(env) {
  const refreshResult = await refreshAllChannels(env);
  try {
    const runwayResult = await checkEpgRunwayAndAlert(env);
    if (runwayResult.newlyLow > 0 || runwayResult.recovered > 0) {
      console.log('[cron] epg-runway-alert:', JSON.stringify(runwayResult));
    }
  } catch (e) {
    console.error('[cron] epg-runway-alert failed (channel-refresh itself is unaffected):', e && e.message ? e.message : String(e));
  }
  return refreshResult;
}

async function runScheduledWithLog(env, kind, fn) {
  const kv = env.EPGDOCTOR_USERS;
  let runId = null;
  if (kv) {
    try {
      runId = await startCronRun(kv, kind);
    } catch (e) {
      console.error('[cron] failed to write the "started" log entry:', e && e.message ? e.message : String(e));
    }
  }

  try {
    const result = await fn();
    if (kind === 'channel-refresh' && result) {
      const summary = { attempted: result.attempted, succeeded: result.succeeded, invalid: result.invalid, failed: result.failed, identityFailures: result.identityFailures };
      if (result.invalid > 0 || result.failed > 0 || result.identityFailures > 0) {
        console.error('[cron] channel-refresh:', JSON.stringify(summary), JSON.stringify(result.failures));
      } else {
        console.log('[cron] channel-refresh:', JSON.stringify(summary));
      }
    }
    // Slack : une alerte par source qui échoue plusieurs actualisations de suite (et une à la
    // reprise), jamais à chaque passage ; sans effet si le binding SLACK est absent.
    if (kind === 'channel-refresh' && result) await notifyRefreshFailures(env, result);
    if (kv && runId) await completeCronRun(kv, runId, result ?? null);
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    console.error('[cron] ' + kind + ' crashed:', msg);
    if (kv && runId) await failCronRun(kv, runId, msg);
    await slackCronFailed(env, kind, msg);
  }
}
