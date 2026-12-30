// `mawsd`'s endpoint seam (P5 O2 M5; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, "The endpoint seam"), through a
// fake EndpointModule over the daemon in this process and stand-in hosts on real sockets (test/support/mawsd-scene.ts):
// when it stops, what its dispatch does, its document channels beside the app's, and a remote viewer's interest against the park clock.
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { MawsdScene, sleep, until } from '../../test/support/mawsd-scene';
import type { AppSessionId } from '@shared/graph/ids';
import { endableClientRef } from '@shared/ipc/client';
import type { DaemonServices, EndpointModule } from './endpoint-seam';
import { ATTACHMENT_CAPABILITY, ENGINE_PLACES_CAPABILITY } from '@shared/host/socket-protocol';

// The bound on the endpoint's stop, 2.5 s in the product, shortened so its case does not wait it out
vi.mock('./endpoint-seam', async (original) => ({ ...(await original<typeof import('./endpoint-seam')>()), ENDPOINT_STOP_MS: 300 }));

let scene: MawsdScene;

beforeEach(() => {
  scene = new MawsdScene('maws-ms-');
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n--- the hosts' logs\n${scene.supervisors.flatMap((s) => s.logs).join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

const BASE = 2 ** 31;
const ACTOR = { kind: 'session' as const, appSessionId: 'app-1' as AppSessionId };
const ARTIFACT = '6f1c1d2e-3b4a-4c5d-8e9f-0a1b2c3d4e5f';

class FakeEndpoint implements EndpointModule {
  services: DaemonServices | null = null;
  stopped = 0;
  stopImpl: () => Promise<void> = async () => {};
  readonly cliCalls: unknown[][] = [];

  async start(services: DaemonServices): Promise<void> {
    this.services = services;
  }
  stop(): Promise<void> {
    this.stopped += 1;
    return this.stopImpl();
  }
  status(): unknown {
    return { enrolled: false };
  }
  enrollment(): null {
    return null;
  }
  async cli(command: string, args: readonly string[], secret?: string): Promise<{ code: number; out: string }> {
    this.cliCalls.push([command, args, secret]);
    return { code: 0, out: `${command} ${args.join(' ')}` };
  }
  get s(): DaemonServices {
    if (!this.services) throw new Error('not started');
    return this.services;
  }
}

async function started(extra: Parameters<MawsdScene['start']>[0] = {}) {
  const endpoint = new FakeEndpoint();
  const daemon = await scene.start({ endpoint, ...extra });
  return { endpoint, daemon };
}

describe('the seam’s life', () => {
  it('its dispatch wakes a parked host and answers raw; machine requests are the daemon namespace, daemon.endpoint its cli', async () => {
    scene.engineSpawn = { answers: { 'engine.ping': () => ({ pid: 1, extra: 'raw' }) } };
    const { endpoint, daemon } = await started();
    await expect(endpoint.s.dispatch('engine-host', 'engine.ping', undefined)).resolves.toMatchObject({ ok: true, value: { pid: 1, extra: 'raw' } });
    expect(scene.spawn).toHaveBeenCalledOnce();
    expect(daemon.hosts.parked('pty-host')).toBe(true);
    const status = await endpoint.s.dispatch('machine', 'daemon.status', undefined);
    expect(status).toMatchObject({ ok: true, value: { pid: process.pid, kind: 'private', machine: daemon.ref, endpoint: { present: true, detail: { enrolled: false } } } });
    await expect(endpoint.s.dispatch('machine', 'daemon.endpoint', { command: 'enroll', args: ['--hub', 'h'], secret: 's3cret' })).resolves.toMatchObject({ ok: true, value: { code: 0, out: 'enroll --hub h' } });
    expect(endpoint.cliCalls).toEqual([['enroll', ['--hub', 'h'], 's3cret']]);
    expect(scene.logs.join('\n')).not.toContain('s3cret');
  });

  it('only the local relay decides when to ask for an ended title and date', async () => {
    const conversation = '11111111-1111-4111-8111-111111111111';
    let engine = false;
    let terminal = false;
    scene.engineSpawn = {
      capabilities: [ATTACHMENT_CAPABILITY, ENGINE_PLACES_CAPABILITY, 'engine.places.ended'],
      answers: {
        'engine.sessions': () => engine ? [{ engineSessionId: conversation, process: 'running' }] : [],
        'fs.holders': () => ({ holders: terminal ? [{ sessionId: conversation }] : [], refreshedAt: new Date().toISOString() }),
        'history.window': input => ({ is: 'window', conversation, session: (input as { ended?: true }).ended
          ? { is: 'ended', title: 'Old chat', at: '2026-12-01T00:00:00Z' } : { is: 'there', appSessionId: 'still-listed' } }),
      },
    };
    const { endpoint } = await started();
    const app = await scene.app();
    const ask = (ended?: true) => app.request('history.window', { of: { conversation }, from: { end: true }, maxBytes: 8192, ended });
    expect(await ask()).toMatchObject({ ok: true, value: { session: { is: 'ended', title: 'Old chat', at: '2026-12-01T00:00:00Z' } } });
    engine = true;
    expect(await ask(true)).toMatchObject({ ok: true, value: { session: { is: 'there' } } });
    engine = false;
    terminal = true;
    expect(await ask(true)).toMatchObject({ ok: true, value: { session: { is: 'there' } } });
    terminal = false;
    Object.assign(endpoint, { enrollment: () => ({ name: 'local', org: 'org' }), historyEnded: async () => false });
    expect(await ask(true)).toMatchObject({ ok: true, value: { session: { is: 'there' } } });
    Object.assign(endpoint, { historyEnded: async () => true });
    expect(await ask()).toMatchObject({ ok: true, value: { session: { is: 'ended' } } });
  });

  it('offers what this build’s engine host lists while none runs, and only what the one that runs lists', async () => {
    const { endpoint, daemon } = await started();
    const says = () => [endpoint.s.engineHostLists(ENGINE_PLACES_CAPABILITY), endpoint.s.engineHostOffers(ENGINE_PLACES_CAPABILITY)];
    expect(daemon.hosts.parked('engine-host')).toBe(true);
    expect(says()).toEqual([false, true]);
    expect(endpoint.s.engineParked?.()).toBe(true);
    expect(endpoint.s.engineHostOffers('engine.places.ended')).toBe(true);
    expect(endpoint.s.engineHostOffers('engine.none-such')).toBe(false);
    scene.engineSpawn = { capabilities: [ATTACHMENT_CAPABILITY] }; // an older one, met by the request that would have woken this build's
    await endpoint.s.dispatch('engine-host', 'engine.ping', undefined);
    expect(says()).toEqual([false, false]);
    expect(endpoint.s.engineParked?.()).toBe(false);
  });

  it('its parts (RW11 H1): looked at without a host started, and told once the engine host’s ends for good', async () => {
    const ran: string[] = [];
    const { endpoint, daemon } = await started({ restartBackoffMs: [1, 1, 1], machineParts: { home: '/nowhere', run: async (path: string) => (ran.push(path), { status: 1, stdout: '' }), shell: { read: async () => ({ PATH: '' }), answered: () => true } } });
    const parts = endpoint.s.parts!;
    expect(parts.now()).toMatchObject({ maws: { version: expect.any(String) }, chats: { is: 'ok' }, terminals: { is: 'ok' } });
    for (let i = 0; i < 3; i += 1) expect(await parts.check()).toMatchObject({ claude: { is: 'missing' } });
    expect(ran).toEqual([]);
    expect(scene.spawn).not.toHaveBeenCalled();
    expect([daemon.hosts.parked('engine-host'), daemon.hosts.parked('pty-host')]).toEqual([true, true]);
    const told: string[] = [];
    parts.onChange(() => void told.push(parts.now().chats.is));
    scene.engineSpawn = null; // nothing ever answers on its socket
    void endpoint.s.dispatch('engine-host', 'engine.ping', undefined);
    await until(() => parts.now().chats.is === 'down', 20_000);
    expect(parts.now()).toMatchObject({ chats: { is: 'down' }, terminals: { is: 'ok' } });
    expect(told.at(-1)).toBe('down');
  }, 30_000);

  it('the local door (P5 O8 M6b, M4b): machine.sock’s endpoint.local.act, endpoint.local.call and endpoint.local.grants reach the module’s door; the endpoint’s own dispatch is refused them; no door answers unavailable', async () => {
    const acts: unknown[] = [];
    const calls: unknown[][] = [];
    const { endpoint } = await started();
    const app = await scene.app('machine');
    await expect(app.request('endpoint.local.act', { action: { action: 'record.access' } })).resolves.toMatchObject({ ok: true, value: { state: 'refused', reason: 'unavailable' } });
    await expect(app.request('endpoint.local.call', { name: 'record.policy', input: null })).resolves.toMatchObject({ ok: true, value: { ok: false, code: 'unavailable' } });
    await expect(app.request('endpoint.local.grants', undefined)).resolves.toMatchObject({ ok: true, value: { ok: false, code: 'unavailable' } }); // P5 O8 M4b
    Object.assign(endpoint, {
      local: {
        act: async (action: unknown) => (acts.push(action), { state: 'done', result: { changed: true, policyRev: 3 } }),
        call: async (name: string, input: unknown) => (calls.push([name, input]), { ok: true, output: name === 'endpoint.grants' ? { members: [] } : { supported: false } }),
      },
    });
    await expect(app.request('endpoint.local.act', { action: { action: 'record.access' } })).resolves.toMatchObject({ ok: true, value: { state: 'done', result: { changed: true, policyRev: 3 } } });
    await expect(app.request('endpoint.local.call', { name: 'record.policy', input: { session: 's-1' } })).resolves.toMatchObject({ ok: true, value: { ok: true, output: { supported: false } } });
    expect(acts).toEqual([{ action: 'record.access' }]);
    // P5 O8 M4b: endpoint.local.grants is the door's `endpoint.grants` call
    await expect(app.request('endpoint.local.grants', undefined)).resolves.toMatchObject({ ok: true, value: { ok: true, output: { members: [] } } });
    expect(calls).toEqual([['record.policy', { session: 's-1' }], ['endpoint.grants', null]]);
    await expect(endpoint.s.dispatch('machine', 'endpoint.local.act', { action: { action: 'record.access' } })).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
    await expect(endpoint.s.dispatch('machine', 'endpoint.local.call', { name: 'record.policy', input: null })).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
    await expect(endpoint.s.dispatch('machine', 'endpoint.local.grants', undefined)).resolves.toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(acts).toHaveLength(1);
  });

  it('a request names its asker to the engine host, and the asker’s end reaches it: a remote channel’s close ends its clone there (P5 O7 M2)', async () => {
    const { endpoint } = await started();
    const channel = endableClientRef('device-1/channel-1');
    await expect(endpoint.s.dispatch('engine-host', 'engine.ping', undefined, channel)).resolves.toMatchObject({ ok: true });
    const clone = scene.engines.at(-1)!.clients.at(-1)!;
    expect(clone.id).toMatch(/\/device-1\/channel-1$/);
    let gone = false;
    clone.onGone(() => void (gone = true));
    expect(gone).toBe(false);
    channel.end();
    await until(() => gone, 2_000, 'the engine host’s clone of the channel’s ref ends');
  });

  it('stop is first in the exit order, awaited, and at most its bound', async () => {
    const { endpoint, daemon } = await started();
    const app = await scene.app();
    let appClosedAtStop: boolean | null = null;
    endpoint.stopImpl = () => {
      appClosedAtStop = app.closed;
      return new Promise(() => {}); // never settles
    };
    const began = Date.now();
    await daemon.stop('test');
    const took = Date.now() - began;
    expect(endpoint.stopped).toBe(1);
    expect(appClosedAtStop).toBe(false);
    expect(took).toBeGreaterThanOrEqual(290);
    expect(took).toBeLessThan(4_500);
    expect(scene.exits).toEqual([0]);
    await until(() => app.closed);
  });

  // P5 O10 M10: an unenrolled daemon starts its endpoint at its first command (lever (a)), maybe with an app attached and
  // the engine-host link up; a listener that comes then hears the state as it stands, as one at start would have heard it
  // arrive. At start step 7 neither is on yet, so a listener then hears nothing at once.
  it('onAttachment and onUpstream tell a listener that comes later the state as it stands', async () => {
    const { endpoint } = await started();
    const early: string[] = [];
    endpoint.s.onAttachment((attached) => void early.push(`attached ${attached}`));
    endpoint.s.onUpstream((link) => void early.push(`link ${link.connected}`));
    expect(early).toEqual([]);
    await scene.app();
    await until(() => early.includes('attached true') && early.at(-1) === 'link true', 3_000, 'the attach and its link');
    const late: unknown[] = [];
    endpoint.s.onAttachment((attached) => void late.push(attached));
    endpoint.s.onUpstream((link) => void late.push(link));
    const generation = (late[1] as { generation?: number } | undefined)?.generation;
    expect(late).toEqual([true, { connected: true, generation }]);
    expect(generation).toBeGreaterThan(0);
  });
});

describe('the pty host through the seam', () => {
  it('pty.attach goes with credit: false whatever it asked; pty.ack and pty.checkpoint are refused', async () => {
    const { endpoint } = await started();
    await expect(endpoint.s.dispatch('pty-host', 'pty.attach', { ptyId: 'p-1', credit: true })).resolves.toMatchObject({ ok: true });
    const pty = scene.ptys.at(-1)!;
    expect(pty.named('pty.attach')).toEqual([{ ptyId: 'p-1', credit: false }]);
    for (const name of ['pty.ack', 'pty.checkpoint']) {
      const refused = await endpoint.s.dispatch('pty-host', name, { ptyId: 'p-1', offset: 10, state: '' });
      expect(refused).toMatchObject({ ok: false, error: { code: 'internal', message: expect.stringContaining("the credit is the app's or the daemon's") } });
    }
    expect(pty.named('pty.ack')).toEqual([]);
    expect(pty.named('pty.checkpoint')).toEqual([]);
  });

  // P5 O7 M3: the endpoint's remote terminals end when the pty host dies, and stay across a reconnect to it
  it('tells the endpoint the pty host’s state at each transition: a dropped connection counts no restart, the process’s death one', async () => {
    scene.ptySpawn = { answers: { 'pty.list': () => ({ ptys: [{ ptyId: 'p-1', alive: true, offset: 0 }] }) } }; // a live pty: the host never parks
    const { endpoint } = await started();
    const states: Array<{ state: string; restarts: number; pid: number | null }> = [];
    endpoint.s.onEvent((owner, message) => void (owner === 'pty-host' && message.name === 'pty.hostState' && states.push(message.payload as (typeof states)[number])));
    await expect(endpoint.s.dispatch('pty-host', 'pty.list', undefined)).resolves.toMatchObject({ ok: true });
    await until(() => states.at(-1)?.state === 'ready', 5_000, 'the pty host ready');
    const pty = scene.ptys.at(-1)!;
    const { restarts, pid } = states.at(-1)!;
    // The connection drops, the process lives: reached again, the same pid, no restart counted.
    const seen = states.length;
    for (const socket of pty.supervisor.connections) socket.destroy();
    await until(() => states.length > seen && states.at(-1)?.state === 'ready', 5_000, 'the pty host reached again');
    expect(states.slice(seen).map((s) => [s.state, s.restarts])).toEqual([
      ['restarting', restarts],
      ['ready', restarts],
    ]);
    expect(states.at(-1)!.pid).toBe(pid);
    // The process dies: a restart counted at once, then a new process ready.
    const died = states.length;
    await pty.supervisor.die({ keepLock: true });
    await until(() => states.slice(died).some((s) => s.restarts === restarts + 1), 5_000, 'the restart counted');
    expect(states.slice(died).find((s) => s.restarts === restarts + 1)!.state).toBe('restarting');
  });

  // P5 O7 M3: the act through the pty host's ledger is read by its inner name, as a bare command is
  it('pty.op of an attach goes with its inner credit: false; pty.op of pty.ack or pty.checkpoint is refused before the pty host', async () => {
    const { endpoint } = await started();
    const op = (name: string, input: unknown) => ({ opId: 'op-0001-abcdefghijkl', opCreated: '2026-11-01T00:00:00.000Z', claim: { member: 'm', device: 'd', fingerprint: 'f' }, name, input });
    await expect(endpoint.s.dispatch('pty-host', 'pty.op', op('pty.attach', { ptyId: 'p-1', credit: true }))).resolves.toMatchObject({ ok: true });
    const pty = scene.ptys.at(-1)!;
    expect(pty.named('pty.op')).toEqual([op('pty.attach', { ptyId: 'p-1', credit: false })]);
    for (const name of ['pty.ack', 'pty.checkpoint']) {
      const refused = await endpoint.s.dispatch('pty-host', 'pty.op', op(name, { ptyId: 'p-1', offset: 10, state: '' }));
      expect(refused).toMatchObject({ ok: false, error: { code: 'internal', message: expect.stringContaining(`${name} through the endpoint`) } });
    }
    await expect(endpoint.s.dispatch('pty-host', 'pty.op', op('pty.listFor', { appSessionId: 'a' }))).resolves.toMatchObject({ ok: true });
    expect(pty.named('pty.op')).toHaveLength(2); // the attach and the listing went on, unchanged but for the attach's credit
    expect(pty.named('pty.op')[1]).toEqual(op('pty.listFor', { appSessionId: 'a' }));
  });
});

describe('the endpoint’s document channels', () => {
  async function linked(extra: Parameters<typeof started>[0] = {}) {
    const ctx = await started(extra);
    const links: { connected: boolean; generation: number }[] = [];
    ctx.endpoint.s.onUpstream((link) => void links.push(link));
    const frames: { channel: number; bytes: Uint8Array }[] = [];
    ctx.endpoint.s.onFrame((frame) => {
      if (frame.owner === 'engine-host') frames.push({ channel: frame.channel, bytes: frame.bytes });
    });
    const closed: [number, string][] = [];
    ctx.endpoint.s.documents.onClosed((channel, reason) => void closed.push([channel, reason]));
    return { ...ctx, links, frames, closed };
  }

  it('the endpoint’s channel at 2^31 and the app’s at 1 carry their own frames; a channel below 2^31 is not the endpoint’s', async () => {
    const { endpoint, links, frames } = await linked();
    const app = await scene.app();
    await until(() => links.at(-1)?.connected === true && links.length >= 3, 3_000, 'the attach’s fresh link'); // wake, recycle
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: 7, artifactId: ARTIFACT, actor: ACTOR })).toBe(false);
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    app.post({ t: 'documents.open', channel: 1, artifactId: ARTIFACT, actor: ACTOR });
    const engine = scene.lastEngine();
    await until(() => engine.docs.length === 2, 3_000, 'both channels upstream');
    expect(endpoint.s.documents.frame(BASE, Uint8Array.of(9))).toBe(true);
    app.port!.postDoc(1, Uint8Array.of(1));
    await until(() => frames.length === 1 && app.frames.length === 1, 3_000, 'the echoes');
    expect(frames).toEqual([{ channel: BASE, bytes: Uint8Array.of(9, 0xff) }]);
    expect(app.frames).toEqual([{ channel: 1, bytes: Uint8Array.of(1, 0xff) }]);
    endpoint.s.documents.close(BASE);
    expect(endpoint.s.documents.frame(BASE, Uint8Array.of(9))).toBe(false);
    await until(() => engine.docs.filter((doc) => doc.closed).length === 1, 3_000, 'the endpoint’s close upstream');
  });

  it('the host’s reset of the endpoint’s channel reaches onClosed with reset, the app’s attachment unchanged', async () => {
    scene.engineSpawn = { docHighWater: 1024 };
    const { endpoint, links, closed } = await linked();
    const attachments: boolean[] = [];
    endpoint.s.onAttachment((attached) => void attachments.push(attached));
    const app = await scene.app();
    await until(() => links.at(-1)?.connected === true && links.length >= 3, 3_000, 'the attach’s fresh link');
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    const engine = scene.lastEngine();
    await until(() => engine.docs.length === 1, 3_000, 'the channel upstream');
    engine.supervisor.connections.at(-1)!.cork(); // the host's writes queue past the high-water mark
    for (let i = 0; i < 4; i++) endpoint.s.documents.frame(BASE, new Uint8Array(4096));
    await until(() => engine.supervisor.logs.some((line) => line.includes(`channel ${BASE} reset`)), 3_000, 'the host’s reset');
    engine.supervisor.connections.at(-1)!.uncork(); // its documents.closed was queued behind the frames
    await until(() => closed.length === 1, 3_000, 'the reset');
    expect(closed).toEqual([[BASE, 'reset']]);
    expect(attachments).toEqual([true]);
    expect(app.closed).toBe(false);
  });

  it('an open channel is a park need: the engine host is never armed under it past the idle time, and once it is closed the idle time runs again from the close (P5 O7 M5b)', async () => {
    const { endpoint, links, closed } = await linked();
    const app = await scene.app();
    await app.request('host.configure', { idleExitMs: 200 });
    endpoint.s.interest.report('viewer-1', ['s-remote' as never]); // the park held off while the app's departure settles
    const engine = scene.lastEngine();
    const before = links.length;
    app.leave();
    await until(() => links.slice(before).some((link) => !link.connected) && links.at(-1)?.connected === true, 3_000, 'the departure’s fresh link');
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    endpoint.s.interest.drop('viewer-1');
    await sleep(500); // past the idle time twice over
    expect(engine.supervisor.exits).toEqual([]);
    endpoint.s.documents.close(BASE);
    await sleep(100);
    expect(engine.supervisor.exits, 'none at the close: the idle time runs from it').toEqual([]);
    await until(() => engine.supervisor.exits.includes('idle'), 3_000, 'the park clock');
    expect(closed).toEqual([]);
  });

  it('an upstream reconnect with no app: each open channel closes upstream, then disconnected, then connected with the next generation; open is false between', async () => {
    const { endpoint, links, closed } = await linked();
    await endpoint.s.dispatch('engine-host', 'engine.ping', undefined);
    await until(() => links.length === 1);
    expect(links).toEqual([{ connected: true, generation: 1 }]);
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE + 1, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    const order: string[] = [];
    let openBetween: boolean | null = null;
    endpoint.s.documents.onClosed((channel, reason) => void order.push(`closed ${channel - BASE} ${reason}`));
    endpoint.s.onUpstream((link) => {
      order.push(`upstream ${link.connected} ${link.generation}`);
      if (!link.connected) openBetween = endpoint.s.documents.open({ t: 'documents.open', channel: BASE + 2, artifactId: ARTIFACT, actor: ACTOR });
    });
    scene.lastEngine().supervisor.dropClient(); // a quiet loss: the host lives on
    await until(() => links.length === 3, 3_000, 'the reconnect');
    // the listener came while the link was up, and heard that first (O10 M10)
    expect(order).toEqual(['upstream true 1', 'closed 0 upstream', 'closed 1 upstream', 'upstream false 1', 'upstream true 2']);
    expect(closed).toEqual([
      [BASE, 'upstream'],
      [BASE + 1, 'upstream'],
    ]);
    expect(openBetween).toBe(false);
    expect(endpoint.s.documents.open({ t: 'documents.open', channel: BASE + 2, artifactId: ARTIFACT, actor: ACTOR })).toBe(true);
    expect(scene.spawn).toHaveBeenCalledOnce();
  });
});

describe('a remote viewer’s interest and the park clock', () => {
  it('a reported session keeps the engine host from being armed past the idle time, and joins the union upstream; once dropped, the clock arms', async () => {
    const { endpoint } = await started();
    const app = await scene.app();
    await app.request('host.configure', { idleExitMs: 200 });
    endpoint.s.interest.report('viewer-1', ['s-remote' as never]);
    const engine = scene.lastEngine();
    await until(() => JSON.stringify(engine.named('host.interest').at(-1)) === JSON.stringify({ sessions: ['s-remote'] }), 3_000, 'the union upstream');
    app.leave();
    await sleep(500); // past the idle time twice over
    expect(engine.supervisor.exits).toEqual([]);
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: ['s-remote'] }); // still held through the departure's recycle
    endpoint.s.interest.drop('viewer-1');
    await until(() => engine.supervisor.exits.includes('idle'), 3_000, 'the park clock');
    expect(engine.named('host.interest').at(-1)).toEqual({ sessions: [] });
  });
});
