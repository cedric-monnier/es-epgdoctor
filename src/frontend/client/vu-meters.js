// vu-meters.js — composant autonome : vumètres verticaux par canal audio,
// affichés sous la barre d'icônes des onglets (#vuMeters, markup/shell.js),
// donc visibles quel que soit l'onglet. Cédric, 2026-10-20 : les barres
// "Canaux" de l'onglet Loudness en sont sorties.
//
// Seule interface : vuMetersUpdate(levels) avec levels = [{ name, db }]
// (db en dBFS, null si inconnu) et vuMetersClear(). Le composant ne sait
// rien du lecteur : stream-player.js lui pousse les niveaux, c'est tout.
// Masqué tant qu'il a moins de 2 canaux à montrer (un mono n'a rien à
// comparer).
export const VU_METERS_JS = `
const VU_FLOOR_DB = -60;
let vuMetersLast = null;
// Réservé aux administrateurs : désactivé tant que auth.js ne l'active pas.
let vuMetersEnabled = false;
function vuMetersSetEnabled(on) {
  vuMetersEnabled = Boolean(on);
  vuMetersLast = null;
  const root = document.getElementById('vuMeters');
  if (!vuMetersEnabled) { if (root) { root.innerHTML = ''; root.classList.add('hidden'); } return; }
  vuMetersUpdate([]);
}

function vuEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Pure : HTML des barres. Hauteur de remplissage en %, du plancher (-60)
// à 0 dBFS ; la couleur passe à l'orange puis au rouge près de 0 dBFS.
function vuMetersHtml(levels, floorDb) {
  const floor = floorDb == null ? VU_FLOOR_DB : floorDb;
  let html = '';
  for (const l of levels) {
    const has = l.db != null && isFinite(l.db);
    const pct = has ? Math.max(0, Math.min(100, ((l.db - floor) / (0 - floor)) * 100)) : 0;
    const zone = !has ? '' : (l.db > -3 ? ' vu-hot' : (l.db > -12 ? ' vu-warm' : ''));
    const label = has ? Math.round(l.db) + ' dB' : '\\u2014';
    html += '<div class="vu-ch" title="' + vuEsc(l.name + ' : ' + label) + '">' +
      '<span class="vu-db">' + vuEsc(has ? String(Math.round(l.db)) : '\\u2014') + '</span>' +
      '<span class="vu-track"><span class="vu-fill' + zone + '" style="height:' + pct.toFixed(1) + '%"></span></span>' +
      '<span class="vu-name">' + vuEsc(l.name) + '</span></div>';
  }
  return html;
}

// Affiché en permanence pour un admin : sans niveaux exploitables (pas de lecture, flux
// muet, mono) il montre deux canaux L / R à vide, valeur "\\u2014".
function vuMetersUpdate(levels) {
  const root = document.getElementById('vuMeters');
  if (!root || !vuMetersEnabled) return;
  // Uniquement L et R (les autres canaux ne sont pas affichés).
  const pick = (name) => {
    const c = (levels || []).find((x) => x && x.name === name);
    return { name: name, db: (c && c.db != null && c.db > -80) ? c.db : null };
  };
  const lv = [pick('L'), pick('R')];
  const title = typeof t === 'function' ? t('splayer_sl_channels') : 'Channels';
  const html = '<div class="vu-title">' + vuEsc(title) + '</div><div class="vu-bars">' + vuMetersHtml(lv) + '</div>';
  root.classList.remove('hidden');
  if (vuMetersLast === html) return;
  vuMetersLast = html;
  root.innerHTML = html;
}

function vuMetersClear() {
  vuMetersLast = null;
  vuMetersUpdate([]);
}

`;
