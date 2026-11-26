// routes/adload.js — POST /channel-ad-load (import a daily SCTE
// avail-count CSV export) and GET /channel-ad-load (read back the
// computed profile). Same auth tier as /channel-dna etc: any
// authenticated session, gated per-channel by channelForbidden — not
// master-only, since a restricted user who can already see a
// channel's Analyse tab should be able to import/view its ad load too,
// not just the master key.
//
// Also POST/GET /channel-ad-load-hourly — the hourly "avail pressure"
// heatmap scaffolding (see lib/adload.js's header comment on why the
// hourly CSV format is still provisional).
//
// Depuis 1.10.87 ce fichier n'est plus qu'une façade : le code vit dans adload-read.js, adload-import.js.
// Tous les imports existants (from './adload.js') restent valables.

export * from './adload-read.js';
export * from './adload-import.js';
