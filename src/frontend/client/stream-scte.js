// stream-scte.js — SCTE-35 marker monitor for the Stream tab player
// (1.9.105, phase 3). Turns what the player downloads into a list of
// ad-break markers with a wall-clock time:
//   - MPEG-TS segments: decoded with the shared SCTE-35/MPEG-TS decoder
//     (stream-ts-decoder.js); the event time is the segment's
//     EXT-X-PROGRAM-DATE-TIME plus the offset between the marker PTS and
//     the segment's first video PTS.
//   - Playlist tags: EXT-X-DATERANGE (SCTE35-OUT/IN, with START-DATE),
//     EXT-X-CUE-OUT / EXT-X-CUE-IN.
// Markers whose time could not be anchored precisely carry approx:true.
// Pure functions, no DOM.
//
// Template literal rules apply: no backticks, no dollar-brace.
export const STREAM_SCTE_JS = `
const STSC_OUT_TYPES = [0x22, 0x30, 0x32, 0x34, 0x36, 0x44, 0x46];
const STSC_IN_TYPES = [0x23, 0x31, 0x33, 0x35, 0x37, 0x45, 0x47];
const STSC_DEDUPE_MS = 3000;
const STSC_PTS_WRAP_S = 8589934592 / 90000;
const STSC_MAX_OFFSET_S = 60;
const STSC_MAX_MARKERS = 100;

function stscParseDate(s) {
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

function stscAttr(line, name) {
  const m = line.match(new RegExp('(?:^|[,:])' + name + '=(?:"([^"]*)"|([^,]*))'));
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
}

function stscYesNo(v) { return v ? 'oui' : 'non'; }
function stscSecText(v) { return v == null ? '' : (Math.round(v * 10) / 10) + ' s'; }

// Hex (with or without 0x) or base64 text -> bytes. null when unreadable.
function stscBytesFromText(text) {
  let t = String(text || '').replace(/\\s+/g, '');
  if (!t) return null;
  if (/^(0x)?[0-9a-fA-F]+$/.test(t)) {
    t = t.replace(/^0x/i, '');
    if (t.length % 2) return null;
    const out = new Uint8Array(t.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(t.substr(i * 2, 2), 16);
    return out;
  }
  try {
    const bin = atob(t.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

// Parsed splice_info_section -> { summary, fields:[[label, value]], kind, duration_s, event_id }.
// kind is 'out' | 'in' | null (null: not a break boundary, e.g. splice_null).
function stscDescribe(sec) {
  const fields = [];
  const res = { summary: '', fields: fields, kind: null, duration_s: null, event_id: null };
  if (!sec || !sec.command) return res;
  const c = sec.command;
  const parts = [];
  fields.push(['Commande', c.label + ' (0x' + c.type.toString(16) + ')']);
  if (c.type === 0x05) {
    parts.push('splice_insert');
    if (c.eventCancelIndicator) { parts.push('annulation'); fields.push(['Annulation', 'oui']); }
    if (c.spliceEventId != null) { res.event_id = String(c.spliceEventId); fields.push(['splice_event_id', String(c.spliceEventId)]); }
    if (c.outOfNetworkIndicator != null) {
      res.kind = c.outOfNetworkIndicator ? 'out' : 'in';
      parts.push((c.outOfNetworkIndicator ? 'OUT' : 'IN') + (c.spliceEventId != null ? ' #' + c.spliceEventId : ''));
      fields.push(['out_of_network', stscYesNo(c.outOfNetworkIndicator)]);
    }
    if (c.spliceImmediateFlag != null) fields.push(['splice_immediate', stscYesNo(c.spliceImmediateFlag)]);
    if (c.spliceTime && c.spliceTime.ptsSeconds != null) fields.push(['pts_time', c.spliceTime.ptsSeconds.toFixed(3) + ' s']);
    if (c.breakDuration) {
      res.duration_s = c.breakDuration.seconds;
      parts.push(stscSecText(c.breakDuration.seconds));
      fields.push(['break_duration', stscSecText(c.breakDuration.seconds)]);
      fields.push(['auto_return', stscYesNo(c.breakDuration.autoReturn)]);
      if (c.breakDuration.autoReturn) parts.push('auto-return');
    }
    if (c.uniqueProgramId != null) fields.push(['unique_program_id', String(c.uniqueProgramId)]);
    if (c.availNum != null) fields.push(['avail', c.availNum + ' / ' + c.availsExpected]);
  } else if (c.type === 0x06) {
    parts.push('time_signal');
    if (c.spliceTime && c.spliceTime.ptsSeconds != null) fields.push(['pts_time', c.spliceTime.ptsSeconds.toFixed(3) + ' s']);
  } else {
    parts.push(c.label);
  }
  for (const d of sec.descriptors || []) {
    if (d.segmentationTypeId == null) { fields.push(['Descripteur', d.label]); continue; }
    if (d.eventCancelIndicator) continue;
    if (STSC_OUT_TYPES.indexOf(d.segmentationTypeId) >= 0) { if (!res.kind) res.kind = 'out'; }
    else if (STSC_IN_TYPES.indexOf(d.segmentationTypeId) >= 0) { if (!res.kind) res.kind = 'in'; }
    if (d.segmentationDurationSeconds != null && res.duration_s == null) res.duration_s = d.segmentationDurationSeconds;
    if (d.segmentationEventId != null && res.event_id == null) res.event_id = String(d.segmentationEventId);
    parts.push((d.segmentationTypeLabel || '') + ' (0x' + d.segmentationTypeId.toString(16) + ')');
    fields.push(['segmentation_type', (d.segmentationTypeLabel || '') + ' (0x' + d.segmentationTypeId.toString(16) + ')']);
    fields.push(['segmentation_event_id', String(d.segmentationEventId)]);
    if (d.segmentationDurationSeconds != null) fields.push(['segmentation_duration', stscSecText(d.segmentationDurationSeconds)]);
    if (d.upidTypeLabel) fields.push(['UPID', d.upidTypeLabel + (d.upidText ? ' : ' + d.upidText : (d.upidHex ? ' : ' + d.upidHex : ''))]);
    if (d.segmentNum != null) fields.push(['segment', d.segmentNum + ' / ' + d.segmentsExpected]);
  }
  if (sec.ptsAdjustmentSeconds) fields.push(['pts_adjustment', sec.ptsAdjustmentSeconds.toFixed(3) + ' s']);
  fields.push(['CRC-32', sec.crcValid === false ? 'invalide' : 'valide']);
  if (sec.note) fields.push(['Note', sec.note]);
  res.summary = parts.join(' \\u00b7 ');
  return res;
}

function stscSafeDescribe(sec) {
  try { return stscDescribe(sec); } catch { return { summary: '', fields: [] }; }
}

// Text (hex or base64) -> { ok, section, desc } using the shared decoder.
function stscDecodeText(text) {
  const bytes = stscBytesFromText(text);
  if (!bytes) return { ok: false, error: 'format' };
  try {
    const section = parseSpliceInfoSection(bytes);
    if (!section) return { ok: false, error: 'section' };
    return { ok: true, section: section, desc: stscDescribe(section) };
  } catch { return { ok: false, error: 'section' }; } // one odd tag must never cost the whole playlist
}

// Reads a media playlist: segment URI -> program date time (ms), plus
// the markers announced by its tags. Segment URIs are resolved against
// the playlist URI, the same way the player requests them.
function stscParsePlaylist(text, playlistUri) {
  const pdtBySeg = {};
  const markers = [];
  let pdt = null;
  let nextDur = null;
  let pendingCueOut = null;
  const lines = String(text || '').split(/\\r?\\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      pdt = stscParseDate(line.slice('#EXT-X-PROGRAM-DATE-TIME:'.length));
    } else if (line.startsWith('#EXTINF:')) {
      nextDur = parseFloat(line.slice(8));
    } else if (line.startsWith('#EXT-X-CUE-OUT-CONT')) {
      // continuation of a break already announced: not a new marker
    } else if (line.startsWith('#EXT-OATCLS-SCTE35:') || line.startsWith('#EXT-X-OATCLS-SCTE35:')) {
      const val = line.slice(line.indexOf(':') + 1).trim();
      const dec = stscDecodeText(val);
      if (pdt != null && dec.ok && dec.desc.kind) {
        markers.push({
          at_ms: pdt, kind: dec.desc.kind, duration_s: dec.desc.duration_s, source: 'playlist', label: 'OATCLS',
          event_id: dec.desc.event_id, approx: false, summary: dec.desc.summary,
          fields: [['Tag', line.slice(1, line.indexOf(':'))]].concat(dec.desc.fields), raw: val.slice(0, 700),
        });
      }
    } else if (line.startsWith('#EXT-X-CUE-OUT')) {
      const m = line.match(/:(?:DURATION=)?([0-9.]+)/);
      pendingCueOut = { duration_s: m ? parseFloat(m[1]) : null, raw: line.slice(0, 300) };
    } else if (line.startsWith('#EXT-X-CUE-IN')) {
      if (pdt != null) markers.push({ at_ms: pdt, kind: 'in', duration_s: null, source: 'playlist', label: 'CUE-IN', event_id: null, approx: false, summary: 'CUE-IN', fields: [['Tag', 'EXT-X-CUE-IN']], raw: line.slice(0, 300) });
    } else if (line.startsWith('#EXT-X-DATERANGE:')) {
      const start = stscParseDate(stscAttr(line, 'START-DATE'));
      const out = stscAttr(line, 'SCTE35-OUT');
      const inn = stscAttr(line, 'SCTE35-IN');
      const dur = stscAttr(line, 'DURATION') || stscAttr(line, 'PLANNED-DURATION');
      if (start != null && (out !== null || inn !== null)) {
        const hex = out !== null ? out : inn;
        const dec = hex ? stscDecodeText(hex) : { ok: false };
        const drFields = [['Tag', 'EXT-X-DATERANGE'], ['ID', stscAttr(line, 'ID') || '']];
        const cls = stscAttr(line, 'CLASS');
        if (cls) drFields.push(['CLASS', cls]);
        drFields.push(['START-DATE', stscAttr(line, 'START-DATE') || '']);
        const endDate = stscAttr(line, 'END-DATE');
        if (endDate) drFields.push(['END-DATE', endDate]);
        if (dur != null) drFields.push([stscAttr(line, 'DURATION') ? 'DURATION' : 'PLANNED-DURATION', dur + ' s']);
        if (stscAttr(line, 'END-ON-NEXT')) drFields.push(['END-ON-NEXT', stscAttr(line, 'END-ON-NEXT')]);
        markers.push({
          at_ms: start, kind: out !== null ? 'out' : 'in',
          duration_s: dur != null ? parseFloat(dur) : (dec.ok ? dec.desc.duration_s : null),
          source: 'playlist', label: 'DATERANGE', event_id: stscAttr(line, 'ID'), approx: false,
          summary: dec.ok ? dec.desc.summary : 'DATERANGE ' + (out !== null ? 'SCTE35-OUT' : 'SCTE35-IN'),
          fields: drFields.concat(dec.ok ? dec.desc.fields : []), raw: line.slice(0, 900),
        });
      }
    } else if (line[0] !== '#') {
      let uri = line;
      try { uri = new URL(line, playlistUri).href; } catch { /* keep as is */ }
      if (pdt != null) pdtBySeg[uri] = pdt;
      if (pendingCueOut && pdt != null) {
        markers.push({ at_ms: pdt, kind: 'out', duration_s: pendingCueOut.duration_s, source: 'playlist', label: 'CUE-OUT', event_id: null, approx: false, summary: 'CUE-OUT' + (pendingCueOut.duration_s != null ? ' \u00b7 ' + stscSecText(pendingCueOut.duration_s) : ''), fields: [['Tag', 'EXT-X-CUE-OUT']], raw: pendingCueOut.raw });
      }
      pendingCueOut = null;
      if (pdt != null && nextDur != null) pdt = pdt + nextDur * 1000; // next segment starts after this one when it has no tag of its own
      nextDur = null;
    }
  }
  return { pdtBySeg: pdtBySeg, markers: markers };
}

function stscSegmentStartMs(pdtBySeg, uri, originalUri) {
  const cands = [uri, originalUri];
  for (const u of cands) {
    if (!u) continue;
    if (pdtBySeg[u] != null) return pdtBySeg[u];
    const noQuery = String(u).split('?')[0];
    if (pdtBySeg[noQuery] != null) return pdtBySeg[noQuery];
  }
  return null;
}

// analysis: result of analyzeTsSegment. ctx: { segStartMs|null, fetchedAtMs }.
function stscMarkersFromAnalysis(analysis, ctx) {
  const out = [];
  if (!analysis || !analysis.ok) return out;
  const video = analysis.tracks.find((tr) => tr.kind === 'video' && tr.firstPts != null);
  const firstPtsS = video ? video.firstPts : null;
  const lastPtsS = video && video.lastPts != null ? video.lastPts : null;
  const segLenS = firstPtsS != null && lastPtsS != null ? Math.max(0, lastPtsS - firstPtsS) : 0;
  const fallbackStart = ctx.segStartMs != null ? ctx.segStartMs : ctx.fetchedAtMs - segLenS * 1000;

  function place(ptsSeconds) {
    if (ptsSeconds == null || firstPtsS == null) return { ms: fallbackStart, approx: true };
    let diff = ptsSeconds - firstPtsS;
    if (diff < -1000) diff += STSC_PTS_WRAP_S;
    if (diff > STSC_PTS_WRAP_S - 1000) diff -= STSC_PTS_WRAP_S;
    if (diff < -STSC_MAX_OFFSET_S || diff > STSC_MAX_OFFSET_S) return { ms: fallbackStart, approx: true };
    return { ms: fallbackStart + diff * 1000, approx: ctx.segStartMs == null };
  }

  for (const track of analysis.tracks) {
    for (const ev of track.scteEvents || []) {
      const cmd = ev.command;
      if (!cmd || ev.crcValid === false || ev.encryptedPacket) continue;
      if (cmd.type === 0x05 && !cmd.eventCancelIndicator) {
        const where = place(cmd.spliceTime ? cmd.spliceTime.ptsSeconds : null);
        out.push({
          at_ms: where.ms, kind: cmd.outOfNetworkIndicator ? 'out' : 'in',
          duration_s: cmd.breakDuration ? cmd.breakDuration.seconds : null,
          source: 'ts', label: 'splice_insert', event_id: cmd.spliceEventId != null ? String(cmd.spliceEventId) : null,
          approx: where.approx || !cmd.spliceTime,
          summary: stscSafeDescribe(ev).summary, fields: stscSafeDescribe(ev).fields, raw: null,
        });
      } else if (cmd.type === 0x06) {
        for (const d of ev.descriptors || []) {
          if (d.eventCancelIndicator) continue;
          const kind = STSC_OUT_TYPES.indexOf(d.segmentationTypeId) >= 0 ? 'out' : (STSC_IN_TYPES.indexOf(d.segmentationTypeId) >= 0 ? 'in' : null);
          if (!kind) continue;
          const where = place(cmd.spliceTime ? cmd.spliceTime.ptsSeconds : null);
          out.push({
            at_ms: where.ms, kind: kind,
            duration_s: d.segmentationDurationSeconds != null ? d.segmentationDurationSeconds : null,
            source: 'ts', label: 'time_signal', event_id: d.segmentationEventId != null ? String(d.segmentationEventId) : null,
            approx: where.approx || !cmd.spliceTime,
            summary: stscSafeDescribe(ev).summary, fields: stscSafeDescribe(ev).fields, raw: null,
          });
        }
      }
    }
  }
  return out;
}

// Adds new markers to the list, skipping a marker that repeats one
// already known (same kind within a few seconds: sections are usually
// repeated over several segments). A precise duplicate replaces an
// approximate one. Returns the number actually added.
// A marker keeps one entry per place that announced it (TS section,
// OATCLS tag, CUE-OUT tag, DATERANGE...), so a break seen by several
// sources is shown once but remains fully documented.
function stscAddSource(target, m) {
  if (!target.srcs) target.srcs = [];
  if (target.srcs.some((x) => x.label === m.label && x.source === m.source)) return;
  target.srcs.push({ label: m.label, source: m.source, summary: m.summary || '', fields: m.fields || [], raw: m.raw || null });
}

function stscMerge(list, incoming) {
  let added = 0;
  for (const m of incoming) {
    const dup = list.find((x) => x.kind === m.kind && Math.abs(x.at_ms - m.at_ms) < STSC_DEDUPE_MS);
    if (dup) {
      if (dup.approx && !m.approx) { dup.at_ms = m.at_ms; dup.approx = false; }
      if (dup.duration_s == null && m.duration_s != null) dup.duration_s = m.duration_s;
      stscAddSource(dup, m);
      continue;
    }
    if (list.length >= STSC_MAX_MARKERS) continue;
    m.srcs = [];
    stscAddSource(m, m);
    list.push(m);
    added++;
  }
  list.sort((a, b) => a.at_ms - b.at_ms);
  return added;
}

function stscToPayload(list) {
  return list.slice(0, STSC_MAX_MARKERS).map((m) => ({
    at: new Date(m.at_ms).toISOString(), kind: m.kind, duration_s: m.duration_s,
    source: m.source, label: m.label, event_id: m.event_id, approx: !!m.approx,
  }));
}
`;
