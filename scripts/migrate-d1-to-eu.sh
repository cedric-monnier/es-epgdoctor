#!/usr/bin/env bash
# Migration de la base D1 `es-epgdoctor-programs` (primaire à Séoul) vers une
# nouvelle base en Europe de l'Ouest (WEUR). 1.10.46.
#
# À lancer depuis la racine du projet, avec wrangler connecté au bon compte
# (`npx wrangler whoami`). La base d'origine n'est JAMAIS modifiée : retour
# arrière = remettre l'ancien database_id dans wrangler.toml et redéployer.
#
# Usage :
#   bash scripts/migrate-d1-to-eu.sh create     # 1. crée la base WEUR (vide) et vérifie sa région
#   bash scripts/migrate-d1-to-eu.sh copy       # 2. exporte l'ancienne, importe dans la nouvelle
#   bash scripts/migrate-d1-to-eu.sh verify     # 3. compare les comptes ligne par ligne, table par table
#   (puis : wrangler.toml -> nouveau database_id, déploiement)
#
# ATTENTION : pendant l'export (quelques minutes), D1 bloque les autres
# requêtes sur l'ancienne base -> le site ne répond pas. À faire tôt, hors
# heures d'usage.

set -euo pipefail

OLD_NAME="${OLD_NAME:-es-epgdoctor-programs}"
NEW_NAME="${NEW_NAME:-es-epgdoctor-programs-eu}"
LOCATION="${LOCATION:-weur}"
CONFIG="${CONFIG:-wrangler.toml}"
DUMP="${DUMP:-./d1-dump-$(date +%Y%m%d-%H%M).sql}"
WR="npx wrangler"

# Tables à comparer (la table de sauvegarde ad_load_breaks_bak_20261120 est
# comparée aussi : elle est exportée avec le reste).
TABLES="access_audit_log ad_load_breaks ad_load_breaks_bak_20261120 ad_load_daily ad_load_hourly content_iab_tags iab_keyword_rules monetization_daily program_identities programs stream_scte_events stream_sessions"

# D1 limite les SELECT composés (UNION ALL) à ~5 termes : on compte donc une
# table par requête. Sortie : "table<TAB>n" (une ligne par table).
count_all() {
  local db="$1" t
  for t in $TABLES; do
    $WR d1 execute "$db" --remote --config "$CONFIG" --json --command "SELECT '$t' AS t, COUNT(*) AS n FROM $t" | parse_counts
  done
}

# Affiche "t<TAB>n" depuis la sortie --json de wrangler d1 execute.
parse_counts() {
  node -e '
    let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
      const j=JSON.parse(s); const rows=(j[0]||j).results||[];
      for (const r of rows) console.log(r.t+"\t"+r.n);
    });'
}

region_of() {
  $WR d1 execute "$1" --remote --config "$CONFIG" --json --command "SELECT 1 AS ok" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const m=(j[0]||j).meta||{};console.log((m.served_by_region||"?")+" / "+(m.served_by_colo||"?")+" primaire="+m.served_by_primary)})'
}

case "${1:-}" in
  create)
    echo ">> Création de $NEW_NAME (location=$LOCATION)"
    $WR d1 create "$NEW_NAME" --location "$LOCATION" --config "$CONFIG"
    echo
    echo ">> Région réelle de la nouvelle base :"
    region_of "$NEW_NAME"
    echo
    echo "Note le database_id affiché ci-dessus : il ira dans wrangler.toml à la fin."
    echo "Attendu : WEUR, colo en Europe (CDG, AMS, FRA...). Si APAC/ICN apparaît, STOP et préviens-moi."
    ;;

  copy)
    echo ">> Région de l'ancienne base :"; region_of "$OLD_NAME"
    echo ">> Région de la nouvelle base :"; region_of "$NEW_NAME"
    read -r -p "Export de $OLD_NAME vers $DUMP (le site sera bloqué quelques minutes). Continuer ? [oui/N] " ok
    [ "$ok" = "oui" ] || { echo "Annulé."; exit 1; }
    echo ">> Export (schéma + données, tables et index)"
    $WR d1 export "$OLD_NAME" --remote --config "$CONFIG" --output "$DUMP"
    ls -la "$DUMP"
    echo ">> Import dans $NEW_NAME (par l'API d'import D1, fichier unique)"
    $WR d1 execute "$NEW_NAME" --remote --config "$CONFIG" --file "$DUMP" -y
    echo ">> Terminé. Lance maintenant : bash scripts/migrate-d1-to-eu.sh verify"
    ;;

  verify)
    echo ">> Comptes ancienne base ($OLD_NAME)"
    count_all "$OLD_NAME" | sort > /tmp/d1-old.txt
    echo ">> Comptes nouvelle base ($NEW_NAME)"
    count_all "$NEW_NAME" | sort > /tmp/d1-new.txt
    echo
    printf "%-34s %12s %12s\n" TABLE ANCIENNE NOUVELLE
    join -t "$(printf '\t')" /tmp/d1-old.txt /tmp/d1-new.txt | awk -F'\t' '{printf "%-34s %12s %12s %s\n",$1,$2,$3,($2==$3?"OK":"<-- ÉCART")}'
    echo
    echo ">> Index de la nouvelle base :"
    $WR d1 execute "$NEW_NAME" --remote --config "$CONFIG" --json --command "SELECT name AS t, 0 AS n FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name" | parse_counts | cut -f1 | tr '\n' ' '; echo
    echo
    echo "Attendu : 22 index idx_* ; aucune ligne « ÉCART » (un petit écart sur access_audit_log"
    echo "ou programs est normal si le cron a tourné entre l'export et ce contrôle)."
    echo
    echo "Bascule : dans wrangler.toml, bloc [[d1_databases]] binding = \"DB\" :"
    echo "   database_name = \"$NEW_NAME\""
    echo "   database_id   = \"<id de la nouvelle base>\""
    echo "puis déploie. Garde l'ancienne base une semaine avant de la supprimer."
    ;;

  *)
    sed -n 2,20p "$0"
    exit 1
    ;;
esac
