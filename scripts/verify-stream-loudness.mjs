// BS.1770 meter checks against synthetic signals with known loudness.
let failures = 0;
function check(l, c) { console.log((c ? 'OK  ' : 'FAIL') + ' — ' + l); if (!c) failures++; }
const { STREAM_LOUDNESS_JS } = await import('../src/frontend/client/stream-loudness.js');
const fn = new Function('module', STREAM_LOUDNESS_JS + '\nmodule.exports = { createLoudnessMeter, loudKWeightCoefficients };');
const mod = { exports: {} };
fn(mod);
const { createLoudnessMeter } = mod.exports;

function sine(fs, freq, amp, seconds) {
  const n = Math.round(fs * seconds);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return a;
}
function feed(meter, chans, bufSize = 4096) {
  const len = chans[0].length;
  for (let off = 0; off < len; off += bufSize) {
    const end = Math.min(len, off + bufSize);
    meter.process(chans.map((c) => c.subarray(off, end)), end - off);
  }
}

for (const fs of [48000, 44100]) {
  // 997 Hz, amplitude 0.1 on both channels = -20 dBFS peak => -20.0 LUFS (BS.1770 reference)
  const m = createLoudnessMeter(fs, 2);
  const s = sine(fs, 997, 0.1, 12);
  feed(m, [s, s]);
  const integ = m.integrated();
  check(fs + ' Hz: stereo -20 dBFS sine reads -20.0 LUFS (±0.15), got ' + (integ && integ.toFixed(2)), integ != null && Math.abs(integ + 20) < 0.15);
  check(fs + ' Hz: momentary matches', Math.abs(m.momentary() + 20) < 0.15);
  check(fs + ' Hz: short-term available after 3 s', m.shortTerm() != null && Math.abs(m.shortTerm() + 20) < 0.15);
  check(fs + ' Hz: sample peak -20 dBFS', Math.abs(m.peakDb() + 20) < 0.05);
}

// Mono into one channel of a stereo pair is 3 dB quieter than both channels.
{
  const m = createLoudnessMeter(48000, 2);
  const s = sine(48000, 997, 0.1, 8);
  feed(m, [s, new Float32Array(s.length)]);
  check('one channel only = -23.0 LUFS', Math.abs(m.integrated() + 23.01) < 0.15);
}

// Gating: loud half + silence must read the loud half's loudness, not the average.
{
  const m = createLoudnessMeter(48000, 2);
  const loud = sine(48000, 997, 0.1, 6);
  const quiet = new Float32Array(48000 * 6);
  feed(m, [loud, loud]); feed(m, [quiet, quiet]);
  check('silence is gated out of integrated loudness', Math.abs(m.integrated() + 20) < 0.2);
}
// Relative gate: a much quieter passage (-30 LU below) is ignored.
{
  const m = createLoudnessMeter(48000, 2);
  const loud = sine(48000, 997, 0.1, 10);
  const low = sine(48000, 997, 0.1 * Math.pow(10, -30 / 20), 10);
  feed(m, [loud, loud]); feed(m, [low, low]);
  check('relative gate ignores a passage 30 LU below', Math.abs(m.integrated() + 20) < 0.25);
}
// Nothing fed -> no values, no crash.
{
  const m = createLoudnessMeter(48000, 2);
  check('empty meter returns nulls', m.integrated() === null && m.momentary() === null && m.peakDb() === null && m.channelLevels().length === 0);
}
// 5.1: LFE excluded, surround weighted.
{
  const m = createLoudnessMeter(48000, 6);
  const s = sine(48000, 997, 0.1, 6);
  const z = new Float32Array(s.length);
  feed(m, [z, z, z, s, z, z]);
  check('LFE alone is excluded (no loudness)', m.integrated() === null);
  const m2 = createLoudnessMeter(48000, 6);
  feed(m2, [z, z, s, z, z, z]);
  const c = m2.integrated();
  const m3 = createLoudnessMeter(48000, 6);
  feed(m3, [z, z, z, z, s, z]);
  const ls = m3.integrated();
  check('surround is ~1.5 dB louder than centre', Math.abs((ls - c) - 1.49) < 0.1);
  check('channel levels reported for 6 channels', m2.channelLevels().length === 6);
}
if (failures) { console.log('\n' + failures + ' FAILED'); process.exit(1); }
console.log('\nAll checks passed.');
