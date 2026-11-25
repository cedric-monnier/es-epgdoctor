// Favoris du bandeau des chaînes (Cédric, 2026-10-20) : étoile à 5
// branches, jaune quand sélectionnée, la chaîne favorite est toujours
// listée en haut.
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STYLES } from '../src/frontend/styles.js';
// Globaux définis ailleurs dans l'app réelle (sources.js, onglet Monétisation) : stubs pour ces tests isolés.
const TEST_CHANNELS_PRE = 'function allDistributionPlatforms() { return []; }\nfunction refreshMonetizationTab() {}\nvar window = (typeof window !== \"undefined\") ? window : {};\n';


let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }

function build(store) {
  const els = {};
  function mk(id) {
    const el = { id, innerHTML: '', textContent: '', dataset: {}, _c: new Set(), _stars: [] };
    el.setAttribute = (n, v) => { el._attrs = el._attrs || {}; el._attrs[n] = v; };
    el.classList = { add: (c) => el._c.add(c), remove: (c) => el._c.delete(c), contains: (c) => el._c.has(c), toggle: () => {} };
    el.addEventListener = () => {};
    el.querySelectorAll = (sel) => {
      if (sel === '.channel-fav[data-fav-id]') {
        const ids = [...el.innerHTML.matchAll(/data-fav-id="([^"]+)"/g)].map((m) => m[1]);
        return ids.map((id) => { const s = { dataset: { favId: id }, handlers: {}, addEventListener: (e, f) => { s.handlers[e] = f; } }; el._stars.push(s); return s; });
      }
      return [];
    };
    return el;
  }
  const doc = { getElementById: (id) => (els[id] = els[id] || mk(id)), querySelectorAll: () => [] };
  const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } };
  const stub = 'function activateTab() {} function resetCheckForm() {} let IS_ADMIN = true; const CAN_ADD_CHANNELS = true; function authHeaders() { return {}; } function fetch() { return Promise.reject(new Error("no network")); }';
  const fn = new Function('module', 'document', 'localStorage', UTILS_JS + '\n' + I18N_JS + '\n' + stub + '\n' + (TEST_CHANNELS_PRE + CHANNELS_JS) + '\nmodule.exports = { renderChannelGrid, orderChannelsWithFavorites, loadFavoriteChannelIds };');
  const mod = { exports: {} };
  fn(mod, doc, ls);
  return { ...mod.exports, doc };
}

const SRC = ['a', 'b', 'c', 'd'].map((x, i) => ({ id: 's' + x, channelId: 'c' + x, name: 'Chaine ' + x.toUpperCase(), logoUrl: null, lastCheckedAt: new Date().toISOString(), hasErrors: false }));
const order = (html) => [...html.matchAll(/class="channel-row[^"]*" data-source-id="([^"]+)"/g)].map((m) => m[1]);

{
  const store = {};
  const { renderChannelGrid, doc } = build(store);
  renderChannelGrid(SRC);
  const list = doc.getElementById('channelSidebarList');
  check('without favorites the original order is kept', order(list.innerHTML).join() === 'sa,sb,sc,sd');
  check('each row has a 5-point star control (10 polygon points)', (list.innerHTML.match(/<polygon points="[^"]+"/g) || []).length === 4 && list.innerHTML.includes('12,2 15.09,8.26'));
  check('stars start unselected (aria-pressed=false, no .on)', !list.innerHTML.includes('channel-fav on') && list.innerHTML.includes('aria-pressed="false"'));
  const star = list._stars.find((s) => s.dataset.favId === 'sc');
  let prevented = 0, stopped = 0;
  star.handlers.click({ preventDefault() { prevented++; }, stopPropagation() { stopped++; } });
  check('click on a star does not bubble to the row (no channel load)', prevented === 1 && stopped === 1);
  check('favorite is persisted in localStorage', JSON.parse(store.es_epg_favorite_channels).join() === 'sc');
  check('the favorite channel is now listed first, others keep their order', order(list.innerHTML).join() === 'sc,sa,sb,sd');
  check('its star is rendered selected', /channel-fav on" role="button" tabindex="0" aria-pressed="true"[^>]*data-fav-id="sc"/.test(list.innerHTML));
  const star3 = list._stars.filter((s) => s.dataset.favId === 'sd').pop();
  star3.handlers.keydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  check('Enter on a star toggles it too; second favorite goes after the first', order(list.innerHTML).join() === 'sc,sd,sa,sb');
  const again = list._stars.filter((s) => s.dataset.favId === 'sc').pop();
  again.handlers.click({ preventDefault() {}, stopPropagation() {} });
  check('toggling again removes the favorite', order(list.innerHTML).join() === 'sd,sa,sb,sc');
}
{
  const { renderChannelGrid, doc } = build({ es_epg_favorite_channels: JSON.stringify(['sb']) });
  renderChannelGrid(SRC);
  check('favorites survive a reload (read back from localStorage)', order(doc.getElementById('channelSidebarList').innerHTML)[0] === 'sb');
}
{
  const { renderChannelGrid, doc } = build({ es_epg_favorite_channels: '{not json' });
  renderChannelGrid(SRC);
  check('corrupted storage is ignored, no crash', order(doc.getElementById('channelSidebarList').innerHTML).join() === 'sa,sb,sc,sd');
}
check('CSS: selected star is yellow and filled', /\.channel-fav\.on\s*\{[^}]*#f5c518/.test(STYLES) && /\.channel-fav\.on svg\s*\{[^}]*fill:#f5c518/.test(STYLES));
console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
