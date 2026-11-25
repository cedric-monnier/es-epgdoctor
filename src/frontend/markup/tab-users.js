// tab-users.js — user management markup. The tab button itself is
// hidden for non-master sessions (see client/auth.js); this panel's
// content is only ever populated by client/users.js when it is.
//
// Partner API key management and the unified access audit live in
// their own dedicated tab (markup/tab-api-mcp.js) — genuinely
// separate top-level navigation, not cards embedded here. An earlier
// iteration kept them as cards inside THIS tab; moved out on Cédric's
// explicit feedback that it didn't resemble the reference management
// screens (es-adserving's own dedicated "MCP & API" navigation entry)
// closely enough.

export const TAB_USERS = `<div class="tab-panel" id="tab-users">
      <div class="access-subnav"><button type="button" data-sub="users" class="active" data-i18n="access_sub_accounts">Comptes</button><button type="button" data-sub="api-mcp" class="" data-i18n="access_sub_keys">Clés API &amp; MCP</button><button type="button" data-sub="api-audit" class="" data-i18n="access_sub_audit">Journal d'accès</button></div>
      <div class="card">
        <div class="section-head">
          <h2 data-i18n="users_title">Utilisateurs</h2>
          <span class="count" id="userCount"></span>
        </div>
        <p class="hint" style="margin-bottom:12px;" data-i18n="users_hint">Chaque personne reçoit un token — pas un mot de passe, une chaîne aléatoire à copier-coller et à transmettre. Désactiver quelqu'un coupe l'accès immédiatement sans supprimer son historique. Ta clé maître fonctionne toujours, quoi qu'il arrive ici.</p>
        <div id="userList"></div>
        <div class="row-inline" style="margin-top:12px;">
          <div class="field">
            <label data-i18n="users_name">Nom</label>
            <input type="text" id="newUserName" placeholder="Camille Durand">
          </div>
          <div class="field">
            <label data-i18n="users_email_optional">Email (optionnel)</label>
            <input type="text" id="newUserEmail" placeholder="camille@example.com">
          </div>
          <div class="field">
            <label data-i18n="users_rights">Droits d'accès</label>
            <div class="api-key-scopes-row">
              <label><input type="checkbox" id="newUserWeb" checked> <span id="newUserWebLabel">Web</span></label>
              <label><input type="checkbox" id="newUserApi"> API</label>
              <label><input type="checkbox" id="newUserMcp"> MCP</label>
            </div>
          </div>
          <button class="btn btn-gold" id="addUserBtn" data-i18n="users_add_btn">+ Ajouter</button>
        </div>
        <div class="status-line" id="userStatusLine"></div>
      </div>
    </div>`;
