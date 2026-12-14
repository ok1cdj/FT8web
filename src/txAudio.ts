import { encodeFT8, encodeFT4 } from '@e04/ft8ts';

// NB page bridge: TX audio goes to the ESP32-C3 at its own sample rate.
export const NB_TX_SAMPLE_RATE = 50000;
// It is sent this far ahead of the slot; the page waits for startAt (up to 3 s ahead).
export const NB_TX_LEAD_MS = 500;

/** Symbol length in seconds: FT8 79 x 0.160 s = 12.64 s, FT4 105 x 0.048 s = 5.04 s. */
const SYMBOL_SECONDS = { FT8: 0.160, FT4: 0.048 } as const;

/**
 * Synthesises the TX waveform at `sampleRate`. ft8ts defaults samplesPerSymbol to the
 * 12 kHz value whatever the sample rate, so it is given here to keep the symbol timing.
 */
export function encodeTxAudio(mode: 'FT8' | 'FT4', message: string, sampleRate: number, audioFreq: number): Float32Array {
  const options = {
    sampleRate,
    samplesPerSymbol: Math.round(sampleRate * SYMBOL_SECONDS[mode]),
    baseFrequency: audioFreq,
  };
  return mode === 'FT4' ? encodeFT4(message, options) : encodeFT8(message, options);
}
