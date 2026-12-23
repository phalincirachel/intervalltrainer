import { createRecognizer, melody, MODEL, WASM, SIZE } from './core.mjs?v=2';

let net, lastProgress = 0;
async function asset(file) {
  const response = await fetch(new URL(file, import.meta.url));
  if (!response.ok) throw Error(file + ' · HTTP ' + response.status);
  if (!response.body || file !== MODEL) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const data = new Uint8Array(71955821);
  let length = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    data.set(value, length);
    length += value.length;
    const percent = Math.floor(100 * length / data.length);
    if (percent > lastProgress) {
      postMessage({type:'progress', percent});
      lastProgress = percent;
    }
  }
  if (length !== data.length) throw Error('Modelldatei unvollständig');
  return data;
}

async function start(trainer) {
  const [model, wasm] = await Promise.all([asset(MODEL), asset(WASM)]);
  postMessage({type:'warming'});

  if (trainer) {
    const {split} = await import('./split.mjs');
    const [front,back] = split(model);
    decoder = new Worker(new URL('decoder.mjs?v=3',import.meta.url),{type:'module'});
    await Promise.all([
      new Promise((resolve,reject) => {
        decoder.onerror = () => reject(Error('Decoder'));
        decoder.onmessage = ({data}) => data.type==='ready' ? resolve() : reject(Error(data.message));
        decoder.postMessage({model:back,wasm},[back.buffer]);
      }),
      (async () => {
        net = await createRecognizer(front, wasm);
        await net.step(new Float32Array(SIZE));
      })()
    ]);
    decoder.onerror = () => postMessage({type:'error',message:'Decoder'});
    decoder.onmessage = ({data}) => {
      busy = false;
      postMessage(data);
      if (latest) decode(latest);
    };
    postMessage({type:'ready'});
    return;
  }
  net = await createRecognizer(model, wasm);
  const block = new Float32Array(SIZE);
  const hits = [];
  for (let i = 0; i < 20; i++) {
    for (let j = 0; j < SIZE; j++) {
      const t = (i * SIZE + j) / 16000 - .128;
      const x = t * 2 * Math.PI * 261.63;
      block[j] = t <= 0 ? 0 : .09 * Math.min(1, t * 160) * Math.exp(-3*t) *
        (Math.sin(x) + .4 * Math.sin(2.001*x) + .23 * Math.sin(3.003*x));
    }
    hits.push(...await net.step(block));
  }
  net.reset();
  postMessage({type:'ready', hits});
}

// In the trainer the audio port talks directly to this worker. Rendering
// stalls must never hold up inference or make us queue unbounded audio.
// The acoustic stage can already process the next block while the recurrent
// stage is busy. Keep only the newest features under sustained overload.
let decoder, busy = false, latest;
function decode(packet) {
  if (busy) { latest = packet; return; }
  latest = null;
  busy = true;
  decoder.postMessage(packet,[packet.features.buffer]);
}
let stream, running = false, pending;
function attach(port, id) {
  stream?.port.close();
  latest = null;
  pending = null;
  stream = port && {port,id,end:null};
  if (!port) return;
  const source = stream;
  port.onmessage = ({data}) => {
    if (source !== stream) return;
    if (pending) port.postMessage(pending.block,[pending.block.buffer]);
    pending = data;
    if (!running) drain();
  };
}
async function drain() {
  running = true;
  try {
    while (pending) {
      const source = stream;
      const {block,end} = pending;
      pending = null;
      const first = source.end === null;
      const lost = first ? 0 : Math.max(0, Math.round((end-source.end)/.032)-1);
      const reset = first || lost > 1;
      if (reset) net.reset();
      source.end = end;
      const before = performance.now();
      const {features,active} = await net.step(block);
      if (source !== stream) continue;
      source.port.postMessage(block,[block.buffer]);
      decode({features,active,frontMs:performance.now()-before,id:source.id,end,reset});
    }
  } catch (e) {
    postMessage({type:'error',message:String(e.message || e)});
  } finally { running = false; }
}

// The standalone test also supports individual blocks sent by the main thread.
onmessage = async ({data}) => {
  try {
    if (data.type === 'load') return await start(data.trainer);
    if (data.type === 'tap') return attach(data.port,data.id);
    if (data.reset) net.reset();
    const before = performance.now();
    const notes = melody(await net.step(data.block));
    postMessage({type:'notes', notes, ms:performance.now()-before, id:data.id});
  } catch (e) {
    postMessage({type:'error', message:String(e.message || e)});
  }
};
