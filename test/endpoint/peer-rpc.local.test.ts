// Phase 3 Step A3: end-to-end live host presence, RL10 peer-hello door, confidential peer RL2 RPC,
// owner-subset + session-owner + policy + ceiling authorization, and composite peer ledger scoping
// across real Endpoint instances and a real Miniflare desk-hub.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, keyId } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, startHubScene, sleep, until, type Frame, type HubScene } from './hub-scene';
import { successor } from './org-fixtures';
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
    const fromBPol = smB.received.length;
    const fromAOrg = smA.received.length;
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
      fromAOrg,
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

  it('runs end-to-end confidential peer.spawn RPC, peer-query, and peer-tombstone scoped by peer:<ref>:<opId>', async () => {
    const opId = 'peer-op-000000000001';
    const opCreated = new Date().toISOString();
    const fromB = smB.received.length;

    // Start target sminosB responder
    const rpcHandled = (async () => {
      const rpcFrame = (await smB.next(
        (f) => f.t === 'rpc' && (f.rpc as Record<string, unknown>)?.opId === opId,
        'sminosB receives peer.spawn rpc',
      )) as { rpc: Record<string, unknown> };
      expect(rpcFrame.rpc).toMatchObject({
        rpc: 'peer.spawn',
        peer: svcA.machine.ref,
        opId,
        args: { cwd: '/tmp/repo', prompt: 'build phase 3', permission_mode: 'auto' },
      });
      const ackFrom = smB.received.length;
      smB.send({
        t: 'rpc-result',
        peer: svcA.machine.ref,
        project: 'proj-remote',
        opId,
        nonce: rpcFrame.rpc.nonce,
        outcome: { ok: true, thread: 'remote-thread-1' },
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
      args: { cwd: '/tmp/repo', prompt: 'build phase 3', permission_mode: 'auto' },
    });
    const res = await door.next((f) => f.id === 'req-1', 'peer-result for req-1');
    await rpcHandled;
    expect(res).toEqual({
      t: 'peer-result',
      id: 'req-1',
      targetRef: svcB.machine.ref,
      opId,
      outcome: { ok: true, thread: 'remote-thread-1' },
    });

    // peer-query scoped by peer:<refA>:<opId>
    const qFrom = smB.received.length;
    const qHandled = (async () => {
      const q = await smB.next((f) => f.t === 'query' && f.opId === opId, 'sminosB peer query');
      expect(q.peer).toBe(svcA.machine.ref);
      smB.send({ t: 'queried', peer: svcA.machine.ref, opId, state: 'done', outcome: { ok: true, thread: 'remote-thread-1' } });
    })();
    door.send({ t: 'peer-query', id: 'req-q', target: svcB.machine.ref, opId, opCreated });
    const qRes = await door.next((f) => f.id === 'req-q', 'peer-queried');
    await qHandled;
    expect(qRes).toEqual({
      t: 'peer-queried',
      id: 'req-q',
      targetRef: svcB.machine.ref,
      opId,
      state: 'done',
      outcome: { ok: true, thread: 'remote-thread-1' },
    });

    // peer-tombstone scoped by peer:<refA>:<opId>
    const op2 = 'peer-op-000000000002';
    const tFrom = smB.received.length;
    const tHandled = (async () => {
      const t = await smB.next((f) => f.t === 'tombstone' && f.opId === op2, 'sminosB peer tombstone');
      expect(t.peer).toBe(svcA.machine.ref);
      smB.send({ t: 'tombstoned', peer: svcA.machine.ref, opId: op2, ok: true, state: 'tombstoned' });
    })();
    door.send({ t: 'peer-tombstone', id: 'req-t', target: svcB.machine.ref, opId: op2, opCreated });
    const tRes = await door.next((f) => f.id === 'req-t', 'peer-tombstoned');
    await tHandled;
    expect(tRes).toEqual({
      t: 'peer-tombstoned',
      id: 'req-t',
      targetRef: svcB.machine.ref,
      opId: op2,
      ok: true,
      state: 'tombstoned',
    });

    door.close();
  }, 20_000);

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
      t: 'peer-error',
      code: 'wrong-machine',
    });

    // 2. Non-owner-subset target (mac-b-only owned by [B], caller mac-a owned by [A]) refused
    expect(await call('owner', { t: 'peer-rpc', target: 'mac-b-only', rpc: 'peer.spawn', args: {} })).toMatchObject({
      t: 'peer-error',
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
    expect(
      await call('sessown', { t: 'peer-rpc', target: 'mac-b', session: 'sess-shared-ab', rpc: 'peer.spawn', args: {} }),
    ).toMatchObject({
      t: 'peer-error',
      code: 'not-owner-subset',
    });

    // 3b. Local '@machine' session resolves to [A] ⊆ [A] and passes initiator session-owner gate (hits target ceiling gate next)
    await until(() => epA.rl10.members.get('sess-local-at-machine') !== null, 'sess-local-at-machine recorded on epA');
    // 4. Target permission ceiling gate (mac-b ceiling is 'auto'; 'bypassPermissions' refused)
    expect(
      await call('ceil', { t: 'peer-rpc', target: 'mac-b', session: 'sess-local-at-machine', rpc: 'peer.spawn', args: { permission_mode: 'bypassPermissions' } }),
    ).toMatchObject({
      t: 'peer-result',
      refused: true,
      code: 'ceiling',
    });

    // 5. Target --peer-rpc off refused
    await epB.cli('policy', ['--peer-rpc', 'off']);
    try {
      expect(await call('poff', { t: 'peer-rpc', target: 'mac-b', rpc: 'peer.spawn', args: {} })).toMatchObject({
        t: 'peer-error',
        code: 'peer-rpc-disabled',
      });
    } finally {
      await epB.cli('policy', ['--peer-rpc', 'on']);
    }

    // 6. Target --read-only on refused
    await epB.cli('policy', ['--read-only', 'on']);
    try {
      expect(await call('ro', { t: 'peer-rpc', target: 'mac-b', rpc: 'peer.spawn', args: {} })).toMatchObject({
        t: 'peer-error',
        code: 'read-only',
      });
    } finally {
      await epB.cli('policy', ['--read-only', 'off']);
    }

    door.close();
  }, 20_000);
});
