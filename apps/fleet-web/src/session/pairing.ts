// Pairing this browser at a Mac (the Fleet View composite's D10; docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-
// web.md, M3). Lifted from apps/desk-web/src/cards/register.ts's controller, cut to pairing: no org store, no sheet keys.
//
// The Mac makes a code carrying the hub, the org, the member, the org's root pins and a secret `k`. Pasted here, it is
// checked before anything is made: its hub against the hub this site's Worker is bound to (`SiteInfo.hub`, where desk-web
// compares the page's own origin), its org and member against who Access signed in (`GET /api/me`). Then the browser
// makes its passkey (the site's host its relying party, the member's passkeys the head already lists here excluded) and a
// channel key it cannot export, and posts the entry with its MAC under `k` to the hub's pending list. Both screens show
// the entry's fingerprint, which the owner compares before the Mac approves. The page then reads the hub's head every 5 s
// until it lists the entry as posted. It keeps no org state of its own: nothing it does rests on that state (the hub
// checks the sign-in, every machine every press), so a hub that lied here would gain only a sign-in that fails.
import { base64urlDecode, base64urlEncode, canonicalize, decodePairingCode, generateSigningKey, pairingFingerprint, pairingMac, type Passkey } from 'org-protocol';
import type { SiteInfo } from '../../worker/site-info';
import { deviceEntry, deviceStateIn, type DeviceStore, type PairedDevice } from './device';
import type { Me, PairingHub } from './hub';

/** How often a pending device reads the hub's head while it waits for the Mac. */
export const PENDING_POLL_MS = 5000;

/** A pairing refused before anything was made, or a change the browser's record would not take; its message is the page's. */
export class PairingError extends Error {}

export type PairingView = {
  loaded: boolean;
  record: PairedDevice | null;
  /** The entry's fingerprint, `xxxxx-xxxxx`, as the Mac shows it. */
  fingerprint: string | null;
  /** The record in this browser is another member's than the one Access signed in: nothing of it is used until Forget. */
  foreign: boolean;
};

export type PairingDeps = {
  site: SiteInfo;
  me: Me;
  store: DeviceStore;
  hub: PairingHub;
  createPasskey: (me: Me, rpId: string, exclude: Passkey[]) => Promise<Passkey>;
  /** The passkey's relying party: the site's own host. */
  rpId: string;
  now?: () => number;
  log?: (line: string, error?: unknown) => void;
};

const EMPTY: PairingView = { loaded: false, record: null, fingerprint: null, foreign: false };

export class PairingController {
  #view: PairingView = EMPTY;
  #record: PairedDevice | null = null;
  #foreign = false;
  #listeners = new Set<() => void>();
  #poll: ReturnType<typeof setInterval> | null = null;
  #stopped = false;
  /** Every change of the record runs here, one after the other, so nothing a judgement began persists past Forget. */
  #writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: PairingDeps) {}

  view = (): PairingView => this.#view;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  get #org(): string {
    return this.deps.me.org.id;
  }

  #now(): number {
    return (this.deps.now ?? Date.now)();
  }

  #log(line: string, error?: unknown): void {
    (this.deps.log ?? ((text, e) => console.error(`fleet: ${text}`, e)))(line, error);
  }

  #set(view: PairingView): void {
    if (this.#stopped) return;
    this.#view = view;
    for (const listener of this.#listeners) listener();
  }

  /** Reads the browser's record and, for its own member's, where the hub's head has it now. */
  async load(): Promise<void> {
    await this.#serially(async () => {
      this.#record = await this.deps.store.load(this.#org);
      this.#foreign = this.#record !== null && this.#record.member !== this.deps.me.member.id;
    });
    if (this.#foreign) return this.#set({ ...EMPTY, loaded: true, foreign: true });
    // A pending pairing whose time passed while the page was closed reads expired whether or not the hub answers.
    await this.#judge(null);
    if (this.#record !== null) {
      this.#watchPending();
      await this.sync().catch((error: unknown) => this.#log('reading the org state', error));
    }
  }

  /**
   * Pairs this browser with the code `text`: refused before anything is made while a pairing stands (but an expired
   * one), and for a code that is not one for the hub this site is backed by, Access's org and member.
   */
  async pair(text: string): Promise<PairedDevice> {
    const { me, site, rpId } = this.deps;
    const held = this.#record;
    if (this.#foreign) throw new PairingError('This browser holds another account’s pairing. Tap “Forget this pairing”, then pair again.');
    if (held !== null && held.state.kind === 'removed') throw new PairingError('A machine removed this browser from the org. Tap “Forget this pairing”, then pair again.');
    if (held !== null && held.state.kind !== 'expired') throw new PairingError('This browser is paired already. Tap “Forget this pairing”, then pair again.');
    const code = decodePairingCode(text.trim());
    if (code === null) throw new PairingError('That is not a pairing code. Copy the whole code your machine made: it starts smns-pair-v1.');
    if (code.hub !== site.hub) throw new PairingError(`That code is for the hub at ${code.hub}, not this site’s hub (${site.hub}).`);
    if (code.org !== me.org.id || code.member !== me.member.id) throw new PairingError(`That code pairs a device of another ${code.org !== me.org.id ? 'org' : 'account'}, not ${me.member.email}’s in ${me.org.name}.`);

    // The member's passkeys the head lists for this host: a browser that holds one is told so, and does not pair twice.
    const head = await this.deps.hub.orgState();
    const exclude = (head?.members.find((m) => m.id === me.member.id)?.devices ?? []).flatMap((d) => (d.passkey !== undefined && d.passkey.rpId === rpId ? [d.passkey] : []));
    const passkey = await this.deps.createPasskey(me, rpId, exclude);
    const channel = await generateSigningKey(false);
    const record: PairedDevice = {
      deviceId: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
      member: me.member.id,
      channelKey: channel.privateKey,
      channelPub: channel.pub,
      passkey,
      state: { kind: 'expired' },
    };
    const device = deviceEntry(record);
    const mac = await pairingMac(base64urlDecode(code.k), { org: code.org, member: code.member, device });
    const { id, ...fields } = device;
    const pending = await this.deps.hub.postPending({ deviceId: id, ...fields, mac });
    record.state = { kind: 'pending', expires: pending.expires };
    await this.#serially(async () => {
      if (this.#record !== held) throw new PairingError('This browser’s pairing changed while pairing (forgotten, or paired in another tab). Try again.');
      await this.deps.store.save(this.#org, record);
      this.#record = record;
    });
    await this.#publish();
    this.#watchPending();
    return record;
  }

  /** The pending poll's step: the local clock first, so an unreachable hub cannot hold a pairing open past its TTL. */
  async check(): Promise<void> {
    if (this.#foreign) return;
    await this.#judge(null);
    if (this.#record?.state.kind === 'pending') await this.sync();
  }

  /** Reads the hub's head and judges the record against it. */
  async sync(): Promise<void> {
    if (this.#record === null || this.#foreign) return;
    await this.#judge(await this.deps.hub.orgState());
  }

  /**
   * Deletes the browser's record, its channel key with it. Its entry in the org state stays until a Mac removes it, and
   * its passkey stays in the keychain, where the sign-in can still find it.
   */
  async forget(): Promise<void> {
    this.#stopPoll();
    await this.#serially(async () => {
      await this.deps.store.forget(this.#org);
      this.#record = null;
      this.#foreign = false;
    });
    this.#set({ ...EMPTY, loaded: true });
  }

  stop(): void {
    this.#stopped = true;
    this.#stopPoll();
    this.#listeners.clear();
  }

  #serially<T>(change: () => Promise<T>): Promise<T> {
    const run = this.#writes.then(change);
    this.#writes = run.catch(() => {});
    return run;
  }

  /** The record's state against `head` (null: not read) and the local clock, kept when it moved. */
  async #judge(head: Parameters<typeof deviceStateIn>[1]): Promise<void> {
    await this.#serially(async () => {
      const record = this.#record;
      if (record === null) return;
      const state = deviceStateIn(record, head, this.#now());
      if (canonicalize(state) === canonicalize(record.state)) return;
      const next = { ...record, state };
      await this.deps.store.save(this.#org, next);
      this.#record = next;
    });
    await this.#publish();
    if (this.#record?.state.kind !== 'pending') this.#stopPoll();
  }

  /** The view of the record held now; one that changed while its fingerprint was made is published as it is now. */
  async #publish(): Promise<void> {
    for (;;) {
      const record = this.#record;
      const fingerprint = record === null ? null : await pairingFingerprint(this.#org, record.member, deviceEntry(record));
      if (this.#record !== record) continue;
      return this.#set({ loaded: true, record, fingerprint, foreign: false });
    }
  }

  #watchPending(): void {
    if (this.#stopped || this.#poll !== null || this.#record?.state.kind !== 'pending') return;
    this.#poll = setInterval(() => void this.check().catch((error: unknown) => this.#log('reading the org state', error)), PENDING_POLL_MS);
  }

  #stopPoll(): void {
    if (this.#poll !== null) clearInterval(this.#poll);
    this.#poll = null;
  }
}
