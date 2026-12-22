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

type Board = Partial<TaskBoardStore & Pick<TaskBoardFiles, 'file' | 'linked'> & { setVersion(): Promise<number | null> }>;
const HOME = join(tmpdir(), 'maws-task-seam-home.test'); // a home named and never opened: the service's own is a stand-in's
/** A spine whose board's service is `taskBoard`, run under `home` (`rejects`: a home that could not be found). */
function spineOf(taskBoard: Board | 'refused' | 'none', home: string | 'rejects' = HOME) {
  const taskBoardHome = () => (home === 'rejects' ? Promise.reject(new Error('no home')) : Promise.resolve(home));
  const ensure = vi.fn((reason: string) => {
    void reason;
    if (taskBoard === 'refused') return Promise.reject(new Error('refused'));
    return Promise.resolve((taskBoard === 'none' ? {} : { taskBoard, taskBoardHome }) as unknown as SpineRoot);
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
    expect(first).toBe(`${await boardStamp(home)}|-|2026-12-05|wakes`);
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

  // The hosted store's H8 (T1): a delivery writes nothing of the store, so without this a task's outcome reads owed on the hub
  it('moves when sminos writes a receipt of a delivery, the store’s file untouched, and the synchronous look does not', async () => {
    const home = homeWithStore();
    const spine = spineOf({});
    const source = taskSource(spine, own(home));
    const first = await source.stamp();
    const file = source.statNow();
    const delivered = join(home, 'projects', 'project-one', 'delivered');
    mkdirSync(delivered, { recursive: true });
    writeFileSync(join(delivered, 'asker.notices.json'), '{"v":1,"notices":{}}');
    const told = await source.stamp();
    expect(told).not.toBe(first);
    expect(await source.stamp()).toBe(told);
    expect(source.statNow()).toBe(file); // a press's last look and a file's upload go by the store's file alone
    expect(spine.ensure).not.toHaveBeenCalled();
  });

  it('stamps a home with no store as a stamp, and no home as null', async () => {
    const empty = tempDir();
    expect(await taskSource(spineOf({}), own(empty)).stamp()).toBe('-|-|2026-12-05|wakes');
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

  it('follows the store’s directory: a replace of the store’s file is told after any notice of the watch’s start; and stops', async () => {
    const home = homeWithStore();
    const spine = spineOf({});
    const changed = vi.fn();
    const stop = taskSource(spine, own(home)).watch(changed);
    try {
      // The home found, the watch armed, and any notice of its start told and settled, before the count is taken
      await new Promise((resolve) => setTimeout(resolve, 500));
      const before = changed.mock.calls.length;
      writeFileSync(join(home, 'tasks', 'next.json'), '{"v":2}');
      renameSync(join(home, 'tasks', 'next.json'), join(home, 'tasks', 'state.json'));
      await vi.waitFor(() => expect(changed.mock.calls.length).toBeGreaterThan(before), { timeout: 5_000 });
    } finally {
      stop();
    }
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
  it('loads the spine as an event for each, and hands the service’s answers on, the look among them', async () => {
    const tasks = [{ id: 't1', future: ['kept'] }];
    const board: Board = {
      whole: vi.fn(async () => ({ ok: true as const, seq: 4, set: 8, tasks })),
      setVersion: vi.fn(async () => 7),
      handLine: vi.fn(async (_text: string, stands: () => boolean) => (stands() ? { ran: true as const, code: 0, printed: [{ key: 'k' }] } : { ran: false as const, why: 'moved' })),
      file: vi.fn(async () => ({ ok: true as const, kind: 'image/png' as const, bytes: 3, content: 'AAAA' })),
      linked: vi.fn(async () => ({ ok: true as const, kind: 'text/plain' as const, bytes: 3, content: 'AAAA' })), // B9 (J11)
    };
    const spine = spineOf(board);
    const source = taskSource(spine, own(HOME));
    expect(await source.whole()).toEqual({ seq: 4, set: 8, tasks });
    expect(await source.doorSet()).toBe(7);
    expect(await source.hand('{"v":1}', () => true)).toEqual({ ran: true, code: 0, printed: [{ key: 'k' }] });
    expect(await source.hand('{"v":1}', () => false)).toEqual({ ran: false, why: 'moved' }); // the look, carried to the service's last step
    expect(await source.file('ab', 0, 3)).toEqual({ ok: true, kind: 'image/png', bytes: 3, content: 'AAAA' });
    expect(board.handLine).toHaveBeenCalledWith('{"v":1}', expect.any(Function));
    expect(board.file).toHaveBeenCalledWith('ab', 0, 3);
    expect(await source.linked('cd', 0, 3)).toEqual({ ok: true, kind: 'text/plain', bytes: 3, content: 'AAAA' });
    expect(board.linked).toHaveBeenCalledWith('cd', 0, 3);
    expect(spine.ensure.mock.calls).toEqual([['event'], ['event'], ['event'], ['event'], ['event'], ['event']]);
  });

  it('reads, presses and fetches nothing through a service under another sminos home than the stamp’s', async () => {
    const board: Board = { whole: vi.fn(), handLine: vi.fn(), file: vi.fn(), linked: vi.fn(), setVersion: vi.fn(async () => 7) };
    const elsewhere = join(tmpdir(), 'another-sminos-home.test');
    for (const seam of [own(HOME), own(null)]) {
      const source = taskSource(spineOf(board, elsewhere), seam);
      expect(await source.whole()).toBeNull();
      expect(await source.hand('{"v":1}', () => true)).toMatchObject({ ran: false });
      expect(await source.file('ab', 0, 3)).toEqual({ ok: false, why: 'failed' });
      expect(await source.linked('ab', 0, 3)).toEqual({ ok: false, why: 'failed' }); // B9 (J11): behind the guard `file` has
    }
    expect(await taskSource(spineOf(board, elsewhere), own(HOME)).hand('{"v":1}', () => true)).toEqual({ ran: false, why: 'moved' });
    expect(await taskSource(spineOf(board, 'rejects'), own(HOME)).hand('{"v":1}', () => true)).toEqual({ ran: false, why: 'moved' }); // a service whose home could not be found
    expect([board.whole, board.handLine, board.file, board.linked].map((call) => (call as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([0, 0, 0, 0]);
    expect(await taskSource(spineOf(board, elsewhere), own(HOME)).doorSet()).toBe(7); // the installed command's version, which no home changes
  });

  it('answers a failure, never a throw, while the spine cannot be loaded, lacks the board, or the service fails', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    for (const spine of [spineOf('refused'), spineOf('none'), spineOf({ whole: boom, setVersion: boom, handLine: boom, file: boom, linked: boom })]) {
      const source = taskSource(spine, own(HOME));
      expect(await source.whole()).toBeNull();
      expect(await source.doorSet()).toBeNull();
      expect(await source.hand('{}', () => true)).toMatchObject({ ran: false, why: expect.any(String) });
      expect(await source.file('ab', 0, 1)).toEqual({ ok: false, why: 'failed' });
      expect(await source.linked('ab', 0, 1)).toEqual({ ok: false, why: 'failed' });
    }
    const unread = taskSource(spineOf({ whole: async () => ({ ok: false as const, why: 'old-sminos' as const, detail: 'x' }) }), own(HOME));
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

  it('hands the source over off where the marker cannot be written, and says why by its code alone', () => {
    const seam = own(null, { profile: join(tempDir(), 'no-such-profile') }); // its directory is not there: the write fails
    const log = vi.fn();
    expect(taskExtras(spineOf({}), seam, { MAWS_STORE_TASKS: '1' }, log).tasks).toMatchObject({ on: false });
    expect(existsSync(marker(seam.profile))).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain('ENOENT');
    expect(log.mock.calls[0]![0]).not.toContain(seam.profile);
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
