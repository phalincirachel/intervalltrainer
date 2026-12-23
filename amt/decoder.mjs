import {createRecognizer} from './core.mjs?v=2';

let net, lastId, lastEnd;
onmessage = async ({data}) => {
  try {
    if (data.model) {
      net = await createRecognizer(data.model,data.wasm);
      await net.step(new Float32Array(7296));
      postMessage({type:'ready'});
      return;
    }
    const {id,end,features,active,frontMs,reset} = data;
    const lost = lastId === id ? Math.max(0,Math.round((end-lastEnd)/.032)-1) : 0;
    if (lastId !== id || reset || lost > 1) net.reset();
    lastId = id;
    lastEnd = end;
    const start = performance.now();
    // Keep competing octaves visible. Only PianoJudge can decide whether a
    // block is unambiguous enough to influence a microphone grade.
    const notes = await net.step(features,active);
    postMessage({type:'notes',id,end,lost,notes,frontMs,backMs:performance.now()-start});
  } catch (e) {
    postMessage({type:'error',message:String(e.message || e)});
  }
};
