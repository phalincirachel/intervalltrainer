import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInContext } from 'node:vm';
import { createTrainerContext } from './trainer-context.mjs';
import { test } from 'node:test';
import { syntheticRecording } from './synthetic-recording.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = createTrainerContext(html);

const E = runInContext(`({
  SUITE_CHECK_SEQ, SUITE_SCALE_SEQ, buildPhase1Plan, segmentRecordedScale, analyzeDeviceAcoustics,
  shortSequence, configKey, safeUpgrade, buildScenarioSuite, evaluateConfig, runOptimizationPipeline,
  DEFAULT_PREFERENCES, DEFAULT_DSP, SOUND, volumeGain, midiToHz,
  renderReference, renderCalibration, renderAnchorCalibration,
  measurePilotBands, PILOT_CANDIDATES, PILOT_AMPS, ANALYSIS_INTERVAL, FRAME_SIZE, CAPTURE_SIZE,
})`, context);

const buildSyntheticRecording = options => syntheticRecording(E, options);

test('recommendations require a better result, clean audio, complete coverage and matching filters', () => {
  const allow = runInContext('canApplyWinner', context);
  const a = {}, b = {};
  assert.equal(allow(b, a, {}, { complete: true }, true), true);
  assert.equal(allow(a, a, {}, { complete: true }, true), false);
  assert.equal(allow(b, a, { meta: { clippingDetected: true } }, { complete: true }, true), false);
  assert.equal(allow(b, a, {}, { complete: false }, true), false);
  assert.equal(allow(b, a, {}, { complete: true }, false), false);
});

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
