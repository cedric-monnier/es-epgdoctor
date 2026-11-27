// styles.js — all page CSS, extracted verbatim from the original
// monolithic frontend.js. Same tokens as the shoppable admin (navy/gold,
// Fraunces/Outfit/EB Garamond, dark mode via [data-theme]).

export const STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:wght@500;600;700&family=Outfit:wght@400;500;600;700&family=EB+Garamond:ital@1&display=swap');

:root{
  --navy:#00114A; --gold:#FFCC00; --gray:#5b6270;
  --bg:#f6f7fb; --surface:#ffffff; --text:var(--navy); --accent:var(--navy);
  --line:#e7e9f2; --green:#2ea043; --red:#c0392b; --blue:#3b6fd6; --amber:#c9820a;
  --invalid-bg:#fdf2f1;
  color-scheme: light;
}
:root[data-theme="dark"]{
  --bg:#0d1420; --surface:#17202f; --text:#eef1fa; --accent:#FFCC00;
  --line:#2a3548; --gray:#8b93a8; --green:#3ecf6a; --red:#ff6b5e; --blue:#7aa2f7; --amber:#e0a83e;
  --invalid-bg:rgba(255,107,94,0.12);
  color-scheme: dark;
}
*{box-sizing:border-box;}
body{ margin:0; padding:0 0 60px; background:var(--bg); font-family:'Outfit',sans-serif; color:var(--text); transition:background .15s ease, color .15s ease; }
.wrap{ max-width:1440px; margin:0 auto; padding:0 20px; }

.platform-header{ background:var(--navy); padding:22px 0; margin-bottom:28px; }
.platform-header-inner{ max-width:1440px; margin:0 auto; padding:0 20px; display:flex; align-items:center; gap:16px; flex-wrap:wrap; }
.platform-header-inner img{ height:38px; width:auto; }
.platform-title{ display:flex; flex-direction:column; }
.platform-title span.name{ font-family:'Fraunces',serif; font-size:19px; font-weight:600; color:#fff; }
.platform-title span.sub{ font-family:'EB Garamond',serif; font-style:italic; font-size:13px; color:var(--gold); margin-top:2px; }
.theme-toggle{ background:none; border:1px solid rgba(255,255,255,.3); color:#fff; border-radius:16px; padding:6px 12px; font-size:12px; cursor:pointer; font-family:'Outfit',sans-serif; }
a.theme-toggle{ display:inline-flex; align-items:center; text-decoration:none; }
.theme-toggle svg{ width:16px; height:16px; }
/* Cédric, 2026-08-25 : "rendre toute l'interafce multilangue et
   supporter l'anglais et le francias, via un selecteur dans el
   header." Même apparence que .theme-toggle juste à côté — un
   sélecteur, pas un bouton, mais visuellement du même registre. */
.locale-select{ -webkit-appearance:none; appearance:none; background-color:var(--navy); background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23ffffff' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\"); background-repeat:no-repeat; background-position:right 10px center; background-size:10px 6px; border:1px solid rgba(255,255,255,.3); color:#fff; border-radius:16px; padding:5px 28px 5px 12px; font-size:12px; line-height:1.3; cursor:pointer; font-family:'Outfit',sans-serif; }
#logoutBtn:hover{ background:rgba(255,255,255,.12); border-color:rgba(255,255,255,.5); }
.header-session-block{ margin-left:auto; display:flex; flex-direction:column; align-items:flex-end; gap:2px; }
.header-session-line{ font-size:12px; color:rgba(255,255,255,.75); }
.header-presence{ font-size:11px; color:rgba(255,255,255,.65); cursor:default; position:relative; }
/* Cédric, 2026-09-08 : "ajoute un popup en hover avec les details de
   qui est connecté" — même motif visuel que .info-icon-tip
   (client/utils.js) juste au-dessus, appliqué ici à #headerPresence
   directement plutôt qu'à une icône séparée puisque le texte "N en
   ligne" lui-même est déjà le déclencheur naturel du survol. right:0
   comme .info-icon-tip : #headerPresence vit tout près du bord droit
   du header (juste avant les sélecteurs de langue/thème) — un
   left:0 ferait déborder le popup hors de l'écran vers la droite,
   confirmé visuellement avec un premier mockup avant correction.
   min-width plus généreux que .info-icon-tip (220px) puisque chaque
   ligne peut porter un nom + un email complet, pas seulement une
   phrase d'aide. */
.header-presence-tip{ display:none; position:absolute; top:20px; right:0; min-width:200px; background:var(--navy); color:#fff; font-size:11.5px; line-height:1.5; padding:9px 11px; border-radius:8px; z-index:30; box-shadow:0 6px 16px rgba(0,0,0,.25); text-align:left; }
.header-presence:hover .header-presence-tip{ display:block; }
.header-presence-user{ padding:4px 0; }
.header-presence-user + .header-presence-user{ border-top:1px solid rgba(255,255,255,.15); }
.header-presence-user strong{ color:#fff; }
.header-build{ font-size:11px; color:rgba(255,255,255,.5); white-space:nowrap; }

h1,h2,h3{ font-family:'Fraunces',serif; font-weight:600; margin:0 0 10px; }
.card{ background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:18px; margin-bottom:18px; }

.ad-load-import-row{ display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:14px; }
.ad-load-trend{ margin-top:4px; position:relative; }
.ad-load-trend-nav{ display:flex; align-items:center; justify-content:center; gap:12px; margin-bottom:4px; }
.ad-load-trend-nav-label{ font-size:12px; color:var(--gray); font-weight:600; min-width:180px; text-align:center; }
.ad-load-trend-hit{ cursor:pointer; }
.ad-load-trend-tooltip{ position:absolute; z-index:5; background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:8px 10px; font-size:11px; line-height:1.5; box-shadow:0 4px 14px rgba(0,0,0,.15); pointer-events:none; white-space:nowrap; }
.ad-load-trend-tooltip-date{ font-weight:600; margin-bottom:2px; }
.ad-load-trend-tooltip-up{ color:var(--green); }
.ad-load-trend-tooltip-down{ color:var(--red); }
.ad-load-trend-labels{ display:flex; justify-content:space-between; font-size:10.5px; color:var(--gray); margin-top:2px; }
.ad-load-trend-labels span:nth-child(2){ font-style:italic; }
.ad-load-inventory{ border-top:1px solid var(--line); padding-top:14px; margin-top:16px; }
.ad-load-spot-length-row{ display:flex; align-items:center; gap:6px; font-size:12.5px; color:var(--gray); margin:8px 0 10px; }
.ad-load-spot-length-row select{ padding:4px 8px; border:1px solid var(--line); border-radius:6px; background:var(--surface); color:var(--text); font-family:'Outfit',sans-serif; font-size:12.5px; }
.hint{ font-size:11.5px; color:var(--gray); margin-top:4px; line-height:1.5; }
.hint.err{ color:var(--red); }
.hint.warn{ color:var(--amber); }
label{ display:block; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; color:var(--gray); margin-bottom:5px; }
input[type=text], input[type=url], input[type=password], input[type=email], textarea{
  width:100%; font-family:'Outfit',sans-serif; font-size:13.5px; color:var(--text);
  border:1px solid var(--line); border-radius:6px; padding:9px 11px; background:var(--surface);
}
/* Cédric, screenshot, 2026-09-08 : "quelques elements n'ont pas de
   style comme ce selecteur de date, il faut uniformiser" — même vrai
   problème que celui déjà résolu ci-dessus pour input[type=email]
   (2026-09-04), cette fois pour date/datetime-local : ces deux types
   n'ont jamais été inclus dans la règle commune, donc chaque input
   qui les utilisait restait au style natif du navigateur — visible
   surtout sur #timelineDateJump (Frise, timeline.js) mais tout aussi
   vrai pour #weekStart, #contentDatePick, #adHmWeekStart,
   #adFillHmWeekStart et #adCrossRefWeekStart, qui partageaient tous
   le même vrai défaut sans jamais avoir été remarqués. Règle séparée
   de celle ci-dessus (pas fusionnée) : width:auto ici, jamais 100%,
   puisque ces champs vivent toujours en ligne à côté de boutons
   .icon-btn (ex. .tl-nav) plutôt que seuls dans un .field pleine
   largeur — un width:100% y casserait la mise en page inline. Reprend
   exactement les valeurs déjà en place pour .dna-scope-row
   input[type=date] (désormais retirée plus bas, devenue redondante) :
   une seule vraie règle plutôt que plusieurs copies risquant de
   diverger. */
input[type=date], input[type=datetime-local], input[type=number], input[type=search], input[type=tel], input[type=time], input[type=month], input[type=week]{
  width:auto; font-family:'Outfit',sans-serif; font-size:12.5px; color:var(--text);
  border:1px solid var(--line); border-radius:6px; padding:5px 8px; background:var(--surface);
}
/* Cédric, screenshot, 2026-09-04 : "il faut harmoniser les styles
   pour saisir les informations." La vraie cause n'était pas
   l'autofill du navigateur mais la règle commune ci-dessus, qui
   n'incluait jamais input[type=email] — la toute première utilisation
   de ce type dans ce projet (gateEmail, client/auth.js ; editEmail-*,
   panneau d'édition utilisateur) restait donc au style natif du
   navigateur au lieu du thème, jamais remarqué avant puisque le
   champ email préexistant (newUserEmail, markup/tab-users.js) a
   toujours été type="text", jamais concerné. Neutralise en plus le
   vrai fond bleu que Chrome applique par-dessus un champ auto-rempli
   (pseudo-classe -webkit-autofill), un vrai problème réel mais distinct qui
   s'ajoutait au premier — box-shadow inset plutôt que background
   directement, seul moyen fiable de vraiment l'emporter sur le style
   interne du navigateur pour ce cas précis. */
input:-webkit-autofill, input:-webkit-autofill:hover, input:-webkit-autofill:focus{
  -webkit-text-fill-color:var(--text); -webkit-box-shadow:0 0 0 1000px var(--surface) inset; transition:background-color 999999s ease-in-out 0s;
}
/* A plain <select> directly inside a .field (e.g. the Programmes tab's
   title/second-title pickers, content-view.js) never had ANY style at
   all — not even here, and none of the more specific ".xxx select"
   rules elsewhere in this file apply either, since those all target a
   select inside a differently-classed row. Left with the browser's
   own native rendering, a <select>'s width is intrinsic to its own
   content (varies by option text and by browser) rather than
   stretching to fill its container the way width:100% on the inputs
   above does — on a genuinely long selected option this produced a
   real visible mismatch against the .field's own width, and the
   select's native appearance also broke the surrounding dark theme
   (Cédric, screenshot, 2026-09-02: "quelques soucis de responsive sur
   la comparaison de programmes"). Matches the input/textarea rule
   above so a select reads as the same kind of control, not a
   different one that happens to sit in the same form.*/
.field select{
  width:100%; font-family:'Outfit',sans-serif; font-size:13.5px; color:var(--text);
  border:1px solid var(--line); border-radius:6px; padding:9px 11px; background:var(--surface);
}
input:focus, textarea:focus{ outline:none; border-color:var(--gold); }
.field select:focus{ outline:none; border-color:var(--gold); }
/* 1.10.63 \u2014 C\u00e9dric, 2026-11-23 : \u00ab les select de cette vue n'ont pas de styles, tout doit \u00eatre harmonis\u00e9 \u00bb.
   Socle unique pour TOUS les <select> de l'app (filtres de s\u00e9v\u00e9rit\u00e9, pagination, p\u00e9riode, m\u00e9trique\u2026) : fini le rendu natif
   gris du navigateur. Sp\u00e9cificit\u00e9 volontairement sup\u00e9rieure aux r\u00e8gles par classe (.field select, .page-size select\u2026) qui gardent
   leur taille/padding ; seuls l'apparence, le chevron, le focus et l'\u00e9tat d\u00e9sactiv\u00e9 sont unifi\u00e9s. Le s\u00e9lecteur de langue (.locale-select),
   sur fond marine, garde son propre style. */
select:not(.locale-select):not([multiple]){
  -webkit-appearance:none; appearance:none;
  font-family:'Outfit',sans-serif; font-size:13px; line-height:1.3; color:var(--text);
  background-color:var(--surface);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%235b6270' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat:no-repeat; background-position:right 11px center; background-size:10px 6px;
  border:1px solid var(--line); border-radius:8px;
  padding-top:8px; padding-bottom:8px; padding-left:12px; padding-right:32px;
  cursor:pointer; transition:border-color .15s, box-shadow .15s;
}
:root[data-theme="dark"] select:not(.locale-select):not([multiple]){
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23aab2c5' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
}
select:not(.locale-select):not([multiple]):hover:not(:disabled){ border-color:var(--gold); }
select:not(.locale-select):not([multiple]):focus{ outline:none; border-color:var(--gold); box-shadow:0 0 0 3px rgba(255,204,0,.18); }
select:not(.locale-select):not([multiple]):disabled{ opacity:.55; cursor:not-allowed; }
select option{ background:var(--surface); color:var(--text); }
textarea{ resize:vertical; min-height:90px; font-family:monospace; font-size:12px; }
.field{ margin-bottom:14px; }
.row-inline{ display:flex; gap:10px; align-items:flex-end; flex-wrap:wrap; }
.row-inline .field{ flex:1; min-width:220px; margin-bottom:0; }

.btn{ font-family:'Outfit',sans-serif; font-size:13px; font-weight:700; border:none; border-radius:20px; padding:9px 18px; cursor:pointer; white-space:nowrap; display:inline-flex; align-items:center; justify-content:center; gap:7px; }
.btn-gold{ background:var(--gold); color:var(--navy); }
.btn-gold:hover{ opacity:.9; }
.btn-gold:disabled{ opacity:.5; cursor:default; }
.btn-ghost{ background:none; color:var(--text); border:1px solid var(--line); }
.btn-ghost:hover{ border-color:var(--accent); }
.btn-danger{ background:var(--red); color:#fff; }
.btn-danger:hover{ opacity:.9; }
.btn-danger:disabled{ opacity:.5; cursor:default; }

/* Generic confirmation modal (client/utils.js's showConfirmModal) —
   dimmed backdrop + centered card, built once here for any future
   destructive action to reuse rather than each one inventing its own.
   High z-index: must sit above every card/tab-panel/tooltip already
   in the app, none of which currently exceed the low hundreds. */
.modal-overlay{ position:fixed; inset:0; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center; z-index:1000; padding:20px; }
.modal-box{ background:var(--surface); border:1px solid var(--line); border-radius:12px; padding:24px; max-width:420px; width:100%; box-shadow:0 12px 40px rgba(0,0,0,.3); }
.modal-title{ margin:0 0 10px; font-family:'Fraunces',serif; font-size:19px; font-weight:600; color:var(--text); }
.modal-message{ margin:0 0 20px; font-size:13.5px; line-height:1.55; color:var(--text); }
.api-key-display{ display:block; width:100%; box-sizing:border-box; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:8px; font-family:monospace; font-size:12.5px; word-break:break-all; user-select:all; margin-bottom:4px; }
.api-key-scopes-row{ display:flex; gap:14px; align-items:center; font-size:12.5px; color:var(--text); flex-wrap:wrap; }
.api-key-scopes-row label{ display:flex; align-items:center; gap:5px; font-weight:normal; cursor:pointer; }
.api-key-mode-disabled{ opacity:0.5; cursor:not-allowed; }
.api-ref-grid{ display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:16px; margin-bottom:16px; }
.api-ref-box{ background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:18px; }
.api-ref-box h4{ margin:0 0 12px; font-size:15px; }
.api-ref-code{ display:block; width:100%; box-sizing:border-box; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:8px; font-family:monospace; font-size:12px; word-break:break-all; margin-bottom:12px; }
.api-ref-section{ background:var(--bg); border:1px solid var(--line); border-radius:10px; padding:18px; margin-bottom:16px; }
.api-ref-section h4{ margin:0 0 8px; font-size:16px; }
.api-ref-section p{ margin:0 0 14px; font-size:13.5px; line-height:1.55; color:var(--gray); }
.modal-actions{ display:flex; justify-content:flex-end; gap:10px; }

.badge{ display:inline-flex; align-items:center; font-size:11px; font-weight:700; border-radius:12px; padding:3px 10px; text-transform:uppercase; letter-spacing:.03em; }
.badge-error{ background:rgba(192,57,43,.14); color:var(--red); }
.badge-warning{ background:rgba(201,130,10,.14); color:var(--amber); }
.badge-info{ background:rgba(59,111,214,.14); color:var(--blue); }
.badge-ok{ background:rgba(46,160,67,.14); color:var(--green); }
.badge-fmt{ background:rgba(0,17,74,.08); color:var(--navy); }
:root[data-theme="dark"] .badge-fmt{ background:rgba(255,204,0,.16); color:var(--gold); }
.badge-neutral{ background:var(--line); color:var(--gray); }

/* Small (i) info icon + hover/focus tooltip — see utils.js's
   infoIcon(). Placed as the last child of a flex header row;
   margin-left:auto pushes it to the far right without needing
   position:absolute (which would risk colliding with whatever ELSE
   already lives at the right edge of a given card's header — nav
   buttons, badges, selects — across our many different card layouts). */
.info-icon{ position:relative; display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; border-radius:50%; background:var(--line); color:var(--gray); font-size:10px; font-style:italic; font-weight:700; font-family:'Fraunces',serif; cursor:help; margin-left:auto; flex-shrink:0; }
.info-icon-tip{ display:none; position:absolute; top:22px; right:0; width:220px; background:var(--navy); color:#fff; font-size:11.5px; font-style:normal; font-weight:400; line-height:1.45; padding:9px 11px; border-radius:8px; z-index:30; box-shadow:0 6px 16px rgba(0,0,0,.25); text-align:left; }
.info-icon:hover .info-icon-tip, .info-icon:focus .info-icon-tip{ display:block; }
.widget-header{ display:flex; align-items:center; gap:10px; margin-bottom:6px; }
.widget-header h3{ margin:0; }

.summary-grid{ display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; margin:14px 0; }
.stat{ background:var(--bg); border-radius:8px; padding:10px 12px; }
.stat .num{ font-family:'Fraunces',serif; font-size:20px; font-weight:600; }
.stat .lbl{ font-size:10.5px; color:var(--gray); text-transform:uppercase; letter-spacing:.03em; margin-top:2px; }

/* KPI cards — headline metrics row, Check (Quality) and Analyse (DNA)
   tabs both use this. Same shape as .stat but larger/bolder: this is
   the number meant to be read from across the room, .stat below it is
   supporting detail. */
/* Plain-language synthesis of the 4 headline KPIs just below it —
   Fraunces to read as a "finding" rather than a caption, distinct
   from .hint's smaller utility-text styling used everywhere else. */
.dna-kpi-summary{ font-family:'Fraunces',serif; font-size:14.5px; font-style:italic; color:var(--text); line-height:1.5; margin-bottom:12px; }
.kpi-row{ display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:10px; margin-bottom:14px; }
.kpi-card{ background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
.kpi-card-top{ display:flex; align-items:flex-start; gap:8px; }
.kpi-label{ font-size:10.5px; color:var(--gray); text-transform:uppercase; letter-spacing:.04em; font-weight:600; }
.kpi-value{ font-family:'Fraunces',serif; font-size:26px; font-weight:600; margin-top:4px; line-height:1.1; }
.kpi-foot{ font-size:11px; color:var(--gray); margin-top:4px; }
.kpi-sparkline{ margin-top:6px; line-height:0; }
.kpi-sparkline svg{ display:block; }

/* Coverage chips — "can this dimension actually be used" signal,
   distinct from simply omitting an empty section: says explicitly
   why, rather than leaving the person to guess from an absence. */
.coverage-chips{ display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px; }
.coverage-chip{ font-size:11px; font-weight:600; padding:4px 10px; border-radius:999px; background:var(--line); color:var(--gray); }
.coverage-chip.coverage-yes{ background:rgba(46,160,67,.14); color:var(--green); }
.coverage-chip.coverage-partial{ background:rgba(201,130,10,.14); color:var(--amber); }
.coverage-chip.coverage-uniform{ background:rgba(59,111,214,.14); color:var(--blue); }
.coverage-chip.coverage-no{ opacity:.7; }

/* Two-column widget layout — pairs of related cards side by side on
   wide viewports (Metadata completeness + Issues detected, Format mix
   + Rating mix), matching the mockup's denser layout instead of
   everything stacking full-width. Collapses to one column on narrow
   viewports since a 2-up grid of already-dense cards gets cramped.
   align-items:stretch (the grid default) rather than start — a pair
   with very different content length (e.g. Format & rythme's 5 bucket
   rows vs Rotation's compact donut) otherwise leaves each card at its
   own natural height, breaking row alignment and making the gap to
   the NEXT row look inconsistent between the two columns. Stretching
   both cards in a row to match the taller one keeps every row's
   bottom edge level and the spacing between rows visually constant.
   margin-bottom:18px on .two-col itself matches standalone .card's own
   18px — without it, .two-col had NO bottom margin at all (0px,
   confirmed by measuring the real rendered page), so two stacked
   two-col rows touched directly while a two-col row next to a
   standalone .card kept the normal 18px gap: the same row-spacing
   value differing depending on what happened to sit next to it,
   flagged directly as visibly inconsistent. */
.two-col{ display:grid; grid-template-columns:1fr 1fr; gap:18px; align-items:stretch; margin-bottom:18px; }
.two-col > .card{ margin-bottom:0; }
@media (max-width:760px){ .two-col{ grid-template-columns:1fr; } }

/* Issue summary — top 3 issue types as big numbers, sitting above the
   full searchable/filterable list below (which stays the place for
   the detailed browse-by-occurrence view). */
.issue-summary-row{ display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; margin-bottom:14px; }
.issue-summary-card{ border-radius:10px; padding:12px 14px; border-left:3px solid var(--line); background:var(--bg); }
.issue-summary-card.issue-summary-error{ border-left-color:var(--red); }
.issue-summary-card.issue-summary-warning{ border-left-color:var(--amber); }
.issue-summary-card.issue-summary-info{ border-left-color:var(--blue); }
.issue-summary-num{ font-family:'Fraunces',serif; font-size:24px; font-weight:600; }
.issue-summary-label{ font-size:11px; color:var(--gray); margin-top:2px; }


/* Quality rule engine — a proper data table (Rule | Observed | Status
   | Action), one row per RULE TYPE — complements, doesn't replace,
   the occurrence-level Constats list below it. */
.rule-table-wrap{ overflow-x:auto; }
.rule-table{ width:100%; border-collapse:collapse; font-size:12.5px; }
.rule-table th{ text-align:left; font-size:10.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--gray); font-weight:600; padding:8px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
.rule-table td{ padding:9px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
.rule-table tr:last-child td{ border-bottom:none; }
/* Section-header row inside a rule-table (e.g. the two-title comparison,
   client/content-view.js) — a real row of its own (colspan:3) rather
   than an ordinary data row with two empty cells, so it reads as a
   genuine group heading, not a blank/broken line. */
.rule-table-section td{ font-family:'Fraunces',serif; font-weight:600; font-size:12.5px; padding-top:16px; border-bottom:1px solid var(--line); }
.rule-table-section:first-child td{ padding-top:9px; }
/* MCP & REST API Access Audit — clickable rows, a detail row expands
   below. Cédric, 2026-08-25, on the first (columns) attempt: "c'est
   vraiment pas terrible: la ligen de param n'est pas lisible,
   tronquee... inutile donc. je dois pouvoir cliquer sur une ligne et
   avoir un affichage de tous les parametres en entree et la reponse,
   inutile de charger la vue avec plus de colognes." */
.audit-row{ cursor:pointer; }
.audit-row:hover{ background:var(--bg); }
.audit-row-chevron{ width:14px; text-align:center; color:var(--gray); font-size:13px; }
.audit-detail-row.hidden{ display:none; }
.audit-detail{ padding:10px 4px 12px 24px; display:flex; flex-direction:column; gap:3px; }
.audit-detail-section{ font-size:10.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--gray); font-weight:600; margin:8px 0 2px; }
.audit-detail-section:first-child{ margin-top:0; }
.audit-kv-row{ display:flex; gap:10px; font-size:12.5px; }
.audit-kv-label{ flex:0 0 130px; color:var(--gray); }
.audit-kv-value{ flex:1; min-width:0; word-break:break-all; }
.rule-observed{ white-space:nowrap; color:var(--gray); }
.rule-action{ color:var(--gray); }

.issue-list{ display:flex; flex-direction:column; gap:8px; }
.issue{ display:flex; gap:10px; align-items:flex-start; padding:10px 12px; background:var(--bg); border-radius:8px; font-size:12.5px; line-height:1.5; }

.filter-row{ display:flex; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
.filter-row input[type=text]{ flex:1; min-width:180px; }
.filter-row select{ width:auto; min-width:140px; }
.result-line{ font-size:12.5px; color:var(--gray); margin:2px 0 10px; }
.pagination-row{ display:flex; align-items:center; justify-content:center; gap:20px; margin-bottom:10px; flex-wrap:wrap; }
.pagination-row .pagination{ margin-top:0; }
.page-size{ display:flex; align-items:center; gap:6px; font-size:12px; color:var(--gray); }
.page-size select{ width:auto; padding:5px 8px; font-size:12px; }
.pagination{ display:flex; align-items:center; justify-content:center; gap:12px; margin-top:14px; font-size:12.5px; color:var(--gray); }
.pagination button{ background:none; border:1px solid var(--line); border-radius:14px; padding:5px 14px; font-size:12px; cursor:pointer; color:var(--text); font-family:'Outfit',sans-serif; }
.pagination button:hover:not(:disabled){ border-color:var(--accent); }
.pagination button:disabled{ opacity:.4; cursor:default; }

.prog-row{ padding:10px 12px; background:var(--bg); border-radius:8px; margin-bottom:8px; }
.prog-title{ font-size:13px; font-weight:600; }
.prog-meta{ font-size:11.5px; color:var(--gray); margin-top:3px; }
.tag{ display:inline-flex; align-items:center; font-size:10.5px; font-weight:600; padding:2px 8px; border-radius:10px; background:var(--surface); border:1px solid var(--line); color:var(--gray); margin-left:6px; }
.iab-tag{ margin-left:0; margin-right:6px; margin-bottom:6px; }
.iab-tags-current{ display:flex; flex-wrap:wrap; margin-bottom:4px; }
.iab-tags-picker{ display:flex; flex-wrap:wrap; gap:4px 14px; margin:8px 0; max-height:180px; overflow-y:auto; padding:10px; border:1px solid var(--line); border-radius:8px; background:var(--surface); }
.iab-tag-checkbox{ display:flex; align-items:center; gap:6px; font-size:12px; white-space:nowrap; cursor:pointer; }
.iab-tag-checkbox input{ margin:0; }
.iab-mapping-row{ display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:12px; }
.iab-keyword-rules-panel{ margin-top:10px; padding:12px; border:1px solid var(--line); border-radius:8px; background:var(--surface); }
.iab-untagged-panel{ margin-top:10px; padding:12px; border:1px solid var(--line); border-radius:8px; background:var(--surface); }
.iab-untagged-bulk-row{ display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px; padding-bottom:10px; border-bottom:1px solid var(--line); }
.iab-untagged-bulk-row select{ width:auto; min-width:200px; }
.iab-keyword-rule-item{ display:flex; align-items:center; justify-content:space-between; gap:10px; padding:4px 0; }
.iab-keyword-rule-delete{ font-size:10.5px; padding:2px 8px; }
.iab-keyword-rules-add{ display:flex; align-items:center; gap:8px; margin-top:10px; flex-wrap:wrap; }
.iab-keyword-rules-add input[type="text"]{ flex:1; min-width:180px; padding:6px 10px; border:1px solid var(--line); border-radius:6px; background:var(--bg); font-size:12.5px; }
.iab-keyword-rules-add select{ padding:6px 10px; border:1px solid var(--line); border-radius:6px; background:var(--bg); font-size:12.5px; }

.rail-col{ flex:0 0 84px; width:84px; display:flex; flex-direction:column; gap:10px; position:sticky; top:16px; align-self:flex-start; }
.tabs{ width:100%; box-sizing:border-box; display:flex; flex-direction:column; gap:2px; background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:6px 4px; }
.app-layout.single-channel .channel-sidebar{ display:none; }
.app-layout.single-channel .rail-col, .app-layout.single-channel .rail-col .tabs{ flex-basis:128px; width:128px; }
.rail-col .channel-sidebar-player{ background:var(--surface); border:1px solid var(--line); border-radius:10px; max-width:260px; }
.vu-meters{ box-sizing:border-box; background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:8px 6px 6px; }
.vu-title{ font-size:9.5px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--gray); text-align:center; margin-bottom:6px; }
.vu-bars{ display:flex; justify-content:center; gap:4px; }
.vu-ch{ display:flex; flex-direction:column; align-items:center; gap:3px; min-width:0; flex:1 1 0; max-width:26px; }
.vu-db{ font-size:9px; color:var(--gray); line-height:1; white-space:nowrap; }
.vu-track{ position:relative; width:100%; max-width:14px; height:260px; background:var(--bg); border:1px solid var(--line); border-radius:3px; overflow:hidden; }
.vu-fill{ position:absolute; left:0; right:0; bottom:0; background:#3b6fd8; transition:height .08s linear; }
.vu-fill.vu-warm{ background:#e0a526; }
.vu-fill.vu-hot{ background:#d64545; }
.vu-name{ font-size:9px; font-weight:600; color:var(--text); line-height:1; }
.tab{ display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; width:100%; box-sizing:border-box; font-family:'Outfit',sans-serif; font-size:10.5px; font-weight:600; line-height:1.15; text-align:center; color:var(--gray); background:none; border:none; border-left:3px solid transparent; border-radius:8px; padding:9px 2px; cursor:pointer; }
.tab:hover{ background:var(--bg); }
.tab.active{ color:var(--text); background:var(--bg); border-left-color:var(--gold); }
.tab-icon{ flex-shrink:0; }
.tab.tab-sub{ display:none !important; }
.access-subnav{ display:flex; gap:6px; margin:0 0 14px; border-bottom:1px solid var(--line); }
.access-subnav button{ font-family:'Outfit',sans-serif; font-size:13px; font-weight:600; color:var(--gray); background:none; border:none; border-bottom:2px solid transparent; padding:8px 12px; cursor:pointer; }
.access-subnav button.active{ color:var(--text); border-bottom-color:var(--gold); }
.access-subnav button:hover{ color:var(--text); }
.tab-panel{ display:none; }
.tab-panel.active{ display:block; }
/* Cédric, 2026-08-26 : "est ce que le catrtoucjhe et la barre de
   menu peut etre sticky?" Le cartouche (#analyseHeaderWrap) et la
   barre d'onglets (.tabs) collés ensemble comme UNE seule unité —
   voir frontend/index.js pour pourquoi (la vraie hauteur du
   cartouche varie, un décalage \`top\` calculé pour empiler deux
   éléments sticky séparés serait fragile). Fond opaque + z-index
   nécessaires : le reste du panneau défile littéralement en dessous
   une fois collé. margin-bottom sur .tabs (déjà 20px) fournit déjà
   l'espacement voulu avant le contenu de l'onglet — pas de padding
   supplémentaire ici qui le doublerait. Même position:sticky, même
   \`top\`, que .channel-sidebar (styles.js, 1.9.0) — les deux
   s'alignent visuellement au scroll plutôt que de coller à des
   hauteurs différentes.*/
.sticky-header-bar{ position:sticky; top:16px; z-index:15; background:var(--bg); padding-top:2px; }
.roadmap-list{ display:flex; flex-direction:column; gap:10px; }
.roadmap-item{ padding:12px 14px; background:var(--bg); border-radius:8px; }
.roadmap-title{ font-family:'Fraunces',serif; font-weight:600; font-size:14px; margin-bottom:4px; }
.roadmap-desc{ font-size:12.5px; color:var(--gray); line-height:1.5; }

/* Featured "next layer" card — one upcoming capability, singled out
   with its own pipeline sketch, distinct from the generic bullet list
   below it (mirrors the mockup's "Distributor readiness layer" card). */
.next-layer-card{ border-color:var(--gold); }
/* Programming Insights — deterministic, threshold-based recommendations,
   reusing next-layer-card's gold border to read as "actionable" and
   visually distinct from the purely descriptive cards above it. */
.insight-item{ padding:10px 0; border-top:1px solid var(--line); }
.insight-item:first-child{ border-top:none; padding-top:0; }
.insight-title{ font-family:'Fraunces',serif; font-weight:600; font-size:13.5px; margin-bottom:4px; }
.insight-body{ font-size:12.5px; line-height:1.55; color:var(--text); }
.next-layer-pipeline{ font-size:12px; color:var(--gray); background:var(--bg); border-radius:8px; padding:10px 14px; line-height:1.6; }

/* Shared "this number needs context" caveat — short sample span
   (rotation/repeat metrics need TIME to catch a rerun happening, not
   just program count), undeclared rating scale, etc. Amber rather
   than red: not an error, a reason to read the number carefully. */
.short-sample-note{ font-size:11.5px; color:var(--amber); background:rgba(201,130,10,.08); border-left:3px solid var(--amber); border-radius:6px; padding:8px 10px; margin-top:10px; line-height:1.5; }

.app-footer{ max-width:920px; margin:36px auto 0; padding:16px 20px 0; border-top:1px solid var(--line); font-size:11.5px; color:var(--gray); text-align:center; }
.issue .badge{ flex-shrink:0; margin-top:1px; }
.issue .code{ font-family:monospace; font-size:10.5px; color:var(--gray); display:block; margin-top:2px; }

.gate{ max-width:420px; margin:60px auto; text-align:center; }
.gate h2{ margin-bottom:6px; }
.gate p{ font-size:13px; color:var(--gray); margin:0 0 14px; }
.gate-row{ display:flex; gap:10px; }
.gate-row input{ flex:1; }
.gate-row-stacked{ display:flex; flex-direction:column; gap:10px; }
.link-btn{ background:none; border:none; padding:0; margin-top:14px; font-size:12.5px; color:var(--gold); cursor:pointer; text-decoration:underline; }
.link-btn:hover{ opacity:.8; }

.session-line{ font-size:12px; color:var(--gray); margin-bottom:16px; }
.section-head{ display:flex; align-items:center; gap:10px; margin-bottom:4px; }
.section-head h2{ margin:0; }
.count{ font-size:12px; color:var(--gray); }
.user-row{ display:flex; align-items:center; gap:10px; padding:10px 12px; background:var(--bg); border-radius:8px; margin-bottom:8px; flex-wrap:wrap; }
.user-row .main{ flex:1; min-width:200px; }
.user-row .name{ font-weight:600; font-size:13.5px; }
.user-row .meta{ font-size:11px; color:var(--gray); margin-top:2px; }
.user-row .token{ font-family:monospace; font-size:10.5px; }
.user-row .actions{ display:flex; gap:6px; flex-wrap:wrap; }
/* Per-user channel access panel — forced onto its own full-width line
   within the row's flex-wrap (flex-basis:100%) rather than just
   wrapping there incidentally, since it should always sit BELOW the
   row's main content and actions regardless of viewport width. */
.access-panel{ flex-basis:100%; margin-top:10px; padding:12px; background:var(--surface); border:1px solid var(--line); border-radius:8px; }
.access-panel-row{ display:flex; align-items:center; gap:8px; font-size:12.5px; margin-bottom:8px; cursor:pointer; }
.access-channel-list{ max-height:160px; overflow-y:auto; padding:8px 10px; background:var(--bg); border-radius:6px; margin-bottom:8px; }
.access-channel-item{ display:flex; align-items:center; gap:8px; font-size:12px; padding:3px 0; cursor:pointer; }
.icon-btn{ background:none; border:1px solid var(--line); border-radius:6px; padding:4px 9px; font-size:11px; cursor:pointer; color:var(--text); }
.icon-btn:hover{ border-color:var(--accent); }
.icon-btn.danger{ color:var(--red); border-color:var(--red); }
/* Cédric, 2026-08-25 (import Ads CSV) : "avoir ausi une animation
   sur le bouton importer, et le bloquer pendant le process." Un
   spinner générique, réutilisable par tout bouton d'import long —
   pas de motif équivalent n'existait encore dans ce projet. */
.btn-spinner{ display:inline-block; width:12px; height:12px; border:2px solid currentColor; border-right-color:transparent; border-radius:50%; animation:btn-spin .7s linear infinite; vertical-align:-2px; margin-right:6px; }
@keyframes btn-spin{ to{ transform:rotate(360deg); } }

.hidden{ display:none !important; }
.empty{ font-size:13px; color:var(--gray); padding:16px; text-align:center; }
.status-line{ font-size:12.5px; margin-top:8px; min-height:16px; }
.status-line.err{ color:var(--red); }
details.raw summary{ cursor:pointer; font-size:12px; font-weight:600; color:var(--gray); }
details.raw pre{ font-size:11px; background:var(--bg); padding:10px; border-radius:8px; overflow-x:auto; margin-top:8px; }

/* Monétisation — répartition par device : même mécanique <details>
   que details.raw ci-dessus, mais un titre de section à taille réelle
   (Fraunces 600, comme les autres h3 de card) plutôt que le petit
   libellé gris de "raw" — c'est un vrai contenu à parcourir, pas une
   sortie technique brute. Fermé par défaut (pas d'attribut "open") :
   Cédric, 2026-09-25 : "affiche la repartition par device dans une
   collapsable fermeé par defaut". */
.mon-device-details{ margin-top:16px; }
.mon-device-details summary{ cursor:pointer; font-family:'Fraunces',serif; font-weight:600; font-size:15px; color:var(--text); }
.mon-device-details[open] summary{ margin-bottom:6px; }

.source-view{ font-family:monospace; font-size:11.5px; line-height:1.6; background:var(--bg); padding:12px; border-radius:8px; overflow:auto; max-height:480px; margin:0; white-space:pre; }
.xml-tag{ color:var(--blue); font-weight:600; }
.xml-attr{ color:var(--amber); }
.xml-val{ color:var(--green); }
.xml-comment{ color:var(--gray); font-style:italic; }
.json-key{ color:var(--blue); font-weight:600; }
.json-string{ color:var(--green); }
.json-num{ color:var(--amber); }
.json-bool{ color:var(--red); }

.dna-section{ margin-bottom:16px; }
.dna-section-title{ font-family:'Outfit',sans-serif; font-weight:700; font-size:12px; text-transform:uppercase; letter-spacing:.03em; color:var(--gray); margin-bottom:8px; }
.dna-bar-row{ display:flex; align-items:center; gap:8px; margin-bottom:6px; font-size:12px; }
.dna-bar-label{ width:150px; flex-shrink:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dna-bar-track{ flex:1; height:9px; background:var(--bg); border-radius:5px; overflow:hidden; }
.dna-bar-fill{ height:100%; background:var(--gold); border-radius:5px; }
.dna-bar-value{ width:70px; text-align:right; color:var(--gray); font-variant-numeric:tabular-nums; flex-shrink:0; font-size:11px; }
/* Two-title comparison — dual comparison bars (client/content-view.js
   renderContentTitleComparisonBlock), replacing a flat table of raw
   numbers per Cédric's request (2026-09-03: "juste un widget
   d'analyse, on doit pouvoir faire mieux non?"). A legend once at the
   top establishes gold=first title/blue=second; every metric below
   repeats that same order (first row=first title) rather than
   re-labeling each row. */
.cmp-legend{ display:flex; gap:20px; margin-bottom:16px; font-size:12.5px; flex-wrap:wrap; }
.cmp-legend span{ display:flex; align-items:center; gap:7px; }
.cmp-legend .swatch{ width:10px; height:10px; border-radius:2px; flex-shrink:0; }
.cmp-legend .swatch.a{ background:var(--gold); }
.cmp-legend .swatch.b{ background:var(--blue); }
.cmp-legend .name{ font-weight:600; }
.cmp-metric{ margin-bottom:14px; }
.cmp-metric:last-child{ margin-bottom:0; }
.cmp-metric-label{ font-size:12px; color:var(--gray); margin-bottom:6px; }
.cmp-bar-row{ display:flex; align-items:center; gap:8px; height:18px; margin-bottom:3px; }
.cmp-bar-row:last-child{ margin-bottom:0; }
.cmp-bar-track{ flex:1; height:9px; background:var(--bg); border-radius:5px; overflow:hidden; }
.cmp-bar-fill{ height:100%; border-radius:5px; }
.cmp-bar-fill.a{ background:var(--gold); }
.cmp-bar-fill.b{ background:var(--blue); }
.cmp-bar-value{ width:70px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; flex-shrink:0; }
.dna-keywords{ display:flex; flex-wrap:wrap; gap:6px; }

/* "Most repeated" list — collapsible rows, expanding into the exact
   same detail layout as the timeline's own click-to-detail panel
   (.tl-details, reused directly rather than duplicated). */
.repeated-list{ display:flex; flex-direction:column; gap:2px; }
.repeated-item{ border-radius:8px; }
.content-calendar{ display:flex; flex-direction:column; gap:3px; overflow-x:auto; }
.content-calendar-row{ display:grid; grid-template-columns:34px repeat(7,1fr); gap:3px; align-items:center; min-width:280px; }
.content-calendar-header .content-calendar-day-label{ font-size:9.5px; color:var(--gray); text-align:center; }
.content-calendar-week-label{ font-size:10px; color:var(--gray); }
.content-calendar-cell{ aspect-ratio:1; border-radius:3px; min-width:0; min-height:14px; }
.content-calendar-cell-empty{ background:transparent; }
.repeated-row{ display:flex; align-items:center; gap:10px; width:100%; padding:6px 8px; background:none; border:none; cursor:pointer; text-align:left; font:inherit; color:inherit; border-radius:8px; }
.repeated-row:hover{ background:var(--bg); }
.repeated-thumb{ width:36px; height:36px; border-radius:6px; object-fit:cover; flex-shrink:0; background:var(--line); display:block; }
.repeated-thumb-empty{ }
.prog-row .repeated-thumb{ width:64px; height:36px; }
.prog-row-main{ flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.prog-detail-flags{ margin-top:8px; display:flex; flex-wrap:wrap; gap:4px; }
.repeated-title{ flex:1; min-width:0; font-size:12.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.repeated-count{ flex-shrink:0; margin-left:0; }
.repeated-chevron{ flex-shrink:0; width:14px; text-align:center; color:var(--gray); font-size:13px; }
.repeated-details{ margin-top:0; margin-left:8px; margin-right:8px; }
.repeated-airings{ font-size:11.5px; color:var(--gray); margin-top:8px; line-height:1.6; }
.repeated-airings strong{ color:var(--text); }
.dna-scope-row{ display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:14px; padding-bottom:12px; border-bottom:1px solid var(--line); }
.dna-scope-row label{ display:flex; align-items:center; gap:8px; font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; color:var(--gray); margin-bottom:0; }
.dna-scope-row select{ width:auto; text-transform:none; font-size:12.5px; font-weight:400; letter-spacing:normal; color:var(--text); border:1px solid var(--line); border-radius:6px; padding:5px 8px; background:var(--surface); }
.content-compare-row{ display:flex; gap:16px; flex-wrap:wrap; margin-bottom:10px; }
.content-compare-checkbox{ display:flex; align-items:center; gap:6px; font-size:12.5px; color:var(--text); cursor:pointer; margin-bottom:0; }
.content-compare-checkbox input{ margin:0; }

.hm-grid-wrap{ overflow-x:auto; }
.hm-hours{ display:grid; grid-template-columns:84px repeat(24,1fr); gap:2px; margin-bottom:4px; min-width:610px; }
.hm-hour-label{ font-size:9.5px; color:var(--gray); text-align:center; }
.hm-row{ display:grid; grid-template-columns:84px repeat(24,1fr); gap:2px; margin-bottom:2px; align-items:center; min-width:610px; }
.hm-day-label{ font-size:11px; color:var(--gray); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; padding-right:6px; }
.hm-cell{ aspect-ratio:1; border:none; border-radius:3px; cursor:pointer; padding:0; min-width:0; min-height:14px; }
.hm-cell:hover{ outline:2px solid var(--gold); outline-offset:1px; }

/* SSAI heatmap (client/monetization-view.js's ssaiHmRenderGrid) — one
   cell, two real metrics at once, rather than a single-metric select
   toggling between them. Cédric, 2026-09-25: "chaque case affiche cela
   sous la forme d'un carré coupé en deux selon la diagonale: partie
   haute colorée par insertion, la partie basse par impression." Split
   along the \ diagonal (top-left corner to bottom-right corner) via
   two absolutely-positioned, clip-path-triangle children over the
   otherwise-plain .hm-cell — position:relative + overflow:hidden here
   keeps the split confined to .hm-cell's own rounded corners, exactly
   like the single-color cells everywhere else in this app. */
.hm-cell-split{ position:relative; overflow:hidden; background:none; }
.hm-cell-tri-top{ position:absolute; inset:0; clip-path:polygon(0 0, 100% 0, 100% 100%); }
.hm-cell-tri-bottom{ position:absolute; inset:0; clip-path:polygon(0 0, 0 100%, 100% 100%); }
.hm-detail{ background:var(--bg); border-radius:8px; padding:10px 12px; font-size:12.5px; color:var(--gray); margin-top:10px; }
.hm-legend{ display:flex; align-items:center; gap:14px; margin-bottom:8px; font-size:11.5px; color:var(--gray); }
.hm-legend-item{ display:inline-flex; align-items:center; gap:5px; }
.hm-legend-swatch{ display:inline-block; width:11px; height:11px; border-radius:3px; }

/* Monétisation daily-revenue calendar (client/monetization-view.js) —
   the whole imported period at once: Monday-through-Sunday as fixed
   columns, one row per calendar week actually covered (Cédric,
   2026-09-25: "je veux le composant heatmap avec en X les jours du
   lundi au dimanche, en y les dates, et la couleur suivant le
   revenu"). Shares .hm-cell/.hm-day-label/.hm-detail/.hm-legend* with
   the Analyse tab's density/freshness/quality heatmap and the Ad Load
   fill-rate heatmap (.hm-hours/.hm-row above) — only the column count
   differs (7 fixed weekday columns here vs. 24 hour columns there),
   hence its own repeat(7,...) grid rather than reusing theirs. */
.hm-hours-7{ display:grid; grid-template-columns:84px repeat(7,1fr); gap:2px; margin-bottom:4px; }
.hm-row-7{ display:grid; grid-template-columns:84px repeat(7,1fr); gap:2px; margin-bottom:2px; align-items:center; }
/* Cédric, 2026-09-25, once he saw a real multi-week import rendered:
   "elle prend bien trop de place, il faut changer le design en
   reduisant la hauteur des lignes à juste celle du label de date, ca
   fera des rectangles mais c'est OK." .hm-cell's own aspect-ratio:1
   (above) is exactly what caused this — with only 7 wide columns
   instead of 24 narrow ones, a square cell here is MUCH taller than
   in the hourly heatmaps, and that height repeats once per real
   calendar week in the import, compounding fast for a multi-month
   period. Overridden here, scoped to .hm-row-7 only (the hourly
   heatmaps keep their real square cells, never asked to change):
   a fixed height matching .hm-day-label's own single line (11px
   font) instead of a width-driven square — deliberately short,
   rectangular cells, exactly as asked. */
.hm-row-7 .hm-cell{ aspect-ratio:auto; height:20px; min-height:0; }

.tl-header{ display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:4px; }
.tl-nav{ display:flex; align-items:center; gap:10px; }
.tl-window-label{ font-size:12.5px; font-weight:600; color:var(--text); min-width:150px; text-align:center; }
.tl-ruler{ position:relative; height:22px; border-bottom:1px solid var(--line); margin-top:10px; }
.tl-tick{ position:absolute; top:0; bottom:0; border-left:1px solid var(--line); }
.tl-tick-edge{ border-left-color:var(--gray); }
.tl-tick-minor{ border-left-style:dashed; opacity:.5; }
.tl-tick-label{ position:absolute; left:2px; top:0; font-size:10px; color:var(--gray); white-space:nowrap; }
.tl-track{ position:relative; height:64px; background:var(--bg); border-radius:8px; overflow:hidden; margin-top:2px; }
.tl-track-wrap{ position:relative; }
/* Réglette de coupures dédiée — Cédric, 2026-08-25 : "la
   representation des coupures pub dans frise est finalemnt pas tres
   visible et est cachée quand on selectionne un programme." Sa
   propre bande au-dessus de .tl-track (pas un sibling absolute
   superposé dessus comme l'ancien .tl-adbreaks-overlay) — plus aucun
   risque qu'un .tl-block-active (z-index:3) passe visuellement
   par-dessus, quel que soit un futur changement de z-index ailleurs.
   Ambre plutôt que bleu (déjà très utilisé ailleurs dans l'app pour
   d'autres éléments), ligne plus épaisse (5px, pas 2px). Aperçu
   visuel validé par Cédric avant implémentation. */
.tl-adbreaks-ruler{ position:relative; height:11px; margin-top:6px; background:var(--bg); border-radius:4px 4px 0 0; overflow:hidden; }
.tl-adbreak-line{ position:absolute; top:3px; height:5px; border-radius:2px; background:var(--amber); }
.tl-adbreak-dot{ position:absolute; top:1.5px; width:8px; height:8px; margin-left:-4px; border-radius:50%; background:var(--amber); border:2px solid var(--surface); }
.splayer-box{ position:relative; background:#000; border-radius:8px; overflow:hidden; }
.splayer-controls{ position:absolute; left:0; right:0; bottom:0; display:flex; align-items:center; gap:8px; padding:18px 10px 8px; background:linear-gradient(transparent, rgba(0,0,0,.55)); opacity:.85; transition:opacity .15s; }
.splayer-box:hover .splayer-controls{ opacity:1; }
.splayer-controls .icon-btn{ margin:0; background:rgba(0,0,0,.45); color:#fff; border-color:rgba(255,255,255,.35); }
.splayer-time{ font-size:12px; color:#fff; font-variant-numeric:tabular-nums; }
/* Missing marker: calendar break announced while a session watched, no SCTE-35 seen. */
.tl-adbreak-line.tl-adbreak-missing, .tl-adbreak-dot.tl-adbreak-missing{ background:var(--red); }
/* Stream tab — player, charts, inspector. */
.splayer-session-label{ font-weight:600; font-size:13px; }
.splayer-bar{ display:flex; align-items:center; gap:10px 14px; flex-wrap:wrap; margin-bottom:10px; }
.splayer-bar .status-line{ margin:0; min-height:0; line-height:1.2; }
.splayer-bar > *{ margin-top:0; margin-bottom:0; }
.splayer-session-label, .splayer-meta{ line-height:1.2; }
.splayer-meta{ display:flex; align-items:center; gap:14px; color:var(--gray); font-size:12.5px; white-space:nowrap; }
.splayer-quality{ display:flex; align-items:center; gap:8px; color:var(--gray); font-size:12px; margin-left:auto; }
.splayer-live{ color:var(--red); font-weight:700; letter-spacing:.04em; }
.splayer-quality select{ padding:4px 8px; border:1px solid var(--line); border-radius:8px; background:var(--surface); color:var(--text); }
.splayer-chart-grid{ display:grid; grid-template-columns:repeat(auto-fit,minmax(300px,1fr)); gap:18px; }
.splayer-chart-title{ font-size:12px; font-weight:600; color:var(--gray); margin:2px 0 4px; }
.sc-chart{ width:100%; height:auto; display:block; }
.sc-grid{ stroke:var(--line); stroke-width:1; }
.sc-axis{ fill:var(--gray); font-size:10px; }
.sc-spark{ width:100%; height:28px; display:block; }
.sc-legend{ display:flex; flex-wrap:wrap; gap:14px; font-size:11px; color:var(--gray); margin-top:4px; }
.sc-legend span{ display:inline-flex; align-items:center; gap:5px; }
.sc-sw{ display:inline-block; width:10px; height:10px; border-radius:2px; }
.sc-bars{ display:flex; flex-direction:column; gap:6px; margin-top:6px; max-width:460px; }
.sc-bar-row{ display:grid; grid-template-columns:34px 1fr 58px; align-items:center; gap:8px; font-size:12px; }
.sc-bar-track{ height:8px; background:var(--bg); border-radius:4px; overflow:hidden; }
.sc-bar-fill{ display:block; height:100%; background:var(--blue); border-radius:4px; }
.sc-bar-val{ text-align:right; color:var(--gray); }
.splayer-bottom-body{ margin-top:12px; }
.splayer-ov{ display:flex; flex-wrap:wrap; gap:18px; margin-bottom:10px; font-size:13px; }
.splayer-pre{ font-size:11px; background:var(--bg); padding:10px; border-radius:8px; overflow:auto; max-height:320px; white-space:pre-wrap; word-break:break-all; }
.splayer-row-fail td{ color:var(--red); }
.splayer-detail{ display:flex; flex-direction:column; gap:6px; font-size:12.5px; }
.splayer-detail-row.hidden{ display:none; }
.splayer-detail-row td{ background:var(--bg); }
.splayer-frise-nav{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.splayer-frise-label{ font-size:12.5px; font-weight:600; }
.sc-prog-label{ fill:var(--text); font-size:11px; pointer-events:none; }
.scte-state{ padding:8px 12px; border-radius:6px; border-left:3px solid var(--gray); background:var(--surface-2, rgba(128,128,128,.08)); margin-bottom:6px; font-size:13px; }
.scte-state-content{ border-left-color:#2f9e6f; }
.scte-state-break{ border-left-color:#e0a526; }
.scte-counts{ font-size:12px; color:var(--gray); margin-bottom:8px; }
.scte-pill{ display:inline-block; min-width:34px; text-align:center; padding:1px 8px; border-radius:10px; font-size:11px; font-weight:700; }
.scte-pill-out{ background:rgba(224,165,38,.18); color:#e0a526; }
.scte-pill-in{ background:rgba(47,158,111,.18); color:#2f9e6f; }
.scte-detail{ padding:6px 0 10px; }
.scte-src-title{ font-size:12px; font-weight:600; color:var(--gray); margin:6px 0 2px; }
.scte-fields{ display:grid; grid-template-columns:max-content 1fr; gap:2px 14px; margin:0; font-size:12px; }
.scte-fields dt{ color:var(--gray); }
.scte-fields dd{ margin:0; word-break:break-all; }
.scte-raw{ margin:6px 0 0; padding:6px 8px; font-size:11px; white-space:pre-wrap; word-break:break-all; background:rgba(128,128,128,.08); border-radius:4px; max-height:120px; overflow:auto; }
.splayer-scroll{ max-height:410px; overflow-y:auto; }
.splayer-scroll thead th{ position:sticky; top:0; background:var(--surface); z-index:1; }
.splayer-chev{ width:20px; color:var(--gray); }
/* Second lane: SCTE-35 markers actually seen in the stream. */
.tl-streambreaks-ruler{ position:relative; height:11px; background:var(--bg); overflow:hidden; }
.tl-streambreak-dot{ position:absolute; top:1.5px; width:8px; height:8px; margin-left:-4px; border-radius:50%; border:2px solid var(--surface); box-sizing:content-box; }
.tl-streambreak-dot.ok{ background:var(--green); }
.tl-streambreak-dot.shift{ background:var(--amber); }
.tl-streambreak-dot.extra{ background:var(--blue); }
.tl-stream-legend{ display:flex; flex-wrap:wrap; gap:14px; font-size:11px; color:var(--gray); margin:4px 0 2px; }
.tl-sl-item{ display:inline-flex; align-items:center; gap:5px; }
.tl-sl-item .tl-streambreak-dot{ position:static; margin:0; }
.tl-sl-line{ position:static !important; display:inline-block; width:14px; height:5px; }
.tl-block{ position:absolute; top:0; bottom:0; display:flex; align-items:center; gap:6px; padding:4px 6px; overflow:hidden; box-sizing:border-box; border:1px solid var(--gray); border-radius:3px; background:var(--surface); cursor:pointer; }
.tl-block:hover{ background:var(--line); border-color:var(--accent); z-index:2; }
.tl-block-active{ border-color:var(--gold); border-width:2px; background:var(--line); z-index:3; }
.tl-block-img{ width:40px; height:22px; object-fit:cover; border-radius:3px; flex-shrink:0; background:var(--line); }
.tl-block-img-broken{ visibility:hidden; }
.tl-block-noimg{ width:40px; height:22px; border-radius:3px; flex-shrink:0; background:var(--line); }
.tl-block-title{ font-size:10.5px; line-height:1.25; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

.tl-details{ display:flex; gap:14px; margin-top:12px; padding:12px; background:var(--bg); border-radius:8px; }
.audit-chart-wrap{ margin-bottom:14px; }
.audit-chart-title{ font-size:12px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--gray); margin-bottom:6px; }
.audit-chart-legend{ display:flex; flex-wrap:wrap; gap:6px 18px; font-size:12.5px; margin-bottom:6px; }
.audit-chart-legend i{ display:inline-block; width:10px; height:10px; border-radius:2px; margin-right:6px; vertical-align:-1px; }
.audit-chart-legend b{ font-weight:700; }
.dna-pcards-label{ font-size:11.5px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--gray); margin:14px 0 8px; }
.dna-pcards{ display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:10px; }
.dna-pcard{ min-width:0; }
.dna-pcard-img{ position:relative; width:100%; aspect-ratio:16/9; border-radius:8px; overflow:hidden; background:var(--line); }
.dna-pcard-img img{ width:100%; height:100%; object-fit:cover; display:block; }
.dna-pcard-badge{ position:absolute; left:6px; bottom:6px; background:rgba(0,0,0,.72); color:#fff; border:0; }
.dna-pcard-title{ font-size:12.5px; font-weight:600; margin-top:6px; line-height:1.25; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.dna-pcard-meta{ font-size:11.5px; color:var(--gray); margin-top:2px; }
.tl-details-img{ width:160px; flex-shrink:0; }
.tl-details-img img{ width:100%; aspect-ratio:16/9; object-fit:cover; border-radius:6px; background:var(--line); display:block; }
.tl-details-body{ flex:1; min-width:0; }
.tl-details-title{ font-family:'Fraunces',serif; font-weight:600; font-size:14px; margin-bottom:2px; }
.tl-details-subtitle{ font-size:12px; color:var(--gray); margin-bottom:6px; }
.tl-details-meta{ font-size:11.5px; color:var(--gray); }
.tl-details-desc{ font-size:12.5px; line-height:1.5; margin-top:8px; }
.tl-details-adbreaks{ margin-top:10px; padding-top:8px; border-top:1px solid var(--line); }
.tl-details-adbreaks-title{ font-size:11px; font-weight:600; color:var(--gray); text-transform:uppercase; letter-spacing:.02em; margin-bottom:4px; }
.tl-details-adbreaks-list{ list-style:none; margin:0; padding:0; font-size:12px; color:var(--text); display:flex; flex-direction:column; gap:2px; }

.tl-block-narrow{ padding:0; gap:0; border-width:0 1px; background:var(--gray); }
.tl-block-narrow .tl-block-img, .tl-block-narrow .tl-block-noimg, .tl-block-narrow .tl-block-title{ display:none; }
.tl-block-narrow.tl-block-active{ border-width:0 2px; }
.tl-block-error{ border-bottom:3px solid var(--red); }
.tl-block-error.tl-block-active{ border-color:var(--gold); border-bottom-color:var(--red); }

/* Toggle Frise/Semaine — Cédric, 2026-08-26 : "je voudrais avoir une
   option pour voir une semaine complete, sous la forme d'un
   calendrier [...] ok pour mettre le toggle, par contre jsute frise /
   semaine [...] et frise selectionné par defaut." Même registre
   visuel que .view-toggle déjà utilisé dans l'aperçu validé
   (apercu-calendrier-hebdomadaire.html), pas un nouveau motif de
   sélection inventé pour l'occasion. */
.view-toggle{ display:flex; border:1px solid var(--line); border-radius:8px; overflow:hidden; flex-shrink:0; }
.view-toggle-btn{ font-family:'Outfit',sans-serif; font-size:12px; font-weight:600; padding:6px 12px; border:none; background:var(--surface); color:var(--gray); cursor:pointer; }
.view-toggle-btn.active{ background:var(--navy); color:#fff; }

/* Vue Semaine — grille calendrier 7 jours × heures, jamais visible en
   même temps que la Frise (une seule carte, un seul contenu affiché à
   la fois — voir renderTimeline, client/timeline.js). Même échelle
   (45px/heure) et même logique de code couleur (normal/rediffusion/
   erreur) que l'aperçu validé par Cédric avant implémentation. */
.week-cal-wrap{ overflow-y:auto; max-height:640px; border:1px solid var(--line); border-radius:8px; position:relative; margin-top:4px; }
.week-cal-grid{ display:grid; grid-template-columns:44px repeat(7, 1fr); position:relative; }
.week-cal-day-head{ position:sticky; top:0; z-index:3; background:var(--surface); border-bottom:1px solid var(--line); padding:6px 4px; text-align:center; }
.week-cal-day-head.corner{ background:var(--bg); }
.week-cal-day-head .dow{ font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:.03em; color:var(--gray); }
.week-cal-day-head .dom{ font-family:'Fraunces',serif; font-size:14px; font-weight:600; margin-top:1px; }
.week-cal-day-head.is-today{ background:rgba(255,204,0,.08); }
.week-cal-day-head.is-today .dom{ color:var(--navy); }
.week-cal-hour-col{ border-right:1px solid var(--line); position:relative; }
.week-cal-hour-label{ position:absolute; right:5px; font-size:9px; color:var(--gray); background:var(--surface); padding:0 2px; }
.week-cal-day-col{ border-right:1px solid var(--line); position:relative; background-image:repeating-linear-gradient(to bottom, var(--line) 0, var(--line) 1px, transparent 1px, transparent 44px); }
.week-cal-day-col:last-child{ border-right:none; }
.week-cal-block{ position:absolute; left:1px; right:1px; border-radius:4px; padding:2px 5px; font-size:10px; line-height:1.2; overflow:hidden; cursor:pointer; border-left:3px solid var(--blue); background:#eaf0fc; color:var(--text); }
.week-cal-block:hover{ filter:brightness(0.97); }
.week-cal-block .t{ font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.week-cal-block .h{ opacity:.7; font-size:9px; }
.week-cal-block.error{ border-left-color:var(--red); background:#fbeaea; }
.week-cal-block.short .t{ white-space:nowrap; }
:root[data-theme="dark"] .week-cal-block{ background:#1f2f52; color:var(--text); border-left-color:var(--blue); }
:root[data-theme="dark"] .week-cal-block:hover{ filter:brightness(1.2); }
:root[data-theme="dark"] .week-cal-block.error{ background:#4a2a31; border-left-color:var(--red); }
:root[data-theme="dark"] .week-cal-day-head.is-today .dom{ color:var(--gold); }
:root[data-theme="dark"] .week-cal-day-head.is-today{ background:rgba(255,204,0,.14); }
.week-cal-now-line{ position:absolute; left:0; right:0; height:0; border-top:2px solid var(--red); z-index:2; }
.week-cal-now-line::before{ content:''; position:absolute; left:-4px; top:-4px; width:8px; height:8px; border-radius:50%; background:var(--red); }

.analyse-channel-header{ margin-bottom:14px; padding:10px 16px; background:var(--surface); border:1px solid var(--line); border-radius:10px; display:flex; align-items:center; gap:12px; }
.analyse-channel-header-main{ flex:1; min-width:0; display:flex; flex-wrap:wrap; align-items:center; column-gap:12px; row-gap:6px; }
.analyse-channel-title-row{ display:flex; align-items:center; gap:10px; flex:0 1 auto; }
.analyse-channel-logo{ width:36px; height:36px; border-radius:50%; object-fit:cover; flex-shrink:0; background:var(--line); }
.analyse-channel-name{ font-family:'Fraunces',serif; font-size:20px; font-weight:600; margin:0; min-width:0; }
.analyse-channel-error-badge{ flex-shrink:0; }
.analyse-channel-meta-row{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; flex:1 1 auto; margin-top:0; }
/* Right-justified via the parent header's flex layout (this is the
   second, non-stretching flex item after .analyse-channel-header-main's
   flex:1). No fixed width/height: align-self:stretch (matching the
   parent's own align-items:stretch, kept explicit for clarity) makes
   this match whatever height the header block naturally renders at —
   title + meta rows on the left, whatever that ends up being — and
   aspect-ratio then derives the width FROM that stretched height,
   rather than the other way around. This is what keeps the player in
   proportion at any header height instead of a hardcoded size that
   would look right at one height and wrong at another. */
.analyse-channel-player-inline{ position:relative; display:flex; align-self:stretch; aspect-ratio:16/9; border-radius:8px; overflow:hidden; flex:0 0 auto; background:#000; }
.analyse-channel-player-inline .video-js{ width:100%; height:100%; }
.analyse-channel-player-controls{ position:absolute; inset:0; display:flex; align-items:center; justify-content:center; gap:10px; }
.analyse-channel-player-btn{ background:rgba(0,0,0,.55); color:#fff; border:none; border-radius:50%; width:34px; height:34px; display:flex; align-items:center; justify-content:center; font-size:15px; line-height:1; padding:0; cursor:pointer; }
.analyse-channel-player-btn:hover{ background:rgba(0,0,0,.8); }
.analyse-channel-chip{ font-size:11.5px; color:var(--gray); background:var(--bg); border-radius:999px; padding:4px 11px; }
.analyse-channel-chip-error{ color:var(--red); }
#analyseRefreshBtn{ flex-shrink:0; margin-left:auto; }
.analyse-channel-id-row{ font-size:10.5px; color:var(--gray); margin-top:0; opacity:.7; }
/* ID et UUID (identifiants techniques, copiables d'un clic) : repliés
   derrière une pastille « ID » pour ne pas coûter une ligne de plus
   dans le cartouche ; la bulle s'ouvre par-dessus le contenu. */
.analyse-channel-ids{ position:relative; font-size:10.5px; color:var(--gray); }
.analyse-channel-ids summary{ cursor:pointer; list-style:none; opacity:.7; padding:2px 8px; border:1px solid var(--line); border-radius:999px; }
.analyse-channel-ids summary::-webkit-details-marker{ display:none; }
.analyse-channel-ids > .analyse-channel-id-row{ position:absolute; left:0; z-index:20; margin:0; padding:4px 8px; white-space:nowrap; opacity:1; background:var(--surface); border:1px solid var(--line); border-radius:6px; }
.analyse-channel-ids > .analyse-channel-id-row:nth-of-type(1){ top:24px; }
.analyse-channel-ids > .analyse-channel-id-row:nth-of-type(2){ top:52px; }
.analyse-channel-id-value{ font-family:monospace; user-select:all; cursor:text; }

/* Bandeau latéral fixe (sélecteur de chaîne unique depuis 1.10.2) — Cédric, 2026-08-25 :
   "construire un bloc séparé vertical, fixe [...] chaque ligne etant
   clickable pour ainsi choisir quelle chaine visualiser dans le
   panneau de rooite qui contient alors le reste de la page." Layout
   colonnes : bandeau des chaînes, barre d'onglets (.tabs), puis
   .app-main (flex:1) avec le cartouche et le contenu de l'onglet. */
.app-layout{ display:flex; align-items:flex-start; gap:20px; }
.app-main{ flex:1; min-width:0; }
.channel-sidebar{ flex:0 0 244px; width:244px; background:var(--surface); border:1px solid var(--line); border-radius:10px; overflow:hidden; position:sticky; top:16px; max-height:calc(100vh - 32px); display:flex; flex-direction:column; }
.platform-picker{ display:flex; flex-wrap:wrap; gap:6px; }
.platform-chip{ display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border:1px solid var(--line); border-radius:999px; font-size:13px; cursor:pointer; user-select:none; }
.platform-chip.on{ background:var(--accent-soft, rgba(80,120,255,.14)); border-color:var(--accent, #5078ff); }
.platform-chip input{ margin:0; }
.channel-platform-filter{ padding:8px 10px; border-bottom:1px solid var(--line); flex-shrink:0; }
.channel-platform-filter select{ width:100%; font-size:12px; padding:5px 8px; }
.channel-sidebar-head{ padding:12px 14px; font-family:'Fraunces',serif; font-size:14px; font-weight:600; border-bottom:1px solid var(--line); flex-shrink:0; }
#channelSidebarCount{ font-weight:400; color:var(--gray); }
.channel-sidebar-list{ overflow-y:auto; flex:1 1 auto; min-height:0; }
/* Lecteur simple, en bas du bandeau (coin bas gauche) : visible quel que
   soit l'onglet. Vide (aucune chaîne chargée / pas de flux) : masqué. */
.channel-sidebar-clock{ --clock-h:34px; flex:0 0 auto; margin:10px 10px 0; padding:10px 8px 6px; border:1px solid var(--line); border-radius:12px; background:var(--surface); text-align:center; user-select:none; }
.clock-digits{ display:flex; justify-content:center; align-items:center; gap:3px; color:var(--text); }
.clock-digit{ height:var(--clock-h); width:auto; flex:0 0 auto; transform:skewX(-5deg); }
.clock-colon{ height:var(--clock-h); width:auto; flex:0 0 auto; }
.clock-zone{ -webkit-appearance:none; appearance:none; display:block; width:100%; margin-top:4px; padding:2px 16px 2px 4px; border:none; background:transparent; color:var(--text); font:inherit; font-size:13px; text-align:center; text-align-last:center; cursor:pointer; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='5' viewBox='0 0 8 5'%3E%3Cpath d='M1 1l3 3 3-3' fill='none' stroke='%238b93a8' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-repeat:no-repeat; background-position:right 4px center; }
.clock-zone:focus-visible{ outline:2px solid var(--accent); outline-offset:1px; border-radius:6px; }
.rail-col .channel-sidebar-clock{ --clock-h:20px; margin:0; padding:7px 4px 4px; }
.rail-col .clock-digits{ gap:1px; }
.rail-col .clock-zone{ font-size:10px; padding-right:12px; }
.channel-sidebar-clock + .channel-sidebar-player{ border-top:none; }
.channel-sidebar-player{ flex:0 0 auto; border-top:1px solid var(--line); }
.channel-sidebar-player:empty{ display:none; }
.channel-sidebar-player .analyse-channel-player-inline{ display:flex; align-self:auto; margin:10px; }
.channel-sidebar-player .analyse-channel-chip{ display:inline-block; margin:10px; }
.channel-add-row{ display:block; width:100%; text-align:left; padding:10px 14px; font-family:'Outfit',sans-serif; font-size:12.5px; font-weight:600; color:var(--gray); background:none; border:none; border-top:1px solid var(--line); cursor:pointer; }
.channel-add-row:hover{ color:var(--gold); background:var(--bg); }
.channel-sidebar-empty{ padding:12px 14px; margin:0; }
.channel-row{ display:grid; grid-template-columns:36px 1fr; grid-template-rows:auto auto; column-gap:10px; row-gap:1px; padding:10px 14px; border-bottom:1px solid var(--line); cursor:pointer; align-items:start; background:none; border-left:none; border-right:none; border-top:none; width:100%; text-align:left; font-family:'Outfit',sans-serif; color:var(--text); }
.channel-sidebar-list .channel-row:last-child{ border-bottom:none; }
.channel-row:hover{ background:var(--bg); }
/* Marqueur "chaîne actuellement sélectionnée" — Cédric, 2026-08-25 :
   "pour la chaine selectionnée, fait une ligne 'jaune or' horizontale
   basse pour la marque." Même code couleur que le soulignement des
   onglets actifs déjà utilisé ailleurs dans l'app (var(--gold)) — pas
   un nouveau motif de sélection inventé pour l'occasion. */
.channel-row.active{ border-bottom:3px solid var(--gold); padding-bottom:8px; }
/* Cédric, 2026-08-26 : "ajouter un barre vertiacale gauche de
   bordure pour chaque cellule dont la date de refresh est superieure
   à 1J, couleur: orange." Une chaîne jamais vérifiée (lastCheckedAt
   null) compte aussi comme "> 1 jour" — voir renderChannelSidebar
   (client/channels.js) pour le vrai calcul, réutilise le même seuil
   24h déjà utilisé par fmtRelativeSince pour basculer "il y a Nh" en
   "il y a Nj". border-left explicite (pas juste ajoutée) puisque
   .channel-row pose déjà border-left:none par défaut — cette classe
   doit vraiment le regagner, pas hériter d'un état ambigu. */
.channel-row.stale{ border-left:3px solid var(--amber); padding-left:11px; }
.channel-row-logo{ grid-column:1; grid-row:1 / span 2; width:36px; height:36px; border-radius:6px; background:var(--line); overflow:hidden; align-self:center; }
.channel-row-logo img{ width:100%; height:100%; object-fit:cover; display:block; }
.channel-row-top{ grid-column:2; grid-row:1; display:flex; justify-content:space-between; align-items:baseline; gap:6px; min-width:0; }
.channel-row-name{ font-size:12.5px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.channel-fav{ display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; flex-shrink:0; cursor:pointer; color:var(--gray); border-radius:3px; }
.channel-fav svg{ fill:none; stroke:currentColor; }
.channel-fav:hover{ color:var(--gold); }
.channel-fav.on{ color:#f5c518; }
.channel-fav.on svg{ fill:#f5c518; stroke:#f5c518; }
.channel-fav:focus-visible{ outline:2px solid var(--gold); outline-offset:1px; }
.channel-row-checked{ font-size:10px; color:var(--gray); flex-shrink:0; white-space:nowrap; display:flex; align-items:center; gap:3px; }
.channel-row-bottom{ grid-column:2; grid-row:2; display:flex; justify-content:space-between; align-items:baseline; gap:6px; min-width:0; }
.channel-row-epg{ font-size:10.5px; color:var(--gray); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.channel-row-epg-max{ font-size:10px; color:var(--gray); flex-shrink:0; white-space:nowrap; }
.channel-row-epg-max.epg-low-runway{ color:var(--red); font-weight:600; }
.channel-row-error-dot{ width:6px; height:6px; border-radius:50%; background:var(--red); display:inline-block; flex-shrink:0; }

/* Petit écran : bandeau des chaînes puis barre d'onglets passent
   au-dessus du contenu ; la barre d'onglets redevient une rangée
   défilable au doigt (une pastille par onglet, toujours à un tap). */
@media (max-width:760px){
  .app-layout{ flex-direction:column; align-items:stretch; gap:12px; }
  .channel-sidebar{ flex:none; width:auto; position:static; max-height:none; }
  .channel-sidebar-list{ max-height:220px; }
  .rail-col, .app-layout.single-channel .rail-col, .app-layout.single-channel .rail-col .tabs{ flex:none; width:auto; position:static; }
  .vu-track{ height:140px; }
  .tabs{ flex:none; width:auto; position:static; flex-direction:row; overflow-x:auto; -webkit-overflow-scrolling:touch; scrollbar-width:thin; }
  .tab{ width:auto; min-width:68px; flex-shrink:0; border-left:none; border-bottom:3px solid transparent; }
  .tab.active{ border-bottom-color:var(--gold); }
}
`;
