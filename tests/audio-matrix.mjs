import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script, createContext, runInContext } from 'node:vm';

export function loadTrainer(path = process.argv[2] ?? process.env.TRAINER_HTML ?? new URL('../index.html', import.meta.url)) {
  const localPath = path instanceof URL ? fileURLToPath(path) : resolve(path);
  const html = readFileSync(localPath, 'utf8');
  const context = createContext();
  for (const [, id, body] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
    if (id !== 'application') new Script(body, { filename: `${localPath} (${id})` }).runInContext(context);
  }
  return runInContext(`({
    PitchTracker, Training, createProfile, SCALE, SOUND, FRAME_SIZE, CAPTURE_SIZE,
    midiToHz, renderReference, checkAnswer, ANALYSIS_INTERVAL,
    levelCue: typeof levelCue === 'function' ? levelCue : null,
    echoEngine: typeof ECHO_ENGINE === 'string' ? ECHO_ENGINE : null,
    renderCalibration: typeof renderCalibration === 'function' ? renderCalibration : null,
    responseDecision: typeof responseDecision === 'function' ? responseDecision : null,
    guideSummary: typeof guideSummary === 'function' ? guideSummary : null,
  })`, context);
}

export const rooms = {
  headphones: { taps: [] },
  laptop: { taps: [[.027, .41], [.081, .15], [.17, -.06]], latency: .015 },
  clipped: {
    taps: [[.165, .7], [.238, .29], [.325, -.15], [.435, .085]],
    saturation: .075, latency: .043,
  },
  asymmetric: {
    taps: [[.165, .7], [.238, .29], [.325, -.15], [.435, .085]],
    saturation: .075, asymmetric: true, latency: .043,
  },
};

function readSample(samples, position) {
  const index = Math.floor(position);
  const fraction = position - index;
  return (samples[index] ?? 0) * (1 - fraction) + (samples[index + 1] ?? 0) * fraction;
}

function makeCue(trainer, midi, timbre, start, deviceRate, analysisRate, room, includeReference) {
  const base = trainer.midiToHz(midi);
  const sound = trainer.SOUND[timbre];
  const samples = trainer.renderReference(base, sound, deviceRate);
  const end = start + samples.length / deviceRate;
  const frequencies = sound.partials.map(([multiple]) => base * multiple);
  const metadata = { start, end, base, frequencies };
  if (includeReference) {
    Object.assign(metadata, { latency: room.latency ?? 0, reference: samples, referenceRate: deviceRate });
  }
  return { midi, start, end, samples, metadata, cancelledAt: Infinity };
}

function speakerSample(cues, time, rate, room) {
  let sum = 0;
  for (const [delay, gain] of room.taps) {
    const emittedAt = time - delay;
    for (const cue of cues) {
      if (emittedAt < cue.start || emittedAt >= cue.end) continue;
      const voiceGain = Math.exp(-Math.max(0, emittedAt - cue.cancelledAt) / .007);
      sum += gain * voiceGain * readSample(cue.samples, (emittedAt - cue.start) * rate);
    }
  }
  if (room.saturation) sum = room.saturation * Math.tanh(sum / room.saturation);
  return room.asymmetric ? sum + 4 * sum * sum : sum;
}

const sine = (cycles) => Math.sin(2 * Math.PI * cycles);

export function syntheticPlayer(trainer, { midi, start, hold = .65, level = .063, layout = 'keys', cents = 0 }) {
  const hz = trainer.midiToHz(midi) * 2 ** (cents / 1200);
  return {
    midi, start, heardAt: start, endsAt: start + hold,
    sample(time) {
      const age = time - start;
      if (age < 0 || age >= hold) return 0;
      const phase = hz * age;
      let shape;
      switch (layout) {
        case 'flute':
          shape = sine(phase);
          break;
        case 'voice': {
          const vibrato = .038 * sine(4 * age);
          shape = .74 * sine(phase + vibrato) + .29 * sine(2 * (phase + vibrato));
          break;
        }
        case 'weak':
          shape = .12 * sine(phase) + sine(2 * phase) + .27 * sine(3 * phase);
          break;
        default:
          shape = .68 * sine(phase) + .32 * sine(2.0004 * phase) +
            .19 * sine(3.001 * phase) + .1 * sine(4.003 * phase);
          break;
      }
      const envelope = Math.min(1, age / (layout === 'voice' ? .055 : .009), (hold - age) / .017);
      return level * envelope * shape * (layout === 'keys' ? Math.exp(-1.3 * age) : 1);
    },
  };
}

function legacyRegression(trainer, { target, response, timbre, rate, room, onset, layout }) {
  const tracker = new trainer.PitchTracker(rate);
  primeRoom(trainer, tracker, rate, room, { legacy: true, externalReference: false });
  const cue = makeCue(trainer, target, timbre, .11, rate, rate, room, Boolean(trainer.renderCalibration));
  tracker.cue(cue.metadata);
  const player = response === null ? null : syntheticPlayer(trainer, { midi: response, start: onset, layout, level:target===84 && response===84 ? .022 : .063 });
  const duration = Math.max(cue.end + .53, (player?.endsAt ?? 0) + .16);
  const microphone = new Float32Array(Math.ceil(duration * rate));
  const cues = [cue];
  let previous = 0;

  // Preserve the original microphone response, frame timing and scoring thresholds.
  for (let index = 0; index < microphone.length; index++) {
    const time = index / rate;
    const value = speakerSample(cues, time, rate, room) + (player?.sample(time) ?? 0);
    previous += .83 * (value - previous);
    microphone[index] = previous;
  }
  const frame = new Float32Array(trainer.CAPTURE_SIZE);
  const events = [];
  const intervals = rate === 11025 ? [.015, .026, .018, .021] : [trainer.ANALYSIS_INTERVAL];
  let hop = 0;
  for (let end = trainer.FRAME_SIZE; end < microphone.length;) {
    frame.fill(0);
    frame.set(microphone.subarray(Math.max(0, end - frame.length), end), Math.max(0, frame.length - end));
    const time = end / rate;
    const observation = tracker.process(frame, time);
    const correct = trainer.checkAnswer(target, observation.midi) === 'correct';
    if (observation.stableFor >= (correct ? .062 : .108)) {
      events.push({ time, midi: observation.midi });
      tracker.commit(observation.midi);
      tracker.cue({ start: time + .012 });
    }
    end += Math.round(rate * intervals[hop++ % intervals.length]);
  }
  return events;
}

function biquad(type, cutoff, deviceRate) {
  const radians = 2 * Math.PI * cutoff / deviceRate;
  const cosine = Math.cos(radians);
  const alpha = Math.sin(radians) / (2 * .707);
  const a0 = 1 + alpha;
  const a1 = -2 * cosine / a0;
  const a2 = (1 - alpha) / a0;
  const highpass = type === 'highpass';
  const b0 = (1 + (highpass ? cosine : -cosine)) / (2 * a0);
  const b1 = (highpass ? -2 : 2) * b0;
  let z1 = 0;
  let z2 = 0;
  return (input) => {
    const output = b0 * input + z1;
    z1 = b1 * input - a1 * output + z2;
    z2 = b0 * input - a2 * output;
    return output;
  };
}

const directOutput = { taps: [[0, 1]] };

export function primeRoom(trainer, tracker, deviceRate, room, {
  legacy = false, externalReference = !legacy, unfiltered = false,
} = {}) {
  if (!tracker.beginCalibration) return;
  const stride = legacy ? 1 : Math.max(1, Math.round(deviceRate / 12000));
  const rate = deviceRate / stride;
  const samples = trainer.renderCalibration(deviceRate);
  const start = -.94;
  const end = start + samples.length / deviceRate;
  const cue = { start, end, samples, cancelledAt: Infinity };
  tracker.beginCalibration({ start, end, samples, referenceRate: deviceRate, gain: 1 });
  const before = Math.round(-1.0 * rate);
  const after = Math.round(-.04 * rate);
  const rawMic = new Float32Array(after - before);
  const rawRef = new Float32Array(rawMic.length);
  const high = biquad('highpass', 36, deviceRate);
  const low = biquad('lowpass', Math.min(3900, deviceRate * .19), deviceRate);
  const refHigh = biquad('highpass', 36, deviceRate);
  const refLow = biquad('lowpass', Math.min(3900, deviceRate * .19), deviceRate);
  let prior = 0;
  for (let i = 0; i < rawMic.length; i++) {
    let mic = 0, ref = 0;
    for (let band = 0; band < stride; band++) {
      const time = ((before + i) * stride + band) / deviceRate;
      const signal = speakerSample([cue], time, deviceRate, room);
      prior += .83 * (signal - prior);
      mic += unfiltered ? signal : legacy ? prior : low(high(signal));
      ref += refLow(refHigh(readSample(samples, (time - start) * deviceRate)));
    }
    rawMic[i] = mic / stride;
    rawRef[i] = ref / stride;
  }
  const mic = new Float32Array(trainer.CAPTURE_SIZE);
  const ref = new Float32Array(tracker.canceller.refRingSize);
  const hop = Math.round(trainer.ANALYSIS_INTERVAL * rate);
  for (let i = hop; i <= rawMic.length; i += hop) {
    const input = rawMic.subarray(Math.max(0, i - mic.length), i);
    mic.fill(0);
    mic.set(input, mic.length - input.length);
    const output = rawRef.subarray(Math.max(0, i - ref.length), i);
    ref.fill(0);
    ref.set(output, ref.length - output.length);
    tracker.process(mic, (before + i) / rate, externalReference ? ref : null);
    if (!tracker.canceller.calibration) break;
  }
}

export function simulateTraining(trainer, {
  deviceRate, room, initialMidi = 60, stage = 1, timbre = 'felt', duration = 3, answerCue,
}) {
  const stride = Math.max(1, Math.round(deviceRate / 12000));
  const analysisRate = deviceRate / stride;
  const tracker = new trainer.PitchTracker(analysisRate);
  primeRoom(trainer, tracker, deviceRate, room);
  const profile = trainer.createProfile();
  profile.stage = stage;
  const training = new trainer.Training(profile, () => .5);
  const initialNote = trainer.SCALE.find(({ midi }) => midi === initialMidi);
  assert.ok(initialNote, `Unavailable initial MIDI ${initialMidi}`);
  training.current.note = initialNote;
  training.history[0] = initialNote;
  const highpass = biquad('highpass', 36, deviceRate);
  const lowpass = biquad('lowpass', Math.min(3900, deviceRate * .19), deviceRate);
  const refHighpass = biquad('highpass', 36, deviceRate);
  const refLowpass = biquad('lowpass', Math.min(3900, deviceRate * .19), deviceRate);
  const ring = new Float32Array(trainer.CAPTURE_SIZE);
  const frame = new Float32Array(trainer.CAPTURE_SIZE);
  const refRing = new Float32Array(tracker.canceller.refRingSize);
  const referenceFrame = new Float32Array(refRing.length);
  const cues = [];
  const events = [];
  const players = [];

  function startCue(now) {
    const previous = cues.at(-1);
    if (previous) previous.cancelledAt = now;
    const cue = makeCue(trainer, training.current.note.midi, timbre, now + .012, deviceRate, analysisRate, room, true);
    cues.push(cue);
    tracker.cue(cue.metadata);
    const player = answerCue?.(cue, cues.length - 1, { events, players, training });
    if (player) players.push(player);
  }

  startCue(.128);
  const hop = Math.round(analysisRate * trainer.ANALYSIS_INTERVAL);
  let frameEnd = trainer.FRAME_SIZE;
  let index = 0;
  let sum = 0;
  let refSum = 0;
  for (let sample = 0; sample < duration * deviceRate; sample++) {
    const time = sample / deviceRate;
    let input = speakerSample(cues, time, deviceRate, room);
    for (const player of players) input += player.sample(time);
    sum += lowpass(highpass(input));
    refSum += refLowpass(refHighpass(speakerSample(cues, time, deviceRate, directOutput)));
    if ((sample + 1) % stride) continue;

    ring[index % ring.length] = sum / stride;
    refRing[index % refRing.length] = refSum / stride;
    index++;
    sum = 0;
    refSum = 0;
    if (index < frameEnd) continue;
    frameEnd += hop;
    const frameTime = (sample + 1) / deviceRate;
    const cue = cues.at(-1);
    if (frameTime < cue.start) continue;

    const cursor = index % ring.length;
    frame.set(ring.subarray(cursor));
    frame.set(ring.subarray(0, cursor), ring.length - cursor);
    const refCursor = index % refRing.length;
    referenceFrame.set(refRing.subarray(refCursor));
    referenceFrame.set(refRing.subarray(0, refCursor), refRing.length - refCursor);
    const observation = tracker.process(frame, frameTime, trainer.renderCalibration ? referenceFrame : null);
    if (observation.midi === undefined) continue;
    const answer = training.submit(observation.midi, observation.stableFor, frameTime - cue.start, observation.strongAttack);
    if (!answer) continue;
    events.push({ time: frameTime, midi: observation.midi, target: cue.midi, answer });
    tracker.commit(observation.midi);
    if (training.review) training.nextRound();
    startCue(frameTime);
  }
  return { cues, events, players, points: profile.points, rounds: profile.rounds };
}

export function assertAnswers(result, answers, { tolerance = .42, maxLatency = .26 } = {}) {
  const { events, players, cues } = result;
  assert.equal(players.length, answers.length, 'Number of injected responses');
  assert.equal(events.length, answers.length, 'Number of accepted responses');
  for (const [index, answer] of answers.entries()) {
    const event = events[index];
    const player = players[index];
    const latency = event.time - player.heardAt;
    assert.equal(event.target, cues[index].midi, `Target ${index + 1}`);
    assert.equal(event.answer, answer, `Verdict ${index + 1}`);
    assert.ok(Math.abs(event.midi - player.midi) < tolerance,
      `Response ${index + 1}: expected MIDI ${player.midi} within ${tolerance} semitones, received ${event.midi.toFixed(2)}`);
    assert.ok(latency >= 0 && latency < maxLatency,
      `Response ${index + 1}: accepted at ${Math.round(latency * 1000)} ms relative to player onset, expected 0 to under ${maxLatency * 1000} ms`);
  }
}

export function summary(group = 'Audio cases') {
  let passed = 0;
  let failures = 0;
  const latencies = [];
  return {
    run(label, result, verify) {
      try {
        verify(result);
        for (const [index, player] of (result.players ?? []).entries()) {
          if (result.events[index]) latencies.push(Math.round(1000 * (result.events[index].time - player.heardAt)));
        }
        passed++;
        if (process.env.AUDIO_VERBOSE === '1') console.log(`PASS ${label}`);
      } catch (error) {
        failures++;
        const events = result.events.map(({ time, midi, target, answer }) => ({
          atMs: Math.round(time * 1000),
          midi: Number.isFinite(midi) ? Number(midi.toFixed(2)) : midi,
          target,
          answer,
        }));
        const starts = (result.players ?? []).map(({ heardAt }) => Math.round(heardAt * 1000));
        const message = error.message.replace(/\s*\n\s*/g, ' ').trim();
        console.log(`FAIL ${label}
  ${message}
  Player onsets (ms): ${JSON.stringify(starts)}
  Accepted events: ${JSON.stringify(events)}`);
      }
    },
    finish() {
      latencies.sort((first, second) => first - second);
      const latencyMs = latencies.length ? {
        min: latencies[0], median: latencies[Math.floor(latencies.length / 2)], max: latencies.at(-1),
      } : null;
      console.log(group, { passed, failures, latencyMs });
      if (failures) process.exitCode = 1;
    },
  };
}

function runRegressionMatrix(trainer) {
  const results = summary('Pitch tracker regressions');
  const configurations = [
    { target: 45, timbre: 'wood', rate: 11025 },
    { target: 52, timbre: 'bell', rate: 12000 },
    { target: 60, timbre: 'felt', rate: 12000 },
    { target: 65, timbre: 'wood', rate: 11025 },
    { target: 71, timbre: 'felt', rate: 16000 },
    { target: 76, timbre: 'bell', rate: 12000 },
    { target: 84, timbre: 'pure', rate: 12000 },
  ];
  for (const { target, timbre, rate } of configurations) {
    for (const [roomName, room] of Object.entries(rooms)) {
      for (const [response, onset, layout] of [
        [null], [target, .165, 'keys'], [target, .40, 'flute'], [target, .75, 'voice'],
        [target - 12, .44, 'keys'], [target + 12, .63, 'keys'], [target + 1, .35, 'keys'],
      ]) {
        const events = legacyRegression(trainer, { target, response, onset, layout, timbre, rate, room });
        const playerLabel = response === null ? 'echo only' : `player MIDI ${response} (${layout})`;
        const label = `regression ${rate} Hz ${roomName} ${timbre} prompt MIDI ${target}, ${playerLabel}`;
        const players = response === null ? [] : [{ heardAt: onset }];
        results.run(label, { events, players }, () => {
          // MIDI 96 lies outside the 1850 Hz input band. It must never
          // score as the requested c‴, even when its fundamental is rejected.
          if (response && trainer.midiToHz(response)>1850) {
            assert.ok(events.every(e=>trainer.checkAnswer(target,e.midi)!=='correct'));
            return;
          }
          assert.equal(events.length, response === null ? 0 : 1, 'Number of accepted responses');
          if (response === null) return;
          const event = events[0];
          assert.ok(Math.abs(event.midi - response) < .42,
            `Expected MIDI ${response} within .42 semitones, received ${event.midi.toFixed(2)}`);
          assert.ok(event.time >= onset && event.time - onset < .26,
            `Accepted at ${Math.round(1000 * (event.time - onset))} ms relative to player onset, expected 0 to under 260 ms`);
        });
      }
    }
  }
  results.finish();
}

function runTrainingMatrix(trainer) {
  const results = summary('Training and follow-up prompts');
  for (const deviceRate of [44100, 48000]) {
    for (const [roomName, room] of Object.entries(rooms)) {
      function exercise(name, options, answers, points, verify = () => {}) {
        const result = simulateTraining(trainer, { deviceRate, room, ...options });
        results.run(`training ${deviceRate} Hz ${roomName} ${name}`, result, () => {
          assertAnswers(result, answers);
          assert.equal(result.points, points, 'Profile points');
          verify(result);
        });
      }

      exercise('echo without a player', {}, [], 0);
      if (room === rooms.asymmetric) {
        // D4 reflections turn in phase near the end of the felt cue. A real
        // unison there must still score once without shifting the next cue.
        exercise('D4 release without a player', { initialMidi: 62 }, [], 0);
        for (const [layout, delay, level, hold] of [
          ['voice', 1.24, .015, .30], ['voice', 1.29, .063, .30], ['keys', 1.29, .063, .65],
        ]) {
          exercise(`D4 release with ${layout} at ${delay}s`, {
            initialMidi: 62,
            answerCue: (cue, index) => !index && syntheticPlayer(trainer, {
              midi: cue.midi, start: cue.start + delay, hold, layout, level,
            }),
          }, ['correct'], 0);
        }
      }
      // The starting pitch is an ungraded anchor, including any retries.
      exercise('held note across the next prompt', {
        answerCue: (cue, index) => index === 0 && syntheticPlayer(trainer, {
          midi: cue.midi, start: cue.start + .18, hold: 1.65, layout: 'flute',
        }),
      }, ['correct'], 0, ({ cues, players }) => {
        assert.notEqual(cues[1].midi, cues[0].midi);
        assert.ok(cues[1].start < players[0].endsAt);
      });
      exercise('complete round with five separate onsets', {
        duration: 5.2,
        answerCue: (cue, index, { players }) => index < 5 && syntheticPlayer(trainer, {
          midi: cue.midi, start: Math.max(cue.start + .24, (players.at(-1)?.endsAt ?? 0) + .20),
          hold: .29,
        }),
      }, Array(5).fill('correct'), 131, ({ rounds, players, cues }) => {
        assert.equal(rounds, 1);
        assert.equal(cues.length, 6);
        for (const [index, player] of players.slice(1).entries()) {
          assert.ok(player.start - players[index].endsAt >= .199, 'Independent responses separated by silence in the player channel');
          assert.notEqual(cues[index].midi, cues[index + 1].midi);
        }
      });
      exercise('release and play the same wrong pitch again, then correct it', {
        duration: 3.4,
        answerCue: (cue, index, { players }) => index < 3 && syntheticPlayer(trainer, {
          midi: cue.midi + (index < 2 ? 1 : 0),
          start: Math.max(cue.start + .25, (players.at(-1)?.endsAt ?? 0) + .35),
          hold: .29, layout: 'flute',
        }),
      }, ['repeat', 'repeat', 'correct'], 0, ({ players, cues }) => {
        assert.equal(players[0].midi, players[1].midi);
        assert.ok(players[1].start - players[0].endsAt >= .349, 'The same pitch has a genuine new attack');
        assert.equal(cues[0].midi, cues[1].midi);
        assert.notEqual(cues[2].midi, cues[3].midi);
      });
    }
  }
  results.finish();
}

export const mildRoom = { taps: [[.024, .20], [.087, .055]], latency: .015 };

function runEarlyVoiceMatrix(trainer) {
  const results = summary('Early quiet voice responses');
  const cases = [
    { midi: 60, name: 'headphones', room: rooms.headphones },
    { midi: 64, name: 'room', room: mildRoom },
    { midi: 67, name: 'clipped room', room: rooms.clipped },
  ];
  for (const deviceRate of [44100, 48000]) {
    for (const delay of [0, .027]) {
      for (const { midi, name, room } of cases) {
        const result = simulateTraining(trainer, {
          deviceRate, room, initialMidi: midi, duration: 2.45,
          answerCue: (cue, index) => index === 0 && syntheticPlayer(trainer, {
            midi, start: cue.start + delay, layout: 'voice', level: .009,
          }),
        });
        const label = `early quiet voice ${deviceRate} Hz ${name} MIDI ${midi}, starts ${Math.round(delay * 1000)} ms after prompt`;
        results.run(label, result, () => {
          assertAnswers(result, ['correct'], { maxLatency: .25 });
          assert.equal(result.points, 0, 'No points for the starting pitch');
          assert.equal(result.cues.length, 2, 'The correct answer starts exactly one new prompt');
        });
      }
    }
  }
  results.finish();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const suites = {
    regression: runRegressionMatrix,
    training: runTrainingMatrix,
    early: runEarlyVoiceMatrix,
  };
  const selection = process.env.AUDIO_SUITE ?? 'all';
  try {
    if (selection !== 'all' && !Object.hasOwn(suites, selection)) {
      throw new Error(`Unknown AUDIO_SUITE "${selection}". Choose all, regression, training, or early.`);
    }
    const trainer = loadTrainer();
    const selected = selection === 'all' ? Object.values(suites) : [suites[selection]];
    for (const run of selected) run(trainer);
  } catch (error) {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  }
}
