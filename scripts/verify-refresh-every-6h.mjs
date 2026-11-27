// 1.10.93 — actualisation des EPG toutes les 6 h (04:00 + 10:00/16:00/22:00 UTC).
import { readFileSync } from 'fs';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const w = readFileSync('wrangler.toml', 'utf8'); const idx = readFileSync('src/index.js', 'utf8');
const crons = [...((w.match(/^crons\s*=\s*\[([^\]]*)\]/m) || [, ''])[1]).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
ck('4 refresh passes a day: 04:00 + 10/16/22 UTC', crons.includes('0 4 * * *') && crons.includes('0 10,16,22 * * *'));
ck('5 cron triggers at most (free plan limit)', crons.length <= 5);
ck('handler dispatches the extra refresh', /event\.cron === '0 10,16,22 \* \* \*'/.test(idx));
const branch = idx.slice(idx.indexOf("event.cron === '0 10,16,22 * * *'"), idx.indexOf("event.cron === '*/5 * * * *'"));
ck('extra passes refresh channels', branch.includes("'channel-refresh'") && branch.includes('runChannelRefreshAndEpgRunwayCheck'));
ck('extra passes do NOT run OKAST ad-breaks sync or cleanup', !branch.includes('runOkastAdBreaksSync') && !branch.includes('runDailyCleanup'));
if (f) { console.log(f + ' échec(s)'); process.exit(1); }
console.log('Tous les contrôles passent.');
