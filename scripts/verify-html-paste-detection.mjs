import { normalize } from '../src/lib/normalizer.js';
import { readFileSync } from 'fs';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

// --- Test 1: plain HTML page gets the specific HTML message ---
{
  const html = '<!DOCTYPE html><html><head><title>Some Page</title></head><body><h1>Login required</h1></body></html>';
  const { parseError, format } = normalize(html);
  check('format is unknown_xml', format === 'unknown_xml');
  check('message specifically mentions HTML, not the generic <tv> root message', parseError.includes('page HTML') && !parseError.includes('racine <tv> absente'));
}

// --- Test 2: mixed case + leading whitespace doctype still detected ---
{
  const html = '  \n\t<!doctype HTML>\n<HTML><body>test</body></HTML>';
  const { parseError } = normalize(html);
  check('mixed case + leading whitespace still detected as HTML', parseError.includes('page HTML'));
}

// --- Test 3: <html> root without a doctype declaration still detected ---
{
  const html = '<html><body>no doctype at all</body></html>';
  const { parseError } = normalize(html);
  check('<html> root without doctype still detected', parseError.includes('page HTML'));
}

// --- Test 4: realistic HTML with unclosed void elements (br, meta, img) — the actual shape of a real web page ---
{
  const html = '<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<title>Connexion requise</title>\n</head>\n<body>\n<h1>Veuillez vous connecter</h1><br>\n<img src="/logo.png">\n</body>\n</html>';
  const { parseError } = normalize(html);
  check('realistic HTML with void elements still detected as HTML (not the generic <tv> root message)', parseError.includes('page HTML'));
}

// --- Test 5: NOT a false positive — genuine non-HTML "unknown XML" still gets the generic message ---
{
  const xml = '<?xml version="1.0"?><root><item>not an EPG feed, but genuinely not HTML either</item></root>';
  const { parseError } = normalize(xml);
  check('a non-HTML, non-XMLTV XML document still gets the generic <tv>-root message, not the HTML one', parseError.includes('racine <tv> absente') && !parseError.includes('page HTML'));
}

// --- Test 6: real XMLTV fixtures are never misdetected as HTML ---
{
  const fixtures = ['xmltv-multi-icon.xml', 'xmltv-canal32-sample.xml', 'xmltv-generic-sample.xml', 'xmltv-multi-title.xml'];
  for (const f of fixtures) {
    const raw = readFileSync('fixtures/' + f, 'utf8');
    const { format, parseError } = normalize(raw);
    check('real fixture "' + f + '" is not misdetected as HTML (format=' + format + ')', format !== 'unknown_xml' || !parseError || !parseError.includes('page HTML'));
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
