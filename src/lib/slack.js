// slack.js — Slack notifications through the es-slack Worker (service binding SLACK).
// es-slack is the only thing talking to Slack: it picks the channel from `source` and formats the
// message. Rules kept here (brief "integrate.md"):
//  - no Slack token / webhook in this Worker, the binding is the whole integration;
//  - a notification never throws, never retries, short timeout: it can never break or slow down
//    what triggered it (every caller is already best-effort / inside ctx.waitUntil);
//  - binding absent => silently does nothing, so this can ship before the binding is enabled;
//  - one message per incident: callers only call these on a state CHANGE (ok -> down, down -> ok).
// Never put secrets, third-party e-mail addresses, source URLs or raw stacks in a message.

const SOURCE = 'epgdoctor'; // -> #europa-epgdoctor

export async function notifySlack(env, e, timeoutMs = 2000) {
  if (!env || !env.SLACK) return false;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (env.SLACK_NOTIFY_SECRET) headers.Authorization = 'Bearer ' + env.SLACK_NOTIFY_SECRET;
    const res = await env.SLACK.fetch('https://slack.internal/internal/notify', {
      method: 'POST', headers, body: JSON.stringify({ source: SOURCE, ...e }), signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) console.error('notifySlack refused', res.status, await res.text().catch(() => ''));
    return res.ok;
  } catch (err) {
    console.error('notifySlack failed', String(err));
    return false;
  }
}

// Date/heure au format français (JJ/MM/AAAA HH:MM), lue sur un horodatage ISO UTC ; l'appelant ajoute « UTC »
// (le serveur ne connaît pas le fuseau de chaque lecteur Slack).
function fmtFrUtc(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] + ' ' + m[4] + ':' + m[5] : String(iso || '');
}

function appLink(env, label) {
  try { return { url: new URL(env.MCP_RESOURCE_URL).origin + '/', label }; } catch { return undefined; }
}

const MAX_LINES = 10;
function listLines(items, fmt) {
  const lines = items.slice(0, MAX_LINES).map(fmt);
  if (items.length > MAX_LINES) lines.push('… et ' + (items.length - MAX_LINES) + ' autre(s)');
  return lines;
}
const plural = (n, one, many) => (n > 1 ? many : one);
const dayKey = () => new Date().toISOString().slice(0, 10);

// ---- channel.runway_low / channel.runway_recovered (EPG with < 24 h of future programmes) ----
export function slackRunwayLow(env, channels) {
  return notifySlack(env, {
    event: 'channel.runway_low', level: 'warning',
    title: channels.length + ' ' + plural(channels.length, 'chaîne manque', 'chaînes manquent') + ' de programmation future',
    text: 'Moins de 24 h de programmes à venir dans l’EPG.',
    lines: listLines(channels, (c) => c.name + ' — ' + (c.latestEpgDate ? 'dernier programme : ' + fmtFrUtc(c.latestEpgDate) + ' UTC' : 'aucune donnée EPG')),
    link: appLink(env, 'Ouvrir EPG Doctor'), threadKey: 'epg-runway',
    dedupeKey: 'epg-runway:low:' + channels.map((c) => c.channelId).sort().join(',').slice(0, 120),
  });
}

export function slackRunwayRecovered(env, channels) {
  return notifySlack(env, {
    event: 'channel.runway_recovered', level: 'success',
    title: 'Couverture EPG récupérée (' + channels.length + ' ' + plural(channels.length, 'chaîne', 'chaînes') + ')',
    lines: listLines(channels, (c) => c.name + (c.latestEpgDate ? ' — programmes jusqu’au ' + fmtFrUtc(c.latestEpgDate) + ' UTC' : '')),
    threadKey: 'epg-runway',
    dedupeKey: 'epg-runway:ok:' + channels.map((c) => c.channelId).sort().join(',').slice(0, 120),
  });
}

// ---- fetch.failed / fetch.recovered (same source failing N refreshes in a row) ----
export const FETCH_FAILED_THRESHOLD = 1; // 1.10.90 : alerte dès le premier échec (avant : 2 jours de suite, jugé trop lent)
export const FETCH_SYSTEMIC_COUNT = 5; // au moins 5 sources en échec au même contrôle = panne probablement commune (fournisseur)
// Cause affichée dans l'alerte : sans URL (jetons éventuels) et raccourcie.
function shortReason(r) { return String(r || '').replace(/https?:\/\/\S+/g, '[url]').replace(/\s+/g, ' ').trim().slice(0, 160); }
const FETCH_STATE_KEY = 'slack_fetch_failures_state';

async function readFetchState(kv) {
  try {
    const raw = await kv.get(FETCH_STATE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

// result: what refreshAllChannels returned. Alerts once when a source reaches the threshold of
// consecutive failures, and once more when it works again; nothing in between.
export async function notifyRefreshFailures(env, result) {
  try {
    if (!env.EPGDOCTOR_USERS || !result || !Array.isArray(result.failures)) return { failing: 0, recovered: 0 };
    const kv = env.EPGDOCTOR_USERS;
    const previous = await readFetchState(kv);
    const next = {};
    const newlyDown = [];
    for (const f of result.failures) {
      const prev = previous[f.name] || { n: 0, alerted: false };
      const n = prev.n + 1;
      let alerted = prev.alerted;
      if (!alerted && n >= FETCH_FAILED_THRESHOLD) {
        alerted = true;
        if (!newlyDown.some((c) => c.name === f.name)) newlyDown.push({ name: f.name, n, reason: shortReason(f.reason) || (f.kind === 'invalid' ? 'flux invalide' : 'requête en échec') });
      }
      next[f.name] = { n, alerted };
    }
    const recovered = Object.keys(previous).filter((name) => previous[name].alerted && !next[name]).map((name) => ({ name }));
    await kv.put(FETCH_STATE_KEY, JSON.stringify(next)).catch(() => {});
    if (newlyDown.length) {
      await notifySlack(env, {
        event: 'fetch.failed', level: 'error',
        title: newlyDown.length + ' ' + plural(newlyDown.length, 'source EPG en échec', 'sources EPG en échec') + (newlyDown.length >= FETCH_SYSTEMIC_COUNT ? ' — panne probable côté fournisseur' : ''),
        lines: listLines(newlyDown, (c) => c.name + ' — ' + c.reason + (c.n > 1 ? ' (' + c.n + ' fois de suite)' : '')),
        link: appLink(env, 'Ouvrir EPG Doctor'), threadKey: 'epg-fetch',
        dedupeKey: 'fetch:down:' + newlyDown.map((c) => c.name).sort().join(',').slice(0, 120) + ':' + dayKey(),
      });
    }
    if (recovered.length) {
      await notifySlack(env, {
        event: 'fetch.recovered', level: 'success',
        title: recovered.length + ' ' + plural(recovered.length, 'source EPG récupérée', 'sources EPG récupérées'),
        lines: listLines(recovered, (c) => c.name), threadKey: 'epg-fetch',
        dedupeKey: 'fetch:ok:' + recovered.map((c) => c.name).sort().join(',').slice(0, 120) + ':' + dayKey(),
      });
    }
    return { failing: newlyDown.length, recovered: recovered.length };
  } catch (err) {
    console.error('notifyRefreshFailures failed', String(err));
    return { failing: 0, recovered: 0 };
  }
}

// ---- cron.failed (a scheduled job crashed) ----
export function slackCronFailed(env, kind, message) {
  return notifySlack(env, {
    event: 'cron.failed', level: 'error', title: 'Tâche planifiée en échec : ' + kind,
    fields: [{ label: 'Tâche', value: String(kind) }, { label: 'Erreur', value: String(message || 'inconnue').slice(0, 300) }],
    link: appLink(env, 'Ouvrir EPG Doctor'), dedupeKey: 'cron:failed:' + kind + ':' + dayKey(), dedupeTtl: 21600,
  });
}

// Fire-and-forget from a request handler: never awaited on the critical path when a ctx exists.
export function slackLater(ctx, promise) {
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(promise);
  return promise;
}

// ---- audit : accès et comptes (e-mails et jetons jamais dans le message) ----
export function slackImpersonation(env, user, ttlHours) {
  return notifySlack(env, {
    event: 'auth.impersonation', level: 'warning', title: 'Session ouverte « en tant que » ' + user.name,
    text: 'La clé maître a ouvert une session au nom de cet utilisateur.',
    fields: [{ label: 'Utilisateur', value: user.name }, { label: 'Durée', value: ttlHours + ' h' }],
    dedupeKey: 'impersonation:' + user.id, dedupeTtl: 60, threadKey: 'audit-access',
  });
}

// Connexion d'un utilisateur (Cédric, 2026-11-12 : « une notification dans Slack quand un utilisateur se connecte »).
// Un message par connexion par mot de passe ; ni e-mail ni jeton. dedupeKey court (double clic, double envoi).
export function slackLogin(env, user, firstAccess) {
  return notifySlack(env, {
    event: 'auth.login', level: 'info',
    title: (firstAccess ? 'Premier accès : ' : 'Connexion : ') + user.name,
    fields: [{ label: 'Utilisateur', value: user.name }, { label: 'Droit', value: user.isAdmin === true ? 'admin' : 'standard' }],
    link: appLink(env, 'Ouvrir EPG Doctor'),
    dedupeKey: 'login:' + user.id, dedupeTtl: 60,
  });
}

export function slackUserEvent(env, kind, user, extra) {
  const titles = {
    'user.created': 'Compte créé : ' + user.name,
    'user.deleted': 'Compte supprimé : ' + user.name,
    'user.admin_granted': 'Droit admin accordé à ' + user.name,
    'user.admin_revoked': 'Droit admin retiré à ' + user.name,
    'user.token_regenerated': 'Jeton régénéré pour ' + user.name,
    'user.deactivated': 'Compte désactivé : ' + user.name,
    'user.reactivated': 'Compte réactivé : ' + user.name,
  };
  const level = kind === 'user.admin_granted' || kind === 'user.deleted' ? 'warning' : 'info';
  return notifySlack(env, {
    event: kind, level, title: titles[kind] || kind, text: extra || undefined,
    dedupeKey: kind + ':' + user.id, dedupeTtl: 60, threadKey: 'audit-access',
  });
}

// ---- watchdog : cron bloqué, chaîne non actualisée, taille D1 ----
export function slackCronStuck(env, runs) {
  return notifySlack(env, {
    event: 'cron.stuck', level: 'error',
    title: runs.length + ' ' + plural(runs.length, 'tâche planifiée démarrée', 'tâches planifiées démarrées') + ' sans fin',
    text: 'Un « démarré » sans « terminé » au bout d’une heure : le Worker a probablement été arrêté par la limite de CPU.',
    lines: listLines(runs, (r) => r.kind + ' — démarrée le ' + fmtFrUtc(r.started_at) + ' UTC'),
    link: appLink(env, 'Ouvrir EPG Doctor'), dedupeKey: 'cron:stuck:' + runs.map((r) => r.id).join(',').slice(0, 120), dedupeTtl: 86400, threadKey: 'cron-health',
  });
}

export function slackStaleChannels(env, channels, hours) {
  return notifySlack(env, {
    event: 'channel.stale', level: 'warning',
    title: channels.length + ' ' + plural(channels.length, 'chaîne non actualisée', 'chaînes non actualisées') + ' depuis plus de ' + hours + ' h',
    text: 'Le contrôle quotidien n’a pas mis ces chaînes à jour.',
    lines: listLines(channels, (c) => c.name + ' — ' + (c.lastCheckedAt ? 'dernière vérification le ' + fmtFrUtc(c.lastCheckedAt) + ' UTC' : 'jamais vérifiée')),
    link: appLink(env, 'Ouvrir EPG Doctor'), threadKey: 'channel-stale',
    dedupeKey: 'stale:' + channels.map((c) => c.id).sort().join(',').slice(0, 120),
  });
}

export function slackStaleRecovered(env, channels) {
  return notifySlack(env, {
    event: 'channel.stale_recovered', level: 'success',
    title: channels.length + ' ' + plural(channels.length, 'chaîne de nouveau actualisée', 'chaînes de nouveau actualisées'),
    lines: listLines(channels, (c) => c.name), threadKey: 'channel-stale',
    dedupeKey: 'stale-ok:' + channels.map((c) => c.id).sort().join(',').slice(0, 120),
  });
}

export function slackD1Size(env, level, usedMb, limitMb) {
  const pct = Math.round((usedMb / limitMb) * 100);
  const ok = level === 'ok';
  return notifySlack(env, {
    event: ok ? 'd1.size_ok' : 'd1.size_high', level: ok ? 'success' : (level === 'critical' ? 'error' : 'warning'),
    title: ok ? 'Taille de la base D1 revenue à la normale' : 'Base D1 à ' + pct + ' % de sa limite',
    fields: [{ label: 'Taille', value: Math.round(usedMb) + ' Mo' }, { label: 'Limite configurée', value: limitMb + ' Mo' }],
    text: ok ? undefined : 'Pensez à vérifier la rétention des données ou le plan D1.',
    threadKey: 'd1-size', dedupeKey: 'd1:' + level + ':' + new Date().toISOString().slice(0, 10), dedupeTtl: 86400,
  });
}

// ---- digest quotidien ----
export function slackDigest(env, d) {
  return notifySlack(env, {
    event: 'digest.daily', level: d.issues.length ? 'warning' : 'info',
    title: 'Résumé EPG Doctor — ' + d.date,
    fields: d.fields, lines: d.issues.length ? listLines(d.issues, (x) => x) : undefined,
    text: d.issues.length ? undefined : 'Aucun point ouvert.',
    link: appLink(env, 'Ouvrir EPG Doctor'), dedupeKey: 'digest:' + d.date, dedupeTtl: 86400,
  });
}

// ---- sonde de flux en direct ----
export function slackStreamDown(env, streams) {
  return notifySlack(env, {
    event: 'stream.down', level: 'error',
    title: streams.length + ' ' + plural(streams.length, 'flux en direct en panne', 'flux en direct en panne'),
    text: 'Sonde côté serveur (lecture de la playlist toutes les 5 min, deux échecs de suite).',
    lines: listLines(streams, (s) => s.name + ' — ' + s.reason),
    link: appLink(env, 'Ouvrir EPG Doctor'), threadKey: 'stream-health',
    dedupeKey: 'stream:down:' + streams.map((s) => s.id).sort().join(',').slice(0, 120), dedupeTtl: 1800,
  });
}

export function slackStreamRecovered(env, streams) {
  return notifySlack(env, {
    event: 'stream.recovered', level: 'success',
    title: streams.length + ' ' + plural(streams.length, 'flux en direct rétabli', 'flux en direct rétablis'),
    lines: listLines(streams, (s) => s.name + (s.since ? ' — en panne depuis ' + s.since.slice(11, 16) + ' UTC' : '')),
    threadKey: 'stream-health',
    dedupeKey: 'stream:ok:' + streams.map((s) => s.id).sort().join(',').slice(0, 120), dedupeTtl: 1800,
  });
}

// ---- synchro des ad breaks OKAST ----
export function slackOkastSyncFailed(env, channels) {
  return notifySlack(env, {
    event: 'okast.adbreaks_sync_failed', level: 'warning',
    title: channels.length + ' ' + plural(channels.length, 'chaîne', 'chaînes') + ' : synchro des ad breaks OKAST en échec',
    text: 'La synchro quotidienne (04:00 UTC) n’a pas pu lire la grille de diffusion chez OKAST. Les coupures déjà en base restent inchangées.',
    lines: listLines(channels, (c) => c.name + ' — ' + c.reason),
    link: appLink(env, 'Ouvrir EPG Doctor'), threadKey: 'okast-adbreaks-sync',
    dedupeKey: 'okast:sync:fail:' + channels.map((c) => c.id).sort().join(',').slice(0, 120) + ':' + dayKey(), dedupeTtl: 86400,
  });
}

export function slackOkastSyncRecovered(env, channels) {
  return notifySlack(env, {
    event: 'okast.adbreaks_sync_recovered', level: 'success',
    title: 'Synchro des ad breaks OKAST rétablie (' + channels.length + ' ' + plural(channels.length, 'chaîne', 'chaînes') + ')',
    lines: listLines(channels, (c) => c.name),
    threadKey: 'okast-adbreaks-sync',
    dedupeKey: 'okast:sync:ok:' + channels.map((c) => c.id).sort().join(',').slice(0, 120) + ':' + dayKey(), dedupeTtl: 86400,
  });
}
