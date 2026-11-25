#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor
echo 'DOCTOR_KEY=mastertest123' > .dev.vars

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787

node -e "console.log(JSON.stringify({content: require('fs').readFileSync('fixtures/xmltv-canal32-sample.xml','utf8')}))" > /tmp/payload.json
curl -s -X POST "$BASE/doctor" -H "Authorization: Bearer mastertest123" -H "Content-Type: application/json" --data-binary @/tmp/payload.json -o /tmp/resp.json -w "HTTP %{http_code}\n"

node -e "
const r = JSON.parse(require('fs').readFileSync('/tmp/resp.json'));
console.log('total programs:', r.programs.length);
console.log('missing image count:', r.programs.filter(p => p.flags.missingImage).length, '(summary says:', r.summary.missing_image_count, ')');
console.log('sample flagged row:', JSON.stringify(r.programs.find(p => p.flags.missingImage)));
"

cat /tmp/wrangler-dev.log | grep -i error | head -5
echo DONE
