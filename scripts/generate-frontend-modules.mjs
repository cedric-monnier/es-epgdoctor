import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

// Assemble les modules client générés (src/frontend/client/*.js) à partir
// des sources de scripts/client-src/<module>.mjs : un fichier par module
// (1.10.85, découpage de l'ancien générateur de ~5 800 lignes). Chaque
// source est du JS naturel dans un gabarit ; ici on ne fait que
// JSON.stringify + en-tête. Ne jamais modifier src/frontend/client/<module>.js
// à la main pour ces modules : modifier la source puis relancer
// node scripts/generate-frontend-modules.mjs.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MODULES = ["users","api-mcp","sources","issues-table","programs-table","doctor-run","sw-register","source-viewer","dna-view","timeline","week-view","heatmap","channels"];

export function renderModule(m) {
  return m.header + '\nexport const ' + m.exportName + ' = ' + JSON.stringify(m.source) + ';\n';
}

export async function loadModule(name) {
  return import('./client-src/' + name + '.mjs');
}

// Sortie par défaut : src/frontend/client ; surchargeable (tests) via argv[2].
export async function generate(outDir = join(ROOT, 'src/frontend/client')) {
  const written = [];
  for (const name of MODULES) {
    const m = await loadModule(name);
    const path = join(outDir, m.file);
    writeFileSync(path, renderModule(m));
    written.push(path);
    console.log('wrote', path, '(' + m.source.length + ' chars)');
  }
  return written;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await generate(process.argv[2]);
}
