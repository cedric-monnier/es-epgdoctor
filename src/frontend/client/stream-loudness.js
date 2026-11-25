// stream-loudness.js — ITU-R BS.1770 / EBU R128 loudness meter used by
// the Stream tab's "Lecteur & QoE" sub-tab (1.9.105, phase 3). Pure
// DSP, no DOM: fed with the audio the player actually plays (Web Audio
// graph, see client/stream-player.js), so it measures what a viewer
// hears, for any container (MPEG-TS included). K-weighting filters use
// the libebur128 coefficient derivation for any sample rate; blocks are
// 400 ms with 100 ms hop (75 % overlap), integrated loudness uses the
// -70 LUFS absolute gate then the -10 LU relative gate.
//
// Template literal rules apply: no backticks, no dollar-brace, no
// backslashes in here.
export const STREAM_LOUDNESS_JS = `
// Web Audio 5.1 channel order: L R C LFE Ls Rs. LFE is excluded from
// the measure, surround channels weigh +1.5 dB (BS.1770).
const LOUD_CHANNEL_WEIGHTS = [1, 1, 1, 0, 1.41, 1.41];
const LOUD_CHANNEL_NAMES = ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'];
const LOUD_BLOCKS_MAX = 108000; // 3 h of 100 ms hops

function loudKWeightCoefficients(fs) {
  // Stage 1: high shelf (head-related), stage 2: RLB high-pass.
  const f0a = 1681.974450955533, ga = 3.999843853973347, qa = 0.7071752369554196;
  let k = Math.tan(Math.PI * f0a / fs);
  const vh = Math.pow(10, ga / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  let a0 = 1 + k / qa + k * k;
  const s1 = {
    b0: (vh + vb * k / qa + k * k) / a0,
    b1: 2 * (k * k - vh) / a0,
    b2: (vh - vb * k / qa + k * k) / a0,
    a1: 2 * (k * k - 1) / a0,
    a2: (1 - k / qa + k * k) / a0,
  };
  const f0b = 38.13547087602444, qb = 0.5003270373238773;
  k = Math.tan(Math.PI * f0b / fs);
  a0 = 1 + k / qb + k * k;
  const s2 = { b0: 1, b1: -2, b2: 1, a1: 2 * (k * k - 1) / a0, a2: (1 - k / qb + k * k) / a0 };
  return [s1, s2];
}

function loudToLufs(power) {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

function createLoudnessMeter(fs, channelCount) {
  const stages = loudKWeightCoefficients(fs);
  const hopSize = Math.round(fs * 0.1);
  const nch = Math.min(channelCount || 2, LOUD_CHANNEL_WEIGHTS.length);
  const weights = nch === 2 ? [1, 1] : LOUD_CHANNEL_WEIGHTS.slice(0, nch);
  const st = [];
  for (let c = 0; c < nch; c++) st.push({ z: [0, 0, 0, 0] });
  let hopSum = new Array(nch).fill(0);
  let hopFill = 0;
  const hopPowers = [];
  const hopChannelMs = [];
  const blocks = [];
  let peak = 0;
  let momentaryMax = -Infinity;

  function mean(arr, from, to) {
    let s = 0;
    for (let i = from; i < to; i++) s += arr[i];
    return s / (to - from);
  }

  function closeHop() {
    let power = 0;
    const msList = [];
    for (let c = 0; c < nch; c++) {
      const ms = hopSum[c] / hopSize;
      msList.push(ms);
      power += weights[c] * ms;
    }
    hopPowers.push(power);
    hopChannelMs.push(msList);
    if (hopPowers.length > 40) { hopPowers.shift(); hopChannelMs.shift(); }
    hopSum = new Array(nch).fill(0);
    hopFill = 0;
    if (hopPowers.length >= 4) {
      const blockPower = mean(hopPowers, hopPowers.length - 4, hopPowers.length);
      blocks.push(blockPower);
      if (blocks.length > LOUD_BLOCKS_MAX) blocks.shift();
      const m = loudToLufs(blockPower);
      if (m > momentaryMax) momentaryMax = m;
    }
  }

  function process(channels, length) {
    const A = stages[0], B = stages[1];
    for (let i = 0; i < length; i++) {
      for (let c = 0; c < nch; c++) {
        const x = channels[c];
        const v = x ? x[i] : 0;
        const av = v < 0 ? -v : v;
        if (av > peak) peak = av;
        const s = st[c].z;
        const y1 = A.b0 * v + s[0];
        s[0] = A.b1 * v - A.a1 * y1 + s[1];
        s[1] = A.b2 * v - A.a2 * y1;
        const y2 = B.b0 * y1 + s[2];
        s[2] = B.b1 * y1 - B.a1 * y2 + s[3];
        s[3] = B.b2 * y1 - B.a2 * y2;
        hopSum[c] += y2 * y2;
      }
      hopFill++;
      if (hopFill === hopSize) closeHop();
    }
  }

  function momentary() {
    if (hopPowers.length < 4) return null;
    const v = loudToLufs(mean(hopPowers, hopPowers.length - 4, hopPowers.length));
    return isFinite(v) ? v : null;
  }

  function shortTerm() {
    if (hopPowers.length < 30) return null;
    const v = loudToLufs(mean(hopPowers, hopPowers.length - 30, hopPowers.length));
    return isFinite(v) ? v : null;
  }

  function integrated() {
    const absGate = Math.pow(10, (-70 + 0.691) / 10);
    let sum = 0, n = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] > absGate) { sum += blocks[i]; n++; }
    }
    if (!n) return null;
    const relGate = Math.pow(10, (loudToLufs(sum / n) - 10 + 0.691) / 10);
    sum = 0; n = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] > absGate && blocks[i] > relGate) { sum += blocks[i]; n++; }
    }
    if (!n) return null;
    const v = loudToLufs(sum / n);
    return isFinite(v) ? v : null;
  }

  // hops = nombre de blocs de 100 ms moyennés (4 par défaut = 400 ms,
  // fenêtre momentanée ; 1 = dernier bloc, pour les vumètres réactifs).
  function channelLevels(hops) {
    if (!hopChannelMs.length) return [];
    const from = Math.max(0, hopChannelMs.length - (hops || 4));
    const out = [];
    for (let c = 0; c < nch; c++) {
      let s = 0;
      for (let i = from; i < hopChannelMs.length; i++) s += hopChannelMs[i][c];
      const ms = s / (hopChannelMs.length - from);
      out.push({ name: nch === 2 ? LOUD_CHANNEL_NAMES[c] : LOUD_CHANNEL_NAMES[c], db: ms > 0 ? 10 * Math.log10(ms) : null });
    }
    return out;
  }

  return {
    process: process,
    momentary: momentary,
    shortTerm: shortTerm,
    integrated: integrated,
    channelLevels: channelLevels,
    peakDb: () => (peak > 0 ? 20 * Math.log10(peak) : null),
    momentaryMax: () => (isFinite(momentaryMax) ? momentaryMax : null),
    blockCount: () => blocks.length,
  };
}
`;
