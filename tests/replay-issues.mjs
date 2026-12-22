// node tests/replay-issues.mjs [directory] [zero-based file numbers for frame detail...]
// Approximate DSP-only replay. A rolling clip can start in a cue and lacks
// pre-clip ringing, calibration history and the neural worker's input.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadTrainer } from './audio-matrix.mjs';

const engine = loadTrainer(new URL('../index.html', import.meta.url));
const folder = process.argv[2] || 'debugging';
const files = readdirSync(folder).filter(f => /^intervalltrainer-issue-.*\.wav$/i.test(f)).sort();
const detail = process.argv.slice(3).map(Number);
console.log('UTC   target [recorded notes] → DSP replay  |  next prompt');
for (const [index, file] of files.entries()) {
  if (detail.length && !detail.includes(index)) continue;
  const { mic, meta } = readDiagnosticWav(join(folder, file));
  const { notes, preferences: prefs, frames, speakerProfile, audio } = meta;
  if (prefs.echoCanceller) {
    console.log(file, 'Skipping echo cancellation, no complete reference history');
    continue;
  }
  const tracker = new engine.PitchTracker(audio.analysisRate);
  tracker.configure(prefs);
  tracker.speakerProfile = speakerProfile;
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
      const trace = {sources:[]};
      const ob = tracker.process(samples.subarray(end, end + engine.CAPTURE_SIZE), time, null, trace, f.pilot);
      if (!cue.gateOpen) continue;
      const target = targets[played.length];
      if (detail.length && (ob.midi || trace.pitchReason !== 'no-attack')) {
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
    result.push(targets.join('-') + ' [' + prior.map(Math.round).join('-') + '] → ' + (played.join('-') || '–'));
  }
  console.log(index, file.slice(-17, -9), result.join(' | '));
}
