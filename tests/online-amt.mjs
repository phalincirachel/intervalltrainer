// node tests/online-amt.mjs [file.wav ...] [--json]
// Keep the microphone channel, including any speaker leak. Never feed target notes
// into the model. Compare a fresh stream per card to the instructed sequence.
import fs from 'node:fs';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { createRecognizer, melody, MODEL, WASM, SIZE, RATE } from '../amt/core.mjs';

const args = process.argv.slice(2);
const files = args.filter(a => !a.startsWith('--'));
if (!files.length) {
  const dir = new URL('../testsounds/', import.meta.url);
  for (const name of fs.readdirSync(dir).filter(n => /^klangprobe_.*\.wav$/i.test(n))) files.push(new URL(name, dir));
}
const asset = name => new Uint8Array(fs.readFileSync(new URL('../amt/' + name, import.meta.url)));
const recognizer = await createRecognizer(asset(MODEL), asset(WASM));
const block = new Float32Array(SIZE);
const results = [];
let steps = 0, milliseconds = 0;
const filter = Float64Array.from({ length: 49 }, (_, k) => {
  const x = k - 24;
  return (x ? Math.sin(Math.PI * .3 * x) / (Math.PI * x) : .3) * (.5 + .5 * Math.cos(Math.PI * x / 24));
});

async function evaluate({ mic, sampleRate }, e) {
  if (sampleRate !== RATE * 3) throw Error('This replay supports 48 kHz recordings');
  const start = Math.max(e.windowStartSample, (e.cueMidi.length ? e.startSample : e.playSignalSample) - .45 * sampleRate);
  const hits = [];
  const heard = [];
  // Exploratory gate for these recordings: four model steps after GO or
  // the end of the loudspeaker cue. No target-dependent pitch selection.
  const open = (e.playSignalSample ?? e.endSample) + sampleRate * .128;
  recognizer.reset();
  for (let i = start; i < e.windowEndSample; i += SIZE * 3) {
    for (let k = 0; k < SIZE; k++) {
      const index = i + k * 3;
      let y = 0;
      for (let j = 0; j < filter.length; j++) {
        const p = index + j - 24;
        if (p >= start && p < e.windowEndSample) y += mic[p] * filter[j];
      }
      block[k] = y;
    }
    const before = performance.now();
    const notes = await recognizer.step(block);
    milliseconds += performance.now() - before;
    steps++;
    if (i + SIZE * 3 >= open) heard.push(...melody(notes));
    for (const midi of notes) hits.push({ midi, ms: Math.round((i + SIZE * 3 - (e.playSignalSample ?? e.startSample)) / 48) });
  }
  const exact = hits.map(h => h.midi).join() === e.playMidi.join();
  const first = heard.length >= e.targetMidi.length && e.targetMidi.every((m, k) => heard[k] === m);
  return { id:e.id, kind:e.kind, play:e.playMidi, targets:e.targetMidi, hits, exact, heard, first };
}
function summary(rows) {
  const score = (items, test) => items.filter(test).length + '/' + items.length;
  const by = kind => rows.filter(r => r.kind === kind);
  return {
    withoutCue: score(by('play'), r => r.exact),
    withCue: score(by('answer'), r => r.exact),
    speakerTriggers: score(by('cueOnly'), r => r.hits.length),
    keyTriggers: score(by('keys'), r => r.hits.length),
    firstAfterGate: score(rows.filter(r => ['play','answer'].includes(r.kind)), r => r.first),
    withCueAfterGate: score(by('answer'), r => r.first),
    speakerAfterGate: score(by('cueOnly'), r => r.heard.length),
    falseAcceptAfterGate: score(rows.filter(r => ['mismatch','omit'].includes(r.kind)), r => r.first),
    matchesDespiteError: score(rows.filter(r => ['mismatch','omit'].includes(r.kind)),
      r => r.hits.map(h => h.midi).join() === r.targets.join()),
  };
}
try {
  for (const file of files) {
    const data = readDiagnosticWav(file);
    const { createdAt, events, tags, testType } = data.meta;
    if (testType !== 'klangprobe-v1') throw Error('Expected Klangprobe recordings');
    const rows = [];
    for (const e of events) {
      if (['silence','anchors'].includes(e.kind)) continue;
      rows.push(await evaluate(data, e));
    }
    results.push({createdAt, tags, rows});
    if (!args.includes('--json')) console.log(createdAt, tags.instrument, summary(rows));
  }
  const report = { steps, msPerBlock: milliseconds/steps, totals: summary(results.flatMap(r => r.rows)) };
  if (args.includes('--json')) console.log(JSON.stringify({report, results}));
  else console.log(report);
} finally {
  await recognizer.close();
}
