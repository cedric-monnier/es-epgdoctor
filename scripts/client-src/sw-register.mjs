// Source du module client sw-register.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// sw-register.js (client) — service worker registration.
// ---------------------------------------------------------------------
export const file = "sw-register.js";
export const exportName = "SW_REGISTER_JS";
export const header =
  '// sw-register.js (client) — PWA: registers src/assets.js\'s SW_JS at\n' +
  '// /sw.js. Best-effort, never blocks the app if it fails.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.error('sw registration failed', err));
  });
}
`;
