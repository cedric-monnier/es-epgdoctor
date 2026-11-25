// stream-charts.js — small dependency-free SVG chart builders for the
// Stream tab (bitrate, buffer level, short-term loudness, history
// sparklines). Pure functions returning markup strings so they can be
// tested without a browser. Colors come from the app's CSS variables
// so both themes work.
//
// Template literal rules apply: no backticks, no dollar-brace.
export const STREAM_CHARTS_JS = `
function scEsc(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function scClock(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return (h > 0 ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0');
}

// Round "nice" axis maximum so ticks land on friendly values.
function scNiceMax(v) {
  if (!(v > 0)) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * exp;
}

// Generic time-series chart.
// opts: { width, height, xMax (s), yMin, yMax, yTicks, fmtY(v), series:[{points:[[x,y]], color, step, area, width}],
//         bands:[{y1,y2,color}], zones:[{x1,x2,color}], markers:[{x,color,label}], ariaLabel }
function scChart(opts) {
  const W = opts.width || 640;
  const H = opts.height || 180;
  const padL = 40, padR = 10, padT = 10, padB = 22;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const xMax = opts.xMax > 0 ? opts.xMax : 1;
  const yMin = opts.yMin == null ? 0 : opts.yMin;
  const yMax = opts.yMax > yMin ? opts.yMax : yMin + 1;
  const fmtY = opts.fmtY || ((v) => String(v));
  const X = (x) => padL + (Math.min(Math.max(x, 0), xMax) / xMax) * iw;
  const Y = (y) => padT + ih - ((Math.min(Math.max(y, yMin), yMax) - yMin) / (yMax - yMin)) * ih;
  let svg = '<svg class="sc-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + scEsc(opts.ariaLabel || '') + '" preserveAspectRatio="xMidYMid meet">';
  const ticks = opts.yTicks || 4;
  for (let i = 0; i <= ticks; i++) {
    const v = yMin + ((yMax - yMin) * i) / ticks;
    const y = Y(v);
    svg += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" class="sc-grid"/>';
    svg += '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1) + '" class="sc-axis" text-anchor="end">' + scEsc(fmtY(v)) + '</text>';
  }
  for (const b of (opts.bands || [])) {
    const y1 = Y(b.y2), y2 = Y(b.y1);
    svg += '<rect x="' + padL + '" y="' + y1.toFixed(1) + '" width="' + iw + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + b.color + '" opacity="0.14"/>';
  }
  for (const z of (opts.zones || [])) {
    const x1 = X(z.x1), x2 = X(z.x2);
    svg += '<rect x="' + x1.toFixed(1) + '" y="' + padT + '" width="' + Math.max(2, x2 - x1).toFixed(1) + '" height="' + ih + '" fill="' + z.color + '" opacity="0.22"/>';
  }
  for (const s of opts.series || []) {
    const pts = s.points || [];
    if (!pts.length) continue;
    let d = '';
    for (let i = 0; i < pts.length; i++) {
      const x = X(pts[i][0]).toFixed(1), y = Y(pts[i][1]).toFixed(1);
      if (i === 0) d += 'M' + x + ' ' + y;
      else d += s.step ? 'H' + x + 'V' + y : 'L' + x + ' ' + y;
    }
    if (s.area) {
      const first = X(pts[0][0]).toFixed(1), last = X(pts[pts.length - 1][0]).toFixed(1);
      svg += '<path d="' + d + 'L' + last + ' ' + Y(yMin).toFixed(1) + 'L' + first + ' ' + Y(yMin).toFixed(1) + 'Z" fill="' + s.color + '" opacity="0.15"/>';
    }
    svg += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="' + (s.width || 1.8) + '" stroke-linejoin="round"' + (s.dashed ? ' stroke-dasharray="5 4"' : '') + '/>';
  }
  for (const m of (opts.markers || [])) {
    const x = X(m.x).toFixed(1);
    svg += '<line x1="' + x + '" x2="' + x + '" y1="' + padT + '" y2="' + (padT + ih) + '" stroke="' + m.color + '" stroke-width="1" stroke-dasharray="2 3" opacity="0.8"/>';
    svg += '<circle cx="' + x + '" cy="' + (padT + 5) + '" r="3.5" fill="' + m.color + '"><title>' + scEsc(m.label || '') + '</title></circle>';
  }
  svg += '<text x="' + padL + '" y="' + (H - 6) + '" class="sc-axis">0:00</text>';
  svg += '<text x="' + (padL + iw / 2) + '" y="' + (H - 6) + '" class="sc-axis" text-anchor="middle">' + scClock(xMax / 2) + '</text>';
  svg += '<text x="' + (W - padR) + '" y="' + (H - 6) + '" class="sc-axis" text-anchor="end">' + scClock(xMax) + '</text>';
  return svg + '</svg>';
}

// Tiny trend line for history tiles. Returns '' under 2 usable points.
function scSparkline(values, color) {
  const v = (values || []).filter((x) => typeof x === 'number' && isFinite(x));
  if (v.length < 2) return '';
  const W = 120, H = 28;
  let lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
  if (hi === lo) { hi = lo + 1; }
  let d = '';
  for (let i = 0; i < v.length; i++) {
    const x = (i / (v.length - 1)) * (W - 4) + 2;
    const y = H - 3 - ((v[i] - lo) / (hi - lo)) * (H - 6);
    d += (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
  }
  return '<svg class="sc-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><path d="' + d + '" fill="none" stroke="' + (color || 'var(--blue)') + '" stroke-width="1.6" stroke-linejoin="round"/></svg>';
}

// Horizontal level bars (per audio channel). levels: [{name, db}]
function scChannelBars(levels, floorDb) {
  const floor = floorDb == null ? -60 : floorDb;
  let html = '<div class="sc-bars">';
  for (const l of levels) {
    const pct = l.db == null ? 0 : Math.max(0, Math.min(100, ((l.db - floor) / (0 - floor)) * 100));
    html += '<div class="sc-bar-row"><span class="sc-bar-name">' + scEsc(l.name) + '</span><span class="sc-bar-track"><span class="sc-bar-fill" style="width:' + pct.toFixed(0) + '%"></span></span><span class="sc-bar-val">' + (l.db == null ? '—' : scEsc(l.label || String(Math.round(l.db)))) + '</span></div>';
  }
  return html + '</div>';
}

// Loudness range (EBU Tech 3342 style): spread between the 10th and
// 95th percentile of gated short-term values. Needs enough samples.
function scLoudnessRange(shortTermValues) {
  const v = (shortTermValues || []).filter((x) => typeof x === 'number' && isFinite(x) && x > -70).sort((a, b) => a - b);
  if (v.length < 20) return null;
  const abs = v.filter((x) => x > -70);
  const mean = 10 * Math.log10(abs.reduce((a, x) => a + Math.pow(10, x / 10), 0) / abs.length);
  const gated = abs.filter((x) => x > mean - 20);
  if (gated.length < 10) return null;
  const pick = (p) => gated[Math.min(gated.length - 1, Math.max(0, Math.round((gated.length - 1) * p)))];
  return pick(0.95) - pick(0.10);
}
`;
