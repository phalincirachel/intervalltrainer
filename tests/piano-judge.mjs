import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import assert from 'node:assert/strict';
import { PianoJudge, MAX_EXTRA } from '../amt/judge.mjs';

const opts = {minStableCorrectMs:50,tuningToleranceCents:42};
const ob = {midi:69, floor:.0001, stableFor:.09, clarity:.99};
const tracker = () => ({
  previousSpectrum:new Float64Array(513),
  ringing:{binHz:10},
  lastPlayed:null,
});
const judge = () => new PianoJudge((s,k) => k);

test('Missing, late and already processed blocks cannot postpone a grade', () => {
  const j = judge(), t = tracker();
  t.sustainedAttack = true;
  assert.equal(j.deadline(ob,1,t),1);
  j.block(.90,[]);
  assert.equal(j.deadline(ob,1,t),1);
  j.block(1.05,[]);
  assert.equal(j.deadline(ob,1,t),1);
});

test('Only a disputed error can use the remaining block budget', () => {
  const j = judge(), t = tracker();
  j.block(.98,[]);
  assert.equal(j.deadline(ob,1,t),1);
  t.sustainedAttack = true;
  assert.equal(j.deadline(ob,1,t),1+MAX_EXTRA);
  assert.equal(j.deadline({...ob,stableFor:.15},1,t),1);
  assert.equal(j.deadline({...ob,stableFor:.13},1,t),1.03);
});

function trial({allowed=true,held=false,upper=true,dsp,notes=[69]}={}) {
  const j = judge(), t = tracker();
  for (let i=0; i<=15; i++) {
    if (i>=9 || held) {
      t.previousSpectrum[44] = 4;
      if (upper) t.previousSpectrum[88] = 1;
    }
    j.frame(t,{floor:ob.floor,midi:dsp},i*.018,allowed);
  }
  j.block(.28,notes);
  return {j,t,ok:j.evidence(t,opts,.29)};
}
test('An isolated onset can fill a missing pitch only with fresh, stable spectral evidence', () => {
  const {j,t,ok} = trial();
  assert.ok(ok);
  assert.equal(j.evidence(t,{...opts,minStableCorrectMs:180},.29),false);
  assert.equal(trial({held:true}).ok,false);
  assert.equal(trial({upper:false}).ok,false);
  assert.equal(trial({upper:false,dsp:69.06}).ok,true);
  assert.equal(trial({dsp:70}).ok,false);
  t.lastPlayed = 57;
  assert.equal(j.evidence(t,opts,.29),false);
});
test('Over the chord pad the network and the tracker must both know the asked note', () => {
  const t = tracker(), j = judge(), seen = [];
  let risen = false;
  t.answersOverPad = (...args) => { seen.push(args); return risen; };
  // Pad notes in the same block do not matter, but the asked note must be among them.
  j.block(.28,[48,55,60],69);
  assert.equal(j.verdict(.29,t,opts,true,true),null);
  assert.equal(seen.length,0);
  j.block(.31,[55,69],69);
  assert.equal(j.verdict(.32,t,opts,true,true),null, 'the network alone never answers');
  assert.deepEqual(seen[0].map(x => Math.round(x*100)/100),[69,.15,.32]);
  // The slower tracker may confirm a few frames later, even against a spurious wrong note.
  risen = true;
  assert.equal(j.verdict(.36,t,opts,false,true),null);
  assert.equal(j.verdict(.36,t,opts,true,true),'supported');
  j.pending = {ob:{midi:48},first:.2,at:0,expires:.4};
  assert.equal(j.verdict(.36,t,opts,true,true),'supported');
  j.pending = null;
  assert.equal(j.verdict(.60,t,opts,true,true),null, 'an old report is worth nothing');
});
test('Reject speaker windows, simultaneous pitches, stale blocks and previous tasks', () => {
  assert.equal(trial({allowed:false}).ok,false);
  assert.equal(trial({notes:[69,70]}).ok,false);
  const {j,t} = trial();
  assert.equal(j.evidence(t,opts,.39),false);
  j.reset();
  j.block(.28,[69]);
  assert.equal(j.evidence(t,opts,.29),false);
});

test('Live and replay verdicts never turn an ambiguous network hit into a direct correction', () => {
  const { j,t } = trial();
  assert.equal(j.verdict(.29,t,opts,false,true),null);
  assert.equal(j.verdict(.29,t,opts,true,true),'supported');
  j.pending = {ob:{midi:57},first:.12,at:0,expires:.32};
  j.expectedEnd = .32;
  assert.equal(j.verdict(.29,t,opts,true,true),'repeat');
  assert.equal(j.verdict(.29,t,opts,true,false),null);
  j.pending.ob.midi = 69;
  assert.equal(j.verdict(.29,t,opts,true,true),'original');
  j.block(.33,[68,69]);
  assert.equal(j.verdict(.33,t,opts,true,true),'original');
});

test('assist ignores stale tasks, defers only disputed grades and disconnects its own branch', async () => {
  const calls = [], disconnected = [], controls = new Map();
  const source = { connect: x => x, disconnect: (...args) => disconnected.push(args) };
  const filter = () => ({ connect: x => x, disconnect() {}, frequency: {}, Q: {} });
  const session = {
    tracker: { prompt: { gateOpen: true, taskId: 7 }, lastTime: 1.1, pairOverlap: () => false },
    stream: {}, microphone: source, pianoEchoUntil: 0,
    context: { currentTime: 1, createMediaStreamSource: () => source, createBiquadFilter: filter,
      audioWorklet: { addModule: async () => {} } },
  };
  const task = { id: 7, note: { midi: 60 }, status: 'open' };
  const vm = createContext({
    PianoJudge, peakBin: () => 0, window: {}, welcome: { open: true }, langListeners: [], isDe: () => false,
    URL, performance, clearTimeout, setTimeout, localStorage: { getItem: () => '0' },
    get: id => {
      if (!controls.has(id)) controls.set(id, { classList: { toggle() {} }, toggleAttribute() {} });
      return controls.get(id);
    },
    AudioWorkletNode: class { connect() {} disconnect() {} },
    audio: session, cue: session.tracker.prompt, phase: 'listen', pianoOpen: false,
    training: { current: task }, sounding: midi => midi, soundingOptions: () => ({}), responseDecision: () => 'correct',
    gradeMicrophone: (ob, time, trace, task, options, kind) => calls.push([kind, ob.midi, ob.playerAt]),
  });
  const url = new URL('../amt/assist.mjs', import.meta.url);
  // Inject the real imported judge into a fresh classic-script context.
  const sourceText = readFileSync(url, 'utf8').replace(/^import .*$/m, '')
    .replaceAll('import.meta.url', JSON.stringify(url.href));
  runInContext(sourceText, vm);
  runInContext('ready = true; worker = { postMessage() {}, terminate() {} }', vm);
  const api = vm.window.pianoAssist;
  await api.connect(session);
  const first = runInContext('tap.firstFilter', vm);
  assert.equal(api.frame({ midi: 60 }, 1), false);
  for (const kind of ['original','repeat','supported']) {
    runInContext('judge.pending = { ob: { midi: 59, playerAt: .8 }, at: 0 }; judge.hit = { midi: 60 }', vm);
    assert.ok(vm.finish(kind));
  }
  assert.deepEqual(calls, [[null,59,.8], ['repeat',59,.8], ['supported',60,null]]);
  task.id++;
  runInContext('judge.hit = { midi: 60 }', vm);
  assert.equal(vm.finish('supported'), false);
  api.disconnect();
  assert.deepEqual(disconnected, [[first]]);
  assert.equal(vm.finish('supported'), false);
  assert.equal(calls.length, 3);
  session.microphone = null;
  await api.connect(session);
  api.disconnect();
  assert.deepEqual(disconnected.at(-1), []);
  session.microphone = source;
  const failed = filter();
  session.context.createBiquadFilter = () => failed;
  source.connect = () => { throw Error('setup failed'); };
  await api.connect(session);
  assert.deepEqual(disconnected.at(-1), [failed]);
  assert.equal(runInContext('tap', vm), null);
});
