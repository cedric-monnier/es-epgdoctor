// Regression test for the dependency-free XML/JSON syntax highlighter
// in client/source-viewer.js. Loads the real generated module and
// exercises it with new Function() — the only way to truly confirm the
// escaping survived the generator step (see generate-frontend-modules.mjs
// for why this class of bug is easy to introduce by hand).

import { UTILS_JS } from '../src/frontend/client/utils.js';
import { SOURCE_VIEWER_JS } from '../src/frontend/client/source-viewer.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';

const combined = UTILS_JS + '\n' + I18N_JS + '\n' + SOURCE_VIEWER_JS +
  '\nmodule.exports = { highlightXml, highlightJson, renderSourceViewer, esc };';

const fn = new Function('module', 'document', 'localStorage', combined);
const mod = { exports: {} };
fn(mod, { querySelectorAll: () => [] }, { getItem: () => null, setItem() {} });
const { highlightXml, highlightJson, renderSourceViewer } = mod.exports;

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const xmlSample = `<?xml version="1.0" encoding="UTF-8"?>
<tv date="2026-08-20" source-info-name="Radio Times">
  <channel id="test1"><display-name lang="en">Test &amp; Co</display-name></channel>
  <!-- a comment -->
  <programme start="2026-08-19T00:00:00.000+0000" stop="2026-08-19T00:30:00.000+0000" channel="test1">
    <title lang="en">Some Title &lt;special&gt;</title>
    <icon src="https://example.com/one.jpg" width="1920" height="1080"/>
    <icon src="https://example.com/two.jpg" width="1920" height="1080"/>
  </programme>
</tv>`;
const xmlOut = highlightXml(xmlSample);

check('xml-tag spans present', (xmlOut.match(/class="xml-tag"/g) || []).length > 0);
check('xml-attr spans present', (xmlOut.match(/class="xml-attr"/g) || []).length > 0);
check('xml-val spans present', (xmlOut.match(/class="xml-val"/g) || []).length > 0);
check('xml-comment spans present (doctype/PI/comment all grouped there)', (xmlOut.match(/class="xml-comment"/g) || []).length === 2);
check('no unescaped "<" leaked outside inserted spans', !/(?<!&)<(?!\/?span)/.test(xmlOut));
check('entity text preserved', xmlOut.includes('&amp;'));

const jsonSample = '{"title":"Say \\"hi\\"","count":42,"active":true,"tags":null}';
const jsonOut = highlightJson(jsonSample);
check('json-key spans present', (jsonOut.match(/class="json-key"/g) || []).length === 4);
check('json-string span present (embedded escaped quotes handled)', (jsonOut.match(/class="json-string"/g) || []).length === 1);
check('json-bool spans present (true + null)', (jsonOut.match(/class="json-bool"/g) || []).length === 2);
check('json-num span present', (jsonOut.match(/class="json-num"/g) || []).length === 1);

const block = renderSourceViewer({ raw_preview: xmlSample, raw_truncated: false, raw_kind: 'xml' });
check('renderSourceViewer produces card + pre + copy button', block.includes('class="card"') && block.includes('<pre') && block.includes('copySourceBtn'));
check('renderSourceViewer returns empty string with no raw_preview', renderSourceViewer({ raw_preview: '', raw_kind: 'xml' }) === '');

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
