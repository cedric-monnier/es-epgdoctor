// lib/monetization.js — normalizes per-platform monetization exports
// (spreadsheet rows already parsed to plain objects client-side via
// SheetJS — see client/monetization-view.js) into this app's own
// common shape, and computes the "Monétisation" tab's summary stats.
// See migrations/0019_monetization.sql for the persisted shape this
// feeds, and models/monetization.js for the D1 side.
//
// This is REVENUE data (money actually generated), deliberately kept
// as its own separate feature from the Ad Load Profile (lib/adload.js,
// scheduled/structural avail inventory — never revenue, see that
// file's own header). The two are complementary, not overlapping: Ad
// Load says how much inventory exists, this says how much of it
// actually monetized.
//
// v1 scope: ONE platform normalizer exists — 'rakuten', built and
// validated against the real report Patrick Spica Productions sends
// (Cédric, 2026-09-25: "il faut referencer cela comme la monetisation
// sur Rakuten"). Other platforms (Pluto TV, Samsung TV Plus — both
// already being onboarded separately for Adrenaline/Konbini — plus
// Xiaomi and TCL, expected soon per Cédric 2026-09-25) are registered
// as known platform ids so the selector can offer them, but
// have no normalizer yet — see PLATFORM_LABELS/NORMALIZERS below. Add
// one here the day a real export from one of them actually exists,
// following the same "look up columns by name, skip+warn on bad rows,
// never throw" discipline as normalizeRakutenRows.

// Cédric, 2026-09-25: "on aura d'autres plateformes potentiellement,
// donc il faudra a un moment que cela soit un selecteur de plateforme"
// — platform is chosen explicitly by the person at import time (see
// routes/monetization.js), never guessed from the file's own shape,
// since a single reporting partner can cover several platforms and
// different partners can report the same platform.
export const PLATFORM_LABELS = {
  rakuten: 'Rakuten',
  pluto_tv: 'Pluto TV',
  samsung_tv_plus: 'Samsung TV Plus',
  xiaomi: 'Xiaomi',
  tcl: 'TCL',
  other: 'Autre',
};

export const KNOWN_PLATFORMS = Object.keys(PLATFORM_LABELS);

function toDateOnly(value) {
  if (value == null || value === '') return null;
  // The client (SheetJS, cellDates:true) hands date cells through
  // JSON.stringify as ISO strings already. A plain numeric value is
  // also accepted here as a fallback — the Excel/1900 serial date
  // system, same epoch SheetJS itself uses — in case a future
  // platform's own client-side parsing doesn't request cellDates.
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = Math.round((value - 25569) * 86400 * 1000);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function toNumberOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toStringOrNull(value) {
  if (value == null) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

// Required for a Rakuten row to be usable at all — every OTHER column
// is tolerated missing (defaults to null/0 below), since a partner's
// export occasionally drops an optional column without the whole file
// being unusable. Confirmed against the real file (August 2026,
// Patrick Spica Productions, "Adrenaline Spica Life FRA"): 16 columns
// total, these 4 are the ones every one of its 336 rows actually had.
const RAKUTEN_REQUIRED = ['DATE', 'DEVICE_TYPE', 'GROSS_AD_REVENUE_REPORTING', 'NET_AD_REVENUE'];

function normalizeRakutenRows(rawRows) {
  const warnings = [];
  if (!Array.isArray(rawRows) || !rawRows.length) {
    return { rows: [], warnings: ['Fichier vide ou illisible.'] };
  }

  const firstRow = rawRows[0];
  const missingCols = RAKUTEN_REQUIRED.filter((c) => !(c in firstRow));
  if (missingCols.length) {
    warnings.push('Colonne(s) attendue(s) absente(s) pour le format Rakuten : ' + missingCols.join(', ') + '.');
    return { rows: [], warnings };
  }

  const rows = [];
  const currencies = new Set();
  let skipped = 0;
  for (const r of rawRows) {
    const report_date = toDateOnly(r.DATE);
    const device_type = toStringOrNull(r.DEVICE_TYPE);
    const gross_revenue = toNumberOrNull(r.GROSS_AD_REVENUE_REPORTING);
    const net_revenue = toNumberOrNull(r.NET_AD_REVENUE);
    if (!report_date || !device_type || gross_revenue == null || net_revenue == null) {
      skipped++;
      continue;
    }
    const currency = toStringOrNull(r.CURRENCY) || 'EUR';
    currencies.add(currency);
    rows.push({
      report_date,
      market: toStringOrNull(r.MARKET) || '',
      device_type,
      // GENERIC_PROVIDER is the fallback when PROVIDER_NAME (the
      // market-prefixed variant, e.g. "FR-Patrick Spica Productions")
      // is absent — both name the same reporting partner on the real
      // file, never the platform itself (see this file's header).
      provider_name: toStringOrNull(r.PROVIDER_NAME) || toStringOrNull(r.GENERIC_PROVIDER),
      currency,
      plays: toNumberOrNull(r.PLAYS) || 0,
      impressions: toNumberOrNull(r.IMPRESSIONS) || 0,
      gross_revenue,
      operating_cost: toNumberOrNull(r.OPERATING_COST) || 0,
      net_revenue,
      revenue_share: toNumberOrNull(r.REVENUE_SHARE),
      // Informational only, never a join key — see this file's header
      // and migrations/0019_monetization.sql for why (LC_CONTENT was
      // null on 45% of rows and inconsistent on the rest, on the real
      // file this was built against).
      source_content_id: toStringOrNull(r.LC_CONTENT),
      source_content_title: toStringOrNull(r.CONTENT_TITLE) || toStringOrNull(r.CONTENT_ORIGINAL_TITLE),
    });
  }

  if (skipped > 0) {
    warnings.push(skipped + ' ligne(s) ignorée(s) — date, plateforme device, ou montants illisibles.');
  }
  if (currencies.size > 1) {
    warnings.push('Plusieurs devises détectées dans ce fichier (' + [...currencies].join(', ') + ') — les totaux ci-dessous les additionnent telles quelles, sans conversion.');
  }
  return { rows, warnings };
}

const NORMALIZERS = {
  rakuten: normalizeRakutenRows,
};

/**
 * @param {string} platform - one of KNOWN_PLATFORMS
 * @param {Array<object>} rawRows - plain objects keyed by the source
 *   file's own column headers (see client/monetization-view.js's
 *   SheetJS-based parsing)
 * @returns {{ rows: Array, warnings: string[], distinctContentTitles: string[] }}
 */
export function normalizeMonetizationRows(platform, rawRows) {
  const normalizer = NORMALIZERS[platform];
  if (!normalizer) {
    return {
      rows: [],
      warnings: [`Aucun analyseur pour la plateforme "${PLATFORM_LABELS[platform] || platform}" pour le moment — seul le format Rakuten (rapports Spica) est reconnu à ce jour.`],
      distinctContentTitles: [],
    };
  }
  const { rows, warnings } = normalizer(rawRows);
  const distinctContentTitles = [...new Set(rows.map((r) => r.source_content_title).filter(Boolean))];
  return { rows, warnings, distinctContentTitles };
}

// ---------------------------------------------------------------------
// Stats — the "Monétisation" tab's own summary, computed fresh from
// whatever rows are already persisted (models/monetization.js) on
// every read, same "never cache a derived figure that could drift from
// the underlying rows" posture as computeAdLoadStats (lib/adload.js).
// ---------------------------------------------------------------------

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * @param {Array} rows - monetization_daily rows for one channel,
 *   already scoped by the caller to whichever platform(s) it wants
 *   summed together — this function itself is platform-agnostic, it
 *   just aggregates whatever rows it's given.
 */
export function computeMonetizationStats(rows) {
  if (!rows || !rows.length) return null;

  const dates = rows.map((r) => r.report_date).sort();
  const period = { start: dates[0], end: dates[dates.length - 1], days: new Set(dates).size };

  const totals = { plays: 0, impressions: 0, gross_revenue: 0, operating_cost: 0, net_revenue: 0 };
  const byDate = new Map();
  const byDevice = new Map();
  // Cédric, 2026-09-25: "on ne sait pas que c'est en euros" — the
  // client used to just assume '€' unconditionally. Each row already
  // carries its own imported currency (normalizeRakutenRows above,
  // defaulting to 'EUR' when the column is absent) but nothing ever
  // surfaced it past this point. Counted rather than just taken from
  // rows[0] so a currency that changed partway through an import
  // (already flagged as its own warning at import time, see
  // normalizeMonetizationRows) still reports the one that actually
  // covers most of the period, not an arbitrary first row.
  const currencyCounts = new Map();

  for (const r of rows) {
    const cur = r.currency || 'EUR';
    currencyCounts.set(cur, (currencyCounts.get(cur) || 0) + 1);
    totals.plays += r.plays || 0;
    totals.impressions += r.impressions || 0;
    totals.gross_revenue += r.gross_revenue || 0;
    totals.operating_cost += r.operating_cost || 0;
    totals.net_revenue += r.net_revenue || 0;

    const d = byDate.get(r.report_date) || { date: r.report_date, plays: 0, impressions: 0, gross_revenue: 0, net_revenue: 0 };
    d.plays += r.plays || 0;
    d.impressions += r.impressions || 0;
    d.gross_revenue += r.gross_revenue || 0;
    d.net_revenue += r.net_revenue || 0;
    byDate.set(r.report_date, d);

    const deviceKey = r.device_type || '—';
    const dev = byDevice.get(deviceKey) || { device_type: deviceKey, plays: 0, impressions: 0, net_revenue: 0 };
    dev.plays += r.plays || 0;
    dev.impressions += r.impressions || 0;
    dev.net_revenue += r.net_revenue || 0;
    byDevice.set(deviceKey, dev);
  }

  const daily_series = [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, gross_revenue: round2(d.gross_revenue), net_revenue: round2(d.net_revenue) }));

  const by_device = [...byDevice.values()]
    .map((d) => ({ ...d, net_revenue: round2(d.net_revenue), share_pct: totals.net_revenue > 0 ? round2((d.net_revenue / totals.net_revenue) * 100) : 0 }))
    .sort((a, b) => b.net_revenue - a.net_revenue);

  // RPM (net revenue per mille impressions) — the figure that answers
  // "is this inventory monetizing well", comparable across days/devices
  // unlike a raw revenue total which just tracks volume. Null when
  // there are no impressions to divide by, rather than a misleading 0.
  const rpm_net = totals.impressions > 0 ? round2((totals.net_revenue / totals.impressions) * 1000) : null;

  const currencies = [...currencyCounts.keys()];
  const currency = currencies.length
    ? currencies.reduce((best, c) => (currencyCounts.get(c) > currencyCounts.get(best) ? c : best))
    : 'EUR';

  return {
    period,
    totals: {
      plays: totals.plays,
      impressions: totals.impressions,
      gross_revenue: round2(totals.gross_revenue),
      operating_cost: round2(totals.operating_cost),
      net_revenue: round2(totals.net_revenue),
    },
    rpm_net,
    // ISO-ish code as stored (e.g. 'EUR'), not a display symbol — the
    // client (monetizationCurrencySymbol, monetization-view.js) owns
    // turning this into '€'/'$'/etc. currency_mixed flags when the
    // dominant code above doesn't cover every row, so the UI can still
    // show something honest rather than silently picking one.
    currency,
    currency_mixed: currencies.length > 1,
    daily_series,
    by_device,
  };
}
