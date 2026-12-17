// The load scene's collection trigger (e2e-collect.ts; perf-under-load DL-67): armed only under MAWS_E2E=1 with an
// absolute directory, the listener installed before its capability is stated, each signal collecting and answering in
// turn, a failed collection answered as failed, and a failed write never fatal. e2e-collect.electron.test.ts runs the
// mechanism itself on the pinned Electron, on a Mac.
import { describe, expect, it } from 'vitest';
import { armE2eCollect, collectAnswerFile, collectArmedFile, E2E_COLLECT_DIR_ENV, E2E_COLLECT_SIGNAL, type E2eCollectDeps } from './e2e-collect';

function harness(env: Record<string, string | undefined>, over: Partial<E2eCollectDeps> = {}) {
  const events: string[] = [];
  const files = new Map<string, unknown>();
  const listeners = new Map<string, () => void>();
  let heapUsed = 300;
  const deps: E2eCollectDeps = {
    env,
    pid: 4242,
    listen: (signal, run) => {
      events.push(`listen ${signal}`);
      listeners.set(signal, run);
      return () => {
        events.push(`unlisten ${signal}`);
        listeners.delete(signal);
      };
    },
    collect: () => {
      events.push('collect');
      heapUsed = 20;
    },
    heap: () => ({ used: heapUsed, physical: heapUsed * 2 }),
    write: (path, text) => {
      events.push(`write ${path}`);
      files.set(path, JSON.parse(text));
    },
    now: () => 1_000,
    ...over,
  };
  return { deps, events, files, fire: () => listeners.get(E2E_COLLECT_SIGNAL)?.(), listeners };
}

describe('the load scene’s collection trigger', () => {
  it('arms nothing without MAWS_E2E=1 and an absolute directory: never in the product', () => {
    for (const env of [{}, { [E2E_COLLECT_DIR_ENV]: '/scratch/collect' }, { MAWS_E2E: '1' }, { MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: 'relative/collect' }, { MAWS_E2E: '0', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' }]) {
      const { deps, events } = harness(env);
      expect(armE2eCollect('mawsd', deps), JSON.stringify(env)).toBe(false);
      expect(events, JSON.stringify(env)).toEqual([]);
    }
  });

  it('installs its listener on SIGWINCH before it states the capability the scene reads, and collects nothing until signalled', () => {
    const { deps, events, files } = harness({ MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' });
    expect(armE2eCollect('engine-host', deps)).toBe(true);
    expect(E2E_COLLECT_SIGNAL).toBe('SIGWINCH'); // ignored by default: a stray one ends nothing
    expect(events).toEqual(['listen SIGWINCH', 'write /scratch/collect/engine-host-4242.armed']);
    expect(files.get(collectArmedFile('/scratch/collect', 'engine-host', 4242))).toEqual({ role: 'engine-host', pid: 4242, signal: 'SIGWINCH' });
  });

  it('collects on each signal and answers it by its count, with the heap before and after', () => {
    const { deps, events, files, fire } = harness({ MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' });
    armE2eCollect('pty-host', deps);
    fire();
    fire();
    expect(events.slice(2)).toEqual(['collect', 'write /scratch/collect/pty-host-4242.1.json', 'collect', 'write /scratch/collect/pty-host-4242.2.json']);
    expect(files.get(collectAnswerFile('/scratch/collect', 'pty-host', 4242, 1))).toEqual({ role: 'pty-host', pid: 4242, n: 1, at: 1_000, ms: expect.any(Number), heap: { before: { used: 300, physical: 600 }, after: { used: 20, physical: 40 } } });
    expect(files.get(collectAnswerFile('/scratch/collect', 'pty-host', 4242, 2))).toMatchObject({ n: 2, heap: { before: { used: 20 } } });
  });

  it('answers a collection that threw as failed, so the scene reads no collection there', () => {
    const threw = () => {
      throw new Error('no gc extension');
    };
    const { deps, files, fire } = harness({ MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' }, { collect: threw });
    armE2eCollect('mawsd', deps);
    fire();
    expect(files.get(collectAnswerFile('/scratch/collect', 'mawsd', 4242, 1))).toEqual({ role: 'mawsd', pid: 4242, n: 1, at: 1_000, failed: 'no gc extension' });
  });

  it('a capability it cannot state is not armed: its listener is removed, and a signal after it neither collects nor writes', () => {
    const captured: { run: (() => void) | null } = { run: null };
    const refused = harness(
      { MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' },
      {
        write: (path) => {
          refused.events.push(`write ${path}`);
          throw new Error('EACCES');
        },
      },
    );
    const listen = refused.deps.listen!;
    refused.deps.listen = (signal, handler) => {
      captured.run = handler;
      return listen(signal, handler);
    };
    expect(armE2eCollect('mawsd', refused.deps)).toBe(false);
    expect(refused.listeners.has(E2E_COLLECT_SIGNAL)).toBe(false);
    refused.fire();
    captured.run!(); // even one already queued when it was removed
    expect(refused.events).toEqual(['listen SIGWINCH', 'write /scratch/collect/mawsd-4242.armed', 'unlisten SIGWINCH']);
  });

  it('an answer it cannot write is dropped, never fatal: the scene reads no collection there', () => {
    const full = harness({ MAWS_E2E: '1', [E2E_COLLECT_DIR_ENV]: '/scratch/collect' });
    const write = full.deps.write!;
    full.deps.write = (path, text) => {
      if (path.endsWith('.json')) throw new Error('ENOSPC');
      write(path, text);
    };
    expect(armE2eCollect('mawsd', full.deps)).toBe(true);
    expect(() => full.fire()).not.toThrow();
    expect(full.events.slice(2)).toEqual(['collect']);
    expect([...full.files.keys()]).toEqual(['/scratch/collect/mawsd-4242.armed']);
  });
});
