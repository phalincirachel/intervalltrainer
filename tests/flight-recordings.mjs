import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadTrainer } from './audio-matrix.mjs';

const trainerHtml = new URL('../index.html', import.meta.url);

function assertClose(actual, expected, message) {
  if (actual === expected) return;
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) < 1e-6,
    message + ': ' + actual + ' != ' + expected);
}

function replayCue(engine, tracker, event) {
  // Older recordings used two equal note lengths.
  const { base, timbre, referenceRate, pairExtraSec = 0 } = event;
  const reference = engine.renderReference(base, engine.SOUND[timbre], referenceRate,
    event.cueDurationMs / 1000, event.releaseSec, event.pilot, event.secondBase, pairExtraSec, event.thirdBase);
  tracker.cue({ ...event, pairExtraSec, reference });
}

export function replayFlight({ mic, ref, sampleRate, meta, micWindows, refWindows }, engine = loadTrainer(trainerHtml)) {
  assert.equal(meta?.format, 'intervalltrainer-flight', 'Expected a flight recording from index.html?debug=1');
  assert.equal(meta.version, 1, 'Unsupported flight recording version');
  const { audio, frames, events } = meta;
  const { analysisRate, micWindowSize, refWindowSize } = audio;
  assert.equal(sampleRate, Math.round(analysisRate));
  assert.equal(audio.contextRate / audio.stride, analysisRate);
  assert.equal(micWindowSize, engine.CAPTURE_SIZE);
  assert.equal(micWindows.length % micWindowSize, 0);
  assert.equal(refWindows.length % refWindowSize, 0);
  assert.ok(frames.length > 0 && mic.length === ref.length && events.length > 0, 'Empty flight recording');
  const tracker = new engine.PitchTracker(analysisRate);
  assert.equal(refWindowSize, tracker.canceller.refRingSize);
  let eventIndex = 0;
  let lastTime = -Infinity;
  let target = null, second = null, third = null, prefs;
  const submissions = [];

  for (const [index, frame] of frames.entries()) {
    const { end, time } = frame;
    const label = 'frame ' + index + ' at ' + time.toFixed(6) + ' s';
    assert.equal(frame.index, index, label);
    assert.ok(Number.isInteger(end) && end >= micWindowSize && end <= mic.length, label + ': sample window');
    assert.ok(Number.isInteger(frame.eventIndex) && frame.eventIndex >= eventIndex && frame.eventIndex <= events.length,
      label + ': event index');
    for (; eventIndex < frame.eventIndex; eventIndex++) {
      const event = events[eventIndex];
      if (event.type === 'preferences') {prefs=event.prefs;tracker.configure(prefs);}
      if (event.type === 'anchor-calibration') tracker.beginAnchorCalibration(event);
      if (event.type === 'anchor-calibration-timeout' && tracker.anchorCalibration) tracker.finalizeAnchorCalibration();
      if (event.type === 'volume' && tracker.canceller.setVolume) {
        tracker.canceller.setVolume(event.time, event.level, event.smooth);
      }
      if (event.type === 'calibration' && tracker.beginCalibration) {
        tracker.beginCalibration({ ...event, samples: engine.renderCalibration(event.referenceRate) });
      }
      if (event.type === 'calibration-timeout' && tracker.beginCalibration) tracker.canceller.calibration = null;
      if (event.type === 'pad') tracker.setPad?.(event);
      // The piano model answered instead of the tracker. The app then commits its note.
      if (event.type === 'piano-assist' && event.kind === 'supported') tracker.commit(event.modelMidi);
      if (event.type !== 'cue') continue;
      replayCue(engine, tracker, event);
      target = event.midi;
      second = event.secondMidi;
      third = event.thirdMidi;
    }

    const worklet = frame.path === 'AudioWorklet';
    assert.ok(worklet || frame.path === 'AnalyserNode', label + ': capture path');
    assert.equal(frame.capture !== null, worklet, label + ': capture metadata');
    if (worklet) {
      assert.equal(frame.capture.sampleEnd - meta.sampleOrigin, end, label + ': sample offset');
      assertClose(frame.capture.contextFrameEnd / audio.contextRate, time, label + ': audio clock');
      assert.ok(frame.capture.refInputFrames >= 0 && frame.capture.refInputFrames <= frame.capture.inputFrames,
        label + ': worklet reference input');
    }
    let reference = null;
    if (frame.refRms !== null) {
      assert.ok(end >= refWindowSize, label + ': reference window');
      reference = ref.subarray(end - refWindowSize, end);
      if (frame.refWindow !== undefined) {
        const start = frame.refWindow * refWindowSize;
        assert.ok(!worklet && Number.isInteger(frame.refWindow) && start >= 0 && start + refWindowSize <= refWindows.length,
          label + ': analyser reference window');
        reference = refWindows.subarray(start, start + refWindowSize);
      }
      let referencePower = 0;
      for (let i = reference.length - engine.FRAME_SIZE; i < reference.length; i++) referencePower += reference[i] ** 2;
      assertClose(Math.sqrt(referencePower / engine.FRAME_SIZE), frame.refRms, label + ': reference RMS');
    }
    const skipped = time <= lastTime ? 'out-of-order' : time < (tracker.prompt?.start ?? -Infinity) ? 'before-cue' : undefined;
    assert.equal(skipped, frame.skipped, label + ': capture skip');

    let input = mic.subarray(end - micWindowSize, end);
    if (frame.micWindow !== undefined) {
      const start = frame.micWindow * micWindowSize;
      assert.ok(!worklet && Number.isInteger(frame.micWindow) && start >= 0 && start + micWindowSize <= micWindows.length,
        label + ': analyser window');
      input = micWindows.subarray(start, start + micWindowSize);
    }
    // The chord listener keeps learning the pad between two questions.
    if (skipped === 'before-cue') tracker.overhear(input, time, reference);
    if (skipped) continue;
    lastTime = time;
    const trace = { sources: [] };
    const observation = tracker.process(input, time, reference, trace,frame.pilot);
    assertClose(observation.level, frame.observation.level, label + ': level');
    assertClose(observation.midi, frame.observation.midi, label + ': MIDI');
    assertClose(observation.stableFor, frame.observation.stableFor, label + ': stable duration');
    assert.equal(observation.strongAttack, frame.observation.strongAttack, label + ': qualified attack');
    assertClose(trace.yin?.midi, frame.yin?.midi, label + ': YIN MIDI');
    assertClose(trace.echoLevel, frame.echoLevel, label + ': echo level');
    assert.equal(trace.bulkDelay, frame.bulkDelay, label + ': bulk delay');
    assert.equal(trace.doubleTalk, frame.doubleTalk, label + ': double-talk');
    assert.equal(trace.pitchReason, frame.pitchReason, label + ': pitch decision');
    assert.deepEqual(trace.sources.map(source => source.isSourceDT),
      frame.sources.map(source => source.isSourceDT), label + ': source double-talk');
    const suppressedBands = trace.suppressedBands ?? [];
    assert.equal(suppressedBands.length, frame.suppressedBands?.length ?? 0, label + ': suppressed bands');
    for (const [index, band] of suppressedBands.entries()) {
      const observed = frame.suppressedBands[index];
      assertClose(band.midi, observed.midi, label + ': suppressed MIDI band');
      assert.equal(band.fundamentalOnly, observed.fundamentalOnly, label + ': band scope');
    }

    let decision;
    if (frame.trainingPhase === 'opening' || !tracker.prompt) decision = 'no-cue';
    else if (!tracker.prompt.gateOpen) decision = 'before-listen';
    else if (observation.midi === undefined) decision = 'no-pitch';
    else {
      assert.equal(target, frame.target, label + ': target');
      const options = Number.isInteger(frame.octaveAvoidMidi)
        ? { ...prefs, octaveAvoidMidi: frame.octaveAvoidMidi } : prefs;
      decision = tracker.prompt.secondBase && tracker.pairOverlap(time, target, observation.midi, options)
        ? 'pair-overlap' : engine.responseDecision(target, observation.midi, observation.stableFor, observation.strongAttack, options);
    }
    assert.equal(decision, frame.decision, label + ': submit decision');
    if (decision === 'correct' || decision === 'wrong') {
      tracker.commit(observation.midi);
      const partial = decision === 'correct' && second != null;
      const repeat = decision === 'wrong' && (frame.anchor || frame.allowRecovery && second != null &&
        engine.checkAnswer(second, observation.midi, prefs?.tuningToleranceCents, prefs) === 'correct');
      submissions.push({ frame: index, time, target, midi: observation.midi, answer: repeat ? 'repeat' : partial ? 'partial' : decision });
      if (partial) { target = second; second = third; third = null; }
    }
  }

  const expected = events.filter(event => event.type === 'submit');
  assert.equal(submissions.length, expected.length, 'Number of submitted notes');
  for (const [index, submission] of submissions.entries()) {
    const { frame, time, target, midi, answer } = expected[index];
    assert.deepEqual({ ...submission, midi }, { frame, time, target, midi, answer }, 'Submit event ' + index);
    assertClose(submission.midi, midi, 'Submit MIDI ' + index);
  }
  return submissions;
}

// Keep the recorded prompts on their original timeline. A rejected echo in
// the replay cannot change the playback already present in either channel.
export function replayCapturedAudio(recording, {
  engine = loadTrainer(trainerHtml), from = -Infinity, until = Infinity,
  microphone = recording.mic, reference = recording.ref,
} = {}) {
  const { meta, micWindows, refWindows } = recording;
  const { analysisRate, micWindowSize, refWindowSize } = meta.audio;
  const tracker = new engine.PitchTracker(analysisRate);
  let eventIndex = 0;
  let target = null, second = null, third = null;
  let lastTime = -Infinity;
  const submissions = [];
  for (const frame of meta.frames) {
    if (frame.time >= until) break;
    for (; eventIndex < frame.eventIndex; eventIndex++) {
      const event = meta.events[eventIndex];
      if (event.type === 'volume' && tracker.canceller.setVolume) {
        tracker.canceller.setVolume(event.time, event.level, event.smooth);
      }
      if (event.type === 'calibration' && tracker.beginCalibration) {
        tracker.beginCalibration({ ...event, samples: engine.renderCalibration(event.referenceRate) });
      }
      if (event.type === 'calibration-timeout' && tracker.beginCalibration) tracker.canceller.calibration = null;
      if (event.type === 'pad') tracker.setPad?.(event);
      if (event.type !== 'cue') continue;
      replayCue(engine, tracker, event);
      target = event.midi;
      second = event.secondMidi;
      third = event.thirdMidi;
    }

    if (frame.time < from || frame.time <= lastTime || frame.time < (tracker.prompt?.start ?? -Infinity)) continue;
    lastTime = frame.time;
    let input = microphone.subarray(frame.end - micWindowSize, frame.end);
    if (frame.micWindow !== undefined && microphone === recording.mic) {
      const start = frame.micWindow * micWindowSize;
      input = micWindows.subarray(start, start + micWindowSize);
    }
    let ref = reference && frame.refRms !== null ? reference.subarray(frame.end - refWindowSize, frame.end) : null;
    if (ref && frame.refWindow !== undefined && reference === recording.ref) {
      const start = frame.refWindow * refWindowSize;
      ref = refWindows.subarray(start, start + refWindowSize);
    }
    const obs = tracker.process(input, frame.time, ref);
    if (target === null || frame.time < tracker.prompt?.responseAt || obs.midi === undefined) continue;
    if (tracker.prompt.secondBase && tracker.pairOverlap(frame.time, target, obs.midi, {})) continue;
    const answer = engine.responseDecision(target, obs.midi, obs.stableFor, obs.strongAttack);
    if (answer !== 'correct' && answer !== 'wrong') continue;
    tracker.commit(obs.midi);
    const partial = answer === 'correct' && second != null;
    submissions.push({ frame: frame.index, time: frame.time, target, midi: obs.midi,
      answer: partial ? 'partial' : answer, section: frame.section });
    if (partial) { target = second; second = third; third = null; }
  }
  return submissions;
}

function findFlights() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  return [root, join(root, 'tests', 'recordings')].filter(existsSync).flatMap(dir =>
    readdirSync(dir).filter(name => /^flight-.*\.wav$/i.test(name)).sort().map(name => join(dir, name)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const showTrace = args.includes('--trace');
  const paths = args.filter(arg => arg !== '--trace');
  const files = paths.length ? paths : findFlights();
  if (!files.length) {
    console.error('Keine Live-Aufnahmen gefunden. Lege die flight-*.wav-Dateien in den Projektordner oder übergib ihre Pfade.');
    process.exitCode = 1;
  }
  for (const file of files) {
    try {
      const recording = readDiagnosticWav(file);
      assert.equal(recording.meta?.format, 'intervalltrainer-flight', 'Expected a flight recording from index.html?debug=1');
      const engine = loadTrainer(process.env.TRAINER_HTML || trainerHtml);
      const { frames, audio, events, userAgent } = recording.meta;
      const paths = [...new Set(frames.map(frame => frame.path))].join(', ');
      if (engine.echoEngine !== (recording.meta.engine ?? null)) {
        const quietEnd = events.find(event => event.type === 'stage' && event.stage === 'waiting')?.time ?? Infinity;
        const original = events.filter(event => event.type === 'submit' && frames[event.frame].section === 'quiet');
        const current = replayCapturedAudio(recording, { engine, until: quietEnd });
        console.log(basename(file) + ' | ' + paths + ' | Ruhephase: ' + original.length +
          ' Live-Wertungen der Aufnahme, ' + current.length + ' Wertungen im Replay mit aktueller Tonerkennung');
        console.log('  Browserkennung: ' + userAgent);
        if (showTrace) {
          for (const submit of original) console.log(JSON.stringify(frames.slice(Math.max(0, submit.frame - 20), submit.frame + 1), null, 2));
        }
        continue;
      }
      const submissions = replayFlight(recording, engine);
      console.log(basename(file) + ' | ' + paths + ' | ' + frames.length + ' Frames, ' + submissions.length + ' Wertungen reproduziert');
      console.log('  Browserkennung: ' + userAgent);
      for (const submit of submissions) {
        const frame = frames[submit.frame];
        const phase = frame.section === 'playing' ? 'Mitspielen' : 'Ruhe';
        const delay = frame.bulkDelay === null ? '?' : (1000 * frame.bulkDelay / audio.analysisRate).toFixed(1) + ' ms';
        console.log('  ' + phase + ' bei ' + frame.time.toFixed(3) + ' s, Ziel ' + submit.target + ', erkannt ' + submit.midi.toFixed(2) +
          ' (' + submit.answer + '), refRms=' + (frame.refRms?.toExponential(3) ?? 'synthetisch') +
          ', bulkDelay=' + delay + ', Double-Talk=' + frame.doubleTalk + ', Sperrbänder=' + frame.suppressedBands.length);
        if (showTrace && phase === 'Ruhe') console.log(JSON.stringify(frames.slice(Math.max(0, submit.frame - 20), submit.frame + 1), null, 2));
      }
    } catch (error) {
      console.error(basename(file) + ' | ' + error.message);
      process.exitCode = 1;
    }
  }
}
