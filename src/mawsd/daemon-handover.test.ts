// `mawsd restart --engine-host` (P5 O16 M3b; docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D40, D56):
// `daemon.restartEngineHost` over the daemon in this process, its engine host a stand-in on the real socket layer that
// answers `host.handover` as the engine host does. Detaching: the answer waits for the successor's welcome and its
// start's adoptions, and names its pid and how many it adopted. A deferred handover's drain, a host met draining and the
// refusals are src/shared/host/detached-transport.test.ts's; what is here is what crosses the daemon's own parts.
import { mkdirSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import type { RequestId } from '@shared/graph/ids';
import { PANE_ANSWER_MS } from '@shared/maws/panes';
import { HostBridge } from '../engine-host/tool-server/bridge'; // UX wave U9: the old host's pane request
import type { DaemonServices, EndpointModule } from './endpoint-seam';
import { MawsdScene, sleep, until } from '../../test/support/mawsd-scene';

let scene: MawsdScene;

beforeEach(() => {
  scene = new MawsdScene('maws-ho-');
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

// its pid the answering host's (the newest engine host, the one served), as an engine host's status names its own
const holder = (adopted: number, adopting = false) => ({ mode: 'detached', pid: scene.engines.length > 0 ? scene.lastEngine().pid : 1, startedAt: 'T', buildId: 'b', protocol: 3, wire: 'w', liveSessions: adopted, rows: adopted, idleExitMs: null, idleExitAt: null, exitWhenIdle: false, socketPath: null, logPath: null, orphansKilled: 0, holder: { hosts: adopted, adopted, failed: 0, gate: null, handover: 'none', adopting } });

// RW11 H5: a press on the machine's page, through the seam its endpoint has
it('a press hands the chats’ part over once no tool is at work and a new one could write, and not where it couldn’t', async () => {
  let inFlight = 1;
  let seam: DaemonServices | null = null;
  const endpoint = { start: async (services: DaemonServices) => void (seam = services), stop: async () => {}, status: () => null, enrollment: () => null, cli: async () => ({ code: 0, out: '' }) } satisfies EndpointModule;
  scene.engineSpawn = {
    answers: {
      'host.handover': () => {
        scene.lastEngine().handOver();
        return { state: 'detaching' };
      },
      'host.supervisorStatus': () => ({ ...holder(0), startedAt: scene.lastEngine().supervisor.startedAt, holder: { ...holder(0).holder, inFlight } }),
    },
  };
  const daemon = await scene.start({ endpoint });
  const renew = seam!.renew!;
  expect(renew.stands('chats')).toEqual({ is: 'rests' });
  daemon.hosts.wake('engine-host');
  await until(() => renew.stands('chats').is === 'runs');
  const old = scene.lastEngine();
  const stood = renew.stands('chats');
  const ledger = join(scene.profile.dir, 'ops.jsonl');
  const quiet = () => {
    inFlight = 0;
    old.emitRaw('host.supervisorStatus', { ...holder(0), startedAt: old.supervisor.startedAt, rows: Math.random(), holder: { ...holder(0).holder, inFlight } });
  };

  expect([renew.room(), await renew.chats()]).toEqual([null, 'taken']);
  rmSync(ledger, { force: true });
  mkdirSync(ledger); // since the press nothing can be written there any more
  expect(renew.room()).toBe('no-write');
  daemon.hosts.sayReady('engine-host');
  quiet();
  await until(() => !renew.renewing('chats'));
  expect([old.named('host.handover'), renew.stands('chats')]).toEqual([[], stood]);

  rmdirSync(ledger);
  expect(await renew.chats()).toBe('taken');
  await until(() => scene.engines.length === 2 && renew.stands('chats').is === 'runs');
  expect(renew.stands('chats')).not.toEqual(stood);
  expect([old.named('host.handover').length, daemon.hosts.snapshot('engine-host').restarts, scene.processes.kills]).toEqual([1, 0, []]);
});

describe('daemon.restartEngineHost', () => {
  it('detaching: answered once the successor is welcomed and its adoptions have ended, with its pid and the sessions it adopted', async () => {
    let successorAsked = 0;
    scene.engineSpawn = {
      answers: {
        'host.handover': () => {
          scene.lastEngine().handOver(); // the exit order, after the answer
          return { state: 'detaching' };
        },
        // the successor's start: adopting until its second status
        'host.supervisorStatus': () => (scene.engines.length > 1 ? holder(2, ++successorAsked < 2) : holder(0)),
      },
    };
    const daemon = await scene.start();
    daemon.hosts.wake('engine-host');
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const old = scene.lastEngine();
    const app = await scene.app('machine');
    const answer = await app.request('daemon.restartEngineHost', undefined, 20_000);
    expect(old.named('host.handover')).toEqual([{ graceMs: 10_000 }]);
    expect(scene.engines).toHaveLength(2);
    expect(answer).toEqual({ t: 'res', id: expect.any(String), ok: true, value: { state: 'detaching', inFlight: 0, pid: scene.lastEngine().pid, adopted: 2 } });
    expect(successorAsked).toBe(2);
    expect(scene.logs).toContainEqual(expect.stringContaining(`restart --engine-host: pid ${old.pid} → ${scene.lastEngine().pid}, 2 sessions adopted`));
  });

  // O16 panel 1 (scalpel-3#2): the successor that crashes during its adoptions and is replaced is not paired with its
  // replacement's count; the answer follows the newest successor and names its pid with what it adopted
  it('detaching, the successor replaced before its adoptions end: the answer names the replacement’s pid with its own count', { timeout: 20_000 }, async () => {
    scene.engineSpawn = {
      answers: {
        'host.handover': () => {
          scene.lastEngine().handOver();
          return { state: 'detaching' };
        },
        'host.supervisorStatus': () => {
          if (scene.engines.length !== 2) return holder(scene.engines.length > 2 ? 3 : 0);
          // the first successor, served (the restart's poll of its adoptions): it crashes while adopting
          if (daemon.hosts.snapshot('engine-host').state === 'ready') void scene.lastEngine().supervisor.die({ keepLock: true });
          return holder(2, true);
        },
      },
    };
    const daemon = await scene.start();
    daemon.hosts.wake('engine-host');
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const app = await scene.app('machine');
    const answer = await app.request('daemon.restartEngineHost', undefined, 20_000);
    expect(scene.engines).toHaveLength(3);
    const [, first, replacement] = scene.engines;
    expect(answer).toMatchObject({ ok: true, value: { state: 'detaching', inFlight: 0, pid: replacement!.pid, adopted: 3 } });
    expect(replacement!.pid).not.toBe(first!.pid);
  });
});

// The handover beside the park's guard on clients' engine-host requests (P5 O5 landing 1, engine-requests.ts; D40, D56):
// a handover is never a park ask, so nothing waits on the park's exit bound for it and no ask is taken back from it; a
// request the old host was sent is answered by it before it is asked to hand over; one sent once the handover began is
// held for the successor; a park ask and a handover, in either order, end in one successor or one park.
describe('the handover and the park', () => {
  const PING = { pid: 1, uptimeMs: 1, hostVersion: 'stand-in' };
  const TAKEN_BACK = 'taking back the engine host’s exit when idle';
  const WAITED = (name: string) => `[hosts] ${name} arrived after the engine host was asked to park: waiting for its exit`;
  const status = { 'host.supervisorStatus': () => holder(0) };

  // the park clock at 200 ms, set as an app sets it; the app gone
  async function parkClockAt200() {
    const daemon = await scene.start();
    const app = await scene.app();
    await app.request('host.configure', { idleExitMs: 200 });
    app.leave();
    return daemon;
  }

  it('a request the old host was sent before the handover is answered by it; the handover is asked once it is', async () => {
    scene.engineSpawn = {
      answers: {
        ...status,
        'engine.ping': () => sleep(300).then(() => ({ ...PING, hostVersion: `pid ${scene.lastEngine().supervisor.pid}` })),
        'host.handover': () => {
          scene.lastEngine().handOver();
          return { state: 'detaching' };
        },
      },
    };
    const daemon = await scene.start();
    daemon.hosts.wake('engine-host');
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const old = scene.lastEngine();
    const cli = await scene.app('machine', { capabilities: [] });
    const ping = cli.request('engine.ping', undefined, 20_000);
    await until(() => old.named('engine.ping').length === 1);
    const restarted = await cli.request('daemon.restartEngineHost', undefined, 20_000);
    expect(await ping).toMatchObject({ ok: true, value: { hostVersion: `pid ${old.supervisor.pid}` } }); // the old host's answer
    expect(old.calls.map((call) => call.name).filter((name) => name === 'engine.ping' || name === 'host.handover')).toEqual(['engine.ping', 'host.handover']);
    expect(restarted).toMatchObject({ ok: true, value: { state: 'detaching', pid: scene.lastEngine().supervisor.pid } });
  });

  it('a park asked of a host that stays (it holds rows), then the handover: one successor, no park, nothing taken back; a request waiting on the park goes to the successor', async () => {
    scene.engineSpawn = {
      answers: { ...status, 'engine.ping': () => ({ ...PING, hostVersion: `pid ${scene.lastEngine().supervisor.pid}` }), 'host.handover': () => {
        scene.lastEngine().handOver(100);
        return { state: 'detaching' };
      } },
    };
    const daemon = await parkClockAt200();
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const old = scene.lastEngine();
    await until(() => old.supervisor.exits.includes('idle'), 3_000, 'the park clock’s ask'); // armed; it stays
    const cli = await scene.app('machine', { capabilities: [] });
    const ping = cli.request('engine.ping', undefined, 20_000);
    await until(() => scene.logs.includes(WAITED('engine.ping')));
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const asked = Date.now();
    const restarted = await cli.request('daemon.restartEngineHost', undefined, 20_000);
    expect(restarted).toMatchObject({ ok: true, value: { state: 'detaching', pid: scene.lastEngine().supervisor.pid } });
    expect(await ping).toMatchObject({ ok: true, value: { hostVersion: `pid ${scene.lastEngine().supervisor.pid}` } });
    expect(Date.now() - asked).toBeLessThan(3_000);
    expect(old.named('engine.ping')).toEqual([]);
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect(daemon.hosts.parked('engine-host')).toBe(false);
    expect(scene.logs).not.toContain(TAKEN_BACK);
    expect(old.named('host.exitWhenIdle')).toEqual([]);
  });

  it('a park asked of an idle host that exits under the handover’s ask: its successor follows, and the restart is answered', async () => {
    scene.engineSpawn = {
      answers: { ...status, 'host.handover': () => {
        void scene.lastEngine().supervisor.die(); // the idle exit, before any answer
        return new Promise(() => {});
      } },
    };
    const daemon = await scene.start();
    daemon.hosts.wake('engine-host');
    await until(() => daemon.hosts.snapshot('engine-host').state === 'ready');
    const old = scene.lastEngine();
    expect(daemon.hosts.exitSupervisor('idle')).toBe(true); // the park clock's ask, out before the restart
    const cli = await scene.app('machine', { capabilities: [] });
    const restarted = await cli.request('daemon.restartEngineHost', undefined, 20_000);
    expect(restarted).toMatchObject({ ok: true, value: { state: 'detaching', pid: scene.lastEngine().supervisor.pid } });
    expect(scene.lastEngine()).not.toBe(old);
    await sleep(300);
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect(daemon.hosts.parked('engine-host')).toBe(false);
    expect(daemon.hosts.snapshot('engine-host').state).toBe('ready');
    expect([daemon.hosts.snapshot('engine-host').restarts, daemon.hosts.facts('engine-host').lastExit]).toEqual([0, null]); // the idle exit asked: no crash (fix wave 3)
  });
});

// P5 O16 M3b fix wave 2 (#1): `mawsd` closes main's engine-host.sock link the moment its engine host leaves ready, so the
// app's completions of the old host's in-flight calls go by main's machine.sock link (host-supervisor's `viaMachine`),
// whose front forwards them to the host that raised each request: the draining host while it drains, a successor for its
// own; one whose raising host is gone is answered host_unavailable at once and is no need (nothing woken, held or
// launched). The front admits these names from main's local link; the remote endpoint offers only a pane's answer, as an
// act whose `host.op` goes by the same route (UX wave U9).
describe('the completions of the old host’s calls', () => {
  const PANE = (requestId: string) => ({ appSessionId: 'app-1', requestId, pane: 'terminal', target: null, line: null });
  const ANSWER = (requestId: string) => ({ appSessionId: 'app-1', requestId, result: { ok: false, error: 'closed' } });

  async function mainOnMawsd() {
    const daemon = await scene.start();
    const shown: string[] = [];
    const main = scene.appHosts({ emit: (name, payload) => (name === 'maws.pane.show' && void shown.push((payload as { requestId: string }).requestId), true) }, { machine: true });
    void main.start();
    await until(() => main.snapshot('engine-host').state === 'ready' && main.snapshot('machine').state === 'ready' && main.streaming('engine-host') && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'main’s two links, past the attach’s recycle');
    return { daemon, main, shown };
  }

  it('the app’s pane answer during a deferred drain reaches the old host before it detaches; the successor’s own request is answered by the successor; a late answer for the gone host is refused at once', { timeout: 30_000 }, async () => {
    const drain = { inFlight: 1 };
    scene.engineSpawn = {
      answers: {
        ...{ 'host.supervisorStatus': () => holder(0) },
        'maws.pane.answer': () => {
          drain.inFlight = 0; // the old host's show_pane settled
          return { outcome: 'delivered' };
        },
        'host.handover': () => {
          if (drain.inFlight > 0) return { state: 'deferred', inFlight: drain.inFlight };
          scene.lastEngine().handOver();
          return { state: 'detaching' };
        },
      },
    };
    const { daemon, main, shown } = await mainOnMawsd();
    const old = scene.lastEngine();
    await until(() => old.emitRaw('maws.pane.show', PANE('req-old')), 5_000, 'a ready link to the old host'); // written once its link is ready
    await until(() => shown.includes('req-old'), 5_000, 'the old host’s pane request at the app');
    const cli = await scene.app('machine', { capabilities: [] });
    expect(await cli.request('daemon.restartEngineHost')).toMatchObject({ ok: true, value: { state: 'deferred', inFlight: 1 } });
    await until(() => main.snapshot('engine-host').state !== 'ready', 5_000, 'main’s engine-host link closed by mawsd');

    const answered = await main.dispatch('engine-host', 'maws.pane.answer', ANSWER('req-old'));
    expect(answered).toEqual({ ok: true, value: { outcome: 'delivered' } }); // the old host's answer
    expect(old.named('maws.pane.answer')).toEqual([ANSWER('req-old')]);
    expect(old.supervisor.exits).toEqual([]); // delivered before the detach
    await until(() => scene.engines.length === 2 && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'the successor');
    const successor = scene.lastEngine();
    await until(() => successor.emitRaw('maws.pane.show', PANE('req-new')), 5_000, 'a ready link to the successor');
    await sleep(50); // through mawsd's supervisor, which records its raiser
    expect(await cli.request('maws.pane.answer', ANSWER('req-new'))).toMatchObject({ ok: true, value: { outcome: 'delivered' } });
    expect(successor.named('maws.pane.answer')).toEqual([ANSWER('req-new')]);
    const late = await cli.request('maws.pane.answer', ANSWER('req-old'));
    expect(late).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(successor.named('maws.pane.answer')).toEqual([ANSWER('req-new')]); // never the successor's
    expect(old.named('maws.pane.answer')).toHaveLength(1);
  });

  // UX wave U9 (docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M1): another machine's pane answer comes
  // through the remote endpoint as an act, the `host.op` it hands to mawsd's supervisor (src/endpoint/actions.ts). During
  // the drain it reaches the old host, whose pane request (a real host bridge, at the pane's own deadline) it settles
  // before that deadline; a status read sent beside it waits for the successor, which is why the endpoint reads none.
  it('another machine’s pane answer during a deferred drain, carried by the endpoint’s op, settles the old host’s pane request before its deadline', { timeout: 30_000 }, async () => {
    const panes = new HostBridge<{ requestId: RequestId }, unknown>({ send: () => {}, answerMs: PANE_ANSWER_MS });
    const OP = (requestId: string) => ({ opId: `op-pane-answer-${requestId}`, opCreated: '2026-11-13T00:00:00.000Z', member: 'member-b', device: 'device-b1', fingerprint: 'f'.repeat(64), name: 'maws.pane.answer', input: ANSWER(requestId), context: { launchId: 'launch-1', engineSessionId: 'engine-1' } });
    scene.engineSpawn = {
      answers: {
        ...{ 'host.supervisorStatus': () => holder(0) },
        'host.op': (input) => {
          const op = input as { input: { requestId: RequestId; result: unknown } };
          return { state: 'done', result: { ok: true, value: { outcome: panes.answer(op.input.requestId, op.input.result) } } };
        },
        'host.handover': () => {
          if (panes.pending > 0) return { state: 'deferred', inFlight: panes.pending };
          scene.lastEngine().handOver();
          return { state: 'detaching' };
        },
      },
    };
    const { daemon, shown } = await mainOnMawsd();
    const old = scene.lastEngine();
    const settled = panes.request({ requestId: 'req-old' as RequestId }, new AbortController().signal); // show_pane's call, held
    await until(() => old.emitRaw('maws.pane.show', PANE('req-old')), 5_000, 'a ready link to the old host'); // the request's event
    await until(() => shown.includes('req-old'), 5_000, 'the old host’s pane request at the app');
    const cli = await scene.app('machine', { capabilities: [] });
    expect(await cli.request('daemon.restartEngineHost')).toMatchObject({ ok: true, value: { state: 'deferred', inFlight: 1 } });
    await until(() => daemon.hosts.snapshot('engine-host').state !== 'ready', 5_000, 'the old host draining');

    let statusRead = false;
    const status = daemon.hosts.forward('engine-host', { name: 'session.status', input: { appSessionId: 'app-1' } }).finally(() => (statusRead = true));
    const sent = Date.now();
    const answered = await daemon.hosts.forward('engine-host', { name: 'host.op', input: OP('req-old') });
    expect(answered).toMatchObject({ ok: true, value: { state: 'done', result: { ok: true, value: { outcome: 'delivered' } } } }); // the old host's answer
    await expect(settled).resolves.toEqual({ kind: 'answered', answer: ANSWER('req-old').result });
    expect(Date.now() - sent).toBeLessThan(PANE_ANSWER_MS);
    expect(old.named('host.op')).toEqual([OP('req-old')]);
    expect(old.supervisor.exits).toEqual([]); // settled before the detach
    expect(statusRead).toBe(false); // held for the successor
    await until(() => scene.engines.length === 2 && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'the successor');
    await status;
    expect(scene.lastEngine().named('host.op')).toEqual([]); // never the successor's
  });
});

// P5 O16 M3b fix wave 2 (#2): a deliberate stop reaches the host that still owns the drain, by main's machine.sock link
// while its engine-host link is down; that link keeps its `replace`, so whether the stop or the drain ends the old host,
// its close starts the successor: never a park with detached rows.
describe('a deliberate stop during the drain', () => {
  async function deferred(stopAll: () => unknown) {
    scene.engineSpawn = { answers: { 'host.supervisorStatus': () => holder(0), 'host.handover': () => ({ state: 'deferred', inFlight: 1 }), 'host.stopAll': stopAll } };
    const daemon = await scene.start();
    const main = scene.appHosts({}, { machine: true });
    void main.start();
    await until(() => main.snapshot('engine-host').state === 'ready' && main.snapshot('machine').state === 'ready' && main.streaming('engine-host') && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'main’s two links, past the attach’s recycle');
    const old = scene.lastEngine();
    const cli = await scene.app('machine', { capabilities: [] });
    expect(await cli.request('daemon.restartEngineHost')).toMatchObject({ ok: true, value: { state: 'deferred' } });
    await until(() => main.snapshot('engine-host').state !== 'ready', 5_000, 'main’s engine-host link closed by mawsd');
    return { daemon, main, old };
  }
  const exitsAfterAnswer = () => {
    const old = scene.lastEngine();
    setImmediate(() => void old.supervisor.die()); // a stop-all's exit, after its answer
    return { stopped: 2, forced: 0 };
  };

  it('Settings’ stop-all (restartSupervisor {stopSessions: true}) reaches the old host; its close starts the successor', async () => {
    const { daemon, main, old } = await deferred(exitsAfterAnswer);
    expect(await main.restartSupervisor({ stopSessions: true })).toEqual({ ok: true, value: undefined });
    expect(old.named('host.stopAll')).toEqual([{ graceMs: 5_000 }]);
    await until(() => scene.engines.length === 2 && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'the successor');
    expect(daemon.hosts.parked('engine-host')).toBe(false);
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect([daemon.hosts.snapshot('engine-host').restarts, daemon.hosts.facts('engine-host').lastExit]).toEqual([0, null]); // the stop ended it: no crash (fix wave 3)
  });

  it('the quit’s stop-all reaches the old host; its close starts the successor', async () => {
    const { daemon, main, old } = await deferred(exitsAfterAnswer);
    await main.stopAllForQuit(4_000);
    expect(old.named('host.stopAll')).toEqual([{ graceMs: 4_000 }]);
    await until(() => scene.engines.length === 2 && daemon.hosts.snapshot('engine-host').state === 'ready', 10_000, 'the successor');
    expect(daemon.hosts.parked('engine-host')).toBe(false);
  });
});
