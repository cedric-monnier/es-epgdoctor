import { writeFileSync } from 'fs';

function writeModule(path, exportName, content, header) {
  const out = header + '\nexport const ' + exportName + ' = ' + JSON.stringify(content) + ';\n';
  writeFileSync(path, out);
  console.log('wrote', path, '(' + content.length + ' chars)');
}

// ---------------------------------------------------------------------
// users.js — the only fragment with nested single-quoted JS inside
// onclick="..." attributes, which is exactly what bit us by hand.
// Written here as completely natural JS (real quotes, no manual
// backslash-doubling anywhere) — JSON.stringify below produces the
// correctly-escaped module file automatically.
// ---------------------------------------------------------------------
const usersJs = `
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

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/users.js',
  'USERS_JS',
  usersJs,
  '// users.js (client) — user management, master key only. Called by\n' +
  '// auth.js\'s enterWithKey() when the session is master.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs — edit the\n' +
  '// source string there and regenerate, rather than hand-editing the\n' +
  '// escaped output below.'
);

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
const apiMcpJs = `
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

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/api-mcp.js',
  'API_MCP_JS',
  apiMcpJs,
  '// api-mcp.js (client) — partner API key management + unified access\n' +
  '// audit, master key only. Called by auth.js\'s enterWithKey() when the\n' +
  '// session is master.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs — edit the\n' +
  '// source string there and regenerate, rather than hand-editing the\n' +
  '// escaped output below.'
);

// ---------------------------------------------------------------------
// sources.js (client) — saved EPG source select + delete.
// ---------------------------------------------------------------------
const sourcesJs = `
let sourcesAll = [];

async function loadSources() {
  try {
    const res = await fetch('/sources', { headers: authHeaders() });
    if (!res.ok) return;
    const { sources } = await res.json();
    sourcesAll = sources;
  } catch {
    return;
  }

  const select = $('epgSourceSelect');
  const current = select.value;
  select.innerHTML = '<option value="">' + t('src_new_link_option') + '</option>' + sourcesAll.map((s) => (
    '<option value="' + esc(s.url) + '">' + esc(s.name) + (s.provider ? ' — ' + esc(s.provider) : '') + '</option>'
  )).join('');
  // Keep the current selection if it still exists after the refresh
  // (e.g. right after auto-saving the URL just analyzed).
  if (sourcesAll.some((s) => s.url === current)) select.value = current;

  // Sélecteur de plateformes : cases à cocher pour celles déjà utilisées par au moins une chaîne.
  renderPlatformPicker();

  renderChannelGrid(sourcesAll);
}

// Plateformes de distribution connues (union des chaînes), triées, doublons de casse écartés.
function allDistributionPlatforms(sources) {
  const seen = new Map();
  for (const s of sources || []) {
    for (const p of (s.distributionPlatforms || [])) {
      const k = String(p).toLowerCase();
      if (!seen.has(k)) seen.set(k, p);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

// Plateformes cochées pour la chaîne en cours d'édition (cases à cocher : plusieurs possibles).
let platformSel = [];
function renderPlatformPicker() {
  const box = $('sourcePlatformPicker');
  if (!box) return;
  const all = allDistributionPlatforms(sourcesAll);
  for (const p of platformSel) if (!all.some((x) => x.toLowerCase() === p.toLowerCase())) all.push(p);
  all.sort((a, b) => a.localeCompare(b));
  const on = (p) => platformSel.some((x) => x.toLowerCase() === p.toLowerCase());
  box.innerHTML = all.map((p) => '<label class="platform-chip' + (on(p) ? ' on' : '') + '"><input type="checkbox" data-platform="' + esc(p) + '"' + (on(p) ? ' checked' : '') + '> ' + esc(p) + '</label>').join('');
  const hidden = $('sourcePlatforms');
  if (hidden) hidden.value = platformSel.join(', ');
}
function addPlatformsFromInput() {
  const input = $('sourcePlatformNew');
  if (!input) return;
  for (const p of String(input.value || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!platformSel.some((x) => x.toLowerCase() === p.toLowerCase())) platformSel.push(p);
  }
  input.value = '';
  renderPlatformPicker();
}
(function bindPlatformPicker() {
  const box = $('sourcePlatformPicker');
  if (box && typeof box.addEventListener === 'function') {
    box.addEventListener('change', (e) => {
      const cb = e.target;
      const name = cb && cb.dataset && cb.dataset.platform;
      if (!name) return;
      platformSel = platformSel.filter((x) => x.toLowerCase() !== name.toLowerCase());
      if (cb.checked) platformSel.push(name);
      renderPlatformPicker();
    });
  }
  const addBtn = $('addPlatformBtn');
  if (addBtn && typeof addBtn.addEventListener === 'function') addBtn.addEventListener('click', addPlatformsFromInput);
  const input = $('sourcePlatformNew');
  if (input && typeof input.addEventListener === 'function') input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addPlatformsFromInput(); } });
})();

function updateSourceFieldsVisibility() {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  $('deleteSourceBtn').classList.toggle('hidden', !url || !IS_ADMIN);
  $('sourceLogoField').classList.toggle('hidden', !url || !IS_ADMIN);
  $('sourcePlayerUrlField').classList.toggle('hidden', !url || !IS_ADMIN);
  $('sourceBroadpeakField').classList.toggle('hidden', !url || !IS_ADMIN);
  $('sourcePlatformsField').classList.toggle('hidden', !url || !IS_ADMIN);
  if (source) { platformSel = (source.distributionPlatforms || []).slice(); renderPlatformPicker(); }
  $('sourceOkastFastField').classList.toggle('hidden', !url || !IS_ADMIN);
  if (source) $('sourceOkastFastUuid').value = source.okastFastChannelUuid || '';
  // La clé API n'est jamais relue du serveur : seul l'indicateur okastApiKeySet l'est.
  $('sourceOkastApiKey').value = '';
  $('sourceOkastApiKey').placeholder = source && source.okastApiKeySet ? t('check_okast_key_set') + (source.okastApiKeyHint ? ' \u2014 ' + source.okastApiKeyHint : '') : t('check_okast_key_placeholder');
  $('okastFastStatus').textContent = '';
  $('removeOkastKeyBtn').classList.toggle('hidden', !(source && source.okastApiKeySet));
  if (source) $('sourceLogoUrl').value = source.logoUrl || '';
  if (source) $('sourcePlayerUrl').value = source.playerUrl || '';
  // source.broadpeakServices is already normalized server-side
  // (models/sources.js's getSourceBroadpeakServices, applied by
  // GET /sources) — the legacy single-broadpeakServiceId fallback is
  // never re-implemented here.
  renderBroadpeakRows(source ? (source.broadpeakServices || []) : []);
}

// Cédric, 2026-09-25: "chaque chaine avec BPK est donc distribuable sur
// plusieurs plateformes. j'ai des codes service ID differents dans ce
// cas la" (Rakuten TV, Xiaomi TV+, TCL, Plex...) — replaces the old
// single serviceId input with a real multi-row editor, one row per
// distribution platform this channel's Broadpeak SSAI access covers.
function broadpeakRowHtml(platform, serviceId) {
  return '<div class="broadpeak-row" style="display:flex; gap:8px; align-items:center; margin-bottom:6px;">' +
    '<input type="text" class="bpk-platform" list="broadpeakPlatformSuggestions" placeholder="' + esc(t('check_broadpeak_platform_placeholder')) + '" value="' + esc(platform || '') + '" style="flex:1;">' +
    '<input type="number" class="bpk-service-id" placeholder="' + esc(t('check_broadpeak_serviceid_placeholder')) + '" value="' + (serviceId != null ? serviceId : '') + '" style="width:140px;">' +
    '<button type="button" class="icon-btn danger bpk-remove-row" title="' + esc(t('check_broadpeak_remove_platform')) + '">🗑</button>' +
    '</div>';
}

function renderBroadpeakRows(services) {
  const container = $('sourceBroadpeakRows');
  // At least one row, even with nothing configured yet, so the editor
  // never starts as a bare, action-less blank area — same "always
  // something to fill in" convention as every other admin form here.
  // A legacy entry with no platform name yet (getSourceBroadpeakServices'
  // own single-serviceId fallback, never forcibly renamed server-side)
  // gets a real, editable default label pre-filled — never a blank
  // platform field that would fail validation the moment Enregistrer
  // is clicked without anyone having touched this row at all.
  const rows = services.length ? services : [{ platform: '', serviceId: null }];
  container.innerHTML = rows.map((s) => broadpeakRowHtml(s.platform == null ? t('check_broadpeak_default_platform_label') : s.platform, s.serviceId)).join('');
}

$('addBroadpeakRowBtn').addEventListener('click', () => {
  $('sourceBroadpeakRows').insertAdjacentHTML('beforeend', broadpeakRowHtml('', null));
});

// Delegated on the row container (rebuilt/extended dynamically), same
// pattern as the access audit table's own delegated row click
// (client/users.js) — one listener survives every row add/remove
// instead of re-attaching one per row.
$('sourceBroadpeakRows').addEventListener('click', (evt) => {
  const btn = evt.target.closest('.bpk-remove-row');
  if (!btn) return;
  const row = btn.closest('.broadpeak-row');
  if (row) row.remove();
});

$('epgSourceSelect').addEventListener('change', () => {
  const url = $('epgSourceSelect').value;
  if (url) {
    $('epgUrl').value = url;
    $('epgRaw').value = '';
  }
  updateSourceFieldsVisibility();
});

$('deleteSourceBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  if (!confirm(t('src_confirm_delete_prefix') + source.name + t('src_confirm_delete_suffix'))) return;
  await fetch('/sources/' + source.id, { method: 'DELETE', headers: authHeaders() });
  $('epgSourceSelect').value = '';
  updateSourceFieldsVisibility();
  loadSources();
});

$('saveLogoBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  const logoUrl = $('sourceLogoUrl').value.trim();
  const btn = $('saveLogoBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('iab_saving');
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ logo_url: logoUrl || null }),
    });
    btn.textContent = res.ok ? t('src_saved') : t('severity_error');
    if (res.ok) loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 2000);
});

$('savePlatformsBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  addPlatformsFromInput();
  const platforms = platformSel.slice();
  const btn = $('savePlatformsBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('iab_saving');
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ distribution_platforms: platforms }),
    });
    btn.textContent = res.ok ? t('src_saved') : t('severity_error');
    if (res.ok) loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 2000);
});

$('savePlayerUrlBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  const playerUrl = $('sourcePlayerUrl').value.trim();
  const btn = $('savePlayerUrlBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('iab_saving');
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ player_url: playerUrl || null }),
    });
    btn.textContent = res.ok ? t('src_saved') : t('severity_error');
    if (res.ok) loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 2000);
});

$('saveOkastFastBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  const uuid = $('sourceOkastFastUuid').value.trim();
  const apiKey = $('sourceOkastApiKey').value.trim();
  const btn = $('saveOkastFastBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('iab_saving');
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(apiKey ? { okast_fast_channel_uuid: uuid || null, okast_api_key: apiKey } : { okast_fast_channel_uuid: uuid || null }),
    });
    const saved = await res.json().catch(() => ({}));
    btn.textContent = res.ok ? t('src_saved') : t('severity_error');
    // Le message du serveur, tel quel : « Uuid invalide » ne doit pas cacher un autre refus (clé trop courte, droits…).
    $('okastFastStatus').textContent = res.ok ? '' : (saved.error || ('HTTP ' + res.status));
    $('okastFastStatus').className = res.ok ? 'hint' : 'hint err';
    if (res.ok) { $('sourceOkastApiKey').value = ''; await loadSources(); updateSourceFieldsVisibility(); }
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 2500);
});

$('removeOkastKeyBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  const btn = $('removeOkastKeyBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ okast_api_key: null }),
    });
    if (res.ok) await loadSources();
    updateSourceFieldsVisibility();
  } catch { /* le bouton reste, un nouvel essai est possible */ }
  btn.disabled = false;
});

$('saveBroadpeakBtn').addEventListener('click', async () => {
  const url = $('epgSourceSelect').value;
  const source = sourcesAll.find((s) => s.url === url);
  if (!source) return;
  const btn = $('saveBroadpeakBtn');
  const originalText = btn.textContent;

  const broadpeak_services = [];
  for (const row of Array.from($('sourceBroadpeakRows').querySelectorAll('.broadpeak-row'))) {
    const platform = row.querySelector('.bpk-platform').value.trim();
    const serviceIdRaw = row.querySelector('.bpk-service-id').value.trim();
    // A fully blank row (an unused extra one just added, or never
    // filled in) is silently dropped rather than forcing it to be
    // removed by hand before saving works at all.
    if (!platform && serviceIdRaw === '') continue;
    if (!platform || serviceIdRaw === '' || Number.isNaN(Number(serviceIdRaw))) {
      btn.textContent = t('check_broadpeak_row_invalid');
      setTimeout(() => { btn.textContent = originalText; }, 2500);
      return;
    }
    broadpeak_services.push({ platform, service_id: Number(serviceIdRaw) });
  }

  btn.disabled = true;
  btn.textContent = t('iab_saving');
  try {
    const res = await fetch('/sources/' + source.id, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ broadpeak_services }),
    });
    btn.textContent = res.ok ? t('src_saved') : t('severity_error');
    if (res.ok) loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 2000);
});
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/sources.js',
  'SOURCES_JS',
  sourcesJs,
  '// sources.js (client) — saved EPG source picker: populate, autofill\n' +
  '// on selection, delete (master only). See src/routes/sources.js and\n' +
  '// src/models/sources.js for the server side.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// issues-table.js (client) — Constats filter + pagination.
// ---------------------------------------------------------------------
const issuesTableJs = `
let issuesAll = [];
let issuesPage = 1;
let issuesPageSize = 10;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const SEVERITY_LABEL = { error: t('severity_error'), warning: t('severity_warning'), info: t('severity_info') };


// 1.10.69 — Export Excel (.xlsx) des constats. Fichier xlsx réel construit côté navigateur (zip sans compression), aucune dépendance.
let XLSX_CRC_TABLE = null;
function xlsxCrc32(bytes) {
  if (!XLSX_CRC_TABLE) {
    XLSX_CRC_TABLE = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); XLSX_CRC_TABLE[n] = c >>> 0; }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = XLSX_CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function xlsxZip(files) {
  const enc = new TextEncoder();
  const parts = []; const central = []; let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name); const data = enc.encode(f.content); const crc = xlsxCrc32(data);
    const local = new Uint8Array([0x50, 0x4B, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    parts.push(local, name, data);
    central.push(new Uint8Array([0x50, 0x4B, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += local.length + name.length + data.length;
  }
  let cdSize = 0; for (const c of central) cdSize += c.length;
  const end = new Uint8Array([0x50, 0x4B, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xlsxEsc(v) {
  let out = '';
  const str = String(v == null ? '' : v);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) continue;
    const ch = str[i];
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch;
  }
  return out;
}
function xlsxColName(i) { return String.fromCharCode(65 + i); }
// rows : tableau de tableaux (1ère ligne = en-tête) ; widths : largeur de chaque colonne.
function buildXlsxBlob(sheetName, rows, widths) {
  const lastCol = xlsxColName(rows[0].length - 1);
  let sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>';
  widths.forEach((w, i) => { sheet += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; });
  sheet += '</cols><sheetData>';
  rows.forEach((r, ri) => {
    sheet += '<row r="' + (ri + 1) + '">';
    r.forEach((v, ci) => { sheet += '<c r="' + xlsxColName(ci) + (ri + 1) + '" t="inlineStr"' + (ri === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xlsxEsc(v) + '</t></is></c>'; });
    sheet += '</row>';
  });
  sheet += '</sheetData><autoFilter ref="A1:' + lastCol + rows.length + '"/></worksheet>';
  const files = [
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + xlsxEsc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', content: sheet },
  ];
  return xlsxZip(files);
}
function findingsRows() {
  const rows = [[t('xlsx_col_severity'), t('xlsx_col_code'), t('xlsx_col_message'), t('xlsx_col_program'), t('xlsx_col_program_index'), t('xlsx_col_action')]];
  for (const i of issuesAll) {
    rows.push([
      SEVERITY_LABEL[i.severity] || i.severity,
      i.code,
      typeof issueMessage === 'function' ? issueMessage(i) : i.message,
      i.program_title || '',
      i.program_index != null ? i.program_index + 1 : '',
      typeof issueAction === 'function' ? (issueAction(i) || '') : (i.action || ''),
    ]);
  }
  return rows;
}
function exportFindingsXlsx() {
  const blob = buildXlsxBlob(t('detailed_findings_title').slice(0, 31), findingsRows(), [12, 26, 90, 40, 12, 60]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'constats-' + new Date().toISOString().slice(0, 10) + '.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function initIssuesTable(issues) {
  issuesAll = issues.slice().sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  issuesPage = 1;
  issuesPageSize = Number($('issuesPageSize').value) || 10;

  $('issuesSearch').addEventListener('input', debounce(() => { issuesPage = 1; renderIssuesTable(); }, 200));
  $('issuesSeverityFilter').addEventListener('change', () => { issuesPage = 1; renderIssuesTable(); });
  $('issuesExportBtn').addEventListener('click', exportFindingsXlsx);
  $('issuesClearFiltersBtn').addEventListener('click', () => {
    $('issuesSearch').value = '';
    $('issuesSeverityFilter').value = '';
    issuesPage = 1;
    renderIssuesTable();
  });
  $('issuesPageSize').addEventListener('change', () => {
    issuesPageSize = Number($('issuesPageSize').value) || 10;
    issuesPage = 1;
    renderIssuesTable();
  });

  renderIssuesTable();
}

function renderIssuesTable() {
  const search = $('issuesSearch').value.trim().toLowerCase();
  const severity = $('issuesSeverityFilter').value;

  const filtered = issuesAll.filter((issue) => {
    if (severity && issue.severity !== severity) return false;
    if (search) {
      const haystack = (issue.message + ' ' + (typeof issueMessage === 'function' ? issueMessage(issue) : '') + ' ' + issue.code).toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  $('issuesResultLine').textContent = filtered.length === issuesAll.length
    ? filtered.length + ' ' + (filtered.length > 1 ? t('issues_word_plural') : t('issues_word_singular'))
    : filtered.length + ' ' + t('programs_result_of') + ' ' + issuesAll.length + ' ' + t('issues_word_plural');

  const list = $('issuesList');
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">' + esc(t('issues_no_match')) + '</div>';
    $('issuesPagination').innerHTML = '';
    $('issuesPaginationTop').innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / issuesPageSize));
  if (issuesPage > totalPages) issuesPage = totalPages;
  const start = (issuesPage - 1) * issuesPageSize;
  const pageItems = filtered.slice(start, start + issuesPageSize);

  renderIssuesPagination(totalPages);

  list.innerHTML = pageItems.map((issue) => (
    '<div class="issue">' +
    '<span class="badge badge-' + issue.severity + '" title="' + SEVERITY_LABEL[issue.severity] + '">' + issue.severity + '</span>' +
    '<div>' + esc(typeof issueMessage === 'function' ? issueMessage(issue) : issue.message) + '<span class="code">' + esc(issue.code) + '</span></div>' +
    '</div>'
  )).join('');
}

function renderIssuesPagination(totalPages) {
  const html = totalPages <= 1 ? '' : (
    '<button ' + (issuesPage <= 1 ? 'disabled' : '') + ' onclick="goToIssuesPage(' + (issuesPage - 1) + ')">' + esc(t('pagination_prev')) + '</button>' +
    '<span>' + esc(t('pagination_page_of_prefix')) + ' ' + issuesPage + ' ' + esc(t('pagination_page_of_mid')) + ' ' + totalPages + '</span>' +
    '<button ' + (issuesPage >= totalPages ? 'disabled' : '') + ' onclick="goToIssuesPage(' + (issuesPage + 1) + ')">' + esc(t('pagination_next')) + '</button>'
  );
  $('issuesPagination').innerHTML = html;
  $('issuesPaginationTop').innerHTML = html;
}

window.goToIssuesPage = function (n) {
  issuesPage = n;
  renderIssuesTable();
};
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/issues-table.js',
  'ISSUES_TABLE_JS',
  issuesTableJs,
  '// issues-table.js (client) — Constats: search + severity filter +\n' +
  '// pagination, same shell as admin.html\'s request-log tables.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// programs-table.js (client) — Programmes filter + pagination.
// ---------------------------------------------------------------------
const programsTableJs = `
let progAll = [];
let progPage = 1;
let progPageSize = 10;

const FLAG_LABEL = {
  missingImage: t('programs_filter_no_image'),
  missingCategory: t('programs_filter_no_category'),
  missingDescription: t('programs_filter_no_description'),
  missingTitle: t('programs_filter_missing_title'),
  missingTime: t('programs_filter_incomplete_time'),
  invalidRange: t('programs_filter_invalid_range'),
  zeroDuration: t('programs_filter_zero_duration'),
  durationMismatch: t('programs_filter_duration_mismatch'),
  overlap: t('programs_filter_overlap'),
  unresolvableId: t('programs_filter_unresolvable_id'),
};

function hasAnyFlag(p) {
  return Object.values(p.flags).some(Boolean);
}

function initProgramsTable(programs) {
  progAll = programs;
  progPage = 1;
  progPageSize = Number($('progPageSize').value) || 10;

  $('progSearch').addEventListener('input', debounce(() => { progPage = 1; renderProgramsTable(); }, 200));
  $('progFlagFilter').addEventListener('change', () => { progPage = 1; renderProgramsTable(); });
  // Cédric, 2026-09-04: "il serait bien de pouvoir exporter en JSON
  // la liste des programmes qui ont au moins une erreur." Deliberately
  // filters progAll directly (hasAnyFlag, the exact same real check
  // the "any" filter option already uses just above) rather than
  // whatever's currently filtered/searched on screen — an export
  // button next to a filter reads as "export what I'm looking at",
  // but Cédric's own request was specifically about every real
  // program with an error, independent of whatever filter happens to
  // be active at the moment of the click.
  $('progExportErrorsBtn').addEventListener('click', () => {
    const errorPrograms = progAll.filter(hasAnyFlag);
    const json = JSON.stringify(errorPrograms, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'programmes-erreurs-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
  $('progClearFiltersBtn').addEventListener('click', () => {
    $('progSearch').value = '';
    $('progFlagFilter').value = '';
    progPage = 1;
    renderProgramsTable();
  });
  $('progPageSize').addEventListener('change', () => {
    progPageSize = Number($('progPageSize').value) || 10;
    progPage = 1;
    renderProgramsTable();
  });

  renderProgramsTable();
}

function renderProgramsTable() {
  const search = $('progSearch').value.trim().toLowerCase();
  const flag = $('progFlagFilter').value;

  const filtered = progAll.filter((p) => {
    if (flag === 'any' && !hasAnyFlag(p)) return false;
    if (flag && flag !== 'any' && !p.flags[flag]) return false;
    if (search && !(p.title || '').toLowerCase().includes(search)) return false;
    return true;
  });

  $('progResultLine').textContent = filtered.length === progAll.length
    ? filtered.length + ' ' + (filtered.length > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular'))
    : filtered.length + ' ' + t('programs_result_of') + ' ' + progAll.length + ' ' + t('dna_programmes_plural');

  const list = $('progList');
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">' + esc(t('programs_no_match')) + '</div>';
    $('progPagination').innerHTML = '';
    $('progPaginationTop').innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / progPageSize));
  if (progPage > totalPages) progPage = totalPages;
  const start = (progPage - 1) * progPageSize;
  const pageItems = filtered.slice(start, start + progPageSize);

  renderProgramsPagination(totalPages);

  list.innerHTML = pageItems.map((p) => {
    const tags = Object.keys(p.flags)
      .filter((k) => p.flags[k])
      .map((k) => '<span class="tag">' + FLAG_LABEL[k] + '</span>')
      .join('');
    const when = p.start ? esc(tzDateTimeLabel(p.start)) : '\u2014';
    const cat = p.category && p.category.length ? esc(p.category.join(', ')) : '\u2014';
    return (
      '<div class="prog-row">' +
      '<div class="prog-title">' + esc(p.title || t('tl_untitled')) + tags + '</div>' +
      '<div class="prog-meta">' + when + ' \u00b7 ' + esc(t('programs_category_label')) + ' ' + cat + '</div>' +
      '</div>'
    );
  }).join('');
}

function renderProgramsPagination(totalPages) {
  const html = totalPages <= 1 ? '' : (
    '<button ' + (progPage <= 1 ? 'disabled' : '') + ' onclick="goToProgPage(' + (progPage - 1) + ')">' + esc(t('pagination_prev')) + '</button>' +
    '<span>' + esc(t('pagination_page_of_prefix')) + ' ' + progPage + ' ' + esc(t('pagination_page_of_mid')) + ' ' + totalPages + '</span>' +
    '<button ' + (progPage >= totalPages ? 'disabled' : '') + ' onclick="goToProgPage(' + (progPage + 1) + ')">' + esc(t('pagination_next')) + '</button>'
  );
  $('progPagination').innerHTML = html;
  $('progPaginationTop').innerHTML = html;
}

window.goToProgPage = function (n) {
  progPage = n;
  renderProgramsTable();
};
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/programs-table.js',
  'PROGRAMS_TABLE_JS',
  programsTableJs,
  '// programs-table.js (client) — Programmes: per-row drill-down with\n' +
  '// the same flags doctor.js used for the Constats aggregates, so the\n' +
  '// two views can never disagree.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// doctor-run.js (client) — the "Analyser" button + report rendering.
// ---------------------------------------------------------------------
const doctorRunJs = `
// Codes en clés fixes, jamais traduits (matchés côté serveur/schema) —
// seul le LABEL affiché change de langue. t() retombe sur la clé
// elle-même si absente (voir i18n.js) ; si le format lui-même n'est
// reconnu par aucune clé (déjà un fallback avant l'i18n : ||
// report.format), on retombe sur le code brut plutôt que d'afficher
// une clé de traduction illisible.
function formatLabel(fmt) {
  const key = 'format_' + fmt;
  const translated = t(key);
  return translated === key ? fmt : translated;
}

function stat(num, lbl) {
  return '<div class="stat"><div class="num">' + esc(num) + '</div><div class="lbl">' + esc(lbl) + '</div></div>';
}

function kpiCard(label, value, foot, tooltip, sparklineSvg) {
  return '<div class="kpi-card"><div class="kpi-card-top"><div class="kpi-label">' + esc(label) + '</div>' +
    (tooltip ? infoIcon(tooltip) : '') + '</div><div class="kpi-value">' + esc(value) + '</div>' +
    (foot ? '<div class="kpi-foot">' + esc(foot) + '</div>' : '') +
    (sparklineSvg ? '<div class="kpi-sparkline">' + sparklineSvg + '</div>' : '') + '</div>';
}

function issueLabel(code) {
  const key = 'issue_' + code;
  const translated = t(key);
  return translated === key ? code : translated;
}

// Aggregates issue INSTANCES (one per program, for codes like
// MISSING_TITLE) alongside issue TYPES that are already aggregated
// upstream (EMPTY_DESCRIPTIONS etc. — one issue object per feed,
// count baked into the message text) into a single "top 3 by count"
// summary — the two shapes need different counting, not just a
// group-by-code tally, or a one-per-feed aggregate would always lose
// to a one-per-program code with only 2-3 occurrences. Relies on
// SEVERITY_ORDER from issues-table.js (loaded earlier in the
// concatenated client bundle — see frontend/index.js).
// Cédric, 2026-08-25 : "dans le check, la section pb detecté dit 1
// sans catégories puis plus loin 316 contenus sans catégorie. ce
// n'est pas coherent (pareil pour autre type de pb)." The real bug:
// aggregated issue codes (MISSING_CATEGORY, DURATION_FIELD_UNRELIABLE,
// EMPTY_DESCRIPTIONS, MISSING_IMAGE, UNRESOLVABLE_IDS — see doctor.js's
// own "one issue per category, not one per program" comment) only
// ever produce ONE issue object per report, however many programs are
// really affected — entry.count++ was counting that one OBJECT, not
// the real affected-program count doctor.js now also carries as a
// genuine field on each of those (issue.affected_count). Falls back
// to counting the object itself (the pre-existing, still-correct
// behavior) for every other code, which already gets one real issue
// object per actual occurrence (MISSING_TITLE, OVERLAP, GAP, etc.).
function summarizeTopIssues(issues) {
  const byCode = new Map();
  for (const issue of issues) {
    const entry = byCode.get(issue.code) || { code: issue.code, severity: issue.severity, count: 0 };
    entry.count += issue.affected_count ?? 1;
    if (SEVERITY_ORDER[issue.severity] < SEVERITY_ORDER[entry.severity]) entry.severity = issue.severity;
    byCode.set(issue.code, entry);
  }
  return [...byCode.values()].sort((a, b) => b.count - a.count).slice(0, 3);
}

// Cédric, 2026-08-25 : multilingue FR/EN — étape "onglet Check".
// r.rule/r.observed/r.action (ruleEngineTable ci-dessous) ainsi que
// le TEXTE de chaque issue (issue.message, "Constats détaillés" plus
// bas) viennent directement de doctor.js, CÔTÉ SERVEUR — les
// traduire nécessiterait un vrai mécanisme i18n serveur (savoir la
// langue préférée avant de générer la réponse), un chantier distinct
// de celui-ci (i18n client uniquement pour l'instant). Restent donc
// en français pour cette livraison ; seuls les labels/titres/boutons
// autour d'eux, générés côté client ici, sont traduits.
function coverageLabel(status) {
  const key = 'coverage_' + status;
  const translated = t(key);
  return translated === key ? status : translated;
}
function coverageChip(label, status) {
  return '<span class="coverage-chip coverage-' + status + '">' + esc(label) + ' · ' + coverageLabel(status) + '</span>';
}

const RULE_STATUS_BADGE = { pass: 'ok', warn: 'warning', fail: 'error', na: 'neutral' };
const RULE_STATUS_LABEL = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', na: 'N/A' };
// 1.10.63 : texte traduit si doctor.js a fourni l\u2019identifiant stable (rule_id / observed_id / action_id / params), sinon texte fran\u00e7ais du serveur.
function tf(key, params, fallback) {
  const v = t(key);
  if (v === key) return fallback;
  return String(v).replace(/\\{(\\w+)\\}/g, (m, k) => (params && params[k] != null ? params[k] : m));
}
// 1.10.66 : erreur de r\u00e9cup\u00e9ration de la source traduite selon la langue de l\u2019interface (error_code + error_params fournis par le serveur).
function serverErrorText(data, fallback) {
  if (!data) return fallback;
  if (data.error_code) {
    const p = data.error_params || {};
    const body = tf(data.error_code, p, null);
    if (body) return t('fetch_err_prefix') + ' ' + body;
  }
  return data.error || fallback;
}
function issueMessage(issue) {
  return tf('im_' + issue.code, issue.params, issue.message);
}
function issueAction(issue) {
  return issue.action ? tf('ra_' + issue.code, null, issue.action) : null;
}
function ruleEngineTable(rules) {
  let html = '<div class="rule-table-wrap"><table class="rule-table"><thead><tr><th>' + t('rule_col_rule') + '</th><th>' + t('rule_col_observed') + '</th><th>' + t('rule_col_status') + '</th><th>' + t('rule_col_action') + '</th></tr></thead><tbody>';
  for (const r of rules) {
    html += '<tr><td>' + esc(r.rule_id ? tf('rule_' + r.rule_id, null, r.rule) : r.rule) + '</td><td class="rule-observed">' + esc(r.observed_id && r.observed_id !== 'ratio' && r.observed_id !== 'pct' ? tf('ro_' + r.observed_id, r.observed_params, r.observed) : r.observed) + '</td>' +
      '<td><span class="badge badge-' + RULE_STATUS_BADGE[r.status] + '">' + RULE_STATUS_LABEL[r.status] + '</span></td>' +
      '<td class="rule-action">' + (r.action ? esc(r.action_id ? tf('ra_' + r.action_id, null, r.action) : r.action) : '—') + '</td></tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function metadataCompletenessBody(s) {
  let html = '<p class="hint" style="margin-bottom:10px;">' + t('metadata_completeness_hint') + '</p>';
  html += dnaBarRow(t('field_description'), 100 - s.empty_description_pct, (100 - s.empty_description_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_category'), 100 - s.missing_category_pct, (100 - s.missing_category_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_image'), 100 - s.missing_image_pct, (100 - s.missing_image_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_usable_id'), s.identity_coverage_pct, s.identity_coverage_pct + '%');
  html += dnaBarRow(t('field_rating'), 100 - s.missing_rating_pct, (100 - s.missing_rating_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_production_date'), 100 - s.missing_production_date_pct, (100 - s.missing_production_date_pct).toFixed(1).replace('.0', '') + '%');
  html += dnaBarRow(t('field_image_dimensions'), 100 - s.missing_artwork_dimensions_pct, (100 - s.missing_artwork_dimensions_pct).toFixed(1).replace('.0', '') + '%');
  return html;
}

function renderReport(report) {
  const s = report.summary;
  const fmtLabel = formatLabel(report.format);

  // A fresh live check supersedes the lightweight D1-only preview
  // (loadCheckD1Preview, channels.js) — hide it rather than show both
  // side by side once the real thing is available.
  const d1Preview = document.getElementById('checkD1Preview');
  if (d1Preview) {
    d1Preview.classList.add('hidden');
    d1Preview.innerHTML = '';
  }

  let html = '<div class="card">';
  html += '<div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:6px;">';
  html += '<span class="badge badge-fmt">' + esc(fmtLabel) + '</span>';
  html += report.valid
    ? '<span class="badge badge-ok">' + t('check_valid') + '</span>'
    : '<span class="badge badge-error">' + t('check_errors_detected') + '</span>';
  html += '<span class="badge badge-neutral">' + tzLabel() + '</span>';
  html += '</div>';

  if (report.channel) {
    html += '<div class="hint">' + t('check_channel_label') + ' ' + esc(report.channel.channel_name || report.channel.channel_id || '—') +
      (report.channel.provider ? ' · ' + t('check_provider_label') + ' ' + esc(report.channel.provider) : '') +
      (s ? ' · ' + s.program_count + ' ' + t('check_program_word') + (s.program_count > 1 ? 's' : '') : '') + '</div>';
  }

  if (s) {
    html += '<div class="kpi-row">';
    html += kpiCard(t('kpi_xml_validity'), report.valid ? 'Pass' : 'Fail', report.valid ? t('kpi_no_blocking_errors') : t('kpi_blocking_errors_detected'), t('kpi_xml_validity_tooltip'));
    html += kpiCard(
      t('kpi_timeline_integrity'),
      s.timeline_integrity_pct != null ? s.timeline_integrity_pct + '%' : '—',
      s.timeline_integrity_pct != null ? s.overlap_count + ' ' + t('kpi_overlap_short') + ' · ' + s.gap_count + ' ' + t('kpi_gap_short') : t('kpi_not_enough_transitions'),
      t('kpi_timeline_integrity_tooltip')
    );
    html += kpiCard(t('kpi_identity_coverage'), s.identity_coverage_pct + '%', t('kpi_usable_identifier'), t('kpi_identity_coverage_tooltip'));
    html += kpiCard(
      t('kpi_duration_consistency'),
      s.duration_consistency_pct != null ? s.duration_consistency_pct + '%' : '—',
      s.duration_consistency_pct != null ? s.duration_field_present_count + ' ' + t('kpi_programs_with_duration_field') : t('kpi_no_duration_field'),
      t('kpi_duration_consistency_tooltip')
    );
    html += '</div>';

    if (s.time_range) {
      const startMs = Date.parse(s.time_range.start);
      const endMs = Date.parse(s.time_range.end);
      const periodLabel = !Number.isNaN(startMs) && !Number.isNaN(endMs)
        ? tlFmtDay(startMs) + ' ' + tlFmtHM(startMs) + ' \u2192 ' + tlFmtDay(endMs) + ' ' + tlFmtHM(endMs) + ' ' + tzLabel(endMs)
        : esc(s.time_range.start) + ' \u2192 ' + esc(s.time_range.end);
      html += '<div class="hint">' + t('ch_covered_period') + ' ' + periodLabel + '</div>';
    }
  }
  html += '</div>';

  // Chaque widget ci-dessous devient sa propre .card de premier
  // niveau, plus jamais imbriquée dans le grand cadre du résumé
  // ci-dessus — Cédric, retour direct sur l'interface (2026-08-25) :
  // "chaque widget se trouve dans le meme cadre, dififficle de
  // differencier. la page ads est mieux construite, chaque widget
  // est dans une box isolée." Même motif déjà utilisé par
  // renderAdLoad (adload-view.js), pris comme référence.
  if (s) {
    if (report.dna && report.dna.coverage) {
      let coverageBody = '<p class="hint" style="margin-bottom:8px;">' + t('coverage_support_hint') + '</p>';
      coverageBody += '<div class="coverage-chips">';
      coverageBody += coverageChip(t('field_category_short'), report.dna.coverage.category);
      coverageBody += coverageChip(t('field_image'), report.dna.coverage.image);
      coverageBody += coverageChip(t('field_language'), report.dna.coverage.language);
      coverageBody += coverageChip(t('field_rating'), report.dna.rating_mix && report.dna.rating_mix.length ? 'yes' : 'no');
      coverageBody += coverageChip(t('field_franchise'), report.dna.franchise_groups && report.dna.franchise_groups.length ? 'yes' : 'no');
      coverageBody += '</div>';
      html += dnaCard(t('coverage_support_title'), t('coverage_support_desc'), coverageBody);
    }

    html += '<div class="two-col">';
    html += dnaCard(t('metadata_completeness_title'), t('metadata_completeness_desc'), metadataCompletenessBody(s));

    let issuesDetectedBody = report.issues.length === 0
      ? '<div class="empty">' + t('no_issues_detected') + '</div>'
      : '<div class="issue-summary-row">' + summarizeTopIssues(report.issues).map((top) => (
          '<div class="issue-summary-card issue-summary-' + top.severity + '"><div class="issue-summary-num">' + top.count + '</div><div class="issue-summary-label">' + esc(issueLabel(top.code)) + '</div></div>'
        )).join('') + '</div>';
    html += dnaCard(t('issues_detected_title'), t('issues_detected_desc'), issuesDetectedBody);
    html += '</div>';
  }

  if (report.rule_engine && report.rule_engine.length) {
    html += dnaCard(t('rule_engine_title'), t('rule_engine_desc'), ruleEngineTable(report.rule_engine));
  }

  html += '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + t('detailed_findings_title') + '</h3>' + infoIcon(t('detailed_findings_tooltip')) + '</div>';
  if (report.issues.length === 0) {
    html += '<div class="empty">' + t('no_issues_detected') + '</div>';
  } else {
    html += '<div class="filter-row">';
    html += '  <input type="text" id="issuesSearch" placeholder="' + t('issues_search_placeholder') + '">';
    html += '  <select id="issuesSeverityFilter">';
    html += '    <option value="">' + t('issues_all_severities') + '</option>';
    html += '    <option value="error">' + t('severity_error') + '</option>';
    html += '    <option value="warning">' + t('severity_warning') + '</option>';
    html += '    <option value="info">' + t('severity_info') + '</option>';
    html += '  </select>';
    html += '  <button class="btn btn-ghost" id="issuesClearFiltersBtn">' + t('clear') + '</button>';
    html += '  <button class="btn btn-ghost" id="issuesExportBtn" title="' + t('issues_export_tooltip') + '">' + t('issues_export_xlsx') + '</button>';
    html += '</div>';
    html += '<div class="result-line" id="issuesResultLine"></div>';
    html += '<div class="pagination-row">';
    html += '  <div class="pagination" id="issuesPaginationTop"></div>';
    html += '  <label class="page-size"><span>' + t('per_page') + '</span>';
    html += '    <select id="issuesPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option></select>';
    html += '  </label>';
    html += '</div>';
    html += '<div class="issue-list" id="issuesList"></div>';
    html += '<div class="pagination" id="issuesPagination"></div>';
  }
  html += '</div>';

  if (report.programs && report.programs.length) {
    html += '<div class="card"><div class="widget-header"><h3 style="margin:0;">' + t('programs_title') + '</h3>' + infoIcon(t('programs_tooltip')) + '</div>';
    html += '<p class="hint" style="margin-bottom:12px;">' + t('programs_locate_hint') + '</p>';
    html += '<div class="filter-row">';
    html += '  <input type="text" id="progSearch" placeholder="' + t('programs_search_placeholder') + '">';
    html += '  <select id="progFlagFilter">';
    html += '    <option value="">' + t('programs_filter_all') + '</option>';
    html += '    <option value="any">' + t('programs_filter_any_issue') + '</option>';
    html += '    <option value="missingImage">' + t('programs_filter_no_image') + '</option>';
    html += '    <option value="missingCategory">' + t('programs_filter_no_category') + '</option>';
    html += '    <option value="missingDescription">' + t('programs_filter_no_description') + '</option>';
    html += '    <option value="missingTitle">' + t('programs_filter_missing_title') + '</option>';
    html += '    <option value="missingTime">' + t('programs_filter_incomplete_time') + '</option>';
    html += '    <option value="invalidRange">' + t('programs_filter_invalid_range') + '</option>';
    html += '    <option value="zeroDuration">' + t('programs_filter_zero_duration') + '</option>';
    html += '    <option value="durationMismatch">' + t('programs_filter_duration_mismatch') + '</option>';
    html += '    <option value="overlap">' + t('programs_filter_overlap') + '</option>';
    html += '    <option value="unresolvableId">' + t('programs_filter_unresolvable_id') + '</option>';
    html += '  </select>';
    // Cédric, 2026-09-04: "il serait bien de pouvoir exporter en JSON
    // la liste des programmes qui ont au moins une erreur. une option
    // a ajouter dans la barre de filtres, une icone simple, entre le
    // filtre et le bouton effacer." Deliberately independent of
    // whatever filter/search is currently applied — this exports
    // every real program with at least one flag set (hasAnyFlag,
    // already the exact same real check the "any" filter option above
    // already uses), not just whatever's currently visible on screen.
    html += '  <button class="icon-btn" id="progExportErrorsBtn" title="' + esc(t('programs_export_errors_title')) + '">\u2b07</button>';
    html += '  <button class="btn btn-ghost" id="progClearFiltersBtn">' + t('clear') + '</button>';
    html += '</div>';
    html += '<div class="result-line" id="progResultLine"></div>';
    html += '<div class="pagination-row">';
    html += '  <div class="pagination" id="progPaginationTop"></div>';
    html += '  <label class="page-size"><span>' + t('per_page') + '</span>';
    html += '    <select id="progPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option></select>';
    html += '  </label>';
    html += '</div>';
    html += '<div id="progList"></div>';
    html += '<div class="pagination" id="progPagination"></div>';
    html += '</div>';
  }

  // Moved to the end of the report (was first) — the analysis results
  // themselves are what people scan first; the raw source is a
  // reference to check afterward, not the headline.
  html += renderSourceViewer(report);

  if (report.pivot_sample) {
    html += '<div class="card"><details class="raw"><summary>' + t('pivot_sample_summary') + '</summary>';
    html += '<pre>' + esc(JSON.stringify(report.pivot_sample, null, 2)) + '</pre></details></div>';
  }

  $('results').innerHTML = html;
  $('results').classList.remove('hidden');

  initSourceViewer(report);
  if (report.issues.length > 0) initIssuesTable(report.issues);
  if (report.programs && report.programs.length) initProgramsTable(report.programs);

  // Analyse tab — channel header + timeline + DNA, rendered into its
  // own container so switching tabs doesn't require re-running
  // anything; all three operate on this same report. Timeline uses
  // report.timeline_programs (D1 re-read server-side, see
  // routes/doctor.js) rather than report.programs — the latter
  // carries validation flags that only exist from the fresh parse and
  // don't belong in a "what does D1 actually have" view. Those flags
  // still inform the timeline's per-block error marker below, keyed
  // by start time, since D1 doesn't store validation state at all.
  const analyseChannelId = report.channel && report.channel.channel_id;

  // Shared header builder (client/channels.js) so this live-check path
  // and the memorized-channel-picker path render an identical header —
  // logo comes from the already-loaded sources catalog (sourcesAll),
  // not from the check itself (nothing parsed ever carries a logo).
  const matchingSource = analyseChannelId ? sourcesAll.find((s) => s.channelId === analyseChannelId) : null;
  if (analyseChannelId && report.latest_epg_date && typeof noteLatestEpgDate === 'function') noteLatestEpgDate(analyseChannelId, report.latest_epg_date);
  const analyseHeaderHtml = report.channel
    ? renderAnalyseChannelHeader(
        analyseChannelId,
        report.channel.channel_name || report.channel.channel_id,
        report.channel.provider,
        matchingSource && matchingSource.logoUrl,
        report.summary ? { periodLabel: periodSpanLabel(report.summary.time_range), programCount: report.summary.program_count } : null,
        matchingSource && matchingSource.playerUrl,
        matchingSource && matchingSource.id,
        report.latest_epg_date,
        matchingSource && matchingSource.hasErrors
      )
    : '';

  const ERROR_FLAG_KEYS = ['missingTitle', 'missingTime', 'invalidRange', 'zeroDuration'];
  const errorStarts = (report.programs || [])
    .filter((p) => p.flags && ERROR_FLAG_KEYS.some((k) => p.flags[k]))
    .map((p) => p.start)
    .filter(Boolean);

  // Header goes to the persistent slot above the tabs (markup/shell.js's
  // CHANNEL_HEADER_SLOT), not into analyseResults — written
  // unconditionally (even '' ) so switching to a channel-less state
  // doesn't leave a stale header from whatever was loaded before.
  const headerWrapEl = $('analyseHeaderWrap');
  if (headerWrapEl) headerWrapEl.innerHTML = analyseHeaderHtml;

  const analyseHtml = renderTimeline(report.timeline_programs, analyseChannelId) + renderHeatmap(analyseChannelId) + renderDna(report.dna, analyseChannelId, true);
  if (analyseHtml) {
    $('analyseResults').innerHTML = analyseHtml;
    $('analyseResults').classList.remove('hidden');
    $('analyseEmpty').classList.add('hidden');
    initAnalyseRefreshButton(analyseChannelId);
    initAnalyseDeleteChannelButton(matchingSource && matchingSource.id, report.channel.channel_name || report.channel.channel_id);
    initTimeline(report.timeline_programs, analyseChannelId, errorStarts);
    initWeekView(analyseChannelId);
    initHeatmap(analyseChannelId);
    initDna(analyseChannelId, report.dna, true);
    initAnalyseVideoPlayer(matchingSource && matchingSource.playerUrl);
  }
  // Ads tab — separate from analyseHtml above (a dedicated tab, not a
  // card inside Analyse, since 1.6.12), but driven by the exact same
  // fresh-check data. refreshAdsTab handles its own eligibility check
  // (isOkastChannel) and tab-button visibility — nothing here needs to
  // duplicate that decision.
  refreshAdsTab(analyseChannelId, report.channel && report.channel.provider, report.format);
  // Content tab — same reasoning, no OKAST gating (any channel can
  // have programming to analyze, unlike Ad Load).
  refreshContentTab(analyseChannelId);
  // Stream tab, 2026-09-15 — same real driving data (a fresh check
  // may have just set/changed playerUrl), own eligibility check
  // (does sourcesAll's own matching source have a real playerUrl).
  refreshStreamTab(analyseChannelId);
  // Monétisation tab, 2026-09-25 — same reasoning as Content: no
  // OKAST-only gating, any channel can have a distribution partner
  // reporting revenue for it.
  refreshMonetizationTab(analyseChannelId);
}

// Shared by both #runBtn (full editable form, adding/re-checking by
// URL or pasted content) and #checkReadOnlyRunBtn (the read-only
// "reader" panel, re-analyzing whichever channel was last selected
// from the grid) — one analysis flow, two entry points, rather than
// duplicating this whole fetch/error-handling block for the second
// button. Both buttons get disabled/re-enabled together since only
// one of the two cards is ever visible at a time anyway.
async function runAnalysis(url, raw) {
  if (!url && !raw) {
    $('statusLine').textContent = t('check_url_or_paste_required');
    $('statusLine').className = 'status-line err';
    return;
  }
  const runBtn = $('runBtn');
  const readOnlyBtn = $('checkReadOnlyRunBtn');
  runBtn.disabled = true;
  if (readOnlyBtn) readOnlyBtn.disabled = true;
  $('statusLine').textContent = t('check_analysis_in_progress');
  $('statusLine').className = 'status-line';
  try {
    const res = await fetch('/doctor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + CURRENT_KEY,
      },
      body: JSON.stringify(url ? { url } : { content: raw }),
    });
    if (res.status === 401) {
      localStorage.removeItem(STORAGE_KEY);
      CURRENT_KEY = null;
      $('gate').classList.remove('hidden');
      $('app').classList.add('hidden');
      throw new Error(t('check_access_revoked'));
    }
    // Read as text first rather than calling res.json() blindly — if
    // Cloudflare's edge (or the Worker crashing hard enough to bypass
    // our own error handling entirely) returns an HTML error page
    // instead of JSON, res.json() throws a cryptic browser-native
    // "Unexpected token '<'" with no indication of what actually went
    // wrong. Surfacing the real response snippet instead usually shows
    // the Cloudflare error code (e.g. "Error 1101" = Worker threw an
    // exception, "1102" = CPU time exceeded) directly in the status
    // line, which is far more actionable than a JS syntax error.
    const bodyText = await res.text();
    let data;
    try {
      data = JSON.parse(bodyText);
    } catch {
      const snippet = bodyText.trim().slice(0, 160).replace(/\s+/g, ' ');
      throw new Error(
        t('check_invalid_server_response_prefix') + res.status + t('check_invalid_server_response_suffix') + snippet + (bodyText.length > 160 ? '\u2026' : '') + '"'
      );
    }
    if (!res.ok) throw new Error(serverErrorText(data, t('check_generic_server_error')));
    $('statusLine').textContent = '';
    renderReport(data);
    // 1.10.79 — après une analyse par URL, la chaîne est mémorisée côté serveur : on la sélectionne pour afficher aussitôt ses champs complémentaires (logo, lecteur, plateformes, OKAST…), qui restaient cachés sur « Nouveau lien ».
    if (url) {
      loadSources().then(() => {
        const saved = sourcesAll.find((s) => s.url === url.trim());
        if (saved && typeof selectSourceInCheckForm === 'function') selectSourceInCheckForm(saved);
      });
    }
  } catch (e) {
    $('statusLine').textContent = e.message;
    $('statusLine').className = 'status-line err';
  } finally {
    runBtn.disabled = false;
    if (readOnlyBtn) readOnlyBtn.disabled = false;
  }
}

$('runBtn').addEventListener('click', () =>
  runAnalysis($('epgUrl').value.trim(), $('epgRaw').value.trim())
);

// The read-only panel never lets a restricted user type a URL — it
// only ever re-runs whatever channel was last selected from the
// memorized-channels grid, whose URL selectSourceInCheckForm already
// wrote into the (possibly hidden, for this user) #epgUrl field. That
// shared field is the single source of truth for "which URL", so this
// button doesn't need its own separate storage for it.
$('checkReadOnlyRunBtn').addEventListener('click', () =>
  runAnalysis($('epgUrl').value.trim(), '')
);
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/doctor-run.js',
  'DOCTOR_RUN_JS',
  doctorRunJs,
  '// doctor-run.js (client) — the "Analyser" button: calls /doctor,\n' +
  '// renders the report cards, wires up the Constats/Programmes tables.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// sw-register.js (client) — service worker registration.
// ---------------------------------------------------------------------
const swRegisterJs = `
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.error('sw registration failed', err));
  });
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/sw-register.js',
  'SW_REGISTER_JS',
  swRegisterJs,
  '// sw-register.js (client) — PWA: registers src/assets.js\'s SW_JS at\n' +
  '// /sw.js. Best-effort, never blocks the app if it fails.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// source-viewer.js (client) — pretty-printed, syntax-highlighted view
// of the raw XML/JSON that was actually analyzed. Dependency-free
// (small regex tokenizer), consistent with the rest of the app.
// ---------------------------------------------------------------------
const sourceViewerJs = `
// Tokenizes an attribute list ('foo="bar" baz="qux"') and escapes every
// piece individually — avoids ever regex-matching inside HTML we've
// already inserted (see the "escape gaps between tokens" pattern used
// throughout this file).
function highlightXmlAttrs(s) {
  const re = /([a-zA-Z_][\\w:.-]*)(=)("[^"]*"|'[^']*')/g;
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    out += '<span class="xml-attr">' + esc(m[1]) + '</span>' + esc(m[2]) + '<span class="xml-val">' + esc(m[3]) + '</span>';
    last = re.lastIndex;
  }
  out += esc(s.slice(last));
  return out;
}

function renderXmlTag(tagText) {
  const nameMatch = tagText.match(/^<\\/?[a-zA-Z_][\\w:.-]*/);
  if (!nameMatch) return esc(tagText);
  const namePart = nameMatch[0];
  const rest = tagText.slice(namePart.length);
  const bm = rest.match(/^([\\s\\S]*?)(\\s*\\/?>)$/);
  const attrsPart = bm ? bm[1] : rest;
  const bracket = bm ? bm[2] : '';
  return '<span class="xml-tag">' + esc(namePart) + '</span>' + highlightXmlAttrs(attrsPart) + '<span class="xml-tag">' + esc(bracket) + '</span>';
}

// Not a real XML parser — a highlighter. Tokenizes on the RAW text
// first (comments/doctype/PI/tags), escaping each piece as it's
// consumed, so malformed fragments just fall through as plain escaped
// text instead of breaking the whole view.
function highlightXml(raw) {
  const tokenRe = /<!--[\\s\\S]*?-->|<!DOCTYPE[^>]*>|<\\?[\\s\\S]*?\\?>|<\\/?[a-zA-Z_][\\w:.-]*(?:\\s+[a-zA-Z_][\\w:.-]*=(?:"[^"]*"|'[^']*'))*\\s*\\/?>/g;
  let out = '', last = 0, m;
  while ((m = tokenRe.exec(raw))) {
    out += esc(raw.slice(last, m.index));
    const token = m[0];
    if (token.indexOf('<!--') === 0 || token.indexOf('<!DOCTYPE') === 0 || token.indexOf('<?') === 0) {
      out += '<span class="xml-comment">' + esc(token) + '</span>';
    } else {
      out += renderXmlTag(token);
    }
    last = tokenRe.lastIndex;
  }
  out += esc(raw.slice(last));
  return out;
}

// Pretty-prints via JSON.parse/stringify when the text actually parses
// (guarantees well-formed, indented output as requested); falls back
// to the raw text, still escaped, if it doesn't.
function highlightJson(text) {
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch {}
  const tokenRe = /("(?:\\\\.|[^"\\\\])*"(\\s*:)?)|\\btrue\\b|\\bfalse\\b|\\bnull\\b|-?\\d+\\.?\\d*(?:[eE][+-]?\\d+)?/g;
  let out = '', last = 0, m;
  while ((m = tokenRe.exec(pretty))) {
    out += esc(pretty.slice(last, m.index));
    const token = m[0];
    if (token.charAt(0) === '"') {
      const isKey = /:\\s*$/.test(token);
      out += '<span class="' + (isKey ? 'json-key' : 'json-string') + '">' + esc(token) + '</span>';
    } else if (token === 'true' || token === 'false' || token === 'null') {
      out += '<span class="json-bool">' + token + '</span>';
    } else {
      out += '<span class="json-num">' + token + '</span>';
    }
    last = tokenRe.lastIndex;
  }
  out += esc(pretty.slice(last));
  return out;
}

function renderSourceViewer(report) {
  if (!report.raw_preview) return '';
  const kind = report.raw_kind;
  const highlighted = kind === 'json' ? highlightJson(report.raw_preview)
    : kind === 'xml' ? highlightXml(report.raw_preview)
    : esc(report.raw_preview);

  let html = '<div class="card">';
  html += '<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:8px;">';
  html += '<h3 style="margin:0;">' + esc(t('src_viewer_title')) + '</h3>';
  html += '<div style="display:flex; align-items:center; gap:8px;">' + infoIcon(t('src_viewer_tooltip')) + '<button class="btn btn-ghost" id="copySourceBtn">' + esc(t('copy')) + '</button></div>';
  html += '</div>';
  if (report.raw_truncated) {
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('src_viewer_truncated_hint')) + '</div>';
  }
  html += '<pre class="source-view"><code>' + highlighted + '</code></pre>';
  html += '</div>';
  return html;
}

function initSourceViewer(report) {
  const btn = document.getElementById('copySourceBtn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(report.raw_preview);
      const original = btn.textContent;
      btn.textContent = t('src_viewer_copied');
      setTimeout(() => { btn.textContent = original; }, 1500);
    } catch {}
  });
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/source-viewer.js',
  'SOURCE_VIEWER_JS',
  sourceViewerJs,
  '// source-viewer.js (client) — pretty-printed, syntax-highlighted view\n' +
  '// of the raw XML/JSON actually analyzed (report.raw_preview from\n' +
  '// routes/doctor.js). Dependency-free regex tokenizer: escapes text\n' +
  '// as it consumes it rather than regexing already-escaped HTML, which\n' +
  '// is what made the icon/title normalizer bug hard to eyeball in the\n' +
  '// first place — seeing the real source next to the report closes\n' +
  '// that gap.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// dna-view.js (client) — renders the report.dna profile computed by
// lib/dna.js: category mix, dayparting, duration profile, repetition,
// keywords, languages. Reuses the stat()/esc() helpers already defined
// by doctor-run.js/utils.js — safe forward/global reference, same as
// every other fragment in this file.
// ---------------------------------------------------------------------
const dnaViewJs = `
function dnaBarRow(label, valuePct, valueText) {
  return '<div class="dna-bar-row">' +
    '<div class="dna-bar-label" title="' + esc(label) + '">' + esc(label) + '</div>' +
    '<div class="dna-bar-track"><div class="dna-bar-fill" style="width:' + Math.min(100, valuePct) + '%"></div></div>' +
    '<div class="dna-bar-value">' + esc(valueText != null ? valueText : valuePct + '%') + '</div>' +
    '</div>';
}

// Ring/donut chart — SVG, no library. Uses var(--accent) rather than
// a fixed color so the active arc stays visible in both themes
// (--accent swaps navy -> gold in dark mode already, same rule the
// rest of the app relies on for exactly this reason).
function donutChart(pctValue, centerLabel, centerSubLabel) {
  const r = 46;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, pctValue));
  const offset = circumference * (1 - clamped / 100);
  return '<svg viewBox="0 0 120 120" width="120" height="120">' +
    '<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="14"/>' +
    '<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="var(--accent)" stroke-width="14" stroke-dasharray="' + circumference.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" stroke-linecap="round" transform="rotate(-90 60 60)"/>' +
    '<text x="60" y="56" text-anchor="middle" fill="var(--text)" style="font-family:Fraunces,serif; font-size:22px; font-weight:600;">' + esc(centerLabel) + '</text>' +
    '<text x="60" y="73" text-anchor="middle" fill="var(--gray)" style="font-family:Outfit,sans-serif; font-size:9px;">' + esc(centerSubLabel) + '</text>' +
    '</svg>';
}

// Every DNA "widget" is its own card with a title + (i) tooltip —
// mirrors the mockup's per-metric card layout instead of one long
// scroll of sections inside a single mega-card.
function dnaCard(title, tooltipText, innerHtml, extraClass) {
  return '<div class="card' + (extraClass ? ' ' + extraClass : '') + '">' +
    '<div class="widget-header"><h3 style="margin:0;">' + esc(title) + '</h3>' + infoIcon(tooltipText) + '</div>' +
    innerHtml +
    '</div>';
}

function fmtHours(h) {
  if (h == null) return null;
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  return whole + 'h ' + String(mins).padStart(2, '0');
}

// Synthesizes the 4 headline KPIs (format, catalogue breadth /
// concentration, rediffusion) into one plain-language sentence — a
// first pass at what was earlier proposed as "libellés qualitatifs"
// (discussed but left unimplemented pending calibration). Thresholds
// below are a STARTING POINT, not calibrated against real channel
// data — documented explicitly here, as actual numbers rather than
// buried magic constants, so they're easy to find and retune together
// once real usage shows whether they're too strict/lenient.
function synthesizeDnaKpiSentence(dna) {
  // Degenerate case: genuinely no program data to characterize.
  // Without this guard, the thresholds below still "match" something
  // (0% concentration falls into the "large catalogue" bucket, 0%
  // rediffusion falls into "contenu majoritairement inédit") and
  // produce a confidently-worded but nonsensical sentence like "large
  // catalogue (0 titre)" — misleading rather than merely unhelpful.
  if (!dna.unique_title_count) {
    return t('dna_kpi_sentence_no_data');
  }

  const parts = [];

  const m = dna.median_duration_minutes;
  const formatLabel = m == null ? null : m < 15 ? t('dna_format_very_short') : m < 45 ? t('dna_format_standard') : m < 90 ? t('dna_format_long') : t('dna_format_very_long');
  parts.push(formatLabel ? t('dna_grid_in_format') + formatLabel : t('dna_grid'));

  const c = dna.top5_airtime_pct;
  const concLabel = c > 60 ? t('dna_conc_few_titles') : c > 30 ? t('dna_conc_moderate') : t('dna_conc_large_catalogue');
  parts.push(concLabel + ' (' + dna.unique_title_count + ' ' + (dna.unique_title_count > 1 ? t('dna_titles_plural') : t('dna_titles_singular')) + ')');

  let sentence = parts.join(', ');

  // Explicit caveat rather than a number when the sample is too short
  // to trust (is_short_sample — see the 48h threshold in dna.js): a
  // misleadingly confident-sounding % here would undermine the whole
  // sentence's credibility, exactly the trap the earlier "échantillon
  // court" KPI-foot warning already exists to avoid.
  if (dna.is_short_sample) {
    sentence += t('dna_kpi_sentence_short_sample_suffix');
  } else if (dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    const repLabel = r < 20 ? t('dna_repeat_mostly_new') : r < 50 ? t('dna_repeat_moderate') : t('dna_repeat_high');
    sentence += ', ' + repLabel;
  }

  return sentence + '.';
}

// "Programming Insights & Recommendations" — deterministic, threshold-
// based observations synthesized from the DNA metrics already
// computed above, phrased as OBSERVATION -> IMPLICATION -> OPTION,
// never "error -> fix" and never an automatic value judgment ("this
// is bad"). A channel deliberately built around a handful of core
// titles isn't wrong, it's a choice — the phrasing always leaves room
// for that reading rather than asserting a problem. At most one
// recommendation per axis (repeat pressure, catalogue concentration,
// daypart differentiation), which naturally keeps this within 3-5
// items without separate ranking/truncation logic being needed yet.
// Thresholds are a FIRST PASS, not calibrated against real channel
// data — documented as literal numbers so they're easy to find and
// retune together once real usage shows whether they're right.
function buildProgrammingInsights(dna) {
  const insights = [];

  // Axis 1 — repeat pressure. Only evaluated with enough time span to
  // trust the underlying number (same is_short_sample guard already
  // used by the Rotation card's own caveat) — a recommendation built
  // on a number we already know isn't reliable yet would be worse
  // than no recommendation at all.
  if (!dna.is_short_sample && dna.repeat_airtime_pct != null) {
    const r = dna.repeat_airtime_pct;
    if (r > 60) {
      const intervalClause = dna.median_reair_interval_hours != null
        ? t('dna_insight_high_repeat_interval_prefix') + fmtHours(dna.median_reair_interval_hours)
        : '';
      insights.push({
        title: t('dna_insight_high_repeat_title'),
        body: r + t('dna_insight_high_repeat_body_mid') + intervalClause + t('dna_insight_high_repeat_body_suffix'),
      });
    } else if (r < 20) {
      insights.push({
        title: t('dna_insight_low_repeat_title'),
        body: t('dna_insight_low_repeat_body_prefix') + r + t('dna_insight_low_repeat_body_suffix'),
      });
    }
  }

  // Axis 2 — catalogue concentration. Requires MORE than 5 unique
  // titles before evaluating "top 5" concentration at all — with 5 or
  // fewer titles total, "the top 5" trivially IS the whole catalogue
  // (100% by construction), which would flag "forte concentration" on
  // a channel where that framing is meaningless, not a real finding.
  if (dna.top5_airtime_pct != null && dna.unique_title_count > 5) {
    const c = dna.top5_airtime_pct;
    if (c > 60) {
      insights.push({
        title: t('dna_insight_high_conc_title'),
        body: t('dna_insight_high_conc_body_prefix') + c + t('dna_insight_high_conc_body_suffix'),
      });
    } else if (c < 25) {
      insights.push({
        title: t('dna_insight_low_conc_title'),
        body: t('dna_insight_low_conc_body_prefix') + c + t('dna_insight_low_conc_body_mid') + dna.unique_title_count + t('dna_insight_low_conc_body_suffix'),
      });
    }
  }

  // Axis 3 — daypart differentiation, made possible by Daypart DNA
  // (1.5.43). Needs at least 2 dayparts carrying real data with a
  // known dominant category — comparing "the schedule at 3am" to "the
  // schedule at 8pm" needs both to actually exist in the sample.
  if (dna.daypart_dna) {
    const withData = dna.daypart_dna.filter((d) => d.program_count > 0 && d.top_category);
    if (withData.length >= 2) {
      const distinctTopCategories = new Set(withData.map((d) => d.top_category.name));
      if (distinctTopCategories.size === 1) {
        const catName = [...distinctTopCategories][0];
        insights.push({
          title: t('dna_insight_low_differentiation_title'),
          body: '"' + catName + '"' + t('dna_insight_low_differentiation_body_suffix'),
        });
      } else {
        const detail = withData.map((d) => d.label.split(' ')[0] + ' : ' + d.top_category.name).join(', ');
        insights.push({
          title: t('dna_insight_good_differentiation_title'),
          body: t('dna_insight_good_differentiation_body_prefix') + detail + t('dna_insight_good_differentiation_body_suffix'),
        });
      }
    }
  }

  return insights.slice(0, 5); // belt-and-braces cap — at most 3 can realistically fire today (one per mutually exclusive axis), kept explicit for when a future axis is added
}

// One "most repeated" row: thumbnail + title + count badge (right-
// justified) + chevron, collapsible to reveal the same detail layout
// as the timeline's own click-to-detail panel (tl-details classes,
// reused as-is for visual consistency rather than a parallel style).
const MAX_AIRINGS_SHOWN = 12;
function repeatedItemRow(r, idx, channelId) {
  const thumbHtml = r.image_url
    ? '<img class="repeated-thumb" src="' + esc(r.image_url) + '" loading="lazy" onerror="this.outerHTML=\\'<div class=&quot;repeated-thumb repeated-thumb-empty&quot;></div>\\'">'
    : '<div class="repeated-thumb repeated-thumb-empty"></div>';

  let html = '<div class="repeated-item">';
  html += '<button type="button" class="repeated-row" onclick="toggleRepeatedItem(this)">';
  html += thumbHtml;
  html += '<span class="repeated-title">' + esc(r.title) + '</span>';
  html += '<span class="tag repeated-count">x' + r.count + '</span>';
  html += '<span class="repeated-chevron">\u2304</span>';
  html += '</button>';

  const catText = (r.category && r.category.length) ? r.category.join(', ') : '\u2014';
  let detailsInner = '<div class="tl-details-img">' + (r.image_url ? '<img src="' + esc(r.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</div>';
  detailsInner += '<div class="tl-details-body">';
  detailsInner += '<div class="tl-details-title">' + esc(r.title) + '</div>';
  if (r.subtitle) detailsInner += '<div class="tl-details-subtitle">' + esc(r.subtitle) + '</div>';
  detailsInner += '<div class="tl-details-meta">' + (r.duration_minutes != null ? r.duration_minutes + ' min · ' : '') + esc(t('tl_genre_label')) + esc(catText) + (r.language ? ' · ' + esc(r.language) : '') + '</div>';
  if (r.description) detailsInner += '<div class="tl-details-desc">' + esc(r.description) + '</div>';
  if (r.airings && r.airings.length) {
    const shown = r.airings.slice(0, MAX_AIRINGS_SHOWN).map((a) => {
      const ms = Date.parse(a.start);
      return tlFmtDay(ms) + ' ' + tlFmtHM(ms);
    }).join(', ');
    const overflow = r.airings.length > MAX_AIRINGS_SHOWN ? ' +' + (r.airings.length - MAX_AIRINGS_SHOWN) + t('dna_more_suffix') : '';
    detailsInner += '<div class="repeated-airings"><strong>' + r.airings.length + ' ' + (r.airings.length > 1 ? t('dna_airings_plural') : t('dna_airings_singular')) + '</strong> (' + tzLabel() + ') : ' + esc(shown) + esc(overflow) + '</div>';
  }
  // Content Intelligence entry point (Phase 1 — Exposure + Rotation).
  // Switches to the dedicated Content tab and pre-selects this exact
  // title there (window.goToContentIntelligence, client/content-view.js)
  // rather than expanding inline — the tab has its own selector as the
  // primary entry point, this is the second one. Only rendered when a
  // channelId is actually known (defensive — repeatedItemRow always
  // receives one in practice, both call sites in renderDnaBody pass it
  // through).
  if (channelId) {
    detailsInner += '<button type="button" class="btn btn-ghost" style="margin-top:10px;" data-title="' + esc(r.title) + '" data-channel-id="' + esc(channelId) + '" onclick="goToContentIntelligence(this)">' + esc(t('dna_analyze_this_content')) + '</button>';
  }
  detailsInner += '</div>';

  html += '<div class="tl-details repeated-details hidden">' + detailsInner + '</div>';
  html += '</div>';
  return html;
}

window.toggleRepeatedItem = function (btn) {
  const item = btn.closest('.repeated-item');
  if (!item) return;
  const details = item.querySelector('.repeated-details');
  const chevron = btn.querySelector('.repeated-chevron');
  const willOpen = details.classList.contains('hidden');
  details.classList.toggle('hidden', !willOpen);
  if (chevron) chevron.textContent = willOpen ? '\u2303' : '\u2304';
};

// 1.10.70 : carte visuelle de programme (m\u00eame logique que le d\u00e9tail de la frise : visuel 16:9, titre, m\u00e9ta).
function dnaProgramCards(items, badgeFn) {
  let html = '<div class="dna-pcards">';
  for (const it of items) {
    const img = it.image_url
      ? '<img src="' + esc(it.image_url) + '" loading="lazy" onerror="this.style.visibility=\\'hidden\\'">'
      : '';
    const cat = it.category && it.category.length ? it.category.slice(0, 2).join(', ') : '';
    html += '<div class="dna-pcard"><div class="dna-pcard-img">' + img + '<span class="tag dna-pcard-badge">' + esc(badgeFn(it)) + '</span></div>' +
      '<div class="dna-pcard-title">' + esc(it.title) + '</div>' +
      '<div class="dna-pcard-meta">' + esc((it.duration_minutes != null ? it.duration_minutes + ' min' : '') + (it.duration_minutes != null && cat ? ' \u00b7 ' : '') + cat) + '</div></div>';
  }
  return html + '</div>';
}

function renderDnaBody(dna, channelId, trend) {
  if (!dna) return '<div class="card"><div class="empty">' + esc(t('dna_no_data_for_period')) + '</div></div>';

  const uniqueTitleSparkline = trend ? renderSparkline(trend.map((t) => t.unique_title_count)) : '';
  const repetitionRateSparkline = trend ? renderSparkline(trend.map((t) => t.repetition_rate_pct)) : '';
  const top5Sparkline = trend ? renderSparkline(trend.map((t) => t.top5_airtime_pct)) : '';

  let html = '<div class="card">';
  html += '<p class="dna-kpi-summary">' + esc(synthesizeDnaKpiSentence(dna)) + '</p>';
  html += '<div class="kpi-row">';
  html += kpiCard(t('dna_kpi_format'), dna.median_duration_minutes != null ? dna.median_duration_minutes + ' min' : '—', dna.mean_duration_minutes != null ? t('dna_kpi_format_foot_prefix') + dna.mean_duration_minutes + ' min' : '', t('dna_kpi_format_tooltip'));
  html += kpiCard(t('dna_kpi_repetition_rate'), dna.repetition_rate_pct + '%', dna.is_short_sample ? t('dna_short_sample_warning') : dna.repeat_airtime_pct + t('dna_kpi_repetition_rate_foot_suffix'), t('dna_kpi_repetition_rate_tooltip') + (repetitionRateSparkline ? t('dna_trend_below_suffix') : ''), repetitionRateSparkline);
  html += kpiCard(t('dna_kpi_concentration'), dna.top5_airtime_pct + '%', t('dna_kpi_concentration_foot_prefix') + dna.top10_airtime_pct + '%', t('dna_kpi_concentration_tooltip') + (top5Sparkline ? t('dna_trend_below_suffix') : ''), top5Sparkline);
  html += kpiCard(t('dna_kpi_breadth'), dna.unique_title_count, dna.airings_per_asset != null ? dna.airings_per_asset + t('dna_kpi_breadth_foot_suffix') : '', t('dna_kpi_breadth_tooltip') + (uniqueTitleSparkline ? t('dna_trend_below_suffix') : ''), uniqueTitleSparkline);
  html += '</div>';
  html += '</div>';

  // --- Format & rythme + Rotation, side by side ---
  let formatBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_format_body_intro')) + '</p>';
  if (dna.duration_histogram && dna.duration_histogram.length > 1) {
    formatBody += '<p class="hint" style="margin-bottom:8px;">' + esc(t('dna_format_body_quintiles_note')) + '</p>';
    for (const b of dna.duration_histogram) formatBody += dnaBarRow(b.label + ' min', b.pct, b.count + ' ' + (b.count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')));
  } else {
    for (const d of dna.duration_profile) formatBody += dnaBarRow(d.label, d.pct, d.count + ' ' + (d.count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')));
  }

  if (dna.format_extremes) {
    formatBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_shortest')) + '</div>' + dnaProgramCards(dna.format_extremes.shortest, (it) => it.duration_minutes + ' min');
    formatBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_longest')) + '</div>' + dnaProgramCards(dna.format_extremes.longest, (it) => it.duration_minutes + ' min');
  }

  let rotationBody = '<div style="display:flex; align-items:center; gap:20px; flex-wrap:wrap;">';
  rotationBody += donutChart(dna.repeat_airtime_pct, dna.repeat_airtime_pct + '%', t('dna_donut_rediffusion_label'));
  rotationBody += '<div style="flex:1; min-width:160px; display:flex; flex-direction:column; gap:6px; font-size:12.5px;">';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_programmes_plural_cap')) + '</span><strong>' + dna.program_count + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_unique_titles')) + '</span><strong>' + dna.unique_title_count + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_median_reair_interval')) + '</span><strong>' + (fmtHours(dna.median_reair_interval_hours) || '—') + '</strong></div>';
  rotationBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_reairs_under_24h')) + '</span><strong>' + (dna.reairs_within_24h_pct != null ? dna.reairs_within_24h_pct + '%' : '—') + '</strong></div>';
  rotationBody += '</div></div>';
  if (dna.is_short_sample) {
    rotationBody += '<div class="short-sample-note">' + esc(t('dna_short_sample_note_prefix')) + fmtHours(dna.sample_span_hours) + esc(t('dna_short_sample_note_suffix')) + '</div>';
  }

  if (dna.rotation_leaders && dna.rotation_leaders.length) {
    rotationBody += '<div class="dna-pcards-label">' + esc(t('dna_cards_fastest_rotation')) + '</div>' + dnaProgramCards(dna.rotation_leaders, (it) => (fmtHours(it.median_interval_hours) || '') + ' \u00b7 x' + it.count);
  }

  html += '<div class="two-col">';
  html += dnaCard(t('dna_card_format_title'), t('dna_card_format_tooltip'), formatBody);
  html += dnaCard(t('dna_card_rotation_title'), t('dna_card_rotation_tooltip'), rotationBody);
  html += '</div>';

  // --- Catalogue breadth & concentration + Schedule architecture, side by side ---
  let breadthBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_breadth_body_intro')) + '</p>';
  breadthBody += dnaBarRow(t('dna_top5_titles'), dna.top5_airtime_pct);
  breadthBody += dnaBarRow(t('dna_top10_titles'), dna.top10_airtime_pct);
  // Only shown past 10 unique titles — below that, "top 20" is
  // trivially identical to "top 10" (or even top 5), adding a row
  // that repeats the same number rather than new information.
  if (dna.unique_title_count > 10) breadthBody += dnaBarRow(t('dna_top20_titles'), dna.top20_airtime_pct);
  breadthBody += '<div style="display:flex; justify-content:space-between; margin-top:10px; font-size:12.5px;"><span class="hint" style="margin:0;">' + esc(t('dna_unique_titles')) + '</span><strong>' + dna.unique_title_count + '</strong></div>';
  breadthBody += '<div style="display:flex; justify-content:space-between; font-size:12.5px;"><span class="hint" style="margin:0;">' + esc(t('dna_airings_per_title')) + '</span><strong>' + (dna.airings_per_asset != null ? dna.airings_per_asset : '—') + '</strong></div>';

  const histForRange = (dna.duration_histogram && dna.duration_histogram.length) ? dna.duration_histogram : null;
  const shortestLabel = histForRange ? histForRange[0].label : dna.duration_profile[0]?.label;
  const longestLabel = histForRange ? histForRange[histForRange.length - 1].label : dna.duration_profile[dna.duration_profile.length - 1]?.label;
  let scheduleBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_schedule_body_intro')) + '</p>';
  scheduleBody += '<div style="display:flex; flex-direction:column; gap:6px; font-size:12.5px;">';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_mean_duration')) + '</span><strong>' + (dna.mean_duration_minutes != null ? dna.mean_duration_minutes + ' min' : '—') + '</strong></div>';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_median_duration')) + '</span><strong>' + (dna.median_duration_minutes != null ? dna.median_duration_minutes + ' min' : '—') + '</strong></div>';
  scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_shortest_to_longest')) + '</span><strong>' + esc((shortestLabel || '—') + ' \u2192 ' + (longestLabel || '—')) + '</strong></div>';
  // Schedule Architecture — blocs homogènes + taux d'alternance,
  // seulement si assez de programmes chronologiquement situés pour que
  // ça veuille dire quelque chose (voir MIN_PROGRAMS_FOR_SCHEDULE_ARCHITECTURE
  // côté serveur, buildScheduleArchitecture retourne null en dessous).
  if (dna.schedule_architecture) {
    const sa = dna.schedule_architecture;
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_homogeneous_blocks')) + '</span><strong>' + sa.block_count + '</strong></div>';
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_avg_block_length')) + '</span><strong>' + sa.avg_block_length_programs + ' ' + (sa.avg_block_length_programs > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) + '</strong></div>';
    scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_longest_block')) + '</span><strong>' + esc((sa.longest_block.category || t('dna_no_category')) + ' \u00b7 ' + sa.longest_block.program_count + ' ' + t('dna_programmes_plural')) + '</strong></div>';
    if (sa.alternation_pct != null) {
      scheduleBody += '<div style="display:flex; justify-content:space-between;"><span class="hint" style="margin:0;">' + esc(t('dna_alternation_rate')) + '</span><strong>' + sa.alternation_pct + '%</strong></div>';
    }
  }
  scheduleBody += '</div>';

  html += '<div class="two-col">';
  html += dnaCard(t('dna_card_breadth_title'), t('dna_card_breadth_tooltip'), breadthBody);
  html += dnaCard(t('dna_card_schedule_title'), t('dna_card_schedule_tooltip'), scheduleBody);
  html += '</div>';

  // --- Daypart DNA — "what's actually airing in each slice", including
  // its own "Antenne" column (pct_of_total) for how much airtime each
  // slice gets — a separate "Profil horaire" card showing exactly that
  // same per-slice % as bars used to sit here too (removed: pure
  // duplication of that one column, nothing this table doesn't already
  // say). One row per daypart: durée médiane, titres uniques,
  // concentration, et catégorie dominante — le genre d'écart qui peut
  // distinguer une chaîne "sport l'après-midi, nature la nuit" d'une
  // programmation uniforme 24/7, invisible dans un simple % d'antenne. ---
  if (dna.daypart_dna && dna.daypart_dna.some((d) => d.program_count > 0)) {
    let daypartDnaBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_daypart_body_intro')) + '</p>';
    daypartDnaBody += '<div class="rule-table-wrap"><table class="rule-table"><thead><tr>' +
      '<th>' + esc(t('dna_daypart_col_slot')) + '</th><th>' + esc(t('dna_daypart_col_airtime')) + '</th><th>' + esc(t('dna_median_duration')) + '</th><th>' + esc(t('dna_unique_titles')) + '</th><th>' + esc(t('dna_daypart_col_concentration')) + '</th><th>' + esc(t('dna_daypart_col_dominant_category')) + '</th>' +
      '</tr></thead><tbody>';
    for (const d of dna.daypart_dna) {
      const hasData = d.program_count > 0;
      daypartDnaBody += '<tr>' +
        '<td>' + esc(d.label) + '</td>' +
        '<td>' + esc(d.pct_of_total + '%') + '</td>' +
        '<td>' + (hasData && d.median_duration_minutes != null ? esc(d.median_duration_minutes + ' min') : '\u2014') + '</td>' +
        '<td>' + (hasData ? esc(String(d.unique_title_count)) : '\u2014') + '</td>' +
        '<td>' + (hasData ? esc(d.top5_airtime_pct + '%') : '\u2014') + '</td>' +
        '<td>' + (d.top_category ? esc(d.top_category.name + ' (' + d.top_category.pct + '%)') : '\u2014') + '</td>' +
        '</tr>';
    }
    daypartDnaBody += '</tbody></table></div>';
    html += dnaCard(t('dna_card_daypart_title'), t('dna_card_daypart_tooltip'), daypartDnaBody);
  }

  // --- Category mix + Rating mix, side by side ---
  if (dna.top_categories.length || dna.rating_mix.length) {
    let categoryBody = dna.top_categories.length
      ? dna.top_categories.map((c) => dnaBarRow(c.name, c.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_usable_category')) + '</div>';
    let ratingBody = dna.rating_mix.length
      ? dna.rating_mix.map((r) => dnaBarRow(r.value, r.pct)).join('')
      : '<div class="empty">' + esc(t('dna_no_rating_variance')) + '</div>';
    if (dna.rating_mix.length) {
      ratingBody += dna.rating_system
        ? '<div class="hint" style="margin-top:8px;">' + esc(t('dna_rating_scale_declared_prefix')) + '<strong>' + esc(dna.rating_system) + '</strong></div>'
        : '<div class="short-sample-note">' + esc(t('dna_rating_scale_not_declared')) + '</div>';
    }

    html += '<div class="two-col">';
    html += dnaCard(t('dna_card_category_title'), t('dna_card_category_tooltip'), categoryBody);
    html += dnaCard(t('dna_card_rating_title'), t('dna_card_rating_tooltip'), ratingBody);
    html += '</div>';
  }

  if (dna.franchise_groups && dna.franchise_groups.length) {
    let franchiseBody = '<p class="hint" style="margin-bottom:8px;">' + esc(t('dna_franchise_body_intro')) + '</p>';
    for (const f of dna.franchise_groups) franchiseBody += dnaBarRow(f.name, f.pct, f.distinct_episode_count + ' ' + (f.distinct_episode_count > 1 ? t('dna_distinct_episodes_plural') : t('dna_distinct_episodes_singular')));
    html += dnaCard(t('dna_card_franchise_title'), t('dna_card_franchise_tooltip'), franchiseBody);
  }

  if (dna.most_repeated.length) {
    let repeatedBody = '<div class="repeated-list">';
    for (let i = 0; i < dna.most_repeated.length; i++) repeatedBody += repeatedItemRow(dna.most_repeated[i], i, channelId);
    repeatedBody += '</div>';
    html += dnaCard(t('dna_card_most_repeated_title'), t('dna_card_most_repeated_tooltip'), repeatedBody);
  }

  if (dna.languages.length) {
    let langBody = dna.languages.map((l) => dnaBarRow(l.name, l.pct)).join('');
    html += dnaCard(t('dna_card_languages_title'), t('dna_card_languages_tooltip'), langBody);
  }

  if (dna.top_keywords.length) {
    let kwBody = '<div class="dna-keywords">';
    for (const k of dna.top_keywords) kwBody += '<span class="tag" title="' + k.count + ' ' + t('dna_occurrences') + '">' + esc(k.word) + '</span>';
    kwBody += '</div>';
    html += dnaCard(t('dna_card_keywords_title'), t('dna_card_keywords_tooltip'), kwBody);
  }

  // --- Programming Insights & Recommendations — closing synthesis,
  // deliberately last: everything above is descriptive ("voici les
  // chiffres"), this section alone is prescriptive ("voici ce que ça
  // implique"). Only rendered when at least one axis actually has
  // something to say — an empty "no insights" card would be noise. ---
  const insights = buildProgrammingInsights(dna);
  if (insights.length) {
    let insightsBody = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_insights_body_intro')) + '</p>';
    insightsBody += insights.map((ins) =>
      '<div class="insight-item"><div class="insight-title">' + esc(ins.title) + '</div><div class="insight-body">' + esc(ins.body) + '</div></div>'
    ).join('');
    html += dnaCard(t('dna_card_insights_title'), t('dna_card_insights_tooltip'), insightsBody, 'next-layer-card');
  }

  return html;
}

function dnaDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

function renderDna(dna, channelId, hasLiveCheck) {
  // hasLiveCheck: true from a fresh /doctor run (dna may still be null
  // if the feed had no programs — preserve the original "nothing to
  // show" behavior in that case). False when entering via the
  // memorized channel picker: no live parse happened at all, so
  // "Aujourd'hui" (the live-check mode) wouldn't mean anything —
  // default straight to "Une semaine".
  if (!dna && !hasLiveCheck && !channelId) return '';
  if (!dna && hasLiveCheck) return '';

  let html = '<div class="card">';
  html += '<div class="widget-header"><h3 style="margin-bottom:0;">' + esc(t('dna_title')) + '</h3>' + infoIcon(t('dna_title_tooltip')) + '</div>';
  html += '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_subtitle')) + '</p>';

  if (channelId) {
    html += '<div class="dna-scope-row">';
    html += '<label>' + esc(t('dna_period_label')) + ' <select id="dnaScopeSelect">';
    if (hasLiveCheck) html += '<option value="current">' + esc(t('today')) + '</option>';
    html += '<option value="week"' + (hasLiveCheck ? '' : ' selected') + '>' + esc(t('dna_scope_week')) + '</option>';
    html += '<option value="90d">' + esc(t('dna_scope_90d')) + '</option>';
    html += '</select></label>';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaPrevWeekBtn" title="' + esc(t('hm_prev_week_title')) + '">\u2190 ' + esc(t('week')) + '</button>';
    html += '<input type="date" id="dnaWeekStart" class="' + (hasLiveCheck ? 'hidden' : '') + '" value="' + dnaDefaultWeekStart() + '">';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaNextWeekBtn" title="' + esc(t('hm_next_week_title')) + '">' + esc(t('week')) + ' \u2192</button>';
    html += '<button type="button" class="icon-btn ' + (hasLiveCheck ? 'hidden' : '') + '" id="dnaTodayBtn" title="' + esc(t('hm_back_to_week_title')) + '">' + esc(t('today')) + '</button>';
    html += '</div>';
  }

  // Tags IAB (mapping auto + règles mots-clés) — déplacés ici depuis
  // l'onglet Programmes sur demande explicite de Cédric (2026-08-25) :
  // "l'interface est tres confuse. lancer le mapping et reglage mot
  // cles devraient etre sur la meme ligne. les deux fonctions
  // devraient etre au niveau de l'analyse pas des programmes." Les
  // deux actions sur une seule ligne flex (voir .iab-mapping-row,
  // styles.js) ; le panneau de règles reste un panneau dépliable
  // séparé juste en dessous, pas sur cette même ligne (il porte son
  // propre formulaire, pas juste un bouton). Généré directement ici
  // (pas de toggle hidden/visible après coup comme avant) — renderDna
  // est déjà régénérée avec le bon channelId à chaque appel, donc
  // channelId && IS_ADMIN suffit comme condition, sans classe hidden
  // séparée à gérer.
  if (channelId && IS_ADMIN) {
    html += '<div class="iab-mapping-row">';
    html += '<button type="button" class="btn btn-ghost" id="iabAutoMapBtn">' + esc(t('dna_iab_auto_map_btn')) + '</button>';
    html += '<button type="button" class="btn btn-ghost" id="iabKeywordRulesToggleBtn">' + esc(t('dna_iab_keyword_rules_btn')) + '</button>';
    // Cédric, 2026-08-25 : "ca me dit 76 titres taggué, 45 sans
    // tags, mais aune possibilité de faire moi meme le complement de
    // tagging. je t'ai deja demandé de remplir cette zone." Bouton
    // toujours présent dans le markup (comme les deux autres) —
    // libellé et compte réels remplis par refreshIabMappingSummary
    // une fois le fetch résolu, pas de condition d'affichage
    // séparée à gérer ici.
    html += '<button type="button" class="btn btn-ghost hidden" id="iabUntaggedToggleBtn">' + esc(t('iab_complete_manually')) + '</button>';
    html += '<span class="hint" id="iabAutoMapStatus"></span>';
    html += '</div>';
    // Récapitulatif persistant — Cédric, 2026-08-25 : "une analyse
    // IAB est sauvegardé non? pourquoi ne rien affichier sur els
    // resultats actuels?" iabAutoMapStatus (au-dessus) reste vide
    // tant qu'on n'a pas cliqué sur le bouton dans CETTE session ;
    // celui-ci se charge dès l'ouverture de l'onglet, reflète l'état
    // réellement sauvegardé en base, indépendamment de tout clic.
    html += '<div class="hint" id="iabMappingSummary" style="margin-top:6px;"></div>';
    // Panneau de complétion manuelle — accordéon d'un item par titre
    // non tagué, réutilisant exactement le même motif visuel/JS que
    // "Programmes les plus rediffusés" (repeated-item/repeated-details/
    // repeated-chevron, window.toggleRepeatedItem) plutôt qu'un
    // nouveau composant. Chaque item ouvre son propre sélecteur de
    // tags + bouton Enregistrer — réutilise /admin/content-iab-tags/set,
    // déjà utilisée par le panneau par-titre de l'onglet Programmes.
    html += '<div class="iab-untagged-panel hidden" id="iabUntaggedPanel">';
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('dna_iab_untagged_hint')) + '</div>';
    // Cédric, 2026-08-25 (memocar, un EPG sans aucune donnée de
    // catégorie exploitable) : "il faudrait une option pour mapper
    // tous sur une categorie à choisir." Une seule catégorie
    // appliquée à TOUS les titres restants en un clic — réutilise
    // /admin/content-iab-tags/set-bulk, une vraie transaction D1
    // atomique, pas une boucle de 99 requêtes séparées côté client.
    html += '<div class="iab-untagged-bulk-row">';
    html += '<select id="iabUntaggedBulkCategorySelect"></select>';
    html += '<button type="button" class="btn btn-ghost" id="iabUntaggedBulkApplyBtn">' + esc(t('dna_iab_bulk_apply_btn')) + '</button>';
    html += '<span class="hint" id="iabUntaggedBulkStatus"></span>';
    html += '</div>';
    html += '<div class="repeated-list" id="iabUntaggedList"></div>';
    html += '</div>';
    html += '<div class="iab-keyword-rules-panel hidden" id="iabKeywordRulesPanel">';
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('dna_iab_keyword_rules_hint')) + '</div>';
    html += '<div id="iabKeywordRulesList"></div>';
    html += '<div class="iab-keyword-rules-add">';
    html += '<input type="text" id="iabKeywordRuleInput" placeholder="' + esc(t('dna_iab_keyword_placeholder')) + '">';
    html += '<select id="iabKeywordRuleCategorySelect"></select>';
    html += '<button type="button" class="btn btn-ghost" id="iabKeywordRuleAddBtn">' + esc(t('add')) + '</button>';
    html += '</div>';
    html += '<span class="hint" id="iabKeywordRuleStatus"></span>';
    html += '</div>';
  }

  html += '</div>';
  html += '<div id="dnaBody">' + (dna ? renderDnaBody(dna, channelId) : '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>') + '</div>';
  return html;
}

async function dnaRefresh(channelId, initialDna) {
  const select = document.getElementById('dnaScopeSelect');
  const body = document.getElementById('dnaBody');
  if (!select || !body) return;

  const scope = select.value;
  if (scope === 'current') {
    // "Aujourd'hui" (value="current", renamed from "Ce relevé" on
    // Cédric's request — clearer wording) is an ad-hoc live-check
    // snapshot, not a repeatable weekly bucket — there's no meaningful
    // "previous current-check" to trend against, so this mode never
    // gets sparklines (matches the Content tab's own "current"
    // exclusion for the same reason).
    body.innerHTML = renderDnaBody(initialDna, channelId);
    return;
  }

  let url = '/channel-dna?channel_id=' + encodeURIComponent(channelId) + '&range=' + scope;
  let weekStart = null;
  if (scope === 'week') {
    weekStart = document.getElementById('dnaWeekStart').value;
    if (!weekStart) return;
    url += '&week_start=' + encodeURIComponent(weekStart);
  }

  body.innerHTML = '<div class="card"><div class="empty">' + esc(t('hm_loading')) + '</div></div>';
  try {
    // Trend fetched in parallel with the main DNA request, never
    // chained after it — sparklines are decorative, so a slow or
    // failed trend fetch shouldn't add latency to (or block) the
    // primary view. week-only: range=90d has the same limitation the
    // Content tab's own trend already has (no earlier data exists
    // within this app's own 90-day retention window to compare a
    // "previous 90d" against).
    const trendUrl = scope === 'week' ? '/channel-dna-trend?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart) : null;
    const [res, trendRes] = await Promise.all([
      fetch(url, { headers: authHeaders() }),
      trendUrl ? fetch(trendUrl, { headers: authHeaders() }).catch(() => null) : Promise.resolve(null),
    ]);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      body.innerHTML = '<div class="card"><div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div></div>';
      return;
    }
    const data = await res.json();
    let trend = null;
    if (trendRes && trendRes.ok) {
      try {
        const trendData = await trendRes.json();
        trend = trendData.trend;
      } catch {
        // sparklines are decorative — a malformed trend response just means no sparkline, not a broken page
      }
    }
    let bodyHtml = renderDnaBody(data.dna, channelId, trend);
    if (data.truncated) {
      bodyHtml = '<p class="hint" style="margin-bottom:10px;">' + esc(t('dna_truncated_notice')) + '</p>' + bodyHtml;
    }
    body.innerHTML = bodyHtml;
  } catch {
    body.innerHTML = '<div class="card"><div class="empty">' + esc(t('week_view_network_error')) + '</div></div>';
  }
}

// ---------------------------------------------------------------------
// Tags IAB (mapping auto + règles mots-clés) — déplacés ici depuis
// content-view.js (onglet Programmes) sur demande explicite de Cédric
// (2026-08-25) : "l'interface est tres confuse. lancer le mapping et
// reglage mot cles devraient etre sur la meme ligne. les deux
// fonctions devraient etre au niveau de l'analyse pas des
// programmes." Markup généré par renderDna elle-même (voir plus
// haut, condition channelId && IS_ADMIN) ; le câblage vit ici,
// appelé depuis initDna. loadContentIabTagsCache/loadContentIntelligence
// (content-view.js) sont de vraies function declarations, donc
// hoisted et accessibles ici quel que soit l'ordre de concaténation
// du bundle final — même motif déjà utilisé par repeatedItemRow plus
// haut dans ce fichier, qui appelle goToContentIntelligence
// (content-view.js aussi) de la même façon.
// ---------------------------------------------------------------------
let keywordRulesCache = null; // { rules: [...], knownCategories: [...] } | null — global, pas par chaîne (la table n'a pas de channel_id)

// Cédric, 2026-08-25 (memocar) : "le bouton qui doit affcicher les
// tags de l'iAB ets vide". Deux vrais problèmes, jamais le même :
// (1) fetch() n'avait aucun timeout — si la réponse ne revient
// jamais du tout (pas d'erreur explicite, juste rien), l'await ne se
// termine jamais, et le panneau reste bloqué sur "Chargement…" pour
// toujours, sans qu'aucune erreur ne soit jamais levée à gérer. Un
// AbortController avec une vraie limite de temps garantit que cet
// await se termine toujours, dans un sens ou dans l'autre.
// (2) Un échec (timeout ou réponse non-ok) laissait keywordRulesCache
// à null, mais renderKeywordRulesList/renderKeywordRuleCategorySelect
// faisaient un early return silencieux sur ce cas — aucun message
// d'erreur visible nulle part, juste rien qui se passe. Corrigé plus
// bas, dans ces deux fonctions et dans le handler de clic.
const KEYWORD_RULES_FETCH_TIMEOUT_MS = 8000;

async function loadKeywordRulesCache() {
  if (!IS_ADMIN) {
    keywordRulesCache = null;
    return;
  }
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), KEYWORD_RULES_FETCH_TIMEOUT_MS);
    const res = await fetch('/admin/iab-keyword-rules', { headers: authHeaders(), signal: controller.signal });
    clearTimeout(timeoutId);
    if (!res.ok) {
      keywordRulesCache = null;
      return;
    }
    const data = await res.json();
    keywordRulesCache = { rules: data.rules || [], knownCategories: data.known_iab_categories || [] };
  } catch {
    keywordRulesCache = null;
  }
}

function renderKeywordRulesList() {
  const list = document.getElementById('iabKeywordRulesList');
  if (!list) return;
  if (!keywordRulesCache) {
    list.innerHTML = '<div class="empty">' + esc(t('iab_rules_loading_error')) + '</div>';
    return;
  }
  if (!keywordRulesCache.rules.length) {
    list.innerHTML = '<div class="empty" style="margin-bottom:8px;">' + esc(t('iab_no_rules_yet')) + '</div>';
    return;
  }
  list.innerHTML = keywordRulesCache.rules.map((r) =>
    '<div class="iab-keyword-rule-item">' +
      '<span class="tag iab-tag">' + esc(r.keyword) + ' \u2192 ' + esc(r.iab_label) + '</span>' +
      '<button type="button" class="btn btn-ghost iab-keyword-rule-delete" data-rule-id="' + esc(String(r.id)) + '">' + esc(t('users_delete')) + '</button>' +
    '</div>'
  ).join('');
}

function renderKeywordRuleCategorySelect() {
  const select = document.getElementById('iabKeywordRuleCategorySelect');
  if (!select) return;
  if (!keywordRulesCache) {
    select.innerHTML = '<option value="" disabled selected>' + esc(t('iab_error_retry')) + '</option>';
    return;
  }
  select.innerHTML = keywordRulesCache.knownCategories.map((c) =>
    '<option value="' + esc(c.code) + '">' + esc(c.label) + '</option>'
  ).join('');
}

function initKeywordRulesPanel() {
  const toggleBtn = document.getElementById('iabKeywordRulesToggleBtn');
  const panel = document.getElementById('iabKeywordRulesPanel');
  const list = document.getElementById('iabKeywordRulesList');
  const addBtn = document.getElementById('iabKeywordRuleAddBtn');
  const input = document.getElementById('iabKeywordRuleInput');
  const status = document.getElementById('iabKeywordRuleStatus');
  if (!toggleBtn || !panel) return;

  if (toggleBtn.dataset.wired !== 'true') {
    toggleBtn.dataset.wired = 'true';
    toggleBtn.addEventListener('click', async () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      if (opening && !keywordRulesCache) {
        status.textContent = t('hm_loading');
        status.className = 'hint';
        await loadKeywordRulesCache();
        if (!keywordRulesCache) {
          status.textContent = t('iab_rules_loading_error');
          status.className = 'hint err';
        } else {
          status.textContent = '';
        }
        renderKeywordRulesList();
        renderKeywordRuleCategorySelect();
      }
    });
  }

  if (addBtn && addBtn.dataset.wired !== 'true') {
    addBtn.dataset.wired = 'true';
    addBtn.addEventListener('click', async () => {
      const keyword = (input.value || '').trim();
      const select = document.getElementById('iabKeywordRuleCategorySelect');
      const iabCode = select ? select.value : '';
      if (!keyword || !iabCode) {
        status.textContent = t('iab_keyword_and_category_required');
        status.className = 'hint err';
        return;
      }
      addBtn.disabled = true;
      status.textContent = t('iab_adding');
      status.className = 'hint';
      try {
        const res = await fetch('/admin/iab-keyword-rules', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ keyword, iab_code: iabCode }),
        });
        const data = await res.json();
        if (!res.ok) {
          status.textContent = data.error || t('users_generic_error');
          status.className = 'hint err';
        } else {
          status.textContent = t('iab_rule_added');
          status.className = 'hint';
          input.value = '';
          await loadKeywordRulesCache();
          renderKeywordRulesList();
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
      } finally {
        addBtn.disabled = false;
      }
    });
  }

  if (list && list.dataset.wired !== 'true') {
    list.dataset.wired = 'true';
    list.addEventListener('click', async (e) => {
      const btn = e.target.closest('.iab-keyword-rule-delete');
      if (!btn) return;
      const ruleId = btn.dataset.ruleId;
      btn.disabled = true;
      status.textContent = t('iab_deleting');
      status.className = 'hint';
      try {
        const res = await fetch('/admin/iab-keyword-rules/' + encodeURIComponent(ruleId), {
          method: 'DELETE',
          headers: authHeaders(),
        });
        const data = await res.json();
        if (!res.ok) {
          status.textContent = data.error || t('iab_delete_error');
          status.className = 'hint err';
          btn.disabled = false;
        } else {
          status.textContent = t('iab_rule_deleted');
          status.className = 'hint';
          await loadKeywordRulesCache();
          renderKeywordRulesList();
        }
      } catch {
        status.textContent = t('adload_generic_network_error');
        status.className = 'hint err';
        btn.disabled = false;
      }
    });
  }
}

// Câble le bouton "Lancer le mapping IAB automatique" — channelId
// passé directement (contrairement à l'ancienne version dans
// content-view.js, qui le lisait depuis select.dataset.channelId, le
// sélecteur de titre de l'onglet Programmes — ici channelId est déjà
// le paramètre de initDna lui-même).
// Récapitulatif persistant des tags IAB déjà sauvegardés — Cédric,
// 2026-08-25 : "une analyse IAB est sauvegardé non? pourquoi ne rien
// affichier sur els resultats actuels?" et "il faut ici lister au
// moins les catégories non mappées pour faciliter le travail. là il
// faut devner, pointless!" Un vrai fetch, pas de cache partagé (rien
// d'autre ne consomme cette réponse) — appelé au chargement de
// l'onglet (initDna) et re-rafraîchi après un auto-map réussi, donc
// toujours le reflet réel de l'état sauvegardé en base, jamais
// seulement un message éphémère de session.
// Cache partagé de la dernière réponse de /admin/content-iab-tags —
// alimenté par refreshIabMappingSummary, consommé par
// renderIabUntaggedList (le panneau de complétion manuelle
// ci-dessous). Un seul fetch sert les deux usages, pas de requête
// séparée pour la liste des titres non tagués.
let iabMappingData = null;

async function refreshIabMappingSummary(channelId) {
  const el = document.getElementById('iabMappingSummary');
  const untaggedToggleBtn = document.getElementById('iabUntaggedToggleBtn');
  if (!el || !channelId) return;
  try {
    const res = typeof fetchIabTagsShared === 'function'
      ? await fetchIabTagsShared(channelId)
      : await fetch('/admin/content-iab-tags?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (!res.ok) {
      el.textContent = '';
      return;
    }
    const data = await res.json();
    iabMappingData = data;
    const taggedCount = (data.tagged || []).length;
    const manualCount = (data.tagged || []).filter((tag) => tag.source === 'manual').length;
    const untaggedCount = (data.untagged_titles || []).length;

    let html = taggedCount + ' ' + (taggedCount > 1 ? t('iab_titles_tagged_plural') : t('iab_titles_tagged_singular')) +
      (manualCount ? t('iab_manual_adjust_prefix') + manualCount + (manualCount > 1 ? t('iab_manual_adjust_plural') : t('iab_manual_adjust_singular')) + ')' : '') +
      ' \u00b7 ' + untaggedCount + ' ' + t('iab_untagged_suffix');

    const unmapped = data.unmapped_categories || [];
    if (unmapped.length) {
      html += ' ' + t('iab_unmapped_categories_prefix') +
        unmapped.map((u) => esc(u.category) + ' (' + u.title_count + ')').join(', ') + '.';
    }
    if (data.untagged_no_category_count) {
      html += ' ' + data.untagged_no_category_count + ' ' + (data.untagged_no_category_count > 1 ? t('iab_no_category_plural') : t('iab_no_category_singular')) +
        ' ' + t('iab_no_category_suffix');
    }
    el.innerHTML = html;

    // Cédric, 2026-08-25 : "ca me dit 76 titres taggué, 45 sans
    // tags, mais aune possibilité de faire moi meme le complement de
    // tagging." Le bouton n'existe (visible) que s'il y a réellement
    // quelque chose à compléter — pas de bouton pointant vers une
    // liste vide.
    if (untaggedToggleBtn) {
      if (untaggedCount > 0) {
        untaggedToggleBtn.textContent = t('iab_complete_manually') + ' (' + untaggedCount + ')';
        untaggedToggleBtn.classList.remove('hidden');
      } else {
        untaggedToggleBtn.classList.add('hidden');
      }
    }
    // La liste elle-même n'est reconstruite que si le panneau est
    // déjà ouvert (ex: après un enregistrement qui vient de
    // rafraîchir le récapitulatif) — sinon renderIabUntaggedList()
    // s'en charge à l'ouverture, pas la peine de la construire à
    // chaque refresh silencieux du récapitulatif.
    const panel = document.getElementById('iabUntaggedPanel');
    if (panel && !panel.classList.contains('hidden')) {
      renderIabUntaggedList();
    }
  } catch {
    el.textContent = '';
  }
}

// Construit l'accordéon des titres non tagués depuis le cache
// iabMappingData déjà chargé par refreshIabMappingSummary — jamais
// un fetch séparé. Réutilise exactement le même motif visuel/JS que
// "Programmes les plus rediffusés" (repeated-item/repeated-details/
// repeated-chevron, window.toggleRepeatedItem déjà défini plus haut
// dans ce même fichier généré).
function renderIabUntaggedList() {
  const list = document.getElementById('iabUntaggedList');
  const bulkSelect = document.getElementById('iabUntaggedBulkCategorySelect');
  if (!list || !iabMappingData) return;
  const untagged = iabMappingData.untagged_titles || [];
  const knownCategories = iabMappingData.known_iab_categories || [];
  // Cédric, 2026-08-25 (memocar) : "il faudrait une option pour
  // mapper tous sur une categorie à choisir." Rempli à chaque rendu
  // de la liste (pas seulement à l'ouverture), pour rester
  // synchronisé avec le vrai état — même source de vérité
  // (iabMappingData) que l'accordéon juste en dessous.
  if (bulkSelect) {
    bulkSelect.innerHTML = knownCategories.map((c) =>
      '<option value="' + esc(c.code) + '">' + esc(c.label) + '</option>'
    ).join('');
  }
  if (!untagged.length) {
    list.innerHTML = '<div class="empty">' + esc(t('iab_all_titles_tagged')) + '</div>';
    return;
  }
  list.innerHTML = untagged.map((title) => {
    const catHint = (title.categories && title.categories.length) ? title.categories.join(', ') : t('iab_no_editorial_category');
    let html = '<div class="repeated-item">';
    html += '<button type="button" class="repeated-row" onclick="toggleRepeatedItem(this)">';
    html += '<span class="repeated-title">' + esc(title.title) + '</span>';
    html += '<span class="hint" style="margin-left:auto; margin-right:8px;">' + esc(catHint) + '</span>';
    html += '<span class="repeated-chevron">\u2304</span>';
    html += '</button>';
    html += '<div class="tl-details repeated-details hidden">';
    html += '<div class="iab-tags-picker">';
    html += knownCategories.map((c) => '<label class="iab-tag-checkbox"><input type="checkbox" value="' + esc(c.code) + '"> ' + esc(c.label) + '</label>').join('');
    html += '</div>';
    html += '<button type="button" class="btn btn-ghost iab-untagged-save-btn" data-title="' + esc(title.title) + '">' + esc(t('save')) + '</button>';
    html += '<span class="hint iab-untagged-save-status" style="margin-left:10px;"></span>';
    html += '</div>';
    html += '</div>';
    return html;
  }).join('');
}

function initIabUntaggedPanel(channelId) {
  const toggleBtn = document.getElementById('iabUntaggedToggleBtn');
  const panel = document.getElementById('iabUntaggedPanel');
  const list = document.getElementById('iabUntaggedList');
  const bulkApplyBtn = document.getElementById('iabUntaggedBulkApplyBtn');
  const bulkSelect = document.getElementById('iabUntaggedBulkCategorySelect');
  const bulkStatus = document.getElementById('iabUntaggedBulkStatus');
  if (!toggleBtn || !panel || !list) return;

  if (toggleBtn.dataset.wired !== 'true') {
    toggleBtn.dataset.wired = 'true';
    toggleBtn.addEventListener('click', () => {
      const opening = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      if (opening) renderIabUntaggedList();
    });
  }

  // Cédric, 2026-08-25 (memocar, un EPG sans aucune donnée de
  // catégorie exploitable — refaire ça un par un pour 99 titres est
  // trop fastidieux) : "il faudrait une option pour mapper tous sur
  // une categorie à choisir." Une vraie confirmation avant l'action
  // (showConfirmModal, même motif déjà établi ailleurs pour les
  // actions destructives/irréversibles) — annonce le nombre réel de
  // titres concernés, pas un chiffre vague. Réutilise
  // /admin/content-iab-tags/set-bulk (1.8.33) — une vraie transaction
  // D1 atomique, jamais une boucle de requêtes séparées côté client.
  if (bulkApplyBtn && bulkApplyBtn.dataset.wired !== 'true') {
    bulkApplyBtn.dataset.wired = 'true';
    bulkApplyBtn.addEventListener('click', async () => {
      const code = bulkSelect ? bulkSelect.value : '';
      const knownCategories = (iabMappingData && iabMappingData.known_iab_categories) || [];
      const category = knownCategories.find((c) => c.code === code);
      const untaggedTitles = ((iabMappingData && iabMappingData.untagged_titles) || []).map((title) => title.title);
      if (!code || !category) {
        bulkStatus.textContent = t('iab_choose_category');
        bulkStatus.className = 'hint err';
        return;
      }
      if (!untaggedTitles.length) {
        bulkStatus.textContent = t('iab_no_untagged_title_to_map');
        bulkStatus.className = 'hint';
        return;
      }
      const confirmed = await showConfirmModal(
        t('iab_map_remaining_titles'),
        t('iab_apply_confirm_prefix') + category.label + t('iab_apply_confirm_mid') + untaggedTitles.length + ' ' + (untaggedTitles.length > 1 ? t('dna_titles_plural') : t('dna_titles_singular')) + t('iab_apply_confirm_suffix'),
        t('iab_map_button_prefix') + untaggedTitles.length + ' ' + (untaggedTitles.length > 1 ? t('dna_titles_plural') : t('dna_titles_singular'))
      );
      if (!confirmed) return;

      bulkApplyBtn.disabled = true;
      bulkStatus.textContent = t('iab_mapping_in_progress');
      bulkStatus.className = 'hint';
      try {
        const res = await fetch('/admin/content-iab-tags/set-bulk', {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
          body: JSON.stringify({ channel_id: channelId, titles: untaggedTitles, tags: [{ code }] }),
        });
        const data = await res.json();
        if (!res.ok) {
          bulkStatus.textContent = data.error || t('users_generic_error');
          bulkStatus.className = 'hint err';
          bulkApplyBtn.disabled = false;
          return;
        }
        bulkStatus.textContent = data.tagged_count + ' ' + (data.tagged_count > 1 ? t('iab_titles_mapped_plural') : t('iab_titles_mapped_singular')) + t('iab_mapped_to_prefix') + category.label + t('iab_mapped_to_suffix');
        bulkStatus.className = 'hint';
        // Rafraîchit le récapitulatif global — qui recharge aussi
        // iabMappingData, donc renderIabUntaggedList() (déjà appelée
        // dedans quand le panneau est ouvert) reconstruit la liste
        // avec la vraie liste vide, plutôt que de la vider ici à la
        // main en pariant qu'elle correspond exactement à ce qui a
        // été envoyé.
        await refreshIabMappingSummary(channelId);
        loadContentIabTagsCache(channelId);
      } catch {
        bulkStatus.textContent = t('adload_generic_network_error');
        bulkStatus.className = 'hint err';
      } finally {
        bulkApplyBtn.disabled = false;
      }
    });
  }

  if (list.dataset.wired === 'true') return;
  list.dataset.wired = 'true';
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('.iab-untagged-save-btn');
    if (!btn) return;
    const title = btn.dataset.title;
    const details = btn.closest('.repeated-details');
    const codes = Array.from(details.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => ({ code: cb.value }));
    const status = details.querySelector('.iab-untagged-save-status');
    if (!codes.length) {
      status.textContent = t('iab_choose_at_least_one_tag');
      status.className = 'hint err';
      return;
    }
    btn.disabled = true;
    status.textContent = t('iab_saving');
    status.className = 'hint';
    try {
      const res = await fetch('/admin/content-iab-tags/set', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId, title, tags: codes }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || t('users_generic_error');
        status.className = 'hint err';
        btn.disabled = false;
        return;
      }
      // Retire directement l'item de la liste plutôt que de tout
      // reconstruire — plus réactif, et évite de reconstruire 44
      // autres items pour un seul qui vient de changer d'état.
      const item = btn.closest('.repeated-item');
      if (item) item.remove();
      // Rafraîchit aussi le récapitulatif global (compte "sans tag"
      // + libellé du bouton), et le cache des tags par-titre (onglet
      // Programmes) — best-effort, même logique que l'auto-map.
      refreshIabMappingSummary(channelId);
      loadContentIabTagsCache(channelId);
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
      btn.disabled = false;
    }
  });
}

function initIabAutoMapButton(channelId) {
  const btn = document.getElementById('iabAutoMapBtn');
  if (!btn || btn.dataset.wired === 'true') return;
  btn.dataset.wired = 'true';
  btn.addEventListener('click', async () => {
    const status = document.getElementById('iabAutoMapStatus');
    if (!channelId) return;
    btn.disabled = true;
    status.textContent = t('iab_mapping_in_progress');
    status.className = 'hint';
    try {
      const res = await fetch('/admin/content-iab-tags/auto-map', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ channel_id: channelId }),
      });
      const data = await res.json();
      if (!res.ok) {
        status.textContent = data.error || t('users_generic_error');
        status.className = 'hint err';
      } else {
        const byKeyword = data.mapped_by_keyword || 0;
        status.textContent = data.mapped + ' ' + (data.mapped > 1 ? t('iab_titles_mapped_plural') : t('iab_titles_mapped_singular')) +
          (byKeyword ? t('iab_via_keyword_rule_prefix') + byKeyword + t('iab_via_keyword_rule_suffix') : '') +
          ' \u00b7 ' + data.skipped_manual + ' ' + t('iab_already_manually_adjusted') + ' \u00b7 ' + data.skipped_no_match + ' ' + t('iab_no_category_or_keyword');
        status.className = 'hint';
        // Rafraîchit le cache des tags IAB par titre (onglet
        // Programmes) — best-effort, jamais bloquant : l'utilisateur
        // n'est peut-être même pas sur cet onglet en ce moment.
        loadContentIabTagsCache(channelId);
        // Rafraîchit aussi le récapitulatif persistant juste
        // au-dessus, pour qu'il reflète immédiatement le nouvel état
        // sauvegardé, pas seulement au prochain chargement d'onglet.
        refreshIabMappingSummary(channelId);
      }
    } catch {
      status.textContent = t('adload_generic_network_error');
      status.className = 'hint err';
    } finally {
      btn.disabled = false;
    }
  });
}

function initDna(channelId, initialDna, hasLiveCheck) {
  initIabAutoMapButton(channelId);
  initKeywordRulesPanel();
  initIabUntaggedPanel(channelId);
  refreshIabMappingSummary(channelId);

  const select = document.getElementById('dnaScopeSelect');
  if (!select) return; // no channelId — selector wasn't rendered, "current" is all there is

  const dateInput = document.getElementById('dnaWeekStart');
  const todayBtn = document.getElementById('dnaTodayBtn');
  const prevWeekBtn = document.getElementById('dnaPrevWeekBtn');
  const nextWeekBtn = document.getElementById('dnaNextWeekBtn');

  // Shifts the week picker by whole weeks (7-day steps) — always
  // relative to whatever is CURRENTLY in the input, so repeated clicks
  // walk continuously backward/forward rather than always jumping
  // relative to today. Re-uses the exact same Monday-snap the date
  // input's own change handler already applies, so the displayed
  // value stays truthful about the week the server will actually
  // return no matter how it got there (typed, "Aujourd'hui", or these
  // buttons). Cédric's explicit request — the raw date input alone
  // technically already supported picking a future date (typing one
  // in directly works), but wasn't discoverable as a way to navigate
  // forward/backward through the channel's own known EPG history.
  function shiftWeek(deltaWeeks) {
    if (!dateInput.value) return;
    const current = new Date(dateInput.value + 'T00:00:00Z');
    const shifted = new Date(current.getTime() + deltaWeeks * 7 * 24 * 60 * 60 * 1000);
    dateInput.value = snapToMondayIso(shifted);
    dnaRefresh(channelId, initialDna);
  }

  select.addEventListener('change', () => {
    const isWeek = select.value === 'week';
    dateInput.classList.toggle('hidden', !isWeek);
    todayBtn.classList.toggle('hidden', !isWeek);
    if (prevWeekBtn) prevWeekBtn.classList.toggle('hidden', !isWeek);
    if (nextWeekBtn) nextWeekBtn.classList.toggle('hidden', !isWeek);
    dnaRefresh(channelId, initialDna);
  });
  dateInput.addEventListener('change', () => {
    // Re-snap whatever was manually picked to that week's Monday —
    // keeps the input's own displayed value truthful about the week
    // the server will actually return, rather than showing e.g. a
    // Wednesday while the grid silently renders the containing
    // Mon-Sun week.
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    dnaRefresh(channelId, initialDna);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = dnaDefaultWeekStart();
    dnaRefresh(channelId, initialDna);
  });
  if (prevWeekBtn) prevWeekBtn.addEventListener('click', () => shiftWeek(-1));
  if (nextWeekBtn) nextWeekBtn.addEventListener('click', () => shiftWeek(1));

  // Channel-only entry (no live check): dnaBody starts as "Chargement…"
  // and needs an actual fetch to populate it — the live-check path
  // already has real content from renderDnaBody(dna) in the initial
  // HTML, no redundant fetch needed there.
  if (!hasLiveCheck) dnaRefresh(channelId, initialDna);
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/dna-view.js',
  'DNA_VIEW_JS',
  dnaViewJs,
  '// dna-view.js (client) — renders report.dna (see lib/dna.js):\n' +
  '// category mix, dayparting, duration profile, repetition rate,\n' +
  '// dominant keywords, language mix. One snapshot in, one profile out\n' +
  '// — see lib/dna.js\'s header comment for the v1 scope decision.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// timeline.js (client) — horizontal EPG timeline: X-axis is time, one
// 4-hour window fills the page width, each program is a positioned
// block (image + title). Lives in the Analyse tab, alongside the DNA
// profile — both operate on the same last-analyzed report.programs.
// ---------------------------------------------------------------------
const timelineJs = `
let tlPrograms = [];
let tlChannelId = null;
let tlErrorStarts = new Set(); // start (ISO) of programs Doctor flagged as an error, on THIS check only
let tlWindowStart = null; // ms epoch (UTC), start of the visible 4h window
let tlLoadedStart = null; // ms epoch — bounds of what's currently in tlPrograms
let tlLoadedEnd = null;
// Ad break markers overlay (Cédric's explicit request) — deliberately
// NOT cached incrementally like tlLoadedStart/tlLoadedEnd above:
// break volume per 4h window is typically tiny, so a fresh fetch
// every time the window changes is cheap and far simpler than
// duplicating that whole range-caching machinery for a purely
// decorative overlay. Never blocks program rendering — fetched in
// parallel, rendered separately once it lands (see
// tlFetchAndRenderAdBreaks below).
let tlAdBreaks = [];
// SCTE-35 markers seen in the stream while someone played it (Stream
// tab, 1.9.105) and the intervals during which a session was watching.
let tlStreamEvents = [];
let tlStreamCoverage = [];
const TL_SCTE_MATCH_MS = 10000;
const TL_SCTE_SHIFT_MS = 90000;
const TL_WINDOW_MS = 4 * 60 * 60 * 1000;
// 1.10.51 : sous ce seuil (% de la fenêtre de 4 h, ~11 px), la vignette est un simple trait (sans image ni titre) pour ne pas paraître empiéter sur sa voisine.
const TL_NARROW_PCT = 0.8;
const TL_HOUR_MS = 60 * 60 * 1000;
// Cédric, 2026-08-30 : traduction complète de la Frise/Semaine —
// TL_DAY_NAMES/TL_MONTH_NAMES en fonctions (pas de vraies const
// figées) puisque la langue peut changer en cours de session
// (sélecteur FR/EN dans l'en-tête, sans rechargement) — une vraie
// const évaluée une seule fois au chargement resterait figée dans la
// langue initiale.
function tlDayNames() {
  return [0, 1, 2, 3, 4, 5, 6].map((i) => t('tl_day_' + i));
}
function tlMonthNames() {
  return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => t('tl_month_' + i));
}

function tlFmtHM(ms) {
  return tzHM(ms);
}

function tlFmtDay(ms) {
  const d = tzShift(ms);
  return tlDayNames()[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + tlMonthNames()[d.getUTCMonth()];
}

const LEFT_ARROW = '\u2190';
const RIGHT_ARROW = '\u2192';
const TODAY_LABEL = t('today');
const WEEK_TOGGLE_TOOLTIP = t('tl_week_toggle_tooltip');

function renderTimeline(programs, channelId) {
  const usable = (programs || []).filter((p) => p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)));
  // Render the shell even with zero programs as long as there's a
  // channelId to bootstrap from (channel picked from the memorized
  // list, no live check) — initTimeline() fills it in via its own
  // fetch. Only truly empty (no programs AND no channelId) skips the
  // card entirely.
  if (!usable.length && !channelId) return '';

  let html = '<div class="card">';
  html += '<div class="tl-header">';
  // Cedric, 2026-08-26 : nouveau toggle Frise/Semaine sur la meme
  // carte -- jamais deux cartes separees, jamais visibles en meme
  // temps. Frise reste le comportement historique par defaut.
  html += '<div style="display:flex; align-items:center; gap:8px;">';
  html += '<div class="view-toggle" id="tlViewToggle">';
  html += '<button type="button" class="view-toggle-btn active" data-view="frise">' + esc(t('tl_frise_tab')) + '</button>';
  html += '<button type="button" class="view-toggle-btn" data-view="week">' + esc(t('week')) + '</button>';
  html += '</div>';
  html += infoIcon(WEEK_TOGGLE_TOOLTIP);
  html += '</div>';
  html += '<div class="tl-nav" id="tlFriseNav">';
  html += '<button class="icon-btn" id="timelinePrevBtn" title="' + esc(t('tl_prev_4h_title')) + '">' + LEFT_ARROW + ' 4h</button>';
  html += '<span class="tl-window-label" id="timelineWindowLabel"></span>';
  html += '<button class="icon-btn" id="timelineNextBtn" title="' + esc(t('tl_next_4h_title')) + '">4h ' + RIGHT_ARROW + '</button>';
  html += '<button class="icon-btn" id="timelineTodayBtn" title="' + esc(t('tl_back_to_now_title')) + '">' + TODAY_LABEL + '</button>';
  html += '<input type="datetime-local" id="timelineDateJump" title="' + esc(t('tl_date_jump_title')) + '">';
  html += '</div>';
  html += '<div class="tl-nav hidden" id="tlWeekNav">';
  html += '<button class="icon-btn" id="weekPrevBtn" title="' + esc(t('tl_prev_week_title')) + '">' + LEFT_ARROW + ' ' + esc(t('week')) + '</button>';
  html += '<input type="date" id="weekStart" value="' + weekViewDefaultStart() + '">';
  html += '<button class="icon-btn" id="weekNextBtn" title="' + esc(t('tl_next_week_title')) + '">' + esc(t('week')) + ' ' + RIGHT_ARROW + '</button>';
  html += '<button class="icon-btn" id="weekTodayBtn" title="' + esc(t('tl_back_to_week_title')) + '">' + TODAY_LABEL + '</button>';
  html += '</div>';
  html += '</div>';
  html += '<p class="hint" id="tlFriseHint" style="margin-bottom:10px;">' + t('tl_frise_hint') + '</p>';
  html += '<p class="hint hidden" id="tlWeekHint" style="margin-bottom:10px;">' + t('tl_week_hint') + '</p>';

  html += '<div id="tlFriseView">';
  html += '<div class="tl-ruler" id="timelineRuler"></div>';
  html += '<div class="tl-adbreaks-ruler" id="timelineAdBreaksRuler"></div>';
  html += '<div class="tl-streambreaks-ruler hidden" id="timelineStreamBreaksRuler"></div>';
  html += '<div class="tl-stream-legend hidden" id="timelineStreamLegend"></div>';
  html += '<div class="tl-track-wrap">';
  html += '<div class="tl-track" id="timelineTrack"></div>';
  html += '</div>';
  html += '<div class="tl-details hidden" id="timelineDetails"></div>';
  html += '</div>';

  html += '<div id="tlWeekView" class="hidden">' + weekViewGridShell() + '</div>';

  html += '</div>';
  return html;
}

function tlRenderWindow() {
  const windowEnd = tlWindowStart + TL_WINDOW_MS;

  let rulerHtml = '';
  for (let h = 0; h <= 4; h++) {
    const leftPct = (h / 4) * 100;
    const isEdge = h === 0 || h === 4;
    rulerHtml += '<div class="tl-tick' + (isEdge ? ' tl-tick-edge' : '') + '" style="left:' + leftPct + '%;">';
    if (h < 4) rulerHtml += '<span class="tl-tick-label">' + tlFmtHM(tlWindowStart + h * TL_HOUR_MS) + '</span>';
    rulerHtml += '</div>';
    if (h < 4) {
      const halfPct = ((h + 0.5) / 4) * 100;
      rulerHtml += '<div class="tl-tick tl-tick-minor" style="left:' + halfPct + '%;"></div>';
    }
  }
  document.getElementById('timelineRuler').innerHTML = rulerHtml;

  const visible = tlPrograms
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => {
      const s = Date.parse(p.start), e = Date.parse(p.end);
      return e > tlWindowStart && s < windowEnd;
    });

  let blocksHtml = '';
  for (const { p, idx } of visible) {
    const realStart = Date.parse(p.start);
    const realEnd = Date.parse(p.end);
    const s = Math.max(realStart, tlWindowStart);
    const e = Math.min(realEnd, windowEnd);
    const leftPct = ((s - tlWindowStart) / TL_WINDOW_MS) * 100;
    const widthPct = Math.max(0.3, ((e - s) / TL_WINDOW_MS) * 100);
    const label = esc(p.title || t('tl_untitled')) + ' (' + tlFmtHM(realStart) + '\u2013' + tlFmtHM(realEnd) + ')';
    const img = p.image_url
      ? '<img class="tl-block-img" src="' + esc(p.image_url) + '" loading="lazy" onerror="this.classList.add(\\'tl-block-img-broken\\')">'
      : '<div class="tl-block-img tl-block-noimg"></div>';
    // Current-check errors from Doctor's flags (tlErrorStarts) OR
    // has_error persisted in D1 itself (historical blocks loaded via
    // /channel-history, which never went through THIS check's own
    // validation pass but carry their own stored flag — see
    // migrations/0003_error_flag.sql).
    const errorClass = ((tlErrorStarts.has(p.start) || p.has_error === true) ? ' tl-block-error' : '') + (widthPct < TL_NARROW_PCT ? ' tl-block-narrow' : '');
    blocksHtml += '<div class="tl-block' + errorClass + '" data-idx="' + idx + '" style="left:' + leftPct + '%; width:' + widthPct + '%;" title="' + label + '" onclick="tlShowDetails(this, ' + idx + ')">' +
      img +
      '<span class="tl-block-title">' + esc(p.title || t('tl_untitled')) + '</span>' +
      '</div>';
  }
  document.getElementById('timelineTrack').innerHTML = blocksHtml || '<div class="empty">' + esc(t('tl_empty_window')) + '</div>';

  document.getElementById('timelineWindowLabel').textContent = tlFmtDay(tlWindowStart) + ' \u00b7 ' + tlFmtHM(tlWindowStart) + '\u2013' + tlFmtHM(windowEnd);

  if (tlChannelId) {
    // History extension available — always let the user try; an empty
    // window speaks for itself rather than a permanently disabled button.
    document.getElementById('timelinePrevBtn').disabled = false;
    document.getElementById('timelineNextBtn').disabled = false;
  } else {
    // No channel_id on this report (malformed feed) — can't query
    // history, so fall back to the original static-bounds behavior.
    const dataStart = Math.floor(Date.parse(tlPrograms[0].start) / TL_HOUR_MS) * TL_HOUR_MS;
    const dataEnd = Date.parse(tlPrograms[tlPrograms.length - 1].end);
    document.getElementById('timelinePrevBtn').disabled = tlWindowStart <= dataStart;
    document.getElementById('timelineNextBtn').disabled = windowEnd >= dataEnd;
  }

  // The selected block (if any) may have scrolled out of the current
  // window — hide its detail panel rather than show a stale program.
  document.getElementById('timelineDetails').classList.add('hidden');
}

// Renders whatever is currently in tlAdBreaks against the CURRENTLY
// visible window — a separate pass from tlRenderWindow above,
// deliberately: tlAdBreaks arrives asynchronously (tlFetchAndRenderAdBreaks
// below) and may not be ready yet when tlRenderWindow itself first
// runs for a given window, so the two can't always be combined into
// one HTML string. Writes into #timelineAdBreaksOverlay, a STABLE
// sibling of #timelineTrack (see renderTimeline's own tl-track-wrap)
// that tlRenderWindow's own innerHTML rewrite never touches.
function tlRenderAdBreaks() {
  const ruler = document.getElementById('timelineAdBreaksRuler');
  if (!ruler) return;
  const windowEnd = tlWindowStart + TL_WINDOW_MS;

  let markersHtml = '';
  for (const b of tlAdBreaks) {
    const startMs = Date.parse(b.break_start);
    if (Number.isNaN(startMs)) continue;
    const durationMs = (b.break_duration_s || 0) * 1000;
    const endMs = startMs + durationMs;
    if (endMs <= tlWindowStart || startMs >= windowEnd) continue; // clipped out of the visible window entirely

    // Stream check: a break announced in the calendar while a session
    // was watching, with no SCTE-35 marker seen near it, is a missing
    // marker (red). Outside every watched interval nothing is claimed.
    const nearest = tlNearestStreamOut(startMs);
    const watched = tlStreamCoverage.some((c) => startMs >= Date.parse(c.start) && startMs <= Date.parse(c.end));
    const missing = watched && (nearest === null || Math.abs(nearest) > TL_SCTE_SHIFT_MS);
    const missCls = missing ? ' tl-adbreak-missing' : '';
    const missTip = missing ? ' \u2014 ' + t('tl_scte_tip_missing') : '';

    const clippedStart = Math.max(startMs, tlWindowStart);
    const leftPct = ((clippedStart - tlWindowStart) / TL_WINDOW_MS) * 100;
    const tipDate = tlFmtDay(startMs) + ' ' + tlFmtHM(startMs);

    if (durationMs > 0) {
      // A known duration -> a blue horizontal line (2px, in CSS)
      // spanning the break's real extent, clipped to the visible
      // window the same way programme blocks already are above.
      const clippedEnd = Math.min(endMs, windowEnd);
      const widthPct = Math.max(0.1, ((clippedEnd - clippedStart) / TL_WINDOW_MS) * 100);
      const tip = tipDate + ' \u2014 ' + Math.round(durationMs / 1000) + 's' + (b.avails_number ? ', ' + b.avails_number + ' avail' + (b.avails_number > 1 ? 's' : '') : '');
      markersHtml += '<div class="tl-adbreak-line' + missCls + '" style="left:' + leftPct + '%; width:' + widthPct + '%;" title="' + esc(tip + missTip) + '"></div>';
    } else {
      // No usable duration (missing/zero) -> a single 3px dot at the
      // break's start point instead of a zero-width line — Cédric's
      // explicit request for this exact fallback.
      const tip = tipDate + ' \u2014 ' + t('tl_unknown_duration');
      markersHtml += '<div class="tl-adbreak-dot' + missCls + '" style="left:' + leftPct + '%;" title="' + esc(tip + missTip) + '"></div>';
    }
  }
  ruler.innerHTML = markersHtml;
  tlRenderStreamBreaks();
}

// Signed gap (ms) between a calendar break start and the nearest
// SCTE-35 break-start marker seen in the stream; null when none.
function tlNearestStreamOut(startMs) {
  let best = null;
  for (const e of tlStreamEvents) {
    if (e.kind !== 'out') continue;
    const d = Date.parse(e.at) - startMs;
    if (best === null || Math.abs(d) < Math.abs(best)) best = d;
  }
  return best;
}

// Second lane under the imported breaks: one dot per SCTE-35 marker
// actually seen in the stream. Green = matches a calendar break (within
// 10 s), amber = shifted (within 90 s), blue = not in the calendar.
function tlRenderStreamBreaks() {
  const lane = document.getElementById('timelineStreamBreaksRuler');
  const legend = document.getElementById('timelineStreamLegend');
  if (!lane) return;
  const windowEnd = tlWindowStart + TL_WINDOW_MS;
  const outs = tlStreamEvents.filter((e) => e.kind === 'out');
  const hasData = outs.length > 0 || tlStreamCoverage.length > 0;
  // A channel with a stream URL always gets the lane, so the SCTE check
  // is discoverable: with no session in the window it says how to fill it.
  const src = (typeof sourcesAll !== 'undefined' && tlChannelId) ? sourcesAll.find((x) => x.channelId === tlChannelId) : null;
  const hasStream = Boolean(src && src.playerUrl);
  if (hasData || hasStream) lane.classList.remove('hidden'); else lane.classList.add('hidden');
  if (legend) { if (hasData || hasStream) legend.classList.remove('hidden'); else legend.classList.add('hidden'); }
  if (!hasData) {
    lane.innerHTML = '';
    if (legend) legend.innerHTML = hasStream ? '<span class="tl-sl-item">' + esc(t('tl_scte_empty')) + '</span>' : '';
    return;
  }
  let html = '';
  for (const e of outs) {
    const ms = Date.parse(e.at);
    if (Number.isNaN(ms) || ms < tlWindowStart || ms > windowEnd) continue;
    let nearest = null;
    for (const b of tlAdBreaks) {
      const d = ms - Date.parse(b.break_start);
      if (!Number.isNaN(d) && (nearest === null || Math.abs(d) < Math.abs(nearest))) nearest = d;
    }
    let cls = 'extra';
    let verdict = t('tl_scte_tip_extra');
    if (nearest !== null && Math.abs(nearest) <= TL_SCTE_MATCH_MS) { cls = 'ok'; verdict = t('tl_scte_tip_ok'); }
    else if (nearest !== null && Math.abs(nearest) <= TL_SCTE_SHIFT_MS) { cls = 'shift'; verdict = t('tl_scte_tip_shift') + ' ' + (nearest > 0 ? '+' : '') + Math.round(nearest / 1000) + ' s'; }
    const tip = tlFmtHM(ms) + (e.approx ? ' ~' : '') + ' \u2014 ' + (e.label || 'SCTE-35') + (e.duration_s != null ? ', ' + Math.round(e.duration_s) + ' s' : '') + ' \u2014 ' + verdict;
    const leftPct = ((ms - tlWindowStart) / TL_WINDOW_MS) * 100;
    html += '<div class="tl-streambreak-dot ' + cls + '" style="left:' + leftPct + '%;" title="' + esc(tip) + '"></div>';
  }
  lane.innerHTML = html;
  if (legend) {
    legend.innerHTML = '<span class="tl-sl-item"><i class="tl-streambreak-dot ok"></i>' + esc(t('tl_scte_leg_ok')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-streambreak-dot shift"></i>' + esc(t('tl_scte_leg_shift')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-streambreak-dot extra"></i>' + esc(t('tl_scte_leg_extra')) + '</span>' +
      '<span class="tl-sl-item"><i class="tl-adbreak-line tl-adbreak-missing tl-sl-line"></i>' + esc(t('tl_scte_leg_missing')) + '</span>';
  }
}

// Fetches break-level ad data (GET /channel-ad-load-breaks, already
// built for the Ads tab's own cross-reference — see routes/adload.js)
// for whatever window is CURRENTLY visible, then renders it as an
// overlay on the Timeline. No-ops silently for a channel with no
// break data at all (an empty array renders nothing) or no channelId
// yet. Guards against a race on rapid navigation: if the window has
// already moved on by the time this response lands, the now-stale
// result is discarded rather than painted onto the wrong window.
// SCTE-35 markers seen in the stream (Stream tab sessions) and the
// watched intervals, for the same window. Best effort: any failure just
// leaves the second lane hidden.
async function tlFetchStreamScte(windowStart, windowEnd) {
  const empty = { events: [], coverage: [] };
  try {
    const res = await fetch(
      '/channel-stream-scte?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(windowStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(windowEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (!res.ok) return empty;
    const data = await res.json();
    return { events: Array.isArray(data.events) ? data.events : [], coverage: Array.isArray(data.coverage) ? data.coverage : [] };
  } catch {
    return empty;
  }
}

async function tlFetchAndRenderAdBreaks(windowStart, windowEnd) {
  if (!tlChannelId) return;
  const streamPromise = tlFetchStreamScte(windowStart, windowEnd); // issued alongside the breaks request, not after it
  let breaks = [];
  try {
    const res = await fetch(
      '/channel-ad-load-breaks?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(windowStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(windowEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (res.ok) {
      const data = await res.json();
      breaks = data.breaks || [];
    }
  } catch {
    // best-effort — a failed/missing fetch just means no markers this time, never blocks the programme timeline itself
  }
  const streamResult = await streamPromise;
  const streamEvents = streamResult.events;
  const streamCoverage = streamResult.coverage;
  if (tlWindowStart !== windowStart) return; // the person has already navigated elsewhere — this response is stale
  tlAdBreaks = breaks;
  tlStreamEvents = streamEvents;
  tlStreamCoverage = streamCoverage;
  tlRenderAdBreaks();
}

window.tlShowDetails = function (el, idx) {
  const p = tlPrograms[idx];
  if (!p) return;

  document.querySelectorAll('.tl-block-active').forEach((e) => e.classList.remove('tl-block-active'));
  el.classList.add('tl-block-active');

  const startMs = Date.parse(p.start);
  const endMs = Date.parse(p.end);
  const minutes = Math.round((endMs - startMs) / 60000);
  const catText = (p.category && p.category.length) ? p.category.join(', ') : '\u2014';
  const imgHtml = p.image_url
    ? '<img src="' + esc(p.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">'
    : '';

  let html = '<div class="tl-details-img">' + imgHtml + '</div>';
  html += '<div class="tl-details-body">';
  html += '<div class="tl-details-title">' + esc(p.title || t('tl_untitled')) + '</div>';
  if (p.subtitle) html += '<div class="tl-details-subtitle">' + esc(p.subtitle) + '</div>';
  html += '<div class="tl-details-meta">' + tlFmtHM(startMs) + '\u2013' + tlFmtHM(endMs) + ' ' + tzLabel(startMs) + ' \u00b7 ' + minutes + ' min \u00b7 ' + esc(t('tl_genre_label')) + esc(catText) + (p.language ? ' \u00b7 ' + esc(p.language) : '') + '</div>';
  if (p.description) html += '<div class="tl-details-desc">' + esc(p.description) + '</div>';

  // Coupures publicitaires posées sur ce programme (Cédric's explicit
  // request) — matched from tlAdBreaks, the same array already
  // feeding the timeline's own overlay markers (tlFetchAndRenderAdBreaks),
  // by whether a break's START time falls within THIS programme's own
  // [start, end) window. Deliberately matched on start time alone
  // (not full overlap with the break's own duration) — simpler, no
  // duration-based edge case to reason about, and matches what "posé
  // sur le contenu" visually means: the marker's own start point
  // sitting over this programme block. Reuses whatever tlAdBreaks
  // currently holds for the visible window rather than a fresh
  // fetch — a click is a fast, synchronous action and the overlay's
  // own background fetch has almost always already landed by the
  // time someone reacts to what they see and clicks a block.
  const breaksHere = tlAdBreaks
    .filter((b) => {
      const bStart = Date.parse(b.break_start);
      return !Number.isNaN(bStart) && bStart >= startMs && bStart < endMs;
    })
    .sort((a, b) => Date.parse(a.break_start) - Date.parse(b.break_start));
  if (breaksHere.length) {
    html += '<div class="tl-details-adbreaks">';
    html += '<div class="tl-details-adbreaks-title">' + esc(t('tl_ad_breaks_title')) + ' (' + breaksHere.length + ')</div>';
    html += '<ul class="tl-details-adbreaks-list">';
    for (const b of breaksHere) {
      const bStart = Date.parse(b.break_start);
      const durationS = b.break_duration_s || 0;
      const durationLabel = durationS > 0 ? Math.round(durationS) + 's' : t('tl_unknown_duration');
      const availsLabel = b.avails_number ? ' \u00b7 ' + b.avails_number + ' avail' + (b.avails_number > 1 ? 's' : '') : '';
      html += '<li>' + tlFmtHM(bStart) + ' \u2014 ' + esc(durationLabel) + esc(availsLabel) + '</li>';
    }
    html += '</ul>';
    html += '</div>';
  }

  html += '</div>';

  const details = document.getElementById('timelineDetails');
  details.innerHTML = html;
  details.classList.remove('hidden');
};

function tlMergePrograms(newPrograms) {
  const existingStarts = new Set(tlPrograms.map((p) => p.start));
  const usable = (newPrograms || []).filter((p) =>
    p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)) && !existingStarts.has(p.start)
  );
  if (!usable.length) return;
  tlPrograms = tlPrograms.concat(usable).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function tlSetLoadingUi(loading) {
  document.getElementById('timelinePrevBtn').disabled = loading;
  document.getElementById('timelineNextBtn').disabled = loading;
  if (loading) document.getElementById('timelineTrack').innerHTML = '<div class="empty">' + esc(t('tl_loading_history')) + '</div>';
}

// Fetches only the missing slice of history when navigating past what's
// already loaded — never re-fetches a range already in tlPrograms.
async function tlEnsureRangeLoaded(newWindowStart, newWindowEnd) {
  if (!tlChannelId) return;

  let fetchStart = null, fetchEnd = null;
  if (newWindowStart < tlLoadedStart) {
    fetchStart = newWindowStart;
    fetchEnd = tlLoadedStart;
  } else if (newWindowEnd > tlLoadedEnd) {
    fetchStart = tlLoadedEnd;
    fetchEnd = newWindowEnd;
  } else {
    return; // fully covered by what's already in memory
  }

  tlSetLoadingUi(true);
  try {
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(tlChannelId) +
      '&since=' + encodeURIComponent(new Date(fetchStart).toISOString()) +
      '&until=' + encodeURIComponent(new Date(fetchEnd).toISOString()),
      { headers: authHeaders() }
    );
    if (res.ok) {
      const data = await res.json();
      tlMergePrograms(data.programs || []);
    }
  } catch {
    // best-effort — if the fetch fails, just show what was already loaded
  }
  tlLoadedStart = Math.min(tlLoadedStart, fetchStart);
  tlLoadedEnd = Math.max(tlLoadedEnd, fetchEnd);
}

async function tlShift(dir) {
  const newWindowStart = tlWindowStart + dir * TL_WINDOW_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd); // fire-and-forget — decorative overlay, never blocks the programme timeline
}

// Interprète une valeur brute d'<input type="datetime-local">
// ("YYYY-MM-DDTHH:MM") comme si elle était DÉJÀ en UTC — jamais la
// conversion automatique du navigateur (qui l'interpréterait comme
// l'heure locale de la personne). La frise entière raisonne déjà en
// UTC partout ailleurs (tlFmtHM/tlFmtDay utilisent getUTCHours/
// getUTCDate, jamais leurs équivalents locaux, avec le hint explicite
// "Horaires en UTC — le flux tel que diffusé, pas ajusté à un fuseau
// audience.") — traiter cette saisie différemment créerait un
// décalage silencieux entre ce que la personne tape et ce qu'elle
// voit ensuite affiché.
function tlDatetimeLocalValueToUtcMs(value) {
  const [datePart, timePart] = value.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [h, min] = (timePart || '00:00').split(':').map(Number);
  return tzWallToMs(y, m, d, h, min);
}

// Jumps to an arbitrary moment — Cédric, 2026-08-25: "sur la frise
// temporelle, ajoute un selecteur de date pour naviguer plus
// facilement." Same real pattern as tlToday()/tlShift() below (snap
// to the hour, tlEnsureRangeLoaded, re-render, refresh the ad-break
// overlay) — a genuine navigation path, not a special case bolted on
// separately. Also the real landing point for the heatmap's own
// double-click-to-jump (initAdHeatmap, adload-view.js) — one shared
// function, not two ways of moving the timeline that could drift
// apart.
async function tlJumpTo(ms) {
  const newWindowStart = Math.floor(ms / TL_HOUR_MS) * TL_HOUR_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd);
}

// Jumps straight to "now" (snapped to the hour, same convention
// initTimeline's own bootstrap already uses) — Cédric's explicit
// request for a dedicated button next to the ← 4h / 4h → navigator,
// so getting back to the present after navigating around doesn't
// require repeated clicks counting back through however many windows
// were stepped through.
async function tlToday() {
  const now = Date.now();
  const newWindowStart = Math.floor(now / TL_HOUR_MS) * TL_HOUR_MS;
  const newWindowEnd = newWindowStart + TL_WINDOW_MS;
  await tlEnsureRangeLoaded(newWindowStart, newWindowEnd);
  tlWindowStart = newWindowStart;
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(newWindowStart, newWindowEnd);
}

// Forces a fresh reread of the CURRENTLY visible window — used by the
// Analyse header's "Actualiser" button, after a POST /channel-refresh
// has just inserted new rows into D1 for this channel. Plain
// navigation (tlEnsureRangeLoaded via tlShift) deliberately never
// re-fetches a range it already considers loaded — exactly the
// behavior that would make a just-completed refresh invisible without
// this. Discards any extended history from prior navigation; the
// window itself stays put, only its data is asked for again.
async function tlReload() {
  if (!tlChannelId) return;
  tlPrograms = [];
  tlLoadedStart = tlWindowStart;
  tlLoadedEnd = tlWindowStart;
  await tlEnsureRangeLoaded(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  tlRenderWindow();
  tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
}

async function initTimeline(programs, channelId, errorStarts) {
  tlChannelId = channelId || null;
  tlErrorStarts = new Set(errorStarts || []);
  tlPrograms = (programs || [])
    .filter((p) => p.start && p.end && !isNaN(Date.parse(p.start)) && !isNaN(Date.parse(p.end)))
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  document.getElementById('timelinePrevBtn').addEventListener('click', () => tlShift(-1));
  document.getElementById('timelineNextBtn').addEventListener('click', () => tlShift(1));
  document.getElementById('timelineTodayBtn').addEventListener('click', () => tlToday());
  const dateJumpInput = document.getElementById('timelineDateJump');
  if (dateJumpInput) {
    dateJumpInput.addEventListener('change', () => {
      if (!dateJumpInput.value) return;
      tlJumpTo(tlDatetimeLocalValueToUtcMs(dateJumpInput.value));
    });
  }

  if (tlPrograms.length) {
    tlLoadedStart = Date.parse(tlPrograms[0].start);
    tlLoadedEnd = Date.parse(tlPrograms[tlPrograms.length - 1].end);
    tlWindowStart = Math.floor(tlLoadedStart / TL_HOUR_MS) * TL_HOUR_MS;
    tlRenderWindow();
    tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  } else if (tlChannelId) {
    // Channel picked from the memorized list (or a post-refresh
    // reload) — no live check to anchor on. Bootstrap around "now"
    // through the exact same D1-backed extension path used for
    // navigation, rather than a separate code path: seed loaded
    // bounds as a zero-width point so tlEnsureRangeLoaded sees the
    // whole target window as missing and fetches all of it.
    const now = Date.now();
    tlWindowStart = Math.floor(now / TL_HOUR_MS) * TL_HOUR_MS;
    tlLoadedStart = tlWindowStart;
    tlLoadedEnd = tlWindowStart;
    await tlEnsureRangeLoaded(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
    tlRenderWindow();
    tlFetchAndRenderAdBreaks(tlWindowStart, tlWindowStart + TL_WINDOW_MS);
  }
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/timeline.js',
  'TIMELINE_JS',
  timelineJs,
  '// timeline.js (client) — horizontal EPG timeline (Analyse tab).\n' +
  '// One 4h window fills the page width; each program is a block\n' +
  '// positioned by exact start/end (finer than the 5-minute grid the\n' +
  '// ruler shows) with a 16:9 thumbnail + title. Overlapping programs\n' +
  '// (bad data — Doctor already flags these) are not stacked into\n' +
  '// multiple rows in v1; they simply overlap visually.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// week-view.js (client) — "Semaine" view (Analyse tab), a full weekly
// calendar grid alongside the existing Frise/Heatmap views.
// ---------------------------------------------------------------------

const weekViewJs = `
// week-view.js (client) — vue "Semaine" de l'onglet Analyse (Cédric,
// 2026-08-26 : "je voudrais avoir une option pour voir une semaine
// complete, sous la forme d'un calendrier"). Complète la Frise (un
// jour, linéaire, très détaillée) et la Heatmap (7 jours, mais
// uniquement des métriques agrégées, jamais les vrais programmes) :
// une vraie grille 7 jours × heures, avec les vrais titres positionnés
// à leur vrai créneau, hauteur proportionnelle à la vraie durée.
// Aperçu visuel validé par Cédric avant implémentation
// (apercu-calendrier-hebdomadaire.html) — un seul toggle Frise/Semaine
// sur la même carte que la Frise, jamais deux cartes séparées.

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_VIEW_PX_PER_HOUR = 45;
const WEEK_VIEW_PX_PER_MIN = WEEK_VIEW_PX_PER_HOUR / 60;
// Réutilise les mêmes clés tl_day_0..6 que la Frise (0=Dim) —
// simplement réordonnées en Lun-d'abord ici, la vue Semaine étant
// toujours ancrée sur un lundi (snapToMondayIso).
function weekViewDayLabels() {
  return [1, 2, 3, 4, 5, 6, 0].map((i) => t('tl_day_' + i));
}
const WEEK_VIEW_QUERY_LIMIT = 5000; // même plafond que la Heatmap pour la même fenêtre de 7 jours (HEATMAP_QUERY_LIMIT, routes/programs.js)

function weekViewDefaultStart() {
  return snapToMondayIso(new Date());
}

// Coquille initiale, vide — remplie par weekViewRefresh() une fois le
// premier fetch résolu (motif déjà établi partout ailleurs : Heatmap,
// DNA, Ad Load).
function weekViewGridShell() {
  return '<div class="week-view-wrap" id="weekViewWrap"><div class="empty">' + WEEK_VIEW_LOADING_LABEL + '</div></div>' +
    '<div class="tl-details hidden" id="weekViewDetails"></div>';
}

const WEEK_VIEW_LOADING_LABEL = t('week_view_loading');
const WEEK_VIEW_NO_DATA_LABEL = t('week_view_no_data');
const WEEK_VIEW_LOADING_ERROR_LABEL = t('week_view_loading_error');
const WEEK_VIEW_NETWORK_ERROR_LABEL = t('week_view_network_error');
const WEEK_VIEW_TRUNCATED_NOTICE = t('week_view_truncated_notice_prefix') + WEEK_VIEW_QUERY_LIMIT + t('week_view_truncated_notice_suffix');

// Programme -> {day, topPx, heightPx} par rapport au vrai lundi
// weekStartMs de la semaine affichée. Un programme qui déborde sur le
// jour suivant (chevauche minuit) est tronqué visuellement à la fin
// de sa colonne — cas rare, simplification déjà acceptée ailleurs
// dans l'app plutôt qu'une vraie logique de découpage en deux blocs.
function weekViewPosition(program, weekStartMs) {
  const startMs = Date.parse(program.start);
  const endMs = Date.parse(program.end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null;
  const dayIndex = Math.floor((startMs - weekStartMs) / DAY_MS);
  if (dayIndex < 0 || dayIndex > 6) return null; // hors de la semaine affichée (ne devrait pas arriver, le fetch est déjà borné, mais défensif)

  const dayStartMs = weekStartMs + dayIndex * DAY_MS;
  const minutesFromDayStart = (startMs - dayStartMs) / 60000;
  const dayEndMs = dayStartMs + DAY_MS;
  const clampedEndMs = Math.min(endMs, dayEndMs);
  const durationMinutes = (clampedEndMs - startMs) / 60000;

  return {
    day: dayIndex,
    topPx: Math.round(minutesFromDayStart * WEEK_VIEW_PX_PER_MIN),
    heightPx: Math.max(14, Math.round(durationMinutes * WEEK_VIEW_PX_PER_MIN)), // 14px plancher — un créneau de 1-2 min resterait sinon illisible/injustement invisible
  };
}

let weekViewPrograms = [];

function weekViewRenderGrid(weekStartMs, programs, truncated) {
  const wrap = document.getElementById('weekViewWrap');
  if (!wrap) return;
  weekViewPrograms = programs || [];

  if (!weekViewPrograms.length) {
    wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_NO_DATA_LABEL + '</div>';
    return;
  }

  const todayOff = tzOffsetMs(Date.now());
  const todayStartMs = Math.floor((Date.now() + todayOff) / DAY_MS) * DAY_MS - todayOff;
  const todayIndex = Math.round((todayStartMs - weekStartMs) / DAY_MS);
  const isCurrentWeek = todayIndex >= 0 && todayIndex <= 6;

  let html = (truncated ? '<p class="hint" style="margin-bottom:10px;">' + WEEK_VIEW_TRUNCATED_NOTICE + '</p>' : '');
  html += '<div class="week-cal-wrap" id="weekCalWrap"><div class="week-cal-grid">';
  html += '<div class="week-cal-day-head corner"></div>';
  const dayLabels = weekViewDayLabels();
  for (let d = 0; d < 7; d++) {
    const dayMs = weekStartMs + d * DAY_MS;
    const dt = tzShift(dayMs);
    const isToday = isCurrentWeek && d === todayIndex;
    html += '<div class="week-cal-day-head' + (isToday ? ' is-today' : '') + '"><div class="dow">' + dayLabels[d] + '</div><div class="dom">' + String(dt.getUTCDate()).padStart(2, '0') + '</div></div>';
  }

  html += '<div class="week-cal-hour-col" id="weekCalHourRuler" style="grid-row:2; height:' + (24 * WEEK_VIEW_PX_PER_HOUR) + 'px;"></div>';

  const byDay = [[], [], [], [], [], [], []];
  weekViewPrograms.forEach((p, idx) => {
    const pos = weekViewPosition(p, weekStartMs);
    if (pos) byDay[pos.day].push({ p, pos, idx });
  });

  for (let d = 0; d < 7; d++) {
    html += '<div class="week-cal-day-col" style="grid-column:' + (d + 2) + '; grid-row:2; height:' + (24 * WEEK_VIEW_PX_PER_HOUR) + 'px;">';
    for (const { p, pos, idx } of byDay[d]) {
      const isShort = pos.heightPx < 32;
      const cls = p.has_error ? ' error' : (isShort ? ' short' : '');
      html += '<div class="week-cal-block' + cls + '" style="top:' + pos.topPx + 'px; height:' + pos.heightPx + 'px;" title="' + esc(p.title || '') + '" onclick="weekViewShowDetails(' + idx + ')">';
      html += '<div class="t">' + esc(p.title || t('tl_untitled')) + '</div>';
      if (!isShort) html += '<div class="h">' + tlFmtHM(Date.parse(p.start)) + '\u2013' + tlFmtHM(Date.parse(p.end)) + '</div>';
      html += '</div>';
    }
    html += '</div>';
  }

  if (isCurrentWeek) {
    const nowMinutes = (Date.now() - todayStartMs) / 60000;
    const topPx = Math.round(nowMinutes * WEEK_VIEW_PX_PER_MIN);
    html += '<div class="week-cal-now-line" style="grid-column:' + (todayIndex + 2) + '; grid-row:2; top:' + topPx + 'px;"></div>';
  }

  html += '</div></div>';
  wrap.innerHTML = html;

  const ruler = document.getElementById('weekCalHourRuler');
  if (ruler) {
    let rulerHtml = '';
    for (let h = 0; h < 24; h++) {
      rulerHtml += '<div class="week-cal-hour-label" style="top:' + (h * WEEK_VIEW_PX_PER_HOUR - 6) + 'px;">' + String(h).padStart(2, '0') + ':00</div>';
    }
    ruler.innerHTML = rulerHtml;
  }

  // Défilement par défaut proche de l'heure actuelle (semaine en
  // cours) ou du début de matinée (autre semaine) plutôt qu'à minuit
  // — même raisonnement que dans l'aperçu validé.
  const calWrap = document.getElementById('weekCalWrap');
  if (calWrap) {
    const scrollHour = isCurrentWeek ? tzShift(Date.now()).getUTCHours() : 6;
    calWrap.scrollTop = Math.max(0, scrollHour * WEEK_VIEW_PX_PER_HOUR - 40);
  }
}

// Détail au clic — version allégée du détail de la Frise (sans les
// coupures publicitaires, hors de propos dans une vue d'ensemble déjà
// dense). Même structure tl-details-* pour rester visuellement
// cohérent avec la Frise et "Programmes les plus rediffusés".
window.weekViewShowDetails = function (idx) {
  const p = weekViewPrograms[idx];
  if (!p) return;
  const startMs = Date.parse(p.start);
  const endMs = Date.parse(p.end);
  const minutes = Math.round((endMs - startMs) / 60000);
  const catText = (p.category && p.category.length) ? p.category.join(', ') : '\u2014';
  const imgHtml = p.image_url
    ? '<img src="' + esc(p.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">'
    : '';

  let html = '<div class="tl-details-img">' + imgHtml + '</div>';
  html += '<div class="tl-details-body">';
  html += '<div class="tl-details-title">' + esc(p.title || t('tl_untitled')) + '</div>';
  if (p.subtitle) html += '<div class="tl-details-subtitle">' + esc(p.subtitle) + '</div>';
  html += '<div class="tl-details-meta">' + tlFmtDay(startMs) + ' ' + tlFmtHM(startMs) + '\u2013' + tlFmtHM(endMs) + ' ' + tzLabel(startMs) + ' \u00b7 ' + minutes + ' min \u00b7 ' + esc(t('tl_genre_label')) + esc(catText) + (p.language ? ' \u00b7 ' + esc(p.language) : '') + '</div>';
  if (p.description) html += '<div class="tl-details-desc">' + esc(p.description) + '</div>';
  html += '</div>';

  const details = document.getElementById('weekViewDetails');
  if (details) {
    details.innerHTML = html;
    details.classList.remove('hidden');
  }
};

async function weekViewRefresh(channelId) {
  const input = document.getElementById('weekStart');
  const wrap = document.getElementById('weekViewWrap');
  if (!input || !wrap || !input.value) return;

  let weekStartMs = Date.parse(input.value + 'T00:00:00.000Z');
  if (tzIsLocal() && !Number.isNaN(weekStartMs)) { const [wy, wm, wd] = input.value.split('-').map(Number); weekStartMs = tzWallToMs(wy, wm, wd, 0, 0); } // lundi 00:00 dans le fuseau affiché
  if (Number.isNaN(weekStartMs)) return;
  const sinceIso = new Date(weekStartMs).toISOString();
  const untilIso = new Date(weekStartMs + 7 * DAY_MS).toISOString();

  wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_LOADING_LABEL + '</div>';
  const detailsEl = document.getElementById('weekViewDetails');
  if (detailsEl) detailsEl.classList.add('hidden');

  try {
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(channelId) + '&since=' + encodeURIComponent(sinceIso) + '&until=' + encodeURIComponent(untilIso) + '&limit=' + WEEK_VIEW_QUERY_LIMIT,
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      wrap.innerHTML = '<div class="empty">' + esc(errData.error || WEEK_VIEW_LOADING_ERROR_LABEL) + '</div>';
      return;
    }
    const data = await res.json();
    weekViewRenderGrid(weekStartMs, data.programs, data.truncated);
  } catch {
    wrap.innerHTML = '<div class="empty">' + WEEK_VIEW_NETWORK_ERROR_LABEL + '</div>';
  }
}

// Chargement paresseux — un vrai fetch de semaine ne part que la
// première fois que l'onglet "Semaine" est vraiment ouvert, jamais au
// simple chargement de la Frise (le cas par défaut, pour qui n'ouvre
// jamais Semaine).
let weekViewHasLoadedOnce = false;

function initWeekView(channelId) {
  weekViewHasLoadedOnce = false;
  const toggle = document.getElementById('tlViewToggle');
  if (!toggle || typeof toggle.querySelectorAll !== 'function') return;

  const friseView = document.getElementById('tlFriseView');
  const weekView = document.getElementById('tlWeekView');
  const friseNav = document.getElementById('tlFriseNav');
  const weekNav = document.getElementById('tlWeekNav');
  const friseHint = document.getElementById('tlFriseHint');
  const weekHint = document.getElementById('tlWeekHint');

  toggle.querySelectorAll('.view-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      toggle.querySelectorAll('.view-toggle-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const isWeek = view === 'week';
      if (friseView) friseView.classList.toggle('hidden', isWeek);
      if (weekView) weekView.classList.toggle('hidden', !isWeek);
      if (friseNav) friseNav.classList.toggle('hidden', isWeek);
      if (weekNav) weekNav.classList.toggle('hidden', !isWeek);
      if (friseHint) friseHint.classList.toggle('hidden', isWeek);
      if (weekHint) weekHint.classList.toggle('hidden', !isWeek);
      if (isWeek && !weekViewHasLoadedOnce) {
        weekViewHasLoadedOnce = true;
        weekViewRefresh(channelId);
      }
    });
  });

  const dateInput = document.getElementById('weekStart');
  const prevBtn = document.getElementById('weekPrevBtn');
  const nextBtn = document.getElementById('weekNextBtn');
  const todayBtn = document.getElementById('weekTodayBtn');
  if (!dateInput) return;

  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    weekViewRefresh(channelId);
  });
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      weekViewRefresh(channelId);
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      weekViewRefresh(channelId);
    });
  }
  if (todayBtn) {
    todayBtn.addEventListener('click', () => {
      dateInput.value = weekViewDefaultStart();
      weekViewRefresh(channelId);
    });
  }
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/week-view.js',
  'WEEK_VIEW_JS',
  weekViewJs,
  '// week-view.js (client) — full weekly calendar grid for the Analyse tab,\n' +
  '// alongside the existing Frise (single day, linear) and Heatmap (7 days,\n' +
  '// aggregated metrics only). Real program blocks, positioned by real\n' +
  '// day/time, sized by real duration.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// heatmap.js (client) — weekly day x hour grid (Analyse tab), one
// selectable metric (density / freshness / quality) coloring each
// cell. Complements the Timeline (one relevé, precise) with a
// zoomed-out multi-day view — same channel_id, same D1-backed
// /channel-heatmap route, same week-picker pattern as the DNA selector.
// ---------------------------------------------------------------------
const heatmapJs = `
const HM_RAMPS = {
  density: ['#E6F1FB', '#B5D4F4', '#85B7EB', '#378ADD', '#185FA5', '#0C447C', '#042C53'],
  freshness: ['#EAF3DE', '#C0DD97', '#97C459', '#639922', '#3B6D11', '#27500A', '#173404'],
  quality: ['#FCEBEB', '#F7C1C1', '#F09595', '#E24B4A', '#A32D2D', '#791F1F', '#501313'],
  // Red (bad fill rate) -> green (good fill rate) — the ad-fill
  // heatmap's own gradient (client/adload-view.js's adFillHmColorFor).
  // A DIFFERENT hue family from the other three ramps above on
  // purpose: this one answers "good or bad", not "more or less of a
  // neutral quantity", so the familiar red/green convention reads
  // faster than density's blue scale would for the same question.
  fillrate: ['#A32D2D', '#E24B4A', '#F09595', '#FFD966', '#97C459', '#639922', '#27500A'],
  // Pale -> deep gold/amber — the Monétisation tab's daily revenue
  // calendar (client/monetization-view.js's monRevenueColorFor).
  // Money gets its own hue family too, distinct from all four ramps
  // above, echoing this app's own --gold accent color rather than
  // reusing density's blue (a neutral count) for a currency amount.
  // Cédric, 2026-09-25: "il nous faut illustrer le volume d'argent
  // genere par jour, en reutilisant la mecanique des maps".
  revenue: ['#FEF6DC', '#FCE8AE', '#FAD877', '#F5C242', '#D9A017', '#A8790E', '#6E4E08'],
  // Teal, distinct from every ramp above (blue density, green
  // freshness, red quality, red/green fillrate, gold revenue) — the
  // Monétisation tab's hourly SSAI heatmap (client/monetization-view.js's
  // ssaiHmColorFor). Cédric, 2026-09-25: "on peut raffiner notre
  // heatmap et redescendre à l'heure plutôt que la journée" for
  // channels with a Broadpeak serviceId configured — real ad
  // insertions/impressions, not money and not a percentage, so neither
  // revenue's gold nor density's blue fit; a fresh hue keeps this
  // heatmap visually distinct from the other three the person can see
  // in the very same app.
  ssai: ['#E6FBF6', '#B8F0E2', '#7FE0C8', '#3FC4A6', '#1F9A82', '#106E5B', '#083F35'],
};
const HM_HINTS = {
  density: t('hm_hint_density'),
  freshness: t('hm_hint_freshness'),
  quality: t('hm_hint_quality'),
};
const HM_DETAIL_LABELS = { density: t('hm_detail_label_density'), freshness: t('hm_detail_label_freshness'), quality: t('hm_detail_label_quality') };

function hmDefaultWeekStart() {
  return snapToMondayIso(new Date());
}

function hmColorFor(metric, v) {
  if (v == null) return 'var(--line)';
  const ramp = HM_RAMPS[metric];
  const idx = Math.min(ramp.length - 1, Math.floor(v / 101 * ramp.length));
  return ramp[idx];
}

function renderHeatmap(channelId) {
  if (!channelId) return '';
  let html = '<div class="card">';
  html += '<div class="dna-scope-row" style="border-bottom:none; margin-bottom:8px; padding-bottom:0;">';
  html += '<h3 style="margin:0;">' + esc(t('hm_weekly_view_title')) + '</h3>' + infoIcon(t('hm_weekly_view_tooltip')) + '<div style="flex:0 0 auto; display:flex; align-items:center; gap:10px;">';
  html += '<select id="hmMetricSelect">';
  html += '<option value="density">' + esc(t('hm_metric_density')) + '</option>';
  html += '<option value="freshness">' + esc(t('hm_metric_freshness')) + '</option>';
  html += '<option value="quality">' + esc(t('hm_metric_quality')) + '</option>';
  html += '</select>';
  html += '<button type="button" class="icon-btn" id="hmPrevWeekBtn" title="' + esc(t('hm_prev_week_title')) + '">\u2190 ' + esc(t('week')) + '</button>';
  html += '<input type="date" id="hmWeekStart" value="' + hmDefaultWeekStart() + '">';
  html += '<button type="button" class="icon-btn" id="hmNextWeekBtn" title="' + esc(t('hm_next_week_title')) + '">' + esc(t('week')) + ' \u2192</button>';
  html += '<button type="button" class="icon-btn" id="hmTodayBtn" title="' + esc(t('hm_back_to_week_title')) + '">' + esc(t('today')) + '</button>';
  html += '</div></div>';
  html += '<p class="hint" id="hmHint" style="margin-bottom:10px;"></p>';
  html += '<p class="hint hidden" id="hmEmptyWeekHint" style="margin-bottom:10px;"></p>';
  html += '<div id="hmGrid" class="hm-grid-wrap"></div>';
  html += '<div class="hm-detail" id="hmDetail">' + esc(t('hm_detail_placeholder')) + '</div>';
  html += '</div>';
  return html;
}

function hmRenderGrid(heatmapRaw, metric) {
  const grid = document.getElementById('hmGrid');
  // Switch global UTC / heure locale : la grille serveur est en heures UTC.
  const heatmap = tzIsLocal() ? Object.assign({}, heatmapRaw, { [metric]: tzRemapWeekGrid(heatmapRaw[metric], (document.getElementById('hmWeekStart') || {}).value, null) }) : heatmapRaw;
  document.getElementById('hmHint').textContent = HM_HINTS[metric];

  let html = '<div class="hm-hours">';
  html += '<div></div>';
  for (let h = 0; h < 24; h++) {
    html += '<div class="hm-hour-label">' + (h % 3 === 0 ? h : '') + '</div>';
  }
  html += '</div>';

  for (let d = 0; d < 7; d++) {
    html += '<div class="hm-row">';
    html += '<div class="hm-day-label">' + esc(heatmap.days[d]) + '</div>';
    for (let h = 0; h < 24; h++) {
      const v = heatmap[metric][d][h];
      const label = v == null ? '' : v + '%';
      html += '<button type="button" class="hm-cell" style="background:' + hmColorFor(metric, v) + '" data-day="' + d + '" data-hour="' + h + '" title="' + esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h : ' + (v == null ? esc(t('hm_no_data')) : label) + '"></button>';
    }
    html += '</div>';
  }
  grid.innerHTML = html;

  grid.querySelectorAll('.hm-cell').forEach((cell) => {
    cell.addEventListener('click', () => {
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const v = heatmap[metric][d][h];
      const text = v == null
        ? esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h \u00b7 ' + esc(t('hm_no_data_for_slot'))
        : esc(heatmap.days[d]) + ' ' + h + 'h\u2013' + ((h + 1) % 24) + 'h \u00b7 ' + v + '% ' + HM_DETAIL_LABELS[metric];
      document.getElementById('hmDetail').textContent = text;
    });
    // Cédric, 2026-08-25 : "sur la vue hebdomadaire zjoute un double
    // clic sur chaque case, qui positionne alors la frise sur le
    // creneau horaire ainsi selectionné." Double-clic distinct du
    // simple clic ci-dessus (qui reste inchangé, affiche toujours le
    // détail du créneau) — reconstruit une vraie date UTC depuis le
    // lundi de la semaine affichée (#hmWeekStart) + le jour/heure
    // relatifs de la case, puis réutilise tlJumpTo (timeline.js,
    // toujours concaténé AVANT heatmap.js dans le bundle final —
    // voir frontend/index.js — donc déjà accessible ici sans import)
    // — le même vrai chemin de navigation que le sélecteur de date de
    // la frise elle-même, jamais une logique de saut dupliquée.
    cell.addEventListener('dblclick', () => {
      const weekStart = document.getElementById('hmWeekStart').value;
      if (!weekStart || typeof tlJumpTo !== 'function') return;
      const d = Number(cell.dataset.day);
      const h = Number(cell.dataset.hour);
      const [y, m, dayNum] = weekStart.split('-').map(Number);
      tlJumpTo(tzWallToMs(y, m, dayNum + d, h, 0));
      const timelineCard = document.getElementById('timelineRuler');
      if (timelineCard) timelineCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
}

// A week where genuinely nothing touched a single cell — density all
// zero. Good enough as "empty" without also checking freshness/quality
// (those stay null under slightly different conditions — a degenerate
// zero-duration entry, an untitled programme — that don't matter here):
// any real programme with real airtime pushes at least one density
// cell above zero, so all-zero density reliably means "no programmes
// this week" for the purpose of deciding whether to offer a jump
// elsewhere.
function hmIsWeekEmpty(heatmap) {
  return heatmap.density.every((row) => row.every((v) => v === 0));
}

// Cédric's report, 2026-09-28: a freshly-added channel ("Viaggi &
// Sapori") showed real programmes on the Frise but an entirely empty
// Vue hebdomadaire underneath it on the very same tab — read as
// "encore un bug de la gestion des programmes." Traced with real
// data, not assumed: buildHeatmap (lib/heatmap.js) aggregates exactly
// what it's given and was verified correct against the real D1 rows
// for both weeks involved (the channel's own 7-day span of coverage,
// and the empty week before it). The actual gap is that this card and
// the Frise never agreed on which week to show by default — the Frise
// (timeline.js) bootstraps around whatever programmes a live check
// actually found (which can be days out for a channel whose feed only
// starts publishing later), while this heatmap always resets to
// hmDefaultWeekStart(), the REAL current calendar week, with nothing
// anywhere telling the person the two panels were looking at two
// different weeks. Rather than silently guess or auto-jump (a person
// deliberately parked on an old week to compare against a quiet
// period shouldn't be yanked elsewhere), this surfaces the same
// "EPG disponible jusqu'au" fact already shown in the channel
// cartouche (GET /channel-latest-epg-date, models/programs.js's
// getLatestEpgDate — the exact same route, not a new query) right on
// the empty grid itself, with a one-click way to go look. Best-effort
// and fire-and-forget from hmRefresh below, same posture as
// tlFetchAndRenderAdBreaks (timeline.js): never blocks or errors the
// grid itself if the lookup fails.
async function hmMaybeShowEmptyWeekHint(channelId, weekStart, heatmap) {
  const hint = document.getElementById('hmEmptyWeekHint');
  if (!hint) return;
  hint.classList.add('hidden');
  hint.innerHTML = '';
  if (!channelId || !hmIsWeekEmpty(heatmap)) return;

  let latestEpgDate = null;
  try {
    const res = await fetch('/channel-latest-epg-date?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      latestEpgDate = data.latest_epg_date || null;
    }
  } catch {
    // best-effort — the hint simply won't show
  }
  if (!latestEpgDate) return;

  const latestWeekStart = snapToMondayIso(new Date(latestEpgDate));
  // The person may have already navigated elsewhere while this fetch
  // was in flight (rapid week-navigation clicks) — a stale hint
  // pointing at the wrong "here" would be worse than none.
  const dateInput = document.getElementById('hmWeekStart');
  if (!dateInput || dateInput.value !== weekStart) return;
  if (latestWeekStart === weekStart) return; // the latest coverage IS this week — genuinely empty, nothing to jump to

  const formatted = formatLocalizedShortDate(new Date(latestEpgDate), true);
  hint.innerHTML = esc(t('hm_empty_week_notice')) + ' ' + esc(t('ch_epg_available_until')) + ' <b>' + esc(formatted) + '</b>. ' +
    '<button type="button" class="icon-btn" id="hmJumpToDataBtn">' + esc(t('hm_jump_to_data_btn')) + '</button>';
  hint.classList.remove('hidden');
  document.getElementById('hmJumpToDataBtn').addEventListener('click', () => {
    dateInput.value = latestWeekStart;
    hmRefresh(channelId);
  });
}

async function hmRefresh(channelId) {
  const grid = document.getElementById('hmGrid');
  const metric = document.getElementById('hmMetricSelect').value;
  const weekStart = document.getElementById('hmWeekStart').value;
  if (!weekStart) return;

  grid.innerHTML = '<div class="empty">' + esc(t('hm_loading')) + '</div>';
  const emptyHint = document.getElementById('hmEmptyWeekHint');
  if (emptyHint) { emptyHint.classList.add('hidden'); emptyHint.innerHTML = ''; }
  try {
    const res = await fetch(
      '/channel-heatmap?channel_id=' + encodeURIComponent(channelId) + '&week_start=' + encodeURIComponent(weekStart),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      grid.innerHTML = '<div class="empty">' + esc(errData.error || t('adload_loading_error')) + '</div>';
      return;
    }
    const data = await res.json();
    hmRenderGrid(data.heatmap, metric);
    if (data.truncated) {
      document.getElementById('hmHint').textContent += t('hm_truncated_suffix');
    }
    hmMaybeShowEmptyWeekHint(channelId, weekStart, data.heatmap); // fire-and-forget
  } catch {
    grid.innerHTML = '<div class="empty">' + esc(t('week_view_network_error')) + '</div>';
  }
}

function initHeatmap(channelId) {
  const select = document.getElementById('hmMetricSelect');
  if (!select) return; // no channelId — card wasn't rendered

  const dateInput = document.getElementById('hmWeekStart');
  const todayBtn = document.getElementById('hmTodayBtn');
  const prevWeekBtn = document.getElementById('hmPrevWeekBtn');
  const nextWeekBtn = document.getElementById('hmNextWeekBtn');

  select.addEventListener('change', () => hmRefresh(channelId));
  dateInput.addEventListener('change', () => {
    if (dateInput.value) dateInput.value = snapToMondayIso(new Date(dateInput.value + 'T00:00:00Z'));
    hmRefresh(channelId);
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = hmDefaultWeekStart();
    hmRefresh(channelId);
  });
  // Same "always relative to what's currently in the input, so
  // repeated clicks walk continuously" convention as every other
  // week-scoped widget in this app.
  if (prevWeekBtn) {
    prevWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() - 7 * 24 * 60 * 60 * 1000));
      hmRefresh(channelId);
    });
  }
  if (nextWeekBtn) {
    nextWeekBtn.addEventListener('click', () => {
      if (!dateInput.value) return;
      const current = new Date(dateInput.value + 'T00:00:00Z');
      dateInput.value = snapToMondayIso(new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000));
      hmRefresh(channelId);
    });
  }

  hmRefresh(channelId);
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/heatmap.js',
  'HEATMAP_JS',
  heatmapJs,
  '// heatmap.js (client) — weekly day x hour grid (Analyse tab), hourly\n' +
  '// granularity (24 columns). Reuses the same D1-backed aggregation\n' +
  '// pattern as dna-view.js\'s week/90d selector — one fetch per\n' +
  '// metric/week change, GET /channel-heatmap does the aggregation\n' +
  '// server-side (lib/heatmap.js).\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);

// ---------------------------------------------------------------------
// channels.js (client) — the "memorized channels" picker grid at the
// top of the app, plus the shared Analyse-header builder (name/
// provider/logo/refresh button) used both here and by doctor-run.js's
// live-check path, so the two entry points ("pick a memorized
// channel" vs "paste a new link") render identically once you're
// actually looking at the Analyse tab.
// ---------------------------------------------------------------------
const channelsJs = `
// Furthest-in-the-future point D1 currently has EPG coverage for on
// this channel (getLatestEpgDate, models/programs.js). Pure formatter
// extracted so both the initial render below AND the async patch
// (patchLatestEpgDateLine, right after this function) can share the
// exact same date formatting without duplicating it. Cédric,
// 2026-09-25: "les dates doivent suivre le format selon la langue" —
// used to hand-build jj/mm/aaaa (always day-first), now defers the
// real order to formatLocalizedShortDate (utils.js), which follows
// whichever language is actually selected.
function formatLatestEpgDateLine(latestEpgDate) {
  if (!latestEpgDate) return '';
  const d = new Date(latestEpgDate);
  if (Number.isNaN(d.getTime())) return '';
  const formatted = formatLocalizedShortDate(d, true);
  return esc(t('ch_epg_available_until')) + ' <span class="analyse-channel-id-value">' + esc(formatted) + '</span>';
}

function errorTooltip(summary) {
  const base = t('ch_errors_detected_last_check_cap');
  if (!summary || !summary.items || !summary.items.length) return base + ' — ' + t('ch_error_reason_unknown');
  return base + ' :\\n' + summary.items.map(function (i) { return '• ' + i.message; }).join('\\n');
}

function renderAnalyseChannelHeader(channelId, name, provider, logoUrl, meta, playerUrl, channelUuid, latestEpgDate, hasErrors, errorSummary) {
  if (!channelId && !name) return '';
  let html = '<div class="analyse-channel-header">';
  html += '<div class="analyse-channel-header-main">';
  html += '<div class="analyse-channel-title-row">';
  if (logoUrl) {
    html += '<img class="analyse-channel-logo" src="' + esc(logoUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'">';
  }
  html += '<h1 class="analyse-channel-name">' + esc(name || channelId || t('ch_unnamed_channel')) + '</h1>';
  // Cédric, 2026-09-04: "quand une chaine a une erreur, on ajoute un
  // point rouge dans la liste des chaines. par contre quand on
  // affiche cette chaine, son cartouche en header ne reprend pas
  // cette infomration." Same real hasErrors flag already driving the
  // sidebar/grid's own red dot (channel-row-error-dot,
  // renderChannelSidebar/renderChannelGrid) — genuinely already
  // available at all three real call sites of this function (a
  // memorized source record's own field), no new fetch needed here.
  if (hasErrors) html += '<span class="badge badge-error analyse-channel-error-badge" title="' + esc(errorTooltip(errorSummary)) + '">' + esc(t('severity_error')) + '</span>';
  if (hasErrors && errorSummary && errorSummary.items && errorSummary.items.length) html += '<div class="analyse-channel-error-reason hint">' + errorSummary.items.map(function (i) { return esc(i.message); }).join(' · ') + '</div>';
  html += '</div>';
  html += '<div class="analyse-channel-meta-row">';
  // Actualiser sits right next to Fournisseur, not after every chip —
  // grouped together since both are about "the state of this source",
  // period/count chips are a separate kind of info.
  if (provider) html += '<span class="analyse-channel-chip">' + esc(t('check_provider_label')) + ' ' + esc(provider) + '</span>';
  if (channelId) html += '<button type="button" class="icon-btn" id="analyseRefreshBtn" title="' + esc(t('ch_refresh_title')) + '">\u21bb ' + esc(t('ch_refresh_btn')) + '</button>';
  // C\u00e9dric, 2026-09-25: "on n'a pas de bouton pour faire une
  // suppression de chaine. ajoutes en un accessible unqiuement a un
  // compte admin" \u2014 DELETE /sources/:id (deleteSourceAndAllData,
  // models/sources.js) already existed and was already master-only,
  // just never reachable from here. channelUuid (the source's own id)
  // is what that route actually keys on \u2014 gated on it existing (a
  // brand-new, never-memorized channel has no source record yet, so
  // nothing real to delete) AND IS_ADMIN (client/state.js global,
  // same gate every other master-only control in this app already
  // uses, e.g. usersTabBtn in auth.js).
  if (channelUuid && IS_ADMIN) html += '<button type="button" class="icon-btn danger" id="analyseDeleteChannelBtn" title="' + esc(t('ch_delete_channel_title')) + '">\ud83d\uddd1 ' + esc(t('ch_delete_channel_btn')) + '</button>';
  if (meta && meta.periodLabel) html += '<span class="analyse-channel-chip">' + esc(meta.periodLabel) + '</span>';
  if (meta && meta.programCount != null) html += '<span class="analyse-channel-chip">' + meta.programCount + ' ' + (meta.programCount > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) + '</span>';
  html += '</div>';
  // Discreet, one line below the meta-row (below the Fournisseur chip,
  // on Cédric's explicit request) — not a chip like the others above,
  // deliberately quieter: this is a technical identifier for scripts/
  // wrangler commands, not a fact about the channel someone would scan
  // for at a glance. user-select:all so a single click selects the
  // whole id for copying, since the actual use case (pasting into a
  // wrangler d1 execute command, or an API call) always needs the
  // complete string, never a partial selection.
  if (channelId || channelUuid) html += '<details class="analyse-channel-ids"><summary>ID</summary>';
  if (channelId) html += '<div class="analyse-channel-id-row">ID : <span class="analyse-channel-id-value">' + esc(channelId) + '</span></div>';
  // Same discreet treatment, right below the provider id — the app's
  // own canonical identifier (a memorized source record's own 'id',
  // already a real crypto.randomUUID() since this app's first version;
  // see migrations/0007_channel_uuid.sql for why this is now the
  // join/filter key everywhere it can be, with channelId kept purely
  // as informational). Only known once a channel has actually been
  // checked at least once and a source record exists for it — a
  // brand-new channel (live check, not yet memorized) has no uuid to
  // show yet, so this line simply doesn't render rather than showing
  // an empty "UUID : " line.
  if (channelUuid) html += '<div class="analyse-channel-id-row">UUID : <span class="analyse-channel-id-value">' + esc(channelUuid) + '</span></div>';
  if (channelId || channelUuid) html += '</details>';
  // Always rendered — even with no value yet — under a STABLE id, so
  // patchLatestEpgDateLine (below) can update just this one line later
  // without touching (or destroying) the rest of the header, most
  // importantly the video player, which loses its playback state if
  // its DOM node is ever recreated (see initAnalyseVideoPlayer's own
  // dispose-before-recreate handling). Previously this line only
  // rendered when latestEpgDate was already known (right after a live
  // check or refresh) — Cédric's explicit request: picking a memorized
  // channel from the grid now also fetches and shows it, via a
  // fire-and-forget request that patches THIS div once it resolves
  // (see fetchAndPatchLatestEpgDate, client/channels.js).
  if (channelId) html += '<div class="analyse-channel-id-row" id="analyseChannelLatestEpg">' + formatLatestEpgDateLine(latestEpgDate) + '</div>';
  html += '</div>';
  // Le lecteur simple n'est plus dans le cartouche : depuis 1.10.2 il vit
  // en bas du bandeau des chaînes (#simplePlayerSlot, markup/shell.js),
  // construit par initAnalyseVideoPlayer — playerUrl n'est donc plus
  // utilisé ici, le paramètre est conservé pour ne pas toucher aux
  // trois sites d'appel.
  html += '</div>';
  return html;
}

// Guessed from the URL's extension — video.js auto-detects most types
// from the <source> element's "type" attribute being ABSENT (it
// sniffs the src itself in that case), except HLS: without an
// explicit application/x-mpegURL type, Safari's native HLS handling
// and video.js's own bundled VHS source handler can disagree about
// who owns playback, causing inconsistent behavior across browsers.
// Explicit for the one case that needs it; omitted (let video.js
// sniff) for everything else rather than guessing at a MIME type this
// code can't actually verify.
function guessVideoMimeType(url) {
  const path = url.split('?')[0].split('#')[0].toLowerCase();
  if (path.endsWith('.m3u8')) return 'application/x-mpegURL';
  return null;
}

let analyseVideoPlayer = null;
let simplePlayerUrl = null;
// Lecteur simple, visible quel que soit l'onglet actif (Cédric,
// 2026-10-20 : "player simplifié en bas, coin gauche" de la barre
// verticale des chaînes). Construit dans #simplePlayerSlot
// (markup/shell.js) — plus dans le cartouche. Pas de barre de contrôle
// video.js (trop étroite à cette taille) : trois boutons dédiés en
// surimpression (lecture, son, Picture-in-Picture), comme avant.
// Dimensions mesurées sur la largeur réelle du slot (16:9), passées à
// video.js en pixels explicites : sans width/height, video.js se
// redimensionne seul à la résolution native du flux dès que le
// manifest est chargé.
function initAnalyseVideoPlayer(playerUrl) {
  const slot = document.getElementById('simplePlayerSlot');
  // Même flux, lecteur déjà en place (ex. « Actualiser » re-rend le
  // cartouche) : on ne le recrée pas, la lecture continue.
  if (analyseVideoPlayer && playerUrl && playerUrl === simplePlayerUrl && document.getElementById('channelPlayer')) return;
  // Changer de chaîne remplace le contenu du slot sans disposer
  // l'ancienne instance video.js : dispose explicite, à chaque fois.
  if (analyseVideoPlayer) {
    try { analyseVideoPlayer.dispose(); } catch {}
    analyseVideoPlayer = null;
  }
  simplePlayerUrl = null;
  if (!slot) return;
  if (!playerUrl) { slot.innerHTML = '<span class="analyse-channel-chip">' + esc(t('ch_no_stream')) + '</span>'; return; }
  if (typeof videojs !== 'function') {
    // video.js n'a pas pu être chargé (CDN, bloqueur, hors ligne).
    slot.innerHTML = '<span class="analyse-channel-chip analyse-channel-chip-error">Lecteur indisponible</span>';
    return;
  }
  let html = '<span class="analyse-channel-player-inline" id="channelPlayerWrap">';
  html += '<video id="channelPlayer" class="video-js" preload="auto"></video>';
  html += '<span class="analyse-channel-player-controls">';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerPlayBtn" title="' + esc(t('ch_play_pause_title')) + '">\u25b6</button>';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerMuteBtn" title="' + esc(t('ch_sound_title')) + '">\u{1F50A}</button>';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerPipBtn" title="' + esc(t('ch_pip_title')) + '">\u26f6</button>';
  html += '</span>';
  html += '</span>';
  slot.innerHTML = html;

  const el = document.getElementById('channelPlayer');
  const wrap = document.getElementById('channelPlayerWrap');
  const FALLBACK_WIDTH = 224; // seulement si le lecteur n'est pas encore mesurable (test, rendu différé)
  const slotWidth = wrap && typeof wrap.getBoundingClientRect === 'function' ? wrap.getBoundingClientRect().width : 0;
  const width = Math.round(slotWidth > 0 ? slotWidth : FALLBACK_WIDTH);
  const height = Math.round((width * 9) / 16);
  if (wrap) {
    wrap.style.width = width + 'px';
    wrap.style.height = height + 'px';
  }

  const mimeType = guessVideoMimeType(playerUrl);
  // muted:false — le son réel du flux ; la lecture ne démarre que sur
  // un clic explicite (geste utilisateur, donc audio autorisé).
  analyseVideoPlayer = videojs(el, {
    controls: false,
    autoplay: false,
    muted: false,
    preload: 'auto',
    width: width,
    height: height,
    sources: [mimeType ? { src: playerUrl, type: mimeType } : { src: playerUrl }],
  });
  simplePlayerUrl = playerUrl;

  // Icônes synchronisées sur les événements réels du lecteur (play,
  // pause, volumechange), pas seulement basculées au clic : restent
  // justes si l'état change autrement (fenêtre PiP, par exemple).
  const playBtn = document.getElementById('channelPlayerPlayBtn');
  if (playBtn) {
    const syncPlayIcon = () => {
      playBtn.textContent = analyseVideoPlayer.paused() ? '\u25b6' : '\u23f8';
    };
    playBtn.addEventListener('click', () => {
      if (analyseVideoPlayer.paused()) analyseVideoPlayer.play().catch(() => {});
      else analyseVideoPlayer.pause();
    });
    analyseVideoPlayer.on('play', syncPlayIcon);
    analyseVideoPlayer.on('pause', syncPlayIcon);
    syncPlayIcon();
  }

  const muteBtn = document.getElementById('channelPlayerMuteBtn');
  if (muteBtn) {
    const syncMuteIcon = () => {
      muteBtn.textContent = analyseVideoPlayer.muted() ? '\u{1F507}' : '\u{1F50A}';
    };
    muteBtn.addEventListener('click', () => {
      analyseVideoPlayer.muted(!analyseVideoPlayer.muted());
    });
    analyseVideoPlayer.on('volumechange', syncMuteIcon);
    syncMuteIcon();
  }

  // Picture-in-Picture : son propre bouton, ne fait que ça (Firefox ne
  // le supporte pas : clic sans effet plutôt qu'une exception).
  const pipBtn = document.getElementById('channelPlayerPipBtn');
  if (pipBtn) {
    pipBtn.addEventListener('click', () => {
      if (document.pictureInPictureEnabled && !analyseVideoPlayer.isInPictureInPicture()) {
        analyseVideoPlayer.requestPictureInPicture().catch(() => {});
      }
    });
  }
}

// Rough day-span label from an ISO {start, end} time_range — "~N jours"
// for a multi-day span, "moins d'un jour" for anything shorter, to
// mirror the mockup's "~9 days" chip without pretending false precision.
function periodSpanLabel(timeRange) {
  if (!timeRange || !timeRange.start || !timeRange.end) return null;
  const days = (Date.parse(timeRange.end) - Date.parse(timeRange.start)) / 86400000;
  if (!Number.isFinite(days) || days <= 0) return null;
  return days < 1 ? t('ch_less_than_a_day') : '~' + Math.round(days) + ' ' + (Math.round(days) > 1 ? t('ch_days_plural') : t('ch_days_singular'));
}

async function refreshChannel(channelId, btn) {
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('ch_refreshing');
  try {
    const res = await fetch('/channel-refresh', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ channel_id: channelId }),
    });
    if (res.ok) {
      const data = await res.json();
      await tlReload();
      hmRefresh(channelId);
      // "Ce relevé" reflects the original live check's own parse, not
      // D1 — a background refresh doesn't change it, and re-running
      // dnaRefresh against it with no real data would just blank it
      // out. Only re-fetch when a D1-backed scope (week/90d) is active.
      const dnaSelect = document.getElementById('dnaScopeSelect');
      if (dnaSelect && dnaSelect.value !== 'current') dnaRefresh(channelId, null);

      // A refresh re-parses the feed from scratch (handleChannelRefresh
      // -> runCheckAndPersist -> upsertSource, routes/programs.js and
      // routes/doctor.js), so provider/format/playerUrl on the stored
      // source record may have just changed — most concretely, a
      // channel whose provider extraction was previously broken (or
      // whose player URL was only just set) needs its header and Ad
      // Load Profile gating re-evaluated against the FRESH record,
      // not left showing whatever was true when this Analyse view
      // first opened. Without this, "Actualiser" could report success
      // while the Ad Load import button stayed invisible until a full
      // page reload — confusing since the underlying fix had actually
      // already taken effect server-side.
      await loadSources();
      const updated = sourcesAll.find((s) => s.channelId === channelId);
      let liveBtn = btn;
      if (updated) {
        const headerWrap = document.getElementById('analyseHeaderWrap');
        if (headerWrap) {
          // Replacing this innerHTML orphans the original "btn" node
          // (and its click listener) — re-acquire + re-bind rather
          // than keep writing to a detached element afterward.
          noteLatestEpgDate(channelId, data.latest_epg_date);
          headerWrap.innerHTML = renderAnalyseChannelHeader(channelId, updated.name, updated.provider, updated.logoUrl, null, updated.playerUrl, updated.id, data.latest_epg_date, updated.hasErrors, updated.errorSummary);
          initAnalyseRefreshButton(channelId);
          initAnalyseDeleteChannelButton(updated.id, updated.name);
          initAnalyseVideoPlayer(updated.playerUrl);
          liveBtn = document.getElementById('analyseRefreshBtn') || btn;
        }
      }
      // Ads tab visibility/content — same reasoning as the header
      // re-render just above: a refresh may have just corrected
      // provider/format, which refreshAdsTab needs to re-evaluate
      // (not left stuck showing/hiding the tab based on what was true
      // when this Analyse view first opened).
      refreshAdsTab(channelId, updated && updated.provider, updated && updated.format);
      // Stream tab, 2026-09-15 — same reasoning as Ads just above: a
      // refresh may have just changed playerUrl itself (or corrected
      // it from empty to set), which eligibility genuinely depends on.
      refreshStreamTab(channelId);
      // Content tab deliberately NOT refreshed here — unlike Ads,
      // eligibility only depends on channelId (unchanged by this
      // refresh), and rebuilding the title selector would wipe out
      // whichever title the person might currently be looking at,
      // for a refresh they triggered to re-check the FEED, not to
      // reset what they were reading here. Monétisation tab, 2026-09-25
      // — same reasoning, also deliberately not refreshed here (its
      // eligibility is likewise just channelId, and re-rendering would
      // reset whichever platform the person currently has selected).

      liveBtn.textContent = data.program_count != null ? data.program_count + ' ' + (data.program_count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) : t('ch_refreshed');
      setTimeout(() => {
        liveBtn.textContent = originalText;
        liveBtn.disabled = false;
      }, 3000);
      return;
    }
    btn.textContent = t('severity_error');
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 3000);
}

function initAnalyseRefreshButton(channelId) {
  const btn = document.getElementById('analyseRefreshBtn');
  if (!btn || !channelId) return;
  btn.addEventListener('click', () => refreshChannel(channelId, btn));
}

// Cédric, 2026-09-25: "on n'a pas de bouton pour faire une suppression
// de chaine. ajoutes en un accessible unqiuement a un compte admin" —
// wires the header's own delete button (renderAnalyseChannelHeader,
// already master-only there) to the existing DELETE /sources/:id route
// (deleteSourceAndAllData, models/sources.js — already the real,
// full-inventory deletion, not just the memorized-channel KV record).
// Reuses the exact same confirmation copy as the Check tab's own
// #deleteSourceBtn (client/sources.js) — one real "this is permanent"
// message, not two different-sounding ones for the same action.
async function deleteChannelFromAnalyse(channelUuid, name, btn) {
  if (!confirm(t('src_confirm_delete_prefix') + (name || '') + t('src_confirm_delete_suffix'))) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('ch_deleting_channel');
  try {
    const res = await fetch('/sources/' + channelUuid, { method: 'DELETE', headers: authHeaders() });
    if (!res.ok) {
      btn.textContent = t('ch_delete_channel_error');
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 3000);
      return;
    }
    // The channel is genuinely gone — leaving its header/timeline/DNA
    // on screen would show stale data for something that no longer
    // exists. Reset Analyse back to its own empty state (same markup
    // tab-analyse.js's #analyseEmpty already uses when nothing is
    // selected yet) and drop the now-active row highlight, then
    // refresh the picker/sidebar (loadSources -> renderChannelGrid) so
    // it disappears from there too, without a full page reload.
    markActiveChannelRow(null);
    $('analyseHeaderWrap').innerHTML = '';
    $('analyseResults').innerHTML = '';
    $('analyseResults').classList.add('hidden');
    $('analyseEmpty').classList.remove('hidden');
    await loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
    setTimeout(() => {
      btn.textContent = originalText;
      btn.disabled = false;
    }, 3000);
  }
}

function initAnalyseDeleteChannelButton(channelUuid, name) {
  const btn = document.getElementById('analyseDeleteChannelBtn');
  if (!btn || !channelUuid) return;
  btn.addEventListener('click', () => deleteChannelFromAnalyse(channelUuid, name, btn));
}

function fmtIsoUtc(iso) {
  if (!iso) return null;
  return tzDateTimeLabel(iso);
}

// Pre-fills the Check tab's form to match the channel just picked —
// so if the person switches there, the source is already selected and
// ready to re-run, no retyping. Reuses the exact same wiring a manual
// dropdown selection triggers (updateSourceFieldsVisibility, defined
// in sources.js).
function selectSourceInCheckForm(source) {
  $('epgSourceSelect').value = source.url;
  $('epgUrl').value = source.url;
  $('epgRaw').value = '';
  updateSourceFieldsVisibility();

  // Also populates the read-only panel — regardless of which of the
  // two cards is actually visible for this session (see auth.js's
  // canAddChannels toggle), so a restricted "reader" who lands here
  // via the memorized-channels grid sees their channel's URL and can
  // click "Analyser" without needing edit rights on anything.
  const readOnlyUrl = $('checkReadOnlyUrl');
  const readOnlyBtn = $('checkReadOnlyRunBtn');
  if (readOnlyUrl) readOnlyUrl.textContent = source.url;
  if (readOnlyBtn) readOnlyBtn.disabled = false;
}

// Clears the Check tab back to a blank "new channel" state — used by
// the "+" tile below. Without this, clicking "+" only switched tabs
// (activateTab('check')) and left whatever a PREVIOUS channel's
// selection/results were still showing, which read as the button
// "doing nothing" since the form looked unchanged.
function resetCheckForm() {
  $('epgSourceSelect').value = '';
  $('epgUrl').value = '';
  $('epgRaw').value = '';
  $('statusLine').textContent = '';
  $('statusLine').className = 'status-line';
  $('results').classList.add('hidden');
  $('results').innerHTML = '';
  $('checkD1Preview').classList.add('hidden');
  $('checkD1Preview').innerHTML = '';
  updateSourceFieldsVisibility();
}

// A lightweight D1-only summary for the Check tab — deliberately NOT a
// full Doctor report (that needs an actual fresh parse: XML validity,
// gaps/overlaps, per-field completeness — none of which D1 stores).
// Just enough from what's already recorded to answer "do I even need
// to re-check this right now" before spending a fetch+parse on it.
// Reuses /channel-history (already returns has_error per program,
// see migrations/0003_error_flag.sql) rather than a new route.
async function loadCheckD1Preview(source) {
  const container = document.getElementById('checkD1Preview');
  if (!container || !source.channelId) return;

  container.classList.remove('hidden');
  container.innerHTML = '<div class="card"><div class="empty">' + esc(t('ch_loading_preview')) + '</div></div>';

  try {
    const now = Date.now();
    const sinceIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const untilIso = new Date(now + 24 * 60 * 60 * 1000).toISOString();
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(source.channelId) + '&since=' + encodeURIComponent(sinceIso) + '&until=' + encodeURIComponent(untilIso),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      container.innerHTML = '';
      container.classList.add('hidden');
      return;
    }
    const { programs } = await res.json();
    const known = (programs || []).filter((p) => p.has_error != null);
    const cleanPct = known.length ? Math.round(((known.length - known.filter((p) => p.has_error).length) / known.length) * 1000) / 10 : null;

    let html = '<div class="card">';
    html += '<div class="widget-header"><h3 style="margin:0;">' + esc(t('ch_d1_preview_title')) + '</h3>' + infoIcon(t('ch_d1_preview_tooltip')) + '</div>';
    html += '<p class="hint" style="margin-bottom:10px;">' + t('ch_d1_preview_hint') + '</p>';
    html += '<div class="kpi-row">';
    html += kpiCard(t('ch_last_check'), source.lastCheckedAt ? fmtIsoUtc(source.lastCheckedAt) : '\u2014', '', t('ch_last_check_tooltip'));
    html += kpiCard(t('ch_stored_programmes'), programs.length, t('ch_stored_programmes_foot'), t('ch_stored_programmes_tooltip'));
    html += kpiCard(
      t('ch_known_quality'),
      cleanPct != null ? cleanPct + '%' : '\u2014',
      cleanPct != null ? t('ch_known_quality_foot_prefix') + known.length + t('ch_known_quality_foot_suffix') : t('ch_known_quality_foot_unknown'),
      t('ch_known_quality_tooltip')
    );
    html += '</div>';
    html += '</div>';
    container.innerHTML = html;
  } catch {
    container.innerHTML = '';
    container.classList.add('hidden');
  }
}

// Updates ONLY the "EPG disponible jusqu'au" line (a stable-id div
// inside the header, see renderAnalyseChannelHeader above) — never
// touches the rest of the header's innerHTML, most importantly the
// video player, which would lose its playback state (and briefly
// flash/reload) if its DOM node were ever recreated out from under
// it. Safe to call with a falsy value too (clears the line back to
// empty, same as the initial render would for an unknown date).
function patchLatestEpgDateLine(latestEpgDate, channelId) {
  const el = document.getElementById('analyseChannelLatestEpg');
  if (el) el.innerHTML = formatLatestEpgDateLine(latestEpgDate);
  if (channelId) noteLatestEpgDate(channelId, latestEpgDate);
}

// Fire-and-forget — Cédric's explicit request: this line should show
// up permanently, not only right after a live check or a refresh
// (which already knew the date directly from their own response,
// with no extra request needed). Picking a channel from the
// memorized-channels grid never re-checks the feed, so this is the
// one path that previously left the line simply absent. A dedicated,
// deliberately tiny route (GET /channel-latest-epg-date,
// routes/programs.js — a single MAX(end_at) query for ONE channel)
// rather than enriching every channel returned by GET /sources, which
// would multiply this query across however many channels are
// memorized on every single grid load — working directly against the
// CPU-budget reduction just applied to the cron (1.7.37). Never
// awaited by its caller: the header renders immediately without this
// line, then it fills in a moment later once the request resolves.
async function fetchAndPatchLatestEpgDate(channelId) {
  if (!channelId) return;
  try {
    const res = await fetch('/channel-latest-epg-date?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    patchLatestEpgDateLine(data.latest_epg_date, channelId);
  } catch {
    // best-effort — the line simply stays absent rather than erroring visibly
  }
}

// Cédric, 2026-08-25 : "chaque ligne etant clickable pour ainsi
// choisir quelle chaine visualiser [...] pour la chaine selectionnée,
// fait une ligne 'jaune or' horizontale basse pour la marque." Suit
// la ligne actuellement marquée dans le bandeau — jamais utilisé pour
// la grille classique, qui n'a pas cette notion (cliquer une tuile
// navigue directement, rien à garder "actif" dans la grille
// elle-même).
let currentChannelSourceId = null;

function markActiveChannelRow(sourceId) {
  currentChannelSourceId = sourceId;
  try { if (sourceId) localStorage.setItem('es_last_channel', sourceId); } catch (e) { /* stockage indisponible */ }
  const list = document.getElementById('channelSidebarList');
  // Defensive on purpose, not just for tests — this runs on every
  // single channel selection (loadChannelAnalyse) regardless of
  // whether the sidebar is even the active picker right now (≤3
  // memorized channels never renders #channelSidebarList at all).
  if (!list || typeof list.querySelectorAll !== 'function') return;
  list.querySelectorAll('.channel-row').forEach((row) => {
    row.classList.toggle('active', row.dataset.sourceId === sourceId);
  });
}

async function loadChannelAnalyse(source) {
  activateTab('analyse');
  $('analyseEmpty').classList.add('hidden');
  markActiveChannelRow(source.id);

  const headerHtml = renderAnalyseChannelHeader(source.channelId, source.name, source.provider, source.logoUrl, null, source.playerUrl, source.id, undefined, source.hasErrors, source.errorSummary);
  const headerWrapEl = $('analyseHeaderWrap');
  if (headerWrapEl) headerWrapEl.innerHTML = headerHtml;
  fetchAndPatchLatestEpgDate(source.channelId);

  const analyseHtml = renderTimeline([], source.channelId) + renderHeatmap(source.channelId) + renderDna(null, source.channelId, false);
  $('analyseResults').innerHTML = analyseHtml;
  $('analyseResults').classList.remove('hidden');

  // Le lecteur d'abord, isolé : une erreur dans la frise, la vue semaine, la heatmap ou le DNA (donnée
  // inattendue, réseau) ne doit jamais empêcher le lecteur de s'afficher (il était construit en dernier).
  try { initAnalyseVideoPlayer(source.playerUrl); } catch (e) { console.error('player init failed', e); }
  initAnalyseRefreshButton(source.channelId);
  initAnalyseDeleteChannelButton(source.id, source.name);
  try { await initTimeline([], source.channelId, []); } catch (e) { console.error('timeline init failed', e); }
  try { initWeekView(source.channelId); } catch (e) { console.error('week view init failed', e); }
  try { initHeatmap(source.channelId); } catch (e) { console.error('heatmap init failed', e); }
  try { initDna(source.channelId, null, false); } catch (e) { console.error('dna init failed', e); }
  refreshAdsTab(source.channelId, source.provider, source.format);
  refreshContentTab(source.channelId);
  refreshStreamTab(source.channelId);
  refreshMonetizationTab(source.channelId);

  // Also fill in the Check tab in the background — see
  // selectSourceInCheckForm/loadCheckD1Preview above — so it's ready
  // whether or not the person switches there.
  selectSourceInCheckForm(source);
  loadCheckD1Preview(source);
}

// Relative "how long ago" for the channel tile tooltip — answers
// "has this been refreshed since I deployed a fix" at a glance
// without needing to open each channel or hit /sources by hand.
// Fed by lastCheckedAt, which a manual check and the cron
// auto-refresh both update identically (see upsertSource in
// models/sources.js) — no way to tell WHICH one touched it last, but
// that's fine for this purpose: either one means the data is current.
function fmtRelativeSince(iso) {
  if (!iso) return t('ch_never_checked');
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return t('ch_never_checked');
  const mins = Math.round(ms / 60000);
  if (mins < 1) return t('ch_just_now');
  if (mins < 60) return t('ch_ago_minutes').replace('{n}', mins);
  const hours = Math.round(mins / 60);
  if (hours < 24) return t('ch_ago_hours').replace('{n}', hours);
  const days = Math.round(hours / 24);
  return t('ch_ago_days').replace('{n}', days);
}

// Cédric, 2026-08-26 : "ajouter un barre vertiacale gauche de
// bordure pour chaque cellule dont la date de refresh est superieure
// à 1J, couleur: orange." Seuil déjà établi par fmtRelativeSince
// juste au-dessus (24h — le même calcul y bascule déjà "il y a Nh"
// en "il y a Nj") — pas un nouveau seuil inventé séparément. Une
// chaîne jamais vérifiée (lastCheckedAt null/invalide) compte aussi
// comme "plus de 1 jour" — c'est encore plus vrai qu'une chaîne
// vérifiée hier, pas une exception à traiter à part.
function isChannelStale(iso) {
  if (!iso) return true;
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return true;
  return ms > 24 * 60 * 60 * 1000;
}

// Cédric, 2026-09-03 : "je voudrais pouvoir etre alerté quand une
// EPG à moins d'une journée de data dans le futur." Same 24h
// threshold as the server-side alert email (lib/epg-runway-alert.js,
// EPG_RUNWAY_ALERT_HOURS) — one number, not two that could silently
// drift apart. Deliberately a DIFFERENT signal from isChannelStale
// right above: that one tracks when the feed was last FETCHED
// (lastCheckedAt), this one tracks how far into the FUTURE the
// feed's own program data currently reaches (latest_epg_date) — a
// channel checked every hour can still be genuinely running low on
// forward coverage if its provider just isn't publishing far enough
// ahead. No data at all counts as low too, not a separate case.
function isEpgRunwayLow(latestEpgDateIso) {
  if (!latestEpgDateIso) return true;
  const ms = Date.parse(latestEpgDateIso) - Date.now();
  if (Number.isNaN(ms)) return true;
  return ms < 24 * 60 * 60 * 1000;
}

function renderChannelGrid(sources) {
  const sidebar = document.getElementById('channelSidebar');
  const withChannel = (sources || []).filter((s) => s.channelId);
  // Depuis 1.10.2 le bandeau vertical est TOUJOURS le sélecteur de
  // chaîne (Cédric, 2026-10-20 : barre verticale des chaînes, puis
  // barre verticale des onglets) — il porte aussi le lecteur simple,
  // qui doit rester visible même avec une ou deux chaînes. L'ancienne
  // grille de tuiles (≤ 3 chaînes) a disparu ; le nom de cette
  // fonction est conservé, ses appelants (loadSources, etc.) n'ont pas
  // changé.
  if (sidebar && sidebar.classList && typeof sidebar.classList.remove === 'function') sidebar.classList.remove('hidden');
  renderChannelSidebar(withChannel);
  // Une seule chaîne (Cédric, 2026-10-21) : plus de colonne des chaînes,
  // le lecteur simple et les vumètres se rangent sous la barre d'icônes.
  const single = withChannel.length === 1;
  const layout = document.getElementById('appLayout');
  if (layout && layout.classList) {
    if (single && typeof layout.classList.add === 'function') layout.classList.add('single-channel');
    else if (!single && typeof layout.classList.remove === 'function') layout.classList.remove('single-channel');
  }
  placeSimplePlayer(single);
  // Connexion sans chaîne ouverte : le lecteur de prévisualisation ne restait vide (donc masqué) qu'après un clic.
  // On y met le flux de la dernière chaîne ouverte (sinon la première qui en a un), sans ouvrir son analyse.
  if (currentChannelSourceId == null && !analyseVideoPlayer) {
    let lastId = null;
    try { lastId = localStorage.getItem('es_last_channel'); } catch (e) { /* ignore */ }
    const pick = withChannel.find((s) => s.id === lastId && s.playerUrl) || withChannel.find((s) => s.playerUrl);
    if (pick) { try { initAnalyseVideoPlayer(pick.playerUrl); resizeSimplePlayer(); } catch (e) { console.error('preview player init failed', e); } }
  }
  // Sans colonne, plus aucun moyen de cliquer la chaîne : elle est
  // chargée d'office, une seule fois (pas à chaque rafraîchissement).
  if (single && currentChannelSourceId == null) {
    try { Promise.resolve(loadChannelAnalyse(withChannel[0])).catch(() => {}); } catch (e) { /* ignore */ }
  }
  if (typeof fitChannelSidebar === 'function') fitChannelSidebar();
}

// Le lecteur simple vit dans le bandeau des chaînes, ou dans la colonne
// de la barre d'icônes quand il n'y a qu'une chaîne. Le même élément est
// déplacé (la lecture en cours n'est pas coupée), puis redimensionné.
// Cadran numérique au-dessus du lecteur (Cédric, 2026-11-12) : chiffres à segments, centré sur la largeur
// de la colonne des chaînes, avec le sélecteur de fuseau (UTC, local, puis les autres). Le fuseau choisi
// règle l'affichage des heures de toute l'application (rechargement de la page au changement).
const CLOCK_SEGMENTS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
const CLOCK_SEG_POINTS = {
  a: '3,2 5,0 15,0 17,2 15,4 5,4', g: '3,18 5,16 15,16 17,18 15,20 5,20', d: '3,34 5,32 15,32 17,34 15,36 5,36',
  f: '2,3 4,5 4,15 2,17 0,15 0,5', b: '18,3 20,5 20,15 18,17 16,15 16,5',
  e: '2,19 4,21 4,31 2,33 0,31 0,21', c: '18,19 20,21 20,31 18,33 16,31 16,21',
};
function clockDigitSvg(d) {
  const on = CLOCK_SEGMENTS[d] || '';
  let polys = '';
  for (const k of on) polys += '<polygon points="' + CLOCK_SEG_POINTS[k] + '"/>';
  return '<svg class="clock-digit" viewBox="-1 0 22 36" aria-hidden="true"><g fill="currentColor">' + polys + '</g></svg>';
}
const CLOCK_COLON_SVG = '<svg class="clock-colon" viewBox="0 0 6 36" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="11" r="2"/><circle cx="3" cy="25" r="2"/></g></svg>';
function tickSidebarClock() {
  const el = document.getElementById('clockDigits');
  if (!el) return;
  const now = Date.now();
  const hms = tzHMS(now);
  el.innerHTML = hms.split('').map((c) => (c === ':' ? CLOCK_COLON_SVG : clockDigitSvg(c))).join('');
  el.setAttribute('aria-label', hms + ' ' + tzLabel(now));
}
function initClockZoneSelect() {
  const sel = document.getElementById('clockZone');
  if (!sel) return;
  let zones = [];
  try { zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch (e) { zones = []; }
  if (!zones.length) zones = ['Europe/Paris', 'Europe/London', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Lisbon', 'Europe/Athens', 'Europe/Moscow', 'Africa/Casablanca', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'America/Sao_Paulo', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  zones = zones.filter((z) => z !== 'UTC' && z !== 'Etc/UTC');
  let browserZone = 'local';
  try { browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch (e) { /* ignore */ }
  sel.innerHTML = '<option value="utc">' + esc(t('clock_zone_utc')) + '</option>' +
    '<option value="local">' + esc(t('clock_zone_local')) + ' — ' + esc(browserZone) + '</option>' +
    '<optgroup label="' + esc(t('clock_zone_others')) + '">' + zones.map((z) => '<option value="' + esc(z) + '">' + esc(z) + '</option>').join('') + '</optgroup>';
  sel.value = CURRENT_TZ;
  if (sel.value !== CURRENT_TZ) sel.value = 'utc';
  sel.addEventListener('change', () => {
    setTzMode(sel.value);
    location.reload();
  });
}
tickSidebarClock();
initClockZoneSelect();
if (typeof setInterval === 'function') setInterval(() => { if (!document.hidden) tickSidebarClock(); }, 1000);

function placeSimplePlayer(single) {
  const slot = document.getElementById('simplePlayerSlot');
  const rail = document.getElementById('railCol');
  const side = document.getElementById('channelSidebar');
  if (!slot || !rail || !side || typeof rail.appendChild !== 'function' || typeof side.appendChild !== 'function') return;
  const target = single ? rail : side;
  const clock = document.getElementById('sidebarClock');
  if (slot.parentNode !== target) {
    if (clock) target.appendChild(clock);
    target.appendChild(slot);
  }
  resizeSimplePlayer();
}

function resizeSimplePlayer() {
  const wrap = document.getElementById('channelPlayerWrap');
  if (!analyseVideoPlayer || !wrap || typeof wrap.getBoundingClientRect !== 'function') return;
  wrap.style.width = '';
  wrap.style.height = '';
  const w = Math.round(wrap.getBoundingClientRect().width);
  if (!(w > 0)) return;
  const h = Math.round((w * 9) / 16);
  wrap.style.width = w + 'px';
  wrap.style.height = h + 'px';
  try { analyseVideoPlayer.width(w); analyseVideoPlayer.height(h); } catch (e) { /* ignore */ }
}

// Favoris (Cédric, 2026-10-20) : étoile à 5 branches dans chaque ligne
// du bandeau ; une chaîne favorite est toujours listée en haut. Stockage
// par navigateur (localStorage), ids de sources. Toujours en try/catch :
// le stockage peut être indisponible (navigation privée, tests).
const FAVORITE_CHANNELS_KEY = 'es_epg_favorite_channels';
let latestEpgDatesCache = {};
let latestEpgDatesCacheAt = 0;

// Cédric, 2026-11-24 : "la date affichée dans la barre de navigation,
// pour chaque chaîne, ne correspond pas au dernier event réellement
// décrit dans l'EPG (tv78 : 24/11 en rouge alors que la vue
// hebdomadaire est complète jusqu'au 25)". Cause : ce cache n'était
// rempli qu'une fois et jamais invalidé — après un Refresh, un check
// ou la simple ouverture de la chaîne, le cartouche Analyse recevait
// la date fraîche du serveur mais la ligne du bandeau gardait l'ancienne.
// Toute date fraîche reçue (check, refresh, ouverture) passe désormais
// ici : le cache est mis à jour et la ligne du bandeau repeinte.
function noteLatestEpgDate(channelId, iso) {
  if (!channelId) return;
  latestEpgDatesCache[channelId] = iso || null;
  const list = document.getElementById('channelSidebarList');
  if (list && typeof list.querySelectorAll === 'function' && typeof applyLatestEpgDates === 'function') applyLatestEpgDates(list);
}

function loadFavoriteChannelIds() {
  try {
    const raw = localStorage.getItem(FAVORITE_CHANNELS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch (e) { return []; }
}

function saveFavoriteChannelIds(ids) {
  try { localStorage.setItem(FAVORITE_CHANNELS_KEY, JSON.stringify(ids)); } catch (e) { /* ignore */ }
}

function toggleFavoriteChannel(sourceId) {
  const ids = loadFavoriteChannelIds();
  const i = ids.indexOf(sourceId);
  if (i >= 0) ids.splice(i, 1); else ids.push(sourceId);
  saveFavoriteChannelIds(ids);
  return i < 0;
}

// Favorites first, original order preserved inside each group.
function orderChannelsWithFavorites(list, favIds) {
  const favs = list.filter((s) => favIds.indexOf(s.id) >= 0);
  const rest = list.filter((s) => favIds.indexOf(s.id) < 0);
  return favs.concat(rest);
}

function favStar(sourceId, favIds) {
  const on = favIds.indexOf(sourceId) >= 0;
  const label = t(on ? 'ch_fav_remove' : 'ch_fav_add');
  return '<span class="channel-fav' + (on ? ' on' : '') + '" role="button" tabindex="0" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" data-fav-id="' + esc(sourceId) + '">' + FAV_STAR_SVG + '</span>';
}

const FAV_STAR_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" stroke-width="1.6" stroke-linejoin="round"/></svg>';

// Bandeau latéral fixe — rendu une seule fois par vrai chargement de
// GET /sources (comme la grille elle-même) ; le marquage de la ligne
// active ensuite (markActiveChannelRow, plus haut) ne reconstruit
// jamais cette liste, juste une classe CSS ajoutée/retirée — pas de
// vrai re-rendu à chaque sélection.
// Filtre par plateforme de distribution (Cédric, 2026-11-12). '' = toutes ;
// '__none__' = chaînes sans plateforme renseignée. Mémorisé par navigateur.
const PLATFORM_FILTER_KEY = 'es_epg_platform_filter';
const PLATFORM_FILTER_NONE = '__none__';
function loadPlatformFilter() {
  try { return localStorage.getItem(PLATFORM_FILTER_KEY) || ''; } catch (e) { return ''; }
}
function savePlatformFilter(v) {
  try { if (v) localStorage.setItem(PLATFORM_FILTER_KEY, v); else localStorage.removeItem(PLATFORM_FILTER_KEY); } catch (e) { /* best effort */ }
}
function channelMatchesPlatformFilter(s, filter) {
  const list = Array.isArray(s.distributionPlatforms) ? s.distributionPlatforms : [];
  if (!filter) return true;
  if (filter === PLATFORM_FILTER_NONE) return list.length === 0;
  return list.some((p) => String(p).toLowerCase() === filter.toLowerCase());
}
// Remplit le sélecteur (visible seulement si au moins une chaîne a une plateforme) et renvoie le filtre actif.
function syncPlatformFilterControl(allChannels) {
  const wrap = document.getElementById('channelPlatformFilterWrap');
  const sel = document.getElementById('channelPlatformFilter');
  if (!wrap || !sel) return '';
  const platforms = allDistributionPlatforms(allChannels);
  // Réservé aux administrateurs (Cédric, 2026-11-12) : les autres utilisateurs ne voient ni le sélecteur ni son effet.
  if (!IS_ADMIN || !platforms.length) {
    wrap.classList.add('hidden');
    return '';
  }
  let filter = loadPlatformFilter();
  const valid = filter === '' || filter === PLATFORM_FILTER_NONE || platforms.some((p) => p.toLowerCase() === filter.toLowerCase());
  if (!valid) { filter = ''; savePlatformFilter(''); }
  sel.innerHTML = '<option value="">' + esc(t('platform_filter_all')) + '</option>' +
    platforms.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('') +
    '<option value="' + PLATFORM_FILTER_NONE + '">' + esc(t('platform_filter_none')) + '</option>';
  sel.value = filter;
  wrap.classList.remove('hidden');
  return filter;
}

function renderChannelSidebar(withChannelAll) {
  const list = document.getElementById('channelSidebarList');
  if (!list) return;
  const platformFilter = syncPlatformFilterControl(withChannelAll);
  const withChannelRaw = (withChannelAll || []).filter((s) => channelMatchesPlatformFilter(s, platformFilter));
  const favIds = loadFavoriteChannelIds();
  const withChannel = orderChannelsWithFavorites(withChannelRaw, favIds);

  const countEl = document.getElementById('channelSidebarCount');
  if (countEl) countEl.textContent = withChannel.length > 10 ? ' (' + withChannel.length + ')' : '';

  const emptyHint = withChannel.length ? '' : '<p class="hint channel-sidebar-empty">' + (platformFilter ? t('platform_filter_empty') : CAN_ADD_CHANNELS ? t('ch_no_memorized_channel_editable') : t('ch_no_memorized_channel_readonly')) + '</p>';
  list.innerHTML = emptyHint + withChannel.map((s) => {
    const errorDot = s.hasErrors ? '<span class="channel-row-error-dot" title="' + esc(errorTooltip(s.errorSummary)) + '"></span>' : '';
    const staleClass = isChannelStale(s.lastCheckedAt) ? ' stale' : '';
    return '<button type="button" class="channel-row' + staleClass + '" data-source-id="' + esc(s.id) + '" data-channel-id="' + esc(s.channelId) + '">' +
      '<span class="channel-row-logo">' + (s.logoUrl ? '<img src="' + esc(s.logoUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</span>' +
      '<span class="channel-row-top">' +
        favStar(s.id, favIds) +
        '<span class="channel-row-checked">' + errorDot + esc(fmtRelativeSince(s.lastCheckedAt)) + '</span>' +
      '</span>' +
      '<span class="channel-row-bottom">' +
        '<span class="channel-row-name">' + esc(s.name) + '</span>' +
        '<span class="channel-row-epg-max" data-epg-max-for="' + esc(s.channelId) + '">\u2026</span>' +
      '</span>' +
    '</button>';
  }).join('') + (CAN_ADD_CHANNELS ? '<button type="button" class="channel-add-row" id="channelAddRow">+ ' + esc(t('ch_new_channel')) + '</button>' : '');

  const addRow = document.getElementById('channelAddRow');
  if (addRow) addRow.addEventListener('click', () => { resetCheckForm(); activateTab('check'); });

  list.querySelectorAll('.channel-row[data-source-id]').forEach((row) => {
    row.addEventListener('click', (ev) => {
      if (ev && ev.target && ev.target.closest && ev.target.closest('.channel-fav')) return;
      const source = withChannel.find((s) => s.id === row.dataset.sourceId);
      if (source) loadChannelAnalyse(source);
    });
  });
  list.querySelectorAll('.channel-fav[data-fav-id]').forEach((star) => {
    const toggle = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      toggleFavoriteChannel(star.dataset.favId);
      renderChannelSidebar(withChannelAll);
    };
    star.addEventListener('click', toggle);
    star.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') toggle(ev);
    });
  });
  const filterSel = document.getElementById('channelPlatformFilter');
  if (filterSel && !filterSel.dataset.bound) {
    filterSel.dataset.bound = '1';
    filterSel.addEventListener('change', () => {
      savePlatformFilter(filterSel.value);
      renderChannelSidebar(window.__channelSidebarAll || []);
    });
  }
  window.__channelSidebarAll = withChannelAll;
  markActiveChannelRow(currentChannelSourceId);
  applyLatestEpgDates(list);

  // Cédric, 2026-08-25 : "en dessous de last update la date max
  // d'EPG" — pour CHAQUE ligne, pas seulement celle sélectionnée. Un
  // vrai appel batch (POST /channels-latest-epg-dates,
  // getLatestEpgDatesBatch côté serveur — une seule requête D1
  // GROUP BY pour toute la liste) plutôt qu'un fetch par chaîne, qui
  // multiplierait le coût D1 par le nombre de chaînes mémorisées à
  // chaque chargement du bandeau — exactement ce que
  // GET /channel-latest-epg-date avait déjà pris soin d'éviter pour
  // le cas à une seule chaîne. Fire-and-forget, jamais bloquant :
  // chaque cellule affiche "…" jusqu'à résolution, puis se remplit —
  // même posture que fetchAndPatchLatestEpgDate pour la vue Analyse.
  const channelIds = [...new Set(withChannel.map((s) => s.channelId).filter(Boolean))];
  // Re-rendu déclenché par une étoile : les dates sont déjà en cache,
  // pas de nouvel appel batch.
  // Cache périmé au bout de 2 min : une chaîne rafraîchie par le cron
  // ou par un autre onglet ne doit pas garder indéfiniment sa vieille date.
  const cacheStale = Date.now() - latestEpgDatesCacheAt > 120000;
  const missing = channelIds.filter((id) => cacheStale || !(id in latestEpgDatesCache));
  if (missing.length) {
    fetch('/channels-latest-epg-dates', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ channel_ids: channelIds }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const dates = data.latest_epg_dates || {};
        channelIds.forEach((id) => { latestEpgDatesCache[id] = dates[id] || null; });
        latestEpgDatesCacheAt = Date.now();
        applyLatestEpgDates(list);
      })
      .catch(() => {
        list.querySelectorAll('[data-epg-max-for]').forEach((el) => { el.textContent = '\u2014'; });
      });
  }
}

// Remplit les cellules "date max d'EPG" depuis le cache (les cellules
// dont l'id n'est pas encore en cache gardent leur "…").
function applyLatestEpgDates(list) {
  list.querySelectorAll('[data-epg-max-for]').forEach((el) => {
    const id = el.dataset.epgMaxFor;
    if (!(id in latestEpgDatesCache)) return;
    const iso = latestEpgDatesCache[id];
    el.textContent = iso ? fmtShortDate(iso) : '\u2014';
    const isLow = isEpgRunwayLow(iso);
    el.classList.toggle('epg-low-runway', isLow);
    el.title = isLow ? t('ch_epg_low_runway_title') : '';
  });
}

// Format court, même convention que formatLatestEpgDateLine
// (client/channels.js) pour la même donnée dans le cartouche Analyse,
// juste sans l'année (espace réduit dans le bandeau) — même bascule
// selon la langue via formatLocalizedShortDate (utils.js), voir son
// propre en-tête (Cédric, 2026-09-25).
function fmtShortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '\u2014';
  return formatLocalizedShortDate(d);
}
`;

writeModule(
  '/home/claude/epg-doctor/src/frontend/client/channels.js',
  'CHANNELS_JS',
  channelsJs,
  '// channels.js (client) — the memorized-channels picker grid at the\n' +
  '// top of the app (icons + name, click -> straight to Analyse reading\n' +
  '// from D1, no fetch/parse) plus the shared Analyse-header builder\n' +
  '// (name/provider/logo/refresh button) also used by doctor-run.js\'s\n' +
  '// live-check path, so both entry points render identically.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.'
);




