// Cédric, 2026-09-18: "il faut creuser plus, comment je peux verifier
// la presnce des marqueurs? / extraire le plus d'infos" — this file
// validates lib/scte35.js (the new real splice_info_section decoder)
// and lib/mpeg-ts.js's new reassemblePrivateSections against
// hand-built, genuinely valid SCTE-35 byte sequences — constructed
// with a small BitWriter (the symmetric inverse of the parser's own
// BitReader) rather than hand-typed hex, since getting 30+ bit-packed
// fields right by hand invites exactly the kind of subtle error this
// codebase has already been burned by more than once. Building with
// one clear field-by-field encoder and decoding with the real
// production parser, then asserting every field round-trips exactly,
// is a genuinely stronger check than either alone.

import { parseSpliceInfoSection } from '../src/lib/scte35.js';
import { reassemblePrivateSections } from '../src/lib/mpeg-ts.js';

let failures = 0;
function check(label, cond) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' — ' + label);
  if (!cond) failures++;
}

class BitWriter {
  constructor() { this.bits = []; }
  writeBits(value, n) {
    for (let i = n - 1; i >= 0; i--) this.bits.push((value >>> i) & 1 || (Math.floor(value / Math.pow(2, i)) % 2)); // supports >32-bit values via the fallback
    return this;
  }
  // Real >32-bit-safe bit writer — used for every field here instead
  // of the 32-bit-limited fallback above, since pts_time (33 bits)
  // and segmentation_duration (40 bits) both exceed it.
  writeBitsSafe(value, n) {
    for (let i = n - 1; i >= 0; i--) {
      const bit = Math.floor(value / Math.pow(2, i)) % 2;
      this.bits.push(bit);
    }
    return this;
  }
  toBytes() {
    while (this.bits.length % 8 !== 0) this.bits.push(0);
    const bytes = new Uint8Array(this.bits.length / 8);
    for (let i = 0; i < bytes.length; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | this.bits[i * 8 + j];
      bytes[i] = b;
    }
    return bytes;
  }
}

function crc32Mpeg2(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc ^ (bytes[i] << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x80000000) ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0;
  }
  return crc >>> 0;
}

/** Builds one real, genuinely valid splice_info_section: writes the
 * fixed header, the caller-supplied splice_command() bytes (already
 * built), the caller-supplied descriptor-loop bytes, and a real,
 * correctly-computed CRC_32 — so every fixture below is a real
 * section a real decoder would accept, not a hand-typed guess. */
function buildSection({ ptsAdjustment = 0, encryptedPacket = false, commandType, commandBytes, descriptorBytes = new Uint8Array(0) }) {
  const bw = new BitWriter();
  bw.writeBitsSafe(0, 8); // protocol_version
  bw.writeBitsSafe(encryptedPacket ? 1 : 0, 1);
  bw.writeBitsSafe(0, 6); // encryption_algorithm
  bw.writeBitsSafe(ptsAdjustment, 33);
  bw.writeBitsSafe(0xff, 8); // cw_index
  bw.writeBitsSafe(0xfff, 12); // tier
  bw.writeBitsSafe(commandBytes.length, 12); // splice_command_length — a real, specific length (not the 0xFFF escape)
  bw.writeBitsSafe(commandType, 8);
  const afterFixedHeader = bw.toBytes(); // protocol_version .. splice_command_type, byte-aligned by construction (8+1+6+33+8+12+12+8 = 88 bits = 11 bytes)
  const body = new Uint8Array(afterFixedHeader.length + commandBytes.length + 2 + descriptorBytes.length);
  body.set(afterFixedHeader, 0);
  body.set(commandBytes, afterFixedHeader.length);
  const dllOffset = afterFixedHeader.length + commandBytes.length;
  body[dllOffset] = (descriptorBytes.length >> 8) & 0xff;
  body[dllOffset + 1] = descriptorBytes.length & 0xff;
  body.set(descriptorBytes, dllOffset + 2);

  const sectionLength = body.length + 4; // + CRC_32, per spec counts everything after the section_length field itself
  const header = new Uint8Array(3);
  header[0] = 0xfc;
  header[1] = 0xb0 | ((sectionLength >> 8) & 0x0f); // section_syntax_indicator=0, private_indicator=0, reserved=11
  header[2] = sectionLength & 0xff;

  const withoutCrc = new Uint8Array(header.length + body.length);
  withoutCrc.set(header, 0);
  withoutCrc.set(body, header.length);

  const crc = crc32Mpeg2(withoutCrc);
  const full = new Uint8Array(withoutCrc.length + 4);
  full.set(withoutCrc, 0);
  full[full.length - 4] = (crc >>> 24) & 0xff;
  full[full.length - 3] = (crc >>> 16) & 0xff;
  full[full.length - 2] = (crc >>> 8) & 0xff;
  full[full.length - 1] = crc & 0xff;
  return full;
}

function buildSpliceInsertCommand({ eventId, outOfNetwork, ptsTime, durationSeconds, autoReturn = true }) {
  const bw = new BitWriter();
  bw.writeBitsSafe(eventId, 32);
  bw.writeBitsSafe(0, 1); // event_cancel_indicator
  bw.writeBitsSafe(0x7f, 7); // reserved
  bw.writeBitsSafe(outOfNetwork ? 1 : 0, 1);
  bw.writeBitsSafe(1, 1); // program_splice_flag
  bw.writeBitsSafe(durationSeconds != null ? 1 : 0, 1); // duration_flag
  bw.writeBitsSafe(0, 1); // splice_immediate_flag
  bw.writeBitsSafe(0xf, 4); // reserved
  // splice_time()
  bw.writeBitsSafe(1, 1); // time_specified_flag
  bw.writeBitsSafe(0x3f, 6); // reserved
  bw.writeBitsSafe(Math.round(ptsTime * 90000), 33);
  if (durationSeconds != null) {
    bw.writeBitsSafe(autoReturn ? 1 : 0, 1);
    bw.writeBitsSafe(0x3f, 6);
    bw.writeBitsSafe(Math.round(durationSeconds * 90000), 33);
  }
  bw.writeBitsSafe(1, 16); // unique_program_id
  bw.writeBitsSafe(0, 8); // avail_num
  bw.writeBitsSafe(0, 8); // avails_expected
  return bw.toBytes();
}

function buildTimeSignalCommand({ ptsTime }) {
  const bw = new BitWriter();
  bw.writeBitsSafe(1, 1); // time_specified_flag
  bw.writeBitsSafe(0x3f, 6);
  bw.writeBitsSafe(Math.round(ptsTime * 90000), 33);
  return bw.toBytes();
}

function buildSegmentationDescriptor({ eventId, durationSeconds, upidType, upidText, segmentationTypeId }) {
  const upidBytes = new TextEncoder().encode(upidText);
  const bw = new BitWriter();
  bw.writeBitsSafe(eventId, 32);
  bw.writeBitsSafe(0, 1); // event_cancel_indicator
  bw.writeBitsSafe(0x7f, 7);
  bw.writeBitsSafe(1, 1); // program_segmentation_flag
  bw.writeBitsSafe(durationSeconds != null ? 1 : 0, 1); // segmentation_duration_flag
  bw.writeBitsSafe(1, 1); // delivery_not_restricted_flag
  bw.writeBitsSafe(0x1f, 5); // reserved
  if (durationSeconds != null) bw.writeBitsSafe(Math.round(durationSeconds * 90000), 40);
  bw.writeBitsSafe(upidType, 8);
  bw.writeBitsSafe(upidBytes.length, 8);
  const preUpid = bw.toBytes();
  const withUpid = new Uint8Array(preUpid.length + upidBytes.length + 3);
  withUpid.set(preUpid, 0);
  withUpid.set(upidBytes, preUpid.length);
  withUpid[preUpid.length + upidBytes.length] = segmentationTypeId;
  withUpid[preUpid.length + upidBytes.length + 1] = 1; // segment_num
  withUpid[preUpid.length + upidBytes.length + 2] = 1; // segments_expected

  const identifier = new TextEncoder().encode('CUEI');
  const descBody = new Uint8Array(identifier.length + withUpid.length);
  descBody.set(identifier, 0);
  descBody.set(withUpid, identifier.length);
  const full = new Uint8Array(2 + descBody.length);
  full[0] = 0x02; // segmentation_descriptor tag
  full[1] = descBody.length;
  full.set(descBody, 2);
  return full;
}

// =======================================================================
// splice_null — a real heartbeat, no command body at all.
// =======================================================================
{
  const section = buildSection({ commandType: 0x00, commandBytes: new Uint8Array(0) });
  const parsed = parseSpliceInfoSection(section);
  check('splice_null: genuinely decodes as type 0x00 with the real heartbeat label', parsed.command.type === 0x00 && parsed.command.label.includes('signal de vie'));
  check('splice_null: real CRC genuinely validates', parsed.crcValid === true);
  check('splice_null: genuinely carries no descriptors', parsed.descriptors.length === 0);
}

// =======================================================================
// splice_insert — a real ad-break START (out_of_network=1), with a
// real PTS and a real break duration.
// =======================================================================
{
  const cmd = buildSpliceInsertCommand({ eventId: 42, outOfNetwork: true, ptsTime: 12345.6, durationSeconds: 30 });
  const section = buildSection({ commandType: 0x05, commandBytes: cmd });
  const parsed = parseSpliceInfoSection(section);
  check('splice_insert (break start): real CRC validates', parsed.crcValid === true);
  check('splice_insert (break start): real splice_event_id round-trips exactly', parsed.command.spliceEventId === 42);
  check('splice_insert (break start): real out_of_network_indicator correctly read as a real break START', parsed.command.outOfNetworkIndicator === true);
  check('splice_insert (break start): real splice PTS round-trips within one real 90kHz tick', Math.abs(parsed.command.spliceTime.ptsSeconds - 12345.6) < 1 / 90000);
  check('splice_insert (break start): real break duration round-trips exactly', Math.abs(parsed.command.breakDuration.seconds - 30) < 1 / 90000);
  check('splice_insert (break start): real auto_return flag round-trips', parsed.command.breakDuration.autoReturn === true);
}

// =======================================================================
// splice_insert — a real ad-break END (out_of_network=0, immediate,
// no PTS/duration) — the real counterpart signal a genuine SSAI
// workflow needs to actually detect a coupure closing, not just
// opening.
// =======================================================================
{
  const bw = new BitWriter();
  bw.writeBitsSafe(43, 32);
  bw.writeBitsSafe(0, 1); bw.writeBitsSafe(0x7f, 7);
  bw.writeBitsSafe(0, 1); // out_of_network_indicator = 0 (returning)
  bw.writeBitsSafe(1, 1); // program_splice_flag
  bw.writeBitsSafe(0, 1); // duration_flag
  bw.writeBitsSafe(1, 1); // splice_immediate_flag = 1 — no splice_time() follows
  bw.writeBitsSafe(0xf, 4);
  bw.writeBitsSafe(1, 16); bw.writeBitsSafe(0, 8); bw.writeBitsSafe(0, 8);
  const section = buildSection({ commandType: 0x05, commandBytes: bw.toBytes() });
  const parsed = parseSpliceInfoSection(section);
  check('splice_insert (break end, immediate): real out_of_network_indicator correctly read as a real break END', parsed.command.outOfNetworkIndicator === false);
  check('splice_insert (break end, immediate): genuinely carries no splice_time (splice_immediate_flag=1)', parsed.command.spliceTime === undefined);
}

// =======================================================================
// splice_event_cancel_indicator=1 — a real event being withdrawn;
// must genuinely stop right there, no further real fields to read.
// =======================================================================
{
  const bw = new BitWriter();
  bw.writeBitsSafe(99, 32);
  bw.writeBitsSafe(1, 1); // event_cancel_indicator = 1
  bw.writeBitsSafe(0x7f, 7);
  const section = buildSection({ commandType: 0x05, commandBytes: bw.toBytes() });
  const parsed = parseSpliceInfoSection(section);
  check('splice_insert (event cancelled): real spliceEventId still read', parsed.command.spliceEventId === 99);
  check('splice_insert (event cancelled): real eventCancelIndicator correctly true', parsed.command.eventCancelIndicator === true);
  check('splice_insert (event cancelled): genuinely no outOfNetworkIndicator (correctly not present per real cancel semantics)', parsed.command.outOfNetworkIndicator === undefined);
}

// =======================================================================
// time_signal + segmentation_descriptor — the real modern SSAI
// pattern (Provider Advertisement Start), including a real UPID.
// =======================================================================
{
  const cmd = buildTimeSignalCommand({ ptsTime: 500 });
  const desc = buildSegmentationDescriptor({ eventId: 7, durationSeconds: 15, upidType: 0x0f, upidText: 'urn:x-ad:7', segmentationTypeId: 0x30 });
  const section = buildSection({ commandType: 0x06, commandBytes: cmd, descriptorBytes: desc });
  const parsed = parseSpliceInfoSection(section);
  check('time_signal: real CRC validates', parsed.crcValid === true);
  check('time_signal: real splice PTS round-trips', Math.abs(parsed.command.spliceTime.ptsSeconds - 500) < 1 / 90000);
  check('time_signal + segmentation_descriptor: real descriptor genuinely present with the real CUEI identifier', parsed.descriptors.length === 1 && parsed.descriptors[0].identifier === 'CUEI');
  const seg = parsed.descriptors[0];
  check('segmentation_descriptor: real segmentation_type_id correctly labelled "Provider Advertisement Start"', seg.segmentationTypeId === 0x30 && seg.segmentationTypeLabel.includes('pub fournisseur'));
  check('segmentation_descriptor: real segmentation duration round-trips', Math.abs(seg.segmentationDurationSeconds - 15) < 1 / 90000);
  check('segmentation_descriptor: real UPID type correctly labelled URI', seg.upidType === 0x0f && seg.upidTypeLabel === 'URI');
  check('segmentation_descriptor: real UPID text genuinely decoded', seg.upidText === 'urn:x-ad:7');
}

// =======================================================================
// encrypted_packet=1 — must NOT attempt to decode command/descriptors
// as if they were real plaintext (that would produce plausible-
// looking nonsense, worse than an honest "can't tell you").
// =======================================================================
{
  const section = buildSection({ encryptedPacket: true, commandType: 0x05, commandBytes: buildSpliceInsertCommand({ eventId: 1, outOfNetwork: true, ptsTime: 1, durationSeconds: 1 }) });
  const parsed = parseSpliceInfoSection(section);
  check('encrypted section: real encryptedPacket flag correctly read as true', parsed.encryptedPacket === true);
  check('encrypted section: genuinely refuses to decode ciphertext as real command fields (no spliceEventId leaks through)', parsed.command.spliceEventId === undefined);
  check('encrypted section: genuinely returns an honest note explaining why', typeof parsed.note === 'string' && parsed.note.length > 0);
}

// =======================================================================
// A real corrupted CRC — must genuinely be caught, not silently
// accepted as a well-formed marker.
// =======================================================================
{
  const section = buildSection({ commandType: 0x00, commandBytes: new Uint8Array(0) });
  const corrupted = new Uint8Array(section);
  corrupted[corrupted.length - 1] ^= 0xff; // flip the last real CRC byte
  const parsed = parseSpliceInfoSection(corrupted);
  check('corrupted section: real CRC mismatch is genuinely caught, not silently accepted', parsed.crcValid === false);
}

// =======================================================================
// A real section split across TWO TS packets — reassemblePrivateSections
// (lib/mpeg-ts.js) must genuinely stitch it back together, not just
// handle the common single-packet case.
// =======================================================================
{
  const cmd = buildSpliceInsertCommand({ eventId: 555, outOfNetwork: true, ptsTime: 2000, durationSeconds: 60 });
  const section = buildSection({ commandType: 0x05, commandBytes: cmd });
  // A real 40-byte section comfortably fits in one real ~183-byte TS
  // payload on its own — to genuinely exercise the multi-packet path
  // (not just assert it in name only), packet 1 below carries a real
  // adaptation field that deliberately shrinks its own real available
  // payload down to just 33 bytes (1 pointer_field + 32 real section
  // bytes), genuinely not enough room for the whole real section —
  // exactly the situation a genuine multi-descriptor SCTE-35 section
  // or a real PCR-bearing adaptation field on the same PID can cause.
  const splitAt = 32;
  check('fixture sanity: real section genuinely exceeds the real 32-byte window packet 1 below can hold, so it genuinely requires a real second packet', section.length > splitAt);

  const AF_LEN = 150;
  const pkt1 = new Uint8Array(188);
  pkt1[0] = 0x47; pkt1[1] = 0x40; pkt1[2] = 0x22; pkt1[3] = 0x30; // sync, PUSI=1, PID=0x0022, adaptation_field_control=3 (adaptation field + payload)
  pkt1[4] = AF_LEN;
  pkt1.fill(0xff, 5, 5 + AF_LEN); // real adaptation field content — value irrelevant, only its real length matters here
  const payloadStart = 5 + AF_LEN; // = 155, leaving a real 33-byte payload window
  pkt1[payloadStart] = 0x00; // pointer_field = 0 — section starts immediately
  pkt1.set(section.subarray(0, splitAt), payloadStart + 1);

  const pkt2 = new Uint8Array(188);
  pkt2[0] = 0x47; pkt2[1] = 0x00; pkt2[2] = 0x22; pkt2[3] = 0x10; // sync, PUSI=0 (continuation), same PID, payload-only
  const remaining = section.subarray(splitAt);
  pkt2.set(remaining, 4);
  pkt2.fill(0xff, 4 + remaining.length); // real stuffing after the real section tail

  const sections = reassemblePrivateSections([pkt1, pkt2], 0x0022);
  check('multi-packet reassembly: exactly one real section genuinely recovered from the two real TS packets', sections.length === 1);
  if (sections.length === 1) {
    check('multi-packet reassembly: the real reassembled bytes exactly match the real original section', sections[0].length === section.length && sections[0].every((b, i) => b === section[i]));
    const parsed = parseSpliceInfoSection(sections[0]);
    check('multi-packet reassembly: the real reassembled section decodes correctly end-to-end', parsed && parsed.crcValid === true && parsed.command.spliceEventId === 555);
  }
}

// =======================================================================
// Two real sections back-to-back in the SAME TS packet (a real
// splice_null heartbeat immediately followed by a real splice_insert,
// a genuinely common real pattern) — both must genuinely be recovered.
// =======================================================================
{
  const s1 = buildSection({ commandType: 0x00, commandBytes: new Uint8Array(0) });
  const s2 = buildSection({ commandType: 0x05, commandBytes: buildSpliceInsertCommand({ eventId: 7, outOfNetwork: true, ptsTime: 1, durationSeconds: 5 }) });
  check('fixture sanity: two real sections genuinely fit in one real 183-byte TS payload for this test to mean anything', 1 + s1.length + s2.length <= 183);

  const payload = new Uint8Array(184);
  payload[0] = 0x00; // pointer_field
  payload.set(s1, 1);
  payload.set(s2, 1 + s1.length);
  payload.fill(0xff, 1 + s1.length + s2.length); // real stuffing to end of packet
  const pkt = new Uint8Array(188);
  pkt[0] = 0x47; pkt[1] = 0x40; pkt[2] = 0x22; pkt[3] = 0x10;
  pkt.set(payload, 4);

  const sections = reassemblePrivateSections([pkt], 0x0022);
  check('two sections in one packet: both real sections genuinely recovered', sections.length === 2);
  if (sections.length === 2) {
    check('two sections in one packet: real section order preserved (splice_null first)', parseSpliceInfoSection(sections[0]).command.type === 0x00);
    check('two sections in one packet: real second section decodes correctly', parseSpliceInfoSection(sections[1]).command.type === 0x05 && parseSpliceInfoSection(sections[1]).command.spliceEventId === 7);
  }
}

console.log(failures === 0 ? '\nAll checks passed.' : '\n' + failures + ' check(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
