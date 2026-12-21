import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRecognizer, MODEL, WASM, SIZE, RATE} from '../amt/core.mjs';
import {split} from '../amt/split.mjs';

test('FFT and two-stage inference preserve onset blocks, silence and reset', async t => {
  const read = file => new Uint8Array(readFileSync(new URL('../amt/'+file,import.meta.url)));
  const model = read(MODEL);
  const [a,b] = split(model);
  const original = await createRecognizer(model,read(WASM));
  const front = await createRecognizer(a,read(WASM));
  const back = await createRecognizer(b,read(WASM));
  t.after(async () => { for (const net of [original,front,back]) await net.close(); });
  const samples = new Float32Array(SIZE);
  const notes = new Set();
  for (let i=0; i<290; i++) {
    if (i===110 || i===200) for (const net of [original,front,back]) net.reset();
    const k = i-(i>=200 ? 206 : 116), pitch = [53,59,77,83][Math.floor(k/21)];
    for (let j=0; j<SIZE; j++) {
      const time = ((k%21)*SIZE+j)/RATE;
      const x = 2*Math.PI*440*2**((pitch-69)/12)*time;
      const attack = i>=200 ? Math.min(1,time*150) : 1;
      samples[j] = k<0 || time>.46 ? 0 : .12*attack*(Math.sin(x)+.4*Math.sin(2.001*x)+.23*Math.sin(3.003*x))*Math.exp(-3*time);
    }
    const expected = await original.step(samples);
    const {features,active} = await front.step(samples);
    const hits = await back.step(features,active);
    assert.deepEqual(hits,expected,'Block '+i);
    for (const note of hits) notes.add(note);
  }
  for (const pitch of [53,59,77,83]) assert.ok(notes.has(pitch),'MIDI '+pitch);
});
