// What waits for the person, out of the window's stores: each thing once, and only what they can settle now.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, AttentionId, ProjectId, SessionId } from '@shared/graph/ids';
import type { AttentionItem } from '@shared/graph/attention';
import { boardItemsOf } from '@shared/attention/board-item';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { CLASH, NOTICES, sheetOf } from '../sheet/test-support/questions';
import { useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { resetTaskBoardStore, useTaskBoard } from '../stores/task-board';
import { pinTask } from '../task-board/test-support/pin';
import { resetShellStores } from '../test-support/shell-stores';
import { coveredNow } from '../triage/places';
import { useTriage } from '../triage/store';
import { NO_PROJECT } from './model';
import { connectInboxWaiting, useInboxWaiting } from './waiting';

const ASKS = at('asks' as AppSessionId);
const STOPPED = at('stopped' as AppSessionId);
const T = '2026-12-25T10:00:00.000Z';
let off: () => void;

const attention = (...items: AttentionItem[]) => useAttention.getState().applySnapshot(items, TEST_MACHINE);
const onSheet = (id: AppSessionId, ...questions: Parameters<typeof sheetOf>[0]) => sheetItemsOf(id, sheetOf(questions)).map((one) => ({ ...one, id: addressOf(TEST_MACHINE, one.id) }));
const board = (...open: ReturnType<typeof pinTask>[]) => useTaskBoard.setState({ state: { on: true, seq: 1, counts: null, why: null, wakesMaws: false }, open });
const task = (id: string, over: Parameters<typeof pinTask>[0] = {}) => pinTask({ id, title: id, deferred: null, class: 'needed', ...over });
const waiting = () => {
  vi.advanceTimersByTime(100);
  return useInboxWaiting.getState().items.map((one) => `${one.kind} ${one.title}${one.count > 1 ? ` ×${one.count}` : ''}`);
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(T) + 60_000 });
  resetShellStores();
  resetTaskBoardStore();
  const ids = [ASKS, STOPPED];
  useSessions.setState({
    loaded: true,
    records: new Map(ids.map((id) => [id, record(id, { title: { text: id === ASKS ? 'asks' : 'stopped', source: 'user' }, engineSessionId: (id === ASKS ? pinTask().target.session : 'eng') as SessionId })])),
    digests: new Map(ids.map((id) => [id, digest(id)])),
  });
  off = connectInboxWaiting(TEST_MACHINE);
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

describe('what waits', () => {
  it('is each thing once: a sheet’s questions together, a request by its session, a blocking task by the board and not by the session it stops', () => {
    const blocking = task('t1', { class: 'blocking' });
    const marks = [...boardItemsOf({ v: 1, seq: 1, tasks: [blocking] }, () => ASKS).values()].flat().map((one) => ({ ...one, id: addressOf(TEST_MACHINE, one.id) }));
    attention(...onSheet(ASKS, CLASH, NOTICES), ...marks, item(STOPPED, 'permission', T), item(STOPPED, 'plan', T));
    board(blocking, task('t2'));
    expect(waiting().sort()).toEqual(['questions asks ×2', 'stopped stopped', 'task t1', 'task t2']);
    expect(useInboxWaiting.getState().items.find((one) => one.kind === 'stopped')).toMatchObject({ more: 1 });
  });

  it('leaves out a task put off, and a request the person put away with its session', () => {
    attention(item(STOPPED, 'permission', T));
    board(task('t1', { deferred: { seq: 2, at: T, until: '2099-01-01', text: '', outcome: 't1.1' } }));
    expect(waiting()).toEqual(['stopped stopped']);
    useTriage.setState({ entries: new Map([[STOPPED, { state: 'snoozed', until: null, at: T, covers: coveredNow(STOPPED), revision: 1, undoable: true } as never]]) });
    expect(waiting()).toEqual([]);
  });

  it('has a task on a Mac whose tasks are not here among the tasks, by the mark on its session, and never as a question', () => {
    const there = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    useSessions.setState({ listed: new Map([[there, { ...remoteRow(OTHER_MACHINE, 'far'), appId: there } as never]]) });
    const marks = [...boardItemsOf({ v: 1, seq: 1, tasks: [task('t7', { class: 'blocking' })] }, () => there).values()].flat().map((one) => ({ ...one, id: addressOf(OTHER_MACHINE, one.id) }));
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [...marks, { ...item(there, 'permission', T), id: addressOf(OTHER_MACHINE, 'one' as AttentionId) }], greyed: false } as never);
    expect(waiting().sort()).toEqual(['stopped far', 'task t7']);
    expect(useInboxWaiting.getState().items.find((one) => one.kind === 'stopped')).toMatchObject({ more: 0 });
  });

  it('says how many wait on a Mac that is offline, and counts none of them', () => {
    const there = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    useSessions.setState({ listed: new Map([[there, { ...remoteRow(OTHER_MACHINE, 'far'), appId: there } as never]]) });
    const theirs = (greyed: boolean) => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [{ ...item(there, 'permission', T), id: addressOf(OTHER_MACHINE, 'one' as AttentionId) }], greyed } as never);
    theirs(false);
    expect(waiting()).toEqual(['stopped far']);
    theirs(true);
    expect(waiting()).toEqual([]);
    expect(useInboxWaiting.getState().away).toMatchObject([{ n: 1 }]);
  });
});

it('files a task the same for the count and for the board, once its session has its engine id', () => {
  const own = project(at('orchard' as ProjectId), 0, { org: { key: 'folder:orchard' as OrgKey, name: 'orchard', source: 'folder', smnsId: null } });
  useSessions.setState((s) => ({ projects: new Map([[own.id, own]]), records: new Map(s.records).set(STOPPED, { ...s.records.get(STOPPED)!, projectId: own.id, engineSessionId: null }) }));
  const asked = task('t9', { project: null });
  const one = { ...asked, target: { ...asked.target, session: 'bound' } };
  board(one);
  waiting();
  useSessions.setState((s) => ({ records: new Map(s.records).set(STOPPED, { ...s.records.get(STOPPED)!, engineSessionId: 'bound' as SessionId }) }));
  waiting();
  const { items, ofTask } = useInboxWaiting.getState();
  expect(items[0]!.project).not.toBe(NO_PROJECT);
  expect(ofTask(one, TEST_MACHINE)).toBe(items[0]!.project);
});
