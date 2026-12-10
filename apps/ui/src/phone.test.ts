import { describe, expect, it } from 'vitest';
import { guessPhoneName, onPhone, pairingCode } from './phone';

describe('the phone page', () => {
  it('is only the page the phone listener marked, never the app or a test', () => {
    expect(onPhone).toBe(false);
  });

  it('reads the pairing code from the address the QR holds', () => {
    const code = '0123456789abcdef0123456789abcdef';
    expect(pairingCode(`#pair=${code}`)).toBe(code);
    expect(pairingCode('#pair=short')).toBeNull();
    expect(pairingCode(`#pair=${code}0`)).toBeNull();
    expect(pairingCode(`#pair=${code.toUpperCase()}`)).toBeNull();
    expect(pairingCode('#removed')).toBeNull();
    expect(pairingCode('')).toBeNull();
  });

  it('offers a name for the phone from its browser', () => {
    expect(guessPhoneName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(guessPhoneName('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari')).toBe(
      'Android phone',
    );
    expect(guessPhoneName('Mozilla/5.0 (Linux; Android 15; Tab) Safari')).toBe('Android tablet');
    expect(guessPhoneName('Mozilla/5.0 (Windows NT 10.0)')).toBe('Phone');
  });
});
