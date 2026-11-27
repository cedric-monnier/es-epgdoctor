// Source du module client programs-table.js (assemblé par scripts/generate-frontend-modules.mjs).
// Écrit en JS naturel dans un gabarit : pas de guillemet inversé ni de ${ ici ;
// l'échappement final est fait par JSON.stringify dans le générateur.
// ---------------------------------------------------------------------
// programs-table.js (client) — Programmes filter + pagination.
// ---------------------------------------------------------------------
export const file = "programs-table.js";
export const exportName = "PROGRAMS_TABLE_JS";
export const header =
  '// programs-table.js (client) — Programmes: per-row drill-down with\n' +
  '// the same flags doctor.js used for the Constats aggregates, so the\n' +
  '// two views can never disagree.\n' +
  '//\n' +
  '// Generated via scripts/generate-frontend-modules.mjs.';

export const source = `
let progAll = [];
let progPage = 1;
let progPageSize = 10;

const FLAG_LABEL = {
  missingImage: t('programs_filter_no_image'),
  missingCategory: t('programs_filter_no_category'),
  missingDescription: t('programs_filter_no_description'),
  missingTitle: t('programs_filter_missing_title'),
  missingTime: t('programs_filter_incomplete_time'),
  invalidRange: t('programs_filter_invalid_range'),
  zeroDuration: t('programs_filter_zero_duration'),
  durationMismatch: t('programs_filter_duration_mismatch'),
  overlap: t('programs_filter_overlap'),
  unresolvableId: t('programs_filter_unresolvable_id'),
};

function hasAnyFlag(p) {
  return Object.values(p.flags).some(Boolean);
}

function initProgramsTable(programs) {
  progAll = programs;
  progPage = 1;
  progPageSize = Number($('progPageSize').value) || 10;

  $('progSearch').addEventListener('input', debounce(() => { progPage = 1; renderProgramsTable(); }, 200));
  $('progFlagFilter').addEventListener('change', () => { progPage = 1; renderProgramsTable(); });
  // Cédric, 2026-09-04: "il serait bien de pouvoir exporter en JSON
  // la liste des programmes qui ont au moins une erreur." Deliberately
  // filters progAll directly (hasAnyFlag, the exact same real check
  // the "any" filter option already uses just above) rather than
  // whatever's currently filtered/searched on screen — an export
  // button next to a filter reads as "export what I'm looking at",
  // but Cédric's own request was specifically about every real
  // program with an error, independent of whatever filter happens to
  // be active at the moment of the click.
  $('progExportErrorsBtn').addEventListener('click', () => {
    const errorPrograms = progAll.filter(hasAnyFlag);
    const json = JSON.stringify(errorPrograms, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'programmes-erreurs-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
  $('progClearFiltersBtn').addEventListener('click', () => {
    $('progSearch').value = '';
    $('progFlagFilter').value = '';
    progPage = 1;
    renderProgramsTable();
  });
  $('progPageSize').addEventListener('change', () => {
    progPageSize = Number($('progPageSize').value) || 10;
    progPage = 1;
    renderProgramsTable();
  });

  renderProgramsTable();
}

function renderProgramsTable() {
  const search = $('progSearch').value.trim().toLowerCase();
  const flag = $('progFlagFilter').value;

  const filtered = progAll.filter((p) => {
    if (flag === 'any' && !hasAnyFlag(p)) return false;
    if (flag && flag !== 'any' && !p.flags[flag]) return false;
    if (search && !(p.title || '').toLowerCase().includes(search)) return false;
    return true;
  });

  $('progResultLine').textContent = filtered.length === progAll.length
    ? filtered.length + ' ' + (filtered.length > 1 ? t('dna_programmes_plural') : t('dna_programmes_singular'))
    : filtered.length + ' ' + t('programs_result_of') + ' ' + progAll.length + ' ' + t('dna_programmes_plural');

  const list = $('progList');
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">' + esc(t('programs_no_match')) + '</div>';
    $('progPagination').innerHTML = '';
    $('progPaginationTop').innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / progPageSize));
  if (progPage > totalPages) progPage = totalPages;
  const start = (progPage - 1) * progPageSize;
  const pageItems = filtered.slice(start, start + progPageSize);

  renderProgramsPagination(totalPages);

  list.innerHTML = pageItems.map((p) => {
    const tags = Object.keys(p.flags)
      .filter((k) => p.flags[k])
      .map((k) => '<span class="tag">' + FLAG_LABEL[k] + '</span>')
      .join('');
    const when = p.start ? esc(tzDateTimeLabel(p.start)) : '\u2014';
    const cat = p.category && p.category.length ? esc(p.category.join(', ')) : '\u2014';
    const title = p.title || t('tl_untitled');
    // 1.10.92 : comme partout ailleurs (DNA, frise, vue semaine) : vignette dans la ligne, clic = d\u00e9tail (m\u00eame panneau que la frise).
    const thumb = p.image_url
      ? '<img class="repeated-thumb" src="' + esc(p.image_url) + '" loading="lazy" onerror="this.outerHTML=\\'<div class=&quot;repeated-thumb repeated-thumb-empty&quot;></div>\\'">'
      : '<div class="repeated-thumb repeated-thumb-empty"></div>';
    const startMs = Date.parse(p.start);
    const endMs = Date.parse(p.end);
    const range = (p.start ? esc(tzDateTimeLabel(p.start)) : '\u2014') + (p.end ? ' \u2192 ' + esc(tzDateTimeLabel(p.end)) : '');
    const durMin = (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) ? Math.round((endMs - startMs) / 60000) : null;
    let detail = '<div class="tl-details-img">' + (p.image_url ? '<img src="' + esc(p.image_url) + '" onerror="this.style.visibility=\\'hidden\\'">' : '') + '</div>';
    detail += '<div class="tl-details-body">';
    detail += '<div class="tl-details-title">' + esc(title) + '</div>';
    if (p.subtitle) detail += '<div class="tl-details-subtitle">' + esc(p.subtitle) + '</div>';
    detail += '<div class="tl-details-meta">' + range + (durMin != null ? ' \u00b7 ' + durMin + ' min' : '') + ' \u00b7 ' + esc(t('tl_genre_label')) + cat + '</div>';
    if (p.description) detail += '<div class="tl-details-desc">' + esc(p.description) + '</div>';
    if (tags) detail += '<div class="prog-detail-flags">' + tags + '</div>';
    detail += '</div>';
    return (
      '<div class="prog-row repeated-item">' +
      '<button type="button" class="repeated-row" onclick="toggleRepeatedItem(this)">' +
      thumb +
      '<span class="prog-row-main">' +
      '<span class="prog-title">' + esc(title) + tags + '</span>' +
      '<span class="prog-meta">' + when + ' \u00b7 ' + esc(t('programs_category_label')) + ' ' + cat + '</span>' +
      '</span>' +
      '<span class="repeated-chevron">\u2304</span>' +
      '</button>' +
      '<div class="tl-details repeated-details hidden">' + detail + '</div>' +
      '</div>'
    );
  }).join('');
}

function renderProgramsPagination(totalPages) {
  const html = totalPages <= 1 ? '' : (
    '<button ' + (progPage <= 1 ? 'disabled' : '') + ' onclick="goToProgPage(' + (progPage - 1) + ')">' + esc(t('pagination_prev')) + '</button>' +
    '<span>' + esc(t('pagination_page_of_prefix')) + ' ' + progPage + ' ' + esc(t('pagination_page_of_mid')) + ' ' + totalPages + '</span>' +
    '<button ' + (progPage >= totalPages ? 'disabled' : '') + ' onclick="goToProgPage(' + (progPage + 1) + ')">' + esc(t('pagination_next')) + '</button>'
  );
  $('progPagination').innerHTML = html;
  $('progPaginationTop').innerHTML = html;
}

window.goToProgPage = function (n) {
  progPage = n;
  renderProgramsTable();
};
`;
