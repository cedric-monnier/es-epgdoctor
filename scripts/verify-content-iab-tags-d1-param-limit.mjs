// getContentIabTagsForTitles / getContentIabTagsWithSourceForTitles
// (models/content-iab-tags.js) — Cloudflare D1's real bound-parameter
// ceiling is 100 per query (confirmed: https://developers.cloudflare.com/d1/platform/limits/,
// NOT SQLite's usual 999) — a channel with enough distinct titles in
// its requested window blows straight through an unbounded
// `title IN (?,?,?,...)`. Ad Server, 2026-08-25, a real production
// error: "D1_ERROR: too many SQL variables at offset 286:
// SQLITE_ERROR pour la chaine Konbini."
//
// The fake D1 here actually ENFORCES the real 100-param ceiling per
// call (throws exactly D1's own real error shape if exceeded) rather
// than just recording calls — a test that merely counted calls could
// pass even if a single call still overflowed, missing the actual
// bug this exists to catch.

import { getContentIabTagsForTitles, getContentIabTagsWithSourceForTitles } from '../src/models/content-iab-tags.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const D1_BOUND_PARAM_LIMIT = 100;

function makeEnforcingFakeD1(allRows) {
  const calls = [];
  return {
    _calls: calls,
    prepare(sql) {
      return {
        bind(...args) {
          if (args.length > D1_BOUND_PARAM_LIMIT) {
            // The exact real-world failure mode — D1 itself throws
            // this shape of error, not a generic Error.
            throw new Error('D1_ERROR: too many SQL variables at offset ' + args.length + ': SQLITE_ERROR');
          }
          calls.push(args);
          const [channelId, ...titles] = args;
          const results = allRows.filter((r) => r.channel_id === channelId && titles.includes(r.title));
          return { async all() { return { results }; } };
        },
      };
    },
  };
}

// A channel with 250 distinct titles — comfortably more than the
// real 100-param ceiling once channel_id itself takes one slot.
function buildManyRows(channelId, count) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    rows.push({ channel_id: channelId, title: 'Title ' + i, iab_tags: JSON.stringify([{ code: '386' }]), source: i % 2 === 0 ? 'auto' : 'manual' });
  }
  return rows;
}

{
  const allRows = buildManyRows('chan-konbini', 250);
  const titles = allRows.map((r) => r.title);
  const db = makeEnforcingFakeD1(allRows);

  const map = await getContentIabTagsForTitles(db, 'chan-konbini', titles);

  check('a real 250-title lookup never throws the D1 "too many SQL variables" error', map.size === 250);
  check('every single title\u2019s real tags come back, not just the first batch', map.get('Title 0') && map.get('Title 249'));
  check('no single bind() call ever exceeded the real D1 ceiling (every call in this run stayed under it, or an exception would already have failed the check above)', db._calls.every((c) => c.length <= D1_BOUND_PARAM_LIMIT));
  check('more than one real batch was actually issued for 250 titles, not silently truncated to one', db._calls.length >= 3);
}

{
  const allRows = buildManyRows('chan-konbini', 250);
  const titles = allRows.map((r) => r.title);
  const db = makeEnforcingFakeD1(allRows);

  const map = await getContentIabTagsWithSourceForTitles(db, 'chan-konbini', titles);

  check('the source-carrying variant handles the same 250-title case without throwing', map.size === 250);
  check('the real source field survives the batching, per title', map.get('Title 0').source === 'auto' && map.get('Title 1').source === 'manual');
}

{
  // The common, small case — must stay exactly one batch, no
  // behavior change for the overwhelming majority of real channels.
  const allRows = buildManyRows('chan-small', 5);
  const titles = allRows.map((r) => r.title);
  const db = makeEnforcingFakeD1(allRows);

  const map = await getContentIabTagsForTitles(db, 'chan-small', titles);
  check('a small, normal title count still resolves in exactly one real batch', db._calls.length === 1);
  check('and returns every real result correctly', map.size === 5);
}

{
  // Duplicate titles in the input must still be deduplicated BEFORE
  // chunking — otherwise a caller passing a program list with the
  // same recurring title dozens of times could inflate the param
  // count for no real reason.
  const allRows = buildManyRows('chan-dup', 3);
  const db = makeEnforcingFakeD1(allRows);
  const repeatedTitles = Array(50).fill('Title 0').concat(['Title 1', 'Title 2']);

  const map = await getContentIabTagsForTitles(db, 'chan-dup', repeatedTitles);
  check('duplicate titles are deduplicated before binding, not sent 50 times over', db._calls[0].length === 4); // channel_id + 3 unique titles
  check('all real distinct titles are still resolved correctly despite the duplication', map.size === 3);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
