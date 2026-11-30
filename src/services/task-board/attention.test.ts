// The board's items on the spine (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, M3's Proves "The
// feed"): projected from the watch's reads and the index's changes into each app session's list, an unreadable board
// leaving the marks as they were, an archive clearing a session's items and an unarchive bringing them back, and, over
// the real attention service, nothing restored from its store at a start. The tasks are the pin's examples; the watch and
// the index are the test's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { BoardSnapshotSchema, type BoardSnapshot, type BoardTask } from '@shared/task-board/model';
import { feedBoardItems } from './attention';

const LIST = BoardSnapshotSchema.parse(JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/task-board/set/examples/list.json'), 'utf8')));
const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // t1's
const OTHER = '5eed0000-0000-4000-8000-0000000000c2';
const APP = 'app-board-1' as AppSessionId;
const OTHER_APP = 'app-board-2' as AppSessionId;
const t1 = LIST.tasks.find((task) => task.id === 't1')!;
const blocking = (id: string, session = ASKER): BoardTask => ({ ...t1, id, target: { ...t1.target, session } });
const board = (seq: number, ...tasks: BoardTask[]): BoardSnapshot => ({ v: 1, seq, tasks });

function scene(first: BoardSnapshot | null = null) {
  const readers = new Set<(snapshot: BoardSnapshot | null) => void>();
  const changes = new Set<(appSessionId: AppSessionId) => void>();
  const index = new Map<string, { appSessionId: AppSessionId; archived: boolean }>([[ASKER, { appSessionId: APP, archived: false }], [OTHER, { appSessionId: OTHER_APP, archived: false }]]);
  const sets: [AppSessionId, string[]][] = [];
  const lists = new Map<AppSessionId, string[]>();
  const off = feedBoardItems(
    { snapshot: () => first, onRead: (listener) => (readers.add(listener), () => void readers.delete(listener)) },
    (appSessionId, items: AttentionItem[]) => {
      const ids = items.map((item) => item.id);
      sets.push([appSessionId, ids]);
      lists.set(appSessionId, ids);
    },
    {
      byEngineId: (engine) => index.get(engine)?.appSessionId ?? null,
      archived: (appSessionId) => [...index.values()].some((entry) => entry.appSessionId === appSessionId && entry.archived),
      onChange: (listener) => (changes.add(listener), () => void changes.delete(listener)),
    },
  );
  return {
    sets, lists, off,
    read: (snapshot: BoardSnapshot | null) => readers.forEach((listener) => listener(snapshot)),
    archive: (engine: string, archived: boolean) => {
      const entry = index.get(engine)!;
      entry.archived = archived;
      changes.forEach((listener) => listener(entry.appSessionId));
    },
    listening: () => readers.size + changes.size,
  };
}

describe('feedBoardItems', () => {
  it('projects the watch’s snapshot at its start and at every read, setting a session’s list only when it changed, and clearing a session that has none left', () => {
    const s = scene(board(3, blocking('t1')));
    expect(s.sets).toEqual([[APP, ['board:t1']]]);
    s.read(board(4, blocking('t1'), blocking('t4', OTHER)));
    expect(s.sets.slice(1)).toEqual([[OTHER_APP, ['board:t4']]]);
    s.read(board(5, blocking('t1'), blocking('t4', OTHER))); // a write that changed no task of theirs
    expect(s.sets).toHaveLength(2);
    s.read(board(6, { ...blocking('t1'), state: 'done' }, blocking('t4', OTHER)));
    expect(s.sets.slice(2)).toEqual([[APP, []]]);
    expect(s.lists).toEqual(new Map([[APP, []], [OTHER_APP, ['board:t4']]]));
  });

  it('leaves the marks as they were while the board cannot be read, and goes on from the next read', () => {
    const s = scene();
    s.read(board(3, blocking('t1')));
    s.read(null);
    s.read(null);
    expect(s.sets).toEqual([[APP, ['board:t1']]]);
    s.read(board(4));
    expect(s.lists.get(APP)).toEqual([]);
  });

  it('clears an archived session’s items, and an unarchive brings them back, with no read between', () => {
    const s = scene();
    s.read(board(3, blocking('t1')));
    s.archive(ASKER, true);
    expect(s.lists.get(APP)).toEqual([]);
    s.archive(ASKER, false);
    expect(s.lists.get(APP)).toEqual(['board:t1']);
    expect(s.sets).toEqual([[APP, ['board:t1']], [APP, []], [APP, ['board:t1']]]);
  });

  it('marks nothing before the first read, or ever while the board is off and never read', () => {
    const s = scene();
    s.archive(ASKER, false);
    expect(s.sets).toEqual([]);
  });

  it('stops listening when stopped, and sets nothing then', () => {
    const s = scene(board(3, blocking('t1')));
    s.off();
    expect(s.listening()).toBe(0);
    expect(s.sets).toEqual([[APP, ['board:t1']]]);
  });
});
