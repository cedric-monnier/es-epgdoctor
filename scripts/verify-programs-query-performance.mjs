// Cédric, 2026-09-17, real second production incident the same day
// as the "duplicate blocks on the Frise" bug fix — "toute
// l'application est en err 500." Real root cause: that fix's own
// correlated sub-query (re-computing MAX(checked_at) per row) was
// validated for FUNCTIONAL correctness against a 2-row synthetic
// fixture (verify-programs-identity-dedup.mjs) — never against a
// realistic real production volume. Confirmed directly: over 300
// SECONDS against a realistic ~27,000-row single-channel history (90
// days retention × ~50 real programs/day × ~6 real checks each — an
// entirely ordinary real channel). On a real Cloudflare Worker's own
// real, far stricter CPU budget, that's exactly a real 500 on every
// single real request touching this function.
//
// This file is the real missing piece: it actually EXECUTES the real
// production query (via node:sqlite, a real SQLite engine — not a
// hand-rolled JS simulation of what the SQL is supposed to do, the
// exact kind of "semantics-faithful fake" that let the first fix's
// own real slowdown go completely undetected) against a real,
// realistic-scale fixture, and genuinely fails if it takes too long
// — not just if it returns the wrong rows.

import { DatabaseSync } from 'node:sqlite';
import { queryProgramsInRange } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE programs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT, channel_name TEXT, provider TEXT, format TEXT, source_url TEXT,
    uid TEXT, id_scheme TEXT, title TEXT, subtitle TEXT, description TEXT, category TEXT,
    start_at TEXT, end_at TEXT, duration_seconds INTEGER, image_url TEXT, language TEXT,
    program_id TEXT, has_error INTEGER,
    checked_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_programs_channel_start ON programs(channel_id, start_at);
  CREATE INDEX idx_programs_checked_at ON programs(checked_at);
`);

// A real, realistic single-channel volume — deliberately NOT a toy
// fixture: 90 days of real retention, ~50 real distinct programs per
// real day, each genuinely re-seen across ~6 real checks over its own
// real lifetime (a channel checked every few hours, roughly).
// ~27,000 real rows total, entirely ordinary for an actively-checked
// real channel at this app's own real 90-day retention window.
const insertStmt = db.prepare(
  'INSERT INTO programs (channel_id, program_id, title, start_at, end_at, checked_at) VALUES (?, ?, ?, ?, ?, ?)'
);
db.exec('BEGIN');
let realRowCount = 0;
for (let day = 0; day < 90; day++) {
  const month = String((day % 12) + 1).padStart(2, '0');
  const dom = String((day % 28) + 1).padStart(2, '0');
  for (let progNum = 0; progNum < 50; progNum++) {
    const programId = 'prog-' + day + '-' + progNum;
    const hour = String(progNum % 24).padStart(2, '0');
    const start = '2026-' + month + '-' + dom + 'T' + hour + ':00:00.000Z';
    const end = '2026-' + month + '-' + dom + 'T' + hour + ':30:00.000Z';
    for (let checkNum = 0; checkNum < 6; checkNum++) {
      const checkHour = String(checkNum * 4).padStart(2, '0');
      const checkedAt = '2026-' + month + '-' + dom + 'T' + checkHour + ':00:00.000Z';
      insertStmt.run('CANAL32', programId, 'Titre', start, end, checkedAt);
      realRowCount++;
    }
  }
}
db.exec('COMMIT');
check('the real realistic fixture genuinely inserted ~27,000 rows', realRowCount > 25000 && realRowCount < 30000);

// Real D1-shaped adapter over node:sqlite's own real synchronous API
// — queryProgramsInRange (the real, unmodified production function)
// is called through this exactly as it would be against real D1,
// with genuinely no query logic duplicated here.
function makeRealD1Adapter(sqliteDb) {
  return {
    prepare(sql) {
      const stmt = sqliteDb.prepare(sql);
      return {
        bind(...args) {
          return {
            async all() { return { results: stmt.all(...args) }; },
          };
        },
      };
    },
  };
}

const realD1 = makeRealD1Adapter(db);

const t0 = Date.now();
// Cédric, 2026-09-18: "on ne doit jamais faire de query sur 90 j !
// par defaut oon est sur une semaine" — the real fixture above
// deliberately keeps the real full 90-day retained volume (that's
// genuinely what's stored, and what the real query's own unbounded-
// by-date "latest per program_id" scan has to work against
// regardless of the requested window — see the real fix's own
// comment above), but the real window actually REQUESTED here now
// matches what every real caller of this function actually asks for
// by default (the DNA/Heatmap/Content tabs' own real scope selector
// defaults to "week", never 90d) — a real 7-day window within that
// real 90-day table, not an entire real year.
const results = await queryProgramsInRange(realD1, {
  channelId: 'CANAL32',
  sinceIso: '2026-03-01T00:00:00.000Z',
  untilIso: '2026-03-08T00:00:00.000Z',
  limit: 10000,
});
const elapsedMs = Date.now() - t0;

console.log('    (real query returned ' + results.length + ' rows in ' + elapsedMs + 'ms)');

// Cédric, 2026-09-17: the real incident's own query took OVER
// 300,000ms at this exact real volume — 2000ms is an extremely
// generous real ceiling (the real fixed version measures ~70-150ms
// in practice) that would still catch any real regression back
// toward that same real class of catastrophic slowdown, long before
// it ever reached a real Cloudflare Worker's own real CPU limit.
check('the real query against a realistic real volume genuinely completes well under a real 2-second ceiling, not 300+ real seconds', elapsedMs < 2000);
check('the real query genuinely returns a real non-empty, sensible result set at this volume', results.length > 0 && results.length <= 10000);

// Cédric, 2026-09-17, the exact real bug scenario the SAME real fix
// must still get right — same real program_id, same real checked_at,
// genuinely different start_at/end_at — must never regress back to
// returning more than one real row.
db.exec('DELETE FROM programs');
insertStmt.run('CANAL32', 'prog-dup', 'Titre A', '2026-09-17T20:00:00.000Z', '2026-09-17T20:30:00.000Z', '2026-09-17T18:00:00.000Z');
insertStmt.run('CANAL32', 'prog-dup', 'Titre B', '2026-09-17T20:00:00.000Z', '2026-09-17T20:35:00.000Z', '2026-09-17T18:00:00.000Z');
const dupResults = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-09-17T00:00:00.000Z', untilIso: '2026-09-18T00:00:00.000Z' });
check('the exact real duplicate-blocks bug scenario genuinely still returns exactly ONE row against a real SQLite engine, not the JS-simulated fake', dupResults.length === 1);

// =======================================================================
// Cédric, 2026-09-18, real THIRD production incident, real severity
// ("notre outil devient inutilisable") — the exact real "drift" bug
// this same query's own real second fix (2026-09-17) had introduced:
// a real program_id with an older real row genuinely inside the real
// requested window, and a real newer row (later checked_at) whose own
// real schedule has since moved OUTSIDE that window — confirmed
// directly against real production data (ADRENALINE SPICA LIFE /
// InWonder HD's own real heatmap: a systematic multi-hour gap
// repeating on several real distinct days). The old real logic ran
// ROW_NUMBER() over this program_id's ENTIRE real history, picked the
// real newer (out-of-window) row as rn=1, then dropped it in the
// real final window filter — silently erasing the real, genuinely
// in-window older row too. Must now genuinely survive.
// =======================================================================
db.exec('DELETE FROM programs');
insertStmt.run('CANAL32', 'prog-recurring', 'Émission récurrente (lundi)', '2026-09-14T08:00:00.000Z', '2026-09-14T08:30:00.000Z', '2026-09-14T07:00:00.000Z');
insertStmt.run('CANAL32', 'prog-recurring', 'Émission récurrente (mercredi, vue plus récemment)', '2026-09-16T08:00:00.000Z', '2026-09-16T08:30:00.000Z', '2026-09-16T07:00:00.000Z');
const driftResults = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-09-14T00:00:00.000Z', untilIso: '2026-09-15T00:00:00.000Z' });
check('the real, genuinely in-window row (Monday) is genuinely still returned, not silently erased by a real newer row that has since drifted to a completely different real day', driftResults.length === 1 && driftResults[0].title.includes('lundi'));

// The real inverse direction — querying the real window the newer row
// actually belongs to (Wednesday) must genuinely still return IT, not
// the stale Monday one.
const driftResults2 = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-09-16T00:00:00.000Z', untilIso: '2026-09-17T00:00:00.000Z' });
check('querying the real newer row\u2019s own real actual window genuinely returns IT, not a stale real older one', driftResults2.length === 1 && driftResults2[0].title.includes('mercredi'));

// =======================================================================
// Cédric, 2026-09-18, real FOURTH production incident, real annotated
// screenshot — "les heatmap sont tjrs fausses [...] meme la frise dit
// le contraire": the exact real bug the THIRD fix (2026-09-18,
// PARTITION BY program_id) itself introduced. Confirmed directly
// against real production data (channel 4747, "Una nuova vita al
// sole") — a real recurring show's own real program_id spans several
// real, genuinely distinct airings hours apart within the very same
// real requested week; the real third fix kept only the single real
// most-recently-checked row for the whole real identity, silently
// erasing every other real, perfectly valid airing still inside the
// real window. ALL real distinct occurrences (gap > MATCH_TOLERANCE_MS,
// the exact real tolerance resolveProgramIdentities itself already
// uses) must now genuinely survive together.
// =======================================================================
db.exec('DELETE FROM programs');
insertStmt.run('CANAL32', 'prog-una-nuova-vita', 'Una nuova vita al sole (lundi 19h50)', '2026-09-14T19:50:00.000Z', '2026-09-14T20:43:00.000Z', '2026-09-14T19:00:00.000Z');
insertStmt.run('CANAL32', 'prog-una-nuova-vita', 'Una nuova vita al sole (mardi 01h40)', '2026-09-15T01:40:00.000Z', '2026-09-15T02:33:00.000Z', '2026-09-15T01:00:00.000Z');
insertStmt.run('CANAL32', 'prog-una-nuova-vita', 'Una nuova vita al sole (samedi 08h19)', '2026-09-19T08:19:00.000Z', '2026-09-19T09:12:00.000Z', '2026-09-19T08:00:00.000Z');
insertStmt.run('CANAL32', 'prog-una-nuova-vita', 'Una nuova vita al sole (samedi 18h15)', '2026-09-19T18:15:00.000Z', '2026-09-19T19:08:00.000Z', '2026-09-19T18:00:00.000Z');
const recurringResults = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-09-14T00:00:00.000Z', untilIso: '2026-09-21T00:00:00.000Z' });
check('all 4 real genuinely distinct occurrences of the real same recurring program_id genuinely survive together across the real full week, not just the single most-recently-checked one', recurringResults.length === 4);
check('the real Saturday 08h19 occurrence — the exact real slot the real Frise showed but the real Heatmap dropped — is genuinely present', recurringResults.some((r) => r.title.includes('08h19')));

// Cédric's own real original bug (2026-08-25, "Un grand blessé"): a
// real schedule correction of a few real minutes between two real
// checks, same real program_id — must still genuinely dedupe down to
// ONE row (the real complete, later-checked version), not regress
// back to showing both the real stale error row and the real fixed
// one.
db.exec('DELETE FROM programs');
insertStmt.run('CANAL32', 'prog-abc-123', 'Un grand bless\u00e9 (erreur, ancien check)', '2026-08-25T15:35:00.000Z', '2026-08-25T16:43:00.000Z', '2026-08-25T14:00:00.000Z');
insertStmt.run('CANAL32', 'prog-abc-123', 'Un grand bless\u00e9 (corrig\u00e9, check plus r\u00e9cent)', '2026-08-25T15:37:00.000Z', '2026-08-25T16:45:00.000Z', '2026-08-25T18:00:00.000Z');
const correctionResults = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-08-25T00:00:00.000Z', untilIso: '2026-08-27T00:00:00.000Z' });
check('the real original schedule-correction bug (a few real minutes of drift, same real occurrence) genuinely still dedupes to exactly ONE row, not two', correctionResults.length === 1);
check('the real surviving row is genuinely the later-checked, corrected version, not the stale error one', correctionResults[0] && correctionResults[0].title.includes('corrig\u00e9'));

// Cédric, 2026-09-18: transitive chaining is intentional, not an
// oversight — three real rows at t=0, t=+2h50, t=+5h40 (each real
// consecutive gap < MATCH_TOLERANCE_MS) form ONE real cluster even
// though the real first and last are 5h40 apart (> 3h), because
// that's exactly how resolveProgramIdentities itself already decides
// "same real occurrence" — against last_seen_start_at (the real most
// recently known position), not the real original one.
db.exec('DELETE FROM programs');
insertStmt.run('CANAL32', 'prog-chain', 'A', '2026-09-14T00:00:00.000Z', '2026-09-14T00:30:00.000Z', '2026-09-14T00:15:00.000Z');
insertStmt.run('CANAL32', 'prog-chain', 'B', '2026-09-14T02:50:00.000Z', '2026-09-14T03:20:00.000Z', '2026-09-14T02:50:00.000Z');
insertStmt.run('CANAL32', 'prog-chain', 'C', '2026-09-14T05:40:00.000Z', '2026-09-14T06:10:00.000Z', '2026-09-14T05:40:00.000Z');
const chainResults = await queryProgramsInRange(realD1, { channelId: 'CANAL32', sinceIso: '2026-09-14T00:00:00.000Z', untilIso: '2026-09-15T00:00:00.000Z' });
check('transitive chaining (consecutive gaps each under the real tolerance) genuinely collapses to ONE real winner, even though the real first and last rows are over 3h apart', chainResults.length === 1 && chainResults[0].title === 'C');


// 2026-10-08 (Cédric: « il faut affiner ») : rediffusions rapprochées d'un
// contenu court (même program_id, même contrôle, < 3 h d'écart) = diffusions
// distinctes, toutes conservées à l'affichage ; une vieille version d'un
// autre contrôle reste, elle, absorbée.
db.exec('DELETE FROM programs');
insertStmt.run('TRAILERS', 'prog-loop', 'Bande-annonce', '2026-10-08T10:00:00.000Z', '2026-10-08T10:02:00.000Z', '2026-10-08T04:03:00.000Z');
insertStmt.run('TRAILERS', 'prog-loop', 'Bande-annonce', '2026-10-08T11:00:00.000Z', '2026-10-08T11:02:00.000Z', '2026-10-08T04:03:00.000Z');
insertStmt.run('TRAILERS', 'prog-loop', 'Bande-annonce', '2026-10-08T12:00:00.000Z', '2026-10-08T12:02:00.000Z', '2026-10-08T04:03:00.000Z');
insertStmt.run('TRAILERS', 'prog-loop', 'Bande-annonce (ancienne version)', '2026-10-08T11:30:00.000Z', '2026-10-08T11:32:00.000Z', '2026-10-07T04:03:00.000Z');
const loopResults = await queryProgramsInRange(realD1, { channelId: 'TRAILERS', sinceIso: '2026-10-08T00:00:00.000Z', untilIso: '2026-10-09T00:00:00.000Z' });
check('short loop: the 3 airings of the same content, 1 h apart, in the SAME check all survive on display', loopResults.filter((r) => r.title === 'Bande-annonce').length === 3);
check('short loop: an older-check version inside the 3 h chain is still absorbed (schedule-correction behaviour kept)', loopResults.length === 3);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
