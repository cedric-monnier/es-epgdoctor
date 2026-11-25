// sw-register.js (client) — PWA: registers src/assets.js's SW_JS at
// /sw.js. Best-effort, never blocks the app if it fails.
//
// Generated via scripts/generate-frontend-modules.mjs.
export const SW_REGISTER_JS = "\nif ('serviceWorker' in navigator) {\n  window.addEventListener('load', () => {\n    navigator.serviceWorker.register('/sw.js').catch((err) => console.error('sw registration failed', err));\n  });\n}\n";
