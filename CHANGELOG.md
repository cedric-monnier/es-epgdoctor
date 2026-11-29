# Changelog — es-epgdoctor

Numérotation `1.x.x`. Convention : le patch (3ᵉ chiffre) s'incrémente à
chaque changement livré ; le minor (2ᵉ chiffre) ne bouge que sur
instruction explicite de Cédric. Le numéro affiché dans le pied de page
de l'app (`src/version.js`) doit toujours correspondre à la dernière
entrée ci-dessous.

## 1.10.94 — Heure locale : les textes « UTC » suivent enfin le fuseau choisi

Cédric, 2026-11-29 : « j'ai mis l'interface en heure locale, toutefois j'ai toujours des heures affichées en UTC dans la UI ».
- Cause : en mode heure locale, `t()` remplace le mot « UTC » des libellés par le fuseau affiché (CET…), mais la regex `/\bUTC\b/` était écrite dans un gabarit JS entre backticks (`i18n.js`) où `\b` devient un caractère « retour arrière » : elle ne correspondait jamais, donc tous les textes restaient en « UTC » (aide de la frise « Times in UTC… », aide de la vue semaine, titre du saut de date, colonnes « Heure (UTC) » du player, etc.).
- Correction : `\\b` dans `src/frontend/client/i18n.js`. Les heures elles-mêmes (frise, détail, semaine) étaient déjà converties ; seuls les libellés étaient faux. Le libellé « UTC » du sélecteur de fuseau et le texte des totaux bruts Broadpeak (réellement en UTC) ne changent pas.
- Le test balaie aussi tous les modules client à la recherche d'un caractère « retour arrière » : aucun autre cas.
- Test : `scripts/verify-i18n-utc-label.mjs`.

## 1.10.93 — Relecture des EPG toutes les 6 heures

Cédric, 2026-11-27 : « on devrait relire les EPG plus souvent ».
- Le rafraîchissement des sources EPG passe de **1 fois par jour** (04:00 UTC) à **4 fois par jour** : 04:00, 10:00, 16:00 et 22:00 UTC (05:00, 11:00, 17:00 et 23:00 en heure de Paris l'hiver).
- Nouveau déclencheur `0 10,16,22 * * *` : relecture de toutes les sources + contrôle de couverture EPG, comme à 04:00. La synchro des ad breaks OKAST et le nettoyage de rétention (03:00) restent quotidiens.
- Conséquences à connaître : avec l'alerte Slack dès le premier échec (1.10.90), une source qui tombe est signalée au plus tard 6 h après au lieu de 24 h ; le contrôle de fraîcheur (36 h) et le résumé de 06:00 UTC ne changent pas. La base D1 (345 Mo sur 500 au 27/11) reçoit davantage de relectures : le nettoyage des relevés redondants qui suit chaque contrôle limite la croissance aux vrais changements, mais la taille est à surveiller (alerte Slack à 70 % puis 90 %).
- Retour arrière : retirer `"0 10,16,22 * * *"` de `crons` dans `wrangler.toml`.
- Test : `scripts/verify-refresh-every-6h.mjs`.

## 1.10.92 — Analyse, tableau « Programmes » : vignette et détail au clic

Cédric, 2026-11-27 : « vue analyse, quand tu affiches des programmes avec un problème, ajoute comme partout ailleurs son image et affiche au clic les infos détaillées ».
- Chaque ligne du tableau des programmes avec problème (filtres « Sans image », « ID non résolu », etc.) affiche maintenant la **vignette** du programme (carré gris si pas d'image), puis le titre avec ses pastilles de problème, la date et la catégorie, et un chevron.
- Au **clic**, la ligne s'ouvre sur le même panneau de détail que la frise, le DNA et la vue semaine : visuel 16:9, titre, sous-titre, début → fin, durée, genre, description, rappel des problèmes détectés. Un second clic le referme.
- Le rapport transporte la description de chaque programme (raccourcie à 500 caractères pour ne pas alourdir la réponse).
- Source : `scripts/client-src/programs-table.mjs` (module régénéré), style `.prog-row .repeated-thumb` / `.prog-row-main` dans `styles.js`, réutilisation de `toggleRepeatedItem` et des classes `tl-details*`.
- Test : `scripts/verify-programs-table-details.mjs`.

## 1.10.91 — Une même source EPG ne peut exister qu'une fois (blocage + fusion des doublons)

Cédric, 2026-11-27 : « il y a plusieurs doublons sur les chaînes CGTN, cela ne devrait pas être possible. On ne doit pas pouvoir avoir deux chaînes avec le même EPG source ».
- Cause : le contrôle de doublon comparait l'adresse exacte ; les fiches CGTN (une par plateforme, créées avant la sélection multiple des plateformes) ne diffèrent que par un paramètre (`days=7` / `days=14`, `format=display`), donc passaient pour des sources distinctes. Résultat : 12 entrées pour 6 chaînes réelles.
- Blocage : deux fiches sont la **même source** si leur adresse ne diffère que par `days`, ou si elles ont le même identifiant de chaîne chez le fournisseur sur le même serveur. Un nouveau contrôle sur une telle adresse retombe sur la fiche existante (qui garde son adresse) au lieu d'en créer une seconde.
- Fusion des doublons existants : `POST /admin/merge-duplicate-sources` (master). **Sans corps, ou `{"dry_run": true}` : simple plan, rien n'est modifié.** `{"dry_run": false}` exécute : la fiche qui porte des données est conservée, les plateformes de distribution et les réglages manquants (logo, lecteur, FAST OKAST, Broadpeak) sont repris des doublons, les listes d'accès des comptes qui citaient un doublon reçoivent la fiche conservée, puis le doublon est supprimé.
- Prudence : un doublon n'est supprimé **que s'il n'a aucune ligne en base** sous son propre identifiant ; sinon il est laissé et signalé. `deleteSourceAndAllData` n'est jamais utilisée pour cela (elle supprime aussi par channel_id, partagé avec la fiche conservée). Les clés API/MCP ne sont pas réécrites.
- Tests : `scripts/verify-source-duplicates.mjs` (nouveau) ; `verify-okast-adbreaks.mjs` adapté (créer une 2ᵉ fiche pour la même source n'est plus possible, le cas d'une fiche ancienne en double reste couvert).

## 1.10.90 — Alerte Slack « source EPG en échec » dès le premier échec

Cédric, 2026-11-27 : « franchement, si un EPG ne répond pas il ne faut pas attendre si longtemps ! je pense que ce mécanisme n'est pas le bon ».
- Cause du retard constaté : l'alerte exigeait 2 actualisations quotidiennes de suite en échec ; les chaînes CGTN, tombées le 27/11 à 04:01, n'auraient été signalées que le 28/11, alors que le résumé de 07:30 les comptait déjà dans « 17 en échec » sans les nommer.
- Seuil ramené à **1** (`FETCH_FAILED_THRESHOLD`) : un message groupé part au premier contrôle en échec, une seule fois par incident, puis un message de récupération.
- Le message donne la **cause** de chaque source (par ex. « La source a répondu 500 … »), URL et jetons masqués, 160 caractères max.
- À partir de 5 sources en échec au même contrôle, le titre ajoute « panne probable côté fournisseur » (`FETCH_SYSTEMIC_COUNT`) : un seul message, pas un par chaîne.
- Résumé quotidien : liste jusqu'à 12 sources en échec (au lieu de 6) avec le nombre de jours de suite.
- Test : `scripts/verify-slack-notifications.mjs` complété (premier échec, message groupé, masquage des URL, silence le lendemain).

## 1.10.89 — Plage horaire nulle (bandeaux permanents) : avertissement au lieu d'erreur

Cédric, 2026-11-27 : « ok » (après l'analyse des erreurs de N7 TV / TELENANTES et LoveTV Historia y Vida, causées par des éléments sans durée).
- `INVALID_TIME_RANGE` (fin ≤ début avec des dates valides, typiquement un bandeau ou ticker « permanent ») passe d'**erreur** à **avertissement** : la chaîne n'est plus marquée en erreur (point rouge) pour cela, l'information reste visible dans les anomalies et la règle « Plages horaires invalides » passe à « warn ».
- Inchangé : des dates illisibles (non analysables) restent une erreur, ainsi que l'horaire manquant et la durée zéro.
- Test : `scripts/verify-invalid-time-range-severity.mjs`.
- À noter : les chaînes CGTN (500 côté source FIRE_TV de CGTN) et TV8 (flux vide) restent en erreur, ce sont des pannes de source et non une règle de validation.

## 1.10.88 — Connecteur EPG Master : cause de l'erreur d'une chaîne (`error_summary`)

Cédric, 2026-11-26 : « oui » (exposer la cause des erreurs dans le connecteur, pour la lire sans passer par l'interface).
- `list_channels` et les autres sorties de chaîne du connecteur MCP renvoient maintenant `error_summary` à côté de `has_errors` : `{count, items:[{code, message}]}` (3 premiers messages) quand la chaîne est en erreur, `null` sinon. Même contenu que l'infobulle du point rouge de l'application.
- Lecture seule, aucun changement de comportement. Après déploiement, rafraîchir le connecteur EPG Master pour que le nouveau champ apparaisse.
- Test : `scripts/verify-error-reason.mjs` complété.

## 1.10.87 — `lib/adload.js` et `routes/adload.js` découpés (aucun changement de comportement)

Suite de la demande de Cédric (2026-11-25) : « je suis soucieux sur la taille des fichiers, on avait essayé d'être bien modulaire dans ce dev ».
- `src/lib/adload.js` (1 139 lignes) devient une façade qui ré-exporte `adload-csv.js` (lecture des CSV, fuseaux horaires, détection du format), `adload-stats.js` (statistiques, agrégats, tendances, espacement des coupures) et `adload-heatmap.js` (heatmaps d'ad load et de remplissage).
- `src/routes/adload.js` (947 lignes) devient une façade qui ré-exporte `adload-read.js` (routes de lecture, constructeurs de réponse, croisement EPG) et `adload-import.js` (imports CSV et as-run, import automatique, suppression, synchronisation OKAST).
- Code déplacé tel quel ; les imports existants (`../lib/adload.js`, `../routes/adload.js`) restent valables, aucun appelant ni test modifié. Les exports de la lib sont identiques ; côté routes, quatre petits éléments internes partagés entre les deux fichiers (`MAX_CSV_BYTES`, `DAY_MS`, `checkEpgCoverageWarning`, `resolveChannelUuidBestEffort`) sont désormais exportés.
- Les 230 scripts de vérification et `test.mjs` passent sans changement.

## 1.10.86 — `models/programs.js` découpé en quatre fichiers (aucun changement de comportement)

Suite de la demande de Cédric (2026-11-25) : « je suis soucieux sur la taille des fichiers, on avait essayé d'être bien modulaire dans ce dev ».
- `src/models/programs.js` (1 313 lignes) devient une façade de 20 lignes qui ré-exporte quatre fichiers : `programs-write.js` (95 lignes, `insertPrograms`), `programs-read.js` (533, lecture par fenêtre, dédoublonnage par cluster, résolution des chevauchements et leurs réglages `LOOP_CLUSTER_SPLIT` / `OVERLAP_TOLERANCE_MS`), `programs-stats.js` (237, stats de la base, dernières dates d'EPG, libellés, repères as-run) et `programs-cleanup.js` (457, rétention, doublons, relevés redondants).
- Code déplacé tel quel : les 25 exports sont les mêmes, tous les `import ... from '../models/programs.js'` restent valables, aucun appelant ni test modifié.
- Les 230 scripts de vérification et `test.mjs` passent sans changement.

## 1.10.85 — Générateur du client découpé en un fichier par module (aucun changement visible)

Cédric, 2026-11-25 : « je suis soucieux sur la taille des fichiers, on avait essayé d'être bien modulaire dans ce dev ».
- `scripts/generate-frontend-modules.mjs` (5 788 lignes, source unique de 13 modules client) est remplacé par un assembleur de 39 lignes ; chaque module a désormais son propre fichier source dans `scripts/client-src/` (`users`, `api-mcp`, `sources`, `issues-table`, `programs-table`, `doctor-run`, `sw-register`, `source-viewer`, `dna-view`, `timeline`, `week-view`, `heatmap`, `channels`). Le plus gros fait 1 180 lignes.
- Le texte de chaque source est repris tel quel (déplacement mécanique) : les 13 fichiers `src/frontend/client/*.js` régénérés sont **identiques octet par octet** à ceux de la 1.10.84. Aucun changement de comportement.
- Le générateur n'écrit plus dans un chemin absolu `/home/claude/...` : il écrit dans `src/frontend/client` du dépôt courant (ou dans le dossier passé en argument).
- Nouveau test `scripts/verify-generator-split.mjs` : régénère dans un dossier temporaire et compare chaque module au fichier committé (plus aucune dérive possible entre source et sortie). Les trois tests qui lisaient l'ancien fichier (`verify-kpi-card-tooltip`, `verify-week-monday-snap`, `verify-input-styles`) lisent maintenant `scripts/client-src/` via `scripts/lib/generator-source.mjs`.
- Usage inchangé : modifier `scripts/client-src/<module>.mjs`, puis `node scripts/generate-frontend-modules.mjs`.

## 1.10.84 — Disponibilité (plateformes de distribution) : sélecteur multiple

Cédric, 2026-11-25 : « le popup qui s'affiche ne marche pas très bien et surtout je ne peux pas ajouter plusieurs plateformes ici ».
- Cause : le champ texte avec liste de suggestions du navigateur (`datalist`) remplaçait tout le contenu du champ à chaque choix, donc impossible d'en cumuler plusieurs sans taper les virgules à la main.
- Remplacé par des pastilles à cocher (une par plateforme déjà utilisée par au moins une chaîne), plus un champ « Nouvelle plateforme » (Entrée ou bouton Ajouter ; plusieurs séparées par des virgules acceptées, doublons de casse écartés).
- « Enregistrer » envoie la sélection complète ; un texte saisi mais pas encore ajouté est pris en compte à l'enregistrement.
- Test : `scripts/verify-platform-picker.mjs`.

## 1.10.83 — Fournisseur en « 429 Too Many Requests » : reprise automatique et espacement

Cédric, 2026-11-25 : corps reçu `{"code":429,"message":"Too Many Requests"}` pour CGTN Global Biz et Discovering China.
- Cause : Radio Times limite le débit et le cron enchaîne toutes ses chaînes en quelques secondes. Le refus arrive parfois en HTTP 200 avec ce corps JSON : il était pris pour un flux illisible, d'où une « erreur » sans explication.
- Un corps JSON court `{code ≥ 400}` est désormais traité comme une erreur de la source (« La source a répondu 429 Too Many Requests »).
- Sur 429 : 2 reprises automatiques (attente 2 s puis 6 s). Les appels vers un même hôte sont espacés d'au moins 1,5 s.
- Un échec de récupération sur une chaîne déjà mémorisée enregistre maintenant sa raison sur la fiche (visible dans l'infobulle du point rouge).
- Test : `scripts/verify-rate-limit.mjs`.

## 1.10.82 — Chaînes en erreur : la raison est enregistrée et affichée

Cédric, 2026-11-25 : « les deux chaînes CGTN sont marquées en erreur mais sans explications ».
- Cause : la fiche chaîne ne gardait qu'un booléen `hasErrors` ; le détail des erreurs (`report.issues`) était perdu après chaque contrôle.
- Chaque contrôle (manuel ou cron) enregistre maintenant `errorSummary` (nombre d'erreurs + 3 premiers messages), effacé dès qu'un contrôle repasse au vert. Exposé aussi par l'API v1 (`error_summary`).
- Barre latérale : l'infobulle du point rouge liste les erreurs. En-tête d'analyse : le badge « Erreur » a la même infobulle et la raison s'affiche en clair sous le titre.
- Tant qu'une chaîne n'a pas été recontrôlée après le déploiement, l'infobulle indique « raison non enregistrée — cliquez sur Actualiser ».
- Test : `scripts/verify-error-reason.mjs`.

## 1.10.81 — Images des cartes : relais /img ; tests de la suite remis au vert

Cédric, 2026-11-24 : « pourquoi les images des programmes ne s'affichent pas ? » puis « ok, continue et fais la .81 ».
- Cause : les flux EPG tiers donnent souvent des images en `http://` (tv78 : `http://tv78.alterpop.fr/images/logo-tv78.png`) ou d'un hébergeur hors de la liste autorisée par la CSP du cadre de conversation ; la carte les écartait.
- Nouvelle route publique `GET /img?u=<url>&s=<signature>` (`src/lib/image-proxy.js`) : le Worker récupère l'image et la sert en https depuis `epg.europaspecials.eu`, avec cache de 24 h. Les cartes MCP (programmes, frise, rotation, format, daypart) réécrivent leurs `image_url` / `logo_url` vers ce relais ; les images des domaines déjà autorisés restent directes.
- Ce n'est pas un relais ouvert : URL signée en HMAC-SHA256 avec `DOCTOR_KEY` (seules les URLs mises par l'application dans une carte sont servies) ; http/https seulement, ports 80/443, jamais d'IP, de localhost ni de nom interne, redirections (3 max) revalidées ; réponse acceptée uniquement si c'est une image raster (pas de SVG), 2 Mo max, 5 s max ; `nosniff` et CSP vide.
- La CSP des cartes autorise désormais `https://epg.europaspecials.eu` en plus des anciens hébergeurs. Sans `DOCTOR_KEY`, les images hors domaines autorisés sont simplement omises (comportement d'avant).
- Limite connue : tv78 n'a qu'un seul visuel (son logo) pour tous ses programmes ; les cartes l'afficheront mais seront identiques entre elles.
- Suite de tests réparée (25 scripts en échec qui n'avaient pas suivi les évolutions de l'app : horloge de la liste, `dataset`/`setAttribute` des éléments factices, globaux `allDistributionPlatforms` et `tzShift`, audit déplacé dans son propre onglet en 1.10.75, format de date, domaine du serveur dans l'OpenAPI, pastille « pas de flux »). Nouveaux tests : `verify-image-proxy.mjs` (36 contrôles), `verify-sidebar-epg-date-refresh.mjs`.

## 1.10.80 — La date max d'EPG de la liste des chaînes suit enfin la réalité

Cédric, 2026-11-24 : « la date affichée dans la barre de navigation, pour chaque chaîne, ne correspond pas au dernier event réellement décrit dans l'EPG. Exemple : TV78, écrit en rouge 24/11 alors que la weekly view donne des programmes jusqu'au 25 complet ».
- Cause : la date de la liste (bandeau de gauche) venait d'un cache rempli une seule fois et jamais invalidé. Le cartouche « EPG available until » de l'Analyse recevait la date fraîche du serveur (25/11), mais la ligne de la liste gardait l'ancienne (24/11, donc en rouge « réserve basse »).
- Toute date fraîche reçue (check, Refresh, ouverture de la chaîne) met maintenant à jour le cache et repeint la ligne de la liste (`noteLatestEpgDate`).
- Le cache de la liste expire au bout de 2 min : une chaîne rafraîchie par le cron ou depuis un autre onglet se remet à jour sans recharger la page.
- Test : `scripts/verify-sidebar-epg-date-refresh.mjs`.

## 1.10.79 — Après analyse, la chaîne mémorisée est sélectionnée (champs complémentaires)

Cédric, 2026-11-24 : « l'analyse passe. par contre aucun moyen de sauver cette chaine et d'avoir les champs complémentaires post analyse ».
- La chaîne était bien mémorisée automatiquement côté serveur, mais le formulaire restait sur « — Nouveau lien — » : logo, lecteur, Broadpeak, plateformes et réglages OKAST ne s'affichent que pour une chaîne sélectionnée, donc restaient cachés.
- Désormais, après une analyse par URL réussie, la liste est rechargée et la chaîne qui vient d'être mémorisée est sélectionnée automatiquement : les champs complémentaires apparaissent tout de suite.
- Test `verify-select-saved-source-after-analysis.mjs`.

## 1.10.78 — Sources en IP nue : contournement du refus Cloudflare 1003

Cédric, 2026-11-24 : le diagnostic 1.10.77 sur http://49.233.55.102/xml?… répond `[server=cloudflare, cf-ray — « error code: 1003 »]`.
- Cause : ce n'est pas le serveur du fournisseur qui refuse, mais Cloudflare, qui interdit à un Worker d'appeler une IP nue (erreur 1003).
- Correctif : sur ce cas précis (403 cloudflare + 1003 + URL en IPv4), nouvel essai automatique via le nom DNS `49-233-55-102.sslip.io`, qui pointe vers la même IP. Un 403 venant réellement du serveur d'origine n'est pas contourné.
- Test `verify-ip-fetch-fallback.mjs`.

## 1.10.77 — Diagnostic du 403 : qui refuse vraiment ?

Cédric, 2026-11-24 : le fournisseur affirme que le port 80 est ouvert à tous et que le lien EPG complet ne renvoie pas de 403.
- Quand la source répond une erreur, le message ajoute désormais `[server=…, cf-ray, via=… — « début de la réponse »]` (en-têtes + 160 premiers caractères du corps). Cela distingue un refus de leur serveur d'un refus Cloudflare (ex. « error code: 1003 » pour une sortie Worker vers une IP nue).
- Message traduit FR/EN ; test ajouté dans `verify-fetch-error-i18n.mjs`.

## 1.10.76 — Champs numériques : style commun

Cédric, 2026-11-24 : « encore un input sans style » (cible d'espacement des coupures, Ad load) puis « repasse partout dans la UI ».
- Cause : la règle commune couvrait text/url/password/email/date/datetime-local mais jamais `type=number` (champ « Spacing target » et ID de service Broadpeak). La règle couvre maintenant aussi number, search, tel, time, month, week.
- Audit complet de l'UI : tous les types d'`<input>` du code sont couverts (checkbox/radio/file mis à part, ce dernier étant caché), les `<textarea>` et les 37 `<select>` aussi.
- Nouveau test `verify-input-styles.mjs` : échoue si un futur type d'input n'a pas de style commun.

## 1.10.75 — Journal d'accès dans une sous-page dédiée

Cédric, 2026-11-24 : « ca serait mieux d emettre ce graphb et les logs dans un tab dédié apres celui 'api &mcp keys', ca allege la page actuelle ».
- Le graphique des appels API/MCP et la liste des logs quittent la page « Clés API & MCP » pour une sous-page **« Journal d'accès »** placée juste après (zone Accès : Comptes / Clés API & MCP / Journal d'accès), réservée au master.
- Chargement **à l'ouverture** de la sous-page (plus au login) : moins de requêtes au démarrage.
- Tests : sous-navigation à 3 pages, chargement paresseux, graphique sur le nouveau markup.

## 1.10.74 — Audit MCP & REST : pagination par pages choisies + graphique des appels

Cédric, 2026-11-23 : « section MCP & rest api, il faut paginer les statistiques ! je voudrais aussi un graphique qui montre le nb d'appels API ou MCP ».
- **Pagination** : la liste affichait 200 lignes d'un coup. Désormais pages de 10 / 25 / 50 / 100 (25 par défaut, comme les autres tableaux de l'app), avec Précédent / Suivant **en haut et en bas** ; changer la taille ou un filtre revient à la page 1.
- **Graphique** « Appels par heure (48 dernières heures) » au-dessus de la liste : barres empilées REST API (bleu) / MCP (jaune), une barre par heure, infobulle au survol (appels API, MCP, erreurs), légende avec totaux (API, MCP, total, erreurs en rouge si > 0). Il suit les mêmes filtres que la liste (canal, statut, endpoint).
- Nouvelle route maître `GET /admin/api-keys/audit/stats` (agrégat SQL par heure UTC et par canal, sans charger les lignes) ; la rétention reste de 48 h.
- Tests : `scripts/verify-access-audit-chart.mjs` (agrégats, filtres, route, graphique, taille de page, pagination haut) ; `verify-access-audit-client-pagination.mjs` ajusté (la requête de stats est distincte du suivi des pages).

## 1.10.73 — Outil MCP « carte Daypart DNA » (show_channel_daypart)

Cédric, 2026-11-23 : « daypart DNA » (après les cartes Rotation et Format & rythme dans le chat).
- Nouvel outil MCP `show_channel_daypart` (scope `channels:read`, même vue MCP Apps) : pour chaque tranche — nuit 0h–6h, matin 6h–12h, après-midi 12h–18h, soirée 18h–24h — part d'antenne (barre), durée typique, titres uniques, concentration (top 5), thème dominant, et cartes avec visuel des 2 titres qui occupent le plus d'antenne.
- `buildDna` expose `top_titles` par tranche (visuel, durée, minutes d'antenne).
- Les tranches sont calculées en **UTC**, comme l'onglet ADN de l'app (comportement inchangé) ; la carte le précise. Si tu veux des tranches à l'heure locale de la chaîne (Paris), c'est un changement à décider séparément car il décalerait aussi les chiffres de l'onglet ADN.
- Même période par défaut (±7 jours), `lang`, `timezone`, périmètre de chaînes respecté. Test : `scripts/verify-mcp-channel-daypart.mjs`.

## 1.10.72 — Outil MCP « carte Format & rythme » (show_channel_format)

Cédric, 2026-11-23 : « j'avais aussi demandé une carte dans le chat pour 'Format & rhythm' ».
- Nouvel outil MCP `show_channel_format` (scope `channels:read`, même vue MCP Apps que `show_program_cards` et `show_channel_rotation`) : durée médiane et moyenne, nombre de programmes et volume programmé, répartition des durées en barres, puis cartes avec visuel des formats les plus courts et les plus longs.
- Mêmes réglages que la carte Rotation : période par défaut ±7 jours (`since` / `until`, 31 jours max), `lang`, `timezone`, périmètre de chaînes de la clé respecté.
- Test : `scripts/verify-mcp-channel-format.mjs`.
- Les autres blocs de l'ADN (thématique, daypart, franchises…) n'ont pas encore leur carte dans le chat.

## 1.10.71 — Outil MCP « carte Rotation » (show_channel_rotation)

Cédric, 2026-11-23 : « montre moi la rotation de la chaine spica » → « utilise la carte rotation » → « c'est ce que je voulais » (une carte Rotation dans la conversation, pas les cartes programme).
- Nouvel outil MCP `show_channel_rotation` (scope `channels:read`, même vue MCP Apps `ui://` que `show_program_cards`) : donut de rediffusion, programmes / titres uniques, intervalle médian de rotation, part des titres qui reviennent en moins de 24 h, puis cartes avec visuel des titres qui reviennent le plus vite (badge « intervalle · xN ») et des titres les plus rediffusés.
- Période par défaut : 7 jours avant et après maintenant (`since` / `until`, 31 jours maximum) ; `lang` fr/en, `timezone` optionnel ; respecte le périmètre de chaînes de la clé.
- Le texte renvoyé au modèle reste court (chiffres + titres) et demande de ne pas recopier la carte ; titres EPG jamais injectés comme HTML, images en https uniquement.
- Test : `scripts/verify-mcp-channel-rotation.mjs` (outil, sécurité, rendu réel de la vue) ; `verify-mcp-program-cards.mjs` ajusté (un second outil porte désormais une vue).

## 1.10.70 — Cartes visuelles de programmes dans l'ADN (Format & rythme, Rotation)

Cédric, 2026-11-23 : « ça serait bien que l'on puisse aussi avoir des cartes visuelles pour la rotation de la chaîne, son DNA, 'Format & rhythm' etc. » — précisé : « la même logique que pour le rendu de la frise où un programme ».
- Même logique que le détail d'un programme dans la frise (visuel 16:9, titre, durée · genre) :
  - **Format & rythme** : cartes « Formats les plus courts » et « Formats les plus longs » (3 chacun, durée en badge).
  - **Rotation** : cartes « Reviennent le plus vite à l'antenne » (4 titres, badge = intervalle médian · nombre de diffusions ; titres diffusés une seule fois exclus).
- `buildDna` expose `rotation_leaders` et `format_extremes` (visuel, sous-titre, genre, durée) ; textes FR/EN ; mise en page en grille responsive, clair/sombre.
- Les autres blocs de l'ADN (thématique, daypart, franchises…) n'ont pas de carte programme pour l'instant — à étendre selon ton retour.
- Test : `scripts/verify-dna-program-cards.mjs`.

## 1.10.69 — Export Excel des constats

Cédric, 2026-11-23 : « il faudrait pouvoir exporter en excel les findings ».
- Bouton « Exporter Excel » / « Export Excel » dans « Constats détaillés » : télécharge `constats-AAAA-MM-JJ.xlsx` avec **tous** les constats (pas seulement la page ou le filtre affiché).
- Colonnes : Sévérité, Code, Constat (dans la langue de l'interface), Programme, N° du programme (position dans le flux, à partir de 1), Action recommandée. En-tête en gras, première ligne figée, filtres Excel activés.
- Vrai fichier `.xlsx` généré dans le navigateur (zip non compressé, sans dépendance externe).
- Test : `scripts/verify-findings-xlsx.mjs` (zip valide, relu avec openpyxl).

## 1.10.68 — Faux « ZERO_DURATION » : durée « minutes + secondes » mal lue, <length> vide lu comme 0

Cédric, 2026-11-23 : « tu dis que des contenus ont "Global Business-American Edition Ep.1": duration=0 while the start/end gap is 4020s … verifie a nouveau ces calculs ca semble pas correct ».
- **Vraie cause (flux CGTN, fichier fourni par Cédric)** : le flux écrit la durée en deux balises, `<length units="minutes">67</length><length units="seconds">00</length>` = 67 min 00 s. Le champ « seconds » est le *reste*, pas le total ; le parseur le lisait comme « 0 s » (et « 59 » pour 69 min 59 s). Désormais : minutes ET secondes présentes avec secondes < 60 → minutes×60 + secondes (4020 s) ; secondes ≥ 60 ou seul champ → total de ce champ.
- Garde-fou ajouté : `Number('')` vaut 0, donc une balise `<length units="seconds"></length>` vide (ou blanche) était comptée comme « durée = 0 » puis signalée ZERO_DURATION. Elle est désormais traitée comme « durée non déclarée » ; virgule décimale et espaces tolérés.
- Un `<length>0</length>` réellement écrit dans le flux reste signalé (le contrôle lui-même est inchangé : durée 0 déclarée et écart start/end > 30 s).
- Test : `scripts/verify-empty-length.mjs`.

## 1.10.66 — Erreur de récupération de la source traduite selon la langue de l'interface

Cédric, 2026-11-23 : « je suis en anglais, ca m'affiche ca "Échec de récupération de la source : La source a répondu 403 Forbidden. Le serveur 49.233.55.102 refuse les requêtes … ca devrait etre en anglais... »
- Le serveur renvoie désormais, en plus du texte français (conservé en repli), `error_code` (`fetch_status`, `fetch_blocked`, `fetch_blocked_retried`, `fetch_too_large`) et `error_params` (statut, hôte, taille) dans les réponses 502 de `/doctor`, `/channel-refresh` et de l'API v1.
- L'onglet Check affiche le message dans la langue de l'interface (clés `fetch_*` FR/EN) ; un corps sans code ou avec un code inconnu retombe sur le texte du serveur.
- Les outils MCP gardent le message français neutre.
- Test : `scripts/verify-fetch-error-i18n.mjs`.

## 1.10.65 — 403 d'un serveur d'EPG : nouvel essai « navigateur » et message clair

Cédric, 2026-11-23 : « quand je veux analyser cet epg, tu me dis 403 » (`http://49.233.55.102/xml?platform=PLATFORM_0&channel=191&timezone=0`).
- Cause probable : le serveur d'origine refuse les clients qui ne ressemblent pas à un navigateur (notre User-Agent `ES-EPG-Doctor/1.0`), ou les adresses IP de Cloudflare. Non vérifiable depuis l'environnement de dev (réseau filtré).
- Sur 401/403/406/429, **un seul nouvel essai** avec des en-têtes de navigateur (User-Agent Chrome, Accept, Accept-Language) avant d'abandonner. Valable pour l'analyse manuelle comme pour l'actualisation planifiée (même fonction).
- Si le refus persiste : message explicite (nom du serveur, blocage par adresse IP probable, « colle son contenu dans la zone de texte » ou demande au fournisseur d'autoriser nos requêtes).
- Test : `scripts/verify-fetch-403-retry.mjs`.

## 1.10.64 — Tous les `<select>` harmonisés (style moderne)

Cédric, 2026-11-23 : « les select de cette vue n'ont pas de styles, tout doit être harmonisé avec les styles les plus récents et modernes ».
- Constat : filtre de sévérité et « par page » des Detailed findings (et d'autres) restaient en rendu natif gris du navigateur.
- Un **socle unique** pour tous les `<select>` de l'app (hors sélecteur de langue, qui garde sa pilule marine) : sans apparence native, chevron, bord arrondi 8px, survol et focus dorés, état désactivé, thème clair et sombre. Les règles par classe (`.field select`, `.page-size select`…) gardent leurs tailles ; seul l'aspect est unifié.
- Test : `scripts/verify-select-styles.mjs` (règle + rendu réel).

## 1.10.63 — « Quality rule engine » et « Detailed findings » traduits en anglais

Cédric, 2026-11-23 : « il manque énormément de traduction en anglais, par exemple toute la section quality rule engine ».
- Cause : ces textes (intitulé de la règle, valeur observée, action recommandée, texte de chaque constat) étaient générés en français par `doctor.js` côté serveur, donc jamais traduits.
- `doctor.js` fournit maintenant des **identifiants stables** (`rule_id`, `observed_id` + `observed_params`, `action_id`, `params` sur chaque constat) ; le client affiche le texte dans la langue choisie (FR/EN, ~60 entrées ajoutées à `i18n.js`) avec les valeurs (titres, secondes, comptes, %). Les textes français du serveur restent en place comme repli (ancien client, nouvelle règle sans traduction).
- Test : `scripts/verify-rule-engine-i18n.mjs` (rendu réel EN et FR, aucun mot français restant dans le tableau EN).

## 1.10.62 — Mot de passe simple pour l'accès web

Cédric, 2026-11-22 : « je voudrais avoir un système simple de mot de passe pour les accès au service web. c'est inutilement compliqué ».
- Connexion web = **email + mot de passe**, point. Le jeton `epgd_…` n'est plus affiché ni copiable dans la liste des comptes, et « Régénérer » et « Envoyer le lien de définition » disparaissent de l'écran (les routes restent en place, inutilisées ; la session reste un jeton interne).
- Bouton **Définir / Changer le mot de passe** sur chaque compte avec accès Web : l'admin saisit un mot de passe (8 caractères minimum) ou laisse vide pour en générer un (12 caractères lisibles) ; il est affiché une seule fois avec un bouton Copier, à transmettre à la personne. Route `POST /admin/users/:id/password` (master). Pose du mot de passe = invalide tout lien de définition encore vivant.
- Création d'un compte avec Web : email obligatoire (c'est l'identifiant) et la fenêtre du mot de passe s'ouvre directement après la création.
- Écran de connexion : le lien discret devient « Accès administrateur (clé maître) » (la clé maître reste la seule connexion par clé à connaître).
- Test : `scripts/verify-user-password.mjs` (17 contrôles, écrans inclus).

## 1.10.61 — Renouveler une clé API/MCP (et réactiver une clé révoquée)

Cédric, 2026-11-22 : « sur une clé on ne peut que révoquer, peut-on ajouter renouveler ? »
- Nouveau bouton **Renouveler** sur chaque clé : nouveau jeton, mêmes nom / scopes / modes / chaînes / compte / historique ; l'ancien jeton est coupé immédiatement (REST, MCP brut) ; le nouveau n'est affiché qu'une fois. Un connecteur OAuth déjà autorisé continue de se rafraîchir (il est lié à l'id de la clé, pas au jeton).
- Sur une clé **révoquée**, le bouton devient **Réactiver** (nouveau jeton, clé de nouveau active).
- Route `POST /admin/api-keys/:id/renew` (master uniquement) ; « dernier accès » remis à « jamais » (le nouveau jeton n'a pas encore servi).
- Test : `scripts/verify-api-key-renew.mjs` (15 contrôles, écran inclus).

## 1.10.60 — Un compte = des droits d'accès (Web / API / MCP) + un périmètre de chaînes

Cédric, 2026-11-22 : « un partenaire peut aussi avoir accès au web. cela doit pouvoir se paramétrer sur un compte » ; « un compte = des droits d'accès (web, api, mcp) et un scope » ; « je ne veux pas de deux comptes différents pour une même personne ».
- **Fin du type « Partenaire »** (1.10.58) : plus qu'une seule sorte de compte. Chaque compte porte `access: { web, api, mcp }` (cases à la création et dans Modifier) et ses chaînes. Nouveau compte : Web coché, API/MCP non. Comptes existants : Web inchangé, API/MCP à accorder.
- **Web** décoché : ni jeton de session, ni mot de passe, ni « se connecter en tant que » (comme l'ancien partenaire) ; la même fiche peut ensuite recevoir l'accès web d'un clic.
- **API / MCP** : les clés rattachées au compte ne peuvent utiliser que les modes accordés (intersection avec les modes de la clé), relue à chaque requête (REST, MCP brut, jeton OAuth, refresh) : retirer MCP au compte coupe le MCP de ses clés immédiatement, sans changer les jetons. Créer une clé avec un mode que le compte n'a pas est refusé avec un message clair.
- Liste des comptes : « Droits : Web · API · MCP » ; liste des clés et choix du compte affichent les droits.
- Ancien `kind: 'partner'` lu comme « sans web ». Aucun changement du worker OAuth.
- Tests : `verify-key-owner-account.mjs` (droits, intersection, écrans), `chL` désormais défini dans le module Comptes (corrige `verify-user-edit-panel`).

## 1.10.59 — Un seul onglet « Accès » : Comptes + Clés API & MCP

Cédric, 2026-11-22 : « continues » (suite de la fusion comptes / clés, option A).
- Le menu n'a plus qu'une entrée **Accès** (ex-« Users ») ; l'entrée « API & MCP » disparaît du rail et devient une sous-page, avec une barre **Comptes | Clés API & MCP** en haut des deux pages. L'onglet Accès reste allumé sur les deux.
- Textes d'aide mis à jour (compte = périmètre de chaînes ; compte Partenaire ; clé rattachée ou autonome).
- Aucun changement de données ni de droits : mêmes écrans, mêmes routes (master uniquement).
- Test : `scripts/verify-access-subnav.mjs` (10 contrôles, navigateur réel).

## 1.10.58 — Comptes et clés API/MCP fusionnés : une clé hérite des chaînes de son compte

Cédric, 2026-11-22 : « propose-moi une fusion des deux » ; option A retenue : un compte par partenaire (type « Partenaire », sans connexion web), ses clés API/MCP lui sont rattachées.
- **Compte « Partenaire »** : case à la création dans l'onglet Utilisateurs (`kind: 'partner'`). Pas de jeton de session web, pas de connexion par mot de passe, pas de « se connecter en tant que » ; il ne sert qu'à porter des chaînes et des clés.
- **Rattachement** : une clé peut avoir un compte propriétaire (`userId`). Chaînes effectives = chaînes du compte ∩ chaînes de la clé (une clé ne peut que restreindre, jamais élargir). Compte « toutes les chaînes » + clé sans restriction = toutes. Relu à chaque requête : modifier les chaînes du compte agit immédiatement sur toutes ses clés (REST, MCP brut, jeton OAuth).
- **Cascade** : compte désactivé, supprimé ou introuvable ⇒ ses clés sont refusées (REST, MCP, statut/refresh OAuth) sans être révoquées ; réactivé ⇒ elles refonctionnent. Suppression du compte ⇒ ses clés sont révoquées.
- **Détachement** : `PATCH /admin/api-keys/:id/owner {user_id|null}` ; détacher fige les chaînes effectives du moment (jamais « toutes » par effet de bord ; compte désactivé ⇒ aucune chaîne).
- **Admin** : à la création d'une clé, choix du compte d'abord (chaînes héritées, plus de choix à refaire) ; sinon choix des chaînes comme en 1.10.57. Liste des clés : « Compte : Konbini (partenaire) », « héritées du compte (2) », alertes compte désactivé / introuvable, bouton « Compte » ; liste des comptes : badge Partenaire et nombre de clés.
- Clés existantes inchangées (autonomes). Aucun changement du worker OAuth.
- Tests : `scripts/verify-key-owner-account.mjs` (42 contrôles, UI Playwright incluse) + blocs ajoutés aux tests OAuth/JWT.

## 1.10.57 — Sécurité : les clés API / MCP / OAuth sont limitées à des chaînes

Cédric, 2026-11-22 : « aujourd'hui on crée des comptes avec des accès à certaines chaînes. en parallèle on crée des accès API et MCP. ces deux systèmes ne se parlent pas. du coup si je donne un accès MCP à un utilisateur, il peut voir toutes les chaînes. ça ne marche pas comme système. propose-moi une fusion des deux » ; option A retenue (un compte par partenaire, clés rattachées en 1.10.58) ; première étape = le correctif.
- **Constat** : les clés avaient des scopes fonctionnels mais aucun périmètre de chaînes ; `channelForbidden` n'était appelé que par les routes web, jamais par `/v1/api` ni par le MCP.
- **Clé** : nouveau champ `channelIds` (même sémantique que les comptes) — `null`/absent = toutes les chaînes (clés d'avant 1.10.57 : jamais restreintes par omission, signalées en rouge « toutes les chaînes ⚠ » dans l'admin), tableau = exactement ces `channel_id`, vide = aucune.
- **Contrôle unique appliqué partout** : REST (`/channels` filtré ; programs, quality, heatmap, ad-load, ad-fill-rate, monetization, ssai-heatmap, context, refresh → **403 `CHANNEL_FORBIDDEN`** hors périmètre, y compris via `channel_uuid`) et MCP (`list_channels` filtré ; les 10 outils par chaîne refusent « Cette clé n'a pas accès à cette chaîne »). Le périmètre est relu dans KV à chaque requête, y compris pour un jeton OAuth déjà émis : un changement s'applique tout de suite, sans reconnecter le connecteur. Aucun changement côté Worker OAuth.
- **Admin « API & MCP »** : bouton « Chaînes » sur chaque clé (cases + « Toutes les chaînes »), même fenêtre à la création : une NOUVELLE clé impose un choix explicite (`channel_ids` non vide ou `all_channels: true`, sinon 400) ; nouvelle route `PATCH /admin/api-keys/:id/channels` (le token ne change pas).
- Suppression d'une chaîne : retirée aussi des listes des clés.
- Tests : `scripts/verify-key-channel-scope.mjs` (55 contrôles : modèle, REST sur 10 routes, MCP sur 10 outils + `list_channels`, contournement par uuid, clé historique, routes admin, écran dans un vrai navigateur) ; `verify-mcp-auth-dual-token.mjs` étendu (JWT) ; `verify-api-keys-admin-*` adaptés (une clé sans choix de chaînes est désormais refusée) et URL attendues de l'onglet API mises à jour (oubli de la 1.10.55).
- **À savoir au déploiement** : toutes les clés existantes (dont celle de l'Ad Server et le connecteur MCP actuel) restent sur « toutes les chaînes » ; rien ne casse. Restreindre ensuite clé par clé depuis l'écran. Étapes suivantes : 1.10.58 rattachement des clés à un compte (héritage des chaînes, désactivation en cascade), 1.10.59 écran unifié.

## 1.10.56 — MCP : coupures publicitaires une par une (`get_channel_ad_breaks`) et repères de pub sur la mini-frise

Cédric, 2026-11-22 : « quelles sont les coupures pub dessus ? », « dans les outils de notre MCP on expose les infos détaillées sur la pub ? », puis « ok mais il y a de la data normalement » (confirmé en base : 1 014 coupures ARDIVISION 2.0 du 16 au 30/11 dans `ad_load_breaks`) et « oui ».
- **Nouvel outil MCP `get_channel_ad_breaks`** (scope `ad-load:read`) : paramètres `channel_id`/`channel_uuid`, `since`, `until` (défaut : maintenant + 4 h ; maximum 48 h), `timezone` (défaut Europe/Paris). Renvoie chaque coupure (heure locale à la seconde, durée, nom, programme à l'antenne à son début, écart avec la précédente), un récapitulatif par programme et le total. Données = inventaire importé (coupures prévues), pas des diffusions réelles (note dans la réponse, renvoi vers `get_channel_ssai_heatmap`). 300 coupures au plus par réponse.
- **Mini-frise (`show_program_cards`, `layout: timeline`)** : les coupures de la fenêtre de 4 h apparaissent en repères rouges sous la frise (info-bulle « Pub 08:32 · 100 s ») avec une légende « Pub : 17 · 28,3 min ». Le modèle ne reçoit que le nombre et le total, pas la liste. Best-effort : table vide ou absente → frise inchangée, jamais une erreur.
- Tests : `scripts/verify-mcp-ad-breaks.mjs` (26 contrôles, sur le relevé réel du 22/11 : 18 coupures 08:20–13:00 Paris, 7 / 5 / 6 par programme, fuseaux, bornes, scope, rendu navigateur des repères) ; suites cartes, MCP, OAuth, Slack inchangées et au vert.
- Aucun changement de schéma ni de données. Après déploiement : reconnecter le connecteur pour qu'il relise la liste des outils.

## 1.10.55 — MCP : URL de ressource normalisée (epg.europaspecials.eu)

Cédric, 2026-11-22 : « pourquoi ça affiche l'url non normalisée epg.europa... ? » (info-bulle du connecteur : es-epgdoctor.cedric-monnier.workers.dev), puis envoi du code du Worker OAuth.
- `MCP_RESOURCE_URL` (wrangler.toml) passe à `https://epg.europaspecials.eu/mcp`. **À déployer en même temps que `EPGDOCTOR_MCP_RESOURCE` du Worker `es-shoppable-oauth`** (même valeur, octet pour octet), sinon tous les jetons sont refusés (`aud`). Puis supprimer et rajouter le connecteur dans Claude avec la nouvelle URL.
- URL affichées dans l'onglet API / MCP et dans la doc API : domaine normalisé.
- `OAUTH_ISSUER_URL` inchangé (partagé par tous les services MCP).

## 1.10.54 — Mini-frise : départ au début du programme en cours, 4 h maximum, heure locale

Cédric, 2026-11-21 : « ok ça marche. par contre assure-toi que la frise démarre au début du programme en cours, et montre 4h de programmes max. le tout en heure locale ».
- `show_program_cards` (`layout: timeline`) : la fenêtre démarre au **début du programme à l'antenne** (s'il n'y en a pas, au début du prochain ; sinon à l'instant demandé) et dure exactement 4 h ; le premier bloc est collé au bord gauche, le programme en cours est sélectionné. Avant (1.10.53) elle démarrait 1 h avant l'instant demandé.
- **Heure locale** : sans paramètre `timezone`, la vue (cartes et frise) affiche les heures dans le fuseau de l'ordinateur de l'utilisateur (`timezone_source: default`) et l'indique dans l'en-tête (ex. « 22:46 (UTC+1) ») ; avec `timezone`, ce fuseau est imposé (`explicit`). Le court texte envoyé au modèle reste en Europe/Paris par défaut.
- Tests étendus (`scripts/verify-mcp-program-cards.mjs`) : début de fenêtre (en cours, frontière exacte, trou de grille, aucune donnée), exactement 4 h, source du fuseau, rendu navigateur avec un utilisateur à Paris, à New York (15:46 au lieu de 21:46) et un fuseau imposé.
- Aucun changement de données ni des autres outils.

## 1.10.53 — MCP : mini-frise dans la conversation (niveau C) ; placement intelligent retiré

Cédric, 2026-11-21 : « niveau C et retire le placement », après avoir validé les cartes de la 1.10.52 (capture : « Le Journal de la semaine » à l'antenne, suivi de la publicité, d'Éco Régions et d'Une semaine dans le Grand Est).
- `show_program_cards` gagne un paramètre `layout` : `cards` (défaut, comportement 1.10.52 inchangé) ou `timeline`. La mini-frise est une bande de 4 h (de 1 h avant l'instant demandé à 3 h après) comme la frise de l'app : graduations horaires dans le fuseau demandé, repère rouge de l'instant, vignettes positionnées à la seconde, les très courtes (moins de 0,8 % de la fenêtre) en simple trait, programmes passés atténués, repère rouge d'erreur EPG. Un clic (ou Entrée au clavier) sur un programme ouvre sa carte sous la frise ; le programme à l'antenne est sélectionné au départ. 80 programmes au plus ; descriptions tronquées à 300 caractères ; le modèle ne reçoit que 40 lignes courtes (titre, heures locales, durée).
- Même sécurité que les cartes : textes insérés sans HTML, images en https seulement (domaines de `IMAGE_DOMAINS`).
- `wrangler.toml` : bloc `[placement] mode = "smart"` retiré (ajouté en 1.10.43 quand D1 était à Séoul ; inutile depuis la bascule en WEUR de la 1.10.50). Retour arrière : le remettre.
- Capture d'écran de contrôle : un défaut de style (le repère de l'instant et la carte « à l'antenne » partageaient une classe CSS, d'où une grande barre rouge) a été trouvé et corrigé avant livraison ; le test vérifie maintenant que la carte de détail est visible et en flux normal.
- Étendu : `scripts/verify-mcp-program-cards.mjs` (frise côté serveur, rendu navigateur, clic, clavier, texte piégé).

## 1.10.52 — MCP : cartes de programmes dans la conversation (`show_program_cards`)

Cédric, 2026-11-21 : « dans shoppable ou d'autre service on a réussi à afficher des cartes directement dans le chat. propose moi une méthode pour afficher une carte de présentation d'un programme par exemple en reprenant les éléments d'interface d'EPG doc », puis « oui, et voilà le code de shop inclu son mcp » (es-shoppable v1.72.0).
- Nouvel outil MCP `show_program_cards` (scope `channels:read`) : le programme à l'antenne à un instant donné (`at`, maintenant par défaut) puis les suivants (`count` 1 à 6, 3 par défaut) sur une chaîne (`channel_id` ou `channel_uuid`), heures dans le fuseau demandé (`timezone`, Europe/Paris par défaut), libellés `lang` fr/en. Même mécanique que `show_product_cards` d'es-shoppable (MCP Apps) : `_meta.ui.resourceUri = ui://epgdoctor/program-cards` (+ clé héritée `ui/resourceUri`), vue en `text/html;profile=mcp-app`, protocole postMessage direct (`ui/initialize`, `tool-result`, `size-changed`), sans SDK ni script externe.
- Le modèle ne reçoit qu'un court résumé (`content` + `structuredContent` : titres, heures locales, durées, genres, erreur EPG) ; les descriptions et images voyagent dans `_meta["es-epgdoctor/cards"]`, réservé à la vue.
- La vue reprend les éléments de l'interface EPG Doctor : marine / or, titres Fraunces, badge « À l'antenne » / « Ensuite », barre de progression du programme en cours, repère rouge d'erreur EPG, thème clair / sombre selon le client. Les données EPG sont insérées en texte uniquement (aucun `innerHTML`) ; images en https seulement, remplacées par un espace réservé si le domaine n'est pas autorisé par le cadre du chat.
- Serveur MCP (`lib/mcp-server.js`) : capacité `resources` (`resources/list`, `resources/read`, `resources/templates/list`) ; `initialize` reprend la version de protocole demandée si elle est reconnue (2024-11-05, 2025-03-26, 2025-06-18, 2025-11-25), sinon 2024-11-05 comme avant ; un outil peut renvoyer un résultat MCP complet. Les 9 autres outils sont inchangés.
- Limite connue : le cadre du chat n'affiche que les images des domaines listés dans `IMAGE_DOMAINS` (`lib/mcp-program-cards.js`, hébergeurs observés en base) ; une image d'un autre domaine devient un espace réservé. À compléter si une chaîne utilise un nouvel hébergeur.
- Non vérifié ici : l'affichage dans Claude lui-même (il faut déployer et recharger le connecteur). Vérifié avec un hôte simulé dans un navigateur sans tête (poignée de main, résultat, hauteur, texte piégé, résultat en erreur).
- Nouveau test `scripts/verify-mcp-program-cards.mjs`.

## 1.10.51 — Frise : vignettes très étroites dessinées comme un simple trait

Cédric, 2026-11-21 : « sur canal32, la frise affiche des programmes qui se chevauchent, je suis inquiet », puis « oui » à la correction d'affichage.
- Vérifié en base (CANAL32, 21/11) : « Question QUIZ 10 du jour » (21:45:12–21:46:24 CET) et « 25 ans avec vous… » (21:46:24–21:54:09) se suivent à la seconde près, sans recouvrement ; le calcul d'affichage ne laisse aucun chevauchement sur la tranche contrôlée. Ce que l'on voyait : une vignette d'1 min 12 (≈ 7 px sur 4 h) avec marge, bordures et image coupée, collée au programme suivant.
- `timeline.js` / `styles.js` : une vignette plus étroite que 0,8 % de la fenêtre (≈ 11 px, `TL_NARROW_PCT`) reçoit la classe `tl-block-narrow` : pas de marge, pas d'image ni de titre, simple trait ; le titre et les heures restent au survol, le clic ouvre toujours le détail, le repère d'erreur rouge est conservé.
- Aucun changement de données ni de calcul. Retour arrière : supprimer la classe `tl-block-narrow` du CSS, ou mettre `TL_NARROW_PCT` à 0.

## 1.10.50 — Bascule de la base D1 vers l'Europe (WEUR)

Cédric, 2026-11-21 : « ca n'a quand meme aucun sens d'avoir une base à seoul », puis « maintenant » pour la copie et « edite directement le wrangler.toml » pour la bascule.
- Copie faite avec `scripts/migrate-d1-to-eu.sh` : 421 223 requêtes, 316 Mo ; `verify` : 12 tables avec exactement les mêmes comptes (programs 216 672, program_identities 159 529…), 22 index présents. Nouvelle base `es-epgdoctor-programs-eu`, région WEUR (AMS).
- `wrangler.toml` : `database_name` / `database_id` pointent sur la nouvelle base (`d0c26e3d-044b-42c0-9599-4027e2d95bd4`). Aucun changement de code.
- Les écritures faites sur l'ancienne base après l'export (cron :30, imports manuels) ne sont pas copiées ; le cron re-remplit les programmes.
- **Retour arrière** : remettre `es-epgdoctor-programs` / `cab73379-ae24-4929-a97b-cc2b0f9392e9` et redéployer. Garder l'ancienne base une semaine.
- Le placement intelligent (`[placement]`) et la réplication en lecture deviennent inutiles ; laissés en place pour ne changer qu'une chose à la fois.

## 1.10.49 — Chaînes en boucle (Trailers 1933, 1805, 1892) : le résultat d'un jour ne dépend plus de la fenêtre

Cédric, 2026-11-21 : « attention à ce que cela fait, on a eu des pb ensuite d'affichage de la timeline avec des regroupements factices de programmes », puis « ok » pour traiter les chaînes en boucle dans une version séparée, avec interrupteur de retour arrière.
- Constat en production après 1.10.48 : N7 TV et TVR cohérentes (0 perdu, 0 chevauchement) ; chaîne 1933 : 211 programmes perdus en vue de semaine, 273 en vue longue (jours entiers absents).
- Cause : `dedupeByProgramIdCluster` enchaînait les diffusions d'un même `program_id` espacées de moins de 3 h ; sur une chaîne qui rediffuse le même contenu toutes les ~27 min, la chaîne couvrait toute la fenêtre et seules les lignes du relevé le plus récent survivaient : les jours couverts seulement par un relevé plus ancien disparaissaient dès que la fenêtre était large.
- Correction (`src/models/programs.js`) : une grappe ne contient plus qu'une ligne par relevé ; un relevé qui a déjà une ligne dans la grappe porte une autre diffusion et ouvre une nouvelle grappe. Les programmes à une seule ligne par relevé (cas normal) sont strictement inchangés ; correction d'horaire (relevé plus récent gagnant) et rediffusion dans un même relevé inchangées.
- Mesures sur échantillon réel : 1933 sur 9 jours 44 → 394 programmes affichés, 0 perdu entre vue jour / semaine / période, 0 chevauchement ; tv78, CANAL32, N7 TV, TVR, amg00861c27, Spica : mêmes programmes qu'avant.
- **Retour arrière** : `LOOP_CLUSTER_SPLIT = "0"` dans `[vars]` de `wrangler.toml` rétablit l'ancien regroupement.
- Nouveau test `scripts/verify-loop-cluster-split.mjs`.

## 1.10.48 — Tolérance aux micro-chevauchements (chaînes ProdifTV : N7 TV, TVR)

Cédric, 2026-11-21 : « attention à ce que cela fait, on a eu des pb ensuite d'affichage de la timeline avec des regroupements factices de programmes », puis « ok » pour une correction limitée au problème des micro-chevauchements, avec interrupteur de retour arrière.
- Cause : sur N7 TV et TVR, les programmes consécutifs d'un même relevé se chevauchent d'1 seconde. `resolveOverlapsByRecency` (règle stricte) les traitait comme des doublons concurrents et écartait environ la moitié de la grille.
- Correction (`src/models/programs.js`) : un recouvrement n'est un conflit que s'il dépasse `OVERLAP_TOLERANCE_MS` (10 s par défaut) ou couvre plus de la moitié du plus court des deux programmes. Les vrais doublons (recouvrement de minutes, programme entièrement couvert) restent résolus par fraîcheur ; aucun empilement visible.
- Mesures sur données réelles : N7 TV 669 → 1311 programmes (semaine), TVR 413 → 792 ; autres chaînes identiques (CANAL32 : +1 ligne) ; 0 perdu / 0 en trop / 0 chevauchement visible sur N7 et TVR.
- **Retour arrière** : `OVERLAP_TOLERANCE_MS = "0"` dans `[vars]` de `wrangler.toml` (ou variable du Worker) rétablit exactement l'ancien comportement.
- Les lignes corrompues (fin avant début, N7) n'annulent plus la tolérance pour les autres lignes.
- Non traité ici : chaînes en boucle (Trailers 1933/1805/1892), `dedupeByProgramIdCluster` ; version séparée.
- Nouveau test `scripts/verify-overlap-tolerance.mjs`.

## 1.10.47 — Diagnostic (lecture seule) de la cohérence jour / semaine de l'affichage

Cédric, 2026-11-21 : « attention à ce que cela fait, on a eu des pb ensuite d'affichage de la timeline avec des regroupements factices de programmes », puis « ok » pour commencer par la mesure en lecture seule.
- Constat (échantillon réel, 7 chaînes, 10 jours) : l'affichage d'un même jour dépend de la fenêtre demandée. Chaîne 1933 : 295 programmes en vues d'un jour, 253 absents d'une vue sur la période ; N7 TV et TVR : 40 et 25 absents ; CANAL32, tv78, Spica, amg00861c27 : cohérentes. N7 TV montre en plus 9 chevauchements (empilement factice) dans la vue longue. Cause probable : `dedupeByProgramIdCluster` enchaîne les passages rapprochés (< 3 h) d'un contenu en boucle dans un seul groupe et ne garde que le relevé le plus récent du groupe.
- Nouveau `GET /admin/diagnose-display-consistency` (maître uniquement, aucune écriture, aucun changement de comportement) : pour chaque chaîne et chaque jour, compare la vue d'un jour (la timeline), la vue de semaine (lundi-dimanche) et la vue sur toute la période ; compte les programmes perdus, ceux en trop et les chevauchements. Paramètres : `channel_id` ou `channels=a,b`, `days` (14, max 30), `end` (YYYY-MM-DD exclu), `limit` (8 chaînes les plus volumineuses par défaut, max 12).
- Nouveau test `scripts/verify-display-consistency.mjs`.
- Pas de correction de l'affichage dans cette version : à décider après lecture des chiffres de production.

## 1.10.46 — Script de migration de la base D1 vers l'Europe

Cédric, 2026-11-21 : « ca n'a quand meme aucun sens d'avoir une base à seoul » puis « oui » à la préparation d'un script de migration.
- Nouveau `scripts/migrate-d1-to-eu.sh` (`create` / `copy` / `verify`) et `MIGRATION_D1_EU.md` : crée une base D1 en WEUR, y copie schéma, données et index, compare les comptes table par table. La base d'origine n'est jamais modifiée ; retour arrière = remettre l'ancien `database_id`.
- Aucun changement de code applicatif. La bascule se fait en changeant `database_id` dans `wrangler.toml` après vérification. Une fois la base en Europe, la réplication en lecture (1.10.45) et le placement intelligent (1.10.43) deviennent inutiles.
- Le comptage se fait une table par requête : D1 refuse plus de ~5 `UNION ALL` dans un SELECT.

## 1.10.45 — Lectures d'analyse sur les réplicas D1 (réplication en lecture)

Cédric, 2026-11-21 : « ok » à la proposition de réplication en lecture, après constat que `cf-placement` vaut `local-CDG` (le Worker reste à Paris, le placement intelligent ne rapproche rien de D1 à Séoul) et que les appels D1 simples restent à ~300 ms.
- **À FAIRE DE TON CÔTÉ POUR QUE ÇA AGISSE** : activer la réplication en lecture sur la base `es-epgdoctor-programs` (Cloudflare, Storage & Databases, D1, la base, Settings, « Read replication » : Enabled). Sans ça, le code ci-dessous ne change rien (il retombe sur le primaire).
- `readDb(env, request)` (`lib/http.js`) : les lectures d'analyse passent par `env.DB.withSession('first-unconstrained')` et sont servies par le réplica D1 le plus proche. Routes concernées : channel-history, channel-dna, channel-dna-trend, channel-heatmap, channel-latest-epg-date(s), channel-content, channel-content-titles, channel-content-trend. Les écritures, l'import des pubs, le cron, `/v1/api` et le diagnostic restent sur le primaire. Sans l'API Sessions (D1 simulée des tests) ou en cas d'erreur, `env.DB` est utilisé tel quel.
- Lecture après écriture : dans la minute qui suit une action qui écrit (POST/PATCH/DELETE réussi), le navigateur envoie `x-d1-fresh: 1` et le serveur lit alors le primaire (et ignore le cache de la tendance DNA). Hors de ce cas, un réplica peut retarder de quelques secondes sur le primaire.
- Nouveau test `scripts/verify-d1-read-sessions.mjs`.
- Réserve : `scripts/verify-*` — 19 scripts échouent dans l'environnement de test, à l'identique sur la 1.10.38 (vérifié) ; aucun nouvel échec.

## 1.10.44 — Cache court sur la tendance DNA

Cédric, 2026-11-21 : « ok fais le » (regrouper les requêtes de dna-trend). Mesure faite avant de coder : la requête est déjà unique (deux lectures en parallèle), 93 ms de SQL ; ce qui coûte 2,2 s, c'est le transfert de 18 133 lignes (~3 Mo, 7 semaines de CANAL32) de Séoul vers le Worker. Un `DB.batch` n'aurait rien gagné.
- `GET /channel-dna-trend` : réponse mise en cache 5 min (Cache API Cloudflare, par datacenter), clé = chaîne + semaines + périodes. Le cache est consulté après les contrôles d'accès, donc jamais d'accès contourné. Un 2e chargement de la même chaîne ne lit plus D1 (en-tête `X-ES-Cache: hit`). Les erreurs ne sont jamais mises en cache ; hors Workers ou sur workers.dev, le calcul reste direct.
- Effet visible : les sparklines peuvent retarder de 5 min sur un relevé tout juste rafraîchi.
- Nouveau test `scripts/verify-dna-trend-cache.mjs`.

## 1.10.43 — Placement intelligent du Worker, un seul appel content-iab-tags

Cédric, 2026-11-21 : `esPerf()` sur CANAL32 après la 1.10.42 : dna-trend 2,9 s, history 2,2 s, content-titles 2,2 s, content-iab-tags 2,1 s et 1,2 s (appelé deux fois), dna 1,7 s, heatmap 1,3 s ; même les appels minuscules prennent 240 à 330 ms. Réponse « ok » à la proposition ci-dessous.
- `wrangler.toml` : `[placement] mode = "smart"`. Le Worker s'exécute près de D1 (primaire à Séoul) : les allers-retours Worker→D1 de ~300 ms doivent devenir très courts. Réversible en retirant ces deux lignes.
- `GET /admin/content-iab-tags` n'est plus appelé deux fois à l'ouverture d'une chaîne : l'onglet DNA et l'onglet Contenu partagent la requête en vol (`fetchIabTagsShared`).

## 1.10.42 — Moins d'octets transférés pour la tendance DNA et la heatmap

Cédric, 2026-11-20 : mesure après la 1.10.41 sur CANAL32 : `channel-dna-trend` 3,0 s (8,4 s avant), mais `content-iab-tags` 2,3 s, `channel-history` 2,0 s, `channel-content-titles` 2,0 s, `channel-dna` 2,0 s, `channel-heatmap` 1,4 s.
- Constat : la requête D1 elle-même prend 1 à 70 ms. Le plancher d'environ 2 s vient de la distance : la base D1 est hébergée en Asie-Pacifique (primaire à Séoul, `read_replication: disabled`) alors que le Worker et le navigateur sont en Europe. Un aller-retour D1 coûte 250 à 320 ms (`channel-latest-epg-date`, une requête minuscule, répond en 250 à 320 ms) et chaque lecture de programmes transfère 0,5 à 1 Mo à travers cet océan.
- Correction partielle : la tendance DNA et la heatmap ne lisent ni la description ni l'image des programmes ; `queryProgramsInRange` accepte `light: true` (ces deux colonnes à NULL, même forme d'objet) : moins d'octets transférés.
- Non fait, à décider : activer le placement intelligent du Worker (`[placement] mode = "smart"`, il se rapproche de D1) ou la réplication en lecture de D1 (demande aussi un changement de code, `withSession`).

## 1.10.41 — Analyse EPG : fin du calcul quadratique et index couvrant

Cédric, 2026-11-20 : « cette page d'analyse n'appelle pas les serveurs BPK ou ads, c'est juste l'analyse des données EPG, cherche mieux, peut-être des index insuffisants en base ? » Son `esPerf()` sur CANAL32 : `channel-dna-trend` 8,4 s, `content-iab-tags` 2,2 s et 1,2 s, `channel-content-titles` 2,1 s, `channel-history` 2,0 s, `channel-dna` 1,8 s, `channel-heatmap` 1,0 s.
- Cause 1 (calcul) : `resolveOverlapsByRecency` (models/programs.js), passé par TOUTES les lectures de programmes (frise, DNA, tendance, heatmap, contenu), comparait chaque ligne à tous les gagnants déjà retenus : O(n²). La table grossit à chaque vérification (38 549 lignes pour CANAL32, toutes à horaire distinct). Mesure : 18,2 s pour 38 000 lignes, 78 ms pour 3 000. Réécrit en O(n log n) (les gagnants ne se chevauchent jamais : recherche dichotomique) : 77 ms pour 38 000 lignes. Résultat identique à l'ancienne boucle (400 essais aléatoires comparés, 0 différence ; l'ancienne boucle reste utilisée pour une ligne dont la fin n'est pas postérieure au début).
- Cause 2 (index) : `/admin/content-iab-tags` lisait les 38 549 lignes de la chaîne (77 000 lectures) pour garder les 5 000 plus récentes. Index couvrant `idx_programs_channel_checked_titles(channel_id, checked_at DESC, title, category, subtitle)` (migration 0023, déjà appliquée en production) : 5 000 lectures, 1 ms.
- Les appels externes (Broadpeak, Ad Server) n'interviennent pas sur cet écran ; les délais maximum de la 1.10.40 restent utiles pour l'onglet Pub.

## 1.10.40 — Mesure des temps de chargement et délais maximum sur les appels externes

Cédric, 2026-11-20 : « l'affichage de la partie d'analyse (tout ce qui est en dessous de ADN de la chaîne) devient très long, plusieurs minutes, pourquoi ? »
- Constat : toutes les requêtes D1 de ces écrans répondent en quelques millisecondes à 70 ms (200 à 38 000 programmes par chaîne, 18 000 coupures pour Spica). Aucun calcul serveur quadratique évident sur ces volumes. La lenteur vient donc d'ailleurs.
- Mesure (client) : chaque appel au serveur est chronométré. Une ligne `[es-perf]` apparaît dans la console du navigateur au-delà de 3 s, et `esPerf()` affiche les 25 appels les plus lents.
- Délais maximum (serveur) : les appels à l'API Broadpeak et à l'Ad Server n'avaient aucun délai maximum, un service lent pouvait donc bloquer l'écran très longtemps. Abandon après 20 s avec un message clair.

## 1.10.39 — Dates au format français et libellés de fuseau justes

Cédric, 2026-11-20 : « je suis en français et j'ai mis l'heure sur local time, pourtant ce panneau affiche des heures en UTC et au format de date anglais, il faut corriger et vérifier partout ».
- Panneau « Les intervalles les plus courts » : la date s'affichait `MM-JJ` (« 12-16 » pour le 16 décembre). Elle suit maintenant la langue : `16/12 03:52:17 CET` en français, `12/16` en anglais (`tzMdHmsLabel`).
- Dates avec heure de l'onglet API & MCP (dernier usage, journal d'accès), de la liste des utilisateurs, des programmes et de l'onglet Check : `JJ/MM/AAAA HH:MM CET` en français au lieu de `AAAA-MM-JJ` (`tzDateTimeLabel`). L'anglais garde le format ISO.
- Sélecteur d'heure : l'option « UTC » était renommée d'après le fuseau affiché (elle pouvait lire « CET » en mode local). Elle reste « UTC », comme l'astuce du diagnostic Broadpeak, dont les clés sont réellement en UTC.
- Frise et grille semaine : les notes « Horaires en UTC » étaient figées au chargement ; elles suivent maintenant le fuseau choisi au moment de l'affichage.
- Messages Slack : dates en `JJ/MM/AAAA HH:MM UTC` (le serveur ne connaît pas le fuseau de chaque lecteur, l'UTC reste donc indiqué).
- Scripts `verify-*` déjà en échec avant ce correctif (identiques à la 1.10.38) : add-channel-gating, adfill-heatmap-client, adload-heatmap-widget, analyse-delete-channel-button, analyse-e2e.

## 1.10.38 — Les droits ajoutés à une clé MCP arrivent enfin au connecteur

Cédric, 2026-11-18 : « le refus persiste, pas les droits, il doit y avoir un bug » (`monetization:read` coché sur « Claude CM », toujours refusé, même dans une nouvelle session).
- Cause : pour une connexion OAuth, les droits effectifs étaient l'intersection de ceux du jeton (figés à l'émission, reportés à chaque refresh) et de ceux de la clé. Un droit ajouté ensuite à la clé ne pouvait donc jamais atteindre un connecteur déjà connecté.
- Correction (`lib/mcp-auth.js`) : le jeton ne prouve plus que l'identité (signature, émetteur, audience, expiration, clé active avec mode MCP) ; les droits sont ceux de la clé au moment de la requête. Ajouts et retraits s'appliquent dès l'appel suivant, sans reconnexion.

## 1.10.37 — Lecteur de prévisualisation présent dès la connexion

Cédric, 2026-11-12 : « quand je me connecte avec la master key, le player ne s'affiche toujours plus sous l'horloge ».
- Cause reproduite (session maître, 5 chaînes) : le lecteur n'était construit qu'à l'ouverture d'une chaîne ; à la connexion, sans chaîne ouverte, son emplacement restait vide donc masqué. Désormais il affiche d'emblée le flux de la dernière chaîne ouverte (mémorisée dans le navigateur), sinon de la première qui en a un, sans ouvrir son analyse.
- Une chaîne sans URL de flux affiche « Aucun flux configuré » au lieu d'un emplacement vide.
- Hors sujet : le 403 de Canal 32 vient du CDN Dailymotion (même erreur dans les deux lecteurs), aucun changement de code sur ce point.

## 1.10.36 — Notification Slack à la connexion

Cédric, 2026-11-12 : « une notification dans Slack quand un utilisateur se connecte ».
- Message `auth.login` (#europa-epgdoctor via `es-slack`) à chaque connexion par e-mail + mot de passe réussie, et au premier accès (mot de passe choisi). Contenu : nom de l'utilisateur et droit (admin / standard) ; jamais d'e-mail ni de jeton. Un double envoi à moins d'une minute est ignoré.
- Pas de message pour un échec de connexion, ni pour la connexion par clé (elle est revérifiée à chaque rechargement de page, ce serait du bruit) ni pour « se connecter en tant que » (déjà `auth.impersonation`).
- Test : `scripts/verify-distribution-platforms.mjs` (section Slack).

## 1.10.35 — Cadran numérique et choix du fuseau

Cédric, 2026-11-12 : horloge trop discrète → cadran à segments, centré sur la largeur de la colonne des chaînes, avec un menu de fuseau (UTC, local, puis tous les autres) qui remplace le sélecteur UTC/Local de l'en-tête.
- Le fuseau choisi (UTC, local du navigateur ou nom IANA) règle l'affichage de toutes les heures ; mémorisé (`es_tz`), la page se recharge au changement.
- Heure d'été gérée par instant. Les fuseaux à demi-heure (ex. Inde) décalent correctement les heures affichées, mais les grilles et barres « par heure » agrégées en UTC par le serveur sont arrondies à l'heure entière.
- Le cadran suit le lecteur sous la barre d'icônes quand il n'y a qu'une chaîne (version réduite).

## 1.10.34 — Filtre plateforme réservé aux admins, horloge discrète

Cédric, 2026-11-12.
- Le sélecteur de plateforme de la liste des chaînes n'apparaît (et ne filtre) que pour les utilisateurs ayant le droit admin.
- Horloge `hh:mm:ss` + fuseau, très discrète (petit texte gris), au-dessus du lecteur de prévisualisation dans la barre des chaînes ; suit le choix UTC / Local. Elle suit le lecteur quand il passe sous la barre d'icônes (une seule chaîne).

## 1.10.33 — Lecteur de prévisualisation : initialisation isolée

Cédric, 2026-11-12 : « pourquoi le player vidéo de preview, en bas du sélecteur de chaîne, a disparu ? »
- Cause non reproduite en test (le lecteur s'affiche avec la mise en page et le chargement actuels). Piste la plus probable : à l'ouverture d'une chaîne, le lecteur était construit EN DERNIER, après la frise, la vue semaine, la heatmap et le DNA ; une erreur dans l'un d'eux l'empêchait de s'afficher.
- Le lecteur est désormais construit en premier et chaque bloc est isolé (une erreur est loguée dans la console sans bloquer les autres).

## 1.10.32 — Europa Specials par défaut

Cédric, 2026-11-12 : « mets toutes les chaînes sur Europa Specials par défaut ».
- Une chaîne dont la disponibilité n'a jamais été renseignée est sur **Europa Specials** (lecture : aucune migration des données nécessaire) ; les nouvelles chaînes aussi. Une liste vide enregistrée explicitement reste « sans plateforme ».

## 1.10.31 — Disponibilité des chaînes par plateforme

Cédric, 2026-11-12 : « cnl 32 est distribuée sur Locales Plus, INA70 sur Europa Specials… une chaîne peut être sur plusieurs plateformes », avec un filtre sur la liste des chaînes.
- Chaque chaîne porte une liste de **plateformes de distribution** (noms libres, plusieurs possibles ; nettoyage des espaces, doublons de casse ignorés, 20 max). Modifiable par l'admin dans l'onglet Vérifier (champ « Disponibilité », séparée par des virgules, suggestions des plateformes déjà utilisées) via `PATCH /sources/:id` `{ "distribution_platforms": [...] }`.
- **Filtre** en tête de la liste des chaînes (visible dès qu'une chaîne a une plateforme) : toutes / une plateforme / sans plateforme renseignée. Le choix est mémorisé dans le navigateur.
- Une re-vérification EPG ou l'actualisation de 04:00 UTC ne l'efface pas.
- API v1 et MCP : `distribution_platforms` (tableau) ajouté aux fiches chaîne, sans rien changer d'existant.
- Hors sujet « Accès SSAI Broadpeak (par plateforme) » : champ distinct, inchangé.
- Maintenance : les modifications UTC/Local de 1.10.27–1.10.30 sur les modules générés (frise, vue semaine, tableaux…) sont reportées dans `scripts/generate-frontend-modules.mjs`, source de ces modules ; sans cela, une régénération les aurait effacées.
- Nouveau test : `node scripts/verify-distribution-platforms.mjs`.

## 1.10.30 — En-tête pleine largeur

- Le contenu de l'en-tête (logo, build, sélecteurs, session) s'aligne sur la largeur de la page (1440 px au lieu de 920 px).

## 1.10.29 — Vue semaine lisible en mode sombre

- Blocs de programmes (fond bleu translucide, texte clair), blocs en erreur et en-tête du jour courant adaptés au thème sombre : le texte clair sur fond quasi blanc rendait la grille illisible.

## 1.10.28 — Sélecteurs d'en-tête : chevron

- Les sélecteurs langue et UTC/Local utilisent un chevron dessiné (SVG) avec marge à droite, au lieu du chevron natif mal placé.

## 1.10.27 — Switch global UTC / heure locale

- Nouveau sélecteur `UTC / Local` dans l'en-tête (à côté de la langue), mémorisé dans le navigateur (`es_tz`), rechargement de page comme pour la langue.
- Toutes les heures affichées suivent le mode : frise, vue semaine, tableaux (programmes, chaînes, utilisateurs, clés API), onglet Stream, Ad Load (bande horaire, écarts, tendance horaire, grilles semaine), heatmaps programmes et SSAI. Les libellés « UTC » deviennent l'abréviation du fuseau local.
- Les grilles jour×heure calculées en UTC par le serveur sont réindexées côté client ; les cases qui sortent de la semaine affichée apparaissent « sans donnée ». Les agrégats par heure du jour utilisent le décalage actuel (pas de gestion exacte du changement d'heure dans la période).
- Les jours purs (sélecteurs de semaine, courbes quotidiennes) restent des jours UTC.

## 1.10.26 — Synchro OKAST : correctifs et diagnostic de la clé

Cédric, 2026-11-07 : la synchro de Spica répondait 401 alors que le même appel passait avec `curl`.
- **Bug corrigé** : `upsertSource` réécrivait la fiche de la chaîne à chaque analyse ou actualisation de 04:00 UTC sans `okastFastChannelUuid`, `okastApiKeySet` ni `okastApiKeyHint` : le réglage disparaissait de la fiche. Ces champs sont maintenant conservés.
- **Fiches multiples** : plusieurs fiches peuvent partager un `channelId`. La route de synchro choisissait la plus récemment vérifiée, pas forcément celle qui porte l'identifiant FAST et la clé ; elle prend maintenant celle qui a l'identifiant, de préférence avec une clé (`pickOkastSource`).
- **Diagnostic** : un refus 401/403 indique quelle clé a été envoyée (« clé de la chaîne …1234 (36 car.) » ou « clé globale du Worker »), empreinte seulement. La fiche garde `okastApiKeyHint` et l'affiche dans le champ de la clé, pour vérifier ce qui a été enregistré.
- **Formulaire** : le champ de la clé n'est plus de type mot de passe (les gestionnaires de mots de passe le remplissaient avec le couple identifiant/mot de passe), il est masqué par le style et marqué « ne pas remplir » ; l'erreur d'enregistrement affiche le message réel du serveur au lieu de « Uuid invalide ».
- Les appels à OKAST portent un `User-Agent` (`es-epgdoctor/<version>`).
- Tests : `verify-okast-adbreaks.mjs` couvre ces cas.

## 1.10.25 — Une clé API OKAST par chaîne

Cédric, 2026-11-06 : la clé OKAST n'ouvre que les chaînes Europa Specials ; les autres viennent d'autres plateformes OKAST, chaque chaîne aura la sienne.
- Champ « Clé API OKAST de cette chaîne » (onglet Check, admins) : `PATCH /sources/:id` avec `okast_api_key`. La clé est stockée à part (KV `okast_key:<id>`), jamais dans la fiche ni dans `GET /sources` (indicateur `okastApiKeySet` seulement), jamais réaffichée ; champ vide = conservée, bouton « Retirer la clé » ; supprimée avec la chaîne.
- La synchro (cron et bouton) utilise la clé de la chaîne ; repli sur le secret `OKAST_API_KEY` (désormais facultatif) ; sans clé du tout, la chaîne est ignorée au cron et le bouton explique pourquoi.
- Tests étendus dans `verify-okast-adbreaks.mjs`.

## 1.10.24 — Synchro des ad breaks depuis l'API OKAST

Cédric, 2026-11-06 : OKAST a publié `GET /okast/analytics/fast_channel/{uuid}/all_adbreak_played` (coupures de la grille de diffusion, UTC, une ligne par passage).
- Nouveau `lib/okast-adbreaks.js` : lecture par fenêtres de 31 jours qui se chevauchent d'un jour (3 jours en arrière, 30 en avant), même table `ad_load_breaks` que l'import CSV. Le passé n'est jamais supprimé, `stable_id` et le nombre d'avails d'un import CSV sont conservés ; une coupure future disparue de la grille est retirée ; une erreur de lecture n'écrit rien.
- Nouveau champ par chaîne `okastFastChannelUuid` (onglet Check, admins ; `PATCH /sources/:id` avec `okast_fast_channel_uuid`) et secret `OKAST_API_KEY` (sans lui, la synchro ne fait rien).
- Cron de 04:00 UTC : la synchro suit l'actualisation dans le même `waitUntil` (entrée `okast-adbreaks-sync` du journal des crons). Route `POST /channel-ad-load-okast-sync` et bouton « Synchroniser depuis OKAST » dans l'onglet Ads.
- Slack : `okast.adbreaks_sync_failed` / `okast.adbreaks_sync_recovered` (changement d'état seulement). Documentation : page d'aide §7 et §14, README.
- Nouveau test `verify-okast-adbreaks.mjs` ; `verify-slack-docs.mjs` vérifie aussi `OKAST_API_KEY`.

## 1.10.23 — Documentation des notifications Slack

Cédric, 2026-10-23 : une section dédiée à Slack et aux messages envoyés.
- Page `/help` : nouvelle section « 14. Notifications Slack » (règles communes, tableau de tous les messages avec niveau, déclencheur et contenu, origine des messages, réglages, ce qui n'est pas surveillé).
- README : section « Notifications Slack » (principes, tableau messages / fils / code, déclencheurs `wrangler.toml`, variables, procédure de test).
- Nouveau test `verify-slack-docs.mjs` : la page d'aide et le README doivent citer chaque message que le code peut envoyer, et chaque variable de réglage.

## 1.10.22 — Sonde de flux en direct (Slack)

Cédric, 2026-10-23 : « le 5 ». L'arrêt nocturne du lecteur n'avait été vu par personne.
- Nouveau cron `*/5 * * * *` (`lib/stream-probe.js`) : pour chaque chaîne qui a une URL de lecteur (12 au plus), le Worker lit la playlist maître puis la rendition la plus légère, la relit un peu plus d'un segment plus tard (même URL, donc même session SSAI) et vérifie qu'elle a avancé. Cas détectés : HTTP en erreur, playlist vide, `ENDLIST`, playlist figée, délai dépassé, serveur injoignable.
- Aucun segment n'est téléchargé (une session SSAI neuve n'a pas encore ses segments, c'est ce qui avait faussé le diagnostic de 1.10.10).
- `stream.down` après 2 échecs de suite (10 min), `stream.recovered` au rétablissement, un message par incident, même fil. Les pannes en cours figurent aussi dans le résumé quotidien.
- `STREAM_PROBE_ENABLED = "0"` (wrangler.toml) désactive la sonde. Chaque lecture de la playlist maître ouvre une session SSAI chez Broadpeak (environ 12 par heure et par chaîne).

## 1.10.21 — Résumé quotidien Slack

Cédric, 2026-10-23 : « le 10 ensuite ».
- `digest.daily` (`lib/digest.js`), lancé par le cron horaire à l'heure UTC `DIGEST_UTC_HOUR` (6 par défaut = 8 h 30 Paris en été, 7 h 30 en hiver). Contenu : points ouverts (chaînes sous 24 h d'EPG, chaînes non actualisées, sources en échec, tâches en erreur ou sans fin, sessions Stream avec erreurs) et chiffres clés (dernière actualisation, sessions et temps de lecture Stream sur 24 h, arrêts de lecture, taille D1, nombre de chaînes).
- Rien n'est envoyé quand il n'y a ni point ouvert ni session Stream ; un seul résumé par jour (`dedupeKey` daté).

## 1.10.20 — Alertes Slack : surveillance horaire et audit des accès

Cédric, 2026-10-23 : « fais les 4 premiers ».
- Nouveau cron `30 * * * *` (`lib/watchdog.js`, sans ligne dans le journal des crons), une alerte par changement d'état :
  1. `cron.stuck` : tâche « démarrée » sans « terminée » depuis plus d'une heure (arrêt par la limite de CPU, invisible pour `cron.failed`) ;
  2. `channel.stale` / `channel.stale_recovered` : chaîne non vérifiée depuis plus de 36 h (jamais vérifiée comprise) ;
  4. `d1.size_high` / `d1.size_ok` : base D1 à 70 % (avertissement) puis 90 % (erreur) de `D1_LIMIT_MB` (variable `wrangler.toml`, 500 par défaut : à mettre à 10000 sur le plan payant).
- Audit des accès (3) : `auth.impersonation` (session « en tant que »), `user.created`, `user.deleted`, `user.admin_granted` / `user.admin_revoked`, `user.deactivated` / `user.reactivated`, `user.token_regenerated`, dans un même fil. Jamais d'e-mail ni de jeton dans les messages ; un message par changement réel.

## 1.10.19 — Notifications Slack (via es-slack)

Cédric, 2026-10-23 : brief d'intégration es-slack.
- Binding de service `SLACK` -> `es-slack` (wrangler.toml) et `src/lib/slack.js` : aucun jeton ni webhook Slack dans ce Worker ; sans binding, tout est silencieusement ignoré ; une notification ne lève jamais d'exception (délai 2 s, pas de nouvelle tentative). Les messages partent vers #europa-epgdoctor (`source: epgdoctor`).
- `channel.runway_low` / `channel.runway_recovered` : à chaque changement d'état du contrôle « moins de 24 h d'EPG à venir » (un message regroupé par passage, même fil), envoyé avant l'e-mail pour qu'un SMTP non configuré ne le bloque pas.
- `fetch.failed` / `fetch.recovered` : une source dont l'actualisation quotidienne échoue 2 fois de suite (puis une fois à la reprise) ; pas de message à chaque échec, ni d'URL dans le message.
- `cron.failed` : une tâche planifiée qui plante.
- Non couvert : `channel.quality_drop` (pas de seuil de score défini), `report.ready` (aucun rapport planifié).

## 1.10.18 — « Se connecter en tant que » (clé maître)

Cédric, 2026-10-21 : pouvoir se connecter sur le compte d'un utilisateur sans son mot de passe.
- Onglet Utilisateurs : bouton « Se connecter en tant que » sur chaque compte actif. Le serveur (`POST /admin/users/:id/impersonate`, clé maître uniquement) crée un jeton de session temporaire (8 h) pour cet utilisateur ; son jeton permanent, son mot de passe et ses droits ne sont pas touchés.
- La page se recharge alors exactement comme l'utilisateur la voit (ses chaînes, ses droits). La ligne de session indique « Session en tant que … » avec un bouton « Revenir à la clé maître » ; la clé maître est gardée dans l'onglet seulement (sessionStorage) et oubliée à la déconnexion.
- Refusé pour un compte désactivé ou inconnu. Seule trace côté compte : la date de « dernier accès » de l'utilisateur est mise à jour comme pour toute utilisation de son jeton.

## 1.10.17 — Lecteur Stream sur Safari : marqueurs SCTE, statistiques et volume

Cédric, 2026-10-21 : l'onglet SCTE ne se remplit pas pour philippe.gourgand@okast.tv.
- Cause : ses sessions viennent de Safari. Shaka y lit le HLS en natif par défaut (`useNativeHlsOnSafari: true`) : le navigateur télécharge lui-même playlists et segments, donc rien n'est visible côté application (sessions enregistrées avec 0 requête, 0 marqueur, pas de LUFS), alors que les mêmes sessions sous Chrome voient plus de 1000 requêtes et 31 marqueurs. Ce n'était pas lié au droit admin.
- Correctif : `useNativeHlsOnSafari: false` et `preferNativeHls: false`, pour que Safari passe par le mode MSE de Shaka comme Chrome.

## 1.10.16 — Onglet SCTE : un tag illisible ne vide plus la liste

Cédric, 2026-10-21 : l'onglet SCTE ne se remplit pas pour un utilisateur admin.
- Le décodage des balises SCTE (OATCLS, DATERANGE, sections TS) est protégé : une balise mal formée est ignorée au lieu de faire perdre tous les marqueurs de la playlist (et les heures des segments) en échec silencieux.

## 1.10.15 — Utilisateur admin : mêmes réglages que la clé maître

Cédric, 2026-10-21 : un utilisateur à qui on donne le rôle admin ne voyait pas tous les paramètres du Check.
- Les réglages du formulaire Check (logo, URL du lecteur, Broadpeak, suppression d'un lien), les boutons de suppression Ad Load / Monétisation / chaîne, les tags IAB et les règles de mots-clés suivent maintenant le droit admin (`IS_ADMIN`) et non plus la clé maître seule.
- Côté serveur, les routes correspondantes (suppression ad load / monétisation, modification et suppression d'une source, tags IAB, règles de mots-clés) acceptent les admins.
- Restent réservés à la clé maître : onglets Utilisateurs et API/MCP, journal d'accès, maintenance de la base. La liste des chaînes visibles reste celle réglée sur l'utilisateur.

## 1.10.14 — Onglet SCTE : informations au niveau de PlayProbe

Cédric, 2026-10-21 : l'affichage SCTE est frugal comparé à PlayProbe.
- Bandeau d'état : « Contenu programme, aucune coupure active » ou « En coupure » avec début, durée annoncée et temps restant ; décompte des marqueurs par source (TS, OATCLS, CUE-OUT, DATERANGE).
- Tableau enrichi : pastille OUT/IN, source(s), détails décodés (commande, identifiant d'évènement, durée, retour automatique, type de segmentation, UPID), ligne dépliable avec tous les champs et la valeur brute.
- Les balises `EXT-OATCLS-SCTE35` (base64) et les attributs hexadécimaux des `EXT-X-DATERANGE` sont maintenant décodés. Un même saut vu par plusieurs sources reste une ligne mais garde chaque source.
- `EXT-X-CUE-OUT-CONT` n'est plus compté comme un nouveau marqueur.
- Décodeur SCTE-35 manuel (hexadécimal ou base64) sous le tableau.

## 1.10.13 — Lecteur Stream : retrait du délai de 30 s

Cédric, 2026-10-21 : « c'est pire, ça ne lit rien ».
- Le délai de présentation forcé à 30 s (1.10.12) dépasse probablement la fenêtre du direct (playlists minuscules) : Shaka ne trouve plus de segments à lire. Retiré : Shaka recalcule lui-même son délai (3 segments, plafonné à la taille de la playlist).
- Tampon conservé mais plus modeste : `rebufferingGoal` 4 s, `bufferingGoal` 20 s, `bufferBehind` 30 s.

## 1.10.12 — Lecteur Stream : tampon réel (fin des arrêts permanents)

Cédric, 2026-10-21 : « c'est de pire en pire, et le mini player lui lit sans aucun problème » (graphique : tampon à 0-4 s en dents de scie, lecture figée presque tout le temps).
- Mesure dans le navigateur sur Memocar : avec les réglages par défaut de Shaka, le lecteur se place au bord du direct et n'a que 0,7 s de tampon en moyenne (arrêt à chaque segment, ~50 % du temps figé) ; le mini player (video.js) garde ~16 s d'avance. Ce n'est ni le traitement audio (arrêts identiques avec et sans), ni la qualité (identique en 360p), ni le serveur (tout en 200).
- Réglage ajouté : retard de 30 s sur le direct (`defaultPresentationDelay`), tampon visé 30 s, reprise après arrêt seulement avec 6 s de tampon. Mesuré : tampon moyen 16 s, temps figé divisé par deux. Conséquence : « à N s du direct » affichera ~30 s dans l'onglet Stream.
- Test : `scripts/verify-stream-stall-recovery.mjs` (contrôle du réglage).

## 1.10.11 — Annulation de la sonde de segments du diagnostic (livrée par erreur, non publiée)

Cédric, 2026-10-21 : « je ne peux plus voir le stream de Memocar ».
- Une sonde de segments avait été ajoutée au diagnostic de lecture après une analyse erronée : des segments « 404 NoSuchKey » mesurés juste après la création d'une session SSAI neuve faisaient croire à une panne d'origine. Vérifié ensuite dans le navigateur : le flux Memocar est lu normalement par video.js ET par Shaka (même 1080p), tous segments en 200. La sonde donnerait de fausses alertes : elle est retirée, le diagnostic redevient celui de 1.10.10.

## 1.10.10 — Droit admin par utilisateur

Cédric, 2026-10-21 : « dans la gestion des utilisateurs, il me faut un moyen de déclarer des droits admin ».
- Nouveau champ `isAdmin` sur chaque utilisateur (faux par défaut, jamais accordé par omission : les comptes existants ne sont pas admin). Case « Droits admin (onglet Stream, lecteur complet, vumètres) » dans le panneau d'accès de chaque utilisateur (Users), mention « admin » dans sa ligne de résumé.
- Un admin (clé master ou utilisateur avec ce droit) voit l'onglet Stream, le lecteur complet et les vumètres ; côté serveur, l'enregistrement et l'historique des sessions de lecture exigent `isAdmin`. `GET /whoami` renvoie `isAdmin`.
- Périmètre volontairement limité : les onglets Users et API & MCP et les routes `/admin/*` restent réservés à la clé master.
- Tests : `scripts/verify-user-admin-right.mjs` ; `verify-stream-sessions` / `verify-stream-scte` / `verify-stream-admin-only` / `verify-vu-meters` mis à jour.

## 1.10.9 — Stream et vumètres réservés aux admins ; une seule chaîne = plus de colonne

Cédric, 2026-10-21 : « le vumètre et le menu/page Stream ne sont visibles que pour les admins, corriger cela » ; « avec 1 seule chaîne, on supprime la colonne. Le lecteur et les vumètres se rangent alors sous la barre d'icônes ».
- Admins seulement (clé master) : l'onglet Stream (menu et page), le lecteur complet et les vumètres. Avant, l'onglet Stream s'affichait pour tout profil dont la chaîne avait une URL de lecteur, et les vumètres pour tous. Côté serveur, `POST /channel-stream-session` et `GET /channel-stream-sessions` renvoient 403 à un non-admin. `GET /channel-stream-scte` reste ouvert : la frise SCTE de l'onglet Analyse (tous profils) en dépend. Le lecteur simple reste visible pour tous.
- Une seule chaîne : la colonne des chaînes disparaît ; le lecteur simple (même élément, la lecture n'est pas coupée) et les vumètres se rangent sous la barre d'icônes, qui passe à 128 px de large. La chaîne est chargée d'office (une fois). À partir de 2 chaînes, le bandeau habituel revient.
- Tests : `scripts/verify-stream-admin-only.mjs`, `scripts/verify-vu-meters.mjs` (mis à jour).

## 1.10.8 — Lecteur Stream : relance automatique d'un flux figé

Cédric, 2026-10-21 : lecture laissée toute la nuit, « le player semble s'être arrêté vers 2:30 UTC ».
- Diagnostic (session n° 32 en D1) : la session a duré de 21:15 à 04:30 UTC, mais la lecture s'est figée à ~02:25 UTC, juste après un marqueur SCTE de début de coupure (02:24:58, jamais suivi d'un retour). 786 mises en tampon, 2 h 39 de buffering, 2 h 05 de retard sur le direct, une seule requête en erreur : le moteur n'a jamais repris et rien ne le relançait.
- Nouveau : si `currentTime` ne bouge plus alors que la lecture n'est pas en pause, escalade automatique : à 20 s relance des requêtes (`retryStreaming`), à 45 s saut au bord du direct, à 90 s rechargement complet du manifeste (puis nouvel essai de saut / rechargement toutes les 120 s si le blocage dure). Chaque relance est écrite dans le journal et dans les erreurs de la session (visibles dans l'historique).
- Cause racine du blocage (coupure pub / SSAI) non identifiée : si une session se fige à nouveau, les lignes de relance dans l'historique donnent l'heure exacte à comparer avec les coupures.
- Test : `scripts/verify-stream-stall-recovery.mjs`.

## 1.10.7 — Lecteur Stream : éléments alignés horizontalement

Cédric, 2026-10-21 : « assure-toi que tous les éléments sont bien alignés horizontalement dans le player ».
- Cause : le message d'état (« Session enregistrée. ») héritait d'une marge haute de 8 px et d'une hauteur minimale, ce qui le décalait vers le bas par rapport au bouton, au LIVE, aux infos et au sélecteur de qualité.
- Les éléments de la barre du lecteur ont maintenant des marges nulles et sont centrés sur le même axe (mesuré dans Chromium : tous au même pixel, y compris Play / Muet / durée / plein écran dans la vidéo).

## 1.10.7 — Lecteur : alignement de la barre ; vumètres réactifs, L et R seulement

Cédric, 2026-10-21 : « assure-toi que tous les éléments sont bien alignés horizontalement dans le player » ; « les vumètres ne bougent pas assez rapidement, enlève les canaux autres que L et R ».
- Alignement : le message d'état (« Session enregistrée. ») héritait d'une marge haute de 8 px et d'une hauteur minimale, ce qui le décalait par rapport au bouton, au LIVE, aux infos et au sélecteur de qualité. Marges nulles, tous centrés sur le même axe (mesuré dans Chromium, y compris Play / Muet / durée / plein écran dans la vidéo).
- Vumètres : boucle de rafraîchissement dédiée à 100 ms (avant : 1 s avec le reste de l'onglet), niveau du dernier bloc de 100 ms (avant : moyenne sur 400 ms), transition CSS raccourcie (0,08 s). Remis à vide à l'arrêt de la lecture.
- Seuls L et R sont affichés ; les autres canaux (C, LFE, Ls, Rs) sont ignorés par le composant.

## 1.10.6 — Vumètres : toujours visibles, deux fois plus hauts

Cédric, 2026-10-20 : « elle doit s'afficher même si pas de son, et sa hauteur doit être plus grande (double) ».
- Le composant est affiché en permanence ; sans son (pas de lecture, flux muet, mono) il montre deux barres L / R vides.
- Hauteur des barres doublée (130 → 260 px ; 70 → 140 px sur mobile).

## 1.10.5 — Vumètres des canaux : composant autonome sous la barre d'icônes

Cédric, 2026-10-20 : « déplace les vumètres de l'onglet loudness et affiche-les comme une barre verticale en dessous de la seconde barre de menu (celle avec les icônes), cela doit rester un composant autonome ».
- Les barres « Canaux » quittent l'onglet Stream > Loudness. Nouveau composant `client/vu-meters.js` (`#vuMeters`), sous la barre d'icônes, visible quel que soit l'onglet : une barre verticale par canal (échelle −60 à 0 dBFS, orange au-delà de −12, rouge au-delà de −3, valeur en dB au-dessus, nom du canal dessous).
- Interface unique : `vuMetersUpdate(levels)` / `vuMetersClear()` ; le lecteur du Stream lui pousse les niveaux, rien d'autre. Toujours affiché (L/R à vide sans signal) ; remis à vide à chaque changement de chaîne.
- Mobile : le composant passe sous la rangée d'onglets, barres plus courtes.
- Test : `scripts/verify-vu-meters.mjs`.

## 1.10.4 — Favoris dans le bandeau des chaînes

Cédric, 2026-10-20 : « un mécanisme de favoris, une petite étoile à 5 branches, jaune quand sélectionnée, qui marquerait une chaîne comme favorite et l'afficherait toujours en haut de la barre ».
- Étoile à 5 branches dans chaque ligne du bandeau : grise (contour) par défaut, jaune pleine quand la chaîne est favorite. Cliquable à la souris et au clavier (Entrée / Espace), sans ouvrir la chaîne.
- Les favorites sont toujours en haut, l'ordre d'origine est conservé dans chaque groupe.
- Stockage par navigateur (`localStorage`, clé `es_epg_favorite_channels`).
- Les dates max d'EPG sont mises en cache : cocher une étoile ne relance pas l'appel batch.
- Test : `scripts/verify-channel-favorites.mjs`.

## 1.10.3 — Bandeau des chaînes : hauteur = tout l'écran visible

Cédric, 2026-10-20 : « la hauteur de la première barre verticale est mal calculée, elle devrait être la hauteur disponible dans la view, afin que le player soit bien ancré en bas de l'écran ».
- Le bandeau prend toute la hauteur visible (bas de l'écran moins 16 px) au lieu de la hauteur de son contenu : la liste défile au milieu, le lecteur simple reste collé en bas. Recalculé au défilement et au redimensionnement (`fitChannelSidebar`, `client/tabs.js`) ; sous 760 px, hauteur naturelle.

## 1.10.2 — Nouveau cadre : chaînes | onglets verticaux | cartouche compact

Cédric, 2026-10-20 : « on perd beaucoup de place à l'écran avec ce cartouche en haut, puis les tabs » — maquettes validées : barre verticale des chaînes, puis barre verticale d'icônes des onglets, un header avec l'essentiel, le lecteur simple en bas à gauche de la barre des chaînes. Le header global et le contenu des onglets ne changent pas.
- Onglets : barre verticale d'icônes entre le bandeau des chaînes et le contenu (rangée défilable sous 760 px). Mêmes boutons et même logique (`activateTab`, visibilité par profil).
- Bandeau des chaînes : toujours le sélecteur (la grille de tuiles ≤ 3 chaînes est supprimée), avec « + Nouvelle chaîne » en bas de liste.
- Lecteur simple : déplacé du cartouche vers le bas du bandeau des chaînes, visible dans tous les onglets ; il n'est plus recréé quand on actualise la chaîne (même flux).
- Cartouche : une ligne (≈ 45 px au lieu d'environ 120) ; ID / UUID repliés derrière une pastille « ID ».
- Tests adaptés à la nouvelle structure (grille, seuil à 3 chaînes, onglets horizontaux, lecteur dans le cartouche).

## 1.10.1 — Stream : le loudness passe dans l'onglet Lecteur & QoE

Cédric, 2026-10-20 : « déplace aussi la partie loudness dans le premier tab, QoE, en dessous de débit et tampon » puis « passe en version 1.10.1 » (changement de minor demandé explicitement).
- Le bloc Loudness (EBU R128 : intégré, court terme, pic, plage, graphe avec bande cible, niveau par canal) est maintenant dans Lecteur & QoE, sous « Débit et tampon sur la session ».
- Le sous-onglet « SCTE & loudness » devient « SCTE » : frise des coupures, tableau et marqueurs vus.

## 1.9.115 — Stream : la frise des coupures commence maintenant, liste avec ascenseur

Cédric, 2026-10-20 : « le widget m'a affiché des marqueurs dans le passé, inutile car non observés ».
- La fenêtre de 4 h s'ouvre à l'instant où la page est construite (et « Aujourd'hui » y revient) au lieu de 3 h avant. Le bouton « ← 4 h » reste là pour consulter le passé observé.
- Le tableau n'affiche plus les coupures passées non observées ; il garde OK, décalé, absent et à venir.
- Au-delà de 10 lignes, le tableau des coupures (et celui des marqueurs vus) défile avec un ascenseur, l'en-tête restant visible.

## 1.9.114 — Stream : bandeau du lecteur sur une seule ligne, contrôles en surimpression

Cédric, 2026-10-20 : « cette box player a des informations redondantes, il faut harmoniser et faire tenir tout sur une seule ligne ; pause et silence peuvent être en surimpression ».
- Une seule ligne au-dessus de la vidéo : boutons de session, durée de session, LIVE · écart au direct · résolution, débit et codecs, statut, sélecteur de qualité.
- Pause, son et plein écran passent en surimpression sur la vidéo (dégradé en bas, plus visibles au survol).
- Redondances supprimées : « Direct · en lecture depuis » (déjà dans la durée de session) et « Lecture en cours. » (le statut ne s'affiche plus que pour un chargement ou une erreur). En VOD, position / durée reste affichée dans la surimpression.

## 1.9.113 — Stream : les trous entre segments sont tracés dans le journal

Cédric, 2026-10-20 (capture Memocar : segments reçus en 70–150 ms mais tampon vide pendant près d'une minute). Le lecteur journalise désormais chaque saut de trou (« Trou franchi par le lecteur ») pour distinguer un trou dans les timestamps des segments d'un flux limité au bord du direct. Aucun autre changement de comportement.

## 1.9.112 — Stream : un lecteur bloqué est diagnostiqué au lieu de rester noir

Cédric, 2026-10-20 : « quasiment toutes les chaînes se lisent immédiatement sauf Memocar qui reste bloqué en écran noir ».
- **Reprise automatique** : si rien ne démarre 6 s après le lancement, la mesure audio (loudness) est coupée pour la session — c'est la seule chose que cet onglet ajoute au flux — et la lecture est relancée ; le journal le mentionne.
- **Diagnostic à 14 s** : le statut dit pourquoi (aucune donnée reçue / données reçues mais lecture qui ne démarre pas / son sans image, codec vidéo probablement non pris en charge / erreur de décodage du navigateur), avec les codecs de la piste.
- Le journal enregistre aussi les événements du lecteur vidéo (waiting, stalled, error, loadedmetadata, canplay).
- La cause exacte pour Memocar n'a pas pu être reproduite sans accès à son flux : si le blocage persiste, le message de statut et l'onglet Journal la désigneront.

## 1.9.111 — Stream : les programmes dans la frise des coupures

Cédric, 2026-10-20 : « dans la frise il manque les programmes en cours ». La frise de l'onglet SCTE a maintenant une ligne **Programmes** au-dessus des coupures attendues et des marqueurs relevés (même fenêtre de 4 h, navigation incluse) ; le programme en cours est en doré, le titre est lisible sur les blocs assez larges et dans l'infobulle des autres.

## 1.9.110 — Stream : la frise des coupures est affichée dans l'onglet SCTE

Cédric, 2026-10-20 : « ça renvoie vers une autre page, aucun sens. Il faut remettre la frise et afficher les marqueurs attendus et ceux relevés ».
- Le bouton « Ouvrir la Frise » est remplacé par une frise intégrée (fenêtre de 4 h, navigation ← 4 h / 4 h → / Aujourd'hui, heure UTC) : ligne **Attendues** (coupures du calendrier) et ligne **Relevées** (marqueurs SCTE-35 vus, y compris ceux de la session en cours), plage observée en bleu clair, trait rouge = maintenant.
- Couleurs : vert = à l'heure (≤ 10 s), orange = décalé (≤ 90 s), rouge = marqueur absent (seulement si le flux était regardé), bleu = marqueur hors calendrier, gris = à venir ou non observé.
- Le tableau dessous suit la même fenêtre et affiche aussi « Non observé » pour les coupures passées sans session.

## 1.9.109 — Stream : le lecteur reste visible dans tous les sous-onglets

Cédric, 2026-10-20 : « le lecteur devrait rester visible dans tous les onglets ». Le lecteur et ses boutons de session sont désormais au-dessus des trois sous-onglets (Lecteur & QoE, SCTE & loudness, Historique) au lieu d'être dans le premier.

## 1.9.108 — Stream : analyse statique retirée, onglet refait selon les maquettes (graphes, 3 sous-onglets)

Cédric, 2026-10-20 : « le code de l'ancienne analyse est maintenant inutile, retire-le (analyse statique). Ensuite on est très loin des maquettes que tu avais proposées, il manque les graphes ».
- **Analyse statique retirée** : sous-onglet, routes serveur (`/channel-stream-check`, `-latest`, `-history`, `-manifest`), libs (`stream-analyzer`, `hls-playlist`, `fmp4`), modèle `stream-checks`, tests, textes i18n et README. La table `stream_checks` est supprimée par la migration 0022. Les marqueurs SCTE-35 (décodeur `scte35.js`/`mpeg-ts.js`) sont conservés : le lecteur s'en sert.
- **Sous-onglets** : Lecteur & QoE | SCTE & loudness | Historique. La lecture continue quand on passe de l'un à l'autre.
- **Lecteur & QoE** : « Terminer et enregistrer » / « Abandonner » ; indicateur LIVE avec l'écart au direct, résolution, débit et codecs ; sélecteur de qualité (Auto ou palier fixe) ; tuiles 1re image (Bon/Lent, cible < 3 s), mises en tampon, images perdues, bascules ABR avec la suite des résolutions, débit estimé (et débit du flux), tampon (et minimum de la session) ; **graphes** : débit estimé et débit joué avec marqueurs de bascule, niveau de tampon avec zones rouges quand la lecture se fige ; inspecteur Vue d'ensemble / Pistes / Réseau (statut HTTP, échecs en rouge) / Manifest / Appareil / Journal.
- **SCTE & loudness** : tuiles loudness intégré (badge Dans la cible / Hors cible), court terme, pic, plage LRA ; graphe du loudness court terme avec la bande cible −23 ± 1 ; niveau par canal ; tableau « coupures du calendrier / marqueurs vus » (OK, décalé de n s, marqueur absent, à venir) ; bouton vers la Frise ; liste des marqueurs vus.
- **Historique** : recommandations, quatre tendances avec mini-courbes (démarrage médian, mises en tampon par heure, débit joué, loudness médian), tableau des sessions avec colonnes SCTE et loudness, détail dépliable (réseau, lecteur, marqueurs) et export JSON.
- **Serveur** : les sessions enregistrent aussi LRA, tampon minimal, débit moyen par segment, nombre de marqueurs vus et suite des bascules (valeurs filtrées côté serveur).
- Vérifié dans un vrai Chromium avec un flux HLS local (2 qualités) : lecture, changement de qualité, graphes, sessions enregistrées.
- **Migration à appliquer** : `wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0022_drop_stream_checks.sql` (après les 0020 et 0021 si ce n'est pas déjà fait).

## 1.9.107 — Frise : la ligne SCTE du flux est toujours visible

Cédric, 2026-10-20 : « la frise ne s'affiche pas du tout ». La ligne des marqueurs SCTE-35 du flux n'apparaissait que s'il existait déjà des sessions de lecture enregistrées sur la fenêtre, donc elle restait invisible tant qu'aucune session n'avait eu lieu (ou si les migrations 0020/0021 n'étaient pas appliquées). Désormais, pour toute chaîne qui a une URL de flux, la ligne et sa légende sont toujours affichées ; sans session sur la période, la légende explique comment la remplir (lancer une lecture dans l'onglet Stream pendant une coupure).
- Vérifié dans un vrai Chromium : le bundle se charge sans erreur et la Frise s'affiche.

## 1.9.106 — Stream : lecteur QoE fiabilisé (durée, tampon, audio, diagnostic)

Cédric, 2026-10-20 : « l'affichage du player semble faux sur les durées » (1:03 / 596523:14:07 sur un direct) et un flux qui ne se lançait pas dans le lecteur QoE alors que l'aperçu le joue.
- **Durée** : la barre native est remplacée par une barre propre (lecture/pause, son, plein écran). En direct : « Direct · en lecture depuis 1:03 » ; en VOD : position / durée.
- **Mises en tampon** : le tampon initial (chargement) n'est plus compté comme une mise en tampon, ni dans leur durée cumulée ; seuls les arrêts après le premier démarrage comptent.
- **Audio / loudness** : le contexte audio est créé au clic (geste utilisateur) et le lecteur n'est branché dessus que s'il tourne réellement. Un contexte suspendu pouvait rendre la lecture muette ou la bloquer.
- **Diagnostic d'échec réseau** : le message précise si la playlist est bloquée par CORS, injoignable, en erreur HTTP, ou accessible (problème de segments/format). Il utilise le `fetch` natif, car celui de l'app transforme toute erreur réseau en faux 503.

## 1.9.105 — Stream : marqueurs SCTE-35, loudness, formats par langue (phase 3)

Cédric, 2026-10-20 : « corrige les formats selon la langue, puis attaque phase 3 ».
- **Formats selon la langue** (sous-onglet Lecteur & QoE) : virgule décimale et « Mbit/s », « Ko » en français ; point décimal, « Mbps » et « KB » en anglais ; singulier/pluriel (« 1 bascule de qualité » / « 1 quality switch »).
- **Loudness** mesuré sur le son réellement lu (EBU R128 / BS.1770) : instantané (400 ms), court terme (3 s), intégré avec seuils de silence, pic d'échantillon, niveau par canal. Fonctionne pour tout conteneur, MPEG-TS compris. Le son n'est plus coupé au lancement de la lecture (la mesure en a besoin). Recommandations : loudness intégré médian hors −23 LUFS ± 1 (sessions de 60 s et plus), pic proche de 0 dBFS.
- **Marqueurs SCTE-35 vus dans le flux** : décodés dans le navigateur avec le même décodeur que l'analyse serveur (`lib/scte35.js` et `lib/mpeg-ts.js`, copiés dans `client/stream-ts-decoder.js` par `scripts/generate-stream-ts-decoder.mjs`), plus les tags de playlist (`EXT-X-DATERANGE`, `EXT-X-CUE-OUT/IN`). L'heure d'un marqueur = `PROGRAM-DATE-TIME` du segment + décalage PTS ; sans date de programme elle est marquée approximative (« ~ »). Tableau en direct dans le sous-onglet.
- **Frise** (onglet Analyse) : deuxième ligne sous les coupures importées. Point vert = marqueur à l'heure (≤ 10 s du calendrier), orange = décalé (≤ 90 s), bleu = hors calendrier. Une coupure du calendrier sans marqueur alors qu'une session regardait devient rouge ; hors des périodes regardées, rien n'est affirmé.
- **Serveur** : `POST /channel-stream-session` accepte `scte_events` ; `GET /channel-stream-scte` (fenêtre 8 jours max) renvoie marqueurs et périodes regardées. Conservation 15 jours, purge quotidienne, suppression de chaîne incluse.
- **Migration à appliquer avant le déploiement** : `wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0021_stream_scte_events.sql` (et la 0020 si ce n'est pas déjà fait).
- Tests : `verify-stream-loudness.mjs`, `verify-stream-scte.mjs`, `verify-stream-player.mjs` (étendu).

## 1.9.104 — Stream : textes explicatifs retirés du sous-onglet Lecteur & QoE

Cédric, 2026-10-20 : « enlève le texte inutile ». Suppression des trois phrases d'aide du sous-onglet (lecture/CORS, recommandations, sessions). Les messages d'erreur (dont CORS) restent.

## 1.9.103 — Onglet Stream : sessions de lecture et recommandations (phase 2)

Suite de la phase 1 (1.9.102).
- **Sessions enregistrées** : à l'arrêt de la lecture (ou fermeture de la page), une session d'au moins 10 s est enregistrée avec ses indicateurs (démarrage, mises en tampon, débits, bascules, images perdues, erreurs, requêtes en échec). Conservation 15 jours (purge quotidienne, comme `stream_checks`).
- **Recommandations** : calculées sur les sessions des 15 derniers jours — erreurs de lecture, mises en tampon (> 2 % du temps, erreur au-delà de 5 %), requêtes en échec, démarrage médian > 3 s, marge de débit faible, qualité instable (> 20 bascules/h), images perdues. « Aucune anomalie » sinon.
- **Tableau des sessions** : date, durée, 1re image, mises en tampon, débit joué, bascules, résolution, résultat.
- **Serveur** : `POST /channel-stream-session`, `GET /channel-stream-sessions`. L'URL du flux vient de la source côté serveur, jamais du corps de la requête ; seuls des indicateurs numériques sont conservés. La suppression d'une chaîne efface aussi ses sessions.
- **Migration à appliquer** : `wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0020_stream_sessions.sql` (avant le déploiement).
- Tests : `verify-stream-player.mjs` (étendu) et `verify-stream-sessions.mjs`.

## 1.9.102 — Onglet Stream : sous-onglet « Lecteur & QoE » (phase 1)

Cédric, 2026-10-20 : intégration d'une partie de simple-abr-player pour analyser un flux en lecture réelle. L'onglet Stream a désormais deux sous-onglets : « Analyse statique » (inchangée) et « Lecteur & QoE ».
- **Lecteur** : lit le `player_url` de la chaîne avec Shaka Player 4.7.11, chargé à la demande depuis cdnjs (jamais au chargement de la page). La lecture s'arrête au changement de chaîne ou de sous-onglet.
- **Indicateurs en direct** (toutes les secondes) : démarrage, mises en tampon (nombre et durée), débit joué et résolution, débit estimé et bascules, latence direct et tampon, images perdues.
- **Journal réseau** : 60 dernières requêtes (playlist, segment) avec taille, durée et débit.
- **Erreurs** : une erreur HTTP/CORS est signalée comme telle (le CDN doit autoriser la lecture depuis la page ; sinon un proxy sera nécessaire).
- Aucun changement serveur ni base. Test : `scripts/verify-stream-player.mjs`.

## 1.9.101 — Import des coupures SCTE : fichiers désormais lus en UTC

Cédric, 2026-10-08 : « les fichiers CSV des SCTE sont maintenant en UTC, il faut revoir l'import ». Le rapport SCTE « ad break » (`date, adbreak_name, start_time, duration_s`) n'est plus converti depuis l'heure de Paris : le fuseau par défaut devient **UTC** (heure lue telle quelle, plus de décalage de 2 h en été / 1 h en hiver, plus d'avertissement de conversion). Un ancien export encore en heure de Paris reste importable avec `timezone: "Europe/Paris"` dans le corps de `POST /channel-ad-load-import` / `/channel-ad-load-breaks` (conversion inchangée, heure d'été/hiver incluse). Un fuseau inconnu retombe sur UTC avec avertissement.
- **Données déjà en base** : les coupures importées depuis un ancien export Paris avaient été converties en UTC, donc leurs instants sont les mêmes que ceux d'un nouvel export UTC de la même période : un réimport les écrase (clé chaîne + `break_start`) sans doublon. Seul un import « décalé » ancien (avant 1.9.91, heure murale lue comme UTC) laisserait des lignes à +2 h : dans ce cas, supprimer les données importées de la chaîne puis réimporter, ou réimporter avec `timezone: "Europe/Paris"` qui remplace la fenêtre.
- Aide et test `verify-breaks-timezone.mjs` mis à jour (défaut UTC, option Paris, repli).

## 1.9.100 — URL de lecture exposée pour FAST Control

- `GET /v1/api/channels` expose `player_url` depuis `source.playerUrl`, ou `null` si aucun flux n’est renseigné.
- Import possible depuis FAST → Channel settings dans OKAST Ad Server 7.8.17, via la correspondance EPG canonique ; l’UUID chaîne FAST reste distinct.
- Le feed XML/JSON reste privé ; scope `channels:read` inchangé. Aucune migration supplémentaire.
- Repart de 1.9.99 et conserve les diagnostics Broadpeak, sommes horaires, totaux hebdomadaires et échelle logarithmique des heatmaps ajoutés en 1.9.96–1.9.99.

## 1.9.99 — Heatmap SSAI : échelle logarithmique (les deux vues)

Cédric, 2026-10-08 : « même défaut » sur la vue « impressions par coupure » ; la racine carrée de 1.9.98 compressait encore trop quand un pic dépasse de très loin la moyenne. Les deux vues (insertions/impressions et par coupure) utilisent désormais la même échelle **logarithmique** entre la plus petite valeur non nulle et le maximum de la semaine : 0 réel = teinte la plus pâle seule, gris = pas de donnée, et chaque ordre de grandeur occupe la même largeur de palette. Les valeurs exactes restent dans l'infobulle et le détail au clic.

## 1.9.98 — Heatmap SSAI : échelle des couleurs lisible (les petites valeurs ne se confondent plus avec 0)

Cédric, 2026-10-08 : sur une semaine à 4 895 insertions, presque toutes les cases avaient la même teinte, qu'il y ait 0 impression ou plusieurs dizaines. Cause : échelle linéaire sur le maximum de la semaine ; une seule case très chargée (mardi 18 h) renvoyait 198 ou 14 dans la teinte du 0. Désormais : **0 réel = teinte la plus pâle uniquement**, toute valeur > 0 démarre à la teinte suivante, et l'échelle est en **racine carrée** (un pic n'écrase plus le reste). Les totaux de la semaine n'étaient pas en cause (somme exacte des cases). Aide de la heatmap mise à jour.

## 1.9.97 — Heatmap SSAI Broadpeak : total hebdomadaire d'insertions et d'impressions

Cédric, 2026-10-08 : ajouter, pour chaque semaine, le nombre total d'insertions / impressions. Une ligne « Total de la semaine » (insertions · impressions · taux de rendu) s'affiche au-dessus de la grille, calculée sur la plateforme sélectionnée (ou toutes), dans les deux vues (cases / par coupure). Les heures sans donnée ne comptent pas.

## 1.9.96 — Broadpeak (Spica, Plex…) : somme des points par heure + bouton « Diagnostic Broadpeak »

Cédric, 2026-10-08 : « très peu d'impressions alors que les dashboards Broadpeak en montrent bien plus ». Relecture du code : pas d'erreur de calcul trouvée, mais un point fragile corrigé et un outil ajouté pour trancher.
- **Correction** : `buildSsaiHeatmap` écrasait la valeur d'une case si Broadpeak renvoyait plusieurs points pour la même heure (clé en double, granularité plus fine que l'heure) ; il les **somme** désormais.
- **Diagnostic** : bouton « Diagnostic Broadpeak » dans la heatmap SSAI (API : `/channel-ssai-heatmap?…&diagnostic=1`). Pour chaque plateforme / serviceId, il liste **toutes** les séries `*Chart` renvoyées (points, somme, non nuls, première/dernière clé, clés en double) pour la semaine affichée, à comparer au dashboard. Permet de voir si l'app lit le bon indicateur (`adImpressionsChart`) ou si une autre série correspond au chiffre du dashboard.
- Rappel : les métriques de consommation Broadpeak peuvent avoir jusqu'à 24 h de retard ; les heures sont en UTC.
- Tests : `verify-broadpeak-sum-diagnostic.mjs`.

## 1.9.95 — Affichage : les rediffusions rapprochées d'un contenu court ne sont plus masquées

Cédric, 2026-10-08 : « il faut affiner » (suite de 1.9.94). La lecture regroupait toute ligne de même `program_id` distante de moins de 3 h de la précédente, pour absorber les corrections d'horaire ; une chaîne à contenus courts en boucle (Trailers…) voyait ses rediffusions rapprochées fusionnées en une seule.
- **Critère** : chaque contrôle insère le feed complet ; deux lignes de même `program_id` portant le **même `checked_at`** figurent ensemble dans le même feed, donc ce sont des diffusions distinctes. Dans chaque grappe de 3 h, on garde désormais toutes les lignes du contrôle le plus récent (une par créneau exact, `id` le plus grand), et on écarte les versions plus anciennes d'autres contrôles (comportement « correction d'horaire » conservé).
- Limite connue : une ligne plus ancienne sortie de la fenêtre du feed et située à moins de 3 h d'une rediffusion plus récente reste absorbée (cas rare, en bord de fenêtre).
- Tests : 2 contrôles ajoutés dans `verify-programs-query-performance.mjs` (3 rediffusions à 1 h d'écart conservées, ancienne version absorbée).

## 1.9.94 — Grilles à trous (chaînes Radio Times en boucle) : le nettoyage supprimait les rediffusions

Cédric, 2026-10-08 : « la plupart des chaînes Radio Times affichent des trous dans leur grille, c'est impossible » (exemple : Voyages & Saveurs, 1a95a4ec…). Comparaison avec le XML d'origine : le feed du 7 octobre contient 25 programmes sans aucun trou (00:59 → 00:39), la base n'en gardait que 7 (6 h 16 de grille).
- **Cause** : l'identité d'un programme (`program_identities`) est unique par (chaîne, assetID) ; toutes les rediffusions d'un même contenu partagent donc un `program_id`. Le nettoyage lancé après chaque contrôle (`collapseRedundantProgramSnapshotsForChannel`, passe 1) ne gardait, par `program_id`, que la ligne la plus récente de toute la table — donc **une seule diffusion par contenu**, toutes les autres étant effacées. Une chaîne qui boucle 6 à 8 épisodes sur 24 h perdait ~75 % de sa grille. Les chaînes à contenu non répété (Love News, Nachrichten 360 : 24 h/jour) n'étaient pas touchées.
- **Correction** : deux lignes de même `program_id` ne sont fusionnées que si leurs plages horaires se chevauchent (même diffusion, éventuellement corrigée) ; une chaîne linéaire ne diffuse qu'un programme à la fois, deux diffusions distinctes ne se chevauchent donc jamais. La plus ancienne version est supprimée, départage inchangé (`checked_at` récent, puis `id` le plus petit). Même correction dans la version « toute la table » (`/admin/collapse-redundant-programs`), qui pagine désormais par curseur (un `program_id` rediffusé reste légitimement dupliqué).
- **Après déploiement** : relancer un contrôle des chaînes concernées (bouton de rafraîchissement ou cron de 04:00) restaure toute la fenêtre actuelle du feed (environ de la veille jusqu'à +7 jours). Ce qui a déjà été effacé avant cette fenêtre n'est pas récupérable depuis la base.
- Tests : 6 nouveaux contrôles dans `verify-collapse-redundant-snapshots-per-channel.mjs` (boucle de 4 diffusions × 2 contrôles, correction d'horaire, version toute table) ; `verify-insert-programs-dedup.mjs` aligné sur la nouvelle sémantique.
- Non modifié, à surveiller : la lecture (`dedupeByProgramIdCluster`) regroupe encore deux lignes de même `program_id` distantes de moins de 3 h ; une rediffusion du même contenu à moins de 3 h d'intervalle serait donc masquée à l'affichage.

## 1.9.93 — Écart entre coupures : mesure fin → début (contenu vu entre deux pauses)

Cédric, 2026-10-02 : doute sur le calcul (l'écart était mesuré de début à début, une coupure de 2 min 18 s « mangeait » une partie des 5 min interdites). Désormais les seuils (interdit ≤ 5 min, cible réglable, moyenne, médiane, histogramme, part par heure) s'appliquent au **contenu entre la fin d'une coupure et le début de la suivante** ; sans durée connue, rien ne change. L'écart début → début reste calculé et affiché : tableau « Les intervalles les plus courts » à deux colonnes (« Écart (début → début) » et « Contenu entre coupures (fin → début) »), moyenne début → début sous la tuile « Écart moyen ». API : `measure: "end_to_start"`, `avg_start_to_start_min`, `median_start_to_start_min`, et `content_s` / `content_min` par intervalle (`interval_s` reste début → début). Aide mise à jour. Le test `verify-break-spacing.mjs` exécute enfin ses contrôles de chevauchement (un `process.exit` placé trop tôt les court-circuitait).

## 1.9.92 — Page d'aide mise à jour

Cédric, 2026-10-01 : « la page d'aide me semble très en retard ». `/help` décrit maintenant l'app actuelle : onglets Stream, Monétisation et Ads, charge publicitaire et écart entre coupures, import SCTE / as run (ordre à suivre), fuseaux horaires (SCTE en heure de Paris, XML et as run en UTC), conservation des données, API partenaire et MCP, nouveaux endpoints. Nouveaux contrôles dans `verify-help-page.mjs`.

## 1.9.91 — Rapport SCTE « ad break » : heures lues en heure de Paris, converties en UTC

Cédric, 2026-10-01 : « le rapport ad break scte est en heure de Paris » (les XML d'EPG et l'as run sont en UTC). Jusqu'ici l'import lisait ces heures comme de l'UTC (suffixe `Z`) : toutes les coupures étaient stockées avec 2 h de trop en été (1 h en hiver), donc mal croisées avec les programmes. Preuve : sur Spica, les coupures du 8/09 à 07:00:00, 07:18:20 et 07:39:41 tombent, une fois décalées de −2 h, exactement sur les fins de programme de l'as run (05:00:00.000, 05:18:20.906, 05:39:41.151Z) ; ~30 % des 11 360 coupures de juin–octobre tombent à ±3 s d'un trou entre deux programmes avec −2 h, contre ~0 % sans.
- Format `date / adbreak_name / start_time / duration_s` : heures converties de Europe/Paris vers UTC à l'import, heure d'été/hiver incluse (paramètre `timezone`, défaut `Europe/Paris`, `UTC` pour un export déjà UTC ; le format provisoire `break_start` ISO n'est jamais converti).
- La date stockée de chaque coupure est maintenant la date UTC de l'instant converti (cohérente avec les heures, l'EPG et l'as run).
- **Réimport = remplacement de la plage** : les anciennes lignes (décalées) n'ont pas la même clé (chaîne, début) que les nouvelles et seraient restées en doublon ; l'import supprime donc les coupures de la chaîne comprises entre le premier début du fichier −3 h et le dernier +3 h avant d'insérer, et l'indique dans les avertissements. Les coupures d'avant cette plage ne sont pas touchées.
- À faire : réimporter le fichier SCTE de chaque chaîne déjà importée (Spica, Ina 70, Memocar si leurs exports sont aussi en heure de Paris — non vérifié pour ces deux-là, faute d'as run).
- Test `verify-breaks-timezone.mjs` (15 contrôles) ; `verify-adload-breaks-real-format.mjs` lit désormais ses fixtures en UTC explicite.

## 1.9.90 — Import « as run » : EPG du passé reconstitué depuis le playout

Cédric, 2026-10-01 : les XML d'EPG ne vont que vers le futur ; pour avoir plus d'historique à traiter et comparer, il exporte le rapport « as run » du playout (ce qui a réellement été diffusé). Import depuis le 1er juin 2026, à refaire ensuite pour d'autres chaînes. Analyse du fichier Spica réel (9 754 lignes) :
- **Même bouton « Importer un rapport (CSV) »** de l'onglet Ads : le format as run est reconnu à son en-tête (`custom_id`, `cuepoints`…) ; route dédiée `POST /channel-asrun-import` en plus.
- **Doublons** : 53 % des lignes du fichier sont des répétitions exactes → dédoublonnage sur (custom_id, début) ; un réimport ou deux exports qui se chevauchent n'insèrent jamais deux fois le même créneau.
- **`number_of_ad_breaks` ignoré** (vaut 0 partout, inutilisable). Horaire réel = début → fin (contenu + pub) ; l'écart avec « duration (sec) » donne le temps de pub inséré.
- **Habillages écartés** (jingles, countdowns < 120 s), **plancher de date** 2026-06-01 (paramètre `since`), titres nettoyés (code retiré, espaces).
- **N'écrase jamais l'EPG réelle** : seules les diffusions antérieures à la première EPG XML de la chaîne sont insérées (Spica : avant le 20 août). Stockage dans `programs` (format `asrun`, sans identité) → frise, analyse et charge pub × EPG les lisent sans changement ; aucun nettoyage existant n'y touche.
- **Résumé d'import** : lignes lues, doublons, habillages, déjà importées, chevauchement EPG, et **trous d'enregistrement** du playout (Spica : 65 trous d'environ 6 h 45, la nuit, depuis le 3 août) signalés comme période non enregistrée, jamais comblée.
- Effet de bord utile : le « premier programme EPG connu » recule, donc des coupures SCTE plus anciennes deviennent importables.
- Test `verify-asrun-import.mjs` (23 contrôles).

## 1.9.89 — Graphique « coupures / heure » en barres verticales

Cédric, 2026-10-01 : « adopte pour ce graph le même design de barres verticales que celui de "Où les coupures sont trop rapprochées" ». La courbe horaire (et la courbe quotidienne) du profil de charge publicitaire devient un histogramme de barres verticales au même style que la bande horaire de l'écart entre coupures : barres à sommet arrondi, couleurs du thème, ligne pointillée à la moyenne de la période (barres sous la moyenne atténuées), valeur affichée sur le pic uniquement, axe Y (max / 0), date en gras à minuit puis graduations toutes les 6 h. Survol (infobulle avec écart vs moyenne et charge %) et navigation par semaine inchangés.

## 1.9.88 — Écart entre coupures : chevauchements exclus, histogramme, bande horaire, tableau par nature (maquette A4)

Cédric, 2026-09-30, capture à l'appui : l'indicateur d'écart « est illisible » (et affichait « 0 min » pour les plus courts). Diagnostic sur la production (Spica) : ces « 0 min » sont des intervalles de 1 à 6 s entre deux « coupures » de ~137 s — le même marqueur SCTE redéclenché, pas une coupure de plus. 360 paires sur 6 340 (5,7 %) sont dans ce cas ; elles gonflaient le compte « interdit » (≤ 5 min : 795 dont 360 chevauchements, 435 vraies) et tiraient la moyenne vers le bas. Les 435 vraies sont des coupures « enchaînées » : la suivante démarre ~2 s après la fin de la précédente (4 min 35 s de pub d'affilée pour le spectateur).

`computeBreakSpacing` : une coupure démarrant avant la fin de la précédente (`break_duration_s`) est retirée de la séquence et comptée à part (`overlap_count`, `overlap_pct`, `overlap_examples`) ; l'intervalle suivant se mesure depuis la coupure d'origine. Sans durée connue, aucune détection (comportement antérieur). Nouveaux champs : `chained_count` (suivante à ≤ 30 s après la fin de la précédente, dans les ≤ 5 min), `histogram` (31 tranches d'une minute, dernière = 30+), `intervals_by_hour_utc` (pour afficher une PART par heure, pas un compte brut), `worst_intervals[].kind` (`chained` / `forbidden` / `below`), `interval_s`, `prev_duration_s`. Les chiffres de moyenne/médiane/« sous la cible » changent donc : les chevauchements n'en font plus partie.

Interface (carte Ad Load Profile) : l'ancien bloc d'alerte texte est remplacé par une carte « Écart entre coupures » — champ de cible réglable, 5 indicateurs (écart moyen, médiane, sous la cible, interdits, chevauchements), histogramme une barre par minute avec repères « interdit » et « cible » et les chevauchements hachurés à part, bande horaire « part d'intervalles sous la cible par heure UTC », tableau des intervalles les plus courts étiquetés par nature (Interdit · enchaînées / Interdit / Sous la cible / Chevauchement). Tests : `verify-break-spacing.mjs` étendu (30 contrôles) ; `verify-adload-gating.mjs` réparé (stub `formatLocalizedShortDate` manquant, échec préexistant sans rapport).

## 1.9.87 — Heatmap SSAI : métrique « Impressions par coupure » + graphique 24 h (maquette A1)

Cédric, 2026-09-30 : « commence par ajouter le A1 » (maquette issue de l'analyse du rapport Adrenaline Spica Life : les impressions brutes sont faussées par le volume de coupures — une heure très chargée produit mécaniquement plus d'impressions sans avoir plus de public).

Serveur : `lib/ssai-heatmap.js` gagne `buildBreaksPerHourGrid` (coupures détaillées par case jour × heure UTC ; `null` quand aucune coupure détaillée n'existe sur la semaine, jamais des zéros) et `computeImpressionsPerBreak` (ratio par case ; `hourly` et `overall` PONDÉRÉS Σ impressions ÷ Σ coupures, pas des moyennes de ratios ; `null` — jamais 0 ni division par zéro — pour une heure sans réponse Broadpeak ou sans coupure). `GET /channel-ssai-heatmap` renvoie un nouveau champ `per_break` (best-effort : sans D1 ou sans import détaillé il vaut `null` et la heatmap historique reste identique).

Interface (Monétisation → heatmap SSAI) : un sélecteur « Insertions / impressions » (vue historique en diagonale, inchangée) / « Impressions par coupure », visible seulement quand `per_break` existe. La nouvelle vue affiche un graphique 24 h (barres vertes au-dessus de la moyenne de la semaine, grises en dessous, ligne de moyenne, 3 valeurs les plus hautes annotées, axe UTC + heure de Paris avec prise en compte de l'heure d'été) puis la grille 7×24 des ratios ; le détail au clic donne « impressions ÷ coupures = ratio ». Test `verify-ssai-impressions-per-break.mjs` (9 contrôles) ; `verify-ssai-heatmap-client` et `verify-ssai-broadpeak` inchangés et verts.

Limite assumée : le graphique porte sur la semaine affichée (navigateur de semaine existant), pas encore sur l'historique complet avec onglets par semaine comme dans la maquette.

## 1.9.86 — Rétention des programmes portée à 6 mois (180 jours)

Cédric, 2026-09-30 : « je souhaite modifier la période de rétention des données et la porter à 6 mois ».

`RETENTION_DAYS` passe de 90 à 180 (`models/programs.js`, purge quotidienne `runRetentionCleanup` ; copies alignées dans `routes/content.js`, `routes/v1-api.js`, `lib/mcp-server.js`). Le champ `range=90d` de l'ADN / Contenu / API / MCP conserve son nom par compatibilité mais couvre désormais 180 jours ; libellé UI « Historique complet (6 mois) », aide et doc API mises à jour. Plafonds de lecture `DNA_QUERY_LIMIT` et `CONTENT_QUERY_LIMIT` relevés de 5 000 à 10 000 lignes pour ne pas tronquer les chaînes denses sur 6 mois (le drapeau `truncated` reste exposé). Non modifiés, volontairement : `stream_checks` (15 jours) et `access_audit` (48 h), autres jeux de données à rétention propre. Aucune purge rétroactive : les données plus anciennes que 90 jours déjà supprimées ne reviennent pas ; l'historique se reconstitue progressivement. Tests `verify-db-stats-program-id-coverage` (retention_days = 180) et `verify-collapse-redundant-snapshots-per-channel` (aligné sur le comportement 1.9.83) mis à jour.

## 1.9.85 — Écart entre coupures : cible ajustable + seuil « interdit » à 5 min

Cédric, 2026-09-30 : « il faudrait que cette cible soit un paramètre ajustable. À noter que toutes les plateformes interdisent des écarts de 5 min et moins ».

Cible ajustable (défaut 12, bornes 1–60 ; valeur invalide ou absente → 12) : champ « Cible d'écart (min) » dans la carte Ad Load (recalcule à la volée), paramètre `target_minutes` sur `/channel-ad-load`, `/v1/api/channels/ad-load` et l'outil MCP `get_channel_ad_load`. Nouveau seuil fixe, indépendant de la cible : les intervalles ≤ 5 min (interdits par toutes les plateformes) sont comptés à part — `forbidden_count`, `forbidden_pct`, `forbidden_max_minutes` — et affichés dans l'alerte. Ils remplacent l'ancien `very_short_*` (« moins de la moitié de la cible »), devenu sans objet. Test `verify-break-spacing.mjs` étendu (cibles en chaîne, bornes, frontière 5 min / 5 min 01 s).

## 1.9.84 — Indicateur d'écart entre coupures pub (cible plateformes : 12 min)

Cédric, 2026-09-30 : « il serait intéressant d'avoir un indicateur qui calcule l'écart moyen entre les coupures pubs. Sachant que les plateformes demandent en moyenne des coupures toutes les 12 min, il faut détecter les possibles intervalles de temps plus courts ».

Ajout de `computeBreakSpacing` (`lib/adload.js`) : écarts début-à-début entre coupures consécutives (données SCTE `ad_load_breaks`), moyenne / médiane / minimum, nombre et % d'intervalles strictement inférieurs à 12 min, heures UTC les plus concernées, 3 intervalles les plus courts. Les trous > 180 min (arrêt de diffusion / données manquantes) sont exclus et comptés. Exposé dans `break_spacing` (routes internes, `/v1/api/channels/ad-load`, outil MCP `get_channel_ad_load`) et dans l'UI : carte KPI « Écart moyen entre coupures » + bloc d'alerte quand des intervalles sont sous la cible. Nouveau test `scripts/verify-break-spacing.mjs` (19 contrôles).

Validation sur la production : Spica — moyenne 11,0 min, 4 508 / 6 349 intervalles < 12 min, 941 < 6 min, 9 trous > 180 min ; Ina 70 — 20,3 min ; Memocar.fr — 18,1 min.

## 1.9.83 — Dédoublonnage post-check : couvre désormais les lignes sans program_id et les créneaux identiques à program_id différents

Cédric, 2026-09-30, chaîne Love Crime & History France (uuid `f4812452-32f9-435d-9655-3fb2350da77b`, channel_id `4161`) : « comment peut-on avoir ENCORE des doublons ». Diagnostic sur la base de production : 12 créneaux (même `channel_id`/`start_at`/`end_at`) présents en double sur cette chaîne ; table entière : 8 188 créneaux dupliqués, 9 202 lignes en trop. Chaque paire de la chaîne 4161 = une ligne plus ancienne SANS `program_id` (captée quand la résolution d'identité n'avait pas abouti) + une ligne plus récente du même créneau AVEC `program_id`.

Cause : `collapseRedundantProgramSnapshotsForChannel` (1.9.7x, nettoyage après chaque check) ne supprimait que les lignes ayant un `program_id` et n'étant pas la plus récente de CE `program_id`. Une ligne à `program_id` NULL n'était donc jamais candidate, ni jamais vue comme remplacée par la ligne plus récente du même créneau. Seconde famille (3 419 créneaux) : mêmes horaires, `program_id` tous différents (fossiles de l'ancien bug d'identité) — `collapseDuplicateIdentitySlots` ne tourne que via un endpoint manuel. Les lectures (`queryProgramsInRange`) dédoublonnaient déjà : aucun indicateur n'était faussé, seul le stockage grossissait.

Correctif : `collapseRedundantProgramSnapshotsForChannel` enchaîne maintenant une 2ᵉ passe par créneau exact (`ROW_NUMBER() OVER (PARTITION BY start_at, end_at ORDER BY checked_at DESC, (program_id IS NULL), id)`), conforme à la règle « base la déduplication sur les horaires seuls ». Une vraie correction d'horaire (start/end différents) n'est jamais touchée. Vérifié sur une vraie base SQLite en mémoire : NULL+pid → 1 ligne, pids distincts → 1 ligne, correction d'horaire → 2 lignes conservées, autre chaîne intacte, égalité de `checked_at` → la ligne avec `program_id` gagne. Nettoyage ponctuel de la production exécuté séparément (voir la conversation).

## 1.9.82 — Vue hebdomadaire : indique quand la semaine affichée diffère de celle avec de vrais programmes

Cédric, 2026-09-28, chaîne "Viaggi & Sapori" (uuid `400834d8-4b53-404c-9ead-2fb1399885d8`) : « la gestion de base des programmes est toujours pourrie : cette chaine a des programmes dans la frise mais aucun dans la heatmap ». Diagnostic sur données réelles avant tout correctif : `buildHeatmap` (`lib/heatmap.js`) a été vérifié correct pour les deux semaines concernées — la semaine du 28/09 est réellement vide (0 programme en base pour cette chaîne sur cette période) et celle du 05/10 affiche exactement les 7 programmes réels. Ce n'est donc pas un bug d'agrégation.

La vraie cause : la Frise et la Vue hebdomadaire, sur le même onglet Analyse, ne s'accordent jamais sur quelle semaine afficher par défaut. La Frise (`timeline.js`) se cale sur les vrais programmes trouvés par le dernier check, qui peuvent être à plusieurs jours dans le futur pour une chaîne tout juste ajoutée ; la Vue hebdomadaire (`heatmap.js`), elle, revient systématiquement à la semaine calendaire réelle en cours, sans jamais regarder où se trouve la couverture EPG réelle de la chaîne. Résultat : une grille vide, correcte pour la semaine affichée, mais rien n'indiquait que les deux panneaux du même onglet regardaient deux semaines différentes.

Correctif : quand la semaine affichée est entièrement vide, la Vue hebdomadaire interroge `GET /channel-latest-epg-date` (la même route qui alimente déjà le « EPG disponible jusqu'au » du cartouche, `getLatestEpgDate`, `models/programs.js` — aucune nouvelle requête D1) et, si la couverture EPG réelle tombe sur une autre semaine, affiche un message avec la date exacte et un bouton « Aller à cette semaine » qui bascule directement la grille dessus. Aucun saut automatique — une semaine sciemment consultée pour vérifier un creux réel n'est jamais forcée ailleurs.

## 1.9.81 — Clés API/MCP : modifier les scopes d'une clé existante sans changer son token

Cédric, 2026-09-27, en creusant l'analyse de monétisation Spica : la clé
API derrière le connecteur MCP "EPG_doc" n'avait pas le scope
`monetization:read`, bloquant `get_channel_monetization` et
`get_channel_ssai_heatmap`. Jusqu'ici, la seule façon d'ajouter un scope
manquant était de supprimer la clé et d'en recréer une — ce qui génère un
nouveau token et casse tout connecteur déjà configuré avec l'ancien.
Cédric a choisi l'option "B" : corriger ça proprement plutôt que de
passer par le contournement (créer une clé de remplacement à la main et
reconfigurer le connecteur).

Nouveau `PATCH /admin/api-keys/:id/scopes` (`updateApiKeyScopes`,
`models/api-keys.js`) : édite les scopes d'une clé EN PLACE — le token,
son hash et l'index inverse `apikeytoken:` restent strictement
inchangés, donc tout connecteur ou client déjà configuré avec ce token
continue de fonctionner sans la moindre reconfiguration. Distinct de
`POST /admin/api-keys` (nouvelle clé, nouveau token) et de `DELETE`
(suppression) — `accessModes` reste volontairement intouché par ce
endpoint, la lacune réelle ne concernait que les scopes.

Onglet "API & MCP" : chaque clé a maintenant un bouton "Modifier les
scopes" (à côté de Révoquer/Supprimer), ouvrant une fenêtre qui
pré-coche les scopes déjà accordés à cette clé — jamais une ardoise
vierge — parmi le catalogue complet des scopes connus, puis envoie le
PATCH ci-dessus.

## 1.9.80 — Frise : le vrai mécanisme complet derrière l'empilement (résolution de chevauchement par fraîcheur, pas juste le doublon exact)

Cédric, 2026-09-25, immédiatement après le déploiement de 1.9.79 : "deployé
et tjrs meme pb. tu as le fichier xml en permanence il n'est aps
raisonnable que le code ne soit pas capable d'affciher les programmes en
cours sur les 4 heures sans qu'il y ait des erreurs. il ne peut pas y
avoir de doublons ni d'orphelons ou l'ingestion est completement buggué."

1.9.79 corrigeait bien un vrai bug réel (ligne orpheline jamais identifiée
face à sa version identifiée plus tard, pour un créneau strictement
identique) — vérifié déployé sur le Worker en production. Mais Cédric
avait raison : ce n'était qu'une partie du problème. Comparaison directe,
chaîne par chaîne de vérification (`checked_at`), des vraies données brutes
JDS TV : **chaque vérification individuelle est parfaitement cohérente en
interne — zéro chevauchement au sein d'un seul contrôle**, confirmé sur 7
contrôles distincts entre le 24 et le 25/09. L'empilement (44 lignes dans
une fenêtre de 4h) n'apparaît QUE lorsqu'on fusionne les résultats de
contrôles DIFFÉRENTS : la grille de JDS TV était activement révisée
programme par programme à mesure qu'un événement en direct approchait, si
bien qu'un contrôle plus récent produisait des programmes suffisamment
différents (titre et/ou horaire au-delà de la tolérance de correspondance
floue de `program-identities.js`) pour résoudre une identité totalement
différente — jamais reconnue comme "le même créneau, révisé", jamais
supplantée. Les deux versions gardaient chacune leur propre `program_id`
résolu, survivaient chacune correctement à `dedupeByProgramIdCluster` (ce
n'était donc jamais un bug de dédoublonnage par identité), et ne se
chevauchaient qu'une fois empilées ensemble sur la même frise.

Correctif définitif, qui remplace le correctif plus étroit de 1.9.79 (un
doublon exact n'étant qu'un cas particulier de chevauchement total) : une
chaîne linéaire ne diffuse jamais deux programmes en même temps — donc dès
que deux lignes survivantes se chevauchent réellement dans le temps, quelle
que soit leur identité respective (ou l'absence d'identité), une seule peut
être réelle. Nouvelle fonction `resolveOverlapsByRecency`
(`src/models/programs.js`) : sélection gloutonne par intervalle, la
vérification la plus récente d'abord — une ligne est conservée sauf si elle
chevauche une ligne déjà retenue et plus fraîche. Deux occurrences qui ne se
chevauchent réellement jamais (par ex. une même émission récurrente,
plusieurs jours d'écart) ne sont jamais en concurrence et survivent toutes
les deux, sans changement de comportement. Vérifié directement sur les
vraies données de production JDS TV : 44 lignes empilées → 4 lignes propres,
sans aucun chevauchement restant, correspondant exactement au contrôle le
plus récent. Six nouveaux tests directs dans
`scripts/verify-programs-identity-dedup.mjs`, suite complète relancée (0
régression au-delà des 4 échecs préexistants et sans rapport, déjà
documentés).

## 1.9.79 — Frise : correction d'un doublon entre une ligne jamais identifiée et sa version identifiée plus tard (régression JDS TV)

Cédric, 2026-09-25, juste après la livraison de 1.9.78 : "l'affichage de la
frise des programems a a nouveau ce bug d'emplilements de programems, cx'est
une regression" — capture d'écran de l'onglet Analyse, chaîne confirmée
ensuite ("jds") : JDS TV, vendredi 25 sept. 15h-19h.

Vérification directe sur les vraies données D1 de production (requête SQL
brute sur `es-epgdoctor-programs`) : une ligne d'un ancien contrôle
(2026-09-08) n'avait jamais reçu de `program_id` résolu (échec de
résolution, ou contrôle antérieur à la couverture d'identité de cette
chaîne) — rien ne l'a jamais fait disparaître depuis. Un contrôle plus
récent (2026-09-24) du même créneau exact a lui correctement résolu un
`program_id`. `queryProgramsInRange` (`src/models/programs.js`) interroge
ces deux cas en parallèle (`byIdentityRawStmt` pour les lignes avec
`program_id`, `bySlotStmt` pour les lignes sans) et ne dédoublonnait
JAMAIS entre les deux résultats — chacun de son côté était déjà
correctement dédoublonné (`dedupeByProgramIdCluster` d'un côté, la
fenêtre `ROW_NUMBER` de l'autre), mais rien ne comparait les deux
ensembles entre eux. Résultat : "Hexagone : Les Capétiens" 15h01-15h52
apparaissait deux fois (la ligne orpheline de 2026-09-08 ET la ligne
identifiée de 2026-09-24), et pareil pour une douzaine d'autres créneaux
sur cette même chaîne — un genre de doublon différent des trois bugs de
déduplication déjà corrigés les 2026-09-17/18 (qui étaient chacun DANS
l'un des deux chemins, jamais ENTRE les deux).

Correctif : une ligne identifiée est désormais toujours prioritaire sur
une ligne orpheline pour un créneau (`start_at`, `end_at`) strictement
identique — même principe que celui déjà utilisé par
`program-identities.js` (correspondance exacte d'horaire) et par
`collapseDuplicateIdentitySlots` : deux vrais programmes distincts ne
partagent jamais un début ET une fin strictement identiques sur une
chaîne linéaire. Une ligne orpheline sans homologue identifié dans le
même créneau continue de s'afficher normalement — seul le cas de
doublon exact est concerné. Trois nouveaux tests directs dans
`scripts/verify-programs-identity-dedup.mjs` couvrent le scénario exact
de JDS TV (créneau, un `program_id` NULL, un résolu) ainsi que le cas où
une ligne orpheline sans doublon doit continuer de s'afficher.

## 1.9.78 — Broadpeak SSAI multi-plateforme : une chaîne peut avoir plusieurs serviceId (un par plateforme de distribution)

Cédric, 2026-09-25, juste après avoir livré la version à un seul
`broadpeakServiceId` par chaîne (1.9.76/1.9.77) : "chaque chaine avec BPK
est donc distribuable sur plusieurs plateforems. j'ai des codes service
ID differents dans ce cas la. voici une liste de plateforme: Rakuten TV;
Xiaomi TV+, TCL, Plex" — un seul numéro par chaîne n'était donc jamais
vraiment suffisant : une même chaîne avec un accès Broadpeak SSAI peut
être distribuée sur plusieurs plateformes, chacune avec son propre
serviceId Broadpeak.

**Modèle de données.** `broadpeakServiceId` (un nombre) est remplacé par
`broadpeakServices` (un tableau `{platform, serviceId}`, un par
plateforme de distribution) comme nouvelle source de vérité. L'ancien
champ n'est ni migré ni effacé — il reste lu en repli
(`getSourceBroadpeakServices`) pour toute chaîne jamais retouchée par le
nouvel éditeur : elle continue de fonctionner exactement comme avant
(une seule plateforme, sans nom), sans script de migration ni ressaisie
forcée.

**Admin (onglet Vérifier).** Le champ "Accès SSAI Broadpeak" devient un
éditeur à plusieurs lignes — une ligne par plateforme (nom + serviceId),
un bouton "+ Ajouter une plateforme", suggestions Rakuten TV / Xiaomi
TV+ / TCL / Plex, et une validation qui refuse une ligne incomplète
(plateforme vide ou serviceId non numérique) avant l'enregistrement.

**Heatmap SSAI horaire (onglet Monétisation).** Un nouveau sélecteur de
plateforme apparaît (masqué par défaut, affiché uniquement si la chaîne
a plus d'une plateforme configurée) : "Toutes les plateformes" combine
l'activité réelle de chaque plateforme dans une seule grille
(`mergeSsaiHeatmaps` — une case reste vide seulement si AUCUNE plateforme
n'a de donnée ce créneau, jamais un faux 0 dès qu'une seule plateforme en
a une), ou on isole une plateforme précise.

**API / MCP.** `get_channel_ad_load` et `get_channel_monetization`
(REST + MCP) gagnent un champ additif `ssai_by_platform` (le détail par
plateforme, `ssai_totals` restant le total combiné inchangé).
`get_channel_ssai_heatmap` (route interne, REST `/v1/api/channels/
ssai-heatmap`, outil MCP) gagne un paramètre `platform` optionnel ; le
champ `service_id` (singulier) est remplacé par `platforms` (la liste
des plateformes configurées) et `platform` (laquelle cette réponse
représente — un nom précis ou `"all"`).

## 1.9.77 — Heatmap SSAI horaire : chaque case affiche insertions ET impressions (triangle diagonal)

Cédric, 2026-09-25, sur la carte "Publicité réelle heure par heure (SSAI
Broadpeak)" de l'onglet Monétisation : "on a un selecteur qui propose de
voir soit l'insertion, soit l'impression. Ca serait mieux que chaque
case affiche cela sous la forme d'un carré coupé en deux selon la
diagonale : partie haute colorée par insertion, la partie basse par
impression. un clic sur ce carré donne en details les chiffres
insertions, impressions, et le ratio donc de render rate."

Le `<select>` insertions/impressions est supprimé — chaque case de la
grille affiche désormais les deux métriques en même temps, sous forme
de deux triangles obtenus par `clip-path` : le triangle du haut coloré
selon les insertions, celui du bas selon les impressions, sur la même
rampe de couleurs partagée. L'échelle de couleur (`maxV`) est calculée
sur les valeurs d'insertions ET d'impressions combinées, pour que les
deux triangles restent comparables entre eux — un triangle bas plus
clair signale un vrai décrochage de render rate, pas un artefact
d'échelle.

Un clic sur une case affiche désormais les insertions, les impressions,
et le taux de rendu calculé (impressions ÷ insertions). Cas particulier
géré explicitement : à 0 insertion, le taux de rendu est signalé comme
non calculable plutôt que d'afficher un faux 0 % ou un `NaN`.

Aucun changement d'API — uniquement l'affichage client de la carte
heatmap (`src/frontend/client/monetization-view.js`,
`src/frontend/styles.js`, `src/frontend/client/i18n.js`).

## 1.9.76 — get_channel_monetization et get_channel_ad_load cross-référencent maintenant le vrai SSAI Broadpeak

Cédric, 2026-09-25, juste après avoir confirmé que l'intégration
Broadpeak SSAI fonctionne en production : "il faut du coup revoir MCP
et api pour prendre en compte cela et retourner des infos differentes
selon les demandes." Clarifié en échangeant sur la portée exacte :
enrichir `get_channel_monetization` (revenu) et `get_channel_ad_load`
(inventaire planifié) avec les vraies données Broadpeak, plutôt que
simplement exposer un flag de configuration partout — REST et MCP
uniquement, l'onglet Monétisation/Ad Load interne n'est pas concerné
par ce chantier.

### Nouveau helper partagé : `fetchSsaiCrossReference` (`lib/broadpeak.js`)

Une seule fonction, réutilisée par les quatre points d'entrée concernés
(REST + MCP, pour chacun des deux outils), plutôt que dupliquer la
logique. Distingue volontairement deux questions indépendantes — même
discipline "trois états honnêtes" que `get_channel_ssai_heatmap` :

- `configured` — une simple lecture KV, toujours résolue même sans
  période à comparer, pour ne jamais confondre "cette chaîne n'a pas
  d'accès Broadpeak" avec "elle en a un mais rien à comparer pour
  l'instant".
- `totals`/`warning` — tentés uniquement quand une vraie période est
  fournie (`stats.period`) ET que la chaîne est configurée — pas de
  revenu/inventaire importé signifie rien à aligner, jamais une erreur.

Nouveau `sumBroadpeakTotals` (aussi dans `lib/broadpeak.js`) additionne
les `*Chart` bruts de Broadpeak en totaux simples (insertions,
impressions), en préservant les vrais zéros.

### `get_channel_ad_load` (REST `GET /v1/api/channels/ad-load` + outil MCP)

`data.ssai_totals` ajoute les vraies insertions/impressions Broadpeak
sur EXACTEMENT la même période que `data.stats.period` (l'inventaire
d'avails planifiés), pour calculer un vrai taux de remplissage
(insertions réelles ÷ avails planifiés) — jusqu'ici seul
`get_channel_ad_fill_rate` (Ad Server) offrait un rapprochement réel,
et depuis une source différente (décisions Ad Server, pas SSAI
Broadpeak). `meta.ssai_configured`/`meta.ssai_warning` complètent la
réponse, jamais en remplacement des champs existants.

### `get_channel_monetization` (REST `GET /v1/api/channels/monetization` + outil MCP)

Même ajout, aligné cette fois sur la période de revenu réellement
importée — permet un vrai rapprochement revenu ÷ activité publicitaire
réelle (ex. un eCPM calculé sur des impressions réelles, pas
uniquement déclarées par le partenaire).

### Documentation

`API_ENDPOINTS` (`lib/api-docs.js`) mis à jour pour les deux endpoints
— descriptions et exemples de réponse incluant `ssai_totals`/
`ssai_configured`/`ssai_warning` — répercuté automatiquement dans
l'OpenAPI, la doc HTML et Postman générés.

### Tests

Nouvelles vérifications à trois niveaux : unitaire
(`scripts/verify-ssai-broadpeak.mjs`, +9 vérifications pour
`sumBroadpeakTotals`/`fetchSsaiCrossReference`), REST
(`scripts/verify-v1-api-monetization.mjs` +6,
`scripts/verify-v1-api-widgets.mjs` +4) et MCP
(`scripts/verify-mcp-server.mjs` +6, avec extension du harnais de test
pour simuler `ad_load_daily` et le secret `BROADPEAK_TOKEN`). Suite
complète re-exécutée (178 scripts) : 174 passent, les 4 mêmes échecs
pré-existants et sans rapport — zéro régression.

## 1.9.75 — Répartition par device repliée par défaut

Cédric, 2026-09-25 : "affiche la repartition par device dans une
collapsable fermeé par defaut." Le tableau "Répartition par device" de
l'onglet Monétisation (`monetizationStatsBody`,
`client/monetization-view.js`) passe d'un titre de section fixe (`<div
class="widget-header">` + tableau toujours visible) à un vrai
`<details>`/`<summary>` HTML natif, replié par défaut (pas d'attribut
`open`) — même mécanique déjà utilisée pour l'échantillon brut pivot
(`details.raw`, `doctor-run.js`) et les événements SCTE-35
(`stream-track-scte-details`, `stream-view.js`), donc aucun JS
supplémentaire à câbler : le navigateur gère seul l'ouverture/fermeture.
Nouvelle classe `.mon-device-details` (`styles.js`) — un titre à taille
réelle (Fraunces 600, 15px, comme les autres h3 de card) plutôt que le
petit libellé gris de `.raw`, puisque c'est un vrai contenu à parcourir
et pas une sortie technique brute.

## 1.9.74 — Intégration Broadpeak SSAI industrialisée : serviceId par chaîne, REST/MCP, et une heatmap réelle à l'heure

Cédric, 2026-09-25, juste après l'analyse ponctuelle de la consommation
SSAI Broadpeak de Spica Adrenaline (récupérée via un `curl` manuel
contre `https://api.broadpeak.io/v1/consumption`, token et serviceId
`75008` fournis en direct dans le chat) : "oui il faut integrer et
industrialiser. ajouter a chaque chaine l'option (SSAI brodpeak avec le
numero de serviceID). Alors pour les chaiens, comme spica qui ont cela,
on peut raffiner notre heatmap et redescendr à l'heure plutôt que la
journée." Ce curl ponctuel devient un vrai client (`lib/broadpeak.js`),
un champ de configuration par chaîne, et une nouvelle heatmap
day×hour alimentée par des données Broadpeak réelles — jamais une
estimation.

### Nouveau champ par chaîne : `broadpeakServiceId`

Chaque source (`models/sources.js`) porte désormais un
`broadpeakServiceId` optionnel (`null` par défaut), au même endroit que
`logoUrl`/`playerUrl` — préservé tel quel à chaque re-check
(`upsertSource`), jamais réinitialisé. `PATCH` sur la route existante
de mise à jour de source (`routes/sources.js`) accepte désormais
`broadpeak_service_id` (nombre ou `null` pour l'effacer ; 400 sur toute
autre valeur), aux côtés de `logo_url`/`player_url`. Un nouveau champ
"Accès SSAI Broadpeak (serviceId)" apparaît dans la fiche de
vérification d'une chaîne (`tab-check.js`), avec son propre bouton
Enregistrer — laissé vide pour l'immense majorité des chaînes qui n'ont
pas d'accès direct à Broadpeak.

### Nouveau client `lib/broadpeak.js` — `fetchBroadpeakConsumption`

Un seul token Broadpeak, tenant-wide (`BROADPEAK_TOKEN`, secret
Cloudflare Worker documenté dans `wrangler.toml`) — ce n'est que le
paramètre `serviceIds` de l'appel qui varie par chaîne, jamais le
token. Suit exactement la convention "best-effort, ne lève jamais"
déjà établie par `lib/adserving-api.js`'s `fetchAdServingDecisions` :
retourne toujours `{ data, error }`, jamais une exception — token
absent, `serviceId` invalide, dates invalides, échec réseau, réponse
non-200 ou JSON illisible deviennent tous un `error` lisible plutôt
qu'un crash. Interroge `groupBy=hour` et récupère
`adInsertionsChart`/`adImpressionsChart` — l'API Broadpeak renvoie
toujours une série complète (des vrais `0` explicites sur les heures
silencieuses, jamais un trou), ce qui permet de distinguer un vrai zéro
d'une heure sans donnée.

### Nouvelle heatmap day×hour réelle : `lib/ssai-heatmap.js`

Une deuxième grille, séparée du calendrier journalier de revenus
Rakuten ajouté plus tôt le même jour (celui-ci reste quotidien — c'est
la granularité de son propre import) : `buildSsaiHeatmap` construit une
grille 7×24 (insertions et impressions) à partir des `*Chart` bruts de
Broadpeak, en préservant la distinction "0 réel" vs "pas de donnée"
(`null`) — la case grisée d'une heure sans point Broadpeak ne se
confond jamais avec une case à zéro insertion. Nouvelle carte
"Publicité réelle heure par heure (SSAI Broadpeak)" dans l'onglet
Monétisation (`client/monetization-view.js`), avec sélecteur de
métrique et navigation semaine par semaine — même mécanique `hm-grid`
que les heatmaps Analyse/Ad Load, nouveau ramp de couleur `ssai` (teal,
distinct des quatre ramps existants) dans `client/heatmap.js`. Trois
états honnêtes, jamais confondus : chaîne sans accès Broadpeak
configuré (carte masquée, pas une erreur — l'immense majorité des
chaînes), accès configuré mais Broadpeak injoignable (avertissement
explicite), et succès (grille réelle).

### Exposé en lecture : REST + MCP

`GET /channel-ssai-heatmap` (interne), `GET
/v1/api/channels/ssai-heatmap` (scope `monetization:read` — le même que
`get_channel_monetization`, cette donnée reste "comment la pub est
réellement servie sur cette chaîne", juste depuis une source
complémentaire) et l'outil MCP `get_channel_ssai_heatmap` (10ᵉ endpoint
du catalogue `API_ENDPOINTS`) exposent tous les trois exactement la
même logique sous-jacente — jamais une copie divergente. `channel_id`
et `channel_uuid` acceptés, même convention que tout le reste de l'API.

### Tests

Nouveau `scripts/verify-ssai-broadpeak.mjs` (47 vérifications) couvrant
le client Broadpeak, le builder de heatmap, le modèle de source, et les
trois surfaces (route interne, REST, MCP) dans leurs trois états
(non configurée / configurée mais injoignable / succès). Suite complète
re-exécutée (178 scripts) : 174 passent, les 4 mêmes échecs
pré-existants et sans rapport
(`verify-adload-gating`, `verify-analyse-e2e`,
`verify-latest-epg-date-cartouche`, `verify-no-nested-cards`) —
zéro régression.

## 1.9.73 — Monétisation exposée en lecture sur REST + MCP, et un vrai audit des deux surfaces qui trouve trois bugs

Cédric, 2026-09-25 : "il faut mettre a jour nos apis web et le MCP afin
de pouvoir exposer (en lecture) les nouvelles données de meonetisation
et els outils. refait au passge une analyse de ces apis et tools MCP
pour verifier tout changement dans nos formats, appels et data." Deux
volets : exposer la Monétisation aux partenaires (lecture seule), et
vérifier que REST (`routes/v1-api.js`) et MCP (`lib/mcp-server.js`) —
censés décrire les mêmes opérations sur les mêmes données via deux
protocoles différents — n'avaient pas dérivé l'un de l'autre depuis
leur dernière mise à jour commune. Ce deuxième volet a trouvé trois
vrais problèmes, décrits plus bas.

### Nouveau : `GET /v1/api/channels/monetization` + outil MCP `get_channel_monetization`

Nouveau scope `monetization:read` (`models/api-keys.js` `KNOWN_SCOPES`).
Réutilise directement `getMonetizationDaily`/`getMonetizationPlatforms`
(`models/monetization.js`) et `computeMonetizationStats`
(`lib/monetization.js`) — les mêmes fonctions que l'onglet interne
Monétisation, jamais une copie. Revenus réels importés (Rakuten
aujourd'hui, d'autres plateformes prévues) — à ne surtout pas confondre
avec `get_channel_ad_load`/`ad-load:read`, qui reste de l'inventaire
publicitaire structurel/planifié, jamais du revenu.

Réponse : `{ data: { channel_id, stats, platforms, platform_labels },
meta: { platform } }`, où `stats` est exactement la forme calculée par
`computeMonetizationStats` (`period`, `totals`, `rpm_net`, `currency`,
`currency_mixed`, `daily_series`, `by_device`), ou `null` — honnêtement
— quand la chaîne n'a encore aucune ligne importée (état courant, pas
une erreur). `platform` (query param, optionnel, défaut `"all"`) filtre
sur une seule plateforme parmi celles réellement importées pour cette
chaîne ; `platforms` liste toujours l'ensemble réel, indépendamment du
filtre demandé, pour que le sélecteur d'un client sache quoi proposer.
`channel_id` ou `channel_uuid` accepté, même convention que tous les
autres endpoints (`resolveChannelIdOrError`, `models/sources.js`).

L'outil MCP `get_channel_monetization` (8ᵉ outil du catalogue
`MCP_TOOLS`) est le miroir exact : mêmes fonctions sous-jacentes, même
scope `monetization:read` (vérifié en mode `mcp` cette fois,
indépendamment du mode `api`), même shape de résultat, même défaut
`platform: "all"`.

Ajouté à `API_ENDPOINTS` (`lib/api-docs.js`) — donc automatiquement
répercuté dans l'OpenAPI live, la doc HTML live, et la collection/
l'environnement Postman générés, sans rien à changer dans
`lib/postman-export.js` (entièrement dérivé du spec OpenAPI).

### L'audit — trois dérives réelles trouvées entre REST et MCP

**1. Import manquant dans `lib/mcp-server.js` — un vrai bug de
production, jamais déclenché faute d'être testé avec le bon scope.**
`get_channel_programs` appelle `getContentIabTagsForTitles`
(`models/content-iab-tags.js`) pour enrichir chaque programme d'un
champ `iab_tags` quand l'appelant a le scope `content:read` — exactement
la même logique que `GET /v1/api/channels/programs`. Mais cette
fonction n'était tout simplement jamais importée côté MCP : tout appel
`tools/call get_channel_programs` avec `content:read` levait un vrai
`ReferenceError` non attrapé — un crash au niveau protocole, pas une
erreur d'outil propre (`isError:true`). Passé inaperçu parce que le
fixture de test existant (`mcpFullAuth`, `scripts/verify-mcp-server.mjs`)
ne portait jamais `content:read` — le chemin de code buggé n'était donc
jamais réellement exécuté par la suite de tests. Corrigé par l'import
manquant ; un nouveau test avec un fixture `content:read` dédié
(`mcpFullAuthWithContent`) prouve maintenant que l'appel s'exécute
réellement (tags IAB corrects en retour), pas seulement qu'il ne
plante plus.

**2. `channel_uuid` jamais porté côté MCP.** Cédric, 2026-08-25: "je
veux modifier l'api pour que cela soit basé sur l'uuid, sa persistance
est garantie" — appliqué à `routes/v1-api.js` à l'époque, mais jamais
répercuté sur `lib/mcp-server.js`, alors que les deux sont censés
décrire les mêmes opérations. Chaque outil MCP scopé à une chaîne
(`get_channel_programs`, `refresh_channel`, `get_channel_quality`,
`get_channel_heatmap`, `get_channel_ad_load`, `get_channel_ad_fill_rate`,
et le nouveau `get_channel_monetization`) accepte désormais
`channel_uuid` en alternative à `channel_id` (`channel_id` n'est plus
`required` dans leur `inputSchema` — les deux sont acceptés, l'un des
deux est requis à l'exécution via le nouveau helper
`resolveChannelIdOrThrow`, qui réutilise `resolveChannelId`
(`models/sources.js`) et lève une vraie `McpToolError` — jamais un
crash — sur un uuid inconnu). `toPublicChannel` expose aussi désormais
`channel_uuid` dans `list_channels`, comme le fait REST depuis le
1.8.18. Testé dynamiquement sur tout `MCP_TOOLS` (pas seulement l'outil
modifié en dernier) pour qu'un futur outil qui oublierait cette
convention échoue ici plutôt que de partir en production sans.

**3. `content:read`/`monetization:read` invisibles depuis l'interface
admin.** `content:read` existait déjà côté backend (`KNOWN_SCOPES`),
pleinement câblé et testé (enrichissement IAB sur REST et sur MCP), mais
sans case à cocher dans le formulaire de création de clé
(`tab-api-mcp.js`) — aucun administrateur ne pouvait réellement
l'accorder depuis l'app elle-même. Ajouté aux côtés du nouveau
`monetization:read`, dans le formulaire (markup) et dans la logique de
collecte des scopes du générateur (`scripts/generate-frontend-modules.mjs`
→ régénère `client/api-mcp.js`). `content:write`, en revanche, n'a
délibérément **pas** de case : aucune route ni aucun outil MCP n'impose
ce scope nulle part dans le code — l'ajouter aurait été construire une
UI pour une fonctionnalité qui n'existe pas.

Doc corrigée en passant : la description OpenAPI (`lib/api-docs.js`)
annonçait encore au futur "Un serveur MCP sera posé par-dessus cette
même API dans un second temps" — le serveur MCP est réel depuis la
1.8.3, phrase repassée au présent.

### Tests

Régression complète (177 scripts, jusqu'ici 141 passaient réellement
dans ce bac à sable — les 35 autres échouaient uniquement faute des
paquets `fast-xml-parser`/`jsdom`, jamais installés ici auparavant).
`npm install` a résolu ces deux dépendances pour de bon cette
session-ci, ce qui a permis d'exécuter réellement — pas seulement de
raisonner à la main sur — les nouveaux tests `get_channel_monetization`
(REST et MCP), la régression sur l'import manquant, et le
`channel_uuid` côté MCP : `scripts/verify-v1-api-monetization.mjs`
(nouveau, 24 vérifications), `scripts/verify-mcp-server.mjs` (étendu,
+27 vérifications), `scripts/verify-api-keys-admin-ui.mjs` (+2
vérifications pour les nouvelles cases à cocher), `scripts/verify-api-docs.mjs`
et `scripts/verify-postman-export.mjs` (mis à jour pour le 9ᵉ endpoint
réel du catalogue). Résultat : 173/177 — les 4 échecs restants
(`verify-adload-gating`, `verify-analyse-e2e`, `verify-latest-epg-date-cartouche`,
`verify-no-nested-cards`) sont des bugs pré-existants côté rendu front
de l'onglet Analyse, démasqués seulement maintenant que `jsdom` est
réellement installé (auparavant ils échouaient tous silencieusement
pour la même raison de paquet manquant) — sans rapport avec ce chantier
API/MCP, non corrigés ici, à traiter séparément.

## 1.9.72 — Renommage EPG Mastermind terminé, calendrier Monétisation moins haut, dates du graphique et des clics de heatmap localisées + jour de la semaine

Quatre sujets distincts, tous du 2026-09-25, en réponse au message de
Cédric juste après la livraison de la 1.9.71 : "où est le renommage dans
le header?? la heatmap est mieux par contre elle prend bien trop de
place, il faut changer le design en reduisant la hauteur des lignes à
juste celle du label de date, ca fera des rectangles mais c'est OK. Les
dates affcihées sur le hover dans le graph ne suivant pas la bonne
langue. ajoute au passge le jour (lundi, mardi...) devant la date.
PAreil si je click sur une case des heatmaps, corrige le format de date
et ajoute le nom du jour."

### Renommage EPG Doctor → EPG Mastermind, enfin complet

Un chantier ouvert avant la 1.9.71 mais jamais réellement fini/vérifié
avant cette livraison-là — d'où la question de Cédric. Les derniers
endroits user-facing manquants sont maintenant renommés : le nom de
l'app dans l'en-tête (`markup/shell.js`, `<span class="name">`), le pied
de page (`FOOTER`, supprimé — il ne contenait que ce nom, sans autre
information utile — retiré de `shell.js` et de l'assemblage dans
`frontend/index.js`), et la page d'aide `/help` (`frontend/help.js` :
`<title>`, tagline du logo, `<h1>`, le texte introductif, la mention
Ad Server, et son propre pied de page supprimé pour la même raison que
`FOOTER`). Le manifeste PWA (`src/assets.js`, `name`/`short_name`) est
également passé à "EPG Mastermind". Restent volontairement non
renommés, comme décidé précédemment : le template d'email de définition
de mot de passe (`routes/auth.js`) et les notifications internes
Slack/email (`lib/epg-runway-alert.js`) — ni l'un ni l'autre n'est "une
page" au sens de la demande initiale.

### Calendrier de revenus Monétisation : lignes moins hautes

Cédric, après avoir vu un vrai import multi-semaines s'afficher : "la
heatmap est mieux par contre elle prend bien trop de place, il faut
changer le design en reduisant la hauteur des lignes à juste celle du
label de date, ca fera des rectangles mais c'est OK." La classe
`.hm-cell` partagée par toutes les heatmaps de l'app force un ratio
d'aspect carré (`aspect-ratio:1`) — avec seulement 7 colonnes larges
(lundi à dimanche) au lieu des 24 colonnes étroites des heatmaps
horaires, une cellule carrée ici est nettement plus haute, et cette
hauteur se répète une fois par semaine calendaire réelle de l'import,
ce qui devient vite beaucoup de hauteur cumulée sur une période de
plusieurs mois. Une règle CSS scoped ajoutée juste après `.hm-row-7`
(`frontend/styles.js`) neutralise ce ratio uniquement pour ce composant
(`aspect-ratio:auto; height:20px`, calée sur la hauteur d'une seule
ligne de `.hm-day-label`) : les heatmaps horaires gardent leurs vraies
cellules carrées, jamais concernées par cette demande. Le résultat est
bien des rectangles plutôt que des carrés, exactement comme demandé.

### Dates du graphique de tendance Monétisation : langue correcte + jour de la semaine sur le survol

`monetizationTrendChart` et `monetizationTrendTooltipHtml`
(`client/monetization-view.js`) affichaient jusqu'ici la date brute,
non formatée, telle que stockée en base (`"2026-08-20"`) — jamais
passée par un formatage localisé, contrairement à ce que le reste de
l'app fait déjà depuis la 1.9.71. Les libellés d'axe (première/dernière
date de la période) passent maintenant par `formatLocalizedShortDate`
(même convention compacte, sans jour de semaine, que les libellés
d'axe d'`adLoadTrendChart` dans l'onglet Ads). La date affichée dans
l'infobulle au survol d'un point passe par une nouvelle fonction,
`formatLocalizedDateWithWeekday` (`client/utils.js`) : mêmes réglages
`Intl.DateTimeFormat` que `formatLocalizedDate`, avec en plus
`weekday: 'long'` — testé directement en Node avant implémentation,
l'ordre et la ponctuation sortent déjà corrects sans aucune
concaténation manuelle de chaîne (français : "lundi 31/08/2026", tout
en minuscule, sans virgule ; anglais : "Monday, 08/31/2026", avec
majuscule et virgule).

### Clic sur une case de heatmap : même correction, partout où elle s'applique

Cédric : "PAreil si je click sur une case des heatmaps, corrige le
format de date et ajoute le nom du jour." Un audit des trois heatmaps
de l'app a distingué celles qui affichent une VRAIE date calendaire
(concernées) de celles qui affichent un jour de la semaine générique
issu du serveur (déjà correctes, non concernées) :

- **Calendrier de revenus Monétisation** (`monCalRenderGrid`) —
  concerné : le clic sur une case affichait déjà une date localisée
  (`formatLocalizedShortDate`) mais sans jour de semaine ; passe
  maintenant par `formatLocalizedDateWithWeekday`.
- **Heatmap densité/fraîcheur/qualité** (`heatmap.js`,
  `hmRenderGrid`) — non concerné : son axe "jour" est un jour de
  semaine générique déjà fourni localisé par le serveur
  (`heatmap.days[d]`, ex. "Lundi"), pas une date calendaire précise —
  il n'y a donc ni bug de format ISO, ni nom de jour manquant, c'est
  déjà un nom de jour.
- **Heatmap taux de remplissage Ads** (`adload-view.js`,
  `adFillHmRenderGrid`) — non concerné pour la même raison exacte que
  la heatmap densité : elle utilise elle aussi `heatmap.days[d]`, pas
  une date calendaire.

Le titre natif (`title=`) au survol de chaque case du calendrier
Monétisation garde volontairement son format actuel sans jour de
semaine : l'en-tête de colonne au-dessus affiche déjà le jour de la
semaine (Lun/Mar/.../Dim), donc l'ajouter une deuxième fois au survol
de chaque case individuelle serait redondant.

### Tests

`scripts/verify-monetization-revenue-calendar-client.mjs` étendu (2
nouvelles vérifications : le jour de semaine apparaît bien dans le
détail au clic, en français comme en anglais). Nouveau fichier
`scripts/verify-monetization-trend-chart.mjs` (18 vérifications) qui
n'existait pas avant : couvre `monetizationTrendChart`,
`monetizationTrendTooltipHtml` et `initMonetizationTrendHover`,
localisation FR/EN comprise. Suite complète repassée après ces
changements : 176 scripts, 141 verts, 35 échecs identiques à la ligne
de base d'environnement (33 `fast-xml-parser` + 2 `jsdom`, aucun
package installable dans ce bac à sable sans accès réseau) — aucune
régression.

## 1.9.71 — Bouton de suppression de chaîne dans l'en-tête Analyse (+ deux tables oubliées de la suppression en cascade), dates localisées partout, calendrier Monétisation refait une troisième fois sur spec exacte

Trois sujets distincts, tous du 2026-09-25.

### Suppression de chaîne accessible depuis l'en-tête Analyse (réservé à la clé maître)

Cédric : "retire de la base de donnée la chaine konbini et les data
associées. On n'a aps de bouton pour faire une suppression de chaine.
ajoutes en un accessible unqiuement a un compte admin."

`DELETE /sources/:id` (`deleteSourceAndAllData`, `models/sources.js`)
existait déjà et était déjà réservé à la clé maître (1.9.27) — et avait
même déjà son propre bouton (`#deleteSourceBtn`, `client/sources.js`),
mais planqué dans le `<select>` de liens enregistrés de l'onglet Check,
loin de l'endroit où on regarde réellement la chaîne qu'on veut
supprimer. D'où le "on n'a pas de bouton" : il existait, mais pas là où
Cédric le cherchait. Un second point d'entrée, tout aussi réservé à la
clé maître (`IS_MASTER`, même garde que l'onglet Users), est ajouté
directement dans le cartouche Analyse (`renderAnalyseChannelHeader`,
`scripts/generate-frontend-modules.mjs`), juste à côté d'"Actualiser" —
visible dès qu'une fiche source existe pour la chaîne affichée
(`channelUuid`), branché sur la même route, avec le même texte de
confirmation définitive que le bouton existant. Après suppression, la
vue Analyse revient à son état vide (`#analyseEmpty`) plutôt que de
laisser un en-tête/timeline/DNA obsolètes pour une chaîne qui n'existe
plus, et la grille/barre latérale se rafraîchit pour que la chaîne
disparaisse de la liste sans recharger la page.

En auditant `deleteSourceAndAllData` pour brancher ce second bouton,
deux vraies tables manquaient de la suppression en cascade :
`monetization_daily` (migration 0019) et `stream_checks` (migration
0018) — toutes les deux ajoutées APRÈS que la liste des tables à
nettoyer ait été écrite (1.9.27, "six vraies tables") et jamais mises
à jour depuis. Supprimer une chaîne effaçait bien `programs`,
`ad_load_daily/hourly/breaks`, `content_iab_tags` et
`program_identities`, mais laissait tout l'historique monétisation et
stream derrière elle — invisible (aucun onglet ne s'affiche pour une
chaîne qui n'existe plus) mais jamais réellement effacé de D1. Corrigé
dans `CHANNEL_DATA_TABLES_WITH_UUID`/`CHANNEL_DATA_TABLES_ID_ONLY`
(`models/sources.js`) plutôt que juste pour ce cas précis — la
prochaine suppression aurait retrouvé exactement le même trou sinon.
`verify-delete-channel-and-data.mjs` étendu (26 vérifications, deux
nouvelles) pour couvrir les deux tables. Nouveau fichier
`verify-analyse-delete-channel-button.mjs` (16 vérifications) pour le
bouton lui-même : masqué pour une session non-master même avec une
chaîne réelle, masqué tant qu'aucune fiche source n'existe encore,
confirmation avant tout appel réseau, `DELETE /sources/<le bon
channelUuid>`, remise à l'état vide de la vue Analyse en cas de succès,
message d'erreur explicite en cas d'échec.

**Konbini elle-même n'a pas pu être supprimée depuis ce
bac à sable** — aucun accès à la base D1/KV de production ici (pas
d'authentification `wrangler`, pas d'identifiants). Une fois cette
version déployée, un clic sur le nouveau bouton (ou l'ancien, dans
l'onglet Check) suffit.

### Dates localisées partout dans l'application

Cédric, avec une capture d'écran montrant "10/03 00h → 10/09 23h" (ordre
mois/jour américain) dans le sélecteur de fenêtre du graphique de
tendance Ad Load, alors que l'interface était en français : "quand tu
affiches des dates elle doivent suivre le format selon la langue [...]
verifie PARTOUT dans l'application."

Cause : `adLoadTrendNavPointLabel` construisait sa date avec
`s.date.slice(5, 10)` — un découpage fixe d'une chaîne ISO
`AAAA-MM-JJ` qui donne toujours `MM-JJ` (mois d'abord), quelle que soit
la langue active. Le même bug existait à deux autres endroits générés
par `scripts/generate-frontend-modules.mjs` (`formatLatestEpgDateLine`,
`fmtShortDate` dans `channels.js`) et côté serveur
(`tooltip_date` pré-calculé dans `computeHourlyTrendSeries`,
`lib/adload.js` — un champ que le serveur ne peut de toute façon pas
construire correctement puisqu'il ne connaît pas la langue du client).

Nouvel utilitaire partagé `formatLocalizedDate`/`formatLocalizedShortDate`
(`client/utils.js`), basé sur `Intl.DateTimeFormat` avec la vraie
locale active (`fr-FR`/`en-US`, `timeZone:'UTC'` pour rester cohérent
avec la convention "jour calendaire UTC" déjà utilisée partout dans
l'app) — remplace chaque construction de date à la main. Le champ
`tooltip_date` côté serveur est supprimé entièrement (le formatage se
fait maintenant côté client, à partir des champs `date`/`hour` déjà
présents) plutôt que rapatrié dans une locale qu'il ne peut pas
connaître. Le calendrier de revenu Monétisation (voir plus bas) suit
la même règle : libellés de ligne et date du détail-clic localisés,
pas un ordre jour/mois figé.

Anglais choisi en `en-US` (mois/jour) plutôt que `en-GB` (jour/mois,
identique au français) — un choix délibéré : le bug d'origine était un
ordre américain non désiré en français, donc l'anglais doit produire
un ordre visiblement DIFFÉRENT pour que le changement de langue soit
réellement démontrable, pas juste un choix cosmétique invérifiable.

Tests : `verify-adload-trend-nav.mjs` (harnais + assertions mis à jour
avec le vrai ordre jour/mois français, plus un nouveau scénario de
changement de langue), `verify-adload-hourly-trend-chart.mjs`,
`verify-adload-trend-chart.mjs` et `verify-adload-inventory.mjs`
(les quatre avaient le même trou de harnais — `formatLocalizedShortDate`
appelé sans que `UTILS_JS` soit inclus — et les mêmes littéraux de date
obsolètes à corriger), `verify-adload-breaks.mjs` (vérifie l'absence de
`tooltip_date`, pas sa valeur).

### Calendrier de revenu Monétisation : troisième version, sur spec exacte

Immédiatement après avoir vu la version livrée en 1.9.70 (navigateur de
semaine unique, calquée sur `hmRenderGrid`/`adFillHmRenderGrid`) :
"tu as fait n'importe quoi sur la heatmap monetisation!! je veux le
composant heatmap avec en X les jours du lundi au dimanche, en y les
dates, et la couleur suivant le revenu." Une spec explicite et concrète
qui contredit directement l'approche "une semaine à la fois" de 1.9.70
(qui n'avait pas d'axe des dates en Y) — reconstruit sans nouvelle
question de clarification, vu la précision de la demande : toute la
période importée d'un coup, jours de la semaine fixes en colonnes
(X), une ligne par semaine calendaire réellement couverte (Y, chaque
ligne étiquetée par sa propre date), couleur = revenu, toujours sur les
classes CSS partagées `.hm-cell`/`.hm-detail`/`.hm-legend`. Nouvelles
classes CSS dédiées `.hm-hours-7`/`.hm-row-7` (mêmes déclarations que
`.hm-hours`/`.hm-row`, sept colonnes au lieu de vingt-quatre) —
l'ancien balisage du navigateur de semaine (1.9.70) disparaît
entièrement plutôt que d'être conservé en parallèle.

`scripts/verify-monetization-revenue-calendar-client.mjs` réécrit
entièrement une seconde fois pour verrouiller cette version finale : en-tête
Lundi→Dimanche, une ligne par semaine réellement couverte par l'import,
étiquette de ligne et date du détail-clic dans l'ordre localisé (voir
section précédente), coloration de la journée la plus rémunératrice,
et changement de langue qui inverse bien l'ordre jour/mois de
l'étiquette.

Suite complète (175 scripts, +3 depuis 1.9.70) rejouée : 140/140 tests
réellement verts, 35 échecs identiques à la ligne de base
d'environnement déjà documentée (dépendances `fast-xml-parser`/`jsdom`
absentes de ce bac à sable, aucun rapport avec ce correctif) — aucune
régression.

## 1.9.70 — Calendrier de revenu Monétisation : vrai composant heatmap partagé (semaine + navigateur), plus la vue "toute la période"

Cédric, 2026-09-25, après avoir vu le calendrier livré en 1.9.67 : "c'est
quoi cette heatmap pour la monetization? tu devais utiliser le meme
composant qu'i affcihe un point, comme ttes les autres heatmap!!"

Le premier jet (1.9.67) réutilisait bien les classes CSS `.hm-cell` /
`.hm-detail` / `.hm-legend`, mais dessinait TOUTE la période importée
d'un coup (une colonne par semaine) — pas du tout la mécanique réelle
des autres heatmaps de l'app (densité/fraîcheur/qualité dans
`heatmap.js`, taux de remplissage Ad Server dans `adload-view.js`) :
celles-ci montrent UNE semaine à la fois, avec un vrai navigateur
(← Semaine / sélecteur de date / Semaine →) et un clic sur une case qui
affiche son détail. Question posée à Cédric pour confirmer le vrai
problème avant de recoder ; il a confirmé les trois angles à la fois :
vue période entière au lieu de semaine, interaction différente, et
rendu visuel différent des autres heatmaps.

Le calendrier de revenu (`monetization-view.js`) est maintenant
reconstruit sur le même moule que `hmRenderGrid` (heatmap.js) et
`adFillHmRenderGrid` (adload-view.js) : mêmes boutons de navigation
(`icon-btn` ← Semaine / Semaine → ), même `<input type="date">` calé sur
le lundi via le même `snapToMondayIso` déjà partagé par toutes les
vues hebdomadaires de l'app, même `.hm-legend`, même clic-case →
`.hm-detail`. Un bouton "Récent" remplace leur "Aujourd'hui" (une
notion de "aujourd'hui" n'a pas de sens pour un import historique) et
revient à la semaine la plus récemment importée. Seule vraie
différence assumée : pas d'axe horaire (un revenu n'a qu'une valeur
par jour), donc une seule ligne "revenu" x 7 colonnes-jours au lieu de
7 lignes-jours x 24 colonnes-heures — nouvelles classes CSS
`.hm-hours-7` / `.hm-row-7` (mêmes déclarations que `.hm-hours` /
`.hm-row`, juste 7 colonnes au lieu de 24), l'ancienne vue calendrier
(`.mon-cal-wrap` / `.mon-cal-row` / `.mon-cal-week-label`) est
entièrement supprimée plutôt que conservée en parallèle. Pas de nouvel
appel réseau au changement de semaine : contrairement aux autres
heatmaps (agrégées côté serveur par semaine), toute la période importée
est déjà en mémoire côté client (`stats.daily_series`), naviguer d'une
semaine à l'autre ne fait que réafficher une autre tranche du même
tableau.

Nouveau test dédié (`scripts/verify-monetization-revenue-calendar-client.mjs`,
24 vérifications, même technique de faux DOM que
`verify-heatmap-client.mjs`) : navigateur de semaine, clic-détail sur
une case avec et sans donnée, calage automatique sur le lundi le plus
récent, et garde de non-régression confirmant que l'ancien balisage
`.mon-cal-*` a bien disparu plutôt que d'être simplement complété.

## 1.9.69 — Nettoyage historique de `programs` + dédoublonnage automatique après chaque check

Cédric, 2026-09-25, suite directe de 1.9.68 : "il faut dedoublonner et
netoyer la base des doublons, c'est ingerable" — deux demandes
distinctes, traitées séparément.

**1. Nettoyage (fait une fois, en production, sur les données déjà là).**
Utilisé `collapseRedundantProgramSnapshots` (models/programs.js) —
fonction déjà existante et déjà documentée comme sûre (elle ne garde
que la ligne la plus récente par `program_id`, exactement ce que
`queryProgramsInRange` lit déjà seul en lecture — supprimer le reste
ne change donc jamais un seul résultat affiché), jamais exécutée à
cette échelle. Pas d'accès à la clé maître de l'endpoint admin
existant (`POST /admin/collapse-redundant-programs`) depuis cet
environnement : exécuté directement en SQL sur D1 production, chaîne
par chaîne (43 chaînes), avec la même logique exacte. Complété par un
second passage sur les lignes sans identité résolue (`program_id
NULL`, ~1,7% du total), regroupées par (channel_id, start_at, end_at)
à la place.

Résultat vérifié directement sur D1 production :
- `programs` : 5 966 404 → 96 213 lignes (÷62)
- Taille de la base : ~7,0 Go → ~155 Mo (÷45)
- Nombre d'identités distinctes (`program_id`) : 63 674 avant ET après
  — invariant qui prouve qu'aucun programme réel n'a été perdu, seuls
  des doublons physiques ont été supprimés
- Vérifié fonctionnellement après coup : fill rate et heatmap
  d'ADRENALINE SPICA LIFE relus en direct, réponses normales, aucune
  erreur

**2. Dédoublonnage (pour que ça ne se re-remplisse pas).** Nouvelle
fonction `collapseRedundantProgramSnapshotsForChannel(db, channelId)`
(models/programs.js) — même requête que le nettoyage ci-dessus, mais
bornée à UNE chaîne, appelée automatiquement après CHAQUE check
(`routes/doctor.js`, juste après `resolveProgramIdentities`), cron
quotidien comme bouton "Actualiser" manuel. Best-effort, même posture
que la résolution d'identité juste au-dessus : ne peut jamais faire
échouer un check déjà réussi.

Délibérément PAS un changement du chemin d'écriture lui-même
(`insertPrograms` reste insert-only, sans dédup à l'écriture) ni de
`resolveProgramIdentities` — les deux fonctions déjà fragiles (3
incidents documentés dans ce fichier) restent intactes. Le nettoyage
tourne juste APRÈS, sur les données déjà écrites, avec la même requête
déjà validée par le nettoyage historique ci-dessus.

Testé : nouveau script `verify-collapse-redundant-snapshots-per-channel.mjs`
(15 vérifications) — exécute la VRAIE requête SQL contre un vrai
moteur SQLite (`node:sqlite`), pas une réimplémentation JS des
sémantiques (précédent explicite dans ce projet :
`verify-programs-identity-dedup.mjs` documente un 4ᵉ incident causé
par exactement ce genre de réimplémentation qui dérive de la vraie
requête). Couvre : collapse correct par identité, isolation stricte
entre chaînes, lignes sans identité jamais touchées, idempotence,
départage déterministe en cas d'égalité de `checked_at`, et l'absence
de `channelId`. Suite complète : 173 scripts, 35 échecs identiques à
la base pré-existante, zéro régression.

## 1.9.68 — Cron de rafraîchissement : horaire → quotidien

Cédric, 2026-09-25, suite à l'audit d'optimisation demandé la veille :
"ca me semble un tres mauvais choix technqiue, isnensé" (sur le design
insert-only sans dédoublonnage à l'écriture), puis "le check peut etre
quotiden sans pb, aucun besoin toutes les heures car on peut le forcer
si besoin".

**Preuve chiffrée en production, confirmant le problème** : sur la
table `programs` en entier, 5 950 067 lignes stockées pour seulement
215 178 créneaux réellement distincts (`channel_id`, `start_at`,
`end_at`, `title`) — un facteur de redondance ~27x. Pour ADRENALINE
SPICA LIFE seule : 202 761 lignes stockées pour 3 927 créneaux
distincts, soit un facteur ~52x. Cette redondance est directement
proportionnelle à la fréquence de vérification (design insert-only,
voir modèle documenté dans `models/programs.js`) : chaque passage du
cron réécrit un instantané quasi-identique de la grille, que l'EPG
ait changé ou non.

**Changement livré** : le cron `channel-refresh` (`wrangler.toml`,
`src/index.js`) passe d'horaire (`0 * * * *`) à quotidien
(`0 4 * * *`, une heure après la purge de rétention de 03h00) — un
changement de configuration à faible risque, sans toucher au pipeline
de check lui-même (`runCheckAndPersist`) ni à `insertPrograms`.
Réduction immédiate et directe d'environ 24x du volume de lignes
écrites par jour par le cron automatique, sans rien changer côté
lecture ni côté dédoublonnage. Le bouton "Actualiser" (vérification
manuelle) reste inchangé et disponible à tout moment pour forcer une
vérification immédiate d'une chaîne précise — c'est explicitement ce
qui rend l'automatique quotidien suffisant.

**Effet de bord accepté, documenté** : l'alerte "EPG runway"
(lib/epg-runway-alert.js, vérifiée à chaque passage du cron
channel-refresh) détecte désormais un franchissement de seuil sous
24h au lieu de sous 1h — un compromis assumé de ce même changement,
pas une régression propre à cette fonctionnalité.

**Ce qui n'est PAS réglé par ce changement** (reste un vrai sujet, pas
traité ici) : le design insert-only sans dédoublonnage à l'écriture
reste en place — une vérification manuelle répétée sur une même
chaîne réécrit toujours un instantané complet à chaque fois. Ce
changement de cadence réduit le symptôme (volume total) sans changer
la cause (pas de dédup à l'écriture). Un vrai dédoublonnage à
l'écriture (ne réinsérer un créneau que si son contenu a changé
depuis la dernière vérification) reste une piste distincte, plus
invasive, à traiter séparément si voulu — `queryProgramsInRange`, qui
a déjà causé 3 incidents production documentés dans ce fichier, n'est
pas touché ici.

Suite de tests : 172 scripts, 35 échecs identiques à la base
pré-existante (dépendances manquantes dans ce sandbox), zéro
régression, `scripts/verify-cron-log-route-and-schedule.mjs` mis à
jour pour vérifier la nouvelle chaîne de cron quotidienne au lieu de
l'ancienne horaire.

## 1.9.67 — Monétisation : unité de devise réelle sur le graphique + hover + calendrier de revenu journalier

Cédric, 2026-09-25 : "1/ le graphique n'a pas de legende ni d'unités
(on ne sait pas que c'est en euros). Ajoute un hover sur chaque point
avec la valeur et unité correcte 2/ il nous faut illustrer le volume
d'argent egenré par jour, en reutilisant la mecanique des maps."

**1. Devise réelle, plus jamais un '€' codé en dur.** Chaque ligne
importée porte déjà sa propre devise (`normalizeRakutenRows`,
par défaut `'EUR'` si la colonne est absente), mais rien ne la
remontait jusqu'à l'affichage — `monetizationStatsBody` supposait
`'€'` sans condition. `computeMonetizationStats` (lib/monetization.js)
compte désormais la devise dominante du lot de lignes (par nombre de
lignes, pas juste la première rencontrée) et l'expose via
`stats.currency` + `stats.currency_mixed` (vrai si plusieurs devises
coexistent dans la période — déjà signalé séparément comme warning à
l'import). Le client (`monetizationCurrencySymbol`,
monetization-view.js) traduit ce code en symbole d'affichage
(€/$/£/¥) partout où un montant est montré : totaux, graphique,
tableau par device.

**2. Hover sur le graphique de tendance.** Chaque point du graphique
net_revenue affiche désormais, au survol, la date et le montant avec
son unité réelle — même mécanique (classes CSS, positionnement via
`getBoundingClientRect()`) que le hover déjà existant sur le
graphique de tendance Ad Load, avec ses propres ids DOM
(`monetizationTrendContainer`/`monetizationTrendTooltip`) pour ne pas
entrer en collision avec celui d'Ad Load.

**3. Calendrier de revenu journalier.** Nouvelle vue "volume d'argent
généré par jour" sous forme de calendrier semaine-par-semaine, en
réutilisant la mécanique des heatmaps déjà en place dans l'app
(cellules `.hm-cell` cliquables, palette de couleurs séquentielle,
légende, détail au clic) — nouvelle rampe de couleurs `revenue`
(dorée, cohérente avec `--gold`) ajoutée à `HM_RAMPS`
(scripts/generate-frontend-modules.mjs, `heatmap.js` régénéré). Le
calendrier a sa propre grille (`.mon-cal-wrap`/`.mon-cal-row`), avec
un nombre de colonnes dynamique selon la durée réelle de la période
importée — contrairement aux heatmaps existantes qui ont toujours 24
colonnes fixes (les heures d'une journée).

Aucun changement de schéma D1 — tout est calculé à la volée depuis
les lignes déjà persistées, même posture que le reste de
`computeMonetizationStats`.

## 1.9.66 — CORRECTIF PRODUCTION : panne "service momentanément indisponible" sur Ad Load (ADRENALINE SPICA LIFE)

Cédric, 2026-09-25, incident réel : "Ad loads : la UI affiche 'Le
service est momentanément indisponible — réessaie dans quelques
instants.' si je fais un import, meme pb."

**Diagnostic** (confirmé directement en production, jamais deviné) :
- `mcp__EPG_doc__get_channel_ad_load` sur ADRENALINE SPICA LIFE renvoie
  bien une vraie erreur Cloudflare 1102 "Worker exceeded resource
  limits (CPU time or memory)" — reproductible à chaque appel. Le même
  appel sur d'autres chaînes (CyberSecTV, Konbini) fonctionne
  normalement : le problème est spécifique à cette chaîne, pas une
  panne de plateforme générale.
- Requête directe sur D1 production (`es-epgdoctor-programs`) :
  ADRENALINE SPICA LIFE a 202 761 lignes dans `programs`, causées par
  426 vérifications distinctes de la grille en seulement 51 jours
  (aucun signe d'un nettoyage/rétention appliqué à cette table pour
  cette chaîne) — et la totalité de ces 202 761 lignes tombe dans la
  fenêtre couverte par sa période Ad Load (import de breaks du
  20/08 au 09/10).
- Root cause réel dans `models/programs.js` : `queryProgramsInRange`
  a été réécrite le 2026-09-18 pour corriger un bug de déduplication
  réel (voir son propre historique de 3 incidents production déjà
  documentés dans ce fichier) — cette réécriture récupère DÉSORMAIS
  absolument toutes les lignes correspondant à la fenêtre demandée
  depuis D1, les dé-duplique/trie en JS, et n'applique le paramètre
  `limit` qu'à la toute fin via `.slice()`. Le commentaire de
  `EPG_PROGRAM_LIMIT` dans `routes/adload.js` supposait (à tort,
  depuis cette réécriture) que `limit` bornait déjà le coût réel de la
  requête D1 elle-même. `buildAdLoadResponsePayload` est le SEUL
  point d'appel de toute l'app qui demande la période Ad Load ENTIÈRE
  d'une chaîne (tous les autres — Frise, ADN, Heatmap, Contenu — sont
  bornés à un jour/une semaine/un mois) : pour une chaîne vérifiée
  aussi souvent et aussi densément, cette fenêtre suffit à elle seule
  à dépasser le budget CPU/mémoire du Worker.

**Correctif appliqué** (`routes/adload.js`, `buildAdLoadResponsePayload`) :
la fenêtre EFFECTIVEMENT interrogée pour le tableau croisé EPG × Ad
Load est désormais bornée aux `EPG_CROSSREF_MAX_DAYS` (14) derniers
jours de la période Ad Load, au lieu de la période entière. Les jours
hors de cette fenêtre récente s'affichent simplement comme "pas de
donnée EPG" dans le tableau croisé (cas déjà géré, sans erreur, par
`buildDailyEpgProfile`) — jamais un plantage. Les KPI et le graphique
de tendance au-dessus restent inchangés : ils lisent `stats.series`/
`stats.totals`, calculés depuis l'historique Ad Load complet fusionné,
jamais depuis `epg_daily`. Vérifié directement contre D1 production :
la fenêtre de 14 jours pour cette chaîne correspond à 82 402 lignes
`programs`, un volume inférieur à une fenêtre de 24 jours (119 886
lignes) déjà confirmée fonctionnelle via un appel MCP réel avant ce
correctif — marge de sécurité réelle, pas juste théorique.

Volontairement PAS de correctif dans `queryProgramsInRange`
elle-même : cette fonction partagée (Frise/ADN/Heatmap/Contenu) est
déjà à l'origine de 3 incidents production réels documentés dans son
propre historique — la retoucher sous pression, sans re-tester
l'ensemble de ses cas d'usage, aurait été le moyen le plus sûr d'en
provoquer un 4ᵉ. Un vrai correctif de fond (une vraie clause SQL
`LIMIT`, pensée pour ne jamais couper un cluster de déduplication en
plein milieu) reste à faire séparément, avec son propre temps de test.

**Point ouvert à regarder séparément** (signalé, pas traité ici) :
426 vérifications de grille en 51 jours pour une seule chaîne, sans
rétention visible sur `programs`, mérite d'être creusé — soit cette
chaîne est vérifiée bien plus souvent que prévu, soit `programs` n'a
tout simplement aucune purge en place (la base D1 entière pèse déjà
~6,5 Go). Ce n'est pas ce qui a été corrigé ici (qui ne visait que
l'incident Ad Load), juste ce qui l'a révélé.

Régression : les 21 scripts `verify-adload-*`/`verify-epg-adload-*`
passent tous (1 échec, `verify-adload-gating.mjs`, pré-existant —
dépendance `fast-xml-parser` absente de cet environnement, sans
rapport). Suite complète (172 scripts) rejouée : 35 échecs, identiques
à la ligne de base déjà documentée avant ce correctif — aucune
régression.

## 1.9.65 — Xiaomi et TCL ajoutés au sélecteur de plateforme (Monétisation)
Cédric : "on devrait avoir xiaomi et tcl bientot" — deux nouvelles
plateformes de distribution à venir (confirmé : des plateformes, pas
des `DEVICE_TYPE`).

Ajout de `xiaomi` et `tcl` dans `PLATFORM_LABELS`/`KNOWN_PLATFORMS`
(`src/lib/monetization.js`) et dans la copie client
`MONETIZATION_PLATFORM_LABELS` (`src/frontend/client/monetization-view.js`),
en suivant exactement le même schéma que Pluto TV / Samsung TV Plus :
l'id apparaît dans le sélecteur d'import et de vue, mais aucun
analyseur (`normalizeXiaomiRows`/`normalizeTclRows`) n'existe encore —
tenter d'importer un fichier pour ces plateformes renvoie l'erreur
générique "pas encore pris en charge" (`normalizeMonetizationRows`
dans `lib/monetization.js`) jusqu'à ce qu'un vrai export existe et
qu'on puisse en construire un dessus.

Aucun changement de schéma D1, aucune migration nécessaire — `platform`
est déjà une colonne texte libre contrainte uniquement côté applicatif
par `KNOWN_PLATFORMS`.

Régression : suite complète (172 scripts) rejouée, 34 échecs identiques
aux échecs pré-existants liés à l'environnement (aucun nouveau).

## 1.9.64 — nouvel onglet "Monétisation" (import des rapports de revenus partenaires)
Cédric : "spica nous transmet des rapports de monetisation, regarde ce
fichier et propose un moyen d'integrer ces données dans notre outil"
— puis, une fois la proposition validée : "il faut referencer cela
comme la monetisation sur Rakuten, on aura d'autres plateformes
potentiellement, donc il faudra a un moment que cela soit un
selecteur de plateforme."

**Ce qu'est le fichier réel** (analysé directement avant toute
proposition, comme d'habitude) : un export mensuel de Patrick Spica
Productions, une seule feuille "summary", 336 lignes = août 2026,
marché FR, un seul contenu ("Adrenaline Spica Life FRA"). Granularité
jour × device (LG, Samsung, Hisense, Vestel, Philips, Android TV,
TiVo, PS4/PS5, Web, Android, Roku, Apple TV — en réalité les OS sur
lesquels tourne l'app **Rakuten TV**, pas des plateformes distinctes).
`OPERATING_COST` ≈ 30% du gross systématiquement, `NET_AD_REVENUE`
= `GROSS − OPERATING_COST`. `LC_CONTENT` (l'ID contenu interne de
Spica) est absent sur 45% des lignes et ne correspond à aucun
`channel_id` d'EPG Doctor — clé de jointure non fiable, jamais utilisée
comme telle ; le channel est choisi explicitement par la personne à
l'import, exactement comme l'Ad Load Profile.

**Design** : `platform` (rakuten / pluto_tv / samsung_tv_plus / autre)
est une dimension à part entière, distincte de `provider_name` (le
partenaire qui transmet le rapport, ex. "FR-Patrick Spica
Productions") — Adrenaline est également en cours d'onboarding sur
Pluto TV et Samsung TV Plus séparément, donc plusieurs plateformes
avec des formats de fichier différents cohabiteront. Choisie
explicitement à l'import (jamais devinée depuis la forme du fichier),
et filtrable ensuite via un second sélecteur ("Toutes plateformes" dès
qu'il y en a plus d'une).

**Ce qui a été construit** :
- `migrations/0019_monetization.sql` — table `monetization_daily`,
  upsert-only (comme `ad_load_daily`), clé unique
  `(channel_id, platform, report_date, device_type, market)`.
- `src/lib/monetization.js` — normalisation par plateforme (un seul
  analyseur pour l'instant : `rakuten`, validé sur la vraie forme du
  fichier Spica ; Pluto TV/Samsung TV Plus déjà listés comme
  plateformes connues mais sans analyseur tant qu'aucun export réel
  n'existe) + calcul des stats (totaux, série quotidienne, répartition
  par device, RPM net pour 1000 impressions).
- `src/models/monetization.js` + `src/routes/monetization.js` —
  `POST/GET/DELETE /channel-monetization(-import)`, même palier
  d'accès que l'Ad Load Profile (channelForbidden, DELETE réservé à la
  clé maître).
- Nouvel onglet "Monétisation" (`tab-monetization.js`,
  `monetization-view.js`) — sans le filtre OKAST-only de l'Ad Load
  Profile (n'importe quelle chaîne peut avoir un partenaire de
  distribution), avec sélecteur de plateforme à l'import, sélecteur de
  vue une fois plus d'une plateforme importée, courbe de revenu net/jour,
  et tableau de répartition par device.
- Parsing du fichier Excel entièrement côté navigateur (SheetJS, chargé
  depuis cdnjs comme video.js) — le Worker ne reçoit jamais les octets
  bruts du fichier, seulement des lignes JSON déjà normalisées.

**Validation** : `scripts/verify-monetization.mjs` (42 vérifications)
contre un vrai moteur SQLite (`node:sqlite`, migration 0019 appliquée
telle quelle) — normalisation Rakuten, calcul des stats, upsert/
ré-import corrigé sans doublon, cohabitation multi-plateformes pour
une même chaîne, suppression scopée par plateforme, et les handlers
HTTP de bout en bout (y compris le 403 channelForbidden). Suite
complète (172 scripts `verify-*.mjs`) rejouée avant/après : aucune
régression introduite, les 35 échecs restants sont des échecs
d'environnement déjà présents avant ce changement (dépendances
manquantes dans ce conteneur), identiques au pixel près.

## 1.9.63 — échantillon SCTE-35 élargi à 15 segments
Cédric : "3 segments c'est trop court, peu de chance de tomber sur
une pub. il faut en regarder au moins 15."

**Vraie cause profonde, trouvée en relisant le code plutôt qu'en
supposant** : `pickSampleSegments` (qui choisit quels segments
échantillonner) était câblée en dur sur exactement 3 points fixes
(début/milieu/fin), quel que soit le nombre demandé en paramètre —
augmenter simplement la constante `SAMPLE_SEGMENT_COUNT` n'aurait
donc rien changé du tout. Généralisée pour répartir réellement N
points sur la playlist (le comportement à 3 reste identique à
l'ancien, aucune régression pour les appelants existants).

**Corrigé** : l'échantillonnage est maintenant découplé en deux —
les vérifications existantes (bitrate mesuré, alignement GOP,
détection de segment figé) restent sur les 3 segments habituels,
pas besoin de plus et ça évite de multiplier leur coût par 5. La
détection SCTE-35 utilise un nouvel échantillon élargi à 15 segments
(`SCTE_SAMPLE_SEGMENT_COUNT`), fusionné côté serveur
(`analyzeVariant`, `lib/stream-analyzer.js`) — un segment choisi par
les deux échantillons n'est jamais récupéré deux fois (union par URL
avant fetch). Le nombre de segments réellement vérifiés
(`scteSampleCount`) est renvoyé au client et affiché dans le détail
déplié de la piste SCTE-35.

**Validé** : un test de bout en bout avec une vraie playlist de 20
segments où un marqueur réel est placé précisément à un index qui
tombe dans l'échantillon élargi mais pas dans l'ancien échantillon à
3 (calculé, pas deviné) — confirme la détection, l'absence de
double-fetch, et que le nombre d'URL récupérées reste borné (pas
"tout télécharger"). Performance revérifiée à échelle réaliste : un
segment de ~2MB (taille ordinaire) parsé 15 fois → 85ms ; un ladder
complet à 6 variantes (90 segments au total) → 123ms — le coût CPU
n'est pas un problème, la seule vraie contrepartie est la latence
réseau supplémentaire, inhérente à un échantillon plus large.

171/171 tests verts, dont 2 nouveaux scénarios dédiés (le câblage
bout en bout côté serveur, et la performance à échelle réaliste).

## 1.9.62 — marqueurs SCTE-35 : agrégation multi-segments + vocabulaire clarifié
Cédric, capture d'écran : "euh... ca ne fqit aps grand chose de plus,
le vacublaire ets luniare 'signal de vie??'"

**Vraie cause principale, trouvée en relisant le code plutôt qu'en
supposant** : le backend analyse déjà chaque segment réellement
échantillonné pour une variante (jusqu'à plusieurs, pas un seul), et
chacun a bien ses propres marqueurs SCTE-35 décodés — mais l'affichage
ne regardait que le tout premier segment récupéré (`firstReachable`),
en ignorant silencieusement les autres. Une vraie coupure pub survient
en moyenne toutes les quelques minutes, pas dans chaque segment de
5-9s — sur un seul segment regardé, le résultat "aucune coupure" est
donc presque toujours ce qu'on obtient, même sur une chaîne qui
déclenche bel et bien de vrais marqueurs de temps en temps.

**Corrigé** : les marqueurs SCTE-35 sont maintenant fusionnés à
travers *tous* les segments réellement échantillonnés et analysés
avec succès pour cette variante, pas seulement le premier
(`mergeScteEventsByPid`, `client/stream-view.js`) — chaque marqueur
réel présent dans n'importe lequel des segments récupérés remonte
désormais à l'affichage, avec le nombre de segments effectivement
vérifiés indiqué dans le détail déplié.

**Vocabulaire clarifié** : "1 signal(aux) de vie seulement" (bug de
pluriel en plus) devient "aucune coupure signalée" ; le badge
"Signal de vie" devient "Aucune coupure" ; la ligne de détail d'un
`splice_null` explique directement sa signification pratique
("Confirme que le canal SCTE-35 est actif, sans déclencher de coupure
ici") plutôt que d'afficher le seul terme protocolaire brut sans
contexte.

171/171 tests verts, dont un nouveau scénario dédié reproduisant
exactement le bug (un marqueur réel présent uniquement dans le
deuxième des trois segments échantillonnés, invisible avant ce
correctif, visible après).

## 1.9.61 — vérification réelle des marqueurs SCTE-35
Cédric : "il faut creuser plus, comment je peux verifier la presnce
des marqueurs?" puis "extraire le plus d'infos."

**Avant** : un PID déclaré `stream_type 0x86` dans la PMT était
seulement étiqueté "SCTE-35" — une lecture purement déclarative.
Un flux pouvait annoncer un PID SCTE-35 sans jamais y envoyer un
seul vrai marqueur (uniquement des `splice_null`, de simples
signaux de vie) et l'outil ne faisait aucune différence.

**Maintenant** : le contenu binaire réel de ce PID est lu et décodé
(`src/lib/scte35.js`, nouveau module — sections privées MPEG-2,
`table_id=0xFC`, transport distinct du PES utilisé par
l'audio/vidéo) :
- Type de commande réel (`splice_null`, `splice_insert`,
  `time_signal`, `splice_schedule`, `bandwidth_reservation`)
- Pour `splice_insert`/`time_signal` : ID d'événement, sens réel
  (début vs fin de coupure via `out_of_network_indicator`), PTS,
  durée de coupure, annulation d'événement
- Boucle de descripteurs, notamment `segmentation_descriptor` :
  type d'événement (mappage complet de la Table 22 SCTE-35 —
  Program/Chapter/Break/Provider Ad/Distributor Placement
  Opportunity, etc.), durée, UPID (type + valeur, décodée en texte
  quand c'est pertinent)
- Validation CRC-32/MPEG-2 réelle — une section corrompue ou une
  lecture tronquée est explicitement signalée, jamais interprétée
  comme un marqueur valide
- Sections chiffrées (`encrypted_packet=1`) explicitement non
  décodées plutôt que de produire des champs plausibles mais faux
- Réassemblage correct des sections à cheval sur plusieurs paquets
  TS (`reassemblePrivateSections`, `lib/mpeg-ts.js`), pas seulement
  le cas courant à un seul paquet

**UI** (onglet Stream) : la piste SCTE-35 affiche désormais un badge
de synthèse (marqueurs réels trouvés / signaux de vie seulement /
CRC invalide), avec le détail complet de chaque événement décodé
disponible en un clic (repli `<details>`, même pattern que le reste
de l'onglet).

Validé avec un encodeur binaire symétrique dédié (construit des
sections SCTE-35 réellement valides, décodées ensuite par le vrai
parseur de production, en vérifiant que chaque champ fait
l'aller-retour exactement) plutôt que du hex écrit à la main — bien
plus fiable à ce niveau de empaquetage bit à bit. 171/171 tests
verts, dont 30 nouveaux dédiés au parseur SCTE-35 lui-même, plus la
vérification du câblage complet bout en bout (PMT → réassemblage →
décodage → track final) et du rendu UI.

## 1.9.60 — CORRECTIF CRITIQUE, QUATRIÈME BUG SUR LA MÊME FONCTION
Cédric, capture d'écran annotée : "les heatmap sont tjrs fausses : ca
affiche des cases horaires vides alors que c'est bien rempli dans le
xml, meme la frise dit le contraire."

**Vraie cause : le correctif de la veille (1.9.58) portait lui-même
un vrai bug distinct, plus profond que les trois précédents.**
Diagnostiqué en comparant directement deux vraies requêtes sur la
même chaîne (4747, "Viaggi & Sapori") : une fenêtre étroite (4h)
retournait bien tous les programmes ; la même fenêtre incluse dans
une requête plus large (toute la semaine, celle que la heatmap
utilise réellement) en faisait disparaître plusieurs — pendant que
d'autres diffusions du *même titre récurrent*, à d'autres heures de
la même semaine, apparaissaient à leur place à l'écran.

Le correctif de 1.9.58 garantissait une seule ligne par
`program_id` dans toute la fenêtre demandée — correct quand deux
lignes représentent le même créneau légèrement corrigé (le tout
premier bug de cette chaîne, "Un grand blessé"), mais faux quand le
même `program_id` a été assigné par le chemin flou de
`resolveProgramIdentities` à plusieurs diffusions *réellement
distinctes* du même programme récurrent au cours de la semaine :
une seule survivait, toutes les autres disparaissaient purement et
simplement.

**Corrigé** : la déduplication ne se fait plus dans la requête SQL
(disparition du `ROW_NUMBER() OVER (PARTITION BY program_id)`,
remplacé par un simple `SELECT` filtré et trié) mais en JS, par
regroupement en fonction de la **proximité temporelle réelle**
(`dedupeByProgramIdCluster`, `models/programs.js`) — exactement la
même tolérance de 3h (`MATCH_TOLERANCE_MS`) que
`resolveProgramIdentities` utilise déjà pour décider si deux lignes
représentent la même occurrence. Deux lignes du même `program_id`
séparées de moins de 3h restent fusionnées (ne garder que la plus
récemment vérifiée) ; au-delà, elles sont traitées comme des
occurrences authentiquement distinctes et toutes deux conservées.

Testé de bout en bout contre un vrai moteur SQLite avec le scénario
exact observé en production (quatre diffusions de "Una nuova vita al
sole" dans la même semaine, séparées de plusieurs heures à plusieurs
jours) : les quatre survivent désormais ensemble. Revérifié aussi le
cas original du 25 août (schedule correction de quelques minutes,
même occurrence) : toujours correctement dédupliqué à une seule
ligne. Et le cas du chaînage transitif (trois occurrences dont les
écarts consécutifs sont chacun sous la tolérance mais dont les
extrêmes la dépassent) : fusionnées en un seul groupe, comportement
volontaire, cohérent avec la logique déjà en place côté résolution
d'identité. Performance revérifiée à l'échelle réelle (27 000
lignes) : toujours 5ms, aucune régression.

170/170 tests verts, dont 3 nouveaux scénarios contre un vrai moteur
SQLite et un test dédié dans le fake D1 de dédoublonnage.

À déployer immédiatement — c'est le correctif qui répare aussi la
Vue hebdomadaire de la Densité montrée dans la capture d'écran.

## 1.9.59
Cédric : "assure-toi aussi qiue l'on ne cherche et charge les données
que pour les dates affichées, l'affichage des heatmap est devenu tres
long."

**Vraie vérification du scope, confirmée déjà correcte** : la route
`GET /channel-heatmap` ne charge que la semaine demandée
(`weekStartMs` → `weekStartMs + WEEK_MS`), jamais l'historique complet
de rétention — et le client (`client/heatmap.js`) ne déclenche qu'un
seul fetch par changement de métrique ou de semaine, vers une URL déjà
correctement scopée. Même vérification faite sur les routes DNA
(`week`/`90d`, tendance multi-semaines) : leur plage chargée correspond
déjà exactement à ce qu'elles affichent, pas de sur-chargement
involontaire.

**Vraie cause de la lenteur, trouvée et corrigée** : `buildHeatmap`
(`lib/heatmap.js`) itérait sur l'ensemble des programmes récupérés
pour chacun des 7 jours de la semaine (complexité O(7×N)) — jusqu'à
5000 programmes (plafond réel `HEATMAP_QUERY_LIMIT`) testant chacun
contre les 7 jours avant d'être rapidement rejeté par 6 d'entre eux.
Restructuré en un vrai pré-groupement en une seule passe : chaque
programme est désormais assigné directement au(x) seul(s) jour(s)
qu'il touche réellement (presque toujours un seul, parfois deux pour
un programme à cheval sur minuit) — complexité O(N). Mesuré à l'échelle
réelle (5000 programmes) : 33ms → 8-12ms.

Testé de bout en bout contre un vrai moteur SQLite (`node:sqlite`,
pas une simulation) avec un vrai volume réaliste de 90 jours de
rétention (~27 000 lignes) : la vraie route complète (requête D1 +
agrégation) répond en 40ms, et confirme explicitement que seule la
semaine demandée est effectivement interrogée, pas les 90 jours
complets.

170/170 tests verts, dont 3 nouveaux : un test de performance dédié
pour `buildHeatmap` seule, et un test de bout en bout pour la route
complète contre un vrai moteur SQLite.

## 1.9.58 — CORRECTIF CRITIQUE, TROISIÈME BUG SUR LA MÊME FONCTION
Cédric : "ca ne va pas du tout de plus en plus de bugs sur le parsing
des xml. j'analyse un fichier, 215 programems, mais ensuite la
frise, la densité sont quasi vides, il manque enormement de
programems, pourtant listés [...] notre outil devient inutilisable."

**Vraie cause : un vrai bug structurel introduit par mon propre
correctif d'urgence de la veille (1.9.52), jamais détecté parce que
le mauvais scénario avait été testé.** Diagnostic mené directement
contre la production, sans attendre d'autre retour : `list_channels`
a permis d'identifier les chaînes vérifiées à l'instant, et
`get_channel_heatmap` a confirmé un vrai trou systématique (6h-14h
UTC environ) répété sur plusieurs jours distincts mais pas tous — un
vrai motif totalement incohérent avec un vrai trou dans le flux
source, et très cohérent avec un vrai bug de lecture.

Relecture du vrai code de `queryProgramsInRange` : le correctif de
1.9.52 (remplacement d'un sous-`SELECT` corrélé catastrophiquement
lent par une vraie window function) calculait `ROW_NUMBER() OVER
(PARTITION BY program_id ...)` sur **tout l'historique** d'un
`program_id`, pas seulement sur les lignes de la fenêtre demandée. Le
filtre de fenêtre ne servait qu'à décider quels `program_id` inclure
— une fois inclus, toutes leurs lignes, même hors fenêtre,
participaient au classement. Résultat : si la version la plus
récemment vérifiée d'un `program_id` (une émission récurrente
résolue à la même identité par le chemin flou de
`resolveProgramIdentities`, ou simplement reprogrammée depuis) avait
dérivé vers un tout autre horaire, la ligne plus ancienne — pourtant
parfaitement valide et bien dans la fenêtre demandée — disparaissait
purement et simplement du résultat. Testé et validé à l'époque
uniquement sur le scénario inverse (doublons à supprimer), jamais sur
celui-ci.

**Corrigé** : le filtre de fenêtre s'applique désormais AVANT le
calcul du `ROW_NUMBER()`, pas après — une ligne qui n'a jamais été
dans la fenêtre demandée ne peut plus influencer quelle ligne gagne
pour une identité par ailleurs bien présente dans cette fenêtre. Plus
simple aussi : disparition du sous-`SELECT` "candidats" et du
re-filtrage a posteriori, devenus inutiles. Revérifié à l'échelle
réelle avant livraison (leçon de l'incident du 17 septembre,
appliquée cette fois dès le départ) : requête légèrement plus rapide
qu'avant (4ms contre 11ms sur le même volume réaliste de ~27 000
lignes), pas de régression de performance.

Effet de bord : 3 fichiers de test parmi ceux déjà touchés par le
changement de structure de la veille avaient leur propre faux D1 qui
ne distinguait en réalité jamais les deux vraies requêtes de lecture
(`byIdentityStmt`/`bySlotStmt`) — un bug latent resté invisible
parce qu'un décalage d'index sur les anciens paramètres rendait par
accident l'un des deux chemins toujours vide. Mon changement a aligné
le nombre de paramètres des deux requêtes, révélant ce bug de test
(double comptage). Corrigé dans les trois fichiers.

169/169 tests verts, dont deux nouveaux cas dans
`verify-programs-query-performance.mjs` qui exécutent la vraie
requête contre un vrai moteur SQLite (pas une simulation) : confirment
qu'une ligne bien dans la fenêtre demandée survit désormais même si
une autre ligne de la même identité, plus récemment vérifiée, a
depuis dérivé ailleurs — et que l'inverse fonctionne aussi.

À déployer immédiatement.

## 1.9.57
Cédric, capture d'écran de la Ladder de qualité : "encore des
repetuitions ici c'est d'abord en avertssiement, puis le meme
message, mais en info, pas coherent et redondant."

**Vraie cause confirmée** : la variante au débit le plus bas
(640×360, 1250kbps dans la capture) déclenchait indépendamment deux
vraies vérifications distinctes dans `analyzeLadder` — `
NO_LOW_BITRATE_RENDITION` (le débit le plus bas déclaré est trop
élevé en absolu pour une connexion faible, sévérité `warning`) et
`LADDER_BITRATE_HIGH` (ce même débit est aussi disproportionné pour
sa propre résolution par rapport à la référence Apple HLS, sévérité
`info`). Les deux vérifications sont conceptuellement différentes
(couverture du plancher du ladder vs. efficacité d'encodage par
résolution), mais quand elles se déclenchent sur la même variante
avec le même chiffre, le résultat affiché est bien ce que Cédric a
signalé : deux messages quasi identiques, à deux niveaux de sévérité
contradictoires.

**Corrigé** : les vérifications de débit par résolution sont
désormais calculées avant d'être émises (pas encore ajoutées comme
recommandations). Quand la variante la plus basse du ladder est à la
fois au-dessus du plancher absolu (400kbps) et au-dessus de sa propre
fourchette de référence, les deux angles sont fusionnés en un seul
message cohérent, sévérité `warning` unique — plus de paire
avertissement/info contradictoire sur le même chiffre. Pour toute
autre variante (pas la plus basse), `LADDER_BITRATE_LOW`/`
LADDER_BITRATE_HIGH` continuent de s'afficher normalement, seules.

169/169 tests verts, dont un nouveau cas dédié qui reproduit
exactement le scénario de la capture d'écran (4 variantes, 640×360 à
1250kbps) et confirme qu'une seule vraie recommandation en résulte,
pas deux contradictoires.

## 1.9.56
Cédric, capture annotée : "optimise l'espace, encore trop de perte,
deplace le 'verifie le..' a cote du bouton d'analyse. cela reste tjrs
assez limité comme informations techniques."

**Mise en page** :
- "Vérifié le [date]" déplacé de sa propre ligne dans le corps du
  rapport vers un nouveau `<span>` dans l'en-tête statique
  (`markup/tab-stream.js`), juste à côté du bouton "Analyser le
  flux" — plus de ligne séparée pour un texte court.
- Débit mesuré et mécanique de playlist (codecs/segments/durée
  cible/live/latence réseau), auparavant deux paragraphes séparés,
  fusionnés en une seule ligne dense.
- Liste des pistes (vidéo/audio/données) : passée d'un empilement
  vertical (une carte par piste) à une disposition horizontale avec
  retour à la ligne — gain d'espace vertical net dès que plusieurs
  pistes sont présentes.

**Vraie profondeur technique, pas de la mise en page** — le vrai
constat derrière "cela reste tjrs assez limité" était juste : l'audio
n'avait aucun détail au-delà du nom du codec, et la fréquence d'images
réelle n'était jamais mesurée (seul l'attribut `FRAME-RATE` déclaré,
très souvent absent en production réelle, était montré). Deux vrais
ajouts de parsing binaire dans `lib/mpeg-ts.js`, pas d'approximation :

- **Détail audio réel** — nouvelle fonction `parseAdtsHeader` : lit
  directement les champs binaires du header ADTS de chaque piste
  audio (`sampling_frequency_index`, `channel_configuration`, ISO/IEC
  13818-7) pour en extraire la vraie fréquence d'échantillonnage et la
  vraie disposition des canaux (mono/stéréo/5.1...). Nouvelle fonction
  `extractPesElementaryPayload` pour localiser le vrai flux
  élémentaire après l'en-tête PES.
- **Fréquence d'images réellement mesurée** — calculée à partir du
  vrai nombre de paquets PES vidéo sur la vraie durée mesurée
  (proxy documenté : un paquet PES par image, hypothèse vraie dans
  l'immense majorité des flux de diffusion réels).

Ces deux champs (`audioInfo`, `measuredFrameRate`) sont maintenant
affichés directement dans la ligne de chaque piste.

169/169 tests verts, dont 5 nouveaux dans `verify-mpeg-ts.mjs`
(header ADTS construit à la main et vérifié bit par bit, extraction
du payload élémentaire, fréquence d'images mesurée) et 2 nouveaux
dans `verify-stream-view-render.mjs` confirmant leur affichage réel.

## 1.9.55
Cédric, demande détaillée en trois parties : (1) indicateurs QoS/QoE
(VST, taux de buffering, ABR switches, taux d'échec, images perdues) ;
(2) indicateurs de manifeste et segments (alignement GOP/keyframe,
durée cible, échelle d'encodage) ; (3) un moyen d'afficher le
manifeste.

**Sur la partie 1, honnêteté technique avant tout** : les cinq
métriques QoS/QoE listées sont fondamentalement des métriques de
lecteur côté client — elles nécessitent un vrai décodeur vidéo, un
vrai rendu, une vraie session de visionnage réelle. Un Worker qui fait
de simples requêtes HTTP n'a accès à rien de tout cela, quelle que
soit la sophistication du code. Plutôt que de fabriquer de fausses
approximations portant ces noms sans mesurer la même chose, un vrai
proxy honnête et explicitement labellisé a été ajouté à la place :
temps réel de récupération réseau du manifeste et du premier segment
(`manifestFetchMs`, `mediaPlaylistFetchMs`, `estimatedStartupMs`),
jamais présenté comme du VST — le libellé affiché le précise
explicitement ("proxy, pas un VST réel").

**Partie 2, entièrement implémentée avec des seuils défendables** —
référence directe à la vraie HLS Authoring Specification for Apple
Devices (§1.25, §7.5, §7.7, §8.15, §8.22), pas des chiffres inventés :

- **Alignement des segments (proxy GOP/keyframe)** — nouvelle fonction
  `checkSegmentAlignment` dans `lib/stream-analyzer.js` : compare les
  coupures de segments entre variantes par numéro de séquence absolu
  (`EXT-X-MEDIA-SEQUENCE` + index), pas par position brute dans le
  tableau — robuste même sur un flux live dont chaque variante a sa
  propre fenêtre glissante légèrement décalée entre deux récupérations
  quasi simultanées. Nouvelle issue `GOP_MISALIGNED`.
- **Échelle d'encodage** — débit déclaré comparé à la vraie table de
  référence H.264/AVC publiée par Apple, avec une marge large
  (0.35x-2.2x, conforme à la mise en garde explicite d'Apple : "ce
  sont des cibles initiales, à ajuster selon le contenu réel").
  Nouvelles issues `LADDER_BITRATE_LOW` (risque de pixélisation) et
  `LADDER_BITRATE_HIGH` (bande passante gaspillée).
- Le seuil déjà existant pour `SEGMENT_EXCEEDS_TARGETDURATION`
  (+0.5s) s'avère déjà exactement aligné sur la vraie spec Apple
  (§7.7) — confirmé, pas de changement nécessaire.

**Partie 3** — nouvel endpoint `GET /channel-stream-manifest`, conçu
sans risque SSRF : le serveur ne fetch jamais une URL fournie par le
client, il redécouvre les variantes en re-parsant son propre master
playlist déjà autorisé pour cette chaîne, et un `variant_index`
numérique sélectionne parmi celles-ci. Toujours une récupération
fraîche (jamais depuis l'historique stocké — un manifeste brut est
petit et bon marché à re-fetch, et rester à jour vaut mieux qu'un
instantané périmé pour du dépannage). Côté UI, un bouton "Voir le
manifeste" par variante, chargement paresseux au premier clic
seulement, texte affiché dans un bloc à hauteur bornée avec défilement
propre (un flux live avec de nombreux segments ne doit pas allonger
démesurément la page).

**Latence de récupération affichée** en ligne compacte dans le détail
de chaque variante, fusionnée avec la ligne mécanique existante plutôt
que d'ajouter une nouvelle ligne séparée — cohérent avec la demande de
compactage déjà exprimée précédemment.

169/169 tests verts, dont 8 nouveaux dans `verify-stream-analyzer.mjs`
(échelle d'encodage, alignement GOP, latence), 4 nouveaux dans
`verify-stream-routes.mjs` (endpoint manifeste, protection SSRF), et 6
nouveaux dans `verify-stream-view-render.mjs` (latence affichée,
bouton manifeste, libellé honnête).

## 1.9.54
Cédric, capture d'écran annotée de l'onglet Stream, troisième retour :
"encore trop d'informations en double." Deux annotations précises :
(1) sur la carte de statut en haut : "totalement superflux, fusionne
avec l'en tete, seule l'information 'vérifié le' est utile" ; (2) sur
la table ladder + les cartes de détail par variante en dessous :
"fusionne ces deux elements et met en dessous de chaque ligne, en
collapse les informations detaillées."

Exactement le même type de retour, et la même vraie solution, que
Cédric avait déjà donnés le 2026-08-25 pour le tableau d'audit
API/MCP ("je dois pouvoir cliquer sur une ligne et avoir un affichage
[...] inutile de charger la vue avec plus de colonnes") — réutilisé
le motif déjà établi (`client/api-mcp.js`, lignes `audit-row` /
`audit-detail-row`) plutôt que d'en réinventer un.

**Carte de statut supprimée** — plus de badge de sévérité globale,
badge LIVE/VOD ni ligne "Nombre de variantes" séparés. Une seule
ligne compacte "Vérifié le [date]" qui se lit comme un prolongement
de l'en-tête statique au-dessus. Le statut global et le live/vod
restent visibles là où ils comptent réellement désormais : un badge
de sévérité par ligne dans la table, et la mention live/vod dans le
détail de chaque variante.

**Ladder de qualité et détail par variante fusionnés en une seule
vraie table accordéon** — chaque ligne (résolution/débit/codecs/
conteneur/durée) est cliquable, avec un chevron et un badge de
sévérité compact quand la variante a des recommandations. Cliquer sur
la ligne déplie directement en dessous les vraies informations
détaillées (débit mesuré, mécanique de playlist, pistes, problèmes
spécifiques) — plus de cartes séparées en double affichant la même
résolution/débit déjà visible dans la table. Ouvert par défaut
uniquement pour la première ligne ou toute ligne ayant réellement des
recommandations. Les recommandations globales du ladder (non liées à
une variante précise) restent affichées, mais directement sous la
table, sans carte "Recommandations" à part avec son propre titre.

Délégation du clic sur le conteneur de résultats plutôt qu'un
écouteur par ligne — la table est reconstruite entièrement à chaque
rafraîchissement, un seul attachement suffit et survit à ces
reconstructions (même motif que le tableau d'audit).

5 clés i18n devenues réellement obsolètes supprimées.

169/169 tests verts, dont 4 nouveaux cas confirmant explicitement la
disparition de la carte de statut et de la carte "Recommandations"
séparée, et la vraie structure accordéon de la table.

## 1.9.53
Cédric, deuxième retour sur l'onglet Stream : "c'est revenu. ok. la UI
pour streams ets un peu mieux, c'est encore beraucoup de place prise
pour pas tant d'information que cela, compacte plus. Il n'y a rien
d'utile sur la qualité du stream, c'est encore peu d'infos utiles."

**Vrai constat en relisant `lib/stream-analyzer.js`** : le premier
redesign (1.9.51) n'avait corrigé que la présentation — l'analyse
elle-même ne mesurait jamais rien sur la vraie qualité réellement
délivrée, seulement des valeurs déclarées comparées entre elles
(CODECS du master vs codec réel détecté, durée EXTINF vs durée
mesurée). Deux vrais ajouts concrets, à la vraie source de l'analyse,
pas seulement en façade :

- **Débit réel mesuré** — taille réelle du segment (octets × 8) /
  durée réelle, comparé au `BANDWIDTH` déclaré dans le master. Le
  signal de qualité le plus direct et le plus concret qui manquait
  totalement : un flux qui annonce 6000kbps mais n'en délivre
  réellement que 3000 est désormais visible en un coup d'œil, dans la
  table de comparaison ET en ligne principale du détail de chaque
  variante, avec un signalement visuel (ambre) en cas d'écart réel
  supérieur à 35%.
- **Échantillonnage de jusqu'à 3 segments répartis (début/milieu/fin)
  au lieu d'un seul** — rend le débit mesuré réellement représentatif
  (moyenne, pas un instantané) et permet une vraie nouvelle détection :
  un flux live gelé côté playout (deux segments distincts servis sous
  des URI différentes mais avec un contenu binaire réellement
  identique — nouveau type d'issue `FROZEN_SEGMENT`, sévérité error).
  Comparaison par taille + somme de contrôle rapide (FNV-1a sur un
  échantillon fixe d'octets, coût CPU négligeable et borné quelle que
  soit la taille du segment), pas par hash complet.
- Le comptage des occurrences de `DURATION_MISMATCH`/`UNKNOWN_CODEC`
  est désormais agrégé sur l'ensemble des échantillons plutôt que
  répété par segment — tripler le nombre d'échantillons ne triple pas
  le nombre de recommandations quasi identiques affichées.

**Compactage réel de l'affichage**, comme demandé : les cartes de
détail par variante ne répètent plus résolution/débit/images-par-
seconde dans des vraies tuiles de stats — ces informations sont déjà
dans la table de comparaison juste au-dessus, la répétition était de
l'espace vertical réellement perdu. Les lignes "codecs déclarés" et
"résumé de playlist" sont fusionnées en une seule ligne dense.

`variant.segmentSample` (singulier) devient `variant.segmentSamples`
(tableau) et un nouveau champ `variant.measuredBitrate` apparaît —
changement de structure répercuté dans le frontend et dans les tests
concernés.

169/169 tests verts, dont 4 nouveaux cas dédiés au débit mesuré, à la
détection de gel, et à la vraie disparition des tuiles de stats
redondantes.

## 1.9.52 — CORRECTIF CRITIQUE, PANNE DE PRODUCTION
Cédric : "toute l'application est en err 500, je ne peut plus avoir
d'history, sur els chaines, je vois juste la liste des chaines."

**Vraie cause : mon propre correctif de la veille (1.9.50), jamais
testé à l'échelle réelle.** Le correctif du bug de doublons de la
Frise (1.9.50) avait ajouté un sous-`SELECT` corrélé, recalculé pour
chaque ligne candidate. Fonctionnellement correct — validé sur un
fixture synthétique de 2 lignes — mais jamais testé contre un vrai
volume de production réaliste.

Diagnostic mené directement contre la production, sans attendre de
retour supplémentaire : `get_channel_programs` (MCP) échouait
("Erreur interne."), `list_channels` fonctionnait normalement —
pointe immédiatement vers `queryProgramsInRange`. Reproduit ensuite
directement contre un vrai moteur SQLite (Python, puis `node:sqlite`)
avec un vrai volume réaliste (~27 000 lignes, 90 jours de rétention ×
~50 programmes/jour × ~6 vérifications chacun — un historique de
chaîne tout à fait ordinaire) : **plus de 300 secondes d'exécution.**
Sur le vrai budget CPU d'un Worker Cloudflare, bien plus strict, c'est
exactement ce à quoi ressemble un 500 systématique sur toute requête
touchant cette fonction.

Cédric, précision importante reçue en cours de correction : "on ne
doit jamais faire de query sur 90 j ! par defaut oon est sur une
semaine" — le scénario de test a été recalibré sur la vraie fenêtre
réellement utilisée par défaut (les onglets DNA/Heatmap/Content ont
tous "semaine" comme valeur par défaut de leur sélecteur de période,
jamais 90 jours). Revérifié : **même avec cette vraie fenêtre d'une
semaine réelle, l'ancienne version corrélée dépassait encore 25
secondes** — confirme que le problème était bien réel pour l'usage
réel en production, pas seulement un artefact d'un test exagéré.

**Corrigé** : remplacement du sous-`SELECT` corrélé par une vraie
window function (`ROW_NUMBER() OVER (PARTITION BY ... ORDER BY
checked_at DESC, id DESC)`). Confirmé officiellement que D1 fait
tourner SQLite lui-même (pas une réimplémentation) — les window
functions sont donc pleinement supportées. Résultat mesuré sur le même
volume réaliste, vraie fenêtre d'une semaine : **11ms**, contre 25 000
fois plus lent avant.

**La vraie leçon retenue, appliquée immédiatement** : nouveau fichier
de test dédié `verify-programs-query-performance.mjs` — exécute la
vraie requête de production contre un vrai moteur SQLite réel
(`node:sqlite`, pas une simulation JS de ce que le SQL est censé
faire) avec un vrai volume réaliste, et échoue vraiment si ça prend
trop de temps, pas seulement si le résultat est incorrect. C'est
précisément le type de protection qui aurait dû exister avant 1.9.50.

**Effet de bord du changement de structure SQL** : 11 fichiers de test
existants simulaient `queryProgramsInRange` via leur propre faux D1,
détecté par la présence littérale de `FROM programs p` (un alias qui
n'existe plus dans la nouvelle requête). Tous corrigés avec un motif
de détection plus stable (le début exact des colonnes sélectionnées,
indépendant de la structure interne de la requête) — aucun de ces
fichiers ne révélait un vrai bug de production, uniquement leur propre
mécanisme de simulation à mettre à jour.

169/169 tests verts.

## 1.9.51
Cédric, retour direct sur l'onglet Stream (1.9.48) : "je suis tres
decu par l'onglet streams, le design est clunky, pas clair et cela ne
donne que tres peu d'info, juste les renditions disponibles...."
Capture d'écran fournie pour diagnostiquer précisément avant de
retoucher quoi que ce soit à l'aveugle.

**Bonne nouvelle confirmée par la capture** : la vraie vérification
binaire des segments fonctionne réellement en production (codecs
réels détectés, durée réelle mesurée très proche de la déclarée —
4.800s vs 4.833s) — l'hypothèse initiale d'un échec silencieux du
parsing réel était fausse. Le vrai problème était entièrement dans la
présentation.

**Vrais bugs concrets identifiés dans la capture, tous corrigés** :

- Les informations de piste s'affichaient concaténées sans aucun
  séparateur (`videoH.264/AVCdurée mesurée : 4.800s`) — illisible.
  `renderStreamTrack` réécrite : chaque piste sur sa propre ligne, avec
  une vraie séparation visuelle claire (pastille de type, codec en
  gras, durée alignée à droite).
- Un codec "non reconnu" (`stream_type 0x86`) apparaissait sur chaque
  variante, l'air d'un vrai problème. C'est en réalité SCTE-35 —
  marqueurs de coupure publicitaire, un composant tout à fait normal
  d'un flux de playout professionnel. Corrigé à la vraie source
  (`lib/mpeg-ts.js`, nouvelle entrée dans `STREAM_TYPE_MAP` avec
  `kind: 'data'`), pas contourné côté affichage — cette piste ne
  déclenche donc plus la fausse alerte "codec non reconnu" et
  s'affiche maintenant clairement labellisée "Données", en style
  discret plutôt que mêlée aux pistes vidéo/audio réelles.
- Aucune vraie vue de comparaison entre variantes — il fallait faire
  défiler des blocs de texte quasi identiques pour comparer. Nouvelle
  vraie table de ladder (réutilise `.rule-table`, déjà stylée ailleurs
  dans l'app) juste après le résumé : une ligne par variante,
  triées par débit décroissant, avec résolution/débit/codecs/
  conteneur/comparaison de durée en un seul coup d'œil.
- En-têtes de variante génériques ("Variante 1", "Variante 2") sans
  aucune info avant d'ouvrir le détail. Affichent maintenant
  directement la résolution et le débit réels.
- Détail par variante toujours entièrement déplié, forçant un long
  défilement même pour des variantes sans problème. Devient un vrai
  `<details>`/`<summary>` repliable (même motif déjà utilisé pour le
  visualiseur JSON brut ailleurs dans l'app) — ouvert par défaut
  uniquement pour la première variante ou toute variante ayant
  vraiment une recommandation.
- Vrai bug de badge trouvé en corrigeant le reste : la sévérité
  "info" retombait sur `badge-neutral` (gris) au lieu du vrai
  `badge-info` (bleu) déjà établi ailleurs dans l'app.
- Statistique "Images/s" toujours affichée avec un simple tiret
  quand l'attribut FRAME-RATE est absent de la playlist (cas
  fréquent, pas une erreur). Masquée entièrement plutôt que
  d'occuper une vraie carte de stat vide.
- Les recommandations utilisaient une liste maison au lieu du vrai
  motif `.issue-list`/`.issue` déjà établi ailleurs dans l'app —
  uniformisé.

Nouveau fichier de test dédié `verify-stream-view-render.mjs`,
construit directement sur une vraie fixture reproduisant le scénario
exact de la capture (4 variantes, pistes H.264/AAC/SCTE-35) —
confirme explicitement que chaque bug concret repéré est bien
corrigé, pas seulement que le code s'exécute sans planter.

168/168 tests verts.

## 1.9.50
Cédric, capture d'écran de la Frise (ADRENALINE SPICA LIFE, jeu 17
sep 18:00–22:00) : "je vois des programmes en double [...] ou des
chevauchements, verifie qu'il n'y a pas un bug ici."

**Vrai bug réel confirmé, dans la vraie requête de lecture
(`queryProgramsInRange`, chemin `byIdentityStmt`).** Chaîne identifiée
via `list_channels` (MCP), données réelles inspectées via
`get_channel_programs` sur la plage exacte de la capture — confirme
exactement "Affaire Buelens" en double, horaires identiques
(20:28:50.924→21:08:37.671), plus plusieurs autres paires avec des
horaires légèrement décalés (~6 min) sur la même plage.

La vraie cause : le sous-`SELECT` groupait par `program_id` seul et
prenait `MAX(checked_at)`, puis la jointure finale matchait sur
`(program_id, checked_at)`. Si deux vraies lignes partagent le même
`program_id` (même identité résolue — très probablement le chemin de
correspondance floue par titre de `resolveProgramIdentities`, le flux
source ayant réellement publié deux entrées pour le même épisode avec
des horaires légèrement différents) **et** le même `checked_at` exact,
la jointure les retournait toutes les deux au lieu d'une seule.

**Corrigé** : la jointure se fait maintenant sur `p.id` (rowid,
toujours unique), déterminé par un sous-`SELECT` corrélé qui prend
vraiment le `checked_at` maximum pour CE `program_id` précis, puis
`MAX(id)` comme départage en cas d'égalité exacte de `checked_at`. Même
protection appliquée par précaution au second chemin de lecture
(`bySlotStmt`, programmes sans `program_id` résolu), même si aucune
preuve directe de problème n'y a été trouvée.

**Vrai piège de test évité** : le faux D1 sémantiquement fidèle déjà
utilisé pour tester cette fonction (`verify-programs-identity-dedup.mjs`)
simulait l'intention de la requête (une `Map` JS garantit déjà
naturellement une seule ligne par `program_id`) plutôt que son vrai
comportement SQL — il n'aurait donc jamais pu détecter ce bug. Sa
logique interne a été réécrite pour reproduire fidèlement la nouvelle
requête réelle (deux passes : `MAX(checked_at)` corrélé par
`program_id`, puis `MAX(id)` en cas d'égalité), avec un nouveau cas de
test qui reproduit exactement le scénario du bug signalé (même
`program_id`, même `checked_at`, horaires identiques).

Les vraies données déjà écrites en D1 pour cette chaîne restent en
double (correctif de lecture, pas de nettoyage rétroactif) —
`POST /admin/collapse-redundant-programs` (déjà existant) les
nettoiera si besoin, mais n'est pas nécessaire pour que la Frise
s'affiche correctement dès maintenant.

167/167 tests verts.

## 1.9.49
Cédric, retour immédiat en production : "toutes mes chaines ont un
lien vers un HLS, mais quand je fais analyser j'ai ca: Aucune URL de
flux (playerUrl) enregistrée pour cette chaîne."

**Vrai bug réel dans 1.9.48** — `routes/stream.js` cherchait les
sources via un binding `env.KV` qui n'existe tout simplement pas dans
ce Worker ; le vrai binding, utilisé partout ailleurs dans ce
codebase (`requireKv`, `lib/http.js`), s'appelle `env.EPGDOCTOR_USERS`.
`env.KV` était donc toujours `undefined`, et `findSourceByChannelId`
retournait toujours `null`, silencieusement, quelle que soit la vraie
donnée réellement stockée — pour absolument toutes les chaînes.
Corrigé, et `requireKv(env)` ajouté en garde explicite (même motif
déjà établi par `handleChannelRefresh`) pour qu'un binding manquant
donne un vrai message clair à l'avenir plutôt que de se déguiser en
"aucune URL enregistrée".

**Le vrai trou de couverture qui a laissé passer ce bug** : aucun test
n'exerçait `routes/stream.js` contre un vrai KV factice — les trois
fichiers de test livrés en 1.9.48 couvraient les parsers et
l'orchestrateur, jamais le vrai branchement HTTP lui-même. Nouveau
fichier dédié `verify-stream-routes.mjs` : reproduit exactement le
scénario du bug (une vraie chaîne avec un vrai `playerUrl` stocké doit
vraiment être trouvée), confirme le vrai message d'erreur légitime
quand `playerUrl` est vraiment absent, et couvre `channelForbidden`
ainsi que les deux routes de lecture D1-seules.

167/167 tests verts.

## 1.9.48
Cédric : "je voudrais ajouter un onglet 'stream', qui permettent
d'analyser le flux HLS associé à chaque chaine. tu peux regarder
notamment ce repo https://github.com/epiclabs-io/hls-analyzer pour la
base. l'objectif est d'avoir une analyse technique de la qualité du
flux, un inspecteur et un outil de recommandation/optimisation."
Profondeur choisie explicitement après clarification : playlist +
vraie vérification binaire des segments (codecs/durée réels vs
déclarés) ; résultats historisés en D1 avec une rétention de 15 jours
(propre à cette table, distincte des 90 jours de `programs`).

**Nouveau vrai périmètre technique.** L'onglet réutilise `player_url`
(table `sources`, déjà l'URL HLS existante qui alimente le lecteur
vidéo de l'en-tête Analyse) — aucun nouveau champ par chaîne.

- `lib/hls-playlist.js` — parsing M3U8 pur (master + media playlist) :
  ladder de variantes (bandwidth/résolution/codecs/frame-rate),
  renditions audio/sous-titres, segments avec durée déclarée,
  discontinuités, chiffrement (`EXT-X-KEY`), init segment fMP4
  (`EXT-X-MAP`).
- `lib/mpeg-ts.js` — vrai démultiplexage MPEG-TS minimal (PAT→PMT pour
  l'identification réelle des codecs via `stream_type`, extraction
  PTS depuis les en-têtes PES pour la vraie durée mesurée d'un
  segment). Délibérément sans parsing de séquence de frames I/P/B —
  non demandé, chantier distinct plus lourd.
- `lib/fmp4.js` — vrai parsing ISOBMFF/CMAF minimal (init segment :
  codec réel via le fourcc de `stsd`, timescale via `mdhd` ; segment
  média : durée réelle mesurée via la somme des `sample_duration` de
  `trun`).
- `lib/stream-analyzer.js` — orchestrateur : playlist → un segment
  échantillon par variante → recommandations (ladder de bitrate,
  `CODECS` manquant, dépassement de `TARGETDURATION`, écart de durée
  réelle vs déclarée >10%, etc.).

**Vraie rigueur de test — un vrai bug trouvé et corrigé avant même de
lancer les tests.** Les deux parsers binaires sont validés avec de
vraies fixtures binaires construites octet par octet, conformes aux
vraies specs (ITU-T H.222.0 pour MPEG-TS, ISO/IEC 14496-12 pour
ISOBMFF) — y compris un vrai encodeur PTS écrit comme l'inverse exact
du décodeur pour confirmer le round-trip sur 6 valeurs différentes.
`fmp4.js` avait un vrai bug d'offset (`flags`/`sample_count` lus au
mauvais endroit dans `trun`), repéré en relisant le code avant même
d'exécuter le test.

**Infrastructure.** Migration `0018_stream_checks.sql` (nouvelle
table, rétention 15 jours) ; `models/stream-checks.js` (lecture/
écriture D1, nettoyage par lots bornés — même motif que
`deleteOlderThan`) ; nettoyage branché dans le cron quotidien existant
aux côtés des deux jobs déjà en place ; `routes/stream.js` (3 routes :
`POST /channel-stream-check` déclenche une vraie analyse fraîche,
`GET /channel-stream-latest` lit le dernier résultat stocké sans
re-fetch, `GET /channel-stream-history` pour la tendance).

**Frontend.** Nouvel onglet `markup/tab-stream.js` +
`client/stream-view.js`, visibilité conditionnelle (même motif que
l'onglet Ads : masqué tant qu'aucun `playerUrl` n'existe pour la
chaîne). 28 nouvelles clés i18n FR/EN.

**Un vrai bug structurel trouvé et corrigé pendant le câblage des
tests existants.** `stream-view.js` avait été écrit comme du JS brut
plutôt qu'enveloppé dans `export const STREAM_VIEW_JS = \`...\`;`
(le motif réel utilisé par tous les autres modules client de ce
projet) — cassait silencieusement tout import de ce fichier tant
qu'aucun test ne l'exerçait. Corrigé, puis les 17 fichiers de test
existants qui construisent leur propre liste manuelle de concaténation
(indépendante de `frontend/index.js`) mis à jour pour inclure ce
nouveau module. Le code d'initialisation du bouton "Analyser" est
resté au niveau racine du fichier (convention déjà établie ailleurs
dans ce codebase) mais gardé par une vraie vérification défensive
(`typeof document.getElementById === 'function'`) après qu'un dernier
lot de tests, fournissant un `document` volontairement partiel pour
tester des fonctions pures, ait révélé que ce garde manquait —
comportement de production strictement inchangé (un vrai navigateur a
toujours `document.getElementById`).

166/166 tests verts, dont 4 nouveaux fichiers dédiés
(`verify-mpeg-ts.mjs`, `verify-fmp4.mjs`, `verify-stream-analyzer.mjs`
pour l'orchestrateur, et les mises à jour ci-dessus des suites
existantes).

## 1.9.47
Cédric : "fais une analyse globale du code d'epg doctor et propose les
ameliorations necessaires pour la repaidité, securité et propreté du
code." Analyse systématique (sécurité, performance, propreté) menée
avant toute modification, résultats présentés, puis les deux points
au meilleur rapport valeur/risque implémentés (le rate limiting et la
taille de la documentation demandaient de vraies décisions de
conception plutôt qu'une implémentation directe).

**Sécurité — garde `isMaster` centralisé.** Le motif
`if (!auth.isMaster) return json(...)` était répété manuellement
21+ fois, une ligne collée sur chaque route admin. Toutes protégées
aujourd'hui, mais aucune garantie structurelle contre un futur oubli.
Un seul garde global (`pathname.startsWith('/admin/') && !auth.isMaster`)
couvre maintenant toutes les routes `/admin/*` avant même le routage
individuel.

**Un vrai incident évité de justesse pendant cette même
centralisation** : une suppression automatique par motif de texte
exact a accidentellement retiré le garde de trois routes qui ne sont
**pas** sous `/admin/` (`DELETE /channel-ad-load`, `PATCH /sources/*`,
`DELETE /sources/*`) — jamais couvertes par le nouveau garde global.
Détecté en diffant précisément contre le zip précédemment livré
(v1.9.46), pas en devinant. Les trois gardes individuels restaurés
immédiatement. Nouveau fichier de test dédié,
`verify-admin-auth-centralization.mjs` — une vraie liste blanche
explicite de chaque route sensible, vérifiée contre sa vraie
protection actuelle, pour qu'un futur refactor similaire ne puisse
plus reproduire silencieusement cette même classe d'erreur.

**Performance — `deleteDuplicatePrograms` et
`diagnoseDuplicatePrograms` protégées contre le même incident mémoire
déjà vécu.** Ces deux fonctions faisaient encore un `GROUP BY` non
borné sur toute la table `programs` — la même forme de requête qui
avait déjà provoqué un vrai `SQLITE_NOMEM` ailleurs dans ce fichier
(1.9.39). `deleteDuplicatePrograms` restructurée en vrais lots
bornés, même motif déjà établi pour `collapseRedundantProgramSnapshots`
et `collapseDuplicateIdentitySlots`. `diagnoseDuplicatePrograms`
(purement en lecture, déjà protégée contre un vrai crash par son
propre `try/catch`) reçoit un `channel_id` optionnel qui réduit
directement le volume à regrouper plutôt que de seulement mieux gérer
l'échec après coup.

163/163 tests verts, dont le nouveau fichier de test dédié à la
centralisation du garde admin, et de nouveaux cas couvrant le
paramètre `channel_id` optionnel.

## 1.9.46
Suite directe de l'incident Konbini (1.9.45) : la migration `0016`
manquante en production faisait échouer silencieusement la résolution
d'identité pour **toutes** les chaînes, sur **chaque** vérification,
pendant un jour et demi — sans qu'aucune trace ne soit visible nulle
part avant que l'Ad Server ne signale 0 résultats. Cédric : "ajoute
cette traçabilité."

`resolveProgramIdentities` reste en mode best-effort exactement comme
avant (`routes/doctor.js`) — un échec ne fait toujours jamais échouer
un check par ailleurs réussi. Mais ce n'est plus silencieux :
- `console.error` immédiat, visible via `wrangler tail` même hors
  cron (un clic "Actualiser" manuel passe par le même code).
- `runCheckAndPersist` retourne désormais `identityResolutionFailed`.
- `refreshAllChannels` (`routes/programs.js`) l'agrège en un vrai
  compteur `identityFailures`, inclus dans le résumé déjà loggué et
  dans le résultat déjà stocké par `completeCronRun` — donc déjà
  visible dans `GET /admin/cron-log` sans aucune modification de ce
  système existant.

162/162 tests verts, dont 2 nouveaux cas reproduisant le scénario
exact de l'incident (colonne manquante → tout le lot groupé échoue →
`identityFailures` reflète bien la panne, sans faire échouer le check
lui-même) et confirmant qu'une chaîne saine ne déclenche jamais de
faux positif.

## 1.9.45
Cédric, preuve réelle collée directement (requête, réponse, ETag) :
l'Ad Server appelle `GET /v1/api/channels/context` pour une vraie
chaîne (`channel_uuid`) et reçoit systématiquement 0 résultats — alors
que l'onglet Analyse de cette même chaîne affiche bien des programmes
dans EPG Doctor lui-même.

**La vraie cause probable** : `queryProgramsForContext` exige
strictement `program_id IS NOT NULL` (l'Ad Server a besoin d'un
identifiant stable par programme), contrairement à la lecture utilisée
par la Frise. `resolveProgramIdentities` est déjà enveloppée dans un
vrai `try/catch` silencieux côté check (`routes/doctor.js`) — "best
effort, jamais une raison de faire échouer un check déjà réussi." Si
cette résolution d'identité échoue pour une vérification donnée (par
exemple un vrai volume de programmes important, comme déjà vu pour
Canal 32), les programmes restent bien visibles dans l'UI mais restent
`program_id = NULL` — invisibles pour cet endpoint précis.

**`GET /admin/diagnose-channel-identity`** (nouveau,
`routes/programs.js` / `diagnoseChannelIdentityCoverage` dans
`models/programs.js`) — réservé à la clé maître, purement en lecture.
Accepte `channel_id` ou `channel_uuid` (même résolution déjà utilisée
par l'endpoint de contexte lui-même). Pour la vérification la plus
récente d'une chaîne donnée : nombre total de programmes, combien ont
une identité résolue, combien n'en ont pas — confirme ou infirme
directement l'hypothèse plutôt que de continuer à deviner.

**Déclenchement** :

```bash
curl -H "Authorization: Bearer <DOCTOR_KEY>" "https://es-epgdoctor.cedric-monnier.workers.dev/admin/diagnose-channel-identity?channel_uuid=4da9b953-0aa0-46d8-9079-5e1b4bb0059a"
```

162/162 tests verts, dont 5 nouveaux cas couvrant le scénario exact
signalé (0% de couverture d'identité), une chaîne saine, l'exclusion
des vérifications plus anciennes déjà supplantées, et une chaîne
jamais vérifiée.

## 1.9.44
Demande de l'équipe Ad Server (relayée par Cédric, 2026-09-08) :
enrichir `GET /v1/api/channels/context` avec des mots-clés éditoriaux
par programme et un identifiant de série optionnel, pour améliorer le
ciblage contextuel côté Ad Server — sans que EPG Doctor n'ait à faire
lui-même le mapping vers IAB.

**Fausse piste initiale, corrigée par Cédric en cours de route** :
premier passage basé sur l'élément XMLTV standard `<keyword>` —
techniquement valide (vraie DTD officielle), mais jamais confirmé
présent dans aucun flux réel connu de ce projet. Cédric : "on affiche
les mots cles dominants donc on a bien cela, et c'est ca que'on veut
transmettre." Tout ce travail (colonne D1, extraction parser) retiré
plutôt que gardé "au cas où" — du code mort que personne n'aurait lu.

**`keywords`** — réutilise la logique déjà en place pour la carte
"Mots-clés dominants" de la vue DNA (`extractWords`, `lib/dna.js`,
désormais exportée), appliquée par **programme individuel**
(titre + sous-titre + description), pas l'agrégat par chaîne que
`top_keywords` calcule (mots apparaissant au moins deux fois sur toute
une période — vide ou trompeur pour un seul programme). Dédupliqué,
plafonné à 15 termes. Calculé à la volée dans `handleV1ChannelContext`
— aucune nouvelle colonne D1.

**`series_id`** (optionnel) — lu depuis
`<episode-num system="dd_progid">` (convention Tribune Media) quand
présent (`extractSeriesId`, `lib/normalizer.js`,
`migrations/0017_programs_series_id.sql`). Jamais dérivé du titre —
`null` pour la grande majorité des flux aujourd'hui, un vrai gap
signalé honnêtement plutôt que masqué par une valeur fabriquée.

**ETag** — `computeContextEtag` hache déjà l'intégralité de l'objet
programme, donc ces deux nouveaux champs y sont automatiquement
inclus. Confirmé par un vrai test dédié (changement de `series_id`
seul, changement du texte source des `keywords` seul, aucun
changement) plutôt que simplement déduit de la lecture du code.

`api-docs.js` mis à jour, `openapi.json` et les exports Postman
régénérés (`scripts/generate-openapi.mjs`,
`scripts/generate-postman.mjs`) pour rester cohérents avec le nouveau
payload.

162/162 tests verts, dont plusieurs nouveaux cas dans
`verify-v1-api-channel-context.mjs` couvrant `keywords`/`series_id`
et, surtout, l'intégration ETag.

## 1.9.43
Cédric : "dans le header, j'ai affiché '1 en ligne' mais je ne sais
pas qui, ajoute un popup en hover avec les details de qui est
connecté."

Un `title` HTML natif existait déjà techniquement (liste de noms au
survol), mais restait facile à manquer et n'affichait presque rien.

**`GET /presence`** (`routes/users.js`) — le champ `names` (liste de
strings) devient `users` (liste d'objets `{ name, email,
lastUsedAt }`), toujours master-only comme avant (`null` pour une
session non-master, décidé côté serveur). `email` et `lastUsedAt`
viennent d'un simple `listOnlineUsers` déjà existant, aucune nouvelle
requête D1/KV.

**Popup au survol** (`client/auth.js`, `refreshPresence`) — réutilise
exactement le même motif CSS déjà établi par `infoIcon`
(`client/utils.js`, `.info-icon`/`.info-icon-tip`) plutôt que
d'inventer un second système : `.header-presence-tip`, appliqué
directement sur `#headerPresence` (le texte "N en ligne" lui-même est
déjà le déclencheur naturel du survol, pas besoin d'une icône séparée).
Chaque utilisateur en ligne affiche son nom, son email s'il en a un,
et sa dernière activité relative ("il y a 2 min") via `fmtRelativeSince`
(`client/channels.js`), déjà utilisée ailleurs dans l'app pour le même
calcul — pas de doublon.

`right:0` plutôt que `left:0` pour le popup — confirmé par mockup
`wkhtmltoimage` qu'un `left:0` fait déborder le popup hors de l'écran,
`#headerPresence` vivant tout près du bord droit du header. Deux
scénarios confirmés visuellement avant livraison : avec d'autres
utilisateurs en ligne, et seul.

162/162 tests verts, dont `verify-presence.mjs` mis à jour pour la
nouvelle forme de réponse (`users` au lieu de `names`), avec deux
nouveaux cas sur `email`/`lastUsedAt`.

## 1.9.42
Cédric : "onglet programme, les plus redifusés, dans le cartouche
detaillé d'un programme, ajoute les eventuels tag IAB poositionné 'a
cote des genres)".

`renderContentDetailsBlock` (`client/content-view.js`) affiche
maintenant, juste après "Genre : ..." dans la ligne de métadonnées
compacte du cartouche "Détails", les tags IAB déjà assignés au titre
sélectionné — réutilise le même `contentIabTagsCache` déjà chargé
pour le bloc d'édition complet plus bas sur cette même page
(`renderContentIabTagsBlock`), pas un second appel réseau. Même
posture master-only que le reste des tags IAB de cette page : jamais
visible en session non-master. Rien n'est ajouté quand le titre n'a
encore aucun tag assigné — pas de "IAB : —" qui alourdirait la ligne
pour rien.

Confirmé visuellement avec deux mockups `wkhtmltoimage` avant
livraison (avec et sans tags assignés), pas seulement supposé.

162/162 tests verts (changement purement d'affichage, sans nouveau
test dédié).

## 1.9.41
Cédric, capture d'écran : "quelques elements n'ont pas de style comme
ce selecteur de date, il faut uniformiser" — le sélecteur de date de
la Frise (`#timelineDateJump`) apparaissait au style natif du
navigateur, brut, à côté de boutons `.icon-btn` correctement stylés.

Même vrai problème que celui déjà résolu le 2026-09-04 pour
`input[type=email]` : la règle CSS commune (`styles.js`) n'a jamais
inclus `date`/`datetime-local`, donc tout champ de ce type restait au
style natif — pas seulement la Frise, mais aussi `#weekStart`
(Semaine), `#contentDatePick` (Programmes), et les trois sélecteurs
de semaine de l'onglet Ads, tous porteurs du même vrai défaut jamais
remarqué avant.

Nouvelle règle globale `input[type=date], input[type=datetime-local]`
— mêmes valeurs déjà en place pour `.dna-scope-row input[type=date]`
(retirée, devenue redondante), `width:auto` plutôt que `100%` puisque
ces champs vivent toujours en ligne à côté de boutons plutôt que
seuls dans un `.field` pleine largeur. Confirmé visuellement avec un
mockup `wkhtmltoimage` avant livraison, pas seulement supposé.

162/162 tests verts (changement purement visuel, sans nouveau test
dédié).

## 1.9.40
Cédric, après le nettoyage massif de 1.9.39 (1,56 million de lignes
supprimées) : "non, la vue densité ets tjrs partielle." JSON frais du
`channel-heatmap` partagé, montrant une coupure encore plus tôt
qu'avant (mi-journée mardi), puis plus aucune donnée du tout pour
mercredi-dimanche — pas "tronqué au milieu de la semaine", mais "rien
pour le futur". Diagnostic relancé sur Canal 32 lui-même : chaque
groupe montre `row_count` et `distinct_program_ids` strictement
égaux (76 lignes, 76 identités distinctes) — un vrai troisième cas,
différent des deux précédents.

**Le vrai troisième cas** : contrairement à "Ina 70" (une seule
identité re-confirmée 133 fois), ici chaque ligne porte sa propre
identité unique pour le même créneau exact — les vraies séquelles
fossiles du bug d'identité corrigé en 1.9.36 lui-même. Ces lignes
datent toutes d'avant ce correctif : à l'époque, un titre qui variait
entre deux vérifications, même à horaire strictement inchangé,
faisait créer une identité entièrement nouvelle à chaque fois, sans
jamais reconnaître qu'il s'agissait du même programme. 1.9.36
empêche ça pour l'avenir, mais — déjà signalé honnêtement dans son
propre changelog — ne fusionne jamais rétroactivement les identités
déjà créées avant son déploiement.

**`POST /admin/collapse-duplicate-identity-slots`** (nouveau,
`routes/programs.js` / `collapseDuplicateIdentitySlots` dans
`models/programs.js`) — réservé à la clé maître, par lots bornés
(même précédent déjà établi que `collapseRedundantProgramSnapshots`
et `deleteOlderThan`, après la vraie leçon de mémoire de 1.9.39). Pour
chaque créneau exact qui compte plusieurs lignes, peu importe leur
identité respective, ne garde que celle au `checked_at` le plus
récent. Sûr pour la même raison déjà établie ("base la déduplication
sur les horaires seuls") : un horaire de début et de fin strictement
identique n'a jamais représenté une vraie correction de programmation
légitime (le seul cas que l'historique insert-only existe pour
préserver) — seulement l'empreinte fossile du bug.

162/162 tests verts, dont 4 nouveaux cas couvrant le scénario exact
signalé (76 lignes, 76 identités), la préservation des créneaux
réellement distincts, et le traitement par lots.

## 1.9.39
Cédric : `{"error":"D1_ERROR: out of memory: SQLITE_NOMEM"}` en
lançant `/admin/collapse-redundant-programs` livré en 1.9.38.

La vraie première version de ce nettoyage faisait un seul `GROUP BY`
non borné sur toute la table `programs` — signe honnête que le vrai
bug corrigé en 1.9.36 tournait depuis assez longtemps, sur assez de
chaînes, pour accumuler plus de lignes redondantes qu'une seule
requête ne pouvait sûrement en regrouper en mémoire d'un coup.

Restructuré en vrais lots bornés — même précédent déjà établi dans ce
projet pour exactement ce genre de problème (`deleteOlderThan`, la
purge de rétention, qui traite déjà ses propres suppressions par lots
plutôt qu'en un seul `DELETE` géant). Chaque lot trouve un petit
nombre d'identités qui ont encore plus d'une ligne (une requête simple
`GROUP BY` + `HAVING`, sans jointure, qui s'appuie sur l'index déjà
en place, `idx_programs_identity_dedup`), puis supprime les doublons
de chacune individuellement dans un même aller-retour groupé. Un
plafond de sécurité borne le vrai travail total par appel, même
posture que `deleteOlderThan` — si jamais insuffisant, c'est la
taille de lot qui doit être révisée, pas la boucle elle-même.

162/162 tests verts, dont un nouveau cas qui force explicitement
plusieurs vraies itérations (taille de lot volontairement plus petite
que le nombre réel d'identités à traiter) — le cas qui avait
précisément échappé aux tests précédents, tous limités à un seul lot.

## 1.9.38
Cédric a relancé `/admin/diagnose-duplicate-programs` : chaîne "Ina
70", 133 lignes par créneau, mais **un seul** `program_id` distinct
parmi elles. Preuve directe, pas une supposition : le système
d'identité (corrigé en 1.9.36) fonctionnait déjà parfaitement ici —
il reconnaissait bien qu'il s'agissait à chaque fois du même
programme. Le vrai problème était ailleurs : 133 vérifications
séparées avaient chacune réécrit une ligne complète pour ce même
créneau, alors que strictement rien n'avait jamais changé.

La lecture (`queryProgramsInRange`, via `byIdentityStmt`) ignore déjà
logiquement ces répétitions — elle ne retient que la version la plus
fraîche par identité. Mais elle doit d'abord trier et regrouper les
133 lignes physiques pour chaque créneau avant d'y arriver. C'est
l'explication concrète du "l'affichage de cette map est super long"
signalé par Cédric : plus de volume mort à parcourir sur chaque
requête, pas une nouvelle régression.

**`POST /admin/collapse-redundant-programs`** (nouveau,
`routes/programs.js` / `collapseRedundantProgramSnapshots` dans
`models/programs.js`) — réservé à la clé maître. Pour chaque
identité qui compte plusieurs lignes, ne garde que celle au
`checked_at` le plus récent, supprime le reste. Réellement sans
risque : ne change strictement rien à ce qui est déjà affiché
aujourd'hui, puisque la lecture ignorait déjà ces lignes de toute
façon — seul le volume physique à trier diminue. Volontairement
distinct de `deleteDuplicatePrograms` (qui cible les doublons du même
check exact) : ce nouveau nettoyage cible plutôt de vraies
vérifications séparées dans le temps, toutes résolues vers la même
identité, jamais nettoyées faute d'avoir jamais eu besoin de se
supplanter les unes les autres.

Index déjà en place (`idx_programs_identity_dedup`, migration 0014,
`program_id, checked_at`) — aucune nouvelle migration nécessaire.

162/162 tests verts, dont 5 nouveaux cas couvrant le scénario exact
signalé (133 lignes, 1 identité), la préservation des lignes sans
identité du tout, l'indépendance entre plusieurs identités
différentes, et l'idempotence.

## 1.9.37
Cédric : "tjrs deleted 0" — après avoir relancé le nettoyage déjà
corrigé en 1.9.36 pour ne plus exiger un titre identique.

Plutôt qu'un troisième correctif à l'aveugle, un vrai diagnostic
précis : `deleteDuplicatePrograms` cible délibérément les doublons
écrits au sein d'un **même** check — `checked_at` reste dans sa
propre clé de regroupement, par design (ce n'est pas ce genre de
doublons que la rétention insert-only est censée éliminer). Si les
lignes vues dans le JSON partagé n'avaient en réalité jamais le même
`checked_at` entre elles, ce nettoyage ne pouvait structurellement
jamais les trouver, quelle que soit sa clé — ce qui expliquerait à la
fois le "0 deleted" persistant et suggérerait que ces lignes sont en
réalité de vraies vérifications séparées dans le temps, jamais
fusionnées pour une autre raison (très probablement le bug d'identité
déjà corrigé en 1.9.36, mais jamais réappliqué rétroactivement aux
lignes déjà écrites avant ce correctif).

**`GET /admin/diagnose-duplicate-programs`** (nouveau,
`routes/programs.js` / `diagnoseDuplicatePrograms` dans
`models/programs.js`) — réservé à la clé maître, purement en
lecture. Pour chaque créneau qui compte plus d'une ligne, affiche le
nombre total de lignes, le nombre de `checked_at` distincts et le
nombre de `program_id` distincts parmi elles — confirme directement,
sans ambiguïté, si ce sont de vrais doublons du même check ou de
vraies vérifications séparées jamais fusionnées.

162/162 tests verts, dont 3 nouveaux cas confirmant le vrai
comportement de ce diagnostic sur le scénario exact suspecté (50
lignes, 50 `checked_at` distincts, 50 `program_id` distincts).

## 1.9.36
Cédric : "j'ai lancé le curl, reponse: 0 deleted" — après avoir vu de
vrais doublons visibles dans le JSON partagé en 1.9.34/1.9.35. Une
vraie contradiction qui a demandé une vraie investigation plus
profonde plutôt que de simplement réessayer.

**La vraie cause, trouvée en creusant** : `resolveProgramIdentities`
(`models/program-identities.js`) attribue une identité stable à
chaque programme, en exigeant jusqu'ici un titre **exactement**
identique pour reconnaître qu'un programme déjà vu est bien le même
lors d'un check ultérieur. Le vrai flux de Canal 32 peut rapporter le
même créneau exact avec un titre différent d'un check à l'autre —
confirmé directement en relisant le JSON déjà partagé : titre et
sous-titre littéralement inversés entre deux entrées ("Le Grand JT des
Territoires" / "Le Grand JT des Territoires du samedi 5 septembre
2026"). Vérifié empiriquement avant toute conclusion : deux checks
séparés, mêmes horaires exacts, titre différent → deux vraies
identités distinctes créées, jamais reconnues comme le même
programme.

Ce vrai deuxième bug, distinct de celui corrigé en 1.9.34, expliquait
à la fois le symptôme original (chaînes de la vue Densité toujours
vides) et le "0 deleted" : ma clé de nettoyage incluait encore le
titre, donc des lignes représentant le même vrai programme mais avec
un titre différent ne ressemblaient jamais à des doublons stricts à
ses yeux.

**Cédric : "base la déduplication sur les horaires seuls."** Appliqué
aux trois endroits concernés :
- `insertPrograms` — la clé de déduplication au sein d'un même check
  ne porte plus que sur `start`/`end`.
- `resolveProgramIdentities` — nouveau chemin de correspondance,
  essayé avant le rapprochement flou par titre existant : un horaire
  de début et de fin strictement identique à une identité déjà connue
  réutilise cette identité, quel que soit le titre. Deux programmes
  vraiment différents partageant exactement les mêmes horaires sur
  une même chaîne linéaire n'est en pratique jamais réaliste — un
  signal bien plus sûr que l'exigence d'un titre identique, que le
  flux réel a montré pouvoir varier pour une même diffusion.
- `deleteDuplicatePrograms` — même vraie clé, sans le titre.

Nouvelle colonne `last_seen_end_at` sur `program_identities`
(migration `0016`, `last_seen_start_at` seul existait jusqu'ici) —
nécessaire pour comparer l'horaire complet, pas seulement le début.
Pas de re-remplissage rétroactif pour les lignes déjà existantes,
même posture déjà établie pour `program_id` lui-même en 0012.

**Un vrai point signalé honnêtement plutôt que masqué** : les
identités déjà créées en double avant ce correctif restent
distinctes en base — seuls les futurs checks bénéficient de la
reconnaissance corrigée. Recommandé à Cédric de relancer une fois
`/admin/cleanup-duplicate-programs` (maintenant sans le titre dans sa
propre clé) pour voir si un vrai nettoyage plus complet est possible
sur les données déjà accumulées.

162/162 tests verts, dont 3 nouveaux cas confirmant explicitement
qu'un titre différent au même horaire exact résout maintenant vers la
même identité. Trois fichiers de test existants (dont deux utilisant
un faux D1 "strict" qui aurait dû immédiatement signaler ce genre de
décalage) ont dû être mis à jour pour refléter la nouvelle forme de
requête SQL — un vrai rappel que ce genre de faux strict protège
justement contre ce type de silence.

## 1.9.35
Cédric : "aucun changement" — Build 1.9.34 confirmé déployé, "Actualiser"
recliqué sur Canal 32, et pourtant rien n'avait bougé.

**Une vraie affirmation de 1.9.34 corrigée** : "auto-réparateur, sans
script de migration nécessaire" supposait qu'un check frais réécrirait
toujours une ligne pour le même créneau, supplantant les doublons
existants. C'était vrai à tort pour un créneau déjà passé : un flux
EPG en direct ne rapporte généralement plus les programmes déjà
diffusés, donc un check lancé après 20h n'a simplement plus rien à
réécrire pour 16h-20h. Confirmé en lisant le vrai chemin de code
(`runCheckAndPersist` réinsère toujours le résultat du parsing frais
du moment, jamais un historique) avant de conclure. Les lignes déjà
en double pour ce créneau précis ne sont donc jamais supplantées —
elles seraient restées là indéfiniment.

**`POST /admin/cleanup-duplicate-programs`** (nouveau,
`routes/programs.js` / `deleteDuplicatePrograms` dans
`models/programs.js`) — réservé à la clé maître, même convention que
`/admin/db-stats` et `/admin/cron-log`. Nettoyage ponctuel et
global : supprime toute ligne en double strict (même
`channel_id`/`title`/`start_at`/`end_at`/`checked_at`) déjà en base,
ne gardant que la version au plus petit `id` de chaque groupe.
Volontairement pas limité à Canal 32 — même bug de flux possible sur
d'autres chaînes, jamais encore remarqué. Réellement idempotent,
sans nouveau bouton d'interface — même précédent déjà établi
(`handleMigrateChannelUuid`) pour ce genre d'action de maintenance
ponctuelle : un vrai appel direct, documenté dans le README avec
l'exemple `curl` à utiliser.

162/162 tests verts, dont 7 nouveaux cas couvrant le vrai nettoyage
lui-même (plusieurs chaînes en un seul passage, idempotence,
préservation des lignes réellement distinctes) et la vraie protection
`isMaster` sur ce nouvel endpoint.

## 1.9.34
Cédric, capture d'écran de Canal 32 : "il semble qu'il y a ait un
bug: canal32: l'epg est dispo jusqu'au 14/09 pourtant la map densité
n'affiche que jusqu'à aujourd'hui." Puis, sur la même chaîne : "et il
ya un trou dans la frise, entre 17h et 20 maintenant, pourtant la
densité dit 100%." Deux vrais signalements en apparence
contradictoires — un même désaccord dans les deux sens.

Diagnostiqué en direct avec de vraies preuves, pas des suppositions
— JSON brut de `/channel-heatmap` puis `/channel-history` partagés
en direct pour trancher entre plusieurs vraies hypothèses
successives : un vrai plafond de troncature (`limit`) atteint
beaucoup trop tôt était déjà visible (`"truncated": true` dans les
deux réponses), mais restait à comprendre pourquoi une chaîne aussi
modeste épuisait un plafond de 500, puis de 5000 lignes, bien avant
la vraie fin de la fenêtre demandée.

**La vraie cause** : le flux de Canal 32 pouvait faire remonter, en
un seul check, des dizaines de lignes strictement identiques (même
titre, même horaires) pour un seul programme réel — confirmé
directement dans le JSON partagé ("Le Grand JT des Territoires"
répété des dizaines de fois avec des horaires identiques). Le
dédoublonnage à la lecture déjà en place (`queryProgramsInRange`) ne
peut collapser des lignes qu'à travers des `checked_at`
**différents** — quand plusieurs lignes partagent le `checked_at`
exact d'un seul check, aucune n'est "la plus récente", donc la
requête les retourne toutes. Confirmé empiriquement avec une vraie
base SQLite en mémoire avant de conclure quoi que ce soit.
`getLatestEpgDate` (un `MAX(end_at)` brut, jamais plafonné) ne voyait
jamais ce problème — d'où le désaccord persistant avec les deux vues
plafonnées.

`insertPrograms` (`models/programs.js`) déduplique désormais les
entrées strictement identiques (titre + horaires) au sein d'un même
check, avant l'écriture en D1 — le schéma insert-only entre checks
différents reste inchangé, seuls les vrais doublons internes à un
seul check sont écartés. Auto-réparateur : les lignes déjà dupliquées
restent en D1 jusqu'à expiration de la rétention, mais cessent
d'être visibles dès le prochain vrai check — aucun script de
migration nécessaire.

162/162 tests verts, dont 6 nouveaux cas
(`verify-insert-programs-dedup.mjs`) — reproduisent le scénario exact
signalé (50 doublons pour un même programme), confirment qu'un
programme réellement distinct n'est jamais traité comme un doublon,
et vérifient la vraie résolution de bout en bout de la troncature de
la Frise.

## 1.9.33
Cédric, en réaction à la décision volontaire de 1.9.31/1.9.32 de ne
pas ajouter `image_url` à `GET /v1/api/channels/context` : "c'est
justement l'aderver qui en a besoin."

Le vrai document de spec externe déjà négocié
(`V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md`, § 6 "Ce qui n'est pas
demandé") exclut littéralement "des images de programme... non
nécessaires au contexte publicitaire" — mais sa propre justification
écrite tient à la nécessité. Si le besoin est réel, cette exclusion ne
s'applique en réalité jamais vraiment à ce champ. Ajouté en
conséquence.

**Deux vrais changements distincts, pas un seul** : la requête SQL de
`queryProgramsForContext` (`models/programs.js`) ne sélectionnait
même pas `image_url` — contrairement aux deux requêtes qui alimentent
`GET /v1/api/channels/programs`, déjà correctes depuis toujours. Sans
corriger aussi la requête, ajouter le champ à la réponse n'aurait
produit que `undefined`. Corrigé aux deux niveaux : la sélection SQL
et la mise en forme de la réponse.

Trois vrais endroits de documentation mis à jour pour cet exemple
`context` précis, symétriquement à ce qui avait été délibérément
laissé intact en 1.9.31 pour la raison inverse.

**Un vrai décalage signalé, pas corrigé silencieusement** : le
document de spec externe lui-même (fichier uploadé par Cédric,
probablement partagé avec l'équipe Ad Server) dit toujours
littéralement le contraire de ce qui est maintenant vraiment
implémenté. Je ne l'ai pas modifié moi-même — ce n'est pas un fichier
de ce dépôt, et le laisser désynchronisé sans le signaler aurait
induit en erreur quiconque le consulterait ensuite.

161/161 tests verts, dont un test existant
(`verify-v1-api-channel-context.mjs`) dont une vraie regex vérifiant
la forme exacte de la requête SQL a dû être mise à jour pour refléter
la nouvelle colonne sélectionnée — un vrai couplage fragile déjà
présent dans ce test, révélé plutôt qu'introduit par ce changement.

## 1.9.32
Cédric : "as tu ajouté aussi dans le MCP?" Non — réellement manqué en
1.9.31, un vrai oubli, pas une décision.

**La vraie cause** : `lib/mcp-server.js` a sa propre copie séparée de
`toPublicProgram`, jamais partagée avec celle de `routes/v1-api.js`
— le vrai commentaire déjà présent dans ce fichier ("mirrors
lib/api-docs.js's own API_ENDPOINTS... sharing the same underlying
handlers rather than two independent implementations that could
drift apart") parle des `handlers`, jamais de cette fonction de mise
en forme précise, qui reste vraiment dupliquée. Recherché
explicitement dans tout le projet pour confirmer qu'il n'existe que
ces deux copies, pas une troisième cachée ailleurs.

Corrigé identiquement — `image_url`, `null` quand absent. Même vraie
donnée source (`queryProgramsInRange`, déjà lue par les deux
surfaces). Toujours volontairement absent de l'endpoint `context`
dédié à l'Ad Server, pour la même vraie raison documentée en 1.9.31
(exclu par son propre spec externe négocié).

Un vrai risque structurel signalé honnêtement plutôt que corrigé sous
le tapis : tant que ces deux fonctions restent deux copies séparées
plutôt qu'une source unique partagée, tout futur champ ajouté à l'une
devra explicitement penser à l'autre — exactement ce qui vient de se
produire ici.

161/161 tests verts, dont 1 nouveau cas dans `verify-mcp-server.mjs`.

## 1.9.31
Cédric : "notre API n'exporte pas les images des programmes, peut tu
ajouter cela?"

`image_url` était déjà stocké en D1 (`migrations/0001_init.sql`,
alimenté depuis le `<icon>` du flux, `lib/normalizer.js`) et déjà lu
par les deux requêtes SQL qui alimentent `GET
/v1/api/channels/programs` — jamais inclus dans la forme de réponse
publique elle-même (`toPublicProgram`, `routes/v1-api.js`). Ajouté,
`null` quand un programme n'en a genuinement aucun.

Délibérément **pas** ajouté à `GET /v1/api/channels/context` (le
endpoint dédié à l'Ad Server) — son propre spec externe déjà négocié
(`V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md`, § hors périmètre) exclut
explicitement "des images de programme" pour cet endpoint précis.
Vérifié en lisant ce document avant de coder, pas supposé — l'ajouter
là aurait été un vrai changement non demandé par le consommateur réel
de cet endpoint, pas juste un oubli à corriger.

Seul `image_url` est réellement persisté — `image_width`/`image_height`
existent dans le pivot du normalizer mais n'ont jamais été écrits en
D1, donc n'ont pas pu être ajoutés ici sans une vraie migration de
schéma supplémentaire, hors de la portée de cette demande.

Trois vrais endroits distincts documentent cet exemple de réponse
dans ce projet, tous mis à jour pour rester cohérents : le fichier
`openapi.json` statique à la racine, `api-docs.html`, et surtout
`src/lib/api-docs.js` — le vrai générateur dynamique dont dépendent
le `/v1/api/openapi.json` réellement servi en production et les
exports Postman ; l'oublier aurait laissé l'API en ligne montrer
l'ancien exemple malgré la vraie correction du code.

161/161 tests verts, dont 2 nouveaux cas dans
`verify-v1-api-routes.mjs` couvrant le champ à la fois présent et
absent.

## 1.9.30
Cédric, XML complet du vrai flux Ardivision collé en direct : "j'ai
des cas où le mteur dit qu'il n'y a aucne durée sur des evenemenst
programmes, alors que le xml en a bien." Un vrai bug réel, pas une
fausse alerte — localisé précisément, pas seulement corrigé à
l'aveugle.

**La vraie cause** : `src/lib/normalizer.js` ne reconnaissait jamais
que `<length units="minutes">` — le flux Ardivision déclare sa durée
en `<length units="seconds">4750</length>`, jamais matché du tout.
`duration_seconds` restait `null` pour chaque programme d'un flux
comme celui-là, ce qui faisait tomber à zéro le vrai dénominateur du
KPI "Cohérence des durées" (`duration_field_present_count`,
`doctor.js`) — exactement ce qui produit le texte "Aucun champ durée
déclaré" que Cédric voyait, alors que le XML portait bien une vraie
durée depuis le début. Vérifié empiriquement avec le XML exact collé
par Cédric avant toute correction, pour confirmer le vrai diagnostic
plutôt que le supposer.

Même vrai bug présent dans les deux vrais parsers XMLTV du projet
(`xmltv_generic` et `xmltv_playout`) — corrigé identiquement aux deux
endroits. Reconnaît maintenant `seconds` et `minutes` ; une unité
non reconnue (ex. `hours`) ou une valeur non numérique retourne
`null` proprement plutôt que `NaN` — un vrai `NaN` aurait été
silencieusement traité comme "une vraie durée a bien été déclarée"
par toute la logique en aval, qui ne teste que `!= null`.

Un vrai détail honnête à savoir : `duration_seconds` est bien
persisté en D1, donc les lignes déjà enregistrées pour ce genre de
flux ont actuellement `null`. Aucun script de correction rétroactive
nécessaire — le KPI se recalcule toujours sur un vrai parsing frais à
chaque vérification, jamais depuis D1 directement, donc les données
déjà stockées se corrigent d'elles-mêmes au prochain rafraîchissement
(cron horaire ou vérification manuelle), sans action de la part de
Cédric.

Nouveau fichier de test (`verify-normalizer-duration-units.mjs`, 8
cas) — couvre les deux parsers, confirme l'absence de régression sur
`units="minutes"` (déjà fonctionnel), et vérifie explicitement le
piège `NaN` plutôt que juste le cas heureux.

161/161 tests verts.

## 1.9.29
Cédric : "dans la partie anlyse (check) il serait bien de pouvoir
exporter en JSON la liste des programmes qui ont au moins une
erreur. une option a ajouter dans la barre de filtres, une icone
simple, entre le filtre et le bouton effacer."

Nouveau bouton icône (⬇) dans la barre de filtres du tableau
Programmes, exactement entre le sélecteur de filtre et "Effacer".
Réutilise `hasAnyFlag`, déjà la même vraie fonction qui alimente
l'option de filtre "Tout problème" juste au-dessus — pas de nouvelle
logique de détection d'erreur inventée.

Délibérément indépendant du filtre/de la recherche actuellement
actifs — un bouton d'export à côté d'un filtre se lit facilement
comme "exporter ce que je regarde", mais la vraie demande portait
spécifiquement sur tous les programmes en erreur, peu importe ce qui
est affiché au moment du clic. Un vrai fichier JSON vide est
téléchargé si aucun programme n'a d'erreur, plutôt que de bloquer
l'action ou de la désactiver silencieusement — un résultat honnête
("voici tes 0 programmes en erreur") plutôt qu'un cas caché.

Nouveau fichier de test (`verify-programs-export-errors.mjs`, 8 cas)
— vérifie la vraie position du bouton, que le filtre actif n'affecte
jamais l'export, et le vrai contenu JSON exporté lui-même (pas
seulement qu'un fichier a été créé) : exactement les programmes
concernés, avec leur détail de flags intact.

Au passage, une vraie coupure de session sandbox a nécessité une
restauration complète depuis le dernier zip livré (1.9.28) avant de
reprendre ce travail — confirmée intacte (159/159 après
`npm install`) avant d'ajouter quoi que ce soit de nouveau.

160/160 tests verts.

## 1.9.28
Cédric : "quand une chaine a une erreur, on ajoute un point rouge
dans la liste des chaines. par contre quand on affiche cette chaine,
son cartouche en header ne reprend pas cette infomration. il
faudrait donc ajouter à coté du titre, à droite, un badge error en
rouge."

Le vrai flag `hasErrors` (déjà là, sur chaque fiche source, déjà à
l'origine du vrai point rouge dans la grille/le bandeau) était déjà
disponible aux trois vrais points d'appel de
`renderAnalyseChannelHeader` sans aucune nouvelle requête —
`matchingSource`/`updated`/`source` sont déjà les vraies fiches
source complètes à chaque appel. Ajouté comme vrai nouveau paramètre
en fin de liste (pour ne décaler aucun argument positionnel
existant), rendu à droite du titre via le badge `badge-error` déjà
utilisé ailleurs — aucune nouvelle classe CSS de couleur inventée, la
ligne du titre a déjà `flex:1` sur le `<h1>`, donc le badge se
retrouve déjà naturellement poussé à droite sans CSS supplémentaire.

5 nouveaux cas dans le vrai test déjà existant pour ce cartouche
(`verify-analyse-header-layout.mjs`) plutôt qu'un nouveau fichier —
vérifient explicitement que le badge vit dans la vraie ligne du
titre (pas ailleurs) et vient bien après le titre, pas avant. Rendu
vérifié directement (jsdom) avant livraison — le vrai outil de
navigateur habituellement utilisé pour cette vérification visuelle
était indisponible cette fois.

159/159 tests verts.

## 1.9.27
Cédric : "en tant qu'admin je devrais pouvoir supprimer une chaine et
ses données." Le bouton "Supprimer" existant ne supprimait qu'une
fiche KV — jamais les vraies données D1 accumulées (`programs`,
`ad_load_daily`, `ad_load_hourly`, `ad_load_breaks`,
`content_iab_tags`, `program_identities` — les six vraies tables qui
portent réellement un `channel_id`/`channel_uuid`, confirmé en lisant
chaque vrai schéma de migration plutôt que supposé), ni les
références orphelines laissées dans les listes d'accès des
utilisateurs, ni l'état d'alerte EPG-runway éventuel.

`deleteSourceAndAllData` (`models/sources.js`) remplace `deleteSource`
comme vraie implémentation de `DELETE /sources/:id` — voir la nouvelle
section README dédiée pour le détail complet de ce qui est vraiment
nettoyé. Une seule vraie table qui échoue ne bloque jamais le reste
(même posture déjà établie pour `handleMigrateChannelUuid` sur ce
même genre de travail multi-tables) ; fonctionne aussi sans binding
D1.

Le vrai texte de confirmation disait auparavant "Le lien pourra être
ré-analysé et ré-enregistré plus tard" — vrai à l'époque (seule la
fiche KV disparaissait), plus maintenant que les vraies données sont
réellement perdues. Mis à jour pour annoncer explicitement une
suppression définitive.

Nouveau fichier de test (`verify-delete-channel-and-data.mjs`, 23
cas) — un vrai faux D1 minimal qui applique réellement le bon
`WHERE` par table plutôt que de juste enregistrer qu'une requête a
eu lieu, pour vraiment confirmer qu'une ligne d'une AUTRE chaîne
survit à côté de celle qui est supprimée.

159/159 tests verts.

## 1.9.26
Cédric : "dans la liste qui decrit un user, il serait bien d'ajouter
l'infomration de sur combien de chaines il a mis un email alerte."
Ajouté à la même ligne que l'accès (`accessLabel`)/le droit d'ajout
(`addLabel`) déjà affichés — même style, troisième information sur
la même ligne plutôt qu'une nouvelle.

`u.epgAlertChannelIds || []` plutôt qu'une lecture directe — même
raisonnement déjà appliqué au panneau d'alertes lui-même
(`renderEpgAlertChannelList`) : un utilisateur créé avant 1.9.19 a ce
champ `undefined` en KV, pas un tableau vide, et une lecture directe
aurait planté sur ce cas réel plutôt que théorique. Un vrai texte
distinct pour le cas zéro ("aucune alerte EPG"), même motif déjà
utilisé pour `accessLabel` — plus lisible qu'un "0 chaîne(s)" brut,
et ce sera vraiment le cas le plus fréquent puisque c'est un vrai
opt-in.

Vérifié via un vrai DOM (jsdom) avant livraison, avec et sans alertes
configurées.

158/158 tests verts.

## 1.9.25
Cédric : "l'envoi de lien ne marche pas." S'est avéré fonctionner —
l'email est arrivé après un vrai délai de livraison SMTP, mais "le
bouton ne réagit pas du tout" révélait un vrai second problème,
distinct : l'ancien retour visuel (texte du bouton changé pendant
exactement 3 secondes) était vraiment facile à manquer entièrement.
Remplacé par un vrai indicateur persistant à côté du bouton, qui reste
affiché jusqu'au prochain clic plutôt que de disparaître tout seul.

Puis, en creusant plus loin : "par contre le changement de mot de
passe, via le lien dans l'email ne marche pas: je mets un nouveau
mdp, valide => error 500." Un vrai bug, cette fois — et un vrai bug
de plateforme, pas une faute de frappe dans le code.

**La vraie cause** : Cloudflare Workers limite réellement PBKDF2 à un
maximum de 100 000 itérations — au-delà, `crypto.subtle.deriveBits()`
lève une vraie `DOMException`. Confirmé contre des preuves réelles et
actuelles (`github.com/cloudflare/workerd#1346`, et le propre forum
Cloudflare : *"100,000 is the maximum number of supported iterations
for PBKDF2... When the iterations are > 100,000, it throws a
DOMException"*) plutôt que supposé. `lib/password-hashing.js`
utilisait 600 000 itérations (recommandation OWASP) — dépassant
vraiment ce plafond de plateforme à chaque tentative. Node, lui, n'a
aucune limite de ce genre sur `crypto.subtle` — donc tous les tests
de ce module passaient déjà proprement en local, sans jamais pouvoir
attraper ce vrai problème, qui n'existe que dans le vrai runtime
Workers. Ce même module sert aussi `loginWithPassword` — donc toute
vraie tentative de connexion aurait échoué de façon identique, jamais
encore signalée puisque personne n'avait encore réussi à définir un
mot de passe pour vraiment tester la connexion.

Ramené à 100 000 — le vrai plafond technique de cette plateforme, pas
un choix de sécurité fait librement. Un vrai `try/catch` ajouté dans
`handleLogin` et `handleSetPassword` (`routes/auth.js`) comme vraie
défense en profondeur : la vraie cause est corrigée, mais toute future
exception imprévue remonte désormais comme un message explicite
plutôt qu'un 500 brut sans piste.

Nouveau test de régression (`verify-password-hashing.mjs`) — vérifie
que `PBKDF2_ITERATIONS` reste sous le vrai plafond, pour qu'une
future augmentation "innocente" vers la recommandation OWASP ne
reproduise pas le même vrai incident une seconde fois.

Vérifié via un vrai DOM (jsdom) que le nouvel indicateur persistant
fonctionne bien avant livraison.

158/158 tests verts.

## 1.9.24
Cédric : "pareil sur la gestion des user: le champs nom n'a pas de
styles corrects, reprendre celui de tous les champs comme email. le
champs email est trop etroit on a la place pour afficher plus." Même
vraie famille de bug que 1.9.23, cette fois dans le panneau
"Modifier" d'un utilisateur (`editName-*`/`editEmail-*`, ajouté en
1.9.22) — mais une vraie cause différente cette fois, pas une règle
CSS manquante.

**La vraie cause** : ces deux champs vivaient dans
`<label class="access-panel-row">`, une classe conçue pour une case à
cocher suivie de son texte (`display:flex`, `font-size:12.5px`,
`cursor:pointer`) — jamais pour un champ de saisie. Sans largeur
forcée sur l'input lui-même, celui-ci se rétrécissait pour partager
l'espace flex avec le texte du label plutôt que remplir tout le
conteneur — d'où le nom mal stylé et l'email visiblement trop étroit,
un seul et même vrai problème structurel derrière les deux symptômes
signalés.

**La vraie correction** : les deux champs déplacés vers le motif déjà
utilisé partout ailleurs dans ce projet pour des champs de saisie
(`<div class="field"><label>...</label><input ...></div>`, le même
que `newUserName`/`newUserEmail` dans le formulaire d'ajout) — jamais
un nouveau style inventé, juste la bonne structure déjà établie
appliquée au bon endroit.

Vérifié visuellement en direct dans le navigateur (fragment HTML
injecté directement, sans avoir besoin de se connecter) avant
livraison — les deux champs sont désormais visuellement identiques et
pleine largeur.

158/158 tests verts (changement de structure HTML/CSS uniquement,
aucune logique touchée).

## 1.9.23
Cédric, capture d'écran de son vrai gate en production : "il faut
harmoniser les styles pour saisir les informations, et centrer le
etxte du boton Entrer." Deux vrais bugs visuels réels, pas
subjectifs.

**Le vrai bug des champs incohérents** — la règle CSS commune pour
tous les champs de saisie (`input[type=text], input[type=url],
input[type=password], textarea`) n'a jamais inclus
`input[type=email]`. Le champ email du gate (`gateEmail`,
client/auth.js) est la toute première utilisation de ce type dans
tout ce projet — jamais remarqué avant puisque le champ email
préexistant (`newUserEmail`, création d'utilisateur) a toujours été
`type="text"`. Le panneau d'édition ajouté en 1.9.22
(`editEmail-*`) avait le même vrai bug latent, jamais encore
visible puisque personne ne l'avait encore ouvert avec des vrais
yeux. Un vrai second problème s'ajoutait par-dessus : le fond bleu
que Chrome applique à un champ auto-rempli — neutralisé séparément
via la pseudo-classe `-webkit-autofill`, seul moyen fiable de
vraiment l'emporter sur le style interne du navigateur.

**Le vrai bug du texte non centré** — `.btn` avait `display:inline-flex;
align-items:center` (centre verticalement) mais jamais
`justify-content:center` (horizontal) — invisible sur un bouton à
largeur naturelle, mais flagrant sur un bouton étiré pleine largeur
comme celui du gate.

Une vraie régression introduite puis rattrapée avant même de lancer
les tests : mon propre commentaire explicatif contenait un vrai
backtick (`` `-webkit-autofill` ``, pour le mettre en valeur) —
`styles.js` étant lui-même un template literal, ce vrai backtick
terminait prématurément le vrai fichier et cassait 6 tests
existants avec `ReferenceError: webkit is not defined`. Le même
piège déjà documenté dans ce fichier, retrouvé à nouveau. Retiré
avant livraison.

Les deux corrections vérifiées visuellement en direct dans le
navigateur (session existante déconnectée, CSS injecté
temporairement) avant d'être livrées, pas seulement supposées
correctes sur la base du code.

158/158 tests verts.

## 1.9.22
Cédric : "je n'ai aucun moyen dans l'interface admin user de changer
l'email ou le nom d'un utilisateur." Le vrai serveur (`updateUser`,
`models/users.js`) savait déjà gérer `patch.name`/`patch.email` —
y compris la vraie détection de conflit d'email (1.9.21) — c'était
donc un manque purement côté interface, jamais côté serveur.

Nouveau panneau "Modifier" dans l'onglet Users, sur le même motif que
le panneau d'accès déjà existant (bouton qui révèle un panneau, son
propre bouton Enregistrer) — délibérément séparé du panneau d'accès
plutôt que d'y ajouter ces deux champs : modifier l'identité d'une
personne et modifier ses droits sont deux actions conceptuellement
différentes, même raisonnement déjà appliqué au panneau des alertes
EPG. Affiche le vrai message d'erreur renvoyé par le serveur quand
disponible (un vrai conflit d'email nomme l'email en question) plutôt
qu'un message générique — contrairement au panneau d'accès existant,
où chaque échec réel a la même cause sous-jacente et un message
spécifique n'apporterait rien d'exploitable.

Deux vraies erreurs d'échappement retrouvées et corrigées en cours de
route, la même catégorie de bug déjà rencontrée deux fois dans ce
projet — vérifiées empiriquement (comptage direct des caractères)
plutôt que devinées :
- Les nouveaux `onclick` générés (`toggleEditPanel`, `saveEditPanel`)
  avaient d'abord un seul backslash au lieu de deux.
- Une clé i18n existante (`users_manage_access`), réécrite pour
  l'insertion des nouvelles clés juste à côté, s'est d'abord
  retrouvée avec un seul backslash, puis une correction trop
  généreuse est passée à quatre — les deux fois repérées en comparant
  directement, caractère par caractère, avec une ligne de référence
  jamais touchée du même fichier.

Nouveau fichier de test (`verify-user-edit-panel.mjs`, 10 cas) —
confirme le pré-remplissage des champs avec les vraies valeurs
actuelles (y compris le cas email absent, jamais le texte littéral
"null"), la validation du nom vide côté client avant même d'appeler
le serveur, l'envoi correct du nom/email au serveur, et l'affichage
réel d'un message d'erreur serveur (pas seulement générique).

158/158 tests verts.

## 1.9.21
Cédric : "je voudrais modifier la connection au systeme, il faut que
l'utilisateur entre son email et son mot de passe, pas uniquement une
clé comme maintenant, c'est pas tres secure." Deux vraies décisions de
conception confirmées avant de coder : un lien par email pour que
chaque utilisateur choisisse lui-même son mot de passe (le vrai SMTP
déjà construit, 1.9.16-1.9.20, s'en trouve enfin réutilisé pour un
second vrai usage) ; la clé maître reste inchangée.

Le vrai bearer token existant ne disparaît pas — c'est toujours le
vrai mécanisme de session que chaque route continue de vérifier
(`resolveAuth`). Email+mot de passe n'est qu'une **nouvelle façon
d'obtenir** ce même token, pas un second système d'authentification
en parallèle. Aucune migration forcée : les comptes déjà munis d'un
token continuent de fonctionner indéfiniment tels quels.

**`lib/password-hashing.js`** (nouveau) — PBKDF2-HMAC-SHA256, 600 000
itérations (recommandation OWASP actuelle), via `crypto.subtle` — une
vraie API Web Platform disponible aussi bien dans le vrai runtime
Workers que dans Node classique (confirmé directement,
`typeof globalThis.crypto.subtle`, avant de s'y fier), contrairement à
`cloudflare:sockets` — donc directement testable en isolation, sans
le motif d'injection nécessaire ailleurs pour `worker-mailer`.
Comparaison en temps constant lors de la vérification.

**`models/users.js`** — quatre nouveaux champs par utilisateur
(`passwordSalt`, `passwordHash`, `passwordSetupToken`,
`passwordSetupExpiresAt`), tous `null` par défaut. Nouvel index
inversé `email:<email>` (minuscules) maintenu dans `createUser`/
`updateUser`/`deleteUser`, avec détection réelle de conflit d'email
(la création ou le changement vers un email déjà pris lève une vraie
exception). Trois nouvelles fonctions : `startPasswordSetup` (émet un
vrai lien à usage unique, expire après 48h, invalide tout lien
précédent encore valide), `completePasswordSetup` (vérifie, hash,
connecte immédiatement en retournant le token de session existant),
`loginWithPassword` (retourne systématiquement `null` pour tout échec
— email inconnu, mauvais mot de passe, pas encore de mot de passe
défini, compte désactivé — jamais de distinction qui permettrait
d'énumérer les emails valides).

**`routes/auth.js`** (nouveau) — `POST /login` (public),
`POST /set-password` (public), `POST /admin/users/:id/send-password-setup`
(clé maître uniquement). Un vrai piège trouvé et corrigé avant qu'il
ne devienne un problème : le pattern générique `/admin/users/*` déjà
en place aurait intercepté cette dernière route avant qu'elle
n'atteigne son propre handler — interceptée explicitement en premier
dans `index.js`.

**Frontend** — le gate de connexion propose désormais email+mot de
passe par défaut, avec un lien pour basculer vers l'ancien champ clé
(toujours nécessaire pour la clé maître, et pour tout compte pas
encore migré). Un lien `?setup=<token>` reçu par email ouvre une vue
dédiée de choix de mot de passe, avec connexion immédiate juste
après — nettoyé de l'URL immédiatement (`history.replaceState`),
jamais laissé traîner dans l'historique du navigateur plus longtemps
que nécessaire. Onglet Users : badge de statut par utilisateur (mot
de passe défini ou non) et bouton d'envoi du lien, désactivé avec une
info-bulle explicative si l'utilisateur n'a pas d'email renseigné.

Trois vrais bugs trouvés et corrigés en cours de route, pas
seulement des manques :
- Deux tests existants (`verify-admin-tabs-visibility.mjs`,
  `verify-i18n.mjs`) chargeaient déjà `AUTH_JS` et se sont mis à
  planter (`location is not defined`) dès l'ajout de la détection du
  lien `?setup=`, faute d'un vrai `location` factice dans leur
  environnement de test — corrigé en l'injectant, jamais en
  affaiblissant le code de production pour un cas qui n'existe
  jamais vraiment en dehors d'un test.
- Une vraie régression d'échappement introduite par moi-même dans le
  markup généré des boutons de l'onglet Users (`\\'` simplifié par
  erreur en `\'`, ce qui aurait cassé tous les `onclick` de cette
  ligne) — attrapée en comparant précisément, caractère par
  caractère, avec une ligne de référence non touchée du même fichier,
  plutôt que de deviner sur un raisonnement abstrait d'échappement.
- Une vraie négation manquante dans mon propre test de
  `verifyPassword` (`check('...verifies false', await
  verifyPassword(...))` au lieu de `!(await verifyPassword(...))`) —
  un vrai faux positif qui aurait fait échouer le test alors que le
  code lui-même était déjà correct depuis le début. Diagnostiqué en
  isolant chaque étape jusqu'à confirmer, empiriquement, que le vrai
  module fonctionnait — pas en supposant qu'un test rouge signifie
  toujours un bug de code.

2 nouveaux fichiers de test (`verify-password-hashing.mjs`,
`verify-password-login.mjs`), 46 nouvelles vraies assertions
couvrant : unicité d'email (insensible à la casse), cycle de vie
complet du lien de configuration (émission, expiration, invalidation
par un lien plus récent, usage unique), connexion de bout en bout
(définir un mot de passe puis se reconnecter avec), la vraie propriété
anti-énumération (email inconnu et mauvais mot de passe retournent
exactement le même message), et l'isolation des pannes d'envoi
d'email (jamais silencieusement avalées côté admin, contrairement au
cron qui reste best-effort).

157/157 tests verts.

## 1.9.20
Cédric : "as tu peu extraire les parametres smtp depuis l'autre
developpement (click2)", puis "meme compte" pour confirmer. Deux vraies
valeurs extraites du vrai code source de click2 (`src/index.ts`, pas
un secret) : `SMTP_HOST = "mail.gandi.net"`, `SMTP_PORT = "465"`. Deux
autres, `SMTP_USERNAME` et le mot de passe, n'étaient extractibles
d'aucun fichier de l'archive même en principe — le propre commentaire
du `wrangler.jsonc` de click2 confirme que ce sont de vrais secrets
Cloudflare ("à poser via wrangler secret put, jamais en clair ici"),
jamais présents dans son code source. `SMTP_USERNAME` déduit malgré
tout avec une vraie confiance forte, pas une certitude : le
`EMAIL_FROM` de click2 (`hello@europaspecials.eu`) doit obligatoirement
correspondre à son compte SMTP authentifié (Gandi rejette un `From`
différent, documenté explicitement là-bas) — confirmé par Cédric
avant de le remplir ici plutôt que présumé. `ALERT_EMAIL_FROM` rempli
avec la même adresse, pour la même raison Gandi. `ALERT_EMAIL_TO`
reste volontairement en placeholder — adresse de destination
personnelle de Cédric, jamais liée au compte SMTP, jamais devinable.

155/155 tests verts (config uniquement, aucun code changé).

## 1.9.19
Cédric : "cette fonction doit etre attachée aussi aux user, l'idée
c'est d'activer par user par chaine accessibles pour lui, si il
recoit un email ou pas." Vérifié en reprenant le vrai code déjà
présent dans le dépôt (déjà implémenté avant que je n'y regarde,
mais pas encore versionné ni documenté ici) plutôt que refait à
l'aveugle — modèle, route, logique d'alerte, UI et tests étaient déjà
tous cohérents entre eux.

**`epgAlertChannelIds`** (`models/users.js`) — un vrai tableau de
`channel_id` par utilisateur, en opt-in explicite, distinct de
`channelIds` (l'accès). Défaut délibérément **fermé** (`[]`) —
contrairement à `channelIds`/`canAddChannels` qui défaultent ouverts,
puisqu'ici le pire risque n'est pas de narrow silencieusement l'accès
de quelqu'un mais d'inscrire quelqu'un à des emails non désirés sans
qu'il l'ait demandé. `epg-runway-alert.js` calcule la vraie
intersection entre `channelIds` (accès réel) et `epgAlertChannelIds`
(opt-in) avant de construire quoi que ce soit — ce champ seul ne peut
donc jamais faire fuiter la visibilité d'une chaîne à laquelle
l'utilisateur n'aurait autrement pas accès.

**Additif, pas un remplacement** — l'email global (`ALERT_EMAIL_TO`)
continue d'être envoyé exactement comme avant à chaque transition
d'état. En plus, chaque utilisateur actif avec un email renseigné et
au moins une chaîne en opt-in reçoit désormais son propre email
personnalisé, ne listant que les chaînes qui le concernent
vraiment — jamais les chaînes des autres, jamais celles hors de son
propre accès. `sendAlertEmail` (`lib/email.js`) accepte un 4ᵉ
paramètre `to` optionnel, retombant sur `ALERT_EMAIL_TO` si omis.

**UI** (`client/users.js`) — un second panneau de cases à cocher sous
celui d'accès existant, ne listant que les chaînes déjà accessibles
pour cet utilisateur (son vrai `channelIds` *sauvegardé*, pas un état
en cours d'édition dans le panneau au-dessus — les deux restent
volontairement indépendants, chacun son propre bouton Enregistrer).

**Best-effort par utilisateur** — un utilisateur sans email, sans
opt-in, ou dont l'envoi échoue individuellement ne bloque jamais les
autres, même posture que `refreshAllChannels` face à une chaîne
cassée.

Tests déjà étendus (4 nouveaux cas dans `verify-epg-runway-alert.mjs`)
couvrant l'intersection accès/opt-in, le défaut fermé, et l'isolation
entre utilisateurs.

155/155 tests verts.

## 1.9.18
Cédric a partagé l'archive complète du projet es-click2 comme
référence ("on a deja fait ca sur ce projet click2", puis "bonne
archive" pour confirmer) — un service séparé (redirection publicitaire
par email/SMS/push plutôt qu'interruption vidéo) qui utilise déjà
`worker-mailer` + SMTP pour un besoin identique. En comparant son vrai
code d'envoi (`src/index.ts`) à celui de `lib/email.js` ici, un vrai
bug concret est apparu, pas encore présent dans ce projet mais déjà
vécu et corrigé là-bas.

**Le vrai bug** : `worker-mailer` encode l'authentification SMTP
`AUTH PLAIN` avec `btoa()`, qui interprète sa chaîne d'entrée en
Latin-1 (un caractère = un octet) — alors que SASL PLAIN (RFC 4616)
exige de l'UTF-8. Un caractère accentué dans `SMTP_USERNAME` ou
`SMTP_PASSWORD` part donc sur un seul octet au lieu des deux (ou
plus) octets UTF-8 réels, ce qui corrompt silencieusement le paquet
d'authentification — le serveur SMTP répond 535 (authentification
échouée), sans rien dans le message d'erreur qui pointe vers
l'encodage comme vraie cause. Le bug vit dans `worker-mailer`
lui-même, pas dans le code d'un projet ou l'autre — il aurait donc
frappé cette alerte email de la même façon, dès que le mot de passe
SMTP de Cédric contiendrait un jour un caractère non-ASCII.

**Le fix** — repris tel quel depuis es-click2, pas redécouvert à
l'aveugle : pré-encoder en octets UTF-8 avant de laisser
`worker-mailer` appliquer son propre `btoa()`. Extrait dans un
nouveau petit module dédié, `lib/smtp-auth-encoding.js`, séparé de
`lib/email.js` pour une seule raison concrète : rester testable
directement sans jamais avoir besoin de résoudre le vrai package
`worker-mailer` (qui importe `cloudflare:sockets`, inexistant en
dehors du vrai runtime Workers) dans le harnais de test Node de ce
projet.

Nouveau test (`verify-smtp-auth-encoding.mjs`, 4 cas) — vérifié
contre une vraie référence indépendante (`Buffer.from(s,
'utf8').toString('base64')` de Node), pas seulement que la fonction
s'exécute sans erreur. Un des tests confirme explicitement que le
vrai bug sous-jacent est reproductible (un `btoa()` brut sur la
chaîne accentuée donne bien un résultat différent de la référence),
pour ne jamais livrer un correctif pour un problème qui n'aurait
jamais existé.

155/155 tests verts.

## 1.9.17
Cédric : "non ca n'a pas de sens d'utiliser resend.com j'ai mon
serveur d'emailing." Précisé : SMTP classique (host/port/utilisateur/
mot de passe). Remplace la première version de l'alerte email
(1.9.16, via Resend) par le propre serveur SMTP de Cédric.

Une vraie affirmation obsolète, retrouvée plusieurs fois en cherchant
le sujet (y compris dans du contenu marketing récent d'API email
concurrentes) prétend que "Cloudflare Workers ne peuvent pas faire de
SMTP — isolats V8, pas de sockets TCP, un point c'est tout." Vérifié
contre la vraie documentation actuelle avant d'écrire quoi que ce
soit plutôt que supposé : c'était vrai historiquement, plus
maintenant — Workers supportent de vraies sockets TCP sortantes via
`cloudflare:sockets`. Envoi via
[worker-mailer](https://github.com/zou-yu/worker-mailer) (v1.2.1),
une vraie bibliothèque SMTP construite spécifiquement pour ce cas
d'usage, sans autre dépendance. Une vraie contrainte plateforme
réelle demeure, non contournable par du code : port 25 bloqué en
sortie depuis un Worker — seuls 587 (STARTTLS) et 465 (TLS implicite)
fonctionnent.

`wrangler.toml` : `RESEND_API_KEY` retiré, remplacé par `SMTP_HOST`/
`SMTP_PORT`/`SMTP_USERNAME` (`[vars]`) et `SMTP_PASSWORD` (secret,
`wrangler secret put`) — `ALERT_EMAIL_TO`/`ALERT_EMAIL_FROM`
inchangés. `secure` (TLS implicite) déduit automatiquement du port
(465), pas une variable de configuration séparée à deviner.

**Un vrai défi technique découvert et résolu en cours de route** :
`worker-mailer` importe `cloudflare:sockets`, une vraie API qui
n'existe que dans le vrai runtime Workers — pas dans le harnais de
test Node de ce projet. Un import statique naïf de `lib/email.js`
depuis `lib/epg-runway-alert.js` aurait fait échouer le chargement du
module lui-même dans les tests, avant même d'exécuter quoi que ce
soit. `checkEpgRunwayAndAlert` accepte désormais une vraie fonction
d'envoi injectable en second argument, avec import dynamique paresseux
de `lib/email.js` uniquement quand aucune n'est fournie — jamais
déclenché dans les tests (qui injectent toujours une vraie fonction
factice), toujours déclenché en vraie production (`index.js`
n'injecte rien). Toute la vraie logique de déduplication/transition
d'état reste testée à 100 % ; seul le vrai envoi SMTP lui-même ne
peut être vérifié que par un vrai déploiement.

7 tests de `verify-epg-runway-alert.mjs` réécrits pour injecter
directement une vraie fonction factice plutôt que de mocker `fetch`
(qui n'existe plus dans le chemin réel) ; 1 nouveau test confirmant
que le chemin d'import paresseux ne se déclenche jamais quand rien
n'est à alerter.

154/154 tests verts.

## 1.9.16
Cédric : "je voudrais pouvoir etre alerté quand une EPG à moins d'une
journée de data dans le futur." Précisé ensuite : email automatique
et indicateur visuel dans l'app, tous les deux.

Deux signaux bien distincts, à ne pas confondre : `lastCheckedAt`
(déjà utilisé par `isChannelStale`) mesure quand le flux a été
**vérifié** la dernière fois ; `latest_epg_date` (déjà calculée par
`getLatestEpgDatesBatch` et déjà affichée dans le bandeau latéral,
1.9.0) mesure jusqu'où **dans le futur** le flux fournit vraiment des
données. Une chaîne vérifiée toutes les heures peut très bien manquer
de données futures si le fournisseur ne publie pas assez loin à
l'avance — les deux problèmes sont indépendants, cette fonctionnalité
concerne le second.

**Email** — `lib/epg-runway-alert.js`, appelée depuis `scheduled()`
juste après le rafraîchissement horaire des chaînes. Aucune vraie
infrastructure d'email n'existait nulle part dans ce projet avant
ceci — vérifié explicitement plutôt que supposé. Envoi via
[Resend](https://resend.com) (`lib/email.js`, API HTTP simple) —
étape manuelle requise de la part de Cédric avant que ça puisse
vraiment envoyer quoi que ce soit (créer un compte, vérifier un
domaine, générer une clé API, `wrangler secret put RESEND_API_KEY`,
remplir `ALERT_EMAIL_TO`/`ALERT_EMAIL_FROM` dans `wrangler.toml`) —
voir le README pour le détail complet des 4 étapes.

Alerte sur **transition d'état**, pas sur chaque passage horaire —
sans ça, une chaîne restant sous le seuil plusieurs jours enverrait
un email identique toutes les heures, de quoi apprendre à ignorer la
boîte de réception. État de chaque chaîne (`low`/`ok`) persisté en
KV (même namespace `EPGDOCTOR_USERS` que `sources`/`cron-log`, pas de
nouveau binding). Un seul email groupé par passage cron, listant
toutes les chaînes concernées, plutôt qu'un envoi séparé par chaîne.
Une chaîne sans aucune donnée EPG compte comme `low` aussi — pire
qu'"il en reste moins d'un jour", pas un cas séparé.

Une vraie erreur d'envoi (le cas le plus probable au départ :
`RESEND_API_KEY` pas encore configurée) est isolée dans son propre
`try/catch` (`runChannelRefreshAndEpgRunwayCheck`, `index.js`) — ne
fait jamais apparaître le `channel-refresh` lui-même comme échoué
dans `GET /admin/cron-log`, puisque le vrai rafraîchissement a très
bien pu réussir juste avant.

**Indicateur visuel** — la cellule "EPG disponible jusqu'au" déjà
présente sur chaque ligne du bandeau latéral passe en rouge/gras
avec une info-bulle dès qu'une chaîne est sous le même seuil de 24h
— aucune requête D1 supplémentaire, réutilise l'appel batch déjà en
place.

2 nouveaux fichiers de test (`verify-epg-runway-alert.mjs`, 7 cas ;
extension de `verify-channel-sidebar.mjs`, 5 cas) couvrant le vrai
comportement anti-spam (pas de ré-alerte tant que l'état ne change
pas), la récupération, le cas "aucune donnée", et la propagation
d'une vraie erreur d'envoi jusqu'à l'appelant plutôt qu'avalée
silencieusement.

154/154 tests verts.

## 1.9.15
Cédric : "notre cron de rafraîchissement n'est tjrs pas optimal. j'ai
pris l'abonnement payant, donc les D1 et KV ne sont plus si limités."

Vérifié contre la documentation Cloudflare actuelle (juillet 2026)
avant de changer quoi que ce soit, plutôt que de deviner sur des
chiffres possiblement obsolètes : le budget CPU d'un Cron Trigger
déclenché à un intervalle >= 1h passe de 10ms sur le plan gratuit à
**15 minutes** sur le plan payant — un facteur ~90 000x. C'est très
précisément la contrainte qui avait forcé `MAX_CHANNELS_PER_CRON_RUN`
à 1 (1.9.5, preuve directe via `GET /admin/cron-log` : chaque run
avait un `started_at` mais jamais de `completed_at` ni d'`error`, la
signature d'un vrai kill CPU-limit invisible dans les logs). Cette
contrainte n'existe simplement plus sur le plan payant.

Remonté à 500 — une vraie marge confortable au-dessus des 33 chaînes
actuelles pour permettre une croissance sans reconfig, plutôt qu'une
valeur non bornée. Une rotation complète passe ainsi de ~33 heures
(1 chaîne/passage, cron horaire) à quelques minutes. Le cron reste à
toutes les heures — pas de raison de resserrer davantage. `lean:true`
inchangé : cette optimisation n'a jamais été liée au plan Workers,
c'est simplement du travail (`dna`/`timeline_programs`) dont le cron
n'a jamais eu besoin, gratuit ou payant.

Au passage, une vraie incohérence trouvée entre le code réel et sa
propre documentation : le commentaire de `wrangler.toml` décrivait
déjà un cron "toutes les 12h, capé à 20 chaînes" — un état
intermédiaire qui n'avait en réalité jamais atteint la production
(le vrai code était resté à 1 chaîne/heure). Commentaire corrigé pour
refléter l'état réel plutôt que celui qui aurait dû exister.

Historique complet préservé dans le commentaire de la constante
elle-même (`routes/programs.js`) et dans la section "CPU Workers" du
README — jamais réécrit rétroactivement, une vraie nouvelle entrée
ajoutée à la place, pour que le "pourquoi" des décisions passées
reste lisible.

3 fichiers de test mis à jour pour refléter le nouveau comportement
(`verify-refresh-all-channels.mjs`, `verify-cron-staleness-fix.mjs`)
— notamment un vrai test ajouté vérifiant que le nouveau cap de 500
est toujours réellement appliqué au-delà (520 sources factices, pas
seulement en dessous), pas seulement supprimé en pratique.

153/153 tests verts.

## 1.9.14
Cédric : "la comparaison entre deux programmes est très faible, juste
un widget d'analyse, on doit pouvoir faire mieux non?" Un vrai
mockup autonome (barres comparatives, thème existant repris à
l'identique) proposé et validé avant toute écriture de code — même
posture que le bandeau latéral (2026-08-25). Cédric a choisi les
quatre pistes proposées : barres visuelles, tranches horaires, durée
type, résumé qui dit "qui gagne sur quoi".

En creusant le vrai code avant de commencer, 3 des 4 étaient déjà en
place — tranches horaires, durée type, et un vrai bloc d'insights
comparatifs à seuils (`buildContentComparisonInsights`) déjà présent
mais pas encore documenté dans ce changelog, très probablement livré
par une session Claude Code en local entre deux échanges ici. Seul le
tableau plat des métriques principales (Exposition/Rotation/
Séquencement) restait à transformer.

Remplacé par une vraie barre comparative double par métrique (une
nouvelle fonction `cmpBarMetric`, réutilisée pour chaque ligne) —
échelle sur la plus grande des deux vraies valeurs, pas sur 100%,
pour que la barre la plus courte reste lisible relativement à
l'autre. Une légende unique en haut établit or = premier titre, bleu
= second, plutôt que de la répéter à chaque ligne. Deux titres
n'ont pas été forcés dans ce moule : dates de première/dernière
diffusion et la plage min-max de durée ne sont pas des grandeurs
qu'une barre représente honnêtement, elles restent en texte compact
sous leur section plutôt que d'être artificiellement transformées en
barre. Jours actifs affiché comme un vrai % de la période couverte,
la vraie fraction brute (ex. "4/30") gardée en valeur affichée.

Une vraie limite connue, pas cachée : quand l'écart entre les deux
valeurs est très disproportionné (observé sur des données de test
extrêmes, un intervalle de rotation à 240h contre 5.9h), la barre la
plus courte devient presque invisible — comportement honnête du
motif "échelle sur le max", pas un bug, mais qui vaut la peine
d'être su.

Fix vérifié visuellement en direct dans le navigateur (CSS + JS
injectés temporairement sur la page déjà chargée, données proches de
l'exemple réel de Cédric) avant d'être livré, page rechargée après
coup pour repartir d'un état propre.

Un test existant mis à jour (`verify-content-intelligence-client.mjs`)
qui vérifiait littéralement l'ancienne structure `<table>`/`<td>` —
mis à jour pour vérifier la nouvelle structure de barres plutôt que
supprimé.

153/153 tests verts.

## 1.9.13
Cédric, capture d'écran : "quelques soucis de responsive sur la
comparaison de programmes." Vraie cause racine trouvée en inspectant
la page en direct (session déjà connectée, sélection d'un titre au
libellé volontairement très long pour reproduire) : `#contentTitleSelect`
et `#contentCompareTitleSelect` (client/content-view.js) n'avaient
**aucun** style CSS du tout — ni directement, ni via un parent, ni via
la règle de base `input[type=text], input[type=url],
input[type=password], textarea{ width:100%; ... }`, qui ne mentionne
jamais `select`. Laissé au rendu natif du navigateur, un `<select>`
prend une largeur intrinsèque à son propre contenu plutôt que de
remplir son conteneur — d'où le décalage visible avec un titre long,
et au passage une apparence native cassant le thème sombre partout
ailleurs dans l'app.

Corrigé par une vraie règle générique `.field select` (plutôt que de
cibler seulement ces deux ids) reprenant exactement le style déjà
appliqué aux `input`/`textarea` — tout futur `<select>` posé
directement dans un `.field` en bénéficiera automatiquement. `#epgSourceSelect`
(onglet Check) avait le même vrai manque, corrigé au passage sans
changement de comportement attendu (il n'avait déjà qu'un `flex:1`
inline pour sa largeur, rien d'autre).

Vrai bug de syntaxe attrapé et corrigé avant même de tester : un
premier essai du commentaire explicatif utilisait des backticks
(`` `.xxx select` ``) — invalides à l'intérieur de `styles.js`, qui
est lui-même un template literal JS ; ça aurait cassé le fichier
entier. Repéré par le vrai `node --check` systématique avant chaque
livraison.

Fix vérifié visuellement en direct dans le navigateur (CSS injecté
temporairement sur la page déjà chargée) avant d'être livré : les
deux selecteurs remplissent maintenant toute la largeur disponible et
reprennent le thème sombre de l'app.

153/153 tests verts.

## 1.9.12
Cédric, capture d'écran : "les traductions en anglais ne sont pas tres
bonne: ont dit 20 h ago, et non pas ago 20." Vraie erreur d'ordre des
mots dans `fmtRelativeSince` (client/channels.js) — j'avais construit
la traduction en réutilisant tel quel l'ordre français ("il y a X"),
avec une seule clé `ch_ago_prefix` collée devant la valeur dans les
deux langues. Ça marche en français ("il y a 19h") mais produit un
anglais cassé ("ago 19h" au lieu de "19h ago"), puisque l'anglais
place "ago" après la valeur, pas avant.

Remplacé par trois vraies clés complètes par unité (minutes/heures/
jours), chacune avec son propre gabarit `{n}` substitué localement —
`ch_ago_minutes`, `ch_ago_hours`, `ch_ago_days` — plutôt qu'un
préfixe partagé qui ne peut fonctionner qu'en français. Chaque langue
peut désormais placer le nombre où sa propre grammaire l'exige,
plutôt que de forcer un seul ordre de mots aux deux.

Vérifié directement en évaluant `t()` avec les deux langues avant
livraison : "19h ago" / "5 min ago" / "2d ago" en anglais, "il y a
19h" / "il y a 5 min" / "il y a 2j" en français, intact.

153/153 tests verts.

## 1.9.11
Cédric, confirmation que le fix du scroll (1.9.10) fonctionne :
"c'est bon maintenant." Demande de suivi : un indicateur de compte à
côté du titre du bandeau latéral de chaînes, affiché uniquement au-
delà de 10 chaînes mémorisées — pas un petit chiffre affiché en
permanence pour un nombre que personne n'a demandé à voir tant que
la liste reste courte.

Ajouté uniquement au bandeau latéral (`channel-sidebar-head`), pas à
la grille de vignettes (`channel-picker`) : la grille ne s'affiche
jamais au-delà de 3 chaînes mémorisées (voir le seuil grille/bandeau
déjà en place, 2026-08-25), donc elle ne peut de toute façon jamais
atteindre le seuil de 10 en pratique.

Nouveau test (`verify-channel-sidebar.mjs`, 3 cas ajoutés) confirmant
le vrai seuil strict (">10", pas ">=10" — testé explicitement à
exactement 10 chaînes) et le compte exact affiché à 11.

153/153 tests verts.

## 1.9.10
Cédric : "quand je me connecte avec ma master key, la liste des
chaine est incomplete." Bug réel, vérifié en direct dans le
navigateur (session déjà connectée, jamais touché aux identifiants) :
`GET /sources` retournait bien les 33 chaînes, et les 33 lignes
étaient bien présentes dans le DOM du bandeau latéral
(`renderChannelSidebar`) — mais `<div id="channelSidebarList">`
portait son `id` sans jamais avoir la classe CSS
`channel-sidebar-list` que sa règle de scroll cible
(`.channel-sidebar-list{overflow-y:auto}`, `styles.js`). Sans cette
classe, le scroll interne ne s'appliquait jamais, et le conteneur
parent (`.channel-sidebar{overflow:hidden; max-height:calc(100vh -
32px)}`) coupait tout simplement ce qui dépassait — 836px de zone
visible contre 1881px de contenu réel, sans barre de défilement,
sans erreur, sans aucune indication que des chaînes manquaient.

Un bug préexistant, pas une régression du chantier de traduction —
`shell.js` (où vit ce markup) n'a jamais été touché pendant ce
chantier. Probablement invisible depuis l'ajout du bandeau latéral
(2026-08-25, qui ne s'affiche qu'au-delà de 3 chaînes mémorisées)
jusqu'à ce que le nombre réel de chaînes franchisse un seuil rendant
la coupure visible.

Un vrai nouveau test (`verify-channel-sidebar-scroll.mjs`) vérifie
directement le markup source plutôt que de construire un DOM factice
— le calcul réel d'`overflow-y` par un vrai navigateur est exactement
le genre de comportement qu'un harnais de test sans navigateur ne
peut pas vérifier, comme le confirme le fait que le test existant
(`verify-channel-sidebar.mjs`) n'avait jamais pu détecter ce bug.

153/153 tests verts.

## 1.9.9
Cédric : "oui, tout doit etre traduit." Vraie couverture complète du
chantier de traduction anglaise, en réponse à sa question sur la
modularité du code (voir en bas) : audit systématique de tous les 21
fichiers `client/*.js` et 7 fichiers `markup/*.js`, plutôt que de
continuer à se fier à une liste mentale construite au fil des
sessions précédentes — cette liste avait déjà raté `channels.js` et
`issues-table.js` entiers, plus des sections substantielles de
`dna-view.js` (tout le markup du panneau de mapping IAB visible dès
l'ouverture de l'onglet), `sources.js`, `programs-table.js`,
`utils.js` (modal de clé API), `source-viewer.js`, et
`tab-analyse.js`. Environ 60 nouvelles clés ajoutées.

Un script de détection plus précis a servi pour l'audit final :
cherche du texte français directement à l'intérieur de balises HTML
ou d'attributs `title=`/`placeholder=`, en écartant tout ce qui a déjà
un `data-i18n` juste avant (donc déjà couvert par le mécanisme
existant) — bien plus fiable que ma première regex, qui ne repérait
que des motifs de chaînes JS simples et manquait tout ce qui passait
par des concaténations plus complexes.

Deux vrais bugs réels trouvés et corrigés au passage, pas seulement
des manques de traduction :
- Deux messages appelaient `esc(t('...'))` sur des textes contenant
  eux-mêmes de vrais guillemets doubles (`"+"`, `"Analyser"`) — la
  fonction d'échappement les transformait en `&quot;`, donc un
  utilisateur aurait vu littéralement `&quot;+&quot;` affiché à
  l'écran plutôt que `"+"`. Un vrai bug visuel, indépendant de la
  langue, présent depuis l'écriture initiale de ce code.
- Un extrait maladroit avait laissé une comparaison toujours vraie
  (`t('x') === t('x') ? ... : ''`) au lieu d'une simple affectation —
  sans effet visible (le résultat était le même dans les deux
  branches), mais repéré et corrigé avant livraison.

**Sur la modularité du code** (question posée en cours de route) : la
vraie racine du problème n'était pas la structure du code elle-même —
21 fichiers `client/*.js`, chacun avec une responsabilité claire, est
une organisation saine. Le vrai problème était l'absence d'un audit
systématique dès le départ. Un vrai point structurel à noter
cependant : certains fichiers `client/*.js` sont générés depuis un
seul fichier générateur de 4000+ lignes (`generate-frontend-modules.mjs`,
contenant plusieurs modules imbriqués comme des chaînes), et d'autres
sont directement éditables (`content-view.js`, `i18n.js`, `utils.js`,
`source-viewer.js`, `issues-table.js`... — cette liste elle-même
n'était pas évidente sans vérifier fichier par fichier). Ce mélange
de deux conventions rend plus facile de perdre le fil de "où est la
vraie source" — un vrai facteur de friction distinct du manque de
méthode.

152/152 tests verts. De nombreux fichiers de test corrigés en cours de
route pour le même motif récurrent (environnement de test factice ne
fournissant pas `I18N_JS`/`document.querySelectorAll`/`localStorage`,
jamais nécessaires avant que le code testé n'appelle `t()`) — chaque
cas diagnostiqué individuellement, plusieurs structures différentes
selon le fichier (blocs uniques, blocs multiples, imports statiques
vs dynamiques).

## 1.9.8
Cédric, capture d'écran : "pareil pour le cartouche chaine" — le vrai
cartouche de chaîne (logo, nom, fournisseur, ID/UUID, date EPG,
bouton Actualiser, lecteur vidéo) n'était pas traduit non plus.

Une vraie découverte en cours de route : ce cartouche vit dans
`client/channels.js`, un 6ᵉ gros fichier (~730 lignes) que mon
inventaire initial du chantier 1.9.6 avait complètement raté — je
n'avais recensé que timeline/week-view/heatmap/dna-view/content-view.
Le vrai cartouche exact montré dans la capture (`renderAnalyseChannelHeader`)
est traduit et vérifié dans cette version. Un vrai bug évité en cours
de route : `data-i18n-title` posé par réflexe sur des boutons
construits dynamiquement en JS — inutile ici puisque `applyI18n()` ne
s'exécute qu'une fois au chargement initial de la page, jamais sur du
contenu inséré après coup. Corrigé en appelant `t()` directement dans
l'attribut, comme pour le texte visible des boutons.

**Le reste de `channels.js` reste en français** — la grille de
sélection de chaînes, le bandeau latéral (>3 chaînes mémorisées),
l'aperçu D1 de l'onglet Check, et les messages du bouton "Actualiser"
lui-même ("Actualisation…", "Erreur", "Erreur réseau"). Un vrai
chantier à part entière, de taille comparable à celui de Programmes.

152/152 tests verts. 3 fichiers de test corrigés (même motif connu
d'environnement de test incomplet).

## 1.9.7
Cédric, capture d'écran : "tout ce header n'est aps traduite en
anglais" — en-tête de l'onglet Programmes (sélecteur période/titre,
navigation, cases de comparaison). J'avais traduit tout le vrai code
dynamique de l'onglet (`client/content-view.js`) mais raté le vrai
markup statique de l'en-tête lui-même (`markup/tab-content.js`),
jamais touché par le chantier 1.9.6. 14 nouvelles clés — plusieurs
réutilisant déjà des clés créées côté ADN (`dna_period_label`,
`dna_scope_week`, `dna_scope_90d`, `today`).

En corrigeant, un vrai bug évité avant qu'il n'existe : un premier
essai posait `data-i18n` directement sur le `<label>` englobant le
sélecteur de période — puisque `applyI18n()` remplace tout le
`textContent` de l'élément ciblé, ça aurait effacé le `<select>`
enfant entier du DOM à l'exécution. Corrigé avec un `<span>` séparé
avant même de livrer.

152/152 tests verts.

## 1.9.6
Traduction anglaise complète des onglets Analyse (Frise, Semaine,
Heatmap, ADN) et Programmes — Cédric : "il manque toute la traduction
en anglais sur les pages." Ces deux onglets, les plus gros du système,
n'avaient jamais été touchés par le chantier multilingue original
(1.8.41-1.8.44 : Users, API & MCP, Ads).

Environ 250 nouvelles clés ajoutées à `i18n.js` — day/month labels,
tooltips, KPI, messages d'état/erreur, les 3+5 axes déterministes de
`buildProgrammingInsights`/`buildContentInsights` (ADN et Programmes),
le mapping IAB complet (règles mots-clés, complétion manuelle, mapping
automatique — présent dans les deux onglets), les deux comparaisons
opt-in de Programmes (période précédente, second titre).

Un vrai gap connu, documenté mais non résolu : les libellés de jours
dans la grille Heatmap (`heatmap.days`) et de la vue Semaine viennent
déjà formatés en français depuis le serveur (`lib/heatmap.js`) —
traduire ça nécessiterait un changement d'API, hors périmètre de ce
chantier purement frontend.

152/152 tests verts. De nombreux fichiers de test ont dû être corrigés
en cours de route (leur faux environnement ne fournissait pas
`I18N_JS`/`document.querySelectorAll`/`localStorage`, jamais
nécessaires avant que ces fichiers n'appellent `t()`) — chaque cas
diagnostiqué individuellement plutôt que patché à l'aveugle, plusieurs
motifs différents selon le fichier.

## 1.9.5
Deux demandes distinctes.

**Cartouche — texte "Analyse de chaîne" retiré.** Cédric : "dans le
cartouche, enleve le texte Analyse de chaîne, inutile." Ligne et
classe CSS `.analyse-channel-eyebrow` supprimées (devenue orpheline).

**Le vrai diagnostic du cron de rafraîchissement, confirmé en
production.** Cédric : "le cron de mise a joue est tjrs pas executé,
tu l'as mis à 24h?" — non, le cron `channel-refresh` était déjà à
12h (relâché de 6h sur sa propre demande antérieure, 1.7.40), pas
24h. Mais consultation de `GET /admin/cron-log` en vraie production
a confirmé un vrai problème distinct, plus grave : chaque run
`channel-refresh` avait un `started_at` mais **jamais** de
`completed_at` ni d'`error` — la signature exacte d'une terminaison
de plateforme par dépassement du budget CPU du plan gratuit (~10ms
par invocation), qui tue le Worker avant même qu'il puisse atteindre
son propre `try`/`catch` pour logger l'échec. Un commentaire déjà
présent dans le code (1.7.37) prédisait exactement ce symptôme.

- `wrangler.toml` : cron `channel-refresh` passé de `0 */12 * * *` à
  `0 * * * *` (toutes les heures) — décision de Cédric après un vrai
  aller-retour ("toutes les 12h" puis "non attends, toutes les
  heures si possible").
- `MAX_CHANNELS_PER_CRON_RUN` (`routes/programs.js`) : 20 → 1 — seule
  valeur qui garantit fiablement de rester sous un budget aussi
  serré ; une seule vérification manuelle réussit déjà de façon
  routinière aujourd'hui, ce qui en est la preuve directe. La
  rotation complète de toutes les chaînes mémorisées prend désormais
  environ (nombre de chaînes) heures, au lieu de ne jamais aboutir.
- Infobulle "Dernière vérification" (onglet Check) mise à jour en
  conséquence.

**Deux vrais bugs distincts, découverts en adaptant la suite de
tests à ce nouveau plafond** — ni l'un ni l'autre visibles avec
l'ancien plafond de 20 (assez de marge pour les masquer), tous deux
sérieux avec un plafond à 1 :
- Une chaîne dont le check lève une vraie exception (hôte
  injoignable) ne voyait jamais son `lastCheckedAt` avancer — avec un
  plafond à 1 chaîne, elle resterait éternellement "la plus stale" et
  monopoliserait tous les passages de cron suivants, affamant
  définitivement toutes les autres chaînes. Nouvelle fonction
  `touchSourceLastChecked` (`models/sources.js`), appelée depuis le
  `catch` de `refreshAllChannels`.
- Un vrai bug de comparateur de tri déjà présent : `-Infinity -
  (-Infinity)` vaut `NaN` en JS, pas `0` — un comparateur qui peut
  renvoyer `NaN` a un comportement de tri non spécifié. Se produisait
  concrètement dès que plusieurs chaînes "jamais vérifiées"
  coexistaient. Corrigé par une vraie égalité explicite avant la
  soustraction.

24 nouvelles/adaptées vérifications à travers `verify-refresh-all-
channels.mjs`, `verify-cron-staleness-fix.mjs`,
`verify-cron-log-route-and-schedule.mjs` et `verify-kpi-card-
tooltip.mjs` — dont un vrai nouveau scénario dédié reproduisant
exactement le blocage de rotation par une chaîne durablement
injoignable. 152/152 scripts verts.

## 1.9.4
Mise à jour de la page d'aide (`GET /help`). Cédric : "une mise a
jour de notre aide doit s'imposer" — vrai, la page n'avait pas
bougé depuis sa création (1.8.31), alors que tout un chantier a suivi
depuis : le bandeau latéral fixe + cartouche/onglets sticky
(1.9.0-1.9.2), la vue Semaine (1.9.3), et la pagination/filtres du
journal d'audit (1.9.1) — aucun des trois n'était documenté.

**Nouvelle section "Navigation et interface"** (`help.js`) — bandeau
latéral fixe au-delà de 3 chaînes mémorisées (bordure orange pour une
chaîne pas rafraîchie depuis plus de 24h, ligne or pour la chaîne
sélectionnée), cartouche + barre d'onglets sticky au défilement,
sélecteur de langue et thème.

**Descriptions d'onglets enrichies** — Analyse mentionne désormais
les trois vues (Frise/Semaine/Heatmap), Ads mentionne la heatmap de
taux de remplissage et les pistes publicitaires calculées.

**Journal d'audit** — la vraie section sur l'Ad Server explique
maintenant la pagination par curseur (jamais un simple décalage
numérique, qui pourrait sauter ou répéter des lignes sur une table
alimentée en continu) et les filtres disponibles.

**Tableau de référence des endpoints** — 9 endpoints réels
auparavant absents ajoutés : `/channel-refresh`,
`/channels-latest-epg-dates`, `/channel-content`, `/channel-ad-load`,
`/channel-ad-load-import`, `/channel-ad-fill-heatmap`,
`/channel-ad-epg-crossref`, `/admin/users`, `/mcp` — sélectionnés
parmi la vraie liste exhaustive des routes de l'app (`index.js`) pour
rester une vraie référence rapide, pas une redite de
`GET /v1/api/docs`.

Table des matières et numérotation des sections mises à jour en
conséquence. 16 nouvelles vérifications dans `verify-help-page.mjs`
(déjà existant, étendu) — présence réelle de la nouvelle section, de
chaque fonctionnalité récente dans son propre texte, et de chacun des
9 nouveaux endpoints dans le tableau. 152/152 scripts verts.

## 1.9.3
Deux chantiers distincts dans cette livraison.

**Vue "Semaine" (onglet Analyse) — finalisée et réparée.** Un vrai
travail substantiel (toggle Frise/Semaine, grille calendrier 7 jours
× heures, positionnement des blocs par durée réelle) avait déjà été
construit — mais laissé dans un état cassé et jamais câblé au bundle
final. Cédric : "je voudrais avoir une option pour voir une semaine
complete, sous la forme d'un calendrier" — aperçu visuel validé
(`apercu-calendrier-hebdomadaire.html`) avant implémentation, avec
deux ajustements explicites : "jsute frise / semaine" (toggle à deux
options seulement, la Heatmap reste une carte séparée) et "frise
selectionné par defaut" (pour éviter une surcharge de lecture
immédiate).

Trois vrais bugs distincts découverts et corrigés :
- Une vraie apostrophe droite non échappée dans une chaîne cassait la
  syntaxe du fichier généré (`TL_FRISE_HINT`) — corrigée en apostrophe
  typographique, cohérent avec le reste du projet.
- Un vrai niveau d'échappement incorrect dans `weekViewShowDetails`
  (image `onerror`) — un cas où l'intuition ("copier le motif qui
  marche déjà ailleurs") menait vers la mauvaise réponse ; confirmé
  avec un vrai test isolé à deux niveaux (le fichier généré, puis la
  vraie valeur de chaîne exécutée comme code côté client) avant de
  corriger, plutôt que de deviner.
- **`week-view.js` n'était jamais importé** dans `frontend/index.js` —
  le fichier existait sur disque, généré, mais jamais chargé côté
  client. Câblage ajouté (import + `CLIENT_SCRIPT`).

**Bordure orange pour une chaîne pas rafraîchie depuis plus de 24h**
(bandeau latéral, >3 chaînes mémorisées) — Cédric : "ajouter un barre
vertiacale gauche de bordure pour chaque cellule dont la date de
refresh est superieure à 1J, couleur: orange." Nouvelle fonction
`isChannelStale` (`client/channels.js`), réutilisant le même seuil
24h déjà établi par `fmtRelativeSince` (qui y bascule déjà "il y a
Nh" en "il y a Nj") plutôt qu'un nouveau seuil inventé séparément.
Une chaîne jamais vérifiée compte aussi comme "stale". `.channel-row.stale`
(`styles.js`) : `border-left:3px solid var(--amber)` — le vrai token
de design déjà existant, pas une couleur codée en dur.

17 nouvelles vérifications dans `verify-channel-sidebar.mjs` (déjà
existant, étendu) — dont le vrai cas limite (23h vs 25h de part et
d'autre du seuil), une chaîne jamais vérifiée, et la présence réelle
de la règle CSS avec le bon token de couleur. 152/152 scripts verts.

## 1.9.2
Cartouche de chaîne + barre d'onglets sticky au scroll. Cédric : "est
ce que le catrtoucjhe et la barre de menu peut etre sticky?"

**`frontend/index.js`** — le cartouche (`#analyseHeaderWrap`) et la
barre d'onglets (`.tabs`) enveloppés dans un seul conteneur sticky
(`#stickyHeaderBar`), plutôt que positionnés indépendamment. Raison :
la hauteur réelle du cartouche varie (lecteur vidéo présent ou non,
nombre de chips), donc calculer à l'avance un décalage `top` pour
empiler un second élément sticky juste en dessous serait fragile — en
les collant comme une seule unité, aucun calcul n'est nécessaire, ils
montent et s'arrêtent ensemble quelle que soit la hauteur réelle à
cet instant. La grille de sélection de chaîne (≤3 chaînes mémorisées)
reste volontairement en dehors — seuls "le cartouche et la barre de
menu" ont été demandés, la grille défile normalement.

**`styles.js`** — `.sticky-header-bar` : `position:sticky`, même
`top:16px` que `.channel-sidebar` (1.9.0, alignement visuel au
scroll), fond opaque (`var(--bg)`, le contenu défile littéralement en
dessous une fois collé) et `z-index:15` (au-dessus du contenu
ordinaire, en dessous des info-bulles et modales).

12 nouvelles vérifications (`verify-sticky-header-bar.mjs`) —
structure réelle (ordre cartouche → onglets, grille bien en dehors),
équilibre du DOM assemblé, et présence des quatre propriétés CSS
réellement nécessaires pour qu'un sticky fonctionne (position, top,
fond opaque, z-index). 152/152 scripts verts.

## 1.9.1
Deux correctifs et une amélioration, à partir d'une vraie capture
d'écran de production après le déploiement de 1.9.0. Cédric : "le
responsive est cassé sur le bandeau de la chaine, pourquoi ne prends
tu pas tte la largeur de la page disponible ? et il faudrait ajouter
les outils de pagination et filtre dans l'onglet api & mcp, pour les
logs."

**Largeur de page** (`styles.js`) — `.wrap` avait `max-width:920px`,
une contrainte pensée pour un contenu linéaire centré (avant 1.9.0),
qui n'avait plus de sens depuis que la mise en page est devenue un
vrai layout à deux colonnes (bandeau + panneau) : le bandeau (260px)
mangeait une vraie part de ces 920px, ne laissant plus assez d'espace
au panneau principal. Élargi à `1440px`.

**Débordement de la vidéo du cartouche** (`client/channels.js`,
`initAnalyseVideoPlayer`) — vraie cause distincte, révélée par le
même écran plus étroit : la largeur de la vidéo est calculée depuis
la hauteur *mesurée* du header (`height × 16/9`), sans lien avec la
largeur réellement disponible à côté du texte — et `flex-shrink:0`
(délibéré, pour ne jamais l'écraser) empêche le layout flex de la
contraindre après coup. Un nom de chaîne qui casse sur plusieurs
lignes (plus probable maintenant avec moins d'espace) rend le header
plus haut, donc la largeur calculée plus grande, débordant visiblement
son conteneur. Plafonnée à 42% de la largeur réelle du header ; si la
hauteur mesurée aurait produit plus large que ça, la hauteur est
recalculée depuis cette largeur plafonnée (pas simplement tronquée)
pour ne jamais déformer le ratio 16:9. Bug latent dans le code déjà
existant, révélé — pas introduit — par 1.9.0 : `videojs()` était déjà
appelée avec la variable `height` d'origine plutôt que la hauteur
plafonnée, corrigé au passage.

**Pagination et filtres du journal d'audit** (onglet API & MCP) —
`models/access-audit.js`'s `listAccessAudit` accepte désormais
`status` (succès/erreur), `endpointSearch` (recherche texte) et
`before` (curseur de pagination), en plus du filtre canal déjà
existant. Pagination par curseur (`created_at` de la dernière ligne
affichée), jamais un simple `OFFSET` SQL — la table est alimentée en
continu sur sa fenêtre de rétention de 48h, un `OFFSET` peut sauter
ou répéter des lignes si de nouvelles entrées arrivent entre deux
pages, un curseur sur la clé de tri elle-même ne le peut pas. Côté
client : boutons Précédent/Suivant avec une vraie pile de curseurs,
tout changement de filtre réinitialise à la page 1, recherche texte
avec un vrai anti-rebond (400ms) pour ne pas spammer l'endpoint à
chaque frappe.

39 nouvelles vérifications : `verify-access-audit-pagination.mjs`
(14, serveur — filtres, curseur, `has_more`, routage HTTP réel),
`verify-access-audit-client-pagination.mjs` (14, client — pile de
curseurs, réinitialisation sur changement de filtre, état des
boutons), et une extension de `verify-video-player.mjs` (7, dont une
reconstruction précise du scénario réel signalé : header 300px de
haut dans un conteneur de 320px de large, largeur plafonnée à 134px
avec hauteur recalculée pour préserver le ratio). 151/151 scripts
verts.

## 1.9.0
Bandeau latéral fixe pour la sélection de chaîne, au-delà de 3
chaînes mémorisées. Cédric, après un vrai aperçu visuel validé avant
implémentation (`apercu-sidebar-chaines.html`) : "quand on a plus que
3 chaines memorisées disponible, plutot qua d'avoir un grand bloc de
selection en debut de page, construire un bloc séparé vertical,
fixe... chaque ligne etant clickable pour ainsi choisir quelle chaine
visualiser dans le panneau de rooite." Puis, sur l'aperçu : "pour la
chaine selectionnée, fait une ligne 'jaune or' horizontale basse pour
la marque." **Minor explicite** — nouveau schéma de navigation
principal de l'app, pas un simple correctif.

**Vrai piège architectural identifié avant toute construction** : la
date EPG max par chaîne n'est pas un champ stocké, c'est une vraie
requête D1 (`MAX(end_at)`). Un commentaire déjà présent dans
`handleGetLatestEpgDate` avertissait explicitement contre le fait
d'enrichir chaque chaîne d'une grille avec cette donnée — exactement
ce que ce nouveau bandeau demande, pour CHAQUE ligne cette fois.

**`getLatestEpgDatesBatch`** (modèle) + **`POST
/channels-latest-epg-dates`** (route) — une seule vraie requête D1
`GROUP BY channel_id` pour toute la liste, jamais N requêtes
séparées. Chunké à 90 identifiants (limite réelle de 100 paramètres
liés D1, même motif que `TITLE_CHUNK_SIZE`, 1.8.28). Filtrage
défensif par autorisation (`channelForbidden`) — une chaîne hors
périmètre est silencieusement exclue de la réponse plutôt que de
rejeter tout le lot.

**Client** (`channels.js`) — `renderChannelGrid` bascule désormais
entre la grille classique (≤3 chaînes) et le nouveau bandeau
(`renderChannelSidebar`, >3 chaînes) ; les deux vivent en permanence
dans le DOM, seule leur visibilité respective change, jamais de
reconstruction de mise en page à la volée. Chaque ligne : logo,
nom, date de dernière analyse (relative, réutilise `fmtRelativeSince`
déjà existante), date EPG max (courte, format jj/mm) — remplie en un
seul appel batch fire-and-forget après le rendu initial (chaque
cellule affiche "…" jusqu'à résolution). La ligne sélectionnée est
marquée par une ligne or de 3px en bas (`markActiveChannelRow`, même
code couleur que le soulignement des onglets actifs déjà établi
ailleurs) — mise à jour à chaque `loadChannelAnalyse`, sans jamais
reconstruire toute la liste.

**Mise en page** (`frontend/index.js`, `styles.js`) — `#app` enveloppé
dans un vrai `.app-layout` flex à deux colonnes ; `.app-main` (le
reste de la page — cartouche, onglets) reste `flex:1` que le bandeau
soit visible ou non. Le bandeau lui-même en `position:sticky` — reste
visible pendant que le panneau de droite, potentiellement très long
(timeline, heatmap, ADN), défile.

24 nouvelles vérifications (`verify-latest-epg-dates-batch.mjs` :
11 — dont le vrai chunking à 95 canaux ; `verify-channel-sidebar.mjs` :
13 — seuil exact >3, rendu des lignes, marquage actif au clic, un
seul vrai appel batch jamais un par ligne, placeholder puis patch
réel). Un vrai risque de régression découvert en cours de route :
`markActiveChannelRow`/`renderChannelGrid` appelées désormais depuis
`loadChannelAnalyse`, un chemin déjà exercé par de nombreux tests
existants sans jamais simuler le bandeau — rendues défensives
(vérification de type avant tout appel DOM) plutôt que de corriger
chaque fichier de test un par un. 149/149 scripts verts.

## 1.8.44
Le fix 1.8.43 était réel mais silencieusement inefficace pour
plusieurs écrans. Cédric, sur un deuxième 503 (endpoint différent,
`/channel-heatmap` cette fois) : "j'ai refait, et au bout d'un moment
je recois erreur de chargement pour une 503" — toujours le message
générique, pas le nouveau message amical de 1.8.43.

**Vraie cause** : le wrapper `fetch` (1.8.43) synthétisait bien un
vrai message JSON sur un 503 de plateforme — mais plusieurs appelants
réels (`hmRefresh`, `dnaRefresh`, et 4 fonctions de
`client/adload-view.js`) ne lisaient **jamais** `res.json()`/
`data.error` sur un échec : ils affichaient toujours leur propre
texte fixe ("Erreur de chargement."), peu importe ce que contenait
vraiment la réponse. Le travail du wrapper était bien réel, mais
silencieusement ignoré à l'affichage.

**Correction** — les 6 sites d'appel identifiés lisent désormais
vraiment le corps de la réponse (`res.json().catch(() => ({}))`) et
affichent `data.error` en priorité, avec le message générique
seulement en repli si le corps n'a vraiment rien à dire.

4 nouvelles vérifications dans `verify-fetch-server-busy-wrapper.mjs`
— reconstituent précisément les deux scénarios réels rapportés par
Cédric (`/channel-heatmap`, `/channel-dna`) de bout en bout : un vrai
503 brut de plateforme (page HTML, sans JSON) doit désormais afficher
le message amical, pas le texte générique d'avant. 147/147 scripts
verts.

**Ce que ce build ne résout toujours pas** : la vraie cause des 503
eux-mêmes (pourquoi le Worker les renvoie) reste à diagnostiquer —
toujours en attente d'un vrai `wrangler tail` ou d'un relevé du
dashboard Cloudflare pendant que le problème se reproduit.

## 1.8.43
Meilleure gestion des pannes de plateforme. Cédric, après une vraie
panne intermittente (503 sur `/channel-dna-trend`, résolue d'elle-
même avant qu'on ait pu récupérer un vrai log) : "peut etre avoir une
meilleure gestion des erreurs pour un 503, 'server busy, try later' ?"

**Vraie contrainte découverte avant de construire quoi que ce soit** :
cette app renvoie déjà volontairement, dans ses propres routes, un
vrai 502 (`routes/v1-api.js`, `routes/doctor.js`, `routes/programs.js`
— échec de récupération d'un flux source distant) et un vrai 503
(`index.js` — MCP OAuth non configuré), chacun avec un vrai message
JSON déjà utile. Une gestion aveugle de "tout 502/503/504 → message
générique" aurait écrasé ces vrais messages applicatifs.

**`client/utils.js`** — le `fetch` global du bundle est réassigné en
tout début de fichier (avant même `$`/`esc`), pour bénéficier
automatiquement à chacun des dizaines de sites d'appel `fetch()` déjà
existants dans ce projet, sans toucher un seul d'entre eux
individuellement. Sur un 502/503/504, `res.clone().json()` vérifie si
le corps est du vrai JSON avec un champ `error` — si oui (une vraie
réponse applicative de cette app), la réponse est retournée telle
quelle, intacte. Sinon (page HTML brute de Cloudflare, corps vide,
JSON malformé — le Worker a vraiment planté, timeout, ou était
indisponible), un message clair et traduit est synthétisé à la place.
Un vrai échec réseau (`fetch()` lui-même qui lève une exception —
hors-ligne, DNS, panne de bord) est aussi capturé et transformé en un
vrai 503 avec ce même message, plutôt que de rester une exception non
gérée. Chaque site d'appel existant suit déjà le motif
`data.error || 'repli générique'` — ce message le remplit
automatiquement.

Nouvelle clé `server_busy` dans le dictionnaire i18n.

12 nouvelles vérifications dans le nouveau
`verify-fetch-server-busy-wrapper.mjs` — confirme en particulier que
les vrais 502/503 déjà générés par cette app (avec leur vrai message
JSON) ne sont jamais écrasés, et qu'un vrai 401 (utilisé ailleurs
pour déclencher une déconnexion) reste intact. 147/147 scripts verts.

## 1.8.42
Multilingue FR/EN — onglet **Ads** entièrement traduit (le plus gros
fichier du chantier, 1428 lignes). Cédric : "fait tout" / "continue".

**`client/adload-view.js`** — traduit intégralement, en plusieurs
lots vérifiés au fur et à mesure (`node --check` après chaque bloc,
plus un vrai test de reconstruction comparant le texte français et
anglais reconstitué à l'original mot pour mot pour les passages les
plus complexes) : les deux heatmaps (pression horaire, taux de
remplissage Ad Server) — titres, tooltips, légendes, détail au clic ;
la carte de statistiques principale (4 KPI, note vue horaire, période
importée, section inventaire) ; les 5 axes de "Pistes publicitaires"
(`buildAdLoadInsights`) et les 2 axes de corrélation EPG × charge
(`buildEpgCorrelationInsights`) — phrases longues à variables
interpolées, découpées en segments de traduction ; la carte de
cross-référence EPG × charge ; le formulaire d'import complet
(spinner, messages détaillés, avertissements) ; le bouton de
suppression avec sa confirmation. `markup/tab-ads.js` ne portait
aucun texte statique — rien à y traduire, déjà terminé.

Environ 100 nouvelles clés ajoutées au dictionnaire pour cette seule
tranche.

**10 fichiers de test corrigés**, tous avec le même motif déjà établi
(harnais évaluant `ADLOAD_VIEW_JS` sans charger `I18N_JS`, provoquant
`ReferenceError: t is not defined`) : `verify-period-navigation-buttons.mjs`,
`verify-refresh-updates-gating.mjs`, `verify-adfill-heatmap-client.mjs`,
`verify-adload-delete-button.mjs`, `verify-adload-epg-crossref-client.mjs`,
`verify-adload-heatmap-widget.mjs`, `verify-adload-insights.mjs`,
`verify-ads-tab.mjs`, `verify-ad-epg-crossref-navigation.mjs`, plus
les 5 déjà corrigés lors de la découverte initiale de ce chantier.

13 nouvelles vérifications dans `verify-i18n.mjs`, dont un vrai rendu
de bout en bout couvrant toute la chaîne réelle (`renderAdLoad` →
`adLoadStatsBody` → `buildAdLoadInsights` → `adLoadInsightsCard`) en
anglais — confirme les vrais textes traduits à l'écran, pas
seulement que le dictionnaire contient les bonnes clés. 146/146
scripts verts.

**Onglets Users, API & MCP, Check, et le shell** : déjà entièrement
traduits (1.8.39–1.8.41). **Reste à traduire** : onglet Programmes,
onglet Analyse (le plus vaste de tous, pas encore commencé).

## 1.8.41
Multilingue FR/EN — onglets Users et API & MCP entièrement traduits.
Cédric : "fait tout" (traduire tous les onglets restants).

**Onglet Users** — `markup/tab-users.js` + `client/users.js` entièrement
traduits : titre, description, liste des comptes (badge inactif,
accès aux chaînes, dernier accès), toutes les actions (gérer l'accès,
désactiver/réactiver, régénérer, supprimer), le panneau d'accès par
chaîne, toutes les confirmations et messages d'erreur.

**Onglet API & MCP** — `markup/tab-api-mcp.js` + `client/api-mcp.js`
entièrement traduits : gestion des clés API, section "API Reference"
(URLs, formats de documentation, Postman), le journal d'audit unifié
(colonnes + panneau de détail déplié). Nouveau mécanisme
`data-i18n-html` ajouté à l'infrastructure — certaines descriptions
contiennent volontairement des références techniques inline
(`<code>/v1/api/*</code>`, `<code>apiKey</code>`...) que `data-i18n`
classique (`textContent`) aurait échappées littéralement plutôt que
de les rendre ; attribut séparé et explicite, jamais le comportement
par défaut, pour que ce choix reste toujours volontaire par élément.

**Une vraie découverte en cours de route** : `client/adload-view.js`
(onglet Ads) avait déjà été partiellement traduit avant une coupure
antérieure de cette conversation — 16 appels `t('adload_...')` déjà
en place, avec leurs clés déjà dans le dictionnaire, mais aucun test
ne chargeait `I18N_JS`, provoquant des échecs `ReferenceError: t is
not defined`. **5 fichiers de test corrigés** avec le même motif déjà
établi (`verify-adload-gating.mjs`, `verify-adload-inventory.mjs`,
`verify-adload-hourly-trend-chart.mjs`, `verify-adload-trend-chart.mjs`,
`verify-adload-trend-nav.mjs`) — le vrai problème n'était pas un
timing, malgré une première fausse piste explorée et écartée par un
vrai test isolé. `verify-api-keys-admin-ui.mjs` corrigé pour la même
raison (harnais évaluant `API_MCP_JS`).

25 nouvelles vérifications dans `verify-i18n.mjs` pour ces deux
onglets, dont deux vrais rendus de bout en bout (`loadUsers`,
`loadApiKeys`/`loadAccessAudit`) en anglais. 146/146 scripts verts.

**Reste à traduire** : onglet Ads (`adload-view.js`/`tab-ads.js`,
partiellement commencé — 1428 lignes, le plus gros fichier du
chantier), onglet Programmes, onglet Analyse (le plus vaste).

## 1.8.40
Multilingue FR/EN — onglet Check entièrement traduit. Deuxième
tranche du chantier (1.8.39 posait l'infrastructure et le shell) —
Cédric a confirmé la poursuite ("ok") après avoir choisi de commencer
par cet onglet, le point d'entrée de l'app.

**`markup/tab-check.js`** — formulaire d'analyse entièrement traduit
(titre, champs URL/logo/player, bouton "Analyser", formulaire
lecture-seule).

**`client/doctor-run.js`** (vrai source dans
`generate-frontend-modules.mjs`) — tout ce qui est généré côté client
est traduit : labels de format et de problèmes (`formatLabel`/
`issueLabel`, nouvelles fonctions remplaçant les anciennes maps
statiques `FORMAT_LABELS`/`ISSUE_LABELS`, repli sûr sur le code brut
si la clé est absente), les 4 KPI du résumé (Validité XML, Intégrité
de la grille, Couverture identité, Cohérence des durées) et leurs
tooltips, la complétude des métadonnées, les cartes "Prise en charge
des métadonnées"/"Problèmes détectés"/"Moteur de règles qualité"/
"Constats détaillés"/"Programmes" et tous leurs filtres, les messages
d'erreur de `runAnalysis` (URL manquante, accès révoqué, réponse
serveur invalide).

**Hors périmètre, découvert en cours de route** : les textes du
moteur de règles (`r.rule`/`r.observed`/`r.action`, ex. "Validité
XML/JSON", "Cohérence des durées") et le texte de chaque `issue`
elle-même viennent directement de `doctor.js`, **côté serveur** — les
traduire demanderait un vrai mécanisme i18n serveur (connaître la
langue préférée avant de générer la réponse), un chantier distinct
de celui-ci (i18n client uniquement pour l'instant). Restent donc en
français pour l'instant.

**Une vraie mise à jour de test** — `verify-kpi-card-tooltip.mjs`
cherchait les 4 labels KPI comme texte littéral dans le code source ;
ils sont désormais des appels `t('clé')`, vérifiés séparément (clé
utilisée en source + vrai texte français dans le dictionnaire). 5
fichiers de test existants corrigés — leur harnais évalue
`DOCTOR_RUN_JS`/`TAB_CHECK`, qui dépendent désormais de `i18n.js`.

12 nouvelles vérifications dans `verify-i18n.mjs`, dont un vrai rendu
de bout en bout (`runDoctor` → `renderReport`, un vrai rapport
complet) en anglais, confirmant les vrais textes traduits à l'écran
et l'absence du français sur les éléments concernés — pas seulement
que le dictionnaire contient les bonnes clés. 146/146 scripts verts.

## 1.8.39
Multilingue FR/EN — première tranche. Cédric : "ensuite il faudrait
rendre toute l'interafce multilangue et supporter l'anglais et le
francias, via un selecteur dans el header." Chantier accepté par
tranches successives (convenu avant de commencer) — traduire
l'ensemble de l'app en une seule passe aurait été risqué (des
dizaines de milliers de lignes de texte français, réparties sur de
nombreux fichiers). Cette livraison : la vraie infrastructure,
complète et testée, plus la coquille de l'app (header, onglets,
connexion) traduite entièrement comme preuve de fonctionnement de
bout en bout. **Chaque onglet reste encore en français** — Check,
Analyse, Programmes, Ads, Users, API & MCP suivront dans des
livraisons séparées, chacune testée indépendamment.

**`client/i18n.js`** (nouveau) — dictionnaire de traduction
(`fr`/`en`), fonction `t(key)` (jamais d'erreur ni de vide sur une
clé manquante — retombe sur la clé elle-même, un signal visible
plutôt qu'un silence), `getLocale()`/`setLocale()` persistées dans
`localStorage` sous `es_locale` (même convention de nommage partagée
que `es_shoppable_theme` pour le thème). Concaténé juste après
`UTILS_JS` dans le bundle — `t()` disponible partout dès le départ.

**Deux mécanismes distincts, selon la nature du texte.** Le shell
statique (`markup/shell.js`) est assemblé une seule fois côté
serveur, jamais re-rendu côté client — `t()` n'existerait pas encore
au moment de sa génération. À la place : attributs
`data-i18n`/`data-i18n-title`/`data-i18n-placeholder` sur le HTML
déjà rendu, et `applyI18n()` (appelée une fois au chargement, même
posture que la synchronisation du thème) parcourt le DOM et pose le
bon texte. Les chaînes construites dynamiquement côté JS (ligne de
session, présence, message d'erreur de clé — `auth.js`) appellent
`t()` directement, pas besoin de marquage DOM.

**Changement de langue** — persiste le choix puis recharge la page
entière (`location.reload()`), plutôt que de re-render chaque section
actuellement visible à la main : contrairement au thème (une simple
bascule d'attribut CSS), le texte doit être régénéré partout où il
apparaît — repartir d'un chargement propre est nettement plus sûr.

**`markup/shell.js`** — nouveau sélecteur `<select id="localeSelect">`
dans le header (FR/EN), à côté du bouton de thème. Traduit : le
sous-titre du header, les infobulles (thème, aide, déconnexion), le
gate de connexion (titre, description, placeholder, bouton), le
titre "Chaînes mémorisées", "Chargement…", les six onglets.

16 nouvelles vérifications dans le nouveau `verify-i18n.mjs` — y
compris une vérification de cohérence (chaque `data-i18n` du vrai
markup référence une vraie clé du dictionnaire, aucune orpheline) et
un vrai test de bout en bout (connexion réelle, langue anglaise
choisie et persistée, ligne de session affichée en anglais). Deux
fichiers de test existants (`verify-admin-tabs-visibility.mjs`,
`verify-logout-button.mjs`) mis à jour — leur propre harnais évalue
`auth.js`, qui dépend désormais de `i18n.js`. 146/146 scripts verts.

**Hors périmètre pour cette livraison** : le contenu de chaque
onglet, et la page d'aide (`/help`, page statique séparée).

## 1.8.38
Coupures publicitaires — réglette dédiée. Cédric : "la representation
des coupures pub dans frise est finalemnt pas tres visible et est
cachée quand on selectionne un programme." Aperçu visuel (avant/après)
partagé et validé avant toute implémentation
(`apercu-coupures-frise.html`).

**Deux vraies causes, confirmées en lisant le code, pas supposées.**
(1) Vrai bug de z-index : `.tl-block-active` (`z-index:3`) passait
visuellement par-dessus l'ancien `.tl-adbreaks-overlay` (superposé
directement sur la piste, aucun `z-index` explicite), masquant les
coupures tombant sous un programme sélectionné. (2) Les marqueurs
eux-mêmes étaient déjà trop discrets même sans ce bug — ligne de 2px,
tout en bas de la piste, en bleu (déjà très utilisé ailleurs dans
l'app pour d'autres éléments).

**Correction.** Nouvelle réglette dédiée (`.tl-adbreaks-ruler`,
`#timelineAdBreaksRuler`), sa propre bande juste au-dessus de la
piste — jamais recouvrable par un bloc de programme, quel que soit
son état ou un futur changement de z-index ailleurs. Marqueurs en
ambre (`var(--amber)`), plus épais (5px). `tlRenderAdBreaks` cible
désormais ce nouvel élément.

3 vérifications réécrites dans `verify-timeline-adbreaks-and-today.mjs`
pour refléter la nouvelle structure — même comportement de fond
(ligne pour durée connue, point sinon), nouvel emplacement.
145/145 scripts verts.

## 1.8.37
Deux nouvelles façons de naviguer, Analyse — Cédric : "sur la frise
temporelle, ajoute un selecteur de date pour naviguer plus facilement.
sur la vue hebdomadaire zjoute un double clic sur chaque case, qui
positionne alors la frise sur le creneau horaire ainsi selectionné."

- **Frise temporelle — sélecteur date/heure.** Nouveau
  `<input type="datetime-local">` dans la barre de navigation
  (`renderTimeline`/`initTimeline`, vrai source dans
  `generate-frontend-modules.mjs`), à côté de "← 4h" / "4h →" /
  "Aujourd'hui". Nouvelle fonction `tlJumpTo(ms)` — même vrai chemin
  que la navigation existante (extension D1 via
  `tlEnsureRangeLoaded`, recalcul de l'overlay des coupures), pas un
  raccourci séparé. La saisie est interprétée comme de l'UTC littéral
  (`tlDatetimeLocalValueToUtcMs`), jamais reconvertie via le fuseau
  local du navigateur — la frise entière raisonne déjà en UTC partout
  ailleurs (`tlFmtHM`/`tlFmtDay`), un comportement différent ici
  aurait créé un décalage silencieux entre ce qui est saisi et ce qui
  s'affiche ensuite.
- **Vue hebdomadaire — double-clic pour positionner la frise.**
  Chaque case (`hmRenderGrid`, `heatmap.js`) porte déjà `data-day`/
  `data-hour` — le double-clic reconstruit la vraie date UTC depuis
  le lundi de la semaine affichée (`#hmWeekStart`) + le jour/heure
  relatifs, puis appelle directement `tlJumpTo` (`timeline.js`,
  toujours concaténé avant `heatmap.js` dans le bundle final — déjà
  accessible sans import). Le simple clic existant (affiche le
  détail du créneau) reste inchangé, sur un événement distinct.

10 nouvelles vérifications dans le nouveau
`verify-timeline-heatmap-jump.mjs`, qui teste les deux modules
ensemble — le double-clic appelle vraiment `tlJumpTo`, pas une copie
de la logique de saut qui pourrait diverger. 145/145 scripts verts.

## 1.8.36
Vraie alerte opérationnelle Cloudflare reçue par Cédric : "Your
account has used 50% of the daily Workers KV free tier limit."

**Cause probable, identifiée par lecture du code (pas confirmée par
des métriques de production réelles — Cédric n'a pas accès direct au
détail lecture/écriture/liste du quota).** `touchLastUsed`
(`models/users.js` et `models/api-keys.js`) écrivait dans KV **sans
aucune limitation de fréquence**, sur chaque requête authentifiée —
via `ctx.waitUntil`, donc invisible dans le temps de réponse, mais
bien réel côté quota. Deux sources plausibles, cumulatives :

- le polling de présence côté client (`/presence`, `auth.js`, toutes
  les 60s par utilisateur avec un onglet ouvert) — un seul utilisateur
  laissant l'app ouverte toute la journée pouvait à lui seul générer
  jusqu'à ~1440 écritures ;
- chaque appel authentifié de l'Ad Server (`/v1/api/*`) déclenchait
  la même écriture non limitée sur sa propre clé API — un système
  automatisé peut interroger bien plus souvent qu'un humain.

**Correction.** `touchLastUsed`, dans les deux fichiers, n'écrit
désormais que si la dernière mise à jour remonte à plus de 5 minutes
(`TOUCH_LAST_USED_THROTTLE_MS`) — même précision que la fenêtre déjà
utilisée pour la détection de présence en ligne
(`ONLINE_WINDOW_MS`, déjà 5 minutes) : `lastUsedAt` n'a jamais eu
besoin d'une précision plus fine que ça pour cet usage. Une session
de 20 requêtes rapprochées ne produit plus qu'une seule écriture
réelle, au lieu de 20.

**Ce que ça ne corrige pas** : le quota déjà consommé aujourd'hui
reste consommé — il se réinitialise à 2026-08-26 00:00:00 UTC (le
message Cloudflare lui-même le précise), ce fix réduit seulement
l'accumulation future.

6 nouvelles vérifications dans le nouveau
`verify-touch-last-used-throttle.mjs` — un vrai `ctx.waitUntil` qui
capture et attend vraiment la promesse (contrairement au stub
fire-and-forget déjà utilisé ailleurs dans ce projet), pour observer
l'effet réel du throttle sur un faux KV plutôt que de supposer.
144/144 scripts verts.

## 1.8.35
Import CSV Ads amélioré — Cédric : "quand je fait des import de csv
add, c'est long et sans retour sur ce qu'il se passe. il faut
ameliorer les message set ecrire plus de details. avoir ausi une
animation sur le bouton importer, et le bloquer pendant le process."

Toutes les données nécessaires (`imported`, `warnings`,
`detected_format`, `stats.period`) existaient déjà dans la réponse de
`POST /channel-ad-load-import` — le vrai gap était uniquement côté
client, dans `adload-view.js` (vrai template literal, pas un fichier
généré).

- **Bouton bloqué avec une vraie animation** — pendant l'import, le
  bouton lui-même (pas seulement le texte à côté) affiche un spinner
  CSS (`.btn-spinner`, nouveau motif générique, réutilisable par tout
  futur bouton d'import long — aucun n'existait encore dans ce
  projet) et son propre libellé d'état ("Lecture du fichier…" puis
  "Import en cours… (N Ko)"), `disabled` pendant toute la durée.
  Libellé d'origine restauré dans tous les cas — succès, échec serveur
  ou erreur réseau (`finally`).
- **Messages plus détaillés** — le format détecté est nommé
  explicitement ("agrégat quotidien" / "agrégat horaire" / "coupures
  détaillées"), la vraie plage de dates couverte est affichée
  (`stats.period`, déjà calculée côté serveur, jamais recalculée
  ici). Les avertissements (ex : lignes ignorées, colonne mal
  nommée détectée) s'affichent désormais **directement à l'écran**,
  en vraie liste si plusieurs, plutôt que seulement dans la console —
  personne ne devrait avoir à ouvrir les devtools pour savoir qu'une
  partie du fichier a été ignorée. Un import réussi avec
  avertissements est visuellement distinct (ambre) d'un succès propre.

11 nouvelles vérifications dans `verify-adload-gating.mjs`, y compris
un vrai test de l'état du bouton **pendant** l'import (le fetch est
intercepté avant résolution pour observer l'état réel, pas juste le
résultat final). 143/143 scripts verts.

## 1.8.34
Vraie incohérence entre deux vues du même diagnostic — Cédric, sur
une vraie capture d'écran : "dans le check, la section pb detecté
dit 1 sans catégories puis plus loin 316 contenus sans catégorie. ce
n'est pas coherent (pareil pour autre type de pb)."

**Cause confirmée** : cinq codes de problème (`MISSING_CATEGORY`,
`DURATION_FIELD_UNRELIABLE`, `EMPTY_DESCRIPTIONS`, `MISSING_IMAGE`,
`UNRESOLVABLE_IDS`) sont volontairement agrégés — "one issue per
category, not one per program" (commentaire déjà présent dans
`doctor.js`) — un seul objet `issue` par rapport, quel que soit le
nombre réel de programmes concernés, avec le vrai compte déjà
présent dans le texte ("316/316 programmes..."). La carte "Problèmes
détectés" (`summarizeTopIssues`, vrai source dans
`generate-frontend-modules.mjs`) comptait le nombre d'**objets**
`issue` (`entry.count++`) — toujours 1 pour ces cinq codes-là, peu
importe le vrai nombre affecté. Le tableau détaillé plus bas
affichait déjà le bon chiffre depuis le texte de l'issue elle-même —
d'où l'incohérence visible entre les deux vues.

`doctor.js` — chacune des cinq issues agrégées porte désormais un
champ `affected_count` (le vrai nombre, pas seulement de la prose).
`summarizeTopIssues` somme `issue.affected_count ?? 1` plutôt que
d'incrémenter par objet — `?? 1` préserve exactement le comportement
déjà correct des codes par-occurrence (`MISSING_TITLE`, `OVERLAP`,
`GAP`...), qui produisent déjà un vrai objet par occurrence réelle.

7 nouvelles vérifications dans le nouveau
`verify-issue-summary-counts.mjs` — reconstitue le cas exact de la
capture (316 programmes sans catégorie, 294 avec un champ durée
non fiable) via un vrai appel `runDoctor`, pas une donnée
synthétique déconnectée du pipeline réel. 143/143 scripts verts.

## 1.8.33
Deux vrais problèmes remontés sur un cas concret — Cédric, sur la
chaîne "memocar" (un EPG sans aucune donnée de catégorie
exploitable) : "le bouton qui doit affcicher les tags de l'iAB ets
vide [...] si je vais sur le mapping manuel, j'ai tous les contenus.
tout faire à la main est fastidieux. il faudrait une option pour
mapper tous sur une categorie à choisir."

**1. Le panneau "Règles mots-clés" bloqué sur "Chargement…".**
L'erreur réseau collée par Cédric (`ERR_TIMED_OUT` sur un flux
`.m3u8`) est en fait le lecteur vidéo inline de l'onglet Analyse —
confirmé sans rapport avant de toucher au code. Le vrai bug :
`loadKeywordRulesCache` (`scripts/generate-frontend-modules.mjs`,
vrai source de `dna-view.js`) n'avait **aucun timeout** sur son
`fetch()` — si la réponse ne revient jamais du tout (pas d'erreur
explicite, juste rien), l'`await` ne se termine jamais, et le
panneau reste bloqué indéfiniment. `AbortController` + limite de
8 secondes. Par ailleurs, un vrai échec (timeout ou réponse non-ok)
laissait `renderKeywordRulesList`/`renderKeywordRuleCategorySelect`
faire un early return silencieux — aucune erreur visible nulle part.
Les deux affichent désormais un vrai message d'erreur.

**2. Mapper tous les titres restants vers une catégorie choisie.**
Nouvelle fonction `setContentIabTagsBulk` (`models/content-iab-tags.js`)
— une vraie transaction D1 atomique via `db.batch()`, jamais une
boucle de requêtes séparées côté client (confirmé sur un cas réel à
99 titres, comme memocar). Nouvelle route
`POST /admin/content-iab-tags/set-bulk`. Nouvelle ligne dans le
panneau "Compléter manuellement" (onglet Analyse) : sélecteur de
catégorie + bouton "Tout mapper vers cette catégorie", avec une vraie
confirmation avant l'action (`showConfirmModal`, motif déjà établi
pour les actions destructives) annonçant le nombre réel de titres
concernés — jamais un chiffre vague.

19 nouvelles vérifications dans le nouveau
`verify-content-iab-tags-bulk.mjs` (modèle + route, avec un faux D1
qui simule vraiment `ON CONFLICT DO UPDATE`, pas juste un compteur
d'appels) et 13 ajoutées à `verify-iab-keyword-rules-ui.mjs` (le vrai
comportement du bouton en masse, y compris le cas réel à 99 titres).
142/142 scripts verts.

## 1.8.32
Bouton de thème corrigé — Cédric : "dans le header, le bouton de mode
sombre a '☾ / ☀' garde une seule icone, qui cycle suivant le mode
seelctionné." Vrai bug, pas juste un choix visuel : le bouton
affichait les deux glyphes en dur dans le markup, et son texte
n'était **jamais** mis à jour après un clic — `document.documentElement`
changeait bien de thème, mais le bouton lui-même restait figé sur
"☾ / ☀" pour toujours.

`client/theme.js` — un seul glyphe, reflétant le thème réellement
actif (☀ en mode clair, ☾ en mode sombre) : synchronisé une première
fois au chargement (le script anti-flash de `<head>` a déjà posé le
vrai `data-theme` avant que ce script tourne — le markup rendu
côté serveur ne peut pas le connaître à l'avance, donc corrigé
immédiatement ici) puis à chaque clic. Repli sur ☀ si `data-theme`
n'est pour une raison quelconque pas encore défini, jamais un texte
vide ou littéral "null".

10 nouvelles vérifications dans le nouveau `verify-theme-toggle-icon.mjs`,
y compris un vrai test du clic lui-même (le glyphe change réellement,
cycle dans les deux sens, persiste dans `localStorage`).
141/141 scripts verts.

## 1.8.31
Nouvelle page d'aide complète — Cédric : "ajoute dans le header un
bouton avec une icone help, qui amene sur une page d'aide complete
qui decrit le systeme et presente les pages et composants. inspire
toi de cette structure de page:
https://es-adserving.cedric-monnier.workers.dev/#help." Cette page
précise est derrière un login inaccessible depuis cette session ;
retrouvée à la place la structure déjà validée par Cédric pour
`es-shoppable/help.html` (même auteur, construite et déployée dans
une session précédente) — sommaire ancré, vue d'ensemble en schéma
texte, une carte par écran, mécanismes clés expliqués en profondeur
(pas juste nommés), tableau de référence des endpoints, section "le
système tourne-t-il". Même forme, contenu entièrement propre à
EPG Doctor.

- **`frontend/help.js`** (nouveau) — `GET /help`, page HTML autonome,
  publique (pas de session requise, même posture que
  `GET /v1/api/docs`). 8 sections : vue d'ensemble, les 6 onglets réels
  (Check, Analyse, Programmes, Ads, Users, API & MCP), comment un check
  fonctionne (3 formats détectés automatiquement), comment l'ADN de la
  chaîne est calculé (dédoublonnage par identité persistante, tolérant
  à la dérive d'horaire — le mécanisme du fix 1.8.24), mapping IAB
  (catégorie → mots-clés → manuel, dans l'ordre de priorité réel),
  comment l'Ad Server consulte ces données (ETag/304 expliqué comme
  normal, pas comme un bug à investiguer), référence des endpoints,
  diagnostic. Mêmes tokens de design que le reste de l'app (navy/gold,
  Fraunces/Outfit) — et, contrairement à la page de référence,
  vrai support du mode sombre (cette app l'a déjà). Même clé de thème
  partagée (`es_shoppable_theme`) que les autres propriétés Europa
  Specials, pour rester cohérent en cas de navigation entre elles.
- **`markup/shell.js`** — nouveau bouton (icône cercle + point
  d'interrogation) dans le header, entre le sélecteur de thème et la
  déconnexion — ouvre `/help` dans un nouvel onglet, jamais de perte
  de session en cours.

32 nouvelles vérifications dans le nouveau `verify-help-page.mjs` —
confirme la présence réelle de chaque section, chaque onglet, chaque
endpoint documenté (pas une simple vérification de longueur de
fichier). 140/140 scripts verts.

## 1.8.30
La première tentative (1.8.29 — 4 colonnes supplémentaires) était le
mauvais choix — Cédric, retour direct : "c'est vraiment pas terrible:
la ligen de param n'est pas lisible, tronquee... inutile donc. je
dois pouvoir cliquer sur une ligne et avoir un affichage de tous les
parametres en entree et la reponse, inutile de charger la vue avec
plus de cologne."

Retour au tableau compact d'origine (Horodatage, Canal, Clé, Méthode,
Endpoint, Statut — plus une colonne chevron) — chaque ligne cliquable
déplie une ligne de détail juste en dessous (`colspan` sur toute la
largeur), avec les 4 champs de 1.8.27 affichés **en entier**, jamais
tronqués (plus besoin, puisque ce n'est plus contraint à la largeur
d'une cellule) : Requête (Méthode, Endpoint, Params, If-None-Match) et
Réponse (Statut, ETag, Résultats). Même comparaison visuelle
`if_none_match === etag` sur un vrai `304` (surlignage vert), reprise
telle quelle dans le panneau déplié. Délégation d'événements sur le
conteneur (un seul listener, survit à chaque reconstruction du
tableau au rafraîchissement) plutôt qu'un par ligne.

14 vérifications réécrites/ajoutées dans `verify-api-keys-admin-ui.mjs`,
y compris un vrai test du gestionnaire de clic lui-même (ouverture,
fermeture, chevron), pas seulement la structure HTML statique.
139/139 scripts verts.

## 1.8.29
Vrai gap dans la livraison 1.8.27 — Cédric : "tu n'as pas modifié,
comme demandé, la gestion des logs dans la section MCP & REST API
Access Audit. tjrs trop peu d'informations."

1.8.27 avait bien étendu le modèle (`access-audit.js`) et la
migration (`0015`) avec `query_string`/`if_none_match`/`etag`/
`result_count`, et confirmé que `GET /admin/api-keys/audit` les
retournait déjà. Ce qui n'avait **jamais** été touché : le vrai
tableau affiché dans l'onglet "API & MCP" lui-même
(`loadAccessAudit`, vrai source dans
`scripts/generate-frontend-modules.mjs`) — il ne rendait toujours que
les 6 colonnes d'origine. Les nouvelles données existaient déjà côté
API, invisibles à l'écran.

- **4 nouvelles colonnes** : Params (query string, tronquée à 24
  caractères, valeur complète en tooltip), If-None-Match et ETag
  (hash souvent longs — tronqués à 16 caractères visibles, valeur
  complète toujours dans un attribut `title`, jamais perdue), et
  Résultats (`result_count`, `—` propre sur un `null`, jamais le mot
  littéral "null").
- **Comparaison visuelle directe** — sur un vrai `304`, si
  `if_none_match` correspond exactement à `etag`, la cellule ETag
  s'affiche en vert (`--green`) : cache légitime, rien à investiguer.
  Toute autre combinaison (mismatch, ou un `200` qui n'est de toute
  façon jamais concerné) reste neutre — un vrai bug de staleness
  ressort visuellement par ce qu'il n'est **pas** vert, pas l'inverse.
- Les lignes antérieures à la migration 0015 (champs `null`) restent
  affichables proprement — jamais de crash, jamais "null"/"undefined"
  littéral à l'écran.

9 nouvelles vérifications dans `verify-api-keys-admin-ui.mjs`.
139/139 scripts verts.

## 1.8.28
Deux vraies erreurs remontées directement par l'Ad Server (2026-08-25) :
"D1_ERROR: too many SQL variables at offset 286: SQLITE_ERROR pour la
chaine Konbini" et "meta.source_updated_at must be a non-empty string
pour memocar".

**1. "Too many SQL variables" — Konbini.** Cloudflare D1 a une vraie
limite de **100 paramètres liés par requête**, pas la limite SQLite
standard de 999 (confirmé :
https://developers.cloudflare.com/d1/platform/limits/). Les deux
fonctions de correspondance IAB par lot (`getContentIabTagsForTitles`,
`getContentIabTagsWithSourceForTitles`, `models/content-iab-tags.js`)
construisaient un `title IN (?,?,?,...)` avec autant de `?` que de
titres distincts, sans aucune limite — une chaîne comme Konbini, avec
assez de titres distincts dans sa fenêtre demandée, dépasse
facilement les 100. Découpées en lots de 90 (marge délibérée, pas la
limite exacte), exécutés en parallèle, résultats fusionnés. Les
titres en double dans l'entrée sont dédoublonnés avant le découpage,
pas après.

**2. "source_updated_at must be a non-empty string" — memocar.** Vrai
gap : quand la fenêtre demandée n'a **aucun** programme ni coupure,
`source_updated_at` n'avait rien pour se dériver et restait `null` —
alors même que la chaîne pouvait très bien avoir un vrai historique
`checked_at` ailleurs, hors de cette fenêtre précise. Nouvelle
fonction `getLastCheckedAt` (`models/programs.js`) — le `checked_at`
le plus récent de **toute** la chaîne, indépendant de toute fenêtre —
utilisée en repli, jamais sur le chemin 304 (aucun coût
supplémentaire tant que la fenêtre demandée a du contenu, ce qui
reste le cas normal). Dernier recours si la chaîne n'a littéralement
jamais été vérifiée du tout : l'heure actuelle — honnête ("rien de
plus récent n'est connu"), jamais une donnée historique inventée.

17 nouvelles vérifications réparties sur 2 nouveaux fichiers
(`verify-content-iab-tags-d1-param-limit.mjs` — un faux D1 qui fait
vraiment échouer un appel dépassant 100 paramètres, pas seulement
compte les appels) et des ajouts à
`verify-v1-api-channel-context.mjs`. 139/139 scripts verts.

## 1.8.27
Journal d'accès API étendu — Cédric, sur un vrai cas concret (2026-08-25) :
"par contre l'adserver appelle et recois des 304, pourquoi?" ... "je
n'i pas ces infos. tu devrais ameliorer notre section de log afin
d'avoir acces a tout cela."

Le vrai journal d'audit unifié (`access_audit_log`, migration 0008,
déjà non-bloquant sur toutes les routes `/v1/api/*` et `/mcp`)
n'enregistrait que `key_id`, `endpoint`, `status_code` — pas de quoi
distinguer un 304 légitime (le contenu n'a vraiment pas changé) d'un
vrai bug de staleness (l'ETag ne détecte pas un vrai changement), ni
même reconstituer quelle fenêtre `since`/`until` était demandée.

- **`migrations/0015_access_audit_etag_fields.sql`** — 4 nouvelles
  colonnes, toutes nullables : `query_string` (la vraie query string
  de la requête, générique — pas propre à `/channels/context`, tout
  futur endpoint en profite aussi), `if_none_match` (ce que le
  **client** a envoyé, verbatim), `etag` (ce que **nous** avons
  calculé/renvoyé pour cette requête précise, 200 ou 304), et
  `result_count` (générique — `program_count` aujourd'hui, `null` sur
  un 304 puisqu'il n'y a pas de corps). Comparer `if_none_match` et
  `etag` directement dans le journal répond à "le contenu a-t-il
  vraiment changé, ou notre calcul est-il en cause" sans avoir besoin
  que le partenaire reproduise quoi que ce soit.
- **`models/access-audit.js`** — `recordAccess`/`listAccessAudit`
  étendues avec ces 4 champs, tous optionnels (chaque site d'appel
  existant, y compris `/mcp`, continue de fonctionner à l'identique
  sans les passer — `null` par défaut, jamais un paramètre requis).
- **`routes/v1-api.js`** — `handleV1ChannelContext` ajoute un header
  `X-Result-Count` à sa réponse 200 — évite de changer la signature du
  handler ou de re-parser le corps JSON juste pour l'audit ;
  `index.js` lit `If-None-Match` (sur la requête), `ETag` et
  `X-Result-Count` (sur la réponse) après l'appel du handler, aucune
  autre route n'a besoin d'être touchée pour en bénéficier plus tard.
- **`GET /admin/api-keys/audit`** (déjà existante) expose
  automatiquement ces nouveaux champs — rien à ajouter côté route
  admin, juste le `SELECT` déjà étendu dans `listAccessAudit`.

7 nouvelles vérifications dans `verify-access-audit.mjs`.

**Migration à appliquer avant déploiement** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0015_access_audit_etag_fields.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0015_access_audit_etag_fields.sql
```

138/138 scripts verts.

## 1.8.26
Vrai bug de fond différent du dédoublonnage 1.8.24 — Cédric a collé
son propre flux Ina 70 en entier (2026-08-25) : "tjrs pas. voici l'epg
de l'INA. apres À bout portant : Alain Barrière [...] la frise
affiche 11 minutes de contenu sans titre, sans infos..."

**Cause racine, confirmée sur le vrai flux.** Le programme fautif
("INA 70 - BA - Madelen 30fps (2026)", un ident/promo de chaîne, pas
un vrai contenu éditorial) a `<title lang="fr"></title>` **littéralement
vide dans le flux source**, ainsi que `<subtitle>` et `<desc>` vides,
et aucun `<episode-num>` exploitable — chaque champ que ce parseur
lisait normalement était vide. Mais `<id>` (jamais lu par ce parseur
jusqu'ici) porte un vrai libellé lisible
("INA 70 - BA - Madelen 30fps (2026)"), confirmé sur chaque occurrence
de ce même motif dans le flux réel — jamais une valeur technique
opaque comme `<eventid>`.

**Détail non anticipé au premier passage** : le flux Ina 70 utilise
`<subtitle>` (sans tiret) — c'est justement le signal que
`isPlayoutFlavour()` utilise pour détecter le format "Playout", pas
`xmltv_generic`. Une première correction dans le mauvais parseur
(`normalizeXmltvGeneric`) n'aurait eu strictement aucun effet sur ce
flux réel — confirmé et corrigé avant livraison, pas après.

**Correction.** `normalizeXmltvPlayout` (`lib/normalizer.js`) — quand
`<title>` est vide, repli sur `<id>` (déjà lu comme `uid` dans ce
format) s'il porte un vrai texte. Ne remplace jamais un titre déjà
présent, même court. `classifyId()` confirme que ce texte n'est
jamais classé comme un identifiant technique structuré (`'unknown'`),
cohérent avec le fait que ce soit un vrai libellé. Même repli
appliqué par prudence à `normalizeXmltvGeneric` (l'autre parseur
XMLTV), bien que non confirmé sur un flux réel de cet autre format.
`MISSING_TITLE` ne se déclenche plus pour ce cas, une fois le titre
retrouvé.

**Rétroactivité** : ce fix agit au moment du parsing — il ne corrige
que les prochains checks, pas les lignes déjà en base (insert-only).
Un nouveau check/refresh sur Ina 70 est nécessaire pour que
Timeline/Analyse affichent le titre corrigé ; le fix 1.8.24
(dédoublonnage par `program_id`) devrait alors naturellement faire
disparaître l'ancienne version vide au profit de la nouvelle.

Nouveau `verify-normalizer-empty-title-fallback.mjs` (11 vérifications)
— utilise un extrait copié verbatim du vrai flux collé par Cédric, pas
une approximation synthétique, et confirme explicitement que le flux
est bien détecté `xmltv_playout` (pas `xmltv_generic`), pour ne jamais
retomber dans la même erreur de parseur. 138/138 scripts verts.

## 1.8.25
`GET /admin/db-stats` expose maintenant la couverture réelle de
`program_id` — Cédric, suite au fix 1.8.24 : "peut etre doit on vider
la base des programmes et laisser faire le refresh par chaine?"

Réponse basée sur les données, pas une supposition : seules les
lignes **sans** `program_id` résolu utilisent encore l'ancien
dédoublonnage par créneau exact (repli inchangé de 1.8.24) — un
vidage complet n'apporte donc un vrai bénéfice que pour cette
minorité, jamais pour les lignes qui ont déjà une identité résolue
(déjà correctement dédupliquées par le fix 1.8.24, vidage ou non).
Trois nouveaux champs : `rows_with_program_id`,
`rows_without_program_id`, `program_id_coverage_pct` (`null` sur une
table vide, jamais de division par zéro).

9 nouvelles vérifications dans le nouveau
`verify-db-stats-program-id-coverage.mjs`, avec un vrai faux D1 qui
calcule réellement l'agrégat depuis un jeu de lignes en mémoire, pas
une réponse figée. 137/137 scripts verts.

## 1.8.24
Correction d'un vrai bug de fond, pas un ajustement d'interface —
Cédric : "il y a un bug dans ton analyse et la timeline. sur INA j'ai
des programems en erreur, sans info alors que via API, adsever
recupere les infos completes du dit programme." Confirmé sur le
programme réel "Un grand blessé" (Ina 70, 25/08/2026).

**Cause racine.** `queryProgramsInRange` (`models/programs.js`) —
utilisée par Timeline, Analyse/ADN, Heatmap, Programmes, adload et le
serveur MCP, donc presque tout l'app sauf `/v1/api/channels/context`
— dédoublonnait les lignes de `programs` (insert-only) par
`(channel_id, start_at, end_at)` **exact**, en gardant la ligne au
`checked_at` le plus récent **pour ce créneau précis**. Une correction
d'horaire entre deux checks (même de quelques minutes — courant sur
un flux EPG réel) écrit une **nouvelle** ligne, avec un
`(start_at, end_at)` différent. L'ancienne ligne — potentiellement
incomplète ou en erreur, selon le check qui l'a produite — n'est
alors plus jamais "revue" par un check ultérieur, donc jamais
supplantée : elle reste visible indéfiniment dans Timeline/Analyse,
à côté (ou à la place) de la version corrigée et complète.
`queryProgramsForContext` (l'endpoint utilisé par l'Ad Server) n'a
jamais eu ce problème : elle dédoublonne déjà par `program_id`
(`models/program-identities.js` — l'identité persistante construite
en 1.8.13, tolérante à ce type de dérive d'horaire), pas par créneau
exact.

**Correction.** `queryProgramsInRange` dédoublonne maintenant par
`program_id` en priorité (même logique que
`queryProgramsForContext` : la version au `checked_at` le plus
récent, toutes versions confondues, quel que soit l'horaire exact
où chacune est tombée) — avec re-filtrage sur la fenêtre demandée
après résolution, pour ne jamais montrer un programme dont le
dernier horaire connu a dérivé complètement hors de la période
consultée. Les programmes sans `program_id` résolu (échec de
résolution, ou lignes antérieures à la migration 0012) gardent
exactement l'ancien comportement de repli — pas de changement pour
cette minorité de cas. Deux vraies requêtes en parallèle plutôt
qu'une seule plus complexe (case/coalesce) — plus simple à lire,
tester et faire évoluer séparément.

- **`migrations/0014_programs_identity_dedup_index.sql`** — nouvel
  index composite `(program_id, checked_at)`, partiel
  (`WHERE program_id IS NOT NULL`), couvrant directement le nouveau
  chemin de requête — l'index existant sur `program_id` seul
  (migration 0012) ne couvrait pas la jointure sur `checked_at`.
- **7 nouvelles vérifications** dans le nouveau
  `verify-programs-identity-dedup.mjs`, avec un vrai faux D1
  sémantiquement fidèle (implémente réellement la logique
  `GROUP BY`/`MAX(checked_at)` des deux requêtes en JS, pas une
  réponse figée) — reconstitue précisément le cas réel "Un grand
  blessé" (même titre, même sous-titre, même horaire approximatif,
  même catégorie) pour confirmer que l'ancienne version en erreur
  disparaît bien au profit de la version complète.
- **4 fichiers de test existants corrigés** (`verify-ad-epg-crossref-route.mjs`,
  `verify-timeline-d1-sourced.mjs`, `verify-v1-api-content-tags-enrichment.mjs`,
  `verify-v1-api-routes.mjs`) — leurs faux D1 répondaient
  identiquement aux deux nouvelles requêtes en parallèle, doublant
  artificiellement les résultats ; corrigés pour distinguer les deux
  chemins par leur contenu SQL réel.

**Migration à appliquer avant déploiement** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0014_programs_identity_dedup_index.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0014_programs_identity_dedup_index.sql
```

136/136 scripts verts.

## 1.8.23
Deux retours directs de Cédric sur capture d'écran (2026-08-25),
onglet Programmes/Analyse.

**1. "Contexte de programmation" pas dans une box.** "mauvaoise
structure de widget sur Contexte de programmation, ca devrait etre
dns une box." Vrai motif incohérent : c'était le seul endroit de
l'app où un titre de section flottait hors de toute `.card`,
au-dessus d'une paire de vraies cartes ("Avant"/"Après"). Titre
flottant retiré — cohérent avec le motif déjà établi partout ailleurs
dans `dna-view.js` (Format & rythme/Rotation, Répartition
thématique/Classification n'ont pas non plus de titre commun ; chaque
carte porte déjà le sien avec sa propre infobulle). Le cas "Pas de
contexte disponible" a désormais sa propre vraie `.card`, plus un
message flottant seul.

**2. Compléter le tagging manuellement, à l'échelle, depuis Analyse.**
"ca me dit 76 titres taggué, 45 sans tags, mais aune possibilité de
faire moi meme le complement de tagging. je t'ai deja demandé de
remplir cette zone." Nouveau bouton "Compléter manuellement (N)"
dans l'onglet Analyse, à côté des deux boutons existants — n'apparaît
que s'il y a réellement des titres sans tag. Ouvre un accordéon (un
item par titre non tagué, réutilisant exactement le motif visuel/JS
déjà établi par "Programmes les plus rediffusés" — même classes
`repeated-item`/`repeated-details`/`repeated-chevron`, même
`window.toggleRepeatedItem`, pas un nouveau composant) : chaque item
affiche le titre, sa catégorie éditoriale brute (ou "aucune catégorie
éditoriale" si absente), et un vrai sélecteur de tags IAB avec bouton
Enregistrer. Réutilise `/admin/content-iab-tags/set`, déjà utilisée
par le panneau par-titre de l'onglet Programmes — aucune nouvelle
route serveur. Un enregistrement réussi retire l'item de la liste et
rafraîchit le récapitulatif persistant (1.8.22) sans recharger
l'onglet. Données servies par le même cache que le récapitulatif
(`iabMappingData`, un seul fetch pour les deux usages).

12 nouvelles vérifications ajoutées à `verify-iab-keyword-rules-ui.mjs`
+ 2 fichiers de test mis à jour pour la structure "Avant"/"Après"
(`verify-content-intelligence-client.mjs`). 135/135 scripts verts.

## 1.8.22
Récapitulatif persistant des tags IAB + catégories non mappées
listées explicitement — Cédric, deux demandes directes (2026-08-25) :
"une analyse IAB est sauvegardé non? pourquoi ne rien affichier sur
els resultats actuels?" et "il faut ici lister au moins les
catégories non mappées pour faciliter le travail. là il faut devner,
pointless!"

- **`routes/content-iab-tags.js`** — `GET /admin/content-iab-tags`
  retourne désormais deux champs supplémentaires :
  `unmapped_categories` (liste `{category, title_count}`, triée par
  fréquence décroissante — chaque catégorie éditoriale réellement
  présente sur au moins un titre non tagué, dont
  `mapEditorialCategoriesToIab` ne sait rien faire aujourd'hui) et
  `untagged_no_category_count` (compté séparément, exprès — un titre
  sans catégorie éditoriale du tout ne peut jamais être corrigé par un
  ajout à la table de correspondance, seule une règle mot-clé sur son
  sous-titre le peut). Une catégorie qui a une entrée existante dans
  `EDITORIAL_CATEGORY_TO_IAB` (ex: "News Magazine", ajoutée en 1.8.15)
  n'apparaît jamais à tort dans cette liste, même sur un titre resté
  untagged pour une autre raison.
- **`scripts/generate-frontend-modules.mjs`** (vrai source de
  `dna-view.js`) — nouvel élément `#iabMappingSummary` dans l'onglet
  Analyse, sous la ligne de boutons mapping IAB. Nouvelle fonction
  `refreshIabMappingSummary(channelId)`, appelée automatiquement dès
  l'ouverture de l'onglet (`initDna`) — reflète l'état réellement
  sauvegardé en base, pas seulement un message éphémère après un
  clic. Affiche le total tagué (dont ajustés manuellement), le
  nombre sans tag, la vraie liste des catégories non mappées avec
  leurs comptes, et le nombre de titres sans catégorie du tout.
  Re-rafraîchie aussi après un clic réussi sur "Lancer le mapping IAB
  automatique", pour refléter immédiatement le nouvel état sans
  attendre un rechargement d'onglet.
- **CSS** (`styles.js`) — le double séparateur visuel signalé par
  Cédric ("pourquoi il y a 2 separateurs au milieu?") corrigé :
  `.dna-scope-row` porte déjà sa propre `border-bottom` ; la
  `border-top` de `.iab-mapping-row` (introduite en 1.8.19 lors du
  déplacement du bloc mapping vers Analyse) était redondante,
  retirée.

13 nouvelles vérifications réparties sur 2 fichiers
(`verify-content-iab-tags-routes.mjs`, `verify-iab-keyword-rules-ui.mjs`),
plus correction de 3 fichiers de test cassés par le nouveau fetch
inconditionnel dans `initDna` (`verify-channel-only-mode.mjs`,
`verify-dna-selector.mjs`, `verify-iab-keyword-rules-ui.mjs`) — de
vraies mises à jour de comportement attendu, pas des régressions.
135/135 scripts verts.

## 1.8.21
Double séparateur visuel dans l'onglet Analyse, sous le sélecteur de
période — Cédric : "pourquoi il y a 2 separateurs au milieu?" Vrai
conflit CSS introduit lors du déplacement du bloc mapping IAB
(1.8.19) : `.dna-scope-row` a déjà sa propre `border-bottom`, et la
nouvelle `.iab-mapping-row` (juste en dessous) avait sa propre
`border-top` — deux lignes très proches l'une de l'autre. Retirée —
`.dna-scope-row` fournit déjà la séparation visuelle nécessaire dans
tous les cas où `.iab-mapping-row` s'affiche (même condition
`channelId`).

## 1.8.20
Chaque widget dans sa propre box isolée, sur tous les onglets — Cédric,
retour direct sur l'interface (2026-08-25) : "la page anlyse a une
interface UI pas claire: chaque widget se trouve dans le meme cadre,
dififficle de differencier. la page ads est mieux construite, chaque
widget est dans une box isolée. fait pareil sur tous nos onglets."

Audit complet de tous les onglets avant modification : **Ads**
(`adload-view.js`) était déjà correctement construit — chaque widget
(`renderAdLoadCrossReferenceCard`, `renderAdLoadHeatmap`,
`renderAdFillRateHeatmap`, les insights) est déjà sa propre `.card` de
premier niveau, jamais imbriquée — pris comme référence. **Users** et
**API & MCP** n'avaient qu'un seul vrai widget chacun, déjà corrects.
**Analyse** et **Check** avaient le même défaut : plusieurs sous-cartes
imbriquées dans un seul grand cadre parent. **Programmes** avait le
défaut le plus profond : la plupart des sous-blocs n'avaient même pas
leur propre `.card`, juste un `widget-header` nu, tous empilés dans un
seul cadre.

- **`scripts/generate-frontend-modules.mjs`** (vrai source de
  `dna-view.js` et `doctor-run.js`, deux fichiers générés) —
  `renderDna` : le résumé (phrase de synthèse + 4 KPI) reste dans son
  propre premier cadre, chaque section suivante (Format & rythme,
  Rotation, Daypart DNA, Répartition thématique, Franchise, Programmes
  rediffusés, Mots-clés, Pistes de programmation...) — déjà de vraies
  `dnaCard()` — sort du grand cadre parent. Tous les états de
  chargement/erreur de `#dnaBody` ré-encadrés pour rester cohérents
  visuellement une fois sortis du cadre parent. `renderReport` : même
  traitement pour "Prise en charge des métadonnées"/"Complétude des
  métadonnées"/"Problèmes détectés" — "Moteur de règles qualité",
  "Constats détaillés", "Programmes" et "Aperçu du schéma pivot"
  étaient déjà correctement structurés.
- **`content-view.js`** — nouveau helper `wrapCard(innerHtml)`
  (n'enveloppe jamais un résultat vide, pour ne jamais créer de boîte
  vide). Appliqué à chaque sous-bloc qui n'avait qu'un `widget-header`
  nu (Détails, Qualité des métadonnées, Tags IAB, Calendrier, Tranches
  horaires, Séquencement, Environnement publicitaire). Exposition et
  Rotation, jusqu'ici en ligne dans la fonction principale, extraites
  et regroupées côte à côte (`two-col`), même motif que "Format &
  rythme" + "Rotation" dans `dna-view.js`. Deux blocs (Contexte de
  programmation, Pistes d'analyse) construisaient déjà leurs propres
  `dnaCard()` en interne — **jamais** passés dans `wrapCard`, pour ne
  pas imbriquer une `.card` dans une `.card`. Le point d'appel
  (`loadContentIntelligence`) qui enveloppait tout le résultat dans un
  `.card` supplémentaire — corrigé, `renderContentIntelligenceBody`
  gère maintenant elle-même tout son encadrement.
- **Nouveau test permanent** (`verify-no-nested-cards.mjs`) — parseur
  réel de profondeur de balises (pas une simple recherche de
  sous-chaîne, qui aurait de faux positifs sur `kpi-card`/
  `issue-summary-card` à cause du comportement de `\b` en JS avec les
  tirets), appliqué au vrai HTML généré par les trois fonctions de
  rendu principales, avec de vraies données à travers le vrai pipeline
  (`normalize` → `runDoctor` pour Check). Confirme structurellement,
  pas seulement visuellement, qu'aucune `.card` n'est imbriquée dans
  une autre sur les trois onglets corrigés.

135/135 scripts verts.

## 1.8.19
Mapping IAB (bouton auto-map + panneau règles mots-clés) déplacé de
l'onglet Programmes vers l'onglet Analyse, et les deux réunis sur une
seule ligne — Cédric, retour direct sur l'interface (2026-08-25) :
"CETTE INTERFACE EST TRES CONFUSE. lancer le mapping et reglage mot
cles devraient etre sur la meme ligne. les deux fonctions devraient
etre au niveau de l'analyse pas des prgrammes."

- **`scripts/generate-frontend-modules.mjs`** (vrai source de
  `dna-view.js`, un fichier généré) — `renderDna()` génère désormais
  le bloc directement (plus de toggle `hidden`/visible après coup :
  `renderDna` est déjà régénérée avec le bon `channelId` à chaque
  appel, `channelId && IS_MASTER` suffit comme condition). Une seule
  ligne flex `.iab-mapping-row` (bouton "Lancer le mapping IAB
  automatique" + bouton "Règles mots-clés" + statut), le panneau
  dépliable de règles restant juste en dessous. `loadKeywordRulesCache`,
  `renderKeywordRulesList`, `renderKeywordRuleCategorySelect`,
  `initKeywordRulesPanel` déplacées telles quelles depuis
  `content-view.js` ; nouvelle fonction `initIabAutoMapButton(channelId)`
  (prend `channelId` directement, plus besoin de le lire depuis un
  sélecteur de titre qui n'existe pas dans ce contexte). Les deux
  appelées depuis `initDna`.
- **`content-view.js`** (onglet Programmes) — l'ancien câblage retiré ;
  ne garde que le chargement du cache des tags IAB par titre
  (`loadContentIabTagsCache`), toujours nécessaire pour le panneau
  par-titre qui, lui, reste dans cet onglet (sélectionner un titre
  précis n'a de sens que là).
- **`styles.js`** — `.iab-automap-row`/`.iab-keyword-rules-row`
  remplacées par une seule `.iab-mapping-row` (flex, wrap, une ligne).
- **`tab-content.js`** — le markup statique du bloc retiré (il est
  maintenant généré dynamiquement par `renderDna`, pas dans le
  conteneur statique de l'onglet Programmes).

7 fichiers de test corrigés pour le nouvel emplacement — la plupart
pour la même cause récurrente (un faux DOM de test qui ne définissait
pas encore `dataset`/`IS_MASTER` sur ce nouveau chemin de code) :
`verify-analyse-e2e.mjs`, `verify-channel-only-mode.mjs`,
`verify-analyse-enhancements.mjs`, `verify-dna-selector.mjs`,
`verify-period-navigation-buttons.mjs`. Deux fichiers réellement
déplacés/réécrits : `verify-content-iab-tags-ui.mjs` (retire les
assertions sur l'ancien emplacement du bouton auto-map, garde
seulement ce qui reste vraiment dans `content-view.js`) et
`verify-iab-keyword-rules-ui.mjs` (teste désormais `DNA_VIEW_JS`, plus
`CONTENT_VIEW_JS` — 4 nouvelles vérifications ajoutées pour
`initIabAutoMapButton`, jamais testé isolément jusqu'ici). 134/134
scripts verts.

## 1.8.18
`channel_uuid` accepté sur **toute** l'API partenaire `/v1/api/*`,
pas seulement les routes admin (déjà fait en 1.8.14 pour
`content-iab-tags`) — Cédric : "je veux modifier l'api pour que cela
soit basé sur l'uuid, sa persistance est garantie." `channel_id`
reste pleinement fonctionnel et inchangé partout, notamment sur
`/channels/context` — le spec de l'Ad Server l'exige explicitement
comme paramètre, ce contrat n'est pas rouvert.

- **`resolveChannelId` déplacée** de `routes/content-iab-tags.js` vers
  `models/sources.js` — partagée entre les routes admin et l'API
  partenaire plutôt que dupliquée. Retourne désormais aussi un
  `errorCode` structuré (`MISSING_PARAM`/`UNKNOWN_UUID`/`KV_UNAVAILABLE`)
  en plus du message, pour que chaque appelant puisse choisir le bon
  statut HTTP sans parser le texte de l'erreur.
- **`toPublicChannel`** (`GET /channels`) expose désormais
  `channel_uuid` pour chaque chaîne, en plus de `channel_id` — c'est
  la seule façon pour un partenaire de découvrir l'UUID d'une chaîne
  en premier lieu.
- **Les 7 autres handlers** (`programs`, `refresh`, `quality`,
  `heatmap`, `ad-load`, `ad-fill-rate`, `context`) acceptent désormais
  `channel_id` OU `channel_uuid` (query pour les `GET`, corps JSON
  pour `refresh`), résolu server-side avant toute requête D1.
- **`/channels/context` — distinction 404 vs 400 précise** : un
  `channel_uuid` inconnu renvoie un vrai `404 CHANNEL_NOT_FOUND` (même
  statut qu'un `channel_id` inconnu), tandis qu'aucun des deux
  identifiants fourni reste un `400 INVALID_RANGE` — grâce au nouvel
  `errorCode` structuré de `resolveChannelId`.
- **Doc régénérée** (`lib/api-docs.js`, OpenAPI, HTML, Postman
  partenaire) — `channel_id` n'est plus listé comme strictement
  requis (`channel_uuid` peut le remplacer), `channel_uuid` apparaît
  comme paramètre à part entière sur chaque endpoint concerné.
- **Document déjà envoyé à l'équipe Ad Server mis à jour** (hors
  dépôt, livré séparément) pour signaler la nouvelle option.

18 nouvelles vérifications réparties sur 3 fichiers de test existants
(`verify-v1-api-routes.mjs`, `verify-v1-api-widgets.mjs`,
`verify-v1-api-channel-context.mjs`), plus correction d'un commentaire
de test devenu trompeur ("l'id interne ne doit jamais apparaître" —
vrai seulement pour le nom de champ `id`, pas sa valeur, exposée
délibérément sous `channel_uuid`). 134/134 scripts verts.

## 1.8.17
Outil de règles mots-clés pour compléter le mapping IAB — Cédric,
après avoir écarté l'IA pour cette étape (2026-08-25) : "pas de LLM à
ce stade. mais un outil pour compléter les tables de mapping." Fait
suite à la découverte que `programs.subtitle` (pas `description`,
toujours `null` pour ces titres) porte du vrai texte informatif ("50
ans de pédiatrie") pour des titres sans aucune catégorie éditoriale.

- **`migrations/0013_iab_keyword_rules.sql`** — nouvelle table
  `iab_keyword_rules`, gérable sans redéploiement (contrairement à
  `EDITORIAL_CATEGORY_TO_IAB`, un objet codé en dur dans
  `lib/iab-taxonomy.js`). Un mot-clé = un code IAB
  (`UNIQUE(keyword)`), mais un titre peut matcher plusieurs règles
  différentes à la fois.
- **`models/iab-keyword-rules.js`** — CRUD + `matchKeywordRules`, une
  fonction pure : correspondance sous-chaîne insensible à la casse,
  volontairement simple (pas de regex, pas de limite de mot) pour
  rester lisible par quelqu'un qui n'écrit pas de code.
- **`runAutoMapForChannel` étendu** (`models/content-iab-tags.js`) —
  ordre de priorité strict : la catégorie éditoriale reste toujours
  essayée en premier (vocabulaire structuré, plus fiable par
  construction) ; les règles mots-clés ne sont consultées **que si**
  elle n'a rien donné, jamais en plus d'un match déjà réussi — un
  titre déjà résolu par sa catégorie ne récupère jamais un tag
  supplémentaire depuis son propre sous-titre. Résultat enrichi de
  `mapped_by_category`/`mapped_by_keyword` pour voir la vraie
  répartition, plutôt qu'un seul total agrégé.
  `listDistinctTitlesWithCategories` étendue pour exposer `subtitle`
  (stable par titre exact, pas besoin de logique "dominante" comme
  pour `category` — chaque diffusion archivée type Ina 70 porte déjà
  la date dans son propre titre).
- **Routes admin** (`routes/iab-keyword-rules.js`, câblées dans
  `index.js`) : `GET/POST/DELETE /admin/iab-keyword-rules` —
  master-only, code IAB validé côté serveur contre le vrai catalogue
  (jamais fait confiance au client), doublon de mot-clé renvoyé en 409
  explicite.
- **UI** (onglet Programmes, `markup/tab-content.js` +
  `client/content-view.js`) — panneau repliable "Règles mots-clés"
  juste sous le bouton de mapping automatique existant : liste des
  règles avec suppression, formulaire d'ajout (mot-clé + sélecteur de
  catégorie). Cache chargé une seule fois à la première ouverture
  (règles globales, pas par chaîne — la table ne porte pas de
  `channel_id`), pas rechargé à chaque toggle. Message de statut après
  auto-map enrichi pour afficher combien de titres sont passés par le
  fallback mot-clé.

32 nouvelles vérifications réparties sur 5 fichiers
(`verify-iab-keyword-rules-model.mjs`, `verify-iab-keyword-rules-routes.mjs`,
`verify-iab-keyword-rules-ui.mjs`, plus extension de
`verify-content-iab-tags.mjs` et `verify-content-iab-tags-routes.mjs`
pour le fallback intégré). 134/134 scripts verts.

**Migration à appliquer avant que l'outil soit utilisable en
production** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0013_iab_keyword_rules.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0013_iab_keyword_rules.sql
```

## 1.8.16
Deux catégories manquantes ajoutées à `IAB_CATEGORIES`
(`lib/iab-taxonomy.js`, 45 → 47) : `Medical Health` (286) et
`Education` (132) — vraies catégories tier-1 de la taxonomie IAB 3.1
officielle, absentes de la sélection curatée initiale (construite sur
la base des catégories déjà vues sur d'autres chaînes, pas sur celles
d'Ina 70, une chaîne d'archives INA avec des sujets très différents).

Découvert en creusant la question de Cédric sur les mots-clés/
répartition thématique pour le mapping : `programs.description` est
`null` pour les titres sans catégorie, mais `programs.subtitle`
contient du vrai texte informatif ("L'insémination artificielle",
"50 ans de pédiatrie") — sans catégorie IAB correspondante disponible
jusqu'ici pour l'exploiter, quelle que soit la méthode utilisée pour
extraire un sujet depuis ce texte.

**Ne résout pas encore le mapping lui-même** — ces deux catégories
existent maintenant comme cibles valides, mais aucun mécanisme
n'extrait encore un sujet depuis `subtitle` (ni règles de mots-clés,
ni classification par IA) — reste une vraie décision à trancher avec
Cédric avant de construire l'un ou l'autre.

## 1.8.15
`'news magazine' → Politics (386)` ajouté à `EDITORIAL_CATEGORY_TO_IAB`
(`lib/iab-taxonomy.js`) — vraie catégorie vue sur un premier lot réel
d'Ina 70 (`À bout portant : Alain Barrière`).

En creusant les 46 titres "sans catégorie reconnue" rapportés par
Cédric, découverte utile pour la suite : **45 des 46 avaient en
réalité un `categories: []` totalement vide** dans le flux source, pas
une catégorie inconnue de la table de correspondance — rien à mapper
pour eux, le mapping automatique fonctionnait déjà correctement. Un
seul avait une vraie catégorie exploitable ("News Magazine"), ajoutée
ici.

Repéré au passage, à vérifier : plusieurs diffusions d'"Apostrophes"
(l'émission littéraire de Bernard Pivot) sont taguées "Music" (338) —
probablement une catégorie brute "Musique"/"Spectacle vivant" côté
métadonnées INA pour ces lignes précises, pas un bug du mapping, mais
pas confirmé sans voir la catégorie brute exacte.

## 1.8.14
`channel_uuid` accepté comme alternative à `channel_id` sur les routes
admin `/admin/content-iab-tags/*` — signalé directement par Cédric en
appelant ces routes à la main : "c'est pour cela que je ne veux pas
utiliser channel_id, c'est trop pauvre alors qu'on a un uuid fiable".
Confirmé au passage par un vrai échec en conditions réelles : un appel
avec `channel_id=INA_70` (underscore, mal encodé) contre le vrai
identifiant `"Ina 70"` (espace) — silencieusement vide, pas d'erreur,
juste des résultats vides déroutants.

- **`models/sources.js`** — nouvelle fonction `getSourceById(kv, id)`,
  lookup direct par l'id canonique de l'app (`channel_uuid`,
  `migrations/0007_channel_uuid.sql`), un seul `kv.get`, pas un
  `listSources()` complet suivi d'un `.find()`.
- **`routes/content-iab-tags.js`** — nouvelle fonction interne
  `resolveChannelIdParam`, appelée par les trois handlers (`GET`
  liste, `POST auto-map`, `POST set`) : accepte `channel_id` **ou**
  `channel_uuid` (query param pour `GET`, corps JSON pour les deux
  `POST`), résout systématiquement vers le vrai `channel_id` avant de
  toucher au stockage. `content_iab_tags` elle-même reste inchangée,
  toujours indexée sur `channel_id` en interne — seul le point d'appel
  accepte un identifiant plus fiable désormais.
- **Portée volontairement limitée aux routes admin** — les routes
  partenaires (`/v1/api/*`, y compris le nouvel endpoint
  `/channels/context` de 1.8.13) gardent `channel_id` comme unique
  paramètre, inchangé : c'est une exigence explicite du spec de l'Ad
  Server lui-même, pas un choix de ce projet à revisiter.
- Un `channel_uuid` inconnu renvoie une vraie erreur 400 explicite,
  jamais un résultat vide silencieux comme celui qui a révélé ce
  problème.
- Rétrocompatible : un appel avec `channel_id` seul continue de
  fonctionner exactement comme avant, aucun changement pour les
  intégrations existantes.

**Collection Postman mise à jour** (livrée hors dépôt, dans les
sorties de la session) — les trois requêtes utilisent désormais
`channel_uuid` comme variable principale.

7 nouvelles vérifications (`verify-content-iab-tags-routes.mjs`
étendu) — résolution réussie, uuid inconnu, aucun des deux identifiant
fourni, les trois routes (`GET`/deux `POST`), et confirmation explicite
de rétrocompatibilité avec `channel_id` seul. 131/131 scripts verts.

## 1.8.13
Réponse au spec `V7_EPG_DOCTOR_CONTEXT_ENDPOINT_SPEC.md` (équipe Ad
Server, 2026-08-25) : nouvel endpoint `GET /v1/api/channels/context`,
snapshot complet programmes + coupures + tags IAB pour préchargement
par le décision process de l'Ad Server. Quatre chantiers, deux
questions bloquantes du spec tranchées avec Cédric avant toute
implémentation (§10 — identité persistante des programmes/coupures ;
et une troisième trouvée en creusant, non anticipée par le spec —
conflit de version de taxonomie IAB).

**1. Identité persistante des coupures**
(`migrations/0011_ad_load_breaks_stable_id.sql`) — colonne `stable_id`
(UUID assigné une seule fois à l'insertion, jamais régénéré par un
ré-import du même `break_start`, via `COALESCE` dans l'upsert) et
`okast_break_id` (réservée — Cédric a confirmé qu'OKAST prévoit de
fournir un identifiant persistant par coupure dans ses exports mais ne
l'a pas encore livré ; toujours `null` aujourd'hui, prend
automatiquement le dessus sur `stable_id` dès qu'un import le
fournira, sans aucun changement de contrat pour l'endpoint).
Limitation honnêtement documentée : `stable_id` ne survit pas à une
vraie correction de `break_start` (seul un futur ID OKAST le pourra).

**2. Identité persistante des programmes**
(`migrations/0012_program_identities.sql`) — Cédric : "on construit un
identifiant interne (UUID + correspondance floue titre/horaire) sans
attendre". Nouvelle table `program_identities` (ne touche jamais au
comportement insert-only de `programs`, délibéré depuis
`migrations/0001` pour la détection de changements) + colonne
`programs.program_id`. Correspondance exacte par `uid` source quand
exploitable, sinon correspondance floue par titre + tolérance
horaire de 3h (`models/program-identities.js`, un premier passage non
calibré, documenté comme tel) — gère correctement les collisions
(deux candidats proches dans un même batch ne captent jamais la même
identité). Câblée dans `runCheckAndPersist`
(`routes/doctor.js`) juste après `insertPrograms`, donc couverte
automatiquement par tous les points d'entrée existants (cron, MCP,
route REST `channels/refresh`) sans câblage supplémentaire.

**3. Migration taxonomie IAB 2.2 → 3.1**
(`lib/iab-taxonomy.js`) — Cédric : "Migrer vers 3.1". Le spec de l'Ad
Server demande la version 3.1 (`cattax: 9`) ; l'implémentation livrée
la semaine dernière (1.8.12) utilisait 2.2. Vrais fichiers récupérés
directement depuis le dépôt officiel IAB Tech Lab
(`InteractiveAdvertisingBureau/Taxonomies`), pas inventés — 45
catégories curatées (dont deux vrais ajouts utiles : "Talk Show", un
match précis qui n'existait pas en 2.2, et "Thriller", nouveau en
3.1). `cattax: 9` repris tel quel du spec de l'Ad Server et documenté
explicitement comme non vérifiable indépendamment — il n'existe pas
de valeur `cattax` universelle unique (confirmé : Google Ad Manager a
sa propre numérotation, `TAXONOMY_IAB_CONTENT_3_0 = 5`, sans rapport
avec la convention d'un autre système) ; l'Ad Server étant le
consommateur réel de cette valeur, sa propre spec fait autorité.
Point d'attention réel : les tags déjà stockés en 2.2 (si Cédric en a
en production) ne sont **pas** convertis automatiquement — ils
resteront marqués `2.2` jusqu'à un nouveau passage du mapping
automatique (bouton déjà existant côté UI). Les tags **manuels** en
2.2 ne seront **jamais** écrasés par ce re-passage (protection déjà en
place) et devront être réajustés à la main avec de vrais codes 3.1.

**4. `GET /v1/api/channels/context`** (`routes/v1-api.js`) —
- Scope `channels:read`, plage max stricte de 7 jours (400
  `INVALID_RANGE` au-delà, pas seulement une recommandation malgré le
  libellé du §2 — le tableau d'erreurs du §7 la traite comme une vraie
  limite).
- 404 `CHANNEL_NOT_FOUND` si `channel_id` inconnu (même source de
  vérité — `listSources`/KV — que les autres routes partenaires).
- Snapshot avec chevauchement réel des bornes (`queryProgramsForContext`,
  `models/programs.js` ; `getAdLoadBreaksForContext`, `models/adload.js`)
  — un programme commencé avant `since` mais qui se termine après est
  inclus, idem pour les coupures.
- **Vrai bug trouvé et corrigé en cours de construction** : ma
  première version de `queryProgramsForContext` réutilisait le motif
  "plus récent par `(start_at, end_at)`" de la fonction existante
  `queryProgramsInRange` — mais ce motif laisserait un programme
  dépublié apparaître indéfiniment dans les snapshots (sa propre ligne
  resterait "la plus récente" pour son `(start_at, end_at)` même après
  disparition du flux source). Corrigé pour filtrer sur le vrai
  dernier `checked_at` de toute la chaîne — c'est ce qui rend vrai le
  critère d'acceptation §9.7 du spec ("une correction ou suppression
  de grille est observable au prochain snapshot"), testé
  explicitement.
- **Limitation connue, non résolue cette session** : le même problème
  existe pour les coupures — `ad_load_breaks` ne supprime jamais une
  ligne absente d'un ré-import (upsert pur). Plus difficile à corriger
  proprement que pour les programmes : un ré-import de coupures ne
  couvre pas nécessairement toujours la même fenêtre glissante complète
  d'un import à l'autre (contrairement à un check EPG), donc "absent
  du dernier import = supprimé" n'est pas une règle sûre sans savoir
  quelle plage cet import prétendait couvrir. Documenté explicitement,
  pas silencieusement laissé de côté.
- `program_id`/`break_id` liés par recherche à la volée (fenêtre
  temporelle du programme contenant le `break_start`) — jamais stocké,
  même logique que le croisement de taux de remplissage déjà existant.
- Tags IAB : `getContentIabTagsWithSourceForTitles` (nouvelle,
  `models/content-iab-tags.js`) — `source` interne (`auto`/`manual`)
  traduite vers le vocabulaire du spec (`epg_doctor_category_mapping`,
  pas `epg_doctor_ai` — c'est une table de règles déterministe, pas de
  l'IA, l'appeler "ai" aurait été trompeur). `confidence` toujours
  `null`, y compris pour le mapping automatique — pas de vrai score
  probabiliste à offrir, un chiffre inventé aurait été pire qu'un
  `null` honnête.
- `position` toujours `'unknown'` — aucun signal réel disponible pour
  distinguer preroll/midroll/postroll.
- ETag (hash SHA-256 du contenu réel, jamais de `generated_at`) +
  `If-None-Match` → 304, testé.
- Ajoutée à `API_ENDPOINTS` (`lib/api-docs.js`), confirmée présente
  dans l'OpenAPI/HTML/Postman générés.

**Pas construit cette session, hors du périmètre demandé par le
spec** : outil MCP miroir (le spec ne couvre que REST) ; détection de
`409 SNAPSHOT_NOT_READY` (aucun mécanisme de détection d'incohérence
n'existe) ; `429 RATE_LIMITED` (pas de rate limiting dans ce projet).

59 nouvelles vérifications réparties sur 4 fichiers de test
(`verify-ad-load-breaks-model.mjs` étendu, `verify-program-identities.mjs`,
`verify-program-identities-e2e.mjs`, `verify-v1-api-channel-context.mjs`),
utilisant systématiquement de vrais faux D1/KV complets plutôt que des
mocks superficiels. 131/131 scripts verts.

**Migrations à appliquer avant que cette fonctionnalité soit
opérationnelle en production** :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0012_program_identities.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0011_ad_load_breaks_stable_id.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0012_program_identities.sql
```

## 1.8.12
Tags IAB Content Taxonomy — Cédric : "les données EPG qui
caractérisent un programme, issues de EPG Doctor sont aujourd'hui
purement éditoriale. on doit pouvoir y associer des informations de
tag iab qui décrivent le programme afin d'améliorer le contexte passé
au décision process". Objectif : enrichir le contexte transmis au
vrai décision process de l'Ad Server (es-adserving) pour le ciblage
publicitaire contextuel.

**Découverte en démarrant ce travail** : le backend existait déjà
presque entièrement — construit par une autre session en parallèle,
jamais documenté dans ce changelog ni formellement livré. Audité
avant toute modification (rien dupliqué, rien cassé) :
- **Taxonomie** : IAB Content Taxonomy **2.2** (`lib/iab-taxonomy.js`)
  — choix déjà fait et documenté, pas 3.0 : plus pragmatique pour une
  vraie intégration Ad Server, VAST/OpenRTB (`content.cat`) utilisant
  encore majoritairement les codes courts type `IAB1-6`, pas les GUID
  de la 3.0. Sous-ensemble pratique couvrant les catégories
  éditoriales réellement vues dans les flux OKAST de Cédric — pas les
  ~400 catégories complètes.
- **Schéma** : `migrations/0010_content_iab_tags.sql` — par (channel_id,
  title), pas par diffusion individuelle, conforme à la décision de
  Cédric ("un programme récurrent garde toujours les mêmes tags").
- **Modèle** : `models/content-iab-tags.js` — mapping automatique
  depuis la catégorie éditoriale dominante d'un titre, avec protection
  stricte contre l'écrasement d'un ajustement manuel déjà fait
  (`source: 'auto' | 'manual'`).
- **Routes admin** : `GET/POST /admin/content-iab-tags/*`
  (`routes/content-iab-tags.js`), déjà câblées dans `index.js`,
  master-only.
- **Exposition API** : `/v1/api/channels/programs` et l'outil MCP
  `get_channel_programs` enrichissent déjà chaque programme d'un champ
  `iab_tags` derrière le scope dédié `content:read` — jamais un gate
  sur l'accès aux programmes eux-mêmes, un scope purement additif.

**La vraie lacune trouvée et comblée cette session** : aucune
interface n'existait pour utiliser tout ça — seulement accessible via
curl. Ajoutée dans l'onglet "Programmes" (Content Intelligence, déjà
organisé par titre) :
- Un bloc "Tags IAB" dans le détail de chaque titre — tags actuels
  avec leur source (auto/manuel), sélecteur pour ajuster manuellement,
  bouton "Enregistrer" (`POST /admin/content-iab-tags/set`).
- Un bouton "Lancer le mapping IAB automatique" pour toute la chaîne,
  avec un résumé réel (mappés / déjà ajustés manuellement, conservés /
  sans catégorie reconnue).
- Un seul appel réseau par chaîne (pas par titre) — la réponse de
  `GET /admin/content-iab-tags` porte déjà tous les titres tagués/non
  tagués et le catalogue de catégories IAB en un seul appel, mis en
  cache côté client.
- Master-only de bout en bout, cohérent avec le gate déjà en place
  côté serveur.

**Doc API partenaire complétée** : l'entrée `/channels/programs` du
catalogue `API_ENDPOINTS` ne mentionnait ni le scope `content:read`
ni le champ `iab_tags` enrichi — corrigé (description + exemple de
réponse), se répercute dans l'OpenAPI/HTML/Postman générés.

**Deux fichiers de test existants réparés** (une exception, pas un
échec d'assertion) : `IS_MASTER` n'était pas défini dans leurs stubs,
puisque `content-view.js` ne l'utilisait pas avant cette session.

21 nouvelles vérifications (`verify-content-iab-tags-ui.mjs`) —
chargement du cache, rendu par titre, sauvegarde manuelle (corps de
requête réel, pas simulé), bouton de mapping automatique via le vrai
chemin `refreshContentTab`, gating master-only. 128/128 scripts verts.

**Vraie omission trouvée et corrigée** : `migrations/0010_content_iab_tags.sql`
n'apparaissait dans aucune des listes de commandes `wrangler d1 execute`
du README — ni la liste "master" en fin de fichier, ni un rappel local.
Si cette migration n'a jamais été appliquée en production, la
fonctionnalité entière (mapping auto, sauvegarde manuelle, enrichissement
API) échouera silencieusement dès le premier vrai usage :
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0010_content_iab_tags.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0010_content_iab_tags.sql
```

## 1.8.11
Navigation temporelle sur le graphique de tendance "Ad Load Profile" —
signalé par capture d'écran : avec des coupures détaillées importées
sur plusieurs semaines (18 jours dans l'exemple, 432 points horaires),
le graphique compressait tout dans une seule vue statique illisible,
sans aucun moyen de naviguer.

**Fenêtrage purement côté client** — la série complète est déjà
entièrement chargée (`buildAdLoadResponsePayload`, aucune pagination
serveur pour ces données), donc naviguer ne demande aucun nouvel
appel réseau : une fenêtre glissante affiche une portion de la série
déjà en mémoire, comme `timeline.js` le fait déjà pour l'historique
de programmes.

- **Vue horaire** : une semaine (168 points) à la fois, avec
  ← Semaine / Semaine → — même granularité que tous les autres
  widgets navigables de l'app (EPG × charge publicitaire, heatmap
  horaire).
- **Vue quotidienne** : jamais de fenêtrage — bien moins de points à
  cette granularité (un par jour, pas par heure), le signalement de
  Cédric portait spécifiquement sur la vue horaire.
- Par défaut, la fenêtre la plus **récente** (bouton "Semaine →"
  désactivé au démarrage) — même convention "aujourd'hui d'abord" que
  le reste de l'app.
- Un nouvel import/rechargement réinitialise la fenêtre à la période
  la plus récente (détecté par référence d'objet — un nouveau fetch
  produit toujours un nouveau tableau) ; un simple clic sur les
  boutons de navigation garde la position, ne repart jamais de zéro.

**`adload-view.js`** — `adLoadTrendSectionHtml`/`initAdLoadTrendNav`
(nouvelles), `adLoadTrendChart` elle-même inchangée (fonction de
rendu pure sur une sous-série déjà découpée) — aucune régression sur
les tests existants qui l'appellent directement.

16 nouvelles vérifications (`verify-adload-trend-nav.mjs`), dont le
cycle complet de navigation par clic (recul jusqu'au début réel de la
série, désactivation correcte du bouton, retour en avant) avec un
faux DOM. 124/124 scripts verts.

## 1.8.10
Refonte terminologique complète de l'onglet Ads — Cédric : "sachant
que nous avons juste la durée des adbreak pas leur avails [...] il
faut revoir cette page ads et ses outils". Suite directe de la
découverte en 1.8.9 : l'outil de scheduling ne connaît jamais le
nombre d'avails (emplacements publicitaires individuels) à
l'intérieur d'une coupure, seulement sa durée fixe. L'app a toujours
traité "coupure" et "avail" comme des synonymes interchangeables dans
ses libellés — signe révélateur trouvé dans le code lui-même : les
tooltips disaient déjà "coupures programmées" pendant que les
libellés juste à côté disaient "Avails".

**Audit complet mené avant toute modification** — ce qui reste
entièrement fiable (aucun changement de logique) :
- **Taux de remplissage Ad Server** (heatmap FILLED/NOT_FILLED/
  NO_REQUEST) — déjà basé sur un compte de coupures
  (`classifyBreakFillState`, `total_breaks`), jamais sur un compte
  d'avails
- **Charge (%)** — dérivée de la durée réelle des coupures
- **Durée moyenne d'une coupure** — déjà correctement nommée
- **Inventaire potentiel de spots** — basé sur la durée totale de
  coupures ÷ longueur de spot choisie, jamais sur un compte d'avails

**Ce qui était trompeur, corrigé** (libellés et tooltips affichés à
l'écran uniquement — **aucun changement de nom de champ de données
ni d'API**, pour ne pas casser la doc OpenAPI déjà livrée) :
- KPI "Avails / jour" → "Coupures / jour", "Avails / heure" →
  "Coupures / heure"
- Légende et tooltips du graphique de tendance ("avails / heure" →
  "coupures / heure", tooltip du point survolé)
- Insight automatique sur l'évolution de la charge dans le temps
- Insight "Politique de durée d'avail fixe" → "...de coupure fixe"
- En-tête de colonne du tableau "EPG × charge publicitaire"
- Tooltips de l'inventaire de spots et de la heatmap horaire
- Sous-titre et infoIcon de la carte "Ad Load Profile"
- Panneau "Exposition publicitaire" du Content tab (avec correction
  d'accord de genre au passage : "coupures programmées", pas
  "programmés")
- **`timeline.js`** — un vrai repli trompeur retiré : le tooltip
  d'une coupure sur la frise affichait toujours "1 avail" (repli
  `|| 1`) même quand ce nombre n'était en réalité jamais connu ; ne
  s'affiche désormais que quand l'information est réellement
  disponible, même motif que le panneau de détail juste en dessous
  qui le faisait déjà correctement.

3 fichiers de test mis à jour pour refléter les nouveaux libellés
(`verify-adload-hourly-trend-chart.mjs`, `verify-adload-trend-chart.mjs`,
`verify-adload-insights.mjs`). 123/123 scripts verts.

## 1.8.9
Vrai bug corrigé, signalé par Cédric sur un vrai fichier Ina 70 :
l'import unifié refusait le nouveau format réel OKAST (1.8.8) avec
"Aucune ligne exploitable dans ce fichier", alors même que le parseur
lui-même le gérait parfaitement.

**Cause exacte** : `detectAdLoadCsvFormat()` (`lib/adload.js`) —
l'aiguillage au niveau de l'import unifié qui décide vers quel
parseur router un fichier — est une fonction **séparée** de la
détection de format que j'ai ajoutée à l'intérieur de
`parseAdLoadBreaksCsv()` en 1.8.8. Cette dernière reconnaît bien les
deux formats (l'ancien `break_start`/`break_duration_s`, et le vrai
format OKAST `adbreak_name`/`start_time`/`duration_s`), mais
`detectAdLoadCsvFormat()` n'avait jamais été mise à jour en
conséquence — elle ne cherchait toujours que `break_start` comme
signal "coupures". Un vrai fichier OKAST, qui a une colonne `date`
mais jamais `break_start`, était donc aiguillé vers le parseur
**quotidien** au lieu du parseur "coupures", et échouait avec un
message n'ayant aucun rapport avec la vraie cause.

Erreur de ma part en 1.8.8 : j'avais testé `parseAdLoadBreaksCsv`
isolément (20 vérifications, toutes vertes) mais jamais le vrai
chemin d'import unifié de bout en bout
(`detectAdLoadCsvFormat` → aiguillage → parseur). Les deux fonctions
avaient chacune leur propre test, mais aucun ne couvrait leur
interaction réelle.

- **`lib/adload.js`** — `detectAdLoadCsvFormat()` reconnaît désormais
  aussi `start_time`/`duration_s` comme signal "coupures", en plus de
  `break_start`.
- **`scripts/verify-adload-breaks.mjs`** — 2 nouvelles vérifications
  ciblant précisément ce bug dans la fonction de détection elle-même.
- **`scripts/verify-adload-unified-import.mjs`** — 4 nouvelles
  vérifications faisant tourner le vrai fichier Ina 70 uploadé par
  Cédric (2617 coupures) à travers la vraie route d'import unifiée en
  entier, pas seulement ses briques individuelles — exactement la
  requête qui échouait avant ce correctif.
- **`fixtures/ad_break_scte_report-real-ina70-2026-08-01-2026-08-25.csv`**
  (nouveau) — le vrai fichier de Cédric, copié comme fixture de
  référence permanente.

123/123 scripts verts.

## 1.8.8
Premier vrai export du système de scheduling OKAST reçu et intégré
(`ad_break_scte_report-2026-08-01-2026-08-23.csv`, 1508 coupures,
23 jours) — le format "coupures détaillées" était marqué provisoire
depuis 1.7.33 ("Expect to adjust... once a real OKAST break-level
file is seen"), c'est fait.

**Découverte structurelle importante**, confirmée directement par
Cédric : l'outil de scheduling ne connaît jamais le nombre d'avails
par coupure ("on n'a pas cette information dans l'outil de
scheduling, il crée des adbreaks d'une durée fixe, qui seront ensuite
remplis par l'adserver"). Le vrai format n'a donc pas de colonne
`adbreaks_number` du tout — à la place, une colonne `adbreak_name`
identifiant le gabarit de la coupure ("Ad break 1min", "Ad break -
interprogrammes"), avec `start_time` (heure seule) séparée de `date`
plutôt qu'un timestamp ISO unique. Un format structurellement
différent de celui déjà attendu par le parseur, pas une variante.

- **`lib/adload.js`** — `parseAdLoadBreaksCsv` détecte désormais
  automatiquement lequel des deux formats un fichier utilise, à partir
  de son en-tête (`break_start`/`break_duration_s` pour l'ancien
  format provisoire, conservé pour le fixture synthétique existant ;
  `adbreak_name`/`start_time`/`duration_s` pour le vrai format OKAST).
  `avails_number` reste toujours `null` pour le nouveau format — déjà
  un cas pleinement supporté depuis 1.7.33 (repli sur 1 avail implicite
  à l'agrégation), pas une nouveauté. `adbreak_name` est conservé comme
  `break_name`, une vraie donnée nouvelle que l'ancien format ne
  portait pas.
- **`migrations/0009_ad_load_breaks_name.sql`** (nouvelle) — colonne
  `break_name TEXT` nullable sur `ad_load_breaks`.
- **`models/adload.js`** — `upsertAdLoadBreaks`/`getAdLoadBreaksRange`/
  `getAllAdLoadBreaks` lisent et persistent `break_name` de bout en
  bout.
- **`fixtures/ad_break_scte_report-real-2026-08-01-2026-08-23.csv`**
  (nouveau) — le vrai fichier uploadé par Cédric, copié dans le projet
  comme fixture de référence pour les tests.

Un vrai bug trouvé et corrigé en écrivant les tests du modèle : un
faux D1 de test mutait et retournait le même objet `stmt` partagé à
chaque appel de `bind()` au lieu d'en créer un nouveau par fermeture —
invisible pour un appel `bind()` unique par requête, mais silencieux
et faux dès qu'un même `stmt` préparé est réutilisé pour plusieurs
lignes d'un même batch (exactement ce que fait `upsertAdLoadBreaks`).

Deux fichiers de test existants mis à jour (leur faux D1 ne
correspondait plus à la vraie requête SQL étendue avec `break_name`),
deux nouveaux fichiers créés
(`verify-adload-breaks-real-format.mjs` — 20 vérifications sur le
vrai fichier et la détection de format ;
`verify-adload-breaks-model.mjs` — 8 vérifications directes du
modèle, lacune de couverture comblée au passage). 123/123 scripts
verts.

**À appliquer en production avant que les prochains imports de
coupures détaillées persistent correctement :**
```bash
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0009_ad_load_breaks_name.sql
wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --local --file=./migrations/0009_ad_load_breaks_name.sql
```

**Pas encore fait** : affichage de `break_name` dans l'interface (pas
demandé explicitement — seulement l'étude/intégration du fichier).

## 1.8.7
Côté es-epgdoctor de l'intégration OAuth partagée avec `es-shoppable-oauth`
(brief validé par la session qui maintient ce dépôt — voir
`brief-epgdoctor-oauth-integration.md`, mis à jour au fil de la
discussion). Objectif : permettre à Claude Desktop de se connecter à
`/mcp` via le flux "Connect" standard plutôt que de dépendre de la
fonctionnalité bêta "Request headers" d'Anthropic — sans jamais
modifier `es-shoppable-oauth` lui-même depuis cette session.

Reprend fidèlement le contrat déjà utilisé pour l'Ad Server
(`tokenMode: 'v3-jwt'`) : le serveur OAuth ne stocke jamais notre
token brut, vérifie notre clé une seule fois via service binding à
`/authorize`, puis émet un JWT ES256 court terme (15 min) que nous
vérifions **localement** — jamais d'appel réseau retour vers OAuth à
chaque requête `/mcp`, ce qui évite structurellement la boucle
Widget↔OAuth↔Widget (erreur Cloudflare 1042) rencontrée lors de la
fusion `es-shoppable-mcp` → `es-shoppable-widget`.

- **`lib/oauth-jwt.js`** (nouveau) — vérification ES256 locale,
  symétrique à `signJwt` côté serveur OAuth. Deux fonctions :
  `verifyInternalAssertion` (l'assertion signée de 30s accompagnant
  chaque appel `resolve`/`status`, TTL + `purpose` + `iss`/`aud`/`sub`
  vérifiés) et `verifyAccessJwt` (le JWT `at+jwt` présenté sur
  `/mcp`). Testé avec de vraies paires de clés ES256 générées et de
  vraies signatures — y compris les cas d'attaque : signature
  altérée, mauvaise audience, token expiré, token forgé avec une
  clé différente.
- **`routes/oauth-mcp-adapter.js`** (nouveau) — les deux endpoints
  internes que le serveur OAuth appellera via service binding, jamais
  publiquement : `POST /internal/oauth/mcp/resolve` (résout notre
  token `epgd_api_...` porté en Bearer, exige le mode `mcp`) et
  `POST /internal/oauth/mcp/status` (même chose par `credential_id`,
  sans jamais revoir le token brut). Une clé révoquée depuis l'onglet
  "API & MCP" cesse de fonctionner dès le prochain appel `status`, pas
  seulement à l'expiration du JWT en cours.
- **`lib/mcp-auth.js`** (nouveau) — résolution à double mode pour
  `/mcp` uniquement (`resolveMcpAuth`) : accepte soit notre token brut
  existant (inchangé, délègue à `resolveApiKeyAuth`), soit un JWT
  signé par OAuth (vérifié localement, puis reconfirmé en interne par
  `credential_id` — le scope effectif est l'intersection entre ce que
  le JWT accorde et ce que la clé possède réellement, jamais une
  confiance aveugle dans les claims du JWT). `/v1/api/*` continue
  d'utiliser `resolveApiKeyAuth` directement, sans aucun changement.
- **`models/api-keys.js`** — nouvelle fonction `getApiKeyById`,
  nécessaire pour résoudre une clé par son identifiant interne plutôt
  que par le token brut (jamais renvoie `tokenHash`, même convention
  que `listApiKeys`).
- **`GET /.well-known/oauth-protected-resource`** (RFC 9728) — annonce
  le serveur OAuth partagé comme `authorization_servers`, pour que
  Claude Desktop découvre automatiquement le flux au lieu de demander
  un Bearer token manuel. Publique, dégrade proprement en 503 si les
  variables d'environnement OAuth ne sont pas encore configurées.
- **`wrangler.toml`** — nouvelles variables `MCP_RESOURCE_URL`,
  `OAUTH_ISSUER_URL` (publiques, à confirmer côté Cédric — l'URL du
  Worker OAuth utilisée ici est une supposition basée sur le nom du
  dépôt, jamais vérifiée directement) ; `OAUTH_SIGNING_PUBLIC_JWK`
  documentée comme secret à définir une fois la clé publique
  disponible côté serveur OAuth.

43 nouvelles vérifications réparties sur 4 nouveaux fichiers de test
(`verify-oauth-jwt.mjs`, `verify-oauth-mcp-adapter.mjs`,
`verify-mcp-auth-dual-token.mjs`, `verify-oauth-integration-wiring.mjs`),
utilisant à chaque fois de vraies clés ES256 générées et de vraies
signatures plutôt que des objets simulés. 121/121 scripts verts.

**Ne fonctionne pas encore de bout en bout** — ce build attend que le
côté `es-shoppable-oauth` (nouvelle entrée `kind: 'epgdoctor'`, service
binding, variable `EPGDOCTOR_MCP_RESOURCE`) soit déployé par l'autre
session, et que la vraie clé publique JWK du serveur OAuth soit
récupérée et posée comme secret ici.

## 1.8.6
Barre d'onglets responsive cassée — signalé par Cédric ("la barre de
menu est très longue maintenant, le responsive ne s'applique pas").
Avec 6 onglets désormais (Check, Analyse, Programmes, Ads, Users,
API & MCP, ce dernier ajouté en 1.8.0), `.tabs` n'avait jamais eu de
règle responsive du tout — `display:flex` sans `flex-wrap` ni
`overflow-x`, débordant sur tout écran étroit.

- **`styles.js`** — nouvelle media query à 760px (même seuil que
  `.two-col`, déjà établi ailleurs dans l'app) : la barre devient une
  bande scrollable horizontalement plutôt qu'un retour à la ligne
  désordonné sur plusieurs rangées — même motif qu'une barre
  d'onglets d'app native. `.tab` gagne aussi `flex-shrink:0` (même
  hors media query) pour ne jamais se faire écraser illisiblement
  avant que le scroll ne prenne le relais.
- **Piège de cascade CSS évité explicitement** : une media query
  ciblant un sélecteur déjà défini ailleurs doit être placée *après*
  cette définition de base dans le fichier — sinon la règle de base
  (de même spécificité, arrivant plus tard dans le fichier) l'emporte
  silencieusement, même quand la condition de la media query est
  vraie. Vérifié par test, pas seulement par relecture visuelle.
- **`scripts/verify-responsive-tabs.mjs`** (nouveau) — 9
  vérifications, dont l'ordre réel des règles dans le fichier généré.

117/117 scripts verts.

## 1.8.5
Confirmation demandée par Cédric : l'onglet "API & MCP" doit rester
réservé aux admins. Vérification menée sur le code réellement
déployé — déjà correct des deux côtés, mais sans jamais avoir eu de
test dédié pour le garantir.

**Ce qui a été vérifié, pas modifié** : le bouton d'onglet est déjà
caché par défaut dans le markup statique (classe `hidden`) et
révélé uniquement si `IS_MASTER` est vrai (`client/auth.js`), exacte
même logique que l'onglet "Users" existant. Côté serveur, les routes
`/admin/api-keys/*` derrière cet onglet vérifient déjà
`!auth.isMaster` et renvoient `403` sinon — même convention que
`/admin/users`, `/admin/db-stats`, `/admin/cron-log`. Aucune faille
trouvée sur le comportement réel.

**Ce qui manquait réellement** : aucun test ne couvrait ce
comportement — ni pour l'onglet "API & MCP", ni même pour l'onglet
"Users" existant. Une régression silencieuse aurait pu passer
inaperçue.

- **`scripts/verify-admin-tabs-visibility.mjs`** (nouveau) — fait
  tourner la vraie fonction `enterWithKey()` (`client/auth.js`) avec
  une session master et une session utilisateur ordinaire, confirme
  que les deux onglets admin restent cachés pour un compte
  restreint (y compris un lecteur avec `canAddChannels:false`, pour
  s'assurer qu'aucune autre permission ne révèle ces onglets par
  erreur), et vérifie statiquement que `/admin/api-keys/*` reste
  gaté côté serveur — la visibilité de l'onglet seule ne serait
  qu'esthétique sans cette protection en dessous.

8 nouvelles vérifications. 116/116 scripts verts.

## 1.8.4
Carte "API Reference" (onglet API & MCP) reconstruite pour reprendre
fidèlement l'écran de référence d'es-adserving — capture d'écran
fournie par Cédric. Au passage, deux vrais manques comblés : le lien
vers le fichier d'environnement Postman (jusqu'ici seule la
collection était accessible) et un encart dédié au point d'accès MCP.

- **`GET /v1/api/postman-environment.json`** (nouvelle route,
  publique comme les trois autres routes de doc) — sert
  `buildPostmanExports(...).environment` en direct à chaque requête,
  même convention que `openapi.json`/`docs`/`postman.json` déjà en
  place : jamais un fichier généré à l'avance, toujours la version
  réellement déployée.
- **Trois encarts "URL copiable"** (Base URL, OpenAPI 3.0, Point
  d'accès MCP) — chacun avec une boîte de code et un vrai bouton
  "Copier" (délégation d'événement générique sur
  `[data-copy-target]`, `navigator.clipboard.writeText`, feedback
  visuel "Copié ✓" pendant 1,5s). L'encart MCP est entièrement
  nouveau — jusqu'ici l'endpoint `/mcp` n'était mentionné qu'en texte
  brut dans une infobulle, sans moyen de le copier.
- **Bloc "Deux formats de documentation"** et **bloc "Postman"**
  reconstruits sur le même modèle que la référence — le second
  propose désormais deux téléchargements (`download=` réel, pas
  juste un lien qui ouvre le JSON dans un nouvel onglet) : collection
  **et** environnement, plutôt qu'un seul lien vers la collection
  comme avant.
- **`styles.js`** — nouvelles classes `.api-ref-grid`/`.api-ref-box`/
  `.api-ref-code`/`.api-ref-section`, réutilisant `.btn.btn-ghost`
  déjà existant pour les boutons "pilule" (aucun nouveau style de
  bouton à maintenir).

10 nouvelles vérifications (`verify-api-keys-admin-ui.mjs`, étendu
plutôt que dupliqué) — dont la copie réelle du texte affiché (pas un
texte fictif), et la confirmation que chaque encart copie bien sa
propre URL distincte (l'encart MCP ne copie jamais accidentellement
le texte de l'encart Base URL). 115/115 scripts verts.

## 1.8.3
Le vrai serveur MCP pour es-epgdoctor — ça faisait bien partie de la
demande initiale ("on posera ensuite, par dessus un serveur MCP"),
pas une option facultative repoussée indéfiniment. Complète le
système de gestion des accès dissocié REST/MCP annoncé dès 1.7.41.

**Architecture** : contrairement à `es-shoppable-mcp` (un Worker
séparé d'`es-shoppable-widget`, relié par service binding pour éviter
l'erreur Cloudflare 1042), le serveur MCP d'es-epgdoctor vit dans le
**même Worker** que le reste de l'application. Aucun appel réseau
entre Workers n'est nécessaire ici — chaque outil MCP appelle
directement les mêmes fonctions internes que les routes REST
appellent déjà, donc aucun risque d'erreur 1042 à éviter du tout.

- **`lib/mcp-server.js`** (nouveau) — implémentation JSON-RPC 2.0
  complète : `initialize`, `notifications/initialized`, `tools/list`,
  `tools/call`. Transport Streamable HTTP délibérément non-streamé
  (toujours une réponse JSON unique, jamais de SSE) — le plus simple
  qui reste conforme au protocole pour un client qui POST et lit une
  réponse JSON (couvre Claude Desktop et la plupart des clients CLI
  via `mcp-remote`).
- **7 outils MCP**, miroir exact des 7 endpoints REST déjà en place
  (`list_channels`, `get_channel_programs`, `refresh_channel`,
  `get_channel_quality`, `get_channel_heatmap`, `get_channel_ad_load`,
  `get_channel_ad_fill_rate`) — chacun réutilise directement la même
  fonction sous-jacente que sa route REST équivalente, aucune logique
  dupliquée. `tools/list` n'est jamais filtrée par les scopes de
  l'appelant (un client doit voir le catalogue complet pour savoir ce
  qu'il pourrait demander) — la vérification de scope se fait
  uniquement à `tools/call`.
- **`POST /mcp`** — réservée, comme `/v1/api/*`, à une résolution
  d'auth qui précède toute autre logique. Réutilise **le même système
  de clés** que REST (`models/api-keys.js`), mais vérifie
  spécifiquement `accessModes.includes('mcp')` — pas `'api'`. C'est
  le vrai sens de "dissocié" demandé depuis le début : une clé avec
  absolument tous les scopes mais sans le mode `mcp` est refusée sur
  chacun des 7 outils, et réciproquement une clé `mcp`-only reste
  refusée sur `/v1/api/*`. Vérifié explicitement et exhaustivement
  par test, outil par outil.
- **`hasScope()`** (`models/api-keys.js`) généralisée avec un
  paramètre `mode` (`'api'` par défaut, rétrocompatible avec tous les
  appels REST existants) — c'est le point d'application réel de la
  dissociation, partagé entre les deux protocoles plutôt que
  dupliqué.
- **`KNOWN_ACCESS_MODES`** étend enfin à `['api', 'mcp']` — le mode
  `mcp` n'existait dans le catalogue que depuis 1.8.0, mais restait
  inutilisable (aucun consommateur réel). C'est fait.
- **Audit unifié** — chaque appel `/mcp` est journalisé avec
  `access_channel: 'mcp'` (la colonne était prête depuis 1.7.41, sans
  trafic réel pour la peupler jusqu'ici). Le nom de l'outil appelé est
  intégré à l'`endpoint` journalisé (`/mcp:tools/call:refresh_channel`),
  sinon chaque ligne d'audit MCP se lirait juste "/mcp" sans moyen de
  distinguer un outil d'un autre.
- **Interface** — la case "MCP (bientôt)" de l'onglet "API & MCP" est
  désormais réellement activable (plus de `disabled`), le formulaire
  de création collecte et envoie vraiment le mode choisi (avant :
  `access_modes: ['api']` codé en dur, quel que soit l'état de la
  case). Une clé peut être créée avec les deux modes à la fois. La
  carte "API Reference" documente maintenant aussi l'endpoint `/mcp`.

33 nouvelles vérifications au total réparties sur 2 nouveaux fichiers
de test (`verify-mcp-server.mjs`, `verify-mcp-wiring.mjs`), plus
l'extension de `verify-api-keys-admin-ui.mjs` avec deux tests de
soumission réelle du formulaire (mode MCP seul, puis les deux modes
ensemble) — la vérification la plus stricte confirmant qu'une clé
avec tous les scopes accordés est explicitement refusée sur les 7
outils si elle n'a que le mode `api`. 115/115 scripts verts.

## 1.8.2
Reprise des tests Ad Server — Cédric voulait valider qu'une liste de
coupures publicitaires attachées à une chaîne et ses programmes ait
bien été traitée par l'Ad Server, avec une réponse (positive ou pas).
Choix tranchés pragmatiquement faute de réponse claire : un script de
validation (pas une fonctionnalité UI) et des données 100% fictives
(aucun appel réseau réel).

**`scripts/verify-ad-fillrate-full-pipeline.mjs`** (nouveau) —
réutilise le fixture réel déjà généré (`fixtures/ad-load-breaks-sample.csv`,
850 coupures programmées du 10 au 23 août), synthétise une grille de
programmes EPG correspondante (créneaux de 30 min, pool de 5 titres
tournants), et synthétise des décisions Ad Server dans un mélange
délibérément réaliste (60% FILLED, 20% NOT_FILLED, 20% NO_REQUEST —
aucune décision du tout). Fait ensuite tourner la **vraie logique de
production** (`classifyBreakFillState`/`buildAdFillRateHeatmap`,
`lib/adload.js`) — les mêmes fonctions que la route interne
`/channel-ad-fill-heatmap` et l'endpoint partenaire
`GET /v1/api/channels/ad-fill-rate` appellent toutes les deux — plutôt
que de réimplémenter une logique de test séparée.

10 vérifications, dont la plus stricte : **les 850 coupures
classifient exactement comme synthétisé**, pas seulement sur un
échantillon choisi à la main. Répartition réelle obtenue :
510 FILLED · 170 NOT_FILLED · 170 NO_REQUEST — conforme au mélange
voulu. Produit aussi un vrai rapport lisible en console (échantillon
des 10 premières coupures avec leur programme associé, attendu vs
réel, concordance) — pas seulement des assertions booléennes,
puisque le but explicite était de "valider", pas juste de vérifier
que rien ne plante.

113/113 scripts verts.

## 1.8.1
Formulaire de création de clé API cassé — signalé par capture d'écran
: le bouton "+ Créer" chevauchait visuellement les cases à cocher des
scopes au lieu de passer à la ligne suivante.

**Vraie cause, deux problèmes combinés** : le formulaire (Nom / Mode
d'accès / Scopes / bouton) était entassé dans un seul `.row-inline`,
dont la règle `.row-inline .field { flex:1; min-width:220px; }`
laissait le champ Scopes (large, avec 4 cases à cocher en ligne) se
rétrécir sous sa largeur de contenu réelle plutôt que forcer un
passage à la ligne — et `.api-key-scopes-row` (le conteneur des cases
à cocher elles-mêmes) n'avait pas son propre `flex-wrap`, donc son
contenu débordait de son conteneur rétréci au lieu de s'y adapter.

- **`markup/tab-api-mcp.js`** — formulaire restructuré en empilement
  vertical simple (chaque champ sur sa propre ligne, bouton en
  dessous) plutôt que dans un `.row-inline` partagé avec le bouton de
  soumission — motif conçu pour des champs courts côte à côte, pas
  pour un bloc large de cases à cocher.
- **`styles.js`** — `.api-key-scopes-row` a maintenant son propre
  `flex-wrap:wrap`, indépendamment de la correction de structure
  ci-dessus, pour que ce conteneur reste robuste même réutilisé
  ailleurs dans un contexte plus étroit.
- 2 nouvelles vérifications structurelles
  (`verify-api-keys-admin-ui.mjs`) ciblant précisément cette classe
  de bug : le formulaire de création ne partage plus `.row-inline`
  avec le bouton de soumission, et `.api-key-scopes-row` porte bien
  `flex-wrap:wrap` dans le CSS livré. 112/112 scripts verts.

## 1.8.0
Passage explicite au minor 1.8, sur instruction de Cédric. Complète
le chantier API/MCP démarré en 1.7.41 : extension des scopes aux
autres widgets, documentation auto-générée, et — sur retour explicite
de Cédric ("la precedente iteration ressemblait peu aux ecrans de
gestion demandés") — un vrai menu de navigation dédié plutôt que des
cartes dans l'onglet Users existant.

**Extension des scopes/endpoints** — 4 nouveaux endpoints, chacun
réutilisant les fonctions déjà construites pour les routes internes,
sans dupliquer la moindre logique métier :
- `GET /v1/api/channels/quality` (`quality:read`) — ADN
  (`buildDna`, exactement comme `/channel-dna`)
- `GET /v1/api/channels/heatmap` (`quality:read`) — vue hebdomadaire
  (`buildHeatmap`, exactement comme `/channel-heatmap`)
- `GET /v1/api/channels/ad-load` (`ad-load:read`) — stats Ad Load
  (`buildAdLoadResponsePayload`, exporté depuis `routes/adload.js`
  spécifiquement pour cette réutilisation)
- `GET /v1/api/channels/ad-fill-rate` (`ad-load:read`) — taux de
  remplissage, même dégradation best-effort que la route interne

**Documentation auto-générée** (`lib/api-docs.js`) — une seule source
de vérité, le catalogue `API_ENDPOINTS` (7 endpoints), alimente à la
fois :
- La spec **OpenAPI 3.0** (`buildOpenApiSpec`)
- Une page **HTML autonome** (`buildApiDocsHtml`) — sans dépendance
  CDN, recherche intégrée, scope requis affiché par opération, même
  standard de qualité que la doc de référence d'es-adserving
- La **collection Postman** (`lib/postman-export.js`,
  `buildPostmanExports`) — générée **depuis la spec OpenAPI**, jamais
  écrite à la main, ne peut donc jamais dériver de la vraie surface
  de l'API

Trois scripts (`scripts/generate-openapi.mjs`,
`generate-api-docs.mjs`, `generate-postman.mjs`) écrivent les
artefacts committés (`openapi.json`, `api-docs.html`,
`postman_collection.json`, `postman_environment.json`) — mais les
trois routes de service (`GET /v1/api/openapi.json`,
`GET /v1/api/docs`, `GET /v1/api/postman.json`) appellent toujours
les fonctions **en direct** à chaque requête, jamais un fichier
statique généré à l'avance : elles reflètent systématiquement la
version réellement déployée. Les trois sont **publiques**, déclarées
avant la vérification de clé API — un partenaire potentiel doit
pouvoir lire la doc et récupérer la collection Postman avant même
d'avoir une clé.

**Menu "API & MCP" dédié** — un vrai onglet de navigation séparé
(`markup/tab-api-mcp.js`, `client/api-mcp.js`), distinct de l'onglet
"Users" existant. L'itération précédente gardait ce contenu comme des
cartes dans l'onglet Users — retour explicite de Cédric que ça ne
ressemblait pas assez aux écrans de référence d'es-adserving (son
propre onglet de navigation renommé "MCP & API"). Corrigé, plus deux
vraies améliorations :
- **Sélecteur de mode d'accès réel et visible** dans le formulaire de
  création — case "REST API" cochée par défaut, case "MCP (bientôt)"
  visiblement désactivée avec infobulle, plutôt que
  `access_modes: ['api']` codé en dur sans aucun contrôle à l'écran
- **Section "API Reference"** avec liens directs vers la doc HTML, la
  spec OpenAPI, et la collection Postman

Titre "MCP & REST API Access Audit" repris fidèlement de la
référence pour la vue d'audit.

Un fichier de test devenu obsolète (`verify-api-keys-admin-ui.mjs`)
entièrement réécrit pour cibler le nouvel onglet plutôt que l'ancien
emplacement. 42 nouvelles vérifications au total réparties sur 3
nouveaux fichiers de test
(`verify-v1-api-widgets.mjs`, `verify-api-docs.mjs`,
`verify-postman-export.mjs`, `verify-v1-api-docs-routes.mjs`).
112/112 scripts verts.

## 1.7.41
Première API REST partenaire (`/v1/api/*`), pour un accès externe
avec un serveur MCP prévu par-dessus plus tard — mécanisme de gestion
des clés recopié sur celui déjà éprouvé d'es-adserving (V6.3.8 →
V6.7.8), à l'échelle d'es-epgdoctor.

**Ce qui a été analysé** (via un export Postman/scripts de régression
d'es-adserving) : un compte porte une entitlement MCP optionnelle ;
des clés individuelles sous ce compte ont chacune leurs propres
`access_modes` (`mcp`/`api`) et leurs propres scopes nommés — les
scopes effectifs sont l'intersection clé×compte. MCP rejette les clés
API-only, REST rejette les clés MCP-only — la dissociation vit dans
des modes indépendants par clé, pas deux systèmes de stockage
séparés. Secrets hashés (SHA-256), jamais stockés en clair, affichés
une seule fois. Audit unifié MCP+REST, colonne `access_channel`,
rétention stricte 48h, jamais le header d'autorisation brut persisté.

**Backend** :
- **`models/api-keys.js`** — système de clés partenaire, namespace KV
  totalement distinct des tokens utilisateur internes (préfixe
  `epgd_api_`). Tokens hashés SHA-256 avant stockage ; le token brut
  n'est retourné qu'une seule fois, à la création. Scopes nommés
  (`channels:read`, `channels:write` pour l'instant, catalogue
  `KNOWN_SCOPES` centralisé pour en ajouter facilement). `accessModes:
  ['api']`, prêt pour `'mcp'` le jour où le serveur MCP existera —
  une clé sans le mode requis ne peut jamais authentifier sur ce
  canal, quel que soit son scope.
- **`models/access-audit.js`** + **`migrations/0008_access_audit_log.sql`**
  — journal D1 unifié, colonne `access_channel`, rétention 48h.
  Rattachée au cron quotidien existant plutôt qu'un 3ᵉ déclencheur
  toutes les 5 min comme le fait es-adserving — écart délibéré, le
  budget CPU du plan gratuit est déjà serré (voir 1.7.37/1.7.40).
- **`routes/v1-api.js`** — trois premiers endpoints :
  `GET /v1/api/channels`, `GET /v1/api/channels/programs`,
  `POST /v1/api/channels/refresh`. Enveloppe `{data, meta}`, même
  convention que l'API réelle d'es-adserving. Champs volontairement
  restreints — jamais l'URL du flux XML source ni l'id KV interne,
  seulement `channel_id` comme identifiant public. Scope vérifié par
  opération, chaque appel audité en non-bloquant.
- **`routes/api-keys.js`** — CRUD `/admin/api-keys/*` (créer, lister,
  révoquer, supprimer) + `GET /admin/api-keys/audit` (filtrable par
  canal). Réservé à la clé maître.

**Interface admin** (onglet "Utilisateurs" existant, deux nouvelles
cartes plutôt qu'un nouvel onglet — pas de sous-navigation ailleurs
dans l'app à laquelle s'arrimer) :
- **"Clés API partenaire"** — liste, création avec sélection de
  scopes, révocation, suppression. Le token n'est montré qu'une seule
  fois via une modale dédiée (`showApiKeyModal`, `client/utils.js`),
  même convention que Stripe/GitHub/es-adserving.
- **"Journal d'accès (REST & MCP)"** — vue lecture seule, filtre par
  canal déjà prêt pour `mcp`.

Deux vrais bugs trouvés et corrigés en testant : `normalizeAccessModes`
ne retombait pas sur le mode par défaut sûr si toutes les valeurs
fournies étaient invalides (résultat vide plutôt qu'un repli) ; import
dupliqué dans `index.js`.

Trois fichiers de test entièrement réécrits pour le nouveau modèle
(`verify-api-keys-model.mjs`, `verify-api-keys-admin-route.mjs`,
`verify-v1-api-routes.mjs`), deux nouveaux
(`verify-access-audit.mjs`, `verify-api-keys-admin-ui.mjs`), plus les
vérifications de câblage étendues. 108/108 scripts verts.

**Reste à faire** (chantiers suivants) : extension des scopes aux
autres widgets (ADN, Ad Load, heatmaps, taux de remplissage,
croisement EPG×pub) ; documentation OpenAPI + HTML autonome +
collection Postman générées automatiquement depuis la même source,
comme le fait es-adserving.

## 1.7.40
Journal persistant des exécutions cron, pour enfin pouvoir déboguer
le problème de staleness signalé à plusieurs reprises — et cron
relâché de 6h à 12h ("je pense que 12h est suffisant comme
periode", demande explicite de Cédric).

**Le vrai problème de diagnostic** : un dépassement de temps CPU sur
le plan gratuit Cloudflare est un arrêt forcé par la plateforme — il
n'atteint **jamais** aucun `catch`/`console.error`, même avec tout le
travail de journalisation déjà fait en 1.7.15/1.7.37. `console.error`
ne peut donc structurellement jamais révéler ce cas précis, quelle
que soit la qualité du code de gestion d'erreur.

- **`lib/cron-log.js`** (nouveau) — journal léger, adossé à KV,
  construit autour d'une seule idée : écrire un marqueur "démarré"
  **avant** que le travail lourd ne commence, puis un marqueur
  "terminé" après. Si l'invocation est tuée en plein vol, le premier
  marqueur est déjà écrit (une opération rapide) mais le second
  n'arrive jamais — un run "démarré" sans "terminé" **est** le signal
  de diagnostic, pas une absence à interpréter. Capé à 30 entrées
  (~10 jours d'historique à 2 runs/jour + le nettoyage quotidien),
  best-effort partout (une panne KV pendant l'écriture du journal ne
  doit jamais faire échouer le cron qu'il essaie d'observer).
- **`GET /admin/cron-log`** (nouvelle route, réservée à la clé
  maître, même convention que `/admin/db-stats`) — retourne
  l'historique complet, plus récent en premier.
- **`scheduled()`** (`src/index.js`) — restructuré autour d'un
  helper partagé `runScheduledWithLog()`, entourant les deux branches
  cron (nettoyage de rétention ET rafraîchissement des chaînes) de la
  même logique démarré/terminé/échoué. La journalisation existante
  (`console.error`/`console.log`, utile en direct via `wrangler tail`)
  reste inchangée en plus de ce nouveau journal persistant.
- **Cron relâché de 6h à 12h** (`wrangler.toml` : `0 */6 * * *` →
  `0 */12 * * *`) — demande explicite de Cédric. Toute référence à
  "toutes les 6h" corrigée dans le code, les infobulles, et les tests
  (bouton "Actualiser", infobulle "Dernière vérification").
- **⚠️ Consultation après déploiement** :
  ```bash
  curl -H "Authorization: Bearer <DOCTOR_KEY>" https://es-epgdoctor.cedric-monnier.workers.dev/admin/cron-log
  ```
  Au prochain passage du cron, un run "démarré" resté sans
  "completed_at" confirmerait directement l'hypothèse du dépassement
  CPU (déjà posée en 1.7.37) — sans avoir besoin d'être connecté en
  direct au moment exact du déclenchement via `wrangler tail`.
- 31 nouvelles vérifications (`verify-cron-log.mjs`,
  `verify-cron-log-route-and-schedule.mjs`) — dont le scénario central
  (un run démarré sans complété reste visiblement distinct des runs
  normaux dans le même journal) et une confirmation statique que le
  câblage réel de `index.js`/`wrangler.toml` utilise bien le nouveau
  mécanisme, pas seulement un module importé sans être appelé.
  102/102 scripts verts.

## 1.7.39
"EPG disponible jusqu'au" s'affiche désormais en permanence dans le
cartouche de chaîne — Cédric a demandé cette info visible dès qu'une
chaîne mémorisée est sélectionnée depuis la grille, pas uniquement
juste après un check ou un "Actualiser" (le seul cas où elle
s'affichait jusqu'ici, décision délibérée en 1.7.30 pour éviter
d'afficher une valeur obsolète).

- **`GET /channel-latest-epg-date`** (nouvelle route,
  `routes/programs.js`) — délibérément minuscule : une seule requête
  `MAX(end_at)` (`getLatestEpgDate`, déjà existante), pour une seule
  chaîne. Choix explicite plutôt que d'enrichir `GET /sources` (qui
  renvoie la liste complète des chaînes mémorisées) : ça aurait
  multiplié cette requête par le nombre de chaînes à chaque
  chargement de la grille, à contre-courant direct de la réduction
  CPU du cron livrée en 1.7.37.
- **`formatLatestEpgDateLine()`** — fonction de formatage extraite et
  partagée entre le rendu initial du header et le nouveau patch
  asynchrone, pour ne jamais dupliquer la logique de formatage à deux
  endroits.
- **`renderAnalyseChannelHeader()`** — la ligne concernée est
  maintenant **toujours rendue** (avec un identifiant stable), même
  vide au départ, plutôt qu'absente du DOM tant que la date n'est pas
  connue.
- **`fetchAndPatchLatestEpgDate()`/`patchLatestEpgDateLine()`**
  (fire-and-forget, `client/channels.js`) — dès qu'une chaîne
  mémorisée est sélectionnée, un appel non bloquant récupère la date
  et patche **uniquement** cette ligne, sans jamais réécrire tout le
  header. Point important vérifié explicitement par test : une
  réécriture complète du header aurait détruit le nœud DOM du lecteur
  vidéo et interrompu une lecture en cours — le patch chirurgical
  l'évite entièrement.
- 21 vérifications nouvelles/étendues
  (`verify-latest-epg-date-cartouche.mjs`, réutilisé et complété
  plutôt que dupliqué) — couvrant la nouvelle route, le formateur
  partagé, et surtout la non-interférence du patch avec le lecteur
  vidéo. 100/100 scripts verts.

## 1.7.38
Navigation par semaine ajoutée à la "Vue hebdomadaire" (onglet
Analyse, `heatmap.js`) — le dernier widget encore sans les boutons
← Semaine / Semaine → que tous les autres ont déjà (Frise, ADN,
Programmes, les deux heatmaps Ads, le croisement EPG × charge
publicitaire).

- **`renderHeatmap()`**/**`initHeatmap()`**
  (`scripts/generate-frontend-modules.mjs` → `heatmap.js` généré) —
  deux nouveaux boutons `hmPrevWeekBtn`/`hmNextWeekBtn`, même
  convention de décalage ±7 jours relatif à la date actuellement
  affichée que partout ailleurs (clics répétés avancent en continu).
- Test existant (`verify-heatmap-client.mjs`) étendu plutôt que
  dupliqué — 6 nouvelles vérifications, dont un garde-fou d'équilibre
  de balises `<div>` (le bug trouvé en 1.7.36 sur un widget voisin) et
  un vrai clic simulé sur les deux boutons confirmant le décalage de
  date et le nouveau fetch. 100/100 scripts verts.

## 1.7.37
Troisième round sur le cron de rafraîchissement automatique — Cédric
signale des chaînes non rafraîchies depuis 22h malgré deux correctifs
précédents déjà livrés (1.7.15 : le bug `pivot`/`upsertSource` ;
rotation "stalest-first" pour ne plus starver les chaînes au-delà du
plafond). Plan Cloudflare confirmé : gratuit, plus de 10 chaînes
mémorisées.

**Hypothèse retenue, réduction partielle seulement — pas la solution
définitive.** Le travail par chaîne dans `runCheckAndPersist()` s'est
alourdi au fil des livraisons récentes (analyse ADN, re-lecture
intégrale de la Frise depuis D1, date EPG la plus future), répété
jusqu'à `MAX_CHANNELS_PER_CRON_RUN` (20) fois par invocation cron. Un
dépassement de temps CPU est un arrêt forcé par la plateforme :
il n'atteint **jamais** le `catch`/`console.error` du cron, restant
invisible malgré tout le travail de journalisation déjà en place
depuis 1.7.15. **Nuance importante, déjà documentée dans la section
"CPU Workers" du README** : une mesure antérieure sur isolate réel
avait établi que le vrai goulot n'est **pas** `buildDna()` (quelques
ms même à 5000+ programmes) mais le **parsing XML** lui-même
(`fast-xml-parser`), et qu'un flux réaliste de 300+ programmes peut
déjà dépasser 10ms de CPU à lui seul, indépendamment de l'ADN ou de
la Frise. Cette livraison réduit donc une charge réelle mais
**probablement pas la charge dominante** — traiter comme un pas dans
la bonne direction à vérifier par la mesure, pas une résolution
certaine.

- **`runCheckAndPersist({ lean: true })`** (nouveau paramètre,
  `routes/doctor.js`) — saute `buildDna()` et la re-lecture D1
  complète de `timeline_programs` (jusqu'à 2000 lignes) — deux
  calculs qu'aucun des deux appelants concernés ne lit jamais dans sa
  propre réponse. `timeline_programs` garde son repli brut existant
  (le pivot venant d'être parsé, jamais `undefined`, aucune perte de
  donnée) — seule la re-lecture D1 coûteuse est sautée.
  `getLatestEpgDate()` reste toujours calculée (légère, et le bouton
  "Actualiser" en a réellement besoin).
- **`handleChannelRefresh()`** (bouton "Actualiser") et
  **`refreshAllChannels()`** (le cron lui-même) passent désormais
  tous les deux `lean: true`. Un vrai check en direct (`POST
  /doctor`) garde le comportement complet, inchangé.
- **⚠️ Vérification requise après déploiement — deux niveaux** :
  1. `wrangler tail` au prochain passage du cron (`0 */6 * * *`)
     pour voir si les chaînes se rafraîchissent enfin.
  2. Si le problème persiste, le vrai goulot est probablement le
     parsing XML lui-même (confirmé par la mesure `Server-Timing`
     déjà en place sur `/doctor`) — auquel cas la vraie solution
     est le plan payant Workers (5$/mois), pas une optimisation de
     code supplémentaire côté ADN/Frise.
- 8 nouvelles vérifications
  (`verify-lean-check-cron-cpu.mjs`) — confirmant que le mode `lean`
  saute bien les deux calculs concernés sans rien casser, que le mode
  par défaut (vrai check en direct) reste entièrement inchangé, et
  qu'aucun des deux appelants concernés n'a été oublié dans la
  migration. 100/100 scripts verts.

## 1.7.36
Deux vrais bugs corrigés, tous deux remontés par capture d'écran.

**Le "404" de l'Ad Server était en réalité une erreur Cloudflare
1042** — un Worker ne peut pas faire un `fetch()` brut vers un autre
Worker de la même zone/compte ("Workers cannot fetch their own
zone"). Exactement le même problème que le binding de service
(`env.WIDGET`) avait déjà résolu pour `es-shoppable-mcp`, pas un
souci de clé API.

- **`wrangler.toml`** — nouveau binding de service `ADSERVING` vers
  le Worker `es-adserving`.
- **`fetchAdServingDecisions()`** (`lib/adserving-api.js`) — route
  désormais exclusivement via `env.ADSERVING.fetch(...)` au lieu
  d'un `fetch()` global. L'URL passée reste la vraie URL publique —
  le binding intercepte et route directement, worker à worker, sans
  jamais toucher le réseau. Dégradation propre et nommée si le
  binding est absent (secret configuré mais pas encore
  redéployé) plutôt qu'une exception `env.ADSERVING.fetch is not a
  function`.
- **⚠️ Action requise au déploiement** :
  ```bash
  wrangler deploy --config wrangler.toml
  ```
  Le binding de service est déclaré dans `wrangler.toml` — aucune
  commande `wrangler secret put` supplémentaire n'est nécessaire,
  juste un redéploiement pour que le binding soit actif.
- Deux fichiers de test entièrement réécrits
  (`verify-adserving-api-client.mjs`,
  `verify-adfill-heatmap-route.mjs`) pour injecter via
  `env.ADSERVING` plutôt que `fetch` global, avec une garantie
  explicite que le code ne touche plus jamais `fetch` global.

**Le widget "EPG × charge publicitaire" s'affichait hors de sa
boîte** — un vrai déséquilibre de balises `<div>` introduit lors
d'une édition précédente (1.7.34) : la structure fermait deux divs
à un endroit où une seule était ouverte, refermant la carte entière
avant même le texte d'aide et le tableau. Corrigé en suivant
exactement le même modèle que `renderAdLoadHeatmap`, qui n'avait
jamais eu ce problème. Un test de régression permanent ajouté
(comptage d'ouvertures/fermetures de balises, position du contenu
par rapport à la fermeture de la carte) pour cette classe de bug
précise.

Confirmé au passage que les tirets affichés lun-mer dans ce même
widget reflétaient fidèlement l'absence réelle de données avant le
20 août pour la chaîne concernée — pas un bug.

35 nouvelles/réécrites vérifications au total. 99/99 scripts verts.

## 1.7.35
Diagnostic corrigé pour la carte "Taux de remplissage Ad Server" —
Cédric a signalé un "L'Ad Server a répondu 404." sans plus de
détail, alors que le message enrichi (corps de la réponse capturé)
existait déjà côté source mais n'avait pas été inclus dans le
paquet 1.7.34 précédemment livré.

- **`fetchAdServingDecisions()`** (`lib/adserving-api.js`) — sur
  toute réponse non-2xx, capture maintenant le corps texte de la
  réponse (tronqué à 300 caractères) en plus du code de statut brut,
  quand l'Ad Server en fournit un — un "404" seul ne dit rien sur SA
  cause (mauvaise clé, mauvais chemin, 404 générique Cloudflare sans
  rapport avec l'auth), alors que le corps de réponse la révèle
  souvent. Best-effort : un échec de lecture du corps (flux déjà
  consommé, incident de transport) ne fait jamais disparaître le code
  de statut déjà obtenu.
- Ce point ne concerne au passage **pas** le widget "EPG × charge
  publicitaire" signalé en même temps — vérifié qu'il reflète
  fidèlement des données réellement absentes avant le 20 août pour la
  chaîne concernée, pas un bug de rendu.
- 3 nouvelles vérifications (`verify-adserving-api-client.mjs`) —
  dont le scénario exact rencontré : un 404 avec un vrai corps de
  réponse doit apparaître dans le message d'erreur, pas seulement le
  code brut. 99/99 scripts verts.

## 1.7.34
Le widget "EPG × charge publicitaire" (onglet Ads) navigue maintenant
dans le temps — passé et futur — comme tous les autres widgets de
l'app, plutôt que d'afficher tout l'historique mergé sans période
sélectionnable.

- **`buildAdEpgCrossRefPayload()`** + **`GET /channel-ad-epg-crossref`**
  (nouveaux, `routes/adload.js`) — croisement borné à une semaine,
  fonction **séparée** de `buildAdLoadResponsePayload` existante, qui
  reste inchangée et continue d'alimenter la carte principale "Ad
  Load Profile" (tout l'historique, sans navigation, c'est voulu là).
- Le profil EPG couvre **toujours les 7 jours de la semaine
  demandée**, même sans donnée ad-load — l'intérêt même de pouvoir
  naviguer vers une semaine future où l'EPG existe mais rien n'a
  encore été importé. Les stats ad-load, elles, ne contiennent jamais
  de faux zéro pour un jour sans import réel.
- **Vrai bug d'alignement trouvé et corrigé** : le tableau associait
  EPG et Ad Load par position dans le tableau (`epgDaily[i]` /
  `stats.series[i]`), pas par date. Ça fonctionnait par coïncidence
  tant que les deux tableaux avaient toujours la même longueur — cassé
  dès qu'une semaine a des jours sans données ad-load, exactement le
  cas que cette fonctionnalité vient de rendre possible. Corrigé en
  alignement par date (`Map` indexée sur `s.date`).
- Navigation par semaine indépendante ajoutée à la carte
  (`client/adload-view.js`) — même motif que les autres widgets de
  l'onglet Ads, mais scope propre à ce widget, distinct de la carte
  principale.
- Un fichier de test préexistant retrouvé et corrigé au passage : il
  testait l'ancien comportement et échouait silencieusement (stub
  `snapToMondayIso` manquant depuis l'ajout de la navigation),
  complété avec 6 nouvelles vérifications ciblant précisément le bug
  d'alignement — ordre délibérément inversé entre les deux tableaux
  pour prouver que le mauvais jour ne récupère jamais les chiffres
  d'un autre.

18 nouvelles vérifications au total réparties sur 3 fichiers
(`verify-ad-epg-crossref-route.mjs`,
`verify-ad-epg-crossref-navigation.mjs`, et les 6 ajoutées à
`verify-adload-epg-crossref-client.mjs`), plus les corrections du
fichier préexistant. 99/99 scripts verts.

## 1.7.33
Première intégration réelle avec l'Ad Server (es-adserving) : une
carte "Taux de remplissage Ad Server" dans l'onglet Ads, comparant
chaque coupure SCTE programmée aux vraies décisions de l'ad server.
Premier objectif explicite de Cédric pour ce chantier.

**Découverte de l'API réelle** — confirmée via un test curl direct
avec la clé fournie par Cédric, puis via la spec OpenAPI complète
(`GET /v1/api/openapi.json`) : le service `okast-mini-adserver-management-api`
(v6.7.1) expose `campaigns`, `creatives`, `media-assets`,
`decisions`, `request-logs`, `placements`, `demand-sources`,
`waterfalls`, `reporting`, `billing-reports`, `system`, authentifié
par Bearer. `GET /v1/api/decisions` n'a **aucun filtre de date
documenté ni observé** (seulement `limit`/`campaign_id`/`placement_id`)
— `reporting/summary` a bien une vraie plage de dates, mais c'est un
agrégat par campagne (pacing, delivery, revenu), pas des décisions
individuelles horodatées, donc inadapté au croisement fin. Limitation
connue et documentée : filtrage par `requested_at` fait côté client
avec un `limit` généreux (200, le maximum de l'API), acceptable tant
que le volume réel reste modeste — à revoir si ça change.

**Classification à trois états**, validée explicitement par Cédric
avant construction :
- **FILLED** — une décision a eu lieu et a été remplie
- **NOT_FILLED** — une décision a eu lieu mais sans campagne éligible
  (un problème commercial)
- **NO_REQUEST** — aucune décision du tout, le lecteur n'a jamais
  interrogé l'ad server (un problème technique, en amont de toute
  question commerciale — distinct de NOT_FILLED, jamais confondu)

- **`lib/adserving-api.js`** (nouveau) — client HTTP réel vers
  `es-adserving.cedric-monnier.workers.dev/v1/api/decisions`,
  authentifié par la clé `ADSERVING_API_KEY` (secret Cloudflare, à
  configurer via `wrangler secret put ADSERVING_API_KEY`). Best-effort
  partout : aucune exception, dégrade proprement (clé absente, panne
  réseau, JSON malformé, réponse inattendue) vers `{decisions: null,
  error}` plutôt que de faire échouer le reste.
- **`classifyBreakFillState()`/`buildAdFillRateHeatmap()`**
  (`lib/adload.js`) — croisement par horodatage (`requested_at` dans
  `[break_start, break_start+duration)`), même convention que
  `buildContentAdExposure`. Grille jour×heure identique à la heatmap
  horaire existante, chaque cellule portant la ventilation complète
  (filled/not_filled/no_request/total), pas seulement le pourcentage.
- **`GET /channel-ad-fill-heatmap`** (`routes/adload.js`) — assemble
  coupures D1 + décisions Ad Server. Aucun appel réseau inutile si
  rien n'est programmé cette semaine-là. Dégradation honnête si l'Ad
  Server est injoignable : une vraie heatmap revient quand même (tout
  en NO_REQUEST), avec un avertissement explicite plutôt qu'un échec
  silencieux ou une fausse conclusion commerciale.
- **Carte "Taux de remplissage Ad Server"** (onglet Ads,
  `client/adload-view.js`) — même structure que la heatmap horaire
  existante (navigation par semaine indépendante), mais colorée
  différemment : **gris pour NO_REQUEST** (jamais confondu avec un
  mauvais taux de remplissage), **dégradé rouge→vert** pour le taux
  réel. Légende à trois couleurs, détail complet au clic sur une
  case, rafraîchissement automatique après tout import ou suppression
  de coupures.

**Une vraie faille de sécurité trouvée et corrigée en cours de
route** : la clé API réelle avait été écrite en clair dans un
commentaire du fichier source. Repérée avant tout autre travail,
confirmée absente du reste du projet, et désormais protégée par un
test de régression permanent qui échouerait si elle réapparaissait.

53 nouvelles vérifications au total, réparties sur 4 nouveaux fichiers
de test (`verify-adload-fillrate-heatmap.mjs`,
`verify-adserving-api-client.mjs`, `verify-adfill-heatmap-route.mjs`,
`verify-adfill-heatmap-client.mjs`), plus trois fichiers existants
corrigés (stub `HM_RAMPS` incomplet). Deux vrais bugs trouvés et
corrigés dans mes propres tests au passage (timing asynchrone,
fixture de grille incomplète). 97/97 scripts verts.

## 1.7.32
Suite directe du 1.7.31 : le panneau de détail d'un programme (ouvert
au clic sur la Frise) liste maintenant les coupures publicitaires
posées sur ce contenu, avec leur horaire.

- **`window.tlShowDetails`** (`client/timeline.js`) — croise
  `tlAdBreaks` (déjà chargé en tâche de fond pour l'overlay de la
  Frise, aucun nouveau fetch au clic) contre le programme cliqué : une
  coupure est retenue si son heure de début tombe dans la fenêtre
  `[start, end)` de ce programme. Volontairement matché sur
  l'horodatage de début seul, pas le chevauchement de durée complet —
  plus simple, aucun cas limite à gérer, et cohérent avec ce que le
  marqueur affiche visuellement sur la piste (son point de départ posé
  sur ce bloc).
- Chaque coupure listée affiche son heure (HH:MM), sa durée réelle
  ("30s") ou "durée inconnue" quand elle est absente ou nulle
  (cohérent avec le point rond de l'overlay dans ce même cas), et son
  nombre d'avails.
- La section "Coupures publicitaires (N)" n'apparaît que si au moins
  une coupure correspond réellement — jamais un bloc vide.

7 nouvelles vérifications
(`verify-timeline-adbreaks-detail-panel.mjs`), dont la garantie
centrale : une coupure hors de la fenêtre du programme cliqué
n'apparaît jamais dans son panneau, même si elle est proche dans le
temps. 93/93 scripts verts.

## 1.7.31
Deux ajouts à la Frise temporelle : les coupures détaillées s'y
affichent maintenant en surimpression, et un bouton "Aujourd'hui"
repositionne la fenêtre sur l'instant présent.

**Marqueurs de coupures** — aucun travail backend nécessaire, la
route `GET /channel-ad-load-breaks` existait déjà exactement dans la
forme voulue (construite pour le croisement de l'onglet Ads).
- **`tl-track-wrap`** (nouveau, `client/timeline.js`) — enveloppe
  partagée en `position:relative` contenant `.tl-track` (réécrit
  intégralement à chaque navigation) et `.tl-adbreaks-overlay` (un
  frère STABLE qui survit à ces réécritures, seul son propre contenu
  est mis à jour). `inset:0` aligne l'overlay pixel pour pixel sur la
  piste sous-jacente sans calcul de position séparé.
- **`tlRenderAdBreaks()`** — coupure avec durée connue → trait
  horizontal bleu (2px, `var(--blue)`), largeur proportionnelle à la
  durée réelle, découpé aux bords de la fenêtre de 4h comme les blocs
  de programme. Coupure sans durée exploitable (absente ou nulle) →
  point rond (3px de diamètre) à son seul horodatage de départ,
  plutôt qu'un trait de largeur nulle.
- **`tlFetchAndRenderAdBreaks()`** — fetch systématiquement rafraîchi
  à chaque changement de fenêtre visible, délibérément SANS mise en
  cache incrémentale comme celle des programmes (`tlLoadedStart`/
  `tlLoadedEnd`) : le volume de coupures par fenêtre de 4h est
  typiquement minime, un fetch frais à chaque fois reste bon marché
  et bien plus simple qu'une seconde machinerie de cache pour un
  overlay purement décoratif. Jamais bloquant pour l'affichage des
  programmes — lancé en parallèle ("fire-and-forget"), rendu
  séparément une fois arrivé. Protégé contre les réponses tardives :
  si la fenêtre a déjà changé au moment où la réponse arrive, elle
  est silencieusement ignorée plutôt que peinte sur la mauvaise
  fenêtre.

**Bouton "Aujourd'hui"** — `tlToday()`, à côté du navigateur "← 4h /
4h →" existant, repositionne instantanément sur l'heure courante
(même convention d'arrondi que l'amorçage initial de la Timeline).

Un vrai test existant corrigé au passage : deux assertions
vérifiaient qu'aucune requête ne se refaisait en revisitant une
plage déjà chargée, en comptant TOUS les appels fetch confondus —
ne tenaient pas compte du nouveau comportement volontaire des
coupures (rafraîchies à chaque changement de fenêtre). Recentrées
sur `/channel-history` spécifiquement, qui reste mis en cache comme
avant.

9 nouvelles vérifications
(`verify-timeline-adbreaks-and-today.mjs`), couvrant le rendu des
deux types de marqueurs et le comportement du bouton "Aujourd'hui".
92/92 scripts verts.

## 1.7.30
Suite directe du 1.7.29 : après chaque rafraîchissement et chaque
import de fichier EPG, le cartouche de la chaîne affiche maintenant
la date la plus dans le futur couverte par D1 — sous les lignes
ID/UUID.

- **`getLatestEpgDate()`** (nouveau, `models/programs.js`) —
  `MAX(end_at)` sur `programs` pour une chaîne : le point le plus
  éloigné dans le futur où D1 a réellement une couverture EPG.
  `null` best-effort en l'absence de programmes ou en cas de panne
  D1, jamais une exception.
- Calculée fraîche juste après l'insertion de CE check
  (`runCheckAndPersist`, `routes/doctor.js`) — un import qui vient
  d'apporter plusieurs jours de programmation future se reflète
  immédiatement, sans requête séparée. Propagée dans la réponse
  légère du bouton "Actualiser" (`handleChannelRefresh`,
  `routes/programs.js`).
- **Côté cartouche** (`renderAnalyseChannelHeader`,
  `client/channels.js`) — nouvelle ligne discrète "EPG disponible
  jusqu'au : JJ/MM/AAAA", même style que les lignes ID/UUID
  existantes. N'apparaît que juste après un check live ou un
  rafraîchissement (demande explicite de Cédric) — sélectionner une
  chaîne déjà mémorisée sans nouveau check ne recalcule rien, la
  ligne reste simplement absente plutôt que de montrer une valeur
  périmée. Une date malformée ne s'affiche jamais ("Invalid Date").

12 nouvelles vérifications
(`verify-latest-epg-date-cartouche.mjs`), couvrant la fonction pure,
son câblage dans les deux routes concernées, et le rendu du
cartouche dans ses quatre états (date réelle, absente, panne D1,
date malformée). 91/91 scripts verts.

## 1.7.29
Suivi de la question de Cédric sur l'EPG futur (7-14 jours à l'avance
dans un vrai flux) : la Timeline navigue déjà correctement vers le
futur (aucun blocage technique, ni au parsing, ni à la persistance, ni
dans `/channel-history`), mais les sélecteurs par semaine de l'ADN, de
Programmes et des Ads n'avaient qu'un champ date brut — la navigation
vers l'avant existait déjà techniquement mais n'était pas visible.

- **ADN** : "Ce relevé" renommé en **"Aujourd'hui"**, plus clair
  (demande explicite de Cédric).
- **ADN, Programmes, Ads** : deux boutons **"← Semaine" / "Semaine
  →"** ajoutés autour de chaque sélecteur de date, décalant de 7
  jours et rafraîchissant automatiquement. Toujours relatifs à la
  valeur actuelle du champ (pas à aujourd'hui) — des clics répétés
  avancent en continu plutôt que de revenir systématiquement au point
  de départ.
- **Programmes** spécifiquement : les mêmes boutons s'adaptent au
  mode actif — décalage d'1 jour en mode "Un jour", de 7 jours en
  mode "Une semaine" (masqués en mode "Historique complet 90j", où
  la notion de navigation n'a pas de sens).
- Re-snap au lundi de la semaine appliqué après chaque décalage
  (ADN, Ads), cohérent avec le comportement déjà existant du champ
  date lui-même.
- 16 nouvelles vérifications (`verify-period-navigation-buttons.mjs`)
  couvrant les trois onglets — dont la garantie la plus directement
  liée à la demande initiale de Cédric : des clics répétés sur
  "suivant" atteignent bel et bien une semaine future. 90/90 scripts
  verts.

## 1.7.28
Le graphique de tendance quotidien ("Ad Load Profile") bascule
désormais automatiquement en résolution horaire dès que des coupures
détaillées existent pour la chaîne — sans sélecteur. Suivi direct de
Cédric après avoir vu le graphique rester bloqué au grain du jour en
production, alors que les coupures qu'il venait de réimporter
permettaient une vue bien plus fine.

- **`computeHourlyTrendSeries()`** (nouveau, `lib/adload.js`) —
  construit une série horaire à partir des coupures brutes, avec sa
  propre **moyenne de référence horaire** (distincte de la moyenne
  quotidienne) : essentiel pour que la comparaison "vs moyenne" dans
  l'infobulle reste juste — comparer un nombre horaire à une moyenne
  journalière aurait produit un delta massivement faux (toujours
  fortement négatif). Plafonnée en silence aux 30 jours les plus
  récents de couverture — un garde-fou défensif contre un graphique
  à des milliers de points, pas un contrôle visible (aucun
  sélecteur, comme demandé).
- Câblée dans `buildAdLoadResponsePayload` — nouveau champ
  `hourly_trend`, indépendant des KPI globaux du haut de carte (qui
  restent calculés sur tout l'historique fusionné, inchangés). Seul
  l'axe du graphique change de résolution.
- **`adLoadTrendChart()`/`adLoadTooltipHtml()`** détectent
  automatiquement le mode horaire (présence du champ `.hour` sur
  chaque point) et adaptent l'axe, les libellés de début/fin et le
  texte de l'infobulle en conséquence — même fonction de rendu pour
  les deux granularités, pas de duplication.
- **`resolveTrendSeriesAndAvg()`** (nouveau, `client/adload-view.js`)
  — un seul point de décision partagé entre le rendu du graphique et
  le câblage des survols, pour que les deux ne puissent jamais se
  désaccorder sur le mode actif.
- Un vrai bug de syntaxe trouvé et corrigé avant même de pouvoir
  tester : trois accents graves introduits dans mes propres
  commentaires cassaient le grand template literal englobant tout ce
  fichier client — repérés un par un via la vérification de syntaxe.
- 17 nouvelles vérifications
  (`verify-adload-hourly-trend-chart.mjs`), plus 12 pour la fonction
  de calcul elle-même (`verify-adload-breaks.mjs`) — dont la garantie
  la plus critique testée explicitement : la comparaison "vs moyenne"
  utilise bien la référence horaire, pas la référence journalière.
  89/89 scripts verts.

## 1.7.27
Deux demandes liées de Cédric : filtrer les imports Ad Load antérieurs
au premier programme EPG connu, et un bouton pour tout supprimer sur
une chaîne — avec un vrai bouton texte et une modale de confirmation
plutôt qu'une icône et la boîte native du navigateur.

**Filtre d'import contre le premier programme EPG connu**
- **`filterRowsBeforeEarliestEpg()`** (nouveau, `lib/adload.js`) —
  toute ligne antérieure au premier programme EPG connu pour la
  chaîne est ignorée à l'import : aucune diffusion EPG à croiser pour
  ces dates, donc rien d'exploitable. Comparaison au grain du jour
  (pas de l'horodatage exact) — une coupure le même jour calendaire
  que le tout premier programme EPG est conservée.
- **`getEarliestEpgDate()`** (nouveau, `models/adload.js`) — la date
  du premier programme EPG connu pour une chaîne, `null` si aucun
  historique n'existe encore (dans ce cas, rien n'est filtré).
- Câblé dans les **quatre routes d'import** (les trois spécifiques par
  format + la route unifiée). Un fichier entièrement antérieur
  renvoie une erreur claire plutôt qu'un import silencieux de zéro
  ligne. Un avertissement nomme la date et le nombre de lignes
  écartées quand le filtre agit partiellement.

**Bouton "Supprimer données importées"**
- **`DELETE /channel-ad-load`** (nouveau, `routes/adload.js`) —
  supprime les trois tables (quotidien, horaire, coupures) pour une
  chaîne d'un coup, réservée à la clé maître, renvoie le décompte réel
  par table.
- **`deleteAllAdLoadForChannel()`** (nouveau, `models/adload.js`).
- Côté interface : un vrai bouton texte plein (`.btn`), pas une icône
  — libellé exact "Supprimer données importées", visible uniquement
  pour la clé maître.
- **`showConfirmModal()`** (nouveau, `client/utils.js`) — une vraie
  modale de confirmation générique remplaçant la boîte native du
  navigateur, écrite pour être réutilisée par n'importe quel futur
  bouton destructif, pas seulement celui-ci. Fond assombri, boîte
  centrée, fermeture par Échap ou clic sur le fond — jamais
  l'inverse : un clic ou une touche accidentelle annule toujours, ne
  confirme jamais.

45 nouvelles vérifications au total
(`verify-adload-earliest-epg-filter-and-delete.mjs`,
`verify-adload-delete-button.mjs`, `verify-confirm-modal.mjs`), plus
deux fichiers de test existants corrigés (stub manquant pour la
nouvelle variable globale `IS_MASTER`). Un vrai faux positif trouvé et
corrigé dans mon propre test au passage : une assertion captait par
erreur le texte d'un autre avertissement déjà existant à cause d'un
chevauchement de sous-chaîne. 88/88 scripts verts.

## 1.7.26
Le `channel_uuid` s'affiche désormais dans le cartouche, juste sous
le `channel_id` — demande de suivi de Cédric une fois qu'il a eu un
vrai UUID à regarder après avoir exécuté la migration en production
(1.7.25).

- **`renderAnalyseChannelHeader()`** (`client/channels.js`) accepte un
  7ᵉ paramètre `channelUuid`, affiché sur sa propre ligne discrète
  juste après celle du `channel_id` — même traitement visuel sobre,
  même sélection en un clic. Ne s'affiche que si une fiche source
  existe déjà pour la chaîne (donc jamais sur un tout premier check
  encore inédit) — cohérent avec le fait que ce UUID n'existe
  précisément qu'à partir de ce moment.
- Câblé aux trois points d'appel existants (grille de chaînes
  mémorisées, résultat d'un check en direct, après un rafraîchissement
  manuel) — `source.id` était déjà chargé côté client dans les trois
  cas, aucun nouvel appel réseau nécessaire.
- Un vrai bug de syntaxe trouvé et corrigé avant même de tester : un
  commentaire de code contenait des accents graves, cassant le grand
  template literal JS englobant tout le générateur de fichiers
  client (`scripts/generate-frontend-modules.mjs`) — repéré
  immédiatement via la vérification de syntaxe.
- 13 nouvelles vérifications
  (`verify-analyse-header-layout.mjs`) — la ligne UUID apparaît bien
  après la ligne ID (jamais avant, jamais mélangée dedans), et ne
  s'affiche jamais vide quand le UUID n'est pas encore connu. 85/85
  scripts verts.

## 1.7.25
Fondation du chantier UUID — Cédric a signalé que les `channel_id`
ont des valeurs pas homogènes (format variable selon le fournisseur du
flux) et a demandé une migration complète et immédiate vers un UUID
comme clé principale pour channel/programme/users, `channel_id`
conservé partout comme simple champ d'information.

**État des lieux avant ce chantier** — deux des trois types d'objets
avaient déjà un vrai UUID : `users.id` et `sources.id` (tous deux
`crypto.randomUUID()` depuis la toute première version de l'app). Ce
qui manquait réellement : que `sources.id` (le UUID canonique d'une
chaîne) devienne la clé de jointure/filtrage partout, à la place du
`channel_id` brut du fournisseur — et une colonne UUID par ligne de
programme.

**Livré dans cette version — fondation solide, testée bout en bout :**

- **Migration `0007_channel_uuid.sql`** — nouvelle colonne
  `channel_uuid` sur `programs` et les trois tables Ad Load, avec
  index. `channel_id` reste inchangé partout, jamais retiré.
- **`resolveChannelUuid()`** (`models/sources.js`) — retrouve le UUID
  canonique d'une chaîne à partir de son id fournisseur, via le
  catalogue `sources`. Gère le cas de deux fiches source distinctes
  partageant le même id fournisseur (la plus récemment vérifiée
  gagne).
- **Flux check → persistance** (`runCheckAndPersist`) résout
  désormais le UUID de la chaîne avant d'écrire les programmes.
  Garantie testée : deux checks du même flux retombent toujours sur
  le même UUID ; un check par contenu collé (sans URL) reçoit
  honnêtement `null`, pas une valeur fabriquée.
- **Les trois routes d'import Ad Load** résolvent aussi le UUID
  (best-effort, jamais bloquant) avant persistance.
- **`POST /admin/migrate-channel-uuid`** (master uniquement) —
  rétro-remplit `channel_uuid` sur les données déjà en production, et
  met à jour les listes d'accès utilisateurs. **Idempotente** : sûre à
  relancer, ne retouche jamais une ligne déjà migrée, ne signale
  jamais à tort un UUID déjà migré comme orphelin. Ne perd jamais de
  données : un id non résolvable reste tel quel, signalé explicitement
  dans le rapport plutôt que silencieusement supprimé. Une table
  cassée n'interrompt pas la migration des trois autres.

**Un vrai risque de coupure de service trouvé et corrigé avant
livraison** — ma première version de la route de migration
*remplaçait* l'id fournisseur par le UUID dans `users.channelIds`
(liste de contrôle d'accès). Puisque les routes de lecture et le
client n'ont pas encore basculé pour envoyer le UUID (chantier
restant, voir plus bas), ce remplacement aurait coupé l'accès de tous
les utilisateurs restreints à toutes leurs chaînes dès l'exécution de
cette migration. Corrigé : le UUID est désormais **ajouté** à côté de
l'id fournisseur, jamais en remplacement — les deux formes coexistent
et fonctionnent simultanément, purement additif donc jamais moins sûr
qu'avant. Testé explicitement : l'accès fonctionne qu'on envoie
l'ancien id ou le nouveau UUID, et qu'un accès jamais accordé reste
bien refusé dans les deux cas.

**Ce qui reste, volontairement pas commencé dans cette version** — la
bascule des routes de lecture et du client vers l'UUID comme paramètre
principal. Décision délibérée : avec le pont de compatibilité
maintenant en place côté accès, cette bascule peut se faire
progressivement, route par route, sans fenêtre de risque — plutôt que
de tout changer d'un coup avec le risque d'en oublier un point d'appel
et de casser un flux en production.

**Marche à suivre pour Cédric, dans cet ordre :**
1. Déployer cette version.
2. Exécuter la migration : `wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0007_channel_uuid.sql`
3. Appeler une fois `POST /admin/migrate-channel-uuid` (clé maître) pour rétro-remplir les données existantes et étendre les listes d'accès. Sûr à rappeler si besoin de vérifier.

44 nouvelles vérifications au total
(`verify-channel-uuid-resolution.mjs`,
`verify-checkpersist-channel-uuid.mjs`,
`verify-channel-uuid-migration.mjs`, plus cinq fichiers de test
existants corrigés — un bug de décalage d'arguments positionnels dans
leurs fausses D1, causé par l'ajout de `channel_uuid` en 2ᵉ position
dans les appels `.bind()`). 85/85 scripts verts.

## 1.7.24
Le `channel_id` est désormais affiché dans le cartouche de chaîne —
sur demande explicite de Cédric, après avoir dû expliquer trois façons
détournées de le trouver (devtools, API `/sources`, requête D1 brute)
pour répondre à sa question sur le nettoyage des données de test.

- Nouvelle ligne discrète dans `renderAnalyseChannelHeader()`
  (`client/channels.js`), positionnée juste sous la ligne contenant le
  badge "Fournisseur" — pas un chip comme les autres éléments de cette
  ligne, délibérément plus sobre : c'est un identifiant technique pour
  scripts/commandes wrangler, pas un fait sur la chaîne à repérer d'un
  coup d'œil.
- `user-select:all` sur la valeur — un seul clic sélectionne
  l'identifiant complet, pratique puisque l'usage réel (coller dans
  une commande `wrangler d1 execute`, ou un appel API) a toujours
  besoin de la chaîne entière, jamais d'une sélection partielle.
- Un bug trouvé dans mon propre test, avant livraison (pas dans le
  code applicatif) : une vérification sur l'échappement HTML du
  `channel_id` échouait à tort — le stub `esc()` de ce fichier de test
  (convention déjà en place dans toute la base de tests) ne fait
  aucun échappement réel, contrairement à la vraie fonction. Retiré :
  l'échappement générique de `esc()` est déjà couvert ailleurs, pas
  la responsabilité de ce composant précis.
- 13 nouvelles vérifications
  (`verify-analyse-header-layout.mjs`) — placement exact (après la
  fermeture de la ligne Fournisseur, jamais à l'intérieur), et les cas
  limites (aucun fournisseur du tout, aucun channel_id du tout).
  82/82 scripts verts.

## 1.7.23
Garde-fou — l'import Ad Load vérifiait déjà bien l'absence de doublons
(upsert sur la bonne clé composite depuis le début), mais rien ne
vérifiait qu'il existait une vraie couverture EPG en D1 pour la chaîne
et la période importées. Cédric a posé la question directement ; c'était
un vrai manque, pas une inquiétude infondée.

- **`checkEpgCoverageWarning()`** (nouveau, `routes/adload.js`) —
  après tout import (quotidien, horaire, ou coupures), vérifie qu'au
  moins un programme EPG existe en D1 pour ce `channel_id` sur la
  plage couverte par le fichier. Sinon, un avertissement clair
  apparaît, nommant la période vérifiée. **Volontairement un
  avertissement, pas un blocage** — importer l'ad load avant le
  premier check EPG d'une nouvelle chaîne reste légitime, ce garde-fou
  rend le décalage visible plutôt que de l'empêcher. Best-effort : une
  panne de la table `programs` ne bloque jamais l'import lui-même, qui
  reste le vrai objet de la requête.
- Appliqué aux **quatre** routes d'import (la route unifiée et les
  trois routes spécifiques par format) — un même comportement partout,
  pas seulement sur le chemin que l'UI emprunte aujourd'hui.
- 12 nouvelles vérifications
  (`verify-adload-epg-coverage-warning.mjs`) — confirmant que
  l'avertissement se déclenche par plage de dates réelle (pas
  seulement "la chaîne a-t-elle une existence" — une couverture EPG
  ailleurs dans le temps ne compte pas), qu'il ne fuit jamais entre
  chaînes différentes, et qu'une table `programs` cassée ne fait
  jamais échouer l'import. 82/82 scripts verts.

## 1.7.22
Un seul import CSV pour tout l'écran Ads, pas trois. Suite directe de
1.7.21 (qui unifiait déjà l'horaire) — Cédric a précisé la situation
réelle : des fichiers quotidiens agrégés qu'il a déjà en production,
et des fichiers détaillés par coupure qu'on teste nous-mêmes pour
avancer avant qu'un vrai export existe. L'écran entier doit
fonctionner à partir d'un seul import, quel que soit lequel des deux
formats est déposé.

- **`detectAdLoadCsvFormat()`** (nouveau, `lib/adload.js`) — reconnaît
  le format d'un fichier depuis ses seules colonnes d'en-tête
  (`break_start` → coupures, `hour` → horaire legacy, sinon
  quotidien), sans jamais demander à la personne de choisir le bon
  bouton.
- **`aggregateBreaksToDaily()`** (nouveau, `lib/adload.js`) — agrège
  les coupures en lignes quotidiennes, miroir de
  `aggregateBreaksToHourly` (1.7.21) un cran plus grossier. Un
  décompte de spots inconnu compte comme 1 avail, jamais 0.
- **`getAllAdLoadBreaks()`** (nouveau, `models/adload.js`) — toutes
  les coupures d'une chaîne sans borne de date, miroir de
  `getAdLoadDaily`.
- **`buildAdLoadResponsePayload()`** fusionne désormais quotidien-agrégé
  et coupures : les coupures gagnent pour toute date où elles
  existent (plus précises — de vrais horodatages, pas juste un total
  journalier), l'agrégat quotidien comble le reste. Testé sur le
  scénario réel de Cédric : historique quotidien existant, puis un
  import de coupures couvrant une seule date précise — cette date
  bascule sur les chiffres précis, le reste de l'historique reste
  inchangé.
- **Nouvelle route unifiée** `POST /channel-ad-load-import` — détecte,
  route vers la bonne persistance, renvoie toujours le payload complet
  (stats + croisement EPG) pour un rafraîchissement en un aller-retour.
  Les trois routes spécifiques par format restent en place telles
  quelles pour compatibilité, simplement plus exposées comme boutons
  distincts côté UI.
- **UI consolidée** — un seul bouton dans "Ad Load Profile" ; la carte
  "Coupures publicitaires détaillées" et son import séparé ont été
  entièrement retirés (fonctions mortes nettoyées). Rafraîchit
  automatiquement la heatmap horaire après tout import, quel que soit
  le format détecté.
- Fichier de test devenu obsolète supprimé
  (`verify-adload-breaks-import-ui.mjs`, testait des fonctions
  retirées), remplacé par 24 nouvelles vérifications réparties entre
  le parseur et la route bout en bout — dont le scénario de fusion
  exact décrit par Cédric, confirmé à la fois juste après l'import et
  via un `GET` séparé. 81/81 scripts verts.

## 1.7.21
Correctif — un seul import Ad Load, pas deux. Cédric a signalé
("dans Pression publicitaire horaire, tu demandes à importer un cvs
de repartition horaire, alors que dans Coupures publicitaires
détaillées tu demandes un autre fichier [...] on a juste un fichier
avec la liste des coupures détaillées par jour") une vraie confusion
que j'avais créée, pas un malentendu de sa part : une coupure avec
son horodatage exact contient déjà toute l'information horaire (il
suffit de sommer par heure) — l'inverse n'est jamais vrai.

- **`aggregateBreaksToHourly()`** (nouveau, `lib/adload.js`) — agrège
  les lignes de coupures dans la même forme `{date, hour,
  avails_number, avails_duration_s}` que le format horaire utilisait
  déjà, pour que `buildAdLoadHeatmap()` (grille jour×heure) serve les
  deux sources sans dupliquer sa propre logique. Une coupure sans
  décompte de spots connu compte comme 1 avail (pas 0, pas ignorée).
- **`handleGetAdLoadHourly()`** préfère désormais les données de
  coupures quand elles couvrent la semaine demandée, avec repli sur
  l'ancienne table `ad_load_hourly` uniquement pour les semaines
  antérieures à tout import de coupures (rétrocompatibilité avec des
  données déjà importées via l'ancien bouton).
- **Bouton d'import horaire retiré** de la carte "Pression
  publicitaire horaire" — un seul point d'import reste ("Coupures
  publicitaires détaillées"), qui alimente désormais à la fois la vue
  horaire et l'exposition précise par contenu. Tooltip mise à jour
  pour expliquer la dérivation automatique. L'import de coupures
  rafraîchit maintenant aussi la heatmap horaire sans action
  supplémentaire.
- 13 nouvelles vérifications
  (`verify-adload-breaks-hourly-derivation.mjs`), dont un test bout
  en bout avec la vraie fixture auto-générée confirmant qu'un import
  de coupures seul (sans jamais toucher à l'ancien format horaire)
  produit une vue horaire non vide et correcte. Un même bug de test
  retrouvé une seconde fois (stub `infoIcon` ignorant son argument,
  déjà rencontré en 1.7.19) — corrigé dans un autre fichier de test.
  81/81 scripts verts.

## 1.7.20
Correctif — "D1_ERROR: no such table: ad_load_breaks: SQLITE_ERROR"
signalé par Cédric en testant l'import (1.7.19). Cause : la migration
`0006_ad_load_breaks.sql` existait dans le code livré mais n'avait
jamais été exécutée contre la vraie base D1 — une migration livrée
mais pas appliquée, exactement la même classe de problème déjà
diagnostiquée une fois sous la forme "no such column" (voir
l'historique de `models/programs.js`). **À exécuter côté opérations :**
`wrangler d1 execute es-epgdoctor-programs --config wrangler.toml --remote --file=./migrations/0006_ad_load_breaks.sql`.

**Généralisation du correctif** — un mécanisme existait déjà pour
transformer "no such column" en message actionnable, mais ne couvrait
pas "no such table". Centralisé et étendu :

- **`explainD1SchemaError()`** (nouveau, `lib/http.js`) — reconnaît
  désormais les deux formes d'erreur ("no such column" et "no such
  table"), transforme un SQLITE_ERROR brut en message pointant
  directement vers la commande `wrangler d1 execute` à lancer.
  Remplace la logique auparavant dupliquée localement dans
  `models/programs.js`.
- Appliqué aux trois routes Ad Load (quotidien, horaire, coupures) —
  **import ET lecture**. Découvert au passage : les lectures (`GET`)
  n'avaient **aucune protection du tout** — une table manquante y
  aurait fait planter le Worker sans réponse JSON exploitable, un cran
  en dessous même du message peu clair déjà identifié côté import.
- `models/programs.js` (`queryProgramsInRange`, utilisée par la
  quasi-totalité des routes de lecture — DNA, Content Intelligence,
  heatmap, historique) bénéficie désormais du mécanisme centralisé
  plutôt que de sa propre copie locale.
- 12 nouvelles vérifications (`verify-d1-schema-error.mjs`) —
  reproduisant précisément le scénario signalé par Cédric de bout en
  bout (import → message actionnable), plus la confirmation qu'une
  erreur D1 sans rapport (contrainte UNIQUE violée, par exemple) n'est
  jamais mal diagnostiquée comme un problème de schéma. 80/80 scripts
  verts.

## 1.7.19
Interface d'import pour les coupures publicitaires détaillées — le
scaffolding (1.7.17) et le croisement précis (1.7.18) existaient déjà
côté serveur, mais rien dans l'app ne permettait de déclencher
l'import sans appel API brut. Trouvé en répondant à "comment tester
maintenant" — un vrai manque, pas juste une amélioration.

- **Carte "Coupures publicitaires détaillées"** (onglet Ads, juste
  après la pression publicitaire horaire) — bouton d'import CSV,
  mêmes conventions visuelles que les imports quotidien et horaire déjà
  en place (`renderAdLoadBreaksImport`/`initAdLoadBreaksImport`,
  `client/adload-view.js`). Colonnes attendues affichées explicitement
  dans la carte.
- Le statut d'import pointe explicitement vers l'onglet Programmes
  pour voir l'effet réel — pas de widget d'affichage dédié aux
  coupures elles-mêmes pour l'instant, l'effet se voit dans le
  passage automatique de l'estimation horaire à la mesure précise sur
  "Environnement publicitaire".
- Deux vrais bugs trouvés dans le harnais de test écrit pour cette
  fonctionnalité (pas dans le code applicatif) : un stub `infoIcon`
  qui ignorait son propre argument, rendant une assertion sur le
  contenu de la tooltip toujours fausse ; une vérification de classe
  CSS cherchant dans `classList`/`_classes` alors que le code source
  assigne directement `.className` — deux erreurs de harnais typiques
  à surveiller.
- 14 nouvelles vérifications
  (`verify-adload-breaks-import-ui.mjs`) — clic sur le bouton
  déclenche bien l'input fichier caché, contenu du fichier
  correctement transmis, message de succès avec le vrai compte
  importé, gestion d'erreur serveur et d'erreur réseau, dégradation
  silencieuse si la carte n'est pas rendue. 79/79 scripts verts.

**Comment tester maintenant** : charger une chaîne dans Analyse, aller
dans Ads, cliquer "Importer un rapport de coupures (CSV)" et
sélectionner `fixtures/ad-load-breaks-sample.csv` (dans le zip livré),
puis aller dans Programmes et choisir un titre diffusé entre le 10 et
le 23 août 2026 (la période couverte par la fixture) — "Environnement
publicitaire" doit passer de "Estimation par tranche horaire" à
"Mesure précise par coupure".

## 1.7.18
Exposition publicitaire précise par contenu — le vrai croisement
`break_start` × horaires de programme, construit sur le scaffolding
livré en 1.7.17. Remplace l'estimation horaire par une mesure
directe quand des données de coupures existent pour la période.

- **`buildContentAdExposure()`** (`lib/content-intelligence.js`) —
  pour chaque diffusion du titre, trouve les coupures dont
  `break_start` tombe dans sa fenêtre exacte `[start, end)`, calcule
  les secondes de pub par minute d'antenne (base de comparaison
  juste, indépendante de la durée totale du titre), comparées à la
  même mesure sur l'ensemble des programmes de la chaîne pour la
  période. Algorithme à deux pointeurs (programmes et coupures
  chacun triés une fois, un seul pointeur avançant sur les coupures)
  — O(programmes + coupures) plutôt qu'une boucle imbriquée, pour
  rester praticable même à l'échelle d'une période de 90 jours
  (potentiellement des milliers de programmes et de coupures).
- **Un vrai bug trouvé dans mes propres tests, pas dans le code** :
  deux assertions attendaient `null` quand aucune coupure ne
  recoupait un titre précis — en réalité un résultat réel et
  exploitable ("0 coupure pendant ce contenu, contre X en moyenne
  chaîne"), pas une absence de données. `null` ne signifie que
  "aucun fichier de coupures importé du tout" pour la période — pas
  "ce titre précis n'a eu aucune coupure". Corrigé dans les tests, le
  code applicatif était déjà correct.
- **`GET /channel-content`** récupère désormais aussi les données de
  coupures pour la période (`getAdLoadBreaksRange`), en parallèle des
  données horaires déjà existantes — les deux peuvent coexister dans
  la même réponse.
- **`renderContentAdEnvironmentBlock()`** préfère désormais la mesure
  précise (`ad_exposure`) quand elle existe, avec repli sur
  l'estimation horaire (`ad_environment`) sinon — **jamais les deux
  affichés ensemble**, pour éviter deux chiffres répondant à des
  variantes légèrement différentes de la même question côte à côte.
  Libellé explicite dans chaque cas ("Mesure précise par coupure" vs
  "Estimation par tranche horaire") pour que la distinction reste
  toujours claire.
- 17 nouvelles vérifications côté calcul (dont la limite exacte
  `[start, end)` d'une coupure tombant pile à la frontière entre deux
  programmes, et l'agrégation correcte à travers plusieurs diffusions
  du même titre), 6 côté route, 9 côté rendu client. 78/78 scripts
  verts.

## 1.7.17
Scaffolding — données publicitaires au niveau de la coupure
(break-level), la granularité qui manquait pour calculer une vraie
exposition publicitaire par contenu. Construit contre un fichier de
test auto-généré, sur demande de Cédric, plutôt que d'attendre le
vrai export OKAST — même démarche que le format horaire (1.6.11),
qui avait déjà été bâti de cette façon avant d'avoir un vrai fichier.

**Schéma** — une ligne par coupure publicitaire (`date`, `break_start`,
`break_duration_s`, `adbreaks_number` optionnel), ancré directement
sur les noms de champs déjà anticipés dans les commentaires du code
depuis le début : `break_start`/`break_duration` étaient nommés comme
la donnée manquante pour "un vrai calcul de marge réglementaire" et
"une exposition publicitaire par contenu" bien avant cette version.

- **`scripts/gen-ad-load-breaks-fixture.mjs`** — générateur
  déterministe (PRNG à seed fixe, pas `Math.random`) d'un fichier
  synthétique réaliste : 14 jours, ~850 coupures, motif non-uniforme
  (plus denses et plus longues en prime time 19h-22h, creuses la nuit
  0h-4h) plutôt qu'un bruit plat — l'intérêt du fichier est justement
  d'exercer des cas limites réalistes (coupures tombant à des
  positions arbitraires par rapport aux limites de programme). Même
  seed = mêmes octets à chaque régénération, vérifié en test.
- **`parseAdLoadBreaksCsv()`** (`lib/adload.js`) — même rigueur de
  validation que le format horaire existant (ligne par ligne,
  avertissements nommés, dernière occurrence gagne sur doublon). Le
  nombre de spots par coupure (`adbreaks_number`) est optionnel — un
  fichier qui l'omet, ou une valeur illisible sur une seule ligne, ne
  fait pas rejeter la ligne entière : la plupart de ce que cette
  granularité débloque n'a besoin que du timing/de la durée.
- **Migration `0006_ad_load_breaks.sql`** + persistance
  (`upsertAdLoadBreaks`/`getAdLoadBreaksRange`) — upsert sur
  `(channel_id, break_start)`, `break_start` étant lui-même
  l'identité naturelle de la ligne à cette granularité, contrairement
  au bucket date/heure plus grossier des formats existants.
- **`POST`/`GET /channel-ad-load-breaks`** — import et lecture, mêmes
  garanties d'accès que le reste (`channelForbidden`). `GET` renvoie
  les lignes brutes pour la période, pas encore un profil calculé —
  aucun widget d'affichage dédié pour l'instant, le vrai croisement
  par contenu reste à construire par-dessus.
- 41 nouvelles vérifications (23 pour le parseur/générateur,
  18 pour les routes) — dont la fixture testée pour son propre
  déterminisme et la vérification que le motif jour/nuit généré est
  bien exploitable, pas juste esthétique. 78/78 scripts verts.

**Reste à construire** — le vrai croisement `break_start` × horaires
de programme, pour remplacer l'estimation horaire actuelle
(`ad_environment` dans Content Intelligence) par une exposition
publicitaire précise au programme.

## 1.7.15
Correctif — le cron de rafraîchissement automatique semblait ne plus
fonctionner : Cédric a signalé des chaînes non rafraîchies depuis
16h, alors que le cron tourne toutes les 6h.

**Cause trouvée** : `normalize()` renvoie `pivot: null` sur tout
échec de parsing (flux temporairement cassé, panne fournisseur
renvoyant une page d'erreur HTML au lieu du XML/JSON attendu). Or
`upsertSource()` — le seul endroit où `lastCheckedAt` est écrit —
n'était appelé que si `pivot` était vrai. Une chaîne dont le flux
devenait temporairement invalide ne voyait donc plus jamais sa date
mise à jour, **tout en étant comptée comme "succeeded" par le cron**
puisqu'aucune exception n'était levée — un mode d'échec totalement
invisible dans la comptabilité du cron lui-même.

- **`runCheckAndPersist()`** (`routes/doctor.js`) — la mise à jour de
  `lastCheckedAt`/`hasErrors` ne dépend plus de la réussite du
  parsing, seulement de la tentative elle-même. Nom, fournisseur,
  format et `channelId` déjà connus sont préservés (pas écrasés par du
  vide) quand le parsing échoue sur une chaîne déjà mémorisée — `format`
  en particulier exclu explicitement du passage direct, pour éviter
  qu'un échec transitoire n'écrase un format connu-bon (ex.
  `okast_json`) par un placeholder d'échec (`unknown`).
- **`refreshAllChannels()`** (`routes/programs.js`) — distingue
  désormais trois issues au lieu de deux : `succeeded` (parsing
  réussi), `invalid` (la tentative a eu lieu, `lastCheckedAt` mis à
  jour, mais le flux lui-même a échoué à parser — l'état
  précédemment compté à tort comme "succeeded"), et `failed` (la
  requête elle-même a levé une exception). Chaque échec (`invalid` ou
  `failed`) enregistré avec la chaîne concernée et la raison.
- **`scheduled()`** (`index.js`) — le `.catch(() => {})` qui avalait
  silencieusement toute erreur de `refreshAllChannels()` est remplacé
  par un vrai `console.error`/`console.log`, visible via `wrangler
  tail`. C'était potentiellement la seconde moitié du problème : si
  `refreshAllChannels()` levait une exception avant même d'atteindre
  la boucle par-chaîne (ex. panne KV dans `listSources()`), rien nulle
  part n'aurait jamais pu le révéler.
- **Un vrai bug trouvé dans ce correctif lui-même, avant livraison** :
  `refreshAllChannels()` accédait à `report.valid` directement, alors
  que `runCheckAndPersist()` renvoie en réalité `{ report, timings }`
  — corrigé en `result.report.valid`. Trouvé en écrivant le test de
  reproduction du bug, pas par relecture — un rappel que même un
  correctif construit pour régler un problème précis peut introduire
  le sien.
- Un second bug, cette fois dans le harnais de test lui-même (pas
  applicatif) : la fausse KV du nouveau test omettait les entrées
  `sourceurl:<hash>` de déduplication qu'`upsertSource()` utilise pour
  retrouver la fiche existante — sans elles, chaque appel créait un
  tout nouvel enregistrement au lieu de mettre à jour l'original,
  masquant le vrai correctif derrière un faux échec de test.
- 20 nouvelles vérifications (`verify-cron-staleness-fix.mjs`) —
  reproduisant précisément le scénario signalé : une chaîne déjà
  connue dont le flux se met à échouer conserve son historique, voit
  sa date mise à jour et son statut d'erreur signalé, sans jamais
  perdre nom/fournisseur/format/`channelId` déjà connus. 76/76 scripts
  verts.

## 1.7.16
Trois ajustements sur l'onglet Content, renommé "Programmes".

- **Renommage** — le bouton d'onglet affiche "Programmes" au lieu de
  "Content". Identifiants internes (`data-tab="content"`,
  `id="contentTabBtn"`, `activateTab('content')`) délibérément
  inchangés — changement minimal, seul le texte visible évolue.
- **Réordonnancement** — sélecteur de période et options de
  comparaison passent avant le sélecteur de titre, plus fidèle à la
  vraie dépendance (la période détermine quels titres apparaissent
  dans la liste, pas l'inverse). Corrigé au passage un texte d'aide
  devenu obsolète depuis 1.7.4 ("2+ diffusions") qui ne reflétait plus
  le comportement réel du filtrage.
- **Correctif — la sélection ne se perd plus au changement de
  période** : remplacer le HTML d'un `<select>` ne conserve jamais la
  sélection précédente (le navigateur retombe sur la première
  option), donc changer la période effaçait silencieusement le titre
  choisi. `refreshContentTitleList()` capture désormais la sélection
  avant reconstruction, la restaure après (ajout défensif si le titre
  n'apparaît plus dans la nouvelle période), puis recharge son analyse
  pour la nouvelle période — le contenu affiché change (la période a
  changé), mais le titre choisi reste le même. Le second sélecteur
  (comparaison de deux titres) bénéficie de la même correction.
- 18 nouvelles vérifications, dont un cas volontairement piégeux : un
  titre absent de la nouvelle liste doit quand même rester sélectionné
  et afficher "Aucune diffusion" proprement plutôt que d'être
  silencieusement abandonné. 76/76 scripts verts.

## 1.7.14
Optimisation de performance — le chargement de la grille "Chaînes
mémorisées" était très lent (signalé par Cédric). Livré en 1.7.x
plutôt qu'en 1.8.0 : c'est un correctif indépendant du chantier MCP à
venir, pas son premier changement.

**Cause trouvée** : `listSources()` (`models/sources.js`) lisait
chaque chaîne mémorisée depuis KV dans une boucle séquentielle —
`for (const id of ids) { await kv.get(...) }` — une lecture KV
attendue avant de passer à la suivante. Avec des dizaines de chaînes,
chacune ajoutant sa propre latence réseau, le temps total se
cumulait au lieu de se chevaucher.

- **`listSources()`** — lectures KV parallélisées via `Promise.all`
  plutôt qu'une boucle séquentielle. Aucune dépendance d'ordre entre
  la lecture de différentes fiches de chaîne, rien ne justifiait le
  séquentiel. La logique de déduplication auto-réparatrice, le tri, et
  le nettoyage des doublons obsolètes restent identiques — seule la
  façon de RÉCUPÉRER les données a changé, pas ce qui en est fait
  ensuite.
- **`listUsers()`** (`models/users.js`) — même bug trouvé en vérifiant
  le reste de la base de code pour des motifs similaires ("quelques
  optims" au pluriel), même correctif appliqué.
- Le seul autre point trouvé avec une boucle `await` séquentielle
  (`refreshAllChannels`, la tâche cron de rafraîchissement) a été
  délibérément laissé tel quel : c'est un job d'arrière-plan qui fait
  de vrais appels réseau externes + écritures D1 par chaîne, pas une
  lecture de données déjà connues — paralléliser des fetch externes
  comporte de vrais risques (limites de sous-requêtes Workers,
  surcharge des fournisseurs EPG externes) que la lecture KV parallèle
  n'a pas, et ce n'était de toute façon pas la source du ralentissement
  signalé (job cron, pas chargement de page).
- Côté client, confirmé qu'aucun N+1 n'existe en parallèle : la grille
  se peuple depuis un seul appel `/sources`, aucune requête
  supplémentaire par tuile.
- 10 nouvelles vérifications (`verify-sources-users-parallel-fetch.mjs`)
  — dont un test de performance réel avec une fausse KV à latence
  simulée (20ms par lecture), prouvant le parallélisme plutôt que de
  se contenter de vérifier la justesse du résultat. Sur 25 chaînes :
  48ms mesurés contre 500ms attendus en séquentiel — un gain d'environ
  10x en conditions de test. Correctness préservée : déduplication,
  tri, nettoyage des entrées obsolètes, tous re-testés après le
  changement. 75/75 scripts verts.

## 1.7.13
Généralisation des sparklines (1.7.12) aux onglets Analyse et Ads —
"quand c'est possible et pertinent".

**Ads : délibérément exclu.** Le Ad Load Profile a déjà
`adLoadTrendChart`, un graphique de tendance détaillé (par jour, sur
toute la période importée) directement sous ses KPI. Ajouter des
sparklines aux mêmes tuiles ("Avails/jour", "Avails/heure" — dérivées
de la même série déjà chartée) aurait dupliqué une information déjà
visible dans le même écran, pas ajouté de la valeur. Décision
documentée plutôt qu'appliquée mécaniquement — l'instruction
demandait explicitement "quand c'est pertinent".

**Analyse (ADN chaîne) : généralisé.**

- **`GET /channel-dna-trend`** (`routes/programs.js`) — une série de N
  semaines consécutives se terminant à la semaine actuellement
  sélectionnée. Une seule requête D1 couvrant tout l'intervalle, puis
  `buildDna()` appelé une fois par semaine sur le sous-ensemble déjà
  en mémoire — réutilise la logique d'agrégation déjà testée plutôt
  qu'une implémentation parallèle allégée, acceptable à cette échelle
  (une poignée de semaines). Semaine uniquement — 90 jours exclu, même
  limitation que la tendance Content (1.7.12) : aucune donnée
  antérieure dans la fenêtre de rétention de 90 jours pour construire
  une "période précédente".
- **Bug de champ trouvé et corrigé avant même d'écrire les tests** :
  la première version calculait `repeat_airtime_pct` (le chiffre du
  pied de carte, pondéré par la durée) au lieu de
  `repetition_rate_pct` (le chiffre affiché en gros dans la tuile
  "Taux de rediffusion", pondéré par occurrence) — la sparkline doit
  suivre le même nombre que la valeur affichée, pas un champ au nom
  proche mais différent.
- **Sparklines sur 3 tuiles** : "Taux de rediffusion", "Concentration
  du catalogue", "Ampleur du catalogue" — pas "Format typique", une
  durée typique de créneau ne trend pas aussi naturellement qu'un
  compte ou un taux.
- **Mode "Ce relevé" exclu** — un check en direct est un instantané
  ponctuel, pas un intervalle hebdomadaire répétable ; aucune
  "semaine précédente" comparable n'existe pour cette vue.
- **`dnaRefresh()`** récupère désormais la tendance en parallèle de
  l'ADN principal (`Promise.all`), jamais en la chaînant après — même
  discipline que Content : un échec du fetch tendance ne bloque ni ne
  casse jamais l'affichage principal déjà réussi.
- **Trois régressions trouvées et corrigées** — toutes le même bug de
  test : chaque fichier comptait le nombre exact de fetch déclenchés
  par un rafraîchissement en mode semaine, s'attendant à 1 seul ; avec
  le fetch de tendance désormais parallèle, un rafraîchissement en
  déclenche légitimement 2. Corrigé dans `verify-analyse-enhancements.mjs`,
  `verify-channel-only-mode.mjs`, `verify-dna-selector.mjs`.
- 21 nouvelles vérifications (14 côté route dans
  `verify-dna-trend-route.mjs`, 7 côté rendu dans
  `verify-dna-sparklines.mjs`). 74/74 scripts verts.

## 1.7.12
Sparklines dans les tuiles KPI d'Exposure — suite logique de la
comparaison période sur période (1.7.10) : une fois qu'on peut
comparer deux périodes, une tendance sur plusieurs devient naturelle.

- **`kpiCard()`** (générateur, fragment `doctorRunJs`) étendu avec un
  5ᵉ paramètre optionnel `sparklineSvg` — rétrocompatible avec tous
  les usages existants dans l'app (ADN, Ad Load, etc.), qui continuent
  de fonctionner sans rien changer puisqu'ils n'en passent pas.
- **`renderSparkline(values)`** (`client/content-view.js`) — SVG
  minimal sans dépendance, même convention "SVG, no library" que
  `donutChart` (ADN chaîne). Point final mis en évidence par un petit
  disque (la valeur déjà affichée en gros dans la tuile). Retourne
  une chaîne vide en dessous de 2 points — une ligne à un seul point
  ne veut rien dire — et gère les valeurs toutes identiques (ex.
  zéros constants) sans division par zéro, en rendant une ligne
  plate plutôt que de planter.
- **`GET /channel-content-trend`** (`routes/content.js`) — une série
  de N périodes consécutives (jour ou semaine, 90 jours exclu — même
  limitation que la comparaison période sur période : aucune donnée
  antérieure n'existe dans la fenêtre de rétention de 90 jours pour
  construire une tendance). Une seule requête D1 couvrant tout
  l'intervalle, puis répartition en mémoire par période
  (`buildContentTrend()`) plutôt qu'une requête par période. Plafonné
  à 12 périodes, 7 par défaut.
- **`loadContentIntelligence()`** récupère désormais la tendance **en
  parallèle** du contenu principal (`Promise.all`), jamais en la
  chaînant après — un échec du fetch tendance ne bloque ni ne casse
  jamais l'affichage principal déjà réussi, les sparklines étant
  purement décoratives.
- Sparklines affichées sur **Diffusions** et **Temps d'antenne**
  uniquement — les deux métriques les plus naturellement lisibles
  comme tendance ; les autres KPI (intervalles, ratios, parts en %)
  ne se prêtent pas aussi bien à une ligne temporelle.
- Bug de test trouvé et corrigé en cours de route (pas applicatif) :
  le stub `kpiCard` du fichier de test n'acceptait que 3 paramètres et
  ignorait silencieusement le 5ᵉ — corrigé pour refléter le vrai
  comportement avant de pouvoir écrire des vérifications valables.
- 43 nouvelles vérifications (13 côté calcul, 18 côté route, 12 côté
  client — dont l'intégration bout en bout confirmant le fetch
  parallèle et la dégradation propre en 90j comme en cas d'échec
  réseau). 72/72 scripts verts.

## 1.7.11
Qualité des métadonnées par contenu — nouvelle analyse proposée après
la revue du périmètre de données disponible, dans l'esprit
diagnostic de l'app entière mais zoomée sur un seul titre plutôt que
sur toute la chaîne.

- **Calcul** (`lib/content-intelligence.js`) — étend le parcours déjà
  existant qui construit `details` (une seule passe, pas de
  recalcul) : pour chacun des 5 champs descriptifs (image, sous-titre,
  description, catégorie, langue), compte combien de diffusions du
  titre l'avaient réellement renseigné, sur combien au total. Répond
  à une question que "Détails" seul ne peut pas poser — ce widget
  affiche la première valeur non vide trouvée pour chaque champ, ce
  qui peut faire paraître un titre pleinement décrit même quand le
  fournisseur n'a envoyé un champ donné qu'une fois sur plusieurs
  diffusions.
- **Widget "Qualité des métadonnées"** (`client/content-view.js`) —
  positionné juste après "Détails" (logique narrative : d'abord ce
  qu'on sait du contenu, puis à quel point cette description est
  fiable), réutilise `dnaBarRow` déjà établi ailleurs dans l'app.
- **5ᵉ axe des Pistes d'analyse** — se déclenche sur le champ le moins
  bien renseigné, sous 50%, seulement à partir de 3 diffusions (garde
  d'échantillon minimal, même discipline que chaque autre axe — un
  champ présent ou absent sur une seule diffusion n'est pas un
  motif). Formulé dans le même ton "observation → implication →
  option" que les 4 autres axes, jamais un jugement sur le
  fournisseur.
- 15 nouvelles vérifications (7 côté calcul, 8 côté client — dont un
  scénario où chaque champ est rempli à 100% et un où rien ne l'est
  jamais, pour confirmer l'absence de calcul fantôme dans les deux
  cas extrêmes). 72/72 scripts verts.

## 1.7.10
Trois nouvelles analyses sur l'onglet Content, proposées après une
revue du périmètre de données déjà disponible — pas de nouvelle
migration ni parsing, tout construit sur ce qui existe déjà.

**Environnement publicitaire autour du contenu** — croise les heures
de diffusion du titre avec les données horaires Ad Load déjà
importées (`ad_load_hourly`), plutôt que la pub *dans* le programme
(toujours hors périmètre, aucune donnée `break_start` par programme) :
- `buildContentAdEnvironment()` (`lib/content-intelligence.js`) —
  compare la charge publicitaire moyenne (coupures/heure, durée
  pub/heure) durant les créneaux où ce contenu diffuse habituellement,
  vs la moyenne de toute la chaîne sur la même période. Une même
  tranche horaire comptée une seule fois même si le titre y a diffusé
  deux fois (question posée : "quelle charge pendant CES heures", pas
  "somme par diffusion").
- `GET /channel-content` récupère désormais systématiquement les
  lignes horaires pour la période, sans condition de fournisseur —
  dégrade proprement à `null` pour une chaîne non-OKAST ou sans import.
- Nouveau widget "Environnement publicitaire", entre Séquencement et
  Contexte.

**Comparaison à la période précédente** — case à cocher optionnelle
(aucune requête supplémentaire tant qu'elle n'est pas cochée) :
- Masquée automatiquement en mode 90 jours — aucune "période
  précédente" n'existe dans une fenêtre de rétention de 90 jours ;
  la case est aussi forcée à décochée pour éviter un état coché-mais-
  masqué incohérent.
- Décale la période sélectionnée d'exactement une longueur de période
  en arrière (jour-1, ou semaine-7) et affiche un tableau comparatif
  (diffusions, temps d'antenne, part de chaîne, intervalle de
  rotation) avec écarts.
- Dégrade proprement si le titre n'a pas diffusé lors de la période
  précédente — message explicite, pas un tableau à zéros fabriqués.

**Comparaison de deux titres** — case à cocher optionnelle révèle un
second sélecteur, peuplé automatiquement avec la même liste que le
premier (une seule requête, deux sélecteurs synchronisés) :
- Remplace la vue détaillée habituelle par un tableau comparatif
  compact (5 indicateurs clés) plutôt que de doubler chacun des 9
  widgets — pensé comme un coup d'œil rapide, pas une seconde analyse
  complète.
- Si l'un des deux titres n'a aucune diffusion sur la période, la
  colonne correspondante affiche des tirets avec une note explicite,
  sans faire échouer la comparaison entière.

53 nouvelles vérifications (17 côté calcul/route pour l'environnement
publicitaire, 36 côté client pour les trois fonctionnalités
combinées) ; un bug de test trouvé et corrigé en cours de route (pas
applicatif) : déclenchement d'un événement `change` sur une case à
cocher sans l'avoir cochée au préalable dans le harnais de test.
72/72 scripts verts.

## 1.7.9
Passe d'audit sur tous les widgets de l'onglet Content — redondance,
titres pas assez explicites, incohérences relevées et corrigées.

**Fusion Chronologie → Calendrier** — les deux widgets répondaient à
la même question (quels jours ce contenu a-t-il été diffusé, combien
de fois) sous deux formes redondantes. Chronologie supprimée en tant
que section séparée :
- `renderContentCalendarBlock()` accepte désormais aussi `timeline`
  en second paramètre — les horaires exacts de chaque diffusion
  apparaissent au survol d'une case, seule valeur ajoutée que
  Chronologie apportait et que Calendrier n'avait pas.
- **Cas limite géré explicitement** : une période d'un seul jour
  (`range=day`) ne produit plus une grille vide masquée — elle
  affiche désormais une ligne récapitulative avec les horaires réels,
  préservant le seul rôle unique que Chronologie remplissait pour ce
  mode.
- CSS mort nettoyé (`.content-intel-timeline*`, 3 règles).

**Titres traduits** — "Exposure" → "Exposition", "Dayparts" →
"Tranches horaires", "Scheduling pattern" → "Séquencement" : l'onglet
mélangeait titres anglais et français sur un même écran.

**Parenthèses anglaises redondantes retirées** — "Avant (lead-in)" →
"Avant", "Après (lead-out)" → "Après", "Enchaînées (back-to-back)" →
"Enchaînées", "Re-air < 24h" → "Rediffusion < 24h". Un oubli trouvé en
vérifiant deux fois : la tooltip du bloc Contexte contenait encore
"(lead-in)"/"(lead-out)" après le premier passage.

**Tooltips manquantes ajoutées** — en-tête "Exposition", "Plus court
écart" / "Plus long écart" (Rotation). Le bloc "Détails" a désormais
son propre titre de section — c'était le seul widget de l'onglet à
n'en avoir aucun.

**Ambiguïté durée clarifiée** — `details.duration_minutes` (une seule
occurrence, la première trouvée) et "Durée type" dans Séquencement
(une vraie moyenne calculée) pouvaient diverger et sembler
contradictoires sans rien qui les relie. Le libellé dans "Détails"
précise désormais "(durée observée)" pour éviter toute confusion avec
la moyenne affichée plus bas.

**Bonus non prévu** — une seconde coquille trouvée en corrigeant la
première : "Enchîées" (accent manquant) au lieu de "Enchaînées",
repérée en relisant le code pendant cette passe.

23 vérifications existantes adaptées à la nouvelle structure ; 8
nouvelles (dont le cas limite d'une période d'un jour avec la
préservation des horaires réels). 72/72 scripts verts.

## 1.7.8
**Content Intelligence — Phase 4 (Pistes d'analyse).** Dernière phase
du plan en 7 dimensions — synthèse prescriptive de clôture, sur le
même modèle que les moteurs de recommandations déjà en place pour la
chaîne et l'Ad Load.

- **`buildContentInsights(content)`** (`client/content-view.js`) —
  moteur déterministe à seuils, modelé directement sur
  `buildProgrammingInsights` (ADN chaîne, `dna-view.js`) et
  `buildAdLoadInsights` (`adload-view.js`) : ton systématique
  "observation → implication → option", jamais "erreur → correctif",
  jamais de jugement automatique. Quatre axes, chacun évalué
  seulement si les données sous-jacentes existent réellement (pas de
  comparaison fabriquée sur une baseline absente) :
  - **Rythme de rotation vs baseline chaîne** — ratio médian
    contenu/chaîne, deux variantes mutuellement exclusives (nettement
    plus rapide / nettement plus lente).
  - **Part du temps d'antenne total** occupée par ce contenu.
  - **Concentration sur une tranche horaire** — la tranche où l'écart
    contenu/chaîne est le plus marqué (réutilise `dayparts`, Phase 2).
  - **Pattern d'enchaînement** — bloc/marathon fréquent, ou
    isolement systématique avec garde d'échantillon minimal (pas de
    "systématiquement" sur 1-2 diffusions).
- **`renderContentInsightsBlock()`** — réutilise `dnaCard(...,
  'next-layer-card')`, exactement le même traitement à bordure or que
  les deux moteurs de recommandations déjà en place, plutôt qu'un
  nouveau vocabulaire visuel pour cette troisième instance.
- Une vraie coquille trouvée et corrigée en cours de route :
  "enchâînée" (accent en double) au lieu de "enchaînée", repérée en
  testant le moteur manuellement avant d'écrire les tests permanents.
- **Avec cette phase, les 7 dimensions initialement identifiées comme
  buildables sont désormais toutes couvertes** (Exposure, Rotation,
  Calendar, Dayparts, Scheduling pattern, Context, synthèse). Series
  Usage et l'exposition publicitaire par contenu restent hors
  périmètre — raisons déjà documentées (données non persistées côté
  épisodes / pas encore disponibles côté avails).
- 21 nouvelles vérifications dans `verify-content-intelligence-client.mjs`
  — scénario déclenchant les 4 axes simultanément, chaque variante
  testée séparément (rapide/lente, bloc/isolé), gardes d'échantillon
  et de données manquantes, plafond de 5, cas "rien à signaler" sans
  observation fabriquée. 72/72 scripts verts.

## 1.7.7
Cartouche d'identification de la chaîne (logo, nom, fournisseur,
"Actualiser", lecteur) rendu **persistant** à travers tous les
onglets — auparavant visible uniquement sur l'onglet Analyse.

- **`CHANNEL_HEADER_SLOT`** (`markup/shell.js`) — nouveau `<div
  id="analyseHeaderWrap">`, positionné entre la grille "Chaînes
  mémorisées" et la barre d'onglets, en dehors de tout panneau
  d'onglet. `id="analyseHeaderWrap"` conservé à l'identique (seul
  l'emplacement dans la page a changé, pas l'id que les trois points
  d'écriture ciblent déjà).
- **Trois points de génération ajustés** — `renderReport` (vérification
  en direct) et `loadChannelAnalyse` (sélection depuis la grille)
  écrivent désormais directement dans le nouveau slot plutôt que de
  l'imbriquer dans `analyseHtml`/`#analyseResults`. `refreshChannel`
  ("Actualiser") n'a nécessité **aucune modification** : il ciblait
  déjà `#analyseHeaderWrap` par son id, donc il a fonctionné
  automatiquement une fois l'élément déplacé.
- Aucun ajustement CSS nécessaire — `.analyse-channel-header` avait
  déjà son propre style de carte complet (fond, bordure, padding), pas
  de dépendance à un wrapper `.card` parent.
- `initAnalyseVideoPlayer` fonctionne sans modification (recherche
  globale via `document.querySelector`, pas scopée à l'ancien
  conteneur).
- Deux tests existants corrigés (assertions qui vérifiaient l'ancien
  emplacement dans `#analyseResults`) ; nouveau fichier dédié
  (`verify-persistent-channel-header.mjs`, 7 vérifications) prouvant
  structurellement que le cartouche est un frère de la barre d'onglets
  — pas un enfant d'un panneau — et ne porte pas la classe
  `tab-panel` que la logique de bascule pourrait utiliser pour le
  cacher. 72/72 scripts verts.

## 1.7.6
**Content Intelligence — Phase 3 (Scheduling pattern + Context).**
Suite du plan en 7 dimensions, reprise après la Phase 2.

- **Calcul partagé** (`lib/content-intelligence.js`) — les deux
  dimensions s'appuient sur le même parcours de la grille complète
  (pas seulement les diffusions du titre) : pour chaque diffusion,
  quel programme est immédiatement avant/après dans la grille réelle.
  Recherche par identité d'objet (`Map` clé sur la référence du
  programme, pas re-parsing de dates) plutôt qu'une clé
  date/titre — robuste même si deux diffusions partagent exactement le
  même horaire.
- **Scheduling pattern** (`.scheduling`) — % de diffusions isolées vs
  enchaînées (back-to-back : au moins un voisin immédiat du même
  titre), plus durée type ± écart-type, min/max sur la période.
- **Context** (`.context`) — top-3 titres en lead-in/lead-out (avec
  %), plus le mélange de catégories des voisins avant/après. Dénominateur
  du mélange de catégories = nombre total de tags observés (pas de
  diffusions), même convention que `top_categories` dans `buildDna()`
  puisqu'un programme peut porter plusieurs catégories.
- **Rendu client** — réutilise directement `dnaCard`/`dnaBarRow`
  (référence croisée avec `dna-view.js`, même script final concaténé)
  plutôt qu'un nouveau vocabulaire visuel. Cartes imbriquées dans la
  carte de résultat — même pattern déjà utilisé par l'ADN elle-même
  pour ses propres sections à deux colonnes.
- Les deux dimensions dégradent proprement en l'absence de voisin
  réel (le seul programme de toute la grille, ou une diffusion en
  tout début/fin de période) : pas de crash, pas de voisin fabriqué,
  message explicite côté client.
- 30 nouvelles vérifications (16 dans `verify-content-intelligence.mjs`
  côté calcul — dont un scénario avec une vraie paire back-to-back ET
  une diffusion réellement isolée dans le même jeu de données ; 14 dans
  `verify-content-intelligence-client.mjs` côté rendu). 71/71 scripts
  verts.

## 1.7.5
**Content Intelligence — Phase 2 (Calendar + Dayparts vs Channel
baseline).** Suite du plan en 7 dimensions, reprise après la Phase 1
(Exposure + Rotation).

- **Refactor `lib/dna.js`** — `daypartKeyOf()`, `DAYPART_KEYS`,
  `DAYPART_LABELS` extraits et exportés (auparavant module-locaux,
  logique de seuil horaire inlin\u00e9e dans la boucle principale). Sert
  d\u00e9sormais de source unique de v\u00e9rit\u00e9 pour les fronti\u00e8res de tranches
  horaires (0h/6h/12h/18h), partag\u00e9e entre le calcul par cha\u00eene et le
  nouveau calcul par contenu \u2014 la comparaison "vs cha\u00eene" n'aurait
  aucun sens si les deux c\u00f4t\u00e9s utilisaient des seuils l\u00e9g\u00e8rement
  diff\u00e9rents.
- **Calendar** (`buildContentIntelligence().calendar`) \u2014 une entr\u00e9e
  par jour calendaire dans la p\u00e9riode s\u00e9lectionn\u00e9e, **diffusions \u00e0
  z\u00e9ro incluses explicitement** (m\u00eame discipline que le croisement
  EPG\u00d7Ads d\u00e9j\u00e0 livr\u00e9) \u2014 un jour sans diffusion est un vrai z\u00e9ro, pas
  une entr\u00e9e omise. Regroup\u00e9 en semaines c\u00f4t\u00e9 client
  (`groupCalendarIntoWeeks`), avec distinction stricte entre une case
  vide (hors p\u00e9riode, ex. la p\u00e9riode commence un mercredi) et un vrai
  z\u00e9ro (dans la p\u00e9riode, aucune diffusion ce jour-l\u00e0) \u2014 les deux
  auraient l'air identiques sans cette distinction. Grille masqu\u00e9e
  enti\u00e8rement pour une p\u00e9riode d'un seul jour (pas significatif comme
  "calendrier"). Couleur relative au maximum observ\u00e9 dans la p\u00e9riode,
  m\u00eame logique que la heatmap horaire Ad Load (`HM_RAMPS`, couleurs
  r\u00e9utilis\u00e9es directement).
- **Dayparts** (`buildContentIntelligence().dayparts`) \u2014 r\u00e9partition
  du temps d'antenne de CE contenu sur les 4 tranches (nuit/matin/
  apr\u00e8s-midi/soir\u00e9e), pond\u00e9r\u00e9e par la dur\u00e9e, compar\u00e9e \u00e0
  `channel_pct` (r\u00e9utilise directement `daypart_profile` d\u00e9j\u00e0 calcul\u00e9
  par `buildDna()` pour la baseline rotation \u2014 aucun calcul suppl\u00e9mentaire
  n\u00e9cessaire c\u00f4t\u00e9 cha\u00eene). Les 4 tranches sont toujours pr\u00e9sentes m\u00eame
  \u00e0 z\u00e9ro, jamais omises.
- Les deux dimensions respectent le s\u00e9lecteur de p\u00e9riode d\u00e9j\u00e0 en
  place (jour/semaine/90j) comme tous les autres widgets de l'onglet
  \u2014 d\u00e9gradation naturelle sur une p\u00e9riode courte plut\u00f4t qu'un
  traitement sp\u00e9cial.
- 26 nouvelles v\u00e9rifications (14 dans `verify-content-intelligence.mjs`
  c\u00f4t\u00e9 calcul, 12 dans `verify-content-intelligence-client.mjs` c\u00f4t\u00e9
  rendu, dont le regroupement en semaines avec p\u00e9riode d\u00e9marrant un
  mercredi \u2014 cases vides sur les deux bords v\u00e9rifi\u00e9es explicitement).
  71/71 scripts verts.

## 1.7.4
Correctif — la liste de titres de l'onglet Content restait toujours
calée sur 90 jours, peu importe la période choisie dans le sélecteur.
Choisir "un jour" pouvait proposer des titres qui n'avaient même pas
été diffusés ce jour-là.

**Cause** : `refreshContentTab()` peuplait le sélecteur en interrogeant
toujours `/channel-dna?range=90d` (`most_repeated`), jamais la période
réellement sélectionnée dans `contentRangeSelect`.

- **`GET /channel-content-titles`** (`routes/content.js`) — nouvelle
  route dédiée, partage sa résolution de plage
  (`resolveContentRange()`, factorisée) avec `/channel-content` — les
  deux ne peuvent donc plus jamais diverger sur ce que "jour" ou
  "semaine" signifie.
- **`listContentTitles()`** (`lib/content-intelligence.js`) — liste
  tous les titres distincts sur la période, **sans** le filtre
  "count > 1" de `most_repeated` : un titre diffusé une seule fois ce
  jour-là reste tout à fait valide à sélectionner (l'Exposure seule
  reste pertinente même sans rotation à montrer). Plafonné à 200
  titres, triés par nombre de diffusions décroissant.
- **`refreshContentTitleList()`** (`client/content-view.js`) —
  remplace l'ancien fetch fixe sur `/channel-dna`. Rappelée à chaque
  changement de période (sélecteur, date, "Aujourd'hui"), pas
  seulement au chargement initial de la chaîne. Vide aussi
  `#contentResults` à chaque rappel — le titre précédemment
  sélectionné peut ne plus exister du tout sur la nouvelle période.
- Bug trouvé en cours de refactor (pas encore livré, corrigé avant
  release) : les écouteurs des contrôles de période, câblés une seule
  fois (`data-wired`), fermaient sur le `channelId` du tout premier
  appel de `refreshContentTab()` plutôt que sur la chaîne
  effectivement active — changer de chaîne aurait silencieusement
  rechargé les titres de l'ancienne. Corrigé en lisant
  `select.dataset.channelId` (réécrit à chaque appel) au moment du
  déclenchement plutôt que la variable fermée par la closure.
- 25 nouvelles vérifications dans `verify-channel-content-route.mjs`
  (dont le cas exact du rapport : Aug 12 avec 2 titres réels vs Aug 13
  avec un seul, prouvant que la liste dépend bien de la période) ;
  tests client existants adaptés pour la nouvelle architecture.
  71/71 scripts verts.

## 1.7.3
Fiche détaillée du contenu (image, titre, sous-titre, genre/durée,
description, liste des diffusions) ajoutée sous le sélecteur de
l'onglet Content — réutilise fidèlement le composant déjà utilisé pour
"Programmes les plus rediffusés" plutôt que d'en construire un nouveau.

- **`buildContentIntelligence()`** (`lib/content-intelligence.js`)
  renvoie désormais aussi `details` : image, sous-titre, description,
  catégorie, langue, durée, liste complète des diffusions (start/end).
  Rempli à partir de la première occurrence non vide pour chaque
  champ — même convention que `titleDetails` dans `buildDna()` (les
  rediffusions d'un même titre ne portent pas toujours les mêmes
  champs). Portée sur la période sélectionnée, pas figée sur 90 jours
  — cohérent avec les KPI Exposure/Rotation affichés juste à côté.
- **`renderContentDetailsBlock()`** (`client/content-view.js`) —
  réutilise directement les classes CSS déjà utilisées par le panneau
  déplié de "Programmes les plus rediffusés" (`.tl-details*`,
  `.repeated-airings`), pas un nouveau composant parallèle. Seule
  différence : toujours affiché ici (pas de bouton dépli/repli, le
  titre étant déjà le sujet même de cet onglet). Liste des diffusions
  plafonnée au même seuil que la liste ADN (`MAX_AIRINGS_SHOWN`,
  12), avec la même note "+N de plus" au-delà.
- Inséré dans `renderContentIntelligenceBody`, juste sous la note de
  troncature éventuelle et avant la section Exposure — répond
  directement à "en dessous du sélecteur".
- 42 nouvelles vérifications (11 dans `verify-content-intelligence.mjs`
  pour le remplissage `details` côté serveur, dont un scénario
  reproduisant fidèlement l'exemple montré — "Jeanne Weber l'ogresse
  de la Goutte d'Or" ; 20 dans `verify-content-intelligence-client.mjs`
  pour le rendu, y compris les cas limites : pas d'image, pas de
  catégorie, pas de sous-titre, plus de 12 diffusions). 71/71 scripts
  verts.

## 1.7.2
Sélecteur de période (jour/semaine/90j) ajouté à l'onglet Content —
pilote la requête `/channel-content`, même style et comportement que
le sélecteur de l'ADN (`dna-scope-row` réutilisé tel quel).

- **`range=day`** ajouté à `GET /channel-content` (`routes/content.js`)
  — nouveau, `/channel-dna` n'a pas d'équivalent (son propre sélecteur
  n'offre que "ce relevé" / semaine / 90j). Paramètre `date` (ISO,
  YYYY-MM-DD), résolu en fenêtre de 24h UTC exacte, même convention de
  troncature que `lib/adload.js` et `lib/daily-epg-profile.js`.
- **`buildContentUrl()`** (`client/content-view.js`) — point unique qui
  transforme l'état courant du sélecteur en chaîne de requête ; tous
  les widgets de l'onglet (aujourd'hui Exposure + Rotation, les
  suivants plus tard) le liront de la même façon plutôt que de
  réimplémenter chacun leur propre gestion de plage.
- **`contentRangeSelect` + `contentDatePick` + `contentTodayBtn`**,
  câblés dans `refreshContentTab()` — chacun une seule fois (garde
  `data-wired`, ces éléments persistent à travers les rappels
  contrairement aux options du sélecteur de titre). Basculer sur 90j
  masque le sélecteur de date et le bouton "Aujourd'hui" (rien à
  choisir) ; en revenir vers jour/semaine les réaffiche et réinitialise
  la date selon la bonne convention. En mode semaine, saisir une date
  manuellement la recale sur le lundi de sa semaine — même
  comportement que `dnaWeekStart` dans l'ADN.
- **`window.goToContentIntelligence`** ne réinitialise plus la
  période — clique un titre depuis "Programmes les plus rediffusés"
  garde le jour/semaine/90j déjà en cours plutôt que de l'écraser.
- Bug de test trouvé et corrigé en cours de route (pas un bug
  applicatif) : le faux DOM des tests n'initialisait pas `value: ''`
  par défaut sur les éléments, contrairement à un vrai `<input>`.
- 20 nouvelles vérifications dans `verify-content-intelligence-client.mjs`
  et 5 dans `verify-channel-content-route.mjs` (dont la résolution
  exacte de la fenêtre 24h pour `range=day`). 71/71 scripts verts.

## 1.7.1
Content Intelligence déplacé dans son propre onglet dédié, avant Ads,
avec un sélecteur de titre en premier élément — remplace l'ancien
panneau imbriqué dans "Programmes les plus rediffusés".

- **Nouvel onglet "Content"** (`markup/tab-content.js`), entre Analyse
  et Ads. Caché entièrement tant qu'aucune chaîne n'est chargée (rien
  à sélectionner sinon), sur le même principe que l'onglet Ads
  (`refreshContentTab()`, calqué sur `refreshAdsTab()`) — sauf que
  l'éligibilité ici ne dépend que de la présence d'un `channelId`, pas
  d'une condition OKAST (n'importe quelle chaîne a de la
  programmation à analyser, contrairement à l'Ad Load).
- **Sélecteur en premier** — peuplé à partir de `most_repeated` déjà
  calculé par `/channel-dna?range=90d` (aucun nouvel endpoint requis
  juste pour lister des titres). Écouteur de changement câblé une
  seule fois, jamais empilé même si `refreshContentTab()` est rappelée
  plusieurs fois (changement de chaîne) — le `<select>` lui-même
  persiste across les rappels, seules ses options sont reconstruites.
- **Second point d'entrée conservé** — cliquer un titre dans
  "Programmes les plus rediffusés" (ADN) bascule maintenant vers
  l'onglet Content et présélectionne exactement ce titre
  (`window.goToContentIntelligence`), plutôt que d'ouvrir un panneau
  imbriqué sur place. Ajout défensif du titre au sélecteur s'il n'y
  figure pas déjà — l'onglet Content interroge toujours sur 90 jours,
  alors que le sélecteur de plage de l'ADN peut être sur "Ce relevé"
  ou "Une semaine" au moment du clic, donc les deux listes de titres
  ne sont pas strictement garanties identiques.
- Ancien `window.showContentIntelligence` et panneau `.content-intel-panel`
  imbriqué supprimés — CSS mort nettoyé en même temps.
- Quatre fichiers de test existants corrigés en cours de route
  (`verify-analyse-e2e.mjs`, `verify-channel-picker.mjs`,
  `verify-check-d1-preview.mjs`) — ils composaient leur propre
  mini-bundle sans `CONTENT_VIEW_JS`, cassés par la nouvelle référence
  croisée `refreshContentTab`. Réécriture complète de
  `verify-content-intelligence-client.mjs` pour la nouvelle
  architecture (30 vérifications, y compris un faux `<select>` avec
  de vraies options/valeur pour tester la présélection). 71/71
  scripts verts.

## 1.7.0
**Content Intelligence — Phase 1 (Exposure + Rotation).** Nouvelle
dimension d'analyse par CONTENU plutôt que par chaîne, sur la base
d'une feuille de route en 7 dimensions. Bump minor sur instruction
explicite de Cédric.

Vérification faite avant de trancher le périmètre : les numéros
d'épisode sont parsés uniquement pour le format XMLTV générique
(`xmltv_ns`), jamais pour Playout ni OKAST JSON, et **ne sont jamais
persistés en D1** (`insertPrograms` ne les écrit pas) — confirmé en
lisant le code, pas supposé. Six des sept dimensions du document
d'origine sont buildables immédiatement avec les données déjà
persistées ; la 7ᵉ (Series Usage — couverture/séquençage d'épisodes)
ne l'est pas, faute de schéma. L'exposition publicitaire par contenu
reste hors périmètre pour la même raison que la pression horaire :
nécessite `break_start`/`break_duration`, pas encore disponibles.

- **`lib/content-intelligence.js`** — nouvelle fonction pure,
  compagnon de `buildDna()` (par chaîne) plutôt que son remplacement.
  Pour un titre donné (correspondance insensible à la casse, même
  convention que `unique_title_count`/`most_repeated`) :
  - **Exposure** — diffusions, temps d'antenne cumulé, part du temps
    d'antenne total de la chaîne, jours actifs / jours de la période,
    première et dernière diffusion.
  - **Rotation** — écarts entre diffusions consécutives du même
    titre : médian, le plus court, le plus long, % sous 6h, % sous
    24h. `null` explicite (pas un zéro fabriqué) si une seule
    diffusion — aucun écart possible.
  - **Chronologie** — diffusions group\u00e9es par jour, pour la
    visualisation en points par diffusion c\u00f4t\u00e9 client.
  - **Baseline chaîne** — réutilise l'intervalle médian de
    rediffusion déjà calculé par `buildDna()` (agrégé sur tous les
    titres) pour la comparaison "vs chaîne", plutôt que de dupliquer
    ce calcul une seconde fois.
- **`GET /channel-content`** (`routes/content.js`) —
  `channel_id`/`title`/`range` (week ou 90d), même convention de
  résolution de plage que `/channel-dna`, mêmes garanties d'accès
  (`channelForbidden`, tous paliers d'authentification).
- **Point d'entrée** — bouton "Voir l'analyse complète" ajouté dans le
  panneau déjà existant "Programmes les plus rediffusés" (ADN, onglet
  Analyse) — chargement paresseux au premier clic (pas une requête
  par ligne affichée), simple bascule ensuite sans nouveau
  chargement. Choisi comme point d'entrée initial sur confirmation
  explicite ; un second point d'entrée (onglet dédié avec recherche
  de titre) reste envisagé pour plus tard.
- 39 nouvelles vérifications réparties sur trois fichiers de test
  (`verify-content-intelligence.mjs`,
  `verify-channel-content-route.mjs`,
  `verify-content-intelligence-client.mjs`) — y compris un cas limite
  trouvé et couvert en cours de route (deux diffusions au même
  timestamp exact ne doivent pas produire un écart de rotation nul
  fabriqué). 71/71 scripts verts.

## 1.6.16
Piste "week-end vs semaine" — préparée en avance, comme demandé,
plutôt que d'attendre d'avoir assez de semaines de données.

- **Axe 5 dans "Pistes publicitaires"** — compare la charge théorique
  moyenne en semaine vs le week-end. Contrairement aux axes de
  corrélation EPG (seuil : 3 jours par groupe), celui-ci est
  volontairement bien plus strict : **8 semaines distinctes minimum**
  couvertes par la période importée, pas juste un nombre de jours —
  un week-end/semaine est li\u00e9 à un cycle hebdomadaire, donc avec
  seulement 2-3 week-ends dans l'échantillon, un seul samedi
  atypique pourrait ressembler à "le motif" alors que ce n'en est pas
  un. Sur le vrai fichier de référence (22 jours, 4 semaines), cet axe
  reste **silencieux** — confirmé explicitement par test, y compris
  avec un écart artificiel énorme (15% vs 30%) pour prouver que c'est
  bien le nombre de semaines qui bloque, pas l'écart lui-même.
  S'activera automatiquement, sans nouveau déploiement, dès qu'un
  import couvrira 8 semaines ou plus.
- Décompte des semaines distinctes via le même repère "lundi de la
  semaine" déjà utilisé partout ailleurs dans l'app
  (`snapToMondayIso`/`snapToMondayMs`) — pas une vraie numérotation
  ISO-8601 (qui a ses propres cas limites aux frontières d'année),
  juste un identifiant de cycle stable, suffisant pour ce qu'on en
  fait ici.
- 12 nouveaux tests dans `verify-adload-insights.mjs` — silence
  confirmé à 4 semaines (réel) et à 7 semaines (synthétique, écart
  énorme exprès) ; déclenchement confirmé à exactement 8 semaines,
  dans les deux directions (charge plus forte ou plus faible le
  week-end) ; silence si l'écart est sous le seuil de 2 points même
  avec assez de semaines. 68/68 scripts verts.

## 1.6.15
Croisement EPG × Ad Load — la partie identifiée dès la toute première
analyse comme "là où ça devient vraiment intéressant" : même sans
timestamps individuels par avail, la charge publicitaire agrégée par
jour peut se croiser avec la structure de programmation du même jour,
pour voir si la pression pub suit la grille ou lui est indépendante.

- **`lib/daily-epg-profile.js`** — nouvelle fonction de profilage EPG
  légère, dédiée, calculée par jour : créneau moyen, titres uniques,
  catégorie dominante (par minutes, pas par occurrence). Délibérément
  PAS un appel répété à `buildDna()` (trop coûteux — franchise
  grouping, architecture de grille, histogrammes adaptatifs : rien de
  tout ça n'est nécessaire ici) — un seul passage de bucketing par
  jour, puis un passage léger par bucket.
- **Jointure serveur, dans la même réponse** — `handleGetAdLoad` et
  `handleImportAdLoad` (`routes/adload.js`) renvoient désormais tous
  les deux `epg_daily`, aligné par index sur `stats.series` (mêmes
  dates, même ordre, garanti côté serveur — le client n'a jamais à
  faire correspondre deux tableaux de dates lui-même). Factorisé dans
  `buildAdLoadResponsePayload()`, partagé entre les deux routes — un
  bug trouvé en cours de route : seul le GET calculait `epg_daily` au
  départ, laissant le tableau de croisement vide juste après un import
  jusqu'au prochain chargement de page.
- **Nouvelle carte "EPG × charge publicitaire"** dans l'onglet Ads —
  une ligne par jour importé : créneau moyen, titres uniques,
  catégorie dominante, avails/heure, charge théorique. Distingue
  strictement "aucun programme EPG persisté ce jour-là" (tirets) d'une
  vraie valeur — jamais confondus.
- **Deux nouvelles pistes corrélationnelles** dans "Pistes
  publicitaires" — longueur de créneau vs charge, et diversité du
  catalogue vs charge. Comparaison par répartition médiane (jours
  "courts"/"longs" ou "répétitifs"/"diversifiés"), seuil minimum de 3
  jours par groupe pour éviter de lire du bruit comme un motif,
  toujours formulées "corrélation observée sur cette période, pas une
  causalité prouvée". Volontairement pas encore implémentés : "sport
  vs documentaire" (nécessite un nom de catégorie qui varie par
  chaîne/fournisseur, pas généralisable) et "week-end vs semaine"
  (nécessite plusieurs semaines complètes pour être fiable — même
  prudence déjà appliquée à la détection de motifs hebdomadaires
  ailleurs dans ce projet).
- Trois nouveaux fichiers de test (`verify-daily-epg-profile.mjs`,
  `verify-epg-adload-cross-reference.mjs`,
  `verify-adload-epg-crossref-client.mjs`, 60 vérifications au total).
  Plusieurs bugs trouvés en cours de route, tous dans les tests
  eux-mêmes (pas dans le code livré) : mauvais appariement d'index
  lors de la construction de scénarios corrélés synthétiques, et un
  seuil de corrélation inatteignable avec le vrai fichier de référence
  (charge trop peu variable sur 22 jours — corrigé en utilisant une
  série synthétique à amplitude plus large pour prouver le mécanisme).
  68/68 scripts verts.

## 1.6.14
Correctifs sur l'onglet Check — bouton "+" qui ne faisait rien, et
zone "Analyser une source EPG" inutilisable pour un utilisateur lecteur.

- **Bouton "+" (nouvelle chaîne)** — ne faisait que changer d'onglet
  sans rien vider, donnant l'impression de ne "rien faire" si une
  chaîne précédente était encore affichée (URL, contenu collé,
  résultats, aperçu D1 tous encore visibles). Nouveau
  `resetCheckForm()`, appelé systématiquement au clic : remet à zéro
  le sélecteur de source, l'URL, le contenu collé, la ligne de statut,
  et cache/vide les résultats et l'aperçu D1. Toujours réservé à
  `CAN_ADD_CHANNELS` (visible uniquement pour l'admin ou un
  utilisateur explicitement autorisé à ajouter des chaînes), aucun
  changement sur ce point.
- **Zone "Analyser une source EPG" en lecture seule pour un lecteur**
  — remplace `#checkNoAddPermission` (un message d'impasse renvoyant
  vers la grille) par `#checkReadOnlyForm`, un vrai panneau
  fonctionnel : URL du flux enregistré affichée en lecture seule +
  bouton "Analyser". Se peuple automatiquement dès qu'une chaîne est
  sélectionnée depuis la grille de chaînes mémorisées
  (`selectSourceInCheckForm` alimente maintenant les deux panneaux en
  parallèle, qu'il soit visible ou non — la visibilité reste un choix
  CSS piloté par `canAddChannels`, pas une branche logique séparée).
  Les deux boutons ("Analyser" du formulaire complet et celui du
  panneau lecture seule) déclenchent désormais la même fonction
  partagée `runAnalysis(url, raw)` plutôt que du code dupliqué, et se
  désactivent/réactivent ensemble pendant une requête en cours.
- Bug trouvé en cours de route : les deux gestionnaires de clic ne
  renvoyaient pas la promesse de `runAnalysis` (fire-and-forget) —
  corrigé (`() => runAnalysis(...)` plutôt qu'un corps de bloc sans
  `return`), plus correct et plus facile à tester.
- Nouveau test permanent `verify-check-form-reset-and-readonly.mjs`
  (21 vérifications) — vidage effectif des champs au clic sur "+",
  peuplement du panneau lecture seule, requête réelle déclenchée avec
  la bonne URL, désactivation synchronisée des deux boutons. 65/65
  scripts verts.

## 1.6.13
Correctif visuel — "Pistes publicitaires" utilise maintenant le même
design que "Pistes de programmation" (DNA) : carte à part entière avec
bordure or (`next-layer-card`), plutôt qu'une sous-section avec une
simple bordure supérieure imbriquée dans la carte Ad Load Profile.

- **`adLoadInsightsCard(stats)`** remplace `adLoadInsightsBody(stats)`
  — même construction que `dnaCard('Pistes de programmation', ...,
  'next-layer-card')` côté DNA, pour une cohérence visuelle entre les
  deux moteurs de recommandations plutôt qu'un qui ressemble à un
  ajout secondaire et l'autre à une carte de premier rang.
- Nouveau conteneur `#adLoadInsightsWrap`, rempli en même temps que
  les KPI (`adLoadRefresh` et le gestionnaire d'import réussi) —
  même schéma que `#adLoadBody` : la carte est remplie de façon
  asynchrone dès que `stats` est disponible.
- CSS `.ad-load-insights` (bordure supérieure simple) retiré, devenu
  inutile — le style `next-layer-card` gère tout.
- **Bug de test trouvé en cours de route** : deux fichiers de test
  composant leur propre bundle minimal ne définissaient pas `dnaCard`
  (jamais nécessaire avant que les Pistes publicitaires ne l'utilisent)
  — un import réussi avec au moins une observation aurait levé une
  `ReferenceError`, silencieusement absorbée par le `catch` du
  gestionnaire d'import et affichée comme "Erreur réseau" au lieu du
  bon message. Corrigé en ajoutant un stub `dnaCard` fidèle à
  l'implémentation réelle dans ces deux fichiers de test. 64/64
  scripts verts.

## 1.6.12
Onglet "Ads" dédié + moteur de recommandations "Pistes publicitaires".

- **Onglet Ads** — tout ce qui concerne la publicité (profil, inventaire
  de spots, pression horaire, recommandations) vit désormais dans son
  propre onglet, entre Analyse et Users, plutôt que dans une longue
  pile de cartes en bas de l'onglet Analyse. `refreshAdsTab()`
  centralise la logique dans un seul endroit : rendu dans
  `#adsResults`, bascule de la visibilité de l'onglet, et redirection
  automatique vers Analyse si l'onglet Ads était actif et devient
  inéligible (changement de chaîne vers une non-OKAST alors qu'on
  regardait l'onglet Ads — sinon on se retrouverait sur un onglet cach\u00e9
  affichant du contenu p\u00e9rim\u00e9). **Onglet enti\u00e8rement cach\u00e9** si la
  cha\u00eene affich\u00e9e n'est pas produite par OKAST (m\u00eame condition
  `isOkastChannel` qu'avant, d\u00e9sormais appliqu\u00e9e \u00e0 la visibilit\u00e9 de
  l'onglet plut\u00f4t qu'\u00e0 une carte). Les trois points d'entr\u00e9e de
  l'Analyse (check en direct, s\u00e9lection d'une cha\u00eene m\u00e9moris\u00e9e,
  "Actualiser") appellent tous `refreshAdsTab()` au lieu de dupliquer
  cette d\u00e9cision chacun de leur c\u00f4t\u00e9.
- **"Pistes publicitaires"** — nouvelle section de recommandations,
  m\u00eame discipline que le moteur DNA existant (observation \u2192
  implication \u2192 option, jamais "erreur \u2192 correctif", jamais un
  jugement de valeur automatique). Quatre axes, calcul\u00e9s uniquement \u00e0
  partir des donn\u00e9es quotidiennes d\u00e9j\u00e0 disponibles (jamais des chiffres
  d'inventaire d\u00e9riv\u00e9s, qui d\u00e9pendent d'une longueur de spot choisie
  \u00e0 la vol\u00e9e et changeraient de formulation \u00e0 chaque s\u00e9lection) :
  - **Stabilit\u00e9 de la dur\u00e9e d'avail** \u2014 signal si la variation de charge
    vient du nombre d'avails ou de leur dur\u00e9e (seuil : \u00e9cart-type
    relatif < 3%)
  - **Marge par rapport \u00e0 un rep\u00e8re r\u00e9glementaire courant** \u2014 mention
    informative du plafond de 20% de la directive SMA europ\u00e9enne
    (deux fen\u00eatres journali\u00e8res, depuis 2018), explicitement pr\u00e9sent\u00e9e
    comme un rep\u00e8re et non un avis juridique, avec le rappel que les
    agr\u00e9gats quotidiens ne permettent pas de v\u00e9rifier le respect r\u00e9el
    par fen\u00eatre horaire (seuil : charge max \u2265 18%)
  - **Variabilit\u00e9 jour \u00e0 jour** \u2014 charge stable ou fluctuante selon les
    jours (seuil : \u00e9cart max-min > 4 points)
  - **Tendance sur la p\u00e9riode** \u2014 premi\u00e8re moiti\u00e9 vs seconde moiti\u00e9 de
    la p\u00e9riode import\u00e9e (seuil : \u00e9cart relatif \u2265 10%, n\u00e9cessite au
    moins 8 jours import\u00e9s pour \u00e9viter de lire du bruit comme une
    tendance)
  Sur le vrai fichier de r\u00e9f\u00e9rence : exactement les 4 observations
  qu'on avait identifi\u00e9es d\u00e8s la toute premi\u00e8re analyse de ce fichier,
  avant m\u00eame que la fonctionnalit\u00e9 n'existe.
- Deux nouveaux fichiers de test (`verify-adload-insights.mjs`,
  `verify-ads-tab.mjs`, 32 v\u00e9rifications au total) + un test existant
  (`verify-refresh-updates-gating.mjs`) r\u00e9\u00e9crit pour la nouvelle
  architecture par onglet plut\u00f4t que l'ancienne carte imbriqu\u00e9e. Bug de
  test trouv\u00e9 en cours de route (`classList.toggle` manquant dans deux
  faux DOM, cass\u00e9 par le nouveau basculement de visibilit\u00e9 d'onglet) et
  corrig\u00e9. 64/64 scripts verts.

## 1.6.11
Arrondi vers le haut dans l'Inventaire de spots + scaffolding complet
pour la pression publicitaire horaire.

- **Arrondi vers le haut** — les 4 KPI de la section "Inventaire
  potentiel de spots" (spots/jour discret, spots/jour continu,
  estimation hebdomadaire, estimation mensuelle) utilisent désormais
  `Math.ceil()` plutôt qu'un arrondi standard à 1 décimale. Sur le vrai
  fichier de référence : 30s → 519 spots/jour (au lieu de 518,4) ; 15s
  → 1037 (au lieu de ~1036,9). Toujours calculé jour par jour puis
  arrondi, jamais l'inverse.
- **Pression publicitaire horaire — structure complète, en attente de
  vraies données** : le fichier SCTE quotidien actuel n'a qu'une ligne
  par jour, donc **aucune information de répartition intra-journée
  n'existe dans ce qui est importé aujourd'hui** — pas une limitation
  technique, une absence de la donnée source elle-même. Toute la
  chaîne est construite en amont de la réception d'un vrai export
  horaire d'OKAST :
  - **`migrations/0005_ad_load_hourly.sql`** — table `ad_load_hourly`,
    une ligne par `(channel_id, date, hour)`, même logique upsert-only
    que la table quotidienne.
  - **`parseAdLoadHourlyCsv()` + `buildAdLoadHeatmap()`**
    (`lib/adload.js`) — format CSV **provisoire, explicitement
    documenté comme tel** (`date, hour, adbreaks_number,
    adbreaks_duration_s`) — calqué sur les conventions de noms de
    colonnes du format quotidien déjà confirmé, faute de mieux tant
    qu'un vrai fichier OKAST horaire n'a pas été vu. À ajuster dès
    réception d'un vrai export, exactement comme le format quotidien
    l'a été en son temps contre `fixtures/ad-load-scte-sample.csv`.
  - **`POST`/`GET /channel-ad-load-hourly`** — mêmes garanties d'accès
    que les routes quotidiennes (`channelForbidden`, tous les paliers
    d'authentification, pas réservé à la clé maître).
  - **Widget client — réutilise fidèlement la heatmap DNA existante**
    (`client/heatmap.js`) : mêmes classes CSS (`.hm-grid-wrap`,
    `.hm-cell`, etc.), même interaction (survol/clic sur une case,
    sélecteur de semaine, bouton "Aujourd'hui"). Couleur relative au
    maximum observé sur la semaine affichée (pas une échelle 0-100
    fixe comme les métriques % de la heatmap DNA — un nombre d'avails
    n'a pas de plafond naturel). Distinction stricte entre "0 avail
    réellement observé" et "aucune donnée importée pour cette heure" —
    la première s'affiche comme un vrai zéro, la seconde comme
    "aucune donnée", jamais confondues.
  - Fixture synthétique (`fixtures/ad-load-hourly-sample.csv`) avec un
    profil jour/nuit délibéré (creux la nuit, pic à 20h) pour prouver
    que la détection de motif fonctionne réellement, en l'absence de
    vrai fichier.
- Deux nouveaux fichiers de test (`verify-adload-hourly.mjs`,
  `verify-adload-heatmap-widget.mjs`, 52 vérifications au total) + un
  bug de tri corrigé en cours de route (comparaison lexicographique
  des heures non zéro-préfixées, "20h" triait avant "8h"). 62/62
  scripts verts.

## 1.6.10
Graphique de tendance Ad Load Profile affiné — jours individuels sur
l'axe X, tooltip d'analyse au survol.

- **Axe X, un jour à la fois** — chaque jour importé reçoit désormais
  sa propre étiquette (jour du mois) sous le graphique, plutôt que
  seulement les dates de début/fin de période. Au-delà de 31 points,
  les étiquettes s'espacent proportionnellement pour rester lisibles
  plutôt que de se chevaucher — la plage complète de dates reste de
  toute façon affichée en toutes lettres juste en dessous du graphique.
- **Tooltip au survol de chaque point** — date, nombre d'avails de ce
  jour avec son écart signé par rapport à la moyenne de la période
  (ex. "+8.8% vs moyenne"), et charge théorique de ce jour. Calculée
  jour par jour à partir des données déjà chargées (`stats.series`),
  aucun aller-retour serveur. Chaque point a un petit disque visible
  plus un disque invisible plus grand (9px) superposé pour une cible
  de survol confortable — le disque visible seul (2.5px) serait trop
  petit à cliquer/survoler précisément. Positionnement de la tooltip
  basé sur les coordonnées réelles de l'événement souris relatives au
  conteneur (pas le système de coordonnées interne du SVG, qui ne
  correspond pas 1:1 aux pixels écran une fois le SVG mis à l'échelle).
- Nouveau test permanent `verify-adload-trend-chart.mjs` (37
  vérifications) — étiquettes journalières épinglées sur les 22 jours
  du vrai fichier, amincissement des étiquettes sur une période longue
  simulée, contenu de la tooltip épinglé sur le jour de pic réel
  (10 août, 123 avails, +8.8%), câblage survol/sortie. 60/60 scripts
  verts.

## 1.6.9
Bouton mute + agrandissement des contrôles du lecteur vidéo.

- **Bouton 🔊/🔇** ajouté entre play/pause et PiP — indépendant des
  deux autres (ne touche ni la lecture ni le PiP). Icône synchronisée
  sur l'événement `volumechange` réel du lecteur, pas juste basculée
  de manière optimiste au clic — reste donc correcte même si le son
  est coupé/rétabli autrement (ex. depuis les contrôles natifs d'une
  fenêtre PiP déjà ouverte). Démarre sur l'icône "son activé",
  cohérent avec `muted: false` (le correctif du son en 1.6.8).
- **Contrôles agrandis** — 22px → 34px de diamètre, police 11px → 15px,
  espacement 6px → 10px. Trop petits pour être confortablement
  cliquables une fois le lecteur affiché à une taille réelle.
- Tests étendus (`verify-video-player.mjs`) : le faux `videojs` simule
  désormais aussi l'état muted et l'événement `volumechange`, en plus
  de paused/play/pause déjà simulés. 59/59 scripts verts.

## 1.6.8
Correctifs sur le lecteur vidéo — pas de son, et clic anywhere trop
ambigu entre lecture et PiP.

- **Son rétabli** — `muted: true` avait été mis par précaution contre
  un son inattendu depuis une vignette minuscule ; corrigé en
  `muted: false`. La lecture ne démarre de toute façon jamais que sur
  un clic explicite (geste utilisateur réel), donc aucune politique de
  navigateur n'exigeait la coupure du son.
- **Contrôles play/pause + PiP séparés, visibles** — l'ancien
  comportement ("clic n'importe où sur la vignette = lecture + PiP en
  même temps") est remplacé par deux vrais boutons superposés, centrés
  sur la vidéo :
  - **▶ / ⏸** — lecture/pause **dans le cartouche**, rien d'autre.
    L'icône reflète l'état réel du lecteur (synchronisée sur ses
    propres événements `play`/`pause`, pas juste basculée de manière
    optimiste au clic).
  - **⛶** — ouvre le Picture-in-Picture natif du navigateur,
    **uniquement** cette action, jamais couplée à la lecture.
  Le conteneur lui-même (`#channelPlayerWrap`) n'a plus aucun
  gestionnaire de clic — seuls les deux boutons sont interactifs.
- Tests réécrits en profondeur (`verify-video-player.mjs`) : un faux
  `videojs` avec un vrai état interne (paused/playing, écouteurs
  `on()` qui se déclenchent réellement) plutôt qu'un simple espion —
  permet de tester le cycle complet clic → état → icône, pas juste
  "la fonction a été appelée". Vérifie explicitement que le bouton
  play ne déclenche jamais le PiP et vice versa. 59/59 scripts verts.

## 1.6.7
Correctif — le lecteur vidéo apparaissait un instant puis disparaissait
(ou changeait brutalement de taille).

**Cause** : video.js a un comportement documenté par défaut — en
l'absence de `width`/`height` explicites dans ses options, il redimen-
sionne le lecteur d'après la résolution native du flux une fois les
métadonnées chargées, écrasant silencieusement toute taille imposée
par CSS seul. Le lecteur s'affichait donc un instant à la petite taille
voulue (CSS `aspect-ratio` + `align-items:stretch`), puis video.js
l'écrasait dès que le manifest HLS finissait de se résoudre.

**Corrigé** — `initAnalyseVideoPlayer` mesure désormais la hauteur
réelle du cartouche (`.analyse-channel-header-main`, via
`getBoundingClientRect()`) et passe des pixels explicites à la fois à
la balise du lecteur (`style.width`/`style.height`, prioritaire sur
n'importe quelle règle CSS) et aux options de video.js (`width`,
`height`) — video.js n'a alors plus de résolution "native" à privilégier
en silence. Repli sur une hauteur fixe raisonnable (60px) si la mesure
échoue (en-tête pas encore posé, ou environnement sans
`querySelector`), plutôt que de transmettre 0 ou `NaN`. Le CSS
`aspect-ratio`/`stretch` reste en place comme apparence de repli avant
l'exécution du script, mais n'est plus la seule ligne de défense.

5 nouveaux tests dans `verify-video-player.mjs` — dimensions exactes
transmises à video.js et à l'élément lui-même, comportement de repli
si la mesure échoue. 59/59 scripts verts.

## 1.6.6
Inventaire potentiel de spots (Ad Load Profile) + repositionnement du
cartouche de chaîne.

- **Inventaire potentiel de spots** — nouvelle section dans Ad Load
  Profile : combien de spots publicitaires standards (60/45/30/15/10s,
  choix manuel via un sélecteur, pas de saisie libre — ce sont les
  seules longueurs réellement vendables) tiennent dans l'inventaire
  d'avails importé. Volontairement nommé "spots potentiels", jamais
  "impressions" — une impression nécessite une donnée d'audience/reach
  qu'on n'a pas ; c'est un chiffre de capacité (offre), pas de
  diffusion. Calculé **jour par jour** (durée d'avails du jour ÷
  longueur de spot, puis moyenne sur la période) plutôt qu'en
  multipliant les deux moyennes déjà affichées entre elles — plus
  rigoureux si le nombre d'avails varie d'un jour à l'autre. Deux
  lectures affichées : discrète (arrondi à l'entier inférieur — le
  nombre réel de spots vendables, un demi-spot n'étant pas sellable)
  et continue (sans arrondi — pour comparer la capacité dans le temps
  sans effet de seuil à chaque frontière de spot), plus des
  extrapolations hebdo/mensuelles clairement annotées comme des
  projections. Recalcul instantané au changement de sélection, aucun
  aller-retour serveur — tout le nécessaire (`avails_duration_s` par
  jour) est déjà dans `stats.series`.
- **Cartouche de chaîne repensé** — badge "UTC" retiré. Bouton
  "Actualiser" déplacé juste à côté de la puce "Fournisseur" (regroupés
  ensemble — tous deux concernent l'état de la source — plutôt
  qu'après les puces période/nombre de programmes). Lecteur vidéo
  repositionné : ce n'est plus un bloc séparé sous la rangée de
  méta-infos, mais un élément à droite du cartouche, **étiré pour
  correspondre à la hauteur réelle du cartouche** (`align-items:stretch`
  en CSS, largeur dérivée de cette hauteur via `aspect-ratio` — pas de
  taille fixe codée en dur, donc toujours proportionné quelle que soit
  la hauteur réelle du bloc).
- Deux nouveaux tests permanents : `verify-adload-inventory.mjs` (20
  vérifications — calcul épinglé sur le vrai fichier à plusieurs
  longueurs de spot, cas limites, sélecteur, recalcul au changement) et
  `verify-analyse-header-layout.mjs` (10 vérifications — absence du
  badge UTC, ordre Fournisseur→Actualiser, structure du cartouche).
  59/59 scripts verts.

## 1.6.5
Repositionnement du lecteur vidéo + nettoyage de l'onglet Analyse.

- **Lecteur vidéo déplacé** — il vivait dans son propre bloc sous la
  rangée de méta-infos du cartouche de chaîne (mauvais placement,
  signalé). Déplacé **en ligne dans la rangée de méta-infos
  elle-même**, aux côtés des puces Fournisseur/période et du bouton
  Actualiser. Réduit à 96px de large, volontairement — à cette taille
  la barre de contrôle et le bouton play natifs de video.js seraient
  inutilisables, donc retirés (`controls: false`) plutôt que rendus
  cramés.
- **Picture-in-Picture au clic** — la vignette minuscule sert de
  déclencheur : un clic démarre la lecture (`player.play()`) et bascule
  immédiatement en Picture-in-Picture natif du navigateur
  (`player.requestPictureInPicture()`), qui ouvre une vraie fenêtre
  flottante avec ses propres contrôles au bon format. Repli silencieux
  (lecture simplement en ligne dans la vignette) si le navigateur ne
  supporte pas l'API PiP — vérifié via `document.pictureInPictureEnabled`
  plutôt que supposé. Lecture en muet par défaut, démutable depuis les
  contrôles natifs de la fenêtre PiP une fois ouverte.
- **Repli compact si video.js échoue au chargement** — une puce rouge
  "Lecteur indisponible" dans le même langage visuel que les autres
  puces, plutôt que l'ancien bloc `.empty` en pleine largeur qui
  détonnait dans une rangée de puces.
- **Deux cartes retirées de l'onglet Analyse** ("Prochaine brique :
  couverture shoppable superposée" et "Autres briques", la liste de
  5 items de roadmap) — c'était de la documentation produit statique
  affichée en permanence dans l'UI, jamais mise à jour au fil des
  livraisons et sans rapport avec l'usage réel de l'outil. Aucune
  logique ni donnée derrière, juste du HTML statique dans
  `markup/tab-analyse.js` — suppression propre, aucun test n'en
  dépendait.
- Tests mis à jour pour le nouveau placement (`verify-video-player.mjs`
  — contrôles désactivés, gestionnaire de clic play+PiP testé
  explicitement avec un faux `videojs`) et pour confirmer l'absence
  des deux cartes retirées. 56/56 scripts verts.

## 1.6.4
Correctif — le bouton d'import Ad Load Profile restait invisible même
après le correctif 1.6.2, pour deux raisons cumulées :

1. **Donnée non rafraîchie** : le correctif 1.6.2 corrige l'extraction
   du `provider` pour un **nouveau** parsing du flux — une chaîne déjà
   enregistrée avant ce correctif garde son ancien `provider` (souvent
   `null`) stocké en KV tant qu'elle n'est pas re-analysée. **Il faut
   cliquer "Actualiser" (ou ré-analyser la chaîne) au moins une fois
   après avoir déployé 1.6.2 ou plus récent** pour que la valeur
   stockée soit corrigée.
2. **Le client ne se re-rendait jamais après "Actualiser"** — même
   une fois la donnée corrigée côté serveur (le clic déclenche un vrai
   re-parsing via `runCheckAndPersist`, donc `upsertSource` recevait
   bien le provider corrigé), `refreshChannel()` ne rafraîchissait que
   Frise/Heatmap/ADN — jamais l'en-tête de chaîne ni la carte Ad Load
   Profile. Le bouton restait donc caché jusqu'à un rechargement
   complet de page, ce qui rendait le correctif 1.6.2 invisible en
   pratique sans cette étape manuelle non documentée.

**Corrigé** : `refreshChannel()` re-fetch désormais `/sources` après un
rafraîchissement réussi, et re-rend l'en-tête de chaîne (`provider`,
logo, lecteur vidéo) ainsi que la carte Ad Load Profile avec les
données fraîches — sans rechargement de page. Deux nouveaux conteneurs
stables (`#analyseHeaderWrap`, `#adLoadWrap`) permettent ce
remplacement ciblé, dans les deux points d'entrée de l'onglet Analyse
(check en direct et chaîne mémorisée). Le nœud du bouton "Actualiser"
lui-même étant remplacé au passage, la référence est ré-acquise après
coup plutôt que d'écrire sur un élément orphelin.

Nouveau test permanent `verify-refresh-updates-gating.mjs` qui
reproduit exactement le scénario rapporté : chaîne avec `provider`
initialement non détecté → clic Actualiser → bouton d'import apparaît
sans rechargement, sans passer par un vrai serveur. Un test existant
(`verify-refresh-button.mjs`) composait son propre bundle client sans
`SOURCES_JS`/`ADLOAD_VIEW_JS`, donc `loadSources()` (nouvellement
appelé) y était indéfini — corrigé pour inclure ces modules et
simuler `/sources` dans son faux `fetch`. 56/56 scripts verts.

## 1.6.3
Lecteur vidéo simple (video.js) dans l'en-tête de l'onglet Analyse,
pour les chaînes ayant une URL de flux vidéo renseignée.

- **`playerUrl`** ajouté au modèle de source (KV, `models/sources.js`),
  à côté de `logoUrl` — même logique de préservation : jamais écrasé
  par un re-check automatique, uniquement modifiable via mise à jour
  explicite. Testé qu'un re-check standard laisse la valeur intacte,
  et qu'une mise à jour ne clobber jamais l'autre champ.
- **Champ admin** dans l'onglet Check (`sourcePlayerUrlField`, master
  seulement) — mirroir exact du champ logo existant : input URL +
  bouton "Enregistrer", visible seulement quand une source est
  sélectionnée.
- **`PATCH /sources/:id`** généralisé pour accepter `logo_url` et/ou
  `player_url` dans le même appel (auparavant `logo_url` seul était
  géré) — appliqués séquentiellement pour éviter toute race sur une
  double mise à jour en un seul PATCH.
- **Lecteur vidéo** (`client/channels.js`, `renderAnalyseChannelHeader`
  + `initAnalyseVideoPlayer`) — un `<video class="video-js">` apparaît
  dans le cartouche de chaîne uniquement si `playerUrl` est renseigné,
  jamais un lecteur vide. Initialisé manuellement (pas via
  `data-setup`, qui ne fonctionne pas sur du contenu injecté après le
  chargement initial de la page). Détection du type MIME HLS
  (`.m3u8` → `application/x-mpegURL`, nécessaire pour un comportement
  cohérent entre navigateurs) ; tout autre format laissé à la
  détection interne de video.js plutôt que deviné. **Dispose
  explicitement l'instance précédente avant d'en créer une nouvelle**
  à chaque changement de chaîne — un changement de chaîne remplace tout
  l'`innerHTML` de l'en-tête, ce qui détruit l'ancien élément `<video>`
  sans jamais nettoyer l'instance video.js correspondante si ce n'était
  pas fait explicitement. Message explicite si video.js n'a pas pu se
  charger depuis le CDN (panne réseau, bloqueur de publicités) plutôt
  qu'un lecteur silencieusement mort.
- **video.js 8.24.0** (CSS + JS) chargé depuis cdnjs.cloudflare.com
  dans le `<head>` — vérifié comme la version stable la plus récente
  au moment de l'implémentation.
- **Bug trouvé et corrigé en cours de route** : un caractère apostrophe
  mal échappé (double antislash au lieu de simple) dans le message de
  repli "video.js indisponible" aurait produit du texte cassé à
  l'affichage — repéré en inspectant directement la sortie générée
  avant livraison, jamais arrivé jusqu'au navigateur.
- Nouveau test permanent `verify-video-player.mjs` (27 vérifications :
  modèle serveur, route PATCH, gating du rendu, détection MIME,
  dispose-avant-recréation). 55/55 scripts verts.
- **Flakiness corrigée dans `verify-real-dom-select.mjs`** — ce test
  charge la page réelle dans un vrai moteur DOM (jsdom) avec
  `resources: 'usable'`, qui tentait donc de vraies requêtes réseau
  pour chaque ressource externe (polices Google, et désormais aussi
  video.js CSS+JS). Dans ce bac à sable, ces requêtes échouent
  systématiquement (403) mais avec une latence variable, rendant les
  courtes attentes fixes du test (`setTimeout` de 50ms, dimensionnées
  pour laisser le script s'exécuter, pas pour absorber un timeout
  réseau) une source intermittente de faux échec. Remplacé
  `resources: 'usable'` par un `ResourceLoader` maison qui résout
  toute requête externe instantanément sans jamais toucher le réseau —
  n'affecte que les ressources externes (CSS/JS/images externes), pas
  le script inline de l'app qui est ce que ce test vérifie réellement.
  5 exécutions consécutives confirmées stables après correctif (contre
  un échec intermittent avant), puis toute la suite rejouée 3 fois de
  suite pour confirmer.
- **Limite rencontrée cette session, comme pour 1.6.0** : vérification
  visuelle Playwright non aboutie — même instabilité d'environnement
  (le serveur `wrangler dev` ne survit pas à l'appel d'outil). Couverture
  automatisée complète en compensation ; contrôle visuel recommandé
  après déploiement.

## 1.6.2
Correctif — la carte Ad Load Profile n'apparaissait sur AUCUNE vraie
chaîne OKAST, alors que le gating semblait correct sur le papier. Deux
bugs empilés :

1. **`lib/normalizer.js`** ne lisait que l'attribut `source-info-name`
   (tiret, la graphie du DTD XMLTV standard) sur la balise `<tv>`. Un
   vrai export OKAST (confirmé directement par Cédric sur une chaîne
   en production, "ADRENALINE SPICA LIFE") écrit en réalité
   `source_info_name` (underscore) — jamais lu, donc `provider`
   ressortait systématiquement `null` pour ce type de flux. Corrigé
   via un nouveau helper `sourceInfoName()` qui essaie les deux
   graphies (tiret prioritaire si les deux sont présentes, pour rester
   cohérent avec toutes les fixtures déjà en place). Fixture réelle
   ajoutée en permanence (`fixtures/xmltv-okast-underscore-source.xml`,
   extrait exact rapporté).
2. **`client/adload-view.js`** — même une fois `provider` correctement
   extrait, `isOkastChannel()` testait une égalité stricte contre
   `"OKAST"`. La vraie valeur est `"OKAST Channels"`, pas `"OKAST"`
   seul — l'égalité échouait donc systématiquement. Remplacé par un
   test de sous-chaîne (`.includes('OKAST')`, insensible à la casse).
   `format === 'okast_json'` reste en égalité stricte : c'est une
   valeur interne fixée par ce code, pas du texte externe à graphie
   variable.

Nouveau test de bout en bout (`verify-okast-provider-underscore.mjs` +
extension de `verify-adload-gating.mjs`) qui fait passer le vrai flux
XML par le vrai normalisateur jusqu'à la vraie décision d'affichage —
pas juste les deux moitiés testées isolément, pour être sûr que la
chaîne complète fonctionne. 54/54 scripts verts.

## 1.6.1
Suppression du widget "Profil horaire" (ADN de la chaîne) — pur
doublon avec la colonne "Antenne" déjà présente dans Daypart DNA
(1.5.43), qui affiche exactement le même % de temps d'antenne par
tranche horaire, en plus du reste (durée médiane, titres uniques,
concentration, catégorie dominante). Aucune information perdue —
juste une carte redondante en moins. Le champ `daypart_profile` reste
calculé côté serveur (`lib/dna.js`) sans changement : seul l'affichage
disparaît, pas la donnée elle-même, qui reste dans la forme de l'objet
`dna` au cas où un autre usage en aurait besoin plus tard.

## 1.6.0
Ad Load Profile — import d'un rapport quotidien d'avails SCTE (coupures
publicitaires programmées) et calcul du profil structurel de charge
publicitaire. Import réservé aux chaînes produites par OKAST.

- **`lib/adload.js`** — parseur CSV + calcul de stats, entièrement pur
  et testé isolément. Colonnes attendues (repérées par nom, pas par
  position) : `date`, `adbreaks_number`, `adbreaks_global_duration_s`.
  La colonne `adbreaks_minutes_per_hour` du fichier source n'est
  **jamais lue** — diagnostiquée comme mal nommée (ses valeurs sont en
  réalité `adbreaks_number/24`, pas des minutes réelles) ; la vraie
  figure est systématiquement recalculée depuis
  `adbreaks_global_duration_s`. Validé chiffre par chiffre sur un
  vrai export (`fixtures/ad-load-scte-sample.csv`, conservé en
  fixture permanente) : 113,1 avails/jour en moyenne, durée moyenne
  137,5s (σ 0,2s), charge théorique 18,0% — tous confirmés avant même
  d'écrire le parseur, donc un test de non-régression contre des
  chiffres connus, pas calibré après coup sur ce que produit le code.
- **`migrations/0004_ad_load.sql` + `models/adload.js`** — table
  `ad_load_daily`, une ligne par `(channel_id, date)`. Upsert-only
  (pas insert-only comme `programs`) : un ré-import d'une période
  chevauchante corrige les jours concernés plutôt que de les dupliquer
  — comportement testé explicitement (deux imports successifs sur la
  même date, la seconde valeur gagne, un seul enregistrement stocké).
- **`POST /channel-ad-load`** (import) et **`GET /channel-ad-load`**
  (lecture) — même palier d'authentification que `/channel-dna`,
  soumis au même `channelForbidden()` : un utilisateur restreint peut
  importer/consulter l'Ad Load Profile d'une chaîne qu'il a le droit
  de voir, pas réservé à la clé maître. Testé explicitement que le
  refus d'accès intervient **avant** toute écriture D1.
- **`format` ajouté au modèle de source** (KV + `/sources`), à côté de
  `provider` — nécessaire pour décider si une chaîne est "produite par
  OKAST" sans requête supplémentaire côté client.
- **Carte "Ad Load Profile"** (`client/adload-view.js`), dans l'onglet
  Analyse, à côté de l'ADN de la chaîne — visible uniquement si
  `provider === 'OKAST'` **OU** `format === 'okast_json'` (les deux
  signaux testés indépendamment ; une chaîne peut être OKAST par l'un
  sans l'autre). Bouton d'import CSV, 4 indicateurs clés, graphique de
  tendance en SVG pur (une seule courbe — le nombre d'avails/jour ;
  pas de deuxième courbe pour la durée, qui reste quasi constante et
  se superposerait presque parfaitement à la première). Câblée aux
  deux points d'entrée de l'onglet Analyse (check en direct et
  sélection d'une chaîne mémorisée).
- Vocabulaire délibérément "avails" / inventaire tout du long, jamais
  "publicité diffusée" — ce sont des données de disponibilité
  publicitaire programmée, pas de diffusion effective ; aucune
  information de remplissage, de vente ou de revenu n'en est
  dérivable, et l'infobulle de la carte le rappelle explicitement.
- **Limite rencontrée cette session** : la vérification visuelle en
  conditions réelles (Playwright contre un vrai `wrangler dev`) n'a
  pas pu être menée à bien — instabilité de l'environnement d'exécution
  (le process serveur ne survit pas à l'appel d'outil). La couverture
  automatisée est en revanche complète : 53/53 scripts verts, dont 3
  nouveaux dédiés à cette fonctionnalité (parsing/stats, routes HTTP,
  gating/rendu client avec DOM simulé). Une vérification visuelle
  rapide après déploiement reste recommandée.

## 1.5.49
Icône de déconnexion dans l'en-tête, à côté du bouton thème.

- **Bouton `#logoutBtn`** (`markup/shell.js`) — icône ⏻, même style que
  `#themeToggle` (classe `.theme-toggle` réutilisée), légère variante
  au survol (`#logoutBtn:hover` dans `styles.js`). Toujours visible
  dans l'en-tête, y compris sur l'écran d'accès (Gate) — même
  convention que le bouton thème, jamais conditionné à l'état de
  connexion.
- **Logique de déconnexion** (`client/auth.js`) — choix délibéré d'un
  rechargement complet de page plutôt que de réinitialiser à la main
  l'état de chaque module (`sourcesAll`, caches Timeline/Heatmap/DNA,
  liste Users...) un par un : la déconnexion est un changement complet
  d'identité, et la personne suivante à se connecter (potentiellement
  un utilisateur restreint différent, sur une machine partagée) doit
  repartir d'un état garanti propre plutôt que de dépendre d'un nettoyage
  manuel exhaustif et donc fragile. Arrêt explicite du sondage de
  présence (`clearInterval(presencePollHandle)`) avant le rechargement
  — techniquement redondant avec le reload, mais une requête `/presence`
  en vol liée à l'ancienne clé n'a aucune raison de continuer à tourner
  une fois cette clé supprimée.
- Testé en conditions réelles via Playwright contre un vrai serveur
  `wrangler dev` : clic → `localStorage` vidé → retour à l'écran
  d'accès, capture d'écran à l'appui. Nouveau script de non-régression
  permanent `verify-logout-button.mjs` (5 vérifications), suite
  complète (50 scripts `.mjs`) rejouée sans régression.

## 1.5.48
Indicateur "N en ligne" dans l'en-tête — survol pour l'admin affiche
les noms des personnes connectées.

- **`listOnlineUsers()`** (`models/users.js`) — réutilise `lastUsedAt`,
  déjà mis à jour à chaque requête authentifiée via `touchLastUsed`
  dans `resolveAuth` : aucun nouveau suivi à construire. "Connecté" est
  volontairement approximatif — ce Worker n'a pas de couche
  websocket/session pour savoir précisément qui a une connexion
  ouverte, donc "actif dans les 5 dernières minutes" sert de
  heartbeat. Seuil documenté en dur, première proposition. Un
  utilisateur désactivé ne compte jamais, même avec une activité
  très récente (testé explicitement). La clé maître n'est **jamais**
  incluse — c'est un secret partagé, pas une identité individuelle,
  utilisable par plusieurs personnes/onglets à la fois sans moyen de
  les distinguer ; l'inclure fausserait ce qui est réellement mesuré.
- **`GET /presence`** (`routes/users.js`) — accessible à toute session
  authentifiée, pas seulement à l'admin : `{count, names}`. `names`
  n'est renseigné **que** si `auth.isMaster` — décidé côté serveur à
  partir de l'identité déjà résolue, jamais d'un indicateur envoyé par
  le client, donc aucun risque qu'une session non-admin obtienne les
  noms en trafiquant sa requête. Vérifié explicitement que même quand
  l'utilisateur demandeur est lui-même la seule personne en ligne, il
  ne reçoit toujours pas son propre nom.
- **En-tête** — nouvel élément entre la ligne de session et le numéro
  de build, mis à jour immédiatement à la connexion puis interrogé
  toutes les 60s (`PRESENCE_POLL_MS`). Infobulle avec les noms
  séparés par virgule pour l'admin ; rien pour une session normale
  (pas d'attribut `title` du tout, pas juste un texte vide).

Vérifié bout en bout via le vrai serveur avec deux navigateurs
distincts (session admin et session utilisateur normal) : les deux
voient "2 en ligne", seule la session admin a l'infobulle avec les
noms. Un faux positif rencontré en testant (des noms en double)
retracé à des données persistantes d'anciens redémarrages du serveur
de développement dans la même session de travail, pas un bug — confirmé
propre avec un état local entièrement frais.

Deux nouveaux tests permanents — `verify-online-users.mjs` (7
vérifications : fenêtre de 5 minutes, utilisateur désactivé jamais
compté même récent, jamais connecté jamais compté) et
`verify-presence.mjs` (6 vérifications, dont la garantie de sécurité
centrale : une session non-admin ne reçoit jamais les noms, même la
sienne).

## 1.5.47
Gestion d'accès par utilisateur, élaborée sur trois volets : quelles
chaînes chaque utilisateur peut voir, et s'il a le droit d'en ajouter
de nouvelles.

**Modèle de données** (`models/users.js`) — deux nouveaux champs par
utilisateur :
- `channelIds` — `null` = voit toutes les chaînes (défaut,
  rétrocompatible : un compte créé avant ce build, sans trace de ce
  champ en KV, résout à "sans restriction", jamais silencieusement
  verrouillé) ; sinon un tableau de `channel_id` (l'identifiant EPG
  brut du flux, celui qu'utilisent réellement `/channel-history` etc.
  — pas l'id interne de la fiche mémorisée, un identifiant différent).
- `canAddChannels` — `true` par défaut (même raison de
  rétrocompatibilité). `false` restreint aux chaînes déjà mémorisées
  ET déjà dans la liste autorisée de l'utilisateur.

**Application côté serveur, sur les six routes concernées** :
- `/sources` — filtre la liste renvoyée.
- `/channel-history`, `/channel-dna`, `/channel-heatmap`,
  `/channel-refresh` — 403 si le `channel_id` demandé n'est pas dans
  la liste autorisée (`channelForbidden()`, factorisé dans
  `lib/http.js`, partagé plutôt que dupliqué).
- `/doctor` — le plus délicat : distingue "chaîne jamais vue"
  (bloquée sans `canAddChannels`) de "chaîne existante mais hors de la
  liste autorisée" (**toujours** bloquée, la visibilité prime
  systématiquement sur le droit d'ajout, même si l'utilisateur PEUT
  ajouter des chaînes). Le check tourne avant de savoir si le
  `channel_id` sera autorisé — accepté comme compromis délibéré plutôt
  que de construire un rollback complet : la seule propriété qui
  compte vraiment (l'utilisateur ne reçoit jamais la donnée dans la
  réponse) est garantie sans condition.
- La clé maître garde un accès total dans tous les cas.

**Interface client** — le formulaire "Analyser une source EPG" et la
tuile "+" sont masqués pour un utilisateur sans `canAddChannels`,
remplacés par un message explicatif. **Sans jamais toucher à l'accès
Analyse** : le bouton "↻ Actualiser" vit entièrement dans l'en-tête de
l'onglet Analyse, indépendant du formulaire Check — un utilisateur
restreint garde un accès complet (Frise, Vue hebdomadaire, ADN,
Pistes de programmation) à chaque chaîne qui lui est permise, et peut
toujours l'actualiser. Confirmé bout en bout par capture réelle.

**Interface admin** (onglet Users) — panneau "Gérer l'accès" dépliable
par utilisateur : case "Peut ajouter des chaînes", case "Voit toutes
les chaînes" (décochée = fait apparaître une liste à cocher des
chaînes mémorisées), bouton "Enregistrer". Confirmé par capture réelle
que la restriction persiste correctement après sauvegarde.

Trois nouveaux tests permanents — `verify-user-channel-access.mjs` (10
vérifications, modèle de données + rétrocompatibilité),
`verify-channel-access-enforcement.mjs` (11, les 5 routes de lecture),
`verify-doctor-channel-access.mjs` (7, `/doctor` — le cas le plus
subtil : visibilité toujours prioritaire sur droit d'ajout), plus
`verify-add-channel-gating.mjs` (7, masquage côté client). Deux tests
existants cassés en cours de route (appelaient `handleDoctor` sans le
nouveau paramètre `auth`) — corrigés plutôt que de rendre la route
tolérante à un `auth` manquant, un choix délibéré : un `auth`
silencieusement absent traité comme "sans restriction" serait un vrai
risque de sécurité si ça se produisait ailleurs par erreur.

## 1.5.46
Dernier axe du tableau comparatif initial : Schedule Architecture
("blocs, alternance court/long, rendez-vous récurrents, événements
longs" du document de stratégie) — délibérément recentré sur les deux
sous-concepts calculables SANS dépendre de la détection de franchise
(`franchise_groups`, toujours non validé sur de vraies données) :
blocs homogènes et taux d'alternance. "Rendez-vous récurrents" et
"événements longs" restent hors scope pour cette raison.

- **`buildScheduleArchitecture(programs)`** (`lib/dna.js`) — retrie
  d'abord les programmes par horodatage réel (l'ordre du tableau
  d'entrée n'est jamais supposé trié, comme déjà pratiqué ailleurs
  dans ce fichier pour `titleTimestamps`), puis calcule :
  - **Blocs** : séquences consécutives de programmes partageant la
    même catégorie — une chaîne qui enchaîne 4 sports d'affilée forme
    un bloc, un changement de catégorie en démarre un nouveau. Les
    programmes sans catégorie forment leur propre bloc valide plutôt
    que d'être ignorés.
  - **Taux d'alternance** : % des transitions consécutives où le
    palier de durée change (mêmes 4 paliers que `duration_profile` —
    factorisé dans `durationBucketOf()`, réutilisé aussi par le calcul
    global existant, pas une deuxième copie qui pourrait diverger).
    Programmes à durée nulle/invalide exclus de cette mesure
    spécifique (fausserait le taux) mais toujours comptés pour les
    blocs.
  - **Garde-fou à 5 programmes minimum** — en dessous, "bloc" et
    "alternance" ne sont que du bruit habillé en motif.
- **Carte "Architecture de grille" enrichie** — nombre de blocs,
  longueur moyenne d'un bloc, bloc le plus long, taux d'alternance ;
  n'apparaît que si le calcul a pu se faire (≥5 programmes situés
  chronologiquement).

Vérifié avec deux scénarios opposés construits à la main : une chaîne
à 3 blocs longs homogènes (Sport×4/News×3/Movies×4) donne 3 blocs,
20% d'alternance ; une chaîne qui alterne à chaque programme donne 12
blocs (chacun sa propre longueur 1), 100% d'alternance — signatures
exactement inversées comme attendu. Confirmé aussi bout en bout via
le vrai serveur avec un flux à 4 blocs (23,1% d'alternance, bloc le
plus long "Movies" à 4 programmes).

Nouveau test permanent `verify-schedule-architecture.mjs` (12
vérifications) — couvre les deux signatures opposées, le garde-fou à 5
programmes, les programmes sans catégorie, l'insensibilité à l'ordre
d'entrée du tableau, et l'exclusion correcte des durées nulles du
calcul d'alternance sans les exclure des blocs.

Avec ce build, les trois axes du document de stratégie identifiés
comme prioritaires (Daypart DNA, Pistes de programmation, Schedule
Architecture) sont tous implémentés — restent volontairement en
attente : concentration par franchise et Format×Genre séparés, tous
deux dépendants de données pas assez souvent renseignées ou pas
encore validées sur de vraies chaînes.

## 1.5.45
Troisième point du tableau comparatif : `top20_airtime_pct`, extension
directe du calcul top5/top10 déjà éprouvé — la partie "petit effort,
sûre" identifiée dans la colonne Concentration. La partie "concentration
par franchise" reste volontairement en attente : dépendrait de
`franchise_groups`, jamais validé sur de vraies données multi-épisodes
— bâtir dessus maintenant risquerait de propager une base non vérifiée
dans un nouveau calcul.

- **`top20_airtime_pct`** (`lib/dna.js`) — même pattern exact que
  top5/top10 (pondéré par la minute, pas par occurrence). Utile
  surtout sur les grands catalogues, où "top 10" seul peut sembler
  artificiellement concentré simplement parce que 10 est une petite
  part de, disons, 200 titres.
- **Affiché conditionnellement** — seulement si plus de 10 titres
  uniques, sinon "top 20" serait trivialement identique à "top 10"
  (voire "top 5"), une ligne qui répète le même chiffre sans apporter
  d'information.
- Vérifié avec un catalogue de 30 titres à pondération décroissante :
  top20 (89,2%) > top10 (56,1%) > top5 (30,9%), strictement croissant
  comme attendu. Confirmé aussi bout en bout via le vrai serveur avec
  25 programmes réels (31,1% → 56,7% → 91,1%).

Nouveau test permanent `verify-top20-concentration.mjs` (7
vérifications) — couvre l'invariant de monotonie, le cas catalogue
&lt;20 titres (repli à 100%), et la non-régression de top5/top10.

## 1.5.44
Deuxième axe implémenté suite à la comparaison avec le document de
stratégie d'analyse de programmation : moteur de recommandations
déterministes ("Pistes de programmation"), priorité n°2 identifiée
dans le tableau comparatif — le morceau qui change la nature du
produit, du diagnostic pur vers l'aide à la décision.

- **`buildProgrammingInsights(dna)`** (client, même famille que
  `synthesizeDnaKpiSentence`) — évalue 3 axes indépendants, chacun
  pouvant déclencher au plus une observation dans un sens ou l'autre :
  pression de rediffusion (élevée/faible), concentration du catalogue
  (forte/large), différenciation horaire (limitée/bonne — rendue
  possible par Daypart DNA de la 1.5.43). Reste naturellement dans la
  fourchette "3 à 5 éléments" du document sans logique de priorisation
  séparée, puisqu'au plus 3 axes mutuellement exclusifs peuvent se
  déclencher à la fois.
- **Ton "observation → implication → option"**, jamais "erreur →
  corrige", jamais de verdict automatique — chaque texte laisse
  explicitement la place à une lecture "choix éditorial assumé" autant
  qu'à "piste à explorer" (ex. "Selon que ce soit voulu ou non...").
  Vérifié par test qu'aucun texte ne contient jamais le mot "erreur".
- **Garde-fous, testés explicitement** : l'axe rediffusion se tait sur
  échantillon court (`is_short_sample`) même si le chiffre brut est
  spectaculaire — un constat bâti sur un nombre déjà connu comme peu
  fiable serait pire qu'aucun constat. L'axe concentration exige plus
  de 5 titres uniques (en dessous, "le top 5" est trivialement 100%
  du catalogue par construction, pas un vrai signal). L'axe
  différenciation horaire exige au moins 2 tranches avec de vraies
  données. Sur données neutres (rien ne franchit aucun seuil), zéro
  piste générée — pas de constat fabriqué de force.
- **Nouvelle carte "Pistes de programmation"**, en clôture de l'ADN
  (synthèse finale, comme le prévoit le document) — bordure dorée
  (réutilise `.next-layer-card`) pour se distinguer visuellement des
  cartes purement descriptives au-dessus. N'apparaît que si au moins
  une piste se déclenche réellement.
- **Seuils documentés en dur, première proposition non calibrée** —
  même esprit que `synthesizeDnaKpiSentence`, à ajuster ensemble une
  fois vus sur de vraies chaînes.

Vérifié avec un scénario reproduisant l'exemple LoveTV du document
(81% rediffusion, intervalle médian 6h, forte concentration) — les
deux pistes attendues se déclenchent avec les bons chiffres. Vérifié
aussi bout en bout via le vrai serveur avec un flux synthétique
faiblement contrasté : une seule piste sur trois s'est déclenchée,
confirmé que c'est le comportement correct (échantillon de 22,9h sous
le seuil de fiabilité, concentration à 42% en zone neutre) plutôt
qu'un bug — le système reste prudent au lieu de forcer des constats.

Nouveau test permanent `verify-programming-insights.mjs` (22
vérifications). Un piège de casse trouvé et corrigé en écrivant le
test (regex cherchant "à envisager" en minuscule alors que le texte
commence la phrase par "À" majuscule accentué).

## 1.5.43
Premier axe implémenté suite à la comparaison avec le document de
stratégie d'analyse de programmation : "Daypart DNA" complet, priorité
n°1 identifiée dans le tableau comparatif (le plus gros écart, la plus
grosse valeur ajoutée).

- **Nouveau champ `daypart_dna`** (`lib/dna.js`) — croise, pour chacune
  des 4 tranches horaires déjà existantes (nuit/matin/après-midi/soirée),
  cinq métriques calculées SPÉCIFIQUEMENT dans cette tranche : durée
  médiane, titres uniques, concentration top5 (pondérée par la minute,
  comme partout ailleurs dans l'app), et catégorie dominante. Calculé
  dans la MÊME boucle principale que `daypart_profile` (pas de second
  passage sur les données) — `daypart_profile` (juste % d'antenne)
  reste inchangé, `daypart_dna` est un champ séparé, plus riche.
- **Nouvelle carte "Daypart DNA"** dans l'ADN, juste après "Profil
  horaire" — un tableau (réutilise le style `.rule-table` déjà en
  place pour le moteur de règles qualité, pas un nouveau composant) :
  une ligne par tranche, colonnes Antenne / Durée médiane / Titres
  uniques / Concentration / Catégorie dominante. N'apparaît que s'il y
  a au moins une tranche avec des données (garde défensive).
- **Vérifié avec un scénario reproduisant l'exemple TVM du document**
  (sport concentré l'après-midi/soirée, nature/crime la nuit, durées
  très différentes selon la tranche) — confirmé bout en bout via le
  vrai serveur : Nature domine la nuit (66,7%), Sports domine
  l'après-midi et la soirée (100%), durées 20 min nuit/matin contre
  120 min après-midi/soirée. Exactement le type d'insight invisible
  avec l'ancien "Profil horaire" seul (qui ne donne qu'un pourcentage
  d'antenne, sans dire CE QUI y passe).
- **Programme avec plusieurs catégories** — crédite sa durée complète
  à chacune, cohérent avec le comportement déjà établi de
  `top_categories` au niveau global (pas de partage 50/50).

Nouveau test permanent `verify-daypart-dna.mjs` (15 vérifications) —
couvre le scénario TVM, la différence de concentration selon la
tranche, la dégradation propre d'une tranche vide, la non-régression
de `daypart_profile`, et le crédit complet multi-catégorie. Un bug de
fixture trouvé et corrigé en écrivant le test (remplissage à zéro
cassé sur les heures à deux chiffres — `0${10}` donne "010").

## 1.5.42
Deuxième signalement sur l'espacement des rangées de widgets dans
l'ADN (le correctif 1.5.40 avait résolu l'alignement des hauteurs
DANS une rangée, mais pas l'espacement ENTRE rangées).

- **Cause exacte, mesurée sur la vraie page rendue** (pas devinée
  depuis la capture) : `.two-col` n'avait aucun `margin-bottom` — 0px
  mesuré entre deux rangées `.two-col` consécutives, contre 18px entre
  une rangée `.two-col` et la carte pleine largeur suivante (`.card`,
  qui a son propre `margin-bottom:18px`). Le même "espacement entre
  rangées" valait donc 0 ou 18px selon ce qui se trouvait juste après
  — exactement l'incohérence visible sur les deux flèches de la
  capture envoyée.
- **Corrigé** : `.two-col` porte maintenant `margin-bottom:18px`,
  identique à `.card`. Remesuré sur la vraie page après correctif :
  les 9 rangées de la carte ADN (mélange de paires `.two-col` et de
  cartes pleine largeur) ont toutes exactement 18px d'écart avec la
  suivante, sans exception.

Nouveau test permanent `verify-two-col-row-spacing.mjs` — verrouille
la valeur exacte plutôt que juste la présence de la propriété, et
confirme que `.two-col > .card{ margin-bottom:0 }` reste en place
(sans quoi le nouveau margin de `.two-col` s'additionnerait à celui
des cartes internes et doublerait l'écart).

## 1.5.41
Pastille rouge en haut à droite du logo, sur la grille des chaînes
mémorisées, quand une chaîne a des erreurs au dernier contrôle.

- **`hasErrors` persisté sur la fiche de chaque chaîne** (`models/sources.js`,
  KV) — mis à jour à chaque check (manuel ou cron) depuis `!report.valid`
  dans `runCheckAndPersist`. Reflète toujours le DERNIER contrôle, pas un
  état qui reste bloqué : une chaîne qui redevient propre perd sa
  pastille au prochain check. Repli défensif si le paramètre est omis
  (garde la dernière valeur connue plutôt que d'effacer silencieusement
  un état d'erreur).
- **Pastille positionnée en sibling du cercle du logo**, pas à
  l'intérieur — le cercle rogne son contenu (`overflow:hidden`) pour
  masquer le logo, ce qui aurait aussi rogné le bord de la pastille si
  elle avait été imbriquée dedans.
- **Infobulle enrichie** : "{nom} — dernière vérification : {relatif}
  — erreurs détectées au dernier contrôle" quand `hasErrors` est vrai.

Bug de test trouvé et corrigé en écrivant la vérification bout en bout
(destructuration incorrecte de `runCheckAndPersist()`, qui renvoie
`{ report, timings }` et non `report` directement — le comportement
réel du produit était juste depuis le début, seule l'assertion de
sanity-check du test pointait au mauvais endroit). Découverte
supplémentaire en testant visuellement : la fixture de démo utilisée
partout dans ce projet (`xmltv-demo-rich.xml`) a en réalité une vraie
erreur (`INVALID_TIME_RANGE`), jamais remarquée jusqu'ici — nouvelle
fixture `clean-feed-test.xml`, vérifiée sans erreur, ajoutée pour
démontrer le contraste correctement.

Nouveau test permanent `verify-channel-error-badge.mjs` (12
vérifications) — couvre la persistance KV, le câblage bout en bout
depuis un vrai flux cassé, et le rendu HTML réel de la pastille.

## 1.5.40
Signalement visuel : dans les rangées à 2 colonnes de l'ADN, les
cartes n'avaient pas la même hauteur (ex. "Format & rythme" avec 5
paliers de durée très haute, "Rotation" à côté beaucoup plus courte),
et l'écart avec la rangée suivante en devenait incohérent entre les
deux colonnes.

- **Cause exacte** : `.two-col` fixait explicitement
  `align-items:start`, empêchant les cartes d'une même rangée de
  s'étirer sur la hauteur de la plus grande — chacune gardait sa
  propre hauteur de contenu. Passé à `align-items:stretch` (le
  comportement par défaut de CSS Grid, qu'on avait donc explicitement
  désactivé sans raison).
- **Aucune autre grille de la page n'avait ce problème** — vérifié
  `.kpi-row`, `.summary-grid`, `.issue-summary-row`,
  `.channel-grid-tiles` : aucune ne définissait `align-items`, donc
  toutes profitaient déjà du comportement par défaut. Le correctif est
  isolé à `.two-col`, pas une correction à répéter ailleurs.

Vérifié bout en bout via le vrai serveur avec un flux à durées très
variées (exactement le scénario qui révélait le problème) — les deux
cartes d'une même rangée ont maintenant des bords parfaitement
alignés, et la rangée suivante démarre à la même position dans les
deux colonnes.

## 1.5.39
Correction de la correction précédente — Cédric a signalé un doublon
entre la carte KPI "Taux de rediffusion" et l'anneau "Rotation" juste
en dessous (même chiffre affiché deux fois). Ma première réponse avait
retiré la carte ; retour immédiat : la garder, mais avec un chiffre
différent.

- **Carte "Taux de rediffusion" restaurée**, mais affiche maintenant
  `repetition_rate_pct` (pondéré par occurrence — % de programmes qui
  ne sont pas la première diffusion de leur titre) en valeur
  principale, plutôt que `repeat_airtime_pct` (pondéré par la minute,
  déjà au centre de l'anneau Rotation juste en dessous). Le pied de
  carte affiche maintenant la version pondérée par le temps d'antenne
  (`X% en temps d'antenne`) — les deux mesures échangées par rapport
  à avant, pas juste l'une des deux retirée.
- **Résultat** : les deux widgets montrent des chiffres réellement
  différents et complémentaires (confirmé visuellement : 14,3%
  occurrence vs 13,3% antenne sur les mêmes données) — l'un compte les
  programmes, l'autre pondère par la durée. Plus de répétition
  visuelle, sans perdre l'un des deux angles.
- Infobulle reformulée pour expliquer explicitement cette distinction
  et renvoyer vers la carte Rotation pour l'autre pondération.

Un vrai piège d'encodage retrouvé en écrivant le test (même famille
que déjà rencontrée plusieurs fois dans ce projet) : comparer un
extrait de texte accentué décodé contre le fichier source, qui
contient des séquences d'échappement `\u00e9` littérales à cet endroit
précis — corrigé en comparant sur un extrait sans accent.

Nouveau test `verify-rediffusion-kpi-swap.mjs` — vérifie le HTML
réellement rendu (pas juste le calcul sous-jacent, déjà couvert
ailleurs), avec des données conçues pour que les deux métriques
divergent nettement, confirmant que la carte affiche la bonne valeur
en position principale.

## 1.5.38
Suite au retour "ces 4 KPI ne sont pas clairs" sur la ligne
Format/Rediffusion/Concentration/Ampleur de l'ADN — libellés
reformulés et phrase de synthèse ajoutée.

- **Libellés renommés** : "Durée médiane" → **Format typique**,
  "Rediffusion (antenne)" → **Taux de rediffusion**, "Concentration
  top 5" → **Concentration du catalogue**, "Titres uniques" →
  **Ampleur du catalogue**. Même sens exact, juste plus immédiat à
  lire ; infobulles `(i)` inchangées (l'explication technique restait
  juste).
- **Phrase de synthèse** au-dessus de la ligne de KPI — reprend
  l'idée des "libellés qualitatifs" discutée plus tôt dans le projet
  mais restée en suspens, maintenant implémentée pour ces 4
  indicateurs précisément. Combine format (durée médiane),
  concentration + ampleur du catalogue, et rediffusion en une seule
  phrase, ex. *"Grille en format très court, catalogue modérément
  large (41 titres) — rediffusion difficile à évaluer sur un
  échantillon aussi court."*
- **Seuils documentés en dur dans le code, pas calibrés sur de vraies
  chaînes** — première proposition, à ajuster ensemble si les
  catégorisations ne collent pas à l'usage réel.
- **Échantillon court** (`is_short_sample`) fait basculer la clause de
  rediffusion vers une mise en garde explicite plutôt qu'un pourcentage
  — évite exactement le piège qu'on avait identifié plus tôt (un
  chiffre confiant mais peu fiable sur une fenêtre trop courte).
- **Bug trouvé et corrigé pendant l'implémentation** : le cas
  "aucune donnée" (0 titre) produisait une phrase absurde mais
  d'apparence sûre — *"large catalogue (0 titre)"*, *"contenu
  majoritairement inédit"* — alors qu'il n'y a tout simplement rien à
  caractériser. Garde-fou explicite ajouté : *"Pas assez de programmes
  sur cette période pour synthétiser un profil."*

Nouveau test permanent `verify-dna-kpi-sentence.mjs` (25
vérifications) — couvre chaque palier des 3 axes, le cas échantillon
court, le cas dégénéré (0 titre), le singulier/pluriel de "titre(s)",
et la ponctuation de fin de phrase.

## 1.5.37
Suite au signalement de chaînes affichant "dernière vérification : 11h"
malgré le cron toutes les 6h — vrai bug structurel du cron
auto-refresh, pas un problème transitoire.

- **`refreshAllChannels()` (`routes/programs.js`) faisait une simple
  troncature par ordre de création**, pas une rotation. Les nouvelles
  chaînes sont ajoutées en fin d'index (`ids.push(id)` dans
  `upsertSource`), et le cron prenait toujours les 20 premières
  (`MAX_CHANNELS_PER_CRON_RUN`) — donc toujours les mêmes, les plus
  anciennes. **Toute chaîne ajoutée après la 20e n'était jamais
  rafraîchie par le cron**, uniquement par un check manuel. Confirmé
  comme la cause exacte du signalement.
- **Corrigé en triant par `lastCheckedAt` croissant avant de tronquer**
  — les chaînes les plus en retard passent en premier à chaque cycle.
  Une chaîne jamais vérifiée (`lastCheckedAt: null`) est traitée comme
  infiniment en retard, toujours prioritaire. Aucun état supplémentaire
  à maintenir : `lastCheckedAt` se met déjà à jour à chaque check
  (manuel ou cron), donc une chaîne fraîchement rafraîchie retombe
  naturellement en fin de file pour le prochain cycle.
- **Limite résiduelle assumée, pas cachée** : avec largement plus de 20
  chaînes mémorisées, plusieurs cycles de cron restent nécessaires pour
  toutes les couvrir une fois (ex. ~40 chaînes ≈ jusqu'à 12h dans le
  pire cas) — ce n'est plus une famine permanente pour certaines, juste
  une conséquence arithmétique du plafond par passage.

Nouveau test dans `verify-refresh-all-channels.mjs` — reproduit
exactement le scénario signalé (chaînes anciennes récemment vérifiées
vs chaînes plus récentes jamais vérifiées) et confirme que les plus en
retard gagnent, pas les plus anciennes. Toute la suite (35 scripts)
reste verte.

## 1.5.36
Valeur par défaut du "Par page" passée de 25 à 10, sur les deux
tableaux paginés de l'app (Constats détaillés, Programmes) — les
seuls qui existent, confirmé en cherchant "Par page" dans tout le
code avant de corriger.

Quatre repères par tableau mis à jour de façon cohérente (variable
JS initiale, repli si la valeur du sélecteur est vide/invalide, et
l'attribut `selected` du menu) — un seul oublié aurait suffi à
recréer l'incohérence.

Vérifié bout en bout via le vrai serveur avec 15 constats générés
exprès (un flux à 15 programmes sans titre) : le sélecteur affiche
bien "10" par défaut, et exactement 10 lignes apparaissent à l'écran,
pas 15.

## 1.5.35
Correctif d'outillage trouvé en revérifiant la suite complète avant de
relivrer un zip vérifiable (suite à une confusion où le logo Europa
Specials — ajouté en 1.5.33 — n'était pas visible côté Cédric malgré
plusieurs échanges : la cause réelle était qu'aucun nouveau zip n'avait
été relivré depuis, donc le build testé était antérieur à 1.5.33).

- **`jsdom` manquant de `package.json`** — `verify-real-dom-select.mjs`
  (le seul test de la suite à faire tourner la page réelle dans un vrai
  moteur DOM plutôt qu'une imitation à la main) échouait silencieusement
  avec `ERR_MODULE_NOT_FOUND` à chaque `npm install` propre. Ajouté aux
  `devDependencies`. Confirmé que ce test réel déclenche bien lui aussi
  une tentative de chargement du logo OKAST (cohérent avec tout ce qui a
  déjà été vérifié — le tag `<img>` est bien exécuté par un vrai DOM,
  pas juste présent dans le HTML brut).

Aucun changement fonctionnel — cette version existe pour garantir
qu'un zip frais, avec les 35 scripts de test verts (dont celui qui
était cassé), soit effectivement livré et vérifiable.

## 1.5.34
Le numéro de build s'affichait à côté de "Connecté avec la clé
maître.", pas en dessous — les deux poussés à droite ensemble sur la
même ligne du fait de leur `margin-left:auto` partagé.

- **`.header-session-block`** — nouveau conteneur flex en colonne qui
  regroupe `#sessionLine` et le build, aligné à droite ; c'est ce
  conteneur qui porte `margin-left:auto` maintenant, plus les deux
  éléments individuellement.
- **Deux artefacts de test trouvés et écartés en vérifiant, pas de
  vrai bug** : un `y: -13` qui semblait indiquer un débordement de
  l'en-tête s'est avéré être Playwright qui scrollait automatiquement
  la page (viewport de test à 200px, trop court pour contenir l'en-tête
  ET le formulaire de connexion en dessous) — confirmé en revenant en
  haut de page, la position redevient correcte. Le texte "Connecté
  avec..." qui semblait absent était juste un appel `/whoami`
  asynchrone pas encore résolu au moment de la capture.

Vérifié visuellement, connecté et déconnecté : les deux lignes
s'empilent bien à droite, aucun chevauchement ni texte tronqué.

## 1.5.33
- **Logo Europa Specials dans l'en-tête** — repris à l'identique du
  panel admin d'es-shoppable (`admin.html`, trouvé dans le contexte du
  projet) : même URL d'image, même règle CSS
  (`.platform-header-inner img{ height:38px; width:auto; }`), pour
  rester cohérent avec les autres services plutôt que d'inventer un
  nouveau traitement.
- **Non vérifié que l'image se charge réellement** — trois outils
  différents (curl, web_fetch, navigateur Playwright réel) ont tous
  échoué à atteindre `production.content.okast.tv` depuis
  l'environnement de développement, cohérent avec une restriction
  réseau de cet environnement plutôt qu'avec une image cassée pour de
  vrai (le domaine n'est pas dans la liste des domaines autorisés par
  le bac à sable). Sans risque de livrer tel quel : `onerror` fait
  disparaître proprement l'image si elle ne charge pas (confirmé —
  l'en-tête retombe sur le texte seul, aucune icône d'image cassée),
  donc le pire cas est identique au comportement d'avant. À vérifier
  visuellement une fois déployé en conditions réelles.

## 1.5.32
Les cartes KPI (Durée médiane, Rediffusion, Concentration top 5,
Titres uniques dans l'ADN ; Validité XML, Intégrité de la grille,
Couverture identité, Cohérence des durées dans Check ; Dernière
vérification, Programmes enregistrés, Qualité connue dans l'aperçu D1)
n'avaient pas leur icône `(i)` — exclusion volontaire lors de la refonte
1.5.23 (jugée trop chargée pour de petites cartes), reconsidérée sur
signalement direct.

- **`kpiCard()` accepte un 4ᵉ paramètre optionnel** (tooltip) — ajoute
  l'icône `(i)` dans un nouveau conteneur `.kpi-card-top` qui pousse
  l'icône à droite du libellé. Rétrocompatible : les appels sans ce
  paramètre continuent de fonctionner sans icône.
- Les **11 cartes KPI réelles** de l'app ont maintenant un texte
  d'explication dédié, pas un texte générique recyclé.
- Nouveau test permanent `verify-kpi-card-tooltip.mjs` (31
  vérifications) — teste la vraie fonction générée (pas une imitation
  simplifiée comme le font les autres tests de cette zone), confirme
  la rétrocompatibilité sans tooltip, et vérifie que chacune des 11
  cartes a bien son propre texte en cherchant dans le fichier source.
- Un piège d'encodage trouvé et corrigé pendant l'écriture du test :
  comparer des caractères accentués décodés contre le texte brut du
  fichier source (qui contient des séquences d'échappement `\u00e9`
  littérales, pas des caractères UTF-8 réels à ces endroits) donne de
  faux échecs — contourné en comparant sur des extraits sans accent.

Vérifié visuellement sur les deux lignes (Check et ADN) — icônes
visibles, infobulle lisible au survol, structure identique partout.

## 1.5.31
La "vue hebdomadaire" ne commençait pas forcément un lundi — le
sélecteur de date acceptait n'importe quel jour comme "jour 0" de la
grille, produisant par exemple une semaine Mer→Mar au lieu d'un vrai
Lun→Dim.

- **`snapToMondayMs()` côté serveur** (`routes/programs.js`) — appliqué
  aux deux routes qui acceptent un `week_start` (ADN "Une semaine" et
  la heatmap). N'importe quelle date envoyée se ramène désormais au
  lundi 00:00 UTC de sa propre semaine, garanti indépendamment de ce
  que le client envoie. Cas piège du dimanche géré explicitement : doit
  reculer vers SON lundi, pas avancer vers le suivant.
- **`snapToMondayIso()` côté client** (`utils.js`, partagée par l'ADN
  et la heatmap) — les valeurs par défaut ("Aujourd'hui") calculent
  maintenant le lundi de la semaine courante plutôt que "aujourd'hui −
  6 jours" ; choisir manuellement n'importe quelle date dans le
  sélecteur la recale automatiquement sur le lundi de sa semaine, pour
  que le champ affiché ne désaccorde jamais avec la grille produite.
- Vérifié bout en bout via le vrai serveur : valeur par défaut déjà un
  lundi, un mercredi choisi manuellement se recale sur le lundi de sa
  semaine, et la grille réellement rendue commence par "Lun 17 août".

Deux tests existants (`verify-analyse-enhancements.mjs`,
`verify-heatmap-client.mjs`) vérifiaient l'ancienne formule "aujourd'hui
− 6 jours" pour le bouton "Aujourd'hui" — corrigés pour recalculer
indépendamment le lundi attendu plutôt que réimporter la fonction
qu'ils sont censés vérifier.

Nouveau test permanent `verify-week-monday-snap.mjs` (24
vérifications) — couvre l'algorithme serveur et son miroir client
séparément, confirme qu'ils produisent un résultat identique sur les 7
jours d'une semaine réelle, et vérifie le câblage réel dans le code
source plutôt que la seule existence de la fonction.

## 1.5.30
Suite à une question opérationnelle sur comment vérifier, chaîne par
chaîne, quand le dernier passage (manuel ou cron) a eu lieu — utile
après un déploiement pour savoir si le rafraîchissement a repris les
correctifs récents.

- **Info-bulle sur chaque tuile de la grille de chaînes mémorisées** —
  passe de juste le nom de la chaîne à "{nom} — dernière vérification :
  il y a {N min/h/j}". Confirmé dans le code que `lastCheckedAt` est
  mis à jour à l'identique par un check manuel et par le cron
  (`upsertSource`, appelé par les deux chemins via
  `runCheckAndPersist`) — pas moyen de distinguer lequel des deux a
  déclenché la dernière mise à jour, mais ce n'est pas nécessaire pour
  répondre à la question posée.
- `fmtRelativeSince()` — formatage relatif simple (min/h/j), `null` ou
  date invalide → "jamais vérifiée" plutôt qu'un NaN ou un crash.
- Vérifié bout en bout via une vraie requête URL (pas juste du contenu
  collé — `upsertSource` ne se déclenche que sur ce chemin, découvert
  en testant) contre un serveur local, tooltip confirmé affiché
  correctement.

Nouveau test permanent `verify-channel-tile-tooltip.mjs` (9
vérifications).

## 1.5.29
Liste anti-bruit des mots-clés dominants étendue à l'allemand et
l'italien (l'espagnol était déjà couvert depuis 1.5.28).

- Listes compilées sur le même modèle que FR/EN/ES déjà en place —
  articles, pronoms, conjonctions, prépositions courantes.
- Vérifié avec des titres/descriptions réalistes dans les deux langues
  (style documentaire) : aucun mot vide ("die"/"der"/"und" en allemand,
  "la"/"il"/"che" en italien) ne remonte, les vrais mots-clés de
  contenu ressortent proprement ("geschichte"/"eisenbahn",
  "storia"/"treno").
- Testé aussi bout en bout via une vraie requête contre le serveur
  avec un flux allemand complet, pas juste en isolation.
- **Trou comblé au passage** : le correctif espagnol de 1.5.28 n'avait
  jamais eu de test permanent, seulement une vérification ponctuelle
  en session. Nouveau test `verify-multilang-keywords.mjs` couvre
  maintenant ES/DE/IT ensemble, plus une non-régression explicite
  confirmant que FR/EN restent filtrés correctement après l'ajout des
  nouvelles listes.

D'autres langues (portugais, néerlandais...) restent un angle mort
connu, à couvrir si un cas concret se présente plutôt que par
anticipation.

## 1.5.28
Suite à une revue critique de chaque widget de l'onglet Analyse (angle
marketing/métadonnées : le widget est-il utile, et surtout l'information
qu'il affiche est-elle correcte) et à un signalement concret d'un vrai
titre manquant à tort. Plusieurs vrais bugs trouvés en creusant, pas
juste des reformulations.

**Bugs corrigés (données factuellement fausses, pas juste mal présentées)**

- **`textOf()` prenait toujours la première balise même vide** — quand
  un flux déclare plusieurs `<title>`/`<subtitle>`/`<desc>` (une par
  langue) et que la première est vide (`<title lang="en"></title>`)
  alors qu'une suivante contient le vrai contenu
  (`<title lang="es">Bumper - ADS 2</title>`), le programme ressortait
  sans titre alors qu'il en avait un. Confirmé sur un vrai flux fourni
  par l'utilisateur. Corrigé à la racine dans `textOf()` (préfère la
  première entrée non vide) — répare du même coup `<subtitle>`,
  `<desc>`, `<language>`, `<genre>`, et tout ce qui passe par cette
  fonction. Même correctif appliqué à la sélection d'`<icon>` : src et
  dimensions sont désormais toujours lus depuis la MÊME balise (jamais
  mélangés entre deux `<icon>` différents), et une icône vide en
  premier ne masque plus une icône utilisable juste après.
- **Format d'horodatage XMLTV standard non supporté** —
  `20260821065936 +0200` (format numérique sans séparateurs, celui
  défini par la spec XMLTV elle-même) faisait échouer `start`/`end`
  silencieusement (`null`), remontant en "horaire manquant" sur
  chaque programme d'un flux pourtant valide. Nouveau parseur dédié
  (`parseXmltvTimestamp`) : essaie d'abord le format ISO déjà en usage
  dans nos fixtures réelles, puis retombe sur le décodage manuel du
  format numérique brut avec conversion de fuseau. Corrige aussi une
  asymétrie découverte au passage : `end`/`stop` n'avait **aucun**
  traitement de repli, contrairement à `start`.

**Présentation corrigée (le calcul était juste, l'affichage trompait)**

- **Catégories/genres bruts non nettoyés** — `<genre>nature_</genre>`
  (artefact d'encodage vu chez TV Monaco) s'affichait tel quel dans
  "Répartition thématique". `cleanCategoryLabel()` retire les
  underscores/tirets de fin, narrow exprès pour ne jamais toucher un
  nom de catégorie légitime.
- **Classification sans échelle déclarée** — les flux "Playout" avec
  rating brut ("3", "4", sans `system`) affichaient des chiffres non
  interprétables sans le barème du fournisseur. Nouveau champ
  `rating_system` dans l'ADN ; le widget affiche maintenant soit
  l'échelle déclarée, soit un avertissement explicite quand elle est
  absente.
- **Mots-clés dominants cassés sur contenu non-FR/EN** — confirmé avec
  de vrais titres espagnols : "los" ressortait en mot-clé n°1 devant
  de vrais mots-clés. Liste anti-bruit espagnole ajoutée.
- **"Fraîcheur" (heatmap) au nom trompeur** — mesure en réalité "pas
  répété dans la semaine actuellement affichée à l'écran", pas
  "contenu inédit" — la même émission change de score selon la semaine
  sélectionnée. Libellé du sélecteur passé à "Fraîcheur (semaine)",
  hint et infobulle reformulés pour être explicites.
- **Rediffusion/Rotation sans avertissement sur petit échantillon** —
  sur une fenêtre courte, une rediffusion n'a simplement pas eu le
  temps de se produire, donnant des chiffres flatteurs mais peu
  fiables affichés avec la même autorité qu'un vrai calcul sur 90
  jours. Nouveau calcul d'étendue temporelle réelle
  (`sample_span_hours`/`is_short_sample`, seuil 48h) ; caveat visible
  sur la carte Rotation et sur le KPI "Rediffusion (antenne)" en tête
  de page quand l'échantillon est court.
- **Horodatages ISO bruts affichés tels quels** — "Période couverte"
  montrait `2026-08-21T06:00:00.000Z → ...` ; passé au format lisible
  "Ven 21 août 06:00 → ...".

**Pas touché** : franchise/séries reste solide en théorie mais jamais
vérifié sur de vraies données multi-épisodes — laissé de côté en
attendant une vraie fixture pour statuer plutôt que de deviner.

Six nouveaux tests permanents : `verify-empty-sibling-tags.mjs`,
`verify-xmltv-timestamp-parsing.mjs`, `verify-short-sample-caveat.mjs`,
plus les extensions aux tests de normalisation existants. Vérifié bout
en bout via une requête réelle contre le serveur (pas juste les tests
unitaires) avec un flux combinant plusieurs de ces cas réels à la fois.

## 1.5.27
Suite au diagnostic d'un flux qui ne s'analysait pas correctement —
c'était en fait du HTML collé/récupéré par erreur à la place du XML
brut (page de connexion, protection, ou rendu navigateur au lieu de la
réponse brute).

- **Message dédié quand le contenu ressemble à une page HTML plutôt
  qu'à un flux XMLTV** — avant, ce cas tombait dans le message générique
  "XML valide mais racine `<tv>` absente (pas un flux XMLTV)", techniquement
  juste mais qui ne pointe pas vers la cause probable. Le nouveau message
  identifie directement le problème et suggère les deux causes les plus
  courantes (URL qui renvoie une page de connexion/protection au lieu du
  flux, ou copie du rendu affiché dans le navigateur au lieu de la
  réponse brute).
- Détection sur le **texte brut**, pas sur la structure XML parsée — le
  message se déclenche pareil que fast-xml-parser tolère le HTML (cas
  observé le plus fréquent : la plupart du HTML réel, même avec des
  balises non fermées comme `<br>`/`<meta>`/`<img>`, se parse quand
  même sans erreur) ou qu'il plante dessus.
- Aucun faux positif sur les 4 fixtures XMLTV réelles ni sur un XML
  générique non-HTML avec une racine inconnue (qui garde le message
  générique, plus approprié dans ce cas).

Bug de structure trouvé et corrigé en cours de route : la nouvelle
fonction avait d'abord été insérée par erreur à l'intérieur du corps de
`normalize()` plutôt qu'au niveau du module, repérée en relisant le
diff avant de tester plutôt qu'après.

Nouveau test permanent `verify-html-paste-detection.mjs` (10
vérifications) — couvre la casse mixte, l'absence de doctype, le HTML
réaliste à balises non fermées, la non-régression sur un XML
générique non-HTML, et les 4 fixtures réelles.

## 1.5.26
- **"Source brute" déplacée en fin de page Check** (était la toute
  première carte, avant même le badge de validité et les KPI —
  maintenant la dernière, après "Programmes"). Les résultats d'analyse
  sont ce qu'on scanne en premier ; le flux brut est une référence à
  consulter après, pas le titre de la page.
- **Gestion d'erreur client durcie** sur l'appel `/doctor` — si le
  serveur (ou Cloudflare en amont) renvoie une réponse non-JSON (page
  d'erreur HTML), le message affiché montre maintenant le début exact
  de ce qui a été reçu (souvent le code Cloudflare, ex. "Error 1101")
  au lieu de l'erreur cryptique du navigateur
  ("Unexpected token '<' ... is not valid JSON"). Ne corrige pas la
  cause d'une panne en amont, mais la rend visible sans ouvrir la
  console.

## 1.5.25
Widget "Programmes les plus rediffusés" (ADN de la chaîne) refondu en
lignes collapsibles.

- **Vignette + titre + badge `x6` justifié à droite + chevron** par
  ligne, cliquable pour déplier.
- **Détail déplié** — même mise en page que le panneau de détail de la
  frise temporelle (`.tl-details`, réutilisée telle quelle plutôt que
  dupliquée) : image, sous-titre, durée · genre · langue, description,
  et la liste des dates de diffusion (`Ven 21 août 06:00, Ven 21 août
  09:30, ...`), plafonnée à 12 puis "+N de plus".
- **`lib/dna.js`** : `most_repeated` porte maintenant l'intégralité des
  métadonnées du contenu (image, sous-titre, description, genre,
  langue, durée, diffusions triées chronologiquement), pas juste
  `{title, count}`. Les champs sont remplis depuis n'importe quelle
  occurrence qui les porte (une rediffusion n'a pas toujours exactement
  les mêmes champs renseignés que la première diffusion).
- **Bug cosmétique corrigé au passage** : le titre affiché utilisait la
  clé de regroupement en minuscules ("morning briefing" au lieu de
  "Morning Briefing") — la casse d'origine est maintenant préservée
  séparément de la clé de regroupement.
- Chaque ligne se déplie indépendamment des autres (vérifié : ouvrir
  une ligne ne perturbe pas l'état repliée des autres).

Vérifié par capture d'écran réelle (clair et sombre) avec plusieurs
programmes rediffusés simultanément, pas juste un seul cas simple.

Nouveau test permanent `verify-most-repeated-detail.mjs` (10
vérifications). Quatre tests existants corrigés au passage — le
nouveau gestionnaire de clic (`window.toggleRepeatedItem`) nécessite un
objet `window` dans le contexte d'exécution isolé de ces tests, comme
c'était déjà le cas pour l'équivalent de la frise temporelle.

## 1.5.24
Deux corrections remontées en testant avec un vrai flux TV Monaco.

- **`xmltv_canal32` → `xmltv_playout`** — renommage complet (format
  interne, fonctions `isCanal32Flavour`→`isPlayoutFlavour`,
  `normalizeXmltvCanal32`→`normalizeXmltvPlayout`, libellé affiché
  "XMLTV Canal32"→"XMLTV Playout"). La détection est structurelle
  (`<id>` + `<subtitle>` sans tiret sur le premier programme), jamais
  liée au nom d'un fournisseur — "Canal32" était juste le nom du
  premier flux où cette forme avait été vue. Un vrai flux TV Monaco
  (`source-info-name="Okast Channels Playout"`) déclenchait la même
  détection, ce qui a révélé le nom trompeur : l'échantillon Canal32
  original vient en fait de **"Canal 32 Playout"** — les deux flux
  réels connus partagent le mot "Playout", pas la marque. Nom choisi
  pour refléter ce que la détection capture réellement (probablement
  une convention d'un logiciel d'automatisation de diffusion partagé
  entre plusieurs chaînes), pas une supposition de marque. Vérifié
  contre les deux flux réels : aucune perte de donnée, le nouveau nom
  décrit juste mieux ce qui se passe déjà correctement.
- **Colonne des jours de la Vue hebdomadaire élargie** (42px → 84px) —
  "Sam 17 août" s'affichait tronqué en "Sam 1..." et illisible. Les
  libellés s'affichent maintenant en entier.

Fixture `xmltv-canal32-sample.xml` volontairement pas renommée (son
nom reste fidèle à sa provenance réelle — c'est un échantillon Canal
32) ; seuls les libellés de test qui la présentent comme "Canal32"
générique ont été clarifiés.

## 1.5.23
Refonte visuelle majeure suivant le mapping détaillé contre le mockup
"OKAST Channel Intelligence" — comble les manques identifiés dans
l'analyse visuelle précédente, adopte les patterns de mise en page du
mockup (cartes séparées, 2 colonnes, table de règles), et ajoute une
infobulle explicative sur chaque widget.

**Nouveaux calculs (`lib/dna.js`, `lib/doctor.js`)** :
- Intervalle médian de rediffusion + % de réairs sous 24h (rotation)
- Mix de classification (rating), masqué si une seule valeur uniforme
- Complétude rating/date de production/dimensions d'image
- Table de règles qualité complète (13 lignes : Règle / Observé /
  Statut / Action), statut PASS/WARN/FAIL/N-A calculé selon la
  sévérité réelle du contrôle

**Restructuration visuelle** :
- ADN de la chaîne éclaté en cartes séparées (Format & rythme,
  Rotation avec anneau SVG, Ampleur & concentration, Architecture de
  grille, Profil horaire, Répartition thématique, Classification,
  Franchise/séries, etc.) plutôt qu'une seule carte monolithique à
  sections empilées
- Anneau de rotation en SVG natif (pas de lib externe), couleur
  `var(--accent)` pour rester visible en clair comme en sombre
- Chips de couverture déplacées vers l'onglet Check (bandeau "Prise en
  charge des métadonnées"), suivant le placement du mockup — retirées
  de l'ADN
- "Complétude des métadonnées" + "Problèmes détectés" côte à côte
  (`.two-col`), Format mix + Rating mix côte à côte
- Table "Moteur de règles qualité" — remplace l'action-par-occurrence
  dans la liste Constats (devenue redondante) par une vue règle-par-règle
- En-tête de chaîne agrandi : bandeau, titre en grand, badge UTC, puces
  fournisseur/période/nombre de programmes
- Carte "Prochaine brique : couverture shoppable superposée" dédiée
  (bordure or, mini-schéma pipeline), suivant le pattern
  "Distributor readiness" du mockup — séparée de la liste générique
  des autres briques
- Badges unifiés en un seul langage visuel (pilule bicolore, teinte
  claire + texte coloré) partout — sévérité des constats, statut des
  règles, chips de couverture
- Icône `(i)` + infobulle au survol sur chaque widget, un helper
  partagé (`infoIcon()` dans utils.js) réutilisé partout

Vérifié par capture d'écran réelle (clair et sombre, onglets Check et
Analyse) plutôt que supposé fonctionner — l'anneau de rotation, les
chips, la table de règles et la carte "prochaine brique" confirmés
lisibles dans les deux thèmes.

Nouveaux tests permanents : `verify-rotation-rating.mjs`,
`verify-rule-engine.mjs`. Plusieurs tests existants mis à jour pour les
nouveaux champs `dna`/`rule_engine` (fixtures simulées enrichies).

## 1.5.22
Regroupement franchise/series dans l'ADN (`lib/dna.js`) — niveau de
risque **prudent** confirmé explicitement avant implémentation :
préférer rater un regroupement plutôt qu'en inventer un faux.

- Trois signaux de corroboration possibles, jamais de correspondance
  floue/similarité — au moins un requis en plus du motif structurel :
  - marqueur de saison explicite (`{Titre} S1 - ...` ou
    `{Titre} Saison N - ...`)
  - données structurées `episode.season`/`episode.episode` (Phase C,
    1.5.21) — corroboration indépendante du texte du titre
  - sous-titre exact en suffixe du titre (`{Titre} : "{Sous-titre}"`,
    guillemets droits ou courbes) — considéré comme sa propre
    corroboration, une correspondance exacte étant déjà une preuve
    forte en soi
- Le marqueur de saison est retiré du nom de franchise affiché (motif
  "{Titre} S1" → "{Titre}"), pas juste détecté puis laissé tel quel.
- Un regroupement n'apparaît que si le même nom de franchise dérivé
  concerne **au moins 2 titres distincts** — un titre isolé, ou une
  simple rediffusion du même titre (déjà couverte par
  `most_repeated`/`repeat_airtime_pct`), n'est pas une "franchise".
- Concentration exprimée en % d'antenne (minutes), même logique que
  `top5_airtime_pct`.
- **Note de transparence** : le marqueur " S1 - " est ancré dans deux
  titres réels (fixtures INWLD), mais ces deux titres appartiennent à
  des émissions *différentes* — aucune fixture réelle disponible ne
  contient plusieurs épisodes d'une même émission. Le mécanisme de
  découpage est donc ancré sur des données réelles, mais son
  comportement de *regroupement* (unifier correctement des épisodes
  d'une même émission) n'est vérifié qu'avec des données synthétiques,
  documenté comme tel plutôt que présenté comme validé en conditions
  réelles.
- Nouvelle section "Franchise / séries" dans la carte ADN — masquée si
  vide (aucun regroupement confiant trouvé), avec un rappel explicite
  du principe prudent dans le texte d'aide.

Nouveau test permanent `verify-franchise-grouping.mjs` (19
vérifications) — couvre spécifiquement le cas de faux positif que ce
design entier existe pour éviter (deux émissions différentes partageant
un mot ou un marqueur de saison, jamais regroupées), plus une passe
contre les 4 fixtures réelles confirmant zéro faux regroupement.

## 1.5.21
Phase C du plan de fusion avec le mockup OKAST — nouvelles extractions
du normalisateur. Champs vérifiés empiriquement contre les vraies
fixtures (INWLD, Canal32) avant d'écrire quoi que ce soit, pas devinés
depuis la seule spec DTD XMLTV.

- **`rating`** (`{system, value}`) — deux formes réelles rencontrées et
  gérées : conforme DTD (`<rating system="TVPG"><value>TV-G</value></rating>`)
  et forme simplifiée de Canal32 (`<rating>3</rating>`, sans système ni
  `<value>`, juste du texte numérique brut).
- **`production_date`** — `<date>`, les trois granularités XMLTV gérées
  (`YYYY`, `YYYY-MM`, `YYYY-MM-DD` selon le nombre de chiffres fournis).
- **`episode`** (`{season, episode, part: {index, total}|null}`) —
  `<episode-num system="xmltv_ns">`, format `saison.épisode.partie`
  zéro-indexé. Recoupé empiriquement avec le système `onscreen` du même
  programme pour confirmer la conversion en 1-indexé ("0.4.0" +
  onscreen "5" → épisode 5, confirmé).
- **`image_width`/`image_height`** — attributs `width`/`height` de la
  première balise `<icon>` (même nœud que `image_url`, pas de lookup
  séparé).
- **Bug latent corrigé au passage** : `textOf()` (utilitaire partagé
  par toutes les extractions texte) ne gérait pas les nœuds numériques
  bruts — `fast-xml-parser` coerce tout contenu purement numérique en
  vrai nombre JS (`<date>20110101</date>` → `20110101`, pas `"20110101"`),
  donc n'importe quel champ texte à contenu numérique était
  silencieusement perdu (`null`) avant ce correctif. Découvert en
  vérifiant `<date>` empiriquement, pas une supposition.
- **`<credits>` volontairement pas extrait** — absent de toutes les
  fixtures réelles disponibles, contrairement à rating/date/episode.
  Pas de fabrication d'extraction sur la seule base du DTD sans preuve
  dans les vrais flux.

Ces champs existent maintenant dans le schéma pivot et remontent
jusqu'à `pivot_sample` dans la réponse `/doctor` — pas encore câblés
dans l'UI (Rating mix, Metadata completeness étendue, etc. restent
Phase D, à faire consommer ces champs une fois disponibles).

Nouveau test permanent `verify-normalizer-metadata.mjs` (30
vérifications) — couvre notamment le format "partie N/M" de
`episode-num`, jamais rencontré dans les fixtures réelles mais prévu
par la spec XMLTV, testé de façon synthétique puisqu'aucune preuve
empirique n'existe pour ce cas précis.

## 1.5.20
- **L'onglet Check se remplit aussi au choix d'une chaîne mémorisée**
  — jusqu'ici, cliquer une chaîne dans la grille ne peuplait que
  l'onglet Analyse, laissant Check vide si on y basculait. Maintenant,
  en plus du chargement Analyse habituel :
  - Le formulaire Check se pré-remplit (source sélectionnée, URL,
    champ contenu collé vidé) — prêt à relancer un vrai check sans
    retaper l'URL.
  - Une carte "Aperçu depuis les données enregistrées" apparaît,
    **basée uniquement sur D1** — dernière vérification, nombre de
    programmes enregistrés (7 derniers jours + 24h à venir), qualité
    connue (% sans erreur via `has_error`, `GET /channel-history`,
    aucune nouvelle route). Explicitement présentée comme un aperçu,
    pas un contrôle complet (la validité XML, les chevauchements, la
    complétude par champ ont besoin d'un vrai parsing, impossible
    depuis D1 seul).
  - Dès qu'un vrai check se termine (`renderReport`), cet aperçu
    disparaît — les données fraîches et complètes du relevé en direct
    priment, pas de doublon d'information à côté.
- Nouveau test permanent `verify-check-d1-preview.mjs` — couvre le
  pré-remplissage du formulaire, le calcul du % de qualité depuis
  `has_error`, et la disparition de l'aperçu après un check réel.

## 1.5.19
Fusion des bonnes idées du mockup "OKAST Channel Intelligence" — Phases
A et B du plan de fusion (KPI de tête + patterns UX), sans toucher à
l'architecture de données sous-jacente (déjà alignée : Doctor=Quality,
DNA=Programming).

**Phase A — KPI de tête**
- `lib/doctor.js` : `timeline_integrity_pct`, `identity_coverage_pct`,
  `duration_consistency_pct` — mêmes compteurs qu'avant, réduits en un
  seul pourcentage de tête chacun. `null` distinct de `0`/`100` quand
  il n'y a pas assez de données pour mesurer (ex : un flux à un seul
  programme n'a pas de transition à évaluer pour l'intégrité de la
  grille).
- `lib/dna.js` : durée médiane/moyenne (`median_duration_minutes`,
  `mean_duration_minutes`), concentration top5/top10 en **% d'antenne
  réel** plutôt qu'en nombre d'occurrences (`top5_airtime_pct`,
  `top10_airtime_pct`), `repeat_airtime_pct` (rediffusion pondérée par
  la minute — un programme diffusé une fois mais long peut dominer
  l'antenne malgré une seule occurrence, ce que `repetition_rate_pct`
  existant, pondéré par occurrence, ne capture pas).
- Ligne de cartes KPI sur Check (Quality) et Analyse (DNA), CSS
  `.kpi-row`/`.kpi-card` repris du mockup dans notre identité
  navy/or/Fraunces plutôt que leur bleu/Inter.

**Phase B — patterns UX**
- Histogramme adaptatif de durée (`duration_histogram`) — buckets
  calculés depuis la distribution réelle (quintiles), pas des tranches
  fixes. Coexiste avec `duration_profile` existant (fixe), ne le
  remplace pas — deux cadrages complémentaires.
- Chips de couverture par dimension (`dna.coverage` : catégorie/image/
  langue → disponible/partielle/indisponible/**uniforme** — présent
  mais toujours la même valeur, donc sans variance utile).
- `action` recommandée sur chaque type de problème Doctor, centralisée
  dans une seule table (`ISSUE_ACTIONS`) plutôt que dispersée sur
  chaque point d'appel — affichée sous chaque constat dans la table.
- 3 grosses cartes de résumé ("Issues detected") au-dessus de la table
  Constats détaillée, agrégées par code sur l'ensemble des problèmes.

**Point d'architecture noté, pas résolu ici** : `identity_coverage_pct`
ne peut se calculer qu'à partir d'un check en direct — D1 ne stocke pas
le schéma d'ID par programme. Reste donc exclusivement dans le KPI
Quality du Check tab (pas dans celui du DNA, qui doit rester cohérent
entre modes "relevé en direct" et "semaine/historique" depuis D1).
Piste Phase C/D si ce KPI doit un jour être disponible aussi en mode
D1 seul (même logique que l'ajout de `has_error` en 1.5.16).

**Deux bugs trouvés et corrigés en testant l'histogramme adaptatif** :
durées toutes identiques produisant un bucket vide à côté du bucket
plein (déjà vu et pensé corrigé en amont, mais un second cas — un
échantillon de seulement 2 programmes — révélait le même symptôme pour
une raison différente, un boundary de quintile tombant après le
dernier point de données). Résolu en filtrant tout bucket à `count: 0`
de la sortie, plutôt qu'en essayant de rendre l'algorithme de
découpage plus sophistiqué pour des échantillons non représentatifs.

Nouveaux tests permanents : `verify-doctor-headline-kpis.mjs`,
`verify-dna-headline-kpis.mjs`.

## 1.5.18
Refonte majeure de l'entrée dans l'app — les chaînes déjà suivies n'ont
plus besoin d'être re-analysées à chaque fois pour consulter Frise/
Heatmap/ADN, qui lisent déjà D1 depuis plusieurs versions.

- **Grille de chaînes mémorisées** en haut de page (icône + nom),
  toujours visible au-dessus des onglets. Clic sur une chaîne → onglet
  Analyse peuplé **uniquement depuis D1** (Frise calée sur "maintenant",
  Heatmap, ADN par défaut sur "Une semaine") — aucun fetch/parse
  déclenché. Tuile "+" → bascule vers Check pour un nouveau lien.
- **Logo de chaîne** — simple URL d'image (pas d'upload), éditable dans
  l'onglet Check quand une source enregistrée est sélectionnée (clé
  maître uniquement, même garde que la suppression). Affiché dans la
  grille et en en-tête Analyse.
- **`channelId` maintenant mémorisé** sur chaque source (`models/sources.js`)
  — capturé automatiquement à chaque check réussi, condition
  nécessaire pour que la grille puisse faire le lien chaîne → D1.
- **Bouton "Actualiser" dans l'en-tête Analyse** (frise, heatmap, ADN
  comprises) — relit la source XML à la demande via `POST /channel-refresh`
  (résolution automatique de l'URL depuis le `channel_id`), puis
  recharge l'affichage. Cas limite géré explicitement : si le scope ADN
  affiché est "Ce relevé" (relevé en direct, pas D1), l'actualisation
  ne le retouche pas — le re-fetcher avec des données vides l'aurait
  vidé pour rien.
- **Cron d'actualisation automatique** (toutes les 6h, `refreshAllChannels`)
  — reparcourt chaque chaîne mémorisée en arrière-plan, réutilise
  l'insert-only + dédoublonnage à la lecture déjà en place (pas de
  logique de diff séparée nécessaire). Plafonné à 20 chaînes par
  exécution pour rester dans un budget CPU raisonnable — au-delà,
  l'excédent attend le cycle suivant plutôt que de risquer de dépasser
  le budget en une seule fois. Comme documenté dans la section CPU
  Workers, cette fonctionnalité demande dans les faits le plan payant
  dès qu'il y a plus qu'une poignée de chaînes.
- **Logique fetch+parse+persist extraite** de `/doctor`
  (`runCheckAndPersist` dans `routes/doctor.js`) — une seule
  implémentation, appelée par la route HTTP, le cron, et le bouton
  refresh, plutôt que trois copies qui pourraient diverger. Confirmé
  que `/doctor` se comporte identiquement après ce refactor.

Nouveaux tests permanents : `verify-refresh-all-channels.mjs` (plafond,
tolérance aux pannes par chaîne, chaînes sans URL ignorées),
`verify-channel-only-mode.mjs` (bootstrap Frise/ADN depuis le seul
channel_id), `verify-channel-picker.mjs` (rendu grille, clic → Analyse,
tuile "+"), `verify-refresh-button.mjs` (y compris le cas "Ce relevé"
qui ne doit pas se recharger).

## 1.5.17
- **Bugfix (signalé par Cédric)** : erreur 500 sur `/channel-dna` en
  mode "Une semaine"/"Historique complet". Cause confirmée par
  reproduction locale : la migration `0003_error_flag.sql` (colonne
  `has_error`, livrée en 1.5.16) n'avait pas encore tourné contre la
  vraie base D1 — `queryProgramsInRange` sélectionne cette colonne
  inconditionnellement, donc toute route qui en dépend
  (`/channel-dna`, `/channel-heatmap`) échouait tant que la migration
  n'était pas appliquée. Le code lui-même était correct ; c'est un
  problème d'ordonnancement déploiement-code / migration-base.
  **Action requise côté Cédric** : exécuter la migration 0003 contre
  la base réelle (`--remote`), voir README section Provisionnement.
- **Erreurs de schéma désormais actionnables plutôt qu'une trace
  brute** — `queryProgramsInRange` détecte spécifiquement les erreurs
  D1 "no such column" et les reformule avec le geste correctif exact
  (quelle commande lancer), au lieu de laisser remonter le
  `SQLITE_ERROR` tel quel. `/channel-history`, `/channel-dna`,
  `/channel-heatmap` renvoient maintenant un JSON 500 propre plutôt que
  de laisser l'exception se propager jusqu'à la page d'erreur générique
  de Cloudflare — utile la prochaine fois qu'un schéma diverge du code
  déployé, pas seulement pour ce cas précis. Une AUTRE erreur D1 (pas
  une colonne manquante) n'est volontairement pas ré-étiquetée, pour ne
  pas masquer un vrai problème différent sous un message trompeur —
  vérifié explicitement par test.
- Nouveau test permanent `verify-schema-error-message.mjs`.

## 1.5.16
- **Vue hebdomadaire (heatmap jour × heure)** — nouvelle carte dans
  l'onglet Analyse, entre la frise et l'ADN. Grille 7 jours × 24
  heures (granularité à l'heure), une métrique sélectionnable colore
  chaque case :
  - **Densité** — minutes de programmation couvrant l'heure (0-100%)
  - **Fraîcheur** — part de contenu neuf vs rediffusions (titre
  apparaissant une seule fois vs plusieurs fois dans la semaine)
  - **Qualité des données** — part de programmes sans erreur Doctor
  sur ce créneau
  - Sélecteur de semaine + bouton "Aujourd'hui" (même pattern que
  l'ADN). Clic sur une case → détail en dessous.
- **Nouvelle colonne D1 `has_error`** (migration `0003_error_flag.sql`)
  — calculée une seule fois à l'écriture depuis les mêmes flags Doctor
  qui alimentaient déjà la barre rouge de la frise
  (`ERROR_SEVERITY_FLAGS`, maintenant exporté depuis `lib/doctor.js`
  comme source unique de vérité plutôt que dupliqué). `NULL` pour les
  lignes antérieures à cette migration — traité comme "inconnu" dans
  les agrégats, jamais compté comme "sans erreur" par défaut.
  - Bénéfice collatéral : la barre rouge de la frise marque désormais
  aussi les blocs historiques chargés depuis D1 (`/channel-history`),
  pas seulement ceux du check en cours.
- **Bug trouvé et corrigé pendant les tests** — le filtre initial de
  `buildHeatmap()` excluait purement les programmes à durée nulle ou
  invalide (fin ≤ début), donc précisément la classe d'erreur la plus
  sévère de Doctor disparaissait sans jamais apparaître dans la
  métrique Qualité. Corrigé : ces programmes contribuent toujours 0 à
  la densité (pas d'antenne réelle) mais comptent bien dans la qualité.
- **Deux bugs d'échappement Unicode trouvés et corrigés avant même de
  tester** (double antislash au lieu de simple dans les caractères
  accentués/ellipse du nouveau fragment) — la méthode de vérification
  par exécution réelle (pas juste visuelle) a aussi débusqué plusieurs
  défauts dans le harnais de test lui-même (simulation DOM incomplète),
  corrigés au passage.
- Nouveaux tests permanents : `verify-heatmap.mjs` (agrégation pure —
  passage de minuit, plafonnement, cas de durée nulle),
  `verify-heatmap-client.mjs` (rendu réel, clic, bouton "Aujourd'hui").

## 1.5.15
Cinq ajustements sur la vue Analyse :
- **Bouton "Aujourd'hui"** à côté du sélecteur de date (ADN → Une
  semaine) — réinitialise à la semaine par défaut (aujourd'hui - 6j) et
  relance le calcul.
- **Nom de la chaîne en en-tête** de la vue Analyse (+ fournisseur si
  connu) — l'info était perdue en naviguant dans cet onglet, visible
  maintenant juste au-dessus de la frise.
- **Panneau de détails de la frise enrichi** — description, genre,
  langue, durée : tout ce que l'import a capturé pour ce programme
  (déjà présent dans `report.timeline_programs` depuis 1.5.11/1.5.14,
  juste pas encore affiché).
- **"Connecté avec la clé maître" déplacé dans le header général**
  (bandeau navy, à côté du bouton de thème) — visible quel que soit
  l'onglet actif plutôt que de sembler rattaché à un onglet particulier.
- **Barre rouge horizontale en bas des blocs en erreur** sur la frise —
  calibré sur les flags réellement de sévérité "erreur" dans
  `doctor.js` (`missingTitle`, `missingTime`, `invalidRange`,
  `zeroDuration`) ; les warnings comme les chevauchements ne
  déclenchent pas la marque. Vérifié précisément : un programme en
  chevauchement (warning) ne reçoit pas la barre, un programme à plage
  horaire invalide (erreur) la reçoit.

**Bug trouvé et corrigé en testant le point 5** — un programme à durée
nulle (fin = début) tombait exactement sur la borne de la fenêtre
interrogée en D1 (introduite en 1.5.14) et se faisait exclure
silencieusement de `timeline_programs`, donc invisible sur la frise et
donc jamais marquable en rouge. Corrigé en ajoutant 1 seconde de marge
de chaque côté de la fenêtre — les créneaux à bornes exactes (tickers,
items "permanent", cas déjà rencontré sur Canal32) ne sont plus coupés
silencieusement.

Nouveaux tests permanents (`verify-timeline-error-marker.mjs`,
`verify-analyse-enhancements.mjs`, `verify-analyse-e2e.mjs` — ce
dernier rejoue la chaîne complète flux→Doctor→rendu avec une fixture
dédiée, sans dépendre du réseau ni de D1).

## 1.5.14
- **Fenêtre de la frise : 6h → 4h** — plus lisible, blocs moins
  compressés à largeur de page égale.
- **La frise est maintenant réellement sourcée depuis D1** — jusqu'ici,
  l'affichage initial (correspondant au check qui vient de tourner)
  utilisait directement les données du parsing en mémoire ; seule la
  navigation au-delà de cette fenêtre interrogeait D1. Désormais,
  `/doctor` attend l'écriture D1 (n'est plus fire-and-forget), puis
  relit la même plage depuis la base — `report.timeline_programs` (ce
  que la frise affiche) vient de cette relecture, pas du pivot brut.
  - `report.programs` (table Programmes/Constats, qui a besoin des
  flags de validation que D1 ne stocke pas) reste sourcé du parsing
  frais, volontairement inchangé.
  - Repli propre si D1 indisponible ou en échec : les données brutes
  reformées dans le même format, la frise continue de fonctionner,
  juste sans garantie D1 dans ce cas précis.
  - **Prouvé, pas supposé** — nouveau test avec un mock D1 qui renvoie
  un programme "fantôme" absent du XML brut : confirmé que
  `timeline_programs` contient ce fantôme (donc vient bien de D1) et
  que `programs` ne le contient pas (donc reste bien sourcé du parsing
  frais). Un simple contrôle "les données correspondent" n'aurait pas
  suffi à distinguer les deux chemins, vu qu'ils contiennent
  normalement les mêmes données juste après un check.
  - Écriture D1 non-bloquante (`ctx.waitUntil`) désormais attendue
  (`await`) pour ce même endpoint — ajoute une latence réseau (pas de
  coût CPU, D1 ne compte pas dans le budget Workers) mais garantit la
  cohérence affichage ↔ base.

## 1.5.13
- **Instrumentation `Server-Timing` sur `/doctor`** — chaque réponse
  inclut un en-tête `Server-Timing` (`normalize;dur=…, doctor;dur=…,
  dna;dur=…, total;dur=…`), visible dans l'onglet Réseau du navigateur
  ou via `curl -sD -`. Remplace la nécessité de deviner le coût CPU
  réel — un benchmark Node.js tenté dans cette même session s'est
  avéré ne PAS refléter fidèlement le comportement réel de l'isolate
  Workers (voir ci-dessous), donc mesurer en conditions réelles plutôt
  que d'extrapoler devient la référence désormais.
  - `lib/http.js` : nouveau helper `serverTimingHeader()`, et `json()`
  accepte maintenant des en-têtes additionnels.
  - Découverte en creusant la question du plafond `DNA_QUERY_LIMIT`
  (5000, posé arbitrairement en 1.5.11 sans base réelle) : sur isolate
  chaud (`wrangler dev`, runtime Workers réel — pas juste Node), un
  petit flux de test tombe à ~1ms, mais un flux réaliste de 300
  programmes prend 40-80ms et un flux de 1000 en prend 120-140ms — le
  vrai goulot n'est pas `buildDna()` mais le parsing XML
  (`fast-xml-parser`). Ces chiffres dépassent déjà le budget CPU de
  10ms du plan gratuit Cloudflare Workers pour des flux de cette
  taille — indépendamment de tout ce qui a été construit cette session,
  et pas visible avec les petites fixtures utilisées jusqu'ici en test.
  - Pas de changement de code correctif appliqué pour l'instant : plutôt
  que deviner un nouveau plafond, l'observabilité en place permet
  maintenant de trancher sur des chiffres réels plutôt qu'un proxy.
  - Scripts de benchmark ajoutés (`scripts/benchmark-dna.mjs`,
  `scripts/benchmark-full-pipeline.mjs`) — utiles pour ré-évaluer après
  un futur changement du normalisateur ou de `buildDna()`.

## 1.5.12
- **Optimisations D1, en prévision de la croissance des données** —
  l'écriture insert-only (voulue pour le futur diff de changements)
  fait qu'une chaîne activement suivie accumule des doublons de
  créneaux à chaque re-check ; la requête de dédoublonnage
  (`queryProgramsInRange`, utilisée par la frise ET l'ADN) fait donc
  de plus en plus de travail avec le temps, même si le volume de
  contenu *utile* reste stable.
  - **Index composite** (`migrations/0002_perf_index.sql`) sur
  `(channel_id, start_at, end_at, checked_at)` — couvre entièrement le
  GROUP BY et la jointure de dédoublonnage, remplace l'ancien index à
  2 colonnes devenu redondant (supprimé).
  - **Purge de rétention par lots** — un seul `DELETE` géant sur des
  centaines de milliers de lignes risquait un timeout D1 lors de la
  première grosse purge. Découpé en lots de 2000 (`DELETE ... WHERE id
  IN (SELECT id ... LIMIT ?)`, boucle jusqu'à épuisement). Testé
  précisément aux frontières de lots (137 lignes à supprimer avec des
  lots de 20 → 137 supprimées exactement, pas 140 ni 100).
  - **`/admin/db-stats` enrichi** — `approx_content_bytes` (somme des
  colonnes texte, borne basse honnête, PAS la taille disque réelle :
  `PRAGMA page_count` est bloqué par D1 avec `SQLITE_AUTH`, vérifié en
  local). Pour la taille réelle : `wrangler d1 info es-epgdoctor-programs
  --config wrangler.toml` (CLI, hors Worker).
  - **Signal de troncature sur `/channel-dna`** — un agrégat 90 jours
  sur une chaîne très active peut dépasser la limite de sécurité
  (5000 programmes). Plutôt que de sous-représenter silencieusement,
  la réponse inclut `truncated: true`, affiché comme un avertissement
  discret dans la carte ADN.
- Pistes identifiées mais pas encore nécessaires — voir "Limites
  connues et pistes de scaling" dans le README.

## 1.5.11
- **Frise : navigation vers le futur confirmée** — la logique
  d'extension (1.5.10) était déjà symétrique passé/futur mais n'avait
  été testée que vers le passé. Ajout d'un test dédié + vérification
  bout en bout avec un programme réellement futur injecté en D1 :
  fonctionne sans changement de code, juste jamais exercé jusqu'ici.
- **Sélecteur de période pour l'ADN** — nouvelle route
  `GET /channel-dna?channel_id=X&range=week|90d[&week_start=…]` qui
  agrège les programmes déduppliqués sur la période choisie et calcule
  le profil ADN dessus (réutilise `buildDna()` tel quel — aucune
  duplication de logique de calcul). Dans l'onglet Analyse, un
  sélecteur au-dessus de la carte ADN : "Ce relevé" (défaut, comporte-
  ment inchangé) / "Une semaine" (avec sélecteur de date de début) /
  "Historique complet (90j)".
  - `queryProgramsInRange` (déjà utilisée par la frise) étendue pour
  renvoyer aussi description/durée/langue — une seule requête sert les
  deux usages, pas de duplication SQL.
  - Vérifié avec un vrai jeu de données étalé sur 4 jours distincts :
  l'agrégat hebdomadaire fusionne bien les 4 programmes (pas juste le
  dernier jour), mots-clés cumulés correctement sur "Ocean Deep Dive"
  et sa rediffusion. Une semaine sans données renvoie `dna: null`,
  affiché proprement côté client ("Aucune donnée pour cette période").
  - Sans `channel_id` sur le relevé (flux malformé), le sélecteur ne
  s'affiche simplement pas — l'ADN du relevé courant reste visible.

## 1.5.10
- **La frise lit maintenant l'historique D1** — naviguer au-delà de
  ce que le check en cours couvre déclenche une requête vers
  `/channel-history`, qui étend la fenêtre chargée en mémoire au lieu
  de bloquer aux bornes du relevé initial. Ne re-fetch jamais une
  plage déjà chargée ; ne fetch que le morceau manquant à chaque pas
  de 6h.
- **Dédoublonnage à la lecture** — insert-only côté écriture (1.5.9)
  signifie qu'un créneau peut avoir été enregistré plusieurs fois (une
  fois par check qui l'a vu). `queryProgramsInRange` groupe par
  `(channel_id, start_at, end_at)` et ne garde que la ligne du check le
  plus récent pour chaque créneau — vérifié précisément avec 3 versions
  du même créneau, seule la plus fraîche remonte, avec ses bonnes
  catégorie/image (pas un mélange des trois).
  - Isolation par chaîne et filtrage par plage temporelle vérifiés dans
  la même passe (un programme d'une autre chaîne, ou hors fenêtre,
  n'apparaît jamais).
- Nouvelle route `GET /channel-history` (niveau utilisateur normal,
  comme `/doctor` — pas réservée à la clé maître).
- Sans `channel_id` sur le relevé (flux malformé), la frise retombe
  sur son ancien comportement : navigation bornée à ce qui a été
  chargé, pas de tentative de requête.
- Testé bout en bout avec le vrai `channel_id` produit par le
  normalisateur, pas un identifiant de test isolé — un programme
  injecté manuellement en D1 comme "ancien check" remonte correctement
  aux côtés du relevé en direct.

## 1.5.9
- **Persistance en D1** — chaque programme analysé est maintenant
  enregistré en base (`models/programs.js`, table `programs`,
  `migrations/0001_init.sql`), au lieu de disparaître à la fin de la
  réponse. Prérequis direct pour les items roadmap "surveillance de
  changements" et suivi de l'ADN dans le temps.
  - **Insert-only, pas de dédup** — chaque check écrit un nouveau
  cliché, même si le programme existait déjà d'un check précédent.
  Volontaire : c'est ce qui permettra plus tard de diffé deux relevés
  du même flux. La croissance est bornée par la rétention, pas par la
  déduplication à l'écriture.
  - **Rétention 90 jours** — purge automatique via Cron Trigger
  quotidien (`scheduled()` dans `index.js`, 03:00 UTC), pas de job
  externe à gérer.
  - Écriture en `ctx.waitUntil` (non bloquante) — contrairement à
  l'upsert des sources, rien dans la réponse ne dépend d'une relecture
  immédiate, donc pas de risque de race condition à gérer ici.
  - Nouveau endpoint diagnostic `GET /admin/db-stats` (clé maître) —
  nombre de lignes, canaux distincts, bornes temporelles, pour
  confirmer que ça tourne sans construire une UI d'historique complète.
  - Vérifié en conditions réelles : insertion confirmée via
  `/admin/db-stats`, comportement insert-only confirmé (deux checks
  identiques → le double de lignes, pas de remplacement), purge de
  rétention testée à la frontière exacte (ligne à 89 jours survit,
  ligne à 120 jours supprimée).
  - Provisionnement nécessaire avant déploiement — voir README.

## 1.5.8
- **Cadre sur chaque bloc de la frise** — bordure complète (plus
  seulement un séparateur droit à peine visible) pour lire la durée
  d'un programme d'un coup d'œil via la largeur du bloc encadré.
- **Panneau de détails au clic** — cliquer un bloc affiche en dessous
  de la frise : titre, sous-titre, horaires exacts, durée en minutes,
  catégories, vignette agrandie. Le bloc actif est mis en évidence
  (bordure gold). Changer de fenêtre de 6h masque le panneau si le
  programme sélectionné n'est plus visible, plutôt que d'afficher une
  info obsolète.
- `scripts/verify-timeline.mjs` étendu pour exécuter réellement le
  clic (pas juste inspecter le HTML) et valider que chaque attribut
  `onclick` généré parse comme du JS valide — même méthode de
  vérification qui avait détecté l'aller-retour d'échappement en 1.5.7.

## 1.5.7
- **ADN déplacé dans l'onglet Analyse** — la carte "ADN de la chaîne"
  n'apparaît plus dans les résultats du Check ; elle s'affiche
  maintenant dans l'onglet Analyse, avec un état vide explicite tant
  qu'aucune analyse n'a été lancée.
- **Frise temporelle** — nouvel outil en tête de l'onglet Analyse.
  Chaque programme est un bloc positionné par son horaire réel (plus
  précis que la grille 5 minutes qui sert de repère visuel), avec
  vignette 16:9 + titre. Une fenêtre de 6h occupe toute la largeur de
  la page ; navigation ← 6h / 6h → pour parcourir le reste du flux.
  Horaires en UTC (non ajustés à un fuseau audience — précisé dans
  l'interface).
  - `image_url` ajouté aux lignes de `report.programs` (nécessaire à la
  frise, absent jusqu'ici — la table Programmes en bénéficie aussi
  indirectement, même si elle ne l'affiche pas).
  - v1 : une seule ligne, pas d'empilement en cas de chevauchement
  (cas déjà détecté en erreur par Doctor, donc rare en pratique).
  - Item de roadmap "Visualiseur EPG hebdomadaire" reformulé en
  "Visualiseur hebdomadaire agrégé" pour refléter ce qui reste
  (heatmap multi-jours, couverture shoppable superposée) — la frise
  simple est désormais construite.
- Piège d'échappement rencontré puis corrigé pendant le développement :
  un aller-retour sur l'échappement du gestionnaire `onerror` de la
  vignette, confirmé cette fois par exécution réelle du JS généré
  (`scripts/verify-timeline.mjs`) avant livraison, pas seulement à l'œil.

## 1.5.6
- **ADN de la chaîne** — nouvelle carte dans les résultats du Check,
  après Programmes. Profil de contenu calculé côté serveur
  (`lib/dna.js`) à partir du relevé analysé :
  - répartition thématique (temps d'antenne par catégorie)
  - profil horaire (répartition nuit/matin/après-midi/soirée, en UTC)
  - profil de durée (court/standard/long/très long)
  - taux de répétition + programmes les plus rediffusés
  - mots-clés dominants (extraction + filtrage anti-bruit FR/EN)
  - répartition par langue
  - Extraction de la langue (`<language>`) ajoutée au normalisateur
  XMLTV au passage (absente jusqu'ici du schéma pivot).
  - v1 volontairement limité à un seul relevé — le suivi de l'ADN dans
  le temps (plusieurs relevés) est un v2 naturel une fois la brique
  "surveillance de changements" du roadmap posée, pas anticipé ici.
  - Calcul agrégé uniquement renvoyé au client (pas les descriptions
  complètes de chaque programme) pour ne pas alourdir la réponse.

## 1.5.5
- **Source brute colorisée** — après chaque analyse, une carte "Source
  brute" apparaît en haut des résultats avec le contenu XML/JSON réel
  qui a été analysé (fetché ou collé), formaté et coloré syntaxiquement
  (balises, attributs, valeurs, commentaires pour XML ; clés, chaînes,
  nombres, booléens pour JSON). Bouton "Copier" inclus. Aperçu plafonné
  à 200KB côté serveur pour borner la taille de réponse.
- Colorisation dépendance-zéro (petit tokenizer regex maison,
  `client/source-viewer.js`), cohérente avec le choix déjà fait de ne
  pas ajouter de librairie externe. Utile en particulier pour repérer
  visuellement ce genre de cas : c'est en le demandant que le bug
  1.5.4 (icônes multiples) a été confirmé sur le flux réel.

## 1.5.4
- **Correctif — faux positifs "sans image"** : sur un flux avec plusieurs
  balises `<icon>` par programme (courant sur certains flux EPG multi-
  format d'image — logo, clean, title, episodic... jusqu'à 19 variantes
  observées sur un flux réel), `fast-xml-parser` renvoie un tableau au
  lieu d'un objet unique, et l'ancien code (`p.icon?.['@_src']`) ne
  savait lire que le cas "un seul icon". Un programme avec 6 icônes se
  voyait donc signalé à tort comme "sans image". Corrigé en normalisant
  toujours via un tableau et en prenant la première entrée.
- **Durcissement du même type de piège pour titre/sous-titre/description** :
  le DTD XMLTV autorise plusieurs `<title>`/`<desc>` par programme (une
  par langue). `textOf()` traite maintenant aussi ce cas (prend la
  première langue) au lieu de renvoyer `null` — pouvait produire de faux
  "titre manquant" sur des flux multilingues, bien que non observé sur
  un flux réel à ce jour.
- Reproduit avec un extrait réel du flux en cause avant/après correctif
  (50 % de faux positifs sans le correctif → 0 % avec), vérifié aussi en
  conditions réelles via le Worker. Deux nouvelles fixtures de
  non-régression permanentes (`xmltv-multi-icon.xml`,
  `xmltv-multi-title.xml`) ajoutées à `test.mjs`.

## 1.5.3
- **Modularité des fichiers** — refactor pur, aucun changement fonctionnel.
  `frontend.js` (841 lignes, CSS+HTML+JS mélangés) éclaté en
  `frontend/styles.js`, `frontend/markup/*.js` (un fichier par onglet)
  et `frontend/client/*.js` (un fichier par fonctionnalité — auth,
  users, sources, constats, programmes, run). `index.js` réduit à un
  simple routeur ; la logique métier vit maintenant dans `lib/`
  (normalizer, doctor, http), `models/` (users, sources — accès KV) et
  `routes/` (un handler par route). Au passage, `esc`/`escUser`
  (fonctions strictement identiques) unifiées en une seule.
  Vérifié par comparaison structurelle avant/après (mêmes 39 id
  d'éléments, même fonctions, JS généré syntaxiquement valide) puis en
  repassant toute la suite de tests existante contre la nouvelle
  arborescence.

## 1.5.2
- **Correctif** : le select des sources ne se mettait pas à jour après
  l'analyse d'une nouvelle URL (l'enregistrement passait par
  `ctx.waitUntil`, non bloquant — la réponse partait parfois avant que
  l'écriture KV soit terminée). L'enregistrement est maintenant `await`-é
  avant de répondre, donc toujours visible dès le prochain rafraîchissement
  du select.
- **Renforcement de l'unicité** : URL nettoyée (`trim`) avant hashage, et
  `listSources` répare désormais automatiquement toute entrée en double
  détectée à la lecture (garde la plus récemment vérifiée, supprime les
  autres) — filet de sécurité contre une éventuelle course en écriture
  concurrente, sans dépendre d'une opération KV atomique.
- Le fournisseur (`source-info-name`) s'affiche maintenant à côté du nom
  de la chaîne dans la carte de résultat, pas seulement dans le select.

## 1.5.1
- **Mémorisation des sources EPG** — chaque analyse réussie par URL
  enregistre automatiquement le lien (nom de chaîne + fournisseur
  extraits du flux lui-même : `source-info-name` en XMLTV, "OKAST" pour
  le JSON natif). Onglet Check : un `<select>` propose les sources déjà
  vues (sans doublon, dédupliqué par hash d'URL) ou accepte un nouveau
  lien. Suppression d'une entrée réservée à la clé maître.

## 1.5.0
- Sous-menu horizontal **Check / Analyse / Users** — structure l'affichage
  au lieu d'empiler les cartes verticalement. "Analyse" présente la
  feuille de route (prochaines briques), "Users" n'apparaît que pour la
  clé maître.
- Numérotation de build introduite rétroactivement (ce changelog) et
  affichée directement en pied de page.

## 1.4.0
- Table **Programmes** — détail ligne par ligne des programmes concernés
  par chaque type de problème (sans image, sans catégorie, bug durée=0,
  chevauchement, etc.), filtrable et paginée. Les flags par programme et
  les agrégats de Constats partagent le même calcul dans `doctor.js`
  pour ne jamais diverger.

## 1.3.0
- Support **PWA** — manifest, icônes (192/512, motif ECG/pulse navy/gold),
  favicon SVG, service worker de coquille (cache uniquement `/`, le
  manifest et les icônes — jamais `/doctor`, `/whoami`, `/admin/*`).

## 1.2.0
- Pagination + filtres classiques sur la section **Constats** (recherche,
  filtre par sévérité, sélecteur "par page"), même gabarit que les tables
  de logs d'`admin.html`.

## 1.1.0
- Gestion des utilisateurs — tokens individuels sur Workers KV
  (`EPGDOCTOR_USERS`), clé maître (`DOCTOR_KEY`) qui fonctionne toujours,
  activation/désactivation immédiate, `GET /whoami` pour la résolution
  d'identité côté frontend.

## 1.0.0
- Première livraison : **Doctor** (contrôles structurels et qualité) +
  **Normalisateur** multi-format (JSON OKAST natif, XMLTV générique,
  XMLTV Canal32) vers un schéma pivot unique. Détection de format,
  distinction erreur/avertissement/info, garde-fou anti-SSRF sur
  `POST /doctor`.
