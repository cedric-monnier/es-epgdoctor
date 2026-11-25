// tabs.js — top-level Check/Analyse/Users switching. New tab? Add its
// button in markup/shell.js's TABS_NAV and its panel in a new
// markup/tab-*.js — this function needs no changes.

export const TABS_JS = `
function activateTab(name) {
  const btn = document.querySelector('.tab[data-tab="' + name + '"]');
  if (!btn || btn.classList.contains('hidden')) return;
  document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach((x) => x.classList.remove('active'));
  btn.classList.add('active');
  $('tab-' + name).classList.add('active');
  // 1.10.59 : « Utilisateurs & accès » = un seul onglet dans le rail ; la sous-page « Clés API & MCP »
  // (tab-api-mcp) n'a pas de bouton propre, c'est celui des comptes qui reste allumé.
  // 1.10.75 : le journal d'accès (api-audit) ne se charge qu'à l'ouverture de sa page — la page Clés reste légère.
  if (name === 'api-audit' && typeof loadAccessAudit === 'function') loadAccessAudit();
  if (btn.classList.contains('tab-sub')) { const main = document.getElementById('usersTabBtn'); if (main) main.classList.add('active'); }
}
document.addEventListener('click', (ev) => {
  const b = ev.target && ev.target.closest ? ev.target.closest('.access-subnav button[data-sub]') : null;
  if (!b) return;
  document.querySelectorAll('.access-subnav button').forEach((x) => x.classList.toggle('active', x.dataset.sub === b.dataset.sub));
  activateTab(b.dataset.sub);
});
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => activateTab(t.dataset.tab)));

// Bandeau des chaînes : sa hauteur = tout l'espace visible sous son
// point d'ancrage (bas de l'écran moins 16 px), pour que le lecteur
// simple soit toujours collé en bas de l'écran. En haut de page le
// header global occupe encore de la place, donc la hauteur dépend du
// défilement : recalculée au scroll et au redimensionnement. Sous
// 760 px le bandeau s'empile au-dessus du contenu : hauteur naturelle.
function fitChannelSidebar() {
  const side = document.getElementById('channelSidebar');
  const layout = document.getElementById('appLayout');
  if (typeof window === 'undefined' || !side || !side.style || !layout || typeof layout.getBoundingClientRect !== 'function') return;
  if (window.innerWidth <= 760) { side.style.height = ''; return; }
  const top = Math.max(16, layout.getBoundingClientRect().top);
  side.style.height = Math.max(240, window.innerHeight - top - 16) + 'px';
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('scroll', fitChannelSidebar, { passive: true });
  window.addEventListener('resize', fitChannelSidebar);
}
`;
