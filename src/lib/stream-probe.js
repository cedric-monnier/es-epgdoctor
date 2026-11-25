// stream-probe.js — sonde de flux en direct (cron "*/5 * * * *"). Pour chaque chaîne qui a une
// URL de lecteur (playerUrl), le Worker lit la playlist HLS comme un lecteur le ferait :
//   1. playlist maître (ou playlist média directe) : statut HTTP ;
//   2. rendition la plus légère : au moins un segment, pas de #EXT-X-ENDLIST ;
//   3. deuxième lecture de cette playlist un peu plus tard (même URL, donc même session SSAI) :
//      le numéro de séquence ou le dernier segment doit avoir avancé, sinon la playlist est figée.
// Aucun segment n'est téléchargé : une session SSAI toute fraîche n'a pas encore ses segments
// publiés (c'est ce qui avait faussé un diagnostic en 1.10.10), seul le niveau playlist est fiable.
// Une panne n'est annoncée qu'après PROBE_FAILS_BEFORE_ALERT échecs de suite (10 min), et le
// rétablissement une seule fois. Les alertes passent par lib/slack.js.

import { listSources } from '../models/sources.js';
import { slackStreamDown, slackStreamRecovered } from './slack.js';

export const PROBE_FAILS_BEFORE_ALERT = 2;
export const PROBE_MAX_CHANNELS = 12;
const PROBE_TIMEOUT_MS = 8000;
const STATE_KEY = 'slack_stream_probe_state';
const UA = 'EPGDoctor-StreamProbe/1';

export function parseMasterVariants(text, baseUrl) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/) || [])[1]) || 0;
    let j = i + 1;
    while (j < lines.length && (!lines[j].trim() || lines[j].startsWith('#'))) j++;
    if (j < lines.length) {
      try { out.push({ bandwidth: bw, url: new URL(lines[j].trim(), baseUrl).href }); } catch { /* unusable line */ }
    }
  }
  return out.sort((a, b) => a.bandwidth - b.bandwidth);
}

export function parseMediaPlaylist(text) {
  const lines = String(text || '').split(/\r?\n/);
  let mediaSequence = 0; let targetDuration = 0; let segments = 0; let lastSegment = null; let endList = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) mediaSequence = Number(l.slice(22)) || 0;
    else if (l.startsWith('#EXT-X-TARGETDURATION:')) targetDuration = Number(l.slice(22)) || 0;
    else if (l === '#EXT-X-ENDLIST') endList = true;
    else if (l && l[0] !== '#') { segments++; lastSegment = l; }
  }
  return { mediaSequence, targetDuration, segments, lastSegment, endList };
}

async function getText(fetchFn, url) {
  const res = await fetchFn(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: 'follow' });
  return { status: res.status, text: res.ok ? await res.text() : '' };
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// -> { ok: true } | { ok: false, reason }
export async function probeStream(playerUrl, deps = {}) {
  const fetchFn = deps.fetchFn || fetch;
  const sleep = deps.sleep || realSleep;
  try {
    const master = await getText(fetchFn, playerUrl);
    if (master.status !== 200) return { ok: false, reason: 'playlist maître : HTTP ' + master.status };
    let mediaUrl = playerUrl;
    let first = master.text;
    if (master.text.includes('#EXT-X-STREAM-INF')) {
      const variants = parseMasterVariants(master.text, playerUrl);
      if (!variants.length) return { ok: false, reason: 'playlist maître sans rendition' };
      mediaUrl = variants[0].url;
      const a = await getText(fetchFn, mediaUrl);
      if (a.status !== 200) return { ok: false, reason: 'playlist média : HTTP ' + a.status };
      first = a.text;
    }
    const A = parseMediaPlaylist(first);
    if (!A.segments) return { ok: false, reason: 'playlist sans segment' };
    if (A.endList) return { ok: false, reason: 'playlist terminée (ENDLIST)' };
    // Deux lectures séparées d'un peu plus qu'un segment : une playlist en direct a avancé.
    await sleep(Math.min(20000, Math.max(11000, Math.ceil((A.targetDuration || 9) * 1250))));
    const b = await getText(fetchFn, mediaUrl);
    if (b.status !== 200) return { ok: false, reason: 'playlist média : HTTP ' + b.status };
    const B = parseMediaPlaylist(b.text);
    if (!B.segments) return { ok: false, reason: 'playlist sans segment' };
    if (B.mediaSequence === A.mediaSequence && B.lastSegment === A.lastSegment) return { ok: false, reason: 'playlist figée (aucun nouveau segment en ' + Math.round(Math.min(20000, Math.max(11000, (A.targetDuration || 9) * 1250)) / 1000) + ' s)' };
    return { ok: true };
  } catch (e) {
    const name = e && e.name;
    return { ok: false, reason: name === 'TimeoutError' || name === 'AbortError' ? 'délai dépassé (' + PROBE_TIMEOUT_MS / 1000 + ' s)' : 'serveur injoignable' };
  }
}

async function readState(kv) {
  try { const raw = await kv.get(STATE_KEY); const p = raw ? JSON.parse(raw) : {}; return p && typeof p === 'object' ? p : {}; } catch { return {}; }
}

export async function runStreamProbe(env, deps = {}, nowMs = Date.now()) {
  const out = { probed: 0, down: 0, recovered: 0 };
  const kv = env.EPGDOCTOR_USERS;
  if (!kv || env.STREAM_PROBE_ENABLED === '0') return out;
  const sources = (await listSources(kv)).filter((s) => s.channelId && s.playerUrl).slice(0, PROBE_MAX_CHANNELS);
  if (!sources.length) return out;
  const state = await readState(kv);
  const results = await Promise.all(sources.map(async (s) => [s, await probeStream(s.playerUrl, deps)]));
  const next = {};
  const newlyDown = []; const recovered = [];
  for (const [s, r] of results) {
    const prev = state[s.id] || { n: 0, down: false, since: null };
    if (r.ok) {
      if (prev.down) recovered.push({ id: s.id, name: s.name, since: prev.since });
      next[s.id] = { n: 0, down: false, since: null, reason: null };
    } else {
      const n = prev.n + 1;
      let down = prev.down; let since = prev.since;
      if (!down && n >= PROBE_FAILS_BEFORE_ALERT) { down = true; since = new Date(nowMs).toISOString(); newlyDown.push({ id: s.id, name: s.name, reason: r.reason }); }
      next[s.id] = { n, down, since, reason: r.reason };
    }
  }
  try { await kv.put(STATE_KEY, JSON.stringify(next)); } catch { /* best-effort */ }
  if (newlyDown.length) await slackStreamDown(env, newlyDown);
  if (recovered.length) await slackStreamRecovered(env, recovered);
  return { probed: sources.length, down: newlyDown.length, recovered: recovered.length };
}
