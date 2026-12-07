import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Script, createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = createContext();
for (const [, id, body] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
  if (id !== 'application') new Script(body, { filename: `index.html (${id})` }).runInContext(context);
}
const T = runInContext(`({
  PitchTracker, Yin, Spectrum, RingingSpectrum, Training, createProfile, SCALE, SOUND,
  FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, MIN_SIGNAL, midiToHz, hzToMidi,
  renderReference, checkAnswer, clamp
})`, context);

const { FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, MIN_SIGNAL, SOUND, midiToHz, hzToMidi, checkAnswer, clamp } = T;
const DEVICE_RATE = 48000;
const STRIDE = 4;
const ANALYSIS_RATE = DEVICE_RATE / STRIDE; // 12000 Hz
const sine = (cycles) => Math.sin(2 * Math.PI * cycles);

// ---------- Acoustic & Player Simulation Utilities ----------
function readSample(samples, position) {
  if (position < 0 || position >= samples.length) return 0;
  const idx = Math.floor(position);
  const frac = position - idx;
  return (samples[idx] ?? 0) * (1 - frac) + (samples[idx + 1] ?? 0) * frac;
}

function biquad(type, cutoff, rate, q = .707) {
  const w0 = 2 * Math.PI * cutoff / rate;
  const cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha, a1 = -2 * cos / a0, a2 = (1 - alpha) / a0;
  const hp = type === 'highpass';
  const b0 = (1 + (hp ? cos : -cos)) / (2 * a0), b1 = (hp ? -2 : 2) * b0;
  let z1 = 0, z2 = 0;
  return (x) => {
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b0 * x - a2 * y;
    return y;
  };
}

function makeRoomModel(kind) {
  switch (kind) {
    case 'headphones': return { taps: [] };
    case 'laptop': return { taps: [[.027, .41], [.081, .15], [.17, -.06]] };
    case 'mild': return { taps: [[.024, .20], [.087, .055]] };
    case 'clipped': return { taps: [[.165, .7], [.238, .29], [.325, -.15], [.435, .085]], saturation: .075 };
    case 'asymmetric': return { taps: [[.165, .7], [.238, .29], [.325, -.15], [.435, .085]], saturation: .075, asymmetric: true };
    case 'denseReverb': {
      // 40 reflections 15ms..650ms with realistic HF air/wall absorption (>5 kHz decays 3.5x faster)
      const taps = [[.015, .42]];
      for (let i = 1; i < 40; i++) {
        const delay = .015 + .635 * (i / 39) ** 1.15;
        const sign = i % 3 === 0 ? -1 : 1;
        const gain = sign * .26 * Math.exp(-delay * 3.8) / Math.sqrt(40 / 6);
        taps.push([delay, gain]);
      }
      return { taps, hfDamping: true };
    }
    case 'phoneSpeaker': {
      const hp = biquad('highpass', 220, DEVICE_RATE), lp = biquad('lowpass', 9500, DEVICE_RATE);
      return { taps: [[.024, .38], [.074, .14], [.145, -.05]], filter: (x) => .09 * Math.tanh(lp(hp(x)) / .09) };
    }
    case 'bluetoothHfp': {
      const hp = biquad('highpass', 250, DEVICE_RATE), lp = biquad('lowpass', 6800, DEVICE_RATE);
      return { taps: [[.032, .36], [.091, .13], [.165, -.05]], filter: (x) => lp(hp(x)) };
    }
    case 'agc': return { taps: [[.027, .41], [.081, .15], [.17, -.06]], agc: true };
    case 'clockDrift': return { taps: [[.027, .41], [.081, .15], [.17, -.06]], driftPpm: 80 };
    default: throw new Error(`Unknown room: ${kind}`);
  }
}

function makePlayer({ midi, start, hold = .65, level = .063, layout = 'keys', cents = 0 }) {
  const hz = midiToHz(midi) * 2 ** (cents / 1200);
  return {
    midi, start, heardAt: start, endsAt: start + hold,
    sample(time) {
      const age = time - start;
      if (age < 0 || age >= hold) return 0;
      const phase = hz * age;
      let shape;
      if (layout === 'flute') shape = sine(phase);
      else if (layout === 'voice') {
        const vib = .038 * sine(4 * age);
        shape = .74 * sine(phase + vib) + .29 * sine(2 * (phase + vib));
      } else if (layout === 'piano') {
        const partials = [[1, .6, .72], [2, .36, .95], [3, .19, 1.3], [4, .17, 1.8], [5, .09, 2.2], [6, .06, 2.7]];
        shape = 0;
        for (const [m, a, d] of partials) {
          const f = hz * m * Math.sqrt(1 + .000052 * m * m);
          shape += a * Math.exp(-age * d) * (.38 * sine(f * age) + .34 * sine((f + 1.2 * m) * age) + .28 * sine((f - 0.9 * m) * age));
        }
        return level * Math.min(1, age / .008) * shape;
      } else {
        shape = .68 * sine(phase) + .32 * sine(2.0004 * phase) + .19 * sine(3.001 * phase) + .1 * sine(4.003 * phase);
      }
      const env = Math.min(1, age / (layout === 'voice' ? .055 : .009), (hold - age) / .017);
      return level * env * shape * (layout === 'keys' ? Math.exp(-1.3 * age) : 1);
    },
  };
}

// ---------- Goertzel Helper ----------
function goertzelMag(signal, freq, rate) {
  if (freq >= rate * .49) return 0;
  const k = 2 * Math.cos(2 * Math.PI * freq / rate);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const s0 = signal[i] + k * s1 - s2;
    s2 = s1; s1 = s0;
  }
  return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / signal.length;
}

// ---------- Clean Musical Cue + Optional Coding ----------
function renderCleanHarmonicCue(base, sound, rate, modFn = null) {
  const duration = sound.partials[0][2];
  const samples = new Float32Array(Math.ceil(rate * duration));
  for (let i = 0; i < samples.length; i++) {
    const age = i / rate;
    const attack = Math.min(1, age / sound.attack);
    const release = clamp((duration - age) / .18, 0, 1);
    const env = attack * release;
    let s = 0;
    const fmDev = modFn ? modFn(age, base) : 0; // phase offset in radians at fundamental
    for (const [m, amp, decay] of sound.partials) {
      const pEnv = .38 + .62 * Math.exp(-age * 2.0 / decay);
      s += amp * pEnv * Math.sin(2 * Math.PI * base * m * age + m * fmDev);
    }
    samples[i] = s * env;
  }
  return samples;
}

// ---------- Variant 1: Ultrasonic Watermark (17.8 + 18.9 kHz) ----------
class Variant1System {
  constructor() {
    this.name = 'V1 Ultrasonic';
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
    this.activeCue = null;
  }
  renderCue(midi, timbre) {
    const base = midiToHz(midi), sound = SOUND[timbre];
    const samples = renderCleanHarmonicCue(base, sound, DEVICE_RATE);
    for (let i = 0; i < samples.length; i++) {
      const age = i / DEVICE_RATE;
      const env = Math.min(1, age / .015) * clamp((sound.partials[0][2] - age) / .18, 0, 1);
      samples[i] += .035 * env * (Math.sin(2 * Math.PI * 17800 * age) + Math.sin(2 * Math.PI * 18900 * age));
    }
    return samples;
  }
  cue(meta) {
    this.activeCue = meta;
    // Do NOT pass base to PitchTracker's comb separator, run pure tracker + ultrasonic gate
    this.tracker.cue({ start: meta.start, end: meta.end, frequencies: meta.frequencies, latency: meta.latency });
  }
  commit(midi) { this.tracker.commit(midi); }
  process(frame12k, time, pre48k) {
    const obs = this.tracker.process(frame12k, time);
    if (obs.midi === undefined || !this.activeCue || time > this.activeCue.end + .7) return obs;
    // Check ultrasonic beacon SNR on raw pre-lowpass 48 kHz frame (last 1024 samples)
    const tail = pre48k.subarray(pre48k.length - 1024);
    const sig = goertzelMag(tail, 17800, DEVICE_RATE) + goertzelMag(tail, 18900, DEVICE_RATE);
    const guard = goertzelMag(tail, 17300, DEVICE_RATE) + goertzelMag(tail, 18350, DEVICE_RATE) + goertzelMag(tail, 19400, DEVICE_RATE);
    const beaconPresent = sig > Math.max(1e-5, guard * 1.35);
    if (beaconPresent) {
      const cueMidi = hzToMidi(this.activeCue.base);
      const ratio = 2 ** ((obs.midi - cueMidi) / 12);
      const harm = Math.round(ratio);
      if (Math.abs(obs.midi - cueMidi) < .7 || (harm >= 2 && harm <= 5 && Math.abs(ratio / harm - 1) < .03)) {
        return { level: obs.level };
      }
    }
    return obs;
  }
}

// ---------- Variant 2: In-Band Non-Harmonic Signature (7127, 8191, 9311 Hz) ----------
class Variant2System {
  constructor() {
    this.name = 'V2 InBand-HF';
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
    this.activeCue = null;
  }
  renderCue(midi, timbre) {
    const base = midiToHz(midi), sound = SOUND[timbre];
    const samples = renderCleanHarmonicCue(base, sound, DEVICE_RATE);
    for (let i = 0; i < samples.length; i++) {
      const age = i / DEVICE_RATE;
      const env = Math.min(1, age / .015) * clamp((sound.partials[0][2] - age) / .18, 0, 1);
      samples[i] += .026 * env * (Math.sin(2 * Math.PI * 7127 * age) + Math.sin(2 * Math.PI * 8191 * age) + Math.sin(2 * Math.PI * 9311 * age));
    }
    return samples;
  }
  cue(meta) {
    this.activeCue = meta;
    this.tracker.cue({ start: meta.start, end: meta.end, frequencies: meta.frequencies, latency: meta.latency });
  }
  commit(midi) { this.tracker.commit(midi); }
  process(frame12k, time, pre48k) {
    const obs = this.tracker.process(frame12k, time);
    if (obs.midi === undefined || !this.activeCue || time > this.activeCue.end + .7) return obs;
    const tail = pre48k.subarray(pre48k.length - 2048);
    const sig = goertzelMag(tail, 7127, DEVICE_RATE) + goertzelMag(tail, 8191, DEVICE_RATE) + goertzelMag(tail, 9311, DEVICE_RATE);
    const guard = goertzelMag(tail, 6850, DEVICE_RATE) + goertzelMag(tail, 7650, DEVICE_RATE) + goertzelMag(tail, 8750, DEVICE_RATE) + goertzelMag(tail, 9650, DEVICE_RATE);
    const sigPresent = sig > Math.max(1.2e-5, guard * 1.3);
    if (sigPresent) {
      const cueMidi = hzToMidi(this.activeCue.base);
      const ratio = 2 ** ((obs.midi - cueMidi) / 12);
      const harm = Math.round(ratio);
      if (Math.abs(obs.midi - cueMidi) < .7 || (harm >= 2 && harm <= 5 && Math.abs(ratio / harm - 1) < .03)) {
        return { level: obs.level };
      }
    }
    return obs;
  }
}

// ---------- Variant 3: Sub-Perceptual Micro-FM Phase Code (11.5 + 17.3 Hz, +-9 cents) ----------
class Variant3System {
  constructor() {
    this.name = 'V3 Micro-FM';
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
    this.cues = [];
  }
  renderCue(midi, timbre) {
    const base = midiToHz(midi), sound = SOUND[timbre];
    // +-9 cents peak FM -> df/f ≈ 0.0052 -> phase deviation on fundamental
    return renderCleanHarmonicCue(base, sound, DEVICE_RATE, (age, f0) => {
      const df = f0 * 0.0042;
      return df * ((1 - Math.cos(2 * Math.PI * 11.5 * age)) / 11.5 + 0.8 * (1 - Math.cos(2 * Math.PI * 17.3 * age)) / 17.3);
    });
  }
  cue(meta) {
    this.cues.push(meta);
    if (this.cues.length > 4) this.cues.shift();
    this.tracker.cue({ start: meta.start, end: meta.end, frequencies: meta.frequencies, latency: meta.latency });
  }
  commit(midi) { this.tracker.commit(midi); }
  // Quadrature demodulate signal around `freq` and check if instantaneous frequency carries 11.5/17.3 Hz FM
  fmCodeStrength(signal, freq) {
    // Use last 1536 samples (128ms) where cue is active and away from onset silence
    const winLen = Math.min(1536, signal.length);
    const sig = signal.subarray(signal.length - winLen);
    const w0 = 2 * Math.PI * freq / ANALYSIS_RATE;
    const L = Math.max(12, Math.min(120, Math.round(ANALYSIS_RATE / freq)));
    const re = new Float64Array(winLen), im = new Float64Array(winLen);
    for (let i = 0; i < winLen; i++) {
      re[i] = sig[i] * Math.cos(w0 * i);
      im[i] = -sig[i] * Math.sin(w0 * i);
    }
    const sRe = new Float64Array(winLen - L), sIm = new Float64Array(winLen - L);
    let rSum = 0, iSum = 0;
    for (let i = 0; i < L; i++) { rSum += re[i]; iSum += im[i]; }
    for (let i = 0; i < winLen - L; i++) {
      sRe[i] = rSum; sIm[i] = iSum;
      rSum += re[i + L] - re[i];
      iSum += im[i + L] - im[i];
    }
    const nD = sRe.length - 1;
    const dphi = new Float64Array(nD);
    let meanDphi = 0, valid = 0;
    for (let i = 0; i < nD; i++) {
      const x = sRe[i] * sRe[i + 1] + sIm[i] * sIm[i + 1];
      const y = sRe[i] * sIm[i + 1] - sIm[i] * sRe[i + 1];
      const m2 = (sRe[i] ** 2 + sIm[i] ** 2);
      if (m2 > 1e-10) { dphi[i] = clamp(Math.atan2(y, x), -.15, .15); meanDphi += dphi[i]; valid++; }
    }
    if (valid < nD * .6) return 0;
    meanDphi /= valid;
    for (let i = 0; i < nD; i++) {
      const hann = .5 - .5 * Math.cos(2 * Math.PI * i / (nD - 1));
      dphi[i] = (dphi[i] - meanDphi) * hann;
    }
    const fm1 = goertzelMag(dphi, 11.5, ANALYSIS_RATE);
    const fm2 = goertzelMag(dphi, 17.3, ANALYSIS_RATE);
    const guard = goertzelMag(dphi, 6.0, ANALYSIS_RATE) + goertzelMag(dphi, 14.3, ANALYSIS_RATE) + goertzelMag(dphi, 23.0, ANALYSIS_RATE);
    return (fm1 + fm2) / Math.max(1e-6, guard * .95);
  }
  process(frame12k, time) {
    const obs = this.tracker.process(frame12k, time);
    if (obs.midi === undefined) return obs;
    const recentCues = this.cues.filter((c) => time >= c.start && time <= c.end + .75);
    for (const c of recentCues) {
      const cueMidi = hzToMidi(c.base);
      const ratio = 2 ** ((obs.midi - cueMidi) / 12);
      const harm = Math.round(ratio);
      const isCuePitch = Math.abs(obs.midi - cueMidi) < .65 || (harm >= 2 && harm <= 5 && Math.abs(ratio / harm - 1) < .03);
      if (!isCuePitch) continue;
      if (this.fmCodeStrength(frame12k, c.base) > 1.15) return { level: obs.level };
    }
    return obs;
  }
}

// ---------- Variant 4: Hybrid Tag-Gated Multi-Channel PBFDAF + Beat-Tolerant PitchTracker ----------
class FastFFT {
  constructor(size) {
    this.size = size;
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin(2 * Math.PI * i / size));
    this.rev = new Uint16Array(size);
    for (let i = 1; i < size; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | ((i & 1) * (size >> 1));
  }
  transform(re, im, inverse = false) {
    const n = this.size, rev = this.rev, cos = this.cos, sin = this.sin;
    for (let i = 1; i < n; i++) {
      const j = rev[i];
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    const s = inverse ? 1 : -1;
    for (let w = 2; w <= n; w <<= 1) {
      const h = w >> 1, stride = n / w;
      for (let start = 0; start < n; start += w) {
        for (let k = 0; k < h; k++) {
          const a = start + k, b = a + h, idx = k * stride;
          const c = cos[idx], sn = s * sin[idx];
          const tr = c * re[b] - sn * im[b], ti = sn * re[b] + c * im[b];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
    if (inverse) {
      const inv = 1 / n;
      for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
    }
  }
}

function renderVariant4Cue(base, sound, rate) {
  // Subtle micro-FM (+-4.2 cents at 11.3 + 17.9 Hz): completely imperceptible, zero fake semitones,
  // yet decorrelates stationary headphone unison from speaker reference!
  return renderCleanHarmonicCue(base, sound, rate, (age, f0) => {
    const df = f0 * 0.0024;
    return df * ((1 - Math.cos(2 * Math.PI * 11.3 * age)) / 11.3 + 0.7 * (1 - Math.cos(2 * Math.PI * 17.9 * age)) / 17.9);
  });
}

class HybridEchoCanceller {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.B = 256;
    this.N = 512;
    this.bins = this.N / 2 + 1; // 257
    this.P_LIN = 32; // 32 * 256 / 12000 = 682 ms
    this.P_NL = 16;  // 341 ms for r^2, r^3
    this.fft = new FastFFT(this.N);

    this.X0_re = Array.from({ length: this.P_LIN }, () => new Float64Array(this.bins));
    this.X0_im = Array.from({ length: this.P_LIN }, () => new Float64Array(this.bins));
    this.X1_re = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.X1_im = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.X2_re = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.X2_im = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));

    this.W0_re = Array.from({ length: this.P_LIN }, () => new Float64Array(this.bins));
    this.W0_im = Array.from({ length: this.P_LIN }, () => new Float64Array(this.bins));
    this.W1_re = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.W1_im = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.W2_re = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));
    this.W2_im = Array.from({ length: this.P_NL }, () => new Float64Array(this.bins));

    this.power0 = new Float64Array(this.bins);
    this.power1 = new Float64Array(this.bins);
    this.power2 = new Float64Array(this.bins);

    this.r0Old = new Float32Array(this.B);
    this.r1Old = new Float32Array(this.B);
    this.r2Old = new Float32Array(this.B);
    this.r0Fifo = new Float32Array(CAPTURE_SIZE * 2);
    this.dFifo = new Float32Array(CAPTURE_SIZE * 2);
    this.fifoLen = 0;

    this.cleanRing = new Float32Array(CAPTURE_SIZE);
    this.cleanCursor = 0;
    this.cleanOut = new Float32Array(CAPTURE_SIZE);

    this.fftRe = new Float64Array(this.N);
    this.fftIm = new Float64Array(this.N);
    this.yRe = new Float64Array(this.N);
    this.yIm = new Float64Array(this.N);
    this.yMag = new Float64Array(this.bins);
    this.yMagPeak = new Float64Array(this.bins);
    this.eRe = new Float64Array(this.N);
    this.eIm = new Float64Array(this.N);
    this.tRe = new Float64Array(this.N);
    this.tIm = new Float64Array(this.N);

    this.cues = [];
    this.prevTime = null;
    this.r2Mean = 0;
    this.erle = 1;
    this.echoDetected = false;
    this.blockIdx = 0;
    this.prevDRms = 0;
    this.prevERms = 0;
    this.dtdHold = 0;
    this.lastYRms = 0;
    this.lastERms = 0;
  }

  addCue(meta) {
    const prev = this.cues.at(-1);
    if (prev && prev.cancelledAt === Infinity) prev.cancelledAt = meta.start - .012;
    let samples = meta.reference;
    const rate = meta.referenceRate || this.sampleRate;
    if (samples && rate !== this.sampleRate) {
      const outLen = Math.ceil(samples.length * this.sampleRate / rate);
      const ds = new Float32Array(outLen);
      const ratio = rate / this.sampleRate;
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio, idx = Math.floor(pos), frac = pos - idx;
        ds[i] = (samples[idx] ?? 0) * (1 - frac) + (samples[idx + 1] ?? 0) * frac;
      }
      samples = ds;
    }
    this.cues.push({
      start: meta.start, end: meta.end, cancelledAt: Infinity,
      base: meta.base, samples, rate: this.sampleRate,
    });
    if (this.cues.length > 6) this.cues.shift();
  }

  sampleRef(time) {
    let s = 0;
    for (const c of this.cues) {
      if (!c.samples || time < c.start || time >= c.end) continue;
      const pos = (time - c.start) * c.rate;
      const idx = Math.floor(pos), frac = pos - idx;
      const val = (c.samples[idx] ?? 0) * (1 - frac) + (c.samples[idx + 1] ?? 0) * frac;
      const fade = c.cancelledAt < time ? Math.exp(-(time - c.cancelledAt) / .007) : 1;
      s += val * fade;
    }
    return s;
  }

  pushClean(samples, count) {
    for (let i = 0; i < count; i++) {
      this.cleanRing[this.cleanCursor] = samples[i];
      this.cleanCursor = (this.cleanCursor + 1) % CAPTURE_SIZE;
    }
  }

  loadFFTBlock(oldHalf, newHalf, reOut, imOut) {
    const re = this.fftRe, im = this.fftIm;
    for (let i = 0; i < this.B; i++) { re[i] = oldHalf[i]; re[this.B + i] = newHalf[i]; }
    im.fill(0);
    this.fft.transform(re, im, false);
    for (let k = 0; k < this.bins; k++) { reOut[k] = re[k]; imOut[k] = im[k]; }
  }

  constrainPartition(wRe, wIm) {
    const N = this.N, B = this.B, bins = this.bins;
    const re = this.tRe, im = this.tIm;
    for (let k = 0; k < bins; k++) { re[k] = wRe[k]; im[k] = wIm[k]; }
    for (let k = 1; k < bins - 1; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    this.fft.transform(re, im, true);
    for (let i = B; i < N; i++) re[i] = 0;
    im.fill(0);
    this.fft.transform(re, im, false);
    for (let k = 0; k < bins; k++) { wRe[k] = re[k]; wIm[k] = im[k]; }
  }

  applyResPostFilter(eBlock, yMag, eRms, yRms) {
    if (yRms < 1e-4 && this.yMagPeak[8] < 1e-3) return eBlock;
    const N = this.N, B = this.B, bins = this.bins;
    const re = this.eRe, im = this.eIm;
    re.fill(0); im.fill(0);
    for (let i = 0; i < B; i++) re[B + i] = eBlock[i];
    this.fft.transform(re, im, false);
    // Gentle residual floor: keeps unconverged echo & reverb tail below PitchTracker threshold,
    // while letting any player note > 0.008 pass through!
    const floorRatio = this.erle > 12 ? .06 : this.erle > 4 ? .14 : .32;
    let yMean = 0;
    for (let k = 1; k < bins; k++) yMean += this.yMagPeak[k];
    yMean /= (bins - 1);
    const nlFloor = .05 * yMean;
    for (let k = 0; k < bins; k++) {
      const eMag = Math.hypot(re[k], im[k]);
      const estRes = floorRatio * Math.max(yMag[k], this.yMagPeak[k] * .65) + nlFloor;
      const g = eMag > 1e-10 ? Math.max(0, 1 - estRes / eMag) : 0;
      re[k] *= g; im[k] *= g;
    }
    for (let k = 1; k < bins - 1; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    this.fft.transform(re, im, true);
    const out = new Float32Array(B);
    for (let i = 0; i < B; i++) out[i] = re[B + i];
    return out;
  }

  processBlock(r0Block, dBlock) {
    const B = this.B, N = this.N, bins = this.bins;
    const r1Block = new Float32Array(B), r2Block = new Float32Array(B);
    for (let i = 0; i < B; i++) {
      const v = r0Block[i];
      const v2 = v * v;
      this.r2Mean += .004 * (v2 - this.r2Mean);
      r1Block[i] = v2 - this.r2Mean;
      r2Block[i] = v * v2;
    }

    this.X0_re.unshift(this.X0_re.pop()); this.X0_im.unshift(this.X0_im.pop());
    this.X1_re.unshift(this.X1_re.pop()); this.X1_im.unshift(this.X1_im.pop());
    this.X2_re.unshift(this.X2_re.pop()); this.X2_im.unshift(this.X2_im.pop());

    this.loadFFTBlock(this.r0Old, r0Block, this.X0_re[0], this.X0_im[0]);
    this.loadFFTBlock(this.r1Old, r1Block, this.X1_re[0], this.X1_im[0]);
    this.loadFFTBlock(this.r2Old, r2Block, this.X2_re[0], this.X2_im[0]);

    const yRe = this.yRe, yIm = this.yIm;
    yRe.fill(0); yIm.fill(0);
    for (let p = 0; p < this.P_LIN; p++) {
      const xr = this.X0_re[p], xi = this.X0_im[p], wr = this.W0_re[p], wi = this.W0_im[p];
      for (let k = 0; k < bins; k++) {
        yRe[k] += wr[k] * xr[k] - wi[k] * xi[k];
        yIm[k] += wr[k] * xi[k] + wi[k] * xr[k];
      }
    }
    for (let p = 0; p < this.P_NL; p++) {
      const x1r = this.X1_re[p], x1i = this.X1_im[p], w1r = this.W1_re[p], w1i = this.W1_im[p];
      const x2r = this.X2_re[p], x2i = this.X2_im[p], w2r = this.W2_re[p], w2i = this.W2_im[p];
      for (let k = 0; k < bins; k++) {
        yRe[k] += w1r[k] * x1r[k] - w1i[k] * x1i[k] + w2r[k] * x2r[k] - w2i[k] * x2i[k];
        yIm[k] += w1r[k] * x1i[k] + w1i[k] * x1r[k] + w2r[k] * x2i[k] + w2i[k] * x2r[k];
      }
    }
    for (let k = 0; k < bins; k++) {
      const m = Math.hypot(yRe[k], yIm[k]);
      this.yMag[k] = m;
      this.yMagPeak[k] = Math.max(m, this.yMagPeak[k] * .86);
    }
    for (let k = 1; k < bins - 1; k++) { yRe[N - k] = yRe[k]; yIm[N - k] = -yIm[k]; }
    this.fft.transform(yRe, yIm, true);

    const eBlock = new Float32Array(B);
    let dEnergy = 0, eEnergy = 0, yEnergy = 0, rEnergy = 0;
    for (let i = 0; i < B; i++) {
      const y = yRe[B + i];
      const e = dBlock[i] - y;
      eBlock[i] = e;
      dEnergy += dBlock[i] * dBlock[i];
      eEnergy += e * e;
      yEnergy += y * y;
      rEnergy += r0Block[i] * r0Block[i];
    }

    const refActive = rEnergy > 1e-8 || this.power0[8] > 1e-6;
    for (let k = 0; k < bins; k++) {
      let p0 = 0, p1 = 0, p2 = 0;
      for (let p = 0; p < this.P_LIN; p++) p0 += this.X0_re[p][k] ** 2 + this.X0_im[p][k] ** 2;
      for (let p = 0; p < this.P_NL; p++) {
        p1 += this.X1_re[p][k] ** 2 + this.X1_im[p][k] ** 2;
        p2 += this.X2_re[p][k] ** 2 + this.X2_im[p][k] ** 2;
      }
      this.power0[k] = .6 * this.power0[k] + .4 * p0;
      this.power1[k] = .6 * this.power1[k] + .4 * p1;
      this.power2[k] = .6 * this.power2[k] + .4 * p2;
    }

    const eRe = this.eRe, eIm = this.eIm;
    eRe.fill(0); eIm.fill(0);
    for (let i = 0; i < B; i++) eRe[B + i] = eBlock[i];
    this.fft.transform(eRe, eIm, false);

    const dRms = Math.sqrt(dEnergy / B);
    const yRms = Math.sqrt(yEnergy / B);
    const eRms = Math.sqrt(eEnergy / B);
    this.lastYRms = yRms;
    this.lastERms = eRms;

    // Double-talk & headphone guard:
    // 1. If a loud error jump occurs (eRms > max(prevERms * 2.2, yRms * 0.75) + 0.015), freeze weights for ~400ms (18 blocks)!
    // 2. Only adapt when predicted echo explains signal OR signal clearly exceeds quiet headphone voice (> 0.016)
    const errorJump = this.echoDetected && eRms > Math.max(this.prevERms * 2.2, yRms * .75) + .014;
    if (errorJump) this.dtdHold = 18;
    else if (this.dtdHold > 0) this.dtdHold--;

    let mu0 = 0;
    if (refActive && dRms > 1e-4 && this.dtdHold === 0) {
      const hasSpeakerEcho = yEnergy > dEnergy * .14 || dRms > .016;
      if (hasSpeakerEcho) {
        this.echoDetected = true;
        const erleInst = dEnergy > 1e-10 ? dEnergy / Math.max(eEnergy, 1e-12) : 1;
        this.erle = .78 * this.erle + .22 * erleInst;
        const doubleTalk = this.erle > 3 && eEnergy > yEnergy * .45 && yEnergy > 1e-7;
        mu0 = doubleTalk ? 0 : .52;
      }
    }
    this.prevDRms = dRms;
    this.prevERms = .7 * this.prevERms + .3 * eRms;

    if (mu0 > 0) {
      const reg0 = 1e-4 * this.P_LIN;
      for (let p = 0; p < this.P_LIN; p++) {
        const xr = this.X0_re[p], xi = this.X0_im[p], wr = this.W0_re[p], wi = this.W0_im[p];
        for (let k = 0; k < bins; k++) {
          const step = mu0 / (this.power0[k] + reg0);
          wr[k] += step * (eRe[k] * xr[k] + eIm[k] * xi[k]);
          wi[k] += step * (eIm[k] * xr[k] - eRe[k] * xi[k]);
        }
      }
      const muNL = mu0 * .35;
      const reg1 = 1e-4 * this.P_NL;
      for (let p = 0; p < this.P_NL; p++) {
        const x1r = this.X1_re[p], x1i = this.X1_im[p], w1r = this.W1_re[p], w1i = this.W1_im[p];
        const x2r = this.X2_re[p], x2i = this.X2_im[p], w2r = this.W2_re[p], w2i = this.W2_im[p];
        for (let k = 0; k < bins; k++) {
          const s1 = muNL / (this.power1[k] + reg1);
          w1r[k] += s1 * (eRe[k] * x1r[k] + eIm[k] * x1i[k]);
          w1i[k] += s1 * (eIm[k] * x1r[k] - eRe[k] * x1i[k]);
          const s2 = muNL / (this.power2[k] + reg1);
          w2r[k] += s2 * (eRe[k] * x2r[k] + eIm[k] * x2i[k]);
          w2i[k] += s2 * (eIm[k] * x2r[k] - eRe[k] * x2i[k]);
        }
      }
      this.constrainPartition(this.W0_re[0], this.W0_im[0]);
      this.constrainPartition(this.W0_re[1], this.W0_im[1]);
      for (let j = 0; j < 4; j++) {
        const p = 2 + ((this.blockIdx * 4 + j) % (this.P_LIN - 2));
        this.constrainPartition(this.W0_re[p], this.W0_im[p]);
      }
      const pNl = this.blockIdx % this.P_NL;
      this.constrainPartition(this.W1_re[pNl], this.W1_im[pNl]);
      this.constrainPartition(this.W2_re[pNl], this.W2_im[pNl]);
      this.blockIdx++;
    }

    this.r0Old.set(r0Block);
    this.r1Old.set(r1Block);
    this.r2Old.set(r2Block);

    const cleaned = this.applyResPostFilter(eBlock, this.yMag, eRms, yRms);
    this.pushClean(cleaned, B);
  }

  evaluateTail(tailLen) {
    // Exact causal prediction for pending 1..B-1 samples using current frozen W
    const B = this.B, N = this.N, bins = this.bins;
    const r0Pad = new Float32Array(B), r1Pad = new Float32Array(B), r2Pad = new Float32Array(B);
    for (let i = 0; i < tailLen; i++) {
      const v = this.r0Fifo[i];
      r0Pad[i] = v;
      r1Pad[i] = v * v - this.r2Mean;
      r2Pad[i] = v * v * v;
    }
    const x0r = new Float64Array(bins), x0i = new Float64Array(bins);
    const x1r = new Float64Array(bins), x1i = new Float64Array(bins);
    const x2r = new Float64Array(bins), x2i = new Float64Array(bins);
    this.loadFFTBlock(this.r0Old, r0Pad, x0r, x0i);
    this.loadFFTBlock(this.r1Old, r1Pad, x1r, x1i);
    this.loadFFTBlock(this.r2Old, r2Pad, x2r, x2i);

    const yRe = this.yRe, yIm = this.yIm;
    yRe.fill(0); yIm.fill(0);
    for (let k = 0; k < bins; k++) {
      yRe[k] += this.W0_re[0][k] * x0r[k] - this.W0_im[0][k] * x0i[k] +
                this.W1_re[0][k] * x1r[k] - this.W1_im[0][k] * x1i[k] +
                this.W2_re[0][k] * x2r[k] - this.W2_im[0][k] * x2i[k];
      yIm[k] += this.W0_re[0][k] * x0i[k] + this.W0_im[0][k] * x0r[k] +
                this.W1_re[0][k] * x1i[k] + this.W1_im[0][k] * x1r[k] +
                this.W2_re[0][k] * x2i[k] + this.W2_im[0][k] * x2r[k];
    }
    for (let p = 1; p < this.P_LIN; p++) {
      const xr = this.X0_re[p - 1], xi = this.X0_im[p - 1], wr = this.W0_re[p], wi = this.W0_im[p];
      for (let k = 0; k < bins; k++) {
        yRe[k] += wr[k] * xr[k] - wi[k] * xi[k];
        yIm[k] += wr[k] * xi[k] + wi[k] * xr[k];
      }
    }
    for (let p = 1; p < this.P_NL; p++) {
      const xr1 = this.X1_re[p - 1], xi1 = this.X1_im[p - 1], wr1 = this.W1_re[p], wi1 = this.W1_im[p];
      const xr2 = this.X2_re[p - 1], xi2 = this.X2_im[p - 1], wr2 = this.W2_re[p], wi2 = this.W2_im[p];
      for (let k = 0; k < bins; k++) {
        yRe[k] += wr1[k] * xr1[k] - wi1[k] * xi1[k] + wr2[k] * xr2[k] - wi2[k] * xi2[k];
        yIm[k] += wr1[k] * xi1[k] + wi1[k] * xr1[k] + wr2[k] * xi2[k] + wi2[k] * xr2[k];
      }
    }
    for (let k = 0; k < bins; k++) this.yMag[k] = Math.hypot(yRe[k], yIm[k]);
    for (let k = 1; k < bins - 1; k++) { yRe[N - k] = yRe[k]; yIm[N - k] = -yIm[k]; }
    this.fft.transform(yRe, yIm, true);

    const ePad = new Float32Array(B);
    let eEnergy = 0, yEnergy = 0;
    for (let i = 0; i < tailLen; i++) {
      const y = yRe[B + i];
      const e = this.dFifo[i] - y;
      ePad[i] = e;
      eEnergy += e * e;
      yEnergy += y * y;
    }
    const cleaned = this.applyResPostFilter(ePad, this.yMag, Math.sqrt(eEnergy / tailLen), Math.sqrt(yEnergy / tailLen));
    return cleaned.subarray(0, tailLen);
  }

  process(input, time) {
    const stepSamples = this.prevTime === null
      ? input.length
      : clamp(Math.round((time - this.prevTime) * this.sampleRate), 0, input.length);
    this.prevTime = time;
    const startIdx = input.length - stepSamples;
    const baseTime = time - stepSamples / this.sampleRate;

    for (let i = 0; i < stepSamples; i++) {
      const t = baseTime + (i + .5) / this.sampleRate;
      this.r0Fifo[this.fifoLen] = this.sampleRef(t);
      this.dFifo[this.fifoLen] = input[startIdx + i];
      this.fifoLen++;
      if (this.fifoLen === this.B) {
        this.processBlock(this.r0Fifo.subarray(0, this.B), this.dFifo.subarray(0, this.B));
        this.fifoLen = 0;
      }
    }

    const out = this.cleanOut;
    if (this.fifoLen === 0) {
      out.set(this.cleanRing.subarray(this.cleanCursor));
      out.set(this.cleanRing.subarray(0, this.cleanCursor), CAPTURE_SIZE - this.cleanCursor);
    } else {
      const tailLen = this.fifoLen;
      const keep = CAPTURE_SIZE - tailLen;
      for (let i = 0; i < keep; i++) {
        out[i] = this.cleanRing[(this.cleanCursor + i) % CAPTURE_SIZE];
      }
      const tailClean = this.evaluateTail(tailLen);
      out.set(tailClean, keep);
    }
    return out;
  }
}

class Variant4System {
  constructor() {
    this.name = 'V4 Hybrid-AEC';
    this.aec = new HybridEchoCanceller(ANALYSIS_RATE);
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
    // Patch RingingSpectrum to be beat-tolerant for committed piano Nachklang!
    const origAdvance = this.tracker.ringing.advance.bind(this.tracker.ringing);
    this.tracker.ringing.advance = (time, floor) => {
      const elapsed = this.tracker.ringing.time === null ? 0 : Math.max(0, time - this.tracker.ringing.time);
      this.tracker.ringing.time = time;
      const decay = Math.exp(-elapsed * .52); // slower than 1.05 to bridge beating piano strings
      const minimum = floor * FRAME_SIZE * .22;
      this.tracker.ringing.frequencies.fill(0);
      this.tracker.ringing.active = false;
      for (let i = 0; i < this.tracker.ringing.envelope.length; i++) this.tracker.ringing.envelope[i] *= decay;
      for (const note of this.tracker.ringing.notes) {
        for (const { frequency, low, high } of note.bands) {
          if (this.tracker.ringing.peak(this.tracker.ringing.envelope, frequency) < minimum) continue;
          this.tracker.ringing.active = true;
          for (let i = low; i <= high; i++) {
            const center = i * this.tracker.ringing.binHz;
            if (!this.tracker.ringing.frequencies[i] || Math.abs(center - frequency) < Math.abs(center - this.tracker.ringing.frequencies[i])) {
              this.tracker.ringing.frequencies[i] = frequency;
            }
          }
        }
      }
    };
  }
  renderCue(midi, timbre) {
    return renderVariant4Cue(midiToHz(midi), SOUND[timbre], DEVICE_RATE);
  }
  cue(meta) {
    this.aec.addCue(meta);
    // Notice: do NOT pass `base` to PitchTracker's legacy PlaybackSeparator!
    // PitchTracker runs its unified onset + YIN + RingingSpectrum pipeline on EVERY frame!
    this.tracker.cue({ start: meta.start, end: meta.end, frequencies: meta.frequencies, latency: meta.latency });
  }
  commit(midi) { this.tracker.commit(midi); }
  process(frame12k, time) {
    const clean = this.aec.process(frame12k, time);
    return this.tracker.process(clean, time);
  }
}

class BaselineSystem {
  constructor() {
    this.name = 'Baseline';
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
  }
  renderCue(midi, timbre) {
    return T.renderReference(midiToHz(midi), SOUND[timbre], DEVICE_RATE, ANALYSIS_RATE);
  }
  cue(meta) { this.tracker.cue(meta); }
  commit(midi) { this.tracker.commit(midi); }
  process(frame12k, time) { return this.tracker.process(frame12k, time); }
}

// ---------- Variant 5: Semitone-Safe Cascaded Comb + Live Beat-Tolerant PitchTracker ----------
function playbackPeriod5(base, analysisRate) {
  const maxLag = Math.min(Math.floor(analysisRate * .041), Math.floor(CAPTURE_SIZE / 6.2));
  const preferredCycles = Math.max(4, Math.round(base * .031));
  const fracs = [1 / 3, .37, .63, 2 / 3];
  let bestLag = Math.min(maxLag, Math.max(8, Math.round(analysisRate * (preferredCycles + 1 / 3) / base)));
  let bestScore = -Infinity;
  for (let cycles = Math.max(3, preferredCycles - 3); cycles <= preferredCycles + 3; cycles++) {
    for (const frac of fracs) {
      const candidate = Math.round(analysisRate * (cycles + frac) / base);
      if (candidate < 8 || candidate > maxLag) continue;
      const period = candidate / analysisRate;
      const sep = (offset) => Math.abs(Math.sin(Math.PI * base * 2 ** (offset / 12) * period));
      const minSep = Math.min(sep(0), sep(-1), sep(1), sep(-12), sep(12));
      if (minSep < .55) continue;
      let minSemiCents = Infinity;
      for (const m of [1, 2]) {
        const target = base * m;
        const pos = target * period;
        const lower = Math.max(1, Math.floor(pos));
        const upper = lower + 1;
        for (const gridHz of [lower / period, upper / period]) {
          for (const semi of [-1, 1]) {
            const neighbor = target * 2 ** (semi / 12);
            const cents = Math.abs(1200 * Math.log2(gridHz / neighbor));
            minSemiCents = Math.min(minSemiCents, cents);
          }
        }
      }
      const clearanceBonus = Math.min(45, minSemiCents) / 45;
      const penalty = minSemiCents < 35 ? (35 - minSemiCents) * .05 : 0;
      const score = minSep + .35 * clearanceBonus - penalty - .04 * Math.abs(cycles - preferredCycles);
      if (score > bestScore) {
        bestScore = score;
        bestLag = candidate;
      }
    }
  }
  return bestLag / analysisRate;
}

function renderReference5(base, sound, sampleRate, analysisRate = sampleRate) {
  const duration = sound.partials[0][2];
  const samples = new Float32Array(Math.ceil(sampleRate * duration));
  const period = playbackPeriod5(base, analysisRate);
  const components = sound.partials.map(([multiple, amplitude, decay]) => {
    const target = base * multiple;
    const position = target * period;
    const lower = Math.max(1, Math.floor(position));
    const upper = lower + 1;
    const lowHz = lower / period, highHz = upper / period;
    const slopeLow = lowHz * Math.sin(2 * Math.PI * (lowHz - target) / base);
    const slopeHigh = highHz * Math.sin(2 * Math.PI * (highHz - target) / base);
    const denominator = slopeHigh - slopeLow;
    const fraction = clamp(Math.abs(denominator) > 1e-10 ? -slopeLow / denominator :
      Math.log(position / lower) / Math.log(upper / lower), 0, 1);
    return {
      amplitude, decay, low: 2 * Math.PI * lower / period,
      high: 2 * Math.PI * upper / period,
      lowGain: Math.sqrt(1 - fraction), highGain: Math.sqrt(fraction),
    };
  });
  for (let i = 0; i < samples.length; i++) {
    const age = i / sampleRate;
    const attack = Math.min(1, age / sound.attack);
    const release = clamp((duration - age) / .18, 0, 1);
    for (const component of components) {
      const { amplitude, decay, low, high, lowGain, highGain } = component;
      samples[i] += amplitude * (lowGain * Math.sin(low * age) + highGain * Math.sin(high * age)) *
        attack * release * (.38 + .62 * Math.exp(-age * 2.0 / decay));
    }
  }
  return samples;
}

class Separator5 {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.sources = [];
    this.owned = new Map();
    this.clean = new Float32Array(FRAME_SIZE);
    this.previous = new Float32Array(FRAME_SIZE);
    this.cascaded = new Float32Array(CAPTURE_SIZE);
    this.input = null;
    this.unowned = new Float32Array(CAPTURE_SIZE);
    this.lastTime = null;
  }

  begin(start, end, base, latency) {
    this.sources = this.sources.filter(source => source.until >= start && source.base !== base);
    if (base) {
      for (const old of this.sources) old.until = Math.min(old.until, start + latency + .75);
      this.sources.push({ base, period: playbackPeriod5(base, this.sampleRate), start, until: end + latency + 1.2 });
    }
  }

  combFilter(src, out, lag, startIdx, count) {
    const i1 = Math.floor(lag), f1 = lag - i1;
    const i2 = Math.floor(2 * lag), f2 = 2 * lag - i2;
    let residualEnergy = 0;
    for (let i = 0; i < count; i++) {
      const j = startIdx + i;
      if (j < i2 + 1) { out[i] = src[j]; continue; }
      const prev = src[j - i1] + f1 * (src[j - i1 - 1] - src[j - i1]);
      const older = src[j - i2] + f2 * (src[j - i2 - 1] - src[j - i2]);
      const value = (src[j] - 2 * prev + older) / 3;
      out[i] = value;
      residualEnergy += value * value;
    }
    return residualEnergy * 9;
  }

  instrument(input, time) {
    this.sources = this.sources.filter(source => source.until >= time);
    const current = this.sources.at(-1);
    this.unfiltered = input;
    if (current && this.owned.size) {
      this.unowned.set(input);
      for (const [midi, entry] of this.owned) {
        if (entry.quietSince !== null || entry.reattacked) continue;
        const base = midiToHz(midi);
        for (let harmonic = 1; harmonic <= 8 && harmonic * base < this.sampleRate * .47; harmonic++) {
          this.removeHeldPartial(this.unowned, harmonic * base);
        }
      }
      input = this.unowned;
    }
    this.input = input;
    const frame = input.subarray(input.length - FRAME_SIZE);
    this.active = [];
    let rawEnergy = 0;
    const start = input.length - FRAME_SIZE;
    for (let i = 0; i < FRAME_SIZE; i++) rawEnergy += this.unfiltered[start + i] ** 2;
    this.rawLevel = Math.sqrt(rawEnergy / FRAME_SIZE);

    // Build active sources; cascade fading previous cues before newest cue
    const activeReady = [];
    for (const source of this.sources) {
      if (time >= source.start) activeReady.push(source);
    }
    if (!activeReady.length) return frame;

    this.active = activeReady;
    let work = input;
    if (activeReady.length > 1) {
      // Cascade previous active source(s) across full CAPTURE_SIZE so evidence() sees clean previous-cue-free signal
      this.cascaded.set(input);
      for (let s = 0; s < activeReady.length - 1; s++) {
        const prevSrc = activeReady[s];
        const lag = prevSrc.period * this.sampleRate;
        const tmp = new Float32Array(CAPTURE_SIZE);
        this.combFilter(this.cascaded, tmp, lag, 0, CAPTURE_SIZE);
        this.cascaded.set(tmp);
      }
      work = this.cascaded;
      this.evidenceInput = this.cascaded;
    } else {
      this.evidenceInput = input;
    }

    const newest = activeReady.at(-1);
    const lag = newest.period * this.sampleRate;
    const residualEnergy = this.combFilter(work, this.previous, lag, start, FRAME_SIZE);
    if (rawEnergy > MIN_SIGNAL ** 2 * FRAME_SIZE && residualEnergy < rawEnergy * 1.8) newest.heard = true;
    if (residualEnergy < rawEnergy * .002) this.clean.fill(0);
    else this.clean.set(this.previous);
    return this.clean;
  }

  removeHeldPartial(signal, frequency) {
    const angular = 2 * Math.PI * frequency / this.sampleRate;
    const center = 2 * Math.cos(angular);
    const width = Math.sin(angular) / 39;
    const scale = 1 / (1 + width);
    const damped = (1 - width) * scale;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < signal.length; i++) {
      const x = signal[i];
      const y = scale * (x - center * (x1 - y1) + x2) - damped * y2;
      signal[i] = y;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
  }

  evidence(hz, source, input = this.evidenceInput || this.input) {
    const lag = Math.round(source.period * this.sampleRate);
    const count = 4, start = input.length - count * lag;
    if (start < 0) return null;
    const angle = 2 * Math.PI * hz / this.sampleRate, step = angle * lag;
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const re = [0, 0, 0, 0], im = [0, 0, 0, 0];
    let c = 1, s = 0;
    for (let j = 0; j < lag; j++) {
      for (let k = 0; k < count; k++) {
        const v = input[start + k * lag + j];
        re[k] += v * c; im[k] -= v * s;
      }
      const nc = c * cs - s * sn; s = s * cs + c * sn; c = nc;
    }
    let energy = 0, mag = 0, real = 0, imag = 0, min = Infinity, max = 0;
    for (let k = 0; k < 3; k++) {
      re[k] = re[k + 1] - re[k]; im[k] = im[k + 1] - im[k];
      const a = Math.hypot(re[k], im[k]); min = Math.min(min, a); max = Math.max(max, a); energy += a;
    }
    if (min < max * .22) return null;
    for (let k = 0; k < 2; k++) {
      const x = re[k], y = im[k], u = re[k + 1], v = im[k + 1];
      real += x * u + y * v; imag += x * v - y * u; mag += Math.hypot(x, y) * Math.hypot(u, v);
    }
    if (!mag || Math.hypot(real, imag) < mag * .87) return null;
    const measured = Math.atan2(imag, real);
    const phase = measured + 2 * Math.PI * Math.round((step - measured) / (2 * Math.PI));
    const freq = phase * this.sampleRate / (2 * Math.PI * lag);
    if (freq <= 0 || Math.abs(freq - hz) > Math.max(3, hz * .012)) return null;
    const gain = 2 * Math.abs(Math.sin(.5 * measured));
    if (gain < .22 || gain < 1.12 && Math.hypot(real, imag) < mag * .96) return null;
    return { hz: freq, amp: 2 * energy / (3 * lag * gain), phase: Math.atan2(im[2], re[2]) };
  }

  score(input, time, tracker) {
    if (!this.active?.length) return null;
    const source = this.active.at(-1), fft = tracker.spectrum;
    const previousLevel = source.level;
    source.level = this.rawLevel;
    const dt = this.lastTime === null ? .018 : Math.max(0, time - this.lastTime);
    this.lastTime = time;
    if (this.active.length > 1 && time - source.start < 4 * source.period) return { level: this.rawLevel };

    fft.read(input);
    const floor = Math.max(MIN_SIGNAL, tracker.noise * 1.8);
    tracker.previousSpectrum.set(fft.magnitudes);
    tracker.ringing.advance(time, floor);
    if (tracker.ringing.active) tracker.ringing.follow(fft.magnitudes);

    const candidates = tracker.ringing.rankPitches(fft.magnitudes, MIN_SIGNAL).slice(0, 10);
    const values = [];
    for (const [midi, held] of this.owned) {
      held.level *= Math.exp(-dt * .65);
      let audible = false;
      let h1Amp = 0;
      let h234Amp = 0;
      for (let harmonic = 1; harmonic <= 8; harmonic++) {
        const frequency = midiToHz(midi) * harmonic;
        if (frequency >= this.sampleRate * .47) break;
        const preferred = this.evidence(frequency, source, this.unfiltered);
        const sameReference = held.source === source;
        const nominal = sameReference && Math.abs(midi - Math.round(midi)) > .10 &&
          this.evidence(midiToHz(Math.round(midi)) * harmonic, source, this.unfiltered);
        const minimum = Math.max(MIN_SIGNAL * 2, this.rawLevel * .028);
        if (preferred && preferred.amp > minimum &&
            (sameReference || Math.abs(preferred.hz - frequency) < frequency * .009) ||
            nominal && nominal.amp > minimum) {
          audible = true;
          if (preferred) {
            if (harmonic === 1) h1Amp = preferred.amp;
            else if (harmonic <= 4) h234Amp += preferred.amp;
          }
        }
      }
      // Detect genuine re-attack on an owned ringing piano note vs slow beating swell
      if (time - held.committedAt > .22 && h1Amp > MIN_SIGNAL * 8) {
        const phaseBreakReturn = held.prevH1 === 0 && h234Amp > (held.h234Base || 0) * 1.35;
        const jointSwell = held.prevAmp > MIN_SIGNAL * 4 && h1Amp > held.prevAmp * 1.24 &&
          h234Amp > (held.h234Base || 0) * 1.45;
        if (phaseBreakReturn || jointSwell) {
          this.owned.delete(midi);
          continue;
        }
      }
      held.prevH1 = h1Amp;
      if (h1Amp > 0) {
        held.prevAmp = .90 * (held.prevAmp || h1Amp) + .10 * h1Amp;
        held.level = Math.max(held.level, h1Amp);
      } else {
        held.prevAmp = (held.prevAmp || 0) * Math.exp(-dt * 1.5);
      }
      held.h234Base = held.h234Base === undefined ? h234Amp : .88 * held.h234Base + .12 * h234Amp;
      held.quietSince = audible ? null : held.quietSince ?? time;
      if (held.quietSince !== null && time - held.quietSince > .85) this.owned.delete(midi);
    }

    const seen = new Set();
    for (const candidate of candidates) {
      const key = Math.round(candidate.midi);
      if (seen.has(key)) continue;
      seen.add(key);
      const f = midiToHz(candidate.midi);
      if (f < 52) continue; // reject sub-musical 50 Hz mains hum
      const e = this.evidence(f, source);
      if (!e || e.amp < Math.max(MIN_SIGNAL * 1.1, this.rawLevel * .055)) continue;
      if (e.hz < 52) continue;
      const phaseOffset = Math.abs(Math.sin(Math.PI * e.hz * source.period));
      if (phaseOffset < .23) continue;
      const midi = hzToMidi(e.hz);
      // Reject stationary ambient hum / steady tones already absorbed in background (unless continuing an active vote)
      const continuingVote = this.vote && Math.abs(this.vote.midi - midi) < .5;
      if (!continuingVote) {
        const nowPeak = tracker.ringing.peak(fft.magnitudes, e.hz);
        const bgPeak = tracker.ringing.peak(tracker.background, e.hz);
        if (bgPeak > floor * FRAME_SIZE * .20 && nowPeak < bgPeak * 1.38) continue;
      }
      const competingSources = this.active.slice(0, -1).filter((other) => {
        const ratio = e.hz / other.base;
        const partial = Math.round(ratio);
        return partial > 0 && Math.abs(ratio / partial - 1) < .083 && other.period !== source.period;
      });
      if (competingSources.some(other => Math.abs(Math.sin(Math.PI * e.hz * other.period)) < .15)) continue;
      const clashesWithPrevious = competingSources.some((other) => {
        const observation = this.evidence(f, other, this.input);
        return !observation || Math.abs(hzToMidi(observation.hz) - midi) > .33;
      });
      if (clashesWithPrevious) {
        const overtone = this.evidence(2 * e.hz, source);
        if (!overtone || overtone.amp < Math.max(this.rawLevel * .055, e.amp * .12) ||
            Math.abs(overtone.hz / (2 * e.hz) - 1) > .005) continue;
      }
      if ([...this.owned.keys()].some(m => {
        const ratio = 2 ** ((midi - m) / 12), h = Math.round(ratio);
        return h >= 1 && h <= 8 && Math.abs(ratio / h - 1) < .031;
      })) continue;
      const score = e.amp * (1 + Math.min(.6, candidate.score / (fft.size * Math.max(e.amp, .0001))));
      values.push({ midi, score, phase: e.phase, hz: e.hz, amp: e.amp });
    }
    values.sort((a, b) => b.score - a.score);
    const previous = this.vote;
    if (this.active.length === 1 && !this.owned.size && previous && this.rawLevel > previousLevel * 2) {
      const samples = Math.ceil(this.sampleRate * .008);
      const timeBeforeReflection = time - samples / this.sampleRate;
      const earlier = this.evidence(previous.hz, source, this.evidenceInput.subarray(0, -samples));
      if (earlier && timeBeforeReflection > previous.time && earlier.amp > Math.max(MIN_SIGNAL * 1.1, previousLevel * .055) &&
          Math.abs(hzToMidi(earlier.hz) - previous.midi) < .20 &&
          Math.cos(earlier.phase - previous.phase - Math.PI * (earlier.hz + previous.hz) * (timeBeforeReflection - previous.time)) >= .75) {
        const stableFor = timeBeforeReflection - previous.start + source.period;
        if (stableFor >= .062) return { midi: previous.midi, stableFor, level: this.rawLevel };
      }
    }
    const loudest = values[0];
    if (!loudest) {
      this.vote = null;
      // Continuously adapt background & noise floor when no active attack vote is in progress
      for (let i = 0; i < fft.magnitudes.length; i++) {
        const delta = fft.magnitudes[i] - tracker.background[i];
        tracker.background[i] += delta * (delta < 0 ? .22 : .075);
      }
      if (this.rawLevel < floor * 2.5) tracker.learnNoise(this.rawLevel);
      return { level: this.rawLevel };
    }
    const best = values.find(candidate => {
      const ratio = loudest.hz / candidate.hz;
      const partial = Math.round(ratio);
      return partial >= 2 && partial <= 5 && Math.abs(ratio / partial - 1) < .009 &&
        candidate.amp > loudest.amp * .42;
    }) ?? loudest;
    const phaseChange = previous && best.phase - previous.phase - Math.PI * (best.hz + previous.hz) * (time - previous.time);
    if (!previous || Math.abs(previous.midi - best.midi) > .50 || time - previous.time > .07 ||
        Math.cos(phaseChange) < .75) {
      this.vote = { ...best, start: time, time };
    } else {
      this.vote = { ...best, midi: .55 * previous.midi + .45 * best.midi, start: previous.start, time };
    }
    return { midi: this.vote.midi, stableFor: time - this.vote.start + source.period, level: this.rawLevel, amp: best.amp };
  }
}

class Variant5System {
  constructor() {
    this.name = 'V5 Clean-Comb';
    this.tracker = new T.PitchTracker(ANALYSIS_RATE);
    this.tracker.separator = new Separator5(ANALYSIS_RATE);
    // Beat-tolerant RingingSpectrum decay (0.62 vs 1.05) + live tracking
    const ring = this.tracker.ringing;
    ring.advance = (time, floor) => {
      const elapsed = ring.time === null ? 0 : Math.max(0, time - ring.time);
      ring.time = time;
      const decay = Math.exp(-elapsed * .62);
      const minimum = floor * FRAME_SIZE * .22;
      ring.frequencies.fill(0);
      ring.active = false;
      for (let i = 0; i < ring.envelope.length; i++) ring.envelope[i] *= decay;
      for (const note of ring.notes) {
        for (const { frequency, low, high } of note.bands) {
          if (ring.peak(ring.envelope, frequency) < minimum) continue;
          ring.active = true;
          for (let i = low; i <= high; i++) {
            const center = i * ring.binHz;
            if (!ring.frequencies[i] || Math.abs(center - frequency) < Math.abs(center - ring.frequencies[i])) {
              ring.frequencies[i] = frequency;
            }
          }
        }
      }
    };
    this.lastTime = 0;
  }
  renderCue(midi, timbre) {
    return renderReference5(midiToHz(midi), SOUND[timbre], DEVICE_RATE, ANALYSIS_RATE);
  }
  cue(meta) { this.tracker.cue(meta); }
  commit(midi) {
    const level = this.tracker.separator.vote?.amp || this.tracker.separator.rawLevel || MIN_SIGNAL * 4;
    // Remember raw unfiltered spectrum for RingingSpectrum so expiry handoff matches raw signal
    const unfiltered = this.tracker.separator.unfiltered;
    if (unfiltered) {
      this.tracker.spectrum.read(unfiltered.subarray(unfiltered.length - FRAME_SIZE));
      this.tracker.previousSpectrum.set(this.tracker.spectrum.magnitudes);
    }
    this.tracker.commit(midi);
    const held = this.tracker.separator.owned.get(midi);
    if (held) {
      held.level = level;
      held.prevAmp = level;
      held.committedAt = this.lastTime;
    }
  }
  process(frame12k, time) {
    this.lastTime = time;
    const wasActive = this.tracker.separator.active?.length > 0;
    const obs = this.tracker.process(frame12k, time);
    if (wasActive && !this.tracker.separator.active?.length) {
      // Smoothly resync background/previousSpectrum from unfiltered frame on separator expiry
      this.tracker.spectrum.read(frame12k.subarray(frame12k.length - FRAME_SIZE));
      this.tracker.previousSpectrum.set(this.tracker.spectrum.magnitudes);
      this.tracker.background.set(this.tracker.spectrum.magnitudes);
      this.tracker.clearAttack();
    }
    return obs;
  }
}

// ---------- Scenario Runner ----------
function runScenario(makeSystem, { roomKind, cuesSpec, playersSpec = [], ambientFn = null, duration = 2.6, timbre = 'felt' }) {
  const sys = makeSystem();
  const room = makeRoomModel(roomKind);
  const hp = biquad('highpass', 36, DEVICE_RATE);
  const lp = biquad('lowpass', Math.min(3900, DEVICE_RATE * .19), DEVICE_RATE);
  const hfLp = room.hfDamping ? biquad('lowpass', 4200, DEVICE_RATE) : null;

  const activeCues = [];
  let nextCueIdx = 0;
  const scheduledCues = cuesSpec.map(c => ({ ...c }));
  const players = playersSpec.map(p => makePlayer(p));
  const accepted = [];

  function triggerCue(spec, now) {
    if (activeCues.length) activeCues.at(-1).cancelledAt = now;
    const samples = sys.renderCue(spec.midi, spec.timbre || timbre);
    const start = now + .012;
    const end = start + samples.length / DEVICE_RATE;
    const base = midiToHz(spec.midi);
    const frequencies = SOUND[spec.timbre || timbre].partials.map(([m]) => base * m);
    const cueObj = { midi: spec.midi, start, end, samples, cancelledAt: Infinity };
    activeCues.push(cueObj);
    sys.cue({ start, end, base, frequencies, latency: .015, reference: samples, referenceRate: DEVICE_RATE });
    return cueObj;
  }

  let currentCue = triggerCue(scheduledCues[nextCueIdx++], .128);
  const ring12k = new Float32Array(CAPTURE_SIZE);
  const frame12k = new Float32Array(CAPTURE_SIZE);
  const ring48k = new Float32Array(4096);
  const pre48k = new Float32Array(4096);
  const hop = Math.round(ANALYSIS_RATE * ANALYSIS_INTERVAL);
  let idx12k = 0, idx48k = 0, frameEnd = FRAME_SIZE, sum = 0;
  let agcGain = 1, agcEnv = 0;
  const driftFactor = room.driftPpm ? 1 + room.driftPpm * 1e-6 : 1;

  for (let n = 0; n < duration * DEVICE_RATE; n++) {
    const time = n / DEVICE_RATE;
    while (nextCueIdx < scheduledCues.length && scheduledCues[nextCueIdx].at <= time) {
      currentCue = triggerCue(scheduledCues[nextCueIdx++], time);
    }

    let spk = 0;
    for (let tIdx = 0; tIdx < room.taps.length; tIdx++) {
      const [delay, gain] = room.taps[tIdx];
      const emittedAt = time * driftFactor - delay;
      for (const c of activeCues) {
        if (emittedAt < c.start || emittedAt >= c.end) continue;
        const vg = Math.exp(-Math.max(0, emittedAt - c.cancelledAt) / .007);
        let val = gain * vg * readSample(c.samples, (emittedAt - c.start) * DEVICE_RATE);
        if (hfLp && tIdx > 3) val = hfLp(val);
        spk += val;
      }
    }
    if (room.saturation) spk = room.saturation * Math.tanh(spk / room.saturation);
    if (room.asymmetric) spk = spk + 4 * spk * spk;
    if (room.filter) spk = room.filter(spk);

    let mic = spk;
    for (const p of players) mic += p.sample(time);
    if (ambientFn) mic += ambientFn(time);

    if (room.agc) {
      const a2 = mic * mic;
      agcEnv += (a2 > agcEnv ? .0021 : .00017) * (a2 - agcEnv); // 10ms attack, 120ms release
      const targetGain = Math.min(2.2, .05 / (Math.sqrt(agcEnv) + .022));
      agcGain += .001 * (targetGain - agcGain);
      mic *= agcGain;
    }

    ring48k[idx48k++ % ring48k.length] = mic;
    sum += lp(hp(mic));
    if ((n + 1) % STRIDE) continue;

    ring12k[idx12k++ % ring12k.length] = sum / STRIDE;
    sum = 0;
    if (idx12k < frameEnd) continue;
    frameEnd += hop;

    const frameTime = (n + 1) / DEVICE_RATE;
    if (frameTime < currentCue.start) continue;
    const c12 = idx12k % ring12k.length;
    frame12k.set(ring12k.subarray(c12));
    frame12k.set(ring12k.subarray(0, c12), ring12k.length - c12);

    const c48 = idx48k % ring48k.length;
    pre48k.set(ring48k.subarray(c48));
    pre48k.set(ring48k.subarray(0, c48), ring48k.length - c48);

    const obs = sys.process(frame12k, frameTime, pre48k);
    if (obs.midi === undefined) continue;
    const ans = checkAnswer(currentCue.midi, obs.midi);
    if (ans === 'uncertain' || obs.stableFor < (ans === 'correct' ? .062 : .108)) continue;
    accepted.push({ time: frameTime, midi: obs.midi, target: currentCue.midi, answer: ans, cueIdx: nextCueIdx - 1 });
    sys.commit(obs.midi);
    if (nextCueIdx < scheduledCues.length && scheduledCues[nextCueIdx].onAnswer) {
      currentCue = triggerCue(scheduledCues[nextCueIdx++], frameTime);
    }
  }
  return accepted;
}

// ---------- Define Torture Suite ----------
const tests = [];
const addEchoTest = (id, label, spec) => tests.push({ id, group: 'Echo-Only', spec, verify: (ev) => ev.length === 0 });
const addPlayerTest = (id, label, spec, expectedMidi, onset, maxLat = .26) => tests.push({
  id, group: 'Player', spec,
  verify: (ev) => ev.length >= 1 && Math.abs(ev[0].midi - expectedMidi) < .42 && ev[0].time >= onset && ev[0].time - onset < maxLat,
});

// S1: Laptop across user's problem notes E4, F4, H4, C5, D4, A3
for (const [noteName, midi] of [['E4', 64], ['F4', 65], ['H4', 71], ['C5', 72], ['D4', 62], ['A3', 57]]) {
  addEchoTest(`S1-${noteName}`, `Laptop echo ${noteName}`, { roomKind: 'laptop', cuesSpec: [{ midi }], duration: 2.0 });
}
// S2: Dense reverb
addEchoTest('S2-E4', 'Dense reverb E4', { roomKind: 'denseReverb', cuesSpec: [{ midi: 64 }], duration: 2.4 });
addEchoTest('S2-H4', 'Dense reverb H4', { roomKind: 'denseReverb', cuesSpec: [{ midi: 71 }], duration: 2.4 });
// S3: Phone & Bluetooth
addEchoTest('S3-Phone', 'Phone speaker E4', { roomKind: 'phoneSpeaker', cuesSpec: [{ midi: 64 }], duration: 2.0 });
addEchoTest('S3-BT', 'Bluetooth HFP E4', { roomKind: 'bluetoothHfp', cuesSpec: [{ midi: 64 }], duration: 2.0 });
// S4: Clipped & Asymmetric
addEchoTest('S4-Clip', 'Clipped E4', { roomKind: 'clipped', cuesSpec: [{ midi: 64 }], duration: 2.4 });
addEchoTest('S4-Asym', 'Asymmetric H4', { roomKind: 'asymmetric', cuesSpec: [{ midi: 71 }], duration: 2.4 });
// S5: AGC
addEchoTest('S5-AGC', 'AGC laptop E4', { roomKind: 'agc', cuesSpec: [{ midi: 64 }], duration: 2.2 });
// S6: Clock drift
addEchoTest('S6-Drift', 'Clock drift +80ppm E4', { roomKind: 'clockDrift', cuesSpec: [{ midi: 64 }], duration: 2.2 });
// S7: Rapid minor-second transition E4->F4 and H4->C5 (player answers note 1 -> note 2 fires over reverb -> MUST NOT self-trigger!)
for (const [pair, m1, m2] of [['E4->F4', 64, 65], ['H4->C5', 71, 72]]) {
  tests.push({
    id: `S7-${pair}`, group: 'Minor2nd-Switch',
    spec: {
      roomKind: 'denseReverb',
      cuesSpec: [{ midi: m1 }, { midi: m2, onAnswer: true }],
      playersSpec: [{ midi: m1, start: .32, hold: .35, level: .06 }],
      duration: 2.6,
    },
    verify: (ev) => ev.length === 1 && Math.abs(ev[0].midi - m1) < .42,
  });
}

// P1: Unison during loud cue
addPlayerTest('P1-Lap', 'Laptop unison E4', { roomKind: 'laptop', cuesSpec: [{ midi: 64 }], playersSpec: [{ midi: 64, start: .30, hold: .6, level: .06 }] }, 64, .30);
addPlayerTest('P1-Rev', 'Dense reverb unison E4', { roomKind: 'denseReverb', cuesSpec: [{ midi: 64 }], playersSpec: [{ midi: 64, start: .35, hold: .6, level: .06 }] }, 64, .35);
addPlayerTest('P1-Clip', 'Clipped unison E4', { roomKind: 'clipped', cuesSpec: [{ midi: 64 }], playersSpec: [{ midi: 64, start: .30, hold: .6, level: .06 }] }, 64, .30);

// P2: Early quiet voice (0ms & 27ms)
addPlayerTest('P2-HP0', 'Early quiet HP 0ms', { roomKind: 'headphones', cuesSpec: [{ midi: 60 }], playersSpec: [{ midi: 60, start: .140, hold: .65, level: .009, layout: 'voice' }] }, 60, .140);
addPlayerTest('P2-Mild27', 'Early quiet Mild 27ms', { roomKind: 'mild', cuesSpec: [{ midi: 64 }], playersSpec: [{ midi: 64, start: .167, hold: .65, level: .009, layout: 'voice' }] }, 64, .167);
addPlayerTest('P2-Clip0', 'Early quiet Clipped 0ms', { roomKind: 'clipped', cuesSpec: [{ midi: 67 }], playersSpec: [{ midi: 67, start: .140, hold: .65, level: .009, layout: 'voice' }] }, 67, .140);

// P3: Neighboring semitone & octaves during cue
addPlayerTest('P3-F4@E4', 'F4 during E4', { roomKind: 'laptop', cuesSpec: [{ midi: 64 }], playersSpec: [{ midi: 65, start: .35, hold: .5, level: .05 }] }, 65, .35);
addPlayerTest('P3-C5@H4', 'C5 during H4', { roomKind: 'laptop', cuesSpec: [{ midi: 71 }], playersSpec: [{ midi: 72, start: .35, hold: .5, level: .05 }] }, 72, .35);
addPlayerTest('P3-C3@C4', 'C3 octave during C4', { roomKind: 'clipped', cuesSpec: [{ midi: 60 }], playersSpec: [{ midi: 48, start: .45, hold: .5, level: .05 }] }, 48, .45);

// N1..N4: Piano Nachklang & Ambient
tests.push({
  id: 'N1-G4->E4-silent', group: 'Nachklang',
  spec: {
    roomKind: 'laptop',
    cuesSpec: [{ midi: 67 }, { midi: 64, onAnswer: true }],
    playersSpec: [{ midi: 67, start: .32, hold: 3.8, level: .24, layout: 'piano' }],
    duration: 4.1,
  },
  verify: (ev) => ev.length === 1 && Math.abs(ev[0].midi - 67) < .42,
});
tests.push({
  id: 'N2-G4->E4-play', group: 'Nachklang',
  spec: {
    roomKind: 'laptop',
    cuesSpec: [{ midi: 67 }, { midi: 64, onAnswer: true }],
    playersSpec: [
      { midi: 67, start: .32, hold: 3.5, level: .20, layout: 'piano' },
      { midi: 64, start: 1.25, hold: .7, level: .045, layout: 'piano' },
    ],
    duration: 2.5,
  },
  verify: (ev) => ev.length === 2 && Math.abs(ev[0].midi - 67) < .42 && Math.abs(ev[1].midi - 64) < .42 && ev[1].time - 1.25 < .28,
});
tests.push({
  id: 'N3-A3+hum', group: 'Nachklang',
  spec: {
    roomKind: 'laptop',
    cuesSpec: [{ midi: 57 }, { midi: 60, onAnswer: true }],
    playersSpec: [{ midi: 57, start: .32, hold: 3.5, level: .22, layout: 'piano' }],
    ambientFn: (t) => .0015 * (sine(50 * t) + .7 * sine(100 * t) + .4 * sine(150 * t) + .3 * sine(220 * t)),
    duration: 3.8,
  },
  verify: (ev) => ev.length === 1 && Math.abs(ev[0].midi - 57) < .42,
});
tests.push({
  id: 'N4-G4-reattack', group: 'Nachklang',
  spec: {
    roomKind: 'laptop',
    cuesSpec: [{ midi: 67 }, { midi: 67, onAnswer: true }],
    playersSpec: [
      { midi: 67, start: .32, hold: .92, level: .18, layout: 'piano' },
      { midi: 67, start: 1.25, hold: .6, level: .08, layout: 'piano' },
    ],
    duration: 2.2,
  },
  verify: (ev) => ev.length === 2 && ev[1].time >= 1.25 && ev[1].time - 1.25 < .28,
});

// ---------- Tone Purity Analysis ----------
function measureTonePurity(sys) {
  const f4 = 349.2282314330039;
  const samples = sys.renderCue(64, 'felt'); // E4
  const N = 16384;
  const seg = samples.subarray(Math.floor(DEVICE_RATE * .05), Math.floor(DEVICE_RATE * .05) + N);
  const win = Float64Array.from({ length: N }, (_, i) => seg[i] * (.5 - .5 * Math.cos(2 * Math.PI * i / (N - 1))));
  let pwr = 0;
  for (let i = 0; i < N; i++) pwr += win[i] * win[i];
  const refAmp = Math.SQRT2 * Math.sqrt(pwr / N);
  let maxSemi = 0;
  for (let cents = -15; cents <= 15; cents += 5) {
    const f = f4 * 2 ** (cents / 1200);
    maxSemi = Math.max(maxSemi, goertzelMag(win, f, DEVICE_RATE) * 2);
  }
  const semiDb = 20 * Math.log10(Math.max(1e-8, maxSemi) / Math.max(1e-8, refAmp));
  return { semiDb: Number(semiDb.toFixed(1)) };
}

// ---------- Execute Benchmark ----------
const systems = [
  () => new BaselineSystem(),
  () => new Variant1System(),
  () => new Variant2System(),
  () => new Variant3System(),
  () => new Variant4System(),
  () => new Variant5System(),
];

const t0 = performance.now();
for (const makeSys of systems) {
  const sys = makeSys();
  const purity = measureTonePurity(sys);
  const groupStats = { 'Echo-Only': [0, 0], 'Minor2nd-Switch': [0, 0], 'Player': [0, 0], 'Nachklang': [0, 0] };
  const fails = [];
  for (const t of tests) {
    const ev = runScenario(makeSys, t.spec);
    const ok = t.verify(ev);
    groupStats[t.group][1]++;
    if (ok) groupStats[t.group][0]++;
    else fails.push(`${t.id}(${ev.map(e => `${e.midi.toFixed(1)}@${Math.round(e.time * 1000)}ms`).join(',') || 'none'})`);
  }
  const totalPass = Object.values(groupStats).reduce((a, [p]) => a + p, 0);
  console.log(`${sys.name.padEnd(15)} | Total ${totalPass}/${tests.length} | Echo ${groupStats['Echo-Only'].join('/')} | Min2 ${groupStats['Minor2nd-Switch'].join('/')} | Player ${groupStats['Player'].join('/')} | Nachklang ${groupStats['Nachklang'].join('/')} | F4-leak ${purity.semiDb} dBc`);
  if (fails.length) console.log(`  Fails: ${fails.join(' | ')}`);
}
console.log(`Elapsed: ${((performance.now() - t0) / 1000).toFixed(2)}s`);
