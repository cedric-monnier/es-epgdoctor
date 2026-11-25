// Source du module client api-mcp.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// api-mcp.js (client) — dedicated "API & MCP" tab: partner API key
// management (models/api-keys.js) and the unified access audit
// (models/access-audit.js), master key only. Called by auth.js's
// enterWithKey() when the session is master. A SEPARATE file/tab from
// users.js's own internal account management on Cédric's explicit
// feedback: an earlier iteration kept these as cards inside the Users
// tab and didn't resemble the reference management screens (es-adserving's
// own dedicated "MCP & API" navigation entry) closely enough.
// ---------------------------------------------------------------------
export const file = "api-mcp.js";
export const exportName = "API_MCP_JS";
export const header =
  '// api-mcp.js (client) — partner API key management + unified access\n' +
  '// audit, master key only. Called by auth.js\'s enterWithKey() when the\n' +
  '// session is master.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs — edit the\n' +
  '// source string there and regenerate, rather than hand-editing the\n' +
  '// escaped output below.';

export const source = `
// ---------------------------------------------------------------------
// Partner API keys (/admin/api-keys/*) — a separate credential system
// from the accounts above (models/api-keys.js), dissociated from a
// future MCP layer's own token system by design. Mirrors the same
// list/create/revoke/delete shape as the user management just above,
// with one deliberate difference: the raw token is shown exactly
// once, right after creation (showApiKeyModal, client/utils.js), and
// never again — listApiKeys itself never returns it, matching every
// real API key system's own "shown once" convention.
// ---------------------------------------------------------------------

// Populated by every loadApiKeys() call — editApiKeyScopesRow below
// needs a key's CURRENT scopes to pre-check the right boxes in
// showEditScopesModal, and the server's own known-scope catalogue to
// know which boxes to draw in the first place, without a second
// round-trip just to open that modal.
let apiKeysById = {};
let apiKeysKnownScopes = [];


// 1.10.57 — périmètre de chaînes des clés (Cédric, 2026-11-22 : une clé MCP voyait toutes les chaînes). channelIds === null
// (ou absent : clé créée avant la 1.10.57) = toutes les chaînes ; un tableau = exactement ces channel_id.
function chL(fr, en) { return getLocale() === 'en' ? en : fr; }

// Comptes (master) pour l'affichage et le choix du propri\u00e9taire d'une cl\u00e9 \u2014 rafra\u00eechi par loadApiKeys.
let apiKeyUsersById = {};

async function fetchAccounts() {
  try {
    const res = await fetch('/admin/users', { headers: authHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.users) ? data.users : [];
  } catch (e) { return []; }
}

function accountRightsText(u) {
  const a = u && u.access && typeof u.access === 'object' ? u.access : {};
  const web = a.web !== undefined ? !!a.web : (u.webAccess !== false && u.kind !== 'partner');
  const l = [web ? 'Web' : null, a.api ? 'API' : null, a.mcp ? 'MCP' : null].filter(Boolean);
  return chL('droits : ', 'rights: ') + (l.join(' \u00b7 ') || chL('aucun', 'none'));
}

function apiKeyOwnerLabel(k) {
  if (!k.userId) return chL('Compte : aucun (cl\u00e9 autonome)', 'Account: none (standalone key)');
  const u = apiKeyUsersById[k.userId];
  if (!u) return chL('Compte : <span style="color:var(--red);font-weight:600;">introuvable \u2014 cl\u00e9 refus\u00e9e</span>', 'Account: <span style="color:var(--red);font-weight:600;">not found \u2014 key denied</span>');
  return chL('Compte : ', 'Account: ') + '<strong>' + esc(u.name) + '</strong>' + ' <span class="hint">(' + accountRightsText(u) + ')</span>' +
    (u.active === false ? ' <span style="color:var(--red);font-weight:600;">' + chL('d\u00e9sactiv\u00e9 \u2014 cl\u00e9 coup\u00e9e', 'deactivated \u2014 key cut') + '</span>' : '');
}

function apiKeyChannelsLabel(k) {
  if (k.userId) {
    const u = apiKeyUsersById[k.userId];
    const ownerAll = !u || !Array.isArray(u.channelIds);
    const ownerTxt = ownerAll ? chL('toutes', 'all') : String(u.channelIds.length);
    const own = Array.isArray(k.channelIds) ? ' \u00b7 ' + chL('restreintes \u00e0 ', 'narrowed to ') + k.channelIds.length : '';
    return chL('Cha\u00eenes : h\u00e9rit\u00e9es du compte (', 'Channels: inherited from the account (') + ownerTxt + ')' + own;
  }
  if (!Array.isArray(k.channelIds)) {
    return chL('Chaînes :', 'Channels:') + ' <span style="color:var(--red);font-weight:600;">' + chL('toutes les chaînes ⚠', 'all channels ⚠') + '</span>';
  }
  if (!k.channelIds.length) {
    return chL('Chaînes :', 'Channels:') + ' <span style="color:var(--red);font-weight:600;">' + chL('aucune', 'none') + '</span>';
  }
  const shown = k.channelIds.slice(0, 4).map(esc).join(', ') + (k.channelIds.length > 4 ? ' +' + (k.channelIds.length - 4) : '');
  return chL('Chaînes :', 'Channels:') + ' ' + k.channelIds.length + ' · ' + shown;
}

async function fetchChannelChoices() {
  const res = await fetch('/sources', { headers: authHeaders() });
  if (!res.ok) return [];
  const { sources } = await res.json();
  const seen = {};
  return (sources || []).filter((s) => s.channelId && !seen[s.channelId] && (seen[s.channelId] = true))
    .map((s) => ({ id: s.channelId, name: s.name || s.channelId }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Fenêtre de choix des chaînes. currentIds : null = toutes. Retourne { all: true } | { ids: [...] } (jamais vide) | null si annulé.
function showChannelsModal(label, currentIds, channels) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    const isAll = !Array.isArray(currentIds);
    const chosen = Array.isArray(currentIds) ? currentIds : [];
    const known = channels.map((c) => c.id);
    // Chaînes déjà autorisées mais plus connues (supprimées) : conservées visibles pour pouvoir les décocher.
    const extra = chosen.filter((id) => known.indexOf(id) === -1).map((id) => ({ id: id, name: id }));
    const rows = channels.concat(extra).map((c, i) =>
      '<label style="display:block;"><input type="checkbox" class="chCb" data-id="' + esc(c.id) + '"' + (chosen.indexOf(c.id) !== -1 ? ' checked' : '') + (isAll ? ' disabled' : '') + '> ' + esc(c.name) + (c.name !== c.id ? ' <span class="hint">(' + esc(c.id) + ')</span>' : '') + '</label>'
    ).join('');
    overlay.innerHTML =
      '<div class="modal-box" role="dialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(chL('Chaînes accessibles — ', 'Channels available — ')) + esc(label) + '</h3>' +
        '<p class="modal-message">' + esc(chL('La clé (API ou MCP) ne voit que ces chaînes ; le token ne change pas.', 'The key (API or MCP) only sees these channels; its token does not change.')) + '</p>' +
        '<label style="display:block;margin-bottom:6px;"><input type="checkbox" id="chAllCb"' + (isAll ? ' checked' : '') + '> <strong>' + esc(chL('Toutes les chaînes (y compris les futures)', 'All channels (including future ones)')) + '</strong></label>' +
        '<div class="api-key-scopes-row" style="display:block;max-height:280px;overflow:auto;">' + (rows || '<span class="hint">' + esc(chL('Aucune chaîne mémorisée.', 'No channel stored yet.')) + '</span>') + '</div>' +
        '<p class="status-line err" id="chError"></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="chCancelBtn">' + esc(t('cancel')) + '</button>' +
          '<button type="button" class="btn btn-gold" id="chSaveBtn">' + esc(chL('Enregistrer', 'Save')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    function cleanup(result) {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      resolve(result);
    }
    function onKeydown(e) { if (e.key === 'Escape') cleanup(null); }
    document.addEventListener('keydown', onKeydown);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });
    overlay.querySelector('#chAllCb').addEventListener('change', (e) => {
      overlay.querySelectorAll('.chCb').forEach((cb) => { cb.disabled = e.target.checked; });
    });
    overlay.querySelector('#chCancelBtn').addEventListener('click', () => cleanup(null));
    overlay.querySelector('#chSaveBtn').addEventListener('click', () => {
      if (overlay.querySelector('#chAllCb').checked) { cleanup({ all: true }); return; }
      const ids = Array.prototype.slice.call(overlay.querySelectorAll('.chCb')).filter((cb) => cb.checked).map((cb) => cb.getAttribute('data-id'));
      if (!ids.length) {
        overlay.querySelector('#chError').textContent = chL('Choisissez au moins une chaîne, ou « Toutes les chaînes ».', 'Pick at least one channel, or “All channels”.');
        return;
      }
      cleanup({ ids: ids });
    });
  });
}

// Fen\u00eatre de choix du compte propri\u00e9taire. currentUserId : null = cl\u00e9 autonome. Retourne { userId } (null = aucun) ou null si annul\u00e9.
function showAccountModal(label, currentUserId, users) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    const rows = users.filter((u) => u.active !== false || u.id === currentUserId).map((u) =>
      '<label style="display:block;"><input type="radio" name="acctRadio" class="acctRb" value="' + esc(u.id) + '"' + (u.id === currentUserId ? ' checked' : '') + '> ' + esc(u.name) +
      ' <span class="hint">(' + accountRightsText(u) + ' \u00b7 ' + (Array.isArray(u.channelIds) ? u.channelIds.length + ' ' + chL('cha\u00eenes', 'channels') : chL('toutes les cha\u00eenes', 'all channels')) + ')</span></label>'
    ).join('');
    overlay.innerHTML =
      '<div class="modal-box" role="dialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(chL('Compte propri\u00e9taire \u2014 ', 'Owner account \u2014 ')) + esc(label) + '</h3>' +
        '<p class="modal-message">' + esc(chL('La cl\u00e9 h\u00e9rite des cha\u00eenes du compte (elle ne peut que les restreindre) et s\u2019arr\u00eate si le compte est d\u00e9sactiv\u00e9 ou supprim\u00e9.', 'The key inherits the account\u2019s channels (it can only narrow them) and stops working if the account is deactivated or deleted.')) + '</p>' +
        '<label style="display:block;margin-bottom:6px;"><input type="radio" name="acctRadio" class="acctRb" value=""' + (currentUserId ? '' : ' checked') + '> <strong>' + esc(chL('Aucun \u2014 cl\u00e9 autonome (cha\u00eenes propres)', 'None \u2014 standalone key (own channels)')) + '</strong></label>' +
        '<div class="api-key-scopes-row" style="display:block;max-height:260px;overflow:auto;">' + (rows || '<span class="hint">' + esc(chL('Aucun compte. Cr\u00e9ez un compte (onglet Utilisateurs) ou un partenaire.', 'No account yet. Create one in the Users tab.')) + '</span>') + '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="acctCancelBtn">' + esc(t('cancel')) + '</button>' +
          '<button type="button" class="btn btn-gold" id="acctSaveBtn">' + esc(chL('Enregistrer', 'Save')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    function cleanup(result) {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      resolve(result);
    }
    function onKeydown(e) { if (e.key === 'Escape') cleanup(null); }
    document.addEventListener('keydown', onKeydown);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });
    overlay.querySelector('#acctCancelBtn').addEventListener('click', () => cleanup(null));
    overlay.querySelector('#acctSaveBtn').addEventListener('click', () => {
      const checked = overlay.querySelector('.acctRb:checked');
      cleanup({ userId: checked && checked.value ? checked.value : null });
    });
  });
}

window.editApiKeyOwnerRow = async function (id) {
  const key = apiKeysById[id];
  if (!key) return;
  const picked = await showAccountModal(key.label, key.userId || null, await fetchAccounts());
  if (!picked) return;
  const res = await fetch('/admin/api-keys/' + id + '/owner', {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: picked.userId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('apiKeyStatusLine').textContent = data.error || t('users_generic_error');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  $('apiKeyStatusLine').textContent = '';
  loadApiKeys();
};

window.editApiKeyChannelsRow = async function (id) {
  const key = apiKeysById[id];
  if (!key) return;
  const channels = await fetchChannelChoices();
  const picked = await showChannelsModal(key.label, Array.isArray(key.channelIds) ? key.channelIds : null, channels);
  if (!picked) return;
  const res = await fetch('/admin/api-keys/' + id + '/channels', {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(picked.all ? { all_channels: true } : { channel_ids: picked.ids }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('apiKeyStatusLine').textContent = data.error || t('users_generic_error');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  $('apiKeyStatusLine').textContent = '';
  loadApiKeys();
};

async function loadApiKeys() {
  const res = await fetch('/admin/api-keys', { headers: authHeaders() });
  if (!res.ok) return;
  const { keys, known_scopes } = await res.json();
  apiKeysById = Object.fromEntries(keys.map((k) => [k.id, k]));
  apiKeysKnownScopes = known_scopes || [];
  $('apiKeyCount').textContent = keys.length + ' ' + (keys.length === 1 ? t('apimcp_key_singular') : t('apimcp_key_plural'));
  if (!keys.length) {
    $('apiKeyList').innerHTML = '<div class="empty">' + t('apimcp_no_keys_yet') + '</div>';
    return;
  }

  apiKeyUsersById = Object.fromEntries((await fetchAccounts()).map((u) => [u.id, u]));

  $('apiKeyList').innerHTML = keys.map((k) => {
    const statusBadge = !k.active ? '<span class="badge badge-neutral">' + t('apimcp_revoked_badge') + '</span>' : '';
    const scopesLabel = k.scopes && k.scopes.length ? k.scopes.join(', ') : t('apimcp_no_scope');
    const modesLabel = k.accessModes && k.accessModes.length ? k.accessModes.join(', ') : '—';
    const lastUsedLabel = k.lastUsedAt ? esc(tzDateTimeLabel(k.lastUsedAt)) : t('users_never');
    return (
      '<div class="user-row">' +
      '<div class="main">' +
      '<div class="name">' + esc(k.label) + ' ' + statusBadge + '</div>' +
      '<div class="meta">' + esc(k.tokenPrefix) + '\\u2026 \\u00b7 ' + t('apimcp_created_on') + ' ' + esc((k.createdAt || '').slice(0, 10)) + ' \\u00b7 ' + t('users_last_access') + ' ' + lastUsedLabel + '</div>' +
      '<div class="meta">' + t('apimcp_scopes_label') + ' ' + esc(scopesLabel) + ' \\u00b7 ' + t('apimcp_modes_label') + ' ' + esc(modesLabel) + '</div>' +
      '<div class="meta">' + apiKeyOwnerLabel(k) + '</div>' +
      '<div class="meta">' + apiKeyChannelsLabel(k) + '</div>' +
      '</div>' +
      '<div class="actions">' +
      '<button class="icon-btn" onclick="editApiKeyOwnerRow(\\'' + k.id + '\\')">' + chL('Compte', 'Account') + '</button>' +
      '<button class="icon-btn" onclick="editApiKeyChannelsRow(\\'' + k.id + '\\')">' + chL('Cha\\u00eenes', 'Channels') + '</button>' +
      '<button class="icon-btn" onclick="editApiKeyScopesRow(\\'' + k.id + '\\')">' + t('apimcp_edit_scopes') + '</button>' +
      '<button class="icon-btn" onclick="renewApiKeyRow(\\'' + k.id + '\\')">' + (k.active ? chL('Renouveler', 'Renew') : chL('R\u00e9activer', 'Reactivate')) + '</button>' +
      (k.active ? '<button class="icon-btn" onclick="revokeApiKeyRow(\\'' + k.id + '\\')">' + t('apimcp_revoke') + '</button>' : '') +
      '<button class="icon-btn danger" onclick="deleteApiKeyRow(\\'' + k.id + '\\', \\'' + esc(k.label) + '\\')">' + t('users_delete') + '</button>' +
      '</div>' +
      '</div>'
    );
  }).join('');
}

// 1.10.61 : renouvelle le jeton d\u2019une cl\u00e9 (m\u00eames r\u00e9glages, nouveau secret) ; sur une cl\u00e9 r\u00e9voqu\u00e9e, la r\u00e9active.
window.renewApiKeyRow = async function (id) {
  const k = apiKeysById[id];
  const revoked = k && !k.active;
  const ok = await showConfirmModal(
    revoked ? chL('R\u00e9activer cette cl\u00e9 ?', 'Reactivate this key?') : chL('Renouveler cette cl\u00e9 ?', 'Renew this key?'),
    chL('Un nouveau jeton est g\u00e9n\u00e9r\u00e9 ; l\u2019ancien cesse de fonctionner imm\u00e9diatement. Nom, scopes, modes, cha\u00eenes et compte sont conserv\u00e9s. Le nouveau jeton ne sera affich\u00e9 qu\u2019une fois : il faudra le remettre au client (un connecteur OAuth d\u00e9j\u00e0 autoris\u00e9 continue de fonctionner).',
        'A new token is generated; the old one stops working immediately. Name, scopes, modes, channels and account are kept. The new token is shown only once: hand it to the client (an already-authorised OAuth connector keeps working).'),
    revoked ? chL('R\u00e9activer', 'Reactivate') : chL('Renouveler', 'Renew'));
  if (!ok) return;
  const res = await fetch('/admin/api-keys/' + id + '/renew', { method: 'POST', headers: authHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.key) { $('apiKeyStatusLine').textContent = (data && data.error) || t('users_generic_error'); $('apiKeyStatusLine').className = 'status-line err'; return; }
  $('apiKeyStatusLine').textContent = '';
  await loadApiKeys();
  await showApiKeyModal(data.key.token);
};

window.revokeApiKeyRow = async function (id) {
  const ok = await showConfirmModal(t('apimcp_confirm_revoke_title'), t('apimcp_confirm_revoke_desc'), t('apimcp_revoke'));
  if (!ok) return;
  await fetch('/admin/api-keys/' + id + '/revoke', { method: 'POST', headers: authHeaders() });
  loadApiKeys();
};

// Edits an EXISTING key's scopes in place via PATCH
// /admin/api-keys/:id/scopes — the token itself never changes, so a
// connector already configured with it (the concrete case this was
// built for: "EPG_doc" missing monetization:read) keeps working with
// nothing to reconfigure on its end.
window.editApiKeyScopesRow = async function (id) {
  const key = apiKeysById[id];
  if (!key) return;
  const selected = await showEditScopesModal(key.label, key.scopes || [], apiKeysKnownScopes);
  if (!selected) return; // cancelled
  const res = await fetch('/admin/api-keys/' + id + '/scopes', {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ scopes: selected }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('apiKeyStatusLine').textContent = data.error || t('users_generic_error');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  $('apiKeyStatusLine').textContent = '';
  loadApiKeys();
};

window.deleteApiKeyRow = async function (id, label) {
  const ok = await showConfirmModal(t('apimcp_confirm_delete_title_prefix') + label + t('apimcp_confirm_delete_title_suffix'), t('apimcp_confirm_delete_desc'), t('users_delete'));
  if (!ok) return;
  await fetch('/admin/api-keys/' + id, { method: 'DELETE', headers: authHeaders() });
  loadApiKeys();
};

$('addApiKeyBtn').addEventListener('click', async () => {
  const label = $('newApiKeyLabel').value.trim();
  if (!label) {
    $('apiKeyStatusLine').textContent = t('users_name_required');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  const scopes = [];
  if ($('scopeChannelsRead').checked) scopes.push('channels:read');
  if ($('scopeChannelsWrite').checked) scopes.push('channels:write');
  if ($('scopeQualityRead').checked) scopes.push('quality:read');
  if ($('scopeAdLoadRead').checked) scopes.push('ad-load:read');
  if ($('scopeContentRead').checked) scopes.push('content:read');
  if ($('scopeMonetizationRead').checked) scopes.push('monetization:read');
  if (!scopes.length) {
    $('apiKeyStatusLine').textContent = t('apimcp_select_scope');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  const accessModes = [];
  if ($('modeApi').checked) accessModes.push('api');
  if ($('modeMcp').checked) accessModes.push('mcp');
  // 1.10.57 : le périmètre de cha\u00eenes se choisit explicitement \u00e0 la création (aucune valeur ouverte par défaut).
  // 1.10.58 : on choisit d'abord le compte propri\u00e9taire (le partenaire) ; la cl\u00e9 h\u00e9rite alors de ses cha\u00eenes.
  // Sans compte, le choix explicite des cha\u00eenes reste obligatoire (1.10.57).
  const pickedOwner = await showAccountModal(label, null, await fetchAccounts());
  if (!pickedOwner) return; // annul\u00e9 : aucune cl\u00e9 cr\u00e9\u00e9e
  let pickedChannels = { ids: [] };
  if (!pickedOwner.userId) {
    pickedChannels = await showChannelsModal(label, [], await fetchChannelChoices());
    if (!pickedChannels) return; // annul\u00e9 : aucune cl\u00e9 cr\u00e9\u00e9e
  }
  const res = await fetch('/admin/api-keys', {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ label, scopes, access_modes: accessModes }, pickedOwner.userId ? { user_id: pickedOwner.userId } : (pickedChannels.all ? { all_channels: true } : { channel_ids: pickedChannels.ids }))),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('apiKeyStatusLine').textContent = data.error || t('users_generic_error');
    $('apiKeyStatusLine').className = 'status-line err';
    return;
  }
  const { key } = await res.json();
  $('newApiKeyLabel').value = '';
  $('apiKeyStatusLine').textContent = '';
  await loadApiKeys();
  // The raw token only ever exists in THIS response — shown once, right now.
  await showApiKeyModal(key.token);
});

// ---------------------------------------------------------------------
// Unified access audit (/admin/api-keys/audit) — same access_channel
// filter es-adserving's own "MCP & REST API Access Audit" view offers.
// Read-only: nothing here is ever edited or deleted by hand, rows age
// out automatically via the daily retention cron (48h window, see
// models/access-audit.js).
//
// Cédric, 2026-08-25 : "il faudrait ajouter les outils de pagination
// et filtre dans l'onglet api & mcp, pour les logs." Cursor-based
// pagination (models/access-audit.js's own \`before\`, an ISO
// created_at) — a raw page number/OFFSET would silently skip or
// repeat rows on an insert-heavy, unbounded-within-48h table like
// this one if new entries land between two page loads; a cursor on
// the sort key itself can't. auditCursorStack holds the \`before\` used
// to reach the CURRENT page (undefined/omitted for page 1) — "Suivant"
// pushes the current page's last row's created_at and moves forward;
// "Précédent" pops back to the previous cursor, no separate "after"
// query needed. Any filter change resets to page 1 — mixing an old
// cursor with a new filter would silently produce a nonsensical page.
// ---------------------------------------------------------------------

let auditCursorStack = [];
let auditPageNum = 1;
let auditHasMore = false;
let auditLastEntries = [];
let auditPageSize = 25;

function currentAuditFilters() {
  return {
    channel: $('auditChannelFilter').value,
    status: $('auditStatusFilter').value,
    endpoint: $('auditEndpointFilter').value.trim(),
  };
}


// 1.10.74 — Cédric, 2026-11-23 : « il faut paginer les statistiques ! » / « je voudrais aussi un graphique qui montre le nb
// d'appels API ou MCP ». Pages de 10/25/50/100 (25 par défaut, pagination en haut et en bas) ; le graphique montre les
// appels par heure sur la fenêtre de rétention de 48 h, API et MCP empilés, avec les mêmes filtres que la liste.
async function loadAccessStats() {
  const wrap = $('auditChartWrap');
  if (!wrap) return;
  const { channel, status, endpoint } = currentAuditFilters();
  const qs = new URLSearchParams();
  if (channel) qs.set('channel', channel);
  if (status) qs.set('status', status);
  if (endpoint) qs.set('endpoint', endpoint);
  try {
    const res = await fetch('/admin/api-keys/audit/stats' + (qs.toString() ? '?' + qs.toString() : ''), { headers: authHeaders() });
    if (!res.ok) { wrap.innerHTML = ''; return; }
    wrap.innerHTML = renderAccessChart(await res.json());
  } catch (e) {
    wrap.innerHTML = '';
  }
}

function renderAccessChart(data) {
  const HOUR = 3600000;
  const END = Math.floor(Date.now() / HOUR) * HOUR;
  const hours = [];
  for (let i = 47; i >= 0; i--) hours.push(END - i * HOUR);
  const byHour = new Map();
  for (const b of data.buckets || []) {
    const key = Date.parse(b.hour);
    const cur = byHour.get(key) || { api: 0, mcp: 0, errors: 0 };
    if (b.channel === 'api') cur.api += b.calls; else if (b.channel === 'mcp') cur.mcp += b.calls;
    cur.errors += b.errors;
    byHour.set(key, cur);
  }
  const rows = hours.map((h) => Object.assign({ hour: h }, byHour.get(h) || { api: 0, mcp: 0, errors: 0 }));
  const max = Math.max(1, ...rows.map((r) => r.api + r.mcp));
  const W = 720, H = 150, padL = 34, padB = 20, padT = 8, plotW = W - padL - 6, plotH = H - padB - padT;
  const bw = plotW / rows.length;
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(t('audit_chart_title')) + '" style="display:block;">';
  const niceMax = max <= 4 ? max : Math.ceil(max / 4) * 4;
  for (let g = 0; g <= 2; g++) {
    const v = Math.round((niceMax * g) / 2);
    const y = padT + plotH - (v / niceMax) * plotH;
    svg += '<line x1="' + padL + '" x2="' + (W - 6) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="var(--line)" stroke-width="1"/>' +
      '<text x="' + (padL - 5) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="var(--gray)">' + v + '</text>';
  }
  rows.forEach((r, i) => {
    const x = padL + i * bw + 1;
    const w = Math.max(1, bw - 2);
    const hApi = (r.api / niceMax) * plotH;
    const hMcp = (r.mcp / niceMax) * plotH;
    const d = new Date(r.hour);
    const tip = d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' }) + ' ' + String(d.getHours()).padStart(2, '0') + 'h — REST API: ' + r.api + ' · MCP: ' + r.mcp + (r.errors ? ' · ' + t('audit_chart_errors') + ': ' + r.errors : '');
    svg += '<g><title>' + esc(tip) + '</title>';
    svg += '<rect x="' + x.toFixed(1) + '" y="' + (padT + plotH - hApi).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hApi.toFixed(1) + '" fill="#4C7DF0" rx="1"/>';
    svg += '<rect x="' + x.toFixed(1) + '" y="' + (padT + plotH - hApi - hMcp).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hMcp.toFixed(1) + '" fill="#FFCC00" rx="1"/>';
    svg += '<rect x="' + x.toFixed(1) + '" y="' + padT + '" width="' + w.toFixed(1) + '" height="' + plotH + '" fill="transparent"/></g>';
    if (d.getHours() % 6 === 0) {
      svg += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="9" fill="var(--gray)">' + String(d.getHours()).padStart(2, '0') + 'h</text>';
    }
  });
  svg += '</svg>';
  const tot = data.totals || { api: 0, mcp: 0, errors: 0, total: 0 };
  const legend = '<div class="audit-chart-legend">' +
    '<span><i style="background:#4C7DF0;"></i>REST API <b>' + tot.api + '</b></span>' +
    '<span><i style="background:#FFCC00;"></i>MCP <b>' + tot.mcp + '</b></span>' +
    '<span>' + esc(t('audit_chart_total')) + ' <b>' + tot.total + '</b></span>' +
    '<span' + (tot.errors ? ' style="color:var(--red);"' : '') + '>' + esc(t('audit_chart_errors')) + ' <b>' + tot.errors + '</b></span></div>';
  return '<div class="audit-chart-title">' + esc(t('audit_chart_title')) + '</div>' + legend + svg;
}

async function loadAccessAudit(direction) {
  if (direction === 'next') {
    if (!auditLastEntries.length) return;
    auditCursorStack.push(auditLastEntries[auditLastEntries.length - 1].created_at);
    auditPageNum++;
  } else if (direction === 'prev') {
    auditCursorStack.pop();
    auditPageNum = Math.max(1, auditPageNum - 1);
  } else {
    // Reset — a filter changed, or the tab/panel just opened.
    auditCursorStack = [];
    auditPageNum = 1;
  }
  const before = auditCursorStack[auditCursorStack.length - 1];

  const { channel, status, endpoint } = currentAuditFilters();
  const qs = new URLSearchParams();
  if (channel) qs.set('channel', channel);
  if (status) qs.set('status', status);
  if (endpoint) qs.set('endpoint', endpoint);
  if (before) qs.set('before', before);
  qs.set('limit', String(auditPageSize));
  if (!direction) loadAccessStats();

  const res = await fetch('/admin/api-keys/audit' + (qs.toString() ? '?' + qs.toString() : ''), { headers: authHeaders() });
  if (!res.ok) return;
  const data = await res.json();
  const entries = data.entries || [];
  auditLastEntries = entries;
  auditHasMore = Boolean(data.has_more);

  for (const suffix of ['', 'Top']) {
    $('auditPrevBtn' + suffix).disabled = auditPageNum <= 1;
    $('auditNextBtn' + suffix).disabled = !auditHasMore;
    $('auditPageInfo' + suffix).textContent = t('apimcp_page_label') + ' ' + auditPageNum;
  }

  if (!entries.length) {
    $('auditLogList').innerHTML = '<div class="empty">' + t('apimcp_no_access_48h') + '</div>';
    return;
  }
  // Cédric, 2026-08-25, sur la première tentative (colonnes
  // supplémentaires) : "c'est vraiment pas terrible: la ligen de
  // param n'est pas lisible, tronquee... inutile donc. je dois
  // pouvoir cliquer sur une ligne et avoir un affichage de tous les
  // parametres en entree et la reponse, inutile de charger la vue
  // avec plus de cologne." Retour au tableau compact d'origine (6
  // colonnes) — chaque ligne cliquable déplie une ligne de détail en
  // dessous avec TOUT (rien de tronqué, plus besoin puisque ce n'est
  // plus contraint à la largeur d'une cellule). Même motif
  // repeated-item/repeated-details déjà établi ailleurs dans l'app,
  // adapté à une structure de table (une seconde <tr> plutôt qu'un
  // second <div>, colspan pour occuper toute la largeur).
  $('auditLogList').innerHTML = '<div class="rule-table-wrap"><table class="rule-table audit-table"><thead><tr>' +
    '<th></th><th>' + t('audit_col_timestamp') + '</th><th>' + t('audit_col_channel') + '</th><th>' + t('audit_col_key') + '</th><th>' + t('audit_col_method') + '</th><th>' + t('audit_col_endpoint') + '</th><th>' + t('audit_col_status') + '</th>' +
    '</tr></thead><tbody>' +
    entries.map((e) => {
      const statusClass = e.status_code >= 400 ? 'style="color:var(--red);"' : '';
      // A 304 reusing the client's own If-None-Match as-is is the
      // legitimate, expected case — highlighted green in the detail
      // panel rather than left neutral, so a genuine mismatch (a real
      // staleness bug) visually stands out by NOT being green.
      const etagMatch = e.status_code === 304 && e.if_none_match && e.etag && e.if_none_match === e.etag;
      const detailRow = (label, value) => '<div class="audit-kv-row"><span class="audit-kv-label">' + esc(label) + '</span><span class="audit-kv-value">' + value + '</span></div>';
      let detailHtml = '<div class="audit-detail">';
      detailHtml += '<div class="audit-detail-section">' + t('audit_section_request') + '</div>';
      detailHtml += detailRow(t('audit_col_method'), esc(e.method));
      detailHtml += detailRow(t('audit_col_endpoint'), esc(e.endpoint));
      detailHtml += detailRow(t('audit_field_params'), e.query_string ? esc(e.query_string) : '<span class="hint">' + t('audit_none') + '</span>');
      detailHtml += detailRow('If-None-Match', e.if_none_match ? esc(e.if_none_match.replace(/^"|"$/g, '')) : '<span class="hint">' + t('audit_absent') + '</span>');
      detailHtml += '<div class="audit-detail-section">' + t('audit_section_response') + '</div>';
      detailHtml += detailRow(t('audit_col_status'), esc(String(e.status_code)));
      detailHtml += detailRow('ETag', e.etag ? '<span' + (etagMatch ? ' style="color:var(--green);"' : '') + '>' + esc(e.etag.replace(/^"|"$/g, '')) + (etagMatch ? ' \u2713 ' + t('audit_etag_match_suffix') : '') + '</span>' : '<span class="hint">' + t('audit_absent') + '</span>');
      detailHtml += detailRow(t('audit_field_results'), e.result_count != null ? esc(String(e.result_count)) : '<span class="hint">\u2014</span>');
      detailHtml += '</div>';

      return '<tr class="audit-row">' +
        '<td class="audit-row-chevron">\u2304</td>' +
        '<td>' + esc(e.created_at ? tzDateTimeLabel(e.created_at) : '') + '</td>' +
        '<td>' + esc(e.access_channel) + '</td>' +
        '<td>' + esc(e.key_label || e.key_id || '\u2014') + '</td>' +
        '<td>' + esc(e.method) + '</td>' +
        '<td>' + esc(e.endpoint) + '</td>' +
        '<td ' + statusClass + '>' + esc(String(e.status_code)) + '</td>' +
        '</tr>' +
        '<tr class="audit-detail-row hidden"><td colspan="7">' + detailHtml + '</td></tr>';
    }).join('') +
    '</tbody></table></div>';
}

// Délégué sur le conteneur plutôt qu'un listener par ligne — le
// tableau est reconstruit à chaque rafraîchissement/changement de
// filtre, un seul attachement suffit et survit à ces reconstructions.
$('auditLogList').addEventListener('click', (evt) => {
  const row = evt.target.closest('.audit-row');
  if (!row) return;
  const detail = row.nextElementSibling;
  if (!detail || !detail.classList.contains('audit-detail-row')) return;
  const opening = detail.classList.contains('hidden');
  detail.classList.toggle('hidden', !opening);
  const chevron = row.querySelector('.audit-row-chevron');
  if (chevron) chevron.textContent = opening ? '\u2303' : '\u2304';
});

$('auditRefreshBtn').addEventListener('click', () => loadAccessAudit());
$('auditChannelFilter').addEventListener('change', () => loadAccessAudit());
$('auditStatusFilter').addEventListener('change', () => loadAccessAudit());
// Debounced — a free-text field firing a real fetch on every
// keystroke would spam the endpoint while someone is mid-typing.
$('auditEndpointFilter').addEventListener('input', debounce(() => loadAccessAudit(), 400));
$('auditPrevBtn').addEventListener('click', () => loadAccessAudit('prev'));
$('auditPrevBtnTop').addEventListener('click', () => loadAccessAudit('prev'));
$('auditNextBtnTop').addEventListener('click', () => loadAccessAudit('next'));
$('auditPageSize').addEventListener('change', () => { auditPageSize = Number($('auditPageSize').value) || 25; loadAccessAudit(); });
$('auditNextBtn').addEventListener('click', () => loadAccessAudit('next'));

// Generic "Copier" wiring for the API Reference URL boxes (Base URL,
// OpenAPI spec, MCP endpoint) — one delegated setup rather than three
// separate near-identical listeners, so a fourth box later (if this
// API ever grows another canonical URL worth copying) only needs the
// matching data-copy-target attribute in the markup, no new JS.
document.querySelectorAll('[data-copy-target]').forEach((btn) => {
  const originalLabel = btn.textContent;
  btn.addEventListener('click', async () => {
    const targetEl = document.getElementById(btn.dataset.copyTarget);
    if (!targetEl) return;
    try {
      await navigator.clipboard.writeText(targetEl.textContent);
      btn.textContent = t('apimcp_copied');
    } catch {
      btn.textContent = t('apimcp_copy_error');
    }
    setTimeout(() => { btn.textContent = originalLabel; }, 1500);
  });
});
`;
