import { describe, it, expect } from 'vitest';
import { adifMode } from './LogBook';

describe('adifMode', () => {
  it('exports FT4 as MFSK / FT4 and FT8 as itself', () => {
    expect(adifMode({ mode: 'FT4', submode: '' })).toEqual({ mode: 'MFSK', submode: 'FT4' });
    expect(adifMode({ mode: 'FT8', submode: '' })).toEqual({ mode: 'FT8', submode: '' });
  });

  it('falls back to FT8 for records without a mode', () => {
    expect(adifMode({ mode: '', submode: '' })).toEqual({ mode: 'FT8', submode: '' });
  });
});
