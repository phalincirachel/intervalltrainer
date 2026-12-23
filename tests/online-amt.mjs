// node tests/online-amt.mjs [file.wav ...] [--json]
// Keep the microphone channel, including any speaker leak. Never feed target notes
// into the model. Compare a fresh stream per card to the instructed sequence.
import fs from 'node:fs';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { createRecognizer, melody, MODEL, WASM, SIZE, RATE } from '../amt/core.mjs';
import { PianoJudge } from '../amt/judge.mjs';
import { loadEngine } from './analyze-corpus.mjs';
import { prepareTake, replayCard } from './klangprobe.mjs';

const args = process.argv.slice(2);
const compare = args.includes('--compare');
const engine = compare ? loadEngine() : null;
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

// Compare the same microphone windows. This simulates delivery at the next
// analysis frame with no worker backlog. Real browser scheduling can differ.
function reviewer(blocks, changes) {
  const judge = new PianoJudge(engine.peakBin);
  let k = 0;
  return ({time, tracker, ob, decision, target, prefs}) => {
    while (k < blocks.length && blocks[k].end <= time) {
      const {end, notes} = blocks[k++];
      judge.block(end,notes);
    }
    if (ob.unresolved || decision === 'correct') { judge.reset(); return; }
    const allowed = decision !== 'overlap' && time >= tracker.prompt.end &&
      !tracker.pilotState.active && !tracker.echoWindowState(time).active;
    judge.frame(tracker,ob,time,allowed);
    if (!judge.pending && allowed && decision === 'wrong') {
      const deadline = judge.deadline(ob,time,tracker);
      judge.pending = {ob, first:time-ob.stableFor, deadline, at:time, expires:deadline};
    }
    const hit = judge.hit, p = judge.pending;
    const matches = hit && engine.checkAnswer(target,hit.midi,prefs.tuningToleranceCents,prefs)==='correct' &&
      !tracker.pairOverlap(time,target,hit.midi,prefs);
    const kind = p && (!allowed || time > p.deadline) ? 'original' :
      judge.verdict(time,tracker,prefs,matches,true);
    if (!kind) return p ? 'wait' : null;
    judge.reset();
    if (kind === 'original') return {ob:p.ob, decision:'wrong'};
    changes.push({kind, midi:hit.midi, time});
    return kind === 'repeat' ? kind : {ob:{midi:hit.midi}, decision:'correct'};
  };
}
async function evaluate({ mic, sampleRate }, e, take) {
  if (sampleRate !== RATE * 3) throw Error('This replay supports 48 kHz recordings');
  const start = Math.max(e.windowStartSample, (e.cueMidi.length ? e.startSample : e.playSignalSample) - .45 * sampleRate);
  const hits = [];
  const heard = [];
  const blocks = [];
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
    if (take) blocks.push({end:(i + SIZE * 3) / sampleRate, notes});
    milliseconds += performance.now() - before;
    steps++;
    if (i + SIZE * 3 >= open) heard.push(...melody(notes));
    for (const midi of notes) hits.push({ midi, ms: Math.round((i + SIZE * 3 - (e.playSignalSample ?? e.startSample)) / 48) });
  }
  const exact = hits.map(h => h.midi).join() === e.playMidi.join();
  const first = heard.length >= e.targetMidi.length && e.targetMidi.every((m, k) => heard[k] === m);
  const result = { id:e.id, kind:e.kind, play:e.playMidi, targets:e.targetMidi, hits, exact, heard, first };
  if (take) {
    const changes = [];
    result.dsp = replayCard(take,e);
    result.combined = replayCard(take,e,{assist:reviewer(blocks,changes)});
    result.changes = changes;
  }
  return result;
}
function summary(rows) {
  const score = (items, test) => items.filter(test).length + '/' + items.length;
  const by = kind => rows.filter(r => r.kind === kind);
  if (compare) {
    const positive = rows.filter(r=>['play','answer'].includes(r.kind));
    const negative = rows.filter(r=>['omit','mismatch'].includes(r.kind));
    const scores = {};
    for (const mode of ['dsp','network','combined']) {
      const ok = r=>mode==='network'?r.first:r[mode].verdict==='complete';
      scores[mode] = {complete:score(positive,ok), falseAccept:score(negative,ok),
        speakerTriggers:score(by('cueOnly'),r=>mode==='network'?r.heard.length:r[mode].heard.length)};
    }
    scores.interventions = rows.flatMap(r=>r.changes).length;
    return scores;
  }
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
    const take = compare ? prepareTake(engine,file) : null;
    for (const e of events) {
      if (['silence','anchors'].includes(e.kind)) continue;
      if (compare && !args.includes('--all') && !['answer','cueOnly','mismatch','omit'].includes(e.kind)) continue;
      rows.push(await evaluate(data, e, take));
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
