// Whose what is kept is (RW6; 2026-12-28-rw6-wait-report.md, "What is kept, and what takes it away"), with an org's own
// signed state and certificates: a machine that a certificate names has its keys only after they were checked, and only as
// long as its delegation lasts. What becomes of a message is src/main/intents/waits.test.ts's.
import { randomBytes } from 'node:crypto';
import { generateSigningKey, memoryOrgView, signRecord, SIGNING_DOMAINS, type Certificates } from 'org-protocol';
import { afterEach, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { genesis, memberId, newDevice, successor } from '../../../test/endpoint/org-fixtures';
import { keptDisk, memoryStore } from '../../../test/support/kept-memory';
import { heldOrgSession, watchedView, type SignedIn } from '../org/session';
import { createStatedSessions } from '../sessions/stated';
import { createKept } from './index';

const SESSION = 's1';
const closers: Array<() => void> = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** An org with MINI in its state and VM by a certificate; `rival`: two live ones give it two keys. */
async function org({ rival = false } = {}) {
  const device = await newDevice('a1');
  const member = memberId();
  const id = randomBytes(16).toString('hex');
  const delegate = await generateSigningKey();
  const [MINI, VM] = [randomBytes(16).toString('base64url'), `${id}_${randomBytes(16).toString('base64url')}`] as MachineRef[] as [MachineRef, MachineRef];
  const first = await genesis('org-s', member, device, await generateSigningKey());
  const mini = await generateSigningKey();
  const expires = Date.now() + 86_400_000;
  const head = await successor(first, [device], (s) => {
    s.machines.push({ name: 'mini', ref: MINI, pub: mini.pub, owners: [member] });
    s.machineNames.push({ name: 'mini', ref: MINI });
    s.delegations.push({ id, pub: delegate.pub, prefix: 'vm-', expires: new Date(expires).toISOString(), maxUses: 10, offlineRevokeS: 0, owners: [member] });
  });
  const cert = async (machine: MachineRef, name: string) =>
    signRecord(SIGNING_DOMAINS.machineCert, { org: 'org-s', machine, name, pub: (await generateSigningKey()).pub, delegation: id, use: 1, issued: new Date().toISOString() }, delegate.privateKey, delegate.pub);
  const certificates: Certificates = { certs: [await cert(VM, 'vm-one'), ...(rival ? [await cert(VM, 'vm-one')] : [])], retirements: [] };
  const as = (deviceId: string): SignedIn => ({
    identity: { org: 'org-s', member, device: deviceId, clientClass: 'native-mac', channelKey: device.channel, build: 't', capabilities: [] },
    view: watchedView(memoryOrgView({ chain: [first, head], certificates }), () => {}),
    stepUp: { sign: async () => ({ ok: false, reason: 'cancelled' }), signActions: async () => ({ ok: false, reason: 'cancelled' }) },
    hub: null,
  });
  return { MINI, VM, as, expires };
}

async function keeping(from: Awaited<ReturnType<typeof org>>, ahead = 0) {
  const session = heldOrgSession(from.as('a1'));
  const stated = createStatedSessions({ remote: () => null, log: () => {} });
  const disk = keptDisk();
  const now = () => Date.now() + ahead;
  const kept = createKept({ dir: '/kept', ensure: async () => true, keychain: {} as never, session, account: () => 'in', loaded: Promise.resolve(), stated, remote: () => null, onRemote: () => () => {}, now, log: () => {}, store: memoryStore(disk) });
  closers.push(() => kept.stop());
  await Promise.resolve();
  const says = (machine: MachineRef, standing: { yours: boolean; mark: string | null } | null = { yours: true, mark: 'm1' }) => stated.fed(machine, SESSION, 'B', { appSessionId: SESSION, standing, conversation: { name: null, mark: null } });
  return { session, disk, kept, says };
}

it('keeps for a machine a certificate names once its key is known, and lets it go as its delegation ends, with nobody asking', async () => {
  const o = await org();
  const { disk, kept, says } = await keeping(o, o.expires - Date.now() - 1_500);
  says(o.VM);
  await vi.waitFor(() => expect(kept.under(o.VM, SESSION)).not.toBeNull());
  await kept.store.put({ kind: 'message', machine: o.VM, session: SESSION, lane: 'B', id: 'i1' }, kept.under(o.VM, SESSION)!, Buffer.from('hello'));
  expect(disk.files.size).toBe(1);
  await vi.waitFor(() => expect(disk.files.size).toBe(0), { timeout: 5_000 });
  expect(kept.under(o.VM, SESSION)).toBeNull();
});

it('keeps nothing for a machine whose name two keys claim, though it was heard', async () => {
  const o = await org({ rival: true });
  const { kept, says } = await keeping(o);
  says(o.VM);
  says(o.MINI);
  expect(kept.under(o.MINI, SESSION)).not.toBeNull(); // nobody claims that one
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(kept.under(o.VM, SESSION)).toBeNull();
});

it('lets it go at a “not yours” that is followed at once by “can’t tell”, its key still being checked', async () => {
  const o = await org();
  const { disk, kept, says } = await keeping(o);
  says(o.VM);
  await vi.waitFor(() => expect(kept.under(o.VM, SESSION)).not.toBeNull());
  await kept.store.put({ kind: 'message', machine: o.VM, session: SESSION, lane: 'B', id: 'i1' }, kept.under(o.VM, SESSION)!, Buffer.from('hello'));
  says(o.VM, { yours: false, mark: null });
  says(o.VM, null);
  await vi.waitFor(() => expect(disk.files.size).toBe(0));
});

it('takes what a machine said to one person, while its key was being checked, for nobody else’s', async () => {
  const o = await org();
  const { session, kept, says } = await keeping(o);
  says(o.VM);
  session.set(o.as('a2'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(kept.under(o.VM, SESSION)).toBeNull();
  says(o.VM);
  await vi.waitFor(() => expect(kept.under(o.VM, SESSION)).not.toBeNull());
});

it('a copy alone can back a waiting message, never a fresh write of the conversation', async () => {
  const o = await org();
  const first = await keeping(o);
  first.says(o.MINI);
  const under = first.kept.under(o.MINI, SESSION)!;
  const at = { kind: 'copy', machine: o.MINI, session: SESSION, lane: 'B' as const, id: '' };
  expect(await first.kept.store.put(at, under, Buffer.from('old'))).toBe(true);
  const next = await keeping(o);
  next.disk.files = first.disk.files;
  expect(next.kept.forWait(o.MINI, SESSION)).toEqual({ ...under, lane: 'B' });
  expect(await next.kept.store.put(at, under, Buffer.from('new'))).toBe(false);
});

it('a certificate refresh during verification wakes the offer with the current result', async () => {
  const o = await org();
  const first = await keeping(o);
  first.says(o.VM);
  await vi.waitFor(() => expect(first.kept.under(o.VM, SESSION)).not.toBeNull());
  const under = first.kept.under(o.VM, SESSION)!;
  expect(await first.kept.store.put({ kind: 'copy', machine: o.VM, session: SESSION, lane: 'B', id: '' }, under, Buffer.from('old'))).toBe(true);
  const next = await keeping(o);
  next.disk.files = first.disk.files;
  const offers: unknown[] = [];
  const check = () => offers.push(next.kept.forWait(o.VM, SESSION));
  next.kept.onChange(check);
  check();
  const current = next.session.current()!;
  const refreshed = structuredClone(current.view.certificates());
  next.session.set({ ...current, view: { ...current.view, certificates: () => refreshed } });
  expect(offers).toEqual(['machine-keys-unread', 'machine-keys-unread']);
  await vi.waitFor(() => expect(offers.at(-1)).toEqual({ ...under, lane: 'B' }));
});
