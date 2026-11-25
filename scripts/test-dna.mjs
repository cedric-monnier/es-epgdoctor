import { readFileSync } from 'fs';
import { normalize } from '../src/lib/normalizer.js';
import { buildDna } from '../src/lib/dna.js';

const fixtures = [
  ['OKAST JSON (MEMOCAR — auto)', 'fixtures/okast-sample.json'],
  ['XMLTV générique (WOF — sport)', 'fixtures/xmltv-generic-sample.xml'],
  ['XMLTV Playout (local FR, échantillon Canal 32)', 'fixtures/xmltv-canal32-sample.xml'],
  ['XMLTV multi-icon (INWLD — wildlife)', 'fixtures/xmltv-multi-icon.xml'],
];

for (const [label, path] of fixtures) {
  console.log('\n=== ' + label + ' ===');
  const raw = readFileSync(path, 'utf8');
  const { pivot } = normalize(raw);
  const dna = buildDna(pivot);
  if (!dna) { console.log('(no dna — empty pivot)'); continue; }
  console.log('program_count:', dna.program_count, '| unique:', dna.unique_title_count, '| repetition:', dna.repetition_rate_pct + '%');
  console.log('top_categories:', dna.top_categories.map(c => c.name + ' (' + c.pct + '%)').join(', ') || '(none)');
  console.log('daypart_profile:', dna.daypart_profile.map(d => d.label + ': ' + d.pct + '%').join(' | '));
  console.log('duration_profile:', dna.duration_profile.map(d => d.label + ': ' + d.count).join(' | '));
  console.log('most_repeated:', dna.most_repeated.map(r => r.title + ' x' + r.count).join(', ') || '(none)');
  console.log('top_keywords:', dna.top_keywords.slice(0, 10).map(k => k.word + '(' + k.count + ')').join(', '));
  console.log('languages:', dna.languages.map(l => l.name + ' ' + l.pct + '%').join(', ') || '(none)');
}
