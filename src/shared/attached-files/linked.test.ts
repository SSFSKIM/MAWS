// The kinds of a linked copy (the Task Board's B9, M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §48, §51, N19): one of the seven by its signature, else text where the whole is UTF-8 with no NUL, else other; each
// linked copy the pinned set holds reads as the kind its record says, the two new kinds among them, as sminos's
// `linked_kind` read it when it wrote the record.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTACHED_KINDS, IMAGE_MAX, VIDEO_MAX } from './kinds';
import { isAttachedKind, LINKED_KINDS, LINKED_MAX, linkedBoundOf, linkedKindOf, textJudge, type LinkedKind } from './linked';

const FIXTURES = join(__dirname, '../../../test/fixtures/task-board/set/fixtures');
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

// Every path under the pin's fixtures, and the kind each record of a store names its id by
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}
type Holder = { links?: { id: string; kind: string }[] };
function recordedKinds(paths: string[]): Map<string, string> {
  const kinds = new Map<string, string>();
  for (const path of paths.filter((p) => p.endsWith('/tasks/state.json'))) {
    const state = JSON.parse(readFileSync(path, 'utf8')) as { tasks: Record<string, Holder & { comments: Holder[] }> };
    for (const task of Object.values(state.tasks)) for (const holder of [task, ...task.comments]) for (const link of holder.links ?? []) kinds.set(link.id, link.kind);
  }
  return kinds;
}

describe('the kinds of a linked copy', () => {
  it('are the seven and text and other, each with its bound', () => {
    expect(LINKED_KINDS).toEqual([...ATTACHED_KINDS, 'text/plain', 'application/octet-stream']);
    expect(LINKED_KINDS.map((kind) => [kind, isAttachedKind(kind), linkedBoundOf(kind)])).toEqual([
      ['image/png', true, IMAGE_MAX],
      ['image/jpeg', true, IMAGE_MAX],
      ['image/gif', true, IMAGE_MAX],
      ['image/webp', true, IMAGE_MAX],
      ['video/quicktime', true, VIDEO_MAX],
      ['video/mp4', true, VIDEO_MAX],
      ['video/webm', true, VIDEO_MAX],
      ['text/plain', false, LINKED_MAX],
      ['application/octet-stream', false, LINKED_MAX],
    ]);
    expect(LINKED_MAX).toBe(16 * 2 ** 20);
  });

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

  it('reads every linked copy of the pinned set as the kind its record says, and a source as sminos copied it', () => {
    const paths = walk(FIXTURES);
    const recorded = recordedKinds(paths);
    const copies = paths.filter((path) => /\/tasks\/files\/[0-9a-f]{64}\.linked$/.test(path));
    expect(copies.length).toBeGreaterThan(5);
    const kinds = new Set<LinkedKind>();
    for (const path of copies) {
      const id = path.slice(-'.linked'.length - 64, -'.linked'.length);
      const kind = linkedKindOf(readFileSync(path));
      expect([path, kind]).toEqual([path, recorded.get(id)]);
      kinds.add(kind);
    }
    expect([...kinds].sort()).toEqual(['application/octet-stream', 'image/png', 'text/plain']);
    // the sources the fixtures link, by what sminos made of them
    expect(linkedKindOf(readFileSync(join(FIXTURES, 'assign-with-links/src/notes.md')))).toBe('text/plain');
    expect(linkedKindOf(readFileSync(join(FIXTURES, 'assign-with-links/src/dump.bin')))).toBe('application/octet-stream');
  });
});
