import { buildDna } from '../src/lib/dna.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function prog(o) {
  return { subtitle: null, category: [], image_url: null, duration_seconds: null, language: null, rating: null, episode: null, raw_index: 0, start: '2026-08-21T10:00:00.000Z', end: '2026-08-21T10:30:00.000Z', ...o };
}

function keywordWords(dna) {
  return dna.top_keywords.map((k) => k.word);
}

// --- Test 1: exact original bug reproduction — Spanish "los" must not rank at all, let alone #1 ---
{
  const programs = [
    prog({ title: 'Los Nazis más Buscados', description: 'Una investigación sobre los criminales de guerra que escaparon de la justicia.', raw_index: 0 }),
    prog({ title: 'Humo y Acero', description: 'La historia de la industria del acero durante la guerra y como cambio el mundo.', raw_index: 1 }),
    prog({ title: 'Rompiendo el Código', description: 'Como los criptógrafos rompieron el código de la maquina Enigma para ganar la guerra.', raw_index: 2 }),
  ];
  const dna = buildDna({ programs });
  const words = keywordWords(dna);
  check('original bug repro: "los" does not appear in the keyword list at all', !words.includes('los'));
  check('original bug repro: "como" (Spanish stopword) does not appear either', !words.includes('como'));
  check('genuine Spanish content words still surface ("guerra")', words.includes('guerra'));
}

// --- Test 2: German — realistic documentary titles/descriptions produce clean keywords ---
{
  const programs = [
    prog({ title: 'Die Geschichte der Eisenbahn', description: 'Eine Reise durch die Entwicklung der Eisenbahn und ihre Bedeutung für die Industrie.', raw_index: 0 }),
    prog({ title: 'Der Untergang des Schiffes', description: 'Die Geschichte des Schiffes, das im Sturm unterging und viele Menschenleben forderte.', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  const words = keywordWords(dna);
  check('German: common stopwords ("die", "der", "und", "des") do not appear', !words.includes('die') && !words.includes('der') && !words.includes('und') && !words.includes('des'));
  check('German: genuine content word "geschichte" surfaces', words.includes('geschichte'));
}

// --- Test 3: Italian — realistic documentary titles/descriptions produce clean keywords ---
{
  const programs = [
    prog({ title: 'La Storia del Treno', description: "Un viaggio attraverso lo sviluppo del treno e la sua importanza per l'industria.", raw_index: 0 }),
    prog({ title: 'Il Naufragio della Nave', description: 'La storia della nave che affondò nella tempesta e causò molte vittime.', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  const words = keywordWords(dna);
  check('Italian: common stopwords ("la", "il", "che", "della") do not appear', !words.includes('la') && !words.includes('il') && !words.includes('che') && !words.includes('della'));
  check('Italian: genuine content word "storia" surfaces', words.includes('storia'));
}

// --- Test 4: non-regression — French and English stopwords still filtered correctly alongside the new lists ---
{
  const programs = [
    prog({ title: 'Le Monde des Animaux Sauvages', description: 'Une plongée dans le monde fascinant des animaux sauvages et de leur habitat.', raw_index: 0 }),
    prog({ title: 'The Wildlife of the Ocean', description: 'A journey into the fascinating world of ocean wildlife and their habitat.', raw_index: 1 }),
  ];
  const dna = buildDna({ programs });
  const words = keywordWords(dna);
  check('French stopwords ("le", "des", "et") still filtered after adding DE/IT lists', !words.includes('le') && !words.includes('des') && !words.includes('et'));
  check('English stopwords ("the", "of", "and") still filtered too', !words.includes('the') && !words.includes('of') && !words.includes('and'));
  check('genuine content word "sauvages"/"wildlife" surfaces', words.includes('sauvages') || words.includes('wildlife'));
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
