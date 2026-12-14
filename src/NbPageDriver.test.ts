import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NbPageDriver, openNbPage, NB_PAGE_URL } from './CatManager.js';

const NB_ORIGIN = 'https://ok1cdj.github.io';

/** A fake own window framed by a fake NB page (`parent`). */
function setup() {
  const listeners = new Set<(e: any) => void>();
  const parent = { postMessage: vi.fn(), closed: false };
  const win: any = {
    parent,
    opener: null,
    addEventListener: (_t: string, fn: (e: any) => void) => listeners.add(fn),
    removeEventListener: (_t: string, fn: (e: any) => void) => listeners.delete(fn),
  };
  const deliver = (data: any, origin = NB_ORIGIN, source: any = parent) => {
    for (const fn of [...listeners]) fn({ data, origin, source });
  };
  const driver = new NbPageDriver({ win });
  return { driver, parent, deliver, listeners };
}

const ack = { nb: 1, type: 'hello-ack', page: 'nb', ver: 1, band: 'qo', rxFs: 12000 };

describe('NbPageDriver', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('says hello to every allowed origin and connects on hello-ack', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();

    const origins = parent.postMessage.mock.calls.map(c => c[1]);
    expect(origins).toContain(NB_ORIGIN);
    expect(origins).not.toContain('*');
    expect(parent.postMessage.mock.calls[0][0]).toMatchObject({ nb: 1, type: 'hello', app: 'ft8web' });

    deliver(ack);
    await connecting;

    // From now on messages go to the page's exact origin only.
    parent.postMessage.mockClear();
    await driver.setFrequency(10489540000);
    expect(parent.postMessage).toHaveBeenCalledWith({ nb: 1, type: 'tune', hz: 10489540000 }, NB_ORIGIN, undefined);
    await driver.disconnect();
  });

  it('repeats hello until the page answers', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    const first = parent.postMessage.mock.calls.length;
    vi.advanceTimersByTime(2000);
    expect(parent.postMessage.mock.calls.length).toBeGreaterThan(first);
    deliver(ack);
    await connecting;
    const after = parent.postMessage.mock.calls.length;
    vi.advanceTimersByTime(2000);
    expect(parent.postMessage.mock.calls.length).toBe(after);
    await driver.disconnect();
  });

  it('ignores messages from other origins', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack, 'https://evil.example');
    deliver({ ...ack }, 'https://ok1cdj.github.io.evil.example');
    let settled = false;
    connecting.then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(settled).toBe(false);

    deliver(ack);
    await connecting;
    deliver({ nb: 1, type: 'status', dialHz: 1, band: 'qo', rx: true, tx: true, txBusy: false }, 'https://evil.example');
    expect(await driver.getFrequency()).toBe(0);
    deliver({ nb: 1, type: 'status', dialHz: 10489540000, band: 'qo', rx: true, tx: true, txBusy: false });
    expect(await driver.getFrequency()).toBe(10489540000);
    await driver.disconnect();
  });

  it('ignores an allowed origin from a window that is not the peer', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack, NB_ORIGIN, { postMessage: vi.fn() });
    let settled = false;
    connecting.then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(settled).toBe(false);
    deliver(ack);
    await connecting;
    await driver.disconnect();
  });

  it('fails without a peer window', async () => {
    const win: any = { parent: null, opener: null, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    win.parent = win;
    await expect(new NbPageDriver({ win }).connect()).rejects.toThrow(/No NB page window/);
  });

  it('times out when the page never answers', async () => {
    const { driver, listeners } = setup();
    const connecting = driver.connect();
    const check = expect(connecting).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(20000);
    await check;
    expect(listeners.size).toBe(0);
  });

  it('sends tx with a transferred buffer and resolves on tx-done', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    parent.postMessage.mockClear();

    const pcm = new Float32Array(1000).fill(0.5);
    const done = driver.transmit(pcm, 50000, { startAt: 1_700_000_000_000, audioFreq: 1500 });
    const [msg, origin, transfer] = parent.postMessage.mock.calls[0];
    expect(msg).toMatchObject({ nb: 1, type: 'tx', fs: 50000, startAt: 1_700_000_000_000, audioFreq: 1500 });
    expect(msg.pcm).toHaveLength(1000);
    expect(origin).toBe(NB_ORIGIN);
    expect(transfer).toEqual([msg.pcm.buffer]);

    deliver({ nb: 1, type: 'tx-done', ok: true, lateMs: 120 });
    await expect(done).resolves.toEqual({ lateMs: 120 });
    await driver.disconnect();
  });

  it('copies a subarray before transferring it', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    parent.postMessage.mockClear();

    const big = new Float32Array(100);
    const done = driver.transmit(big.subarray(10, 20), 50000, { startAt: 0, audioFreq: 1000 });
    const [msg, , transfer] = parent.postMessage.mock.calls[0];
    expect(msg.pcm).toHaveLength(10);
    expect(transfer[0]).not.toBe(big.buffer);
    deliver({ nb: 1, type: 'tx-done', ok: true });
    await done;
    await driver.disconnect();
  });

  it('rejects the transmission with the page\'s reason', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const done = driver.transmit(new Float32Array(10), 50000, { startAt: 0, audioFreq: 1500 });
    deliver({ nb: 1, type: 'tx-done', ok: false, why: 'beacon slot' });
    await expect(done).rejects.toThrow('beacon slot');
    await driver.disconnect();
  });

  it('setTx returns the audio frequency on key and sends stop on unkey', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    parent.postMessage.mockClear();
    expect(await driver.setTx(true, 1234)).toBe(1234);
    expect(parent.postMessage).not.toHaveBeenCalled();
    expect(await driver.setTx(false)).toBeNull();
    expect(parent.postMessage).toHaveBeenCalledWith({ nb: 1, type: 'stop' }, NB_ORIGIN, undefined);
    await driver.disconnect();
  });

  it('passes rx audio to the hook', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const cb = vi.fn();
    driver.onRxAudio(cb);
    const pcm = new Float32Array(1200);
    deliver({ nb: 1, type: 'rx', pcm, t0: 42 });
    expect(cb).toHaveBeenCalledWith(pcm, 42, 12000);
    await driver.disconnect();
  });

  it('reports no frequency once the status goes stale and says hello again', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    deliver({ nb: 1, type: 'status', dialHz: 2400050000, band: '13', rx: true, tx: true, txBusy: false });
    expect(await driver.getFrequency()).toBe(2400050000);
    parent.postMessage.mockClear();
    await vi.advanceTimersByTimeAsync(7000);
    expect(await driver.getFrequency()).toBe(0);
    expect(parent.postMessage.mock.calls.some(c => c[0].type === 'hello')).toBe(true);
    await driver.disconnect();
  });

  it('rejects a pending transmission when the page stops responding', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const done = driver.transmit(new Float32Array(10), 50000, { startAt: 0, audioFreq: 1500 });
    const check = expect(done).rejects.toThrow(/stopped responding/);
    await vi.advanceTimersByTimeAsync(7000);
    await check;
  });

  it('disconnect during the handshake aborts the connect (a superseded attempt)', async () => {
    const { driver, parent, listeners } = setup();
    const connecting = driver.connect();
    const check = expect(connecting).rejects.toThrow('disconnected');
    await driver.disconnect();
    await check;
    expect(listeners.size).toBe(0);
    parent.postMessage.mockClear();
    await vi.advanceTimersByTimeAsync(3000);
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('a new driver replaces the old one, so only one listens (React dev runs the init twice)', async () => {
    const listeners = new Set<(e: any) => void>();
    const parent = { postMessage: vi.fn(), closed: false };
    const win: any = {
      parent, opener: null,
      addEventListener: (_t: string, fn: (e: any) => void) => listeners.add(fn),
      removeEventListener: (_t: string, fn: (e: any) => void) => listeners.delete(fn),
    };
    const deliver = (data: any) => { for (const fn of [...listeners]) fn({ data, origin: NB_ORIGIN, source: parent }); };

    const first = new NbPageDriver({ win });
    const firstConnect = first.connect();
    const firstCheck = expect(firstConnect).rejects.toThrow('disconnected');
    const second = new NbPageDriver({ win });
    const secondConnect = second.connect();
    await firstCheck;
    expect(listeners.size).toBe(1);

    deliver(ack);
    await secondConnect;
    const cb = vi.fn();
    second.onRxAudio(cb);
    deliver({ nb: 1, type: 'rx', pcm: new Float32Array(100), t0: 0 });
    expect(cb).toHaveBeenCalledTimes(1);
    await second.disconnect();
    expect(listeners.size).toBe(0);
  });

  it('skips rx audio whose buffer is already detached', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const cb = vi.fn();
    driver.onRxAudio(cb);
    const pcm = new Float32Array(100);
    structuredClone(pcm.buffer, { transfer: [pcm.buffer] }); // detach it
    deliver({ nb: 1, type: 'rx', pcm, t0: 0 });
    expect(cb).not.toHaveBeenCalled();
    await driver.disconnect();
  });

  it('holds the tuned dial until the page confirms it', async () => {
    const { driver, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const status = (dialHz: number) => ({ nb: 1, type: 'status', dialHz, band: 'qo', rx: true, tx: true, txBusy: false });
    deliver(status(2400050000));
    await driver.setFrequency(10489540000);
    deliver(status(2400050000)); // sent before the page retuned
    expect(await driver.getFrequency()).toBe(10489540000);
    deliver(status(10489540000));
    expect(await driver.getFrequency()).toBe(10489540000);
    deliver(status(10489545000)); // the page moved on its own
    expect(await driver.getFrequency()).toBe(10489545000);

    await driver.setFrequency(10489550000); // refused by the page: give up after the hold
    await vi.advanceTimersByTimeAsync(3500);
    deliver(status(10489545000));
    expect(await driver.getFrequency()).toBe(10489545000);
    await driver.disconnect();
  });

  it('ignores a tx-done for a superseded transmission', async () => {
    const { driver, parent, deliver } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    parent.postMessage.mockClear();
    const old = driver.transmit(new Float32Array(10), 50000, { startAt: 0, audioFreq: 1500 });
    const oldId = parent.postMessage.mock.calls[0][0].id;
    const oldCheck = expect(old).rejects.toThrow('superseded');
    const next = driver.transmit(new Float32Array(10), 50000, { startAt: 15000, audioFreq: 1500 });
    const nextId = parent.postMessage.mock.calls[1][0].id;
    await oldCheck;
    expect(nextId).not.toBe(oldId);

    let settled = false;
    next.then(() => { settled = true; }, () => { settled = true; });
    deliver({ nb: 1, type: 'tx-done', id: oldId, ok: false, why: 'stopped' });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    deliver({ nb: 1, type: 'tx-done', id: nextId, ok: true, lateMs: 0 });
    await expect(next).resolves.toEqual({ lateMs: 0 });
    await driver.disconnect();
  });

  it('disconnect removes the listener and rejects a pending transmission', async () => {
    const { driver, deliver, listeners } = setup();
    const connecting = driver.connect();
    deliver(ack);
    await connecting;
    const done = driver.transmit(new Float32Array(10), 50000, { startAt: 0, audioFreq: 1500 });
    await driver.disconnect();
    await expect(done).rejects.toThrow('disconnected');
    expect(listeners.size).toBe(0);
  });
});

describe('openNbPage', () => {
  afterEach(() => { delete (globalThis as any).window; });

  it('loads the NB page into a new window', () => {
    const fresh: any = { closed: false, focus: vi.fn(), location: { href: 'about:blank' } };
    (globalThis as any).window = { open: vi.fn(() => fresh) };
    expect(openNbPage()).toBe(fresh);
    expect((globalThis as any).window.open).toHaveBeenCalledWith('', 'nb-page');
    expect(fresh.location.href).toBe(NB_PAGE_URL);
    fresh.closed = true;
  });

  it('does not reload an NB page that is already open (after FT8web reloaded)', () => {
    const location = {};
    Object.defineProperty(location, 'href', {
      get() { throw new Error('cross-origin'); },
      set() { throw new Error('must not navigate'); },
    });
    const existing: any = { closed: false, focus: vi.fn(), location };
    (globalThis as any).window = { open: vi.fn(() => existing) };
    expect(openNbPage()).toBe(existing);
    expect(existing.focus).toHaveBeenCalled();
    existing.closed = true;
  });
});
