// programs.js — D1-backed persistence for every analyzed program.
// Insert-only (see migrations/0001_init.sql header for why no dedup on
// write). Storage growth is bounded by two things, not one: 90-day
// retention (deleteOlderThan/runRetentionCleanup, below), and, since
// 2026-09-25, an automatic post-check cleanup
// (collapseRedundantProgramSnapshotsForChannel, called from
// routes/doctor.js right after every check) that removes the
// redundant re-confirmation rows a channel's own repeated checks
// otherwise pile up between retention runs — see that function's own
// comment for why this is a cheap, additive, per-channel pass rather
// than a change to the insert path itself.
//
// Depuis 1.10.86 ce fichier n'est plus qu'une façade : le code vit dans
// programs-write.js, programs-read.js, programs-stats.js et programs-cleanup.js.
// Tous les imports existants (`from '../models/programs.js'`) restent valables.

export * from './programs-write.js';
export * from './programs-read.js';
export * from './programs-stats.js';
export * from './programs-cleanup.js';
