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
  SUITE_CHECK_SEQ, SUITE_SCALE_SEQ, buildPhase1Plan, segmentRecordedScale, analyzeDeviceAcoustics,
  shortSequence, configKey, safeUpgrade, buildScenarioSuite, evaluateConfig, runOptimizationPipeline,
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

function buildSyntheticRecording({
  sequence = E.SUITE_CHECK_SEQ, pilotAlive = true, harshSpeaker = true,
  tuningCents = 11, pianoLevel = .09, preferences = null, baseVolume = 70,
} = {}) {
  const fs = 12000;
  const hopSamples = Math.round(fs * E.ANALYSIS_INTERVAL);
  const plan = E.buildPhase1Plan(baseVolume, sequence);
  const seq = plan.sequence;

  const legatoStartSec = plan.totalSec + 1.2;
  const legatoStepSec = .72;
  const legatoLenSec = seq.length * legatoStepSec + 1.0;
  const staccatoStartSec = legatoStartSec + legatoLenSec + 1.0;
  const staccatoStepSec = .52;
  const staccatoLenSec = seq.length * staccatoStepSec + .85;
  const totalSec = staccatoStartSec + staccatoLenSec + .5;
  const totalSamples = Math.ceil(totalSec * fs);

  const ref = new Float32Array(totalSamples);
  const mic = new Float32Array(totalSamples);
  const phase1StartSample = Math.round(.4 * fs);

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
  let dc = 0;
  for (let i = 0; i < totalSamples; i++) {
    dc += .002 * (mic[i] - dc);
    mic[i] -= dc;
  }

  const legatoStartSample = Math.round(legatoStartSec * fs);
  const trueLegatoOnsets = [];
  for (let n = 0; n < seq.length; n++) {
    const onset = legatoStartSample + Math.round((.42 + n * legatoStepSec) * fs);
    trueLegatoOnsets.push(onset);
    const clip = makePianoNote(seq[n], fs, { hold: legatoStepSec + .26, level: pianoLevel, tuningCents, staccato: false });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const legatoEndSample = Math.round((legatoStartSec + legatoLenSec) * fs);

  const staccatoStartSample = Math.round(staccatoStartSec * fs);
  const trueStaccatoOnsets = [];
  const revSeq = [...seq].reverse();
  for (let n = 0; n < revSeq.length; n++) {
    const onset = staccatoStartSample + Math.round((.38 + n * staccatoStepSec) * fs);
    trueStaccatoOnsets.push(onset);
    const clip = makePianoNote(revSeq[n], fs, { hold: .16, level: pianoLevel * 1.04, tuningCents, staccato: true });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const staccatoEndSample = Math.round((staccatoStartSec + staccatoLenSec) * fs);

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
      preferences: preferences ? { ...E.DEFAULT_PREFERENCES, ...preferences, volume: baseVolume } : { ...E.DEFAULT_PREFERENCES, volume: baseVolume },
      browserProcessing: false,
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

test('Lean 15s Phase 1 plan & Viterbi segmenter accurately capture all 4 legato + 4 staccato notes', () => {
  const plan = E.buildPhase1Plan(70);
  assert.ok(plan.totalSec > 7 && plan.totalSec < 10, `Expected compact ~8.3s Phase 1, got ${plan.totalSec}s`);
  assert.deepEqual([...plan.sequence], [60, 64, 65, 67]);
  assert.equal(plan.events.length, 6); // sweep + anchors + 4 cues

  const { recording, trueLegatoOnsets, trueStaccatoOnsets } = buildSyntheticRecording();
  const leg = E.segmentRecordedScale(recording.mic, recording.analysisRate, recording.legatoStartSample, recording.legatoEndSample, 'legato', undefined, plan.sequence);
  const stac = E.segmentRecordedScale(recording.mic, recording.analysisRate, recording.staccatoStartSample, recording.staccatoEndSample, 'staccato', undefined, [...plan.sequence].reverse());

  assert.equal(leg.validCount, 4);
  assert.equal(stac.validCount, 4);
  assert.ok(Math.abs(leg.tuningCents - 11) < 8, `Expected ~+11c tuning, got ${leg.tuningCents}`);
  assert.ok(Math.abs(stac.tuningCents - 11) < 8, `Expected ~+11c tuning, got ${stac.tuningCents}`);
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(leg.notes[i].onsetSample - trueLegatoOnsets[i]) / recording.analysisRate * 1000 < 75);
    assert.ok(Math.abs(stac.notes[i].onsetSample - trueStaccatoOnsets[i]) / recording.analysisRate * 1000 < 75);
  }
});

test('Audio check confirms safe defaults quickly without unnecessary changes', async () => {
  const { recording } = buildSyntheticRecording({ pilotAlive: false, harshSpeaker: true });
  const report = await E.runOptimizationPipeline(recording, { budgetSeconds: 20, yield: null });

  assert.equal(report.format, 'intervalltrainer-audiocheck-report');
  assert.equal(report.coverage.complete, true);
  assert.equal(report.acoustics.anchorCalibration.mode, 'speaker');
  assert.equal(report.acoustics.anchorCalibration.pilot, null);
  assert.ok(report.acoustics.roomCalibration.compressionObserved);
  assert.equal(report.current.full.perfectSafety, true);
  assert.ok(report.winner.full.score >= report.current.full.score);
  assert.ok(report.elapsedSec < 12, `Expected fast <12s analysis, took ${report.elapsedSec}s`);
  console.log(`AudioCheck safe-defaults PASS: current=${report.current.full.score} (safe=${report.current.full.perfectSafety}) -> winner=${report.winner.full.score} (canApply=${report.canApply}, evals=${report.evaluationsTotal}, ${report.elapsedSec}s)`);
});

test('Audio check rescues unsafe setup (speakerGuard off -> self-triggers) and proves verified recommendation', async () => {
  const { recording } = buildSyntheticRecording({
    pilotAlive: false, harshSpeaker: true,
    preferences: { speakerGuard: false, pilotSignal: false, strictEcho: false, echoCanceller: false },
  });
  const report = await E.runOptimizationPipeline(recording, { budgetSeconds: 25, yield: null });

  assert.equal(report.current.full.perfectSafety, false, 'Unprotected speaker should fail safety');
  assert.equal(report.winner.full.perfectSafety, true, 'Audio check must find a 100% safe upgrade');
  assert.equal(report.canApply, true, 'Verified safety rescue must be applicable');
  assert.ok(report.winner.full.score > report.current.full.score + 10);
  console.log(`AudioCheck safety-rescue PASS: current=${report.current.full.score} (safe=${report.current.full.perfectSafety}) -> winner=${report.winner.full.score} (safe=${report.winner.full.perfectSafety}, arch=${report.winner.arch}, ${report.elapsedSec}s)`);
});

test('Audio check handles detuned piano (+28c with tight tolerance), cancel/timeout, and safety-first safeUpgrade', async () => {
  // Detuned piano (+28 cents) with overly tight ±20c tolerance -> Audio Check widens tolerance safely!
  const { recording } = buildSyntheticRecording({
    pilotAlive: true, harshSpeaker: false, tuningCents: 28,
    preferences: { tuningToleranceCents: 20 },
  });
  const report = await E.runOptimizationPipeline(recording, { budgetSeconds: 25, yield: null });
  assert.ok(Math.abs(report.acoustics.pianoSummary.tuningCents - 28) < 8, `Expected ~+28c, got ${report.acoustics.pianoSummary.tuningCents}`);
  assert.equal(report.canApply, true, 'Should widen tuning tolerance safely for detuned piano');
  assert.ok(report.winner.config.prefs.tuningToleranceCents >= 36, `Expected wider tolerance, got ${report.winner.config.prefs.tuningToleranceCents}`);
  assert.equal(report.winner.full.counts.semitoneFalseCorrect, 0);
  assert.equal(report.winner.full.perfectSafety, true);

  // Cancel & timeout errors + range helper
  assert.deepEqual([...E.shortSequence({ low: 53, high: 84 })], [60, 64, 65, 67]);
  assert.equal(E.shortSequence({ low: 60, high: 64 }), null);
  await assert.rejects(E.runOptimizationPipeline(recording, { shouldStop: () => true }), /abgebrochen/);
  await assert.rejects(E.runOptimizationPipeline(recording, { budgetSeconds: .001 }), /Zeitlimit/);

  // Safety-first safeUpgrade: allows latency increase when rescuing !old.perfectSafety, rejects unsafe or marginal regressions
  const unsafeOld = {
    complete: true, perfectSafety: false, score: 52, medianLatencyMs: 85, p95LatencyMs: 140,
    rates: { staccatoHitPct: 95, earlyOverlapHitPct: 95, legatoHitPct: 95, wrongCaughtPct: 95 },
    counts: { legatoFalseWrong: 0, staccatoChainFalseWrong: 0, staccatoChainHits: 4 },
  };
  const safeHalfDuplex = {
    complete: true, perfectSafety: true, score: 86, medianLatencyMs: 240, p95LatencyMs: 360,
    rates: { staccatoHitPct: 100, earlyOverlapHitPct: 75, legatoHitPct: 100, wrongCaughtPct: 100 },
    counts: { legatoFalseWrong: 0, staccatoChainFalseWrong: 0, staccatoChainHits: 4 },
  };
  assert.equal(E.safeUpgrade(unsafeOld, safeHalfDuplex), true, 'Safety rescue must not be vetoed by Half-Duplex latency');
  assert.equal(E.safeUpgrade(safeHalfDuplex, unsafeOld), false, 'Never downgrade from safe to unsafe');
  assert.equal(E.safeUpgrade(safeHalfDuplex, { ...safeHalfDuplex, score: 87 }), false, 'Require >= +1.5 score gain when already safe');
  assert.equal(E.safeUpgrade(safeHalfDuplex, { ...safeHalfDuplex, score: 92, medianLatencyMs: 320 }), false, 'Reject large latency regression when already safe');
  console.log(`AudioCheck detuned-piano PASS: current=${report.current.full.score} (±20c) -> winner=${report.winner.full.score} (±${report.winner.config.prefs.tuningToleranceCents}c, ${report.elapsedSec}s)`);
});
