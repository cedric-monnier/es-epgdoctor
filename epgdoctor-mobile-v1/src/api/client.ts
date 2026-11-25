import * as SecureStore from 'expo-secure-store';
import type {
  ApiErrorResponse,
  ChannelAdLoadBreaksResponse,
  ChannelContentResponse,
  ChannelContentTitlesResponse,
  ChannelDnaResponse,
  ChannelHeatmapResponse,
  ChannelHistoryResponse,
  ChannelLatestEpgDateResponse,
  ListSourcesResponse,
  Program,
} from './types';

// --- Base URL + token storage ---
// Same Bearer <token> scheme as the web app itself (models/users.js's
// resolveAuth: DOCTOR_KEY master key, or a per-user token created from
// the Users tab) — this app is another real client of the SAME
// internal API the web app uses, not the separate partner-API-key
// system (/v1/api/*, epgd_api_... keys). That system only exposes
// channels/programs/quality/heatmap/ad-load — no DNA, no arbitrary
// history range — so it can't cover this v1 scope (Frise/Semaine/
// Heatmap/DNA) on its own.
const BASE_URL_KEY = 'epgdoctor_base_url';
const TOKEN_KEY = 'epgdoctor_token';

export async function getBaseUrl(): Promise<string | null> {
  return SecureStore.getItemAsync(BASE_URL_KEY);
}

export async function setBaseUrl(url: string): Promise<void> {
  // Strip a trailing slash so callers can join paths with a plain
  // template string without ever producing a real double slash.
  const trimmed = url.trim().replace(/\/+$/, '');
  await SecureStore.setItemAsync(BASE_URL_KEY, trimmed);
}

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token.trim());
}

export async function clearCredentials(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = await getBaseUrl();
  const token = await getToken();
  if (!baseUrl) throw new ApiError(0, 'Adresse du serveur non configurée.');
  if (!token) throw new ApiError(0, 'Non authentifié.');

  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    try {
      const body = (await res.json()) as ApiErrorResponse;
      if (body?.error) message = body.error;
    } catch {
      // Cloudflare-level failure (raw HTML/empty body, no real JSON) —
      // same real distinction the web app's own fetch wrapper makes
      // (client/utils.js) between an app-level error and a platform
      // one. Falls back to the plain status-based message above.
    }
    throw new ApiError(res.status, message);
  }

  return res.json() as Promise<T>;
}

/** A lightweight reachability + credential check — hits the same
 * /sources route the channel list screen needs anyway, so a
 * successful login already warms that data rather than wasting a
 * separate round trip on a route built only to say "yes, this works". */
export async function verifyCredentials(): Promise<ListSourcesResponse> {
  return request<ListSourcesResponse>('/sources');
}

export async function listSources(): Promise<ListSourcesResponse> {
  return request<ListSourcesResponse>('/sources');
}

export interface GetChannelHistoryParams {
  channelId: string;
  since: string; // ISO 8601
  until: string; // ISO 8601
  limit?: number;
}

/** Backs both the Frise (a narrow window, e.g. a few hours) and the
 * Semaine view (a full 7-day window, limit raised to match the
 * backend's own week-view cap) — same single real endpoint the web
 * app itself reuses for both (routes/programs.js's own comment on
 * handleChannelHistory explains why: not worth a near-duplicate
 * route). */
export async function getChannelHistory({ channelId, since, until, limit }: GetChannelHistoryParams): Promise<ChannelHistoryResponse> {
  const params = new URLSearchParams({ channel_id: channelId, since, until });
  if (limit) params.set('limit', String(limit));
  const result = await request<ChannelHistoryResponse>(`/channel-history?${params.toString()}`);
  return { ...result, programs: dedupeExactPrograms(result.programs) };
}

// Cédric, 2026-08-29, real device screenshot: every real program
// appeared exactly twice in the Frise. The backend's own
// queryProgramsInRange (models/programs.js) JOINs each program_id to
// its own MAX(checked_at) row — if two real rows genuinely share the
// same program_id AND the same checked_at (a real backend/data
// concern, not something this app can fix), that JOIN fans out to
// multiple rows for the one logical program. A defensive, purely
// client-side dedup by (title, start, end) — never touches anything
// that's genuinely different, only exact repeats — so a real
// duplicate at the source doesn't repeat itself all the way to the
// screen, while the actual root cause still gets investigated
// separately server-side.
function dedupeExactPrograms(programs: Program[]): Program[] {
  const seen = new Set<string>();
  return programs.filter((p) => {
    const key = `${p.title}|${p.start}|${p.end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface GetChannelDnaParams {
  channelId: string;
  range: 'week' | '90d';
  weekStart?: string; // ISO date, required when range === 'week'
}

export async function getChannelDna({ channelId, range, weekStart }: GetChannelDnaParams): Promise<ChannelDnaResponse> {
  const params = new URLSearchParams({ channel_id: channelId, range });
  if (range === 'week') {
    if (!weekStart) throw new Error('weekStart is required when range is "week".');
    params.set('week_start', weekStart);
  }
  return request<ChannelDnaResponse>(`/channel-dna?${params.toString()}`);
}

export interface GetChannelHeatmapParams {
  channelId: string;
  weekStart: string; // ISO date — any day in the target week, the backend snaps it to that week's Monday
}

export async function getChannelHeatmap({ channelId, weekStart }: GetChannelHeatmapParams): Promise<ChannelHeatmapResponse> {
  const params = new URLSearchParams({ channel_id: channelId, week_start: weekStart });
  return request<ChannelHeatmapResponse>(`/channel-heatmap?${params.toString()}`);
}

export interface GetChannelAdLoadBreaksParams {
  channelId: string;
  since: string; // ISO 8601
  until: string; // ISO 8601
}

/** Backs the ad-break badges on the Frise — same real endpoint the
 * web app's own timeline ruler uses (client/timeline.js's
 * tlFetchAndRenderAdBreaks). Real column names on the wire (unlike
 * getChannelHistory's programs, models/adload.js's own
 * getAdLoadBreaksRange never renames break_start/break_duration_s). */
export async function getChannelAdLoadBreaks({ channelId, since, until }: GetChannelAdLoadBreaksParams): Promise<ChannelAdLoadBreaksResponse> {
  const params = new URLSearchParams({ channel_id: channelId, since, until });
  return request<ChannelAdLoadBreaksResponse>(`/channel-ad-load-breaks?${params.toString()}`);
}

/** Backs the cartouche's "EPG disponible jusqu'au" line — a
 * deliberately tiny, standalone route (a single MAX(end_at) query for
 * ONE channel, routes/programs.js's own comment on
 * handleGetLatestEpgDate) rather than enriching every channel
 * returned by listSources, which would multiply this query across
 * however many channels are memorized on every single list load. */
export async function getLatestEpgDate(channelId: string): Promise<ChannelLatestEpgDateResponse> {
  const params = new URLSearchParams({ channel_id: channelId });
  return request<ChannelLatestEpgDateResponse>(`/channel-latest-epg-date?${params.toString()}`);
}

export interface ContentPeriodParams {
  channelId: string;
  range: 'day' | 'week' | '90d';
  date?: string; // required when range === 'day' — YYYY-MM-DD
  weekStart?: string; // required when range === 'week' — YYYY-MM-DD, any day snaps to that week's Monday server-side
}

function contentPeriodQuery({ channelId, range, date, weekStart }: ContentPeriodParams): URLSearchParams {
  const params = new URLSearchParams({ channel_id: channelId, range });
  if (range === 'day') {
    if (!date) throw new Error('date is required when range is "day".');
    params.set('date', date);
  } else if (range === 'week') {
    if (!weekStart) throw new Error('weekStart is required when range is "week".');
    params.set('week_start', weekStart);
  }
  return params;
}

/** The title picker's own data source — same real endpoint the web's
 * own #contentTitleSelect dropdown populates from (buildContentTitlesUrl,
 * client/content-view.js). Which titles even show up depends on the
 * real period — same reason the web puts period before title in its
 * own form (Cédric's explicit request there). */
export async function getChannelContentTitles(params: ContentPeriodParams): Promise<ChannelContentTitlesResponse> {
  const qs = contentPeriodQuery(params);
  return request<ChannelContentTitlesResponse>(`/channel-content-titles?${qs.toString()}`);
}

/** Full per-title Content Intelligence — same real endpoint the web's
 * own Programmes tab uses (buildContentUrl, client/content-view.js). */
export async function getChannelContent(params: ContentPeriodParams & { title: string }): Promise<ChannelContentResponse> {
  const qs = contentPeriodQuery(params);
  qs.set('title', params.title);
  return request<ChannelContentResponse>(`/channel-content?${qs.toString()}`);
}
