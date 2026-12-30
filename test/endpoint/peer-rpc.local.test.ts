// Phase 3 Step A3: end-to-end live host presence, RL10 peer-hello door, confidential peer RL2 RPC,
// owner-subset + session-owner + policy + ceiling authorization, and composite peer ledger scoping
// across real Endpoint instances and a real Miniflare desk-hub.
import { createServer } from 'node:http';
import * as fs from 'node:fs';
import { WebSocket } from 'ws';
import { join } from 'node:path';
import * as protocol from 'org-protocol';
import { base64urlEncode, generateSigningKey, keyId, memoryOrgView, openPeerChannel, signRecord, SIGNING_DOMAINS, type ByteDuplex, type Channel } from 'org-protocol';
import { delegationFor, type ProvisioningKeyIssued, encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEndpoint, enrollDelegated, type Endpoint } from '../../src/endpoint';
import { fakeServices, mintRef, type FakeServices } from './fake-services';
import { ADMIN, startHubScene, sleep, until, type Frame, type HubScene } from './hub-scene';
import { successor } from './org-fixtures';
import { PeerPresenceTracker, PeerRpc } from '../../src/endpoint/peer-rpc';
import { orgDirectory } from '../../src/endpoint/rl10/org-directory';
import { FakeSminos } from './rl10/fake-sminos';

const PEER_CAPS = ['audience', 'record', 'locations', 'channels', 'peer-rpc'];

let scene: HubScene;
let svcA: FakeServices;
let svcB: FakeServices;
let svcOther: FakeServices;
let epA: Endpoint;
let epB: Endpoint;
let epOther: Endpoint;
let smA: FakeSminos;
let smB: FakeSminos;

async function connectSminos(services: FakeServices, capabilities: string[]): Promise<FakeSminos> {
  const path = join(services.machine.stateDir, 'rl10.json');
  await until(() => fs.existsSync(path), 'rl10.json');
  const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
  const sm = await FakeSminos.open(info.socket);
  sm.send({
    t: 'hello',
    protocol: { major: 1, minor: 0 },
    capabilities,
    token: info.token,
    sminos: { version: 'phase3-test' },
    policy: { read_only: false, ceiling: 'settings' },
  });
  const w = await sm.next((f) => f.t === 'welcome', 'RL10 welcome');
  expect(w.capabilities).toContain('peer-rpc');
  return sm;
}

async function openPeerDoor(services: FakeServices, badToken = false): Promise<FakeSminos> {
  const path = join(services.machine.stateDir, 'rl10.json');
  const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
  const door = await FakeSminos.open(info.socket);
  door.send({
    t: 'peer-hello',
    protocol: { major: 1, minor: 0 },
    token: badToken ? '0'.repeat(64) : info.token,
  });
  return door;
}

async function enrollWithOwners(services: FakeServices, name: string, owners: string[], settingsMode = 'auto'): Promise<Endpoint> {
  const endpoint = createEndpoint({
    build: 'phase3-test',
    sleep: (ms) => sleep(Math.min(ms, 50)),
    authorization: { settingsMode: () => settingsMode },
  });
  await endpoint.start(services);
  const ref = services.machine.ref;
  await scene.hub.timing(`ref:${ref}`, { heartbeatMs: 300, leaseMs: 3000 });
  const issued = (await (await scene.hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const head = scene.chain.at(-1)!;
  const code = encodeEnrollmentCodeV2({
    hub: scene.hub.url,
    token: issued.token,
    roots: [await keyId(scene.a1.stepUp.pub)],
    recoveryPub: head.state.root.recoveryPub,
    k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))),
  });
  const enrolling = endpoint.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await scene.hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'posted enrollment key');
  const next = await successor(scene.chain.at(-1)!, [scene.a1], (s) => {
    s.machines.push({ name, ref, pub: key.pub, owners });
    s.machineNames.push({ name, ref });
  });
  const posted = await scene.hub.fetchAs(ADMIN, '/api/org/state', { body: next });
  expect(posted.status).toBe(201);
  scene.chain.push(next);
  expect((await enrolling).code).toBe(0);
  await until(() => endpoint.hub.connected, `${name} hub connected`);
  return endpoint;
}

beforeAll(async () => {
  scene = await startHubScene();
  svcA = fakeServices();
  svcB = fakeServices();
  svcOther = fakeServices();
  epA = await enrollWithOwners(svcA, 'mac-a', [scene.A], 'auto');
  epB = await enrollWithOwners(svcB, 'mac-b', [scene.A], 'auto');
  epOther = await enrollWithOwners(svcOther, 'mac-b-only', [scene.B], 'auto');
  smA = await connectSminos(svcA, PEER_CAPS);
  smB = await connectSminos(svcB, PEER_CAPS);
}, 60_000);

afterAll(async () => {
  smA?.close();
  smB?.close();
  await epA?.stop();
  await epB?.stop();
  await epOther?.stop();
  svcA?.cleanup();
  svcB?.cleanup();
  svcOther?.cleanup();
  await scene?.stop();
});

describe('Phase 3 Step A3: live presence, peer-hello door, and end-to-end peer-machine RL2 RPC', () => {
  it('feeds live hub presence, peer-rpc readiness, resolved ceiling, and owner eligibility into RL10 org frames', async () => {
    const orgFrame = await until(() => {
      const orgs = smA.received.filter((f) => f.t === 'org');
      for (let i = orgs.length - 1; i >= 0; i--) {
        const o = orgs[i] as { hub_connected?: boolean; machines?: Array<Record<string, unknown>> };
        const mb = o.machines?.find((m) => m.name === 'mac-b');
        const mo = o.machines?.find((m) => m.name === 'mac-b-only');
        if (o.hub_connected === true && mb?.online === true && mb?.sminos_peer_rpc === true && mo?.online === true) {
          return o;
        }
      }
      return null;
    }, 'enriched org frame with mac-b ready and mac-b-only online');

    const macB = orgFrame.machines!.find((m) => m.name === 'mac-b')!;
    const macOther = orgFrame.machines!.find((m) => m.name === 'mac-b-only')!;
    expect(macB).toMatchObject({
      name: 'mac-b',
      ref: svcB.machine.ref,
      online: true,
      endpoint_peer_rpc: true,
      sminos_peer_rpc: true,
      read_only: false,
      allow_peer_rpc: true,
      ceiling: 'auto',
      owner_eligible: true,
    });
    expect(macOther).toMatchObject({
      name: 'mac-b-only',
      ref: svcOther.machine.ref,
      online: true,
      endpoint_peer_rpc: true,
      sminos_peer_rpc: false,
      owner_eligible: false,
    });

    // Toggle --peer-rpc off on mac-b -> reflected in CLI answer, policy.json, sminosB RL10 policy frame, AND sminosA org frame!
    const resOff = await epB.cli('policy', ['--peer-rpc', 'off']);
    expect(resOff.code).toBe(0);
    expect(resOff.out).toContain('peer-rpc: off');
    expect(JSON.parse(fs.readFileSync(join(svcB.machine.stateDir, 'policy.json'), 'utf8'))).toMatchObject({
      read_only: false,
      ceiling: 'settings',
      allow_peer_rpc: false,
    });
    const bPol = await smB.next((f) => f.t === 'policy' && f.allow_peer_rpc === false, 'sminosB policy allow_peer_rpc=false');
    expect(bPol.allow_peer_rpc).toBe(false);
    await smA.next(
      (f) => f.t === 'org' && Array.isArray(f.machines) && (f.machines as Array<Record<string, unknown>>).some((m) => m.name === 'mac-b' && m.allow_peer_rpc === false),
      'sminosA org update allow_peer_rpc=false',
    );

    // Re-enable --peer-rpc on
    const resOn = await epB.cli('policy', ['--peer-rpc', 'on']);
    expect(resOn.code).toBe(0);
    expect(resOn.out).toContain('peer-rpc: on');
    await smA.next(
      (f) => f.t === 'org' && Array.isArray(f.machines) && (f.machines as Array<Record<string, unknown>>).some((m) => m.name === 'mac-b' && m.allow_peer_rpc === true),
      'sminosA org update allow_peer_rpc=true',
    );
  }, 20_000);

  it('serves short-lived RL10 peer-hello door without displacing persistent sminos uplink and rejects wrong tokens', async () => {
    const bad = await openPeerDoor(svcA, true);
    await until(() => bad.closed, 'bad peer-hello closed');

    const door = await openPeerDoor(svcA);
    const welcome = await door.next((f) => f.t === 'peer-welcome', 'peer-welcome');
    expect(welcome).toMatchObject({
      t: 'peer-welcome',
      capabilities: expect.arrayContaining(['peer-caller']),
      ref: svcA.machine.ref,
      name: 'mac-a',
      hub_connected: true,
      peers_supported: true,
    });
    // Persistent sminosA connection stays completely undisturbed!
    expect(smA.closed).toBe(false);
    expect(epA.rl10.connected).toBe(true);
    door.close();
  });

  it('reads again after an in-flight org sync when cert notices arrive together', async () => {
    await epA.syncNow();
    const send = vi.spyOn(WebSocket.prototype, 'send');
    const fetch = vi.spyOn(epA.deps, 'fetch');
    try {
      epA.hub.send({ t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' });
      const socket = send.mock.contexts[0] as WebSocket;
      const inFlight = epA.syncNow();
      socket.emit('message', Buffer.from('{"t":"certs"}'), false);
      socket.emit('message', Buffer.from('{"t":"certs"}'), false);
      await inFlight;
      const reads = () => fetch.mock.calls.filter(([url]) => String(url).includes('/machine/org/state'));
      await until(() => reads().length >= 2, 'post-notice state read', 2000);
      expect(reads()).toHaveLength(2);
    } finally {
      send.mockRestore();
      fetch.mockRestore();
    }
  });

  it('requires a capable snapshot and fences even refs absent from it', () => {
    const tracking = new PeerPresenceTracker();
    const machine = { ref: svcB.machine.ref, online: true, seen: null, endpointPeerRpc: true, sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' };
    tracking.welcomed(true);
    expect(tracking.ready).toBe(false);
    tracking.apply({ t: 'machines-all', rev: 12, machines: [] });
    expect(tracking.ready).toBe(true);
    expect(tracking.apply({ t: 'machines', rev: 12, machine })).toBe(false);
    expect(tracking.get(machine.ref)).toBeNull();
    expect(tracking.apply({ t: 'machines', rev: 14, machine })).toBe(true);
    expect(tracking.apply({ t: 'machines', rev: 13, machine })).toBe(false);
    tracking.ended();
    expect(tracking.ready).toBe(false);
    tracking.welcomed(false);
    tracking.apply({ t: 'machines-all', rev: 1, machines: [] });
    expect(tracking.ready).toBe(false);
  });

  it('projects only usable checkouts under id, omitting missing, replaced and known-only entries', async () => {
    const machine = svcB.machine.ref;
    const head = scene.chain.at(-1)!.state;
    const location = { id: 'repo', name: 'repo', path: '/src/repo', source: 'folder' as const, key: 'repo', pid: '1' };
    const directory = await orgDirectory(head, { certs: [], retirements: [] }, new Date(), () => null, [], {
      selfRef: svcA.machine.ref, hubConnected: true, presence: () => null,
      selfStatus: { sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' },
      recordsByMachine: () => new Map([[machine, {
        machine, org: head.org, issued: new Date().toISOString(), revision: 1, known: [{ id: 'other', name: 'other' }],
        locations: [location, { ...location, pid: '2', path: '/missing', state: 'missing' }, { ...location, pid: '3', path: '/gone', state: 'replaced' }],
      }]]),
    });
    expect(directory.machines.find((m) => m.ref === machine)?.checkouts).toEqual([{ id: 'repo', name: 'repo', path: '/src/repo' }]);
  });

  it('rejects unpinned recovery and refuses invalid operations before RL10 dispatch', async () => {
    const door = await openPeerDoor(svcA);
    const opId = 'peer-invalid-000000';
    const base = { opId, opCreated: new Date().toISOString(), t: 'peer-rpc', target: 'mac-b', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } };
    const refused = async (id: string, change: object, code: string) => {
      door.send({ ...base, id, ...change });
      expect(await door.next((f) => f.id === id, id)).toMatchObject({ t: 'peer-result', id, opId, state: 'refused', code });
    };
    try {
      await refused('query', { t: 'peer-query', targetRef: 'mac-b' }, 'malformed');
      await refused('tombstone', { t: 'peer-tombstone' }, 'malformed');
      await refused('flags', { args: { ...base.args, flags: ['--extra'] } }, 'spec-field');
      await refused('empty', { args: { cwd: '/repo', task: ' ' } }, 'malformed');
      await refused('project', { project: '../bad' }, 'malformed');
      await refused('stop', { project: 'repo', rpc: 'peer.stop', args: { mode: 'halt', thread: 't', session: 'bad' } }, 'malformed');
      await refused('stop-extra', { project: 'repo', rpc: 'peer.stop', args: { shell: true } }, 'spec-field');
      await refused('expired', { opCreated: new Date(Date.now() - 86_400_000).toISOString() }, 'expired');
      await refused('stale', { created: new Date(Date.now() - 90_000).toISOString() }, 'stale');
      await refused('future', { opCreated: new Date(Date.now() + 90_000).toISOString() }, 'malformed');
      await epB.cli('policy', ['--ceiling', 'plan']);
      await refused('default-mode', {}, 'ceiling');
      expect(smB.received.some((f) => (f.rpc as { opId?: string })?.opId === opId)).toBe(false);
    } finally {
      await epB.cli('policy', ['--ceiling', 'settings']);
      door.close();
    }
  }, 15_000);

  it.each(['peer-query', 'peer-tombstone'])('preserves the pinned ref when %s cannot establish standing', async (t) => {
    const door = await openPeerDoor(svcA);
    try {
      for (const targetRef of [mintRef(), svcOther.machine.ref]) {
        const opId = 'pinned-recovery-01';
        door.send({ t, opId, targetRef, opCreated: new Date().toISOString() });
        expect(await door.next((f) => f.opId === opId, 'unavailable recovery')).toMatchObject({ state: 'unavailable', targetRef });
      }
    } finally {
      door.close();
    }
  });

  it('queries for durable evidence when a finished operation wins a tombstone race', async () => {
    const door = await openPeerDoor(svcA);
    const opId = 'tombstone-loses-done';
    const peer = svcA.machine.ref;
    const opCreated = new Date().toISOString();
    const state = 'done';
    const outcome = { state, result: { thread: 'winner' } };
    try {
      door.send({ t: 'peer-tombstone', opId, targetRef: svcB.machine.ref, opCreated });
      await smB.next((f) => f.t === 'tombstone' && f.opId === opId, 'tombstone');
      smB.send({ t: 'tombstoned', peer, opId, ok: false, state, binding: { project: 'repo' } });
      const query = await smB.next((f) => f.t === 'query' && f.opId === opId, 'winner query', 1500);
      expect(query).toMatchObject({ opCreated, peer });
      smB.send({ t: 'queried', peer, opId, state, outcome });
      expect(await door.next((f) => f.opId === opId, 'winner')).toMatchObject({ state, ok: false, outcome });
    } finally {
      door.close();
    }
  });

  it('answers a query and a stop while a spawn is outstanding, and recovers its lost reply without replay', async () => {
    epA.peerRpc.closeAll('removed');
    const spawn = await openPeerDoor(svcA);
    const stop = await openPeerDoor(svcA);
    const ledger = await openPeerDoor(svcA);
    const targetRef = svcB.machine.ref;
    const peer = svcA.machine.ref;
    const opCreated = new Date().toISOString();
    const opId = crypto.randomUUID();
    const halt = crypto.randomUUID();
    const query = { t: 'peer-query', targetRef, opId, opCreated };
    const sockets = vi.spyOn(WebSocket.prototype, 'send');
    const relays = () => [...new Set(sockets.mock.contexts as WebSocket[])].filter(ws => ws.url.includes('/machine/peer/'));
    try {
      spawn.send({ t: 'peer-rpc', targetRef, opId, opCreated, rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } });
      const started = (await smB.next(f => (f.rpc as Frame)?.opId === opId, 'spawn')).rpc as Frame;
      stop.send({ t: 'peer-rpc', targetRef, opId: halt, opCreated, rpc: 'peer.stop', project: '',
        args: { mode: 'halt', session: crypto.randomUUID() }, timeoutMs: 3000 });
      ledger.send({ ...query, timeoutMs: 3000 });
      const stopping = (await smB.next(f => (f.rpc as Frame)?.opId === halt, 'stop during spawn', 2000)).rpc as Frame;
      await smB.next(f => f.t === 'query' && f.opId === opId, 'query during spawn and stop', 2000);
      smB.send({ t: 'queried', peer, opId, state: 'in-progress' });
      expect(await ledger.next(f => f.opId === opId, 'live query')).toMatchObject({ state: 'in-progress', targetRef });
      smB.send({ t: 'rpc-result', peer, project: '', opId: halt, nonce: stopping.nonce, outcome: { state: 'done', result: { stopped: true } } });
      expect(await stop.next(f => f.opId === halt, 'stop result')).toMatchObject({ state: 'done', targetRef });
      expect(spawn.received.some(f => f.opId === opId)).toBe(false);
      expect(relays()).toHaveLength(3);

      // The action may already have happened. Tear down both idle and active lanes, then ask for that same claim.
      epA.peerRpc.closeAll('removed');
      expect(await spawn.next(f => f.opId === opId, 'lost result')).toMatchObject({ state: 'unknown', targetRef });
      expect(relays().every(ws => ws.readyState !== WebSocket.OPEN)).toBe(true);
      const outcome = { state: 'done', result: { thread: 'original' } };
      smB.send({ t: 'rpc-result', peer, project: 'repo', opId, nonce: started.nonce, outcome });
      ledger.send(query);
      await smB.next(f => f.t === 'query' && f.opId === opId, 'recovery');
      smB.send({ t: 'queried', peer, opId, state: 'done', outcome });
      expect(await ledger.next(f => f.opId === opId, 'recovered result')).toMatchObject({ state: 'done', targetRef, outcome });
      expect(smB.received.filter(f => (f.rpc as Frame)?.opId === opId)).toHaveLength(1);
    } finally {
      sockets.mockRestore();
      spawn.close();
      stop.close();
      ledger.close();
      epA.peerRpc.closeAll('removed');
    }
  });

  it('does not dispatch an expired or disconnected call queued behind a live action', async () => {
    const first = await openPeerDoor(svcA);
    const timed = await openPeerDoor(svcA);
    const gone = await openPeerDoor(svcA);
    const frame = { t: 'peer-rpc', target: 'mac-b', opCreated: new Date().toISOString(), rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } };
    const opId = 'queue-first-00001';
    try {
      first.send({ ...frame, opId });
      const { nonce } = (await smB.next((f) => (f.rpc as Frame)?.opId === opId, 'blocking action')).rpc as Frame;
      gone.send({ ...frame, opId: 'queue-gone-000001' });
      await gone.next((f) => f.t === 'peer-welcome', 'second door ready');
      gone.close();
      timed.send({ ...frame, timeoutMs: 150, opId: 'queue-timed-00001' });
      expect(await timed.next((f) => f.t === 'peer-result', 'queue timeout', 1200)).toMatchObject({ state: 'refused', code: 'timeout' });
      smB.send({ t: 'rpc-result', peer: svcA.machine.ref, project: 'repo', opId, nonce, outcome: { state: 'done', result: {} } });
      expect(await first.next((f) => f.opId === opId, 'first completed')).toMatchObject({ state: 'done' });
      const barrier = 'queue-barrier-001';
      first.send({ ...frame, opId: barrier });
      await smB.next((f) => (f.rpc as Frame)?.opId === barrier, 'spawn queue drained', 1500);
      expect(smB.received.filter((f) => String((f.rpc as Frame)?.opId).startsWith('queue-'))).toHaveLength(2);
    } finally {
      first.close();
      timed.close();
      gone.close();
      epA.peerRpc.closeAll('removed');
    }
  });

  it('pins unknown results after dispatch and ignores completions from a different attempt', async () => {
    const door = await openPeerDoor(svcA);
    const opId = 'peer-uncertain-00001';
    const frame = { t: 'peer-rpc', opId, opCreated: new Date().toISOString(), target: 'mac-b', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } };
    const nextAttempt = async () => (await smB.next((f) => (f.rpc as { opId?: string })?.opId === opId, 'attempt')).rpc as { nonce: string };
    try {
      door.send({ ...frame, id: 'first', timeoutMs: 500 });
      const first = await nextAttempt();
      expect(await door.next((f) => f.id === 'first', 'uncertain result')).toMatchObject({ t: 'peer-result', state: 'unknown', opId, targetRef: svcB.machine.ref, code: 'timeout' });
      door.send({ ...frame, id: 'second' });
      const second = await nextAttempt();
      expect(first.nonce).not.toBe(second.nonce);
      const done = { t: 'rpc-result', peer: svcA.machine.ref, project: 'repo', opId };
      smB.send({ ...done, nonce: first.nonce, outcome: { ok: false, code: 'op-conflict' } });
      smB.send({ ...done, nonce: second.nonce, outcome: { state: 'done', result: {} } });
      expect(await door.next((f) => f.id === 'second', 'second result')).toMatchObject({ state: 'done', outcome: { state: 'done', result: {} } });
    } finally {
      door.close();
    }
  });

  it('reuses one relay for consecutive calls, and cancels the outstanding dispatch on removal', async () => {
    epA.peerRpc.closeAll('removed');
    const door = await openPeerDoor(svcA);
    const opens = vi.spyOn(epB.hub, 'sendChannel');
    const opCreated = new Date().toISOString();
    try {
      for (const id of ['one', 'two']) {
        const opId = 'peer-pooled-0000-' + id;
        door.send({ t: 'peer-query', targetRef: svcB.machine.ref, id, opCreated, opId });
        await smB.next((f) => f.t === 'query' && f.opId === opId, 'pooled query');
        smB.send({ t: 'queried', peer: svcA.machine.ref, opId, state: 'not-received' });
        expect(await door.next((f) => f.id === id, 'query result')).toMatchObject({ state: 'not-received' });
      }
      const channels = () => new Set(opens.mock.calls.map(([number]) => number));
      expect(channels().size).toBe(1);
      const opId = 'peer-pooled-0000-three';
      door.send({ t: 'peer-rpc', target: 'mac-b', id: 'remove', opCreated, opId, rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } });
      await smB.next((f) => (f.rpc as { opId?: string })?.opId === opId, 'action dispatched');
      epA.peerRpc.closeAll('removed');
      expect(await door.next((f) => f.id === 'remove', 'interrupted result')).toMatchObject({ state: 'unknown', opId, targetRef: svcB.machine.ref });
    } finally {
      opens.mockRestore();
      door.close();
    }
  });

  it('closes an idle peer socket after a minute, then dials a new one', async () => {
    epA.peerRpc.closeAll('removed');
    const door = await openPeerDoor(svcA);
    const send = vi.spyOn(WebSocket.prototype, 'send');
    const opCreated = new Date().toISOString();
    const query = async (opId: string) => {
      door.send({ t: 'peer-query', targetRef: svcB.machine.ref, id: opId, opCreated, opId });
      await smB.next((f) => f.t === 'query' && f.opId === opId, 'query on live relay');
      return () => smB.send({ t: 'queried', peer: svcA.machine.ref, opId, state: 'not-received' });
    };
    try {
      const answer = await query('peer-idle-0000001');
      const socket = send.mock.contexts.find((ws) => (ws as WebSocket).url.includes('/machine/peer/')) as WebSocket;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      answer();
      await vi.waitFor(() => expect(door.received.some((f) => f.id === 'peer-idle-0000001')).toBe(true));
      expect(socket.readyState).toBe(WebSocket.OPEN);
      vi.advanceTimersByTime(60_000);
      expect(socket.readyState).not.toBe(WebSocket.OPEN);
      vi.useRealTimers();
      const answerAgain = await query('peer-idle-0000002');
      answerAgain();
      expect(await door.next((f) => f.id === 'peer-idle-0000002', 'reconnected result')).toMatchObject({ state: 'not-received' });
    } finally {
      vi.useRealTimers();
      send.mockRestore();
      door.close();
    }
  });

  it('runs end-to-end confidential peer.spawn RPC, peer-query, and peer-tombstone scoped by peer:<ref>:<opId>', async () => {
    const opId = 'peer-op-000000000001';
    const opCreated = new Date().toISOString();

    // Start target sminosB responder
    const rpcHandled = (async () => {
      const rpc = (await smB.next(
        (f) => f.t === 'rpc' && (f.rpc as Record<string, unknown>)?.opId === opId,
        'sminosB receives peer.spawn rpc',
      )).rpc as Record<string, unknown>;
      expect(rpc).toMatchObject({
        rpc: 'peer.spawn',
        peer: svcA.machine.ref,
        opId,
        args: { cwd: '/tmp/repo', task: 'build phase 3', permission_mode: 'auto' },
      });
      smB.send({
        t: 'rpc-result',
        peer: svcA.machine.ref,
        project: 'proj-remote',
        opId,
        nonce: rpc.nonce,
        outcome: { state: 'done', result: { thread: 'remote-thread-1' } },
      });
      const ack = await smB.next((f) => f.t === 'rpc-ack' && f.opId === opId, 'sminosB rpc-ack');
      expect(ack.peer).toBe(svcA.machine.ref);
    })();

    const door = await openPeerDoor(svcA);
    await door.next((f) => f.t === 'peer-welcome', 'peer-welcome');
    door.send({
      t: 'peer-rpc',
      id: 'req-1',
      target: 'mac-b',
      opId,
      opCreated,
      rpc: 'peer.spawn',
      args: { cwd: '/tmp/repo', task: 'build phase 3' },
    });
    const res = await door.next((f) => f.id === 'req-1', 'peer-result for req-1');
    await rpcHandled;
    expect(res).toEqual({
      t: 'peer-result',
      id: 'req-1',
      targetRef: svcB.machine.ref,
      opId,
      state: 'done',
      outcome: { state: 'done', result: { thread: 'remote-thread-1' } },
    });

    // peer-query scoped by peer:<refA>:<opId>
    const qHandled = (async () => {
      const q = await smB.next((f) => f.t === 'query' && f.opId === opId, 'sminosB peer query');
      expect(q.peer).toBe(svcA.machine.ref);
      smB.send({ t: 'queried', peer: svcA.machine.ref, opId, state: 'done', outcome: { state: 'done', result: { thread: 'remote-thread-1' } } });
    })();
    door.send({ t: 'peer-query', id: 'req-q', targetRef: svcB.machine.ref, opId, opCreated });
    const qRes = await door.next((f) => f.id === 'req-q', 'peer-queried');
    await qHandled;
    expect(qRes).toEqual({
      t: 'peer-result',
      id: 'req-q',
      targetRef: svcB.machine.ref,
      opId,
      state: 'done',
      outcome: { state: 'done', result: { thread: 'remote-thread-1' } },
    });

    // peer-tombstone scoped by peer:<refA>:<opId>
    const op2 = 'peer-op-000000000002';
    const tHandled = (async () => {
      const t = await smB.next((f) => f.t === 'tombstone' && f.opId === op2, 'sminosB peer tombstone');
      expect(t.peer).toBe(svcA.machine.ref);
      smB.send({ t: 'tombstoned', peer: svcA.machine.ref, opId: op2, ok: true });
    })();
    door.send({ t: 'peer-tombstone', id: 'req-t', targetRef: svcB.machine.ref, opId: op2, opCreated });
    const tRes = await door.next((f) => f.id === 'req-t', 'peer-tombstoned');
    await tHandled;
    expect(tRes).toEqual({
      t: 'peer-result',
      id: 'req-t',
      targetRef: svcB.machine.ref,
      opId: op2,
      ok: true,
      state: 'tombstoned',
    });

    door.close();
  }, 20_000);

  it.each([
    { state: 'done', result: { stopped: true } },
    { state: 'failed', error: { code: 'interrupted', message: 'not confirmed' } },
    { state: 'refused', code: 'stale-session', message: 'session moved' },
  ])('passes through the $state peer.stop outcome with an empty thread stamp', async (outcome) => {
    const door = await openPeerDoor(svcA);
    const opId = crypto.randomUUID();
    try {
      const args = { mode: 'halt', session: crypto.randomUUID(), thread: '', project: '', force: false, purge: false };
      door.send({ t: 'peer-rpc', target: 'mac-b', opId, opCreated: new Date().toISOString(), rpc: 'peer.stop', project: '', args });
      const { nonce } = (await smB.next((f) => (f.rpc as Frame)?.opId === opId, 'peer.stop', 1200)).rpc as Frame;
      smB.send({ t: 'rpc-result', project: '', opId, peer: svcA.machine.ref, nonce, outcome });
      const reply = await door.next((f) => f.opId === opId, 'terminal verdict');
      expect(reply).toMatchObject({ state: outcome.state, outcome });
      if (outcome.state !== 'done') expect(reply).toMatchObject(outcome.error ?? outcome);
    } finally {
      door.close();
    }
  });

  it('enforces self-dial, owner-subset, session-owner, allow_peer_rpc, read_only, and permission ceiling gates', async () => {
    const door = await openPeerDoor(svcA);
    await door.next((f) => f.t === 'peer-welcome', 'peer-welcome');
    const opCreated = new Date().toISOString();

    const call = async (id: string, frame: Record<string, unknown>): Promise<Frame> => {
      door.send({ id, opId: `peer-gate-${id.padEnd(10, '0')}`, opCreated, ...frame });
      return door.next((f) => f.id === id, `reply for ${id}`);
    };

    // 1. Self-dial refused
    expect(await call('self', { t: 'peer-rpc', target: 'mac-a', rpc: 'peer.spawn', args: {} })).toMatchObject({
      t: 'peer-result', state: 'refused',
      code: 'wrong-machine',
    });

    // 2. Non-owner-subset target (mac-b-only owned by [B], caller mac-a owned by [A]) refused
    expect(await call('owner', { t: 'peer-rpc', target: 'mac-b-only', rpc: 'peer.spawn', args: {} })).toMatchObject({
      t: 'peer-result', state: 'refused',
      code: 'not-owner-subset',
    });

    // 3. Initiator session-owner gate: a local session owned by [A, B] cannot peer-RPC mac-b (owned only by [A])
    smA.send({
      t: 'member',
      project: 'proj-shared',
      session: 'sess-shared-ab',
      alias: 'shared',
      lane: 'A',
      state: 'idle',
      cwd: '/tmp/shared',
      owners: [scene.A, scene.B],
      ownersProof: [],
      origin: { kind: 'terminal' },
      principal: '@machine',
      inference: { kind: 'slot', configDir: '/tmp/claude' },
      access: 'listed',
      shares: [],
      policyRev: 1,
    });
    smA.send({
      t: 'member',
      project: 'proj-local',
      session: 'sess-local-at-machine',
      alias: 'local',
      lane: 'A',
      state: 'idle',
      cwd: '/tmp/local',
      owners: ['@machine'],
      ownersProof: [],
      origin: { kind: 'terminal' },
      principal: '@machine',
      inference: { kind: 'slot', configDir: '/tmp/claude' },
      access: 'listed',
      shares: [],
      policyRev: 1,
    });
    await until(() => epA.rl10.members.get('sess-shared-ab') !== null, 'sess-shared-ab recorded on epA');
    const sessionCall = { t: 'peer-rpc', target: 'mac-b', caller: { session: 'sess-shared-ab' }, rpc: 'peer.spawn', args: {} };
    expect(await call('restating', sessionCall)).toMatchObject({ state: 'refused', code: 'session-unknown' });
    smA.send({ t: 'restated' });
    await until(() => !epA.rl10.members.restating, 'members restated');
    expect(await call('unknown', { ...sessionCall, caller: { session: 'absent' } })).toMatchObject({ state: 'refused', code: 'session-unknown' });
    expect(
      await call('sessown', { t: 'peer-rpc', target: 'mac-b', caller: { session: 'sess-shared-ab' }, rpc: 'peer.spawn', args: {} }),
    ).toMatchObject({
      t: 'peer-result', state: 'refused',
      code: 'not-owner-subset',
    });

    // Recovery can reveal a prior result or permanently prevent execution. A caller named on either frame
    // must still be eligible, even on an authenticated machine which could make the call on its own.
    for (const t of ['peer-query', 'peer-tombstone']) {
      const recovery = { t, targetRef: svcB.machine.ref, timeoutMs: 500 };
      expect(await call(t, { ...recovery, caller: { session: 'sess-shared-ab' } })).toMatchObject({
        state: 'unavailable', code: 'not-owner-subset', targetRef: svcB.machine.ref,
      });
      expect(await call(t + '-gone', { ...recovery, caller: { session: 'absent' } })).toMatchObject({
        state: 'unavailable', code: 'session-unknown',
      });
      expect(smB.received.some(f => String(f.opId).startsWith('peer-gate-' + t))).toBe(false);
    }

    // 3b. Local '@machine' session resolves to [A] ⊆ [A] and passes initiator session-owner gate (hits target ceiling gate next)
    await until(() => epA.rl10.members.get('sess-local-at-machine') !== null, 'sess-local-at-machine recorded on epA');
    // 4. Target permission ceiling gate (mac-b ceiling is 'auto'; 'bypassPermissions' refused)
    expect(
      await call('ceil', { t: 'peer-rpc', target: 'mac-b', caller: { session: 'sess-local-at-machine' }, rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo', permission_mode: 'bypassPermissions' } }),
    ).toMatchObject({
      t: 'peer-result',
      state: 'refused',
      code: 'ceiling',
    });

    // Force a fresh handshake: a close racing an already sent act is correctly unknown instead.
    epA.peerRpc.closeAll('removed');
    // 5. Target --peer-rpc off refused
    await epB.cli('policy', ['--peer-rpc', 'off']);
    try {
      expect(await call('poff', { t: 'peer-rpc', target: 'mac-b', rpc: 'peer.spawn', args: {} })).toMatchObject({
        t: 'peer-result', state: 'refused',
        code: 'peer-rpc-disabled',
      });
    } finally {
      await epB.cli('policy', ['--peer-rpc', 'on']);
    }

    // 6. Target --read-only on refused
    await epB.cli('policy', ['--read-only', 'on']);
    try {
      expect(await call('ro', { t: 'peer-rpc', target: 'mac-b', rpc: 'peer.spawn', args: {} })).toMatchObject({
        t: 'peer-result', state: 'refused',
        code: 'read-only',
      });
    } finally {
      await epB.cli('policy', ['--read-only', 'off']);
    }

    door.close();
  }, 20_000);
});

describe('live peer discovery and key changes', () => {
  const dispatch = async (target: string, sm: FakeSminos, args: Record<string, unknown>, caller?: { session: string }) => {
    const door = await openPeerDoor(svcA);
    const opId = 'peer-' + crypto.randomUUID().replaceAll('-', '');
    try {
      door.send({ t: 'peer-rpc', target, opId, opCreated: new Date().toISOString(), rpc: 'peer.spawn', args, caller, timeoutMs: 5000 });
      const rpc = await until(() => {
        const early = door.received.find((f) => f.opId === opId);
        if (early) throw new Error(JSON.stringify(early));
        return sm.received.map((f) => f.rpc as Frame).find((r) => r?.opId === opId);
      }, 'target dispatcher', 3500);
      expect(rpc).toMatchObject({ peer: svcA.machine.ref, args });
      sm.send({ t: 'rpc-result', opId, peer: svcA.machine.ref, nonce: rpc.nonce, project: '', outcome: { state: 'done', result: { thread: 'started' } } });
      return await door.next((f) => f.opId === opId, 'completed spawn');
    } finally {
      door.close();
    }
  };

  const localCaller = async () => {
    const session = crypto.randomUUID();
    const member = {
      t: 'member', project: 'proj', session, alias: 'lead', lane: 'A', state: 'idle', cwd: '/tmp/proj', owners: ['@machine'],
      ownersProof: [], origin: { kind: 'terminal' }, principal: '@machine', inference: { kind: 'slot', configDir: '/tmp/claude' },
      access: 'listed', shares: [], policyRev: 1,
    };
    smA.send(member);
    smA.send({ t: 'restated' });
    await until(() => epA.rl10.members.get(session) && epA.rl10.members.linked(), 'local caller');
    return member;
  };

  it.each(['peer-query', 'peer-tombstone', 'peer-rpc'])('withholds a held %s outcome when the caller loses access', async (t) => {
    const member = await localCaller();
    const { session } = member;
    const door = await openPeerDoor(svcA);
    const opId = crypto.randomUUID();
    const targetRef = svcB.machine.ref;
    const peer = svcA.machine.ref;
    const outcome = { state: 'done', result: { thread: 'private' } };
    // An older endpoint returns just the winning state. Hold the initiator's follow-up query, not the tombstone.
    const read = protocol.readPeerMessage;
    const older = t === 'peer-tombstone' ? vi.spyOn(protocol, 'readPeerMessage').mockImplementation(raw =>
      read(raw.t === 'peer-tombstoned' && raw.opId === opId ? { ...raw, outcome: undefined } : raw)) : undefined;
    try {
      door.send({ t, opId, targetRef, opCreated: new Date().toISOString(), caller: { session },
        ...(t === 'peer-rpc' ? { rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } } : {}) });
      if (t === 'peer-tombstone') {
        await smB.next(f => f.t === 'tombstone' && f.opId === opId, 'tombstone');
        smB.send({ t: 'tombstoned', peer, opId, ok: false, state: 'done', outcome });
      }
      const request = t === 'peer-rpc'
        ? (await smB.next(f => (f.rpc as Frame)?.opId === opId, 'spawn')).rpc as Frame
        : await smB.next(f => f.t === 'query' && f.opId === opId, 'query');
      if (t === 'peer-tombstone') {
        smA.send({ t: 'member', session, gone: true });
        await until(() => !epA.rl10.members.get(session), 'caller gone');
      } else {
        smA.send({ ...member, policyRev: 2, owners: [scene.A, scene.B] });
        await until(() => epA.rl10.members.get(session)?.owners.includes(scene.B), 'new owner');
      }
      if (t === 'peer-rpc') smB.send({ t: 'rpc-result', peer, opId, project: '', nonce: request.nonce, outcome });
      else smB.send({ t: 'queried', peer, opId, state: 'done', outcome });
      const reply = await door.next(f => f.opId === opId, 'withheld result');
      expect(reply).toMatchObject({ targetRef, state: t === 'peer-rpc' ? 'unknown' : 'unavailable',
        code: t === 'peer-tombstone' ? 'session-unknown' : 'not-owner-subset' });
      expect(reply).not.toHaveProperty('outcome');
    } finally {
      older?.mockRestore();
      door.close();
    }
  });

  it('delivers the SpawnThread wire shape, including canonical channels and thread metadata', async () => {
    const { session } = await localCaller();
    const args = {
      alias: 'worker', task: 'build', cwd: '/checkouts/other', origin: null, worktree: '', brief: '', model: '', effort: '',
      permission_mode: 'auto', channels: [{ id: crypto.randomUUID(), name: 'eng' }], no_channel: false, agent: '',
      by: { session, alias: 'lead', short: session.slice(0, 8), project: 'proj', project_name: 'Project', machine: 'mac-a' },
      thread: { report_to: '@proj/deadbeef', by_agent: 'a1' }, org: scene.chain.at(-1)!.state.org,
    };
    expect(await dispatch('mac-b', smB, args, { session })).toMatchObject({ state: 'done', targetRef: svcB.machine.ref });
    expect(await dispatch('mac-b', smB, { task: 'remote', remote: 'host/project', by: null, channel: null, thread: null })).toMatchObject({ state: 'done' });
    expect(await dispatch('mac-b', smB, { task: 'remote', remote: 'host/project', channel: [crypto.randomUUID()] })).toMatchObject({ state: 'done' });
  });

  it('reauthorizes after the initiator catches up one signed head in p2', async () => {
    epA.peerRpc.closeAll('removed');
    const next = await successor(scene.chain.at(-1)!, [scene.a1], () => {});
    await epB.parts!.org.advance([next], []);
    expect(epA.parts!.org.head().state.version).toBe(next.state.version - 1);
    try {
      expect(await dispatch('mac-b', smB, { task: 'catch up', cwd: '/repo' })).toMatchObject({ state: 'done' });
      expect(epA.parts!.org.head().state.version).toBe(next.state.version);
    } finally {
      expect((await scene.hub.fetchAs(ADMIN, '/api/org/state', { body: next })).status).toBe(201);
      scene.chain.push(next);
    }
  });

  it('retires a pooled socket when the same target ref acquires a different key', async () => {
    epA.peerRpc.closeAll('removed');
    const send = vi.spyOn(WebSocket.prototype, 'send');
    const org = epA.parts!.org;
    const head = structuredClone(org.head());
    const replacement = await generateSigningKey();
    try {
      await dispatch('mac-b', smB, { task: 'open', cwd: '/repo' });
      const socket = send.mock.contexts.find((ws) => (ws as WebSocket).url.includes('/machine/peer/')) as WebSocket;
      expect(socket.readyState).toBe(WebSocket.OPEN);
      head.state.machines.find((m) => m.ref === svcB.machine.ref)!.pub = replacement.pub;
      const read = vi.spyOn(org, 'head').mockReturnValue(head);
      try {
        epA.peerRpc.adopted();
        await until(() => socket.readyState !== WebSocket.OPEN, 'obsolete pooled session closed', 1500);
      } finally {
        read.mockRestore();
      }
    } finally {
      send.mockRestore();
    }
  });

  it('discovers a delegated VM enrolled after A connected and sends its first name-addressed RPC', async () => {
    const issued = await (await scene.hub.fetchAs(ADMIN, '/api/provisioning-keys', {
      body: { label: 'devcloud', prefix: 'vm-', max_uses: null, offline_revoke_s: null },
    })).json() as ProvisioningKeyIssued;
    const key = await generateSigningKey(true);
    const next = await successor(scene.chain.at(-1)!, [scene.a1], (s) => {
      s.delegations.push(delegationFor(issued.key, key.pub, [scene.A]));
    });
    expect((await scene.hub.fetchAs(ADMIN, '/api/org/state', { body: next })).status).toBe(201);
    scene.chain.push(next);
    await until(() => epA.parts!.org.head().state.version === next.state.version, 'A sees delegation');
    const ref = mintRef(issued.key.id);
    const services = fakeServices({ ref });
    const vm = createEndpoint({ build: 'test', authorization: { settingsMode: () => 'auto' } });
    let sm: FakeSminos | undefined;
    try {
      expect(epA.parts!.org.certificates().certs.some((c) => c.body.machine === ref)).toBe(false);
      await vm.start(services);
      await enrollDelegated({
        hub: scene.hub.url, org: next.state.org, roots: next.state.root.keys, recoveryPub: next.state.root.recoveryPub, token: issued.token,
        delegation: { id: issued.key.id, prefix: issued.key.prefix, privateJwk: await crypto.subtle.exportKey('jwk', key.privateKey) }, name: 'vm-new',
      }, vm);
      sm = await connectSminos(services, PEER_CAPS);
      await smA.next((f) => f.t === 'org' && Array.isArray(f.machines) && f.machines.some((m) => m.ref === ref && m.sminos_peer_rpc), 'fresh VM in A directory');
      expect(await dispatch('vm-new', sm, { task: 'build', cwd: '/repo' })).toMatchObject({ state: 'done', targetRef: ref });
    } finally {
      sm?.close();
      await vm.stop();
      services.cleanup();
    }
  }, 20_000);
});

describe('peer target standing and discovery', () => {
  const setup = async (hub?: string) => {
    const key = await generateSigningKey();
    const authority = await generateSigningKey();
    const vmKey = await generateSigningKey();
    const ref = 'target-machine-000001';
    const id = 'aabbccdd11223344556677889900aabb';
    const vm = id + '_0123456789abcdefABCDEF';
    const updated = await successor(scene.chain.at(-1)!, [scene.a1], (state) => {
      state.machines.push({ name: 'target', ref, pub: key.pub, owners: [scene.A] });
      state.machineNames.push({ name: 'target', ref });
      state.delegations.push({
        id, pub: authority.pub, prefix: 'vm-', owners: [scene.A], maxUses: 10, offlineRevokeS: 3600,
        expires: new Date(Date.now() + 86_400_000).toISOString(),
      });
    });
    const chain = [...scene.chain, updated];
    const org = updated.state.org;
    const cert = await signRecord(SIGNING_DOMAINS.machineCert,
      { org, machine: vm, name: 'vm-new', pub: vmKey.pub, delegation: id, use: 1, issued: new Date().toISOString() },
      authority.privateKey, authority.pub);
    const view = { ...memoryOrgView({ chain }), actionsRefusal: vi.fn((): string | null => null) };
    let complete!: Parameters<import('../../src/endpoint/peer-rpc').PeerRpcContext['rl10']['onPeerResult']>[0];
    const calls: string[] = [];
    const peer = new PeerRpc({
      identity: () => ({ ref, org, name: 'target', key, capabilities: ['peer-rpc'], build: 'test' }),
      target: () => hub ? { hub, ref, credentials: { clientId: 'fake', clientSecret: 'fake' } } : null, org: () => view, adopt: async () => {},
      policy: () => ({ read_only: false, ceiling: 'settings' }), settingsMode: () => 'auto',
      sendHub: () => true,
      syncAfter: async () => {},
      rl10: {
        peerRpcSupported: true, sessionOwners: () => null,
        peerRpc: () => { calls.push('act'); return { ok: true }; },
        peerQuery: async () => { calls.push('query'); return { state: 'not-received' }; },
        peerTombstone: async () => { calls.push('tombstone'); return { state: 'tombstoned', ok: true }; },
        onPeerResult: (listener) => { complete = listener; return () => {}; }, restate: () => {},
      },
      now: Date.now, log: () => {},
    });
    const dial = async (): Promise<Channel> => {
      let receive: (bytes: Uint8Array) => void;
      let close: ((reason: string) => void) | undefined;
      const handler = peer.wrapRelayedChannels({
        sendChannel: (_, bytes) => { receive(bytes); return true; },
        closeChannel: () => close?.('closed'),
      }, { opened: () => {}, data: () => {}, closed: () => {} });
      let first = true;
      const io: ByteDuplex = {
        send(bytes) {
          if (first) handler.opened(7, bytes);
          else handler.data(7, bytes);
          first = false;
        },
        close: () => handler.closed(7, 'closed'),
        onBytes: (fn) => { receive = fn; },
        onClose: (fn) => { close = fn; },
      };
      return openPeerChannel(io, { ref: vm, org, key: vmKey, cert, capabilities: ['peer-rpc'], build: 'test' },
        memoryOrgView({ chain, certificates: { certs: [cert], retirements: [] } }), { machine: ref, timeoutMs: 1500 });
    };
    return { peer, view, complete, calls, dial, vm };
  };

  it.each(['peer-act', 'peer-query'])('uses the inline cert through rechecks and fences %s against a standing change', async (t) => {
    const { peer, view, calls, dial } = await setup();
    try {
      const ch = await dial();
      await peer.recheckActive();
      const opId = 'standing-test-00000';
      const opCreated = new Date().toISOString();
      await ch.send({ t: 'peer-query', opId, opCreated });
      await until(() => calls.length, 'inline certificate authorizes query', 1500);
      view.actionsRefusal.mockImplementationOnce(() => {
        peer.adopted(); // head movement inside an asynchronous authorization, still apparently eligible
        return null;
      });
      const closed = new Promise<void>((resolve) => ch.onClose(() => resolve()));
      await ch.send({ t, opId, opCreated, created: opCreated, nonce: 'attempt', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } });
      await closed;
      expect(calls).toEqual(['query']);
    } finally {
      peer.stop();
    }
  });

  it('withholds a pending completion during a standing recheck that removes the caller', async () => {
    const { peer, dial, calls, view, vm, complete } = await setup();
    try {
      const ch = await dial();
      const opId = 'standing-reply-01';
      const opCreated = new Date().toISOString();
      const replies: string[] = [];
      ch.onMessage((m) => replies.push(m.t));
      await ch.send({ t: 'peer-act', opId, opCreated, created: opCreated, nonce: 'attempt', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' } });
      await until(() => calls.length && replies.includes('peer-ack'), 'action accepted', 1500);
      view.actionsRefusal.mockReturnValue('state-too-old');
      peer.adopted();
      complete({ opId, nonce: 'attempt', peer: vm, project: 'repo', outcome: { state: 'done', result: {} } });
      await until(() => ch.closed, 'removed caller closed', 1500);
      expect(replies).not.toContain('peer-done');
    } finally {
      peer.stop();
    }
  });

  it.each([
    [404, '{"error":"unknown-machine"}', 'refused', 'unknown-machine'],
    [404, 'not found', 'unavailable', 'hub-updating'],
    [503, 'updating', 'unavailable', 'hub-updating'],
  ] as const)('classifies a %s %s peer upgrade response', async (status, body, state, code) => {
    const server = createServer((_req, res) => res.writeHead(status).end(body));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no hub address');
    const { peer } = await setup('http://127.0.0.1:' + address.port);
    const send = vi.fn();
    try {
      peer.hubWelcomed(['peers']);
      await peer.handleDoorFrame({ id: 1, send, close() {}, closed: false }, {
        t: 'peer-rpc', opId: 'upgrade-check-001', opCreated: new Date().toISOString(), target: 'mac-b', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' },
      });
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ state, code }));
    } finally {
      peer.stop();
      server.close();
      server.closeAllConnections();
    }
  });

  it('rejects a pinned action targetRef that disappeared instead of falling back to a same-named machine', async () => {
    const { peer, vm } = await setup('http://127.0.0.1:1');
    const send = vi.fn();
    try {
      peer.hubWelcomed(['peers']);
      // Even though `target` resolves to an active machine by name, explicit pinned `targetRef` MUST NOT fall back to name lookup!
      await peer.handleDoorFrame({ id: 7, send, close() {}, closed: false }, {
        t: 'peer-rpc', id: '7', opId: 'pinned-miss-0001', opCreated: new Date().toISOString(),
        target: 'target', targetRef: 'ref_vanished_00000001', rpc: 'peer.spawn', args: { task: 'test', cwd: '/repo' },
      });
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        t: 'peer-result', id: '7', opId: 'pinned-miss-0001', targetRef: 'ref_vanished_00000001',
        state: 'refused', code: 'unknown-machine',
      }));
      expect(vm).not.toBe('ref_vanished_00000001');
    } finally {
      peer.stop();
    }
  });
});
