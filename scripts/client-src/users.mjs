// Source du module client users.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// users.js — the only fragment with nested single-quoted JS inside
// onclick="..." attributes, which is exactly what bit us by hand.
// Written here as completely natural JS (real quotes, no manual
// backslash-doubling anywhere) — JSON.stringify below produces the
// correctly-escaped module file automatically.
// ---------------------------------------------------------------------
export const file = "users.js";
export const exportName = "USERS_JS";
export const header =
  '// users.js (client) — user management, master key only. Called by\n' +
  '// auth.js\'s enterWithKey() when the session is master.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs — edit the\n' +
  '// source string there and regenerate, rather than hand-editing the\n' +
  '// escaped output below.';

export const source = `
// Channels known to the master key (unfiltered — /sources never
// restricts a master session, see resolveAuth in models/users.js) —
// fetched once per loadUsers() call, reused by every user row's
// access panel so each checkbox list doesn't need its own fetch.
let knownChannelsForAccessPanel = [];

// Libell\u00e9 FR/EN local (m\u00eame d\u00e9finition que dans api-mcp.js : les deux modules partagent la page, chacun reste autonome).
function chL(fr, en) { return getLocale() === 'en' ? en : fr; }

// 1.10.60 : un compte = des droits d\u2019acc\u00e8s (web, api, mcp) + un p\u00e9rim\u00e8tre de cha\u00eenes. M\u00eame lecture que models/users.js accountAccess.
function accountRights(u) {
  const a = u && u.access && typeof u.access === 'object' ? u.access : {};
  return { web: a.web !== undefined ? !!a.web : (u.webAccess !== false && u.kind !== 'partner'), api: !!a.api, mcp: !!a.mcp };
}

let usersById = {};

async function loadUsers() {
  if ($('newUserWebLabel')) $('newUserWebLabel').textContent = chL('Web (connexion \u00e0 l\u2019application)', 'Web (sign in to the app)');
  const res = await fetch('/admin/users', { headers: authHeaders() });
  if (!res.ok) return;
  const { users } = await res.json();
  usersById = Object.fromEntries(users.map((x) => [x.id, x]));
  $('userCount').textContent = users.length + ' ' + (users.length === 1 ? t('users_singular') : t('users_plural'));
  if (!users.length) {
    $('userList').innerHTML = '<div class="empty">' + t('users_empty') + '</div>';
    return;
  }

  const sourcesRes = await fetch('/sources', { headers: authHeaders() });
  const sourcesData = sourcesRes.ok ? await sourcesRes.json() : { sources: [] };
  knownChannelsForAccessPanel = (sourcesData.sources || []).filter((s) => s.channelId);

  // 1.10.58 : nombre de cl\u00e9s API/MCP rattach\u00e9es \u00e0 chaque compte (lecture ma\u00eetre ; absent = 0).
  let keysByUser = {};
  try {
    const kres = await fetch('/admin/api-keys', { headers: authHeaders() });
    if (kres.ok) {
      const kdata = await kres.json();
      (kdata.keys || []).forEach((k) => { if (k.userId && k.active !== false) keysByUser[k.userId] = (keysByUser[k.userId] || 0) + 1; });
    }
  } catch (e) { /* informatif seulement */ }

  $('userList').innerHTML = users.map((u) => {
    const acc = accountRights(u);
    const isPartner = !acc.web; // sans accès web : ni jeton, ni mot de passe, ni « se connecter en tant que »
    const rightsLabel = chL('Droits : ', 'Rights: ') + ([acc.web ? 'Web' : null, acc.api ? 'API' : null, acc.mcp ? 'MCP' : null].filter(Boolean).join(' \u00b7 ') || chL('aucun', 'none'));
    const keysCount = keysByUser[u.id] || 0;
    const keysLabel = keysCount + ' ' + (getLocale() === 'en' ? (keysCount === 1 ? 'API/MCP key' : 'API/MCP keys') : (keysCount === 1 ? 'cl\u00e9 API/MCP' : 'cl\u00e9s API/MCP'));
    const accessLabel = u.channelIds == null
      ? t('users_all_channels')
      : (u.channelIds.length ? u.channelIds.length + ' ' + t('users_channels_authorized') : t('users_no_channels_authorized'));
    const addLabel = (u.canAddChannels === false ? t('users_cannot_add') : t('users_can_add')) + (u.isAdmin === true ? ' \u00b7 ' + t('users_admin_badge') : '');
    // Cédric, 2026-09-04: "dans la liste qui decrit un user, il
    // serait bien d'ajouter l'infomration de sur combien de chaines
    // il a mis un email alerte." u.epgAlertChannelIds || [] (never a
    // plain read) — same reasoning already applied to
    // renderEpgAlertChannelList's own identical fallback: a real user
    // created before this field existed (1.9.19) has it as undefined
    // in KV, not an empty array, and a missing field must never throw
    // here. Genuinely 0 gets its own distinct real text, same pattern
    // as accessLabel's own "no channels" case just above, rather than
    // a bare "0 chaînes en alerte EPG" that reads oddly at zero.
    const epgAlertCount = (u.epgAlertChannelIds || []).length;
    const epgAlertLabel = epgAlertCount ? epgAlertCount + ' ' + t('users_epg_alert_channels') : t('users_epg_alert_none');
    // Cédric, 2026-09-04: "il faut que l'utilisateur entre son email
    // et son mot de passe, pas uniquement une clé comme maintenant,
    // c'est pas tres secure." Both purely informational for the
    // master reading this list — passwordSet reflects whatever
    // routes/auth.js's own handleSetPassword last wrote server-side,
    // never computed/guessed here; the send-link button below is
    // disabled (not hidden) for a user with no email on file, same
    // reasoning as routes/auth.js's own handleSendPasswordSetup
    // rejecting that exact case server-side — a disabled button with
    // an explanatory title makes the real reason visible rather than
    // a silently-vanished action someone might otherwise wonder about.
    const passwordSetBadge = u.passwordHash
      ? '<span class="badge badge-ok">' + t('users_password_set') + '</span>'
      : '<span class="badge badge-neutral">' + t('users_password_not_set') + '</span>';
    return (
      '<div class="user-row">' +
      '<div class="main">' +
      '<div class="name">' + esc(u.name) + ' ' + (u.active ? '' : '<span class="badge badge-neutral">' + t('users_inactive_badge') + '</span>') + ' ' + (isPartner ? '' : passwordSetBadge) + '</div>' +
      '<div class="meta">' + esc(u.email || t('users_no_email')) + ' \u00b7 ' + t('users_last_access') + ' ' + (u.lastUsedAt ? esc(tzDateTimeLabel(u.lastUsedAt)) : t('users_never')) + '</div>' +
      '<div class="meta"><strong>' + esc(rightsLabel) + '</strong> \u00b7 ' + esc(accessLabel) + (isPartner ? '' : ' \u00b7 ' + esc(addLabel) + ' \u00b7 ' + esc(epgAlertLabel)) + ' \u00b7 ' + esc(keysLabel) + '</div>' +
      '</div>' +
      '<div class="actions">' +
      '<button class="icon-btn" onclick="toggleEditPanel(\\'' + u.id + '\\')">' + t('users_edit') + '</button>' +
      '<button class="icon-btn" onclick="toggleAccessPanel(\\'' + u.id + '\\')">' + t('users_manage_access') + '</button>' +
      (isPartner ? '' : '<button class="icon-btn" onclick="setUserPasswordRow(\\'' + u.id + '\\')">' + chL(u.passwordHash ? 'Changer le mot de passe' : 'D\u00e9finir le mot de passe', u.passwordHash ? 'Change password' : 'Set password') + '</button>') +
      (isPartner ? '' : '<button class="icon-btn" ' + (u.active ? '' : 'disabled') + ' onclick="impersonateUser(\\'' + u.id + '\\', \\'' + esc(u.name) + '\\', this)">' + t('users_impersonate') + '</button>') +
      '<button class="icon-btn" onclick="toggleUserActive(\\'' + u.id + '\\', ' + !u.active + ')">' + (u.active ? t('users_deactivate') : t('users_reactivate')) + '</button>' +
      '<button class="icon-btn danger" onclick="deleteUserRow(\\'' + u.id + '\\', \\'' + esc(u.name) + '\\')">' + t('users_delete') + '</button>' +
      '</div>' +
      // Cédric, 2026-09-04: "l'envoi de lien ne marche pas" — turned
      // out to actually work (the email arrived, just after a real
      // SMTP delivery delay), but "le bouton ne réagit pas du tout"
      // was itself a real, separate finding: the previous feedback
      // (the button's own text, changed for exactly 3 seconds via
      // setTimeout) was genuinely easy to miss entirely if the person
      // wasn't looking at that precise button at that precise moment.
      // A real, persistent status line instead — stays visible until
      // the next real click, not a fixed timeout.
      '<span class="status-line" id="setupStatus-' + u.id + '"></span>' +
      // Cédric, 2026-09-04: "je n'ai aucun moyen dans l'interface
      // admin user de changer l'email ou le nom d'un utilisateur." Le
      // vrai serveur (updateUser, models/users.js) sait déjà gérer
      // patch.name/patch.email depuis le tout début — y compris le
      // vrai conflit d'email (routes/users.js répond déjà 409) —
      // c'était donc purement un manque d'UI, jamais un manque
      // côté serveur. Panneau séparé du access-panel juste en
      // dessous, plutôt que d'y ajouter ces deux champs — édite deux
      // choses conceptuellement différentes (l'identité de la
      // personne vs ses droits), chacun son propre bouton
      // Enregistrer, même raisonnement déjà appliqué à
      // renderEpgAlertChannelList (voir son propre commentaire plus bas).
      '<div class="access-panel hidden" id="editPanel-' + u.id + '">' +
        '<div class="field"><label>' + t('users_edit_name_label') + '</label><input type="text" id="editName-' + u.id + '" value="' + esc(u.name) + '"></div>' +
        '<div class="field"><label>' + t('users_edit_email_label') + '</label><input type="email" id="editEmail-' + u.id + '" value="' + esc(u.email || '') + '"></div>' +
        '<div class="field"><label>' + chL('Droits d\u2019acc\u00e8s', 'Access rights') + '</label><div class="api-key-scopes-row">' +
          '<label><input type="checkbox" id="editWeb-' + u.id + '" ' + (acc.web ? 'checked' : '') + '> Web</label>' +
          '<label><input type="checkbox" id="editApi-' + u.id + '" ' + (acc.api ? 'checked' : '') + '> API</label>' +
          '<label><input type="checkbox" id="editMcp-' + u.id + '" ' + (acc.mcp ? 'checked' : '') + '> MCP</label></div></div>' +
        '<button class="btn btn-gold" style="margin-top:8px;" onclick="saveEditPanel(\\'' + u.id + '\\')">' + t('users_save_edit') + '</button>' +
        '<span class="status-line" id="editStatus-' + u.id + '"></span>' +
      '</div>' +
      '<div class="access-panel hidden" id="accessPanel-' + u.id + '">' +
        '<label class="access-panel-row"><input type="checkbox" id="isAdmin-' + u.id + '" ' + (u.isAdmin === true ? 'checked' : '') + '> ' + t('users_is_admin_checkbox') + '</label>' +
        '<label class="access-panel-row"><input type="checkbox" id="canAdd-' + u.id + '" ' + (u.canAddChannels !== false ? 'checked' : '') + '> ' + t('users_can_add_checkbox') + '</label>' +
        '<label class="access-panel-row"><input type="checkbox" id="allChannels-' + u.id + '" onchange="toggleAllChannelsCheckbox(\\'' + u.id + '\\')" ' + (u.channelIds == null ? 'checked' : '') + '> ' + t('users_sees_all_channels') + '</label>' +
        '<div class="access-channel-list" id="channelList-' + u.id + '" style="' + (u.channelIds == null ? 'display:none;' : '') + '">' +
          (knownChannelsForAccessPanel.length
            ? knownChannelsForAccessPanel.map((c) => (
                '<label class="access-channel-item"><input type="checkbox" class="chan-checkbox-' + u.id + '" value="' + esc(c.channelId) + '" ' + (u.channelIds && u.channelIds.includes(c.channelId) ? 'checked' : '') + '> ' + esc(c.name) + '</label>'
              )).join('')
            : '<p class="hint" style="margin:4px 0;">' + t('users_no_channels_yet') + '</p>') +
        '</div>' +
        '<button class="btn btn-gold" style="margin-top:8px;" onclick="saveAccessPanel(\\'' + u.id + '\\')">' + t('users_save_access') + '</button>' +
        '<span class="status-line" id="accessStatus-' + u.id + '"></span>' +
        '<hr style="margin:14px 0; border:none; border-top:1px solid var(--line);">' +
        '<div class="access-panel-row" style="font-weight:600;">' + t('users_epg_alerts_title') + '</div>' +
        '<p class="hint" style="margin:2px 0 8px;">' + t('users_epg_alerts_hint') + '</p>' +
        renderEpgAlertChannelList(u) +
        '<button class="btn btn-gold" style="margin-top:8px;" onclick="saveEpgAlertPanel(\\'' + u.id + '\\')">' + t('users_save_alerts') + '</button>' +
        '<span class="status-line" id="alertStatus-' + u.id + '"></span>' +
      '</div>' +
      '</div>'
    );
  }).join('');
}

// Cédric, 2026-09-04: "cette fonction doit etre attachée aussi aux
// user, l'idée c'est d'activer par user par chaine accessibles pour
// lui, si il recoit un email ou pas." Only ever lists channels this
// user can ALREADY see (their own real channelIds, not the full
// knownChannelsForAccessPanel) — no point offering an alert toggle
// for a channel this user isn't otherwise allowed to view, and
// lib/epg-runway-alert.js's own server-side check re-intersects both
// anyway, so this is a UI-level courtesy, not the real security
// boundary itself. Deliberately reflects the user's own CURRENTLY
// SAVED channelIds, not whatever's mid-edit in the access panel above
// it in the same form — keeping the two panels independent avoids a
// much fussier "live-recompute this list as those checkboxes change"
// interaction for a real edge case (narrowing access and adding an
// alert for a newly-narrowed channel in the very same save) that's
// simple enough to just do as two separate saves instead.
function renderEpgAlertChannelList(u) {
  const accessible = u.channelIds == null
    ? knownChannelsForAccessPanel
    : knownChannelsForAccessPanel.filter((c) => u.channelIds.includes(c.channelId));
  if (!accessible.length) {
    return '<p class="hint" style="margin:4px 0;">' + t('users_no_channels_for_alerts') + '</p>';
  }
  const optedIn = u.epgAlertChannelIds || [];
  return '<div class="access-channel-list" id="alertList-' + u.id + '">' +
    accessible.map((c) => (
      '<label class="access-channel-item"><input type="checkbox" class="alert-checkbox-' + u.id + '" value="' + esc(c.channelId) + '" ' + (optedIn.includes(c.channelId) ? 'checked' : '') + '> ' + esc(c.name) + '</label>'
    )).join('') +
    '</div>';
}

window.saveEpgAlertPanel = async function (id) {
  const epgAlertChannelIds = Array.from(document.querySelectorAll('.alert-checkbox-' + id + ':checked')).map((el) => el.value);
  const statusEl = document.getElementById('alertStatus-' + id);
  statusEl.textContent = t('users_saving');
  statusEl.className = 'status-line';
  const res = await fetch('/admin/users/' + id, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ epgAlertChannelIds }),
  });
  if (!res.ok) {
    statusEl.textContent = t('users_save_error');
    statusEl.className = 'status-line err';
    return;
  }
  statusEl.textContent = t('users_saved');
  statusEl.className = 'status-line';
  await loadUsers();
};

window.toggleAccessPanel = function (id) {
  const panel = document.getElementById('accessPanel-' + id);
  if (panel) panel.classList.toggle('hidden');
};

// Cédric, 2026-09-04: "je n'ai aucun moyen dans l'interface admin
// user de changer l'email ou le nom d'un utilisateur." Shows the
// real server-side error message when available (a genuine email
// conflict, routes/users.js's own 409 — see updateUser's own comment,
// models/users.js) rather than a generic one — unlike
// saveAccessPanel's own error handling just above, where every real
// failure mode is the same underlying KV issue and a specific
// message wouldn't add anything a person could actually act on.
window.toggleEditPanel = function (id) {
  const panel = document.getElementById('editPanel-' + id);
  if (panel) panel.classList.toggle('hidden');
};

window.saveEditPanel = async function (id) {
  const name = document.getElementById('editName-' + id).value.trim();
  const email = document.getElementById('editEmail-' + id).value.trim();
  const statusEl = document.getElementById('editStatus-' + id);
  if (!name) {
    statusEl.textContent = t('users_name_required');
    statusEl.className = 'status-line err';
    return;
  }
  statusEl.textContent = t('users_saving');
  statusEl.className = 'status-line';
  const res = await fetch('/admin/users/' + id, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, access: { web: $('editWeb-' + id).checked, api: $('editApi-' + id).checked, mcp: $('editMcp-' + id).checked } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    statusEl.textContent = data.error || t('users_save_error');
    statusEl.className = 'status-line err';
    return;
  }
  statusEl.textContent = t('users_saved');
  statusEl.className = 'status-line';
  await loadUsers();
};

window.toggleAllChannelsCheckbox = function (id) {
  const allChecked = document.getElementById('allChannels-' + id).checked;
  const list = document.getElementById('channelList-' + id);
  if (list) list.style.display = allChecked ? 'none' : '';
};

window.saveAccessPanel = async function (id) {
  const canAddChannels = document.getElementById('canAdd-' + id).checked;
  const isAdmin = document.getElementById('isAdmin-' + id).checked;
  const allChannels = document.getElementById('allChannels-' + id).checked;
  const channelIds = allChannels ? null : Array.from(document.querySelectorAll('.chan-checkbox-' + id + ':checked')).map((el) => el.value);
  const statusEl = document.getElementById('accessStatus-' + id);
  statusEl.textContent = t('users_saving');
  statusEl.className = 'status-line';
  const res = await fetch('/admin/users/' + id, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ canAddChannels, channelIds, isAdmin }),
  });
  if (!res.ok) {
    statusEl.textContent = t('users_save_error');
    statusEl.className = 'status-line err';
    return;
  }
  await loadUsers();
};

window.copyUserToken = async function (id) {
  const res = await fetch('/admin/users', { headers: authHeaders() });
  const { users } = await res.json();
  const u = users.find((x) => x.id === id);
  if (!u) return;
  try { await navigator.clipboard.writeText(u.token); } catch {}
};

window.toggleUserActive = async function (id, makeActive) {
  await fetch('/admin/users/' + id, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: makeActive }),
  });
  loadUsers();
};

// Cédric, 2026-09-04: "il faut que l'utilisateur entre son email et
// son mot de passe, pas uniquement une clé comme maintenant, c'est
// pas tres secure." Works identically whether this user has never
// set a password at all, or already has one and needs a reset — the
// server (routes/auth.js's own handleSendPasswordSetup) always
// invalidates any previous still-live link in favor of a fresh one.
// Temporary button-text feedback rather than a separate status line
// (this row has none dedicated to this one action) — same pattern
// already established for refreshChannel's own button (client/channels.js).
window.sendPasswordSetup = async function (id, btn) {
  const statusEl = document.getElementById('setupStatus-' + id);
  btn.disabled = true;
  statusEl.textContent = t('users_sending');
  statusEl.className = 'status-line';
  try {
    const res = await fetch('/admin/users/' + id + '/send-password-setup', {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    statusEl.textContent = res.ok ? t('users_setup_sent') : (data.error || t('users_generic_error'));
    statusEl.className = res.ok ? 'status-line' : 'status-line err';
  } catch {
    statusEl.textContent = t('adload_generic_network_error');
    statusEl.className = 'status-line err';
  }
  btn.disabled = false;
};

// « Se connecter en tant que » : la clé maître reste en sessionStorage (cet onglet seulement)
// pour pouvoir revenir ; la page est rechargée avec le jeton temporaire de l'utilisateur pour
// repartir d'un état propre, exactement comme à la déconnexion.
window.impersonateUser = async function (id, name, btn) {
  if (!confirm(t('users_impersonate_confirm').replace('{name}', name))) return;
  const statusEl = document.getElementById('setupStatus-' + id);
  btn.disabled = true;
  try {
    const res = await fetch('/admin/users/' + id + '/impersonate', { method: 'POST', headers: authHeaders() });
    const data = await res.json();
    if (!res.ok || !data.token) {
      statusEl.textContent = data.error || t('users_generic_error');
      statusEl.className = 'status-line err';
      btn.disabled = false;
      return;
    }
    try { sessionStorage.setItem(IMPERSONATION_BACKUP_KEY, CURRENT_KEY); } catch { /* storage unavailable */ }
    localStorage.setItem(STORAGE_KEY, data.token);
    location.reload();
  } catch {
    statusEl.textContent = t('adload_generic_network_error');
    statusEl.className = 'status-line err';
    btn.disabled = false;
  }
};

window.regenerateUserToken = async function (id) {
  if (!confirm(t('users_confirm_regenerate'))) return;
  await fetch('/admin/users/' + id, {
    method: 'PATCH',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ regenerateToken: true }),
  });
  loadUsers();
};

window.deleteUserRow = async function (id, name) {
  if (!confirm(t('users_confirm_delete_prefix') + name + t('users_confirm_delete_suffix'))) return;
  await fetch('/admin/users/' + id, { method: 'DELETE', headers: authHeaders() });
  loadUsers();
};

// 1.10.62 : mot de passe simple. L'admin le saisit ou le fait g\u00e9n\u00e9rer ; il est affich\u00e9 une fois pour \u00eatre transmis.
function showPasswordModal(name, email, preset) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box" role="dialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(chL('Mot de passe de ', 'Password for ')) + esc(name) + '</h3>' +
        '<p class="modal-message">' + esc(chL('Identifiant de connexion : ', 'Login: ')) + '<strong>' + esc(email) + '</strong><br>' +
          esc(chL('Saisis un mot de passe (8 caract\u00e8res minimum) ou laisse vide pour en g\u00e9n\u00e9rer un. Il n\u2019est affich\u00e9 qu\u2019une fois : transmets-le \u00e0 la personne.', 'Type a password (8 characters minimum) or leave empty to generate one. It is shown only once: hand it to the person.')) + '</p>' +
        '<input type="text" id="pwModalInput" autocomplete="off" value="' + esc(preset || '') + '" placeholder="' + esc(chL('(vide = g\u00e9n\u00e9rer)', '(empty = generate)')) + '" style="width:100%;">' +
        '<p class="hint" id="pwModalMsg" style="margin-top:8px;"></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="pwModalCancel">' + esc(chL('Annuler', 'Cancel')) + '</button>' +
          '<button type="button" class="btn btn-ghost" id="pwModalCopy" style="display:none;">' + esc(chL('Copier', 'Copy')) + '</button>' +
          '<button type="button" class="btn btn-gold" id="pwModalSave">' + esc(chL('Enregistrer', 'Save')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    const input = overlay.querySelector('#pwModalInput');
    const msg = overlay.querySelector('#pwModalMsg');
    const saveBtn = overlay.querySelector('#pwModalSave');
    function close(v) { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(v); }
    function onKey(e) { if (e.key === 'Escape') close(null); }
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#pwModalCancel').addEventListener('click', () => close(null));
    let done = null;
    overlay.querySelector('#pwModalCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(done); msg.textContent = chL('Copi\u00e9.', 'Copied.'); } catch { msg.textContent = chL('Copie impossible : s\u00e9lectionne le texte.', 'Copy unavailable: select the text.'); }
    });
    saveBtn.addEventListener('click', async () => {
      if (done) { close(done); return; }
      const res = await fetch(window.__pwModalUrl, { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value.trim() }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.password) { msg.textContent = data.error || t('users_generic_error'); return; }
      done = data.password;
      input.value = done; input.readOnly = true; input.select();
      msg.textContent = chL('Enregistr\u00e9. Copie-le maintenant : il ne sera plus affich\u00e9.', 'Saved. Copy it now: it will not be shown again.');
      overlay.querySelector('#pwModalCopy').style.display = '';
      saveBtn.textContent = chL('Fermer', 'Close');
      overlay.querySelector('#pwModalCancel').style.display = 'none';
    });
    input.focus();
  });
}

window.setUserPasswordRow = async function (id, fallbackUser) {
  const u = usersById[id] || fallbackUser;
  if (!u) return;
  if (!u.email) { $('userStatusLine').textContent = chL('Renseigne d\u2019abord l\u2019email (Modifier) : il sert d\u2019identifiant.', 'Add the email first (Edit): it is the login.'); $('userStatusLine').className = 'status-line err'; return; }
  window.__pwModalUrl = '/admin/users/' + id + '/password';
  await showPasswordModal(u.name, u.email, '');
  loadUsers();
};

$('addUserBtn').addEventListener('click', async () => {
  const name = $('newUserName').value.trim();
  if (!name) {
    $('userStatusLine').textContent = t('users_name_required');
    $('userStatusLine').className = 'status-line err';
    return;
  }
  const email = $('newUserEmail').value.trim();
  if ($('newUserWeb').checked && !email) {
    $('userStatusLine').textContent = chL('L\u2019acc\u00e8s Web demande un email (c\u2019est l\u2019identifiant de connexion).', 'Web access needs an email (it is the login).');
    $('userStatusLine').className = 'status-line err';
    return;
  }
  const res = await fetch('/admin/users', {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, access: { web: $('newUserWeb').checked, api: $('newUserApi').checked, mcp: $('newUserMcp').checked } }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('userStatusLine').textContent = data.error || t('users_generic_error');
    $('userStatusLine').className = 'status-line err';
    return;
  }
  const createdData = await res.json().catch(() => ({}));
  const createdUser = createdData.user;
  const wantsWeb = $('newUserWeb').checked;
  $('newUserName').value = '';
  $('newUserEmail').value = '';
  $('newUserWeb').checked = true; $('newUserApi').checked = false; $('newUserMcp').checked = false;
  $('userStatusLine').textContent = '';
  await loadUsers();
  // Accès Web : on enchaîne directement sur le mot de passe (saisi ou généré), sans étape de plus.
  if (wantsWeb && createdUser && createdUser.id) await window.setUserPasswordRow(createdUser.id, createdUser);
});

`;
