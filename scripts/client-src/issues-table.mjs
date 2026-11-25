// Source du module client issues-table.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// issues-table.js (client) — Constats filter + pagination.
// ---------------------------------------------------------------------
export const file = "issues-table.js";
export const exportName = "ISSUES_TABLE_JS";
export const header =
  '// issues-table.js (client) — Constats: search + severity filter +\n' +
  '// pagination, same shell as admin.html\'s request-log tables.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
let issuesAll = [];
let issuesPage = 1;
let issuesPageSize = 10;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const SEVERITY_LABEL = { error: t('severity_error'), warning: t('severity_warning'), info: t('severity_info') };


// 1.10.69 — Export Excel (.xlsx) des constats. Fichier xlsx réel construit côté navigateur (zip sans compression), aucune dépendance.
let XLSX_CRC_TABLE = null;
function xlsxCrc32(bytes) {
  if (!XLSX_CRC_TABLE) {
    XLSX_CRC_TABLE = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); XLSX_CRC_TABLE[n] = c >>> 0; }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = XLSX_CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function xlsxZip(files) {
  const enc = new TextEncoder();
  const parts = []; const central = []; let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name); const data = enc.encode(f.content); const crc = xlsxCrc32(data);
    const local = new Uint8Array([0x50, 0x4B, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    parts.push(local, name, data);
    central.push(new Uint8Array([0x50, 0x4B, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += local.length + name.length + data.length;
  }
  let cdSize = 0; for (const c of central) cdSize += c.length;
  const end = new Uint8Array([0x50, 0x4B, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xlsxEsc(v) {
  let out = '';
  const str = String(v == null ? '' : v);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) continue;
    const ch = str[i];
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch;
  }
  return out;
}
function xlsxColName(i) { return String.fromCharCode(65 + i); }
// rows : tableau de tableaux (1ère ligne = en-tête) ; widths : largeur de chaque colonne.
function buildXlsxBlob(sheetName, rows, widths) {
  const lastCol = xlsxColName(rows[0].length - 1);
  let sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>';
  widths.forEach((w, i) => { sheet += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; });
  sheet += '</cols><sheetData>';
  rows.forEach((r, ri) => {
    sheet += '<row r="' + (ri + 1) + '">';
    r.forEach((v, ci) => { sheet += '<c r="' + xlsxColName(ci) + (ri + 1) + '" t="inlineStr"' + (ri === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xlsxEsc(v) + '</t></is></c>'; });
    sheet += '</row>';
  });
  sheet += '</sheetData><autoFilter ref="A1:' + lastCol + rows.length + '"/></worksheet>';
  const files = [
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + xlsxEsc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', content: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', content: sheet },
  ];
  return xlsxZip(files);
}
function findingsRows() {
  const rows = [[t('xlsx_col_severity'), t('xlsx_col_code'), t('xlsx_col_message'), t('xlsx_col_program'), t('xlsx_col_program_index'), t('xlsx_col_action')]];
  for (const i of issuesAll) {
    rows.push([
      SEVERITY_LABEL[i.severity] || i.severity,
      i.code,
      typeof issueMessage === 'function' ? issueMessage(i) : i.message,
      i.program_title || '',
      i.program_index != null ? i.program_index + 1 : '',
      typeof issueAction === 'function' ? (issueAction(i) || '') : (i.action || ''),
    ]);
  }
  return rows;
}
function exportFindingsXlsx() {
  const blob = buildXlsxBlob(t('detailed_findings_title').slice(0, 31), findingsRows(), [12, 26, 90, 40, 12, 60]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'constats-' + new Date().toISOString().slice(0, 10) + '.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function initIssuesTable(issues) {
  issuesAll = issues.slice().sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  issuesPage = 1;
  issuesPageSize = Number($('issuesPageSize').value) || 10;

  $('issuesSearch').addEventListener('input', debounce(() => { issuesPage = 1; renderIssuesTable(); }, 200));
  $('issuesSeverityFilter').addEventListener('change', () => { issuesPage = 1; renderIssuesTable(); });
  $('issuesExportBtn').addEventListener('click', exportFindingsXlsx);
  $('issuesClearFiltersBtn').addEventListener('click', () => {
    $('issuesSearch').value = '';
    $('issuesSeverityFilter').value = '';
    issuesPage = 1;
    renderIssuesTable();
  });
  $('issuesPageSize').addEventListener('change', () => {
    issuesPageSize = Number($('issuesPageSize').value) || 10;
    issuesPage = 1;
    renderIssuesTable();
  });

  renderIssuesTable();
}

function renderIssuesTable() {
  const search = $('issuesSearch').value.trim().toLowerCase();
  const severity = $('issuesSeverityFilter').value;

  const filtered = issuesAll.filter((issue) => {
    if (severity && issue.severity !== severity) return false;
    if (search) {
      const haystack = (issue.message + ' ' + (typeof issueMessage === 'function' ? issueMessage(issue) : '') + ' ' + issue.code).toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  $('issuesResultLine').textContent = filtered.length === issuesAll.length
    ? filtered.length + ' ' + (filtered.length > 1 ? t('issues_word_plural') : t('issues_word_singular'))
    : filtered.length + ' ' + t('programs_result_of') + ' ' + issuesAll.length + ' ' + t('issues_word_plural');

  const list = $('issuesList');
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">' + esc(t('issues_no_match')) + '</div>';
    $('issuesPagination').innerHTML = '';
    $('issuesPaginationTop').innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / issuesPageSize));
  if (issuesPage > totalPages) issuesPage = totalPages;
  const start = (issuesPage - 1) * issuesPageSize;
  const pageItems = filtered.slice(start, start + issuesPageSize);

  renderIssuesPagination(totalPages);

  list.innerHTML = pageItems.map((issue) => (
    '<div class="issue">' +
    '<span class="badge badge-' + issue.severity + '" title="' + SEVERITY_LABEL[issue.severity] + '">' + issue.severity + '</span>' +
    '<div>' + esc(typeof issueMessage === 'function' ? issueMessage(issue) : issue.message) + '<span class="code">' + esc(issue.code) + '</span></div>' +
    '</div>'
  )).join('');
}

function renderIssuesPagination(totalPages) {
  const html = totalPages <= 1 ? '' : (
    '<button ' + (issuesPage <= 1 ? 'disabled' : '') + ' onclick="goToIssuesPage(' + (issuesPage - 1) + ')">' + esc(t('pagination_prev')) + '</button>' +
    '<span>' + esc(t('pagination_page_of_prefix')) + ' ' + issuesPage + ' ' + esc(t('pagination_page_of_mid')) + ' ' + totalPages + '</span>' +
    '<button ' + (issuesPage >= totalPages ? 'disabled' : '') + ' onclick="goToIssuesPage(' + (issuesPage + 1) + ')">' + esc(t('pagination_next')) + '</button>'
  );
  $('issuesPagination').innerHTML = html;
  $('issuesPaginationTop').innerHTML = html;
}

window.goToIssuesPage = function (n) {
  issuesPage = n;
  renderIssuesTable();
};
`;
