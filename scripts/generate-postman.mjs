// scripts/generate-postman.mjs — writes postman_collection.json and
// postman_environment.json to the project root, reading openapi.json
// from disk (run scripts/generate-openapi.mjs first) — mirrors
// es-adserving's own generate-postman.mjs exactly, including reading
// the spec from the already-generated file rather than rebuilding it,
// so the export chain is genuinely openapi.json -> postman collection,
// not two independent builds that could ever disagree.

import fs from 'node:fs';
import { buildPostmanExports } from '../src/lib/postman-export.js';

const spec = JSON.parse(fs.readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
const outputCollection = new URL('../postman_collection.json', import.meta.url);
const outputEnvironment = new URL('../postman_environment.json', import.meta.url);
const { collection, environment } = buildPostmanExports(spec);

fs.writeFileSync(outputCollection, JSON.stringify(collection, null, 2) + '\n');
fs.writeFileSync(outputEnvironment, JSON.stringify(environment, null, 2) + '\n');
console.log(`Generated Postman collection (${collection.item.reduce((n, folder) => n + folder.item.length, 0)} requests) and environment`);
