// The trainer and the model share one microphone and one AudioContext clock.
// Two low-pass filters precede this tap. Fractional positions also support 44.1 kHz.
class PianoTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.free = Array.from({length: 4}, () => new Float32Array(512));
    this.port.onmessage = ({data}) => this.free.push(data);
    this.block = null;
    this.previous = 0;
    this.position = 0;
    this.index = 0;
  }
  process(inputs) {
    const input = inputs[0][0];
    if (!input) return true;
    const step = sampleRate / 16000;
    let p = this.position;
    while (p < input.length) {
      const i = Math.floor(p);
      const a = i ? input[i - 1] : this.previous;
      if (!this.index) this.block = this.free.pop();
      if (this.block) this.block[this.index] = a + (input[i] - a) * (p - i);
      if (++this.index === 512) {
        this.index = 0;
        if (this.block) this.port.postMessage({
          block:this.block, end:(currentFrame + p) / sampleRate
        }, [this.block.buffer]);
      }
      p += step;
    }
    this.position = p - input.length;
    this.previous = input[input.length - 1];
    return true;
  }
}
registerProcessor('piano-tap', PianoTap);
