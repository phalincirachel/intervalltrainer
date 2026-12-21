// Online AMT uses the last 2048 samples, a periodic Hann window and the
// unnormalised magnitude spectrum. Replace the dense 2050 x 2048 DFT with
// a radix-2 FFT. Reuse storage between calls, including the overlap.
export function spectrum() {
  const size = 2048;
  const samples = new Float32Array(size);
  const window = new Float32Array(size);
  const reverse = new Uint16Array(size);
  const real = new Float64Array(size), imag = new Float64Array(size);
  const cos = new Float64Array(size/2), sin = new Float64Array(size/2);
  for (let i=0; i<size; i++) {
    const t = 2*Math.PI*i/size;
    window[i] = .5-.5*Math.cos(t);
    reverse[i] = (reverse[i>>1]>>1) | ((i&1)<<10);
    if (i<size/2) { cos[i]=Math.cos(t); sin[i]=-Math.sin(t); }
  }
  return (block,reset,out) => {
    if (reset) samples.fill(0);
    samples.copyWithin(0,512);
    samples.set(block,size-512);
    imag.fill(0);
    for (let i=0; i<size; i++) real[reverse[i]]=samples[i]*window[i];
    for (let half=1; half<size; half*=2) {
      const stride=size/(2*half);
      for (let start=0; start<size; start+=2*half) {
        for (let i=start,k=0; i<start+half; i++,k+=stride) {
          const j=i+half;
          const x=cos[k]*real[j]-sin[k]*imag[j];
          const y=cos[k]*imag[j]+sin[k]*real[j];
          real[j]=real[i]-x; imag[j]=imag[i]-y;
          real[i]+=x; imag[i]+=y;
        }
      }
    }
    for (let i=0; i<=size/2; i++) out[i]=Math.sqrt(real[i]*real[i]+imag[i]*imag[i]);
  };
}
