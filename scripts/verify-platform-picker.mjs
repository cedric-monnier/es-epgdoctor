import assert from 'node:assert/strict';
import vm from 'node:vm';
import { SOURCES_JS } from '../src/frontend/client/sources.js';
const els = {};
const mk = (id) => (els[id] ||= { id, value: '', innerHTML: '', classList: { toggle() {}, add() {}, remove() {} }, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, dataset: {} });
const sandbox = { $: mk, esc: (x) => String(x), sourcesAll: [], IS_ADMIN: true, console };
vm.createContext(sandbox);
// n'exécute que les fonctions du sélecteur (extraites du module généré)
const start = SOURCES_JS.indexOf('function allDistributionPlatforms');
const code = SOURCES_JS.slice(start, SOURCES_JS.indexOf('function updateSourceFieldsVisibility'));
['sourcePlatformPicker', 'sourcePlatforms', 'sourcePlatformNew', 'addPlatformBtn'].forEach(mk);
vm.runInContext('var sourcesAll = [{distributionPlatforms:["Locales Plus"]},{distributionPlatforms:["Europa Specials"]}];' + code + ';this.api={renderPlatformPicker,addPlatformsFromInput,get sel(){return platformSel;},set sel(v){platformSel=v;}};', sandbox);
const api = sandbox.api;
api.sel = ['Locales Plus']; api.renderPlatformPicker();
assert.match(els.sourcePlatformPicker.innerHTML, /data-platform="Europa Specials"/);
assert.match(els.sourcePlatformPicker.innerHTML, /data-platform="Locales Plus" checked/);
// cocher une 2e plateforme ne retire pas la 1re
els.sourcePlatformPicker.handlers.change({ target: { dataset: { platform: 'Europa Specials' }, checked: true } });
assert.deepEqual([...api.sel].sort(), ['Europa Specials', 'Locales Plus']);
assert.equal(els.sourcePlatforms.value, 'Locales Plus, Europa Specials');
// décocher
els.sourcePlatformPicker.handlers.change({ target: { dataset: { platform: 'Locales Plus' }, checked: false } });
assert.deepEqual(api.sel, ['Europa Specials']);
// ajout de plusieurs nouvelles (casse ignorée pour les doublons)
els.sourcePlatformNew.value = 'Pluto TV, europa specials , Samsung TV Plus';
api.addPlatformsFromInput();
assert.deepEqual(api.sel, ['Europa Specials', 'Pluto TV', 'Samsung TV Plus']);
assert.equal(els.sourcePlatformNew.value, '');
assert.match(els.sourcePlatformPicker.innerHTML, /data-platform="Pluto TV" checked/);
console.log('OK verify-platform-picker');
