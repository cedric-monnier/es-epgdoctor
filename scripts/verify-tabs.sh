#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor
echo 'DOCTOR_KEY=mastertest123' > .dev.vars

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787

echo "== homepage: footer version present =="
curl -s "$BASE/" | grep -o 'Build 1.5.2'

echo "== homepage: tabs shell present =="
curl -s "$BASE/" | grep -o 'data-tab="check"\|data-tab="analyse"\|data-tab="users"\|id="usersTabBtn"'

echo "== homepage: roadmap content present =="
curl -s "$BASE/" | grep -o 'Visualiseur EPG hebdomadaire\|Réconciliateur d.ID\|Résolveur "now playing"'

echo "== whoami master =="
curl -s "$BASE/whoami" -H "Authorization: Bearer mastertest123"
echo

echo "== create a normal user, confirm whoami isMaster:false =="
curl -s -X POST "$BASE/admin/users" -H "Authorization: Bearer mastertest123" -H "Content-Type: application/json" -d '{"name":"Test User"}' -o /tmp/u.json
TOKEN=$(node -e "console.log(JSON.parse(require('fs').readFileSync('/tmp/u.json')).user.token)")
curl -s "$BASE/whoami" -H "Authorization: Bearer $TOKEN"
echo

echo "DONE"
