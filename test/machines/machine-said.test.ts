// What a machine says of itself, from its endpoint to what this app holds (RW11 H1): the real gate and feed, the real link
// under the profile's own device keys, and the real binding, on loopback.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyId, memoryOrgView, signRecord, SIGNING_DOMAINS, type ByteDuplex, type Grant } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { loadDeviceKeys } from '../../src/main/device/keys';
import { createStepUp } from '../../src/main/device/step-up';
import { boundAt, boundTo, certifiedKeys } from '../../src/main/keep/binding';
import { DEVICE_CAPABILITIES } from '../../src/main/machines/remote/capabilities';
import { dialDirect } from '../../src/main/machines/remote/carriers';
import { createRemoteLink } from '../../src/main/machines/remote/link';
import { createMachinesSaid, MACHINE_SAID_FILE } from '../../src/main/machines/said';
import { heldOrgSession, watchedView } from '../../src/main/org/session';
import type { MachineParts, PartsNow } from '../../src/mawsd/machine-parts';
import { fakeServices } from '../endpoint/fake-services';
import { endorsed, iso, successor } from '../endpoint/org-fixtures';
import { makeOrg, openRemote, ORG, startEndpoint, stopAll, until, type Fixture, type Org } from '../endpoint/sub-harness';

let org: Org;
const started: Fixture[] = [];
const cleanups: Array<() => void> = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  await stopAll(started);
});
afterAll(() => stopAll(started));

/** A machine whose owner is A, and the app of a member on it, which holds what the machine says. */
async function pair(who: 'A' | 'B') {
  const services = fakeServices();
  const listeners = new Set<() => void>();
  let looks = 0;
  let facts: PartsNow = { platform: 'linux', maws: { version: '1.24.0', built: '2026-12-29T00:00:00.000Z' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'unknown' }, sminos: { installed: null, running: null, version: null } };
  const set = (moved: Partial<PartsNow>) => {
    facts = { ...facts, ...moved };
    listeners.forEach((listener) => listener());
  };
  const parts: MachineParts = {
    now: () => facts,
    onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    async check() {
      looks += 1;
      set({ claude: { is: 'signed-out', settings: 'standard', looked: iso(Date.now()) } });
      return facts;
    },
    sminosHere: async () => {},
  };
  services.parts = parts;
  const f = await startEndpoint(org, started, { services });
  const dir = mkdtempSync(join(tmpdir(), 'machine-said-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const keys = await loadDeviceKeys(dir, { excludeFromBackup: async () => true });
  const [member, by] = who === 'A' ? [org.A, org.a1] : [org.B, org.b1];
  const mac = await endorsed(ORG, member, { device: { id: 'mac1', class: 'native-mac', keyStorage: 'software', channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub }, channel: keys.channel, stepUp: keys.stepUp }, by);
  const listed = await successor(f.chain.at(-1)!, [org.a1], (state) => void state.members.find((m) => m.id === member)!.devices.push(mac.device));
  const admin = await openRemote(f, org.a1, org.A);
  await admin.channel.send({ t: 'state', states: [listed], transitions: [] });
  await until(() => (f.endpoint.status().stateVersion ?? 0) >= listed.state.version, 'the endpoint adopting the head');
  admin.channel.close('closed');
  const session = heldOrgSession();
  session.set({
    identity: { org: ORG, member, device: 'mac1', clientClass: 'native-mac', channelKey: keys.channel, build: 'h1', capabilities: [...DEVICE_CAPABILITIES] },
    view: watchedView(memoryOrgView({ chain: [...f.chain, listed] }), () => session.changed()),
    stepUp: createStepUp({ device: { org: ORG, device: 'mac1' }, key: keys.stepUp, confirm: async () => ({ ok: true }) }),
    hub: null,
  });
  const machine = f.ref as MachineRef;
  let carrier: ByteDuplex | null = null;
  const link = createRemoteLink({
    machine: { ref: machine, name: 'mini' }, session,
    records: { resolve: async () => ({ body: { org: ORG, machine: f.ref, addresses: ['ws://100.101.102.108:47830'], issued: iso(Date.now()) }, sig: { kid: 'k', alg: 'ES256', value: 'v' } }) as never, cached: async () => null },
    dialDirect: async (_url, timeoutMs) => (carrier = await dialDirect(`ws://127.0.0.1:${f.port()}`, timeoutMs)),
    openRelay: async () => {
      throw new Error('no hub');
    },
    log: () => {},
  });
  cleanups.push(() => link.close());
  const certified = certifiedKeys({ session, now: Date.now, changed: () => {} });
  cleanups.push(() => certified.stop());
  const file = join(dir, MACHINE_SAID_FILE);
  const said = createMachinesSaid({
    file, remote: () => link,
    onRemote: (listener) => (listener([machine]), () => {}),
    bound: (ref) => boundTo({ session, account: () => 'in', certified }, ref), boundAt: (ref) => boundAt(session, certified, ref), onBound: (listener) => session.onChanged(listener),
    changed: () => {}, now: Date.now, log: () => {},
  });
  cleanups.push(() => said.stop());
  let version = 0;
  const grant = async (rights: Grant['rights']) => {
    const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version: ++version, issued: iso(Date.now()) };
    expect((await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)))).code).toBe(0);
  };
  return { said, set, grant, link, looks: () => looks, cut: () => carrier!.close('cut'), of: () => said.of(machine), check: () => said.check(machine), kept: () => (existsSync(file) ? readFileSync(file, 'utf8') : '') };
}

describe('a machine and the app that holds what it says', () => {
  it('its owner has it from the link’s coming, looks in one exchange, and has it again after a cut, with nothing asked twice', async () => {
    const p = await pair('A');
    await until(() => p.of()?.heard?.live === true, 'the first statement', 10_000);
    expect(p.of()!.heard).toMatchObject({ may: { chat: true, manage: true }, facts: { platform: 'linux', parts: { maws: { version: '1.24.0' }, claude: { is: 'unknown' } } } });
    expect(p.looks()).toBe(0);
    expect(await p.check()).toBe(true);
    expect(p.of()!.heard!.facts!.parts.claude).toMatchObject({ is: 'signed-out' });
    expect(p.kept()).toContain('signed-out');
    p.cut();
    await until(() => p.of()?.heard?.live === false, 'the loss', 10_000);
    await until(() => p.of()?.heard?.live === true, 'the statement of the next channel', 10_000);
    p.set({ chats: { is: 'down', why: 'stopped' } });
    await until(() => p.of()?.heard?.facts?.parts.chats?.is === 'down', 'what changed');
    expect(p.looks()).toBe(1);
  });

  it('a member’s facts come with a right, and go with it from here and from the disk', async () => {
    const p = await pair('B');
    await until(() => p.of()?.heard?.live === true, 'the first statement', 10_000);
    expect(p.of()!.heard).toEqual({ at: expect.any(String), live: true, may: { chat: false, terminal: false, folder: false, manage: false } });
    await p.grant(['shell']);
    await until(() => p.of()?.heard?.facts !== undefined, 'the facts');
    expect(await p.check()).toBe(true);
    expect([p.looks(), p.kept()]).toEqual([0, expect.stringContaining('1.24.0')]);
    await p.grant([]);
    await until(() => p.of()?.heard?.facts === undefined, 'the facts gone');
    expect(p.kept()).not.toContain('1.24.0');
  });
});
