// 1.10.59 — « Utilisateurs & accès » : un seul onglet dans le rail, trois sous-pages (Comptes / Clés API & MCP / Journal d'accès, 1.10.75).
import { TABS_NAV } from '../src/frontend/markup/shell.js';
import { TAB_USERS } from '../src/frontend/markup/tab-users.js';
import { TAB_API_MCP } from '../src/frontend/markup/tab-api-mcp.js';
import { TAB_API_AUDIT } from '../src/frontend/markup/tab-api-audit.js';
import { TABS_JS } from '../src/frontend/client/tabs.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
let f = 0; const ck = (l, c) => { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) f++; };
ck('le bouton API & MCP n’est plus dans le rail (tab-sub)', /class="tab tab-sub hidden" data-tab="api-mcp"/.test(TABS_NAV));
ck('le bouton Users reste le seul point d’entrée visible', /class="tab hidden" data-tab="users" id="usersTabBtn"/.test(TABS_NAV));
ck('les trois sous-pages ont la même barre de navigation', [TAB_USERS, TAB_API_MCP, TAB_API_AUDIT].every((m) => m.includes('class="access-subnav"') && m.includes('data-sub="users"') && m.includes('data-sub="api-mcp"') && m.includes('data-sub="api-audit"')));
ck('le journal d’accès a son bouton caché dans le rail (tab-sub) et n’est plus dans la page Clés', /class="tab tab-sub hidden" data-tab="api-audit" id="apiAuditTabBtn"/.test(TABS_NAV) && !TAB_API_MCP.includes('auditChartWrap') && !TAB_API_MCP.includes('auditLogList') && TAB_API_AUDIT.includes('auditChartWrap') && TAB_API_AUDIT.includes('auditLogList') && TAB_API_AUDIT.includes('auditPageSize'));
ck('libellés traduits', /access_sub_accounts/.test(I18N_JS) && /access_sub_keys/.test(I18N_JS) && /access_sub_audit/.test(I18N_JS));
let chromium = null; try { ({ chromium } = await import('playwright')); } catch { try { ({ chromium } = (await import('module')).createRequire(import.meta.url)('playwright')); } catch {} }
if (!chromium) console.log('SKIP Playwright'); else {
  const b = await chromium.launch(); const p = await b.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><style>.hidden{display:none}.tab-panel{display:none}.tab-panel.active{display:block}.tab.tab-sub{display:none!important}</style></head><body>' + TABS_NAV + TAB_USERS + TAB_API_MCP + TAB_API_AUDIT + '</body></html>' }));
  await p.goto('http://app.test/');
  await p.evaluate((js) => { window.$ = (i) => document.getElementById(i); window.__audit = 0; window.loadAccessAudit = () => { window.__audit++; }; document.querySelectorAll('.tab').forEach((t) => t.classList.remove('hidden')); const s = document.createElement('script'); s.textContent = js; document.body.appendChild(s); }, TABS_JS);
  await p.click('#usersTabBtn');
  const st = () => p.evaluate(() => ({ users: $('tab-users').classList.contains('active'), keys: $('tab-api-mcp').classList.contains('active'), btn: $('usersTabBtn').classList.contains('active'), railKeysVisible: getComputedStyle($('apiMcpTabBtn')).display !== 'none' }));
  let s = await st(); ck('clic sur Accès : page Comptes affichée, onglet allumé', s.users && !s.keys && s.btn);
  ck('le bouton API & MCP n’est pas visible dans le rail', !s.railKeysVisible);
  await p.locator('#tab-users .access-subnav button[data-sub="api-mcp"]').click();
  s = await st(); ck('sous-page Clés API & MCP : affichée, onglet Accès reste allumé', s.keys && !s.users && s.btn);
  ck('la sous-nav marque la page active', await p.locator('#tab-api-mcp .access-subnav button.active').getAttribute('data-sub') === 'api-mcp');
  await p.locator('#tab-api-mcp .access-subnav button[data-sub="users"]').click();
  s = await st(); ck('retour aux Comptes', s.users && !s.keys && s.btn);
  ck('le journal n’est pas chargé tant que sa page n’est pas ouverte', await p.evaluate(() => window.__audit) === 0);
  await p.locator('#tab-users .access-subnav button[data-sub="api-audit"]').click();
  ck('sous-page Journal d’accès : affichée, onglet Accès allumé, chargement déclenché une fois', await p.evaluate(() => $('tab-api-audit').classList.contains('active') && !$('tab-api-mcp').classList.contains('active') && $('usersTabBtn').classList.contains('active') && window.__audit === 1));
  ck('la sous-nav du journal marque la bonne page', await p.locator('#tab-api-audit .access-subnav button.active').getAttribute('data-sub') === 'api-audit');
  await p.locator('#tab-api-audit .access-subnav button[data-sub="api-mcp"]').click();
  ck('retour aux Clés depuis le journal', await p.evaluate(() => $('tab-api-mcp').classList.contains('active') && window.__audit === 1));
  ck('aucune erreur de page', errs.length === 0); await b.close();
}
console.log(f ? f + ' échec(s)' : 'All checks passed.'); process.exit(f ? 1 : 0);
