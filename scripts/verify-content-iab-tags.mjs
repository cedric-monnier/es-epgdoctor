// Content-level IAB tag storage and auto-mapping orchestration
// (models/content-iab-tags.js) — Cédric's explicit design decisions:
// tags apply per TITLE (a recurring show always keeps the same
// tags), assigned by automatic mapping from the existing editorial
// category by default, adjustable by hand. The critical property
// this whole design exists for: re-running the automatic mapping
// must NEVER clobber a manual correction someone already made.

import {
  listDistinctTitlesWithCategories,
  getContentIabTags,
  listContentIabTagsForChannel,
  setContentIabTags,
  runAutoMapForChannel,
} from '../src/models/content-iab-tags.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1(programsRows) {
  const tagsStore = new Map();
  return {
    _tagsStore: tagsStore,
    prepare(sql) {
      const isProgramsSelect = /FROM programs\b/i.test(sql);
      const isTagsSelectOne = /WHERE channel_id = \? AND title = \?/i.test(sql);
      const isTagsSelectAll = /WHERE channel_id = \? ORDER BY title/i.test(sql);
      const isUpsert = /INSERT INTO content_iab_tags/i.test(sql);
      const isKeywordRulesSelect = /FROM iab_keyword_rules/i.test(sql);
      return {
        // No keyword rules seeded anywhere in this file — the
        // keyword-fallback path itself is covered separately by
        // verify-iab-keyword-rules-model.mjs (pure matching) and the
        // dedicated fallback scenario further down in THIS file. This
        // direct .all() (no .bind()) mirrors real D1's own support
        // for a parameterless SELECT, which listKeywordRules relies on.
        async all() {
          if (isKeywordRulesSelect) return { results: [] };
          return { results: [] };
        },
        bind(...args) {
          return {
            async all() {
              if (isProgramsSelect) return { results: programsRows };
              if (isTagsSelectOne) {
                const [channelId, title] = args;
                const row = tagsStore.get(channelId + '|' + title);
                return { results: row ? [row] : [] };
              }
              if (isTagsSelectAll) {
                const [channelId] = args;
                return { results: [...tagsStore.values()].filter((r) => r.channel_id === channelId).sort((a, b) => a.title.localeCompare(b.title)) };
              }
              return { results: [] };
            },
            async run() {
              if (isUpsert) {
                const [channelId, title, iabTagsJson, source, updatedAt] = args;
                tagsStore.set(channelId + '|' + title, { channel_id: channelId, title, iab_tags: iabTagsJson, source, updated_at: updatedAt });
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

const REALISTIC_PROGRAMS = [
  { title: 'Le Journal', category: '["Actualité"]' },
  { title: 'Le Journal', category: '["Actualité"]' },
  { title: 'Le Journal', category: '["Actualité"]' },
  { title: 'Grand Match', category: '["Sport"]' },
  { title: 'Grand Match', category: '["Sport"]' },
  { title: 'Mystere Total', category: '["Genre Inconnu XYZ"]' },
];

// =======================================================================
// listDistinctTitlesWithCategories — grouping and dominant-category detection
// =======================================================================
{
  const db = makeFakeD1(REALISTIC_PROGRAMS);
  const titles = await listDistinctTitlesWithCategories(db, 'chan1');
  check('all 3 distinct real titles are found, not one row per program instance', titles.length === 3);
  const journal = titles.find((t) => t.title === 'Le Journal');
  check('the dominant category for a title appearing 3 times with the same category is correctly identified', journal && journal.categories.includes('Actualité'));
}

{
  const db = makeFakeD1([{ title: 'Split Genre Show', category: '["Sport"]' }, { title: 'Split Genre Show', category: '["Sciences"]' }]);
  const titles = await listDistinctTitlesWithCategories(db, 'chan1');
  const show = titles.find((t) => t.title === 'Split Genre Show');
  check('a genuinely tied dominant category (1 occurrence each) returns BOTH, not an arbitrary pick', show.categories.length === 2 && show.categories.includes('Sport') && show.categories.includes('Sciences'));
}

{
  const db = makeFakeD1([]);
  check('a channel with no programs at all returns an empty list, not a throw', (await listDistinctTitlesWithCategories(db, 'chan1')).length === 0);
  check('a missing channelId returns an empty list, not a throw', (await listDistinctTitlesWithCategories(db, null)).length === 0);
}

// =======================================================================
// setContentIabTags / getContentIabTags — the basic round trip
// =======================================================================
{
  const db = makeFakeD1([]);
  const tags = [{ taxonomy_version: '2.2', code: 'IAB17', label: 'Sports' }];
  const result = await setContentIabTags(db, { channelId: 'chan1', title: 'Grand Match', tags, source: 'auto' });
  check('setContentIabTags returns the real stored shape', result.channel_id === 'chan1' && result.title === 'Grand Match' && result.source === 'auto');

  const fetched = await getContentIabTags(db, 'chan1', 'Grand Match');
  check('getContentIabTags round-trips the exact tags just stored', JSON.stringify(fetched.iab_tags) === JSON.stringify(tags));
  check('an untagged title returns null, not an empty/fabricated object', (await getContentIabTags(db, 'chan1', 'Never Tagged')) === null);
}

{
  const db = makeFakeD1([]);
  let threw = false;
  try {
    await setContentIabTags(db, { channelId: 'chan1', title: 'X', tags: [], source: 'bogus' });
  } catch {
    threw = true;
  }
  check('an invalid source value ("bogus", neither auto nor manual) is rejected outright, not silently stored', threw);
}

// =======================================================================
// runAutoMapForChannel — the real orchestration, including the
// critical "never clobber a manual override" property
// =======================================================================
{
  const db = makeFakeD1(REALISTIC_PROGRAMS);
  const result = await runAutoMapForChannel(db, 'chan1');
  check('2 titles with a recognized editorial category get auto-mapped', result.mapped === 2);
  check('the 1 title with an unrecognized category is skipped, not written with an empty tag set', result.skipped_no_match === 1);
  check('nothing was manually tagged yet, so skipped_manual is 0 on this first run', result.skipped_manual === 0);

  const journalTags = await getContentIabTags(db, 'chan1', 'Le Journal');
  check('Le Journal was auto-tagged with the real mapped IAB 3.1 code for "Actualité" (Politics, 386 — 3.1 has no dedicated News category at all, it became a descriptive vector, not a content category, in the 3.x revision)', journalTags.iab_tags.some((t) => t.code === '386') && journalTags.source === 'auto');

  const mysteryTags = await getContentIabTags(db, 'chan1', 'Mystere Total');
  check('a title with a genuinely unrecognized category is never written at all — stays eligible for a real mapping later, not falsely marked "handled"', mysteryTags === null);
}

{
  // The critical property: a manual override survives a re-run of auto-mapping.
  const db = makeFakeD1(REALISTIC_PROGRAMS);
  await runAutoMapForChannel(db, 'chan1');

  const manualTags = [{ taxonomy_version: '2.2', code: 'IAB11-4', label: 'Politics' }];
  await setContentIabTags(db, { channelId: 'chan1', title: 'Le Journal', tags: manualTags, source: 'manual' });

  const secondRun = await runAutoMapForChannel(db, 'chan1');
  check('the second auto-map run explicitly skips the manually-tagged title', secondRun.skipped_manual === 1);
  check('the other title (never manually touched) still gets (re-)mapped normally on the second run', secondRun.mapped === 1);

  const journalAfter = await getContentIabTags(db, 'chan1', 'Le Journal');
  check('the manual override survives completely unchanged after re-running auto-map — the actual property this whole design exists for', JSON.stringify(journalAfter.iab_tags) === JSON.stringify(manualTags) && journalAfter.source === 'manual');
}

{
  const db = makeFakeD1(REALISTIC_PROGRAMS);
  await runAutoMapForChannel(db, 'chan1');
  const all = await listContentIabTagsForChannel(db, 'chan1');
  check('listContentIabTagsForChannel returns every real tagged title (2 — the unmapped one is correctly excluded)', all.length === 2);
  check('results are sorted by title', all[0].title <= all[1].title);
}

// =======================================================================
// Keyword-rule fallback (migrations/0013, models/iab-keyword-rules.js)
// — only consulted for a title with NO usable category at all, never
// layered on top of an already-successful category match.
// =======================================================================
function makeFakeD1WithKeywordRules(programsRows, keywordRules) {
  const base = makeFakeD1(programsRows);
  return {
    ...base,
    prepare(sql) {
      if (/FROM iab_keyword_rules/i.test(sql)) {
        return { async all() { return { results: keywordRules }; } };
      }
      return base.prepare(sql);
    },
  };
}

{
  const programsWithSubtitleFallback = [
    // Has a real category -> the category path wins, keyword rules never consulted for it.
    { title: 'Le Journal', category: '["Actualité"]', subtitle: null, checked_at: '2026-08-25T10:00:00.000Z' },
    // No category at all, but a subtitle a keyword rule matches.
    { title: '50 ans de pédiatrie', category: '[]', subtitle: 'Un sujet sur la pédiatrie moderne', checked_at: '2026-08-25T10:00:00.000Z' },
    // No category, no matching keyword either.
    { title: 'Titre totalement orphelin', category: '[]', subtitle: 'Rien de reconnaissable ici', checked_at: '2026-08-25T10:00:00.000Z' },
  ];
  const rules = [{ id: 1, keyword: 'pédiatrie', iab_code: '286', iab_label: 'Medical Health' }];

  const db = makeFakeD1WithKeywordRules(programsWithSubtitleFallback, rules);
  const result = await runAutoMapForChannel(db, 'chan1');

  check('the category-mapped title is counted under mapped_by_category, not mapped_by_keyword', result.mapped_by_category === 1);
  check('the subtitle-matched title is counted under mapped_by_keyword, not mapped_by_category', result.mapped_by_keyword === 1);
  check('the genuinely unmatched title is correctly skipped', result.skipped_no_match === 1);
  check('mapped is the real sum of both paths', result.mapped === 2);

  const tagged = await listContentIabTagsForChannel(db, 'chan1');
  const pediatrie = tagged.find((t) => t.title === '50 ans de pédiatrie');
  check('the keyword-matched title genuinely carries the real Medical Health tag', pediatrie && pediatrie.iab_tags.some((t) => t.code === '286'));
  check('a keyword-matched tag is still stored as source:auto, same as a category-matched one — both equally deterministic, neither AI', pediatrie.source === 'auto');
}

{
  // A title with a category that DOES resolve must never fall through
  // to keyword matching, even if its subtitle also happens to contain
  // a keyword pointing somewhere else — category always wins outright.
  const programs = [
    { title: 'Le Journal', category: '["Actualité"]', subtitle: 'Un sujet sur la pédiatrie moderne', checked_at: '2026-08-25T10:00:00.000Z' },
  ];
  const rules = [{ id: 1, keyword: 'pédiatrie', iab_code: '286', iab_label: 'Medical Health' }];
  const db = makeFakeD1WithKeywordRules(programs, rules);
  await runAutoMapForChannel(db, 'chan1');
  const tagged = await listContentIabTagsForChannel(db, 'chan1');
  const journal = tagged.find((t) => t.title === 'Le Journal');
  check('a title whose category already resolved never picks up an unrelated keyword tag from its own subtitle', journal.iab_tags.length === 1 && journal.iab_tags[0].code === '386');
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
