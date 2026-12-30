// RW11 H3: a change to an attempt's key whose writes failed under a running endpoint, finished later. What the head that
// lists the key also took away is taken away then too: a write that failed must leave nobody with rights the org ended.
import { endorseDevice, generateSigningKey, keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { afterEach, expect, it } from 'vitest';
import { EndpointState, type AttemptFile } from '../../src/endpoint/state/store';
import { iso, newDevice, revokedDevice, successor } from './org-fixtures';
import { HUB, makeOrg, ORG, startEndpoint, stopAll, until, type Fixture } from './sub-harness';

const started: Fixture[] = [];
afterEach(() => stopAll(started));

it('a full disk as the machine changes over: a revoked signer’s grant doesn’t outlive it', { timeout: 30_000 }, async () => {
  const org = await makeOrg();
  const first = await startEndpoint(org, started);
  const a2 = await newDevice('a2');
  const withA2 = await successor(first.chain.at(-1)!, [org.a1], async (s) => {
    s.members[0].devices.push({ ...a2.device, endorsement: await endorseDevice(ORG, org.A, a2.device, org.a1.stepUp.privateKey, org.a1.stepUp.pub) });
    s.root.keys.push(await keyId(a2.stepUp.pub));
  });
  await first.endpoint.parts!.org.adopt([withA2], []);
  const body: Grant = { org: ORG, machine: first.ref, machineKey: await keyId(first.key.pub), member: org.B, rights: ['shell'], version: 1, issued: iso(Date.now()) };
  const given = await first.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, a2.stepUp.privateKey, a2.stepUp.pub)));
  expect(given.code, given.out).toBe(0);
  await first.endpoint.stop();
  started.length = 0;

  const key = await generateSigningKey(true);
  const dir = first.services.machine.stateDir;
  const kept = EndpointState.open(dir);
  const attempt: AttemptFile = {
    version: 1,
    id: 'a'.repeat(32),
    name: 'mini',
    ref: first.ref,
    org: ORG,
    hub: HUB,
    credentials: { clientId: 'new', clientSecret: 'new' },
    pins: { roots: first.chain[0].state.root.keys, recoveryPub: org.recovery.pub },
    machineKey: { keyId: await keyId(key.pub), jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) },
    mac: 'mac',
    code: 'c'.repeat(64),
    at: iso(Date.now()),
    posted: iso(Date.now()),
  };
  kept.setAttempt(attempt);
  const f = await startEndpoint(org, started, { services: first.services, chain: [...first.chain, withA2], key: first.key });
  const { state, org: view } = f.endpoint.parts!;
  expect(Object.keys(state.ledger!.grants)).toEqual([org.B]);

  const real = { setLedger: state.setLedger.bind(state), setEnrollment: state.setEnrollment.bind(state) };
  const full = () => {
    throw new Error('no space left on device');
  };
  Object.assign(state, { setLedger: full, setEnrollment: full });
  const next = await successor(withA2, [org.a1], async (s) => {
    s.members[0].devices = s.members[0].devices.filter((d) => d.id !== 'a2');
    s.root.keys = s.root.keys.filter((k) => k !== s.root.keys[1]);
    s.revoked.push(...(await revokedDevice(org.A, a2.device)));
    s.machines[0].pub = key.pub;
    s.retired.push({ keyId: await keyId(f.key.pub), pub: f.key.pub, notAfter: iso(Date.now() + 90_000_000), holder: { machine: f.ref } });
  });
  expect(await view.adopt([next], [])).toMatchObject({ adopted: 1 });
  expect(f.endpoint.key).toBeNull(); // nothing speaks for it meanwhile
  const local = async (args: string[] = []) => JSON.parse((await f.endpoint.cli('local-enrollment', args)).out);
  expect(await local()).toMatchObject({ state: 'waiting', canEnd: false, problem: 'writing' });
  expect(await local(['end', attempt.machineKey.keyId])).toMatchObject({ state: 'waiting', canEnd: false, problem: 'writing' });
  Object.assign(state, real);
  await until(() => state.attempt === null, 'the change finished', 15_000);
  expect(f.endpoint.key?.pub).toBe(key.pub);
  expect(state.ledger!.grants).toEqual({});
});
