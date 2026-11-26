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
//
// Depuis 1.10.87 ce fichier n'est plus qu'une façade : le code vit dans adload-csv.js, adload-stats.js, adload-heatmap.js.
// Tous les imports existants (from './adload.js') restent valables.

export * from './adload-csv.js';
export * from './adload-stats.js';
export * from './adload-heatmap.js';
