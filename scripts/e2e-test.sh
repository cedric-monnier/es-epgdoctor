#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor

pkill -f wrangler 2>/dev/null
sleep 1

(npx wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787
MASTER=mastertest123

echo "== whoami master =="
curl -s "$BASE/whoami" -H "Authorization: Bearer $MASTER" -w "\nHTTP %{http_code}\n"

echo "== whoami bad key =="
curl -s "$BASE/whoami" -H "Authorization: Bearer nope" -w "\nHTTP %{http_code}\n"

echo "== create user =="
curl -s -X POST "$BASE/admin/users" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" -d '{"name":"Camille Durand","email":"camille@example.com"}' -o /tmp/create_resp.json -w "HTTP %{http_code}\n"
cat /tmp/create_resp.json
node -e "const r=JSON.parse(require('fs').readFileSync('/tmp/create_resp.json')); require('fs').writeFileSync('/tmp/user_id.txt', r.user.id); require('fs').writeFileSync('/tmp/user_token.txt', r.user.token);"
USER_ID=$(cat /tmp/user_id.txt)
USER_TOKEN=$(cat /tmp/user_token.txt)
echo "id=$USER_ID token=$USER_TOKEN"

echo "== whoami as new user =="
curl -s "$BASE/whoami" -H "Authorization: Bearer $USER_TOKEN" -w "\nHTTP %{http_code}\n"

echo "== new user tries /admin/users (should 403) =="
curl -s "$BASE/admin/users" -H "Authorization: Bearer $USER_TOKEN" -w "\nHTTP %{http_code}\n"

echo "== new user runs /doctor (should work) =="
node -e "console.log(JSON.stringify({content: require('fs').readFileSync('fixtures/okast-sample.json','utf8')}))" > /tmp/payload.json
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" --data-binary @/tmp/payload.json -o /tmp/resp.json -w "HTTP %{http_code}\n"
node -e "const r=JSON.parse(require('fs').readFileSync('/tmp/resp.json')); console.log('valid:',r.valid,'issues:',r.issues.length)"

echo "== deactivate user =="
curl -s -X PATCH "$BASE/admin/users/$USER_ID" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" -d '{"active":false}' -w "\nHTTP %{http_code}\n"

echo "== deactivated user tries /doctor (should 401) =="
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" --data-binary @/tmp/payload.json -w "\nHTTP %{http_code}\n"

echo "== list users =="
curl -s "$BASE/admin/users" -H "Authorization: Bearer $MASTER"; echo

echo "== delete user =="
curl -s -X DELETE "$BASE/admin/users/$USER_ID" -H "Authorization: Bearer $MASTER" -w "\nHTTP %{http_code}\n"

echo "== list users after delete =="
curl -s "$BASE/admin/users" -H "Authorization: Bearer $MASTER"; echo

pkill -f wrangler 2>/dev/null
echo "DONE"
