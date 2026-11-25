// lib/email.js — sends a transactional email via Cédric's own SMTP
// server, using worker-mailer (https://github.com/zou-yu/worker-mailer,
// npm). Cédric, 2026-09-03: "non ca n'a pas de sens d'utiliser
// resend.com j'ai mon serveur d'emailing." — this replaces an earlier
// version of this same file that used Resend's HTTP API, before that
// was known.
//
// A genuinely common but OUTDATED claim (found repeatedly while
// researching this, some as recent as mid-2026 marketing content from
// competing email-API vendors) is that "Cloudflare Workers cannot do
// SMTP — V8 isolates have no TCP sockets, full stop." That was true
// historically, but Workers have supported real outbound TCP sockets
// since the `cloudflare:sockets` runtime API shipped — confirmed
// against worker-mailer's own current README (npm, v1.2.1) before
// writing this, not assumed from stale training data. worker-mailer
// is built specifically on that API for exactly this SMTP-from-a-
// Worker use case, with no other runtime dependencies.
//
// Requires `compatibility_flags = ["nodejs_compat"]` in wrangler.toml
// — already present in this project for unrelated reasons, no change
// needed there.
//
// One real, hard platform constraint worth knowing: Cloudflare
// Workers cannot make outbound connections on port 25 — only 587
// (STARTTLS) and 465 (implicit TLS) work. If Cédric's own SMTP server
// only accepts submissions on 25, this genuinely cannot work from a
// Worker and a relay/different port would be needed on his side —
// not something any code change here can work around.
//
// Kept as one small, focused function rather than a general-purpose
// mailer — this app has exactly one real use case for sending email
// today (the EPG-runway alert, lib/epg-runway-alert.js). If a second
// use case shows up later, that's the right time to generalize this,
// not before.

import { WorkerMailer } from 'worker-mailer';
import { toUtf8Bytes } from './smtp-auth-encoding.js';

/**
 * Sends a single HTML email via Cédric's own SMTP server. Best-effort
 * by design — a failed send must never be allowed to break whatever
 * cron/route triggered it; callers should already be wrapping this in
 * their own try/catch (see epg-runway-alert.js) rather than relying
 * on this function to swallow errors silently, so a genuine
 * misconfiguration (wrong host/port, bad credentials, port 25) still
 * surfaces in `wrangler tail` / GET /admin/cron-log instead of
 * vanishing.
 *
 * @param {object} env - the Worker's env, needs SMTP_HOST, SMTP_PORT,
 *   SMTP_USERNAME (vars), SMTP_PASSWORD (secret), and ALERT_EMAIL_FROM
 *   (var) — all in wrangler.toml, see that file's own comments for the
 *   exact setup.
 * @param {string} subject
 * @param {string} html
 * @param {string} [to] - overrides env.ALERT_EMAIL_TO for this one
 *   send — since 1.9.19, per-user EPG-runway alert emails (see
 *   epg-runway-alert.js) pass each recipient's own address here
 *   rather than every alert going to the single global address.
 *   Falls back to env.ALERT_EMAIL_TO when omitted — the original,
 *   still-real global alert channel is unaffected by this addition.
 * @returns {Promise<{ok: boolean}>}
 */
export async function sendEmail(env, subject, html, to) {
  if (!env.SMTP_HOST || !env.SMTP_PORT || !env.SMTP_USERNAME || !env.SMTP_PASSWORD) {
    throw new Error('Configuration SMTP incomplète — SMTP_HOST/SMTP_PORT/SMTP_USERNAME (vars) et SMTP_PASSWORD (secret) sont tous requis. Voir wrangler.toml.');
  }
  const recipient = to || env.ALERT_EMAIL_TO;
  if (!recipient || !env.ALERT_EMAIL_FROM) {
    throw new Error('Aucun destinataire — ni `to` fourni ni ALERT_EMAIL_TO dans wrangler.toml [vars] — et/ou ALERT_EMAIL_FROM manquante.');
  }

  const port = Number(env.SMTP_PORT);
  if (!Number.isFinite(port)) {
    throw new Error(`SMTP_PORT invalide : "${env.SMTP_PORT}" n'est pas un nombre.`);
  }

  // 465 = implicit TLS from the first byte of the connection; every
  // other real port (587 being the common case) uses worker-mailer's
  // own default of a plaintext connection upgraded via STARTTLS —
  // the conventional mapping, not something Cédric should need a
  // separate var to configure by hand.
  const secure = port === 465;

  // worker-mailer encode AUTH PLAIN avec btoa(), qui interprète sa
  // chaîne en Latin-1, alors que SASL PLAIN (RFC 4616) impose de
  // l'UTF-8. Un caractère non-ASCII dans le nom d'utilisateur ou le
  // mot de passe part donc sur un octet au lieu de deux (ou plus), et
  // le serveur SMTP répond 535 (authentification échouée) — bug réel
  // vécu et corrigé sur le projet es-click2 (même bibliothèque, même
  // besoin SMTP), signalé par Cédric ("on a deja fait ca sur ce
  // projet click2") plutôt que redécouvert ici à l'aveugle.
  // toUtf8Bytes (lib/smtp-auth-encoding.js, séparée d'ici uniquement
  // pour rester testable sans jamais avoir besoin de résoudre
  // worker-mailer elle-même — voir ce fichier) pré-encode en octets
  // UTF-8 avant de laisser worker-mailer appliquer son propre
  // btoa() : identité pour des identifiants purement ASCII,
  // correction silencieuse sinon — jamais besoin de savoir à l'avance
  // si SMTP_USERNAME/SMTP_PASSWORD contiennent un caractère accentué
  // ou non.

  const mailer = await WorkerMailer.connect({
    host: env.SMTP_HOST,
    port,
    secure,
    credentials: {
      username: toUtf8Bytes(env.SMTP_USERNAME),
      password: toUtf8Bytes(env.SMTP_PASSWORD),
    },
    authType: 'plain',
  });

  try {
    await mailer.send({
      from: env.ALERT_EMAIL_FROM,
      to: recipient,
      subject,
      html,
    });
  } finally {
    // Workers cap concurrent TCP connections per instance
    // (worker-mailer's own README) — always closed, success or
    // failure, so a thrown send() never leaks a socket into the next
    // invocation.
    await mailer.close();
  }

  return { ok: true };
}
