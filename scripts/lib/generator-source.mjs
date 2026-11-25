// Lit le texte source de tous les modules client générés (scripts/client-src/*.mjs),
// concaténés. Utilisé par les tests qui vérifient le code client en texte brut
// (avant 1.10.85 ce texte vivait dans un seul fichier, scripts/generate-frontend-modules.mjs).
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

export const CLIENT_SRC_DIR = 'scripts/client-src';

export function clientSrcFiles() {
  return readdirSync(CLIENT_SRC_DIR).filter((f) => f.endsWith('.mjs')).sort().map((f) => join(CLIENT_SRC_DIR, f));
}

export function readGeneratorSource() {
  return clientSrcFiles().map((p) => readFileSync(p, 'utf8')).join('\n');
}
