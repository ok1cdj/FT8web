/**
 * Own-echo detection for full-duplex setups (QO-100: TX on 2.4 GHz, RX on 10 GHz),
 * where FT8web decodes its own transmission back from the satellite.
 *
 * An echo is shown in the RX list (own SNR / DT through the transponder) but must
 * never reach the QSO state machine, the QSO log routing or the spotting services.
 */
import { extractTransmitterCallsign } from './services/pskReporterSpot';

export interface EchoMarkable {
  message: string;
  isEcho?: boolean;
}

const normalize = (call: string) => call.replace(/[<>]/g, '').trim().toUpperCase();

/** True when the decoded message was sent by `myCall`. */
export function isOwnEcho(message: string, myCall: string): boolean {
  const me = normalize(myCall || '');
  if (!me) return false;
  const sender = extractTransmitterCallsign(message);
  return !!sender && normalize(sender) === me;
}

/** Sets `isEcho` on every decode sent by `myCall` (in place) and returns the decodes that are not echoes. */
export function markEchoes<T extends EchoMarkable>(decodes: T[], myCall: string): T[] {
  const others: T[] = [];
  for (const d of decodes) {
    if (isOwnEcho(d.message, myCall)) d.isEcho = true;
    else others.push(d);
  }
  return others;
}
