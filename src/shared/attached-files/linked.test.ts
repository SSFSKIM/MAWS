// The kinds of a linked copy (the Task Board's B9, M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §48, §51, N19): one of the seven by its signature, else text where the whole is UTF-8 with no NUL, else other, as
// sminos's `linked_kind` reads it when it writes the record.
import { describe, expect, it } from 'vitest';
import { linkedKindOf, textJudge } from './linked';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe('the kinds of a linked copy', () => {
  it('reads a signature first, then text, then other', () => {
    expect(linkedKindOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png'); // a NUL after a signature is still a picture
    expect(linkedKindOf(utf8('# The notes\n\nété, 日本語, 🎉\n'))).toBe('text/plain');
    expect(linkedKindOf(new Uint8Array())).toBe('text/plain'); // an empty file decodes, and holds no NUL
    expect(linkedKindOf(utf8('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>'))).toBe('text/plain'); // markup is text, never an image
    expect(linkedKindOf(utf8('%PDF-1.7\n'))).toBe('text/plain');
    expect(linkedKindOf(utf8('a\u0000b'))).toBe('application/octet-stream');
    expect(linkedKindOf(bytes(0xff, 0xfe, 0x41))).toBe('application/octet-stream'); // no UTF-8
    expect(linkedKindOf(bytes(0x41, 0xe6, 0x97))).toBe('application/octet-stream'); // a sequence cut short at the end
    expect(linkedKindOf(bytes(0xed, 0xa0, 0x80))).toBe('application/octet-stream'); // an encoded surrogate, as Python's strict codec refuses
    expect(linkedKindOf(bytes(0xc0, 0xaf))).toBe('application/octet-stream'); // an overlong form
    expect(linkedKindOf(bytes(0xef, 0xbb, 0xbf, 0x41))).toBe('text/plain'); // a byte order mark is UTF-8
  });

  it('judges text handed in pieces as it judges it whole, a character split between two pieces among them', () => {
    const whole = utf8('ab日本語🎉cd');
    for (let cut = 0; cut <= whole.length; cut += 1) {
      const judge = textJudge();
      judge.push(whole.subarray(0, cut));
      judge.push(whole.subarray(cut));
      expect(judge.done(), String(cut)).toBe(true);
    }
    const cutShort = textJudge();
    cutShort.push(utf8('ab'));
    cutShort.push(bytes(0xe6, 0x97));
    expect(cutShort.done()).toBe(false);
    const nul = textJudge();
    nul.push(utf8('ab'));
    nul.push(bytes(0));
    nul.push(utf8('cd'));
    expect(nul.done()).toBe(false);
  });
});
