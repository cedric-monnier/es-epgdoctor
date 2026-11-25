// 1.10.78 — IP nue refusée par Cloudflare (1003) → nouvel essai via nom DNS sslip.io.
import { fetchWithLimits, ipAsHostnameUrl } from '../src/routes/doctor.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const U = 'http://49.233.55.102/xml?platform=PLATFORM_0&channel=191&timezone=0&start=2026-07-17&days=7';
ck('réécriture IP → nom DNS (chemin et paramètres conservés)', ipAsHostnameUrl(U) === 'http://49-233-55-102.sslip.io/xml?platform=PLATFORM_0&channel=191&timezone=0&start=2026-07-17&days=7');
ck('nom de domaine normal : pas de réécriture', ipAsHostnameUrl('https://example.com/x') === null);
const calls = [];
globalThis.fetch = async (u) => { calls.push(String(u)); return String(u).includes('sslip.io') ? new Response('<tv></tv>', { status: 200 }) : new Response('error code: 1003', { status: 403, headers: { server: 'cloudflare' } }); };
const body = await fetchWithLimits(U);
ck('repli sslip.io utilisé après le 1003 et contenu récupéré', body === '<tv></tv>' && calls[calls.length - 1].includes('49-233-55-102.sslip.io'));
calls.length = 0;
globalThis.fetch = async (u) => { calls.push(String(u)); return new Response('Forbidden', { status: 403, headers: { server: 'nginx' } }); };
let err; try { await fetchWithLimits(U); } catch (e) { err = e; }
ck('403 d’origine (nginx) : pas de repli, erreur conservée', err && !calls.some((c) => c.includes('sslip')));
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
