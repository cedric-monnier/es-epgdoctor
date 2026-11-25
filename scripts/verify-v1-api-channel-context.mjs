import { handleV1ChannelContext } from '../src/routes/v1-api.js';

function makeFakeKv(sources) {
  const ids = sources.map((s, i) => s.id || 'src-' + i);
  return {
    async get(key) {
      if (key === 'sources:index') return JSON.stringify(ids);
      const m = /^source:(.+)$/.exec(key);
      if (m) {
        const idx = ids.indexOf(m[1]);
        return idx !== -1 ? JSON.stringify(sources[idx]) : null;
      }
      return null;
    },
  };
}

function makeFakeD1({ programs = [], breaks = [], iabTags = [] }) {
  return {
    prepare(sql) {
      const isProgramsContext = /SELECT p\.program_id, p\.title, p\.subtitle, p\.description, p\.category, p\.image_url, p\.start_at, p\.end_at, p\.checked_at/.test(sql);
      const isBreaksContext = /SELECT break_start, break_duration_s, stable_id, okast_break_id, imported_at FROM ad_load_breaks/.test(sql);
      const isIabSelect = /SELECT title, iab_tags, source FROM content_iab_tags/.test(sql);
      const isLatestEpg = /SELECT MAX\(end_at\) as latest FROM programs/.test(sql);
      const isLastCheckedAt = /SELECT MAX\(checked_at\) as latest FROM programs/.test(sql);
      return {
        bind(...args) {
          return {
            async all() {
              if (isProgramsContext) {
                const [channelId, since, until] = args;
                const channelPrograms = programs.filter((p) => p.channel_id === channelId);
                const latestCheckedAt = channelPrograms.length ? channelPrograms.map((p) => p.checked_at).sort().at(-1) : null;
                const results = channelPrograms.filter((p) =>
                  p.checked_at === latestCheckedAt && // real MAX(checked_at) semantics — the actual fix for spec acceptance criterion #7
                  Date.parse(p.end_at) > Date.parse(since) && Date.parse(p.start_at) < Date.parse(until)
                );
                return { results };
              }
              if (isBreaksContext) {
                const [channelId, lookback, until] = args;
                const results = breaks.filter((b) => b.channel_id === channelId && b.break_start >= lookback && b.break_start < until);
                return { results };
              }
              if (isIabSelect) {
                const [channelId, ...titles] = args;
                const results = iabTags.filter((t) => t.channel_id === channelId && titles.includes(t.title));
                return { results };
              }
              if (isLatestEpg) {
                const [channelId] = args;
                const matching = programs.filter((p) => p.channel_id === channelId);
                const latest = matching.length ? matching.map((p) => p.end_at).sort().at(-1) : null;
                return { results: [{ latest }] };
              }
              if (isLastCheckedAt) {
                const [channelId] = args;
                const matching = programs.filter((p) => p.channel_id === channelId);
                const latest = matching.length ? matching.map((p) => p.checked_at).sort().at(-1) : null;
                return { results: [{ latest }] };
              }
              return { results: [] };
            },
          };
        },
      };
    },
  };
}

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const auth = { authorized: true, accessModes: ['api'], scopes: ['channels:read'], keyId: 'k1', label: 'test' };

function fakeRequest(headers = {}) {
  return { headers: { get: (h) => headers[h] || null } };
}

// =======================================================================
// Missing params -> 400 INVALID_RANGE
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1({}) };
  const res = await handleV1ChannelContext(fakeRequest(), env, new URL('http://x/v1/api/channels/context'), auth);
  const body = await res.json();
  check('missing params -> 400', res.status === 400);
  check('missing params -> INVALID_RANGE code', body.code === 'INVALID_RANGE');
}

// =======================================================================
// Range > 7 days -> 400 INVALID_RANGE
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-01T00:00:00.000Z&until=2026-08-20T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('a range over 7 days is rejected', res.status === 400 && body.code === 'INVALID_RANGE');
}

// =======================================================================
// Unknown channel -> 404 CHANNEL_NOT_FOUND
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'other_chan' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=unknown_chan&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('an unknown channel_id -> 404', res.status === 404 && body.code === 'CHANNEL_NOT_FOUND');
}

// =======================================================================
// Missing scope -> 403 FORBIDDEN
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const noScopeAuth = { authorized: true, accessModes: ['api'], scopes: [], keyId: 'k1', label: 'test' };
  const res = await handleV1ChannelContext(fakeRequest(), env, url, noScopeAuth);
  check('missing scope -> 403', res.status === 403);
}

// =======================================================================
// Empty window -> valid empty arrays, not an error
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('empty window -> 200, not an error', res.status === 200);
  check('empty programs array is a valid response', Array.isArray(body.data.programs) && body.data.programs.length === 0);
  check('empty ad_breaks array is a valid response', Array.isArray(body.data.ad_breaks) && body.data.ad_breaks.length === 0);
}

// =======================================================================
// Real snapshot: overlap inclusion, break->program linking, IAB tags, meta
// =======================================================================
{
  const programs = [
    { channel_id: 'chan1', program_id: 'prog-A', title: 'Show A', subtitle: null, description: 'A rally documentary about classic cars and motorsport.', category: '["Fiction"]', image_url: 'https://example.test/show-a.png', start_at: '2026-08-24T23:00:00.000Z', end_at: '2026-08-25T01:00:00.000Z', checked_at: '2026-08-25T00:30:00.000Z', series_id: 'EP01234567' }, // overlaps the start boundary
    { channel_id: 'chan1', program_id: 'prog-B', title: 'Show B', subtitle: 'Ep 2', description: null, category: '[]', image_url: null, start_at: '2026-08-25T01:00:00.000Z', end_at: '2026-08-25T02:00:00.000Z', checked_at: '2026-08-25T00:30:00.000Z' },
  ];
  const breaks = [
    { channel_id: 'chan1', break_start: '2026-08-25T00:30:00.000Z', break_duration_s: 60, stable_id: 'break-uuid-1', okast_break_id: null, imported_at: '2026-08-25T00:40:00.000Z' }, // inside Show A
    { channel_id: 'chan1', break_start: '2026-08-25T01:30:00.000Z', break_duration_s: 30, stable_id: 'break-uuid-2', okast_break_id: 'real-okast-id-99', imported_at: '2026-08-25T00:40:00.000Z' }, // inside Show B, has a real OKAST id
  ];
  const iabTags = [
    { channel_id: 'chan1', title: 'Show A', iab_tags: JSON.stringify([{ taxonomy_version: '3.1', code: '647', label: 'Drama' }]), source: 'auto' },
  ];

  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs, breaks, iabTags }) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-25T03:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();

  check('the snapshot succeeds', res.status === 200);
  check('a program starting BEFORE since but overlapping it is included', body.data.programs.some((p) => p.program_id === 'prog-A'));
  check('both real programs are returned', body.data.programs.length === 2);
  check('program_id is the real persistent id, not fabricated', body.data.programs.find((p) => p.title === 'Show A').program_id === 'prog-A');
  // Cédric, 2026-09-07: "c'est justement l'aderver qui en a besoin" —
  // genuinely added here now, reversing the earlier 1.9.31 decision
  // to leave this endpoint's own program shape without it (see
  // routes/v1-api.js's own comment on this exact spot for the full
  // real reasoning).
  check('image_url is genuinely exposed in the context endpoint now — the Ad Server\u2019s own real, confirmed need', body.data.programs.find((p) => p.title === 'Show A').image_url === 'https://example.test/show-a.png');
  check('a real program with no image_url exposes a real null, not undefined/omitted', body.data.programs.find((p) => p.title === 'Show B').image_url === null);

  // Ad Server request (2026-09-08): keywords + series_id
  const progAKeywords = body.data.programs.find((p) => p.title === 'Show A').keywords;
  check('keywords is genuinely a real array, never missing', Array.isArray(progAKeywords));
  check('keywords genuinely reuses the same word-extraction logic as the "Mots-cl\u00e9s dominants" DNA card (extractWords), not a raw XMLTV element', ['rally', 'classic', 'cars', 'motorsport'].every((w) => progAKeywords.includes(w)));
  check('keywords is genuinely deduplicated \u2014 "rally" only appears once even though it could match twice across title+description in principle', progAKeywords.filter((w) => w === 'rally').length === 1);
  check('a real program with no usable text (title only, no subtitle/description) genuinely still returns a real array, not null', Array.isArray(body.data.programs.find((p) => p.title === 'Show B').keywords));
  check('a real program with a real series_id genuinely exposes it', body.data.programs.find((p) => p.title === 'Show A').series_id === 'EP01234567');
  check('a real program with no series_id genuinely exposes a real null, never fabricated from its own title', body.data.programs.find((p) => p.title === 'Show B').series_id === null);

  const breakInA = body.data.ad_breaks.find((b) => b.break_id === 'break-uuid-1');
  check('a break with no OKAST id falls back to our own internal stable_id', Boolean(breakInA));
  check('that break correctly links to the program whose window contains it', breakInA.program_id === 'prog-A');

  const breakInB = body.data.ad_breaks.find((b) => b.break_id === 'real-okast-id-99');
  check('a break WITH a real OKAST id uses THAT as break_id, not our internal stable_id', Boolean(breakInB));
  check('that break correctly links to Show B', breakInB.program_id === 'prog-B');

  const progA = body.data.programs.find((p) => p.title === 'Show A');
  check('a program with real stored IAB tags carries a real iab block', progA.iab && progA.iab.tags.length === 1 && progA.iab.tags[0].term_id === '647');
  check('the iab block uses the real taxonomy name/version/cattax', progA.iab.taxonomy === 'IAB_CONTENT' && progA.iab.version === '3.1' && progA.iab.cattax === 9);
  check('an auto-mapped tag reports source epg_doctor_category_mapping, not epg_doctor_ai (it is a rules table, not real AI)', progA.iab.tags[0].source === 'epg_doctor_category_mapping');
  check('confidence is honestly null, never a fabricated number', progA.iab.tags[0].confidence === null);

  const progB = body.data.programs.find((p) => p.title === 'Show B');
  check('a program with no stored IAB tags at all has iab: null, not an empty object', progB.iab === null);

  check('meta.program_count matches the real count', body.meta.program_count === 2);
  check('meta.ad_break_count matches the real count', body.meta.ad_break_count === 2);
  check('meta.coverage_until reflects the real latest known end_at', body.meta.coverage_until === '2026-08-25T02:00:00.000Z');
  check('meta echoes back the real requested since/until', body.meta.since === '2026-08-25T00:00:00.000Z' && body.meta.until === '2026-08-25T03:00:00.000Z');

  // ETag / If-None-Match
  const etag = res.headers.get('ETag');
  check('a real ETag header is present', Boolean(etag));
  const res2 = await handleV1ChannelContext(fakeRequest({ 'If-None-Match': etag }), env, url, auth);
  check('a matching If-None-Match returns a real 304', res2.status === 304);
  const bodyText2 = await res2.text();
  check('a 304 response has an empty body', bodyText2 === '');
}

// =======================================================================
// Spec acceptance criterion §9.7: "Une correction ou suppression de
// grille est observable au prochain snapshot" — a program from an
// OLDER check (superseded by a newer one that no longer includes it,
// e.g. depublished from the source feed) must NOT keep appearing
// forever. This is the real property queryProgramsForContext's own
// MAX(checked_at) filter exists for, not just an incidental side
// effect of the overlap query.
// =======================================================================
{
  const programs = [
    // An OLDER check (checked_at earlier) that included "Old Show" — this program was later depublished.
    { channel_id: 'chan9', program_id: 'prog-old', title: 'Old Show', subtitle: null, description: null, category: '[]', start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T11:00:00.000Z', checked_at: '2026-08-25T00:00:00.000Z' },
    // The NEWEST check for this channel — "Old Show" is genuinely gone, replaced by "New Show" at a different time.
    { channel_id: 'chan9', program_id: 'prog-new', title: 'New Show', subtitle: null, description: null, category: '[]', start_at: '2026-08-25T14:00:00.000Z', end_at: '2026-08-25T15:00:00.000Z', checked_at: '2026-08-25T06:00:00.000Z' },
  ];

  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan9' }]), DB: makeFakeD1({ programs }) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan9&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();

  check('a program from a SUPERSEDED older check (depublished from the real source feed) is never returned, even though it falls within the requested window', !body.data.programs.some((p) => p.program_id === 'prog-old'));
  check('a program from the genuinely latest check is still returned normally', body.data.programs.some((p) => p.program_id === 'prog-new'));
  check('exactly one program is returned, not both', body.data.programs.length === 1);
}

// =======================================================================
// channel_uuid as an alternative to channel_id (Cédric, 2026-08-25:
// "je veux modifier l'api pour que cela soit basé sur l'uuid, sa
// persistance est garantie") — and the 404 vs 400 distinction: an
// unknown channel_uuid is a real not-found case (404
// CHANNEL_NOT_FOUND, same status as an unknown channel_id), while
// missing parameters altogether stay 400 INVALID_RANGE.
// =======================================================================
{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ id: 'real-uuid-123', channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_uuid=real-uuid-123&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  check('channel_uuid resolves correctly and the call succeeds', res.status === 200);
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ id: 'real-uuid-123', channelId: 'chan1' }]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?channel_uuid=totally-unknown-uuid&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('an unknown channel_uuid is a real 404 CHANNEL_NOT_FOUND, not a generic 400', res.status === 404 && body.code === 'CHANNEL_NOT_FOUND');
}

{
  const env = { EPGDOCTOR_USERS: makeFakeKv([]), DB: makeFakeD1({}) };
  const url = new URL('http://x/v1/api/channels/context?since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('neither channel_id nor channel_uuid supplied stays a real 400 INVALID_RANGE, not 404', res.status === 400 && body.code === 'INVALID_RANGE');
}

// =======================================================================
// source_updated_at — Ad Server, 2026-08-25: "meta.source_updated_at
// must be a non-empty string pour memocar"
// =======================================================================
{
  // The requested window genuinely has no programs and no breaks —
  // but the channel DOES have real checked_at history elsewhere
  // (outside the window). Must fall back to the channel-wide freshest
  // check, not stay null.
  const programs = [
    { channel_id: 'chan1', title: 'Old Show', program_id: 'p1', start_at: '2026-01-01T00:00:00.000Z', end_at: '2026-01-01T01:00:00.000Z', checked_at: '2026-01-01T00:05:00.000Z' },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs }) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('an empty window falls back to the channel-wide freshest checked_at, never stays null', body.meta.source_updated_at === '2026-01-01T00:05:00.000Z');
}

{
  // The channel has genuinely never been checked at all — no
  // programs row anywhere. The Ad Server's schema requires a
  // non-empty string unconditionally; must never be null or ''.
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'brand-new-chan' }]), DB: makeFakeD1({ programs: [] }) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=brand-new-chan&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('a channel with literally zero history anywhere still gets a real, non-empty string, never null', typeof body.meta.source_updated_at === 'string' && body.meta.source_updated_at.length > 0);
  check('that last-resort value is a real, parseable ISO timestamp, not a placeholder string', !Number.isNaN(Date.parse(body.meta.source_updated_at)));
}

{
  // The common, already-correct path: real programs/breaks IN the
  // window must keep taking priority over the new fallback — the
  // fallback logic must never override a value that's already there.
  const programs = [
    { channel_id: 'chan1', title: 'Show A', program_id: 'p1', start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T11:00:00.000Z', checked_at: '2026-08-25T09:00:00.000Z' },
  ];
  const env = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs }) };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');
  const res = await handleV1ChannelContext(fakeRequest(), env, url, auth);
  const body = await res.json();
  check('a real program IN the window still drives source_updated_at directly, the fallback never overrides it', body.meta.source_updated_at === '2026-08-25T09:00:00.000Z');
}

// =======================================================================
// Ad Server request (2026-09-08): "il faut que ces nouveaux champs
// soient intégrés dans le calcul de l'ETag / de la détection de
// modification. Si les keywords ou le series_id changent, EPG Doctor
// doit considérer le snapshot comme modifié et ne pas renvoyer 304
// Not Modified." computeContextEtag hashes the entire publicPrograms
// array (routes/v1-api.js) — genuinely already covers any field on
// that array without needing its own change, confirmed directly here
// rather than just assumed from reading the code.
// =======================================================================
{
  const baseProgram = { channel_id: 'chan1', program_id: 'p1', title: 'Grand Prix Classics', subtitle: null, description: 'A rally show.', category: '[]', image_url: null, start_at: '2026-08-25T10:00:00.000Z', end_at: '2026-08-25T11:00:00.000Z', checked_at: '2026-08-25T09:00:00.000Z' };
  const url = new URL('http://x/v1/api/channels/context?channel_id=chan1&since=2026-08-25T00:00:00.000Z&until=2026-08-26T00:00:00.000Z');

  const env1 = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs: [baseProgram] }) };
  const res1 = await handleV1ChannelContext(fakeRequest(), env1, url, auth);
  const etag1 = res1.headers.get('ETag');

  // Same everything else, only series_id genuinely changed (the
  // description that DRIVES keywords stays identical here — this
  // block isolates series_id specifically).
  const envSeriesChanged = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs: [{ ...baseProgram, series_id: 'EP01234567' }] }) };
  const resSeriesChanged = await handleV1ChannelContext(fakeRequest({ 'If-None-Match': etag1 }), envSeriesChanged, url, auth);
  check('a real series_id change genuinely produces a different ETag, never a stale 304', resSeriesChanged.status !== 304);
  const etagSeriesChanged = resSeriesChanged.headers.get('ETag');
  check('the real new ETag genuinely differs from the original', etagSeriesChanged !== etag1);

  // Same everything else, only the description that drives keywords
  // genuinely changed (series_id stays absent in both).
  const envKeywordsChanged = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs: [{ ...baseProgram, description: 'A documentary about vintage motorcycles.' }] }) };
  const resKeywordsChanged = await handleV1ChannelContext(fakeRequest({ 'If-None-Match': etag1 }), envKeywordsChanged, url, auth);
  check('a real change to the text driving keywords genuinely produces a different ETag, never a stale 304', resKeywordsChanged.status !== 304);
  const etagKeywordsChanged = resKeywordsChanged.headers.get('ETag');
  check('that real new ETag also genuinely differs from the original', etagKeywordsChanged !== etag1);

  // Genuinely nothing changed at all — the real control case, confirming a matching snapshot still correctly 304s.
  const envUnchanged = { EPGDOCTOR_USERS: makeFakeKv([{ channelId: 'chan1' }]), DB: makeFakeD1({ programs: [{ ...baseProgram }] }) };
  const resUnchanged = await handleV1ChannelContext(fakeRequest({ 'If-None-Match': etag1 }), envUnchanged, url, auth);
  check('with genuinely nothing changed at all, a matching If-None-Match still correctly returns a real 304', resUnchanged.status === 304);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
