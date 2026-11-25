// The /admin/iab-keyword-rules/* routes (routes/iab-keyword-rules.js)
// — the admin management surface for the keyword-rule fallback table
// Cédric asked for (2026-08-25): "pas de LLM à ce stade. mais un
// outil pour compléter les tables de mapping."

import { handleListKeywordRules, handleAddKeywordRule, handleDeleteKeywordRule } from '../src/routes/iab-keyword-rules.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1() {
  const rows = new Map();
  let nextId = 1;
  return {
    _rows: rows,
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
        if (isSelect) return { results: [...rows.values()].sort((a, b) => a.keyword.localeCompare(b.keyword)) };
        return { results: [] };
      };
      return {
        run, all,
        bind(...args) {
          return { run: () => run(...args), all: () => all() };
        },
      };
    },
  };
}

// =======================================================================
// GET — list + known categories
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const res = await handleListKeywordRules({}, env);
  const body = await res.json();
  check('an empty rule set returns a real empty array, not an error', res.status === 200 && Array.isArray(body.rules) && body.rules.length === 0);
  check('the known IAB catalogue is included, useful for a UI dropdown', Array.isArray(body.known_iab_categories) && body.known_iab_categories.length > 0);
}

// =======================================================================
// POST — add a rule
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const res = await handleAddKeywordRule({ json: async () => ({ keyword: 'Pédiatrie', iab_code: '286' }) }, env);
  const body = await res.json();
  check('a real rule with a known IAB code succeeds with 201', res.status === 201);
  check('the keyword is normalized to lowercase', body.keyword === 'pédiatrie');
  check('the label is filled in server-side from the known catalogue, not trusted from the client', body.iab_label === 'Medical Health');

  const listRes = await handleListKeywordRules({}, env);
  const listBody = await listRes.json();
  check('the newly added rule is genuinely visible through the real list route afterward', listBody.rules.length === 1);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleAddKeywordRule({ json: async () => ({ keyword: 'test', iab_code: 'NOT_A_REAL_CODE' }) }, env);
  check('an unrecognized IAB code is rejected outright, never silently stored', res.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  const missingKeyword = await handleAddKeywordRule({ json: async () => ({ iab_code: '286' }) }, env);
  check('missing keyword -> 400', missingKeyword.status === 400);
  const missingCode = await handleAddKeywordRule({ json: async () => ({ keyword: 'test' }) }, env);
  check('missing iab_code -> 400', missingCode.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  await handleAddKeywordRule({ json: async () => ({ keyword: 'pédiatrie', iab_code: '286' }) }, env);
  const res = await handleAddKeywordRule({ json: async () => ({ keyword: 'PÉDIATRIE', iab_code: '332' }) }, env);
  check('a duplicate keyword (even with different casing) is reported as a clear 409, not a generic 500', res.status === 409);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleAddKeywordRule({ json: async () => { throw new Error('bad json'); } }, env);
  check('malformed JSON body -> 400, not a throw', res.status === 400);
}

// =======================================================================
// DELETE
// =======================================================================
{
  const env = { DB: makeFakeD1() };
  const addRes = await handleAddKeywordRule({ json: async () => ({ keyword: 'pédiatrie', iab_code: '286' }) }, env);
  const added = await addRes.json();
  const listBefore = await (await handleListKeywordRules({}, env)).json();
  const realId = listBefore.rules[0].id;

  const delRes = await handleDeleteKeywordRule({}, env, `/admin/iab-keyword-rules/${realId}`);
  const delBody = await delRes.json();
  check('a real deletion succeeds', delRes.status === 200 && delBody.deleted === true);

  const listAfter = await (await handleListKeywordRules({}, env)).json();
  check('the deleted rule is genuinely gone from a subsequent real list call', listAfter.rules.length === 0);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleDeleteKeywordRule({}, env, '/admin/iab-keyword-rules/not-a-number');
  check('a non-numeric id is rejected with a clear 400, not silently accepted', res.status === 400);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
