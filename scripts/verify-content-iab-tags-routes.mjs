// The /admin/content-iab-tags/* routes (routes/content-iab-tags.js) —
// the admin management surface for content-level IAB tagging.

import { handleListContentIabTags, handleAutoMapContentIabTags, handleSetContentIabTags } from '../src/routes/content-iab-tags.js';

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
      const isProgramsSelect = /FROM programs/i.test(sql);
      const isTagsSelectOne = /WHERE channel_id = \? AND title = \?/i.test(sql);
      const isTagsSelectAll = /WHERE channel_id = \? ORDER BY title/i.test(sql);
      const isUpsert = /INSERT INTO content_iab_tags/i.test(sql);
      const isKeywordRulesSelect = /FROM iab_keyword_rules/i.test(sql);
      return {
        // No keyword rules seeded in this file — parameterless
        // .all() support (real D1's own behavior), mirrors the same
        // fix applied to verify-content-iab-tags.mjs's fake D1.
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
  { title: 'Mystere Total', category: '["Genre Inconnu"]' },
];

// =======================================================================
// GET /admin/content-iab-tags
// =======================================================================
{
  const env = { DB: makeFakeD1(REALISTIC_PROGRAMS) };
  const res = await handleListContentIabTags({}, env, new URL('http://x/admin/content-iab-tags?channel_id=chan1'));
  const body = await res.json();
  check('200 with real distinct titles as untagged (nothing mapped yet)', res.status === 200 && body.untagged_titles.length === 2);
  check('the tagged list starts empty', body.tagged.length === 0);
  check('the known IAB category catalogue is included, useful for a UI dropdown', Array.isArray(body.known_iab_categories) && body.known_iab_categories.length > 0);
  check('the taxonomy version is included', body.iab_taxonomy_version === '3.1');
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleListContentIabTags({}, env, new URL('http://x/admin/content-iab-tags'));
  check('missing channel_id -> 400', res.status === 400);
}

// =======================================================================
// POST /admin/content-iab-tags/auto-map
// =======================================================================
{
  const env = { DB: makeFakeD1(REALISTIC_PROGRAMS) };
  const res = await handleAutoMapContentIabTags({ json: async () => ({ channel_id: 'chan1' }) }, env);
  const body = await res.json();
  check('auto-map succeeds and reports real counts', res.status === 200 && body.mapped === 1 && body.skipped_no_match === 1);

  const listRes = await handleListContentIabTags({}, env, new URL('http://x/admin/content-iab-tags?channel_id=chan1'));
  const listBody = await listRes.json();
  check('after auto-map, the mapped title moves from untagged to tagged', listBody.tagged.length === 1 && listBody.untagged_titles.length === 1);
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleAutoMapContentIabTags({ json: async () => ({}) }, env);
  check('missing channel_id in the body -> 400', res.status === 400);

  const malformed = await handleAutoMapContentIabTags({ json: async () => { throw new Error('bad'); } }, env);
  check('malformed JSON body -> 400, not a throw', malformed.status === 400);
}

// =======================================================================
// POST /admin/content-iab-tags/set
// =======================================================================
{
  const env = { DB: makeFakeD1([]) };
  const res = await handleSetContentIabTags({ json: async () => ({ channel_id: 'chan1', title: 'Grand Match', tags: [{ code: '483' }] }) }, env);
  const body = await res.json();
  check('a real manual tag assignment succeeds', res.status === 200 && body.source === 'manual');
  check('the label is filled in server-side from the known catalogue, not trusted from the client', body.iab_tags[0].label === 'Sports');
  check('the taxonomy_version is filled in server-side too', body.iab_tags[0].taxonomy_version === '3.1');
}

{
  const env = { DB: makeFakeD1([]) };
  const res = await handleSetContentIabTags({ json: async () => ({ channel_id: 'chan1', title: 'X', tags: [{ code: 'NOT_A_REAL_IAB_CODE' }] }) }, env);
  check('an unrecognized IAB code is rejected outright, never silently stored', res.status === 400);
}

{
  const env = { DB: makeFakeD1([]) };
  const missingTitle = await handleSetContentIabTags({ json: async () => ({ channel_id: 'chan1', tags: [{ code: '483' }] }) }, env);
  check('missing title -> 400', missingTitle.status === 400);

  const missingTags = await handleSetContentIabTags({ json: async () => ({ channel_id: 'chan1', title: 'X' }) }, env);
  check('missing tags array -> 400', missingTags.status === 400);
}

{
  // A manual set followed by a re-list confirms the round trip through the real routes, not just the model directly.
  const env = { DB: makeFakeD1(REALISTIC_PROGRAMS) };
  await handleSetContentIabTags({ json: async () => ({ channel_id: 'chan1', title: 'Le Journal', tags: [{ code: '386' }] }) }, env);
  const listRes = await handleListContentIabTags({}, env, new URL('http://x/admin/content-iab-tags?channel_id=chan1'));
  const listBody = await listRes.json();
  const journal = listBody.tagged.find((t) => t.title === 'Le Journal');
  check('a manually-set title is correctly reflected as tagged with source:manual through the real list route', journal && journal.source === 'manual' && journal.iab_tags[0].code === '386');
}

// =======================================================================
// channel_uuid as an alternative to channel_id (Cédric's explicit
// complaint, 2026-08-25: "c'est pour cela que je ne veux pas utiliser
// channel_id, c'est trop pauvre alors qu'on a un uuid fiable") — real
// resolution via a fake KV, not a mocked resolveChannelIdParam.
// =======================================================================
function makeFakeKv(sources) {
  const store = new Map();
  store.set('sources:index', JSON.stringify(sources.map((s) => s.id)));
  for (const s of sources) store.set(`source:${s.id}`, JSON.stringify(s));
  return { async get(k) { return store.has(k) ? store.get(k) : null; } };
}

{
  const kv = makeFakeKv([{ id: 'uuid-abc-123', channelId: 'Ina 70', name: 'Ina 70' }]);
  const env = { DB: makeFakeD1([]), EPGDOCTOR_USERS: kv };

  const url = new URL('http://x/admin/content-iab-tags?channel_uuid=uuid-abc-123');
  const res = await handleListContentIabTags({}, env, url);
  check('GET works with channel_uuid instead of channel_id, resolving to the real underlying channel_id', res.status === 200);
}

{
  const kv = makeFakeKv([{ id: 'uuid-abc-123', channelId: 'Ina 70', name: 'Ina 70' }]);
  const env = { DB: makeFakeD1([]), EPGDOCTOR_USERS: kv };

  const url = new URL('http://x/admin/content-iab-tags?channel_uuid=totally-unknown-uuid');
  const res = await handleListContentIabTags({}, env, url);
  const body = await res.json();
  check('an unknown channel_uuid is rejected with a clear 400, not a silent empty result', res.status === 400 && body.error.includes('channel_uuid'));
}

{
  const env = { DB: makeFakeD1([]), EPGDOCTOR_USERS: makeFakeKv([]) };
  const url = new URL('http://x/admin/content-iab-tags');
  const res = await handleListContentIabTags({}, env, url);
  check('neither channel_id nor channel_uuid supplied -> 400', res.status === 400);
}

{
  const kv = makeFakeKv([{ id: 'uuid-abc-123', channelId: 'chan1', name: 'Test' }]);
  const env = { DB: makeFakeD1(REALISTIC_PROGRAMS), EPGDOCTOR_USERS: kv };
  const res = await handleAutoMapContentIabTags({ json: async () => ({ channel_uuid: 'uuid-abc-123' }) }, env);
  check('POST auto-map works with channel_uuid in the body too, not just GET', res.status === 200);
}

{
  const kv = makeFakeKv([{ id: 'uuid-abc-123', channelId: 'chan1', name: 'Test' }]);
  const env = { DB: makeFakeD1([]), EPGDOCTOR_USERS: kv };
  const res = await handleSetContentIabTags({ json: async () => ({ channel_uuid: 'uuid-abc-123', title: 'Le Journal', tags: [{ code: '386' }] }) }, env);
  const body = await res.json();
  check('POST set works with channel_uuid, and the RESOLVED real channel_id (not the uuid itself) is what gets stored', res.status === 200 && body.channel_id === 'chan1');
}

{
  // Plain channel_id keeps working exactly as before — no regression for the existing calling convention.
  const env = { DB: makeFakeD1([]) };
  const url = new URL('http://x/admin/content-iab-tags?channel_id=chan1');
  const res = await handleListContentIabTags({}, env, url);
  check('plain channel_id (no KV involved at all) still works exactly as before — fully backward compatible', res.status === 200);
}

// =======================================================================
// unmapped_categories / untagged_no_category_count — Cédric, 2026-08-25:
// "il faut ici lister au moins les catégories non mappées pour
// faciliter le travail. là il faut devner, pointless!"
// =======================================================================
{
  const programsRows = [
    { title: 'Le Journal', category: JSON.stringify(['Actualité']), checked_at: '2026-08-25T10:00:00.000Z' },
    { title: 'Culture Show A', category: JSON.stringify(['Culture Générale']), checked_at: '2026-08-25T10:00:00.000Z' },
    { title: 'Culture Show B', category: JSON.stringify(['Culture Générale']), checked_at: '2026-08-25T10:00:00.000Z' },
    { title: 'Already Mapped Category', category: JSON.stringify(['News Magazine']), checked_at: '2026-08-25T10:00:00.000Z' },
    { title: 'No Category At All', category: JSON.stringify([]), checked_at: '2026-08-25T10:00:00.000Z' },
  ];
  const env = { DB: makeFakeD1(programsRows) };
  const res = await handleListContentIabTags({}, env, new URL('http://x/admin/content-iab-tags?channel_id=chan1'));
  const body = await res.json();

  check('a genuinely unmapped category (never added to EDITORIAL_CATEGORY_TO_IAB) is surfaced', body.unmapped_categories.some((u) => u.category === 'Culture Générale'));
  check('the unmapped category\u2019s real title count is correct (2 titles share it)', body.unmapped_categories.find((u) => u.category === 'Culture Générale').title_count === 2);
  check('a category already mapped in EDITORIAL_CATEGORY_TO_IAB (News Magazine, added 1.8.15) is never listed as unmapped', !body.unmapped_categories.some((u) => u.category === 'News Magazine'));
  check('a tagged title\u2019s own category (Actualité) never appears at all \u2014 only categories from UNTAGGED titles are relevant gaps', !body.unmapped_categories.some((u) => u.category === 'Actualité'));
  check('a title with a genuinely empty category list is counted separately, not as an "unmapped category"', body.untagged_no_category_count === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
