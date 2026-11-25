// 1.10.56 — get_channel_ad_breaks : coupures publicitaires d'une chaîne sur une fenêtre, une ligne par coupure
// (table ad_load_breaks), en heure locale, avec le programme à l'antenne au début de la coupure.
// Fonction pure : la lecture D1 se fait dans mcp-server.js.
import { validTz, fmtHM, DEFAULT_TZ } from './mcp-program-cards.js';

export const AD_BREAKS_MAX_WINDOW_MS = 48 * 3600 * 1000;
export const AD_BREAKS_DEFAULT_WINDOW_MS = 4 * 3600 * 1000;
export const AD_BREAKS_MAX_ROWS = 300;

function fmtHMS(ms, tz) {
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(ms));
}
function fmtDay(ms, tz) {
  return new Intl.DateTimeFormat('fr-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz }).format(new Date(ms));
}

/** @param breaks lignes ad_load_breaks ; @param programs sortie de queryProgramsInRange */
export function buildAdBreaksResult({ channelId, channelName, breaks, programs, sinceMs, untilMs, tz }) {
  const zone = validTz(tz);
  const progs = (programs || [])
    .filter((p) => p && p.start && p.end && !Number.isNaN(Date.parse(p.start)) && !Number.isNaN(Date.parse(p.end)))
    .map((p) => ({ title: String(p.title || '').slice(0, 200), s: Date.parse(p.start), e: Date.parse(p.end) }))
    .sort((a, b) => a.s - b.s);
  const rows = (breaks || [])
    .map((b) => ({ ms: Date.parse(b && b.break_start), dur: Number(b && b.break_duration_s) || 0, name: b && b.break_name }))
    .filter((b) => Number.isFinite(b.ms) && b.ms >= sinceMs && b.ms < untilMs)
    .sort((a, b) => a.ms - b.ms);
  const truncated = rows.length > AD_BREAKS_MAX_ROWS ? rows.length - AD_BREAKS_MAX_ROWS : 0;
  const shown = rows.slice(0, AD_BREAKS_MAX_ROWS);

  const list = shown.map((b, i) => {
    const p = progs.find((x) => x.s <= b.ms && b.ms < x.e);
    const prev = i > 0 ? shown[i - 1] : null;
    return {
      local_date: fmtDay(b.ms, zone),
      local_time: fmtHMS(b.ms, zone),
      start_utc: new Date(b.ms).toISOString(),
      duration_s: Math.round(b.dur * 10) / 10,
      ...(b.name ? { name: String(b.name).slice(0, 80) } : {}),
      program: p ? p.title : null,
      ...(prev ? { since_previous_min: Math.round(((b.ms - prev.ms) / 60000) * 10) / 10 } : {}),
    };
  });

  const byProgram = [];
  for (const r of list) {
    const key = r.program === null ? '(hors grille)' : r.program;
    let g = byProgram.find((x) => x.program === key);
    if (!g) { g = { program: key, breaks: 0, total_s: 0 }; byProgram.push(g); }
    g.breaks += 1;
    g.total_s = Math.round((g.total_s + r.duration_s) * 10) / 10;
  }

  const totalS = Math.round(list.reduce((a, r) => a + r.duration_s, 0) * 10) / 10;
  const summary = {
    channel: { id: channelId, name: channelName || channelId },
    window: { since: new Date(sinceMs).toISOString(), until: new Date(untilMs).toISOString() },
    timezone: zone,
    count: rows.length,
    total_s: totalS,
    by_program: byProgram,
    breaks: list,
    ...(truncated ? { truncated } : {}),
    note: rows.length === 0
      ? 'Aucune coupure enregistrée sur cette fenêtre (table ad_load_breaks) : l’inventaire n’est peut-être pas importé pour cette chaîne ou cette période.'
      : 'Coupures planifiées (inventaire importé), pas des diffusions réelles : pour les insertions réelles, voir get_channel_ssai_heatmap.',
  };
  return summary;
}

export { DEFAULT_TZ, fmtHM };
