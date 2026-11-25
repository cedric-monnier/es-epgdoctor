// tab-check.js — the actual EPG-checking tool: saved-source picker,
// URL/paste input, and the #results container that client/doctor-run.js
// fills in after each analysis.
//
// Two mutually-exclusive top cards, toggled by client/auth.js based on
// canAddChannels — NOT the same permission as simply viewing an
// already-permitted channel's Analyse tab:
//   #checkAddForm      — full editable form (URL/paste + saved-source
//                         dropdown), for adding a genuinely new channel
//                         or re-checking any of them by pasted content.
//   #checkReadOnlyForm — a restricted "reader" still needs to be able
//                         to regenerate their own channel's analysis,
//                         just without editing the URL or adding a new
//                         one — read-only display of whichever channel
//                         was last selected (from the grid above) plus
//                         a single "Analyser" button. Both buttons run
//                         the exact same analysis (see runAnalysis in
//                         doctor-run.js) against the SAME hidden
//                         #epgUrl value, kept in sync by
//                         selectSourceInCheckForm regardless of which
//                         card is actually visible.
// The "Actualiser" button (re-checking an already-permitted channel
// from its own header) lives entirely in the Analyse tab instead
// (renderAnalyseChannelHeader in client/channels.js) and calls
// /channel-refresh directly — a third, independent path, unaffected
// by either card here.

export const TAB_CHECK = `<div class="tab-panel active" id="tab-check">
      <div class="card" id="checkAddForm">
        <h2 data-i18n="check_analyze_source">Analyser une source EPG</h2>
        <div class="field">
          <label data-i18n="check_saved_sources">Sources déjà enregistrées</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <select id="epgSourceSelect" style="flex:1;">
              <option value="" data-i18n="check_new_link">— Nouveau lien —</option>
            </select>
            <button type="button" class="icon-btn danger hidden" id="deleteSourceBtn" data-i18n-title="check_delete_saved_link" title="Supprimer ce lien enregistré">🗑</button>
          </div>
          <div class="hint" data-i18n="check_saved_source_hint">Une source est mémorisée automatiquement (nom + fournisseur détectés dans le flux) après chaque analyse réussie par URL.</div>
        </div>
        <div class="field hidden" id="sourceLogoField">
          <label data-i18n="check_channel_logo">Logo de la chaîne (URL d'image)</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="url" id="sourceLogoUrl" data-i18n-placeholder="check_logo_placeholder" placeholder="https://... (image du logo)" style="flex:1;">
            <button type="button" class="btn btn-ghost" id="saveLogoBtn" data-i18n="save">Enregistrer</button>
          </div>
          <div class="hint" data-i18n="check_logo_hint">Affiché dans la grille de chaînes mémorisées et en en-tête de l'onglet Analyse. Juste un lien — pas de téléversement.</div>
        </div>
        <div class="field hidden" id="sourcePlayerUrlField">
          <label data-i18n="check_player_url">URL du flux vidéo (player)</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="url" id="sourcePlayerUrl" data-i18n-placeholder="check_player_url_placeholder" placeholder="https://... (flux .m3u8, .mpd, .mp4...)" style="flex:1;">
            <button type="button" class="btn btn-ghost" id="savePlayerUrlBtn" data-i18n="save">Enregistrer</button>
          </div>
          <div class="hint" data-i18n="check_player_url_hint">Affiché en en-tête de l'onglet Analyse, dans un lecteur video.js — juste un lien vers le flux, pas de téléversement ni de vérification de lisibilité.</div>
        </div>
        <div class="field hidden" id="sourcePlatformsField">
          <label data-i18n="check_platforms">Disponibilité (plateformes de distribution)</label>
          <div id="sourcePlatformPicker" class="platform-picker"></div>
          <div style="display:flex; gap:8px; align-items:center; margin-top:8px;">
            <input type="text" id="sourcePlatformNew" data-i18n-placeholder="check_platform_new_placeholder" placeholder="Nouvelle plateforme" style="flex:1;" autocomplete="off">
            <button type="button" class="btn btn-ghost" id="addPlatformBtn" data-i18n="check_platform_add">Ajouter</button>
            <button type="button" class="btn" id="savePlatformsBtn" data-i18n="save">Enregistrer</button>
          </div>
          <input type="hidden" id="sourcePlatforms">
          <div class="hint" data-i18n="check_platforms_hint">Plateformes sur lesquelles la chaîne est disponible, séparées par des virgules (plusieurs possibles). Sert à filtrer la liste des chaînes.</div>
        </div>
        <div class="field hidden" id="sourceOkastFastField">
          <label data-i18n="check_okast_fast">Identifiant FAST chez OKAST (synchro des ad breaks)</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="text" id="sourceOkastFastUuid" data-i18n-placeholder="check_okast_fast_placeholder" placeholder="9f2b7c14-3d5a-4e81-b6c2-7a1d04e9f358" style="flex:1;" autocomplete="off" spellcheck="false">
            <button type="button" class="btn btn-ghost" id="saveOkastFastBtn" data-i18n="save">Enregistrer</button>
          </div>
          <label style="margin-top:8px;" data-i18n="check_okast_key">Clé API OKAST de cette chaîne</label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="text" id="sourceOkastApiKey" data-i18n-placeholder="check_okast_key_placeholder" placeholder="Coller la clé (jamais réaffichée)" style="flex:1; -webkit-text-security:disc;" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
            <button type="button" class="btn btn-ghost hidden" id="removeOkastKeyBtn" data-i18n="check_okast_key_remove">Retirer la clé</button>
          </div>
          <div class="hint" id="okastFastStatus" style="min-height:1.2em;"></div>
          <div class="hint" data-i18n="check_okast_fast_hint">Uuid de la chaîne FAST dans l'API OKAST (pas l'identifiant de cette application) et clé API de la plateforme OKAST dont dépend la chaîne : chaque chaîne a la sienne. Active la synchro quotidienne des coupures pub depuis la grille de diffusion OKAST et le bouton « Synchroniser depuis OKAST » de l'onglet Ads. La clé est enregistrée avec le bouton Enregistrer et n'est jamais réaffichée ; laisser le champ vide la conserve. Identifiant vide : synchro désactivée.</div>
        </div>
        <div class="field hidden" id="sourceBroadpeakField">
          <label data-i18n="check_broadpeak_service_id">Accès SSAI Broadpeak (par plateforme de distribution)</label>
          <div id="sourceBroadpeakRows"></div>
          <div style="display:flex; gap:8px; margin-top:6px;">
            <button type="button" class="btn btn-ghost" id="addBroadpeakRowBtn" data-i18n="check_broadpeak_add_platform">+ Ajouter une plateforme</button>
            <button type="button" class="btn btn-gold" id="saveBroadpeakBtn" data-i18n="save">Enregistrer</button>
          </div>
          <div class="hint" data-i18n="check_broadpeak_hint">Uniquement pour les chaînes ayant un accès direct au SSAI Broadpeak (ex. Adrenaline/SPICA) — une chaîne peut être distribuée sur plusieurs plateformes (Rakuten TV, Xiaomi TV+, TCL, Plex...), chacune avec son propre serviceId Broadpeak. Active une heatmap horaire d'insertions publicitaires réelles dans l'onglet Monétisation. Laisser la liste vide pour les autres chaînes.</div>
          <datalist id="broadpeakPlatformSuggestions">
            <option value="Rakuten TV">
            <option value="Xiaomi TV+">
            <option value="TCL">
            <option value="Plex">
          </datalist>
        </div>
        <div class="field">
          <label data-i18n="check_feed_url">URL du flux</label>
          <input type="url" id="epgUrl" placeholder="https://...">
        </div>
        <div class="hint" style="margin-bottom:10px;" data-i18n="check_or">— ou —</div>
        <div class="field">
          <label data-i18n="check_paste_raw">Coller le contenu brut (JSON ou XML)</label>
          <textarea id="epgRaw" data-i18n-placeholder="check_paste_raw_placeholder" placeholder="Collez ici si l'URL n'est pas accessible depuis le serveur"></textarea>
        </div>
        <button class="btn btn-gold" id="runBtn" data-i18n="check_analyze_btn">Analyser</button>
      </div>

      <div class="card hidden" id="checkReadOnlyForm">
        <h2 data-i18n="check_analyze_source">Analyser une source EPG</h2>
        <div class="field">
          <label data-i18n="check_saved_feed">Flux EPG enregistré</label>
          <div class="hint" id="checkReadOnlyUrl" style="font-size:13px; word-break:break-all; margin-top:2px;" data-i18n="check_select_channel_hint">Sélectionne une chaîne dans la grille ci-dessus pour l'analyser.</div>
        </div>
        <button class="btn btn-gold" id="checkReadOnlyRunBtn" disabled data-i18n="check_analyze_btn">Analyser</button>
      </div>

      <div class="status-line" id="statusLine"></div>
      <div id="checkD1Preview" class="hidden"></div>
      <div id="results" class="hidden"></div>
    </div>`;
