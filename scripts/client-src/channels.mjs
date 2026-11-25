// Source du module client channels.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// channels.js (client) — the "memorized channels" picker grid at the
// top of the app, plus the shared Analyse-header builder (name/
// provider/logo/refresh button) used both here and by doctor-run.js's
// live-check path, so the two entry points ("pick a memorized
// channel" vs "paste a new link") render identically once you're
// actually looking at the Analyse tab.
// ---------------------------------------------------------------------
export const file = "channels.js";
export const exportName = "CHANNELS_JS";
export const header =
  '// channels.js (client) — the memorized-channels picker grid at the\n' +
  '// top of the app (icons + name, click -> straight to Analyse reading\n' +
  '// from D1, no fetch/parse) plus the shared Analyse-header builder\n' +
  '// (name/provider/logo/refresh button) also used by doctor-run.js\'s\n' +
  '// live-check path, so both entry points render identically.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
// Furthest-in-the-future point D1 currently has EPG coverage for on
// this channel (getLatestEpgDate, models/programs.js). Pure formatter
// extracted so both the initial render below AND the async patch
// (patchLatestEpgDateLine, right after this function) can share the
// exact same date formatting without duplicating it. Cédric,
// 2026-09-25: "les dates doivent suivre le format selon la langue" —
// used to hand-build jj/mm/aaaa (always day-first), now defers the
// real order to formatLocalizedShortDate (utils.js), which follows
// whichever language is actually selected.
function formatLatestEpgDateLine(latestEpgDate) {
  if (!latestEpgDate) return '';
  const d = new Date(latestEpgDate);
  if (Number.isNaN(d.getTime())) return '';
  const formatted = formatLocalizedShortDate(d, true);
  return esc(t('ch_epg_available_until')) + ' <span class="analyse-channel-id-value">' + esc(formatted) + '</span>';
}

function errorTooltip(summary) {
  const base = t('ch_errors_detected_last_check_cap');
  if (!summary || !summary.items || !summary.items.length) return base + ' — ' + t('ch_error_reason_unknown');
  return base + ' :\\n' + summary.items.map(function (i) { return '• ' + i.message; }).join('\\n');
}

function renderAnalyseChannelHeader(channelId, name, provider, logoUrl, meta, playerUrl, channelUuid, latestEpgDate, hasErrors, errorSummary) {
  if (!channelId && !name) return '';
  let html = '<div class="analyse-channel-header">';
  html += '<div class="analyse-channel-header-main">';
  html += '<div class="analyse-channel-title-row">';
  if (logoUrl) {
    html += '<img class="analyse-channel-logo" src="' + esc(logoUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'">';
  }
  html += '<h1 class="analyse-channel-name">' + esc(name || channelId || t('ch_unnamed_channel')) + '</h1>';
  // Cédric, 2026-09-04: "quand une chaine a une erreur, on ajoute un
  // point rouge dans la liste des chaines. par contre quand on
  // affiche cette chaine, son cartouche en header ne reprend pas
  // cette infomration." Same real hasErrors flag already driving the
  // sidebar/grid's own red dot (channel-row-error-dot,
  // renderChannelSidebar/renderChannelGrid) — genuinely already
  // available at all three real call sites of this function (a
  // memorized source record's own field), no new fetch needed here.
  if (hasErrors) html += '<span class="badge badge-error analyse-channel-error-badge" title="' + esc(errorTooltip(errorSummary)) + '">' + esc(t('severity_error')) + '</span>';
  if (hasErrors && errorSummary && errorSummary.items && errorSummary.items.length) html += '<div class="analyse-channel-error-reason hint">' + errorSummary.items.map(function (i) { return esc(i.message); }).join(' · ') + '</div>';
  html += '</div>';
  html += '<div class="analyse-channel-meta-row">';
  // Actualiser sits right next to Fournisseur, not after every chip —
  // grouped together since both are about "the state of this source",
  // period/count chips are a separate kind of info.
  if (provider) html += '<span class="analyse-channel-chip">' + esc(t('check_provider_label')) + ' ' + esc(provider) + '</span>';
  if (channelId) html += '<button type="button" class="icon-btn" id="analyseRefreshBtn" title="' + esc(t('ch_refresh_title')) + '">\u21bb ' + esc(t('ch_refresh_btn')) + '</button>';
  // C\u00e9dric, 2026-09-25: "on n'a pas de bouton pour faire une
  // suppression de chaine. ajoutes en un accessible unqiuement a un
  // compte admin" \u2014 DELETE /sources/:id (deleteSourceAndAllData,
  // models/sources.js) already existed and was already master-only,
  // just never reachable from here. channelUuid (the source's own id)
  // is what that route actually keys on \u2014 gated on it existing (a
  // brand-new, never-memorized channel has no source record yet, so
  // nothing real to delete) AND IS_ADMIN (client/state.js global,
  // same gate every other master-only control in this app already
  // uses, e.g. usersTabBtn in auth.js).
  if (channelUuid && IS_ADMIN) html += '<button type="button" class="icon-btn danger" id="analyseDeleteChannelBtn" title="' + esc(t('ch_delete_channel_title')) + '">\ud83d\uddd1 ' + esc(t('ch_delete_channel_btn')) + '</button>';
  if (meta && meta.periodLabel) html += '<span class="analyse-channel-chip">' + esc(meta.periodLabel) + '</span>';
  if (meta && meta.programCount != null) html += '<span class="analyse-channel-chip">' + meta.programCount + ' ' + (meta.programCount > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) + '</span>';
  html += '</div>';
  // Discreet, one line below the meta-row (below the Fournisseur chip,
  // on Cédric's explicit request) — not a chip like the others above,
  // deliberately quieter: this is a technical identifier for scripts/
  // wrangler commands, not a fact about the channel someone would scan
  // for at a glance. user-select:all so a single click selects the
  // whole id for copying, since the actual use case (pasting into a
  // wrangler d1 execute command, or an API call) always needs the
  // complete string, never a partial selection.
  if (channelId || channelUuid) html += '<details class="analyse-channel-ids"><summary>ID</summary>';
  if (channelId) html += '<div class="analyse-channel-id-row">ID : <span class="analyse-channel-id-value">' + esc(channelId) + '</span></div>';
  // Same discreet treatment, right below the provider id — the app's
  // own canonical identifier (a memorized source record's own 'id',
  // already a real crypto.randomUUID() since this app's first version;
  // see migrations/0007_channel_uuid.sql for why this is now the
  // join/filter key everywhere it can be, with channelId kept purely
  // as informational). Only known once a channel has actually been
  // checked at least once and a source record exists for it — a
  // brand-new channel (live check, not yet memorized) has no uuid to
  // show yet, so this line simply doesn't render rather than showing
  // an empty "UUID : " line.
  if (channelUuid) html += '<div class="analyse-channel-id-row">UUID : <span class="analyse-channel-id-value">' + esc(channelUuid) + '</span></div>';
  if (channelId || channelUuid) html += '</details>';
  // Always rendered — even with no value yet — under a STABLE id, so
  // patchLatestEpgDateLine (below) can update just this one line later
  // without touching (or destroying) the rest of the header, most
  // importantly the video player, which loses its playback state if
  // its DOM node is ever recreated (see initAnalyseVideoPlayer's own
  // dispose-before-recreate handling). Previously this line only
  // rendered when latestEpgDate was already known (right after a live
  // check or refresh) — Cédric's explicit request: picking a memorized
  // channel from the grid now also fetches and shows it, via a
  // fire-and-forget request that patches THIS div once it resolves
  // (see fetchAndPatchLatestEpgDate, client/channels.js).
  if (channelId) html += '<div class="analyse-channel-id-row" id="analyseChannelLatestEpg">' + formatLatestEpgDateLine(latestEpgDate) + '</div>';
  html += '</div>';
  // Le lecteur simple n'est plus dans le cartouche : depuis 1.10.2 il vit
  // en bas du bandeau des chaînes (#simplePlayerSlot, markup/shell.js),
  // construit par initAnalyseVideoPlayer — playerUrl n'est donc plus
  // utilisé ici, le paramètre est conservé pour ne pas toucher aux
  // trois sites d'appel.
  html += '</div>';
  return html;
}

// Guessed from the URL's extension — video.js auto-detects most types
// from the <source> element's "type" attribute being ABSENT (it
// sniffs the src itself in that case), except HLS: without an
// explicit application/x-mpegURL type, Safari's native HLS handling
// and video.js's own bundled VHS source handler can disagree about
// who owns playback, causing inconsistent behavior across browsers.
// Explicit for the one case that needs it; omitted (let video.js
// sniff) for everything else rather than guessing at a MIME type this
// code can't actually verify.
function guessVideoMimeType(url) {
  const path = url.split('?')[0].split('#')[0].toLowerCase();
  if (path.endsWith('.m3u8')) return 'application/x-mpegURL';
  return null;
}

let analyseVideoPlayer = null;
let simplePlayerUrl = null;
// Lecteur simple, visible quel que soit l'onglet actif (Cédric,
// 2026-10-20 : "player simplifié en bas, coin gauche" de la barre
// verticale des chaînes). Construit dans #simplePlayerSlot
// (markup/shell.js) — plus dans le cartouche. Pas de barre de contrôle
// video.js (trop étroite à cette taille) : trois boutons dédiés en
// surimpression (lecture, son, Picture-in-Picture), comme avant.
// Dimensions mesurées sur la largeur réelle du slot (16:9), passées à
// video.js en pixels explicites : sans width/height, video.js se
// redimensionne seul à la résolution native du flux dès que le
// manifest est chargé.
function initAnalyseVideoPlayer(playerUrl) {
  const slot = document.getElementById('simplePlayerSlot');
  // Même flux, lecteur déjà en place (ex. « Actualiser » re-rend le
  // cartouche) : on ne le recrée pas, la lecture continue.
  if (analyseVideoPlayer && playerUrl && playerUrl === simplePlayerUrl && document.getElementById('channelPlayer')) return;
  // Changer de chaîne remplace le contenu du slot sans disposer
  // l'ancienne instance video.js : dispose explicite, à chaque fois.
  if (analyseVideoPlayer) {
    try { analyseVideoPlayer.dispose(); } catch {}
    analyseVideoPlayer = null;
  }
  simplePlayerUrl = null;
  if (!slot) return;
  if (!playerUrl) { slot.innerHTML = '<span class="analyse-channel-chip">' + esc(t('ch_no_stream')) + '</span>'; return; }
  if (typeof videojs !== 'function') {
    // video.js n'a pas pu être chargé (CDN, bloqueur, hors ligne).
    slot.innerHTML = '<span class="analyse-channel-chip analyse-channel-chip-error">Lecteur indisponible</span>';
    return;
  }
  let html = '<span class="analyse-channel-player-inline" id="channelPlayerWrap">';
  html += '<video id="channelPlayer" class="video-js" preload="auto"></video>';
  html += '<span class="analyse-channel-player-controls">';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerPlayBtn" title="' + esc(t('ch_play_pause_title')) + '">\u25b6</button>';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerMuteBtn" title="' + esc(t('ch_sound_title')) + '">\u{1F50A}</button>';
  html += '<button type="button" class="analyse-channel-player-btn" id="channelPlayerPipBtn" title="' + esc(t('ch_pip_title')) + '">\u26f6</button>';
  html += '</span>';
  html += '</span>';
  slot.innerHTML = html;

  const el = document.getElementById('channelPlayer');
  const wrap = document.getElementById('channelPlayerWrap');
  const FALLBACK_WIDTH = 224; // seulement si le lecteur n'est pas encore mesurable (test, rendu différé)
  const slotWidth = wrap && typeof wrap.getBoundingClientRect === 'function' ? wrap.getBoundingClientRect().width : 0;
  const width = Math.round(slotWidth > 0 ? slotWidth : FALLBACK_WIDTH);
  const height = Math.round((width * 9) / 16);
  if (wrap) {
    wrap.style.width = width + 'px';
    wrap.style.height = height + 'px';
  }

  const mimeType = guessVideoMimeType(playerUrl);
  // muted:false — le son réel du flux ; la lecture ne démarre que sur
  // un clic explicite (geste utilisateur, donc audio autorisé).
  analyseVideoPlayer = videojs(el, {
    controls: false,
    autoplay: false,
    muted: false,
    preload: 'auto',
    width: width,
    height: height,
    sources: [mimeType ? { src: playerUrl, type: mimeType } : { src: playerUrl }],
  });
  simplePlayerUrl = playerUrl;

  // Icônes synchronisées sur les événements réels du lecteur (play,
  // pause, volumechange), pas seulement basculées au clic : restent
  // justes si l'état change autrement (fenêtre PiP, par exemple).
  const playBtn = document.getElementById('channelPlayerPlayBtn');
  if (playBtn) {
    const syncPlayIcon = () => {
      playBtn.textContent = analyseVideoPlayer.paused() ? '\u25b6' : '\u23f8';
    };
    playBtn.addEventListener('click', () => {
      if (analyseVideoPlayer.paused()) analyseVideoPlayer.play().catch(() => {});
      else analyseVideoPlayer.pause();
    });
    analyseVideoPlayer.on('play', syncPlayIcon);
    analyseVideoPlayer.on('pause', syncPlayIcon);
    syncPlayIcon();
  }

  const muteBtn = document.getElementById('channelPlayerMuteBtn');
  if (muteBtn) {
    const syncMuteIcon = () => {
      muteBtn.textContent = analyseVideoPlayer.muted() ? '\u{1F507}' : '\u{1F50A}';
    };
    muteBtn.addEventListener('click', () => {
      analyseVideoPlayer.muted(!analyseVideoPlayer.muted());
    });
    analyseVideoPlayer.on('volumechange', syncMuteIcon);
    syncMuteIcon();
  }

  // Picture-in-Picture : son propre bouton, ne fait que ça (Firefox ne
  // le supporte pas : clic sans effet plutôt qu'une exception).
  const pipBtn = document.getElementById('channelPlayerPipBtn');
  if (pipBtn) {
    pipBtn.addEventListener('click', () => {
      if (document.pictureInPictureEnabled && !analyseVideoPlayer.isInPictureInPicture()) {
        analyseVideoPlayer.requestPictureInPicture().catch(() => {});
      }
    });
  }
}

// Rough day-span label from an ISO {start, end} time_range — "~N jours"
// for a multi-day span, "moins d'un jour" for anything shorter, to
// mirror the mockup's "~9 days" chip without pretending false precision.
function periodSpanLabel(timeRange) {
  if (!timeRange || !timeRange.start || !timeRange.end) return null;
  const days = (Date.parse(timeRange.end) - Date.parse(timeRange.start)) / 86400000;
  if (!Number.isFinite(days) || days <= 0) return null;
  return days < 1 ? t('ch_less_than_a_day') : '~' + Math.round(days) + ' ' + (Math.round(days) > 1 ? t('ch_days_plural') : t('ch_days_singular'));
}

async function refreshChannel(channelId, btn) {
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('ch_refreshing');
  try {
    const res = await fetch('/channel-refresh', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ channel_id: channelId }),
    });
    if (res.ok) {
      const data = await res.json();
      await tlReload();
      hmRefresh(channelId);
      // "Ce relevé" reflects the original live check's own parse, not
      // D1 — a background refresh doesn't change it, and re-running
      // dnaRefresh against it with no real data would just blank it
      // out. Only re-fetch when a D1-backed scope (week/90d) is active.
      const dnaSelect = document.getElementById('dnaScopeSelect');
      if (dnaSelect && dnaSelect.value !== 'current') dnaRefresh(channelId, null);

      // A refresh re-parses the feed from scratch (handleChannelRefresh
      // -> runCheckAndPersist -> upsertSource, routes/programs.js and
      // routes/doctor.js), so provider/format/playerUrl on the stored
      // source record may have just changed — most concretely, a
      // channel whose provider extraction was previously broken (or
      // whose player URL was only just set) needs its header and Ad
      // Load Profile gating re-evaluated against the FRESH record,
      // not left showing whatever was true when this Analyse view
      // first opened. Without this, "Actualiser" could report success
      // while the Ad Load import button stayed invisible until a full
      // page reload — confusing since the underlying fix had actually
      // already taken effect server-side.
      await loadSources();
      const updated = sourcesAll.find((s) => s.channelId === channelId);
      let liveBtn = btn;
      if (updated) {
        const headerWrap = document.getElementById('analyseHeaderWrap');
        if (headerWrap) {
          // Replacing this innerHTML orphans the original "btn" node
          // (and its click listener) — re-acquire + re-bind rather
          // than keep writing to a detached element afterward.
          noteLatestEpgDate(channelId, data.latest_epg_date);
          headerWrap.innerHTML = renderAnalyseChannelHeader(channelId, updated.name, updated.provider, updated.logoUrl, null, updated.playerUrl, updated.id, data.latest_epg_date, updated.hasErrors, updated.errorSummary);
          initAnalyseRefreshButton(channelId);
          initAnalyseDeleteChannelButton(updated.id, updated.name);
          initAnalyseVideoPlayer(updated.playerUrl);
          liveBtn = document.getElementById('analyseRefreshBtn') || btn;
        }
      }
      // Ads tab visibility/content — same reasoning as the header
      // re-render just above: a refresh may have just corrected
      // provider/format, which refreshAdsTab needs to re-evaluate
      // (not left stuck showing/hiding the tab based on what was true
      // when this Analyse view first opened).
      refreshAdsTab(channelId, updated && updated.provider, updated && updated.format);
      // Stream tab, 2026-09-15 — same reasoning as Ads just above: a
      // refresh may have just changed playerUrl itself (or corrected
      // it from empty to set), which eligibility genuinely depends on.
      refreshStreamTab(channelId);
      // Content tab deliberately NOT refreshed here — unlike Ads,
      // eligibility only depends on channelId (unchanged by this
      // refresh), and rebuilding the title selector would wipe out
      // whichever title the person might currently be looking at,
      // for a refresh they triggered to re-check the FEED, not to
      // reset what they were reading here. Monétisation tab, 2026-09-25
      // — same reasoning, also deliberately not refreshed here (its
      // eligibility is likewise just channelId, and re-rendering would
      // reset whichever platform the person currently has selected).

      liveBtn.textContent = data.program_count != null ? data.program_count + ' ' + (data.program_count > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular')) : t('ch_refreshed');
      setTimeout(() => {
        liveBtn.textContent = originalText;
        liveBtn.disabled = false;
      }, 3000);
      return;
    }
    btn.textContent = t('severity_error');
  } catch {
    btn.textContent = t('ch_network_error');
  }
  setTimeout(() => {
    btn.textContent = originalText;
    btn.disabled = false;
  }, 3000);
}

function initAnalyseRefreshButton(channelId) {
  const btn = document.getElementById('analyseRefreshBtn');
  if (!btn || !channelId) return;
  btn.addEventListener('click', () => refreshChannel(channelId, btn));
}

// Cédric, 2026-09-25: "on n'a pas de bouton pour faire une suppression
// de chaine. ajoutes en un accessible unqiuement a un compte admin" —
// wires the header's own delete button (renderAnalyseChannelHeader,
// already master-only there) to the existing DELETE /sources/:id route
// (deleteSourceAndAllData, models/sources.js — already the real,
// full-inventory deletion, not just the memorized-channel KV record).
// Reuses the exact same confirmation copy as the Check tab's own
// #deleteSourceBtn (client/sources.js) — one real "this is permanent"
// message, not two different-sounding ones for the same action.
async function deleteChannelFromAnalyse(channelUuid, name, btn) {
  if (!confirm(t('src_confirm_delete_prefix') + (name || '') + t('src_confirm_delete_suffix'))) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = t('ch_deleting_channel');
  try {
    const res = await fetch('/sources/' + channelUuid, { method: 'DELETE', headers: authHeaders() });
    if (!res.ok) {
      btn.textContent = t('ch_delete_channel_error');
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 3000);
      return;
    }
    // The channel is genuinely gone — leaving its header/timeline/DNA
    // on screen would show stale data for something that no longer
    // exists. Reset Analyse back to its own empty state (same markup
    // tab-analyse.js's #analyseEmpty already uses when nothing is
    // selected yet) and drop the now-active row highlight, then
    // refresh the picker/sidebar (loadSources -> renderChannelGrid) so
    // it disappears from there too, without a full page reload.
    markActiveChannelRow(null);
    $('analyseHeaderWrap').innerHTML = '';
    $('analyseResults').innerHTML = '';
    $('analyseResults').classList.add('hidden');
    $('analyseEmpty').classList.remove('hidden');
    await loadSources();
  } catch {
    btn.textContent = t('ch_network_error');
    setTimeout(() => {
      btn.textContent = originalText;
      btn.disabled = false;
    }, 3000);
  }
}

function initAnalyseDeleteChannelButton(channelUuid, name) {
  const btn = document.getElementById('analyseDeleteChannelBtn');
  if (!btn || !channelUuid) return;
  btn.addEventListener('click', () => deleteChannelFromAnalyse(channelUuid, name, btn));
}

function fmtIsoUtc(iso) {
  if (!iso) return null;
  return tzDateTimeLabel(iso);
}

// Pre-fills the Check tab's form to match the channel just picked —
// so if the person switches there, the source is already selected and
// ready to re-run, no retyping. Reuses the exact same wiring a manual
// dropdown selection triggers (updateSourceFieldsVisibility, defined
// in sources.js).
function selectSourceInCheckForm(source) {
  $('epgSourceSelect').value = source.url;
  $('epgUrl').value = source.url;
  $('epgRaw').value = '';
  updateSourceFieldsVisibility();

  // Also populates the read-only panel — regardless of which of the
  // two cards is actually visible for this session (see auth.js's
  // canAddChannels toggle), so a restricted "reader" who lands here
  // via the memorized-channels grid sees their channel's URL and can
  // click "Analyser" without needing edit rights on anything.
  const readOnlyUrl = $('checkReadOnlyUrl');
  const readOnlyBtn = $('checkReadOnlyRunBtn');
  if (readOnlyUrl) readOnlyUrl.textContent = source.url;
  if (readOnlyBtn) readOnlyBtn.disabled = false;
}

// Clears the Check tab back to a blank "new channel" state — used by
// the "+" tile below. Without this, clicking "+" only switched tabs
// (activateTab('check')) and left whatever a PREVIOUS channel's
// selection/results were still showing, which read as the button
// "doing nothing" since the form looked unchanged.
function resetCheckForm() {
  $('epgSourceSelect').value = '';
  $('epgUrl').value = '';
  $('epgRaw').value = '';
  $('statusLine').textContent = '';
  $('statusLine').className = 'status-line';
  $('results').classList.add('hidden');
  $('results').innerHTML = '';
  $('checkD1Preview').classList.add('hidden');
  $('checkD1Preview').innerHTML = '';
  updateSourceFieldsVisibility();
}

// A lightweight D1-only summary for the Check tab — deliberately NOT a
// full Doctor report (that needs an actual fresh parse: XML validity,
// gaps/overlaps, per-field completeness — none of which D1 stores).
// Just enough from what's already recorded to answer "do I even need
// to re-check this right now" before spending a fetch+parse on it.
// Reuses /channel-history (already returns has_error per program,
// see migrations/0003_error_flag.sql) rather than a new route.
async function loadCheckD1Preview(source) {
  const container = document.getElementById('checkD1Preview');
  if (!container || !source.channelId) return;

  container.classList.remove('hidden');
  container.innerHTML = '<div class="card"><div class="empty">' + esc(t('ch_loading_preview')) + '</div></div>';

  try {
    const now = Date.now();
    const sinceIso = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const untilIso = new Date(now + 24 * 60 * 60 * 1000).toISOString();
    const res = await fetch(
      '/channel-history?channel_id=' + encodeURIComponent(source.channelId) + '&since=' + encodeURIComponent(sinceIso) + '&until=' + encodeURIComponent(untilIso),
      { headers: authHeaders() }
    );
    if (!res.ok) {
      container.innerHTML = '';
      container.classList.add('hidden');
      return;
    }
    const { programs } = await res.json();
    const known = (programs || []).filter((p) => p.has_error != null);
    const cleanPct = known.length ? Math.round(((known.length - known.filter((p) => p.has_error).length) / known.length) * 1000) / 10 : null;

    let html = '<div class="card">';
    html += '<div class="widget-header"><h3 style="margin:0;">' + esc(t('ch_d1_preview_title')) + '</h3>' + infoIcon(t('ch_d1_preview_tooltip')) + '</div>';
    html += '<p class="hint" style="margin-bottom:10px;">' + t('ch_d1_preview_hint') + '</p>';
    html += '<div class="kpi-row">';
    html += kpiCard(t('ch_last_check'), source.lastCheckedAt ? fmtIsoUtc(source.lastCheckedAt) : '\u2014', '', t('ch_last_check_tooltip'));
    html += kpiCard(t('ch_stored_programmes'), programs.length, t('ch_stored_programmes_foot'), t('ch_stored_programmes_tooltip'));
    html += kpiCard(
      t('ch_known_quality'),
      cleanPct != null ? cleanPct + '%' : '\u2014',
      cleanPct != null ? t('ch_known_quality_foot_prefix') + known.length + t('ch_known_quality_foot_suffix') : t('ch_known_quality_foot_unknown'),
      t('ch_known_quality_tooltip')
    );
    html += '</div>';
    html += '</div>';
    container.innerHTML = html;
  } catch {
    container.innerHTML = '';
    container.classList.add('hidden');
  }
}

// Updates ONLY the "EPG disponible jusqu'au" line (a stable-id div
// inside the header, see renderAnalyseChannelHeader above) — never
// touches the rest of the header's innerHTML, most importantly the
// video player, which would lose its playback state (and briefly
// flash/reload) if its DOM node were ever recreated out from under
// it. Safe to call with a falsy value too (clears the line back to
// empty, same as the initial render would for an unknown date).
function patchLatestEpgDateLine(latestEpgDate, channelId) {
  const el = document.getElementById('analyseChannelLatestEpg');
  if (el) el.innerHTML = formatLatestEpgDateLine(latestEpgDate);
  if (channelId) noteLatestEpgDate(channelId, latestEpgDate);
}

// Fire-and-forget — Cédric's explicit request: this line should show
// up permanently, not only right after a live check or a refresh
// (which already knew the date directly from their own response,
// with no extra request needed). Picking a channel from the
// memorized-channels grid never re-checks the feed, so this is the
// one path that previously left the line simply absent. A dedicated,
// deliberately tiny route (GET /channel-latest-epg-date,
// routes/programs.js — a single MAX(end_at) query for ONE channel)
// rather than enriching every channel returned by GET /sources, which
// would multiply this query across however many channels are
// memorized on every single grid load — working directly against the
// CPU-budget reduction just applied to the cron (1.7.37). Never
// awaited by its caller: the header renders immediately without this
// line, then it fills in a moment later once the request resolves.
async function fetchAndPatchLatestEpgDate(channelId) {
  if (!channelId) return;
  try {
    const res = await fetch('/channel-latest-epg-date?channel_id=' + encodeURIComponent(channelId), { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    patchLatestEpgDateLine(data.latest_epg_date, channelId);
  } catch {
    // best-effort — the line simply stays absent rather than erroring visibly
  }
}

// Cédric, 2026-08-25 : "chaque ligne etant clickable pour ainsi
// choisir quelle chaine visualiser [...] pour la chaine selectionnée,
// fait une ligne 'jaune or' horizontale basse pour la marque." Suit
// la ligne actuellement marquée dans le bandeau — jamais utilisé pour
// la grille classique, qui n'a pas cette notion (cliquer une tuile
// navigue directement, rien à garder "actif" dans la grille
// elle-même).
let currentChannelSourceId = null;

function markActiveChannelRow(sourceId) {
  currentChannelSourceId = sourceId;
  try { if (sourceId) localStorage.setItem('es_last_channel', sourceId); } catch (e) { /* stockage indisponible */ }
  const list = document.getElementById('channelSidebarList');
  // Defensive on purpose, not just for tests — this runs on every
  // single channel selection (loadChannelAnalyse) regardless of
  // whether the sidebar is even the active picker right now (≤3
  // memorized channels never renders #channelSidebarList at all).
  if (!list || typeof list.querySelectorAll !== 'function') return;
  list.querySelectorAll('.channel-row').forEach((row) => {
    row.classList.toggle('active', row.dataset.sourceId === sourceId);
  });
}

async function loadChannelAnalyse(source) {
  activateTab('analyse');
  $('analyseEmpty').classList.add('hidden');
  markActiveChannelRow(source.id);

  const headerHtml = renderAnalyseChannelHeader(source.channelId, source.name, source.provider, source.logoUrl, null, source.playerUrl, source.id, undefined, source.hasErrors, source.errorSummary);
  const headerWrapEl = $('analyseHeaderWrap');
  if (headerWrapEl) headerWrapEl.innerHTML = headerHtml;
  fetchAndPatchLatestEpgDate(source.channelId);

  const analyseHtml = renderTimeline([], source.channelId) + renderHeatmap(source.channelId) + renderDna(null, source.channelId, false);
  $('analyseResults').innerHTML = analyseHtml;
  $('analyseResults').classList.remove('hidden');

  // Le lecteur d'abord, isolé : une erreur dans la frise, la vue semaine, la heatmap ou le DNA (donnée
  // inattendue, réseau) ne doit jamais empêcher le lecteur de s'afficher (il était construit en dernier).
  try { initAnalyseVideoPlayer(source.playerUrl); } catch (e) { console.error('player init failed', e); }
  initAnalyseRefreshButton(source.channelId);
  initAnalyseDeleteChannelButton(source.id, source.name);
  try { await initTimeline([], source.channelId, []); } catch (e) { console.error('timeline init failed', e); }
  try { initWeekView(source.channelId); } catch (e) { console.error('week view init failed', e); }
  try { initHeatmap(source.channelId); } catch (e) { console.error('heatmap init failed', e); }
  try { initDna(source.channelId, null, false); } catch (e) { console.error('dna init failed', e); }
  refreshAdsTab(source.channelId, source.provider, source.format);
  refreshContentTab(source.channelId);
  refreshStreamTab(source.channelId);
  refreshMonetizationTab(source.channelId);

  // Also fill in the Check tab in the background — see
  // selectSourceInCheckForm/loadCheckD1Preview above — so it's ready
  // whether or not the person switches there.
  selectSourceInCheckForm(source);
  loadCheckD1Preview(source);
}

// Relative "how long ago" for the channel tile tooltip — answers
// "has this been refreshed since I deployed a fix" at a glance
// without needing to open each channel or hit /sources by hand.
// Fed by lastCheckedAt, which a manual check and the cron
// auto-refresh both update identically (see upsertSource in
// models/sources.js) — no way to tell WHICH one touched it last, but
// that's fine for this purpose: either one means the data is current.
function fmtRelativeSince(iso) {
  if (!iso) return t('ch_never_checked');
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return t('ch_never_checked');
  const mins = Math.round(ms / 60000);
  if (mins < 1) return t('ch_just_now');
  if (mins < 60) return t('ch_ago_minutes').replace('{n}', mins);
  const hours = Math.round(mins / 60);
  if (hours < 24) return t('ch_ago_hours').replace('{n}', hours);
  const days = Math.round(hours / 24);
  return t('ch_ago_days').replace('{n}', days);
}

// Cédric, 2026-08-26 : "ajouter un barre vertiacale gauche de
// bordure pour chaque cellule dont la date de refresh est superieure
// à 1J, couleur: orange." Seuil déjà établi par fmtRelativeSince
// juste au-dessus (24h — le même calcul y bascule déjà "il y a Nh"
// en "il y a Nj") — pas un nouveau seuil inventé séparément. Une
// chaîne jamais vérifiée (lastCheckedAt null/invalide) compte aussi
// comme "plus de 1 jour" — c'est encore plus vrai qu'une chaîne
// vérifiée hier, pas une exception à traiter à part.
function isChannelStale(iso) {
  if (!iso) return true;
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms)) return true;
  return ms > 24 * 60 * 60 * 1000;
}

// Cédric, 2026-09-03 : "je voudrais pouvoir etre alerté quand une
// EPG à moins d'une journée de data dans le futur." Same 24h
// threshold as the server-side alert email (lib/epg-runway-alert.js,
// EPG_RUNWAY_ALERT_HOURS) — one number, not two that could silently
// drift apart. Deliberately a DIFFERENT signal from isChannelStale
// right above: that one tracks when the feed was last FETCHED
// (lastCheckedAt), this one tracks how far into the FUTURE the
// feed's own program data currently reaches (latest_epg_date) — a
// channel checked every hour can still be genuinely running low on
// forward coverage if its provider just isn't publishing far enough
// ahead. No data at all counts as low too, not a separate case.
function isEpgRunwayLow(latestEpgDateIso) {
  if (!latestEpgDateIso) return true;
  const ms = Date.parse(latestEpgDateIso) - Date.now();
  if (Number.isNaN(ms)) return true;
  return ms < 24 * 60 * 60 * 1000;
}

function renderChannelGrid(sources) {
  const sidebar = document.getElementById('channelSidebar');
  const withChannel = (sources || []).filter((s) => s.channelId);
  // Depuis 1.10.2 le bandeau vertical est TOUJOURS le sélecteur de
  // chaîne (Cédric, 2026-10-20 : barre verticale des chaînes, puis
  // barre verticale des onglets) — il porte aussi le lecteur simple,
  // qui doit rester visible même avec une ou deux chaînes. L'ancienne
  // grille de tuiles (≤ 3 chaînes) a disparu ; le nom de cette
  // fonction est conservé, ses appelants (loadSources, etc.) n'ont pas
  // changé.
  if (sidebar && sidebar.classList && typeof sidebar.classList.remove === 'function') sidebar.classList.remove('hidden');
  renderChannelSidebar(withChannel);
  // Une seule chaîne (Cédric, 2026-10-21) : plus de colonne des chaînes,
  // le lecteur simple et les vumètres se rangent sous la barre d'icônes.
  const single = withChannel.length === 1;
  const layout = document.getElementById('appLayout');
  if (layout && layout.classList) {
    if (single && typeof layout.classList.add === 'function') layout.classList.add('single-channel');
    else if (!single && typeof layout.classList.remove === 'function') layout.classList.remove('single-channel');
  }
  placeSimplePlayer(single);
  // Connexion sans chaîne ouverte : le lecteur de prévisualisation ne restait vide (donc masqué) qu'après un clic.
  // On y met le flux de la dernière chaîne ouverte (sinon la première qui en a un), sans ouvrir son analyse.
  if (currentChannelSourceId == null && !analyseVideoPlayer) {
    let lastId = null;
    try { lastId = localStorage.getItem('es_last_channel'); } catch (e) { /* ignore */ }
    const pick = withChannel.find((s) => s.id === lastId && s.playerUrl) || withChannel.find((s) => s.playerUrl);
    if (pick) { try { initAnalyseVideoPlayer(pick.playerUrl); resizeSimplePlayer(); } catch (e) { console.error('preview player init failed', e); } }
  }
  // Sans colonne, plus aucun moyen de cliquer la chaîne : elle est
  // chargée d'office, une seule fois (pas à chaque rafraîchissement).
  if (single && currentChannelSourceId == null) {
    try { Promise.resolve(loadChannelAnalyse(withChannel[0])).catch(() => {}); } catch (e) { /* ignore */ }
  }
  if (typeof fitChannelSidebar === 'function') fitChannelSidebar();
}

// Le lecteur simple vit dans le bandeau des chaînes, ou dans la colonne
// de la barre d'icônes quand il n'y a qu'une chaîne. Le même élément est
// déplacé (la lecture en cours n'est pas coupée), puis redimensionné.
// Cadran numérique au-dessus du lecteur (Cédric, 2026-11-12) : chiffres à segments, centré sur la largeur
// de la colonne des chaînes, avec le sélecteur de fuseau (UTC, local, puis les autres). Le fuseau choisi
// règle l'affichage des heures de toute l'application (rechargement de la page au changement).
const CLOCK_SEGMENTS = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
const CLOCK_SEG_POINTS = {
  a: '3,2 5,0 15,0 17,2 15,4 5,4', g: '3,18 5,16 15,16 17,18 15,20 5,20', d: '3,34 5,32 15,32 17,34 15,36 5,36',
  f: '2,3 4,5 4,15 2,17 0,15 0,5', b: '18,3 20,5 20,15 18,17 16,15 16,5',
  e: '2,19 4,21 4,31 2,33 0,31 0,21', c: '18,19 20,21 20,31 18,33 16,31 16,21',
};
function clockDigitSvg(d) {
  const on = CLOCK_SEGMENTS[d] || '';
  let polys = '';
  for (const k of on) polys += '<polygon points="' + CLOCK_SEG_POINTS[k] + '"/>';
  return '<svg class="clock-digit" viewBox="-1 0 22 36" aria-hidden="true"><g fill="currentColor">' + polys + '</g></svg>';
}
const CLOCK_COLON_SVG = '<svg class="clock-colon" viewBox="0 0 6 36" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="11" r="2"/><circle cx="3" cy="25" r="2"/></g></svg>';
function tickSidebarClock() {
  const el = document.getElementById('clockDigits');
  if (!el) return;
  const now = Date.now();
  const hms = tzHMS(now);
  el.innerHTML = hms.split('').map((c) => (c === ':' ? CLOCK_COLON_SVG : clockDigitSvg(c))).join('');
  el.setAttribute('aria-label', hms + ' ' + tzLabel(now));
}
function initClockZoneSelect() {
  const sel = document.getElementById('clockZone');
  if (!sel) return;
  let zones = [];
  try { zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch (e) { zones = []; }
  if (!zones.length) zones = ['Europe/Paris', 'Europe/London', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Lisbon', 'Europe/Athens', 'Europe/Moscow', 'Africa/Casablanca', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'America/Sao_Paulo', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  zones = zones.filter((z) => z !== 'UTC' && z !== 'Etc/UTC');
  let browserZone = 'local';
  try { browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch (e) { /* ignore */ }
  sel.innerHTML = '<option value="utc">' + esc(t('clock_zone_utc')) + '</option>' +
    '<option value="local">' + esc(t('clock_zone_local')) + ' — ' + esc(browserZone) + '</option>' +
    '<optgroup label="' + esc(t('clock_zone_others')) + '">' + zones.map((z) => '<option value="' + esc(z) + '">' + esc(z) + '</option>').join('') + '</optgroup>';
  sel.value = CURRENT_TZ;
  if (sel.value !== CURRENT_TZ) sel.value = 'utc';
  sel.addEventListener('change', () => {
    setTzMode(sel.value);
    location.reload();
  });
}
tickSidebarClock();
initClockZoneSelect();
if (typeof setInterval === 'function') setInterval(() => { if (!document.hidden) tickSidebarClock(); }, 1000);

function placeSimplePlayer(single) {
  const slot = document.getElementById('simplePlayerSlot');
  const rail = document.getElementById('railCol');
  const side = document.getElementById('channelSidebar');
  if (!slot || !rail || !side || typeof rail.appendChild !== 'function' || typeof side.appendChild !== 'function') return;
  const target = single ? rail : side;
  const clock = document.getElementById('sidebarClock');
  if (slot.parentNode !== target) {
    if (clock) target.appendChild(clock);
    target.appendChild(slot);
  }
  resizeSimplePlayer();
}

function resizeSimplePlayer() {
  const wrap = document.getElementById('channelPlayerWrap');
  if (!analyseVideoPlayer || !wrap || typeof wrap.getBoundingClientRect !== 'function') return;
  wrap.style.width = '';
  wrap.style.height = '';
  const w = Math.round(wrap.getBoundingClientRect().width);
  if (!(w > 0)) return;
  const h = Math.round((w * 9) / 16);
  wrap.style.width = w + 'px';
  wrap.style.height = h + 'px';
  try { analyseVideoPlayer.width(w); analyseVideoPlayer.height(h); } catch (e) { /* ignore */ }
}

// Favoris (Cédric, 2026-10-20) : étoile à 5 branches dans chaque ligne
// du bandeau ; une chaîne favorite est toujours listée en haut. Stockage
// par navigateur (localStorage), ids de sources. Toujours en try/catch :
// le stockage peut être indisponible (navigation privée, tests).
const FAVORITE_CHANNELS_KEY = 'es_epg_favorite_channels';
let latestEpgDatesCache = {};
let latestEpgDatesCacheAt = 0;

// Cédric, 2026-11-24 : "la date affichée dans la barre de navigation,
// pour chaque chaîne, ne correspond pas au dernier event réellement
// décrit dans l'EPG (tv78 : 24/11 en rouge alors que la vue
// hebdomadaire est complète jusqu'au 25)". Cause : ce cache n'était
// rempli qu'une fois et jamais invalidé — après un Refresh, un check
// ou la simple ouverture de la chaîne, le cartouche Analyse recevait
// la date fraîche du serveur mais la ligne du bandeau gardait l'ancienne.
// Toute date fraîche reçue (check, refresh, ouverture) passe désormais
// ici : le cache est mis à jour et la ligne du bandeau repeinte.
function noteLatestEpgDate(channelId, iso) {
  if (!channelId) return;
  latestEpgDatesCache[channelId] = iso || null;
  const list = document.getElementById('channelSidebarList');
  if (list && typeof list.querySelectorAll === 'function' && typeof applyLatestEpgDates === 'function') applyLatestEpgDates(list);
}

function loadFavoriteChannelIds() {
  try {
    const raw = localStorage.getItem(FAVORITE_CHANNELS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch (e) { return []; }
}

function saveFavoriteChannelIds(ids) {
  try { localStorage.setItem(FAVORITE_CHANNELS_KEY, JSON.stringify(ids)); } catch (e) { /* ignore */ }
}

function toggleFavoriteChannel(sourceId) {
  const ids = loadFavoriteChannelIds();
  const i = ids.indexOf(sourceId);
  if (i >= 0) ids.splice(i, 1); else ids.push(sourceId);
  saveFavoriteChannelIds(ids);
  return i < 0;
}

// Favorites first, original order preserved inside each group.
function orderChannelsWithFavorites(list, favIds) {
  const favs = list.filter((s) => favIds.indexOf(s.id) >= 0);
  const rest = list.filter((s) => favIds.indexOf(s.id) < 0);
  return favs.concat(rest);
}

function favStar(sourceId, favIds) {
  const on = favIds.indexOf(sourceId) >= 0;
  const label = t(on ? 'ch_fav_remove' : 'ch_fav_add');
  return '<span class="channel-fav' + (on ? ' on' : '') + '" role="button" tabindex="0" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" data-fav-id="' + esc(sourceId) + '">' + FAV_STAR_SVG + '</span>';
}

const FAV_STAR_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" stroke-width="1.6" stroke-linejoin="round"/></svg>';

// Bandeau latéral fixe — rendu une seule fois par vrai chargement de
// GET /sources (comme la grille elle-même) ; le marquage de la ligne
// active ensuite (markActiveChannelRow, plus haut) ne reconstruit
// jamais cette liste, juste une classe CSS ajoutée/retirée — pas de
// vrai re-rendu à chaque sélection.
// Filtre par plateforme de distribution (Cédric, 2026-11-12). '' = toutes ;
// '__none__' = chaînes sans plateforme renseignée. Mémorisé par navigateur.
const PLATFORM_FILTER_KEY = 'es_epg_platform_filter';
const PLATFORM_FILTER_NONE = '__none__';
function loadPlatformFilter() {
  try { return localStorage.getItem(PLATFORM_FILTER_KEY) || ''; } catch (e) { return ''; }
}
function savePlatformFilter(v) {
  try { if (v) localStorage.setItem(PLATFORM_FILTER_KEY, v); else localStorage.removeItem(PLATFORM_FILTER_KEY); } catch (e) { /* best effort */ }
}
function channelMatchesPlatformFilter(s, filter) {
  const list = Array.isArray(s.distributionPlatforms) ? s.distributionPlatforms : [];
  if (!filter) return true;
  if (filter === PLATFORM_FILTER_NONE) return list.length === 0;
  return list.some((p) => String(p).toLowerCase() === filter.toLowerCase());
}
// Remplit le sélecteur (visible seulement si au moins une chaîne a une plateforme) et renvoie le filtre actif.
function syncPlatformFilterControl(allChannels) {
  const wrap = document.getElementById('channelPlatformFilterWrap');
  const sel = document.getElementById('channelPlatformFilter');
  if (!wrap || !sel) return '';
  const platforms = allDistributionPlatforms(allChannels);
  // Réservé aux administrateurs (Cédric, 2026-11-12) : les autres utilisateurs ne voient ni le sélecteur ni son effet.
  if (!IS_ADMIN || !platforms.length) {
    wrap.classList.add('hidden');
    return '';
  }
  let filter = loadPlatformFilter();
  const valid = filter === '' || filter === PLATFORM_FILTER_NONE || platforms.some((p) => p.toLowerCase() === filter.toLowerCase());
  if (!valid) { filter = ''; savePlatformFilter(''); }
  sel.innerHTML = '<option value="">' + esc(t('platform_filter_all')) + '</option>' +
    platforms.map((p) => '<option value="' + esc(p) + '">' + esc(p) + '</option>').join('') +
    '<option value="' + PLATFORM_FILTER_NONE + '">' + esc(t('platform_filter_none')) + '</option>';
  sel.value = filter;
  wrap.classList.remove('hidden');
  return filter;
}

function renderChannelSidebar(withChannelAll) {
  const list = document.getElementById('channelSidebarList');
  if (!list) return;
  const platformFilter = syncPlatformFilterControl(withChannelAll);
  const withChannelRaw = (withChannelAll || []).filter((s) => channelMatchesPlatformFilter(s, platformFilter));
  const favIds = loadFavoriteChannelIds();
  const withChannel = orderChannelsWithFavorites(withChannelRaw, favIds);

  const countEl = document.getElementById('channelSidebarCount');
  if (countEl) countEl.textContent = withChannel.length > 10 ? ' (' + withChannel.length + ')' : '';

  const emptyHint = withChannel.length ? '' : '<p class="hint channel-sidebar-empty">' + (platformFilter ? t('platform_filter_empty') : CAN_ADD_CHANNELS ? t('ch_no_memorized_channel_editable') : t('ch_no_memorized_channel_readonly')) + '</p>';
  list.innerHTML = emptyHint + withChannel.map((s) => {
    const errorDot = s.hasErrors ? '<span class="channel-row-error-dot" title="' + esc(errorTooltip(s.errorSummary)) + '"></span>' : '';
    const staleClass = isChannelStale(s.lastCheckedAt) ? ' stale' : '';
    return '<button type="button" class="channel-row' + staleClass + '" data-source-id="' + esc(s.id) + '" data-channel-id="' + esc(s.channelId) + '">' +
      '<span class="channel-row-logo">' + (s.logoUrl ? '<img src="' + esc(s.logoUrl) + '" alt="" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</span>' +
      '<span class="channel-row-top">' +
        favStar(s.id, favIds) +
        '<span class="channel-row-checked">' + errorDot + esc(fmtRelativeSince(s.lastCheckedAt)) + '</span>' +
      '</span>' +
      '<span class="channel-row-bottom">' +
        '<span class="channel-row-name">' + esc(s.name) + '</span>' +
        '<span class="channel-row-epg-max" data-epg-max-for="' + esc(s.channelId) + '">\u2026</span>' +
      '</span>' +
    '</button>';
  }).join('') + (CAN_ADD_CHANNELS ? '<button type="button" class="channel-add-row" id="channelAddRow">+ ' + esc(t('ch_new_channel')) + '</button>' : '');

  const addRow = document.getElementById('channelAddRow');
  if (addRow) addRow.addEventListener('click', () => { resetCheckForm(); activateTab('check'); });

  list.querySelectorAll('.channel-row[data-source-id]').forEach((row) => {
    row.addEventListener('click', (ev) => {
      if (ev && ev.target && ev.target.closest && ev.target.closest('.channel-fav')) return;
      const source = withChannel.find((s) => s.id === row.dataset.sourceId);
      if (source) loadChannelAnalyse(source);
    });
  });
  list.querySelectorAll('.channel-fav[data-fav-id]').forEach((star) => {
    const toggle = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      toggleFavoriteChannel(star.dataset.favId);
      renderChannelSidebar(withChannelAll);
    };
    star.addEventListener('click', toggle);
    star.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') toggle(ev);
    });
  });
  const filterSel = document.getElementById('channelPlatformFilter');
  if (filterSel && !filterSel.dataset.bound) {
    filterSel.dataset.bound = '1';
    filterSel.addEventListener('change', () => {
      savePlatformFilter(filterSel.value);
      renderChannelSidebar(window.__channelSidebarAll || []);
    });
  }
  window.__channelSidebarAll = withChannelAll;
  markActiveChannelRow(currentChannelSourceId);
  applyLatestEpgDates(list);

  // Cédric, 2026-08-25 : "en dessous de last update la date max
  // d'EPG" — pour CHAQUE ligne, pas seulement celle sélectionnée. Un
  // vrai appel batch (POST /channels-latest-epg-dates,
  // getLatestEpgDatesBatch côté serveur — une seule requête D1
  // GROUP BY pour toute la liste) plutôt qu'un fetch par chaîne, qui
  // multiplierait le coût D1 par le nombre de chaînes mémorisées à
  // chaque chargement du bandeau — exactement ce que
  // GET /channel-latest-epg-date avait déjà pris soin d'éviter pour
  // le cas à une seule chaîne. Fire-and-forget, jamais bloquant :
  // chaque cellule affiche "…" jusqu'à résolution, puis se remplit —
  // même posture que fetchAndPatchLatestEpgDate pour la vue Analyse.
  const channelIds = [...new Set(withChannel.map((s) => s.channelId).filter(Boolean))];
  // Re-rendu déclenché par une étoile : les dates sont déjà en cache,
  // pas de nouvel appel batch.
  // Cache périmé au bout de 2 min : une chaîne rafraîchie par le cron
  // ou par un autre onglet ne doit pas garder indéfiniment sa vieille date.
  const cacheStale = Date.now() - latestEpgDatesCacheAt > 120000;
  const missing = channelIds.filter((id) => cacheStale || !(id in latestEpgDatesCache));
  if (missing.length) {
    fetch('/channels-latest-epg-dates', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({ channel_ids: channelIds }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const dates = data.latest_epg_dates || {};
        channelIds.forEach((id) => { latestEpgDatesCache[id] = dates[id] || null; });
        latestEpgDatesCacheAt = Date.now();
        applyLatestEpgDates(list);
      })
      .catch(() => {
        list.querySelectorAll('[data-epg-max-for]').forEach((el) => { el.textContent = '\u2014'; });
      });
  }
}

// Remplit les cellules "date max d'EPG" depuis le cache (les cellules
// dont l'id n'est pas encore en cache gardent leur "…").
function applyLatestEpgDates(list) {
  list.querySelectorAll('[data-epg-max-for]').forEach((el) => {
    const id = el.dataset.epgMaxFor;
    if (!(id in latestEpgDatesCache)) return;
    const iso = latestEpgDatesCache[id];
    el.textContent = iso ? fmtShortDate(iso) : '\u2014';
    const isLow = isEpgRunwayLow(iso);
    el.classList.toggle('epg-low-runway', isLow);
    el.title = isLow ? t('ch_epg_low_runway_title') : '';
  });
}

// Format court, même convention que formatLatestEpgDateLine
// (client/channels.js) pour la même donnée dans le cartouche Analyse,
// juste sans l'année (espace réduit dans le bandeau) — même bascule
// selon la langue via formatLocalizedShortDate (utils.js), voir son
// propre en-tête (Cédric, 2026-09-25).
function fmtShortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '\u2014';
  return formatLocalizedShortDate(d);
}
`;
