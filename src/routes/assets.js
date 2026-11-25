// routes/assets.js — public PWA shell assets. No auth needed, same as
// the page itself. sw.js kept at no-cache so the browser's own
// byte-diff update check keeps working; everything else is immutable
// (a real icon change means a redeploy, which is a new deployment
// anyway).

import { FAVICON_SVG, ICON_192_BASE64, ICON_512_BASE64, MANIFEST_JSON, SW_JS } from '../assets.js';
import { corsHeaders } from '../lib/http.js';

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function assetResponse(body, contentType, { immutable = true } = {}) {
  return new Response(body, {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...corsHeaders(),
    },
  });
}

/** Returns a Response if pathname matches a known asset route, else null. */
export function handleAssetRoute(pathname, method) {
  if (method !== 'GET') return null;

  if (pathname === '/manifest.json') {
    return assetResponse(JSON.stringify(MANIFEST_JSON, null, 2), 'application/manifest+json');
  }
  if (pathname === '/favicon.svg') {
    return assetResponse(FAVICON_SVG, 'image/svg+xml');
  }
  if (pathname === '/icons/icon-192.png') {
    return assetResponse(base64ToBytes(ICON_192_BASE64), 'image/png');
  }
  if (pathname === '/icons/icon-512.png') {
    return assetResponse(base64ToBytes(ICON_512_BASE64), 'image/png');
  }
  if (pathname === '/sw.js') {
    return assetResponse(SW_JS, 'text/javascript; charset=utf-8', { immutable: false });
  }
  return null;
}
