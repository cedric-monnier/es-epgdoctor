// help.js — a complete, standalone help page describing EPG Mastermind:
// what the system does end to end, what each tab is for, how the key
// mechanisms actually work, and a reference table of endpoints.
// Served directly at GET /help (index.js), public — no session
// needed, same "documentation is free to read" posture as
// /v1/api/docs.
//
// Cédric, 2026-08-25: "ajoute dans le header un bouton avec une icone
// help, qui amene sur une page d'aide complete qui decrit le systeme
// et presente les pages et composants. inspire toi de cette
// structure de page: https://es-adserving.cedric-monnier.workers.dev/#help"
// That specific page is behind a login this session can't reach, but
// the same author's own es-shoppable/help.html (already built,
// shipped, and validated by Cédric in an earlier session) uses the
// exact structure being asked for here: an anchored table of
// contents, a text-diagram system overview, a per-screen "who uses
// what" section, key mechanisms explained in depth (not just named),
// an endpoint reference table, and a closing "is everything running"
// pointer to the real diagnostic surface. Same shape, this app's own
// real content — not a copy-paste of the shoppable domain's own
// wording.
//
// Same design tokens as the rest of this app (styles.js: navy/gold,
// Fraunces/Outfit/EB Garamond) rather than reusing es-shoppable's
// palette blindly — and, unlike that earlier page, real dark-mode
// support via [data-theme], since this app already has it. Same
// theme localStorage key ('es_shoppable_theme') across every Europa
// Specials property despite the name — deliberately shared, so the
// theme choice stays consistent for someone moving between them.

import { VERSION } from '../version.js';

export const HELP_HTML = `<!doctype html>
<html lang="fr">
<head>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comment ça marche — EPG Mastermind</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@500;600;700&family=Outfit:wght@400;500;600;700&family=EB+Garamond:ital@1&display=swap" rel="stylesheet">
<script>
  (function () {
    var saved = localStorage.getItem('es_shoppable_theme');
    var theme = saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  })();
</script>
<style>
  :root{
    --navy:#00114A; --gold:#FFCC00; --gray:#5b6270;
    --bg:#f6f7fb; --surface:#ffffff; --text:var(--navy); --line:#e7e9f2;
    --green:#2ea043; --red:#c0392b; --blue:#3b6fd6; --amber:#c9820a;
    color-scheme: light;
  }
  :root[data-theme="dark"]{
    --bg:#0d1420; --surface:#17202f; --text:#eef1fa;
    --line:#2a3548; --gray:#8b93a8; --green:#3ecf6a; --red:#ff6b5e; --blue:#7aa2f7; --amber:#e0a83e;
    color-scheme: dark;
  }
  *{ box-sizing:border-box; }
  body{ margin:0; padding:0; background:var(--bg); color:var(--text); font-family:'Outfit',-apple-system,BlinkMacSystemFont,sans-serif; line-height:1.6; }
  .topbar{ background:var(--navy); padding:12px 24px; display:flex; align-items:center; gap:12px; }
  .topbar img{ height:28px; width:auto; }
  .topbar .tagline{ font-size:11px; color:rgba(255,255,255,.65); }
  .wrap{ max-width:840px; margin:0 auto; padding:32px 24px 80px; }
  h1{ font-family:'Fraunces',serif; font-size:26px; font-weight:600; margin:0 0 6px; }
  h2{ font-family:'Fraunces',serif; font-size:19px; font-weight:600; margin:36px 0 10px; padding-top:8px; border-top:1px solid var(--line); }
  h3{ font-family:'Fraunces',serif; font-size:15px; font-weight:600; margin:20px 0 8px; }
  p{ margin:0 0 12px; font-size:14px; }
  p.sub{ font-size:15px; color:var(--gray); margin:0 0 28px; }
  ul, ol{ margin:0 0 12px; padding-left:22px; font-size:14px; }
  li{ margin-bottom:4px; }
  code{ font-family:ui-monospace,'SF Mono',Consolas,monospace; font-size:12.5px; background:var(--bg); border:1px solid var(--line); border-radius:4px; padding:1px 5px; }
  .toc{ background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:16px 20px; margin:24px 0 32px; }
  .toc h3{ margin:0 0 10px; }
  .toc ol{ margin:0; padding-left:20px; columns:2; column-gap:24px; }
  .toc a{ color:var(--text); text-decoration:none; font-size:13.5px; }
  .toc a:hover{ text-decoration:underline; }
  .flow{ display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:16px 0; font-size:12.5px; }
  .flow-step{ background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:8px 12px; font-weight:500; }
  .flow-arrow{ color:var(--gray); font-size:14px; }
  .card-grid{ display:grid; grid-template-columns:repeat(auto-fit, minmax(230px, 1fr)); gap:14px; margin:16px 0 20px; }
  .tool-card{ background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:16px 18px; }
  .tool-card h3{ margin:0 0 6px; font-size:14.5px; }
  .tool-card p{ margin:0; font-size:13px; color:var(--gray); }
  .badge-row{ display:flex; gap:8px; margin-bottom:10px; }
  .badge{ display:inline-block; font-size:10.5px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; padding:3px 9px; border-radius:99px; }
  .badge-primary{ background:rgba(59,111,214,.12); color:var(--blue); }
  .badge-secondary{ background:rgba(91,98,112,.14); color:var(--gray); }
  table.ref{ width:100%; border-collapse:collapse; font-size:12.5px; margin:12px 0 20px; }
  table.ref th{ text-align:left; font-size:10.5px; text-transform:uppercase; letter-spacing:.04em; color:var(--gray); font-weight:600; padding:8px 10px; border-bottom:1px solid var(--line); white-space:nowrap; }
  table.ref td{ padding:9px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
  table.ref tr:last-child td{ border-bottom:none; }
  .note{ background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:10px 14px; font-size:13px; color:var(--gray); margin:10px 0 16px; }
  .footer-note{ margin-top:48px; padding-top:16px; border-top:1px solid var(--line); font-size:12px; color:var(--gray); }
  a.back{ color:var(--blue); text-decoration:none; font-size:13px; }
  a.back:hover{ text-decoration:underline; }
</style>
</head>
<body>

<div class="topbar">
  <img src="https://production.content.okast.tv/359f424f-5d1d-4053-9acd-ff5c4143d8fc/storefront_projects/db700d18-f639-404e-b72c-8f560a838ed6/logo_fr_2026.3.2_10.50.13/original.png" alt="Europa Specials" onerror="this.style.display='none'">
  <span class="tagline">EPG Mastermind — Build ${VERSION}</span>
</div>

<div class="wrap">
  <a class="back" href="/">&larr; Retour à l'application</a>
  <h1>Comment fonctionne EPG Mastermind</h1>
  <p class="sub">Un guide de référence sur ce que fait ce système, ce que montre chaque onglet, comment les mécanismes clés fonctionnent, et où trouver chaque endpoint.</p>

  <div class="toc">
    <h3>Sommaire</h3>
    <ol>
      <li><a href="#overview">Vue d'ensemble</a></li>
      <li><a href="#tabs">Les huit onglets</a></li>
      <li><a href="#navigation">Navigation et interface</a></li>
      <li><a href="#check">Comment un check fonctionne</a></li>
      <li><a href="#dna">Comment l'ADN de la chaîne est calculé</a></li>
      <li><a href="#iab">Mapping IAB : automatique, mots-clés, manuel</a></li>
      <li><a href="#ads">Charge publicitaire et écart entre coupures</a></li>
      <li><a href="#imports">Importer ses données : SCTE, as run, ordre à suivre</a></li>
      <li><a href="#time">Fuseaux horaires et conventions</a></li>
      <li><a href="#retention">Conservation des données</a></li>
      <li><a href="#adserver">Comment l'Ad Server consulte ces données</a></li>
      <li><a href="#reference">Référence des endpoints</a></li>
      <li><a href="#status">Le système tourne-t-il ?</a></li>
      <li><a href="#slack">Notifications Slack</a></li>
    </ol>
  </div>

  <h2 id="overview">1. Vue d'ensemble</h2>
  <p>EPG Mastermind lit un flux de programmation (EPG) — XML ou JSON, publié par un fournisseur de contenu — le normalise vers un format pivot commun, le diagnostique (titres manquants, horaires invalides, chevauchements...), puis conserve chaque relevé en base pour construire, dans le temps, une vraie vue analytique de la chaîne : tendances de programmation, taux de répétition, mix de catégories, charge publicitaire. Cette même donnée, une fois enrichie de tags IAB, est ensuite exposée à l'Ad Server via une API dédiée pour éclairer sa décision publicitaire.</p>
  <div class="flow">
    <span class="flow-step">Flux source (XML/JSON)</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">Normalisation</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">Diagnostic Doctor</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">Persistance D1</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">ADN de la chaîne</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">Tags IAB</span><span class="flow-arrow">&rarr;</span>
    <span class="flow-step">API Ad Server</span>
  </div>
  <p>Chaque étape est indépendante et consultable séparément — un check ponctuel n'exige pas d'avoir mémorisé la chaîne au préalable, et l'historique en base reste consultable même longtemps après le dernier check.</p>

  <h2 id="tabs">2. Les huit onglets</h2>
  <div class="card-grid">
    <div class="tool-card">
      <h3>Check</h3>
      <p>Analyse ponctuelle d'un flux — URL ou contenu collé directement. Normalise, diagnostique, affiche le rapport complet (validité, complétude des métadonnées, problèmes détectés, moteur de règles qualité). Le point d'entrée pour toute nouvelle chaîne.</p>
    </div>
    <div class="tool-card">
      <h3>Analyse</h3>
      <p>L'ADN de la chaîne — tendances sur plusieurs semaines, pas juste le dernier relevé : format &amp; rythme, rotation, daypart, répartition thématique, franchises, programmes les plus rediffusés. Trois vues complémentaires : Frise (un jour, linéaire, détaillée), Semaine (grille calendrier 7&nbsp;jours&nbsp;&times;&nbsp;heures avec les vrais titres) et Heatmap (7&nbsp;jours, densité/fraîcheur/qualité agrégées). Mapping IAB automatique et récapitulatif persistant. Le passé de l'EPG peut être reconstitué par l'import d'un rapport « as run » du playout (section 8).</p>
    </div>
    <div class="tool-card">
      <h3>Programmes</h3>
      <p>Intelligence par titre — exposition (diffusions, temps d'antenne, part de la chaîne), rotation (intervalle de rediffusion), contexte de programmation (voisins habituels), environnement publicitaire, tags IAB par titre.</p>
    </div>
    <div class="tool-card">
      <h3>Stream</h3>
      <p>Analyse technique du flux HLS de la chaîne : ladder de qualité, conformité de la playlist, vérification réelle des segments (codecs, durée mesurée contre durée déclarée) et lecture des marqueurs SCTE-35 sur un échantillon de segments.</p>
    </div>
    <div class="tool-card">
      <h3>Ads</h3>
      <p>Profil de charge publicitaire à partir des coupures importées : charge par jour et par heure (graphique en barres, navigation par semaine), écart entre coupures par rapport à la cible des plateformes, heatmaps, taux de remplissage Ad Server, croisement EPG&nbsp;&times;&nbsp;charge publicitaire et pistes calculées automatiquement (observations à seuils, jamais un jugement). C'est aussi ici que s'importent les fichiers de coupures SCTE et le rapport « as run » (sections 7 et 8).</p>
    </div>
    <div class="tool-card">
      <h3>Monétisation</h3>
      <p>Revenus publicitaires réellement générés, rapportés par un partenaire de distribution (import d'un fichier Excel par plateforme : Rakuten, Xiaomi, TCL...) : calendrier de revenus, tendance, répartition par device. Y figure aussi la publicité réelle heure par heure vue par le SSAI Broadpeak (insertions, impressions, impressions par coupure), pour les chaînes dont le serviceId est renseigné. À distinguer de l'onglet Ads, qui décrit l'inventaire programmé, pas l'argent gagné.</p>
    </div>
    <div class="tool-card">
      <h3>Users</h3>
      <p>Gestion des comptes internes et de leur accès par chaîne — qui peut voir/analyser quoi. Présence en ligne visible pour les utilisateurs actifs.</p>
    </div>
    <div class="tool-card">
      <h3>API &amp; MCP</h3>
      <p>Clés d'accès partenaire (REST + MCP, dissociées), documentation API interactive, collection Postman, et le journal d'audit unifié de tous les accès programmatiques.</p>
    </div>
  </div>

  <h2 id="navigation">3. Navigation et interface</h2>
  <p>Au-delà de 3 chaînes mémorisées, la grille horizontale de sélection laisse place à un bandeau latéral fixe (défilement <em>sticky</em>) — logo, nom, date de dernière analyse et date EPG maximale disponible pour chaque chaîne d'un coup d'œil. Une chaîne pas rafraîchie depuis plus de 24h est marquée d'une bordure orange à gauche ; la chaîne actuellement sélectionnée, d'une ligne or en bas. En dessous ou égal à 3 chaînes, la grille classique reste inchangée.</p>
  <p>Le cartouche de chaîne (nom, fournisseur, lecteur vidéo) et la barre d'onglets restent visibles en <em>sticky</em> en haut de la page pendant le défilement d'un panneau long (Analyse notamment) — jamais besoin de remonter pour changer d'onglet ou vérifier quelle chaîne est affichée.</p>
  <p>Sélecteur de langue (FR/EN) et bascule thème clair/sombre dans l'en-tête, appliqués immédiatement sans rechargement pour les parties déjà traduites de l'interface — ce chantier avance par tranches successives, certaines zones restent en français le temps d'être couvertes.</p>

  <h2 id="check">4. Comment un check fonctionne</h2>
  <p>Un check accepte trois familles de format, détectées automatiquement — pas besoin de préciser lequel :</p>
  <ul>
    <li><strong>XMLTV générique</strong> — le format DTD standard, avec ses propres variations de terrain (identifiants multiples par balise selon la langue, icônes multiples, etc.), toutes gérées explicitement.</li>
    <li><strong>XMLTV "Playout"</strong> — une variante distincte, reconnue à la présence de <code>&lt;subtitle&gt;</code> (sans tiret) plutôt que <code>&lt;sub-title&gt;</code>.</li>
    <li><strong>OKAST JSON</strong> — le format natif de la plateforme de contenu.</li>
  </ul>
  <p>Une fois normalisé vers un pivot commun, Doctor applique ses règles de qualité (titre manquant, horaire invalide, durée nulle, chevauchements) et calcule un rapport complet. Chaque programme de ce check est ensuite conservé en base — en ajout uniquement, jamais de mise à jour : un flux réanalysé plusieurs fois ne fusionne pas avec ses relevés précédents, ce qui rend possible de comparer deux relevés dans le temps pour détecter un vrai changement.</p>

  <h2 id="dna">5. Comment l'ADN de la chaîne est calculé</h2>
  <p>Contrairement à un check ponctuel (une seule capture instantanée), l'ADN de la chaîne agrège l'historique conservé en base sur la fenêtre demandée. La bonne compréhension de ce mécanisme repose sur un point technique important : la base étant en ajout uniquement, un même programme réel peut avoir plusieurs lignes au fil des checks successifs — notamment quand son horaire est corrigé de quelques minutes entre deux relevés, ce qui arrive couramment sur un flux réel.</p>
  <p>Pour ne jamais confondre une correction d'horaire avec un nouveau programme, chaque programme reçoit une identité persistante (un identifiant interne, tolérant à ce type de dérive) dès qu'il est vu pour la première fois. La lecture agrégée s'appuie sur cette identité en priorité — la version la plus récemment vérifiée de chaque programme, peu importe l'horaire exact où elle est tombée — avec un repli sur l'horaire exact pour les rares programmes dont l'identité n'a pas pu être résolue.</p>

  <h2 id="iab">6. Mapping IAB : automatique, mots-clés, manuel</h2>
  <p>Chaque titre diffusé peut recevoir un ou plusieurs tags IAB (taxonomie IAB Content Taxonomy 3.1), utilisés par l'Ad Server pour contextualiser sa décision publicitaire. Trois mécanismes, dans l'ordre de priorité :</p>
  <ol>
    <li><strong>Mapping automatique par catégorie</strong> — la catégorie éditoriale du programme (déjà présente dans le flux source) est traduite vers un ou plusieurs codes IAB via une table de correspondance.</li>
    <li><strong>Règles mots-clés</strong> — utilisées uniquement quand un titre n'a aucune catégorie éditoriale exploitable : un mot-clé cherché dans le titre ou le sous-titre du programme (insensible à la casse) déclenche un mapping vers un code IAB donné. Gérables directement depuis l'onglet Analyse.</li>
    <li><strong>Ajustement manuel</strong> — un tag posé à la main sur un titre précis n'est jamais écrasé par un nouveau passage du mapping automatique.</li>
  </ol>
  <p>L'onglet Analyse affiche un récapitulatif persistant (titres tagués, sans tag, catégories non mappées avec leur nombre de titres concernés) et un panneau de complétion manuelle pour traiter les titres restants directement, sans devoir les chercher un par un dans l'onglet Programmes.</p>

  <h2 id="ads">7. Charge publicitaire et écart entre coupures</h2>
  <p>L'onglet Ads décrit l'<strong>inventaire programmé</strong> : combien de coupures publicitaires la chaîne place, à quelle heure, pour quelle durée. Ce n'est pas de la publicité vendue ni diffusée — le fichier source ne dit rien du remplissage ni des revenus. Les chiffres sont calculés à partir des coupures importées (section 8) : par jour, par heure et en détail pour chaque coupure.</p>
  <h3>Graphique « coupures / heure »</h3>
  <p>Un histogramme en barres verticales, une barre par heure (ou par jour si seules des données quotidiennes existent). La ligne pointillée marque la moyenne de la période ; les barres sous la moyenne sont atténuées ; la valeur du pic est inscrite au-dessus de sa barre. En vue horaire, la navigation se fait semaine par semaine ; le survol donne la date, le nombre de coupures et l'écart à la moyenne.</p>
  <h3>Écart entre coupures</h3>
  <p>Les plateformes attendent en moyenne une coupure toutes les <strong>12 minutes</strong> — c'est la cible par défaut, réglable entre 1 et 60 minutes. L'indicateur mesure le <strong>contenu vu entre deux pauses</strong> (de la <em>fin</em> d'une coupure au <em>début</em> de la suivante) ; l'écart début → début est affiché à côté, dans le tableau et sous la moyenne. Il distingue :</p>
  <ul>
    <li><strong>Sous la cible</strong> — intervalles plus courts que la cible choisie.</li>
    <li><strong>Interdit</strong> — intervalles de 5 minutes ou moins, seuil fixe : toutes les plateformes interdisent ces écarts.</li>
    <li><strong>Enchaînées</strong> — la suivante démarre au plus 30 secondes après la fin de la précédente : le spectateur voit les deux pubs d'affilée.</li>
    <li><strong>Chevauchements</strong> — une « coupure » qui démarre avant la fin de la précédente est le même marqueur SCTE redéclenché, pas une coupure de plus : elle est retirée du calcul des écarts et comptée à part, pour ne pas fausser la moyenne.</li>
  </ul>
  <p>Les trous de plus de 3 heures (donnée manquante) sont exclus des moyennes. La carte offre aussi un histogramme des écarts, une bande horaire montrant à quelles heures les écarts courts se concentrent (heure UTC), et un tableau des pires intervalles par nature.</p>
  <h3>Autres vues</h3>
  <p>La <strong>heatmap horaire</strong> montre la charge par jour et par heure ; la <strong>heatmap de remplissage</strong> confronte les coupures programmées aux décisions réelles de l'Ad Server ; le <strong>croisement EPG&nbsp;&times;&nbsp;charge</strong> relie chaque jour aux programmes diffusés. L'import n'est proposé que pour les chaînes produites par OKAST.</p>

  <h3>Synchronisation depuis OKAST</h3>
  <p>Plus besoin d'importer un fichier à la main : si la chaîne a un <strong>identifiant FAST OKAST</strong> et sa <strong>clé API OKAST</strong> (onglet Check, réglages de la chaîne, réservé aux admins ; chaque chaîne a la sienne, car elles dépendent de plateformes OKAST différentes), l'application lit la <strong>grille de diffusion</strong> chez OKAST chaque jour à 04:00 UTC — les 3 derniers jours et les 30 prochains — et met à jour les coupures. Le bouton <em>Synchroniser depuis OKAST</em> de l'onglet Ads fait la même chose tout de suite.</p>
  <ul>
    <li>Ce sont les coupures <strong>programmées</strong> par le playout, pas une mesure d'audience : les jours à venir montrent ce qui est prévu.</li>
    <li>Le passé n'est jamais effacé. Pour les jours à venir, une coupure qui a disparu de la grille est retirée.</li>
    <li>Un import CSV reste possible et se combine avec la synchro (même table, mêmes coupures).</li>
    <li>La clé de la chaîne est enregistrée à part de sa fiche et <strong>n'est jamais réaffichée</strong> ni renvoyée par l'API. Pour une chaîne sans clé propre, le secret du Worker <code>OKAST_API_KEY</code> sert de repli (chaînes Europa Specials) ; sans clé du tout, la chaîne est ignorée. En cas d'échec, un message Slack part (<code>okast.adbreaks_sync_failed</code>).</li>
  </ul>
  <h2 id="imports">8. Importer ses données : SCTE, as run, ordre à suivre</h2>
  <p>Un seul bouton, <em>Importer un rapport (CSV)</em>, dans l'onglet Ads de la chaîne. Le format est reconnu automatiquement à son en-tête :</p>
  <ul>
    <li><strong>Agrégat quotidien</strong> — une ligne par jour (nombre de coupures, durée).</li>
    <li><strong>Agrégat horaire</strong> — une ligne par heure.</li>
    <li><strong>Coupures détaillées (rapport SCTE « ad break »)</strong> — une ligne par coupure : <code>date, adbreak_name, start_time, duration_s</code>. Depuis la 1.9.101, les heures du fichier sont lues en <strong>UTC</strong> (export SCTE désormais en UTC) ; un ancien export en heure de Paris s'importe avec le paramètre <code>timezone: Europe/Paris</code> (conversion en UTC, heure d'été et d'hiver comprises).</li>
    <li><strong>« As run » du playout</strong> — ce qui a réellement été diffusé : <code>day, title, custom_id, start_time, end_time, duration (sec), cuepoints, number_of_ad_breaks</code>. Il sert à reconstituer l'<strong>EPG du passé</strong>, là où aucun fichier XML n'existe (les XML ne couvrent que le futur).</li>
  </ul>
  <h3>Règles de l'import « as run »</h3>
  <ul>
    <li>Les doublons exacts du fichier (même <code>custom_id</code> et même début) sont ignorés — plus de la moitié des lignes d'un export réel peuvent être des répétitions.</li>
    <li>Les habillages de moins de 2 minutes (jingles, countdowns) ne sont pas des programmes et sont ignorés.</li>
    <li>Seules les diffusions à partir du 1er juin 2026 sont importées (plancher modifiable par le paramètre <code>since</code> de l'API).</li>
    <li><strong>L'EPG réelle n'est jamais écrasée</strong> : seules les diffusions antérieures à la première EPG XML de la chaîne sont insérées.</li>
    <li>Un réimport, ou deux exports qui se chevauchent, n'ajoute jamais deux fois le même créneau.</li>
    <li>La colonne <code>number_of_ad_breaks</code> est ignorée (elle vaut 0 partout dans les exports observés). Le temps de pub se déduit de l'écart entre la durée réelle et <code>duration (sec)</code>, qui ne mesure que le contenu.</li>
    <li>Le résumé d'import signale les <strong>trous d'enregistrement</strong> du playout (plus de 10 minutes sans rien) : c'est une période non enregistrée, pas une absence de diffusion.</li>
  </ul>
  <h3>Ordre à suivre pour l'historique d'une chaîne</h3>
  <ol>
    <li>Importer le fichier SCTE complet. Les coupures antérieures au premier programme connu de la chaîne sont écartées (aucun programme à croiser) — c'est normal à ce stade.</li>
    <li>Importer l'« as run » : les programmes du passé arrivent et reculent le « premier programme connu ».</li>
    <li>Réimporter le fichier SCTE : cette fois toutes les coupures sont gardées. Un réimport remplace les coupures de la même période (marge de 3 heures de chaque côté), il ne les duplique pas.</li>
  </ol>

  <h2 id="time">9. Fuseaux horaires et conventions</h2>
  <p><strong>Affichage des heures.</strong> Le cadran de la barre des chaînes (au-dessus du lecteur) affiche l'heure et son menu choisit le fuseau des heures affichées dans toute l'application : UTC, heure locale de votre navigateur, ou n'importe quel autre fuseau (heure d'été comprise). Le choix est mémorisé. Les jours purs (sélecteurs de semaine, courbes par jour) restent des jours UTC.</p>
  <p>Tout est stocké et calculé en <strong>UTC</strong> : l'EPG XML, l'« as run » et les coupures SCTE (exports désormais en UTC). Un ancien export SCTE en heure de Paris reste importable : le paramètre <code>timezone</code> de l'import (défaut <code>UTC</code>, ou <code>Europe/Paris</code>) convertit alors à l'import, heure d'été et d'hiver comprises. Les graphiques d'heures de l'onglet Ads sont donc en heure UTC.</p>
  <div class="note">Cas limite : la nuit du retour à l'heure d'hiver (une fois par an, entre 2 h et 3 h), une même heure murale existe deux fois ; les coupures de cette heure précise sont comptées sur la seconde occurrence.</div>

  <h2 id="retention">10. Conservation des données</h2>
  <ul>
    <li><strong>Programmes</strong> : conservés 6 mois (180 jours) à partir de la date du relevé ou de l'import, puis supprimés automatiquement par le nettoyage quotidien. Un historique « as run » importé aujourd'hui reste donc visible jusqu'à environ 6 mois après cet import, quelle que soit la date de diffusion.</li>
    <li><strong>Journal d'audit des accès API/MCP</strong> : 48 heures.</li>
    <li><strong>Doublons</strong> : un dédoublonnage automatique tourne après chaque check ; des outils d'administration permettent de le relancer à la main (<code>/admin/cleanup-duplicate-programs</code>, <code>/admin/collapse-redundant-programs</code>).</li>
    <li><strong>Données Ads importées</strong> : supprimables par chaîne avec le bouton <em>Supprimer données importées</em> de l'onglet Ads.</li>
  </ul>

  <h2 id="adserver">11. Comment l'Ad Server consulte ces données</h2>
  <p>L'endpoint <code>GET /v1/api/channels/context</code> est le point de rencontre entre EPG Mastermind et l'Ad Server — un snapshot des programmes, coupures publicitaires et tags IAB sur une fenêtre demandée, préchargé à l'avance par l'Ad Server, jamais appelé pendant une requête publicitaire en direct.</p>
  <div class="badge-row"><span class="badge badge-primary">ETag</span></div>
  <p>La réponse porte un <code>ETag</code> réel (calculé sur le contenu effectif — jamais sur l'heure de génération). Un appel suivant avec le même <code>If-None-Match</code> reçoit un <code>304 Not Modified</code> si rien n'a changé — ce comportement est normal et attendu, pas une anomalie ; le journal d'audit (onglet API &amp; MCP) permet de comparer directement les deux valeurs si un doute existe sur la fraîcheur d'une réponse.</p>
  <p>L'authentification se fait par clé API dédiée (scope <code>channels:read</code>), gérée depuis l'onglet API &amp; MCP — distincte des comptes internes utilisés pour se connecter à l'application elle-même.</p>
  <p>Le journal d'audit lui-même (rétention 48h) se filtre par canal (REST/MCP), par statut (succès/erreur) et par recherche libre sur l'endpoint, avec une pagination par curseur — chaque page suivante repart du dernier horodatage affiché, jamais un simple décalage numérique qui pourrait sauter ou répéter des lignes sur une table alimentée en continu.</p>

  <h2 id="reference">12. Référence des endpoints</h2>
  <table class="ref">
    <thead><tr><th>Endpoint</th><th>Usage</th></tr></thead>
    <tbody>
      <tr><td><code>POST /check</code></td><td>Lance une analyse ponctuelle sur un flux (URL ou contenu collé).</td></tr>
      <tr><td><code>POST /channel-refresh</code></td><td>Relance le check d'une chaîne déjà mémorisée, sans resaisir l'URL.</td></tr>
      <tr><td><code>GET /channel-history</code></td><td>Historique de programmes pour une chaîne mémorisée et une plage donnée — alimente la Frise et la vue Semaine.</td></tr>
      <tr><td><code>GET /channel-dna</code></td><td>ADN agrégé de la chaîne sur une période (semaine, historique complet de 6 mois...).</td></tr>
      <tr><td><code>GET /channel-heatmap</code></td><td>Heatmap hebdomadaire densité/fraîcheur/qualité.</td></tr>
      <tr><td><code>POST /channels-latest-epg-dates</code></td><td>Date EPG maximale pour un lot de chaînes en une seule requête — alimente le bandeau latéral.</td></tr>
      <tr><td><code>GET /channel-content</code></td><td>Intelligence par titre — exposition, rotation, contexte de programmation (onglet Programmes).</td></tr>
      <tr><td><code>GET /channel-ad-load</code></td><td>Profil de charge publicitaire — coupures, taux de charge théorique, écart entre coupures (onglet Ads). Paramètre optionnel <code>target_minutes</code> (cible d'écart, 1 à 60).</td></tr>
      <tr><td><code>POST /channel-asrun-import</code></td><td>Import d'un rapport « as run » du playout (CSV) : reconstitue l'EPG du passé, avant la première EPG réelle de la chaîne. Paramètres : <code>channel_id</code>, <code>csv</code>, <code>since</code> (optionnel, défaut 2026-06-01).</td></tr>
      <tr><td><code>POST /channel-ad-load-import</code></td><td>Import unifié (CSV) : agrégat quotidien, horaire, coupures détaillées ou « as run », reconnu automatiquement. Paramètres optionnels : <code>timezone</code> (coupures détaillées), <code>since</code> (as run).</td></tr>
      <tr><td><code>GET /channel-ad-fill-heatmap</code></td><td>Taux de remplissage Ad Server, heatmap hebdomadaire.</td></tr>
      <tr><td><code>GET /channel-ad-epg-crossref</code></td><td>Croisement EPG &times; charge publicitaire, jour par jour.</td></tr>
      <tr><td><code>GET /channel-dna-trend</code></td><td>Évolution de l'ADN de la chaîne dans le temps.</td></tr>
      <tr><td><code>GET /channel-content-trend</code></td><td>Évolution de l'exposition par titre (onglet Programmes).</td></tr>
      <tr><td><code>POST /channel-stream-check</code></td><td>Lance une vérification technique du flux HLS (onglet Stream) ; <code>GET /channel-stream-latest</code>, <code>/channel-stream-history</code> et <code>/channel-stream-manifest</code> en relisent le résultat.</td></tr>
      <tr><td><code>GET /channel-ad-load-breaks</code></td><td>Coupures détaillées d'une chaîne sur une plage ; <code>POST /channel-ad-load-breaks</code> et <code>/channel-ad-load-hourly</code> sont les imports spécialisés, remplacés par l'import unifié.</td></tr>
      <tr><td><code>POST /channel-monetization-import</code></td><td>Import d'un rapport de revenus partenaire (Excel) ; <code>GET /channel-monetization</code> en lit le calendrier, la tendance et la répartition.</td></tr>
      <tr><td><code>GET /channel-ssai-heatmap</code></td><td>Publicité réelle heure par heure du SSAI Broadpeak : insertions, impressions et impressions par coupure.</td></tr>
      <tr><td><code>GET /admin/diagnose-display-consistency</code></td><td>Lecture seule : compare, par chaîne, l'affichage d'un jour (timeline) à celui d'une semaine / d'une période (paramètres : channel_id ou channels, days, end).</td></tr>
      <tr><td><code>GET /admin/content-iab-tags</code></td><td>Tags IAB par titre pour une chaîne, catégories non mappées.</td></tr>
      <tr><td><code>GET /admin/users</code></td><td>Comptes internes et leur accès par chaîne (onglet Users).</td></tr>
      <tr><td><code>GET&nbsp;/v1/api/channels/context</code></td><td>Snapshot programmes + coupures + tags IAB pour l'Ad Server (clé API, scope <code>channels:read</code>).</td></tr>
      <tr><td><code>GET /admin/api-keys/audit</code></td><td>Journal unifié de tous les accès API/MCP — 48h de rétention, filtrable et paginé.</td></tr>
      <tr><td><code>POST /mcp</code></td><td>Serveur MCP (JSON-RPC) — même système de clés que la REST API, mode d'accès vérifié séparément.</td></tr>
      <tr><td><code>GET /admin/db-stats</code></td><td>Statistiques de la base (volume, couverture d'identité des programmes).</td></tr>
      <tr><td><code>GET /admin/cron-log</code></td><td>Historique des exécutions planifiées (rafraîchissement des chaînes, nettoyage de rétention).</td></tr>
    </tbody>
  </table>
  <h3>API partenaire et MCP</h3>
  <p>Les clés partenaires donnent accès, selon leurs scopes, à : <code>GET /v1/api/channels</code>, <code>/channels/programs</code>, <code>/channels/quality</code>, <code>/channels/heatmap</code>, <code>/channels/ad-load</code> (avec <code>target_minutes</code>), <code>/channels/ad-fill-rate</code>, <code>/channels/monetization</code>, <code>/channels/ssai-heatmap</code>, <code>/channels/context</code> et <code>POST /channels/refresh</code>. Le serveur MCP (<code>POST /mcp</code>) expose les mêmes données sous forme d'outils : <code>list_channels</code>, <code>get_channel_programs</code>, <code>refresh_channel</code>, <code>get_channel_quality</code>, <code>get_channel_heatmap</code>, <code>get_channel_ad_load</code>, <code>get_channel_ad_fill_rate</code>, <code>get_channel_monetization</code> et <code>get_channel_ssai_heatmap</code>.</p>
  <div class="note">Documentation interactive complète (schémas de requête/réponse, tous les endpoints partenaires) : <code>GET /v1/api/docs</code> — accessible sans clé API.</div>

  <h2 id="status">13. Le système tourne-t-il ?</h2>
  <p><code>GET /admin/cron-log</code> (clé maître) montre l'historique des rafraîchissements planifiés et du nettoyage de rétention. <code>GET /admin/db-stats</code> donne une vue d'ensemble de la base — volume, canaux distincts, bornes temporelles, couverture d'identité des programmes.</p>

  <h2 id="slack">14. Notifications Slack</h2>
  <p>EPG Mastermind prévient l'équipe dans Slack, canal <strong>#europa-epgdoctor</strong>, quand quelque chose demande un coup d'œil. L'application ne parle jamais à Slack directement : elle passe par le Worker <code>es-slack</code> (liaison de service <code>SLACK</code>), qui choisit le canal et met le message en forme. Aucun jeton ni webhook Slack n'est stocké ici.</p>
  <h3>Règles communes à tous les messages</h3>
  <ul>
    <li><strong>Un message par incident, pas par vérification.</strong> On n'alerte que sur un <em>changement d'état</em> (tout va bien → problème, puis problème → rétabli). Un flux qui reste en panne ne renvoie pas de message toutes les 5 minutes.</li>
    <li><strong>Le retour à la normale arrive dans le même fil</strong> que l'alerte, pour suivre l'incident d'un coup d'œil.</li>
    <li><strong>Niveaux :</strong> <em>Erreur</em> = quelque chose est cassé maintenant ; <em>Avertissement</em> = à regarder bientôt ; <em>Succès</em> = rétabli ; <em>Info</em> = pour mémoire.</li>
    <li><strong>Jamais de secret dans un message :</strong> pas de jeton, pas d'adresse e-mail, pas d'URL de source, pas de trace d'erreur brute.</li>
    <li><strong>Sans effet sur l'application :</strong> si Slack ou <code>es-slack</code> ne répond pas, l'action en cours (actualisation, connexion, gestion des comptes) se déroule normalement et l'incident est seulement écrit dans les journaux du Worker (<code>notifySlack failed</code>).</li>
  </ul>
  <h3>Les messages envoyés</h3>
  <table class="ref">
    <thead><tr><th>Message</th><th>Niveau</th><th>Quand</th><th>Contenu</th></tr></thead>
    <tbody>
      <tr><td><code>channel.runway_low</code></td><td>Avertissement</td><td>Une ou plusieurs chaînes passent sous 24 h d'EPG à venir (changement d'état, au passage du cron de 04:00 UTC).</td><td>Liste des chaînes avec la date de leur dernier programme.</td></tr>
      <tr><td><code>channel.runway_recovered</code></td><td>Succès</td><td>Ces chaînes repassent au-dessus de 24 h.</td><td>Chaînes concernées et nouvelle date de fin d'EPG.</td></tr>
      <tr><td><code>fetch.failed</code></td><td>Erreur</td><td>Une source EPG échoue 2 actualisations quotidiennes de suite.</td><td>Nom de la source, raison (flux invalide ou requête en échec), nombre d'échecs. Jamais l'URL.</td></tr>
      <tr><td><code>fetch.recovered</code></td><td>Succès</td><td>Une source en alerte fonctionne de nouveau.</td><td>Nom de la source.</td></tr>
      <tr><td><code>cron.failed</code></td><td>Erreur</td><td>Une tâche planifiée (nettoyage, actualisation) s'arrête sur une erreur.</td><td>Nom de la tâche et message d'erreur tronqué à 300 caractères.</td></tr>
      <tr><td><code>cron.stuck</code></td><td>Erreur</td><td>Une tâche est « démarrée » sans « terminée » depuis plus d'une heure (arrêt probable par la limite de CPU).</td><td>Tâche et heure de démarrage.</td></tr>
      <tr><td><code>channel.stale</code></td><td>Avertissement</td><td>Une chaîne n'a pas été vérifiée depuis plus de 36 h (ou jamais).</td><td>Chaîne et date de dernière vérification.</td></tr>
      <tr><td><code>channel.stale_recovered</code></td><td>Succès</td><td>Ces chaînes sont de nouveau actualisées.</td><td>Chaînes concernées.</td></tr>
      <tr><td><code>d1.size_high</code></td><td>Avertissement puis erreur</td><td>La base D1 atteint 70 % puis 90 % de la limite configurée (<code>D1_LIMIT_MB</code>).</td><td>Taille en Mo et limite.</td></tr>
      <tr><td><code>d1.size_ok</code></td><td>Succès</td><td>La base repasse sous 70 %.</td><td>Taille en Mo.</td></tr>
      <tr><td><code>stream.down</code></td><td>Erreur</td><td>La sonde (toutes les 5 min) échoue 2 fois de suite sur le flux d'une chaîne.</td><td>Chaîne et raison : HTTP en erreur, playlist vide, terminée ou figée, délai dépassé, serveur injoignable.</td></tr>
      <tr><td><code>stream.recovered</code></td><td>Succès</td><td>Le flux d'une chaîne en panne est de nouveau lisible.</td><td>Chaîne et heure de début de la panne.</td></tr>
      <tr><td><code>okast.adbreaks_sync_failed</code></td><td>Avertissement</td><td>La synchro quotidienne des ad breaks OKAST (04:00 UTC) échoue pour une chaîne (clé refusée, identifiant FAST inconnu, OKAST injoignable…).</td><td>Chaînes et raison. Un seul message par incident, jamais de clé.</td></tr>
      <tr><td><code>okast.adbreaks_sync_recovered</code></td><td>Succès</td><td>La synchro de ces chaînes refonctionne.</td><td>Chaînes concernées.</td></tr>
      <tr><td><code>auth.login</code></td><td>Info</td><td>Un utilisateur se connecte avec son e-mail et son mot de passe (ou choisit son mot de passe pour la première fois). Pas de message pour un échec ni pour une connexion par clé.</td><td>Nom de l'utilisateur et son droit (admin ou standard). Jamais l'e-mail ni le jeton.</td></tr>
      <tr><td><code>auth.impersonation</code></td><td>Avertissement</td><td>La clé maître ouvre une session « en tant que » un utilisateur.</td><td>Nom de l'utilisateur et durée de la session (8 h).</td></tr>
      <tr><td><code>user.created / user.deleted</code></td><td>Info / Avertissement</td><td>Création ou suppression d'un compte.</td><td>Nom du compte.</td></tr>
      <tr><td><code>user.admin_granted / user.admin_revoked</code></td><td>Avertissement / Info</td><td>Droit admin accordé ou retiré.</td><td>Nom du compte.</td></tr>
      <tr><td><code>user.deactivated / user.reactivated</code></td><td>Info</td><td>Compte désactivé ou réactivé.</td><td>Nom du compte.</td></tr>
      <tr><td><code>user.token_regenerated</code></td><td>Info</td><td>Jeton d'un utilisateur régénéré.</td><td>Nom du compte, jamais le jeton.</td></tr>
      <tr><td><code>digest.daily</code></td><td>Info ou avertissement</td><td>Chaque matin vers 6 h UTC, seulement s'il y a un point ouvert ou une session Stream sur 24 h.</td><td>Points ouverts, dernière actualisation, sessions et temps de lecture Stream, arrêts, taille D1, nombre de chaînes.</td></tr>
    </tbody>
  </table>
  <h3>D'où viennent ces messages</h3>
  <ul>
    <li><strong>Actualisation quotidienne (04:00 UTC)</strong> : couverture EPG, échecs de sources, tâches en erreur.</li>
    <li><strong>Surveillance horaire (à :30)</strong> : tâches bloquées, chaînes non actualisées, taille de la base ; c'est aussi elle qui déclenche le résumé quotidien à l'heure choisie.</li>
    <li><strong>Synchro des ad breaks OKAST (04:00 UTC, après l'actualisation)</strong> : un message si la lecture de la grille OKAST échoue pour une chaîne, un autre quand elle refonctionne.</li>
    <li><strong>Sonde de flux (toutes les 5 minutes)</strong> : lit la playlist HLS de chaque chaîne qui a une URL de lecteur, deux fois à quelques secondes d'écart, et vérifie qu'elle avance. Aucun segment n'est téléchargé. Chaque lecture ouvre une session SSAI chez Broadpeak (environ 12 par heure et par chaîne).</li>
    <li><strong>Actions des administrateurs</strong> : envoyées sur le moment (comptes, droits, impersonation).</li>
  </ul>
  <h3>Réglages (<code>wrangler.toml</code>)</h3>
  <ul>
    <li><code>D1_LIMIT_MB</code> : limite de la base pour l'alerte de taille (500 sur le plan gratuit, 10000 sur le plan payant).</li>
    <li><code>DIGEST_UTC_HOUR</code> : heure UTC du résumé quotidien (6 = 8 h 30 à Paris l'été, 7 h 30 l'hiver).</li>
    <li><code>STREAM_PROBE_ENABLED</code> : <code>"0"</code> désactive la sonde de flux.</li>
    <li><code>OKAST_API_KEY</code> (secret, facultatif) : clé OKAST de repli pour une chaîne qui n'a pas la sienne (section 7).</li>
    <li><code>SLACK_NOTIFY_SECRET</code> (secret, facultatif) : à poser uniquement si <code>es-slack</code> exige un secret.</li>
  </ul>
  <div class="note"><strong>Ce qui n'est pas surveillé :</strong> la qualité des chaînes (pas de seuil défini), les coupures sans marqueur SCTE, le taux de remplissage publicitaire et l'intégration avec l'Ad Server. Une panne de Slack lui-même n'est pas signalée.</div>

</div>

</body>
</html>`;
