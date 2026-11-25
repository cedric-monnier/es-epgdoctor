// tab-content.js — dedicated tab for Content Intelligence (per-TITLE
// analysis, not per-channel), positioned before Ads. Hidden entirely
// until a channel is loaded (nothing to select from otherwise) —
// toggled by refreshContentTab (client/content-view.js), same pattern
// as the Ads tab's own refreshAdsTab.
//
// Period FIRST, then the title selector (on Cédric's explicit
// request) — the period/options genuinely determine WHICH
// titles even show up in the list below them (see
// refreshContentTitleList, client/content-view.js), so picking the
// period before the title matches the real dependency, not just a
// visual preference. Previously the title selector sat first with no
// data to meaningfully populate it from yet.
//
// The title selector is also the target of a second entry point:
// clicking a title in the DNA "Programmes les plus rediffusés" list
// switches to this tab AND pre-selects that exact title
// (window.goToContentIntelligence, client/content-view.js) — the two
// entry points Cédric asked to keep, this one now first, the other
// (dedicated title search) still possible later without changing this
// tab's own structure.
//
// Period selector (day/week/90d, since 1.7.2) drives every widget on
// this tab. Markup mirrors the DNA scope-row's own structure
// (dna-scope-row class, same date-input-doubles-as-day-or-week-start
// pattern) for visual and behavioral consistency rather than
// inventing a new look.
//
// Two comparison toggles, both opt-in (unchecked by
// default — neither adds a fetch unless explicitly turned on):
//   - "Comparer à la période précédente" — hidden for range=90d (no
//     meaningful "previous 90d" exists within a 90-day retention
//     window; see buildPreviousPeriodUrl, client/content-view.js).
//   - "Comparer à un second titre" — reveals #contentCompareTitleSelect,
//     populated the SAME way as the primary selector. When active,
//     REPLACES the detailed single-title view with a compact
//     side-by-side comparison rather than layering onto it — two full
//     detail views stacked would be far too much scrolling.
//
// Changing the period no longer drops whatever title was already
// selected (Cédric's report) — refreshContentTitleList() now captures
// the current selection before rebuilding the option list and
// restores it afterward (defensively re-adding the option if the new
// period's title list happens not to include it), then re-loads that
// SAME title's analysis for the new period, rather than resetting to
// blank. The content shown updates (the period genuinely changed),
// but which title is being looked at does not.

export const TAB_CONTENT = `<div class="tab-panel" id="tab-content">
      <div class="card">
        <h2 data-i18n="cv_tab_title">Programmes</h2>
        <div class="dna-scope-row">
          <label><span data-i18n="dna_period_label">Période</span> <select id="contentRangeSelect">
            <option value="day" data-i18n="cv_range_day">Un jour</option>
            <option value="week" selected data-i18n="dna_scope_week">Une semaine</option>
            <option value="90d" data-i18n="dna_scope_90d">Historique complet (6 mois)</option>
          </select></label>
          <button type="button" class="icon-btn" id="contentPrevPeriodBtn" data-i18n="cv_prev_period_btn" data-i18n-title="cv_prev_period_title" title="Période précédente">← Précédent</button>
          <input type="date" id="contentDatePick">
          <button type="button" class="icon-btn" id="contentNextPeriodBtn" data-i18n="cv_next_period_btn" data-i18n-title="cv_next_period_title" title="Période suivante">Suivant →</button>
          <button type="button" class="icon-btn" id="contentTodayBtn" data-i18n="today" data-i18n-title="cv_back_to_today_title" title="Revenir à aujourd'hui">Aujourd'hui</button>
        </div>
        <div class="content-compare-row">
          <label class="content-compare-checkbox"><input type="checkbox" id="contentComparePeriodCheck"> <span data-i18n="cv_compare_previous_period">Comparer à la période précédente</span></label>
          <label class="content-compare-checkbox"><input type="checkbox" id="contentCompareTitleCheck"> <span data-i18n="cv_compare_second_title">Comparer à un second titre</span></label>
        </div>
        <div class="field">
          <label data-i18n="cv_title_label">Titre</label>
          <select id="contentTitleSelect">
            <option value="" data-i18n="cv_choose_title_option">— Choisir un titre —</option>
          </select>
          <div class="hint" data-i18n="cv_titles_hint">Titres diffusés sur la période sélectionnée ci-dessus.</div>
        </div>
        <div class="field hidden" id="contentCompareTitleField">
          <label data-i18n="cv_second_title_label">Second titre</label>
          <select id="contentCompareTitleSelect">
            <option value="" data-i18n="cv_choose_title_option">— Choisir un titre —</option>
          </select>
        </div>
      </div>
      <div id="contentResults"></div>
    </div>`;

