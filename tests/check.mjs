import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInContext } from 'node:vm';
import { createTrainerContext } from './trainer-context.mjs';
import { test } from 'node:test';
import { primeRoom, rooms } from './audio-matrix.mjs';
import { loadEngine } from './analyze-corpus.mjs';
import { replayCard } from './klangprobe.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = createTrainerContext(html, { compileApplication: true });
const {
  STAGES, CHROMATIC_STAGES, SCALE, CHROMATIC_SCALE, makeInterval, createProfile, parseProfile, overallProgress, rawOverallProgress,
  diatonicProgress, chromaticProgress, completionTarget, checkAnswer, Training, recordAccuracyMilestone, TonalContext, diagnoseChromaticError,
  toggleIntervalBoost, clearIntervalBoosts, activeBoostKeys, challengeStatus, skillReady, BOOST_ROUNDS,
  jumpToStage, stageProgressSummary, stageLocalProgress, rawStageLocalProgress, stageStatus, recentBreakthroughs, crossModeStageTransfer, estimateSuccess, skillFluency,
  Yin, PitchTracker, FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, SOUND, midiToHz, renderReference, renderCalibration,
  renderAnchorCalibration, measurePilotBands, measureAnchorProfile, PILOT_CANDIDATES, PILOT_AMPS, ANCHOR_PROBES,
  RoomFilter, measureRoomResponse, TIMBRES, PianoSound,
  HARMONY_STAGES, CHROMATIC_HARMONY_STAGES, HARMONY_CHORD_BY_ID, hasVoiceParallels, NATURAL_PCS, mod,
  PAD_TIMBRES, PAD_PRESETS, renderPadChord, padGain, responseDecision, DEFAULT_PREFERENCES,
} = runInContext(`({ STAGES, CHROMATIC_STAGES, SCALE, CHROMATIC_SCALE, makeInterval, createProfile, parseProfile,
  overallProgress, rawOverallProgress, diatonicProgress, chromaticProgress, completionTarget, checkAnswer, Training, recordAccuracyMilestone, TonalContext, diagnoseChromaticError,
  toggleIntervalBoost, clearIntervalBoosts, activeBoostKeys, challengeStatus, skillReady, BOOST_ROUNDS,
  jumpToStage, stageProgressSummary, stageLocalProgress, rawStageLocalProgress, stageStatus, recentBreakthroughs, crossModeStageTransfer, estimateSuccess, skillFluency,
  Yin, PitchTracker, FRAME_SIZE, CAPTURE_SIZE, ANALYSIS_INTERVAL, SOUND, midiToHz, renderReference, renderCalibration,
  renderAnchorCalibration, measurePilotBands, measureAnchorProfile, PILOT_CANDIDATES, PILOT_AMPS, ANCHOR_PROBES,
  RoomFilter, measureRoomResponse, TIMBRES, PianoSound,
  HARMONY_STAGES, CHROMATIC_HARMONY_STAGES, HARMONY_CHORD_BY_ID, hasVoiceParallels, NATURAL_PCS, mod,
  PAD_TIMBRES, PAD_PRESETS, renderPadChord, padGain, responseDecision, DEFAULT_PREFERENCES })`, context);

const note = (midi) => SCALE.find((item) => item.midi === midi);
const steps = (key) => Number(key.split(':')[0]);

test('guided test covers every kind of strike evenly and counts only finished steps', () => {
  const { guideSteps, guideSummary, codeStamp } = runInContext('({ guideSteps, guideSummary, codeStamp })', context);
  const plan = guideSteps(), played = plan.filter(s => !s.rest);
  assert.equal(played.length, 32);
  assert.equal(plan.length - played.length, 4);
  for (const pad of [true, false]) {
    for (const soft of [true, false]) {
      assert.equal(played.filter(s => (s.kind === 'pad') === pad && s.soft === soft).length, 8, `pad ${pad}, soft ${soft}`);
    }
  }
  for (const [i, step] of plan.entries()) {
    assert.ok(step.midi >= 59 && step.midi <= 72);
    assert.equal(step.kind === 'pad', step.voices.includes(step.midi));
    if (i) assert.notEqual(step.midi, plan[i - 1].midi, 'A repeated note cannot be told from a ringing one');
  }
  plan.forEach((step, i) => Object.assign(step, { done: i < 7, answer: 'correct', via: 'microphone', heardMidi: step.midi }));
  Object.assign(plan[0], { answer: 'wrong', heardMidi: 59 });
  Object.assign(plan[1], { answer: null });
  Object.assign(plan[3], { via: 'supported' });
  // Steps 1 to 7 hold six strikes and one rest that answered itself.
  const summary = JSON.parse(JSON.stringify(guideSummary(plan)));
  assert.deepEqual(summary, {
    heard: 4, total: 6, assisted: 1,
    pad: { soft: { heard: 1, total: 1 }, loud: { heard: 1, total: 2 } },
    clear: { soft: { heard: 1, total: 2 }, loud: { heard: 1, total: 1 } },
    missed: [{ midi: 62, soft: true }], wrong: [{ midi: 60, soft: false, heardMidi: 59 }],
    rests: { answered: 1, total: 1 },
  });
  assert.equal(codeStamp(['a']), 'e40c292c');
  assert.equal(codeStamp(['foo', 'bar']), 'bf9cf968');
});

test('the two-note test covers every way of playing at every loudness and tells what was missed', () => {
  const { pairSteps, guideSummary } = runInContext('({ pairSteps, guideSummary })', context);
  const plan = pairSteps(), of = (key, value) => plan.filter(s => s[key] === value).length;
  assert.equal(plan.length, 32);
  assert.deepEqual(['calm', 'fast', 'held', 'soft', 'early', 'into', 'other', 'rest', 'keys'].map(way => of('way', way)), [5, 5, 4, 4, 3, 4, 3, 3, 1]);
  assert.deepEqual([of('level', 'own'), of('level', 'loud')], [22, 10]);
  assert.equal(plan.findIndex(s => s.level === 'loud'), 22, 'the volume never drops during the test');
  const high = plan.filter(s => Math.min(...s.play) >= 72), highOf = (key, value) => high.filter(s => s[key] === value).length;
  for (const way of ['calm', 'fast', 'held', 'soft', 'early', 'into', 'other', 'rest']) assert.ok(highOf('way', way) && highOf('way', way) < of('way', way), way);
  for (const level of ['own', 'loud']) assert.ok(highOf('level', level) >= 4);
  assert.equal(Math.max(...plan.flatMap(s => s.notes)), Math.max(...HARMONY_STAGES.map(s => s.high)));
  for (const step of plan) {
    assert.ok([...step.notes, ...step.play].every(m => m >= 59 && m <= 84) && step.notes[0] !== step.notes[1]);
    assert.equal(step.midi, step.notes[0]);
    assert.equal(step.play[1] !== step.notes[1], step.way === 'other');
  }
  const answer = (step, ...parts) => Object.assign(step, { done: true, parts: parts.map(answer => ({ answer, via: 'microphone' })), answer: parts.at(-1) ?? null, heardMidi: 61 });
  for (const step of plan) step.rest ? answer(step) : step.way === 'other' ? answer(step, 'correct', 'wrong') : answer(step, 'correct', 'correct');
  assert.deepEqual(JSON.parse(JSON.stringify(guideSummary(plan).second)), { heard: 25, total: 25 });
  answer(plan[0], 'correct').answer = null;
  answer(plan[1], 'repeat');
  answer(plan[2], 'correct', 'wrong');
  answer(plan.find(s => s.way === 'other'), 'correct', 'correct');
  answer(plan.find(s => s.way === 'keys'), 'correct').answer = null;
  plan.find(s => s.play.join() === '84,79').done = false;
  const summary = JSON.parse(JSON.stringify(guideSummary(plan)));
  assert.deepEqual([summary.heard, summary.total, summary.first, summary.second], [21, 24, { heard: 23, total: 24 }, { heard: 21, total: 23 }]);
  assert.deepEqual([summary.ways.calm, summary.levels.own], [{ heard: 4, total: 5 }, { heard: 14, total: 17 }]);
  assert.deepEqual(summary.heights, { mid: { heard: 12, total: 14 }, high: { heard: 9, total: 10 } });
  assert.deepEqual([summary.missed.length, summary.wrong, summary.others, summary.rests],
    [2, [{ play: [64, 65], way: 'held', heardMidi: 61 }], { taken: 1, total: 3 }, { answered: 1, total: 4 }]);
});

test('the Casio test holds every octave in both directions, with and without chords, and traps for a missing note', () => {
  const { pairSteps, guideSummary, CASIO_BLOCKS } = runInContext('({ pairSteps, guideSummary, CASIO_BLOCKS })', context);
  const plan = pairSteps(CASIO_BLOCKS), plain = plan.filter(s => !s.voices), pad = plan.filter(s => s.voices);
  const played = plan.filter(s => !s.rest && !['other', 'first', 'last'].includes(s.way));
  const span = s => s.notes[1] - s.notes[0], octaves = played.filter(s => Math.abs(span(s)) === 12);
  assert.deepEqual([plan.length, plain.length, pad.length], [44, 23, 21]);
  assert.equal(plan.findIndex(s => s.voices), plain.length, 'the chords come last, so no pad rings into the part without them');
  const white = [53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];
  assert.equal(octaves.map(s => s.notes.join('-')).sort().join(), white.flatMap(m => [m + '-' + (m + 12), (m + 12) + '-' + m]).sort().join());
  for (const way of ['calm', 'fast', 'held', 'short', 'early', 'into']) {
    for (const part of [plain, pad]) for (const step of [12, -12]) {
      assert.equal(part.filter(s => s.way === way && span(s) === step).length, 1, `${way} ${step}`);
    }
  }
  for (const part of [plain, pad]) for (const [way, total] of [['first', 2], ['last', 2], ['other', 1], ['rest', 1], ['keys', 1]]) {
    assert.equal(part.filter(s => s.way === way).length, total, way);
  }
  for (const [i, step] of plan.entries()) {
    assert.ok([...step.notes, ...step.play].every(m => m >= 53 && m <= 84), 'the small Casio has the keys from F3 to C6');
    assert.deepEqual([...step.play], step.way === 'first' ? [step.notes[0]] : step.way === 'last' ? [step.notes[1]] : [step.notes[0], step.play[1]]);
    if (i) assert.notEqual(step.play[0], plan[i - 1].play.at(-1), 'A repeated note cannot be told from a ringing one');
  }
  const answer = (step, ...parts) => Object.assign(step, { done: true, parts: parts.map(answer => ({ answer, via: 'microphone' })), answer: parts.at(-1) ?? null, heardMidi: 61 });
  for (const step of plan) {
    if (step.rest) answer(step);
    else if (step.way === 'first') answer(step, 'correct').answer = null;
    else if (step.way === 'last') answer(step, 'repeat');
    else answer(step, 'correct', step.way === 'other' ? 'wrong' : 'correct');
  }
  const summary = () => JSON.parse(JSON.stringify(guideSummary(plan)));
  const all = { heard: 12, total: 12 };
  assert.deepEqual(summary().parts, { plainOctaves: all, plainOthers: { heard: 4, total: 4 }, padOctaves: all, padOthers: { heard: 2, total: 2 }, octavesUp: all, octavesDown: all });
  assert.deepEqual([summary().heard, summary().others, summary().traps, summary().rests], [30, { taken: 0, total: 10 }, [], { answered: 0, total: 4 }]);
  // The octave is missed, the ringing note counts as its octave, and the second note alone counts as the first.
  answer(octaves[0], 'correct').answer = null;
  answer(plain.find(s => s.way === 'first'), 'correct', 'correct');
  answer(pad.find(s => s.way === 'last'), 'correct').answer = null;
  assert.deepEqual([summary().parts.plainOctaves, summary().parts.octavesUp], [{ heard: 11, total: 12 }, { heard: 11, total: 12 }]);
  assert.deepEqual([summary().missed, summary().others], [[{ play: [60, 72], way: 'calm' }], { taken: 2, total: 10 }]);
  assert.equal(summary().traps.map(s => s.way).join(), 'first,last');
  assert.equal(Object.keys(summary().ways).join(), 'calm,fast,held,short,early,into');
});

test('refactor DSP changes prompt tones only after acoustic arrival', () => {
  const tr = new PitchTracker(12000);
  const q = tr.cue({
    start: 1, end: 1.77, base: midiToHz(60),
    secondBase: midiToHz(62), thirdBase: midiToHz(64), pureCue: true,
  });
  q.pilotFirstSeen = 1.05;
  const original = tr.echoWindowState(1);
  assert.equal(tr.advancePromptTone(q, q.join + .049, original), original);
  assert.equal(q.base, midiToHz(60));
  tr.advancePromptTone(q, q.join + .051, original);
  assert.equal(q.base, midiToHz(62));
  assert.equal(q.onLast, false);
  tr.advancePromptTone(q, q.lastJoin + .051, original);
  assert.equal(q.base, midiToHz(64));
  assert.equal(q.onLast, true);
  assert.equal(tr.prompt, q);
});

test('refactor DSP preserves synthetic reference selection between active render windows', () => {
  const c = new PitchTracker(12000).canceller;
  const ref = new Float32Array(FRAME_SIZE);
  c.pad = { start: 0, end: 3, cancelledAt: Infinity };
  c.sources.push({ start: 1, end: 2, cancelledAt: Infinity });
  c.useSyntheticReference = false;
  function verify(t, level, expected) {
    c.updateReferenceMode(level === null ? null : ref.fill(level), t, true);
    assert.equal(c.useSyntheticReference, expected, 'reference at ' + t);
  }
  verify(.5, 0, false);
  verify(1 + .035, 0, false);
  verify(1.04, .00003, true);
  verify(1.05, null, true);
  verify(2 - .16, .00005, true);
  verify(1.8, .00005, false);
  c.sources[0].cancelledAt = 1.5;
  verify(1.5, 0, false);
  c.sources.length = 0;
  verify(.12, 0, false);
  verify(.13, 0, true);
  verify(3 - .4, .00005, true);
  verify(2, .00005, false);
});

test('refactor DSP tracks three cue tones and gate timing with and without speaker delay', () => {
  for (const delay of [0, .05]) {
    const tr = new PitchTracker(12000);
    const reference = renderReference(midiToHz(60), SOUND.pure, 12000, .2, .045, null, midiToHz(62), undefined, midiToHz(64));
    const q = tr.cue({ start: 1, end: 1.77, base: midiToHz(60),
      reference, referenceRate: 12000, frequencies: [midiToHz(60)], echoCanceller: true,
      secondBase: midiToHz(62), thirdBase: midiToHz(64), pureCue: true });
    q.speakerFirstSeen = q.start + delay;
    const frame = new Float32Array(CAPTURE_SIZE);
    for (const [t, midi] of [[q.join - .001,60], [q.join + .001,62], [q.lastJoin - .001,62], [q.lastJoin + .001,64]]) {
      const trace = { sources: [] };
      tr.process(frame, t + delay, null, trace);
      assert.equal(tr.prompt, q);
      assert.equal(q.base, midiToHz(midi));
      assert.equal(!!q.onLast, midi === 64);
      assert.equal(q.gateOpen, midi === 64 && t + delay >= q.responseAt);
      assert.equal(trace.referenceSource, 'synthetic');
    }
  }
});

test('refactor DSP uses fresh capture buffers per channel and reuses them on every read', () => {
  const { createCaptureReader, captureNodeOptions } = runInContext('({createCaptureReader, captureNodeOptions})', context);
  const a = { connect() {}, getFloatTimeDomainData(raw) { for (let i=0; i<raw.length; i++) raw[i]=i; } };
  const ctx = { createAnalyser: () => a }, src = { connect: () => a };
  const read = () => createCaptureReader(ctx, src, 3, 4, {});
  const mic = read(), ref = read(), first = mic.output;
  assert.notEqual(first, ref.output);
  assert.equal(a.fftSize, 16);
  for (let i=0; i<2; i++) {
    mic.read();
    mic.downsample();
    assert.equal(first, mic.output);
    assert.deepEqual([...first], [5.5, 9.5, 13.5]);
  }
  for (const diagnostic of [true,false]) {
    const options = captureNodeOptions(4, 9600, diagnostic);
    const p = options.processorOptions;
    assert.deepEqual([options.numberOfInputs, p.size, p.refSize, p.interval, p.stride, p.diagnostic],
      [3, 3072, 9600, .018, 4, diagnostic]);
  }
});

test('refactor DSP keeps capture rates and filter order', () => {
  const { captureStride, connectCaptureBand } =
    runInContext('({ captureStride, connectCaptureBand })', context);
  for (const [rate, stride, expected] of [
    [16000, 1, 16000], [44100, 4, 11025], [48000, 4, 12000], [96000, 8, 12000],
  ]) {
    assert.equal(captureStride(rate), stride);
    assert.equal(rate / stride, expected);
    const path = [];
    function makeNode() {
      return { frequency: {}, Q: {}, connect(next) { path.push(next); return next; } };
    }
    const ctx = { sampleRate: rate, createBiquadFilter: makeNode };
    const output = connectCaptureBand(ctx, makeNode());
    assert.equal(output, path[1]);
    assert.deepEqual(path.map(n => [n.type, n.frequency.value, n.Q.value]), [
      ['highpass', 36, .707], ['lowpass', Math.min(3900, rate * .19), .707],
    ]);
  }
});

test('a question over the pad is quieter, evenly loud and spared by the pad overtones', () => {
  const Practice = runInContext('PracticeAudio', context), sent = [], events = [];
  const node = () => ({ gain: {}, connect(next) { return next; }, disconnect() {}, start() {}, stop() {} });
  const a = new Practice(() => {}, () => {});
  a.context = { currentTime: 1, state: 'running', sampleRate: rate, createGain: node, createBufferSource: node,
    createBuffer: (_, length, sampleRate) => ({ duration: length / sampleRate, copyToChannel() {} }) };
  a.output = node();
  a.outputLevel = .6;
  a.silenceCue = () => {};
  a.playPad = () => {};
  a.recorder = { active: true, event: (type, time, info) => events.push(info), beginQuiet() {} };
  a.tracker = { settings: {}, canceller: { room: {} }, cue: info => { sent.push(info); return {}; } };
  const options = { secondMidi: 84, pad: { voices: [48, 55, 60, 64] }, padLevel: 65, cueDurationMs: 200, cueReleaseMs: 45 };
  a.cue(60, 'pure', 'start', { ...options, padLevel: 0 });
  a.cue(60, 'pure', 'start', options);
  const db = (from, to) => {
    const power = info => info.reference.slice(from * rate, to * rate).reduce((sum, x) => sum + x * x, 0);
    return 10 * Math.log10(power(sent[1]) / power(sent[0]));
  };
  assert.ok(Math.abs(db(.05, .25) + 8) < .1, `C4 ${db(.05, .25)} dB`);
  assert.ok(Math.abs(db(.32, .44) + 16) < .1, `C6 ${db(.32, .44)} dB`);
  assert.equal(events[0].levels, null);
  assert.equal(events[1].levels.length, 2);
  assert.deepEqual([...a.padState.asked], [60, 84]);

  const param = () => ({ cancelScheduledValues() {}, setValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; } });
  a.padState.gaps = [0, 1, 2].map(() => ({ filter: { gain: param(), frequency: param() }, midi: null }));
  a.spareAskedNotes([48, 55, 60, 64], 2);
  const [own, high, none] = a.padState.gaps;
  assert.equal(own.midi, null, 'a voice of the chord stays');
  assert.equal(high.filter.frequency.value, midiToHz(84));
  assert.equal(high.filter.gain.value, -24);
  assert.equal(none.midi, null);
  a.padState.asked = [62];
  a.spareAskedNotes([48, 55, 60, 64], 4);
  assert.ok(a.padState.gaps.every(gap => gap.midi === null && !gap.filter.gain.value), 'next to a voice nothing is taken away');
});

test('refactor pad keeps common voices on a repeated chord', () => {
  const Practice = runInContext('PracticeAudio', context);
  const session = new Practice(() => {}, () => {});
  const sent = [];
  session.context = { currentTime: 2 };
  session.outputLevel = .6;
  session.tracker = { setPad: info => sent.push(info) };
  const state = session.padState;
  state.start = 1;
  state.preset = 'juno';
  const held = {};
  state.notes.set(60, held);
  state.notes.set(64, {});
  session.schedulePadMaster = (at, gain, preset, smooth) => {
    assert.equal(smooth, true);
    state.fadeEnd = at + 3;
    return state.fadeEnd;
  };
  session.createPadNote = () => assert.fail('unexpected new voice');
  session.playPad([64, 60, 60], 'juno', 65, 2.5, .04);
  assert.equal(state.notes.get(60), held);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].start, 1);
  assert.equal(sent[0].end, state.fadeEnd);
  assert.equal(sent[0].latency, .04);
  assert.equal(sent[0].sameVoices, true);
  assert.deepEqual(Array.from(sent[0].voices), [64, 60]);
});

test('refactor pad tracks changed voices, preset changes and fade times', () => {
  const Practice = runInContext('PracticeAudio', context);
  const a = new Practice(() => {}, () => {});
  const sent = [], faded = [];
  a.context = { currentTime: 1 };
  a.tracker = { setPad: info => sent.push(info) };
  a.ensurePadBus = () => {};
  a.schedulePadMaster = at => at + 3;
  a.createPadNote = (midi, weight) => ({ midi, weight });
  a.fadeOutPadNote = (n, start, duration) => faded.push([n.midi, start, duration]);
  a.playPad([60, 64, 67], 'juno', 65, 1.5, .04);
  const first = a.padState.notes.get(60);
  assert.equal(sent[0].attackEnd, 1.5 + PAD_PRESETS.juno.attack);
  a.playPad([60, 65, 69], 'juno', 65, 2, .04);
  assert.equal(a.padState.notes.get(60), first);
  assert.deepEqual(faded, [[64, 2, .215], [67, 2, .215]]);
  assert.deepEqual([...sent[1].fadingVoices], [64, 67]);
  assert.equal(sent[1].fadingUntil, 2.32);
  assert.deepEqual([...sent[1].freqs], [60, 65, 69].map(midiToHz));
  assert.equal(sent[1].padGain, padGain(65));
  a.playPad([60, 65, 69], 'glass', 65, 2.5, .04);
  assert.notEqual(a.padState.notes.get(60), first);
  assert.deepEqual([...sent[2].fadingVoices], [60, 65, 69]);
  let fade;
  a.fadeOutPad = seconds => { fade = seconds; };
  a.playPad([60], 'glass', 0);
  assert.equal(fade, .22);
});

test('refactor session health uses the wall clock and closing immediately releases the stream', () => {
  const vm = createTrainerContext(html);
  let now = 1600, closed = 0, stopped = 0;
  Object.assign(vm, { performance: { now: () => now }, clearInterval, setTimeout, clearTimeout });
  const Practice = runInContext('PracticeAudio', vm);
  const a = new Practice(() => {}, () => {});
  const track = { readyState: 'live', muted: false, stop() { stopped++; } };
  a.stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  a.context = { state: 'running', close: async () => { closed++; } };
  a.tracker = {};
  a.openedWallAt = 100;
  assert.ok(a.isMicHealthy());
  now++;
  assert.equal(a.isMicHealthy(), false);
  a.openedWallAt = 0;
  assert.ok(a.isMicHealthy());
  a.lastFrameWallAt = 101;
  assert.ok(a.isMicHealthy());
  track.muted = true;
  assert.equal(a.isMicHealthy(), false);
  track.muted = false;
  now++;
  assert.equal(a.isMicHealthy(), false);
  a.silenceCue = () => {};
  a.padState.notes.set(60, {});
  a.fadeOutPad = fade => assert.equal(fade, .28);
  a.close(true);
  a.close(false);
  assert.deepEqual([stopped, closed, Practice.pendingCloses.size], [1, 0, 1]);
  Practice.flushClosing();
  assert.deepEqual([stopped, closed, Practice.pendingCloses.size], [1, 1, 0]);
});

test('refactor round stores response times in (0, 15] in both pitch systems', () => {
  for (const mode of ['diatonic', 'chromatic']) {
    const p = createProfile();
    p.mode = mode;
    p.chromaticUnlocked = true;
    const g = new Training(p, randomSource(41));
    g.submitKey(g.current.note.midi, .4);
    const interval = g.current.interval;
    const key = interval.keys.directions;
    for (const sec of [0, 15, 15.001]) recordTime(p, { interval }, sec, g.mode);
    const series = g.state.timing[g.mode][key];
    assert.deepEqual(Array.from(series, t => t.sec), [15]);
    assert.doesNotThrow(() => parseProfile(JSON.stringify(p)));
    for (const bad of [0, 15.001]) {
      series[0].sec = bad;
      assert.throws(() => parseProfile(JSON.stringify(p)));
    }
  }
});

const IssueRecorder = runInContext('IssueRecorder', context);
function issueSession() {
  const recorder = new IssueRecorder();
  recorder.configure({ sampleRate: 100 }, { getSettings: () => ({ deviceId: 'private' }) }, 1, 100);
  const prompt = (playbackId, start, ...midis) => recorder.prompt(
    { playbackId, start, join: start + 1, lastJoin: start + midis.length - 1, end: start + midis.length },
    { id: playbackId, notes: midis.map(midi => ({ midi })) }, 'pure');
  const capture = (time, value) => recorder.capture(new Float32Array(100).fill(value),
    new Float32Array(100).fill(-value), time, null, time);
  return { recorder, prompt, capture };
}

test('Issue recorder limits both channels and diagnostics to the last three audible notes', () => {
  const { recorder, prompt, capture } = issueSession();
  assert.equal(capture(1, 99), null);
  prompt(1, 1, 60);
  capture(2, 1);
  recorder.event('piano-assist', 1.8, { kind: 'original' });
  prompt(2, 2, 62, 64, 65);
  capture(3, 2);
  capture(4, 3);
  assert.equal(recorder.notes.length, 3);
  capture(5, 4);
  assert.ok(recorder.ring.subarray(200, 400).every(v => v === 0));
  recorder.answer(2, 0, 5, 62, 'partial', 'microphone');
  recorder.answer(2, 1, 5.1, 64, 'partial', 'microphone');
  recorder.answer(2, 2, 5.2, 65, 'correct', 'microphone');
  prompt(3, 6, 67);
  capture(5.5, 5);
  const { wave, meta, selected } = recorder.mark(5.5);
  assert.deepEqual(Array.from(meta.notes, n => n.midi), [62, 64, 65]);
  assert.equal(selected, 2);
  assert.deepEqual(Array.from(meta.events, e => [e.type, e.target]), [['answer',62],['answer',64],['answer',65]]);
  assert.equal(meta.frames[0].time, 3);
  assert.equal(meta.frames.at(-1).end, 350);
  assert.equal(wave.length, 700);
  assert.ok(wave.every((v, i) => v === (i % 2 ? -1 : 1) * (2 + Math.floor(i / 200))));
  assert.ok(capture(7, 9));
  assert.equal(recorder.active, true);
  assert.equal(recorder.frames.at(-1).end, 700);
  const next = recorder.mark(7);
  assert.equal(next.meta.sampleOrigin, 300);
  assert.deepEqual(Array.from(next.meta.frames, f => f.end), [100, 200, 250, 400]);
  assert.equal(next.meta.notes.at(-1).midi, 67);
  assert.equal(meta.frames.at(-1).end, 350);
  recorder.finish();
  assert.equal(recorder.ring, null);
  assert.equal(meta.frames.length, 4);
  assert.equal(wave[0], 2);
  assert.ok(!JSON.stringify(meta).includes('private'));
});

test('MIDI reference continues across exports, ignores other messages and detaches on pause', () => {
  const { recorder, prompt, capture } = issueSession();
  const clock = {state:'running', currentTime:1.75};
  const port = new EventTarget();
  const send = (...data) => port.dispatchEvent(Object.assign(new Event('midimessage'),{data}));
  context.performance = performance;
  try {
    recorder.listenMidi(port, clock);
    prompt(1, 1, 60);
    capture(2, 1);
    send(0x90, 50, 80);
    recorder.event('piano-block', 2.2, {end:1.9, notes:[50]});
    prompt(2, 2, 61, 62, 63);
    capture(5, 1);
    clock.currentTime = 4;
    send(0xb0, 64, 127);
    send(0x92, 75, 120);
    send(0x92, 75, 0);
    send(0x82, 77, 42);
    recorder.event('piano-block', 4.9, {end:4.8, notes:[73]});
    const {meta} = recorder.mark(5);
    assert.deepEqual(Array.from(meta.midi,e=>[e.on,e.channel,e.midi,e.velocity]),
      [[true,3,75,120],[false,3,75,0],[false,3,77,42]]);
    assert.ok(meta.midi.every(e=>Math.abs(e.offset-2)<.1));
    assert.equal(meta.events.length,1);
    assert.equal(meta.events[0].notes[0],73);
    assert.ok(recorder.stopMidi);
    clock.currentTime = 5.2;
    send(0x90, 68, 109);
    capture(5.5, 2);
    assert.deepEqual(Array.from(recorder.mark(5.5).meta.midi, e => e.midi), [75,75,77,68]);
    assert.ok(meta.notes.every(n=>!n.result));
    recorder.finish();
    assert.equal(recorder.stopMidi, null);
    assert.equal(meta.midi.length,3);
    const other=issueSession().recorder;
    other.listenMidi(port,clock);
    other.finish();
    assert.equal(other.stopMidi,null);
  } finally { delete context.performance; }
});

test('Tonal arbitration rejects upper partials, the subharmonic of a held note and stale candidates', () => {
  const tracker = new PitchTracker(12000);
  tracker.clearAttack();
  const spectral = tracker.previousSpectrum;
  const set = (hz,value) => { spectral[Math.round(hz/tracker.ringing.binHz)] = value; };
  const f = midiToHz(71);
  set(f, 6);
  set(2*f, 8);
  assert.ok(tracker.preferTonal({midi:59},{midi:71},null,spectral,1,false));
  set(1.5*f, 5);
  assert.ok(!tracker.preferTonal({midi:59},{midi:71},null,spectral,1.018,false));
  tracker.commit(71);
  assert.ok(!tracker.preferTonal(null,{midi:59},{midi:71,clarity:.99},spectral,1.2,true));
  assert.ok(!tracker.preferTonal({midi:64},{midi:83},null,spectral,1.3,true));
  tracker.clearAttack();
  assert.equal(tracker.tonalAt,-Infinity);
});

test('Issue recorder wraps at 30 seconds, drops stale verdicts and trims up to the click', () => {
  const { recorder, prompt, capture } = issueSession();
  prompt(1, 0, 60);
  capture(1, 1);
  recorder.answer(1, 0, 1, 60, 'correct', 'microphone');
  prompt(2, 1, 62);
  for (let second = 2; second <= 75; second++) capture(second, second);
  assert.equal(recorder.frames.length, 30);
  assert.equal(recorder.ring.length, 6000);
  const { wave, meta, selected } = recorder.mark(75.25);
  assert.equal(meta.duration, 29.75);
  assert.equal(meta.sampleOrigin, 4525);
  assert.deepEqual(Array.from(meta.notes, n => n.midi), [62]);
  assert.equal(meta.notes[selected].result, null);
  assert.ok(meta.notes[selected].clipped);
  assert.equal(meta.frames[0].end, 75);
  assert.ok(wave.every((v, i) => v === (i % 2 ? -1 : 1) * (46 + Math.floor((i + 50) / 200))));
});

test('Issue recorder preserves the cause of an automatic replay after the first cue leaves the clip', () => {
  for (const [answer, input, cause] of [
    ['wrong', 'microphone', 'graded-miss'],
    ['repeat', 'microphone', 'possible-missed-first-note'],
    ['repeat', 'repeat', 'network-recheck'],
  ]) {
    const {recorder, prompt, capture} = issueSession();
    prompt(1, 0, 60, 64, 67);
    capture(3, 1);
    recorder.answer(1, 0, 3, 64, answer, input, 'wrong', true);
    recorder.prompt({playbackId:2, start:3.1, join:3.3, lastJoin:3.5, end:3.7,
      reason:answer === 'wrong' ? 'retry' : 'recovery'}, {id:1, notes:[60,64,67].map(midi => ({midi}))}, 'pure');
    capture(3.6, 2);
    const {meta, selected} = recorder.mark(3.6);
    const issue = IssueRecorder.describe(meta, selected);
    assert.equal(issue.index, null);
    assert.equal(issue.outcome, answer);
    assert.equal(issue.playbackId, 1);
    assert.equal(meta.trigger.cause, cause);
    assert.equal(meta.trigger.target, 60);
    assert.equal(meta.trigger.midi, 64);
    assert.equal(meta.trigger.inClip, false);
    assert.ok(meta.notes.every(n => n.playbackId === 2));
    assert.equal(meta.events.length, 0);
    capture(34, 3);
    assert.equal(recorder.mark(34).meta.trigger, null);
  }
});

test('Issue recorder distinguishes a just graded note from an unanswered follow-up', () => {
  for (const delay of [.5, 2]) {
    const { recorder, prompt, capture } = issueSession();
    prompt(1, 0, 60);
    capture(1, 1);
    recorder.answer(1, 0, 1, 61, 'wrong', 'microphone');
    prompt(2, 1.2, 60);
    capture(1 + delay, 2);
    const { meta, selected } = recorder.mark(1 + delay);
    assert.equal(meta.notes[selected].playbackId, delay < 1 ? 1 : 2);
  }
});

test('Issue recorder reports evidence for a new ungraded pitch without requiring a manual diagnosis', () => {
  const { recorder, prompt, capture } = issueSession();
  prompt(1, 0, 60);
  capture(1, 1);
  recorder.answer(1, 0, 1, 60, 'correct', 'microphone');
  prompt(2, 1.1, 62);
  Object.assign(capture(1.3, 2), {
    playbackId: 2, part: 0, pitchReason: 'candidate', observation: { midi: 62.25, stableFor: .018 },
  });
  Object.assign(capture(1.4, 3), { playbackId: 2, part: 0, pitchReason: 'speaker-cue' });
  const { meta, selected } = recorder.mark(1.5);
  const report = IssueRecorder.describe(meta, selected);
  assert.equal(report.outcome, 'unanswered');
  assert.equal(report.target, 62);
  assert.equal(report.longestCandidate.cents, 25);
  assert.equal(report.pitchReasons['speaker-cue'], 1);
  assert.equal(report.firstFrame, 1);
  assert.equal(report.lastFrame, 2);
  assert.equal(IssueRecorder.describe(meta, 0).outcome, 'correct');
});

function randomSource(seed = 42) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function lessonTrace(mode, stage, seed, mistakes, preview, narrow = false) {
  const p = createProfile();
  p.chromaticUnlocked = true;
  p.mode = mode;
  const st = mode === 'diatonic' ? p : p[mode];
  st.stage = stage;
  if (narrow) p.range = { low: 60, high: 62 };
  let draws = 0;
  const next = randomSource(seed);
  const g = new Training(p, () => { draws++; return next(); });
  const steps = [];
  for (let i = 0; i < 10; i++) {
    if (g.review) g.nextRound();
    if (preview && i === 3) {
      const key = g.chromatic ? '12' : '7:12';
      const original = g.current;
      assert.ok(toggleIntervalBoost(p, key));
      g.syncBoosts();
      assert.ok(g.preview, mode);
      playTask(false);
      clearIntervalBoosts(p);
      g.syncBoosts();
      assert.equal(g.current, original);
    }
    playTask(mistakes && (i === 1 || i === 3));
  }
  function playTask(fail) {
    const t = g.current;
    const notes = Array.from(t.notes ?? [t.note], n => n.midi);
    if (t.chord) assert.notEqual(t.chord.voices, g.harmonyEngine.prev.voices);
    const start = [draws, notes, t.role, t.interval?.position, t.chord];
    const results = [];
    if (fail) results.push(g.submitKey(36, .42));
    for (const midi of notes) results.push(g.submitKey(midi, .42));
    assert.equal(results.at(-1), 'correct', mode + ' ' + notes);
    steps.push([...start, results, t.status, g.review, g.takeEvents(), p.points, draws]);
  }
  return JSON.stringify([steps, st.attempts, st.focus, st.studies, st.evidence, st.timing]);
}

function lessonCases() {
  const cases = [];
  for (const mode of runInContext('TRAINING_MODES', context)) {
    const harmony = mode.toLowerCase().includes('harmony');
    for (const stage of harmony ? mode === 'harmony' ? [1, 3, 8, 11, 13, 15] : [1, 4, 9, 13, 14, 15] : [1, 4]) {
      for (const seed of harmony ? [41] : [1, 41, 71]) {
        for (const fail of [true, false]) cases.push([mode, stage, seed, fail, stage === 1 && fail]);
      }
    }
  }
  for (const mode of ['diatonic', 'pairs', 'triples']) cases.push([mode, 1, 71, true, false, true]);
  return cases;
}

test('refactor round and harmony reproduce task, grading and memory traces', () => {
  // Traces from bd6d22f, except both chord courses with prepared dissonances, tonic anti-freeze and the 15-stage diatonic plan.
  // The multi-note chord stages were retraced when their leaps got a smooth ramp and three notes stayed three.
  // All modes were retraced when the new pedagogy (thermostat, re-entry ladder, confusion contrasts) moved in.
  // Harmony modes were retraced when four-tier scaffolding (2-of-3 / 1-of-3 eased) and silent-link skill scoring moved in.
  const expected = {
    diatonic: ['8e53618fccb0545f', '9bf1e4d1c1b42ef3', '26311ee42de5cc50', '9bf1e4d1c1b42ef3', 'f22fc7734647e0fc', 'a53a42a74dcccf7a', '6509238d11a8893a', '5c1ca4cd37ff8f73', '6509238d11a8893a', 'eb61605a1f055013', 'd3ca72b74674b719', 'eb61605a1f055013', '6ef74007d619fa2d'],
    chromatic: ['4f30fe7e6933c120', '64ee30d88350c2aa', '924e589f3b433365', '5c55f7c7c79e102d', 'ad9117f12aeb398e', '3846e05dcefc9e93', '4555c3f127b4341c', 'be8a22d8bafdbc00', '912e5dbd9299c242', 'c9637709a56c0251', 'c66bb3faf67a2219', '9709f3b69b863730'],
    pairs: ['46f150680a9840ac', 'd17aa0220d2b36d4', 'd78ad32e59542bdd', '2e230c6426df15eb', '504b30fa2747a010', 'a91aba74bf627f72', '0fda2b0e7da12ec6', 'b0a6e54d232e67c9', 'c8ef4f8546701dad', 'd66af9f300f97729', '02d740770eb07406', '9d9ebb072f06af9c', '1e8b5ef36b1d34b9'],
    chromaticPairs: ['8f31cf68179522f8', 'b56b2411d0e54488', '8128a409e2df6c8d', '7656a957361c2575', '281b002b3d31421d', '1be85371b4d8fb27', 'a055d8ceb8c3782f', 'f6082103d144adb0', '9ee01074e54dfcb6', 'd9e8399827652c6a', 'eced4ecfd7632bad', '63d7a516046ac6e9'],
    triples: ['8d90f2e53d4604d0', 'c263dd71b8a48594', '8e4f6a3d88a64a5a', '8d4c24a7cce72b9e', 'a5a5394395480b8e', 'f696489fb2c7695b', '918ba8ae26e0c14b', 'b92a443f9284a875', '032daa73e8c6fb5a', '9a25608482b5903a', 'c9c62c429e8066fd', 'f95d4c5cb43cf17a', '2f5c730caa4c9ca3'],
    chromaticTriples: ['a6a1537419c9c659', '31c86004413c09e6', '6baaff31ba628af5', '2d6743dd0f2763e0', 'd9ebb151a296c16d', 'ce7b42c3236f9673', 'd472122ffcd2f677', 'a261e3245d305268', '143c2a0240809e81', '2d84853563d79d55', 'fef665c7fd87fcf2', '465b83db28cbb775'],
    harmony: ['4e7f1c830ce84ffa', '92aa5be4d17c3b52', '8af1676f229f56c0', 'ea3e4ba319d13652', '17c0092eb1431789', 'f43be9296d173f5c', 'd65f12c343d6f3f1', '3388ab7c450822ba', '1a13c2f0e3867a73', '4f8fc78aceab96e9', '1cd389b80dc24275', '9797e301d58ceccb'],
    chromaticHarmony: ['99ea866cc7a17294', '181358cf40dc0c36', '284fa75054df3a48', '6caf291cb8b8e10a', '09a5350654e35fc4', '4106b161ca850ceb', 'b88cdd93ce8a6044', 'b0f70ffab39b995d', '60636abe1f462eac', '19af96cd36605578', '76ded0aecd0ec6a4', '37db4100a93ceff4'],
  };
  for (const args of lessonCases()) {
    const trace = lessonTrace(...args);
    const digest = createHash('sha256').update(trace).digest('hex').slice(0, 16);
    assert.equal(digest, expected[args[0]].shift(), JSON.stringify(args));
  }
  assert.ok(Object.values(expected).every(list => !list.length));
});

test('refactor round key mapping, flow cap and final harmony length boundaries', () => {
  const { keyAnswerMidi, roundBonus } = runInContext('({keyAnswerMidi, roundBonus})', context);
  assert.equal(keyAnswerMidi(60, 6, true), 54);
  assert.equal(keyAnswerMidi(60, 11, true), 59);
  assert.equal(keyAnswerMidi(60, 72, false), 72);
  assert.equal(roundBonus(4, 4, true, 1), 51);
  assert.equal(roundBonus(5, 5, true, 4), 70);
  assert.equal(roundBonus(5, 3, false, 0), 32);
  assert.equal(roundBonus(0, 0, true, 5), 0);
  const g = new Training(createProfile(), randomSource(3));
  const chord = { diatonicPcs: [0, 4, 7] }, stage = { noteCount: 3, final: true };
  g.random = () => assert.fail('The number of asked notes must not be a matter of chance');
  assert.equal(g.harmonyPhraseLength(stage, [note(60)], chord), 1);
  assert.equal(g.harmonyPhraseLength(stage, [60, 64].map(note), chord), 2);
  assert.equal(g.harmonyPhraseLength(stage, [60, 64, 67].map(note), chord), 3);
});

function firstRoundTrace(mode) {
  const p = createProfile();
  p.chromaticUnlocked = true;
  p.mode = mode;
  let draws = 0;
  const next = randomSource(41);
  const g = new Training(p, () => { draws++; return next(); });
  const tasks = [];
  for (let i = 0; i < 5; i++) {
    const task = g.current;
    const notes = Array.from(task.notes ?? [task.note], n => n.midi);
    tasks.push(notes.join('-'));
    for (const [j, midi] of notes.entries()) {
      const expected = j === notes.length - 1 ? 'correct' : 'partial';
      assert.equal(g.submitKey(midi, .42), expected);
    }
  }
  assert.ok(g.review);
  return [tasks.join(' '), p.points, draws];
}

test('refactor round preserves eight opening sequences and RNG use', () => {
  const cases = {
    diatonic: ['60 62 64 65 64', 131, 6],
    chromatic: ['60 61 63 61 60', 131, 9],
    pairs: ['60-62 62-64 65-64 64-65 67-65', 155, 41],
    chromaticPairs: ['60-61 61-63 65-64 64-62 62-60', 155, 195],
    triples: ['60-62-64 64-65-64 64-65-67 67-69-67 67-69-71', 155, 68],
    chromaticTriples: ['60-62-61 61-63-62 62-64-65 65-63-64 64-62-60', 155, 111],
    harmony: ['60 62 64 65 64', 131, 20],
    chromaticHarmony: ['60 61 60 62 64', 131, 24],
  };
  for (const [mode, expected] of Object.entries(cases)) {
    assert.deepEqual(firstRoundTrace(mode), expected, mode);
  }
});

test('Blitz uses one audio deadline through retries, pause and a new audio context', () => {
  const p = createProfile();
  assert.equal(new Training(p).blitz, null);
  p.preferences.blitz = 'true';
  assert.equal(parseProfile(JSON.stringify(p)).preferences.blitz, false);
  p.preferences.blitz = true;
  const game = new Training(parseProfile(JSON.stringify(p)), randomSource());
  const clock = game.blitz, task = game.current;
  const budget = clock.budget(task, 0);
  clock.arm(task, 0, 10);
  assert.equal(clock.remaining(8), budget);
  clock.arm(task, 0, 11);
  assert.equal(clock.remaining(11), budget - 1);
  clock.pause(11);
  assert.equal(clock.remaining(89), budget - 1);
  clock.arm(task, 0, .5);
  clock.finish(1);
  assert.equal(clock.bank, 3 + budget - 1.5);
  const saved = clock.bank;
  clock.arm({ ...task, id: -1 }, 0, 0);
  clock.finish(1.2);
  assert.ok(Math.abs(clock.bank - saved - 1.6) < 1e-10);
  clock.arm({ ...task, id: -2 }, 0, 0);
  clock.finish(budget + 2.45);
  assert.ok(Math.abs(clock.bank - (saved + 1.6 - 2.45)) < 1e-10);
  for (let i = 3; i <= 4; i++) {
    clock.arm({ ...task, id: -i }, 0, 0);
    assert.ok(!clock.due(clock.allowance + 1.01));
    clock.finish(clock.allowance);
  }
  clock.arm({ ...task, id: -6 }, 0, 0);
  assert.ok(clock.allowance < budget);
  const end = clock.allowance + clock.bank;
  assert.ok(!clock.due(end - .001));
  assert.ok(clock.due(end));
  clock.finish(end);
  assert.equal(clock.bank, 0);
  assert.equal(clock.hits, 5);
  assert.ok(clock.budget(task, 2) < clock.budget(task, -2));
  assert.ok(clock.budget({ ...task, interval: { span: 12 } }, 0) > clock.budget(task, 0));
});

test('Blitz samples playable seconds, thirds and bounded leaps in diatonic rounds', () => {
  for (const stage of [1, 3, 5, 7, 11, 12, 16]) {
    const p = createProfile();
    p.preferences.blitz = true;
    if (stage > 1) jumpToStage(p, stage);
    const game = new Training(p, randomSource(stage));
    let pairsOfLeaps = 0;
    for (let r = 0; r < 8; r++) {
      const sizes = [];
      playRound(game, () => false, task => {
        assert.ok(game.stage.contains(task.note));
        if (!task.interval) return;
        assert.ok(game.stage.allowed(task.interval));
        sizes.push(task.interval.steps);
      });
      const leaps = sizes.filter(n => n > 2).length;
      if (leaps === 2) pairsOfLeaps++;
      assert.ok(leaps <= (stage >= 12 ? 2 : stage >= 7 ? 1 : 0));
      assert.ok(sizes.filter(n => n === 1).length >= 1);
      if (stage < 3) assert.ok(sizes.every(n => n === 1));
      if (stage >= 5) assert.ok(sizes.includes(2));
      if (game.stage.number !== stage) break;
    }
    if (stage >= 12) assert.ok(pairsOfLeaps);
    assert.doesNotThrow(() => parseProfile(JSON.stringify(p)));
  }
});

test('Blitz keeps unanswered tasks and partial phrases in place until the entire balance expires', () => {
  for (const mode of runInContext('TRAINING_MODES', context)) {
    const p = createProfile();
    p.mode = mode;
    p.preferences.blitz = true;
    const game = new Training(p, randomSource());
    const task = game.current, clock = game.blitz;
    clock.arm(task, 0, 0);
    if (task.notes?.length > 1) assert.equal(game.submitKey(task.note.midi, .1), 'partial');
    assert.equal(clock.due(clock.allowance + 2.9), false);
    assert.equal(clock.due(clock.allowance + 3), true);
    clock.finish(clock.allowance + 3);
    assert.equal(clock.hits, 0);
    assert.equal(game.current, task);
    assert.equal(game.round.length, 1);
    assert.equal(p.points, 0, mode);
    assert.equal(game.state.attempts.length, 0, mode);
    assert.doesNotThrow(() => parseProfile(JSON.stringify(p)));
  }
});

test('refactor profile keeps audio migration independent of version', () => {
  function restore(audioModel, extra = {}) {
    const p = createProfile();
    Object.assign(p.preferences, {
      audioModel, cueDurationMs: 320, nextDelayMs: 300,
      volume: 125, difficulty: 1.6, speakerGuard: false, pianoSound: false,
    }, extra);
    return parseProfile(JSON.stringify(p)).preferences;
  }
  assert.equal(restore(2).speakerGuard, true);
  assert.equal(restore(2).pianoSound, false);
  assert.equal(restore(3).cueDurationMs, 200);
  assert.equal(restore(3).nextDelayMs, 500);
  assert.equal(restore(4).cueDurationMs, 320);
  assert.equal(restore(4).nextDelayMs, 500);
  assert.equal(restore(5).nextDelayMs, 300);
  assert.equal(restore(5).volume, 100);
  assert.equal(restore(5).difficulty, 2);
  assert.equal(restore(5, { volume: '12' }).volume, 70);
  assert.equal(restore(5, { speakerGuard: 'false' }).speakerGuard, true);
});

test('refactor progress preserves mode peaks and rejects corrupt snapshots', () => {
  const p = createProfile();
  p.mode = 'harmony';
  p.preferences.padLevel = 0;
  p.harmony.peakProgress = .72;
  p.harmony.stagePeak = .6;
  p.harmony.stageBackups = {
    2: { stageNew: 0, stageLog: [], newLog: [], stagePeak: .31 },
  };
  const read = () => parseProfile(JSON.stringify(p));
  const copy = read();
  assert.equal(copy.preferences.padLevel, 0);
  assert.equal(copy.harmony.peakProgress, .72);
  assert.equal(copy.harmony.stagePeak, .6);
  assert.equal(copy.harmony.stageBackups[2].stagePeak, .31);
  assert.equal(copy.chromaticHarmony.peakProgress, undefined);
  for (const bad of [-.01, 1.01, '0.5', null]) {
    p.harmony.stageBackups[2].stagePeak = bad;
    assert.throws(read);
  }
});

test('refactor loader enforces script order, isolates runs and never executes application', () => {
  const ids = ['training-model', 'pitch-analysis', 'browser-audio', 'flight-recorder', 'application'];
  const blocks = ids.map(id => '<script id="' + id + '">' +
    (id === 'application' ? 'document.body;' : '') + '</script>');
  const source = blocks.join('');
  for (const bad of [blocks.slice(1), [...blocks, blocks[0]], blocks.toReversed()]) {
    assert.throws(() => createTrainerContext(bad.join('')), assert.AssertionError);
  }
  const broken = source.replace('document.body;', 'let = ;');
  assert.throws(() => createTrainerContext(broken, { compileApplication: true }), SyntaxError);
  const a = createTrainerContext(source, { compileApplication: true });
  runInContext('let local = 1', a);
  assert.equal(runInContext('typeof local', createTrainerContext(broken)), 'undefined');
});

test('refactor round follows the lesson chain independently of display order', () => {
  const { modeStageCount, modeState } = runInContext('({modeStageCount, modeState})', context);
  const chain = ['diatonic', 'pairs', 'triples', 'harmony', 'chromatic', 'chromaticPairs', 'chromaticTriples', 'chromaticHarmony'];
  const p = createProfile();
  for (const [i, mode] of chain.entries()) {
    assert.equal(modeState(p, mode), i ? p[mode] : p);
    assert.equal(modeStageCount(mode), [16, 14, 10, 15, 12, 20, 18, 15][i]);
    assert.equal(completionTarget({ type: 'complete', mode }), chain[i + 1] ?? null);
    assert.equal(completionTarget({ type: 'advance', mode }), null);
  }
});

test('refactor profile defaults optional lessons and copies validated preferences', () => {
  const p = createProfile();
  delete p.harmony;
  delete p.chromaticHarmony;
  const read = () => parseProfile(JSON.stringify(p));
  for (const timbre of [...TIMBRES, runInContext('AUTO_TIMBRE', context)]) {
    p.preferences.timbre = timbre;
    assert.equal(read().preferences.timbre, timbre);
  }
  for (const pad of PAD_TIMBRES) {
    p.preferences.padTimbre = pad;
    assert.equal(read().preferences.padTimbre, pad);
  }
  const restored = read();
  assert.equal(restored.harmony.stage, 1);
  assert.equal(restored.chromaticHarmony.stage, 1);
  assert.equal(restored.version, 5);
  assert.equal(restored.preferences.audioModel, 5);
  assert.notEqual(restored.stageLog, p.stageLog);
  assert.equal(Object.getPrototypeOf(restored.memory.intervals), null);
  p.mode = 'invalid';
  assert.throws(read, /Modus/);
});

test('refactor progress caps saved peaks before comparing raw progress', () => {
  const p = createProfile();
  p.stagePeak = p.peakProgress = 1;
  assert.equal(stageLocalProgress(p), .98);
  assert.equal(overallProgress(p), .99);
  p.stage = STAGES.length;
  assert.equal(stageLocalProgress(p), .99);
  p.completed = true;
  assert.equal(overallProgress(p), 1);
  p.range = { low: 60, high: 62 };
  assert.equal(overallProgress(p), .99);
});

// Plays one round of five notes. `fails` decides whether the first answer to a task is wrong.
function playRound(game, fails = () => false, seen = () => {}) {
  for (let index = 0; index < 5; index++) {
    const task = game.current;
    seen(task);
    if (fails(task)) assert.equal(game.submit(task.note.midi + 1, .12, .5), task.anchor ? 'repeat' : 'wrong');
    assert.equal(game.submit(task.note.midi, .075, .52), 'correct');
  }
  game.nextRound();
  return game.takeEvents();
}

test('note pairs keep both intervals independent, traverse every stage and survive profile reload', () => {
  const p = createProfile();
  p.mode = 'pairs';
  const g = new Training(p, randomSource());
  const original = JSON.stringify([p.skills, p.stageLog, p.chromatic]);
  const stages = new Set();
  let last = null;
  for (let i = 0; i < 2500 && !p.pairs.completed; i++) {
    const task = g.current;
    stages.add(task.stage);
    if (last) {
      assert.equal(task.link.from, task.recall ? g.lastTask.notes[0] : last);
      assert.ok(!g.repeatsPhrase(task.notes));
      assert.ok(task.link.steps <= g.stage.maxLink);
      assert.ok(task.link.steps <= (task.stage < 8 ? 1 : task.stage < 12 ? 3 : 7));
    }
    assert.ok(g.stage.moves.get(task.notes[0]).some(e => e.to === task.notes[1]));
    const before = p.points;
    assert.equal(g.submit(task.notes[0].midi, .08, .3), 'partial');
    assert.equal(p.points, before);
    assert.equal(g.submit(task.notes[1].midi, .08, .2), 'correct');
    last = task.notes[1];
    if (g.review) g.nextRound();
  }
  assert.equal(stages.size, 14, 'stuck in stage ' + g.stage.number);
  assert.ok(p.pairs.completed);
  assert.equal(completionTarget(g.takeEvents().find(e => e.type === 'complete')), 'triples');
  assert.equal(overallProgress(p), 1);
  assert.equal(JSON.stringify([p.skills, p.stageLog, p.chromatic]), original);
  assert.equal(p.rounds, 0);
  assert.ok(p.pairs.skills['s:1:2:up'] && p.pairs.skills['1:2:up']);
  const restored = parseProfile(JSON.stringify(p));
  assert.equal(restored.mode, 'pairs');
  assert.equal(overallProgress(restored), 1);
  assert.equal(restored.pairs.rounds, p.pairs.rounds);
  p.pairs.stage = 15;
  assert.throws(() => parseProfile(JSON.stringify(p)));
});

test('both pair modes start with a unison and reach an even mix of silent steps and unisons', () => {
  for (const mode of ['pairs','chromaticPairs']) for (let stage = 1; stage <= (mode === 'pairs' ? 4 : 5); stage++) {
    let seconds = 0, early = 0, later = 0;
    const sizes = new Set();
    const lessons = stage === 1 ? 120 : 30;
    for (let seed = 1; seed <= lessons; seed++) {
      const p = createProfile();
      p.mode = mode;
      p[mode].stage = stage;
      const game = new Training(p, randomSource(seed));
      let firstStep = 0;
      for (let i = 0; i < 15; i++) {
        const { link, notes } = game.current;
        if (link) {
          assert.ok(link.span <= 2);
          if (i === 1) assert.equal(link.steps, 0);
          sizes.add(link.span);
          if (link.steps) {
            firstStep ||= i;
            seconds++;
            if (i < 5) early++;
            if (i >= 10) later++;
          }
        }
        game.submitKey(notes[0].midi,.3);
        game.submitKey(notes[1].midi,.2);
        if (game.review) game.nextRound();
      }
      assert.ok(firstStep >= 2 && firstStep <= 3);
    }
    assert.deepEqual([...sizes].sort(), [0,1,2]);
    const share = seconds / (lessons * 14);
    assert.ok(Math.abs(share - (stage === 1 ? .40 : .50)) < .035, mode + ' stage ' + stage + ' share ' + share);
    if (stage === 1) {
      assert.ok(early / (4 * lessons) < .38);
      assert.ok(Math.abs(later / (5 * lessons) - .50) < .07);
    }
  }
  for (const [mode, stage, low, high] of [
    ['pairs', 5, 1, 1], ['pairs', 8, 2, 3], ['pairs', 12, 4, 7],
    ['chromaticPairs', 6, 1, 2], ['chromaticPairs', 9, 3, 4],
  ]) {
    const p = createProfile();
    p.mode = mode;
    p[mode].stage = stage;
    const lesson = new Training(p, randomSource()).stage;
    assert.equal(lesson.maxLink, high);
    assert.ok(lesson.goals.length > 0 && lesson.goals.every(e => {
      const size = mode === 'pairs' ? e.steps : e.span;
      return e.silent && size >= low && size <= high;
    }));
  }
});

test('after the anchor a microphone that hears note two first gets one neutral repeat, explicit keys still count', () => {
  for (const mode of ['pairs','chromaticPairs','triples','chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    const g = new Training(p, randomSource());
    for (const note of g.current.notes) g.submitKey(note.midi,.2);
    const task = g.current, second = task.notes[1].midi;
    const before = JSON.stringify(p);
    assert.equal(g.submit(second,.01,.3),null);
    assert.equal(g.submit(second,.2,.3),'repeat');
    assert.equal(g.current,task);
    assert.equal(task.index,0);
    assert.equal(task.status,'open');
    assert.equal(task.replays,0);
    assert.equal(JSON.stringify(p),before);
    assert.equal(g.submit(second,.2,.3),'wrong');
    assert.deepEqual([...g.state.stageLog],[1,0]);
    const next = new Training(p,randomSource());
    for (const note of next.current.notes) next.submitKey(note.midi,.2);
    assert.equal(next.submitKey(next.current.notes[1].midi,.3),'wrong');
  }
});

test('triples graduate from unison through diatonic steps or chromatic spans and preserve separate progress', () => {
  const legacy = createProfile();
  delete legacy.triples;
  delete legacy.chromaticTriples;
  const p = parseProfile(JSON.stringify(legacy));
  for (const mode of ['triples','chromaticTriples']) {
    p.mode = mode;
    const game = new Training(p,randomSource());
    const seen = new Set(), spans = new Set();
    let last = null;
    for (let i = 0; i < 1600 && !game.state.completed; i++) {
      const task = game.current, [a,b,c] = task.notes;
      seen.add(task.stage);
      assert.equal(task.notes.length,3);
      assert.equal(task.link?.from ?? null,task.recall ? game.lastTask.notes[0] : last);
      assert.ok(!game.repeatsPhrase(task.notes));
      if (last) {
        const chromatic = mode === 'chromaticTriples';
        const size = chromatic ? task.link.span : task.link.steps;
        const max = chromatic ? Math.min(16, task.stage - 1) : [0,1,1,2,2,3,4,5,7,7][task.stage - 1];
        assert.ok(task.link.silent && size <= max);
        spans.add(size);
      }
      assert.ok(game.stage.moves.get(a).some(e => e.to === b));
      assert.ok(game.stage.moves.get(b).some(e => e.to === c));
      const points = p.points;
      assert.equal(game.submitKey(a.midi,.22),'partial');
      assert.equal(game.submitKey(b.midi,.24),'partial');
      assert.equal(p.points,points);
      assert.equal(game.current.interval.from,b);
      assert.equal(game.current.interval.previous,a);
      assert.equal(game.submitKey(c.midi,.25),'correct');
      last = c;
      if (game.review) game.nextRound();
    }
    assert.ok(game.state.completed,mode + ' stuck at stage ' + game.stage.number);
    assert.equal(seen.size, mode === 'triples' ? 10 : 18);
    assert.equal(spans.size, mode === 'triples' ? 8 : 17);
    assert.equal(completionTarget(game.takeEvents().find(e => e.type === 'complete')),
      mode === 'triples' ? 'harmony' : 'chromaticHarmony');
    assert.equal(overallProgress(parseProfile(JSON.stringify(p))),1);
    assert.equal(p.pairs.attempts.length + p.chromaticPairs.attempts.length,0);
  }
});

test('a two-key range permits practice but cannot demonstrate varied triple entries', () => {
  for (const mode of ['triples','chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    p.range = {low:60, high:mode === 'triples' ? 62 : 61};
    const g = new Training(p,randomSource());
    assert.ok(stageStatus(p).restricted);
    for (let i=0; i<35; i++) {
      assert.deepEqual(Array.from(g.current.notes,n=>n.midi),i%2 ? [p.range.high,60,p.range.high] : [60,p.range.high,60]);
      assert.equal(g.goal,null);
      for (const n of g.current.notes) g.submitKey(n.midi,.2);
      if (g.review) g.nextRound();
    }
    assert.equal(g.state.stage,1);
    p.range = {low:60, high:72};
    assert.ok(!stageStatus(p).restricted);
  }
});

test('only the first pitch after each Play is ungraded, including on resume', () => {
  for (const mode of ['diatonic','chromatic','pairs','chromaticPairs','triples','chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    const g = new Training(p,randomSource(41));
    for (let play = 0; play < 2; play++) {
      const task = g.current;
      if (play && g.paired) g.submitKey(task.note.midi,.2);
      if (play) g.beginSession();
      const first = task.note.midi, count = g.state.attempts.length, before = JSON.stringify(p);
      assert.equal(g.submitKey(first + 1,.3),'repeat');
      assert.equal(g.submit(first - 12,.2,.3),'repeat');
      assert.equal(task.status,'open');
      assert.equal(JSON.stringify(p),before);
      assert.equal(g.submitKey(first,.3),g.paired ? 'partial' : 'correct');
      assert.equal(JSON.stringify(p),before);
      if (g.paired) {
        for (const n of task.notes.slice(1)) g.submitKey(n.midi,.3);
        assert.equal(g.state.attempts.length,count + task.notes.length - 1);
        assert.ok(g.state.attempts.slice(count).every(a => a.value === 1 && !a.pos.startsWith('s:')));
      } else {
        assert.equal(task.status,'anchor');
        solveTask(g);
        assert.equal(g.state.attempts.length,count + 1);
      }
      assert.equal(p.points,(play + 1) * 20);
    }
  }
});

test('resuming a missed single note keeps its old grade and awards no new points', () => {
  const p = createProfile(), g = new Training(p,randomSource(41));
  solveTask(g);
  const t = g.current;
  assert.equal(g.submitKey(t.note.midi + 1,.3),'wrong');
  const before = JSON.stringify(p);
  g.beginSession();
  assert.equal(g.submitKey(t.note.midi + 1,.3),'repeat');
  assert.equal(g.submitKey(t.note.midi,.3),'correct');
  assert.equal(t.status,'miss');
  assert.equal(JSON.stringify(p),before);
});

test('repeating a key inside a phrase does not consume an answer or mask a genuine error', () => {
  for (const mode of ['pairs','chromaticPairs','triples','chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    const g = new Training(p,randomSource(41));
    solveTask(g);
    const t = g.current;
    const before = JSON.stringify(p);
    for (let i=0; i<t.notes.length - 1; i++) {
      const n = t.notes[i].midi;
      assert.equal(g.submitKey(n,.2),'partial');
      assert.equal(g.submit(n + .12,.2,.3),null);
      assert.equal(g.submitKey(n,.4),null);
      assert.equal(g.submitKey(n % 12,.4,true),null);
      assert.equal(t.index,i+1);
      assert.equal(JSON.stringify(p),before);
    }
    assert.equal(g.submit(t.note.midi + 12,.2,.3),'wrong');
    assert.equal(t.index,0);
    assert.equal(g.current,t);
    assert.equal(g.state.attempts.at(-1).value,0);
  }
});

test('the previous opening is recalled before silent thirds without asking the same phrase', () => {
  for (const mode of ['pairs','chromaticPairs','triples','chromaticTriples']) {
    let recalls = 0;
    for (const seed of [34, 91, 432]) {
      const p = createProfile();
      p.mode = mode;
      p[mode].stage = mode === 'chromaticPairs' ? 2 : 3;
      const g = new Training(p,randomSource(seed));
      for (let i=0; i<150 && g.stage.maxLink <= (g.triple || g.chromatic ? 2 : 1); i++) {
        const task = g.current, prev = g.lastTask?.notes;
        if (prev) assert.ok(task.notes.some((n,k) => n !== prev[k]));
        if (task.recall) {
          assert.equal(task.notes[0],prev[0]);
          assert.ok(Math.abs(task.notes[0].midi - prev.at(-1).midi) > 2);
          assert.equal(task.link.span,0);
          assert.equal(task.link.silent,true);
          recalls++;
        }
        solveTask(g);
      }
      parseProfile(JSON.stringify(p));
    }
    assert.ok(recalls,mode);
  }
});

test('all six courses reserve unisons for silent intervals', () => {
  for (const mode of ['diatonic','chromatic','pairs','chromaticPairs','triples','chromaticTriples']) {
    for (const stage of curriculum({low:53,high:84},undefined,mode)) {
      for (const [from,moves] of stage.moves) assert.ok(moves.every(e => !e.silent && e.to.midi !== from.midi));
      for (const e of stage.edges) if (e.from.midi === e.to.midi) assert.ok(e.silent);
    }
  }
});

test('a third-note miss records only that miss and resets the entire phrase', () => {
  for (const mode of ['triples','chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    const game = new Training(p,randomSource());
    for (const n of game.current.notes) game.submitKey(n.midi,.2);
    const task = game.current, [a,b,c] = task.notes;
    game.submitKey(a.midi,.2);
    game.submitKey(b.midi,.2);
    assert.equal(game.submitKey(c.midi+1,.2),'wrong');
    assert.equal(task.index,0);
    assert.equal(task.note,a);
    assert.equal(game.lastPlayedMidi,a.midi);
    assert.deepEqual(Array.from(game.state.attempts.slice(-3),a=>a.value),[1,1,0]);
    assert.equal(game.state.focus[0].pos, task.intervals[2].position);
    for (const n of task.notes) game.submitKey(n.midi,.2);
    assert.deepEqual([...game.state.stageLog],[1,0]);
    assert.equal(p.points,28);
    parseProfile(JSON.stringify(p));
  }
});

test('note pairs require order, repeat both after errors, and isolate previews', () => {
  const p = createProfile();
  p.mode = 'pairs';
  const g = new Training(p, randomSource());
  const t = g.current, [a, b] = t.notes;
  assert.equal(g.submitKey(b.midi, .3), 'repeat');
  assert.equal(g.submitKey(a.midi, .3), 'partial');
  assert.equal(g.submitKey(a.midi, .3), null);
  assert.equal(g.current.note, b);
  assert.equal(g.submitKey(b.midi, .3), 'correct');
  assert.equal(p.points, 20);
  assert.deepEqual([...p.pairs.stageLog], [1]);
  assert.equal(p.pairs.attempts.length, 1);
  const second = g.current;
  assert.equal(g.submitKey(b.midi % 12, .3, true), 'partial');
  assert.equal(g.submitKey(b.midi, .3), null);
  assert.equal(g.submitKey(b.midi + 12, .3), 'wrong');
  assert.equal(p.pairs.skills['s:0:0:same'][0], 1);
  assert.equal(p.pairs.skills[second.heard.keys.directions].at(-1), 0);
  const before = JSON.stringify([p.pairs.skills, p.pairs.stageLog, p.pairs.memory]);
  assert.ok(toggleIntervalBoost(p, '4:7'));
  g.syncBoosts();
  assert.ok(g.preview);
  for (let i = 0; i < 5; i++) {
    const [x, y] = g.current.notes;
    assert.equal(g.current.heard.keys.intervals, '4:7');
    if (i) assert.ok(g.current.link.steps <= 1);
    assert.equal(g.submitKey(x.midi, .2), 'partial');
    assert.equal(g.submitKey(y.midi, .2), 'correct');
  }
  g.nextRound();
  clearIntervalBoosts(p);
  g.syncBoosts();
  assert.equal(g.current, second);
  assert.equal(JSON.stringify([p.pairs.skills, p.pairs.stageLog, p.pairs.memory]), before);
});

test('paired lessons isolate silent errors, recover from slips and respect narrow ranges', () => {
  const p = createProfile();
  p.mode = 'pairs';
  p.pairs.stage = 6;
  const game = new Training(p, randomSource(91));
  const solve = () => {
    const [a,b] = game.current.notes;
    assert.equal(game.submitKey(a.midi, .35), 'partial');
    assert.equal(game.submitKey(b.midi, .24), 'correct');
    if (game.review) game.nextRound();
  };
  solve();
  const link = game.current.link;
  assert.equal(game.submitKey(game.current.notes[1].midi, .5), 'wrong');
  assert.equal(p.pairs.skills[link.keys.directions][0], 0);
  assert.equal(p.pairs.focus[0].pos, link.position);
  solve();
  for (let i=0; i<180 && game.stage.number === 6; i++) solve();
  assert.ok(game.stage.number > 6);
  assert.equal(p.pairs.focus.length, 0);
  assert.equal(Object.keys(p.skills).length, 0);
  assert.equal(p.chromatic.attempts.length, 0);
  p.range = {low:64, high:65};
  const limited = new Training(parseProfile(JSON.stringify(p)),randomSource());
  assert.ok(stageStatus(limited.profile).restricted);
  for (let i=0; i<25; i++) {
    const [a,b] = limited.current.notes;
    assert.deepEqual([a.midi,b.midi].sort(), [64,65]);
    limited.submitKey(a.midi,.3);
    limited.submitKey(b.midi,.25);
    limited.nextRound();
  }
  assert.equal(limited.stage.number, 1);
});

test('requires the prompted register at both ends of the scale and within the tuning tolerance', () => {
  for (const target of [45, 60, 62, 72, 74, 76]) {
    assert.equal(checkAnswer(target, target - .42), 'correct');
    assert.equal(checkAnswer(target, target + .42), 'correct');
    assert.equal(checkAnswer(target, target + .43), 'uncertain');
    assert.equal(checkAnswer(target, target + 1), 'wrong');
    assert.equal(checkAnswer(target, target - 12), 'wrong');
    assert.equal(checkAnswer(target, target + 12), 'wrong');
  }
});

test('piano sound defaults on for existing profiles and remembers an explicit mute', () => {
  const profile = createProfile();
  assert.equal(profile.preferences.pianoSound, true);
  for (const value of [undefined, 'false', false, true]) {
    profile.preferences.pianoSound = value;
    const restored = parseProfile(JSON.stringify(profile));
    assert.equal(restored.preferences.pianoSound, value !== false);
  }
});

test('piano keys score exact notes and letter keys score pitch classes, including octaves', () => {
  const profile = createProfile();
  profile.preferences.octaveIndependent = true;
  const game = new Training(profile, randomSource());
  assert.equal(game.submitKey(72, .4), 'repeat');
  assert.equal(game.submitKey(60, .6), 'correct');
  assert.equal(profile.points, 0);
  assert.equal(game.submitKey(2, .3, true), 'correct');
  assert.equal(game.lastPlayedMidi, 62);
  assert.equal(profile.points, 20);
  assert.equal(profile.attempts.length, 1);
  assert.equal(game.lastTask.elapsed, .3);
  while (game.current) assert.equal(game.submitKey(game.current.note.midi, .4), 'correct');
  assert.ok(game.review);
  assert.equal(game.submitKey(0, .4, true), null);

  profile.stage = 13;
  const octaves = new Training(profile, randomSource());
  for (let i = 0; i < 60; i++) {
    octaves.nextRound();
    const task = octaves.current;
    assert.equal(octaves.submitKey(task.note.midi % 12, .5, true), 'correct');
    assert.equal(octaves.lastPlayedMidi, task.note.midi);
    if (task.interval?.span === 12) return;
  }
  assert.fail('Expected an octave task');
});

test('only the first error updates the profile and a correction keeps the same mark', () => {
  const profile = createProfile();
  const game = new Training(profile, randomSource());
  assert.equal(game.current.note.midi, 60);
  assert.equal(game.submit(60, .07, .4), 'correct');
  const current = game.current;
  assert.equal(current.interval.steps, 1);
  const incorrect = current.note.midi - 12;
  assert.equal(game.submit(incorrect, .07, .4), null);
  assert.equal(game.submit(incorrect, .12, .5), 'wrong');
  const snapshot = () => JSON.stringify([profile.memory, profile.skills, profile.stageLog, profile.newLog]);
  const recorded = snapshot();
  assert.equal(game.submit(incorrect, .12, 1.1), 'wrong');
  assert.equal(snapshot(), recorded);
  assert.equal(game.current, current);
  assert.equal(game.round.length, 2);
  assert.equal(game.submit(current.note.midi, .07, 1.2), 'correct');
  assert.equal(current.status, 'miss');
  assert.equal(snapshot(), recorded);
  assert.equal(game.round.length, 3);
  assert.equal(game.current.interval.steps, 1);
  assert.equal(profile.points, 8);
});

test('uses different evidence for the quality, direction, degrees and lead-in of an interval', () => {
  const major = makeInterval(note(60), note(62), note(59));
  const minor = makeInterval(note(59), note(60), note(57));
  const downward = makeInterval(note(62), note(60), note(64));
  const alternateLeadIn = makeInterval(note(60), note(62), note(55));
  assert.notEqual(major.keys.intervals, minor.keys.intervals);
  assert.equal(major.keys.intervals, downward.keys.intervals);
  assert.notEqual(major.keys.directions, downward.keys.directions);
  assert.equal(major.keys.degrees, alternateLeadIn.keys.degrees);
  assert.notEqual(major.keys.contexts, alternateLeadIn.keys.contexts);
});

test('accuracy milestones need reliable recent first attempts in both directions and are earned once', () => {
  const profile = createProfile();
  const minor = makeInterval(note(62), note(65));
  const major = makeInterval(note(60), note(64));
  profile.skills['2:3:up'] = [1, 1, 1, 1, 0, 1, 1];
  assert.equal(recordAccuracyMilestone(profile, minor), null);
  profile.skills['2:3:up'].push(1);
  assert.equal(recordAccuracyMilestone(profile, minor), null);
  profile.skills['2:3:down'] = [1, 1];
  const milestone = recordAccuracyMilestone(profile, minor);
  assert.equal(milestone.title, 'Kleine Terz');
  assert.equal(milestone.percent, 90);

  const restored = parseProfile(JSON.stringify(profile));
  assert.equal(recordAccuracyMilestone(restored, minor), null);
  restored.skills['2:4:up'] = Array(8).fill(1);
  assert.equal(recordAccuracyMilestone(restored, major), null);
  restored.skills['2:4:down'] = [1];
  assert.equal(recordAccuracyMilestone(restored, major).title, 'Große Terz');
  const older = { ...profile };
  delete older.accuracyMilestones;
  assert.equal(parseProfile(JSON.stringify(older)).accuracyMilestones.length, 0);
});

test('the curriculum stays with seconds and thirds for six stages and starts in a small register', () => {
  for (const stage of STAGES.slice(0, 6)) assert.ok(stage.pool.every((key) => steps(key) <= 2), stage.title);
  assert.ok(STAGES[0].pool.every((key) => steps(key) === 1));
  assert.deepEqual([STAGES[0].low, STAGES[0].high], [60, 67]);
  for (const dir of ['up','down']) {
    for (const key of ['3:5','3:6']) assert.ok(STAGES[6].skills.includes(key+':'+dir));
    for (const key of ['4:6','4:7']) assert.ok(STAGES[7].skills.includes(key+':'+dir));
  }
  for (const stage of STAGES.slice(0, -1)) assert.ok(stage.skills.length > 0, stage.title);
});

test('starter seconds are never announced and thirds are introduced as a family', () => {
  const game = new Training(createProfile());
  for (const [from, to] of [[64, 65], [60, 62], [65, 64], [62, 60]]) {
    game.addTask(note(to), makeInterval(note(from), note(to)));
  }
  assert.equal(game.takeEvents().length, 0);

  game.profile.stage = 3;
  for (const [from, to] of [[62, 65], [60, 64], [65, 62], [64, 60]]) {
    game.addTask(note(to), makeInterval(note(from), note(to)));
  }
  assert.deepEqual(Array.from(game.takeEvents(), ({ type, steps, title }) => [type, steps, title]), [
    ['intro', 2, 'Alle Terzen'],
  ]);
});

test('a flawless learner reaches fourths quickly without skipping stages', () => {
  for (const seed of [34, 91, 432]) {
    const profile = createProfile();
    const game = new Training(profile, randomSource(seed));
    const entered = { 1: 0 };
    let full = null;
    for (let round = 0; round < 200 && full === null; round++) {
      const stage = profile.stage;
      playRound(game, () => false, (task) => {
        assert.ok(task.note.midi >= 53 && task.note.midi <= 84);
        if (!task.interval) return;
        assert.ok(STAGES[stage - 1].allowed(task.interval));
        if (stage <= 6) assert.ok(task.interval.steps <= 2);
      });
      assert.equal(game.review, null);
      assert.ok(profile.stage - stage <= 1);
      entered[profile.stage] ??= round + 1;
      if (overallProgress(profile) === 1) full = round;
    }
    assert.ok(entered[7] <= 24, `Fourths after ${entered[7]} rounds`);
    assert.ok(entered[16] <= 52, `Mixed stage after ${entered[16]} rounds`);
    assert.ok(full !== null && full - entered[16] <= 20, `Stage 16 took ${full - entered[16]} rounds`);
    assert.equal(JSON.stringify(parseProfile(JSON.stringify(profile))), JSON.stringify(profile));
  }
});

test('occasional slips do not stall strong learners on seconds and thirds', () => {
  for (const [period, limit] of [[20, 28], [10, 56]]) {
    for (const seed of [34, 91, 432]) {
      const profile = createProfile();
      const game = new Training(profile, randomSource(seed));
      let count = 0;
      for (let round = 0; round < limit && profile.stage < 7; round++) {
        playRound(game, task => task.interval && ++count % period === 0);
      }
      assert.equal(profile.stage, 7, `Seed ${seed}, error every ${period} tasks`);
    }
  }
});

test('a rough start does not prevent acceleration after saving and resuming', () => {
  for (const seed of [34, 91, 432]) {
    const game = new Training(createProfile(), randomSource(seed));
    let count = 0;
    for (let r = 0; r < 25; r++) playRound(game, t => t.interval && ++count % 4 === 0);
    assert.equal(game.profile.stage, 1);
    const profile = parseProfile(JSON.stringify(game.profile));
    const resumed = new Training(profile, randomSource(seed));
    for (let r = 0; r < 30 && profile.stage < 7; r++) playRound(resumed);
    assert.equal(profile.stage, 7);
  }
});

test('one consistently missed direction blocks acceleration until it improves', () => {
  const profile = createProfile();
  profile.stage = 7;
  const game = new Training(profile, randomSource(91));
  let misses = 0;
  for (let r = 0; r < 12; r++) {
    playRound(game, t => t.interval?.keys.directions === '3:6:down' && ++misses);
    assert.ok(profile.stage <= 7);
  }
  assert.ok(misses >= 2);
  for (let r = 0; r < 30 && profile.stage < 8; r++) playRound(game);
  assert.equal(profile.stage, 8);
});

test('regular mistakes keep the learner on the current material', () => {
  // A few get ahead because their mistakes happen to fall on tasks that do not count.
  let ahead = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const profile = createProfile();
    const game = new Training(profile, randomSource(seed));
    let count = 0;
    for (let round = 0; round < 60; round++) {
      playRound(game, (task) => task.interval && ++count % 5 === 0, (task) => {
        if (task.interval) assert.equal(task.interval.steps, 1);
      });
    }
    assert.ok(profile.stage <= 2, `seed ${seed} reached stage ${profile.stage}`);
    if (profile.stage > 1) ahead++;
    else assert.ok(overallProgress(profile) < 1 / STAGES.length);
  }
  assert.ok(ahead <= 6, `${ahead} of 24 went on`);
});

test('after a mistake the teacher gives an easier task and soon returns to the missed interval', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const profile = createProfile();
    profile.stage = 4;
    const game = new Training(profile, randomSource(seed));
    game.submit(60, .075, .5);
    const missed = game.current;
    game.submit(missed.note.midi + 1, .12, .5);
    game.submit(missed.note.midi, .075, .5);
    const relief = game.current;
    assert.equal(relief.role, 'relief');
    assert.equal(relief.fresh, false);
    const following = [];
    while (following.length < 3) {
      game.submit(game.current.note.midi, .075, .5);
      if (game.review) game.nextRound();
      following.push(game.current);
    }
    assert.ok(following.some((task) => task.interval.keys.directions === missed.interval.keys.directions), `Seed ${seed}`);
  }
});

// A learner who fails every third task for a while, then plays without mistakes.
function roughStart(mode, stage, seed, rounds = 12) {
  const p = createProfile();
  p.chromaticUnlocked = true;
  p.mode = mode;
  const st = mode === 'diatonic' ? p : p[mode];
  st.stage = stage;
  const g = new Training(p, randomSource(seed));
  let count = 0;
  const playClean = fail => {
    while (!g.review) {
      const { anchor, notes = [g.current.note] } = g.current;
      if (fail && !anchor && ++count % 3 === 0) g.submitKey(notes[0].midi + (notes[0].midi < 75 ? 2 : -2), .5);
      for (const n of notes) g.submitKey(n.midi, .5);
    }
    g.nextRound();
  };
  for (let r = 0; r < rounds; r++) playClean(true);
  return { p, st, g, playClean: () => playClean(false) };
}

test('after a rough start clean playing always leads back to tasks that count', () => {
  let locked = 0;
  for (const [mode, last] of [['diatonic', 16], ['chromatic', 12], ['pairs', 14], ['chromaticPairs', 20], ['triples', 10], ['chromaticTriples', 18]]) {
    for (const stage of [1, 4, last]) for (const seed of [34, 91]) {
      const { st, g, playClean } = roughStart(mode, stage, seed);
      if (g.needsRelief()) locked++;
      let rounds = 0;
      while (st.stage === stage && g.needsRelief() && rounds < 40) { playClean(); rounds++; }
      assert.ok(rounds < 20, `${mode} ${stage}, seed ${seed}: still only relief after ${rounds} clean rounds`);
      if (stage !== 4) continue;
      while (st.stage === stage && rounds < 60) { playClean(); rounds++; }
      assert.ok(rounds < 30, `${mode} ${stage}, seed ${seed}: no advance after ${rounds} clean rounds`);
    }
  }
  assert.ok(locked > 12, `only ${locked} learners were in trouble`);
});

test('old mistakes do not hold a lesson down once the player has recovered', () => {
  let locked = 0;
  for (const mode of ['diatonic', 'chromatic', 'pairs', 'chromaticPairs', 'triples', 'chromaticTriples']) for (const stage of [4, 9]) for (const seed of [5, 34, 91]) {
    const { st, g, playClean } = roughStart(mode, stage, seed);
    if (g.needsRelief()) locked++;
    let rounds = 0;
    while (st.stage === stage && g.needsRelief() && rounds < 40) { playClean(); rounds++; }
    assert.ok(rounds <= 4, `${mode} ${stage}, seed ${seed}: easy questions for ${rounds} rounds without a mistake`);
  }
  assert.ok(locked > 8, `only ${locked} learners were in trouble`);
});

test('a stage visited before starts without its old mistakes', () => {
  const p = createProfile();
  p.mode = 'pairs';
  Object.assign(p.pairs, { stage: 9, stageLog: [1, 0, 0, 1, 0, 0], newLog: [0, 0, 1, 0, 0, 0, 1, 0], stageNew: 8 });
  assert.ok(jumpToStage(p, 8));
  assert.ok(jumpToStage(p, 9));
  assert.deepEqual([...p.pairs.stageLog], [1, 0, 0, 1, 0, 0]);
  const g = new Training(p, randomSource(3));
  assert.equal(g.needsRelief(), true, 'The old log alone looks like trouble');
  g.settleTrouble();
  assert.equal(g.needsRelief(), false);
  for (let miss = 0; miss < 2; miss++) { g.state.stageLog.push(0); g.openLog++; }
  assert.equal(g.needsRelief(), true, 'New mistakes must still bring relief');
});

test('with chords the teacher walks back to a repeated mistake instead of circling elsewhere', () => {
  for (const mode of ['harmony', 'chromaticHarmony']) for (let seed = 1; seed <= 12; seed++) {
    const { st, playClean } = roughStart(mode, 1, seed * 37, 15);
    let rounds = 0;
    while (st.stage === 1 && rounds < 60) { playClean(); rounds++; }
    assert.ok(rounds <= 25, `${mode}, seed ${seed}: ${rounds} clean rounds`);
  }
});

test('a close motif for the recovery exists with every chord, also at the edge of the range', () => {
  let asked = 0;
  for (const [mode, stages] of [['harmony', [8, 11, 13, 15]], ['chromaticHarmony', [9, 12, 13, 14, 15]]]) {
    for (const stage of stages) for (let seed = 1; seed <= 6; seed++) {
      const { g, playClean } = roughStart(mode, stage, seed * 31, 0);
      const pick = g.pickEasyHarmonyTask.bind(g);
      g.pickEasyHarmonyTask = (...args) => {
        const found = pick(...args);
        asked++;
        assert.ok(found, `${mode} ${stage}, seed ${seed}: nothing easy from ${args[2].midi}`);
        return found;
      };
      for (let r = 0; r < 5; r++) {
        const { notes = [g.current.note], anchor } = g.current;
        if (!anchor) g.submitKey(notes[0].midi + (notes[0].midi < 75 ? 2 : -2), .4);
        playClean();
      }
    }
  }
  assert.ok(asked > 200, `asked ${asked} times`);
});

test('a repeated confusion is noticed, and forgotten once the interval is safe', () => {
  const detectConfusions = runInContext('detectConfusions', context);
  const p = createProfile();
  p.stage = 7;
  const stage = new Training(p, randomSource(5)).stage;
  const fourth = stage.edges.find(e => e.steps === 3 && e.span === 5 && e.direction === 'up');
  const attempt = (value, played) => ({ pos: fourth.position, value, played, role: 'review', stage: 7 });
  p.attempts.push(attempt(0, fourth.from.midi + 4));
  assert.equal(detectConfusions(p, 'diatonic', stage).length, 0, 'one slip is not a confusion');
  p.attempts.push(attempt(0, fourth.from.midi + 4));
  const [found] = detectConfusions(p, 'diatonic', stage);
  assert.deepEqual([found.expectedSpan, found.confusedSpan, found.count], [5, 4, 2]);
  p.skills[fourth.keys.directions] = [0, 0, 1, 1, 1, 1];
  assert.equal(detectConfusions(p, 'diatonic', stage).length, 0);
});

test('the teacher offers less new material while it fails without retreating a stage or dropping visible progress', () => {
  const profile = createProfile();
  profile.stage = 4;
  const game = new Training(profile, randomSource(8));
  playRound(game);
  const warmupLog = [...profile.newLog];
  assert.deepEqual(warmupLog, [1, 1, 1]);
  const peakOverall = overallProgress(profile);
  const peakLocal = stageLocalProgress(profile);
  const initialShare = game.newShare();
  const shares = [];
  let retreat = null;
  for (let round = 0; round < 12; round++) {
    shares.push(game.newShare());
    const events = playRound(game, (task) => task.fresh);
    retreat ||= events.find((event) => event.type === 'retreat') || null;
    assert.ok(overallProgress(profile) >= peakOverall - 1e-12, 'visible overall progress must never decrease');
    assert.ok(stageLocalProgress(profile) >= peakLocal - 1e-12, 'visible stage progress must never decrease');
  }
  assert.equal(retreat, null, 'must never automatically retreat a stage');
  assert.equal(profile.stage, 4, 'stage must stay at 4 despite misses');
  assert.ok(Math.min(...shares) < initialShare, JSON.stringify(shares));
  const failedLog = Array.from(profile.newLog).slice(warmupLog.length);
  assert.deepEqual(Array.from(profile.newLog).slice(0, warmupLog.length), warmupLog);
  // Now and then, after enough easy hits, one gentle new task is offered again. Never more than one in a round.
  assert.ok(failedLog.length >= 3 && failedLog.length <= 7, JSON.stringify(failedLog));
  assert.ok(failedLog.every(value => value === 0));
  assert.equal(stageStatus(profile).ready, false, 'stage must not advance while new skills fail');
  assert.ok(profile.focus.length > 0, 'problematic intervals must still be tracked in focus');
});

test('full progress requires the final stage, broad practice and approximately 95% first attempts', () => {
  const profile = createProfile();
  assert.equal(overallProgress(profile), 0);
  profile.stage = 6;
  assert.ok(overallProgress(profile) < 6 / STAGES.length);
  profile.stage = STAGES.length;
  const pool = STAGES.at(-1).pool;
  const trials = 10;
  const allowedMisses = Math.floor(.05 * pool.length * trials);
  for (const [index, key] of pool.entries()) {
    profile.skills[key] = Array.from({ length: trials }, (_, trial) => trial === 0 && index <= allowedMisses ? 0 : 1);
  }
  assert.ok(overallProgress(profile) < 1);
  profile.skills[pool[allowedMisses]][0] = 1;
  assert.ok(overallProgress(profile) < 1, 'quality alone does not provide positional evidence');
  profile.evidence.all = Object.fromEntries(STAGES.at(-1).edges.map(e=>[e.position,STAGES.at(-1).moves.get(e.from).map(a=>a.to.midi)]));
  assert.equal(overallProgress(profile), 1);
  profile.skills[pool.at(-1)] = [1, 1];
  assert.ok(overallProgress(profile) < 1);
});

test('older profiles keep points, settings and observations but restart the curriculum', () => {
  const previous = {
    format: 'intervalltrainer', version: 2, level: 12, points: 760, rounds: 40, unlockedSteps: 8,
    cleanRun: 1, hardRun: 0, credit: 1.4,
    preferences: { timbre: 'wood', volume: 55 },
    memory: { intervals: { '1:2': { score: 7, weight: 8 } }, directions: {}, degrees: {}, contexts: {} },
    firstTries: { '1:2': [1, 1, 0] }, accuracyMilestones: ['1:2'],
  };
  const profile = parseProfile(JSON.stringify(previous));
  assert.equal(profile.version, 5);
  assert.equal(profile.stage, 1);
  assert.equal(profile.points, 760);
  assert.equal(profile.rounds, 40);
  assert.equal(profile.preferences.timbre, 'wood');
  assert.equal(profile.memory.intervals['1:2'].weight, 8);
  assert.deepEqual([...profile.accuracyMilestones], ['1:2']);
  assert.equal(Object.keys(profile.skills).length, 0);
  for (const broken of [{ stage: 17 }, { stageLog: [2] }, { skills: { '1:7:up': [1] } }]) {
    assert.throws(() => parseProfile(JSON.stringify({ ...createProfile(), ...broken })));
  }
});

const { germanNote, curriculum, activeStage, timeMode, validTimes, recordTime, tempoWeight, coverage } =
  runInContext('({germanNote,curriculum,activeStage,timeMode,validTimes,recordTime,tempoWeight,coverage})',context);

function finish(game, elapsed=.6) {
  const task=game.current;
  assert.equal(game.submit(task.note.midi,.1,elapsed),'correct');
  if (game.review) game.nextRound();
  return task;
}

const { findStudy } = runInContext('({ findStudy })', context);

function studyGame(mode, stage, lead, from, to, played, part) {
  const p = createProfile();
  p.mode = mode;
  const st = mode === 'diatonic' ? p : p[mode];
  st.stage = stage;
  const g = new Training(p, randomSource(89));
  const e = g.stage.edges.find(e => e.from.midi === from && e.to.midi === to && !!e.silent === (g.paired && !part));
  for (let i = 0; i < 2; i++) st.attempts.push({ pos: e.position, lead, role: 'review', value: 0,
    stage, help: false, played, ...(g.triple && part ? { part } : {}) });
  return g;
}

function solveTask(game) {
  for (const note of game.current.notes || [game.current.note]) game.submitKey(note.midi, .4);
  if (game.review) game.nextRound();
}

test('targeted practice contrasts a confusion, isolates it and restores the exact lead in all six modes', () => {
  for (const args of [
    ['diatonic',8,65,71,64,65,0], ['chromatic',4,66,60,67,65,0],
    ['pairs',7,62,60,65,67,1], ['chromaticPairs',4,61,60,67,65,1],
    ['triples',5,65,71,64,65,2], ['chromaticTriples',5,66,60,67,65,2],
    ['pairs',7,65,60,62,60,0], ['triples',5,65,60,62,60,0],
  ]) {
    const [mode, stage, lead, from, to, other, part] = args;
    const g = studyGame(...args), st = g.state;
    const phases = [], at = [];
    let last = null;
    for (let i = 0; i < 110; i++) {
      const t = g.current, e = t.intervals?.[part] ?? t.interval;
      const plannedPhase = t.study?.phase;
      if (last) assert.equal((t.link || t.interval).from, t.recall ? g.lastTask.notes[0] : last);
      for (const move of t.intervals || [t.interval]) if (move) {
        const choices = (move.silent ? g.stage.entries : g.stage.moves).get(move.from);
        assert.ok(choices.some(x => x.to === move.to), mode + ' exceeded the stage');
      }
      last = t.notes?.at(-1) || t.note;
      const before = st.stageNew;
      const beforeStudies = st.attempts.filter(a => a.study).length;
      solveTask(g);
      const lastStudyAttempt = st.attempts.filter(a => a.study).length > beforeStudies
        ? st.attempts.findLast(a => a.study) : null;
      const phase = plannedPhase ?? (t.study?.part === part ? lastStudyAttempt?.study : null);
      if (phase) {
        phases.push(phase);
        at.push(i);
        if (plannedPhase) assert.equal(t.role, 'review');
        assert.equal(t.study.kind, 'sequence');
        assert.equal(e.from.midi, from);
        assert.equal(e.to.midi, phase === 'contrast' ? other : to);
        if (phase === 'isolate') assert.notEqual(e.previous?.midi, lead);
        if (phase === 'check' || phase === 'retain') assert.equal(e.previous.midi, lead);
        const a = lastStudyAttempt;
        assert.equal(a.study, phase);
        assert.equal(a.pos, e.position);
        assert.equal(st.skills[e.keys.directions].at(-1), 1);
        assert.ok(st.evidence.all[e.position].includes(a.lead));
        if (t.fresh && st.stage === t.stage) assert.equal(st.stageNew, before + 1);
        const saved = parseProfile(JSON.stringify(g.profile));
        assert.deepEqual((mode === 'diatonic' ? saved : saved[mode]).studies, st.studies);
        if (phase === 'retain') break;
      }
    }
    assert.deepEqual(phases, ['contrast','isolate','check','retain'], mode);
    assert.ok(at[0] < 5 && at[2] - at[1] > 6 && at[3] - at[2] > 20);
    assert.equal(st.studies.length, 0);
    assert.equal(findStudy(g.profile, mode, g.stage), null);
  }
});

test('the teacher can detect a transposed transition, weak direction or register without an exact repeat', () => {
  const g = studyGame('chromatic',4,66,60,67,65,0);
  const st = g.state;
  const diagnose = () => findStudy(g.profile, 'chromatic', g.stage);
  const miss = (lead, from, to) => ({ ...st.attempts[0], lead, pos: 'chromatic:' + from + '>' + to });
  st.attempts[1] = miss(67,61,68);
  assert.equal(diagnose().kind, 'transition');
  st.attempts[1].lead = 62;
  assert.equal(diagnose().kind, 'direction');
  st.attempts[1] = miss(65,64,68);
  assert.equal(diagnose(), null);
  st.attempts.push(miss(67,66,69));
  assert.equal(diagnose().kind, 'register');
  st.attempts.push(...st.attempts.map(a => ({ ...a, value: 1 })));
  assert.equal(diagnose(), null);
});

test('a due check can coincide with ordinary practice and a broad weakness transfers to another real example', () => {
  const g = studyGame('chromatic',4,66,60,67,65,0);
  const st = g.state;
  st.attempts[1] = { ...st.attempts[0], pos: 'chromatic:61>68', lead: 67 };
  const q = findStudy(g.profile, 'chromatic', g.stage);
  q.phase = 'check';
  st.studies.push(q);
  const { makeChromaticInterval, CHROMATIC_BY_MIDI } = runInContext('({makeChromaticInterval,CHROMATIC_BY_MIDI})',context);
  const ordinary = (lead, replays = 0) => {
    const interval = makeChromaticInterval(...[61,68,lead].map(midi => CHROMATIC_BY_MIDI.get(midi)));
    g.record({ interval, role: 'new', replays, stage: 4, fresh: true }, replays ? .5 : 1, .4);
  };
  ordinary(62);
  assert.equal(q.phase, 'check', 'wrong incoming interval');
  ordinary(67, 1);
  assert.equal(q.phase, 'check', 'a replay cannot prove retention');
  assert.ok(q.wait > 0);
  q.wait = 0;
  ordinary(67);
  assert.equal(st.attempts.at(-1).study, 'check');
  assert.equal(q.phase, 'retain');
  assert.equal(q.pos, 'chromatic:60>67');
  assert.equal(q.lead, 66);
});

test('practice distinguishes sounding legs, ignores help and boosts and validates saved follow-ups', () => {
  const g = studyGame('triples',5,71,65,60,67,2);
  const a = g.state.attempts[1], diagnose = () => findStudy(g.profile, 'triples', g.stage);
  for (const patch of [{ part: 1 }, { help: true }, { role: 'boost' }, { role: 'correction' }, { value: .5 }]) {
    const original = { ...a };
    Object.assign(a, patch);
    assert.equal(diagnose(), null);
    Object.assign(a, original);
  }
  assert.equal(findStudy(g.profile, 'pairs', activeStage(g.profile, 'pairs')), null);
  const q = diagnose();
  assert.equal(q.other, 67);
  for (const patch of [{ wait: -1 }, { phase: 'unknown' }, { part: 0 }, { pos: 'invalid' }, { lead: 400 }]) {
    g.state.studies = [{ ...q, ...patch }];
    assert.throws(() => parseProfile(JSON.stringify(g.profile)));
  }
  g.state.studies = [q,q,q];
  assert.throws(() => parseProfile(JSON.stringify(g.profile)));
  g.state.studies = [q];
  g.profile.range = { low: 60, high: 64 };
  const narrow = new Training(parseProfile(JSON.stringify(g.profile)), randomSource(82));
  for (let i = 0; i < 25; i++) {
    assert.ok(narrow.current.notes.every(n => n.midi >= 60 && n.midi <= 64));
    assert.equal(narrow.current.study, undefined);
    solveTask(narrow);
  }
});

test('a missed entry leaves a later probe open and a failed check returns to isolation', () => {
  const g = studyGame('triples',5,71,65,60,67,2);
  const q = findStudy(g.profile, 'triples', g.stage);
  q.phase = 'check';
  g.state.studies.push(q);
  const seek = () => {
    for (let i = 0; i < 80 && !g.current.study; i++) solveTask(g);
    assert.equal(g.current.study?.phase, 'check');
  };
  seek();
  const t = g.current;
  g.submitKey(t.note.midi + 1, .4);
  assert.equal(q.phase, 'check');
  assert.equal(g.state.attempts.at(-1).study, undefined);
  assert.equal(g.state.attempts.at(-1).played, t.notes[0].midi + 1);
  solveTask(g);
  seek();
  for (let i = 0; i < 2; i++) g.submitKey(g.current.note.midi, .4);
  g.submitKey(67, .4);
  assert.equal(q.phase, 'isolate');
  assert.ok(q.wait > 0);
  assert.equal(g.state.attempts.at(-1).study, 'check');
  assert.equal(g.state.attempts.at(-1).part, 2);
  assert.equal(g.state.attempts.at(-1).played, 67);
  const restored = parseProfile(JSON.stringify(g.profile));
  assert.equal(restored.triples.attempts.at(-1).played, 67);
  assert.equal(restored.triples.studies[0].wait, q.wait);
});

test('Changing the range filters known positions without losing their history',()=>{
  const {recordAttempt,skillResults}=runInContext('({recordAttempt,skillResults})',context);
  const p=createProfile(), note=m=>SCALE.find(n=>n.midi===m);
  const a=makeInterval(note(60),note(62)), b=makeInterval(note(72),note(74));
  const k=a.keys.directions;
  recordAttempt(p,a,0);
  recordAttempt(p,b,1);
  p.range={low:60,high:67};
  const copy=parseProfile(JSON.stringify(p));
  assert.deepEqual([...skillResults(copy,k)],[0]);
  copy.range.high=84;
  assert.deepEqual([...skillResults(copy,k)],[0,1]);
  copy.skillPositions[k][0]='unknown';
  assert.throws(()=>parseProfile(JSON.stringify(copy)));
});

test('English audio check labels use scientific pitch notation, including accidentals and octave boundaries', () => {
  const { englishNote } = runInContext('({englishNote})', context);
  const sequence = [53, 58, 59, 60, 61, 84];
  const expected = ['F3', 'Bb3', 'B3', 'C4', 'C#4', 'C6'];
  assert.deepEqual(sequence.map(englishNote), expected);
});

test('German ranges, restricted practice and v3 migration preserve the usable course',()=>{
  for (const [m,label] of [[45,'A'],[53,'f'],[59,'h'],[60,'c′'],[69,'a′'],[71,'h′'],[72,'c″'],[76,'e″'],[84,'c‴']])
    assert.equal(germanNote(m),label);
  const old={...createProfile(),version:3,stage:10,points:100,stageNew:9,skills:{'3:5:up':[1]}};
  const moved=parseProfile(JSON.stringify(old));
  assert.deepEqual([moved.range.low,moved.range.high,moved.stage,moved.stageNew,moved.points],[45,76,10,0,100]);
  assert.deepEqual([...moved.skills['3:5:up']],[1]);
  assert.equal(Object.keys(moved.evidence).length,0);
  assert.throws(()=>curriculum({low:60,high:60}));
  for (let i=0;i<SCALE.length-1;i++) {
    const p=createProfile();
    p.range={low:SCALE[i].midi,high:SCALE[i+1].midi};
    const game=new Training(p,randomSource(i));
    for (let n=0;n<40;n++) assert.ok([p.range.low,p.range.high].includes(finish(game).note.midi));
    assert.equal(stageStatus(p).restricted,true);
    assert.ok(overallProgress(p)<1);
  }
  for(const range of [{low:45,high:76},{low:53,high:84}]) {
    const stages=curriculum(range);
    for(const s of stages) {
      for(const edges of s.moves.values()) assert.ok(edges.length);
      for(const key of s.skills) assert.ok(s.bySkill.get(key).length);
    }
    const p=createProfile();p.range=range;
    const game=new Training(p,randomSource(12));
    let completions=0;
    for(let i=0;i<1200;i++){
      const task=finish(game,12);
      if(task.stage===10 && task.fresh) assert.equal(task.interval.steps+Math.abs(task.interval.from.index-task.interval.previous.index),7);
      completions+=game.takeEvents().filter(e=>e.type==='complete').length;
    }
    assert.equal(completions,1);
    assert.equal(overallProgress(p),1);
    assert.equal(parseProfile(JSON.stringify(p)).completed,true);
  }
});

test('100 sequences return to the exact missed fourth and introduce both sixths within four',()=>{
  for (let seed=1;seed<=100;seed++) {
    const p=createProfile();p.stage=7;
    const g=new Training(p,randomSource(seed));
    for(let i=0;i<20 && g.current.interval?.steps!==3;i++) finish(g);
    const bad=g.current;
    assert.equal(bad.interval.steps,3);
    for (let i=0;i<5;i++) assert.equal(g.submit(bad.note.midi+1,.14,60),'wrong');
    assert.equal(p.focus[0].misses,1);
    finish(g);
    const next=Array.from({length:5},()=>finish(g));
    assert.ok(next.some(t=>t.interval.position===bad.interval.position && t.role==='correction'),'Seed '+seed);
    assert.equal(bad.elapsed,undefined);
    assert.equal(p.attempts.filter(a=>a.value===0).length,1);
    const q=createProfile();q.stage=11;
    const h=new Training(q,randomSource(seed));
    const spans=[];
    for (let i=0;i<35 && spans.length<4;i++) {
      const t=finish(h);
      if (t.interval?.steps===5) spans.push(t.interval.span);
    }
    assert.equal(new Set(spans).size,2,'Seed '+seed);
  }
});

test('a single position, drills and assisted retries do not prove mastery',()=>{
  const p=createProfile();p.stage=7;
  const g=new Training(p),e=makeInterval(note(69),note(64),note(67));
  assert.equal(e.keys.directions,'3:5:down');
  const task={stage:7,fresh:true,interval:e,replays:0};
  for(let i=0;i<40;i++) g.record({...task,role:'correction'},1,.6);
  assert.equal(p.stageLog.length,0);
  assert.equal(Object.keys(p.timing).length,0);
  for(let i=0;i<40;i++) g.record({...task,role:'new'},1,.6);
  assert.equal(stageStatus(p).ready,false);
  assert.ok(coverage(p,activeStage(p)).missingPairs.length);
  const q=createProfile(),h=new Training(q);
  finish(h);
  const t=h.current;
  assert.equal(h.submit(t.note.midi+.49,.18,2),null);
  t.replays++;
  finish(h);
  assert.deepEqual([...q.stageLog],[.5]);
  assert.equal(q.attempts[0].help,true);
  assert.equal(Object.keys(q.timing).length,0);
  q.skills['5:8:up']=q.skills['5:8:down']=Array(4).fill(1);
  q.skills['5:9:up']=q.skills['5:9:down']=Array(4).fill(0);
  assert.equal(recordAccuracyMilestone(q,makeInterval(note(64),note(72))).title,'Kleine Sexte');
  assert.equal(recordAccuracyMilestone(q,makeInterval(note(60),note(69))),null);
});

test('timing excludes pauses, isolates modes, limits influence and validates imports',()=>{
  const p=createProfile(),m=timeMode(p),a=makeInterval(note(69),note(64)),b=makeInterval(note(64),note(69));
  for (let i=0;i<10;i++) {
    recordTime(p,{interval:a},1,m);
    recordTime(p,{interval:b},.5,m);
  }
  for(const t of [60,5,null,Infinity,-1]) recordTime(p,{interval:a},t,m);
  recordTime(p,{interval:a,timeInvalid:true},.4,m);
  const key=a.keys.directions;
  assert.equal(validTimes(p,m,key).length,10);
  assert.equal(tempoWeight(p,m,key),1);
  p.skills[key]=Array(8).fill(1);
  assert.equal(tempoWeight(p,m,key),1.18);
  assert.equal(tempoWeight(p,m,key,'diatonic',{gentle:true}),1);
  p.completed=true;
  assert.equal(tempoWeight(p,m,key),1.28);
  p.preferences.strictEcho=true;
  assert.equal(validTimes(p,timeMode(p),key).length,0);
  for (const patch of [{range:{low:60,high:61}},{focus:[{pos:'bad'}]},{attempts:[null]},{timing:{[m]:{[key]:[{pos:a.position,sec:61}]}}}])
    assert.throws(()=>parseProfile(JSON.stringify({...p,...patch})));
});

test('calibrated accelerator takes at least two rounds per stage and final stage avoids 98% stall', () => {
  for (const errPeriod of [0, 25, 20]) {
    const profile = createProfile();
    const game = new Training(profile, randomSource(42 + errPeriod));
    const entered = { 1: 0 };
    let count = 0;
    let completeEvent = null;
    let fullRound = null;
    for (let round = 1; round <= 120 && fullRound === null; round++) {
      const events = playRound(game, (task) => errPeriod > 0 && task.interval && ++count % errPeriod === 0);
      completeEvent ||= events.find((e) => e.type === 'complete');
      entered[profile.stage] ??= round;
      if (diatonicProgress(profile) >= 1) fullRound = round;
    }
    // No stage should be bypassed in a single round of 5 notes
    for (let s = 2; s <= 16; s++) {
      assert.ok(entered[s] - entered[s - 1] >= 2, `Stage ${s - 1} -> ${s} advanced in ${entered[s] - entered[s - 1]} round(s)`);
    }
    assert.ok(fullRound !== null, `Did not reach 100% (errPeriod=${errPeriod})`);
    assert.ok(fullRound - entered[16] <= 28, `Stage 16 took ${fullRound - entered[16]} rounds (errPeriod=${errPeriod})`);
    assert.equal(profile.completed, true);
    assert.equal(profile.chromaticUnlocked, true);
    assert.equal(completeEvent?.mode, 'diatonic');
    assert.equal(completeEvent?.unlockedChromatic, true);
    assert.equal(completionTarget(completeEvent), 'pairs');
  }
});

test('chromatic tonal context tracks perceived key, hysteresis, floating entropy and error causes', () => {
  const tc = new TonalContext();
  tc.reset(60);
  // Single note does not establish a key -> floating
  assert.equal(tc.classifyRegime(60, 67), 'floating');

  // C major phrase anchors key on C major
  for (const n of [62, 64, 67, 65, 64, 60]) tc.observe(n);
  assert.equal(tc.state.tonic, 0);
  assert.equal(tc.state.mode, 'maj');
  assert.ok(tc.state.clarity >= 0.5, `Expected clear C major, got ${tc.state.clarity}`);
  assert.equal(tc.classifyRegime(60, 67), 'anchored');   // C -> G in C major
  assert.equal(tc.classifyRegime(67, 66), 'inflected');  // G -> F# in C major
  assert.equal(tc.classifyRegime(61, 68), 'alien');      // Db -> Ab while C major still holds!

  // Error attribution: playing A or G instead of Ab in C major is tonal_pull; wrong octave is register_error
  assert.equal(diagnoseChromaticError(68, 69, tc.state), 'tonal_pull');
  assert.equal(diagnoseChromaticError(68, 67, tc.state), 'tonal_pull');
  assert.equal(diagnoseChromaticError(68, 56, tc.state), 'register_error');

  // Sustained Db major phrase modulates the perceived key so Db -> Ab becomes anchored
  for (const n of [61, 63, 65, 68, 66, 65, 61]) tc.observe(n);
  assert.equal(tc.state.tonic, 1);
  assert.equal(tc.state.mode, 'maj');
  assert.equal(tc.classifyRegime(61, 68), 'anchored');

  // Highly chromatic / symmetric chain dissolves the tonic into floating tonality
  const floating = new TonalContext();
  for (const n of [60, 66, 62, 68, 71, 65, 63, 69, 61, 67]) floating.observe(n);
  assert.ok(floating.state.clarity < 0.35, `Expected floating clarity < 0.35, got ${floating.state.clarity}`);
  assert.equal(floating.classifyRegime(60, 67), 'floating');
  assert.equal(diagnoseChromaticError(68, 69, floating.state), 'interval_confusion');
});

test('chromatic pairs migrate old profiles and isolate register errors and later interval previews', () => {
  const old = createProfile();
  delete old.chromaticPairs;
  old.chromatic.stage = 3;
  old.pairs.stage = 4;
  const p = parseProfile(JSON.stringify(old));
  assert.equal(p.chromaticPairs.stage, 1);
  p.mode = 'chromaticPairs';
  const g = new Training(p, randomSource());
  const [a, b] = g.current.notes;
  assert.equal(g.submitKey(a.midi % 12, .3, true), 'partial');
  assert.equal(g.submitKey(b.midi + 12, .3), 'wrong');
  assert.equal(g.current.note, a);
  assert.equal(p.chromaticPairs.errorStats.register_error, 1);
  assert.equal(p.chromatic.errorStats.register_error, 0);
  assert.equal(p.chromatic.stage, 3);
  assert.equal(p.pairs.stage, 4);
  const initial = JSON.parse(JSON.stringify(p.chromaticPairs));
  assert.ok(toggleIntervalBoost(p, '6'));
  g.syncBoosts();
  assert.ok(g.preview);
  for (let i = 0; i < 5; i++) {
    const [x,y] = g.current.notes;
    assert.equal(g.current.heard.span, 6);
    assert.equal(g.submitKey(x.midi, .1), 'partial');
    assert.equal(g.submitKey(y.midi, .1), 'correct');
  }
  g.nextRound();
  clearIntervalBoosts(p);
  g.syncBoosts();
  assert.deepEqual(JSON.parse(JSON.stringify(p.chromaticPairs)), {...initial, rounds: initial.rounds + 1});
  p.range = {low:61, high:63};
  const limited = new Training(parseProfile(JSON.stringify(p)), randomSource());
  assert.ok(limited.current.notes.every(n => n.midi >= 61 && n.midi <= 63));
  p.chromaticPairs.stage = 21;
  assert.throws(() => parseProfile(JSON.stringify(p)));
});

test('chromatic pair stages preserve the previous ending across register changes', () => {
  for (const range of [{low:53, high:84}, {low:45, high:66}, {low:61, high:78}]) {
    const stages = curriculum(range, undefined, 'chromaticPairs');
    for (let i = 1; i < stages.length; i++) {
      for (const note of stages[i-1].moves.keys()) {
        assert.ok(stages[i].entries.get(note)?.some(link => link.to === note));
      }
    }
  }
});

test('chromatic pairs cover 20 stages, both interval types and tonal contexts independently', () => {
  const p = createProfile();
  p.mode = 'chromaticPairs';
  const game = new Training(p, randomSource(91));
  const before = JSON.stringify([p.attempts,p.chromatic,p.pairs]);
  const entered = new Set(), completions = [];
  let prev = null;
  for (let i=0; i<2000 && !p.chromaticPairs.completed; i++) {
    const task = game.current, [a,b] = task.notes;
    entered.add(task.stage);
    assert.ok(game.chromatic && game.paired && task.heard.chromatic);
    assert.ok(game.stage.moves.get(a).some(e => e.to === b));
    assert.equal(Boolean(task.link), Boolean(prev));
    if (task.link) {
      assert.equal(task.link.from,task.recall ? game.lastTask.notes[0] : prev);
      assert.ok(!game.repeatsPhrase(task.notes));
      assert.ok(task.link.chromatic && task.link.silent && task.link.steps <= game.stage.maxLink);
      if (task.stage < 9) assert.ok(task.link.span <= 2);
    }
    const points = p.points;
    assert.equal(game.submit(a.midi,.1,.33),'partial');
    assert.equal(p.points,points);
    assert.equal(game.submit(b.midi,.1,.24),'correct');
    prev = b;
    if (game.review) game.nextRound();
    completions.push(...game.takeEvents().filter(e => e.type === 'complete'));
  }
  const state = p.chromaticPairs;
  assert.equal(entered.size,20);
  assert.equal(state.completed,true);
  assert.equal(overallProgress(p),1);
  assert.equal(completions.length,1);
  assert.equal(completions[0].mode,'chromaticPairs');
  assert.equal(completionTarget(completions[0]),'chromaticTriples');
  assert.ok(state.skills['s:0:same'] && state.skills['s:6:up'] && state.skills['s:12:down']);
  assert.ok(state.skills['6:up'] && state.skills['16:down']);
  assert.ok(Object.keys(state.memory.surface).some(k => k.endsWith(':bb')));
  assert.equal(JSON.stringify([p.attempts,p.chromatic,p.pairs]),before);
  const reloaded = parseProfile(JSON.stringify(p));
  assert.equal(overallProgress(reloaded),1);
  assert.equal(reloaded.mode,'chromaticPairs');
  assert.equal(reloaded.chromaticPairs.rounds,state.rounds);
  assert.ok(JSON.stringify(reloaded) === JSON.stringify(p));
});

test('chromatic 12-stage curriculum progresses cleanly to 100%, diagnoses errors and round-trips profile v5', () => {
  const profile = createProfile();
  profile.mode = 'chromatic';
  assert.equal(CHROMATIC_STAGES.length, 12);
  const game = new Training(profile, randomSource(77));
  let count = 0;
  let fullRound = null;
  let chromaticComplete = null;
  const entered = { 1: 0 };
  for (let round = 1; round <= 120 && fullRound === null; round++) {
    const events = playRound(game, (task) => task.interval && ++count % 25 === 0);
    chromaticComplete ||= events.find((e) => e.type === 'complete' && e.mode === 'chromatic');
    entered[profile.chromatic.stage] ??= round;
    if (chromaticProgress(profile) >= 1) fullRound = round;
  }
  assert.ok(fullRound !== null, 'Chromatic mode did not reach 100%');
  assert.ok(entered[2] >= 4, `Chromatic Stage 1 (seconds) ended too fast at round ${entered[2]}`);
  assert.ok(fullRound - entered[12] <= 22, `Chromatic final stage took ${fullRound - entered[12]} rounds`);
  assert.equal(profile.chromatic.completed, true);
  assert.ok(chromaticComplete, 'Expected chromatic complete event');
  assert.equal(completionTarget(chromaticComplete), 'chromaticPairs');
  assert.equal(diatonicProgress(profile), 0, 'Chromatic progress must not alter diatonic progress');
  // Multiple tonal regimes and error diagnostics recorded
  const regimeTotals = Object.values(profile.chromatic.regimeStats).map(([, total]) => total);
  assert.ok(regimeTotals.filter((n) => n > 0).length >= 3, `Expected >= 3 regimes tested, got ${JSON.stringify(profile.chromatic.regimeStats)}`);
  assert.ok(Object.values(profile.chromatic.errorStats).reduce((a, b) => a + b, 0) > 0);
  // Profile v5 round-trip & v4 migration
  const json = JSON.stringify(profile);
  assert.equal(JSON.stringify(parseProfile(json)), json);
  const v4 = { ...createProfile(), version: 4, completed: true };
  delete v4.mode; delete v4.chromaticUnlocked; delete v4.chromatic;
  const migrated = parseProfile(JSON.stringify(v4));
  assert.equal(migrated.version, 5);
  assert.equal(migrated.chromaticUnlocked, true);
  assert.equal(migrated.mode, 'diatonic');
  assert.throws(() => parseProfile(JSON.stringify({ ...profile, mode: 'unknown' })));
  assert.throws(() => parseProfile(JSON.stringify({ ...profile, chromatic: { ...profile.chromatic, stage: 13 } })));
});

const rate = 12000;
function wave(hz, time) { return Math.sin(2 * Math.PI * hz * time); }

function piano(midi, start, volume, time) {
  const age = time - start;
  if (age < 0) return 0;
  const hz = midiToHz(midi);
  const attack = Math.min(1, age / .008);
  return volume * attack * (
    .62 * Math.exp(-age * 1.75) * wave(hz, age) +
    .35 * Math.exp(-age * 2.4) * wave(hz * 2.0006, age) +
    .22 * Math.exp(-age * 3.75) * wave(hz * 3.0021, age) +
    .12 * Math.exp(-age * 5.2) * wave(hz * 4.004, age)
  );
}

function collect(signal, {
  startsAt = .3, cue = { start: startsAt }, end = 1.5, previous = null, nextCue = false, room = null,
} = {}) {
  const tracker = new PitchTracker(rate);
  if (room) primeRoom({ renderCalibration, CAPTURE_SIZE, ANALYSIS_INTERVAL }, tracker, rate, room, {
    externalReference: false, unfiltered: true,
  });
  if (previous !== null) tracker.commit(previous);
  tracker.cue(cue);
  const events = [];
  const hop = Math.round(rate * ANALYSIS_INTERVAL);
  for (let sample = 1024; sample < end * rate; sample += hop) {
    const frame = Float32Array.from({ length: CAPTURE_SIZE }, (_, index) => {
      const position = sample - CAPTURE_SIZE + index;
      return position < 0 ? 0 : signal(position / rate);
    });
    const time = sample / rate;
    const observation = tracker.process(frame, time);
    if (observation.stableFor >= .062) {
      events.push({ time, midi: observation.midi });
      if (nextCue) {
        tracker.commit(observation.midi);
        tracker.cue(typeof nextCue === 'function' ? nextCue(time, events.length) : { start: time + .012 });
      }
    }
  }
  return events;
}

test('YIN identifies quiet notes across registers even with a strong second harmonic', () => {
  for (const sampleRate of [11025, 12000, 16000]) {
    const yin = new Yin(sampleRate);
    for (const midi of [33, 45, 59, 60, 69, 76, 88, 93]) {
      const hz = midiToHz(midi);
      const signal = Float32Array.from({ length: FRAME_SIZE }, (_, index) => {
        const t = index / sampleRate;
        return .001 * (.24 * wave(hz, t) + wave(2 * hz, t) + .21 * wave(3 * hz, t));
      });
      const pitch = yin.estimate(signal);
      assert.ok(pitch && Math.abs(pitch.midi - midi) < .24, `${sampleRate} Hz, MIDI ${midi}: ${pitch?.midi}`);
    }
  }
});

test('weak and missing fundamentals keep their register without confusing a pure octave', () => {
  for (const sampleRate of [11025, 12000, 16000]) {
    const yin = new Yin(sampleRate);
    for (const midi of [45, 59, 64, 76]) {
      const hz = midiToHz(midi);
      for (const [partials, expected] of [[[.12, 1, .08], midi], [[.06, 1, .13], midi], [[0, 0, 1, .35], midi], [[0, 1], midi + 12]]) {
        const signal = Float32Array.from({ length: FRAME_SIZE }, (_, index) =>
          .001 * partials.reduce((sum, amplitude, partial) => sum + amplitude * wave(hz * (partial + 1), index / sampleRate), 0));
        const pitch = yin.estimate(signal);
        assert.ok(pitch && Math.abs(pitch.midi - expected) < .24, `${sampleRate} Hz, MIDI ${expected}: ${pitch?.midi}`);
      }
    }
  }
});

test('a short strike with a displaced loud mode keeps the pitch of its upper partials', () => {
  for (const midi of [54, 62, 68]) {
    const hz = midiToHz(midi);
    const events = collect(time => {
      const t = time - .48;
      if (t <= 0) return 0;
      const envelope = Math.min(1, t / .012) * Math.exp(-Math.max(0, t - .075) * 55);
      return .008 * envelope * (wave(hz * 1.046, t) + .11 * wave(2 * hz, t) +
        .06 * wave(3 * hz, t) + .04 * wave(4 * hz, t) + .025 * wave(5 * hz, t));
    }, { nextCue: true, end: 1 });
    assert.equal(events.length, 1, JSON.stringify(events));
    assert.ok(Math.abs(events[0].midi - midi) < .25, JSON.stringify(events));
  }
});

test('upgrade the old default cue without resetting custom timing or audio settings', () => {
  const profile = createProfile();
  assert.equal(profile.preferences.cueDurationMs, 200);
  assert.equal(profile.preferences.nextDelayMs, 500);
  for (const ms of [320, 420]) {
    Object.assign(profile.preferences, { audioModel: 3, cueDurationMs: ms, nextDelayMs: ms === 320 ? 300 : 240, strictEcho: true, listenGapMs: 180 });
    const prefs = parseProfile(JSON.stringify(profile)).preferences;
    assert.equal(prefs.cueDurationMs, ms === 320 ? 200 : ms);
    assert.equal(prefs.nextDelayMs, ms === 320 ? 500 : 240);
    assert.equal(prefs.listenGapMs, 180);
    assert.equal(prefs.strictEcho, true);
  }
});

test('quiet missing fundamentals survive low rumble even when the third partial dominates', () => {
  for (const midi of [55, 59, 62, 65]) {
    const hz = midiToHz(midi);
    const events = collect(t => {
      const age = t - .62;
      const note = age < 0 ? 0 : .000052 * Math.exp(-age * 6) *
        (.61 * wave(2 * hz, age) + wave(3 * hz, age) + .36 * wave(4 * hz, age) + .29 * wave(5 * hz, age));
      return note + .00008 * wave(39, t);
    }, { nextCue: true });
    assert.equal(events.length, 1, JSON.stringify(events));
    assert.ok(Math.abs(events[0].midi - midi) < .25, JSON.stringify(events));
  }
});

test('paired legato cues keep both pitches stable on either side of the join', () => {
  for (const [a,b] of [[60,62], [65,64], [55,71]]) {
    const ref = renderReference(midiToHz(a), SOUND.pure, rate, .2, .045, null, midiToHz(b));
    assert.equal(ref.length, Math.round(rate * .485));
    const yin = new Yin(rate);
    for (const [start, midi] of [[.06,a], [.18,a], [.325,b]]) {
      const pitch = yin.estimate(ref.slice(Math.round(rate*start), Math.round(rate*start)+FRAME_SIZE));
      assert.ok(Math.abs(pitch.midi - midi) < .1);
    }
    const join = ref.slice(Math.round(rate*.278), Math.round(rate*.292));
    assert.ok(Math.max(...join) > .55 && Math.min(...join) < -.55);
    const maxSlope = 1.5 * 2 * Math.PI * midiToHz(Math.max(a,b)) / rate;
    assert.ok(join.every((v,i) => !i || Math.abs(v - join[i - 1]) < maxSlope));
  }
});

function hearPair(a, b, delay, attacks, options = {}, third = null) {
  const tracker = new PitchTracker(rate);
  tracker.configure({...createProfile().preferences, ...options});
  const base = midiToHz(a), secondBase = midiToHz(b), start = .25;
  const thirdBase = third && midiToHz(third);
  const ref = renderReference(base, SOUND.pure, rate, .2, .045, null, secondBase, undefined, thirdBase);
  const prompt = tracker.cue({start, end: start + ref.length / rate, base, secondBase, thirdBase, frequencies:[base], pureCue:true,
    reference:ref, referenceRate:rate, latency:delay, strictEcho:options.strictEcho, listenGapMs:220});
  assert.ok(Math.abs(prompt.join - start - .285) < 1e-6);
  assert.ok(Math.abs(prompt.responseAt - start - (options.strictEcho ? .705 : .285) - (third ? .285 : 0)) < 1e-6);
  if (options.echoCanceller) {
    const durations = third ? [.285,.285,.2] : [.285,.2];
    assert.deepEqual(Array.from(tracker.canceller.sources, s => s.reference.length), durations.map(sec => Math.round(sec * rate)));
  }
  const mic = Float32Array.from({ length: rate * (third ? 2.25 : 1.65) }, (_, i) => {
    const j = i - Math.round((start + delay) * rate);
    const echo = (ref[j] || 0) + .27 * (ref[j - Math.round(.071 * rate)] || 0) -
        .12 * (ref[j - Math.round(.163 * rate)] || 0);
    return .025 * Math.tanh(1.7 * echo) +
      attacks.reduce((v, [note, offset], n) => v + piano(note, start + offset, n ? .085 : .11, i / rate), 0);
  });
  const events = [];
  for (let i = CAPTURE_SIZE; i <= mic.length; i += Math.round(ANALYSIS_INTERVAL * rate)) {
    const obs = tracker.process(mic.subarray(i - CAPTURE_SIZE, i), i / rate);
    if (prompt.gateOpen && obs.stableFor >= .05) {
      events.push({ time:i / rate - start, midi:Math.round(obs.midi) });
      tracker.commit(obs.midi);
      if (events.length === (third ? 3 : 2)) break;
    }
  }
  return events;
}

test('three-note prompts have two connected slides, reject playback and accept three real attacks', () => {
  const ref = renderReference(midiToHz(60), SOUND.pure, rate, .2, .045, null, midiToHz(61), undefined, midiToHz(64));
  assert.equal(ref.length,Math.round(.77*rate));
  const yin = new Yin(rate);
  for (const [t,midi] of [[.06,60],[.35,61],[.61,64]]) {
    const sample = Math.round(t*rate);
    assert.ok(Math.abs(yin.estimate(ref.slice(sample,sample+FRAME_SIZE)).midi-midi)<.1);
  }
  for (const options of [{}, {strictEcho:true}, {echoCanceller:true}]) {
    assert.deepEqual(hearPair(60,61,.055,[],options,64),[]);
  }
  assert.deepEqual(hearPair(60,62,.075,[],{},60),[]);
  const heard = hearPair(60,62,.055,[[60,.625],[62,1.02],[64,1.43]],{},64);
  assert.deepEqual(heard.map(e=>e.midi),[60,62,64], JSON.stringify(heard));
});

function pairListener() {
  const engine = loadEngine();
  const calibrated = new engine.PitchTracker(rate);
  const ref = new Float32Array(rate * 3);
  const meta = { sampleRate: rate, volumePercent: 70, trackSettings: {}, outputLatency: .055 };
  // Headphones, no acoustic leak. Use the same first-attempt scoring as for
  // real recordings, including the longer wait before reporting a wrong note.
  return function listen(a, b, player, phase = 0) {
    const mic = Float32Array.from({ length: ref.length }, (_, i) => player(i / rate));
    const streams = { mic, ref, analysisRate: rate, stride: 1, pilotAt: () => null,
      hop: Math.round(rate * ANALYSIS_INTERVAL) };
    const event = { startSample: rate * .1, endSample: rate * .585, playSignalSample: rate * .585,
      windowStartSample: 0, windowEndSample: mic.length, cueMidi: [a, b], targetMidi: [a, b] };
    return replayCard({ engine, streams, calibrated, meta }, event, { phase });
  };
}

test('a fading root and a fresh third distinguish a bright note from its real upper octave', () => {
  const tracker = new PitchTracker(rate);
  for (const midi of [67,71,72,76]) {
    const f=midiToHz(midi), bin=n=>Math.round(f*n/tracker.ringing.binHz);
    const spectrum = new Float64Array(tracker.previousSpectrum.length);
    tracker.attackPeaks.fill(0);
    tracker.attackBackground.fill(0);
    spectrum[bin(2)]=1;
    spectrum[bin(3)]=.12;
    assert.equal(tracker.lowerSeries(midi+12,spectrum,.0001),false);
    tracker.attackPeaks[bin(1)]=.32;
    assert.equal(tracker.lowerSeries(midi+12,spectrum,.0001),true);
    tracker.attackBackground[bin(3)]=.1;
    assert.equal(tracker.lowerSeries(midi+12,spectrum,.0001),false);
    tracker.attackBackground[bin(3)]=0;
    spectrum[bin(3)]=0;
    assert.equal(tracker.lowerSeries(midi+12,spectrum,.0001),false);
  }
});

test('a low key impact under a bright high note does not transpose the answer by an octave', () => {
  const listen = pairListener();
  // The keyboard impact spreads around 230–340 Hz. It can coexist with
  // the fundamental and a louder, slightly stretched second partial.
  function strike(n, t, thump = 0) {
    if (t < 0) return 0;
    const f = midiToHz(n);
    const env = .009 * Math.min(1,t/.01) * Math.exp(-t*3) * Math.exp(-Math.max(t-.19,0)*90);
    return env * (.7*wave(f,t) + 1.2*wave(f*2.002,t) + .25*wave(f*3.007,t) +
      thump*Math.exp(-t*15)*(wave(247,t) + .72*wave(230,t) + .45*wave(340,t)));
  }
  for (const phase of [0,9]) for (const n of [71,72,76,83]) {
    const play = midi => t => strike(midi,t-1,3.8) + strike(n-2,t-1.28);
    const correct = listen(n,n-2,play(n),phase);
    assert.equal(correct.verdict,'complete',JSON.stringify(correct));
    const wrong = listen(n,n-2,play(n-12),phase);
    assert.equal(wrong.verdict,'wrong',JSON.stringify(wrong));
    assert.equal(wrong.heard[0].midi,n-12);
  }
  // The preceding phrase ended on B4. A new B4 after a release is
  // the correct silent unison at the next phrase boundary.
  const tracker = new PitchTracker(rate);
  tracker.configure({ echoCanceller:false, speakerGuard:false, micThresholdDb:-80 });
  tracker.lastTime = 0;
  tracker.commit(71);
  tracker.cue({ start:.1, end:.585, base:midiToHz(71), secondBase:midiToHz(72), pureCue:true });
  const mic = Float32Array.from({ length:rate * 1.3 },(_,i) => strike(71,i/rate-1,3.8));
  let first;
  for (let i=CAPTURE_SIZE; i<mic.length; i+=Math.round(rate*ANALYSIS_INTERVAL)) {
    const ob = tracker.process(mic.subarray(i-CAPTURE_SIZE,i),i/rate);
    if (ob.stableFor >= .05) { first = Math.round(ob.midi); break; }
  }
  assert.equal(first,71);
});

test('tritones keep the register of a quieter second note under a ringing first note', () => {
  const listen = pairListener();
  function key(midi, age, level, fundamental) {
    if (age < 0) return 0;
    const hz = midiToHz(midi);
    return level * Math.min(1, age / .009) * Math.exp(-2 * age) * (
      fundamental * wave(hz, age) + .7 * wave(2.001 * hz, age) +
      .155 * wave(3.003 * hz, age) + .14 * wave(4.007 * hz, age));
  }
  for (const [a, b] of [[59, 53], [53, 59], [77, 83], [83, 77]]) {
    for (const phase of [0, 9]) {
      for (const gap of [.18, .29]) {
        const play = note => t => key(a, t - 1, .08, .8) + key(note, t - 1 - gap, .028, .36);
        const result = listen(a, b, play(b), phase);
        assert.equal(result.verdict, 'complete', JSON.stringify(result));
        assert.ok(result.heard[1].ms >= 415 + gap * 1000);
        if (b === 53) {
          const higher = listen(a, b, play(65), phase);
          assert.equal(higher.verdict, 'wrong', JSON.stringify(higher));
          assert.equal(higher.heard[1].midi, 65);
        }
      }
    }
  }
});

test('quick pairs separate a softer neighbour, a wrong step and a real repeat from beating strings', () => {
  const listen = pairListener();
  for (const [a, b] of [[64, 65], [65, 64], [71, 72], [67, 66]]) {
    for (const phase of [0, 9]) {
      const step = next => t => piano(a, 1, .09, t) * Math.exp(-Math.max(t - 1.18, 0) * 45) +
        piano(next, 1.18, .035, t);
      const heard = listen(a, b, step(b), phase);
      assert.equal(heard.verdict, 'complete', JSON.stringify(heard));
      assert.ok(heard.heard[1].ms >= 595 && heard.heard[1].ms < 895);
      const wrong = listen(a, b, step(a + 3), phase);
      assert.equal(wrong.verdict, 'wrong', JSON.stringify(wrong));
      assert.equal(wrong.heard[1].midi, a + 3);
    }
  }
  const repeat = t => {
    const d = t - 1.17;
    return piano(64, 1, .095, t) * Math.exp(-Math.max(0, d + .052) * 65) +
      piano(64, 1.17, .085, t) + (d > 0 ? .05 * Math.exp(-d * 33) * wave(135, d) : 0);
  };
  assert.equal(listen(64, 64, repeat).verdict, 'complete');
  assert.equal(listen(64, 65, repeat).verdict, 'incomplete');
  for (const detuning of [.6, 2.4, 3.8, 5.2]) {
    const one = listen(64, 64, beatingPiano(64, 1.04, .1, detuning));
    assert.deepEqual(one.heard.map(h => h.midi), [64], JSON.stringify(one));
  }
});

test('a late pilot inside an already measured cue cannot extend playback by another phrase', () => {
  const tracker = new PitchTracker(rate);
  tracker.configure(createProfile().preferences);
  tracker.speakerProfile.mode = 'speaker';
  const cue = tracker.cue({start:1,end:1.485,base:midiToHz(74),secondBase:midiToHz(67),pureCue:true});
  cue.speakerFirstSeen = 1.18;
  cue.pilotFirstSeen = 1.56;
  cue.pilotLastSeen = 1.60;
  assert.ok(tracker.echoWindowState(1.71).acousticEnd < 1.66);
  cue.pilotLastSeen = 1.75;
  assert.ok(tracker.echoWindowState(1.76).acousticEnd >= 1.77);
});

test('short correction during the last speaker tone needs an independent attack', () => {
  const engine=loadEngine();
  const calibrated=new engine.PitchTracker(rate);
  const delay=.16, start=.35;
  Object.assign(calibrated.speakerProfile,{mode:'speaker', delay, tailSec:.095});
  const ref = new Float32Array(2*rate);
  const meta = {sampleRate:rate, volumePercent:70, trackSettings:{}, outputLatency:.04};
  for (const [a,b] of [[65,69],[72,76],[74,79]]) {
    const cue = renderReference(midiToHz(a),SOUND.pure,rate,.20,.045,null,midiToHz(b));
    const attack = start+delay+.37;
    const event = { startSample: rate*start, endSample: rate*start+cue.length, playSignalSample: rate*attack,
      windowStartSample:0, windowEndSample:ref.length, cueMidi:[a,b], targetMidi:[a,b] };
    for (const key of [null,a,a+12,a+2]) {
      const mic = Float32Array.from({length:ref.length},(_,i)=>{
        const j = i - Math.round(rate*(start+delay));
        const speaker = .25*Math.tanh(1.6*(cue[j]||0));
        const age = i/rate-attack;
        if (!key || age<0 || age>.18) return speaker;
        const f = midiToHz(key);
        return speaker + .012*Math.min(1,age/.01,(.18-age)/.03)*
          (wave(f,age)+.2*wave(2*f,age)+.09*wave(3*f,age));
      });
      const streams = {mic,ref,analysisRate:rate,stride:1,pilotAt:()=>null,hop:Math.round(rate*ANALYSIS_INTERVAL)};
      const {heard}=replayCard({engine,streams,calibrated,meta},event);
      const info=JSON.stringify({a,b,key,heard});
      if (key===a) {
        assert.deepEqual(heard.map(h=>h.midi),[a],info);
        assert.ok(heard[0].ms>0 && heard[0].ms<210,info);
      } else assert.ok(!heard.some(h=>h.midi===a),info);
    }
  }
});

test('pair speaker guard rejects both notes, the slide, and reflected playback alone', () => {
  for (const [a,b,delay] of [[60,62,.045],[64,65,.1],[67,60,.15],[55,67,.05],[71,72,.17],[60,59,.024]]) {
    const events = hearPair(a,b,delay,[]);
    assert.equal(events.length, 0, JSON.stringify({a,b,delay,events}));
  }
  for (const options of [{strictEcho:true}, {echoCanceller:true}]) {
    assert.deepEqual(hearPair(60,62,.055,[],options), [], JSON.stringify(options));
  }
});

test('pair recognition hears an early first attack and a softer second attack over its tail', () => {
  const held = hearPair(60,62,.055,[[60,.325]]);
  assert.deepEqual(held.map(e => e.midi), [60], JSON.stringify(held));
  const wrong = hearPair(60,62,.055,[[60,.48],[64,.79]]);
  assert.deepEqual(wrong.map(e => e.midi), [60,64], 'Do not bend wrong notes toward the target');
  const strict = hearPair(60,62,.055,[[60,.765],[62,1.085]],{strictEcho:true});
  assert.deepEqual(strict.map(e => e.midi), [60,62]);
  assert.ok(strict[0].time > .705);
  for (const [a,b,first,second] of [[60,62,.325,.635],[64,65,.375,.805],[67,60,.55,.84]]) {
    const events = hearPair(a,b,.055,[[a,first],[b,second]]);
    assert.deepEqual(events.map(e => e.midi), [a,b], JSON.stringify({a,b,events}));
    assert.ok(events[0].time > first && events[0].time < first + .2, JSON.stringify(events));
  }
});

test('default speaker guard rejects cue-only playback and preserves a real semitone error', () => {
  for (const [midi, level, delay] of [[52, .002, .045], [63, .03, .10], [70, .16, .15]]) {
    const tracker = new PitchTracker(rate);
    const prefs = createProfile().preferences;
    tracker.configure(prefs);
    const base = midiToHz(midi);
    const duration = prefs.cueDurationMs / 1000;
    const samples = renderReference(base, SOUND.pure, rate, duration, prefs.cueReleaseMs / 1000);
    const start = .36;
    tracker.cue({start, end: start + duration, base, frequencies: [base], pureCue: true});
    const mic = Float32Array.from({length: rate * 1.65}, (_, i) => {
      const j = i - Math.round((start + delay) * rate);
      const echo = (samples[j] || 0) + .27 * (samples[j - Math.round(.071 * rate)] || 0) -
        .12 * (samples[j - Math.round(.163 * rate)] || 0);
      return level * Math.tanh(1.7 * echo) + piano(midi + 1, 1.12, .00045, i / rate);
    });
    const events = [];
    for (let i = CAPTURE_SIZE; i <= mic.length; i += Math.round(ANALYSIS_INTERVAL * rate)) {
      const obs = tracker.process(mic.subarray(i - CAPTURE_SIZE, i), i / rate);
      if (obs.stableFor >= (Math.round(obs.midi) === midi ? .05 : .085)) {
        events.push([i / rate, obs.midi]);
        tracker.commit(obs.midi);
      }
    }
    assert.equal(events.length, 1, JSON.stringify({midi,events}));
    assert.ok(events[0][0] > 1.12 && Math.abs(events[0][1] - midi - 1) < .25, JSON.stringify(events));
  }
});

test('the gate handles quiet and loud piano attacks and rejects broadband noise', () => {
  for (const volume of [.00029, .012, .83]) {
    const events = collect((time) => clampWave(piano(60, .51, volume, time)));
    assert.ok(events.length && Math.abs(events[0].midi - 60) < .15, `No reliable C4 at ${volume}`);
    assert.ok(events[0].time - .51 < .19);
  }
  const random = randomSource();
  const noise = Float32Array.from({ length: rate * 2 }, () => (random() - .5) * .14);
  const events = collect((time) => time < .53 ? 0 : noise[Math.round(time * rate)]);
  assert.equal(events.length, 0);
});

function clampWave(sample) { return Math.max(-1, Math.min(1, sample)); }

test('a ringing cue is ignored and a new strike of that note is heard', () => {
  const cue = (time) => piano(60, .1, .19, time) * Math.exp(-Math.max(0, time - .31) * 5);
  assert.equal(collect(cue, { startsAt: .61 }).length, 0);
  const events = collect((time) => cue(time) + piano(60, .82, .09, time), { startsAt: .61 });
  assert.ok(events.length && events[0].time >= .82 && Math.abs(events[0].midi - 60) < .16);
});

test('a softer new piano note is detected over the tail of the previous note', () => {
  const ringing = (time) => piano(60, .1, .29, time);
  const settings = { startsAt: .62, previous: 60 };
  assert.equal(collect(ringing, settings).length, 0);
  const events = collect((time) => ringing(time) + piano(64, .82, .055, time), settings);
  assert.ok(events.length && Math.abs(events[0].midi - 64) < .3, `Detected MIDI ${events[0]?.midi}`);
});

function beatingPiano(midi, start, volume, detuning) {
  const fundamental = midiToHz(midi);
  const partials = [[1, .6, .72], [2, .36, .95], [3, .19, 1.3], [4, .17, 1.8], [5, .09, 2.2], [6, .06, 2.7]];
  return (time) => {
    const age = time - start;
    if (age <= 0) return 0;
    let value = 0;
    for (const [multiple, amplitude, decay] of partials) {
      const frequency = fundamental * multiple * Math.sqrt(1 + .000052 * multiple * multiple);
      value += amplitude * Math.exp(-age * decay) * (.52 * wave(frequency, age) + .48 * wave(frequency + detuning * multiple, age));
    }
    return volume * Math.min(1, age / .009) * value;
  };
}

test('a scored piano strike cannot score again as its strings beat or a key makes noise', () => {
  const random = randomSource(171);
  const click = Float32Array.from({ length: Math.round(rate * .06) }, () => (random() - .5) * .085);
  for (const detuning of [1.1, 2.4]) {
    const ringing = beatingPiano(60, .25, .26, detuning);
    const signal = (time) => ringing(time) + (click[Math.floor((time - .64) * rate)] || 0);
    const events = collect(signal, { startsAt: .1, end: 2.9, nextCue: true });
    assert.equal(events.length, 1, JSON.stringify(events));
    assert.ok(Math.abs(events[0].midi - 60) < .25);
  }
});

test('a quieter strike can be scored over beating strings and can reuse the same pitch or a harmonic', () => {
  const ringing = beatingPiano(60, .25, .26, .6);
  for (const [midi, volume] of [[61, .047], [64, .047], [60, .082], [72, .07]]) {
    const response = beatingPiano(midi, .73, volume, 1.05);
    const events = collect((time) => ringing(time) + response(time), { startsAt: .1, end: 2, nextCue: true });
    assert.equal(events.length, 2, `MIDI ${midi}: ${JSON.stringify(events)}`);
    assert.ok(Math.abs(events[1].midi - midi) < .34 && events[1].time < .97, `MIDI ${midi}: ${JSON.stringify(events)}`);
  }
});

function keyboard(midi, start, volume, partials) {
  const hz = midiToHz(midi);
  return (time) => {
    const age = time - start;
    if (age <= 0) return 0;
    return volume * Math.min(1, age / .013) * partials.reduce((sum, [multiple, amplitude, decay]) =>
      sum + amplitude * Math.exp(-age * decay) *
        (.70 * wave(hz * multiple, age) + .30 * wave((hz + .46) * multiple, age)), 0);
  };
}

function renderCue(midi, start, timbre, latency) {
  const sound = SOUND[timbre];
  const base = midiToHz(midi);
  const buffer = renderReference(base, sound, rate);
  const end = start + buffer.length / rate;
  const frequencies = sound.partials.map(([multiple]) => base * multiple);
  const tone = (time) => {
    const position = (time - start) * rate;
    if (position < 0 || position >= buffer.length) return 0;
    const index = Math.floor(position);
    const fraction = position - index;
    return buffer[index] * (1 - fraction) + (buffer[index + 1] ?? 0) * fraction;
  };
  return { base, start, end, latency, frequencies, tone, reference: buffer, referenceRate: rate };
}

const darkPartials = [[1, .91, 2.65], [2, .15, 1.33], [3, .018, 2], [4, .021, 2]];
const brightPartials = [[1, .56, 2.4], [2, .095, 3], [3, .27, 2.8], [4, .17, 3.8], [5, .061, 4.1], [6, .039, 4.65]];

test('a quiet return to a ringing pitch can be detected with very weak upper partials', () => {
  const old = keyboard(60, .24, .09, darkPartials);
  const newStrike = keyboard(60, .81, .015, darkPartials);
  const settings = { startsAt: .1, end: 2, nextCue: true };
  assert.equal(collect(old, settings).length, 1);
  const events = collect((time) => old(time) + newStrike(time), settings);
  assert.equal(events.length, 2, JSON.stringify(events));
  assert.ok(Math.abs(events[1].midi - 60) < .24 && events[1].time < .98);
});

test('soft responses keep their register over a cue tail and a ringing previous note', () => {
  const midi = 64;
  const lingering = keyboard(60, .24, .048, darkPartials);
  const listen = (input) => {
    let cue;
    return collect((time) => {
      if (!cue) return lingering(time);
      const { tone } = cue;
      return lingering(time) + .12 * (.62 * tone(time - .029) + .21 * tone(time - .077) +
        .12 * tone(time - .164) + .05 * tone(time - .233)) + input(time - (cue.start + .18));
    }, {
      startsAt: .1, end: 1.38,
      room: { taps: [[.029, .12 * .62], [.077, .12 * .21], [.164, .12 * .12], [.233, .12 * .05]] },
      nextCue: (time, count) => {
        const start = time + .012;
        if (count !== 1) return { start };
        cue = renderCue(midi, start, 'wood', .025);
        return cue;
      },
    });
  };
  const ringingOnly = listen(() => 0);
  assert.equal(ringingOnly.length, 1, JSON.stringify(ringingOnly));
  const random = randomSource();
  const click = Float32Array.from({ length: Math.round(rate * .044) }, () => (random() - .5) * .035);
  const withClick = listen((time) => click[Math.floor((time - .015) * rate)] || 0);
  assert.equal(withClick.length, 1, JSON.stringify(withClick));
  const response = keyboard(midi, .015, .014, brightPartials);
  const events = listen(response);
  assert.equal(events.length, 2, JSON.stringify(events));
  assert.ok(Math.abs(events[1].midi - midi) < .25 && events[1].time < 1.17, JSON.stringify(events));
  for (const wrongMidi of [midi - 12, midi + 12]) {
    const octaveEvents = listen(keyboard(wrongMidi, .015, .027, brightPartials));
    assert.equal(octaveEvents.length, 2, JSON.stringify(octaveEvents));
    assert.ok(Math.abs(octaveEvents[1].midi - wrongMidi) < .3, JSON.stringify(octaveEvents));
  }
});

test('a later pitched attack can replace an unpitched onset', () => {
  const random = randomSource();
  const noise = Float32Array.from({ length: rate * 2 }, () => (random() - .5) * .0015);
  const events = collect((time) => (time < .51 ? 0 : noise[Math.round(time * rate)]) + piano(76, 1.12, .29, time));
  assert.ok(events.length && Math.abs(events[0].midi - 76) < .2);
});

test('a prominent third partial cannot take over a new note after loud playback', () => {
  let cue;
  const previous = keyboard(60, .22, .095, [[1, .7, 1.1], [2, .31, 1.25], [3, .22, 1.6], [4, .20, 1.7], [5, .061, 2.1]]);
  const response = keyboard(64, 0, .02, [[1, .35, 2.8], [2, .15, 3], [3, .67, 2.6], [4, .31, 3.8], [5, .061, 4.1], [6, .039, 4.65]]);
  let responseStart = Infinity;
  const events = collect((time) => {
    if (!cue) return previous(time);
    const room = cue.tone(time - .22) + .45 * cue.tone(time - .311) - .2115 * cue.tone(time - .393) + .117 * cue.tone(time - .483);
    return previous(time) + .07 * Math.tanh(.61 * room / .07) + response(time - responseStart);
  }, {
    startsAt: .1, end: 1.87,
    room: { taps: [[.22, .61], [.311, .61 * .45], [.393, -.61 * .2115], [.483, .61 * .117]], saturation: .07 },
    nextCue: (time, count) => {
      const start = time + .012;
      if (count !== 1) return { start };
      cue = renderCue(64, start, 'bell', .048);
      responseStart = cue.start + .37;
      return cue;
    },
  });
  assert.equal(events.length, 2, JSON.stringify(events));
  assert.ok(Math.abs(events[1].midi - 64) < .24 && events[1].time >= responseStart, JSON.stringify(events));
});

test('clipped speaker playback and delayed reflections never supply an answer', () => {
  const cue = renderCue(60, .16, 'wood', .025);
  const tone = (time) => .20 * cue.tone(time);
  for (const delay of [.026, .18]) {
    const echo = (time) => .05 * Math.tanh((.81 * tone(time - delay) + .20 * tone(time - delay - .059) +
      .11 * tone(time - delay - .148) + .05 * tone(time - delay - .237)) / .05);
    const room = { taps: [[delay, .162], [delay + .059, .040], [delay + .148, .022], [delay + .237, .010]], saturation: .05 };
    const echoOnly = collect(echo, { cue, end: 1.6, room });
    assert.equal(echoOnly.length, 0, `Delay ${delay}, echo only: ${JSON.stringify(echoOnly)}`);
    const random = randomSource(162);
    const noise = Float32Array.from({ length: rate * 2 }, () => (random() - .5) * .038);
    const clickStart = cue.start + delay + .10;
    const withClick = (time) => {
      const age = time - clickStart;
      return echo(time) + (age >= 0 && age < .05 ? noise[Math.floor(age * rate)] : 0);
    };
    const clickEvents = collect(withClick, { cue, end: 1.6, room });
    assert.equal(clickEvents.length, 0, `Delay ${delay}, echo and click: ${JSON.stringify(clickEvents)}`);
    for (const midi of [60, 48, 62, 72]) {
      const start = cue.start + delay + .115;
      const events = collect((time) => echo(time) + piano(midi, start, .045, time), { cue, end: 1.6, room });
      assert.ok(events.length && Math.abs(events[0].midi - midi) < .42, `MIDI ${midi}, delay ${delay}: ${JSON.stringify(events)}`);
      assert.ok(events[0].time >= start && events[0].time - start < .22, `MIDI ${midi}, delay ${delay}: recognised outside the response window`);
    }
  }
});

test('E4 and H4 reference tones are pure harmonics with no ring-modulator sidebands at F4 or C5', () => {
  for (const [midi, neighbor] of [[64, 65], [71, 72]]) {
    const base = midiToHz(midi);
    const samples = renderReference(base, SOUND.felt, rate);
    const start = Math.round(.15 * rate);
    const len = Math.round(.5 * rate); // 500 ms window (2 Hz resolution) cleanly resolves semitones
    const goertzel = (hz) => {
      const w = 2 * Math.PI * hz / rate, c = 2 * Math.cos(w);
      let q1 = 0, q2 = 0;
      for (let i = 0; i < len; i++) {
        const win = .5 - .5 * Math.cos(2 * Math.PI * i / (len - 1));
        const q0 = c * q1 - q2 + samples[start + i] * win;
        q2 = q1; q1 = q0;
      }
      return 4 * Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - c * q1 * q2)) / len;
    };
    const fund = goertzel(base);
    const side = goertzel(midiToHz(neighbor));
    assert.ok(fund > .15, `MIDI ${midi} fundamental too weak: ${fund}`);
    assert.ok(side < fund * .01, `MIDI ${midi} leaks ${side} into neighbor MIDI ${neighbor} (fund ${fund})`);
  }
});

test('rapid minor-second cue transitions E4 -> F4 and H4 -> C5 never self-trigger over room reverb', () => {
  for (const [firstMidi, secondMidi] of [[64, 65], [71, 72]]) {
    const cues = [renderCue(firstMidi, .14, 'felt', .015)];
    const cancelledAt = [Infinity];
    const events = collect((time) => {
      let room = 0;
      for (const [delay, gain] of [[.015, .42], [.06, .22], [.14, -.12], [.28, .08], [.45, .04]]) {
        const emitted = time - delay;
        for (const [idx, c] of cues.entries()) {
          if (emitted < c.start || emitted >= c.end) continue;
          const vg = Math.exp(-Math.max(0, emitted - cancelledAt[idx]) / .007);
          room += gain * vg * c.tone(emitted);
        }
      }
      return room + (time >= .32 && time < .67 ? piano(firstMidi, .32, .06, time) : 0);
    }, {
      cue: cues[0],
      end: 2.5,
      room: { taps: [[.015, .42], [.06, .22], [.14, -.12], [.28, .08], [.45, .04]] },
      nextCue: (time, count) => {
        if (count !== 1) return { start: time + .012 };
        cancelledAt[0] = time;
        const next = renderCue(secondMidi, time + .012, 'felt', .015);
        cues.push(next);
        cancelledAt.push(Infinity);
        return next;
      },
    });
    assert.equal(events.length, 1, `${firstMidi}->${secondMidi}: ${JSON.stringify(events)}`);
    assert.ok(Math.abs(events[0].midi - firstMidi) < .3);
  }
});

test('a ringing three-string beating piano G4 does not false-trigger during cue E4 and allows a softer E4', () => {
  const threeString = (midi, start, volume) => {
    const f0 = midiToHz(midi);
    const partials = [[1, .6, .72], [2, .36, .95], [3, .19, 1.3], [4, .17, 1.8], [5, .09, 2.2]];
    return (time) => {
      const age = time - start;
      if (age <= 0) return 0;
      let val = 0;
      for (const [m, amp, decay] of partials) {
        const f = f0 * m * Math.sqrt(1 + .000052 * m * m);
        val += amp * Math.exp(-age * decay) * (.38 * wave(f, age) + .34 * wave(f + 1.2 * m, age) + .28 * wave(f - .9 * m, age));
      }
      return volume * Math.min(1, age / .008) * val;
    };
  };
  const runCase = (playE4) => {
    const cues = [renderCue(67, .14, 'felt', .015)];
    const cancelledAt = [Infinity];
    const g4 = threeString(67, .32, .24);
    const e4 = playE4 ? threeString(64, 1.25, .045) : () => 0;
    return collect((time) => {
      let room = 0;
      for (const [delay, gain] of [[.027, .41], [.081, .15], [.17, -.06]]) {
        const emitted = time - delay;
        for (const [idx, c] of cues.entries()) {
          if (emitted < c.start || emitted >= c.end) continue;
          const vg = Math.exp(-Math.max(0, emitted - cancelledAt[idx]) / .007);
          room += gain * vg * c.tone(emitted);
        }
      }
      return room + g4(time) + e4(time);
    }, {
      cue: cues[0],
      end: playE4 ? 2.5 : 3.8,
      room: rooms.laptop,
      nextCue: (time, count) => {
        if (count !== 1) return { start: time + .012 };
        cancelledAt[0] = time;
        const next = renderCue(64, time + .012, 'felt', .015);
        cues.push(next);
        cancelledAt.push(Infinity);
        return next;
      },
    });
  };
  const silent = runCase(false);
  assert.equal(silent.length, 1, `Ringing G4 false-triggered: ${JSON.stringify(silent)}`);
  const withE4 = runCase(true);
  assert.equal(withE4.length, 2, `Soft E4 over ringing G4: ${JSON.stringify(withE4)}`);
  assert.ok(Math.abs(withE4[1].midi - 64) < .35 && withE4[1].time - 1.25 < .28);
});

test('a ringing piano A3 with ambient mains hum does not trigger false attempts', () => {
  const cues = [renderCue(57, .14, 'felt', .015)];
  const cancelledAt = [Infinity];
  const a3 = beatingPiano(57, .32, .22, 1.1);
  const events = collect((time) => {
    let room = 0;
    for (const [delay, gain] of [[.027, .41], [.081, .15], [.17, -.06]]) {
      const emitted = time - delay;
      for (const [idx, c] of cues.entries()) {
        if (emitted < c.start || emitted >= c.end) continue;
        const vg = Math.exp(-Math.max(0, emitted - cancelledAt[idx]) / .007);
        room += gain * vg * c.tone(emitted);
      }
    }
    const hum = .0015 * (wave(50, time) + .7 * wave(100, time) + .4 * wave(150, time) + .3 * wave(220, time));
    return room + a3(time) + hum;
  }, {
    cue: cues[0],
    end: 3.8,
    room: rooms.laptop,
    nextCue: (time, count) => {
      if (count !== 1) return { start: time + .012 };
      cancelledAt[0] = time;
      const next = renderCue(60, time + .012, 'felt', .015);
      cues.push(next);
      cancelledAt.push(Infinity);
      return next;
    },
  });
  assert.equal(events.length, 1, `Ringing A3 + hum false-triggered: ${JSON.stringify(events)}`);
  assert.ok(Math.abs(events[0].midi - 57) < .35);
});

test('partitioned echo prediction matches causal convolution across incomplete blocks', () => {
  const random = randomSource();
  const reference = Float32Array.from({ length: 4200 }, () => random() - .5);
  const impulse = new Float32Array(910);
  impulse[27] = .57;
  impulse[259] = -.16;
  impulse[729] = .12;
  const filter = new RoomFilter(impulse);
  const prediction = new Float32Array(1024);
  for (const end of [773, 991, 1024, 1178, 1319, 1640, 3011, 3590, 4000]) {
    filter.predict(reference.subarray(Math.max(0, end - 2200), end), end, prediction);
    for (let i = 0; i < prediction.length; i++) {
      const source = end - prediction.length + i;
      const expected = .57 * (reference[source - 27] ?? 0) - .16 * (reference[source - 259] ?? 0) + .12 * (reference[source - 729] ?? 0);
      assert.ok(Math.abs(prediction[i] - expected) < 1e-6, 'sample ' + source);
    }
  }
});

test('room calibration separates nonlinear speaker distortion without Farina pre-echoes', () => {
  const chirp = renderCalibration(rate);
  const length = Math.round(.95 * rate);
  const delaySamples = Math.round(.05 * rate);
  const reference = new Float32Array(length);
  for (let i = 0; i < chirp.length && delaySamples + i < length; i++) reference[delaySamples + i] = chirp[i];

  const simulateRoom = (taps, { saturation = 0, asymmetric = false } = {}) => {
    const microphone = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      let sum = 0;
      for (const [delay, gain] of taps) {
        const idx = i - Math.round(delay * rate);
        if (idx >= 0) sum += gain * reference[idx];
      }
      if (saturation) sum = saturation * Math.tanh(sum / saturation);
      if (asymmetric) sum += 4 * sum * sum;
      microphone[i] = sum;
    }
    return measureRoomResponse(microphone, reference, rate);
  };

  const linearRoom = simulateRoom(rooms.laptop.taps);
  assert.equal(linearRoom.mode, 'speaker');
  assert.equal(linearRoom.compressionObserved, false);
  assert.equal(linearRoom.nlWidth, Infinity);
  assert.equal(linearRoom.nlSkew, 0);

  const nonlinearRoom = simulateRoom(rooms.asymmetric.taps, { saturation: .075, asymmetric: true });
  assert.equal(nonlinearRoom.mode, 'speaker');
  assert.equal(nonlinearRoom.compressionObserved, true);
  assert.ok(nonlinearRoom.nlWidth > .055 && nonlinearRoom.nlWidth < .095, `nlWidth=${nonlinearRoom.nlWidth}`);
  assert.ok(nonlinearRoom.nlSkew > 2.5 && nonlinearRoom.nlSkew < 5.0, `nlSkew=${nonlinearRoom.nlSkew}`);

  // Impulse probe: no Farina distortion pre-echoes well before direct arrival, and tap ratios stay consistent.
  const probeRef = new Float32Array(12000);
  probeRef[4000] = 1;
  const probeOut = new Float32Array(8000);
  nonlinearRoom.filter.predict(probeRef, 9000, probeOut);
  const directIdx = Math.round(rooms.asymmetric.taps[0][0] * rate);
  let prePeak = 0;
  for (let k = 100; k < directIdx - Math.round(.01 * rate); k++) prePeak = Math.max(prePeak, Math.abs(probeOut[k]));
  assert.ok(prePeak < .01, `Unexpected Farina pre-echo peak ${prePeak}`);

  const ratios = rooms.asymmetric.taps.map(([delay, gain]) => {
    const center = Math.round(delay * rate);
    let peak = 0;
    for (let k = center - 3; k <= center + 3; k++) {
      if (Math.abs(probeOut[k]) > Math.abs(peak)) peak = probeOut[k];
    }
    return peak / gain;
  });
  const minRatio = Math.min(...ratios);
  const maxRatio = Math.max(...ratios);
  assert.ok(minRatio > .45 && maxRatio - minRatio < .04, `Inconsistent tap ratios ${JSON.stringify(ratios)}`);
});

test('pure cue tone has minimal upper partials and an ultrasonic pilot separable from broadband clicks', () => {
  const fs = 48000;
  const base = midiToHz(64); // E4
  const pilot = { freq: PILOT_CANDIDATES[0], amp: PILOT_AMPS[0] };
  const samples = renderReference(base, SOUND.pure, fs, .32, .045, pilot);
  const mid = Math.round(.10 * fs);
  const len = Math.round(.14 * fs);
  const goertzel = (buf, offset, n, hz) => {
    const c = 2 * Math.cos(2 * Math.PI * hz / fs);
    let q1 = 0, q2 = 0;
    for (let i = 0; i < n; i++) {
      const w = .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1));
      const q0 = c * q1 - q2 + buf[offset + i] * w;
      q2 = q1; q1 = q0;
    }
    return 4 * Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - c * q1 * q2)) / n;
  };
  const h1 = goertzel(samples, mid, len, base);
  const h3 = goertzel(samples, mid, len, base * 3);
  const h4 = goertzel(samples, mid, len, base * 4);
  assert.ok(h1 > .45, `Pure cue fundamental too weak: ${h1}`);
  assert.ok((h3 + h4) < h1 * .01, `Pure cue upper partials too high: h3=${h3}, h4=${h4}`);

  const bands = measurePilotBands(samples.subarray(mid, mid + 1024), fs);
  assert.ok(bands && bands.c0.mag > .008, `Pilot missing: ${JSON.stringify(bands)}`);
  assert.ok(bands.c0.mag / Math.max(bands.c0.guard, 1e-7) > 20, `Pilot SNR too low: ${JSON.stringify(bands)}`);
  assert.ok(PILOT_CANDIDATES[0] >= 20000 && PILOT_CANDIDATES[1] >= 19500, `Pilot must be ultrasonic: ${JSON.stringify(PILOT_CANDIDATES)}`);

  // Broadband click noise hits pilot and guard bands equally (ratio near 1, never a false pilot).
  const rng = randomSource(99);
  const click = Float32Array.from({ length: 1024 }, () => (rng() - .5) * .35);
  const clickBands = measurePilotBands(click, fs);
  assert.ok(clickBands.c0.mag / Math.max(clickBands.c0.guard, 1e-7) < 2.2, `Click spoofed pilot: ${JSON.stringify(clickBands)}`);
});

test('3-anchor calibration detects headphones, delayed speakers, distortion, and ultrasonic pilot fallback', () => {
  const fs = 48000;
  const stride = 4;
  const aRate = fs / stride;
  const gain = .32;
  const probe48 = renderAnchorCalibration(fs, SOUND.pure, true);
  const totalSec = 1.56;
  const total48 = Math.ceil(totalSec * fs);

  const runCal = ({ taps = [], saturation = 0, asymmetric = false, pilot0Gain = 1, pilot1Gain = 1, psuWhine = 0 }) => {
    const rng = randomSource(7);
    const mic12 = new Float32Array(Math.ceil(totalSec * aRate));
    const raw48 = new Float32Array(total48);
    for (let i = 0; i < total48; i++) {
      let s = 0;
      for (const [d, g] of taps) {
        const j = i - Math.round(d * fs);
        if (j >= 0 && j < probe48.length) s += g * gain * probe48[j];
      }
      if (saturation) s = saturation * Math.tanh(s / saturation);
      if (asymmetric) s += 3.2 * s * s;
      const t = i / fs;
      // Optional 15.2 kHz rolloff / interference simulation on raw ultrasonic path.
      const p0Tone = pilot0Gain !== 1 ? (pilot0Gain - 1) * (taps[0] ? taps[0][1] * gain : 0) * (
        (() => {
          const j = i - Math.round((taps[0]?.[0] || 0) * fs);
          if (j < 0 || j >= probe48.length) return 0;
          const p = ANCHOR_PROBES.find((pr) => j / fs >= pr.start && j / fs <= pr.end && pr.pilotIndex === 0);
          return p ? PILOT_AMPS[0] * Math.sin(2 * Math.PI * PILOT_CANDIDATES[0] * (j / fs - p.start)) : 0;
        })()
      ) : 0;
      raw48[i] = s + p0Tone + (psuWhine ? psuWhine * Math.sin(2 * Math.PI * PILOT_CANDIDATES[0] * t) : 0) + (rng() - .5) * .0002;
    }
    for (let k = 0; k < mic12.length; k++) {
      let sum = 0;
      for (let m = 0; m < stride; m++) sum += raw48[k * stride + m] || 0;
      mic12[k] = sum / stride;
    }
    const pilotFrames = [];
    const hop48 = Math.round(ANALYSIS_INTERVAL * fs);
    for (let end = 1024; end < total48; end += hop48) {
      const bands = measurePilotBands(raw48.subarray(end - 1024, end), fs);
      if (pilot0Gain === 0 && bands) bands.c0.mag = bands.c0.guard * .9;
      if (pilot1Gain === 0 && bands) bands.c1.mag = bands.c1.guard * .9;
      pilotFrames.push({ tRel: end / fs, c0: bands.c0, c1: bands.c1 });
    }
    return measureAnchorProfile(mic12, aRate, gain, pilotFrames, ANCHOR_PROBES, 0);
  };

  const hp = runCal({ taps: [] });
  assert.equal(hp.mode, 'headphones');
  assert.equal(hp.pilot, null);

  const delayed = runCal({ taps: [[.18, .42], [.24, .16], [.32, .07]] });
  assert.equal(delayed.mode, 'speaker');
  assert.ok(delayed.delay > .14 && delayed.delay < .22, `Expected ~180 ms delay, got ${delayed.delay}`);
  assert.ok(delayed.tailSec >= .10 && delayed.tailSec <= .45, `Tail ${delayed.tailSec}`);
  assert.equal(delayed.pilot?.freq, PILOT_CANDIDATES[0]);
  assert.ok(delayed.anchors.every((a) => a.upperRatio < .08), `Expected low upperRatio: ${JSON.stringify(delayed.anchors)}`);

  // When 20.2 kHz is attenuated/jammed and speaker distorts nonlinearly, calibration falls back to 19.6 kHz and captures distortion.
  const distorting = runCal({
    taps: [[.045, .55], [.105, .20], [.185, .08]],
    saturation: .045, asymmetric: true, pilot0Gain: 0, psuWhine: .004,
  });
  assert.equal(distorting.mode, 'speaker');
  assert.equal(distorting.pilot?.freq, PILOT_CANDIDATES[1]);
  assert.ok(distorting.anchors.some((a) => a.h2Ratio > .08 || a.upperRatio > .04),
    `Expected measured speaker distortion: ${JSON.stringify(distorting.anchors)}`);
});

test('speaker guard with pure cue + pilot blocks delayed distorting echo and catches early, wrong, and sustained piano notes', () => {
  const fs = 48000;
  const stride = 4;
  const aRate = fs / stride;
  const gain = .35;
  const taps = [[.16, .48], [.22, .19], [.31, .08], [.41, .03]];
  const distort = (x) => {
    const s = .055 * Math.tanh(x / .055);
    return s + 2.5 * s * s;
  };

  const makeCalibratedTracker = (strictEcho = false) => {
    const tracker = new PitchTracker(aRate);
    tracker.configure({ echoCanceller: false, speakerGuard: true, pilotSignal: true });
    const probe48 = renderAnchorCalibration(fs, SOUND.pure, true);
    const totalSec = 1.56;
    const total48 = Math.ceil(totalSec * fs);
    const raw48 = new Float32Array(total48);
    const mic12 = new Float32Array(Math.ceil(totalSec * aRate));
    for (let i = 0; i < total48; i++) {
      let s = 0;
      for (const [d, g] of taps) {
        const j = i - Math.round(d * fs);
        if (j >= 0 && j < probe48.length) s += g * gain * probe48[j];
      }
      raw48[i] = distort(s);
    }
    for (let k = 0; k < mic12.length; k++) {
      let sum = 0;
      for (let m = 0; m < stride; m++) sum += raw48[k * stride + m] || 0;
      mic12[k] = sum / stride;
    }
    const pilotFrames = [];
    const hop48 = Math.round(ANALYSIS_INTERVAL * fs);
    for (let end = 1024; end < total48; end += hop48) {
      const b = measurePilotBands(raw48.subarray(end - 1024, end), fs);
      pilotFrames.push({ tRel: end / fs, c0: b.c0, c1: b.c1 });
    }
    tracker.speakerProfile = measureAnchorProfile(mic12, aRate, gain, pilotFrames, ANCHOR_PROBES, 0);
    assert.equal(tracker.speakerProfile.mode, 'speaker');
    assert.equal(tracker.speakerProfile.pilot?.freq, PILOT_CANDIDATES[0]);
    return { tracker, strictEcho };
  };

  const simulateCue = ({ cueMidi, secondMidi, strictEcho = false, listenGapMs = 220, playerFn = () => 0, preRingFn = () => 0, previousMidi = null, duration = 1.75 }) => {
    const { tracker } = makeCalibratedTracker(strictEcho);
    const cueStart = .12;
    const cueDur = secondMidi ? .2 : .32;
    const secondBase = secondMidi ? midiToHz(secondMidi) : null;
    const cue48 = renderReference(midiToHz(cueMidi), SOUND.pure, fs, cueDur, .045, { freq: PILOT_CANDIDATES[0], amp: PILOT_AMPS[0] }, secondBase);
    const total48 = Math.ceil(duration * fs);
    const raw48 = new Float32Array(total48);
    const mic12 = new Float32Array(Math.ceil(duration * aRate));
    for (let i = 0; i < total48; i++) {
      const t = i / fs;
      let spk = 0;
      for (const [d, g] of taps) {
        const j = i - Math.round((cueStart + d) * fs);
        if (j >= 0 && j < cue48.length) spk += g * gain * cue48[j];
      }
      raw48[i] = distort(spk) + preRingFn(t) + playerFn(t);
    }
    for (let k = 0; k < mic12.length; k++) {
      let sum = 0;
      for (let m = 0; m < stride; m++) sum += raw48[k * stride + m] || 0;
      mic12[k] = sum / stride;
    }
    const hop12 = Math.round(ANALYSIS_INTERVAL * aRate);
    const frame12 = new Float32Array(CAPTURE_SIZE);
    const events = [];
    let cued = false;
    for (let end12 = FRAME_SIZE; end12 < mic12.length; end12 += hop12) {
      const time = end12 / aRate;
      const start12 = Math.max(0, end12 - CAPTURE_SIZE);
      frame12.fill(0);
      frame12.set(mic12.subarray(start12, end12), CAPTURE_SIZE - (end12 - start12));
      if (!cued && time >= cueStart) {
        if (previousMidi !== null) tracker.commit(previousMidi);
        tracker.cue({
          start: cueStart, end: cueStart + cue48.length / fs, base: midiToHz(cueMidi), secondBase,
          frequencies: [midiToHz(cueMidi)], latency: .02, referenceGain: gain,
          strictEcho, listenGapMs, echoCanceller: false, pureCue: true,
        });
        cued = true;
      }
      const end48 = Math.min(total48, end12 * stride);
      const pilot = end48 >= 1024 ? measurePilotBands(raw48.subarray(end48 - 1024, end48), fs) : null;
      const obs = tracker.process(frame12, time, null, null, pilot);
      if (cued && obs.midi !== undefined && obs.stableFor >= (Math.abs(obs.midi - cueMidi) < .42 ? .06 : .11)) {
        events.push({ time, midi: obs.midi });
        break;
      }
    }
    return events;
  };

  // 1. Silence with heavy speaker distortion + 160 ms unexpected latency + reverb -> NEVER self-triggers!
  assert.deepEqual(simulateCue({ cueMidi: 64, strictEcho: false }), []);
  assert.deepEqual(simulateCue({ cueMidi: 64, strictEcho: true, listenGapMs: 80 }), []);
  for (const [cueMidi, secondMidi] of [[60,62], [64,65], [67,60], [48,60]]) {
    assert.deepEqual(simulateCue({cueMidi, secondMidi}), [], 'Pair echo: ' + cueMidi + ' to ' + secondMidi);
  }
  const earlyPair = simulateCue({cueMidi:60, secondMidi:62, playerFn:t => piano(60,.605,.085,t)});
  assert.ok(earlyPair.length === 1 && Math.round(earlyPair[0].midi) === 60 &&
    earlyPair[0].time > .605 && earlyPair[0].time < .865, JSON.stringify(earlyPair));
  const shared = {cueMidi:60, secondMidi:62, previousMidi:60, preRingFn:t => piano(60,0,.085,t)};
  assert.deepEqual(simulateCue(shared), [], 'A carried-over note cannot open the next pair');
  const repeated = simulateCue({...shared, playerFn:t => piano(60,.64,.11,t)});
  assert.ok(repeated.length === 1 && Math.round(repeated[0].midi) === 60 && repeated[0].time > .64,
    'Shared note must be re-attacked: ' + JSON.stringify(repeated));

  // 2. Player strikes the RIGHT piano note EARLY (during cue + pilot!) -> recovered cleanly without a second strike!
  const earlyRight = simulateCue({ cueMidi: 64, strictEcho: false, playerFn: (t) => piano(64, .34, .075, t) });
  assert.ok(earlyRight.length === 1 && Math.abs(earlyRight[0].midi - 64) < .30 && earlyRight[0].time >= .34 && earlyRight[0].time < 1.50,
    `Early unison piano missed: ${JSON.stringify(earlyRight)}`);

  for (const start of [.34,.94]) {
    const short = simulateCue({cueMidi:64,playerFn:t=>piano(64,start,.075,t)*Math.exp(-Math.max(0,t-start-.18)*40)});
    assert.ok(short.length===1 && short[0].time>start && short[0].time<start+.35 && Math.abs(short[0].midi-64)<.3,
      'short e at '+start+' '+JSON.stringify(short));
  }
  // 3. Player strikes a WRONG piano note DURING loud cue -> recognized cleanly!
  const earlyWrong = simulateCue({ cueMidi: 64, strictEcho: false, playerFn: (t) => piano(65, .30, .07, t) });
  assert.ok(earlyWrong.length === 1 && Math.abs(earlyWrong[0].midi - 65) < .35 && earlyWrong[0].time >= .30,
    `Early wrong piano missed: ${JSON.stringify(earlyWrong)}`);

  // 4. Ringing previous piano C4 while cue plays pure G4 (shared harmonics 3*C4 = 2*G4): no false trigger on cue alone, real G4 recognized!
  const fifthSilent = simulateCue({ cueMidi: 67, previousMidi: 60, preRingFn: (t) => piano(60, .01, .16, t) });
  assert.deepEqual(fifthSilent, [], `Ringing fifth C4 false-triggered G4 cue: ${JSON.stringify(fifthSilent)}`);
  const fifthPlayed = simulateCue({ cueMidi: 67, previousMidi: 60, preRingFn: (t) => piano(60, .01, .16, t), playerFn: (t) => piano(67, .42, .08, t) });
  assert.ok(fifthPlayed.length === 1 && Math.abs(fifthPlayed[0].midi - 67) < .32 && fifthPlayed[0].time >= .42,
    `Real G4 over ringing C4 missed: ${JSON.stringify(fifthPlayed)}`);

  // 5. Half-duplex (strictEcho: true): player strikes right piano note EARLY before gate opens and holds it -> recovered once echo ends!
  const sustainedEarly = simulateCue({
    cueMidi: 64, strictEcho: true, listenGapMs: 260,
    playerFn: (t) => piano(64, .36, .08, t),
    duration: 2.1,
  });
  assert.ok(sustainedEarly.length === 1 && Math.abs(sustainedEarly[0].midi - 64) < .30 && sustainedEarly[0].time >= .68,
    `Early sustained piano in half-duplex was swallowed: ${JSON.stringify(sustainedEarly)}`);

  // 6. Volume-invariant protection: user calibrates at low/moderate volume then cranks volume up to 100%
  // with heavy nonlinear speaker distortion (120%+ upper harmonics + cabinet H2 resonance) -> ZERO self-triggers!
  const simulateCrankedVolume = ({ cueMidi, playerFn = () => 0 }) => {
    const { tracker } = makeCalibratedTracker(false);
    const cueStart = .16, cueDur = .32;
    const cue48 = renderReference(midiToHz(cueMidi), SOUND.pure, fs, cueDur, .045, { freq: PILOT_CANDIDATES[0], amp: PILOT_AMPS[0] });
    const n48 = Math.round(1.9 * fs);
    const raw48 = new Float32Array(n48);
    let seed = (9911 + cueMidi) >>> 0;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    for (let i = 0; i < n48; i++) {
      const t = i / fs;
      // 3x louder speaker drive + severe asymmetric hard-clipping distortion (>100% H2/H3/H4) + short Android tail
      const idx = i - Math.round((cueStart + .062) * fs);
      const rawDry = idx >= 0 && idx < cue48.length ? cue48[idx] * 0.42 : 0;
      const distorted = rawDry === 0 ? 0 : (Math.tanh(rawDry * 16) * 0.065 + 0.028 * Math.tanh(rawDry * 24) ** 2);
      const tailIdx = i - Math.round((cueStart + .085) * fs);
      const tail = tailIdx >= 0 && tailIdx < cue48.length ? cue48[tailIdx] * 0.015 : 0;
      raw48[i] = distorted + tail + playerFn(t) + (rng() - .5) * .00025;
    }
    const mic12 = new Float32Array(Math.floor(n48 / stride));
    for (let k = 0; k < mic12.length; k++) {
      let sum = 0;
      for (let m = 0; m < stride; m++) sum += raw48[k * stride + m];
      mic12[k] = sum / stride;
    }
    const hop12 = Math.round(ANALYSIS_INTERVAL * aRate);
    let cued = false;
    const answers = [];
    for (let end = CAPTURE_SIZE; end <= mic12.length; end += hop12) {
      const time = end / aRate;
      if (!cued && time >= cueStart) {
        cued = true;
        tracker.cue({
          start: cueStart, end: cueStart + cueDur, frequencies: [midiToHz(cueMidi)], latency: .03,
          base: midiToHz(cueMidi), reference: null, referenceRate: aRate, referenceGain: .52,
          strictEcho: false, listenGapMs: 220, echoCanceller: false, pureCue: true,
        });
      }
      const end48 = end * 4;
      const pilot = end48 >= 1024 ? measurePilotBands(raw48.subarray(end48 - 1024, end48), fs) : null;
      const obs = tracker.process(mic12.subarray(end - CAPTURE_SIZE, end), time, null, null, pilot);
      if (obs.midi !== undefined && obs.stableFor >= .06) {
        answers.push({ time, midi: obs.midi });
        tracker.commit(obs.midi);
      }
    }
    return answers;
  };
  assert.deepEqual(simulateCrankedVolume({ cueMidi: 52 }), [], 'Cranked-volume E3 self-triggered!');
  assert.deepEqual(simulateCrankedVolume({ cueMidi: 62 }), [], 'Cranked-volume D4 resonance self-triggered!');
  const crankedEarly = simulateCrankedVolume({ cueMidi: 62, playerFn: (t) => piano(62, .28, .08, t) });
  assert.ok(crankedEarly.length === 1 && Math.abs(crankedEarly[0].midi - 62) < .30 && crankedEarly[0].time >= .28,
    `Cranked-volume early piano missed: ${JSON.stringify(crankedEarly)}`);
});

test('Octave-independent mode accepts any octave except repeating the same octave on octave intervals', () => {
  // 1. Direct checkAnswer rules
  assert.equal(checkAnswer(60, 48, 42, { octaveIndependent: true }), 'correct');
  assert.equal(checkAnswer(60, 36, 42, { octaveIndependent: true }), 'correct');
  assert.equal(checkAnswer(60, 72, 42, { octaveIndependent: true }), 'correct');
  assert.equal(checkAnswer(60, 84, 42, { octaveIndependent: true }), 'correct');
  assert.equal(checkAnswer(60, 49, 42, { octaveIndependent: true }), 'wrong');
  assert.equal(checkAnswer(60, 48.46, 42, { octaveIndependent: true }), 'uncertain');
  // Octave task forbids repeating the exact octave just played (octaveAvoidMidi)
  assert.equal(checkAnswer(72, 48, 42, { octaveIndependent: true, octaveAvoidMidi: 48 }), 'wrong');
  assert.equal(checkAnswer(72, 36, 42, { octaveIndependent: true, octaveAvoidMidi: 48 }), 'correct');
  assert.equal(checkAnswer(72, 60, 42, { octaveIndependent: true, octaveAvoidMidi: 48 }), 'correct');
  assert.equal(checkAnswer(72, 72, 42, { octaveIndependent: true, octaveAvoidMidi: 48 }), 'correct');

  // 2. End-to-end Training on Stage 13 (Octave stage) + profile round-trip
  const p = createProfile();
  p.stage = 13;
  p.preferences.octaveIndependent = true;
  const restored = parseProfile(JSON.stringify(p));
  assert.equal(restored.preferences.octaveIndependent, true);

  const game = new Training(restored, randomSource(7));
  // First task has no interval: answer two octaves below (e.g. contrabass/cello register)
  const firstMidi = game.current.note.midi;
  assert.equal(game.submit(firstMidi - 24, .12, .5), 'correct');
  assert.equal(game.lastPlayedMidi, firstMidi - 24);

  // Force an octave task directly to verify same-octave rejection and different-octave acceptance
  let sawOctaveTask = false;
  for (let step = 0; step < 60 && !sawOctaveTask; step++) {
    if (game.review) game.nextRound();
    const task = game.current;
    const isOctave = Boolean(task.interval && Math.abs(task.note.midi - task.interval.from.midi) === 12);
    if (isOctave) {
      sawOctaveTask = true;
      const anchor = game.lastPlayedMidi;
      // Repeating the exact octave we just played MUST be rejected as wrong
      assert.equal(game.submit(anchor, .15, .5), 'wrong');
      // Playing a wrong pitch class must NOT overwrite lastPlayedMidi
      assert.equal(game.submit(anchor + 1, .15, .5), 'wrong');
      assert.equal(game.lastPlayedMidi, anchor);
      // Repeating anchor is STILL wrong after another wrong attempt
      assert.equal(game.submit(anchor, .15, .5), 'wrong');
      // Playing a different octave of the same pitch class MUST succeed
      const otherOctave = anchor >= 48 ? anchor - 12 : anchor + 12;
      assert.equal(game.submit(otherOctave, .15, .5), 'correct');
      assert.equal(game.lastPlayedMidi, otherOctave);
    } else {
      // Answer in a shifted octave (-12 or -24) for non-octave intervals
      const shifted = task.note.midi - 12;
      assert.equal(game.submit(shifted, .12, .5), 'correct');
      assert.equal(game.lastPlayedMidi, shifted);
    }
  }
  assert.ok(sawOctaveTask, 'Expected to encounter an octave interval task in Stage 13');
});

test('later intervals give ten rounds each without changing any lesson evidence or the interrupted task', () => {
  for (const [mode, keys, regular] of [
    ['diatonic', ['7:12', '3:6'], '1:2'],
    ['chromatic', ['6', '16'], '2'],
  ]) {
    const profile = createProfile();
    profile.mode = mode;
    const game = new Training(profile, randomSource(3));
    game.submitKey(game.current.note.midi, .4);
    game.submitKey(game.current.note.midi, .4);
    const previous = game.current, history = [...game.history], previousTone = game.lastPlayedMidi;
    const expected = () => {
      const { points, rounds, boosts, ...state } = game.state;
      return JSON.stringify(state);
    };
    const saved = expected(), progress = overallProgress(profile);
    for (const key of keys) assert.equal(toggleIntervalBoost(profile, key), true);
    game.syncBoosts();
    assert.equal(overallProgress(profile), progress);
    const reloaded = new Training(parseProfile(JSON.stringify(profile)));
    assert.equal(reloaded.preview.key, keys[0]);
    assert.equal(toggleIntervalBoost(profile, regular), true);
    for (let r = 0; r < BOOST_ROUNDS * keys.length; r++) {
      const key = keys[r % 2];
      assert.equal(game.preview.key, key);
      const directions = new Set();
      const events = playRound(game, () => r % 2 === 0, task => {
        assert.ok(game.playableStage.contains(task.note));
        if (task.interval?.keys.intervals === key) directions.add(task.interval.direction);
        if (r % 2 === 0) assert.equal(game.submitKey(task.note.midi + 1, .2), 'wrong');
      });
      assert.equal(directions.size, 2);
      assert.equal(events.length, 0);
      assert.equal(expected(), saved);
      assert.equal(game.state.boosts[regular], BOOST_ROUNDS);
    }
    assert.equal(game.preview, null);
    assert.equal(game.current, previous);
    assert.equal(game.lastPlayedMidi, previousTone);
    assert.deepEqual([...game.history], history);
    assert.equal(activeBoostKeys(profile).length, 1);
    assert.ok(profile.points > 100);
    clearIntervalBoosts(profile);
    assert.equal(overallProgress(profile), progress);
    assert.equal(game.submitKey(previous.note.midi, .4), 'correct');
    assert.notEqual(expected(), saved);
  }
});

test('all later intervals are playable within range and can be cancelled mid-round', () => {
  for (const mode of ['diatonic', 'chromatic']) {
    const p = createProfile();
    p.mode = mode;
    const game = new Training(p, randomSource(42));
    const start = game.current;
    const all = (mode === 'diatonic' ? STAGES : CHROMATIC_STAGES).at(-1);
    const keys = new Set(all.edges.map(e => e.keys.intervals));
    for (const key of keys) {
      if (game.stage.pool.includes(key + ':up')) continue;
      assert.equal(toggleIntervalBoost(p, key), true);
      game.syncBoosts();
      assert.equal(game.preview.key, key);
      playRound(game, () => false, task => {
        assert.ok(game.playableStage.contains(task.note));
        assert.ok(!task.interval || game.playableStage.goalPositions.has(task.interval.position) ||
          game.playableStage.edges.some(e => e.position === task.interval.position));
      });
      game.submitKey(game.current.note.midi, .4);
      assert.equal(toggleIntervalBoost(p, key), false);
      game.syncBoosts();
      assert.equal(game.current, start);
    }
    p.range = {low: 60, high: 65};
    assert.equal(toggleIntervalBoost(p, mode === 'diatonic' ? '7:12' : '12'), false);
    assert.equal(toggleIntervalBoost(p, mode === 'diatonic' ? '2:4' : '4'), true);
    game.syncBoosts();
    playRound(game, () => false, task => assert.ok(task.note.midi >= 60 && task.note.midi <= 65));
  }
});

test('Interval Focus-Boost raises frequency for 10 rounds without corrupting stats or stage advancement', () => {
  const p = createProfile();
  p.stage = 4; // All thirds + seconds in pool
  // Only whole intervals can be previewed ahead of the current stage.
  assert.equal(toggleIntervalBoost(p, '7:12:up'), false);
  // Can boost multiple in-pool intervals (and split by direction)
  assert.equal(toggleIntervalBoost(p, '2:4'), true);
  assert.equal(p.boosts['2:4'], BOOST_ROUNDS);
  assert.equal(toggleIntervalBoost(p, '2:4:down'), false); // Splits whole boost -> keeps :up
  assert.equal(p.boosts['2:4:up'], BOOST_ROUNDS);
  assert.equal(p.boosts['2:4'], undefined);
  assert.equal(toggleIntervalBoost(p, '2:4:down'), true); // Re-merges into whole interval
  assert.equal(p.boosts['2:4'], BOOST_ROUNDS);
  assert.equal(toggleIntervalBoost(p, '2:3'), true);
  assert.equal(activeBoostKeys(p).length, 2);

  // Profile round-trip and validation (diatonic & chromatic)
  p.chromatic.stage = 4;
  assert.equal(toggleIntervalBoost(p, '6', 'chromatic'), true);
  const restored = parseProfile(JSON.stringify(p));
  assert.equal(restored.boosts['2:4'], BOOST_ROUNDS);
  assert.equal(restored.boosts['2:3'], BOOST_ROUNDS);
  assert.equal(restored.chromatic.boosts['6'], BOOST_ROUNDS);
  assert.throws(() => parseProfile(JSON.stringify({ ...p, boosts: { '2:4': 11 } })));
  assert.throws(() => parseProfile(JSON.stringify({ ...p, boosts: { 'bogus': 5 } })));

  // Fast-track challenge skipping MUST be paused while any boost is active
  assert.equal(challengeStatus(restored, stageStatus(restored).stage), null);

  // Run 10 rounds with two boosted intervals: verify elevated share, max-2 streak, and auto-expiry
  const game = new Training(restored, randomSource(17));
  // Seed a weak skill (2/10 = 20%) on 2:4:up so we verify gentle recovery without fake mastery
  restored.skills['2:4:up'] = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  restored.skillPositions['2:4:up'] = Array(10).fill(null);

  let boostTasks = 0, totalIntervals = 0, maxBoostStreak = 0, curBoostStreak = 0;
  const boostedSeen = new Set();
  for (let r = 0; r < BOOST_ROUNDS; r++) {
    while (!game.review) {
      const task = game.current;
      if (task.interval) {
        totalIntervals++;
        if (task.role === 'boost') {
          boostTasks++;
          boostedSeen.add(task.interval.keys.intervals);
          curBoostStreak++;
          maxBoostStreak = Math.max(maxBoostStreak, curBoostStreak);
        } else {
          curBoostStreak = 0;
        }
      }
      assert.equal(game.submit(task.note.midi, .12, .5), 'correct');
    }
    if (r < BOOST_ROUNDS - 1) game.nextRound();
  }
  assert.ok(boostTasks / totalIntervals >= 0.30, `Expected strong boost share, got ${boostTasks}/${totalIntervals}`);
  assert.ok(maxBoostStreak <= 2, `Boost streak exceeded 2: ${maxBoostStreak}`);
  assert.ok(boostedSeen.has('2:4') && boostedSeen.has('2:3'), 'Expected both boosted intervals to appear');
  assert.equal(activeBoostKeys(restored).length, 0, 'Boosts should auto-expire after exactly 10 rounds');

  // Verify condensed boost hits visibly heal weak skill (<80%) yet NEVER flip skillReady or pollute stageLog/evidence
  const p2 = createProfile();
  p2.stage = 4;
  p2.skills['2:4:up'] = [0, 0, 1, 0, 0, 0, 1, 0, 0, 0]; // 20%
  p2.skillPositions['2:4:up'] = Array(10).fill(null);
  const g2 = new Training(p2, randomSource(9));
  const maj3Up = g2.stage.edges.find(e => e.keys.directions === '2:4:up');
  for (let i = 0; i < 40; i++) {
    g2.record({ stage: 4, note: maj3Up.to, interval: maj3Up, role: 'boost', fresh: true, replays: 0 }, 1, .4);
  }
  const healedHits = p2.skills['2:4:up'].filter(v => v === 1).length;
  assert.ok(healedHits >= 4 && healedHits <= 7, `Expected gentle recovery capped below mastery, got ${healedHits}/10`);
  assert.equal(skillReady(p2, '2:4:up'), false, 'Pure boost hits must NEVER flip skillReady to true');
  assert.equal(p2.stageLog.length, 0, 'Boost hits must not write to stageLog');
  assert.equal(p2.stageNew, 0, 'Boost hits must not increment stageNew');
  assert.equal(Object.keys(p2.evidence).length, 0, 'Boost hits must not write to evidence');
  assert.equal(Object.keys(p2.timing).length, 0, 'Boost hits must not pollute timing');
  assert.ok(p2.memory.directions['2:4:up'].weight > 0, 'Boost hits should softly update adaptive memory');
  // Unseen skill MUST remain empty (0 regular attempts -> no boost entries pushed)
  const maj3Down = g2.stage.edges.find(e => e.keys.directions === '2:4:down');
  for (let i = 0; i < 16; i++) {
    g2.record({ stage: 4, note: maj3Down.to, interval: maj3Down, role: 'boost', fresh: true, replays: 0 }, 1, .4);
  }
  assert.equal((p2.skills['2:4:down'] || []).length, 0, 'Boost must not create skill ratings before regular exposure');
  // Boost misses must never trigger retreat or create focus blockers
  for (let i = 0; i < 16; i++) {
    g2.record({ stage: 4, note: maj3Down.to, interval: maj3Down, role: 'boost', fresh: true, replays: 0 }, 0, null);
  }
  assert.equal(p2.focus.length, 0, 'Boost misses must not create advancement-blocking focus entries');
  assert.equal(g2.struggling(), false, 'Boost misses must not trigger stage retreat');
  clearIntervalBoosts(p2);

  // Single-interval Focus-Boost should average 2 to 3 occurrences per 5-note round (diatonic & chromatic)
  for (const cfg of [
    { mode: 'diatonic', stage: 4, key: '2:4', label: 'diatonic M3' },
    { mode: 'diatonic', stage: 13, key: '7:12', label: 'diatonic Octave' },
    { mode: 'chromatic', stage: 4, key: '6', label: 'chromatic Tritone' },
    { mode: 'chromatic', stage: 6, key: '7', label: 'chromatic P5' },
  ]) {
    let totalBoosts = 0, fullRounds = 0, lowRounds = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const sp = createProfile();
      if (cfg.mode === 'chromatic') {
        sp.mode = 'chromatic';
        sp.chromaticUnlocked = true;
        sp.chromatic.stage = cfg.stage;
      } else {
        sp.stage = cfg.stage;
      }
      assert.equal(toggleIntervalBoost(sp, cfg.key, cfg.mode), true);
      const sg = new Training(sp, randomSource(seed * 31));
      // Finish initial start-note round (4 intervals) then inspect full 5-note rounds 2..10
      for (let r = 0; r < BOOST_ROUNDS; r++) {
        let rBoosts = 0, rInts = 0;
        while (!sg.review) {
          const t = sg.current;
          if (t.interval) {
            rInts++;
            if (t.role === 'boost') rBoosts++;
          }
          assert.equal(sg.submit(t.note.midi, .12, .5), 'correct');
        }
        if (rInts === 5) {
          fullRounds++;
          totalBoosts += rBoosts;
          if (rBoosts < 2) lowRounds++;
        }
        if (r < BOOST_ROUNDS - 1) sg.nextRound();
      }
    }
    const avgPer5 = totalBoosts / fullRounds;
    assert.ok(avgPer5 >= 2.1 && avgPer5 <= 3.1, `${cfg.label}: expected 2.1..3.1 boosts/5-note round, got ${avgPer5.toFixed(2)} (lowRounds=${lowRounds}/${fullRounds})`);
  }
});

test('Chromatic mode cushions after a mistake with elevated seconds while smoothly mixing unlocked thirds', () => {
  let immediateTotal = 0, immediateSemi = 0, immediateSec = 0;
  let restTotal = 0, restSec = 0, restThird = 0, restSafe = 0;
  let baselineTotal = 0, baselineSemi = 0, baselineSec = 0;

  for (let seed = 1; seed <= 12; seed++) {
    const p = createProfile();
    p.mode = 'chromatic';
    p.chromaticUnlocked = true;
    p.chromatic.stage = 6; // Spans 1..9 (seconds & thirds are unlocked; sixths are new)
    const g = new Training(p, randomSource(seed * 19));

    // 4 clean rounds to measure baseline second/minor-second share
    for (let r = 0; r < 4; r++) {
      while (!g.review) {
        const t = g.current;
        if (t.interval) {
          baselineTotal++;
          if (t.interval.span === 1) baselineSemi++;
          if (t.interval.span <= 2) baselineSec++;
        }
        assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
      }
      g.nextRound();
    }

    // 8 rounds where task 1 of every 5-note round is missed intentionally
    for (let r = 0; r < 8; r++) {
      let step = 0;
      while (!g.review) {
        const t = g.current;
        if (step === 0 && t.interval) {
          assert.equal(g.submit(t.note.midi + 2, .14, .5), 'wrong');
          assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
        } else {
          if (t.interval) {
            assert.ok(t.interval.span <= 5 && t.interval.span !== 6,
              `Cushioned chromatic task should stay <= pure fourth, got span=${t.interval.span}`);
            if (step === 1) {
              immediateTotal++;
              if (t.interval.span === 1) immediateSemi++;
              if (t.interval.span <= 2) immediateSec++;
            } else {
              restTotal++;
              if (t.interval.span <= 2) restSec++;
              else if (t.interval.span <= 4) restThird++;
              if (t.interval.span <= 4) restSafe++;
            }
          }
          assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
        }
        step++;
      }
      if (r < 7) g.nextRound();
    }
  }

  const baseSemiRate = baselineSemi / baselineTotal;
  const baseSecRate = baselineSec / baselineTotal;
  const immSemiRate = immediateSemi / immediateTotal;
  const immSecRate = immediateSec / immediateTotal;
  const restSecRate = restSec / restTotal;
  const restThirdRate = restThird / restTotal;
  const restSafeRate = restSafe / restTotal;
  assert.ok(immSecRate >= 0.60, `Expected >=60% seconds immediately after chromatic error, got ${(immSecRate * 100).toFixed(1)}% (baseline ${(baseSecRate * 100).toFixed(1)}%)`);
  assert.ok(immSemiRate >= 0.35 && immSemiRate > baseSemiRate + 0.25,
    `Expected elevated minor seconds immediately after error: imm=${(immSemiRate * 100).toFixed(1)}%, base=${(baseSemiRate * 100).toFixed(1)}%`);
  assert.ok(restSafeRate >= 0.85, `Expected >=85% seconds/thirds across rest of missed round, got ${(restSafeRate * 100).toFixed(1)}%`);
  assert.ok(restSecRate >= 0.30 && restThirdRate >= 0.25,
    `Expected balanced seconds & unlocked thirds across rest of round, got sec=${(restSecRate * 100).toFixed(1)}% third=${(restThirdRate * 100).toFixed(1)}%`);
});

test('difficulty preference blends in-stage pressure and progression-safe lookahead across modes', () => {
  // Default, clamping, rounding, and legacy profile migration
  const p0 = createProfile();
  assert.equal(p0.preferences.difficulty, 0);
  const legacy = JSON.parse(JSON.stringify(p0));
  delete legacy.preferences.difficulty;
  assert.equal(parseProfile(JSON.stringify(legacy)).preferences.difficulty, 0);
  legacy.preferences.difficulty = 9;
  assert.equal(parseProfile(JSON.stringify(legacy)).preferences.difficulty, 2);
  legacy.preferences.difficulty = -1.6;
  assert.equal(parseProfile(JSON.stringify(legacy)).preferences.difficulty, -2);

  // Monotonic newShare across -2..+2
  const shares = [-2, -1, 0, 1, 2].map((d) => {
    const p = createProfile();
    p.preferences.difficulty = d;
    return new Training(p, randomSource(7)).newShare();
  });
  for (let i = 1; i < shares.length; i++) assert.ok(shares[i] > shares[i - 1], `newShare should increase: ${shares}`);

  // Lookahead across all 6 modes stays within keyboardRange, never corrupts progression/skills, and round-trips through parseProfile
  for (const mode of ['diatonic', 'chromatic', 'pairs', 'chromaticPairs', 'triples', 'chromaticTriples']) {
    const p = createProfile();
    p.mode = mode;
    p.chromaticUnlocked = true;
    p.preferences.difficulty = 2;
    const st = mode === 'diatonic' ? p : p[mode];
    st.stage = 2;
    const g = new Training(p, randomSource(42));
    let lookaheadCount = 0;
    let regularCount = 0;
    for (let r = 0; r < 10; r++) {
      const stageBefore = st.stage;
      const stagePosBefore = new Set(g.stage.edges.map((e) => e.position));
      const seenBefore = st.stageLog.length;
      const laInRoundBefore = lookaheadCount;
      while (!g.review) {
        const t = g.current;
        const kr = g.keyboardRange;
        if (t.notes) {
          for (const n of t.notes) assert.ok(n.midi >= kr.low && n.midi <= kr.high, `${mode}: note ${n.midi} outside keyboardRange ${kr.low}..${kr.high}`);
        } else {
          assert.ok(t.note.midi >= kr.low && t.note.midi <= kr.high, `${mode}: note ${t.note.midi} outside keyboardRange ${kr.low}..${kr.high}`);
        }
        if (t.lookahead) {
          lookaheadCount++;
          assert.equal(t.role, 'boost');
          assert.equal(t.fresh, false);
          if (t.interval) assert.ok(!stagePosBefore.has(t.interval.position) || t.notes?.length > 1);
          const logBefore = st.stageLog.length;
          const newBefore = st.stageNew;
          const skillsSnap = JSON.stringify(st.skills);
          // Deliberately miss the lookahead task first, then answer correctly
          if (t.notes) {
            const badMidi = t.notes[0].midi + (t.notes[1].midi === t.notes[0].midi + 2 ? 3 : 2);
            assert.equal(g.submit(badMidi, .14, .5), 'wrong');
            assert.equal(st.stageLog.length, logBefore, `${mode}: missed lookahead must not touch stageLog`);
            assert.equal(st.stageNew, newBefore, `${mode}: missed lookahead must not touch stageNew`);
            assert.equal(JSON.stringify(st.skills), skillsSnap, `${mode}: missed lookahead must not touch skills`);
            for (const n of t.notes) g.submit(n.midi, .12, .5);
          } else {
            assert.equal(g.submit(t.note.midi + 2, .14, .5), 'wrong');
            assert.equal(st.stageLog.length, logBefore, `${mode}: missed lookahead must not touch stageLog`);
            assert.equal(st.stageNew, newBefore, `${mode}: missed lookahead must not touch stageNew`);
            assert.equal(JSON.stringify(st.skills), skillsSnap, `${mode}: missed lookahead must not touch skills`);
            assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
          }
          if (st.stage === stageBefore) {
            assert.equal(st.stageLog.length, logBefore, `${mode}: lookahead should not touch stageLog`);
            assert.equal(st.stageNew, newBefore, `${mode}: lookahead should not touch stageNew`);
          }
          assert.equal(JSON.stringify(st.skills), skillsSnap, `${mode}: lookahead should not touch skills`);
        } else {
          if (t.interval && !['relief', 'route', 'correction', 'return', 'boost'].includes(t.role)) regularCount++;
          if (t.notes) {
            for (const n of t.notes) g.submit(n.midi, .12, .5);
          } else {
            g.submit(t.note.midi, .12, .5);
          }
        }
      }
      assert.ok(lookaheadCount - laInRoundBefore <= 2, `${mode}: at most 2 lookahead tasks per round`);
      assert.ok(st.stage > stageBefore || st.stageLog.length >= seenBefore, `${mode}: stageLog should remain valid or advance`);
      g.nextRound();
    }
    assert.ok(lookaheadCount >= 1, `${mode}: expected lookahead tasks at difficulty +2, got ${lookaheadCount}`);
    assert.ok(regularCount >= 10, `${mode}: regular stage progression must not be starved`);
    const reparsed = parseProfile(JSON.stringify(p));
    assert.equal(reparsed.preferences.difficulty, 2);
  }

  // Max difficulty (+2) prevents automatic stage retreat when intentionally challenging oneself
  const hard = createProfile();
  hard.stage = 4;
  hard.preferences.difficulty = 2;
  const gHard = new Training(hard, randomSource(13));
  for (let r = 0; r < 6; r++) {
    while (!gHard.review) {
      const t = gHard.current;
      if (!t.anchor) gHard.submit(t.note.midi + 2, .14, .5);
      gHard.submit(t.note.midi, .12, .5);
    }
    gHard.nextRound();
  }
  assert.equal(hard.stage, 4, 'difficulty +2 should not auto-retreat stage');

  // Relaxed (-2) still requires full stage mastery to advance and completes cleanly
  const relaxed = createProfile();
  relaxed.preferences.difficulty = -2;
  const gRelaxed = new Training(relaxed, randomSource(99));
  for (let r = 0; r < 10 && relaxed.stage === 1; r++) playRound(gRelaxed);
  assert.equal(relaxed.stage, 2, 'difficulty -2 should still advance normally once mastered');
});

test('direct stage jump preserves statistics, stage snapshots, honest progress, and profile persistence across all modes', () => {
  // 1. Jumping forward from Stage 1 must not inflate overallProgress or wipe prior stats
  const p = createProfile();
  p.preferences.difficulty = -1;
  const g1 = new Training(p, randomSource(71));
  playRound(g1);
  playRound(g1);
  const skillsBefore = JSON.stringify(p.skills);
  const memoryBefore = JSON.stringify(p.memory);
  const evidenceBefore = JSON.stringify(p.evidence);
  const stage1NewBefore = p.stageNew;
  const stage1LogBefore = [...p.stageLog];
  const stage1NewLogBefore = [...p.newLog];
  const progressBefore = overallProgress(p);
  assert.ok(stage1NewBefore > 0 && stage1LogBefore.length > 0);

  assert.equal(jumpToStage(p, 11), true);
  assert.equal(p.stage, 11);
  assert.equal(p.preferences.difficulty, -1, 'stage jump must be independent of difficulty slider');
  assert.equal(JSON.stringify(p.skills), skillsBefore, 'skills must remain untouched');
  assert.equal(JSON.stringify(p.memory), memoryBefore, 'memory must remain untouched');
  assert.equal(JSON.stringify(p.evidence), evidenceBefore, 'evidence must remain untouched');
  assert.equal(rawOverallProgress(p), 0, 'raw progress after jumping forward from stage 1 must remain 0');
  assert.equal(overallProgress(p), progressBefore, 'jumping forward from stage 1 must neither inflate nor drop earned overall progress');
  assert.deepEqual([...p.masteredStages], []);
  assert.equal(p.stageBackups['1'].stageNew, stage1NewBefore);
  assert.deepEqual([...p.stageBackups['1'].stageLog], stage1LogBefore);

  // Practice a round on Stage 11, then jump back to Stage 1: Stage 1 progress restores intact
  const g11 = new Training(p, randomSource(72));
  playRound(g11);
  assert.ok(p.stageNew > 0 || p.stageLog.length > 0);
  const stage11Snapshot = {
    stageNew: p.stageNew,
    stageLog: [...p.stageLog],
    newLog: [...p.newLog],
    ...(p.stagePeak > 0 ? { stagePeak: p.stagePeak } : {}),
  };

  assert.equal(jumpToStage(p, 1), true);
  assert.equal(p.stage, 1);
  assert.equal(p.stageNew, stage1NewBefore);
  assert.deepEqual([...p.stageLog], stage1LogBefore);
  assert.deepEqual([...p.newLog], stage1NewLogBefore);
  assert.equal(overallProgress(p), progressBefore);
  assert.equal(JSON.stringify(p.stageBackups['11']), JSON.stringify(stage11Snapshot));

  // Round-trip persistence of masteredStages, stageBackups & peak progress
  const restored = parseProfile(JSON.stringify(p));
  assert.deepEqual(restored, p);

  // 2. Jumping down from an advanced stage preserves mastered stages & does not collapse progress
  const adv = createProfile();
  adv.stage = 8;
  adv.stageNew = 6;
  adv.stageLog = [1, 1, 1, 1, 1, 1, 1, 1];
  adv.newLog = [1, 1, 1, 1, 1, 1];
  adv.accuracyMilestones = ['1:2', '2:4'];
  adv.points = 1200;
  adv.rounds = 45;
  const advBefore = overallProgress(adv);
  assert.equal(jumpToStage(adv, 3), true);
  assert.equal(adv.stage, 3);
  assert.deepEqual([...adv.masteredStages], [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(rawOverallProgress(adv), 7 / STAGES.length, 'raw progress credits already mastered stages');
  assert.equal(overallProgress(adv), advBefore, 'displayed progress must not drop when revisiting an earlier stage');
  assert.deepEqual([...adv.accuracyMilestones], ['1:2', '2:4']);
  assert.equal(adv.points, 1200);
  assert.equal(adv.rounds, 45);
  // Jumping back to Stage 8 restores exact local progress
  assert.equal(jumpToStage(adv, 8), true);
  assert.equal(adv.stageNew, 6);
  assert.deepEqual([...adv.stageLog], [1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(overallProgress(adv), advBefore);

  // 3. Completed mode keeps 100% progress even when jumping to an earlier stage to revisit
  const done = createProfile();
  done.stage = STAGES.length;
  done.completed = true;
  assert.equal(jumpToStage(done, 4), true);
  assert.equal(done.stage, 4);
  assert.equal(done.completed, true);
  assert.equal(overallProgress(done), 1);

  // 4. Narrow pitch range blocks jumping onto range-restricted stages
  const narrow = createProfile();
  narrow.range = { low: 60, high: 67 };
  const summary = stageProgressSummary(narrow);
  assert.ok(summary.blocked, 'narrow range should block later stages');
  assert.equal(jumpToStage(narrow, summary.blocked.number), false);
  assert.equal(jumpToStage(narrow, STAGES.length), false);

  // 5. All modes isolate their stage jumps cleanly and pass parseProfile round-trip
  const multi = createProfile();
  for (const mode of runInContext('TRAINING_MODES', context)) {
    multi.mode = mode;
    assert.equal(jumpToStage(multi, 3, mode), true, `${mode}: jump to stage 3`);
    const gMode = new Training(multi, randomSource(88));
    assert.equal(gMode.stage.number, 3, `${mode}: training starts on jumped stage`);
  }
  const reparsedMulti = parseProfile(JSON.stringify(multi));
  assert.deepEqual(reparsedMulti, multi);

  // 6. Advancing naturally after a jump records the newly mastered stage and restores saved next-stage progress
  const prog = createProfile();
  assert.equal(jumpToStage(prog, 2), true);
  prog.stageBackups = { '3': { stageNew: 4, stageLog: [1, 1, 1, 1], newLog: [1, 1, 1, 1] } };
  const gProg = new Training(prog, randomSource(55));
  for (let r = 0; r < 25 && prog.stage === 2; r++) playRound(gProg);
  assert.equal(prog.stage, 3);
  assert.ok(prog.masteredStages.includes(2), 'mastered stage 2 should be recorded on advance');
  assert.ok(prog.stageNew >= 4, 'saved progress on stage 3 should be restored on advance');

  // 7. Validation rejects corrupted masteredStages and stageBackups
  for (const broken of [
    { masteredStages: [0] },
    { masteredStages: [STAGES.length + 1] },
    { masteredStages: 'bad' },
    { stageBackups: { '99': { stageNew: 0, stageLog: [], newLog: [] } } },
    { stageBackups: { '2': { stageNew: -1, stageLog: [], newLog: [] } } },
    { stageBackups: { '2': { stageNew: 1, stageLog: [2], newLog: [] } } },
  ]) {
    assert.throws(() => parseProfile(JSON.stringify({ ...createProfile(), ...broken })));
  }
});

test('post-miss round cushion adapts to unlocked level across all six modes without getting stuck on seconds and unisons', () => {
  const highConfigs = [
    { mode: 'diatonic', stage: 12, chromatic: false, paired: false },
    { mode: 'chromatic', stage: 6, chromatic: true, paired: false },
    { mode: 'pairs', stage: 14, chromatic: false, paired: true },
    { mode: 'chromaticPairs', stage: 12, chromatic: true, paired: true },
    { mode: 'triples', stage: 4, chromatic: false, paired: true },
    { mode: 'chromaticTriples', stage: 4, chromatic: true, paired: true },
  ];

  for (const cfg of highConfigs) {
    let checkedSounding = 0, secondsCount = 0, thirdsCount = 0;
    let immSilent = 0, immPrime = 0, restSilent = 0, restPrime = 0, restSilentSec = 0;

    for (let seed = 1; seed <= 8; seed++) {
      const p = createProfile();
      p.mode = cfg.mode;
      p.chromaticUnlocked = true;
      if (cfg.mode === 'diatonic') p.stage = cfg.stage;
      else p[cfg.mode].stage = cfg.stage;
      const g = new Training(p, randomSource(seed * 29));

      // Finish two clean rounds to populate recent pitch memory
      for (let r = 0; r < 2; r++) {
        while (!g.review) {
          const t = g.current;
          if (t.notes) for (const n of t.notes) g.submitKey(n.midi, .25);
          else g.submit(t.note.midi, .12, .5);
        }
        g.nextRound();
      }

      // Run 6 rounds where task 0 is missed intentionally; verify tasks 1..4
      for (let r = 0; r < 6; r++) {
        let step = 0;
        while (!g.review) {
          const t = g.current;
          if (step === 0) {
            if (t.notes) {
              const wrongMidi = t.notes[0].midi + (t.notes[0].midi === 60 ? 5 : -5);
              assert.equal(g.submitKey(wrongMidi, .3), 'wrong');
              for (const n of t.notes) g.submitKey(n.midi, .25);
            } else {
              assert.equal(g.submit(t.note.midi + 2, .14, .5), 'wrong');
              assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
            }
          } else {
            const maxSecond = cfg.chromatic ? 2 : 1;
            const maxThird = cfg.chromatic ? 4 : 2;
            const maxSafe = cfg.chromatic ? 5 : 3; // At most a pure fourth once recovered
            if (cfg.paired) {
              if (t.link) {
                const isTriple = cfg.mode.includes('Triple') || cfg.mode === 'triples';
                const linkSize = (cfg.chromatic || isTriple) ? t.link.span : t.link.steps;
                const maxSilentSec = (cfg.chromatic || isTriple) ? 2 : 1;
                const maxSilentThird = (cfg.chromatic || isTriple) ? 4 : 2;
                assert.ok(linkSize <= maxSilentThird,
                  `${cfg.mode} seed ${seed} r${r} s${step}: silent link too large (${linkSize})`);
                if (step === 1) {
                  immSilent++;
                  if (t.link.span === 0) immPrime++;
                } else {
                  restSilent++;
                  if (t.link.span === 0) restPrime++;
                  else if (linkSize <= maxSilentSec) restSilentSec++;
                }
              }
              for (let i = 1; i < t.intervals.length; i++) {
                const iv = t.intervals[i];
                checkedSounding++;
                const size = cfg.chromatic ? iv.span : iv.steps;
                assert.ok(size <= maxSafe && iv.span !== 6,
                  `${cfg.mode} seed ${seed} r${r} s${step} leg ${i}: expected safe comfort interval, got size=${size} span=${iv.span}`);
                if (size <= maxSecond) secondsCount++;
                else if (size <= maxThird) thirdsCount++;
              }
              for (const n of t.notes) g.submitKey(n.midi, .25);
            } else {
              const iv = t.interval;
              checkedSounding++;
              const size = cfg.chromatic ? iv.span : iv.steps;
              assert.ok(size <= maxSafe && iv.span !== 6,
                `${cfg.mode} seed ${seed} r${r} s${step}: expected safe comfort interval, got size=${size} span=${iv.span}`);
              if (size <= maxSecond) secondsCount++;
              else if (size <= maxThird) thirdsCount++;
              assert.equal(g.submit(t.note.midi, .12, .5), 'correct');
            }
          }
          step++;
        }
        g.nextRound();
      }
    }

    assert.ok(checkedSounding >= 120, `${cfg.mode}: expected >=120 checked intervals, got ${checkedSounding}`);
    const secRate = secondsCount / checkedSounding;
    const thirdRate = thirdsCount / checkedSounding;
    assert.ok(secRate >= 0.35 && secRate <= 0.78,
      `${cfg.mode}: expected balanced seconds (35-78%), got ${(secRate * 100).toFixed(1)}%`);
    assert.ok(thirdRate >= 0.20,
      `${cfg.mode}: expected unlocked thirds to appear (>=20%), got ${(thirdRate * 100).toFixed(1)}%`);
    if (cfg.paired) {
      const immPrimeRate = immPrime / immSilent;
      const restPrimeRate = restPrime / restSilent;
      const restSilSecRate = restSilentSec / restSilent;
      assert.ok(immPrimeRate >= 0.75,
        `${cfg.mode}: expected >=75% silent unison immediately after miss, got ${(immPrimeRate * 100).toFixed(1)}%`);
      assert.ok(restPrimeRate >= 0.45 && restPrimeRate <= 0.85,
        `${cfg.mode}: expected balanced silent unisons (45-85%) across rest of round, got ${(restPrimeRate * 100).toFixed(1)}%`);
      assert.ok(restSilSecRate >= 0.15,
        `${cfg.mode}: expected unlocked silent seconds (>=15%) across rest of round, got ${(restSilSecRate * 100).toFixed(1)}%`);
    }
  }

  // Before the dedicated silent lessons, the early stages only recover via unisons.
  for (const locked of [
    { mode: 'pairs', stage: 3 },
    { mode: 'chromaticPairs', stage: 3 },
    { mode: 'triples', stage: 1 },
  ]) {
    const p = createProfile();
    p.mode = locked.mode;
    p.chromaticUnlocked = true;
    p[locked.mode].stage = locked.stage;
    const g = new Training(p, randomSource(77));
    while (!g.review) { for (const n of g.current.notes) g.submitKey(n.midi, .25); }
    g.nextRound();
    for (let r = 0; r < 4; r++) {
      let step = 0;
      while (!g.review) {
        const t = g.current;
        if (step === 0) {
          g.submitKey(t.notes[0].midi + 5, .3);
          for (const n of t.notes) g.submitKey(n.midi, .25);
        } else {
          assert.equal(t.link.span, 0, `${locked.mode} stage ${locked.stage}: silent seconds are not yet mastered, expected Prime`);
          for (const n of t.notes) g.submitKey(n.midi, .25);
        }
        step++;
      }
      g.nextRound();
    }
  }
});

test('pedagogical difficulty ladder models interval size, silent boost, pitch recency, 2-miss tightening and personal weakness', () => {
  // 1. Natural difficulty ladder + silent boost + pitch recency
  const p = createProfile();
  p.mode = 'pairs';
  p.pairs.stage = 14;
  const g = new Training(p, randomSource(13));
  g.recentPitches = []; // clean acoustic memory
  const sil = (fromMidi, toMidi) => g.stage.entries.get(note(fromMidi)).find(e => e.to.midi === toMidi);
  const dPrime = g.edgeDifficulty(sil(60, 60)).diff;
  const dSec = g.edgeDifficulty(makeInterval(note(60), note(62))).diff;
  const dThird = g.edgeDifficulty(makeInterval(note(60), note(64))).diff;
  const dFourth = g.edgeDifficulty(makeInterval(note(60), note(65))).diff;
  const dTritone = g.edgeDifficulty(makeInterval(note(65), note(71))).diff;
  const dSilSec = g.edgeDifficulty(sil(60, 62)).diff;
  const dSilThird = g.edgeDifficulty(sil(60, 64)).diff;
  assert.ok(dPrime < dSec && dSec < dThird && dThird < dFourth && dFourth < dTritone,
    `Expected Prime < Sec < Third < Fourth < Tritone: ${[dPrime, dSec, dThird, dFourth, dTritone].join(', ')}`);
  assert.ok(dSilSec > dSec + 0.8 && dSilThird > dThird + 1.0,
    `Expected strong silent difficulty boost: sec=${dSec.toFixed(2)} vs silSec=${dSilSec.toFixed(2)}, third=${dThird.toFixed(2)} vs silThird=${dSilThird.toFixed(2)}`);

  // Pitch recency: hearing E4 (64) in the recent round lowers difficulty of reaching E4
  const dThirdFresh = g.edgeDifficulty(makeInterval(note(60), note(64))).diff;
  const dSilSecFresh = g.edgeDifficulty(sil(62, 64)).diff;
  g.rememberPitches([64, 67, 62]);
  const dThirdRecent = g.edgeDifficulty(makeInterval(note(60), note(64))).diff;
  const dSilSecRecent = g.edgeDifficulty(sil(62, 64)).diff;
  assert.ok(dThirdRecent < dThirdFresh - 0.25, `Recent pitch should ease sounding third: ${dThirdFresh.toFixed(2)} -> ${dThirdRecent.toFixed(2)}`);
  assert.ok(dSilSecRecent < dSilSecFresh - 0.50, `Recent pitch should strongly ease silent second: ${dSilSecFresh.toFixed(2)} -> ${dSilSecRecent.toFixed(2)}`);

  // 2. Two misses in the same round tighten back to silent unison and overwhelmingly seconds
  let fragileSilent = 0, fragilePrime = 0, fragileSound = 0, fragileSec = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const p2 = createProfile();
    p2.mode = 'pairs';
    p2.pairs.stage = 14;
    const g2 = new Training(p2, randomSource(seed * 17));
    while (!g2.review) { for (const note of g2.current.notes) g2.submitKey(note.midi, .25); }
    g2.nextRound();
    for (let r = 0; r < 5; r++) {
      let step = 0;
      while (!g2.review) {
        const t = g2.current;
        if (step <= 1) {
          g2.submitKey(t.notes[0].midi + 5, .3);
          for (const note of t.notes) g2.submitKey(note.midi, .25);
        } else {
          fragileSilent++;
          if (t.link.span === 0) fragilePrime++;
          fragileSound++;
          if (t.intervals[1].steps === 1) fragileSec++;
          for (const note of t.notes) g2.submitKey(note.midi, .25);
        }
        step++;
      }
      g2.nextRound();
    }
  }
  assert.equal(fragilePrime, fragileSilent, 'After 2 misses in a round, silent links must tighten to Prime');
  assert.ok(fragileSec / fragileSound >= 0.70, `After 2 misses in a round, sounding intervals should tighten toward seconds, got ${(fragileSec * 100 / fragileSound).toFixed(1)}%`);

  // 3. Personal weakness adaptation: poor history on thirds steers recovery back to seconds
  const pWeak = createProfile();
  pWeak.stage = 12;
  for (const key of ['2:3', '2:4']) pWeak.memory.intervals[key] = { score: 1.0, weight: 8 };
  for (const key of ['2:3:up', '2:3:down', '2:4:up', '2:4:down']) pWeak.memory.directions[key] = { score: 1.0, weight: 8 };
  const gWeak = new Training(pWeak, randomSource(23));
  let weakChecked = 0, weakThirds = 0;
  for (let i = 0; i < 40; i++) {
    const e = gWeak.pickEasyEdge(note(64), { roundMisses: 1, justMissed: false });
    weakChecked++;
    if (e.steps === 2) weakThirds++;
  }
  assert.equal(weakThirds, 0, `Learner struggling on thirds should not receive thirds in recovery cushion (got ${weakThirds}/${weakChecked})`);
});

test('post-error and short-term repeats do not inflate statistics or trigger downward spirals', () => {
  // 1. Post-error repeats: correction, transfer, and immediate regular re-tests must not credit hits
  const p = createProfile();
  p.stage = 7; // Seconds, thirds, fourths (effSkills = 12)
  const g = new Training(p, randomSource(11));
  const f4Up = makeInterval(note(64), note(69), note(62));   // E4 -> A4 (3:5:up)
  const f4UpAlt = makeInterval(note(60), note(65), note(62)); // C4 -> F4 (3:5:up, different position)
  const s2Down = makeInterval(note(69), note(67), note(64)); // A4 -> G4 (1:2:down)
  const s3Up = makeInterval(note(62), note(65), note(60));   // D4 -> F4 (2:3:up)
  const s2Up = makeInterval(note(65), note(67), note(64));   // F4 -> G4 (1:2:up)

  // Initial independent miss on E4 -> A4
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'new', fresh: true, replays: 0 }, 0, null, 68);
  assert.deepEqual([...p.skills['3:5:up']], [0]);
  assert.deepEqual([...p.stageLog], [0]);
  const memAfterMiss = { ...p.memory.directions['3:5:up'] };

  // Correction hit right after miss: zero positive credit in skills, stageLog, evidence, timing, or memory
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'correction', fresh: true, replays: 0 }, 1, .4);
  assert.deepEqual([...p.skills['3:5:up']], [0]);
  assert.deepEqual([...p.stageLog], [0]);
  assert.equal(p.evidence.all?.[f4Up.position], undefined);
  assert.equal(p.memory.directions['3:5:up'].score, memAfterMiss.score);
  assert.equal(p.memory.directions['3:5:up'].weight, memAfterMiss.weight);
  assert.equal(p.attempts.at(-1).repeat, 'post-error');

  // Transfer drill hit on another position of 3:5:up: also excluded from stats & memory hits
  g.record({ stage: 7, note: f4UpAlt.to, interval: f4UpAlt, role: 'transfer', fresh: true, replays: 0 }, 1, .4);
  assert.deepEqual([...p.skills['3:5:up']], [0]);
  assert.deepEqual([...p.stageLog], [0]);
  assert.equal(p.memory.directions['3:5:up'].score, memAfterMiss.score);

  // Regular 'new' hit on E4 -> A4 still inside post-error cooldown: must NOT count as a hit
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'new', fresh: true, replays: 0 }, 1, .4);
  assert.deepEqual([...p.skills['3:5:up']], [0]);
  assert.deepEqual([...p.stageLog], [0]);
  assert.equal(p.memory.directions['3:5:up'].score, memAfterMiss.score);

  // Repeated miss during post-error cooldown must NOT pile duplicate 0s into skills/stageLog
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'new', fresh: true, replays: 0 }, 0, null, 68);
  assert.deepEqual([...p.skills['3:5:up']], [0], 'Post-error repeat miss must not double-penalize skills');
  assert.deepEqual([...p.stageLog], [0], 'Post-error repeat miss must not double-penalize stageLog');
  assert.ok(p.focus.some(f => f.pos === f4Up.position), 'Teacher focus must still track repeated misses');

  // Clear focus and space out with unrelated intervals -> later independent hit MUST count again
  p.focus = [];
  for (const spacer of [s2Down, s3Up, s2Up, makeInterval(note(67), note(64), note(65)), makeInterval(note(60), note(64), note(62))]) {
    g.record({ stage: 7, note: spacer.to, interval: spacer, role: 'review', fresh: false, replays: 0 }, 1, .5);
  }
  const logLenBefore = p.stageLog.length;
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'new', fresh: true, replays: 0 }, 1, .5);
  assert.deepEqual([...p.skills['3:5:up']], [0, 1], 'Spaced-out independent hit must count again');
  assert.equal(p.stageLog.length, logLenBefore + 1);
  assert.ok(p.evidence.all[f4Up.position].includes(62));

  // 2. Short-term repeat without prior miss: excluded from skills/stageLog, only tiny memory weight
  const memBeforeEcho = { ...p.memory.directions['3:5:up'] };
  const stageLogBeforeEcho = p.stageLog.length;
  // Immediate repeat of exact same position E4 -> A4 (still in auditory memory)
  g.record({ stage: 7, note: f4Up.to, interval: f4Up, role: 'new', fresh: true, replays: 0 }, 1, .4);
  assert.deepEqual([...p.skills['3:5:up']], [0, 1], 'Short-term repeat hit must not inflate skills');
  assert.equal(p.stageLog.length, stageLogBeforeEcho, 'Short-term repeat hit must not inflate stageLog');
  assert.equal(p.attempts.at(-1).repeat, 'recent');
  const weightDelta = p.memory.directions['3:5:up'].weight - memBeforeEcho.weight;
  assert.ok(weightDelta > 0 && weightDelta <= 0.25, `Expected small memory weight for short-term repeat, got ${weightDelta}`);

  // Immediate leap reversal A4 -> E4 right after E4 -> A4 is also a short-term echo
  const f4Down = makeInterval(note(69), note(64), note(64));
  g.record({ stage: 7, note: f4Down.to, interval: f4Down, role: 'new', fresh: true, replays: 0 }, 1, .4);
  assert.equal((p.skills['3:5:down'] || []).length, 0, 'Immediate leap reversal must not inflate skills');
  assert.equal(p.attempts.at(-1).repeat, 'recent');

  // Symmetric short-term repeat miss must not bias skills downward either
  g.record({ stage: 7, note: f4Down.to, interval: f4Down, role: 'new', fresh: true, replays: 0 }, 0, null, 65);
  assert.equal((p.skills['3:5:down'] || []).length, 0, 'Short-term repeat miss must stay symmetric');

  // 3. Profile round-trip preserves repeat tags and rejects invalid repeat values
  const roundTripped = parseProfile(JSON.stringify(p));
  assert.equal(roundTripped.attempts.some(a => a.repeat === 'post-error'), true);
  assert.equal(roundTripped.attempts.some(a => a.repeat === 'recent'), true);
  const bad = JSON.parse(JSON.stringify(p));
  bad.attempts[0].repeat = 'bogus';
  assert.throws(() => parseProfile(JSON.stringify(bad)));
});

test('adaptive pedagogy upgrades: 6-mode fast-track, cross-mode prior, adaptive single-slip cushion, breakthroughs and flow', () => {
  // 1. 6-mode Fast-Track: pairs and triples now have active challengeStatus and advance quickly when flawless
  for (const mode of ['pairs', 'triples']) {
    const p = createProfile();
    p.mode = mode;
    const g = new Training(p, randomSource(71));
    for (let r = 0; r < 5 && p[mode].stage === 1; r++) {
      while (!g.review) {
        for (const n of g.current.notes) g.submitKey(n.midi, .28);
      }
      g.nextRound();
    }
    const chal = challengeStatus(p, activeStage(p, mode));
    assert.ok(chal !== null, `${mode}: expected active challengeStatus`);
    assert.ok(p[mode].stage >= 2, `${mode}: flawless learner should advance stage 1 within 5 rounds (got stage ${p[mode].stage})`);
    assert.ok(stageLocalProgress(p, mode) >= 0 && stageLocalProgress(p, mode) <= 1);
  }

  // 2. Cross-mode transfer prior: strong diatonic mastery gives cautious starting confidence in chromatic mode
  const pFresh = createProfile();
  pFresh.mode = 'chromatic';
  const pMastered = createProfile();
  pMastered.mode = 'chromatic';
  for (const k of ['1:1:up', '1:1:down', '1:2:up', '1:2:down']) {
    pMastered.skills[k] = [1, 1, 1, 1, 1, 1];
  }
  const chromStage1 = activeStage(pMastered, 'chromatic');
  assert.equal(crossModeStageTransfer(pMastered, chromStage1, 'chromatic'), 1);
  assert.equal(crossModeStageTransfer(pFresh, chromStage1, 'chromatic'), 0);
  const sampleEdge = chromStage1.edges.find(e => e.span === 2 && e.direction === 'up');
  assert.ok(
    estimateSuccess(pMastered, sampleEdge, 'chromatic') > estimateSuccess(pFresh, sampleEdge, 'chromatic') + 0.02,
    'Cross-mode mastery should gently raise initial estimateSuccess before local observations accumulate',
  );

  // 3. Adaptive Wave Cushion: single slip during a strong 12+ clean run lifts after 1 relief step,
  // while a 2nd miss in the same round or uncertain form keeps full cushioning
  const pSlip = createProfile();
  pSlip.stage = 10;
  const gSlip = new Training(pSlip, randomSource(53));
  for (let r = 0; r < 3; r++) playRound(gSlip); // 14 consecutive clean hits -> strong flow
  assert.ok(gSlip.cleanStreak >= 12);
  assert.ok(gSlip.flowLevel > 0.7);
  // Intentional single slip on slot 0 of round 4
  const slipTask = gSlip.current;
  assert.equal(gSlip.submit(slipTask.note.midi + 1, .12, .5), 'wrong');
  assert.equal(gSlip.submit(slipTask.note.midi, .075, .5), 'correct');
  // Immediately after miss -> must cushion (1 relief step)
  assert.equal(gSlip.shouldCushionRound(1, true), true);
  assert.equal(gSlip.current.role, 'relief');
  // Solve relief step cleanly -> cushion lifts for immediate redemption!
  assert.equal(gSlip.submit(gSlip.current.note.midi, .075, .5), 'correct');
  assert.equal(gSlip.shouldCushionRound(1, false), false, 'Single slip after strong clean streak should lift cushion after 1 relief step');
  // A 2nd miss in the same round immediately re-engages full cushioning
  assert.equal(gSlip.shouldCushionRound(2, false), true);

  // 4. Clean-round & breakthrough events + reload persistence of cleanStreak and recentBreakthroughs
  const pFlow = createProfile();
  pFlow.stage = 7;
  const gFlow = new Training(pFlow, randomSource(29));
  const evClean = playRound(gFlow);
  assert.ok(evClean.some(e => e.type === 'cleanRound' && e.streak === 1), 'Spotless round should emit cleanRound event');
  // Simulate conquering a recurring focus weakness on delayed control
  const targetEdge = gFlow.stage.edges.find(e => e.steps === 3 && e.direction === 'up');
  pFlow.focus.push({ pos: targetEdge.position, wait: 0, misses: 2, tries: 0, hits: [60, 62], control: true });
  gFlow.record({ stage: 7, note: targetEdge.to, interval: targetEdge, role: 'control', fresh: false, replays: 0 }, 1, .45);
  const btEvents = gFlow.takeEvents();
  assert.ok(btEvents.some(e => e.type === 'breakthrough' && e.key === targetEdge.keys.directions), 'Conquering delayed control must emit breakthrough event');
  const bts = recentBreakthroughs(pFlow, 'diatonic');
  assert.ok(bts.some(b => b.key === targetEdge.keys.directions), 'recentBreakthroughs should surface conquered weakness');
  // Reload preserves profile integrity and cleanStreak derivation
  const reloaded = parseProfile(JSON.stringify(pFlow));
  const gReloaded = new Training(reloaded, randomSource(29));
  assert.ok(gReloaded.cleanStreak >= 4, `Expected cleanStreak to survive reload, got ${gReloaded.cleanStreak}`);
  assert.ok(recentBreakthroughs(reloaded, 'diatonic').length >= 1);
});

test('all selectable timbres including piano render cleanly and preserve speaker-echo pitch detection', () => {
  assert.ok(TIMBRES.includes('piano') && TIMBRES.includes('epiano') && TIMBRES.includes('harp') && TIMBRES.includes('organ'));
  // Profile persistence validates every supported timbre.
  for (const timbre of ['auto', ...TIMBRES]) {
    const p = createProfile();
    p.preferences.timbre = timbre;
    assert.equal(parseProfile(JSON.stringify(p)).preferences.timbre, timbre);
  }

  // Every timbre renders finite, bounded waveforms for single notes, pairs, and triples.
  const base = midiToHz(60), second = midiToHz(67), third = midiToHz(64);
  for (const timbre of TIMBRES) {
    const sound = SOUND[timbre];
    assert.ok(sound, `Missing SOUND.${timbre}`);
    for (const [b2, b3] of [[null, null], [second, null], [second, third]]) {
      const buf = renderReference(base, sound, rate, .2, .045, null, b2, undefined, b3);
      assert.ok(buf.length > 0);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        assert.ok(Number.isFinite(buf[i]), `${timbre}: non-finite sample`);
        if (Math.abs(buf[i]) > peak) peak = Math.abs(buf[i]);
      }
      assert.ok(peak > .25 && peak <= .97, `${timbre}: unexpected peak ${peak}`);
    }
  }

  // Sampled piano bank path mixes cleanly alongside synthetic fallback.
  const synthBank = Array.from({ length: 11 }, (_, idx) => {
    const midi = 44 + idx * 4;
    return {
      sampleRate: rate,
      data: Float32Array.from({ length: Math.round(rate * 1.1) }, (_, i) => piano(midi, 0, .75, i / rate)),
    };
  });
  PianoSound.bank = synthBank;
  try {
    const sampledPair = renderReference(base, SOUND.piano, rate, .2, .045, null, second);
    let peak = 0;
    for (let i = 0; i < sampledPair.length; i++) if (Math.abs(sampledPair[i]) > peak) peak = Math.abs(sampledPair[i]);
    assert.ok(peak > .4 && peak <= .96, `Sampled piano pair peak=${peak}`);

    // Speaker-echo rejection and player detection across rich & soft timbres after anchor calibration.
    const hop = Math.round(ANALYSIS_INTERVAL * rate);
    for (const timbre of ['piano', 'epiano', 'harp', 'organ', 'felt', 'bell', 'wood']) {
      const sound = SOUND[timbre];
      const pureCue = !sound.rich;
      const delay = .06;
      const speakerGain = .085;
      const roomEcho = (src, idx) => {
        const j = idx - Math.round(delay * rate);
        const raw = (src[j] || 0) + .26 * (src[j - Math.round(.062 * rate)] || 0) - .11 * (src[j - Math.round(.145 * rate)] || 0);
        return speakerGain * Math.tanh(1.5 * raw);
      };

      const runScenario = (cueMidi, playerNote = null, playerAt = 0.95) => {
        const tracker = new PitchTracker(rate);
        const prefs = createProfile().preferences;
        tracker.configure(prefs);
        const calRef = renderAnchorCalibration(rate, sound, false);
        const calMic = Float32Array.from({ length: Math.ceil((1.75) * rate) }, (_, i) => roomEcho(calRef, i - Math.round(.05 * rate)));
        tracker.beginAnchorCalibration({ start: .05, gain: .65 });
        for (let i = CAPTURE_SIZE; i <= calMic.length; i += hop) {
          tracker.process(calMic.subarray(i - CAPTURE_SIZE, i), i / rate);
        }
        if (tracker.anchorCalibration) tracker.finalizeAnchorCalibration();
        assert.equal(tracker.speakerProfile.mode, 'speaker', `${timbre}: expected speaker calibration`);

        const dur = prefs.cueDurationMs / 1000;
        const cueHz = midiToHz(cueMidi);
        const ref = renderReference(cueHz, sound, rate, dur, prefs.cueReleaseMs / 1000);
        const start = .35;
        tracker.cue({
          start, end: start + dur, base: cueHz,
          frequencies: sound.partials.map(([m]) => cueHz * m),
          reference: ref, referenceRate: rate, referenceGain: .65, pureCue,
        });
        const mic = Float32Array.from({ length: Math.round(rate * 1.95) }, (_, i) => {
          const t = i / rate;
          return roomEcho(ref, i - Math.round(start * rate)) + (playerNote ? piano(playerNote, playerAt, .11, t) : 0);
        });
        const events = [];
        for (let i = CAPTURE_SIZE; i <= mic.length; i += hop) {
          const t = i / rate;
          const obs = tracker.process(mic.subarray(i - CAPTURE_SIZE, i), t);
          if (obs.midi !== undefined && obs.stableFor >= (Math.round(obs.midi) === cueMidi ? .05 : .085)) {
            events.push({ time: t, midi: Math.round(obs.midi) });
            tracker.commit(obs.midi);
          }
        }
        return events;
      };

      // 1. Quiet room with loudspeaker echo alone -> ZERO self-triggers!
      for (const cueMidi of [55, 60, 69]) {
        const quiet = runScenario(cueMidi, null);
        assert.equal(quiet.length, 0, `${timbre} midi=${cueMidi} self-triggered: ${JSON.stringify(quiet)}`);
      }
      // 2. Real piano answers (same pitch AND different pitch) -> cleanly recognized!
      const sameHit = runScenario(60, 60, .98);
      assert.deepEqual(sameHit.map(e => e.midi), [60], `${timbre} same-pitch answer: ${JSON.stringify(sameHit)}`);
      assert.ok(sameHit[0].time >= .98 && sameHit[0].time < 1.35, `${timbre} latency: ${JSON.stringify(sameHit)}`);

      const diffHit = runScenario(60, 64, .98);
      assert.deepEqual(diffHit.map(e => e.midi), [64], `${timbre} diff-pitch answer: ${JSON.stringify(diffHit)}`);
      assert.ok(diffHit[0].time >= .98 && diffHit[0].time < 1.35, `${timbre} latency: ${JSON.stringify(diffHit)}`);
    }
  } finally {
    PianoSound.bank = [];
  }
});

test('fourth mode: motifs allow seconds with one chord tone, single notes only on a chord tone', () => {
  const fits = runInContext('harmonyPhraseFits', context);
  const pcs = [0, 4, 7];
  const accepts = (a, b, c) => fits(pcs, false, makeInterval(note(a), note(b)),
    c === undefined ? null : makeInterval(note(b), note(c)));
  assert.ok(accepts(60, 62) && accepts(62, 60));
  assert.ok(accepts(64, 65) && accepts(65, 64));
  assert.ok(accepts(67, 69, 71) && accepts(71, 69, 67));
  assert.ok(accepts(62, 64, 65));
  assert.equal(accepts(69, 71), false);
  assert.equal(accepts(69, 71, 69), false);
  assert.equal(accepts(60, 65, 69), false);
  assert.equal(fits(pcs, true, makeInterval(note(60), note(62))), false);
  // The C major triad alone would leave only C, E and G, so the first stage allows the whole scale.
  for (const [stages, count] of [[HARMONY_STAGES, 7], [CHROMATIC_HARMONY_STAGES, 12]]) {
    assert.deepEqual([...stages[0].chordPool], ['C']);
    const asked = new Set([...stages[0].moves.values()].flat().map(e => mod(e.to.midi, 12)));
    assert.equal(asked.size, count);
    assert.deepEqual([...stages].map(s => Boolean(s.openPcs)), [...stages].map((s, i) => i === 0 || (count === 12 && i === 14)));
  }
  assert.ok(HARMONY_STAGES[1].moves.get(note(60)).some(e => e.to === note(62)));
  assert.ok(HARMONY_STAGES[8].moves.get(note(64)).some(e => e.to === note(65)));
});

test('the diatonic chord course follows one, two and three notes through modes, secondary dominants, Schubert and early Schoenberg', () => {
  const plan = HARMONY_STAGES.map(s => s.noteCount);
  assert.deepEqual([...plan], [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3]);
  const pool = n => [...HARMONY_STAGES[n - 1].chordPool].sort().join(' ');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(pool), ['C', 'C F G', 'Am Dm Em', 'Am Dm G', 'Dm Em G', 'Dm Em F', 'Em F G']);
  assert.equal(pool(9), 'Am Bdim C Dm Em F G G7');
  assert.equal(pool(9), pool(13), 'three-note diatonic repeats the two-note diatonic chord world');
  assert.equal(pool(11), pool(14), 'three-note Schubert repeats the two-note Schubert chord world');
  assert.equal(pool(12), pool(15), 'three-note Schoenberg repeats the two-note Schoenberg chord world');
  const isSubset = (a, b) => HARMONY_STAGES[a - 1].chordPool.every(id => HARMONY_STAGES[b - 1].chordPool.includes(id));
  assert.ok(isSubset(9, 8) && isSubset(8, 10) && isSubset(10, 11) && isSubset(11, 12));
  for (const id of ['A', 'D', 'E', 'C7', 'D7', 'E7', 'A7', 'B7', 'Fm', 'Bb']) assert.ok(HARMONY_STAGES[7].chordPool.includes(id), id);
  for (const id of ['Cmaj7', 'Dm7', 'Em7', 'Fmaj7', 'Am7', 'Bhdim7']) assert.ok(HARMONY_STAGES[9].chordPool.includes(id), id);
  for (const id of ['D', 'E', 'A', 'B', 'Ab', 'Eb', 'Db', 'Ger6', 'Bdim7', 'Caug']) assert.ok(HARMONY_STAGES[10].chordPool.includes(id), id);
  for (const id of ['G9', 'Trist', 'Quart', 'G7s5', 'Daug']) {
    assert.ok(HARMONY_STAGES[11].chordPool.includes(id) && !HARMONY_STAGES[10].chordPool.includes(id), id);
  }
  // Widest asked interval: octave, ninth, tenth. The reach never shrinks within a note count.
  const widest = HARMONY_STAGES.map(s => Math.max(...[...s.moves.values()].flat().map(e => e.span)));
  assert.deepEqual([...widest], [4, 7, 8, 9, 10, 11, 12, 12, 5, 9, 11, 14, 7, 12, 16]);
  assert.deepEqual([12, 14, 16], [1, 2, 3].map(n => Math.max(...HARMONY_STAGES.filter(s => s.noteCount === n)
    .flatMap(s => [...s.edges]).map(e => e.span))));
  assert.ok(HARMONY_STAGES.every((s, i) => s.number === i + 1 && s.final === (i === 14)));
});

test('harder intervals wait for their share of a chord stage, and non-modal single notes fit their chord', () => {
  const groups = [
    [[1, 2], [3, 4]], [[5], [7]], [[7], [8]], [[8], [9]], [[9], [10]], [[10], [11]], [[6], [12]],
    [[5, 7]],
    [[1, 2, 3, 4], [5]], [[7], [8, 9]], [[6, 10, 11]], [[12], [13, 14]],
    [[1, 2, 3, 4], [5, 7]], [[6, 8, 9], [10, 11, 12]], [[13, 14], [15, 16]],
  ];
  const p = createProfile();
  p.mode = 'harmony';
  const g = new Training(p, randomSource(977));
  const seen = groups.map(() => new Set());
  let shares = new Map(), freeModal = 0, freeFirst = 0;
  for (let i = 0; i < 1200 && !p.harmony.completed; i++) {
    const task = g.current, list = groups[task.stage - 1], stage = HARMONY_STAGES[task.stage - 1];
    const share = shares.get(task.id) ?? 0, notes = task.notes ?? [task.note];
    const asked = task.notes ? task.intervals.filter(Boolean) : [task.interval].filter(Boolean);
    for (const e of asked) {
      assert.ok(e.span <= [12, 14, 16][stage.noteCount - 1], `stage ${task.stage}: ${e.span}`);
      const part = e.silent ? -1 : list.findIndex(spans => spans.includes(e.span));
      if (part > 0 && !list[0].includes(e.span)) assert.ok(share >= part / list.length - 1e-9, `stage ${task.stage}: ${e.span} at ${share}`);
      if (part >= 0) seen[task.stage - 1].add(e.span);
    }
    if (!task.notes) {
      const fits = task.chord.pcs.includes(mod(task.note.midi, 12));
      // Stage 1 is open; diatonic church mode stages (4–7) allow all diatonic scale tones over modal chords.
      if (!fits && task.stage === 1) freeFirst++;
      else if (!fits) { assert.ok(stage.modalPcs, `stage ${task.stage}: non-chord tone ${task.note.midi} over ${task.chord.id}`); freeModal++; }
    }
    for (const n of notes) g.submitKey(n.midi, .25);
    if (g.review) g.nextRound();
    if (g.current) shares = new Map([[g.current.id, stageLocalProgress(p, 'harmony')]]);
  }
  assert.ok(p.harmony.completed);
  assert.ok(freeModal > 0 && freeFirst > 0);
  seen.forEach((spans, i) => {
    const expectedSpans = groups[i].flat().sort((a, b) => a - b);
    if (expectedSpans.length <= 4) {
      assert.deepEqual([...spans].sort((a, b) => a - b), expectedSpans, 'stage ' + (i + 1));
    } else {
      assert.ok(spans.size >= Math.min(expectedSpans.length, 4), `stage ${i + 1}: saw ${[...spans]}`);
    }
  });
});

test('strict part writing prepares and resolves every dissonance in both chord courses', () => {
  const held = (v0, v1, pc) => v1.every((n, i) => mod(n, 12) !== pc || v0[i] === n);
  const heard = new Set();
  let sevenths = 0, tasks = 0;
  for (const [mode, stages] of [['harmony', [8, 9, 10, 11, 12, 14, 15]], ['chromaticHarmony', [8, 9, 10, 13]]]) {
    for (const stage of stages) for (const seed of stage === 15 ? [3, 8, 21, 34, 55, 89] : [3, 8, 21]) {
      const p = createProfile();
      p.mode = mode;
      p[mode].stage = stage;
      const g = new Training(p, randomSource(seed * 977));
      let last = null;
      for (let i = 0; i < 45 && g.stage.number === stage; i++) {
        const task = g.current, chord = HARMONY_CHORD_BY_ID.get(task.chord.id), v1 = task.chord.voices;
        const label = `${mode} ${stage}: ${last?.chord.id}[${last?.v}] -> ${chord.id}[${v1}]`;
        const flatFive = c => ['dim', 'hdim7', 'dim7'].includes(c.q) ? c.alt5 : null;
        const dissonant = c => [c.sev, c.nine, flatFive(c)].filter(pc => pc !== null && pc !== undefined);
        assert.ok(v1.every(n => chord.pcs.includes(mod(n, 12))), label);
        if (!last) assert.equal(dissonant(chord).length, 0, 'opens on a consonance');
        else if (last.chord !== chord || last.v.join() !== v1.join()) {
          assert.equal(hasVoiceParallels(last.v, v1), false, label);
          for (const pc of dissonant(chord)) assert.ok(held(last.v, v1, pc), 'unprepared ' + label);
          last.v.forEach((n, voice) => {
            const pc = mod(n, 12), d = v1[voice] - n;
            if (dissonant(last.chord).includes(pc)) assert.ok([0, -1, -2].includes(d), 'unresolved ' + label);
            if (pc === last.chord.up5) assert.ok(d === 0 || d === 1, 'raised fifth ' + label);
            if (last.chord.q === 'aug6' && pc === last.chord.lt) assert.equal(d, 1, 'augmented sixth ' + label);
            if (last.chord.q === 'aug6' && pc === last.chord.alt5) assert.equal(d, -1, 'augmented sixth ' + label);
          });
        }
        if (chord.sev !== null) sevenths++;
        if (mode === 'harmony') heard.add(chord.id);
        tasks++;
        last = { chord, v: v1 };
        for (const n of task.notes ?? [task.note]) g.submitKey(n.midi, .25);
        if (g.review) g.nextRound();
      }
    }
  }
  assert.ok(sevenths > tasks * .15, `${sevenths} of ${tasks}`);
  for (const id of ['Bdim', 'Gsdim7', 'Fr6', 'Caug', 'Ab', 'E', 'G9', 'Trist', 'Quart']) assert.ok(heard.has(id), 'never heard ' + id);
});

test('the chromatic chord course follows the same path with altered chords and ends in modulation', () => {
  const chromatic = [...CHROMATIC_HARMONY_STAGES];
  assert.deepEqual(chromatic.map(s => s.noteCount), [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 3]);
  // One altered chord joins each single-note stage: Fm, E, and the raised or lowered tone of every mode.
  chromatic.slice(1, 7).forEach((s, i) => {
    const added = s.chordPool.filter(id => !HARMONY_STAGES[i + 1].chordPool.includes(id));
    assert.deepEqual([...added], [['Fm'], ['E'], ['A'], ['D'], ['E'], ['Bb']][i]);
    assert.ok(HARMONY_STAGES[i + 1].chordPool.every(id => s.chordPool.includes(id)));
  });
  const diaMatch = [0, 1, 2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 14];
  for (const [i, s] of chromatic.entries()) {
    const plain = i < diaMatch.length ? HARMONY_STAGES[diaMatch[i]] : null;
    if (!plain) { assert.ok(s.modulating); continue; }
    assert.deepEqual([s.modulating, s.low, s.high], [false, plain.low, plain.high]);
    // Chromatic stage 8 includes the fifth (linkReach 7), whereas diatonic splits the fifth into stage 10 (stage 9 linkReach 5).
    assert.equal(s.linkReach, i === 7 ? 7 : plain.linkReach);
  }
  const widest = s => Math.max(...[...s.moves.values()].flat().map(e => e.span));
  assert.deepEqual(chromatic.map(widest), [4, 7, 8, 9, 10, 11, 12, 7, 11, 14, 7, 12, 16, 16, 16]);
  assert.ok(['Gb', 'Ebm'].every(id => !HARMONY_STAGES[14].chordPool.includes(id) && chromatic[12].chordPool.includes(id)));
  assert.deepEqual(chromatic.map(s => s.final), chromatic.map((s, i) => i === 14));
});

test('the modulation stages never settle, use every means and keep the part-writing rules', () => {
  const dominants = { C: ['G', 'G7', 'G9', 'G7b9', 'G7s5', 'G7b5'], Am: ['E', 'E7', 'E7b9'] };
  dominants.Cm = dominants.C;
  const catalogue = [...HARMONY_CHORD_BY_ID.values()];
  const readings = new Map(catalogue.map(c => [c, catalogue.filter(o =>
    o.pcs.length === c.pcs.length && o.pcs.every(pc => c.pcs.includes(pc)))]));
  const flatFive = c => ['dim', 'hdim7', 'dim7'].includes(c.q) ? c.alt5 : null;
  const dissonant = c => [c.sev, c.nine, flatFive(c)].filter(pc => pc !== null && pc !== undefined);
  // An enharmonic chord may resolve as any of the chords it can be read as.
  const resolves = (chord, v0, v1) => readings.get(chord).some(c => v0.every((n, i) => {
    const pc = mod(n, 12), d = v1[i] - n;
    return !(dissonant(c).includes(pc) && (d > 0 || d < -2)) && !(c.q === 'aug6' && (pc === c.lt && d !== 1 || pc === c.alt5 && d !== -1));
  }));
  for (const stage of [14, 15]) {
    const means = new Set(), keys = new Set();
    let free = 0, notes = 0;
    for (const seed of [5, 19, 33]) {
      const p = createProfile();
      p.mode = 'chromaticHarmony';
      p.chromaticHarmony.stage = stage;
      const g = new Training(p, randomSource(seed));
      let last = null, dwell = 0, key = '0';
      const path = [];
      for (let i = 0; i < 85; i++) {
        if (g.stage.number !== stage || g.state.completed) break;
        const task = g.current, chord = HARMONY_CHORD_BY_ID.get(task.chord.id), v1 = task.chord.voices;
        const label = `${stage}: ${last?.chord.id}[${last?.v}] -> ${chord.id}[${v1}]`;
        assert.ok(v1.every(n => chord.pcs.includes(mod(n, 12))), label);
        if (!last) assert.equal(chord.id, 'C');
        else if (last.v.join() !== v1.join()) {
          assert.equal(hasVoiceParallels(last.v, v1), false, label);
          for (const pc of dissonant(chord)) assert.ok(v1.every((n, k) => mod(n, 12) !== pc || last.v[k] === n), 'unprepared ' + label);
          assert.ok(resolves(last.chord, last.v, v1), 'unresolved ' + label);
        }
        path.push([chord, task.chord.inv]);
        dwell++;
        const reached = task.chord.reached;
        if (reached) {
          // Every new key rests on its own dominant in root position, and is left again at once.
          const [before, inv] = path.at(-2);
          assert.ok(dominants[chord.name].includes(before.name) && before.shift === chord.shift && inv === 0, 'cadence ' + label);
          assert.deepEqual([mod(v1[0], 12), task.chord.inv], [reached.tonic, 0]);
          const next = reached.tonic + (reached.minor ? 'm' : '');
          assert.notEqual(next, key);
          assert.ok(dwell >= 3 && dwell <= 9, `${dwell} chords for ${next}`);
          key = next; dwell = 0;
          keys.add(next); means.add(reached.means);
        }
        for (const n of task.notes ?? [task.note]) { notes++; if (!chord.pcs.includes(mod(n.midi, 12))) free++; }
        last = { chord, v: v1 };
        for (const n of task.notes ?? [task.note]) g.submitKey(n.midi, .25);
        if (g.review) g.nextRound();
      }
    }
    assert.deepEqual([...means].sort(), ['altered', 'aug', 'aug6', 'dim7', 'evaded', 'halfDim', 'minorSubdominant', 'neapolitan',
      'neutral', 'parallel', 'quart', 'secondaryDominant', 'sharedDominant'], 'stage ' + stage);
    assert.ok(keys.size >= 14, keys.size + ' keys');
    // Asked notes belong to the chord until the last stage sets them free.
    if (stage === 14) assert.equal(free, 0);
    else assert.ok(free > notes * .5 && free < notes * .85, `${free} of ${notes}`);
  }
  // Leaving for an earlier stage returns to C major.
  const p = createProfile();
  p.mode = 'chromaticHarmony';
  p.chromaticHarmony.stage = 14;
  const g = new Training(p, randomSource(4));
  const answer = () => { for (const n of g.current.notes ?? [g.current.note]) g.submitKey(n.midi, .25); if (g.review) g.nextRound(); };
  for (let i = 0; i < 12; i++) answer();
  assert.ok(HARMONY_CHORD_BY_ID.get(g.current.chord.id).shift);
  jumpToStage(p, 13);
  for (let i = 0; i < 12; i++) { answer(); assert.equal(HARMONY_CHORD_BY_ID.get(g.current.chord.id).shift, 0); }
});

test('chord practice leaves its unscored helper tasks after a bad streak', () => {
  for (const mode of ['harmony', 'chromaticHarmony']) {
    const p = createProfile();
    p.mode = mode;
    p[mode].stage = 11;
    const g = new Training(p, randomSource(5));
    const answer = wrong => {
      const notes = g.current.notes ?? [g.current.note];
      if (wrong) g.submitKey(notes[0].midi + (notes[0].midi < 75 ? 2 : -2), .3);
      for (const n of notes) g.submitKey(n.midi, .3);
      if (g.review) g.nextRound();
    };
    answer(false);
    for (let i = 0; i < 40; i++) answer(true);
    for (let i = 0; i < 160; i++) answer(false);
    assert.deepEqual([...p[mode].stageLog.slice(-5)], [1, 1, 1, 1, 1], mode + ' is stuck in relief');
    assert.ok(g.harmonyComfortLevel() < 3, mode);
  }
});

test('saved sixteen-stage and thirteen-stage chord courses move to the new plans', () => {
  const movesChr = [1, 2, 3, 4, 6, 7, 7, 8, 9, 9, 9, 10, 11, 12, 12, 13];
  const p2ToP3 = [1, 2, 3, 4, 5, 6, 7, 9, 11, 12, 13, 14, 15];
  const movesDia = movesChr.map(n => p2ToP3[n - 1]);
  const edge = HARMONY_STAGES[1].goals[0];
  movesChr.forEach((chrStage, i) => {
    const diaStage = movesDia[i];
    const old = createProfile();
    delete old.harmony.plan;
    Object.assign(old.harmony, {
      stage: i + 1, stageNew: 5, stageLog: [1, 1, 0], newLog: [1], peakProgress: .9, stagePeak: .4, rounds: 7,
      evidence: { all: { [edge.position]: [60] }, [i + 1]: { [edge.position]: [60] } },
      stageBackups: { 1: { stageNew: 2, stageLog: [1], newLog: [1] } },
      attempts: [{ pos: edge.position, lead: null, role: 'review', value: 1, stage: i + 1, help: false }],
    });
    old.harmony.skills[edge.keys.directions] = [1, 1];
    delete old.chromaticHarmony.plan;
    Object.assign(old.chromaticHarmony, { stage: i + 1, stageLog: [1], peakProgress: .9, regimeEvidence: { 3: ['anchored'] } });
    const p = parseProfile(JSON.stringify(old));
    assert.equal(p.harmony.stage, diaStage, 'old stage ' + (i + 1));
    assert.deepEqual([p.harmony.stageNew, p.harmony.stageLog.length, p.harmony.rounds, p.harmony.attempts[0].stage], [0, 0, 7, diaStage]);
    assert.deepEqual([...p.harmony.skills[edge.keys.directions]], [1, 1]);
    assert.deepEqual(Object.keys(p.harmony.evidence), ['all']);
    assert.equal(p.harmony.peakProgress, undefined);
    assert.deepEqual([p.chromaticHarmony.stage, p.chromaticHarmony.stageLog.length, p.chromaticHarmony.peakProgress], [chrStage, 0, undefined]);
    assert.deepEqual([...p.chromaticHarmony.regimeEvidence[3]], ['anchored']);
    // A second reload leaves the moved course alone.
    p.harmony.stageLog = [1];
    const again = parseProfile(JSON.stringify(p));
    assert.deepEqual([again.harmony.stage, again.harmony.stageLog.length], [diaStage, 1]);
  });
  // Plan 2 (13-stage diatonic) -> Plan 3 (15-stage diatonic) preserves in-stage logs and shifts stage indices.
  p2ToP3.forEach((p3Stage, i) => {
    const p2 = createProfile();
    Object.assign(p2.harmony, {
      plan: 2, stage: i + 1, stageNew: 4, stageLog: [1, 1], newLog: [1],
      evidence: { all: { [edge.position]: [60] }, [i + 1]: { [edge.position]: [60] } },
      stageBackups: { [i + 1]: { stageNew: 2, stageLog: [1], newLog: [1] } },
      attempts: [{ pos: edge.position, lead: null, role: 'review', value: 1, stage: i + 1, help: false }],
      masteredStages: i > 0 ? [1, i] : [],
    });
    const p = parseProfile(JSON.stringify(p2));
    assert.equal(p.harmony.plan, 3);
    assert.equal(p.harmony.stage, p3Stage, 'plan 2 stage ' + (i + 1));
    assert.deepEqual([p.harmony.stageNew, p.harmony.stageLog.length, p.harmony.attempts[0].stage], [4, 2, p3Stage]);
    assert.ok(p.harmony.evidence[p3Stage], 'shifted evidence key ' + p3Stage);
    assert.ok(p.harmony.stageBackups[p3Stage], 'shifted backup key ' + p3Stage);
    if (i > 0) assert.deepEqual([...p.harmony.masteredStages], i === 1 ? [1] : [1, p2ToP3[i - 1]]);
  });
  const jumped = createProfile();
  delete jumped.harmony.plan;
  Object.assign(jumped.harmony, { stage: 12, masteredStages: [1, 2, 4, 9, 10, 11] });
  assert.deepEqual([...parseProfile(JSON.stringify(jumped)).harmony.masteredStages], [1, 2, 4, 5, 11]);
  const done = createProfile();
  delete done.harmony.plan;
  Object.assign(done.harmony, { stage: 16, completed: true });
  assert.equal(overallProgress(parseProfile(JSON.stringify(done)), 'harmony'), 1);
  // A finished chromatic course continues with the added modulation stages.
  delete done.chromaticHarmony.plan;
  Object.assign(done.chromaticHarmony, { stage: 16, completed: true });
  const reopened = parseProfile(JSON.stringify(done)).chromaticHarmony;
  assert.deepEqual([reopened.stage, reopened.completed, reopened.masteredStages.length], [14, false, 13]);
  const broken = createProfile();
  delete broken.harmony.plan;
  broken.harmony.stage = 17;
  assert.throws(() => parseProfile(JSON.stringify(broken)));
});

test('harmony and chromaticHarmony graduate all stages under Schönberg voice leading and adaptive easing', () => {
  // Legacy v5 profiles without harmony fields migrate cleanly and validate pad preferences.
  const legacy = createProfile();
  delete legacy.harmony;
  delete legacy.chromaticHarmony;
  const migrated = parseProfile(JSON.stringify(legacy));
  assert.equal(migrated.harmony.stage, 1);
  assert.equal(migrated.chromaticHarmony.stage, 1);
  for (const pt of PAD_TIMBRES) {
    const p = createProfile();
    p.preferences.padTimbre = pt;
    p.preferences.padLevel = 80;
    const rt = parseProfile(JSON.stringify(p));
    assert.equal(rt.preferences.padTimbre, pt);
    assert.equal(rt.preferences.padLevel, 80);
  }

  for (const mode of ['harmony', 'chromaticHarmony']) {
    const p = createProfile();
    p.mode = mode;
    const g = new Training(p, randomSource(mode === 'harmony' ? 11 : 23));
    const seenStages = new Set();
    const seenChords = new Set();
    const seconds = new Set();
    let prevVoices = null, prevChord = null, prevInv = null, prevOb = null, prevStage = 1;
    let maxNotes = 0, minNotes = 99;
    for (let i = 0; i < 1800 && !g.state.completed; i++) {
      const task = g.current;
      const ch = task.chord;
      assert.ok(ch && ch.voices.length === 4, `${mode} stage ${task.stage}: missing 4-voice chord`);
      seenStages.add(task.stage);
      seenChords.add(ch.id);
      const notes = task.notes || [task.note];
      minNotes = Math.min(minNotes, notes.length);
      maxNotes = Math.max(maxNotes, notes.length);
      const chordTone = n => ch.pcs.includes(mod(n.midi, 12));
      const phrase = !task.notes && task.interval ? [task.interval.from, task.note] : notes;
      const hasSecond = task.notes && phrase.some((n, i) => i && Math.abs(phrase[i-1].index - n.index) === 1);
      if (task.stage === 1 || (mode === 'chromaticHarmony' && task.stage === 15)) {
        // The first stage and the chromatic final stage ask for any note of the scale.
      } else if (mode === 'harmony' && HARMONY_STAGES[task.stage - 1].modalPcs) {
        // Diatonic modal stages (4–7) allow all diatonic scale tones over modal chords.
      } else if (mode === 'chromaticHarmony' && task.stage === 5 && mod(notes[0].midi, 12) === 0 && notes.length === 1) {
        assert.equal(notes.length, 1, 'C in Mixolydian may lie over any chord');
      } else if (mode === 'harmony' && hasSecond) {
        assert.ok(phrase.some(chordTone), 'A second needs at least one chord tone');
        if (!notes.every(chordTone)) seconds.add(notes.length);
      } else {
        assert.ok(notes.every(chordTone), `${mode} stage ${task.stage}: non-chord tone without a second in ${ch.id}`);
      }
      if (mode === 'harmony') assert.ok(notes.every(n => NATURAL_PCS.has(mod(n.midi, 12))));
      if (prevVoices && prevStage === task.stage && !(prevChord === ch.id && prevInv === ch.inv)) {
        assert.equal(hasVoiceParallels(prevVoices, ch.voices), false,
          `${mode} stage ${task.stage}: parallel 5th/8ve or crossing ${prevChord}[${prevVoices}] -> ${ch.id}[${ch.voices}]`);
      }
      if (prevStage === task.stage) {
        if (prevOb === 'cadential64') assert.ok(['G', 'G7', 'E', 'E7'].includes(ch.id), `Cadential 6/4 must resolve to V/V7, got ${ch.id}`);
        if (prevOb === 'resolve42') assert.equal(ch.inv, 1, `4/2 chord must resolve to 1st inversion, got inv ${ch.inv}`);
        if (prevOb === 'pedal64') assert.equal(mod(ch.voices[0], 12), mod(prevVoices[0], 12), `Pedal 6/4 must keep bass`);
      }
      prevVoices = ch.voices; prevChord = ch.id; prevInv = ch.inv; prevOb = ch.obligation; prevStage = task.stage;
      for (const n of notes) g.submitKey(n.midi, .25);
      if (g.review) g.nextRound();
    }
    assert.ok(g.state.completed, `${mode} did not complete (stuck at stage ${g.stage.number})`);
    assert.equal(seenStages.size, 15);
    assert.equal(minNotes, 1);
    assert.equal(maxNotes, 3);
    if (mode === 'harmony') {
      assert.deepEqual([...seconds].sort(), [2, 3]);
      assert.ok(!seenChords.has('Gb') && !seenChords.has('Ebm'));
    } else {
      assert.ok([...seenChords].some(id => id.includes('@')), 'chromaticHarmony should leave C major');
    }
    assert.equal(completionTarget(g.takeEvents().find(e => e.type === 'complete')), mode === 'harmony' ? 'chromatic' : null);
    assert.equal(overallProgress(parseProfile(JSON.stringify(p)), mode), 1);
  }

  // Adaptive harmonic easing: misses in a complex stage fall back to C major root, then alternate primary triads
  const pEase = createProfile();
  pEase.mode = 'harmony';
  pEase.harmony.stage = 14;
  const gEase = new Training(pEase, randomSource(71));
  // Solve anchor
  for (const n of (gEase.current.notes || [gEase.current.note])) gEase.submitKey(n.midi, .25);
  // Miss two tasks in the same round -> comfortLevel = 3 -> anchors to C major root (or leaves C if already on C, then returns)
  let prevMissChord = null;
  for (let m = 0; m < 2; m++) {
    const t = gEase.current;
    prevMissChord = t.chord;
    const notes = t.notes || [t.note];
    gEase.submitKey(notes[0].midi + 2, .3);
    for (const n of notes) gEase.submitKey(n.midi, .3);
  }
  assert.equal(gEase.harmonyComfortLevel(), 3);
  if (prevMissChord.id === 'C') {
    assert.equal(prevMissChord.inv, 0, 'Earlier easing onto C major should use root position');
    assert.notEqual(gEase.current.chord.id, 'C', 'Consecutive recovery task must change away from C major');
    const tAway = gEase.current, nAway = tAway.notes || [tAway.note];
    gEase.submitKey(nAway[0].midi + 2, .3);
    for (const n of nAway) gEase.submitKey(n.midi, .3);
    if (gEase.review) gEase.nextRound();
  }
  assert.equal(gEase.current.chord.id, 'C', 'Severe struggle in harmony mode should anchor back to C major');
  assert.equal(gEase.current.chord.inv, 0, 'Severe struggle should use root position');
  // Next severe-struggle task must leave C major instead of repeating C back-to-back
  const tC = gEase.current, nC = tC.notes || [tC.note];
  gEase.submitKey(nC[0].midi + 2, .3);
  for (const n of nC) gEase.submitKey(n.midi, .3);
  if (gEase.review) gEase.nextRound();
  assert.notEqual(gEase.current.chord.id, 'C', 'Consecutive recovery task must change away from C major');
});

// Plays one task. A mistake first plays a wrong key at the given note, then the whole motif again.
function playMotif(g, wrongAt = -1) {
  const task = g.current, midis = (task.notes ?? [task.note]).map(n => n.midi);
  if (wrongAt >= 0) {
    for (const midi of midis.slice(0, wrongAt)) g.submitKey(midi, .6);
    const target = midis[wrongAt];
    g.submitKey(target + 2 === midis[wrongAt - 1] ? target - 2 : target + 2, .6);
  }
  for (const midi of midis) g.submitKey(midi, .6);
  assert.notEqual(g.current, task, `motif ${midis} was not finished`);
  if (g.review) g.nextRound();
  return midis;
}

test('every three-note chord stage always asks for exactly three notes', () => {
  for (const [mode, stages] of [['harmony', HARMONY_STAGES], ['chromaticHarmony', CHROMATIC_HARMONY_STAGES]]) {
    const three = stages.filter(s => s.noteCount === 3).map(s => s.number);
    assert.ok(three.length >= 3);
    for (const stage of three) {
      const later = (mode === 'harmony' ? ['3:5', '4:7', '5:9', '7:12', '9:16'] : ['5', '7', '9', '12', '16']);
      let p = createProfile();
      p.mode = mode;
      // Arrive from the last two-note stage in the middle of a course.
      jumpToStage(p, three[0] - 1, mode);
      let g = new Training(p, randomSource(stage * 7));
      for (let i = 0; i < 7; i++) assert.equal(playMotif(g).length, 2);
      jumpToStage(p, stage, mode);
      g = new Training(p, randomSource(stage * 11));
      const chance = randomSource(stage * 13);
      const ask = when => {
        const midis = (g.current.notes ?? [g.current.note]).map(n => n.midi);
        const label = `${mode} stage ${stage} ${when} (${g.current.role}): ${midis}`;
        assert.equal(midis.length, 3, label);
        assert.ok(midis[0] !== midis[1] && midis[1] !== midis[2], label);
        assert.equal(g.playableStage.noteCount, 3, label);
        playMotif(g, chance() < .35 ? Math.floor(chance() * 3) : -1);
      };
      for (let i = 0; i < 18; i++) ask('with mistakes');
      for (const key of later) {
        if (!toggleIntervalBoost(p, key, mode)) continue;
        g.syncBoosts();
        for (let i = 0; i < 6; i++) ask(`in focus ${key}`);
        clearIntervalBoosts(p, mode);
        g.syncBoosts();
      }
      p = parseProfile(JSON.stringify(p));
      g = new Training(p, randomSource(stage * 17));
      for (let i = 0; i < 6; i++) ask('after reloading');
      p.mode = 'diatonic';
      playMotif(new Training(p, randomSource(3)));
      p.mode = mode;
      g = new Training(p, randomSource(stage * 19));
      for (let i = 0; i < 6; i++) ask('after a mode switch');
    }
    // The regular step from two notes to three happens between two rounds.
    const p = createProfile();
    p.mode = mode;
    jumpToStage(p, three[0] - 1, mode);
    const g = new Training(p, randomSource(5));
    while (g.round.length < 5) playMotif(g);
    for (const note of g.current.notes) g.submitKey(note.midi, .6);
    assert.ok(g.review);
    g.changeStage(three[0], 'advance');
    g.nextRound();
    assert.equal(g.current.notes.length, 3, `${mode}: first motif after the advance`);
  }
});

test('three-note stage 13 grows smoothly from close motifs to single fourths and fifths', () => {
  // A learner who arrives with proven skills from the two-note stages must get the same gentle start.
  const carried = createProfile();
  carried.mode = 'harmony';
  jumpToStage(carried, 9, 'harmony');
  const before = new Training(carried, randomSource(77));
  for (let i = 0; i < 200 && before.stage.number < 13; i++) playMotif(before);
  assert.equal(before.stage.number, 13);
  const saved = JSON.stringify(carried);
  for (const arrival of ['fresh', 'carried']) {
    const quarters = [[], [], [], []];
    for (let seed = 1; seed <= 14; seed++) {
      const p = arrival === 'fresh' ? createProfile() : parseProfile(saved);
      p.mode = 'harmony';
      jumpToStage(p, 13, 'harmony');
      const g = new Training(p, randomSource(seed * 911));
      const spans = [];
      while (g.stage.number === 13 && spans.length < 40) {
        const m = playMotif(g);
        spans.push([Math.abs(m[1] - m[0]), Math.abs(m[2] - m[1])]);
      }
      assert.ok(spans.length >= 18 && spans.length <= 30, `${arrival} ${seed}: ${spans.length} tasks`);
      spans.forEach((legs, i) => quarters[Math.floor(4 * i / spans.length)].push(legs));
    }
    const largest = quarters.map(list => list.map(legs => Math.max(...legs)).sort((a, b) => a - b));
    const average = largest.map(list => list.reduce((sum, v) => sum + v, 0) / list.length);
    const share = largest.map(list => list.filter(v => v >= 5).length / list.length);
    const fifths = largest.map(list => list.filter(v => v >= 7).length / list.length);
    const info = `${arrival}: mean ${average.map(v => v.toFixed(2))}, fourths ${share.map(v => v.toFixed(2))}, fifths ${fifths.map(v => v.toFixed(2))}`;
    assert.equal(share[0], 0, info);
    assert.equal(fifths[1], 0, info);
    assert.ok(share[1] > 0 && share[1] < .35 && share[2] < .6 && share[3] > .4, info);
    assert.ok(fifths[2] < .3 && fifths[3] > .1 && fifths[3] < .55, info);
    for (let q = 1; q < 4; q++) assert.ok(average[q] - average[q - 1] > -.3 && average[q] - average[q - 1] < 1.5, info);
    const doubles = quarters.flat().filter(legs => Math.min(...legs) >= 5).length;
    assert.ok(doubles <= quarters.flat().length * .02, `${arrival}: ${doubles} motifs with two leaps`);
  }
  // An uneven player still meets the fourths and fifths and leaves the stage. Corrections must not hold them back.
  const lengths = [];
  for (let seed = 1; seed <= 12; seed++) {
    const p = parseProfile(saved), slip = randomSource(seed * 53);
    const g = new Training(p, randomSource(seed * 37));
    let tasks = 0;
    for (; g.stage.number === 13 && tasks < 150; tasks++) playMotif(g, slip() < .12 ? Math.floor(slip() * 3) : -1);
    lengths.push(tasks);
  }
  lengths.sort((a, b) => a - b);
  assert.ok(lengths[6] <= 75 && lengths[9] < 150, `tasks with 12 % mistakes: ${lengths}`);
  // Mistakes turn the clock back a little.
  const p = createProfile();
  p.mode = 'harmony';
  jumpToStage(p, 13, 'harmony');
  const g = new Training(p, randomSource(4));
  for (let i = 0; i < 15; i++) playMotif(g);
  const share = g.motifShare;
  playMotif(g, 1);
  assert.ok(share > .4 && g.motifShare < share && g.motifShare > share - .25, `${share} -> ${g.motifShare}`);
});

test('harmony chord randomization avoids root-lock and stages scale proportionally without 2-round skips', () => {
  let rootHits = 0, totalNotes = 0;
  const seenChords = new Set();
  const seqs = [];
  for (const seed of [137, 274, 411, 548, 685]) {
    const p = createProfile();
    p.mode = 'harmony';
    jumpToStage(p, 8, 'harmony');
    const g = new Training(p, randomSource(seed));
    let scored = 0;
    const seq = [];
    for (let i = 0; i < 60 && g.stage.number === 8; i++) {
      const t = g.current;
      const ch = HARMONY_CHORD_BY_ID.get(t.chord.id);
      if (t.role !== 'start') {
        scored++;
        seq.push(ch.id);
        seenChords.add(ch.id);
        totalNotes++;
        if (mod(t.note.midi, 12) === ch.root) rootHits++;
      }
      g.submitKey(t.note.midi, .4);
      if (g.review) g.nextRound();
    }
    assert.ok(scored >= 14, `harmony stage 8 finished too quickly in ${scored} tasks`);
    assert.equal(g.stage.number, 9);
    seqs.push(seq);
  }
  assert.ok(rootHits / totalNotes < .42, `harmony stage 8 root-lock too high: ${rootHits}/${totalNotes}`);
  assert.ok(seenChords.size >= 14, `harmony stage 8 chord variety too narrow: ${seenChords.size}/18`);
  let same = 0, pairs = 0;
  for (let a = 0; a < seqs.length; a++) for (let b = a + 1; b < seqs.length; b++) {
    for (let k = 0; k < 8; k++) { pairs++; if (seqs[a][k] === seqs[b][k]) same++; }
  }
  assert.ok(same / pairs < .25, `harmony stage 8 chord progression too deterministic: ${same}/${pairs}`);

  // Later harmony & chromaticHarmony stages never complete in <= 10 phrases and never stall in part 1.
  for (const [mode, stageNum, minTasks, maxTasks] of [
    ['harmony', 13, 18, 30],
    ['harmony', 14, 20, 35],
    ['chromaticHarmony', 9, 18, 40],
    ['chromaticHarmony', 10, 18, 40],
    ['chromaticHarmony', 14, 30, 50],
  ]) {
    const p = createProfile();
    p.mode = mode;
    jumpToStage(p, stageNum, mode);
    const g = new Training(p, randomSource(313 + stageNum * 29));
    let tasks = 0;
    for (let i = 0; i < 80 && g.stage.number === stageNum; i++) {
      const t = g.current;
      if (t.role !== 'start') tasks++;
      for (const n of t.notes ?? [t.note]) g.submitKey(n.midi, .4);
      if (g.review) g.nextRound();
    }
    assert.ok(tasks >= minTasks && tasks <= maxTasks,
      `${mode} stage ${stageNum}: expected ${minTasks}..${maxTasks} tasks, got ${tasks}`);
  }
});

test('80s chord pad renders warm low-passed audio and preserves pitch detection across speaker rooms', () => {
  // 1. Pad presets render finite, smooth, low-passed waveforms that decay gently to silence.
  for (const preset of PAD_TIMBRES) {
    const buf = renderPadChord([48, 55, 60, 64], preset, rate, 2.4);
    assert.ok(buf.length >= Math.floor(rate * 2.4));
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      assert.ok(Number.isFinite(buf[i]), `${preset}: non-finite sample`);
      if (Math.abs(buf[i]) > peak) peak = Math.abs(buf[i]);
    }
    assert.ok(peak > .5 && peak <= .92, `${preset}: peak=${peak}`);
    // Soft onset with zero loud attack overshoot: early attack window must stay softer than steady sustain.
    const rmsOf = (s0, s1) => {
      const a = Math.max(0, Math.floor(s0 * rate)), b = Math.min(buf.length, Math.floor(s1 * rate));
      let e = 0;
      for (let i = a; i < b; i++) e += buf[i] * buf[i];
      return Math.sqrt(e / Math.max(1, b - a));
    };
    const earlyRms = rmsOf(0, .06);
    const attackEndRms = rmsOf(.12, .24);
    const sustainRms = rmsOf(.45, 1.15);
    assert.ok(earlyRms < sustainRms * .45, `${preset}: onset starts too abruptly (${earlyRms} vs sustain ${sustainRms})`);
    assert.ok(attackEndRms <= sustainRms * 1.15, `${preset}: attack overshoots sustain (${attackEndRms} vs ${sustainRms})`);
    // Tail fades cleanly to silence
    let tailRms = 0;
    const tailN = Math.round(rate * .05);
    for (let i = buf.length - tailN; i < buf.length; i++) tailRms += buf[i] * buf[i];
    assert.ok(Math.sqrt(tailRms / tailN) < .015, `${preset}: tail did not fade cleanly`);
  }

  // 2. Acoustic room simulation: 0 false positives from pad alone AND accurate detection of piano notes over active pad!
  const hop = Math.round(ANALYSIS_INTERVAL * rate);
  const readLerp = (buf, pos) => {
    const idx = Math.floor(pos);
    if (idx < 0 || idx >= buf.length) return 0;
    const f = pos - idx;
    return (buf[idx] || 0) * (1 - f) + (buf[idx + 1] || 0) * f;
  };
  const applyRoom = (refSig, room) => {
    const out = new Float32Array(refSig.length);
    if (!room.taps.length) return out;
    for (let i = 0; i < refSig.length; i++) {
      let s = 0;
      for (const [delay, gain] of room.taps) {
        const idx = i - delay * rate;
        if (idx >= 0) s += gain * readLerp(refSig, idx);
      }
      if (room.saturation) s = room.saturation * Math.tanh(s / room.saturation);
      if (room.asymmetric) s = s + 4 * s * s;
      out[i] = s;
    }
    return out;
  };
  const runPadCase = ({ room, calRoom = true, cancelCue = calRoom, preset = 'juno', padVoices, cueMidis, playerNotes = [], stepBack = false, asks = false, onFrame = null }) => {
    const tracker = new PitchTracker(rate);
    tracker.configure({ ...DEFAULT_PREFERENCES, echoCanceller: calRoom, speakerGuard: true, pilotSignal: false });
    if (calRoom) {
      const sweep = renderCalibration(rate);
      const s0 = .06, e0 = s0 + sweep.length / rate, n0 = Math.ceil((e0 + .65) * rate);
      const r0 = new Float32Array(n0); r0.set(sweep, Math.round(s0 * rate));
      const m0 = applyRoom(r0, room);
      tracker.beginCalibration({ start: s0, end: e0, samples: sweep, referenceRate: rate, gain: 1 });
      for (let i = CAPTURE_SIZE; i <= n0; i += hop) {
        tracker.process(m0.subarray(i - CAPTURE_SIZE, i), i / rate, r0.subarray(Math.max(0, i - tracker.canceller.refRingSize), i));
        if (!tracker.canceller.calibration) break;
      }
    }
    const anc = renderAnchorCalibration(rate, SOUND.pure, false);
    const sa = 2.0, na = Math.ceil((sa + anc.length / rate + .5) * rate);
    const ra = new Float32Array(na); ra.set(anc, Math.round(sa * rate));
    const ma = applyRoom(ra, room);
    tracker.beginAnchorCalibration({ start: sa, gain: 1 });
    for (let i = Math.round((sa - .02) * rate) + CAPTURE_SIZE; i <= na; i += hop) {
      tracker.process(ma.subarray(i - CAPTURE_SIZE, i), i / rate, null);
      if (!tracker.anchorCalibration) break;
    }
    const tCue = 5.0, tOrigin = 4.5, totalN = Math.ceil(3.2 * rate);
    const padSamples = renderPadChord(padVoices, preset, rate, 3.0);
    const pGain = padGain(65);
    const padStart = tCue - .04;
    const cueSamples = renderReference(
      midiToHz(cueMidis[0]), SOUND.pure, rate, .20, .045, null,
      cueMidis[1] ? midiToHz(cueMidis[1]) : null, .085,
      cueMidis[2] ? midiToHz(cueMidis[2]) : null
    );
    // PracticeAudio takes the pad back to 40 % and then 20 % while it listens.
    const asked = tCue - padStart + cueSamples.length / rate - .045;
    const back = t => !stepBack || t < asked ? 1 : t < asked + .3 ? 1 - (t - asked) * 4 / 3 : .6;
    const ref = new Float32Array(totalN);
    const co = Math.round((tCue - tOrigin) * rate), po = Math.round((padStart - tOrigin) * rate);
    for (let i = 0; i < cueSamples.length && co + i < totalN; i++) ref[co + i] += cueSamples[i];
    for (let i = 0; i < padSamples.length && po + i < totalN; i++) ref[po + i] += padSamples[i] * pGain * back(i / rate);
    const mic = applyRoom(ref, room);
    let rng = 12345;
    for (let i = 0; i < totalN; i++) {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      mic[i] += ((rng / 4294967296) - .5) * .0004;
    }
    for (const pn of playerNotes) {
      const st = pn.start - tOrigin, hold = pn.hold ?? .55, lvl = pn.level ?? .063;
      const hz = midiToHz(pn.midi);
      for (let i = Math.max(0, Math.floor(st * rate)); i < Math.min(totalN, Math.ceil((st + hold) * rate)); i++) {
        const age = i / rate - st;
        const env = Math.min(1, age / .009, (hold - age) / .017) * Math.exp(-1.3 * age);
        const ph = hz * age;
        mic[i] += lvl * env * (.68 * Math.sin(2 * Math.PI * ph) + .32 * Math.sin(2 * Math.PI * 2.0004 * ph) +
          .19 * Math.sin(2 * Math.PI * 3.001 * ph) + .10 * Math.sin(2 * Math.PI * 4.003 * ph));
      }
    }
    tracker.setPad({
      start: padStart, end: padStart + padSamples.length / rate, attackEnd: padStart + .15,
      latency: room.latency ?? 0, voices: padVoices, freqs: padVoices.map(midiToHz),
      reference: padSamples, referenceRate: rate, referenceGain: 1, padGain: pGain,
    });
    tracker.cue({
      start: tCue, end: tCue + cueSamples.length / rate, frequencies: [midiToHz(cueMidis[0])],
      latency: room.latency ?? 0, base: midiToHz(cueMidis[0]),
      reference: cueSamples, referenceRate: rate, referenceGain: 1,
      strictEcho: false, listenGapMs: 220, echoCanceller: cancelCue, pureCue: true,
      secondBase: cueMidis[1] ? midiToHz(cueMidis[1]) : null,
      thirdBase: cueMidis[2] ? midiToHz(cueMidis[2]) : null,
    });
    const commits = [];
    let partIdx = 0;
    if (asks) tracker.expects = cueMidis[0];
    for (let i = CAPTURE_SIZE; i <= totalN; i += hop) {
      const t = tOrigin + i / rate;
      const refStart = Math.max(0, i - tracker.canceller.refRingSize);
      let rs = ref.subarray(refStart, i);
      if (rs.length < tracker.canceller.refRingSize) {
        const padded = new Float32Array(tracker.canceller.refRingSize);
        padded.set(rs, padded.length - rs.length);
        rs = padded;
      }
      const ob = tracker.process(mic.subarray(i - CAPTURE_SIZE, i), t, rs);
      if (onFrame && tracker.prompt.gateOpen) { onFrame(tracker, t); continue; }
      if (!tracker.prompt.gateOpen || ob.midi === undefined) continue;
      const target = cueMidis[Math.min(partIdx, cueMidis.length - 1)];
      if (cueMidis.length > 1 && tracker.pairOverlap(t, target, ob.midi, DEFAULT_PREFERENCES)) continue;
      const dec = responseDecision(target, ob.midi, ob.stableFor, ob.strongAttack, DEFAULT_PREFERENCES);
      if (dec === 'correct' || dec === 'wrong') {
        commits.push({ midi: Math.round(ob.midi), dec });
        tracker.commit(ob.midi);
        if (dec === 'correct') partIdx++;
        if (asks) tracker.expects = cueMidis[partIdx] ?? null;
      }
    }
    return commits;
  };

  const roomCases = [
    ['headphones', rooms.headphones, true],
    ['laptop', rooms.laptop, true],
    ['clipped', rooms.clipped, true],
    ['asymmetric', rooms.asymmetric, true],
    ['laptop-uncal', rooms.laptop, false],
  ];
  // Pad alone: zero false triggers across all rooms and chord types
  for (const [rName, room, calRoom] of roomCases) {
    for (const [voices, cue] of [[[48, 55, 60, 64], 64], [[43, 50, 53, 59], 65], [[44, 51, 54, 60], 60]]) {
      const fp = runPadCase({ room, calRoom, padVoices: voices, cueMidis: [cue] });
      assert.equal(fp.length, 0, `${rName} voices=${voices} self-triggered: ${JSON.stringify(fp)}`);
    }
  }
  // Piano strikes over active pad: unison, soft piano, wrong note, and 2-/3-note phrases
  for (const [rName, room, calRoom] of roomCases) {
    const uni = runPadCase({ room, calRoom, padVoices: [48, 55, 60, 64], cueMidis: [64], playerNotes: [{ midi: 64, start: 5.7 }] });
    assert.deepEqual(uni, [{ midi: 64, dec: 'correct' }], `${rName} unison E4: ${JSON.stringify(uni)}`);

    const soft = runPadCase({ room, calRoom, padVoices: [48, 55, 60, 64], cueMidis: [64], playerNotes: [{ midi: 64, start: 5.7, level: .028 }] });
    assert.deepEqual(soft, [{ midi: 64, dec: 'correct' }], `${rName} soft unison E4: ${JSON.stringify(soft)}`);

    const wrong = runPadCase({ room, calRoom, padVoices: [48, 55, 60, 64], cueMidis: [64], playerNotes: [{ midi: 65, start: 5.7 }] });
    assert.deepEqual(wrong, [{ midi: 65, dec: 'wrong' }], `${rName} wrong F4 over C: ${JSON.stringify(wrong)}`);

    const pair = runPadCase({ room, calRoom, padVoices: [48, 55, 60, 64], cueMidis: [60, 67],
      playerNotes: [{ midi: 60, start: 5.9, hold: .4 }, { midi: 67, start: 6.45, hold: .5 }] });
    assert.deepEqual(pair, [{ midi: 60, dec: 'correct' }, { midi: 67, dec: 'correct' }], `${rName} 2-note over C: ${JSON.stringify(pair)}`);

    const triple = runPadCase({ room, calRoom, padVoices: [48, 55, 60, 64], cueMidis: [60, 64, 67],
      playerNotes: [{ midi: 60, start: 6.1, hold: .35 }, { midi: 64, start: 6.6, hold: .35 }, { midi: 67, start: 7.1, hold: .45 }] });
    assert.deepEqual(triple, [{ midi: 60, dec: 'correct' }, { midi: 64, dec: 'correct' }, { midi: 67, dec: 'correct' }], `${rName} 3-note over C: ${JSON.stringify(triple)}`);

    // PracticeAudio disables cue cancellation over a pad even after calibration.
    const livePad = { room, calRoom, cancelCue: false, stepBack: true, padVoices: [48, 55, 60, 64] };
    if (room.saturation) {
      assert.deepEqual(runPadCase({ ...livePad, cueMidis: [64] }), [], `${rName}: distorted pad answered itself`);
      // A normal stroke. In the worst of these rooms a much softer one drowns in the audible pad.
      const playedE = runPadCase({ ...livePad, cueMidis: [64], playerNotes: [{ midi: 64, start: 5.7, level: .06 }] });
      assert.deepEqual(playedE, [{ midi: 64, dec: 'correct' }], `${rName}: E over distorted pad`);
    }
    // D and F are outside C major's triad. E is the only chord tone.
    const steps = runPadCase({ ...livePad, cueMidis: [62, 64, 65],
      playerNotes: [{ midi: 62, start: 6.1, hold: .35 }, { midi: 64, start: 6.6, hold: .35 }, { midi: 65, start: 7.1, hold: .45 }] });
    assert.deepEqual(steps, [62, 64, 65].map(midi => ({ midi, dec: 'correct' })), `${rName} seconds over C: ${JSON.stringify(steps)}`);
  }
  // The first note rings on and hides the fundamental of a soft second one a semitone above.
  // The app tells the tracker which note it asks for, and only that note may be found this way.
  for (const [rName, room, calRoom] of roomCases.filter(([name]) => name.startsWith('laptop'))) {
    const next = (midi, after) => runPadCase({ room, calRoom, cancelCue: false, stepBack: true, asks: true,
      padVoices: [48, 55, 60, 64], cueMidis: [59, 60],
      playerNotes: [{ midi: 59, start: 5.9, hold: 1.4 }, { midi, start: 5.9 + after, hold: .6, level: .03 }] });
    for (const after of [.2, .45]) {
      const heard = next(60, after);
      assert.deepEqual(heard, [{ midi: 59, dec: 'correct' }, { midi: 60, dec: 'correct' }],
        `${rName}: soft second note ${after} s after a ringing one: ${JSON.stringify(heard)}`);
    }
    const other = next(62, .32);
    assert.equal(other.filter(c => c.dec === 'correct').length, 1, `${rName}: another second note was accepted: ${JSON.stringify(other)}`);
    if (rName !== 'laptop') continue;
    // The piano model also reports swelling pad notes and octaves. Let it claim the asked note all the time.
    const claimed = (asked, playerNotes) => {
      let answers = 0;
      runPadCase({ room, calRoom, cancelCue: false, stepBack: true, asks: true, padVoices: [48, 55, 60, 64], cueMidis: [asked], playerNotes,
        onFrame: (tracker, t) => { if (tracker.overPad(t) && tracker.answersOverPad(asked, t - .2, t)) answers++; } });
      return answers;
    };
    for (const asked of [60, 72]) assert.equal(claimed(asked, []), 0, `${rName}: the pad and the piano model answered ${asked}`);
    assert.equal(claimed(76, [{ midi: 64, start: 5.9 }]), 0, `${rName}: the octave above the played note was accepted`);
    assert.ok(claimed(64, [{ midi: 64, start: 5.9, level: .03 }]) > 0, `${rName}: a soft right note found no support`);
  }
});

test('a phone that turns its own microphone down after every cue does not make the pad a new note', () => {
  const MicLevel = runInContext('MicLevel', context), rate = 12000, hop = Math.round(ANALYSIS_INTERVAL * rate), refSize = 9600;
  // A chord, the room noise and a level control as recorded on a ThinkPhone in Chrome.
  const chord = [48, 55, 60, 64].map(midiToHz), n = 14 * rate, ref = new Float32Array(n), room = new Float32Array(n), down = new Float32Array(n);
  let rng = 4711;
  for (let i = 0; i < n; i++) {
    const t = i / rate, since = t < 2 ? 9 : (t - 2) % 4;
    for (const f of chord) ref[i] += .05 * Math.sin(2 * Math.PI * f * t);
    rng = (rng * 1664525 + 1013904223) >>> 0;
    room[i] = ((rng / 4294967296) - .5) * .002;
    down[i] = 10 ** (-(since < .1 ? since * 200 : since < 1 ? 20 : since < 1.4 ? 50 * (1.4 - since) : 0) / 20);
  }
  const run = (padFalls, noiseFalls) => {
    const level = new MicLevel(rate), mic = ref.map((x, i) => .4 * x * (padFalls ? down[i] : 1) + room[i] * (noiseFalls ? down[i] : 1));
    let touched = 0, worst = 0;
    for (let end = refSize; end < n; end += hop) {
      const input = mic.subarray(end - CAPTURE_SIZE, end), out = level.steady(input, ref.subarray(end - refSize, end), end / rate);
      if (out !== input) touched++;
      if (end < 7 * rate) continue;
      let heard = 0, sent = 0;
      for (let i = CAPTURE_SIZE / 2; i < CAPTURE_SIZE; i++) { heard += out[i] ** 2; sent += (.4 * ref[end - CAPTURE_SIZE + i]) ** 2; }
      worst = Math.max(worst, Math.abs(10 * Math.log10(heard / sent)));
    }
    return { touched, worst };
  };
  const phone = run(true, true);
  assert.ok(phone.touched > 100 && phone.worst < 5, `The level control of 20 dB must shrink below 5 dB: ${JSON.stringify(phone)}`);
  assert.equal(run(false, false).touched, 0, 'A steady microphone stays untouched');
  assert.equal(run(false, true).touched, 0, 'A noise that stops on its own says nothing about the microphone');
  assert.equal(run(true, false).touched, 0, 'A pad that fades on its own is no level control');
});

test('the trained listener hears a quiet strike over the pad, but neither the pad nor a neighbouring note', () => {
  const NoteEar = runInContext('NoteEar', context), sure = runInContext('EAR_SURE', context), rate = 12000;
  const hop = Math.round(ANALYSIS_INTERVAL * rate), refSize = 9600, delay = .06, n = 7 * rate;
  const strikes = [[67, 2.5], [74, 4], [62, 5.5]], ref = new Float32Array(n), mic = new Float32Array(n);
  let rng = 4711;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    for (const midi of [48, 55, 60, 64]) for (let h = 1; h <= 4; h++) ref[i] += .02 / h ** 2 * Math.sin(2 * Math.PI * h * midiToHz(midi) * t);
    rng = (rng * 1664525 + 1013904223) >>> 0;
    mic[i] = ((rng / 4294967296) - .5) * .001;
    const from = i - Math.round(delay * rate);
    if (from >= 0) mic[i] += .5 * ref[from];
    for (const [midi, on] of strikes) if (t > on) for (let h = 1; h <= 5; h++) {
      mic[i] += .02 / h ** 1.3 * Math.min(1, (t - on) / .004) * Math.exp(-(t - on) * (2 + h)) * Math.sin(2 * Math.PI * h * midiToHz(midi) * (t - on));
    }
  }
  const ear = new NoteEar(rate), best = strikes.map(() => ({ own: -Infinity, near: -Infinity }));
  let alone = -Infinity;
  for (let end = refSize; end < n; end += hop) {
    const time = end / rate;
    ear.hear(mic.subarray(end - CAPTURE_SIZE, end), ref.subarray(end - refSize, end), delay, time);
    if (!ear.ready) continue;
    const at = strikes.findLastIndex(([, on]) => time > on), since = at < 0 ? Infinity : time - strikes[at][1];
    if (since < .25) {
      const midi = strikes[at][0];
      best[at].own = Math.max(best[at].own, ear.steady(midi));
      for (const step of [-2, -1, 1, 2]) best[at].near = Math.max(best[at].near, ear.steady(midi + step));
    } else if (since > .6) for (let midi = 53; midi <= 84; midi++) {
      // The struck note itself may ring on for a while.
      if (since > 1.2 || midi !== strikes[at][0]) alone = Math.max(alone, ear.steady(midi));
    }
  }
  for (const { own, near } of best) assert.ok(own > sure && own > near + 2, JSON.stringify(best));
  assert.ok(alone < 0, `The pad alone must never sound like a strike: ${alone}`);
  // After a gap the time before is unknown.
  ear.hear(mic.subarray(0, CAPTURE_SIZE), ref.subarray(0, refSize), delay, 9);
  assert.equal(ear.ready, false);
});

test('the listener takes the pad out of the microphone, also when its level or the delay changes', () => {
  const NoteEar = runInContext('NoteEar', context), rate = 12000, hop = Math.round(ANALYSIS_INTERVAL * rate), refSize = 9600, n = 8 * rate;
  const pad = [48, 55, 60, 64, 67, 71], ref = new Float32Array(n), mic = new Float32Array(n), way = .06;
  // The microphone hears the pad 60 ms later, turned by the room for every pitch, twice as loud
  // from the 4th second on, and from the 6th second on somebody strikes a note of the pad.
  for (let i = 0; i < n; i++) {
    const t = i / rate, gain = t < 4 ? .3 : .6;
    for (const [k, midi] of pad.entries()) for (let h = 1; h <= 3; h++) {
      const w = 2 * Math.PI * h * midiToHz(midi), swell = 1 + .3 * Math.sin(1.7 * t + k);
      ref[i] += .02 / h ** 2 * swell * Math.sin(w * t);
      if (t > way) mic[i] += gain * .02 / h ** 2 * swell * Math.sin(w * (t - way) + midi + Math.round(12 * Math.log2(h)));
    }
    if (t > 6) for (let h = 1; h <= 4; h++) mic[i] += .004 / h ** 1.3 * Math.min(1, (t - 6) / .004) * Math.exp(-(t - 6) * (2 + h)) * Math.sin(2 * Math.PI * h * midiToHz(64) * (t - 6));
  }
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
  const run = shift => {
    const ear = new NoteEar(rate), at = midi => midi - ear.low;
    const taken = { steady: [], louder: [] }, strike = { mic: [], rest: [] }, before = { mic: [], rest: [] };
    for (let end = refSize; end < n; end += hop) {
      const time = end / rate, delay = time < 3 ? way : shift;
      ear.hear(mic.subarray(end - CAPTURE_SIZE, end), ref.subarray(end - refSize, end), delay, time);
      const row = time > 3.2 && time < 4 ? taken.steady : time > 4.27 && time < 4.4 ? taken.louder : null;
      if (row) for (const midi of pad) row.push(ear.mic[at(midi)] - ear.rest[at(midi)]);
      const part = time > 5.5 && time < 6 ? before : time > 6.12 && time < 6.25 ? strike : null;
      if (part) for (const key of ['mic', 'rest']) part[key].push(ear[key][at(64)]);
    }
    return { steady: middle(taken.steady), louder: middle(taken.louder), mic: middle(strike.mic) - middle(before.mic), rest: middle(strike.rest) - middle(before.rest) };
  };
  for (const shift of [way, way + .004]) {
    const result = run(shift), text = JSON.stringify(result);
    assert.ok(result.steady > 25, `The pad has to get quieter by 25 dB: ${text}`);
    assert.ok(result.louder > 20, `Also right after the microphone was turned up: ${text}`);
    assert.ok(result.rest > result.mic + 8, `A strike on a note of the pad has to stand out more: ${text}`);
  }
  // A pad that never changes: the estimate of the microphone's level must not run away.
  const still = new Float32Array(3 * rate), heard = new Float32Array(3 * rate);
  let rng = 5;
  for (let i = 0; i < still.length; i++) {
    const t = i / rate;
    for (const midi of [44, 51, 58, 62]) for (let h = 1; h <= 4; h++) {
      const w = 2 * Math.PI * h * midiToHz(midi);
      still[i] += .02 / h ** 2 * Math.sin(w * t);
      heard[i] += .9 * .02 / h ** 2 * Math.sin(w * (t - way) + midi + Math.round(12 * Math.log2(h)));
    }
    rng = (rng * 1664525 + 1013904223) >>> 0;
    heard[i] += (rng / 4294967296 - .5) * .0006;
  }
  const ear = new NoteEar(rate);
  let level = [Infinity, 0];
  for (let end = refSize; end < still.length; end += hop) {
    ear.hear(heard.subarray(end - CAPTURE_SIZE, end), still.subarray(end - refSize, end), way, end / rate);
    if (end / rate > 1.2) level = [Math.min(level[0], ear.loudness), Math.max(level[1], ear.loudness)];
  }
  assert.ok(level[0] > .8 && level[1] < 1.25, `A steady pad is always equally loud: ${level}`);
});

test('over the pad a weak first note counts once the second one is clear, and a clear other note is wrong', () => {
  const tracker = new PitchTracker(rate), row = Object.create(null);
  // The listener's odds by note, for every frame of the last half second
  const quiet = -8, hear = levels => { for (const midi in row) delete row[midi]; Object.assign(row, levels); };
  tracker.ear = { ready: true, frames: 100, steady: (midi, back = 0) => { const x = row[Math.round(midi)]; return Array.isArray(x) ? x[back] ?? quiet : x ?? quiet; } };
  const early = value => Array.from({ length: 30 }, (_, back) => back > 6 && back < 12 ? value : quiet);
  tracker.prompt = { start: 0, end: 1, base: midiToHz(83), secondBase: midiToHz(83) };
  tracker.lastCommitTime = -Infinity;
  tracker.expects = tracker.chords.askedMidi = 79;
  const heard = time => tracker.earHearsAsked(time, .05), other = time => tracker.earHearsOther(time, .05);
  hear({ 79: early(.4), 83: 3 });
  assert.equal(heard(2), true, 'both were played');
  hear({ 79: early(-2), 83: 3 });
  assert.equal(heard(2), false, 'only the second one was played');
  assert.equal(other(2), null, 'the second note alone is no wrong first one');
  hear({ 79: early(.4), 83: .2 });
  assert.equal(heard(2), false, 'the second one is not clear yet');
  hear({ 79: early(.4), 83: 3 });
  assert.equal(heard(1.2), false, 'what the question left does not count');
  hear({ 79: 2 });
  assert.deepEqual([heard(1.2), heard(2)], [false, true], 'just after the question a note has to be clearer');
  hear({ 79: 2, 64: 1.5 });
  assert.equal(heard(2), false, 'another note is as likely');
  // The second note: less evidence is enough, and the first one may still be ahead of it.
  tracker.lastCommitTime = 2;
  tracker.lastPlayed = 79;
  tracker.expects = tracker.chords.askedMidi = 83;
  hear({ 79: 3.5, 83: .8 });
  assert.equal(heard(2.1), true);
  hear({ 79: 7, 83: .8 });
  assert.equal(heard(2.1), false, 'so far only the first note was struck');
  // A loud strike throws a shadow on its neighbours.
  tracker.expects = tracker.chords.askedMidi = 80;
  hear({ 79: .5, 80: .9 });
  assert.equal(heard(2.6), false, 'a neighbour of the first note');
  hear({ 79: .5, 80: 1.6 });
  assert.equal(heard(2.2), true, 'struck clearly');
  tracker.expects = tracker.chords.askedMidi = 83;
  hear({ 79: 1, 81: 4 });
  assert.equal(other(2.3), 81, 'a wrong second note');
  hear({ 79: 1, 81: 2 });
  assert.equal(other(2.3), null, 'not clear enough');
  hear({ 81: 4, 80: 3.5 });
  assert.equal(other(2.3), null, 'two notes are as likely');
  tracker.pad = { voices: [52, 57, 69, 81] };
  hear({ 81: 4 });
  assert.equal(other(2.3), null, 'the pad plays this note itself');
  hear({ 81: 5 });
  assert.equal(other(2.3), 81, 'struck clearly, although the pad plays it');
  tracker.pad = null;
  hear({ 79: 9 });
  assert.equal(other(2.3), null, 'the accepted first note rings on');
  hear({ 71: 5 });
  assert.equal(other(2.3), 71, 'the wrong octave');
  tracker.expects = tracker.chords.askedMidi = 74;
  hear({ 86: 5 });
  assert.equal(other(2.3), null, 'an octave above can be an overtone of the asked note');
  tracker.expects = undefined;
  hear({ 81: 4 });
  assert.equal(other(2.3), null, 'without a question there is no wrong answer');
});

test('over the pad a wrong answer counts only if it was struck or lasts', () => {
  const tracker = new PitchTracker(rate);
  let odds = -6;
  tracker.ear = { ready: true, frames: 100, odds: () => odds };
  tracker.expects = 76;
  const doubts = (midi, stableFor) => tracker.doubts(midi, { midi, stableFor, onsetAt: 3 });
  assert.equal(doubts(48.1, .1), true, 'a remainder of the pad');
  assert.equal(doubts(48.1, .6), false, 'a lasting note, such as a sung one');
  assert.equal(doubts(76.2, .1), false, 'the asked note is never doubted');
  odds = 6;
  assert.equal(doubts(67, .1), false, 'a struck wrong note');
  odds = -6;
  assert.equal(doubts(67, .2), false, 'its strike stays known while it rings');
  odds = 3;
  tracker.prompt = { base: 659.26 };
  tracker.pad = { voices: [48, 55, 60, 64] };
  const soon = midi => tracker.doubts(midi, { midi, stableFor: .1, onsetAt: 4 }, .2);
  assert.equal(soon(48.1), true, 'the echo of the pad');
  assert.equal(soon(67), true, 'an overtone of the pad');
  assert.equal(soon(70), false, 'no echo sounds like a note of its own');
  // The right answer just after the question needs a strike, too.
  const echoes = (since, stableFor = .02, midi = 76.1) => tracker.echoes(midi, { stableFor }, since);
  assert.deepEqual([.2, .6, 2].map(since => echoes(since)), [true, false, false]);
  odds = 0;
  assert.deepEqual([.02, .15].map(stableFor => echoes(.3, stableFor)), [true, false], 'a note that stays');
  odds = -6;
  assert.deepEqual([.2, .6, 2].map(since => echoes(since, .3)), [true, true, false]);
  assert.equal(echoes(.2, .02, 67), false, 'only the asked note');
  tracker.expects = undefined;
  assert.equal(doubts(48.1, .1), false, 'without a question there is no wrong answer');
});

test('fast answers fade playing cues ahead of the audio thread and cancel pending cues', (t) => {
  const Practice = runInContext('PracticeAudio', context);
  const a = new Practice(() => {}, () => {});
  const timers = [];
  context.setTimeout = fn => timers.push(fn);
  t.after(() => { delete context.setTimeout; });
  const node = () => ({
    context: a.context,
    gain: { cancelScheduledValues() {}, setTargetAtTime(...args) { this.fade = args; } },
    connect(next) { return next; }, disconnect() {}, start() {}, stop(at = 0) { this.stopped = at; },
  });
  a.context = {
    currentTime: 1, state: 'running', sampleRate: 48000, createGain: node, createBufferSource: node,
    createBuffer: (_, length, rate) => ({ duration: length / rate, copyToChannel() {} }),
  };
  a.output = node();
  a.cue(60, 'pure', 'start');
  const playing = a.voice;
  a.context.currentTime = 1.08;
  a.cue(62, 'pure', 'retry', { startDelayMs: 500 });
  a.context.currentTime += .035; // A slow grading task ends and the clock catches up.
  timers.shift()();
  const [target, at, tail] = playing.gain.fade;
  assert.equal(target, 0);
  assert.ok(at >= 1.130 && at < 1.155);
  assert.ok(playing.source.stopped >= at + 7 * tail && playing.source.stopped < playing.end);
  const pending = a.voice;
  playing.source.onended();
  assert.equal(a.voice, pending);
  a.silenceCue();
  assert.ok(pending.source.stopped < pending.start);
  assert.equal(a.voice, null);
});

test('the output curve leaves ordinary signals intact and rounds peaks symmetrically', () => {
  const curve = runInContext('OUTPUT_CURVE', context);
  const last = curve.length - 1;
  for (let i = 0; i <= last; i++) {
    const x = 2 * i / last - 1;
    if (Math.abs(x) <= .875) assert.equal(curve[i], x);
    assert.ok(curve[i] === -curve[last - i] && Math.abs(curve[i]) < 1);
    if (i) assert.ok(curve[i] > curve[i - 1] && curve[i] - curve[i - 1] <= 2 / last);
  }
});

test('chord cues never trust the room filter and the pad steps back while listening', (t) => {
  const Practice = runInContext('PracticeAudio', context);
  const param = () => ({ cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = () => ({ context: a.context, gain: param(), connect(next) { return next; }, disconnect() {}, start() {}, stop() {} });
  const a = new Practice(() => {}, () => {});
  a.context = {
    currentTime: 1, state: 'running', sampleRate: 48000, createGain: node, createBufferSource: node,
    createBuffer: (_, length, sampleRate) => ({ duration: length / sampleRate, copyToChannel() {} }),
  };
  a.output = node();
  a.outputLevel = .6;
  const cues = [];
  a.tracker = {
    settings: { echoCanceller: false }, canceller: { room: { filter: {} } },
    cue: info => { cues.push(info); return {}; },
  };
  a.playPad = () => {};
  const options = { pad: { voices: [48, 55, 60, 64] }, padLevel: 65, cueDurationMs: 200, cueReleaseMs: 45 };
  // A phone changes level and distorts. What the filter leaves over is the cue itself, the right answer.
  a.cue(60, 'pure', 'start', { ...options, echoCanceller: true });
  assert.equal(cues[0].echoCanceller, false);
  a.cue(60, 'pure', 'start', { ...options, padLevel: 0, echoCanceller: true });
  assert.equal(cues[1].echoCanceller, true);

  context.setTimeout = () => 0;
  context.clearTimeout = () => {};
  t.after(() => { delete context.setTimeout; delete context.clearTimeout; });
  const pad = a.padState, preset = PAD_PRESETS.juno, listenAt = 1.5;
  const level = time => runInContext('evalPadCurve', context)(pad.masterPoints, time);
  pad.master = { gain: param() };
  pad.listenAt = listenAt;
  const end = a.schedulePadMaster(1, .2, preset, false);
  assert.equal(level(1.45), .2);
  // Quieter while listening, but it must stay audible until the answer.
  for (const wait of [.3, 1, 2.5, 4]) assert.ok(Math.abs(level(listenAt + wait) - .12) < 1e-9, `${wait} s after the question`);
  assert.ok(end > listenAt + preset.hold && level(end) === 0);
  a.schedulePadMaster(4, .2, preset, true);
  assert.ok(Math.abs(level(4.5) - .12) < 1e-9, 'a touch while listening must not bring the full pad back');
  pad.listenAt = 6;
  a.schedulePadMaster(5, .2, preset, true);
  assert.ok(Math.abs(level(5.5) - .2) < 1e-9, 'the next question brings the pad back');
});

test('a compressed, distorted pad and cue never answer themselves while strikes are heard', () => {
  const hop = Math.round(ANALYSIS_INTERVAL * rate), voices = [48, 55, 60, 64], origin = 4, cueAt = 4.6;
  const speaker = (input, gain, shift, dirt) => {
    const out = new Float32Array(input.length);
    let level = 1e-4;
    for (let i = 0; i < input.length; i++) {
      level += (Math.abs(input[i]) - level) * (Math.abs(input[i]) > level ? .02 : .0004);
      const u = Math.max(-1.6, Math.min(1.6, input[i] / Math.max(level * 1.15, 2e-4)));
      const x = gain * (input[i] + dirt * level * (.4 * (u * u - .3) + .3 * u * u * u));
      for (const [seconds, tap] of [[.16, .5], [.171, .12], [.19, .05]]) {
        const at = i + Math.round((seconds + shift) * rate);
        if (at < out.length) out[at] += tap * x;
      }
    }
    return out;
  };
  let room = null;
  const listen = (preset, target, played) => {
    const tracker = new PitchTracker(rate), ringSize = tracker.canceller.refRingSize;
    tracker.configure({ ...DEFAULT_PREFERENCES, echoCanceller: false, pilotSignal: false });
    const feed = (mic, ref, t0, each) => {
      for (let i = ringSize; i <= mic.length; i += hop) {
        if (each(tracker.process(mic.subarray(i - CAPTURE_SIZE, i), t0 + i / rate, ref.subarray(i - ringSize, i))) === false) break;
      }
    };
    if (!room) {
      const sweep = renderCalibration(rate), first = new Float32Array(ringSize + rate * 1.3), sweepAt = ringSize / rate;
      first.set(sweep, ringSize);
      tracker.beginCalibration({ start: sweepAt, end: sweepAt + sweep.length / rate, samples: sweep, referenceRate: rate, gain: 1 });
      feed(speaker(first, 1, 0, 0), first, 0, () => Boolean(tracker.canceller.calibration));
      room = tracker.canceller.room;
      assert.equal(room.mode, 'speaker');
    }
    tracker.canceller.room = { ...room, filter: room.filter.cloneFresh() };

    // Later the phone plays 9 dB quieter, 3 ms later and with distortion.
    const cueSound = renderReference(midiToHz(target), SOUND.pure, rate, .2, .045);
    const pad = renderPadChord(voices, preset, rate, 3.4), ref = new Float32Array(Math.round(4 * rate));
    const put = (samples, at, gain) => { for (let i = 0; i < samples.length; i++) ref[Math.round((at - origin) * rate) + i] += gain * samples[i]; };
    put(pad, cueAt - .05, padGain(65) * .5);
    put(cueSound, cueAt, .5);
    const mic = speaker(ref, .35, .003, 1);
    let seed = 7;
    for (let i = 0; i < mic.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      mic[i] += (seed / 4294967296 - .5) * .0004;
      const age = i / rate - (cueAt + 1 - origin);
      if (played && age > 0 && age < .6) {
        const env = .06 * Math.min(1, age / .009, (.6 - age) / .02) * Math.exp(-1.5 * age);
        for (const [h, w] of [[1, .7], [2, .35], [3, .2], [4, .1]]) mic[i] += env * w * Math.sin(2 * Math.PI * h * midiToHz(played) * age);
      }
    }
    tracker.setPad({
      start: cueAt - .05, end: cueAt + 3.3, attackEnd: cueAt + .1, latency: .16, voices, freqs: voices.map(midiToHz),
      referenceGain: 1, padGain: padGain(65), continuous: true, sameVoices: false,
    });
    tracker.cue({
      start: cueAt, end: cueAt + cueSound.length / rate, frequencies: [midiToHz(target)], latency: .16, base: midiToHz(target),
      reference: cueSound, referenceRate: rate, referenceGain: 1, strictEcho: false, listenGapMs: 220, echoCanceller: false, pureCue: true,
    });
    const answers = [];
    feed(mic, ref, origin, ob => {
      if (!tracker.prompt.gateOpen || ob.midi === undefined) return;
      const decision = responseDecision(target, ob.midi, ob.stableFor, ob.strongAttack, DEFAULT_PREFERENCES);
      if (decision !== 'correct' && decision !== 'wrong') return;
      answers.push(`${Math.round(ob.midi)} ${decision}`);
      tracker.commit(ob.midi);
    });
    return answers;
  };
  for (const preset of PAD_TIMBRES) {
    for (const target of [60, 65]) assert.deepEqual(listen(preset, target, null), [], `${preset} ${target} answered itself`);
    assert.deepEqual(listen(preset, 60, 60), ['60 correct'], preset);
    assert.deepEqual(listen(preset, 65, 65), ['65 correct'], preset);
    assert.deepEqual(listen(preset, 65, 62), ['62 wrong'], preset);
  }
});

test('the chord listener keeps hearing the pad between an answer and the next cue', () => {
  const heard = [], processed = [];
  const audio = Object.assign(Object.create(runInContext('PracticeAudio', context).prototype), {
    context: { currentTime: 0 }, micLiveAt: 0, onFrame() {},
    tracker: {
      prompt: { start: 5 }, canceller: {},
      overhear: (samples, time) => heard.push(time),
      process: (samples, time) => { processed.push(time); return {}; },
    },
  });
  context.performance = performance;
  try {
    for (const time of [4.96, 4.98, 5, 5.02, 5.02]) audio.analyse(new Float32Array(8), time);
  } finally { delete context.performance; }
  assert.deepEqual(heard, [4.96, 4.98], 'frames before the cue only teach the listener');
  assert.deepEqual(processed, [5, 5.02], 'answers count from the cue on');
});

test('a phone never answers its own chord question, whatever the sound check or the pad did before', () => {
  // On a phone the asked note itself comes back through the microphone, distorted
  // and louder than the player. These are the four states real sessions run into.
  const hop = Math.round(ANALYSIS_INTERVAL * rate), targets = [64, 60, 67], every = 3.4, origin = 9;
  const delay = .16;
  const phone = (input, dirt, gain = 1, shift = 0) => {
    const out = new Float32Array(input.length);
    let level = 1e-4;
    for (let i = 0; i < input.length; i++) {
      const size = Math.abs(input[i]);
      level += (size - level) * (size > level ? .02 : .0004);
      const u = Math.max(-1.6, Math.min(1.6, input[i] / Math.max(level * 1.15, 2e-4)));
      const x = input[i] * .55 / Math.max(.55, Math.sqrt(level / .1)) + dirt * level * (.4 * (u * u - .3) + .3 * u * u * u);
      for (const [seconds, tap] of [[delay, .9], [delay + .011, .22], [delay + .03, .1]]) {
        const at = i + Math.round((seconds + shift) * rate);
        if (at < out.length) out[at] += tap * gain * x;
      }
    }
    return out;
  };
  const feed = (tracker, ref, mic, t0, each) => {
    const ring = tracker.canceller.refRingSize;
    for (let i = ring; i <= mic.length; i += hop) {
      const reference = each.reference === false ? null : ref.subarray(i - ring, i), t = t0 + i / rate, input = mic.subarray(i - CAPTURE_SIZE, i);
      // Like PracticeAudio.analyse: nothing can be answered before the cue.
      const waiting = t < (tracker.prompt?.start ?? -Infinity);
      if (waiting) tracker.overhear(input, t, reference);
      if (each(waiting ? {} : tracker.process(input, t, reference), t) === false) break;
    }
  };
  let room = null, profile = null;
  const session = ({ headphones = false, padUntil = Infinity, reference = true, played = null, volume = 1, wait = 1.4, level = .08, thump = 0, moved = .003,
    voices = [48, 55, 60, 64], tone = [[1, .7], [2, .4], [3, .25], [4, .14], [5, .08]] }) => {
    const tracker = new PitchTracker(rate), ring = tracker.canceller.refRingSize;
    tracker.configure({ ...DEFAULT_PREFERENCES, echoCanceller: false, pilotSignal: false });
    if (!room) {
      const check = (samples, seconds, begin, busy) => {
        const ref = new Float32Array(ring + Math.round(seconds * rate));
        ref.set(samples, ring);
        const t0 = begin.at;
        begin.run(t0 + ring / rate);
        feed(tracker, ref, phone(ref, .15), t0, () => Boolean(busy()));
      };
      const sweep = renderCalibration(rate);
      check(sweep, 1.4, { at: 0, run: start => tracker.beginCalibration({ start, end: start + sweep.length / rate, samples: sweep, referenceRate: rate, gain: 1 }) },
        () => tracker.canceller.calibration);
      const anchors = renderAnchorCalibration(rate, SOUND.pure, false);
      check(anchors, 2, { at: 3, run: start => tracker.beginAnchorCalibration({ start, gain: 1 }) }, () => tracker.anchorCalibration);
      if (tracker.anchorCalibration) tracker.finalizeAnchorCalibration();
      assert.equal(tracker.canceller.room.mode, 'speaker');
      assert.equal(tracker.speakerProfile.mode, 'speaker');
      room = tracker.canceller.room;
      profile = tracker.speakerProfile;
    }
    tracker.speakerProfile = headphones ? { ...profile, mode: 'headphones' } : { ...profile };
    tracker.canceller.room = headphones ? { ...room, mode: 'headphones', filter: null } : { ...room, filter: room.filter.cloneFresh() };

    const length = Math.round((targets.length * every + 1) * rate), ref = new Float32Array(length);
    const put = (samples, at, gain) => {
      const from = Math.round((at - origin) * rate);
      for (let i = 0; i < samples.length && from + i < length; i++) ref[from + i] += gain(i / rate) * samples[i];
    };
    const cueAt = i => origin + .9 + i * every;
    const sounds = targets.map(midi => renderReference(midiToHz(midi), SOUND.pure, rate, .2, .045));
    const pad = renderPadChord(voices, 'juno', rate, 3.4);
    // The app takes the pad back to 60 % once the question is over.
    const stepBack = t => t < .28 ? 1 : t < .58 ? 1 - (t - .28) * 4 / 3 : .6;
    targets.forEach((_, i) => {
      if (i < padUntil) put(pad, cueAt(i) - .05, t => padGain(65) * stepBack(t));
      put(sounds[i], cueAt(i), () => 1);
    });
    // Since the sound check the output has moved by 3 ms, which is ordinary on Android.
    const mic = phone(ref, .9, volume, moved);
    let seed = 11;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      mic[i] += (seed / 4294967296 - .5) * .0004;
      const age = i / rate - (cueAt(2) + wait - origin);
      if (played && age > 0 && age < .7) {
        const env = level * Math.min(1, age / .006, (.7 - age) / .02) * Math.exp(-1.6 * age);
        for (const [h, w] of tone) mic[i] += env * w * Math.sin(2 * Math.PI * h * midiToHz(played) * age);
        // A phone lying on the keyboard also picks up the blow of the key.
        for (const [hz, w] of [[71, 1], [113, .8], [167, .5]]) mic[i] += thump * w * Math.exp(-14 * age) * Math.sin(2 * Math.PI * hz * age);
      }
    }
    const answers = [];
    let asked = -1;
    const each = (ob, t) => {
      if (asked + 1 < targets.length && t >= cueAt(asked + 1) - .1) {
        const start = cueAt(++asked), base = midiToHz(targets[asked]);
        tracker.setPad(asked >= padUntil ? null : {
          start: start - .05, end: start + 3.3, attackEnd: start + .1, latency: delay, voices, freqs: voices.map(midiToHz),
          referenceGain: 1, padGain: padGain(65), continuous: true, sameVoices: asked > 0,
        });
        tracker.cue({ start, end: start + sounds[asked].length / rate, frequencies: [base], latency: delay, base, reference: sounds[asked],
          referenceRate: rate, referenceGain: 1, strictEcho: false, listenGapMs: 220, echoCanceller: false, pureCue: true });
        return;
      }
      if (asked < 0 || !tracker.prompt?.gateOpen || ob.midi === undefined) return;
      const decision = responseDecision(targets[asked], ob.midi, ob.stableFor, ob.strongAttack, DEFAULT_PREFERENCES);
      if (decision !== 'correct' && decision !== 'wrong') return;
      answers.push(`${asked + 1}: ${Math.round(ob.midi)} ${decision}`);
      tracker.commit(ob.midi);
    };
    each.reference = reference;
    feed(tracker, ref, mic, origin, each);
    return answers;
  };
  const states = {
    'after a good sound check': {},
    'phone mistaken for headphones': { headphones: true },
    'pad switched off after the first question': { padUntil: 1 },
    // Without its own playback signal the app leaves the pad out from the next question on.
    'no playback reference': { reference: false, padUntil: 1 },
  };
  const own = Object.entries(states).map(([name, state]) => [name, session(state)]).filter(([, answers]) => answers.length);
  assert.deepEqual(own, [], 'the phone answered itself');
  for (const [name, state] of Object.entries(states)) {
    if (state.reference === false) continue;
    assert.deepEqual(session({ ...state, played: 67 }), ['3: 67 correct'], `${name}: right note`);
    assert.deepEqual(session({ ...state, played: 69 }), ['3: 69 wrong'], `${name}: wrong note`);
  }
  // Turned up after the sound check. G4 must not become the G3 of the pad.
  assert.deepEqual(session({ volume: 1.6, played: 67 }), ['3: 67 correct'], 'louder phone');
  // Real players do not wait for silence, play softly and hit the keys.
  assert.deepEqual(session({ played: 67, level: .03, wait: .45 }), ['3: 67 correct'], 'right after the cue');
  assert.deepEqual(session({ played: 67, level: .02, thump: .4 }), ['3: 67 correct'], 'under the blow of the key');
  assert.deepEqual(session({ played: 69, level: .02, thump: .4 }), ['3: 69 wrong'], 'wrong note under the blow of the key');
  // The asked G4 also lies in the pad, whose voices beat against each other. Played softly
  // on a loud phone, mostly its upper partials stand clear of the pad.
  const covered = { voices: [52, 55, 59, 67], volume: 1.6 }, tone = [[1, .35], [2, .3], [3, .12], [4, .3], [5, .28], [6, .2], [7, .12]];
  assert.deepEqual(session(covered), [], 'the pad alone, with the asked note in it');
  for (const wait of [.7, 1, 1.8]) {
    assert.deepEqual(session({ ...covered, played: 67, level: .01, wait, tone }), ['3: 67 correct'], `G4 over a pad with G4, ${wait} s`);
  }
  // A softly struck piano sounds almost without overtones. Browsers also move their output
  // by up to 50 ms after the sound check. The listener has to notice and still hear it.
  const soft = { level: .03, moved: .045, tone: [[1, .7], [2, .12]] };
  assert.deepEqual(session({ moved: .045 }), [], 'the pad alone, 45 ms later than measured');
  assert.deepEqual(session({ ...soft, played: 67 }), ['3: 67 correct'], 'softly, 45 ms later than measured');
  // Looking for G4 must not turn its octaves into G4.
  for (const played of [55, 79]) {
    assert.deepEqual(session({ ...soft, played }).filter(answer => answer.includes('correct')), [], `${played} instead of 67`);
  }
});

test('diatonic harmony keeps stage and displayed progress monotonic under misses while tracking honest stats', () => {
  const p = createProfile();
  p.mode = 'harmony';
  const tr = new Training(p, randomSource(42));
  let steps = 0;
  while ((p.harmony.stage < HARMONY_STAGES.length || overallProgress(p, 'harmony') < .97) && ++steps < 12000) {
    tr.submitKey(tr.current.note.midi, .5, false);
    if (tr.review) tr.nextRound();
  }
  assert.equal(p.harmony.stage, HARMONY_STAGES.length);
  const peak = overallProgress(p, 'harmony');
  assert.ok(peak >= .97, `expected >= 97% before misses, got ${peak}`);

  for (let r = 0; r < 10; r++) {
    while (!tr.review) {
      const task = tr.current;
      // Hit easy relief tasks cleanly, but miss regular last-stage tasks
      if (task.role !== 'relief') {
        const wrong = task.note.midi + (task.note.midi < 75 ? 2 : -2);
        tr.submitKey(wrong, .8, false);
      }
      let guard = 0;
      while (tr.current === task && !tr.review && ++guard < 12) {
        tr.submitKey(tr.current.note.midi, .8, false);
      }
    }
    const events = tr.takeEvents();
    assert.equal(events.some(e => e.type === 'retreat'), false, 'must never emit retreat');
    assert.equal(p.harmony.stage, HARMONY_STAGES.length, 'must stay on the last stage');
    assert.ok(overallProgress(p, 'harmony') >= peak - 1e-12, 'visible progress must never drop from 96%');
    tr.nextRound();
  }

  assert.ok(rawOverallProgress(p, 'harmony') < peak, 'underlying raw progress must honestly reflect misses');
  assert.ok(stageStatus(p, 'harmony').accuracy < .6, 'underlying stage accuracy must remain truthful');
  assert.ok(p.harmony.focus.length > 0, 'missed positions must still be queued for focused practice');
  assert.equal(p.harmony.completed, false, 'must not falsely complete while raw accuracy is low');

  const restored = parseProfile(JSON.stringify(p));
  assert.equal(overallProgress(restored, 'harmony'), overallProgress(p, 'harmony'));
  assert.equal(stageLocalProgress(restored, 'harmony'), stageLocalProgress(p, 'harmony'));
});

test('harmony post-miss cushioning uses only triad thirds and chord-anchored seconds, and cross-round misses stay supported across modes', () => {
  // 1. Harmony (stages 6, 9, 11, 13) and chromaticHarmony (6, 9, 12, 14): after misses, every recovery task uses
  //    triad thirds (1-3/3-5) or melodic seconds with >= 1 chord tone, compact silent links, and easier lengths.
  for (const mode of ['harmony', 'chromaticHarmony']) {
    const isChrom = mode === 'chromaticHarmony';
    let seenSecond = false, seenThird = false;
    for (const stageNum of isChrom ? [6, 9, 12, 14] : [6, 8, 10, 11, 13, 15]) {
      const p = createProfile();
      p.mode = mode;
      p[mode].stage = stageNum;
      const tr = new Training(p, randomSource(stageNum * 17 + (isChrom ? 3 : 1)));
      // Solve anchor
      for (const n of (tr.current.notes || [tr.current.note])) tr.submitKey(n.midi, .3);
      for (let r = 0; r < 6; r++) {
        // Trigger a miss on the first task of the round
        const missed = tr.current;
        const mNotes = missed.notes || [missed.note];
        tr.submitKey(mNotes[0].midi + (mNotes[0].midi < 75 ? 2 : -2), .4);
        for (const n of mNotes) tr.submitKey(n.midi, .4);
        if (tr.review) tr.nextRound();

        // Next task is immediately after a miss -> must be an easy harmony recovery task!
        const rec = tr.current;
        const ch = rec.chord;
        const chDef = HARMONY_CHORD_BY_ID.get(ch.id);
        const validPcs = isChrom ? chDef.pcs : chDef.diatonicPcs;
        const recNotes = rec.notes || [rec.note];
        const { noteCount } = tr.stage;
        assert.equal(recNotes.length, noteCount, `${mode} stage ${stageNum}: recovery must keep ${noteCount} notes`);
        if (noteCount === 3) {
          const midis = recNotes.map(n => n.midi);
          assert.ok(Math.max(...midis) - Math.min(...midis) <= 7, `${mode} stage ${stageNum}: recovery motif too wide (${midis})`);
        }
        if (rec.link) {
          assert.ok(rec.link.span <= 4, `${mode} stage ${stageNum}: silent link too wide during recovery (${rec.link.span} st)`);
        }
        const legs = rec.notes ? rec.intervals.slice(1) : [rec.interval].filter(Boolean);
        assert.ok(legs.length >= 1);
        for (const leg of legs) {
          const fromIn = validPcs.includes(mod(leg.from.midi, 12));
          const toIn = validPcs.includes(mod(leg.to.midi, 12));
          const isSec = isChrom ? (leg.span >= 1 && leg.span <= 2) : leg.steps === 1;
          const isThird = isChrom ? (leg.span >= 3 && leg.span <= 4) : leg.steps === 2;
          assert.ok(
            (isThird && fromIn && toIn) || (isSec && (toIn || rec.notes && fromIn)),
            `${mode} stage ${stageNum} chord ${ch.id}: recovery leg ${leg.from.midi}->${leg.to.midi} (steps=${leg.steps}, span=${leg.span}) must be triad third or second with >=1 chord tone`
          );
          if (isSec) seenSecond = true;
          if (isThird) seenThird = true;
        }
        for (const n of recNotes) tr.submitKey(n.midi, .3);
        while (!tr.review) {
          for (const n of (tr.current.notes || [tr.current.note])) tr.submitKey(n.midi, .3);
        }
        tr.nextRound();
      }
      // Profile must serialize and re-parse cleanly even with borrowed melodic-second relief tasks
      parseProfile(JSON.stringify(p));
    }
    assert.ok(seenSecond, `${mode}: expected chord-anchored melodic seconds during recovery`);
    assert.ok(seenThird, `${mode}: expected triad thirds (1-3 / 3-5) during recovery`);
  }

  // 2. Cross-round miss protection & rapid struggle detection work in non-harmony modes too
  for (const mode of ['diatonic', 'chromatic', 'pairs', 'triples']) {
    const p = createProfile();
    p.mode = mode;
    const st = mode === 'diatonic' ? p : p[mode];
    st.stage = Math.min(8, mode === 'triples' ? 6 : 8);
    const tr = new Training(p, randomSource(91));
    // Play cleanly until task 5 (last slot of round 1), then miss task 5!
    while (tr.round.length < 5) {
      for (const n of (tr.current.notes || [tr.current.note])) tr.submitKey(n.midi, .3);
    }
    const lastSlot = tr.current;
    const lNotes = lastSlot.notes || [lastSlot.note];
    tr.submitKey(lNotes[0].midi + (lNotes[0].midi < 75 ? 2 : -2), .4);
    for (const n of lNotes) tr.submitKey(n.midi, .4);
    assert.ok(tr.review, `${mode}: round should finish after slot 5`);
    tr.nextRound();
    // On slot 1 of the NEW round right after missing slot 5, cushioning MUST still engage!
    assert.equal(tr.shouldCushionRound(0), true, `${mode}: missing slot 5 must still cushion slot 1 of next round`);
    const nextTask = tr.current;
    assert.equal(nextTask.role, 'relief', `${mode}: slot 1 after a slot-5 miss should be a relief task, got ${nextTask.role}`);
  }
});

test('after a wrong answer the right note counts before and while the app repeats the question', () => {
  // The player answers 60 and a wrong 64. From the second question on, strikes are timed from its start.
  const times = [];
  const hear = (strikes, { question = [60, 62], delay = .1, level = .025, slip = true } = {}) => {
    const tracker = new PitchTracker(rate), hop = Math.round(ANALYSIS_INTERVAL * rate), mic = new Float32Array(rate * 5);
    tracker.configure(createProfile().preferences);
    const bases = question.map(midiToHz), [base, secondBase = null, thirdBase = null] = bases;
    const ref = renderReference(base, SOUND.pure, rate, .2, .045, null, secondBase, undefined, thirdBase);
    const attacks = [...slip ? [[question[0], .95, .1]] : [], [slip ? question[1] + 2 : question[0] + 2, 1.35, .1]], cues = [], heard = [];
    const ask = (start, again) => {
      cues.push(start);
      return tracker.cue({ start, end: start + ref.length / rate, base, secondBase, thirdBase, frequencies: [base], pureCue: true,
        reference: ref, referenceRate: rate, latency: delay, listenGapMs: 220, echoCanceller: false, again });
    };
    times.length = 0;
    let prompt = ask(.1, null), silentAt = Infinity;
    for (let end = hop; end <= mic.length; end += hop) {
      const now = end / rate;
      for (let i = end - hop; i < end; i++) {
        const t = i / rate;
        for (const [midi, at, volume] of attacks) mic[i] += piano(midi, at, volume, t);
        for (const start of cues) {
          if (start === cues[1] && t > silentAt + delay) continue;
          const j = i - Math.round((start + delay) * rate);
          mic[i] += level * Math.tanh(1.7 * ((ref[j] || 0) + .27 * (ref[j - Math.round(.071 * rate)] || 0)));
        }
      }
      if (end < CAPTURE_SIZE || now < prompt.start && !prompt.again) continue;
      const ob = tracker.process(mic.subarray(end - CAPTURE_SIZE, end), now), { again = null, midi, stableFor } = ob;
      if (midi === undefined || stableFor < .05) continue;
      if (cues.length === 1) {
        if (!prompt.gateOpen) continue;
        tracker.commit(midi);
        if (Math.abs(midi - attacks.at(-1)[0]) > .5) continue;
        prompt = ask(now + .8, slip ? question.slice(0, 2) : question.slice(0, 1));
        for (const [note, at, volume = .1] of strikes) attacks.push([note, prompt.start + at, volume]);
      } else if (again !== null || prompt.gateOpen) {
        heard.push(`${Math.round(midi)}${again === null ? '' : ' at once'}`);
        times.push(now - cues[1]);
        tracker.commit(midi);
        if (again !== null) {
          silentAt = now;
          tracker.cutCue(now);
        }
      }
    }
    return heard;
  };
  for (const delay of [.055, .15]) for (const question of [[60, 62], [72, 74, 71]]) {
    const [first, second] = question, options = { question, delay };
    assert.deepEqual(hear([], options), [], 'nobody plays, the first right note still rings');
    assert.deepEqual(hear([], { ...options, slip: false }), [], 'nobody plays after a wrong first note');
    // The wrong note alone is put right: before the question comes back and during its first note.
    for (const at of [-.55, -.2, .1]) {
      assert.deepEqual(hear([[second, at]], options), [`${second} at once`], `${second} at ${at} s, delay ${delay}`);
      assert.ok(times[0] > at && times[0] < at + .15, `heard after ${times[0] - at} s`);
    }
    // Or the whole question once more. Its rest stays silent, the second note counts as usual.
    assert.deepEqual(hear([[first, -.6], [second, -.25]], options), [`${first} at once`, `${second}`]);
    assert.deepEqual(hear([[first, -.3], [second, .05]], { ...options, slip: false }), [`${first} at once`, `${second}`]);
    // Another wrong note neither counts nor ends the correction.
    assert.deepEqual(hear([[question[0] + 5, -.5]], options), []);
  }
});

test('over the pad a right note counts during the correction, the note that the app plays only in a dry room', () => {
  const tracker = new PitchTracker(rate), strikes = new Map();
  const ask = (again, extra = {}) => {
    const prompt = tracker.cue({ start: 10, end: 10.485, base: midiToHz(60), secondBase: midiToHz(64), frequencies: [midiToHz(60)], echoCanceller: false, again, ...extra });
    tracker.lastCommitTime = 9;
    return prompt;
  };
  tracker.padDelay = () => .1;
  tracker.overPad = () => true;
  const at = (time, notes) => {
    strikes.clear();
    for (const [midi, odds] of Object.entries(notes)) strikes.set(+midi, odds);
    const odds = midi => strikes.get(Math.round(midi)) ?? -9;
    tracker.ear = { ready: true, time, odds, steady: odds };
    return tracker.strikesAgain(time);
  };
  ask([60, 64]);
  assert.equal(at(9.5, { 64: 5 }), 64, 'the note that was wrong');
  assert.equal(at(9.5, { 64: 5, 65: 4.5 }), null, 'not while another note is as likely');
  assert.equal(at(9.5, { 65: 8 }), null, 'another wrong note');
  ask([60, 64]);
  assert.equal(at(9.3, { 60: 6 }), null, 'the first note still rings from the last attempt');
  assert.equal(at(9.4, {}), null);
  assert.equal(at(9.5, { 60: 6 }), 60, 'and is struck again');
  ask([60, 64]);
  at(9.5, {});
  assert.equal(at(10.25, { 60: 9 }), null, 'the first note of the app');
  assert.equal(at(10.25, { 60: 9, 64: 5 }), 64, 'the second note, while the app plays the first one');
  assert.equal(at(10.5, { 64: 9 }), null, 'the second note of the app');
  assert.equal(at(10.6, { 64: 9 }), null, 'and its echo');
  assert.equal(at(11, { 60: 5 }), 60, 'the echo is over');
  assert.equal(at(11.3, { 60: 5 }), null, 'from here on the ordinary rules');
  // An octave shares its partials with the note of the app.
  ask([72], { base: midiToHz(60) });
  assert.equal(at(10.25, { 72: 5 }), null);
  assert.equal(at(9.9, { 72: 5 }), 72);
  ask([60], { strictEcho: true, listenGapMs: 220 });
  assert.equal(at(9.9, { 60: 5 }), 60);
  assert.equal(at(10.05, { 60: 5 }), null, 'half-duplex: not while the app plays');
  // Where the question is over as soon as it ends, the note of the app counts as well. It has to
  // be struck clearly, and most clearly while its last bit fades.
  tracker.quickRoom = true;
  ask([60, 64]);
  at(9.5, {});
  assert.equal(at(10.25, { 60: 1.2 }), null, 'the first note of the app alone');
  assert.equal(at(10.25, { 60: 2.5 }), 60, 'struck as well');
  assert.equal(at(10.5, { 64: 1.2 }), null, 'the second note of the app alone');
  assert.equal(at(10.5, { 64: 2 }), 64);
  assert.equal(at(10.7, { 64: 2.5 }), null, 'its echo');
  assert.equal(at(10.7, { 64: 3.5 }), 64);
  assert.equal(at(11, { 64: 1.2 }), 64, 'the echo is over');
  tracker.quickRoom = false;
  // The player goes on. The rest of the question is silent, so no echo has to be waited for.
  const prompt = ask([60, 64]);
  tracker.lastTime = 9.6;
  tracker.commit(60);
  tracker.cutCue(9.6);
  assert.ok(prompt.end < 9 && prompt.onLast && prompt.responseAt <= 9.6 && !prompt.again && tracker.lastCommitTime > prompt.start);
});

test('the pad that swells back after the question is no second note', () => {
  const tracker = new PitchTracker(rate);
  let odds = -2;
  tracker.ear = { ready: true, odds: (midi, back) => back === 6 ? odds : -9 };
  tracker.prompt = { start: 0, end: 1 };
  tracker.lastPlayed = 67;
  tracker.lastCommitTime = 1.2;
  Object.assign(tracker.chords, { askedMidi: 64, follows: true, asked: { alone: true, score: 60, doubt: 0, onsetAt: 1.5 } });
  assert.equal(tracker.hearsAsked(1.6, null), false, 'the trained listener has heard no strike');
  odds = 1;
  assert.equal(tracker.hearsAsked(1.6, null), true);
  odds = -2;
  assert.equal(tracker.hearsAsked(2, null), true, 'the pad has long been back');
});

test('over the pad the first note may be played into the question once the room has proved to be dry', () => {
  const tracker = new PitchTracker(rate), odds = new Map();
  tracker.padDelay = () => .1;
  const at = (time, notes) => {
    odds.clear();
    for (const [midi, value] of Object.entries(notes)) odds.set(+midi, value);
    const get = midi => odds.get(Math.round(midi)) ?? -9;
    tracker.ear = { ready: true, time, odds: get, steady: get };
    return tracker.earHearsAsked(time, .1);
  };
  const ask = () => {
    const prompt = tracker.cue({ start: 10, end: 10.485, base: midiToHz(60), secondBase: midiToHz(64), frequencies: [midiToHz(60)], echoCanceller: false });
    tracker.lastPlayed = 57; // The last answer was another note.
    tracker.lastCommitTime = 9;
    tracker.chords.ask(60, Infinity);
    return prompt;
  };
  ask();
  at(10.3, {});
  assert.equal(at(10.55, { 60: 4.5 }), false, 'the room is not known yet');
  assert.equal(at(10.75, { 60: 4.5 }), false);
  assert.equal(at(10.55, { 60: 5.5 }), true, 'but no echo sounds that much like a strike');
  tracker.commit(60);
  tracker.lastCommitTime = 10.55;
  tracker.chords.ask(64, Infinity);
  assert.equal(at(10.7, { 64: 7 }), false, 'the second note may still be the end of the question');
  tracker.quickRoom = true;
  ask();
  assert.equal(at(10.45, { 60: 5 }), false, 'it rang before the last note of the question');
  assert.equal(at(10.55, { 60: 5 }), false);
  ask();
  at(10.3, {});
  assert.equal(at(10.4, { 60: 5 }), false, 'the last note of the question has only just begun');
  assert.equal(at(10.55, { 60: 5 }), true, 'played into the question');
  assert.equal(at(10.55, { 60: 5, 64: 4.5 }), false, 'another note is as likely');
  assert.equal(at(10.62, { 60: 3 }), true, 'just after it');
  // The first note was right. Now the second one fades in the room, and the pad swells back.
  tracker.commit(60);
  tracker.lastCommitTime = 10.62;
  tracker.chords.ask(64, Infinity);
  assert.equal(at(10.7, { 64: 2.6 }), false, 'the end of the question is no second note');
  assert.equal(at(10.7, { 64: 3.6 }), true, 'a strike');
  assert.equal(at(11.2, { 64: .5 }), true, 'later less is enough');
  // The room is measured with the last note of every question. A strike at that moment now and then does no harm.
  tracker.quickRoom = false;
  const question = (fall, strike = -9) => {
    const prompt = ask();
    for (let time = 10.4; time < 10.8; time += ANALYSIS_INTERVAL) {
      const low = 40, over = time > prompt.end + .1 + .02;
      tracker.ear = { ready: true, time, low, mic: new Float32Array(60).fill(over ? -20 - fall : -20), rest: new Float32Array(60).fill(over ? -20 - fall : -50),
        steady: midi => midi === 60 ? strike : -9 };
      tracker.watchEcho(time);
    }
    return tracker.quickRoom;
  };
  assert.deepEqual([40, 40, 5, 40, 5].map(fall => question(fall)), [false, true, true, true, true]);
  assert.deepEqual([5, 5].map(fall => question(fall)), [false, false], 'the sound lingers now');
  assert.deepEqual([38, 35, 36, 40].map(fall => question(fall)), [false, false, false, true]);
  // Whoever plays into every question hides the fall every time.
  assert.deepEqual([5, 0, 3, 12, 7, 2, 30].map(fall => question(fall, 6)), Array(7).fill(true));
  assert.deepEqual([5, 5, 5].map(fall => question(fall)), [true, true, false], 'without a strike the sound really lingers');
  assert.deepEqual([40, 40, 40, 40].map(fall => question(fall, 6)), [false, false, false, true], 'a large fall counts beside a strike as well');
});

test('a first note played into the question is weak, but counts together with a clear second one', () => {
  const tracker = new PitchTracker(rate), odds = new Map();
  tracker.padDelay = () => .1;
  const at = (time, notes) => {
    odds.clear();
    for (const [midi, value] of Object.entries(notes)) odds.set(+midi, value);
    const get = (midi, back = 0) => back ? -9 : odds.get(Math.round(midi)) ?? -9;
    tracker.ear = { ready: true, time, frames: 100, odds: get, steady: get };
    tracker.watchFirst(time, .1);
    return tracker.earHearsAsked(time, .1);
  };
  const play = (during, after, dry = true) => {
    tracker.quickRoom = dry;
    tracker.cue({ start: 10, end: 10.485, base: midiToHz(60), secondBase: midiToHz(65), frequencies: [midiToHz(60)], echoCanceller: false });
    tracker.lastPlayed = 57;
    tracker.lastCommitTime = 9;
    tracker.chords.ask(60, Infinity);
    at(10.2, { 60: 9 });
    tracker.advancePromptTone(tracker.prompt, 10.4, { acousticStart: 10.1 });
    assert.equal(tracker.prompt.onLast, true, 'the app plays its second note');
    at(10.4, during);
    at(10.5, {});
    return at(10.8, after);
  };
  assert.equal(play({ 60: .8 }, { 65: 3.5 }), true, 'both were played');
  // The second note has just been proven, so it need not be clearer than any other one now.
  tracker.commit(60);
  tracker.lastCommitTime = 10.8;
  tracker.chords.ask(65, Infinity);
  assert.equal(at(10.84, { 65: 1.6 }), true, 'the second note follows at once');
  assert.equal(play({ 60: -.2 }, { 65: 9 }), false, 'only the second one was played');
  assert.equal(play({ 60: .8 }, { 65: 2.5 }), false, 'both are too weak');
  assert.equal(play({ 60: 3.5 }, { 65: .8 }), false, 'the end of the question is no second note');
  assert.equal(play({ 60: .8, 62: 1.5 }, { 65: 6 }), false, 'another note was more likely');
  assert.equal(play({ 60: .8, 72: 1.5 }, { 65: 6 }), true, 'its octave belongs to it');
  assert.equal(play({ 60: .8 }, { 65: 3.5 }, false), false, 'the room is not known to be dry');
});

test('after a silent unison the last answer that still rings is not the first note of the question', () => {
  const tracker = new PitchTracker(rate), loud = new Map(), odds = new Map();
  tracker.padDelay = () => .1;
  tracker.overPad = () => true;
  let jumps = false;
  const hear = (time, notes, level = -30) => {
    odds.clear();
    for (const [midi, value] of Object.entries(notes)) odds.set(+midi, value);
    loud.set(60, level);
    const get = (midi, back = 0) => back > 8 ? -9 : odds.get(Math.round(midi)) ?? -9, left = midi => loud.get(Math.round(midi)) ?? -60;
    tracker.ear = { ready: true, time, frames: 100, odds: get, steady: get, leftOf: left, softest: left, struckAgain: () => jumps };
    tracker.watchRinging(time, .1);
    tracker.watchFirst(time, .1);
  };
  const at = (...frame) => {
    hear(...frame);
    return tracker.earHearsAsked(frame[0], .1);
  };
  const ask = (last = 60, again = null) => {
    jumps = false;
    tracker.quickRoom = true;
    const prompt = tracker.cue({ start: 10, end: 10.485, base: midiToHz(60), secondBase: midiToHz(65), frequencies: [midiToHz(60)], echoCanceller: false, again });
    tracker.lastPlayed = last;
    tracker.lastCommitTime = 9.5;
    tracker.chords.ask(60, Infinity);
    at(10.02, {});
    tracker.advancePromptTone(prompt, 10.4, { acousticStart: 10.1 });
    return prompt;
  };
  // Held down: it looks like a strike, but it gets no louder.
  ask();
  for (const time of [10.45, 10.55, 10.7, 10.9, 11.2]) assert.equal(at(time, { 60: 4 }, -33), false, `still rings at ${time} s`);
  assert.equal(at(11.3, { 60: 1, 65: 8 }, -40), false, 'the second note alone does not prove the first one');
  ask(57);
  at(10.45, { 60: 4 }, -33);
  assert.equal(at(10.9, { 60: 4 }, -33), true, 'after another note it was struck');
  // Struck again after the question: the odds jump. That counts for a moment, not for the rest of the question.
  ask();
  at(10.45, { 60: 3 }, -33);
  jumps = true;
  assert.equal(at(10.9, { 60: 5 }, -22), true, 'struck again');
  jumps = false;
  assert.equal(at(11, { 60: 5 }, -24), true);
  assert.equal(at(11.2, { 60: 5 }, -28), false);
  // The strike of another note throws a shadow on it, and a semitone beside it also some of its sound.
  ask();
  jumps = true;
  assert.equal(at(10.9, { 60: 3.5, 65: 4.5 }, -22), false, 'the second note was struck');
  loud.set(61, -20);
  assert.equal(at(10.9, { 60: 3.5 }, -22), false, 'the semitone beside it was struck');
  loud.clear();
  // While the app changes from its first note to the second one, nothing proves a strike.
  ask();
  jumps = true;
  at(10.25, { 60: 3 }, -20);
  jumps = false;
  assert.equal(tracker.prompt.struckAgainAt, undefined);
  // Struck again during the last note of the question: louder than before the question.
  ask();
  at(10.45, { 60: 2 }, -26);
  assert.equal(at(10.85, { 65: 3.5 }, -40), true, 'both were played');
  ask();
  at(10.45, { 60: 2 }, -29);
  assert.equal(at(10.85, { 65: 9 }, -40), false, 'only the second one was played');
  // A piano string that beats may get louder later on. That is no strike.
  ask();
  assert.equal(at(10.9, { 60: 3 }, -25), false);
  // The same while the app asks once more because only the second note was played.
  ask(60, [60]);
  assert.equal(tracker.strikesAgain(10.02), null);
  hear(9.9, { 60: 5 });
  assert.equal(tracker.strikesAgain(9.9), null, 'held down all the time');
  jumps = true;
  hear(9.92, { 60: 5 });
  assert.equal(tracker.strikesAgain(9.92), 60, 'struck again');
});

test('the trained listener tells a note that still rings from the same note struck again', () => {
  const NoteEar = runInContext('NoteEar', context), rate = 12000, hop = Math.round(ANALYSIS_INTERVAL * rate), n = 5.1 * rate, way = .06, asked = 64;
  // A chord, the question E5 on top of it, and a player who still holds this very note.
  const listen = again => {
    const ref = new Float32Array(n), mic = new Float32Array(n), ear = new NoteEar(rate), found = [];
    let rng = 11;
    const question = t => [1.5, 3.6].reduce((sum, at) => sum + (t < at || t > at + .28 ? 0 : Math.min(1, (t - at) / .01, (at + .28 - t) / .045)), 0);
    const strike = (t, at, until) => t < at || t > until ? 0 : Math.min(1, (t - at) / .004, (until - t) / .05);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      for (const [midi, loud] of [[48, .02], [55, .02], [60, .02], [67, .02], [asked, .05]]) for (let h = 1; h <= 3; h++) {
        const w = 2 * Math.PI * h * midiToHz(midi), level = time => loud / h ** 2 * (midi === asked ? question(time) : 1);
        ref[i] += level(t) * Math.sin(w * t);
        if (t > way) mic[i] += .5 * level(t - way) * Math.sin(w * (t - way) + midi + h);
      }
      for (const [at, until] of again ? [[2.95, 4.3], [4.4, 5]] : [[2.95, 5]]) for (let h = 1; h <= 4; h++) {
        mic[i] += .03 / h ** 1.3 * strike(t, at, until) * Math.exp(-Math.max(0, t - at) * (1 + .6 * h)) * Math.sin(2 * Math.PI * h * midiToHz(asked) * (t - at));
      }
      rng = (rng * 1664525 + 1013904223) >>> 0;
      mic[i] += (rng / 4294967296 - .5) * .0006;
    }
    for (let end = 9600; end < n; end += hop) {
      const time = end / rate;
      ear.hear(mic.subarray(end - CAPTURE_SIZE, end), ref.subarray(end - 9600, end), way, time);
      if (ear.struckAgain(asked)) found.push(time);
    }
    return found;
  };
  const rings = listen(false), struck = listen(true), after = times => times.filter(time => time > 4);
  assert.ok(rings.some(time => time > 2.95 && time < 3.15), `The first strike: ${rings}`);
  assert.deepEqual(after(rings), [], 'it only rings');
  assert.ok(after(struck).length && after(struck)[0] > 4.4 && after(struck)[0] < 4.55, `Struck again at 4.4 s: ${struck}`);
});

test('the listener takes the question out as well, so a strike on the same note stands out', () => {
  const NoteEar = runInContext('NoteEar', context), rate = 12000, hop = Math.round(ANALYSIS_INTERVAL * rate), n = 6.6 * rate, way = .06;
  const listen = struck => {
    const ref = new Float32Array(n), mic = new Float32Array(n), ear = new NoteEar(rate), taken = [];
    let rng = 5, top = -20;
    const asked = t => [2, 3.4, 4.8, 6].reduce((sum, at) => sum + (t < at || t > at + .4 ? 0 : Math.min(1, (t - at) / .01, (at + .4 - t) / .045) * Math.exp(-2 * (t - at))), 0);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      for (const [midi, loud] of [[48, .02], [55, .02], [60, .02], [64, .02], [67, .05]]) for (let h = 1; h <= 3; h++) {
        const w = 2 * Math.PI * h * midiToHz(midi), level = time => loud / h ** 2 * (midi === 67 ? asked(time) : 1);
        ref[i] += level(t) * Math.sin(w * t);
        if (t > way) mic[i] += .5 * level(t - way) * Math.sin(w * (t - way) + midi + h);
      }
      if (struck && t > 6.15) for (let h = 1; h <= 4; h++) mic[i] += .008 / h ** 1.3 * Math.min(1, (t - 6.15) / .004) * Math.exp(-(t - 6.15) * (2 + h)) * Math.sin(2 * Math.PI * h * midiToHz(67) * (t - 6.15));
      rng = (rng * 1664525 + 1013904223) >>> 0;
      mic[i] += (rng / 4294967296 - .5) * .0006;
    }
    for (let end = 9600; end < n; end += hop) {
      const time = end / rate;
      ear.hear(mic.subarray(end - CAPTURE_SIZE, end), ref.subarray(end - 9600, end), way, time);
      if (time > 6.22 && time < 6.4) taken.push(ear.mic[67 - ear.low] - ear.rest[67 - ear.low]);
      if (time > 6.05 && time < 6.5) top = Math.max(top, ear.steady(67));
    }
    return { taken: taken.sort((a, b) => a - b)[taken.length >> 1], top };
  };
  const alone = listen(false), struck = listen(true);
  assert.ok(alone.taken > 18, `The question has to get quieter by 18 dB: ${alone.taken}`);
  assert.ok(alone.top < 0, `The app alone is no strike: ${alone.top}`);
  assert.ok(struck.top > 1.5, `The same note struck into the question: ${struck.top}`);
});

test('after a wrong note only that note has to be put right', () => {
  const p = createProfile();
  p.mode = 'triples';
  const tr = new Training(p, randomSource(7));
  for (let guard = 0; tr.current.anchor && guard < 20; guard++) for (const note of tr.current.notes) tr.submitKey(note.midi, .5);
  while (new Set(tr.current.notes.map(note => note.midi)).size < 3) {
    for (const note of tr.current.notes) tr.submitKey(note.midi, .5);
    if (tr.review) tr.nextRound();
  }
  const task = tr.current, [a, b, c] = task.notes.map(note => note.midi), other = [59, 61, 63, 66, 68].find(midi => ![a, b, c].includes(midi));
  assert.deepEqual([...tr.secondChance], [a]);
  assert.equal(tr.submitKey(a, .5), 'partial');
  assert.equal(tr.submitKey(other, .5), 'wrong');
  assert.deepEqual([...tr.secondChance], [a, b]);
  tr.resumePair(c);
  assert.equal(task.index, 0, 'only the note that was wrong');
  tr.resumePair(b);
  assert.equal(task.index, 1);
  assert.equal(tr.submitKey(b, .5), 'partial');
  assert.equal(tr.submitKey(other, .5), 'wrong');
  assert.equal(task.index, 0);
  tr.resumePair(c);
  assert.equal(tr.submitKey(c, .5), 'correct');
  assert.equal(task.status, 'miss', 'the slip still counts');
  assert.notEqual(tr.current, task);
});

const { KEY_NOTES, keyShift, englishNote, course, TARGET_RANGE } =
  runInContext('({KEY_NOTES,keyShift,englishNote,course,TARGET_RANGE})', context);

test('every major key asks the same course as C and moves it by a tritone at most', () => {
  const lesson = (mode, tonic, stage) => {
    const p = createProfile();
    p.mode = mode;
    p.preferences.tonic = tonic;
    (mode === 'diatonic' ? p : p[mode]).stage = stage;
    const tr = new Training(p, randomSource(9)), asked = [];
    for (let i = 0; i < 12; i++) {
      if (tr.review) tr.nextRound();
      const task = tr.current;
      asked.push((task.notes ?? [task.note]).map(n => n.midi).join('>'));
      if (i === 4) tr.submitKey(task.note.midi + 1, .5);
      for (const n of task.notes ?? [task.note]) tr.submitKey(n.midi, .5);
    }
    return { asked, shift: keyShift(p), low: course(p).low, high: course(p).high, blocked: course(p).blocked, stages: course(p).stages.length };
  };
  const inC = Object.fromEntries(['diatonic', 'pairs', 'triples', 'harmony', 'chromatic'].map(mode => [mode, lesson(mode, 0, 9)]));
  const shifts = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    shifts.push(lesson('diatonic', tonic, 9).shift);
    for (const mode of ['diatonic', 'pairs', 'triples']) assert.deepEqual(lesson(mode, tonic, 9).asked, inC[mode].asked, `${mode} ${tonic}`);
    assert.deepEqual(lesson('chromatic', tonic, 9), inC.chromatic, 'chromatic lessons have no key');
    // The listener over the pad knows the notes 50 to 88. No task may lie beyond them, and no stage may be lost.
    const chords = lesson('harmony', tonic, 14);
    assert.ok(chords.low + chords.shift >= 50 && chords.high + chords.shift <= 88, `${tonic}: ${chords.low + chords.shift}-${chords.high + chords.shift}`);
    assert.ok(chords.high - chords.low >= 28 && !chords.blocked && chords.stages === 15, String(tonic));
  }
  assert.deepEqual(shifts, [0, 1, 2, 3, 4, 5, 6, -5, -4, -3, -2, -1]);
  // A range that lies outside in the new key falls back to the default one.
  const p = createProfile();
  p.mode = 'harmony';
  p.preferences.tonic = 5;
  p.range = { low: 83, high: 84 };
  assert.deepEqual({ low: course(p).low, high: course(p).high }, { low: TARGET_RANGE.low, high: 83 });
});

test('notes are spelled as the key signature asks, with C flat in the higher octave', () => {
  const scale = (tonic, name) => [0, 2, 4, 5, 7, 9, 11, 12].map(step => name(60 + (tonic > 6 ? tonic - 12 : tonic) + step, KEY_NOTES[tonic])).join(' ');
  const de = (midi, spelling) => germanNote(midi, false, spelling), en = (midi, spelling) => englishNote(midi, { spelling });
  assert.equal(scale(0, de), 'c′ d′ e′ f′ g′ a′ h′ c″');
  assert.equal(scale(5, de), 'f′ g′ a′ b′ c″ d″ e″ f″');
  assert.equal(scale(6, de), 'ges′ as′ b′ ces″ des″ es″ f″ ges″');
  assert.equal(scale(11, de), 'h cis′ dis′ e′ fis′ gis′ ais′ h′');
  assert.equal(scale(6, en), 'Gb4 Ab4 Bb4 Cb5 Db5 Eb5 F5 Gb5');
  assert.equal(scale(4, en), 'E4 F#4 G#4 A4 B4 C#5 D#5 E5');
  assert.equal(KEY_NOTES.map(notes => [...notes.values()].reduce((sum, n) => sum + n.sign, 0)).join(' '), '0 -5 2 -3 4 -1 -6 1 -4 3 -2 5');
});

test('the key belongs to the profile and keeps its own response times', () => {
  const p = createProfile(), a = makeInterval(note(69), note(64));
  const inC = timeMode(p);
  assert.match(inC, /[a-z]$/);
  recordTime(p, { interval: a }, 1.1, inC);
  p.preferences.tonic = 7;
  assert.equal(timeMode(p), inC + '-7');
  recordTime(p, { interval: a }, 2.4, timeMode(p));
  assert.equal(new Training(p).mode, inC + '-7');
  const again = parseProfile(JSON.stringify(p));
  assert.equal(again.preferences.tonic, 7);
  assert.deepEqual(Object.keys(again.timing), [inC, inC + '-7']);
  again.preferences.tonic = 0;
  assert.equal(new Training(again).mode, inC, 'back in C the times from C count');
  again.mode = 'chromatic';
  again.preferences.tonic = 7;
  assert.equal(timeMode(again), inC, 'the chromatic modes have no key');
  for (const wrong of [12, -1, 1.5, '3', null, 'length']) {
    p.preferences.tonic = wrong;
    assert.equal(parseProfile(JSON.stringify(p)).preferences.tonic, 0, String(wrong));
  }
});

test('the issue recorder logs the notes as they sounded', () => {
  const { recorder } = issueSession();
  recorder.prompt({ playbackId: 1, start: 1, join: 2, lastJoin: 2, end: 3 }, { id: 1, notes: [{ midi: 60 }, { midi: 64 }] }, 'pure', -5);
  assert.deepEqual([...recorder.targets], [55, 59]);
  assert.deepEqual([...recorder.pending].map(n => n.midi), [55, 59]);
});

test('the app carries a version and brings everything it needs to be installed', () => {
  assert.match(html.match(/<meta name="version" content="([^"]*)">/)[1], /^20\d\d\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])(?:\.\d+)?$/);
  const file = name => readFileSync(new URL('../' + name, import.meta.url));
  const manifest = JSON.parse(file('manifest.webmanifest'));
  for (const icon of manifest.icons) assert.ok(file(icon.src).length, icon.src);
  for (const [, name] of html.matchAll(/<link rel="[^"]*" href="([^"]+)"/g)) assert.ok(file(name).length, name);
  for (const [, name] of file('sw.js').toString().match(/FILES = \[(.*)\]/)[1].matchAll(/'([^']*)'/g)) if (name) assert.ok(file(name).length, name);
});

test('harmony three-note scaffolding isolates one target interval after misses without 4-easy/double-leap ping-pong', () => {
  for (const mode of ['harmony', 'chromaticHarmony']) {
    const p = createProfile();
    p.mode = mode;
    p[mode].stage = mode === 'harmony' ? 14 : 12;
    const g = new Training(p, randomSource(1337));
    // Complete anchor cleanly
    for (const n of g.current.notes) g.submitKey(n.midi, .35);
    let maxReliefRun = 0, reliefRun = 0, doubleHardAfterMiss = 0, isolatedTargets = 0;
    for (let i = 0; i < 30; i++) {
      const t = g.current;
      const [link, e1, e2] = t.intervals;
      const hardCount = (link && link.span >= 6 ? 1 : 0) + (e1 && e1.span >= 6 ? 1 : 0) + (e2 && e2.span >= 6 ? 1 : 0);
      if (t.role === 'relief') {
        reliefRun++;
        maxReliefRun = Math.max(maxReliefRun, reliefRun);
      } else {
        reliefRun = 0;
        if (i > 0 && hardCount >= 2) doubleHardAfterMiss++;
        if (hardCount === 1 && (!link || link.span <= 2) && Math.min(e1.span, e2.span) <= 4) isolatedTargets++;
      }
      // Simulate a learner who struggles with spans >= 6 (misses half of them)
      if (!t.anchor && hardCount >= 1 && i % 2 === 0) {
        const missIdx = e1.span >= 6 ? 1 : e2.span >= 6 ? 2 : 0;
        for (let k = 0; k < missIdx; k++) g.submitKey(t.notes[k].midi, .35);
        g.submitKey(t.notes[missIdx].midi + (t.notes[missIdx].midi < 75 ? 2 : -2), .35);
      }
      while (g.current === t && !g.review) g.submitKey(g.current.note.midi, .35);
      if (g.review) g.nextRound();
    }
    assert.ok(maxReliefRun <= 2, `${mode}: got ${maxReliefRun} consecutive baby relief tasks (expected <= 2)`);
    assert.equal(doubleHardAfterMiss, 0, `${mode}: stacked >= 2 hard intervals during recovery`);
    assert.ok(isolatedTargets >= 5, `${mode}: expected isolated 2-of-3 eased targets, got ${isolatedTargets}`);
  }
});

test('shrinking stage transitions shift windows to keep note count and never deadlock keyboardRange across all eight modes', () => {
  const { TRAINING_MODES, course, activeStage } = runInContext('({ TRAINING_MODES, course, activeStage })', context);
  const rng = randomSource(999);
  for (const mode of TRAINING_MODES) {
    const baseP = createProfile();
    baseP.mode = mode;
    const c = course(baseP, mode);
    for (let stNum = 1; stNum < c.stages.length; stNum++) {
      const prevStage = c.stages[stNum - 1];
      const allPrev = [...prevStage.moves.keys()];
      for (const endNote of [allPrev[0], allPrev.at(-1)]) {
        const p = createProfile();
        p.mode = mode;
        const ms = mode === 'diatonic' ? p : p[mode];
        ms.stage = stNum;
        const g = new Training(p, rng);
        g.history = [endNote];
        g.changeStage(stNum + 1, 'advance');
        g.round = [];
        g.addNextTask();
        for (let k = 0; k < 6; k++) {
          const t = g.current;
          const kr = g.keyboardRange;
          for (const n of (t.notes ?? [t.note])) {
            assert.ok(n.midi >= kr.low && n.midi <= kr.high,
              `${mode} ${stNum}->${stNum + 1} from ${endNote.midi}: note ${n.midi} locked outside [${kr.low},${kr.high}]`);
          }
          for (const n of (t.notes ?? [t.note])) g.submitKey(n.midi, .35);
          if (g.review) g.nextRound();
        }
        const rt = parseProfile(JSON.stringify(p));
        assert.deepEqual(
          [activeStage(rt, mode).low, activeStage(rt, mode).high],
          [activeStage(p, mode).low, activeStage(p, mode).high],
        );
      }
    }
  }
  // Specifically verify diatonic 6->7 from high C6 (84) keeps 11 notes and graduates cleanly to stage 8
  const p7 = createProfile();
  p7.stage = 6;
  const g7 = new Training(p7, randomSource(77));
  const c6 = [...g7.stage.moves.keys()].find(n => n.midi === 84);
  g7.history = [c6];
  g7.changeStage(7, 'advance');
  assert.equal(g7.stage.moves.size, 11);
  assert.ok(g7.stage.contains(c6));
  g7.round = [];
  g7.addNextTask();
  let steps = 0;
  while (p7.stage === 7 && ++steps < 160) {
    const kr = g7.keyboardRange;
    assert.ok(g7.current.note.midi >= kr.low && g7.current.note.midi <= kr.high);
    g7.submitKey(g7.current.note.midi, .35);
    if (g7.review) g7.nextRound();
  }
  assert.equal(p7.stage, 8, `shifted stage 7 did not advance in ${steps} steps`);
});
