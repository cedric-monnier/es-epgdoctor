#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor

pkill -f wrangler 2>/dev/null
sleep 1
(npx wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787
MASTER=mastertest123

echo "== homepage contains filter/pagination shell ? =="
curl -s "$BASE/" | grep -o 'id="issuesSearch"\|id="issuesSeverityFilter"\|id="issuesPageSize"\|id="issuesPagination"' | sort -u

echo "== doctor run on OKAST fixture (8 issues) =="
node -e "console.log(JSON.stringify({content: require('fs').readFileSync('fixtures/okast-sample.json','utf8')}))" > /tmp/payload.json
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" --data-binary @/tmp/payload.json -o /tmp/resp.json -w "HTTP %{http_code}\n"
node -e "
const r = JSON.parse(require('fs').readFileSync('/tmp/resp.json'));
console.log('issues count:', r.issues.length);
console.log('severities:', r.issues.map(i => i.severity));
"

pkill -f wrangler 2>/dev/null
echo DONE
