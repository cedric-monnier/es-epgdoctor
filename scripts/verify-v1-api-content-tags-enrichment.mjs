// The content:read-gated IAB tags enrichment on
// GET /v1/api/channels/programs (routes/v1-api.js) — Cédric's
// explicit request: improve the context passed to the real Ad
// Server's decision process. A key without content:read still sees
// every program normally (channels:read alone is enough), just
// without the iab_tags field — program access itself was never meant
// to depend on this new scope.

import { handleV1ChannelPrograms } from '../src/routes/v1-api.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeD1(programRows, tagsData) {
  return {
    prepare(sql) {
      const isProgramsSelect = /SELECT title, subtitle, description, category/i.test(sql);
      const isTagsSelect = /FROM content_iab_tags/i.test(sql);
      // queryProgramsInRange now runs TWO real queries in parallel
      // (identity-based dedup for program_id-having rows, plus the
      // original exact-slot fallback for rows without one — see
      // models/programs.js, 2026-08-25). This mock's programRows carry
      // no program_id, so only the fallback (program_id IS NULL) path
      // should ever see them.
      const isIdentitySelect = isProgramsSelect && /program_id IS NOT NULL/i.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isIdentitySelect) return { results: [] };
              if (isProgramsSelect) return { results: programRows };
              if (isTagsSelect) {
                const [, ...titles] = args;
                const rows = titles.filter((t) => tagsData.has(t)).map((t) => ({ title: t, iab_tags: tagsData.get(t) }));
                return { results: rows };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

function fakeUrl(params) {
  const u = new URL('http://x/v1/api/channels/programs');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

const programRows = [
  { title: 'Le Journal', start_at: '2026-08-24T10:00:00.000Z', end_at: '2026-08-24T10:30:00.000Z', category: '[]' },
  { title: 'Grand Match', start_at: '2026-08-24T11:00:00.000Z', end_at: '2026-08-24T13:00:00.000Z', category: '[]' },
];
const tagsData = new Map([['Le Journal', JSON.stringify([{ taxonomy_version: '2.2', code: 'IAB12', label: 'News' }])]]);

const authWithContentScope = { authorized: true, scopes: ['channels:read', 'content:read'], accessModes: ['api'] };
const authWithoutContentScope = { authorized: true, scopes: ['channels:read'], accessModes: ['api'] };

// =======================================================================
// With content:read — iab_tags is included on every program
// =======================================================================
{
  const env = { DB: makeFakeD1(programRows, tagsData) };
  const res = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' }), authWithContentScope);
  const body = await res.json();
  check('the request still succeeds', res.status === 200);
  const journal = body.data.programs.find((p) => p.title === 'Le Journal');
  const match = body.data.programs.find((p) => p.title === 'Grand Match');
  check('a title with real stored tags gets its actual IAB tags attached', journal.iab_tags.length === 1 && journal.iab_tags[0].code === 'IAB12');
  check('a title with no stored tags gets an empty array, not omitted or null', Array.isArray(match.iab_tags) && match.iab_tags.length === 0);
}

// =======================================================================
// Without content:read — programs are returned normally, just without the field
// =======================================================================
{
  const env = { DB: makeFakeD1(programRows, tagsData) };
  const res = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' }), authWithoutContentScope);
  const body = await res.json();
  check('program access itself is NOT gated by content:read \u2014 the request still succeeds with just channels:read', res.status === 200 && body.data.programs.length === 2);
  check('the iab_tags field is entirely absent (not an empty array) when the caller lacks content:read', !('iab_tags' in body.data.programs[0]));
}

// =======================================================================
// A caller with content:read but no channels:read is still denied
// entirely — content:read alone was never meant to unlock program access
// =======================================================================
{
  const env = { DB: makeFakeD1(programRows, tagsData) };
  const contentOnlyAuth = { authorized: true, scopes: ['content:read'], accessModes: ['api'] };
  const res = await handleV1ChannelPrograms({}, env, fakeUrl({ channel_id: 'chan1', since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' }), contentOnlyAuth);
  check('content:read alone, without channels:read, is still denied \u2014 channels:read remains the real gate on program access', res.status === 403);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
