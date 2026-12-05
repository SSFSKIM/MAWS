// When the page asks to be added to the Home Screen before pairing (install.ts).
import { describe, expect, it } from 'vitest';
import { asksToInstall } from './install';

describe('asksToInstall', () => {
  it('asks in an iPhone’s or an iPad’s Safari tab, and not in a Home Screen app, a Mac or another browser', () => {
    expect(asksToInstall({ standalone: false, maxTouchPoints: 5 })).toBe(true);
    expect(asksToInstall({ standalone: true, maxTouchPoints: 5 })).toBe(false);
    expect(asksToInstall({ standalone: false, maxTouchPoints: 0 })).toBe(false);
    expect(asksToInstall({ maxTouchPoints: 10 })).toBe(false);
  });
});
