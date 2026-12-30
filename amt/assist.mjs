// The classic trainer script owns the session,
// task, cue and grading functions. A disabled or missing module is a no-op.
import { PianoJudge } from './judge.mjs?v=4';

const key = 'ear.pianoAssist.v1';
const controls = [get('net-start'), get('net-toggle')];
const judge = new PianoJudge(peakBin);
const modules = new WeakMap();
let worker, ready = false, tap, loading, lastCue, sequence = 0;
let state = 'off', percent = 0;
let count = 0, avg = 0, drops = 0, back = 0;
let saved = 0, repeats = 0, held = 0, longest = 0, timer;
const status = {
  off:['Aus · 85 MB beim ersten Laden', 'Off · first download 85 MB'],
  load:['Lädt im Hintergrund', 'Loading in background'],
  warm:['Startet …', 'Starting …'],
  ready:['Bereit für das Mikrofon', 'Ready for microphone'],
  live:['Aktiv', 'Active'],
  error:['Nicht verfügbar · normale Erkennung aktiv', 'Unavailable · standard detection active'],
  armed:['Startet beim Üben','Starts with practice'],
};
function display() {
  const de = isDe();
  const live = state === 'live';
  get('piano-budget').classList.toggle('is-dimmed', !controls[1].checked);
  get('piano-net').toggleAttribute('data-live',live);
  let title = state === 'ready' && count ? (de ? 'Aktiv beim Üben' : 'On during practice') : status[state][de ? 0 : 1];
  if (state === 'load') title += ' · ' + percent + ' %';
  if (count && state !== 'off') {
    const ms = x => x.toFixed(1).replace('.',de?',':'.');
    title += ' · Ø ' + ms(avg+back) + ' ms (' + ms(avg) + ' + ' + ms(back) + ')';
    if (Math.max(avg,back)>32) title += de ? ' · eingeschränkt' : ' · limited';
  }
  const label = get('piano-state');
  if (label.textContent !== title) label.textContent = title;
  get('piano-stats').textContent = !count ? '' : de
    ? `Ergänzt ${saved} · Wiederholt ${repeats} · ${held}× gewartet (max. +${longest} ms) · Blöcke ausgelassen ${drops}`
    : `${saved} notes filled in · ${repeats} retries · ${held} checks (max. +${longest} ms) · ${drops} dropped blocks`;
}
function show(next) { state = next; display(); }

function clear() {
  clearTimeout(timer);
  judge.reset();
}
function disconnectTap({ source, ownSource, firstFilter, node }) {
  try {
    if (ownSource) source?.disconnect();
    else if (firstFilter) source?.disconnect(firstFilter);
  } catch {}
  try { firstFilter?.disconnect(); } catch {}
  try { node?.disconnect(); } catch {}
}

function disconnect() {
  loading = null;
  if (tap) {
    disconnectTap(tap);
    worker?.postMessage({type:'tap',port:null});
  }
  tap = null;
  clear();
  if (ready) show('ready');
}
function off(reason) {
  if (judge.pending) finish('original');
  worker?.terminate();
  worker = null;
  ready = false;
  disconnect();
  for (const control of controls) control.checked = false;
  show(reason);
}
async function connect(session) {
  if (!worker && controls[1].checked && session?.stream && session.tracker) enable();
  if (!ready || !session?.stream || !session.tracker || session.closed || tap || loading) return;
  const context = session.context;
  const token = loading = {};
  let source, node, ownSource = false, firstFilter = null;
  try {
    if (!modules.has(context)) modules.set(context,context.audioWorklet.addModule(new URL('piano-input.js',import.meta.url)));
    await modules.get(context);
    if (loading !== token || audio !== session || session.closed) return;
    // Reuse the session's existing MediaStreamAudioSourceNode when present.
    // Calling createMediaStreamSource twice on the same MediaStream breaks mic capture on iOS Safari.
    if (session.microphone) {
      source = session.microphone;
    } else {
      source = context.createMediaStreamSource(session.stream);
      ownSource = true;
    }
    node = new AudioWorkletNode(context,'piano-tap',{channelCount:1,channelCountMode:'explicit',outputChannelCount:[1]});
    let head = source;
    for (const q of [.5411961,1.306563]) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 6800;
      filter.Q.value = 20*Math.log10(q);
      if (!firstFilter) firstFilter = filter;
      head = head.connect(filter);
    }
    // The worklet leaves its silent output untouched.
    head.connect(node).connect(context.destination);
    const id = ++sequence;
    worker.postMessage({type:'tap',port:node.port,id},[node.port]);
    tap = {node,source,ownSource,firstFilter,session,id};
    loading = null;
    node.onprocessorerror = () => { if (node === tap?.node) off('error'); };
    show('live');
  } catch {
    disconnectTap({ source, ownSource, firstFilter, node });
    if (loading === token) off('error');
  }
}
function enable() {
  if (worker) return;
  for (const control of controls) control.checked = true;
  percent = avg = count = drops = back = saved = repeats = held = longest = 0;
  show('load');
  try {
    const w = worker = new Worker(new URL('worker.mjs?tap=3',import.meta.url),{type:'module'});
    w.onerror = () => { if (w === worker) off('error'); };
    w.onmessage = ({data}) => {
      if (w !== worker) return;
      if (data.type === 'error') { off('error'); return; }
      if (data.type === 'progress') { percent = data.percent; show('load'); return; }
      if (data.type === 'warming') { show('warm'); return; }
      if (data.type === 'ready') {
        ready = true;
        show('ready');
        connect(audio);
        return;
      }
      if (!tap || data.id !== tap.id) return;
      avg += (data.frontMs-avg)/++count;
      back += (data.backMs-back)/count;
      drops += data.lost;
      if (typeof IssueRecorder !== 'undefined' && audio?.recorder instanceof IssueRecorder &&
          audio.recorder.active && (data.notes.length || data.lost)) {
        audio.recorder.event('piano-block', audio.context.currentTime, {
          end:data.end, notes:data.notes, dropped:data.lost, playbackId:cue?.playbackId
        });
      }
      if (data.lost && judge.pending) finish('original');
      if (data.lost > 1) clear();
      if (count % 30 === 0) display();
      const open = current(), now = audio.context.currentTime;
      judge.block(data.end,data.notes,open && audio.tracker.overPad(now) ? Math.round(sounding(training.current.note.midi)) : null);
      if (open) resolve(now);
    };
    w.postMessage({type:'load',trainer:true});
  } catch { off('error'); }
}

function hasCurrentCue() {
  return tap && audio === tap.session && cue && cue === lastCue &&
    audio.tracker.prompt === cue && training.current?.id === cue.taskId;
}
function current() {
  return hasCurrentCue() && cue.gateOpen && phase !== 'opening' &&
    !pianoOpen && audio.context.currentTime >= audio.pianoEchoUntil;
}
function report(kind, p, note) {
  const ms = p ? Math.round(performance.now()-p.at) : 0;
  if (p) longest = Math.max(longest,ms);
  if (kind === 'supported') saved++;
  if (kind === 'repeat') repeats++;
  if (audio.recorder?.active) audio.recorder.event('piano-assist',audio.context.currentTime,{
    kind, playbackId:cue.playbackId, index:training.current.index, extraMs:ms,
    trackerMidi:p?.ob.midi ?? null, modelMidi:note ?? null
  });
  display();
}
function finish(kind) {
  if (!current()) { clear(); return false; }
  const task = training.current;
  const p = judge.pending;
  const hit = judge.hit;
  const assisted = kind !== 'original';
  if (!p && !assisted) return false;
  const ob = kind === 'supported' ? {midi:hit.midi,playerAt:null} : p.ob;
  report(kind,p,hit?.midi);
  clear();
  gradeMicrophone(ob, audio.tracker.lastTime, p?.trace, task, soundingOptions(task), assisted ? kind : null);
  return true;
}
function resolve(now, immediate = false) {
  const p = judge.pending;
  const hit = judge.hit;
  const task = training.current;
  if (p && !immediate && (now > p.deadline || performance.now() >= p.expires)) return finish('original');
  const opts = hit && soundingOptions(task);
  const target = sounding(task.note.midi);
  const tracker = audio.tracker;
  const multi = training.paired || task.notes?.length > 1;
  const matches = hit && checkAnswer(target,hit.midi,opts.tuningToleranceCents,opts) === 'correct' &&
    (!multi || !tracker.pairOverlap(now,target,hit.midi,opts));
  const result = judge.verdict(now,tracker,opts,matches,!task.recovered && task.status === 'open');
  return result ? finish(result) : false;
}
function frame(ob,time,trace) {
  if (!tap) return false;
  if (cue !== lastCue) { clear(); lastCue = cue; }
  if (!current()) { clear(); return false; }
  const task = training.current;
  const tracker = audio.tracker;
  const opts = soundingOptions(task);
  const target = sounding(task.note.midi);
  const multi = training.paired || task.notes?.length > 1;
  const overlap = ob.midi !== undefined && multi && tracker.pairOverlap(time,target,ob.midi,opts);
  const decision = ob.midi === undefined || overlap ? null :
    responseDecision(target,ob.midi,ob.stableFor,ob.strongAttack,opts);
  // A normal hit always takes the original synchronous route, even when
  // another candidate was being checked. No worker round trip or timer.
  if (decision === 'correct') {
    if (judge.pending) report('tracker',judge.pending,judge.hit?.midi);
    return false;
  }
  const allowed = !overlap && time >= cue.end && !tracker.pilotState.active &&
    !tracker.echoWindowState(time).active && !tracker.anchorCalibration && !tracker.canceller.calibration;
  judge.frame(tracker,ob,time,allowed);
  if (judge.pending) {
    if (!allowed) return finish('original');
    resolve(time);
    return true;
  }
  if (!allowed) return false;
  if (decision === 'wrong') {
    if (task.recovered || task.status !== 'open') return false;
    const first = time-ob.stableFor;
    const deadline = judge.deadline(ob,time,tracker);
    const extra = Math.max(0,deadline-Math.max(time,audio.context.currentTime))*1000;
    if (!extra && !judge.hit) return false;
    const at = performance.now();
    judge.pending = {ob,trace,first,at,deadline,expires:at+extra};
    if (resolve(time,true)) return true;
    held++;
    timer = setTimeout(() => finish('original'),extra);
    return true;
  }
  return !!judge.hit && resolve(time);
}

for (const control of controls) control.onchange = () => {
  try { localStorage.setItem(key,control.checked ? '1' : '0'); } catch {}
  if (control.checked && control === controls[0]) { controls[1].checked = true; show('armed'); }
  else if (control.checked) enable();
  else off('off');
};
window.pianoAssist = {connect,disconnect,frame,committed:clear};
langListeners.push(display);
get('piano-opt').hidden = get('piano-net').hidden = false;
let selected = true;
try { selected = localStorage.getItem(key) !== '0'; } catch {}
for (const control of controls) control.checked = selected;
show(selected ? 'armed' : 'off');
if (audio && !welcome.open) connect(audio);
