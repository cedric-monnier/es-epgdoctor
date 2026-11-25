#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787

echo "== manifest.json =="
curl -s "$BASE/manifest.json" -D /tmp/h1.txt -o /tmp/manifest.json -w "HTTP %{http_code}\n"
grep -i "content-type\|cache-control" /tmp/h1.txt
cat /tmp/manifest.json
echo

echo "== favicon.svg =="
curl -s "$BASE/favicon.svg" -D /tmp/h2.txt -o /tmp/favicon.svg -w "HTTP %{http_code}\n"
grep -i "content-type\|cache-control" /tmp/h2.txt
file /tmp/favicon.svg

echo "== icon-192.png =="
curl -s "$BASE/icons/icon-192.png" -D /tmp/h3.txt -o /tmp/icon-192.png -w "HTTP %{http_code}\n"
grep -i "content-type\|cache-control" /tmp/h3.txt
file /tmp/icon-192.png

echo "== icon-512.png =="
curl -s "$BASE/icons/icon-512.png" -D /tmp/h4.txt -o /tmp/icon-512.png -w "HTTP %{http_code}\n"
grep -i "content-type\|cache-control" /tmp/h4.txt
file /tmp/icon-512.png

echo "== sw.js =="
curl -s "$BASE/sw.js" -D /tmp/h5.txt -o /tmp/sw.js -w "HTTP %{http_code}\n"
grep -i "content-type\|cache-control" /tmp/h5.txt
head -3 /tmp/sw.js

echo "== homepage references (manifest link, apple-touch-icon, sw registration) =="
curl -s "$BASE/" | grep -o 'rel="manifest" href="/manifest.json"\|rel="apple-touch-icon" href="/icons/icon-192.png"\|serviceWorker.register'

echo "DONE"
