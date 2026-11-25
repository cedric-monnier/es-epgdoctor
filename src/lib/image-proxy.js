// lib/image-proxy.js — 1.10.81 : relais d'images pour les cartes MCP Apps (Cédric, 2026-11-24 :
// « pourquoi les images des programmes ne s'affichent pas ? »).
//
// Problème : le cadre de la conversation n'accepte que des images en https venant de domaines listés (CSP). Les
// flux EPG tiers donnent souvent du http:// (ex. tv78.alterpop.fr) ou un hébergeur inconnu.
// Solution : les cartes pointent vers /img?u=<url>&s=<signature> sur notre domaine (déjà autorisé par la CSP) ;
// le Worker va chercher l'image et la sert en https, avec cache.
//
// Sécurité (ce n'est PAS un relais ouvert) :
//  - l'URL est signée en HMAC-SHA256 avec DOCTOR_KEY : seules les URLs que l'application a elle-même mises dans une
//    carte sont servies (une URL fabriquée à la main est refusée, 403) ;
//  - http/https seulement, ports 80/443, jamais d'adresse IP, de localhost ni de nom interne (anti-SSRF) ;
//    chaque redirection (3 max) est revalidée de la même façon ;
//  - réponse acceptée seulement si c'est une image raster (png, jpeg, webp, gif, avif ; pas de SVG), 2 Mo max,
//    5 s max ; servie avec nosniff et une CSP vide.

import { IMAGE_DOMAINS } from './mcp-program-cards.js';

export const IMAGE_PROXY_ORIGIN = 'https://epg.europaspecials.eu';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/avif']);
const SIG_LEN = 32;

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, SIG_LEN);
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Hôte public acceptable : nom de domaine (avec un point), jamais IP, localhost ni nom interne. */
export function isPublicImageUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '80' && u.port !== '443') return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h.startsWith('[') || /^\d+(\.\d+){3}$/.test(h) || /^[\d.]+$/.test(h)) return false;
  if (h === 'localhost' || /\.(local|localhost|internal|lan|home|test|invalid|example)$/.test(h)) return false;
  return true;
}

/** URL relayée signée pour une image distante (ou null si impossible). */
export async function signedImageUrl(env, raw) {
  if (!env || !env.DOCTOR_KEY || typeof raw !== 'string' || raw.length > 1000 || !isPublicImageUrl(raw)) return null;
  const sig = await hmacHex(env.DOCTOR_KEY, raw);
  return IMAGE_PROXY_ORIGIN + '/img?u=' + encodeURIComponent(raw) + '&s=' + sig;
}

function isDirectDomain(raw) {
  try { return IMAGE_DOMAINS.includes(new URL(raw).origin); } catch { return false; }
}

/**
 * Réécrit, dans les données d'une carte, chaque image_url / logo_url : gardée telle quelle si elle vient déjà d'un
 * domaine autorisé par la CSP, sinon passée par le relais ; null si elle ne peut pas être relayée.
 */
export async function proxifyCardImages(node, env) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const x of node) await proxifyCardImages(x, env); return; }
  for (const k of Object.keys(node)) {
    const v = node[k];
    if ((k === 'image_url' || k === 'logo_url') && typeof v === 'string') {
      if (v.startsWith(IMAGE_PROXY_ORIGIN + '/img?')) continue;
      node[k] = /^https:\/\//i.test(v) && isDirectDomain(v) ? v : await signedImageUrl(env, v);
    } else if (v && typeof v === 'object') {
      await proxifyCardImages(v, env);
    }
  }
}

function plain(status, text) {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** GET /img?u=<url>&s=<signature> — public (pas d'en-tête possible dans un <img>), protégé par la signature. */
export async function handleImageProxy(request, env, url) {
  if (request.method !== 'GET') return plain(405, 'Method not allowed');
  const raw = url.searchParams.get('u') || '';
  const sig = url.searchParams.get('s') || '';
  if (!env.DOCTOR_KEY || !raw || raw.length > 1000) return plain(400, 'Bad request');
  if (!safeEqual(await hmacHex(env.DOCTOR_KEY, raw), sig)) return plain(403, 'Invalid signature');
  if (!isPublicImageUrl(raw)) return plain(400, 'URL not allowed');

  let target = raw;
  let res = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      res = await fetch(target, { redirect: 'manual', signal: ctrl.signal, headers: { Accept: 'image/*', 'User-Agent': 'Mozilla/5.0 (compatible; EPGDoctorImage/1.0)' }, cf: { cacheTtl: 86400, cacheEverything: true } });
    } catch {
      return plain(502, 'Upstream unreachable');
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      let next;
      try { next = new URL(res.headers.get('location'), target).toString(); } catch { return plain(502, 'Bad redirect'); }
      if (!isPublicImageUrl(next)) return plain(400, 'Redirect not allowed');
      target = next;
      res = null;
      continue;
    }
    break;
  }
  if (!res) return plain(502, 'Too many redirects');
  if (!res.ok) return plain(502, 'Upstream status ' + res.status);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_TYPES.has(type)) return plain(415, 'Not a supported image');
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) return plain(413, 'Image too large');

  // Lecture bornée : on ne fait pas confiance à Content-Length.
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { try { await reader.cancel(); } catch {} return plain(413, 'Image too large'); }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { body.set(c, off); off += c.byteLength; }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=86400, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}
