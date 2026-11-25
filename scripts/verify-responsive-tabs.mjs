// Cédric's report: "la barre de menu est très longue maintenant, le
// responsive ne s'applique pas" — with 6 tabs now (Check, Analyse,
// Programmes, Ads, Users, API & MCP), the tab bar no longer fits on
// a narrow viewport, and there was no responsive rule for it at all.
// Fixed with a horizontal, swipeable scroll strip below the existing
// 760px breakpoint (matching the one other media query already in
// this app, for .two-col). Tests that the fix is genuinely present,
// AND that it's placed correctly in the cascade — a media query with
// the same selector specificity placed BEFORE the base rule would be
// silently overridden by it, a real CSS pitfall worth guarding
// against explicitly rather than trusting a one-time visual check.

import { STYLES } from '../src/frontend/styles.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// 1.10.2 : la barre d'onglets est une barre VERTICALE (colonne à
// gauche du contenu) en desktop. Sous 760px elle redevient une rangée
// horizontale défilable au doigt, au-dessus du contenu.
// =======================================================================
{
  const base = STYLES.match(/\.tabs\{[^}]*\}/);
  check('the base .tabs rule exists and is a vertical rail (flex-direction:column)', !!base && base[0].includes('flex-direction:column'));
  const tabRule = STYLES.match(/\.tab\{[^}]*\}/);
  check('the base .tab rule exists and stacks icon above label', !!tabRule && tabRule[0].includes('flex-direction:column'));
}

{
  const mediaStart = STYLES.indexOf('@media (max-width:760px){\n  .app-layout{');
  check('a responsive block for the app layout + tabs rail exists at the 760px breakpoint', mediaStart > -1);
  const mediaEnd = STYLES.indexOf('\n}', mediaStart);
  const block = mediaStart > -1 ? STYLES.slice(mediaStart, mediaEnd > -1 ? mediaEnd : mediaStart + 900) : '';
  check('below 760px the layout stacks (flex-direction:column on .app-layout)', /\.app-layout\{[^}]*flex-direction:column/.test(block));
  check('below 760px the tabs rail becomes a horizontal row (flex-direction:row)', /\.tabs\{[^}]*flex-direction:row/.test(block));
  check('below 760px the row scrolls horizontally (overflow-x:auto), not wrapping', block.includes('overflow-x:auto'));
  check('below 760px each tab keeps its width (flex-shrink:0) instead of being squeezed', /\.tab\{[^}]*flex-shrink:0/.test(block));
  const baseIdx = STYLES.indexOf('.tabs{ width:100%;');
  check('the base .tabs rule is found in the stylesheet', baseIdx > -1);
  check('the media block genuinely comes AFTER the base .tabs/.tab rules in source order — placed before it would be silently overridden', baseIdx > -1 && mediaStart > baseIdx);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
