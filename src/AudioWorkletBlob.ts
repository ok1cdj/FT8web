/**
 * Generates an object URL for the AudioWorkletProcessor script.
 * We do this via Blob to avoid Vite public folder static asset issues and 
 * keep the component completely self-contained.
 */
export const getCaptureWorkletUrl = (): string => {
    const code = `
    class CaptureProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.buffer = [];
      }
  
      process(inputs, outputs, parameters) {
        const input = inputs[0];
        const output = outputs[0];
        
        // Output strict silence to destination to avoid feedback loop,
        // but satisfy browsers that need connected worklets to stay active.
        if (output) {
          for (let channel = 0; channel < output.length; ++channel) {
              const outputChannel = output[channel];
              for (let i = 0; i < outputChannel.length; ++i) {
                  outputChannel[i] = 0;
              }
          }
        }
  
        if (input && input.length > 0 && input[0].length > 0) {
          // Fail-safe to avoid massive leaks if main thread blocks
          if (this.buffer.length > 48000 * 20) {
              this.buffer = []; 
          }
          
          // Accumulate raw PCM input
          this.buffer.push(...input[0]);
          
          // Push to main thread in clean chunks
          if (this.buffer.length >= 4096) {
              const toSend = new Float32Array(this.buffer.slice(0, 4096));
              this.port.postMessage(toSend);
              this.buffer = this.buffer.slice(4096);
          }
        }
        
        return true; 
      }
    }
    
    registerProcessor('capture-processor', CaptureProcessor);
    `;
    const blob = new Blob([code], { type: 'application/javascript' });
    return URL.createObjectURL(blob);
  };

/**
 * Feeder worklet ('feeder-processor'): plays PCM pushed through its port into the graph,
 * in place of a MediaStreamAudioSourceNode. Used when the audio comes from the NB page.
 *
 * Messages: { pcm: Float32Array, fs: number }. A ring buffer absorbs the message jitter;
 * playback starts (and restarts after an underrun) once PREBUFFER seconds are queued, and
 * the oldest samples are dropped when more than MAX_LAG seconds pile up. A sample rate
 * other than the context's is resampled linearly.
 */
export const getFeederWorkletUrl = (): string => {
    const code = `
    const PREBUFFER = 0.2;
    const MAX_LAG = 1.0;
    const SIZE = 1 << 16;

    class FeederProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.ring = new Float32Array(SIZE);
        this.w = 0;          // samples written (total)
        this.r = 0;          // fractional read position (total)
        this.fs = sampleRate;
        this.playing = false;
        this.port.onmessage = (e) => {
          const { pcm, fs } = e.data;
          if (fs) this.fs = fs;
          for (let i = 0; i < pcm.length; i++) {
            this.ring[this.w & (SIZE - 1)] = pcm[i];
            this.w++;
          }
          const maxLag = Math.min(MAX_LAG * this.fs, SIZE - 1024);
          if (this.w - this.r > maxLag) this.r = this.w - PREBUFFER * this.fs;
        };
      }

      process(inputs, outputs) {
        const out = outputs[0][0];
        if (!out) return true;
        const step = this.fs / sampleRate;
        if (!this.playing && this.w - this.r >= PREBUFFER * this.fs) this.playing = true;
        for (let i = 0; i < out.length; i++) {
          if (!this.playing || this.r + 1 >= this.w) {
            this.playing = false;
            out[i] = 0;
            continue;
          }
          const i0 = Math.floor(this.r);
          const frac = this.r - i0;
          const a = this.ring[i0 & (SIZE - 1)];
          const b = this.ring[(i0 + 1) & (SIZE - 1)];
          out[i] = a + (b - a) * frac;
          this.r += step;
        }
        return true;
      }
    }

    registerProcessor('feeder-processor', FeederProcessor);
    `;
    const blob = new Blob([code], { type: 'application/javascript' });
    return URL.createObjectURL(blob);
  };
