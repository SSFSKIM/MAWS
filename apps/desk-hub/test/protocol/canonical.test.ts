import { describe, expect, it } from 'vitest';
import { canonicalize } from '../../src/protocol/canonical';

// RFC 8785 (JCS) pins these outputs itself, so they check the canonicalizer independently of this repository's vectors.
describe('canonicalize (RFC 8785)', () => {
  it('orders keys by their UTF-16 code units, as RFC 8785 §3.2.3 does, not by code point', () => {
    const input = JSON.parse('{"\\u20ac":"Euro Sign","\\r":"Carriage Return","\\ufb33":"Hebrew Letter Dalet With Dagesh","1":"One","\\ud83d\\ude00":"Emoji: Grinning Face","\\u0080":"Control","\\u00f6":"Latin Small Letter O With Diaeresis"}');
    // Read off the text: JSON.parse would put the integer-like key "1" first again.
    const keys = [...canonicalize(input).matchAll(/"((?:[^"\\]|\\.)*)":/g)].map((m) => JSON.parse(`"${m[1]}"`));
    expect(keys).toEqual(['\r', '1', '\u0080', 'ö', '€', '😀', 'דּ']);
  });

  it('leaves out a key whose value is undefined, as JSON.stringify does on the wire', () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it.each([
    ['a non-finite number', { n: Number.NaN }],
    ['a lone surrogate in a string', { s: '\ud800' }],
    ['a lone surrogate in a key', { '\udc00': 1 }],
    ['undefined in an array', [undefined]],
    ['an object that is not plain', { d: new Date(0) }],
  ])('refuses %s', (_label, value) => {
    expect(() => canonicalize(value)).toThrow(TypeError);
  });
});
