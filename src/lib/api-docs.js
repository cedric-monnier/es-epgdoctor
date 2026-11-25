// lib/api-docs.js — single source of truth for /v1/api/*'s
// documentation, mirroring es-adserving's own
// buildManagementOpenApi()/buildManagementApiDocs() pattern: one
// endpoint catalogue (API_ENDPOINTS below) feeds both the OpenAPI 3.0
// spec (buildOpenApiSpec) AND the standalone HTML docs
// (buildApiDocsHtml) — a new endpoint added to the catalogue shows up
// in both automatically, rather than needing hand-written docs kept
// in sync by hand. The Postman collection (lib/postman-export.js) is
// built from the OpenAPI spec this module produces, one more step
// removed from hand-maintenance.

const BASE_URL = 'https://epg.europaspecials.eu/v1/api';

// The full catalogue of /v1/api/* endpoints — the ONE place a new
// endpoint needs to be added for it to show up in the OpenAPI spec,
// the HTML docs, AND the generated Postman collection all at once.
export const API_ENDPOINTS = [
  {
    operationId: 'list_channels',
    method: 'GET',
    path: '/channels',
    scope: 'channels:read',
    summary: 'Liste des chaînes mémorisées',
    description: 'Renvoie chaque chaîne mémorisée disposant d\u2019un channel_id réel (une source jamais vérifiée n\u2019en a pas encore). Ne renvoie jamais l\u2019URL du flux XML source. channel_id (valeur brute du provider) et channel_uuid (identifiant canonique de l\u2019app, persistance garantie même si le provider renomme un jour la chaîne) sont tous deux exposés. player_url expose l’URL de lecture configurée (ou null), distincte de l’URL du feed EPG qui reste privée — chaque route channels/* accepte l\u2019un ou l\u2019autre.',
    params: [],
    responseExample: { data: { channels: [{ channel_id: 'raw_provider_id_123', channel_uuid: '3f1a2b4c-5d6e-7f89-a0b1-c2d3e4f56789', name: 'Example Channel', provider: 'OKAST', logo_url: 'https://…', player_url: 'https://example.test/live/master.m3u8', format: 'xmltv', last_checked_at: '2026-08-24T10:00:00.000Z', has_errors: false }] }, meta: { count: 1 } },
  },
  {
    operationId: 'get_channel_programs',
    method: 'GET',
    path: '/channels/programs',
    scope: 'channels:read',
    summary: 'Grille EPG d\u2019une chaîne sur une plage donnée',
    description: 'Programmes connus pour une cha\u00eene entre since et until (ISO 8601). Plage maximale : 31 jours. Un scope content:read suppl\u00e9mentaire (jamais requis, jamais un gate sur l\u2019acc\u00e8s aux programmes eux-m\u00eames) enrichit chaque programme d\u2019un champ iab_tags \u2014 les tags IAB Content Taxonomy 2.2 associ\u00e9s au TITRE de ce programme (pas \u00e0 cette diffusion pr\u00e9cise), destin\u00e9s \u00e0 enrichir le contexte pass\u00e9 au d\u00e9cision process de l\u2019Ad Server pour le ciblage contextuel. Absent du tout sans ce scope ; un tableau vide (pas absent) si le scope est pr\u00e9sent mais que le titre n\u2019a encore aucun tag connu.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
      { name: 'since', in: 'query', required: true, type: 'string', format: 'date-time' },
      { name: 'until', in: 'query', required: true, type: 'string', format: 'date-time' },
    ],
    responseExample: { data: { channel_id: 'raw_provider_id_123', programs: [{ title: 'Example Show', subtitle: null, description: null, start: '2026-08-24T10:00:00.000Z', end: '2026-08-24T10:30:00.000Z', category: ['Documentaire'], image_url: 'https://example.test/programme.jpg', iab_tags: [{ taxonomy_version: '3.1', code: '640', label: 'Television' }] }] }, meta: { count: 1, since: '2026-08-24T00:00:00.000Z', until: '2026-08-25T00:00:00.000Z' } },
  },
  {
    operationId: 'refresh_channel',
    method: 'POST',
    path: '/channels/refresh',
    scope: 'channels:write',
    summary: 'Relance un contrôle sur une chaîne déjà mémorisée',
    description: 'Refait un fetch + parse réel de la source associée à ce channel_id et persiste le résultat — une vraie action avec effet de bord, pas une lecture passive. Nécessite le scope channels:write, jamais accordé par channels:read seul. channel_id ou channel_uuid requis dans le corps (l\u2019un des deux).',
    requestBodyExample: { channel_id: 'raw_provider_id_123' },
    params: [],
    responseExample: { data: { channel_id: 'raw_provider_id_123', checked_at: '2026-08-24T10:00:00.000Z', program_count: 42, issues_count: 0, valid: true, latest_epg_date: '2026-09-06T18:00:00.000Z' } },
  },
  {
    operationId: 'get_channel_quality',
    method: 'GET',
    path: '/channels/quality',
    scope: 'quality:read',
    summary: 'Analyse ADN d\u2019une chaîne (structure de grille, diversité de titres, catégories)',
    description: 'range=week nécessite week_start (une date ISO, alignée automatiquement sur le lundi de cette semaine-là) ; range=90d (nom conservé par compatibilité) couvre toujours la fenêtre de rétention complète, soit 180 jours, aucun paramètre supplémentaire.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
      { name: 'range', in: 'query', required: true, type: 'string', enum: ['week', '90d'] },
      { name: 'week_start', in: 'query', required: false, type: 'string', format: 'date', note: 'requis si range=week' },
    ],
    responseExample: { data: { channel_id: 'raw_provider_id_123', dna: { catalogue_size: 128, top_category: { name: 'Documentaire', pct: 62 } }, range: { since: '2026-08-24T00:00:00.000Z', until: '2026-08-31T00:00:00.000Z' } }, meta: { truncated: false } },
  },
  {
    operationId: 'get_channel_heatmap',
    method: 'GET',
    path: '/channels/heatmap',
    scope: 'quality:read',
    summary: 'Grille hebdomadaire densité/fraîcheur/qualité, jour par jour et heure par heure',
    description: 'Même moteur que la \u00abVue hebdomadaire\u00bb de l\u2019onglet Analyse.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
      { name: 'week_start', in: 'query', required: true, type: 'string', format: 'date' },
    ],
    responseExample: { data: { channel_id: 'raw_provider_id_123', heatmap: { days: ['Lun 24 août', '…'], cells: [] }, range: { since: '2026-08-24T00:00:00.000Z', until: '2026-08-31T00:00:00.000Z' } }, meta: { truncated: false } },
  },
  {
    operationId: 'get_channel_ad_load',
    method: 'GET',
    path: '/channels/ad-load',
    scope: 'ad-load:read',
    summary: 'Statistiques de charge publicitaire (quotidien/horaire)',
    description: 'Historique complet mergé (import quotidien et/ou coupures détaillées), pas une plage bornée — mêmes données que la carte \u00abAd Load Profile\u00bb. Pour une chaîne avec un accès Broadpeak SSAI configuré (voir get_channel_ssai_heatmap), data.ssai_totals ajoute les vraies insertions/impressions publicitaires réellement comptées par Broadpeak sur EXACTEMENT la même période que data.stats.period, pour rapprocher inventaire planifié et activité réelle — sommées sur toutes les plateformes de distribution Broadpeak configurées pour cette chaîne (Rakuten TV, Xiaomi TV+, TCL, Plex...) ; data.ssai_by_platform détaille ce même total plateforme par plateforme (platform, service_id, warning, totals). meta.ssai_configured distingue les trois états réels : chaîne sans accès Broadpeak (false, data.ssai_totals null, jamais une erreur), chaîne configurée mais sans période à comparer faute de données ad-load importées (true, data.ssai_totals null, meta.ssai_warning null), et chaîne configurée avec un vrai résultat ou une vraie erreur Broadpeak (true, meta.ssai_warning expliquant le cas échéant pourquoi data.ssai_totals est resté null).',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
    ],
    responseExample: {
      data: { channel_id: 'raw_provider_id_123', stats: { period: { start: '2026-08-01', end: '2026-08-24', days: 24 }, avails_per_day_avg: 96 }, hourly_trend: { series: [], avg_avails_per_hour: 4 }, ssai_totals: { insertions: 2184, impressions: 2091 }, ssai_by_platform: [{ platform: 'Rakuten TV', service_id: 75008, warning: null, totals: { insertions: 1200, impressions: 1150 } }, { platform: 'Xiaomi TV+', service_id: 75012, warning: null, totals: { insertions: 984, impressions: 941 } }] },
      meta: { ssai_configured: true, ssai_warning: null },
    },
  },
  {
    operationId: 'get_channel_ad_fill_rate',
    method: 'GET',
    path: '/channels/ad-fill-rate',
    scope: 'ad-load:read',
    summary: 'Taux de remplissage Ad Server (coupures programmées vs décisions réelles)',
    description: 'Best-effort : si l\u2019Ad Server est injoignable, une heatmap réelle revient quand même (tout en NO_REQUEST), avec ad_serving_warning expliquant pourquoi plutôt qu\u2019une erreur.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
      { name: 'week_start', in: 'query', required: true, type: 'string', format: 'date' },
    ],
    responseExample: { data: { channel_id: 'raw_provider_id_123', heatmap: { days: [], cells: [] }, range: { since: '2026-08-24T00:00:00.000Z', until: '2026-08-31T00:00:00.000Z' } }, meta: { ad_serving_warning: null } },
  },
  {
    operationId: 'get_channel_monetization',
    method: 'GET',
    path: '/channels/monetization',
    scope: 'monetization:read',
    summary: 'Revenus de monétisation importés (Rakuten et plateformes à venir)',
    description: 'Statistiques de revenus (données RÉELLES d’argent généré, à distinguer de ad-load:read qui décrit un inventaire publicitaire structurel/planifié, jamais du revenu) calculées à partir des rapports partenaires importés dans l’onglet Monétisation. platform (optionnel, défaut "all") filtre sur une seule plateforme parmi celles réellement importées pour cette chaîne (voir data.platforms) ; omis ou "all", les plateformes sont sommées ensemble. data.stats vaut null si aucune donnée n’a encore été importée pour cette chaîne/plateforme — jamais une erreur. currency est le code tel qu’importé (ex. "EUR"), pas un symbole d’affichage ; currency_mixed signale que plusieurs devises coexistent dans les lignes sommées. Pour une chaîne avec un accès Broadpeak SSAI configuré (voir get_channel_ssai_heatmap), data.ssai_totals ajoute les vraies insertions/impressions publicitaires réellement comptées par Broadpeak sur EXACTEMENT la même période que data.stats.period — permet un vrai rapprochement revenu ÷ activité réelle, sommé sur toutes les plateformes de distribution Broadpeak configurées (Rakuten TV, Xiaomi TV+, TCL, Plex... — à ne pas confondre avec le paramètre platform ci-dessus, qui filtre les RAPPORTS DE REVENU importés, un axe totalement différent) ; data.ssai_by_platform détaille ce même total plateforme par plateforme (platform, service_id, warning, totals). meta.ssai_configured distingue les trois états réels : chaîne sans accès Broadpeak (false, data.ssai_totals null, jamais une erreur), chaîne configurée mais sans période à comparer faute de revenu importé (true, data.ssai_totals null, meta.ssai_warning null), et chaîne configurée avec un vrai résultat ou une vraie erreur Broadpeak (true, meta.ssai_warning expliquant le cas échéant pourquoi data.ssai_totals est resté null).',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l’un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la chaîne, persistance garantie contrairement à channel_id — préférable pour un stockage long terme côté partenaire' },
      { name: 'platform', in: 'query', required: false, type: 'string', note: 'une valeur parmi data.platforms (défaut : "all", toutes plateformes sommées ensemble)' },
    ],
    responseExample: {
      data: {
        channel_id: 'raw_provider_id_123',
        stats: {
          period: { start: '2026-08-01', end: '2026-08-31', days: 31 },
          totals: { plays: 12000, impressions: 48000, gross_revenue: 210.50, operating_cost: 15.00, net_revenue: 195.50 },
          rpm_net: 4.07,
          currency: 'EUR',
          currency_mixed: false,
          daily_series: [{ date: '2026-08-01', plays: 400, impressions: 1600, gross_revenue: 7.0, net_revenue: 6.5 }],
          by_device: [{ device_type: 'CTV', plays: 9000, impressions: 36000, net_revenue: 150.0, share_pct: 76.7 }],
        },
        platforms: ['rakuten'],
        platform_labels: { rakuten: 'Rakuten', pluto_tv: 'Pluto TV', samsung_tv_plus: 'Samsung TV Plus', xiaomi: 'Xiaomi', tcl: 'TCL', other: 'Autre' },
        ssai_totals: { insertions: 2954, impressions: 2830 },
        ssai_by_platform: [{ platform: 'Rakuten TV', service_id: 75008, warning: null, totals: { insertions: 1600, impressions: 1530 } }, { platform: 'Xiaomi TV+', service_id: 75012, warning: null, totals: { insertions: 1354, impressions: 1300 } }],
      },
      meta: { platform: 'all', ssai_configured: true, ssai_warning: null },
    },
  },
  {
    operationId: 'get_channel_ssai_heatmap',
    method: 'GET',
    path: '/channels/ssai-heatmap',
    scope: 'monetization:read',
    summary: 'Grille hebdomadaire d’insertions/impressions publicitaires réelles, jour par jour et heure par heure (Broadpeak SSAI)',
    description: 'Données RÉELLES d’événements publicitaires (insertions et impressions comptées côté SSAI Broadpeak), à distinguer à la fois de get_channel_monetization (revenu quotidien déclaré par un partenaire tel que Rakuten) et de get_channel_ad_load (inventaire structurel/planifié, jamais un événement publicitaire réellement survenu). Seules certaines chaînes ont un accès Broadpeak SSAI configuré — sans cela, data.heatmap vaut null et meta.ssai_configured vaut false, ce qui n’est jamais une erreur : la plupart des chaînes n’ont simplement pas cet accès. Quand une chaîne EST configurée mais que Broadpeak est injoignable, data.heatmap reste null mais meta.ssai_configured vaut true, avec meta.ssai_warning expliquant pourquoi. Chaque cellule de la grille peut valoir null (aucune donnée Broadpeak pour cette heure précise, le plus souvent une semaine pas encore entièrement passée) — à distinguer d’un vrai 0 (Broadpeak a bien compté zéro événement publicitaire cette heure-là). Une chaîne peut être distribuée sur plusieurs plateformes (Rakuten TV, Xiaomi TV+, TCL, Plex...), chacune avec son propre serviceId Broadpeak — data.platforms liste toujours les plateformes réellement configurées pour cette chaîne ; platform (paramètre, optionnel, défaut "all") combine leur activité réelle en une seule grille, ou en cible une seule (valeur exacte tirée de data.platforms) pour l’inspecter isolément — data.platform indique laquelle cette réponse représente.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l’un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la chaîne, persistance garantie contrairement à channel_id — préférable pour un stockage long terme côté partenaire' },
      { name: 'week_start', in: 'query', required: true, type: 'string', format: 'date' },
      { name: 'platform', in: 'query', required: false, type: 'string', note: 'une valeur parmi data.platforms (défaut : "all", toutes les plateformes Broadpeak configurées combinées)' },
    ],
    responseExample: {
      data: { channel_id: 'raw_provider_id_123', heatmap: { days: ['Lun 24 août', '…'], insertions: [], impressions: [] }, range: { since: '2026-08-24T00:00:00.000Z', until: '2026-08-31T00:00:00.000Z' }, platforms: ['Rakuten TV', 'Xiaomi TV+'], platform: 'all' },
      meta: { ssai_configured: true, ssai_warning: null },
    },
  },
  {
    operationId: 'get_channel_context',
    method: 'GET',
    path: '/channels/context',
    scope: 'channels:read',
    summary: 'Snapshot complet programmes + coupures + tags IAB, pour préchargement par un décision process externe',
    description: 'Conçu pour le préchargement — jamais appelé pendant une requête VAST en direct. Retourne un instantané COMPLET, non paginé et autoritatif de [since, until[ : tout programme ou coupure connu qui chevauche la fenêtre est inclus (un programme commencé avant since mais qui se termine après since est inclus). Plage maximale : 7 jours. Une correction ou dépublication de grille est observable dès le prochain appel — un programme qui n\\u2019a pas été reconfirmé par la vérification la plus récente de la chaîne n\\u2019est plus jamais retourné, quelle que soit la fenêtre demandée. program_id et break_id sont des identifiants publics stables (voir program_id : assignation interne UUID + correspondance titre/horaire tant qu\\u2019aucun fournisseur EPG n\\u2019expose son propre identifiant persistant ; break_id : identifiant interne stable, ou l\\u2019identifiant persistant OKAST lui-même dès qu\\u2019il sera disponible dans les exports réels). Les tags IAB (taxonomie IAB Content 3.1) sont une classification publicitaire structurée, distincte des catégories éditoriales. keywords (Ad Server, 2026-09-08) : termes éditoriaux extraits du titre/sous-titre/description de CE programme — jamais mappés vers IAB ici, ce mapping reste entièrement du côté Ad Server, à partir de son propre dictionnaire keyword → IAB Content 3.1 ; les tags IAB natifs (champ iab), quand ils existent, restent prioritaires. series_id (optionnel) : identifiant stable de série/émission récurrente quand la source en fournit un ; null pour la grande majorité des flux aujourd\\u2019hui — jamais dérivé du titre. Supporte ETag/If-None-Match (304 si la fenêtre n\\u2019a pas changé) — keywords et series_id sont inclus dans ce calcul, un changement de l\\u2019un ou l\\u2019autre invalide le cache.',
    params: [
      { name: 'channel_id', in: 'query', required: false, type: 'string', note: 'channel_id ou channel_uuid requis (l\u2019un des deux)' },
      { name: 'channel_uuid', in: 'query', required: false, type: 'string', note: 'identifiant canonique de la cha\u00eene, persistance garantie contrairement \u00e0 channel_id \u2014 pr\u00e9f\u00e9rable pour un stockage long terme c\u00f4t\u00e9 partenaire' },
      { name: 'since', in: 'query', required: true, type: 'string', format: 'date-time' },
      { name: 'until', in: 'query', required: true, type: 'string', format: 'date-time' },
    ],
    responseExample: {
      data: {
        channel_id: 'raw_provider_id_123',
        programs: [{
          program_id: '3f1a2b4c-5d6e-7f89-a0b1-c2d3e4f56789',
          series_id: null,
          start: '2026-08-25T18:00:00.000Z',
          end: '2026-08-25T19:00:00.000Z',
          title: 'Example Show',
          subtitle: null,
          description: 'An optional editorial synopsis.',
          categories: ['Documentaire'],
          image_url: 'https://example.test/programme.jpg',
          iab: { taxonomy: 'IAB_CONTENT', version: '3.1', cattax: 9, tags: [{ term_id: '653', label: 'Travel', source: 'epg_doctor_manual', confidence: null }] },
          keywords: ['synopsis', 'editorial', 'documentaire'],
          updated_at: '2026-08-25T10:12:30.000Z',
        }],
        ad_breaks: [{
          break_id: '7c8d9e0f-1a2b-3c4d-5e6f-7a8b9c0d1e2f',
          program_id: '3f1a2b4c-5d6e-7f89-a0b1-c2d3e4f56789',
          start: '2026-08-25T18:22:00.000Z',
          end: '2026-08-25T18:24:00.000Z',
          duration_seconds: 120,
          position: 'unknown',
          updated_at: '2026-08-25T10:12:30.000Z',
        }],
      },
      meta: {
        since: '2026-08-25T00:00:00.000Z',
        until: '2026-09-01T00:00:00.000Z',
        generated_at: '2026-08-25T10:15:00.000Z',
        source_updated_at: '2026-08-25T10:12:30.000Z',
        coverage_until: '2026-09-06T18:00:00.000Z',
        program_count: 1,
        ad_break_count: 1,
      },
    },
  },
];

function jsonSchemaFromExample(example) {
  // A deliberately lightweight, illustrative schema (not a fully
  // derived JSON Schema) — good enough for a partner reading the docs
  // to understand shape and field names, without the maintenance cost
  // of hand-writing a complete schema per endpoint this API's own
  // scale doesn't yet justify.
  return { type: 'object', example };
}

/**
 * Builds the OpenAPI 3.0 spec — the ONE structured description of
 * this API's surface, consumed directly by buildApiDocsHtml() below
 * and by scripts/generate-postman.mjs (lib/postman-export.js).
 */
export function buildOpenApiSpec(version) {
  const paths = {};
  for (const ep of API_ENDPOINTS) {
    if (!paths[ep.path]) paths[ep.path] = {};
    paths[ep.path][ep.method.toLowerCase()] = {
      operationId: ep.operationId,
      summary: ep.summary,
      description: ep.description,
      'x-scope': ep.scope,
      security: [{ bearerAuth: [] }],
      parameters: (ep.params || []).map((p) => ({
        name: p.name,
        in: p.in,
        required: !!p.required,
        schema: { type: p.type, format: p.format, enum: p.enum },
        description: p.note,
      })),
      requestBody: ep.requestBodyExample
        ? { required: true, content: { 'application/json': { schema: jsonSchemaFromExample(ep.requestBodyExample) } } }
        : undefined,
      responses: {
        200: { description: 'OK', content: { 'application/json': { schema: jsonSchemaFromExample(ep.responseExample) } } },
        400: { description: 'Paramètres invalides ou manquants' },
        401: { description: 'Clé API invalide, révoquée ou absente' },
        403: { description: 'Scope insuffisant pour cette opération' },
      },
    };
  }

  return {
    openapi: '3.0.3',
    info: {
      title: 'es-epgdoctor Partner API',
      version,
      description: 'API REST pour un accès partenaire externe en lecture (chaînes, EPG, qualité, charge publicitaire, monétisation) et en action limitée (rafraîchissement de chaîne). Un serveur MCP est posé par-dessus cette même API (mêmes opérations, même système de clés, mode d’accès dissocié — voir models/api-keys.js et /mcp).',
    },
    servers: [{ url: BASE_URL }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Clé API partenaire (préfixe epgd_api_), créée depuis l\u2019onglet Utilisateurs > Clés API partenaire. Chaque clé porte ses propres scopes nommés — aucun scope n\u2019est jamais implicite.',
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths,
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Builds a standalone HTML documentation page — no CDN dependency
 * (all CSS/JS inline), a client-side search over operations/paths/
 * scopes, and the required scope shown per operation. Same standard
 * es-adserving's own regression-api-docs.mjs enforces on its own
 * reference implementation.
 */
export function buildApiDocsHtml(version) {
  const opsHtml = API_ENDPOINTS.map((ep) => {
    const paramsHtml = (ep.params || []).length
      ? '<table class="params"><thead><tr><th>Paramètre</th><th>Type</th><th>Requis</th><th>Note</th></tr></thead><tbody>' +
        ep.params.map((p) => `<tr><td><code>${escapeHtml(p.name)}</code></td><td>${escapeHtml(p.type)}${p.enum ? ' (' + p.enum.map(escapeHtml).join(' | ') + ')' : ''}</td><td>${p.required ? 'oui' : 'non'}</td><td>${escapeHtml(p.note || '')}</td></tr>`).join('') +
        '</tbody></table>'
      : '<p class="hint">Aucun paramètre de requête.</p>';
    const bodyHtml = ep.requestBodyExample
      ? `<h4>Corps de la requête</h4><pre>${escapeHtml(JSON.stringify(ep.requestBodyExample, null, 2))}</pre>`
      : '';
    return `
      <section class="operation" data-search="${escapeHtml((ep.method + ' ' + ep.path + ' ' + ep.summary + ' ' + ep.scope + ' ' + ep.operationId).toLowerCase())}">
        <h3><span class="method method-${escapeHtml(ep.method.toLowerCase())}">${escapeHtml(ep.method)}</span> <code>${escapeHtml(ep.path)}</code></h3>
        <p class="summary">${escapeHtml(ep.summary)}</p>
        <p class="scope">Required scope: <code>${escapeHtml(ep.scope)}</code></p>
        <p class="description">${escapeHtml(ep.description)}</p>
        ${paramsHtml}
        ${bodyHtml}
        <h4>Exemple de réponse</h4>
        <pre>${escapeHtml(JSON.stringify(ep.responseExample, null, 2))}</pre>
      </section>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>OKAST · EPG DOCTOR API</title>
<style>
  :root { --navy:#0b1e3d; --gold:#c9a227; --bg:#f7f8fa; --line:#e2e5ea; --text:#1c2530; --gray:#6b7688; --green:#1e7d3c; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  header { background:var(--navy); color:#fff; padding:24px 32px; }
  header h1 { margin:0; font-size:20px; letter-spacing:0.04em; }
  header p { margin:6px 0 0; color:#c7cfdd; font-size:13px; }
  .layout { display:flex; max-width:1100px; margin:0 auto; }
  main { flex:1; padding:24px 32px; min-width:0; }
  .search-wrap { margin-bottom:20px; }
  #searchInput { width:100%; padding:10px 14px; border:1px solid var(--line); border-radius:8px; font-size:14px; box-sizing:border-box; }
  .operation { background:#fff; border:1px solid var(--line); border-radius:10px; padding:18px 20px; margin-bottom:16px; }
  .operation h3 { margin:0 0 8px; font-size:15px; }
  .method { display:inline-block; padding:2px 8px; border-radius:5px; font-size:11px; font-weight:700; color:#fff; margin-right:8px; }
  .method-get { background:var(--green); }
  .method-post { background:var(--gold); color:var(--navy); }
  .summary { font-weight:600; margin:4px 0; }
  .scope { color:var(--gray); font-size:12.5px; }
  .description { font-size:13.5px; line-height:1.5; }
  .hint { color:var(--gray); font-size:12.5px; }
  table.params { width:100%; border-collapse:collapse; font-size:12.5px; margin:10px 0; }
  table.params th, table.params td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); }
  pre { background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:12px; font-size:12px; overflow-x:auto; }
  code { font-family: ui-monospace, monospace; }
  .auth-note { background:#fff; border:1px solid var(--line); border-radius:10px; padding:18px 20px; margin-bottom:20px; font-size:13.5px; line-height:1.6; }
  .hidden { display:none; }
</style>
</head>
<body>
<header>
  <h1>OKAST &middot; EPG DOCTOR API</h1>
  <p>es-epgdoctor Partner API &middot; v${escapeHtml(version)}</p>
</header>
<div class="layout">
  <main>
    <div class="search-wrap">
      <input type="text" id="searchInput" placeholder="Search operations, paths or scopes…">
    </div>
    <div class="auth-note">
      <strong>MCP &amp; REST API authentication.</strong> Every request needs <code>Authorization: Bearer &lt;api_key&gt;</code>, a partner API key created from the admin\u2019s Utilisateurs tab. Each key carries its own named scopes — none are implicit — and its own access modes (<code>api</code> today, <code>mcp</code> reserved for a future MCP layer built on this same key system; a key without the right mode for a channel can never authenticate on it, regardless of its scopes). Base URL: <code>${escapeHtml(BASE_URL)}</code>. Full machine-readable spec: <a href="/v1/api/openapi.json">/v1/api/openapi.json</a>.
    </div>
    <div id="operations">
      ${opsHtml}
    </div>
    <p id="noResults" class="hint hidden">Aucune opération ne correspond à cette recherche.</p>
  </main>
</div>
<script>
(function () {
  var input = document.getElementById('searchInput');
  var ops = Array.prototype.slice.call(document.querySelectorAll('.operation'));
  var noResults = document.getElementById('noResults');
  input.addEventListener('input', function () {
    var q = input.value.trim().toLowerCase();
    var visibleCount = 0;
    ops.forEach(function (el) {
      var match = !q || el.getAttribute('data-search').indexOf(q) !== -1;
      el.classList.toggle('hidden', !match);
      if (match) visibleCount++;
    });
    noResults.classList.toggle('hidden', visibleCount !== 0);
  });
})();
</script>
</body>
</html>`;
}
