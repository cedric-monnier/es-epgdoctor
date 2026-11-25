// Real response shapes, taken directly from the real backend source
// (es-epgdoctor) rather than guessed:
//   - Source: models/sources.js
//   - Program: models/programs.js's queryProgramsInRange SELECT
//   - Dna: lib/dna.js's buildDna() own return statement
//   - Heatmap: lib/heatmap.js's buildHeatmap() own return statement
// Kept in sync with the backend by hand for now — there's no shared
// package between the two repos yet.

export interface Source {
  id: string;
  url: string;
  name: string;
  provider: string | null;
  format: string | null;
  channelId: string | null;
  logoUrl: string | null;
  playerUrl: string | null;
  createdAt: string;
  lastCheckedAt: string | null;
  hasErrors?: boolean;
}

// Cédric, 2026-08-29, real device screenshot: "NaN:NaN" times and
// "INVALID DATE" day headers across the Frise view — root cause was
// this interface using `start_at`/`end_at`, matching the raw SQL
// column names in models/programs.js's queryProgramsInRange (its own
// SELECT literally names them that). But that same function's final
// return statement explicitly RENAMES them before the JSON response
// ever reaches a client: `start: row.start_at, end: row.end_at`. The
// real wire shape is `start`/`end` — confirmed independently by
// lib/dna.js's own buildDna(), which reads `p.start`/`p.end` from
// programs objects with this same real shape. Looking only at the
// raw SQL column names (not the final transformed return) was the
// actual mistake here.
export interface Program {
  title: string;
  subtitle: string | null;
  description: string | null;
  category: string[] | null;
  start: string; // ISO 8601, UTC — the feed's own time, never adjusted to a viewer's timezone
  end: string;
  duration_seconds: number | null;
  image_url: string | null;
  language: string | null;
  has_error: boolean | null; // null = never evaluated by a Doctor check, not "no error"
}

export interface ChannelHistoryResponse {
  programs: Program[];
  truncated: boolean;
}

// --- DNA (buildDna's own top-level return keys, lib/dna.js) ---
// Sub-shapes confirmed directly against dna-view.js's own real usage
// (renderDnaBody) rather than guessed — daypart_dna, franchise_groups,
// schedule_architecture, and rating_mix are now genuinely rendered by
// the mobile app (2026-08-29 Analyse-tab port), not just carried
// through unused.
export interface DnaDaypartEntry {
  label: string;
  program_count: number;
  pct_of_total: number;
  median_duration_minutes: number | null;
  unique_title_count: number | null;
  top5_airtime_pct: number | null;
  top_category: { name: string; pct: number } | null;
}

export interface DnaScheduleArchitecture {
  block_count: number;
  avg_block_length_programs: number;
  longest_block: { category: string | null; program_count: number };
  alternation_pct: number | null;
}

export interface Dna {
  program_count: number;
  timed_program_count: number;
  total_minutes: number;
  unique_title_count: number;
  repetition_rate_pct: number;
  top_categories: Array<{ name: string; pct: number }>;
  daypart_profile: Record<string, unknown>;
  daypart_dna: DnaDaypartEntry[];
  duration_profile: Array<{ label: string; pct: number; count: number }>;
  duration_histogram: Array<{ label: string; pct: number; count: number }>;
  most_repeated: Array<{
    title: string;
    count: number;
    minutes?: number;
    subtitle?: string | null;
    category?: string[] | null;
    language?: string | null;
    image_url?: string | null;
    description?: string | null;
  }>;
  top_keywords: Array<{ word: string; count: number }>;
  languages: Array<{ name: string; pct: number }>;
  median_duration_minutes: number | null;
  mean_duration_minutes: number | null;
  top5_airtime_pct: number;
  top10_airtime_pct: number;
  top20_airtime_pct: number;
  repeat_airtime_pct: number;
  airings_per_asset: number | null;
  median_reair_interval_hours: number | null;
  reairs_within_24h_pct: number | null;
  rating_mix: Array<{ value: string; pct: number }>;
  rating_system: string | null;
  sample_span_hours: number | null;
  is_short_sample: boolean;
  coverage: Record<string, unknown>;
  franchise_groups: Array<{ name: string; pct: number; distinct_episode_count: number }>;
  schedule_architecture: DnaScheduleArchitecture | null;
}

export interface ChannelDnaResponse {
  dna: Dna | null; // null when the real programs array was empty (buildDna's own early return)
  range: { since: string; until: string };
  truncated: boolean;
}

// --- Heatmap (buildHeatmap's own return, lib/heatmap.js) ---
// days: 7 already-formatted day labels (e.g. "Lun 24 août" — NOT ISO
// dates, lib/heatmap.js's own fmtDayLabel already renders them).
// density/freshness/quality: each a 7x24 grid (day-major, 24 hourly
// columns), 0-100 (higher = more of the thing), null where no real
// data touches that cell (freshness/quality only — density is always
// a real number, defaulting to 0). Confirmed directly against
// lib/heatmap.js's own real implementation, not guessed:
//   - density: % of that hour actually covered by a program's real
//     airtime.
//   - freshness: % of that cell's covered airtime that belongs to a
//     title airing only ONCE in the queried week (not a rerun); null
//     when nothing with a real duration touches the cell.
//   - quality: % of programs touching that cell with has_error:false,
//     among those Doctor has actually evaluated (has_error != null);
//     null when nothing evaluated touches the cell.
export interface Heatmap {
  days: string[];
  density: number[][];
  freshness: Array<Array<number | null>>;
  quality: Array<Array<number | null>>;
}

export interface ChannelHeatmapResponse {
  heatmap: Heatmap;
  range: { since: string; until: string };
  truncated: boolean;
}

export interface ListSourcesResponse {
  sources: Source[];
}

export interface AdLoadBreak {
  date: string;
  break_start: string; // ISO 8601, UTC
  break_duration_s: number | null;
  avails_number: number | null;
  break_name: string | null;
  stable_id: string | null;
  okast_break_id: string | null;
}

export interface ChannelAdLoadBreaksResponse {
  breaks: AdLoadBreak[];
  range: { since: string; until: string };
}

export interface ChannelLatestEpgDateResponse {
  latest_epg_date: string | null;
}

// --- Content Intelligence (per-title, buildContentIntelligence's own
// return shape, lib/content-intelligence.js) — confirmed directly
// against the real render functions that consume each sub-shape
// (client/content-view.js), not guessed.
export interface ContentExposure {
  airings: number;
  total_minutes: number;
  channel_airtime_share_pct: number | null;
  active_days: number;
  total_days: number;
  first_aired: string;
  last_aired: string;
}

export interface ContentRotation {
  median_reair_hours: number;
  shortest_reair_hours: number;
  longest_reair_hours: number;
  reair_under_24h_pct: number;
  reair_under_6h_pct: number;
}

export interface ContentCalendarDay {
  date: string; // YYYY-MM-DD
  count: number;
}

export interface ContentTimelineDay {
  date: string;
  starts: string[]; // ISO timestamps, this day's own airing start times
}

export interface ContentDaypart {
  label: string;
  pct: number;
  channel_pct: number | null;
}

export interface ContentScheduling {
  standalone_pct: number;
  back_to_back_pct: number;
  duration: { avg_minutes: number; stdev_minutes: number; min_minutes: number; max_minutes: number } | null;
}

export interface ContentContext {
  top_lead_in: Array<{ name: string; pct: number }>;
  top_lead_out: Array<{ name: string; pct: number }>;
  lead_in_categories: Array<{ name: string; pct: number }>;
  lead_out_categories: Array<{ name: string; pct: number }>;
}

export interface ContentAdEnvironment {
  avg_avails: number;
  channel_avg_avails: number;
  avg_avails_duration_s: number;
  channel_avg_avails_duration_s: number;
  matched_hours: number;
}

export interface ContentAdExposure {
  breaks_count: number;
  avails_count: number | null;
  ad_seconds_per_minute: number;
  channel_ad_seconds_per_minute: number;
}

export interface ContentMetadataQuality {
  sample_size: number;
  fields: Array<{ key: string; label: string; filled: number; pct: number }>;
}

export interface ContentDetails {
  image_url: string | null;
  subtitle: string | null;
  description: string | null;
  category: string[] | null;
  language: string | null;
  duration_minutes: number | null;
  airings: Array<{ start: string; end: string }>;
}

export interface ContentIntelligence {
  title: string;
  exposure: ContentExposure;
  rotation: ContentRotation | null; // null when only one airing — no rotation to measure
  timeline: ContentTimelineDay[];
  calendar: ContentCalendarDay[];
  dayparts: ContentDaypart[];
  scheduling: ContentScheduling | null;
  context: ContentContext | null;
  ad_environment: ContentAdEnvironment | null;
  ad_exposure: ContentAdExposure | null;
  metadata_quality: ContentMetadataQuality;
  details: ContentDetails;
  channel_baseline: { median_reair_interval_hours: number | null };
}

export interface ContentTitleEntry {
  title: string;
  count: number;
}

export interface ChannelContentTitlesResponse {
  titles: ContentTitleEntry[];
  range: { since: string; until: string };
  truncated: boolean;
}

export interface ChannelContentResponse {
  content: ContentIntelligence | null; // null when the title had no real airings in this range
  range: { since: string; until: string };
  truncated: boolean;
}

export interface ApiErrorResponse {
  error: string;
}
