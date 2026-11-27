// digest.js — résumé quotidien Slack (digest.daily), lancé par le cron horaire à l'heure
// DIGEST_UTC_HOUR (6 par défaut = 8 h 30 à Paris l'été, 7 h 30 l'hiver). Règle du brief : rien n'est
// envoyé quand il n'y a rien à dire, c'est-à-dire ni point ouvert ni session Stream sur 24 h.

import { getCronLog } from './cron-log.js';
import { listSources } from '../models/sources.js';
import { readD1SizeMb } from './watchdog.js';
import { slackDigest } from './slack.js';

const DAY_MS = 24 * 3600 * 1000;

async function readJson(kv, key) {
  try { const raw = await kv.get(key); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function fmtDuration(s) {
  const m = Math.round(s / 60);
  return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min';
}

async function streamSummary(env, sinceIso) {
  if (!env.DB) return null;
  try {
    const { results } = await env.DB.prepare('SELECT duration_s, metrics_json FROM stream_sessions WHERE started_at >= ? ORDER BY started_at DESC LIMIT 500').bind(sinceIso).all();
    let totalS = 0; let stalls = 0; let withErrors = 0;
    for (const r of results || []) {
      totalS += r.duration_s || 0;
      let m = {};
      try { m = JSON.parse(r.metrics_json || '{}'); } catch { /* ignore */ }
      stalls += m.bufferingCount || 0;
      if (Array.isArray(m.errors) && m.errors.length) withErrors++;
    }
    return { sessions: (results || []).length, totalS, stalls, withErrors };
  } catch { return null; }
}

// Pure builder: returns null when there is nothing to say.
export async function buildDigest(env, nowMs = Date.now()) {
  const kv = env.EPGDOCTOR_USERS;
  if (!kv) return null;
  const issues = [];
  const fields = [];
  const sources = (await listSources(kv)).filter((s) => s.channelId);
  const nameOf = (id) => (sources.find((s) => s.channelId === id || s.id === id) || {}).name || id;

  const runway = await readJson(kv, 'epg_runway_alert_state');
  const low = Object.keys(runway).filter((id) => runway[id] === 'low');
  if (low.length) issues.push(low.length + ' ' + (low.length > 1 ? 'chaînes' : 'chaîne') + ' sous 24 h d’EPG à venir : ' + low.slice(0, 6).map(nameOf).join(', ') + (low.length > 6 ? '…' : ''));

  const wd = await readJson(kv, 'slack_watchdog_state');
  const stale = Object.keys(wd.stale || {});
  if (stale.length) issues.push(stale.length + ' ' + (stale.length > 1 ? 'chaînes non actualisées' : 'chaîne non actualisée') + ' depuis plus de 36 h : ' + stale.slice(0, 6).map(nameOf).join(', '));

  const ff = await readJson(kv, 'slack_fetch_failures_state');
  const failing = Object.keys(ff).filter((n) => ff[n] && ff[n].alerted);
  if (failing.length) issues.push(failing.length + ' ' + (failing.length > 1 ? 'sources EPG en échec' : 'source EPG en échec') + ' : ' + failing.slice(0, 12).map((n) => n + (ff[n].n > 1 ? ' (' + ff[n].n + ' j)' : '')).join(', ') + (failing.length > 12 ? '…' : ''));

  const probe = await readJson(kv, 'slack_stream_probe_state');
  const down = Object.keys(probe).filter((id) => probe[id] && probe[id].down);
  if (down.length) issues.push(down.length + ' ' + (down.length > 1 ? 'flux en direct en panne' : 'flux en direct en panne') + ' : ' + down.slice(0, 6).map((id) => nameOf(id) + ' (' + (probe[id].reason || '?') + ')').join(', '));

  const log = (await getCronLog(kv)).filter((e) => nowMs - Date.parse(e.started_at) < DAY_MS);
  const lastRefresh = [...log].reverse().find((e) => e.kind === 'channel-refresh' && e.completed_at && e.result);
  if (lastRefresh) {
    const r = lastRefresh.result;
    fields.push({ label: 'Actualisation', value: (r.succeeded ?? 0) + ' / ' + (r.attempted ?? 0) + ' chaînes' + ((r.invalid || r.failed) ? ' (' + ((r.invalid || 0) + (r.failed || 0)) + ' en échec)' : '') });
  }
  const crashed = log.filter((e) => e.error);
  if (crashed.length) issues.push(crashed.length + ' tâche(s) planifiée(s) en erreur sur 24 h : ' + [...new Set(crashed.map((e) => e.kind))].join(', '));
  const stuck = log.filter((e) => !e.completed_at && nowMs - Date.parse(e.started_at) > 3600 * 1000);
  if (stuck.length) issues.push(stuck.length + ' tâche(s) planifiée(s) sans fin : ' + [...new Set(stuck.map((e) => e.kind))].join(', '));

  const stream = await streamSummary(env, new Date(nowMs - DAY_MS).toISOString());
  if (stream && stream.sessions) {
    fields.push({ label: 'Sessions Stream (24 h)', value: stream.sessions + ' — ' + fmtDuration(stream.totalS) + ' de lecture' });
    if (stream.stalls) fields.push({ label: 'Arrêts de lecture', value: String(stream.stalls) });
    if (stream.withErrors) issues.push(stream.withErrors + ' session(s) Stream avec erreurs lecteur');
  }

  const usedMb = env.DB ? await readD1SizeMb(env) : null;
  const limitMb = Number(env.D1_LIMIT_MB) > 0 ? Number(env.D1_LIMIT_MB) : 500;
  if (usedMb != null) fields.push({ label: 'Base D1', value: Math.round(usedMb) + ' Mo (' + Math.round((usedMb / limitMb) * 100) + ' %)' });
  fields.push({ label: 'Chaînes suivies', value: String(sources.length) });

  const hadStream = stream && stream.sessions > 0;
  if (!issues.length && !hadStream) return null;
  return { date: new Date(nowMs).toISOString().slice(0, 10), issues, fields: fields.slice(0, 10) };
}

export async function runDigest(env, nowMs = Date.now()) {
  try {
    const d = await buildDigest(env, nowMs);
    if (!d) return { sent: false };
    await slackDigest(env, d);
    return { sent: true, issues: d.issues.length };
  } catch (e) {
    console.error('[digest] failed', String(e));
    return { sent: false };
  }
}
