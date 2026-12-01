// The device's part of the app (P5 O13 M3), started once the member is known: the device record and the org store
// read from IndexedDB, the registry socket opened as an app's while a device record exists (its `state` notices to the
// org store's pinned sync, its listings to the listings store), and the push subscription handed to the hub again,
// bound to the device while the head lists it, at start and whenever the device's state moves. While the head lists
// the device, the cut-over machines are watched (watch.ts): each one's Machine socket open for the hub's presence, the
// cards board drawn from it and the listings (M5).
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md V23a, §Q6): the device's part
// runs only for the signed-in member. A record in this browser that is another member's starts nothing (no channel, no
// board, no cards, no sheet) and its sheet keys go at once; the Device panel offers to forget it (register.ts). For this
// member's record, every sheet key of another member or another pairing goes before anything is drawn (`sweepSheets`).
//
// `window.deskDevice()` answers what the device holds, for a scripted read (the browser suites): its state, the head's
// version, and the sessions listed. Nothing it answers is a key: the record's channel key is a CryptoKey no script reads.
import type { Listing } from 'org-protocol';
import type { Me } from '../hub/me';
import { bindPushDevice } from '../push/bound-device';
import { recordPushOutcome } from '../push/outcome';
import { browserPushEnv, resyncPush } from '../push/device';
import { registerServiceWorker } from '../pwa/service-worker';
import { gridApp } from '../state/grid';
import type { AppFrames } from '../hub/grid-client';
import { createCardsPasskey } from './cards-passkey';
import { socketFor } from './client';
import { idbDeviceStore } from './device-store';
import { browserDeviceHub } from './hub';
import { ListingsStore } from './listings-store';
import { activateOrgStore, idbOrgPersistence, OrgStore } from './org-store';
import { activateDevice, DeviceController, deviceController, resetDevice, useDevice } from './register';
import { sweepSheets } from './sheet-keys';
import { watchCards } from './watch';

let listings: ListingsStore | null = null;
let orgState: OrgStore | null = null;

/** The verified listings store of the app's device (the cards list's, M5); null before the app starts it. */
export const listingsStore = (): ListingsStore | null => listings;

/** The org state the app's device holds (its head and certificates, for a landing's listing, M5); null before it starts. */
export const deviceOrgStore = (): OrgStore | null => orgState;

export type DeviceReadout = { state: string | null; deviceId: string | null; version: number | null; listings: Array<{ machine: string; session: string; revision: number; title: string }> };

declare global {
  interface Window {
    deskDevice?: () => DeviceReadout;
  }
}

export function startDevice(me: Me): () => void {
  const org = me.org.id;
  // Nothing of a member before stays drawn while this one's record loads
  resetDevice();
  const orgStore = new OrgStore(org, { persistence: idbOrgPersistence(), source: browserDeviceHub.orgState });
  const controller = new DeviceController({ org, member: me.member.id, store: idbDeviceStore(), orgStore, hub: browserDeviceHub, passkey: createCardsPasskey, origin: location.origin, rpId: location.hostname });
  const store = new ListingsStore({
    org: () => (orgStore.ready ? { head: orgStore.head(), certificates: orgStore.certificates() } : null),
    resolve: async (ref) => void (await controller.refresh(ref)),
  });
  activateOrgStore(orgStore);
  activateDevice(controller);
  listings = store;
  orgState = orgStore;
  const offOrg = orgStore.onChange(() => void store.orgChanged());
  const frames: AppFrames = {
    opened: () => store.opened(),
    state: (frame) => controller.noticed(frame.version),
    listings: (frame) => void store.page(frame.records, frame.last),
    listing: (frame) => void store.listing(frame.record),
  };

  // What a push subscription is bound to follows the device: handed over again at start, then at each move. The cut-over
  // machines are watched while the head lists the device.
  let bound: string | undefined;
  let unwatch: (() => void) | null = null;
  let swept: string | null = null;
  const offView = useDevice.subscribe((published) => {
    // A record of another member is none of this start's (V23a): it watches, binds and sweeps nothing for it
    const view = published.record !== null && published.record.member !== me.member.id ? { ...published, record: null } : published;
    const pairing = view.record === null ? null : `${view.record.member}.${view.record.deviceId}`;
    if (view.record !== null && pairing !== swept) sweepSheets(view.record.member, view.record.deviceId);
    swept = pairing;
    gridApp(view.record === null ? null : frames);
    if (view.record === null) store.clear();
    const listed = view.record?.state.kind === 'listed' && orgStore.ready;
    if (listed && unwatch === null) unwatch = watchCards({ member: view.record!.member, org: orgStore, listings: store, socketFor: (ref) => socketFor(ref) });
    else if (!listed && unwatch !== null) {
      unwatch();
      unwatch = null;
    }
    const now = view.record === null ? '' : `${view.record.deviceId} ${view.record.state.kind}`;
    if (!view.loaded || now === bound) return;
    bound = now;
    bindPushDevice(view.record?.state.kind === 'listed' ? view.record.deviceId : null);
    void recordPushOutcome(resyncPush(browserPushEnv(registerServiceWorker())));
  });
  void controller.load().catch((error: unknown) => {
    console.error('desk: reading the device', error);
    useDevice.setState({ loaded: true });
  });

  window.deskDevice = () => {
    const { record, head } = useDevice.getState();
    const listed = [...store.listings().values()].map(({ body }: { body: Listing }) => ({ machine: body.machine, session: body.session, revision: body.revision, title: body.fields.title }));
    return { state: record?.state.kind ?? null, deviceId: record?.deviceId ?? null, version: head?.version ?? null, listings: listed };
  };
  return () => {
    offView();
    unwatch?.();
    offOrg();
    gridApp(null);
    bindPushDevice(null);
    activateDevice(null);
    activateOrgStore(null);
    if (listings === store) listings = null;
    if (orgState === orgStore) orgState = null;
    delete window.deskDevice;
  };
}

/** Re-reads the org state for `reason` (the cards view's opening, a push landing: at most once a minute each). */
export function refreshOrg(reason: string): void {
  void deviceController()?.refresh(reason);
}
