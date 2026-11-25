# Validation EPG Doctor 1.9.100 — 8 octobre 2026

Base : archive 1.9.99-echelle-log-heatmap fournie. Modification limitée à l’export player_url dans GET /v1/api/channels, son exemple/documentation, numérotation et artefacts générés. Les autres fichiers d’origine sont conservés octet pour octet, notamment les changements Broadpeak et heatmap 1.9.96–1.9.99.

Vérifications réussies : verify-player-url-api-v19100.mjs (URL configurée/null, UUID canonique, absence du feed privé, scope channels:read), verify-api-docs.mjs, verify-postman-export.mjs, verify-v1-api-docs-routes.mjs, verify-broadpeak-sum-diagnostic.mjs, verify-ssai-heatmap-client.mjs (échelle logarithmique, petites valeurs distinctes de zéro, détails), npm test (5 fixtures).

Compilation Wrangler dry-run : 1475.71 KiB brut / 385.21 KiB gzip. Aucun déploiement, commit ou push.

Aucune migration supplémentaire pour cette modification. Déployer 1.9.100 en conservant les données et secrets EPG existants. Renseigner l’URL de lecture dans la source EPG, puis importer depuis Ad Server 7.8.17 → FAST → Channel settings. Ne pas utiliser l’ancienne archive compagnon 1.9.96 : elle partait de 1.9.95.
