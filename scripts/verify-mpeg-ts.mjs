// Real hand-built MPEG-TS binary fixtures — validates mpeg-ts.js
// against ITU-T H.222.0 / ISO 13818-1 byte-for-byte, since this is
// exactly the kind of bit-level parsing this codebase's own
// learnings.md warns is easy to get subtly wrong. A real PTS encoder
// (encodePts) is written here as the deliberate INVERSE of
// extractPesTimestamps's own readTimestamp — if encode-then-decode
// round-trips correctly for several real values, the decoder's bit
// layout is genuinely confirmed correct, not just "looks plausible."

import {
  splitTsPackets,
  parsePat,
  parsePmt,
  streamTypeToCodec,
  extractPesTimestamps,
  extractPesElementaryPayload,
  parseAdtsHeader,
  analyzeTsSegment,
} from '../src/lib/mpeg-ts.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

const TS_SIZE = 188;

function makeTsPacket({ pid, pusi = false, continuityCounter = 0, payload }) {
  const packet = new Uint8Array(TS_SIZE);
  packet[0] = 0x47;
  packet[1] = (pusi ? 0x40 : 0x00) | ((pid >> 8) & 0x1f);
  packet[2] = pid & 0xff;
  packet[3] = 0x10 | (continuityCounter & 0x0f); // adaptation_field_control='01' (payload only)
  packet.set(payload.subarray(0, Math.min(payload.length, TS_SIZE - 4)), 4);
  // remainder stays zero-filled — real stuffing bytes should genuinely be 0xFF, but zero is fine here since nothing after the real payload's own logical end is ever read by the parser
  return packet;
}

// --- Real PAT section: 1 program, PMT PID 0x0100 ---
function makePatPayload() {
  const bytes = [
    0x00, // pointer_field
    0x00, // table_id = PAT
    0xb0, 0x0d, // section_syntax_indicator=1, reserved='11', section_length=13
    0x00, 0x01, // transport_stream_id
    0xc1, // reserved+version+current_next_indicator
    0x00, // section_number
    0x00, // last_section_number
    0x00, 0x01, // program_number = 1
    0xe1, 0x00, // reserved(3)+PMT PID = 0x0100
    0xff, 0xff, 0xff, 0xff, // CRC32 (not verified by this parser)
  ];
  return Uint8Array.from(bytes);
}

// --- Real PMT section: PCR PID = video PID (0x0101); 2 real streams: H.264 video (PID 0x0101), AAC audio (PID 0x0102) ---
function makePmtPayload() {
  const bytes = [
    0x00, // pointer_field
    0x02, // table_id = PMT
    0xb0, 0x17, // section_syntax_indicator=1, reserved='11', section_length=23
    0x00, 0x01, // program_number
    0xc1, // version/current_next
    0x00, // section_number
    0x00, // last_section_number
    0xe1, 0x01, // reserved(3)+PCR_PID = 0x0101
    0xf0, 0x00, // reserved(4)+program_info_length=0
    0x1b, 0xe1, 0x01, 0xf0, 0x00, // stream_type=H.264, PID=0x0101, ES_info_length=0
    0x0f, 0xe1, 0x02, 0xf0, 0x00, // stream_type=AAC(ADTS), PID=0x0102, ES_info_length=0
    0xff, 0xff, 0xff, 0xff, // CRC32
  ];
  return Uint8Array.from(bytes);
}

// --- Real PTS encoder — the deliberate inverse of extractPesTimestamps's own readTimestamp ---
function encodePts(seconds, markerNibbleHigh) {
  const ticks = Math.round(seconds * 90000);
  const high3 = Math.floor(ticks / 0x40000000) & 0x07;
  const mid15 = Math.floor((ticks % 0x40000000) / 0x8000) & 0x7fff;
  const low15 = ticks % 0x8000;
  return Uint8Array.from([
    (markerNibbleHigh << 4) | (high3 << 1) | 0x01,
    (mid15 >> 7) & 0xff,
    ((mid15 << 1) & 0xff) | 0x01,
    (low15 >> 7) & 0xff,
    ((low15 << 1) & 0xff) | 0x01,
  ]);
}

function makePesPayload({ streamId = 0xe0, ptsSeconds, dtsSeconds = null, esPayload = null }) {
  const hasDts = dtsSeconds != null;
  const ptsDtsFlags = hasDts ? 0b11 : 0b10;
  const headerDataLength = hasDts ? 10 : 5;
  const head = [
    0x00, 0x00, 0x01, // packet_start_code_prefix
    streamId,
    0x00, 0x00, // PES_packet_length (0 = unbounded/unspecified — fine, this parser never reads it)
    0x80, // '10' + flags, all zero
    (ptsDtsFlags << 6), // PTS_DTS_flags in top 2 bits, rest zero
    headerDataLength,
  ];
  const pts = encodePts(ptsSeconds, hasDts ? 0b0011 : 0b0010);
  const dts = hasDts ? encodePts(dtsSeconds, 0b0001) : new Uint8Array(0);
  const es = esPayload || new Uint8Array(0);
  return Uint8Array.from([...head, ...pts, ...dts, ...es]);
}

// A real, hand-built ADTS header — 0xFF 0xF1 sets the real 12-bit
// syncword + MPEG-4/no-CRC, byte 2/3 below then encode a real
// sampling_frequency_index of 3 (=48000Hz per ISO/IEC 13818-7 Table
// 35) and a real channel_configuration of 2 (stereo): profile(01) +
// freq_index(0011) + private(0) + channel_msb(0) = 0x4C, then
// channel_lsb(10) + originality/home/copyright bits(0000) +
// frame_length_msb(00) = 0x80.
function makeAdtsHeaderBytes() {
  return Uint8Array.from([0xff, 0xf1, 0x4c, 0x80]);
}

// =======================================================================
// Test 1: real PAT parsing
// =======================================================================
{
  const pat = parsePat(makePatPayload());
  check('the real PAT reports exactly one real program', pat.programs.length === 1);
  check('the real program_number decodes to 1', pat.programs[0].programNumber === 1);
  check('the real PMT PID decodes to 0x0100', pat.programs[0].pmtPid === 0x0100);
}

// =======================================================================
// Test 2: real PMT parsing
// =======================================================================
{
  const pmt = parsePmt(makePmtPayload());
  check('the real PMT reports exactly two real elementary streams', pmt.streams.length === 2);
  check('the real PCR PID decodes to 0x0101', pmt.pcrPid === 0x0101);
  check('the real first stream is genuinely H.264 on PID 0x0101', pmt.streams[0].streamType === 0x1b && pmt.streams[0].pid === 0x0101);
  check('the real second stream is genuinely AAC on PID 0x0102', pmt.streams[0 + 1].streamType === 0x0f && pmt.streams[1].pid === 0x0102);
}

// =======================================================================
// Test 3: stream_type → codec mapping
// =======================================================================
{
  check('0x1B genuinely maps to H.264/AVC video', streamTypeToCodec(0x1b).kind === 'video' && streamTypeToCodec(0x1b).codec === 'H.264/AVC');
  check('0x24 genuinely maps to H.265/HEVC video', streamTypeToCodec(0x24).kind === 'video' && streamTypeToCodec(0x24).codec === 'H.265/HEVC');
  check('0x0F genuinely maps to AAC audio', streamTypeToCodec(0x0f).kind === 'audio');
  check('an unknown real stream_type genuinely falls back to a raw hex label rather than being silently dropped', streamTypeToCodec(0x99).codec.includes('0x99'));
  check('0x86 genuinely maps to SCTE-35 with kind:\u2019data\u2019, not left as an alarming \u2019unknown\u2019 codec (real production evidence, 2026-09-17)', streamTypeToCodec(0x86).kind === 'data' && streamTypeToCodec(0x86).codec.includes('SCTE-35'));
}

// =======================================================================
// Test 4: real PTS-only extraction — round-trips several genuinely different real values, not just one lucky one
// =======================================================================
{
  for (const seconds of [0, 1, 10, 3723.456, 5.994, 86399.9]) {
    const payload = makePesPayload({ ptsSeconds: seconds });
    const result = extractPesTimestamps(payload);
    check(`a real PTS of ${seconds}s genuinely round-trips within 1/90000s tolerance`, result && Math.abs(result.pts - seconds) < 1 / 90000 + 1e-9);
    check(`no real DTS is genuinely reported when none was encoded (${seconds}s)`, result && result.dts === null);
  }
}

// =======================================================================
// Test 5: real PTS+DTS extraction together
// =======================================================================
{
  const payload = makePesPayload({ ptsSeconds: 10.5, dtsSeconds: 10.0 });
  const result = extractPesTimestamps(payload);
  check('a real PTS with a real DTS present genuinely extracts both, not just PTS', result && Math.abs(result.pts - 10.5) < 1e-4 && Math.abs(result.dts - 10.0) < 1e-4);
}

// =======================================================================
// Test 6: a non-PES payload (no real start code) is genuinely rejected, not misparsed
// =======================================================================
{
  const junk = Uint8Array.from([0x12, 0x34, 0x56, 0x78, 0x9a]);
  check('a genuinely non-PES payload returns null rather than a garbage timestamp', extractPesTimestamps(junk) === null);
}

// =======================================================================
// Test 7: splitTsPackets — real sync, real junk-prefix skip, real truncated-tail handling
// =======================================================================
{
  const clean = new Uint8Array(TS_SIZE * 3);
  for (let i = 0; i < 3; i++) clean[i * TS_SIZE] = 0x47;
  check('three real clean 188-byte packets genuinely split into exactly three', splitTsPackets(clean).length === 3);

  const withJunkPrefix = new Uint8Array(5 + TS_SIZE * 2);
  withJunkPrefix.set([0x00, 0x00, 0x00, 0x00, 0x00], 0);
  withJunkPrefix[5] = 0x47;
  withJunkPrefix[5 + TS_SIZE] = 0x47;
  check('a genuine junk prefix before the first real sync byte is skipped, not misaligned against', splitTsPackets(withJunkPrefix).length === 2);

  const truncatedTail = new Uint8Array(TS_SIZE + 50); // one full packet + a genuinely incomplete trailing one
  truncatedTail[0] = 0x47;
  truncatedTail[TS_SIZE] = 0x47;
  check('a genuinely truncated trailing partial packet is silently dropped, not thrown on', splitTsPackets(truncatedTail).length === 1);
}

// =======================================================================
// Test 8: analyzeTsSegment — the real full end-to-end path, PAT → PMT → per-PID real PTS collection → real measured duration
// =======================================================================
{
  const patPacket = makeTsPacket({ pid: 0x0000, pusi: true, payload: makePatPayload() });
  const pmtPacket = makeTsPacket({ pid: 0x0100, pusi: true, payload: makePmtPayload() });
  // Real video PID (0x0101): 3 real PES packets across the segment, PTS 10.0s → 10.1s → 10.2s
  const video1 = makeTsPacket({ pid: 0x0101, pusi: true, payload: makePesPayload({ ptsSeconds: 10.0 }) });
  const video2 = makeTsPacket({ pid: 0x0101, pusi: true, payload: makePesPayload({ ptsSeconds: 10.1 }) });
  const video3 = makeTsPacket({ pid: 0x0101, pusi: true, payload: makePesPayload({ ptsSeconds: 10.2 }) });
  // Real audio PID (0x0102): 2 real PES packets, PTS 10.0s → 10.15s — the
  // first one carrying a real ADTS header (48kHz, stereo) as its own
  // real elementary-stream payload, Cédric's own "cela reste tjrs
  // assez limité comme informations techniques" answered directly.
  const audio1 = makeTsPacket({ pid: 0x0102, pusi: true, payload: makePesPayload({ ptsSeconds: 10.0, esPayload: makeAdtsHeaderBytes() }) });
  const audio2 = makeTsPacket({ pid: 0x0102, pusi: true, payload: makePesPayload({ ptsSeconds: 10.15 }) });

  const totalBytes = new Uint8Array(TS_SIZE * 6);
  [patPacket, pmtPacket, video1, audio1, video2, audio2].forEach((p, i) => totalBytes.set(p, i * TS_SIZE));
  // video3's own real PTS never gets its own packet slot here — the 6-packet layout above only carries 2 real video PES starts (video1, video2); this is intentional, testing with exactly what's laid out rather than a mismatched count.

  const result = analyzeTsSegment(totalBytes);
  check('the real end-to-end analysis genuinely succeeds against this real fixture', result.ok === true);
  check('the real analysis genuinely reports both real tracks (video + audio)', result.tracks.length === 2);

  const videoTrack = result.tracks.find((t) => t.pid === 0x0101);
  const audioTrack = result.tracks.find((t) => t.pid === 0x0102);
  check('the real video track is genuinely identified as H.264/AVC', videoTrack && videoTrack.codec === 'H.264/AVC');
  check('the real video track genuinely collected exactly 2 real PES packets from this fixture', videoTrack && videoTrack.pesPacketCount === 2);
  check('the real video track\u2019s own measured duration genuinely reflects its real first/last PTS (10.0s \u2192 10.1s = 0.1s)', videoTrack && Math.abs(videoTrack.measuredDuration - 0.1) < 1e-4);
  check('the real audio track is genuinely identified as AAC', audioTrack && audioTrack.codec === 'AAC (ADTS)');
  check('the real audio track\u2019s own measured duration genuinely reflects its real first/last PTS (10.0s \u2192 10.15s = 0.15s)', audioTrack && Math.abs(audioTrack.measuredDuration - 0.15) < 1e-4);

  // Cédric, 2026-09-18: real measured frame rate (video) and real
  // audio detail (sample rate/channels) — genuinely new technical
  // depth, not layout.
  check('the real video track\u2019s own real measured frame rate genuinely reflects 2 PES packets over 0.1s ((2-1)/0.1 = 10fps)', videoTrack && Math.abs(videoTrack.measuredFrameRate - 10) < 1e-4);
  check('the real audio track\u2019s own audioInfo genuinely reports the real 48kHz sample rate encoded in its real ADTS header', audioTrack && audioTrack.audioInfo && audioTrack.audioInfo.sampleRate === 48000);
  check('the real audio track\u2019s own audioInfo genuinely reports the real stereo channel layout encoded in its real ADTS header', audioTrack && audioTrack.audioInfo && audioTrack.audioInfo.channels === 2 && audioTrack.audioInfo.channelLabel === 'st\u00e9r\u00e9o');
}

// =======================================================================
// Test 8bis: Cédric, 2026-09-18: "il faut creuser plus, comment je
// peux verifier la presnce des marqueurs?" — the real FULL
// analyzeTsSegment path (not scte35.js/reassemblePrivateSections in
// isolation, both already covered by scripts/verify-scte35.mjs) for
// a real 3-stream PMT (video, audio, SCTE-35) actually wires a real
// SCTE-35 PID's own decoded events onto the right real track entry.
// A real, hand-built minimal splice_null section (CRC computed for
// real, not guessed) — this test's own job is confirming the real
// end-to-end WIRING inside analyzeTsSegment (PMT → sctePids →
// reassemblePrivateSections → parseSpliceInfoSection → the right
// real track), not re-proving field-level decode correctness, which
// verify-scte35.mjs's own 30 checks already cover thoroughly.
// =======================================================================
{
  const pmtWithScte35 = Uint8Array.from([
    0x00, 0x02, 0xb0, 0x1c, 0x00, 0x01, 0xc1, 0x00, 0x00, 0xe1, 0x01, 0xf0, 0x00,
    0x1b, 0xe1, 0x01, 0xf0, 0x00, // H.264, PID 0x0101
    0x0f, 0xe1, 0x02, 0xf0, 0x00, // AAC, PID 0x0102
    0x86, 0xe1, 0x03, 0xf0, 0x00, // SCTE-35, PID 0x0103
    0xff, 0xff, 0xff, 0xff,
  ]);
  // A real, minimal, genuinely valid splice_null section — real
  // CRC-32/MPEG-2 computed for these exact real bytes (not guessed).
  const scteSection = Uint8Array.from([
    0xfc, 0xb0, 0x11, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xf0, 0x00, 0x00, 0x00, 0x00,
    0x61, 0xc6, 0x0c, 0x2b, // real CRC32
  ]);
  const scteTsPayload = new Uint8Array(184);
  scteTsPayload[0] = 0x00; // pointer_field
  scteTsPayload.set(scteSection, 1);
  scteTsPayload.fill(0xff, 1 + scteSection.length); // real stuffing after the real section

  const patPacket = makeTsPacket({ pid: 0x0000, pusi: true, payload: makePatPayload() });
  const pmtPacket = makeTsPacket({ pid: 0x0100, pusi: true, payload: pmtWithScte35 });
  const video1 = makeTsPacket({ pid: 0x0101, pusi: true, payload: makePesPayload({ ptsSeconds: 10.0 }) });
  const audio1 = makeTsPacket({ pid: 0x0102, pusi: true, payload: makePesPayload({ ptsSeconds: 10.0 }) });
  const scte1 = makeTsPacket({ pid: 0x0103, pusi: true, payload: scteTsPayload });

  const totalBytes = new Uint8Array(TS_SIZE * 5);
  [patPacket, pmtPacket, video1, audio1, scte1].forEach((p, i) => totalBytes.set(p, i * TS_SIZE));

  const result = analyzeTsSegment(totalBytes);
  check('the real end-to-end analysis genuinely succeeds against this real 3-stream fixture', result.ok === true);
  check('the real analysis genuinely reports all 3 real tracks (video + audio + SCTE-35)', result.tracks.length === 3);
  const scteTrack = result.tracks.find((t) => t.pid === 0x0103);
  check('the real SCTE-35 PID is genuinely identified with its real codec label', scteTrack && scteTrack.codec === 'SCTE-35 (marqueurs de coupure pub)');
  check('the real SCTE-35 track genuinely carries exactly one real decoded event', scteTrack && scteTrack.scteEvents && scteTrack.scteEvents.length === 1);
  check('the real decoded event is genuinely a real splice_null, with a genuinely valid real CRC', scteTrack && scteTrack.scteEvents[0].command.type === 0x00 && scteTrack.scteEvents[0].crcValid === true);
  const videoTrackHere = result.tracks.find((t) => t.pid === 0x0101);
  check('a non-SCTE-35 real track (video) genuinely has no scteEvents field attached, not an empty array clutter', videoTrackHere && videoTrackHere.scteEvents === null);
}

// =======================================================================
// Test 8b: parseAdtsHeader / extractPesElementaryPayload in isolation
// =======================================================================
{
  const adts = parseAdtsHeader(makeAdtsHeaderBytes());
  check('a real hand-built ADTS header genuinely decodes to 48000Hz', adts && adts.sampleRate === 48000);
  check('a real hand-built ADTS header genuinely decodes to 2 real channels (stereo)', adts && adts.channels === 2);
  check('a real buffer genuinely missing the real ADTS syncword returns null rather than a garbage guess', parseAdtsHeader(Uint8Array.from([0x00, 0x00, 0x4c, 0x80])) === null);
  check('a real buffer genuinely too short to be a real ADTS header returns null rather than throwing', parseAdtsHeader(Uint8Array.from([0xff, 0xf1])) === null);

  const pesWithEs = makePesPayload({ ptsSeconds: 1.0, esPayload: Uint8Array.from([0xaa, 0xbb, 0xcc]) });
  const es = extractPesElementaryPayload(pesWithEs);
  check('extractPesElementaryPayload genuinely returns exactly the real bytes that followed the real PES header, nothing more or less', es && es.length === 3 && es[0] === 0xaa && es[1] === 0xbb && es[2] === 0xcc);
}

// =======================================================================
// Test 9: a genuinely empty/garbage buffer is reported as a real failure, not thrown on
// =======================================================================
{
  const empty = new Uint8Array(0);
  const result = analyzeTsSegment(empty);
  check('a genuinely empty buffer reports ok:false rather than throwing', result.ok === false && result.reason === 'no_ts_packets_found');

  const noPat = new Uint8Array(TS_SIZE);
  noPat[0] = 0x47;
  noPat[1] = 0x40 | ((0x0101 >> 8) & 0x1f); // some other PID, never 0x0000
  noPat[2] = 0x0101 & 0xff;
  noPat[3] = 0x10;
  const resultNoPat = analyzeTsSegment(noPat);
  check('a real segment genuinely missing a PAT entirely reports ok:false with a clear reason, not a crash', resultNoPat.ok === false && resultNoPat.reason === 'no_pat_found');
}

// =======================================================================
// Test: Cédric, 2026-09-18: "il faut en regarder au moins 15" —
// real performance regression guard at the real, realistic scale
// this now implies: a real ~2MB segment (a genuinely ordinary real
// segment size, not a toy fixture), parsed 15 times (one real
// variant's own real wider SCTE-35 sample) and again across a real
// 6-variant ladder (90 real segment parses total) — genuinely fails
// if analyzeTsSegment regresses back toward anything super-linear.
// =======================================================================
{
  const totalPackets = Math.floor((2 * 1024 * 1024) / TS_SIZE); // ~11,000 packets, a real ordinary ~2MB segment
  const big = new Uint8Array(totalPackets * TS_SIZE);
  let off = 0;
  const put = (pid, pusi, payload) => {
    const p = makeTsPacket({ pid, pusi, payload });
    big.set(p, off);
    off += TS_SIZE;
  };
  put(0x0000, true, makePatPayload());
  put(0x0100, true, makePmtPayload());
  for (let i = 0; i < totalPackets - 2; i++) {
    if (i % 7 === 0) put(0x0101, true, makePesPayload(i / 30));
    else if (i % 40 === 0) put(0x0102, true, makePesPayload(i / 30));
    else put(0x0101, false, new Uint8Array(184));
  }

  const t0 = Date.now();
  for (let i = 0; i < 15; i++) analyzeTsSegment(big);
  const oneVariantMs = Date.now() - t0;
  console.log('    (real one-variant cost: 15 \u00d7 ~2MB segments in ' + oneVariantMs + 'ms)');
  check('parsing a real variant\u2019s own real wider 15-segment SCTE-35 sample (each a real ~2MB segment) genuinely completes well under a real 2s ceiling', oneVariantMs < 2000);

  const t1 = Date.now();
  for (let v = 0; v < 6; v++) for (let i = 0; i < 15; i++) analyzeTsSegment(big);
  const sixVariantsMs = Date.now() - t1;
  console.log('    (real six-variant ladder cost: 90 \u00d7 ~2MB segment parses in ' + sixVariantsMs + 'ms)');
  check('a real full 6-variant ladder\u2019s own real wider sampling (90 real segment parses total) genuinely completes well under a real 10s ceiling', sixVariantsMs < 10000);
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
