// mawsd's side of the board's kind (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T2, T6; M2's "What it
// proves"): the calls the engine makes while nothing moves load no spine and run no command, the stamp moves with the
// store's file, the date and the wake switch, the calls that run a command load the spine as an event and answer a
// failure, never a throw, and the switch is off for good in a profile where it was once on.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpineRoot } from '../services/spine-root';
import type { TaskBoardFiles, TaskBoardStore } from '../services/task-board/service';
import { boardStamp } from '../services/task-board/stamp';
import { STORE_TASKS_DEFAULT_ON, STORE_TASKS_MARKER, taskExtras, taskSource, type TaskSeamOwn } from './task-store-seam';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-task-seam-'));
  scratch.push(dir);
  return dir;
};

type Board = Partial<TaskBoardStore & Pick<TaskBoardFiles, 'file'> & { setVersion(): Promise<number | null> }>;
function spineOf(taskBoard: Board | 'refused' | 'none') {
  const ensure = vi.fn((reason: string) => {
    void reason;
    if (taskBoard === 'refused') return Promise.reject(new Error('refused'));
    return Promise.resolve((taskBoard === 'none' ? {} : { taskBoard }) as unknown as SpineRoot);
  });
  return { ensure };
}
/** A home with a store's file in it. */
function homeWithStore(text = '{"v":1}'): string {
  const home = tempDir();
  mkdirSync(join(home, 'tasks'), { recursive: true });
  writeFileSync(join(home, 'tasks', 'state.json'), text);
  return home;
}
function own(home: string | null, overrides: Partial<TaskSeamOwn> = {}): TaskSeamOwn {
  return { home: async () => home, boardOn: async () => true, wakeOn: async () => true, profile: tempDir(), today: () => '2026-12-05', ...overrides };
}

describe('taskSource, what it makes without the spine', () => {
  it('stamps the store’s file, the date and the wake switch, moves when any of them does, and loads no spine', async () => {
    const home = homeWithStore();
    let today = '2026-12-05';
    const spine = spineOf({});
    const source = taskSource(spine, own(home, { today: () => today }));
    const first = await source.stamp();
    expect(first).toBe(`${await boardStamp(home)}|2026-12-05|wakes`);
    expect(await source.stamp()).toBe(first); // nothing moved
    // The store's file replaced, as the door replaces it: a new inode
    writeFileSync(join(home, 'tasks', 'next.json'), '{"v":1}');
    renameSync(join(home, 'tasks', 'next.json'), join(home, 'tasks', 'state.json'));
    const replaced = await source.stamp();
    expect(replaced).not.toBe(first);
    today = '2026-12-06';
    const turned = await source.stamp();
    expect(turned).not.toBe(replaced);
    expect(turned!.endsWith('|2026-12-06|wakes')).toBe(true);
    // The wake switch's answer, asked once a source: another answer is another stamp
    const unwoken = await taskSource(spine, own(home, { today: () => today, wakeOn: async () => false })).stamp();
    expect(unwoken).not.toBe(turned);
    expect(spine.ensure).not.toHaveBeenCalled();
  });

  it('stamps a home with no store as a stamp, and no home as null', async () => {
    const empty = tempDir();
    expect(await taskSource(spineOf({}), own(empty)).stamp()).toBe('-|2026-12-05|wakes');
    expect(await taskSource(spineOf({}), own(null)).stamp()).toBeNull();
  });

  it('asks each switch once, and the home once', async () => {
    const home = homeWithStore();
    const switches = { home: vi.fn(async () => home), boardOn: vi.fn(async () => false), wakeOn: vi.fn(async () => true) };
    const source = taskSource(spineOf({}), { ...own(home), ...switches });
    expect([await source.on(), await source.on(), await source.wakes(), await source.wakes()]).toEqual([false, false, true, true]);
    await source.stamp();
    await source.stamp();
    expect([switches.boardOn.mock.calls.length, switches.wakeOn.mock.calls.length, switches.home.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it('words the store’s file as the stamp does, by a synchronous stat once the home is known; null before', async () => {
    const home = homeWithStore();
    const source = taskSource(spineOf({}), own(home));
    expect(source.statNow()).toBeNull();
    const stamp = await source.stamp();
    expect(source.statNow()).toBe(await boardStamp(home));
    expect(stamp!.startsWith(`${source.statNow()}|`)).toBe(true);
    rmSync(join(home, 'tasks', 'state.json'));
    expect(source.statNow()).toBe('-');
  });

  it('follows the store’s directory, and stops', async () => {
    const home = homeWithStore();
    const spine = spineOf({});
    const changed = vi.fn();
    const stop = taskSource(spine, own(home)).watch(changed);
    await new Promise((resolve) => setTimeout(resolve, 100)); // the home found and the watch armed
    writeFileSync(join(home, 'tasks', 'next.json'), '{"v":2}');
    renameSync(join(home, 'tasks', 'next.json'), join(home, 'tasks', 'state.json'));
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 5_000 });
    stop();
    expect(spine.ensure).not.toHaveBeenCalled();
    // A watch stopped before the home is found never starts
    let give: (home: string) => void = () => {};
    const late = vi.fn();
    taskSource(spine, own(home, { home: () => new Promise<string>((resolve) => (give = resolve)) })).watch(late)();
    give(home);
    writeFileSync(join(home, 'tasks', 'state.json'), '{"v":3}');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(late).not.toHaveBeenCalled();
  });
});

describe('taskSource, what it asks of the board’s service', () => {
  it('loads the spine as an event for each, and hands the service’s answers on', async () => {
    const tasks = [{ id: 't1', future: ['kept'] }];
    const board: Board = {
      whole: vi.fn(async () => ({ ok: true as const, seq: 4, set: 8, tasks })),
      setVersion: vi.fn(async () => 7),
      handLine: vi.fn(async () => ({ ran: true as const, code: 0, printed: [{ key: 'k' }] })),
      file: vi.fn(async () => ({ ok: true as const, kind: 'image/png' as const, bytes: 3, content: 'AAAA' })),
    };
    const spine = spineOf(board);
    const source = taskSource(spine, own(null));
    expect(await source.whole()).toEqual({ seq: 4, set: 8, tasks });
    expect(await source.doorSet()).toBe(7);
    expect(await source.hand('{"v":1}')).toEqual({ ran: true, code: 0, printed: [{ key: 'k' }] });
    expect(await source.file('ab', 0, 3)).toEqual({ ok: true, kind: 'image/png', bytes: 3, content: 'AAAA' });
    expect(board.handLine).toHaveBeenCalledWith('{"v":1}');
    expect(board.file).toHaveBeenCalledWith('ab', 0, 3);
    expect(spine.ensure.mock.calls).toEqual([['event'], ['event'], ['event'], ['event']]);
  });

  it('answers a failure, never a throw, while the spine cannot be loaded, lacks the board, or the service fails', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    for (const spine of [spineOf('refused'), spineOf('none'), spineOf({ whole: boom, setVersion: boom, handLine: boom, file: boom })]) {
      const source = taskSource(spine, own(null));
      expect(await source.whole()).toBeNull();
      expect(await source.doorSet()).toBeNull();
      expect(await source.hand('{}')).toMatchObject({ ran: false, why: expect.any(String) });
      expect(await source.file('ab', 0, 1)).toEqual({ ok: false, why: 'failed' });
    }
    const unread = taskSource(spineOf({ whole: async () => ({ ok: false as const, why: 'old-sminos' as const, detail: 'x' }) }), own(null));
    expect(await unread.whole()).toBeNull();
  });
});

// T2: the switch, read once where the daemon builds the endpoint's extras.
describe('taskExtras', () => {
  const marker = (profile: string) => join(profile, STORE_TASKS_MARKER);

  it('hands nothing over and writes nothing where MAWS_STORE_TASKS is unset and the kind was never on here', () => {
    expect(STORE_TASKS_DEFAULT_ON).toBe(false);
    const seam = own(null);
    const log = vi.fn();
    expect(taskExtras(spineOf({}), seam, {}, log)).toEqual({});
    expect(existsSync(marker(seam.profile))).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it('on `1` writes the marker, empty, and hands the source over, on', () => {
    const seam = own(null);
    const extras = taskExtras(spineOf({}), seam, { MAWS_STORE_TASKS: '1' }, vi.fn());
    expect(extras.tasks).toMatchObject({ on: true, source: expect.objectContaining({ whole: expect.any(Function), stamp: expect.any(Function) }) });
    expect(readFileSync(marker(seam.profile), 'utf8')).toBe('');
  });

  it('on `0`, or unset where the marker stands, hands the source over, off, and writes no marker', () => {
    const fresh = own(null);
    expect(taskExtras(spineOf({}), fresh, { MAWS_STORE_TASKS: '0' }, vi.fn()).tasks).toMatchObject({ on: false });
    expect(existsSync(marker(fresh.profile))).toBe(false);
    const once = own(null);
    taskExtras(spineOf({}), once, { MAWS_STORE_TASKS: '1' }, vi.fn());
    expect(taskExtras(spineOf({}), once, {}, vi.fn()).tasks).toMatchObject({ on: false });
    expect(taskExtras(spineOf({}), once, { MAWS_STORE_TASKS: '0' }, vi.fn()).tasks).toMatchObject({ on: false });
    expect(taskExtras(spineOf({}), once, { MAWS_STORE_TASKS: '1' }, vi.fn()).tasks).toMatchObject({ on: true });
  });

  it('takes any other value as unset, and says so once', () => {
    const seam = own(null);
    const log = vi.fn();
    expect(taskExtras(spineOf({}), seam, { MAWS_STORE_TASKS: 'yes' }, log)).toEqual({});
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain('MAWS_STORE_TASKS');
    taskExtras(spineOf({}), seam, { MAWS_STORE_TASKS: '1' }, vi.fn());
    expect(taskExtras(spineOf({}), seam, { MAWS_STORE_TASKS: 'true' }, vi.fn()).tasks).toMatchObject({ on: false });
  });

  it('loads no spine to decide', () => {
    const spine = spineOf({});
    taskExtras(spine, own(null), { MAWS_STORE_TASKS: '1' }, vi.fn());
    expect(spine.ensure).not.toHaveBeenCalled();
  });
});
