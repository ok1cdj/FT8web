import { describe, it, expect } from 'vitest';
import { isOwnEcho, markEchoes } from './echo';
import { backfilledBand, getBandFromFreq, logBandFromDial, isQo100Downlink, qo100UplinkHz } from './bands';

describe('own echo filter', () => {
  it('recognises our own CQ, reply and report', () => {
    expect(isOwnEcho('CQ OK1CDJ JO70', 'OK1CDJ')).toBe(true);
    expect(isOwnEcho('CQ DX OK1CDJ JO70', 'OK1CDJ')).toBe(true);
    expect(isOwnEcho('DL1ABC OK1CDJ -10', 'ok1cdj')).toBe(true);
    expect(isOwnEcho('DL1ABC <OK1CDJ/P> RR73', 'OK1CDJ/P')).toBe(true);
  });

  it('leaves other stations alone, also when they call us', () => {
    expect(isOwnEcho('OK1CDJ DL1ABC JO62', 'OK1CDJ')).toBe(false);
    expect(isOwnEcho('CQ OK1CDJX JO70', 'OK1CDJ')).toBe(false);
    expect(isOwnEcho('CQ OK1CDJ JO70', '')).toBe(false);
  });

  it('marks echoes in place and returns the rest', () => {
    const decodes: { message: string; isEcho?: boolean }[] = [
      { message: 'CQ OK1CDJ JO70' },
      { message: 'OK1CDJ DL1ABC JO62' },
      { message: 'CQ F5RRS JN36' },
    ];
    const others = markEchoes(decodes, 'OK1CDJ');
    expect(decodes[0].isEcho).toBe(true);
    expect(others.map(d => d.message)).toEqual(['OK1CDJ DL1ABC JO62', 'CQ F5RRS JN36']);
  });
});

describe('bands', () => {
  it('names the VHF and microwave bands', () => {
    expect(getBandFromFreq(144174000)).toBe('2m');
    expect(getBandFromFreq(432174000)).toBe('70cm');
    expect(getBandFromFreq(1296174000)).toBe('23cm');
    expect(getBandFromFreq(2400050000)).toBe('13cm');
    expect(getBandFromFreq(5760100000)).toBe('6cm');
    expect(getBandFromFreq(10489540000)).toBe('3cm');
    expect(getBandFromFreq(14074000)).toBe('20m');
    expect(getBandFromFreq(100000000)).toBe('');
  });

  it('fills in the band of older QSOs logged without one', () => {
    expect(backfilledBand('', 144.174)).toBe('2m');
    expect(backfilledBand(undefined, 432.174)).toBe('70cm');
    expect(backfilledBand('', 1296.174)).toBe('23cm');
    expect(backfilledBand('20m', 14.074)).toBeNull();
    expect(backfilledBand('', 100)).toBeNull();
    expect(backfilledBand('', 0)).toBeNull();
  });

  it('logs QO-100 on the uplink band', () => {
    expect(isQo100Downlink(10489540000)).toBe(true);
    expect(isQo100Downlink(10368100000)).toBe(false);
    expect(qo100UplinkHz(10489540000)).toBe(2400040000);
    expect(logBandFromDial(10489540000)).toBe('13cm');
    expect(logBandFromDial(10368100000)).toBe('3cm');
    expect(logBandFromDial(7074000)).toBe('40m');
  });
});
