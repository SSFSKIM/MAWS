import { EventEmitter } from 'node:events'; // E5: a window's webContents, as the unsaved-files tracker sees one
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineSessionStatus } from '@shared/engine/status';
import { record, status } from '../../../test/support/builders';
import { clientOf } from '../ipc/clients'; // E5: the page's ClientRef, as the router hands it

// Electron's `app` as the guard sees it: `before-quit` listeners, and `quit()` firing `before-quit` again, as it does.
const electron = vi.hoisted(() => {
  const listeners: ((event: { preventDefault(): void; defaultPrevented: boolean }) => void)[] = [];
  const app = {
    quits: 0,
    on(name: string, listener: (typeof listeners)[number]) {
      if (name === 'before-quit') listeners.push(listener);
      return app;
    },
    // What a quit attempt does: `before-quit` goes to every listener; the quit proceeds unless one prevented it.
    attempt(): boolean {
      const event = { defaultPrevented: false, preventDefault: () => (event.defaultPrevented = true) };
      for (const listener of listeners) listener(event);
      return !event.defaultPrevented;
    },
    quit() {
      if (app.attempt()) app.quits += 1;
    },
    reset() {
      listeners.length = 0;
      app.quits = 0;
    },
  };
  return { app };
});
vi.mock('electron', () => ({ app: electron.app, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: vi.fn() } })); // C12: the sessions feed's imports

const { fakeSpineView } = await import('../../../test/support/fake-spine-view');
const { askToLoseWords, askToQuit, busyReport, guardWindowClose, installQuitGuard, SAVE_ALL_BOUND_MS, trackUnsavedFiles } = await import('./quit-guard');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const FIRST = { round: 0, reasons: new Map() }; // E5: a flight's first question, no Save all before it

// The spine's view holding the given engine statuses (P5 O3-C reader R3; the read model's, from C4's index source and C3's
// statuses, in the product).
const modelWith = (statuses: EngineSessionStatus[]) => fakeSpineView({ records: statuses.map((s) => record(s.appSessionId)), statuses });
const noTerminals = { list: async () => [], foreground: async () => ({ busy: false }), hostGone: () => false };

function guard(model: ReturnType<typeof modelWith>, over: Partial<Parameters<typeof installQuitGuard>[1]> = {}) {
  const deps = {
    pty: noTerminals,
    ask: vi.fn(async (): Promise<'quit' | 'cancel' | 'save_all'> => 'cancel'),
    unsavedFiles: (): readonly string[] => [], // E5
    saveAll: vi.fn(async (): Promise<ReadonlyMap<string, string>> => new Map()), // E5
    ...over,
  };
  installQuitGuard(model, deps);
  return { deps };
}

beforeEach(() => electron.app.reset());

// C12 start: the busy report (C12 execution document, Interfaces "The quit question"; charter §3 P0 quit line, D8)
describe('the busy report', () => {
  it('asks every live terminal in parallel, and counts one that does not answer as busy', async () => {
    vi.useFakeTimers();
    try {
      const asked: string[] = [];
      const pty = {
        list: async () => [{ ptyId: 'a', alive: true }, { ptyId: 'b', alive: true }, { ptyId: 'c', alive: true }, { ptyId: 'dead', alive: false }],
        foreground: (id: string) => {
          asked.push(id);
          if (id === 'a') return Promise.resolve({ busy: true });
          if (id === 'b') return Promise.resolve({ busy: false });
          return new Promise<{ busy: boolean }>(() => {}); // c never answers
        },
        hostGone: () => false,
      };
      const report = busyReport(modelWith([]), pty);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual(['a', 'b', 'c']); // all at once, the exited one never
      await vi.advanceTimersByTimeAsync(2_000); // the probe bound
      expect(await report).toEqual({ midTurn: 0, backgroundWork: 0, busyTerminals: 2, terminalsUnknown: false, unsavedFiles: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  // review fix: a slow live pty host is not a gone one
  it('a list that does not answer from a live pty host is terminals of unknown state', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const silent = { list: () => new Promise<never>(() => {}), foreground: async () => ({ busy: false }), hostGone: () => false };
      const report = busyReport(modelWith([]), silent);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await report).toEqual({ midTurn: 0, backgroundWork: 0, busyTerminals: 1, terminalsUnknown: true, unsavedFiles: [] });
      const failed = { list: () => Promise.reject(new Error('timeout')), foreground: async () => ({ busy: false }), hostGone: () => false };
      expect(await busyReport(modelWith([]), failed)).toMatchObject({ busyTerminals: 1, terminalsUnknown: true, unsavedFiles: [] });
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});

// C12 start: the guard always holds the quit while the report is computed (the review rulings (7)), then quits at once
// unless a file is unsaved, and otherwise asks; C5's pins, restated over the report.
describe('the quit guard', () => {
  it('holds even with nothing busy, then quits without asking once the report is read', async () => {
    const { deps } = guard(modelWith([status('idle')]));
    expect(electron.app.attempt()).toBe(false); // before-quit must prevent synchronously
    await settle();
    expect(deps.ask).not.toHaveBeenCalled();
    expect(electron.app.quits).toBe(1);
  });

  it('asks about the unsaved files; Cancel keeps the app, and the next quit asks again', async () => {
    const { deps } = guard(modelWith([]), { unsavedFiles: () => ['/r/a.ts'] });
    expect(electron.app.attempt()).toBe(false);
    await settle();
    expect(deps.ask).toHaveBeenCalledExactlyOnceWith(['/r/a.ts'], FIRST);
    expect(electron.app.quits).toBe(0);
    expect(electron.app.attempt()).toBe(false);
    await settle();
    expect(deps.ask).toHaveBeenCalledTimes(2);
  });

  it('a second quit while the report or the question is under way is held without a second question', async () => {
    let answer!: (a: 'quit' | 'cancel') => void;
    const ask = vi.fn(() => new Promise<'quit' | 'cancel'>((resolve) => (answer = resolve)));
    guard(modelWith([]), { ask, unsavedFiles: () => ['/r/a.ts'] });
    expect(electron.app.attempt()).toBe(false);
    expect(electron.app.attempt()).toBe(false); // the report is still being computed
    await settle();
    expect(electron.app.attempt()).toBe(false); // the question is open
    expect(ask).toHaveBeenCalledOnce();
    answer('cancel');
    await settle();
    expect(electron.app.attempt()).toBe(false);
    await settle();
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

// review fix: nothing is decided on counts older than the terminal read
describe('the report is fresh when it decides', () => {
  it('a file dirtied while the terminals are read is asked about, not quit over', async () => {
    let answer!: (ptys: { ptyId: string; alive: boolean }[]) => void;
    const pty = { list: () => new Promise<{ ptyId: string; alive: boolean }[]>((resolve) => (answer = resolve)), foreground: async () => ({ busy: false }), hostGone: () => false };
    let files: string[] = [];
    const { deps } = guard(modelWith([]), { pty, unsavedFiles: () => files });
    electron.app.attempt();
    await settle();
    files = ['/r/a.ts']; // dirtied during the read
    answer([{ ptyId: 't', alive: true }]);
    await settle();
    await settle();
    expect(electron.app.quits).toBe(0);
    expect(deps.ask).toHaveBeenCalledExactlyOnceWith(['/r/a.ts'], FIRST);
  });
});

// C12 end

// E5 start: the quit guard names unsaved files (E5 execution document, Interfaces "The quit guard and unsaved files
// (M5)"; the owner's ruling of 2026-10-06). The renderer pushes each window's dirty file tabs; the report carries their
// union, the question offers Save all, Quit anyway and Cancel, and Save all asks every window to save before re-reading.
describe('unsaved files in the quit question', () => {
  it('answers Save all, Quit anyway and Cancel by the button pressed', async () => {
    const show = vi.fn().mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 }).mockResolvedValueOnce({ response: 2 });
    const files = ['/r/a.ts'];
    expect(await askToQuit(files, { env: {}, show })).toBe('save_all');
    expect(await askToQuit(files, { env: {}, show })).toBe('quit'); // Quit anyway
    expect(await askToQuit(files, { env: {}, show })).toBe('cancel');
  });

  it('Save all saves, re-reads the report and quits once nothing is unsaved', async () => {
    let files = ['/r/a.ts'];
    const saveAll = vi.fn(async () => ((files = []), new Map<string, string>()));
    const { deps } = guard(modelWith([]), { unsavedFiles: () => files, saveAll, ask: vi.fn(async () => 'save_all' as const) });
    electron.app.attempt();
    await settle();
    await settle();
    expect(saveAll).toHaveBeenCalledOnce();
    expect(deps.ask).toHaveBeenCalledOnce();
    expect(electron.app.quits).toBe(1);
  });

  it('Save all that leaves a file unsaved asks again naming it', async () => {
    const ask = vi.fn<(files: readonly string[]) => Promise<'save_all' | 'cancel'>>().mockResolvedValueOnce('save_all').mockResolvedValueOnce('cancel');
    guard(modelWith([]), { unsavedFiles: () => ['/r/a.ts', '/r/b.ts'], saveAll: async () => new Map(), ask }); // neither saved (a conflict, say)
    electron.app.attempt();
    await settle();
    await settle();
    expect(ask.mock.calls.map(([files]) => files)).toEqual([['/r/a.ts', '/r/b.ts'], ['/r/a.ts', '/r/b.ts']]);
    expect(electron.app.quits).toBe(0); // Cancel on the second question keeps the app
  });

  it('a quit while Save all runs is held without a second question; Quit anyway quits without saving', async () => {
    let finish!: () => void;
    const saveAll = vi.fn(() => new Promise<ReadonlyMap<string, string>>((resolve) => (finish = () => resolve(new Map()))));
    let files = ['/r/a.ts'];
    const { deps } = guard(modelWith([]), { unsavedFiles: () => files, saveAll, ask: vi.fn(async () => 'save_all' as const) });
    electron.app.attempt();
    await settle();
    expect(saveAll).toHaveBeenCalledOnce();
    expect(electron.app.attempt()).toBe(false);
    await settle();
    expect(deps.ask).toHaveBeenCalledOnce();
    files = [];
    finish();
    await settle();
    await settle();
    expect(electron.app.quits).toBe(1);

    electron.app.reset();
    const anyway = guard(modelWith([]), { unsavedFiles: () => ['/r/a.ts'], ask: vi.fn(async () => 'quit' as const) });
    electron.app.attempt();
    await settle();
    expect(anyway.deps.saveAll).not.toHaveBeenCalled();
    expect(anyway.deps.ask).toHaveBeenCalledOnce();
    expect(electron.app.quits).toBe(1);
  });

  it('the guard asks each question with its round and the reasons of the Save all before it', async () => {
    const files = trackUnsavedFiles();
    const window = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false });
    files.update(clientOf(window as never), ['/r/app.ts', '/r/b.ts']);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const show = vi.fn().mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 2 }); // Save all, then Cancel
    const ask = vi.fn((unsavedFiles: Parameters<typeof askToQuit>[0], asked: Parameters<typeof askToQuit>[2]) => askToQuit(unsavedFiles, { env: {}, show }, asked));
    guard(modelWith([]), {
      unsavedFiles: () => files.paths(),
      // the window answers app.ts with the conflict its tab now shows, and b.ts not at all (typed into during the save, say)
      saveAll: () => files.saveAll((requestId) => setTimeout(() => files.done(clientOf(window as never), requestId, [{ path: '/r/app.ts', message: 'Changed on disk since you opened it' }]))),
      ask,
    });
    electron.app.attempt();
    await settle();
    await settle();
    await settle();
    warn.mockRestore();
    expect(ask.mock.calls.map(([, asked]) => asked)).toEqual([
      FIRST,
      { round: 1, reasons: new Map([['/r/app.ts', 'Changed on disk since you opened it']]) },
    ]);
    expect(show.mock.calls.map(([options]) => options.detail)).toEqual(['Unsaved: app.ts, b.ts', 'app.ts: Changed on disk since you opened it\nUnsaved: b.ts']);
    expect(electron.app.quits).toBe(0);
  });
});

describe('the unsaved files each window pushes', () => {
  const windowOf = (id: number) => Object.assign(new EventEmitter(), { id, isDestroyed: () => false });

  it('keeps each window’s whole set, reports their union sorted, and forgets a window that navigates or closes', () => {
    const files = trackUnsavedFiles();
    const one = windowOf(1);
    const two = windowOf(2);
    files.update(clientOf(one as never), ['/r/b.ts', '/r/a.ts']);
    files.update(clientOf(two as never), ['/r/c.ts', '/r/a.ts']);
    expect(files.paths()).toEqual(['/r/a.ts', '/r/b.ts', '/r/c.ts']);
    files.update(clientOf(one as never), ['/r/b.ts']); // the window's last word replaces its earlier one
    expect(files.paths()).toEqual(['/r/a.ts', '/r/b.ts', '/r/c.ts']);
    files.update(clientOf(two as never), []);
    expect(files.paths()).toEqual(['/r/b.ts']);
    files.update(clientOf(two as never), ['/r/c.ts']);
    two.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); // a reload starts from an empty viewer
    expect(files.paths()).toEqual(['/r/b.ts']);
    one.emit('destroyed');
    expect(files.paths()).toEqual([]);
    files.update(clientOf(two as never), ['/r/a.ts']); // listeners are attached once per window
    expect(two.listenerCount('did-start-navigation')).toBe(1);
    expect(two.listenerCount('destroyed')).toBe(1);
  });

  it('Save all asks every window and settles once each window holding files has answered that request, with their failures', async () => {
    const files = trackUnsavedFiles();
    const one = windowOf(1);
    const two = windowOf(2);
    const idle = windowOf(3);
    files.update(clientOf(one as never), ['/r/a.ts']);
    files.update(clientOf(two as never), ['/r/b.ts']);
    files.update(clientOf(idle as never), []);
    const sent: string[] = [];
    let settled = false;
    const done = files.saveAll((requestId) => sent.push(requestId)).then((reasons) => ((settled = true), reasons));
    expect(sent).toHaveLength(1);
    const requestId = sent[0]!;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    files.update(clientOf(one as never), []);
    files.done(clientOf(one as never), requestId, []);
    files.done(clientOf(idle as never), requestId, []); // a window without files answers too; it was not waited on
    files.done(clientOf(two as never), 'an-earlier-request', [{ path: '/r/z.ts', message: 'Saving…' }]); // not this request's
    await settle();
    expect(settled).toBe(false);
    files.done(clientOf(two as never), requestId, [{ path: '/r/b.ts', message: 'Changed on disk since you opened it' }]);
    expect(await done).toEqual(new Map([['/r/b.ts', 'Changed on disk since you opened it']])); // main keeps them by path
    expect(warn).toHaveBeenCalledWith('[quit-guard] could not save /r/b.ts: Changed on disk since you opened it');
    warn.mockRestore();
    expect(files.paths()).toEqual(['/r/b.ts']); // the sets are the windows' pushes; an answer changes none
  });

  it('settles at once, sending nothing, when no window holds files; a window that closes or navigates is not waited on', async () => {
    const files = trackUnsavedFiles();
    const send = vi.fn();
    await files.saveAll(send);
    expect(send).not.toHaveBeenCalled();
    const one = windowOf(1);
    const two = windowOf(2);
    files.update(clientOf(one as never), ['/r/a.ts']);
    files.update(clientOf(two as never), ['/r/b.ts']);
    const done = files.saveAll(send);
    one.emit('destroyed');
    two.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    await done;
    expect(send).toHaveBeenCalledOnce();
  });

  it('a window that never answers is waited on for SAVE_ALL_BOUND_MS, and its files stay unsaved', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const files = trackUnsavedFiles();
      files.update(clientOf(windowOf(1) as never), ['/r/a.ts']);
      let settled = false;
      void files.saveAll(() => {}).then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(SAVE_ALL_BOUND_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      expect(files.paths()).toEqual(['/r/a.ts']);
      expect(String(warn.mock.calls[0]![0])).toContain('[quit-guard]');
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});
// E5 end

// RW6: words the app alone holds go with it, so a quit asks; Cancel keeps the app and them
// RW9 F3: the red button leaves the app running and takes the page, and with it what was typed and not saved
describe('a window with unsaved files', () => {
  function window(files: string[], answers: boolean[], quitting = false) {
    const win = Object.assign(new EventEmitter(), { closed: false, isDestroyed: () => win.closed, close: () => {
      const event = { prevented: false, preventDefault: () => void (event.prevented = true) };
      win.emit('close', event);
      if (!event.prevented) win.closed = true;
    } });
    const mayLeave = vi.fn(async () => answers.shift() ?? false);
    guardWindowClose(win as never, { unsavedFiles: () => files, quitting: () => quitting, mayLeave });
    return { win, mayLeave };
  }

  it('asks before it closes: Cancel keeps it, and the next close asks again', async () => {
    const { win, mayLeave } = window(['/r/a.ts'], [false, true]);
    win.close();
    win.close(); // while the question is open
    await settle();
    expect([win.closed, mayLeave.mock.calls.length]).toEqual([false, 1]);
    win.close();
    await settle();
    expect([win.closed, mayLeave.mock.calls.length]).toEqual([true, 2]);
  });

  it('closes unasked with nothing unsaved, and in a quit, which asked', () => {
    for (const [files, quitting] of [[[], false], [['/r/a.ts'], true]] as const) {
      const { win, mayLeave } = window([...files], [], quitting);
      win.close();
      expect([win.closed, mayLeave.mock.calls.length]).toEqual([true, 0]);
    }
  });

  it('is asked about in its own words', async () => {
    const show = vi.fn(async () => ({ response: 1 }));
    expect(await askToQuit(['/r/a.ts'], { env: {}, show }, FIRST, 'Close')).toBe('quit');
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '1 unsaved file', buttons: ['Save all', 'Close anyway', 'Cancel'] }));
  });
});

describe('words a quit would lose', () => {
  const none = { messages: 0, drafts: 0 };

  it('are asked about last, once the files are settled, and not at all when there are none', async () => {
    let lost = { messages: 1, drafts: 0 };
    const order: string[] = [];
    const askWords = vi.fn(async () => (order.push('words'), false));
    guard(modelWith([]), { unsavedFiles: () => ['/r/a.ts'], ask: async () => (order.push('files'), 'quit' as const), words: async () => lost, askWords });
    electron.app.attempt();
    await settle();
    expect(order).toEqual(['files', 'words']);
    expect(electron.app.quits, 'Cancel').toBe(0);
    lost = none;
    electron.app.attempt();
    await settle();
    expect(askWords).toHaveBeenCalledTimes(1);
    expect(electron.app.quits).toBe(1);
  });

  it('are named by what they are, Cancel the button a stray Return presses', async () => {
    const show = vi.fn<(options: unknown) => Promise<{ response: number }>>(async () => ({ response: 0 }));
    expect(await askToLoseWords({ messages: 1, drafts: 2 }, { env: {}, show })).toBe(true);
    expect(show.mock.calls[0]![0]).toMatchObject({
      buttons: ['Quit anyway', 'Cancel'], defaultId: 1, cancelId: 1, message: 'Quitting now loses words you wrote',
      detail: '1 message isn’t in its conversation yet, and the words are saved nowhere else.\n2 drafts were also changed on another device, and what you typed here is saved nowhere else.',
    });
  });
});
