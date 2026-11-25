// models/monetization.js — D1 persistence for the "Monétisation" tab's
// daily revenue rows (see migrations/0019_monetization.sql and
// lib/monetization.js for the parsing/stats side of this feature).

/**
 * Upserts one channel's normalized rows for ONE platform. Batched as a
 * single D1 `.batch()` call — same reasoning as upsertAdLoadDaily
 * (models/adload.js): far cheaper than one round trip per row.
 * ON CONFLICT(channel_id, platform, report_date, device_type, market)
 * overwrites that row in place — a corrected re-send from the partner
 * should replace the old figures, not pile up duplicates (same
 * upsert-only posture as ad_load_daily, see the migration's own header
 * for why).
 */
export async function upsertMonetizationDaily(db, { channelId, channelUuid, platform, rows, sourceFile }) {
  if (!rows || !rows.length) return { upserted: 0 };

  const importedAt = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO monetization_daily
       (channel_id, channel_uuid, platform, provider_name, report_date, market, device_type, currency, plays, impressions, gross_revenue, operating_cost, net_revenue, revenue_share, source_content_id, source_content_title, imported_at, source_file)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(channel_id, platform, report_date, device_type, market) DO UPDATE SET
       channel_uuid = excluded.channel_uuid,
       provider_name = excluded.provider_name,
       currency = excluded.currency,
       plays = excluded.plays,
       impressions = excluded.impressions,
       gross_revenue = excluded.gross_revenue,
       operating_cost = excluded.operating_cost,
       net_revenue = excluded.net_revenue,
       revenue_share = excluded.revenue_share,
       source_content_id = excluded.source_content_id,
       source_content_title = excluded.source_content_title,
       imported_at = excluded.imported_at,
       source_file = excluded.source_file`
  );

  // market/device_type coalesced to '' — never NULL — so the UNIQUE
  // constraint above actually dedupes (SQLite treats NULL as
  // distinct-from-everything in a UNIQUE index, see the migration's
  // own header for why that would otherwise silently break re-imports).
  const batch = rows.map((r) => stmt.bind(
    channelId, channelUuid || null, platform, r.provider_name || null, r.report_date, r.market || '', r.device_type || '',
    r.currency || null, r.plays ?? 0, r.impressions ?? 0, r.gross_revenue ?? 0, r.operating_cost ?? 0, r.net_revenue ?? 0,
    r.revenue_share ?? null, r.source_content_id || null, r.source_content_title || null, importedAt, sourceFile || null
  ));
  await db.batch(batch);
  return { upserted: batch.length };
}

/**
 * All stored rows for one channel, optionally scoped to a single
 * platform. `platform` of `null`/`'all'` returns every platform merged
 * — the caller (lib/monetization.js's computeMonetizationStats) simply
 * sums whatever it's given, so an "all platforms" view is just this
 * same query without the extra WHERE clause, not a separate code path.
 */
export async function getMonetizationDaily(db, channelId, platform) {
  if (!channelId) return [];
  let query = `SELECT platform, provider_name, report_date, market, device_type, currency, plays, impressions, gross_revenue, operating_cost, net_revenue, revenue_share, source_content_id, source_content_title FROM monetization_daily WHERE channel_id = ?`;
  const params = [channelId];
  if (platform && platform !== 'all') {
    query += ' AND platform = ?';
    params.push(platform);
  }
  query += ' ORDER BY report_date ASC';
  const res = await db.prepare(query).bind(...params).all();
  return res.results || [];
}

/**
 * Distinct platforms actually imported for this channel, so the
 * client's platform selector only ever offers real choices (plus
 * "Toutes plateformes") rather than every KNOWN_PLATFORMS entry
 * whether or not the channel has any data for it.
 */
export async function getMonetizationPlatforms(db, channelId) {
  if (!channelId) return [];
  const res = await db
    .prepare(`SELECT DISTINCT platform FROM monetization_daily WHERE channel_id = ? ORDER BY platform ASC`)
    .bind(channelId)
    .all();
  return (res.results || []).map((r) => r.platform);
}

/**
 * Deletes imported Monétisation rows for one channel — either every
 * platform, or just one when `platform` is given. Irreversible — the
 * caller (routes/monetization.js) requires the master key, same
 * "start over" posture as deleteAllAdLoadForChannel (models/adload.js).
 */
export async function deleteMonetizationForChannel(db, channelId, platform) {
  if (!channelId) return { deleted: 0 };
  let query = `DELETE FROM monetization_daily WHERE channel_id = ?`;
  const params = [channelId];
  if (platform && platform !== 'all') {
    query += ' AND platform = ?';
    params.push(platform);
  }
  const res = await db.prepare(query).bind(...params).run();
  return { deleted: (res.meta && res.meta.changes) || 0 };
}
