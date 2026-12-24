// E4a (Task 3.3): the address field's rows (Design §4 "Address field", §14): the typed address first (Go to), a
// search for a URL-looking text second, then the partition's bookmark and history rows, parsed and without the typed URL
// again; the default row is the typed address, none for an empty field.
import { describe, expect, it } from 'vitest';
import { addressRows, defaultRow } from './address-rows';

const SEARCH = 'https://search.test/?q=%s';
const history = (...urls: string[]) => urls.map((url) => ({ url, title: `T ${url}` }));

describe('addressRows', () => {
  it('a URL-looking text: Go to its parsed URL, then a search for the text, then history without the same URL', () => {
    expect(addressRows('wikipedia.org', history('https://wikipedia.org/', 'https://en.wikipedia.org/wiki/A'), SEARCH)).toEqual([
      { kind: 'go', url: 'https://wikipedia.org/' },
      { kind: 'search', url: 'https://search.test/?q=wikipedia.org', query: 'wikipedia.org' },
      { kind: 'history', url: 'https://en.wikipedia.org/wiki/A', title: 'T https://en.wikipedia.org/wiki/A' },
    ]);
  });
});

// cua #90: an imported profile's bookmarks, which main sends first (at most 3 of 8), drawn with the bookmark glyph
describe('addressRows: bookmark rows', () => {
  const bookmark = (url: string, title: string | null) => ({ url, title, kind: 'bookmark' as const });
  it('never defaults to a bookmark row: Enter runs the typed address, or nothing until an arrow moves', () => {
    expect(defaultRow(addressRows('', [bookmark('https://b.test/', 'B')], SEARCH))).toBe(-1);
    expect(defaultRow(addressRows('b.test', [bookmark('https://b.test/x', 'B')], SEARCH))).toBe(0);
  });

  it('drops a bookmark row that is not http(s) or that repeats the typed URL', () => {
    expect(addressRows('b.test', [bookmark('https://b.test/', 'B'), bookmark('javascript:x', 'J')], SEARCH).map((row) => row.kind)).toEqual(['go', 'search']);
  });
});
