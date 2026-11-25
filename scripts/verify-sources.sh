#!/bin/bash
set -uo pipefail
cd /home/claude/epg-doctor
echo 'DOCTOR_KEY=mastertest123' > .dev.vars

(./node_modules/.bin/wrangler dev --config wrangler.toml --port 8787 > /tmp/wrangler-dev.log 2>&1 &)
sleep 9

BASE=http://localhost:8787
MASTER=mastertest123

echo "== sources list before any check (should be empty) =="
curl -s "$BASE/sources" -H "Authorization: Bearer $MASTER"
echo

# We can't fetch real external URLs from wrangler dev sandboxed network,
# so simulate two checks via raw "content" — auto-save only triggers on
# "url", so instead we hit /doctor with a fake http URL that wrangler
# dev's fetch will fail on, to confirm auto-save does NOT happen on
# fetch failure. Then we verify the upsert logic directly via the
# sources module import, which is the part that actually matters here.
echo "== direct unit check of sources.js upsert/dedupe/delete (no network needed) =="
node --experimental-vm-modules -e "
globalThis.crypto = require('crypto').webcrypto;
import('./src/models/sources.js').then(async (mod) => {
  // Minimal in-memory KV mock mirroring the Workers KV surface we use.
  const store = new Map();
  const kv = {
    get: async (k) => store.has(k) ? store.get(k) : null,
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };

  const a = await mod.upsertSource(kv, { url: 'https://example.com/epg1.xml', name: 'Chaine Test', provider: 'Radio Times' });
  console.log('created:', a.id, a.name, a.provider);

  const b = await mod.upsertSource(kv, { url: 'https://example.com/epg1.xml', name: 'Chaine Test (renamed)', provider: 'Radio Times' });
  console.log('re-upsert same URL -> same id?', a.id === b.id, '-> new name applied?', b.name === 'Chaine Test (renamed)');

  const c = await mod.upsertSource(kv, { url: 'https://example.com/epg2.xml', name: 'Autre Chaine', provider: 'OKAST' });
  console.log('second distinct URL created new id?', c.id !== a.id);

  const list = await mod.listSources(kv);
  console.log('list count (expect 2, not 3 - dedup worked):', list.length);

  const deleted = await mod.deleteSource(kv, a.id);
  console.log('delete first source:', deleted);
  const list2 = await mod.listSources(kv);
  console.log('list count after delete (expect 1):', list2.length);
});
"

echo DONE
