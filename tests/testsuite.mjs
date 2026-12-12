import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script, createContext, runInContext } from 'node:vm';
import { test } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = createContext();
for (const [, id, source] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
  if (id !== 'application') new Script(source, { filename: `index.html (${id})` }).runInContext(context);
}

const E = runInContext(`({
  SUITE_SCALE_SEQ, buildPhase1Plan, segmentRecordedScale, analyzeDeviceAcoustics,
  FreeNotes, shortSequence, configKey, safeUpgrade, buildScenarioSuite, evaluateConfig, runOptimizationPipeline,
  DEFAULT_PREFERENCES, DEFAULT_DSP, SOUND, volumeGain, midiToHz,
  renderReference, renderCalibration, renderAnchorCalibration,
  measurePilotBands, PILOT_CANDIDATES, PILOT_AMPS, ANALYSIS_INTERVAL, FRAME_SIZE, CAPTURE_SIZE,
})`, context);

function makePianoNote(midi, fs, { hold = .85, level = .09, tuningCents = 11, staccato = false } = {}) {
  const hz = E.midiToHz(midi) * 2 ** (tuningCents / 1200);
  const totalSec = staccato ? hold + .22 : hold + .55;
  const out = new Float32Array(Math.ceil(totalSec * fs));
  const partials = [[1, .58, .75], [2, .38, 1.05], [3, .22, 1.45], [4, .16, 1.9], [5, .10, 2.4], [6, .06, 3.0]];
  for (let i = 0; i < out.length; i++) {
    const t = i / fs;
    const attack = Math.min(1, t / .007);
    const dampr = t > hold ? Math.exp(-(t - hold) / (staccato ? .035 : .14)) : 1;
    let s = 0;
    for (const [m, a, d] of partials) {
      const f = hz * m * Math.sqrt(1 + .000055 * m * m);
      if (f >= fs * .45) break;
      const beat = .40 * Math.sin(2 * Math.PI * f * t) +
        .32 * Math.sin(2 * Math.PI * (f + 1.1 * m) * t) +
        .28 * Math.sin(2 * Math.PI * (f - .85 * m) * t);
      s += a * Math.exp(-t * d) * beat;
    }
    out[i] = level * attack * dampr * s;
  }
  return out;
}

// Synthesize a harsh Chromebook speaker + room + real Legato & Staccato scale recording.
function buildSyntheticChromebookRecording({ sequence=null, pilotAlive = true, harshSpeaker = true } = {}) {
  const fs = 12000;
  const hopSamples = Math.round(fs * E.ANALYSIS_INTERVAL);
  const plan = E.buildPhase1Plan(70, sequence);
  const seq=sequence || E.SUITE_SCALE_SEQ;

  const legatoStartSec = plan.totalSec + 2.0;
  const legatoStepSec = .72;
  const legatoLenSec = seq.length * legatoStepSec + 1.1;
  const staccatoStartSec = legatoStartSec + legatoLenSec + 1.5;
  const staccatoStepSec = .52;
  const staccatoLenSec = seq.length * staccatoStepSec + .9;
  const totalSec = staccatoStartSec + staccatoLenSec + .6;
  const totalSamples = Math.ceil(totalSec * fs);

  const ref = new Float32Array(totalSamples);
  const mic = new Float32Array(totalSamples);
  const phase1StartSample = Math.round(.5 * fs);

  // Render exact Phase 1 digital reference (at 12 kHz analysis rate).
  const pilotSchedule = [];
  for (const ev of plan.events) {
    const startIdx = phase1StartSample + Math.round(ev.startRel * fs);
    const g = E.volumeGain(ev.volume);
    let buf;
    if (ev.kind === 'sweep') buf = E.renderCalibration(fs);
    else if (ev.kind === 'anchors') buf = E.renderAnchorCalibration(fs, E.SOUND.pure, false);
    else buf = E.renderReference(E.midiToHz(ev.midi), E.SOUND[ev.timbre] || E.SOUND.pure, fs, ev.duration, ev.release, null);
    for (let i = 0; i < buf.length && startIdx + i < totalSamples; i++) {
      ref[startIdx + i] += buf[i] * g;
    }
    if (ev.kind === 'anchors') {
      pilotSchedule.push({ start: startIdx + Math.round(.12 * fs), end: startIdx + Math.round(.30 * fs), idx: 0, gain: g });
      pilotSchedule.push({ start: startIdx + Math.round(.46 * fs), end: startIdx + Math.round(.64 * fs), idx: 0, gain: g });
      pilotSchedule.push({ start: startIdx + Math.round(.80 * fs), end: startIdx + Math.round(.98 * fs), idx: 1, gain: g });
    } else if (ev.kind === 'cue' && ev.pilot) {
      pilotSchedule.push({ start: startIdx, end: startIdx + Math.round(ev.duration * fs), idx: 0, gain: g });
    }
  }

  // Pass ref through harsh nonlinear Chromebook speaker + delayed multi-tap room reverb!
  const taps = harshSpeaker
    ? [[.135, .52], [.182, .26], [.255, -.14], [.340, .09], [.435, -.055], [.520, .035]]
    : [[.042, .38], [.105, .14], [.190, -.06]];
  const satW = harshSpeaker ? .022 : .18;
  const asym = harshSpeaker ? 3.8 : .2;

  let rng = 98765;
  const noise = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return (rng / 2 ** 32) * 2 - 1; };

  for (let i = 0; i < totalSamples; i++) {
    let echo = 0;
    for (const [dSec, gain] of taps) {
      const src = i - Math.round(dSec * fs);
      if (src >= 0) echo += gain * ref[src];
    }
    const clipped = satW * Math.tanh(echo / satW);
    const distorted = clipped + asym * clipped * clipped;
    mic[i] = distorted + .00028 * noise();
  }
  // Remove DC offset introduced by asymmetric distortion (mimics 36 Hz HPF).
  let dc = 0;
  for (let i = 0; i < totalSamples; i++) {
    dc += .002 * (mic[i] - dc);
    mic[i] -= dc;
  }

  // Mix Legato C4..C5..C4 scale (overlapping notes, +11 cents detuned piano!)
  const legatoStartSample = Math.round(legatoStartSec * fs);
  const trueLegatoOnsets = [];
  for (let n = 0; n < seq.length; n++) {
    const onset = legatoStartSample + Math.round((.45 + n * legatoStepSec) * fs);
    trueLegatoOnsets.push(onset);
    const clip = makePianoNote(seq[n], fs, { hold: legatoStepSec + .28, level: .088, tuningCents: 11, staccato: false });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const legatoEndSample = Math.round((legatoStartSec + legatoLenSec) * fs);

  // Mix Staccato C4..C5..C4 scale (crisp 160ms notes with pauses!)
  const staccatoStartSample = Math.round(staccatoStartSec * fs);
  const trueStaccatoOnsets = [];
  for (let n = 0; n < seq.length; n++) {
    const onset = staccatoStartSample + Math.round((.40 + n * staccatoStepSec) * fs);
    trueStaccatoOnsets.push(onset);
    const clip = makePianoNote(sequence ? seq[seq.length-1-n] : seq[n], fs, { hold: .16, level: .092, tuningCents: 11, staccato: true });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const staccatoEndSample = Math.round((staccatoStartSec + staccatoLenSec) * fs);

  // Build matching pilotFrames array
  const delaySamples = Math.round((harshSpeaker ? .135 : .042) * fs);
  const pilotLen = Math.ceil(totalSamples / hopSamples) + 2;
  const pilotFrames = new Array(pilotLen);
  for (let f = 0; f < pilotLen; f++) {
    const pos = f * hopSamples;
    let m0 = 4e-6, g0 = 3.5e-6, m1 = 4e-6, g1 = 3.5e-6;
    if (pilotAlive) {
      for (const ps of pilotSchedule) {
        if (pos >= ps.start + delaySamples && pos <= ps.end + delaySamples + Math.round(.04 * fs)) {
          if (ps.idx === 0) m0 = Math.max(m0, .0016 * ps.gain);
          else m1 = Math.max(m1, .0012 * ps.gain);
        }
      }
    }
    pilotFrames[f] = { c0: { mag: m0, guard: g0 }, c1: { mag: m1, guard: g1 } };
  }

  return {
    recording: {
      mic, ref, pilotFrames, analysisRate: fs, hopSamples, plan,
      phase1StartSample, legatoStartSample, legatoEndSample, staccatoStartSample, staccatoEndSample,
      meta: {
        deviceLabel: 'chromebook-sim', userAgent: 'CrOS-Test', contextSampleRate: 48000,
        analysisRate: fs, stride: 4, capturePath: 'AudioWorklet', reportedLatency: .045,
      },
    },
    trueLegatoOnsets,
    trueStaccatoOnsets,
  };
}

test('Viterbi segmenter accurately finds all 15 Legato and all 15 Staccato piano notes including tuning offset', () => {
  const { recording, trueLegatoOnsets, trueStaccatoOnsets } = buildSyntheticChromebookRecording();
  const leg = E.segmentRecordedScale(recording.mic, recording.analysisRate, recording.legatoStartSample, recording.legatoEndSample, 'legato');
  const stac = E.segmentRecordedScale(recording.mic, recording.analysisRate, recording.staccatoStartSample, recording.staccatoEndSample, 'staccato');

  assert.equal(leg.validCount, 15, `Expected 15/15 legato notes, got ${leg.validCount}`);
  assert.equal(stac.validCount, 15, `Expected 15/15 staccato notes, got ${stac.validCount}`);
  assert.ok(Math.abs(leg.tuningCents - 11) < 8, `Expected ~+11c tuning, got ${leg.tuningCents}`);
  assert.ok(Math.abs(stac.tuningCents - 11) < 8, `Expected ~+11c tuning, got ${stac.tuningCents}`);

  for (let i = 0; i < 15; i++) {
    const legErrMs = Math.abs(leg.notes[i].onsetSample - trueLegatoOnsets[i]) / recording.analysisRate * 1000;
    const stacErrMs = Math.abs(stac.notes[i].onsetSample - trueStaccatoOnsets[i]) / recording.analysisRate * 1000;
    assert.ok(legErrMs < 75, `Legato note #${i} (${leg.notes[i].label}) onset off by ${legErrMs.toFixed(1)}ms`);
    assert.ok(stacErrMs < 75, `Staccato note #${i} (${stac.notes[i].label}) onset off by ${stacErrMs.toFixed(1)}ms`);
  }
});

test('Full optimization pipeline diagnoses harsh Chromebook speaker and finds a high-scoring safe sweetspot', async () => {
  const { recording } = buildSyntheticChromebookRecording({ pilotAlive: false, harshSpeaker: true });
  const phasesSeen = new Set();
  const report = await E.runOptimizationPipeline(
    recording,
    { budgetSeconds: 30, yield: null },
    (p) => {
      phasesSeen.add(p.phase);
      console.log(`  [${p.elapsedSec}s] ${p.phase} (${Math.round((p.progress || 0) * 100)}%): ${p.message || ''}`);
    },
  );

  assert.equal(report.format, 'intervalltrainer-testsuite-report');
  assert.ok(phasesSeen.has('segment') && phasesSeen.has('baseline') && phasesSeen.has('stage1') && phasesSeen.has('stage3') && phasesSeen.has('done'));
  assert.equal(report.segmentation.legato.validCount, 15);
  assert.equal(report.segmentation.staccato.validCount, 15);
  assert.equal(report.acoustics.anchorCalibration.mode, 'speaker');
  assert.equal(report.acoustics.anchorCalibration.pilot, null);
  assert.ok(report.acoustics.roomCalibration.compressionObserved, 'Should detect speaker nonlinearity from sweep');
  assert.ok(report.diagnosis.length >= 3, 'Should emit German diagnostic bullets');
  assert.ok(report.winner && report.winner.full, 'Should produce verified winner');
  assert.ok(report.winner.full.score >= report.baseline.full.score, `Winner (${report.winner.full.score}) must never be worse than baseline (${report.baseline.full.score})`);
  assert.ok(report.winner.full.score >= 80, `Winner (${report.winner.full.score}) should achieve a strong score`);
  assert.ok(report.winner.full.counts.selfTriggers <= 1, `Expected <= 1 self-triggers in short CI budget, got ${report.winner.full.counts.selfTriggers}`);
  assert.ok(report.winner.full.counts.semitoneFalseCorrect <= 1, `Expected <= 1 semitone false-corrects, got ${report.winner.full.counts.semitoneFalseCorrect}`);
  assert.ok(report.winner.full.counts.legatoHits >= 14, `Expected >= 14/15 legato chain hits, got ${report.winner.full.counts.legatoHits}`);
  assert.ok(report.winner.full.counts.staccatoHits >= 22, `Expected >= 22/24 staccato hits, got ${report.winner.full.counts.staccatoHits}`);
  assert.ok(report.elapsedSec < 95, `30s budget should finish promptly without AEC bloat, took ${report.elapsedSec}s`);
  assert.ok(report.volumeMatrix.length === 3 && report.volumeMatrix[0].cells.length === 4);
  assert.ok(Object.keys(report.sensitivity).length >= 5);

  const json = JSON.stringify(report);
  assert.ok(json.length < 180_000, `Export JSON should be compact, got ${json.length} bytes`);
  console.log(`Testsuite E2E PASS: baseline=${report.baseline.full.score} (safe=${report.baseline.full.perfectSafety}) -> winner=${report.winner.full.score} (safe=${report.winner.full.perfectSafety}, arch=${report.winner.arch}, evals=${report.evaluationsTotal}, json=${Math.round(json.length / 1024)}KB)`);
});

test('Free playing needs separated short and held notes, guided check covers both directions', async () => {
  const free=new E.FreeNotes(.001);
  for (const [i,midi] of [60,65,67,64,60].entries()) {
    assert.ok(free.hint);
    for(let n=0;n<=(i<2?5:21);n++) free.add(i+.02*n,{midi,clarity:.96},.05);
    free.add(i+.8,null,0);
  }
  assert.equal(free.hint,'');
  const sequence=E.shortSequence({low:53,high:84});
  assert.deepEqual([...sequence],[60,64,65,67]);
  assert.equal(E.shortSequence({low:60,high:64}),null);
  const {recording}=buildSyntheticChromebookRecording({sequence});
  await assert.rejects(E.runOptimizationPipeline(recording,{shouldStop:()=>true}),/abgebrochen/);
  await assert.rejects(E.runOptimizationPipeline(recording,{budgetSeconds:.001}),/Zeitlimit/);
  const report=await E.runOptimizationPipeline(recording,{budgetSeconds:15});
  assert.equal(report.short,true);
  assert.equal(report.canApply,false);
  assert.equal(report.coverage.complete,true);
  assert.equal(report.coverage.recorded+report.coverage.shifted,24);
  assert.equal(report.segmentation.staccato.validCount,4);
  const old=report.current.full;
  assert.equal(E.safeUpgrade(old,{...old,perfectSafety:true,score:old.score+1,complete:false}),false);
  assert.equal(E.safeUpgrade(old,{...old,perfectSafety:true,score:old.score+1,p95LatencyMs:old.p95LatencyMs+1}),false);
  const conf={prefs:E.DEFAULT_PREFERENCES,dsp:E.DEFAULT_DSP};
  for (const k of Object.keys(conf.dsp)) assert.notEqual(E.configKey(conf),E.configKey({...conf,dsp:{...conf.dsp,[k]:'changed'}}));
});
