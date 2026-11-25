// tab-ads.js — dedicated tab for everything Ad Load Profile-related
// (profile KPIs, trend, inventory, hourly pressure heatmap,
// recommendations). Split out of the Analyse tab (1.6.12) — it had
// grown into a long stack of cards unrelated to the timeline/heatmap/
// DNA content that tab is otherwise about.
//
// No static "empty" placeholder here on purpose: unlike Check/Analyse
// (always visible, showing a "nothing yet" message when empty), this
// tab is hidden ENTIRELY for a channel that has no path to ever
// having ad data — see isOkastChannel (client/adload-view.js), the
// same gate that already controlled whether the Ad Load Profile card
// rendered before this split. Visibility toggled dynamically per
// channel by refreshAdsTab, called from every place that already
// loads a channel's Analyse view.

export const TAB_ADS = `<div class="tab-panel" id="tab-ads">
      <div id="adsResults"></div>
    </div>`;
