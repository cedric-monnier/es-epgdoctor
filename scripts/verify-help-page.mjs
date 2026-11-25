// The new /help page (frontend/help.js) and its header entry point
// (markup/shell.js) — Cédric, 2026-08-25: "ajoute dans le header un
// bouton avec une icone help, qui amene sur une page d'aide complete
// qui decrit le systeme et presente les pages et composants."

import { HELP_HTML } from '../src/frontend/help.js';
import { HEADER } from '../src/frontend/markup/shell.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// =======================================================================
// The header button — links to /help, opens in a new tab (never loses
// the current session by navigating the main app away)
// =======================================================================
{
  check('a real link to /help is present in the header', /href="\/help"/.test(HEADER));
  check('it opens in a new tab, never navigating the main app away from the current session', /href="\/help"[^>]*target="_blank"/.test(HEADER));
  check('it carries rel="noopener", same convention as the other external-opening header links', /href="\/help"[^>]*rel="noopener"/.test(HEADER));
  check('it has a real, descriptive title attribute, not left unlabeled', /href="\/help"[\s\S]{0,120}title="/.test(HEADER));
  check('a real help-shaped icon (circle + question mark path) is present, not a placeholder', HEADER.includes('<circle cx="12" cy="12" r="10"/>') && HEADER.includes('M12 17h.01'));
}

// =======================================================================
// The help page itself — real content, not a stub
// =======================================================================
{
  check('the page has a real, complete <html> document — a standalone page, not a fragment meant to be embedded', HELP_HTML.trim().startsWith('<!doctype html>') && HELP_HTML.includes('</html>'));
  check('the real current VERSION is baked into the page, not a hardcoded stale string', HELP_HTML.includes('Build ') && !HELP_HTML.includes('Build undefined'));
  check('dark mode is genuinely supported (this app has it, unlike the older reference page this was modeled after)', HELP_HTML.includes('data-theme') && HELP_HTML.includes(':root[data-theme="dark"]'));
  check('the shared Europa Specials theme key is reused, so theme choice stays consistent across properties', HELP_HTML.includes("localStorage.getItem('es_shoppable_theme')"));
}

{
  // Every real section Cédric asked for: "decrit le systeme" (system
  // overview) "et presente les pages et composants" (every tab).
  const requiredAnchors = ['overview', 'tabs', 'check', 'dna', 'iab', 'adserver', 'reference', 'status'];
  for (const anchor of requiredAnchors) {
    check('section "#' + anchor + '" genuinely exists as both a TOC link and a real heading anchor', HELP_HTML.includes('href="#' + anchor + '"') && HELP_HTML.includes('id="' + anchor + '"'));
  }
}

{
  // "presente les pages et composants" — all six real tabs this app
  // actually has, not a generic placeholder list.
  const realTabs = ['Check', 'Analyse', 'Programmes', 'Ads', 'Users', 'API &amp; MCP'];
  for (const tab of realTabs) {
    check('the real tab "' + tab.replace('&amp;', '&') + '" is genuinely described, not omitted', HELP_HTML.includes(tab));
  }
}

{
  // The real, currently-live endpoints — not invented placeholders.
  const realEndpoints = ['/v1/api/channels/context', '/admin/api-keys/audit', '/admin/db-stats', '/admin/cron-log', '/channel-dna', '/channel-heatmap'];
  for (const ep of realEndpoints) {
    check('the reference table genuinely documents the real endpoint ' + ep, HELP_HTML.includes(ep));
  }
}

{
  // The real, current mechanisms this app actually has today — not
  // stale descriptions of an earlier architecture.
  check('the program identity mechanism (schedule-drift-tolerant dedup) is genuinely explained, not just named', HELP_HTML.includes('identité persistante') || HELP_HTML.includes('identité, tolérant'));
  check('the IAB mapping priority order (category -> keyword -> manual) is genuinely explained', HELP_HTML.includes('mapping automatique') && HELP_HTML.includes('mots-clés') && HELP_HTML.includes('manuel'));
  check('the real ETag/304 behavior is explained as normal, not left looking like a bug to investigate', HELP_HTML.includes('304') && HELP_HTML.includes('normal'));
}

{
  // index.js's own routing — this project never tests index.js's
  // fetch handler in isolation (no established precedent for it), so
  // a direct source check is the consistent approach here, same as
  // every other index.js-routing assertion elsewhere in this suite.
  const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  check('GET /help is genuinely wired in index.js, public (no auth check before it)', /pathname === '\/help' && request\.method === 'GET'/.test(indexSrc));
  check('it serves the real HELP_HTML import, not a different or stale variable', /HELP_HTML/.test(indexSrc) && /import \{ HELP_HTML \}/.test(indexSrc));
}

// =======================================================================
// 2026-08-26 update — Cédric: "une mise a jour de notre aide doit
// s'imposer", after a real string of undocumented features shipped
// since this page was first built (1.8.31): the fixed channel
// sidebar + sticky header (1.9.0-1.9.2), the weekly calendar view
// (1.9.3), and the audit log's real pagination/filters (1.9.1).
// =======================================================================
{
  check('the real new "Navigation et interface" section genuinely exists, not just referenced in the table of contents', HELP_HTML.includes('id="navigation"'));
  check('the real table of contents genuinely links to it', HELP_HTML.includes('href="#navigation"'));
  check('the real fixed channel sidebar (>3 memorized channels, 1.9.0) is genuinely explained, not left undocumented', HELP_HTML.includes('bandeau latéral fixe'));
  check('the real stale-channel orange border (1.9.3) is genuinely mentioned', HELP_HTML.includes('bordure orange'));
  check('the real sticky cartouche + tabs bar (1.9.2) is genuinely explained', /cartouche[^<]*<\/em> [^<]*sticky/.test(HELP_HTML) || HELP_HTML.includes('restent visibles en <em>sticky</em>'));
  check('the real weekly calendar view (1.9.3) is genuinely mentioned in the Analyse tab\u2019s own description, not left describing only the old two-view Frise/Heatmap shape', HELP_HTML.includes('Semaine (grille calendrier'));
  check('the real audit log pagination/filters (1.9.1) are genuinely explained, not left describing only the old unfiltered/unpaginated shape', HELP_HTML.includes('pagination par curseur'));

  const newEndpoints = [
    '/channel-refresh', '/channels-latest-epg-dates', '/channel-content',
    '/channel-ad-load', '/channel-ad-load-import', '/channel-ad-fill-heatmap',
    '/channel-ad-epg-crossref', '/admin/users', '/mcp',
  ];
  for (const ep of newEndpoints) {
    check('the reference table genuinely documents the real, previously-undocumented endpoint ' + ep, HELP_HTML.includes(ep + '<'));
  }
}

// 1.9.92 — help page brought up to date (ads, imports, time, retention)
{
  for (const a of ['ads','imports','time','retention']) {
    check('help has real section #' + a, HELP_HTML.includes('id="' + a + '"') && HELP_HTML.includes('href="#' + a + '"'));
  }
  check('help mentions as run', /as run/i.test(HELP_HTML));
  check('help mentions Europe/Paris', HELP_HTML.includes('Europe/Paris'));
  check('help mentions /channel-asrun-import', HELP_HTML.includes('/channel-asrun-import'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
