# Web FT8/FT4 Client

**Public App Available Here:** [https://ft8web.ok1cdj.com/](https://ft8web.ok1cdj.com/)

**Report Issues:** [GitHub Issues / Help](https://github.com/ok1cdj/FT8web)  
**Support the Project:** [![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Become%20a%20Supporter-FFDD00?style=flat&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/ok1cdj)

A production-ready Amateur Radio FT8/FT4 client running entirely in the browser using the Web Audio API, an integrated FSM for automated contacts, and the `@e04/ft8ts` DSP library. Installable as a **Progressive Web App (PWA)** — works fully offline after the first load.

## Features
- **Progressive Web App (PWA):** Install directly from the browser on desktop or mobile. All assets are cached on first load so the app runs fully offline — no internet connection required for decoding or transmitting.
- **FT8 & FT4 Modes:** Switch between FT8 (15s T/R cycles) and FT4 (7.5s T/R cycles) with a single button. Band dial frequencies, timing windows, decode triggers, and TX encoding all switch automatically. Mode is persisted across sessions.
- **In-Browser Decoding/Encoding:** Uses a Web Worker to decode FT8/FT4 audio streams in the background without blocking the UI.
- **Automated QSO State Machine:** Incorporates a robust Finite State Machine (FSM) to automatically manage the flow of your digital contacts (CQ, Grid, SNR Report, 73) and handle DX pile-up caller distance priority sorting.
- **Compound / Non-Standard Callsign Support:** Full support for compound and portable callsigns such as `DL/OK1CDJ`, `PJ4/K1ABC`, or `OK1CDJ/P` — calling CQ, answering, and the complete signal-report exchange all work end to end. Uses the FT8 hashed-callsign mechanism: the full call is broadcast where it seeds the hash on receivers (in your `CQ`, or as the first message in full when you answer another station), after which report and grid frames carry the compact `<hash>` so the QSO completes exactly like a standard contact. Learned callsign hashes are persisted across sessions so incoming references resolve immediately.
- **Web Serial & WebUSB CAT Control:** Direct browser-to-radio communication. Uses the native Web Serial API on PC/desktop systems (with filters fully bypassed to let you select any connected hardware serial port) and a custom, optimized `WebUSB` fallback driver with pre-coded host chip filtering on Android (bypassing broken Android serial implementations). Supports low-level control transfers for major USB host chips (Silicon Labs CP210x including CP2105 dual-port, Qinheng CH34x, FTDI, and Prolific PL2303) over USB OTG.
- **Old Yaesu Binary CAT Protocol:** Native support for classic Yaesu transceivers (FT-817, FT-857, FT-897) using the 5-byte binary command set with BCD-encoded frequencies at 4800 baud.
- **CP2105 Dual-Port Support (Android):** On Android, the CP2105 USB-serial bridge exposes two independent UART interfaces. A channel selector lets you choose which port (Enhanced or Standard) is used for CAT, without needing a second device picker.
- **QO-100 with the ESP32 NB page (experimental):** CAT mode **NB page (ESP32 13 cm / QO-100)** works with the NB page of the [ESP32-13cm-NB](https://ok1cdj.github.io/ESP32-13cm-NB/) project as the radio: the page owns the receiver (WebUSB) and the ESP32 transmitter (Web Serial), and FT8web exchanges CAT and audio with it over `postMessage` — no serial port and no microphone on the FT8web side. Full duplex: the waterfall keeps running while transmitting, and your own signal decoded back through the transponder is shown greyed with an **ECHO** badge (own SNR / DT) but never drives the QSO state machine, the log or spotting. A **QO-100** band preset tunes the downlink dial (10489.540 MHz, FT8 and FT4; shown, like frequencies above 450 MHz, only in NB page and Manual mode, since serial CAT protocols cannot encode an 11-digit dial); QSOs are logged as satellite contacts (`PROP_MODE SAT`, `SAT_NAME QO-100`, uplink as `BAND 13cm` / `FREQ`, downlink as `BAND_RX 3cm` / `FREQ_RX`). Not yet tested on air.
- **Microwave Band Names:** QSOs on 2 m, 70 cm, 23 cm, 13 cm, 6 cm and 3 cm are logged with their ADIF band (previously empty above 6 m); older QSOs logged without a band get it filled in from their frequency on startup.
- **"Fake Split" (Rig Split) Transmit Optimization:** Dynamically shifts the transceiver VFO frequency during transmission to keep the modulated audio frequency close to the 1500 Hz filter center. This prevents power roll-off and harmonic splatter near the SSB filter edges (0 Hz and 3000 Hz) while restoring the baseline VFO frequency upon return to RX.
- **Band Activity & Active QSO:** Separated global logs and targeted incoming/outgoing QSO messages for clear visibility.
- **DXCC Entity Lookup & New/Worked Indicators:** Loads the `cty.dat` prefix database on startup and resolves every decoded callsign to its DXCC entity (name, primary prefix, ADIF code, CQ/ITU zones, continent). Handles portable suffixes (`/P`, `/MM`, etc.) and longest-prefix matching. In the Band Activity and Active QSO windows each message shows the entity's primary prefix as a cyan badge and a status badge — **N** (new, never worked on the current band/mode) or **W** (already worked on the current band/mode). The worked set is filtered by current band and mode, recalculated whenever the band or mode changes, and updated in real time after every logged QSO. Old logbook entries without a stored DXCC code are back-filled automatically on startup.
- **Hardware VOX Compatible:** Audio generation uses a hard-start envelope to assure VOX will work natively as an alternative to CAT control.
- **Live Waterfall:** Web Audio API AnalyserNode rendering a high-contrast waterfall focused tightly on the SSB filter bandwidth (0 Hz - 3000 Hz).
- **Audio Output Device Selection:** Choose a specific audio output device for TX (headphones, USB audio, etc.) independently from the system default. Requires Chrome on desktop.
- **Wavelog & Cloudlog API Logging:** Secure, real-time logging to cloud systems (Wavelog / Cloudlog) with a built-in proxy bypass to protect secret API keys, real-time status reporting, manual single-entry sync buttons, and batch sync commands.
- **PSKReporter Spotting:** Optionally upload your decodes to [PSKReporter](https://pskreporter.info/) so your reception reports appear on the reverse-beacon propagation maps. Off by default; enable it in Settings.
- **External Data Stream:** Optionally pushes decodes, rig status, and logged QSOs as JSON over a local WebSocket so companion apps (GridTracker, JTAlert, loggers, propagation tools) can consume FT8web data the same way they consume the WSJT-X UDP protocol. Off by default; one-way; fire-and-forget with auto-reconnect.
- **Mobile Testing & iOS/Android Support:** Built with strict user-interaction requirements for audio contexts to support iOS Safari. Embedded Eruda developer console accessible via `?debug=true` for advanced on-device DSP/CAT protocol debugging.
- **"What's New" Dialog:** A concise release-notes dialog opens automatically once after an update, summarizing the new features and bug fixes in the current build.

## Testing with a Real Radio (Hardware Setup)

To use this application with a real transceiver, follow these steps:

### 1. Audio Connection
- **RX:** Connect your radio's Line Out / Audio Out to your computer/device's Microphone / Line In.
- **TX:** Connect your computer's Headphone / Line Out to your radio's Audio In / ACC port.
- *Note for modern radios (e.g. IC-7300, FT-991A): This is usually handled over a single USB cable presenting as a USB Audio Codec.*

### 2. Transceiver Settings
- **Mode:** USB Data (USB-D) or standard USB with a wide filter (2500 - 3000 Hz).
- **VOX / CAT:** Use Web Serial CAT control if supported for PTT via settings. Alternatively, enable Hardware VOX on your radio and adjust the VOX Gain/Delay so that it triggers reliably when the browser generates tone.
- **AGC:** Set AGC (Automatic Gain Control) to Fast or Off for best decoding performance.
- **DSP/Filters:** Disable Noise Blanker (NB), Noise Reduction (NR), and Notch Filters.

### 3. Application Workflow
1. Load the application and click **"ACTIVATE AUDIO"**.
2. Allow browser permissions to use the microphone/audio input.
3. Open the **Settings** menu to format your Station Configuration, CAT Protocol overrides, and other preferences.
   - *Note on CAT:* Select your port and use "Test CAT" to verify frequency reading. On PC/Mac/Linux, serial port filtering is completely removed so the browser will prompt you with all connected serial adapters. On Android, a target set of filter vendor/product IDs is used inside WebUSB to cleanly list eligible USB devices.
   - *Yaesu Protocol Mode:* Choose **Yaesu** mode for modern Yaesu transceivers (FT-710, FTDX10, FT-991A, FT-891). It uses 38400 baud, forces DTR/RTS signals HIGH for CAT authentication, and maps to standard ASCII commands.
   - *Old Yaesu Protocol Mode:* Choose **Old Yaesu** mode for classic Yaesu transceivers (FT-817, FT-857, FT-897). It uses 5-byte binary commands with BCD-encoded frequencies at 4800 baud.
   - *Elecraft Transceiver Mode:* Choose **Elecraft** mode for Elecraft transceivers (K3, KX3, KX2, etc.). It communicates using ASCII commands at 38400 baud, sets DTR/RTS signals LOW to avoid inadvertent hardware PTT triggers, and supports the same automated split/VFO offset logic as the Kenwood driver.
   - *QDX Digital Transceiver Mode:* Choose **QDX** mode under CAT Protocol settings for a tailored Kenwood-cloned serial control profile matching standard hardware defaults (at 57600 baud rate). *Note on Android:* Due to Android kernel security constraints, Android automatically binds standard CDC ACM USB serial devices to its own system drivers, which prevents WebUSB from claiming the interface (`claimInterface()` failure). Consequently, QDX CAT is disabled in settings when running on Android, though standard desktop web browsers on PC/Mac/Linux support QDX fully.
   - *NB Page Mode (ESP32 13 cm / QO-100):* Choose **NB page** and either embed / open FT8web from the NB page, or click **Open NB page** in Settings (allow popups). FT8web says hello every second until the page answers; only messages from `https://ok1cdj.github.io` and `http://localhost:8080` (the NB repo's `tools/web_serve.py`) are accepted, and FT8web always addresses the page by its exact origin. Connect the page first, then **Start Audio**: the receive audio comes from the page instead of a sound card. Keep FT8web visible — decoding and TX timing pause in a background tab. Each transmission is sent to the page at the slot start as 50 kS/s audio; if the page refuses it (outside the transponder, a beacon slot, no callsign set in the page) the reason is shown in the Active QSO window. Protocol: [`nb-page-plan.md`](nb-page-plan.md).
   - *Automated "Fake Split" (Rig Split):* When CAT is successfully connected in Kenwood, Yaesu, Elecraft, or Icom modes, the system automatically uses a dual-stage asynchronous timing schedule during transmission. It dynamically increments/decrements your VFO frequency by blocks of 500 Hz while adjusting the Web Audio output tone proportionately. This ensures your transmitted audio stays locked within the cleanest center stage of your radio's SSB passband (at around 1500 Hz), preventing harmonic attenuation or clipping on the edges of the waterfall. Upon unkeying, the driver smoothly resets your radio's VFO back to its baseline frequency for reliable reception.
4. Observe the **Input Level (VU)** indicator. Adjust your radio's output or your computer's input volume so the meter sits in the green/yellow zone (avoid clipping in the red).
5. Select the operating mode (**FT8** or **FT4**) using the mode button in the band bar. FT8 decodes appear at :00, :15, :30, and :45 second marks; FT4 decodes appear at :00, :07, :15, :22, :30, :37, :45, and :52 second marks.
6. **CRITICAL:** Ensure your device's system clock is accurate (synchronized via NTP) as FT8/FT4 relies strictly on synchronized UTC time windows.

## Running the Automated Test Suite

The core logic and QSO state machine are covered by a [Vitest](https://vitest.dev/) suite.

```bash
npm test          # run the whole suite once
npm run test:watch  # re-run on change during development
npm run lint      # type-check with tsc --noEmit
```

The suites live alongside the source in `src/**/*.test.ts` and cover:

- **`FT8FSM.test.ts`** — QSO state-machine behaviour (CQ, grid/report exchange, closing sequence, timeouts) including compound-callsign handling.
- **`FT8FSM.combinations.test.ts`** — a matrix of standard × compound callsigns in both roles, driving two FSMs against each other and asserting every transmitted string packs as a real FT8 frame (verified with an encode → decode round-trip through `@e04/ft8ts`).
- **`FT8FSM.realqso.test.ts`** — full QSOs over a simulated real channel where each transmission is encoded and decoded through the receiver's own hash-callbook (which learns callsigns over time), so unresolved `<...>` references surface exactly as they would on the air.
- **`services/pskReporterSpot.test.ts`** — parsing of decodes into reportable PSKReporter spots.

## Wavelog & Cloudlog Integration

Log your FT8/FT4 QSOs automatically with **Wavelog** or **Cloudlog**:
- **Real-time Synchronization:** When configured, every finished QSO from your automated finite state machine (FSM) is pushed automatically.
- **Manual Force-Sync Actions:** If you did not have internet during the QSO, or if the initial API connection failed, you can retry at any time:
  - **Batch Sync:** In the Logbook Viewer section, select **Sync All** to queue all outstanding logs.
  - **Single Sync:** Click the dedicated cloud-upload icon next to any specific QSO row in the log list to manually upload the selected record.
- **Detailed Console Debugging:** To help troubleshoot failed submissions, the client includes explicit debug telemetry. Open the browser developer tools console to inspect exact payloads, ADIF format strings, HTTP status codes, and server return messages.
- **Secure Server Proxy (`/api/log-proxy`):** To avoid revealing your confidential read/write API Keys in the browser or getting blocked by browser Cross-Origin Resource Sharing (CORS) limits, all requests are securely proxied on the server.

### Setup Instructions
1. Open the **Station Configuration** (Settings gear icon).
2. Set **Wavelog Cloud Sync** to **Enabled**.
3. Input your **Wavelog Instance URL** (e.g. `https://log.example.com` or `https://log.sv0syh.eu`).
4. Enter your **Wavelog API Key** (`wl...` or your standard API key).
5. Enter your **Station Profile ID** (the corresponding numeric location profile).
6. Save and successfully log your contacts!

## External Data Stream

FT8web can push a real-time JSON event stream over a local WebSocket, making it a drop-in data source for the same ecosystem tools that work with WSJT-X today — GridTracker, JTAlert, QSO Predictor, logging programs, and anything else that understands the WSJT-X UDP protocol (via the included bridge).

### How it works

- FT8web acts as the **WebSocket client** and connects to an endpoint you run locally (e.g. `ws://localhost:2442`).
- Three event types are emitted: `decode` (one message per decode period), `status` (whenever rig or operator state changes), and `qso_logged` (on every completed QSO).
- The stream is **strictly one-way** — nothing sent back by the consumer is acted upon.
- Connection is **off by default**; enable it in Settings → External Data Stream.

### Setup

1. Open **Settings** and scroll to **External Data Stream**.
2. Toggle the switch to **Enabled**.
3. Set the **WebSocket URL** to the address your consumer is listening on (default `ws://localhost:2442`). The URL must point to `localhost` or `127.0.0.1`.
4. The status indicator turns green once the connection is established.

### Python UDP bridge (WSJT-X ecosystem compatibility)

For tools that speak the **WSJT-X binary UDP protocol** (GridTracker, JTAlert, etc.) without any modification, a reference bridge is included at [`examples/udp-bridge/ft8web_udp_bridge.py`](examples/udp-bridge/ft8web_udp_bridge.py). It accepts the FT8web JSON stream on a local WebSocket and re-emits WSJT-X-format UDP datagrams (Heartbeat, Status, Decode, QSO Logged).

```bash
pip install websockets
python3 examples/udp-bridge/ft8web_udp_bridge.py          # WS :2442 → UDP 127.0.0.1:2237
python3 examples/udp-bridge/ft8web_udp_bridge.py --udp-port 2238  # custom UDP target
```

Then enable the External Data Stream in FT8web Settings with URL `ws://localhost:2442`. Your existing WSJT-X companion tools will see FT8web as if it were WSJT-X.

### JSON schema reference

Full field-by-field documentation of all three message types is in
[`docs/external-stream-schema.md`](docs/external-stream-schema.md).

## Architecture
- **Frontend:** React 19 + Vite + Tailwind CSS v4
- **Hardware Integration Layer:** Custom `UniversalSerialPort` acting as an abstraction over native Web Serial API capability and direct Android `WebUSB` control transfers, facilitating Android USB-OTG connectivity for amateur radio transceivers.
- **DSP Engine:** `@e04/ft8ts` (Running in a dedicated Web Worker `ft8-worker.ts`)
- **Audio Pipeline:** `AudioWorkletNode` (`AudioWorkletBlob.ts`) for raw sample accumulation (avoiding main thread drops); in NB page mode a feeder worklet plays the audio received from the page into the same graph.

## Tested Radios

| Radio | PC | Android |
| :--- | :---: | :---: |
| **IC-705** | ✅ | ✅ |
| **IC-7300** | ✅ | ✅ |
| **IC-7600** | ✅ | Not Tested |
| **Yaesu FTX-1** | ✅ | ✅ |
| **Yaesu FT-817** | In Progress | In Progress |
| **Flex 6400** | ✅ | N/A |
| **Flex 8400** | ✅ | N/A |
| **Xiegu X6200** | ✅ | Not Tested |

### Hardware Testing Feedback
We have implemented and support serial CAT and PTT protocols for **Kenwood**, **Yaesu** (modern ASCII: FT-710, FTDX10, FT-991A, FT-891), **Old Yaesu binary** (FT-817, FT-857, FT-897), **Elecraft**, **Icom**, and **QDX** transceivers, but some of these configurations are currently **untested in real-world environments**.

If you have success operating this web application with your radio model, or if you encounter any protocol mismatches, **please report your results by opening an issue on GitHub!**

## ⚖️ License & Attributions

This project is open-source and licensed under the **GNU General Public License v3 (GPL v3)**.

### Acknowledgments
* **FT8/FT4 Protocols:** FT8 and FT4 are digital amateur radio modes designed for weak-signal communication, originally developed by **Joe Taylor (K1JT)** and **Steve Franke (K9AN)** as part of the WSJT-X suite.
* **DSP Implementation:** This application utilizes the pure TypeScript DSP library `@e04/ft8ts`.

### WSJT-X Copyright Notice

The algorithms, source code, look-and-feel of WSJT-X and related programs, and protocol specifications for the modes FSK441, FST4, FST4W, FT4, FT8, JT4, JT6M, JT9, JT44, JT65, JTMS, Q65, QRA64, ISCAT, and MSK144 are Copyright © 2001-2026 by one or more of the following authors: Joseph Taylor, K1JT; Bill Somerville, G4WJS; Steven Franke, K9AN; Nico Palermo, IV3NWV; Uwe Risse, DG2YCB; Brian Moran, N9ADG; John Nelson, G4KLA; Charles Suckling, DL3WDG; Roger Rehr, W3SZ; Greg Beam, KI7MT; Michael Black, W9MDB; Edson Pereira, PY2SDR; Philip Karn, KA9Q; and other members of the WSJT Development Group.
