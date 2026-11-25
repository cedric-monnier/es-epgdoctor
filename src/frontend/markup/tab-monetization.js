// tab-monetization.js — dedicated tab for the "Monétisation" feature:
// import a per-platform revenue spreadsheet (Rakuten via Patrick Spica
// Productions today, other platforms — Pluto TV, Samsung TV Plus,
// Xiaomi, TCL — to follow) and show the resulting revenue summary. Split out as its own
// tab from day one, same reasoning as tab-ads.js's own split from
// Analyse: this is a genuinely separate concern from EPG structure.
//
// No OKAST-only gating, unlike tab-ads.js's Ad Load Profile — any
// channel can have a distribution partner reporting monetization for
// it regardless of feed provider, same "no gating beyond channelId
// itself" posture as tab-content.js's own Programmes tab.

export const TAB_MONETIZATION = `<div class="tab-panel" id="tab-monetization">
      <div id="monetizationResults"></div>
    </div>`;
