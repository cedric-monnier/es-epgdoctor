// watchdog.js — surveillance horaire (cron "30 * * * *") : trois états, une alerte par CHANGEMENT.
//  1. tâche planifiée « démarrée » sans « terminée » depuis > 1 h (arrêt par la limite de CPU, que
//     le try/catch de runScheduledWithLog ne voit jamais) ;
//  2. chaîne dont la dernière vérification date de > 36 h (le cron est quotidien) ;
//  3. taille de la base D1 par rapport à la limite configurée (D1_LIMIT_MB, 500 par défaut).
// Tout est best-effort : une erreur ici ne doit jamais remonter.

import { getCronLog } from './cron-log.js';
import { listSources } from '../models/sources.js';
import { slackCronStuck, slackStaleChannels, slackStaleRecovered, slackD1Size } from './slack.js';

export const STUCK_AFTER_MS = 60 * 60 * 1000;
export const STALE_AFTER_HOURS = 36;
export const D1_WARN_RATIO = 0.7;
export const D1_CRITICAL_RATIO = 0.9;
const STATE_KEY = 'slack_watchdog_state';

async function readState(kv) {
  try {
    const raw = await kv.get(STATE_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === 'object' ? p : {};
  } catch { return {}; }
}

export function d1Level(usedMb, limitMb) {
  const r = usedMb / limitMb;
  return r >= D1_CRITICAL_RATIO ? 'critical' : (r >= D1_WARN_RATIO ? 'warning' : 'ok');
}

export async function readD1SizeMb(env) {
  try {
    const res = await env.DB.prepare('SELECT 1').run();
    const bytes = res && res.meta && res.meta.size_after;
    return typeof bytes === 'number' ? bytes / (1024 * 1024) : null;
  } catch { return null; }
}

export async function runWatchdog(env, nowMs = Date.now()) {
  const out = { stuck: 0, stale: 0, staleRecovered: 0, d1Level: null };
  const kv = env.EPGDOCTOR_USERS;
  if (!kv) return out;
  const state = await readState(kv);
  const next = { stuckAlerted: (state.stuckAlerted || []).slice(-60), stale: {}, d1Level: state.d1Level || 'ok' };

  try {
    const log = await getCronLog(kv);
    const stuck = log.filter((e) => !e.completed_at && nowMs - Date.parse(e.started_at) > STUCK_AFTER_MS && !next.stuckAlerted.includes(e.id));
    if (stuck.length) {
      await slackCronStuck(env, stuck);
      next.stuckAlerted.push(...stuck.map((e) => e.id));
    }
    out.stuck = stuck.length;
  } catch (e) { console.error('[watchdog] stuck check failed', String(e)); }

  try {
    const sources = (await listSources(kv)).filter((s) => s.channelId);
    const limit = STALE_AFTER_HOURS * 3600 * 1000;
    const staleNow = sources.filter((s) => !s.lastCheckedAt || nowMs - Date.parse(s.lastCheckedAt) > limit);
    const prevStale = state.stale || {};
    for (const s of staleNow) next.stale[s.id] = true;
    const newly = staleNow.filter((s) => !prevStale[s.id]);
    const recovered = sources.filter((s) => prevStale[s.id] && !next.stale[s.id]);
    if (newly.length) await slackStaleChannels(env, newly, STALE_AFTER_HOURS);
    if (recovered.length) await slackStaleRecovered(env, recovered);
    out.stale = newly.length; out.staleRecovered = recovered.length;
  } catch (e) { console.error('[watchdog] stale check failed', String(e)); next.stale = state.stale || {}; }

  try {
    if (env.DB) {
      const limitMb = Number(env.D1_LIMIT_MB) > 0 ? Number(env.D1_LIMIT_MB) : 500;
      const usedMb = await readD1SizeMb(env);
      if (usedMb != null) {
        const level = d1Level(usedMb, limitMb);
        if (level !== next.d1Level) await slackD1Size(env, level, usedMb, limitMb);
        next.d1Level = level;
        out.d1Level = level;
      }
    }
  } catch (e) { console.error('[watchdog] d1 check failed', String(e)); }

  try { await kv.put(STATE_KEY, JSON.stringify(next)); } catch { /* best-effort */ }
  return out;
}
