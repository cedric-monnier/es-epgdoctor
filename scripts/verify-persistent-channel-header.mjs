import { HTML_PAGE } from '../src/frontend/index.js';
import { CHANNEL_HEADER_SLOT } from '../src/frontend/markup/shell.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// The actual point of this file: the persistent channel header
// (id="analyseHeaderWrap") must sit OUTSIDE every tab-panel, so
// switching tabs never hides it. Since 1.10.2 the tabs nav is a
// vertical rail placed BEFORE the main column (channels | tabs |
// header + content), so the header now comes AFTER it — moved out of the Analyse tab's own #analyseResults on
// Cédric's explicit request (previously only visible while on the
// Analyse tab).

const idxChannelPicker = HTML_PAGE.indexOf('id="channelSidebar"');
const idxHeaderSlot = HTML_PAGE.indexOf('id="analyseHeaderWrap"');
const idxTabsNav = HTML_PAGE.indexOf('class="tabs"');
const idxCheckPanel = HTML_PAGE.indexOf('id="tab-check"');
const idxAnalysePanel = HTML_PAGE.indexOf('id="tab-analyse"');

check('CHANNEL_HEADER_SLOT itself carries the expected id', CHANNEL_HEADER_SLOT.includes('id="analyseHeaderWrap"'));
check('all four markers are actually present in the generated page', idxChannelPicker > -1 && idxHeaderSlot > -1 && idxTabsNav > -1 && idxCheckPanel > -1 && idxAnalysePanel > -1);
check('the header slot comes AFTER the channels sidebar', idxHeaderSlot > idxChannelPicker);
check('the tabs rail comes BEFORE the header slot (channels | tabs | main column)', idxTabsNav < idxHeaderSlot);
check('the header slot comes BEFORE every tab panel, not nested inside one', idxHeaderSlot < idxCheckPanel && idxHeaderSlot < idxAnalysePanel);

// Structural proof that it's a SIBLING of the tab panels, not a
// descendant of any of them: the header slot's own closing tag must
// appear before the first tab panel opens.
{
  const headerSlotCloseIdx = HTML_PAGE.indexOf('</div>', idxHeaderSlot);
  check('the header slot element is fully self-closed before the first tab panel begins (a true sibling, not wrapping the tab panels)', headerSlotCloseIdx > -1 && headerSlotCloseIdx < idxCheckPanel);
}

// tabs.js's activateTab only toggles elements carrying the
// "tab-panel" class — confirms the header slot doesn't carry that
// class itself, so tab-switching logic has no mechanism to hide it
// even by accident.
{
  const sliceAroundHeader = HTML_PAGE.slice(Math.max(0, idxHeaderSlot - 5), idxHeaderSlot + 60);
  check('the header slot element does not carry the "tab-panel" class (nothing tab-switching could hide it with)', !sliceAroundHeader.includes('tab-panel'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
