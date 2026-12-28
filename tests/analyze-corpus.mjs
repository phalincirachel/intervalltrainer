import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readDiagnosticWav } from './analyze-recording.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'tests', 'corpus');

export function loadEngine() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ctx = vm.createContext({
    Math, Float32Array, Float64Array, Uint16Array, Map, Set, Number, Array, Object, Date,
    performance: { now: () => Number(process.hrtime.bigint()) / 1e6 },
  });
  // Resolve the injected built-ins once. Looking up Math across the VM
  // boundary in every sample loop dominates multi-offset recording replays.
  vm.runInContext('const {Math, Number, Array, Float32Array, Float64Array, Uint16Array, Object, Map, Set} = globalThis;', ctx);
  for (const [, id, source] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
    if (id !== 'application') new vm.Script(source, { filename: `index.html (${id})` }).runInContext(ctx);
  }
  vm.runInContext(fs.readFileSync(path.join(import.meta.dirname, 'recorded-scale.js'), 'utf8'), ctx);
  return vm.runInContext(`({
    PitchTracker, Yin, peakBin, DEFAULT_PREFERENCES, DEFAULT_DSP, SOUND,
    FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, MIN_SIGNAL,
    PILOT_CANDIDATES, PILOT_GUARD_OFFSET, PILOT_WINDOW, PILOT_AMPS, PILOT_MIN_SAMPLE_RATE,
    ANCHOR_PROBES, ANCHOR_CALIBRATION_END, ANCHOR_CALIBRATION_CAPTURE,
    midiToHz, hzToMidi, germanNote, volumeGain, responseDecision, checkAnswer,
    renderReference, renderCalibration, renderAnchorCalibration,
    measurePilotBands, measureAnchorProfile, measureRoomResponse,
    segmentRecordedScale, measureNoteHarmonics, goertzelAmplitude,
  })`, ctx);
}

function biquad(input, fs, type, fc, q = 0.707) {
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

function decimate(x, stride) {
  const n = Math.floor(x.length / stride);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < stride; j++) s += x[i * stride + j];
    out[i] = s / stride;
  }
  return out;
}

function rmsRange(arr, a, b) {
  const s0 = Math.max(0, Math.floor(a));
  const s1 = Math.min(arr.length, Math.floor(b));
  if (s1 <= s0) return 0;
  let sum = 0;
  for (let i = s0; i < s1; i++) sum += arr[i] * arr[i];
  return Math.sqrt(sum / (s1 - s0));
}

const toDb = (x) => (20 * Math.log10(Math.max(x || 0, 1e-7))).toFixed(1);

export function buildAnalysisStreams(micRaw, refRaw, fsRaw, engine) {
  const stride = Math.max(1, Math.round(fsRaw / 12000));
  const analysisRate = fsRaw / stride;
  const cutoff = Math.min(3900, fsRaw * 0.19);
  const mic = decimate(biquad(biquad(micRaw, fsRaw, 'highpass', 36), fsRaw, 'lowpass', cutoff), stride);
  const ref = decimate(biquad(biquad(refRaw, fsRaw, 'highpass', 36), fsRaw, 'lowpass', cutoff), stride);
  const hop = Math.round(analysisRate * engine.ANALYSIS_INTERVAL);

  const pilotAt = (analysisEndSample) => {
    if (fsRaw < engine.PILOT_MIN_SAMPLE_RATE) return null;
    const rawEnd = Math.min(micRaw.length, analysisEndSample * stride);
    if (rawEnd < engine.PILOT_WINDOW) return null;
    return engine.measurePilotBands(micRaw.subarray(rawEnd - engine.PILOT_WINDOW, rawEnd), fsRaw);
  };
  return { mic, ref, stride, analysisRate, hop, pilotAt };
}

export function calibrateTrackerFromPhase1(engine, streams, meta, prefs = engine.DEFAULT_PREFERENCES, dsp = engine.DEFAULT_DSP) {
  const { mic, ref, stride, analysisRate, hop, pilotAt } = streams;
  const tracker = new engine.PitchTracker(analysisRate);
  tracker.configure(prefs, dsp);

  const ancEv = (meta.events || []).find((e) => e.kind === 'anchors');
  if (ancEv) {
    const startA = Math.floor(ancEv.startSample / stride);
    const startTime = startA / analysisRate;
    const gain = engine.volumeGain(ancEv.volume ?? meta.tags?.appVolume ?? 70);
    tracker.beginAnchorCalibration({ start: startTime, gain });
    const endA = Math.min(mic.length, startA + Math.ceil((engine.ANCHOR_CALIBRATION_CAPTURE + 0.08) * analysisRate));
    const fromA = Math.max(engine.CAPTURE_SIZE, startA - Math.round(0.05 * analysisRate));
    for (let pos = fromA; pos <= endA; pos += hop) {
      const time = pos / analysisRate;
      const input = mic.subarray(pos - engine.CAPTURE_SIZE, pos);
      tracker.process(input, time, null, null, pilotAt(pos));
    }
    if (tracker.anchorCalibration) tracker.finalizeAnchorCalibration();
  }
  return tracker;
}

function analyzePhase1Silence(engine, streams, meta, prefs = engine.DEFAULT_PREFERENCES, dsp = engine.DEFAULT_DSP) {
  const { mic, ref, stride, analysisRate, hop, pilotAt } = streams;
  const tracker = calibrateTrackerFromPhase1(engine, streams, meta, prefs, dsp);
  const cues = (meta.events || []).filter((e) => e.kind === 'cue').sort((a, b) => a.startSample - b.startSample);
  if (!cues.length) return { cues: 0, falseTriggers: [], tracker };

  const refLen = tracker.canceller.refRingSize;
  const startPos = Math.max(engine.CAPTURE_SIZE, refLen, Math.floor(cues[0].startSample / stride) - Math.round(0.2 * analysisRate));
  const endPos = Math.min(mic.length, Math.floor((meta.sections?.phase1?.endSample ?? cues.at(-1).tailEndSample) / stride));
  let cIdx = 0;
  let activeCue = null;
  const falseTriggers = [];

  for (let pos = startPos; pos <= endPos; pos += hop) {
    const time = pos / analysisRate;
    while (cIdx < cues.length && Math.floor(cues[cIdx].startSample / stride) <= pos) {
      const ev = cues[cIdx++];
      activeCue = ev;
      const base = engine.midiToHz(ev.midi);
      const start = ev.startSample / meta.audio.sampleRate;
      const end = ev.endSample / meta.audio.sampleRate;
      const pilot = ev.pilot ? { freq: engine.PILOT_CANDIDATES[0], amp: engine.PILOT_AMPS[0] } : null;
      const reference = engine.renderReference(base, engine.SOUND[ev.timbre] || engine.SOUND.pure, analysisRate, end - start, 0.045, pilot);
      tracker.cue({
        start, end, frequencies: [base, base * 2, base * 3, base * 4],
        latency: (meta.audio.baseLatency || 0) + (meta.audio.outputLatency || 0),
        base, reference, referenceRate: analysisRate,
        referenceGain: engine.volumeGain(ev.volume ?? 70),
        strictEcho: prefs.strictEcho, listenGapMs: prefs.listenGapMs,
        pureCue: ev.timbre !== 'felt', echoCanceller: prefs.echoCanceller,
      });
    }
    const input = mic.subarray(pos - engine.CAPTURE_SIZE, pos);
    const refWin = ref.subarray(pos - refLen, pos);
    const obs = tracker.process(input, time, refWin, null, pilotAt(pos));
    if (activeCue && tracker.prompt?.gateOpen && obs.midi !== undefined) {
      const dec = engine.responseDecision(activeCue.midi, obs.midi, obs.stableFor, obs.strongAttack, prefs);
      if (dec === 'correct' || dec === 'wrong') {
        falseTriggers.push({
          cue: activeCue.id, target: activeCue.midi, detected: Number(obs.midi.toFixed(2)),
          answer: dec, relMs: Math.round((time - activeCue.startSample / meta.audio.sampleRate) * 1000),
        });
        tracker.commit(obs.midi);
      }
    }
  }
  return { cues: cues.length, falseTriggers, tracker };
}

function inspectNoteWindow(engine, mic, fs, onsetSample, endSample, expectedMidi, micRaw = null, fsRaw = null, stride = 4) {
  const yin = new engine.Yin(fs);
  const f0 = engine.midiToHz(expectedMidi);
  const bodyStart = onsetSample + Math.round(0.025 * fs);
  const bodyEnd = Math.min(endSample, onsetSample + Math.round(0.28 * fs));
  const harm12 = engine.measureNoteHarmonics(mic, bodyStart, Math.max(256, bodyEnd - bodyStart), f0, fs);
  let harmRaw = null;
  if (micRaw && fsRaw) {
    harmRaw = engine.measureNoteHarmonics(micRaw, bodyStart * stride, Math.max(512, (bodyEnd - bodyStart) * stride), f0, fsRaw);
  }
  const yinObs = [];
  const step = Math.round(0.018 * fs);
  for (let pos = onsetSample + engine.FRAME_SIZE; pos <= Math.min(mic.length, endSample + Math.round(0.08 * fs)); pos += step) {
    const est = yin.estimate(mic.subarray(pos - engine.FRAME_SIZE, pos), true);
    if (est) yinObs.push(est);
  }
  const validYin = yinObs.filter((o) => o.clarity >= 0.765);
  const midis = validYin.map((o) => o.midi).sort((a, b) => a - b);
  const medianMidi = midis.length ? midis[midis.length >> 1] : null;
  const maxClarity = yinObs.length ? Math.max(...yinObs.map((o) => o.clarity)) : 0;
  const errSemis = medianMidi !== null ? Number((medianMidi - expectedMidi).toFixed(2)) : null;
  return {
    harm12, harmRaw,
    yinFrames: validYin.length,
    medianMidi: medianMidi !== null ? Number(medianMidi.toFixed(2)) : null,
    errSemis,
    maxClarity: Number(maxClarity.toFixed(3)),
  };
}

function evaluateSequenceWithTracker(engine, streams, meta, section, mode, prefs = engine.DEFAULT_PREFERENCES, dsp = engine.DEFAULT_DSP) {
  if (!section || !section.expectedMidi?.length) return null;
  const { mic, ref, stride, analysisRate, hop, pilotAt } = streams;
  const startA = Math.floor(section.startSample / stride);
  const endA = Math.min(mic.length, Math.floor(section.endSample / stride));
  const evSil = (meta.events || []).find((e) => e.kind === 'silence');
  const ambientRms = evSil
    ? rmsRange(mic, Math.floor((evSil.startSample + 0.25 * meta.audio.sampleRate) / stride), Math.floor(evSil.endSample / stride))
    : engine.MIN_SIGNAL;

  const seg = engine.segmentRecordedScale(mic, analysisRate, startA, endA, mode, ambientRms, section.expectedMidi);

  // Run PitchTracker sequentially across the recorded segment as if the app prompted each note right before onset
  const tracker = calibrateTrackerFromPhase1(engine, streams, meta, prefs, dsp);
  const refLen = tracker.canceller.refRingSize;
  const notes = seg.notes || [];
  const isUsableNote = (n) => n && n.onsetSample !== undefined && (n.valid || (n.durationMs >= 50 && Math.abs(n.centsError ?? 99) <= 58 && (n.attackRms || 0) > ambientRms * 2.4));
  const results = [];
  for (let idx = 0; idx < notes.length; idx++) {
    const n = notes[idx];
    const nextOnset = idx + 1 < notes.length && isUsableNote(notes[idx + 1]) ? notes[idx + 1].onsetSample : endA;
    if (!isUsableNote(n)) {
      results.push({ index: idx, midi: n.midi, label: engine.germanNote(n.midi), segmented: false, status: 'unsegmented' });
      continue;
    }
    const cueTime = Math.max(0, (n.onsetSample - Math.round(0.06 * analysisRate)) / analysisRate);
    const base = engine.midiToHz(n.midi);
    // For solo instrument tests, place prompt well before onset so no phantom speaker echo window overlaps the player note
    tracker.prompt = {
      start: cueTime - 1.25, end: cueTime - 1.05, gap: 0, strictEcho: false, responseAt: cueTime - 0.5,
      base, latency: 0, referenceGain: 0, pureCue: true, pilotFirstSeen: null, pilotLastSeen: null,
      speakerFirstSeen: null, speakerLastSeen: null, peakCueAmp: 0,
      hadEarlyPiano: false, tailMinFund: Infinity, gateOpen: true,
    };
    const scanStart = Math.max(engine.CAPTURE_SIZE, refLen, n.onsetSample - Math.round(0.04 * analysisRate));
    const scanEnd = Math.min(mic.length, nextOnset - Math.round(0.015 * analysisRate), n.onsetSample + Math.round(0.95 * analysisRate));
    let verdict = null;
    const reasons = new Map();
    for (let pos = scanStart; pos <= scanEnd; pos += hop) {
      const time = pos / analysisRate;
      const input = mic.subarray(pos - engine.CAPTURE_SIZE, pos);
      const trace = { sources: [] };
      const obs = tracker.process(input, time, null, trace, pilotAt(pos));
      if (trace.pitchReason) reasons.set(trace.pitchReason, (reasons.get(trace.pitchReason) || 0) + 1);
      if (obs.midi !== undefined) {
        const dec = engine.responseDecision(n.midi, obs.midi, obs.stableFor, obs.strongAttack, prefs);
        if (dec === 'correct' || dec === 'wrong') {
          verdict = {
            answer: dec, detected: Number(obs.midi.toFixed(2)),
            latencyMs: Math.round((pos - n.onsetSample) / analysisRate * 1000),
          };
          tracker.commit(obs.midi);
          break;
        }
      }
    }
    const diag = inspectNoteWindow(engine, mic, analysisRate, n.onsetSample, n.endSample || scanEnd, n.midi);
    const topReason = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'none';
    results.push({
      index: idx, midi: n.midi, label: engine.germanNote(n.midi), segmented: true,
      status: verdict ? verdict.answer : 'missed',
      detected: verdict?.detected ?? null,
      latencyMs: verdict?.latencyMs ?? null,
      topReason,
      yinMidi: diag.medianMidi,
      yinErr: diag.errSemis,
      maxClarity: diag.maxClarity,
      h2Ratio: Number(diag.harm12.h2Ratio.toFixed(2)),
      upperRatio: Number(diag.harm12.upperRatio.toFixed(2)),
      rmsDb: Number(toDb(diag.harm12.rms)),
    });
  }
  return {
    validCount: results.filter((r) => r.segmented).length,
    totalNotes: section.expectedMidi.length,
    tuningCents: Number((seg.tuningCents || 0).toFixed(1)),
    hits: results.filter((r) => r.status === 'correct').length,
    wrongs: results.filter((r) => r.status === 'wrong').length,
    missed: results.filter((r) => r.status === 'missed' || r.status === 'unsegmented').length,
    notes: results,
  };
}

function analyzePhase4Live(engine, streams, meta, prefs = engine.DEFAULT_PREFERENCES, dsp = engine.DEFAULT_DSP) {
  const p4 = meta.sections?.phase4_live;
  if (!p4?.liveEvents?.length) return null;
  const { mic, ref, stride, analysisRate, hop, pilotAt } = streams;
  const tracker = calibrateTrackerFromPhase1(engine, streams, meta, prefs, dsp);
  const refLen = tracker.canceller.refRingSize;
  const liveEvs = [...p4.liveEvents].sort((a, b) => a.startSample - b.startSample);
  const startPos = Math.max(engine.CAPTURE_SIZE, refLen, Math.floor(p4.startSample / stride));
  const endPos = Math.min(mic.length, Math.floor(p4.endSample / stride));

  let evIdx = 0;
  let activeTask = null;
  const submissions = [];
  const taskMap = new Map();

  for (let pos = startPos; pos <= endPos; pos += hop) {
    const time = pos / analysisRate;
    while (evIdx < liveEvs.length && Math.floor(liveEvs[evIdx].startSample / stride) <= pos) {
      const ev = liveEvs[evIdx++];
      if (ev.kind === 'live_cue') {
        activeTask = ev;
        taskMap.set(ev.id, { role: ev.role, target: ev.midi, expectedPlayer: ev.expectedPlayerMidi, hits: [] });
        const base = engine.midiToHz(ev.midi);
        const start = ev.startSample / meta.audio.sampleRate;
        const end = ev.endSample / meta.audio.sampleRate;
        const pilot = ev.pilot ? { freq: engine.PILOT_CANDIDATES[0], amp: engine.PILOT_AMPS[0] } : null;
        const reference = engine.renderReference(base, engine.SOUND.pure, analysisRate, end - start, 0.045, pilot);
        tracker.cue({
          start, end, frequencies: [base, base * 2, base * 3, base * 4],
          latency: (meta.audio.baseLatency || 0) + (meta.audio.outputLatency || 0),
          base, reference, referenceRate: analysisRate,
          referenceGain: engine.volumeGain(ev.volume ?? 70),
          strictEcho: prefs.strictEcho, listenGapMs: prefs.listenGapMs,
          pureCue: true, echoCanceller: prefs.echoCanceller,
        });
      } else if (ev.kind === 'live_play' && ev.role === 'ring_before_cue') {
        // Seed ringing g' as a committed previous note just as in real gameplay before next cue
        const t = ev.startSample / meta.audio.sampleRate;
        tracker.prompt = {
          start: t - 1.25, end: t - 1.05, gap: 0, strictEcho: false, responseAt: t - 0.5,
          base: engine.midiToHz(ev.midi), latency: 0, referenceGain: 0, pureCue: true,
          pilotFirstSeen: null, pilotLastSeen: null, speakerFirstSeen: null, speakerLastSeen: null, peakCueAmp: 0,
          hadEarlyPiano: false, tailMinFund: Infinity, gateOpen: true,
        };
        activeTask = { id: ev.id, role: ev.role, midi: ev.midi, expectedPlayerMidi: ev.midi, startSample: ev.startSample };
        taskMap.set(ev.id, { role: ev.role, target: ev.midi, expectedPlayer: ev.midi, hits: [] });
      }
    }
    const input = mic.subarray(pos - engine.CAPTURE_SIZE, pos);
    const refWin = ref.subarray(pos - refLen, pos);
    const obs = tracker.process(input, time, refWin, null, pilotAt(pos));
    if (activeTask && tracker.prompt?.gateOpen && obs.midi !== undefined) {
      const dec = engine.responseDecision(activeTask.midi, obs.midi, obs.stableFor, obs.strongAttack, prefs);
      if (dec === 'correct' || dec === 'wrong') {
        const hit = {
          task: activeTask.id, role: activeTask.role,
          target: activeTask.midi, expectedPlayer: activeTask.expectedPlayerMidi,
          detected: Number(obs.midi.toFixed(2)), answer: dec,
          relMs: Math.round((time - activeTask.startSample / meta.audio.sampleRate) * 1000),
        };
        submissions.push(hit);
        taskMap.get(activeTask.id)?.hits.push(hit);
        tracker.commit(obs.midi);
      }
    }
  }
  return { tasks: [...taskMap.values()], submissions };
}

function analyzePhase5(engine, streams, meta, micRaw, fsRaw) {
  const p5 = meta.sections?.phase5_problem;
  if (!p5) return null;
  const { mic, stride, analysisRate, hop } = streams;
  const startA = Math.floor(p5.startSample / stride);
  const endA = Math.min(mic.length, Math.floor(p5.endSample / stride));
  if (p5.kind === 'noise') {
    const tracker = calibrateTrackerFromPhase1(engine, streams, meta);
    const t0 = startA / analysisRate;
    tracker.prompt = {
      start: t0 - 0.3, end: t0 - 0.1, gap: 0, strictEcho: false, responseAt: t0,
      base: engine.midiToHz(60), latency: 0, referenceGain: 0, pureCue: true,
      pilotFirstSeen: null, pilotLastSeen: null, hadEarlyPiano: false, tailMinFund: Infinity, gateOpen: true,
    };
    const triggers = [];
    for (let pos = Math.max(engine.CAPTURE_SIZE, startA); pos <= endA; pos += hop) {
      const obs = tracker.process(mic.subarray(pos - engine.CAPTURE_SIZE, pos), pos / analysisRate);
      if (obs.midi !== undefined) {
        const dec = engine.responseDecision(60, obs.midi, obs.stableFor, obs.strongAttack, engine.DEFAULT_PREFERENCES);
        if (dec === 'correct' || dec === 'wrong') {
          triggers.push({ midi: Number(obs.midi.toFixed(2)), answer: dec });
          tracker.commit(obs.midi);
        }
      }
    }
    return { kind: 'noise', falseTriggers: triggers.length, triggers };
  }
  const midi = p5.expectedMidi[0];
  const diag = inspectNoteWindow(engine, mic, analysisRate, startA + Math.round(0.05 * analysisRate), endA, midi, micRaw, fsRaw, stride);
  return { kind: 'problem_note', midi, label: p5.label, diag };
}

export function analyzeCorpusFile(filePath, engine = loadEngine()) {
  const { mic: micRaw, ref: refRaw, sampleRate: fsRaw, meta } = readDiagnosticWav(filePath);
  if (meta?.format !== 'intervalltrainer-corpus') {
    return { file: path.basename(filePath), skipped: true, reason: `format=${meta?.format || 'unknown'}` };
  }
  const streams = buildAnalysisStreams(micRaw, refRaw, fsRaw, engine);
  const phase1 = analyzePhase1Silence(engine, streams, meta);
  const phase2a = evaluateSequenceWithTracker(engine, streams, meta, meta.sections?.phase2a_staccato, 'staccato');
  const phase2b = analyzePhase2bDynamics(engine, streams, meta);
  const phase3 = evaluateSequenceWithTracker(engine, streams, meta, meta.sections?.phase3_legato, 'legato');
  const phase4 = analyzePhase4Live(engine, streams, meta);
  const phase5 = analyzePhase5(engine, streams, meta, micRaw, fsRaw);

  const cal = phase1.tracker.speakerProfile;
  return {
    file: path.basename(filePath),
    tags: meta.tags,
    audio: meta.audio,
    quality: meta.quality,
    anchor: {
      mode: cal?.mode,
      delayMs: cal?.delay ? Number((cal.delay * 1000).toFixed(1)) : null,
      tailMs: cal?.tailSec ? Number((cal.tailSec * 1000).toFixed(0)) : null,
      pilotHz: cal?.pilot?.freq || null,
    },
    phase1: { cues: phase1.cues, falseTriggers: phase1.falseTriggers },
    phase2a,
    phase2b,
    phase3,
    phase4,
    phase5,
  };
}

function analyzePhase2bDynamics(engine, streams, meta, prefs = engine.DEFAULT_PREFERENCES, dsp = engine.DEFAULT_DSP) {
  const sec = meta.sections?.phase2b_dynamics;
  if (!sec) return null;
  const { mic, stride, analysisRate, hop, pilotAt } = streams;
  const tracker = calibrateTrackerFromPhase1(engine, streams, meta, prefs, dsp);
  const startA = Math.max(engine.CAPTURE_SIZE, Math.floor(sec.startSample / stride));
  const endA = Math.min(mic.length, Math.floor(sec.endSample / stride));
  const target = sec.expectedMidi?.[0] ?? 64;
  const base = engine.midiToHz(target);
  const openPrompt = (t) => {
    tracker.prompt = {
      start: t - 1.25, end: t - 1.05, gap: 0, strictEcho: false, responseAt: t - 0.5,
      base, latency: 0, referenceGain: 0, pureCue: true,
      pilotFirstSeen: null, pilotLastSeen: null, speakerFirstSeen: null, speakerLastSeen: null, peakCueAmp: 0,
      hadEarlyPiano: false, tailMinFund: Infinity, gateOpen: true,
    };
  };
  openPrompt(startA / analysisRate);
  const hits = [];
  for (let pos = startA; pos <= endA; pos += hop) {
    const time = pos / analysisRate;
    const obs = tracker.process(mic.subarray(pos - engine.CAPTURE_SIZE, pos), time, null, null, pilotAt(pos));
    if (obs.midi !== undefined) {
      const dec = engine.responseDecision(target, obs.midi, obs.stableFor, obs.strongAttack, prefs);
      if (dec === 'correct' || dec === 'wrong') {
        hits.push({
          tSec: Number(((pos - startA) / analysisRate).toFixed(2)),
          detected: Number(obs.midi.toFixed(2)),
          answer: dec,
        });
        tracker.commit(obs.midi);
        openPrompt(time + 0.02);
      }
    }
  }
  return { expectedCount: sec.expectedMidi?.length || 4, detectedCount: hits.length, hits };
}

function printReport(res, detail) {
  if (res.skipped) {
    console.log(`SKIP ${res.file} (${res.reason})`);
    return;
  }
  const t = res.tags || {};
  const q = res.quality || {};
  console.log('========================================================================');
  console.log(`${res.file}`);
  console.log(`  Setup:  ${t.device} | ${t.instrument} (${t.timbre}) | Pos: ${t.position} | AppVol: ${t.appVolume}% | DevVol: ${t.deviceVolume} | InstVol: ${t.instrumentVolume} | Out: ${t.outputMode} | AEC: ${t.browserProcessing ? 'AN' : 'AUS'}`);
  if (t.note) console.log(`  Notiz:  ${t.note}`);
  console.log(`  Audio:  ${res.audio.sampleRate} Hz | ${res.audio.durationSec} s | Dropouts: ${res.audio.dropouts} | Peak: ${res.audio.peakMicAbs} | Latenz: ${q.sweepLatencyMs ?? '?'} ms | Pilot-SNR: ${q.pilotSnr ?? '?'}x | Inst/LS: ${q.instMinusSpeakerDb ?? '?'} dB`);
  console.log(`  Anker:  mode=${res.anchor.mode} delay=${res.anchor.delayMs ?? '?'}ms tail=${res.anchor.tailMs ?? '?'}ms pilot=${res.anchor.pilotHz ?? 'aus'}`);
  console.log(`  Phase 1 (Stille/Echo): ${res.phase1.falseTriggers.length} Fehltrigger bei ${res.phase1.cues} Vorgaben`);
  for (const ft of res.phase1.falseTriggers) {
    console.log(`    ! FEHLTRIGGER auf ${ft.cue}: erkannt MIDI ${ft.detected} (${ft.answer}) bei +${ft.relMs} ms`);
  }
  if (res.phase2a) {
    console.log(`  Phase 2a (Register Staccato): ${res.phase2a.hits}/${res.phase2a.totalNotes} korrekt, ${res.phase2a.wrongs} falsch, ${res.phase2a.missed} verpasst (Seg ${res.phase2a.validCount}/${res.phase2a.totalNotes}, Stimmung ${res.phase2a.tuningCents} Ct)`);
    for (const n of res.phase2a.notes) {
      if (detail || n.status !== 'correct') {
        console.log(`    ${n.label.padEnd(4)} (MIDI ${n.midi}) -> ${n.status.padEnd(11)} det=${String(n.detected ?? '-').padEnd(6)} yin=${String(n.yinMidi ?? '-').padEnd(6)} err=${String(n.yinErr ?? '-').padEnd(6)} clar=${n.maxClarity ?? '-'} H2/H1=${n.h2Ratio ?? '-'} up/H1=${n.upperRatio ?? '-'} reason=${n.topReason ?? '-'}`);
      }
    }
  }
  if (res.phase2b) {
    console.log(`  Phase 2b (Dynamik/Wiederh.):  ${res.phase2b.detectedCount}/${res.phase2b.expectedCount} Anschlaege erkannt (${res.phase2b.hits.map((h) => `${h.answer}@${h.tSec}s`).join(', ') || 'keine'})`);
  }
  if (res.phase3) {
    console.log(`  Phase 3  (Legato-Kette):      ${res.phase3.hits}/${res.phase3.totalNotes} korrekt, ${res.phase3.wrongs} falsch, ${res.phase3.missed} verpasst (Seg ${res.phase3.validCount}/${res.phase3.totalNotes})`);
    for (const n of res.phase3.notes) {
      if (detail || n.status !== 'correct') {
        console.log(`    #${String(n.index + 1).padStart(2)} ${n.label.padEnd(4)} -> ${n.status.padEnd(11)} det=${String(n.detected ?? '-').padEnd(6)} yin=${String(n.yinMidi ?? '-').padEnd(6)} clar=${n.maxClarity ?? '-'} reason=${n.topReason ?? '-'}`);
      }
    }
  }
  if (res.phase4) {
    console.log('  Phase 4  (Live-Interaktion):');
    for (const task of res.phase4.tasks) {
      const summary = task.hits.length
        ? task.hits.map((h) => `${h.answer}(MIDI ${h.detected} @ +${h.relMs}ms)`).join(', ')
        : 'KEINE WERTUNG';
      console.log(`    ${task.role.padEnd(16)} Ziel=${task.target} (gespielt=${task.expectedPlayer}) -> ${summary}`);
    }
  }
  if (res.phase5) {
    if (res.phase5.kind === 'noise') {
      console.log(`  Phase 5  (Nebengeraeusch): ${res.phase5.falseTriggers} Fehltrigger`);
    } else {
      const d = res.phase5.diag;
      console.log(`  Phase 5  (Problemton ${res.phase5.label}): yin=${d.medianMidi ?? '-'} (err ${d.errSemis ?? '-'} HT), maxClar=${d.maxClarity}, H2/H1=${d.harm12.h2Ratio.toFixed(2)}, H3/H1=${d.harm12.h3Ratio.toFixed(2)}, up/H1=${d.harm12.upperRatio.toFixed(2)}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const args = process.argv.slice(2);
  const detail = args.includes('--detail');
  const fileArgs = args.filter((a) => a !== '--detail');
  let files = fileArgs;
  if (!files.length && fs.existsSync(CORPUS_DIR)) {
    files = fs.readdirSync(CORPUS_DIR)
      .filter((f) => /\.wav$/i.test(f))
      .sort()
      .map((f) => path.join(CORPUS_DIR, f));
  }
  if (!files.length) {
    console.log(`Keine Korpus-Aufnahmen in ${CORPUS_DIR} gefunden.`);
    console.log('Starte zuerst .\\tests\\serve-flight.ps1 und nimm ueber corpus.html auf.');
    process.exit(0);
  }
  const engine = loadEngine();
  for (const f of files) {
    printReport(analyzeCorpusFile(f, engine), detail);
  }
}
