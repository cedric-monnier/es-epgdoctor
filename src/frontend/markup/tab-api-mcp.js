// tab-api-mcp.js — dedicated "API & MCP" navigation tab, separate
// from the internal Users tab (tab-users.js). Mirrors es-adserving's
// own screens more directly than an earlier iteration did (cards
// embedded inside the Users tab): a genuinely separate top-level
// section for partner API credentials, a real access-mode selector
// per key, and a unified MCP+REST access audit. The "API Reference"
// card itself now mirrors es-adserving's own reference screen
// exactly, on Cédric's explicit request — three copyable-URL boxes
// (Base URL, OpenAPI spec, MCP endpoint), a "two documentation
// formats" explainer, and a Postman section with both collection AND
// environment downloads (the environment link was missing before).
// The tab button itself is hidden for non-master sessions (see
// client/auth.js); this panel's content is only ever populated by
// client/api-mcp.js.

export const TAB_API_MCP = `<div class="tab-panel" id="tab-api-mcp">
      <div class="access-subnav"><button type="button" data-sub="users" class="" data-i18n="access_sub_accounts">Comptes</button><button type="button" data-sub="api-mcp" class="active" data-i18n="access_sub_keys">Clés API &amp; MCP</button><button type="button" data-sub="api-audit" class="" data-i18n="access_sub_audit">Journal d'accès</button></div>
      <div class="card">
        <div class="section-head">
          <h2 data-i18n="apimcp_keys_title">Clés d'accès (Access Keys)</h2>
          <span class="count" id="apiKeyCount"></span>
        </div>
        <p class="hint" style="margin-bottom:12px;" data-i18n-html="apimcp_keys_hint">Pour un accès programmatique externe — dissocié des comptes utilisateurs internes de l'onglet Users. Chaque clé porte ses propres scopes ET son propre mode d'accès : une clé sans le mode REST ne peut jamais s'authentifier sur <code>/v1/api/*</code>, et une clé sans le mode MCP ne peut jamais s'authentifier sur <code>/mcp</code> (JSON-RPC) — même si elle a par ailleurs tous les scopes du monde. Les deux serveurs partagent le même système de clés, mais chaque mode se vérifie indépendamment.</p>
        <div id="apiKeyList"></div>
        <div style="margin-top:12px;">
          <div class="field" style="max-width:320px;">
            <label data-i18n="apimcp_partner_name">Nom (partenaire)</label>
            <input type="text" id="newApiKeyLabel" data-i18n-placeholder="apimcp_partner_placeholder" placeholder="Partenaire X">
          </div>
          <div class="field">
            <label data-i18n="apimcp_access_mode">Mode d'accès</label>
            <div class="api-key-scopes-row">
              <label><input type="checkbox" id="modeApi" checked> REST API</label>
              <label><input type="checkbox" id="modeMcp"> MCP</label>
            </div>
          </div>
          <div class="field">
            <label data-i18n="apimcp_scopes">Scopes</label>
            <div class="api-key-scopes-row">
              <label><input type="checkbox" id="scopeChannelsRead" checked> channels:read</label>
              <label><input type="checkbox" id="scopeChannelsWrite"> channels:write</label>
              <label><input type="checkbox" id="scopeQualityRead"> quality:read</label>
              <label><input type="checkbox" id="scopeAdLoadRead"> ad-load:read</label>
              <label><input type="checkbox" id="scopeContentRead"> content:read</label>
              <label><input type="checkbox" id="scopeMonetizationRead"> monetization:read</label>
            </div>
          </div>
          <button class="btn btn-gold" id="addApiKeyBtn" data-i18n="apimcp_create_btn">+ Créer</button>
        </div>
        <div class="status-line" id="apiKeyStatusLine"></div>
      </div>

      <div class="card">
        <div class="section-head">
          <h2>API Reference</h2>
        </div>

        <div class="api-ref-grid">
          <div class="api-ref-box">
            <h4 data-i18n="apimcp_base_url">URL de base</h4>
            <code class="api-ref-code" id="apiRefBaseUrl">https://epg.europaspecials.eu/v1/api</code>
            <button type="button" class="btn btn-ghost" data-copy-target="apiRefBaseUrl" data-i18n="copy">Copier</button>
          </div>
          <div class="api-ref-box">
            <h4>OpenAPI 3.0</h4>
            <code class="api-ref-code" id="apiRefOpenApiUrl">https://epg.europaspecials.eu/v1/api/openapi.json</code>
            <button type="button" class="btn btn-ghost" data-copy-target="apiRefOpenApiUrl" data-i18n="copy">Copier</button>
          </div>
          <div class="api-ref-box">
            <h4 data-i18n="apimcp_mcp_endpoint">Point d'accès MCP</h4>
            <code class="api-ref-code" id="apiRefMcpUrl">https://epg.europaspecials.eu/mcp</code>
            <button type="button" class="btn btn-ghost" data-copy-target="apiRefMcpUrl" data-i18n="copy">Copier</button>
          </div>
        </div>

        <div class="api-ref-section">
          <h4 data-i18n="apimcp_two_doc_formats">Deux formats de documentation</h4>
          <p data-i18n-html="apimcp_two_doc_formats_desc">Ouvre la documentation lisible pour la navigation humaine, les exemples et les scopes. Utilise <code>openapi.json</code> pour les outils compatibles Swagger, la génération de SDK et les imports. Les deux sont générés depuis le même catalogue d'API.</p>
          <div class="row-inline" style="flex-wrap:wrap; gap:10px;">
            <a class="btn btn-ghost" href="/v1/api/docs" target="_blank" rel="noopener" data-i18n="apimcp_browse_docs">Parcourir la documentation</a>
            <a class="btn btn-ghost" href="/v1/api/openapi.json" target="_blank" rel="noopener" data-i18n="apimcp_open_openapi">Ouvrir OpenAPI (JSON)</a>
          </div>
        </div>

        <div class="api-ref-section" style="margin-bottom:0;">
          <h4>Postman</h4>
          <p data-i18n-html="apimcp_postman_desc">Télécharge les deux fichiers, importe d'abord la collection, puis importe et sélectionne l'environnement de production. Ajoute ta clé activée pour REST à la variable secrète <code>apiKey</code>.</p>
          <div class="row-inline" style="flex-wrap:wrap; gap:10px;">
            <a class="btn btn-ghost" href="/v1/api/postman.json" download="es-epgdoctor-postman-collection.json" data-i18n="apimcp_download_collection">Télécharger la collection</a>
            <a class="btn btn-ghost" href="/v1/api/postman-environment.json" download="es-epgdoctor-postman-environment.json" data-i18n="apimcp_download_environment">Télécharger l'environnement</a>
          </div>
        </div>
      </div>
    </div>`;
