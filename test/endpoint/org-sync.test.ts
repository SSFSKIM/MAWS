// The endpoint's org state (O10 M2): the first sync anchored to the enrollment's pins, successors verified against the
// head and adopted only once on disk, forks and rollbacks refused, root transitions and a recovery's rewind applied,
// the 30-day backstop, and the chain window the endpoint's `h2` pages a device's catch-up from.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endorseDevice, generateSigningKey, keyId, NO_CERTIFICATES, signOrgState, stateHash, type RootTransition, type Signed, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EndpointOrg, type OrgChange, type OrgStateView } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { genesis, iso, memberId, newDevice, retiredDevice, revokedDevice, successor, transition, type TestDevice } from './org-fixtures';

const beforeRename = vi.hoisted(() => ({ hook: null as null | ((to: string) => void) }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const renameSync: typeof real.renameSync = (from, to) => {
    const hook = beforeRename.hook;
    beforeRename.hook = null;
    hook?.(String(to));
    real.renameSync(from, to);
  };
  return { ...real, default: { ...real, renameSync }, renameSync };
});

const ORG = 'org-sync';
const DAY = 86_400_000;
let root: string;
let lines: string[];
let A: string;
let a1: TestDevice;
let recovery: SigningKey;
let s1: SignedOrgState;

beforeEach(async () => {
  root = fs.mkdtempSync(join(tmpdir(), 'endpoint-org-'));
  lines = [];
  A = memberId();
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  s1 = await genesis(ORG, A, a1, recovery);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** An endpoint state enrolled into ORG with the pins a code from `pinned` names, and its org view. */
async function enrolled(pinned: TestDevice = a1, now = () => Date.now()) {
  const state = EndpointState.open(join(root, 'endpoint'), { log: (l) => lines.push(l) });
  if (state.org === null) {
    state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(pinned.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  }
  const org = new EndpointOrg(state, { log: (l) => lines.push(l), now });
  const changes: OrgChange[] = [];
  org.onAdopted((change) => void changes.push(change));
  return { state, org, changes };
}

/** A second endpoint state, in its own directory, synced to `chain` with the clock at `now`. */
async function enrolledAgain(now: number, chain: SignedOrgState[]) {
  const state = EndpointState.open(join(root, 'again'), { log: (l) => lines.push(l) });
  state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  const org = new EndpointOrg(state, { log: (l) => lines.push(l), now: () => now });
  await org.sync(hub(chain));
  return { state, org };
}

/** A hub serving `chain` (oldest first) and `transitions`, a page of `page` states at a time. */
function hub(chain: SignedOrgState[], transitions: Signed<RootTransition>[] = [], page = 100) {
  return async (since: number): Promise<OrgStateView> => {
    const after = chain.filter((s) => s.state.version > since);
    return { head: chain.at(-1) ?? null, transitions, certificates: NO_CERTIFICATES, chain: after.slice(0, page), more: after.length > page };
  };
}

const onDisk = () => JSON.parse(fs.readFileSync(join(root, 'endpoint', 'org.json'), 'utf8')) as { head: SignedOrgState | null; highWater: number; acceptedTransitions: unknown[]; hashes: string[] };

describe('the first sync', () => {
  it('adopts the chain from its genesis, a page at a time, when a pinned root signed it', async () => {
    const s2 = await successor(s1, [a1]);
    const s3 = await successor(s2, [a1]);
    const { org, changes } = await enrolled();
    expect(await org.sync(hub([s1, s2, s3], [], 1))).toMatchObject({ adopted: 3 });
    expect(org.head()).toEqual(s3);
    expect(onDisk()).toMatchObject({ head: s3, highWater: 3 });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ previous: null, head: s3 });
    // The view kept what the endpoint's h2 pages from, across a restart too.
    const again = await enrolled();
    expect(again.org.since(1).states).toEqual([s2, s3]);
  });

  it('refuses an org no pinned root key signed, and adopts nothing', async () => {
    const stranger = await newDevice('x1');
    const { org, changes } = await enrolled(stranger);
    expect(await org.sync(hub([s1]))).toMatchObject({ adopted: 0, refused: 'not-root-signed' });
    expect(org.ready).toBe(false);
    expect(onDisk().head).toBeNull();
    expect(changes).toEqual([]);
    expect(lines.join('\n')).toContain('not-root-signed');
  });
});

describe('a synced endpoint', () => {
  it('adopts a successor once it is on disk', async () => {
    const { org, changes } = await enrolled();
    await org.sync(hub([s1]));
    const s2 = await successor(s1, [a1], (s) => void s.projects.push({ id: 'p1', name: 'one' }));
    let seen: SignedOrgState | null = null;
    org.onAdopted(() => void (seen = onDisk().head));
    expect(await org.sync(hub([s1, s2]))).toMatchObject({ adopted: 1 });
    expect(seen).toEqual(s2);
    expect(changes.at(-1)).toMatchObject({ previous: s1, head: s2, rewound: false });
  });

  it('refuses a fork at the next version and a rollback below the high-water mark, logging each', async () => {
    const { org } = await enrolled();
    const s2 = await successor(s1, [a1]);
    const s3 = await successor(s2, [a1]);
    await org.sync(hub([s1, s2, s3]));
    // A state at version 4 that links to another version 3.
    const other3 = await successor(s2, [a1], (s) => void s.projects.push({ id: 'p2', name: 'fork' }));
    const fork4 = await successor(other3, [a1]);
    expect(await org.sync(hub([s1, s2, other3, fork4]))).toMatchObject({ adopted: 0, refused: 'fork' });
    expect(await org.sync(hub([s1, s2]))).toMatchObject({ adopted: 0, refused: 'rollback' });
    expect(org.head()).toEqual(s3);
    expect(onDisk()).toMatchObject({ head: s3, highWater: 3 });
    expect(lines.filter((l) => /refused/.test(l)).map((l) => l.match(/fork|rollback/)?.[0])).toEqual(['fork', 'rollback']);
  });

  it('applies a root transition from its head and keeps it as accepted', async () => {
    const { org } = await enrolled();
    await org.sync(hub([s1]));
    const a2 = await newDevice('a2');
    const t = await transition(ORG, 1, [a2], recovery);
    const s2 = await successor(s1, [a2], async (s) => {
      s.members[0].devices = [a1.device, a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
    });
    expect(await org.sync(hub([s1, s2], [t]))).toMatchObject({ adopted: 1 });
    expect(org.head()).toEqual(s2);
    expect(onDisk().acceptedTransitions).toEqual([t.body]);
    expect(org.since(1).transitions).toEqual([t]);
  });

  it('takes a recovery’s rewind from a forged head, drops the states after it, and reports what the rewind removed', async () => {
    const { org, changes } = await enrolled();
    const B = memberId();
    const b1 = await newDevice('b1');
    const s2 = await successor(s1, [a1], (s) => void s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device] }));
    // The stolen admin key forges version 3: an attacker's device for A, endorsed by the same stolen key.
    const evil = await newDevice('evil');
    const endorsement = await endorseDevice(ORG, A, evil.device, a1.stepUp.privateKey, a1.stepUp.pub);
    const forged3 = await successor(s2, [a1], (s) => void s.members[0].devices.push({ ...evil.device, endorsement }));
    await org.sync(hub([s1, s2, forged3]));
    expect(org.head()).toEqual(forged3);
    // The owner's recovery: a new root a2 from version 2, the stolen a1 revoked.
    const a2 = await newDevice('a2');
    const t = await transition(ORG, 2, [a2], recovery);
    const recovered3 = await successor(s2, [a2], async (s) => {
      s.members[0].devices = [a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
      s.revoked.push(...(await revokedDevice(A, a1.device)));
    });
    expect(await org.adopt([recovered3], [t])).toMatchObject({ adopted: 1, rewound: true });
    expect(org.head()).toEqual(recovered3);
    expect(onDisk()).toMatchObject({ head: recovered3, highWater: 3, acceptedTransitions: [t.body] });
    expect(org.since(0).states).toEqual([s1, s2, recovered3]);
    expect(changes.at(-1)).toMatchObject({ previous: forged3, head: recovered3, rewound: true });
    expect(changes.at(-1)!.removed.devices).toEqual([{ member: A, device: 'a1' }, { member: A, device: 'evil' }]);
    expect(changes.at(-1)!.removed.keys).toEqual(expect.arrayContaining([await keyId(a1.stepUp.pub), await keyId(a1.channel.pub)]));
    // The same transition again is a replay: nothing moves.
    expect(await org.adopt([recovered3], [t])).toMatchObject({ adopted: 0, rewound: false });
  });

  it('refuses a transition older than its recovery once the rewind brings that transition’s version back to the head', async () => {
    const { org } = await enrolled();
    const s2 = await successor(s1, [a1]);
    const s3 = await successor(s2, [a1]);
    await org.sync(hub([s1, s2, s3]));
    // T, genuine, hands the root to a2 at version 3; the stolen a2 then forges.
    const a2 = await newDevice('a2');
    const t = await transition(ORG, 3, [a2], recovery, iso(Date.now() - 2 * DAY));
    const s4 = await successor(s3, [a2], async (s) => {
      s.members[0].devices.push(a2.device);
      s.root.keys = [await keyId(a2.stepUp.pub)];
    });
    expect(await org.adopt([s4], [t])).toMatchObject({ adopted: 1 });
    // The owner's recovery from version 2 to a3, a2's keys revoked with a1's.
    const a3 = await newDevice('a3');
    const r = await transition(ORG, 2, [a3], recovery, iso(Date.now() - DAY));
    const r3 = await successor(s2, [a3], async (s) => {
      s.members[0].devices = [a3.device];
      s.root.keys = [await keyId(a3.stepUp.pub)];
      s.revoked.push(...(await revokedDevice(A, a1.device)));
    });
    expect(await org.adopt([r3], [r])).toMatchObject({ adopted: 1, rewound: true });
    // T is from version 3 again, and authentic; a successor the displaced a2 signs under it is still refused.
    const x4 = await successor(r3, [a2], async (s) => {
      s.members[0].devices.push(a2.device);
      s.root.keys = [await keyId(a2.stepUp.pub)];
    });
    expect(await org.adopt([x4], [t])).toMatchObject({ adopted: 0 });
    expect(org.head()).toEqual(r3);
    expect(onDisk().acceptedTransitions).toEqual([r.body]);
  });

  it('takes a recovery whose base has aged out of its window when the delivery carries that base', async () => {
    const now = Date.now();
    const v1 = await genesis(ORG, A, a1, recovery, iso(now - 40 * DAY));
    const v2 = await successor(v1, [a1], () => {}, iso(now - 35 * DAY));
    const forged3 = await successor(v2, [a1], () => {}, iso(now - DAY));
    const { org } = await enrolled(a1, () => now);
    await org.sync(hub([v1, v2, forged3]));
    expect(org.since(0).states).toEqual([forged3]);
    const a2 = await newDevice('a2');
    const r = await transition(ORG, 2, [a2], recovery, iso(now));
    const r3 = await successor(v2, [a2], async (s) => {
      s.members[0].devices = [a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
      s.revoked.push(...(await revokedDevice(A, a1.device)));
    }, iso(now));
    // The recovered state alone can't be checked against a base the endpoint no longer holds.
    expect(await org.adopt([r3], [r])).toMatchObject({ adopted: 0 });
    // Delivered with the authentic chain, the base is the one r3's prev names.
    expect(await org.adopt([v1, v2, r3], [r])).toMatchObject({ adopted: 1, rewound: true });
    expect(org.head()).toEqual(r3);
    // Every version's hash is kept past the window, the rewound one replaced.
    expect(onDisk().hashes).toEqual(await Promise.all([v1, v2, r3].map((s) => stateHash(s.state))));
    // A base that isn't the one r3 names is no base.
    const other = await successor(v1, [a1], (s) => void s.projects.push({ id: 'p', name: 'other' }), iso(now - 35 * DAY));
    const { org: fresh } = await enrolledAgain(now, [v1, v2, forged3]);
    expect(await fresh.adopt([other, r3], [r])).toMatchObject({ adopted: 0 });
  });

  it('takes an aged-out base from a delivery only when it is the state it adopted at that version', async () => {
    const now = Date.now();
    const v1 = await genesis(ORG, A, a1, recovery, iso(now - 40 * DAY));
    const v2 = await successor(v1, [a1], () => {}, iso(now - 35 * DAY));
    const forged3 = await successor(v2, [a1], () => {}, iso(now - DAY));
    const { org } = await enrolled(a1, () => now);
    await org.sync(hub([v1, v2, forged3]));
    // A genuine recovery from version 2, which binds no base: the attacker supplies one of their own at version 2,
    // naming their own root and recovery key, and an ordinary successor of it.
    const a2 = await newDevice('a2');
    const r = await transition(ORG, 2, [a2], recovery, iso(now));
    const x = await newDevice('x');
    const xRecovery = await generateSigningKey();
    const forgedBase = await signOrgState(
      { ...structuredClone(v2.state), root: { keys: [await keyId(x.stepUp.pub)], recoveryPub: xRecovery.pub }, members: [{ id: A, email: 'owner@example.com', role: 'admin', devices: [x.device] }] },
      [x.stepUp],
    );
    const x3 = await successor(forgedBase, [x], () => {}, iso(now));
    expect(await org.adopt([forgedBase, x3], [r])).toMatchObject({ adopted: 0 });
    expect(org.head()).toEqual(forged3);
    expect(onDisk()).toMatchObject({ head: forged3, highWater: 3 });
  });

  /**
   * The hub's recovery whose first state is a sibling of the endpoint's head: the endpoint took a state straight from an
   * admin (`d3`) the hub never had, and the hub's line goes on from version 2 to its own version 3, under a transition the
   * recovery key signed from 2 when `recovered`. A hub that serves `?since=` reads, each cursor recorded.
   */
  async function siblingAtHead(recovered: boolean, issued: { base: number; d3: number } = { base: Date.now(), d3: Date.now() }, now = () => Date.now()) {
    const v1 = await genesis(ORG, A, a1, recovery, iso(issued.base));
    const v2 = await successor(v1, [a1], () => {}, iso(issued.base));
    const { org, changes } = await enrolled(a1, now);
    await org.sync(hub([v1, v2]));
    const d3 = await successor(v2, [a1], (s) => void s.projects.push({ id: 'direct', name: 'delivered' }), iso(issued.d3));
    expect(await org.adopt([d3], [])).toMatchObject({ adopted: 1 });
    const t = await transition(ORG, 2, [a1], recovery);
    const h3 = await successor(v2, [a1], (s) => void s.projects.push({ id: 'hub', name: 'recovered' }));
    const sinces: number[] = [];
    const serve = hub([v1, v2, h3], recovered ? [t] : []);
    const fetchView = (since: number) => (sinces.push(since), serve(since));
    return { org, changes, v1, v2, d3, h3, t, sinces, fetchView };
  }

  it('follows a recovery whose first state is a sibling of its head, reading the hub again from the recovery’s base', async () => {
    const { org, changes, v1, v2, d3, h3, t, sinces, fetchView } = await siblingAtHead(true);
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 1, rewound: true });
    // `?since=3` holds nothing the recovery can be checked by; the read again starts at its base, which the window holds.
    expect(sinces).toEqual([3, 2]);
    expect(org.head()).toEqual(h3);
    expect(onDisk()).toMatchObject({ head: h3, highWater: 3, acceptedTransitions: [t.body] });
    expect(onDisk().hashes).toEqual(await Promise.all([v1, v2, h3].map((s) => stateHash(s.state))));
    expect(org.since(0)).toEqual({ states: [v1, v2, h3], transitions: [t] });
    expect(changes.at(-1)).toMatchObject({ previous: d3, head: h3, rewound: true });
    // Once taken, the recovery is no reason to read the hub again from its base.
    sinces.length = 0;
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 0 });
    expect(sinces).toEqual([3]);
    expect(lines.filter((l) => /refused/.test(l))).toEqual([]);
  });

  it('follows such a recovery when its base has aged out of the window, the read again carrying the base', async () => {
    const now = Date.now();
    const { org, v2, h3, fetchView } = await siblingAtHead(true, { base: now - 40 * DAY, d3: now - DAY }, () => now);
    expect(org.since(0).states.map((s) => s.state.version)).toEqual([3]);
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 1, rewound: true });
    expect(org.head()).toEqual(h3);
    expect(onDisk().hashes[1]).toBe(await stateHash(v2.state));
  });

  it('reads a sibling of its head with no recovery behind it as a fork, keeping its head', async () => {
    const { org, d3, sinces, fetchView } = await siblingAtHead(false);
    const before = fs.readFileSync(join(root, 'endpoint', 'org.json'), 'utf8');
    expect(await org.sync(fetchView)).toEqual({ adopted: 0, rewound: false, refused: 'fork', caughtUp: false });
    expect(sinces).toEqual([3]);
    expect(org.head()).toEqual(d3);
    expect(fs.readFileSync(join(root, 'endpoint', 'org.json'), 'utf8')).toBe(before);
    expect(lines.filter((l) => /refused/.test(l))).toEqual(["endpoint: org state refused: fork (the hub's head at version 3 is not the endpoint's)"]);
  });

  it('reads a sibling as a fork when the transition behind it is not the recovery key’s, and reads nothing again for it', async () => {
    const { org, d3, h3, v1, v2, sinces } = await siblingAtHead(false);
    const stranger = await generateSigningKey();
    const forged = await transition(ORG, 2, [a1], stranger);
    const fetchView = (since: number) => (sinces.push(since), hub([v1, v2, h3], [forged])(since));
    expect(await org.sync(fetchView)).toEqual({ adopted: 0, rewound: false, refused: 'fork', caughtUp: false });
    expect(sinces).toEqual([3]);
    expect(org.head()).toEqual(d3);
  });

  it('keeps the successors a read after its head brought when a genuine recovery behind them authorizes nothing the hub serves', async () => {
    // Two genuine transitions from version 1: the older hands the root to a2, whose line the endpoint holds; the newer
    // names a root nobody used. It passes `verifyRewind` against the head, and nothing the hub serves is signed under it.
    const a2 = await newDevice('a2');
    const unused = await newDevice('unused');
    const t1 = await transition(ORG, 1, [a2], recovery, iso(Date.now() - DAY));
    const t2 = await transition(ORG, 1, [unused], recovery);
    const line = [s1, await successor(s1, [a2], async (s) => {
      s.members[0].devices = [a1.device, a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
    })];
    while (line.length < 6) line.push(await successor(line.at(-1)!, [a2]));
    const state = EndpointState.open(join(root, 'endpoint'), { log: (l) => lines.push(l) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    // A sync reads at most 2 pages, here of one state each.
    const org = new EndpointOrg(state, { log: (l) => lines.push(l), maxPages: 2 });
    for (let at = 2; at <= 5; at++) await org.sync(hub(line.slice(0, at), [t1], 100));
    expect(org.head()).toEqual(line[4]);
    const sinces: number[] = [];
    const serve = hub(line, [t1, t2], 1);
    const fetchView = (since: number) => (sinces.push(since), serve(since));
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 1, rewound: false });
    expect(org.head()).toEqual(line[5]);
    // What the unused transition costs: the recovery's share of the sync's pages (the state after its base, here), never
    // the history up to the head.
    expect(sinces).toEqual([5, 1]);
    sinces.length = 0;
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 0 });
    expect(sinces).toEqual([6, 1]);
  });

  it('reads a recovered line on from its first state up to its head, and adopts it with the states after the head', async () => {
    const { org } = await enrolled();
    await org.sync(hub([s1]));
    // Versions 2 to 4 reach the endpoint straight from an admin; the hub's line goes on from 1 under a recovery.
    const direct = [await successor(s1, [a1], (s) => void s.projects.push({ id: 'direct', name: 'delivered' }))];
    while (direct.length < 3) direct.push(await successor(direct.at(-1)!, [a1]));
    expect(await org.adopt(direct, [])).toMatchObject({ adopted: 3 });
    const t = await transition(ORG, 1, [a1], recovery);
    const recovered = [await successor(s1, [a1], (s) => void s.projects.push({ id: 'hub', name: 'recovered' }))];
    while (recovered.length < 4) recovered.push(await successor(recovered.at(-1)!, [a1]));
    const sinces: number[] = [];
    const serve = hub([s1, ...recovered], [t], 1);
    expect(await org.sync((since) => (sinces.push(since), serve(since)))).toMatchObject({ adopted: 4, rewound: true });
    // The read after the head, the first state (the window holds the base), then the recovered line up to the head's version.
    expect(sinces).toEqual([4, 1, 2, 3]);
    expect(org.head()).toEqual(recovered[3]);
    expect(org.since(0).states).toEqual([s1, ...recovered]);
  });

  it('reads no more pages in one sync than a sync without recoveries may, whatever a hub serves under its head', async () => {
    const line = [s1];
    while (line.length < 5) line.push(await successor(line.at(-1)!, [a1]));
    const state = EndpointState.open(join(root, 'endpoint'), { log: (l) => lines.push(l) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    const org = new EndpointOrg(state, { log: (l) => lines.push(l), maxPages: 4 });
    await org.sync(hub(line.slice(0, 4)));
    expect(org.head()).toEqual(line[3]);
    // Genuine transitions from 1, 2 and 3 to a root nobody used; under the head, the hub answers the genesis, "more" for good.
    const unused = await newDevice('unused');
    const transitions = await Promise.all([1, 2, 3].map((v) => transition(ORG, v, [unused], recovery)));
    let requests = 0;
    const hostile = async (since: number): Promise<OrgStateView> => {
      requests++;
      return since >= 4 ? { head: line[4], transitions, certificates: NO_CERTIFICATES, chain: [line[4]], more: false } : { head: line[4], transitions, certificates: NO_CERTIFICATES, chain: [s1], more: true };
    };
    expect(await org.sync(hostile)).toMatchObject({ adopted: 1 });
    expect(org.head()).toEqual(line[4]);
    expect(requests).toBeLessThanOrEqual(4);
  });

  /** An endpoint at v1, v2 and a delivered d3, reading at most `maxPages` pages a sync, its requests counted. */
  async function heldDirect(maxPages: number) {
    const v2 = await successor(s1, [a1]);
    const state = EndpointState.open(join(root, 'endpoint'), { log: (l) => lines.push(l) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    const org = new EndpointOrg(state, { log: (l) => lines.push(l), maxPages });
    await org.sync(hub([s1, v2]));
    const d3 = await successor(v2, [a1], (s) => void s.projects.push({ id: 'direct', name: 'delivered' }));
    expect(await org.adopt([d3], [])).toMatchObject({ adopted: 1 });
    const sinces: number[] = [];
    const counted = (serve: (since: number) => Promise<OrgStateView>) => (since: number) => (sinces.push(since), serve(since));
    return { org, v2, d3, sinces, counted };
  }

  it('leaves the recovery its share of a sync’s pages however long the hub’s line after the head, and reaches its head', async () => {
    const { org, v2, sinces, counted } = await heldDirect(2);
    const t = await transition(ORG, 2, [a1], recovery);
    const h = [await successor(v2, [a1], (s) => void s.projects.push({ id: 'hub', name: 'recovered' }))];
    while (h.length < 3) h.push(await successor(h.at(-1)!, [a1]));
    const fetchView = counted(hub([s1, v2, ...h], [t], 1));
    expect(await org.sync(fetchView)).toMatchObject({ rewound: true });
    expect(sinces.length).toBeLessThanOrEqual(2);
    sinces.length = 0;
    await org.sync(fetchView);
    expect(sinces.length).toBeLessThanOrEqual(2);
    expect(org.head()).toEqual(h[2]);
    expect(lines.filter((l) => /refused/.test(l))).toEqual([]);
  });

  it('takes a recovery whose first state came in another base’s read, within the sync’s pages', async () => {
    const { org, v2, sinces, counted } = await heldDirect(2);
    const unused = await newDevice('unused');
    const stale = await transition(ORG, 1, [unused], recovery, iso(Date.now() - DAY));
    const t = await transition(ORG, 2, [a1], recovery);
    const h3 = await successor(v2, [a1], (s) => void s.projects.push({ id: 'hub', name: 'recovered' }));
    // Whatever it is asked from, the hub answers its whole line in one page.
    const fetchView = counted(async () => ({ head: h3, transitions: [stale, t], certificates: NO_CERTIFICATES, chain: [s1, v2, h3], more: false }));
    expect(await org.sync(fetchView)).toMatchObject({ adopted: 1, rewound: true });
    expect(sinces.length).toBeLessThanOrEqual(2);
    expect(org.head()).toEqual(h3);
  });

  it('commits a rewind’s window with its head: a fault before the head is written leaves the window it had', async () => {
    const { org } = await enrolled();
    const s2 = await successor(s1, [a1]);
    const forged3 = await successor(s2, [a1]);
    const forged4 = await successor(forged3, [a1]);
    await org.sync(hub([s1, s2, forged3, forged4]));
    const a2 = await newDevice('a2');
    const r = await transition(ORG, 2, [a2], recovery);
    const r3 = await successor(s2, [a2], async (s) => {
      s.members[0].devices = [a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
      s.revoked.push(...(await revokedDevice(A, a1.device)));
    });
    beforeRename.hook = function fault(to) {
      if (!to.endsWith('org.json')) {
        beforeRename.hook = fault;
        return;
      }
      throw new Error('disk fault');
    };
    await expect(org.adopt([r3], [r])).rejects.toThrow('disk fault');
    const restarted = await enrolled();
    expect(restarted.org.head()).toEqual(forged4);
    expect(restarted.org.since(0)).toEqual({ states: [s1, s2, forged3, forged4], transitions: [] });
    expect(await restarted.org.adopt([r3], [r])).toMatchObject({ adopted: 1, rewound: true });
    expect(restarted.org.since(0)).toEqual({ states: [s1, s2, r3], transitions: [r] });
  });

  it('applies a revocation only after it is on disk: a fault before the rename leaves the old head and tells no one', async () => {
    const { org, changes } = await enrolled();
    const B = memberId();
    const b1 = await newDevice('b1');
    const s2 = await successor(s1, [a1], (s) => void s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device] }));
    await org.sync(hub([s1, s2]));
    const s3 = await successor(s2, [a1], async (s) => {
      s.members[1].devices = [];
      s.revoked.push(...(await revokedDevice(B, b1.device)));
    });
    const before = changes.length;
    // The fault hits the rename that would put the new head in place.
    beforeRename.hook = (to) => {
      expect(to.endsWith('org.json')).toBe(true);
      throw new Error('disk fault');
    };
    await expect(org.adopt([s3], [])).rejects.toThrow('disk fault');
    expect(org.head()).toEqual(s2);
    expect(onDisk().head).toEqual(s2);
    expect(changes).toHaveLength(before);
    expect(await org.adopt([s3], [])).toMatchObject({ adopted: 1 });
    expect(changes.at(-1)!.removed).toMatchObject({ devices: [{ member: B, device: 'b1' }] });
  });

  it('stops remote actions while its head is more than 30 days old, until a newer state arrives', async () => {
    let now = Date.now();
    const old = await genesis(ORG, A, a1, recovery, iso(now - 31 * DAY));
    const { org } = await enrolled(a1, () => now);
    await org.sync(hub([old]));
    expect(org.actionsRefusal()).toBe('state-too-old');
    now += 1000;
    await org.sync(hub([old, await successor(old, [a1], () => {}, iso(now))]));
    expect(org.actionsRefusal()).toBeNull();
  });

  it('keeps the states issued in the last 30 days, and its head always', async () => {
    const now = Date.now();
    const v1 = await genesis(ORG, A, a1, recovery, iso(now - 40 * DAY));
    const v2 = await successor(v1, [a1], () => {}, iso(now - 35 * DAY));
    const { org, state } = await enrolled(a1, () => now);
    await org.sync(hub([v1, v2]));
    expect(org.since(0).states).toEqual([v2]);
    const v3 = await successor(v2, [a1], () => {}, iso(now - DAY));
    await org.sync(hub([v1, v2, v3]));
    expect(org.since(0).states).toEqual([v3]);
    expect(state.org?.chain).toEqual([{ state: v3 }]);
  });

  it('adopts concurrent pages one after another, each against the head the one before left', async () => {
    const { org } = await enrolled();
    await org.sync(hub([s1]));
    const s2 = await successor(s1, [a1]);
    const s3 = await successor(s2, [a1]);
    const s4 = await successor(s3, [a1]);
    await Promise.all([org.advance([s2, s3, s4], []), org.advance([s2], [])]);
    expect(org.head()).toEqual(s4);
    expect(org.since(1).states.map((s) => s.state.version)).toEqual([2, 3, 4]);
    expect(onDisk().head).toEqual(s4);
    expect(await stateHash(org.head().state)).toBe(await stateHash(s4.state));
  });

  it('records a retired key as removed only when it leaves as revoked', async () => {
    const { org, changes } = await enrolled();
    const a2 = await newDevice('a2');
    await org.sync(hub([s1]));
    // a2 is new to a member who had devices: a1 endorses it.
    const endorsement = await endorseDevice(ORG, A, a2.device, a1.stepUp.privateKey, a1.stepUp.pub);
    const s2e = await successor(s1, [a1], (s) => void (s.members[0].devices = [a1.device, { ...a2.device, endorsement }]));
    await org.sync(hub([s1, s2e]));
    const s3 = await successor(s2e, [a1], async (s) => {
      s.members[0].devices = [a1.device];
      s.retired.push(...(await retiredDevice(A, a2.device, s.issued)));
    });
    await org.sync(hub([s1, s2e, s3]));
    expect(changes.at(-1)!.removed).toEqual({ members: [], devices: [{ member: A, device: 'a2' }], keys: [] });
  });
});

// The hosted store's H2, M1: a sync says whether it caught up with the head the hub served, read after the head
describe('whether a sync caught up', () => {
  it('caught up when it reached the head the hub served and holds it, also when that head is the one it held', async () => {
    const s2 = await successor(s1, [a1]);
    const { org } = await enrolled();
    expect(await org.sync(hub([s1, s2], [], 1))).toMatchObject({ adopted: 2, caughtUp: true });
    expect(await org.sync(hub([s1, s2]))).toMatchObject({ adopted: 0, caughtUp: true });
  });

  it('not caught up from a view that is an empty object, or one out of shape', async () => {
    const { org } = await enrolled();
    await org.sync(hub([s1]));
    expect(await org.sync(async () => ({}) as OrgStateView)).toMatchObject({ caughtUp: false });
    expect(await org.sync(async () => ({ head: s1, transitions: 'none', certificates: NO_CERTIFICATES, chain: [] }) as unknown as OrgStateView)).toMatchObject({ caughtUp: false });
    // a bare head, with no chain and no `more`: the hub's `?since` answer always carries both, so this one read nothing
    expect(await org.sync(async () => ({ head: s1, transitions: [], certificates: NO_CERTIFICATES }) as OrgStateView)).toMatchObject({ caughtUp: false });
    expect(org.head()).toEqual(s1);
  });

  it('not caught up when its pages ran out short of the head, the removal on a later page', async () => {
    const line = [s1];
    while (line.length < 4) line.push(await successor(line.at(-1)!, [a1]));
    const state = EndpointState.open(join(root, 'endpoint'), { log: (l) => lines.push(l) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    const org = new EndpointOrg(state, { log: (l) => lines.push(l), maxPages: 1 });
    expect(await org.sync(hub(line, [], 1))).toMatchObject({ adopted: 1, caughtUp: false });
    expect(await org.sync(hub(line, [], 3))).toMatchObject({ caughtUp: true });
    expect(org.head()).toEqual(line[3]);
  });

  it('not caught up when a page named a head the read then went back from', async () => {
    const s2 = await successor(s1, [a1]);
    const s3 = await successor(s2, [a1]);
    const { org } = await enrolled();
    await org.sync(hub([s1]));
    // the first page says the head is v3 and more follows, but brings only v2; the last says the head is v2
    let pages = 0;
    const backwards = async (): Promise<OrgStateView> => {
      pages++;
      return pages === 1 ? { head: s3, transitions: [], certificates: NO_CERTIFICATES, chain: [s2], more: true } : { head: s2, transitions: [], certificates: NO_CERTIFICATES, chain: [], more: false };
    };
    expect(await org.sync(backwards)).toMatchObject({ caughtUp: false });
    expect(org.head()).toEqual(s2);
  });

  it('not caught up from a hub whose head is older than the one it holds, nor from a fork', async () => {
    const s2 = await successor(s1, [a1]);
    const { org } = await enrolled();
    await org.sync(hub([s1, s2]));
    expect(await org.sync(hub([s1]))).toMatchObject({ caughtUp: false });
    const fork = await successor(s1, [a1], (s) => void s.projects.push({ id: 'p9', name: 'other' }));
    expect(await org.sync(hub([s1, fork]))).toMatchObject({ refused: 'fork', caughtUp: false });
  });
});
