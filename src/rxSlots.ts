/**
 * Builds decode slots from timestamped RX audio (NB page bridge): each chunk carries t0, the
 * epoch ms its first sample was on the air, so sample i belongs at t0 + i / fs whatever the
 * delivery delay. A slot is handed out once audio up to the end of its window has arrived.
 */
export class RxSlotAssembler {
  private slots = new Map<number, { buf: Float32Array; fs: number }>();
  private periodMs = 0;
  private doneUpTo = -Infinity; // start of the last slot handed out

  /** @param onSlot gets the window's audio (zeros where nothing arrived) and the slot start (epoch ms) */
  constructor(private onSlot: (pcm: Float32Array, fs: number, slotStartMs: number) => void) {}

  /**
   * @param periodMs slot length (15000 FT8, 7500 FT4)
   * @param windowMs audio decoded from the slot start (13000 FT8, 6000 FT4)
   */
  push(pcm: Float32Array, t0: number, fs: number, periodMs: number, windowMs: number) {
    if (periodMs !== this.periodMs) {
      this.slots.clear();
      this.periodMs = periodMs;
    }
    const winLen = Math.round(windowMs * fs / 1000);
    const periodLen = Math.round(periodMs * fs / 1000);
    let i = 0;
    while (i < pcm.length) {
      const t = t0 + i * 1000 / fs;
      const slotStart = Math.floor(t / periodMs) * periodMs;
      const off = Math.round((t - slotStart) * fs / 1000);
      const take = Math.min(pcm.length - i, Math.max(1, periodLen - off));
      if (off < winLen && slotStart > this.doneUpTo) {
        let slot = this.slots.get(slotStart);
        if (!slot || slot.fs !== fs) {
          slot = { buf: new Float32Array(winLen), fs };
          this.slots.set(slotStart, slot);
        }
        slot.buf.set(pcm.subarray(i, i + Math.min(take, winLen - off)), off);
      }
      i += take;
    }

    const end = t0 + pcm.length * 1000 / fs;
    for (const slotStart of [...this.slots.keys()].sort((a, b) => a - b)) {
      if (slotStart + windowMs > end) break;
      const slot = this.slots.get(slotStart)!;
      this.slots.delete(slotStart);
      this.doneUpTo = slotStart;
      this.onSlot(slot.buf, slot.fs, slotStart);
    }
  }

  reset() {
    this.slots.clear();
    this.doneUpTo = -Infinity;
  }
}
