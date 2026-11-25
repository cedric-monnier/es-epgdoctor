// 1.10.67 — un <length> vide n'est pas une durée de 0 (faux ZERO_DURATION).
import { normalize } from '../src/lib/normalizer.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
const d = (l) => normalize(`<tv><channel id="c"><display-name>C</display-name></channel><programme start="20261123100000 +0000" stop="20261123110000 +0000" channel="c"><title>T</title>${l}</programme></tv>`).pivot.programs[0].duration_seconds;
ck('<length> vide → non déclarée (null)', d('<length units="seconds"></length>') === null && d('<length units="seconds"> </length>') === null);
ck('0 réel conservé', d('<length units="seconds">0</length>') === 0);
ck('espaces autour, minutes, absence', d('<length units="seconds"> 4020 </length>') === 4020 && d('<length units="minutes">67</length>') === 4020 && d('') === null);
ck('minutes+secondes (reste) : 67 min 00 s = 4020 s, pas 0', d('<length units="minutes">67</length><length units="seconds">00</length>') === 4020);
ck('69 min 59 s = 4199 s ; 70 min 05 s = 4205 s', d('<length units="minutes">69</length><length units="seconds">59</length>') === 4199 && d('<length units="minutes">70</length><length units="seconds">05</length>') === 4205);
ck('secondes seules = total ; secondes ≥ 60 avec minutes = total', d('<length units="seconds">4750</length>') === 4750 && d('<length units="minutes">79</length><length units="seconds">4750</length>') === 4750);
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
