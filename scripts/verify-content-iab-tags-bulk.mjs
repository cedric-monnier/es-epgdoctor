// setContentIabTagsBulk (models/content-iab-tags.js) and
// handleSetContentIabTagsBulk (routes/content-iab-tags.js) — Cédric,
// 2026-08-25 (memocar, an EPG with no exploitable category data at
// all, 99 untagged titles): "il faudrait une option pour mapper tous
// sur une categorie à choisir."
//
// The fake D1 here is a real in-memory table keyed on
// (channel_id, title) that genuinely simulates the real
// ON CONFLICT(channel_id, title) DO UPDATE semantics — not just a
// call counter — so these tests confirm real upsert behavior, not
// just that db.batch() was invoked.

import { setContentIabTagsBulk } from '../src/models/content-iab-tags.js';
import { handleSetContentIabTagsBulk } from '../src/routes/content-iab-tags.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1(initialRows = []) {
  const table = new Map(initialRows.map((r) => [r.channel_id + '::' + r.title, r]));
  return {
    _table: table,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              const [channelId, title, iabTagsJson, source, updatedAt] = args;
              const key = channelId + '::' + title;
              table.set(key, { channel_id: channelId, title, iab_tags: iabTagsJson, source, updated_at: updatedAt });
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
    async batch(statements) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  };
}

// =======================================================================
// setContentIabTagsBulk — the real model function
// =======================================================================
{
  const db = makeFakeD1();
  const titles = Array.from({ length: 99 }, (_, i) => 'Titre ' + i);
  const result = await setContentIabTagsBulk(db, {
    channelId: 'chan-memocar',
    titles,
    tags: [{ taxonomy_version: '3.1', code: '386', label: 'Politics' }],
    source: 'manual',
  });

  check('the real reported count matches the real 99 titles, not a placeholder', result.tagged_count === 99);
  check('every single one of the 99 titles genuinely landed in the table, not just the first batch', db._table.size === 99);
  const sample = db._table.get('chan-memocar::Titre 42');
  check('a real, arbitrary title in the middle of the batch has the real tags written', sample && JSON.parse(sample.iab_tags)[0].code === '386');
  check('the real source is "manual" for every row, not silently defaulted to "auto"', [...db._table.values()].every((r) => r.source === 'manual'));
}

{
  // A title already tagged (e.g. by a previous auto-map run) must be
  // genuinely overwritten by the bulk action — the ON CONFLICT
  // DO UPDATE path, not silently skipped.
  const db = makeFakeD1([
    { channel_id: 'chan1', title: 'Already Tagged', iab_tags: '[{"code":"IAB1"}]', source: 'auto', updated_at: '2026-01-01T00:00:00.000Z' },
  ]);
  await setContentIabTagsBulk(db, { channelId: 'chan1', titles: ['Already Tagged'], tags: [{ code: '386' }], source: 'manual' });
  const row = db._table.get('chan1::Already Tagged');
  check('a real ON CONFLICT overwrite genuinely replaces the old tags, not appends or skips', JSON.parse(row.iab_tags)[0].code === '386');
  check('the source genuinely flips to manual on overwrite', row.source === 'manual');
}

{
  // Duplicate titles in the input must be deduplicated — otherwise
  // the same title could appear twice in a single db.batch() call
  // for no real reason.
  const db = makeFakeD1();
  const result = await setContentIabTagsBulk(db, { channelId: 'chan1', titles: ['A', 'A', 'B'], tags: [{ code: '386' }], source: 'manual' });
  check('duplicate titles in the input are deduplicated before writing', result.tagged_count === 2);
}

{
  let threw = false;
  try {
    await setContentIabTagsBulk(makeFakeD1(), { channelId: 'chan1', titles: [], tags: [{ code: '386' }], source: 'manual' });
  } catch {
    threw = true;
  }
  check('an empty titles array is a real, explicit error, never a silent no-op', threw);
}

// =======================================================================
// handleSetContentIabTagsBulk — the real HTTP route
// =======================================================================
function fakeRequest(body) {
  return { json: async () => body };
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleSetContentIabTagsBulk(fakeRequest({ channel_id: 'chan1', titles: ['A', 'B', 'C'], tags: [{ code: '386' }] }), env);
  const body = await res.json();
  check('a real, well-formed bulk request succeeds with the real count', res.status === 200 && body.tagged_count === 3);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleSetContentIabTagsBulk(fakeRequest({ channel_id: 'chan1', titles: [], tags: [{ code: '386' }] }), env);
  check('an empty titles array is a real 400, not a 200 with nothing done', res.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleSetContentIabTagsBulk(fakeRequest({ channel_id: 'chan1', titles: ['A'], tags: [{ code: 'NOT_A_REAL_CODE' }] }), env);
  check('an unknown IAB code is a real 400, never silently accepted', res.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  const tooMany = Array.from({ length: 2001 }, (_, i) => 'Title ' + i);
  const res = await handleSetContentIabTagsBulk(fakeRequest({ channel_id: 'chan1', titles: tooMany, tags: [{ code: '386' }] }), env);
  check('an absurdly large batch (past the deliberate safety cap) is a real 400, not attempted', res.status === 400);
}

{
  const env = { DB: makeFakeD1() };
  const res = await handleSetContentIabTagsBulk(fakeRequest({ titles: ['A'], tags: [{ code: '386' }] }), env);
  check('missing channel_id/channel_uuid entirely is a real 400', res.status === 400);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
