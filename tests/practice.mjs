// node tests/practice.mjs [--issues-only | --overlap-only | --corrections-only] [--stress] [--workers=3]
// Runs with local, untracked recordings. The labels below were inferred from
// audio, never from the user's default report category or the app's verdict.
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadEngine } from './analyze-corpus.mjs';
import { prepareTake, scoreTake, replayCard } from './klangprobe.mjs';
import { replayIssue } from './replay-issues.mjs';

const root = new URL('../', import.meta.url);
// IDs that were NOT complete at 04f887b. Every other previously solved
// task must still pass on the same take, even if the total has increased.
const missed = JSON.parse(readFileSync(new URL('./practice-baseline.json',import.meta.url),'utf8'));
function regression(take, name, id) {
  return Object.hasOwn(missed,take) && !missed[take][name]?.includes(id);
}

// Baseline for the 13 original takes, indexed by recording time. A gain on
// one instrument must not hide a regression on another. New takes are scored
// separately and do not silently invalidate these checks.
const reference = new Map([
  ['2026-12-20T20:26:51',55], ['2026-12-20T20:38:20',40], ['2026-12-20T20:48:01',55],
  ['2026-12-20T20:58:02',55], ['2026-12-20T21:23:57',56], ['2026-12-20T21:32:36',55],
  ['2026-12-20T21:41:41',55], ['2026-12-20T23:56:35',56], ['2026-12-21T00:06:12',56],
  ['2026-12-21T00:17:50',49], ['2026-12-21T09:33:46',56], ['2026-12-21T09:41:52',55],
  ['2026-12-21T09:50:33',55],
]);
const labels = {
  '20-26-12-579': [28,72,71], '20-27-53-091': [42,71,72], '20-28-30-040': [47,69,67],
  '20-29-07-119': [53,71,69], '20-31-03-745': [111,71,67], '20-45-28-799': [332,71,72],
  '20-45-51-711': [339,71,67], '20-46-27-535': [356,71,72], '20-48-13-792': [410,62,69],
  '20-49-08-997': [430,62,55], '20-49-39-020': [436,57,64], '20-53-13-991': [538,57,55],
  '20-53-56-571': [556,69,76], '20-54-22-444': [564,71,65], '20-54-39-429': [566,71,65],
};
function jobs(dir, prefix) {
  const folder = new URL(dir + '/', root);
  return !existsSync(folder) ? [] : readdirSync(folder).filter(f => f.startsWith(prefix) && f.endsWith('.wav'))
    .sort().map(file => ({file, path:join(import.meta.dirname,'..',dir,file), dir}));
}

// Mix isolated strikes recorded on the same instrument. Locate their
// attacks by level only. Preserve relative volume, tuning and decay.
function strikes(take) {
  const {mic, stride, analysisRate:rate, hop} = take.streams;
  const clips = new Map();
  for (const e of take.meta.events) {
    if (e.group !== 'single' || e.kind !== 'play') continue;
    const start = Math.ceil(e.playSignalSample/stride);
    const end = Math.floor(e.windowEndSample/stride);
    let peak = 0;
    for (let k=start; k<end; k++) peak = Math.max(peak,Math.abs(mic[k]));
    let at = start;
    while (at<end && Math.abs(mic[at]) < peak*.15) at++;
    if (peak && at<end) clips.set(e.playMidi[0],mic.subarray(Math.max(start,at-Math.round(.02*rate)),
      Math.min(end,at+Math.round(.8*rate))));
  }
  return clips;
}

// Sum a recorded attack with the actual speaker-only microphone signal
// from the same take. Keep pilot and reference unmodified. Measure the first
// response, including whether the app goes on to accept its own second tone.
function corrections(take,detail) {
  const clips = strikes(take);
  const {mic, stride, analysisRate:rate} = take.streams;
  const samples = mic.slice();
  const mixed = {...take, streams:{...take.streams, mic:samples}};
  const rows = [];
  for (const delay of [90,210,330]) {
    const row = {name:'correction-'+delay, take:take.meta.createdAt.slice(0,19),
      total:0, complete:0, wrong:0, controls:0, falseAccept:0, extra:0, lost:0};
    for (const e of take.meta.events) {
      if (e.kind !== 'cueOnly' || delay >= 300 && e.targetMidi.length===1) continue;
      const first=e.targetMidi[0], other=first===71 ? 69 : 72;
      const time = e.startSample/take.meta.sampleRate + take.calibrated.speakerProfile.delay + delay/1000;
      const pos = Math.round((time-.02)*rate);
      for (const key of [first,other]) {
        const x=clips.get(key);
        if (!x) continue;
        for (let k=0;k<x.length;k++) samples[pos+k]=mic[pos+k]+x[k]*Math.min(1,k/(.01*rate),(x.length-k)/(.04*rate));
        const {heard}=replayCard(mixed,{...e, playSignalSample:time*take.meta.sampleRate,
          windowEndSample:Math.min(e.windowEndSample,(time+1)*rate*stride)});
        samples.set(mic.subarray(pos,pos+x.length),pos);
        const accepted=heard[0]?.midi===first;
        if (detail) detail.push(['TRIAL', row.take, row.name, e.id, key, first, heard.map(h=>h.midi).join()||'-', heard[0]?.ms]);
        if (key===first) {
          row.total++;
          if (accepted && heard[0].ms>=0) row.complete++;
          else {
            if (heard.length) row.wrong++;
            if (regression(row.take,row.name,e.id)) row.lost++;
          }
          if (heard.length>1) row.extra++;
        } else {
          row.controls++;
          if (accepted) row.falseAccept++;
        }
      }
    }
    rows.push(row);
  }
  return rows;
}

function overlaps(take) {
  const clips = strikes(take);
  const {analysisRate:rate, hop} = take.streams;
  const samples = new Float32Array(Math.round(rate*1.9));
  const streams = {mic:samples,ref:new Float32Array(samples.length),analysisRate:rate,stride:1,hop,pilotAt:()=>null};
  const mixed = {...take, streams, meta:{...take.meta,sampleRate:rate}};
  const rows=[];
  for (const gap of [170,280,450]) {
    const row={name:'overlap-'+gap,take:take.meta.createdAt.slice(0,19),total:0,complete:0,wrong:0,controls:0,falseAccept:0};
    for (const [a,b,other] of [[71,72,76],[72,71,69],[76,72,77],[64,65,67]]) {
      for (const second of [b,other]) {
        if (!clips.has(a) || !clips.has(second)) continue;
        samples.fill(0);
        for (const [note,start] of [[a,.5],[second,.5+gap/1000]]) {
          const x=clips.get(note), offset=Math.round(start*rate);
          for(let k=0;k<x.length;k++) samples[offset+k]+=x[k]*Math.min(1,k/(.01*rate),(x.length-k)/(.04*rate));
        }
        const {verdict}=replayCard(mixed,{windowStartSample:0,windowEndSample:samples.length,
          playSignalSample:Math.round(.4*rate),cueMidi:[],targetMidi:[a,b],playMidi:[a,second]});
        if (second===b) {
          row.total++;
          if (verdict==='complete') row.complete++;
          if (verdict==='wrong') row.wrong++;
        } else {
          row.controls++;
          if (verdict==='complete') row.falseAccept++;
        }
      }
    }
    rows.push(row);
  }
  return rows;
}

function run(engine, {path,file,dir,stress,overlapOnly,correctionsOnly,detail}) {
  if (dir.startsWith('debugging')) {
    const data = readDiagnosticWav(path);
    const label = file.startsWith('intervalltrainer-issue-2026-12-22T') && labels[file.slice(-17,-5)];
    if (!label) {
      // Retain results for additional reports without presuming the prompt was played.
      return { file, unlabelled:replayIssue(engine,data).map(r=>r.played) };
    }
    const [id,...played] = label;
    const offsets = Array.from({length:18}, (_,k)=>k-9);
    const trials = offsets.map(phase => {
      const row = replayIssue(engine,data,{phase}).find(r => r.id===id);
      const notes = row?.played || [];
      return notes.join() === played.join() ? 'ok' :
        notes.some((m,k)=>m!==played[k]) ? 'different' : 'missing';
    });
    return {file, trials};
  }
  const take = prepareTake(engine,path);
  if (correctionsOnly) return corrections(take,detail);
  if (overlapOnly) return overlaps(take);
  const variants = [{name:'original'}];
  if (stress) variants.push({name:'offset', phase:9}, {name:'quiet-room', gain:.5, noise:.00003, echo:.07});
  const scored = variants.map(({name,phase=0,gain,noise,echo}) => {
    const sample = {...take, streams:{...take.streams}};
    if (gain) {
      const {mic,ref,analysisRate}=sample.streams;
      const delay = Math.round(.089*analysisRate);
      let seed=147;
      sample.streams.mic=mic.map((x,k)=>{
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        return gain*x + (seed/2147483648-1)*noise + (ref[k-delay]||0)*echo;
      });
    }
    const {rows,createdAt}=scoreTake(sample,{phase});
    if (detail) for (const r of rows) detail.push(['TASK',createdAt.slice(0,19),name,r.id,r.verdict]);
    const clean=rows.filter(r=>['play','answer'].includes(r.kind));
    const negative=rows.filter(r=>['mismatch','omit'].includes(r.kind));
    const silent=rows.filter(r=>['cueOnly','keys'].includes(r.kind));
    const takeId = createdAt.slice(0,19);
    return { name, take:takeId, total:clean.length,
      lost:clean.filter(r=>r.verdict!=='complete' && regression(takeId,name,r.id)).length,
      complete:clean.filter(r=>r.verdict==='complete').length,
      wrong:clean.filter(r=>r.verdict==='wrong').length,
      fast:clean.filter(r=>r.group==='fast'&&r.verdict==='complete').length,
      falseAccept:negative.filter(r=>r.verdict==='complete').length,
      triggers:silent.filter(r=>r.heard.length).length, controls:negative.length+silent.length };
  });
  return stress ? scored.concat(overlaps(take),corrections(take,detail)) : scored;
}
if (!isMainThread) {
  const engine=loadEngine();
  parentPort.on('message',job=>{
    const value=run(engine,job);
    parentPort.postMessage({value, detail:job.detail});
  });
} else if (process.argv[1] && resolve(process.argv[1])===import.meta.filename) {
  const args=process.argv.slice(2);
  const concurrency=Number(args.find(s=>s.startsWith('--workers='))?.split('=')[1]??3);
  if (!Number.isInteger(concurrency)||concurrency<1||concurrency>8) throw Error('Use 1–8 workers');
  const correctionsOnly=args.includes('--corrections-only');
  const overlapOnly=args.includes('--overlap-only') || correctionsOnly;
  const issues=overlapOnly?[]:['debugging','debugging/erste'].flatMap(dir=>jobs(dir,'intervalltrainer-issue-'));
  const takes=args.includes('--issues-only')?[]:jobs('testsounds','klangprobe_');
  if (!overlapOnly && !issues.length || !args.includes('--issues-only') && !takes.length ||
    !takes.length && !issues.length) throw Error('Local recordings missing');
  const queue=issues.concat(takes);
  const rows=[], results=[];
  async function next() {
    const worker=new Worker(import.meta.filename);
    try {
      while(queue.length) {
        const job=queue.shift();
        const {value, detail}=await new Promise((ok,fail)=>{
          worker.once('error',fail);
          worker.once('message',v=>{ worker.off('error',fail); ok(v); });
          worker.postMessage({...job,stress:args.includes('--stress'),overlapOnly,correctionsOnly,detail:args.includes('--detail') ? [] : null});
        });
        if (detail) for (const line of detail) console.log(...line);
        if (job.dir.startsWith('debugging')) results.push(value);
        else rows.push(...value);
      }
    } finally { await worker.terminate(); }
  }
  await Promise.all(Array.from({length:concurrency},next));
  const reviewed=results.filter(r=>r.trials).sort((a,b)=>a.file.localeCompare(b.file));
  const count=(arr,name)=>arr.filter(s=>s===name).length;
  if (!overlapOnly) console.table(reviewed.map(r=>({UTC:r.file.slice(-17,-5), original:r.trials[9], complete:count(r.trials,'ok'),
    different:count(r.trials,'different'), missing:count(r.trials,'missing')})));
  const all=reviewed.flatMap(r=>r.trials);
  if (!overlapOnly) console.log('Issues at recorded offset',count(reviewed.map(r=>r.trials[9]),'ok'),'of',reviewed.length,
    '| across offsets',count(all,'ok'),'of',all.length,'| different notes',count(all,'different'),
    '| without independent label',results.length-reviewed.length);
  for(const name of new Set(rows.map(r=>r.name))) {
    const group=rows.filter(r=>r.name===name).sort((a,b)=>a.take.localeCompare(b.take));
    const totals={name,take:'all'};
    for(const key of Object.keys(group[0]).slice(2)) totals[key]=group.reduce((n,r)=>n+r[key],0);
    console.table([...group,totals]);
    if (!totals.total || totals.falseAccept || totals.triggers || totals.extra || totals.lost ||
        name.startsWith('correction-') && totals.wrong) process.exitCode=1;
    const original=group.filter(r=>reference.has(r.take));
    if (name==='original') {
      for (const row of original) if (row.complete < reference.get(row.take)) {
        console.error('Regression',row.take,row.complete,'expected at least',reference.get(row.take));
        process.exitCode=1;
      }
    }
    if (original.length===reference.size) {
      const minimum={original:698,offset:697,'quiet-room':689,'overlap-170':45,'overlap-280':50,'overlap-450':51,
        'correction-90':51,'correction-210':57,'correction-330':48};
      const sum=key=>original.reduce((n,r)=>n+r[key],0);
      if (sum('complete')<minimum[name] || name==='original' && (sum('fast')<95 || sum('wrong')>9) ||
          name.startsWith('overlap-') && sum('wrong')) process.exitCode=1;
    }
  }
  if (reviewed.some(r=>r.trials[9]!=='ok') || reviewed.length===15 &&
      (count(all,'ok')<259 || count(all,'different')>0)) process.exitCode=1;
}
