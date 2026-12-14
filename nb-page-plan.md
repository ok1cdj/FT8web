# NB page bridge (QO-100 with ESP32) — design note

Status: FT8web side implemented on `devel` (Vercel preview), not yet tested on air; `main` only when tested on air.
The NB page side (below) is separate work in the NB repo.

## Goal

FT8 / FT4 on the QO-100 narrowband transponder with the **NB page** of the ESP32-13cm-NB project
(https://ok1cdj.github.io/ESP32-13cm-NB/, repo `~/projekty/ESP32-13cm-NB`, `web/`) as the radio:

- **RX:** the downlink (10489.5–10490.0 MHz) from an LNB into an RTL-SDR, which the NB page drives over WebUSB
  (same LNB has a TCXO or GPS reference: no AFC, only a fixed offset calibrated once on the PSK beacon). Until the RTL-SDR
  part exists, the NB page can feed the audio of its ESP32-S3 / ESP32-C5 receiver (13 cm, or the uplink on the bench).
- **TX:** an ESP32-C3 (or C5) over Web Serial, owned by the NB page. Uplink 2400.000–2400.500 MHz; the page puts the
  transmitter's LO below the transponder and refuses the beacons' slots (`qoRefuse` in `web/iqs.js`).

A serial port and a WebUSB device can be open in one page only, so **the NB page owns both radios** and FT8web talks to
it like to a transceiver: CAT and audio over one `postMessage` channel. FT8web needs **no serial driver for the C3**
(the older `EspC3Driver` idea in the NB repo's `notes/qo100-ft8web-driver.md` is dropped for this setup).

Rejected: tab-audio capture with `getDisplayMedia` (picker every start, desktop only, audio only — may stay as an extra
input source later); a PipeWire virtual cable (desktop only, audio only); `BroadcastChannel` / `SharedWorker` (different
origins).

## Windows and origins

Either side may open the other: the NB page embeds FT8web in an `<iframe allow="autoplay">` (preferred: FT8web stays
visible, see "Background tabs"), or one opens the other with `window.open`. FT8web finds its peer as `window.parent`
(when framed), `window.opener`, or the window it opened itself.

Every received message is checked against an origin allowlist; anything else is ignored.

- FT8web accepts the NB page from: `https://ok1cdj.github.io`, `http://localhost:8080` (NB `tools/web_serve.py`).
- The NB page accepts FT8web from: `https://ft8web.ok1cdj.com`, the `devel` preview origin
  `https://ft-8web-git-devel-ondrej-kolonicnys-projects.vercel.app`, `http://localhost:3000` (`npm run dev`). The NB page transmits on FT8web's command, so no wildcards.

`postMessage(msg, targetOrigin)` always with the peer's exact origin, never `"*"`.

## Protocol v1

Every message is an object `{ nb: 1, type, ... }`. PCM goes as a transferable `ArrayBuffer`
(`postMessage(msg, origin, [msg.pcm.buffer])`).

FT8web → NB page

| type | fields | meaning |
|---|---|---|
| `hello` | `app: "ft8web"`, `ver` | handshake; repeat every 1 s until `hello-ack` (the peer may still be loading) |
| `tune` | `hz` | the dial (USB carrier), Hz. In QO-100 mode the **downlink** dial, e.g. 10489540000; the page tunes RX there and TX to `hz - 8089.5e6` (+ its own calibration). On 13 cm the RF dial. |
| `tx` | `id` (number, increasing), `pcm` Float32Array, `fs` (50000), `startAt` (epoch ms of the first sample), `audioFreq` | one FT8 / FT4 transmission as real audio at the C3's rate; the page makes the USB I/Q and streams it to the C3 |
| `stop` | | abort the transmission now |

NB page → FT8web

| type | fields | meaning |
|---|---|---|
| `hello-ack` | `page: "nb"`, `ver`, `band` (`"qo"`, `"13"`, `"6"`), `rxFs` (12000) | handshake answer |
| `status` | `dialHz`, `band`, `rx` (bool: audio flowing), `tx` (bool: a transmitter connected), `txBusy`, `rxLatencyMs` (air to message, diagnostics) | every 1 s and on change |
| `rx` | `pcm` Float32Array (mono, `rxFs`), `t0` (epoch ms its first sample was on the air, USB / bridge / page delay already removed) | USB audio of the receiver, dial at 0 Hz audio, about every 100 ms |
| `tx-done` | `id` (of the `tx` it answers), `ok`, `why` (when not ok), `lateMs` | the transmission ended (all sent, stopped, or refused: e.g. outside the transponder, on a beacon slot, no callsign set in the page) |
| `error` | `why` | anything else worth showing |

`id` (optional, backward compatible): FT8web numbers each `tx`; the page echoes the `id` in its `tx-done`, so a late
`tx-done` of a superseded transmission (still on air when the next slot's `tx` arrived) is not taken for the new one's.
FT8web ignores a `tx-done` whose `id` differs from the pending `tx`; a `tx-done` without `id` settles whatever is pending.

Timing: FT8web sends `tx` at the slot start with `startAt` = slot start; the page starts the C3 as soon as it can (SSB ON
takes ~0.3 s), drops the samples that are already late and reports `lateMs`. FT8 tolerates the resulting DT.

## Changes in FT8web

1. **`src/CatManager.js`: `NbPageDriver`** (beside `QDXDriver` etc.) and `case 'nb-page'` in the `CatManager` factory.
   - `connect()`: no serial port; find the peer window, `hello` / `hello-ack`, origin check, keep the last `status`.
   - `setFrequency(hz)` → `tune`; `getFrequency()` → last `status.dialHz`.
   - `setTx(true, f)` returns `f`; `setTx(false)` → `stop`.
   - new `transmit(pcm, fs)` → `tx`; returns a Promise resolved by `tx-done` (rejected when `ok` is false, with `why`).
   - an `onRxAudio(cb)` hook for the `rx` messages (used by App, below).
   - `disconnect()` removes the listener.
2. **`src/App.tsx`: CAT mode `nb-page`** — the `catMode` union and its localStorage cast (~l. 362), the `<select>` (~l. 2425,
   label "NB page (ESP32 13 cm / QO-100)"), hide port / baud for it (~l. 2444, 2515). The CAT init effects (~l. 571, 606)
   wait for `serialPort` today: `nb-page` must initialise without one.
3. **RX audio from the page** — in `toggleAudio` (~l. 1284), for `nb-page` no `getUserMedia`: a new **feeder worklet** in
   `src/AudioWorkletBlob.ts` (a ring buffer filled through its `port`, played into the graph) replaces the
   `MediaStreamAudioSourceNode`; the analyser (waterfall) and `capture-processor` (decoding) stay as they are. The context is
   already 12 kHz = `rxFs`. The feeder only feeds the waterfall: decoding takes the `rx` chunks placed by `t0`
   (`src/rxSlots.ts`, sample i at t0 + i / fs) and decodes a slot once its window (13 s FT8, 6 s FT4) has arrived,
   not by the PC clock, so DT is the on-air DT and late audio does not cut the end of a signal.
4. **TX** — in `startTx` (~l. 937): when `catRef.current.transmit` exists, `encodeFT8/FT4(message, { sampleRate: 50000,
   baseFrequency: audioFreq })` and `transmit()` instead of the `AudioBufferSourceNode`; `setIsTransmitting(false)` when it
   settles (log `why` on failure). `stopTx` already calls `setTx(false)`.
5. **Full duplex** (RX 10 GHz, TX 2.4 GHz): do not freeze the waterfall during TX in `nb-page` mode (`drawWaterfall`, ~l. 1151).
   Decoding during TX already runs. **Own echo:** in `worker.onmessage` (~l. 1054) mark decodes whose sender is `myCall` as
   `isEcho`; show them (own SNR / DT through the satellite, greyed) but keep them out of `fsmRef.current.onPeriodDecodeReady`
   (~l. 1108), the QSO log routing and PSKReporter.
6. **Band QO-100** — `BAND_FREQS_FT8` (~l. 137): `{ label: 'QO-100', hz: 10489540000 }` (VFO = downlink dial, so PSKReporter and
   the external stream report the downlink); FT4 dial per the QO-100 bandplan (check). `commitVfoInput` accepts 1–450 MHz only:
   allow up to ~11000 MHz.
7. **Band names** — `getBandFromFreq` exists twice (~l. 276 and ~l. 1481) and both stop at 6 m: 2 m, 70 cm and 23 cm presets
   already exist but log an empty band (a bug today). One shared function with 2m, 70cm, 23cm, 13cm, 3cm.
8. **ADIF / Wavelog** (`src/LogBook.ts`, `src/services/CloudLogService.ts`, the `QSO` type): for QO-100 `PROP_MODE SAT`,
   `SAT_NAME QO-100`, `BAND 13cm` + `FREQ` = uplink, `BAND_RX 3cm` + `FREQ_RX` = downlink.
9. **Docs and tests** — `src/changelog.ts` (What's New), README (CAT modes, QO-100); vitest for `NbPageDriver` (mocked
   window / `postMessage`: handshake, origin rejection, `tx` → `tx-done`) and for the echo filter.

## Background tabs

The decode trigger and the TX start run in a `requestAnimationFrame` loop (~l. 1630), which **stops in a background tab**:
FT8web must stay visible (iframe in the NB page, or its own visible window). The NB page keeps running in the background
(it plays audio, so Chrome does not throttle it).

## Test path

1. Bench, no satellite: NB page with the S3 tuned to 2400.050 (preset), the C3 into a dummy load / attenuator; FT8web in
   `nb-page` mode decodes its own transmission through the crosstalk while transmitting (full duplex, echo marked).
2. 13 cm FT8 between two stations, or listening only, before QO-100.
3. QO-100 after the NB side's spur check on 2400.000 MHz (go / no-go) and with the RTL-SDR downlink.

## NB page side (done in the NB repo, not here)

The bridge (iframe / `window.open`, origin allowlist, the messages above), `rx` from the demodulator's audio resampled to
12 kHz, `tx` → the existing SSB TX path (analytic signal, the C3 at 50 kS/s, `qoRefuse`), and the RTL-SDR receiver with
the beacon offset calibration. Band QO-100 in the TX row is on the NB `main` already (481923b).
