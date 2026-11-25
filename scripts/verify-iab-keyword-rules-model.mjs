// models/iab-keyword-rules.js — CRUD + pure matching for the
// admin-managed keyword -> IAB code fallback table (migrations/0013).

import { listKeywordRules, addKeywordRule, deleteKeywordRule, matchKeywordRules } from '../src/models/iab-keyword-rules.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1() {
  const rows = new Map();
  let nextId = 1;
  return {
    prepare(sql) {
      const isInsert = /INSERT INTO iab_keyword_rules/i.test(sql);
      const isSelect = /SELECT id, keyword, iab_code, iab_label, created_at FROM iab_keyword_rules/i.test(sql);
      const isDelete = /DELETE FROM iab_keyword_rules WHERE id/i.test(sql);
      const run = async (...args) => {
        if (isInsert) {
          const [keyword, iabCode, iabLabel, createdAt] = args;
          if ([...rows.values()].some((r) => r.keyword === keyword)) {
            throw new Error('UNIQUE constraint failed: iab_keyword_rules.keyword');
          }
          const id = nextId++;
          rows.set(id, { id, keyword, iab_code: iabCode, iab_label: iabLabel, created_at: createdAt });
        }
        if (isDelete) {
          const [id] = args;
          rows.delete(id);
        }
        return { meta: { changes: 1 } };
      };
      const all = async () => {
        if (isSelect) {
          const results = [...rows.values()].sort((a, b) => a.keyword.localeCompare(b.keyword));
          return { results };
        }
        return { results: [] };
      };
      return {
        // Supports both prepare().bind(...).run()/all() AND
        // prepare().run()/all() directly (real D1 allows the latter
        // when a statement has no parameters to bind, which
        // listKeywordRules relies on).
        run,
        all,
        bind(...args) {
          return { run: () => run(...args), all: () => all() };
        },
      };
    },
  };
}

// =======================================================================
// CRUD round trip
// =======================================================================
{
  const db = makeFakeD1();
  await addKeywordRule(db, { keyword: 'Pédiatrie', iabCode: '286', iabLabel: 'Medical Health' });
  const rules = await listKeywordRules(db);
  check('a real rule round-trips through add + list', rules.length === 1 && rules[0].iab_code === '286');
  check('the keyword is normalized to lowercase on write', rules[0].keyword === 'pédiatrie');

  await addKeywordRule(db, { keyword: 'instituteur', iabCode: '132', iabLabel: 'Education' });
  const rules2 = await listKeywordRules(db);
  check('a second rule is added correctly, sorted alphabetically', rules2.length === 2 && rules2[0].keyword === 'instituteur');

  await deleteKeywordRule(db, rules2[0].id);
  const rules3 = await listKeywordRules(db);
  check('deletion removes exactly the targeted rule, leaving the other intact', rules3.length === 1 && rules3[0].keyword === 'pédiatrie');
}

{
  const db = makeFakeD1();
  await addKeywordRule(db, { keyword: 'pédiatrie', iabCode: '286', iabLabel: 'Medical Health' });
  let threw = false;
  try {
    await addKeywordRule(db, { keyword: 'PÉDIATRIE', iabCode: '332', iabLabel: 'Documentary' });
  } catch {
    threw = true;
  }
  check('a duplicate keyword (even with different casing) is rejected by the real UNIQUE constraint', threw);
}

// =======================================================================
// matchKeywordRules — pure function
// =======================================================================
{
  const rules = [
    { keyword: 'pédiatrie', iab_code: '286', iab_label: 'Medical Health' },
    { keyword: 'instituteur', iab_code: '132', iab_label: 'Education' },
    { keyword: 'insémination', iab_code: '286', iab_label: 'Medical Health' },
  ];
  check('a single keyword match returns exactly one tag', matchKeywordRules('50 ans de pédiatrie', rules).length === 1);
  check('multiple different keywords in the same text each contribute their own tag', matchKeywordRules('les instituteurs et la pédiatrie', rules).length === 2);
  check('matching is case-insensitive', matchKeywordRules('Journée sur la PÉDIATRIE', rules).length === 1);
  check('no match returns an empty array, not null/undefined', Array.isArray(matchKeywordRules('un sujet totalement différent', rules)) && matchKeywordRules('un sujet totalement différent', rules).length === 0);
  check('empty text is handled safely', matchKeywordRules('', rules).length === 0);
  check('empty rule set is handled safely', matchKeywordRules('50 ans de pédiatrie', []).length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
