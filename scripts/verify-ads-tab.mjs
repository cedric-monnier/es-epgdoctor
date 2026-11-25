import { TABS_JS } from '../src/frontend/client/tabs.js';
import { ADLOAD_VIEW_JS } from '../src/frontend/client/adload-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const elements = {};
function rawMakeEl(id) {
  return { id, innerHTML: '', textContent: '', value: '', files: null, listeners: {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = {
    add: (c) => el._classes.add(c),
    remove: (c) => el._classes.delete(c),
    contains: (c) => el._classes.has(c),
    toggle: (c, force) => { const on = force !== undefined ? force : !el._classes.has(c); if (on) el._classes.add(c); else el._classes.delete(c); },
  };
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
// TABS_JS's activateTab uses document.querySelector('.tab[data-tab="..."]')
// and iterates document.querySelectorAll('.tab' / '.tab-panel') — a
// minimal but real-enough stub so activateTab's own hidden-tab guard
// (btn.classList.contains('hidden') -> refuses to activate) is
// genuinely exercised, not just assumed.
const tabButtons = { analyse: getEl('tabBtn-analyse'), ads: getEl('adsTabBtn') };
const tabPanels = { analyse: getEl('tab-analyse'), ads: getEl('tab-ads') };
const fakeDocument = {
  addEventListener() {},
  getElementById: (id) => getEl(id),
  querySelector: (sel) => {
    const m = sel.match(/data-tab="([^"]*)"/);
    return m ? tabButtons[m[1]] || null : null;
  },
  querySelectorAll: (sel) => (sel === '.tab' ? Object.values(tabButtons) : sel === '.tab-panel' ? Object.values(tabPanels) : []),
};

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
function infoIcon() { return ''; }
function kpiCard() { return ''; }
function authHeaders() { return {}; }
const IS_ADMIN = true; // this file's own assertions don't concern the master-only delete button's conditional visibility
function snapToMondayIso(date) {
  const day = date.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  const monday = new Date(date.getTime());
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - daysSinceMonday);
  return monday.toISOString().slice(0, 10);
}
const HM_RAMPS = { density: ['#000'], fillrate: ['#A32D2D','#E24B4A','#F09595','#FFD966','#97C459','#639922','#27500A'] };
`;
const combined = stubs + '\n' + I18N_JS + '\n' + TABS_JS + '\n' + ADLOAD_VIEW_JS +
  '\nmodule.exports = { refreshAdsTab, activateTab };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, fakeDocument, { getItem: () => null, setItem() {} });
const { refreshAdsTab, activateTab } = mod.exports;

// --- Non-OKAST channel: tab stays hidden, content stays empty ---
{
  refreshAdsTab('chan1', 'World of Freesports', 'xmltv_generic');
  check('non-OKAST channel: Ads tab button stays hidden', getEl('adsTabBtn').classList.contains('hidden'));
  check('non-OKAST channel: #adsResults stays empty (no Ad Load Profile card rendered for nothing)', getEl('adsResults').innerHTML === '');
}

// --- No channelId at all (e.g. nothing loaded yet): same as ineligible ---
{
  refreshAdsTab(null, 'OKAST', 'xmltv_generic');
  check('no channelId: Ads tab stays hidden even with an OKAST-looking provider', getEl('adsTabBtn').classList.contains('hidden'));
}

// --- OKAST channel: tab becomes visible, content populated, initAdLoad actually wired ---
{
  refreshAdsTab('chan1', 'OKAST Channels', 'xmltv_generic');
  check('OKAST channel: Ads tab button becomes visible', !getEl('adsTabBtn').classList.contains('hidden'));
  check('OKAST channel: #adsResults is populated with the Ad Load Profile card', getEl('adsResults').innerHTML.includes('Ad Load Profile'));
  check('OKAST channel: the import button inside it is wired (a click handler exists)', typeof getEl('adLoadImportBtn').listeners.click === 'function');
}

// --- OKAST via format alone (no provider) also works — same OR gate as isOkastChannel everywhere else ---
{
  for (const id of ['adsTabBtn', 'adsResults', 'adLoadImportBtn']) delete elements[id];
  refreshAdsTab('chan2', null, 'okast_json');
  check('OKAST via format alone: tab becomes visible too', !getEl('adsTabBtn').classList.contains('hidden'));
}

// --- Switching FROM an OKAST channel TO a non-OKAST one while the Ads
// tab is the active one: must redirect to Analyse rather than leave
// stale content behind a now-hidden, unclickable tab button. ---
{
  for (const id of ['adsTabBtn', 'adsResults', 'tabBtn-analyse', 'tab-analyse', 'tab-ads']) delete elements[id];
  tabButtons.ads = getEl('adsTabBtn');
  tabButtons.analyse = getEl('tabBtn-analyse');
  tabPanels.analyse = getEl('tab-analyse');
  tabPanels.ads = getEl('tab-ads');

  // Make the Ads tab OKAST-eligible and active, exactly like a person would reach by clicking it.
  refreshAdsTab('chan1', 'OKAST Channels', 'xmltv_generic');
  activateTab('ads');
  check('setup: Ads tab is genuinely the active one before the switch', getEl('adsTabBtn').classList.contains('active') && getEl('tab-ads').classList.contains('active'));

  // Now switch to a channel with no ad data at all.
  refreshAdsTab('chan-other', 'World of Freesports', 'xmltv_generic');
  check('switching to a non-OKAST channel: Ads tab hides again', getEl('adsTabBtn').classList.contains('hidden'));
  check('switching to a non-OKAST channel while Ads was active: redirected to Analyse (Analyse tab now active)', getEl('tabBtn-analyse').classList.contains('active') && getEl('tab-analyse').classList.contains('active'));
  check('the Ads tab itself is no longer marked active after the redirect', !getEl('adsTabBtn').classList.contains('active'));
}

// --- If the Ads tab was NOT the active one when it becomes ineligible, no redirect is needed (Analyse, say, was already showing) ---
{
  for (const id of ['adsTabBtn', 'adsResults', 'tabBtn-analyse', 'tab-analyse', 'tab-ads']) delete elements[id];
  tabButtons.ads = getEl('adsTabBtn');
  tabButtons.analyse = getEl('tabBtn-analyse');
  tabPanels.analyse = getEl('tab-analyse');
  tabPanels.ads = getEl('tab-ads');

  refreshAdsTab('chan1', 'OKAST Channels', 'xmltv_generic');
  activateTab('analyse'); // Analyse is active, NOT Ads
  refreshAdsTab('chan-other', 'World of Freesports', 'xmltv_generic'); // Ads becomes ineligible while inactive
  check('Ads tab becoming ineligible while already inactive: no redirect needed, Analyse stays active throughout', getEl('tabBtn-analyse').classList.contains('active'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
