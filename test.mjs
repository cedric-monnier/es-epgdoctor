import { readFileSync } from 'fs';
import { normalize } from './src/lib/normalizer.js';
import { runDoctor } from './src/lib/doctor.js';

const fixtures = [
  ['OKAST JSON', 'fixtures/okast-sample.json'],
  ['XMLTV générique (WOF)', 'fixtures/xmltv-generic-sample.xml'],
  ['XMLTV Playout (échantillon Canal 32)', 'fixtures/xmltv-canal32-sample.xml'],
  ['XMLTV multi-<icon> (régression)', 'fixtures/xmltv-multi-icon.xml'],
  ['XMLTV multi-<title>/<desc> (régression)', 'fixtures/xmltv-multi-title.xml'],
];

for (const [label, path] of fixtures) {
  console.log('\n=== ' + label + ' ===');
  const raw = readFileSync(path, 'utf8');
  const { pivot, format, parseError } = normalize(raw);
  console.log('format detected:', format, parseError ? `(error: ${parseError})` : '');
  if (pivot) {
    console.log('channel:', pivot.source);
    console.log('first program:', JSON.stringify(pivot.programs[0], null, 2));
  }
  const report = runDoctor(pivot, format, parseError);
  console.log('valid:', report.valid);
  console.log('summary:', report.summary);
  console.log('issues:');
  for (const issue of report.issues) {
    console.log(`  [${issue.severity.toUpperCase()}] ${issue.code}: ${issue.message}`);
  }
}
