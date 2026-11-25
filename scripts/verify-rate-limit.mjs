import assert from 'node:assert/strict';
import { apiErrorFromBody, fetchWithLimits } from '../src/routes/doctor.js';
const body = '{\n  "code": 429,\n  "data": null,\n  "message": "Too Many Requests",\n  "error": null\n}';
const e = apiErrorFromBody(body, 'h');
assert.equal(e.code, 'fetch_status'); assert.equal(e.params.status, 429); assert.match(e.message, /429 Too Many Requests/);
assert.equal(apiErrorFromBody('<tv></tv>', 'h'), null);
assert.equal(apiErrorFromBody('{"code":200}', 'h'), null);
assert.equal(apiErrorFromBody('{"code":500,"programs":[]}', 'h'), null);
// retry : 429 JSON puis flux valide
let n = 0; const real = globalThis.fetch;
globalThis.fetch = async () => new Response(++n < 2 ? body : '<tv><programme/></tv>', { status: 200 });
const t0 = Date.now(); const txt = await fetchWithLimits('https://rt.example/feed?x=1');
assert.equal(txt, '<tv><programme/></tv>'); assert.equal(n, 2); assert.ok(Date.now() - t0 >= 1900);
// échec persistant : lève fetch_status 429 après 3 essais
n = 0; globalThis.fetch = async () => { n++; return new Response(body, { status: 200 }); };
await assert.rejects(() => fetchWithLimits('https://rt2.example/feed'), (x) => x.params.status === 429);
assert.equal(n, 3);
globalThis.fetch = real;
console.log('OK verify-rate-limit');
