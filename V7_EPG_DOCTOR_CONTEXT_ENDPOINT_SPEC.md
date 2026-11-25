# OKAST Ad Server V7 — Contrat attendu d’EPG Doctor

**Statut :** proposition à valider

**Destinataire :** équipe/Claude en charge d’EPG Doctor

**Version du contrat :** 1.0

**Date :** 2026-08-25

## 1. Objectif

Ajouter à EPG Doctor un endpoint de synchronisation qui fournit à l’ad server, pour une chaîne et une plage temporelle :

- les programmes planifiés ;
- les coupures publicitaires planifiées ;
- les tags IAB décrivant chaque programme.

L’ad server précharge ces données plusieurs jours à l’avance et les conserve dans sa propre base. **EPG Doctor ne sera jamais appelé pendant une requête VAST.**

Les endpoints actuels `GET /channels` et `GET /channels/programs` restent inchangés. Le nouvel endpoint complète l’API sans casser les clients existants.

## 2. Endpoint demandé

```http
GET /v1/api/channels/context
Authorization: Bearer <api_key>
```

Scope requis :

```text
channels:read
```

### Paramètres

| Paramètre | Type | Requis | Règle |
| --- | --- | --- | --- |
| `channel_id` | string | oui | Identifiant public stable déjà retourné par `GET /channels`. |
| `since` | ISO 8601 UTC | oui | Début inclusif de la fenêtre demandée. |
| `until` | ISO 8601 UTC | oui | Fin exclusive de la fenêtre demandée. |

La plage maximale recommandée est de **7 jours**. Elle suffit au préchargement opérationnel et évite pagination et réponses excessives. L’ad server peut enchaîner plusieurs fenêtres si nécessaire.

Exemple :

```http
GET /v1/api/channels/context?channel_id=raw_provider_id_123&since=2026-08-25T00:00:00.000Z&until=2026-09-01T00:00:00.000Z
```

## 3. Sémantique obligatoire

La réponse est un **snapshot complet et autoritatif** de la chaîne sur `[since, until[` :

- tout programme ou break connu qui chevauche la fenêtre doit être retourné ;
- si un élément précédemment retourné n’est plus présent dans un snapshot ultérieur de la même fenêtre, l’ad server peut le supprimer localement ;
- un programme qui commence avant `since` mais se termine après `since` doit être inclus ;
- les dates sont toujours normalisées en UTC ;
- le tableau vide est une réponse valide ;
- la réponse ne doit pas être paginée pour une fenêtre autorisée.

Cette sémantique est essentielle : une grille EPG peut être corrigée, déplacée ou dépubliée après un premier import.

## 4. Réponse attendue

```json
{
  "data": {
    "channel_id": "raw_provider_id_123",
    "programs": [
      {
        "program_id": "prog_01J64V6M8Y8Y5ZP4R6QX2T9C7A",
        "start": "2026-08-25T18:00:00.000Z",
        "end": "2026-08-25T19:00:00.000Z",
        "title": "Example Show",
        "subtitle": null,
        "description": "An optional editorial synopsis.",
        "categories": ["Documentary", "History"],
        "iab": {
          "taxonomy": "IAB_CONTENT",
          "version": "3.1",
          "cattax": 9,
          "tags": [
            {
              "term_id": "653",
              "label": "Travel",
              "source": "epg_doctor_manual",
              "confidence": null
            }
          ]
        },
        "updated_at": "2026-08-25T10:12:30.000Z"
      }
    ],
    "ad_breaks": [
      {
        "break_id": "break_01J64VNAFXJ2X0C45QJV9EHM3A",
        "program_id": "prog_01J64V6M8Y8Y5ZP4R6QX2T9C7A",
        "start": "2026-08-25T18:22:00.000Z",
        "end": "2026-08-25T18:24:00.000Z",
        "duration_seconds": 120,
        "position": "midroll",
        "updated_at": "2026-08-25T10:12:30.000Z"
      }
    ]
  },
  "meta": {
    "since": "2026-08-25T00:00:00.000Z",
    "until": "2026-09-01T00:00:00.000Z",
    "generated_at": "2026-08-25T10:15:00.000Z",
    "source_updated_at": "2026-08-25T10:12:30.000Z",
    "coverage_until": "2026-09-06T18:00:00.000Z",
    "program_count": 142,
    "ad_break_count": 318
  }
}
```

## 5. Champs réellement nécessaires

### Programme

| Champ | Requis | Utilisation par l’ad server |
| --- | --- | --- |
| `program_id` | oui | Clé publique stable. Un même programme conserve cet ID lorsque ses horaires ou métadonnées changent. |
| `start`, `end` | oui | Déterminer localement le programme à l’instant de l’appel VAST. |
| `title` | oui | Diagnostic, timeline et audit humain. |
| `subtitle`, `description` | non | Affichage de la timeline et diagnostic. Pas utilisés directement pour décider. |
| `categories` | non | Métadonnée éditoriale informative. Elle reste distincte des tags IAB. |
| `iab` | non | Classification publicitaire structurée du programme. L’absence de tags est valide. |
| `updated_at` | recommandé | Traçabilité d’une correction individuelle. La fraîcheur globale repose sur `meta.source_updated_at`. |

### Tag IAB

| Champ | Requis | Règle |
| --- | --- | --- |
| `taxonomy` | oui si `iab` présent | Valeur `IAB_CONTENT`. Ne pas utiliser la taxonomie des produits annonceurs. |
| `version` | oui si `iab` présent | Version effectivement utilisée, cible initiale `3.1`. |
| `cattax` | oui si `iab` présent | Valeur OpenRTB correspondant à la taxonomie, cible initiale `9`. |
| `term_id` | oui | Identifiant officiel IAB ; c’est la clé de décision, pas le libellé. |
| `label` | recommandé | Snapshot lisible du libellé pour l’UI et le diagnostic. |
| `source` | oui | Par exemple `epg_doctor_manual`, `epg_doctor_ai` ou `provider`. |
| `confidence` | non | Nombre entre 0 et 1 pour une classification automatique ; `null` pour une validation manuelle. |

EPG Doctor doit valider que les `term_id` appartiennent à la version annoncée. Les doublons sont interdits au sein d’un programme pour le triplet `taxonomy + version + term_id`.

### Coupure publicitaire

| Champ | Requis | Règle |
| --- | --- | --- |
| `break_id` | oui | Identifiant public stable de la coupure. |
| `program_id` | conditionnel | Référence vers le programme lorsqu’EPG Doctor connaît cette relation. `null` est autorisé pour une coupure inter-programmes. |
| `start` | oui | Début UTC de la coupure. |
| `end` | oui | Fin UTC. |
| `duration_seconds` | non | Valeur pratique mais redondante ; l’ad server peut la calculer depuis `start`/`end`. Si fournie, tolérance d’une seconde. |
| `position` | non | `preroll`, `midroll`, `postroll` ou `unknown`. Utile au diagnostic, pas requis pour identifier le break. |
| `updated_at` | recommandé | Traçabilité d’une correction individuelle. |

## 6. Ce qui n’est pas demandé

Le nouvel endpoint ne doit pas inclure :

- les statistiques de qualité, heatmaps ou ad-load déjà exposées ailleurs ;
- les résultats de décisions ou le fill rate de l’ad server ;
- les URL privées des sources XMLTV ;
- les identifiants internes de base de données ;
- les annonceurs, campagnes, placements, waterfalls ou règles de ciblage ;
- une recommandation publicitaire ;
- des images de programme, cast, crédits ou métadonnées longues non nécessaires au contexte publicitaire.

## 7. Erreurs

| HTTP | Cas | Code applicatif conseillé |
| --- | --- | --- |
| 400 | date invalide, `since >= until`, fenêtre supérieure à 7 jours | `INVALID_RANGE` |
| 401 | clé absente ou invalide | `UNAUTHORIZED` |
| 403 | scope manquant | `FORBIDDEN` |
| 404 | `channel_id` inconnu | `CHANNEL_NOT_FOUND` |
| 409 | grille temporairement incohérente et snapshot non fiable | `SNAPSHOT_NOT_READY` |
| 429 | limite de débit | `RATE_LIMITED` |
| 500/503 | erreur interne ou source indisponible | `SERVICE_UNAVAILABLE` |

Les erreurs suivent l’enveloppe habituelle de l’API et ne retournent jamais un snapshot partiel présenté comme complet.

## 8. Cache et efficacité

- Supporter `ETag` sur la représentation complète.
- Honorer `If-None-Match` et répondre `304` si la fenêtre n’a pas changé.
- Autoriser les requêtes régulières par chaîne sans déclencher un nouveau fetch XMLTV à chaque appel : l’endpoint lit l’état déjà persisté par EPG Doctor.
- La compression HTTP est recommandée.

Ces optimisations n’affectent pas la correction fonctionnelle : l’ad server sait également comparer `source_updated_at`.

## 9. Critères d’acceptation pour Claude

1. Le nouvel endpoint apparaît dans `openapi.json` et dans la documentation HTML.
2. Il utilise l’authentification API existante et le scope `channels:read`.
3. Il retourne un snapshot complet non paginé pour une fenêtre maximale de sept jours.
4. Les programmes et breaks possèdent des identifiants publics stables.
5. Les breaks sont reliés par `program_id` lorsque la relation est connue ; une coupure inter-programmes utilise explicitement `null`.
6. Les tags IAB sont structurés, versionnés et sourcés ; les catégories éditoriales restent séparées.
7. Une correction ou suppression de grille est observable au prochain snapshot.
8. Les programmes qui chevauchent les bornes sont correctement inclus.
9. `ETag`/`If-None-Match` fonctionne.
10. Des tests couvrent : fenêtre vide, programme sans tag, programme multi-tags, break, modification d’horaire, suppression, chaîne inconnue et fenêtre invalide.

## 10. Question à retourner avant implémentation

Claude doit signaler immédiatement si EPG Doctor ne dispose pas aujourd’hui d’identifiants stables pour les programmes ou les coupures. Il ne faut pas fabriquer un ID à partir de `start + title`, car une simple correction d’horaire changerait artificiellement l’identité de l’objet. Une stratégie d’identification persistante devra alors être définie côté EPG Doctor avant de figer le contrat.
