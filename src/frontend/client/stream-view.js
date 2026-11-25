// stream-view.js — the Stream tab's entry points. The former static
// HLS analysis (ladder table, server-side playlist/segment parsing)
// was removed in 1.9.108: the tab now measures real playback
// (client/stream-player.js). What remains here is the tab visibility
// logic (same pattern as refreshAdsTab) and the shared severity label.
export const STREAM_VIEW_JS = `
let streamCurrentChannelId = null;

function streamSeverityLabel(severity) {
  if (severity === 'error') return t('severity_error');
  if (severity === 'warning') return t('severity_warning');
  return t('severity_info');
}

// Eligibility is simply "does this channel have a player_url", read
// from sourcesAll (client/sources.js) like the video player itself.
function refreshStreamTab(channelId) {
  const tabBtn = document.getElementById('streamTabBtn');
  const source = channelId ? sourcesAll.find((s) => s.channelId === channelId) : null;
  // Onglet Stream (et lecteur complet, vumètres) réservés aux admins
  // (Cédric, 2026-10-21) : IS_ADMIN (master ou droit admin), en plus de l'URL de lecteur.
  const isAdmin = typeof IS_ADMIN !== 'undefined' && IS_ADMIN === true;
  const eligible = isAdmin && Boolean(channelId) && Boolean(source && source.playerUrl);

  streamCurrentChannelId = eligible ? channelId : null;
  if (typeof streamPlayerSetChannel === 'function') streamPlayerSetChannel(streamCurrentChannelId);

  if (tabBtn) {
    tabBtn.classList.toggle('hidden', !eligible);
    if (!eligible && tabBtn.classList.contains('active')) {
      activateTab('analyse');
    }
  }
}
`;
