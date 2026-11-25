// tab-api-audit.js — 1.10.75 : journal d'accès MCP & REST (graphique d'appels par heure + liste paginée), sorti de la page
// « Clés API & MCP » pour l'alléger. Cédric, 2026-11-24 : « ça serait mieux d'émettre ce graph et les logs dans un tab
// dédié après celui 'api & mcp keys', ça allège la page actuelle ». Sous-page du bloc Accès (même barre de navigation
// que Comptes / Clés) ; le contenu est piloté par client/api-mcp.js (loadAccessAudit), chargé à l'ouverture de la page.

export const TAB_API_AUDIT = `<div class="tab-panel" id="tab-api-audit">
      <div class="access-subnav"><button type="button" data-sub="users" class="" data-i18n="access_sub_accounts">Comptes</button><button type="button" data-sub="api-mcp" class="" data-i18n="access_sub_keys">Clés API &amp; MCP</button><button type="button" data-sub="api-audit" class="active" data-i18n="access_sub_audit">Journal d'accès</button></div>
      <div class="card">
        <div class="section-head">
          <h2>MCP &amp; REST API Access Audit</h2>
        </div>
        <p class="hint" style="margin-bottom:12px;" data-i18n="apimcp_audit_hint">Rétention 48h — les entrées plus anciennes sont supprimées automatiquement chaque nuit. N'inclut jamais la clé elle-même, seulement son nom et son identifiant.</p>
        <div class="row-inline" style="margin-bottom:10px; flex-wrap:wrap;">
          <select id="auditChannelFilter">
            <option value="" data-i18n="apimcp_all_channels">Tous les canaux</option>
            <option value="api">REST API</option>
            <option value="mcp">MCP</option>
          </select>
          <select id="auditStatusFilter">
            <option value="" data-i18n="apimcp_all_statuses">Tous les statuts</option>
            <option value="success" data-i18n="apimcp_status_success">Succès (&lt; 400)</option>
            <option value="error" data-i18n="apimcp_status_error">Erreurs (&ge; 400)</option>
          </select>
          <input type="text" id="auditEndpointFilter" data-i18n-placeholder="apimcp_endpoint_filter_placeholder" placeholder="Filtrer par endpoint…" style="flex:1; min-width:160px;">
          <button type="button" class="icon-btn" id="auditRefreshBtn" data-i18n="refresh">Actualiser</button>
        </div>
        <div class="audit-chart-wrap" id="auditChartWrap"></div>
        <div class="row-inline" style="margin-bottom:10px; justify-content:space-between; flex-wrap:wrap;" id="auditPaginationTopRow">
          <div class="row-inline">
            <button type="button" class="icon-btn" id="auditPrevBtnTop" data-i18n="apimcp_prev_page" disabled>&larr; Précédent</button>
            <span class="hint" id="auditPageInfoTop" style="margin:0;"></span>
            <button type="button" class="icon-btn" id="auditNextBtnTop" data-i18n="apimcp_next_page" disabled>Suivant &rarr;</button>
          </div>
          <label class="page-size"><span data-i18n="per_page">Par page</span>
            <select id="auditPageSize"><option value="10">10</option><option value="25" selected>25</option><option value="50">50</option><option value="100">100</option></select>
          </label>
        </div>
        <div id="auditLogList"></div>
        <div class="row-inline" style="margin-top:10px; justify-content:space-between;" id="auditPaginationRow">
          <button type="button" class="icon-btn" id="auditPrevBtn" data-i18n="apimcp_prev_page" disabled>&larr; Précédent</button>
          <span class="hint" id="auditPageInfo" style="margin:0;"></span>
          <button type="button" class="icon-btn" id="auditNextBtn" data-i18n="apimcp_next_page" disabled>Suivant &rarr;</button>
        </div>
      </div>
    </div>`;
