import { JSDOM, ResourceLoader } from 'jsdom';
import { HTML_PAGE } from '../src/frontend/index.js';

// The page now references a few external resources (Google Fonts,
// video.js's CSS+JS from cdnjs, since 1.6.3) that this sandbox can't
// actually reach (network egress restrictions here return 403). jsdom
// would otherwise attempt REAL network round trips for each one —
// producing noisy console output and, worse, real variable-latency
// delays that made this test's fixed short setTimeout waits
// (originally sized for "let synchronous script execution settle",
// not "wait out network timeouts") an intermittent source of flaky
// pass/fail depending on how fast those doomed requests failed. None
// of what THIS test actually checks (the source select + channel grid
// population logic, both purely inline-script behavior) depends on
// any external resource ever loading, so resolving them instantly
// with empty content removes the flakiness at its source rather than
// papering over it with longer waits.
class NoNetworkResourceLoader extends ResourceLoader {
  fetch() {
    return Promise.resolve(Buffer.from(''));
  }
}

const fakeSources = [
  { id: 's1', url: 'http://x/1.xml', name: 'InWild HD', provider: 'Radio Times', channelId: 'chan1', logoUrl: null, createdAt: '', lastCheckedAt: '' },
  { id: 's2', url: 'http://x/2.xml', name: 'Autre Chaine', provider: null, channelId: 'chan2', logoUrl: null, createdAt: '', lastCheckedAt: '' },
];

const dom = new JSDOM(HTML_PAGE, {
  runScripts: 'dangerously',
  resources: new NoNetworkResourceLoader(),
  url: 'http://localhost/',
});

const { window } = dom;

// Mock fetch on the jsdom window BEFORE any script runs (scripts in
// the page execute synchronously as JSDOM parses the <script> tag).
window.fetch = async (url, opts) => {
  console.log('[fetch]', (opts && opts.method) || 'GET', url);
  if (url === '/whoami') {
    return { ok: true, json: async () => ({ authorized: true, isMaster: true, name: null }) };
  }
  if (url === '/sources') {
    return { ok: true, json: async () => ({ sources: fakeSources }) };
  }
  if (url === '/admin/users') {
    return { ok: true, json: async () => ({ users: [] }) };
  }
  return { ok: false, json: async () => ({}) };
};

// Wait for the page's own scripts (parsed synchronously by jsdom with
// runScripts:'dangerously') to finish defining everything.
await new Promise((r) => setTimeout(r, 50));

const doc = window.document;

console.log('=== calling enterWithKey ===');
await window.enterWithKey('mastertest123');
await new Promise((r) => setTimeout(r, 50));

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const select = doc.getElementById('epgSourceSelect');
console.log('\n=== select innerHTML ===');
console.log(select.innerHTML);

check('select has more than just the default option', select.options.length > 1);
check('select contains InWild HD', select.innerHTML.includes('InWild HD'));
check('select contains Autre Chaine', select.innerHTML.includes('Autre Chaine'));

const grid = doc.getElementById('channelSidebarList');
console.log('\n=== channelSidebarList innerHTML ===');
console.log(grid.innerHTML);
check('sidebar list contains InWild HD row', grid.innerHTML.includes('InWild HD'));

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
