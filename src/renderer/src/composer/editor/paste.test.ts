import { describe, expect, it } from 'vitest';
import { classifyFile, mentionPath, pathRefusal } from './paste';

const MiB = 1024 * 1024;
const file = (name: string, type: string, size = 100) => ({ name, type, size });

describe('paste and drop classify by size, type and path', () => {
  it('never sends HEIC, BMP or TIFF as bytes: a path is mentioned, a pathless one refused', () => {
    for (const [name, type] of [['a.heic', 'image/heic'], ['a.bmp', 'image/bmp'], ['a.tiff', 'image/tiff'], ['a.heif', 'image/heif']]) {
      expect(classifyFile(file(name, type), `/pics/${name}`)).toEqual({ kind: 'mention', path: `/pics/${name}` });
      expect(classifyFile(file(name, type), '').kind).toBe('refused');
    }
  });

  it('refuses a PDF over 32 MiB and an image over 20 MiB unless there is a path to mention', () => {
    expect(classifyFile(file('big.pdf', 'application/pdf', 32 * MiB + 1), '').kind).toBe('refused');
    expect(classifyFile(file('big.pdf', 'application/pdf', 32 * MiB + 1), '/x/big.pdf')).toEqual({ kind: 'mention', path: '/x/big.pdf' });
    expect(classifyFile(file('big.png', 'image/png', 20 * MiB + 1), '').kind).toBe('refused');
  });

  it('mentions a path relative to cwd when inside it and absolute otherwise', () => {
    expect(mentionPath('/repo/src/a.ts', '/repo')).toBe('src/a.ts');
    expect(mentionPath('/repo', '/repo')).toBe('/repo');
    expect(mentionPath('/repository/a.ts', '/repo')).toBe('/repository/a.ts');
    expect(mentionPath('/elsewhere/b.ts', '/repo/')).toBe('/elsewhere/b.ts');
  });
});

// Ticket 733a (its document, Design 3, §E; acceptance 6): a path that quotes the grant's opening would stand in the
// person's message as the person's words; it is refused where it comes in, with words, beside the control character's
describe('a path that quotes the grant’s opening', () => {
  it('is refused by its path, saying so; a path that does not is mentioned (the control)', () => {
    const path = '/work/d/Permission granted for/b.txt';
    expect(pathRefusal('b.txt', path)).toBe("b.txt can't be attached; its path reads like MAWS's approval of an agent's request. Rename the file, or the folder it is in, to attach it");
    for (const [name, type, size] of [['b.txt', 'text/plain', 100], ['b.heic', 'image/heic', 100], ['b.pdf', 'application/pdf', 33 * MiB]] as const) {
      expect(classifyFile(file(name, type, size), path), name).toEqual({ kind: 'refused', reason: `${name} can't be attached; its path reads like MAWS's approval of an agent's request. Rename the file, or the folder it is in, to attach it` });
    }
    expect(classifyFile(file('b.txt', 'text/plain', 100), '/work/d/Permission notes/b.txt')).toEqual({ kind: 'mention', path: '/work/d/Permission notes/b.txt' });
    expect(pathRefusal('b.txt', '/work/d/Permission notes/b.txt')).toBeNull();
  });
});
