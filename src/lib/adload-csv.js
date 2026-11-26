// adload-csv.js — lecture des CSV d'ad load (quotidien, horaire, coupures) : découpage, détection du format, fuseaux horaires.
// (Extrait de lib/adload.js en 1.10.87 — aucun changement de comportement.)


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
