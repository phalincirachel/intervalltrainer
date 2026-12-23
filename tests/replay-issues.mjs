// node tests/replay-issues.mjs [directory] [zero-based file numbers for frame detail...]
// Approximate DSP-only replay. A rolling clip can start in a cue and lacks
// pre-clip ringing, calibration history and the neural worker's input.
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadTrainer } from './audio-matrix.mjs';

export function replayIssue(engine, {mic, meta}, {phase = 0, verbose = false, preferences = {}, untilOffset = Infinity} = {}) {
  const { notes, speakerProfile, audio } = meta;
  const prefs = {...meta.preferences, ...preferences};
  if (prefs.echoCanceller) return [];
  // Move both the sample boundary and the clock. The stored pilot meter is
  // tied to the nearest original frame, so keep the shift within half a hop.
  const shift = Math.round(phase * audio.analysisRate / 1000);
  const frames = !shift ? meta.frames : meta.frames.map(f => ({
    ...f, end:f.end + shift, time:f.time + shift / audio.analysisRate,
  })).filter(f => f.end > 0 && f.end <= mic.length);
  const tracker = new engine.PitchTracker(audio.analysisRate);
  tracker.configure(prefs);
  tracker.speakerProfile = structuredClone(speakerProfile);
  tracker.noise = (frames.find(f => f.observation)?.observation.floor || speakerProfile.ambientRms * 1.8) / 1.8;
  const samples = new Float32Array(engine.CAPTURE_SIZE + mic.length);
  samples.set(mic, engine.CAPTURE_SIZE);
  const result = [];
  for (const id of new Set(notes.map(n => n.playbackId))) {
    const group = notes.filter(n => n.playbackId === id);
    const first = group[0], last = group.at(-1);
    // Keep the samples recorded during the next prompt's pre-roll. The
    // original detector stopped early on errors and skipped these frames.
    const next = notes.find(n => n.playbackId > id);
    const until = next ? next.start + (speakerProfile?.delay ?? 0) : Infinity;
    const block = frames.filter(f => f.playbackId === id || f.time >= last.start && f.time < until);
    if (!block.length) continue;
    const targets = [];
    for (const f of block) if (f.playbackId === id && f.target) targets[f.part ?? 0] = f.target;
    for (const n of group) targets[n.part] = n.midi;
    if (targets.includes(undefined)) continue;
    const [base, secondBase, thirdBase] = targets.map(engine.midiToHz);
    const cue = tracker.cue({ ...prefs, start:block[0].cueStart ?? first.start, end:last.end,
      base, secondBase, thirdBase, pureCue:first.timbre === 'pure', latency:first.latency,
      referenceGain:first.referenceGain });
    const played = [];
    for (const f of block) {
      const {time, end} = f;
      if (end > untilOffset * audio.analysisRate) break;
      const trace = {sources:[]};
      const ob = tracker.process(samples.subarray(end, end + engine.CAPTURE_SIZE), time, null, trace, f.pilot);
      if (!cue.gateOpen) continue;
      const target = targets[played.length];
      if (verbose && (ob.midi || trace.pitchReason !== 'no-attack')) {
        console.log((end / audio.analysisRate).toFixed(3), target, trace.pitchReason,
          ob.midi?.toFixed(2) ?? '-', trace.yin?.midi?.toFixed(2) ?? '-', trace.transitionMidi?.toFixed(2) ?? '-',
          trace.speakerEchoActive ? 'echo' : '', trace.tonalMidi?.toFixed(2) ?? '');
      }
      if (ob.midi === undefined || tracker.pairOverlap(time,target,ob.midi,prefs)) continue;
      const decision = engine.responseDecision(target, ob.midi, ob.stableFor, ob.strongAttack, prefs);
      if (!['correct','wrong'].includes(decision)) continue;
      const midi = Math.round(ob.midi);
      if (midi === played.at(-1)) continue;
      played.push(midi);
      tracker.commit(ob.midi);
      if (played.length === targets.length || decision === 'wrong') break;
    }
    const prior = [];
    for (const f of block) {
      if (f.playbackId === id && ['correct','wrong'].includes(f.decision)) prior[f.part ?? 0] = f.observation.midi;
    }
    for (const e of meta.events) if (e.type === 'answer' && e.playbackId === id) prior[e.part] = e.midi;
    for (const n of group) if (n.result) prior[n.part] = n.result.midi;
    result.push({id, targets, prior:prior.map(Math.round), played});
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const engine = loadTrainer(new URL('../index.html', import.meta.url));
  const folder = process.argv[2] || 'debugging';
  const files = readdirSync(folder).filter(f => /^intervalltrainer-issue-.*\.wav$/i.test(f)).sort();
  const detail = process.argv.slice(3).map(Number);
  console.log('UTC   target [recorded notes] → DSP replay  |  next prompt');
  for (const [index, file] of files.entries()) {
    if (detail.length && !detail.includes(index)) continue;
    const data = readDiagnosticWav(join(folder, file));
    const result = replayIssue(engine, data, {verbose:!!detail.length});
    console.log(index, file.slice(-17, -9), result.map(({targets, prior, played}) =>
      targets.join('-') + ' [' + prior.join('-') + '] → ' + (played.join('-') || '–')).join(' | ') || 'Skipped');
    const reference = data.meta.midi?.filter(e => e.on);
    if (reference?.length) console.log('  MIDI', reference.map(e=>e.midi+'@'+e.offset.toFixed(3)+'s').join(' '));
  }
}
