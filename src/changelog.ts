/**
 * Hand-maintained release notes shown in the "What's New" dialog.
 *
 * Add a new entry to the TOP of CHANGELOG whenever there is something worth
 * announcing, dated with the build date. The dialog auto-opens once for returning
 * users whose last-seen date differs from LATEST_UPDATE (= CHANGELOG[0].date).
 * Keep entries user-facing and short. Entries are keyed by build date, not a
 * semver — the app is versioned by build hash + date (see VersionInfo) — so a
 * rebuild without a new entry never nags users.
 */
export interface ChangelogEntry {
  date: string; // YYYY-MM-DD build date, also the show-once key
  title: string;
  features?: string[];
  fixes?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: '2026-12-14',
    title: 'QO-100 with the ESP32 NB page',
    features: [
      'New CAT mode “NB page (ESP32 13 cm / QO-100)”: FT8web uses the NB page of the ESP32-13cm-NB project as its radio — receive audio, tuning and transmission all go through the page. Experimental, not yet tested on air.',
      'QO-100 band preset (downlink dial 10489.540 MHz, FT8 and FT4); QSOs are logged as satellite contacts with uplink and downlink frequencies.',
      'Full duplex: the waterfall keeps running while transmitting, and your own signal heard back through the satellite is shown greyed as ECHO with its SNR and DT.',
      'The frequency field now accepts up to 11000 MHz.',
    ],
    fixes: [
      'QSOs on 2 m, 70 cm and 23 cm (and now 13 cm, 6 cm and 3 cm) are logged with their band instead of an empty one; older ones get it filled in, so they count as worked again.',
      'ADIF export and Wavelog upload now record FT4 QSOs as MODE MFSK / SUBMODE FT4 (the export file used to say FT8).',
    ],
  },
  {
    date: '2026-08-04',
    title: 'Compound callsign support',
    features: [
      'Full support for compound / portable callsigns such as DL/OK1CDJ or OK1CDJ/P — calling CQ, answering, and the complete signal-report exchange now work end to end.',
    ],
    fixes: [
      'Compound-callsign QSOs no longer skip the signal report or stall before completing.',
      'Answering another station’s CQ with a compound call now sends your full call first, so the other operator can decode who is calling.',
      'More reliable handling of hashed callsigns (shown as <…>) while a compound call is still being learned on the band.',
    ],
  },
];

/** Date of the newest entry — the marker the What's New dialog tracks. */
export const LATEST_UPDATE = CHANGELOG[0]?.date ?? '';
