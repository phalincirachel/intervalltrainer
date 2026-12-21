// The same streaming model and state transitions run in the test page and the offline replay.
export const RATE = 16000, SIZE = 512;
export const MODEL = 'online_amt_streaming.onnx';
export const WASM = 'ort-wasm-simd-threaded.wasm';

// Melodic exercise: only collapse simultaneous harmonics, never a later octave.
// The raw onsets stay available to the offline evaluator.
export function melody(notes) {
  if (notes.length < 2) return notes;
  return notes.filter(m => !notes.some(low => {
    const gap = m - low;
    return gap === 12 || gap === 19 || gap === 24;
  }));
}

export async function createRecognizer(model, wasm) {
  const ort = await import('./ort.wasm.bundle.min.mjs');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = wasm;
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  const feeds = {};
  // Use the graph's fixed shapes, including recurrent state and convolution caches.
  for (const { name, type, shape } of session.inputMetadata) {
    const ArrayType = { float32: Float32Array, int64: BigInt64Array, bool: Uint8Array }[type];
    if (!ArrayType || !shape.every(Number.isInteger)) throw Error('Unbekannter Modelleingang ' + name);
    feeds[name] = new ort.Tensor(type, new ArrayType(shape.reduce((a,b) => a*b, 1)), shape);
  }
  const memory = session.inputNames.filter(n => session.outputNames.includes(n + '_out'));
  const front = session.outputNames.includes('view_9');
  const fft = feeds.sqrt && (await import('./spectrum.mjs')).spectrum();
  const previous = new Uint8Array(88);
  let reset = true;
  return {
    reset() { reset = true; previous.fill(0); },
    async step(block, signal = true) {
      if (feeds.audio_chunk) {
        if (block.length !== SIZE) throw Error('Falsche Blocklänge');
        feeds.audio_chunk.data.set(block);
        if (fft) fft(block,reset,feeds.sqrt.data);
      } else {
        feeds.view_9.data.set(block);
        feeds.signal_active.data[0] = Number(signal);
      }
      feeds.reset.data[0] = Number(reset);
      const result = await session.run(feeds);
      reset = false;
      for (const name of memory) {
        feeds[name].dispose();
        feeds[name] = result[name + '_out'];
      }
      const active = result.signal_active?.data[0] ?? signal;
      result.signal_active?.dispose();
      if (front) {
        const features = result.view_9.data.slice();
        result.view_9.dispose();
        return {features,active};
      }
      const states = feeds.previous_output.data;
      const notes = [];
      for (let k = 0; k < 88; k++) {
        const state = active ? Number(states[k]) : 0;
        // An onset can span several blocks. A re-onset marks another key strike.
        if (state === 3 && previous[k] < 3 || state === 4 && previous[k] !== 4) notes.push(k + 21);
        previous[k] = state;
      }
      result.scores.dispose();
      return notes;
    },
    async close() {
      for (const value of Object.values(feeds)) value.dispose();
      await session.release();
    },
  };
}
