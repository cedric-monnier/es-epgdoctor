import { buildDna } from '../src/lib/dna.js';

// Realistic-ish synthetic programs: varied titles/descriptions with
// real prose (not just "Program N") so keyword extraction has
// something actually representative to chew on, since that's the
// heaviest part of buildDna() (regex tokenizing over free text).
const TITLE_WORDS = ['Ocean', 'Mountain', 'Desert', 'Forest', 'River', 'Wildlife', 'Safari', 'Journey', 'Expedition', 'Discovery'];
const DESC_SENTENCES = [
  'Explore the hidden depths of nature in this breathtaking documentary series.',
  'Follow a team of researchers as they uncover secrets of the animal kingdom.',
  'A stunning visual journey through some of the most remote places on Earth.',
  'Discover how ecosystems adapt to changing climates across the globe.',
  'Witness rare footage of predators hunting in their natural habitat.',
  'An intimate look at conservation efforts saving endangered species today.',
];
const CATEGORIES = ['Sciences', 'Animals/Wildlife', 'Nature', 'Adventure', 'Documentary'];

function makeProgram(i) {
  const startMs = Date.UTC(2026, 0, 1) + i * 30 * 60 * 1000; // every 30 minutes
  const title = TITLE_WORDS[i % TITLE_WORDS.length] + ' ' + TITLE_WORDS[(i + 3) % TITLE_WORDS.length] + ' Ep' + i;
  const description = DESC_SENTENCES[i % DESC_SENTENCES.length] + ' ' + DESC_SENTENCES[(i + 2) % DESC_SENTENCES.length];
  return {
    title,
    subtitle: 'Episode ' + i,
    description,
    category: [CATEGORIES[i % CATEGORIES.length], CATEGORIES[(i + 1) % CATEGORIES.length]],
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 25 * 60 * 1000).toISOString(),
    duration_seconds: 1500,
    language: i % 3 === 0 ? 'English' : null,
  };
}

console.log('Benchmarking buildDna() at increasing dataset sizes...\n');
console.log('N programs | time (ms) | ms per 1000 programs');
console.log('-----------|-----------|----------------------');

const sizes = [500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
const results = [];

for (const n of sizes) {
  const programs = Array.from({ length: n }, (_, i) => makeProgram(i));
  const pivot = { programs };

  // Run twice, keep the second timing (avoid first-call JIT warmup noise).
  buildDna(pivot);
  const t0 = performance.now();
  const dna = buildDna(pivot);
  const t1 = performance.now();
  const ms = t1 - t0;
  results.push({ n, ms });
  console.log(
    String(n).padStart(10) + ' | ' +
    ms.toFixed(1).padStart(9) + ' | ' +
    (ms / (n / 1000)).toFixed(2).padStart(10)
  );
}

console.log('\nSample output shape at N=5000:', JSON.stringify({
  program_count: results.length,
  note: 'buildDna output size is a bounded aggregate regardless of N — the input scan is what scales.',
}));

// Cloudflare Workers CPU time limits (paid plan, typical default):
// 30s wall-clock query budget for D1 itself, and separate Worker CPU
// limits (varies by plan — commonly 30s-50ms depending on tier and
// whether it's a scheduled/cron context vs request context). The
// number that actually matters here is: at what N does buildDna()
// alone start eating a meaningful fraction of a reasonable CPU budget?
console.log('\n--- Interpretation ---');
const at5000 = results.find((r) => r.n === 5000);
const at50000 = results.find((r) => r.n === 50000);
console.log('At N=5000 (current DNA_QUERY_LIMIT): ' + at5000.ms.toFixed(1) + 'ms — ' + (at5000.ms < 50 ? 'negligible' : 'noticeable') + ' relative to typical Worker CPU budgets.');
console.log('At N=50000 (10x current limit): ' + at50000.ms.toFixed(1) + 'ms.');
