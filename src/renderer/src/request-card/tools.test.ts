// The permission card's first line by the tool's class (UX wave U1a, §D): what is asked, in the card's words.
import { describe, expect, it } from 'vitest';
import { permission, type PermissionEvent } from './test-requests';
import { askedLine, pathIn } from './tools';

const ask = (toolName: string, input: unknown, over: Partial<PermissionEvent> = {}) => askedLine(permission({ toolName, displayName: toolName, input, ...over }));

describe('the first line of a permission prompt', () => {
  it('counts the files when the call names several', () => {
    const input = { file_path: '/w/a.ts', edits: [{ file_path: '/w/b.ts', old_string: 'a', new_string: 'b' }, { file_path: '/w/c.ts', old_string: 'c', new_string: 'd' }] };
    expect(ask('MultiEdit', input)).toBe('Edit 3 files');
  });

  it('shows a path relative to the working folder when it lies inside it, else whole (M4, §I)', () => {
    expect(pathIn('/w/proj/src/a.ts', '/w/proj')).toBe('src/a.ts');
    expect(pathIn('/w/proj/src/a.ts', '/w/proj/')).toBe('src/a.ts');
    expect(pathIn('/w/project-two/a.ts', '/w/proj')).toBe('/w/project-two/a.ts');
    expect(pathIn('/w/proj', '/w/proj')).toBe('/w/proj');
    expect(pathIn('/elsewhere/a.ts', '/w/proj')).toBe('/elsewhere/a.ts');
    expect(pathIn('/w/proj/a.ts', null)).toBe('/w/proj/a.ts');
    expect(pathIn('/w/proj/a.ts', '')).toBe('/w/proj/a.ts'); // a record that names no folder
  });
});
