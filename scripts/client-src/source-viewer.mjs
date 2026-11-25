// Source du module client source-viewer.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// source-viewer.js (client) — pretty-printed, syntax-highlighted view
// of the raw XML/JSON that was actually analyzed. Dependency-free
// (small regex tokenizer), consistent with the rest of the app.
// ---------------------------------------------------------------------
export const file = "source-viewer.js";
export const exportName = "SOURCE_VIEWER_JS";
export const header =
  '// source-viewer.js (client) — pretty-printed, syntax-highlighted view\n' +
  '// of the raw XML/JSON actually analyzed (report.raw_preview from\n' +
  '// routes/doctor.js). Dependency-free regex tokenizer: escapes text\n' +
  '// as it consumes it rather than regexing already-escaped HTML, which\n' +
  '// is what made the icon/title normalizer bug hard to eyeball in the\n' +
  '// first place — seeing the real source next to the report closes\n' +
  '// that gap.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
// Tokenizes an attribute list ('foo="bar" baz="qux"') and escapes every
// piece individually — avoids ever regex-matching inside HTML we've
// already inserted (see the "escape gaps between tokens" pattern used
// throughout this file).
function highlightXmlAttrs(s) {
  const re = /([a-zA-Z_][\\w:.-]*)(=)("[^"]*"|'[^']*')/g;
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    out += esc(s.slice(last, m.index));
    out += '<span class="xml-attr">' + esc(m[1]) + '</span>' + esc(m[2]) + '<span class="xml-val">' + esc(m[3]) + '</span>';
    last = re.lastIndex;
  }
  out += esc(s.slice(last));
  return out;
}

function renderXmlTag(tagText) {
  const nameMatch = tagText.match(/^<\\/?[a-zA-Z_][\\w:.-]*/);
  if (!nameMatch) return esc(tagText);
  const namePart = nameMatch[0];
  const rest = tagText.slice(namePart.length);
  const bm = rest.match(/^([\\s\\S]*?)(\\s*\\/?>)$/);
  const attrsPart = bm ? bm[1] : rest;
  const bracket = bm ? bm[2] : '';
  return '<span class="xml-tag">' + esc(namePart) + '</span>' + highlightXmlAttrs(attrsPart) + '<span class="xml-tag">' + esc(bracket) + '</span>';
}

// Not a real XML parser — a highlighter. Tokenizes on the RAW text
// first (comments/doctype/PI/tags), escaping each piece as it's
// consumed, so malformed fragments just fall through as plain escaped
// text instead of breaking the whole view.
function highlightXml(raw) {
  const tokenRe = /<!--[\\s\\S]*?-->|<!DOCTYPE[^>]*>|<\\?[\\s\\S]*?\\?>|<\\/?[a-zA-Z_][\\w:.-]*(?:\\s+[a-zA-Z_][\\w:.-]*=(?:"[^"]*"|'[^']*'))*\\s*\\/?>/g;
  let out = '', last = 0, m;
  while ((m = tokenRe.exec(raw))) {
    out += esc(raw.slice(last, m.index));
    const token = m[0];
    if (token.indexOf('<!--') === 0 || token.indexOf('<!DOCTYPE') === 0 || token.indexOf('<?') === 0) {
      out += '<span class="xml-comment">' + esc(token) + '</span>';
    } else {
      out += renderXmlTag(token);
    }
    last = tokenRe.lastIndex;
  }
  out += esc(raw.slice(last));
  return out;
}

// Pretty-prints via JSON.parse/stringify when the text actually parses
// (guarantees well-formed, indented output as requested); falls back
// to the raw text, still escaped, if it doesn't.
function highlightJson(text) {
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch {}
  const tokenRe = /("(?:\\\\.|[^"\\\\])*"(\\s*:)?)|\\btrue\\b|\\bfalse\\b|\\bnull\\b|-?\\d+\\.?\\d*(?:[eE][+-]?\\d+)?/g;
  let out = '', last = 0, m;
  while ((m = tokenRe.exec(pretty))) {
    out += esc(pretty.slice(last, m.index));
    const token = m[0];
    if (token.charAt(0) === '"') {
      const isKey = /:\\s*$/.test(token);
      out += '<span class="' + (isKey ? 'json-key' : 'json-string') + '">' + esc(token) + '</span>';
    } else if (token === 'true' || token === 'false' || token === 'null') {
      out += '<span class="json-bool">' + token + '</span>';
    } else {
      out += '<span class="json-num">' + token + '</span>';
    }
    last = tokenRe.lastIndex;
  }
  out += esc(pretty.slice(last));
  return out;
}

function renderSourceViewer(report) {
  if (!report.raw_preview) return '';
  const kind = report.raw_kind;
  const highlighted = kind === 'json' ? highlightJson(report.raw_preview)
    : kind === 'xml' ? highlightXml(report.raw_preview)
    : esc(report.raw_preview);

  let html = '<div class="card">';
  html += '<div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:8px;">';
  html += '<h3 style="margin:0;">' + esc(t('src_viewer_title')) + '</h3>';
  html += '<div style="display:flex; align-items:center; gap:8px;">' + infoIcon(t('src_viewer_tooltip')) + '<button class="btn btn-ghost" id="copySourceBtn">' + esc(t('copy')) + '</button></div>';
  html += '</div>';
  if (report.raw_truncated) {
    html += '<div class="hint" style="margin-bottom:8px;">' + esc(t('src_viewer_truncated_hint')) + '</div>';
  }
  html += '<pre class="source-view"><code>' + highlighted + '</code></pre>';
  html += '</div>';
  return html;
}

function initSourceViewer(report) {
  const btn = document.getElementById('copySourceBtn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(report.raw_preview);
      const original = btn.textContent;
      btn.textContent = t('src_viewer_copied');
      setTimeout(() => { btn.textContent = original; }, 1500);
    } catch {}
  });
}
`;
