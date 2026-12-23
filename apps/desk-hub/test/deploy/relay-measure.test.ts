// The test device's admin guard relay-measure writes the org state under (deploy/org-admin.ts), against the local hub: the
// admin signs only onto a chain whose genesis the configuration pins, and only as a root device the head holds.
import { join } from 'node:path';
import { stateHash, type SignedOrgState } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceEntry, OrgAdmin, type AdminDevice } from '../../deploy/org-admin.ts';
import { ADMIN, ORG, startLocalHub, type LocalHub } from '../support/local';
import { adminKeysFile, LocalPerson } from '../support/local-person';
import { genesis, signedBy } from '../support/org';

// Where the commands find the app's files (bin.ts defines it when it bundles them).
process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');

let hub: LocalHub;
let person: LocalPerson;
let device: AdminDevice;
let head: SignedOrgState;
let pinned: string;

beforeAll(async () => {
  hub = await startLocalHub();
  person = new LocalPerson(hub);
  device = (await adminKeysFile()).device;
});
afterAll(() => hub?.close());

describe('the test device as the org’s admin', () => {
  it('posts no genesis in the configuration’s own org, nor writes an org the deployment does not serve', async () => {
    await expect(OrgAdmin.open(person, { org: ORG, pinnedGenesis: 'anything' }, device, () => {})).rejects.toThrow(/serves no org state/);
    await expect(OrgAdmin.open(person, { org: 'staging-elsewhere', throwaway: true }, device, () => {})).rejects.toThrow(/serves the org org-local/);
    expect((await person.json<{ head: unknown }>('/api/org/state')).head).toBeNull();
  });

  it('signs only onto the genesis the configuration pins, as a root device the head holds', async () => {
    const A = (await person.json<{ member: { id: string } }>('/api/me')).member.id;
    const testDevice = { device: deviceEntry(device), channel: device.channel, stepUp: device.stepUp };
    head = await signedBy(await genesis(ORG, A, ADMIN, testDevice, device.recovery), testDevice);
    await person.json('/api/org/state', { body: head }, 201);
    pinned = await stateHash(head.state);

    await expect(OrgAdmin.open(person, { org: ORG, pinnedGenesis: undefined }, device, () => {})).rejects.toThrow(/pins no orgGenesis/);
    await expect(OrgAdmin.open(person, { org: ORG, pinnedGenesis: 'IYk7xTsTWsrPWYrfBSH6s5A5Fh4t11NtcuMnmrKreLc' }, device, () => {})).rejects.toThrow(/hashes to .*not the pinned/);
    const stranger = (await adminKeysFile()).device;
    await expect(OrgAdmin.open(person, { org: ORG, pinnedGenesis: pinned }, stranger, () => {})).rejects.toThrow(/does not hold device a1/);
    const admin = await OrgAdmin.open(person, { org: ORG, pinnedGenesis: pinned }, device, () => {});
    expect(admin.head.state.version).toBe(1);
  });
});
