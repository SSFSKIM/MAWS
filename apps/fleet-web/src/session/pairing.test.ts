// Pairing this browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3; acceptance 1's page half):
// the code checked against the hub this site is backed by, Access's org and member, before anything is made; the entry
// posted as the approving side judges one (org-protocol's own `judgeEntry`, with the code's secret); the fingerprint the
// Mac shows; listed once the head lists it as posted, removed once a head drops it, expired by the local clock alone;
// and a second pairing refused until the record is forgotten. The passkey is a stand-in here (the browser's own is
// e2e/pairing.spec.ts's); the keys and the MAC are real.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PendingDeviceRequest } from 'desk-hub/protocol';
import { base64urlEncode, encodePairingCode, generateSigningKey, judgeEntry, pairingFingerprint, type OrgState, type Passkey } from 'org-protocol';
import { memoryDeviceStore, type DeviceStore } from './device';
import { HubError, type Me, type PairingHub } from './hub';
import { PairingController, PairingError } from './pairing';

const SITE = { v: 1 as const, hub: 'https://hub.test', frames: 'https://frames.test' };
const ORG = 'org-fleet';
const MEMBER = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const OTHER_MEMBER = '1a1b2c3d4e5f60718293a4b5c6d7e8f9';
const ME: Me = { org: { id: ORG, name: 'Fleet org', created: '2026-12-01T00:00:00Z', key_check: null }, member: { id: MEMBER, email: 'owner@example.com', role: 'admin', created: '2026-12-01T00:00:00Z' } };
const K = Uint8Array.from({ length: 16 }, (_, i) => i + 1);

const controllers: PairingController[] = [];
afterEach(() => {
  for (const c of controllers.splice(0)) c.stop();
  vi.useRealTimers();
});

async function codeFor(patch: { hub?: string; org?: string; member?: string } = {}): Promise<string> {
  return encodePairingCode({
    hub: patch.hub ?? SITE.hub,
    org: patch.org ?? ORG,
    member: patch.member ?? MEMBER,
    roots: [base64urlEncode(new Uint8Array(16).fill(9))],
    recoveryPub: (await generateSigningKey()).pub,
    k: base64urlEncode(K),
  });
}

const passkeyOf = async (rpId = 'site.test'): Promise<Passkey> => ({ credentialId: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), publicKey: (await generateSigningKey()).pub, rpId });

/** The hub as pairing meets it: a head to serve (or a failure), and the pending entries posted. */
class FakeHub implements PairingHub {
  head: OrgState | null | 'unreachable' = null;
  posted: PendingDeviceRequest[] = [];
  me = async () => ME;
  orgState = async () => {
    if (this.head === 'unreachable') throw new HubError('unavailable', 'down');
    return this.head;
  };
  postPending = async (request: PendingDeviceRequest) => {
    this.posted.push(request);
    return { expires: new Date(Date.now() + 600_000).toISOString() };
  };
}

/** A state listing `devices` under the member (and a device of another member, and one of another relying party). */
function stateWith(devices: OrgState['members'][number]['devices'], others: OrgState['members'][number]['devices'] = []): OrgState {
  return {
    org: ORG,
    members: [
      { id: MEMBER, email: ME.member.email, role: 'admin', devices },
      { id: OTHER_MEMBER, email: 'bea@example.com', role: 'member', devices: others },
    ],
  } as unknown as OrgState;
}

function setup(over: { store?: DeviceStore; now?: () => number; me?: Me } = {}) {
  const hub = new FakeHub();
  const store = over.store ?? memoryDeviceStore();
  const made: Array<{ rpId: string; exclude: Passkey[] }> = [];
  const createPasskey = vi.fn(async (_me: Me, rpId: string, exclude: Passkey[]) => {
    made.push({ rpId, exclude });
    return passkeyOf(rpId);
  });
  const controller = new PairingController({ site: SITE, me: over.me ?? ME, store, hub, createPasskey, rpId: 'site.test', now: over.now, log: () => {} });
  controllers.push(controller);
  return { hub, store, controller, createPasskey, made };
}

/** The entry `request` posts, as the org state would list it. */
const entryOf = (request: PendingDeviceRequest) => ({ ...request, member: MEMBER, created: '', expires: '' });

describe('pairing this browser', () => {
  it('refuses a code for another hub, another org or another member, and text that is no code, before anything is made', async () => {
    const { hub, store, controller, createPasskey } = setup();
    await controller.load();
    const refusals: Array<[string, RegExp]> = [
      [await codeFor({ hub: 'https://elsewhere.test' }), /for the hub at https:\/\/elsewhere\.test, not this site’s hub \(https:\/\/hub\.test\)/],
      [await codeFor({ org: 'org-other' }), /a device of another org/],
      [await codeFor({ member: OTHER_MEMBER }), /a device of another account, not owner@example\.com’s in Fleet org/],
      ['smns-pair-v1.not-a-code', /is not a pairing code/],
    ];
    for (const [code, why] of refusals) await expect(controller.pair(code)).rejects.toThrow(why);
    expect(createPasskey).not.toHaveBeenCalled();
    expect(hub.posted).toEqual([]);
    expect(await store.load(ORG)).toBeNull();
    expect(controller.view()).toMatchObject({ loaded: true, record: null });
  });

  it('makes the passkey for the site’s host, the member’s passkeys listed there excluded, and posts the entry the Mac judges as this code’s', async () => {
    const { hub, store, controller, made } = setup();
    const listedHere = await passkeyOf();
    const elsewhere = await passkeyOf('hub.test');
    const othersHere = await passkeyOf();
    const browser = (id: string, passkey: Passkey) => ({ id, class: 'web-cards' as const, keyStorage: 'webcrypto' as const, channelPub: 'x', passkey });
    hub.head = stateWith([browser('old', listedHere), browser('desk', elsewhere)], [browser('bea', othersHere)]);
    await controller.load();
    const record = await controller.pair(`  ${await codeFor()}\n`);
    expect(made).toEqual([{ rpId: 'site.test', exclude: [listedHere] }]);
    expect(hub.posted).toHaveLength(1);
    const judged = await judgeEntry(entryOf(hub.posted[0]), { org: ORG, member: MEMBER, k: K, class: 'web-cards', listed: new Set() });
    expect(judged).toEqual({ ok: true, device: { id: record.deviceId, class: 'web-cards', keyStorage: 'webcrypto', channelPub: record.channelPub, passkey: record.passkey } });
    expect(record.channelKey.extractable).toBe(false);
    expect(record.deviceId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(record.state.kind).toBe('pending');
    expect(await store.load(ORG)).toBe(record);
    const view = controller.view();
    expect(view.record).toBe(record);
    expect(view.fingerprint).toBe(await pairingFingerprint(ORG, MEMBER, (judged as { device: Parameters<typeof pairingFingerprint>[2] }).device));
    expect(view.fingerprint).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
  });

  it('reads listed once the head lists the entry as posted, and removed once a head drops it', async () => {
    const { hub, controller } = setup();
    await controller.load();
    const record = await controller.pair(await codeFor());
    const listed = { id: record.deviceId, class: 'web-cards' as const, keyStorage: 'webcrypto' as const, channelPub: record.channelPub, passkey: record.passkey };
    // Listed with another passkey under its id is not this entry.
    hub.head = stateWith([{ ...listed, passkey: await passkeyOf() }]);
    await controller.check();
    expect(controller.view().record?.state.kind).toBe('pending');
    hub.head = stateWith([{ ...listed, endorsement: { kid: 'k', sig: 's' } } as never]);
    await controller.check();
    expect(controller.view().record?.state).toEqual({ kind: 'listed' });
    hub.head = stateWith([]);
    await controller.sync();
    expect(controller.view().record?.state).toEqual({ kind: 'removed' });
  });

  it('a pending pairing whose time passed reads expired with the hub unreachable, and a new code pairs again', async () => {
    let now = Date.now();
    const { hub, controller } = setup({ now: () => now });
    await controller.load();
    await controller.pair(await codeFor());
    hub.head = 'unreachable';
    now += 700_000;
    await controller.check();
    expect(controller.view().record?.state).toEqual({ kind: 'expired' });
    hub.head = null;
    const again = await controller.pair(await codeFor());
    expect(again.state.kind).toBe('pending');
    expect(hub.posted).toHaveLength(2);
  });

  it('refuses a second pairing over a listed device until it is forgotten, and over a removed one the same', async () => {
    const { hub, store, controller, createPasskey } = setup();
    await controller.load();
    const record = await controller.pair(await codeFor());
    const listed = { id: record.deviceId, class: 'web-cards' as const, keyStorage: 'webcrypto' as const, channelPub: record.channelPub, passkey: record.passkey };
    hub.head = stateWith([listed]);
    await controller.check();
    await expect(controller.pair(await codeFor())).rejects.toThrow(new PairingError('This browser is paired already. Tap “Forget this pairing”, then pair again.'));
    hub.head = stateWith([]);
    await controller.sync();
    await expect(controller.pair(await codeFor())).rejects.toThrow(/removed this browser from the org\. Tap “Forget this pairing”, then pair again/);
    expect(createPasskey).toHaveBeenCalledTimes(1);
    await controller.forget();
    expect(await store.load(ORG)).toBeNull();
    expect(controller.view()).toEqual({ loaded: true, record: null, fingerprint: null, foreign: false });
    await controller.pair(await codeFor());
    expect(createPasskey).toHaveBeenCalledTimes(2);
  });

  it('holds another member’s record for nothing: it is said, no pairing starts over it, and Forget clears it', async () => {
    const store = memoryDeviceStore();
    const first = setup({ store });
    await first.controller.load();
    await first.controller.pair(await codeFor());
    const other: Me = { ...ME, member: { ...ME.member, id: OTHER_MEMBER, email: 'bea@example.com' } };
    const { controller, hub } = setup({ store, me: other });
    hub.head = 'unreachable';
    await controller.load();
    expect(controller.view()).toEqual({ loaded: true, record: null, fingerprint: null, foreign: true });
    await expect(controller.pair(await codeFor({ member: OTHER_MEMBER }))).rejects.toThrow(/another account’s pairing/);
    await controller.forget();
    expect(controller.view()).toEqual({ loaded: true, record: null, fingerprint: null, foreign: false });
    expect(await store.load(ORG)).toBeNull();
  });

  it('reads the head every five seconds while pending, and stops once it is listed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // Each step's reads and digests are real promises: they finish on the real clock, which is not faked.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const { hub, controller } = setup();
    const reads = vi.spyOn(hub, 'orgState');
    await controller.load();
    const record = await controller.pair(await codeFor());
    reads.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(reads).toHaveBeenCalledTimes(1);
    hub.head = stateWith([{ id: record.deviceId, class: 'web-cards', keyStorage: 'webcrypto', channelPub: record.channelPub, passkey: record.passkey }]);
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(controller.view().record?.state).toEqual({ kind: 'listed' });
    await vi.advanceTimersByTimeAsync(20_000);
    await settle();
    expect(reads).toHaveBeenCalledTimes(2);
  });
});
