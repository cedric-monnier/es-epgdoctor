# Migration de la base D1 vers l'Europe (WEUR)

Pourquoi : `es-epgdoctor-programs` a son primaire à Séoul (APAC/ICN), alors que
le Worker et les utilisateurs sont en Europe. Chaque aller-retour D1 coûte
~300 ms et chaque lecture de programmes traverse l'océan. La région ne peut pas
être changée sur place : on crée une nouvelle base en WEUR et on y copie tout.

La base d'origine n'est jamais modifiée. Retour arrière = remettre l'ancien
`database_id` (`cab73379-ae24-4929-a97b-cc2b0f9392e9`) dans `wrangler.toml` et redéployer.

## Quand
Tôt le matin ou le dimanche. Pendant l'export (quelques minutes pour ~380 Mo),
D1 bloque les autres requêtes sur l'ancienne base : le site ne répond pas.

## Étapes (depuis la racine du projet)
1. `npx wrangler whoami` — vérifier le bon compte Cloudflare.
2. `bash scripts/migrate-d1-to-eu.sh create` — crée `es-epgdoctor-programs-eu`
   en WEUR et affiche sa région réelle. Noter le `database_id`.
   Si la région affichée est APAC/ICN : stop.
3. `bash scripts/migrate-d1-to-eu.sh copy` — exporte l'ancienne base (schéma, données
   et index), l'importe dans la nouvelle. Demande « oui » avant d'exporter.
4. `bash scripts/migrate-d1-to-eu.sh verify` — compare les comptes ligne par ligne,
   table par table. Aucun « ÉCART » attendu (un très petit écart sur `programs` ou
   `access_audit_log` est normal si le cron a tourné entre l'export et le contrôle ;
   le cron horaire re-remplit les programmes de toute façon).
5. `wrangler.toml`, bloc `[[d1_databases]]` `binding = "DB"` :
   `database_name = "es-epgdoctor-programs-eu"`, `database_id = "<nouvel id>"`.
6. Déployer, recharger une chaîne, lire `esPerf()` : les appels D1 simples doivent
   passer de ~300 ms à quelques dizaines de ms.
7. Garder l'ancienne base une semaine, puis la supprimer.

## Ce qui n'est pas copié / à savoir
- Les écritures faites sur l'ancienne base entre l'export et le déploiement sont
  perdues (imports de pubs manuels, audit). Éviter les imports manuels pendant ce créneau.
- Le cron horaire (`30 * * * *`) re-remplit les programmes à son prochain passage.
- Lecture seule d'abord : avec la base en Europe, la réplication en lecture (1.10.45)
  n'est plus nécessaire ; la laisser désactivée.
- Le placement intelligent du Worker (`[placement] mode = "smart"`, 1.10.43) devient
  inutile ; le retirer de `wrangler.toml` après la bascule.
