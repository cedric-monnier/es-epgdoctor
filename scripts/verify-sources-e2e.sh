#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor
echo 'DOCTOR_KEY=mastertest123' > .dev.vars

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787
MASTER=mastertest123
FIXTURE_URL="http://127.0.0.1:8000/okast-sample.json"

echo "== sources before =="
curl -s "$BASE/sources" -H "Authorization: Bearer $MASTER"
echo

echo "== /doctor with a real url (should auto-save) =="
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" \
  -d "{\"url\":\"$FIXTURE_URL\"}" -o /tmp/resp.json -w "HTTP %{http_code}\n"
node -e "const r=JSON.parse(require('fs').readFileSync('/tmp/resp.json')); console.log('format:', r.format, 'valid:', r.valid);"

# ctx.waitUntil fires after the response — give it a moment before checking
sleep 1

echo "== sources after (should show 1 entry, name from channel_id, provider OKAST) =="
curl -s "$BASE/sources" -H "Authorization: Bearer $MASTER"
echo

echo "== re-check the SAME url again (should NOT create a duplicate) =="
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" \
  -d "{\"url\":\"$FIXTURE_URL\"}" -o /dev/null -w "HTTP %{http_code}\n"
sleep 1
curl -s "$BASE/sources" -H "Authorization: Bearer $MASTER" | node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  console.log('source count (expect 1, not 2):', r.sources.length);
  console.log(JSON.stringify(r.sources[0], null, 2));
});
"

echo "== check with raw content (should NOT auto-save, no url given) =="
node -e "console.log(JSON.stringify({content: require('fs').readFileSync('fixtures/xmltv-canal32-sample.xml','utf8')}))" > /tmp/payload.json
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer $MASTER" -H "Content-Type: application/json" --data-binary @/tmp/payload.json -o /dev/null -w "HTTP %{http_code}\n"
sleep 1
curl -s "$BASE/sources" -H "Authorization: Bearer $MASTER" | node -e "
let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>{
  const r = JSON.parse(d);
  console.log('source count after raw-content check (expect still 1):', r.sources.length);
});
"

echo DONE
