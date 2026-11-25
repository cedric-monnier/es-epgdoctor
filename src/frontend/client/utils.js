// utils.js — pure helpers with no shared state. Loaded first: every
// other client fragment assumes $/esc/debounce already exist.

export const UTILS_JS = `
// Cédric, 2026-08-25, après une vraie panne intermittente (503 sur
// /channel-dna-trend, résolue d'elle-même) : "peut etre avoir une
// meilleure gestion des erreurs pour un 503, 'server busy, try
// later' ?" Réassigne le \`fetch\` global (plus haut que tout le
// reste — chaque autre fragment client suppose déjà que ce wrapper
// est en place avant son premier appel réseau), plutôt que d'ajouter
// une gestion 503 à chacun des dizaines de sites d'appel fetch()
// déjà existants dans ce bundle.
//
// Certaines routes de CETTE app renvoient déjà volontairement un vrai
// 502 (échec de récupération d'un flux source distant,
// routes/{v1-api,doctor,programs}.js) ou 503 (MCP OAuth non
// configuré, index.js) — avec un vrai message JSON déjà utile, jamais
// à écraser. res.clone() permet de lire le corps pour vérifier s'il
// s'agit d'un vrai message applicatif (JSON avec un champ error) sans
// consommer le flux que l'appelant réel lira ensuite — si c'est le
// cas, la réponse est retournée telle quelle ; sinon (page HTML brute
// de Cloudflare, corps vide, JSON malformé — le Worker a vraiment
// planté/timeout/était indisponible), c'est une vraie panne de
// plateforme, jamais générée par l'app elle-même : un message clair
// est synthétisé à la place. Chaque appelant existant suit déjà le
// motif \`data.error || 'repli générique'\` — ce message le remplit
// automatiquement, sans toucher à un seul des sites d'appel existants.
const __nativeFetch = fetch;
// Journal de performance (Cédric, 2026-11-20 : « l'affichage de la partie d'analyse devient très long, plusieurs
// minutes ») : durée de chaque appel au serveur, jusqu'à la réception des en-têtes. Une ligne console au-delà de 3 s ;
// esPerf() dans la console affiche le tableau complet, trié du plus lent au plus rapide.
const ES_PERF = [];
function esPerfRecord(args, startedAt, status) {
  try {
    const ms = Math.round(performance.now() - startedAt);
    const input = args[0];
    const url = String(typeof input === 'string' ? input : (input && input.url) || '').replace(/^https?:\\/\\/[^/]+/, '');
    const method = (args[1] && args[1].method) || (input && input.method) || 'GET';
    ES_PERF.push({ ms, method, url: url.slice(0, 120), status });
    if (ES_PERF.length > 300) ES_PERF.shift();
    if (ms > 3000) console.warn('[es-perf] ' + (ms / 1000).toFixed(1) + ' s ' + method + ' ' + url + ' → ' + status);
  } catch (e) { /* mesure best effort */ }
}
function esPerf() {
  const rows = ES_PERF.slice().sort((a, b) => b.ms - a.ms);
  if (typeof console.table === 'function') console.table(rows.slice(0, 25));
  return rows;
}
// Lecture après écriture (1.10.45) : avec la réplication D1 en lecture, les lectures d'analyse peuvent être servies
// par un réplica en retard de quelques secondes. Dans la minute qui suit une action qui écrit (POST/PATCH/DELETE réussi),
// les lectures portent \`x-d1-fresh: 1\` et le serveur les envoie au primaire.
let ES_LAST_WRITE_AT = 0;
function esWithFreshness(args) {
  try {
    const init = args[1] || {};
    const input = args[0];
    const method = String(init.method || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' || !ES_LAST_WRITE_AT || Date.now() - ES_LAST_WRITE_AT > 60000) return args;
    const h = new Headers(init.headers || (input && input.headers) || {});
    h.set('x-d1-fresh', '1');
    return [input, Object.assign({}, init, { headers: h })];
  } catch (e) { return args; }
}
fetch = async function (...args) {
  const __t0 = performance.now();
  let res;
  try {
    args = esWithFreshness(args);
    res = await __nativeFetch(...args);
    esPerfRecord(args, __t0, res.status);
    try {
      const m = String((args[1] && args[1].method) || (args[0] && args[0].method) || 'GET').toUpperCase();
      if (m !== 'GET' && res.ok) ES_LAST_WRITE_AT = Date.now();
    } catch (e) { /* best effort */ }
  } catch {
    esPerfRecord(args, __t0, 'réseau');
    return new Response(JSON.stringify({ error: t('server_busy') }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    try {
      const data = await res.clone().json();
      if (data && typeof data.error === 'string') return res;
    } catch {
      // pas du JSON valide — vraie panne de plateforme, on synthétise ci-dessous
    }
    return new Response(JSON.stringify({ error: t('server_busy'), status: res.status }), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }
  return res;
};

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// Small (i) info icon + hover/focus tooltip, dropped as the last child
// of a flex header row (margin-left:auto pushes it to the far right —
// same technique as the platform header's session line) so every
// "widget" card can explain itself without a wall of permanent
// on-page text. Keep tip text to 1-2 short sentences — it's a
// definition, not documentation.
function infoIcon(text) {
  return '<span class="info-icon" tabindex="0">i<span class="info-icon-tip">' + esc(text) + '</span></span>';
}

// Cédric, 2026-11-10 : "dans tous nos ecrans, les heures sont affichées
// en UTC, je voudrais une option globale (UTC ou heure locale), un
// simple switch à côté du sélecteur de langue." Préférence unique,
// persistée (localStorage 'es_tz') et lue UNE fois au chargement, comme
// la langue : changer de mode recharge la page. Toutes les données
// restent en UTC côté serveur et dans le state client ; seule
// l'AFFICHAGE d'un instant (heure, horodatage) ou d'un axe "heure de la
// journée" passe par les aides ci-dessous. Les jours calendaires purs
// (une date sans heure, ex. un lundi de semaine) restent des jours UTC.
// Fuseau affiché : 'utc' (défaut), 'local' (navigateur) ou un nom IANA (ex. 'Asia/Tokyo').
// Choisi depuis le cadran de la barre des chaînes (2026-11-12, remplace le sélecteur d'en-tête).
function tzValidZone(z) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return true; } catch (e) { return false; }
}
let CURRENT_TZ = 'utc';
try {
  const stored = localStorage.getItem('es_tz');
  CURRENT_TZ = (stored === 'local' || (stored && stored !== 'utc' && tzValidZone(stored))) ? stored : 'utc';
} catch (e) { CURRENT_TZ = 'utc'; }

// Vrai dès qu'un décalage est appliqué (tout sauf UTC) : nom conservé pour les appelants existants.
function tzIsLocal() { return CURRENT_TZ !== 'utc'; }

function setTzMode(mode) {
  CURRENT_TZ = (mode === 'local' || (mode && mode !== 'utc' && tzValidZone(mode))) ? mode : 'utc';
  try { localStorage.setItem('es_tz', CURRENT_TZ); } catch (e) { /* best effort */ }
}

const TZ_FMT_CACHE = {};
function tzZoneFormatter(zone) {
  if (!TZ_FMT_CACHE[zone]) {
    TZ_FMT_CACHE[zone] = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  }
  return TZ_FMT_CACHE[zone];
}

// Décalage (ms) à ajouter à un instant UTC pour obtenir l'heure murale
// affichée. 0 en mode UTC ; sinon celui du fuseau choisi A CET INSTANT
// (gère l'heure d'été).
function tzOffsetMs(ms) {
  if (CURRENT_TZ === 'utc') return 0;
  if (CURRENT_TZ === 'local') return -new Date(ms).getTimezoneOffset() * 60000;
  try {
    const parts = {};
    for (const p of tzZoneFormatter(CURRENT_TZ).formatToParts(new Date(ms))) parts[p.type] = Number(p.value);
    const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return wall - Math.floor(ms / 1000) * 1000;
  } catch (e) { return 0; }
}

// Heure murale (dans le fuseau affiché) -> instant UTC en ms.
function tzWallToMs(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h || 0, mi || 0);
  if (CURRENT_TZ === 'utc') return guess;
  let inst = guess - tzOffsetMs(guess);
  inst = guess - tzOffsetMs(inst);
  return inst;
}

// Date "décalée" : lire ses champs avec getUTC*() donne l'heure
// affichée (UTC ou fuseau choisi selon le mode).
function tzShift(ms) {
  const n = typeof ms === 'number' ? ms : Date.parse(ms);
  return new Date(n + tzOffsetMs(n));
}

// Nom du fuseau choisi, pour les listes et le cadran.
function tzZoneName() {
  if (CURRENT_TZ === 'utc') return 'UTC';
  if (CURRENT_TZ === 'local') {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch (e) { return 'local'; }
  }
  return CURRENT_TZ;
}

// Libellé court du fuseau affiché : 'UTC', ou l'abréviation (CET, GMT+1...) à l'instant donné.
function tzLabel(ms) {
  if (CURRENT_TZ === 'utc') return 'UTC';
  try {
    const opts = CURRENT_TZ === 'local' ? { timeZoneName: 'short' } : { timeZone: CURRENT_TZ, timeZoneName: 'short' };
    const part = new Intl.DateTimeFormat('en-GB', opts).formatToParts(new Date(ms == null ? Date.now() : ms)).find((x) => x.type === 'timeZoneName');
    return part ? part.value : 'local';
  } catch (e) { return 'local'; }
}

function tzPad2(n) { return String(n).padStart(2, '0'); }
function tzHM(ms) { const d = tzShift(ms); return tzPad2(d.getUTCHours()) + ':' + tzPad2(d.getUTCMinutes()); }
function tzHMS(ms) { const d = tzShift(ms); return tzHM(ms) + ':' + tzPad2(d.getUTCSeconds()); }
// Langue française (défaut) ou anglaise : décide de l'ordre jour/mois des dates affichées.
function tzIsFr() {
  try { return typeof getLocale !== 'function' || getLocale() !== 'en'; } catch (e) { return true; }
}
// 'JJ/MM HH:MM:SS' (français) ou 'MM/DD HH:MM:SS' (anglais) + libellé du fuseau, depuis un instant (ms ou ISO).
// Toujours 6 caractères de date + espace : adload-view s'en sert pour couper la 2e date d'une paire.
function tzMdHmsLabel(ms) {
  const n = typeof ms === 'number' ? ms : Date.parse(ms);
  const d = tzShift(n);
  const dd = tzPad2(d.getUTCDate());
  const mm = tzPad2(d.getUTCMonth() + 1);
  return (tzIsFr() ? dd + '/' + mm : mm + '/' + dd) + ' ' + tzHMS(n) + ' ' + tzLabel(n);
}
// 'JJ/MM/AAAA HH:MM TZ' (français) ou 'AAAA-MM-JJ HH:MM TZ' (anglais, ISO) depuis un instant ISO/ms (sans secondes).
function tzDateTimeLabel(ms) {
  const n = typeof ms === 'number' ? ms : Date.parse(ms);
  if (Number.isNaN(n)) return String(ms);
  const d = tzShift(n);
  const day = tzIsFr()
    ? tzPad2(d.getUTCDate()) + '/' + tzPad2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear()
    : d.getUTCFullYear() + '-' + tzPad2(d.getUTCMonth() + 1) + '-' + tzPad2(d.getUTCDate());
  return day + ' ' + tzHM(n) + ' ' + tzLabel(n);
}
// Point horaire serveur (date UTC 'YYYY-MM-DD' + heure UTC 0-23) -> la
// date et l'heure correspondantes dans le fuseau affiché.
function tzHourPoint(date, hour) {
  const inst = Date.parse(String(date).slice(0, 10) + 'T00:00:00.000Z') + Number(hour) * 3600000;
  if (Number.isNaN(inst)) return { date: String(date), hour: Number(hour) };
  const d = tzShift(inst);
  return { date: d.getUTCFullYear() + '-' + tzPad2(d.getUTCMonth() + 1) + '-' + tzPad2(d.getUTCDate()), hour: d.getUTCHours() };
}
// 'JJ/MM' depuis un instant, dans le fuseau affiché.
function tzDayMonth(ms) { const d = tzShift(ms); return tzPad2(d.getUTCDate()) + '/' + tzPad2(d.getUTCMonth() + 1); }

// Décalage entier d'heures (UTC -> affichage) pour les axes
// "heure de la journée" agrégés par le serveur en UTC (barres par heure,
// 24 colonnes). Référence = maintenant ; un changement d'heure dans la
// période affichée ne peut pas être rendu exactement sur ces agrégats.
function tzHourShift(refMs) {
  return Math.round(tzOffsetMs(refMs == null ? Date.now() : refMs) / 3600000);
}

// Réindexe un tableau de 24 valeurs (index = heure UTC) vers l'heure affichée.
function tzRotate24(arr, refMs) {
  if (!arr || !arr.length) return arr;
  const s = tzHourShift(refMs);
  if (!s) return arr;
  const out = new Array(24);
  for (let h = 0; h < 24; h++) out[(((h + s) % 24) + 24) % 24] = arr[h];
  return out;
}

// Réindexe une grille 7 (jours, du lundi UTC weekStartIso) x 24 (heures
// UTC) vers le fuseau affiché. Les cases qui sortent de la semaine
// affichée sont perdues, celles qui n'ont pas de source valent nullVal.
function tzRemapWeekGrid(grid, weekStartIso, nullVal) {
  if (!tzIsLocal() || !grid) return grid;
  const t0 = Date.parse(weekStartIso + 'T00:00:00.000Z');
  if (Number.isNaN(t0)) return grid;
  const out = [];
  for (let d = 0; d < 7; d++) out.push(new Array(24).fill(nullVal));
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const inst = t0 + (d * 24 + h) * 3600000;
      const w = new Date(inst + tzOffsetMs(inst));
      const dd = Math.floor((w.getTime() - t0) / 86400000);
      if (dd >= 0 && dd < 7) out[dd][w.getUTCHours()] = grid[d][h];
    }
  }
  return out;
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// A "weekly view" means an actual calendar week (Monday through
// Sunday), never "whatever 7 days start on the picked date". Snaps a
// Date to 00:00 UTC on the Monday of its own week (Sunday is a special
// case: it must go BACK to ITS OWN week's Monday, not forward to next
// week's). Shared by the DNA and heatmap week-selectors — both the
// default-date computation and re-snapping a manually picked date to
// keep the input's displayed value honest about what the server will
// actually return (which snaps independently on its own side too —
// see routes/programs.js's snapToMondayMs — this client-side mirror
// is purely so the date picker never shows a value that disagrees
// with the grid it produces).
function snapToMondayIso(date) {
  const day = date.getUTCDay(); // 0=Sun ... 6=Sat
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}

// Cédric, 2026-09-25: "quand tu affiches des dates elle doivent suivre
// le format selon la langue, exemple je suis en francais, date en
// anglais dans ce selecteur. verifie PARTOUT dans l'application" —
// found via a real screenshot of the Ad Load hourly trend's window
// label showing "10/03 00h" (month/day, US-style) while the app itself
// was in French. Several places across this bundle built a short date
// by hand (padded day/month numbers glued together with '/'), always
// in the SAME fixed order regardless of the language actually selected
// (client/i18n.js's getLocale(), the FR/EN selector in the header) —
// correct for French some of the time, silently wrong the moment
// either the order was backwards to begin with or the person switches
// language. This is the one shared formatter for every such spot from
// here on: it defers the actual day/month/year ORDER to the browser's
// own Intl.DateTimeFormat for the real current locale, so it can never
// drift out of sync with whatever getLocale() returns — 'fr-FR' gives
// jj/mm/aaaa, 'en-US' gives mm/dd/yyyy, and neither order is ever
// hand-rolled here again. timeZone:'UTC' matches how every date in
// this app is actually stored/computed (UTC calendar days, see
// snapToMondayIso above) — using the browser's local zone instead
// could silently shift a UTC midnight date to the previous/next day
// for a person outside the UTC offset.
function formatLocalizedDate(dateInput, opts) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const localeTag = (typeof getLocale === 'function' && getLocale() === 'en') ? 'en-US' : 'fr-FR';
  try {
    return new Intl.DateTimeFormat(localeTag, Object.assign({ timeZone: 'UTC' }, opts)).format(d);
  } catch {
    // Should never happen (Intl with a plain locale tag is universally
    // supported), but a date must never crash a render — fall back to
    // the one format that's at least unambiguous everywhere.
    return d.toISOString().slice(0, 10);
  }
}

// The common case across the app: a short numeric day+month (no year
// unless asked for — several call sites have no room for one).
function formatLocalizedShortDate(dateInput, withYear) {
  return formatLocalizedDate(dateInput, withYear
    ? { day: '2-digit', month: '2-digit', year: 'numeric' }
    : { day: '2-digit', month: '2-digit' });
}

// Cédric, 2026-09-25 ("ajoute au passge le jour (lundi, mardi...) devant
// la date"): same numeric day/month(/year) as formatLocalizedShortDate
// above, plus the full weekday name in front — for the spots showing one
// specific calendar date (a trend-chart hover, a calendar-cell click)
// where knowing "which day of the week was that" matters and isn't
// otherwise shown. Intl's own weekday:'long' handles the locale-correct
// wording AND punctuation with no manual string work: fr-FR naturally
// gives lowercase, no comma ("jeudi 20/08/2026"), en-US naturally gives
// capitalized, with a comma ("Thursday, 08/20/2026") — verified directly,
// never hand-formatted here.
function formatLocalizedDateWithWeekday(dateInput, withYear) {
  return formatLocalizedDate(dateInput, {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: withYear ? 'numeric' : undefined,
  });
}

// Generic confirmation modal — replaces the browser's native confirm()
// for destructive actions where a plain OS dialog reads as too easy to
// click through without really registering what it says (Cédric's
// explicit request, first for the Ad Load delete button but written
// generically here so any future destructive action can reuse it
// rather than each one building its own). Resolves true/false, so
// call sites read as a straight \`if (!(await showConfirmModal(...))) return;\`
// — the same shape confirm() already had, just async.
//
// Escape and a click on the dimmed backdrop both cancel (resolve
// false) — never confirm on either, so an accidental key press or
// stray click can never trigger the destructive action itself, only
// ever back out of it.
function showConfirmModal(title, message, confirmLabel) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box" role="alertdialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(title) + '</h3>' +
        '<p class="modal-message">' + esc(message) + '</p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="modalCancelBtn">' + esc(t('cancel')) + '</button>' +
          '<button type="button" class="btn btn-danger" id="modalConfirmBtn">' + esc(confirmLabel || t('confirm')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    function cleanup(result) {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      resolve(result);
    }
    function onKeydown(e) {
      if (e.key === 'Escape') cleanup(false);
    }
    document.addEventListener('keydown', onKeydown);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(false); });
    overlay.querySelector('#modalCancelBtn').addEventListener('click', () => cleanup(false));
    overlay.querySelector('#modalConfirmBtn').addEventListener('click', () => cleanup(true));
    // Confirm is the default-focused control — this is a genuine
    // confirmation step the person already chose to take (clicked
    // "Supprimer" once already), not a first ask; requiring an extra
    // tab press to reach the button they're here for would add
    // friction without adding safety, since Escape/backdrop-click
    // already cover "changed my mind".
    overlay.querySelector('#modalConfirmBtn').focus();
  });
}

// Builds a stable, unique DOM id for a given scope's checkbox inside
// showEditScopesModal below — exported as a plain function (not just
// inlined) so both the modal builder and its own save handler derive
// the exact same id from the exact same scope string, rather than two
// separate string-munging call sites drifting apart later.
function editScopeCheckboxId(scope) {
  return 'editScopeCb_' + scope.replace(/[^a-zA-Z0-9]/g, '_');
}

// Lets an EXISTING key gain (or lose) a scope without regenerating its
// token — the client-side half of PATCH /admin/api-keys/:id/scopes
// (routes/api-keys.js). Added 2026-09-28: until now the only way to
// grant a key a scope it was missing was delete-and-recreate, which
// rotates the token and breaks anything already configured with it —
// exactly what happened when the "EPG_doc" MCP connector's key turned
// out to be missing monetization:read, with no way to add it without
// also going and updating the token stored in that connector's own
// config. Resolves the new scopes array on save, or null on cancel —
// same resolve-shape convention as showConfirmModal above.
function showEditScopesModal(label, currentScopes, knownScopes) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    const checkboxesHtml = knownScopes.map((scope) => {
      const checkedAttr = currentScopes.includes(scope) ? ' checked' : '';
      return '<label><input type="checkbox" id="' + editScopeCheckboxId(scope) + '"' + checkedAttr + '> ' + esc(scope) + '</label>';
    }).join('');
    overlay.innerHTML =
      '<div class="modal-box" role="dialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(t('apimcp_edit_scopes_title_prefix')) + esc(label) + esc(t('apimcp_edit_scopes_title_suffix')) + '</h3>' +
        '<p class="modal-message">' + esc(t('apimcp_edit_scopes_message')) + '</p>' +
        '<div class="api-key-scopes-row">' + checkboxesHtml + '</div>' +
        '<p class="status-line err" id="editScopesError"></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="editScopesCancelBtn">' + esc(t('cancel')) + '</button>' +
          '<button type="button" class="btn btn-gold" id="editScopesSaveBtn">' + esc(t('apimcp_save_scopes_btn')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    function cleanup(result) {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      resolve(result);
    }
    function onKeydown(e) {
      if (e.key === 'Escape') cleanup(null);
    }
    document.addEventListener('keydown', onKeydown);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(null); });
    overlay.querySelector('#editScopesCancelBtn').addEventListener('click', () => cleanup(null));
    overlay.querySelector('#editScopesSaveBtn').addEventListener('click', () => {
      const selected = knownScopes.filter((scope) => {
        const cb = overlay.querySelector('#' + editScopeCheckboxId(scope));
        return cb && cb.checked;
      });
      if (!selected.length) {
        const err = overlay.querySelector('#editScopesError');
        if (err) err.textContent = t('apimcp_select_scope');
        return;
      }
      cleanup(selected);
    });
  });
}

// One-time key display — same "shown once, at creation, never again"
// convention every real API key system (Stripe, GitHub, es-adserving
// itself) uses server-side (models/api-keys.js only ever returns the
// raw token from createApiKey, never again after). This modal is the
// client-side half of that guarantee: closing it is the only way
// forward, there's no "show it again" affordance anywhere, because
// there's genuinely nothing left server-side to show — only the hash
// remains. navigator.clipboard.writeText requires a secure context
// (https, which this app always runs under) — falls back to a
// manual-select hint if it's ever unavailable rather than silently
// failing the copy with no explanation.
function showApiKeyModal(token) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal-box" role="alertdialog" aria-modal="true">' +
        '<h3 class="modal-title">' + esc(t('apikey_modal_title')) + '</h3>' +
        '<p class="modal-message">' + esc(t('apikey_modal_message')) + '</p>' +
        '<code class="api-key-display" id="apiKeyDisplayValue">' + esc(token) + '</code>' +
        '<p class="hint" id="apiKeyCopyHint" style="margin-top:8px;"></p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-ghost" id="apiKeyCopyBtn">' + esc(t('copy')) + '</button>' +
          '<button type="button" class="btn btn-gold" id="apiKeyModalCloseBtn">' + esc(t('apikey_modal_close_btn')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);

    function cleanup() {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      resolve();
    }
    function onKeydown(e) {
      if (e.key === 'Escape') cleanup();
    }
    document.addEventListener('keydown', onKeydown);
    // No backdrop-click-to-dismiss here, unlike showConfirmModal above —
    // this isn't a yes/no decision to back out of, it's a one-time
    // secret the person needs to have actually copied; an accidental
    // stray click shouldn't be able to lose it before they meant to close.
    overlay.querySelector('#apiKeyModalCloseBtn').addEventListener('click', cleanup);
    overlay.querySelector('#apiKeyCopyBtn').addEventListener('click', async () => {
      const hint = document.getElementById('apiKeyCopyHint');
      try {
        await navigator.clipboard.writeText(token);
        if (hint) hint.textContent = t('apikey_copied_to_clipboard');
      } catch {
        if (hint) hint.textContent = t('apikey_copy_unavailable');
      }
    });
  });
}
`;
