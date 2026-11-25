# EPG Doctor (es-epgdoctor)

Service de diagnostic et normalisation multi-format pour les sources EPG
(OKAST natif JSON, XMLTV générique, XMLTV Playout). Cloudflare Worker,
sans dépendance externe autre que `fast-xml-parser`.

## Structure

```
src/
  index.js                       — routeur Worker uniquement (GET /, PWA, puis délègue à routes/*)
  version.js                      — numéro de build affiché en pied de page
  assets.js                        — icônes/manifest/favicon/sw.js en base64, embarqués au build

  lib/                              — logique pure, sans état, sans KV
    normalizer.js                    — détection de format + conversion vers le schéma pivot
    doctor.js                         — contrôles structurels (erreurs) et qualité (avertissements)
    dna.js                             — profil ADN (thématique/horaire/durée/mots-clés) sur un jeu de programmes
    heatmap.js                          — agrégat jour x heure (densité/fraîcheur/qualité) sur une semaine
    http.js                              — json()/corsHeaders()/requireKv()/requireD1() partagés par les routes

  models/                            — accès KV/D1 (persistance)
    users.js                           — comptes + resolveAuth() (clé maître ou token individuel)
    sources.js                          — catalogue des URLs EPG mémorisées (dédup + auto-réparation)
    programs.js                          — historique D1 de chaque programme analysé (insert-only + rétention)

  routes/                             — un handler par route, ne fait qu'orchestrer lib/+models/
    doctor.js                          — POST /doctor + runCheckAndPersist() (partagée avec le cron et /channel-refresh)
    sources.js                          — GET /sources, PATCH /sources/:id (logo), DELETE /sources/:id
    users.js                            — /admin/users/*
    programs.js                          — GET /admin/db-stats, /channel-history, /channel-dna, /channel-heatmap, POST /channel-refresh, refreshAllChannels() (cron)
    assets.js                             — GET /manifest.json, /favicon.svg, /icons/*, /sw.js

  frontend/                           — la page HTML/CSS/JS, assemblée par concaténation de chaînes
    index.js                           — assemble tout ça en HTML_PAGE (nouvel onglet ? deux lignes ici)
    styles.js                          — tout le CSS
    markup/
      shell.js                          — chrome stable : head, header, gate, grille de chaînes, barre d'onglets, footer
      tab-check.js                       — onglet Check (formulaire + résultats + édition du logo)
      tab-analyse.js                      — onglet Analyse (frise + heatmap + ADN)
      tab-users.js                        — onglet Users (masqué si non clé maître)
    client/                             — JS navigateur, un fichier par fonctionnalité
      utils.js, state.js                  — $/esc/debounce, session partagée (CURRENT_KEY, IS_MASTER)
      theme.js, tabs.js                    — bascule sombre, changement d'onglet
      auth.js                               — gate, /whoami, restauration de session
      users.js, sources.js                   — gestion utilisateurs, sélecteur de sources + logo
      issues-table.js, programs-table.js      — Constats et Programmes (filtre + pagination)
      source-viewer.js, dna-view.js            — source colorisée, ADN
      timeline.js, heatmap.js                   — frise temporelle, vue hebdomadaire
      channels.js                                — grille de chaînes mémorisées, en-tête Analyse partagé, bouton refresh
      doctor-run.js                              — bouton Analyser + rendu du rapport
      sw-register.js                              — enregistrement du service worker

migrations/
  0001_init.sql                       — schéma D1 de la table programs
  0003_error_flag.sql                  — colonne has_error (voir section D1)

fixtures/                — échantillons des 3 formats rencontrés, utilisés par test.mjs
test.mjs                  — harnais de test local (node test.mjs), sans réseau
scripts/                   — scripts de vérification manuelle (voir chaque fichier)
scripts/generate-frontend-modules.mjs — assemble les fragments client/*.js sensibles à l'échappement
scripts/client-src/<module>.mjs        — source de chacun de ces modules (un fichier par module, depuis 1.10.85)
```

**Pourquoi la concaténation plutôt que l'imbrication de template literals ?** Chaque fragment
(`client/*.js`, `markup/*.js`) exporte sa propre chaîne de caractères de premier niveau. `frontend/index.js`
les assemble avec `+`, jamais en les collant à l'intérieur d'un autre template literal — ça évite complètement
le piège du double-échappement de backticks/apostrophes qui régnait dans l'ancien `frontend.js` monolithique.
Nouvel onglet avec du contenu dynamique ? Ajoute `markup/tab-<nom>.js` + `client/<nom>.js`, branche les deux
imports dans `frontend/index.js`, rien d'autre à toucher.

Le générateur `scripts/generate-frontend-modules.mjs` (assembleur ; les sources sont dans `scripts/client-src/<module>.mjs`) sert uniquement pour les fragments qui construisent
du HTML contenant des apostrophes dans des attributs `onclick` (ex. `users.js`, à cause des noms français
avec apostrophe) — il écrit le contenu voulu comme une valeur JS normale, puis sérialise avec
`JSON.stringify` pour garantir un échappement correct sans calcul manuel. Les autres fragments s'éditent
directement.

## Développement local

```bash
npm install
cp .dev.vars.example .dev.vars   # définir DOCTOR_KEY pour les tests locaux
npm run dev                       # wrangler dev --config wrangler.toml
npm test                          # normalizer + doctor sur les 3 fixtures, sans serveur
bash scripts/e2e-test.sh          # cycle complet whoami/create/doctor/deactivate/delete en local
```

## Chaînes mémorisées — grille + logo

Plus besoin de retaper une URL déjà analysée, **ni de relancer une
analyse juste pour consulter une chaîne déjà suivie** : Frise/Heatmap/
ADN lisent D1 directement (voir sections dédiées ci-dessous). Chaque
check réussi par URL (pas par contenu collé) enregistre
automatiquement :
- le nom de la chaîne (`channel_name` ou, à défaut, `channel_id`)
- le fournisseur — attribut `source-info-name` de la balise `<tv>` pour
  les deux flavors XMLTV, `"OKAST"` en dur pour le JSON natif
- le `channel_id` lui-même — condition pour apparaître dans la grille
  ci-dessous (une source enregistrée avant cette version, ou issue
  d'un flux dont le `channel_id` n'a pas pu être extrait, n'y figure
  pas tant qu'elle n'a pas été ré-analysée au moins une fois)

Stocké dans le même KV que les utilisateurs (`EPGDOCTOR_USERS`),
préfixes de clés distincts (`source:`, `sourceurl:<sha256 de l'URL>`,
`sources:index`) — pas de second namespace à provisionner. Dédup par
hash de l'URL exacte : ré-analyser la même URL met à jour l'entrée
existante (nom/fournisseur/`channel_id`/dernière vérification) plutôt
que d'en créer une seconde. Le `logo_url` n'est volontairement **jamais**
touché par cette mise à jour automatique — rien de ce qui est parsé ne
porte de logo, donc seule une action explicite (voir plus bas) le
modifie.

**Chargement — lectures KV parallèles, pas séquentielles** (depuis
1.7.14). `listSources()` (`models/sources.js`) lisait auparavant
chaque chaîne mémorisée l'une après l'autre — `for (const id of ids)
{ await kv.get(...) }` — la latence de chaque lecture s'additionnant
au lieu de se chevaucher ; avec des dizaines de chaînes, un
chargement de plusieurs secondes (signalé par Cédric). Corrigé via
`Promise.all` sur les lectures elles-mêmes, sans toucher à la
déduplication auto-réparatrice ni au tri qui suivent. `listUsers()`
(`models/users.js`) avait exactement le même motif, corrigé en même
temps. Gain mesuré en test (KV simulée, 20ms/lecture, 25 chaînes) :
~48ms contre ~500ms attendus en séquentiel.

**Cadre de l'app** (depuis 1.10.2) — de gauche à droite sous le header
global (inchangé) : (1) le **bandeau des chaînes** (`CHANNEL_SIDEBAR`,
`markup/shell.js`), (2) la **barre verticale d'onglets** (`TABS_NAV`,
icône + libellé, mêmes boutons `.tab[data-tab]` qu'avant — `tabs.js` et
la visibilité par profil n'ont pas bougé), (3) la colonne principale
(`.app-main`) : cartouche de la chaîne (`CHANNEL_HEADER_SLOT`) puis le
contenu de l'onglet actif, dont la structure n'a pas changé. L'ancienne
grille de tuiles (≤ 3 chaînes) a disparu : le bandeau est toujours le
sélecteur, avec une ligne « + Nouvelle chaîne » en bas de liste (si
`CAN_ADD_CHANNELS`). Sous 760 px, tout s'empile : chaînes, puis rangée
d'onglets défilable, puis contenu.

**Favoris** — étoile dans chaque ligne du bandeau des chaînes ; une chaîne favorite est toujours listée en haut. Stockés par navigateur (`localStorage`).

**Lecteur simple** — en bas du bandeau des chaînes (`#simplePlayerSlot`),
visible quel que soit l'onglet et pour tous les profils : lecture,
son, Picture-in-Picture (`initAnalyseVideoPlayer`, `client/channels.js`).
Il n'est plus dans le cartouche. Ré-appeler avec le même flux (ex.
« Actualiser ») ne le recrée pas : la lecture continue. À distinguer du
lecteur complet de l'onglet Stream (admin), qui reste indépendant.

**Cartouche compact** — une ligne : logo, nom, badge d'erreur,
fournisseur, ↻, 🗑 (admin), période, nombre de programmes, date EPG ;
l'ID et l'UUID sont repliés derrière une pastille « ID ».

**Bandeau latéral fixe** (depuis 1.9.0, seul sélecteur depuis 1.10.2) — Cédric, après un aperçu visuel validé avant implémentation
(`apercu-sidebar-chaines.html`) : "quand on a plus que 3 chaines
memorisées disponible, plutot qua d'avoir un grand bloc de selection
en debut de page, construire un bloc séparé vertical, fixe." La
grille ci-dessus et ce bandeau vivent tous les deux en permanence
dans le DOM (`CHANNEL_PICKER`/`CHANNEL_SIDEBAR`, `markup/shell.js`) —
`renderChannelGrid` (`client/channels.js`) bascule leur visibilité
respective selon `withChannel.length > 3`, jamais de reconstruction
de mise en page à la volée. Chaque ligne (`renderChannelSidebar`) :
logo, nom, dernière analyse (relative, `fmtRelativeSince`
réutilisée), date EPG max (courte, jj/mm) — remplie en un seul appel
batch fire-and-forget (`POST /channels-latest-epg-dates`,
`getLatestEpgDatesBatch` côté serveur, une seule requête D1
`GROUP BY channel_id`, chunkée à 90 identifiants) plutôt qu'un fetch
par chaîne, qui aurait multiplié le coût D1 par le nombre de chaînes
mémorisées à chaque chargement — exactement le piège que
`GET /channel-latest-epg-date` (une seule chaîne) avait déjà pris
soin d'éviter, documenté dans son propre commentaire avant même que
ce bandeau existe. Ligne sélectionnée marquée par une ligne or de 3px
en bas (`markActiveChannelRow`) — même code couleur que le
soulignement des onglets actifs, sur demande explicite de Cédric.
`#app` enveloppé dans `.app-layout` (flex, deux colonnes) ; le
bandeau est en `position:sticky` pour rester visible pendant que le
panneau de droite défile.

**Cartouche de chaîne persistant** (`markup/shell.js`'s
`CHANNEL_HEADER_SLOT`, depuis 1.7.7) — juste en dessous de cette
grille, **au-dessus de la barre d'onglets**, donc visible peu importe
l'onglet actif (Check, Analyse, Content, Ads, Users). Auparavant
imbriqué dans `#analyseResults` (onglet Analyse uniquement) ; l'id
`analyseHeaderWrap` que les trois points d'écriture ciblent
(`renderReport`, `loadChannelAnalyse`, `refreshChannel`) n'a pas
changé, seul son emplacement dans la page. Vide et invisible par
construction tant qu'aucune chaîne n'est chargée —
`renderAnalyseChannelHeader()` renvoie `''` dans ce cas, pas besoin
d'un basculement de classe `hidden` séparé.

**Bandeau latéral — bordure orange pour une chaîne pas rafraîchie
depuis plus de 24h** (depuis 1.9.3) — Cédric : "ajouter un barre
vertiacale gauche de bordure pour chaque cellule dont la date de
refresh est superieure à 1J, couleur: orange." `isChannelStale`
(`client/channels.js`) réutilise le même seuil 24h déjà établi par
`fmtRelativeSince` juste à côté (qui y bascule déjà "il y a Nh" en
"il y a Nj"), pas un nouveau seuil inventé séparément. Une chaîne
jamais vérifiée (`lastCheckedAt` `null`) compte aussi comme "plus de
24h" — encore plus vrai qu'une chaîne vérifiée hier, pas un cas à
part. `.channel-row.stale` (`styles.js`) : `border-left:3px solid
var(--amber)`, le vrai token de design déjà existant.

**Vue "Semaine" — calendrier hebdomadaire** (`client/week-view.js`,
depuis 1.9.3) — Cédric : "je voudrais avoir une option pour voir une
semaine complete, sous la forme d'un calendrier." Complète la Frise
(un jour, linéaire, très détaillée) et la Heatmap (7 jours, mais
uniquement des métriques agrégées, jamais les vrais programmes) : une
vraie grille 7 jours × heures, avec les vrais titres positionnés à
leur vrai créneau, hauteur proportionnelle à la vraie durée. Un seul
toggle Frise/Semaine sur la même carte que la Frise (jamais deux
cartes séparées) — **Frise active par défaut**, sur demande explicite
de Cédric pour éviter une surcharge de lecture immédiate d'une
semaine entière. Chargement paresseux : le vrai fetch de la semaine
(`GET /channel-history`, réutilisé avec un `limit` optionnel plutôt
qu'une route quasi identique — même plafond que la Heatmap,
`HEATMAP_QUERY_LIMIT`) ne part que la première fois que l'onglet
"Semaine" est vraiment ouvert, jamais au simple chargement de la
Frise. Ligne "maintenant" affichée uniquement quand la semaine
affichée est bien la semaine en cours. Aperçu visuel validé avant
implémentation (`apercu-calendrier-hebdomadaire.html`).

**Pastille d'erreur** (depuis 1.5.41) — un petit disque rouge en haut à
droite du logo quand `hasErrors: true` sur la fiche de la chaîne
(`models/sources.js`), mis à jour à chaque check (manuel ou cron)
depuis `!report.valid` dans `runCheckAndPersist`. Reflète toujours le
DERNIER contrôle, pas un état qui persiste : une chaîne redevenue
propre perd sa pastille au check suivant. Positionnée en sibling du
cercle du logo plutôt qu'à l'intérieur — le cercle rogne son contenu
(`overflow:hidden`) pour masquer le logo, ce qui aurait aussi rogné le
bord de la pastille si elle avait été imbriquée dedans. L'info-bulle
gagne alors la mention "— erreurs détectées au dernier contrôle".

Clic sur une chaîne → onglet Analyse peuplé **uniquement
depuis D1** (Frise calée sur "maintenant", ADN par défaut sur "Une
semaine" — pas de "Ce relevé" possible sans check en direct) : **aucun
fetch/parse du flux XML n'est déclenché**. C'est le scénario "chaîne
déjà suivie". L'autre scénario — nouvelle chaîne — reste le formulaire
Check classique (URL ou contenu collé, bouton Analyser).

**L'onglet Check se remplit aussi**, en tâche de fond, au même clic —
formulaire pré-rempli (source + URL, prêt à relancer un vrai check) et
une carte "Aperçu depuis les données enregistrées" basée uniquement sur
D1 (dernière vérification, nombre de programmes récents, % de qualité
connue via `has_error` — `GET /channel-history`, pas de nouvelle
route). Explicitement un aperçu, pas un contrôle complet — la validité
XML, les chevauchements et la complétude par champ ont besoin d'un
vrai parsing, que D1 seul ne peut pas fournir. Dès qu'un vrai check
tourne, cette carte disparaît au profit du rapport complet.

**Logo** — juste une URL d'image, pas de téléversement ni de
validation serveur. Éditable dans l'onglet Check (clé maître
uniquement, même garde que la suppression) : sélectionner une source
enregistrée révèle un champ dédié + bouton "Enregistrer",
`PATCH /sources/:id` avec `{"logo_url": "..." | null}`. Une image
cassée se masque simplement côté client (`onerror`), même principe que
partout ailleurs dans l'app pour les vignettes externes.

**Lecteur vidéo** (depuis 1.6.3, repositionné en 1.6.5 puis 1.6.6) —
même principe que le logo : une URL de flux (`playerUrl`), éditable au
même endroit (clé maître, champ `sourcePlayerUrlField` juste après
celui du logo), même route `PATCH /sources/:id` désormais généralisée
pour accepter `logo_url` et/ou `player_url` dans le même appel. Rendu
via **video.js** (8.24.0, CDN cdnjs), uniquement quand une URL est
renseignée — pas de lecteur vide sinon. Initialisation manuelle après
insertion du DOM (`initAnalyseVideoPlayer`, pas `data-setup` — l'auto-
scan de video.js ne voit jamais du contenu injecté après le chargement
initial de la page). Type MIME forcé à `application/x-mpegURL` pour un
flux `.m3u8` (nécessaire pour un comportement HLS cohérent entre
navigateurs) ; tout autre format laissé à la détection interne de
video.js. **L'instance précédente est explicitement disposée avant
chaque nouvelle création** — changer de chaîne remplace tout
l'`innerHTML` de l'en-tête, ce qui détruirait le `<video>` sous les
pieds de l'ancienne instance sans jamais la nettoyer si ce n'était pas
fait ici. Aucune vérification de lisibilité du flux côté serveur — un
lien mort ou une erreur CORS s'affichent via l'UI d'erreur native de
video.js, pas détectés en amont.

**Placement (1.6.6)** — élément à droite du cartouche entier
(`.analyse-channel-header`, désormais un flex row), pas dans la rangée
de méta-infos ni dans un bloc séparé en dessous. La partie gauche
(éditorial + méta-infos) est enveloppée dans `.analyse-channel-header-main`
(`flex:1`) ; le lecteur est son sibling. Le badge "UTC" a été retiré du
cartouche à cette occasion, et le bouton "Actualiser" déplacé juste à
côté de la puce "Fournisseur" (regroupés — tous deux concernent l'état
de la source — avant les puces période/nombre de programmes plutôt
qu'après).

**Dimensionnement (1.6.6, corrigé en 1.6.7)** — le CSS seul
(`align-self:stretch` + `aspect-ratio:16/9`) ne suffit pas : video.js a
un comportement documenté par défaut qui redimensionne le lecteur
d'après la résolution native du flux une fois ses métadonnées
chargées, écrasant silencieusement toute taille CSS — c'est ce qui
causait le lecteur affiché un instant puis qui disparaissait/changeait
brutalement de taille. `initAnalyseVideoPlayer` mesure désormais la
hauteur réelle du cartouche (`.analyse-channel-header-main`, via
`getBoundingClientRect()`) et passe des pixels explicites à la fois à
l'élément (`style.width`/`height`, prioritaire sur le CSS) et aux
options de video.js (`width`, `height`) — video.js n'a alors plus de
résolution "native" à privilégier en silence. Repli sur 60px si la
mesure échoue, plutôt que de transmettre 0/`NaN`. Le CSS reste en
place comme apparence de secours avant l'exécution du script, mais
n'est plus la seule ligne de défense.

**Plafonnement de largeur (depuis 1.9.1)** — la largeur calculée
(hauteur mesurée × 16/9) n'avait aucun lien avec l'espace réellement
disponible à côté du texte du cartouche ; sur un header plus étroit
(nouveau bandeau latéral fixe, 1.9.0), un nom de chaîne qui casse sur
plusieurs lignes rend le header plus haut, donc la largeur calculée
plus grande — et `flex-shrink:0` (délibéré, pour ne jamais écraser la
vidéo) empêche le layout flex de la contraindre après coup, d'où un
vrai débordement visuel signalé par Cédric sur une capture d'écran de
production. Plafonnée à 42% de la largeur réelle du header
(`.analyse-channel-header`, mesurée séparément du header-main) ; si
la hauteur mesurée aurait produit plus large que ça, la hauteur est
recalculée depuis cette largeur plafonnée — jamais simplement
tronquée — pour ne jamais déformer le ratio 16:9. Repli sur les
dimensions non plafonnées si le conteneur externe n'est pas mesurable.

**Contrôles superposés et centrés sur la vidéo** (34px de diamètre
depuis 1.6.9, agrandis pour rester cliquables confortablement) —
video.js natif désactivé (`controls: false`) : sa barre de contrôle
serait inutilisable à cette échelle. Trois boutons, jamais couplés
entre eux (depuis 1.6.8 — un clic n'importe où déclenchait auparavant
lecture + PiP en même temps, jugé trop ambigu) :
- **▶ / ⏸** — lecture/pause **dans le cartouche même**, rien d'autre.
  Icône synchronisée sur les événements `play`/`pause` réels du
  lecteur (`player.on('play'|'pause', ...)`), pas juste basculée de
  façon optimiste au clic — reste donc correcte même si l'état change
  autrement (ex. depuis les contrôles natifs d'une fenêtre PiP déjà
  ouverte, qui agissent sur ce même lecteur sous-jacent).
- **🔊 / 🔇** (depuis 1.6.9) — coupe/rétablit le son, indépendamment
  de la lecture et du PiP. Même logique de synchronisation, sur
  l'événement `volumechange` du lecteur.
- **⛶** — ouvre le **Picture-in-Picture natif du navigateur**
  (`player.requestPictureInPicture()`), uniquement cette action.
  Repli silencieux si le navigateur ne supporte pas l'API (Firefox
  notamment) — vérifié via `document.pictureInPictureEnabled` plutôt
  que supposé.

Lecture avec son (`muted: false` depuis 1.6.8 — un `muted: true`
initial, mis par précaution, coupait le son alors que le flux en
contient bien ; corrigé). Repli compact (puce rouge "Lecteur
indisponible", même langage visuel que les autres puces) si video.js
n'a pas pu se charger, plutôt que l'ancien bloc `.empty` en pleine
largeur — hors de propos dans une rangée de puces.

Le `<select>` de l'onglet Check (indépendant de la grille) liste les
mêmes sources ("Nom — Fournisseur"), remplit l'URL au choix, et accepte
toujours un nouveau lien tapé à la main — utile pour ré-analyser une
chaîne existante en direct plutôt que de simplement la consulter depuis
D1. Suppression d'une entrée réservée à la clé maître (bouton 🗑,
visible seulement quand une source enregistrée est sélectionnée).

**`channel_id` affiché dans le cartouche** (depuis 1.7.24, sur demande
explicite de Cédric) — une ligne discrète juste sous celle contenant
le badge "Fournisseur" (`.analyse-channel-id-row`), pas un chip comme
les autres éléments de cette ligne : c'est un identifiant technique
pour scripts/commandes wrangler, pas un fait sur la chaîne à repérer
d'un coup d'œil, d'où un traitement visuel volontairement plus sobre
(`opacity:.7`, police plus petite). `user-select:all` sur la valeur —
un seul clic sélectionne l'identifiant complet, l'usage réel (coller
dans `wrangler d1 execute`, ou un appel API direct) ayant toujours
besoin de la chaîne entière. Avant cet ajout, retrouver le
`channel_id` d'une chaîne demandait de passer par les DevTools du
navigateur, l'API `/sources`, ou une requête D1 directe — les trois
restent documentés plus bas (section Provisionnement) comme
alternatives, mais ne sont plus nécessaires pour ce cas d'usage
courant.

**`channel_uuid` affiché juste en dessous** (depuis 1.7.26) — demande
de suivi de Cédric une fois qu'il a eu un vrai UUID à regarder après
avoir exécuté la migration `/admin/migrate-channel-uuid` en
production (1.7.25). Même traitement visuel sobre, sa propre ligne
`.analyse-channel-id-row`, `source.id` déjà chargé côté client dans
les trois endroits où le cartouche se construit — aucun nouvel appel
réseau. Ne s'affiche que si une fiche source existe déjà pour la
chaîne (donc jamais sur un tout premier check encore inédit, avant
qu'un UUID n'ait pu être attribué).

## Suppression d'une chaîne et de ses données (depuis 1.9.27)

Cédric : "en tant qu'admin je devrais pouvoir supprimer une chaine et
ses données." Le bouton "Supprimer" existant (grille de chaînes
mémorisées, clé maître uniquement) ne supprimait auparavant que la
fiche source elle-même en KV (`deleteSource`, `models/sources.js`) —
jamais les vraies données D1 accumulées, ni les références laissées
dans les listes d'accès des utilisateurs. Le vrai texte de
confirmation le disait d'ailleurs explicitement à l'époque : "Oublier
[...] ? Le lien pourra être ré-analysé et ré-enregistré plus tard."
C'était vrai alors — plus maintenant.

**`deleteSourceAndAllData`** (`models/sources.js`) remplace
`deleteSource` comme vraie implémentation de `DELETE /sources/:id` —
supprime réellement :
- Les lignes D1 dans les huit vraies tables qui portent un
  `channel_id`/`channel_uuid` (confirmé en lisant chaque vrai schéma
  de `migrations/*.sql`, pas supposé) : `programs`, `ad_load_daily`,
  `ad_load_hourly`, `ad_load_breaks`, `monetization_daily` (les cinq
  ont `channel_uuid` — suppression sur `channel_uuid = ? OR
  channel_id = ?` pour attraper aussi bien une ligne déjà migrée
  qu'une ligne antérieure jamais rétro-remplie), `content_iab_tags`,
  `program_identities`, `stream_sessions` et `stream_scte_events` (channel_id seul —
  suppression sur `channel_id = ?`).
  `iab_keyword_rules` et `access_audit_log` n'ont volontairement
  jamais de traitement ici — ni l'une ni l'autre n'est vraiment liée
  à une chaîne spécifique (règles de mots-clés globales, journal
  d'audit des clés API).
  **Mise à jour 2026-09-25** (Cédric : "retire de la base de donnée la
  chaine konbini et les data associées") : `monetization_daily`
  (migrations/0019) et `stream_checks` (migrations/0018, supprimée depuis en 0022) avaient été
  ajoutées après cette liste (1.9.27) et n'avaient jamais été
  branchées ici — une suppression de chaîne laissait leur historique
  monétisation/stream derrière elle, invisible (aucun onglet ne
  s'affiche pour une chaîne qui n'existe plus) mais jamais réellement
  effacé de D1. Corrigé une fois pour toutes plutôt que juste pour ce
  cas précis.
- Les références orphelines dans `channelIds`/`epgAlertChannelIds` de
  chaque utilisateur — une référence à une chaîne disparue est déjà
  sans danger en pratique (toute route qui vérifie ces listes traite
  déjà "introuvable" comme "non autorisé"), mais la laisser traîner
  serait vraiment déroutant pour qui relit cette liste plus tard.
- L'entrée éventuelle dans `epg_runway_alert_state` (KV,
  `lib/epg-runway-alert.js`).
- Enfin la fiche source elle-même (même nettoyage KV qu'avant).

**Robustesse** — une seule vraie table qui échoue (schéma pas encore
migré, etc.) ne bloque jamais le reste du nettoyage, même posture déjà
établie pour `handleMigrateChannelUuid` (`routes/users.js`) sur ce
même genre de travail multi-tables — chaque échec réel est rapporté
explicitement dans la réponse plutôt qu'avalé silencieusement.
Fonctionne aussi sans binding D1 configuré (la suppression KV de la
source reste effective, le nettoyage D1 est simplement ignoré).

**Message de confirmation mis à jour** en conséquence — annonce
maintenant explicitement une vraie suppression définitive et
irréversible des données, plutôt que l'ancien texte rassurant qui
n'est simplement plus vrai.

## Actualisation — bouton manuel & cron automatique

Deux façons de garder les données D1 à jour sans repasser par un check
manuel complet :

**Bouton "Actualiser"** — dans l'en-tête de l'onglet Analyse (à côté du
nom de la chaîne), disponible que l'entrée se soit faite via la grille
ou via un check en direct. `POST /channel-refresh` avec `{channel_id}` :
résout l'URL depuis le catalogue de chaînes mémorisées (`channel_id` →
`url`), relance exactement le même pipeline qu'un check normal
(`runCheckAndPersist`, voir plus bas), puis recharge Frise/Heatmap/ADN
en place. Cas limite géré explicitement : si l'ADN affiché est sur "Ce
relevé" (le relevé en direct, pas D1), l'actualisation ne le retouche
pas — re-fetcher ce scope avec des données vides l'aurait simplement
vidé sans raison, vu que "Ce relevé" ne représente jamais D1 de toute
façon.

**Cron automatique** (`refreshAllChannels`, toutes les heures depuis
1.9.5 (12h en 1.7.40 → hourly en 1.9.5, sur demande explicite de
Cédric) — voir `[triggers]` dans `wrangler.toml`, second cron distinct
de la purge de rétention) — reparcourt chaque chaîne mémorisée ayant
une URL, best-effort par chaîne (un flux mort n'interrompt pas les
autres). Réutilise le modèle insert-only + dédoublonnage à la lecture
déjà en place : pas de logique de "diff" séparée, un simple
refetch+parse+insert périodique suffit, exactement comme documenté
dans la section D1 ci-dessous. **Plafonné à 1 seule chaîne par
exécution** (20 jusqu'en 1.9.5) — au-delà, l'excédent attend le cycle
suivant plutôt que de risquer de dépasser le budget CPU en une seule
fois (voir section CPU Workers : cette fonctionnalité demande dans les
faits le plan payant dès qu'il y a plus qu'une poignée de chaînes à
boucler dans une seule invocation cron). Le plafond a été redescendu
de 20 à 1 après une vraie preuve en production (`GET /admin/cron-log` :
chaque run `channel-refresh` avait un `started_at` mais jamais de
`completed_at` ni d'erreur — la signature exacte d'une terminaison de
plateforme par dépassement CPU, invisible à tout `try`/`catch`
applicatif) ; le cron lui-même est passé à toutes les heures pour
compenser, une rotation complète prenant désormais environ (nombre de
chaînes) heures plutôt que de ne jamais aboutir.
**Rotation par ancienneté de vérification** (depuis 1.5.37, corrige un
vrai bug) — trie par `lastCheckedAt` croissant avant de tronquer au
plafond ; une chaîne jamais vérifiée compte comme infiniment en
retard, toujours prioritaire. Avant ce correctif, c'était une simple
troncature par ordre de création de l'index KV (les nouvelles chaînes
s'ajoutent en fin de liste) : les mêmes chaînes les plus anciennes
gagnaient à chaque cycle, et tout ce qui dépassait le plafond n'était
**jamais** rafraîchi par le cron, découvert via un signalement de
chaînes à "11h" de dernière vérification malgré le cycle de 6h. Avec
plusieurs chaînes mémorisées, plusieurs cycles restent nécessaires pour
couvrir tout le monde une fois — limite arithmétique assumée, plus une
famine permanente pour certaines. Un vrai bug de comparateur
(`-Infinity - (-Infinity)` produit `NaN`, pas `0`, un comparateur de
tri invalide en JS) rendait cet ordre non déterministe entre plusieurs
chaînes jamais vérifiées simultanément — corrigé en 1.9.5 avec une
vraie égalité explicite avant la soustraction. Une chaîne dont le
check lève une vraie exception (hôte injoignable) voit maintenant
aussi son `lastCheckedAt` avancé (`touchSourceLastChecked`,
`models/sources.js`) — sans ça, avec un plafond à 1 seule chaîne, une
chaîne durablement injoignable resterait éternellement "la plus stale"
et monopoliserait tous les passages de cron suivants, affamant
définitivement toutes les autres.

**Correctif — un flux temporairement invalide ne bloquait plus la mise
à jour de `lastCheckedAt`** (depuis 1.7.15, second bug de staleness
trouvé, différent de la rotation ci-dessus) — `normalize()` renvoie
`pivot: null` sur tout échec de parsing (panne fournisseur, page
d'erreur HTML au lieu du flux attendu). `runCheckAndPersist` ne
mettait à jour `lastCheckedAt` que si `pivot` était vrai — une chaîne
dont le flux se mettait à échouer ne voyait donc plus jamais sa date
avancer, **tout en étant comptée comme "succeeded"** par le cron
(aucune exception levée), un mode d'échec invisible dans la
comptabilité du cron lui-même. Corrigé : la mise à jour de
`lastCheckedAt`/`hasErrors` ne dépend plus que de la tentative, pas de
sa réussite ; `refreshAllChannels` distingue désormais `succeeded`
(parsing réussi), `invalid` (tentative faite, flux en échec — l'état
précédemment compté à tort comme "succeeded") et `failed` (la requête
elle-même a levé une exception), avec le détail de chaque échec.
`scheduled()` (`index.js`) journalise désormais le résultat de chaque
cycle via `console.log`/`console.error` (visible via `wrangler tail`)
au lieu d'avaler silencieusement toute exception — c'était
potentiellement la seconde moitié du problème, puisque rien ne
révélait jamais un `refreshAllChannels` qui aurait échoué avant même
d'atteindre la boucle par-chaîne.

**Logique partagée** (`runCheckAndPersist` dans `routes/doctor.js`) —
le pipeline fetch+normalize+valide+persiste n'existe qu'une fois,
appelé par `/doctor` (HTTP), le cron, et `/channel-refresh` — pas trois
copies qui pourraient diverger avec le temps.

## Onglet Analyse — Frise temporelle, vue hebdomadaire & ADN

Les trois outils d'analyse de contenu vivent dans l'onglet **Analyse**,
calculés à partir du dernier relevé lancé dans Check (état vide tant
que rien n'a été analysé). En-tête commun aux trois : nom de la chaîne
analysée (+ fournisseur si connu) — sinon perdu en naviguant dans cet
onglet.

**Frise temporelle** (`client/timeline.js`) — un bloc encadré par
programme, positionné par horaire réel (précision plus fine que la
grille 5 min affichée en repère), vignette 16:9 + titre, une fenêtre de
4h = toute la largeur de la page. Clic sur un bloc → panneau de détails
sous la frise : titre, sous-titre, horaires exacts, durée, genre,
langue, description — tout ce que l'import a capturé pour ce
programme ; bloc actif mis en évidence. **Programme en erreur** (Doctor
— `missingTitle`, `missingTime`, `invalidRange`, `zeroDuration`
uniquement, pas les warnings comme les chevauchements) → barre rouge
horizontale en bas du bloc, y compris pour les blocs historiques
chargés depuis D1 (via `has_error` persisté, pas seulement pour le
check en cours). Navigation ← 4h / 4h → pour parcourir le flux complet
**et au-delà** : dès qu'on dépasse ce que le check en cours a couvert,
la frise interroge `/channel-history` (D1) et étend la fenêtre chargée
en mémoire, sans jamais re-fetcher une plage déjà chargée. Sans
`channel_id` (flux malformé), retombe sur une navigation bornée à ce
qui a été chargé, sans requête. Horaires en UTC, non ajustés à un
fuseau audience. v1 : pas d'empilement multi-lignes en cas de
chevauchement (Doctor le détecte déjà comme erreur, donc rare en
pratique).

**Frise réellement sourcée depuis D1** — `/doctor` attend l'écriture
D1 puis relit la même plage (`report.timeline_programs`), plutôt que
d'afficher directement le parsing brut en mémoire. `report.programs`
(table Programmes/Constats, flags de validation) reste sourcé du
parsing frais.

**Vue hebdomadaire** (`client/heatmap.js`, `lib/heatmap.js`) — grille
7 jours × 24 heures, une métrique sélectionnable colore chaque case :
- **Densité** — % de l'heure couvert par de la programmation
- **Fraîcheur (semaine)** — % de titres non répétés *dans la semaine
  actuellement affichée à l'écran* — pas "contenu inédit" au sens
  large. Un titre qui n'apparaît qu'une fois dans ces 7 jours compte
  comme 100% frais même si c'est une rediffusion vieille de plusieurs
  mois ; la même émission peut donc afficher un score différent selon
  la semaine sélectionnée. Libellé et infobulle reformulés en 1.5.28
  après avoir identifié que le nom initial ("Fraîcheur" seul)
  suggérait à tort un contenu réellement inédit.
- **Qualité des données** — % de programmes sans erreur Doctor sur ce
  créneau (`has_error`, voir "Persistance des programmes" ci-dessous)

Sélecteur de semaine + bouton "Aujourd'hui" (même pattern que l'ADN).
Toute date choisie se recale automatiquement sur le lundi de sa
semaine (`snapToMondayMs` côté serveur, `snapToMondayIso` côté client
— depuis 1.5.31, la grille commence toujours un lundi et finit un
dimanche, jamais un intervalle arbitraire de 7 jours démarrant sur la
date brute choisie). Clic sur une case → détail en dessous. `GET /channel-heatmap?channel_id=X&week_start=…`
agrège via `queryProgramsInRange` (même dédoublonnage que la frise et
l'ADN) puis `buildHeatmap()`. Les programmes à durée nulle ou invalide
comptent bien dans la qualité (c'est justement la classe d'erreur la
plus sévère) même s'ils ne contribuent rien à la densité (pas
d'antenne réelle).

**ADN de la chaîne** — voir section dédiée ci-dessous, y compris le
sélecteur de période (avec bouton retour à la semaine en cours).

## ADN de la chaîne

Carte "ADN de la chaîne" dans l'onglet Analyse, calculée avec
`lib/dna.js` (aucune duplication : la même fonction sert le relevé
courant et les agrégats historiques ci-dessous) :

**KPI de tête** (`.kpi-row`, inspirés du mockup "OKAST Channel
Intelligence", voir plus bas) — durée médiane (+ moyenne en pied),
concentration top 5/10 en % d'antenne, titres uniques. Libellés
reformulés en 1.5.38 suite à un retour "pas clairs" : **Format
typique** / **Taux de rediffusion** / **Concentration du catalogue** /
**Ampleur du catalogue** — même sens, juste plus immédiat à lire.

**Concentration : top 5 / 10 / 20 en % d'antenne** (`top5_airtime_pct`
/ `top10_airtime_pct` / `top20_airtime_pct`, top20 depuis 1.5.45) —
même calcul exact, pondéré par la minute pas par occurrence. La carte
"Ampleur & concentration du catalogue" n'affiche la ligne "Top 20"
que si le catalogue dépasse 10 titres uniques (en dessous, top 20
serait trivialement identique à top 10). Concentration au niveau
**franchise** (pas juste titre) volontairement pas implémentée —
dépendrait de `franchise_groups`, jamais validé sur de vraies données
multi-épisodes ; à faire seulement après cette validation.

**"Taux de rediffusion" et la carte Rotation montrent deux pondérations
différentes, pas le même chiffre** (depuis 1.5.39, corrige un doublon
signalé — la première réponse avait retiré la carte, remise sur
retour direct de Cédric avec cette distinction à la place) : la carte
KPI affiche `repetition_rate_pct` (**pondéré par occurrence** — % de
programmes qui ne sont pas la première diffusion de leur titre) en
valeur principale, le pied de carte donnant `repeat_airtime_pct`
(**pondéré par la minute**) ; l'anneau de la carte Rotation juste en
dessous fait l'inverse, `repeat_airtime_pct` au centre. Un programme
diffusé une seule fois mais long peut dominer l'antenne sans jamais
apparaître comme "répété" en comptage — les deux angles se
complètent, aucun n'est redondant avec l'autre.

**Phrase de synthèse** (depuis 1.5.38, `synthesizeDnaKpiSentence()`)
au-dessus de la ligne de KPI — combine les 4 indicateurs en une seule
phrase lisible (ex. *"Grille en format très court, catalogue
modérément large (41 titres) — rediffusion difficile à évaluer sur un
échantillon aussi court."*). Reprend l'idée des "libellés qualitatifs"
proposée plus tôt dans le projet (jamais implémentée à l'époque, faute
de calibration). Seuils documentés en dur dans le code générateur —
première proposition, pas calibrée sur de vraies chaînes, à ajuster
ensemble si besoin. Cas dégénéré géré explicitement : zéro titre
renvoie "Pas assez de programmes..." plutôt qu'une phrase d'apparence
confiante mais absurde (bug trouvé en testant, avant la mise en ligne).

Depuis 1.5.23, chaque groupe de métriques vit dans sa propre carte
(Format & rythme, Rotation avec anneau SVG, Ampleur & concentration,
Architecture de grille...) plutôt que dans une seule carte à sections
empilées — inspiré de la mise en page du mockup "OKAST Channel
Intelligence". Les chips de couverture (disponible/partielle/
indisponible/uniforme par dimension) ont migré vers l'onglet Check
(section "Prise en charge des métadonnées", voir plus bas) pour
coller au placement du mockup — l'ADN ne les montre plus directement.

**Avertissement échantillon court** (depuis 1.5.28) — `sample_span_hours`/
`is_short_sample` (seuil 48h) calculent l'étendue temporelle réelle
couverte par les données, pas juste le nombre de programmes. Sur une
fenêtre courte, une rediffusion n'a simplement pas eu le temps de se
produire ; Rotation et le KPI "Rediffusion (antenne)" affichent alors
un avertissement explicite plutôt qu'un chiffre flatteur mais peu
fiable présenté avec la même autorité qu'un calcul sur 90 jours.

Cartes détaillées :
- **Répartition thématique** — temps d'antenne par catégorie (top 8),
  libellés nettoyés des artefacts d'encodage type underscore de fin
  (`nature_` → `nature`, vu chez TV Monaco)
- **Classification (rating mix)** — masquée si une seule valeur
  uniforme (pas de variance à montrer). Affiche l'échelle déclarée
  (`rating.system`) quand la source la fournit ; sinon avertissement
  explicite — un rating brut ("3", "4") sans échelle connue n'est pas
  interprétable
- **Daypart DNA** (depuis 1.5.43, `daypart_dna` dans `lib/dna.js`) —
  nuit / matin / après-midi / soirée, en UTC (pas ajusté au fuseau de
  l'audience — à garder en tête pour l'interprétation). Pour chaque
  tranche : part d'antenne, durée médiane, titres uniques,
  concentration top5 (pondérée minute) et catégorie dominante, calculés
  dans la MÊME boucle principale que `daypart_profile` (pas de second
  passage). Répond à "qu'est-ce qui passe réellement à chaque tranche",
  pas juste "combien d'antenne elle occupe" — une chaîne "sport
  l'après-midi, nature la nuit" serait invisible avec juste un % par
  tranche, visible ici. Rendu en tableau (réutilise `.rule-table`, le
  style déjà en place pour le moteur de règles qualité). N'apparaît que
  s'il y a au moins une tranche avec des données. Première brique
  implémentée d'une comparaison avec un document de stratégie d'analyse
  de programmation — identifiée comme la priorité n°1 (le plus gros écart
  entre ce que proposait le document et ce qui existait déjà).

  (Un widget "Profil horaire" séparé, affichant uniquement la part
  d'antenne par tranche en barres, a existé jusqu'à 1.6.0 — supprimé en
  1.6.1 : pur doublon de la colonne "Antenne" de ce tableau. Le champ
  `daypart_profile` reste calculé côté serveur sans changement, seul
  l'affichage a disparu.)
- **Schedule Architecture — blocs homogènes + taux d'alternance**
  (depuis 1.5.46, `schedule_architecture` dans `lib/dna.js`, calculé
  par `buildScheduleArchitecture()` séparément de la boucle
  principale — a besoin des programmes re-triés par horodatage réel,
  pas de l'ordre du tableau d'entrée) — troisième et dernière brique
  de la comparaison avec le document de stratégie. Volontairement
  recentré sur ce qui est calculable SANS dépendre de
  `franchise_groups` (jamais validé sur de vraies données
  multi-épisodes) : **blocs** = séquences consécutives de programmes
  de même catégorie (les non-catégorisés forment leur propre bloc
  valide) ; **taux d'alternance** = % des transitions consécutives où
  le palier de durée change (mêmes 4 paliers que `duration_profile`,
  factorisés dans `durationBucketOf()` pour éviter une deuxième copie
  divergente). Programmes à durée nulle exclus du calcul d'alternance
  mais toujours comptés pour les blocs. Garde-fou à 5 programmes
  chronologiquement situés minimum, sinon `null` — en dessous, "bloc"
  et "alternance" ne seraient que du bruit habillé en motif. "Rendez-
  vous récurrents" et "événements longs" (les deux autres sous-
  concepts du document) restent hors scope pour la même raison que la
  concentration par franchise : dépendent de `franchise_groups`.
- **Profil de durée** (fixe) — court (<15min) / standard / long / très long
- **Répartition adaptative des durées** — buckets calculés depuis les
  quintiles de la distribution réelle plutôt que des tranches fixes,
  affichée uniquement si elle apporte plus qu'un seul bucket (sinon le
  profil fixe ci-dessus suffit). Beaucoup plus lisible qu'un découpage
  fixe pour une chaîne à créneaux atypiques (5 min ou 90 min).
- **Taux de répétition** (occurrence) + **programmes les plus
  rediffusés** — lignes collapsibles (vignette, titre, badge `xN`
  justifié à droite, chevron) ; dépliée, chaque ligne montre le détail
  complet du contenu (image, sous-titre, durée/genre/langue,
  description) dans la même mise en page que le panneau de détail de
  la frise temporelle, plus la liste chronologique des dates de
  diffusion.
- **Franchise / séries** — regroupement volontairement prudent : trois
  signaux de corroboration possibles (marqueur "S1"/"Saison N", données
  structurées `episode.season`/`episode.episode` issues du
  normalisateur, ou sous-titre exact en suffixe du titre), jamais de
  correspondance floue/similarité — le marqueur de saison est retiré
  du nom affiché plutôt que laissé tel quel. N'apparaît que si le même
  nom dérivé concerne au moins **2 titres distincts** (une simple
  rediffusion du même titre ne compte pas — déjà couverte par le taux
  de répétition ci-dessus). Le mécanisme de découpage est ancré sur des
  fixtures réelles ; son comportement de *regroupement* (plusieurs
  épisodes d'une même émission unifiés correctement) n'a été vérifié
  qu'avec des données synthétiques — aucune fixture réelle disponible
  ne contient d'exemple multi-épisodes d'une même émission.
- **Mots-clés dominants** — tokenizer + liste anti-bruit FR/EN/ES/DE/IT
  maison, pas de lib externe. Espagnol ajouté en 1.5.28 après avoir
  confirmé que "los" ressortait en mot-clé n°1 sur un vrai flux
  espagnol ; allemand et italien ajoutés en 1.5.29 sur le même modèle.
  D'autres langues (portugais, néerlandais...) restent un angle mort
  connu, pas encore couvertes faute de cas concret rencontré
- **Langue(s)** — nécessite `<language>` dans le flux XMLTV (absent
  du JSON OKAST natif)

**Pistes de programmation** (depuis 1.5.44, `buildProgrammingInsights()`
dans le générateur client) — carte de clôture de l'ADN, bordure dorée
(`.next-layer-card`). Moteur de recommandations déterministes à seuils,
3 axes indépendants (rediffusion, concentration du catalogue,
différenciation horaire — ce dernier via `daypart_dna`, 1.5.43),
ton "observation → implication → option" jamais "erreur → corrige",
jamais de verdict automatique. Garde-fous : silencieux sur
`is_short_sample`, sur catalogue ≤5 titres uniques (le top 5 y est
trivialement 100%), et sur moins de 2 tranches horaires avec données
réelles. N'apparaît que si au moins un axe se déclenche — zéro piste
générée sur données neutres, jamais de constat fabriqué de force.
Deuxième brique implémentée d'une comparaison avec un document de
stratégie d'analyse de programmation, après Daypart DNA (1.5.43).

**Sélecteur de période** — quand la chaîne a un `channel_id`, un
sélecteur au-dessus de la carte permet de recalculer l'ADN sur :
- **Ce relevé** (défaut) — comportement d'origine, aucun appel réseau
- **Une semaine** — date de début au choix (bouton "Aujourd'hui" pour
  revenir à la semaine en cours), `GET /channel-dna?range=week&week_start=…`.
  Toute date choisie se recale sur le lundi de sa semaine (même
  logique que la Vue hebdomadaire ci-dessus, depuis 1.5.31) — la
  fenêtre agrégée est toujours un vrai Lun→Dim, jamais 7 jours
  commençant sur la date brute sélectionnée.
- **Historique complet (90j)** — toute la fenêtre de rétention, `GET /channel-dna?range=90d`

Les deux modes agrégés interrogent D1 via `queryProgramsInRange` (la
même fonction que la frise, déduppliquée par créneau) puis passent le
résultat à `buildDna()` — c'est littéralement le même calcul, juste
nourri par plus de programmes. Une période sans données renvoie
`dna: null`, affiché comme "Aucune donnée pour cette période" côté
client plutôt qu'une carte vide ou une erreur.

Le serveur ne renvoie que l'agrégat calculé, jamais les descriptions
complètes de chaque programme — le payload reste borné même sur un
gros flux ou 90 jours d'historique.

## Ad Load Profile (depuis 1.6.0)

**Onglet "Ads" dédié** (depuis 1.6.12, entre Analyse et Users) — tout
ce qui concerne la publicité (profil, inventaire de spots, pression
horaire, recommandations) vit dans son propre onglet plutôt qu'en bas
de l'onglet Analyse, où la pile de cartes était devenue longue et sans
rapport avec le contenu de cet onglet (frise/heatmap/ADN). Onglet
**entièrement caché** si la chaîne affichée n'a aucun moyen d'avoir des
données publicitaires — `refreshAdsTab()` (`client/adload-view.js`)
centralise cette décision (`isOkastChannel`, même condition qu'avant),
appelée par les trois points d'entrée de l'Analyse (check en direct,
sélection d'une chaîne mémorisée, "Actualiser") plutôt que chacun ne la
duplique de son côté. Si l'onglet Ads est actif au moment où la chaîne
affichée devient inéligible (ex. on regardait l'onglet Ads puis on
bascule vers une chaîne non-OKAST), redirection automatique vers
Analyse — sinon l'onglet Ads resterait actif, caché, affichant du
contenu périmé sans qu'on puisse le fermer.

Carte de profil structurel de l'inventaire publicitaire programmé
(avails), pas de la publicité effectivement diffusée ou vendue. Aucune
donnée de remplissage, de vente ou de revenu n'est disponible ni
dérivable de ce qui est importé ici ; le vocabulaire ("avails", "charge
théorique") est choisi précisément pour ne jamais suggérer le contraire.

**Import réservé aux chaînes produites par OKAST** — la carte entière
(bouton d'import compris) ne s'affiche que si `isOkastChannel(provider,
format)` est vraie, où :
- `provider === 'OKAST'` (métadonnée `source-info-name` du XML), OU
- `format === 'okast_json'` (le flux EPG lui-même est du JSON OKAST natif)

Les deux signaux sont indépendamment suffisants — une chaîne éditée en
XMLTV générique mais produite par OKAST reste éligible, et vice-versa.
`format` est désormais persisté sur chaque fiche source (KV,
`models/sources.js`), à côté de `provider`, spécifiquement pour rendre
ce gating possible côté client sans requête supplémentaire.

**Attention à deux pièges déjà rencontrés en réel** (corrigés en
1.6.2, testés en permanence) :
- L'attribut `source-info-name` sur `<tv>` (graphie du DTD XMLTV
  standard) n'est **pas** universellement respecté — un vrai export
  OKAST écrit `source_info_name` (underscore). `lib/normalizer.js`
  lit désormais les deux graphies (`sourceInfoName()`).
- La valeur réelle du provider OKAST est `"OKAST Channels"`, pas
  `"OKAST"` seul — `isOkastChannel()` teste une sous-chaîne
  (`.includes('OKAST')`, insensible à la casse), jamais une égalité
  stricte.

**Format CSV attendu** — colonnes repérées par nom (ordre libre) :
`date` (YYYY-MM-DD), `adbreaks_number`, `adbreaks_global_duration_s`.
La colonne `adbreaks_minutes_per_hour`, si présente dans l'export
source, n'est **jamais lue** : elle s'est révélée mal nommée sur le
premier fichier analysé (ses valeurs sont en réalité
`adbreaks_number / 24`, pas des minutes réelles). La charge horaire
réelle est systématiquement recalculée depuis
`adbreaks_global_duration_s`.

**Calcul** (`lib/adload.js`, pur, testé isolément avec un vrai export
comme fixture permanente — `fixtures/ad-load-scte-sample.csv`) :
avails/jour (moyenne, min, max), avails/heure, durée moyenne d'un
avail (calculée globalement — durée totale ÷ nombre total d'avails,
pas une moyenne de moyennes journalières) avec son écart-type
journalier, minutes d'avail/heure, et charge théorique en % du temps
d'antenne (temps d'avail ÷ 24h). Lignes invalides ignorées
individuellement avec avertissement plutôt que de faire échouer tout
l'import ; une date en double dans un même fichier garde la dernière
occurrence.

**Persistance** — `migrations/0004_ad_load.sql`, table
`ad_load_daily`, une ligne par `(channel_id, date)`, **upsert-only**
(contrairement à `programs`, insert-only par design) : un ré-import
d'une période chevauchante corrige les jours concernés en place plutôt
que de les dupliquer — c'est un rapport agrégé rejouable, pas un
snapshot à préserver dans le temps.

**Routes** — `POST /channel-ad-load` (import, body `{channel_id, csv}`)
et `GET /channel-ad-load?channel_id=…` (lecture), même palier d'accès
que `/channel-dna` : n'importe quelle session authentifiée, filtrée
par `channelForbidden()` — un utilisateur restreint sur une chaîne
peut importer/consulter son profil, pas réservé à la clé maître.

**Graphique de tendance** — SVG pur (aucune librairie), une seule
courbe (avails/jour). Pas de deuxième courbe pour la durée moyenne :
elle reste quasi constante d'un jour à l'autre (voir l'écart-type
affiché), une seconde ligne se superposerait presque exactement à la
première sans ajouter d'information.

**Axe X et tooltip** (depuis 1.6.10) — chaque jour importé a sa propre
étiquette (jour du mois) sous le graphique, pas seulement les dates de
début/fin — au-delà de 31 points, les étiquettes s'espacent
proportionnellement plutôt que de se chevaucher. Survol de n'importe
quel point → tooltip avec la date, le nombre d'avails de ce jour et
son écart signé vs la moyenne de la période (ex. "+8.8% vs moyenne"),
et la charge théorique de ce jour — calculé entièrement côté client à
partir de `stats.series` déjà chargé, aucun aller-retour serveur.
Chaque point combine un petit disque visible (2.5px) et un disque
invisible plus grand (9px) superposé comme cible de survol — le disque
visible seul serait trop petit à viser précisément. Position de la
tooltip dérivée des coordonnées réelles de l'événement souris relatives
au conteneur, pas du système de coordonnées interne du SVG (qui ne
correspond pas 1:1 aux pixels écran une fois le SVG mis à l'échelle).

**Inventaire potentiel de spots** (depuis 1.6.6) — section séparée des
KPI d'avails ci-dessus, volontairement : ceux-là décrivent ce qui est
**programmé** (avails), celle-ci une estimation **dérivée** qui dépend
d'une hypothèse (longueur de spot) choisie manuellement. Sélecteur à
5 valeurs fixes — 60/45/30/15/10s, pas de saisie libre — ce sont les
seules longueurs de spot réellement standards/vendables, un nombre
arbitraire ne correspondrait à rien de commercialisable. Jamais appelé
"impressions" : une impression nécessite une donnée d'audience/reach,
absente ici ; c'est un chiffre de capacité (offre), pas de diffusion —
rappelé explicitement dans l'infobulle. Calculé **jour par jour**
(durée d'avails du jour ÷ longueur de spot, puis moyenne) plutôt qu'en
multipliant les deux moyennes globales déjà affichées entre elles —
plus rigoureux si le nombre d'avails varie sensiblement d'un jour à
l'autre. Deux lectures : discrète (`Math.floor` par jour puis moyenne
— le nombre réel de spots vendables) et continue (sans arrondi
intermédiaire — pour comparer la capacité dans le temps sans effet de
seuil à chaque frontière de spot), plus des extrapolations
hebdomadaire/mensuelle explicitement annotées comme des projections.
**Les 4 KPI affichés sont arrondis vers le haut** (`Math.ceil`, depuis
1.6.11 — sur demande explicite ; auparavant arrondi standard à 1
décimale) : pour une estimation de capacité, sous-évaluer est jugé
plus trompeur que sur-évaluer. Recalcul entièrement côté client au
changement de sélection — `stats.series` (déjà récupéré) contient tout
le nécessaire, aucun aller-retour serveur.

**Navigation temporelle sur le graphique de tendance (depuis
1.8.11)** — signalé par capture d'écran : avec des coupures
détaillées importées sur plusieurs semaines, le graphique compressait
des centaines de points horaires dans une seule vue statique
illisible. Fenêtrage purement côté client (la série complète est déjà
chargée, aucun nouvel appel réseau nécessaire) : une semaine
(168 points) à la fois en vue horaire, avec ← Semaine / Semaine →,
même granularité que le reste de l'app ; la vue quotidienne n'est
jamais fenêtrée (bien moins de points à cette granularité). Par
défaut sur la fenêtre la plus récente, réinitialisée automatiquement
à chaque nouvel import (détecté par référence d'objet, pas un
drapeau explicite à faire circuler).

## Données publicitaires au niveau de la coupure (scaffolding, depuis 1.7.17)

Granularité manquante pour calculer une vraie exposition publicitaire
par contenu — `break_start`/`break_duration` étaient nommés comme la
donnée absente dans les commentaires du code depuis le tout début de
Content Intelligence ("would unlock daypart-level load and a real
regulatory-headroom check ; day-granularity data can't answer
either"). Construit contre un **fichier de test auto-généré**, sur
demande de Cédric, plutôt que d'attendre le vrai export OKAST — même
démarche que le format horaire (1.6.11), déjà bâti de cette façon
avant d'avoir un vrai fichier.

**Schéma** — une ligne par coupure publicitaire, pas par spot
individuel (cohérent avec ce que "break_start/break_duration"
désignaient déjà comme une paire, pas une liste de durées par spot) :

```
date,break_start,break_duration_s,adbreaks_number
2026-08-20,2026-08-20T10:15:00.000Z,45,3
```

**`scripts/gen-ad-load-breaks-fixture.mjs`** — générateur
**déterministe** (PRNG à seed fixe, un mulberry32 sans dépendance —
jamais `Math.random`, pour que régénérer le fichier ne change jamais
silencieusement ce qu'un test lié à la fixture vérifie) : 14 jours,
~850 coupures. Motif volontairement non-uniforme plutôt qu'un bruit
plat — coupures plus denses et plus longues en prime time (19h-22h),
creuses la nuit (0h-4h) — l'intérêt du fichier étant d'exercer des cas
limites réalistes (coupures tombant à des positions arbitraires par
rapport aux limites de programme), pas juste de produire des données
qui ressemblent à quelque chose de loin.

**`parseAdLoadBreaksCsv()`** (`lib/adload.js`) — même rigueur de
validation que `parseAdLoadHourlyCsv` (ligne par ligne, avertissements
nommés, dernière occurrence gagne sur un `break_start` en double,
même après normalisation de deux représentations ISO différentes du
même instant). `adbreaks_number` (spots par coupure) est **optionnel** —
absent du fichier ou illisible sur une seule ligne, il dégrade cette
ligne à `avails_number: null` plutôt que de rejeter la ligne entière :
la plupart de ce que cette granularité débloque (croisement par
contenu, charge par tranche horaire) n'a besoin que du
timing/de la durée, pas du décompte de spots.

**Migration `0006_ad_load_breaks.sql`** + persistance
(`upsertAdLoadBreaks`/`getAdLoadBreaksRange`, `models/adload.js`) —
upsert sur `(channel_id, break_start)` plutôt qu'un bucket date/heure
plus grossier : `break_start` est lui-même l'identité naturelle de la
ligne à cette granularité.

**`POST`/`GET /channel-ad-load-breaks`** (`routes/adload.js`) — mêmes
garanties d'accès que le reste (`channelForbidden`, tous paliers
d'authentification). `GET` renvoie les lignes brutes pour une plage
`[since, until)`, pas encore un profil calculé — pas de widget
d'affichage dédié pour l'instant.

**Import depuis l'app** (introduit en 1.7.19, **retiré en 1.7.22** — voir
la section "Import CSV unifié pour tout l'écran Ads" plus bas). À
l'origine une carte "Coupures publicitaires détaillées" dédiée dans
l'onglet Ads, avec son propre bouton d'import
(`renderAdLoadBreaksImport`/`initAdLoadBreaksImport`). Cédric a signalé
que ça créait une confusion réelle avec l'import horaire séparé
(1.7.21) puis avec l'import quotidien lui-même (1.7.22) — les trois
ont depuis été consolidés en un seul bouton unifié, qui détecte le
format automatiquement. Paragraphe conservé pour l'historique de
conception ; ces deux fonctions n'existent plus dans le code actuel.

## Vrai format OKAST reçu — le scaffolding devient réel (depuis 1.8.8)

Le schéma ci-dessus (`break_start,break_duration_s,adbreaks_number`)
était une hypothèse de travail, explicitement marquée provisoire
depuis 1.7.33 ("Expect to adjust... once a real OKAST break-level
file is seen"). Le vrai fichier est arrivé
(`ad_break_scte_report-2026-08-01-2026-08-23.csv`, 1508 coupures,
23 jours) — **et c'est un format structurellement différent**, pas une
variante.

**Découverte confirmée directement par Cédric** : l'outil de
scheduling ne connaît jamais le nombre d'avails par coupure — "on n'a
pas cette information dans l'outil de scheduling, il crée des
adbreaks d'une durée fixe, qui seront ensuite remplis par l'adserver".
Le vrai format n'a donc **aucune colonne `adbreaks_number`** ; à la
place, une colonne `adbreak_name` identifie le **gabarit** de la
coupure ("Ad break 1min", "Ad break - interprogrammes"), et
`start_time` (une heure seule, `HH:MM:SS`) est séparée de `date`
plutôt qu'un timestamp ISO combiné dans une seule colonne :

```
date,adbreak_name,start_time,duration_s
2026-08-01,Ad break 1min,02:17:02,64.8
```

**`parseAdLoadBreaksCsv()`** (`lib/adload.js`) détecte désormais
automatiquement lequel des deux formats un fichier utilise, à partir
des colonnes présentes dans son en-tête (`break_start`/
`break_duration_s` pour l'ancien format provisoire ; `adbreak_name`/
`start_time`/`duration_s` pour le vrai format OKAST) — aucun
changement requis côté appelant, `upsertAdLoadBreaks`/import unifié
restent identiques. `avails_number` reste toujours `null` pour le
nouveau format : ce n'est pas un cas nouveau à gérer, il était déjà
pleinement supporté depuis 1.7.33 (voir plus haut — un fichier omettant
le décompte de spots dégrade la ligne à `avails_number: null`, ne la
rejette pas). Le repli sur 1 avail implicite lors de l'agrégation
(`existing.avails_number += r.avails_number != null ? r.avails_number : 1`)
s'applique donc directement, sans modification.

`adbreak_name` **est** une vraie donnée nouvelle que l'ancien format
ne portait pas — conservée comme `break_name` (nullable,
`migrations/0009_ad_load_breaks_name.sql`), propagée de bout en bout
par `upsertAdLoadBreaks`/`getAdLoadBreaksRange`/`getAllAdLoadBreaks`
(`models/adload.js`). Le vrai fichier est copié dans
`fixtures/ad_break_scte_report-real-2026-08-01-2026-08-23.csv` comme
référence de test, testé aux côtés du fixture synthétique existant
(`verify-adload-breaks-real-format.mjs`).

Pas encore fait, faute de demande explicite : afficher `break_name`
quelque part dans l'interface (panneau de détail de la heatmap de
taux de remplissage, par exemple) — seule l'intégration
parseur/modèle a été demandée pour l'instant.

**Migration à appliquer avant le prochain import de coupures
détaillées** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0009_ad_load_breaks_name.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0009_ad_load_breaks_name.sql
```

**Bug corrigé en 1.8.9** : l'import unifié refusait ce vrai format
avec "Aucune ligne exploitable dans ce fichier", alors que le parseur
lui-même (ci-dessus) le gérait parfaitement. Cause : `parseAdLoadBreaksCsv`
et `detectAdLoadCsvFormat` sont deux fonctions séparées, et seule la
première avait appris à reconnaître le vrai format OKAST —
`detectAdLoadCsvFormat` (l'aiguillage qui décide vers quel parseur
router un fichier avant même d'appeler `parseAdLoadBreaksCsv`) ne
cherchait toujours que `break_start` comme signal "coupures", donc un
vrai fichier OKAST (qui a une colonne `date` mais jamais
`break_start`) était aiguillé vers le parseur quotidien et échouait
avec un message sans rapport. Corrigé, testé avec un vrai fichier
Ina 70 (2617 coupures) à travers la route d'import unifiée complète,
pas seulement les briques isolées — l'erreur exacte qui avait permis
au bug de passer inaperçu la première fois.

**Le vrai croisement `break_start` × horaires de programme est
maintenant construit** — voir la section "Exposition publicitaire
précise par contenu" plus bas.

## Refonte terminologique de l'onglet Ads : coupures, pas avails (depuis 1.8.10)

Suite directe de la découverte ci-dessus. Cédric : "sachant que nous
avons juste la durée des adbreak pas leur avails [...] il faut revoir
cette page ads et ses outils". L'app a toujours traité "coupure" et
"avail" (un emplacement publicitaire individuel, potentiellement
plusieurs par coupure) comme des synonymes interchangeables dans ses
libellés — signe révélateur trouvé dans le code lui-même avant toute
correction : plusieurs tooltips disaient déjà "coupures programmées"
pendant que le libellé juste à côté disait "Avails".

**Audit mené avant toute modification** — ce qui reste entièrement
fiable, aucun changement de logique nécessaire :
- Taux de remplissage Ad Server (`classifyBreakFillState`,
  `buildAdFillRateHeatmap`) — déjà basé sur un compte de
  **coupures** (`total_breaks`), jamais sur un compte d'avails
- Charge (%) — dérivée de la durée réelle des coupures
- Durée moyenne d'une coupure — déjà correctement nommée
- Inventaire potentiel de spots — durée totale de coupures ÷
  longueur de spot choisie, jamais un compte d'avails

**Ce qui était trompeur, corrigé** — libellés et tooltips affichés à
l'écran uniquement, **aucun nom de champ de données ni d'API touché**
(casserait la doc OpenAPI déjà livrée) : KPI "Avails / jour"/"Avails
/ heure" → "Coupures / jour"/"Coupures / heure", légende et tooltips
du graphique de tendance, insight automatique sur l'évolution de la
charge, insight "Politique de durée d'avail fixe" → "...de coupure
fixe", en-tête de colonne du tableau EPG × charge publicitaire,
tooltips de l'inventaire de spots et de la heatmap horaire,
sous-titre de la carte "Ad Load Profile", panneau d'exposition
publicitaire du Content tab.

**Un vrai repli trompeur retiré dans `timeline.js`** : le tooltip
d'une coupure sur la frise affichait toujours "1 avail" (repli
`|| 1`) même quand ce nombre n'était en réalité jamais connu pour le
vrai format OKAST — ne s'affiche désormais que quand l'information
est réellement disponible, même motif que le panneau de détail juste
en dessous, qui le faisait déjà correctement.

## Exposition publicitaire précise par contenu (depuis 1.7.18)

Construit sur le scaffolding ci-dessus — remplace l'estimation
horaire par une mesure directe quand des données de coupures existent
pour la période.

**`buildContentAdExposure()`** (`lib/content-intelligence.js`) — pour
chaque diffusion du titre, trouve les coupures dont `break_start`
tombe dans sa fenêtre exacte `[start, end)` (une coupure pile à la
frontière appartient au programme **suivant**, pas à celui qui vient
de se terminer — même convention `[start, end)` que partout ailleurs
dans cette app). Calcule les secondes de pub par minute d'antenne —
pas un total brut — comme base de comparaison : un titre avec plus de
temps d'antenne total afficherait toujours un chiffre plus gros sans
cette normalisation, indépendamment de son intensité publicitaire
réelle. Comparé à la même mesure calculée sur l'ensemble des
programmes de la chaîne pour la période.

**Efficacité** — un algorithme à **deux pointeurs**, pas une boucle
imbriquée : programmes et coupures chacun triés une seule fois, un
seul pointeur avançant sur la liste des coupures (jamais remis en
arrière, puisque les programmes sont traités dans l'ordre
chronologique). O(programmes + coupures) plutôt que
O(programmes × coupures) — l'écart compte réellement à l'échelle
d'une période de 90 jours (potentiellement des milliers de programmes
et de coupures sur un canal actif).

`null` explicite si aucun fichier de coupures n'a été importé du tout
pour la période — mais un résultat **réel** (`breaks_count: 0`,
`ad_seconds: 0`) si des coupures existent pour la chaîne sur cette
période mais qu'aucune ne recoupe les diffusions de ce titre précis :
c'est une observation exploitable ("0 coupure pendant ce contenu,
contre X en moyenne chaîne"), pas une absence de données. Un vrai bug
trouvé dans les tests écrits pour cette fonction (pas dans le code
applicatif lui-même) confondait initialement ces deux états.

**`GET /channel-content`** récupère désormais aussi les données de
coupures pour la période (`getAdLoadBreaksRange`), en parallèle des
données horaires déjà existantes — les deux peuvent coexister dans la
même réponse (`ad_exposure` et `ad_environment` sont deux champs
indépendants).

**`renderContentAdEnvironmentBlock()`** (`client/content-view.js`)
préfère la mesure précise (`ad_exposure`) quand elle existe, avec
repli sur l'estimation horaire (`ad_environment`) sinon — **jamais
les deux affichés ensemble**, pour éviter deux chiffres répondant à
des variantes légèrement différentes de la même question côte à côte
dans le même widget. Libellé explicite dans chaque cas ("Mesure
précise par coupure" vs "Estimation par tranche horaire") pour que la
distinction reste toujours claire à la lecture, sans avoir à deviner
laquelle des deux méthodes a produit le chiffre affiché.

## Tags IAB Content Taxonomy — contexte publicitaire par titre (depuis 1.8.12)

Cédric : "les données EPG qui caractérisent un programme, issues de
EPG Doctor sont aujourd'hui purement éditoriale. on doit pouvoir y
associer des informations de tag iab qui décrivent le programme afin
d'améliorer le contexte passé au décision process". Le backend
existait déjà presque entièrement au moment de traiter cette demande
— construit par une autre session en parallèle, jamais documenté ici
ni formellement livré ; audité en entier avant toute modification
plutôt que reconstruit.

**Taxonomie choisie : IAB Content Taxonomy 2.2**, pas 3.0
(`lib/iab-taxonomy.js`) — décision déjà prise et documentée dans le
code : VAST/OpenRTB (`content.cat`), les protocoles réellement
utilisés par les serveurs publicitaires pour le ciblage contextuel,
utilisent encore majoritairement les codes courts type `IAB1-6`, pas
les identifiants GUID de la révision 3.0 dont l'adoption réelle reste
plus lente. Sous-ensemble pratique couvrant les catégories
éditoriales réellement vues dans les flux OKAST de Cédric (Fiction,
Documentaire, Divertissement & Magazine, Actualité, Sport...), pas les
~400 catégories complètes de la norme — l'étendre est ajouter une
ligne, pas un nouveau chemin de code.

**Mise à jour 1.8.13 — migré vers 3.1.** Le spec de l'Ad Server
(`V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md`) demande explicitement la
version 3.1 (`cattax: 9`) ; Cédric : "Migrer vers 3.1 — refaire le
mapping existant pour se conformer au spec Ad Server". Le paragraphe
ci-dessus reste tel quel pour l'historique de la décision initiale
(2.2 restait un choix défendable en dehors de ce contrat précis), mais
`lib/iab-taxonomy.js` est aujourd'hui entièrement en 3.1 — voir la
section "`GET /v1/api/channels/context`" plus bas pour le détail
complet de cette migration, y compris le point d'attention réel sur
les tags déjà stockés en 2.2 qui ne sont pas convertis
automatiquement.

**Granularité : par TITRE, pas par diffusion individuelle**
(`migrations/0010_content_iab_tags.sql`, clé `(channel_id, title)`) —
décision explicite de Cédric : un programme récurrent garde toujours
les mêmes tags, le tagging se fait une fois par titre, jamais une fois
par diffusion.

**Assignation à deux niveaux** (`models/content-iab-tags.js`) :
- **Automatique par défaut** — mappe la catégorie éditoriale dominante
  d'un titre (déjà stockée sur `programs.category`) vers un ou
  plusieurs tags IAB. Une catégorie sans correspondance connue est
  simplement ignorée pour ce titre, pas une erreur bloquante.
- **Ajustable à la main** — un ajustement manuel est **toujours**
  préservé : relancer le mapping automatique (par exemple après que de
  nouveaux épisodes aient légèrement changé le mix de catégories
  dominant) ne l'écrase jamais silencieusement.

**Exposition à l'Ad Server, déjà fonctionnelle** — `/v1/api/channels/programs`
et l'outil MCP `get_channel_programs` enrichissent chaque programme
d'un champ `iab_tags` derrière un scope dédié, `content:read`,
volontairement **jamais un gate** sur l'accès aux programmes
eux-mêmes : une clé sans ce scope voit les programmes normalement,
juste sans ce champ. C'est le morceau qui répond directement à "le
décision process, c'est le vrai Ad Server" — la donnée est déjà
accessible via l'API partenaire existante, aucune nouvelle route
n'était nécessaire pour ce côté-là.

**La vraie lacune trouvée et comblée cette session** : aucune
interface n'existait pour utiliser tout ce backend — seulement
accessible via `curl`. Ajoutée dans l'onglet "Programmes" (Content
Intelligence, déjà organisé par titre depuis 1.7.x) :
- Un bloc "Tags IAB" dans le détail de chaque titre — les tags actuels
  avec leur source (auto/manuel), un sélecteur pour les ajuster à la
  main, un bouton "Enregistrer".
- Un bouton "Lancer le mapping IAB automatique" pour toute la chaîne,
  avec un résumé réel des résultats (titres mappés / déjà ajustés
  manuellement et conservés / sans catégorie reconnue).
- **Un seul appel réseau par chaîne**, pas un par titre — la route
  admin existante (`GET /admin/content-iab-tags`) renvoie déjà, en un
  seul appel, tous les titres tagués/non tagués de la chaîne *et* le
  catalogue complet des catégories IAB connues ; mis en cache côté
  client, réutilisé pour chaque changement de titre sans nouveau
  fetch.
- Master-only de bout en bout — la carte ne s'affiche même pas pour
  une session non-master, cohérent avec le gate déjà en place côté
  serveur sur les trois routes `/admin/content-iab-tags/*`.

**Doc API partenaire complétée au passage** : l'entrée
`/channels/programs` du catalogue `API_ENDPOINTS`
(`lib/api-docs.js`) ne mentionnait ni le scope `content:read` ni le
champ `iab_tags` enrichi — corrigée, se répercute automatiquement dans
l'OpenAPI/HTML/Postman générés.

**`channel_uuid` accepté en alternative à `channel_id` (depuis
1.8.14)** — les trois routes admin (`GET` liste, `POST auto-map`,
`POST set`) acceptent désormais `channel_uuid` en plus de
`channel_id`, résolu vers le vrai `channel_id` côté serveur
(`getSourceById`, `models/sources.js`) avant toute opération —
`content_iab_tags` reste inchangée, toujours indexée sur `channel_id`
en interne. Signalé directement par Cédric en conditions réelles :
`channel_id="Ina 70"` (espace, casse mixte) mal tapé/encodé en
`INA_70` donnait un résultat vide silencieux, sans erreur. Portée
volontairement limitée aux routes admin — les routes partenaires
`/v1/api/*` gardent `channel_id` seul, une exigence du spec de l'Ad
Server, pas un choix de ce projet.

## Règles mots-clés — mapping IAB sans catégorie éditoriale (depuis 1.8.17)

Découvert en creusant un vrai lot de tags manquants sur Ina 70 (chaîne
d'archives INA) : certains titres n'ont aucune catégorie éditoriale du
tout, mais un vrai `subtitle` informatif ("50 ans de pédiatrie",
"L'école communale aujourd'hui : les instituteurs") —
`programs.description`, elle, reste toujours `null` pour ces
titres-là. Cédric, après avoir écarté l'IA pour cette étape : "pas de
LLM à ce stade. mais un outil pour compléter les tables de mapping."

**`migrations/0013_iab_keyword_rules.sql`** — une nouvelle table
`iab_keyword_rules`, gérable directement depuis l'interface (voir plus
bas), sans redéploiement — contrairement à `EDITORIAL_CATEGORY_TO_IAB`
(l'objet codé en dur dans `lib/iab-taxonomy.js`) qui nécessite
toujours un vrai déploiement pour ajouter un mot. Un mot-clé = un code
IAB (`UNIQUE(keyword)`), mais un même titre peut matcher plusieurs
règles différentes en même temps — un sous-titre contenant à la fois
"pédiatrie" et "instituteur" récupère les deux tags.

**Ordre de priorité strict** (`runAutoMapForChannel`,
`models/content-iab-tags.js`) : la catégorie éditoriale est toujours
essayée en premier — un vocabulaire structuré, fourni par le provider,
plus fiable par construction qu'un texte libre. Les règles mots-clés
ne sont consultées **que si** ce premier passage n'a rien donné —
jamais en plus d'un match déjà réussi. Un titre déjà tagué via sa
catégorie ne récupère jamais un tag supplémentaire depuis son propre
sous-titre, même si celui-ci contient un mot-clé enregistré. Les deux
chemins écrivent `source: 'auto'` — du point de vue de l'extérieur
(y compris l'endpoint `/v1/api/channels/context`), un tag résolu par
mot-clé et un tag résolu par catégorie sont équivalents : tous deux
déterministes, ni l'un ni l'autre issu d'une IA. Le résultat de
l'auto-map distingue quand même `mapped_by_category`/
`mapped_by_keyword` séparément, uniquement pour la visibilité de ce
qui a réellement fait le travail.

**Correspondance** (`matchKeywordRules`,
`models/iab-keyword-rules.js`) : sous-chaîne insensible à la casse
contre `title + subtitle` combinés — volontairement simple (pas de
regex, pas de limite de mot), pour rester lisible par quelqu'un qui
n'écrit pas de code.

**Routes admin** (`routes/iab-keyword-rules.js`) : `GET/POST/DELETE
/admin/iab-keyword-rules`, master-only, code IAB validé côté serveur
contre le vrai catalogue (jamais fait confiance au client, même
comportement que `/admin/content-iab-tags/set`), doublon de mot-clé
renvoyé en `409` explicite plutôt qu'une erreur générique.

**UI (mise à jour 1.8.19 — déplacée vers l'onglet Analyse).** Ce
panneau vivait initialement dans l'onglet Programmes, à côté du
bouton de mapping automatique. Retour direct de Cédric sur
l'interface : "CETTE INTERFACE EST TRES CONFUSE. lancer le mapping et
reglage mot cles devraient etre sur la meme ligne. les deux fonctions
devraient etre au niveau de l'analyse pas des prgrammes." Les deux
vivent maintenant dans l'onglet **Analyse**, à l'intérieur de la carte
"ADN de la chaîne" — sur une seule ligne flex (`.iab-mapping-row`) :
bouton "Lancer le mapping IAB automatique" + bouton "Règles
mots-clés" + statut, avec le panneau repliable juste en dessous
(liste des règles avec suppression, formulaire d'ajout mot-clé +
sélecteur de catégorie). Chargé une seule fois à la première
ouverture (les règles sont globales, pas par chaîne — la table ne
porte pas de `channel_id`), jamais rechargé à chaque repliage/dépliage.
Vit dans `scripts/client-src/dna-view.mjs` (le vrai source de
`dna-view.js`, un fichier généré), pas directement dans
`dna-view.js` lui-même.

**Mise à jour 1.8.22 — récapitulatif persistant + catégories non
mappées listées.** Deux demandes directes de Cédric : "une analyse
IAB est sauvegardé non? pourquoi ne rien affichier sur els resultats
actuels?" et "il faut ici lister au moins les catégories non mappées
pour faciliter le travail. là il faut devner, pointless!"

`GET /admin/content-iab-tags` retourne désormais `unmapped_categories`
(liste `{category, title_count}` — chaque catégorie éditoriale
réellement portée par un titre non tagué, absente de
`EDITORIAL_CATEGORY_TO_IAB`) et `untagged_no_category_count` (compté
séparément — un titre sans catégorie du tout ne peut jamais être
corrigé par un ajout à la table, seule une règle mot-clé sur son
sous-titre le peut).

Un nouvel élément `#iabMappingSummary` dans l'onglet Analyse, sous la
ligne de boutons mapping IAB, se charge automatiquement dès
l'ouverture de l'onglet (pas seulement après un clic sur "Lancer le
mapping IAB automatique", qui n'affichait qu'un message éphémère de
session) : total tagué (dont ajustés manuellement) · sans tag ·
liste réelle des catégories non mappées avec leurs comptes · titres
sans catégorie du tout. Re-rafraîchi aussi après un clic réussi sur
le bouton, pour refléter le nouvel état sans attendre un rechargement
d'onglet.

**Mise à jour 1.8.23 — complétion manuelle du tagging, depuis
Analyse.** "ca me dit 76 titres taggué, 45 sans tags, mais aune
possibilité de faire moi meme le complement de tagging."

Nouveau bouton "Compléter manuellement (N)" — n'apparaît que s'il y a
réellement des titres sans tag. Ouvre un accordéon d'un item par
titre non tagué (même motif visuel/JS que "Programmes les plus
rediffusés" — `repeated-item`/`repeated-details`/`repeated-chevron`,
`window.toggleRepeatedItem`), chacun avec sa catégorie brute affichée
et un vrai sélecteur de tags IAB. Réutilise
`/admin/content-iab-tags/set`, la même route déjà utilisée par le
panneau par-titre de l'onglet Programmes — aucune nouvelle route
serveur. Un enregistrement réussi retire l'item de la liste et
rafraîchit le récapitulatif persistant ci-dessus, sans recharger
l'onglet.

**Mise à jour 1.8.33 — mapping en masse + panneau de règles réparé.**
Cédric, sur "memocar" (un EPG sans aucune donnée de catégorie
exploitable) : "tout faire à la main est fastidieux. il faudrait une
option pour mapper tous sur une categorie à choisir." Nouvelle ligne
en haut du panneau : sélecteur de catégorie + bouton "Tout mapper
vers cette catégorie", avec confirmation avant l'action (nombre réel
de titres annoncé). Réutilise la nouvelle
`POST /admin/content-iab-tags/set-bulk` (`setContentIabTagsBulk`,
une vraie transaction D1 atomique via `db.batch()`, jamais une boucle
de requêtes côté client).

Par ailleurs, le panneau "Règles mots-clés" pouvait rester bloqué sur
"Chargement…" indéfiniment si son `fetch` ne recevait jamais de
réponse (aucun timeout auparavant) — corrigé avec un
`AbortController` (8s) et un vrai message d'erreur en cas d'échec,
au lieu d'un silence total.

**Migration à appliquer avant utilisation** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0013_iab_keyword_rules.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0013_iab_keyword_rules.sql
```

## Pistes publicitaires (depuis 1.6.12)

**Carte à part entière, bordure or** (`next-layer-card`, corrigé en
1.6.13 — vivait auparavant en sous-section imbriquée dans la carte Ad
Load Profile, avec juste une bordure supérieure). Même construction
que `dnaCard('Pistes de programmation', ..., 'next-layer-card')` côté
DNA (`adLoadInsightsCard()`), pour une cohérence visuelle entre les
deux moteurs de recommandations. Remplie de façon asynchrone dans son
propre conteneur (`#adLoadInsightsWrap`) dès que `stats` est
disponible — même schéma que `#adLoadBody` lui-même.

Même discipline que le moteur DNA existant
(`buildProgrammingInsights`) : observation → implication → option,
jamais "erreur → correctif", jamais un jugement de valeur automatique
— une chaîne à charge élevée ou à durée d'avail fixe n'est pas
fautive, c'est un choix, et la formulation laisse toujours cette
lecture ouverte. Seuils documentés en dur comme des nombres littéraux
(première passe, pas calibrée sur de vraies données) plutôt qu'enfouis,
pour être faciles à retrouver et ajuster.

**Construite uniquement à partir de `stats`** (les KPI d'avails déjà
affichés), jamais des chiffres d'inventaire dérivés
(`computeInventoryStats`) — ceux-là dépendent d'une longueur de spot
choisie à la volée par la personne, et des recommandations qui se
reformulaient à chaque changement de sélection auraient semblé
capricieuses plutôt qu'analytiques.

Quatre axes :
- **Stabilité de la durée d'avail** — écart-type relatif < 3% :
  signale que la variation de charge vient du nombre d'avails, pas de
  leur durée
- **Marge par rapport à un repère réglementaire courant** — charge
  max ≥ 18% : mention informative du plafond de 20% de la directive
  SMA européenne (deux fenêtres journalières, 6h-18h et 18h-minuit,
  depuis la révision de 2018), explicitement présentée comme un
  repère et non un avis juridique — les agrégats quotidiens ne
  permettent pas de vérifier le respect réel par fenêtre horaire
  (renvoie vers la carte Pression publicitaire horaire ci-dessous,
  une fois des données réelles disponibles)
- **Variabilité jour à jour** — écart max-min > 4 points : charge
  stable ou fluctuante selon les jours
- **Tendance sur la période** — écart relatif ≥ 10% entre première et
  seconde moitié de la période importée, nécessite au moins 8 jours
  pour éviter de lire du bruit comme une tendance

## Content Intelligence (Phase 1 — Exposure + Rotation, depuis 1.7.0)

Nouvelle dimension d'analyse **par contenu**, pas par chaîne — sur la
base d'une feuille de route en 7 dimensions (Exposure, Rotation,
Calendar, Dayparts, Scheduling pattern, Context, Series Usage).
Bump minor sur instruction explicite de Cédric.

**Vérification de périmètre faite avant de coder** — les numéros
d'épisode (`<episode-num>`) ne sont parsés que pour le format XMLTV
générique (`xmltv_ns`, `lib/normalizer.js`), jamais pour Playout ni
OKAST JSON, et surtout **ne sont jamais persistés en D1**
(`models/programs.js`'s `insertPrograms` n'écrit pas ce champ dans la
liste de colonnes de l'`INSERT`) — confirmé en lisant le code avant de
trancher, pas supposé. Six des sept dimensions du document d'origine
sont donc buildables immédiatement à partir de ce qui est déjà
persisté ; la 7ᵉ (**Series Usage** — couverture et séquençage
d'épisodes) ne l'est pas, faute de schéma — nécessiterait une
migration D1 plus du parsing pour Playout/OKAST JSON avant même de
commencer l'analyse. L'**exposition publicitaire par contenu** reste
elle aussi hors périmètre, pour la même raison que la pression
publicitaire horaire : nécessite `break_start`/`break_duration` par
avail, pas encore disponibles.

**`lib/content-intelligence.js`** — nouvelle fonction pure,
**compagnon** de `buildDna()` (par chaîne), pas son remplacement.
Correspondance de titre insensible à la casse, même convention que
`unique_title_count`/`most_repeated` dans `lib/dna.js`. Pour un titre
donné :

- **Exposure** — nombre de diffusions, temps d'antenne cumulé, part
  du temps d'antenne total de la chaîne sur la même période
  (`channel_airtime_share_pct`), jours actifs sur jours de la période
  (`active_days` / `total_days`), première et dernière diffusion.
- **Rotation** — écarts entre diffusions **consécutives du même
  titre uniquement** (pas tous titres confondus, contrairement au
  calcul déjà existant au niveau chaîne) : médian, le plus court, le
  plus long, % de rediffusions sous 6h, % sous 24h. Un écart de durée
  nulle (deux diffusions au même timestamp exact — cas limite trouvé
  et testé) est exclu du calcul plutôt que de fausser la médiane vers
  zéro. `rotation: null` explicite (pas un zéro fabriqué) s'il n'y a
  qu'une seule diffusion sur la période — aucun écart n'est
  mathématiquement possible.
- **Chronologie** (`timeline`, champ toujours calculé côté serveur) —
  diffusions groupées par jour calendaire (UTC). Depuis l'audit 1.7.9,
  n'est plus affiché comme widget séparé — fusionné dans le
  Calendrier, qui l'utilise pour afficher les horaires exacts au
  survol d'une case (voir la section Phase 4 / audit plus bas).
- **Baseline chaîne** (`channel_baseline`) — réutilise directement
  `dna.median_reair_interval_hours` déjà calculé par `buildDna()`
  (agrégé sur tous les titres confondus) pour la comparaison "vs
  chaîne", plutôt que de dupliquer ce calcul une seconde fois pour ce
  seul usage.

**`GET /channel-content`** (`routes/content.js`) — paramètres
`channel_id`, `title`, `range` (`week` avec `week_start`, ou `90d`),
résolution de plage **identique** à `/channel-dna`
(`routes/programs.js`'s `handleChannelDna`, dupliquée plutôt
qu'importée entre modules de route — même précédent déjà établi
ailleurs dans ce code, ex. `routes/adload.js`'s `snapToMondayMs`).
Mêmes garanties d'accès que le reste (`channelForbidden`, tous
paliers d'authentification, pas réservé à la clé maître). Même
plafond de 5000 programmes que `/channel-dna` (`CONTENT_QUERY_LIMIT`),
même raisonnement — borner le coût de requête D1 dans le pire cas.
`content: null` explicite dans la réponse si le titre n'a aucune
diffusion sur la période demandée — pas une erreur, un état réel.

**Onglet dédié "Content"** (`markup/tab-content.js`, depuis 1.7.1),
entre Analyse et Ads — remplace l'ancien panneau imbriqué dans
"Programmes les plus rediffusés". Un **sélecteur de titre** en premier
élément, **peuplé pour la période actuellement sélectionnée** (depuis
1.7.4 — voir le correctif ci-dessous ; avant cette version, il était
figé sur 90 jours indépendamment du sélecteur de période). Caché
entièrement tant qu'aucune chaîne n'est chargée — `refreshContentTab()`
(`client/content-view.js`), calqué sur `refreshAdsTab()`, sauf que
l'éligibilité ici ne dépend que de la présence d'un `channelId`, pas
d'une condition OKAST (n'importe quelle chaîne a de la programmation à
analyser, contrairement à l'Ad Load). Écouteur de changement du
sélecteur câblé une seule fois via un flag `data-wired` — le
`<select>` lui-même persiste à travers les rappels de
`refreshContentTab()` (changement de chaîne), seules ses options sont
reconstruites à chaque fois ; sans ce garde-fou, changer de chaîne
plusieurs fois empilerait autant d'écouteurs redondants.

**Deux points d'entrée** vers ce sélecteur, comme discuté avec
Cédric — celui-ci en premier, un second (recherche de titre dédiée)
resté envisageable plus tard sans changer la structure de cet onglet :
1. Choisir directement un titre dans le sélecteur.
2. Cliquer un titre dans "Programmes les plus rediffusés" (ADN, onglet
   Analyse) — bascule vers l'onglet Programmes (nommé "Content" en
   interne — `id="contentTabBtn"`, `data-tab="content"` — renommé
   côté affichage en 1.7.16) et **présélectionne** exactement ce titre
   (`window.goToContentIntelligence`). Ajout défensif du titre au
   sélecteur s'il n'y figure pas déjà : la scope de l'ADN (relevé
   courant / semaine / 90 jours) peut différer de la période
   actuellement sélectionnée dans l'onglet Programmes — les deux
   listes de titres ne sont donc pas strictement garanties identiques,
   d'où cette précaution plutôt que de silencieusement échouer à
   sélectionner quoi que ce soit.

**Correctif — la liste de titres suit désormais la période
sélectionnée** (depuis 1.7.4) — signalé par Cédric : choisir "un jour"
dans le sélecteur de période continuait à proposer une liste de
titres figée sur 90 jours, parfois des titres qui n'avaient même pas
été diffusés ce jour-là.

- **`GET /channel-content-titles`** (`routes/content.js`) — nouvelle
  route, partage sa résolution de plage
  (`resolveContentRange()`, extraite en fonction commune) avec
  `/channel-content` — les deux routes ne peuvent donc plus jamais
  diverger sur ce que "jour"/"semaine"/"90j" signifie concrètement.
- **`listContentTitles()`** (`lib/content-intelligence.js`) — liste
  tous les titres distincts présents sur la période, **sans** le
  filtre "count > 1" de `most_repeated` (`lib/dna.js`) : un titre
  diffusé une seule fois ce jour-là reste tout à fait valide à
  sélectionner — l'Exposure seule reste pertinente même sans rotation
  à montrer, contrairement à un "top titres qui se démarquent" où ce
  filtre a du sens. Plafonné à 200 titres (`MAX_CONTENT_TITLES`),
  triés par nombre de diffusions décroissant.
- **`refreshContentTitleList()`** (`client/content-view.js`) —
  remplace l'ancien fetch fixe sur `/channel-dna?range=90d`. Rappelée
  à **chaque changement de période** (sélecteur, date, "Aujourd'hui"),
  pas seulement au chargement initial de la chaîne. Vide aussi
  `#contentResults` à chaque rappel : le titre précédemment sélectionné
  peut ne plus exister du tout sur la nouvelle période, donc laisser
  son analyse (désormais périmée) à l'écran serait trompeur plutôt que
  simplement daté.
- **Bug de fermeture (closure) trouvé en cours de refactor**, corrigé
  avant livraison : les écouteurs des contrôles de période, câblés une
  seule fois (`data-wired`), fermaient initialement sur le `channelId`
  du tout premier appel de `refreshContentTab()` plutôt que sur la
  chaîne effectivement active — changer de chaîne aurait silencieusement
  rechargé les titres de l'ancienne chaîne. Corrigé en lisant
  `select.dataset.channelId` (réécrit à chaque appel de
  `refreshContentTab()`, y compris ceux qui ne re-câblent rien) au
  moment où l'événement se déclenche, plutôt que la variable capturée
  par la closure au moment du câblage.

**Sélecteur de période** (jour/semaine/90j, depuis 1.7.2) — pilote la
requête `/channel-content`, même style et comportement que le
sélecteur de l'ADN (`dna-scope-row` réutilisé tel quel, pas un
nouveau look à apprendre). `range=day` est nouveau côté serveur —
`/channel-dna` n'a pas d'équivalent, son propre sélecteur n'offrant
que "ce relevé" / semaine / 90 jours — résolu en fenêtre de 24h UTC
exacte à partir d'un paramètre `date` (ISO, YYYY-MM-DD), même
convention de troncature que `lib/adload.js` et
`lib/daily-epg-profile.js`. `buildContentUrl()` est le point unique
qui transforme l'état courant du sélecteur en chaîne de requête —
tous les widgets de l'onglet (aujourd'hui Exposure + Rotation, les
suivants plus tard) le liront de la même façon plutôt que de
réimplémenter chacun leur propre gestion de plage. Basculer sur 90j
masque le sélecteur de date et le bouton "Aujourd'hui" (rien à
choisir) ; en mode semaine, saisir une date manuellement la recale sur
le lundi de sa semaine, même comportement que `dnaWeekStart` dans
l'ADN. `window.goToContentIntelligence` ne réinitialise jamais la
période en cours — cliquer un titre depuis "Programmes les plus
rediffusés" garde le jour/semaine/90j déjà sélectionné plutôt que de
l'écraser.

**Fiche détaillée du contenu** (depuis 1.7.3) — affichée sous le
sélecteur dès qu'un titre est choisi, **réutilise fidèlement** le
composant déjà utilisé par "Programmes les plus rediffusés" (ADN) au
lieu d'en construire un nouveau : image, titre, sous-titre, durée +
genre + langue, description, et la liste complète des diffusions
(mêmes classes CSS `.tl-details*`/`.repeated-airings`, même plafond
d'affichage `MAX_AIRINGS_SHOWN` = 12 avec la note "+N de plus" au-delà
— seule différence : toujours visible ici, pas de bouton dépli/repli,
le titre étant déjà le sujet de cet onglet). `buildContentIntelligence()`
renvoie ces métadonnées via un nouveau champ `details`, rempli à
partir de la première occurrence non vide pour chaque champ — même
convention que `titleDetails` dans `buildDna()`, puisque des
rediffusions d'un même titre ne portent pas toujours les mêmes champs
(un fournisseur peut n'envoyer la description qu'une fois sur
plusieurs passages). Portée sur la période actuellement sélectionnée,
pas figée sur 90 jours — cohérente avec les KPI Exposure/Rotation
affichés juste en dessous.

## Content Intelligence — Phase 2 (Calendar + Dayparts vs Channel baseline, depuis 1.7.5)

Suite du plan en 7 dimensions, reprise après la Phase 1. Les deux
dimensions respectent le sélecteur de période déjà en place
(jour/semaine/90j) comme tous les autres widgets de l'onglet —
dégradation naturelle sur une période courte plutôt qu'un traitement
spécial.

**Refactor préalable, `lib/dna.js`** — `daypartKeyOf(hour)`,
`DAYPART_KEYS`, `DAYPART_LABELS` extraits et **exportés** (auparavant
module-locaux, seuils horaires inlinés dans la boucle principale de
`buildDna`). Sert désormais de source unique de vérité pour les
frontières de tranches horaires (0h/6h/12h/18h), partagée entre le
calcul par chaîne et le nouveau calcul par contenu — la comparaison
"vs chaîne" n'aurait aucun sens si les deux côtés utilisaient des
seuils légèrement différents, même par accident de maintenance future.

**Calendar** (`buildContentIntelligence().calendar`, dans
`lib/content-intelligence.js`) — une entrée par jour calendaire dans
la période sélectionnée, **diffusions à zéro incluses explicitement**
(même discipline que `buildDailyEpgProfile()`, le croisement EPG×Ads
déjà livré) : un jour sans diffusion de ce titre est un vrai zéro
persistant dans la réponse, pas une entrée simplement omise.

- Regroupé en semaines **côté client** (`groupCalendarIntoWeeks()`,
  `client/content-view.js`) plutôt que pré-groupé côté serveur — une
  période courte (jour/semaine) dégrade naturellement à 1 ligne sans
  que la fonction serveur ait besoin de gérer spécialement le nombre
  de lignes.
- Distinction stricte entre une **case vide** (hors période — ex. la
  période sélectionnée commence un mercredi, les cases lundi/mardi de
  la première semaine n'existent tout simplement pas) et un **vrai
  zéro** (dans la période, aucune diffusion ce jour précis) — les deux
  auraient l'air identiques sans cette distinction (`null` vs
  `{date, count: 0}`), rendues différemment (`.content-calendar-cell-empty`,
  transparente, vs une cellule colorée au niveau le plus bas).
- Grille **masquée entièrement** pour une période d'un seul jour — un
  "calendrier" à une case n'en est pas vraiment un.
- Couleur relative au **maximum observé dans la période affichée**,
  pas une échelle universelle fixe — même logique que la heatmap
  horaire Ad Load (`contentCalendarColorFor()`, réutilise directement
  `HM_RAMPS.density`, `client/heatmap.js` — même référence croisée
  entre fragments déjà établie ailleurs dans l'app).

**Dayparts** (`buildContentIntelligence().dayparts`) — répartition du
temps d'antenne de CE contenu sur les 4 tranches (nuit/matin/
après-midi/soirée), **pondérée par la durée** (une diffusion longue
compte plus qu'une courte, même raisonnement que `channel_airtime_share_pct`
ailleurs dans ce fichier), comparée à `channel_pct` pour la même
tranche. Réutilise directement `channelDna.daypart_profile` — déjà
calculé par `buildDna()` pour la baseline de rotation (`channel_baseline.median_reair_interval_hours`)
— aucun calcul supplémentaire nécessaire côté chaîne, juste extraire
ce qui existe déjà. Les 4 tranches sont **toujours présentes**, même à
0%, jamais omises — un contenu diffusé uniquement le matin doit
montrer explicitement "Nuit : 0%", pas faire disparaître la ligne.
Rendu en tableau simple (`renderContentDaypartsBlock()`, réutilise
`.rule-table`/`.rule-table-wrap`) plutôt qu'un graphique — la
comparaison à deux colonnes (ce contenu / chaîne) se lit directement,
sans avoir besoin d'un composant visuel plus élaboré pour cette
première passe.

## Content Intelligence — Phase 3 (Scheduling pattern + Context, depuis 1.7.6)

Suite du plan en 7 dimensions, reprise après la Phase 2.

**Calcul partagé** (`lib/content-intelligence.js`) — les deux
dimensions s'appuient sur le même parcours de la **grille complète**
(`all`, pas seulement les diffusions du titre analysé) : pour chaque
diffusion, quel programme est immédiatement avant/après dans la
grille chronologique réelle. Recherche par **identité d'objet**
(`Map` clé sur la référence du programme lui-même, pas une clé
date/titre reconstruite) — `matching`'s program objects sont
littéralement les mêmes références que leurs équivalents dans `all`
(`matching = all.filter(...)` ne clone jamais), donc à la fois plus
simple et robuste même si deux diffusions partagent exactement le
même horaire.

**Scheduling pattern** (`.scheduling`) — répond à la question "ce
contenu est-il diffusé seul, ou enchaîné avec lui-même" :

- `standalone_pct` / `back_to_back_pct` — une diffusion est
  "back-to-back" si au moins un voisin immédiat (avant OU après) est
  le même titre. Les deux pourcentages somment toujours à 100.
- `duration` — moyenne, écart-type, min, max des durées observées sur
  la période — `null` explicite si aucune diffusion n'a de durée
  positive exploitable, pas un zéro fabriqué.

**Context** (`.context`) — répond à "qu'est-ce qui entoure
habituellement ce contenu dans la grille" :

- `top_lead_in` / `top_lead_out` — top 3 titres les plus fréquents
  immédiatement avant/après, avec %. Dénominateur = nombre réel de
  diffusions ayant un voisin de ce côté (`lead_in_sample_size`/
  `lead_out_sample_size`) — la toute première diffusion de la période
  n'a par définition aucun lead-in, ce n'est pas une erreur de calcul.
- `lead_in_categories` / `lead_out_categories` — mélange de
  catégories des voisins, dénominateur = nombre total de **tags**
  observés (pas de diffusions) — même convention que `top_categories`
  dans `buildDna()`, puisqu'un programme peut porter plusieurs
  catégories à la fois.

**Rendu client** (`client/content-view.js`) — réutilise directement
`dnaCard()`/`dnaBarRow()` (référence croisée avec `dna-view.js`,
toutes deux dans le même script final concaténé, voir
`frontend/index.js`) plutôt qu'un nouveau vocabulaire visuel. Cartes
imbriquées dans la carte de résultat — même pattern déjà utilisé par
l'ADN elle-même pour ses propres sections à deux colonnes
(`.two-col`), pas une exception introduite ici.

**Dégradation propre** en l'absence de voisin réel (le seul programme
de toute la grille interrogée, ou une diffusion en tout début/fin de
période) — pas de crash, pas de voisin fabriqué ; message explicite
côté client ("Pas de contexte disponible") plutôt que des cartes
vides silencieuses.

## Content Intelligence — Phase 4 (Pistes d'analyse, depuis 1.7.8)

Dernière phase du plan en 7 dimensions — synthèse prescriptive de
clôture, sur le même modèle que les moteurs de recommandations déjà
en place pour la chaîne (`buildProgrammingInsights`, ADN) et l'Ad Load
(`buildAdLoadInsights`).

**`buildContentInsights(content)`** (`client/content-view.js`) —
moteur **déterministe à seuils**, pas un modèle génératif : ton
systématique "observation → implication → option", jamais
"erreur → correctif", jamais un jugement de valeur automatique. Chaque
axe n'est évalué que si les données sous-jacentes existent vraiment —
pas de comparaison fabriquée sur une baseline absente ou un
échantillon trop court pour être fiable, même précaution que
`is_short_sample` côté ADN chaîne.

Quatre axes, chacun mutuellement exclusif dans ses deux variantes :

- **Rythme de rotation vs baseline chaîne** — ratio entre
  `rotation.median_reair_hours` (ce titre) et
  `channel_baseline.median_reair_interval_hours` (toute la chaîne, sur
  la même période). Ratio < 0.5 → rotation nettement plus rapide ;
  ratio > 2 → nettement plus lente. Nécessite les deux valeurs
  réellement présentes — silencieux sinon, pas de comparaison
  approximative.
- **Part du temps d'antenne total** (`exposure.channel_airtime_share_pct`)
  — au-delà de 15%, signale un contenu qui occupe une part notable de
  toute la grille.
- **Concentration sur une tranche horaire** — réutilise directement
  `dayparts` (Phase 2) : cherche la tranche où l'écart contenu/chaîne
  (`pct - channel_pct`) est le plus marqué, ne signale qu'au-delà d'un
  écart de 25 points ET d'une présence réelle dans cette tranche (pas
  0%).
- **Pattern d'enchaînement** (`scheduling.back_to_back_pct`, Phase 3)
  — au-delà de 50%, signale un contenu fréquemment diffusé en bloc
  (marathon/rattrapage) ; à exactement 0% **avec un échantillon d'au
  moins 4 diffusions**, signale un isolement systématique — le garde-
  fou d'échantillon minimal évite de qualifier de "systématique" ce
  qui n'est qu'un hasard sur 1-2 diffusions.

**`renderContentInsightsBlock()`** — réutilise `dnaCard(...,
'next-layer-card')`, exactement le même traitement visuel à bordure or
que "Pistes de programmation" (ADN) et "Pistes publicitaires" (Ad
Load), pour que les trois moteurs de recommandations de l'app se
reconnaissent comme la même famille de composant plutôt que trois
styles différents. Positionné en dernier dans le rendu — toutes les
sections précédentes sont descriptives, celle-ci seule est
prescriptive. (Noms de section actuels depuis la passe d'audit 1.7.9 :
voir plus bas.)

**Avec cette phase, les 7 dimensions initialement identifiées comme
buildables sont désormais toutes couvertes.** Series Usage et
l'exposition publicitaire par contenu restent hors périmètre — les
numéros d'épisode ne sont jamais persistés en D1, et les données
`break_start`/`break_duration` par avail ne sont pas encore
disponibles, mêmes raisons que documentées dès le lancement de Content
Intelligence.

## Content Intelligence — passe d'audit (depuis 1.7.9)

Après les 4 phases, relecture complète des widgets de l'onglet
Programmes (nommé "Content" à l'époque, renommé côté affichage en
1.7.16) demandée par Cédric : redondance, titres pas assez explicites,
incohérences. Voici ce qui a changé — les noms ci-dessous sont les
libellés **actuels**, remplaçant ceux mentionnés dans les sections
Phase 1-4 ci-dessus qui documentent l'historique de conception.

**Fusion Chronologie → Calendrier** — les deux widgets répondaient à
la même question (quels jours ce contenu a-t-il été diffusé, combien
de fois) sous deux formes redondantes : Chronologie en liste
(un point par diffusion), Calendrier en grille semaine × jour. Sur une
période courte, ils affichaient quasiment la même chose l'un en
dessous de l'autre. Chronologie supprimée en tant que section
séparée :
- `renderContentCalendarBlock(calendar, timeline)` accepte désormais
  `timeline` en second paramètre — les horaires exacts de chaque
  diffusion apparaissent au survol d'une case, seule valeur ajoutée
  que Chronologie apportait et que Calendrier n'avait pas.
- Une période d'un seul jour (`range=day`) ne masque plus une grille
  vide — elle affiche une ligne récapitulative avec les horaires
  réels, préservant le seul rôle unique que Chronologie remplissait
  pour ce mode précis.
- `timeline` reste calculé côté serveur (`buildContentIntelligence`) —
  seul son usage côté client a changé, plus de section dédiée.

**Titres traduits** (cohérence de langue sur un même écran) :

| Ancien | Nouveau |
|---|---|
| Exposure | Exposition |
| Dayparts | Tranches horaires |
| Scheduling pattern | Séquencement |

**Parenthèses anglaises redondantes retirées** — "Avant (lead-in)" →
"Avant", "Après (lead-out)" → "Après", "Enchaînées (back-to-back)" →
"Enchaînées", "Re-air < 24h" → "Rediffusion < 24h" (y compris dans la
tooltip du bloc Contexte, oubliée au premier passage puis rattrapée en
vérifiant deux fois).

**Tooltips manquantes ajoutées** — en-tête "Exposition", "Plus court
écart" / "Plus long écart" (Rotation). Le bloc "Détails" a désormais
son propre titre de section (`<h3>Détails</h3>`) — c'était le seul
widget de l'onglet sans aucun en-tête.

**Ambiguïté durée clarifiée** — `details.duration_minutes` (une seule
occurrence, la première trouvée par `buildContentIntelligence`) et
"Durée type" dans Séquencement (une vraie moyenne calculée sur toutes
les diffusions) pouvaient diverger et sembler contradictoires sans
rien qui les relie. Le libellé dans "Détails" précise désormais
"(durée observée)".

**Deux coquilles trouvées et corrigées en cours de route** (pas des
bugs applicatifs, des fautes de frappe dans le texte affiché) :
"enchâînée" (accent en double, 1.7.8) puis "Enchîées" (accent manquant,
trouvée en corrigeant la première pendant cette passe) — les deux
corrigées en "enchaînée"/"Enchaînées".

## Content Intelligence — trois nouvelles analyses (depuis 1.7.10)

Proposées après une revue du périmètre de données déjà disponible —
aucune nouvelle migration ni parsing, tout construit sur ce qui existe
déjà dans D1.

**Environnement publicitaire autour du contenu** — croise les heures
de diffusion du titre avec les données horaires Ad Load déjà
importées (`ad_load_hourly`), une question **différente** de la pub
*dans* le programme (toujours hors périmètre — aucune donnée
`break_start` par programme n'existe) : "quelle est la charge
publicitaire moyenne durant les heures où ce contenu diffuse
habituellement, comparée à la moyenne de toute la chaîne".

- **`buildContentAdEnvironment(airingsSorted, adLoadHourlyRows)`**
  (`lib/content-intelligence.js`) — pour chaque diffusion, résout sa
  date+heure et cherche la ligne `ad_load_hourly` correspondante. Une
  même tranche horaire (date+heure) comptée **une seule fois** même si
  le titre y a diffusé deux fois — la question posée est "quelle
  charge pendant CES heures", pas "somme par diffusion". Compare
  ensuite à la moyenne de **toutes** les lignes horaires importées
  pour la période (pas seulement celles du titre), pour la
  comparaison "vs chaîne". Retourne `null` explicite si aucune ligne
  horaire n'existe du tout (chaîne non-OKAST, ou rien importé), ou si
  aucune ne recoupe les heures propres au titre — jamais une
  comparaison fabriquée sur zéro donnée réelle.
- **`buildContentIntelligence()`** accepte désormais un 5ᵉ paramètre
  optionnel `adLoadHourlyRows` — `GET /channel-content`
  (`routes/content.js`) le récupère **systématiquement** via
  `getAdLoadHourlyRange()` (déjà utilisée par la heatmap Ad Load
  horaire), sans condition de fournisseur : une chaîne non-OKAST
  reçoit simplement un tableau vide, et `ad_environment` reste `null`
  — plus simple qu'une requête supplémentaire pour vérifier le
  fournisseur avant même de tenter.
- Nouveau widget "Environnement publicitaire" (`client/content-view.js`),
  entre Séquencement et Contexte.

**Comparaison à la période précédente** — case à cocher optionnelle
juste sous le sélecteur de période, aucune requête supplémentaire tant
qu'elle n'est pas cochée.

- **Masquée automatiquement en mode 90 jours** — aucune "période
  précédente" n'existe dans une fenêtre de rétention de 90 jours
  (`RETENTION_DAYS`, `models/programs.js`) ; la case est aussi forcée
  à décochée au moment du basculement, pour éviter un état
  coché-mais-masqué dont la comparaison s'arrêterait silencieusement
  sans que la personne puisse voir pourquoi ni la redécocher.
- **`buildPreviousPeriodUrl()`** décale la période sélectionnée
  d'exactement une longueur de période en arrière (jour − 1, ou
  semaine − 7 jours) — jamais une fenêtre approximative.
- **`renderPeriodComparisonBlock()`** affiche un tableau comparatif
  (diffusions, temps d'antenne, part de chaîne, intervalle médian de
  rotation) avec écarts signés ("+3", "−2", ou "=" pour une valeur
  identique — jamais "+0"/"−0"). Dégrade proprement si le titre n'a
  pas diffusé lors de la période précédente : message explicite, pas
  un tableau à zéros fabriqués.

**Comparaison de deux titres** — case à cocher optionnelle révèle un
second sélecteur de titre.

- **`refreshContentTitleList()`** peuple désormais les **deux**
  sélecteurs (`#contentTitleSelect` et `#contentCompareTitleSelect`)
  depuis la même réponse `/channel-content-titles` — une seule
  requête, deux sélecteurs synchronisés, pas un second fetch
  redondant pour la même liste.
- **`renderContentTitleComparisonBlock()`** **remplace** la vue
  détaillée habituelle par un tableau comparatif compact (5
  indicateurs clés : diffusions, temps d'antenne, part de chaîne,
  intervalle de rotation, % enchaîné) plutôt que de doubler chacun des
  9 widgets normaux — pensé comme un coup d'œil rapide entre deux
  titres, pas une seconde analyse complète en parallèle.
- Si l'un des deux titres n'a aucune diffusion sur la période, sa
  colonne affiche des tirets avec une note explicite nommant le titre
  concerné, sans faire échouer la comparaison entière.

## Content Intelligence — Qualité des métadonnées (depuis 1.7.11)

Nouvelle analyse proposée après la revue du périmètre de données
disponible — dans l'esprit diagnostic de l'app entière (Check existe
déjà pour détecter des problèmes de flux), mais zoomée sur un seul
titre plutôt que sur toute la chaîne.

**Le problème que ça résout** — "Détails" affiche la première valeur
non vide trouvée pour chaque champ descriptif (image, sous-titre,
description, catégorie, langue), ce qui peut faire paraître un titre
pleinement décrit même quand le fournisseur n'a envoyé un champ donné
qu'une fois sur plusieurs diffusions. Rien dans l'app ne répondait
jusqu'ici à "ce titre est-il décrit de façon complète et régulière,
ou seulement par intermittence".

**Calcul** — étend le parcours déjà existant qui construit `details`
dans `buildContentIntelligence()` (une seule passe sur les diffusions
du titre, pas de recalcul séparé) : pour chacun des 5 champs, compte
combien de diffusions l'avaient réellement renseigné, sur combien au
total. Une catégorie compte comme remplie si le tableau est non vide,
pas simplement présent.

```json
metadata_quality: {
  sample_size: 8,
  fields: [
    { key: "image_url", label: "Image", filled: 8, pct: 100 },
    { key: "description", label: "Description", filled: 3, pct: 37.5 },
    { key: "subtitle", label: "Sous-titre", filled: 0, pct: 0 },
    { key: "category", label: "Catégorie", filled: 8, pct: 100 },
    { key: "language", label: "Langue", filled: 5, pct: 62.5 }
  ]
}
```

**Widget "Qualité des métadonnées"** (`client/content-view.js`) —
positionné **juste après "Détails"** (logique narrative : d'abord ce
qu'on sait du contenu, puis à quel point cette description est
fiable), réutilise `dnaBarRow` déjà établi ailleurs dans l'app plutôt
qu'un nouveau composant.

**5ᵉ axe des Pistes d'analyse** — se déclenche sur le champ le moins
bien renseigné (`pct` le plus bas), sous 50%, seulement à partir de 3
diffusions — même garde d'échantillon minimal que chaque autre axe
existant : un champ présent ou absent sur une seule diffusion n'est
pas un motif à signaler. Formulé dans le même ton "observation →
implication → option" que les 4 autres axes, jamais un jugement sur
le fournisseur : *"Métadonnées incomplètes — seulement 38% des
diffusions avaient une description. Peut refléter un flux
partiellement peuplé par le fournisseur pour ce titre. À envisager, si
l'exhaustivité est critique : vérifier la source auprès du
fournisseur."*

## Content Intelligence — Sparklines dans les KPI (depuis 1.7.12)

Suite logique de la comparaison période sur période (1.7.10) : une
fois qu'on peut comparer deux périodes, une tendance sur plusieurs
devient naturelle.

**`kpiCard()`** (générateur, fragment `doctorRunJs`) étendu avec un
5ᵉ paramètre optionnel `sparklineSvg` — rétrocompatible : tous les
usages existants dans l'app (ADN chaîne, Ad Load, etc.) continuent de
fonctionner sans aucune modification, puisqu'ils n'en passent
simplement pas.

**`renderSparkline(values)`** (`client/content-view.js`) — SVG minimal
sans dépendance, même convention "SVG, no library" que `donutChart`
côté ADN chaîne. Point final (la valeur actuelle) mis en évidence par
un petit disque — la sparkline montre "comment on est arrivé là", pas
la valeur elle-même, déjà affichée en gros dans la tuile. Retourne une
chaîne vide en dessous de 2 points (une ligne à un seul point ne veut
rien dire) et gère les valeurs toutes identiques (par exemple des
zéros constants) sans division par zéro — rend une ligne plate plutôt
que de planter.

**`GET /channel-content-trend`** (`routes/content.js`) — une série de
N périodes consécutives se terminant à la période actuellement
sélectionnée, la plus ancienne en premier. Jour ou semaine
uniquement — **90 jours explicitement exclu**, même limitation que la
comparaison période sur période (1.7.10) : aucune donnée antérieure
n'existe dans la fenêtre de rétention de 90 jours pour construire une
tendance. Une seule requête D1 couvrant tout l'intervalle
(`buildContentTrend()` répartit ensuite en mémoire par période plutôt
qu'une requête par période — periodsCount est petit, capé à 12,
7 par défaut).

**`loadContentIntelligence()`** récupère désormais la tendance **en
parallèle** du contenu principal (`Promise.all`), jamais en la
chaînant après. Un échec du fetch tendance (réseau, erreur serveur) ne
bloque ni ne casse jamais l'affichage principal déjà réussi — les
sparklines sont purement décoratives, pas une donnée essentielle à la
page.

**Sparklines affichées sur "Diffusions" et "Temps d'antenne"
uniquement** — les deux métriques les plus naturellement lisibles
comme tendance temporelle. Les autres KPI de l'onglet (intervalles de
rotation, ratios, parts en %) ne se prêtent pas aussi bien à une ligne
temporelle et n'en reçoivent délibérément pas.

## Sparklines — généralisation aux onglets Analyse et Ads (depuis 1.7.13)

Sur demande explicite ("quand c'est possible et pertinent"), passe en
revue des deux autres onglets pour identifier où une sparkline apporte
réellement de la valeur — et où elle ferait doublon.

**Ads : délibérément exclu.** Le Ad Load Profile a déjà
`adLoadTrendChart` (`client/adload-view.js`), un graphique de tendance
détaillé — par jour, sur toute la période importée — affiché
directement sous ses propres KPI. Les deux tuiles les plus candidates
("Avails/jour", "Avails/heure") sont dérivées de la **même série**
déjà chartée juste en dessous : une sparkline dans la tuile aurait
montré exactement la même information une seconde fois dans le même
écran, pas une vue complémentaire. Décision documentée plutôt
qu'appliquée mécaniquement — l'instruction demandait explicitement
"pertinent", pas "partout où c'est techniquement possible".

**Analyse (ADN chaîne) : généralisé** — rien de comparable à
`adLoadTrendChart` n'existe côté ADN, donc pas de redondance à éviter
ici.

- **`GET /channel-dna-trend`** (`routes/programs.js`) — une série de N
  semaines consécutives se terminant à la semaine actuellement
  sélectionnée, la plus ancienne en premier. Une seule requête D1
  couvrant tout l'intervalle, puis `buildDna()` appelé **une fois par
  semaine** sur le sous-ensemble déjà en mémoire (filtré côté JS, pas
  requêté séparément) — réutilise la logique d'agrégation déjà
  testée plutôt qu'une implémentation parallèle allégée qui
  n'économiserait qu'un calcul de catégories/dayparts/franchises dont
  cette tendance n'a de toute façon pas besoin, à un coût de
  complexité qui ne se justifie pas à cette échelle (une poignée de
  semaines par requête). **Semaine uniquement** — 90 jours exclu, même
  limitation que la tendance Content (1.7.12) : aucune donnée
  antérieure n'existe dans la fenêtre de rétention de 90 jours pour
  construire une "semaine précédente" à comparer. Plafonné à 12
  périodes, 7 par défaut — mêmes bornes que la tendance Content.
- **Un vrai bug de champ trouvé et corrigé avant même d'écrire les
  tests** : la première version calculait `repeat_airtime_pct` (le
  chiffre du pied de carte "Taux de rediffusion", pondéré par la
  durée) au lieu de `repetition_rate_pct` (le chiffre affiché en gros
  dans cette même tuile, pondéré par occurrence). Une sparkline doit
  toujours suivre le même nombre que la grande valeur affichée dans sa
  propre tuile — pas un champ au nom proche mais conceptuellement
  différent, qui aurait rendu la sparkline incohérente avec ce qu'elle
  accompagne visuellement.
- **Sparklines sur 3 tuiles précisément** : "Taux de rediffusion",
  "Concentration du catalogue", "Ampleur du catalogue" — les seules
  dont la valeur (un taux, une part, un compte) trend naturellement
  semaine après semaine. "Format typique" (durée médiane d'un
  créneau) en est délibérément exclue : la durée typique de programme
  d'une chaîne varie rarement de façon notable d'une semaine à
  l'autre, une sparkline y serait quasi plate et n'ajouterait rien.
- **Mode "Ce relevé" exclu** — un check en direct est un instantané
  ponctuel déclenché à la demande, pas un intervalle hebdomadaire qui
  se répète ; il n'existe littéralement aucune "période précédente"
  comparable à laquelle le comparer, contrairement à une semaine
  calendaire qui, elle, a toujours une semaine juste avant elle.
- **`dnaRefresh()`** récupère désormais la tendance **en parallèle** de
  l'ADN principal (`Promise.all`), jamais en la chaînant après — même
  discipline de dégradation propre que Content : un échec du fetch
  tendance ne bloque ni ne casse jamais l'affichage principal déjà
  réussi, les sparklines restant purement décoratives.
- **Trois régressions trouvées et corrigées en cours de route** —
  toutes le même bug de test, pas trois bugs distincts :
  `verify-analyse-enhancements.mjs`, `verify-channel-only-mode.mjs` et
  `verify-dna-selector.mjs` comptaient chacun le nombre exact de
  requêtes fetch déclenchées par un rafraîchissement en mode semaine,
  en s'attendant à 1 seule. Avec le fetch de tendance désormais
  parallèle, un rafraîchissement en déclenche légitimement 2 —
  corrigé dans les trois fichiers en vérifiant chaque fetch
  séparément par son URL plutôt que par un simple comptage global,
  ce qui confirme au passage que le mode 90 jours, lui, continue de
  n'en déclencher qu'une seule (comportement voulu, aucune tendance
  à récupérer dans ce mode).

## Onglet Programmes — renommage, réordonnancement, sélection préservée (depuis 1.7.16)

Trois ajustements sur l'onglet Content Intelligence (renommé
"Programmes" côté affichage — voir plus haut, section "Chaînes
mémorisées", pour la note sur l'id interne inchangé).

**Réordonnancement** — le sélecteur de période (`dna-scope-row`) et
les options de comparaison passent désormais **avant** le sélecteur
de titre dans le markup (`markup/tab-content.js`), plus fidèle à la
vraie dépendance : la période détermine quels titres apparaissent
dans la liste ci-dessous elle (`refreshContentTitleList`), pas
l'inverse. Corrigé au passage un texte d'aide devenu obsolète depuis
1.7.4 ("Liste des titres rediffusés (2+ diffusions)...") qui ne
reflétait plus le comportement réel — `listContentTitles` ne filtre
plus par nombre de diffusions depuis cette version.

**Correctif — la sélection ne se perd plus au changement de
période** — remplacer le HTML d'un `<select>` (`select.innerHTML =
...`) ne conserve jamais la sélection précédente : le navigateur
retombe sur la première option, faute d'un attribut `selected` sur
l'une des nouvelles (`renderContentTitleOptions` n'en pose jamais).
Changer la période effaçait donc silencieusement le titre déjà
choisi. `refreshContentTitleList()` capture désormais la valeur
sélectionnée **avant** de reconstruire la liste d'options, la
restaure **après** — avec ajout défensif de l'option si le titre
n'apparaît plus dans la liste de la nouvelle période (même
convention que `goToContentIntelligence`'s propre ajout défensif) —
puis recharge son analyse pour cette nouvelle période plutôt que de
laisser `#contentResults` vide. Le contenu affiché change bien (la
période a réellement changé), mais le titre choisi reste le même. Le
second sélecteur (`#contentCompareTitleSelect`, comparaison de deux
titres) bénéficie de la même préservation.

## Croisement EPG × Ad Load (depuis 1.6.15)

Carte "EPG × charge publicitaire" dans l'onglet Ads — la partie
identifiée dès la toute première analyse de l'Ad Load Profile comme
"là où ça devient vraiment intéressant" : même sans timestamps
individuels par avail, la charge agrégée par jour peut se croiser
avec la structure de programmation du même jour, pour voir si la
pression pub suit la grille ou lui est indépendante.

**Calcul EPG par jour** (`lib/daily-epg-profile.js`) — délibérément
une fonction légère et dédiée, PAS un appel répété à `buildDna()`
(`lib/dna.js`) une fois par jour importé : `buildDna` fait beaucoup de
choses inutiles ici (regroupement de franchises, détection de blocs
d'architecture de grille, histogrammes adaptatifs, découpage par
tranche horaire) qui coûteraient un vrai temps CPU dans un Worker pour
un résultat jeté ensuite. Un seul passage sur l'ensemble des
programmes pour les regrouper par jour (calendaire, UTC, d'après le
`start` de chaque programme), puis un passage léger par jour :
créneau moyen, titres uniques (comparaison insensible à la casse,
même convention que `buildDna`), catégorie dominante (par minutes,
pas par occurrence).

**Jointure côté serveur** — `handleGetAdLoad` et `handleImportAdLoad`
(`routes/adload.js`) renvoient tous les deux `epg_daily`, calculé par
`buildAdLoadResponsePayload()` (factorisé entre les deux routes) :
interroge `queryProgramsInRange` (`models/programs.js`, même fonction
que l'ADN par période) sur exactement la fenêtre de dates de
`stats.period`, plafonné à 5000 programmes (même cap que la vue ADN
90 jours, pour la même raison — borner le coût de requête D1 dans le
pire cas plutôt que de laisser une longue période importée déclencher
une requête non bornée). `epg_daily` est **toujours** aligné en ordre
et en longueur sur `stats.series` — un jour sans aucun programme
persisté reçoit une entrée vide explicite (`program_count: 0`), jamais
omis — le client peut donc zipper les deux tableaux par simple index,
sans jamais avoir à faire correspondre deux listes de dates lui-même.

**Tableau** — une ligne par jour importé, colonnes : jour, créneau
moyen, titres uniques, catégorie dominante, avails/heure, charge.
Tirets explicites pour un jour sans donnée EPG persistée en base — ne
jamais confondre avec un vrai zéro. Message dédié si aucun jour
n'a de donnée EPG du tout ("analyse ou actualise la chaîne côté
Analyse pour peupler l'historique").

**Deux pistes corrélationnelles**, ajoutées à "Pistes publicitaires" —
longueur de créneau vs charge, diversité du catalogue vs charge.
`correlateLoadAgainst()` sépare les jours en deux groupes par
répartition médiane sur la métrique EPG choisie, compare la charge
moyenne de chaque groupe, et ne conclut à une observation que si
chaque groupe a au moins 3 jours **et** que l'écart dépasse 2 points —
sinon retourne `null` plutôt que de forcer une lecture sur un signal
trop faible ou un échantillon trop petit. Toujours formulé "corrélation
observée sur cette période, pas une causalité prouvée", jamais comme
un fait établi. Volontairement pas encore implémenté :
- **"Sport vs documentaire"** — nécessiterait un nom de catégorie fixe
  à comparer, qui varie par chaîne et par fournisseur ; pas
  généralisable comme le sont la longueur de créneau ou la diversité,
  qui sont des métriques numériques universelles.

**Semaine vs week-end** (préparé en 1.6.16) — cinquième axe dans
"Pistes publicitaires", cette fois directement dans
`buildAdLoadInsights(stats)` plutôt que dans les axes de corrélation
EPG ci-dessus : compare la charge moyenne en semaine vs le week-end à
partir de `stats.series` seul, sans avoir besoin de `epg_daily`.
Volontairement bien plus strict que les deux corrélations EPG : gardé
sur **8 semaines distinctes minimum** couvertes par la période
importée (`distinctWeekCount`, même repère "lundi de la semaine" que
`snapToMondayIso`/`snapToMondayMs` ailleurs dans l'app — pas une
véritable numérotation ISO-8601, juste un identifiant de cycle stable)
plutôt qu'un simple nombre de jours comme les autres axes. Raison :
un motif semaine/week-end est lié à un cycle hebdomadaire — avec
seulement 2-3 week-ends dans l'échantillon, un seul samedi atypique
pourrait ressembler à "le motif" sans en être un. Testé explicitement
que l'axe reste silencieux à 7 semaines même avec un écart énorme et
artificiel (15% vs 30%), et qu'il se déclenche correctement à
exactement 8 semaines, dans les deux directions. S'active
automatiquement, sans nouveau déploiement, dès qu'un import couvre
assez de semaines — pas besoin d'y revenir plus tard.

## Pression publicitaire horaire (scaffolding, depuis 1.6.11)

Deuxième carte dans l'Ad Load Profile, sous l'inventaire, répondant à
"la charge publicitaire est-elle constante dans la journée ou
concentrée à certaines heures" — **structure complète construite par
anticipation, avant qu'un vrai export horaire d'OKAST n'existe.** Le
rapport SCTE quotidien (`parseAdLoadCsv`, section précédente) n'a
qu'une seule ligne par jour — aucune information de répartition
intra-journée n'y figure, ce n'est pas une limitation de code mais une
absence pure de la donnée source. Toute cette section reste donc vide
tant qu'un fichier horaire n'a pas été importé séparément.

**Format CSV — provisoire, explicitement non confirmé** :
`date, hour, adbreaks_number, adbreaks_duration_s` (`hour` : 0-23,
UTC). Calqué sur les conventions de nommage du format quotidien déjà
confirmé (`adbreaks_number`, `..._duration_s`), faute d'un vrai
fichier OKAST horaire à disposition au moment de l'écrire. **À
ajuster dès réception d'un vrai export** — exactement le processus déjà
suivi pour le format quotidien, confirmé à l'époque contre
`fixtures/ad-load-scte-sample.csv` plutôt que deviné puis jamais
vérifié. Fixture de test synthétique dédiée,
`fixtures/ad-load-hourly-sample.csv` — profil jour/nuit délibéré
(creux la nuit, pic vers 20h) pour que les tests prouvent une vraie
détection de motif, pas juste l'absence de crash.

**Persistance** — `migrations/0005_ad_load_hourly.sql`, table
`ad_load_hourly`, une ligne par `(channel_id, date, hour)`,
upsert-only, même logique que la table quotidienne (`0004_ad_load.sql`).

**Routes** — `POST`/`GET /channel-ad-load-hourly`, mêmes garanties
d'accès que les routes quotidiennes : n'importe quelle session
authentifiée, filtrée par `channelForbidden()`, pas réservé à la clé
maître. `GET` prend `week_start` et se recale sur le lundi de sa
semaine (`snapToMondayMs`, dupliqué depuis `routes/programs.js` plutôt
qu'importé entre modules de route — même choix déjà fait ailleurs dans
ce code pour cette exacte petite fonction utilitaire).

**Widget client — réutilise fidèlement la heatmap DNA existante**
(`client/heatmap.js`) plutôt que d'en construire une nouvelle : mêmes
classes CSS (`.hm-grid-wrap`, `.hm-cell`, `.hm-detail`...), même
interaction (survol/clic sur une case pour le détail, sélecteur de
semaine, bouton "Aujourd'hui"). `HM_RAMPS` (le dégradé de couleur) est
défini dans `client/heatmap.js` et référencé directement depuis
`adload-view.js` — les deux fragments finissent dans le même script
concaténé (`frontend/index.js`), même principe de référence croisée
déjà utilisé ailleurs (ex. `auth.js` appelant `loadUsers()`/`loadSources()`,
définis dans des fragments chargés après lui). Couleur relative au
**maximum observé sur la semaine affichée**, pas une échelle 0-100
fixe comme les métriques en % de la heatmap DNA — un nombre d'avails
n'a pas de plafond naturel à normaliser dessus ; la même valeur brute
peut donc s'afficher avec une teinte différente d'une semaine à
l'autre, volontairement — la question posée est "constant ou concentré
CETTE semaine", pas une comparaison à un plafond universel. Distinction
stricte entre **0 avail réellement observé** (une donnée réelle,
affichée comme un vrai zéro) et **aucune donnée importée pour cette
heure** (affiché "aucune donnée") — jamais confondus, même discipline
null-vs-zéro que le reste de cette carte et de `buildHeatmap()`.

**Correctif — dérivée automatiquement des coupures détaillées, plus
d'import séparé** (depuis 1.7.21). Cédric a signalé une vraie
confusion, pas un malentendu de sa part : deux boutons d'import
demandaient deux fichiers différents ("répartition horaire" ici,
"coupures détaillées" dans la carte suivante), alors qu'une coupure
avec son horodatage exact contient **déjà** toute l'information
horaire — il suffit de sommer par heure. L'inverse n'est jamais vrai
(un total horaire agrégé ne peut pas se désagréger en coupures
individuelles).

- **`aggregateBreaksToHourly()`** (`lib/adload.js`) — agrège les
  lignes de `ad_load_breaks` dans la même forme `{date, hour,
  avails_number, avails_duration_s}` que le format horaire utilisait
  déjà, pour que `buildAdLoadHeatmap()` (la construction de la grille
  jour×heure elle-même) serve les deux sources sans dupliquer sa
  propre logique. Une coupure sans décompte de spots connu compte
  comme 1 avail, pas 0 et pas ignorée — un décompte inconnu ne
  signifie pas qu'aucun avail n'a eu lieu.
- **`handleGetAdLoadHourly()`** interroge désormais `ad_load_breaks`
  en premier ; si des coupures couvrent la semaine demandée, la
  heatmap en est dérivée et l'ancienne table `ad_load_hourly` n'est
  même pas consultée. Repli sur `ad_load_hourly` uniquement pour les
  semaines antérieures à tout import de coupures — rétrocompatibilité
  avec des données déjà importées via l'ancien bouton, sans rien
  casser pour l'historique déjà en base.
- **Le bouton d'import horaire séparé a été retiré** de cette carte —
  un seul point d'import reste dans toute la section Ad Load, dans la
  carte "Ad Load Profile" en haut (voir la section suivante pour
  l'unification complète, depuis 1.7.22), qui alimente désormais cette
  heatmap, le profil quotidien, et l'exposition précise par contenu
  (Content Intelligence) à partir d'un seul fichier. La tooltip de
  cette carte explique la dérivation automatique. Un import réussi,
  quel que soit son format, rafraîchit maintenant aussi cette heatmap
  sans action supplémentaire.
- Le format horaire lui-même (`parseAdLoadHourlyCsv`,
  `ad_load_hourly`, les routes d'import correspondantes) **reste en
  place tel quel** — rien n'a été supprimé côté parsing/persistance,
  seul le bouton déclenchant un NOUVEL import horaire a disparu de
  l'UI. Une donnée déjà importée par ce chemin continue de fonctionner
  normalement comme repli.

## Import CSV unifié pour tout l'écran Ads (depuis 1.7.22)

Suite directe de la section précédente (qui unifiait déjà l'horaire
seul) — Cédric a précisé la situation réelle : des fichiers quotidiens
agrégés déjà en production, et des fichiers détaillés par coupure
qu'on teste nous-mêmes pour avancer avant qu'un vrai export existe.
L'écran entier fonctionne désormais à partir d'**un seul import**,
quel que soit lequel des deux formats est déposé — plus de bouton à
choisir.

**`detectAdLoadCsvFormat()`** (`lib/adload.js`) — reconnaît le format
d'un fichier depuis ses seules colonnes d'en-tête : `break_start` →
coupures, `hour` → horaire legacy (toujours reconnu pour compatibilité
mais plus offert comme bouton dédié), sinon quotidien. Vérifié dans
cet ordre de priorité précis — `break_start` en premier, signal le
plus spécifique — pour rester correct même si un fichier retravaillé à
la main portait des colonnes en plus.

**`aggregateBreaksToDaily()`** (`lib/adload.js`) — agrège les coupures
en lignes quotidiennes `{date, avails_number, avails_duration_s}`,
miroir de `aggregateBreaksToHourly` (1.7.21) un cran plus grossier. Un
décompte de spots inconnu sur une coupure compte comme 1 avail, jamais
0 — un décompte inconnu ne signifie pas qu'aucun avail n'a eu lieu.

**`getAllAdLoadBreaks()`** (`models/adload.js`) — toutes les coupures
d'une chaîne sans borne de date, miroir de `getAdLoadDaily` (qui n'a
lui non plus aucun filtre de plage en v1) — nécessaire puisque la
carte quotidienne couvre tout l'historique stocké de la chaîne, pas
une seule semaine comme la heatmap horaire.

**`buildAdLoadResponsePayload()`** fusionne désormais l'agrégat
quotidien et les coupures plutôt que de choisir l'un ou l'autre : les
coupures **gagnent** pour toute date où elles existent (plus
précises — de vrais horodatages, pas juste un total journalier),
l'agrégat quotidien comble le reste. C'est ce qui rend le scénario
réel de Cédric possible : historique quotidien déjà importé pour la
plupart des dates, détail par coupure arrivant (aujourd'hui, seulement
le fichier synthétique testé) pour un sous-ensemble — chaque date
affiche la meilleure donnée disponible pour elle, sans jamais tout
remplacer en bloc.

**`POST /channel-ad-load-import`** (nouvelle route unifiée,
`routes/adload.js`) — détecte le format, route vers la persistance
correspondante, renvoie toujours le payload complet (stats + croisement
EPG) pour un rafraîchissement en un seul aller-retour après import.
Les trois routes spécifiques par format (`/channel-ad-load`,
`/channel-ad-load-hourly`, `/channel-ad-load-breaks`) **restent en
place telles quelles** — cette nouvelle route est additive, elle
appelle la même logique de parsing/persistance plutôt que de la
dupliquer, et les anciennes routes restent valides pour quiconque les
cible encore directement (un script, par exemple).

**UI consolidée** — un seul bouton dans la carte "Ad Load Profile" en
haut de l'onglet Ads. La carte "Coupures publicitaires détaillées" et
son import séparé (introduits en 1.7.19) ont été **entièrement
retirés** — fonctions mortes nettoyées (`renderAdLoadBreaksImport`,
`initAdLoadBreaksImport`), pas seulement masquées. Le texte d'aide de
la carte explique que le format est détecté automatiquement.

## Garde-fou de couverture EPG à l'import (depuis 1.7.23)

Cédric a posé directement la question : l'import vérifie-t-il bien
qu'il ne crée pas de données pour des jours (ou une chaîne) qu'on n'a
pas dans D1 ? Les doublons étaient déjà couverts (upsert sur la bonne
clé composite depuis le début) — mais rien ne vérifiait qu'il existait
une vraie couverture EPG pour la chaîne et la période importées. Un
vrai manque : importer un fichier pour le mauvais `channel_id`, ou
pour une période sans diffusion EPG connue, passait silencieusement.

**`checkEpgCoverageWarning()`** (`routes/adload.js`) — après tout
import, vérifie qu'au moins un programme EPG existe en D1 pour ce
`channel_id` sur la plage exacte couverte par le fichier (pas
seulement "la chaîne a-t-elle une existence quelque part" — une
couverture EPG à une autre période ne compte pas). Sinon, un
avertissement clair apparaît dans la réponse, nommant la plage de
dates vérifiée.

**Volontairement un avertissement, pas un blocage** — importer l'ad
load avant le premier check EPG d'une nouvelle chaîne reste un
enchaînement légitime, ce garde-fou rend le décalage visible plutôt
que de l'empêcher. *Best-effort* : une panne de la table `programs`
(schéma désynchronisé, par exemple) ne bloque jamais l'import lui-même,
qui reste le véritable objet de la requête — aucun avertissement n'est
fabriqué quand la vérification elle-même n'a pas pu tourner.

Appliqué aux **quatre** routes d'import — la route unifiée
(`/channel-ad-load-import`) et les trois routes spécifiques par
format — pour un comportement identique quel que soit le chemin
emprunté, pas seulement celui que l'UI utilise aujourd'hui.

## Filtre import contre le premier programme EPG connu, et suppression complète (depuis 1.7.27)

Deux demandes liées de Cédric dans le même message : filtrer les
imports Ad Load antérieurs au premier programme EPG connu, et un
bouton pour tout supprimer sur une chaîne.

**Filtre d'import** — même raisonnement que le garde-fou de couverture
EPG ci-dessus, mais en amont plutôt qu'en avertissement après coup :
"ça ne sert à rien d'importer des données ads qui sont antérieures aux
premiers événements EPG en base" (Cédric). Une ligne datée avant le
premier programme EPG connu pour la chaîne n'a rien à croiser —
aucune des fonctionnalités de croisement de cette app
(`buildDailyEpgProfile`, `buildContentAdExposure`,
`buildContentAdEnvironment`, `checkEpgCoverageWarning`) ne peut rien
en tirer.

**`getEarliestEpgDate()`** (`models/adload.js`) — la date du premier
programme EPG connu pour une chaîne (`MIN(start_at)` sur `programs`),
`null` si aucun historique n'existe encore — dans ce cas, rien n'est
filtré, cohérent avec la posture "avertir, jamais bloquer" déjà
établie pour le garde-fou de couverture.

**`filterRowsBeforeEarliestEpg()`** (`lib/adload.js`) — pure et
synchrone (l'appelant résout la date via une requête D1 et la
transmet), comparaison au **grain du jour**, pas de l'horodatage
exact : une coupure à 23h50 la veille calendaire du tout premier
programme EPG (qui démarre par exemple à 00h05) reste considérée comme
"le même jour" et n'est pas exclue pour quelques minutes d'écart —
comparer les horodatages complets aurait créé ce genre de perte
inutile. Une ligne sans date exploitable de sa propre initiative est
conservée plutôt que silencieusement écartée — un problème différent
(ligne malformée), déjà signalé par les avertissements du parseur.

Câblé dans les **quatre routes d'import**, avec le même avertissement
nommant la date et le nombre de lignes écartées quand le filtre agit
partiellement. Un fichier **entièrement** antérieur renvoie une erreur
claire ("rien à importer") plutôt qu'un import silencieux de zéro
ligne.

**`DELETE /channel-ad-load`** (`routes/adload.js`, réservé à la clé
maître) — supprime les trois tables Ad Load (quotidien, horaire,
coupures) pour une chaîne d'un seul coup
(`deleteAllAdLoadForChannel()`, `models/adload.js`), par `channel_id`
plutôt que `channel_uuid` pour ne rien manquer parmi les données
antérieures au backfill de la migration UUID (1.7.25). Renvoie le
décompte réel par table, pas une simple confirmation vide.

**Côté interface** — un vrai bouton texte plein (`.btn btn-ghost`),
pas une icône : libellé exact "Supprimer données importées" (demande
explicite de Cédric), visible uniquement pour la clé maître. Confirmé
via **`showConfirmModal()`** (nouveau, `client/utils.js`) — une vraie
modale de confirmation générique remplaçant la boîte native du
navigateur (`confirm()`), écrite pour être réutilisée par n'importe
quel futur bouton destructif de l'app, pas seulement celui-ci. Fond
assombri, boîte centrée, résout une Promise `true`/`false` pour un
usage `await` naturel. Fermeture par Échap ou clic sur le fond
assombri — **jamais l'inverse** : un clic ou une touche accidentelle
annule toujours l'action, ne la confirme jamais.

## Graphique de tendance en résolution horaire automatique (depuis 1.7.28)

Suivi direct de Cédric après avoir vu, en production, le graphique de
tendance de la carte "Ad Load Profile" rester bloqué au grain du jour
alors que les coupures détaillées qu'il venait de réimporter (1.7.27)
permettaient une vue bien plus fine. Bascule **automatique, sans
sélecteur** — son choix explicite.

**`computeHourlyTrendSeries()`** (`lib/adload.js`) — construit une
série horaire à partir des coupures brutes (réutilise
`aggregateBreaksToHourly`), avec sa **propre moyenne de référence
horaire**, distincte de la moyenne quotidienne des KPI globaux.
Essentiel : comparer un nombre horaire à une moyenne journalière
aurait produit un delta "vs moyenne" massivement faux (systématiquement
et fortement négatif) dans l'infobulle du graphique. `load_pct` par
point est calculé contre 3600s (une heure), pas 86400s (un jour) —
même convention "durée ÷ l'étendue réelle du point" que
`computeAdLoadStats` utilise déjà pour ses points quotidiens.

**Plafonnée en silence aux 30 jours les plus récents** de couverture
par coupures (`CAP_HOURLY_TREND_DAYS`) — un garde-fou défensif contre
un graphique à des milliers de points si l'historique de coupures
s'accumule sur une longue période, pas un contrôle visible : aucun
sélecteur n'existe, cohérent avec la demande.

**Séparée de `stats` (le calcul quotidien existant)**, délibérément —
la ligne de KPI en haut de carte (avails/jour, charge théorique...)
reste calculée sur tout l'historique fusionné exactement comme avant ;
seul l'axe du graphique de tendance change de résolution. Une chaîne
avec des années d'historique quotidien agrégé plus quelques semaines
récentes de détail par coupure garde donc des KPI globaux
significatifs, avec le graphique lui-même qui zoome uniquement sur la
période couverte par les coupures.

**`adLoadTrendChart()`/`adLoadTooltipHtml()`** (`client/adload-view.js`)
détectent automatiquement le mode horaire — la présence du champ
`.hour` sur chaque point de la série, pas un indicateur séparé à
synchroniser — et adaptent l'axe (labels "10h" au lieu du jour du
mois), les libellés de début/fin (date + heure complète, sinon
ambiguë entre plusieurs points du même jour) et le texte "avails /
heure" au lieu de "avails / jour". Même fonction de rendu pour les
deux granularités, aucune duplication.

**`resolveTrendSeriesAndAvg()`** — un seul point de décision partagé
entre le rendu du graphique et le câblage des survols (trois points
d'appel : chargement initial, après import, après suppression), pour
que les deux ne puissent jamais se désaccorder sur le mode
actuellement affiché.

## Navigation par semaine — ADN, Programmes, Ads (depuis 1.7.29)

Suivi d'une question de Cédric sur l'EPG futur : un vrai flux XMLTV
publie généralement 7-14 jours de programmation à l'avance, mais il
avait l'impression que les vues de l'onglet Analyse restaient
bloquées au passé. Investigation : la **Timeline** navigue déjà
correctement vers le futur — aucun blocage technique nulle part dans
le chemin (parsing, persistance, ni dans `/channel-history`, ni dans
`queryProgramsInRange`). Le vrai problème était ailleurs : l'ADN, les
Programmes et les Ads n'avaient qu'un champ `<input type="date">` brut
à côté du bouton "Aujourd'hui" — techniquement, taper une date future
y fonctionnait déjà, mais rien ne rendait cette possibilité visible.

- **ADN** : l'option "Ce relevé" du sélecteur de période est renommée
  **"Aujourd'hui"** (demande explicite de Cédric, plus clair — la
  valeur interne `current` ne change pas, seul le libellé affiché
  change).
- **ADN, Programmes, Ads** : deux boutons **"← Semaine" / "Semaine
  →"** encadrent chaque champ date, sur le même principe que la
  Timeline (`← 4h` / `4h →`). Le décalage est toujours **relatif à la
  valeur actuelle du champ**, pas à aujourd'hui — des clics répétés
  avancent en continu (semaine par semaine) plutôt que de revenir
  systématiquement au point de départ à chaque clic.
- **Programmes** a sa propre nuance : le champ date y sert à la fois
  au mode "Un jour" et "Une semaine" — les mêmes boutons s'adaptent
  donc au mode actif (`shiftContentPeriod()`, `client/content-view.js`) :
  un décalage d'1 jour en mode jour, de 7 jours en mode semaine.
  Masqués en mode "Historique complet (90j)", où la navigation n'a pas
  de sens (toujours "les 90 derniers jours jusqu'à maintenant").
- Chaque décalage re-snape au lundi de la semaine résultante (ADN,
  Ads) — même garantie que le champ date lui-même applique déjà à la
  saisie manuelle : l'affichage reste toujours honnête sur la semaine
  que le serveur renverra réellement.

## Date EPG la plus future dans le cartouche (depuis 1.7.30)

Suite directe du point précédent : après chaque rafraîchissement et
chaque import de fichier EPG, le cartouche de la chaîne affiche
maintenant jusqu'où la couverture EPG s'étend réellement dans le
futur — juste sous les lignes ID/UUID déjà existantes (1.7.24,
1.7.26).

**`getLatestEpgDate()`** (`models/programs.js`) — `SELECT MAX(end_at)
FROM programs WHERE channel_id = ?` : le point le plus éloigné dans
le futur où D1 a une couverture réelle pour cette chaîne. `MAX(end_at)`
plutôt que `MAX(start_at)` — l'étendue réelle de la couverture est là
où le DERNIER programme connu se TERMINE, pas où il commence (un
programme démarrant tard dans la journée mais durant plusieurs heures
sous-estimerait la couverture si mesuré par son seul horaire de
départ). Best-effort — `null` en l'absence de programmes ou en cas de
panne D1, jamais d'exception qui bloquerait le reste.

**Calculée fraîche** juste après l'insertion des programmes de CE
check (`runCheckAndPersist`, `routes/doctor.js`) — un import qui
vient d'apporter plusieurs jours de programmation future se reflète
immédiatement dans la réponse, sans requête séparée côté client.
Propagée dans la réponse déjà légère du bouton "Actualiser"
(`handleChannelRefresh`, `routes/programs.js`), qui appelle de toute
façon `runCheckAndPersist` en interne.

**Côté cartouche** (`renderAnalyseChannelHeader`,
`client/channels.js`) — ligne discrète, même style que les lignes
ID/UUID : "EPG disponible jusqu'au : JJ/MM/AAAA". Une date malformée
ne s'affiche jamais comme "Invalid Date" ou équivalent — la ligne
reste simplement vide dans ce cas aussi.

**Révision 1.7.39** — à l'origine, cette ligne était **volontairement
absente** en sélectionnant simplement une chaîne déjà mémorisée sans
nouveau check (demande explicite de Cédric à l'époque : "après chaque
rafraîchissement et import", pas à chaque affichage), pour ne jamais
montrer une valeur potentiellement périmée sans l'avoir recalculée.
Cédric a ensuite demandé l'inverse : que cette info s'affiche en
permanence. Plutôt que d'enrichir `GET /sources` (la liste complète
des chaînes mémorisées, ce qui aurait multiplié `getLatestEpgDate`
par le nombre de chaînes à chaque chargement de la grille — à
contre-courant direct de la réduction CPU du cron livrée en 1.7.37),
une route dédiée et volontairement minuscule,
`GET /channel-latest-epg-date?channel_id=X`, est appelée une seule
fois, pour la seule chaîne sélectionnée, en fire-and-forget dès
`loadChannelAnalyse`. Le patch qui en résulte
(`patchLatestEpgDateLine`) ne touche **que** cette ligne précise (un
`<div>` à identifiant stable, toujours rendu même vide) — jamais tout
le header, qui détruirait sinon le nœud DOM du lecteur vidéo et
interromprait une lecture en cours. Le formatage de date lui-même
(`formatLatestEpgDateLine`) est une fonction pure partagée entre le
rendu initial et ce patch, pour ne jamais dupliquer la logique.

## Marqueurs de coupures et bouton "Aujourd'hui" sur la Frise (depuis 1.7.31)

Deux ajouts à la Frise temporelle. Aucun travail backend nécessaire
pour le premier — `GET /channel-ad-load-breaks?channel_id=&since=&until=`
existait déjà exactement dans la forme voulue, construite pour le
croisement de l'onglet Ads (`getAdLoadBreaksRange`, `models/adload.js`).

**Marqueurs de coupures** — quand des coupures détaillées existent
pour la chaîne, elles s'affichent en surimpression sur la piste :
- **Trait horizontal bleu (2px, `var(--blue)`)** quand la coupure a
  une durée connue — largeur proportionnelle à la durée réelle,
  découpée aux bords de la fenêtre de 4h visible, même convention que
  les blocs de programme.
- **Point rond (3px de diamètre)** quand seule l'heure de début est
  disponible (durée absente ou nulle) — plutôt qu'un trait de largeur
  nulle qui serait invisible ou trompeur.

**`tl-track-wrap`** (`client/timeline.js`) — enveloppe partagée en
`position:relative` contenant `.tl-track` (réécrit intégralement à
chaque navigation, comme avant) et `.tl-adbreaks-overlay` (un **frère
stable** qui survit à ces réécritures — seul son propre contenu est
mis à jour par `tlRenderAdBreaks()`). `inset:0` aligne l'overlay pixel
pour pixel sur la piste sous-jacente sans calcul de position séparé,
et `pointer-events:none` le laisse totalement transparent aux clics
sur les vrais blocs de programme en dessous.

**`tlFetchAndRenderAdBreaks()`** — fetch systématiquement rafraîchi à
chaque changement de fenêtre visible, délibérément **sans mise en
cache incrémentale** comme celle des programmes
(`tlLoadedStart`/`tlLoadedEnd`) : le volume de coupures par fenêtre de
4h est typiquement minime, un fetch frais à chaque fois reste bon
marché et bien plus simple qu'une seconde machinerie de cache pour un
overlay purement décoratif. Jamais bloquant pour l'affichage des
programmes — lancé en parallèle ("fire-and-forget"), rendu séparément
une fois arrivé, sans faire attendre la piste principale. Protégé
contre les réponses tardives : si la fenêtre visible a déjà changé au
moment où la réponse arrive (navigation rapide), elle est
silencieusement ignorée plutôt que peinte sur la mauvaise fenêtre.

**Bouton "Aujourd'hui"** (`tlToday()`) — à côté du navigateur "← 4h /
4h →" existant, repositionne instantanément la fenêtre sur l'heure
courante (même convention d'arrondi que l'amorçage initial de la
Timeline). Évite de devoir compter les clics "précédent"/"suivant"
pour revenir au présent après avoir navigué.

Un vrai test existant corrigé au passage
(`verify-timeline-history.mjs`) : deux assertions vérifiaient qu'aucune
requête ne se refaisait en revisitant une plage déjà chargée, en
comptant TOUS les appels fetch confondus — elles ne tenaient pas
compte du nouveau comportement volontaire des coupures (rafraîchies à
chaque changement de fenêtre, sans cache). Recentrées sur
`/channel-history` spécifiquement, qui reste mis en cache exactement
comme avant.

## Coupures publicitaires dans le panneau de détail (depuis 1.7.32)

Suite directe du point précédent : le panneau de détail d'un
programme (déjà ouvert au clic sur un bloc de la Frise) liste
maintenant les coupures publicitaires posées sur ce contenu, avec
leur horaire — sans nouveau fetch, en réutilisant `tlAdBreaks` déjà
chargé en tâche de fond pour l'overlay.

**`window.tlShowDetails`** (`client/timeline.js`) — pour le programme
cliqué, filtre `tlAdBreaks` sur les coupures dont l'heure de début
tombe dans sa fenêtre `[start, end)`. Volontairement matché sur
l'horodatage de début seul, pas le chevauchement de durée complet —
plus simple, aucun cas limite (coupure à cheval sur la frontière) à
gérer, et cohérent avec ce que le marqueur affiche déjà visuellement
sur la piste : son point de départ posé sur ce bloc de programme.

Chaque coupure listée affiche son heure (HH:MM), sa durée réelle
("30s") ou "durée inconnue" quand elle est absente ou nulle — même
convention que le point rond de l'overlay dans ce cas — et son
nombre d'avails. La section "Coupures publicitaires (N)" n'apparaît
que si au moins une coupure correspond réellement, jamais un bloc
vide.

## Intégration Ad Server — taux de remplissage (depuis 1.7.33)

Première intégration réelle avec le serveur de publicité
(`es-adserving.cedric-monnier.workers.dev`), un service Cloudflare
Worker distinct que Cédric opère aussi. Premier objectif explicite :
comparer les coupures SCTE programmées au résultat réel côté ad
server, sous forme de heatmap.

**API réelle découverte** — le service `okast-mini-adserver-management-api`
(v6.7.1) expose `campaigns`, `creatives`, `media-assets`, `decisions`,
`request-logs`, `placements`, `demand-sources`, `waterfalls`,
`reporting`, `billing-reports`, `system`, sous `/v1/api`, authentifié
par Bearer. Spec complète disponible sur `/v1/api/openapi.json`.
`GET /v1/api/decisions` — la ressource dont ce croisement a besoin —
**n'a aucun filtre de date documenté ni observé**, seulement
`limit`/`campaign_id`/`placement_id`. `reporting/summary` a bien une
vraie plage de dates par défaut, mais c'est un agrégat par campagne
(pacing, delivery, revenu), pas des décisions individuelles
horodatées — la mauvaise forme pour croiser contre des coupures SCTE
précises.

**Limitation connue** : sans filtre serveur, le filtrage par
`requested_at` se fait côté es-epgdoctor, avec un `limit` généreux
(200, le maximum accepté par l'API réelle) plutôt qu'une pagination
complète. Acceptable tant que le volume réel de décisions reste
modeste (quelques dizaines observées sur plusieurs jours en
production à l'écriture de ceci) — à revoir si ce volume augmente
significativement.

**Classification à trois états**, validée explicitement par Cédric
avant toute construction :
- **FILLED** — une décision a eu lieu et a été remplie
  (`response_status = "FILLED"`)
- **NOT_FILLED** — une décision a eu lieu mais sans campagne
  éligible — un problème **commercial**
- **NO_REQUEST** — aucune décision du tout, le lecteur n'a jamais
  interrogé l'ad server pour cette coupure — un problème
  **technique**, en amont de toute question commerciale, et jamais
  confondu avec NOT_FILLED malgré un taux de remplissage identique
  (0%) sur le seul chiffre

**`lib/adserving-api.js`** (nouveau) — client HTTP réel vers
`GET /v1/api/decisions`, authentifié par la clé `ADSERVING_API_KEY`
(secret Cloudflare, voir "Déploiement" plus haut). Best-effort dans
tous les cas : jamais d'exception, dégrade proprement (clé absente,
panne réseau, JSON malformé, forme de réponse inattendue) vers
`{decisions: null, error}` plutôt que de faire échouer le reste de
la requête.

**`classifyBreakFillState()`/`buildAdFillRateHeatmap()`**
(`lib/adload.js`) — croisement par horodatage : une décision matche
une coupure si `requested_at` tombe dans `[break_start,
break_start+duration)`, même convention que `buildContentAdExposure`
déjà utilisée pour croiser coupures et programmes EPG. Grille
jour×heure identique à la heatmap horaire existante — chaque cellule
porte la ventilation complète (`filled`/`not_filled`/`no_request`/
`total_breaks`), pas seulement le pourcentage, pour que le détail au
clic reste honnête.

**`GET /channel-ad-fill-heatmap`** (`routes/adload.js`) — assemble
les coupures D1 de la semaine et les décisions Ad Server. Aucun
appel réseau vers l'ad server si rien n'est programmé cette
semaine-là (rien à croiser). Dégradation honnête si l'Ad Server est
injoignable : une vraie heatmap revient quand même — entièrement en
`NO_REQUEST` — avec un avertissement explicite (`ad_serving_warning`)
plutôt qu'un échec silencieux ou une fausse conclusion commerciale
("0% partout" pourrait sinon se lire comme un vrai problème
commercial alors que c'est juste une panne de récupération).

**Carte "Taux de remplissage Ad Server"** (onglet Ads,
`client/adload-view.js`) — même structure que la heatmap horaire
existante (navigation par semaine indépendante, propre à cette
carte), mais colorée différemment pour préserver la distinction à
trois états : **gris pour NO_REQUEST** (jamais mélangé au dégradé de
couleur du taux de remplissage), **dégradé rouge→vert** pour le
taux réel sur les cellules où au moins une décision a eu lieu.
Légende à trois couleurs sous le sélecteur de semaine, détail complet
au clic sur une case, rafraîchissement automatique après tout import
ou suppression de coupures (les mêmes points d'appel que la heatmap
horaire).

**Une vraie faille de sécurité trouvée et corrigée en cours de
route** : la clé API réelle avait été écrite en clair dans un
commentaire du fichier source lors de la première ébauche. Repérée
avant tout autre travail, confirmée absente du reste du projet, et
désormais protégée par un test de régression permanent
(`verify-adserving-api-client.mjs`) qui échouerait explicitement si
elle réapparaissait dans le code.

## Navigation temporelle du widget EPG × charge publicitaire (depuis 1.7.34)

Le widget "EPG × charge publicitaire" (onglet Ads) navigue maintenant
dans le temps — passé et futur — comme tous les autres widgets de
l'app (Frise, ADN, Programmes, les deux heatmaps Ads), plutôt que
d'afficher tout l'historique mergé d'un coup sans période
sélectionnable.

**`buildAdEpgCrossRefPayload()` / `GET /channel-ad-epg-crossref`**
(`routes/adload.js`) — croisement borné à une semaine, une fonction
**séparée** de `buildAdLoadResponsePayload` existante. Cette dernière
reste inchangée et continue d'alimenter la carte principale "Ad Load
Profile" (tout l'historique, sans navigation — c'est voulu là, elle
répond à une question différente).

Le profil EPG retourné couvre **toujours les 7 jours de la semaine
demandée**, même les jours sans donnée ad-load — c'est l'intérêt même
de pouvoir naviguer vers une semaine future : voir que l'EPG existe
déjà alors que rien n'a encore été importé côté Ads. Les stats
ad-load, elles, ne contiennent jamais de faux zéro pour un jour sans
import réel — sinon un jour "pas encore importé" se lirait à tort
comme un jour "0% de charge observée".

**Un vrai bug d'alignement trouvé et corrigé** en construisant
cette fonctionnalité : le tableau associait EPG et Ad Load par
**position dans le tableau** (`epgDaily[i]` / `stats.series[i]`), pas
par date. Ce code fonctionnait par pure coïncidence tant que les deux
tableaux avaient toujours la même longueur (ce qui était garanti par
l'ancienne route, où `epgDaily` était construit directement à partir
des dates de `stats.series`) — mais cassait dès qu'une semaine a des
jours sans données ad-load, exactement le cas que cette
fonctionnalité vient de rendre possible. Corrigé par un alignement
par date (`Map` indexée sur `s.date`), avec un test dédié construit
délibérément avec l'ordre inversé entre les deux tableaux pour
prouver que le mauvais jour ne récupère jamais les chiffres d'un
autre.

**Côté client** — navigation par semaine indépendante ajoutée à la
carte (`client/adload-view.js`), même motif que les autres widgets de
l'onglet Ads (← Semaine / date / Semaine → / Aujourd'hui), mais avec
son propre scope, totalement distinct de celui de la carte
principale — les deux peuvent être naviguées séparément sans
s'affecter l'une l'autre.

## Deux bugs corrigés (depuis 1.7.36)

**Erreur Cloudflare 1042 sur l'intégration Ad Server** — le "404"
que la carte "Taux de remplissage Ad Server" affichait n'était pas
un problème de clé API : un Worker Cloudflare ne peut pas faire un
`fetch()` brut vers un autre Worker de la même zone/compte
("Workers cannot fetch their own zone"). Exactement le même problème
que le binding de service `env.WIDGET` avait déjà résolu pour
`es-shoppable-mcp`, appliqué ici de la même façon : un binding de
service `ADSERVING` (déclaré dans `wrangler.toml`) vers le Worker
`es-adserving`, et `fetchAdServingDecisions()` route désormais
exclusivement via `env.ADSERVING.fetch(...)` plutôt qu'un `fetch()`
global. L'URL passée reste la vraie URL publique du service — le
binding intercepte l'appel et le route directement, worker à worker,
sans jamais toucher le réseau public. Dégradation propre et **nommée**
si le binding est absent (clé configurée mais Worker pas encore
redéployé avec le nouveau `wrangler.toml`) plutôt qu'une exception
`env.ADSERVING.fetch is not a function`.

**Widget "EPG × charge publicitaire" affiché hors de sa boîte** — un
vrai déséquilibre de balises `<div>`, introduit lors de l'ajout de la
navigation par semaine (1.7.34) : la structure fermait deux divs à un
endroit où une seule était réellement ouverte, ce qui refermait la
carte entière avant même le texte d'aide et le tableau — les deux se
retrouvaient alors affichés directement sur le fond de page, sans
bordure ni fond blanc. Corrigé en suivant exactement le même modèle
que `renderAdLoadHeatmap` (la heatmap horaire existante), qui n'avait
jamais eu ce problème : l'ouverture du conteneur de navigation est
concaténée directement à `infoIcon(...)`, sans jamais fermer la ligne
d'en-tête avant les boutons. Un test de régression permanent compte
maintenant les ouvertures/fermetures de balises et vérifie que le
contenu du corps atterrit bien avant la fermeture de la carte, plutôt
que de compter sur une relecture visuelle du HTML concaténé.

Confirmé au passage, sans lien avec ce bug : les tirets affichés
lundi-mercredi dans ce même widget reflétaient fidèlement l'absence
réelle de données avant le 20 août pour la chaîne concernée.

## Mode léger pour le cron et "Actualiser" (depuis 1.7.37)

Troisième round sur un problème déjà traité deux fois auparavant : le
cron de rafraîchissement automatique (`0 */6 * * *`) laissait des
chaînes non rafraîchies pendant des heures. 1.7.15 avait corrigé un
vrai bug (`upsertSource()` jamais appelée sur un flux temporairement
cassé) ; un mécanisme de rotation "stalest-first" existait déjà pour
ne pas toujours starver les mêmes chaînes au-delà du plafond
`MAX_CHANNELS_PER_CRON_RUN` (20). Malgré ça, Cédric a signalé des
chaînes bloquées depuis 22h — sur le plan gratuit Cloudflare, avec
plus de 10 chaînes mémorisées.

**Hypothèse retenue** : le travail par chaîne dans
`runCheckAndPersist()` s'est alourdi au fil des livraisons récentes
(analyse ADN complète, re-lecture intégrale de la Frise depuis D1,
calcul de la date EPG la plus future), répété jusqu'à 20 fois dans
une seule invocation cron. Un dépassement du budget CPU du plan
gratuit (10ms/requête, voir la section "CPU Workers" ci-dessus) est
un **arrêt forcé par la plateforme** — il n'atteint jamais le
`catch`/`console.error` du cron, restant invisible malgré tout le
travail de journalisation déjà en place depuis 1.7.15.

**`runCheckAndPersist({ lean: true })`** (`routes/doctor.js`) — saute
`buildDna()` et la re-lecture D1 complète de `timeline_programs`
(jusqu'à 2000 lignes), deux calculs qu'aucun des deux appelants
concernés ne lit jamais dans sa propre réponse.
`timeline_programs` garde son repli brut existant (le pivot venant
d'être parsé, jamais `undefined`) — seule la re-lecture D1 coûteuse
est sautée. `getLatestEpgDate()` reste toujours calculée (légère, et
le bouton "Actualiser" en a réellement besoin pour le cartouche).
`handleChannelRefresh()` et `refreshAllChannels()` passent désormais
tous les deux `lean: true` ; un vrai check en direct (`POST /doctor`)
garde le comportement complet, inchangé.

**Honnêteté sur la portée réelle de ce correctif** : la section "CPU
Workers" documente déjà, depuis une mesure antérieure sur isolate
réel, que le vrai goulot n'est **pas** `buildDna()` mais le
**parsing XML** lui-même — et qu'un flux réaliste de 300+ programmes
peut déjà dépasser 10ms à lui seul. Ce correctif réduit donc une
charge réelle, mais probablement pas la charge dominante. Deux
niveaux de vérification après déploiement : `wrangler tail` au
prochain passage du cron pour voir si les chaînes se rafraîchissent
enfin ; si le problème persiste, le parsing XML cumulé sur plusieurs
chaînes dans une seule invocation est le suspect suivant, et le plan
payant Workers (5$/mois) devient la réponse la plus directe plutôt
qu'une nouvelle optimisation de code.

## Journal persistant des exécutions cron (depuis 1.7.40)

Suite directe du problème de staleness — Cédric a demandé un vrai
moyen de déboguer, plutôt qu'un `wrangler tail` qu'il faut lancer et
regarder en direct pile au moment où le cron se déclenche. Le vrai
obstacle : un dépassement de temps CPU sur le plan gratuit Cloudflare
est un **arrêt forcé par la plateforme**, qui n'atteint jamais aucun
`catch`/`console.error` — quelle que soit la qualité de la
journalisation à l'intérieur du code tué. `console.error` ne peut
donc structurellement jamais révéler ce cas précis.

**`lib/cron-log.js`** — journal léger, adossé à KV (`EPGDOCTOR_USERS`,
déjà provisionné), construit autour d'une seule idée : `startCronRun()`
écrit un marqueur "démarré" en KV et l'**attend**, avant que le travail
lourd ne commence. `completeCronRun()`/`failCronRun()` complètent ce
même marqueur après. Si l'invocation est tuée en plein vol par la
plateforme, le premier marqueur est déjà écrit (une opération rapide),
mais le second n'arrive jamais — un run "démarré" (`started_at` réel)
sans "terminé" (`completed_at` null, `result` null) **est** le signal
de diagnostic recherché, pas une absence à interpréter indirectement.
Capé à 30 entrées (`MAX_LOG_ENTRIES`, ~10 jours d'historique à 2
runs/jour de rafraîchissement + le nettoyage quotidien de rétention).
Best-effort partout : une panne KV pendant l'écriture du journal
lui-même ne doit jamais faire échouer le cron qu'il essaie d'observer,
ni empêcher son propre travail.

**`GET /admin/cron-log`** (`routes/programs.js`) — réservée à la clé
maître, même convention que `/admin/db-stats` déjà existante. Retourne
`{ runs: [...] }`, plus récent en premier.

**`scheduled()`** (`src/index.js`) — restructuré autour d'un helper
partagé, `runScheduledWithLog()`, entourant les deux branches cron
(nettoyage de rétention à 03h00 UTC et rafraîchissement des chaînes)
de la même logique démarré/complété/échoué. La journalisation
existante (`console.error`/`console.log`, toujours utile en direct
via `wrangler tail`) reste inchangée, en plus de ce nouveau journal
persistant — les deux coexistent, l'un pour l'observation en direct,
l'autre pour la consultation après coup.

**Consultation après déploiement** :

```bash
curl -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/cron-log
```

Au prochain passage du cron, un run affichant un `started_at` réel
mais un `completed_at` toujours `null` confirmerait directement
l'hypothèse du dépassement de budget CPU déjà posée en 1.7.37 — sans
avoir besoin d'être connecté en direct au moment exact du
déclenchement.

**Cron relâché de 6h à 12h** (`wrangler.toml`, `0 */6 * * *` →
`0 */12 * * *`) — demande explicite de Cédric ("je pense que 12h est
suffisant comme periode"). Ne change rien au risque de dépassement
CPU par exécution individuelle (le plafond de 20 chaînes par run reste
identique) — réduit seulement le nombre total d'exécutions par jour,
de 4 à 2.

## Alerte email — couverture EPG future insuffisante (depuis 1.9.16)

Cédric : "je voudrais pouvoir etre alerté quand une EPG à moins d'une
journée de data dans le futur." Deux signaux bien distincts, à ne pas
confondre : `lastCheckedAt`/`isChannelStale` (client/channels.js)
mesure quand le flux a été **vérifié** pour la dernière fois ;
`latest_epg_date`/cette nouvelle alerte mesure jusqu'où **dans le
futur** le flux fournit vraiment des données de programmation. Une
chaîne vérifiée toutes les heures peut très bien être en train de
manquer de données futures si le fournisseur ne publie simplement pas
assez loin à l'avance — les deux problèmes sont indépendants.

**`lib/epg-runway-alert.js`** — `checkEpgRunwayAndAlert(env)`, appelée
depuis `scheduled()` juste après `refreshAllChannels()` (toutes les
heures). Réutilise `getLatestEpgDatesBatch` (`models/programs.js`,
déjà existante pour l'affichage "EPG disponible jusqu'au" du bandeau
latéral) — aucune nouvelle requête D1 coûteuse. Seuil : 24h
(`EPG_RUNWAY_ALERT_HOURS`), identique côté client
(`isEpgRunwayLow`, `client/channels.js`) — un seul chiffre, jamais
deux qui pourraient dériver silencieusement l'un de l'autre.

**Alerte sur transition d'état, pas sur chaque passage** — le vrai
risque d'un système naïf ("email si sous le seuil") est le spam :
une chaîne qui reste sous le seuil plusieurs jours enverrait un email
identique toutes les heures, ce qui apprendrait vite à ignorer la
boîte de réception. L'état de chaque chaîne (`low` / `ok`) est donc
persisté en KV (`EPGDOCTOR_USERS`, clé `epg_runway_alert_state` — même
namespace que `cron-log.js`/`sources.js`, pas de nouveau binding à
provisionner) et comparé au passage précédent : un seul email est
envoyé quand une chaîne franchit le seuil pour la première fois
(`ok`→`low`), et un email de récupération quand elle repasse au-dessus
(`low`→`ok`). Toutes les chaînes concernées à un instant donné sont
groupées dans un seul email, pas un envoi séparé par chaîne. Une
chaîne sans aucune donnée EPG du tout compte comme `low` — situation
strictement pire qu'"il en reste moins d'un jour", pas un cas séparé.

**`lib/email.js`** — envoi via le propre serveur SMTP de Cédric,
via [worker-mailer](https://github.com/zou-yu/worker-mailer) (client
SMTP construit spécifiquement pour Cloudflare Workers, s'appuyant sur
leur vrai support natif de sockets TCP sortantes,
[`cloudflare:sockets`](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/)).
Aucune infrastructure d'email n'existait nulle part dans ce projet
avant cette fonctionnalité — vérifié explicitement (recherche de
`nodemailer`/`sendgrid`/`mailgun`/`resend`/`webhook` dans tout `src/`)
avant de choisir une approche plutôt que d'en supposer une déjà en
place.

**Mise à jour 1.9.17 — SMTP plutôt qu'une API tierce.** Cédric :
"non ca n'a pas de sens d'utiliser resend.com j'ai mon serveur
d'emailing." La première version de cette fonctionnalité utilisait
Resend (API HTTP) ; remplacé par le vrai serveur SMTP de Cédric. Une
vraie affirmation obsolète, retrouvée plusieurs fois en cherchant le
sujet (y compris dans du contenu marketing récent d'API email
concurrentes) prétend que "Cloudflare Workers ne peuvent pas faire de
SMTP — isolats V8, pas de sockets TCP, un point c'est tout" — vérifié
contre la vraie documentation actuelle de `worker-mailer` avant
d'écrire quoi que ce soit plutôt que supposé : c'était vrai
historiquement, plus maintenant. Une vraie contrainte plateforme
réelle demeure, non contournable par du code : impossible de se
connecter sortant sur le port 25 depuis un Worker — seuls 587
(STARTTLS) et 465 (TLS implicite) fonctionnent.

**Étape manuelle requise avant que l'alerte puisse vraiment envoyer
quoi que ce soit** — rien ici ne peut créer le compte ou récupérer le
mot de passe à la place de Cédric :
1. Remplir `SMTP_HOST`, `SMTP_PORT` (587 ou 465 uniquement — jamais
   25), `SMTP_USERNAME`, `ALERT_EMAIL_TO` et `ALERT_EMAIL_FROM` dans
   `wrangler.toml` (`[vars]`, actuellement des valeurs placeholder
   `REPLACE-ME`)
2. Renseigner le mot de passe du compte SMTP, seule vraie donnée
   sensible de cette configuration :
   ```bash
   wrangler secret put SMTP_PASSWORD --config wrangler.toml
   ```

**Vraie limite de test à connaître** — `worker-mailer` importe
`cloudflare:sockets`, une vraie API qui n'existe que dans le vrai
runtime Workers, pas dans le harnais de test Node de ce projet
(`scripts/verify-*.mjs`, lancés via `node` en direct). `lib/email.js`
n'est donc jamais importé statiquement par `epg-runway-alert.js` —
`checkEpgRunwayAndAlert` accepte une vraie fonction d'envoi injectable
en second argument, avec import dynamique paresseux de `lib/email.js`
uniquement quand aucune n'est fournie (donc jamais dans les tests, qui
injectent toujours une vraie fonction factice ; toujours en vraie
production, où `index.js` n'injecte rien). Toute la vraie logique de
déduplication/transition d'état reste testée à 100 % ; le vrai envoi
SMTP lui-même ne peut être vérifié que par un vrai déploiement — même
catégorie de limite déjà acceptée ailleurs dans ce projet pour tout ce
qui a vraiment besoin d'un vrai navigateur ou d'un vrai runtime
Workers pour se comporter correctement.

**Isolation des pannes** — un échec de l'alerte (le plus probable en
pratique tant que l'étape ci-dessus n'est pas faite : configuration
SMTP incomplète) ne doit jamais faire apparaître le `channel-refresh`
lui-même comme échoué dans `GET /admin/cron-log`, puisque le vrai
rafraîchissement des chaînes a très bien pu réussir juste avant.
`runChannelRefreshAndEpgRunwayCheck` (`index.js`) enveloppe donc
l'appel à `checkEpgRunwayAndAlert` dans son propre `try/catch`,
séparé de celui de `runScheduledWithLog` — une erreur ici est
loggée (`console.error`, visible via `wrangler tail`) sans jamais
remonter plus haut.

**Indicateur visuel dans l'app** — la cellule "EPG disponible
jusqu'au" de chaque ligne du bandeau latéral (`channel-row-epg-max`,
déjà existante depuis 1.9.0) passe en rouge/gras
(`.epg-low-runway`) avec une info-bulle explicative dès qu'une chaîne
est sous le même seuil de 24h — aucune requête D1 supplémentaire non
plus, c'est le même appel batch déjà en place qui alimente les deux
usages (texte + indicateur visuel) à partir de la même réponse.

**Mise à jour 1.9.19 — abonnement par utilisateur, par chaîne.**
Cédric : "cette fonction doit etre attachée aussi aux user, l'idée
c'est d'activer par user par chaine accessibles pour lui, si il
recoit un email ou pas." Additif, pas un remplacement — l'email
global (`ALERT_EMAIL_TO`) continue d'être envoyé exactement comme
avant à chaque transition. En plus de ça, chaque utilisateur actif
avec une adresse email renseignée et au moins une chaîne en opt-in
reçoit désormais son propre email personnalisé, ne listant que les
chaînes qui le concernent vraiment.

**`epgAlertChannelIds`** (`models/users.js`) — un vrai tableau de
`channel_id` que l'utilisateur a explicitement choisi de suivre,
distinct de `channelIds` (ses chaînes *visibles*). Défaut délibérément
**fermé** (`[]`), à l'inverse de `channelIds`/`canAddChannels` qui
défaultent ouverts — une narrowing silencieuse d'accès sur un déploi
de routine serait le pire risque pour ceux-là, alors qu'inscrire
quelqu'un à des emails non désirés serait le pire risque ici. Les deux
champs sont réellement indépendants : `epg-runway-alert.js` calcule
l'intersection réelle entre `channelIds` (accès) et
`epgAlertChannelIds` (opt-in) avant de construire quoi que ce soit —
ce champ seul ne peut donc jamais faire fuiter la visibilité d'une
chaîne à laquelle l'utilisateur n'aurait autrement pas accès, même par
erreur de configuration.

**UI** (`client/users.js`, panneau d'accès de chaque utilisateur) —
un second panneau de cases à cocher, sous celui d'accès existant,
listant uniquement les chaînes déjà accessibles pour cet utilisateur
(recalculé à partir de son vrai `channelIds` *sauvegardé*, pas d'un
état en cours d'édition dans le panneau au-dessus — les deux panneaux
restent volontairement indépendants, avec leur propre bouton
Enregistrer chacun, plutôt que de recalculer la liste en direct à
chaque case cochée).

**Best-effort par utilisateur** — un utilisateur sans email, sans
opt-in, ou dont l'envoi échoue individuellement (adresse invalide,
etc.) ne bloque jamais les autres — même posture que la boucle
`refreshAllChannels` elle-même vis-à-vis d'une chaîne cassée.

## Synchro des ad breaks OKAST (depuis 1.10.24)

OKAST expose `GET /okast/analytics/fast_channel/{uuid}/all_adbreak_played` (`date`, `start_time` UTC,
`duration_s`, `name`) : une ligne par coupure de la **grille de diffusion** (le programmé, pas
l'audience). Les lignes ont la forme du rapport CSV « ad_break_scte_report » et vont dans la même
table `ad_load_breaks`, donc dans tout ce qui en dérive (Ad Load, croisement EPG, fill rate).

- **Réglage par chaîne** : champ `okastFastChannelUuid` de la source (onglet Check, admins ;
  `PATCH /sources/:id` avec `okast_fast_channel_uuid`, un uuid ou vide pour retirer). C'est l'uuid de la
  chaîne FAST dans l'API OKAST, pas `channel_uuid` de cette appli.
- **Clé API par chaîne** (elles dépendent de plateformes OKAST différentes) : `PATCH /sources/:id` avec
  `okast_api_key` (8 caractères au moins, sans espace ; `null` pour retirer). Stockée dans le KV sous
  `okast_key:<id>`, **jamais** dans la fiche de la source ni dans `GET /sources`, qui n'expose que
  l'indicateur `okastApiKeySet` ; supprimée avec la chaîne. Envoyée en en-tête `okast-api-authorization`.
  Repli : secret `OKAST_API_KEY` du Worker pour une chaîne sans clé propre. Variable facultative
  `OKAST_API_BASE` (`https://api.okast.tv` par défaut) pour les tests.
- **Quand** : cron `0 4 * * *`, juste après l'actualisation (même `waitUntil`, le journal des crons
  est réécrit en entier), entrée `okast-adbreaks-sync` dans `GET /admin/cron-log` ; à la demande avec
  `POST /channel-ad-load-okast-sync` `{channel_id}` (bouton de l'onglet Ads).
- **Fenêtre** : 3 jours en arrière, 30 en avant. L'API accepte 31 jours au plus et `end_date` au plus
  aujourd'hui + 30 : la période est découpée en fenêtres qui se chevauchent d'un jour (une coupure à
  cheval sur une jointure resterait sinon dans aucune).
- **Écriture** : upsert sur `(channel_id, break_start)` ; `stable_id` et le nombre d'avails d'un import
  CSV sont conservés. Le passé n'est jamais supprimé ; une coupure **future** absente de la grille
  est retirée (sauf le dernier jour, où l'API écarte les coupures à cheval sur la borne). Une
  erreur de lecture n'écrit ni ne supprime rien pour la chaîne.
- **Pas d'identifiant de coupure** dans la réponse : `okast_break_id` reste vide.
- **Slack** : `okast.adbreaks_sync_failed` / `okast.adbreaks_sync_recovered`, sur changement d'état.
- Test : `scripts/verify-okast-adbreaks.mjs`.

## Notifications Slack (depuis 1.10.19)

Cédric, 2026-10-23 : brief d'intégration `es-slack`, puis « fais les 4 premiers, le 10, puis le 5 ».
`es-slack` est le seul Worker qui parle à Slack : il choisit le canal selon `source` (ici
`epgdoctor` → **#europa-epgdoctor**) et met le message en forme. Ce Worker l'appelle par une liaison
de service (`[[services]] binding = "SLACK"`, `wrangler.toml`). **Aucun jeton, webhook ou secret
Slack ne doit jamais être ajouté ici.** Version utilisateur de cette section : page `/help`, §14.

### Principes (valables pour tout nouveau message)

- **`lib/slack.js`** : `notifySlack(env, event)` (délai 2 s, jamais d'exception, pas de nouvelle
  tentative, sans effet si le binding `SLACK` est absent — le code peut donc être livré avant
  l'activation) et une petite fonction par message (`slackRunwayLow`, `slackStreamDown`…). Ajouter un
  message = une fonction dans ce fichier + un appel.
- **Un message par incident** : on n'alerte que sur un *changement d'état*, l'état précédent étant
  gardé dans le KV `EPGDOCTOR_USERS`. Le retour à la normale part dans le même fil
  (`threadKey`), `dedupeKey` protège contre un double envoi.
- **Jamais de secret** dans un message : ni jeton, ni e-mail, ni URL de source, ni trace brute
  (les messages d'erreur sont tronqués à 300 caractères).
- **Depuis une requête** : `slackLater(ctx, promise)` (`ctx.waitUntil`), jamais attendu sur le
  chemin critique. **Depuis un cron** : attendu, mais protégé (une erreur ne remonte jamais).

### Messages et fils

| Message | Niveau | Déclencheur | Fil (`threadKey`) | Où dans le code |
|---|---|---|---|---|
| `channel.runway_low` / `channel.runway_recovered` | warning / success | chaîne sous / de nouveau au-dessus de 24 h d'EPG à venir | `epg-runway` | `lib/epg-runway-alert.js`, envoyé avant l'e-mail |
| `fetch.failed` / `fetch.recovered` | error / success | source EPG en échec 2 actualisations de suite (`FETCH_FAILED_THRESHOLD`) / reprise | `epg-fetch` | `notifyRefreshFailures`, appelé par `runScheduledWithLog` ; état KV `slack_fetch_failures_state` |
| `cron.failed` | error | tâche planifiée plantée | — | `runScheduledWithLog` |
| `cron.stuck` | error | « démarrée » sans « terminée » depuis > 1 h | `cron-health` | `lib/watchdog.js` |
| `channel.stale` / `channel.stale_recovered` | warning / success | `lastCheckedAt` > 36 h (ou absent) / de nouveau récent | `channel-stale` | `lib/watchdog.js` |
| `d1.size_high` / `d1.size_ok` | warning (70 %), error (90 %) / success | taille D1 (`meta.size_after`) vs `D1_LIMIT_MB` | `d1-size` | `lib/watchdog.js` |
| `stream.down` / `stream.recovered` | error / success | sonde : 2 échecs de suite / rétablissement | `stream-health` | `lib/stream-probe.js` ; état KV `slack_stream_probe_state` |
| `okast.adbreaks_sync_failed` / `okast.adbreaks_sync_recovered` | warning / success | synchro des ad breaks OKAST en échec pour une chaîne / de nouveau bonne | `okast-adbreaks-sync` | `lib/okast-adbreaks.js` ; état KV `slack_okast_sync_state` |
| `auth.login` | info | connexion par e-mail + mot de passe réussie (et premier accès après choix du mot de passe) ; pas pour un échec, ni pour la connexion par clé | — | `routes/auth.js` (`slackLogin`) |
| `auth.impersonation` | warning | « Se connecter en tant que » | `audit-access` | `routes/auth.js` |
| `user.created`, `user.deleted`, `user.admin_granted`, `user.admin_revoked`, `user.deactivated`, `user.reactivated`, `user.token_regenerated` | info / warning | `POST` / `PATCH` / `DELETE /admin/users` (un message par changement réel) | `audit-access` | `routes/users.js` |
| `digest.daily` | info / warning | cron horaire, à l'heure UTC `DIGEST_UTC_HOUR` ; **rien d'envoyé** sans point ouvert ni session Stream sur 24 h | — | `lib/digest.js` |

### Déclencheurs (`wrangler.toml`)

- `0 3 * * *` nettoyage, `0 4 * * *` actualisation + contrôle de couverture EPG (inchangés).
- `30 * * * *` **surveillance horaire** (`lib/watchdog.js`) : tâches bloquées, chaînes non
  actualisées, taille D1 ; lance aussi le résumé quotidien à l'heure choisie. Elle n'écrit pas dans
  `GET /admin/cron-log` (30 entrées au plus, le journal serait noyé en une journée).
- `*/5 * * * *` **sonde de flux** (`lib/stream-probe.js`) : pour chaque chaîne avec `playerUrl`
  (12 au plus), lecture de la playlist maître puis de la rendition la plus légère, relecture un peu
  plus d'un segment plus tard (même URL = même session SSAI) ; le numéro de séquence ou le dernier
  segment doit avoir changé. **Aucun segment n'est téléchargé** : une session SSAI neuve n'a pas encore
  ses segments publiés (piège déjà rencontré en 1.10.10). Chaque lecture de la playlist maître ouvre une
  session chez Broadpeak (~12 par heure et par chaîne).

### Variables (`[vars]`)

| Variable | Défaut | Rôle |
|---|---|---|
| `D1_LIMIT_MB` | `500` | limite pour l'alerte de taille ; `10000` sur le plan payant |
| `DIGEST_UTC_HOUR` | `6` | heure UTC du résumé (8 h 30 Paris l'été, 7 h 30 l'hiver) |
| `STREAM_PROBE_ENABLED` | `1` | `"0"` désactive la sonde |
| `OKAST_API_KEY` (secret, facultatif) | — | clé OKAST **de repli** pour une chaîne sans clé propre (Europa Specials) : `wrangler secret put OKAST_API_KEY --config wrangler.toml` |
| `SLACK_NOTIFY_SECRET` (secret, facultatif) | — | à poser seulement si `es-slack` exige `NOTIFY_SECRET` : `wrangler secret put SLACK_NOTIFY_SECRET --config wrangler.toml` |

### Tester

1. Déployer avec le binding. 2. Provoquer un message : par exemple mettre temporairement
`EPG_RUNWAY_ALERT_HOURS` à `10000` et déclencher le cron de 04:00 UTC depuis le tableau de bord
Cloudflare. 3. Un second passage avec le même état ne doit rien renvoyer. 4. Sans binding, l'application
doit continuer de fonctionner (ligne `notifySlack failed` dans `wrangler tail`).
Tests automatiques : `scripts/verify-slack-notifications.mjs`, `verify-slack-watchdog.mjs`,
`verify-slack-digest.mjs`, `verify-stream-probe.mjs`, `verify-slack-docs.mjs` (la documentation cite chaque message).

### Non couvert

Qualité des chaînes (pas de seuil défini), coupure sans marqueur SCTE, taux de remplissage
publicitaire, intégration `es-adserving` en échec, panne de Slack lui-même.

## API REST partenaire — `/v1/api/*` (depuis 1.7.41)

Première surface API pensée pour un consommateur externe (pas
l'app elle-même, ni un des autres Workers de Cédric) — avec un
serveur MCP prévu par-dessus dans un second temps, sur un système de
jetons volontairement dissocié.

**Mise à jour 1.8.18 — `channel_uuid` accepté partout.** Cédric :
"je veux modifier l'api pour que cela soit basé sur l'uuid, sa
persistance est garantie." Toute route `channels/*` (y compris
`/channels/context`) accepte désormais `channel_id` **ou**
`channel_uuid` — résolu server-side vers le vrai `channel_id` avant
toute requête D1 (`resolveChannelId`, `models/sources.js`, partagée
avec les routes admin de `content-iab-tags` où ce motif est apparu en
premier, 1.8.14). `channel_id` reste pleinement fonctionnel et
inchangé — le spec de l'Ad Server l'exige explicitement, ce contrat
n'est pas rouvert. `GET /channels` expose désormais les deux
identifiants pour chaque chaîne. Un `channel_uuid` inconnu renvoie un
vrai `404`/`CHANNEL_NOT_FOUND` (comme un `channel_id` inconnu),
distinct d'un `400` pour paramètres manquants — via un `errorCode`
structuré maintenant retourné par `resolveChannelId` en plus du
message texte.

**Mécanisme recopié sur celui d'es-adserving**, analysé via un export
Postman + scripts de régression de sa v6.7.8 (pas le code source
complet, mais suffisamment pour reconstituer sa structure par les
assertions de ses propres tests) :

- Un compte porte une entitlement MCP optionnelle ; des clés
  individuelles sous ce compte ont chacune leurs propres modes
  d'accès (`mcp`/`api`) et leurs propres scopes nommés. Les scopes
  effectifs sont l'intersection clé × compte.
- **MCP rejette les clés API-only, REST rejette les clés MCP-only** —
  la dissociation vit dans des modes indépendants par clé, sur une
  infrastructure de credentials partagée, pas deux systèmes de
  stockage séparés. C'est le vrai sens de "tokens dissociés" ici :
  chaque canal est indépendamment activable/désactivable par clé.
- Secrets hashés (SHA-256), jamais stockés en clair, affichés une
  seule fois à la création — même convention que Stripe, GitHub, et
  es-adserving lui-même.
- Audit unifié MCP+REST, une colonne `access_channel` distingue les
  deux, rétention stricte 48h, jamais le header d'autorisation brut
  persisté.

**`models/api-keys.js`** — namespace KV totalement distinct des
tokens utilisateur internes (`models/users.js`), préfixe de token
`epgd_api_` immédiatement reconnaissable. `KNOWN_SCOPES` centralise
le catalogue des scopes reconnus (`channels:read`, `channels:write`
pour l'instant — étendre à un nouveau widget, c'est une entrée de
plus ici, pas une chasse aux chaînes de scope éparpillées dans le
code). `KNOWN_ACCESS_MODES` ne contient que `'api'` pour l'instant —
`'mcp'` y sera ajouté le jour où le serveur MCP existera réellement,
pas avant (rien ne pourrait le consommer). Une clé sans le mode
requis pour une route donnée ne peut jamais authentifier dessus,
quel que soit son scope par ailleurs.

**`models/access-audit.js`** + **`migrations/0008_access_audit_log.sql`**
— table D1 dédiée, une ligne par appel `/v1/api/*` (`key_id`,
`key_label`, `access_channel`, `method`, `endpoint`, `status_code`,
`created_at` — jamais la clé elle-même ni le header brut). Rétention
48h, nettoyée par `cleanupOldAccessAudit()`, **rattachée au cron
quotidien existant (03h00 UTC) plutôt qu'un troisième déclencheur
toutes les 5 minutes** comme le fait es-adserving pour la même
politique — écart délibéré : sur le plan gratuit Cloudflare, un
déclencheur supplémentaire fréquent irait à contre-courant direct du
travail de réduction CPU du cron (1.7.37, 1.7.40). Conséquence
acceptée : une ligne peut rester visible jusqu'à ~72h avant
suppression plutôt qu'une fenêtre stricte de 48h.

**Mise à jour 1.8.27 — champs ETag/304.** Cédric, sur un vrai cas
concret : "l'adserver appelle et recois des 304, pourquoi?" ... "je
n'i pas ces infos. tu devrais ameliorer notre section de log afin
d'avoir acces a tout cela." Quatre colonnes supplémentaires
(`query_string`, `if_none_match`, `etag`, `result_count`, migration
`0015`, toutes nullables) — comparer `if_none_match` (ce que le
client a envoyé) et `etag` (ce que le serveur a calculé pour cette
requête précise) directement dans le journal répond à "le contenu
a-t-il vraiment changé, ou le calcul est-il en cause" sans avoir
besoin que le partenaire reproduise quoi que ce soit. `etag` et
`result_count` sont lus depuis les headers de la RÉPONSE
(`X-Result-Count` ajouté à `/channels/context`), pas passés en
paramètre par le handler — aucune signature à changer pour qu'un
futur endpoint en profite aussi.

**Mise à jour 1.8.29 — l'affichage lui-même, oublié en 1.8.27.**
Cédric : "tu n'as pas modifié, comme demandé, la gestion des logs
dans la section MCP & REST API Access Audit. tjrs trop peu
d'informations." 1.8.27 avait étendu le modèle et la migration, mais
jamais le vrai tableau affiché dans l'onglet "API & MCP"
(`loadAccessAudit`) — les nouvelles données existaient déjà côté API,
invisibles à l'écran. Première tentative : quatre colonnes
supplémentaires, tronquées. Retour immédiat de Cédric — "pas
terrible... tronquee... inutile" — voir 1.8.30 juste en dessous pour
l'approche finalement retenue.

**Mise à jour 1.8.30 — clic pour déplier, pas plus de colonnes.**
"je dois pouvoir cliquer sur une ligne et avoir un affichage de tous
les parametres en entree et la reponse, inutile de charger la vue
avec plus de cologne." Tableau compact d'origine (6 colonnes +
chevron) — chaque ligne cliquable déplie une ligne de détail en
dessous (`colspan` pleine largeur) avec les 4 champs de 1.8.27
affichés **en entier**, jamais tronqués : Requête (Méthode, Endpoint,
Params, If-None-Match) et Réponse (Statut, ETag, Résultats). Même
comparaison visuelle `if_none_match === etag` sur un vrai `304`
(surlignage vert), reprise dans le panneau déplié.

**`routes/v1-api.js`** — trois premiers endpoints, chacun vérifiant
son propre scope avant toute autre chose :
- `GET /v1/api/channels` (`channels:read`) — chaînes mémorisées avec
  un `channel_id` réel. Champs volontairement restreints : jamais
  l'URL du flux XML source (détail opérationnel interne) ni l'id KV
  interne — `channel_id` est l'identifiant public partout dans cette
  API, même convention que toutes les routes internes qui l'utilisent
  déjà comme clé de requête.
- `GET /v1/api/channels/programs?channel_id=&since=&until=`
  (`channels:read`) — grille EPG, plage bornée à 31 jours pour éviter
  un balayage D1 non borné.
- `POST /v1/api/channels/refresh` (`channels:write`) — relance un
  check `lean: true` (voir 1.7.37) sur une chaîne déjà mémorisée.

Enveloppe de réponse `{data: {...}, meta: {...}}`, même convention
que l'API réelle d'es-adserving (déjà consommée côté client par
`lib/adserving-api.js`, voir la section Ad Server plus haut).

**`routes/api-keys.js`** — `/admin/api-keys/*` (créer, lister,
révoquer, supprimer) + `GET /admin/api-keys/audit` (filtrable par
canal via `?channel=api` ou `?channel=mcp`). Réservé à la clé maître,
même convention que `/admin/db-stats`, `/admin/cron-log`.

**Interface admin** — deux nouvelles cartes dans l'onglet
"Utilisateurs" existant (pas de nouvel onglet de navigation, ni de
sous-onglets comme le fait es-adserving — aucune sous-navigation
n'existe ailleurs dans cette app à laquelle s'arrimer, donc le motif
de cartes empilées déjà établi partout ailleurs a été suivi à la
place) :
**Interface admin** (depuis 1.8.0, sur un onglet de navigation dédié
"API & MCP" — voir la section suivante pour le détail de cette
séparation) :
- **"Clés d'accès (Access Keys)"** — création avec sélection de
  scopes par cases à cocher, liste avec préfixe de token
  (`epgd_api_ab12…`, jamais le token complet), révocation,
  suppression. Le vrai token n'est montré qu'une seule fois, via
  `showApiKeyModal()` (`client/utils.js`) — même garantie "affiché
  une fois, jamais récupérable ensuite" que le serveur applique déjà
  lui-même.
- **"MCP & REST API Access Audit"** — vue lecture seule, filtre par
  canal déjà câblé pour `mcp` bien qu'aucune ligne n'existe encore
  sous ce canal.

**Pagination et filtres statut/endpoint** (depuis 1.9.1) — Cédric,
sur une capture d'écran de production : "il faudrait ajouter les
outils de pagination et filtre dans l'onglet api & mcp, pour les
logs." `listAccessAudit` (`models/access-audit.js`) accepte
désormais `status` ('success'/'error'), `endpointSearch` (recherche
texte, `LIKE`) et `before` (curseur de pagination, un `created_at`),
en plus du filtre canal déjà existant. Pagination par curseur —
jamais un `OFFSET` SQL brut, qui peut sauter ou répéter des lignes
sur une table alimentée en continu (rétention 48h) si de nouvelles
entrées arrivent entre deux pages ; un curseur sur `created_at`
lui-même ne le peut pas. La requête demande toujours une ligne de
plus que la limite réelle pour savoir s'il existe une vraie page
suivante (`has_more`), sans second `COUNT()`. Côté client
(`client/api-mcp.js`) : boutons Précédent/Suivant avec une pile de
curseurs (`auditCursorStack`) — "Suivant" empile le `created_at` de
la dernière ligne affichée, "Précédent" dépile, aucune vraie requête
"after" séparée n'est nécessaire. Tout changement de filtre
réinitialise à la page 1 — mélanger un ancien curseur avec un nouveau
filtre produirait silencieusement une page incohérente. Recherche par
endpoint avec anti-rebond (`debounce`, 400ms, déjà présent dans
`utils.js`) pour ne pas spammer l'endpoint à chaque frappe.

**Mise à jour 1.9.81 — modifier les scopes d'une clé existante sans
changer son token.** Cédric, 2026-09-27, en creusant l'analyse de
monétisation Spica : la clé API du connecteur MCP "EPG_doc" n'avait pas
`monetization:read`, bloquant deux outils MCP. Jusqu'ici, la seule
option pour ajouter un scope manquant était de supprimer/recréer la
clé — ce qui génère un nouveau token et casse tout connecteur déjà
configuré avec l'ancien. Nouveau `PATCH /admin/api-keys/:id/scopes`
(`updateApiKeyScopes`, `models/api-keys.js`) : réécrit `scopes` EN
PLACE sur l'enregistrement existant — `tokenHash` et l'index inverse
`apikeytoken:<hash>` restent strictement identiques, donc le token
déjà en circulation continue d'authentifier exactement comme avant,
avec le scope en plus. Distinct de `POST` (nouvelle clé/nouveau token)
et `DELETE` (suppression) ; `accessModes` volontairement non touché ici,
la lacune réelle ne concernait que les scopes. Côté interface, chaque
ligne de clé a maintenant un bouton "Modifier les scopes"
(`showEditScopesModal`, `client/utils.js`) qui pré-coche les scopes déjà
accordés — jamais une ardoise vierge — avant d'envoyer le PATCH.

**Mise à jour 1.9.82 — la Vue hebdomadaire signale quand la semaine
affichée diffère de celle qui a de vrais programmes.** Cédric,
2026-09-28, chaîne "Viaggi & Sapori" : la Frise montrait des programmes
réels, la Vue hebdomadaire juste en dessous affichait une grille
entièrement vide, lu comme « encore un bug de la gestion des
programmes ». Vérifié sur données réelles : `buildHeatmap`
(`lib/heatmap.js`) agrège correctement ce qu'on lui donne — la semaine
affichée était réellement vide en base, aucun bug d'agrégation. La
vraie cause : la Frise (`timeline.js`) se cale sur les vrais programmes
trouvés par le dernier check (qui peuvent être à plusieurs jours dans
le futur pour une chaîne tout juste ajoutée), tandis que la Vue
hebdomadaire (`heatmap.js`) revenait toujours à la semaine calendaire
réelle en cours — les deux panneaux du même onglet pouvaient donc
regarder deux semaines différentes sans que rien ne le signale.
Désormais, quand la semaine affichée est entièrement vide, la Vue
hebdomadaire interroge `GET /channel-latest-epg-date` (la même route
qui alimente déjà le « EPG disponible jusqu'au » du cartouche —
`getLatestEpgDate`, `models/programs.js`, aucune nouvelle requête D1)
et, si la couverture EPG réelle tombe sur une autre semaine, affiche
un message avec la date exacte et un bouton « Aller à cette semaine »
qui y bascule la grille directement. Jamais de saut automatique.

## Extension des scopes, documentation auto-générée, menu dédié (depuis 1.8.0)

Suite directe de 1.7.41, complétant le chantier API/MCP en trois
volets.

**Quatre nouveaux endpoints**, chacun réutilisant les fonctions déjà
construites pour les routes internes, sans dupliquer la moindre
logique métier :
- `GET /v1/api/channels/quality` (`quality:read`) — ADN (`buildDna`,
  exactement comme `/channel-dna`)
- `GET /v1/api/channels/heatmap` (`quality:read`) — vue hebdomadaire
  (`buildHeatmap`, exactement comme `/channel-heatmap`)
- `GET /v1/api/channels/ad-load` (`ad-load:read`) — stats Ad Load
  (`buildAdLoadResponsePayload`, exportée depuis `routes/adload.js`
  spécifiquement pour cette réutilisation ; `epg_daily` volontairement
  omis — ce champ sert le widget de croisement EPG × Ad Load
  spécifiquement, pas un concept général de "charge publicitaire")
- `GET /v1/api/channels/ad-fill-rate` (`ad-load:read`) — taux de
  remplissage, même dégradation best-effort que la route interne
  (Ad Server injoignable → heatmap réelle tout en `NO_REQUEST`, avec
  `ad_serving_warning`)

**Documentation auto-générée** (`lib/api-docs.js`) — une seule source
de vérité, le catalogue `API_ENDPOINTS` (7 endpoints avec leurs
scopes, paramètres, et exemples de réponse), alimente à la fois :
- La **spec OpenAPI 3.0** (`buildOpenApiSpec(version)`)
- Une **page HTML autonome** (`buildApiDocsHtml(version)`) — aucune
  dépendance CDN, recherche intégrée côté client, scope requis
  affiché par opération, même standard de qualité que la
  documentation de référence d'es-adserving
- La **collection Postman** (`lib/postman-export.js`,
  `buildPostmanExports(spec)`) — générée **depuis la spec OpenAPI**
  elle-même, jamais écrite à la main, ne peut donc jamais dériver de
  la vraie surface de l'API

Trois scripts génèrent les artefacts committés à la racine du
projet :

```bash
node scripts/generate-openapi.mjs    # -> openapi.json
node scripts/generate-api-docs.mjs   # -> api-docs.html
node scripts/generate-postman.mjs    # lit openapi.json -> postman_collection.json + postman_environment.json
```

À relancer (dans cet ordre — `generate-postman.mjs` lit le fichier
`openapi.json` généré par la première commande) après toute
modification du catalogue `API_ENDPOINTS`. Mais **les trois routes de
service ne dépendent jamais de ces fichiers générés** :
`GET /v1/api/openapi.json`, `GET /v1/api/docs`, et
`GET /v1/api/postman.json` appellent `buildOpenApiSpec`/
`buildApiDocsHtml`/`buildPostmanExports` **en direct à chaque
requête** — elles reflètent toujours la version réellement déployée,
jamais un artefact figé. Les trois sont **publiques**, déclarées
avant la vérification de clé API dans `index.js` — un partenaire
potentiel doit pouvoir lire la doc et récupérer la collection Postman
avant même d'avoir une clé.

**Menu "API & MCP" dédié** — un vrai onglet de navigation séparé
(`markup/tab-api-mcp.js`, `client/api-mcp.js`), distinct de l'onglet
"Users" existant. Une première itération gardait ce contenu comme des
cartes empilées dans l'onglet Users — retour explicite de Cédric que
ça ne ressemblait pas assez aux écrans de référence d'es-adserving
(son propre onglet de navigation renommé "MCP & API"). Corrigé, avec
deux vraies améliorations au passage, pas juste un déplacement :
- **Sélecteur de mode d'accès réel et visible** dans le formulaire de
  création — case "REST API" cochée par défaut, case "MCP (bientôt)"
  visiblement désactivée avec infobulle explicative, plutôt que
  `access_modes: ['api']` codé en dur côté client sans aucun contrôle
  à l'écran pour en témoigner
- **Section "API Reference"** avec liens directs vers la doc HTML, la
  spec OpenAPI, et la collection Postman — la doc existait déjà côté
  serveur mais n'était reliée nulle part depuis l'interface

## `GET /v1/api/channels/context` — préchargement Ad Server V7 (depuis 1.8.13)

Réponse au spec `V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md` (équipe Ad
Server, 2026-08-25) — un snapshot complet et autoritatif (programmes +
coupures + tags IAB) qu'un décision process externe précharge à
l'avance, jamais appelé pendant une requête VAST en direct. Deux
questions bloquantes explicitement posées par le spec (§10) ont été
tranchées avec Cédric avant toute implémentation, plus une troisième
trouvée en creusant, jamais anticipée par le spec lui-même.

**Identité persistante des programmes**
(`migrations/0012_program_identities.sql`,
`models/program-identities.js`) — Cédric : "on construit un
identifiant interne (UUID + correspondance floue titre/horaire) sans
attendre". Une nouvelle table dédiée, jamais un changement du
comportement insert-only de `programs` (délibéré depuis
`migrations/0001`, nécessaire à la détection de changements). Deux
chemins de correspondance : exact par `uid` source quand la couverture
d'identité du flux le permet (`id_scheme` exploitable), sinon flou par
titre + tolérance horaire de 3h — un premier passage non calibré,
documenté comme tel dans le code, pas une valeur validée contre de
vraies données de correction. Gère les collisions correctement : deux
candidats proches dans un même batch (deux rediffusions rapprochées du
même titre, par exemple) ne captent jamais la même identité. Câblée
une seule fois, dans `runCheckAndPersist` (`routes/doctor.js`), donc
couverte automatiquement par le cron, l'outil MCP `refresh_channel`,
et la route REST `channels/refresh` sans câblage séparé nulle part.

**Mise à jour 1.9.36 — un titre qui varie ne doit plus créer une
identité en double.** Cédric, en réaction à un vrai nettoyage de
doublons qui a renvoyé "0 deleted" malgré des doublons visibles :
investigué en profondeur plutôt que supposé. Le flux de Canal 32 peut
rapporter le même créneau exact avec un titre différent d'un check à
l'autre (titre et sous-titre littéralement inversés entre deux
entrées, confirmé directement dans le JSON déjà partagé) — l'exigence
d'un titre exactement identique pour le rapprochement flou faisait
qu'un simple changement de titre créait une nouvelle identité à
chaque fois, même avec un horaire strictement inchangé. Vérifié
empiriquement avant conclusion : deux checks séparés, mêmes horaires
exacts, titre différent → deux identités distinctes, jamais
reconnues comme le même programme.

Nouveau chemin de correspondance, essayé avant le flou par titre :
horaires de début **et** de fin strictement identiques à une identité
déjà connue → réutilise cette identité, quel que soit le titre. Deux
programmes réellement différents partageant exactement les mêmes
horaires sur une même chaîne linéaire n'est en pratique jamais
réaliste — un signal bien plus sûr que l'exigence d'un titre
identique. Nécessite une nouvelle colonne
`last_seen_end_at` (migration `0016` — `last_seen_start_at` seul
existait jusqu'ici), sans re-remplissage rétroactif pour les
identités déjà existantes, même posture déjà établie pour
`program_id` lui-même en 0012. Cédric : "base la déduplication sur les
horaires seuls" — même clé (horaires seuls, sans le titre) appliquée
aussi à `insertPrograms` et `deleteDuplicatePrograms`.

Point honnête : les identités déjà créées en double avant ce correctif
restent distinctes en base — seuls les checks à venir bénéficient de
la reconnaissance corrigée.

**Mise à jour 1.9.37 — pourquoi ce nettoyage restait bloqué à 0.**
Cédric, après avoir relancé `/admin/cleanup-duplicate-programs` (déjà
corrigé pour ne plus exiger un titre identique) : "tjrs deleted 0."
Diagnostic précis plutôt qu'un troisième correctif à l'aveugle :
`deleteDuplicatePrograms` cible délibérément les doublons écrits au
sein d'un **même** check (`checked_at` reste dans sa propre clé de
regroupement, par design). Si les lignes visibles dans le JSON
partagé n'avaient en réalité jamais le même `checked_at` entre elles
— c'est-à-dire qu'il s'agissait de vraies vérifications séparées dans
le temps, jamais d'un seul lot — ce nettoyage ne pouvait
structurellement jamais les trouver, quelle que soit sa clé.

**`GET /admin/diagnose-duplicate-programs`** (nouveau,
`routes/programs.js` / `diagnoseDuplicatePrograms` dans
`models/programs.js`) — réservé à la clé maître, purement en lecture
(ne supprime jamais rien). Pour chaque vrai créneau
(`channel_id`/`start_at`/`end_at`) qui compte plus d'une ligne,
affiche le nombre total de lignes, le nombre de `checked_at` distincts
et le nombre de `program_id` distincts parmi elles — confirme
directement si ce sont de vrais doublons du même check (`checked_at`
identique, la vraie cible du nettoyage existant) ou de vraies
vérifications séparées jamais fusionnées pour une autre raison
(probablement le bug d'identité déjà corrigé en 1.9.36, mais jamais
appliqué rétroactivement aux lignes déjà écrites).

**Déclenchement** :

```bash
curl -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/diagnose-duplicate-programs
```

**Mise à jour — paramètre `channel_id` optionnel.** Cédric, revue de
code globale demandée le 2026-09-08 (rapidité/sécurité/propreté) : le
`GROUP BY` de cet endpoint tournait sans aucune clause `WHERE`, sur
toute la table `programs` — la même vraie forme de requête qui avait
déjà heurté le plafond mémoire de D1 ailleurs dans ce fichier
(`SQLITE_NOMEM`, voir `collapseRedundantProgramSnapshots`). L'appelant
enveloppe déjà cette requête dans un vrai `try/catch` (pas de vrai
crash possible), mais un `channel_id` optionnel réduit maintenant
directement le volume à vraiment regrouper, plutôt que de seulement
mieux gérer l'échec après coup — même précédent déjà établi par
`diagnoseChannelIdentityCoverage` juste en dessous.

```bash
curl -H "Authorization: Bearer <DOCTOR_KEY>" "https://es-epgdoctor.cedric-monnier.workers.dev/admin/diagnose-duplicate-programs?channel_id=CANAL32"
```

**Mise à jour 1.9.38 — le vrai diagnostic ci-dessus, utilisé.** Cédric
a relancé le diagnostic : chaîne "Ina 70", 133 lignes par créneau,
mais un seul `program_id` distinct parmi elles. Le système d'identité
fonctionnait déjà correctement — 133 vérifications séparées avaient
simplement chacune réécrit une ligne complète pour un créneau où
strictement rien n'avait jamais changé. La lecture ignore déjà
logiquement ces répétitions (elle ne retient que la version la plus
fraîche par identité), mais doit d'abord les trier et les regrouper
avant d'y arriver — l'explication concrète de la lenteur signalée par
Cédric ("l'affichage de cette map est super long") : plus de volume
mort à parcourir sur chaque requête, pas une nouvelle régression.

**`POST /admin/collapse-redundant-programs`** (nouveau,
`routes/programs.js` / `collapseRedundantProgramSnapshots` dans
`models/programs.js`) — réservé à la clé maître. Pour chaque identité
qui compte plusieurs lignes, ne garde que celle au `checked_at` le
plus récent, supprime le reste. Réellement sans risque : ne change
strictement rien à ce qui est déjà affiché, puisque la lecture
ignorait déjà ces lignes de toute façon — seul le volume physique à
trier diminue. Volontairement distinct de `deleteDuplicatePrograms`
(qui cible les doublons du même check exact, via un `checked_at`
identique) : celui-ci cible plutôt de vraies vérifications séparées
dans le temps, toutes résolues vers la même identité, jamais
nettoyées faute d'avoir jamais eu besoin de se supplanter les unes les
autres.

**Mise à jour 1.9.39 — nettoyage par lots bornés.** Cédric : vrai
`D1_ERROR: out of memory: SQLITE_NOMEM` en lançant ce nettoyage. La
vraie première version faisait un seul `GROUP BY` non borné sur toute
la table — signe honnête que le bug corrigé en 1.9.36 tournait depuis
assez longtemps, sur assez de chaînes, pour accumuler plus de lignes
redondantes qu'une seule requête ne pouvait sûrement en regrouper en
mémoire d'un coup. Restructuré en vrais lots bornés, même précédent
déjà établi dans ce projet pour ce genre de problème
(`deleteOlderThan`, la purge de rétention, traitée par lots plutôt
qu'en un seul `DELETE` géant) : chaque lot trouve un petit nombre
d'identités encore en double (requête simple, sans jointure,
s'appuyant sur l'index déjà en place, `idx_programs_identity_dedup`),
puis nettoie chacune individuellement dans un même aller-retour
groupé. Un plafond de sécurité borne le vrai travail total par appel.

**Déclenchement** :

```bash
curl -X POST -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/collapse-redundant-programs
```

**Mise à jour 1.9.40 — un vrai troisième cas, distinct des deux
précédents.** Cédric, après le nettoyage massif de 1.9.39 : "non, la
vue densité ets tjrs partielle." Diagnostic relancé sur Canal 32 :
`row_count` et `distinct_program_ids` strictement égaux pour chaque
groupe (76 lignes, 76 identités distinctes) — contrairement à "Ina
70" (une seule identité re-confirmée 133 fois), ici chaque ligne porte
sa propre identité unique pour le même créneau exact. Les vraies
séquelles fossiles du bug d'identité corrigé en 1.9.36 lui-même :
avant ce correctif, un titre qui variait entre deux vérifications,
même à horaire strictement inchangé, faisait créer une identité
entièrement nouvelle à chaque fois. 1.9.36 empêche ça pour l'avenir,
mais ne fusionne jamais rétroactivement les identités déjà créées
avant son déploiement.

**`POST /admin/collapse-duplicate-identity-slots`** (nouveau,
`routes/programs.js` / `collapseDuplicateIdentitySlots` dans
`models/programs.js`) — réservé à la clé maître, par lots bornés.
Pour chaque créneau exact qui compte plusieurs lignes, peu importe
leur identité respective, ne garde que celle au `checked_at` le plus
récent. Sûr pour la même raison déjà établie ("base la déduplication
sur les horaires seuls") : un horaire strictement identique n'a
jamais représenté une vraie correction de programmation légitime —
seulement l'empreinte fossile du bug.

**Déclenchement** :

```bash
curl -X POST -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/collapse-duplicate-identity-slots
```

**Mise à jour 1.9.79 — un quatrième cas, cette fois ENTRE les deux
chemins de lecture, pas dans l'un d'eux.** Cédric, juste après 1.9.78 :
"l'affichage de la frise des programems a a nouveau ce bug
d'emplilements de programems, cx'est une regression" — capture
d'écran de la Frise, chaîne confirmée ("jds") : JDS TV, 25/09 15h-19h.

Vérification directe sur les vraies données D1 (requête SQL brute) :
une ligne d'un ancien check (08/09) n'avait jamais reçu de
`program_id` (échec de résolution, ou antérieure à la couverture
d'identité de cette chaîne) — rien ne l'a jamais fait disparaître. Un
check plus récent (24/09) du même créneau exact a, lui, correctement
résolu un `program_id`. `queryProgramsInRange` interroge ces deux cas
en deux requêtes parallèles (`byIdentityRawStmt`/
`dedupeByProgramIdCluster` pour les lignes avec `program_id`,
`bySlotStmt` pour celles sans) — chacune déjà correctement
dédoublonnée en interne, mais rien ne dédoublonnait jamais **entre**
les deux résultats. Une ligne orpheline (`program_id` NULL) et sa
version identifiée plus tard pour le même créneau exact survivaient
donc toutes les deux — un doublon d'un genre différent des trois bugs
1.9.36/1.9.50 déjà corrigés (tous DANS un seul des deux chemins).

Corrigé (à l'époque) : une ligne identifiée devenait prioritaire sur
une ligne orpheline pour un créneau (`start_at`, `end_at`) strictement
identique. Ce correctif est resté vrai mais s'est révélé incomplet —
voir 1.9.80 juste en dessous, qui le remplace par une règle plus
générale couvrant tous les cas, y compris celui-ci.

**Mise à jour 1.9.80 — le vrai mécanisme complet : résolution de
chevauchement par fraîcheur, à travers TOUT le résultat, pas juste le
créneau exact.** Cédric, juste après le déploiement de 1.9.79 :
"deployé et tjrs meme pb ... il ne peut pas y avoir de doublons ni
d'orphelins ou l'ingestion est completement buggué."

Comparaison directe, contrôle par contrôle (`checked_at`), des vraies
données brutes JDS TV : chaque contrôle individuel est parfaitement
cohérent en interne (zéro chevauchement au sein d'un seul contrôle,
confirmé sur 7 contrôles distincts 24-25/09). L'empilement (44 lignes
dans une fenêtre de 4h) n'apparaissait QUE lorsqu'on fusionnait des
contrôles DIFFÉRENTS : la grille de JDS TV était activement révisée
programme par programme à mesure qu'un événement en direct approchait,
si bien qu'un contrôle plus récent produisait des programmes
suffisamment différents (titre et/ou horaire au-delà de la tolérance
de correspondance floue de `program-identities.js`) pour résoudre une
identité totalement différente — jamais reconnue comme "le même
créneau, révisé", jamais supplantée. Les deux versions gardaient
chacune leur propre `program_id` résolu et survivaient chacune
correctement à `dedupeByProgramIdCluster` (jamais un bug de
dédoublonnage par identité) — elles ne se chevauchaient qu'une fois
empilées ensemble.

Correctif définitif, qui remplace celui de 1.9.79 (un doublon exact
n'étant qu'un cas particulier de chevauchement total) : une chaîne
linéaire ne diffuse jamais deux programmes en même temps, donc dès que
deux lignes survivantes se chevauchent réellement dans le temps — quelle
que soit leur identité respective, ou l'absence d'identité — une seule
peut être réelle. Nouvelle fonction `resolveOverlapsByRecency`
(`src/models/programs.js`) : sélection gloutonne par intervalle, le
contrôle le plus récent d'abord — une ligne est conservée sauf si elle
chevauche une ligne déjà retenue et plus fraîche. Deux occurrences qui
ne se chevauchent réellement jamais (même émission récurrente, plusieurs
jours d'écart) ne sont jamais en concurrence et survivent toutes les
deux. Vérifié directement sur les vraies données JDS TV : 44 lignes
empilées → 4 lignes propres, aucun chevauchement restant, correspondant
exactement au contrôle le plus récent.

**Identité persistante des coupures**
(`migrations/0011_ad_load_breaks_stable_id.sql`) — colonne `stable_id`
(un vrai UUID, assigné uniquement à l'INSERT, jamais régénéré par un
réimport du même `break_start` grâce à un `COALESCE` dans la clause
`ON CONFLICT`) et `okast_break_id`, réservée : Cédric a confirmé
qu'OKAST prévoit de fournir un identifiant persistant par coupure dans
ses exports, mais ne l'a pas encore livré — la colonne existe déjà,
toujours `null` aujourd'hui, et prendra automatiquement le dessus sur
`stable_id` comme `break_id` exposé dès qu'un import le fournira
réellement, sans le moindre changement de contrat pour l'endpoint.
Limitation honnête, documentée dans la migration elle-même :
`stable_id` ne survit pas à une vraie correction de `break_start` (la
clé naturelle `(channel_id, break_start)` change alors) — seul un
futur ID OKAST pourra vraiment résister à ça.

**Migration de taxonomie IAB 2.2 → 3.1** — voir la section dédiée
plus haut ("Tags IAB Content Taxonomy") pour le détail complet ; en
résumé, le spec de l'Ad Server demande la version 3.1 (`cattax: 9`),
la livraison précédente (1.8.12) était encore en 2.2. Migré avec de
vrais fichiers récupérés depuis le dépôt officiel IAB Tech Lab, pas
inventés.

**La route elle-même** (`handleV1ChannelContext`, `routes/v1-api.js`) :
scope `channels:read`, plage max **stricte** de 7 jours (`400
INVALID_RANGE` au-delà — le §7 du spec la traite comme une vraie
limite, pas seulement la recommandation que suggère le §2), `404
CHANNEL_NOT_FOUND` si `channel_id` inconnu. Chevauchement réel des
bornes des deux côtés (`queryProgramsForContext`,
`getAdLoadBreaksForContext`) — un programme ou une coupure qui
commence avant `since` mais s'étend dedans est inclus. `program_id`/
`break_id` liés par recherche à la volée (la fenêtre du programme qui
contient le `break_start` de la coupure), jamais stockés — même
logique que le croisement de taux de remplissage déjà existant.
`ETag` (hash SHA-256 du contenu réel, jamais de `generated_at`) +
`If-None-Match` → `304`.

**Vrai bug trouvé et corrigé pendant la construction** : la première
version de `queryProgramsForContext` réutilisait le motif "ligne la
plus récente par `(start_at, end_at)`" de la fonction déjà existante
`queryProgramsInRange` — mais ce motif laisserait un programme
dépublié du flux source réapparaître indéfiniment dans les snapshots
(sa propre ligne resterait éternellement "la plus récente" pour son
propre `(start_at, end_at)`, même après sa disparition du flux).
Corrigée pour filtrer sur le vrai dernier `checked_at` de **toute la
chaîne**, pas par paire de bornes — c'est ce qui rend vrai le critère
d'acceptation §9.7 du spec ("une correction ou suppression de grille
est observable au prochain snapshot"), testé explicitement.

**Mise à jour 1.8.24 — le même bug existait toujours dans
`queryProgramsInRange` elle-même.** Cette note documentait le
problème comme corrigé côté `queryProgramsForContext` (l'API), mais
`queryProgramsInRange` — la fonction d'origine, toujours utilisée par
Timeline, Analyse/ADN, Heatmap, Programmes, adload et le serveur MCP
— gardait son propre dédoublonnage par `(start_at, end_at)` exact.
Cédric, retour direct : "il y a un bug dans ton analyse et la
timeline. sur INA j'ai des programems en erreur, sans info alors que
via API, adsever recupere les infos completes du dit programme."
Confirmé sur un programme réel (Ina 70). `queryProgramsInRange`
dédoublonne maintenant elle aussi par `program_id` en priorité (même
logique que `queryProgramsForContext` ci-dessus), avec repli inchangé
pour les programmes sans identité résolue — détail complet dans
`CHANGELOG.md`, entrée 1.8.24.

**Limitation connue, non résolue cette session** : le même problème
existe côté coupures — `ad_load_breaks` ne supprime jamais une ligne
absente d'un réimport (upsert pur, jamais de suppression). Plus
difficile à corriger proprement que pour les programmes : un réimport
de coupures ne couvre pas nécessairement toujours la même fenêtre
glissante complète d'un import à l'autre (contrairement à un check
EPG, qui recouvre systématiquement tout le flux), donc "absent du
dernier import = supprimé" n'est pas une règle sûre sans savoir quelle
plage cet import précis prétendait couvrir.

**Tags IAB** — `getContentIabTagsWithSourceForTitles`
(nouvelle fonction, `models/content-iab-tags.js`, coexiste avec
`getContentIabTagsForTitles` déjà utilisée par `/channels/programs`,
jamais un changement de forme sur celle-ci). La `source` interne
(`auto`/`manual`) est traduite vers le vocabulaire du spec —
`epg_doctor_category_mapping` pour l'automatique, délibérément pas
`epg_doctor_ai` : c'est une table de règles déterministe, pas une
vraie classification par IA, l'appeler "ai" aurait été trompeur.
`confidence` toujours `null`, y compris pour le chemin automatique —
pas de vrai score probabiliste à offrir, un chiffre inventé aurait été
pire qu'un `null` honnête.

**Pas construit, hors du périmètre demandé par le spec lui-même** :
outil MCP miroir (le spec ne couvre que REST), détection réelle de
`409 SNAPSHOT_NOT_READY` (aucun mécanisme de détection d'incohérence
n'existe dans cette app), `429 RATE_LIMITED` (pas de rate limiting
dans ce projet).

**Mise à jour 1.8.28 — deux vraies erreurs remontées directement par
l'Ad Server en production.**

*"D1_ERROR: too many SQL variables at offset 286: SQLITE_ERROR pour
la chaine Konbini"* — Cloudflare D1 a une vraie limite de **100
paramètres liés par requête** (pas la limite SQLite standard de 999,
confirmé : https://developers.cloudflare.com/d1/platform/limits/).
`getContentIabTagsForTitles`/`getContentIabTagsWithSourceForTitles`
(`models/content-iab-tags.js`) construisaient un `title IN (?,?,...)`
sans aucune limite sur le nombre de titres distincts — une chaîne
avec assez de titres dans sa fenêtre dépasse facilement les 100.
Découpées en lots de 90, exécutées en parallèle, résultats fusionnés.

*"meta.source_updated_at must be a non-empty string pour memocar"* —
quand la fenêtre demandée n'a aucun programme ni coupure,
`source_updated_at` n'avait rien pour se dériver et restait `null`,
même si la chaîne avait un vrai historique ailleurs. Nouvelle
`getLastCheckedAt` (`models/programs.js`) — le `checked_at` le plus
récent de toute la chaîne, indépendant de la fenêtre — en repli,
jamais sur le chemin 304. Dernier recours (chaîne jamais vérifiée du
tout) : l'heure actuelle, jamais une valeur inventée.

**Mise à jour 1.9.44 — mots-clés éditoriaux et identifiant de série.**
Demande de l'équipe Ad Server (relayée par Cédric, 2026-09-08) :
enrichir le ciblage contextuel avec des mots-clés plus détaillés que
les catégories/tags IAB déjà exposés, sans que EPG Doctor n'ait à
faire lui-même le mapping vers IAB (`EPG programme → keywords →
mapping IAB → contextual targeting`, entièrement du côté Ad Server, à
partir de son propre dictionnaire `keyword → IAB Content 3.1`).

**`keywords`** — première piste explorée (élément XMLTV `<keyword>`,
standard DTD mais jamais confirmé présent dans aucun flux réel connu
de ce projet) abandonnée après clarification directe de Cédric : "on
affiche les mots cles dominants donc on a bien cela, et c'est ca
que'on veut transmettre." La vraie source est la logique déjà
utilisée par la carte "Mots-clés dominants" de la vue DNA
(`extractWords`, `lib/dna.js`, désormais exportée) — appliquée ici par
**programme individuel** (titre + sous-titre + description), pas
l'agrégat par chaîne que `top_keywords` calcule déjà (qui ne retient
que les mots apparaissant au moins deux fois sur toute une période, et
serait vide ou trompeur pour un seul programme). Dédupliqué, plafonné
à 15 termes par programme. Aucune colonne D1 dédiée : calculé à la
volée dans `handleV1ChannelContext`, jamais stocké.

**`series_id`** (optionnel) — "un identifiant stable de série /
émission récurrente [...] sans nous baser uniquement sur son titre."
Aucun élément XMLTV n'est universellement utilisé pour ça dans les
flux réels ; la convention la plus répandue
(`<episode-num system="dd_progid">`, format Tribune Media,
"EP01234567.0001" où la partie avant le point est la série) est lue
quand présente (`extractSeriesId`, `lib/normalizer.js`,
`migrations/0017_programs_series_id.sql`) — jamais dérivé du titre par
cette app elle-même, ce qui viendrait justement à l'encontre du besoin
exprimé. Honnêtement `null` pour la grande majorité des flux
aujourd'hui.

**ETag** — `computeContextEtag` hache déjà l'intégralité de l'objet
programme envoyé, donc `keywords`/`series_id` y sont automatiquement
inclus sans modification de cette fonction elle-même. Confirmé
empiriquement (script de test dédié) plutôt que simplement déduit de
la lecture du code : un changement de l'un ou l'autre champ invalide
bien le cache, une requête sans changement renvoie toujours `304`.

**Migrations à appliquer avant que la fonctionnalité soit
opérationnelle en production** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0012_program_identities.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0017_programs_series_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0012_program_identities.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0017_programs_series_id.sql
```

## Validation end-to-end du pipeline coupures × Ad Server (depuis 1.8.2)

`scripts/verify-ad-fillrate-full-pipeline.mjs` — script de validation
(pas une fonctionnalité UI), données 100% fictives, aucun appel
réseau réel. Réutilise le fixture réel déjà généré
(`fixtures/ad-load-breaks-sample.csv`, 850 coupures), synthétise une
grille EPG correspondante et des décisions Ad Server dans un mélange
réaliste (60/20/20 FILLED/NOT_FILLED/NO_REQUEST), puis fait tourner
la **vraie logique de production** — les mêmes fonctions que la route
interne et l'endpoint partenaire appellent toutes les deux, jamais
une réimplémentation séparée. Produit un rapport lisible en console
en plus des assertions, puisque le but est de "valider", pas juste
de vérifier que rien ne plante.

## Intégration OAuth partagée avec es-shoppable-oauth — côté es-epgdoctor (depuis 1.8.7)

Permet à Claude Desktop de se connecter à `/mcp` via le flux "Connect"
standard plutôt que de dépendre de la fonctionnalité bêta "Request
headers" d'Anthropic. Brief complet, validé par la session qui
maintient `es-shoppable-oauth` : `brief-epgdoctor-oauth-integration.md`.
Cette session-ci n'a jamais modifié `es-shoppable-oauth` elle-même —
sur consigne explicite de Cédric, vu le mal que ça a donné à
stabiliser l'intégration Shoppable (RFC 9207, secret d'introspection
désynchronisé, boucle erreur 1042 lors de la fusion widget/MCP).

**Le contrat repris fidèlement** est celui déjà utilisé pour l'Ad
Server (`tokenMode: 'v3-jwt'`, pas le chemin legacy opaque de
Shoppable) : le serveur OAuth ne stocke jamais notre token brut,
vérifie notre clé une seule fois via service binding lors de
`/authorize`, puis émet un JWT ES256 court terme (15 min, `at+jwt`)
que nous vérifions **entièrement en local** — jamais d'appel réseau
retour vers OAuth à chaque requête `/mcp`. C'est cette propriété qui
évite structurellement la boucle Widget↔OAuth↔Widget (erreur
Cloudflare 1042) rencontrée lors de la fusion `es-shoppable-mcp` dans
`es-shoppable-widget`.

**`lib/oauth-jwt.js`** — vérification ES256 locale, symétrique à
`signJwt` côté serveur OAuth (même format de signature raw r||s, pas
DER — confirmé par un vrai cycle génération de clé → signature →
vérification dans les tests). Deux fonctions :
- `verifyInternalAssertion(env, token, expectedPurpose)` — l'assertion
  signée de 30s qui accompagne chaque appel `resolve`/`status`,
  prouvant qu'il vient bien du serveur OAuth partagé. Vérifie
  signature, `iss`, `aud` (doit correspondre à notre propre identité
  de ressource), `sub` (toujours `'okast-shared-oauth'`), `purpose`
  (une assertion mintée pour `resolve` ne peut jamais autoriser
  `status`, et réciproquement), et fraîcheur.
- `verifyAccessJwt(env, token)` — le JWT `at+jwt` présenté comme
  Bearer token sur `POST /mcp`. Vérifie signature, `iss`, `aud`, et
  fraîcheur ; renvoie `credential_id`/`scope`/`sub`/`client_id`. La
  clé publique ES256 (`OAUTH_SIGNING_PUBLIC_JWK`) est mise en cache
  au niveau du module — pas de ré-import à chaque requête.

**`routes/oauth-mcp-adapter.js`** — les deux endpoints internes que le
serveur OAuth appelle via service binding, **jamais accessibles
publiquement** ; la seule protection est l'assertion signée vérifiée
dans chaque handler (pas de secret partagé séparé, même philosophie
que le mécanisme déjà prouvé pour l'Ad Server) :
- `POST /internal/oauth/mcp/resolve` — résout le token
  `epgd_api_...` porté en Bearer (même chemin que `/v1/api/*`/`/mcp`),
  exige le mode `mcp`. Une réponse `{active: false}` (200, pas une
  erreur — convention RFC 7662) couvre "token inconnu" et "clé sans
  mode MCP" indifféremment ; seule une assertion absente ou invalide
  vaut un vrai 401.
- `POST /internal/oauth/mcp/status` — même vérification, mais résout
  par `credential_id` (l'`id` interne de la clé) plutôt que par le
  token brut, que le serveur OAuth ne re-présente jamais après le
  `resolve` initial. Appelée à l'échange initial du code
  d'autorisation **et** à chaque refresh — une clé révoquée depuis
  l'onglet "API & MCP" cesse de fonctionner dès le prochain appel, pas
  seulement à l'expiration du JWT en cours.

**`lib/mcp-auth.js`** — `resolveMcpAuth`, la résolution à double mode
utilisée **uniquement** par `POST /mcp` :
- Un token qui ressemble à `epgd_api_...` (jamais de point) délègue
  intégralement à `resolveApiKeyAuth`, inchangé.
- Un token à trois segments séparés par des points (un JWT) passe par
  `verifyAccessJwt`, puis une **reconfirmation en interne** par
  `credential_id` (jamais une confiance aveugle dans les claims du
  JWT) : la clé doit toujours être active et porter le mode `mcp`. Le
  scope effectif est l'**intersection** entre ce que le JWT accorde et
  ce que la clé possède réellement au moment de la requête — si les
  scopes de la clé ont été réduits après l'émission du JWT, la
  réduction s'applique immédiatement ici, pas seulement au prochain
  cycle de refresh côté OAuth.

`/v1/api/*` continue d'utiliser `resolveApiKeyAuth` directement, sans
aucun changement — le double mode existe strictement pour `/mcp`.

**`GET /.well-known/oauth-protected-resource`** (RFC 9728) — publique,
annonce le serveur OAuth partagé comme `authorization_servers`, pour
que Claude Desktop découvre automatiquement le flux OAuth au lieu de
demander un Bearer token manuel dans ses paramètres avancés. Dégrade
proprement en 503 si `MCP_RESOURCE_URL`/`OAUTH_ISSUER_URL` ne sont pas
encore configurées.

**Configuration requise** (`wrangler.toml`) :
```toml
[vars]
MCP_RESOURCE_URL = "https://es-epgdoctor.cedric-monnier.workers.dev/mcp"
OAUTH_ISSUER_URL = "https://es-shoppable-oauth.cedric-monnier.workers.dev"
```
⚠️ `OAUTH_ISSUER_URL` ci-dessus est une **supposition basée sur le nom
du dépôt**, jamais confirmée directement — à vérifier avant
déploiement. Plus un secret :
```bash
wrangler secret put OAUTH_SIGNING_PUBLIC_JWK --config wrangler.toml
# coller le JSON exact de oauth-public.jwk (ou /.well-known/jwks.json → keys[0])
```

**Ne fonctionne pas encore de bout en bout** — attend que le côté
`es-shoppable-oauth` (nouvelle entrée `kind: 'epgdoctor'`, service
binding `EPGDOCTOR`, variable `EPGDOCTOR_MCP_RESOURCE`) soit implémenté
et déployé par l'autre session, selon le brief validé.

## Serveur MCP réel — `POST /mcp` (depuis 1.8.3)

Ça faisait bien partie de la demande initiale ("on posera ensuite,
par dessus un serveur MCP") — pas une option facultative repoussée
indéfiniment. Complète le système de gestion des accès dissocié
REST/MCP annoncé dès 1.7.41.

**Architecture** : contrairement à `es-shoppable-mcp` (un Worker
séparé d'`es-shoppable-widget`, relié par service binding pour éviter
l'erreur Cloudflare 1042), le serveur MCP d'es-epgdoctor vit dans le
**même Worker** que le reste de l'application. Aucun appel réseau
entre Workers n'est nécessaire — chaque outil MCP appelle directement
les mêmes fonctions internes que les routes REST appellent déjà, donc
aucun risque d'erreur 1042 à éviter du tout dans ce cas précis.

**`lib/mcp-server.js`** — implémentation JSON-RPC 2.0 des méthodes
essentielles pour un client Streamable HTTP : `initialize`,
`notifications/initialized`, `tools/list`, `tools/call`. Transport
délibérément non-streamé (toujours une réponse JSON unique, jamais de
SSE) — le plus simple qui reste conforme au protocole pour un client
qui POST et lit une réponse JSON, ce qui couvre Claude Desktop et la
plupart des clients CLI via `mcp-remote`.

**7 outils**, miroir exact des 7 endpoints REST déjà en place
(`list_channels`, `get_channel_programs`, `refresh_channel`,
`get_channel_quality`, `get_channel_heatmap`, `get_channel_ad_load`,
`get_channel_ad_fill_rate`) — chacun réutilise directement la même
fonction sous-jacente que sa route REST équivalente
(`lib/dna.js:buildDna`, `lib/heatmap.js:buildHeatmap`,
`routes/adload.js:buildAdLoadResponsePayload`,
`lib/adload.js:buildAdFillRateHeatmap`...), aucune logique dupliquée.
`tools/list` n'est jamais filtrée par les scopes de l'appelant — un
client doit voir le catalogue complet pour savoir ce qu'il pourrait
demander ; la vérification de scope se fait uniquement à
`tools/call`, où une erreur d'outil (scope manquant, validation
échouée) revient comme `{content: [...], isError: true}` dans le
résultat JSON-RPC, jamais comme une erreur de protocole (réservée aux
requêtes malformées ou aux méthodes/outils inconnus).

**`POST /mcp`** (`src/index.js`) — réutilise **le même système de
clés** que `/v1/api/*` (`models/api-keys.js`), mais vérifie
spécifiquement `accessModes.includes('mcp')`, pas `'api'`. C'est le
vrai sens de "dissocié" demandé depuis le début : une clé avec
absolument tous les scopes mais sans le mode `mcp` est refusée sur
chacun des 7 outils, et réciproquement une clé `mcp`-only reste
refusée sur `/v1/api/*` — vérifié explicitement et exhaustivement par
test, outil par outil, pas seulement sur un cas isolé.

**`hasScope()`** (`models/api-keys.js`) porte désormais un troisième
paramètre `mode` (`'api'` par défaut, rétrocompatible avec tous les
appels REST existants) — c'est le point d'application réel de la
dissociation, partagé entre les deux protocoles plutôt que dupliqué
dans deux fonctions distinctes. `KNOWN_ACCESS_MODES` (qui ne
contenait que `'api'` depuis 1.7.41) inclut enfin `'mcp'` — le mode
existait dans le catalogue depuis 1.8.0 mais restait inutilisable en
pratique, faute de tout consommateur réel.

**Audit unifié** — chaque appel `/mcp` est journalisé avec
`access_channel: 'mcp'` (la colonne était prête depuis 1.7.41, sans
trafic réel pour la peupler jusqu'ici). Comme toutes les requêtes MCP
passent par le même endpoint physique `/mcp`, le nom de l'outil
appelé est intégré directement à l'`endpoint` journalisé
(`/mcp:tools/call:refresh_channel`) — sinon chaque ligne d'audit MCP
se lirait juste "/mcp" sans aucun moyen de distinguer un outil d'un
autre.

**Interface** (onglet "API & MCP") — la case "MCP (bientôt)" est
désormais réellement activable (plus de `disabled`), le formulaire de
création collecte et envoie vraiment le mode choisi par la personne
(avant : `access_modes: ['api']` codé en dur côté client, quel que
soit l'état réel de la case). Une clé peut être créée avec les deux
modes simultanément. La carte "API Reference" documente maintenant
aussi l'endpoint `/mcp` (méthode JSON-RPC, transport, catalogue
partagé avec REST).

## Carte "API Reference" reconstruite (depuis 1.8.4)

Reprend fidèlement l'écran de référence d'es-adserving — capture
d'écran fournie par Cédric. Trois encarts "URL copiable" (Base URL,
OpenAPI 3.0, Point d'accès MCP) avec un vrai bouton "Copier"
(`navigator.clipboard.writeText`, feedback visuel "Copié ✓"), un bloc
"Deux formats de documentation", et un bloc "Postman" avec deux
téléchargements réels (`download=`, pas juste un lien qui ouvre le
JSON) — collection **et** environnement.

**`GET /v1/api/postman-environment.json`** (nouvelle route,
publique) — servait auparavant seulement `postman.json` (la
collection) ; l'environnement (`buildPostmanExports(...).environment`)
était généré côté script mais jamais exposé via une route. Même
convention que les trois autres routes de doc publiques : appelée en
direct à chaque requête, jamais un fichier généré à l'avance.

**`styles.js`** — `.api-ref-grid`/`.api-ref-box`/`.api-ref-code`/
`.api-ref-section`, réutilisant `.btn.btn-ghost` déjà existant pour
les boutons "pilule" plutôt que d'introduire un nouveau style de
bouton à maintenir en parallèle.

## KPI Quality (onglet Check) & mapping avec le mockup "OKAST Channel Intelligence"

Ligne de cartes KPI en tête des résultats de check, mêmes compteurs que
`lib/doctor.js` calculait déjà (juste réduits en un seul pourcentage de
tête chacun) : **Validité XML** (Pass/Fail), **Intégrité de la grille**
(`timeline_integrity_pct` — % de transitions propres, ni chevauchement
ni trou), **Couverture identité** (`identity_coverage_pct` — %
d'identifiants exploitables), **Cohérence des durées**
(`duration_consistency_pct` — % des programmes *ayant déclaré* un champ
durée dont la valeur concorde avec l'écart start/end).

`null` est distinct de `0`/`100` sur ces trois derniers — pas assez de
données pour mesurer (ex : un flux à un seul programme n'a pas de
transition à évaluer) affiche `—`, pas un chiffre trompeur.

**Prise en charge des métadonnées** — chips de couverture (catégorie/
image/langue/classification/franchise), déplacées ici depuis l'ADN en
1.5.23 pour coller au placement du mockup. **Complétude des
métadonnées** (barres par champ : description, catégorie, image,
identifiant, classification, date de production, dimensions d'image)
et **Problèmes détectés** (3 plus gros constats agrégés par code)
côte à côte. **Moteur de règles qualité** — table à 13 lignes (Règle /
Observé / Statut / Action), un statut PASS/WARN/FAIL/N-A par contrôle
réel de Doctor, calculé depuis la sévérité du constat sous-jacent
(erreur → FAIL, avertissement → WARN, rien trouvé → PASS, pas assez de
données → N-A). Remplace l'action affichée sous chaque occurrence dans
la liste Constats (devenue redondante) — la liste détaillée reste pour
localiser une occurrence précise, la table pour voir l'état de chaque
règle d'un coup d'œil.

**Ces éléments** viennent directement du mapping fait contre un mockup
fourni par l'utilisateur ("OKAST Channel Intelligence v3.2") — la
plupart des métriques qu'il propose étaient déjà calculées côté
Doctor/DNA, juste jamais réduites à un chiffre de tête présentable, ou
jamais mises en page selon ses patterns (cartes séparées, 2 colonnes,
table de règles, icône `(i)` + infobulle sur chaque widget — voir
`infoIcon()` dans `client/utils.js`). Point d'architecture identifié
pendant ce travail mais pas résolu : `identity_coverage_pct` ne peut se
calculer qu'à partir d'un check en direct (D1 ne stocke pas le schéma
d'ID par programme), donc reste absent du DNA en mode semaine/historique
— piste naturelle pour une future extension D1 du même genre que
`has_error` (1.5.16) si ce KPI doit devenir disponible partout.

## Source brute colorisée

Chaque analyse renvoie aussi `raw_preview` (contenu XML/JSON réel,
plafonné à 200KB), `raw_kind` (`xml`/`json`/`unknown`, détecté via
`sniffFormat` — fonctionne même si la normalisation a échoué) et
`raw_truncated`. Le frontend (`client/source-viewer.js`) affiche ça
formaté et coloré syntaxiquement, sans dépendance externe — un petit
tokenizer regex maison, pas une vraie grammaire XML/JSON. En cas de
fragment malformé, il dégrade proprement (texte échappé brut) plutôt
que de casser l'affichage.

## Table "Programmes" (localiser un problème précis)

La section Constats donne des agrégats ("43/329 sans description") —
la carte "Programmes", juste en dessous, donne le détail ligne par
ligne avec le même filtre + pagination classique. Chaque programme est
annoté des mêmes flags que ceux utilisés pour les agrégats (aucune
divergence possible entre les deux vues, calculés une seule fois dans
`doctor.js`) : `missingImage`, `missingCategory`, `missingDescription`,
`missingTitle`, `missingTime`, `invalidRange`, `zeroDuration`,
`durationMismatch`, `overlap`, `unresolvableId`.

Filtre rapide "Avec au moins un problème" pour ne voir que les lignes
à corriger, ou un filtre ciblé (ex. "Sans image") pour traiter une
catégorie de problème à la fois.

## PWA

Installable comme un onglet à part entière (icône navy/gold en écran
d'accueil), même modèle que `admin.html`/`vendor-widget.html` :

- `manifest.json`, `favicon.svg`, `/icons/icon-192.png`, `/icons/icon-512.png`
  — embarqués directement dans le bundle Worker (`src/assets.js`, base64
  pour les PNG), pas de binding "static assets" séparé nécessaire pour
  quatre petits fichiers immuables.
- `sw.js` — service worker de coquille minimal : met en cache uniquement
  `/`, le manifest et les icônes (stratégie cache-first avec repli
  réseau). `/doctor`, `/whoami` et `/admin/*` ne sont **jamais** mis en
  cache — ce sont des appels authentifiés à données vivantes.
- Régénérer l'icône si besoin : le SVG source et la commande
  (`rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png`) sont dans
  l'historique de dev ; le motif est un simple tracé ECG/pulse
  navy `#00114A` + gold `#FFCC00`, cohérent avec le reste de la marque.

## Gestion des utilisateurs

Chaque personne reçoit un token individuel plutôt que la clé partagée
`DOCTOR_KEY` — même modèle que le Users tab d'`admin.html` (es-shoppable),
simplifié à un seul niveau d'accès puisque Doctor n'a rien à distinguer
(pas de scope admin/analytics/MCP ici).

- `DOCTOR_KEY` (secret Worker) reste la **clé maître** : elle fonctionne
  toujours, quoi qu'il arrive dans le stockage utilisateurs — impossible
  de te verrouiller toi-même dehors.
- Chaque utilisateur créé reçoit un token `epgd_...`, peut être désactivé
  (coupe l'accès immédiatement, sans supprimer l'historique) ou supprimé.
- Seule la clé maître peut lister/créer/modifier/supprimer des
  utilisateurs (`/admin/users/*` répond 403 à un token normal).
- Stockage : Workers KV (binding `EPGDOCTOR_USERS`), pas Airtable — cette
  base ne concerne que l'auth du service, pas le catalogue produit, donc
  pas de raison de la coupler à la base Airtable "Shoppable Widgets".
  Comme pour tout KV Cloudflare, une écriture peut prendre jusqu'à ~60s
  pour se propager globalement — un token tout juste créé peut
  exceptionnellement échouer une requête depuis un datacenter éloigné
  dans les toutes premières secondes.

Provisionnement (une fois) :

```bash
wrangler kv namespace create EPGDOCTOR_USERS --config wrangler.toml
wrangler kv namespace create EPGDOCTOR_USERS --preview --config wrangler.toml
# coller les deux ids retournés dans wrangler.toml (id et preview_id)
```

### API utilisateurs (clé maître uniquement)

- `GET /admin/users` — liste
- `POST /admin/users` `{name, email?}` — création, retourne le token
- `PATCH /admin/users/:id` `{name?, email?, active?, regenerateToken?, channelIds?, canAddChannels?}`
- `DELETE /admin/users/:id`

`GET /whoami` (n'importe quel token valide) retourne
`{authorized, isMaster, name, canAddChannels}` — utilisé par la page
pour savoir si elle doit afficher la carte de gestion des utilisateurs
(`isMaster`) et le formulaire d'ajout de chaîne (`canAddChannels`).

### Connexion par email + mot de passe (depuis 1.9.21)

Cédric : "je voudrais modifier la connection au systeme, il faut que
l'utilisateur entre son email et son mot de passe, pas uniquement une
clé comme maintenant, c'est pas tres secure." Le vrai token bearer
ci-dessus ne disparaît pas — c'est toujours le mécanisme de session
que chaque route continue de vérifier (`resolveAuth`). Email+mot de
passe n'est qu'une **nouvelle façon d'obtenir** ce même token, pas un
second système en parallèle. Aucune migration forcée : un compte déjà
muni d'un token continue de fonctionner indéfiniment tel quel, sans
jamais avoir besoin de définir un mot de passe.

**Décisions confirmées avant implémentation** : un lien par email pour
que chaque personne choisisse elle-même son mot de passe (le SMTP déjà
construit pour l'alerte EPG-runway, 1.9.16-1.9.20, s'en trouve enfin
réutilisé pour un second usage réel) ; la clé maître (`DOCTOR_KEY`)
reste strictement inchangée, jamais un compte email+mot de passe.

**Quatre nouveaux champs par utilisateur** (`models/users.js`), tous
`null` par défaut : `passwordSalt`, `passwordHash` (jamais le mot de
passe lui-même — voir `lib/password-hashing.js`, PBKDF2-HMAC-SHA256,
100 000 itérations — voir "Mise à jour 1.9.25" ci-dessous pour
pourquoi ce n'est pas la recommandation OWASP de 600 000), et
`passwordSetupToken`/`passwordSetupExpiresAt` (le lien "choisis ton
mot de passe", à usage unique, expire après 48h). Un nouvel index
inversé `email:<email>` (minuscules) permet la recherche par email au
login — maintenu automatiquement, avec détection réelle de conflit
(créer ou renommer vers un email déjà pris échoue explicitement,
plutôt que d'écraser silencieusement l'index existant).

**Routes** (`routes/auth.js`) :
- `POST /login` `{email, password}` — public, retourne `{token}` (le
  même token que ci-dessus) ou 401 avec un message **délibérément
  générique**, identique que l'email soit inconnu, le mot de passe
  faux, aucun mot de passe jamais défini, ou le compte désactivé —
  un formulaire de connexion ne doit jamais permettre de deviner
  lesquels de ces emails ont un vrai compte.
- `POST /admin/users/:id/send-password-setup` — clé maître
  uniquement, envoie (ou renvoie, invalidant tout lien précédent
  encore valide) le lien de configuration. Rejette explicitement un
  utilisateur sans email renseigné, avant même de tenter quoi que ce
  soit.
- `POST /set-password` `{setupToken, password}` — public, vérifie le
  lien, hash et enregistre le mot de passe, puis retourne
  immédiatement `{token}` — la personne est connectée dans la foulée,
  sans avoir à se reconnecter juste après avoir choisi son mot de
  passe.

**Frontend** — le gate de connexion propose email+mot de passe par
défaut, avec un lien pour basculer vers l'ancien champ clé (toujours
nécessaire pour la clé maître, et pour tout compte pas encore migré).
Un lien `?setup=<token>` reçu par email ouvre une vue dédiée, le
token étant retiré de l'URL immédiatement (`history.replaceState`),
jamais laissé traîner dans l'historique du navigateur. Dans l'onglet
Users : un badge par utilisateur (mot de passe défini ou non) et un
bouton d'envoi du lien, désactivé avec une info-bulle si l'utilisateur
n'a pas d'email renseigné — le serveur rejetterait de toute façon
cette même demande, autant l'expliquer avant le clic plutôt qu'après.

**Mise à jour 1.9.25 — le vrai plafond PBKDF2 de Cloudflare Workers.**
Cédric : "le changement de mot de passe, via le lien dans l'email ne
marche pas: je mets un nouveau mdp, valide => error 500." Un vrai bug
de plateforme, pas une faute dans le code : Cloudflare Workers limite
réellement PBKDF2 à 100 000 itérations maximum — au-delà,
`crypto.subtle.deriveBits()` lève une vraie `DOMException`. Confirmé
contre des preuves réelles et actuelles
(`github.com/cloudflare/workerd#1346`, et le forum Cloudflare
lui-même : "100,000 is the maximum number of supported iterations for
PBKDF2") plutôt que supposé. La valeur d'origine (600 000, la
recommandation OWASP) dépassait ce plafond à chaque tentative — Node,
lui, n'a aucune limite de ce genre, donc tous les tests du module
passaient déjà proprement en local sans jamais pouvoir attraper ce
vrai problème. Ramené à 100 000 (le vrai plafond technique de cette
plateforme), avec un vrai `try/catch` ajouté dans `handleLogin` et
`handleSetPassword` en défense en profondeur, et un vrai test de
régression qui vérifie que cette constante ne remonte jamais au-delà
sans qu'on sache pourquoi.

### Accès par chaîne (depuis 1.5.47)

Deux champs par utilisateur, en plus de `active`/`token` :

- **`channelIds`** — `null` = voit toutes les chaînes (défaut, et ce
  que résout automatiquement tout compte créé avant 1.5.47 — un champ
  absent en KV ne restreint jamais silencieusement personne au
  prochain déploiement). Sinon, un tableau de `channel_id` — **l'id
  EPG brut extrait du flux** (`<channel id="...">`), celui que
  `/channel-history`, `/channel-dna`, `/channel-heatmap` utilisent
  réellement pour leurs requêtes D1 — **pas** l'id interne de la fiche
  source en KV, un identifiant différent pour un usage différent.
- **`canAddChannels`** — `true` par défaut (même raison de
  rétrocompatibilité). `false` restreint l'utilisateur aux chaînes
  **déjà mémorisées ET déjà dans sa propre liste `channelIds`** —
  revérifier une chaîne qu'il peut déjà voir reste possible même sans
  ce droit, ce n'est pas considéré comme "ajouter".

**Appliqué côté serveur** sur `/sources` (filtre la liste renvoyée),
`/channel-history`, `/channel-dna`, `/channel-heatmap`,
`/channel-refresh` (403 si le `channel_id` demandé n'est pas dans
`channelIds`), et `/doctor` — le plus délicat des six : distingue
"chaîne jamais vue" (bloquée sans `canAddChannels`) de "chaîne
existante mais hors de `channelIds`" (**toujours** bloquée, la
visibilité prime systématiquement sur le droit d'ajout, même pour un
utilisateur qui PEUT ajouter des chaînes). Le check tourne
nécessairement APRÈS le parse (impossible de connaître le
`channel_id` d'une URL/d'un contenu avant de l'avoir analysé) — accepté
comme compromis délibéré plutôt qu'un rollback complet : la garantie
qui compte réellement, que l'utilisateur ne reçoit jamais la donnée
dans la réponse HTTP, est assurée sans condition, même si quelques
écritures KV/D1 orphelines peuvent survivre à un refus (elles restent
inertes — aucune route ne les expose sans passer par le même contrôle
`channel_id`). La clé maître garde un accès total dans tous les cas,
`channelIds: null` et `canAddChannels: true` de façon inconditionnelle.

`channelForbidden(auth, channelId)` vit dans `lib/http.js`, partagé
entre `routes/doctor.js` et `routes/programs.js` — une seule
implémentation plutôt que plusieurs copies qui pourraient diverger.

**Côté client** : le formulaire complet "Analyser une source EPG"
(`#checkAddForm`, URL/contenu collé/sélecteur de sources) est masqué
pour un utilisateur sans `canAddChannels`, remplacé par
`#checkReadOnlyForm` (`markup/tab-check.js`, depuis 1.6.14) — un
panneau fonctionnel, pas un simple message d'impasse : URL du flux
enregistré en lecture seule + bouton "Analyser", peuplé automatiquement
dès qu'une chaîne est sélectionnée dans la grille de chaînes
mémorisées (`selectSourceInCheckForm` alimente les deux panneaux en
parallèle, la visibilité de l'un ou l'autre restant un pur choix CSS
piloté par `canAddChannels`). Les deux boutons "Analyser" (formulaire
complet et panneau lecture seule) appellent la même fonction partagée
`runAnalysis(url, raw)` plutôt que du code dupliqué. La tuile "+" de
la grille de chaînes reste masquée pour un utilisateur sans
`canAddChannels` (seul point d'entrée vers le formulaire complet, pas
vers le panneau lecture seule qui reste toujours accessible) ; son
clic appelle désormais aussi `resetCheckForm()` avant de changer
d'onglet — remet à zéro sélecteur de source, URL, contenu collé,
ligne de statut, résultats et aperçu D1, plutôt que de laisser la
chaîne précédemment affichée donner l'impression que le bouton "ne
fait rien". Ce masquage ne touche **jamais** l'accès à l'onglet
Analyse : le bouton "↻ Actualiser" vit entièrement dans l'en-tête
Analyse (`renderAnalyseChannelHeader`, `client/channels.js`) et
appelle `/channel-refresh` directement, indépendamment de l'onglet
Check — un utilisateur restreint garde un accès complet (Frise, Vue
hebdomadaire, ADN, Pistes de programmation) à chaque chaîne qui lui
est permise, et peut toujours la réanalyser via l'un ou l'autre chemin.

**Côté admin** (onglet Users) : panneau "Gérer l'accès" dépliable par
utilisateur — case "Peut ajouter des chaînes", case "Voit toutes les
chaînes" (décochée → fait apparaître une liste à cocher des chaînes
mémorisées, alimentée par `/sources` non filtré puisque vu par la clé
maître), bouton "Enregistrer l'accès".

### Présence — "N en ligne" (depuis 1.5.48)

Petit indicateur dans l'en-tête, entre la ligne de session et le
numéro de build. Réutilise `lastUsedAt` (déjà mis à jour à chaque
requête authentifiée via `touchLastUsed` dans `resolveAuth`) plutôt
que de construire un nouveau système de suivi — "connecté" est
volontairement approximatif (ce Worker n'a pas de couche
websocket/session), défini comme "actif dans les 5 dernières minutes"
(`listOnlineUsers()`, `models/users.js`, seuil documenté en dur). Un
utilisateur désactivé ne compte jamais, même avec une activité très
récente. **La clé maître n'est jamais incluse** — c'est un secret
partagé sans identité individuelle, pas un compte traçable.

`GET /presence` — accessible à toute session authentifiée, renvoie
`{count, names}`. `names` n'est renseigné **que** pour une session
`isMaster` — décidé côté serveur à partir de l'auth déjà résolue,
jamais d'un indicateur envoyé par le client, donc aucune session
normale ne peut obtenir les noms en trafiquant sa requête (vérifié
explicitement, y compris quand le demandeur non-admin est lui-même la
seule personne en ligne : il ne reçoit toujours pas son propre nom).
Interrogé côté client à la connexion puis toutes les 60s
(`PRESENCE_POLL_MS`, `client/auth.js`). Infobulle avec les noms
séparés par virgule pour l'admin ; aucun attribut `title` du tout pour
une session normale.

### Déconnexion (depuis 1.5.49)

Icône ⏻ dans l'en-tête, juste après le bouton thème — toujours
visible, y compris sur l'écran d'accès (même convention que le bouton
thème). Au clic : vide `localStorage`, arrête le sondage de présence,
puis **recharge la page**. Le rechargement complet est délibéré plutôt
qu'un reset manuel de chaque module (`sourcesAll`, caches
Timeline/Heatmap/DNA, liste Users...) — la déconnexion est un
changement complet d'identité ; la personne suivante à se connecter
(potentiellement un utilisateur restreint différent, sur une machine
partagée) doit repartir d'un état garanti propre.

## Multilingue FR/EN (depuis 1.8.39, en cours)

`client/i18n.js` — dictionnaire `fr`/`en`, `t(key)`, `getLocale()`/
`setLocale()` (`localStorage`, clé `es_locale`). Chantier accepté par
tranches successives avec Cédric — 1.8.39 : infrastructure + shell.
1.8.40 : onglet **Check**. 1.8.41 : onglets **Users** et **API &
MCP** — nouveau mécanisme `data-i18n-html` (pour les descriptions
avec du vrai HTML inline, ex. `<code>...</code>`, que `data-i18n`
classique échapperait littéralement). 1.8.42 : onglet **Ads**
entièrement traduit (le plus gros fichier du chantier,
`adload-view.js`, 1428 lignes). **Reste à traduire** : onglet
Programmes, onglet Analyse (le plus vaste, pas encore commencé).

**Hors périmètre pour ce mécanisme (i18n client uniquement)** : les
textes du moteur de règles (`r.rule`/`r.observed`/`r.action`) et le
texte de chaque `issue` viennent directement de `doctor.js` côté
serveur — les traduire demanderait un vrai mécanisme i18n serveur,
un chantier distinct.

Sélecteur dans le header (`#localeSelect`) ; changer de langue
persiste le choix puis recharge la page (le texte doit être
régénéré partout, contrairement au thème qui n'est qu'une bascule
CSS). Shell statique traduit via `data-i18n`/`data-i18n-title`/
`data-i18n-placeholder` + `applyI18n()` (le HTML est assemblé une
fois côté serveur, jamais re-rendu côté client) ; chaînes dynamiques
(`auth.js`, `doctor-run.js`) via `t()` directement.

## Page d'aide (`/help`, depuis 1.8.31)

`frontend/help.js` — page HTML autonome, publique, servie par
`GET /help`. Cédric : "ajoute dans le header un bouton avec une icone
help, qui amene sur une page d'aide complete qui decrit le systeme et
presente les pages et composants." Structure reprise de
`es-shoppable/help.html` (déjà validée par Cédric dans une session
antérieure) — sommaire ancré, vue d'ensemble, une carte par écran (les
6 onglets réels), mécanismes clés expliqués en profondeur (checks,
ADN de la chaîne, mapping IAB, ETag/304 côté Ad Server), tableau de
référence des endpoints, diagnostic. Bouton dans le header
(`markup/shell.js`, icône cercle + point d'interrogation), nouvel
onglet, jamais de perte de session.

## Persistance des programmes (D1)

Chaque check réussi enregistre tous ses programmes en base — plus
d'informations perdues à la fermeture de l'onglet. Base séparée de la
KV utilisateurs/sources, cohérent avec le principe déjà en place sur
es-shoppable ("D1 pour le volume, Airtable/KV pour le structuré").

**Insert-only, volontairement** — un flux ré-analysé plusieurs fois ne
fusionne pas avec ses relevés précédents, chaque check ajoute un
nouveau cliché horodaté (`checked_at`). C'est ce qui rend possible de
diffé deux relevés du même flux pour détecter les changements (roadmap
: "surveillance de changements"). La croissance de la base est bornée
par la **rétention (90 jours)**, pas par une déduplication à
l'écriture.

**Lecture avec dédoublonnage** — `GET /channel-history?channel_id=X&since=…&until=…`
(niveau utilisateur normal) interroge l'historique pour une chaîne et
une plage donnée. Comme l'écriture est insert-only, un même programme
réel peut avoir plusieurs lignes (une par check qui l'a vu).

**Mise à jour 1.8.24 — dédoublonnage par identité, pas par créneau
exact.** Bug réel signalé par Cédric : "il y a un bug dans ton
analyse et la timeline. sur INA j'ai des programems en erreur, sans
info alors que via API, adsever recupere les infos completes du dit
programme." Confirmé sur "Un grand blessé" (Ina 70, 25/08/2026).

Avant 1.8.24, la requête groupait par `(channel_id, start_at,
end_at)` **exact** et ne gardait que la ligne du check le plus
récent *pour ce créneau précis*. Une correction d'horaire entre deux
checks (même de quelques minutes — courant sur un flux EPG réel)
écrit une nouvelle ligne avec un horaire différent ; l'ancienne
ligne — potentiellement incomplète ou en erreur — n'était alors plus
jamais "revue" par un check ultérieur, donc jamais supplantée : elle
restait visible indéfiniment, à côté (ou à la place) de la version
corrigée. `queryProgramsForContext` (l'endpoint utilisé par l'Ad
Server) n'avait jamais ce problème, puisqu'elle dédoublonne déjà par
`program_id` (identité persistante, tolérante à ce type de dérive
d'horaire — voir 1.8.13 ci-dessous).

`queryProgramsInRange` dédoublonne maintenant par `program_id` en
priorité — même logique que `queryProgramsForContext` : la version
au `checked_at` le plus récent, toutes versions confondues, quel que
soit l'horaire exact où chacune est tombée, avec re-filtrage sur la
fenêtre demandée après résolution. Les programmes sans `program_id`
résolu (échec de résolution, ou lignes antérieures à la migration
0012) gardent l'ancien comportement de repli par créneau exact —
aucun changement pour cette minorité de cas. Nouvel index composite
`(program_id, checked_at)` (migration `0014`, partiel — seulement les
lignes avec `program_id`) pour couvrir directement ce nouveau chemin.

C'est cette même route qui
alimente la navigation "au-delà du relevé" de la frise temporelle (voir
ci-dessus) — elle ne fetch que le morceau manquant à chaque pas de 4h,
jamais une plage déjà chargée en mémoire. Même fonction (`queryProgramsInRange`)
réutilisée par `/channel-dna` et `/channel-heatmap` — un seul endroit
qui sait dédoublonner, pas trois implémentations qui pourraient diverger.

**Mise à jour 1.9.34 — dédoublonnage à l'écriture, contre les vrais
doublons exacts d'un même check.** Cédric, en observant deux vrais
désaccords en même temps sur Canal 32 : le cartouche affichait "EPG
disponible jusqu'au 14/09", mais la vue Densité montrait des jours
entiers vides bien avant cette date — et, à l'inverse, la Frise
affichait un vrai trou 17h-20h alors que la Densité disait 100% pour
ce même créneau. JSON brut de `/channel-heatmap` et `/channel-history`
partagés en direct pour confirmer plutôt que deviner : les deux
portaient bien `"truncated": true`.

La vraie cause commune : le flux de Canal 32 pouvait faire remonter,
en un seul check, des dizaines de lignes strictement identiques (même
titre, même `start`, même `end`) pour un seul et même programme
réel. Le dédoublonnage à la lecture ci-dessus (par `program_id`, ou
par créneau exact en repli) ne peut collapser des lignes qu'à travers
des `checked_at` **différents** — quand plusieurs lignes partagent le
`checked_at` exact d'un seul check, aucune n'est "plus récente" que
les autres, donc la requête les retourne toutes. La Frise (plafond
par défaut 500) et la vue Densité (plafond 5000) se retrouvaient
ainsi saturées de doublons bien avant d'atteindre la vraie fin de la
fenêtre demandée — pendant que `getLatestEpgDate` (un `MAX(end_at)`
brut, jamais plafonné) ne voyait aucun de ces deux plafonds et
continuait de refléter honnêtement la vraie donnée la plus lointaine
jamais vue.

`insertPrograms` (`models/programs.js`) déduplique désormais les
entrées strictement identiques (titre + horaires) au sein d'un même
check, avant même l'écriture en D1 — le schéma reste bien
insert-only entre checks différents (rien ne change à ce qui est
documenté plus haut), seuls les vrais doublons internes à un seul et
même check sont désormais écartés. Auto-réparateur, sans script de
migration nécessaire : les lignes déjà dupliquées en D1 restent
jusqu'à expiration de la rétention, mais cessent d'être visibles dès
le prochain vrai check — celui-ci écrit une seule ligne fraîche par
programme, avec un `checked_at` plus récent que le lot de doublons
existant, et la logique de lecture déjà en place ne retient jamais
que la version la plus récente par créneau.

**Mise à jour 1.9.35 — correction de l'affirmation ci-dessus : pas
d'auto-réparation pour un créneau déjà passé.** Cédric : "aucun
changement", après avoir recliqué "Actualiser" sur Canal 32. Le
raisonnement en 1.9.34 supposait qu'un check frais réécrirait
toujours une ligne pour le même créneau — vrai pour un créneau à
venir, faux pour un créneau déjà diffusé : un flux EPG en direct ne
rapporte généralement plus les programmes déjà passés, donc un check
lancé après 20h n'a simplement plus rien à réécrire pour 16h-20h. Les
lignes déjà en double pour ce créneau précis ne sont donc jamais
supplantées — elles restent là indéfiniment, jusqu'à expiration de la
rétention.

**`POST /admin/cleanup-duplicate-programs`** (`routes/programs.js`,
`deleteDuplicatePrograms` dans `models/programs.js`) — réservée à la
clé maître, même convention que `/admin/db-stats` et
`/admin/cron-log` déjà existantes. Nettoyage ponctuel et global
(toutes les chaînes en un seul passage, pas seulement Canal 32 — le
même bug de flux pourrait affecter d'autres chaînes sans avoir encore
été remarqué) : supprime toutes les lignes en double strict (même
`channel_id`/`title`/`start_at`/`end_at`/`checked_at`), ne gardant
que la ligne au plus petit `id` de chaque groupe. Réellement
idempotent — un second passage sans aucun doublon restant renvoie
simplement `{ "deleted": 0 }`, sans jamais planter.

**Déclenchement** :

```bash
curl -X POST -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/cleanup-duplicate-programs
```

**`has_error`** (migration `0003_error_flag.sql`) — calculé une seule
fois à l'écriture depuis les flags Doctor de sévérité "erreur"
(`ERROR_SEVERITY_FLAGS` dans `lib/doctor.js` : `missingTitle`,
`missingTime`, `invalidRange`, `zeroDuration` — pas les warnings comme
`overlap`). `NULL` pour les lignes antérieures à cette migration —
traité comme "inconnu" partout où c'est agrégé (heatmap qualité, barre
rouge de la frise sur l'historique D1), jamais compté par défaut comme
"sans erreur".

**Rétention automatique** — Cron Trigger quotidien (03:00 UTC,
`scheduled()` dans `index.js`) supprime tout ce qui a plus de 90 jours,
**par lots de 2000** (pas un seul `DELETE` géant — risque de timeout
D1 sur une grosse purge). Pas de job externe à gérer.

**Diagnostic** — `GET /admin/db-stats` (clé maître) renvoie nombre de
lignes, canaux distincts, bornes temporelles, et `approx_content_bytes`
(estimation basse — somme des colonnes texte, PAS la taille disque
réelle). Pour la taille réelle : `wrangler d1 info es-epgdoctor-programs
--config wrangler.toml` (CLI, hors Worker — `PRAGMA page_count` est
bloqué par D1 côté SQL).

**Mise à jour 1.8.25 — couverture `program_id`.** Cédric, suite au
fix 1.8.24 : "peut etre doit on vider la base des programmes et
laisser faire le refresh par chaine?" Trois champs supplémentaires —
`rows_with_program_id`, `rows_without_program_id`,
`program_id_coverage_pct` (`null` sur une table vide). Seules les
lignes **sans** `program_id` résolu utilisent encore l'ancien
dédoublonnage par créneau exact (repli inchangé de 1.8.24) — un
vidage complet de la base n'apporte donc un vrai bénéfice mesurable
que pour cette minorité. Un vidage perd par ailleurs 90 jours
d'historique (tendances ADN, heatmap, frise "au-delà du relevé") sans
rien réparer pour les lignes qui ont déjà une identité résolue,
qu'on vide ou non — à vérifier avant toute décision, pas à supposer.

### CPU Workers — le vrai risque, mesuré et instrumenté

`es-epgdoctor` tourne sur le plan **gratuit Cloudflare Workers : 10ms
de CPU par requête, plafond dur** (pas d'override `limits.cpu_ms`
possible, contrairement au plan payant qui monte à 30s par défaut,
jusqu'à 5min).

**Chaque réponse `/doctor` inclut un en-tête `Server-Timing`**
(`normalize;dur=…, doctor;dur=…, dna;dur=…, total;dur=…`), visible
dans l'onglet Réseau du navigateur ou via `curl -sD - ... | grep -i
server-timing`. Vérifier ça sur un vrai flux plutôt que d'extrapoler —
un benchmark Node.js tenté pendant le développement de cette
fonctionnalité s'est avéré ne pas refléter fidèlement le comportement
réel de l'isolate Workers (voir CHANGELOG 1.5.13).

Ce qu'on sait, mesuré sur isolate chaud via `wrangler dev` (runtime
Workers réel, pas juste Node) :
- Un petit flux (quelques programmes) : ~1ms — aucun souci.
- Un flux réaliste de 300 programmes : 40-80ms.
- Un flux de 1000 programmes : 120-140ms.

Le goulot n'est **pas** `buildDna()` (quelques ms même à 5000+
programmes) mais le **parsing XML** (`fast-xml-parser`, dans
`normalize()`). Pour un flux de taille réaliste, le budget de 10ms du
plan gratuit peut donc déjà être dépassé, indépendamment de l'ADN ou de
l'historique D1. Pas de changement de code correctif appliqué pour
l'instant — l'instrumentation permet de trancher sur des chiffres
réels au fur et à mesure plutôt que d'optimiser à l'aveugle. Si ça
devient un problème récurrent en pratique, les deux options sont :
passer au plan payant (5$/mois, rend la question non pertinente vu la
marge), ou repenser le parsing XML (streaming, chunking) pour rester
sous 10ms — plus invasif pour un gain comparable.

**Mise à jour 1.7.37** — cette mesure explique pourquoi le mode
`lean` du cron/bouton "Actualiser" (qui saute `buildDna()` et la
re-lecture Frise, voir plus haut) est une réduction de charge réelle
mais **probablement pas la charge dominante** : si le parsing XML
lui-même dépasse déjà 10ms sur un flux réaliste, sauter l'ADN
(quelques ms) n'y change pas grand-chose. La vraie question, une fois
`lean` déployé et vérifié via `wrangler tail`, reste : est-ce que le
cron réussit maintenant à traiter ses chaînes dans le budget imparti,
ou le parsing XML cumulé sur plusieurs chaînes (jusqu'à
`MAX_CHANNELS_PER_CRON_RUN`) dans une seule invocation dépasse-t-il
encore le plafond ? Si c'est le second cas, le plan payant reste la
réponse la plus directe.

**Réponse confirmée (1.9.5)** : le second cas, sans ambiguïté. Preuve
directe via `GET /admin/cron-log` en vraie production — chaque run
`channel-refresh` avait un `started_at` mais jamais de `completed_at`
ni d'`error`, systématiquement, même en mode `lean`. `MAX_CHANNELS_
PER_CRON_RUN` redescendu de 20 à 1 (la seule valeur qui reste
fiablement sous le budget, une seule vérification manuelle réussissant
déjà de façon routinière) ; le cron lui-même passé de 12h à toutes les
heures pour compenser. Le plan payant reste la vraie réponse
structurelle si le volume de chaînes continue de croître.

**Mise à jour 1.9.14** — Cédric a pris l'abonnement payant. Vérifié
contre la documentation Cloudflare actuelle (juillet 2026) avant de
rien changer : le budget CPU d'un Cron Trigger déclenché à un
intervalle >= 1h passe de 10ms (plan gratuit) à **15 minutes** sur le
plan payant — un facteur ~90 000x, la contrainte exacte qui avait
forcé `MAX_CHANNELS_PER_CRON_RUN` à 1 n'existe donc simplement plus.
Remonté à 500 (vraie marge confortable au-dessus des 33 chaînes
actuelles, plutôt qu'une valeur non bornée) — voir le commentaire
complet sur la constante elle-même (`routes/programs.js`) pour
l'historique détaillé. Le cron reste à toutes les heures (pas de
raison de le resserrer davantage, une rotation complète prend
maintenant quelques minutes plutôt que ~33 heures). `lean:true`
inchangé — cette optimisation n'a jamais été liée au plan Workers,
c'est simplement du travail (`dna`/`timeline_programs`) dont le cron
n'a jamais eu besoin, gratuit ou payant. Si le volume de chaînes
grimpe un jour dans les centaines, revérifier `GET /admin/cron-log`
avant de remonter `MAX_CHANNELS_PER_CRON_RUN` plus haut — mesurer
plutôt que deviner, même avec un budget confortable.

`scripts/benchmark-dna.mjs` et `scripts/benchmark-full-pipeline.mjs`
donnent un ordre de grandeur rapide (Node.js, pas le runtime réel — à
recouper avec `Server-Timing` sur un vrai déploiement) après tout futur
changement au normalisateur ou à `buildDna()`.

### Limites connues et pistes de scaling

L'écriture insert-only signifie qu'une chaîne activement suivie
accumule des doublons de créneaux à chaque re-check — la requête de
dédoublonnage fait donc de plus en plus de travail avec le temps, même
si le contenu *utile* reste stable. Traité pour l'instant (index
composite `idx_programs_dedup_cover`, voir `migrations/0002_perf_index.sql`) ;
à surveiller si le rythme de check augmente beaucoup :

- **`report.programs` dans `/doctor` n'est pas plafonné** — pour un
  flux réellement énorme (plusieurs milliers de programmes), la
  réponse grossit sans borne. Pas observé en pratique jusqu'ici ; si ça
  arrive, appliquer le même principe que `raw_preview` (plafond +
  indicateur de troncature).
- **`DNA_QUERY_LIMIT` (5000) sur `/channel-dna`** — signalé via
  `truncated: true` plutôt que silencieux. Ce chiffre reste, à ce
  stade, une estimation non vérifiée en conditions réelles (voir
  section CPU Workers ci-dessus) — à ajuster sur la base de
  `Server-Timing` plutôt qu'en devinant à nouveau.
- **`HEATMAP_QUERY_LIMIT` (5000) sur `/channel-heatmap`** — même
  limitation, même raisonnement, même statut d'estimation non vérifiée.
- **`tlPrograms` côté client grossit sans purge** — naviguer très loin
  dans l'historique (des centaines de pas de 4h) accumule tout en
  mémoire navigateur sans jamais rien évincer. Non prioritaire : peu
  probable en usage normal, mais une fenêtre glissante serait la
  correction naturelle si ça devient gênant.
- **Taille totale de la base D1** — pas de garde-fou applicatif
  au-delà de la rétention 90 jours. Surveiller via `db-stats`
  (tendance) et `wrangler d1 info` (chiffre réel) ; si la limite du
  plan Cloudflare approche, resserrer la rétention avant d'optimiser
  davantage le stockage.

### Provisionnement (une fois, avant déploiement)

**Erreurs de schéma désynchronisé — message actionnable, pas un
SQLITE_ERROR brut** (`explainD1SchemaError()`, `lib/http.js`, depuis
1.7.20) — reconnaît `"no such column"` et `"no such table"` dans le
message d'erreur D1 brut, et transforme ça en un message pointant
directement vers la commande `wrangler d1 execute` à lancer, plutôt
que de laisser remonter le SQLITE_ERROR tel quel. Le signe qu'une
migration a été livrée dans le code mais jamais exécutée contre la
vraie base — arrivé une première fois sous forme de colonne manquante,
une seconde fois sous forme de table manquante entière (`ad_load_breaks`,
1.7.20) après l'ajout du scaffolding coupures publicitaires (1.7.17).
Appliqué systématiquement à toutes les routes touchant D1 : les
routes Ad Load (quotidien, horaire, coupures — import **et** lecture,
cette dernière n'ayant auparavant **aucune** protection), et
`queryProgramsInRange` (`models/programs.js`), dont héritent
automatiquement toutes les routes de lecture qui l'utilisent (DNA,
Content Intelligence, heatmap, historique).

```bash
wrangler d1 create es-epgdoctor-programs --config wrangler.toml
# coller le database_id retourné dans wrangler.toml (section [[d1_databases]])

wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0001_init.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0002_perf_index.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0003_error_flag.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0004_ad_load.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0005_ad_load_hourly.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0006_ad_load_breaks.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0007_channel_uuid.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0008_access_audit_log.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0009_ad_load_breaks_name.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0010_content_iab_tags.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0012_program_identities.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0001_init.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0002_perf_index.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0003_error_flag.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0004_ad_load.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0005_ad_load_hourly.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0006_ad_load_breaks.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0007_channel_uuid.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0008_access_audit_log.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0009_ad_load_breaks_name.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0010_content_iab_tags.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0012_program_identities.sql
```

Base déjà provisionnée depuis une version antérieure ? N'exécuter que
les migrations pas encore appliquées (`0001`/`0002`/`0004`/`0005`/`0006`
sont idempotents — `IF NOT EXISTS` partout — donc les relancer ne fait
rien de mal, mais c'est inutile ; `0003` ajoute une colonne, ne pas la
rejouer si déjà présente). **Cette liste doit rester à jour à chaque
nouvelle migration** — trouvé en 1.7.20 qu'elle s'était arrêtée à
`0003` alors que `0004`/`0005`/`0006` existaient déjà dans le code :
plausiblement une des causes de la migration `0006` jamais exécutée
(signalée par Cédric, "no such table: ad_load_breaks").

**Retrouver le `channel_id` d'une chaîne** — affiché directement dans
le cartouche depuis 1.7.24 (voir plus haut), mais utile de documenter
les alternatives pour un usage scripté :

```bash
# Toutes les chaînes mémorisées, avec nom et channel_id
curl -H "Authorization: Bearer TA_CLE" https://TON_WORKER.workers.dev/sources

# Directement en base D1, avec le nom de chaîne associé
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --command \
  "SELECT DISTINCT channel_id, channel_name FROM programs ORDER BY channel_name"
```

Une troisième méthode ne nécessitant aucune commande : ouvrir les
DevTools du navigateur (onglet Réseau), cliquer une tuile de chaîne
dans la grille, et lire `channel_id` dans l'URL de n'importe quelle
requête déclenchée (ex. `/channel-dna?channel_id=...`).

Le Cron Trigger (`[triggers]` dans `wrangler.toml`) s'active
automatiquement au déploiement — rien à configurer côté dashboard.

## Chantier UUID — channel_uuid comme clé principale (fondation, depuis 1.7.25)

Cédric a signalé que les `channel_id` ont des valeurs pas homogènes
(format variable selon le fournisseur du flux) et a demandé une
migration complète et immédiate vers un UUID comme clé principale
pour channel/programme/users — `channel_id` conservé partout comme
simple champ d'information, jamais retiré.

**État des lieux avant ce chantier** — deux des trois types d'objets
avaient déjà un vrai UUID : `users.id` et `sources.id` (tous deux
`crypto.randomUUID()` depuis la toute première version de l'app). Ce
qui manquait réellement : que `sources.id` (le UUID canonique d'une
chaîne) devienne la clé de jointure/filtrage partout, à la place du
`channel_id` brut du fournisseur — et une colonne UUID par ligne de
programme.

**Migration `0007_channel_uuid.sql`** — nouvelle colonne
`channel_uuid TEXT` sur `programs` et les trois tables Ad Load
(`ad_load_daily`, `ad_load_hourly`, `ad_load_breaks`), avec index.
**La contrainte UNIQUE de ces tables reste sur `channel_id`**,
délibérément — SQLite/D1 n'a pas de chemin `ALTER TABLE` pour changer
une contrainte UNIQUE existante sans recréer la table et recopier
chaque ligne, trop risqué à faire sur des données de production sans
y réfléchir à part. `channel_uuid` est écrit à chaque ligne, prêt pour
que les requêtes de lecture filtrent dessus, sans toucher à la
garantie de déduplication déjà fiable aujourd'hui.

**`resolveChannelUuid(kv, providerChannelId)`** (`models/sources.js`)
— retrouve le UUID canonique d'une chaîne à partir de son id
fournisseur, en cherchant dans le catalogue `sources`. Si deux fiches
source distinctes (URLs différentes) partagent le même id fournisseur
(ex. un flux qui a changé d'URL d'hébergement sans que son id déclaré
change), la plus récemment vérifiée gagne — même convention que la
propre logique de déduplication par URL de `listSources()`.

**Flux check → persistance** (`runCheckAndPersist`, `routes/doctor.js`)
— résout désormais le UUID de la chaîne via `upsertSource` **avant**
d'écrire les programmes, et le transmet à `insertPrograms`
(`models/programs.js`, nouveau paramètre `channelUuid`). Garanties
testées bout en bout : deux checks du même flux retombent toujours
sur le même UUID (stabilité — sinon chaque re-check créerait une
"chaîne" fantôme différente) ; un check par contenu collé (pas d'URL,
donc pas de fiche source résolvable) reçoit honnêtement `channel_uuid:
null`, pas une valeur fabriquée.

**Les trois routes d'import Ad Load** (`handleImportAdLoad`,
`handleImportAdLoadHourly`, `handleImportAdLoadBreaks`, plus la route
unifiée `handleImportAdLoadAuto`) résolvent aussi le UUID via
`resolveChannelUuidBestEffort()` avant persistance — best-effort,
jamais bloquant : un binding KV manquant ou un échec de résolution ne
doit jamais faire échouer l'import lui-même. Les trois fonctions
d'upsert (`upsertAdLoadDaily`/`Hourly`/`Breaks`) sont passées à une
signature objet `{channelId, channelUuid, rows}`, cohérente avec
`insertPrograms`.

**`POST /admin/migrate-channel-uuid`** (`routes/users.js`, réservé à
la clé maître) — rétro-remplit `channel_uuid` sur les quatre tables D1
déjà en production, en construisant la correspondance depuis le
catalogue `sources`. Chaque table est mise à jour par valeur de
`channel_id` **distincte** (un `UPDATE` par chaîne, pas par ligne) —
efficace même sur un historique volumineux. **Idempotente par
construction** : chaque `UPDATE` est borné à `WHERE channel_uuid IS
NULL`, donc relancer la migration ne retouche jamais une ligne déjà
migrée. **Ne perd jamais de données** : un `channel_id` sans fiche
source correspondante (orphelin — ex. une chaîne supprimée du
catalogue depuis) reste tel quel partout, `channel_uuid` reste `NULL`
sur ces lignes plutôt que d'inventer une valeur, et le rapport de
réponse liste explicitement ces orphelins pour investigation humaine.
Une table cassée (schéma désynchronisé) rapporte sa propre erreur sans
interrompre la migration des trois autres.

**Un vrai risque de coupure de service trouvé et corrigé avant
livraison** — la première version de cette route *remplaçait* l'id
fournisseur par le UUID dans `users.channelIds` (la liste de contrôle
d'accès). Puisque les routes de lecture et le client n'envoient pas
encore le UUID (chantier restant, voir plus bas), ce remplacement
aurait coupé l'accès de tout utilisateur restreint à toutes ses
chaînes dès l'exécution de cette migration — jusqu'à ce que chaque
route et chaque appel client soient basculés en parfaite synchronisation.
Corrigé : le UUID est désormais **ajouté** à côté de l'id fournisseur
existant dans `channelIds`, jamais en remplacement — les deux formes
coexistent et `channelForbidden()` (`lib/http.js`, elle-même
inchangée : un simple `.includes()`) accepte l'une ou l'autre sans
distinction. Purement additif, donc jamais moins sûr qu'avant. Testé
explicitement : l'accès fonctionne qu'une route/un appel client envoie
encore l'ancien id ou déjà le nouveau UUID, et qu'un accès jamais
accordé reste bien refusé dans les deux cas — pas un élargissement
accidentel des permissions.

**Ce qui reste, volontairement pas commencé** — la bascule des routes
de lecture et du client vers l'UUID comme paramètre principal. Décision
délibérée plutôt qu'un oubli : avec le pont de compatibilité
maintenant en place côté accès (les deux formes fonctionnent), cette
bascule peut se faire progressivement, route par route et point d'appel
client par point d'appel client, sans fenêtre de risque — plutôt que
de tout changer d'un coup avec le risque réel d'en oublier un et de
casser un flux en production entre deux déploiements.

**Marche à suivre pour Cédric, dans cet ordre :**
```bash
# 1. Déployer cette version, puis appliquer la migration :
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0007_channel_uuid.sql

# 2. Rétro-remplir les données déjà en production (une seule fois,
#    mais sûr à rappeler si besoin de vérifier) :
curl -X POST -H "Authorization: Bearer TA_CLE_MAITRE" https://TON_WORKER.workers.dev/admin/migrate-channel-uuid
```

## Déploiement

Comme pour `es-shoppable`, `wrangler.toml` doit être passé explicitement
(`--config wrangler.toml`) — l'auto-détection échoue dans ce répertoire.

Provisionner la base D1 avant le premier déploiement (voir
"Persistance des programmes" ci-dessus) — sinon `/doctor` fonctionne
quand même (l'écriture D1 est best-effort), mais rien n'est persisté.

```bash
wrangler secret put DOCTOR_KEY --config wrangler.toml
npm run deploy
```

`DOCTOR_KEY` reste le passe-partout (voir "Gestion des utilisateurs"
ci-dessus). Sans elle — ni le KV utilisateurs provisionné — le endpoint
`/doctor` serait un proxy de fetch ouvert vers n'importe quelle URL.

Optionnel — `ADSERVING_API_KEY` (depuis 1.7.33), pour la carte "Taux
de remplissage Ad Server" de l'onglet Ads (voir plus bas) :

```bash
wrangler secret put ADSERVING_API_KEY --config wrangler.toml
```

**Depuis 1.7.36**, un second élément est requis pour que cette clé
serve à quelque chose en production : le binding de service
`ADSERVING` (déjà déclaré dans `wrangler.toml`, aucune commande
supplémentaire à lancer) vers le Worker `es-adserving`. Sans lui, un
`fetch()` direct entre deux Workers de la même zone Cloudflare
déclenche l'erreur 1042 ("Workers cannot fetch their own zone") —
exactement ce que Cédric a rencontré en production avant l'ajout de
ce binding. Un simple redéploiement suffit à l'activer :

```bash
npm run deploy
```

Sans clé ni binding, la carte reste fonctionnelle mais dégrade
proprement — une vraie heatmap s'affiche quand même (tout en
`NO_REQUEST`), avec un avertissement explicite nommant la cause
exacte plutôt qu'une erreur silencieuse.

## API

`POST /doctor`
Header : `Authorization: Bearer <DOCTOR_KEY>`
Corps : `{"url": "https://..."}` **ou** `{"content": "<xml ou json brut>"}`

Réponse :
```json
{
  "format": "okast_json | xmltv_generic | xmltv_playout | unknown",
  "valid": true,
  "channel": { "format": "...", "channel_id": "...", "channel_name": "..." },
  "summary": { "program_count": 42, "...": "..." },
  "issues": [{ "severity": "error|warning|info", "code": "...", "message": "..." }],
  "pivot_sample": [ /* 3 premiers programmes au format pivot */ ]
}
```

## Formats supportés et particularités connues

- **OKAST JSON natif** — `id` = UUID media OKAST (réconciliable directement
  avec `Content UUID`). Le champ `duration` est régulièrement incohérent
  avec `end_time - start_time` ; Doctor calcule toujours la durée réelle
  depuis start/end et ne signale `duration` que comme avertissement agrégé,
  sauf le cas `duration:0` avec un vrai créneau (erreur — bug confirmé en
  prod).
- **XMLTV générique** (ex. flux partenaire "World of Freesports") — identifiant
  dans `episode-num[@system=assetID]`, namespace différent de l'UUID OKAST ;
  nécessite une table de correspondance externe pour réconcilier avec
  `Content UUID`.
- **XMLTV Playout** (`xmltv_playout`, détecté par la présence de
  `<id>`/`<subtitle>` sans tiret sur le premier programme — pas par le
  nom du fournisseur) — au lieu de `<sub-title>`/`<episode-num>` du
  flavor générique. Deux flux réels confirmés avec cette forme : un
  échantillon "Canal 32 Playout" et un flux TV Monaco exporté via
  "Okast Channels Playout" — les deux partagent le mot "Playout", pas
  la marque, d'où le nom (renommé depuis `xmltv_canal32` en 1.5.24,
  qui laissait croire à tort à une détection par marque). Les `<id>`
  vus jusqu'ici mélangent des identifiants de type Airtable (`rec...`),
  des hash générés (`epg_...`), et des références internes non
  reconnues (ex. `PR-0000003451` chez TV Monaco — classées `unknown`,
  pas une perte de donnée, juste un schéma jamais rencontré). Certains
  items "permanents" (ex. Éphéméride) ont `start == stop` par design —
  Doctor le signale en erreur (résolution "en cours de diffusion"
  impossible) tout en notant que c'est probablement volontaire.
- **Horodatages `start`/`stop`** — deux formes réelles gérées :
  ISO-8601-ish (`2026-08-19T00:35:28.000+0000`, la forme vue dans nos
  fixtures INWLD/TVM/Canal32) et le format numérique brut défini par
  la spec XMLTV elle-même (`20260821065936 +0200`, sans séparateurs —
  confirmé cassé silencieusement jusqu'en 1.5.28, chaque programme
  d'un tel flux remontait en "horaire manquant" à tort). `parseXmltvTimestamp()`
  essaie d'abord le format ISO, retombe sur le décodage manuel du
  format numérique sinon ; timezone absente traitée comme UTC par
  convention (la spec ne tranche pas ce cas).
- **`<title>`/`<subtitle>`/`<desc>`/`<icon>` en plusieurs exemplaires**
  (un par langue, ou artwork multiple) — si le premier exemplaire est
  vide (`<title lang="en"></title>`) et qu'un suivant contient le vrai
  contenu, celui-ci est utilisé plutôt que de renvoyer une valeur
  vide. Confirmé sur un vrai flux où cela produisait à tort des
  programmes "sans titre". Pour `<icon>`, src et dimensions sont
  toujours lus depuis la même balise choisie, jamais mélangés entre
  deux icônes différentes.

## Métadonnées étendues (schéma pivot)

En plus des champs de base, le schéma pivot porte (XMLTV uniquement —
OKAST JSON natif n'a pas d'équivalent connu pour ces champs, mis à
`null`) :

- **`rating`** (`{system, value}` ou `null`) — deux formes réelles
  rencontrées : conforme DTD (`<rating system="TVPG"><value>TV-G</value></rating>`)
  et forme simplifiée de Canal32 (`<rating>3</rating>`, texte brut sans
  système ni `<value>`).
- **`production_date`** — `<date>`, normalisé en `"YYYY"`, `"YYYY-MM"`
  ou `"YYYY-MM-DD"` selon la précision fournie par la source.
- **`episode`** (`{season, episode, part: {index, total}|null}` ou
  `null`) — `<episode-num system="xmltv_ns">`, format
  `saison.épisode.partie` zéro-indexé selon la spec XMLTV, converti en
  1-indexé pour l'affichage. Chaque composant peut aussi être une
  plage `N/M` ("partie N sur M") — seul `N` compte pour la valeur
  elle-même, `M` alimente `part.total`. Absent des flux Canal32 vus
  jusqu'ici (toujours `null` pour ce flavor).
- **`image_width`/`image_height`** — attributs de la première balise
  `<icon>` (même nœud que `image_url`).

Le regroupement franchise/série (voir section ADN ci-dessus) consomme
déjà `episode` comme signal de corroboration. Rating mix et complétude
étendue restent à construire — la donnée est disponible dans le pivot,
son exploitation reste Phase D.

## Prochaines étapes suggérées

- Couverture shoppable superposée sur la vue hebdomadaire (croisement
  avec les Placements Airtable — hors de portée sans accès à cette
  base depuis ce Worker)
- Réconciliateur d'ID (assetID / rec.../ UUID OKAST → Content UUID)
- Extracteur de partenariats (scan des `desc` pour "en partenariat avec X")
- Résolveur "now playing" → placement actif

## Onglet Stream — lecture mesurée, SCTE-35 et loudness (refondu en 1.9.102–1.9.108)

L'onglet joue le flux de la chaîne (`player_url`) **dans le navigateur**
avec Shaka Player (chargé à la demande depuis cdnjs, jamais au
chargement de la page) et mesure la lecture réelle. Il remplace
l'ancienne « analyse statique » côté serveur (parsing de playlists et
de segments), retirée en 1.9.108 : routes `/channel-stream-check`,
`-latest`, `-history`, `-manifest`, libs `stream-analyzer`,
`hls-playlist`, `fmp4`, table `stream_checks` (supprimée par la
migration `0022`). Le CDN doit autoriser la lecture depuis la page
(CORS) ; sinon l'erreur est diagnostiquée (CORS / injoignable / HTTP).

Trois sous-onglets :

- **Lecteur & QoE** — lecteur à barre de contrôle propre (durée du
  direct correcte), tuiles 1re image / mises en tampon / images perdues
  / bascules ABR (avec la suite des résolutions) / débit estimé /
  tampon, deux graphes SVG (débit estimé et joué avec marqueurs de
  bascule ; niveau de tampon avec zones rouges de lecture figée),
  sélecteur de qualité, et un inspecteur : vue d'ensemble, pistes,
  réseau (statut, échecs en rouge), manifest, appareil, journal.
  « Terminer et enregistrer » ajoute la session à l'historique,
  « Abandonner » ne garde rien (sessions de moins de 10 s ignorées).
- **SCTE & loudness** — loudness EBU R128 mesuré sur l'audio lu
  (intégré, court terme, pic, plage LRA, niveau par canal, cible
  −23 ± 1 LUFS) ; marqueurs SCTE-35 lus dans les segments MPEG-TS et
  les tags HLS ; rapprochement avec les coupures du calendrier importé
  (OK à 10 s, décalé jusqu'à 90 s, absent, à venir).
- **Historique** — recommandations calculées sur les sessions des 15
  derniers jours, quatre tendances (démarrage médian, mises en tampon
  par heure, débit joué, loudness médian) et le tableau des sessions
  avec détail dépliable et export JSON.

Les marqueurs vus alimentent aussi la **Frise** (seconde ligne de points
sous les coupures importées ; une coupure du calendrier sans marqueur
pendant une session observée apparaît en rouge).

Stockage : `stream_sessions` (migration `0020`) et `stream_scte_events`
(migration `0021`), rétention **15 jours** avec purge quotidienne.

```bash
# Sessions de lecture enregistrées pour une chaîne
curl -H "Authorization: Bearer <KEY>" \
  "https://es-epgdoctor.cedric-monnier.workers.dev/channel-stream-sessions?channel_id=CANAL32"

# Marqueurs SCTE-35 vus et plages observées (fenêtre de 8 jours max)
curl -H "Authorization: Bearer <KEY>" \
  "https://es-epgdoctor.cedric-monnier.workers.dev/channel-stream-scte?channel_id=CANAL32&since=2026-10-20T00:00:00Z&until=2026-10-21T00:00:00Z"
```

Même palier d'auth que `/channel-refresh` : scopé aux chaînes
accessibles à la clé utilisée (`channelForbidden`).

## Monétisation exposée en lecture sur REST + MCP, et audit des deux surfaces (depuis 1.9.73)

Cédric : "il faut mettre a jour nos apis web et le MCP afin de pouvoir
exposer (en lecture) les nouvelles données de meonetisation et els
outils. refait au passge une analyse de ces apis et tools MCP pour
verifier tout changement dans nos formats, appels et data." REST
(`routes/v1-api.js`) et MCP (`lib/mcp-server.js`) sont censés décrire
les mêmes opérations sur les mêmes données via deux protocoles
différents ; cette demande a servi de prétexte pour vérifier qu'ils
n'avaient pas dérivé l'un de l'autre — ce qui a effectivement trouvé
trois problèmes réels, en plus de la nouvelle exposition demandée.

**`GET /v1/api/channels/monetization` + outil MCP `get_channel_monetization`.**
Nouveau scope `monetization:read`. Réutilise directement
`getMonetizationDaily`/`getMonetizationPlatforms`
(`models/monetization.js`) et `computeMonetizationStats`
(`lib/monetization.js`) — les mêmes fonctions que l'onglet interne
Monétisation. Revenus réels importés (Rakuten aujourd'hui, d'autres
plateformes prévues) — à distinguer de `get_channel_ad_load` /
`ad-load:read`, qui reste de l'inventaire publicitaire structurel,
jamais du revenu. Réponse : `{ data: { channel_id, stats, platforms,
platform_labels }, meta: { platform } }` — `stats` est `null`,
honnêtement, tant que la chaîne n'a aucune ligne importée ; `platform`
(query param, optionnel, défaut `"all"`) filtre sur une seule
plateforme, `platforms` liste toujours l'ensemble réellement importé
pour la chaîne, indépendamment du filtre demandé. `channel_id` ou
`channel_uuid` accepté, même convention que partout ailleurs. L'outil
MCP est le miroir exact, même scope vérifié en mode `mcp`. Ajouté au
catalogue `API_ENDPOINTS` (`lib/api-docs.js`) — répercuté
automatiquement dans l'OpenAPI, la doc HTML et Postman générés.

**Trois dérives trouvées entre REST et MCP :**

1. **Un vrai bug de production** : `get_channel_programs` (MCP) appelle
   `getContentIabTagsForTitles` pour l'enrichissement `content:read`,
   exactement comme son équivalent REST — mais cette fonction n'était
   jamais importée dans `lib/mcp-server.js`. Tout appel MCP avec
   `content:read` levait un `ReferenceError` non attrapé, un crash
   protocole plutôt qu'une erreur d'outil propre. Passé inaperçu parce
   que le fixture de test existant ne portait jamais ce scope. Corrigé,
   avec un nouveau test qui prouve l'exécution réelle du chemin de
   code, pas seulement l'absence de crash.
2. **`channel_uuid` jamais porté côté MCP** malgré la décision du
   1.8.18 côté REST ("je veux modifier l'api pour que cela soit basé
   sur l'uuid, sa persistance est garantie"). Tous les outils
   scopés à une chaîne acceptent désormais `channel_uuid` en
   alternative (résolu via le nouveau `resolveChannelIdOrThrow`, qui
   réutilise `resolveChannelId`, `models/sources.js`) ; `list_channels`
   expose aussi `channel_uuid` dans son résultat, comme REST depuis le
   1.8.18.
3. **`content:read`/`monetization:read` invisibles depuis l'admin** —
   `content:read` était pleinement fonctionnel côté backend (REST et
   MCP) mais sans case à cocher dans le formulaire de création de clé
   (`tab-api-mcp.js`), donc jamais réellement accordable. Ajoutées
   toutes les deux ; `content:write`, en revanche, n'a délibérément pas
   de case — aucune route ni outil MCP n'impose ce scope nulle part.

**Tests** — `npm install` a résolu pour de bon les deux dépendances
(`fast-xml-parser`, `jsdom`) qui masquaient jusqu'ici 35 des 176
scripts de la suite dans ce bac à sable ; les nouveaux tests
(`scripts/verify-v1-api-monetization.mjs`, extension de
`scripts/verify-mcp-server.mjs`) ont donc pu être réellement exécutés,
pas seulement raisonnés à la main. Voir CHANGELOG.md (1.9.73) pour le
détail complet.

## Intégration Broadpeak SSAI : serviceId par chaîne, REST/MCP, heatmap réelle à l'heure (depuis 1.9.74)

Suite directe de l'analyse ponctuelle de la consommation SSAI Broadpeak
de Spica Adrenaline (récupérée via un `curl` manuel contre l'API
Broadpeak, avec un token et un `serviceId` fournis en direct). Cédric :
"oui il faut integrer et industrialiser. ajouter a chaque chaine
l'option (SSAI brodpeak avec le numero de serviceID). Alors pour les
chaiens, comme spica qui ont cela, on peut raffiner notre heatmap et
redescendr à l'heure plutôt que la journée." Ce curl ponctuel devient un
vrai client permanent, un champ de configuration par chaîne, et une
nouvelle heatmap heure par heure alimentée par des données Broadpeak
réelles — jamais une estimation.

**Configuration par chaîne.** Chaque source (`models/sources.js`) porte
un `broadpeakServiceId` optionnel (`null` par défaut, préservé à chaque
re-check), au même endroit que `logoUrl`/`playerUrl`. Un champ "Accès
SSAI Broadpeak (serviceId)" dans la fiche de vérification d'une chaîne
(`tab-check.js`) permet de le renseigner ou de l'effacer — laissé vide
pour l'immense majorité des chaînes, qui n'ont pas d'accès direct à
Broadpeak. `PATCH` sur la route de mise à jour de source accepte
désormais `broadpeak_service_id` (nombre ou `null`).

**`lib/broadpeak.js` — `fetchBroadpeakConsumption`.** Un seul token
Broadpeak, tenant-wide (`BROADPEAK_TOKEN`, secret Cloudflare Worker,
documenté dans `wrangler.toml`) — seul le paramètre `serviceIds` varie
par chaîne. Même convention "best-effort, ne lève jamais" que
`lib/adserving-api.js` : retourne toujours `{ data, error }`, jamais une
exception. Interroge `groupBy=hour` sur `adInsertionsChart`/
`adImpressionsChart` — Broadpeak renvoie toujours une série complète
(des vrais `0` explicites sur les heures silencieuses, jamais un trou),
ce qui permet à `lib/ssai-heatmap.js` de distinguer un vrai zéro d'une
heure sans donnée (`null`).

**Nouvelle carte dans l'onglet Monétisation** : "Publicité réelle heure
par heure (SSAI Broadpeak)", une grille 7×24 séparée du calendrier
journalier de revenus Rakuten (celui-ci reste quotidien, c'est la
granularité de son propre import) — même mécanique `hm-grid` que les
heatmaps Analyse/Ad Load, nouveau ramp de couleur teal `ssai` dans
`client/heatmap.js`. Trois états honnêtes : chaîne sans accès Broadpeak
configuré (carte masquée, pas une erreur), accès configuré mais
Broadpeak injoignable (avertissement explicite), et succès (grille
réelle).

**Exposé en lecture** sur `GET /channel-ssai-heatmap` (interne), `GET
/v1/api/channels/ssai-heatmap` (scope `monetization:read`, 10ᵉ endpoint
du catalogue `API_ENDPOINTS`) et l'outil MCP `get_channel_ssai_heatmap`
— les trois surfaces appellent la même logique sous-jacente.
`channel_id`/`channel_uuid` acceptés, même convention que partout
ailleurs.

**Tests** — `scripts/verify-ssai-broadpeak.mjs` (nouveau, 47
vérifications) : client Broadpeak, builder de heatmap, modèle de
source, et les trois surfaces dans leurs trois états. Voir
CHANGELOG.md (1.9.74) pour le détail complet.

## get_channel_monetization et get_channel_ad_load cross-référencent le vrai SSAI Broadpeak (depuis 1.9.76)

Cédric, juste après avoir confirmé que l'intégration Broadpeak SSAI
fonctionne en production : "il faut du coup revoir MCP et api pour
prendre en compte cela et retourner des infos differentes selon les
demandes." Portée clarifiée en échangeant dessus : enrichir
`get_channel_monetization` (revenu) et `get_channel_ad_load`
(inventaire planifié) avec les vraies données Broadpeak — REST et MCP
uniquement, l'onglet interne n'est pas concerné.

**`fetchSsaiCrossReference`** (`lib/broadpeak.js`), un seul helper
partagé par les quatre points d'entrée (REST + MCP × les deux outils).
Distingue deux questions indépendantes, même discipline "trois états
honnêtes" que `get_channel_ssai_heatmap` : `configured` (une simple
lecture KV, toujours résolue même sans période à comparer — jamais
confondre "pas d'accès Broadpeak" avec "accès configuré mais rien à
comparer pour l'instant") et `totals`/`warning` (tentés seulement quand
une vraie période existe ET que la chaîne est configurée). Nouveau
`sumBroadpeakTotals` additionne les `*Chart` bruts de Broadpeak en
totaux simples, zéros réels préservés.

**`get_channel_ad_load`** : `data.ssai_totals` ajoute les vraies
insertions/impressions Broadpeak sur EXACTEMENT la même période que
`data.stats.period` (l'inventaire d'avails planifiés) — un vrai taux de
remplissage (insertions réelles ÷ avails planifiés) devient calculable,
depuis une source différente de `get_channel_ad_fill_rate` (décisions
Ad Server, pas SSAI).

**`get_channel_monetization`** : même ajout, aligné sur la période de
revenu réellement importée — permet un vrai rapprochement revenu ÷
activité publicitaire réelle (ex. un eCPM sur impressions réelles, pas
seulement déclarées par le partenaire).

`API_ENDPOINTS` (`lib/api-docs.js`) mis à jour pour les deux endpoints
— répercuté automatiquement dans l'OpenAPI, la doc HTML et Postman
générés.

**Tests** — trois niveaux : unitaire (`verify-ssai-broadpeak.mjs`,
+9), REST (`verify-v1-api-monetization.mjs` +6,
`verify-v1-api-widgets.mjs` +4), MCP (`verify-mcp-server.mjs` +6). Voir
CHANGELOG.md (1.9.76) pour le détail complet.

## Broadpeak SSAI multi-plateforme : une chaîne peut avoir plusieurs serviceId, un par plateforme de distribution (depuis 1.9.78)

Cédric, juste après avoir livré la version à un seul
`broadpeakServiceId` par chaîne : "chaque chaine avec BPK est donc
distribuable sur plusieurs plateforems. j'ai des codes service ID
differents dans ce cas la. voici une liste de plateforme: Rakuten TV;
Xiaomi TV+, TCL, Plex" — un seul numéro par chaîne n'était donc jamais
vraiment suffisant.

**Modèle de données.** `broadpeakServiceId` (un nombre) est remplacé par
`broadpeakServices` (un tableau `{platform, serviceId}`) comme nouvelle
source de vérité. `getSourceBroadpeakServices` (`models/sources.js`) est
le seul point de lecture dans toute l'app — un vrai tableau
`broadpeakServices` non vide l'emporte ; sinon, replis sur l'ancien
`broadpeakServiceId` (une seule entrée, plateforme `null`) ; sinon, `[]`.
L'ancien champ n'est **jamais** migré ni effacé en place — une chaîne
jamais retouchée par le nouvel éditeur continue de fonctionner
exactement comme avant, sans script de migration ni ressaisie forcée.
`updateSourceBroadpeakServices` remplace le tableau en bloc (comme
`updateSourceLogo`/`updateSourcePlayerUrl`) ; `updateSourceBroadpeakServiceId`
(l'ancienne fonction à un seul nombre) est supprimée, plus aucun appelant
ne l'utilise.

**Admin (onglet Vérifier, `tab-check.js` + `client/sources.js`,
généré).** Le champ "Accès SSAI Broadpeak" devient un éditeur à
plusieurs lignes : une ligne par plateforme (nom + serviceId), un bouton
"+ Ajouter une plateforme", des suggestions (`<datalist>`) Rakuten TV /
Xiaomi TV+ / TCL / Plex, un bouton de suppression par ligne. Validation
côté client avant l'enregistrement : chaque ligne non vide doit avoir un
nom de plateforme ET un serviceId numérique valide — une chaîne encore
sur l'ancien champ voit sa ligne pré-remplie avec un libellé "Plateforme
principale" par défaut, pour ne jamais casser une config existante au
premier clic sur Enregistrer sans rien modifier.

**`lib/broadpeak.js` — deux helpers partagés, étendus pour le
multi-plateforme.** `fetchSsaiCrossReference` interroge maintenant
TOUTES les plateformes configurées en parallèle, additionne uniquement
celles qui réussissent dans `totals` (le contrat REST/MCP `ssai_totals`
existant ne change pas de forme), et ajoute un nouveau champ additif
`by_platform` (le détail par plateforme — `platform`, `service_id`,
`warning`, `totals`). Une plateforme en échec n'annule jamais la
réponse entière — son absence de `totals` est visible individuellement
dans `by_platform`, et le `warning` global ne nomme que les plateformes
en échec. Nouveau `fetchSsaiHeatmap(env, channelId, weekStartMs,
platformParam)` — partagé par les trois surfaces de lecture de la
heatmap (route interne, REST, MCP) : combine toutes les plateformes
configurées par défaut (`mergeSsaiHeatmaps`, `lib/ssai-heatmap.js` — une
case ne reste vide que si AUCUNE plateforme n'a de donnée pour ce
créneau, jamais un faux zéro dès qu'une seule plateforme en a une), ou
isole une plateforme précise si `platformParam` correspond exactement à
un nom configuré (sinon `invalidPlatform: true`, jamais une grille vide
silencieuse).

**Heatmap SSAI horaire (onglet Monétisation, `monetization-view.js`).**
Nouveau sélecteur `#ssaiHmPlatformSelect`, masqué par défaut et affiché
uniquement quand la chaîne a plus d'une plateforme configurée (même
convention "n'afficher que si > 1" que le sélecteur de plateforme de
revenu existant). Réinitialisé à "Toutes les plateformes" à chaque
changement de chaîne, pour ne jamais envoyer le nom d'une plateforme qui
n'existe pas pour la nouvelle chaîne affichée.

**API / MCP.** `get_channel_ad_load` et `get_channel_monetization`
(REST + MCP) gagnent le champ additif `ssai_by_platform`
(`ssai_totals`/`ssai_configured`/`ssai_warning` inchangés).
`get_channel_ssai_heatmap` (route interne `GET /channel-ssai-heatmap`,
REST `GET /v1/api/channels/ssai-heatmap`, outil MCP) gagne un paramètre
`platform` optionnel ; le champ `service_id` (singulier) disparaît,
remplacé par `platforms` (liste des plateformes configurées) et
`platform` (laquelle cette réponse représente précisément — un nom ou
`"all"`). `API_ENDPOINTS`/`lib/api-docs.js` mis à jour — répercuté
automatiquement dans l'OpenAPI, la doc HTML et Postman générés.

**Tests** — `scripts/verify-ssai-broadpeak.mjs` réécrit pour le nouveau
modèle multi-plateforme (fixtures `broadpeakServices`, couverture du
repli legacy, `mergeSsaiHeatmaps`, sélection/combinaison de plateforme,
plateforme inconnue → 400/erreur claire), plus une extension ciblée de
`verify-v1-api-widgets.mjs`, `verify-v1-api-monetization.mjs` et
`verify-mcp-server.mjs` pour couvrir `ssai_by_platform`. Voir
CHANGELOG.md (1.9.78) pour le détail complet.
