// The sheet's statement of need (the question sheet's C5, M4, F38; docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md
// §W, "The wake"): `SpineHostsAdapter.want`, over a stand-in of the engine host's link. In this order: the load is marked
// wanted; with a welcome current it resolves and calls nothing else (B5); otherwise it subscribes first, then asks the
// daemon for an engine host, and resolves at the welcome, whether that came during the ask or after it; it rejects when
// the link crashes, when the load closes, or past its wait.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostDispatch } from '@shared/host/host-supervisor';
import type { CommandResult, HostState } from '@shared/ipc/schema';
import type { WirePeer } from '@shared/ipc/wire';
import { SpineEvents, SpineHostsAdapter, type EngineLink } from './spine-hosts';

const PEER: WirePeer = { major: 3, minor: 67, build: 'want-test', capabilities: ['engine.questionSheet'] };

class FakeLink {
  state: HostState = { state: 'starting', pid: null, restarts: 0, revision: 1 };
  welcome: WirePeer | null = null;
  readonly dispatched: string[] = [];
  private readonly states = new Set<(state: HostState) => void>();
  private readonly streams = new Set<() => void>();
  onEvent = (() => () => {}) as EngineLink['onEvent'];
  onState = (_owner: string, listener: (state: HostState) => void) => (this.states.add(listener), () => void this.states.delete(listener));
  onStreaming = (_owner: string, listener: () => void) => (this.streams.add(listener), () => void this.streams.delete(listener));
  streaming = () => this.state.state === 'ready';
  snapshot = () => this.state;
  peer = () => this.welcome;
  dispatch: HostDispatch = async (_owner, name) => {
    this.dispatched.push(name);
    return { ok: false, error: { code: 'host_unavailable', message: 'stand-in' } } as CommandResult<never>;
  };
  // the host comes up: welcomed, ready, then streaming; `quietly`, its state set with no listener told
  arrive(quietly = false): void {
    this.welcome = PEER;
    this.state = { ...this.state, state: 'ready', pid: 4242, revision: this.state.revision + 1 };
    if (quietly) return;
    for (const listener of [...this.states]) listener(this.state);
    for (const listener of [...this.streams]) listener();
  }
  crash(): void {
    this.welcome = null;
    this.state = { ...this.state, state: 'crashed', revision: this.state.revision + 1 };
    for (const listener of [...this.states]) listener(this.state);
  }
  subscribers(): number {
    return this.states.size + this.streams.size;
  }
}

function adapterOver(link: FakeLink, order: string[], wantWaitMs?: number) {
  let wanted = false;
  const events = new SpineEvents(link, { wake: () => false, need: () => {}, log: () => {} });
  const adapter = new SpineHostsAdapter({
    link, events, intercept: () => null, log: () => {},
    wanted: () => wanted,
    markWanted: () => {
      order.push('wanted');
      wanted = true;
    },
    need: () => order.push(`need (wanted: ${wanted}, subscribers: ${link.subscribers()})`),
    ...(wantWaitMs !== undefined && { wantWaitMs }),
  });
  return { adapter, events, wanted: () => wanted };
}

afterEach(() => vi.useRealTimers());

describe('the adapter’s want (F38)', () => {
  it('B5: with the link ready and a welcome current, the load is marked wanted and it resolves, calling nothing else', async () => {
    const link = new FakeLink();
    link.arrive(true);
    const order: string[] = [];
    const { adapter } = adapterOver(link, order);
    await adapter.want('sheet');
    expect(order).toEqual(['wanted']);
    expect(link.dispatched).toEqual([]);
    adapter.close();
  });

  it('a parked host: marked wanted, subscribed, then the daemon is asked; resolves at the welcome that comes after', async () => {
    const link = new FakeLink();
    const order: string[] = [];
    const { adapter } = adapterOver(link, order);
    const before = link.subscribers();
    let resolved = false;
    const wait = adapter.want('sheet').then(() => void (resolved = true));
    await Promise.resolve();
    expect(order).toEqual(['wanted', `need (wanted: true, subscribers: ${before + 2})`]);
    expect(resolved).toBe(false);
    link.arrive();
    await wait;
    expect(link.subscribers()).toBe(before); // its own subscriptions gone once it resolved
    adapter.close();
  });

  it('a welcome that came during the ask, with no listener told, resolves it', async () => {
    const link = new FakeLink();
    const order: string[] = [];
    let adapterNeed: () => void = () => {};
    const events = new SpineEvents(link, { wake: () => false, need: () => {}, log: () => {} });
    let wanted = false;
    const adapter = new SpineHostsAdapter({
      link, events, intercept: () => null, log: () => {}, wanted: () => wanted,
      markWanted: () => void (wanted = true),
      need: () => {
        order.push('need');
        adapterNeed();
      },
    });
    adapterNeed = () => link.arrive(true);
    await adapter.want('sheet');
    expect(order).toEqual(['need']);
    adapter.close();
  });

  it('rejects when the link crashes, when the load closes, and past its wait', async () => {
    const crashed = new FakeLink();
    const a = adapterOver(crashed, []);
    const crash = a.adapter.want('sheet');
    crashed.crash();
    await expect(crash).rejects.toThrow('crashed');
    a.adapter.close();

    const closing = new FakeLink();
    const b = adapterOver(closing, []);
    const close = b.adapter.want('sheet');
    b.adapter.close();
    await expect(close).rejects.toThrow('stopping');
    await expect(b.adapter.want('sheet')).rejects.toThrow('stopping');

    vi.useFakeTimers();
    const slow = new FakeLink();
    const c = adapterOver(slow, [], 1_000);
    const late = c.adapter.want('sheet');
    const caught = late.catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await caught).toMatch(/no engine host was welcomed within 1 s/);
    c.adapter.close();
  });

  it('a load not wanted sends nothing to a host that is not ready; once the sheet wants it, its dispatch goes to the link', async () => {
    const link = new FakeLink();
    const { adapter } = adapterOver(link, []);
    const refused = await adapter.dispatch('engine-host', 'engine.sheetOwed', { sessions: [] });
    expect(refused.ok).toBe(false);
    expect(link.dispatched).toEqual([]);
    void adapter.want('sheet').catch(() => {});
    await adapter.dispatch('engine-host', 'engine.sheetOwed', { sessions: [] });
    expect(link.dispatched).toEqual(['engine.sheetOwed']);
    adapter.close();
  });
});
