// lib/scte35.js — real ANSI/SCTE 35 splice_info_section binary parser.
// Cédric, 2026-09-18: "il faut creuser plus, comment je peux verifier
// la presnce des marqueurs?" — until now, lib/mpeg-ts.js only ever
// read the PMT's own stream_type declaration (0x86) for a SCTE-35
// PID: real proof the stream SAYS it carries markers, never real
// proof it actually DOES. A stream can declare a real SCTE-35 PID
// and only ever send splice_null (a real heartbeat, not a marker) on
// it forever — indistinguishable from a genuine ad-insertion signal
// under the old check. This file reads the real bytes of that PID's
// own private sections (table_id 0xFC — SCTE-35 is NOT PES-wrapped,
// unlike audio/video on the same PMT) and decodes the real
// splice_command() and real descriptor loop, so a genuine
// splice_insert/time_signal with a real out-of-network transition or
// a real segmentation_descriptor can finally be told apart from a
// real splice_null doing nothing.

// SCTE 35 Table 7 (splice_command_type).
const SPLICE_COMMAND_TYPE_LABELS = {
  0x00: 'splice_null (signal de vie, aucune coupure)',
  0x04: 'splice_schedule (\u00e9v\u00e9nements planifi\u00e9s, rare en direct)',
  0x05: 'splice_insert',
  0x06: 'time_signal',
  0x07: 'bandwidth_reservation',
  0xff: 'private_command',
};

// SCTE 35 Table 20 (splice_descriptor_tag).
const SPLICE_DESCRIPTOR_LABELS = {
  0x00: 'avail_descriptor',
  0x01: 'DTMF_descriptor',
  0x02: 'segmentation_descriptor',
  0x03: 'time_descriptor',
  0x04: 'audio_descriptor',
};

// SCTE 35 Table 22 (segmentation_type_id) — the field that actually
// says WHAT is starting/ending (a program, a chapter, a provider ad,
// a distributor placement opportunity...), genuinely the single most
// useful value for telling real ad-insertion points apart from other
// real segmentation uses of the same descriptor.
const SEGMENTATION_TYPE_LABELS = {
  0x00: 'Non indiqu\u00e9', 0x01: 'Identification de contenu',
  0x10: 'D\u00e9but de programme', 0x11: 'Fin de programme',
  0x12: 'Fin anticip\u00e9e de programme', 0x13: 'Programme — breakaway',
  0x14: 'Reprise de programme', 0x15: 'D\u00e9passement planifi\u00e9',
  0x16: 'D\u00e9passement non planifi\u00e9', 0x17: 'Override de blackout programme',
  0x18: 'D\u00e9but de programme (en cours)',
  0x20: 'D\u00e9but de chapitre', 0x21: 'Fin de chapitre',
  0x22: 'D\u00e9but de coupure (break)', 0x23: 'Fin de coupure (break)',
  0x24: 'D\u00e9but g\u00e9n\u00e9rique d\u2019ouverture (d\u00e9conseill\u00e9)', 0x25: 'Fin g\u00e9n\u00e9rique d\u2019ouverture (d\u00e9conseill\u00e9)',
  0x26: 'D\u00e9but g\u00e9n\u00e9rique de fin', 0x27: 'Fin g\u00e9n\u00e9rique de fin',
  0x30: 'D\u00e9but pub fournisseur (provider)', 0x31: 'Fin pub fournisseur (provider)',
  0x32: 'D\u00e9but pub distributeur', 0x33: 'Fin pub distributeur',
  0x34: 'D\u00e9but opportunit\u00e9 placement fournisseur', 0x35: 'Fin opportunit\u00e9 placement fournisseur',
  0x36: 'D\u00e9but opportunit\u00e9 placement distributeur', 0x37: 'Fin opportunit\u00e9 placement distributeur',
  0x38: 'D\u00e9but overlay fournisseur', 0x39: 'Fin overlay fournisseur',
  0x3a: 'D\u00e9but overlay distributeur', 0x3b: 'Fin overlay distributeur',
  0x3c: 'D\u00e9but promo fournisseur', 0x3d: 'Fin promo fournisseur',
  0x3e: 'D\u00e9but promo distributeur', 0x3f: 'Fin promo distributeur',
  0x40: 'D\u00e9but \u00e9v\u00e9nement non planifi\u00e9', 0x41: 'Fin \u00e9v\u00e9nement non planifi\u00e9',
  0x42: 'D\u00e9but contenu alternatif', 0x43: 'Fin contenu alternatif',
  0x44: 'D\u00e9but bloc pub fournisseur', 0x45: 'Fin bloc pub fournisseur',
  0x46: 'D\u00e9but bloc pub distributeur', 0x47: 'Fin bloc pub distributeur',
  0x50: 'D\u00e9but de r\u00e9seau (network)', 0x51: 'Fin de r\u00e9seau (network)',
};

// SCTE 35 Table 21 (segmentation_upid_type).
const UPID_TYPE_LABELS = {
  0x00: 'Non utilis\u00e9', 0x01: 'User Defined (d\u00e9conseill\u00e9)', 0x02: 'ISCI (d\u00e9conseill\u00e9)',
  0x03: 'Ad-ID', 0x04: 'UMID', 0x05: 'ISAN (d\u00e9conseill\u00e9)', 0x06: 'ISAN',
  0x07: 'TID', 0x08: 'TI', 0x09: 'ADI', 0x0a: 'EIDR',
  0x0b: 'ATSC Content Identifier', 0x0c: 'MPU()', 0x0d: 'MID()',
  0x0e: 'ADS Information', 0x0f: 'URI', 0x10: 'UUID', 0x11: 'SCR',
};

/** Reads N bits (up to 40 here — segmentation_duration is the
 * widest real field this file decodes) via multiplication rather
 * than JS's 32-bit bitwise operators, same real reasoning as
 * mpeg-ts.js's own PTS reader: `<<`/`|` silently truncate past 32
 * bits, which a real 33-bit pts_time or 40-bit segmentation_duration
 * both exceed. */
class BitReader {
  constructor(bytes, byteOffset) {
    this.bytes = bytes;
    this.bitPos = byteOffset * 8;
  }
  readBits(n) {
    let value = 0;
    for (let i = 0; i < n; i++) {
      const byteIndex = this.bitPos >> 3;
      const bitInByte = 7 - (this.bitPos & 7);
      const bit = (this.bytes[byteIndex] >> bitInByte) & 1;
      value = value * 2 + bit;
      this.bitPos++;
    }
    return value;
  }
  skipBits(n) { this.bitPos += n; }
  bytePos() { return this.bitPos >> 3; }
}

function readUint32BE(bytes, offset) {
  return (((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0);
}

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/** CRC-32/MPEG-2 (poly 0x04C11DB7, init 0xFFFFFFFF, no reflect, no
 * final XOR) — the real checksum every splice_info_section's own
 * trailing CRC_32 field uses. Validating it is what actually tells a
 * real, well-formed marker apart from a real corrupted/torn read (a
 * segment fetch cut off mid-section, a byte-alignment slip in
 * reassembly) — parsing garbage bytes into plausible-looking fields
 * without this check would be worse than not parsing at all. */
function crc32Mpeg2(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc ^ (bytes[i] << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x80000000) ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0;
    }
  }
  return crc >>> 0;
}

function parseSpliceTime(br, ptsAdjustment) {
  const timeSpecifiedFlag = br.readBits(1) === 1;
  if (!timeSpecifiedFlag) { br.skipBits(7); return null; }
  br.skipBits(6);
  const ptsTime = br.readBits(33);
  // pts_adjustment (splice_info_section's own header field) is added
  // to every real pts_time in the section per spec — the raw
  // pts_time alone is only meaningful once adjusted into the real
  // stream's own timeline.
  return { ptsSeconds: (ptsTime + ptsAdjustment) / 90000 };
}

function parseBreakDuration(br) {
  const autoReturn = br.readBits(1) === 1;
  br.skipBits(6);
  const duration = br.readBits(33);
  return { autoReturn, seconds: duration / 90000 };
}

function parseSpliceInsert(br, ptsAdjustment) {
  const spliceEventId = br.readBits(32);
  const eventCancelIndicator = br.readBits(1) === 1;
  br.skipBits(7);
  const result = { spliceEventId, eventCancelIndicator };
  if (eventCancelIndicator) return result;

  const outOfNetworkIndicator = br.readBits(1) === 1;
  const programSpliceFlag = br.readBits(1) === 1;
  const durationFlag = br.readBits(1) === 1;
  const spliceImmediateFlag = br.readBits(1) === 1;
  br.skipBits(4);
  // The single most important field for telling a real ad-break
  // START from its real END: 1 = leaving the network feed (break
  // starting), 0 = returning to it (break ending).
  result.outOfNetworkIndicator = outOfNetworkIndicator;
  result.programSpliceFlag = programSpliceFlag;
  result.spliceImmediateFlag = spliceImmediateFlag;

  if (programSpliceFlag && !spliceImmediateFlag) {
    result.spliceTime = parseSpliceTime(br, ptsAdjustment);
  }
  if (!programSpliceFlag) {
    const componentCount = br.readBits(8);
    const components = [];
    for (let i = 0; i < componentCount; i++) {
      const componentTag = br.readBits(8);
      const spliceTime = spliceImmediateFlag ? null : parseSpliceTime(br, ptsAdjustment);
      components.push({ componentTag, spliceTime });
    }
    result.components = components;
  }
  if (durationFlag) result.breakDuration = parseBreakDuration(br);
  result.uniqueProgramId = br.readBits(16);
  result.availNum = br.readBits(8);
  result.availsExpected = br.readBits(8);
  return result;
}

/** splice_schedule is genuinely rare in live HLS ad-insertion (almost
 * everything real seen in practice uses splice_insert or
 * time_signal+segmentation_descriptor instead) — decoded here at a
 * best-effort, summary level (event count and per-event cancel/
 * network-direction flags) rather than the same full depth as
 * splice_insert. The caller's own defensive command-length
 * realignment (see parseSpliceInfoSection below) means even a real
 * shape mismatch here can't corrupt the real descriptor loop that
 * follows. */
function parseSpliceSchedule(br) {
  const spliceCount = br.readBits(8);
  const events = [];
  for (let i = 0; i < spliceCount; i++) {
    const spliceEventId = br.readBits(32);
    const eventCancelIndicator = br.readBits(1) === 1;
    br.skipBits(7);
    const event = { spliceEventId, eventCancelIndicator };
    if (!eventCancelIndicator) {
      event.outOfNetworkIndicator = br.readBits(1) === 1;
      const programSpliceFlag = br.readBits(1) === 1;
      br.skipBits(6);
      if (programSpliceFlag) {
        event.utcSpliceTime = br.readBits(32);
      } else {
        const componentCount = br.readBits(8);
        const components = [];
        for (let j = 0; j < componentCount; j++) {
          components.push({ componentTag: br.readBits(8), utcSpliceTime: br.readBits(32) });
        }
        event.components = components;
      }
      const durationFlag = br.readBits(1) === 1;
      if (durationFlag) event.breakDuration = parseBreakDuration(br);
      event.uniqueProgramId = br.readBits(16);
      event.availNum = br.readBits(8);
      event.availsExpected = br.readBits(8);
    }
    events.push(event);
  }
  return { events };
}

function parseSegmentationDescriptor(section, start, end) {
  const br = new BitReader(section, start);
  const segmentationEventId = br.readBits(32);
  const eventCancelIndicator = br.readBits(1) === 1;
  br.skipBits(7);
  const result = { segmentationEventId, eventCancelIndicator };
  if (eventCancelIndicator) return result;

  const programSegmentationFlag = br.readBits(1) === 1;
  const segmentationDurationFlag = br.readBits(1) === 1;
  const deliveryNotRestrictedFlag = br.readBits(1) === 1;
  if (!deliveryNotRestrictedFlag) {
    result.webDeliveryAllowed = br.readBits(1) === 1;
    result.noRegionalBlackout = br.readBits(1) === 1;
    result.archiveAllowed = br.readBits(1) === 1;
    result.deviceRestrictions = br.readBits(2);
  } else {
    br.skipBits(5);
  }
  if (!programSegmentationFlag) {
    const componentCount = br.readBits(8);
    const components = [];
    for (let i = 0; i < componentCount; i++) {
      const componentTag = br.readBits(8);
      br.skipBits(7);
      components.push({ componentTag, ptsOffsetSeconds: br.readBits(33) / 90000 });
    }
    result.components = components;
  }
  if (segmentationDurationFlag) {
    result.segmentationDurationSeconds = br.readBits(40) / 90000;
  }
  const upidType = br.readBits(8);
  const upidLength = br.readBits(8);
  const upidStart = br.bytePos();
  const upidBytes = section.subarray(upidStart, Math.min(upidStart + upidLength, end));
  result.upidType = upidType;
  result.upidTypeLabel = UPID_TYPE_LABELS[upidType] || ('type inconnu (0x' + upidType.toString(16) + ')');
  result.upidHex = bytesToHex(upidBytes);
  // Ad-ID/ADI/URI/TI are the real UPID types genuinely meant to hold
  // readable text in practice — attempted only for those, and only
  // kept if it actually decodes as real UTF-8 (a binary UPID run
  // through TextDecoder would otherwise produce misleading garbage
  // text rather than an honest absence).
  if ([0x03, 0x08, 0x09, 0x0f].includes(upidType)) {
    try { result.upidText = new TextDecoder('utf-8', { fatal: true }).decode(upidBytes); } catch { /* not real text — upidHex above is still the honest, complete value */ }
  }
  br.bitPos = (upidStart + upidLength) * 8;
  result.segmentationTypeId = br.readBits(8);
  result.segmentationTypeLabel = SEGMENTATION_TYPE_LABELS[result.segmentationTypeId] || ('type inconnu (0x' + result.segmentationTypeId.toString(16) + ')');
  result.segmentNum = br.readBits(8);
  result.segmentsExpected = br.readBits(8);
  if (result.segmentationTypeId === 0x34 || result.segmentationTypeId === 0x36) {
    result.subSegmentNum = br.readBits(8);
    result.subSegmentsExpected = br.readBits(8);
  }
  return result;
}

function parseOneDescriptor(section, tagStart, end) {
  const tag = section[tagStart];
  const length = section[tagStart + 1];
  const start = tagStart + 2;
  const descEnd = Math.min(start + length, end);
  const result = { tag, label: SPLICE_DESCRIPTOR_LABELS[tag] || ('tag inconnu (0x' + tag.toString(16) + ')') };
  if (descEnd - start >= 4) {
    result.identifier = String.fromCharCode(section[start], section[start + 1], section[start + 2], section[start + 3]); // should read "CUEI"
    try {
      if (tag === 0x02) Object.assign(result, parseSegmentationDescriptor(section, start + 4, descEnd));
    } catch { /* a real malformed descriptor body — tag/label/identifier above are still honest and complete */ }
  }
  return { descriptor: result, next: start + length };
}

function parseDescriptors(section, start, end) {
  const descriptors = [];
  let offset = start;
  while (offset + 2 <= end) {
    const { descriptor, next } = parseOneDescriptor(section, offset, end);
    descriptors.push(descriptor);
    if (next <= offset) break; // a real zero/negative-length descriptor — stop rather than loop forever
    offset = next;
  }
  return descriptors;
}

/** Real, complete decode of one real splice_info_section (the bytes
 * reassemblePrivateSections, lib/mpeg-ts.js, hands back for a real
 * SCTE-35 PID) — real command type and real command fields
 * (out-of-network direction, break duration, event id), real
 * descriptor loop (real segmentation_descriptor: event type, UPID,
 * duration), and a real CRC_32 check so a genuinely well-formed
 * marker can be told apart from a real torn/corrupted read. Returns
 * null if `section` isn't genuinely a splice_info_section at all
 * (wrong table_id, or shorter than the fixed header could ever be). */
export function parseSpliceInfoSection(section) {
  if (!section || section.length < 14 || section[0] !== 0xfc) return null;

  const sectionLength = ((section[1] & 0x0f) << 8) | section[2];
  const totalLength = 3 + sectionLength;
  if (section.length < totalLength || totalLength < 14) return null;

  const crcValid = crc32Mpeg2(section.subarray(0, totalLength - 4)) === readUint32BE(section, totalLength - 4);

  const br = new BitReader(section, 3);
  const protocolVersion = br.readBits(8);
  const encryptedPacket = br.readBits(1) === 1;
  const encryptionAlgorithm = br.readBits(6);
  const ptsAdjustment = br.readBits(33);
  const cwIndex = br.readBits(8);
  const tier = br.readBits(12);
  const spliceCommandLength = br.readBits(12);
  const spliceCommandType = br.readBits(8);
  const commandStartByte = br.bytePos();

  const base = {
    protocolVersion, encryptedPacket, encryptionAlgorithm,
    ptsAdjustmentSeconds: ptsAdjustment / 90000, cwIndex, tier, crcValid,
  };

  // A real encrypted_packet's command()/descriptors are real
  // ciphertext, not real structured fields — decoding them as if
  // they were plaintext would produce plausible-looking nonsense
  // rather than an honest "can't tell you without the CA system".
  if (encryptedPacket) {
    return { ...base, command: { type: spliceCommandType, label: SPLICE_COMMAND_TYPE_LABELS[spliceCommandType] || ('inconnu (0x' + spliceCommandType.toString(16) + ')') }, descriptors: [], note: 'Section chiffr\u00e9e (encrypted_packet=1) \u2014 command et descriptors illisibles sans le syst\u00e8me CA' };
  }

  const command = { type: spliceCommandType, label: SPLICE_COMMAND_TYPE_LABELS[spliceCommandType] || ('inconnu (0x' + spliceCommandType.toString(16) + ')') };
  try {
    if (spliceCommandType === 0x05) Object.assign(command, parseSpliceInsert(br, ptsAdjustment));
    else if (spliceCommandType === 0x06) command.spliceTime = parseSpliceTime(br, ptsAdjustment);
    else if (spliceCommandType === 0x04) Object.assign(command, parseSpliceSchedule(br));
  } catch { /* a real malformed/unexpected command body — the declared spliceCommandLength realignment below still recovers the real descriptor loop */ }

  // Realign using the DECLARED real command length (when actually
  // given — 0xFFF is the spec's own "length not specified" escape)
  // rather than trusting this file's own command parser to have
  // consumed exactly the right number of bits. Protects the real
  // descriptor loop below from any parsing slip above, the same real
  // defensive spirit as this codebase's PMT parser skipping forward
  // by esInfoLength rather than fully parsing descriptor contents.
  let descriptorLoopStart = spliceCommandLength !== 0xfff ? commandStartByte + spliceCommandLength : br.bytePos();

  const sectionEnd = totalLength - 4; // excludes the trailing real CRC_32
  if (descriptorLoopStart + 2 > sectionEnd) {
    return { ...base, command, descriptors: [] };
  }
  const descriptorLoopLength = (section[descriptorLoopStart] << 8) | section[descriptorLoopStart + 1];
  const descriptors = parseDescriptors(section, descriptorLoopStart + 2, Math.min(descriptorLoopStart + 2 + descriptorLoopLength, sectionEnd));

  return { ...base, command, descriptors };
}
