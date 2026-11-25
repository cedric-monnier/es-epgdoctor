// lib/adserving-api.js — thin HTTP client for the real OKAST Ad
// Server Management API (es-adserving.cedric-monnier.workers.dev),
// authenticated via a Bearer API key stored ONLY as the
// ADSERVING_API_KEY Cloudflare secret — never hardcoded or logged
// anywhere in this file.
//
// Currently wraps only GET /v1/api/decisions — the one resource the
// fill-rate cross-reference needs (buildAdFillRateHeatmap, lib/adload.js).
// Confirmed against the real OpenAPI spec (fetched 2026-08-23,
// GET /v1/api/openapi.json) that this endpoint has NO documented
// date-range filter — only limit/campaign_id/placement_id are
// recognized. Callers filter the returned decisions by their own
// requested_at client-side (or here, before returning) instead of
// asking the server for a specific window, since the server has no
// way to be asked. reporting/summary DOES have a real date range but
// is a per-campaign aggregate (pacing, delivery, revenue), not
// individual timestamped decisions — the wrong shape for crossing
// against specific SCTE break timestamps.

const ADSERVING_BASE_URL = 'https://es-adserving.cedric-monnier.workers.dev/v1/api';
const ADSERVING_TIMEOUT_MS = 20000;

// The real API's own accepted maximum (confirmed via the MCP tool's
// own schema, which wraps this same underlying service) — deliberately
// generous rather than tuned to any one week's expected break volume,
// since there's no server-side way to ask for "just this week".
// Documented limitation: a week with more real decisions than this
// limit would undercount NO_REQUEST as FILLED/NOT_FILLED coverage
// thins out toward the older end of what got returned — acceptable
// for now given the modest real volume seen in production (a few
// dozen decisions over multiple days at the time this was built),
// revisit if that changes.
const DECISIONS_FETCH_LIMIT = 200;

/**
 * Fetches recent Ad Server decisions. Best-effort — never throws;
 * a missing key, a missing service binding, a network failure, or a
 * non-200 response all resolve to { decisions: null, error: <message> }
 * rather than propagating, so a fill-rate heatmap can still render
 * (as entirely NO_REQUEST, honestly) instead of the whole request
 * failing.
 *
 * Uses env.ADSERVING (a Worker-to-Worker service binding, see
 * wrangler.toml) rather than a plain global fetch() — a Cloudflare
 * Worker calling another Worker's public URL on the SAME account/zone
 * via a normal fetch() is blocked with error 1042 ("Workers cannot
 * fetch their own zone"), which is exactly what happened before this
 * binding existed. The URL passed to env.ADSERVING.fetch() can stay
 * the real public URL — the binding intercepts and routes it
 * directly, worker-to-worker, without ever touching the network.
 *
 * @param {object} env - the Worker's env, expected to carry ADSERVING_API_KEY and the ADSERVING service binding
 * @param {{limit?: number}} [opts]
 * @returns {Promise<{decisions: Array|null, error: string|null}>}
 */
export async function fetchAdServingDecisions(env, { limit = DECISIONS_FETCH_LIMIT } = {}) {
  if (!env || !env.ADSERVING_API_KEY) {
    return { decisions: null, error: 'ADSERVING_API_KEY non configurée — impossible de contacter l\u2019Ad Server.' };
  }
  if (!env.ADSERVING || typeof env.ADSERVING.fetch !== 'function') {
    return { decisions: null, error: 'Le binding de service ADSERVING (wrangler.toml) n\u2019est pas configuré — un fetch() direct vers es-adserving d\u00e9clencherait l\u2019erreur Cloudflare 1042.' };
  }
  let res;
  try {
    res = await env.ADSERVING.fetch(ADSERVING_BASE_URL + '/decisions?limit=' + encodeURIComponent(limit), {
      headers: { Authorization: 'Bearer ' + env.ADSERVING_API_KEY },
      // Délai maximum (1.10.40) : un Ad Server lent ne doit pas bloquer l'écran pendant des minutes.
      signal: AbortSignal.timeout(ADSERVING_TIMEOUT_MS),
    });
  } catch (e) {
    if (e && e.name === 'TimeoutError') return { decisions: null, error: 'L\u2019Ad Server n\u2019a pas répondu en ' + (ADSERVING_TIMEOUT_MS / 1000) + ' s.' };
    return { decisions: null, error: 'Erreur réseau vers l\u2019Ad Server : ' + (e.message || 'inconnue') };
  }
  if (!res.ok) {
    // The body often carries the real reason even on a non-2xx status
    // (an auth/routing error message, a helpful redirect target) —
    // captured best-effort so a future diagnosis doesn't have to
    // reproduce the failure blind. Truncated defensively in case an
    // error page comes back as unexpectedly large HTML rather than a
    // compact JSON error.
    let detail = '';
    try {
      const text = await res.text();
      if (text) detail = ' — ' + text.slice(0, 300);
    } catch {
      // best-effort only — a body read failure shouldn't blank out the status code we do have
    }
    return { decisions: null, error: `L\u2019Ad Server a répondu ${res.status}.${detail}` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { decisions: null, error: 'Réponse de l\u2019Ad Server illisible (pas du JSON valide).' };
  }
  const decisions = (body && body.data && Array.isArray(body.data.decisions)) ? body.data.decisions : [];
  return { decisions, error: null };
}
