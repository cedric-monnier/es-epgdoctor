// shell.js — the static page scaffolding: <head>, header, login gate,
// tabs nav bar, footer. Tab CONTENT lives in markup/tab-*.js instead —
// this file is what stays stable while new tabs get added over time.

import { VERSION } from '../../version.js';

export const HEAD = `<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta charset="UTF-8">
<link rel="manifest" href="/manifest.json">
<meta name="theme-color" content="#00114A">
<link rel="apple-touch-icon" href="/icons/icon-192.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="EPG Mastermind">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Europa Specials — EPG Mastermind</title>
<!-- video.js — simple channel-player in the Analyse header
     (client/channels.js's initAnalyseVideoPlayer). Loaded synchronously
     in <head>, not deferred: our own bundled script only runs once at
     the very end of <body>, so by the time initAnalyseVideoPlayer()
     could possibly be called, window.videojs is already guaranteed to
     exist (or the load genuinely failed, handled explicitly there —
     see the "video.js n'a pas pu être chargé" fallback). -->
<link href="https://cdnjs.cloudflare.com/ajax/libs/video.js/8.24.0/video-js.min.css" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/video.js/8.24.0/video.min.js"></script>
<!-- SheetJS (client/monetization-view.js) — parses an uploaded .xlsx
     monetization report into plain JSON rows entirely in the browser,
     which then get POSTed to /channel-monetization-import. Same
     "loaded synchronously in <head>, our own script runs at the very
     end of <body>" reasoning as video.js just above: window.XLSX is
     guaranteed to exist by the time the Monétisation tab's import
     button could possibly be clicked (or the load genuinely failed,
     handled explicitly there). Never parsed server-side: a Worker
     bundling a full xlsx-parsing library just for this one occasional
     import would be a heavy, permanent tax on every request for a
     feature used a few times a month at most. -->
<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>
<script>
  (function () {
    var saved = localStorage.getItem('es_shoppable_theme');
    var theme = saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  })();
</script>`;

export const HEADER = `<div class="platform-header">
  <div class="platform-header-inner">
    <img src="https://production.content.okast.tv/359f424f-5d1d-4053-9acd-ff5c4143d8fc/storefront_projects/db700d18-f639-404e-b72c-8f560a838ed6/logo_fr_2026.3.2_10.50.13/original.png" alt="Europa Specials" onerror="this.style.display='none'">
    <div class="platform-title">
      <span class="name">Europa Specials — EPG Mastermind</span>
      <span class="sub" data-i18n="tagline">Diagnostic & normalisation multi-format</span>
    </div>
    <div class="header-session-block">
      <span class="header-session-line" id="sessionLine"></span>
      <span class="header-presence hidden" id="headerPresence"></span>
      <span class="header-build">Build ${VERSION}</span>
    </div>
    <select class="locale-select" id="localeSelect" title="Français / English">
      <option value="fr">FR</option>
      <option value="en">EN</option>
    </select>
    <button class="theme-toggle" id="themeToggle" data-i18n-title="theme_toggle_title" title="Changer de thème">☀</button>
    <a class="theme-toggle" href="/help" target="_blank" rel="noopener" data-i18n-title="help_link_title" title="Comment ça marche">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 2-3 4"/><path d="M12 17h.01"/></svg>
    </a>
    <button class="theme-toggle" id="logoutBtn" data-i18n-title="logout_title" title="Se déconnecter">⏻</button>
  </div>
</div>`;

export const GATE = `<div class="gate" id="gate">
    <h2 data-i18n="gate_title">Accès</h2>
    <p data-i18n="gate_desc_password">Connecte-toi avec ton email et ton mot de passe.</p>
    <div class="gate-row gate-row-stacked" id="gateLoginForm">
      <input type="email" id="gateEmail" autocomplete="username" data-i18n-placeholder="gate_email_placeholder" placeholder="Email">
      <input type="password" id="gatePassword" autocomplete="current-password" data-i18n-placeholder="gate_password_placeholder" placeholder="Mot de passe">
      <button class="btn btn-gold" id="gateLoginSubmit" data-i18n="gate_submit">Entrer</button>
    </div>
    <div class="gate-row gate-row-stacked hidden" id="gateKeyForm">
      <input type="password" id="gateKey" data-i18n-placeholder="gate_key_placeholder" placeholder="Clé d'accès">
      <button class="btn btn-gold" id="gateSubmit" data-i18n="gate_submit">Entrer</button>
    </div>
    <button type="button" class="link-btn" id="gateToggleModeBtn" data-i18n="gate_toggle_to_key">Se connecter avec une clé</button>
  </div>
  <div class="gate hidden" id="passwordSetupGate">
    <h2 data-i18n="gate_setup_title">Choisir ton mot de passe</h2>
    <p data-i18n="gate_setup_desc">Choisis un mot de passe d'au moins 8 caractères.</p>
    <div class="gate-row gate-row-stacked">
      <input type="password" id="setupPassword" autocomplete="new-password" data-i18n-placeholder="gate_setup_password_placeholder" placeholder="Nouveau mot de passe">
      <input type="password" id="setupPasswordConfirm" autocomplete="new-password" data-i18n-placeholder="gate_setup_password_confirm_placeholder" placeholder="Confirmer le mot de passe">
      <button class="btn btn-gold" id="setupPasswordSubmit" data-i18n="gate_setup_submit">Valider</button>
    </div>
  </div>`;

// Bandeau latéral fixe — Cédric, 2026-08-25 : "construire un bloc
// séparé vertical, fixe." Depuis 1.10.2 c'est le SEUL sélecteur de
// chaîne (l'ancienne grille de tuiles, ≤ 3 chaînes, a disparu) et il
// porte en bas le lecteur simple (#simplePlayerSlot), visible quel que
// soit l'onglet. Rempli par client/channels.js (renderChannelGrid ->
// renderChannelSidebar).
export const CHANNEL_SIDEBAR = `<div class="channel-sidebar hidden" id="channelSidebar">
      <div class="channel-sidebar-head"><span data-i18n="channel_picker_title">Chaînes mémorisées</span><span id="channelSidebarCount"></span></div>
      <div class="channel-platform-filter hidden" id="channelPlatformFilterWrap"><select id="channelPlatformFilter" data-i18n-title="platform_filter_title" title="Filtrer par plateforme de distribution"></select></div>
      <div id="channelSidebarList" class="channel-sidebar-list"></div>
      <div id="sidebarClock" class="channel-sidebar-clock"><div class="clock-digits" id="clockDigits" aria-live="off"></div><select id="clockZone" class="clock-zone" data-i18n-title="clock_zone_title" title="Fuseau des heures affichées dans toute l'application"></select></div>
      <div id="simplePlayerSlot" class="channel-sidebar-player"></div>
    </div>`;

// Persistent channel header — sits at the top of the main column (right
// of the channels and tabs bars), so it stays visible no matter which tab is
// active (Check, Analyse, Content, Ads, Users). Previously lived
// INSIDE the Analyse tab's own #analyseResults, meaning switching to
// any other tab hid it entirely — moved here on Cédric's request so
// "which channel am I looking at" is always answerable at a glance.
// Populated by client/channels.js's renderAnalyseChannelHeader() from
// three call sites (a fresh live check, picking a memorized channel,
// and "Actualiser" refreshing the source record) — all three already
// write to id="analyseHeaderWrap" by convention; only WHERE that id
// lives in the page changed, not the write logic itself. Empty and
// invisible by construction until a channel is actually loaded — no
// separate hidden-class toggling needed, renderAnalyseChannelHeader()
// itself returns '' when there's nothing to show yet.
export const CHANNEL_HEADER_SLOT = `<div id="analyseHeaderWrap"></div>`;

// Barre verticale d'icônes, juste à droite du bandeau des chaînes
// (Cédric, 2026-10-20). Mêmes boutons .tab / data-tab qu'avant : tabs.js
// (activateTab) et la visibilité conditionnelle (classe hidden posée par
// auth.js) n'ont pas changé. Le libellé reste dans un <span data-i18n>
// pour que la traduction continue de s'appliquer, l'icône est décorative.
// New tab? Add its <button> here (data-tab must match the tab-panel id
// suffix used in markup/tab-*.js and the id="…TabBtn" convention if it
// needs conditional visibility like Users does).
const ICON_ATTRS = 'class="tab-icon" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
export const TABS_NAV = `<nav class="tabs" id="tabsRail" aria-label="Sections">
      <button class="tab active" data-tab="check"><svg ${ICON_ATTRS}><path d="M3 8.5l3 3 7-7"/></svg><span data-i18n="tab_check">Check</span></button>
      <button class="tab" data-tab="analyse"><svg ${ICON_ATTRS}><path d="M3 13V8M8 13V3M13 13V6"/></svg><span data-i18n="tab_analyse">Analyse</span></button>
      <button class="tab hidden" data-tab="content" id="contentTabBtn"><svg ${ICON_ATTRS}><path d="M3 4h10M3 8h10M3 12h10"/></svg><span data-i18n="tab_content">Programmes</span></button>
      <button class="tab hidden" data-tab="stream" id="streamTabBtn"><svg ${ICON_ATTRS}><path d="M5 3l8 5-8 5z"/></svg><span data-i18n="tab_stream">Stream</span></button>
      <button class="tab hidden" data-tab="ads" id="adsTabBtn"><svg ${ICON_ATTRS}><path d="M2 6h7l5-3v10l-5-3H2z"/></svg><span data-i18n="tab_ads">Ads</span></button>
      <button class="tab hidden" data-tab="monetization" id="monetizationTabBtn"><svg ${ICON_ATTRS}><path d="M8 2v12M11 5H7a2 2 0 000 4h2a2 2 0 010 4H5"/></svg><span data-i18n="tab_monetization">Monétisation</span></button>
      <button class="tab hidden" data-tab="users" id="usersTabBtn"><svg ${ICON_ATTRS}><circle cx="8" cy="5" r="2.5"/><path d="M2.5 14c0-3 2.5-4.5 5.5-4.5s5.5 1.5 5.5 4.5"/></svg><span data-i18n="tab_users">Users</span></button>
      <button class="tab tab-sub hidden" data-tab="api-mcp" id="apiMcpTabBtn" aria-hidden="true" tabindex="-1"><svg ${ICON_ATTRS}><path d="M5 4L2 8l3 4M11 4l3 4-3 4"/></svg><span data-i18n="tab_api_mcp">API &amp; MCP</span></button>
      <button class="tab tab-sub hidden" data-tab="api-audit" id="apiAuditTabBtn" aria-hidden="true" tabindex="-1"><svg ${ICON_ATTRS}><path d="M2 13V9M6 13V5M10 13V7M14 13V3"/></svg><span data-i18n="tab_api_mcp">API &amp; MCP</span></button>
    </nav>`;

// Vumètres verticaux des canaux audio, sous la barre d'icônes (Cédric,
// 2026-10-20). Composant autonome : client/vu-meters.js le remplit via
// vuMetersUpdate(), il est toujours affiché (L/R à vide sans signal).
export const VU_METERS = `<div class="vu-meters hidden" id="vuMeters" role="group" aria-label="Canaux audio"></div>`;
