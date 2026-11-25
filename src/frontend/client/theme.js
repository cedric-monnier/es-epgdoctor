// theme.js — dark mode toggle. The pre-paint flash-avoidance script
// lives in markup/shell.js's HEAD (must run before first paint); this
// is just the button handler for switching afterward.
//
// Cédric, 2026-08-25: "le bouton de mode sombre a '☾ / ☀' garde une
// seule icone, qui cycle suivant le mode seelctionné." A single
// glyph representing the CURRENT theme (☀ while light is active, ☾
// while dark is active) — the icon of what's on screen right now,
// not what clicking would switch to. Synced once immediately at
// load (the HEAD script already set the real data-theme before this
// runs, from localStorage/prefers-color-scheme — the button's own
// markup can't know that at server-render time, so it starts with a
// static default and this corrects it right away) and again on every
// click.

export const THEME_JS = `
function syncThemeToggleIcon() {
  const btn = $('themeToggle');
  if (!btn) return;
  const cur = document.documentElement.getAttribute('data-theme');
  btn.textContent = cur === 'dark' ? '\u263e' : '\u2600';
}
syncThemeToggleIcon();

$('themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('es_shoppable_theme', next);
  syncThemeToggleIcon();
});
`;
