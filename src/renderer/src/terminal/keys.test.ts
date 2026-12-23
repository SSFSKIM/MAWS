import { describe, expect, it } from 'vitest';
import { terminalKeyFilter } from './keys';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('terminal key filter', () => {
  it('yields rebound application navigation, but leaves unbound and editor-scoped keys in the terminal', () => {
    expect(terminalKeyFilter(key({ key: 'F9', code: 'F9' }), { 'tab.stripNext': 'F9' })).toBe('app');
    expect(terminalKeyFilter(key({ key: 'F9', code: 'F9' }), { 'tab.stripNext': null })).toBe('pty');
    expect(terminalKeyFilter(key({ key: 'Tab', code: 'Tab', shiftKey: true }))).toBe('pty');
    expect(terminalKeyFilter(key({ key: 'c', code: 'KeyC', metaKey: true }), { 'sidebar.focus': 'Cmd+C' })).toBe('pty');
  });

  it.each([
    ['⌘C', { key: 'c', code: 'KeyC', metaKey: true }],
    // A non-Latin layout (the owner's Korean 2-set) reports the layout's character; the chord is the key's position.
    ['⌘C under the Korean layout', { key: 'ㅊ', code: 'KeyC', metaKey: true }],
  ])('sends %s to the pty', (_name, init) => {
    expect(terminalKeyFilter(key(init))).toBe('pty');
  });
});
