// This browser as a `web-cards` device of the org (the Fleet View composite's D10; docs/doperpowers/plans/2026-12-04-
// fleet-view-fv1-fleet-web.md, M3). Lifted from apps/desk-web/src/cards/device-store.ts and register.ts (`deviceEntry`,
// `listedIn`, `deviceStateIn`), cut to what Fleet Web keeps: no pins and no version, since the page holds no org state
// of its own; it only reads whether the hub's head lists the entry as it was posted.
//
//   none ──pair──▶ pending {expires} ──the head lists it──▶ listed ──a head drops it──▶ removed
//                        └──── its entry's TTL passes ────▶ expired
//
// The record is kept in IndexedDB's `device` store, keyed by org id. The channel key is a non-extractable P-256
// CryptoKey, kept without exposing its bytes; the passkey's private half is the authenticator's.
import { canonicalize, type B64, type Device, type MemberId, type OrgState, type Passkey } from 'org-protocol';
import { committed, done, FLEET_DB, openFleet } from './idb';

export type DeviceState = { kind: 'pending'; expires: string } | { kind: 'listed' } | { kind: 'expired' } | { kind: 'removed' };

export type PairedDevice = {
  deviceId: string;
  member: MemberId;
  /** Non-extractable, P-256, `sign`. Made, posted and kept; it signs nothing in Fleet Web (D10 keeps the class). */
  channelKey: CryptoKey;
  /** The channel key's public point, uncompressed, base64url. */
  channelPub: B64;
  passkey: Passkey;
  state: DeviceState;
};

export interface DeviceStore {
  load(org: string): Promise<PairedDevice | null>;
  save(org: string, record: PairedDevice): Promise<void>;
  forget(org: string): Promise<void>;
}

/** The entry as the browser posts it and the state will list it, before its endorsement. */
export function deviceEntry(record: Pick<PairedDevice, 'deviceId' | 'channelPub' | 'passkey'>): Omit<Device, 'endorsement'> {
  return { id: record.deviceId, class: 'web-cards', keyStorage: 'webcrypto', channelPub: record.channelPub, passkey: record.passkey };
}

/** Whether `state` lists the device under its member exactly as it was posted (its endorsement aside). */
export function listedIn(record: PairedDevice, state: OrgState): boolean {
  const entry = state.members.find((m) => m.id === record.member)?.devices.find((d) => d.id === record.deviceId);
  if (entry === undefined) return false;
  const listed: Partial<Device> = { ...entry };
  delete listed.endorsement;
  return canonicalize(listed) === canonicalize(deviceEntry(record));
}

/** The device's state once `head` (null when it was not read) is the hub's, at `now`. */
export function deviceStateIn(record: PairedDevice, head: OrgState | null, now: number): DeviceState {
  if (head !== null && listedIn(record, head)) return { kind: 'listed' };
  const was = record.state;
  if (was.kind === 'listed' && head !== null) return { kind: 'removed' };
  if (was.kind === 'pending' && now >= Date.parse(was.expires)) return { kind: 'expired' };
  return was;
}

/** Whether `value` is a record this code wrote: anything else stored under the org is read as no device. */
function isPairedDevice(value: unknown): value is PairedDevice {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Partial<PairedDevice>;
  return (
    typeof r.deviceId === 'string' &&
    typeof r.member === 'string' &&
    r.channelKey instanceof CryptoKey &&
    !r.channelKey.extractable &&
    typeof r.channelPub === 'string' &&
    typeof r.passkey === 'object' &&
    r.passkey !== null &&
    typeof r.state === 'object' &&
    r.state !== null
  );
}

export function idbDeviceStore(): DeviceStore {
  return {
    async load(org) {
      const db = await openFleet();
      const value: unknown = await done(db.transaction(FLEET_DB.device).objectStore(FLEET_DB.device).get(org));
      return isPairedDevice(value) ? value : null;
    },
    async save(org, record) {
      const tx = (await openFleet()).transaction(FLEET_DB.device, 'readwrite');
      tx.objectStore(FLEET_DB.device).put(record, org);
      await committed(tx);
    },
    async forget(org) {
      const tx = (await openFleet()).transaction(FLEET_DB.device, 'readwrite');
      tx.objectStore(FLEET_DB.device).delete(org);
      await committed(tx);
    },
  };
}

export function memoryDeviceStore(): DeviceStore {
  const records = new Map<string, PairedDevice>();
  return {
    load: async (org) => records.get(org) ?? null,
    save: async (org, record) => void records.set(org, record),
    forget: async (org) => void records.delete(org),
  };
}
