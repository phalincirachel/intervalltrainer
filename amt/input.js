class PianoInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(512);
    this.offset = 0;
  }
  process(inputs) {
    const mono = inputs[0][0];
    if (mono) {
      for (let j = 0; j < mono.length; j++) {
        this.block[this.offset++] = mono[j];
        if (this.offset === this.block.length) {
          this.port.postMessage({block:this.block});
          this.offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('piano-input', PianoInput);
