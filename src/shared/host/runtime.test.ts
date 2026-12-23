import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import type { ClientRef } from '../ipc/client';
import type { WireRegistry } from '../ipc/registry';
import { createHostRuntime, HostCommandError, parentPortListener, type HostEmit, type HostPort } from './runtime';

// A fake MessagePortMain: what the runtime posts is recorded; `deliver` plays main posting a message to the host.
function fakePort() {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const posted: unknown[] = [];
  const port: HostPort = {
    on: (_event, listener) => void listeners.push(listener),
    postMessage: (message) => void posted.push(message),
    start: vi.fn(),
  };
  return {
    port,
    posted,
    deliver: async (data: unknown) => {
      listeners.forEach((l) => l({ data }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const PING = { pid: 42, uptimeMs: 10, hostVersion: 'test' };

describe('startup request admission', () => {
  beforeEach(() => vi.restoreAllMocks());

  function startup() {
    let open!: () => void;
    const ready = new Promise<void>((resolve) => { open = resolve; });
    return { ready, open };
  }
  const write = (id: string, data: string) => ({ t: 'req', id, name: 'pty.write', input: { ptyId: 'p', data } });

  it('holds requests at ingress and admits the served port in arrival order when startup settles', async () => {
    const gate = startup();
    const called: string[] = [];
    const fake = fakePort();
    createHostRuntime((on) => {
      on('pty.write', async ({ data }) => { called.push(data); });
      return gate.ready;
    }).serve(fake.port);
    await fake.deliver(write('1', 'first window'));
    await fake.deliver(write('2', 'second window'));
    expect(called).toEqual([]);
    expect(fake.posted).toEqual([]);
    gate.open();
    await fake.deliver(write('3', 'after startup'));
    expect(called).toEqual(['first window', 'second window', 'after startup']);
  });

  it.each(['detached', 'replaced', 'write failed'] as const)('drops queued requests from a %s connection and preserves the new source’s order', async (end) => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const gate = startup();
    const called: string[] = [];
    let emit!: HostEmit;
    const runtime = createHostRuntime((on, e) => {
      emit = e;
      on('pty.write', async ({ data }) => { called.push(data); });
      return gate.ready;
    });
    const old = fakePort();
    let writable = true;
    const oldPort: HostPort = { ...old.port, postMessage: (message) => writable ? old.port.postMessage(message) : false };
    const fresh = fakePort();
    runtime.serve(oldPort);
    runtime.setReady();
    await old.deliver(write('old', 'vanished caller'));
    if (end === 'detached') runtime.detach();
    if (end === 'write failed') {
      writable = false;
      expect(emit('pty.data', { ptyId: 'p' as never, offset: 0, data: new Uint8Array([1]) })).toBe(false);
    }
    if (end === 'replaced') {
      runtime.serve(fresh.port);
      await fresh.deliver(write('new1', 'new first'));
      await fresh.deliver(write('new2', 'new second'));
      expect(called).toEqual([]);
    }
    gate.open();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(old.posted).toEqual([]);
    if (end !== 'replaced') {
      expect(called).toEqual([]);
      runtime.serve(fresh.port);
      await fresh.deliver(write('new1', 'new first'));
      await fresh.deliver(write('new2', 'new second'));
    }
    expect(called).toEqual(['new first', 'new second']);
  });
});

describe('host runtime speaks the host protocol', () => {
  beforeEach(() => vi.restoreAllMocks());

  // C3 start: typed errors through the host runtime (C3 execution document, Interfaces "Typed errors through the host
  // runtime"): a HostCommandError keeps its code across the port; anything else still answers `internal`.
  it('forwards a HostCommandError with its code intact, and a plain Error still answers internal', async () => {
    const fake = fakePort();
    createHostRuntime((on) => {
      on('engine.ping', async () => {
        throw new HostCommandError({ code: 'timeout', message: 'get_usage unanswered after 8 s' });
      });
    }).serve(fake.port);
    await fake.deliver({ t: 'req', id: '9', name: 'engine.ping', input: undefined });
    expect(fake.posted).toEqual([{ t: 'res', id: '9', ok: false, error: { code: 'timeout', message: 'get_usage unanswered after 8 s' } }]);

    const plain = fakePort();
    createHostRuntime((on) => {
      on('engine.ping', async () => {
        throw new Error('boom');
      });
    }).serve(plain.port);
    await plain.deliver({ t: 'req', id: '10', name: 'engine.ping', input: undefined });
    expect(plain.posted).toEqual([{ t: 'res', id: '10', ok: false, error: { code: 'internal', message: 'boom' } }]);
  });
  // C3 end
  // UX wave U11g (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, R2): a custom connector's entry
  // refused for a value too long, and for a control character in a value, is answered with an error that, like every
  // line logged meanwhile, holds no part of the value
  it('refuses connectors.addJson for a value too long or holding a control character without echoing the value', async () => {
    const logged = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const fake = fakePort();
    const handler = vi.fn(async () => ({ opId: 'op-1' }));
    createHostRuntime((on) => on('connectors.addJson', handler)).serve(fake.port);
    let id = 0;
    const values = [`value-one-${'x'.repeat(8_200)}`, 'value-one\u0007more'];
    for (const value of values) {
      for (const entry of [{ type: 'http', url: 'https://files.example.test/mcp', headers: [{ name: 'X-Files-Key', value }] }, { type: 'stdio', command: 'files-probe', args: [], env: [{ name: 'FILES_PROBE_KEY', value }] }]) {
        const input = { cwd: '/tmp/files-probe', binary: '/opt/claude/bin/claude', name: 'files-probe', scope: 'local', entry, folder: '/tmp/files-probe' };
        await fake.deliver({ t: 'req', id: `v${++id}`, name: 'connectors.addJson', input });
        const answer = fake.posted.at(-1);
        expect(answer).toMatchObject({ t: 'res', ok: false, error: { code: 'invalid_input' } });
        const said = [JSON.stringify(answer), ...logged.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call, (_key, v: unknown) => (v instanceof Error ? v.message : v))))].join('\n');
        for (const form of [value, JSON.stringify(value).slice(1, -1)]) expect(said.includes(form)).toBe(false);
      }
    }
    expect(handler).not.toHaveBeenCalled();
    for (const spy of logged) spy.mockRestore();
  });
});

// E10: the runtime's client hooks (E10 execution document, Interfaces "The host runtime"). Events flow only to a
// connected client that said `ready`; the connect hooks run synchronously at it, before any later event.
describe('host runtime client hooks', () => {
  beforeEach(() => vi.restoreAllMocks());

  const ITEMS = { appSessionId: 'app-1', items: [] } as never;

  function engineHost(hooks: (() => void)[] = []) {
    let emit!: HostEmit;
    const runtime = createHostRuntime((on, e) => {
      on('engine.ping', async () => PING);
      emit = e;
    });
    for (const hook of hooks) runtime.onConnect(hook);
    return { runtime, emit: () => emit('session.brokerItems', ITEMS) };
  }

  it('runs the connect hooks synchronously at ready, in order, with events already flowing to the client', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = fakePort();
    const order: string[] = [];
    const host = engineHost([
      () => {
        order.push('first');
        expect(host.emit()).toBe(true);
      },
      () => {
        order.push('second');
        throw new Error('a failing hook does not stop the next');
      },
      () => void order.push('third'),
    ]);
    host.runtime.serve(fake.port);
    expect(order).toEqual([]);
    host.runtime.setReady();
    expect(order).toEqual(['first', 'second', 'third']);
    expect(fake.posted).toHaveLength(1);
  });

  it('a second serve replaces the port: a ready from the old one is ignored and events reach only the new one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = fakePort();
    const second = fakePort();
    const hook = vi.fn();
    const { runtime, emit } = engineHost([hook]);
    runtime.serve(first.port);
    runtime.setReady();
    runtime.serve(second.port);
    expect(runtime.hasClient()).toBe(false);
    await first.deliver({ t: 'ready' });
    expect(runtime.hasClient()).toBe(false);
    await second.deliver({ t: 'ready' });
    expect(emit()).toBe(true);
    expect(hook).toHaveBeenCalledTimes(2);
    expect(first.posted).toEqual([]);
    expect(second.posted).toHaveLength(1);
    // A replaced source must not invoke handlers, even if an already buffered request arrives afterward.
    await first.deliver({ t: 'req', id: 'old', name: 'engine.ping', input: undefined });
    expect(first.posted).toEqual([]);
  });

  // E10 Task 2.3: a false from emit is told apart by hasClient: a port that wrote nothing is a client gone for good (a
  // socket port never recovers), while an invalid payload leaves the client connected
  it('a port that wrote nothing ends the client; an invalid payload does not', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = fakePort();
    let writable = true;
    const port: HostPort = { ...fake.port, postMessage: (message) => (writable ? void fake.posted.push(message) : false) };
    let emit!: HostEmit;
    const runtime = createHostRuntime((on, e) => {
      on('engine.ping', async () => PING);
      emit = e;
    });
    runtime.serve(port);
    runtime.setReady();
    expect(emit('session.brokerItems', { appSessionId: 'app-1', items: 'not a list' } as never)).toBe(false);
    expect(runtime.hasClient()).toBe(true);
    writable = false;
    expect(emit('session.brokerItems', ITEMS)).toBe(false);
    expect(runtime.hasClient()).toBe(false);
    writable = true;
    expect(emit('session.brokerItems', ITEMS)).toBe(false); // nothing more goes to that port
    expect(fake.posted).toEqual([]);
  });
});

// E4c start (E4c execution document, Decision Log 31 and 43; X13): the client's going, which the browser bridge settles
// its pending requests on. The runtime learns a ready client left in three places: the socket closed (`detach`), a new
// client replaced it (`serve`), or a write to it failed; each fires the hooks once per ready client.
describe('host runtime: a ready client going (E4c)', () => {
  beforeEach(() => vi.restoreAllMocks());
  const ITEMS = { appSessionId: 'app-1', items: [] } as never;

  function host() {
    let emit!: HostEmit;
    let gone = 0;
    const runtime = createHostRuntime((on, e, client) => {
      on('engine.ping', async () => PING);
      emit = e;
      client.onClientGone(() => void gone++);
    });
    return { runtime, emit: () => emit('session.brokerItems', ITEMS), gone: () => gone };
  }

  it('fires once when a write to the client fails, and not again at the close that follows', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = fakePort();
    let writable = true;
    const port: HostPort = { ...fake.port, postMessage: (message) => (writable ? void fake.posted.push(message) : false) };
    const h = host();
    h.runtime.serve(port);
    h.runtime.setReady();
    expect(h.emit()).toBe(true);
    writable = false;
    expect(h.emit()).toBe(false);
    expect(h.gone()).toBe(1);
    expect(h.emit()).toBe(false);
    h.runtime.detach();
    expect(h.gone()).toBe(1);
  });
});
// E4c end

// P5 O3-D M3 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §D): the app's presence. A client whose
// hello listed `host.attachment` is attached only once it said so; any other is attached while it is the ready client.
describe('host runtime: the app’s presence (P5 O3-D M3)', () => {
  beforeEach(() => vi.restoreAllMocks());
  const DECLARING = { capabilities: ['socket.ptyFrames', 'host.attachment'] };

  function host() {
    let gone = 0;
    let connectionGone = 0;
    const runtime = createHostRuntime((on, _emit, client) => {
      on('engine.ping', async () => PING);
      client.presence.onGone(() => void gone++);
      client.onClientGone(() => void connectionGone++);
    });
    return { runtime, gone: () => gone, connectionGone: () => connectionGone };
  }

  it('a client that did not declare the capability: attached while it is the ready client, its signal refused', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = host();
    expect(h.runtime.presence.attached()).toBe(false);
    h.runtime.serve(fakePort().port, { capabilities: ['socket.ptyFrames'] });
    expect(h.runtime.presence.attached()).toBe(false); // served, not yet ready
    h.runtime.setReady();
    expect(h.runtime.presence.attached()).toBe(true);
    expect(h.runtime.setAttachment(false)).toBe('refused');
    expect(h.runtime.presence.attached()).toBe(true); // nothing changed
    h.runtime.detach();
    expect(h.runtime.presence.attached()).toBe(false);
    expect(h.gone()).toBe(1);
    expect(h.connectionGone()).toBe(1);
  });

  it('a declaring client: not attached at its connect, attached from {attached: true}, gone at {attached: false} with the connection kept', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = host();
    h.runtime.serve(fakePort().port, DECLARING);
    h.runtime.setReady();
    expect(h.runtime.hasClient()).toBe(true);
    expect(h.runtime.presence.attached()).toBe(false);
    expect(h.runtime.setAttachment(true)).toBe('changed');
    expect(h.runtime.presence.attached()).toBe(true);
    expect(h.runtime.setAttachment(true)).toBe('unchanged');
    expect(h.runtime.setAttachment(false)).toBe('changed');
    expect(h.runtime.presence.attached()).toBe(false);
    expect(h.gone()).toBe(1);
    expect(h.connectionGone()).toBe(0); // the connection holds
    expect(h.runtime.hasClient()).toBe(true);
    expect(h.runtime.setAttachment(false)).toBe('unchanged');
    expect(h.gone()).toBe(1);
  });

  it('a declaring client’s signal before its ready line counts from the ready line on', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = host();
    h.runtime.serve(fakePort().port, DECLARING);
    expect(h.runtime.setAttachment(true)).toBe('changed');
    expect(h.runtime.presence.attached()).toBe(false);
    h.runtime.setReady();
    expect(h.runtime.presence.attached()).toBe(true);
  });

  it('a declaring client’s connection end counts as {attached: false}: by detach, by a replacing serve, by a failed write', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const h = host();
    h.runtime.serve(fakePort().port, DECLARING);
    h.runtime.setReady();
    h.runtime.setAttachment(true);
    h.runtime.detach();
    expect(h.gone()).toBe(1);
    // a new connection of the same client starts unattached, whatever the last one said
    h.runtime.serve(fakePort().port, DECLARING);
    h.runtime.setReady();
    expect(h.runtime.presence.attached()).toBe(false);
    h.runtime.setAttachment(true);
    h.runtime.serve(fakePort().port, DECLARING);
    expect(h.gone()).toBe(2);
    h.runtime.setReady();
    expect(h.runtime.presence.attached()).toBe(false);
    let emit!: HostEmit;
    let failed = 0;
    const runtime = createHostRuntime((on, e, client) => {
      on('engine.ping', async () => PING);
      emit = e;
      client.presence.onGone(() => void failed++);
    });
    runtime.serve({ ...fakePort().port, postMessage: () => false }, DECLARING);
    runtime.setReady();
    runtime.setAttachment(true);
    expect(emit('session.brokerItems', { appSessionId: 'app-1', items: [] } as never)).toBe(false);
    expect(failed).toBe(1);
    expect(runtime.presence.attached()).toBe(false);
  });
});

// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, Interfaces §D, D10): the connectors' presence. A client
// whose hello listed `host.connectors` (a post-O4 `mawsd`) owns connector operations and dataset refreshes for as long
// as it is the ready client, app or no app; any other client keys them on the app's presence, as at O3-D.
describe('host runtime: the connectors’ presence (P5 O4 M2)', () => {
  beforeEach(() => vi.restoreAllMocks());
  const PRE_O4_DAEMON = { capabilities: ['socket.ptyFrames', 'host.attachment'] };
  const POST_O4_DAEMON = { capabilities: ['socket.ptyFrames', 'host.attachment', 'host.connectors'] };

  function host() {
    let gone = 0;
    const runtime = createHostRuntime((on, _emit, client) => {
      on('engine.ping', async () => PING);
      client.connectorsPresence.onGone(() => void gone++);
    });
    return { runtime, gone: () => gone };
  }

  it('a client listing host.connectors: attached while it is the ready client, whatever the app’s attachment says', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = host();
    h.runtime.serve(fakePort().port, POST_O4_DAEMON);
    expect(h.runtime.connectorsPresence.attached()).toBe(false); // served, not yet ready
    h.runtime.setReady();
    expect(h.runtime.connectorsPresence.attached()).toBe(true);
    expect(h.runtime.presence.attached()).toBe(false); // no app
    h.runtime.setAttachment(true);
    h.runtime.setAttachment(false); // the app departs: the app's presence falls, the connectors' holds
    expect(h.runtime.presence.attached()).toBe(false);
    expect(h.runtime.connectorsPresence.attached()).toBe(true);
    expect(h.gone()).toBe(0);
    h.runtime.detach(); // the connection's end
    expect(h.runtime.connectorsPresence.attached()).toBe(false);
    expect(h.gone()).toBe(1);
  });

  it('a replacement fires the outgoing client’s hooks under the rule it was served by, then reads the new one’s', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const h = host();
    // a post-O4 mawsd with no app, replaced by a pre-O4 one: the outgoing connection owned the connectors
    h.runtime.serve(fakePort().port, POST_O4_DAEMON);
    h.runtime.setReady();
    h.runtime.serve(fakePort().port, PRE_O4_DAEMON);
    expect(h.gone()).toBe(1);
    h.runtime.setReady();
    expect(h.runtime.connectorsPresence.attached()).toBe(false); // the new one's rule: no app attached
    // a pre-O4 mawsd with no app, replaced by a post-O4 one: nothing owned the connectors, nothing fell
    h.runtime.serve(fakePort().port, POST_O4_DAEMON);
    expect(h.gone()).toBe(1);
    h.runtime.setReady();
    expect(h.runtime.connectorsPresence.attached()).toBe(true);
  });
});

// P3-A M4 start: a document's port on the parent port (docs/doperpowers/plans/2026-10-12-p3-a-store.md, Decision Log 13).
// Main posts `{t: 'doc', channel, artifactId, actor}` with one end of the document's channel; the runtime hands it to
// the handler the register installed, and closes what it cannot hand anywhere.
describe('host runtime: document ports on the parent port (P3-A M4)', () => {
  beforeEach(() => vi.restoreAllMocks());

  const ARTIFACT = '11111111-1111-4111-8111-111111111111';
  const doc = { t: 'doc', channel: 7, artifactId: ARTIFACT, actor: { kind: 'human' } };
  const docPort = () => ({ close: vi.fn(), start: vi.fn(), on: vi.fn(), postMessage: vi.fn() });

  it('hands a doc message and its one port to the register’s handler, after or before the hello alike', () => {
    const opened: unknown[] = [];
    const runtime = createHostRuntime((_on, _emit, client) => client.onDocPort((message, port) => opened.push([message, port])));
    const listen = parentPortListener(runtime);
    const before = docPort();
    listen({ data: doc, ports: [before as never] });
    const hello = fakePort();
    listen({ data: { t: 'hello' }, ports: [hello.port as never] });
    expect(hello.port.start).toHaveBeenCalled(); // the hello still serves
    const after = docPort();
    listen({ data: { ...doc, channel: 8, actor: { kind: 'session', appSessionId: 'app-1' } }, ports: [after as never] });
    expect(opened).toEqual([
      [doc, before],
      [{ ...doc, channel: 8, actor: { kind: 'session', appSessionId: 'app-1' } }, after],
    ]);
    expect(before.close).not.toHaveBeenCalled();
  });
});
// P3-A M4 end

// P5 O1 M5: who asked, on the host side. Every handler is handed a `HandlerContext`. A request that names its client gets
// that client's remote `ClientRef`, one per (served connection, client id), ended by `clientGone` or by the connection's
// end; a request that names none gets the connection's own ref.
describe('host runtime: the handler context (P5 O1 M5)', () => {
  beforeEach(() => vi.restoreAllMocks());

  const PROBE = {
    commands: {
      'probe.echo': { owner: 'machine', input: z.strictObject({ text: z.string() }), output: z.strictObject({ text: z.string(), client: z.string() }) },
    },
    events: {},
    hostEvents: [],
    ptyHostEvents: [],
    machineEvents: [],
    mainOnly: new Set<string>(),
  } as const satisfies WireRegistry;
  const echo = (id: string, client?: string) => ({ t: 'req', id, name: 'probe.echo', input: { text: id }, ...(client ? { client } : {}) });

  it('admits a machine registration and hands it one remote ref per client of the connection, ended by clientGone or the connection', async () => {
    const seen: ClientRef[] = [];
    const runtime = createHostRuntime<typeof PROBE>(
      (on) =>
        on('probe.echo', async ({ text }, { client }) => {
          seen.push(client);
          return { text, client: client.id };
        }),
      { registry: PROBE },
    );
    const fake = fakePort();
    runtime.serve(fake.port);
    await fake.deliver(echo('a', 'page:7.1'));
    await fake.deliver(echo('b', 'page:7.1'));
    await fake.deliver(echo('c', 'page:8.1'));
    await fake.deliver(echo('d'));
    expect(fake.posted).toEqual([
      { t: 'res', id: 'a', ok: true, value: { text: 'a', client: '1/page:7.1' } },
      { t: 'res', id: 'b', ok: true, value: { text: 'b', client: '1/page:7.1' } },
      { t: 'res', id: 'c', ok: true, value: { text: 'c', client: '1/page:8.1' } },
      { t: 'res', id: 'd', ok: true, value: { text: 'd', client: '1' } }, // no client: the connection's own
    ]);
    expect(seen[1]).toBe(seen[0]);
    const [seven, , eight, own] = seen.map((client) => {
      const gone = vi.fn();
      client.onGone(gone);
      return gone;
    });
    await fake.deliver({ t: 'clientGone', client: 'page:7.1' });
    expect(seven).toHaveBeenCalledOnce();
    expect(eight).not.toHaveBeenCalled();
    // an ended client stays ended on this connection: a later request naming it (a held one flushed after a restart) is
    // answered, and its handler gets a ref already gone
    await fake.deliver(echo('e', 'page:7.1'));
    expect(fake.posted.at(-1)).toEqual({ t: 'res', id: 'e', ok: true, value: { text: 'e', client: '1/page:7.1' } });
    const revived = vi.fn();
    seen[4]!.onGone(revived);
    expect(revived).toHaveBeenCalledOnce();
    await fake.deliver({ t: 'clientGone', client: 'page:7.1' }); // a second clientGone for it changes nothing
    expect(seven).toHaveBeenCalledOnce();
    runtime.detach();
    expect(eight).toHaveBeenCalledOnce();
    expect(own).toHaveBeenCalledOnce();
    expect(seven).toHaveBeenCalledOnce();
    const late = vi.fn();
    seen[2]!.onGone(late);
    expect(late).toHaveBeenCalledOnce(); // gone with its connection, so at once
  });
});
