# EPG Doctor — app mobile (v1)

App React Native (Expo) consultant l'API interne d'es-epgdoctor —
mêmes routes et même authentification (Bearer token) que le web,
pas l'API partenaire `/v1/api/*` (celle-ci n'expose pas l'ADN ni un
historique sur plage arbitraire).

**Périmètre v1** : onglet Analyse uniquement — Frise, Semaine,
Heatmap, ADN. Choix explicite de Cédric (2026-08-29) : iOS en
premier, React Native/Expo pour couvrir Android sans réécriture.

## Structure

```
App.tsx                          — point d'entrée, providers
src/api/client.ts                — couche fetch, Bearer token, stockage sécurisé (expo-secure-store)
src/api/types.ts                 — types TS, vérifiés contre le vrai backend (routes/programs.js, lib/dna.js, lib/heatmap.js)
src/auth/AuthContext.tsx         — état d'authentification, vérifie les identifiants stockés au lancement
src/navigation/RootNavigator.tsx — Login ↔ (ChannelList → ChannelDetail)
src/screens/LoginScreen.tsx      — saisie adresse serveur + clé
src/screens/ChannelListScreen.tsx — liste des chaînes mémorisées (GET /sources)
src/screens/ChannelDetailScreen.tsx — bascule Frise/Semaine/Heatmap/ADN
src/screens/views/FriseView.tsx     — fenêtre glissante de quelques heures (GET /channel-history)
src/screens/views/SemaineView.tsx   — semaine complète, liste groupée par jour (même endpoint, plage 7j)
src/screens/views/HeatmapView.tsx   — grille 7×24, 3 métriques (GET /channel-heatmap)
src/screens/views/DnaView.tsx       — KPIs + catégories + programmes les plus rediffusés (GET /channel-dna)
```

## Lancer en local (Xcode, build de développement)

Cédric a un compte Apple Developer et Xcode déjà en main — pas besoin
de passer par Expo Go (qui demande un compte Expo.dev pour signer ses
manifestes) ni par un compte Expo du tout.

```bash
npm install
npx expo run:ios
```

Génère le vrai projet Xcode natif (`ios/`), compile, et lance l'app
sur le simulateur iOS en une seule commande — ouvrable aussi
directement dans Xcode (le `.xcworkspace` généré dans `ios/`, dont le
nom exact dépend du nom d'app dans `app.json`) si tu préfères repasser
en main. Nécessite CocoaPods (`pod --version` pour vérifier, `sudo gem
install cocoapods` sinon).

Pour tester sur un vrai iPhone plutôt que le simulateur : branche-le
en USB, sélectionne-le comme cible dans Xcode, relance avec
`npx expo run:ios --device`. La première fois, il faut faire confiance
au certificat développeur sur l'iPhone (Réglages → Général → VPN et
gestion de l'appareil).

Android : `npx expo run:android`, même logique (Android Studio +
émulateur ou appareil branché).

À la connexion dans l'app : adresse du serveur (`https://
es-epgdoctor.cedric-monnier.workers.dev`) et une clé — la clé
maîtresse fonctionne, ou un compte créé depuis l'onglet Users du web
(même système d'authentification que le web, `Authorization: Bearer
<token>`).

## Vers TestFlight — directement depuis Xcode

Puisque le développement se fait déjà via un build natif local, la
voie la plus directe vers TestFlight est celle que Xcode propose
nativement, sans rien d'Expo dans la boucle :

**Product → Archive**, puis **Distribute App → App Store Connect →
Upload**, avec ton compte Apple Developer déjà configuré. Une fois
l'upload terminé, le build apparaît dans App Store Connect et peut
être assigné à des testeurs TestFlight.

Alternative si tu préfères un jour déléguer la compilation (ex. CI,
ou pas de Mac sous la main) : **EAS Build**, le service cloud d'Expo,
compile aussi pour iOS sans machine Apple locale. Nécessite un compte
Expo (gratuit) à ce moment-là, contrairement à la voie Xcode
ci-dessus.

```bash
npm install -g eas-cli
eas login
eas build:configure
eas build --platform ios
eas submit --platform ios   # pousse directement vers TestFlight
```

## Choix assumés dans cette v1 — à ajuster si besoin

- **Onglet Programmes** (2026-08-30) — intelligence par titre, portée
  depuis `markup/tab-content.js` / `client/content-view.js`. Sélecteur
  période (jour/semaine/90j) puis titre, dans cet ordre — la période
  détermine réellement quels titres apparaissent, même dépendance que
  le web. **Sélecteur de titre en modal filtrable**, pas un picker à
  roue natif : jusqu'à 200 titres possibles
  (`MAX_CONTENT_TITLES`, `lib/content-intelligence.js`), une roue
  serait impraticable à faire défiler pour un tel volume. Fiche
  "Détails" toujours visible, le reste en 5 accordéons (Exposition &
  Rotation ouvert par défaut, Calendrier & Rythme, Contexte,
  Publicité, Pistes). Tags IAB non portés — réservés à la clé
  maîtresse sur le web (édition, pas consultation), même décision que
  pour le mapping IAB de l'ADN. Les deux comparaisons opt-in du web
  (période précédente, second titre) également hors périmètre —
  complexité significative, pas encore justifiée.
- **Semaine en liste groupée par jour**, pas en grille visuelle 2D
  comme le web — plus lisible sur un écran étroit. La grille Heatmap,
  elle, reste une vraie grille (défilement vertical par heure, jours
  en colonnes), les cellules s'y prêtant mieux visuellement.
- **Frise** montre une fenêtre de 6h autour de "maintenant" par
  défaut, navigable — pas de règle horaire graphique comme le web,
  une liste chronologique simple. Programme en cours surligné (bordure
  or + badge "En direct"), clic sur un créneau pour le détail complet
  (vignette, description, coupures pub de ce créneau).
- **ADN** — les 15 sous-modules réels du web sont tous portés,
  regroupés en 4 accordéons (Format & rythme, Catalogue, Contenu,
  Pistes de programmation) plutôt qu'un long scroll de cartes
  empilées. Mapping IAB volontairement hors périmètre — outil
  d'édition, pas de la consultation.
- **Lecteur vidéo** (cartouche) — lecture HLS réelle via `expo-video`
  (`useVideoPlayer`/`VideoView`). Pas de Picture-in-Picture pour
  l'instant : cette fonctionnalité a besoin du plugin de config
  `expo-video` dans `app.json` pour fonctionner réellement à
  l'exécution, et ce plugin a un vrai bug ouvert côté Android (ajoute
  une permission même quand désactivée — risque de rejet Google Play)
  — pas encore justifié pour une fonctionnalité que l'app n'utilise
  pas. La lecture de base fonctionne pleinement sans ce plugin.
  Protection contre un vrai bug connu d'expo-video (`statusChange`
  peut rester bloqué sur `loading` sans jamais passer à `error` pour
  un flux invalide) : un timeout de secours affiche un message
  d'erreur après 15s sans confirmation de lecture. **`expo-video` est
  un module natif** — après avoir récupéré cette version, il faut
  relancer une vraie recompilation (`npx expo run:ios`), pas
  seulement redémarrer Metro (`npx expo start`).
- Pas de cache/offline — chaque écran refait sa propre requête à
  l'ouverture.
- `app.json` : bundle identifier iOS et package Android mis à
  `com.cedricmonnier.epgdoctor` à titre d'exemple — à changer si tu
  préfères un autre identifiant avant le premier build.

## Vérification de types

```bash
npx tsc --noEmit
```

Aucune erreur à ce stade (mode `strict` activé, `tsconfig.json`).
