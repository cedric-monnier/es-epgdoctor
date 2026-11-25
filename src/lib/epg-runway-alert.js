// lib/epg-runway-alert.js — Cédric, 2026-09-03: "je voudrais pouvoir
// etre alerté quand une EPG à moins d'une journée de data dans le
// futur." "EPG runway" here means how far into the FUTURE a channel's
// feed currently has program data (latest_epg_date, already computed
// by getLatestEpgDate/getLatestEpgDatesBatch, models/programs.js, and
// already shown per-channel in the sidebar as "EPG disponible
// jusqu'au" — client/channels.js). This is a completely different
// signal from lastCheckedAt/isChannelStale (client/channels.js), which
// only tracks when the feed was last FETCHED, not how much forward
// coverage it currently provides — a channel can be checked regularly
// and still be genuinely running out of future data if its provider
// simply isn't publishing far enough ahead.
//
// Deliberately alerts on STATE TRANSITIONS only (a channel newly
// crossing under the threshold, or newly recovering back above it),
// not on every single cron pass a channel happens to still be under
// it — a daily email for a channel that's been low for three days
// straight would train Cédric to ignore the inbox entirely, defeating
// the point of alerting at all. Since the channel-refresh cron went
// from hourly to daily (2026-09-25, wrangler.toml's own comment), a
// transition is now caught within a day rather than within the hour —
// an accepted tradeoff of the same change, not a regression specific
// to this file. State persisted in the same
// EPGDOCTOR_USERS KV namespace every other piece of app state already
// lives in (sources, users, cron-log) — reusing the existing binding
// rather than provisioning a new one, same reasoning as cron-log.js's
// own choice.

import { listSources } from '../models/sources.js';
import { listUsers } from '../models/users.js';
import { getLatestEpgDatesBatch } from '../models/programs.js';
import { slackRunwayLow, slackRunwayRecovered } from './slack.js';

export const EPG_RUNWAY_ALERT_HOURS = 24;

const STATE_KEY = 'epg_runway_alert_state';

async function readState(kv) {
  if (!kv) return {};
  try {
    const raw = await kv.get(STATE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    // A corrupted/missing state entry must never break the cron —
    // starts fresh (every currently-low channel will re-alert once,
    // which is the safe direction to fail in, not silence).
    return {};
  }
}

async function writeState(kv, state) {
  if (!kv) return;
  try {
    await kv.put(STATE_KEY, JSON.stringify(state));
  } catch {
    // best-effort — a failed state write must never break the cron run itself
  }
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildEmailHtml(newlyLow, recovered) {
  let html = '<div style="font-family:sans-serif; font-size:14px; color:#1a1a1a;">';
  if (newlyLow.length) {
    html += '<h2 style="font-size:16px; margin:0 0 8px;">⚠️ ' + newlyLow.length + ' chaîne' + (newlyLow.length > 1 ? 's ont' : ' a') + ' moins de ' + EPG_RUNWAY_ALERT_HOURS + 'h de programmation future</h2>';
    html += '<ul style="margin:0 0 16px; padding-left:20px;">';
    for (const c of newlyLow) {
      html += '<li><strong>' + escHtml(c.name) + '</strong> — ' + (c.latestEpgDate ? 'EPG jusqu\u2019au ' + escHtml(c.latestEpgDate) : 'aucune donnée EPG future du tout') + '</li>';
    }
    html += '</ul>';
  }
  if (recovered.length) {
    html += '<h2 style="font-size:16px; margin:0 0 8px;">✅ ' + recovered.length + ' chaîne' + (recovered.length > 1 ? 's ont' : ' a') + ' récupéré une couverture EPG suffisante</h2>';
    html += '<ul style="margin:0 0 16px; padding-left:20px;">';
    for (const c of recovered) {
      html += '<li><strong>' + escHtml(c.name) + '</strong> — EPG jusqu\u2019au ' + escHtml(c.latestEpgDate) + '</li>';
    }
    html += '</ul>';
  }
  html += '<p style="color:#666; font-size:12px;">EPG Doctor — vérifié automatiquement à chaque passage du cron horaire.</p>';
  html += '</div>';
  return html;
}

/**
 * Checks every memorized channel's future EPG coverage against the
 * alert threshold, sends one batched email (not one per channel) when
 * at least one real state transition happened, and persists the new
 * state regardless of whether an email was sent. Best-effort by
 * design at every step — the caller (index.js's own scheduled()
 * handler, right after refreshAllChannels) treats this the same way:
 * a failure here must never take down the channel-refresh cron run
 * it's attached to.
 *
 * sendEmailFn is injectable and lazily-imported when omitted rather
 * than imported statically at the top of this file — lib/email.js
 * itself statically imports `worker-mailer`, which in turn needs the
 * `cloudflare:sockets` runtime API that only exists in a real
 * Workers runtime. A static top-level import here would make even
 * loading this module (let alone calling it) fail outside that
 * runtime — including in this project's own plain-Node test harness
 * (scripts/verify-epg-runway-alert.mjs), which injects a fake
 * sendEmailFn and so never needs the real one at all. Real production
 * use (index.js) calls this with no second argument, so the dynamic
 * import DOES run there, exactly where `cloudflare:sockets` is
 * genuinely available.
 *
 * @param {object} env - Worker env (DB, EPGDOCTOR_USERS, and the
 *   email vars/secret — see lib/email.js)
 * @param {(env: object, subject: string, html: string) => Promise<{ok: boolean}>} [sendEmailFn]
 *   - defaults to the real sendEmail (lib/email.js); tests inject
 *   a fake one instead, see the comment above for why that matters here.
 * @returns {Promise<{checked: number, newlyLow: number, recovered: number, emailSent: boolean}>}
 */
export async function checkEpgRunwayAndAlert(env, sendEmailFn) {
  if (!env.DB || !env.EPGDOCTOR_USERS) return { checked: 0, newlyLow: 0, recovered: 0, emailSent: false };

  const sources = await listSources(env.EPGDOCTOR_USERS);
  const withChannel = sources.filter((s) => s.channelId);
  if (!withChannel.length) return { checked: 0, newlyLow: 0, recovered: 0, emailSent: false };

  const channelIds = withChannel.map((s) => s.channelId);
  const latestDates = await getLatestEpgDatesBatch(env.DB, channelIds);

  const thresholdMs = Date.now() + EPG_RUNWAY_ALERT_HOURS * 60 * 60 * 1000;
  const previousState = await readState(env.EPGDOCTOR_USERS);
  const newState = {};
  const newlyLow = [];
  const recovered = [];

  for (const source of withChannel) {
    const latestEpgDate = latestDates[source.channelId] || null;
    // No EPG data at all counts as "low" too — genuinely worse than
    // having less than a day of it, not a separate/unrelated state.
    const isLow = !latestEpgDate || Date.parse(latestEpgDate) < thresholdMs;
    const wasLow = previousState[source.channelId] === 'low';

    newState[source.channelId] = isLow ? 'low' : 'ok';

    if (isLow && !wasLow) {
      newlyLow.push({ name: source.name, channelId: source.channelId, latestEpgDate });
    } else if (!isLow && wasLow) {
      recovered.push({ name: source.name, channelId: source.channelId, latestEpgDate });
    }
  }

  await writeState(env.EPGDOCTOR_USERS, newState);

  // Slack (es-slack, canal #europa-epgdoctor) : un message par changement d'état, envoyé avant
  // l'e-mail pour qu'un SMTP non configuré ne le bloque jamais. Ne lève jamais d'exception.
  if (newlyLow.length) await slackRunwayLow(env, newlyLow);
  if (recovered.length) await slackRunwayRecovered(env, recovered);

  let emailSent = false;
  let userEmailsSent = 0;
  if (newlyLow.length || recovered.length) {
    const subject = newlyLow.length
      ? `⚠️ EPG Doctor — ${newlyLow.length} chaîne${newlyLow.length > 1 ? 's' : ''} manque${newlyLow.length > 1 ? 'nt' : ''} de programmation future`
      : `✅ EPG Doctor — couverture EPG récupérée`;
    const send = sendEmailFn || (await import('./email.js')).sendEmail;
    await send(env, subject, buildEmailHtml(newlyLow, recovered));
    emailSent = true;

    // Cédric, 2026-09-04: "cette fonction doit etre attachée aussi
    // aux user, l'idée c'est d'activer par user par chaine
    // accessibles pour lui, si il recoit un email ou pas." Additive,
    // not a replacement — the global send just above (ALERT_EMAIL_TO)
    // is unaffected; this loops over every real user and sends a
    // SECOND, per-user, personalized email to whoever opted into at
    // least one of the channels that actually transitioned this run.
    // Each user's own real channel access (channelIds) is intersected
    // with their own opt-in list (epgAlertChannelIds) before ever
    // building their email — this field alone can never surface a
    // channel a user isn't otherwise allowed to see (see
    // epgAlertChannelIds's own comment, models/users.js).
    userEmailsSent = await sendPerUserAlerts(env, newlyLow, recovered, send);
  }

  return { checked: withChannel.length, newlyLow: newlyLow.length, recovered: recovered.length, emailSent, userEmailsSent };
}

// Best-effort per user — one user's own misconfiguration (no real
// email on file, a send that genuinely fails) must never stop the
// rest of the users from being checked, the same "one failure doesn't
// starve everyone else" posture as refreshAllChannels' own per-channel
// loop (routes/programs.js).
async function sendPerUserAlerts(env, newlyLow, recovered, send) {
  let users;
  try {
    users = await listUsers(env.EPGDOCTOR_USERS);
  } catch {
    return 0; // best-effort — a KV read failure here must never break the cron run
  }

  let sentCount = 0;
  for (const user of users) {
    if (!user.active || !user.email) continue;
    const optedIn = user.epgAlertChannelIds ?? [];
    if (!optedIn.length) continue;
    // channelIds === null means "sees every channel" (models/users.js's
    // own convention) — every opted-in channel is therefore reachable
    // for this user; a real restricting array narrows that down to
    // its own intersection with optedIn.
    const accessible = user.channelIds === null ? optedIn : optedIn.filter((id) => user.channelIds.includes(id));
    if (!accessible.length) continue;

    const userNewlyLow = newlyLow.filter((c) => accessible.includes(c.channelId));
    const userRecovered = recovered.filter((c) => accessible.includes(c.channelId));
    if (!userNewlyLow.length && !userRecovered.length) continue;

    const subject = userNewlyLow.length
      ? `⚠️ EPG Doctor — ${userNewlyLow.length} chaîne${userNewlyLow.length > 1 ? 's' : ''} manque${userNewlyLow.length > 1 ? 'nt' : ''} de programmation future`
      : `✅ EPG Doctor — couverture EPG récupérée`;
    try {
      await send(env, subject, buildEmailHtml(userNewlyLow, userRecovered), user.email);
      sentCount++;
    } catch {
      // best-effort — one user's own bad/unreachable address must never block the rest
    }
  }
  return sentCount;
}
