// scripts/generate-api-docs.mjs — writes api-docs.html to the
// project root, mirroring es-adserving's own generate-api-docs.mjs.
// The live /v1/api/docs route always serves this fresh at request
// time (buildApiDocsHtml called directly, not this file read from
// disk) — this committed copy exists for anyone browsing the repo
// directly without deploying anything.

import fs from 'node:fs';
import { buildApiDocsHtml } from '../src/lib/api-docs.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
fs.writeFileSync(new URL('../api-docs.html', import.meta.url), buildApiDocsHtml(pkg.version));
console.log(`Generated readable API documentation for v${pkg.version}`);
