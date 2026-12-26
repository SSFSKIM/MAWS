// The Inbox's rules over its items: whose place an item keeps while the list is read, and which project it is filed under.
import { describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { OrgKey } from '@shared/machine/org-key';
import { project } from '../../../../test/support/builders';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { selectOrgIndex } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import { byWait, filerOf, foldAt, NO_PROJECT, projectRows, stand, type QuestionsItem, type WaitingItem } from './model';

const item = (id: string, since: number, over: Partial<QuestionsItem> = {}): WaitingItem => ({ kind: 'questions', id, project: NO_PROJECT, since, count: 1, mac: null, session: id as AppSessionId, sheet: id, title: id, asks: id, ...over });
const task = (id: string, since: number, blocking = false): WaitingItem => ({ kind: 'task', id, project: NO_PROJECT, since, count: 1, mac: null, session: null, task: null, stub: null, key: id, title: id, asker: null, blocking });
const drawn = (list: ReturnType<typeof stand>) => list.map((entry) => (entry.settled ? `(${entry.item.id})` : entry.item.id));
const NOTHING = { seen: new Set<string>(), typing: null };

describe('the list while it is read', () => {
  it('has the blocking tasks first, then the questions, the longest wait first, then the other tasks, the newest first', () => {
    expect([task('old', 1), item('later', 3), task('new', 9), item('first', 2), task('blocks', 8, true)].sort(byWait).map(({ id }) => id)).toEqual(['blocks', 'first', 'later', 'new', 'old']);
  });

  it('folds the tasks after the third, never one alone, and puts none that is drawn behind the line when another comes', () => {
    const list = (...items: WaitingItem[]) => stand([], items, NOTHING);
    const five = [item('q', 1), task('e', 5), task('d', 4), task('c', 3), task('b', 2), task('a', 1)];
    const none = new Set<string>();
    expect(foldAt(list(...five), none)).toBe(4);
    expect(foldAt(list(...five.slice(0, 5)), none), 'the fourth, alone, is drawn').toBe(5);
    expect(foldAt(list(task('f', 6), ...five), new Set(['q', 'e', 'd', 'c'])), 'a newer one stands above the three').toBe(5);
    expect(foldAt(list(...five.filter(({ id }) => id !== 'd')), new Set(['q', 'e', 'c'])), 'one that left makes room').toBe(5);
  });

  it('keeps the place of what was settled in sight, and drops what was settled out of it', () => {
    const before = stand([], [item('a', 1), item('b', 2), item('c', 3)], NOTHING);
    const seen = { seen: new Set(['a']), typing: null };
    const after = stand(before, [item('c', 3)], seen);
    expect(drawn(after)).toEqual(['(a)', 'c']);
    expect(drawn(stand(after, [item('a', 1), item('c', 3)], seen)), 'asked again, it waits where it stood').toEqual(['a', 'c']);
  });

  it('puts a newcomer at its place, but never above what is being typed in', () => {
    const before = stand([], [item('b', 2), item('c', 3)], NOTHING);
    const now = [item('a', 1), item('b', 2), item('c', 3)];
    expect(drawn(stand(before, now, NOTHING))).toEqual(['a', 'b', 'c']);
    expect(drawn(stand(before, now, { seen: new Set(['b', 'c']), typing: 'b' }))).toEqual(['b', 'a', 'c']);
  });
});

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

  it('stands first while it owes something, else by its last word, two of sminos’s in one row', () => {
    const told = (id: string, name: string | null, unread: number, lastAt: string) => ({ id, name, folder: null, unread, lastAt, stamp: lastAt });
    const rows = projectRows(
      [item('q', 5, { project: 'sminos:p-late', count: 3 })],
      [told('p-new', 'New', 0, '2026-12-25T10:00:00.000Z'), told(SMINOS, 'orchard', 2, '2026-12-24T10:00:00.000Z'), told('p-chat', 'chat', 1, '2026-12-23T10:00:00.000Z'), told('none', null, 1, '2026-12-22T10:00:00.000Z')],
      filer,
    );
    expect(rows.map(({ key, waiting, unread }) => [key, waiting, unread])).toEqual([
      [filer.ofSminos(SMINOS, null), 0, 2],
      [NO_PROJECT, 0, 2],
      ['sminos:p-late', 3, 0],
      ['sminos:p-new', 0, 0],
    ]);
  });
});
