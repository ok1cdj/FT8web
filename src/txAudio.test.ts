import { describe, it, expect } from 'vitest';
import { decodeFT8 } from '@e04/ft8ts';
import { encodeTxAudio, NB_TX_SAMPLE_RATE } from './txAudio';

const MSG = 'CQ OK1CDJ JN79';

/** Average tone frequency from zero crossings. */
function meanFreq(pcm: Float32Array, fs: number): number {
  let crossings = 0;
  for (let i = 1; i < pcm.length; i++) if ((pcm[i - 1] < 0) !== (pcm[i] < 0)) crossings++;
  return crossings / 2 / (pcm.length / fs);
}

describe('TX audio synthesis', () => {
  it('FT8 at the NB page rate lasts 79 x 0.160 s = 12.64 s', () => {
    const pcm = encodeTxAudio('FT8', MSG, NB_TX_SAMPLE_RATE, 1500);
    expect(NB_TX_SAMPLE_RATE).toBe(50000);
    expect(pcm.length).toBe(632000);
  });

  it('FT4 at the NB page rate lasts 105 x 0.048 s = 5.04 s', () => {
    expect(encodeTxAudio('FT4', MSG, NB_TX_SAMPLE_RATE, 1500).length).toBe(252000);
  });

  it('keeps the 12 kHz lengths for the soundcard path', () => {
    expect(encodeTxAudio('FT8', MSG, 12000, 1500).length).toBe(151680);
    expect(encodeTxAudio('FT4', MSG, 12000, 1500).length).toBe(60480);
  });

  it('puts the tones at audioFreq whatever the sample rate', () => {
    // FT8 tones span audioFreq .. audioFreq + 7 x 6.25 Hz; the mean sits inside.
    for (const fs of [12000, NB_TX_SAMPLE_RATE]) {
      const f = meanFreq(encodeTxAudio('FT8', MSG, fs, 1500), fs);
      expect(f).toBeGreaterThan(1500);
      expect(f).toBeLessThan(1500 + 7 * 6.25);
    }
  });

  it('decodes back from the 50 kHz FT8 audio', () => {
    const slot = new Float32Array(15 * NB_TX_SAMPLE_RATE);
    slot.set(encodeTxAudio('FT8', MSG, NB_TX_SAMPLE_RATE, 1500), Math.round(0.5 * NB_TX_SAMPLE_RATE));
    const decoded = decodeFT8(slot, { sampleRate: NB_TX_SAMPLE_RATE });
    expect(decoded.map(d => d.msg)).toContain(MSG);
  });
});
