import { describe, expect, it } from 'vitest';
import { record } from '../../../test/support/builders';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { knownSessionDirectories } from './directories';

describe('knownSessionDirectories', () => {
  const held = record('app-a', { directory: '/r/a', additionalDirectories: ['/r/docs'] });
  const worktree = record('app-w', { directory: '/r/b', worktree: { path: '/r/b-wt' } as never });
  const archived = record('app-x', { directory: '/r/x', archived: true });

  // P5 O3-C (reader R11): every record the spine's view holds, archived included; none while it holds none
  it('names every record of the spine’s view, archived included', () => {
    expect(knownSessionDirectories(fakeSpineView({ records: [held, worktree, archived] }))).toEqual(['/r/a', '/r/docs', '/r/b', '/r/b-wt', '/r/x']);
    expect(knownSessionDirectories(fakeSpineView({ unavailable: 'refused' }))).toEqual([]);
  });
});
