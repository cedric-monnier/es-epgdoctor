// Regression test for a real production bug (2026-08-31, Cédric:
// "quand je me connecte avec ma master key, la liste des chaine est
// incomplete"): #channelSidebarList carried the id its JS targets
// (renderChannelSidebar, client/channels.js) but never the CSS class
// its scroll rule targets (.channel-sidebar-list{overflow-y:auto},
// styles.js) — an id and a class are two different things, and only
// one of them was ever added to the markup. With overflow-y never
// actually applied, the parent .channel-sidebar's own overflow:hidden
// + fixed max-height silently clipped anything past it, with no
// scrollbar, no error, no console warning — just channels missing
// with zero indication why. Confirmed live: server returned 33
// channels, all 33 rendered into the DOM correctly, but the container
// only had room for ~14 of them (836px visible vs 1881px of real
// content) and there was no way to reach the rest.
//
// This checks the real markup SOURCE directly rather than constructing
// a DOM and computing styles — a real browser's computed overflow-y
// is exactly the class of behavior a jsdom-free harness can't verify
// (see the live browser check that actually caught this), so the
// only genuinely reliable regression guard here is: does the source
// HTML carry the class its own CSS rule needs, at all.

import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const shellSrc = readFileSync('src/frontend/markup/shell.js', 'utf8');
const stylesSrc = readFileSync('src/frontend/styles.js', 'utf8');

check(
  '#channelSidebarList genuinely carries class="channel-sidebar-list" in the real markup, not just the id',
  /id="channelSidebarList"\s+class="channel-sidebar-list"/.test(shellSrc) ||
    /class="channel-sidebar-list"\s+id="channelSidebarList"/.test(shellSrc)
);

check(
  'the real .channel-sidebar-list CSS rule this class exists for is genuinely still overflow-y:auto (sanity — if this ever changes, the check above still matters)',
  /\.channel-sidebar-list\{[^}]*overflow-y:\s*auto/.test(stylesSrc)
);

check(
  'the real .channel-sidebar parent rule still clips overflow — confirms WHY the inner scroll class is load-bearing, not decorative',
  /\.channel-sidebar\{[^}]*overflow:\s*hidden/.test(stylesSrc)
);

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
