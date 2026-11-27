// 1.10.91 — une même source EPG ne peut exister qu'une fois ; fusion prudente des doublons existants.
import { sourceKey, isSameSource, groupDuplicateSources, upsertSource, listSources, updateSourceDistributionPlatforms } from '../src/models/sources.js';
import { mergeDuplicateSources, planDuplicateMerge } from '../src/models/source-duplicates.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const mk = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async () => ({ keys: [] }), _m: m }; };
const U = (d, extra = '') => 'https://fastepg.cctvplus.com/xml?platform=FIRE_TV&channel=191&timezone=0&days=' + d + extra;

ck('clé identique quand seul days change', sourceKey(U(7)) === sourceKey(U(14)));
ck('clé différente quand le canal change', sourceKey(U(7)) !== sourceKey(U(7).replace('channel=191', 'channel=207')));
ck('même serveur + même channelId = même source', isSameSource({ url: U(7), channelId: 'x.cctvplus.com' }, { url: 'https://fastepg.cctvplus.com/xml?other=1', channelId: 'x.cctvplus.com' }));
ck('serveurs différents, même channelId = sources différentes', !isSameSource({ url: 'https://a.example/f', channelId: 'tv' }, { url: 'https://b.example/f', channelId: 'tv' }));

// création : pas de doublon
const kv = mk();
const a = await upsertSource(kv, { url: U(14), name: 'CGTN Global Biz', format: 'xmltv_generic', channelId: 'cgtn-global-biz.cctvplus.com' });
const b = await upsertSource(kv, { url: U(7), name: 'CGTN Global Biz', format: 'xmltv_generic', channelId: 'cgtn-global-biz.cctvplus.com' });
const c = await upsertSource(kv, { url: U(7).replace('191', '207'), name: 'Chine Merveille', format: 'xmltv_generic', channelId: 'chine-merveille.cctvplus.com' });
ck('2e adresse (days différent) = même fiche', a.id === b.id);
ck('l\'adresse déjà enregistrée est conservée', b.url === U(14));
ck('autre canal = nouvelle fiche', c.id !== a.id);
ck('2 fiches en tout', (await listSources(kv)).length === 2);

// fusion : fiches déjà en double (créées avant 1.10.91, écrites directement)
const kv2 = mk();
const put = async (id, o) => { await kv2.put('source:' + id, JSON.stringify({ id, name: 'CGTN Global Biz', channelId: 'cgtn-global-biz.cctvplus.com', createdAt: '2026-01-0' + id.length, lastCheckedAt: '2026-11-26T04:00:00Z', distributionPlatforms: [], ...o })); };
await put('aaa', { url: U(14, '&format=display'), distributionPlatforms: ['Europa Specials'] });
await put('bbbb', { url: U(7), distributionPlatforms: ['CGTN'], logoUrl: 'https://l/x.png' });
await put('ccccc', { url: U(7, '&x=1'), distributionPlatforms: ['CGTN'] });
await kv2.put('sources:index', JSON.stringify(['aaa', 'bbbb', 'ccccc']));
await kv2.put('user:u1', JSON.stringify({ id: 'u1', name: 'U', channelIds: ['bbbb', 'zzz'], epgAlertChannelIds: [] }));
await kv2.put('users:index', JSON.stringify(['u1']));
// D1 factice : 'aaa' porte 10 lignes dans programs, les autres 0 ; 'ccccc' en a 3 dans ad_load_daily
const db = { prepare: (sql) => ({ bind: (id) => ({ first: async () => ({ n: (id === 'aaa' && /FROM programs/.test(sql)) ? 10 : (id === 'ccccc' && /ad_load_daily/.test(sql) ? 3 : 0) }) }) }) };
const env = { EPGDOCTOR_USERS: kv2, DB: db };
const plan = await planDuplicateMerge(env);
ck('un groupe détecté', plan.length === 1 && plan[0].duplicates.length === 2);
ck('la fiche avec données est conservée', plan[0].keep.id === 'aaa');
const dry = await mergeDuplicateSources(env, {});
ck('par défaut : à blanc, rien n\'est modifié', dry.dry_run === true && (await listSources(kv2)).length === 3);
const run = await mergeDuplicateSources(env, { dryRun: false });
const left = await listSources(kv2);
ck('la fiche vide est supprimée, celle avec données (ad load) est laissée', left.length === 2 && left.some((s) => s.id === 'ccccc') && !left.some((s) => s.id === 'bbbb'));
const keep = left.find((s) => s.id === 'aaa');
ck('plateformes fusionnées sur la fiche conservée', JSON.stringify(keep.distributionPlatforms.sort()) === JSON.stringify(['CGTN', 'Europa Specials']));
ck('logo repris de la fiche supprimée', keep.logoUrl === 'https://l/x.png');
ck('liste d\'accès du compte basculée sur la fiche conservée', JSON.parse(await kv2.get('user:u1')).channelIds.includes('aaa') && !JSON.parse(await kv2.get('user:u1')).channelIds.includes('bbbb'));
ck('rapport : 1 fusionnée, 1 laissée', run.done[0].merged === 1 && run.done[0].skipped === 1);
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
