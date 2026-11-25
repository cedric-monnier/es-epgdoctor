import { normalize } from '../src/lib/normalizer.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function wrapXml(programmeInner) {
  return `<?xml version="1.0"?><tv><channel id="c1"><display-name>Test</display-name></channel>
<programme start="2026-08-20T22:18:44.390+0000" stop="2026-08-20T22:18:49.270+0000" channel="c1">
${programmeInner}
</programme></tv>`;
}

function firstProgram(xml) {
  const { pivot, parseError } = normalize(xml);
  if (parseError) throw new Error('unexpected parseError: ' + parseError);
  return pivot.programs[0];
}

// --- Test 1: exact real-world bug reproduction — empty <title lang="en"> before a populated <title lang="es"> ---
{
  const p = firstProgram(wrapXml('<id>26 - Bumper</id><title lang="en"></title><title lang="es">Bumper - ADS 2</title><subtitle lang="en"/>'));
  check('real bug repro: title is the populated one, not the empty one', p.title === 'Bumper - ADS 2');
}

// --- Test 2: self-closing empty tag (not just empty content) before a populated one ---
{
  const p = firstProgram(wrapXml('<title lang="en"/><title lang="es">Le Vrai Titre</title>'));
  check('self-closing empty <title/> before a populated one -> populated one wins', p.title === 'Le Vrai Titre');
}

// --- Test 3: populated tag FIRST, empty one second — still picks the populated one (order-independent) ---
{
  const p = firstProgram(wrapXml('<title lang="es">Primero</title><title lang="en"></title>'));
  check('populated title first, empty second -> still correct', p.title === 'Primero');
}

// --- Test 4: existing multi-title case (both populated) still works — regression guard ---
{
  const p = firstProgram(wrapXml('<title lang="en">English Title</title><title lang="fr">Titre Français</title>'));
  check('both populated -> first one still wins (existing behavior preserved)', p.title === 'English Title');
}

// --- Test 5: ALL entries empty -> falls back to empty string, not null/undefined (preserves prior "at least return something" behavior) ---
{
  const p = firstProgram(wrapXml('<title lang="en"></title><title lang="fr"></title>'));
  check('all titles empty -> falls back to empty string, not null', p.title === '');
}

// --- Test 6: same fix applies to <desc> (uses the same textOf()) ---
{
  const p = firstProgram(wrapXml('<title>T</title><desc lang="en"></desc><desc lang="es">La vraie description.</desc>'));
  check('same fix applies to <desc>', p.description === 'La vraie description.');
}

// --- Test 7: same fix applies to <subtitle> (Playout flavor field — needs <id> present too, to trigger that flavor's detection) ---
{
  const p = firstProgram(wrapXml('<id>x1</id><title>T</title><subtitle lang="en"></subtitle><subtitle lang="es">El subtítulo real</subtitle>'));
  check('same fix applies to <subtitle>', p.subtitle === 'El subtítulo real');
}

// --- Test 8: icon — empty <icon/> (no src) before a populated one -> populated one's src used ---
{
  const p = firstProgram(wrapXml('<title>T</title><icon/><icon src="http://x/real.jpg" width="640" height="480"/>'));
  check('icon: empty <icon/> first, populated second -> src comes from the populated one', p.image_url === 'http://x/real.jpg');
  check('icon: dimensions come from the SAME populated icon (never mismatched)', p.image_width === 640 && p.image_height === 480);
}

// --- Test 9: icon — all icons lack a src -> falls back to null (no throw, no fake dimensions) ---
{
  const p = firstProgram(wrapXml('<title>T</title><icon width="100" height="100"/><icon/>'));
  check('icon: no icon has a usable src -> image_url is null', p.image_url === null);
}

// --- Test 10: single non-array icon (the common case) still works unchanged ---
{
  const p = firstProgram(wrapXml('<title>T</title><icon src="http://x/one.jpg" width="1920" height="1080"/>'));
  check('single icon (not an array) still works', p.image_url === 'http://x/one.jpg' && p.image_width === 1920 && p.image_height === 1080);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
