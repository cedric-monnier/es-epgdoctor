// daily-epg-profile.js — the "EPG day structure" half of the EPG ×
// Ad Load cross-reference Cédric asked for: for each day the ad-load
// import covers, how does the programming itself look (average slot
// length, catalogue diversity, dominant category)? Joined client-side
// (adload-view.js) against that same day's ad-load numbers
// (avails/hour, load %) already computed by lib/adload.js, to answer
// "does ad pressure track programming, or is it independent of it".
//
// Deliberately a lean, purpose-built aggregator — NOT buildDna()
// (lib/dna.js) called once per day. buildDna does a great deal this
// view doesn't need (franchise grouping, schedule-architecture block
// detection, adaptive histograms, daypart breakdown, keyword
// extraction) and calling it 20-90+ times (once per imported day) to
// extract just 4 numbers would burn real CPU time in a Worker for
// work that's thrown away. This does exactly one pass over the whole
// program set to bucket by day, then one lean pass per bucket.

/** One day's worth of already-bucketed programs -> the 4 fields the
 * cross-reference table needs. Never throws on an empty bucket (a day
 * with ad-load data but zero EPG programs — e.g. the feed wasn't
 * checked that day — is a real, meaningful state to show as "no EPG
 * data", not an error). */
function buildOneDayEpgProfile(programs) {
  if (!programs || !programs.length) {
    return { program_count: 0, avg_slot_minutes: null, unique_title_count: 0, top_category: null };
  }

  let totalMinutes = 0;
  let timedCount = 0;
  const titleSet = new Set();
  const categoryMinutes = new Map();

  for (const p of programs) {
    const startMs = p.start ? Date.parse(p.start) : NaN;
    const endMs = p.end ? Date.parse(p.end) : NaN;
    const hasRange = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs;
    const minutes = hasRange ? (endMs - startMs) / 60000 : (p.duration_seconds ? p.duration_seconds / 60 : 0);

    if (minutes > 0) {
      totalMinutes += minutes;
      timedCount++;
    }

    const titleKey = (p.title || '').trim().toLowerCase();
    if (titleKey) titleSet.add(titleKey);

    for (const cat of p.category || []) {
      const key = (cat || '').trim();
      if (!key) continue;
      categoryMinutes.set(key, (categoryMinutes.get(key) || 0) + minutes);
    }
  }

  let topCategory = null;
  if (categoryMinutes.size) {
    const [name, minutes] = [...categoryMinutes.entries()].sort((a, b) => b[1] - a[1])[0];
    topCategory = {
      name,
      pct: totalMinutes > 0 ? Math.round((minutes / totalMinutes) * 1000) / 10 : 0,
    };
  }

  return {
    program_count: programs.length,
    avg_slot_minutes: timedCount > 0 ? Math.round((totalMinutes / timedCount) * 10) / 10 : null,
    unique_title_count: titleSet.size,
    top_category: topCategory,
  };
}

/**
 * Buckets `programs` by calendar day (UTC, from each program's own
 * `start` timestamp) and returns one profile per entry in `days` —
 * always the FULL list Cédric's ad-load series covers, even for a day
 * with zero matching programs (buildOneDayEpgProfile's empty-bucket
 * case), so the client can align this array with `stats.series`
 * purely by matching index, no date-lookup needed on the other side.
 *
 * @param {Array<{start, end, duration_seconds, title, category}>} programs
 * @param {string[]} days - 'YYYY-MM-DD', typically stats.series.map(s => s.date) from lib/adload.js
 * @returns {Array<{date, program_count, avg_slot_minutes, unique_title_count, top_category}>}
 */
export function buildDailyEpgProfile(programs, days) {
  const byDate = new Map();
  for (const p of programs || []) {
    if (!p.start) continue;
    const date = p.start.slice(0, 10); // ISO 'YYYY-MM-DDTHH:...' -> the date part, UTC by construction (see routes/doctor.js's normalizer output)
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(p);
  }

  return (days || []).map((date) => ({
    date,
    ...buildOneDayEpgProfile(byDate.get(date)),
  }));
}
