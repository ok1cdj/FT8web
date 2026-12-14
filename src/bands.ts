/**
 * Band helpers shared by the UI, the worked-before lookups and the QSO log.
 *
 * QO-100 (Es'hail-2 narrowband transponder): the VFO shows the downlink dial
 * (10489.5–10490.0 MHz, 3 cm); the uplink is 8089.5 MHz lower (2400.0–2400.5 MHz, 13 cm).
 */

export const QO100_DOWNLINK_LOW_HZ = 10489500000;
export const QO100_DOWNLINK_HIGH_HZ = 10490000000;
export const QO100_UPLINK_OFFSET_HZ = 8089500000;

/** ADIF band name for a frequency, or "" when it is outside every amateur band we know. */
export function getBandFromFreq(freqInHz: number): string {
  const mhz = freqInHz / 1e6;
  if (mhz >= 1.8 && mhz <= 2.0) return "160m";
  if (mhz >= 3.5 && mhz <= 4.0) return "80m";
  if (mhz >= 5.3 && mhz <= 5.4) return "60m";
  if (mhz >= 7.0 && mhz <= 7.3) return "40m";
  if (mhz >= 10.1 && mhz <= 10.2) return "30m";
  if (mhz >= 14.0 && mhz <= 14.35) return "20m";
  if (mhz >= 18.068 && mhz <= 18.168) return "17m";
  if (mhz >= 21.0 && mhz <= 21.45) return "15m";
  if (mhz >= 24.89 && mhz <= 24.99) return "12m";
  if (mhz >= 28.0 && mhz <= 29.7) return "10m";
  if (mhz >= 50.0 && mhz <= 54.0) return "6m";
  if (mhz >= 144.0 && mhz <= 148.0) return "2m";
  if (mhz >= 420.0 && mhz <= 450.0) return "70cm";
  if (mhz >= 1240.0 && mhz <= 1300.0) return "23cm";
  if (mhz >= 2300.0 && mhz <= 2450.0) return "13cm";
  if (mhz >= 5650.0 && mhz <= 5925.0) return "6cm";
  if (mhz >= 10000.0 && mhz <= 10500.0) return "3cm";
  return "";
}

/** True when the dial is on the QO-100 narrowband downlink. */
export function isQo100Downlink(dialHz: number): boolean {
  return dialHz >= QO100_DOWNLINK_LOW_HZ && dialHz <= QO100_DOWNLINK_HIGH_HZ;
}

/** Uplink frequency matching a QO-100 downlink frequency. */
export function qo100UplinkHz(downlinkHz: number): number {
  return downlinkHz - QO100_UPLINK_OFFSET_HZ;
}

/**
 * The band a QSO on this dial is logged on: the uplink band (13cm) for QO-100,
 * otherwise the dial's own band. Used for logging and worked-before lookups so both agree.
 */
export function logBandFromDial(dialHz: number): string {
  return isQo100Downlink(dialHz) ? "13cm" : getBandFromFreq(dialHz);
}

/**
 * The band to store on an older QSO logged with an empty band (2 m and up were
 * logged without one before), from its frequency in MHz; null when nothing to fill in.
 */
export function backfilledBand(band: string | undefined, freqMhz: number | undefined): string | null {
  if (band || !freqMhz) return null;
  return getBandFromFreq(Math.round(freqMhz * 1e6)) || null;
}
