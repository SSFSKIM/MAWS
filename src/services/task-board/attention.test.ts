// The board's items on the spine (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, M3's Proves "The
// feed"): projected from the watch's reads and the index's changes into each app session's list, an unreadable board
// leaving the marks as they were, an archive clearing a session's items and an unarchive bringing them back, and, over
// the real attention service and index, nothing persisted and nothing fed by a load with the board off. The tasks are the
// pin's examples; the watch and the index are the test's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { BoardSnapshotSchema, type BoardSnapshot, type BoardTask } from '@shared/task-board/model';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { startAttentionService, type AttentionServiceDeps } from '../attention/service';
import { Index } from '../index/index';
import { feedBoardItems } from './attention';
import { watchBoard, type BoardWatch } from './watch';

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

// M3's review: over the real attention service and the real index, board items are published and never persisted, so a
// task moving between two records settles cleanly and a discovered record stays bare; a load with the board off feeds
// none, so its snapshot carries no mark another run left.
describe('feedBoardItems over the attention service and the index', () => {
  const ASKER_ID = ASKER as SessionId;
  const OTHER_ID = OTHER as SessionId;
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let logs: string[];
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    logs = [];
  });
  afterEach(() => {
    index.close();
    dir.dispose();
  });

  const load = (watch: Pick<BoardWatch, 'onRead' | 'snapshot'>) => {
    const service = startAttentionService({
      onState: (() => () => {}) as AttentionServiceDeps['onState'],
      onEvent: (() => () => {}) as AttentionServiceDeps['onEvent'],
      dispatch: async () => ({ ok: true as const, value: { event: null } }),
      store: index.attention,
      emit: () => true,
      register: () => {},
      log: (message) => logs.push(message),
    });
    const off = feedBoardItems(watch, (appSessionId, items) => service.setBoardItems(appSessionId, items), {
      byEngineId: (engine) => index.sessions.getByEngineId(engine as SessionId)?.appId ?? null,
      archived: (appSessionId) => index.sessions.get(appSessionId)?.archived === true,
      onChange: (listener) => index.sessions.onChange((record) => listener(record.appId)),
    });
    return {
      service,
      stop: () => (off(), service.stop()),
      marks: () => service.list().map((item) => [item.appSessionId, item.id]),
    };
  };
  const reading = () => {
    const readers = new Set<(snapshot: BoardSnapshot | null) => void>();
    return {
      watch: { snapshot: () => null, onRead: (listener: (snapshot: BoardSnapshot | null) => void) => (readers.add(listener), () => void readers.delete(listener)) },
      read: (snapshot: BoardSnapshot) => readers.forEach((listener) => listener(snapshot)),
    };
  };

  it('persists no item: a task moving to its target’s successor settles cleanly, and a discovered record’s engine id still binds', async () => {
    const asker = index.sessions.upsertFromSummary(summary({ sessionId: ASKER_ID })).record.appId; // discovered: bare
    const successor = index.sessions.upsertFromSummary(summary({ sessionId: OTHER_ID })).record.appId;
    const board$ = reading();
    const run = load(board$.watch);
    await run.service.ready;

    board$.read(board(3, blocking('t1')));
    expect(run.marks()).toEqual([[asker, 'board:t1']]);
    await expect(run.service.settled()).resolves.toBeUndefined();
    expect(await index.attention.list()).toEqual([]);

    board$.read(board(4, blocking('t1', OTHER))); // the `/clear`'s pair: t1's target is now the successor
    expect(run.marks()).toEqual([[successor, 'board:t1']]);
    await expect(run.service.settled()).resolves.toBeUndefined();

    board$.read(board(5, blocking('t1'))); // back on the discovered record, which a launch then binds
    await run.service.settled();
    const launched = index.sessions.createForLaunch({ directory: '/w', additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null } }).record.appId;
    expect(index.sessions.bindEngineId(launched, ASKER_ID).appId).toBe(launched);
    expect(index.sessions.get(asker)).toBeNull(); // yielded as bare
    expect(run.marks()).toEqual([[launched, 'board:t1']]);
    await expect(run.service.settled()).resolves.toBeUndefined();
    expect(await index.attention.list()).toEqual([]);
    run.stop();
    expect(logs).toEqual([]);
  });

  it('a load with the board off publishes no board item', async () => {
    index.sessions.upsertFromSummary(summary({ sessionId: ASKER_ID }));
    const board$ = reading();
    const first = load(board$.watch);
    await first.service.ready;
    board$.read(board(3, blocking('t1')));
    expect(first.marks()).toHaveLength(1);
    await first.service.settled();
    first.stop(); // the stop leaves the marks to the next load

    const off = watchBoard({ service: { board: async () => { throw new Error('an off board is never read'); } }, home: Promise.resolve(dir.path), on: Promise.resolve(false), wakes: () => false, emit: () => {} });
    const second = load(off);
    await second.service.ready;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.service.list()).toEqual([]);
    second.stop();
    off.stop();
    expect(logs).toEqual([]);
  });
});
