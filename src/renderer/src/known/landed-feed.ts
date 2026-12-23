// What ./landed.ts holds, taken from the reads other surfaces make: the pull requests' (the list, a view, the session
// list's marks), which the query cache keeps, and the board's store. It only listens.
import { pullKey } from '@shared/graph/pull-request';
import type { PullList, PullRow, PullStand, PullState, PullView } from '@shared/ipc/schema/pulls';
import { isDeferred, type BoardTask } from '@shared/task-board/model';
import { queryClient } from '../ipc/query';
import { standingOf, type Tone } from '../pulls/standing';
import { boardOnOf, useTaskBoard, type TaskBoardState } from '../stores/task-board';
import { useLanded, type LandedNow } from './landed';

const READS = new Set(['pulls.states', 'pulls.list', 'pulls.read']);
const FRESH_MS = 10 * 60_000; // past this a read no longer says how an open one's checks are
const BY_TONE: Record<Tone, LandedNow['state']> = { good: 'on', info: 'on', warn: 'needs', bad: 'bad', quiet: 'idle' };
const lowered = (words: string) => (/^[A-Z][a-z]/.test(words) && !words.startsWith('GitHub') ? words[0]!.toLowerCase() + words.slice(1) : words);

const ofState: Record<PullState, LandedNow> = {
  open: { state: 'idle', words: 'open' }, draft: { state: 'idle', words: 'draft' }, merged: { state: 'on', words: 'merged' }, closed: { state: 'off', words: 'closed' },
};
function ofRead(pull: PullRow | PullView): LandedNow {
  const checks = !Array.isArray(pull.checks) ? pull.checks : pull.checks.some(({ state }) => state === 'failed') ? 'failed' : pull.checks.some(({ state }) => state === 'running') ? 'running' : pull.checks.length > 0 ? 'passed' : null;
  if (pull.state === 'merged' || pull.state === 'closed') return ofState[pull.state];
  const { words, tone } = standingOf({ ...pull, checks });
  return { state: checks === 'running' && tone === 'quiet' ? 'working' : BY_TONE[tone], words: lowered(words) };
}

interface Read { value: LandedNow; plain: PullState | null; at: number }
export interface HeldRead { name: string; value: unknown; at: number }
/** How each pull request stands by the reads held, the newest word on each; a word on its checks that has aged is left out. */
export function pullsNow(reads: readonly HeldRead[], now: number): Map<string, LandedNow> {
  const found = new Map<string, Read>();
  const note = (key: string, read: Read) => {
    const known = found.get(key);
    // the marks' read says only that it is open, which a fresh look at its checks says better
    if (known !== undefined && read.plain === 'open' && known.plain === null && now - known.at < FRESH_MS && known.value.words !== 'merged' && known.value.words !== 'closed') return;
    found.set(key, read);
  };
  for (const { name, value, at } of reads.filter((read) => read.value !== null && read.value !== undefined).toSorted((a, b) => a.at - b.at)) {
    if (name === 'pulls.states') for (const stand of value as PullStand[]) note(pullKey(stand), { value: ofState[stand.state], plain: stand.state, at });
    else for (const pull of name === 'pulls.list' ? (value as PullList).rows : [value as PullView]) {
      const settled = pull.state === 'merged' || pull.state === 'closed';
      note(pullKey(pull), now - at < FRESH_MS || settled ? { value: ofRead(pull), plain: null, at } : { value: ofState[pull.state], plain: pull.state, at });
    }
  }
  return new Map([...found].map(([key, { value }]) => [key, value]));
}

const CLOSED: Record<Exclude<BoardTask['state'], 'open'>, LandedNow> = {
  done: { state: 'on', words: 'done' }, declined: { state: 'off', words: 'declined' }, withdrawn: { state: 'off', words: 'withdrawn' },
};
/** How each task stands by the board's reads held; an open one only while the snapshot is the board's last. */
export function tasksNow(board: Pick<TaskBoardState, 'state' | 'board' | 'closed' | 'tasks'>): Map<string, LandedNow> {
  const now = new Map<string, LandedNow>();
  if (!boardOnOf(board) || board.state?.on !== true) return now;
  const { seq } = board.state;
  const note = (task: BoardTask, current: boolean) => {
    if (task.state !== 'open') now.set(task.id, CLOSED[task.state]);
    else if (current) now.set(task.id, isDeferred(task) ? { state: 'idle', words: 'put off' } : { state: 'needs', words: 'waiting for you' });
  };
  for (const read of Object.values(board.tasks)) if (read.ok && read.task !== null) note(read.task, false);
  for (const read of [board.closed, board.board]) if (read?.ok) for (const task of read.board.tasks) note(task, seq === null || read.board.seq >= seq);
  return now;
}

const same = (a: ReadonlyMap<string, LandedNow>, b: ReadonlyMap<string, LandedNow>) => a.size === b.size && [...a].every(([key, one]) => b.get(key)?.words === one.words && b.get(key)?.state === one.state);

export function connectLanded(): () => void {
  const cache = queryClient.getQueryCache();
  const readPulls = () => {
    const reads = cache.findAll({ queryKey: ['maws'], predicate: ({ queryKey }) => READS.has(String(queryKey[1])) }).map(({ queryKey, state }) => ({ name: String(queryKey[1]), value: (state.data as { value?: unknown } | undefined)?.value, at: state.dataUpdatedAt }));
    const pulls = pullsNow(reads, Date.now());
    if (!same(useLanded.getState().pulls, pulls)) useLanded.setState({ pulls });
  };
  const readTasks = () => {
    const tasks = tasksNow(useTaskBoard.getState());
    if (!same(useLanded.getState().tasks, tasks)) useLanded.setState({ tasks });
  };
  readPulls();
  readTasks();
  const offPulls = cache.subscribe((event) => {
    if (READS.has(String(event.query.queryKey[1])) && (event.type === 'removed' || (event.type === 'updated' && event.action.type === 'success'))) readPulls();
  });
  const offTasks = useTaskBoard.subscribe((next, last) => {
    if (next.state !== last.state || next.board !== last.board || next.closed !== last.closed || next.tasks !== last.tasks) readTasks();
  });
  return () => {
    offPulls();
    offTasks();
  };
}
