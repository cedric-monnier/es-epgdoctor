// routes/auth.js — Cédric, 2026-09-04: "il faut que l'utilisateur
// entre son email et son mot de passe, pas uniquement une clé comme
// maintenant, c'est pas tres secure." Two genuinely public routes
// here (handleLogin, handleSetPassword — reached in index.js BEFORE
// resolveAuth, same as /whoami's own gating) since by definition
// neither can require a bearer token to use it: that's exactly what
// they exist to obtain. handleSendPasswordSetup is master-only,
// enforced by the caller in index.js the same way every other
// /admin/* route already is.
//
// None of this replaces the existing bearer-token session mechanism
// (resolveAuth, models/users.js) — email+password is only a NEW WAY
// TO OBTAIN that same token. Every other route in this app keeps
// checking the Authorization header exactly as before.

import { listUsers, loginWithPassword, startPasswordSetup, completePasswordSetup, createImpersonationToken } from '../models/users.js';
import { json, requireKv } from '../lib/http.js';
import { slackLater, slackImpersonation, slackLogin } from '../lib/slack.js';

const MIN_PASSWORD_LENGTH = 8;

export async function handleLogin(request, env, ctx) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const email = (body?.email || '').trim();
  const password = body?.password || '';
  if (!email || !password) {
    return json({ error: 'Email et mot de passe requis.' }, 400);
  }

  let user;
  try {
    user = await loginWithPassword(env.EPGDOCTOR_USERS, email, password);
  } catch (e) {
    // A real, unforeseen failure (e.g. models/users.js -> lib/password-hashing.js
    // throwing for a real, currently-unknown reason) must never surface
    // as a bare, unexplained 500 — real production evidence, 2026-09-04:
    // exactly this shape of failure (a genuine platform limit hit
    // inside crypto.subtle, invisible in this project's own plain-Node
    // test harness) already happened once for the sibling /set-password
    // route below, with nothing pointing at the real cause from the
    // outside.
    return json({ error: 'Erreur serveur : ' + ((e && e.message) || String(e)) }, 500);
  }
  // Deliberately the same generic message whether the email is
  // unknown, the account has no password set yet, is inactive, or the
  // password is genuinely wrong — a login form must never let someone
  // tell those cases apart from the outside (models/users.js's own
  // loginWithPassword already collapses them to the same null for
  // this exact reason).
  if (!user) {
    return json({ error: 'Email ou mot de passe incorrect.' }, 401);
  }
  slackLater(ctx, slackLogin(env, user, false));
  return json({ token: user.token });
}

// Master-only (enforced by the caller in index.js) — sends (or
// re-sends) the "choose your password" email link for one existing
// user. Works identically whether this user has never set a password
// at all, or already has one and needs to reset it (the previous
// link, if any, is invalidated in favor of the fresh one —
// models/users.js's own startPasswordSetup). sendEmailFn is injectable
// and lazily-imported when omitted, same reasoning and same pattern
// as lib/epg-runway-alert.js's own checkEpgRunwayAndAlert: lib/email.js
// statically imports 'worker-mailer', which needs cloudflare:sockets
// (only available in the real Workers runtime, not this project's own
// plain-Node test harness) — real production use (index.js) calls
// this with no third argument, so the dynamic import genuinely runs
// there; tests always inject a fake instead.
export async function handleSendPasswordSetup(request, env, pathname, sendEmailFn) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  const idMatch = pathname.match(/^\/admin\/users\/([^/]+)\/send-password-setup$/);
  if (!idMatch) return json({ error: 'Not found' }, 404);

  const kv = env.EPGDOCTOR_USERS;
  const users = await listUsers(kv);
  const user = users.find((u) => u.id === idMatch[1]);
  if (!user) return json({ error: 'Utilisateur introuvable.' }, 404);
  if (!user.email) return json({ error: 'Cet utilisateur n\u2019a pas d\u2019email renseigné — impossible de lui envoyer un lien.' }, 400);

  const setup = await startPasswordSetup(kv, user.id);
  if (!setup) return json({ error: 'Utilisateur introuvable.' }, 404);

  const origin = new URL(request.url).origin;
  const link = `${origin}/?setup=${setup.token}`;

  try {
    const send = sendEmailFn || (await import('../lib/email.js')).sendEmail;
    await send(
      env,
      'EPG Doctor — choisis ton mot de passe',
      `<div style="font-family:sans-serif; font-size:14px; color:#1a1a1a;">` +
        `<p>Bonjour ${escHtml(user.name)},</p>` +
        `<p>Un accès à EPG Doctor a été créé pour toi. Choisis ton mot de passe en cliquant sur le lien ci-dessous (valable 48h) :</p>` +
        `<p><a href="${escHtml(link)}">${escHtml(link)}</a></p>` +
        `<p style="color:#666; font-size:12px;">Si tu n'es pas à l'origine de cette demande, ignore simplement cet email.</p>` +
        `</div>`,
      user.email
    );
  } catch (e) {
    // A real, actionable error surfaces to the master session that
    // clicked the button — unlike the cron's own best-effort email
    // failures (lib/epg-runway-alert.js), this one has a real human
    // waiting on a response right now, so it should never be silently
    // swallowed.
    return json({ error: 'Envoi de l\u2019email échoué : ' + ((e && e.message) || String(e)) }, 502);
  }

  return json({ sent: true });
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Public (no bearer token — see this file's own top comment for why).
export async function handleSetPassword(request, env, ctx) {
  const kvError = requireKv(env);
  if (kvError) return kvError;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Corps JSON invalide.' }, 400);
  }
  const setupToken = (body?.setupToken || '').trim();
  const password = body?.password || '';
  if (!setupToken || !password) {
    return json({ error: 'Lien et mot de passe requis.' }, 400);
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return json({ error: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.` }, 400);
  }

  let user;
  try {
    user = await completePasswordSetup(env.EPGDOCTOR_USERS, setupToken, password);
  } catch (e) {
    // Same real defense-in-depth as handleLogin's own try/catch above
    // — real production evidence, 2026-09-04: this exact route threw a
    // bare, unexplained 500 the first time anyone genuinely tried it,
    // a real Cloudflare Workers PBKDF2-iteration ceiling
    // (lib/password-hashing.js's own comment has the full real story)
    // that this project's own plain-Node test harness could never
    // have caught. Root cause fixed there — this catch stays as a real
    // safety net for whatever unforeseen failure shows up next, so it
    // surfaces as an actionable message instead of a bare 500 again.
    return json({ error: 'Erreur serveur : ' + ((e && e.message) || String(e)) }, 500);
  }
  if (!user) {
    return json({ error: 'Lien invalide ou expiré — demande un nouveau lien.' }, 400);
  }
  // Logs the person straight in — the whole point of doing this right
  // after setting a password is that they shouldn't then have to turn
  // around and log in a second time with what they just chose.
  slackLater(ctx, slackLogin(env, user, true));
  return json({ token: user.token });
}

// Master-only (the global /admin/* guard in index.js) — POST /admin/users/:id/impersonate.
// Returns a temporary session token for that user, so the master key holder can use the app
// exactly as that user sees it without knowing their password. The user's own token and
// password are untouched; the temporary token expires by itself.
export async function handleImpersonateUser(request, env, pathname, ctx) {
  const kvError = requireKv(env);
  if (kvError) return kvError;
  const m = pathname.match(/^\/admin\/users\/([^/]+)\/impersonate$/);
  if (!m) return json({ error: 'Route inconnue.' }, 404);
  const res = await createImpersonationToken(env.EPGDOCTOR_USERS, decodeURIComponent(m[1]));
  if (!res) return json({ error: 'Utilisateur introuvable ou désactivé.' }, 404);
  slackLater(ctx, slackImpersonation(env, res.user, res.expiresInSeconds / 3600));
  return json(res);
}
