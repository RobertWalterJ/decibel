// AudioWorklet: hands the microphone to the page in blocks of 1024 samples, for the echo test (dbl-cap) and the tuner (dbl-tun).
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    for (let k = 0; k < x.length; k++) {
      this.b[this.n++] = x[k];
      if (this.n === 1024) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(1024); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('dbl-cap', Capture);
registerProcessor('dbl-tun', Capture);
