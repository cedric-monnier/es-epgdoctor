// Onglet Stream, lecteur complet et vumètres : administrateurs uniquement
// (Cédric, 2026-10-21). Côté interface et côté serveur.
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { handleChannelStreamSessionSave, handleChannelStreamSessions } from '../src/routes/stream.js';

let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }

function run(isMaster) {
  const btn = { _h: true, classList: { toggle: (c, f) => { btn._h = f; }, contains: () => false } };
  const doc = { getElementById: (id) => (id === 'streamTabBtn' ? btn : null) };
  const stub = 'let IS_ADMIN = ' + isMaster + '; let sourcesAll = [{ channelId: "c1", playerUrl: "http://x/a.m3u8" }]; function activateTab() {}';
  const mod = { exports: {} };
  new Function('module', 'document', stub + '\n' + STREAM_VIEW_JS + '\nrefreshStreamTab("c1"); module.exports = { id: () => streamCurrentChannelId };')(mod, doc);
  return { hidden: btn._h, channel: mod.exports.id() };
}
const admin = run(true), user = run(false);
check('admin: Stream tab shown for a channel with a player URL', admin.hidden === false && admin.channel === 'c1');
check('non-admin: Stream tab hidden and no channel handed to the full player', user.hidden === true && user.channel === null);

const user403 = await handleChannelStreamSessionSave(new Request('http://x/', { method: 'POST', body: '{}' }), {}, { isMaster: false, isAdmin: false });
check('server: non-admin cannot save a stream session (403)', user403.status === 403);
const list403 = await handleChannelStreamSessions(new Request('http://x/'), {}, { isMaster: false }, new URL('http://x/?channel_id=c1'));
check('server: non-admin cannot list stream sessions (403)', list403.status === 403);
console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' FAILED');
process.exit(failures === 0 ? 0 : 1);
