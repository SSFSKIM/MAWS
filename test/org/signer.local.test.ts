// The app as the org's signer against desk-hub's Worker in Miniflare (P5 O8 M3, docs/doperpowers/plans/2026-10-28-p5-o8-
// org-interface.md, "Proves"; acceptance 3), on the local org the O8 suites share (./local-org.ts): rooted by O13's real
// `deployment admin`, the app registered through its `pair` (M1), and a real endpoint enrolled in the org with O7's link
// up to it over the hub's relay. Touch ID is the state signer's injected confirmation; nothing reaches the Keychain or
// the real backup exclusion.
//
// The app is a root by the admin's `root add`. A recovery rewinds its chain past a revocation the hub never held (signed
// by the deployment admin and delivered straight to the machine, RL §5.2, from which the app learned it at its link's
// handshake), and the app's revocation of what the recovered line left current reaches the endpoint over the link and
// is acknowledged. While a delivery is proved, the endpoint's own reads of the hub's org state fail, so the link is the
// only way the state can reach it.
import { readFileSync, rmSync } from 'node:fs';
import {
  generateSigningKey,
  importSigningKey,
  keyId,
  signOrgState,
  signTransition,
  stateHash,
  type Device,
  type SignedOrgState,
} from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAdminKeys } from '../../apps/desk-hub/deploy/admin-device.ts';
import { successor } from '../../apps/desk-hub/deploy/org-admin.ts';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { createStateSigner, type Confirm } from '../../src/main/device/step-up';
import type { ActOutcome, RemoteLink } from '../../src/main/machines/remote/link';
import { runBytes, type DeliveryLink } from '../../src/main/org/deliveries';
import type { OrgSessionService } from '../../src/main/org/org-session';
import { createRegistryFeed, type RegistryFeed } from '../../src/main/org/registry-feed';
import type { OrgSignerStatus } from '../../src/shared/ipc/schema/org';
import type { MachineRef } from '../../src/shared/machine/ref';
import { fakeServices, type FakeServices } from '../endpoint/fake-services';
import { ADMIN, ORG, enrollEndpoint, orgSession, registerThroughPair, registered, relayLink, scratchDir, sleep, startLocalOrg, until, type LocalOrg } from './local-org';

const MACHINE = 'o8-signer-mini';
const scratch = scratchDir('maws-o8-signer-');
const profile = scratch.dir('profile');
const logs: string[] = [];
const log = (line: string) => void logs.push(line);

let org: LocalOrg;
let endpoint: Endpoint;
let services: FakeServices;
let ref: MachineRef;
let app: OrgSessionService;
let feed: RegistryFeed;
let link: RemoteLink;

// ---- Touch ID, the windows and the roster, as main injects them ----

type Prompt = Parameters<Confirm>[0];
/** Every prompt the state signer showed, in order; each answered yes. */
const asked: Prompt[] = [];
const confirm: Confirm = async (prompt) => {
  asked.push(prompt);
  return { ok: true };
};
let roster: MachineRef[] = [];
const rosterListeners = new Set<() => void>();

/** Each `endpoint.state` run the deliveries sent over the link: its states' versions, its size and its outcome. */
type Run = { versions: number[]; bytes: number; outcome: ActOutcome | null };
const runs: Run[] = [];
/** The link as the deliveries reach it (main's `Machines.remote(ref)`), each `endpoint.state` act recorded on its way. */
let delivering: DeliveryLink | null = null;
function recording(through: RemoteLink): DeliveryLink {
  return {
    state: () => through.state(),
    caps: () => through.caps(),
    onState: (listener) => through.onState(listener),
    act(request) {
      const handle = through.act(request);
      if (request.action === 'endpoint.state') {
        const { states, transitions } = request.args as { states: SignedOrgState[]; transitions: Parameters<typeof runBytes>[1] };
        const run: Run = { versions: states.map((s) => s.state.version), bytes: runBytes(states, transitions), outcome: null };
        runs.push(run);
        void handle.outcome.then((outcome) => (run.outcome = outcome));
      }
      return handle;
    },
  };
}

// ---- The network seam ----

/** While set, the endpoint's reads of the hub's org state fail: what it adopts, it adopts over the link. */
let withheld = false;
const endpointFetch: typeof fetch = (input, init) =>
  withheld && new URL(String(input)).pathname === '/machine/org/state' ? Promise.reject(new TypeError('the hub is withheld from this machine')) : fetch(input, init);

// ---- Reading the parties ----

const signer = (): NonNullable<OrgSignerStatus> => {
  const status = registered(app)?.signer;
  if (status == null) throw new Error(`no signer status: ${JSON.stringify(app.status())}`);
  return status;
};
const appHead = () => app.current()!.view.head();
const endpointHead = () => endpoint.parts!.org.head();
const hubHead = async () => (await org.served()).head;
const same = async (a: SignedOrgState, b: SignedOrgState) => (await stateHash(a.state)) === (await stateHash(b.state));

/** Waits until the app and the endpoint both hold the hub's head (the endpoint only when its reads aren't withheld). */
async function settled(what: string): Promise<SignedOrgState> {
  const head = await hubHead();
  await until(async () => app.current() !== null && (await same(appHead(), head)), `the app at the hub's version ${head.state.version} (${what})`);
  if (!withheld) await until(async () => endpoint.parts?.org.ready && (await same(endpointHead(), head)), `the endpoint at the hub's version ${head.state.version} (${what})`);
  return head;
}

/** Every machine has acknowledged every revocation the app signed. */
const acknowledged = () => signer().owing.length === 0;

/** The status's `owing` each time it changed, so a machine owing a version, then not, is seen. */
const owed: Array<NonNullable<OrgSignerStatus>['owing']> = [];

/**
 * A revocation the recovered line loses. Through the hub, the deployment admin adds a member with one device. It then
 * signs that device's removal (both keys into `revoked`) and, instead of posting it, has it delivered straight to the
 * endpoint (RL §5.2), as while the hub is withheld: here over the app's link, since `endpoint.state` carries its
 * authority in the state's own signature. The app learns it from the endpoint at its link's next handshake. Then the
 * recovery: a root transition the org's recovery key signs from the hub's head (the version before the removal), saying
 * the states after it are forged, and one successor under the same roots, a sibling of the removal at its version,
 * whose notice brings the app to read the hub and rewind. The app's chain now holds the removal only as superseded, and
 * the recovered line lists the device again: the superseded offer revokes it.
 *
 * The endpoint keeps the removal, on the superseded branch: from the recovery on its reads of the hub are withheld (its
 * own sync would read the hub again from the recovery's base and rewind, test/endpoint/org-recovery.local.test.ts), so
 * only a delivery carrying the recovery (recovery first) brings it back, and whatever it adopts next it adopts over the
 * link.
 */
async function loseRevocation(n: number): Promise<{ member: string; device: Device; kids: string[]; base: number; removal: SignedOrgState }> {
  const channel = await generateSigningKey();
  const stepUp = await generateSigningKey();
  const device: Device = { id: await keyId(channel.pub), class: 'native-mac', keyStorage: 'software', channelPub: channel.pub, stepUpPub: stepUp.pub };
  const member = `${'c'.repeat(31)}${n}`;
  await org.amend((state) => void state.members.push({ id: member, email: `lost-${n}@example.com`, role: 'member', devices: [device] }));
  const head = await settled(`lost device ${n} listed`);
  const base = head.state.version;

  const kids = [await keyId(channel.pub), await keyId(stepUp.pub)];
  const removal = await signOrgState(
    await successor(head.state, (state) => {
      state.members.find((m) => m.id === member)!.devices = [];
      state.revoked.push({ keyId: kids[0], holder: { member, device: device.id, class: 'native-mac', key: 'channel' } });
      state.revoked.push({ keyId: kids[1], holder: { member, device: device.id, class: 'native-mac', key: 'step-up' } });
    }),
    [(await readAdminKeys(org.adminKeys)).stepUp],
  );
  expect(await link.act({ action: 'endpoint.state', args: { states: [removal], transitions: [] }, stepUp: 'never' }).outcome).toMatchObject({ state: 'done', result: { version: base + 1 } });
  // The endpoint closes the channel; O7's link comes up again at once, and the endpoint's h2 brings the app the removal.
  await endpoint.channels.closeAll('restart');
  await until(async () => appHead().state.version === base + 1 && (await same(appHead(), removal)), 'the removal learned at the handshake');

  withheld = true;
  const recovery = (JSON.parse(readFileSync(org.recovery, 'utf8')) as { key: JsonWebKey }).key;
  const key = await importSigningKey(recovery);
  // The same roots go on: a root kid names an admin's device's step-up key, which the transition carries whole.
  const stepUps = new Map<string, string>();
  for (const d of head.state.members.flatMap((m) => m.devices)) if (d.stepUpPub !== undefined) stepUps.set(await keyId(d.stepUpPub), d.stepUpPub);
  const newRootKeys = head.state.root.keys.map((kid) => stepUps.get(kid)!);
  const transition = await signTransition({ org: ORG, fromVersion: base, newRootKeys, issued: new Date().toISOString() }, key.privateKey, key.pub);
  const posted = await org.hub.fetchAs(ADMIN, '/api/org/transitions', { body: transition });
  expect(posted.status, await posted.clone().text()).toBe(201);
  // The recovered line's first state is at the removal's version: its notice, at the app's head's version, is what has
  // the app read the hub from the recovery's base and rewind.
  await org.amend(() => {});
  await settled(`recovery ${n}`);
  await until(() => (signer().offer?.superseded ?? 0) === 2, `the offer to revoke lost device ${n}`);
  return { member, device, kids, base, removal };
}

/** The endpoint's reads of the org state work again, and it catches up with the hub. */
async function release(): Promise<void> {
  withheld = false;
  await endpoint.syncNow();
  await settled('the endpoint released');
}

beforeAll(async () => {
  org = await startLocalOrg(scratch);
  app = orgSession({
    userData: profile,
    build: 'o8-m3-local',
    log,
    signing: {
      stateSigner: (keys) => createStateSigner({ key: keys.stepUp, confirm }),
      // No window has focus, so the weekly successor never asks here.
      focused: () => false,
      onFocus: () => () => {},
      notify: (text) => log(`notified: ${text}`),
      roster: () => roster,
      onRoster: (listener) => {
        rosterListeners.add(listener);
        return () => void rosterListeners.delete(listener);
      },
      link: (machine) => (machine === ref ? delivering : null),
    },
  });
  app.onStatus((status) => {
    const owing = status.state === 'registered' ? status.signer?.owing : undefined;
    if (owing !== undefined && JSON.stringify(owing) !== JSON.stringify(owed.at(-1))) owed.push(owing);
  });
  const { device } = await registerThroughPair(org, app);
  feed = createRegistryFeed({ session: app, log });
  app.attach(feed);

  services = fakeServices();
  endpoint = createEndpoint({ build: 'o8-m3-local', sleep: (ms) => sleep(Math.min(ms, 50)), fetch: endpointFetch });
  await endpoint.start(services);
  ref = services.machine.ref;
  await enrollEndpoint(org, endpoint, ref, MACHINE);
  await until(() => endpoint.hub.connected, 'the endpoint’s hub link');
  await settled('the endpoint enrolled');

  link = relayLink({ session: app, machine: { ref, name: MACHINE }, profile, log });
  await until(() => link.carrier() === 'relay', 'the link up over the relay', 30_000);
  delivering = recording(link);
  roster = [ref];
  rosterListeners.forEach((listener) => listener());

  // Options first and the id after `--`: a base64url id may start with '-'.
  await org.admin('root', 'add', '--yes', '--', device);
  await until(() => signer().root && signer().maySign, 'the app reading itself a root');
}, 180_000);

afterAll(async () => {
  link?.close();
  feed?.close();
  await app?.close();
  await endpoint?.stop();
  services?.cleanup();
  await org?.stop();
  rmSync(scratch.root, { recursive: true, force: true });
});

describe('the app as the org’s signer on the local hub', { timeout: 180_000 }, () => {
  it('delivers a superseded key’s revocation to the endpoint over the link, which acknowledges it and holds it', async () => {
    const lost = await loseRevocation(1);
    // The endpoint still holds the removal, on the branch the recovery superseded.
    expect(await same(endpointHead(), lost.removal)).toBe(true);
    const sent = runs.length;

    const outcome = await app.revokeSuperseded(signer().offer!.digest);
    expect(outcome).toEqual({ ok: true, version: lost.base + 2 });
    expect(asked.at(-1)).toMatchObject({ summary: 'revoke the keys a recovery left current' });
    await until(() => acknowledged() && endpointHead().state.version === lost.base + 2, 'the revocation acknowledged');

    const held = endpointHead();
    expect(await same(held, appHead())).toBe(true);
    expect(await same(held, await hubHead())).toBe(true);
    expect(held.state.revoked.map((r) => r.keyId)).toEqual(expect.arrayContaining(lost.kids));
    expect(held.state.members.find((m) => m.id === lost.member)!.devices).toEqual([]);
    expect(owed).toContainEqual([{ version: lost.base + 2, machines: [ref], tooLarge: [] }]);
    // Recovery first: one run from the recovery's base rewound the endpoint onto the app's line and was acknowledged.
    expect(runs.slice(sent)).toEqual([{ versions: [lost.base, lost.base + 1, lost.base + 2], bytes: expect.any(Number), outcome: { state: 'done', result: { version: lost.base + 2, rewound: true } } }]);
    await release();
  });
});
