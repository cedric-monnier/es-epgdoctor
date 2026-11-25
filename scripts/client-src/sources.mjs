// Source du module client sources.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// sources.js (client) — saved EPG source select + delete.
// ---------------------------------------------------------------------
export const file = "sources.js";
export const exportName = "SOURCES_JS";
export const header =
  '// sources.js (client) — saved EPG source picker: populate, autofill\n' +
  '// on selection, delete (master only). See src/routes/sources.js and\n' +
  '// src/models/sources.js for the server side.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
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
