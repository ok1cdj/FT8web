import { describe, it, expect } from 'vitest';
import { decodeFT8 } from '@e04/ft8ts';
import { RxSlotAssembler } from './rxSlots';
import { encodeTxAudio } from './txAudio';

const FS = 12000;
const SLOT = 1_700_000_100_000 - (1_700_000_100_000 % 15000); // an FT8 slot start (epoch ms)

/** Feeds `audio` (on the air from `t0`) in 100 ms chunks, as the NB page does. */
function feed(asm: RxSlotAssembler, audio: Float32Array, t0: number, periodMs = 15000, windowMs = 13000) {
  const chunk = FS / 10;
  for (let i = 0; i < audio.length; i += chunk) {
    asm.push(audio.slice(i, i + chunk), t0 + i * 1000 / FS, FS, periodMs, windowMs);
  }
}

describe('RxSlotAssembler', () => {
  it('places samples by t0 and hands the slot out once its window has arrived', () => {
    const out: { pcm: Float32Array; start: number }[] = [];
    const asm = new RxSlotAssembler((pcm, _fs, start) => out.push({ pcm, start }));
    const audio = new Float32Array(14 * FS).map((_, i) => i + 1);
    feed(asm, audio, SLOT + 500); // first sample 0.5 s into the slot

    expect(out).toHaveLength(1);
    expect(out[0].start).toBe(SLOT);
    expect(out[0].pcm.length).toBe(13 * FS);
    expect(out[0].pcm[0.5 * FS - 1]).toBe(0);
    expect(out[0].pcm[0.5 * FS]).toBe(1);
    expect(out[0].pcm[13 * FS - 1]).toBe(12.5 * FS);
  });

  it('waits for late audio instead of the clock: nothing before the window end has arrived', () => {
    const out: number[] = [];
    const asm = new RxSlotAssembler((_pcm, _fs, start) => out.push(start));
    feed(asm, new Float32Array(12.9 * FS), SLOT);
    expect(out).toEqual([]);
    feed(asm, new Float32Array(0.1 * FS), SLOT + 12900);
    expect(out).toEqual([SLOT]);
  });

  it('splits a chunk across slots and ignores audio for a slot already handed out', () => {
    const out: number[] = [];
    const asm = new RxSlotAssembler((_pcm, _fs, start) => out.push(start));
    feed(asm, new Float32Array(30 * FS), SLOT, 7500, 6000); // FT4
    expect(out).toEqual([SLOT, SLOT + 7500, SLOT + 15000, SLOT + 22500]);
    feed(asm, new Float32Array(FS), SLOT + 1000, 7500, 6000);
    expect(out).toHaveLength(4);
  });

  it('gives DT from t0: a signal on the air 40 ms after the slot start decodes at +0.04 s', () => {
    const msg = 'CQ OK1CDJ JN79';
    const air = new Float32Array(15 * FS);
    air.set(encodeTxAudio('FT8', msg, FS, 1500), Math.round(0.54 * FS)); // DT 0 = 0.5 s
    let decoded: { msg: string; dt: number }[] = [];
    const asm = new RxSlotAssembler((pcm, fs) => { decoded = decodeFT8(pcm, { sampleRate: fs }); });
    feed(asm, air, SLOT);
    const d = decoded.find(r => r.msg === msg);
    expect(d).toBeDefined();
    expect(d!.dt).toBeCloseTo(0.04, 1);
  });
});
