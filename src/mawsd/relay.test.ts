// A relay's app between its socket and the count (P5 Decision Log 124: `mawsd`'s quiet): a hello waiting on its
// admission, and a departed app whose drain has not ended its side, each told as it begins and ends.
import { describe, expect, it, vi } from 'vitest';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import type { HostPort } from '@shared/host/runtime';
import type { SocketClients } from '@shared/host/socket-server';
import { Relay, type RelayOptions } from './relay';

function upstream() {
  let state = 'stopped';
  const listeners = new Set<() => void>();
  const hosts = {
    snapshot: () => ({ state }),
    parked: () => state === 'stopped',
    wake: () => void (state = 'starting'),
    welcome: () => (state === 'ready' ? { pid: 7, startedAt: 't', liveSessions: 0, rows: 0, peer: { minor: 0, build: 'b', capabilities: [] } } : null),
    refusal: () => null,
    facts: () => ({ reason: null }),
    onState: (_owner: string, listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
  };
  const ready = () => {
    state = 'ready';
    listeners.forEach((listener) => listener());
  };
  return { hosts: hosts as unknown as HostSupervisor, ready };
}

function relay(over: Partial<RelayOptions> = {}) {
  const { hosts, ready } = upstream();
  const told: boolean[] = [];
  const made: Relay = new Relay({
    owner: 'engine-host', hosts, log: () => {}, startedAt: () => 'then', onExit: () => {}, attached: () => {}, ready: () => {}, departed: () => {},
    between: () => void told.push(made.between()),
    ...over,
  });
  return { relay: made, told, ready };
}

const port = (): HostPort => ({ start: () => {}, postMessage: () => true, on: () => undefined });

describe('a relay’s app between its socket and the count', () => {
  it('is between while its hello waits on a parked host it woke, until the admission answers', async () => {
    const r = relay();
    const admitted = r.relay.admit();
    expect(r.relay.between()).toBe(true);
    r.ready();
    expect((await admitted).kind).toBe('welcome');
    expect(r.relay.between()).toBe(false);
    expect(r.told).toEqual([true, false]);
  });

  it('asks for its host while that one is on its way out too', async () => {
    const wake = vi.fn();
    const r = upstream();
    r.hosts.wake('engine-host'); // neither parked nor served
    const made = relay({ hosts: { ...r.hosts, wake } as unknown as HostSupervisor });
    const admitted = made.relay.admit();
    expect(wake).toHaveBeenCalledOnce();
    r.ready();
    expect((await admitted).kind).toBe('welcome');
  });

  it('is between from a departure until its drain ends the app’s side', () => {
    let drained!: () => void;
    const r = relay({ drain: { start: (done) => void (drained = done), boundMs: 60_000 } });
    r.relay.serve(port());
    expect(r.relay.between()).toBe(false); // attached: the count's
    r.relay.ended();
    expect(r.relay.between()).toBe(true);
    drained();
    expect(r.relay.between()).toBe(false);
    expect(r.told).toEqual([true, false]);
  });

  it('a departed app’s drain, ending, closes its side, and never a new app’s that took the socket meanwhile', () => {
    let drained!: () => void;
    let closed = 0;
    const r = relay({ drain: { start: (done) => void (drained = done), boundMs: 60_000 } });
    r.relay.bind({ closeClient: async () => void (closed += 1) } as unknown as SocketClients);
    r.relay.serve(port());
    r.relay.ended();
    drained();
    expect(closed).toBe(1);
    r.relay.serve(port());
    r.relay.ended();
    r.relay.serve(port()); // relaunched within the drain
    drained();
    expect(closed).toBe(1);
  });
});

// P5 O3-D M5 (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §L): the exit that follows the
// relay's own refusal of a hello asks nothing
describe('a relay’s own refusal (P5 O3-D M5)', () => {
  it('an exit after its own refusal asks nothing; after the upstream’s reflected one it is the app’s, as before', () => {
    const exits: [string, boolean][] = [];
    const lines: string[] = [];
    const r = relay({ onExit: (when, refused) => void exits.push([when, refused]), log: (line) => void lines.push(line) });
    r.relay.exit('now', { refused: true, own: true });
    expect(exits).toEqual([]);
    expect(lines).toEqual(['exit now on a connection the relay refused itself: nothing asked of the engine-host']);
    r.relay.exit('now', { refused: true, own: false });
    r.relay.exit('now', { refused: false });
    expect(exits).toEqual([['now', true], ['now', false]]);
  });
});
