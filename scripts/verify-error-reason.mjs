import assert from 'node:assert/strict';
import { summarizeErrors } from '../src/routes/doctor.js';
import { upsertSource } from '../src/models/sources.js';
import { CHANNELS_JS } from '../src/frontend/client/channels.js';
const kv = { m: new Map(), async get(k){return this.m.get(k)??null;}, async put(k,v){this.m.set(k,v);} };
assert.equal(summarizeErrors({ valid: true, issues: [] }), null);
const s = summarizeErrors({ valid: false, issues: [{severity:'error',code:'PARSE_ERROR',message:'XML mal formé'},{severity:'warning',code:'X',message:'w'},{severity:'error',code:'OVERLAP',message:'Chevauchement'}] });
assert.equal(s.count, 2); assert.equal(s.items[0].code, 'PARSE_ERROR'); assert.equal(s.items.length, 2);
let r = await upsertSource(kv, { url: 'https://x/a', name: 'A', hasErrors: true, errorSummary: s });
assert.equal(r.errorSummary.count, 2);
r = await upsertSource(kv, { url: 'https://x/a', hasErrors: true });
assert.equal(r.errorSummary.count, 2, 'conservé si non fourni');
r = await upsertSource(kv, { url: 'https://x/a', hasErrors: false, errorSummary: null });
assert.equal(r.errorSummary, null, 'effacé quand le contrôle est OK');
assert.ok(CHANNELS_JS.includes('errorTooltip(s.errorSummary)'));
assert.ok(CHANNELS_JS.includes('analyse-channel-error-reason'));
console.log('OK verify-error-reason');

// 1.10.88 — le connecteur MCP expose aussi error_summary.
{
  const { readFileSync } = await import('fs');
  const mcp = readFileSync('src/lib/mcp-server.js', 'utf8');
  const ok = /error_summary: source\.errorSummary \|\| null/.test(mcp);
  console.log((ok ? 'OK  ' : 'FAIL') + ' — MCP toPublicChannel expose error_summary');
  if (!ok) process.exit(1);
}
