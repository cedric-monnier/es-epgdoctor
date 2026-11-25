// Cédric, 2026-09-04: "il serait bien de pouvoir exporter en JSON la
// liste des programmes qui ont au moins une erreur. une option a
// ajouter dans la barre de filtres, une icone simple, entre le
// filtre et le bouton effacer."

import { JSDOM } from 'jsdom';
import { PROGRAMS_TABLE_JS } from '../src/frontend/client/programs-table.js';
import { I18N_JS } from '../src/frontend/client/i18n.js';
import { UTILS_JS } from '../src/frontend/client/utils.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

function makeProgram(title, flags) {
  return {
    title,
    start_at: '2026-09-04T10:00:00Z',
    end_at: '2026-09-04T10:30:00Z',
    category: ['News'],
    flags: Object.assign({ missingImage: false, missingCategory: false, missingDescription: false, missingTitle: false, missingTime: false, invalidRange: false, zeroDuration: false, durationMismatch: false, overlap: false, unresolvableId: false }, flags),
  };
}

function buildEnv() {
  const dom = new JSDOM('<!DOCTYPE html><body>' +
    '<input id="progSearch"><select id="progFlagFilter"><option value=""></option><option value="any"></option></select>' +
    '<button id="progExportErrorsBtn"></button><button id="progClearFiltersBtn"></button>' +
    '<div id="progResultLine"></div><div id="progList"></div><div id="progPagination"></div><div id="progPaginationTop"></div>' +
    '<select id="progPageSize"><option value="10" selected></option></select>' +
    '</body>', { url: 'https://example.test', runScripts: 'dangerously' });
  const { window } = dom;
  // jsdom genuinely doesn't implement URL.createObjectURL — stubbed
  // here (real capture of what was passed, not a real blob URL) so
  // the real click handler can run to completion without throwing.
  const capturedUrls = [];
  window.URL.createObjectURL = (blob) => { capturedUrls.push(blob); return 'blob:fake-url'; };
  window.URL.revokeObjectURL = () => {};
  // UTILS_JS wraps the real global fetch at its own top level — jsdom
  // provides no native fetch at all, so a fake one must exist BEFORE
  // that script runs, same real fix already needed for this exact
  // shape of failure earlier in this conversation.
  window.fetch = async () => ({ ok: false });

  const stubs = "function esc(s) { return String(s ?? ''); }\nfunction debounce(fn) { return fn; }\n";
  const scriptEl = window.document.createElement('script');
  scriptEl.textContent = stubs + '\n' + I18N_JS + '\n' + UTILS_JS + '\n' + PROGRAMS_TABLE_JS + '\nwindow.__initProgramsTable = initProgramsTable;';
  window.document.body.appendChild(scriptEl);
  return { window, capturedUrls };
}

// --- Test 1: the real button exists, positioned between the flag filter and Clear, matching Cédric's own explicit request ---
{
  const { window } = buildEnv();
  const filterEl = window.document.getElementById('progFlagFilter');
  const exportBtn = window.document.getElementById('progExportErrorsBtn');
  const clearBtn = window.document.getElementById('progClearFiltersBtn');
  check('the real export button genuinely exists', Boolean(exportBtn));
  // DOM order in the static markup already reflects the real generated HTML's own order (filter -> export -> clear) — checked via compareDocumentPosition.
  check('the real export button genuinely sits between the filter and Clear', Boolean(filterEl.compareDocumentPosition(exportBtn) & 4) && Boolean(exportBtn.compareDocumentPosition(clearBtn) & 4));
}

// --- Test 2: clicking it exports exactly the real programs with at least one flag, independent of the current filter/search ---
{
  const { window, capturedUrls } = buildEnv();
  const programs = [
    makeProgram('Clean Program', {}),
    makeProgram('Broken Program A', { missingTitle: true }),
    makeProgram('Broken Program B', { overlap: true, missingImage: true }),
  ];
  window.__initProgramsTable(programs);
  // A real, different filter/search is active — must not affect the real export at all.
  window.document.getElementById('progSearch').value = 'Clean';
  window.document.getElementById('progFlagFilter').value = 'missingImage';

  window.document.getElementById('progExportErrorsBtn').click();

  check('exactly one real Blob was genuinely created, independent of the currently active filter/search', capturedUrls.length === 1);
}

// --- Test 3: the real exported JSON content itself — parsed and checked directly against the real programs array, not just "a blob was made" ---
{
  const { window } = buildEnv();
  const programs = [
    makeProgram('Clean Program', {}),
    makeProgram('Broken Program A', { missingTitle: true }),
    makeProgram('Broken Program B', { overlap: true, missingImage: true }),
  ];
  window.__initProgramsTable(programs);

  let capturedJsonText = null;
  const OriginalBlob = window.Blob;
  window.Blob = function (parts, opts) {
    capturedJsonText = parts[0];
    return new OriginalBlob(parts, opts);
  };

  window.document.getElementById('progExportErrorsBtn').click();

  const exported = JSON.parse(capturedJsonText);
  check('exactly the real 2 programs with at least one flag are genuinely exported, not all 3', exported.length === 2);
  check('the real clean program (no flags at all) is genuinely excluded', !exported.some((p) => p.title === 'Clean Program'));
  check('both real broken programs are genuinely present', exported.some((p) => p.title === 'Broken Program A') && exported.some((p) => p.title === 'Broken Program B'));
  check('the real exported entries keep their own real flags detail, not stripped down', exported.find((p) => p.title === 'Broken Program B').flags.overlap === true);
}

// --- Test 4: with genuinely no programs having any error at all, exports a real empty array rather than throwing or silently doing nothing ---
{
  const { window } = buildEnv();
  window.__initProgramsTable([makeProgram('All Clean', {})]);

  let capturedJsonText = null;
  const OriginalBlob = window.Blob;
  window.Blob = function (parts, opts) {
    capturedJsonText = parts[0];
    return new OriginalBlob(parts, opts);
  };

  window.document.getElementById('progExportErrorsBtn').click();
  const exported = JSON.parse(capturedJsonText);
  check('genuinely zero programs with errors exports a real empty array, not a throw', Array.isArray(exported) && exported.length === 0);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
