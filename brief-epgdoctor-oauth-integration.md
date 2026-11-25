# Brief : ajouter es-epgdoctor comme ressource MCP sur es-shoppable-oauth

**Mise à jour 2026-09-08 — fait.** Cédric : "il faut reparer" (le
connecteur MCP claude.ai restait bloqué, sans jamais aboutir, au
moment d'ajouter le serveur). Ce brief a été implémenté côté
es-shoppable-oauth à partir du zip `es-shoppable-oauth-v3_0_6.zip` :
`src/env.d.ts` (binding `EPGDOCTOR`, var `EPGDOCTOR_MCP_RESOURCE`),
`wrangler.jsonc` (service binding + var), `src/resources.ts` (entrée
`configuredResources()`, `kind: 'epgdoctor'`), `src/verify.ts`
(`verifyEpgDoctorCredential`, miroir exact de
`verifyAdServerCredential`, plus une correction d'un vrai bug latent
dans `checkCredentialStatus` qui appelait `env.AD_SERVER` en dur, sans
dispatch par `kind` — inoffensif tant qu'`adserver` était la seule
vraie ressource v3-jwt, mais aurait envoyé le `credential_id` d'EPG
Doctor vers le mauvais service dès qu'une deuxième ressource
existerait). 26/26 tests verts, `tsc --noEmit` propre. Le document
original ci-dessous reste tel quel pour la trace de la vraie
proposition initiale.

**Ce qu'il reste vraiment à faire, hors de portée de cette session** :
`wrangler deploy` côté es-shoppable-oauth (jamais fait depuis ici —
je n'ai pas d'accès réseau vers les vrais services Cloudflare), et
confirmer que le secret `OAUTH_SIGNING_PUBLIC_JWK` est bien déjà
renseigné côté es-epgdoctor (`wrangler secret put`, voir
`wrangler.toml`).

---

**Contexte** : ce brief a été rédigé par une session Claude qui a développé
es-epgdoctor (pas es-shoppable-oauth) et n'a vu ce dépôt qu'une fois, via un
zip uploadé (`es-shoppable-oauth-v3_0_6.zip`). Cédric a explicitement demandé
de ne PAS toucher au serveur OAuth partagé depuis cette session-ci, étant
donné le mal que ça a donné pour stabiliser l'intégration Shoppable (RFC 9207
`iss`, secret d'introspection désynchronisé, boucle erreur 1042 lors de la
fusion widget/MCP, secret tronqué). Ce document est une proposition à valider
par la session qui a le vrai historique de ce dépôt — pas une implémentation
déjà décidée.

---

## Objectif

Connecter Claude Desktop (et tout client MCP conforme) au serveur MCP
d'es-epgdoctor (`POST /mcp`, JSON-RPC 2.0, 7 outils déjà en place et
fonctionnels) via le flux "Connect" standard plutôt que de dépendre de la
fonctionnalité bêta "Request headers" d'Anthropic (Bearer token manuel dans
les paramètres avancés du connecteur).

## Ce qui existe déjà côté es-epgdoctor

- **`models/api-keys.js`** : système de clés partenaire (`epgd_api_...`),
  secrets hashés SHA-256, jamais stockés en clair. Chaque clé porte :
  - des **scopes nommés** : `channels:read`, `channels:write`,
    `quality:read`, `ad-load:read`
  - des **modes d'accès dissociés** : `api` (REST, `/v1/api/*`) et `mcp`
    (`/mcp`) — une clé sans le mode `mcp` ne peut jamais s'authentifier sur
    `/mcp`, même avec tous les scopes.
- **`lib/mcp-server.js`** : serveur MCP réel, JSON-RPC 2.0 (`initialize`,
  `notifications/initialized`, `tools/list`, `tools/call`), 7 outils
  (`list_channels`, `get_channel_programs`, `refresh_channel`,
  `get_channel_quality`, `get_channel_heatmap`, `get_channel_ad_load`,
  `get_channel_ad_fill_rate`). Vit dans le **même Worker** qu'es-epgdoctor
  (pas un Worker MCP séparé) — donc pas de service binding sortant depuis
  es-epgdoctor vers un autre Worker nécessaire pour son propre
  fonctionnement.
- **`POST /mcp`** authentifie aujourd'hui uniquement via
  `Authorization: Bearer epgd_api_...` (token brut, hashé et comparé en KV).

## Contrat proposé (miroir du flux déjà en place pour l'Ad Server, `tokenMode: 'v3-jwt'`)

D'après la lecture du zip fourni, l'Ad Server est déjà intégré selon ce
schéma (`src/verify.ts`, fonction `verifyAdServerCredential`) :

1. `/authorize` (sur le serveur OAuth) appelle une seule fois
   `env.AD_SERVER.fetch('https://internal/internal/oauth/mcp/resolve', ...)`
   via service binding, avec :
   - `Authorization: Bearer <token produit>` (le token que l'utilisateur
     colle dans le formulaire `/authorize`)
   - `X-OKAST-OAuth-Assertion: <JWT signé ES256, TTL 30s>` — assertion
     interne prouvant que l'appel vient bien du serveur OAuth
     (`createInternalAssertion`, claims `iss`/`sub:'okast-shared-oauth'`/
     `aud:<resource>`/`purpose:'credential:resolve'`)
2. La réponse attendue : `{active: true, credential_id, sub, scopes: [...], name?, email?}`
3. Le code d'autorisation ne stocke jamais le token brut — seulement
   `subject`, `credential_id`, `resource`, `scopes`.
4. `/token` émet un JWT `at+jwt` signé ES256 (claims exacts vus dans
   `jwt.ts:createAccessJwt` — `iss`, `sub`, `aud:<resource>`, `iat`, `nbf`,
   `exp` (15 min par défaut), `jti`, `client_id`, `scope`, `credential_id`)
   + un refresh token opaque (stocké haché SHA-256 côté OAuth).
5. La ressource (es-epgdoctor) **vérifie ce JWT localement** à chaque
   requête `/mcp` — signature ES256 via la clé publique du serveur OAuth
   (`/.well-known/jwks.json`), `aud` = identité de ressource d'es-epgdoctor,
   fraîcheur — **sans jamais rappeler le serveur OAuth pour ça**. C'est
   précisément le point qui évite la boucle Widget↔OAuth↔Widget (erreur
   1042) documentée dans `introspect.ts` du zip fourni lors de la fusion
   Shoppable — la vérification JWT locale n'a structurellement pas ce
   problème puisqu'aucun appel ne revient vers l'origine.
6. `/token` rappelle `env.AD_SERVER.fetch('.../internal/oauth/mcp/status', ...)`
   avec `{credential_id}` dans le corps (pas le token brut) + la même
   assertion signée, pour reconfirmer que la clé est toujours active — et
   ce **dès l'échange initial du code d'autorisation** (`token.ts` ligne
   78, `handleV3AuthorizationCodeGrant`), pas seulement au refresh (ligne
   152) comme une première version de ce brief le laissait entendre.

### Ce qu'es-epgdoctor ajouterait pour suivre ce même contrat

Deux nouvelles routes internes (jamais publiques — accessibles uniquement
via un futur service binding depuis le Worker OAuth) :

- `POST /internal/oauth/mcp/resolve` — vérifie l'assertion signée
  (nécessite la clé publique JWK du serveur OAuth, à récupérer une fois
  depuis `/.well-known/jwks.json` ou distribuée directement), résout le
  token `epgd_api_...` porté en Bearer via `resolveApiKeyAuth` existant,
  exige `accessModes.includes('mcp')`, renvoie
  `{active, credential_id: key.id, sub: key.label, scopes: key.scopes, name: key.label}`.
- `POST /internal/oauth/mcp/status` — même vérification d'assertion, résout
  par `credential_id` (l'`id` déjà existant dans `models/api-keys.js`) au
  lieu du token brut.

Plus `GET /.well-known/oauth-protected-resource` (RFC 9728) sur
es-epgdoctor lui-même, annonçant le serveur OAuth partagé comme
`authorization_servers` — c'est ce qui permet à Claude Desktop de
découvrir automatiquement le flux OAuth au lieu de demander un Bearer
token manuel.

## Ce qui, à mon sens, resterait à faire côté es-shoppable-oauth (pour validation par la session qui connaît vraiment ce dépôt)

D'après la lecture du code fourni (`src/resources.ts`), chaque ressource
`v3-jwt` est aujourd'hui un objet littéral en dur dans
`configuredResources()`, avec un `kind` dédié et un `if (config.kind === '...')`
correspondant dans `verify.ts` pointant vers un binding nommé
(`env.AD_SERVER`). Pour epgdoctor, ça impliquerait a minima :

- Une nouvelle entrée dans `configuredResources()` (`kind: 'epgdoctor'`,
  `tokenMode: 'v3-jwt'`, scopes `channels:read`/`channels:write`/
  `quality:read`/`ad-load:read`)
- Un nouveau service binding `EPGDOCTOR: Fetcher` dans `wrangler.jsonc`
- Une nouvelle variable `EPGDOCTOR_MCP_RESOURCE`
- Un nouveau cas dans `verify.ts` (`verifyEpgDoctorCredential`, miroir de
  `verifyAdServerCredential`). **Décision tranchée par l'autre session** :
  dupliquer le pattern Ad Server tel quel plutôt que généraliser le
  dispatch `kind` maintenant — pas le bon moment pour toucher au chemin
  partagé déjà stabilisé en prod, vu l'historique des patches Shoppable.

### Décisions tranchées (validées avec l'autre session)

- **`defaultScopes`** : les trois scopes de lecture —
  `['channels:read', 'quality:read', 'ad-load:read']` — jamais
  `channels:write` par défaut. Contrairement à l'Ad Server (un seul scope
  non-write `read`, donc pas de choix à faire), epgdoctor a trois domaines
  de lecture distincts ; comme les scopes OAuth ne font jamais qu'un
  sous-ensemble de ceux déjà tenus par la clé `epgd_api_...` sous-jacente
  (`grantableScopes`/`operationalScopes` rétrécissent, n'élargissent
  jamais), accorder les trois lectures par défaut ne dépasse jamais ce
  que la clé possédait déjà. Le write reste explicitement opt-in.
- **Escalade implicite** (`grantableScopes()`, miroir étroit de la règle
  Ad Server) : `channels:write` implique `channels:read` — pas les deux
  autres domaines, sans rapport avec l'action de rafraîchissement.
  ```ts
  if (config.kind === 'epgdoctor') {
    if (held.has('channels:write')) held.add('channels:read');
  }
  ```
  Pas d'équivalent `admin` nécessaire — le catalogue de scopes d'epgdoctor
  est plus plat que celui de l'Ad Server, sans hiérarchie à couvrir.

## Ce que je n'ai PAS fait

Aucune modification d'es-shoppable-oauth. Ce document est une proposition,
pas un changement déjà appliqué. Le repo uploadé n'a été utilisé que pour
lire le contrat existant (Ad Server) à reproduire fidèlement.
