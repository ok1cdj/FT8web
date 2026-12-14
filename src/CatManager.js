/**
 * Helper: Convert integer frequency to 5-byte Little-Endian BCD array
 * e.g. 14074000 -> [0x00, 0x40, 0x07, 0x14, 0x00]
 */
function freqToBCD(freq) {
  let s = freq.toString().padStart(10, '0');
  let bcd = new Uint8Array(5);
  // Icom uses little-endian ordering for frequency bytes
  bcd[0] = parseInt(s.substring(8, 10), 16);
  bcd[1] = parseInt(s.substring(6, 8), 16);
  bcd[2] = parseInt(s.substring(4, 6), 16);
  bcd[3] = parseInt(s.substring(2, 4), 16);
  bcd[4] = parseInt(s.substring(0, 2), 16);
  return bcd;
}

/**
 * Helper: Convert 5-byte Little-Endian BCD array to integer frequency
 */
function bcdToFreq(bcd) {
  let freq = 0;
  let multiplier = 1;
  for (let i = 0; i < 5; i++) {
    let lower = bcd[i] & 0x0F;
    let upper = (bcd[i] >> 4) & 0x0F;
    freq += (lower * multiplier);
    multiplier *= 10;
    freq += (upper * multiplier);
    multiplier *= 10;
  }
  return freq;
}

// ---------------------------------------------------------
// Variant A: Manual (No CAT / Fallback)
// ---------------------------------------------------------
class ManualDriver {
  async connect(port) {
    // No-op for manual fallback
    return Promise.resolve();
  }
  async setFrequency(freqHz) {
    // Safely resolve immediately
    return Promise.resolve();
  }
  async setTx(isTxActive, userAudioFreq = 1500) {
    // Safely resolve immediately and return optimized audio frequency
    return Promise.resolve(isTxActive ? userAudioFreq : null);
  }
  async getFrequency() {
    // Doesn't interact with hardware
    return Promise.resolve(0);
  }
  async disconnect() {
    return Promise.resolve();
  }
}

// ---------------------------------------------------------
// Variant B: Kenwood (ASCII Protocol)
// ---------------------------------------------------------
class KenwoodDriver {
  constructor(baudRate = 57600) {
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
    this.pendingFreqResolvers = [];
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.isActive = false;
    this.rxFrequency = 14074000; // Baseline frequency default
    this.vfoOffset = 0; // Current active offset
  }

  async connect(port) {
    if (!port) {
      throw new Error("No serial port provided for Kenwood connection");
    }
    this.port = port;
    if (!this.port.readable) {
        try {
            // Kenwood preferred baud rates are typically 38400 or 57600
            await this.port.open({ baudRate: this.baudRate });
        } catch (e) {
            console.error("Kenwood Port open error: ", e);
            throw new Error(`Failed to open Kenwood CAT port (${e.message || e})`);
        }
    }
    
    if (!this.port.readable || !this.port.writable) {
        throw new Error("Kenwood serial port opened but readable/writable streams are unavailable. Ensure another app is not using this port.");
    }
    
    try {
        if (this.port && typeof this.port.setSignals === 'function') {
            await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
            console.log("[CatManager] Forced Kenwood RTS & DTR OFF on connect");
        }
    } catch (sigErr) {
        console.warn("[CatManager] Failed to set signals on connect:", sigErr);
    }
    
    // Use raw binary streams with clean on-the-fly text decoders to avoid pipeTo locking issues
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    
    // Start continuous read loop
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          const text = this.decoder.decode(value);
          this.buffer += text;
          let semiIndex;
          // Commands are semicolon terminated
          while ((semiIndex = this.buffer.indexOf(';')) !== -1) {
            const msg = this.buffer.substring(0, semiIndex + 1); // include ';' in case we want it
            this.buffer = this.buffer.substring(semiIndex + 1);
            this.handleMessage(msg);
          }
        }
      }
    } catch (e) {
      if (this.isActive) {
        console.error("Kenwood Read Loop Error:", e);
      }
    }
  }

  handleMessage(msg) {
    // e.g., FA00014074000;
    if (msg.startsWith("FA") && msg.length >= 13) {
      const freqStr = msg.substring(2, 13);
      const freq = parseInt(freqStr, 10);
      if (!this.vfoOffset || this.vfoOffset === 0) {
        this.rxFrequency = freq;
      }
      if (this.pendingFreqResolvers.length > 0) {
        const resolve = this.pendingFreqResolvers.shift();
        resolve(freq);
      }
    }
  }

  async setFrequency(freqHz) {
    this.rxFrequency = freqHz; // Store the baseline RX frequency
    if (!this.writer) return;
    // FA needs 11 digits padded with leading zeros
    const freqStr = freqHz.toString().padStart(11, '0');
    await this.writer.write(this.encoder.encode(`FA${freqStr};`));
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (!this.writer) return isTxActive ? userAudioFreq : null;
    
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    if (isTxActive) {
      // 1. Calculate vfoOffset and txAudioFreq
      const vfoOffset = Math.round((userAudioFreq - 1500) / 500) * 500;
      const txAudioFreq = userAudioFreq - vfoOffset;
      const txVfoFreq = this.rxFrequency + vfoOffset;

      // 2. Store offset state
      this.vfoOffset = vfoOffset;

      // 3. Command radio to retune VFO if offset is not 0
      if (this.vfoOffset !== 0) {
        const freqStr = txVfoFreq.toString().padStart(11, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 4. Minor hardware settling delay
      await sleep(50);

      // 5. Send PTT command to start transmitting
      await this.writer.write(this.encoder.encode('TX;'));

      // 6. Return recalculated audio frequency
      return txAudioFreq;
    } else {
      // 1. Immediately stop transmitting
      await this.writer.write(this.encoder.encode('RX;'));

      // 2. If vfoOffset was not 0, delay and retune back
      if (this.vfoOffset !== 0) {
        await sleep(50);
        const freqStr = this.rxFrequency.toString().padStart(11, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 3. Reset offset state
      this.vfoOffset = 0;

      return null;
    }
  }

  async getFrequency() {
    if (!this.writer) {
      return Promise.reject(new Error("Kenwood port is not connected"));
    }
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      try {
        await this.writer.write(this.encoder.encode('FA;'));
      } catch (writeErr) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(writeErr);
        return;
      }
      // Time-out if radio disconnected or unresponsive
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading Kenwood frequency"));
        }
      }, 1500);
    });
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("Kenwood release lock error (reader):", e);
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch (e) {
      console.warn("Kenwood release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) {
        await this.port.close().catch(() => {});
      }
    } catch (e) {
      console.warn("Kenwood port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
  }
}

// ---------------------------------------------------------
// Variant B.2: Yaesu (ASCII Protocol)
// ---------------------------------------------------------
class YaesuDriver {
  constructor(baudRate = 38400) {
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
    this.pendingFreqResolvers = [];
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.isActive = false;
    this.rxFrequency = 14074000; // Baseline frequency default
    this.vfoOffset = 0; // Current active offset
  }

  async connect(port) {
    if (!port) {
      throw new Error("No serial port provided for Yaesu connection");
    }
    this.port = port;
    if (!this.port.readable) {
        try {
            await this.port.open({ baudRate: this.baudRate });
        } catch (e) {
            console.error("Yaesu Port open error: ", e);
            throw new Error(`Failed to open Yaesu CAT port (${e.message || e})`);
        }
    }
    
    if (!this.port.readable || !this.port.writable) {
        throw new Error("Yaesu serial port opened but readable/writable streams are unavailable. Ensure another app is not using this port.");
    }
    
    try {
        if (this.port && typeof this.port.setSignals === 'function') {
            await this.port.setSignals({ dataTerminalReady: true, requestToSend: true });
            console.log("[CatManager] DTR & RTS driven HIGH on connect for Yaesu");
        }
    } catch (sigErr) {
        console.warn("[CatManager] Failed to set signals on connect:", sigErr);
    }
    
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    
    // Start continuous read loop
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          const text = this.decoder.decode(value);
          this.buffer += text;
          let semiIndex;
          // Commands are semicolon terminated
          while ((semiIndex = this.buffer.indexOf(';')) !== -1) {
            const msg = this.buffer.substring(0, semiIndex + 1); // include ';'
            this.buffer = this.buffer.substring(semiIndex + 1);
            this.handleMessage(msg);
          }
        }
      }
    } catch (e) {
      if (this.isActive) {
        console.error("Yaesu Read Loop Error:", e);
      }
    }
  }

  handleMessage(msg) {
    // e.g., FA014074000;
    if (msg.startsWith("FA") && msg.length >= 11) {
      const freqStr = msg.substring(2, 11);
      const freq = parseInt(freqStr, 10);
      if (!this.vfoOffset || this.vfoOffset === 0) {
        this.rxFrequency = freq;
      }
      if (this.pendingFreqResolvers.length > 0) {
        const resolve = this.pendingFreqResolvers.shift();
        resolve(freq);
      }
    }
  }

  async setFrequency(freqHz) {
    this.rxFrequency = freqHz; // Store the baseline RX frequency
    if (!this.writer) return;
    // FA needs 9 digits padded with leading zeros
    const freqStr = freqHz.toString().padStart(9, '0');
    await this.writer.write(this.encoder.encode(`FA${freqStr};`));
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (!this.writer) return isTxActive ? userAudioFreq : null;
    
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    if (isTxActive) {
      // 1. Calculate vfoOffset and txAudioFreq
      const vfoOffset = Math.round((userAudioFreq - 1500) / 500) * 500;
      const txAudioFreq = userAudioFreq - vfoOffset;
      const txVfoFreq = this.rxFrequency + vfoOffset;

      // 2. Store offset state
      this.vfoOffset = vfoOffset;

      // 3. Command radio to retune VFO if offset is not 0
      if (this.vfoOffset !== 0) {
        const freqStr = txVfoFreq.toString().padStart(9, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 4. Minor hardware settling delay
      await sleep(50);

      // 5. Send PTT command to start transmitting (TX1;)
      await this.writer.write(this.encoder.encode('TX1;'));

      // 6. Return recalculated audio frequency
      return txAudioFreq;
    } else {
      // 1. Immediately stop transmitting (TX0;)
      await this.writer.write(this.encoder.encode('TX0;'));

      // 2. If vfoOffset was not 0, delay and retune back
      if (this.vfoOffset !== 0) {
        await sleep(50);
        const freqStr = this.rxFrequency.toString().padStart(9, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 3. Reset offset state
      this.vfoOffset = 0;

      return null;
    }
  }

  async getFrequency() {
    if (!this.writer) {
      return Promise.reject(new Error("Yaesu port is not connected"));
    }
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      try {
        await this.writer.write(this.encoder.encode('FA;'));
      } catch (writeErr) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(writeErr);
        return;
      }
      // Time-out if radio disconnected or unresponsive
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading Yaesu frequency"));
        }
      }, 1500);
    });
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("Yaesu release lock error (reader):", e);
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch (e) {
      console.warn("Yaesu release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) {
        await this.port.close().catch(() => {});
      }
    } catch (e) {
      console.warn("Yaesu port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
  }
}

// ---------------------------------------------------------
// Variant B.3: Old Yaesu (Binary Protocol, FT-817/857/897)
// ---------------------------------------------------------
// Commands are 5 bytes: [P1, P2, P3, P4, OPCODE]
// Frequency is encoded as big-endian BCD in 10 Hz resolution.
// Default baud rate is 4800 — too slow for fake-split VFO shifts,
// so PTT-only CAT is used and audio stays at the user-selected offset.
class OldYaesuDriver {
  constructor(baudRate = 4800) {
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.rxBuffer = [];
    this.pendingFreqResolvers = [];
    this.isActive = false;
    this.rxFrequency = 14074000;
  }

  async connect(port) {
    if (!port) throw new Error("No serial port provided for Old Yaesu connection");
    this.port = port;
    if (!this.port.readable) {
      try {
        await this.port.open({ baudRate: this.baudRate });
      } catch (e) {
        throw new Error(`Failed to open Old Yaesu CAT port (${e.message || e})`);
      }
    }
    if (!this.port.readable || !this.port.writable) {
      throw new Error("Old Yaesu serial port opened but streams are unavailable.");
    }
    try {
      if (typeof this.port.setSignals === 'function') {
        await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
      }
    } catch (e) {
      console.warn("[CatManager] Old Yaesu: failed to set signals:", e);
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          for (let i = 0; i < value.length; i++) this.rxBuffer.push(value[i]);
          this.processBuffer();
        }
      }
    } catch (e) {
      if (this.isActive) console.error("Old Yaesu Read Loop Error:", e);
    }
  }

  processBuffer() {
    if (this.pendingFreqResolvers.length > 0 && this.rxBuffer.length >= 5) {
      // Bytes 0-3: big-endian BCD frequency (10 Hz resolution). Byte 4: mode (ignored).
      const frame = this.rxBuffer.splice(0, 5);
      const freq = this._bcdBytesToHz(frame);
      if (freq > 0) this.rxFrequency = freq;
      const resolve = this.pendingFreqResolvers.shift();
      resolve(freq);
    } else if (this.pendingFreqResolvers.length === 0) {
      // Drain single-byte ACKs from PTT / set-frequency responses.
      this.rxBuffer = [];
    }
  }

  // 4 big-endian BCD bytes → Hz  (byte 4 is mode, ignored)
  _bcdBytesToHz(bytes) {
    let s = '';
    for (let i = 0; i < 4; i++) {
      s += ((bytes[i] >> 4) & 0x0F).toString();
      s += (bytes[i] & 0x0F).toString();
    }
    return parseInt(s, 10) * 10;
  }

  // Hz → 4 big-endian BCD bytes (10 Hz resolution)
  _hzToBcdBytes(freqHz) {
    const s = Math.round(freqHz / 10).toString().padStart(8, '0');
    // Treat each pair of decimal digits as a hex byte — this packs them as BCD.
    return [
      parseInt(s.substring(0, 2), 16),
      parseInt(s.substring(2, 4), 16),
      parseInt(s.substring(4, 6), 16),
      parseInt(s.substring(6, 8), 16),
    ];
  }

  async _sendCmd(p1, p2, p3, p4, opcode) {
    if (!this.writer) return;
    await this.writer.write(new Uint8Array([p1, p2, p3, p4, opcode]));
  }

  async getFrequency() {
    if (!this.writer) return Promise.reject(new Error("Old Yaesu port is not connected"));
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      try {
        await this._sendCmd(0x00, 0x00, 0x00, 0x00, 0x03); // READ_FREQ
      } catch (e) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(e);
        return;
      }
      // 4800 baud needs a longer timeout than faster drivers
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading Old Yaesu frequency"));
        }
      }, 3000);
    });
  }

  async setFrequency(freqHz) {
    this.rxFrequency = freqHz;
    const [f1, f2, f3, f4] = this._hzToBcdBytes(freqHz);
    await this._sendCmd(f1, f2, f3, f4, 0x01); // SET_FREQ
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (isTxActive) {
      await this._sendCmd(0x00, 0x00, 0x00, 0x00, 0x08); // PTT ON
      return userAudioFreq;
    } else {
      await this._sendCmd(0x00, 0x00, 0x00, 0x00, 0x88); // PTT OFF
      return null;
    }
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("Old Yaesu release lock error (reader):", e);
    }
    try {
      if (this.writer) this.writer.releaseLock();
    } catch (e) {
      console.warn("Old Yaesu release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) await this.port.close().catch(() => {});
    } catch (e) {
      console.warn("Old Yaesu port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.rxBuffer = [];
  }
}

// ---------------------------------------------------------
// Variant C: Icom (CI-V Binary Protocol)
// ---------------------------------------------------------
class IcomDriver {
  constructor(targetAddress = 0x94, baudRate = 115200) {
    this.targetAddress = targetAddress; // IC-7300 default is 0x94, IC-705 is 0xA4
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = [];
    this.lastTransmittedBytes = [];
    this.pendingFreqResolvers = [];
    this.isActive = false;
    this.rxFrequency = 14074000; // Baseline frequency default
    this.vfoOffset = 0; // Current active offset
  }

  async connect(port) {
    if (!port) {
      throw new Error("No serial port provided for Icom connection");
    }
    this.port = port;
    if (!this.port.readable) {
        try {
            await this.port.open({ baudRate: this.baudRate }); // Standard modern Icom rate
        } catch (e) {
            console.error("Icom Port open error:", e);
            throw new Error(`Failed to open Icom CAT port (${e.message || e})`);
        }
    }
    
    if (!this.port.readable || !this.port.writable) {
        throw new Error("Icom serial port opened but readable/writable streams are unavailable. Ensure another app is not using this port.");
    }
    
    try {
        if (this.port && typeof this.port.setSignals === 'function') {
            await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
            console.log("[CatManager] Forced Icom RTS & DTR OFF on connect");
        }
    } catch (sigErr) {
        console.warn("[CatManager] Failed to set signals on connect:", sigErr);
    }
    
    // ICOM relies purely on raw binary bytes (Uint8Array)
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          // Push received bytes to rolling buffer
          for (let i = 0; i < value.length; i++) {
            this.buffer.push(value[i]);
          }
          this.processBuffer();
        }
      }
    } catch (e) {
      if (this.isActive) {
        console.error("Icom Read Loop Error:", e);
      }
    }
  }

  processBuffer() {
    // Minimal CI-V message is 5 bytes: [FE, FE, target, source, FD]
    while (this.buffer.length >= 5) {
      // 1. Locate Preamble 0xFE 0xFE
      let startIdx = -1;
      for (let i = 0; i < this.buffer.length - 1; i++) {
        if (this.buffer[i] === 0xFE && this.buffer[i+1] === 0xFE) {
          startIdx = i;
          break;
        }
      }
      
      if (startIdx === -1) {
        // No valid preamble starting sequence, dump buffer
        this.buffer = [];
        return;
      }
      
      // Trim prefix garbage
      if (startIdx > 0) {
        this.buffer = this.buffer.slice(startIdx);
      }

      // 2. Locate Terminator 0xFD
      let endIdx = this.buffer.indexOf(0xFD);
      if (endIdx === -1) {
        // Incomplete frame, wait for consecutive reads
        return;
      }
      
      // Extract the isolated complete frame
      const frame = this.buffer.slice(0, endIdx + 1);
      this.buffer = this.buffer.slice(endIdx + 1); // Shift queue
      
      this.handleFrame(frame);
    }
  }

  handleFrame(frame) {
    // CI-V Edge Case: Echo Cancellation
    // Icom USB serial effectively loops back the bytes the host just wrote.
    if (this.lastTransmittedBytes.length > 0) {
      let isEcho = true;
      if (frame.length === this.lastTransmittedBytes.length) {
        for (let i = 0; i < frame.length; i++) {
          if (frame[i] !== this.lastTransmittedBytes[i]) {
            isEcho = false;
            break;
          }
        }
        if (isEcho) {
          // Perfectly matches what we just sent. Erase lock and discard.
          this.lastTransmittedBytes = [];
          return;
        }
      }
    }

    // CI-V Frame Structure: [0xFE, 0xFE, Target, Source, Command, [SubCommand / Data], 0xFD]
    if (frame.length < 6) return; 
    
    const sender = frame[3]; // The radio answering us
    const cmd = frame[4];
    
    // Command 0x03 read freq responses echo as cmd 0x03 with payload.
    // Length must be at least 11: FE FE [target] [source] 03 [5 bytes freq] FD
    if (cmd === 0x03 && frame.length >= 10) {
        const bcdData = frame.slice(5, 10);
        const freq = bcdToFreq(bcdData);
        if (!this.vfoOffset || this.vfoOffset === 0) {
          this.rxFrequency = freq;
        }
        if (this.pendingFreqResolvers.length > 0) {
          const resolve = this.pendingFreqResolvers.shift();
          resolve(freq);
        }
    }
  }

  async sendFrame(cmd, subCmd, dataBytes = []) {
    if (!this.writer) return;
    // 0xE0 represents the "Controller" (PC) address commonly used
    let packet = [0xFE, 0xFE, this.targetAddress, 0xE0, cmd];
    if (subCmd !== null && subCmd !== undefined) {
      packet.push(subCmd);
    }
    packet.push(...dataBytes);
    packet.push(0xFD);
    
    const uint8Payload = new Uint8Array(packet);
    
    // Snap a copy of what we transmitted to filter out the echo on RX bus.
    this.lastTransmittedBytes = Array.from(uint8Payload);
    
    await this.writer.write(uint8Payload);
  }

  async setFrequency(freqHz) {
    this.rxFrequency = freqHz; // Save baseline
    const bcd = freqToBCD(freqHz);
    // Command 0x05: Set frequency. No sub-command.
    await this.sendFrame(0x05, null, bcd);
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (!this.writer) return isTxActive ? userAudioFreq : null;

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    if (isTxActive) {
      // 1. Calculate vfoOffset and txAudioFreq
      const vfoOffset = Math.round((userAudioFreq - 1500) / 500) * 500;
      const txAudioFreq = userAudioFreq - vfoOffset;
      const txVfoFreq = this.rxFrequency + vfoOffset;

      // 2. Store offset
      this.vfoOffset = vfoOffset;

      // 3. Command the radio to retune VFO
      if (this.vfoOffset !== 0) {
        const bcd = freqToBCD(txVfoFreq);
        await this.sendFrame(0x05, null, bcd);
      }

      // 4. Hardware settling delay
      await sleep(50);

      // 5. Send PTT command to start transmitting
      await this.sendFrame(0x1C, 0x00, [0x01]);

      // 6. Return recalculated audio frequency
      return txAudioFreq;
    } else {
      // 1. Immediately stop transmitting (unkey radio)
      await this.sendFrame(0x1C, 0x00, [0x00]);

      // 2. If vfoOffset was not 0, delay and retune back
      if (this.vfoOffset !== 0) {
        await sleep(50);
        const bcd = freqToBCD(this.rxFrequency);
        await this.sendFrame(0x05, null, bcd);
      }

      // 3. Reset state
      this.vfoOffset = 0;

      return null;
    }
  }

  async getFrequency() {
    if (!this.writer) {
      return Promise.reject(new Error("Icom port is not connected"));
    }
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      
      try {
        // Command 0x03: Request operating frequency
        await this.sendFrame(0x03, null, []);
      } catch (writeErr) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(writeErr);
        return;
      }
      
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading Icom CI-V frequency"));
        }
      }, 1500);
    });
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("Icom release lock error (reader):", e);
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch (e) {
      console.warn("Icom release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) {
        await this.port.close().catch(() => {});
      }
    } catch (e) {
      console.warn("Icom port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = [];
  }
}

// ---------------------------------------------------------
// Variant D: QDX (Kenwood Clone for now)
// ---------------------------------------------------------
class QDXDriver {
  constructor(baudRate = 57600) {
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
    this.pendingFreqResolvers = [];
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.isActive = false;
  }

  async connect(port) {
    if (!port) {
      throw new Error("No serial port provided for QDX connection");
    }
    this.port = port;
    if (!this.port.readable) {
        try {
            await this.port.open({ baudRate: this.baudRate });
        } catch (e) {
            console.error("QDX Port open error: ", e);
            throw new Error(`Failed to open QDX CAT port (${e.message || e})`);
        }
    }
    
    if (!this.port.readable || !this.port.writable) {
        throw new Error("QDX serial port opened but readable/writable streams are unavailable. Ensure another app is not using this port.");
    }
    
    try {
        if (this.port && typeof this.port.setSignals === 'function') {
            await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
            console.log("[CatManager] Forced QDX RTS & DTR OFF on connect");
        }
    } catch (sigErr) {
        console.warn("[CatManager] Failed to set signals on connect:", sigErr);
    }
    
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          const text = this.decoder.decode(value);
          this.buffer += text;
          let semiIndex;
          while ((semiIndex = this.buffer.indexOf(';')) !== -1) {
            const msg = this.buffer.substring(0, semiIndex + 1);
            this.buffer = this.buffer.substring(semiIndex + 1);
            this.handleMessage(msg);
          }
        }
      }
    } catch (e) {
      if (this.isActive) {
        console.error("QDX Read Loop Error:", e);
      }
    }
  }

  handleMessage(msg) {
    if (msg.startsWith("FA") && msg.length >= 13) {
      const freqStr = msg.substring(2, 13);
      const freq = parseInt(freqStr, 10);
      if (this.pendingFreqResolvers.length > 0) {
        const resolve = this.pendingFreqResolvers.shift();
        resolve(freq);
      }
    }
  }

  async setFrequency(freqHz) {
    if (!this.writer) return;
    const freqStr = freqHz.toString().padStart(11, '0');
    await this.writer.write(this.encoder.encode(`FA${freqStr};`));
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (!this.writer) return isTxActive ? userAudioFreq : null;
    if (isTxActive) {
      await this.writer.write(this.encoder.encode('TX;'));
      return userAudioFreq;
    } else {
      await this.writer.write(this.encoder.encode('RX;'));
      return null;
    }
  }

  async getFrequency() {
    if (!this.writer) {
      return Promise.reject(new Error("QDX port is not connected"));
    }
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      try {
        await this.writer.write(this.encoder.encode('FA;'));
      } catch (writeErr) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(writeErr);
        return;
      }
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading QDX frequency"));
        }
      }, 1500);
    });
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("QDX release lock error (reader):", e);
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch (e) {
      console.warn("QDX release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) {
        await this.port.close().catch(() => {});
      }
    } catch (e) {
      console.warn("QDX port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
  }
}

// ---------------------------------------------------------
// Variant D.2: Elecraft (ASCII Protocol)
// ---------------------------------------------------------
class ElecraftDriver {
  constructor(baudRate = 38400) {
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
    this.pendingFreqResolvers = [];
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.isActive = false;
    this.rxFrequency = 14074000; // Baseline frequency default
    this.vfoOffset = 0; // Current active offset
  }

  async connect(port) {
    if (!port) {
      throw new Error("No serial port provided for Elecraft connection");
    }
    this.port = port;
    if (!this.port.readable) {
        try {
            await this.port.open({ baudRate: this.baudRate });
        } catch (e) {
            console.error("Elecraft Port open error: ", e);
            throw new Error(`Failed to open Elecraft CAT port (${e.message || e})`);
        }
    }
    
    if (!this.port.readable || !this.port.writable) {
        throw new Error("Elecraft serial port opened but readable/writable streams are unavailable. Ensure another app is not using this port.");
    }
    
    try {
        if (this.port && typeof this.port.setSignals === 'function') {
            await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
            console.log("[CatManager] Forced Elecraft RTS & DTR OFF on connect");
        }
    } catch (sigErr) {
        console.warn("[CatManager] Failed to set signals on connect:", sigErr);
    }
    
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.isActive = true;
    
    // Start continuous read loop
    this.readLoop();
  }

  async readLoop() {
    try {
      while (this.isActive) {
        const { value, done } = await this.reader.read();
        if (done || !this.isActive) break;
        if (value) {
          const text = this.decoder.decode(value);
          this.buffer += text;
          let semiIndex;
          // Commands are semicolon terminated
          while ((semiIndex = this.buffer.indexOf(';')) !== -1) {
            const msg = this.buffer.substring(0, semiIndex + 1); // include ';'
            this.buffer = this.buffer.substring(semiIndex + 1);
            this.handleMessage(msg);
          }
        }
      }
    } catch (e) {
      if (this.isActive) {
        console.error("Elecraft Read Loop Error:", e);
      }
    }
  }

  handleMessage(msg) {
    // e.g., FA00014074000;
    if (msg.startsWith("FA") && msg.length >= 13) {
      const freqStr = msg.substring(2, 13);
      const freq = parseInt(freqStr, 10);
      if (!this.vfoOffset || this.vfoOffset === 0) {
        this.rxFrequency = freq;
      }
      if (this.pendingFreqResolvers.length > 0) {
        const resolve = this.pendingFreqResolvers.shift();
        resolve(freq);
      }
    }
  }

  async setFrequency(freqHz) {
    this.rxFrequency = freqHz; // Store the baseline RX frequency
    if (!this.writer) return;
    // FA needs 11 digits padded with leading zeros
    const freqStr = freqHz.toString().padStart(11, '0');
    await this.writer.write(this.encoder.encode(`FA${freqStr};`));
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (!this.writer) return isTxActive ? userAudioFreq : null;
    
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

    if (isTxActive) {
      // 1. Calculate vfoOffset and txAudioFreq
      const vfoOffset = Math.round((userAudioFreq - 1500) / 500) * 500;
      const txAudioFreq = userAudioFreq - vfoOffset;
      const txVfoFreq = this.rxFrequency + vfoOffset;

      // 2. Store offset state
      this.vfoOffset = vfoOffset;

      // 3. Command radio to retune VFO if offset is not 0
      if (this.vfoOffset !== 0) {
        const freqStr = txVfoFreq.toString().padStart(11, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 4. Minor hardware settling delay
      await sleep(50);

      // 5. Send PTT command to start transmitting
      await this.writer.write(this.encoder.encode('TX;'));

      // 6. Return recalculated audio frequency
      return txAudioFreq;
    } else {
      // 1. Immediately stop transmitting
      await this.writer.write(this.encoder.encode('RX;'));

      // 2. If vfoOffset was not 0, delay and retune back
      if (this.vfoOffset !== 0) {
        await sleep(50);
        const freqStr = this.rxFrequency.toString().padStart(11, '0');
        await this.writer.write(this.encoder.encode(`FA${freqStr};`));
      }

      // 3. Reset offset state
      this.vfoOffset = 0;

      return null;
    }
  }

  async getFrequency() {
    if (!this.writer) {
      return Promise.reject(new Error("Elecraft port is not connected"));
    }
    return new Promise(async (resolve, reject) => {
      this.pendingFreqResolvers.push(resolve);
      try {
        await this.writer.write(this.encoder.encode('FA;'));
      } catch (writeErr) {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) this.pendingFreqResolvers.splice(idx, 1);
        reject(writeErr);
        return;
      }
      // Time-out if radio disconnected or unresponsive
      setTimeout(() => {
        const idx = this.pendingFreqResolvers.indexOf(resolve);
        if (idx > -1) {
          this.pendingFreqResolvers.splice(idx, 1);
          reject(new Error("Timeout reading Elecraft frequency"));
        }
      }, 1500);
    });
  }

  async disconnect() {
    this.isActive = false;
    if (!this.port) return;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch (e) {
      console.warn("Elecraft release lock error (reader):", e);
    }
    try {
      if (this.writer) {
        this.writer.releaseLock();
      }
    } catch (e) {
      console.warn("Elecraft release lock error (writer):", e);
    }
    try {
      if (this.port.readable || this.port.writable) {
        await this.port.close().catch(() => {});
      }
    } catch (e) {
      console.warn("Elecraft port close error:", e);
    }
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buffer = "";
  }
}

// ---------------------------------------------------------
// Variant H: NB page bridge (ESP32 13 cm / QO-100)
// ---------------------------------------------------------
// The NB page (https://ok1cdj.github.io/ESP32-13cm-NB/) owns the receiver (WebUSB)
// and the transmitter (Web Serial); FT8web talks to it over postMessage, protocol v1:
// see nb-page-plan.md. No serial port is used.

export const NB_PAGE_URL = 'https://ok1cdj.github.io/ESP32-13cm-NB/';
export const NB_PAGE_ORIGINS = ['https://ok1cdj.github.io', 'http://localhost:8080'];
const NB_PROTOCOL = 1;
const NB_HELLO_INTERVAL_MS = 1000;
const NB_CONNECT_TIMEOUT_MS = 15000;
const NB_STATUS_STALE_MS = 5000;
// After a tune, report the tuned dial until the page's status shows it (or this long passes),
// so a status sent before the page retuned does not snap the VFO back.
const NB_TUNE_HOLD_MS = 3000;

// The NB page window FT8web opened itself (window.open must run in a click handler,
// so it is opened outside the driver and remembered here).
let nbOpenedWindow = null;

// Only one driver may listen to the page: every listener gets the same rx message, and the
// first one to transfer its PCM buffer detaches it for the others. A new connect replaces the old driver.
let nbActiveDriver = null;

export function openNbPage(url = NB_PAGE_URL) {
  if (nbOpenedWindow && !nbOpenedWindow.closed) {
    nbOpenedWindow.focus();
    return nbOpenedWindow;
  }
  // window.open(url, name) would reload a page already open under that name (after FT8web
  // itself reloaded and forgot it) and drop its USB / serial devices. Look the window up first.
  const w = window.open('', 'nb-page');
  if (!w) return null;
  let isNew = false;
  try {
    isNew = w.location.href === 'about:blank'; // readable only for our own fresh blank window
  } catch (e) { /* cross-origin: the NB page is already there */ }
  if (isNew) w.location.href = url;
  else w.focus();
  nbOpenedWindow = w;
  return w;
}

export class NbPageDriver {
  /**
   * @param {Object} [opts]
   * @param {Window} [opts.win] - own window (injectable for tests)
   * @param {string[]} [opts.origins] - accepted NB page origins
   */
  constructor(opts = {}) {
    this.win = opts.win || (typeof window !== 'undefined' ? window : null);
    this.origins = opts.origins || NB_PAGE_ORIGINS;
    this.peer = null;
    this.peerOrigin = null;
    this.info = null;            // last hello-ack
    this.status = null;          // last status
    this.statusAt = 0;
    this.rxCallback = null;
    this.pendingTx = null;       // { resolve, reject, id }
    this.txId = 0;               // id of the last tx; the page echoes it in tx-done
    this.helloTimer = null;
    this.watchdogTimer = null;
    this.tuneHz = 0;             // last tune, held until the status confirms it
    this.tuneAt = 0;
    this.onMessage = this.onMessage.bind(this);
  }

  /** Candidate peer windows: the framing NB page, the opener, or the window we opened. */
  findPeers() {
    const w = this.win;
    const peers = [];
    if (w.parent && w.parent !== w) peers.push(w.parent);
    if (w.opener && !w.opener.closed) peers.push(w.opener);
    if (nbOpenedWindow && !nbOpenedWindow.closed) peers.push(nbOpenedWindow);
    return peers;
  }

  async connect() {
    if (!this.win) throw new Error('NB page bridge needs a browser window');
    if (this.findPeers().length === 0) {
      throw new Error('No NB page window: open FT8web from the NB page, or use "Open NB page"');
    }
    // disconnect() does its work synchronously: no await, so the listener below is in place at once.
    if (nbActiveDriver && nbActiveDriver !== this) nbActiveDriver.disconnect();
    nbActiveDriver = this;
    this.win.addEventListener('message', this.onMessage);

    await new Promise((resolve, reject) => {
      this.handshake = { resolve, reject };
      this.startHello();
      this.connectTimer = setTimeout(() => {
        this.handshake = null;
        this.stopHello();
        reject(new Error('NB page did not answer (check that it is open and allows this origin)'));
      }, NB_CONNECT_TIMEOUT_MS);
    }).catch((e) => {
      // Rejected (timeout or disconnect): leave no listener behind.
      this.win.removeEventListener('message', this.onMessage);
      if (nbActiveDriver === this) nbActiveDriver = null;
      throw e;
    });

    // If the page stops reporting (reload, closed), go back to saying hello until it answers again.
    this.watchdogTimer = setInterval(() => {
      if (this.peerOrigin && Date.now() - this.statusAt > NB_STATUS_STALE_MS && !this.helloTimer) {
        this.peerOrigin = null;
        this.peer = null;
        // Its tx-done can no longer be accepted: settle the transmission now.
        if (this.pendingTx) {
          this.pendingTx.reject(new Error('NB page stopped responding'));
          this.pendingTx = null;
        }
        this.startHello();
      }
    }, NB_HELLO_INTERVAL_MS);
  }

  startHello() {
    this.stopHello();
    const sayHello = () => {
      // The peer's origin is not known yet: address each allowed origin, the browser drops the rest.
      for (const peer of this.findPeers()) {
        for (const origin of this.origins) {
          try {
            peer.postMessage({ nb: NB_PROTOCOL, type: 'hello', app: 'ft8web', ver: 1 }, origin);
          } catch (e) { /* peer gone */ }
        }
      }
    };
    sayHello();
    this.helloTimer = setInterval(sayHello, NB_HELLO_INTERVAL_MS);
  }

  stopHello() {
    if (this.helloTimer) clearInterval(this.helloTimer);
    this.helloTimer = null;
  }

  onMessage(e) {
    if (!this.origins.includes(e.origin)) return;
    const msg = e.data;
    if (!msg || typeof msg !== 'object' || msg.nb !== NB_PROTOCOL) return;
    if (this.peer && e.source !== this.peer) return;

    switch (msg.type) {
      case 'hello-ack':
        if (!this.findPeers().includes(e.source)) return;
        this.peer = e.source;
        this.peerOrigin = e.origin;
        this.info = msg;
        this.statusAt = Date.now();
        this.stopHello();
        if (this.handshake) {
          clearTimeout(this.connectTimer);
          this.handshake.resolve();
          this.handshake = null;
        }
        break;
      case 'status':
        if (!this.peer) return;
        this.status = msg;
        this.statusAt = Date.now();
        break;
      case 'rx':
        if (!this.peer) return;
        if (this.rxCallback && msg.pcm instanceof Float32Array && msg.pcm.buffer.byteLength > 0) {
          this.rxCallback(msg.pcm, msg.t0, this.info?.rxFs || 12000);
        }
        break;
      case 'tx-done':
        if (!this.peer || !this.pendingTx) return;
        // A tx-done for an earlier, superseded transmission must not settle the current one.
        // Pages that do not echo the id yet (protocol v1 without it) settle whatever is pending.
        if (msg.id !== undefined && msg.id !== this.pendingTx.id) return;
        {
          const { resolve, reject } = this.pendingTx;
          this.pendingTx = null;
          if (msg.ok) resolve({ lateMs: msg.lateMs || 0 });
          else reject(new Error(msg.why || 'transmission refused'));
        }
        break;
      case 'error':
        if (!this.peer) return;
        console.warn('[NB page]', msg.why);
        break;
    }
  }

  send(msg, transfer) {
    if (!this.peer || !this.peerOrigin) throw new Error('NB page not connected');
    this.peer.postMessage({ nb: NB_PROTOCOL, ...msg }, this.peerOrigin, transfer);
  }

  async setFrequency(freqHz) {
    if (!this.peer) return;
    this.send({ type: 'tune', hz: freqHz });
    this.tuneHz = freqHz;
    this.tuneAt = Date.now();
  }

  async getFrequency() {
    if (!this.status || Date.now() - this.statusAt > NB_STATUS_STALE_MS) return 0;
    if (this.tuneHz) {
      if (this.status.dialHz !== this.tuneHz && Date.now() - this.tuneAt < NB_TUNE_HOLD_MS) return this.tuneHz;
      this.tuneHz = 0;
    }
    return this.status.dialHz || 0;
  }

  /** @returns {number|null} the page's RX latency (air to message), from the last status */
  getRxLatencyMs() {
    if (!this.status || Date.now() - this.statusAt > NB_STATUS_STALE_MS) return null;
    return typeof this.status.rxLatencyMs === 'number' ? this.status.rxLatencyMs : null;
  }

  async setTx(isTxActive, userAudioFreq = 1500) {
    if (isTxActive) return userAudioFreq;
    if (this.peer) this.send({ type: 'stop' });
    return null;
  }

  /**
   * Sends one FT8 / FT4 transmission to the NB page.
   * @param {Float32Array} pcm - real audio at `fs`
   * @param {number} fs - sample rate (50000, the C3's rate)
   * @param {{startAt: number, audioFreq: number}} opts - startAt = epoch ms of the first sample
   * @returns {Promise<{lateMs: number}>} resolved by tx-done ok, rejected with its `why`
   */
  transmit(pcm, fs, { startAt, audioFreq }) {
    if (this.pendingTx) {
      this.pendingTx.reject(new Error('superseded by a new transmission'));
      this.pendingTx = null;
    }
    // Transfer a buffer that holds exactly these samples.
    const own = pcm.byteOffset === 0 && pcm.byteLength === pcm.buffer.byteLength ? pcm : pcm.slice();
    const id = ++this.txId;
    return new Promise((resolve, reject) => {
      this.pendingTx = { resolve, reject, id };
      try {
        this.send({ type: 'tx', id, pcm: own, fs, startAt, audioFreq }, [own.buffer]);
      } catch (e) {
        this.pendingTx = null;
        reject(e);
      }
    });
  }

  /** @param {(pcm: Float32Array, t0: number, fs: number) => void} cb */
  onRxAudio(cb) {
    this.rxCallback = cb;
  }

  async disconnect() {
    this.stopHello();
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
    if (this.handshake) {
      this.handshake.reject(new Error('disconnected'));
      this.handshake = null;
    }
    if (this.pendingTx) {
      this.pendingTx.reject(new Error('disconnected'));
      this.pendingTx = null;
    }
    if (this.win) this.win.removeEventListener('message', this.onMessage);
    if (nbActiveDriver === this) nbActiveDriver = null;
    this.rxCallback = null;
    this.peer = null;
    this.peerOrigin = null;
  }
}

// ---------------------------------------------------------
// Master Controller API
// ---------------------------------------------------------
export default class CatManager {
  /**
   * @param {Object} config 
   * @param {string} config.mode - 'manual', 'kenwood', 'qdx', 'icom', 'nb-page', ...
   * @param {number} config.icomAddress - Hex address for the target ICOM radio (e.g. 0x94)
   */
  constructor(config = {}) {
    this.mode = config.mode || 'manual';
    const icomAddress = config.icomAddress || 0x94;
    const baudRate = config.baudRate;

    switch (this.mode.toLowerCase()) {
      case 'kenwood':
        this.driver = new KenwoodDriver(baudRate || 38400);
        break;
      case 'yaesu':
        this.driver = new YaesuDriver(baudRate || 38400);
        break;
      case 'old-yaesu':
        this.driver = new OldYaesuDriver(baudRate || 4800);
        break;
      case 'elecraft':
        this.driver = new ElecraftDriver(baudRate || 38400);
        break;
      case 'qdx':
        this.driver = new QDXDriver(baudRate || 57600);
        break;
      case 'icom':
      case 'icom-ws':
        this.driver = new IcomDriver(icomAddress, baudRate || 115200);
        break;
      case 'nb-page':
        this.driver = new NbPageDriver();
        break;
      case 'manual':
      default:
        this.driver = new ManualDriver();
        break;
    }

    // Drivers that carry the audio themselves (NB page) expose these; App checks for them.
    if (typeof this.driver.transmit === 'function') {
      this.transmit = (pcm, fs, opts) => this.driver.transmit(pcm, fs, opts);
    }
    if (typeof this.driver.onRxAudio === 'function') {
      this.onRxAudio = (cb) => this.driver.onRxAudio(cb);
    }
    if (typeof this.driver.getRxLatencyMs === 'function') {
      this.getRxLatencyMs = () => this.driver.getRxLatencyMs();
    }
  }

  /**
   * Initializes the serial connection (if required by mode).
   * @param {SerialPort} serialPort - A Web Serial API port instance
   */
  async connect(serialPort) {
    await this.driver.connect(serialPort);
  }

  /**
   * Changes the radio's VFO frequency.
   * @param {number} frequencyHz 
   */
  async setFrequency(frequencyHz) {
    await this.driver.setFrequency(frequencyHz);
  }

  /**
   * Toggles PTT (Transmit/Receive) with split.
   * @param {boolean} isTxActive 
   * @param {number} userAudioFreq 
   * @returns {Promise<number|null>}
   */
  async setTx(isTxActive, userAudioFreq = 1500) {
    return await this.driver.setTx(isTxActive, userAudioFreq);
  }

  /**
   * Requests the current frequency from the radio.
   * @returns {Promise<number>} - Frequency in Hz
   */
  async getFrequency() {
    return await this.driver.getFrequency();
  }

  /**
   * Closes the active port and releases stream locks.
   */
  async disconnect() {
    if (this.driver && typeof this.driver.disconnect === 'function') {
      await this.driver.disconnect();
    }
  }
}
