import test from 'node:test';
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
