import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readDiagnosticWav } from './analyze-recording.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadTrainer() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ctx = vm.createContext();
  for (const [, id, source] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
    if (id !== 'application') new vm.Script(source, { filename: id }).runInContext(ctx);
  }
  return vm.runInContext('({ PitchTracker, FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, midiToHz, checkAnswer })', ctx);
}

function biquad(input, fs, type, fc, q = 0.707) {
  const w0 = 2 * Math.PI * fc / fs, cos = Math.cos(w0), sin = Math.sin(w0), alpha = sin / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') { b0=(1+cos)/2; b1=-(1+cos); b2=(1+cos)/2; a0=1+alpha; a1=-2*cos; a2=1-alpha; }
  else { b0=(1-cos)/2; b1=1-cos; b2=(1-cos)/2; a0=1+alpha; a1=-2*cos; a2=1-alpha; }
  b0/=a0; b1/=a0; b2/=a0; a1/=a0; a2/=a0;
  const out = new Float32Array(input.length);
  let x1=0, x2=0, y1=0, y2=0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0*x + b1*x1 + b2*x2 - a1*y1 - a2*y2;
    out[i] = y; x2=x1; x1=x; y2=y1; y1=y;
  }
  return out;
}

function decimate(x, stride) {
  const n = Math.floor(x.length / stride);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < stride; j++) s += x[i * stride + j];
    y[i] = s / stride;
  }
  return y;
}

function findWavs() {
  const dirs = [ROOT, path.join(ROOT, 'tests', 'recordings')];
  const found = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.wav')) found.push(path.join(dir, name));
    }
  }
  return found.sort();
}

function runRecording(trainer, filePath, mode) {
  const { mic: micRaw, ref: refRaw, sampleRate: fsRaw, meta } = readDiagnosticWav(filePath);
  const stride = Math.max(1, Math.round(fsRaw / 12000));
  const fs = fsRaw / stride;
  const cutoff = Math.min(3900, fsRaw * 0.19);
  const mic = decimate(biquad(biquad(micRaw, fsRaw, 'highpass', 36), fsRaw, 'lowpass', cutoff), stride);
  const ref = decimate(biquad(biquad(refRaw, fsRaw, 'highpass', 36), fsRaw, 'lowpass', cutoff), stride);

  const tracker = new trainer.PitchTracker(fs);
  const refLen = tracker.canceller.refRingSize;
  const sess = meta.sessions[0];
  const repLat = (sess.baseLatency || 0) + (sess.outputLatency || 0) + (sess.trackSettings?.latency || 0);

  let events, endSample;
  if (mode === 'echo_clean') {
    events = meta.events.filter(e => e.kind === 'clean');
    const firstRing = meta.events.find(e => e.kind === 'ringmod');
    endSample = firstRing ? Math.floor(firstRing.startSample / stride) : Math.floor((events.at(-1).endSample + 0.5 * fsRaw) / stride);
  } else {
    events = meta.events.filter(e => e.kind.startsWith('cue'));
    endSample = mic.length;
  }

  const hop = Math.round(fs * trainer.ANALYSIS_INTERVAL);
  const startCur = Math.max(refLen, Math.floor((events[0].startSample - 1.0 * fsRaw) / stride));
  const g4Ev = meta.events.find(e => e.label === 'inst_play_G4_ring');
  let evIdx = 0;
  let activeCue = null;
  let g4Ready = false;
  const detections = [];

  for (let cur = startCur; cur <= endSample; cur += hop) {
    const time = cur / fs;
    if (mode === 'instrument' && g4Ev && !g4Ready && cur >= Math.floor(g4Ev.startSample / stride)) {
      tracker.prompt = { start: g4Ev.startSample / fsRaw, end: g4Ev.startSample / fsRaw, responseAt: g4Ev.startSample / fsRaw };
      activeCue = { label: 'inst_play_G4_ring', midi: 67, startSample: g4Ev.startSample };
      g4Ready = true;
    }
    while (evIdx < events.length && Math.floor(events[evIdx].startSample / stride) <= cur) {
      const ev = events[evIdx++];
      activeCue = ev;
      const base = trainer.midiToHz(ev.midi);
      tracker.cue({
        start: ev.startSample / fsRaw,
        end: ev.endSample / fsRaw,
        frequencies: [base, base * 2, base * 3, base * 4],
        latency: repLat,
        base,
      });
    }
    const micRing = mic.subarray(cur - trainer.CAPTURE_SIZE, cur);
    const refRing = ref.subarray(cur - refLen, cur);
    const obs = tracker.process(micRing, time, refRing);
    if (obs.midi !== undefined && activeCue) {
      const ans = trainer.checkAnswer(activeCue.midi, obs.midi);
      const minStable = ans === 'correct' ? 0.062 : 0.108;
      if (ans !== 'uncertain' && obs.stableFor >= minStable) {
        detections.push({
          t: Number(time.toFixed(3)),
          cue: activeCue.label,
          relMs: Math.round((time - activeCue.startSample / fsRaw) * 1000),
          target: activeCue.midi,
          detected: Number(obs.midi.toFixed(2)),
          answer: ans,
          stableMs: Math.round(obs.stableFor * 1000),
        });
        tracker.commit(obs.midi);
      }
    }
  }
  return { detections, bulkDelayMs: tracker.canceller.bulkDelay !== null ? tracker.canceller.bulkDelay / fs * 1000 : null };
}

const trainer = loadTrainer();
const wavs = findWavs();
let failed = 0;

for (const file of wavs) {
  const name = path.basename(file);
  const { meta } = readDiagnosticWav(file);
  if (meta?.testType === 'device_auto') {
    const res = runRecording(trainer, file, 'echo_clean');
    const ok = res.detections.length === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'} [echo_clean] ${name} (delay=${res.bulkDelayMs?.toFixed(1)}ms, detections=${res.detections.length})`);
    for (const d of res.detections) console.log('  ', d);
    if (!ok) failed++;
  } else if (meta?.testType === 'instrument_live') {
    const res = runRecording(trainer, file, 'instrument');
    console.log(`INFO [instrument] ${name} (delay=${res.bulkDelayMs?.toFixed(1)}ms, detections=${res.detections.length})`);
    for (const d of res.detections) {
      console.log(`   t=${d.t.toFixed(2)}s | ${d.cue.padEnd(20)} (+${String(d.relMs).padStart(4)}ms) | target=${d.target} got=${d.detected} (${d.answer})`);
    }
    // Core assertions: C4, simultaneous overlap D4 (during cue < 1000ms!), E4, and A3 MUST all be detected correctly!
    const hasC4 = res.detections.some(d => d.cue === 'inst_cue_C4' && d.answer === 'correct');
    const hasD4Overlap = res.detections.some(d => d.cue === 'inst_cue_D4_overlap' && d.answer === 'correct' && d.relMs < 1000);
    const hasE4 = res.detections.some(d => d.cue === 'inst_cue_E4_over_G4' && d.answer === 'correct' && d.relMs > 2000);
    const hasA3 = res.detections.some(d => d.cue === 'inst_cue_A3' && d.answer === 'correct');
    // Must NEVER false-trigger on speaker echo of E4 during cue (< 1100ms) or C4 on Android (< 1200ms)
    const falseE4Echo = res.detections.some(d => d.cue === 'inst_cue_E4_over_G4' && d.answer === 'correct' && d.relMs < 1100);
    try {
      assert.ok(hasC4, 'Expected C4 detection');
      assert.ok(hasD4Overlap, 'Expected D4 simultaneous overlap detection during cue');
      assert.ok(hasE4, 'Expected E4 detection after ringing G4');
      assert.ok(hasA3, 'Expected A3 detection');
      assert.ok(!falseE4Echo, 'Must not self-trigger on E4 speaker echo');
      console.log(`PASS [instrument] ${name}`);
    } catch (err) {
      console.log(`FAIL [instrument] ${name}: ${err.message}`);
      failed++;
    }
  }
}

if (failed) process.exit(1);
