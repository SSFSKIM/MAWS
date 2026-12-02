import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { ForeignHolder } from '@shared/graph/session';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { status } from '../../../test/support/builders';
import { releaseHolder, type TakeOverDeps } from './take-over';

const APP = 'app-w7' as AppSessionId;
const S = '11111111-1111-4111-8111-111111111111' as SessionId;
const NEXT = '22222222-2222-4222-8222-222222222222' as SessionId; // board 940: the session S continues in
const TERMINAL: ForeignHolder = { kind: 'terminal', pid: 4242 };
const JOB: ForeignHolder = { kind: 'background_job', pid: 4343, jobId: 'abcd1234' };

// A host whose registry answers `holders` until the test clears it, and whose process table holds `reserved`.
// `reads`, when given, answers the registry's successive reads in turn (the last one repeating).
// A read's row is under S unless it names its session (board 940: a successor's custody, listed under the successor)
type Read = ForeignHolder | { sessionId: SessionId; holder: ForeignHolder };
function host(initial: ForeignHolder[], reserved = false, entrypoint: string | undefined = 'cli', reads: Read[][] | null = null) {
  let holders = initial;
  let read = 0;
  const calls: CommandName[] = [];
  const dispatch = vi.fn(async (_owner: string, name: CommandName) => {
    calls.push(name);
    let value: unknown;
    if (name === 'engine.sessions') value = reserved ? [status(APP)] : [];
    else if (name === 'fs.holders') {
      const now = reads === null ? holders : reads[Math.min(read++, reads.length - 1)];
      value = { refreshedAt: '2026-10-01T18:00:00.000Z', holders: now.map((one) => ({ sessionId: 'sessionId' in one ? one.sessionId : S, appSessionId: APP, holder: 'sessionId' in one ? one.holder : one, cwd: '/w', ...(entrypoint === undefined ? {} : { entrypoint }) })) };
    }
    else if (name === 'engine.binaryInfo') value = { path: '/pinned/claude', testedVersion: '2.1.283', version: '2.1.283', ok: true, error: null };
    return { ok: true, value } as CommandResult<CommandName>;
  });
  return { calls, dispatch, clear: () => void (holders = []) };
}

const deps = (h: ReturnType<typeof host>, over: Partial<TakeOverDeps> = {}): TakeOverDeps => ({
  dispatch: h.dispatch as never, sessions: { list: () => [] }, env: { CLAUDE_CONFIG_DIR: '/scratch' }, waitMs: 200, pollMs: 5, ...over,
});

// W7 (charter D-12 as amended 2026-10-01): "Take over here" ends the confirmed holder and waits for the registry.
describe('take over a session another process holds', () => {
  it('signals the verified terminal holder and answers released once the registry clears', async () => {
    const h = host([TERMINAL]);
    const signal = vi.fn(() => setTimeout(h.clear, 20));
    expect(await releaseHolder(deps(h, { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL })).toEqual({ status: 'released' });
    expect(signal).toHaveBeenCalledWith(4242);
  });

  it('stops a --bg job with `claude stop <short>` through the pinned binary and the engine environment', async () => {
    const h = host([JOB]);
    const runStop = vi.fn(async () => h.clear());
    expect(await releaseHolder(deps(h, { runStop }), { engineSessionId: S, appSessionId: APP, expected: JOB })).toEqual({ status: 'released' });
    expect(runStop).toHaveBeenCalledWith('/pinned/claude', 'abcd1234', { CLAUDE_CONFIG_DIR: '/scratch' });
  });

  it('ends nothing when the holder is not the one confirmed, is MAWS itself, or has no job id', async () => {
    const signal = vi.fn();
    const changed = await releaseHolder(deps(host([{ kind: 'terminal', pid: 9 }]), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(changed).toMatchObject({ status: 'refused', reason: 'changed', message: 'The session is now held by the terminal (pid 9), not the process you confirmed; nothing was stopped.' });
    expect(await releaseHolder(deps(host([TERMINAL], true), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL })).toMatchObject({ status: 'refused', reason: 'self' });
    const anonymous: ForeignHolder = { kind: 'background_job', pid: 5, jobId: null };
    expect(await releaseHolder(deps(host([anonymous]), { signal }), { engineSessionId: S, appSessionId: APP, expected: anonymous })).toMatchObject({ status: 'refused', reason: 'no_job_id' });
    expect(signal).not.toHaveBeenCalled();
  });

  it("signals a terminal's or an unlabelled record's holder, never another app's engine", async () => {
    const signal = vi.fn();
    const desktop = await releaseHolder(deps(host([TERMINAL], false, 'claude-desktop'), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(desktop).toEqual({ status: 'refused', reason: 'other_app', message: 'The session is open in another app (claude-desktop, pid 4242); close it there, or fork a copy.' });
    expect(signal).not.toHaveBeenCalled();
    const h = host([TERMINAL], false, undefined);
    expect(await releaseHolder(deps(h, { signal: () => h.clear() }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL })).toEqual({ status: 'released' });
  });

  // review finding: the confirmed holder gone (or replaced) between the verdict and the fresh read is never acted on
  it('acts only on a fresh registry row naming the confirmed process', async () => {
    const signal = vi.fn();
    const runStop = vi.fn(async () => {});
    expect(await releaseHolder(deps(host([], false, 'cli', [[TERMINAL], []]), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL })).toEqual({ status: 'released' });
    const replaced = await releaseHolder(deps(host([], false, 'cli', [[TERMINAL], [{ kind: 'terminal', pid: 77 }]]), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(replaced).toMatchObject({ status: 'refused', reason: 'changed', message: 'The session is now held by the terminal (pid 77), not the process you confirmed; nothing was stopped.' });
    expect(await releaseHolder(deps(host([], false, 'cli', [[JOB], []]), { runStop }), { engineSessionId: S, appSessionId: APP, expected: JOB })).toEqual({ status: 'released' });
    expect(signal).not.toHaveBeenCalled();
    expect(runStop).not.toHaveBeenCalled();
    // two processes on the session: the confirmed one is acted on, whichever the verdict read first
    const h = host([], false, 'cli', [[{ kind: 'terminal', pid: 77 }, TERMINAL], [{ kind: 'terminal', pid: 77 }, TERMINAL], [{ kind: 'terminal', pid: 77 }]]);
    const both = await releaseHolder(deps(h, { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(signal).toHaveBeenCalledWith(4242);
    expect(both).toMatchObject({ status: 'refused', reason: 'timeout' }); // the other process still holds the session
  });

  it('answers released at once when the holder already exited', async () => {
    const signal = vi.fn();
    expect(await releaseHolder(deps(host([]), { signal }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL })).toEqual({ status: 'released' });
    expect(signal).not.toHaveBeenCalled();
  });

  it('refuses after the bounded wait when the holder stays, and when the signal or the stop fails', async () => {
    const stays = await releaseHolder(deps(host([TERMINAL]), { signal: () => {} }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(stays).toMatchObject({ status: 'refused', reason: 'timeout' });
    expect((stays as { message: string }).message).toMatch(/^The terminal \(pid 4242\) has not exited after 0 s/);
    const denied = await releaseHolder(deps(host([TERMINAL]), { signal: () => { throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); } }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(denied).toMatchObject({ status: 'refused', reason: 'signal_failed', message: 'MAWS could not end the terminal (pid 4242): operation not permitted' });
    const h = host([TERMINAL]);
    const gone = await releaseHolder(deps(h, { signal: () => { h.clear(); throw Object.assign(new Error('no such process'), { code: 'ESRCH' }); } }), { engineSessionId: S, appSessionId: APP, expected: TERMINAL });
    expect(gone).toEqual({ status: 'released' }); // exited between the read and the signal
    const refusedStop = await releaseHolder(deps(host([JOB]), { runStop: async () => { throw new Error('no such job'); } }), { engineSessionId: S, appSessionId: APP, expected: JOB });
    expect(refusedStop).toMatchObject({ status: 'refused', reason: 'stop_failed', message: 'MAWS could not end the background job bg · abcd1234: no such job' });
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3 "Guards"): custody, a background job's
  // holder with no pid, names no process while the session moves to the background
  describe('a session in custody', () => {
    const CUSTODY: ForeignHolder = { kind: 'background_job', pid: null, jobId: 'abcd1234' };

    it('is refused with reason changed, and nothing is signalled or stopped', async () => {
      const signal = vi.fn();
      const runStop = vi.fn(async () => {});
      // the last: ← lands between the two reads, and the second finds the successor's custody, listed under the successor
      for (const reads of [[[CUSTODY]], [[JOB], [CUSTODY]], [[TERMINAL], [CUSTODY]], [[TERMINAL], [{ sessionId: NEXT, holder: CUSTODY }]]] as Read[][][]) {
        const outcome = await releaseHolder(deps(host([], false, 'cli', reads), { signal, runStop }), { engineSessionId: S, appSessionId: APP, expected: reads[0][0] as ForeignHolder });
        expect(outcome).toEqual({ status: 'refused', reason: 'changed', message: 'The session is moving to the background; try again in a moment.' });
      }
      expect(signal).not.toHaveBeenCalled();
      expect(runStop).not.toHaveBeenCalled();
    });
  });

  // Board 940 (§3, "Guards"): the resume that follows a take-over reads the record after the holder's end reached the
  // index, which undoes a continuation whose successor it ended
  it('answers released only once the index has settled, and the timeout refusal when it has not by the wait\'s end', async () => {
    const h = host([JOB]);
    let settled = false;
    const runStop = vi.fn(async () => {
      h.clear();
      setTimeout(() => (settled = true), 40);
    });
    const at = Date.now();
    expect(await releaseHolder(deps(h, { runStop, settled: () => settled }), { engineSessionId: S, appSessionId: APP, expected: JOB })).toEqual({ status: 'released' });
    expect(settled).toBe(true);
    expect(Date.now() - at).toBeGreaterThanOrEqual(35);
    const never = host([]);
    expect(await releaseHolder(deps(never, { settled: () => false, waitMs: 30 }), { engineSessionId: S, appSessionId: APP, expected: JOB })).toMatchObject({ status: 'refused', reason: 'timeout' });
    const stopped = host([JOB]);
    expect(await releaseHolder(deps(stopped, { runStop: async () => stopped.clear(), settled: () => false, waitMs: 30 }), { engineSessionId: S, appSessionId: APP, expected: JOB })).toMatchObject({ status: 'refused', reason: 'timeout' });
  });
});
