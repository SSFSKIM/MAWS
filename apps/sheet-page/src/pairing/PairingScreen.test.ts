// The pairing screen's field ("The look", frame 1): the code as the person types it.
import { describe, expect, it } from 'vitest';
import { codeOf, shownCode } from './PairingScreen';

describe('the code field', () => {
  it('keeps letters and digits only, upper case, at most eight, and shows the dash itself', () => {
    expect(codeOf('k7qf-2m9d')).toBe('K7QF2M9D');
    expect(codeOf(' K7QF 2M9D extra')).toBe('K7QF2M9D');
    expect(shownCode('K7QF')).toBe('K7QF');
    expect(shownCode('K7QF2')).toBe('K7QF-2');
    expect(shownCode('K7QF2M9D')).toBe('K7QF-2M9D');
    expect(codeOf(shownCode('K7QF2M9D'))).toBe('K7QF2M9D'); // what the field shows reads back as the same code
  });
});
