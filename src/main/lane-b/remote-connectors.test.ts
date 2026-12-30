// O4's surfaces on another machine through remote lane B (P5 O7 M5c, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md,
// "O4's surfaces: the grade", "O4's surfaces: leases, the window, delivery on the machine"): the adapter composed as main
// composes it (`routeLaneB` around a base, the roster announcing the links), over the suites' fake link. The lease reads
// cross as calls and the two tool runs as `machine` acts, each bound to its channel; each machine's gate opens with its
// reset, said as main's own word; the window report before a page's lease commands and at each change; Send to on
// the machine within its budget; Connect with its listener.
import { afterEach, describe, expect, it } from 'vitest';
import { endableClientRef, type EndableClientRef } from '@shared/ipc/client';
import type { CommandName, CommandResult, EventName } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import type { ClientWindowShown } from '../client/window-shown';
import type { MainContext } from '../ipc/router';
import { createRemoteLaneB, routeLaneB, type RemoteLaneB } from './remote';
import type { CallbackServer } from './remote-port';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const ART = '11111111-1111-4111-8111-111111111111';
const LEASE = '22222222-2222-4222-8222-222222222222';
const LEASE_2 = '33333333-3333-4333-8333-333333333333';
const PEERS = ['rl2.executor.machine', 'rl2.feeds', 'rl2.artifacts', 'rl2.client-port'];

const adapters: RemoteLaneB[] = [];
afterEach(() => {
  for (const adapter of adapters.splice(0)) adapter.stop();
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function until(check: () => boolean, what: string, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** A page's window, as the veto reads it: shown or not, and each change it says. */
function windowOf(shown: boolean) {
  const listeners = new Set<() => void>();
  const window: ClientWindowShown & { set(shown: boolean): void } = {
    shown: () => shown,
    closed: () => false,
    onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    set(next) {
      shown = next;
      for (const listener of [...listeners]) listener();
    },
  };
  return window;
}

function lab(sendPendingMs = 2_000) {
  const link = new FakeLink();
  link.peers = [...PEERS];
  const links = new Map<MachineRef, FakeLink>([[MINI, link]]);
  const rosterListeners = new Set<(machines: readonly MachineRef[]) => void>();
  const emitted: Array<{ machine: MachineRef; name: EventName; payload: Record<string, unknown> }> = [];
  const own: Array<{ name: string; payload: unknown }> = [];
  const windows = new Map<string, ReturnType<typeof windowOf>>();
  let nextPort = 41_000;
  const adapter = createRemoteLaneB({
    local: LOCAL,
    layout: { get: () => null, onChange: () => () => {} },
    remote: (machine) => links.get(machine) ?? null,
    onRemote: (listener) => (rosterListeners.add(listener), () => void rosterListeners.delete(listener)),
    emit: (machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ machine, name, payload: payload as Record<string, unknown> });
    },
    emitOwn: (name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}`);
      own.push({ name, payload });
    },
    windowShown: (client) => windows.get(client.id) ?? null,
    listenCallback: async () => ({ port: nextPort++, close: () => {} }) as CallbackServer,
    timing: { sendPendingMs, feedRetryMs: [10, 50] },
    log: () => {},
  });
  adapters.push(adapter);
  const route = routeLaneB(async () => ({ ok: true, value: 'base' }) as unknown as CommandResult<CommandName>, (m) => links.get(m) ?? null, adapter);
  const pages = new Map<string, EndableClientRef>();
  /** A page, its window shown or not. */
  const page = (id: string, shown = true) => {
    windows.set(id, windowOf(shown));
    const client = endableClientRef(id);
    pages.set(id, client);
    return client;
  };
  const cmd = (name: string, input: unknown, client: EndableClientRef = pages.get('page-1') ?? page('page-1')) => route(MINI, name as CommandName, input, { client, target: MINI } satisfies MainContext);
  return {
    link,
    links,
    adapter,
    emitted,
    own,
    windows,
    page,
    cmd,
    roster: () => rosterListeners.forEach((listener) => listener([...links.keys()])),
    resets: () => own.filter((e) => e.name === 'connectors.reset').map((e) => e.payload),
    reports: () => link.calls.filter((c) => c.name === 'client.windowShown').map((c) => (c.input as { shown: boolean }).shown),
    named: () => link.calls.map((c) => c.name),
  };
}

/** The lab with its link's lease reads and window report answered, the roster announced and the first reset said. */
async function ready(sendPendingMs?: number) {
  const l = lab(sendPendingMs);
  l.link.answers.set('client.windowShown', () => ({ ok: true, output: { ok: true } }));
  l.link.answers.set('connectors.open', () => ({ ok: true, output: { leaseId: LEASE } }));
  l.link.answers.set('connectors.close', () => ({ ok: true, output: { ok: true } }));
  l.link.answers.set('connectors.declare', () => ({ ok: true, output: { ok: true, declared: [] } }));
  l.link.answers.set('connectors.visibility', () => ({ ok: true, output: { ok: true } }));
  l.roster();
  await until(() => l.resets().length === 1, 'the first reset');
  return l;
}

describe('what crosses, as what', () => {
  it('sends a lease read as a call on its channel, though its grade is by effect, and its tool runs as a `machine` act', async () => {
    const l = await ready();
    expect(await l.cmd('connectors.open', { artifactId: ART })).toEqual({ ok: true, value: { leaseId: LEASE } });
    expect(l.link.calls.filter((c) => c.name === 'connectors.open')).toEqual([{ name: 'connectors.open', input: { artifactId: ART } }]);
    l.link.onAct = (act) => act.settle({ state: 'refused', reason: 'grade' });
    const ran = await l.cmd('connectors.call', { leaseId: LEASE, request: { server: 's', tool: 't' } });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'connectors.call', executor: 'machine', oneChannel: true, args: { leaseId: LEASE } });
    expect(ran).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } }); // the endpoint's word, as any act's
  });
});

describe('the gate and the reset', () => {
  it('refuses every lease command from a channel’s loss until its reset, nothing sent, and lets them go after it', async () => {
    const l = await ready();
    l.link.lose();
    const sent = l.link.calls.length;
    const acts = l.link.acts.length;
    expect(await l.cmd('connectors.open', { artifactId: ART })).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(await l.cmd('connectors.call', { leaseId: LEASE, request: {} })).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    l.link.relink();
    // the next channel is current, its reset not yet said: still refused
    expect(await l.cmd('connectors.declare', { leaseId: LEASE, tools: [] })).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect([l.link.calls.length, l.link.acts.length]).toEqual([sent, acts]);
    await until(() => l.resets().length === 2, 'the reset');
    expect(await l.cmd('connectors.open', { artifactId: ART })).toEqual({ ok: true, value: { leaseId: LEASE } });
    expect(l.named().slice(sent)).toEqual(['client.windowShown', 'connectors.open']);
  });

  it('answers a lease read in flight at its channel’s loss `host_unavailable`, never carried to the next channel', async () => {
    const l = await ready();
    await l.cmd('connectors.open', { artifactId: ART });
    let release!: () => void;
    l.link.answers.set('connectors.declare', () => new Promise((resolve) => (release = () => resolve({ ok: false, error: { code: 'grade' } }))));
    const declared = l.cmd('connectors.declare', { leaseId: LEASE, tools: [] });
    await until(() => l.named().includes('connectors.declare'), 'the declare out');
    l.link.lose();
    expect(await declared).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    release();
    l.link.relink();
    await until(() => l.resets().length === 2, 'the reset');
    expect(l.named().filter((name) => name === 'connectors.declare')).toHaveLength(1);
  });

  // the review's finding 1: a command that waited for the window report across a channel's end doesn't go on the next
  it('refuses a lease command whose window report was out when its channel ended, sending nothing on the next channel', async () => {
    const l = await ready();
    l.link.answers.set('client.windowShown', () => new Promise(() => {}));
    const a = l.page('page-a', true);
    const answer = l.cmd('connectors.open', { artifactId: ART }, a);
    await until(() => l.reports().length === 1, 'the report out');
    l.link.lose();
    l.link.relink();
    expect(await answer).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(l.named().filter((name) => name === 'connectors.open')).toEqual([]);
    await until(() => l.resets().length === 2, 'the reset');
    expect(l.adapter.handles('connectors.open')).toBe(true);
  });

  // the review's finding 2: a lease act out at its channel's loss answers at once, saying it may have run
  it('answers a lease act out at its channel’s loss `host_unavailable`, unknown whether it ran', async () => {
    const l = await ready();
    const ran = l.cmd('connectors.refresh', { leaseId: LEASE });
    await until(() => l.link.acts.length > 0, 'the act out');
    l.link.lose();
    const answered = await ran;
    expect(answered).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect((answered as { error: { message: string } }).error.message).toContain('unknown whether it ran');
  });
});

describe('the window report per machine', () => {
  it('reports before a page’s first lease command, and again at each change of whether a page holding a lease there is shown', async () => {
    const l = await ready();
    const a = l.page('page-a', true);
    const b = l.page('page-b', false);
    expect(l.reports()).toEqual([]); // no page follows a lease there: the machine's default, hidden, stands
    l.link.answers.set('connectors.open', (input) => ({ ok: true, output: { leaseId: input.artifactId === ART ? LEASE : LEASE_2 } }));
    await l.cmd('connectors.open', { artifactId: ART }, b);
    expect(l.reports()).toEqual([]); // a hidden page alone: hidden
    await l.cmd('connectors.open', { artifactId: '44444444-4444-4444-8444-444444444444' }, a);
    expect(l.named().slice(-2)).toEqual(['client.windowShown', 'connectors.open']); // before the command
    expect(l.reports()).toEqual([true]);
    l.windows.get('page-b')!.set(true);
    await flush();
    expect(l.reports()).toEqual([true]); // still shown: no report
    l.windows.get('page-a')!.set(false);
    await flush();
    expect(l.reports()).toEqual([true]); // b is shown and holds one
    l.windows.get('page-b')!.set(false);
    await until(() => l.reports().length === 2, 'the hidden report');
    expect(l.reports()).toEqual([true, false]);
    // a's lease closed: b's window alone counts
    l.windows.get('page-a')!.set(true);
    await until(() => l.reports().length === 3, 'a shown again');
    await l.cmd('connectors.close', { leaseId: LEASE_2 }, a);
    await until(() => l.reports().length === 4, 'a without a lease');
    expect(l.reports()).toEqual([true, false, true, false]);
  });

  // the review's finding 3: a page's end closes its leases on the channel that opened them, and an open answered after it
  // RW4: the channel's end ends its leases, and each dashboard on them rebuilds
  it('keeps the channel from a page’s open to its last lease’s close, so the link isn’t moved under it', async () => {
    const l = await ready();
    let kept = 0;
    Object.assign(l.link, { keepChannel: () => ((kept += 1), () => void (kept -= 1)) });
    await l.cmd('connectors.open', { artifactId: ART });
    expect(kept).toBe(1);
    await l.cmd('connectors.close', { leaseId: LEASE });
    expect(kept).toBe(0);
  });

  it('closes a page’s leases when it ends, and a lease whose open answered after the page ended, on their own channel alone', async () => {
    const l = await ready();
    const a = l.page('page-a', true);
    await l.cmd('connectors.open', { artifactId: ART }, a);
    a.end();
    await flush();
    expect(l.link.calls.filter((c) => c.name === 'connectors.close').map((c) => c.input)).toEqual([{ leaseId: LEASE }]);

    let answer!: () => void;
    l.link.answers.set('connectors.open', () => new Promise((resolve) => (answer = () => resolve({ ok: true, output: { leaseId: LEASE_2 } }))));
    const b = l.page('page-b', true);
    const opening = l.cmd('connectors.open', { artifactId: ART }, b);
    await until(() => l.named().filter((name) => name === 'connectors.open').length === 2, 'the second open out');
    b.end();
    answer();
    await opening;
    await flush();
    expect(l.link.calls.filter((c) => c.name === 'connectors.close').map((c) => c.input)).toEqual([{ leaseId: LEASE }, { leaseId: LEASE_2 }]);

    // a lease of a channel that ended is the machine's to have closed: nothing goes on the next channel for it
    const c = l.page('page-c', true);
    l.link.answers.set('connectors.open', () => ({ ok: true, output: { leaseId: LEASE } }));
    await l.cmd('connectors.open', { artifactId: ART }, c);
    l.link.lose();
    l.link.relink();
    await until(() => l.resets().length === 2, 'the reset');
    c.end();
    await flush();
    expect(l.link.calls.filter((call) => call.name === 'connectors.close')).toHaveLength(2);
  });
});

describe('Send to and Connect on the machine', () => {
  it('sends `delivery.send` as a `machine` act, answered at its outcome past the pending bound within its budget', async () => {
    const l = await ready(50);
    Object.assign(l.link, { budgets: { 'delivery.send': 5_000 } });
    const input = { runId: '55555555-5555-4555-8555-555555555555', target: 'drive', artifactId: ART, format: 'docx', destination: { kind: 'default' } };
    let late!: () => void;
    l.link.onAct = (act) => {
      act.move('accepted');
      late = () => act.settle({ state: 'done', result: { ok: false, why: 'cancelled' } });
    };
    const sent = l.cmd('delivery.send', input);
    await new Promise((resolve) => setTimeout(resolve, 120)); // past the pending bound alone
    late();
    expect(await sent).toEqual({ ok: true, value: { ok: false, why: 'cancelled' } });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'delivery.send', executor: 'machine', args: input });
  });

  it('keeps a Send to consent on its channel through the browser wait, never asking an older machine', async () => {
    const l = await ready(50);
    const input = { runId: LEASE, target: 'notion', artifactId: ART, source: LEASE_2 };
    expect(await l.cmd('delivery.connect', input)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toHaveLength(0);
    l.link.peers = [...PEERS, 'rl2.delivery-connect'];
    Object.assign(l.link, { budgets: { 'delivery.connect': 5_000 } });
    l.link.onAct = (act) => act.move('accepted');
    const pending = l.cmd('delivery.connect', input);
    await until(() => l.link.acts.length > 0, 'the consent');
    expect(l.link.acts[0]!.request).toMatchObject({ action: 'delivery.connect', executor: 'machine', requires: 'rl2.delivery-connect', oneChannel: true, args: { ...input, callback: { port: 41_000 } } });
    await new Promise((resolve) => setTimeout(resolve, 120));
    l.link.lose();
    expect(await pending).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    l.link.relink();
    expect(l.link.acts).toHaveLength(1);
  });

  it('carries a Connect’s listener’s port in its act', async () => {
    const l = await ready();
    l.link.onAct = (act) => act.settle({ state: 'done', result: { accepted: true } });
    expect(await l.cmd('connectors.connect', { artifactId: ART, sourceHandle: 'source-1' })).toEqual({ ok: true, value: { accepted: true } });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'connectors.connect', executor: 'machine', args: { artifactId: ART, sourceHandle: 'source-1', callback: { port: 41_000 } } });
  });
});
