// A command that makes things on a deployment undoes them however it ends (O11 M8), an operator's Ctrl-C (SIGINT) and
// a timeout's kill (SIGTERM) included: the signal stops the work — its requests refused from then on, the cleanup's
// passing — gives what it has in flight a moment to land, runs the cleanup, each step bounded, and ends non-zero.
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { until } from '../../deploy/hub.ts';
import { Cleanup, interruptible } from '../../deploy/proof.ts';

const never = () => new Promise<never>(() => {});

afterEach(() => vi.restoreAllMocks());

describe('an interrupted run', () => {
  it('stops its work at a signal, runs its cleanup, and ends 130 for SIGINT, 143 for SIGTERM', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [signal, status] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ] as const) {
      const signals = new EventEmitter();
      const cleanup = new Cleanup();
      const ran: string[] = [];
      const run = interruptible(
        cleanup,
        async () => {
          cleanup.add('undo what it made', async () => void ran.push('undone'));
          return never();
        },
        async (code) => {
          ran.push(`finish ${code}`);
          return (await cleanup.run()).length ? 1 : code;
        },
        { signals, settleMs: 50 },
      );
      await until(() => (signals.listenerCount(signal) ? true : undefined), 'the handler');
      signals.emit(signal, signal);
      expect(await run).toBe(status);
      expect(ran).toEqual([`finish ${status}`, 'undone']);
      expect(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM')).toBe(0);
    }
    expect(errors.mock.calls.flat().join('\n')).toMatch(/SIGINT: stopping the run, then undoing what it made \(a second SIGINT exits at once/);
  });

  it('refuses the work’s requests once interrupted, and lets the cleanup’s through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const signals = new EventEmitter();
    const cleanup = new Cleanup();
    let interrupted!: () => void;
    const signalled = new Promise<void>((resolve) => (interrupted = resolve));
    let work: unknown;
    let cleaning: unknown = 'not checked';
    const run = interruptible(
      cleanup,
      async () => {
        cleanup.add('a request of the cleanup', async () => void (cleaning = (() => (cleanup.check(), 'passed'))()));
        expect(() => cleanup.check()).not.toThrow();
        await signalled;
        try {
          cleanup.check();
        } catch (error) {
          work = error;
        }
        return 0;
      },
      async (code) => ((await cleanup.run()).length ? 1 : code),
      { signals, settleMs: 1000 },
    );
    signals.emit('SIGINT', 'SIGINT');
    interrupted();
    expect(await run).toBe(130);
    expect(String(work)).toMatch(/interrupted by SIGINT/);
    expect(cleaning).toBe('passed');
    expect(cleanup.signal.aborted).toBe(true);
  });
});

describe('cleaning up, bounded', () => {
  it('gives up a step that hangs past its bound, and still runs the rest', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ran: string[] = [];
    const cleanup = new Cleanup(50);
    cleanup.add('first', async () => void ran.push('first'));
    cleanup.add('hangs', never);
    cleanup.add('last', async () => void ran.push('last'));
    expect(await cleanup.run()).toEqual(['hangs: not done within 0.05 s; the steps after it ran anyway']);
    expect(ran).toEqual(['last', 'first']);
    expect(errors).toHaveBeenCalled();
  });
});
