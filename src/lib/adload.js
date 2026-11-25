// adload.js — parses the daily SCTE ad-avail report CSV and computes
// the "Ad Load Profile" — how much scheduled commercial inventory a
// channel carries, structurally (avail count, duration, load %), NOT
// how much of it is actually filled/sold. This is inventory data, not
// delivery data: no fill rate, no CPM, no revenue can be derived from
// it, and nothing downstream should imply otherwise (see the
// "avails vs ad served" distinction documented on renderAdLoad
// client-side).
//
// v1 scope: one CSV in (a fixed period, day-granularity), one profile
// out — same "no drift-tracking yet" posture as dna.js v1. Per-avail
// timestamps (break_start/break_duration) would unlock daypart-level
// load and a real regulatory-headroom check; day-granularity data
// can't answer either, and nothing here pretends otherwise.

// The source export's column names, expected in the header line
// (order-independent — looked up by name, not position, so a
// reordered or widened export doesn't silently break this).
const COL_DATE = 'date';
const COL_AVAILS_NUMBER = 'adbreaks_number';
const COL_AVAILS_DURATION_S = 'adbreaks_global_duration_s';
// Deliberately NEVER read, on purpose:
//   adbreaks_minutes_per_hour   — confirmed mislabeled: its values are
//     actually adbreaks_number/24 (an avail-COUNT rate), not real
//     minutes of avail time per hour. Trusting it would silently
//     under-report load by roughly 2.3x (10.8 real min/h vs the 4.7
//     the column claims, on the reference file this was diagnosed
//     against — fixtures/ad-load-scte-sample.csv). The real figure is
//     always recomputed here from adbreaks_global_duration_s.
//   adbreaks_global_duration_time — human-readable HH:MM:SS mirror of
//     adbreaks_global_duration_s, redundant with it and more fragile
//     to parse; the numeric column is authoritative.

/** Splits one CSV line into fields. Handles a double-quoted field
 * (with "" as an escaped quote inside it) since a provider export
 * could legitimately quote a field containing a comma — the sample
 * file doesn't need this, but a naive .split(',') would corrupt data
 * silently the day one does, which is worse than the modest extra
 * complexity here. */
export function splitCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  fields.push(cur);
  return fields;
}

/**
 * Parses the raw CSV text into validated daily rows. Never throws —
 * unparseable or out-of-range rows are skipped and reported in
 * `warnings`, so one bad line doesn't sink an otherwise-good import
 * (the same "aggregate warnings, don't spam" posture Doctor already
 * uses for EPG feeds).
 *
 * @returns {{ rows: Array<{date, avails_number, avails_duration_s}>, warnings: string[] }}
 */
export function parseAdLoadCsv(text) {
  const warnings = [];
  if (!text || !text.trim()) {
    return { rows: [], warnings: ['Fichier vide.'] };
  }

  // CRLF-safe: the real export uses \r\n line endings (confirmed on
  // fixtures/ad-load-scte-sample.csv) — split on \r?\n rather than
  // just \n, and trim each line besides, so a stray \r never ends up
  // stuck to the last field's value.
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], warnings: ['Fichier sans ligne de données (en-tête seul ou vide).'] };
  }

  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const idxDate = header.indexOf(COL_DATE);
  const idxNumber = header.indexOf(COL_AVAILS_NUMBER);
  const idxDuration = header.indexOf(COL_AVAILS_DURATION_S);

  const missing = [];
  if (idxDate === -1) missing.push(COL_DATE);
  if (idxNumber === -1) missing.push(COL_AVAILS_NUMBER);
  if (idxDuration === -1) missing.push(COL_AVAILS_DURATION_S);
  if (missing.length) {
    return { rows: [], warnings: [`Colonne(s) attendue(s) absente(s) : ${missing.join(', ')}.`] };
  }

  const byDate = new Map(); // last-wins on a duplicate date within one file, warned below
  let duplicateCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1; // 1-indexed, matches what a person sees opening the file
    const fields = splitCsvLine(lines[i]);

    const rawDate = (fields[idxDate] || '').trim();
    const rawNumber = (fields[idxNumber] || '').trim();
    const rawDuration = (fields[idxDuration] || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate + 'T00:00:00Z'))) {
      warnings.push(`Ligne ${lineNo} : date invalide ("${rawDate}") — ignorée.`);
      continue;
    }
    const availsNumber = Number(rawNumber);
    if (!Number.isFinite(availsNumber) || availsNumber < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_AVAILS_NUMBER} invalide ("${rawNumber}") — ignorée.`);
      continue;
    }
    const availsDurationS = Number(rawDuration);
    if (!Number.isFinite(availsDurationS) || availsDurationS < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_AVAILS_DURATION_S} invalide ("${rawDuration}") — ignorée.`);
      continue;
    }
    // A day with avails_number = 0 but a nonzero duration (or vice
    // versa) can't correspond to any real schedule — flagged as a
    // warning (not a hard skip) since the row might still be salvageable
    // for the other field, but the person should know the source data
    // itself looks inconsistent here, not just trust the import silently.
    if ((availsNumber === 0) !== (availsDurationS === 0)) {
      warnings.push(`Ligne ${lineNo} (${rawDate}) : ${COL_AVAILS_NUMBER}=${availsNumber} mais ${COL_AVAILS_DURATION_S}=${availsDurationS} — incohérent, importé tel quel.`);
    }

    if (byDate.has(rawDate)) duplicateCount++;
    byDate.set(rawDate, { date: rawDate, avails_number: availsNumber, avails_duration_s: availsDurationS });
  }

  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} date(s) en double dans ce fichier — dernière occurrence conservée pour chacune.`);
  }

  const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  return { rows, warnings };
}

function mean(values) {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function stdev(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Computes the Ad Load Profile from a set of daily rows (already
 * parsed, any source — a fresh import or a D1 re-read). Rows need not
 * be contiguous or sorted; this sorts and sums whatever it's given.
 * Every recomputed-vs-source-column decision documented in
 * parseAdLoadCsv's header applies transitively here — this function
 * never reads a "minutes_per_hour"-shaped field from anywhere, it
 * always derives it from avails_duration_s.
 *
 * @returns the profile object, or null if `rows` is empty — an empty
 * period has no meaningful average to report, and a null return lets
 * the caller show an explicit "no data" state rather than a
 * misleading all-zero one.
 */
export function computeAdLoadStats(rows) {
  if (!rows || !rows.length) return null;

  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const n = sorted.length;

  const numbers = sorted.map((r) => r.avails_number);
  const durationsS = sorted.map((r) => r.avails_duration_s);
  const totalDurationS = durationsS.reduce((s, v) => s + v, 0);
  const totalNumber = numbers.reduce((s, v) => s + v, 0);

  // Per-avail average duration, computed globally (total duration /
  // total count) rather than as a mean of daily averages — the two
  // differ slightly when daily avail counts vary, and the global
  // figure is the one that actually reconciles with total airtime.
  const avgAvailDurationS = totalNumber > 0 ? totalDurationS / totalNumber : null;
  // Per-DAY average avail duration (one value per day, for the stdev
  // — "how stable is the per-avail length day to day", the stat that
  // showed the ~0.2s stability on the reference file) — distinct from
  // avgAvailDurationS above, which pools every avail across the whole
  // period into one number.
  const dailyAvgDurations = sorted
    .filter((r) => r.avails_number > 0)
    .map((r) => r.avails_duration_s / r.avails_number);
  const avgAvailDurationStdevS = dailyAvgDurations.length ? stdev(dailyAvgDurations) : null;

  const series = sorted.map((r) => {
    const minutesPerHour = round1(r.avails_duration_s / 60 / 24);
    const loadPct = round1((r.avails_duration_s / 86400) * 100);
    return {
      date: r.date,
      avails_number: r.avails_number,
      avails_duration_s: round1(r.avails_duration_s),
      avail_minutes_per_hour: minutesPerHour,
      load_pct: loadPct,
    };
  });

  const loadPcts = series.map((s) => s.load_pct);
  const minutesPerHourValues = series.map((s) => s.avail_minutes_per_hour);

  return {
    period: { start: sorted[0].date, end: sorted[n - 1].date, days: n },
    avails_per_day_avg: round1(totalNumber / n),
    avails_per_day_min: Math.min(...numbers),
    avails_per_day_max: Math.max(...numbers),
    avails_per_hour_avg: round1(totalNumber / n / 24),
    avail_duration_avg_s: avgAvailDurationS != null ? round1(avgAvailDurationS) : null,
    avail_duration_stdev_s: avgAvailDurationStdevS != null ? round1(avgAvailDurationStdevS) : null,
    avail_minutes_per_day_avg: round1(totalDurationS / n / 60),
    avail_minutes_per_hour_avg: round1(mean(minutesPerHourValues)),
    avail_minutes_per_hour_min: round1(Math.min(...minutesPerHourValues)),
    avail_minutes_per_hour_max: round1(Math.max(...minutesPerHourValues)),
    load_pct_avg: round1(mean(loadPcts)),
    load_pct_min: round1(Math.min(...loadPcts)),
    load_pct_max: round1(Math.max(...loadPcts)),
    series,
  };
}

// ---------------------------------------------------------------------
// Hourly ad load — scaffolding built ahead of a real hourly export.
// Cédric asked to reuse the existing weekly heatmap component (day ×
// hour grid, see lib/heatmap.js / client/heatmap.js) to show avail
// PRESSURE by hour — whether it's flat through the day or concentrated
// at certain hours. The daily SCTE report (parseAdLoadCsv above) has
// zero intra-day information — one row per whole day — so this is
// architecturally impossible from that file; it needs a genuinely
// different, more granular source.
//
// No real hourly export exists yet at the time this was built, so the
// column format below is a WORKING ASSUMPTION, not a confirmed
// contract — mirrors the daily format's own column-naming style
// (adbreaks_number, adbreaks_*_duration_s) since that's the only
// real-world precedent available, with `hour` added. Expect to adjust
// COL_HOUR/COL_AVAILS_NUMBER_H/COL_AVAILS_DURATION_H once a real
// OKAST hourly file is seen, exactly like the daily format's own
// columns were confirmed against fixtures/ad-load-scte-sample.csv
// rather than guessed and left unverified.
const COL_HOUR = 'hour';
const COL_AVAILS_NUMBER_H = 'adbreaks_number';
const COL_AVAILS_DURATION_H = 'adbreaks_duration_s';

/**
 * Parses an hourly avail-count CSV — same shape/rigor as
 * parseAdLoadCsv, with an added `hour` column (0-23, UTC). Provisional
 * format, see the header comment above this section.
 *
 * @returns {{ rows: Array<{date, hour, avails_number, avails_duration_s}>, warnings: string[] }}
 */
export function parseAdLoadHourlyCsv(text) {
  const warnings = [];
  if (!text || !text.trim()) {
    return { rows: [], warnings: ['Fichier vide.'] };
  }

  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], warnings: ['Fichier sans ligne de données (en-tête seul ou vide).'] };
  }

  const header = splitCsvLine(lines[0]).map((h) => h.trim());
  const idxDate = header.indexOf(COL_DATE);
  const idxHour = header.indexOf(COL_HOUR);
  const idxNumber = header.indexOf(COL_AVAILS_NUMBER_H);
  const idxDuration = header.indexOf(COL_AVAILS_DURATION_H);

  const missing = [];
  if (idxDate === -1) missing.push(COL_DATE);
  if (idxHour === -1) missing.push(COL_HOUR);
  if (idxNumber === -1) missing.push(COL_AVAILS_NUMBER_H);
  if (idxDuration === -1) missing.push(COL_AVAILS_DURATION_H);
  if (missing.length) {
    return { rows: [], warnings: [`Colonne(s) attendue(s) absente(s) : ${missing.join(', ')}. Format horaire provisoire (voir lib/adload.js) — à ajuster une fois un vrai fichier OKAST vu.`] };
  }

  const byKey = new Map(); // last-wins on a duplicate (date, hour) within one file, warned below
  let duplicateCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const fields = splitCsvLine(lines[i]);

    const rawDate = (fields[idxDate] || '').trim();
    const rawHour = (fields[idxHour] || '').trim();
    const rawNumber = (fields[idxNumber] || '').trim();
    const rawDuration = (fields[idxDuration] || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate + 'T00:00:00Z'))) {
      warnings.push(`Ligne ${lineNo} : date invalide ("${rawDate}") — ignorée.`);
      continue;
    }
    const hour = Number(rawHour);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      warnings.push(`Ligne ${lineNo} : heure invalide ("${rawHour}", attendu 0-23) — ignorée.`);
      continue;
    }
    const availsNumber = Number(rawNumber);
    if (!Number.isFinite(availsNumber) || availsNumber < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_AVAILS_NUMBER_H} invalide ("${rawNumber}") — ignorée.`);
      continue;
    }
    const availsDurationS = Number(rawDuration);
    if (!Number.isFinite(availsDurationS) || availsDurationS < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_AVAILS_DURATION_H} invalide ("${rawDuration}") — ignorée.`);
      continue;
    }

    const key = rawDate + '|' + hour;
    if (byKey.has(key)) duplicateCount++;
    byKey.set(key, { date: rawDate, hour, avails_number: availsNumber, avails_duration_s: availsDurationS });
  }

  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} couple(s) date/heure en double dans ce fichier — dernière occurrence conservée pour chacun.`);
  }

  const rows = Array.from(byKey.values()).sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour);
  return { rows, warnings };
}

// ---------------------------------------------------------------------
// Break-level ad load — the next granularity up from hourly.
// break_start/break_duration have been named throughout this app
// since the daily format's own v1 comment ("would unlock daypart-
// level load and a real regulatory-headroom check") as the data that
// doesn't exist yet.
//
// Two known column formats, auto-detected from the header (order-
// independent, same "look up by name" convention as every other
// parser in this file) — NOT a version flag the caller has to pass:
//
//  1. The original provisional format (break_start/break_duration_s,
//     avails_number optional) — a working assumption built against a
//     self-generated synthetic fixture (fixtures/ad-load-breaks-sample.csv,
//     scripts/gen-ad-load-breaks-fixture.mjs) before any real export
//     existed, so the downstream cross-referencing logic could be
//     built and tested without blocking on it. Kept working rather
//     than removed, since that fixture and its own test suite
//     (verify-ad-fillrate-full-pipeline.mjs) still exercise it.
//
//  2. The REAL OKAST scheduling export, confirmed 2026-08-24
//     (ad_break_scte_report-2026-08-01-2026-08-23.csv, uploaded by
//     Cédric): date/adbreak_name/start_time/duration_s. Two
//     structural differences from the provisional format, both
//     confirmed directly rather than guessed:
//       - start_time is a bare HH:MM:SS, combined with the separate
//         date column to build the ISO timestamp — not one combined
//         column.
//       - there is no avails-count column at all, ever, because the
//         scheduling tool genuinely doesn't have that information:
//         "on n'a pas cette information dans l'outil de scheduling,
//         il crée des adbreaks d'une durée fixe, qui seront ensuite
//         remplis par l'adserver" (Cédric, 2026-08-24). avails_number
//         is simply always null for rows parsed from this format —
//         already a fully-supported, warning-free case (see
//         classifyBreakFillState/aggregation below, which already
//         treat a null avails_number as "not provided", falling back
//         to counting the break itself as one avail where a count is
//         needed at all). adbreak_name IS new, real information this
//         format carries instead — the break's fixed-duration
//         template ("Ad break 1min", "Ad break - interprogrammes"),
//         carried through as break_name.
const COL_BREAK_START = 'break_start';
const COL_BREAK_DURATION_S = 'break_duration_s';
const COL_ADBREAK_NAME = 'adbreak_name';
const COL_START_TIME = 'start_time';
const COL_DURATION_S = 'duration_s';

/**
 * Parses a break-level avail CSV — one row per ad break. Auto-detects
 * which of the two known column formats the file uses (see the
 * section comment above) from its header; a file matching neither is
 * rejected with a clear message naming both expected shapes.
 *
 * @returns {{ rows: Array<{date, break_start, break_duration_s, avails_number, break_name}>, warnings: string[] }}
 */
export function parseAdLoadBreaksCsv(text, options = {}) {
  const warnings = [];
  if (!text || !text.trim()) {
    return { rows: [], warnings: ['Fichier vide.'] };
  }

  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], warnings: ['Fichier sans ligne de données (en-tête seul ou vide).'] };
  }

  const header = splitCsvLine(lines[0]).map((h) => h.trim());

  if (header.includes(COL_BREAK_START) && header.includes(COL_BREAK_DURATION_S)) {
    return parseBreakStartFormat(lines, header);
  }
  if (header.includes(COL_START_TIME) && header.includes(COL_DURATION_S)) {
    return parseNamedBreakFormat(lines, header, options);
  }

  return {
    rows: [],
    warnings: [`Colonne(s) attendue(s) absente(s) — ni le format "${COL_BREAK_START}/${COL_BREAK_DURATION_S}" ni le format réel OKAST "${COL_ADBREAK_NAME}/${COL_START_TIME}/${COL_DURATION_S}" trouvés dans l'en-tête.`],
  };
}

/** The original provisional format — break_start/break_duration_s, avails_number optional. Unchanged from before format auto-detection was added, minus the now-redundant text/lines/header setup already done by the dispatcher above. */
function parseBreakStartFormat(lines, header) {
  const warnings = [];
  const idxDate = header.indexOf(COL_DATE);
  const idxBreakStart = header.indexOf(COL_BREAK_START);
  const idxDuration = header.indexOf(COL_BREAK_DURATION_S);
  const idxNumber = header.indexOf(COL_AVAILS_NUMBER); // optional — see function doc

  const missing = [];
  if (idxDate === -1) missing.push(COL_DATE);
  if (idxBreakStart === -1) missing.push(COL_BREAK_START);
  if (idxDuration === -1) missing.push(COL_BREAK_DURATION_S);
  if (missing.length) {
    return { rows: [], warnings: [`Colonne(s) attendue(s) absente(s) : ${missing.join(', ')}. Format par coupure provisoire (voir lib/adload.js).`] };
  }

  const byKey = new Map(); // last-wins on a duplicate break_start within one file, warned below
  let duplicateCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const fields = splitCsvLine(lines[i]);

    const rawDate = (fields[idxDate] || '').trim();
    const rawBreakStart = (fields[idxBreakStart] || '').trim();
    const rawDuration = (fields[idxDuration] || '').trim();
    const rawNumber = idxNumber === -1 ? '' : (fields[idxNumber] || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate + 'T00:00:00Z'))) {
      warnings.push(`Ligne ${lineNo} : date invalide ("${rawDate}") — ignorée.`);
      continue;
    }
    const breakStartMs = Date.parse(rawBreakStart);
    if (Number.isNaN(breakStartMs)) {
      warnings.push(`Ligne ${lineNo} : ${COL_BREAK_START} invalide ("${rawBreakStart}", ISO 8601 attendu) — ignorée.`);
      continue;
    }
    const breakDurationS = Number(rawDuration);
    if (!Number.isFinite(breakDurationS) || breakDurationS < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_BREAK_DURATION_S} invalide ("${rawDuration}") — ignorée.`);
      continue;
    }
    let availsNumber = null;
    if (rawNumber !== '') {
      const parsed = Number(rawNumber);
      if (Number.isFinite(parsed) && parsed >= 0) availsNumber = parsed;
      else warnings.push(`Ligne ${lineNo} : ${COL_AVAILS_NUMBER} ignoré ("${rawNumber}" n'est pas un nombre valide) — le reste de la ligne est conservé.`);
    }

    const breakStartIso = new Date(breakStartMs).toISOString();
    if (byKey.has(breakStartIso)) duplicateCount++;
    byKey.set(breakStartIso, { date: rawDate, break_start: breakStartIso, break_duration_s: breakDurationS, avails_number: availsNumber, break_name: null });
  }

  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} coupure(s) en double (même break_start) dans ce fichier — dernière occurrence conservée pour chacune.`);
  }

  const rows = Array.from(byKey.values()).sort((a, b) => a.break_start.localeCompare(b.break_start));
  return { rows, warnings };
}


// Fuseau des exports « ad break SCTE » (date + start_time nu HH:MM:SS).
// Historique : jusqu'à 1.9.100 le rapport SCTE était en HEURE DE PARIS (prouvé
// le 2026-10-01 en croisant 11 360 coupures avec l'as run Spica : fins de
// programme exactes à la seconde avec −2 h), converti en UTC à l'import.
// Cédric, 2026-10-08 : « les fichiers csv des scte sont maintenant en UTC » —
// le défaut devient UTC (lu tel quel). Un ancien export encore en heure de
// Paris s'importe en passant timezone: 'Europe/Paris' (heure d'été/hiver
// comprise).
export const BREAKS_FILE_DEFAULT_TIMEZONE = 'UTC';

function tzOffsetMs(utcMs, timeZone) {
  // Décalage (ms) du fuseau à l'instant utcMs : heure murale du fuseau − UTC.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const g = (t) => Number(parts.find((x) => x.type === t).value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * Heure murale (date AAAA-MM-JJ + HH:MM:SS[.fff]) d'un fuseau -> ms UTC.
 * Deux passes pour absorber le changement d'heure. Heure ambiguë (la nuit du
 * retour à l'heure d'hiver, 02:00–03:00) : on retient la 2ᵉ occurrence (heure d'hiver) ;
 * heure inexistante (passage à l'heure d'été) : décalée d'1 h vers l'avant.
 */
export function zonedWallTimeToUtcMs(dateStr, timeStr, timeZone) {
  if (!timeZone || timeZone === 'UTC') return Date.parse(`${dateStr}T${timeStr}Z`);
  const naive = Date.parse(`${dateStr}T${timeStr}Z`);
  if (Number.isNaN(naive)) return NaN;
  let guess = naive - tzOffsetMs(naive, timeZone);
  guess = naive - tzOffsetMs(guess, timeZone);
  return guess;
}

function isValidTimeZone(tz) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; }
}

/**
 * The real OKAST scheduling export format, confirmed 2026-08-24 —
 * date/adbreak_name/start_time/duration_s. start_time is a bare
 * HH:MM:SS, combined with the separate date column to build the ISO
 * timestamp. avails_number is always null here (see the section
 * comment above for why); adbreak_name is carried through as
 * break_name instead — genuinely new information this format
 * carries, not a synonym for anything the provisional format had.
 */
function parseNamedBreakFormat(lines, header, options = {}) {
  const warnings = [];
  let timeZone = options.timezone || BREAKS_FILE_DEFAULT_TIMEZONE;
  if (!isValidTimeZone(timeZone)) {
    warnings.push(`Fuseau « ${timeZone} » inconnu — ${BREAKS_FILE_DEFAULT_TIMEZONE} utilisé.`);
    timeZone = BREAKS_FILE_DEFAULT_TIMEZONE;
  }
  const idxDate = header.indexOf(COL_DATE);
  const idxName = header.indexOf(COL_ADBREAK_NAME); // optional — a file could theoretically omit it and still be usable
  const idxStartTime = header.indexOf(COL_START_TIME);
  const idxDuration = header.indexOf(COL_DURATION_S);

  const missing = [];
  if (idxDate === -1) missing.push(COL_DATE);
  if (idxStartTime === -1) missing.push(COL_START_TIME);
  if (idxDuration === -1) missing.push(COL_DURATION_S);
  if (missing.length) {
    return { rows: [], warnings: [`Colonne(s) attendue(s) absente(s) : ${missing.join(', ')}. Format réel OKAST (voir lib/adload.js).`] };
  }

  const byKey = new Map();
  let duplicateCount = 0;

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const fields = splitCsvLine(lines[i]);

    const rawDate = (fields[idxDate] || '').trim();
    const rawName = idxName === -1 ? '' : (fields[idxName] || '').trim();
    const rawStartTime = (fields[idxStartTime] || '').trim();
    const rawDuration = (fields[idxDuration] || '').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || Number.isNaN(Date.parse(rawDate + 'T00:00:00Z'))) {
      warnings.push(`Ligne ${lineNo} : date invalide ("${rawDate}") — ignorée.`);
      continue;
    }
    if (!/^\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(rawStartTime)) {
      warnings.push(`Ligne ${lineNo} : ${COL_START_TIME} invalide ("${rawStartTime}", HH:MM:SS attendu) — ignorée.`);
      continue;
    }
    const breakStartMs = zonedWallTimeToUtcMs(rawDate, rawStartTime, timeZone);
    if (Number.isNaN(breakStartMs)) {
      warnings.push(`Ligne ${lineNo} : horodatage combiné invalide ("${rawDate}T${rawStartTime}") — ignorée.`);
      continue;
    }
    const breakDurationS = Number(rawDuration);
    if (!Number.isFinite(breakDurationS) || breakDurationS < 0) {
      warnings.push(`Ligne ${lineNo} : ${COL_DURATION_S} invalide ("${rawDuration}") — ignorée.`);
      continue;
    }

    const breakStartIso = new Date(breakStartMs).toISOString();
    if (byKey.has(breakStartIso)) duplicateCount++;
    byKey.set(breakStartIso, {
      // Date UTC de l'instant converti (pas la date murale du fichier) :
      // tout le reste (heures, EPG XML, as run) raisonne en UTC.
      date: breakStartIso.slice(0, 10),
      break_start: breakStartIso,
      break_duration_s: breakDurationS,
      avails_number: null, // never provided by this real export — see the section comment above
      break_name: rawName || null,
    });
  }

  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} coupure(s) en double (même horodatage combiné date+heure) dans ce fichier — dernière occurrence conservée pour chacune.`);
  }

  const rows = Array.from(byKey.values()).sort((a, b) => a.break_start.localeCompare(b.break_start));
  if (rows.length && timeZone !== 'UTC') {
    warnings.push(`Heures du fichier lues en ${timeZone} et converties en UTC (heure d'été/hiver incluse).`);
  }
  return { rows, warnings, timezone: timeZone };
}

const AD_HM_DAY_MS = 24 * 60 * 60 * 1000;
// Mirrors lib/heatmap.js's own fmtDayLabel/DAY_NAMES/MONTH_NAMES
// exactly (kept local rather than importing across lib modules for
// such a small helper — same "not worth a shared-util module yet"
// call as the client-side snapToMondayIso duplication already made
// elsewhere in this codebase, documented there for the same reason).
const AD_HM_DAY_NAMES = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const AD_HM_MONTH_NAMES = ['jan', 'fév', 'mar', 'avr', 'mai', 'juin', 'juil', 'août', 'sep', 'oct', 'nov', 'déc'];
function adHmDayLabel(ms) {
  const d = new Date(ms);
  return AD_HM_DAY_NAMES[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + AD_HM_MONTH_NAMES[d.getUTCMonth()];
}

/**
 * Builds a 7×24 (day × hour) avail-count grid from hourly rows already
 * scoped to one channel — same shape convention as buildHeatmap()
 * (lib/heatmap.js): one row per day of the week, 24 columns. A cell is
 * `null` when no row was imported for that exact (date, hour) — not 0,
 * which is a real, meaningful "zero avails that hour" — so the client
 * can render "no data" and an honest zero differently, same
 * null-vs-zero discipline already used throughout this file and in
 * buildHeatmap's own freshness/quality grids.
 *
 * @param {Array<{date, hour, avails_number}>} rows
 * @param {number} weekStartMs - ms epoch (UTC), start of day 0 of the 7-day window
 * @returns {{ days: string[], avails: (number|null)[][] }}
 */
export function buildAdLoadHeatmap(rows, weekStartMs) {
  const byDateHour = new Map();
  for (const r of rows || []) {
    byDateHour.set(r.date + '|' + r.hour, r.avails_number);
  }

  const days = [];
  const avails = [];
  for (let d = 0; d < 7; d++) {
    const dayStart = weekStartMs + d * AD_HM_DAY_MS;
    days.push(adHmDayLabel(dayStart));
    const dateStr = new Date(dayStart).toISOString().slice(0, 10);
    const row = [];
    for (let h = 0; h < 24; h++) {
      const key = dateStr + '|' + h;
      row.push(byDateHour.has(key) ? byDateHour.get(key) : null);
    }
    avails.push(row);
  }

  return { days, avails };
}

// Cross-references a scheduled SCTE break against real Ad Server
// decisions (models/adserving-api.js, GET /v1/api/decisions), into
// exactly the three states Cédric confirmed:
// - FILLED: a decision landed on this break AND was actually filled
//   (response_status === 'FILLED') — the intended, healthy outcome.
// - NOT_FILLED: a decision landed but the ad server itself didn't
//   fill it — a commercial/inventory gap (no eligible campaign),
//   NOT a technical problem.
// - NO_REQUEST: no decision at all — the player never even asked the
//   ad server for this break. A technical integration gap UPSTREAM of
//   any commercial question, genuinely different from NOT_FILLED and
//   worth distinguishing rather than collapsing both into one
//   generic "no ad" bucket — this is the case that first surfaced
//   while testing (midroll-main, the placement closest to a real
//   linear ad break, currently has zero real decisions at all).
//
// Matched by requested_at falling within [break_start, break_start +
// duration) — the same timestamp-based join convention
// buildContentAdExposure (content-intelligence.js) already uses for
// crossing breaks against EPG programs, reused here against a
// different pair of data sources. A zero-duration break still gets a
// minimum 1ms window so an exact-timestamp match isn't excluded by a
// literally zero-width interval.
export function classifyBreakFillState(breakRow, decisions) {
  const breakStart = Date.parse(breakRow.break_start);
  if (Number.isNaN(breakStart)) return 'NO_REQUEST';
  const durationMs = (breakRow.break_duration_s || 0) * 1000;
  const breakEnd = breakStart + Math.max(durationMs, 1);
  const matches = (decisions || []).filter((d) => {
    const t = Date.parse(d.requested_at);
    return !Number.isNaN(t) && t >= breakStart && t < breakEnd;
  });
  if (!matches.length) return 'NO_REQUEST';
  return matches.some((d) => d.response_status === 'FILLED') ? 'FILLED' : 'NOT_FILLED';
}

/**
 * Builds a 7×24 (day × hour) fill-rate grid — same day/hour
 * convention as buildAdLoadHeatmap above, so the client can reuse the
 * exact same grid-rendering code for both. Each populated cell
 * carries the full breakdown (filled/not_filled/no_request/total),
 * not just the headline percentage — the detail panel on click (same
 * pattern as the existing hourly heatmap) needs the real counts, not
 * just the color-driving number. `null` when no scheduled break falls
 * in that hour at all (nothing to measure), distinct from a real 0%
 * fill rate (breaks existed, none were filled).
 *
 * @param {Array<{break_start, break_duration_s}>} breakRows
 * @param {Array<{requested_at, response_status}>} decisions
 * @param {number} weekStartMs
 * @returns {{ days: string[], cells: (object|null)[][] }}
 */
export function buildAdFillRateHeatmap(breakRows, decisions, weekStartMs) {
  const byDateHour = new Map();
  for (const b of breakRows || []) {
    const startMs = Date.parse(b.break_start);
    if (Number.isNaN(startMs)) continue;
    const d = new Date(startMs);
    const dateStr = d.toISOString().slice(0, 10);
    const hour = d.getUTCHours();
    const key = dateStr + '|' + hour;
    const entry = byDateHour.get(key) || { filled: 0, not_filled: 0, no_request: 0 };
    const state = classifyBreakFillState(b, decisions);
    if (state === 'FILLED') entry.filled++;
    else if (state === 'NOT_FILLED') entry.not_filled++;
    else entry.no_request++;
    byDateHour.set(key, entry);
  }

  const days = [];
  const cells = [];
  for (let dIdx = 0; dIdx < 7; dIdx++) {
    const dayStart = weekStartMs + dIdx * AD_HM_DAY_MS;
    days.push(adHmDayLabel(dayStart));
    const dateStr = new Date(dayStart).toISOString().slice(0, 10);
    const row = [];
    for (let h = 0; h < 24; h++) {
      const entry = byDateHour.get(dateStr + '|' + h);
      if (!entry) {
        row.push(null);
        continue;
      }
      const total = entry.filled + entry.not_filled + entry.no_request;
      row.push({
        fill_rate_pct: total ? Math.round((entry.filled / total) * 1000) / 10 : null,
        filled: entry.filled,
        not_filled: entry.not_filled,
        no_request: entry.no_request,
        total_breaks: total,
      });
    }
    cells.push(row);
  }

  return { days, cells };
}

// A break-level file has EXACTLY the information an hourly file has,
// plus more — every hourly count/duration is just the sum of the
// breaks that happen to fall in that hour. The reverse isn't true (an
// hourly aggregate can't be un-summed back into individual breaks),
// so once break-level data exists for a period, there's never a
// reason to ALSO ask for a separate hourly file — that was a real
// point of confusion Cédric flagged directly ("on a juste un fichier
// avec la liste des coupures détaillées par jour"), not a
// misunderstanding on his end: two import paths asking for two
// different shapes of what is fundamentally the same underlying data.
//
// This aggregates break rows into the exact {date, hour, avails_number,
// avails_duration_s} shape buildAdLoadHeatmap above already expects,
// so the SAME grid-building logic serves both sources without
// duplicating it — routes/adload.js prefers this whenever break rows
// exist for the requested week, falling back to the legacy
// ad_load_hourly table only for weeks that predate any break-level
// import (or a channel that only ever had hourly-only data imported
// through the old, now-removed, hourly-specific button).
export function aggregateBreaksToHourly(breakRows) {
  const byKey = new Map();
  for (const r of breakRows || []) {
    const startMs = Date.parse(r.break_start);
    if (Number.isNaN(startMs)) continue;
    const date = new Date(startMs).toISOString().slice(0, 10);
    const hour = new Date(startMs).getUTCHours();
    const key = date + '|' + hour;
    const existing = byKey.get(key) || { date, hour, avails_number: 0, avails_duration_s: 0 };
    // Sums each break's own avails_number when known; a break whose
    // spot count wasn't provided (see parseAdLoadBreaksCsv's own doc
    // on why that column is optional) still counts as at least 1
    // avail for this purpose — an unknown spot count doesn't mean
    // zero avails happened.
    existing.avails_number += r.avails_number != null ? r.avails_number : 1;
    existing.avails_duration_s += r.break_duration_s || 0;
    byKey.set(key, existing);
  }
  return [...byKey.values()];
}

// Same reasoning as aggregateBreaksToHourly above, one level coarser —
// aggregates break rows into the {date, avails_number, avails_duration_s}
// shape computeAdLoadStats already expects, so a break-level import
// can feed the daily "Ad Load Profile" card too, not just the hourly
// heatmap. This is the piece that lets Cédric's single unified import
// actually work end to end: whichever file shape gets uploaded (daily
// aggregate — what he has real files for today — or break-level —
// what's being tested ahead of a real export), every widget on the
// Ads screen that CAN derive from it does, automatically.
export function aggregateBreaksToDaily(breakRows) {
  const byDate = new Map();
  for (const r of breakRows || []) {
    const date = r.date || (r.break_start ? r.break_start.slice(0, 10) : null);
    if (!date) continue;
    const existing = byDate.get(date) || { date, avails_number: 0, avails_duration_s: 0 };
    existing.avails_number += r.avails_number != null ? r.avails_number : 1;
    existing.avails_duration_s += r.break_duration_s || 0;
    byDate.set(date, existing);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Cédric's follow-up once break-level data actually existed in
// production: the daily trend chart (adLoadTrendChart, client/adload-view.js)
// only ever plotted one point per DAY, even once break-level detail
// made hourly resolution possible — "maintenant on a plus de
// precision de données, il faut gerer ca". Automatic, no selector
// (his explicit choice): whenever break rows exist for the channel at
// all, the trend chart switches its ENTIRE x-axis to hourly points
// built from them, rather than the day-level points the daily-
// aggregate/merged rows would otherwise produce.
//
// A SEPARATE series from computeAdLoadStats' own day-level one,
// deliberately — the top KPI row (avails/jour, charge théorique...)
// stays computed exactly as before from the whole merged history;
// only the TREND CHART's own x-axis granularity changes. Keeping
// these independent means a channel with years of daily-aggregate
// history plus a few recent weeks of break-level detail still gets
// meaningful whole-period KPIs, with the chart itself zooming into
// just the break-covered span.
//
// Reuses aggregateBreaksToHourly's own per-hour totals rather than
// recomputing them, and mirrors computeAdLoadStats' own per-point
// shape (date, avails_number, load_pct) so adLoadTrendChart/
// adLoadTooltipHtml can render either series through the same code
// path — load_pct here is scaled against 3600s (one hour) rather than
// 86400s (one day), the same "duration ÷ the point's own real span"
// convention computeAdLoadStats already uses for its day-level points.
//
// Capped to the most recent CAP_HOURLY_TREND_DAYS days of break
// coverage — a defensive bound against an unreadable, thousands-of-
// points chart if break data ever accumulates over a genuinely long
// period, NOT a UI control (no selector exists, matching Cédric's own
// request) — silently keeps the chart readable rather than something
// the person has to notice and work around.
const CAP_HOURLY_TREND_DAYS = 30;

export function computeHourlyTrendSeries(breakRows) {
  if (!breakRows || !breakRows.length) return null;
  const hourly = aggregateBreaksToHourly(breakRows);
  if (!hourly.length) return null;

  const sorted = [...hourly].sort((a, b) => (a.date + String(a.hour).padStart(2, '0')).localeCompare(b.date + String(b.hour).padStart(2, '0')));

  const distinctDates = [...new Set(sorted.map((r) => r.date))].sort();
  const keepDates = new Set(distinctDates.slice(-CAP_HOURLY_TREND_DAYS));
  const capped = sorted.filter((r) => keepDates.has(r.date));
  if (!capped.length) return null;

  const series = capped.map((r) => ({
    date: r.date,
    hour: r.hour,
    avails_number: r.avails_number,
    avails_duration_s: round1(r.avails_duration_s),
    load_pct: round1((r.avails_duration_s / 3600) * 100),
  }));
  // A full "date+hour" label (bare date alone would be ambiguous across
  // 24 same-day points) used to be pre-built HERE, server-side, always
  // in the same day/month order — Cédric, 2026-09-25: "les dates
  // doivent suivre le format selon la langue" — this server has no
  // idea which language the person currently has selected, so that
  // label is now built client-side instead (adload-view.js's
  // adLoadTrendNavPointLabel, via the shared formatLocalizedShortDate),
  // from the plain date/hour fields already above.

  const totalAvails = series.reduce((sum, s) => sum + s.avails_number, 0);
  const avgAvailsPerHour = round1(totalAvails / series.length);

  return { series, avg_avails_per_hour: avgAvailsPerHour };
}

// ---------------------------------------------------------------------
// Break spacing — Cédric, 2026-09-30: "il serait interessant d'avoir un
// indicateur qui calcule l'écart moyen entre les coupures pubs. Sachant
// que les plateformes demandent en moyenne des coupures toutes les 12
// min, il faut détecter les possibles intervalles de temps plus courts".
//
// Interval = break_start → next break_start (start-to-start, the way a
// platform's "one break every N minutes" rule is expressed), computed
// over the channel's real break-level rows, sorted by time. Intervals
// longer than MAX_SPACING_GAP_MIN (3 h) are NOT spacing evidence — they
// are holes in the imported data (a missing day, an off-air stretch) —
// so they are excluded from every statistic and only COUNTED
// (gaps_excluded), never silently dropped. Verified against production
// on 2026-09-30 (Spica: 9 such holes out of 6 349 intervals).
//
// `target_minutes` (default 12) is the platform cadence: every interval
// strictly below it is flagged (adjustable, 1–60, via target_minutes).
// `forbidden_*` counts intervals <= 5 min, which every platform prohibits
// (fixed threshold, independent of the target). `avg_below_target` is the headline flag:
// the AVERAGE itself is under the platform cadence.
//
// Chevauchements : une coupure qui démarre avant la fin de la précédente
// (break_duration_s) est un redéclenchement du marqueur, pas une vraie
// coupure : elle est retirée avant le calcul et comptée à part
// (overlap_count). En production (Spica) : 360 sur 6 340 paires, tous à
// 1–6 s d'écart sur des coupures de ~137 s ; ils faussaient la moyenne et
// gonflaient le compte « interdit ». Sans durée connue, aucune détection.
const MAX_SPACING_GAP_MIN = 180;
export const DEFAULT_BREAK_TARGET_MIN = 12;
// Toutes les plateformes interdisent des coupures espacées de 5 min ou moins
// (Cédric, 2026-09-30) : seuil fixe, distinct de la cible ajustable.
export const FORBIDDEN_BREAK_SPACING_MIN = 5;
// Bornes acceptées pour la cible ajustable (minutes).
export const BREAK_TARGET_MIN_ALLOWED = 1;
export const BREAK_TARGET_MAX_ALLOWED = 60;

function median(sortedAsc) {
  const n = sortedAsc.length;
  if (!n) return null;
  return n % 2 ? sortedAsc[(n - 1) / 2] : (sortedAsc[n / 2 - 1] + sortedAsc[n / 2]) / 2;
}

export function computeBreakSpacing(breakRows, { targetMinutes = DEFAULT_BREAK_TARGET_MIN } = {}) {
  const tn = Number(targetMinutes);
  const target = Number.isFinite(tn) && tn >= BREAK_TARGET_MIN_ALLOWED && tn <= BREAK_TARGET_MAX_ALLOWED ? tn : DEFAULT_BREAK_TARGET_MIN;
  const all = [];
  for (const r of breakRows || []) {
    const t = r && r.break_start ? Date.parse(r.break_start) : NaN;
    if (Number.isNaN(t)) continue;
    const d = Number(r.break_duration_s);
    all.push({ t, dur: Number.isFinite(d) && d > 0 ? d : 0 });
  }
  all.sort((a, b) => a.t - b.t);
  if (all.length < 2) return null;

  // Chevauchements (2026-09-30) : une coupure signalée AVANT la fin de la
  // précédente n'est pas une coupure de plus mais le même marqueur SCTE
  // re-déclenché (constaté en production : 1 à 6 s après le début d'une
  // coupure de 137 s). Elle est retirée de la séquence et comptée à part ;
  // l'intervalle suivant se mesure depuis la coupure d'origine, sinon un
  // redéclenchement créerait deux faux écarts (l'un minuscule, l'autre tronqué).
  const kept = [];
  const overlaps = []; // { from, to, gap_s, prev_duration_s }
  for (const b of all) {
    const last = kept[kept.length - 1];
    if (last && last.dur > 0 && (b.t - last.t) / 1000 < last.dur) {
      overlaps.push({ from: last.t, to: b.t, gap_s: (b.t - last.t) / 1000, prev_duration_s: last.dur });
      continue;
    }
    kept.push(b);
  }

  // Mesure (2026-10-02, Cédric) : les seuils s'appliquent au CONTENU vu
  // entre deux pauses, c'est-à-dire de la FIN d'une coupure au DÉBUT de la
  // suivante (`minutes`). L'écart début → début (`startMin`) reste calculé
  // et affiché à côté. Sans durée connue, les deux mesures sont égales.
  const intervals = []; // { from, to, minutes (fin→début), startMin (début→début), prevDur, chained }
  let gapsExcluded = 0;
  for (let i = 1; i < kept.length; i++) {
    const startMin = (kept[i].t - kept[i - 1].t) / 60000;
    if (startMin > MAX_SPACING_GAP_MIN) {
      gapsExcluded++;
      continue;
    }
    const prevDur = kept[i - 1].dur;
    const minutes = Math.max(0, startMin - prevDur / 60);
    // "Enchaînée" : la suivante démarre moins de 30 s après la FIN de la
    // précédente — le spectateur subit un seul bloc.
    const chained = prevDur > 0 && minutes * 60 <= 30;
    intervals.push({ from: kept[i - 1].t, to: kept[i].t, minutes, startMin, prevDur, chained });
  }
  if (!intervals.length) return null;

  const mins = intervals.map((x) => x.minutes).sort((a, b) => a - b);
  const startMins = intervals.map((x) => x.startMin).sort((a, b) => a - b);
  const p10 = mins[Math.min(mins.length - 1, Math.floor(mins.length * 0.1))];
  const below = intervals.filter((x) => x.minutes < target);
  const forbidden = intervals.filter((x) => x.minutes <= FORBIDDEN_BREAK_SPACING_MIN);
  const chainedCount = intervals.filter((x) => x.chained && x.minutes <= FORBIDDEN_BREAK_SPACING_MIN).length;

  const shortByHour = new Array(24).fill(0);
  const intervalsByHour = new Array(24).fill(0);
  for (const x of intervals) {
    const h = new Date(x.to).getUTCHours();
    intervalsByHour[h]++;
    if (x.minutes < target) shortByHour[h]++;
  }

  // Histogramme : une tranche par minute entière de contenu, dernière = 30+.
  const HIST_CAP = 30;
  const histogram = new Array(HIST_CAP + 1).fill(0);
  for (const x of intervals) histogram[Math.min(HIST_CAP, Math.floor(x.minutes))]++;

  const kindOf = (x) => (x.minutes <= FORBIDDEN_BREAK_SPACING_MIN ? (x.chained ? 'chained' : 'forbidden') : 'below');
  const worst = [...below]
    .sort((a, b) => a.minutes - b.minutes || a.from - b.from)
    .slice(0, 10)
    .map((x) => ({
      from: new Date(x.from).toISOString(),
      to: new Date(x.to).toISOString(),
      interval_min: round1(x.startMin),
      interval_s: Math.round(x.startMin * 60), // début → début
      content_min: round1(x.minutes),
      content_s: Math.round(x.minutes * 60), // fin → début
      prev_duration_s: x.prevDur ? Math.round(x.prevDur * 10) / 10 : null,
      kind: kindOf(x),
    }));
  const overlapExamples = [...overlaps]
    .sort((a, b) => a.gap_s - b.gap_s || a.from - b.from)
    .slice(0, 5)
    .map((o) => ({
      from: new Date(o.from).toISOString(),
      to: new Date(o.to).toISOString(),
      gap_s: Math.round(o.gap_s * 10) / 10,
      prev_duration_s: Math.round(o.prev_duration_s * 10) / 10,
    }));

  const avg = mean(mins);
  const pairs = intervals.length + overlaps.length;
  return {
    target_minutes: target,
    period: {
      start: new Date(all[0].t).toISOString().slice(0, 10),
      end: new Date(all[all.length - 1].t).toISOString().slice(0, 10),
    },
    breaks_count: all.length,
    intervals_count: intervals.length,
    gaps_excluded: gapsExcluded,
    gap_cap_minutes: MAX_SPACING_GAP_MIN,
    measure: 'end_to_start',
    avg_start_to_start_min: round1(mean(startMins)),
    median_start_to_start_min: round1(median(startMins)),
    avg_interval_min: round1(avg),
    median_interval_min: round1(median(mins)),
    min_interval_min: round1(mins[0]),
    p10_interval_min: round1(p10),
    max_interval_min: round1(mins[mins.length - 1]),
    avg_below_target: avg < target,
    below_target_count: below.length,
    below_target_pct: round1((below.length / intervals.length) * 100),
    forbidden_max_minutes: FORBIDDEN_BREAK_SPACING_MIN,
    forbidden_count: forbidden.length,
    forbidden_pct: round1((forbidden.length / intervals.length) * 100),
    chained_count: chainedCount,
    overlap_count: overlaps.length,
    overlap_pct: round1((overlaps.length / pairs) * 100),
    overlap_examples: overlapExamples,
    histogram,
    short_by_hour_utc: shortByHour,
    intervals_by_hour_utc: intervalsByHour,
    worst_intervals: worst,
  };
}

// ---------------------------------------------------------------------
// Format auto-detection — the piece that lets the WHOLE Ads screen
// work off a single import control, on Cédric's explicit request
// ("notre écran doit fonctionner avec un import CSV"). He has two
// real kinds of file today: the daily-aggregate SCTE report (his
// actual production files, one row per day) and, separately, the
// break-level detail he's testing ahead of a real export existing —
// the two shapes are unambiguous from their header alone, so there's
// no reason to make him pick the right button by hand.
//
// Checked in a specific priority order because the shapes aren't
// fully disjoint in principle (a hand-edited file COULD carry extra
// columns) — break_start is checked first since it's the most
// specific/unambiguous signal, then hour (the legacy hourly format,
// no longer offered as its own import button but still recognized so
// an old file still imports correctly rather than erroring), with
// daily as the fallback when neither marker column is present.
export function detectAdLoadCsvFormat(text) {
  if (!text || !text.trim()) return 'unknown';
  const firstLine = text.split(/\r?\n/)[0] || '';
  const header = splitCsvLine(firstLine).map((h) => h.trim());
  // Two break-level signals, not one — parseAdLoadBreaksCsv itself
  // auto-detects both column shapes (see its own header comment:
  // the provisional break_start/break_duration_s format, and the
  // real OKAST export's adbreak_name/start_time/duration_s), but
  // THIS earlier routing check has to recognize both too, or a real
  // file never reaches that parser at all — it falls through to
  // 'daily' below just because it also happens to have a `date`
  // column, and fails there with a confusing "aucune ligne
  // exploitable" that has nothing to do with the file's actual
  // content. Exactly the bug a real Ina 70 export hit: this check
  // only ever looked for break_start, never start_time/duration_s.
  if (header.includes(COL_BREAK_START)) return 'breaks';
  if (header.includes(COL_START_TIME) && header.includes(COL_DURATION_S)) return 'breaks';
  if (header.includes(COL_HOUR)) return 'hourly';
  if (header.includes(COL_DATE)) return 'daily';
  return 'unknown';
}

// Cédric's own observation: importing ad-load data for a period with
// no EPG programs at all to cross-reference it against is useless —
// every cross-reference feature this app has (buildDailyEpgProfile,
// buildContentAdExposure, buildContentAdEnvironment,
// checkEpgCoverageWarning) needs a program on roughly the same dates
// to mean anything; a row from before the channel's own earliest
// known EPG program is just noise sitting in the table forever.
//
// Compares at DAY granularity (not the exact timestamp) deliberately
// — a break at 23:50 the calendar day before the very first EPG
// program's own 00:05 start is still meaningfully "the same day", not
// worth excluding over a few minutes' difference; comparing full
// timestamps would create that exact kind of needless edge-case loss.
//
// Pure and synchronous — the caller (routes/adload.js) resolves the
// channel's earliest EPG date via a D1 query (getEarliestEpgDate,
// models/adload.js) and passes the result in here; this function
// itself never touches the database, keeping it trivially testable
// like every other row-processing function in this file.
//
// @param rows - parsed CSV rows (daily/hourly: {date, ...}; breaks: {break_start, ...})
// @param dateKey - which field on each row carries its own date/timestamp ('date' or 'break_start')
// @param earliestEpgIso - the channel's earliest known program start (full ISO timestamp), or null/undefined if the channel has no EPG history yet — in which case nothing is filtered (there's no reference point to filter against).
// @returns {kept, skipped} — kept rows in their original order, and how many were dropped.
export function filterRowsBeforeEarliestEpg(rows, dateKey, earliestEpgIso) {
  if (!earliestEpgIso || !rows || !rows.length) return { kept: rows || [], skipped: 0 };
  const earliestDate = earliestEpgIso.slice(0, 10);
  const kept = rows.filter((r) => {
    const rowDate = (r[dateKey] || '').slice(0, 10);
    // A row with no usable date of its own is kept rather than
    // silently dropped here — that's a DIFFERENT problem (malformed
    // row) already handled by the parser's own warnings, not this
    // filter's job to also flag.
    if (!rowDate) return true;
    return rowDate >= earliestDate;
  });
  return { kept, skipped: rows.length - kept.length };
}
