import { buildContentIntelligence, buildContentTrend } from '../src/lib/content-intelligence.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(title, startIso, minutes, category) {
  const start = new Date(startIso);
  const end = new Date(start.getTime() + minutes * 60000);
  return { title, start: start.toISOString(), end: end.toISOString(), category: category ? [category] : [] };
}

// --- A realistic scenario loosely shaped after the original design
// document's own worked example (18 airings, ~52min, spread over a
// 14-day window) — independently constructed, not copied numbers, so
// this is a genuine check rather than one tuned to a known answer. ---
{
  const programs = [
    prog('El ADN Perdido', '2026-08-12T14:30:00.000Z', 52),
    prog('El ADN Perdido', '2026-08-12T20:00:00.000Z', 52),
    prog('El ADN Perdido', '2026-08-13T08:00:00.000Z', 52),
    prog('El ADN Perdido', '2026-08-15T09:00:00.000Z', 52),
    prog('El ADN Perdido', '2026-08-17T14:00:00.000Z', 52),
    prog('El ADN Perdido', '2026-08-17T14:10:00.000Z', 52), // deliberately a 10-minute gap, for the under-6h stat
    // Other channel programming, so channel airtime share is meaningful (not trivially 100%).
    prog('Autre Programme', '2026-08-12T00:00:00.000Z', 25, 'Autre'),
    prog('Autre Programme', '2026-08-13T00:00:00.000Z', 25, 'Autre'),
    prog('Autre Programme', '2026-08-14T00:00:00.000Z', 25, 'Autre'),
  ];

  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-26T00:00:00.000Z');
  check('title preserved with original casing, not the lowercased matching key', result.title === 'El ADN Perdido');

  check('exposure: 6 airings', result.exposure.airings === 6);
  check('exposure: total minutes = 6 \u00d7 52 = 312', result.exposure.total_minutes === 312);
  check('exposure: 4 active days (Aug 12, 13, 15, 17)', result.exposure.active_days === 4);
  check('exposure: total_days reflects the requested 14-day window', result.exposure.total_days === 14);
  check('exposure: first/last aired match the actual extremes', result.exposure.first_aired === '2026-08-12T14:30:00.000Z' && result.exposure.last_aired === '2026-08-17T14:10:00.000Z');
  check('exposure: channel share > 0 and < 100 (real content among other programming, not the whole channel)', result.exposure.channel_airtime_share_pct > 0 && result.exposure.channel_airtime_share_pct < 100);

  check('rotation: 5 gaps between 6 consecutive airings', result.rotation.gap_count === 5);
  check('rotation: the deliberate 10-minute gap counts toward under-6h', result.rotation.reair_under_6h_pct > 0);
  check('rotation: shortest gap is the 10-minute one (\u2248 0.17h)', result.rotation.shortest_reair_hours < 1);
  check('rotation: longest gap spans the Aug 15 -> Aug 17 jump (\u2248 53h)', result.rotation.longest_reair_hours > 48);

  check('timeline: one entry per active day, sorted', result.timeline.map((t) => t.date).join(',') === '2026-08-12,2026-08-13,2026-08-15,2026-08-17');
  check('timeline: Aug 12 has 2 airing timestamps (both same day)', result.timeline[0].starts.length === 2);
  check('timeline: Aug 17 has both of the close-together airings', result.timeline[3].starts.length === 2);

  check('channel_baseline present, a real number derived from buildDna', typeof result.channel_baseline.median_reair_interval_hours === 'number');
}

// --- Edge cases ---
{
  const programs = [prog('Une Emission', '2026-08-01T10:00:00.000Z', 30)];
  const result = buildContentIntelligence(programs, 'Une Emission', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z');
  check('a single airing: exposure still computed (1 airing)', result.exposure.airings === 1);
  check('a single airing: rotation is null (no gap possible with only one airing — not a fabricated 0)', result.rotation === null);
}

{
  const programs = [prog('Real Show', '2026-08-01T10:00:00.000Z', 30)];
  const result = buildContentIntelligence(programs, 'Ce Titre N\u2019Existe Pas', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z');
  check('title with zero airings in this window -> null, not a fabricated empty result', result === null);
}

{
  check('empty title string -> null, no throw', buildContentIntelligence([{ title: 'A', start: '2026-08-01T10:00:00.000Z', end: '2026-08-01T10:30:00.000Z' }], '', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z') === null);
  check('empty programs array -> null, no throw', buildContentIntelligence([], 'Anything', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z') === null);
  check('null programs -> null, no throw', buildContentIntelligence(null, 'Anything', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z') === null);
}

{
  // Title matches but every occurrence has no usable start timestamp — matched by title, nothing temporal to report.
  const programs = [{ title: 'Sans Horaire', start: null, end: null, duration_seconds: 1800 }];
  check('title matches but no valid timestamps at all -> null, not a crash on Date.parse(null)', buildContentIntelligence(programs, 'Sans Horaire', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z') === null);
}

// --- Case-insensitive matching, same convention as buildDna's own unique-title counting ---
{
  const programs = [
    prog('LE GRAND JEU', '2026-08-01T10:00:00.000Z', 30),
    prog('le grand jeu', '2026-08-02T10:00:00.000Z', 30),
    prog('Le Grand Jeu', '2026-08-03T10:00:00.000Z', 30),
  ];
  const result = buildContentIntelligence(programs, 'le GRAND jeu', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z');
  check('case-insensitive matching picks up all 3 differently-cased airings', result.exposure.airings === 3);
}

// --- details — the rich per-title metadata Cédric asked to reuse
// from the "most repeated" component, filled in from whichever
// occurrence has each field first (same convention as buildDna's own
// titleDetails, mirrored here). ---
{
  const programs = [
    { title: 'Jeanne Weber', start: '2026-08-20T22:37:00.000Z', end: '2026-08-20T22:56:00.000Z', category: ['Documentaire'], subtitle: null, description: null, image_url: 'https://x/jw.jpg', language: null },
    { title: 'Jeanne Weber', start: '2026-08-21T00:09:00.000Z', end: '2026-08-21T00:28:00.000Z', category: [], subtitle: null, description: 'Au d\u00e9but du XXe si\u00e8cle...', image_url: null, language: 'fr' },
    { title: 'Jeanne Weber', start: '2026-08-21T04:36:00.000Z', end: '2026-08-21T04:55:00.000Z', category: [], subtitle: 'Un fait divers', description: null, image_url: null, language: null },
  ];
  const result = buildContentIntelligence(programs, 'Jeanne Weber', '2026-08-20T00:00:00.000Z', '2026-08-27T00:00:00.000Z');

  check('details is present', result.details !== undefined);
  check('details: image_url filled from the FIRST occurrence that has one (airing 1)', result.details.image_url === 'https://x/jw.jpg');
  check('details: description filled from the first occurrence that has one (airing 2), even though airing 1 came first overall', result.details.description === 'Au d\u00e9but du XXe si\u00e8cle...');
  check('details: subtitle filled from the first occurrence that has one (airing 3)', result.details.subtitle === 'Un fait divers');
  check('details: language filled from airing 2 (the only one with a value)', result.details.language === 'fr');
  check('details: category filled from airing 1 (the only one with a non-empty array)', JSON.stringify(result.details.category) === JSON.stringify(['Documentaire']));
  check('details: duration_minutes computed from the first airing (19 min)', result.details.duration_minutes === 19);
  check('details: airings list has all 3, sorted, with start AND end', result.details.airings.length === 3 && result.details.airings[0].start === '2026-08-20T22:37:00.000Z' && result.details.airings[0].end === '2026-08-20T22:56:00.000Z');
}

{
  // No airing at all has a given field -> stays null/empty, not fabricated.
  const programs = [
    { title: 'Sans Metadata', start: '2026-08-01T10:00:00.000Z', end: '2026-08-01T10:30:00.000Z', category: [], subtitle: null, description: null, image_url: null, language: null },
  ];
  const result = buildContentIntelligence(programs, 'Sans Metadata', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z');
  check('details: all-absent fields stay null/empty, not fabricated placeholders', result.details.image_url === null && result.details.subtitle === null && result.details.description === null && result.details.language === null && JSON.stringify(result.details.category) === '[]');
}

// --- Calendar — one entry per calendar day in the requested range,
// zero-airing days included explicitly (Phase 2). ---
{
  const programs = [
    prog('El ADN Perdido', '2026-08-12T22:00:00.000Z', 30),
    prog('El ADN Perdido', '2026-08-14T23:00:00.000Z', 30),
    prog('El ADN Perdido', '2026-08-14T23:40:00.000Z', 30), // a SECOND airing the same day, count should be 2 not 1
  ];
  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-16T00:00:00.000Z');
  check('calendar: exactly one entry per requested day (4 days), in order', result.calendar.map((c) => c.date).join(',') === '2026-08-12,2026-08-13,2026-08-14,2026-08-15');
  check('calendar: Aug 12 shows count 1', result.calendar[0].count === 1);
  check('calendar: Aug 13 (no airing at all) shows an explicit 0, not omitted', result.calendar[1].count === 0);
  check('calendar: Aug 14 (two airings) shows count 2, not 1', result.calendar[2].count === 2);
  check('calendar: Aug 15 (no airing) shows an explicit 0', result.calendar[3].count === 0);
}

{
  // range=day equivalent — a single-day window still produces a well-formed 1-entry calendar.
  const programs = [prog('X', '2026-08-12T10:00:00.000Z', 30)];
  const result = buildContentIntelligence(programs, 'X', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z');
  check('calendar: a single-day range produces exactly 1 entry', result.calendar.length === 1 && result.calendar[0].date === '2026-08-12' && result.calendar[0].count === 1);
}

// --- Dayparts — this title's own airtime split across the same 4
// buckets buildDna uses for the channel, compared to the channel's
// own daypart_profile for the same program set (Phase 2). ---
{
  const programs = [
    prog('El ADN Perdido', '2026-08-12T22:00:00.000Z', 52), // 22:00 UTC -> soiree
    prog('El ADN Perdido', '2026-08-13T23:00:00.000Z', 52), // soiree
    prog('El ADN Perdido', '2026-08-14T08:00:00.000Z', 52), // matin
    // Channel-wide programming with a DIFFERENT daypart shape, so the "vs channel" comparison is genuinely meaningful (not trivially identical).
    prog('Autre', '2026-08-12T02:00:00.000Z', 30), // nuit
    prog('Autre', '2026-08-12T09:00:00.000Z', 30), // matin
  ];
  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-15T00:00:00.000Z');
  check('dayparts: exactly the 4 standard buckets, in the same order as buildDna\u2019s own daypart_profile', result.dayparts.map((d) => d.key).join(',') === 'nuit,matin,apres_midi,soiree');

  const soiree = result.dayparts.find((d) => d.key === 'soiree');
  const matin = result.dayparts.find((d) => d.key === 'matin');
  const nuit = result.dayparts.find((d) => d.key === 'nuit');
  check('dayparts: soiree correctly sums BOTH soiree airings (104 min)', soiree.minutes === 104);
  check('dayparts: soiree is the majority of this title\u2019s own airtime (66.7%)', soiree.pct === 66.7);
  check('dayparts: this title has ZERO nuit minutes, even though the channel itself does (13.9%) — the two are genuinely independent, not accidentally copied from each other', nuit.minutes === 0 && nuit.channel_pct > 0);
  check('dayparts: channel_pct is present and numeric on every bucket (the "vs channel" comparison Cédric asked for)', result.dayparts.every((d) => typeof d.channel_pct === 'number'));
  check('dayparts: matin channel_pct reflects the channel-wide mix (not just this title\u2019s own matin share)', matin.channel_pct !== matin.pct);
}

{
  // A title with airings in only ONE daypart -> the other 3 buckets are explicit zeros, not omitted.
  const programs = [prog('Nuit Seulement', '2026-08-01T02:00:00.000Z', 30)];
  const result = buildContentIntelligence(programs, 'Nuit Seulement', '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  check('dayparts: still all 4 buckets present even when only 1 has real data', result.dayparts.length === 4);
  check('dayparts: the 3 empty buckets are explicit 0%, not null/undefined', result.dayparts.filter((d) => d.key !== 'nuit').every((d) => d.pct === 0));
  check('dayparts: the one real bucket (nuit) correctly shows 100%', result.dayparts.find((d) => d.key === 'nuit').pct === 100);
}

// --- Scheduling pattern + Context (Phase 3) — a scenario with a real
// back-to-back pair (immediately consecutive, no gap) AND a genuinely
// standalone airing, so both branches of the standalone/back-to-back
// split are exercised, not just one. ---
{
  const programs = [
    prog('Before A', '2026-08-12T09:00:00.000Z', 30, 'Sport'),
    prog('El ADN Perdido', '2026-08-12T10:00:00.000Z', 52, 'Documentaire'),
    // Immediately consecutive with the airing above (10:52 = exact end of the previous one) — a real back-to-back pair.
    prog('El ADN Perdido', '2026-08-12T10:52:00.000Z', 52, 'Documentaire'),
    prog('After AB', '2026-08-12T11:44:00.000Z', 16, 'Documentaire'),
    prog('Standalone Before', '2026-08-13T13:00:00.000Z', 30, 'Cuisine'),
    prog('El ADN Perdido', '2026-08-13T14:00:00.000Z', 52, 'Documentaire'), // isolated on both sides -> standalone
    prog('Standalone After', '2026-08-13T15:00:00.000Z', 30, 'Cuisine'),
  ];
  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-14T00:00:00.000Z');

  check('scheduling: 2 of 3 airings are back-to-back (66.7%)', result.scheduling.back_to_back_pct === 66.7);
  check('scheduling: 1 of 3 airings is genuinely standalone (33.3%)', result.scheduling.standalone_pct === 33.3);
  check('scheduling: the two percentages sum to exactly 100', Math.round((result.scheduling.standalone_pct + result.scheduling.back_to_back_pct) * 10) / 10 === 100);
  check('scheduling: duration stats computed correctly (all 3 airings are 52 min -> stdev 0)', result.scheduling.duration.avg_minutes === 52 && result.scheduling.duration.stdev_minutes === 0 && result.scheduling.duration.min_minutes === 52 && result.scheduling.duration.max_minutes === 52);

  check('context: lead-in sample size is 3 (every airing had a real neighbor before it)', result.context.lead_in_sample_size === 3);
  check('context: lead-out sample size is 3', result.context.lead_out_sample_size === 3);
  check('context: "Before A" correctly identified as a lead-in (the real program immediately before the first airing)', result.context.top_lead_in.some((t) => t.name === 'Before A'));
  check('context: the title\u2019s OWN second airing appears as a lead-out for the first (the back-to-back pair, seen from the adjacency side)', result.context.top_lead_out.some((t) => t.name === 'El ADN Perdido'));
  check('context: lead-out category mix correctly weights Documentaire higher (2 of 3 neighbors) than Cuisine (1 of 3)', result.context.lead_out_categories[0].name === 'Documentaire' && result.context.lead_out_categories[0].pct === 66.7);
}

{
  // Single airing with real neighbors on both sides -> still 100% standalone (no same-title neighbor at all), not a fabricated back-to-back.
  const programs = [
    prog('Neighbor Before', '2026-08-01T09:00:00.000Z', 30, 'Sport'),
    prog('Solo Show', '2026-08-01T10:00:00.000Z', 30, 'Documentaire'),
    prog('Neighbor After', '2026-08-01T10:30:00.000Z', 30, 'Cuisine'),
  ];
  const result = buildContentIntelligence(programs, 'Solo Show', '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  check('a single airing with real (different-title) neighbors on both sides: 100% standalone', result.scheduling.standalone_pct === 100 && result.scheduling.back_to_back_pct === 0);
  check('context: exactly 1 lead-in and 1 lead-out sample', result.context.lead_in_sample_size === 1 && result.context.lead_out_sample_size === 1);
}

{
  // The VERY FIRST program in the whole range has no lead-in at all; the VERY LAST has no lead-out — both must degrade gracefully, not crash or fabricate a neighbor.
  const programs = [prog('Only Show', '2026-08-01T10:00:00.000Z', 30, 'Documentaire')];
  const result = buildContentIntelligence(programs, 'Only Show', '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  check('the only program in the whole schedule: no lead-in, no lead-out, no throw', result.context.lead_in_sample_size === 0 && result.context.lead_out_sample_size === 0);
  check('empty top_lead_in/top_lead_out arrays, not null or a crash', Array.isArray(result.context.top_lead_in) && result.context.top_lead_in.length === 0 && Array.isArray(result.context.top_lead_out) && result.context.top_lead_out.length === 0);
  check('a single airing with literally no neighbors at all is still standalone by definition (no SAME-title neighbor exists)', result.scheduling.standalone_pct === 100);
}

// --- Ad environment (feature request: cross-reference content hours
// with hourly ad load) — a scenario deliberately built so the
// content's own hours are heavier-loaded than the channel average,
// so the comparison is genuinely meaningful, not accidental. ---
{
  const programs = [
    prog('El ADN Perdido', '2026-08-12T22:00:00.000Z', 52), // hour 22
    prog('El ADN Perdido', '2026-08-13T22:00:00.000Z', 52), // hour 22 again, different day
  ];
  const adLoadRows = [
    { date: '2026-08-12', hour: 22, avails_number: 12, avails_duration_s: 400 },
    { date: '2026-08-13', hour: 22, avails_number: 10, avails_duration_s: 350 },
    { date: '2026-08-12', hour: 2, avails_number: 2, avails_duration_s: 60 },
    { date: '2026-08-12', hour: 10, avails_number: 3, avails_duration_s: 90 },
  ];
  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-14T00:00:00.000Z', adLoadRows);

  check('ad_environment present when hourly rows overlap this content\u2019s own hours', result.ad_environment !== null);
  check('matched_hours counts the 2 distinct date+hour slots this content actually occupies', result.ad_environment.matched_hours === 2);
  check('avg_avails correctly averages ONLY the content\u2019s own matched hours (12+10)/2 = 11', result.ad_environment.avg_avails === 11);
  check('channel_avg_avails averages ALL 4 hourly rows, not just the content\u2019s own 2 ((12+10+2+3)/4 = 6.75 -> 6.8)', result.ad_environment.channel_avg_avails === 6.8);
  check('this content genuinely airs during heavier-than-average load (11 > 6.8)', result.ad_environment.avg_avails > result.ad_environment.channel_avg_avails);
}

{
  // Two airings starting within the SAME date+hour slot -> counted ONCE, not double-counted.
  const programs = [
    prog('Double Same Hour', '2026-08-12T22:00:00.000Z', 20),
    prog('Double Same Hour', '2026-08-12T22:25:00.000Z', 20), // same date, same hour (22), different airing
  ];
  const adLoadRows = [{ date: '2026-08-12', hour: 22, avails_number: 8, avails_duration_s: 200 }];
  const result = buildContentIntelligence(programs, 'Double Same Hour', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', adLoadRows);
  check('two airings in the SAME hour slot count as 1 matched hour, not 2 (no double-counting)', result.ad_environment.matched_hours === 1);
  check('avg_avails is the single row\u2019s own value, not doubled', result.ad_environment.avg_avails === 8);
}

{
  // No ad load rows at all (non-OKAST channel, or none imported) -> ad_environment stays null, not a fabricated comparison.
  const programs = [prog('No Ad Data', '2026-08-12T10:00:00.000Z', 30)];
  const noRows = buildContentIntelligence(programs, 'No Ad Data', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', []);
  check('empty ad load rows array -> ad_environment is null', noRows.ad_environment === null);
  const undefinedRows = buildContentIntelligence(programs, 'No Ad Data', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z');
  check('adLoadHourlyRows omitted entirely (5th param not passed) -> ad_environment is null, no throw', undefinedRows.ad_environment === null);
}

{
  // Ad load data exists for the channel, but NONE of it overlaps this content's own airing hours -> null, not a misleading zero-based comparison.
  const programs = [prog('Airs At Noon', '2026-08-12T12:00:00.000Z', 30)]; // hour 12
  const adLoadRows = [{ date: '2026-08-12', hour: 22, avails_number: 5, avails_duration_s: 100 }]; // only hour 22 imported, never hour 12
  const result = buildContentIntelligence(programs, 'Airs At Noon', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', adLoadRows);
  check('ad load data exists for the channel but never overlaps this content\u2019s own hours -> ad_environment is null, not a fabricated 0', result.ad_environment === null);
}

// --- ad_exposure (feature request: precise break-level cross-
// reference, replacing the hourly approximation above with a real
// break_start-vs-program-window join) — the same "content airs during
// heavier-than-average load" scenario as ad_environment above, but
// built so the manual arithmetic is independently verifiable. ---
{
  const programs = [
    prog('El ADN Perdido', '2026-08-12T10:00:00.000Z', 52), // 10:00-10:52
    prog('Autre', '2026-08-12T10:52:00.000Z', 28), // 10:52-11:20
  ];
  const breaks = [
    { break_start: '2026-08-12T10:20:00.000Z', break_duration_s: 60, avails_number: 4 }, // inside El ADN Perdido
    { break_start: '2026-08-12T10:45:00.000Z', break_duration_s: 90, avails_number: 6 }, // inside El ADN Perdido
    { break_start: '2026-08-12T11:05:00.000Z', break_duration_s: 30, avails_number: 2 }, // inside Autre only
  ];
  const result = buildContentIntelligence(programs, 'El ADN Perdido', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, breaks);

  check('ad_exposure present when break rows overlap this content\u2019s own airing windows', result.ad_exposure !== null);
  check('breaks_count: exactly the 2 breaks that fall within El ADN Perdido\u2019s own window, not the 3rd one in "Autre"', result.ad_exposure.breaks_count === 2);
  check('avails_count: sums the 2 matched breaks\u2019 own avails_number (4+6=10)', result.ad_exposure.avails_count === 10);
  check('ad_seconds: sums the 2 matched breaks\u2019 own duration (60+90=150)', result.ad_exposure.ad_seconds === 150);
  check('ad_seconds_per_minute: 150s over 52 real minutes of airtime = 2.9', result.ad_exposure.ad_seconds_per_minute === 2.9);
  check('channel_ad_seconds_per_minute: 180s (all 3 breaks) over 80 real minutes (52+28) = 2.3', result.ad_exposure.channel_ad_seconds_per_minute === 2.3);
  check('this content genuinely shows heavier ad density than the channel baseline (2.9 > 2.3)', result.ad_exposure.ad_seconds_per_minute > result.ad_exposure.channel_ad_seconds_per_minute);
}

{
  // A break landing EXACTLY at a program's end boundary belongs to the NEXT program, not this one (half-open interval [start, end)) — same convention as every other range check in this app.
  const programs = [
    prog('First Show', '2026-08-12T10:00:00.000Z', 30), // 10:00-10:30
    prog('Second Show', '2026-08-12T10:30:00.000Z', 30), // 10:30-11:00
  ];
  const breaks = [{ break_start: '2026-08-12T10:30:00.000Z', break_duration_s: 45, avails_number: 3 }]; // exactly at the boundary
  const resultFirst = buildContentIntelligence(programs, 'First Show', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, breaks);
  check('a break exactly at the end boundary does NOT belong to the program that just ended (real 0, not fabricated by miscounting — the channel DOES have break data, this title just had none of its own)', resultFirst.ad_exposure !== null && resultFirst.ad_exposure.breaks_count === 0);

  const resultSecond = buildContentIntelligence(programs, 'Second Show', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, breaks);
  check('...it belongs to the program that starts exactly then instead', resultSecond.ad_exposure !== null && resultSecond.ad_exposure.breaks_count === 1);
}

{
  // Multiple airings of the same title, breaks scattered across them — must aggregate correctly across ALL of them, not just the first.
  const programs = [
    prog('Repeat Show', '2026-08-12T10:00:00.000Z', 30), // 10:00-10:30
    prog('Repeat Show', '2026-08-12T20:00:00.000Z', 30), // 20:00-20:30
  ];
  const breaks = [
    { break_start: '2026-08-12T10:10:00.000Z', break_duration_s: 30, avails_number: 2 },
    { break_start: '2026-08-12T20:10:00.000Z', break_duration_s: 50, avails_number: 3 },
  ];
  const result = buildContentIntelligence(programs, 'Repeat Show', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, breaks);
  check('breaks from BOTH airings are aggregated (2 total, not just the first airing\u2019s 1)', result.ad_exposure.breaks_count === 2);
  check('ad_seconds sums across both airings (30+50=80)', result.ad_exposure.ad_seconds === 80);
}

{
  // No break data at all -> null, not a fabricated comparison — the overwhelmingly common case until a real OKAST break-level export exists.
  const programs = [prog('No Break Data', '2026-08-12T10:00:00.000Z', 30)];
  const noRows = buildContentIntelligence(programs, 'No Break Data', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, []);
  check('empty break rows array -> ad_exposure is null', noRows.ad_exposure === null);
  const undefinedRows = buildContentIntelligence(programs, 'No Break Data', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z');
  check('adLoadBreaksRows omitted entirely (6th param not passed) -> ad_exposure is null, no throw', undefinedRows.ad_exposure === null);
}

{
  // Break data exists for the channel, but none of it falls within THIS title's own airing windows -> a REAL zero, not null: the channel genuinely has break data for the period, this title just happened to have none of its own — an informative "0 breaks vs the channel's own average" result, not an absence-of-data state.
  const programs = [
    prog('Airs At Noon', '2026-08-12T12:00:00.000Z', 30), // 12:00-12:30
    prog('Airs At Night', '2026-08-12T22:00:00.000Z', 30), // 22:00-22:30
  ];
  const breaks = [{ break_start: '2026-08-12T22:10:00.000Z', break_duration_s: 40, avails_number: 3 }]; // only overlaps the night program
  const result = buildContentIntelligence(programs, 'Airs At Noon', '2026-08-12T00:00:00.000Z', '2026-08-13T00:00:00.000Z', null, breaks);
  check('break data exists for the channel but never overlaps this title\u2019s own airings -> a real, informative zero (breaks_count: 0), not a null "no data" state', result.ad_exposure !== null && result.ad_exposure.breaks_count === 0 && result.ad_exposure.ad_seconds === 0);
  check('the channel baseline is still meaningfully non-zero, even though THIS title had no breaks of its own', result.ad_exposure.channel_ad_seconds_per_minute > 0);
}

// --- metadata_quality — how many of THIS title's own airings had
// each descriptive field actually filled, not just the "first
// non-empty found" value already shown by `details`. ---
{
  const programs = [
    { title: 'Jeanne Weber', start: '2026-08-20T22:37:00.000Z', end: '2026-08-20T22:56:00.000Z', category: ['Documentaire'], subtitle: null, description: 'Une histoire vraie.', image_url: 'https://x/jw.jpg', language: null },
    { title: 'Jeanne Weber', start: '2026-08-21T00:09:00.000Z', end: '2026-08-21T00:28:00.000Z', category: [], subtitle: null, description: null, image_url: 'https://x/jw.jpg', language: 'fr' },
    { title: 'Jeanne Weber', start: '2026-08-21T04:36:00.000Z', end: '2026-08-21T04:55:00.000Z', category: [], subtitle: null, description: null, image_url: null, language: null },
  ];
  const result = buildContentIntelligence(programs, 'Jeanne Weber', '2026-08-20T00:00:00.000Z', '2026-08-22T00:00:00.000Z');

  check('metadata_quality.sample_size matches the real airing count (3)', result.metadata_quality.sample_size === 3);
  check('exactly the 5 expected fields, in a stable order', result.metadata_quality.fields.map((f) => f.key).join(',') === 'image_url,description,subtitle,category,language');

  const image = result.metadata_quality.fields.find((f) => f.key === 'image_url');
  check('image_url: filled on 2 of 3 airings (66.7%) — correctly counts EVERY occurrence, not just the first', image.filled === 2 && image.pct === 66.7);

  const description = result.metadata_quality.fields.find((f) => f.key === 'description');
  check('description: filled on only 1 of 3 airings (33.3%) — the gap "D\u00e9tails" alone would hide since it shows the first non-empty value regardless', description.filled === 1 && description.pct === 33.3);

  const subtitle = result.metadata_quality.fields.find((f) => f.key === 'subtitle');
  check('subtitle: never filled at all -> explicit 0%, not omitted', subtitle.filled === 0 && subtitle.pct === 0);

  const category = result.metadata_quality.fields.find((f) => f.key === 'category');
  check('category: counts a NON-EMPTY array as filled, an empty array as not (1 of 3)', category.filled === 1 && category.pct === 33.3);
}

{
  // A title where every field is filled on every airing -> 100% across the board, not a fabricated gap.
  const programs = [
    { title: 'Bien D\u00e9crit', start: '2026-08-01T10:00:00.000Z', end: '2026-08-01T10:30:00.000Z', category: ['Sport'], subtitle: 'Ep 1', description: 'Un match.', image_url: 'https://x/a.jpg', language: 'fr' },
    { title: 'Bien D\u00e9crit', start: '2026-08-02T10:00:00.000Z', end: '2026-08-02T10:30:00.000Z', category: ['Sport'], subtitle: 'Ep 2', description: 'Un autre match.', image_url: 'https://x/b.jpg', language: 'fr' },
  ];
  const result = buildContentIntelligence(programs, 'Bien D\u00e9crit', '2026-08-01T00:00:00.000Z', '2026-08-03T00:00:00.000Z');
  check('every field filled on every airing -> 100% across all 5 fields', result.metadata_quality.fields.every((f) => f.pct === 100 && f.filled === 2));
}

{
  // A title where NOTHING is ever filled -> explicit 0% everywhere, no throw on the division.
  const programs = [
    { title: 'Sans Rien', start: '2026-08-01T10:00:00.000Z', end: '2026-08-01T10:30:00.000Z', category: [], subtitle: null, description: null, image_url: null, language: null },
  ];
  const result = buildContentIntelligence(programs, 'Sans Rien', '2026-08-01T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  check('nothing ever filled -> explicit 0% on every field, no throw', result.metadata_quality.fields.every((f) => f.pct === 0 && f.filled === 0) && result.metadata_quality.sample_size === 1);
}

// --- buildContentTrend — sparkline data across a series of periods
// (feature request: sparklines in the Exposure KPI cards). ---
{
  const programs = [
    { title: 'El ADN Perdido', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T10:30:00.000Z', category: [] },
    { title: 'El ADN Perdido', start: '2026-08-17T10:00:00.000Z', end: '2026-08-17T10:30:00.000Z', category: [] },
    { title: 'El ADN Perdido', start: '2026-08-17T20:00:00.000Z', end: '2026-08-17T20:30:00.000Z', category: [] },
    { title: 'Autre', start: '2026-08-16T05:00:00.000Z', end: '2026-08-16T05:30:00.000Z', category: [] },
  ];
  const periods = [
    { sinceIso: '2026-08-15T00:00:00.000Z', untilIso: '2026-08-16T00:00:00.000Z', label: '2026-08-15' },
    { sinceIso: '2026-08-16T00:00:00.000Z', untilIso: '2026-08-17T00:00:00.000Z', label: '2026-08-16' },
    { sinceIso: '2026-08-17T00:00:00.000Z', untilIso: '2026-08-18T00:00:00.000Z', label: '2026-08-17' },
  ];
  const trend = buildContentTrend(programs, 'El ADN Perdido', periods);
  check('trend: one entry per requested period, in the same order', trend.length === 3 && trend.map((t) => t.label).join(',') === '2026-08-15,2026-08-16,2026-08-17');
  check('trend: day 1 shows the 1 real airing', trend[0].airings === 1 && trend[0].total_minutes === 30);
  check('trend: day 2 (no airing of THIS title, even though the channel had other programming) -> explicit zero, not omitted', trend[1].airings === 0 && trend[1].total_minutes === 0);
  check('trend: day 3 correctly sums BOTH airings that day (2 airings, 60 min)', trend[2].airings === 2 && trend[2].total_minutes === 60);
  check('trend: channel_airtime_share_pct computed per-period, not from the whole span (day 1 is 100% since it was the only program that day)', trend[0].channel_airtime_share_pct === 100);
}

{
  // Title never airs at all in ANY of the periods -> a full series of real zeros, not an empty array or null.
  const programs = [{ title: 'Autre', start: '2026-08-15T10:00:00.000Z', end: '2026-08-15T10:30:00.000Z', category: [] }];
  const periods = [
    { sinceIso: '2026-08-15T00:00:00.000Z', untilIso: '2026-08-16T00:00:00.000Z', label: '2026-08-15' },
    { sinceIso: '2026-08-16T00:00:00.000Z', untilIso: '2026-08-17T00:00:00.000Z', label: '2026-08-16' },
  ];
  const trend = buildContentTrend(programs, 'Titre Absent', periods);
  check('title never airs in any period: still a full 2-entry series of real zeros, not empty/null', trend.length === 2 && trend.every((t) => t.airings === 0));
}

{
  check('empty title -> empty array, no throw', buildContentTrend([], '', [{ sinceIso: '2026-08-15T00:00:00.000Z', untilIso: '2026-08-16T00:00:00.000Z', label: 'x' }]).length === 0);
  check('empty periods array -> empty array, no throw', buildContentTrend([{ title: 'X', start: '2026-08-15T10:00:00.000Z' }], 'X', []).length === 0);
  check('null periods -> empty array, no throw', buildContentTrend([], 'X', null).length === 0);
  check('null programs -> a real zeroed series still returned (periods alone are enough to build the shape)', buildContentTrend(null, 'X', [{ sinceIso: '2026-08-15T00:00:00.000Z', untilIso: '2026-08-16T00:00:00.000Z', label: 'x' }]).length === 1);
}

// --- Zero-duration gap (two airings at the exact same timestamp) is dropped from gap stats, not counted as a real re-air or crashing ---
{
  const programs = [
    prog('Duplicate', '2026-08-01T10:00:00.000Z', 30),
    prog('Duplicate', '2026-08-01T10:00:00.000Z', 30),
    prog('Duplicate', '2026-08-02T10:00:00.000Z', 30),
  ];
  const result = buildContentIntelligence(programs, 'Duplicate', '2026-08-01T00:00:00.000Z', '2026-08-08T00:00:00.000Z');
  check('3 airings but only 1 REAL gap (the zero-ms duplicate is excluded)', result.rotation.gap_count === 1);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
