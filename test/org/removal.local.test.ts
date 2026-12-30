// A removal is a removal (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, Acceptance 6 and 8)
// against desk-hub's Worker in Miniflare, a real signer and real endpoints: a machine with another person's rights on it is
// removed, and added again, with the machine there, away from the removal, and away from both. Only the owners have rights
// after it, and the hub keeps nothing of the enrollment that left, whichever app signed.
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { MachineView } from 'desk-hub/protocol';
import { keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAdminKeys } from '../../apps/desk-hub/deploy/admin-device.ts';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { machineRights } from '../../src/endpoint/grants';
import type { ClientId } from '../../src/shared/ipc/client';
import { createStateSigner } from '../../src/main/device/step-up';
import type { OrgSessionService } from '../../src/main/org/org-session';
import { createRegistryFeed, type RegistryFeed } from '../../src/main/org/registry-feed';
import type { MachineRef } from '../../src/shared/machine/ref';
import { fakeServices, type FakeServices } from '../endpoint/fake-services';
import { ADMIN, ORG, orgSession, registerThroughPair, registered, scratchDir, sleep, startLocalOrg, until, type LocalOrg } from './local-org';

const WINDOW = 'removal-window' as ClientId;
const scratch = scratchDir('maws-rw11-removal-');
const logs: string[] = [];
const log = (line: string) => void logs.push(line);

let org: LocalOrg;
let a: OrgSessionService;
let feed: RegistryFeed;
/** A person whom nothing but a grant gives rights on A's machines. */
let b: string;

const head = async () => (await org.served()).head;
const running = () => registered(a)?.enrolling ?? null;
const settled = (version: number) => until(() => (a.current()?.view.head()?.state.version ?? 0) >= version, `the app at version ${version}`);
const listed = async (ref: string) => (await head()).state.machines.find((m) => m.ref === ref);
/** The hub's own row of that name, as its administrators read it. */
const row = async (name: string) => ((await (await org.hub.fetchAs(ADMIN, '/api/machines')).json()) as { machines: MachineView[] }).machines.find((m) => m.name === name);

/** A machine: its profile, and its endpoint as it runs now; with `deaf`, it reads nothing of the hub's. */
type Host = { services: FakeServices; endpoint: Endpoint; ref: MachineRef; deaf: boolean; restart(between?: () => Promise<unknown>): Promise<void> };
const hosts: Host[] = [];
async function host(): Promise<Host> {
  const services = fakeServices();
  const run = async () => {
    const reads: typeof fetch = async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
      if (h.deaf && path === '/machine/org/state') throw new TypeError('no way to the hub');
      return fetch(input, init);
    };
    const endpoint = createEndpoint({ build: 'rw11-h3-local', sleep: (ms) => sleep(Math.min(ms, 50)), fetch: reads });
    await endpoint.start(services);
    return endpoint;
  };
  const h: Host = {
    services,
    endpoint: undefined as unknown as Endpoint,
    ref: services.machine.ref,
    deaf: false,
    async restart(between) {
      await h.endpoint.stop();
      await between?.();
      h.endpoint = await run();
    },
  };
  h.endpoint = await run();
  hosts.push(h);
  return h;
}

async function enroll(h: Host, input: Parameters<OrgSessionService['enrollStart']>[0], ...args: string[]): Promise<void> {
  const started = await a.enrollStart(input, WINDOW);
  if (!started.ok) throw new Error(`enroll start: ${started.reason} ${started.detail ?? ''}`);
  const entering = h.endpoint.cli('enroll', ['--json', '--wait', h.deaf ? '1' : '30', ...args], started.code); // an older app's code is waited on there or not at all
  const candidate = await until(() => running()?.candidate, 'the posted key shown', 30_000);
  const approved = await a.enrollApprove({ generation: running()!.generation, digest: candidate.digest });
  if (!approved.ok) throw new Error(`approve: ${approved.reason} ${approved.detail ?? ''}`);
  const entered = await entering;
  expect([0, 4], entered.out).toContain(entered.code);
}
const inForce = async (h: Host) => {
  await until(() => h.endpoint.status().enrollment === 'org-listed' && h.endpoint.parts!.state.attempt === null, 'the machine in force', 30_000);
  expect((await listed(h.ref))?.pub).toBe(h.endpoint.key!.pub);
};
async function grantB(h: Host): Promise<void> {
  const keys = await readAdminKeys(org.adminKeys);
  const body: Grant = { org: ORG, machine: h.ref, machineKey: await keyId(h.endpoint.key!.pub), member: b, rights: ['shell', 'spawn'], version: 1, issued: new Date().toISOString() };
  const given = await h.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, keys.stepUp.privateKey, keys.stepUp.pub)));
  expect(given.code, given.out).toBe(0);
  expect(await rightsOfB(h)).toEqual(['shell', 'spawn']);
}
/** What B may do there, as the machine judges it now. */
async function rightsOfB(h: Host): Promise<string[]> {
  const { state } = h.endpoint.parts!;
  const { head: at, certificates } = state.org!;
  return [...(await machineRights(state, at!.state, certificates, h.ref, b, new Date()))].sort();
}
const grantsOnDisk = (h: Host) => (JSON.parse(readFileSync(join(h.services.machine.stateDir, 'grants.json'), 'utf8')) as { grants: object }).grants;
async function remove(h: Host): Promise<void> {
  const shown = await a.preview({ kind: 'machine.drop', ref: h.ref, revoke: false });
  if (!shown.ok) throw new Error('preview of the removal');
  const done = await a.change(shown.change, shown.digest);
  if (!done.ok) throw new Error(`removal: ${done.reason} ${done.detail ?? ''}`);
  await settled((await head()).state.version);
}
/** Removed, and it knows: no rights but the owners', and no enrollment. */
const knows = (h: Host) => until(() => h.endpoint.status().enrollment === 'none' && h.endpoint.parts!.state.removed?.told === true, 'the machine that knows of its removal', 30_000);

beforeAll(async () => {
  org = await startLocalOrg(scratch);
  a = orgSession({
    userData: scratch.dir('a'),
    build: 'rw11-h3-local',
    log,
    timing: { PAIR_POLL_MS: 100, ENROLL_POLL_MS: 100 },
    signing: {
      stateSigner: (keys) => createStateSigner({ key: keys.stepUp, confirm: async () => ({ ok: true }) }),
      focused: () => false,
      onFocus: () => () => {},
      notify: () => {},
      roster: () => [],
      onRoster: () => () => {},
      link: () => null,
    },
  });
  feed = createRegistryFeed({ session: a, log });
  a.attach(feed);
  const { device } = await registerThroughPair(org, a);
  await until(() => registered(a)?.hubAccess === 'connected', 'A’s feed');
  await org.admin('root', 'add', '--yes', '--', device);
  await until(() => registered(a)?.signer?.maySign, 'A a root that may sign');
  await settled((await head()).state.version);
  const shown = await a.preview({ kind: 'member.add', email: 'b@example.com', role: 'member' });
  if (!shown.ok) throw new Error('preview of B');
  const added = await a.change(shown.change, shown.digest);
  if (!added.ok) throw new Error(`B: ${added.reason} ${added.detail ?? ''}`);
  b = (shown.change as { id?: string }).id!;
  await settled((await head()).state.version);
}, 180_000);

afterAll(async () => {
  feed?.close();
  await a?.close();
  for (const h of hosts) {
    await h.endpoint.stop();
    h.services.cleanup();
  }
  await org?.stop();
  rmSync(scratch.root, { recursive: true, force: true });
});

describe('a machine with another person’s rights on it, removed and added again, on the local hub', { timeout: 180_000 }, () => {
  it('there as it is removed: it hears of it, the hub keeps nothing of it, and it enrolls again without --replace', async () => {
    const h = await host();
    await enroll(h, { name: 'left-1' });
    await inForce(h);
    await grantB(h);
    expect(await row('left-1')).toMatchObject({ key: { listed: true } });
    await remove(h);
    await knows(h);
    expect(grantsOnDisk(h)).toEqual({});
    await until(async () => (await row('left-1')) === undefined, 'the hub’s row gone');
    await enroll(h, { name: 'left-1', same: true });
    await inForce(h);
    expect(await rightsOfB(h)).toEqual([]);
    expect(await row('left-1')).toMatchObject({ key: { listed: true } });
  });

  it('off as it is removed, by an app that asks the hub for nothing more: started again it learns of it, and the same holds', async () => {
    const h = await host();
    await enroll(h, { name: 'left-2' });
    await inForce(h);
    await grantB(h);
    await h.restart(async () => {
      const key = h.endpoint.key!;
      const kid = await keyId(key.pub);
      const next = await org.amend((s) => {
        s.machines = s.machines.filter((m) => m.ref !== h.ref);
        s.retired.push({ keyId: kid, pub: key.pub, notAfter: s.issued, holder: { machine: h.ref } });
      });
      await settled(next.state.version);
      await until(async () => (await row('left-2')) === undefined, 'the hub’s row gone');
    });
    await knows(h);
    expect(grantsOnDisk(h)).toEqual({});
    await enroll(h, { name: 'left-2', same: true });
    await inForce(h);
    expect(await rightsOfB(h)).toEqual([]);
  });

  it('away from its hub’s states until it is listed again: the read that passes both ends the rights with the change', async () => {
    const h = await host();
    await enroll(h, { name: 'left-3' });
    await inForce(h);
    await grantB(h);
    h.deaf = true;
    await remove(h);
    expect(await rightsOfB(h)).toEqual(['shell', 'spawn']); // it knows of nothing
    await enroll(h, { name: 'left-3', same: true }, '--replace');
    const { attempt, machineKey } = h.endpoint.parts!.state;
    expect(await keyId((await listed(h.ref))!.pub)).toBe(attempt?.machineKey.keyId ?? machineKey!.keyId);
    h.deaf = false;
    await h.restart();
    await inForce(h);
    expect(await rightsOfB(h)).toEqual([]);
    expect(grantsOnDisk(h)).toEqual({});
    expect(existsSync(join(h.services.machine.stateDir, 'attempt.json'))).toBe(false);
  });
});
