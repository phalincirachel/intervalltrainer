import { createRecognizer, melody, MODEL, WASM, SIZE } from './core.mjs';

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

async function start() {
  const [model, wasm] = await Promise.all([asset(MODEL), asset(WASM)]);
  postMessage({type:'warming'});
  net = await createRecognizer(model, wasm);
  // Warm up on a short synthetic piano tone, never on a microphone recording.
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

// Main thread permits one inference at a time, keeping latency bounded.
onmessage = async ({data}) => {
  try {
    if (data.type === 'load') return await start();
    if (data.reset) net.reset();
    const before = performance.now();
    const notes = melody(await net.step(data.block));
    postMessage({type:'notes', notes, ms:performance.now()-before, id:data.id});
  } catch (e) {
    postMessage({type:'error', message:String(e.message || e)});
  }
};
