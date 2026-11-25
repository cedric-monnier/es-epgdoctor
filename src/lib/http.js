// http.js — shared response helpers, used by every route module.

export function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(), ...extraHeaders },
  });
}

/**
 * Builds a standard Server-Timing header value from a list of named
 * durations — visible directly in the browser's Network tab (or via
 * `curl -sD -`), so real CPU cost on real traffic can be checked
 * without guessing from a local benchmark that may not reflect actual
 * Workers isolate performance.
 * @param {Array<{name: string, ms: number}>} entries
 */
export function serverTimingHeader(entries) {
  return entries.map((e) => e.name + ';dur=' + e.ms.toFixed(1)).join(', ');
}

/**
 * Turns a raw D1 SQLITE_ERROR into an actionable message when it means
 * "the deployed code expects a schema newer than what's actually on
 * this D1 instance" — a migration shipped in code but never run
 * against the real database. Proven to happen more than once, not
 * just theoretical: first diagnosed as "no such column" (see
 * models/programs.js's own history), then again as "no such table"
 * when a whole new migration (0006_ad_load_breaks.sql) shipped without
 * being applied. Centralized here so every D1 call site gets the same
 * clear message going forward, rather than each one growing its own
 * copy of this same regex-and-rethrow.
 *
 * @param {Error} e - the caught error from a D1 call.
 * @returns {Error} a new Error with an actionable message if this
 *   looks like a schema-desync error, or the ORIGINAL error unchanged
 *   otherwise — callers should always re-throw whatever this returns,
 *   never swallow it.
 */
export function explainD1SchemaError(e) {
  const message = (e && e.message) || '';
  if (/no such column|no such table/i.test(message)) {
    return new Error(
      `Schéma D1 désynchronisé du code déployé (${message}). ` +
        `Migration(s) pas encore appliquée(s) sur cette base : voir migrations/*.sql et ` +
        `"wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/000X_*.sql" ` +
        `dans le README (section Provisionnement).`
    );
  }
  return e;
}


export function requireKv(env) {
  if (!env.EPGDOCTOR_USERS) {
    return json(
      { error: "Espace de stockage utilisateurs non provisionné (binding KV EPGDOCTOR_USERS manquant dans wrangler.toml)." },
      500
    );
  }
  return null;
}

/** Returns an error Response if the D1 binding is missing, else null. */
export function requireD1(env) {
  if (!env.DB) {
    return json(
      { error: "Base de données non provisionnée (binding D1 DB manquant dans wrangler.toml)." },
      500
    );
  }
  return null;
}

/**
 * Per-user channel allow-list check (see channelIds on resolveAuth's
 * return shape, models/users.js) — shared by every route that takes a
 * channel_id, so there's exactly one place to get this right rather
 * than several independent copies that could drift. channelIds ===
 * null means unrestricted (master key, or a per-user account with no
 * scoping configured) — this always returns false for those; only an
 * ACTUAL allow-list not containing the requested id blocks anything.
 */
export function channelForbidden(auth, channelId) {
  return Boolean(auth?.channelIds && !auth.channelIds.includes(channelId));
}

/**
 * Connexion D1 pour une LECTURE d'analyse (1.10.45). Avec la réplication
 * en lecture activée sur la base, `withSession('first-unconstrained')`
 * envoie la lecture au réplica le plus proche (Europe) au lieu du primaire
 * (Séoul, ~300 ms l'aller-retour). L'en-tête `x-d1-fresh: 1`, posé par le
 * navigateur dans la minute qui suit une action qui écrit (rafraîchir une
 * chaîne, importer, corriger...), force le primaire pour relire ce qu'on
 * vient d'écrire. Sans réplication activée, ou sans l'API Sessions (tests,
 * D1 simulée), `env.DB` est renvoyé tel quel : aucun changement de
 * comportement.
 */
export function readDb(env, request) {
  const db = env.DB;
  if (!db || typeof db.withSession !== 'function') return db;
  const fresh = request?.headers?.get?.('x-d1-fresh') === '1';
  try {
    return db.withSession(fresh ? 'first-primary' : 'first-unconstrained');
  } catch {
    return db;
  }
}
