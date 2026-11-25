import { upsertSource, updateSourcePlayerUrl, updateSourceLogo } from '../src/models/sources.js';
import { handleUpdateSource } from '../src/routes/sources.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeFakeKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}

// =======================================================================
// Server: models/sources.js
// =======================================================================

// --- updateSourcePlayerUrl: basic set, clear, nonexistent id ---
{
  const kv = makeFakeKv();
  const created = await upsertSource(kv, { url: 'https://x/a.xml', name: 'Chan A', provider: 'P' });
  check('new source has playerUrl: null by default', created.playerUrl === null);

  const updated = await updateSourcePlayerUrl(kv, created.id, 'https://stream.example/a.m3u8');
  check('updateSourcePlayerUrl: sets the trimmed URL', updated.playerUrl === 'https://stream.example/a.m3u8');

  const trimmed = await updateSourcePlayerUrl(kv, created.id, '  https://stream.example/b.m3u8  ');
  check('updateSourcePlayerUrl: trims whitespace', trimmed.playerUrl === 'https://stream.example/b.m3u8');

  const cleared = await updateSourcePlayerUrl(kv, created.id, null);
  check('updateSourcePlayerUrl: null clears it back to null', cleared.playerUrl === null);

  const missing = await updateSourcePlayerUrl(kv, 'nonexistent-id', 'https://x');
  check('updateSourcePlayerUrl: nonexistent id -> null, no throw', missing === null);
}

// --- upsertSource preserves playerUrl across a routine re-check, same
// as it already does for logoUrl — a re-check must never silently
// wipe a manually-set player link. ---
{
  const kv = makeFakeKv();
  const created = await upsertSource(kv, { url: 'https://x/b.xml', name: 'Chan B', provider: 'P' });
  await updateSourcePlayerUrl(kv, created.id, 'https://stream.example/b.m3u8');

  // Re-check the SAME url — mirrors what routes/doctor.js actually
  // does on every successful check (upsertSource called again,
  // without any playerUrl field at all in the call).
  const rechecked = await upsertSource(kv, { url: 'https://x/b.xml', name: 'Chan B', provider: 'P' });
  check('re-check (no playerUrl passed): playerUrl survives untouched', rechecked.playerUrl === 'https://stream.example/b.m3u8');
}

// --- playerUrl and logoUrl are independent — updating one never
// clobbers the other. ---
{
  const kv = makeFakeKv();
  const created = await upsertSource(kv, { url: 'https://x/c.xml', name: 'Chan C', provider: 'P' });
  await updateSourceLogo(kv, created.id, 'https://img.example/logo.png');
  const withPlayer = await updateSourcePlayerUrl(kv, created.id, 'https://stream.example/c.m3u8');
  check('setting playerUrl does not clobber a previously-set logoUrl', withPlayer.logoUrl === 'https://img.example/logo.png' && withPlayer.playerUrl === 'https://stream.example/c.m3u8');
}

// =======================================================================
// Server: routes/sources.js — handleUpdateSource
// =======================================================================

function fakeReq(body) {
  return { json: async () => body };
}

{
  const kv = makeFakeKv();
  const created = await upsertSource(kv, { url: 'https://x/d.xml', name: 'Chan D', provider: 'P' });
  const env = { EPGDOCTOR_USERS: kv };

  const neither = await handleUpdateSource(fakeReq({}), env, '/sources/' + created.id);
  check('PATCH with neither logo_url nor player_url -> 400', neither.status === 400);

  const playerOnly = await handleUpdateSource(fakeReq({ player_url: 'https://stream.example/d.m3u8' }), env, '/sources/' + created.id);
  check('PATCH with player_url only -> 200', playerOnly.status === 200);
  const playerOnlyBody = await playerOnly.json();
  check('PATCH with player_url only -> playerUrl set, logoUrl untouched (still null)', playerOnlyBody.playerUrl === 'https://stream.example/d.m3u8' && playerOnlyBody.logoUrl === null);

  const both = await handleUpdateSource(fakeReq({ logo_url: 'https://img.example/d.png', player_url: 'https://stream.example/d2.m3u8' }), env, '/sources/' + created.id);
  check('PATCH with both fields at once -> 200', both.status === 200);
  const bothBody = await both.json();
  check('PATCH with both fields at once -> both applied in the same call', bothBody.logoUrl === 'https://img.example/d.png' && bothBody.playerUrl === 'https://stream.example/d2.m3u8');

  const notFound = await handleUpdateSource(fakeReq({ player_url: 'https://x' }), env, '/sources/does-not-exist');
  check('PATCH nonexistent source id -> 404', notFound.status === 404);

  const badJson = await handleUpdateSource({ json: async () => { throw new Error('bad'); } }, env, '/sources/' + created.id);
  check('PATCH invalid JSON body -> 400', badJson.status === 400);
}

// =======================================================================
// Client: renderAnalyseChannelHeader gating + guessVideoMimeType +
// initAnalyseVideoPlayer (dispose-before-recreate, missing-videojs fallback)
// =======================================================================

const elements = {};
function rawMakeEl(id) {
  return { id, outerHTML: '', innerHTML: '', style: {}, dataset: {}, setAttribute() {}, _classes: new Set() };
}
function finalizeEl(el) {
  el.classList = { add: (c) => el._classes.add(c), remove: (c) => el._classes.delete(c), contains: (c) => el._classes.has(c) };
  el.listeners = {};
  el.addEventListener = (evt, fn) => { el.listeners[evt] = fn; };
  return el;
}
function getEl(id) {
  if (!elements[id]) elements[id] = finalizeEl(rawMakeEl(id));
  return elements[id];
}
// Depuis 1.10.2, initAnalyseVideoPlayer construit le lecteur dans
// #simplePlayerSlot (bandeau des chaînes) et mesure la LARGEUR réelle de
// l'enveloppe #channelPlayerWrap (getBoundingClientRect), puis en déduit
// la hauteur en 16:9 : video.js reçoit des pixels explicites, sinon il
// se redimensionne seul à la résolution native du flux. Ce faux DOM ne
// calcule aucune mise en page : chaque test pose lui-même la largeur
// voulue sur l'enveloppe, ou n'en pose aucune (repli).
const fakeDocument = {
  getElementById: (id) => getEl(id),
  querySelectorAll: () => [],
};

const stubs = `
function esc(s) { return String(s ?? ''); }
`;

let videojsCalls = [];
let disposeCalls = 0;
// Returns a fake player with just enough real behavior (internal
// paused/muted state, event listener registration actually firing on
// play/pause/volumechange) to test each button's icon-sync logic
// end-to-end, not just that videojs() was called with certain options.
function makeFakeVideojs() {
  videojsCalls = [];
  disposeCalls = 0;
  return function fakeVideojs(el, opts) {
    const listeners = {};
    let pausedState = true; // starts paused — matches autoplay:false
    let mutedState = opts.muted === true; // reflects whatever muted option this call was actually given
    let inPip = false;
    const player = {
      dispose: () => { disposeCalls++; },
      paused: () => pausedState,
      play: () => { pausedState = false; (listeners.play || []).forEach((fn) => fn()); return Promise.resolve(); },
      pause: () => { pausedState = true; (listeners.pause || []).forEach((fn) => fn()); },
      muted: (v) => {
        if (v === undefined) return mutedState;
        mutedState = v;
        (listeners.volumechange || []).forEach((fn) => fn());
      },
      on: (evt, fn) => { (listeners[evt] = listeners[evt] || []).push(fn); },
      isInPictureInPicture: () => inPip,
      requestPictureInPicture: () => { inPip = true; return Promise.resolve(); },
    };
    videojsCalls.push({ el, opts, player });
    return player;
  };
}

const combined = stubs + '\n' + UTILS_JS + '\n' + I18N_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS +
  '\nmodule.exports = { renderAnalyseChannelHeader, guessVideoMimeType, initAnalyseVideoPlayer };';
const fn = new Function('module', 'document', 'videojs', 'localStorage', combined);

// --- renderAnalyseChannelHeader: gating on playerUrl ---
{
  const mod = { exports: {} };
  fn(mod, fakeDocument, undefined, { getItem: () => null, setItem() {} });
  const { renderAnalyseChannelHeader } = mod.exports;

  check('header: no playerUrl -> no <video> element in the markup', !renderAnalyseChannelHeader('chan1', 'Chan', 'Prov', null, null, null).includes('id="channelPlayer"'));
  check('header: playerUrl set -> STILL no <video> in the header (since 1.10.2 the simple player lives in the channels sidebar slot)', !renderAnalyseChannelHeader('chan1', 'Chan', 'Prov', null, null, 'https://stream.example/a.m3u8').includes('class="video-js'));
}

// --- guessVideoMimeType ---
{
  const mod = { exports: {} };
  fn(mod, fakeDocument, undefined, { getItem: () => null, setItem() {} });
  const { guessVideoMimeType } = mod.exports;

  check('guessVideoMimeType: .m3u8 -> application/x-mpegURL', guessVideoMimeType('https://x/stream.m3u8') === 'application/x-mpegURL');
  check('guessVideoMimeType: .m3u8 with query string -> still detected', guessVideoMimeType('https://x/stream.m3u8?token=abc') === 'application/x-mpegURL');
  check('guessVideoMimeType: .mp4 -> null (let video.js sniff it)', guessVideoMimeType('https://x/video.mp4') === null);
  check('guessVideoMimeType: uppercase .M3U8 -> still detected (case-insensitive)', guessVideoMimeType('https://x/STREAM.M3U8') === 'application/x-mpegURL');
}

// --- initAnalyseVideoPlayer: no playerUrl -> no-op, videojs never called ---
{
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  getEl('simplePlayerSlot').innerHTML = '<span>ancien lecteur</span>';
  mod.exports.initAnalyseVideoPlayer(null);
  check('initAnalyseVideoPlayer: no playerUrl -> videojs never invoked', videojsCalls.length === 0);
  // Depuis 1.10.2 le slot affiche la pastille « pas de flux » au lieu d'être vide : l'ancien lecteur ne doit plus y rester.
  check('initAnalyseVideoPlayer: no playerUrl -> the stale player is gone (replaced by the no-stream chip)', !getEl('simplePlayerSlot').innerHTML.includes('ancien lecteur') && getEl('simplePlayerSlot').innerHTML.includes('analyse-channel-chip'));
}

// --- initAnalyseVideoPlayer: videojs global missing -> visible fallback, no throw ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  const mod = { exports: {} };
  fn(mod, fakeDocument, undefined, { getItem: () => null, setItem() {} }); // videojs is undefined, simulating a failed CDN load
  let threw = false;
  try {
    mod.exports.initAnalyseVideoPlayer('https://stream.example/a.m3u8');
  } catch {
    threw = true;
  }
  check('initAnalyseVideoPlayer: videojs failed to load -> no throw', !threw);
  check('initAnalyseVideoPlayer: videojs failed to load -> visible fallback message, not a silently-dead player', getEl('simplePlayerSlot').innerHTML.includes('indisponible'));
}

// --- initAnalyseVideoPlayer: real init passes the guessed MIME type, and a SECOND init disposes the first player first ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });

  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');
  check('initAnalyseVideoPlayer: videojs called once with the element and an m3u8 source', videojsCalls.length === 1 && videojsCalls[0].opts.sources[0].type === 'application/x-mpegURL');
  check('initAnalyseVideoPlayer: controls are off (custom play/pause + PiP buttons instead of a cramped native control bar)', videojsCalls[0].opts.controls === false);
  check('initAnalyseVideoPlayer: first init -> no dispose yet (nothing to dispose)', disposeCalls === 0);

  mod.exports.initAnalyseVideoPlayer('https://stream.example/other.mp4');
  check('initAnalyseVideoPlayer: switching channel -> previous player instance is disposed first', disposeCalls === 1);
  check('initAnalyseVideoPlayer: switching channel -> a new player is created for the new source (mp4, no forced type)', videojsCalls.length === 2 && videojsCalls[1].opts.sources[0].type === undefined);

  // Même flux re-demandé (ex. « Actualiser » re-rend le cartouche) :
  // le lecteur en place n'est ni disposé ni recréé, la lecture continue.
  mod.exports.initAnalyseVideoPlayer('https://stream.example/other.mp4');
  check('initAnalyseVideoPlayer: same stream again (e.g. Actualiser) -> not disposed, not recreated, playback keeps going', disposeCalls === 1 && videojsCalls.length === 2);
}

// --- Explicit width/height, measured from the real wrapper width and
// handed to BOTH the wrapper's inline style and video.js's own options —
// stops video.js from resizing itself once the stream metadata loads. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  getEl('channelPlayerWrap').getBoundingClientRect = () => ({ width: 200 });
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });

  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');
  const expectedWidth = 200;
  const expectedHeight = Math.round((expectedWidth * 9) / 16);
  check('videojs is given the measured wrapper width as an explicit number', videojsCalls[0].opts.width === expectedWidth);
  check('videojs is given an explicit height derived from that width via 16:9 (undistorted)', videojsCalls[0].opts.height === expectedHeight);
  check('the wrapper\u2019s own inline style is set to the same pixel dimensions (not left to CSS alone)', getEl('channelPlayerWrap').style.width === expectedWidth + 'px' && getEl('channelPlayerWrap').style.height === expectedHeight + 'px');
}

// --- Wrapper not measurable (no getBoundingClientRect, or width 0):
// falls back to a sane fixed size rather than passing 0/NaN to video.js. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });

  let threw = false;
  try {
    mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');
  } catch {
    threw = true;
  }
  check('measurement unavailable (no getBoundingClientRect): no throw', !threw);
  check('measurement unavailable: falls back to positive, finite dimensions rather than 0/NaN', videojsCalls[0] && videojsCalls[0].opts.width > 0 && videojsCalls[0].opts.height > 0 && Number.isFinite(videojsCalls[0].opts.width) && Number.isFinite(videojsCalls[0].opts.height));
  check('measurement unavailable: the fallback keeps the 16:9 ratio', videojsCalls[0].opts.height === Math.round((videojsCalls[0].opts.width * 9) / 16));
}

// --- Bug fix: audio must NOT be muted by default — Cédric reported no
// sound even though the source stream carries audio. Playback only
// ever starts from an explicit click on the play button (a real user
// gesture), so there's no autoplay-policy reason to mute it either. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');
  check('videojs is initialized with muted:false — audio plays, matching the source stream', videojsCalls[0].opts.muted === false);
}

// --- Play/pause button: controls INLINE playback only, icon stays in
// sync with the player's real state (not just optimistically flipped
// on click). Deliberately does NOT touch Picture-in-Picture at all —
// the two actions were explicitly decoupled at Cédric's request. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  delete elements['channelPlayerPlayBtn'];
  delete elements['channelPlayerPipBtn'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');

  const playBtn = getEl('channelPlayerPlayBtn');
  check('play button click handler was attached', typeof playBtn.listeners.click === 'function');
  check('play button starts showing the "play" glyph (player starts paused)', playBtn.textContent === '\u25b6');

  playBtn.listeners.click();
  check('first click: player is now playing', videojsCalls[0].player.paused() === false);
  check('first click: icon switches to the "pause" glyph', playBtn.textContent === '\u23f8');
  check('first click: does NOT also request Picture-in-Picture (decoupled from PiP)', videojsCalls[0].player.isInPictureInPicture() === false);

  playBtn.listeners.click();
  check('second click: player is paused again', videojsCalls[0].player.paused() === true);
  check('second click: icon switches back to the "play" glyph', playBtn.textContent === '\u25b6');
}

// --- Mute button: independent of play/pause and PiP, icon reflects
// the actual muted:false the player was created with (the 1.6.8
// audio fix), and toggles/syncs via the player's own 'volumechange'
// event rather than being flipped optimistically on click. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  delete elements['channelPlayerMuteBtn'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');

  const muteBtn = getEl('channelPlayerMuteBtn');
  check('mute button click handler was attached', typeof muteBtn.listeners.click === 'function');
  check('mute button starts on the "unmuted" glyph (player created with muted:false)', muteBtn.textContent === '\u{1F50A}');

  muteBtn.listeners.click();
  check('first click: player is now muted', videojsCalls[0].player.muted() === true);
  check('first click: icon switches to the "muted" glyph', muteBtn.textContent === '\u{1F507}');
  check('first click: does NOT touch play/pause state', videojsCalls[0].player.paused() === true);
  check('first click: does NOT touch Picture-in-Picture', videojsCalls[0].player.isInPictureInPicture() === false);

  muteBtn.listeners.click();
  check('second click: player is unmuted again', videojsCalls[0].player.muted() === false);
  check('second click: icon switches back to the "unmuted" glyph', muteBtn.textContent === '\u{1F50A}');
}

// --- Picture-in-Picture button: does ONLY that — never starts/stops
// inline playback, confirming the two controls are fully independent. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  delete elements['channelPlayerPlayBtn'];
  delete elements['channelPlayerPipBtn'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fakeDocument.pictureInPictureEnabled = true;
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');

  const pipBtn = getEl('channelPlayerPipBtn');
  check('PiP button click handler was attached', typeof pipBtn.listeners.click === 'function');

  pipBtn.listeners.click();
  check('PiP button click: requests Picture-in-Picture', videojsCalls[0].player.isInPictureInPicture() === true);
  check('PiP button click: does NOT also start inline playback (decoupled from play/pause)', videojsCalls[0].player.paused() === true);
}

// --- The wrapper itself is no longer clickable — only the two
// dedicated buttons are. Regression guard against the earlier
// "click anywhere plays + PiPs" behavior silently coming back. ---
{
  delete elements['channelPlayer'];
  delete elements['channelPlayerWrap'];
  const fakeVideojs = makeFakeVideojs();
  const mod = { exports: {} };
  fn(mod, fakeDocument, fakeVideojs, { getItem: () => null, setItem() {} });
  mod.exports.initAnalyseVideoPlayer('https://stream.example/live.m3u8');
  check('the wrapper span itself has no click listener anymore', getEl('channelPlayerWrap').listeners.click === undefined);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
