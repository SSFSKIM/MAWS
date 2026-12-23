// The proposed change of a file prompt (UX wave U1a, §I): what `proposedChange` answers for each tool and what it read of
// the file, by §I's table, and the hunks it builds (three lines of context, the engine's structuredPatch shape).
import { describe, expect, it } from 'vitest';
import { proposedChange } from './proposed';

// A file of twenty numbered lines, ending in a newline.
const TWENTY = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
const text = (t: string) => ({ text: t });
const edit = (old_string: string, new_string: string, more: object = {}) => ({ file_path: '/w/src/list.txt', old_string, new_string, ...more });

describe('an Edit', () => {
  it('replaces only the first occurrence without replace_all, and every one with it', () => {
    const twice = TWENTY.replace('line 2\n', 'same\n').replace('line 15\n', 'same\n');
    const once = proposedChange('Edit', edit('same', 'other'), text(twice));
    expect(once.kind === 'diff' && once.hunks.map((h) => h.lines.filter((l) => l[0] === '+'))).toEqual([['+other']]);
    expect(once.kind === 'diff' && once.hunks[0]!.oldStart).toBe(1);
    const all = proposedChange('Edit', edit('same', 'other', { replace_all: true }), text(twice));
    expect(all.kind === 'diff' && all.hunks.map((h) => [h.oldStart, h.lines.filter((l) => l[0] === '+')])).toEqual([
      [1, ['+other']],
      [12, ['+other']],
    ]);
  });

  it('joins two changes whose context touches into one hunk', () => {
    const near = proposedChange('Edit', edit('line 5\nline 6\nline 7\nline 8\nline 9\nline 10\nline 11\n', 'five\nline 6\nline 7\nline 8\nline 9\nline 10\neleven\n'), text(TWENTY));
    expect(near.kind === 'diff' && near.hunks.map((h) => [h.oldStart, h.oldLines, h.newLines])).toEqual([[2, 13, 13]]);
  });

  it('answers the input alone when the file does not hold old_string, when old_string is empty, and when the file was not read', () => {
    expect(proposedChange('Edit', edit('not in the file', 'x'), text(TWENTY))).toEqual({ kind: 'input' });
    expect(proposedChange('Edit', edit('', 'x'), text(TWENTY))).toEqual({ kind: 'input' });
    expect(proposedChange('Edit', edit('line 1', 'x'), null)).toEqual({ kind: 'input' });
    expect(proposedChange('Edit', edit('line 1', 'x'), 'missing')).toEqual({ kind: 'input' });
    expect(proposedChange('Edit', { file_path: '/w/a.txt', old_string: 'line 1' }, text(TWENTY))).toEqual({ kind: 'input' }); // no new_string
  });
});

describe('a MultiEdit', () => {
  it('applies its edits in order, each to what the one before left', () => {
    const input = { file_path: '/w/src/list.txt', edits: [{ old_string: 'line 3\n', new_string: 'three\n' }, { old_string: 'three', new_string: 'THREE' }] };
    expect(proposedChange('MultiEdit', input, text(TWENTY))).toEqual({
      kind: 'diff',
      change: 'update',
      hunks: [{ oldStart: 1, oldLines: 6, newStart: 1, newLines: 6, lines: [' line 1', ' line 2', '-line 3', '+THREE', ' line 4', ' line 5', ' line 6'] }],
    });
  });

  it('answers the input alone as soon as one edit is not found', () => {
    const input = { file_path: '/w/src/list.txt', edits: [{ old_string: 'line 3', new_string: 'three' }, { old_string: 'line 3', new_string: 'again' }] };
    expect(proposedChange('MultiEdit', input, text(TWENTY))).toEqual({ kind: 'input' });
    expect(proposedChange('MultiEdit', { file_path: '/w/src/list.txt', edits: [] }, text(TWENTY))).toEqual({ kind: 'input' });
  });
});

describe('a Write', () => {
  it('says where a last line gains or loses its newline', () => {
    expect(proposedChange('Write', { file_path: '/w/a.txt', content: 'a\nb\n' }, text('a\nb'))).toEqual({
      kind: 'diff',
      change: 'update',
      hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' a', '-b', '\\ No newline at end of file', '+b'] }],
    });
  });

  it('replaces the changed region whole when the two texts differ past the diff’s bound', () => {
    const before = Array.from({ length: 1500 }, (_, i) => `old ${i}`).join('\n') + '\n';
    const after = Array.from({ length: 1500 }, (_, i) => `new ${i}`).join('\n') + '\n';
    const started = performance.now();
    const answer = proposedChange('Write', { file_path: '/w/a.txt', content: `head\n${after}` }, text(`head\n${before}`));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(answer.kind === 'diff' && answer.hunks.length).toBe(1);
    const lines = answer.kind === 'diff' ? answer.hunks[0]!.lines : [];
    expect(lines[0]).toBe(' head');
    expect(lines.slice(1, 1501).every((l) => l.startsWith('-old '))).toBe(true);
    expect(lines.slice(1501).every((l) => l.startsWith('+new '))).toBe(true);
    expect(lines).toHaveLength(3001);
  });
});
