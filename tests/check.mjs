import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script, createContext, runInContext } from 'node:vm';
import { test } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const context = createContext();
for (const [, id, source] of html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)) {
  const script = new Script(source, { filename: id });
  if (id !== 'application') script.runInContext(context);
}
const {
  STAGES, SCALE, makeInterval, createProfile, parseProfile, overallProgress, checkAnswer, Training,
  recordAccuracyMilestone,
  Yin, PitchTracker, FRAME_SIZE, CUE_RELEASE, SOUND, midiToHz,
} = runInContext(`({ STAGES, SCALE, makeInterval, createProfile, parseProfile,
  overallProgress, checkAnswer, Training, recordAccuracyMilestone, Yin, PitchTracker, FRAME_SIZE, CUE_RELEASE, SOUND, midiToHz })`, context);

const note = (midi) => SCALE.find((item) => item.midi === midi);
const steps = (key) => Number(key.split(':')[0]);

function randomSource(seed = 42) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// Plays one round of five notes. `fails` decides whether the first answer to a task is wrong.
function playRound(game, fails = () => false, seen = () => {}) {
  for (let index = 0; index < 5; index++) {
    const task = game.current;
    seen(task);
    if (fails(task)) assert.equal(game.submit(task.note.midi + 1, .12, .5), 'wrong');
    assert.equal(game.submit(task.note.midi, .075, .52), 'correct');
  }
  game.nextRound();
  return game.takeEvents();
}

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
  assert.equal(profile.points, 28);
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
  assert.equal(recordAccuracyMilestone(restored, major).title, 'Große Terz');
  const older = { ...profile };
  delete older.accuracyMilestones;
  assert.equal(parseProfile(JSON.stringify(older)).accuracyMilestones.length, 0);
});

test('the curriculum stays with seconds and thirds for six stages and starts in a small register', () => {
  for (const stage of STAGES.slice(0, 6)) assert.ok(stage.pool.every((key) => steps(key) <= 2), stage.title);
  assert.ok(STAGES[0].pool.every((key) => steps(key) === 1));
  assert.deepEqual([STAGES[0].low, STAGES[0].high], [60, 67]);
  assert.ok(STAGES[6].skills.every((key) => key.startsWith('3:5:')));
  for (const stage of STAGES.slice(0, -1)) assert.ok(stage.skills.length > 0, stage.title);
});

test('a flawless learner advances quickly but still spends many rounds on seconds and thirds', () => {
  for (const seed of [34, 91, 432]) {
    const profile = createProfile();
    const game = new Training(profile, randomSource(seed));
    const entered = { 1: 0 };
    let full = null;
    for (let round = 0; round < 200 && full === null; round++) {
      const stage = profile.stage;
      playRound(game, () => false, (task) => {
        assert.ok(task.note.midi >= 45 && task.note.midi <= 76);
        if (!task.interval) return;
        assert.ok(STAGES[stage - 1].allowed(task.interval));
        if (stage <= 6) assert.ok(task.interval.steps <= 2);
      });
      assert.equal(game.review, null);
      assert.ok(profile.stage - stage <= 1);
      entered[profile.stage] ??= round + 1;
      if (overallProgress(profile) === 1) full = round;
    }
    assert.ok(entered[7] >= 40, `Fourths after ${entered[7]} rounds`);
    assert.ok(entered[16] <= 160, `Mixed stage after ${entered[16]} rounds`);
    assert.ok(full !== null && full - entered[16] <= 30);
    assert.equal(JSON.stringify(parseProfile(JSON.stringify(profile))), JSON.stringify(profile));
  }
});

test('regular mistakes keep the learner on the current material', () => {
  for (const seed of [5, 17]) {
    const profile = createProfile();
    const game = new Training(profile, randomSource(seed));
    let count = 0;
    for (let round = 0; round < 60; round++) {
      playRound(game, (task) => task.interval && ++count % 5 === 0, (task) => {
        if (task.interval) assert.equal(task.interval.steps, 1);
      });
    }
    assert.equal(profile.stage, 1);
    assert.ok(overallProgress(profile) < 1 / STAGES.length);
  }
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

test('the teacher offers less new material while it fails and finally goes back one stage', () => {
  const profile = createProfile();
  profile.stage = 4;
  const game = new Training(profile, randomSource(8));
  const initialShare = game.newShare();
  const shares = [];
  let retreat = null;
  for (let round = 0; round < 40 && !retreat; round++) {
    shares.push(game.newShare());
    const events = playRound(game, (task) => task.fresh);
    retreat = events.find((event) => event.type === 'retreat');
  }
  assert.ok(retreat, 'No retreat');
  assert.equal(profile.stage, 3);
  assert.ok(Math.min(...shares) < initialShare, JSON.stringify(shares));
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
  assert.equal(profile.version, 3);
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

function collect(signal, { startsAt = .3, cue = { start: startsAt }, end = 1.5, previous = null, nextCue = false } = {}) {
  const tracker = new PitchTracker(rate);
  if (previous !== null) tracker.commit(previous);
  let prompt = tracker.cue(cue);
  const events = [];
  const hop = Math.round(rate * .022);
  for (let sample = FRAME_SIZE; sample < end * rate; sample += hop) {
    const frame = Float32Array.from({ length: FRAME_SIZE }, (_, index) => signal((sample - FRAME_SIZE + index) / rate, prompt.responseAt));
    const time = sample / rate;
    const observation = tracker.process(frame, time);
    if (observation.stableFor >= .062) {
      events.push({ time, midi: observation.midi });
      if (nextCue) {
        tracker.commit(observation.midi);
        prompt = tracker.cue(typeof nextCue === 'function' ? nextCue(time, events.length) : { start: time + .012 });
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
  const end = start + sound.partials[0][2];
  const attack = Math.min(.008, sound.attack / 2.2);
  const partials = sound.partials.map(([multiple, amplitude, duration]) => {
    const body = duration - CUE_RELEASE;
    const accentEnd = .19 * body;
    const decayEnd = .32 * body;
    const decayLevel = .46 ** ((accentEnd - sound.attack) / (decayEnd - sound.attack));
    return { frequency: midiToHz(midi) * multiple, duration, points: [
      [0, 0], [attack, amplitude * 1.52], [accentEnd, amplitude * decayLevel], [decayEnd, amplitude * .46],
      [body, amplitude * .23], [duration - .016, .0001], [duration, 0],
    ] };
  });
  const tone = (time) => {
    const age = time - start;
    if (age <= 0 || time >= end) return 0;
    let sample = 0;
    for (const { frequency, duration, points } of partials) {
      if (age >= duration) continue;
      const step = points.findIndex(([when]) => when >= age);
      const [left, before] = points[step - 1];
      const [right, after] = points[step];
      const progress = (age - left) / (right - left);
      const amplitude = before && after ? before * (after / before) ** progress : before + (after - before) * progress;
      sample += amplitude * wave(frequency, age);
    }
    return sample;
  };
  return { start, end, latency, frequencies: partials.map(({ frequency }) => frequency), tone };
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
  const hz = midiToHz(midi);
  const partials = [[1, .53, .48], [2, .17, .35], [3, .075, .28], [4, .024, .23]];
  const frequencies = partials.map(([multiple]) => hz * multiple);
  let cueStart = Infinity;
  const voice = (time) => {
    const age = time - cueStart;
    if (age <= 0) return 0;
    return partials.reduce((sum, [multiple, gain, duration]) =>
      sum + gain * Math.min(1, age / .013, Math.max(0, (duration - age) / .14)) * Math.exp(-age * 2.7) * wave(hz * multiple, age), 0);
  };
  const lingering = keyboard(60, .24, .048, darkPartials);
  const background = (time) => lingering(time) + .12 * (.62 * voice(time - .029) + .21 * voice(time - .077) +
    .12 * voice(time - .164) + .05 * voice(time - .233));
  const listen = (input) => {
    cueStart = Infinity;
    let responseAt = Infinity;
    let awaitingResponse = false;
    return collect((time, readyAt) => {
      if (awaitingResponse) responseAt = readyAt;
      return background(time) + input(time - responseAt);
    }, {
      startsAt: .1, end: 1.38,
      nextCue: (time, count) => {
        const start = time + .012;
        awaitingResponse = count === 1;
        if (!awaitingResponse) return { start };
        cueStart = start;
        return { start, end: start + .48, latency: .025, frequencies };
      },
    });
  };
  assert.equal(listen(() => 0).length, 1);
  const random = randomSource();
  const click = Float32Array.from({ length: Math.round(rate * .044) }, () => (random() - .5) * .035);
  assert.equal(listen((time) => click[Math.floor((time - .015) * rate)] || 0).length, 1);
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
  const cue = renderCue(64, .64, 'bell', .048);
  const previous = keyboard(60, .22, .095, [[1, .7, 1.1], [2, .31, 1.25], [3, .22, 1.6], [4, .20, 1.7], [5, .061, 2.1]]);
  const response = keyboard(64, 0, .02, [[1, .35, 2.8], [2, .15, 3], [3, .67, 2.6], [4, .31, 3.8], [5, .061, 4.1], [6, .039, 4.65]]);
  let cueScheduled = false;
  let responseStart = Infinity;
  const events = collect((time, readyAt) => {
    if (cueScheduled) responseStart = readyAt + .15;
    const room = cue.tone(time - .22) + .45 * cue.tone(time - .311) - .2115 * cue.tone(time - .393) + .117 * cue.tone(time - .483);
    return previous(time) + .07 * Math.tanh(.61 * room / .07) + response(time - responseStart);
  }, {
    startsAt: .1, end: 1.87,
    nextCue: (time, count) => {
      cueScheduled = count === 1;
      return cueScheduled ? cue : { start: time + .012 };
    },
  });
  assert.equal(events.length, 2, JSON.stringify(events));
  assert.ok(Math.abs(events[1].midi - 64) < .24 && events[1].time >= responseStart, JSON.stringify(events));
});

test('clipped speaker playback and delayed reflections never supply an answer', () => {
  const hz = midiToHz(60);
  const cue = { start: .16, end: .64, latency: .025, frequencies: [hz, hz * 2, hz * 3] };
  const tone = (time) => {
    const age = time - cue.start;
    if (age <= 0 || time >= cue.end) return 0;
    const envelope = Math.min(1, age / .018, (cue.end - time) / .16) * Math.exp(-age * 1.4);
    return .20 * envelope * (wave(hz, age) + .31 * wave(hz * 2, age) + .12 * wave(hz * 3, age));
  };
  for (const delay of [.026, .18]) {
    const echo = (time) => .05 * Math.tanh((.81 * tone(time - delay) + .20 * tone(time - delay - .059) +
      .11 * tone(time - delay - .148) + .05 * tone(time - delay - .237)) / .05);
    assert.equal(collect(echo, { cue, end: 1.6 }).length, 0);
    const random = randomSource(162);
    const noise = Float32Array.from({ length: rate * 2 }, () => (random() - .5) * .038);
    const withClick = (time, readyAt) => {
      const age = time - readyAt;
      return echo(time) + (age >= 0 && age < .05 ? noise[Math.floor(age * rate)] : 0);
    };
    assert.equal(collect(withClick, { cue, end: 1.6 }).length, 0);
    for (const midi of [60, 48, 62, 72]) {
      let start;
      const events = collect((time, readyAt) => {
        start = readyAt + .015;
        return echo(time) + piano(midi, start, .045, time);
      }, { cue, end: 1.6 });
      assert.ok(events.length && Math.abs(events[0].midi - midi) < .42, `MIDI ${midi} produced ${JSON.stringify(events[0])}`);
      assert.ok(events[0].time >= start && events[0].time - start < .22, `MIDI ${midi} was recognised outside the response window`);
    }
  }
});

test('seconds do not announce a new interval; thirds still do', () => {
  const game = new Training(createProfile(), randomSource());
  game.takeEvents();
  for (const [from, to] of [[59, 60], [60, 62]]) {
    const interval = makeInterval(note(from), note(to));
    game.addTask(note(to), interval);
    assert.equal(game.takeEvents().some(event => event.type === 'intro'), false);
  }
  game.addTask(note(64), makeInterval(note(60), note(64)));
  assert.equal(game.takeEvents().filter(event => event.type === 'intro').map(event => event.title).join(','), 'Große Terz');
});
