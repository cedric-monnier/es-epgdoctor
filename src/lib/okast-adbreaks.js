// okast-adbreaks.js — synchro des ad breaks depuis l'API OKAST (1.10.24).
//
// OKAST expose GET /okast/analytics/fast_channel/{uuid}/all_adbreak_played : une ligne par coupure
// pub de la GRILLE de diffusion (ce que le playout est programmé pour diffuser, pas une mesure
// d'audience), heures en UTC. Les lignes ont la forme du rapport CSV « ad_break_scte_report » que
// l'import manuel sait déjà lire (date, start_time, duration_s, name) ; elles alimentent donc la
// même table ad_load_breaks et tout ce qui en dérive (Ad Load, croisement EPG, fill rate).
//
// Contraintes de l'API : période de 31 jours au plus (bornes comprises), end_date au plus
// aujourd'hui + 30 jours, seules les entrées qui commencent ET finissent dans la période sont
// comptées. D'où : fenêtres qui se chevauchent d'un jour, et aucune suppression sur le dernier jour.
//
// Règles de la synchro :
//  - le passé n'est jamais supprimé : upsert seulement, l'identifiant stable (stable_id) et le
//    nombre d'avails d'un import CSV précédent sont conservés ;
//  - le futur est remplacé : une coupure planifiée qui a disparu de la grille est retirée ;
//  - une erreur de lecture n'écrit et ne supprime RIEN pour la chaîne concernée ;
//  - une clé API OKAST PROPRE À CHAQUE CHAÎNE (elles viennent de plateformes OKAST différentes), stockée à part
//    de la fiche de la source ; repli sur le secret OKAST_API_KEY pour une chaîne sans clé (Europa Specials) ;
//  - sans clé du tout pour une chaîne, elle est ignorée (aucune erreur) ;
//  - les alertes Slack (lib/slack.js) ne partent que sur un changement d'état.

import { VERSION } from '../version.js';
import { listSources, getSourceOkastApiKey } from '../models/sources.js';
import { upsertAdLoadBreaks, getAdLoadBreaksRange, deleteAdLoadBreaksByStarts } from '../models/adload.js';
import { slackOkastSyncFailed, slackOkastSyncRecovered } from './slack.js';

export const OKAST_API_BASE = 'https://api.okast.tv';
export const SYNC_DAYS_BACK = 3;
export const SYNC_DAYS_AHEAD = 30;
export const MAX_WINDOW_DAYS = 31;
const FETCH_TIMEOUT_MS = 20000;
const UPSERT_CHUNK = 400;
const STATE_KEY = 'slack_okast_sync_state';
const DAY_MS = 86400000;

export class OkastApiError extends Error {
  constructor(message, status) { super(message); this.name = 'OkastApiError'; this.status = status || 0; }
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayStartMs = (ms) => Date.parse(ymd(ms) + 'T00:00:00.000Z');

/** Découpe [startYmd, endYmd] en fenêtres de 31 jours au plus, chacune recouvrant la précédente d'un jour. */
export function buildWindows(startYmd, endYmd) {
  const s = Date.parse(startYmd + 'T00:00:00Z');
  const e = Date.parse(endYmd + 'T00:00:00Z');
  if (!Number.isFinite(s) || !Number.isFinite(e) || s > e) return [];
  const out = [];
  let cur = s;
  for (;;) {
    const last = Math.min(cur + (MAX_WINDOW_DAYS - 1) * DAY_MS, e);
    out.push({ start: ymd(cur), end: ymd(last) });
    if (last >= e) break;
    cur = last; // chevauchement d'un jour : une coupure à cheval sur la jointure reste entière dans la fenêtre suivante
  }
  return out;
}

/** Lignes de l'API -> lignes ad_load_breaks (UTC, nom « unknown » ignoré, doublons : le dernier gagne). */
export function mapAdBreakRows(data) {
  const byStart = new Map();
  let skipped = 0;
  for (const r of Array.isArray(data) ? data : []) {
    const date = r && typeof r.date === 'string' ? r.date : '';
    const time = r && typeof r.start_time === 'string' ? r.start_time : '';
    const dur = Number(r && r.duration_s);
    const ms = Date.parse(date + 'T' + time + 'Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}:\d{2}$/.test(time) || Number.isNaN(ms) || !Number.isFinite(dur) || dur < 0) { skipped++; continue; }
    const name = typeof r.name === 'string' && r.name.trim() && r.name.trim() !== 'unknown' ? r.name.trim() : null;
    const breakStart = new Date(ms).toISOString();
    byStart.set(breakStart, { date, break_start: breakStart, break_duration_s: dur, avails_number: null, break_name: name });
  }
  return { rows: Array.from(byStart.values()).sort((a, b) => a.break_start.localeCompare(b.break_start)), skipped };
}

/** Lit une fenêtre. Lève OkastApiError avec un message exploitable (jamais la clé). */
export async function fetchAdBreaksWindow(env, fastChannelUuid, start, end, fetchFn = fetch, apiKey = env.OKAST_API_KEY) {
  const base = String(env.OKAST_API_BASE || OKAST_API_BASE).replace(/\/+$/, '');
  const url = base + '/okast/analytics/fast_channel/' + encodeURIComponent(fastChannelUuid) + '/all_adbreak_played?start_date=' + start + '&end_date=' + end;
  let res;
  try {
    res = await fetchFn(url, { headers: { 'okast-api-authorization': apiKey, Accept: 'application/json', 'User-Agent': 'es-epgdoctor/' + VERSION }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) {
    throw new OkastApiError(e && e.name === 'TimeoutError' ? 'délai dépassé (OKAST ne répond pas)' : 'OKAST injoignable', 0);
  }
  if (res.status === 401) throw new OkastApiError('clé API OKAST absente, désactivée ou expirée (401)', 401);
  if (res.status === 403) throw new OkastApiError('clé API OKAST inconnue (403)', 403);
  if (res.status === 429) throw new OkastApiError('limite de débit OKAST atteinte (429)', 429);
  if (res.status === 400) {
    const body = (await res.text().catch(() => '')).trim().slice(0, 120);
    throw new OkastApiError(body === 'unknown fast_channel_uuid' ? 'identifiant FAST inconnu chez OKAST, d’une autre organisation, ou chaîne sans grille par défaut' : 'requête refusée par OKAST (400) : ' + body, 400);
  }
  if (!res.ok) throw new OkastApiError('OKAST a répondu HTTP ' + res.status, res.status);
  let json;
  try { json = await res.json(); } catch { throw new OkastApiError('réponse OKAST illisible', res.status); }
  if (!json || json.type !== 'all_adbreak_played' || !Array.isArray(json.data)) throw new OkastApiError('réponse OKAST inattendue (type « ' + (json && json.type) + ' »)', res.status);
  return json.data;
}

/** Clé de la chaîne, sinon clé globale (secret du Worker), sinon null. `origin` dit laquelle des deux a été prise. */
export async function resolveOkastApiKey(env, source) {
  const own = await getSourceOkastApiKey(env.EPGDOCTOR_USERS, source && source.id);
  if (own) return { key: own, origin: 'channel' };
  if (env.OKAST_API_KEY) return { key: env.OKAST_API_KEY, origin: 'global' };
  return null;
}

/** Empreinte d'une clé (4 derniers caractères et longueur), jamais la clé. */
export function keyHint(key) { return key ? '\u2026' + String(key).slice(-4) + ' (' + String(key).length + ' car.)' : ''; }

/**
 * Plusieurs fiches peuvent partager le même channelId (même chaîne, plusieurs URL d'EPG). On prend celle qui
 * porte le réglage OKAST — d'abord celle qui a aussi une clé —, la plus récemment vérifiée en cas d'égalité.
 */
export function pickOkastSource(sources, channelId) {
  const withUuid = (sources || []).filter((s) => s.channelId === channelId && s.okastFastChannelUuid);
  withUuid.sort((a, b) => (b.okastApiKeySet ? 1 : 0) - (a.okastApiKeySet ? 1 : 0) || (b.lastCheckedAt || '').localeCompare(a.lastCheckedAt || ''));
  return withUuid[0] || null;
}

/**
 * Synchronise une chaîne. Ne touche à rien si une fenêtre échoue (l'erreur remonte).
 * @returns {{ start, end, fetched, upserted, deleted, skipped }}
 */
export async function syncChannelAdBreaks(env, source, opts = {}) {
  const { fetchFn = fetch, nowMs = Date.now(), daysBack = SYNC_DAYS_BACK, daysAhead = SYNC_DAYS_AHEAD } = opts;
  if (!source || !source.channelId || !source.okastFastChannelUuid) throw new OkastApiError('identifiant FAST OKAST non renseigné pour cette chaîne', 0);
  const resolved = await resolveOkastApiKey(env, source);
  if (!resolved) throw new OkastApiError('aucune clé API OKAST pour cette chaîne (onglet Check)', 0);
  const apiKey = resolved.key;
  const start = ymd(nowMs - daysBack * DAY_MS);
  const end = ymd(nowMs + daysAhead * DAY_MS);

  const all = [];
  try {
    for (const w of buildWindows(start, end)) {
      all.push(...await fetchAdBreaksWindow(env, source.okastFastChannelUuid, w.start, w.end, fetchFn, apiKey));
    }
  } catch (e) {
    // Pour les refus de clé : dit quelle clé a été envoyée (empreinte seulement), pour comparer avec la bonne.
    if (e instanceof OkastApiError && (e.status === 401 || e.status === 403)) {
      e.keyDetail = (resolved.origin === 'channel' ? 'clé de la chaîne ' : 'clé globale du Worker (OKAST_API_KEY), la chaîne n\u2019a pas la sienne ') + keyHint(apiKey);
    }
    throw e;
  }
  const { rows, skipped } = mapAdBreakRows(all);

  // Coupures futures disparues de la grille : retirées, sauf le dernier jour de la période (l'API y
  // écarte les coupures à cheval sur la borne, leur absence ne prouve rien).
  const nowIso = new Date(nowMs).toISOString();
  const deleteUntilIso = new Date(dayStartMs(nowMs + daysAhead * DAY_MS)).toISOString();
  const seen = new Set(rows.map((r) => r.break_start));
  const existing = await getAdLoadBreaksRange(env.DB, source.channelId, nowIso, deleteUntilIso);
  const stale = existing.filter((r) => !seen.has(r.break_start)).map((r) => r.break_start);
  const { deleted } = await deleteAdLoadBreaksByStarts(env.DB, source.channelId, stale);

  let upserted = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const r = await upsertAdLoadBreaks(env.DB, { channelId: source.channelId, channelUuid: source.id, rows: rows.slice(i, i + UPSERT_CHUNK), preserveAvails: true });
    upserted += r.upserted;
  }
  return { start, end, fetched: all.length, upserted, deleted, skipped };
}

async function readState(kv) {
  try { const raw = await kv.get(STATE_KEY); const p = raw ? JSON.parse(raw) : {}; return p && typeof p === 'object' ? p : {}; } catch { return {}; }
}

/** Cron quotidien : toutes les chaînes qui ont un identifiant FAST OKAST. */
export async function runOkastAdBreaksSync(env, deps = {}) {
  const out = { attempted: 0, synced: 0, failed: 0, upserted: 0, deleted: 0, failures: [] };
  const kv = env.EPGDOCTOR_USERS;
  if (!kv || !env.DB) return { ...out, skipped: 'binding manquant' };
  // Chaînes avec un identifiant FAST ET une clé (la leur, ou le secret global à défaut).
  const sources = (await listSources(kv)).filter((s) => s.channelId && s.okastFastChannelUuid && (s.okastApiKeySet || env.OKAST_API_KEY));
  if (!sources.length) return { ...out, skipped: 'aucune chaîne avec identifiant FAST et clé API OKAST' };

  const prev = await readState(kv);
  const next = {};
  const newlyFailing = []; const recovered = [];
  for (const s of sources) {
    out.attempted++;
    try {
      const r = await syncChannelAdBreaks(env, s, deps);
      out.synced++; out.upserted += r.upserted; out.deleted += r.deleted;
      if (prev[s.id]) recovered.push({ id: s.id, name: s.name });
    } catch (e) {
      const reason = e && e.message ? e.message : String(e);
      out.failed++; out.failures.push({ channel: s.name, reason });
      next[s.id] = { since: prev[s.id] ? prev[s.id].since : new Date().toISOString(), reason };
      if (!prev[s.id]) newlyFailing.push({ id: s.id, name: s.name, reason });
    }
  }
  try { await kv.put(STATE_KEY, JSON.stringify(next)); } catch { /* best-effort */ }
  if (newlyFailing.length) await slackOkastSyncFailed(env, newlyFailing);
  if (recovered.length) await slackOkastSyncRecovered(env, recovered);
  return out;
}
