// RW11 H3, "Removal", the host (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md): the org removed the
// machine where a state it verified lists its ref no more after one that did. The grants on it end in the step that
// adopts it, wherever in what is adopted that stands; the machine counts as not enrolled, and keeps its key; nothing else
// ends a grant.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { keyId, publicOf, signRecord, SIGNING_DOMAINS, type Grant, type OrgState, type Signed, type SignedOrgState } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { endGrantsOfRemoved } from '../../src/endpoint/grants';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState, type AttemptFile, type EnrollmentFile } from '../../src/endpoint/state/store';
import { iso, newDevice, revokedDevice, successor, transition } from './org-fixtures';
import { makeOrg, ORG, startEndpoint, stopAll, type Fixture, type Org } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

/** What the app signs for a removal (`machine.drop`): out of the machines, its key retired. */
const removes = (ref: string) => async (s: OrgState) => {
  const gone = s.machines.find((m) => m.ref === ref)!;
  s.machines = s.machines.filter((m) => m !== gone);
  s.retired.push({ keyId: await keyId(gone.pub), pub: gone.pub, notAfter: s.issued, holder: { machine: ref } });
};
const lists = (s: OrgState, ref: string, pub: string, name = 'mini'): void => {
  s.machines.push({ name, ref, pub, owners: [org.A] });
  if (!s.machineNames.some((n) => n.ref === ref)) s.machineNames.push({ name, ref });
};
const parts = (f: Fixture) => f.endpoint.parts!;
const adopt = async (f: Fixture, states: SignedOrgState[]) => {
  expect(await parts(f).org.adopt(states, [])).toMatchObject({ adopted: states.length });
  f.chain.push(...states);
};
async function grant(f: Fixture, member: string, version = 1): Promise<Signed<Grant>> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights: ['spawn', 'shell'], version, issued: iso(Date.now()) };
  const signed = await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub);
  const out = await f.endpoint.cli('grant', ['-'], JSON.stringify(signed));
  expect(out.code, out.out).toBe(0);
  return signed;
}
const onDisk = (dir: string, name: string) => (fs.existsSync(join(dir, name)) ? (JSON.parse(fs.readFileSync(join(dir, name), 'utf8')) as Record<string, unknown>) : null);
const dirOf = (f: Fixture) => f.services.machine.stateDir;

describe('a state that lists the machine no more', () => {
  it('ends every grant on it, keeps what refuses an old one’s return, and leaves it not enrolled with its key', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B, 4);
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], removes(f.ref))]);
    expect(parts(f).state.ledger).toMatchObject({ grants: {}, highWater: { [org.B]: 4 } });
    expect(onDisk(dirOf(f), 'grants.json')).toMatchObject({ grants: {} });
    expect(f.endpoint.status().enrollment).toBe('none');
    expect(f.endpoint.enrollment()).toBeNull();
    expect(JSON.parse((await f.endpoint.cli('keys', ['--json'])).out)).toMatchObject({ enrollment: 'none' });
    expect(onDisk(dirOf(f), 'machine-key.json')).toMatchObject({ keyId: await keyId(f.key.pub) });
  });

  it('counts where a later one in the same read lists it again: the grants end, and it goes on enrolled', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const without = await successor(f.chain.at(-1)!, [org.a1], removes(f.ref));
    const key = (await newDevice('key')).stepUp.pub;
    const again = await successor(without, [org.a1], (s) => lists(s, f.ref, key));
    await adopt(f, [without, again]);
    expect(parts(f).state.ledger).toMatchObject({ grants: {}, highWater: { [org.B]: 1 } });
    expect(parts(f).state.removed).toBeNull(); // the head lists it: not a removed machine, one whose key is another's now
  });

  it('read under an enrollment made since: the grants end, and that one waits to be listed as any does', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const { state } = parts(f);
    const jwk = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey);
    state.setMachineKey({ ...state.machineKey!, jwk: { ...state.machineKey!.jwk, x: jwk.x!, y: jwk.y!, d: jwk.d! } }); // as an app without attempts enrolls it again
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], removes(f.ref))]);
    expect([state.ledger!.grants, state.removed]).toEqual([{}, null]);
  });

  it('its attempt listed and dropped in one read: that is this machine too, though it never changed over', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const { state } = parts(f);
    const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', privateKey);
    const key = { ...state.machineKey!, jwk: { ...state.machineKey!.jwk, x: jwk.x!, y: jwk.y!, d: jwk.d! } };
    vi.spyOn(state, 'attempt', 'get').mockReturnValue({ machineKey: key } as unknown as AttemptFile);
    const listed = await successor(f.chain.at(-1)!, [org.a1], async (s) => {
      await removes(f.ref)(s);
      lists(s, f.ref, publicOf(key.jwk));
    });
    const dropped = await successor(listed, [org.a1], removes(f.ref));
    expect(endGrantsOfRemoved(state, f.chain.at(-1)!, [listed, dropped])).toBe(true);
    expect([state.ledger!.grants, onDisk(dirOf(f), 'removed.json')]).toMatchObject([{}, { at: dropped.state.version, told: false }]);
  });

  it('is said to the hub once it is on the disk, and again after the next read where the hub didn’t hear it', async () => {
    const f = await startEndpoint(org, started);
    const without = await successor(f.chain.at(-1)!, [org.a1], removes(f.ref));
    const said: unknown[] = [];
    let away = true;
    const hub = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method !== 'DELETE') return Response.json({ head: without, transitions: [], certificates: { certs: [], retirements: [] }, chain: [without] });
      said.push([new URL(String(input)).pathname, onDisk(dirOf(f), 'grants.json')?.grants]);
      if (away) throw new TypeError('no route');
      return Response.json({ departed: without.state.version });
    });
    try {
      await f.endpoint.syncNow();
      await vi.waitFor(() => expect(said).toHaveLength(1));
      expect(parts(f).state.removed).toMatchObject({ told: false });
      away = false;
      await f.endpoint.syncNow();
      await vi.waitFor(() => expect(parts(f).state.removed).toMatchObject({ told: true }));
      await f.endpoint.syncNow();
      expect(said).toEqual([['/machine/enrollment/departure', {}], ['/machine/enrollment/departure', {}]]);
    } finally {
      hub.mockRestore();
    }
  });

  it('is read again from the disk, and names the enrollment it ended alone', async () => {
    const f = await startEndpoint(org, started);
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], removes(f.ref))]);
    const state = EndpointState.open(dirOf(f));
    expect(state.removed).toMatchObject({ enrollment: 'e'.repeat(32), at: 3 });
    state.setEnrollment({ ...(state.enrollment as EnrollmentFile), enrollment: 'f'.repeat(32) });
    expect(EndpointState.open(dirOf(f)).removed).toBeNull();
  });

  it('is on disk with its grants gone before the state is, whichever write is the last one made', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const next = await successor(f.chain.at(-1)!, [org.a1], removes(f.ref));
    for (const last of ['removed.json', 'grants.json', 'org.json']) {
      const dir = fs.mkdtempSync(join(f.services.machine.stateDir, '..', 'cut-'));
      fs.chmodSync(dir, 0o700);
      for (const name of ['machine-key.json', 'grants.json', 'enrollment.json', 'org.json']) fs.copyFileSync(join(dirOf(f), name), join(dir, name));
      const cut = EndpointState.open(dir);
      const stop = (name: string) => {
        if (name === last) throw new Error('killed');
      };
      const [setRemoved, setLedger, setOrg] = [cut.setRemoved.bind(cut), cut.setLedger.bind(cut), cut.setOrg.bind(cut)];
      cut.setRemoved = (v) => (setRemoved(v), stop('removed.json'));
      cut.setLedger = (v) => (setLedger(v), stop('grants.json'));
      cut.setOrg = (v) => (setOrg(v), stop('org.json'));
      const view = (s: EndpointState) => new EndpointOrg(s, { log: () => {}, adopting: (previous, adopted) => void endGrantsOfRemoved(s, previous, adopted) });
      await expect(view(cut).adopt([next], [])).rejects.toThrow('killed');
      const after = EndpointState.open(dir);
      if (after.org!.head!.state.version === 3) expect(after.ledger!.grants, last).toEqual({});
      await view(after).adopt([next], []);
      const done = EndpointState.open(dir);
      expect([done.ledger!.grants, done.removed?.at], last).toEqual([{}, 3]);
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('ends a grant given while the state that removes it was being read too', async () => {
    const f = await startEndpoint(org, started);
    const signed = await grant(f, org.B);
    const { state } = parts(f);
    const given = state.ledger!;
    state.setLedger({ ...given, grants: {} });
    const real = state.adoptOrg.bind(state);
    state.adoptOrg = (...args) => {
      const written = real(...args);
      state.setLedger(given); // after the adoption began, before it is written
      return written;
    };
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], removes(f.ref))]);
    expect(given.grants[org.B]).toMatchObject(signed);
    expect(state.ledger!.grants).toEqual({});
  });

  it('a recovery that says it was forged: the machine speaks again, without the others’ rights', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const base = f.chain.at(-1)!;
    await adopt(f, [await successor(base, [org.a1], removes(f.ref))]);
    expect(f.endpoint.status().enrollment).toBe('none');
    const a2 = await newDevice('a2');
    const recovered = await successor(base, [a2], async (s) => {
      s.members[0].devices = [a2.device];
      s.root.keys = [await keyId(a2.stepUp.pub)];
      s.revoked.push(...(await revokedDevice(org.A, org.a1.device)));
    });
    expect(await parts(f).org.adopt([recovered], [await transition(ORG, base.state.version, [a2], org.recovery)])).toMatchObject({ adopted: 1, rewound: true });
    expect(f.endpoint.status().enrollment).toBe('hub-confirmed'); // its enrollment again: listed once it reads the org's state next
    expect(parts(f).state.removed).toBeNull();
    expect(parts(f).state.ledger!.grants).toEqual({});
  });
});

describe('ends no grant', () => {
  it('another machine’s removal, its own new key, and an older state', async () => {
    const other = '9'.repeat(32);
    const [key, own] = [(await newDevice('key')).stepUp.pub, (await newDevice('own')).stepUp.pub];
    const f = await startEndpoint(org, started);
    const kept = await grant(f, org.B);
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], (s) => lists(s, other, key, 'other'))]);
    await adopt(f, [await successor(f.chain.at(-1)!, [org.a1], removes(other))]);
    await parts(f).org.adopt([f.chain[0]], []); // from before it was ever listed
    const rekeyed = await successor(f.chain.at(-1)!, [org.a1], async (s) => {
      s.retired.push({ keyId: await keyId(f.key.pub), pub: f.key.pub, notAfter: s.issued, holder: { machine: f.ref } });
      s.machines[0].pub = own;
    });
    await adopt(f, [rekeyed]);
    expect(parts(f).state.ledger!.grants).toEqual({ [org.B]: kept });
    expect(parts(f).state.removed).toBeNull();
  });

  it('a first chain that ends without it, and a certified machine, which no state lists', async () => {
    const f = await startEndpoint(org, started);
    await grant(f, org.B);
    const { state } = parts(f);
    const [first, listed] = f.chain;
    const without = await successor(listed, [org.a1], removes(f.ref));
    expect(endGrantsOfRemoved(state, null, [first])).toBe(false);
    expect(endGrantsOfRemoved(state, first, [first])).toBe(false);
    const certified = { enrolled: true, enrollment: { ...(state.enrollment as EnrollmentFile), cert: {} } } as unknown as EndpointState;
    expect(endGrantsOfRemoved(certified, listed, [without])).toBe(false);
    expect(Object.keys(state.ledger!.grants)).toEqual([org.B]);
  });
});
