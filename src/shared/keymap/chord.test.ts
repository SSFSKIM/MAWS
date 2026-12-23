import { describe, expect, it } from 'vitest';
import { CHORD_PATTERN, matchesChord, parseChord, type KeyEventLike } from './chord';

const key = (init: Partial<KeyEventLike>): KeyEventLike => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: '', code: '', ...init });

describe('chord parser', () => {
  it('accepts in CHORD_PATTERN exactly what it can parse', () => {
    for (const ok of ['Cmd+Shift+J', 'Ctrl+Tab', 'Cmd+\\', 'Cmd+Alt+J', 'Escape', 'F12', 'Shift+Tab']) {
      expect(CHORD_PATTERN.test(ok), ok).toBe(true);
      expect(() => parseChord(ok), ok).not.toThrow();
    }
    for (const bad of ['Cmd J!', 'Hyper+X', 'Cmd+', 'cmd+j', '']) expect(CHORD_PATTERN.test(bad), bad).toBe(false);
  });

  it('matches events by code for letters and by key for named keys, with exact modifiers', () => {
    const cmdShiftJ = parseChord('Cmd+Shift+J');
    expect(matchesChord(key({ metaKey: true, shiftKey: true, key: 'J', code: 'KeyJ' }), cmdShiftJ)).toBe(true);
    expect(matchesChord(key({ metaKey: true, key: 'j', code: 'KeyJ' }), cmdShiftJ)).toBe(false);
    expect(matchesChord(key({ metaKey: true, shiftKey: true, altKey: true, key: 'J', code: 'KeyJ' }), cmdShiftJ)).toBe(false);
    expect(matchesChord(key({ ctrlKey: true, key: 'Tab', code: 'Tab' }), parseChord('Ctrl+Tab'))).toBe(true);
    expect(matchesChord(key({ key: 'Enter', code: 'NumpadEnter' }), parseChord('Enter'))).toBe(true);
  });
});

// E9 start: Option+Space types a no-break space on macOS, so `Space` chords match the physical key (Design §5)
describe('chord Space matches on code', () => {
  it('matches Alt+Space by KeyboardEvent.code whatever the key types', () => {
    const altSpace = parseChord('Alt+Space');
    expect(matchesChord(key({ code: 'Space', key: ' ', altKey: true }), altSpace)).toBe(true);
    expect(matchesChord(key({ code: 'Space', key: '\u00a0', altKey: true }), altSpace)).toBe(true);
    expect(matchesChord(key({ code: 'KeyA', key: ' ', altKey: true }), altSpace)).toBe(false);
    expect(matchesChord(key({ code: 'Space', key: ' ' }), altSpace)).toBe(false);
  });
});
// E9 end
