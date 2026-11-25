#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor
echo 'DOCTOR_KEY=mastertest123' > .dev.vars

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787
MASTER=mastertest123

echo "== sanity: homepage =="
curl -s -o /dev/null -w "HTTP %{http_code}\n" "$BASE/"

echo "== real external URL fetch (proves network fetch works outside loopback) =="
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" \
  -d '{"url":"https://raw.githubusercontent.com/octocat/Hello-World/master/README"}' -w "\nHTTP %{http_code}\n"

echo "DONE"
