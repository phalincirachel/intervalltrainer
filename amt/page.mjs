const $ = id => document.getElementById(id);
const action = $('action'), status = $('status'), meter = $('level').firstElementChild;
let worker, ready = false, session = null, busy = false, nextId = 0;
const sequence = [];
let count = 0;
function note(m) {
  const name = ['c','cis','d','es','e','f','fis','g','as','a','b','h'][m % 12];
  const octave = Math.floor(m / 12) - 4;
  return octave >= 0 ? name + '′'.repeat(octave) : name.toUpperCase() + '͵'.repeat(-octave-1);
}

function show(notes) {
  for (const midi of notes) {
    count++;
    sequence.push(note(midi));
    if (sequence.length > 10) sequence.shift();
  }
  $('count').textContent = count + (count === 1 ? ' Anschlag' : ' Anschläge');
  $('clear').hidden = !count;
  $('history').textContent = sequence.length > 2 ? sequence.join('  ') : '';
  const row = $('notes');
  row.textContent = count ? '' : '–';
  for (const label of sequence.slice(-2)) {
    if (row.children.length) {
      const arrow = document.createElement('i');
      arrow.textContent = '→';
      row.append(arrow);
    }
    const span = document.createElement('span');
    span.textContent = label;
    row.append(span);
  }
  row.style.fontSize = '';
  if (row.scrollWidth > row.clientWidth) row.style.fontSize = '2.7rem';
}

function clear() {
  count = sequence.length = 0;
  show([]);
  if (session) {
    session.id = ++nextId;
    session.pending.length = 0;
    session.reset = true;
  }
}
$('clear').onclick = clear;

function stop(message, error = false) {
  const s = session;
  session = null;
  if (s) {
    clearTimeout(s.timer);
    s.stream?.getTracks().forEach(track => track.stop());
    s.input?.port.close();
    if (s.ctx && s.ctx.state !== 'closed') s.ctx.close().catch(() => {});
  }
  $('display').classList.remove('live');
  $('state').textContent = 'Mikrofon aus';
  meter.style.transform = 'scaleX(0)';
  action.disabled = false;
  action.className = '';
  action.textContent = ready ? 'Mikrofon starten' : 'Modell laden';
  status.className = error ? 'error' : '';
  status.textContent = message;
}

function fail(message) {
  worker?.terminate();
  worker = null;
  busy = ready = false;
  stop('Start fehlgeschlagen. ' + message, true);
}

function pump() {
  const s = session;
  if (!s || busy || !s.pending.length) return;
  const {block} = s.pending.shift();
  busy = true;
  worker.postMessage({type:'step', id:s.id, block, reset:s.reset}, [block.buffer]);
  s.reset = false;
}

function receive({data}) {
  if (data.type === 'error') return fail(data.message);
  if (data.type === 'progress') status.textContent = 'Klaviermodell wird geladen · ' + data.percent + ' %';
  if (data.type === 'warming') status.textContent = 'Das Netz prüft einen internen Testton …';
  if (data.type === 'ready') {
    ready = true;
    stop('Bereit. Starte das Mikrofon und erlaube den Zugriff.');
  }
  if (data.type !== 'notes') return;
  busy = false;
  const s = session;
  if (s && data.id === s.id) {
    if (data.notes.length) show(data.notes);
    s.total += data.ms;
    s.blocks++;
    if (s.blocks % 30 === 0) {
      $('timing').textContent = 'Rechenzeit Ø ' + (s.total / s.blocks).toFixed(1).replace('.', ',') +
        ' ms je 32 ms Audio · ' + s.lost + ' Blöcke ausgelassen';
      if (s.lost || s.total > 32 * s.blocks) {
        status.textContent = 'Das Gerät kommt zeitweise nicht mit. Töne können fehlen.';
      }
    }
  }
  pump();
}

function load() {
  action.disabled = true;
  status.className = '';
  status.textContent = 'Lade das Klaviermodell …';
  try {
    worker = new Worker(new URL('./worker.mjs', import.meta.url), {type:'module'});
    worker.onmessage = receive;
    worker.onerror = () => fail('Browser oder Dateizugriff prüfen. Bitte über HTTPS öffnen.');
    worker.postMessage({type:'load'});
  } catch (e) { fail(e.message); }
}

async function listen() {
  clear();
  const s = session = {id:++nextId, pending:[], reset:true, total:0, blocks:0, lost:0};
  action.textContent = 'Stoppen';
  action.className = 'stop';
  status.className = '';
  status.textContent = 'Warte auf das Mikrofon …';
  $('timing').textContent = '';
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Öffne die Seite über HTTPS in Chrome oder Edge.');
    const ctx = s.ctx = new AudioContext({sampleRate:16000, latencyHint:'interactive'});
    await ctx.resume();
    if (s !== session) return;
    if (ctx.sampleRate !== 16000 || !ctx.audioWorklet) throw Error('Dieser Browser unterstützt den Audiomodus nicht.');
    await ctx.audioWorklet.addModule(new URL('./input.js', import.meta.url));
    if (s !== session) return;
    const stream = await navigator.mediaDevices.getUserMedia({audio:{
      channelCount:1, echoCancellation:false, noiseSuppression:false, autoGainControl:false
    }});
    if (s !== session) { stream.getTracks().forEach(t => t.stop()); return; }
    s.stream = stream;
    stream.getAudioTracks()[0].onended = () => { if (session === s) stop('Mikrofon getrennt.', true); };
    const source = ctx.createMediaStreamSource(stream);
    const input = s.input = new AudioWorkletNode(ctx, 'piano-input', {numberOfOutputs:0, channelCount:1, channelCountMode:'explicit'});
    input.onprocessorerror = () => { if (session === s) stop('Audioverarbeitung unterbrochen.', true); };
    input.port.onmessage = ({data}) => {
      if (s !== session) return;
      clearTimeout(s.timer);
      let peak = 0;
      for (let i=0; i<data.block.length; i++) peak = Math.max(peak, Math.abs(data.block[i]));
      meter.style.transform = 'scaleX(' + Math.min(1, Math.sqrt(peak * 4)) + ')';
      if (s.pending.length >= 6) {
        s.lost += s.pending.length;
        s.pending.length = 0;
        s.reset = true;
      }
      s.pending.push(data);
      pump();
    };
    source.connect(input);
    s.timer = setTimeout(() => { if (s === session) stop('Kein Audiosignal. Starte das Mikrofon erneut.', true); }, 4000);
    $('display').classList.add('live');
    $('state').textContent = 'Hört zu';
    status.textContent = 'Jetzt spielen. Die letzten zwei Anschläge stehen groß in der Mitte.';
  } catch (e) {
    if (s === session) stop(e.name === 'NotAllowedError' ? 'Bitte erlaube den Mikrofonzugriff für diese Seite.' : e.message, true);
  }
}
action.onclick = () => session ? stop('Mikrofon gestoppt.') : ready ? listen() : load();
function pause() { if (session) stop('Pausiert. Starte das Mikrofon erneut.'); }
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
window.addEventListener('pagehide', pause);
