// Offline first-attempt replay. Never split the audio at an expected note change.
// Run with node tests/klangprobe.mjs [file.wav ...]. Recordings are local and optional.
import fs from 'node:fs';
import path from 'node:path';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadEngine, buildAnalysisStreams, calibrateTrackerFromPhase1 } from './analyze-corpus.mjs';

export function prepareTake(engine, file) {
  const { mic, ref, sampleRate, meta } = readDiagnosticWav(file);
  if (meta?.testType !== 'klangprobe-v1' || meta.sampleRate !== sampleRate || meta.samples !== mic.length) {
    throw new Error('Invalid Klangprobe recording: ' + file);
  }
  const streams = buildAnalysisStreams(mic, ref, sampleRate, engine);
  const calibrated = calibrateTrackerFromPhase1(engine, streams, meta);
  return { engine, meta, streams, calibrated };
}

export function replayCard(take, event, { phase = 0, preferences = {}, onFrame, assist } = {}) {
  const { engine, meta, streams, calibrated } = take;
  const { mic, ref, analysisRate: rate, stride, hop, pilotAt } = streams;
  const prefs = { ...engine.DEFAULT_PREFERENCES, ...preferences };
  const tracker = new engine.PitchTracker(rate);
  tracker.configure(prefs);
  tracker.speakerProfile = structuredClone(calibrated.speakerProfile);
  tracker.noise = calibrated.noise;
  const targets = event.targetMidi;
  const go = (event.playSignalSample ?? event.startSample) / meta.sampleRate;
  // No speaker playback on isolated exercises. Place a finished prompt far
  // enough in the past that it cannot blank the instrument's first attack.
  const real = event.cueMidi.length > 0;
  const end = real ? event.endSample / meta.sampleRate : go - 1.4;
  const start = real ? event.startSample / meta.sampleRate : end - .485;
  const hz = index => targets[index] == null ? null : engine.midiToHz(targets[index]);
  const prompt = tracker.cue({
    start, end, base: hz(0), secondBase: hz(1), thirdBase: hz(2),
    pairExtraSec: meta.pairExtraSec, pureCue: true, referenceGain: engine.volumeGain(meta.volumePercent),
    latency: (meta.baseLatency || 0) + (meta.outputLatency || 0) + (meta.trackSettings.latency || 0),
    listenGapMs: prefs.listenGapMs, strictEcho: prefs.strictEcho,
  });
  const first = Math.max(Math.ceil(event.windowStartSample / stride) + engine.CAPTURE_SIZE,
    Math.round((real ? start - .25 : go - .45) * rate));
  const last = Math.floor(event.windowEndSample / stride);
  const heard = [];
  let verdict = 'incomplete';
  for (let pos = first + Math.round(phase * rate / 1000); pos <= last; pos += hop) {
    const time = pos / rate;
    const trace = onFrame ? { sources: [] } : null;
    let ob = tracker.process(mic.subarray(pos - engine.CAPTURE_SIZE, pos), time,
      ref.subarray(pos - tracker.canceller.refRingSize, pos), trace, pilotAt(pos));
    const target = targets[heard.length];
    let decision = !prompt.gateOpen || ob.midi === undefined ? null
      : tracker.pairOverlap(time, target, ob.midi, prefs) ? 'overlap'
      : engine.responseDecision(target, ob.midi, ob.stableFor, ob.strongAttack, prefs);
    const ms = Math.round((time - go) * 1000);
    if (onFrame) onFrame({ ms, time, trace, tracker, ob, decision, pos });
    if (assist && prompt.gateOpen) {
      const review = assist({time, tracker, ob, decision, target, prefs});
      if (review === 'wait') continue;
      if (review === 'repeat') { verdict = 'repeat'; break; }
      if (review?.ob) { ob = review.ob; decision = review.decision; }
    }
    if (decision !== 'correct' && decision !== 'wrong') continue;
    heard.push({ midi: Math.round(ob.midi), ms });
    tracker.commit(ob.midi);
    if (decision === 'wrong') {
      verdict = heard.length === 1 && targets.length > 1 &&
        engine.checkAnswer(targets[1], ob.midi, prefs.tuningToleranceCents, prefs) === 'correct' ? 'repeat' : 'wrong';
      break;
    }
    if (heard.length === targets.length) {
      verdict = 'complete';
      break;
    }
  }
  return { id: event.id, group: event.group, kind: event.kind, expected: event.playMidi, targets, heard, verdict };
}

// Each card starts with the measured room profile and a fresh tracker. A
// missed opening note can therefore cost the whole exercise. The labels
// describe the instructions, not a transcription of the musician's actions.
export function scoreTake(take, options = {}) {
  const { createdAt, tags, events } = take.meta;
  const rows = [];
  for (const event of events) {
    if (event.kind === 'silence' || event.kind === 'anchors') continue;
    rows.push(replayCard(take, event, options));
    if (options.holds && event.group === 'single') {
      // Would a single strike incorrectly count twice while waiting for a repeat?
      const note = event.playMidi[0];
      rows.push(replayCard(take, { ...event, id: 'hold-' + event.number, group: 'hold',
        kind: 'hold', targetMidi: [note, note] }, options));
    }
  }
  return { createdAt, tags, rows };
}

function summary(rows) {
  const clean = rows.filter(r => ['play', 'answer'].includes(r.kind));
  const ratio = (items, test) => items.filter(test).length + '/' + items.length;
  const complete = r => r.verdict === 'complete';
  const triggers = kind => ratio(rows.filter(r => r.kind === kind), r => r.heard.length > 0);
  const totals = {
    complete: ratio(clean, complete),
    EF: ratio(clean.filter(r => r.targets.join() === '64,65'), complete),
    lowFH: ratio(clean.filter(r => ['53,59', '59,53'].includes(r.targets.join())), complete),
    highFH: ratio(clean.filter(r => ['77,83', '83,77'].includes(r.targets.join())), complete),
    fast: ratio(clean.filter(r => r.group === 'fast'), complete),
    withCue: ratio(clean.filter(r => r.kind === 'answer'), complete),
    wrong: clean.filter(r => r.verdict === 'wrong').length,
    repeat: clean.filter(r => r.verdict === 'repeat').length,
    speakerTriggers: triggers('cueOnly'),
    keyTriggers: triggers('keys'),
    falseAccept: ratio(rows.filter(r => ['mismatch', 'omit'].includes(r.kind)), complete),
  };
  const holds = rows.filter(r => r.kind === 'hold' && r.heard[0]?.midi === r.targets[0]);
  if (holds.length) totals.extra = ratio(holds, r => r.heard.length > 1);
  return totals;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const flags = process.argv.slice(2);
  const phase = Number(flags.find(f => f.startsWith('--phase='))?.slice(8) ?? 0);
  const holds = flags.includes('--holds');
  if (!(phase >= 0 && phase < 18)) throw new Error('Use --phase=0 to --phase=17 (milliseconds)');
  const files = flags.filter(f => !f.startsWith('--'));
  if (!files.length) {
    const dir = path.join(import.meta.dirname, '..', 'testsounds');
    if (fs.existsSync(dir)) files.push(...fs.readdirSync(dir).filter(f => /^klangprobe_.*\.wav$/i.test(f))
      .map(f => path.join(dir, f)));
  }
  if (!files.length) throw new Error('No Klangprobe WAVs in testsounds/. Supply one or more files.');
  const engine = loadEngine();
  const results = files.map(file => scoreTake(prepareTake(engine, file), { phase, holds }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (flags.includes('--json')) {
    console.log(JSON.stringify({ phase, results }));
  } else {
    console.log('First attempt vs instructions, isolated cards, phase %d ms. Counts refer to whole exercises.', phase);
    console.table([...results.map(({ createdAt, tags, rows }) => ({
      take: [createdAt.slice(11, 19), tags.device, tags.instrument, tags.sound, tags.distanceCm + 'cm',
        tags.tritonus ? 'Tritonus' : ''].join(' ').trim(),
      ...summary(rows),
    })), { take: 'All', ...summary(results.flatMap(r => r.rows)) }]);
  }
}
