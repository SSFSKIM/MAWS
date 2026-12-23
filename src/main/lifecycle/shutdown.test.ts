// E11 (tracker row E10 "14 will-quit listeners"): main's will-quit steps are one ordered list behind one listener.
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shutdownSteps } from './shutdown';

const BOUND_MS = 1_000;

// Electron's `app` as the list sees it: `will-quit` with a preventable event, and `exit()`, which emits `quit` as
// Electron's does (the reaper's moment).
function fakeApp() {
  const emitter = new EventEmitter();
  const app = Object.assign(emitter, { exit: vi.fn<(code?: number) => void>(() => void emitter.emit('quit')) });
  const quit = () => {
    const event = { defaultPrevented: false, preventDefault: () => (event.defaultPrevented = true) };
    app.emit('will-quit', event);
    return event.defaultPrevented;
  };
  return { app, quit };
}

afterEach(() => vi.useRealTimers());

describe('the shutdown list', () => {
  // The quit reaper (reaper.ts): once, at Electron's `quit`, after the steps have settled, on both paths
  it('on the held path reaps only once the step has settled and the exit has begun', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    const reap = vi.fn();
    let drained!: () => void;
    const steps = shutdownSteps(app, BOUND_MS, reap);
    steps.drain('hosts', () => new Promise<void>((resolve) => (drained = resolve)));
    steps.add('browser storage', () => Promise.resolve());
    expect(quit()).toBe(true);
    await vi.advanceTimersByTimeAsync(BOUND_MS / 2);
    expect(reap).not.toHaveBeenCalled();
    drained();
    await vi.advanceTimersByTimeAsync(0);
    expect(app.exit).toHaveBeenCalledWith(0);
    expect(reap).toHaveBeenCalledOnce();
  });

  // E11 (E10 keep-quit drain, W-A row 128 follow-up): the detached host's draining close is waited for, bounded
  it('holds the quit for a step that answers a promise, the later steps still run at once, and exits when it settles', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    const ran: string[] = [];
    let drained!: () => void;
    const steps = shutdownSteps(app, BOUND_MS);
    steps.add('hosts', () => new Promise<void>((resolve) => (drained = resolve)));
    steps.add('voice', () => void ran.push('voice'));
    expect(quit()).toBe(true);
    expect(ran).toEqual(['voice']);
    await vi.advanceTimersByTimeAsync(BOUND_MS / 2);
    expect(app.exit).not.toHaveBeenCalled();
    drained();
    await vi.advanceTimersByTimeAsync(0);
    expect(app.exit).toHaveBeenCalledOnce();
    expect(app.exit).toHaveBeenCalledWith(0);
  });

  // Board ticket 934 (fix wave B2): a last step is synchronous and runs right before the exit, whatever held the quit, so
  // the bound cannot preempt it (the SSH run's processes and askpass directory, ended at once)
  it('runs each last step synchronously right before the exit, after a step that never settles, and once', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    const order: string[] = [];
    app.exit.mockImplementation(() => void order.push('exit'));
    const steps = shutdownSteps(app, BOUND_MS);
    steps.add('ssh add', () => new Promise<void>(() => {})); // a close that is slow past the bound
    steps.last('ssh now', () => void order.push('ssh now'));
    steps.last('after it', () => void order.push('after it'));
    quit();
    quit();
    expect(order).toEqual([]);
    await vi.advanceTimersByTimeAsync(BOUND_MS);
    expect(order).toEqual(['ssh now', 'after it', 'exit']);
  });

  it('runs the last steps on an unheld quit too, after every step, and a throwing one does not stop the next', () => {
    const { app, quit } = fakeApp();
    const order: string[] = [];
    const steps = shutdownSteps(app, BOUND_MS);
    steps.last('ssh now', () => {
      order.push('ssh now');
      throw new Error('gone');
    });
    steps.last('after it', () => void order.push('after it'));
    steps.add('index', () => void order.push('index'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(quit()).toBe(false);
    expect(order).toEqual(['index', 'ssh now', 'after it']);
    expect(error).toHaveBeenCalledWith('[shutdown] ssh now failed; going on', expect.any(Error));
    error.mockRestore();
  });
});

// P4 W2-B (tracker 2026-10-07 "The keep-quit drain…"): the hosts' draining close delivers the supervisor's last lines,
// so it runs before the services that fold them stop, and they stop once it has settled or at the bound
describe('the drain-first phase', () => {
  it('runs a drain before every step and the steps once it settles, so the last line it delivers reaches its consumer', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    const ran: string[] = [];
    const folded: string[] = [];
    let consumer: ((line: string) => void) | null = (line) => void folded.push(line);
    let deliverLast!: () => void;
    const steps = shutdownSteps(app, BOUND_MS);
    steps.add('index', () => void ran.push('index'));
    steps.add('side threads', () => {
      ran.push('side threads');
      consumer = null; // the consumer stops: a line after this is folded nowhere
    });
    steps.drain('hosts', () => {
      ran.push('hosts');
      return new Promise<void>((resolve) => (deliverLast = () => (consumer?.('turn.ended'), resolve())));
    });
    steps.add('voice', () => void ran.push('voice'));
    expect(quit()).toBe(true);
    expect(ran).toEqual(['hosts']); // the consumers still run while the hosts drain
    await vi.advanceTimersByTimeAsync(BOUND_MS / 2);
    expect([ran, steps.quitting(), app.exit.mock.calls.length]).toEqual([['hosts'], true, 0]);
    deliverLast();
    await vi.advanceTimersByTimeAsync(0);
    expect(folded).toEqual(['turn.ended']);
    expect(ran).toEqual(['hosts', 'index', 'side threads', 'voice']);
    expect(app.exit).toHaveBeenCalledOnce();
    expect(app.exit).toHaveBeenCalledWith(0);
  });

  it('a drain that never settles: the steps run at the bound and the quit exits then; a will-quit meanwhile runs nothing twice', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    const ran: string[] = [];
    const drain = vi.fn(() => new Promise<void>(() => {}));
    const steps = shutdownSteps(app, BOUND_MS);
    steps.add('index', () => void ran.push('index'));
    steps.drain('hosts', drain);
    quit();
    expect(quit()).toBe(true);
    await vi.advanceTimersByTimeAsync(BOUND_MS - 1);
    expect([ran, app.exit.mock.calls.length]).toEqual([[], 0]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ran).toEqual(['index']);
    expect(app.exit).toHaveBeenCalledOnce();
    expect(drain).toHaveBeenCalledOnce();
  });

  it('a step that answers a promise after the drain is waited for within the same bound, counted from the quit', async () => {
    vi.useFakeTimers();
    const { app, quit } = fakeApp();
    let drained!: () => void;
    const steps = shutdownSteps(app, BOUND_MS);
    steps.add('flush', () => new Promise<void>(() => {}));
    steps.drain('hosts', () => new Promise<void>((resolve) => (drained = resolve)));
    quit();
    await vi.advanceTimersByTimeAsync(BOUND_MS / 2);
    drained();
    await vi.advanceTimersByTimeAsync(BOUND_MS / 2 - 1);
    expect(app.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(app.exit).toHaveBeenCalledOnce();
  });

  it('a drain whose promise rejects and a step that throws after it are logged by name; the rest still run and the quit exits', async () => {
    const { app, quit } = fakeApp();
    const ran: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const steps = shutdownSteps(app, BOUND_MS);
      steps.add('index', () => {
        throw new Error('database is locked');
      });
      steps.add('voice', () => void ran.push('voice'));
      steps.drain('hosts', () => Promise.reject(new Error('socket gone')));
      quit();
      await vi.waitFor(() => expect(app.exit).toHaveBeenCalledOnce());
      expect(ran).toEqual(['voice']);
      expect(error).toHaveBeenCalledWith('[shutdown] hosts failed; going on', expect.objectContaining({ message: 'socket gone' }));
      expect(error).toHaveBeenCalledWith('[shutdown] index failed; going on', expect.objectContaining({ message: 'database is locked' }));
    } finally {
      error.mockRestore();
    }
  });
});
