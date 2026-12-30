// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M4; decision 18; B6): ⌘K's Recent
// with nothing typed, from the window's opened list (`keymap/visits.ts`): newest first, eight at most, sessions and
// artifacts mixed, filled with the sessions most recently active; an artifact is drawn by the row `library.get` answers.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { record } from '../../../../test/support/builders';
import type { Opened } from '../keymap/visits';
import { artifactId, libraryRow } from '../test-support/remote-artifacts';
import { artifactKey, recentRows } from './recent';

const S = (id: string) => at(id) as AppSessionId;
const session = (id: string): Opened => ({ kind: 'session', appSessionId: S(id) });
const artifact = (n: number, machine = TEST_MACHINE): Opened => ({ kind: 'artifact', artifactId: artifactId(n), machine });
const records = (...ids: string[]) => new Map(ids.map((id) => [S(id), record(S(id))] as const));
const ids = (rows: ReturnType<typeof recentRows>['rows']) => rows.map((row) => (row.kind === 'session' ? row.record.appId : row.kind === 'listed' ? row.listed.appId : `${row.machine}:${row.row.title}`));

describe('Recent', () => {
  it('draws an artifact by the row its machine answered; one that no longer exists is not listed, nor one not yet answered, which is asked', () => {
    const notes = libraryRow(1, { title: 'Launch notes' });
    const there = libraryRow(3, { title: 'Field report' });
    const answered = new Map<string, LibraryRow | null>([
      [artifactKey(TEST_MACHINE, artifactId(1)), notes],
      [artifactKey(TEST_MACHINE, artifactId(2)), null], // gone
      [artifactKey(OTHER_MACHINE, artifactId(3)), there],
    ]);
    const opened = [artifact(1), artifact(2), session('s1'), artifact(3, OTHER_MACHINE), artifact(4), artifact(3)];
    const { rows, ask } = recentRows({ opened, records: records('s1'), activity: () => 0, answered });
    expect(ids(rows)).toEqual([`${TEST_MACHINE}:Launch notes`, S('s1'), `${OTHER_MACHINE}:Field report`]); // the control: the same read lists the ones that exist
    expect(rows[0]).toEqual({ kind: 'artifact', artifactId: artifactId(1), machine: TEST_MACHINE, row: notes });
    expect(ask).toEqual([artifact(4), artifact(3)]); // not answered yet; the third on this Mac is another artifact than the third on the other machine
  });
});
