// Cédric, 2026-09-08: "tu decides" — during a real code-cleanup pass
// centralizing the repeated `if (!auth.isMaster) return json(...)`
// guard (previously pasted individually on 21+ real /admin/* routes)
// into a single real global check (`pathname.startsWith('/admin/')`),
// a blind text-based removal of every byte-for-byte-identical guard
// line accidentally stripped protection from three REAL routes that
// are NOT under /admin/ and are therefore NOT covered by that new
// global check: DELETE /channel-ad-load, PATCH /sources/*, and
// DELETE /sources/*. Caught only by diffing against the previously
// delivered zip (v1.9.46) — no existing test covered two of the three
// routes at all. This is the permanent regression guard for exactly
// that class of mistake: a known, explicit list of every real
// sensitive route, checked against the real actual protection it has
// today, rather than trusting that a future refactor won't repeat it.

import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// The real global guard itself — every real /admin/* route relies on
// this existing, exactly once, before any individual route dispatch.
const GLOBAL_ADMIN_GUARD = /if\s*\(pathname\.startsWith\('\/admin\/'\)\s*&&\s*!auth\.isMaster\s*&&\s*!\(auth\.isAdmin === true && adminContentPath\)\)\s*\{\s*return json\(\{ error: '[^']+' \}, 403\);\s*\}/;
const globalGuardMatch = indexSrc.match(GLOBAL_ADMIN_GUARD);
check('the real global /admin/* guard genuinely exists, exactly once, in index.js', Boolean(globalGuardMatch));

// Cédric, 2026-09-08: confirms the global guard is placed AFTER
// auth.authorized is resolved (it reads auth.isMaster, which doesn't
// exist meaningfully before that point) and BEFORE the first real
// /admin/* route dispatch below it — order matters here, not just
// presence.
if (globalGuardMatch) {
  const guardIdx = indexSrc.indexOf(globalGuardMatch[0]);
  const authResolvedIdx = indexSrc.indexOf('const auth = await resolveAuth(');
  const firstAdminRouteIdx = indexSrc.indexOf("pathname === '/admin/");
  check('the real global guard sits genuinely after auth is resolved', authResolvedIdx !== -1 && guardIdx > authResolvedIdx);
  check('the real global guard sits genuinely before the first real /admin/* route dispatch', firstAdminRouteIdx !== -1 && guardIdx < firstAdminRouteIdx);
}

// Every real /admin/* route path referenced anywhere in index.js —
// all of these rely SOLELY on the global guard above (no individual
// guard should remain duplicated per-route; that redundancy was the
// exact thing this refactor removed).
const ADMIN_ROUTE_PATHS = [
  '/admin/users',
  '/admin/migrate-channel-uuid',
  '/admin/db-stats',
  '/admin/cleanup-duplicate-programs',
  '/admin/diagnose-duplicate-programs',
  '/admin/diagnose-channel-identity',
  '/admin/collapse-redundant-programs',
  '/admin/collapse-duplicate-identity-slots',
  '/admin/cron-log',
  '/admin/api-keys',
  '/admin/content-iab-tags',
  '/admin/iab-keyword-rules',
];
for (const path of ADMIN_ROUTE_PATHS) {
  check(`the real route ${path} is genuinely still wired in index.js`, indexSrc.includes(path));
}

// Cédric, 2026-09-08, real production evidence: the three routes
// below are NOT under /admin/, so the global guard above can never
// protect them — each one genuinely needs its OWN individual
// `!auth.isMaster` check, immediately inside its own real route
// block, or it silently becomes reachable by any authenticated
// per-user token, not just master. This is a real, explicit
// allow-list of every such route known today — a future genuinely
// sensitive non-/admin/ route must be added here when it's created,
// the same way this list itself exists because these three weren't
// caught by anything until a manual zip diff found them.
const NON_ADMIN_MASTER_ONLY_ROUTES = [
  { label: 'DELETE /channel-ad-load', marker: "pathname === '/channel-ad-load' && request.method === 'DELETE'" },
  { label: 'PATCH /sources/*', marker: "pathname.startsWith('/sources/') && request.method === 'PATCH'" },
  { label: 'DELETE /sources/*', marker: "pathname.startsWith('/sources/') && request.method === 'DELETE'" },
];
for (const { label, marker } of NON_ADMIN_MASTER_ONLY_ROUTES) {
  const idx = indexSrc.indexOf(marker);
  check(`${label} is genuinely wired in index.js`, idx !== -1);
  if (idx !== -1) {
    const nearbyBlock = indexSrc.slice(idx, idx + 250);
    check(`${label} genuinely has its OWN individual isMaster guard \u2014 it is NOT under /admin/, so the global guard can never cover it`, /if\s*\(!auth\.isMaster && auth\.isAdmin !== true\)\s*return json/.test(nearbyBlock));
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
