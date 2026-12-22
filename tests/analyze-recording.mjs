import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const RECORDINGS_DIR = path.join(ROOT, 'tests', 'recordings');

export function readDiagnosticWav(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${filePath}: not a valid RIFF/WAVE file`);
  }
  let offset = 12;
  let sampleRate = 0;
  let encoding = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataStart = 0;
  let dataSize = 0;
  let micWindows = new Float32Array(0);
  let refWindows = new Float32Array(0);
  let meta = null;

  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + size > buf.length) throw new Error(`${filePath}: truncated ${id} chunk`);
    if (id === 'fmt ') {
      if (size < 16) throw new Error(`${filePath}: invalid WAV format chunk`);
      encoding = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataStart = body;
      dataSize = size;
    } else if (id === 'JMET') {
      meta = JSON.parse(buf.toString('utf8', body, body + size));
    } else if (id === 'MICF' || id === 'REFF') {
      if (size % 4) throw new Error(`${filePath}: invalid ${id} window chunk`);
      const windows = Float32Array.from({ length: size / 4 }, (_, i) => buf.readFloatLE(body + i * 4));
      if (id === 'MICF') micWindows = windows;
      else refWindows = windows;
    }
    offset = body + size + (size % 2);
  }
  const pcm = encoding === 1 && bitsPerSample === 16;
  const float = encoding === 3 && bitsPerSample === 32;
  const step = bitsPerSample / 8;
  if (!dataStart || !sampleRate || channels !== 2 || !(pcm || float) || dataSize % (2 * step)) {
    throw new Error(`${filePath}: expected stereo WAV with 16-bit PCM or 32-bit float`);
  }
  const n = dataSize / (2 * step);
  const mic = new Float32Array(n);
  const ref = new Float32Array(n);
  const read = pcm ? (index) => buf.readInt16LE(index) / 32768 : (index) => buf.readFloatLE(index);
  for (let i = 0; i < n; i++) {
    const index = dataStart + i * 2 * step;
    mic[i] = read(index);
    ref[i] = read(index + step);
  }
  return { mic, ref, sampleRate, meta, micWindows, refWindows };
}

function loadAppPitchEngine() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptFor = (id) => {
    const match = html.match(new RegExp(`<script id="${id}">([\\s\\S]*?)<\\/script>`));
    if (!match) throw new Error(`Missing <script id="${id}">`);
    return match[1];
  };
  const ctx = { Math, Float32Array, Float64Array, Uint16Array, Map, Set, Number, Array, Object };
  vm.createContext(ctx);
  vm.runInContext(scriptFor('training-model'), ctx);
  vm.runInContext(scriptFor('pitch-analysis'), ctx);
  vm.runInContext('this.exported = { PitchTracker, playbackPeriod, FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, midiToHz, hzToMidi, checkAnswer };', ctx);
  return ctx.exported;
}

function rmsRange(arr, s0, s1) {
  const a = Math.max(0, Math.floor(s0));
  const b = Math.min(arr.length, Math.floor(s1));
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum / (b - a));
}

function peakRange(arr, s0, s1) {
  const a = Math.max(0, Math.floor(s0));
  const b = Math.min(arr.length, Math.floor(s1));
  let p = 0;
  for (let i = a; i < b; i++) p = Math.max(p, Math.abs(arr[i]));
  return p;
}

const dB = (x) => (20 * Math.log10(Math.max(x, 1e-7))).toFixed(1);

function goertzel(arr, s0, s1, hz, fs) {
  const a = Math.max(0, Math.floor(s0));
  const b = Math.min(arr.length, Math.floor(s1));
  const n = b - a;
  if (n < 32 || hz >= fs * 0.49) return 0;
  const w = 2 * Math.PI * hz / fs;
  const c = 2 * Math.cos(w);
  let q1 = 0, q2 = 0;
  for (let i = a; i < b; i++) {
    const q0 = c * q1 - q2 + arr[i];
    q2 = q1; q1 = q0;
  }
  return 2 * Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - c * q1 * q2)) / n;
}

function biquadFilter(input, fs, type, fc, q = 0.707) {
  const w0 = 2 * Math.PI * fc / fs;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

function estimateExactLatency(mic, ref, startSample, lengthSamples, fs) {
  // Two-stage correlation: coarse at 8 kHz envelope, then fine waveform correlation around peak
  const stride = Math.max(1, Math.round(fs / 8000));
  const maxLag = Math.round(0.45 * fs / stride);
  const len = Math.min(Math.floor(lengthSamples / stride), Math.floor((ref.length - startSample) / stride));
  if (len < 100) return null;
  let bestCoarse = 0;
  let bestVal = -Infinity;
  for (let lag = 0; lag < maxLag; lag++) {
    let dot = 0;
    const mOff = startSample + lag * stride;
    if (mOff + len * stride >= mic.length) break;
    for (let i = 0; i < len; i++) dot += Math.abs(mic[mOff + i * stride]) * Math.abs(ref[startSample + i * stride]);
    if (dot > bestVal) { bestVal = dot; bestCoarse = lag * stride; }
  }
  const winLo = Math.max(0, bestCoarse - Math.round(0.025 * fs));
  const winHi = Math.min(mic.length - lengthSamples - 1, bestCoarse + Math.round(0.025 * fs));
  let bestLag = bestCoarse;
  let bestCorr = -Infinity;
  for (let lag = winLo; lag <= winHi; lag++) {
    let dot = 0;
    for (let i = 0; i < lengthSamples; i += 2) dot += mic[startSample + lag + i] * ref[startSample + i];
    if (Math.abs(dot) > bestCorr) { bestCorr = Math.abs(dot); bestLag = lag; }
  }
  return { lagSamples: bestLag, latencyMs: (bestLag / fs * 1000) };
}

function replayThroughCurrentTracker(mic, fs, events, engine, reportedLatency = 0) {
  // Match index.html PracticeAudio preprocessing: HP 36 Hz -> LP min(3900, fs*0.19) -> decimate to ~12 kHz
  const hp = biquadFilter(mic, fs, 'highpass', 36, 0.707);
  const lp = biquadFilter(hp, fs, 'lowpass', Math.min(3900, fs * 0.19), 0.707);
  const stride = Math.max(1, Math.round(fs / 12000));
  const analysisRate = fs / stride;
  const decLen = Math.floor(lp.length / stride);
  const dec = new Float32Array(decLen);
  for (let i = 0; i < decLen; i++) {
    let sum = 0;
    for (let j = 0; j < stride; j++) sum += lp[i * stride + j];
    dec[i] = sum / stride;
  }

  const tracker = new engine.PitchTracker(analysisRate);
  const hop = Math.round(analysisRate * engine.ANALYSIS_INTERVAL);
  const sorted = [...events].sort((a, b) => a.startSample - b.startSample);
  let evIdx = 0;
  const triggers = [];
  let activeEvent = null;

  for (let endIdx = engine.CAPTURE_SIZE; endIdx <= dec.length; endIdx += hop) {
    const time = endIdx / analysisRate;
    while (evIdx < sorted.length && sorted[evIdx].startSample / fs <= time) {
      const ev = sorted[evIdx++];
      activeEvent = ev;
      if (ev.midi) {
        const base = engine.midiToHz(ev.midi);
        tracker.cue({
          start: ev.startSample / fs,
          end: ev.endSample / fs,
          frequencies: [base, base * 2, base * 3, base * 4],
          latency: reportedLatency,
          base,
        });
      }
    }
    const frame = dec.subarray(endIdx - engine.CAPTURE_SIZE, endIdx);
    const obs = tracker.process(frame, time);
    if (obs.midi !== undefined && activeEvent?.midi) {
      const ans = engine.checkAnswer(activeEvent.midi, obs.midi);
      const minStable = ans === 'correct' ? 0.062 : 0.108;
      if (ans !== 'uncertain' && obs.stableFor >= minStable) {
        triggers.push({
          event: activeEvent.label,
          targetMidi: activeEvent.midi,
          detectedMidi: Number(obs.midi.toFixed(2)),
          answer: ans,
          offsetMs: Math.round((time - activeEvent.startSample / fs) * 1000),
          stableMs: Math.round(obs.stableFor * 1000),
        });
        tracker.commit(obs.midi);
      }
    }
  }
  return triggers;
}

export function analyzeFile(filePath) {
  const { mic, ref, sampleRate: fs, meta } = readDiagnosticWav(filePath);
  if (meta?.format === 'intervalltrainer-issue') {
    // The rolling clip can start mid-prompt, without the tracker's calibration history.
    // Show the original decisions and the best candidate instead of replaying a cold tracker.
    const { frames, ...report } = meta;
    const candidate = report.issue.longestCandidate;
    console.log(JSON.stringify({
      file: path.basename(filePath), ...report, frameCount: frames.length,
      candidateFrame: candidate ? frames[candidate.frame] : null,
    }, null, 2));
    return;
  }
  if (meta?.format === 'intervalltrainer-flight') {
    console.log(`Run node tests/flight-recordings.mjs to replay ${path.basename(filePath)}.`);
    return;
  }
  const engine = loadAppPitchEngine();
  console.log('====================================================================');
  console.log(`FILE: ${path.basename(filePath)} (${(mic.length / fs).toFixed(2)} s @ ${fs} Hz)`);
  if (!meta) {
    console.log('  (No JMET metadata chunk found)');
    return;
  }
  console.log(`  Type: ${meta.testType} | Created: ${meta.createdAt} | Volume: ${meta.volumePercent}%`);
  console.log(`  UA:   ${meta.userAgent}`);
  for (const s of meta.sessions || []) {
    console.log(`  Session [${s.name}]: fs=${s.sampleRate} baseLat=${(s.baseLatency * 1000).toFixed(1)}ms outLat=${(s.outputLatency * 1000).toFixed(1)}ms`);
    console.log(`    track: "${s.trackLabel}" | EC=${s.trackSettings?.echoCancellation} AGC=${s.trackSettings?.autoGainControl} NS=${s.trackSettings?.noiseSuppression} lat=${s.trackSettings?.latency}`);
  }

  const events = meta.events || [];
  const evSil = events.find((e) => e.kind === 'silence');
  const evSw = events.find((e) => e.kind === 'sweep');
  let estLat = null;
  if (evSw) {
    estLat = estimateExactLatency(mic, ref, evSw.startSample, evSw.endSample - evSw.startSample, fs);
    console.log(`\n  [Latency] Measured acoustic roundtrip: ${estLat.latencyMs.toFixed(1)} ms (${estLat.lagSamples} samples)`);
  }

  if (evSil) {
    const s0 = evSil.startSample + Math.round(0.2 * fs);
    const s1 = evSil.endSample;
    const nRms = rmsRange(mic, s0, s1);
    const hum50 = goertzel(mic, s0, s1, 50, fs);
    const hum100 = goertzel(mic, s0, s1, 100, fs);
    const hum220 = goertzel(mic, s0, s1, 220, fs);
    console.log(`  [Silence] RMS=${dB(nRms)} dBFS | 50Hz=${dB(hum50)} | 100Hz=${dB(hum100)} | 220Hz=${dB(hum220)}`);
  }

  console.log('\n  [Events RMS & Peak]');
  for (const ev of events) {
    if (ev.kind === 'silence' || ev.kind === 'sweep') continue;
    const pad = Math.round(0.2 * fs);
    const mRms = rmsRange(mic, ev.startSample, ev.endSample + pad);
    const mPk = peakRange(mic, ev.startSample, ev.endSample + pad);
    const rRms = rmsRange(ref, ev.startSample, ev.endSample);
    console.log(`    ${ev.label.padEnd(22)} micRMS=${dB(mRms).padStart(6)} dB  micPeak=${dB(mPk).padStart(6)} dB  refRMS=${dB(rRms).padStart(6)} dB`);
  }

  // HF transmission check
  const evHf = events.find((e) => e.kind === 'hf_probe');
  if (evHf) {
    const lag = estLat ? estLat.lagSamples : Math.round(0.06 * fs);
    const s0 = evHf.startSample + lag + Math.round(0.08 * fs);
    const s1 = evHf.endSample + lag - Math.round(0.08 * fs);
    const fBase = engine.midiToHz(62);
    console.log('\n  [High-Frequency Probe @ D4 (293.7 Hz)]');
    for (const [name, hz] of [['D4 (294 Hz)', fBase], ['2*D4 (587 Hz)', fBase * 2], ['8.5 kHz', 8500], ['13.5 kHz', 13500], ['17.5 kHz', 17500]]) {
      const m = goertzel(mic, s0, s1, hz, fs);
      const r = goertzel(ref, evHf.startSample + Math.round(0.08 * fs), evHf.endSample - Math.round(0.08 * fs), hz, fs);
      console.log(`    ${name.padEnd(15)} mic=${dB(m).padStart(6)} dB  ref=${dB(r).padStart(6)} dB  transfer=${(Number(dB(m)) - Number(dB(r))).toFixed(1).padStart(6)} dB`);
    }
  }

  // Comb-filter residual check on real ringmod D4
  const evRingD = events.find((e) => e.label === 'raw_ringmod_D4');
  if (evRingD) {
    const stride = Math.max(1, Math.round(fs / 12000));
    const analysisRate = fs / stride;
    const period = engine.playbackPeriod(engine.midiToHz(62), analysisRate);
    const lag = Math.round(period * fs);
    const lat = estLat ? estLat.lagSamples : Math.round(0.06 * fs);
    const s0 = evRingD.startSample + lat + Math.round(0.25 * fs);
    const s1 = evRingD.startSample + lat + Math.round(0.75 * fs);
    let rawE = 0, resE = 0, refRawE = 0, refResE = 0;
    for (let i = s0; i < s1 && i < mic.length; i++) {
      if (i < 2 * lag) continue;
      const v = mic[i] - 2 * mic[i - lag] + mic[i - 2 * lag];
      rawE += mic[i] * mic[i];
      resE += v * v;
    }
    const r0 = evRingD.startSample + Math.round(0.25 * fs);
    const r1 = evRingD.startSample + Math.round(0.75 * fs);
    for (let i = r0; i < r1 && i < ref.length; i++) {
      if (i < 2 * lag) continue;
      const v = ref[i] - 2 * ref[i - lag] + ref[i - 2 * lag];
      refRawE += ref[i] * ref[i];
      refResE += v * v;
    }
    console.log('\n  [Comb Periodicity Residual on raw_ringmod_D4 (steady middle 0.25..0.75 s)]');
    console.log(`    Digital Ref residual/raw: ${(10 * Math.log10(Math.max(refResE, 1e-12) / Math.max(refRawE, 1e-12))).toFixed(1)} dB`);
    console.log(`    Real Mic    residual/raw: ${(10 * Math.log10(Math.max(resE, 1e-12) / Math.max(rawE, 1e-12))).toFixed(1)} dB  (higher = hardware broke comb periodicity!)`);
  }

  // Replay raw ringmod segment through current index.html PitchTracker
  const rawSession = (meta.sessions || []).find((s) => s.name === 'raw');
  const ringEvents = events.filter((e) => e.kind === 'ringmod');
  if (rawSession && ringEvents.length) {
    const repLat = (rawSession.baseLatency || 0) + (rawSession.outputLatency || 0) + (rawSession.trackSettings?.latency || 0);
    const firstStart = Math.max(rawSession.startSample, ringEvents[0].startSample - Math.round(0.4 * fs));
    const nextAfterRing = events.find((e) => e.startSample > ringEvents.at(-1).startSample);
    const lastEnd = nextAfterRing
      ? Math.min(rawSession.startSample + rawSession.lengthSamples, nextAfterRing.startSample)
      : Math.min(rawSession.startSample + rawSession.lengthSamples, ringEvents.at(-1).endSample + Math.round(1.0 * fs));
    const shiftedRing = ringEvents.map((e) => ({
      ...e,
      startSample: e.startSample - firstStart,
      endSample: e.endSample - firstStart,
    }));
    const triggers = replayThroughCurrentTracker(mic.subarray(firstStart, lastEnd), fs, shiftedRing, engine, repLat);
    console.log(`\n  [Current index.html PitchTracker on REAL raw_ringmod (should be 0 triggers)]`);
    if (!triggers.length) console.log('    0 false triggers');
    for (const t of triggers) {
      console.log(`    FALSE TRIGGER on ${t.event}: detected MIDI ${t.detectedMidi} (target ${t.targetMidi}) -> ${t.answer} at +${t.offsetMs} ms (stable ${t.stableMs} ms)`);
    }
  }
}

if (process.argv[1] && (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('analyze-recording.mjs'))) {
  const args = process.argv.slice(2);
  let files = args;
  if (!files.length && fs.existsSync(RECORDINGS_DIR)) {
    files = fs.readdirSync(RECORDINGS_DIR).filter((f) => f.endsWith('.wav')).map((f) => path.join(RECORDINGS_DIR, f));
  }
  if (!files.length) {
    console.log(`No .wav recordings found. Put files from debug.html into ${RECORDINGS_DIR} or pass file paths as arguments.`);
    process.exit(0);
  }
  for (const f of files) analyzeFile(f);
}
