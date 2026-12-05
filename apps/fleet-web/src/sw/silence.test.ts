// The silence mark's rules (src/sw/silence.ts): which pushes the worker may draw, how the retired endpoints are kept,
// and how a stored value reads back. Its IndexedDB store is read and written by a browser in e2e/push.spec.ts.
import { describe, expect, it } from 'vitest';
import { isSilenced, NO_SILENCE, parseSilence, RETIRED_KEPT, withRetired } from './silence';

describe('isSilenced', () => {
  it('draws a push to a live endpoint where nothing was retired', () => {
    expect(isSilenced(NO_SILENCE, 'https://push.test/a')).toBe(false);
    expect(isSilenced(NO_SILENCE, null)).toBe(false);
  });

  it('silences every push while a retirement stands, and a retired endpoint or an unknown one after it', () => {
    expect(isSilenced({ all: true, retired: [] }, 'https://push.test/new')).toBe(true);
    const after = { all: false, retired: ['https://push.test/old'] };
    expect(isSilenced(after, 'https://push.test/old')).toBe(true);
    expect(isSilenced(after, null)).toBe(true);
    expect(isSilenced(after, 'https://push.test/new')).toBe(false);
  });
});

describe('withRetired', () => {
  it('adds an endpoint once, keeping the newest', () => {
    let silence = withRetired({ all: true, retired: ['a'] }, 'a');
    expect(silence).toEqual({ all: true, retired: ['a'] });
    for (let i = 0; i < RETIRED_KEPT + 3; i++) silence = withRetired(silence, `e-${i}`);
    expect(silence.retired).toHaveLength(RETIRED_KEPT);
    expect(silence.retired.at(-1)).toBe(`e-${RETIRED_KEPT + 2}`);
    expect(silence.retired).not.toContain('a');
  });
});

describe('parseSilence', () => {
  it('reads nothing stored as no silence, and anything malformed as silence of every push', () => {
    expect(parseSilence(undefined)).toEqual(NO_SILENCE);
    expect(parseSilence({ all: false, retired: ['x'] })).toEqual({ all: false, retired: ['x'] });
    for (const bad of [null, 'yes', { all: 'no', retired: [] }, { all: false, retired: [1] }, { all: false }]) expect(parseSilence(bad)).toEqual({ all: true, retired: [] });
  });
});
