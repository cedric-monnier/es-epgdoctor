// lib/cron-log.js — a lightweight, KV-backed record of every cron
// invocation (retention-cleanup and channel-refresh), built for one
// specific diagnostic gap: a Cloudflare CPU-time-limit kill is a hard
// platform termination. It never reaches a scheduled() handler's own
// try/catch or console.error, no matter how much logging exists
// inside the code being killed — so Cédric's report of channels
// sitting unrefreshed for 12h+, even after the earlier "log the
// error properly" fix (which only helps for errors the code itself
// can observe), needed a different kind of visibility.
//
// The trick: startCronRun() is awaited and writes a "started" entry
// to KV BEFORE any of the heavy per-channel work begins. If the
// invocation is later killed mid-run, that write has already
// completed — the entry simply never gets its completed_at/result
// filled in by completeCronRun()/failCronRun(). A "started" entry
// with no matching completion IS the diagnostic signal here, not an
// inferred absence from silence elsewhere.

const CRON_LOG_KEY = 'cron_log';
// ~10 days of history at 2 runs/day (the channel-refresh schedule as
// of 1.7.40) plus daily retention-cleanup runs — small enough to stay
// well under KV's per-key size limits without needing pagination.
const MAX_LOG_ENTRIES = 30;

async function readLog(kv) {
  if (!kv) return [];
  try {
    const raw = await kv.get(CRON_LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // A corrupted or missing entry must never break the cron itself —
    // starts fresh rather than throwing.
    return [];
  }
}

async function writeLog(kv, entries) {
  if (!kv) return;
  try {
    await kv.put(CRON_LOG_KEY, JSON.stringify(entries.slice(-MAX_LOG_ENTRIES)));
  } catch {
    // best-effort — a failed log write must never break the cron run it's trying to observe
  }
}

/**
 * Appends a "started" entry and returns its id so the caller can
 * later find and complete it. Deliberately awaited by the caller
 * BEFORE any heavy work begins — see the module header above for why
 * that ordering is the entire point.
 *
 * @param {object} kv - the EPGDOCTOR_USERS KV namespace
 * @param {string} kind - 'retention-cleanup' | 'channel-refresh'
 * @returns {Promise<string|null>} the entry id, or null if kv is unavailable
 */
export async function startCronRun(kv, kind) {
  if (!kv) return null;
  const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const entries = await readLog(kv);
  entries.push({ id, kind, started_at: new Date().toISOString(), completed_at: null, result: null, error: null });
  await writeLog(kv, entries);
  return id;
}

/** Marks a previously-started run as completed, attaching its result summary. */
export async function completeCronRun(kv, id, result) {
  if (!kv || !id) return;
  const entries = await readLog(kv);
  const entry = entries.find((e) => e.id === id);
  if (entry) {
    entry.completed_at = new Date().toISOString();
    entry.result = result ?? null;
  }
  await writeLog(kv, entries);
}

/** Marks a previously-started run as failed, attaching the error message. */
export async function failCronRun(kv, id, errorMessage) {
  if (!kv || !id) return;
  const entries = await readLog(kv);
  const entry = entries.find((e) => e.id === id);
  if (entry) {
    entry.completed_at = new Date().toISOString();
    entry.error = errorMessage || 'unknown error';
  }
  await writeLog(kv, entries);
}

/** Returns the full log, most recent entries last (same order they were appended in). */
export async function getCronLog(kv) {
  return readLog(kv);
}
