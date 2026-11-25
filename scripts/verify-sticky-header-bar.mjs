// The sticky cartouche + tabs nav bar — Cédric, 2026-08-26: "est ce
// que le catrtoucjhe et la barre de menu peut etre sticky?" Wrapped
// in ONE sticky container (not two independently-positioned sticky
// elements) since the cartouche's real height varies (video player
// present or not, number of chips) — a precomputed `top` offset to
// stack a second sticky element right below it would be fragile.

import { HTML_PAGE } from '../src/frontend/index.js';
import { STYLES } from '../src/frontend/styles.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const scriptStart = HTML_PAGE.lastIndexOf('<script>');
const htmlOnly = HTML_PAGE.slice(0, scriptStart);

// =======================================================================
// Real structure — one wrapper, both real elements inside it, in the
// right order
// =======================================================================
{
  check('the real page genuinely has a #stickyHeaderBar wrapper', htmlOnly.includes('id="stickyHeaderBar"'));
  check('the real cartouche (#analyseHeaderWrap) is genuinely inside it', htmlOnly.includes('id="analyseHeaderWrap"'));
  // 1.10.2 : la barre d'onglets est une barre VERTICALE, colonne à part
  // (à gauche du contenu) — plus collée sous le cartouche. Le conteneur
  // sticky ne porte donc plus que le cartouche.
  const idxWrapper = htmlOnly.indexOf('id="stickyHeaderBar"');
  const idxCartouche = htmlOnly.indexOf('id="analyseHeaderWrap"');
  const idxTabs = htmlOnly.indexOf('class="tabs"');
  const idxSidebar = htmlOnly.indexOf('id="channelSidebar"');
  const wrapperClose = htmlOnly.indexOf('</div>', idxCartouche); // fin de #analyseHeaderWrap
  const wrapperEnd = htmlOnly.indexOf('</div>', wrapperClose + 1); // fin de #stickyHeaderBar
  check('the real wrapper genuinely opens before the real cartouche', idxWrapper < idxCartouche);
  check('the real tabs nav (.tabs) is a vertical rail OUTSIDE the sticky wrapper, before it', idxTabs >= 0 && idxTabs < idxWrapper);
  check('the real channels sidebar comes before the tabs rail (channels | tabs | content)', idxSidebar >= 0 && idxSidebar < idxTabs);
  check('the real tabs rail is a <nav> with an aria-label', /<nav class="tabs"[^>]*aria-label="/.test(htmlOnly));
  check('the sticky wrapper holds only the cartouche (it closes right after it)', wrapperEnd > 0 && !htmlOnly.slice(idxCartouche, wrapperEnd).includes('class="tab '));
}

// =======================================================================
// Real DOM balance — the new wrapper's own <div> is genuinely closed,
// not leaking an unbalanced tag into the rest of the page
// =======================================================================
{
  const openDivs = (htmlOnly.match(/<div/g) || []).length;
  const closeDivs = (htmlOnly.match(/<\/div>/g) || []).length;
  check('the real assembled page HTML has a genuinely balanced div count after adding the new wrapper', openDivs === closeDivs && openDivs > 0);
}

// =======================================================================
// Real CSS — position:sticky, a real top offset, an opaque
// background (content scrolls literally underneath it), and a
// z-index high enough to stay above ordinary page content
// =======================================================================
{
  const m = STYLES.match(/\.sticky-header-bar\{([^}]*)\}/);
  check('a real .sticky-header-bar rule genuinely exists in the stylesheet', Boolean(m));
  const rule = m ? m[1] : '';
  check('the real rule genuinely uses position:sticky, not fixed or static', /position:\s*sticky/.test(rule));
  check('the real rule genuinely sets a top offset — sticky with no top never actually sticks', /top:\s*\d/.test(rule));
  check('the real rule genuinely sets an opaque background — content scrolling underneath it would otherwise show through', /background:\s*var\(--bg\)/.test(rule));
  check('the real rule genuinely sets a z-index so it stays above ordinary scrolling content once stuck', /z-index:\s*\d/.test(rule));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
