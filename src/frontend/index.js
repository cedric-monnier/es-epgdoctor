// frontend/index.js — assembles every fragment into HTML_PAGE.
//
// New tab? Add markup/tab-<name>.js + client/<name>.js, add its button
// to markup/shell.js's TABS_NAV, and wire the two new imports into the
// concatenation below — nothing else in this file changes.
//
// Assembly is plain string concatenation on purpose: each fragment is
// its own top-level string value (no fragment is pasted into another
// fragment's template literal), so nothing here ever needs the
// backslash-escaping that a single monolithic template literal would
// require.

import { STYLES } from './styles.js';
import { HEAD, HEADER, GATE, CHANNEL_SIDEBAR, CHANNEL_HEADER_SLOT, TABS_NAV, VU_METERS } from './markup/shell.js';
import { TAB_CHECK } from './markup/tab-check.js';
import { TAB_ANALYSE } from './markup/tab-analyse.js';
import { TAB_CONTENT } from './markup/tab-content.js';
import { TAB_STREAM } from './markup/tab-stream.js';
import { TAB_ADS } from './markup/tab-ads.js';
import { TAB_MONETIZATION } from './markup/tab-monetization.js';
import { TAB_USERS } from './markup/tab-users.js';
import { TAB_API_MCP } from './markup/tab-api-mcp.js';
import { TAB_API_AUDIT } from './markup/tab-api-audit.js';
import { UTILS_JS } from './client/utils.js';
import { I18N_JS } from './client/i18n.js';
import { STATE_JS } from './client/state.js';
import { THEME_JS } from './client/theme.js';
import { TABS_JS } from './client/tabs.js';
import { VU_METERS_JS } from './client/vu-meters.js';
import { AUTH_JS } from './client/auth.js';
import { USERS_JS } from './client/users.js';
import { API_MCP_JS } from './client/api-mcp.js';
import { SOURCES_JS } from './client/sources.js';
import { ISSUES_TABLE_JS } from './client/issues-table.js';
import { PROGRAMS_TABLE_JS } from './client/programs-table.js';
import { SOURCE_VIEWER_JS } from './client/source-viewer.js';
import { DNA_VIEW_JS } from './client/dna-view.js';
import { ADLOAD_VIEW_JS } from './client/adload-view.js';
import { MONETIZATION_VIEW_JS } from './client/monetization-view.js';
import { CONTENT_VIEW_JS } from './client/content-view.js';
import { STREAM_VIEW_JS } from './client/stream-view.js';
import { STREAM_CHARTS_JS } from './client/stream-charts.js';
import { STREAM_PLAYER_JS } from './client/stream-player.js';
import { STREAM_LOUDNESS_JS } from './client/stream-loudness.js';
import { STREAM_SCTE_JS } from './client/stream-scte.js';
import { STREAM_TS_DECODER_JS } from './client/stream-ts-decoder.js';
import { TIMELINE_JS } from './client/timeline.js';
import { WEEK_VIEW_JS } from './client/week-view.js';
import { HEATMAP_JS } from './client/heatmap.js';
import { CHANNELS_JS } from './client/channels.js';
import { DOCTOR_RUN_JS } from './client/doctor-run.js';
import { SW_REGISTER_JS } from './client/sw-register.js';

const CLIENT_SCRIPT = [
  UTILS_JS,
  I18N_JS,
  STATE_JS,
  THEME_JS,
  TABS_JS,
  VU_METERS_JS,
  AUTH_JS,
  USERS_JS,
  API_MCP_JS,
  SOURCES_JS,
  ISSUES_TABLE_JS,
  PROGRAMS_TABLE_JS,
  SOURCE_VIEWER_JS,
  DNA_VIEW_JS,
  ADLOAD_VIEW_JS,
  MONETIZATION_VIEW_JS,
  CONTENT_VIEW_JS,
  STREAM_VIEW_JS,
  STREAM_TS_DECODER_JS,
  STREAM_SCTE_JS,
  STREAM_LOUDNESS_JS,
  STREAM_CHARTS_JS,
  STREAM_PLAYER_JS,
  TIMELINE_JS,
  WEEK_VIEW_JS,
  HEATMAP_JS,
  CHANNELS_JS,
  DOCTOR_RUN_JS,
  SW_REGISTER_JS,
].join('\n');

export const HTML_PAGE =
  '<!DOCTYPE html>\n' +
  '<html lang="fr">\n' +
  '<head>\n' +
  HEAD + '\n' +
  '<style>' + STYLES + '</style>\n' +
  '</head>\n' +
  '<body>\n\n' +
  HEADER + '\n\n' +
  '<div class="wrap">\n\n' +
  '  ' + GATE + '\n\n' +
  '  <div id="app" class="hidden">\n\n' +
  // app-layout, de gauche à droite : bandeau des chaînes (avec le
  // lecteur simple en bas), barre verticale des onglets, puis app-main
  // (cartouche de la chaîne + contenu de l'onglet actif). Cédric,
  // 2026-10-20.
  '    <div class="app-layout" id="appLayout">\n\n' +
  '      ' + CHANNEL_SIDEBAR + '\n\n' +
  '      <div class="rail-col" id="railCol">\n' +
  '        ' + TABS_NAV + '\n' +
  '        ' + VU_METERS + '\n' +
  '      </div>\n\n' +
  '      <div class="app-main" id="appMain">\n\n' +
  // Cédric, 2026-08-26 : cartouche sticky. Depuis 1.10.2 la barre
  // d'onglets n'est plus collée sous le cartouche : elle est devenue
  // une barre verticale d'icônes (TABS_NAV), colonne à part entre le
  // bandeau des chaînes et le contenu — le conteneur sticky ne porte
  // plus que le cartouche.
  '        <div class="sticky-header-bar" id="stickyHeaderBar">\n\n' +
  '          ' + CHANNEL_HEADER_SLOT + '\n\n' +
  '        </div>\n\n' +
  '        ' + TAB_CHECK + '\n\n' +
  '        ' + TAB_ANALYSE + '\n\n' +
  '        ' + TAB_CONTENT + '\n\n' +
  '        ' + TAB_STREAM + '\n\n' +
  '        ' + TAB_ADS + '\n\n' +
  '        ' + TAB_MONETIZATION + '\n\n' +
  '        ' + TAB_USERS + '\n\n' +
  '        ' + TAB_API_MCP + '\n\n' +
  '        ' + TAB_API_AUDIT + '\n\n' +
  '      </div>\n' +
  '    </div>\n' +
  '  </div>\n' +
  '</div>\n\n' +
  '<script>\n' +
  CLIENT_SCRIPT +
  '\n</script>\n' +
  '</body>\n' +
  '</html>\n';
