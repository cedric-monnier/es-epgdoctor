import { normalize } from '../src/lib/normalizer.js';
import { runDoctor } from '../src/lib/doctor.js';
import { buildDna } from '../src/lib/dna.js';

const TITLES = ['Ocean Deep Dive', 'Mountain Trek', 'Desert Safari', 'Forest Secrets', 'River Journey', 'Wildlife Expedition'];
const DESCS = [
  'Explore the hidden depths of nature in this breathtaking documentary series following researchers.',
  'A stunning visual journey through some of the most remote places on Earth, capturing rare footage.',
  'Discover how ecosystems adapt to changing climates across the globe in this eye-opening special.',
];

function genXmltv(n) {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<tv date="2026-08-21" source-info-name="Benchmark Feed">\n';
  xml += '<channel id="bench1"><display-name lang="en">Bench Channel</display-name></channel>\n';
  let t = Date.UTC(2026, 7, 21, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const start = new Date(t).toISOString();
    const dur = 25 + (i % 3) * 5;
    t += dur * 60 * 1000;
    const end = new Date(t).toISOString();
    xml += `<programme start="${start.replace(/[-:]/g, '').replace('.000Z', ' +0000').replace('T', '')}" stop="${end.replace(/[-:]/g, '').replace('.000Z', ' +0000').replace('T', '')}" channel="bench1">`;
    xml += `<title lang="en">${TITLES[i % TITLES.length]} Ep${i}</title>`;
    xml += `<desc lang="en">${DESCS[i % DESCS.length]}</desc>`;
    xml += `<category lang="en">Sciences</category><category lang="en">Animals/Wildlife</category>`;
    xml += `<icon src="https://example.com/img${i % 20}.jpg" width="1920" height="1080"/>`;
    xml += `<language>English</language>`;
    xml += `<episode-num system="assetID">BENCH${String(i).padStart(6, '0')}</episode-num>`;
    xml += `</programme>\n`;
  }
  xml += '</tv>\n';
  return xml;
}

function timeIt(fn, iterations = 8) {
  const result = fn(); // warmup + capture result
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  const t1 = performance.now();
  return { ms: (t1 - t0) / iterations, result };
}

console.log('Full /doctor pipeline benchmark — realistic XMLTV feed sizes\n');
console.log('N programs | XML gen | normalize() | runDoctor() | buildDna() | TOTAL (norm+doc+dna)');
console.log('-----------|---------|-------------|-------------|------------|----------------------');

const sizes = [50, 100, 200, 300, 500, 1000];
const rows = [];

for (const n of sizes) {
  const xml = genXmltv(n);
  const xmlGenMs = 0; // not timed, just generation for the test

  const normResult = timeIt(() => normalize(xml));
  const { pivot, format, parseError } = normResult.result;

  const docResult = timeIt(() => runDoctor(pivot, format, parseError));
  const report = docResult.result;

  const dnaResult = timeIt(() => buildDna(pivot));

  const total = normResult.ms + docResult.ms + dnaResult.ms;
  rows.push({ n, norm: normResult.ms, doc: docResult.ms, dna: dnaResult.ms, total, xmlBytes: xml.length });

  console.log(
    String(n).padStart(10) + ' | ' +
    (xml.length / 1024).toFixed(0).padStart(6) + 'KB | ' +
    normResult.ms.toFixed(2).padStart(11) + ' | ' +
    docResult.ms.toFixed(2).padStart(11) + ' | ' +
    dnaResult.ms.toFixed(2).padStart(10) + ' | ' +
    total.toFixed(2).padStart(10)
  );
}

console.log('\n--- Against the real constraint: Workers Free plan = 10ms CPU TOTAL per request ---');
console.log('(This does not even count JSON parsing/stringify, fetch() overhead outside CPU time is free, but response serialization is not.)\n');

for (const r of rows) {
  const pct = (r.total / 10) * 100;
  const flag = r.total > 10 ? '  <-- EXCEEDS the entire 10ms budget on Free plan, from normalize+doctor+dna ALONE' : (pct > 50 ? '  <-- over half the budget' : '');
  console.log(r.n + ' programs: ' + r.total.toFixed(2) + 'ms total (' + pct.toFixed(0) + '% of 10ms budget)' + flag);
}

console.log('\nNote: this is a Node.js benchmark, not literal Workers V8 isolate timing —');
console.log('real Workers CPU time could differ, but the relative scaling and rough');
console.log('magnitude should hold. Real feeds observed so far (INWLD excerpt) had 100+');
console.log('programs per channel in a partial fetch; full feeds are likely larger.');
