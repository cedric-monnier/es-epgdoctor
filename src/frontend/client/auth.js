// auth.js — the login gate. Validates via /whoami (works for both the
// master key and a per-user token), restores a stored session on
// reload, and reveals the Users tab and the API & MCP tab only for
// the master key.
//
// Calls loadUsers()/loadSources() (client/users.js, client/sources.js)
// and loadApiKeys()/loadAccessAudit() (client/api-mcp.js) on successful
// entry — safe forward references since these are hoisted function
// declarations, concatenated into the same script.

export const AUTH_JS = `
async function enterWithKey(key) {
  const res = await fetch('/whoami', { headers: { 'Authorization': 'Bearer ' + key } });
  if (!res.ok) return false;
  const data = await res.json();
  if (!data.authorized) return false;
  CURRENT_KEY = key;
  IS_MASTER = Boolean(data.isMaster);
  IS_ADMIN = IS_MASTER || data.isAdmin === true;
  CAN_ADD_CHANNELS = data.canAddChannels !== false; // absent (older /whoami, shouldn't happen post-deploy but stay permissive rather than lock someone out on a stale response) or true -> allowed
  localStorage.setItem(STORAGE_KEY, key);
  $('gate').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('sessionLine').textContent = IS_MASTER ? t('session_master') : t('session_user') + (data.name || t('session_user_fallback')) + '.';
  renderImpersonationNotice(data.name);
  $('usersTabBtn').classList.toggle('hidden', !IS_MASTER);
  $('apiMcpTabBtn').classList.toggle('hidden', !IS_MASTER);
  $('apiAuditTabBtn').classList.toggle('hidden', !IS_MASTER);
  // Vumètres (alimentés par le lecteur de l'onglet Stream) : admins seulement.
  if (typeof vuMetersSetEnabled === 'function') vuMetersSetEnabled(IS_ADMIN);
  // The add-channel form (URL/paste + Analyser) is a DIFFERENT
  // permission from simply viewing an already-permitted channel's
  // Analyse tab — the "Actualiser" button there is unaffected by this
  // toggle, see tab-check.js's own comment for why. Master is always
  // CAN_ADD_CHANNELS:true (see resolveAuth in models/users.js), so
  // this never hides anything for Cédric. A restricted "reader"
  // (canAddChannels:false) gets #checkReadOnlyForm instead — still
  // able to regenerate the analysis of a channel they can already
  // see, just not to add a new one or edit the URL.
  $('checkAddForm').classList.toggle('hidden', !CAN_ADD_CHANNELS);
  $('checkReadOnlyForm').classList.toggle('hidden', CAN_ADD_CHANNELS);
  if (IS_MASTER) { loadUsers(); loadApiKeys(); }
  loadSources();
  refreshPresence();
  if (!presencePollHandle) presencePollHandle = setInterval(refreshPresence, PRESENCE_POLL_MS);
  return true;
}

// Session « en tant que » : la clé maître est gardée dans sessionStorage (cet onglet seulement).
// Tant qu'elle y est et que la session courante n'est pas maître, la ligne de session le dit et
// propose de revenir ; sinon la sauvegarde est oubliée.
function renderImpersonationNotice(name) {
  let backup = null;
  try { backup = sessionStorage.getItem(IMPERSONATION_BACKUP_KEY); } catch { /* storage unavailable */ }
  if (!backup) return;
  if (IS_MASTER) { try { sessionStorage.removeItem(IMPERSONATION_BACKUP_KEY); } catch { /* ignore */ } return; }
  const line = $('sessionLine');
  line.textContent = t('session_impersonating') + ' ' + (name || t('session_user_fallback')) + ' ';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'icon-btn';
  back.style.cssText = 'color:var(--gold); border-color:var(--gold);';
  back.textContent = t('session_impersonation_back');
  back.addEventListener('click', () => {
    localStorage.setItem(STORAGE_KEY, backup);
    try { sessionStorage.removeItem(IMPERSONATION_BACKUP_KEY); } catch { /* ignore */ }
    location.reload();
  });
  line.appendChild(back);
}

// "N en ligne" in the header, hover shows a rich popup with per-user
// detail — but ONLY for a master session, and that split is decided
// server-side (GET /presence returns users:null for a non-master
// token, see handlePresence in routes/users.js) rather than by an
// isMaster check here — the client never has real detail to
// accidentally leak even if this logic had a bug. "Connected" itself
// is an approximation (see listOnlineUsers in models/users.js):
// active within the last 5 minutes, not a real live connection — this
// Worker has no websocket/session layer to know that precisely.
// Polled rather than pushed for the same reason.
//
// Cédric, 2026-09-08: "j'ai affiché '1 en ligne' mais je ne sais pas
// qui, ajoute un popup en hover avec les details de qui est
// connecté" — a plain native title tooltip already technically showed
// names before this, but it's easy to miss and shows almost nothing.
// Reuses the exact same hover-popup CSS pattern already established
// by infoIcon (client/utils.js: .info-icon/.info-icon-tip) — a new
// .header-presence-tip rule, styled identically, rather than
// inventing a second popup mechanism.
const PRESENCE_POLL_MS = 60000;
let presencePollHandle = null;
async function refreshPresence() {
  const el = $('headerPresence');
  if (!el) return;
  try {
    const res = await fetch('/presence', { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    let html = data.count + t('presence_online_suffix');
    if (data.users) {
      const others = data.users;
      const rows = others.length
        ? others.map((u) => {
            let row = '<strong>' + esc(u.name) + '</strong>';
            if (u.email) row += '<br>' + esc(u.email);
            row += '<br>' + esc(fmtRelativeSince(u.lastUsedAt));
            return '<div class="header-presence-user">' + row + '</div>';
          }).join('')
        : '<div class="header-presence-user">' + esc(t('presence_no_one_else')) + '</div>';
      html += '<span class="header-presence-tip">' + rows + '</span>';
    }
    el.innerHTML = html;
    el.classList.remove('hidden');
  } catch {
    // best-effort — a failed presence poll shouldn't disrupt anything else
  }
}

// Deliberately a full page reload rather than manually resetting every
// module's in-memory state (sourcesAll, timeline/heatmap/DNA caches,
// the users list...) one by one — logout is a full identity switch,
// and whoever logs in next (possibly a different, more restricted
// user, on a shared machine) must start from a guaranteed-clean slate
// rather than trust that every cache was individually cleared
// correctly. Explicitly stopping the presence poll first is technically
// redundant with the reload a moment later, but an in-flight /presence
// request tied to the old key has no reason to still be running once
// that key is gone.
$('logoutBtn').addEventListener('click', () => {
  if (presencePollHandle) {
    clearInterval(presencePollHandle);
    presencePollHandle = null;
  }
  localStorage.removeItem(STORAGE_KEY);
  try { sessionStorage.removeItem(IMPERSONATION_BACKUP_KEY); } catch { /* ignore */ }
  location.reload();
});

$('gateSubmit').addEventListener('click', async () => {
  const key = $('gateKey').value.trim();
  if (!key) return;
  const ok = await enterWithKey(key);
  if (!ok) {
    $('gateKey').value = '';
    const p = document.querySelector('#gate p');
    p.textContent = t('gate_invalid_key');
    p.style.color = 'var(--red)';
  }
});

// Cédric, 2026-09-04: "il faut que l'utilisateur entre son email et
// son mot de passe, pas uniquement une clé comme maintenant, c'est
// pas tres secure." Exchanges email+password for the SAME session
// token the raw-key flow above already produces, then hands off to
// the exact same enterWithKey(token) — every bit of post-login setup
// (localStorage, tab visibility, loadUsers/loadSources...) stays in
// that one place rather than duplicated here.
$('gateLoginSubmit').addEventListener('click', async () => {
  const email = $('gateEmail').value.trim();
  const password = $('gatePassword').value;
  if (!email || !password) return;
  const p = document.querySelector('#gate p');
  try {
    const res = await fetch('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok || !data.token) {
      $('gatePassword').value = '';
      p.textContent = data.error || t('gate_invalid_login');
      p.style.color = 'var(--red)';
      return;
    }
    const ok = await enterWithKey(data.token);
    if (!ok) {
      p.textContent = t('gate_invalid_login');
      p.style.color = 'var(--red)';
    }
  } catch {
    p.textContent = t('gate_network_error');
    p.style.color = 'var(--red)';
  }
});

// Toggles between the default email+password form and the raw-key one
// (master key, or a per-user account not yet migrated to a password —
// see epgAlertChannelIds' own sibling fields' comment, models/users.js,
// for why that migration is never forced). Purely a visibility swap,
// same underlying #gate — no separate page, no state to reset beyond
// which inputs are shown.
$('gateToggleModeBtn').addEventListener('click', () => {
  const showingLogin = !$('gateLoginForm').classList.contains('hidden');
  $('gateLoginForm').classList.toggle('hidden', showingLogin);
  $('gateKeyForm').classList.toggle('hidden', !showingLogin);
  $('gateToggleModeBtn').textContent = showingLogin ? t('gate_toggle_to_login') : t('gate_toggle_to_key');
  const p = document.querySelector('#gate p');
  p.textContent = showingLogin ? t('gate_desc') : t('gate_desc_password');
  p.style.color = '';
});

// The "choose your password" link from routes/auth.js's own
// handleSendPasswordSetup email — ?setup=<token> in the URL swaps the
// normal login gate for a dedicated password-choosing form instead.
// The token is stripped from the URL immediately (history.replaceState,
// not a reload) rather than left sitting in the address bar/browser
// history for longer than the single moment it's actually needed.
const setupParam = new URLSearchParams(location.search).get('setup');
if (setupParam) {
  $('gate').classList.add('hidden');
  $('passwordSetupGate').classList.remove('hidden');
  history.replaceState(null, '', location.pathname);

  $('setupPasswordSubmit').addEventListener('click', async () => {
    const password = $('setupPassword').value;
    const confirm = $('setupPasswordConfirm').value;
    const p = document.querySelector('#passwordSetupGate p');
    if (password.length < 8) {
      p.textContent = t('gate_setup_too_short');
      p.style.color = 'var(--red)';
      return;
    }
    if (password !== confirm) {
      p.textContent = t('gate_setup_mismatch');
      p.style.color = 'var(--red)';
      return;
    }
    try {
      const res = await fetch('/set-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupToken: setupParam, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        p.textContent = data.error || t('gate_setup_error');
        p.style.color = 'var(--red)';
        return;
      }
      $('passwordSetupGate').classList.add('hidden');
      $('gate').classList.remove('hidden');
      const ok = await enterWithKey(data.token);
      if (!ok) {
        p.textContent = t('gate_setup_error');
        p.style.color = 'var(--red)';
      }
    } catch {
      p.textContent = t('gate_network_error');
      p.style.color = 'var(--red)';
    }
  });
}

// Cédric, 2026-08-25 : "via un selecteur dans el header." Même
// posture que theme.js — persiste dans localStorage, mais recharge
// la page plutôt que de re-rendre en direct : contrairement au
// thème (une simple bascule d'attribut CSS), le texte lui-même doit
// être régénéré avec la nouvelle langue partout où il apparaît —
// bien plus sûr de repartir d'un chargement propre que de retrouver
// et re-render manuellement chaque section actuellement visible.
const localeSelect = $('localeSelect');
if (localeSelect) {
  localeSelect.value = getLocale();
  localeSelect.addEventListener('change', () => {
    setLocale(localeSelect.value);
    location.reload();
  });
}

(async function initSession() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (!stored) return;
  const ok = await enterWithKey(stored);
  if (!ok) localStorage.removeItem(STORAGE_KEY);
})();
`;
