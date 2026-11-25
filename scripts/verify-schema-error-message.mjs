// Confirms that a D1 schema/code mismatch (a column the code expects
// but the deployed database doesn't have — exactly what happened when
// migration 0003 shipped in code before being run against a real
// database) produces a clean, actionable JSON error instead of an
// unhandled exception / raw SQLITE stack trace.

import { queryProgramsInRange } from '../src/models/programs.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// Mock D1 that fails exactly the way a real D1 does when a SELECTed
// column doesn't exist on the deployed schema.
const fakeDbMissingColumn = {
  prepare() {
    return {
      bind() {
        return {
          async all() {
            const err = new Error('D1_ERROR: no such column: p.has_error at offset 134: SQLITE_ERROR');
            throw err;
          },
        };
      },
    };
  },
};

let caught = null;
try {
  await queryProgramsInRange(fakeDbMissingColumn, {
    channelId: 'chan-x',
    sinceIso: '2026-08-17T00:00:00.000Z',
    untilIso: '2026-08-18T00:00:00.000Z',
  });
} catch (e) {
  caught = e;
}

check('throws (does not silently swallow)', caught != null);
check('message mentions schema desync, not just the raw SQLITE error', caught && caught.message.includes('désynchronisé'));
check('message points to migrations/*.sql', caught && caught.message.includes('migrations/'));
check('message includes the original D1 error for debugging', caught && caught.message.includes('no such column'));

// A DIFFERENT kind of D1 error (not a missing column) must NOT be
// relabeled as a schema issue — only "no such column" gets the
// friendlier message; anything else passes through unchanged.
const fakeDbOtherError = {
  prepare() {
    return {
      bind() {
        return {
          async all() {
            throw new Error('D1_ERROR: database is locked: SQLITE_BUSY');
          },
        };
      },
    };
  },
};

let caughtOther = null;
try {
  await queryProgramsInRange(fakeDbOtherError, {
    channelId: 'chan-x',
    sinceIso: '2026-08-17T00:00:00.000Z',
    untilIso: '2026-08-18T00:00:00.000Z',
  });
} catch (e) {
  caughtOther = e;
}
check('a different D1 error is NOT mislabeled as a schema issue', caughtOther && caughtOther.message.includes('SQLITE_BUSY') && !caughtOther.message.includes('désynchronisé'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
