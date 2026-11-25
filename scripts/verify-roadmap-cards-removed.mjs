import { TAB_ANALYSE } from '../src/frontend/markup/tab-analyse.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

check('"Prochaine brique" card removed', !TAB_ANALYSE.includes('Prochaine brique'));
check('"Autres briques" card removed', !TAB_ANALYSE.includes('Autres briques'));
check('roadmap-list / roadmap-item markup removed entirely', !TAB_ANALYSE.includes('roadmap-list') && !TAB_ANALYSE.includes('roadmap-item'));
check('next-layer-pipeline markup removed', !TAB_ANALYSE.includes('next-layer-pipeline'));
check('the essential containers (analyseEmpty, analyseResults) are still present — this is a targeted removal, not a broken tab', TAB_ANALYSE.includes('id="analyseEmpty"') && TAB_ANALYSE.includes('id="analyseResults"'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
