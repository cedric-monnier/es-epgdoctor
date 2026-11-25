// tab-stream.js — Stream tab: real playback measurement of the
// channel's own player_url (sources table). Three sub-tabs:
//   Lecteur & QoE   — player, quality indicators, bitrate/buffer charts,
//                     network/tracks/manifest/device/log inspector
//   SCTE            — SCTE-35 markers vs calendar (Frise); loudness sits in Lecteur & QoE
//   Historique      — recommendations, trends, past sessions
// Hidden until a channel with a player_url is loaded (refreshStreamTab,
// client/stream-view.js). The former static HLS analysis was removed
// in 1.9.108.

export const TAB_STREAM = `<div class="tab-panel" id="tab-stream">
      <div class="card">
        <div class="widget-header">
          <h2 style="margin:0;" data-i18n="stream_tab_title">Stream</h2>
          <div class="view-toggle" id="streamSubTabs">
            <button type="button" class="view-toggle-btn active" data-stream-sub="player" data-i18n="stream_sub_player">Lecteur &amp; QoE</button>
            <button type="button" class="view-toggle-btn" data-stream-sub="scte" data-i18n="stream_sub_scte">SCTE</button>
            <button type="button" class="view-toggle-btn" data-stream-sub="history" data-i18n="stream_sub_history">Historique</button>
          </div>
        </div>
      </div>
      <div class="card splayer-card">
        <div class="splayer-bar">
          <button type="button" class="btn btn-primary" id="splayerStartBtn" data-i18n="splayer_start_btn">Lancer la lecture</button>
          <button type="button" class="btn btn-primary hidden" id="splayerStopBtn" data-i18n="splayer_stop_btn">Terminer et enregistrer</button>
          <button type="button" class="btn btn-ghost hidden" id="splayerAbortBtn" data-i18n="splayer_abort_btn">Abandonner</button>
          <span id="splayerSessionLabel" class="splayer-session-label hidden"></span>
          <span id="splayerMeta" class="splayer-meta"></span>
          <span id="splayerStatus" class="status-line"></span>
          <label class="splayer-quality"><span data-i18n="splayer_quality">Qualité</span>
            <select id="splayerQuality" disabled><option value="auto">Auto</option></select>
          </label>
        </div>
        <div id="splayerBox" class="splayer-box">
          <video id="splayerVideo" playsinline style="width:100%; max-height:420px; background:#000; display:block;"></video>
          <div class="splayer-controls">
            <button type="button" class="icon-btn" id="splayerPlayBtn" data-i18n-title="splayer_btn_play">&#9654;</button>
            <button type="button" class="icon-btn" id="splayerMuteBtn" data-i18n-title="splayer_btn_mute">&#128266;</button>
            <span id="splayerTimeLabel" class="splayer-time"></span>
            <button type="button" class="icon-btn" id="splayerFsBtn" data-i18n-title="splayer_btn_fullscreen" style="margin-left:auto;">&#9974;</button>
          </div>
        </div>
      </div>
      <div id="streamPlayerPane">
        <div class="kpi-row" id="splayerKpis"></div>
        <div class="card">
          <h3 style="margin:0 0 8px;" data-i18n="splayer_chart_title">Débit et tampon sur la session</h3>
          <div id="splayerCharts"></div>
        </div>
        <div class="card">
          <div class="widget-header" id="splayerLoudHead"></div>
          <div class="kpi-row" id="splayerLoudKpis"></div>
          <div id="splayerLoudChart"></div>
        </div>
        <div class="card">
          <div class="view-toggle" id="splayerBottomTabs">
            <button type="button" class="view-toggle-btn active" data-splayer-bt="overview" data-i18n="splayer_bt_overview">Vue d&rsquo;ensemble</button>
            <button type="button" class="view-toggle-btn" data-splayer-bt="tracks" data-i18n="splayer_bt_tracks">Pistes</button>
            <button type="button" class="view-toggle-btn" data-splayer-bt="network" data-i18n="splayer_bt_network">Réseau</button>
            <button type="button" class="view-toggle-btn" data-splayer-bt="manifest" data-i18n="splayer_bt_manifest">Manifest</button>
            <button type="button" class="view-toggle-btn" data-splayer-bt="device" data-i18n="splayer_bt_device">Appareil</button>
            <button type="button" class="view-toggle-btn" data-splayer-bt="log" data-i18n="splayer_bt_log">Journal</button>
          </div>
          <div id="splayerBottomBody" class="splayer-bottom-body"></div>
        </div>
      </div>
      <div id="streamScteLoudPane" class="hidden">
        <div class="card">
          <div class="widget-header">
            <h3 style="margin:0;" data-i18n="splayer_frise_title">Frise des coupures</h3>
            <div class="splayer-frise-nav" id="splayerFriseNav"></div>
          </div>
          <div id="splayerFrise"></div>
          <div id="splayerCalendar"></div>
        </div>
        <div class="card">
          <h3 style="margin:0 0 8px;" data-i18n="splayer_scte_title">Marqueurs SCTE-35 vus dans le flux</h3>
          <div id="splayerScte"></div>
        </div>
        <div class="card">
          <details>
            <summary style="cursor:pointer;font-weight:600;" data-i18n="splayer_scte_dec_title">D\u00e9codeur SCTE-35 manuel</summary>
            <p class="muted" style="margin:8px 0;" data-i18n="splayer_scte_dec_hint">Collez une section SCTE-35 en hexad\u00e9cimal (0xFC30...) ou en base64 (/DAl...).</p>
            <textarea id="splayerScteDecInput" rows="3" spellcheck="false" style="width:100%;font-family:monospace;font-size:12px;"></textarea>
            <div style="margin-top:8px;"><button type="button" class="btn btn-ghost" id="splayerScteDecBtn" data-i18n="splayer_scte_dec_btn">D\u00e9coder</button></div>
            <div id="splayerScteDecOut" style="margin-top:8px;"></div>
          </details>
        </div>
      </div>
      <div id="streamHistoryPane" class="hidden">
        <div id="splayerHistory"></div>
      </div>
    </div>`;
