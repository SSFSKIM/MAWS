import { describe, expect, it } from 'vitest';
import { pathOf, placeOf } from './route';

// T20: the page reads its path and nothing else of its address.
describe('placeOf', () => {
  it('decodes the session once, and keeps a segment that does not decode as it came', () => {
    expect(placeOf('/s/a%20b')).toEqual({ at: 'sheet', session: 'a b' });
    expect(placeOf('/s/a%252Fb')).toEqual({ at: 'sheet', session: 'a%2Fb' });
    expect(placeOf('/s/%E0%A4%A')).toEqual({ at: 'sheet', session: '%E0%A4%A' });
  });
});

describe('pathOf', () => {
  it('writes a place back as the path that reads as it', () => {
    for (const place of [{ at: 'overview' } as const, { at: 'sheet', session: 'abc' } as const, { at: 'sheet', session: 'a b/c' } as const]) expect(placeOf(pathOf(place))).toEqual(place);
  });
});
