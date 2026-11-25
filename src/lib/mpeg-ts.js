// lib/mpeg-ts.js — minimal real MPEG-TS (.ts) segment demuxer.
// Cédric, 2026-09-15: "playlist + vérification réelle des segments
// (codecs/durée réels vs déclarés)" — this file answers exactly that
// pair of questions, real binary parsing against ITU-T H.222.0 /
// ISO 13818-1, not a full demuxer: PAT → PMT for real stream_type
// (codec) identification, and PES header PTS extraction for real
// segment duration (first PTS to last PTS, per PID — the same real
// metric hls-analyzer's own "Duration difference (declared vs real)"
// reports). Frame-type (I/P/B) sequence parsing is deliberately out
// of scope here — Cédric asked for codecs and duration, not a frame
// map; that would need walking H.264/H.265 NAL units inside the
// reassembled elementary stream, a real separate undertaking with no
// concrete ask behind it yet.

import { parseSpliceInfoSection } from './scte35.js';

const TS_PACKET_SIZE = 188;
const SYNC_BYTE = 0x47;
const PTS_TIMESCALE = 90000; // HLS/MPEG-TS timestamps are always 90kHz, not a per-stream timescale like fMP4's

// ISO/IEC 13818-1 Table 2-34 — the stream_type values genuinely worth
// naming for a recommendation/inspector tool; anything else is
// reported as its own raw hex value rather than guessed at.
const STREAM_TYPE_MAP = {
  0x01: { kind: 'video', codec: 'MPEG-1 Video' },
  0x02: { kind: 'video', codec: 'MPEG-2 Video' },
  0x03: { kind: 'audio', codec: 'MPEG-1 Audio' },
  0x04: { kind: 'audio', codec: 'MPEG-2 Audio' },
  0x0f: { kind: 'audio', codec: 'AAC (ADTS)' },
  0x11: { kind: 'audio', codec: 'AAC (LATM)' },
  0x1b: { kind: 'video', codec: 'H.264/AVC' },
  0x24: { kind: 'video', codec: 'H.265/HEVC' },
  0x81: { kind: 'audio', codec: 'AC-3' },
  0x87: { kind: 'audio', codec: 'E-AC-3' },
  // Cédric, 2026-09-17, real production evidence (a real playout
  // stream's own PMT genuinely carries this on every real variant):
  // ANSI/SCTE 35 splice-info sections (ad-insertion cue markers) are
  // conventionally registered as stream_type 0x86 — a completely
  // normal, expected component of a real professional playout
  // stream, not a real codec at all. kind:'data' (not 'video'/
  // 'audio'/'unknown') so it's never flagged by the real
  // UNKNOWN_CODEC recommendation check (lib/stream-analyzer.js) and
  // renders as its own genuinely distinct, clearly-labeled row
  // rather than an alarming "codec non reconnu".
  0x86: { kind: 'data', codec: 'SCTE-35 (marqueurs de coupure pub)' },
};

/** Splits a raw segment buffer into individual 188-byte TS packets,
 * skipping any leading junk bytes before the first real sync byte
 * (some CDNs/origins prepend a few stray bytes) rather than assuming
 * byte 0 is always the start. Stops cleanly at the last full packet —
 * a truncated trailing partial packet (a segment cut off mid-fetch,
 * or simply not an exact multiple of 188 bytes) is silently dropped
 * rather than thrown on, since a Range-limited fetch (see
 * fetchSegmentSample, lib/stream-analyzer.js) deliberately doesn't
 * guarantee packet alignment at its tail. */
export function splitTsPackets(bytes) {
  let start = -1;
  for (let i = 0; i + TS_PACKET_SIZE <= bytes.length; i++) {
    if (bytes[i] === SYNC_BYTE) { start = i; break; }
  }
  if (start === -1) return [];
  const packets = [];
  for (let i = start; i + TS_PACKET_SIZE <= bytes.length; i += TS_PACKET_SIZE) {
    if (bytes[i] !== SYNC_BYTE) break; // lost sync — stop rather than misparse garbage as packets
    packets.push(bytes.subarray(i, i + TS_PACKET_SIZE));
  }
  return packets;
}

/** Parses one packet's 4-byte TS header and returns its real payload
 * (header + any adaptation field already stripped) alongside the
 * fields the rest of this module needs: which PID it belongs to,
 * and whether it starts a new PES/section (payload_unit_start_indicator). */
function parseTsHeader(packet) {
  const pid = ((packet[1] & 0x1f) << 8) | packet[2];
  const pusi = (packet[1] & 0x40) !== 0;
  const adaptationFieldControl = (packet[3] & 0x30) >> 4;
  let offset = 4;
  if (adaptationFieldControl === 2 || adaptationFieldControl === 3) {
    const adaptationFieldLength = packet[4];
    offset = 5 + adaptationFieldLength;
  }
  const hasPayload = adaptationFieldControl === 1 || adaptationFieldControl === 3;
  return { pid, pusi, payload: hasPayload && offset < packet.length ? packet.subarray(offset) : null };
}

/** Parses a PAT section payload (PID 0x0000) — real program_number →
 * PMT PID mapping. `payload` is the packet's payload as returned by
 * parseTsHeader; a PAT's own first byte (pointer_field, present
 * because PAT packets always have PUSI=1) is skipped here. */
export function parsePat(payload) {
  const pointerField = payload[0];
  const section = payload.subarray(1 + pointerField);
  const sectionLength = ((section[1] & 0x0f) << 8) | section[2];
  const programs = [];
  // Fixed section header is 8 bytes (table_id..last_section_number);
  // section_length counts everything AFTER itself, including the
  // 4-byte CRC at the end — the real program loop is what's left
  // once both of those are excluded.
  const loopEnd = 3 + sectionLength - 4;
  for (let i = 8; i + 4 <= loopEnd; i += 4) {
    const programNumber = (section[i] << 8) | section[i + 1];
    const pid = ((section[i + 2] & 0x1f) << 8) | section[i + 3];
    if (programNumber !== 0) programs.push({ programNumber, pmtPid: pid }); // program_number 0 = network PID, not a real program
  }
  return { programs };
}

/** Parses a PMT section payload — the real per-elementary-stream
 * stream_type (codec identification) and PID list for one program. */
export function parsePmt(payload) {
  const pointerField = payload[0];
  const section = payload.subarray(1 + pointerField);
  const sectionLength = ((section[1] & 0x0f) << 8) | section[2];
  const pcrPid = ((section[8] & 0x1f) << 8) | section[9];
  const programInfoLength = ((section[10] & 0x0f) << 8) | section[11];
  const loopEnd = 3 + sectionLength - 4;
  const streams = [];
  let i = 12 + programInfoLength;
  while (i + 5 <= loopEnd) {
    const streamType = section[i];
    const pid = ((section[i + 1] & 0x1f) << 8) | section[i + 2];
    const esInfoLength = ((section[i + 3] & 0x0f) << 8) | section[i + 4];
    streams.push({ streamType, pid });
    i += 5 + esInfoLength;
  }
  return { pcrPid, streams };
}

/** Reassembles real MPEG-2 private sections (table_id-prefixed,
 * section_length-delimited — ISO/IEC 13818-1 2.4.4.3) carried on a
 * given real PID. Cédric, 2026-09-18: "il faut creuser plus, comment
 * je peux verifier la presnce des marqueurs?" — this is the real
 * transport SCTE-35 splice_info_section actually uses (stream_type
 * 0x86 in the PMT, but genuinely NOT PES-wrapped like the audio/video
 * on neighboring PIDs, despite living on a PID declared the same
 * real way) — see lib/scte35.js for what's actually decoded from the
 * real sections this returns.
 *
 * Real section-boundary rules: a pusi=true packet's payload begins
 * with a real pointer_field byte — pointerField bytes finish any
 * real section already in progress, then a new real section (or
 * several, back-to-back) begins; a pusi=false packet's entire real
 * payload is a straight continuation of whatever real section was
 * already in progress. Real 0xFF bytes are padding filling any
 * leftover real space after the last real section in a packet, not
 * sections themselves. Handles a real section spanning more than one
 * real TS packet, not just the common real single-packet case. */
export function reassemblePrivateSections(packets, targetPid) {
  const sections = [];
  let buffer = null; // Uint8Array accumulator for a real section in progress, or null
  let expectedLength = null; // real total byte length (3 + section_length) once knowable

  const appendToBuffer = (chunk) => {
    const next = new Uint8Array((buffer ? buffer.length : 0) + chunk.length);
    if (buffer) next.set(buffer, 0);
    next.set(chunk, buffer ? buffer.length : 0);
    buffer = next;
    if (expectedLength == null && buffer.length >= 3) {
      expectedLength = 3 + (((buffer[1] & 0x0f) << 8) | buffer[2]);
    }
    if (expectedLength != null && buffer.length >= expectedLength) {
      sections.push(buffer.subarray(0, expectedLength));
      buffer = null;
      expectedLength = null;
    }
  };

  for (const packet of packets) {
    const { pid, pusi, payload } = parseTsHeader(packet);
    if (pid !== targetPid || !payload) continue;

    if (pusi) {
      const pointerField = payload[0];
      let offset = 1;
      if (pointerField > 0) appendToBuffer(payload.subarray(offset, offset + pointerField));
      // Whatever real section was in progress is done as of right
      // here either way — pointer_field bytes are, per spec, exactly
      // its real remaining tail; if it still hasn't completed after
      // that, it's a real stray/malformed fragment, not something to
      // keep waiting on into a packet that has already moved on.
      buffer = null;
      expectedLength = null;
      offset += pointerField;
      while (offset < payload.length && payload[offset] !== 0xff) {
        if (offset + 3 > payload.length) { appendToBuffer(payload.subarray(offset)); break; }
        const sectionLength = ((payload[offset + 1] & 0x0f) << 8) | payload[offset + 2];
        const totalLength = 3 + sectionLength;
        const available = payload.length - offset;
        if (available >= totalLength) {
          sections.push(payload.subarray(offset, offset + totalLength));
          offset += totalLength;
        } else {
          appendToBuffer(payload.subarray(offset));
          break;
        }
      }
    } else if (buffer) {
      appendToBuffer(payload);
    }
    // pusi=false with no real section in progress: a real stray
    // continuation packet with genuinely nothing to continue (most
    // often a mid-stream tune-in) — nothing meaningful to do with it.
  }
  return sections;
}

/** Maps a stream_type byte to a human codec label, or a raw-hex
 * fallback for anything not in STREAM_TYPE_MAP above — surfaced
 * as-is rather than silently dropped, so an inspector reading real
 * results always sees every real elementary stream this segment
 * actually declared. */
export function streamTypeToCodec(streamType) {
  const known = STREAM_TYPE_MAP[streamType];
  if (known) return known;
  return { kind: 'unknown', codec: 'stream_type 0x' + streamType.toString(16).padStart(2, '0') };
}

/** Extracts the real PTS (and DTS, if present) from a PES packet's
 * own header, given the payload of the FIRST TS packet of that PES
 * packet (pusi=true) — a PES header is at most ~19 bytes, always
 * well within a single 184-byte TS payload, so there's genuinely no
 * need to reassemble the full PES packet across multiple TS packets
 * just to read its timestamp. Returns null if this isn't a real PES
 * packet (no 0x000001 start code) or carries no PTS at all. */
export function extractPesTimestamps(payload) {
  if (payload.length < 9) return null;
  if (payload[0] !== 0x00 || payload[1] !== 0x00 || payload[2] !== 0x01) return null; // not a real PES start code
  const ptsDtsFlags = (payload[7] & 0xc0) >> 6;
  if (ptsDtsFlags === 0) return null; // no timestamp present on this PES packet
  if (payload.length < 14) return null; // declares a timestamp but the buffer was cut off before it

  const readTimestamp = (buf, offset) => {
    // 5-byte, 33-bit timestamp per ITU-T H.222.0 2.4.3.6 — the 4-bit
    // marker nibble in byte 0 differs between PTS-only ('0010') and
    // PTS-when-DTS-also-present ('0011'), but the bit LAYOUT of the
    // 33-bit value itself and the 3 marker_bit '1' bits threaded
    // through bytes 0/2/4 are identical either way, so this same
    // extraction works for both PTS and DTS.
    const b0 = buf[offset], b1 = buf[offset + 1], b2 = buf[offset + 2], b3 = buf[offset + 3], b4 = buf[offset + 4];
    const high3 = (b0 & 0x0e) >> 1;
    const mid15 = ((b1 << 8) | b2) >> 1;
    const low15 = ((b3 << 8) | b4) >> 1;
    return (high3 * 0x40000000) + (mid15 * 0x8000) + low15; // (high3<<30)|(mid15<<15)|low15, via multiplication to stay within safe-integer range without a real bigint
  };

  const pts = readTimestamp(payload, 9) / PTS_TIMESCALE;
  const dts = ptsDtsFlags === 3 ? readTimestamp(payload, 14) / PTS_TIMESCALE : null;
  return { pts, dts };
}

/** Returns the real elementary-stream payload of a PES packet — the
 * actual codec bitstream (an ADTS AAC frame, an H.264 NAL unit,
 * etc.) that follows the PES header itself, needed to read anything
 * beyond timing from a PES packet. `PES_header_data_length` (byte 8
 * of a real PES header, already used by extractPesTimestamps above
 * to locate the optional PTS/DTS fields) is exactly how many real
 * bytes of optional header fields follow the fixed 9-byte header —
 * the real elementary stream starts right after those. */
export function extractPesElementaryPayload(payload) {
  if (payload.length < 9) return null;
  if (payload[0] !== 0x00 || payload[1] !== 0x00 || payload[2] !== 0x01) return null; // not a real PES start code
  const pesHeaderDataLength = payload[8];
  const start = 9 + pesHeaderDataLength;
  return start < payload.length ? payload.subarray(start) : null;
}

// ISO/IEC 13818-7 Table 35 — the real sampling_frequency_index → real
// Hz mapping every ADTS header uses (indices 13-14 reserved, 15
// means "sample rate given explicitly elsewhere", not in a real
// broadcast ADTS header — left absent here, matching that this value
// is genuinely never a real frequency in practice).
const ADTS_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const ADTS_CHANNEL_LABELS = { 1: 'mono', 2: 'st\u00e9r\u00e9o', 3: '3.0', 4: '4.0', 5: '5.0', 6: '5.1', 7: '7.1' };

/** Real ADTS (Audio Data Transport Stream) frame header parsing —
 * ISO/IEC 13818-7 — real sample rate and real channel layout, direct
 * bit-field reads from the first 4 real bytes (no exponential-Golomb
 * needed, unlike an H.264/HEVC SPS). Cédric, 2026-09-18: "cela reste
 * tjrs assez limité comme informations techniques" — this file's own
 * codec identification stopped at "AAC (ADTS)" before, with zero
 * real detail about what's actually inside — the real sample rate
 * and real channel count a broadcast engineer would actually want to
 * verify (48kHz stereo vs. a stray 44.1kHz mono track, say) were
 * entirely absent. */
export function parseAdtsHeader(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] !== 0xff || (bytes[1] & 0xf0) !== 0xf0) return null; // real ADTS syncword (12 bits, 0xFFF) absent — not a real ADTS frame
  const samplingFreqIndex = (bytes[2] >> 2) & 0x0f;
  const channelConfig = ((bytes[2] & 0x01) << 2) | ((bytes[3] >> 6) & 0x03);
  const sampleRate = ADTS_SAMPLE_RATES[samplingFreqIndex] != null ? ADTS_SAMPLE_RATES[samplingFreqIndex] : null;
  if (sampleRate == null && !channelConfig) return null; // neither field decoded to anything real — likely not genuinely ADTS despite the syncword match
  return {
    sampleRate,
    channels: channelConfig || null,
    channelLabel: ADTS_CHANNEL_LABELS[channelConfig] || (channelConfig ? channelConfig + ' canaux' : null),
  };
}

/** Real end-to-end analysis of one fetched .ts segment: identifies
 * every elementary stream via PAT→PMT, then for each video/audio PID
 * collects every real PTS seen (one per PES packet, i.e. one per
 * pusi=true TS packet on that PID) to report first/last PTS and the
 * real measured duration between them — the same real signal
 * hls-analyzer's own "Duration difference (declared vs real)" uses,
 * just without needing this module to reassemble full PES payloads
 * or walk NAL units to get it. */
export function analyzeTsSegment(bytes) {
  const packets = splitTsPackets(bytes);
  if (!packets.length) return { ok: false, reason: 'no_ts_packets_found', tracks: [] };

  let pat = null;
  const pmtPidCandidates = new Set();
  for (const packet of packets) {
    const { pid, payload } = parseTsHeader(packet);
    if (pid === 0x0000 && payload && !pat) {
      try { pat = parsePat(payload); } catch { /* malformed PAT — treated as absent below */ }
      if (pat) for (const p of pat.programs) pmtPidCandidates.add(p.pmtPid);
    }
  }
  if (!pat || !pat.programs.length) return { ok: false, reason: 'no_pat_found', tracks: [] };

  let pmt = null;
  for (const packet of packets) {
    const { pid, payload } = parseTsHeader(packet);
    if (pmtPidCandidates.has(pid) && payload) {
      try { pmt = parsePmt(payload); } catch { continue; }
      if (pmt) break;
    }
  }
  if (!pmt || !pmt.streams.length) return { ok: false, reason: 'no_pmt_found', tracks: [] };

  const ptsByPid = new Map(pmt.streams.map((s) => [s.pid, []]));
  // Cédric, 2026-09-18: "cela reste tjrs assez limité comme
  // informations techniques" — real audio detail (sample rate,
  // channel layout) was entirely absent before; collected here from
  // the real first ADTS frame seen on each real AAC PID.
  const adtsInfoByPid = new Map();
  const aacPids = new Set(pmt.streams.filter((s) => streamTypeToCodec(s.streamType).codec === 'AAC (ADTS)').map((s) => s.pid));
  for (const packet of packets) {
    const { pid, pusi, payload } = parseTsHeader(packet);
    if (!pusi || !payload || !ptsByPid.has(pid)) continue;
    const ts = extractPesTimestamps(payload);
    if (ts) ptsByPid.get(pid).push(ts.pts);
    if (aacPids.has(pid) && !adtsInfoByPid.has(pid)) {
      const esPayload = extractPesElementaryPayload(payload);
      const adts = esPayload ? parseAdtsHeader(esPayload) : null;
      if (adts) adtsInfoByPid.set(pid, adts);
    }
  }

  // Cédric, 2026-09-18: "il faut creuser plus, comment je peux
  // verifier la presnce des marqueurs? / extraire le plus d'infos" —
  // every real PID this segment's own PMT declares as SCTE-35
  // (stream_type 0x86) gets its real private sections reassembled
  // and decoded (lib/scte35.js) here — real command type, real
  // out-of-network direction, real break duration, real segmentation
  // descriptors — not just the real PMT-level "this PID says it
  // carries SCTE-35" the codec label alone already gave.
  const scteEventsByPid = new Map();
  const sctePids = pmt.streams.filter((s) => streamTypeToCodec(s.streamType).codec === 'SCTE-35 (marqueurs de coupure pub)').map((s) => s.pid);
  for (const pid of sctePids) {
    const sections = reassemblePrivateSections(packets, pid);
    const events = [];
    for (const section of sections) {
      try {
        const parsed = parseSpliceInfoSection(section);
        if (parsed) events.push(parsed);
      } catch { /* one real malformed section — the rest of this real PID's own sections are still worth keeping */ }
    }
    scteEventsByPid.set(pid, events);
  }

  const tracks = pmt.streams.map((s) => {
    const { kind, codec } = streamTypeToCodec(s.streamType);
    const ptsList = ptsByPid.get(s.pid) || [];
    const firstPts = ptsList.length ? Math.min(...ptsList) : null;
    const lastPts = ptsList.length ? Math.max(...ptsList) : null;
    const measuredDuration = firstPts != null && lastPts != null ? lastPts - firstPts : null;
    // A real proxy, not a certainty: assumes one real PES packet per
    // real video access unit (each real frame genuinely starts its
    // own PES packet in the overwhelming majority of real broadcast
    // streams) — (N-1) real intervals across N real PES packets, not
    // N itself, matching measuredDuration's own first-to-last-PTS
    // real span above.
    const measuredFrameRate = kind === 'video' && ptsList.length > 1 && measuredDuration > 0 ? (ptsList.length - 1) / measuredDuration : null;
    return {
      pid: s.pid,
      kind,
      codec,
      streamType: s.streamType,
      pesPacketCount: ptsList.length,
      firstPts,
      lastPts,
      // hls-analyzer's own real metric: last PTS minus first PTS —
      // deliberately not "+ one frame duration"; see this file's own
      // top comment for why that matches the reference tool's output.
      measuredDuration,
      measuredFrameRate,
      audioInfo: kind === 'audio' ? (adtsInfoByPid.get(s.pid) || null) : null,
      scteEvents: scteEventsByPid.has(s.pid) ? scteEventsByPid.get(s.pid) : null,
    };
  });

  return { ok: true, container: 'mpeg-ts', tracks };
}
