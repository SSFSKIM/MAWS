// The name a chosen file is attached under (the Task Board's B7, §37, Y5): a picked file's own name held to the store's
// rule, a pasted one numbered, each distinct among the names its list holds.
import { describe, expect, it } from 'vitest';
import { NAME_MAX, nameFor } from './names';

describe('nameFor', () => {
  it('keeps a picked file’s own name where it is free and Y5 takes it', () => {
    expect(nameFor('shot.png', 'image/png', [])).toBe('shot.png');
    expect(nameFor('the run.webm', 'video/webm', ['shot.png'])).toBe('the run.webm');
  });

  it('names a pasted file pasted-<n> with its kind’s extension, the first n not taken', () => {
    expect(nameFor(null, 'image/png', [])).toBe('pasted-1.png');
    expect(nameFor(null, 'image/png', ['pasted-1.png'])).toBe('pasted-2.png');
    expect(nameFor(null, 'image/jpeg', ['pasted-1.png'])).toBe('pasted-1.jpg');
    expect(nameFor(null, 'video/quicktime', ['pasted-1.mov', 'pasted-2.mov'])).toBe('pasted-3.mov');
    expect(nameFor(null, null, [])).toBe('pasted-1');
  });

  it('makes a taken name distinct before its extension', () => {
    expect(nameFor('shot.png', 'image/png', ['shot.png'])).toBe('shot-2.png');
    expect(nameFor('shot.png', 'image/png', ['shot.png', 'shot-2.png'])).toBe('shot-3.png');
    expect(nameFor('notes', 'image/png', ['notes'])).toBe('notes-2');
  });

  it('holds a name to Y5: its last part, no control character, no lone surrogate, never . or ..', () => {
    expect(nameFor('shots/2026/console.png', 'image/png', [])).toBe('console.png');
    expect(nameFor('C:\\Users\\me\\console.png', 'image/png', [])).toBe('console.png');
    expect(nameFor('con\u0007sole\u009b.png', 'image/png', [])).toBe('console.png');
    expect(nameFor('half\uD800.png', 'image/png', [])).toBe('half\uFFFD.png');
    expect(nameFor('..', 'image/png', [])).toBe('file-1.png');
    expect(nameFor('shots/', 'image/gif', ['file-1.gif'])).toBe('file-2.gif');
  });

  it('cuts a long name to 100 code points and keeps its extension, distinct ones too', () => {
    const long = `${'é'.repeat(120)}.png`;
    const name = nameFor(long, 'image/png', []);
    expect([...name]).toHaveLength(NAME_MAX);
    expect(name.endsWith('é.png')).toBe(true);
    const second = nameFor(long, 'image/png', [name]);
    expect([...second]).toHaveLength(NAME_MAX);
    expect(second.endsWith('é-2.png')).toBe(true);
  });
});
