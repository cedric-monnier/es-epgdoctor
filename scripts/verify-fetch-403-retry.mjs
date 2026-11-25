// 1.10.65 — 403 d'un serveur d'EPG : nouvel essai avec en-têtes de navigateur, message clair sinon.
import { fetchWithLimits } from '../src/routes/doctor.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const realFetch = globalThis.fetch;
const mk = (status, body) => new Response(body || '', { status, statusText: status === 403 ? 'Forbidden' : 'OK' });
const URL_ = 'http://49.233.55.102/xml?platform=PLATFORM_0&channel=191&timezone=0';
// 1. serveur qui n'accepte que les navigateurs
let calls = [];
globalThis.fetch = async (u, o) => { calls.push(o.headers['User-Agent']); return /Mozilla/.test(o.headers['User-Agent']) ? mk(200, '<tv/>') : mk(403); };
let r = await fetchWithLimits(URL_);
ck('403 puis succès avec un User-Agent navigateur : contenu récupéré en 2 essais', r === '<tv/>' && calls.length === 2 && calls[0] === 'ES-EPG-Doctor/1.0' && /Mozilla/.test(calls[1]));
// 2. blocage par IP : 403 dans les deux cas
calls = [];
globalThis.fetch = async (u, o) => { calls.push(1); return mk(403); };
let err = null; try { await fetchWithLimits(URL_); } catch (e) { err = e; }
ck('403 persistant : une seule relance, puis erreur explicite (hôte, blocage IP, solution)', calls.length === 2 && /403/.test(err.message) && /49\.233\.55\.102/.test(err.message) && /adresse IP/.test(err.message) && /colle son contenu/.test(err.message));
// 3. 404 : pas de relance
calls = [];
globalThis.fetch = async () => { calls.push(1); return mk(404); };
err = null; try { await fetchWithLimits(URL_); } catch (e) { err = e; }
ck('404 : aucune relance, message inchangé', calls.length === 1 && /404/.test(err.message) && !/adresse IP/.test(err.message));
// 4. succès direct : un seul appel
calls = [];
globalThis.fetch = async () => { calls.push(1); return mk(200, '<tv/>'); };
ck('succès direct : un seul appel, aucun changement', (await fetchWithLimits(URL_)) === '<tv/>' && calls.length === 1);
globalThis.fetch = realFetch;
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
