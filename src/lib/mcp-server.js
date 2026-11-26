// lib/mcp-server.js — the real MCP server for es-epgdoctor. Built on
// the SAME partner API key system as /v1/api/* (models/api-keys.js),
// dissociated by access mode ('mcp' here, 'api' for REST) rather than
// a separate credential system — the actual meaning of "dissociated"
// Cédric asked for from the start: a key without the mcp mode can
// never authenticate here, regardless of its scopes, and a key
// without the api mode can never authenticate against /v1/api/*,
// regardless of ITS scopes. Same shared infrastructure, independently
// gated channels — exactly mirroring es-adserving's own reference
// mechanism ("REST rejects MCP-only keys, MCP rejects API-only keys").
//
// Lives in the SAME Worker as the rest of es-epgdoctor (not a
// separate Worker the way es-shoppable-mcp is separate from
// es-shoppable-widget) — every tool below calls the exact same
// underlying lib/model functions routes/v1-api.js already calls,
// directly, in-process. No service binding needed, no cross-Worker
// fetch, so no risk of Cloudflare error 1042 at all — that error is
// specifically about a Worker fetching ANOTHER Worker's public URL,
// which nothing here ever does.
//
// Implements the core JSON-RPC 2.0 methods a Streamable HTTP MCP
// client needs: initialize, notifications/initialized, tools/list,
// tools/call. Deliberately non-streaming — always a single JSON
// response, never SSE — the simplest transport that's still
// spec-compliant for a client that POSTs and reads a JSON response
// (covers Claude Desktop and most MCP CLI clients via mcp-remote).
// No unauthenticated surface here (unlike /v1/api/docs, deliberately
// public) — every method, including tools/list, requires a real
// mcp-mode key; tools/list itself IS this server's documentation for
// a connected client, there's no separate public doc page for MCP.

import { listSources, resolveChannelId, getSourceDistributionPlatforms } from '../models/sources.js';
import { queryProgramsInRange } from '../models/programs.js';
import { runCheckAndPersist } from '../routes/doctor.js';
import { buildAdLoadResponsePayload, snapToMondayMs } from '../routes/adload.js';
import { getAdLoadBreaksRange, getAdLoadBreaksForContext } from '../models/adload.js';
import { fetchAdServingDecisions } from './adserving-api.js';
import { buildAdFillRateHeatmap } from './adload.js';
import { buildDna } from './dna.js';
import { buildHeatmap } from './heatmap.js';
import { hasScope } from '../models/api-keys.js';
import { channelForbidden } from './http.js';
import { getContentIabTagsForTitles } from '../models/content-iab-tags.js';
import { getMonetizationDaily, getMonetizationPlatforms } from '../models/monetization.js';
import { computeMonetizationStats, PLATFORM_LABELS as MONETIZATION_PLATFORM_LABELS } from './monetization.js';
import { fetchSsaiCrossReference, fetchSsaiHeatmap } from './broadpeak.js';
import { buildAdBreaksResult, AD_BREAKS_MAX_WINDOW_MS, AD_BREAKS_DEFAULT_WINDOW_MS } from './mcp-ad-breaks.js';
import { proxifyCardImages } from './image-proxy.js';
import { PROGRAM_CARDS_URI, PROGRAM_CARDS_HTML, PROGRAM_CARDS_CSP, MCP_APP_MIME, buildProgramCardsResult, buildProgramTimelineResult, buildChannelRotationResult, buildChannelFormatResult, buildChannelDaypartResult, DEFAULT_TZ } from './mcp-program-cards.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DNA_QUERY_LIMIT = 10000; // 180 jours de rétention (était 5000 pour 90)
const HEATMAP_QUERY_LIMIT = 5000;
const RETENTION_DAYS = 180; // 6 mois — aligné sur models/programs.js
const MAX_PROGRAMS_RANGE_DAYS = 31;

/** A tool-level error — surfaced in the JSON-RPC result as isError:true, never as a protocol-level JSON-RPC error (reserved for malformed requests, unknown methods/tools). */
export class McpToolError extends Error {}

// channel_uuid as an alternative to channel_id — Cédric's explicit
// direction (2026-08-25, routes/v1-api.js's own toPublicChannel/
// resolveChannelIdOrError): "je veux modifier l'api pour que cela soit
// basé sur l'uuid, sa persistance est garantie." That support shipped
// on the REST surface (routes/v1-api.js) but was never carried over
// here — every MCP tool below took channel_id only, a real drift
// between the two surfaces this file's own header claims don't exist
// ("mirrors lib/api-docs.js's own API_ENDPOINTS... both surfaces
// describe the SAME operations"). Same resolveChannelId
// (models/sources.js) as the REST route, just throwing McpToolError
// instead of building a Response — the shape every tool handler below
// already expects to catch.
async function resolveChannelIdOrThrow(env, { channelId, channelUuid }, auth) {
  const { channelId: resolved, error } = await resolveChannelId(env.EPGDOCTOR_USERS, { channelId, channelUuid });
  if (error) throw new McpToolError(error);
  // 1.10.57 : périmètre de chaînes de la clé / du jeton OAuth (null = toutes) — même contrôle que REST et routes web.
  if (channelForbidden(auth, resolved)) throw new McpToolError('Cette clé n\u2019a pas accès à cette chaîne.');
  return resolved;
}

function toPublicChannel(source) {
  return {
    channel_id: source.channelId,
    // Same real drift as channel_uuid support itself (see
    // resolveChannelIdOrThrow above) — routes/v1-api.js's own
    // toPublicChannel has exposed this since 2026-08-25, this MCP
    // surface's own separate duplicate never picked it up.
    channel_uuid: source.id || null,
    name: source.name,
    provider: source.provider,
    logo_url: source.logoUrl || null,
    distribution_platforms: getSourceDistributionPlatforms(source),
    format: source.format || null,
    last_checked_at: source.lastCheckedAt || null,
    has_errors: !!source.hasErrors,
    // 1.10.88 : cause de l'erreur (nombre + 3 premiers messages) quand la chaîne est en erreur, null sinon.
    error_summary: source.errorSummary || null,
  };
}

function toPublicProgram(p) {
  return {
    title: p.title,
    subtitle: p.subtitle ?? null,
    description: p.description ?? null,
    start: p.start,
    end: p.end,
    category: p.category ?? [],
    // Cédric, 2026-09-07: "notre API n'exporte pas les images des
    // programmes" — the same real fix already shipped in
    // routes/v1-api.js's own toPublicProgram (1.9.31), missed here
    // the first time because this MCP surface has its own separate
    // duplicate of that function rather than importing it. Same real
    // source column, already selected by queryProgramsInRange below.
    image_url: p.image_url ?? null,
  };
}

// The tool catalogue — mirrors lib/api-docs.js's own API_ENDPOINTS
// (the REST equivalent) so both surfaces describe the SAME 8
// operations via different protocols, sharing the same underlying
// handlers rather than two independent implementations that could
// drift apart. Each handler receives (env, args) and returns a plain
// JS value — the JSON-RPC/MCP content wrapping happens once in
// handleMcpMessage() below, not duplicated per tool.
//
// Every channel-scoped tool below accepts channel_id OR channel_uuid
// (never both required in the schema — resolveChannelIdOrThrow is the
// real validation, same "channel_id ou channel_uuid requis" error as
// the REST route gives when neither is present), mirroring
// routes/v1-api.js's own resolveChannelIdOrError exactly.
export const MCP_TOOLS = [
  {
    name: 'list_channels',
    description: 'Liste des chaînes mémorisées disposant d\u2019un channel_id réel.',
    scope: 'channels:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async (env, _args, auth) => {
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const channels = sources.filter((s) => s.channelId && !channelForbidden(auth, s.channelId)).map(toPublicChannel);
      return { channels, count: channels.length };
    },
  },
  {
    name: 'get_channel_programs',
    description: 'Grille EPG d\u2019une chaîne entre deux dates ISO 8601 (plage maximale : 31 jours). channel_id ou channel_uuid requis (l\u2019un des deux).',
    scope: 'channels:read',
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        since: { type: 'string', format: 'date-time' },
        until: { type: 'string', format: 'date-time' },
      },
      required: ['since', 'until'],
      additionalProperties: false,
    },
    handler: async (env, args, apiKeyAuth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, apiKeyAuth);
      const since = args.since;
      const until = args.until;
      const sinceMs = Date.parse(since);
      const untilMs = Date.parse(until);
      if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) throw new McpToolError('since/until doivent être des dates ISO 8601 valides.');
      if (untilMs <= sinceMs) throw new McpToolError('until doit être postérieur à since.');
      if ((untilMs - sinceMs) / (24 * 60 * 60 * 1000) > MAX_PROGRAMS_RANGE_DAYS) throw new McpToolError(`Plage maximale : ${MAX_PROGRAMS_RANGE_DAYS} jours.`);
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso: since, untilIso: until });
      const publicPrograms = programs.map(toPublicProgram);

      // IAB Content Taxonomy tags — same content:read-gated
      // enrichment as GET /v1/api/channels/programs
      // (routes/v1-api.js), so an Ad Server MCP client asking for
      // programs gets its enriched decision-context in the same
      // call, without a separate tool round trip. A key without
      // content:read still gets every program normally, just without
      // this field — channels:read alone remains the real gate on
      // program access.
      if (hasScope(apiKeyAuth, 'content:read', 'mcp')) {
        const titles = publicPrograms.map((p) => p.title).filter(Boolean);
        const tagsByTitle = await getContentIabTagsForTitles(env.DB, channelId, titles);
        for (const p of publicPrograms) {
          p.iab_tags = tagsByTitle.get(p.title) || [];
        }
      }

      return { channel_id: channelId, programs: publicPrograms, count: publicPrograms.length };
    },
  },
  {
    // 1.10.52 — MCP Apps : les programmes s'affichent comme des cartes dans la conversation (même mécanique que
    // show_product_cards d'es-shoppable). Le texte renvoyé au modèle reste court ; la page ui:// dessine les cartes.
    name: 'show_program_cards',
    description: 'Affiche à l\u2019utilisateur des programmes dans la conversation, en deux présentations (paramètre layout) : « cards » (défaut) = des cartes (image, titre, sous-titre, heures, durée, genre, description) pour le programme à l\u2019antenne à un instant donné sur une chaîne (maintenant par défaut) puis les suivants (1 à 6 cartes) ; « timeline » = une mini-frise de 4 h comme celle de l\u2019application, qui démarre au début du programme en cours (au plus 4 h de programmes), un clic sur un programme ouvre sa carte. Dans les clients compatibles MCP Apps (Claude, ChatGPT, VS Code\u2026) les cartes apparaissent automatiquement : ne pas les redessiner en tableau ou en liste, ajouter au plus une ou deux phrases. Pour lire la grille brute (analyse, calculs), utiliser get_channel_programs. channel_id ou channel_uuid requis.',
    scope: 'channels:read',
    meta: { ui: { resourceUri: PROGRAM_CARDS_URI, visibility: ['model', 'app'] }, 'ui/resourceUri': PROGRAM_CARDS_URI },
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        at: { type: 'string', format: 'date-time', description: 'Instant ISO 8601 (défaut : maintenant). Le programme à l\u2019antenne à cet instant ouvre la liste.' },
        count: { type: 'integer', minimum: 1, maximum: 6, description: 'Nombre de cartes (1-6, défaut 3) : le programme à l\u2019antenne puis les suivants.' },
        timezone: { type: 'string', description: 'Fuseau IANA imposé pour les heures affichées. Sans ce paramètre, les cartes et la frise s\u2019affichent à l\u2019heure locale de l\u2019utilisateur (son ordinateur) ; le texte renvoyé au modèle est en Europe/Paris.' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Langue des libellés (défaut fr).' },
        layout: { type: 'string', enum: ['cards', 'timeline'], description: 'cards (défaut) : cartes du programme à l\u2019antenne et des suivants ; timeline : mini-frise de 4 h avec carte de détail au clic (count est ignoré).' },
      },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      let atMs = Date.now();
      if (args.at !== undefined && args.at !== null && args.at !== '') {
        atMs = Date.parse(args.at);
        if (Number.isNaN(atMs)) throw new McpToolError('at doit être une date ISO 8601 valide.');
      }
      const layout = args.layout === undefined || args.layout === null ? 'cards' : args.layout;
      if (layout !== 'cards' && layout !== 'timeline') throw new McpToolError('layout doit valoir "cards" ou "timeline".');
      const count = args.count === undefined || args.count === null ? 3 : Number(args.count);
      if (layout === 'cards' && (!Number.isFinite(count) || count < 1 || count > 6)) throw new McpToolError('count doit être un entier entre 1 et 6.');
      const HOUR = 3600 * 1000;
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const source = sources.find((x) => x.channelId === channelId) || null;
      if (layout === 'timeline') {
        // La fenêtre démarre au début du programme en cours : on lit large (12 h avant, 16 h après l'instant), la
        // fenêtre de 4 h est ensuite découpée dans lib/mcp-program-cards.js.
        const windowPrograms = await queryProgramsInRange(env.DB, { channelId, sinceIso: new Date(atMs - 12 * HOUR).toISOString(), untilIso: new Date(atMs + 16 * HOUR).toISOString(), limit: 1000 });
        // 1.10.56 : coupures pub en repères sous la frise ; best-effort (table absente / vide -> pas de repères, jamais une erreur).
        let windowBreaks = [];
        try { windowBreaks = await getAdLoadBreaksForContext(env.DB, channelId, new Date(atMs - 12 * HOUR).toISOString(), new Date(atMs + 16 * HOUR).toISOString()); } catch { windowBreaks = []; }
        return { __mcpResult: buildProgramTimelineResult({ channelId, channelName: source && source.name, logoUrl: source && source.logoUrl, programs: windowPrograms, atMs, tz: args.timezone, lang: args.lang, breaks: windowBreaks }) };
      }
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso: new Date(atMs - 12 * HOUR).toISOString(), untilIso: new Date(atMs + 24 * HOUR).toISOString(), limit: 2000 });
      return {
        __mcpResult: buildProgramCardsResult({ channelId, channelName: source && source.name, logoUrl: source && source.logoUrl, programs, atMs, count, tz: args.timezone, lang: args.lang }),
      };
    },
  },
  {
    // 1.10.71 — carte « Rotation » (Cédric, 2026-11-23 : « montre moi la rotation de la chaîne » → « utilise la carte rotation »).
    name: 'show_channel_rotation',
    description: 'Affiche à l\u2019utilisateur la carte « Rotation » d\u2019une chaîne dans la conversation : taux de rediffusion (donut), nombre de programmes et de titres uniques, intervalle médian entre deux diffusions du même titre, part des titres qui reviennent en moins de 24 h, puis cartes avec visuel des titres qui reviennent le plus vite à l\u2019antenne et des titres les plus rediffusés. Période par défaut : 7 jours avant et 7 jours après maintenant (since/until pour en choisir une autre, 31 jours maximum). Dans les clients compatibles MCP Apps la carte apparaît automatiquement : ne pas la redessiner en tableau ou en liste, ajouter au plus une ou deux phrases. Pour les chiffres bruts, utiliser get_channel_quality. channel_id ou channel_uuid requis.',
    scope: 'channels:read',
    meta: { ui: { resourceUri: PROGRAM_CARDS_URI, visibility: ['model', 'app'] }, 'ui/resourceUri': PROGRAM_CARDS_URI },
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        since: { type: 'string', format: 'date-time', description: 'Début de période ISO 8601 (défaut : maintenant \u2212 7 jours).' },
        until: { type: 'string', format: 'date-time', description: 'Fin de période ISO 8601 (défaut : maintenant + 7 jours ; 31 jours maximum après since).' },
        timezone: { type: 'string', description: 'Fuseau IANA des dates affichées (défaut : celui de l\u2019utilisateur).' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Langue des libellés (défaut fr).' },
      },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const DAY = 24 * 3600 * 1000;
      let sinceMs = Date.now() - 7 * DAY;
      let untilMs = Date.now() + 7 * DAY;
      if (args.since) { sinceMs = Date.parse(args.since); if (Number.isNaN(sinceMs)) throw new McpToolError('since doit être une date ISO 8601 valide.'); if (!args.until) untilMs = sinceMs + 14 * DAY; }
      if (args.until) { untilMs = Date.parse(args.until); if (Number.isNaN(untilMs)) throw new McpToolError('until doit être une date ISO 8601 valide.'); if (!args.since) sinceMs = untilMs - 14 * DAY; }
      if (untilMs <= sinceMs) throw new McpToolError('until doit être postérieur à since.');
      if (untilMs - sinceMs > 31 * DAY) throw new McpToolError('La période est limitée à 31 jours.');
      const sinceIso = new Date(sinceMs).toISOString();
      const untilIso = new Date(untilMs).toISOString();
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const source = sources.find((x) => x.channelId === channelId) || null;
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
      const dna = buildDna({ programs });
      return { __mcpResult: buildChannelRotationResult({ channelId, channelName: source && source.name, logoUrl: source && source.logoUrl, dna, sinceIso, untilIso, tz: args.timezone, lang: args.lang }) };
    },
  },
  {
    // 1.10.72 — carte « Format & rythme » (Cédric, 2026-11-23 : « j'avais aussi demandé une carte dans le chat pour Format & rhythm »).
    name: 'show_channel_format',
    description: 'Affiche à l\u2019utilisateur la carte « Format & rythme » d\u2019une chaîne dans la conversation : durée médiane et moyenne des programmes, volume programmé, répartition des durées (histogramme), puis cartes avec visuel des formats les plus courts et les plus longs. Période par défaut : 7 jours avant et 7 jours après maintenant (since/until pour en choisir une autre, 31 jours maximum). Dans les clients compatibles MCP Apps la carte apparaît automatiquement : ne pas la redessiner en tableau ou en liste, ajouter au plus une ou deux phrases. Pour les chiffres bruts, utiliser get_channel_quality ; pour la rotation, show_channel_rotation. channel_id ou channel_uuid requis.',
    scope: 'channels:read',
    meta: { ui: { resourceUri: PROGRAM_CARDS_URI, visibility: ['model', 'app'] }, 'ui/resourceUri': PROGRAM_CARDS_URI },
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        since: { type: 'string', format: 'date-time', description: 'Début de période ISO 8601 (défaut : maintenant \u2212 7 jours).' },
        until: { type: 'string', format: 'date-time', description: 'Fin de période ISO 8601 (défaut : maintenant + 7 jours ; 31 jours maximum après since).' },
        timezone: { type: 'string', description: 'Fuseau IANA des dates affichées (défaut : celui de l\u2019utilisateur).' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Langue des libellés (défaut fr).' },
      },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const DAY = 24 * 3600 * 1000;
      let sinceMs = Date.now() - 7 * DAY;
      let untilMs = Date.now() + 7 * DAY;
      if (args.since) { sinceMs = Date.parse(args.since); if (Number.isNaN(sinceMs)) throw new McpToolError('since doit être une date ISO 8601 valide.'); if (!args.until) untilMs = sinceMs + 14 * DAY; }
      if (args.until) { untilMs = Date.parse(args.until); if (Number.isNaN(untilMs)) throw new McpToolError('until doit être une date ISO 8601 valide.'); if (!args.since) sinceMs = untilMs - 14 * DAY; }
      if (untilMs <= sinceMs) throw new McpToolError('until doit être postérieur à since.');
      if (untilMs - sinceMs > 31 * DAY) throw new McpToolError('La période est limitée à 31 jours.');
      const sinceIso = new Date(sinceMs).toISOString();
      const untilIso = new Date(untilMs).toISOString();
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const source = sources.find((x) => x.channelId === channelId) || null;
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
      const dna = buildDna({ programs });
      return { __mcpResult: buildChannelFormatResult({ channelId, channelName: source && source.name, logoUrl: source && source.logoUrl, dna, sinceIso, untilIso, tz: args.timezone, lang: args.lang }) };
    },
  },
  {
    // 1.10.73 — carte « Daypart DNA » (Cédric, 2026-11-23 : « daypart DNA »).
    name: 'show_channel_daypart',
    description: 'Affiche à l\u2019utilisateur la carte « Daypart DNA » d\u2019une chaîne dans la conversation : pour chaque tranche (nuit 0h\u20136h, matin 6h\u201312h, après-midi 12h\u201318h, soirée 18h\u201324h), la part d\u2019antenne, la durée typique des programmes, le nombre de titres uniques, la concentration (top 5) et le thème dominant, avec les cartes visuelles des titres qui occupent le plus d\u2019antenne. Période par défaut : 7 jours avant et 7 jours après maintenant (since/until pour en choisir une autre, 31 jours maximum). Dans les clients compatibles MCP Apps la carte apparaît automatiquement : ne pas la redessiner en tableau ou en liste, ajouter au plus une ou deux phrases. Pour les chiffres bruts, utiliser get_channel_quality. channel_id ou channel_uuid requis.',
    scope: 'channels:read',
    meta: { ui: { resourceUri: PROGRAM_CARDS_URI, visibility: ['model', 'app'] }, 'ui/resourceUri': PROGRAM_CARDS_URI },
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        since: { type: 'string', format: 'date-time', description: 'Début de période ISO 8601 (défaut : maintenant \u2212 7 jours).' },
        until: { type: 'string', format: 'date-time', description: 'Fin de période ISO 8601 (défaut : maintenant + 7 jours ; 31 jours maximum après since).' },
        timezone: { type: 'string', description: 'Fuseau IANA des dates affichées (défaut : celui de l\u2019utilisateur).' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Langue des libellés (défaut fr).' },
      },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const DAY = 24 * 3600 * 1000;
      let sinceMs = Date.now() - 7 * DAY;
      let untilMs = Date.now() + 7 * DAY;
      if (args.since) { sinceMs = Date.parse(args.since); if (Number.isNaN(sinceMs)) throw new McpToolError('since doit être une date ISO 8601 valide.'); if (!args.until) untilMs = sinceMs + 14 * DAY; }
      if (args.until) { untilMs = Date.parse(args.until); if (Number.isNaN(untilMs)) throw new McpToolError('until doit être une date ISO 8601 valide.'); if (!args.since) sinceMs = untilMs - 14 * DAY; }
      if (untilMs <= sinceMs) throw new McpToolError('until doit être postérieur à since.');
      if (untilMs - sinceMs > 31 * DAY) throw new McpToolError('La période est limitée à 31 jours.');
      const sinceIso = new Date(sinceMs).toISOString();
      const untilIso = new Date(untilMs).toISOString();
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const source = sources.find((x) => x.channelId === channelId) || null;
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
      const dna = buildDna({ programs });
      return { __mcpResult: buildChannelDaypartResult({ channelId, channelName: source && source.name, logoUrl: source && source.logoUrl, dna, sinceIso, untilIso, tz: args.timezone, lang: args.lang }) };
    },
  },
  {
    name: 'refresh_channel',
    description: 'Relance un contrôle réel sur une chaîne déjà mémorisée (fetch + parse de la source, persistance du résultat) — une vraie action, pas une lecture passive. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'channels:write',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' } },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: (args.channel_id || '').trim() || undefined, channelUuid: (args.channel_uuid || '').trim() || undefined }, auth);
      const sources = await listSources(env.EPGDOCTOR_USERS);
      const source = sources.find((s) => s.channelId === channelId && s.url);
      if (!source) throw new McpToolError('Aucune source mémorisée pour ce channel_id.');
      let result;
      try {
        result = await runCheckAndPersist(env, { url: source.url, lean: true });
      } catch (e) {
        throw new McpToolError(`Échec de récupération de la source : ${e.message}`);
      }
      return {
        channel_id: channelId,
        checked_at: new Date().toISOString(),
        program_count: result.report.summary?.program_count ?? null,
        issues_count: result.report.issues?.length ?? 0,
        valid: result.report.valid ?? null,
        latest_epg_date: result.report.latest_epg_date ?? null,
      };
    },
  },
  {
    name: 'get_channel_quality',
    description: 'Analyse ADN d\u2019une chaîne (structure de grille, diversité de titres, catégories). range="week" nécessite week_start ; range="90d" couvre toujours la fenêtre de rétention complète. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'quality:read',
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        range: { type: 'string', enum: ['week', '90d'] },
        week_start: { type: 'string', format: 'date' },
      },
      required: ['range'],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const range = args.range;
      if (range !== 'week' && range !== '90d') throw new McpToolError('range doit être "week" ou "90d".');
      let sinceIso, untilIso;
      if (range === 'week') {
        if (!args.week_start || Number.isNaN(Date.parse(args.week_start))) throw new McpToolError('week_start (ISO, date de début) requis pour range="week".');
        const startMs = snapToMondayMs(Date.parse(args.week_start));
        sinceIso = new Date(startMs).toISOString();
        untilIso = new Date(startMs + WEEK_MS).toISOString();
      } else {
        untilIso = new Date().toISOString();
        sinceIso = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
      }
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: DNA_QUERY_LIMIT });
      const dna = buildDna({ programs });
      return { channel_id: channelId, dna, range: { since: sinceIso, until: untilIso }, truncated: programs.length >= DNA_QUERY_LIMIT };
    },
  },
  {
    name: 'get_channel_heatmap',
    description: 'Grille hebdomadaire densité/fraîcheur/qualité, jour par jour et heure par heure. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'quality:read',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' }, week_start: { type: 'string', format: 'date' } },
      required: ['week_start'],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      if (!args.week_start || Number.isNaN(Date.parse(args.week_start))) throw new McpToolError('week_start (ISO, date de début) requis.');
      const weekStartMs = snapToMondayMs(Date.parse(args.week_start));
      const sinceIso = new Date(weekStartMs).toISOString();
      const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();
      const programs = await queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: HEATMAP_QUERY_LIMIT });
      const heatmap = buildHeatmap(programs, weekStartMs);
      return { channel_id: channelId, heatmap, range: { since: sinceIso, until: untilIso }, truncated: programs.length >= HEATMAP_QUERY_LIMIT };
    },
  },
  {
    name: 'get_channel_ad_load',
    description: 'Statistiques de charge publicitaire (quotidien/horaire) — historique complet mergé, pas une plage bornée. Pour une chaîne avec un accès Broadpeak SSAI configuré, ssai_totals ajoute les vraies insertions/impressions réelles sur la même période que stats.period (ssai_configured/ssai_warning disent si c’est disponible) — permet de comparer inventaire planifié et activité publicitaire réelle. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'ad-load:read',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' }, target_minutes: { type: 'number', description: 'Cible d’écart moyen entre coupures pub, en minutes (défaut 12, entre 1 et 60). Sert à calculer break_spacing.' } },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const payload = await buildAdLoadResponsePayload(env, channelId, { targetMinutes: args.target_minutes });
      const ssai = await fetchSsaiCrossReference(env, channelId, payload.stats ? payload.stats.period : null);
      return {
        channel_id: channelId,
        stats: payload.stats,
        hourly_trend: payload.hourly_trend,
        break_spacing: payload.break_spacing,
        ssai_totals: ssai.totals,
        ssai_by_platform: ssai.by_platform,
        ssai_configured: ssai.configured,
        ssai_warning: ssai.warning,
      };
    },
  },
  {
    name: 'get_channel_ad_breaks',
    description: 'Coupures publicitaires planifiées d\u2019une chaîne, une par une : heure locale de début, durée, programme à l\u2019antenne au début de la coupure, écart avec la précédente, plus un récapitulatif par programme. Fenêtre since/until ISO 8601 (défaut : maintenant + 4 h, maximum 48 h). Source : inventaire importé (ad_load_breaks) — des coupures prévues, pas des diffusions réelles (voir get_channel_ssai_heatmap). channel_id ou channel_uuid requis (l\u2019un des deux).',
    scope: 'ad-load:read',
    inputSchema: {
      type: 'object',
      properties: {
        channel_id: { type: 'string' },
        channel_uuid: { type: 'string' },
        since: { type: 'string', format: 'date-time', description: 'Début de fenêtre (défaut : maintenant).' },
        until: { type: 'string', format: 'date-time', description: 'Fin de fenêtre (défaut : since + 4 h ; maximum since + 48 h).' },
        timezone: { type: 'string', description: 'Fuseau IANA des heures renvoyées (défaut Europe/Paris).' },
      },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      let sinceMs = Date.now();
      if (args.since !== undefined && args.since !== null && args.since !== '') {
        sinceMs = Date.parse(args.since);
        if (Number.isNaN(sinceMs)) throw new McpToolError('since doit être une date ISO 8601 valide.');
      }
      let untilMs = sinceMs + AD_BREAKS_DEFAULT_WINDOW_MS;
      if (args.until !== undefined && args.until !== null && args.until !== '') {
        untilMs = Date.parse(args.until);
        if (Number.isNaN(untilMs)) throw new McpToolError('until doit être une date ISO 8601 valide.');
      }
      if (untilMs <= sinceMs) throw new McpToolError('until doit être postérieur à since.');
      if (untilMs - sinceMs > AD_BREAKS_MAX_WINDOW_MS) throw new McpToolError('Fenêtre maximale : 48 heures.');
      const sinceIso = new Date(sinceMs).toISOString();
      const untilIso = new Date(untilMs).toISOString();
      const [breaks, programs, sources] = await Promise.all([
        getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso),
        queryProgramsInRange(env.DB, { channelId, sinceIso, untilIso, limit: 1000 }),
        listSources(env.EPGDOCTOR_USERS),
      ]);
      const source = sources.find((x) => x.channelId === channelId) || null;
      return buildAdBreaksResult({ channelId, channelName: source && source.name, breaks, programs, sinceMs, untilMs, tz: args.timezone });
    },
  },
  {
    name: 'get_channel_ad_fill_rate',
    description: 'Taux de remplissage Ad Server (coupures programmées vs décisions réelles). Best-effort : si l\u2019Ad Server est injoignable, renvoie une heatmap réelle (tout en NO_REQUEST) avec ad_serving_warning plutôt qu\u2019une erreur. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'ad-load:read',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' }, week_start: { type: 'string', format: 'date' } },
      required: ['week_start'],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      if (!args.week_start || Number.isNaN(Date.parse(args.week_start))) throw new McpToolError('week_start (ISO, date de début) requis.');
      const weekStartMs = snapToMondayMs(Date.parse(args.week_start));
      const sinceIso = new Date(weekStartMs).toISOString();
      const untilIso = new Date(weekStartMs + WEEK_MS).toISOString();
      const breakRows = await getAdLoadBreaksRange(env.DB, channelId, sinceIso, untilIso);
      if (!breakRows.length) {
        return { channel_id: channelId, heatmap: null, range: { since: sinceIso, until: untilIso }, ad_serving_warning: null };
      }
      const { decisions, error: adServingError } = await fetchAdServingDecisions(env);
      const heatmap = buildAdFillRateHeatmap(breakRows, decisions || [], weekStartMs);
      return { channel_id: channelId, heatmap, range: { since: sinceIso, until: untilIso }, ad_serving_warning: adServingError };
    },
  },
  {
    name: 'get_channel_monetization',
    description: 'Revenus de monétisation importés (Rakuten et plateformes à venir) — données de revenu réel, à distinguer de get_channel_ad_load (inventaire publicitaire structurel/planifié, jamais du revenu). platform (optionnel, défaut "all") filtre sur une seule plateforme parmi celles réellement importées pour cette chaîne (voir platforms dans le résultat). Pour une chaîne avec un accès Broadpeak SSAI configuré, ssai_totals ajoute les vraies insertions/impressions réelles sur la même période que stats.period (ssai_configured/ssai_warning disent si c’est disponible) — permet un vrai rapprochement revenu ÷ activité publicitaire réelle. channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'monetization:read',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' }, platform: { type: 'string' } },
      required: [],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      const platform = args.platform || 'all';
      const [rows, platforms] = await Promise.all([
        getMonetizationDaily(env.DB, channelId, platform),
        getMonetizationPlatforms(env.DB, channelId),
      ]);
      const stats = computeMonetizationStats(rows);
      const ssai = await fetchSsaiCrossReference(env, channelId, stats ? stats.period : null);
      return {
        channel_id: channelId,
        stats,
        platforms,
        platform_labels: MONETIZATION_PLATFORM_LABELS,
        platform,
        ssai_totals: ssai.totals,
        ssai_by_platform: ssai.by_platform,
        ssai_configured: ssai.configured,
        ssai_warning: ssai.warning,
      };
    },
  },
  {
    name: 'get_channel_ssai_heatmap',
    description: 'Grille hebdomadaire d’insertions/impressions publicitaires RÉELLES, jour par jour et heure par heure — données Broadpeak SSAI, à distinguer de get_channel_monetization (revenu quotidien d’un partenaire type Rakuten) et de get_channel_ad_load (inventaire structurel planifié, jamais un événement publicitaire réel). Seules certaines chaînes ont un accès Broadpeak configuré ; sans cela, heatmap vaut null et ssai_configured vaut false (pas une erreur — la plupart des chaînes n’ont simplement pas cet accès). Une chaîne peut être distribuée sur plusieurs plateformes (Rakuten TV, Xiaomi TV+, TCL, Plex...), chacune avec son propre serviceId Broadpeak — platform (optionnel, défaut "all") combine toutes les plateformes configurées, ou en cible une seule parmi celles listées dans platforms (résultat). channel_id ou channel_uuid requis (l’un des deux).',
    scope: 'monetization:read',
    inputSchema: {
      type: 'object',
      properties: { channel_id: { type: 'string' }, channel_uuid: { type: 'string' }, week_start: { type: 'string', format: 'date' }, platform: { type: 'string' } },
      required: ['week_start'],
      additionalProperties: false,
    },
    handler: async (env, args, auth) => {
      const channelId = await resolveChannelIdOrThrow(env, { channelId: args.channel_id, channelUuid: args.channel_uuid }, auth);
      if (!args.week_start || Number.isNaN(Date.parse(args.week_start))) throw new McpToolError('week_start (ISO, date de début) requis.');
      const weekStartMs = snapToMondayMs(Date.parse(args.week_start));

      const result = await fetchSsaiHeatmap(env, channelId, weekStartMs, args.platform);
      if (result.invalidPlatform) {
        throw new McpToolError(`Plateforme Broadpeak inconnue pour cette chaîne : "${args.platform}". Plateformes configurées : ${result.platforms.map((p) => p || '(sans nom)').join(', ')}.`);
      }

      return {
        channel_id: channelId,
        heatmap: result.heatmap,
        range: result.range,
        ssai_configured: result.configured,
        ssai_warning: result.warning,
        platforms: result.platforms,
        platform: result.platform,
      };
    },
  },
];

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}
function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export const JSONRPC_INVALID_REQUEST = -32600;
export const JSONRPC_METHOD_NOT_FOUND = -32601;

/**
 * Handles one already-authenticated (mcp-mode key confirmed by the
 * caller — routes/mcp.js) JSON-RPC 2.0 message. Returns the response
 * object to send back as JSON, or `null` for a notification (no
 * response body expected at all, per the JSON-RPC/MCP spec — the
 * caller must send an empty 202, not a JSON null).
 *
 * @param {object} message - parsed JSON-RPC request body
 * @param {object} env - the Worker's env
 * @param {object} apiKeyAuth - the resolved, mcp-mode-confirmed auth result
 * @param {string} version - this app's own VERSION, reported in serverInfo
 */
export async function handleMcpMessage(message, env, apiKeyAuth, version) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return jsonRpcError(message && typeof message === 'object' ? message.id : null, JSONRPC_INVALID_REQUEST, 'Invalid JSON-RPC 2.0 message.');
  }

  const { id, method, params } = message;

  if (method === 'initialize') {
    // 1.10.52 : versions du protocole reprises telles que le client les demande (les clients MCP Apps en demandent une
    // récente) ; sans demande reconnue, comportement historique 2024-11-05. Capacité `resources` : la vue ui:// des cartes.
    const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
    const asked = params && params.protocolVersion;
    return jsonRpcResult(id, {
      protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : '2024-11-05',
      capabilities: { tools: {}, resources: { subscribe: false, listChanged: false } },
      serverInfo: { name: 'es-epgdoctor', version: version || '0.0.0' },
    });
  }

  if (method === 'notifications/initialized') {
    return null; // a notification carries no id and expects no response body
  }

  if (method === 'tools/list') {
    // Deliberately unfiltered by the caller's own scopes — a client
    // needs to see the full catalogue to know what it could ask for;
    // the actual scope gate is enforced at tools/call, not here.
    return jsonRpcResult(id, {
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.meta ? { _meta: t.meta } : {}) })),
    });
  }

  // 1.10.52 — MCP Apps : la vue ui:// derrière show_program_cards.
  if (method === 'resources/list') {
    return jsonRpcResult(id, { resources: [{ uri: PROGRAM_CARDS_URI, name: 'Program cards', title: 'EPG Doctor — cartes de programmes', description: 'Vue des cartes de programmes (pour show_program_cards).', mimeType: MCP_APP_MIME }] });
  }
  if (method === 'resources/templates/list') {
    return jsonRpcResult(id, { resourceTemplates: [] });
  }
  if (method === 'resources/read') {
    const uri = String(params?.uri || '');
    if (uri !== PROGRAM_CARDS_URI) return jsonRpcError(id, -32002, 'Resource not found');
    return jsonRpcResult(id, { contents: [{ uri, mimeType: MCP_APP_MIME, text: PROGRAM_CARDS_HTML, _meta: { ui: { csp: PROGRAM_CARDS_CSP, prefersBorder: false } } }] });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const tool = MCP_TOOLS.find((t) => t.name === toolName);
    if (!tool) {
      return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Unknown tool: ${toolName}`);
    }
    // mode:'mcp' explicitly — the actual dissociation enforcement
    // point. A key with every scope in the world but no mcp mode is
    // still denied here, exactly mirroring "MCP rejects API-only
    // keys" from the reference mechanism.
    if (!hasScope(apiKeyAuth, tool.scope, 'mcp')) {
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: `Cette clé API ne dispose pas du scope requis pour cet outil : "${tool.scope}".` }],
        isError: true,
      });
    }
    try {
      const result = await tool.handler(env, params?.arguments || {}, apiKeyAuth);
      // Un outil peut rendre un résultat MCP complet (texte + structuredContent + _meta pour une vue MCP Apps).
      if (result && result.__mcpResult) {
        // 1.10.81 : images hors domaines autorisés / en http -> relais signé /img (lib/image-proxy.js).
        await proxifyCardImages(result.__mcpResult._meta, env);
        return jsonRpcResult(id, { isError: false, ...result.__mcpResult });
      }
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: false,
      });
    } catch (e) {
      // Tool-level failures are reported IN the result (isError:true),
      // never as a JSON-RPC protocol error — that's reserved for
      // malformed requests/unknown methods, per the MCP spec.
      const errMessage = e instanceof McpToolError ? e.message : 'Erreur interne.';
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: errMessage }],
        isError: true,
      });
    }
  }

  return jsonRpcError(id, JSONRPC_METHOD_NOT_FOUND, `Unknown method: ${method}`);
}
