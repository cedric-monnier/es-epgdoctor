import { CHANNELS_JS } from '../src/frontend/client/channels.js';
import { STREAM_VIEW_JS } from '../src/frontend/client/stream-view.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { STATE_JS } from '../src/frontend/client/state.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const stubs = `
const $ = (id) => document.getElementById(id);
function esc(s) { return String(s ?? ''); }
`;
const combined = stubs + '\n' + STATE_JS + '\n' + I18N_JS + '\n' + CHANNELS_JS + '\n' + STREAM_VIEW_JS +
  '\nmodule.exports = { renderAnalyseChannelHeader };';
const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, { getElementById: () => null, querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
const { renderAnalyseChannelHeader } = mod.exports;

const meta = { periodLabel: '~9 jours', programCount: 42 };

// --- UTC badge is gone entirely from the channel header ---
{
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null);
  check('UTC badge removed from the channel header', !html.includes('>UTC<'));
  check('badge-neutral class no longer used in the header at all', !html.includes('badge-neutral'));
}

// --- Actualiser sits immediately next to Fournisseur, before period/count chips ---
{
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null);
  const fournisseurIdx = html.indexOf('Fournisseur');
  const actualiserIdx = html.indexOf('analyseRefreshBtn');
  const periodIdx = html.indexOf('~9 jours');
  const countIdx = html.indexOf('42 programme');
  check('Fournisseur chip is present', fournisseurIdx !== -1);
  check('Actualiser button comes right after Fournisseur, before the period chip', fournisseurIdx < actualiserIdx && actualiserIdx < periodIdx);
  check('Actualiser button comes before the program-count chip too', actualiserIdx < countIdx);
}

// --- Actualiser still renders even with no meta (memorized-channel path) ---
{
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, null, null);
  check('Actualiser present with no meta at all (loadChannelAnalyse path)', html.includes('analyseRefreshBtn'));
  check('still right after Fournisseur when there\u2019s nothing else in the row', html.indexOf('Fournisseur') < html.indexOf('analyseRefreshBtn'));
}

// --- Structural wrap: title+meta rows live in .analyse-channel-header-main.
// Depuis 1.10.2 le lecteur simple n'est PLUS dans le cartouche : il vit
// dans le bandeau des chaînes (#simplePlayerSlot) — le cartouche ne
// produit jamais de markup de lecteur, même avec un playerUrl. ---
{
  const withoutPlayer = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null);
  check('header-main wrapper present', withoutPlayer.includes('class="analyse-channel-header-main"'));

  const withPlayer = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, 'https://stream.example/a.m3u8');
  check('the header no longer renders any player markup, even with a playerUrl (the simple player lives in the channels sidebar)', !withPlayer.includes('channelPlayerWrap') && !withPlayer.includes('<video'));
  check('ID and UUID are folded behind a details/summary chip, not extra header lines', renderAnalyseChannelHeader('chan1', 'Chan', 'P', null, meta, null, 'uuid-1').includes('<details class="analyse-channel-ids"><summary>ID</summary>'));
}

// =======================================================================
// channel_id displayed discreetly, below the Fournisseur badge
// (Cédric's explicit request — no other way to find it from the UI
// previously, forcing a trip to devtools or a raw D1 query)
// =======================================================================
{
  const html = renderAnalyseChannelHeader('chan_abc123', 'Chan', 'Test Provider', null, meta, null);
  check('the real channel_id is displayed somewhere in the header', html.includes('chan_abc123'));

  const metaRowEnd = html.indexOf('</div>', html.indexOf('analyse-channel-meta-row'));
  const idRowStart = html.indexOf('analyse-channel-id-row');
  check('the id row comes AFTER the meta-row closes (below the Fournisseur badge, not inline with it)', idRowStart > metaRowEnd);

  const fournisseurIdx = html.indexOf('Fournisseur');
  check('still comes after the Fournisseur chip textually too', idRowStart > fournisseurIdx);
}

{
  // No provider at all — the id row must still render; it's keyed on channelId, not on provider being present.
  const html = renderAnalyseChannelHeader('chan_xyz', 'Chan', null, null, meta, null);
  check('the id row renders even when there\u2019s no Fournisseur chip at all', html.includes('chan_xyz') && html.includes('analyse-channel-id-row'));
}

{
  // No channelId at all (a malformed feed with no channel id extracted) -> no id row, nothing to show.
  const html = renderAnalyseChannelHeader(null, 'Chan Sans ID', 'Test Provider', null, meta, null);
  check('no channelId -> no id row rendered at all, not an empty "ID : " line', !html.includes('analyse-channel-id-row'));
}

// =======================================================================
// channel_uuid displayed right below channel_id (Cédric's follow-up
// request, once he had a real UUID from the migration route to look
// at: "il faut ajouter, en dessous du channel ID, l'affichage aussi
// du uuid")
// =======================================================================
{
  const html = renderAnalyseChannelHeader('chan_abc123', 'Chan', 'Test Provider', null, meta, null, 'uuid-real-1234-5678');
  check('the real channel_uuid is displayed somewhere in the header', html.includes('uuid-real-1234-5678'));

  const idRowIdx = html.indexOf('ID : ');
  const uuidRowIdx = html.indexOf('UUID : ');
  check('UUID row comes AFTER the plain ID row textually — "below", not above or interleaved', uuidRowIdx > idRowIdx && idRowIdx !== -1);

  const idRowEnd = html.indexOf('</div>', html.indexOf('ID : '));
  check('the uuid row is a separate line (its own closing/opening div boundary), not appended inline onto the id row', uuidRowIdx > idRowEnd);
}

{
  // A channel with no memorized source record yet (a fresh live check, never checked before) has no uuid to show — the row must not render at all, not show an empty "UUID : " line.
  const html = renderAnalyseChannelHeader('chan_new', 'Brand New Channel', 'Test Provider', null, meta, null, null);
  check('no channelUuid -> no UUID row at all, even though the plain ID row still renders', html.includes('ID : ') && !html.includes('UUID : '));
}

{
  // channelUuid present but channelId absent (shouldn't happen in practice, but the row logic is keyed independently) -> UUID row still renders on its own merit.
  const html = renderAnalyseChannelHeader(null, 'Chan', 'Test Provider', null, meta, null, 'uuid-only-case');
  check('channelUuid renders independently of channelId being present — each row has its own real, honest condition', html.includes('uuid-only-case'));
}

// =======================================================================
// Error badge — Cédric, 2026-09-04: "quand une chaine a une erreur, on
// ajoute un point rouge dans la liste des chaines. par contre quand on
// affiche cette chaine, son cartouche en header ne reprend pas cette
// infomration. il faudrait donc ajouter à coté du titre, à droite, un
// badge error en rouge." Same real hasErrors flag already driving the
// sidebar/grid's own red dot, now also surfaced here.
// =======================================================================
{
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null, null, null, true);
  check('a real channel with hasErrors=true genuinely shows the error badge', html.includes('analyse-channel-error-badge'));
  check('the real badge uses the same badge-error class already used for hasErrors elsewhere in this app', html.includes('badge badge-error analyse-channel-error-badge'));
}

{
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null, null, null, false);
  check('a real channel with hasErrors=false genuinely shows no error badge', !html.includes('analyse-channel-error-badge'));
}

{
  // hasErrors simply omitted (undefined) — the memorized-channel-picker
  // and refreshChannel call sites both genuinely pass this, must never
  // throw or render a stray badge for a channel whose real error state
  // just isn't known at that render.
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null);
  check('hasErrors genuinely omitted -> no error badge, no throw', !html.includes('analyse-channel-error-badge'));
}

{
  // The real badge must sit to the RIGHT of the title, inside the same
  // title row — not the meta row below, not a separate section — Cédric's
  // own explicit "à coté du titre, à droite".
  const html = renderAnalyseChannelHeader('chan1', 'Chan', 'Test Provider', null, meta, null, null, null, true);
  const titleRowOpen = html.indexOf('class="analyse-channel-title-row"');
  const titleRowClose = html.indexOf('</div>', titleRowOpen);
  const badgeIdx = html.indexOf('analyse-channel-error-badge');
  const nameIdx = html.indexOf('analyse-channel-name');
  check('the real error badge lives inside the real title row, not elsewhere', badgeIdx > titleRowOpen && badgeIdx < titleRowClose);
  check('the real badge comes AFTER the real title (to its right), not before it', badgeIdx > nameIdx);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
