// 1.10.45 — lectures d'analyse via l'API Sessions de D1 (réplication en lecture) :
// réplica par défaut, primaire si x-d1-fresh, repli transparent sans withSession.
import { readDb } from '../src/lib/http.js';
import { handleChannelDnaTrend } from '../src/routes/programs.js';
import { readFileSync } from 'node:fs';

let failures = 0;
function check(label, cond) { console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label); if (!cond) failures++; }
const req = (h = {}) => new Request('https://x/y', { headers: h });

const plain = { prepare() {} };
check('sans withSession : renvoie env.DB tel quel', readDb({ DB: plain }, req()) === plain);

const seen = [];
const withSess = { withSession(c) { seen.push(c); return { prepare() { return { bind() { return { async all() { return { results: [] }; } }; } }; } }; } };
readDb({ DB: withSess }, req());
check('par défaut : first-unconstrained (réplica le plus proche)', seen[0] === 'first-unconstrained');
readDb({ DB: withSess }, req({ 'x-d1-fresh': '1' }));
check('x-d1-fresh: 1 : first-primary', seen[1] === 'first-primary');
const broken = { withSession() { throw new Error('nope'); } };
check('withSession qui échoue : repli sur env.DB', readDb({ DB: broken }, req()) === broken);

// Route : la lecture passe bien par la session, et fresh contourne le cache.
const url = new URL('https://x/channel-dna-trend?channel_id=CANAL32&week_start=2026-11-16');
seen.length = 0;
const r = await handleChannelDnaTrend(new Request(url), { DB: withSess }, url, {});
check('dna-trend : lecture via session réplica', r.status === 200 && seen[0] === 'first-unconstrained');
seen.length = 0;
await handleChannelDnaTrend(new Request(url, { headers: { 'x-d1-fresh': '1' } }), { DB: withSess }, url, {});
check('dna-trend + fresh : session primaire', seen[0] === 'first-primary');

// Client : l'en-tête n'est posé que dans la minute après une écriture réussie.
const src = readFileSync(new URL('../src/frontend/client/utils.js', import.meta.url), 'utf8');
check('client : marque x-d1-fresh après écriture', /x-d1-fresh/.test(src) && /ES_LAST_WRITE_AT/.test(src));

if (failures) { console.log(failures + ' check(s) FAILED.'); process.exit(1); }
console.log('All checks passed.');
