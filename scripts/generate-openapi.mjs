// scripts/generate-openapi.mjs — writes openapi.json to the project
// root, mirroring es-adserving's own generate-openapi.mjs. Run this
// after any change to lib/api-docs.js's own API_ENDPOINTS catalogue
// to keep the committed artifact in sync (the live /v1/api/openapi.json
// route always serves it fresh at request time regardless — this
// committed copy exists for anyone browsing the repo directly, and as
// the input scripts/generate-postman.mjs reads from).

import fs from 'node:fs';
import { buildOpenApiSpec } from '../src/lib/api-docs.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const output = new URL('../openapi.json', import.meta.url);
fs.writeFileSync(output, JSON.stringify(buildOpenApiSpec(pkg.version), null, 2) + '\n');
console.log(`Generated openapi.json for v${pkg.version}`);
