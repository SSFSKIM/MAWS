// Which project what waits and what was said is filed under.
import { describe, expect, it } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import type { OrgKey } from '@shared/machine/org-key';
import { project } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { selectOrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { filerOf, NO_PROJECT, projectRows } from './model';

describe('the project something is filed under', () => {
  const SMINOS = 'p-orchard';
  const records = [
    project(at('one'), 0, { name: 'orchard', directory: '/work/orchard', org: { key: 'remote:example.org/orchard' as OrgKey, name: 'orchard', source: 'remote', smnsId: SMINOS } }),
    project(at('two'), 1, { name: 'orchard', directory: '/work/orchard-2', org: { key: 'remote:example.org/orchard' as OrgKey, name: 'orchard', source: 'remote', smnsId: SMINOS } }),
    project(at('chat'), 2, { name: 'chat', directory: '/Users/me/MAWS/2026-12-25-abcd', org: { key: 'folder:chat' as OrgKey, name: 'chat', source: 'folder', smnsId: 'p-chat' } }),
  ];
  const filer = filerOf(selectOrgIndex({ ...useSessions.getState(), projects: new Map(records.map((one) => [one.id as ProjectId, one])) }, TEST_MACHINE));

  it('is the app’s own row, whichever of its two names it came by; a chat’s own folder is none', () => {
    const row = filer.ofSminos(SMINOS, 'orchard');
    expect(filer.ofRow('remote:example.org/orchard' as OrgKey)).toBe(row);
    expect(row).not.toBe(NO_PROJECT);
    expect([filer.ofSminos('p-chat', 'chat'), filer.ofSminos(null, null), filer.ofSminos('p-unknown', null)]).toEqual([NO_PROJECT, NO_PROJECT, NO_PROJECT]);
    expect(filer.ofSminos('p-unknown', 'Elsewhere')).toBe('sminos:p-unknown');
    expect(filer.ofPlace({ id: 'folder:one', name: 'orchard', folder: at('one') as ProjectId }), 'messages filed by their session’s folder').toBe(row);
  });

  it('stands first while it has something unread to the person, else by its last word, two of sminos’s in one row, a member’s apart', () => {
    const told = (id: string, name: string | null, unread: number, lastAt: string) => ({ id, name, folder: null, unread, lastAt, stamp: lastAt });
    const rows = projectRows(
      [told('p-new', 'New', 3, '2026-12-25T10:00:00.000Z'), told(SMINOS, 'orchard', 2, '2026-12-24T10:00:00.000Z'), told('p-chat', 'chat', 1, '2026-12-23T10:00:00.000Z'), told('none', null, 1, '2026-12-22T10:00:00.000Z')],
      filer,
      new Map([['p-new', 3], [SMINOS, 1]]),
    );
    expect(rows.map(({ key, unread, inside }) => [key, unread, inside])).toEqual([
      [filer.ofSminos(SMINOS, null), 1, 1],
      [NO_PROJECT, 2, 0],
      ['sminos:p-new', 0, 3],
    ]);
  });
});
