// RW11 H3: the change from the key in force to an attempt's, stopped at every write it makes. Whatever was on disk then, the
// next start leaves the machine with one identity, whole: the one before, or the attempt's; and never a second key on disk.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSigningKey, keyId, NO_CERTIFICATES, type Grant, type SignedOrgState, type SigningKey, signRecord, SIGNING_DOMAINS } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { HeldAttempt, listsAttempt, lookEvery } from '../../src/endpoint/attempt';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState, type AttemptFile, type OrgFile } from '../../src/endpoint/state/store';
import { genesis, iso, memberId, newDevice, successor } from './org-fixtures';

const HUB = 'http://127.0.0.1:1';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'attempt-change-'));
  fs.chmodSync(dir, 0o700);
  dirs.push(dir);
  return dir;
};
const jwkOf = async (key: SigningKey) => (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey;

/** The endpoint's part around the attempt, on `dir`: no hub by default. */
async function machineOn(dir: string, fetch: typeof globalThis.fetch = () => Promise.reject(new Error('no hub here')), now = Date.now) {
  const state = EndpointState.open(dir);
  const org = new EndpointOrg(state, { log: () => {} });
  const switched: string[] = [];
  const interrupted: string[] = [];
  const resumed: string[] = [];
  const attempt = new HeldAttempt({
    state,
    org,
    deps: { fetch, sleep: async () => {}, now },
    log: () => {},
    hold: () => () => {},
    switched: (key, _head, again) => {
      switched.push(key.pub);
      if (again) resumed.push(key.pub);
    },
    recordsMoved: () => {},
    interrupted: () => void interrupted.push('interrupted'),
  });
  org.onAdopted((change) => attempt.adopted(change.head));
  await attempt.restore();
  return { state, org, attempt, switched, interrupted, resumed };
}

/** A machine in force (`same`: in the org the attempt is of, with a grant; `other`: in another; `none`: not enrolled), an attempt beside it, and the state that lists it. */
async function scene(kind: 'same' | 'other' | 'none') {
  const dir = scratch();
  const [admin, a1, recovery, oldKey, newKey] = [memberId(), await newDevice('a1'), await generateSigningKey(), await generateSigningKey(true), await generateSigningKey(true)];
  const ref = 'r'.repeat(22);
  const enter = (pub: string) => (s: { machines: unknown[]; machineNames: unknown[] }) => {
    s.machines = [{ name: 'studio', ref, pub, owners: [admin] }];
    s.machineNames = [{ name: 'studio', ref }];
  };
  const first = await genesis('acme', admin, a1, recovery);
  const before = kind === 'same' ? await successor(first, [a1], enter(oldKey.pub)) : first;
  const listed = await successor(before, [a1], async (s) => {
    enter(newKey.pub)(s);
    if (kind === 'same') s.retired.push({ keyId: await keyId(oldKey.pub), pub: oldKey.pub, notAfter: iso(Date.now() + 90_000_000), holder: { machine: ref } });
  });
  const pins = { roots: first.state.root.keys, recoveryPub: recovery.pub };
  const empty = (org: string, pinned: typeof pins): OrgFile => ({ version: 1, org, pinned, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  const state = EndpointState.open(dir);
  const [oldId, newId] = [await keyId(oldKey.pub), await keyId(newKey.pub)];
  if (kind !== 'none') {
    const org = kind === 'same' ? 'acme' : 'elsewhere';
    const grant: Grant = { org, machine: ref as Grant['machine'], machineKey: oldId, member: memberId(), rights: ['shell'], version: 1, issued: iso(Date.now()) };
    state.setMachineKey({ version: 1, keyId: oldId, jwk: await jwkOf(oldKey), created: iso(Date.now()) });
    state.setLedger({ version: 1, heldKeys: [oldId], grants: { [grant.member]: await signRecord(SIGNING_DOMAINS.grant, grant, a1.stepUp.privateKey, a1.stepUp.pub) }, highWater: { [grant.member]: 1 } });
    state.setEnrollment({ version: 1, state: 'org-listed', name: 'studio', ref, org, hub: HUB, enrollment: 'before', credentials: { clientId: 'old', clientSecret: 'old' }, at: iso(Date.now()) });
    if (kind === 'same') {
      state.setOrg(empty('acme', pins));
      await new EndpointOrg(state, { log: () => {} }).adopt([first, before], []);
    } else {
      const theirs = await generateSigningKey();
      const other = await genesis('elsewhere', memberId(), a1, theirs);
      state.setOrg(empty('elsewhere', { roots: other.state.root.keys, recoveryPub: theirs.pub }));
      await new EndpointOrg(state, { log: () => {} }).adopt([other], []);
    }
    state.claimRecords({ org, hub: HUB, recoveryPub: (state.org as OrgFile).pinned.recoveryPub }, Date.now());
  }
  const file: AttemptFile = {
    version: 1,
    id: 'attempt',
    name: 'studio',
    ref,
    org: 'acme',
    hub: HUB,
    credentials: { clientId: 'new', clientSecret: 'new' },
    pins,
    machineKey: { keyId: newId, jwk: await jwkOf(newKey), created: iso(Date.now()) },
    mac: 'mac',
    code: 'a'.repeat(64),
    at: iso(Date.now()),
    posted: iso(Date.now()),
    ...(kind === 'same' ? {} : { chain: empty('acme', pins) }),
  };
  state.setAttempt(file);
  return { dir, admin: a1, listed, chain: [first, ...(kind === 'same' ? [before] : [])], oldId, newId, newKey, file };
}

/** The private keys the directory's own files hold. */
const keysOnDisk = (dir: string) =>
  ['machine-key.json', 'attempt.json'].filter((name) => fs.existsSync(join(dir, name))).map((name) => {
    const value = JSON.parse(fs.readFileSync(join(dir, name), 'utf8')) as { keyId?: string; machineKey?: { keyId: string } };
    return value.keyId ?? value.machineKey?.keyId;
  });

const WRITES = ['setOrg', 'setAttempt', 'claimRecords', 'setMachineKey', 'setLedger', 'setEnrollment', 'joinOwner', 'removeAttempt'] as const;

describe.each(['same', 'other', 'none'] as const)('the change, with %s in force before', (kind) => {
  /** Runs the change on a fresh scene, stopped before or after its `n`th write; null when it made fewer. */
  async function stoppedAt(n: number, after: boolean) {
    const s = await scene(kind);
    const machine = await machineOn(s.dir);
    let writes = 0;
    class Stopped extends Error {}
    for (const name of WRITES) {
      const real = (machine.state[name] as (...args: unknown[]) => unknown).bind(machine.state);
      Object.defineProperty(machine.state, name, {
        value: (...args: unknown[]) => {
          if (writes >= n && n > 0) throw new Stopped(); // the process is gone: nothing is written after it
          writes++;
          if (writes === n && !after) throw new Stopped();
          const result = real(...args);
          if (writes === n) throw new Stopped();
          return result;
        },
      });
    }
    if (kind === 'same') await machine.org.adopt([s.listed], []).catch(() => {});
    else await adoptAside(machine, s).catch(() => {});
    return n > 0 && writes < n ? null : { ...s, writes };
  }
  /** What `#read` does with a page the hub served, for the chain kept in the attempt's file. */
  async function adoptAside(machine: Awaited<ReturnType<typeof machineOn>>, s: Awaited<ReturnType<typeof scene>>) {
    const page = { head: s.listed, chain: [...s.chain, s.listed], transitions: [], certificates: NO_CERTIFICATES, more: false };
    const fetch: typeof globalThis.fetch = async (url) => (String(url).includes('/org/state') ? Response.json(page) : Response.json({ state: 'listed' }));
    const attempt = new HeldAttempt({ state: machine.state, org: machine.org, deps: { fetch, sleep: async () => {}, now: Date.now }, log: () => {}, hold: () => () => {}, switched: () => {}, recordsMoved: () => {}, interrupted: () => {} });
    await attempt.restore();
    await attempt.look();
    attempt.stop();
  }

  it('leaves one identity, whole, wherever it stops', { timeout: 60_000 }, async () => {
    let stops = 0;
    for (const after of [false, true]) {
      for (let n = 1; ; n++) {
        const s = await stoppedAt(n, after);
        if (s === null) break;
        stops++;
        const { state, attempt } = await machineOn(s.dir);
        attempt.stop();
        const where = `${after ? 'after' : 'before'} write ${n}`;
        expect(state.refusing, where).toBeNull();
        expect(state.stale, where).toBe(false);
        if (state.attempt === null) {
          expect(state.enrollment, where).toMatchObject({ enrollment: 'attempt', state: 'org-listed', credentials: { clientId: 'new' } });
          expect(state.machineKey?.keyId, where).toBe(s.newId);
          expect(state.org?.head?.state.version, where).toBe(s.listed.state.version);
          expect(state.ledger?.heldKeys.at(-1), where).toBe(s.newId);
          expect(Object.keys(state.ledger?.grants ?? {}), where).toHaveLength(kind === 'same' ? 1 : 0);
          expect(keysOnDisk(s.dir), where).toEqual([s.newId]);
        } else {
          // Not begun: the machine is as it was, and the attempt waits.
          expect(state.attempt.taken, where).toBeUndefined();
          expect(state.enrollment?.enrollment ?? null, where).toBe(kind === 'none' ? null : 'before');
          expect(state.machineKey?.keyId ?? null, where).toBe(kind === 'none' ? null : s.oldId);
          expect(Object.keys(state.ledger?.grants ?? {}), where).toHaveLength(kind === 'none' ? 0 : 1);
        }
      }
    }
    expect(stops).toBeGreaterThan(10);
  });
});

describe('an attempt', () => {
  it('is taken in the step that adopts the state listing it, and by no other state', async () => {
    const s = await scene('same');
    const machine = await machineOn(s.dir);
    expect(listsAttempt(s.chain[1].state, s.file, s.newKey.pub)).toBe(false);
    let atAdoption: string | undefined;
    machine.org.onAdopted(() => (atAdoption = machine.state.machineKey?.keyId));
    const setOrg = machine.state.setOrg.bind(machine.state);
    let next: string | undefined;
    machine.state.setOrg = (...args) => (queueMicrotask(() => (next = machine.state.machineKey?.keyId)), setOrg(...args));
    await machine.org.adopt([s.listed], []);
    expect(atAdoption).toBe(s.newId);
    expect(next, 'nothing runs between the state held and the key taken').toBe(s.newId);
    expect(machine.switched).toEqual([s.newKey.pub]);
    expect(machine.state.attempt).toBeNull();
  });

  describe('what the states read for it said of the machine’s owners goes with it', () => {
    const LATER = 40 * 86_400_000; // the states before the last are pruned from what is kept
    /** `s`, and its org's states after `from`: the machine somebody else's (`shared`) or one person's, then that person's, then with the attempt's key. */
    async function owned(s: Awaited<ReturnType<typeof scene>>, from: SignedOrgState, shared: boolean, oldKey?: string) {
      const [owner, other] = [from.state.members[0]!.id, memberId()];
      const [theirs, key] = [await newDevice('b'), oldKey ?? (await generateSigningKey()).pub];
      const at = { name: 'studio', ref: s.file.ref };
      const listing = (owners: string[], pub: string) => (state: { machines: unknown[]; machineNames: unknown[] }) => {
        state.machines = [{ ...at, pub, owners }];
        state.machineNames = [at];
      };
      const two = await successor(from, [s.admin], (state) => {
        state.members.push({ id: other, email: 'b@example.com', role: 'member', devices: [theirs.device] });
        listing([shared ? other : owner], key)(state);
      });
      const three = await successor(two, [s.admin], listing([owner], key));
      const four = await successor(three, [s.admin], async (state) => {
        listing([owner], s.newKey.pub)(state);
        state.retired.push({ keyId: await keyId(key), pub: key, notAfter: iso(Date.now() + 90_000_000), holder: { machine: at.ref } });
      });
      return { owner, two, three, four };
    }
    async function aside(shared: boolean) {
      const s = await scene('none');
      const { owner, two, three, four } = await owned(s, s.chain[0]!, shared);
      const pages = [[s.chain[0]!, two, three]];
      const fetch: typeof globalThis.fetch = async (url) => {
        if (!String(url).includes('/org/state')) return Response.json({ state: 'listed' });
        const chain = pages.shift() ?? [];
        return Response.json({ head: chain.at(-1), chain, transitions: [], certificates: NO_CERTIFICATES, more: false });
      };
      const state = EndpointState.open(s.dir);
      const org = new EndpointOrg(state, { log: () => {} });
      const attempt = new HeldAttempt({ state, org, deps: { fetch, sleep: async () => {}, now: () => Date.now() + LATER }, log: () => {}, hold: () => () => {}, switched: () => {}, recordsMoved: () => {}, interrupted: () => {} });
      await attempt.restore();
      expect(await attempt.look()).toBe('open');
      expect([state.attempt?.chain?.head?.state.version, state.attempt?.chain?.chain.length], 'the states before are kept no more').toEqual([3, 1]);
      expect(state.ownerNote, 'the machine is not of that org yet').toBeNull();
      pages.push([four]);
      return { s, state, attempt, owner };
    }

    it.each([['somebody else’s before', true], ['one person’s always', false]] as const)('from a chain of its own: %s', async (_what, shared) => {
      const { s, state, attempt, owner } = await aside(shared);
      expect(await attempt.look()).toBe('taken');
      attempt.stop();
      for (const read of [state, EndpointState.open(s.dir)]) expect(read.ownerNote).toEqual(shared ? 'shared' : { org: 'acme', owner });
    });

    it('through an unenrollment, where the change was begun and could not be written', async () => {
      const { s, state, attempt } = await aside(true);
      const real = state.setMachineKey.bind(state);
      state.setMachineKey = () => { throw new Error('no space left on device'); };
      await attempt.look();
      attempt.stop();
      expect(state.attempt?.taken).toBeDefined();
      state.setMachineKey = real;
      await state.unenroll(Date.now());
      for (const read of [state, EndpointState.open(s.dir)]) expect(read.ownerNote).toBe('shared');
    });

    it.each([['before the change', false], ['between its mark and a write that failed', true]] as const)('read into the org file the machine still has, with no enrollment in force to judge it by: %s', async (_what, late) => {
      const s = await scene('same');
      fs.rmSync(join(s.dir, 'machine-key.json')); // moved aside with its ledger at the next start; the org file stays
      const state = EndpointState.open(s.dir);
      expect([state.enrollment, state.org?.head?.state.version]).toEqual([null, 2]);
      const { owner, two, three, four } = await owned(s, s.chain[1]!, !late, s.chain[1]!.state.machines[0]!.pub);
      expect(state.ownerNote).toEqual({ org: 'acme', owner });
      const org = new EndpointOrg(state, { log: () => {}, now: () => Date.now() + LATER });
      await org.adopt([two, three], []);
      expect(state.org?.chain).toHaveLength(1);
      expect(state.ownerNote, 'an attempt that ends says nothing of the machine').toEqual({ org: 'acme', owner });
      const attempt = new HeldAttempt({ state, org, deps: { fetch: () => Promise.reject(new Error('no hub here')), sleep: async () => {}, now: Date.now }, log: () => {}, hold: () => () => {}, switched: () => {}, recordsMoved: () => {}, interrupted: () => {} });
      org.onAdopted((change) => attempt.adopted(change.head));
      await attempt.restore();
      const real = state.setMachineKey.bind(state);
      if (late) state.setMachineKey = () => { throw new Error('no space left on device'); };
      await org.adopt([four], []);
      if (late) {
        expect([state.attempt?.taken === undefined, state.enrollment]).toEqual([false, null]);
        const listed = (owners: string[]) => (next: SignedOrgState['state']) => void (next.machines[0]!.owners = owners as never);
        const five = await successor(four, [s.admin], listed([owner, four.state.members[1]!.id]));
        await org.adopt([five, await successor(five, [s.admin], listed([owner]))], []);
        state.setMachineKey = real;
        await attempt.look();
      }
      attempt.stop();
      expect(state.enrollment?.enrollment).toBe('attempt');
      for (const read of [state, EndpointState.open(s.dir)]) expect(read.ownerNote).toBe('shared');
    });
  });

  it('past its time a refusal ends it only once a hub that knows attempts answers', async () => {
    const s = await scene('none');
    const state = EndpointState.open(s.dir);
    let now = Date.now();
    let answer: () => Promise<Response> = () => Promise.reject(new Error('unreachable'));
    let probe: (() => Promise<Response>) | undefined;
    const fetch: typeof globalThis.fetch = (url) => String(url).endsWith('/machine/enroll') && probe ? probe() : answer();
    const org = new EndpointOrg(state, { log: () => {} });
    const attempt = new HeldAttempt({ state, org, deps: { fetch, sleep: async () => {}, now: () => now }, log: () => {}, hold: () => () => {}, switched: () => {}, recordsMoved: () => {}, interrupted: () => {} });
    await attempt.restore();
    now += 40 * 86_400_000;
    expect(await attempt.look()).toBe('unknown');
    answer = async () => new Response(null, { status: 503 });
    expect(await attempt.look()).toBe('unknown');
    now -= 40 * 86_400_000;
    answer = async () => Response.json({ error: 'not-enrolled' }, { status: 403 });
    expect(await attempt.look()).toBe('unknown'); // in its time: a hub rolled back refuses it too
    now += 26 * 3_600_000;
    expect(await attempt.look()).toBe('unknown'); // the older hub still serves, and can have taken the signed approval
    for (const status of [404, 405, 302, 200]) {
      probe = async () => new Response('sign in', { status });
      expect(await attempt.giveUp()).toBe('unknown');
      expect(keysOnDisk(s.dir)).toEqual([s.newId]);
    }
    answer = async () => Response.json({ error: 'not-found' }, { status: 404 });
    expect(await attempt.giveUp()).toBe('unknown');
    probe = async () => Response.json({ features: ['attempts'] });
    expect(await attempt.look()).toBe('unknown'); // a missing route is not a refused credential
    answer = async () => new Response('<title>Unauthorized · Cloudflare Access</title>', { status: 401 });
    expect(await attempt.look()).toBe('ended');
    expect(fs.existsSync(join(s.dir, 'attempt.json'))).toBe(false);
    attempt.stop();
  });

  it('keeps the key through an Access signing-key refresh, and takes the listing afterwards', async () => {
    const s = await scene('none');
    let verified = false;
    const { attempt } = await machineOn(s.dir, async (url) => {
      if (String(url).endsWith('/machine/enroll')) return Response.json({ features: ['attempts'] });
      if (!verified) return Response.json({ error: 'unknown-key' }, { status: 403 });
      return String(url).includes('/org/state')
        ? Response.json({ head: s.listed, chain: [...s.chain, s.listed], transitions: [], certificates: NO_CERTIFICATES, more: false })
        : Response.json({ state: 'listed' });
    }, () => Date.now() + 26 * 3_600_000);
    expect(await attempt.look()).toBe('unknown');
    verified = true;
    expect(await attempt.look()).toBe('taken');
    expect(keysOnDisk(s.dir)).toEqual([s.newId]);
    attempt.stop();
  });

  it('a listing taken concurrently with the final refusal still wins over the next code', async () => {
    const s = await scene('same');
    let probed = false;
    const { attempt, org } = await machineOn(s.dir, async (url): Promise<Response> => {
      if (String(url).endsWith('/machine/enroll')) {
        probed = true;
        return Response.json({ features: ['attempts'] });
      }
      if (probed && String(url).includes('/attempts/')) await org.adopt([s.listed], []);
      return Response.json({ error: 'not-enrolled' }, { status: 403 });
    }, () => Date.now() + 26 * 3_600_000);
    expect(await attempt.giveUp()).toBe('taken');
    expect(keysOnDisk(s.dir)).toEqual([s.newId]);
    attempt.stop();
  });

  it('a write of the change that fails under a running machine: nothing speaks for it until a later look has finished the change', async () => {
    for (const name of ['setMachineKey', 'setLedger', 'setEnrollment', 'removeAttempt', 'setAttempt'] as const) {
      const s = await scene('same');
      const machine = await machineOn(s.dir);
      const real = (machine.state[name] as (...args: unknown[]) => unknown).bind(machine.state);
      let full = true;
      Object.defineProperty(machine.state, name, {
        value: (...args: unknown[]) => {
          if (full) throw new Error('no space left on device');
          return real(...args);
        },
      });
      await machine.org.adopt([s.listed], []);
      expect([machine.interrupted, machine.switched], name).toEqual([['interrupted'], []]);
      expect(await machine.attempt.look(), name).toBe('unknown');
      expect(await machine.attempt.giveUp(), name).toBe('unknown'); // past taking back
      full = false;
      expect(await machine.attempt.look(), name).toBe('taken');
      machine.attempt.stop();
      expect([machine.interrupted, machine.switched], name).toEqual([['interrupted'], [s.newKey.pub]]);
      expect(machine.resumed, name).toEqual([s.newKey.pub]); // what follows from the head is done again
      expect(machine.state.enrollment, name).toMatchObject({ enrollment: 'attempt' });
      expect(Object.keys(machine.state.ledger!.grants), name).toHaveLength(1);
      expect(keysOnDisk(s.dir), name).toEqual([s.newId]);
    }
  });

  it.each(['setAttempt', 'setLedger'] as const)('a change begun outlives a hub that refuses the attempt past its time: %s fails', async (name) => {
    const s = await scene('none');
    const state = EndpointState.open(s.dir);
    const chain = [...s.chain, s.listed];
    const fetch: typeof globalThis.fetch = async (url) =>
      String(url).includes('/org/state')
        ? Response.json({ head: s.listed, chain, transitions: [], certificates: NO_CERTIFICATES, more: false })
        : Response.json({ error: 'not-found' }, { status: 404 });
    const org = new EndpointOrg(state, { log: () => {} });
    const attempt = new HeldAttempt({ state, org, deps: { fetch, sleep: async () => {}, now: () => Date.now() + 26 * 3_600_000 }, log: () => {}, hold: () => () => {}, switched: () => {}, recordsMoved: () => {}, interrupted: () => {} });
    await attempt.restore();
    const real = (state[name] as (...args: unknown[]) => unknown).bind(state);
    let full = true;
    Object.defineProperty(state, name, {
      value: (...args: unknown[]) => {
        // the chain read is kept; the change that follows from it is what the disk has no room for
        if (full && (name === 'setLedger' || (args[0] as { taken?: unknown }).taken !== undefined)) throw new Error('no space left on device');
        return real(...args);
      },
    });
    expect(await attempt.look()).toBe('unknown');
    expect(await attempt.look()).toBe('unknown');
    expect(await attempt.giveUp()).toBe('unknown');
    expect(fs.existsSync(join(s.dir, 'attempt.json'))).toBe(true);
    full = false;
    expect(await attempt.look()).toBe('taken');
    attempt.stop();
    expect(state.enrollment).toMatchObject({ enrollment: 'attempt' });
    expect([state.machineKey?.keyId, state.ledger?.heldKeys]).toEqual([s.newId, [s.newId]]);
  });

  it('is looked at often at first, and seldom later', () => {
    expect([0, 11, 61].map((m) => lookEvery(m * 60_000))).toEqual([3000, 60_000, 600_000]);
  });
});
