// 1.10.15: a user with the admin right sees the same Check-form settings and
// content tools as the master key; users/API keys/maintenance stay master-only.
import { readFileSync } from 'node:fs';
let failures = 0;
const check = (n, ok) => { console.log((ok ? 'OK   ' : 'FAIL ') + '— ' + n); if (!ok) failures++; };
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const sources = read('src/frontend/client/sources.js');
check('Check form settings (logo, player URL, Broadpeak, delete) follow IS_ADMIN', /sourceLogoField[^;]*IS_ADMIN/.test(sources) && !/IS_MASTER/.test(sources));
for (const f of ['adload-view', 'monetization-view', 'content-view']) check(f + ' gates on IS_ADMIN, not IS_MASTER', /IS_ADMIN/.test(read('src/frontend/client/' + f + '.js')) && !/IS_MASTER/.test(read('src/frontend/client/' + f + '.js')));
const auth = read('src/frontend/client/auth.js');
check('users and API tabs stay master-only', /usersTabBtn'\)\.classList\.toggle\('hidden', !IS_MASTER\)/.test(auth) && /apiMcpTabBtn'\)\.classList\.toggle\('hidden', !IS_MASTER\)/.test(auth));
const idx = read('src/index.js');
check('delete/patch routes accept admins', (idx.match(/!auth\.isMaster && auth\.isAdmin !== true/g) || []).length === 4);
check('/admin/* stays master-only except IAB content tools', /!\(auth\.isAdmin === true && adminContentPath\)/.test(idx) && /\/admin\/content-iab-tags/.test(idx));
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
