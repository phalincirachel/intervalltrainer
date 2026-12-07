import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadTrainer } from './audio-matrix.mjs';
import { replayCapturedAudio } from './flight-recordings.mjs';

const root = new URL('../', import.meta.url);
const paths = readdirSync(root).filter(name => /^flight-(android|chromebook)-.*\.wav$/i.test(name));
const engine = loadTrainer();
const devices = new Set();
let failures = 0;

function check(description, verify) {
  try {
    verify();
    console.log('PASS ' + description);
  } catch (error) {
    failures++;
    console.error('FAIL ' + description + '\n  ' + error.message);
  }
}

for (const path of paths) {
  const recording = readDiagnosticWav(new URL(path, root));
  const { meta, mic, ref } = recording;
  const quiet = meta.events.find(event => event.type === 'stage' && event.stage === 'quiet');
  const waiting = meta.events.find(event => event.type === 'stage' && event.stage === 'waiting');
  if (!quiet || !waiting || waiting.time - quiet.time < 59) continue;
  const device = meta.userAgent.includes('Android') ? 'Android' : 'Chromebook';
  devices.add(device);
  check(device + ' | complete recorded silence phase', () => {
    const notes = replayCapturedAudio(recording, { engine, until: waiting.time });
    assert.equal(notes.length, 0, 'Echo received ' + notes.length + ' verdicts: ' + JSON.stringify(notes.slice(0, 3)));
  });

  // The opening note has a known ground truth, a cold app and no player.
  const until = quiet.time + 1.65;
  const samples = meta.frames.find(frame => frame.time >= until)?.end ?? mic.length;
  const micStart = mic.slice(0, samples);
  const refStart = ref.slice(0, samples);
  const rate = meta.audio.analysisRate;
  const delayed = (array, index, seconds) => array[index - Math.round(rate * seconds)] || 0;
  for (const [label, transform, reference] of [
    ['cold start without a reference', micStart, null],
    ['live reference dropped mid-cue', micStart,
      refStart.map((value, i) => i > rate * .8 ? value : 0)],
    ['playback gain increased and compressed',
      micStart.map(value => .035 * Math.tanh(value * 3 / .035)), refStart.map(value => value * 1.4)],
    ['moving speaker with a 220 ms reflection',
      micStart.map((value, i) => value * (i < rate * .44 ? .7 : 1.35) + .5 * delayed(micStart, i, .220)), refStart],
  ]) {
    check(device + ' | ' + label, () => {
      const notes = replayCapturedAudio(recording, { engine, until, microphone: transform, reference });
      assert.equal(notes.length, 0, 'Echo received ' + notes.length + ' verdicts');
    });
  }

  const example = {
    'flight-android-2026-12-07T13-52-39-996Z.wav': { from: 76.34, genuine: 65, until: 77.04 },
    'flight-chromebook-2026-12-07T13-44-47-693Z.wav': { from: 100.92, genuine: 60, until: 101.46 },
  }[path];
  if (example) {
    check(device + ' | held player note across a neighbouring cue', () => {
      const notes = replayCapturedAudio(recording, { engine, from: example.from, until: example.until });
      assert.deepEqual(notes.map(note => Math.round(note.midi)), [example.genuine], JSON.stringify(notes));
    });
  }
  if (path === 'flight-chromebook-2026-12-07T13-44-47-693Z.wav') {
    check('Chromebook | recorded D4 played during C4', () => {
      const sampleAt = time => meta.frames[0].end + Math.round((time - meta.frames[0].time) * rate);
      const start = sampleAt(quiet.time + .27);
      const take = mic.subarray(sampleAt(163.163), sampleAt(163.354));
      const mixed = micStart.slice();
      for (let i = 0; i < take.length; i++) {
        const envelope = Math.min(1, i / (.008 * rate), (take.length - i) / (.016 * rate));
        mixed[start + i] += .78 * envelope * take[i];
      }
      const notes = replayCapturedAudio(recording, { engine, until: quiet.time + .90, microphone: mixed });
      assert.deepEqual(notes.map(note => Math.round(note.midi)), [62], JSON.stringify(notes));
      assert.equal(notes[0].answer, 'wrong');
      assert.ok(notes[0].time >= quiet.time + .27 && notes[0].time < quiet.time + .55);
    });
  }
}
if (devices.size !== 2) {
  console.error('Expected at least one full Android and Chromebook flight recording in the project directory.');
  failures++;
}
if (failures) process.exitCode = 1;
