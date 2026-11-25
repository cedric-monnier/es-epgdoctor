// Node 18+ exposes Web Crypto globally already — no shim needed here.
import('../src/models/sources.js').then(async (mod) => {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };

  console.log('--- Test 1: trimming avoids whitespace-based duplicates ---');
  await mod.upsertSource(kv, { url: 'https://example.com/epg.xml', name: 'Chaine A', provider: 'P1' });
  await mod.upsertSource(kv, { url: '  https://example.com/epg.xml  ', name: 'Chaine A (v2)', provider: 'P1' });
  const list1 = await mod.listSources(kv);
  console.log('count (expect 1):', list1.length, '| name (expect updated):', list1[0]?.name);

  console.log('--- Test 2: self-healing dedup on read (simulated race) ---');
  // Manually create two source: records that both claim the same url,
  // bypassing upsertSource's own dedup — this is exactly the shape a
  // genuine concurrent-write race would leave behind.
  const idOld = 'race-id-old';
  const idNew = 'race-id-new';
  await kv.put(`source:${idOld}`, JSON.stringify({
    id: idOld, url: 'https://example.com/race.xml', name: 'Race Old',
    provider: 'P', createdAt: '2026-01-01T00:00:00.000Z', lastCheckedAt: '2026-01-01T00:00:00.000Z',
  }));
  await kv.put(`source:${idNew}`, JSON.stringify({
    id: idNew, url: 'https://example.com/race.xml', name: 'Race New',
    provider: 'P', createdAt: '2026-01-01T00:00:00.000Z', lastCheckedAt: '2026-06-01T00:00:00.000Z',
  }));
  const indexRaw = JSON.parse(store.get('sources:index') || '[]');
  indexRaw.push(idOld, idNew);
  store.set('sources:index', JSON.stringify(indexRaw));

  const beforeCount = JSON.parse(store.get('sources:index')).length;
  console.log('index length before dedup read (expect 4: 2 clean + 2 racey):', beforeCount);

  const list2 = await mod.listSources(kv);
  const raceEntries = list2.filter((s) => s.url === 'https://example.com/race.xml');
  console.log('race url entries after self-heal (expect 1):', raceEntries.length, '| kept name (expect "Race New", the most recent):', raceEntries[0]?.name);

  const indexAfter = JSON.parse(store.get('sources:index'));
  console.log('index length after self-heal (expect 2: 1 example.com/epg.xml + 1 race.xml):', indexAfter.length);
  console.log('stale record physically deleted from KV:', store.has(`source:${idOld}`) ? 'STILL THERE (bug)' : 'gone (correct)');

  console.log('--- Test 3: distinct URLs never merge ---');
  await mod.upsertSource(kv, { url: 'https://example.com/other.xml', name: 'Other Channel', provider: 'P2' });
  const list3 = await mod.listSources(kv);
  console.log('total distinct sources (expect 3):', list3.length);
});
