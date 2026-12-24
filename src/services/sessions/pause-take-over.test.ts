import { expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { PtyInfo } from '@shared/ipc/schema/pty';
import { pauseTakeOver, type PauseDeps } from './pause-take-over';
import { parseProcesses } from './pane-holder';
import { holderAuthority } from './holders';
import { FakeHolderHost } from '../../../test/support/holder-host';

const q = { appSessionId: 'app' as AppSessionId, engineSessionId: 'engine' as SessionId };
function fixture() {
  const host = new FakeHolderHost();
  host.hold(q.engineSessionId, { kind: 'terminal', pid: 30 }, '/work');
  let state = 'R+';
  let present = true;
  let foreground = 30;
  const events: string[] = [];
  const table = () => parseProcesses(`10 1 10 ${foreground} Ss Mon Oct 3 12:00:00 2026\n${present ? `30 10 30 ${foreground} ${state} Mon Oct 3 12:00:01 2026` : ''}`);
  const target = { pane: { pid: 10, ptyId: 'pane', alive: true, label: 'Terminal' } as PtyInfo, holder: table().get(30)! };
  const deps: PauseDeps = {
    processes: async () => table(),
    authority: (paused) => holderAuthority({ dispatch: host.dispatch, sessions: { list: () => [] } }, q, paused),
    write: async (data) => { events.push(data); if (data === '\x1a') { state = 'T'; foreground = 10; } else { state = 'R+'; foreground = 30; } },
    foreground: async () => ({ process: foreground === 10 ? 'bash' : 'claude', busy: foreground !== 10 }),
    signal: (_pid, signal) => { events.push(signal); present = false; },
    clear: async () => !present,
    resume: async (allow) => { expect(await allow.isPaused()).toBe(true); events.push('ready'); },
    cancel: async () => { events.push('cancel'); return true; },
    waitMs: 25, pollMs: 1,
  };
  return { deps, target, events, host, state: (s: string) => { state = s; }, foreground: (pid: number) => { foreground = pid; } };
}
it('pauses through the pane and waits for ready before ending the CLI and clearing its registry row', async () => {
  const f = fixture();
  expect(await pauseTakeOver(f.deps, q, f.target)).toEqual({ status: 'resumed', warning: null });
  expect(f.events).toEqual(['\x1a', 'ready', 'SIGKILL']);
});
it('never launches or kills when the stop is not observed', async () => {
  const f = fixture(); f.deps.write = async (data) => { f.events.push(data); };
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'refused', reason: 'pause_failed' });
  expect(f.events).toEqual(['\x1a']);
});
it('restores the foreground job after a refused resume, only after the new engine is gone', async () => {
  const f = fixture(); f.deps.resume = async () => { f.events.push('resume'); throw new Error('resume refused'); };
  const result = await pauseTakeOver(f.deps, q, f.target);
  expect(result).toMatchObject({ status: 'refused', reason: 'resume_failed', message: expect.stringContaining('resume refused') });
  expect(f.events).toEqual(['\x1a', 'resume', 'cancel', '\x15\x0bfg\n']);
});
it('leaves the holder paused with a manual recovery reason if the new engine cannot be stopped', async () => {
  const f = fixture(); f.deps.resume = async () => { throw new Error('no ready'); }; f.deps.cancel = async () => false;
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'refused', message: expect.stringContaining('still be running') });
  expect(f.events).toEqual(['\x1a']);
});
it('does not type fg into a busy pane or guess among stopped jobs', async () => {
  const f = fixture(); f.deps.resume = async () => { f.foreground(80); throw new Error('refused'); };
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'refused', message: expect.stringContaining('type fg') });
  expect(f.events).toEqual(['\x1a', 'cancel']);
});
it('reports end-step failure without resuming the old writer alongside the ready engine', async () => {
  const f = fixture(); f.deps.signal = vi.fn(() => { throw new Error('denied'); });
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'resumed', warning: expect.stringContaining('denied') });
  expect(f.events).toEqual(['\x1a', 'ready']);
});
it('does not foreground an already stopped job when no pause was sent', async () => {
  const f = fixture(); f.state('T'); f.foreground(10);
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'refused' });
  expect(f.events).toEqual([]);
});
it('does not signal a recycled holder pid after the engine became ready', async () => {
  const f = fixture();
  f.deps.resume = async () => {
    f.events.push('ready');
    f.deps.processes = async () => parseProcesses('10 1 10 10 Ss Mon Oct 3 12:00:00 2026\n30 10 30 10 T Mon Oct 3 12:00:09 2026');
  };
  expect(await pauseTakeOver(f.deps, q, f.target)).toMatchObject({ status: 'refused' });
  expect(f.events).toEqual(['\x1a', 'ready', 'cancel']);
});

it.each(['another writer', 'host failure'] as const)('leaves the CLI stopped when rollback authority finds %s', async (blocker) => {
  const f = fixture();
  let detail: string;
  f.deps.resume = async () => {
    if (blocker === 'another writer') {
      f.host.hold(q.engineSessionId, { kind: 'terminal', pid: 42 }, '/work'); detail = '42';
    } else {
      f.deps.authority = async () => { throw new Error('engine host unavailable'); }; detail = 'engine host unavailable';
    }
    throw new Error('resume refused');
  };
  const result = await pauseTakeOver(f.deps, q, f.target);
  expect(result).toMatchObject({ status: 'refused', reason: 'resume_failed', message: expect.stringContaining(detail!) });
  expect(result).toMatchObject({ message: expect.stringContaining('left paused') });
  expect(f.events).toEqual(['\x1a', 'cancel']);
  expect((await f.deps.processes()).get(30)?.state).toBe('T');
});
