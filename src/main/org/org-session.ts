// The app's production org session (P5 O8 M1, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M1 and
// Interfaces §A): this profile signed in to the person's org from a pairing code, as O7's `OrgSession` (session.ts, O7
// §B) for the RL2 links and as `org.*`'s service for the Org section.
//
// - Registration: Access's login (access-login.ts), `/api/me` naming the code's org and member, the device keys made
//   here for the first time on this profile, the chain from genesis verified against the code's pins, the entry posted
//   with the code's MAC and its fingerprint shown, then the approving device's successor. Files are written last, in
//   the order chain.json, access.json, registration.json: until the registration file lands, the profile reads `none`.
// - Being signed in is the registration plus the held head listing this device under its member with this profile's
//   keys. The Access token gates only the hub: an ended token sets `hub` to null and leaves the links on their direct
//   carrier. A hub that stops admitting the member (a `4403` close, `403 not-a-member`) reads `denied` and changes no
//   trust state: only a verified head does.
// - Following the hub: the Registry feed (registry-feed.ts) is attached; at its open and at each announced version above
//   the held head the session reads the chain since the head and adopts it (held.ts), and every CERTS_REFRESH_MS it
//   reads the head, the transitions and the certificates.
// - Sign-out's commit point is the `signedOut` marker in registration.json, written before access.json is deleted; a
//   registration with no readable access.json also reads signed out, so a failed marker write that still removes the
//   token starts signed out. A running attempt is fenced by a generation counter that cancel and sign-out advance.
// - One commit queue carries every write of registration.json and access.json and every change of the held chain's trust
//   (`commit`): each operation takes the registration as it stands at its turn and checks its fence there, so no write
//   lands a snapshot another has outdated, and none queued before a sign-out lands after it.
// - A profile that never signs in has no keys, no `<userData>/org/` and makes no request.
//
// M3 (the app as the org's signer; M3's Decisions, Interfaces §K) composes over the session, once a registration is held:
// the signing store (signing-store.ts, signing.json's one writer, over this commit queue; its registration flag written
// in the queue's turn), the signer (signer.ts, settled at start and at each feed open), the weekly asking (weekly.ts)
// and the direct deliveries (deliveries.ts), all on the held view; the status carries their `signer` part. And `rekey`:
// new keys registered with a fresh pairing code beside the old device, then promoted in one recoverable transaction in
// the commit queue (registration.json's `rekey` intent, the two renames, the new device id), fenced by the attempt's
// generation until the intent is on disk and irreversible from then; the load replays an intent a crash cut off before
// the missing-keys check. The old device's retired key file is destroyed once the held head lists neither of its keys.
//
// M4a (the Org page; M4a's Decisions, Interfaces §M) reads and acts through the same parts: `view` reads the held head
// (view.ts); `preview` composes a change on a fresh draft of it (edits.ts) and runs the checks, naming what it shows by a
// digest of `{change, lines, warnings}`; `change` signs only under that digest, composed again on the head the signer
// drafts from, as `revokeSuperseded` does. The pairing (pairing.ts) is this Mac as the approving device, through the
// signer, never beside another attempt. A refusal on the status names the attempt it ended (`refused.attempt`).
// `close` fences every writer under `org/` and joins it (`shut`), so nothing is written there once it resolves.
//
// M7a (the project channel; Interfaces §N) composes the channels (channel/channel.ts) over the session: each project a
// tab shows reads the hub's Project socket while `current()` has a hub, verifies against the held head, and writes its
// cache under `org/channel/` through the commit queue; `close` stops them with its fence, joins their work, and lets
// their final snapshots into the queue before its tail. M7b: each channel reads every machine's to-human entries too
// (channel/machines.ts), this Mac's spine and the RL2 links main injects (`channelMachines`), cached beside the log's.
//
// M4b (machines; M4b's Decisions, Interfaces §R): the machine changes go through `preview` and `change` as the people's
// do, with the held certificates (a certified machine is its delegation's) and this Mac's own machine ref (`local`), but
// `machine.add` and `machine.replace`, which only an enrollment composes from the key it checked (enroll.ts, a part as
// the pairing is). A `machine.drop`'s slot carries the machine's hub row, which is deleted once the signer settles that
// very state (at once, at a later settle, or at a start after a relaunch; never for a discarded or forked proposal, nor
// once the held head lists the name again). The delete reads the hub's rows first: a row holding the drop's posted key
// is deleted under that key (the hub's precondition), one that posted none by name, one holding another key is left as
// another machine's, and an absent one is gone. A delete that fails leaves its name on the status (`hubRowsLeft`) for
// `dropRetry`, which calls the route alone. The grants (grants.ts; `org.grants.*`) are a part too: signed with this
// device's step-up key through its record signer, kept in grants.json (grants-store.ts, a writer under this commit queue
// that fails closed by registration.json's `grants` mark), delivered through this Mac's local door or a machine's link,
// each operation fenced by the sign-in it began under (`signIns`), sent again at each feed open and link up, and joined
// by `close()` with the parts.
//
// M4c (delegations; Interfaces §S): `delegation.add` is the create transaction's alone (delegations.ts, a part as the
// enrollment is), whose minted token, key pair and code live in its run's memory and gcloud's stdin, dropped at a
// sign-out and at `close`; a Discard's marker revokes an unsent delegation's hub key; the signer's settlement runs a
// renewal's and a drop's hub half; the view joins the head, the pending slot and the hub's key list.
//
// Electron-free: the browser opener, the step-up signer, the state signer, focus, notifications and the RL2 links are
// injected from main.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  advanceHead,
  base64urlDecode,
  base64urlEncode,
  canonicalize,
  decodePairingCode,
  isSignedOrgState,
  keyId,
  machineNameKey,
  pairingFingerprint,
  pairingMac,
  stateHash,
  verifyPinnedChain,
  type Certificates,
  type Device,
  type OrgPins,
  type OrgState,
  type PairingCode,
  type RootTransition,
  type Signed,
  type SignedOrgState,
} from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import type {
  ChannelAnswer,
  ChannelChanged,
  ChannelSendResult,
  DelegationCreateInput,
  DelegationResult,
  DelegationRewriteInput,
  DiscardResult,
  GrantRegrantResult,
  GrantSetResult,
  GrantsView,
  DropRetryResult,
  HubHalfResult,
  HubKeysRead,
  EnrollCancelResult,
  EnrollEffect,
  EnrollEndResult,
  EnrollStartResult,
  OrgAttempt,
  OrgChange,
  OrgRefusal,
  OrgSignerStatus,
  OrgStatus,
  OrgView,
  PairStartResult,
  PreviewResult,
  SignResult,
} from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import {
  createNextDeviceKeys,
  destroyRetiredDeviceKeys,
  deviceKeyIds,
  DeviceKeysError,
  discardNextDeviceKeys,
  findDeviceKeys,
  loadDeviceKeys,
  promoteNextDeviceKeys,
  type DeviceKeyIds,
  type DeviceKeys,
  type DeviceKeysDeps,
} from '../device/keys';
import type { HeldOrgView, RecordSigner, StateSigner } from '../device/step-up';
import { DEVICE_CAPABILITIES } from '../machines/remote/capabilities';
import type { Reach } from '../net/reach';
import type { WakeSource } from '../net/wake';
import { cloudflareLoginTransfer, hubAdmission, hubHeaders, standinLogin, tokenClaims, AccessLoginError, type AccessLogin, type HubCredential } from './access-login';
import {
  ACCESS_FILE,
  isAccessFile,
  isRegistrationFile,
  orgFiles,
  REGISTRATION_FILE,
  type AccessFile,
  type Anchor,
  type HubRow,
  type OrgFiles,
  type RegistrationFile,
  type Unsent,
} from './files';
import { channelStore } from './channel/cache';
import { createChannels } from './channel/channel';
import { createChannelMachines, machinesStore, type ChannelMachinesDeps } from './channel/machines';
import type { ProjectSocketDeps } from './channel/project-socket';
import { checkSuccessor, describeHolder, supersededRevocations, type Finding, type SupersededOffer } from './checks';
import { createDeliveries, createHeadPush, type Deliveries, type DeliveryLink } from './deliveries';
import { createDelegations } from './delegations';
import { composeChange, normalizeChange, type ChangeEdit, type EditSelf } from './edits';
import { rereadFrom, startHeldOrg, type HeldOrg } from './held';
import { hubClient, type HubClient, type HubResult, type Me, type ProvisioningKeyRoutes, type Served } from './hub-client';
import { createEnrollment, type EnrollInput } from './enroll';
import { createOwnAttempts } from './own-attempts';
import { createEnrollPort, type EnrollPort } from './enroll-port';
import { createGrants, type GrantDoor, type GrantLink } from './grants';
import type { DepartureStore } from '../machines/departures';
import { createGrantsStore, type GrantsStore } from './grants-store';
import { createPairing } from './pairing';
import type { ProvisioningSecretStore } from './provisioning-secret-store';
import type { RegistryFeedHooks } from './registry-feed';
import type { OrgSession, SignedIn } from './session';
import type { SecretStore } from './secret-store';
import { createOrgSigner, isRaceRefusal, RefusedEdit, StaleEdit, successorDraft, supersededEdit, type OrgSigner, type SignOutcome } from './signer';
import { createSigningStore, waitingStateLists, type SigningStore } from './signing-store';
import { orgTiming, type OrgTiming } from './timing';
import { orgView } from './view';
import { startWeekly, type Weekly } from './weekly';

export interface OrgSessionService extends OrgSession {
  status(): OrgStatus;
  onStatus(listener: (status: OrgStatus) => void): () => void;
  /** Starts; progress and the outcome arrive as statuses. A code for the held registration's org is a sign-in. */
  register(code: string): OrgAttempt;
  /** A held registration: the login transfer alone. */
  signIn(): OrgAttempt;
  /** Only in `held-chain`; else refused `busy`. */
  reanchor(code: string): OrgAttempt;
  cancel(): void;
  signOut(): Promise<void>;
  /** The feed's notices: open, close, state, removed, credentials ended. */
  attach(feed: RegistryFeedHooks): () => void;
  close(): Promise<void>;
  /** Resolves once the files read at startup are read (the tests' and main's wait; nothing needs it). */
  readonly loaded: Promise<void>;
  /** M3: "Re-sign now": the no-change successor, signed at once (Touch ID asks). */
  resign(): Promise<SignResult>;
  /**
   * M3: one successor carrying the superseded states' revocations the recovered line lost (P5 Decision Log 30), signed
   * only while the offer is the one the owner confirmed (`offer`, the status's `offer.digest`); else refused `stale`.
   */
  revokeSuperseded(offer: string): Promise<SignResult>;
  /** M3: new keys, registered with a fresh pairing code beside the old device; offered unmarked or removed. */
  rekey(code: string): OrgAttempt;
  /** M3: the pending slot abandoned, on the owner's confirmation of the proposal `hash` names, while the hub's chain doesn't hold it. */
  discardPending(confirmed: true, hash: string): Promise<DiscardResult>;
  /** M3: a fresh signing.json, on the owner's confirmation, in `problem: 'signing'` only. */
  resetSigning(confirmed: true): Promise<void>;
  /** M4a: the Org page's reading of the held head; null unless a registration holds a verified head. */
  view(): Promise<OrgView | null>;
  /** M4a: what `change` would sign on a fresh draft of the held head, with the checks' warnings and the digest naming them. */
  preview(change: OrgChange): Promise<PreviewResult>;
  /** M4a: `change` signed, composed again on the head the signer drafts from, only while its digest is the one shown. */
  change(change: OrgChange, digest: string): Promise<SignResult>;
  /** M4a: a pairing this Mac approves (pairing.ts); the code is in this answer alone. */
  pairStart(input: { member: string; class: 'native-mac' | 'web-cards' }): PairStartResult;
  pairApprove(input: { generation: number; digest: string }): Promise<SignResult>;
  pairCancel(): void;
  /** M4b: an enrollment this Mac runs (enroll.ts); the code is in this answer alone. */
  /** `asker`: the window that sent it (enroll.ts's `start`). */
  enrollStart(input: EnrollInput, asker: ClientId): Promise<EnrollStartResult>;
  /** RW11 H3: an enrollment under way ended by hand, and what a listed machine's new key would interrupt. */
  enrollEnd(input: { id: string }): Promise<EnrollEndResult>;
  enrollEffect(input: { ref: string }): Promise<EnrollEffect>;
  enrollApprove(input: { generation: number; digest: string }): Promise<SignResult>;
  /** A window's cancel of the enrollment it owns (enroll.ts's `cancelRun`). */
  enrollCancel(input: { generation: number | null }, asker: ClientId): EnrollCancelResult;
  /** Board ticket 934 (Add machine over SSH): the same enrollment as the SSH run takes it, its owner `ssh` (enroll-port.ts). */
  enrollPort(): EnrollPort;
  /** M4b: a dropped machine's hub row deleted again (`hubRowsLeft`), the route alone. */
  dropRetry(name: string): Promise<DropRetryResult>;
  /** M4c: the create transaction (delegations.ts): the one Touch ID; the code goes from here to Secret Manager alone. */
  delegationCreate(input: DelegationCreateInput): Promise<DelegationResult>;
  /** M4c: "Write the code again" for this run's unsent delegation, while it is the run, delegation and slot named. */
  delegationRewrite(input: DelegationRewriteInput): Promise<DelegationResult>;
  /** M4c: the hub's key list read now (Retry after a failed read), under this sign-in; the list's state after it. */
  delegationReadKeys(): Promise<HubKeysRead>;
  /** M4c: renew's hub half again, the route alone. */
  delegationRenewHub(id: string): Promise<HubHalfResult>;
  /** M4c: drop's hub half again, or a stray key's Revoke, the route alone. */
  delegationRevokeHub(id: string): Promise<HubHalfResult>;
  /** M4b: a machine's grants (grants.ts): the ledger's word, this Mac's pending ones, and the missing ones. */
  grantsView(input: { ref: string }): Promise<GrantsView>;
  /** RW11 H3: what this session keeps of the org's other machines, told when one is removed or enrolled again. */
  readonly departures: readonly DepartureStore[];
  /** M4b: a member's rights on a machine granted, changed or withdrawn (`rights: []`), behind one confirmation. */
  grantsSet(input: { ref: string; member: string; rights: readonly ('spawn' | 'shell' | 'machine-admin')[] }): Promise<GrantSetResult>;
  /** M4b: every missing grant on a machine signed again under one confirmation, while they are the ones shown (`digest`). */
  grantsRegrant(input: { ref: string; digest: string }): Promise<GrantRegrantResult>;
  /** M4b: `org.grants.changed`, a machine's grants moved. */
  onGrants(listener: (ref: string) => void): () => void;
  /** M7a: a tab shows the project's channel (`org.channel.open`). */
  channelOpen(project: string): Promise<ChannelAnswer>;
  /** M7a: a tab no longer shows it (`org.channel.close`); released 30 s after the last. */
  channelRelease(project: string): void;
  /** M7a: the owner's words (`org.channel.send`). */
  channelSend(project: string, text: string): Promise<ChannelSendResult>;
  /** M7a: an open channel's whole answer, coalesced (`org.channel.changed`). */
  onChannel(listener: (changed: ChannelChanged) => void): () => void;
}

/** M3: what the signer needs of main, injected so this module stays Electron-free. Without it nothing is signed. */
export type OrgSigningDeps = {
  /** The device module's state signer over these keys' step-up key (step-up.ts's `createStateSigner`: Touch ID first). */
  stateSigner(keys: DeviceKeys): Promise<StateSigner>;
  /** An app window has focus. */
  focused(): boolean;
  /** An app window gained focus (`browser-window-focus`): the weekly successor's moment to ask. */
  onFocus(listener: () => void): () => void;
  /** One notification (`clientPort.notify`), whose click brings the app to the front. */
  notify(text: string): void;
  /** O7's RL2 roster (`Machines.onRemote`) and its links (`Machines.remote`), for the direct deliveries. */
  roster(): readonly MachineRef[];
  onRoster(listener: () => void): () => void;
  link(ref: MachineRef): DeliveryLink | null;
};

/** M4b: what the grants need of main: the record signer over this profile's step-up key, the local door, the links. */
export type OrgGrantsDeps = {
  /** The device module's record signer (step-up.ts's `createRecordSigner`: Touch ID first). */
  recordSigner(keys: DeviceKeys): Promise<RecordSigner>;
  /** This Mac's own endpoint's local door (mawsd's `endpoint.local.act` and `endpoint.local.grants`). */
  door: GrantDoor;
  /** O7's RL2 roster and its links (`Machines.onRemote`, `Machines.remote`). */
  roster(): readonly MachineRef[];
  onRoster(listener: () => void): () => void;
  link(ref: MachineRef): GrantLink | null;
};

/** M3: the key files a rekey moves (src/main/device/keys.ts's; tests inject one that pauses between its steps). */
export type DeviceKeyFiles = {
  createNext(profile: string, deps: DeviceKeysDeps): Promise<DeviceKeys>;
  discardNext(profile: string): Promise<void>;
  promote(profile: string): Promise<void>;
  destroyRetired(profile: string): Promise<void>;
  find(profile: string, device: string): Promise<'current' | 'next' | null>;
  retired(profile: string): Promise<DeviceKeyIds | null>;
};

export interface OrgSessionDeps {
  userData: string;
  build: string;
  packaged: boolean;
  /** MAWS_DEV_STANDIN_USER, honoured unpackaged only. */
  env: NodeJS.ProcessEnv;
  /** main's openExternalUrl. */
  openExternal(url: string): boolean;
  /** `org`: the head the session holds, read at each signature (P5 O7 M10 B: an owned machine's spawn is signed unasked). */
  stepUp(keys: DeviceKeys, device: { org: string; device: string }, org: HeldOrgView): SignedIn['stepUp'];
  /** Tests inject one with excludeFromBackup stubbed. */
  loadKeys?: typeof loadDeviceKeys;
  excludeFromBackup?(path: string): Promise<boolean>;
  /** The Access login; the transfer by default (the stand-in is chosen by the code's hub). */
  login?: AccessLogin;
  fetch?: typeof fetch;
  /** Tests inject files whose writes fail. */
  files?: OrgFiles;
  /** M3's signer; main always passes it. */
  signing?: OrgSigningDeps;
  /** M3: the rekey's key files; keys.ts's by default. */
  keyFiles?: Partial<DeviceKeyFiles>;
  /** M7a: the channels' Project socket; `ws` by default (tests inject one). */
  channelSocket?: ProjectSocketDeps['socket'];
  /** P5 O15 M2b §G: the profile's wake source and reach, handed to every channel's socket; none: no wake is heard. */
  wake?: WakeSource;
  reach?: Reach;
  /** M4b: this Mac's own machine ref, which a drop refuses (`this-machine`) and whose grants go through the local door: main's `machine.identity`. */
  local?: MachineRef;
  /** M4b: the grants' signer, door and links; without it no grant is read or signed. */
  grants?: OrgGrantsDeps;
  /**
   * M4c: the provisioning code's custody (secret-store.ts, gcloud resolved through the login shell's PATH) and its
   * destination (`<profile>/provisioning-secret.json`); without it every create refuses `secret-store`.
   */
  delegations?: { secrets: SecretStore; destination: ProvisioningSecretStore };
  /** M7b: this Mac's spine and the RL2 roster's links, for every machine's to-human entries; without it, none are read. */
  channelMachines?: Omit<ChannelMachinesDeps, 'session' | 'store' | 'commit' | 'timing' | 'now' | 'log'>;
  now?(): number;
  timing?: Partial<OrgTiming>;
  log(line: string): void;
}

type HubAccessState = Extract<OrgStatus, { state: 'registered' }>['hubAccess'];
type Problem = Extract<OrgStatus, { state: 'registered' }>['problem'];
type Registering = { step: 'browser' | 'checking' | 'approval'; org: string; hub: string; fingerprint: string | null; expires: string | null };
type Rekeying = NonNullable<NonNullable<OrgSignerStatus>['rekeying']>;
/** What the status and the signer read of this profile's keys, computed once per key set. */
type KeyFacts = { channelKid: string; stepUpKid: string; fingerprint: string };
/** M3's parts, composed once a registration is held. */
type Composed = { store: SigningStore; signer: OrgSigner; deliveries: Deliveries; weekly: Weekly; offs: Array<() => void> };
const DAY_MS = 86_400_000;
/** A cancel by its generation names no window (the window only picks a start out by its asker). */
const BY_GENERATION = '' as ClientId;

/** A refusal thrown inside an attempt; anything else thrown is reported as `hub`. */
class Refusal extends Error {
  constructor(readonly refusal: OrgRefusal) {
    super(refusal.code);
  }
}
function refuse(code: OrgRefusal['code'], detail?: string): never {
  throw new Refusal(detail === undefined ? { code } : { code, detail });
}
class Fenced extends Error {}

const MAX_TIMER_MS = 2 ** 31 - 1;

/** The same registration as trust goes: this device of this member in this org, holding the same anchor and pins. */
const sameTrust = (a: RegistrationFile, b: RegistrationFile): boolean =>
  a.hub === b.hub && a.org === b.org && a.member.id === b.member.id && a.device === b.device && canonicalize(a.anchor) === canonicalize(b.anchor) && canonicalize(a.pins) === canonicalize(b.pins);

/** The device entry this profile's keys make: its id is the channel key's id, so it changes exactly when the keys do. */
async function deviceEntry(keys: DeviceKeys): Promise<Omit<Device, 'endorsement'>> {
  return { id: await keyId(keys.channel.pub), class: 'native-mac', keyStorage: 'software', channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub };
}

/** Whether `head` lists `device` under `member` with exactly these keys. */
function lists(head: SignedOrgState, member: string, device: { id: string; channelPub: string; stepUpPub?: string }): boolean {
  const listed = head.state.members.find((m) => m.id === member)?.devices.find((d) => d.id === device.id);
  return listed !== undefined && listed.class === 'native-mac' && listed.channelPub === device.channelPub && listed.stepUpPub === device.stepUpPub;
}

/** Whether `head` lists either key of `ids` (or its device id) as a current device key. */
function keysCurrent(head: SignedOrgState, ids: DeviceKeyIds): boolean {
  const pubs = new Set([ids.channelPub, ids.stepUpPub]);
  return head.state.members.some((m) => m.devices.some((d) => d.id === ids.device || pubs.has(d.channelPub) || (d.stepUpPub !== undefined && pubs.has(d.stepUpPub))));
}

/** `reg` with no rekey intent. */
function withoutRekey(reg: RegistrationFile): RegistrationFile {
  const next = { ...reg };
  delete next.rekey;
  return next;
}

/** Why this entry can never be listed with these keys: a key left the org, or its id is someone else's or other keys'. */
async function removedReason(head: SignedOrgState, member: string, entry: Omit<Device, 'endorsement'>): Promise<string | null> {
  const kids = [await keyId(entry.channelPub), await keyId(entry.stepUpPub!)];
  const gone = new Set([...head.state.revoked.map((r) => r.keyId), ...head.state.retired.map((r) => r.keyId)]);
  if (kids.some((kid) => gone.has(kid))) return 'this device\'s keys were removed from the org';
  for (const m of head.state.members) {
    const d = m.devices.find((x) => x.id === entry.id);
    if (d === undefined) continue;
    if (m.id !== member) return 'this device is listed under another member';
    if (!lists(head, member, entry)) return 'this device is listed with other keys';
  }
  return null;
}

export function createOrgSession(deps: OrgSessionDeps): OrgSessionService {
  const timing = orgTiming(deps.timing);
  const now = deps.now ?? Date.now;
  const log = (line: string) => deps.log(`[org] ${line}`);
  const files = deps.files ?? orgFiles({ userData: deps.userData, excludeFromBackup: deps.excludeFromBackup, log });
  const ownAttempts = createOwnAttempts({ files, log }); // RW11 H3
  const loadKeys = deps.loadKeys ?? loadDeviceKeys;
  const transfer = deps.login ?? cloudflareLoginTransfer({ openExternal: deps.openExternal, fetch: deps.fetch, timing: deps.timing, log: (line) => deps.log(`[org-login] ${line}`) });
  const keyFiles: DeviceKeyFiles = {
    createNext: createNextDeviceKeys,
    discardNext: (profile) => discardNextDeviceKeys(profile),
    promote: (profile) => promoteNextDeviceKeys(profile),
    destroyRetired: (profile) => destroyRetiredDeviceKeys(profile),
    find: (profile, device) => findDeviceKeys(profile, device),
    retired: (profile) => deviceKeyIds(profile, 'retired'),
    ...deps.keyFiles,
  };
  const keyDeps = (): DeviceKeysDeps => (deps.excludeFromBackup === undefined ? {} : { excludeFromBackup: deps.excludeFromBackup });

  const changeListeners = new Set<() => void>();
  const statusListeners = new Set<(status: OrgStatus) => void>();

  let closed = false;
  /** The files read at startup are read: until then no attempt starts, since a held registration may be on disk. */
  let ready = false;
  let registration: RegistrationFile | null = null;
  let credential: HubCredential | null = null;
  let keys: DeviceKeys | null = null;
  let held: HeldOrg | null = null;
  let unheld: (() => void) | null = null;
  let problem: Problem = null;
  let hubAccess: HubAccessState = 'connecting';
  let feedOpen = false;
  /** The hub's chain was read since the feed last opened: the held head is the org's own, not the last one this Mac heard of. */
  let followed = false;
  let refused: OrgRefusal | undefined;
  let registering: Registering | null = null;
  let signingIn = false;
  /** A sign-out between its marker and the token's removal: an attempt now would have its token removed under it. */
  let signingOut = false;
  /** Advanced by cancel and sign-out: an attempt that started under another generation writes nothing. */
  let generation = 0;
  /** Advanced by sign-out alone (and the quit's `closed`): what a sign-in's own state (its hub rows left) is fenced by. */
  let signIns = 0;
  let attempt: AbortController | null = null;
  // Each attempt is numbered and logged at its start (with this process's pid, so a second main process on the same
  // profile shows in a shared log) and at its end, however it ends: two browser trips in a log always say why.
  let attempts = 0;
  let attemptNo = 0;
  let attemptEnded = false;
  const endAttempt = (how: string) => {
    if (attemptEnded) return;
    attemptEnded = true;
    log(`attempt ${attemptNo}: ${how}`);
  };
  let value: SignedIn | null = null;
  let valueKey = '';
  let tokenTimer: ReturnType<typeof setTimeout> | null = null;
  let certsTimer: ReturnType<typeof setInterval> | null = null;
  let recoverTimer: ReturnType<typeof setInterval> | null = null;
  let syncing: Promise<void> | null = null;
  let syncAgain = false;
  let lastStatus = '';
  let commits: Promise<unknown> = Promise.resolve();
  /** `close`'s one run: a second call answers the first's. */
  let closing: Promise<void> | null = null;
  // ---- M3 ----
  let facts: KeyFacts | null = null;
  let stateSigner: StateSigner | null = null;
  /** M4b: the grants' signer over these keys' step-up key. */
  let recordSigner: RecordSigner | null = null;
  let composed: Composed | null = null;
  let composing = false;
  /** The superseded states' revocations, as the status shows them; recomputed at each change of the session. */
  let offer: NonNullable<OrgSignerStatus>['offer'] = null;
  let offerTurn = 0;
  let rekeying: Rekeying | null = null;
  /** A rekey's old keys (keys.retired.json) while the held head still lists them. */
  let retired: DeviceKeyIds | null = null;
  /** One rekey's key files at a time: an attempt a cancel ended may still be cleaning up when the next one starts. */
  let keyWork: Promise<void> = Promise.resolve();
  let retiredWork: Promise<void> = Promise.resolve();
  // ---- M4b ----
  /** Machines this run dropped whose hub row the delete didn't take out; the status names them, `dropRetry` deletes one. */
  /** The status shows each row's name and ref; its pub stays here, for the delete's precondition. */
  let hubRowsLeft: HubRow[] = [];

  /**
   * Runs `body` after every commit queued before it. Nothing run here may wait on a held view's adoption queue, whose
   * anchor writes wait here: a view made inside is given an `anchorSaver` that keeps its anchor until the view is held.
   * Once closed nothing more is queued (`close`'s fence): the commit is refused, and what was queued before still runs.
   */
  function commit<T>(body: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new Error('the org session is closed'));
    return enterCommit(body);
  }
  function enterCommit<T>(body: () => Promise<T>): Promise<T> {
    const turn = commits.then(body);
    commits = turn.catch(() => {});
    return turn;
  }
  /**
   * M7a: the channels' door into the queue. `close`'s fence is synchronous for every other writer; the channels, stopped
   * at the same moment, enter their final snapshots once their own work is joined, after which this closes too.
   */
  let channelsFenced = false;
  function channelCommit<T>(body: () => Promise<T>): Promise<T> {
    if (channelsFenced) return Promise.reject(new Error('the org session is closed'));
    return enterCommit(body);
  }

  /**
   * M4b: the grants' door into the queue, as the channels' is: a grant whose act is out when the session closes writes
   * its outcome (the record's, joined by `grants.close`) before this closes, once the grants are joined.
   */
  let grantsFenced = false;
  function grantsCommit<T>(body: () => Promise<T>): Promise<T> {
    if (grantsFenced) return Promise.reject(new Error('the org session is closed'));
    return enterCommit(body);
  }

  /** Every held view's guard (held.ts's `open`): no adoption writes once the session is closed. */
  const open = (): boolean => !closed;

  /** A read the feed or a timer starts: a failure (a chain.json write, say) is logged, and the held state stays as it was. */
  function background(what: string, task: () => Promise<void>): void {
    task().catch((error: unknown) => log(`${what} failed: ${(error as Error).message}`));
  }

  // ---- what the session answers ----

  const listed = (): boolean => {
    if (registration === null || keys === null || held === null || !held.ready()) return false;
    return lists(held.head(), registration.member.id, { id: registration.device, channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub });
  };

  const hubLive = (): boolean => credential !== null && hubAccess !== 'expired' && hubAccess !== 'denied';

  function hubAccessFor(cred: HubCredential, hub: string): SignedIn['hub'] {
    const headers = hubHeaders(cred);
    return { url: hub, headers: () => Promise.resolve({ ...headers }) };
  }

  /** O7 §B's value, rebuilt when what it carries changes. */
  /** current() is non-null: read without rebuilding its value, so a status read never stands in for `changed()`. */
  const answering = (): boolean => !closed && registration !== null && !registration.signedOut && problem !== 'held-chain' && problem !== 'directory' && listed();

  function computeCurrent(): SignedIn | null {
    if (registration === null || !answering()) return null;
    const reg = registration;
    const k = keys!;
    const live = hubLive() && credential !== null;
    const key = `${reg.org}|${reg.member.id}|${reg.device}|${live ? JSON.stringify(credential) : ''}`;
    if (value === null || key !== valueKey) {
      valueKey = key;
      value = {
        identity: { org: reg.org, member: reg.member.id, device: reg.device, clientClass: 'native-mac', channelKey: k.channel, build: deps.build, capabilities: [...DEVICE_CAPABILITIES] },
        view: held!,
        // read at each signature, never captured: the session may hold another view by then
        stepUp: deps.stepUp(k, { org: reg.org, device: reg.device }, () => (held !== null && held.ready() ? held : null)),
        hub: live ? hubAccessFor(credential!, reg.hub) : null,
      };
    }
    return value;
  }

  function status(): OrgStatus {
    if (registering !== null) return { state: 'registering', ...registering };
    if (registration === null) return refused === undefined ? { state: 'none' } : { state: 'none', refused };
    const reg = registration;
    const head = held !== null && held.ready() ? held.head().state : null;
    const session = reg.signedOut ? 'signed-out' : held !== null && head !== null && keys !== null && !listed() ? 'removed' : 'signed-in';
    const access: HubAccessState = signingIn ? 'signing-in' : credential === null ? 'expired' : hubAccess === 'connecting' && feedOpen ? 'connected' : hubAccess;
    return {
      state: 'registered',
      org: reg.org,
      hub: reg.hub,
      member: { ...reg.member },
      device: reg.device,
      session,
      hubAccess: access,
      head: head === null ? null : { version: head.version, issued: head.issued },
      problem: problem ?? (composed?.store.get() === 'damaged' ? 'signing' : null),
      ...(refused === undefined ? {} : { refused }),
      signer: signerStatus(),
      pairing: pairing.status(),
      enrolling: enrollment.status(),
      hubRowsLeft: hubRowsLeft.map(({ name, ref }) => ({ name, ref })),
      delegations: delegations.status(),
    };
  }

  /** The status's `signer` part: null until a head is held and this profile's keys are known. */
  function signerStatus(): OrgSignerStatus {
    if (registration === null || held === null || !held.ready() || facts === null) return null;
    const head = held.head().state;
    const c = composed;
    const slot = c?.signer.pending() ?? null;
    const file = c?.store.get();
    return {
      root: head.root.keys.includes(facts.stepUpKid),
      maySign: c !== null && maySign(c.signer),
      fingerprint: facts.fingerprint,
      stepUpKid: facts.stepUpKid,
      due: c?.weekly.due() ?? false,
      ageDays: Math.floor((now() - Date.parse(head.issued)) / DAY_MS),
      warning: c?.weekly.warning() ?? null,
      pending: slot === null ? null : { version: slot.version, hash: slot.hash, fork: slot.fork, exposed: slot.exposed, refused: slot.refused, delegation: slotDelegation(slot.unsent, file, head), held: slot.unsent !== null },
      offer,
      owing: c?.deliveries.owing() ?? [],
      abandoned: file === undefined || file === 'damaged' ? [] : file.abandoned.map((a) => ({ hash: a.hash, version: a.version, hub: a.hub, machines: [...a.machines] })),
      rekey: keys !== null && !keys.excludedFromBackupAtCreation ? 'unmarked' : null,
      rekeying,
      oldDevice: retired?.device ?? null,
    };
  }

  /**
   * M4c: the delegation the pending slot holds: its unsent marker's, else the one its signed state adds to the head (a
   * published create not yet settled); null for any other slot. A Delegations row offers Discard only for its own.
   */
  function slotDelegation(unsent: Unsent | null, file: ReturnType<SigningStore['get']> | undefined, head: OrgState): string | null {
    if (unsent?.kind === 'delegation') return unsent.id;
    if (file === undefined || file === 'damaged' || file.pending === null) return null;
    return file.pending.signed.state.delegations.find((d) => !head.delegations.some((h) => h.id === d.id))?.id ?? null;
  }

  /** The signer may sign, and this device is signed in: a signed-out root asks nothing and signs nothing. */
  const maySign = (signer: OrgSigner): boolean => answering() && signer.maySign();

  /** Tells every listener what changed: `onChanged` when the session's value did (or `force`), the status when it did. */
  function changed(force = false): void {
    if (closed) return;
    const before = value;
    const beforeKey = valueKey;
    const current = computeCurrent();
    if (current === null) {
      value = null;
      valueKey = '';
    }
    if (force || current !== before || valueKey !== beforeKey) tell(changeListeners);
    const next = status();
    const text = JSON.stringify(next);
    if (text !== lastStatus) {
      lastStatus = text;
      for (const listener of [...statusListeners]) {
        try {
          listener(next);
        } catch (error) {
          log(`a status listener failed: ${(error as Error).message}`);
        }
      }
    }
    armTimers();
  }

  function tell(listeners: Set<() => void>): void {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        log(`an onChanged listener failed: ${(error as Error).message}`);
      }
    }
  }

  // ---- the hub credential ----

  function client(hub: string, cred: HubCredential): HubClient & ProvisioningKeyRoutes {
    return hubClient({ url: hub, headers: () => Promise.resolve(hubHeaders(cred)), fetch: deps.fetch, timing: deps.timing });
  }

  function credentialEnded(why: string): void {
    if (credential === null || hubAccess === 'expired') return;
    log(`the hub sign-in has ended (${why}); the device stays signed in`);
    hubAccess = 'expired';
    feedOpen = false;
    changed(true);
  }

  function denied(why: string): void {
    if (hubAccess === 'denied') return;
    log(`the hub no longer admits this member (${why}); the org state this Mac holds is unchanged`);
    hubAccess = 'denied';
    feedOpen = false;
    changed(true);
  }

  /** What a failed hub answer says of the credential, after any other attempt's: true when it ended the hub. */
  function hubFailed(result: Exclude<HubResult<unknown>, { ok: true }>): void {
    if (result.kind === 'credentials') credentialEnded(`Access answered ${result.status}`);
    else if (result.kind === 'denied') denied('403 not-a-member');
    else if (result.kind === 'unreachable') {
      if (hubAccess === 'connecting' && !feedOpen) {
        hubAccess = 'unreachable';
        changed();
      }
    } else log(`the hub answered ${result.status}${result.error === null ? '' : ` ${result.error}`}`);
  }

  function armTimers(): void {
    if (tokenTimer !== null) clearTimeout(tokenTimer);
    tokenTimer = null;
    const live = !closed && registration !== null && !registration.signedOut && hubLive();
    if (live && credential!.kind === 'access') {
      const end = Date.parse(credential!.expires) - timing.TOKEN_SKEW_MS;
      const wait = Math.max(0, Math.min(end - now(), MAX_TIMER_MS));
      tokenTimer = setTimeout(() => {
        tokenTimer = null;
        if (credential?.kind === 'access' && Date.parse(credential.expires) - timing.TOKEN_SKEW_MS <= now()) credentialEnded('its time ran out');
        else armTimers();
      }, wait);
      (tokenTimer as { unref?: () => void }).unref?.();
    }
    const following = live && computeCurrent() !== null;
    if (following && certsTimer === null) {
      certsTimer = setInterval(() => background('the certificate refresh', refreshCertificates), timing.CERTS_REFRESH_MS);
      (certsTimer as { unref?: () => void }).unref?.();
    } else if (!following && certsTimer !== null) {
      clearInterval(certsTimer);
      certsTimer = null;
    }
    // A held chain closed by its load check is retried from the hub on the same clock while a credential lives (the
    // feed never opens while current() is null, so nothing else would ask again before a sign-in or a restart).
    const recovering = live && problem === 'held-chain';
    if (recovering && recoverTimer === null) {
      recoverTimer = setInterval(() => background('taking the hub\'s chain', recoverFromHub), timing.CERTS_REFRESH_MS);
      (recoverTimer as { unref?: () => void }).unref?.();
    } else if (!recovering && recoverTimer !== null) {
      clearInterval(recoverTimer);
      recoverTimer = null;
    }
  }

  /** A token fresh from the login may be refused by Access for a while (staging: 5 s to about a minute): try again. */
  async function meWithGrace(hub: HubClient, signal: AbortSignal): Promise<HubResult<Me>> {
    const started = now();
    for (let i = 0; ; i++) {
      const answer = await hub.me(signal);
      if (answer.ok || answer.kind !== 'credentials' || now() - started >= timing.FRESH_TOKEN_GRACE_MS) return answer;
      const steps = timing.FRESH_TOKEN_RETRY_MS;
      const wait = Math.min(steps[Math.min(i, steps.length - 1)], Math.max(0, timing.FRESH_TOKEN_GRACE_MS - (now() - started)));
      log(`Access refused the fresh sign-in (${answer.status}); trying again in ${wait} ms`);
      await sleep(wait, signal);
    }
  }

  // ---- following the hub ----

  async function sync(): Promise<void> {
    if (syncing !== null) {
      syncAgain = true;
      return syncing;
    }
    syncing = (async () => {
      do {
        syncAgain = false;
        await syncOnce();
      } while (syncAgain && !closed);
    })().finally(() => (syncing = null));
    return syncing;
  }

  async function syncOnce(): Promise<void> {
    const reg = registration;
    const cred = credential;
    const view = held;
    if (closed || reg === null || reg.signedOut || cred === null || !hubLive() || view === null || !view.ready()) return;
    const hub = client(reg.hub, cred);
    const version = view.head().state.version;
    let read = await hub.chain(version);
    if (closed || credential !== cred || held !== view) return;
    if (!read.ok) return hubFailed(read);
    // A recovery from below the held head needs the states from its `fromVersion` on, which `?since=<head>` leaves out;
    // and a served head below the held one is judged with the whole chain, which tells a rewind from a rollback.
    const from = rereadFrom(view, read.value);
    if (from !== null) {
      read = await hub.chain(from);
      if (closed || credential !== cred || held !== view) return;
      if (!read.ok) return hubFailed(read);
    }
    await adopt(view, read.value);
    if (feedOpen && credential === cred && held === view && !followed) {
      followed = true;
      changed();
      background('ending what enrollments were left', () => enrollment.sweep());
    }
  }

  async function refreshCertificates(): Promise<void> {
    const reg = registration;
    const cred = credential;
    const view = held;
    if (closed || reg === null || cred === null || !hubLive() || view === null || !view.ready()) return;
    const read = await client(reg.hub, cred).state();
    if (closed || credential !== cred || held !== view) return;
    if (!read.ok) return hubFailed(read);
    const served = read.value;
    // Another head, or another state at the held head's version (a recovery's first state, or a fork): read as the feed's
    // notices are, so a recovery is taken from its base (`rereadFrom`) rather than judged on the head alone as a fork.
    if (served.head !== null && typeof served.head.state?.version === 'number') {
      const heldHead = view.head().state;
      if (served.head.state.version !== heldHead.version || (isSignedOrgState(served.head) && (await stateHash(served.head.state)) !== (await stateHash(heldHead)))) return sync();
    }
    await adopt(view, { chain: [], head: served.head, transitions: served.transitions, certificates: served.certificates });
  }

  async function adopt(view: HeldOrg, served: Served): Promise<void> {
    if (closed) return;
    const result = await view.adoptServed(served);
    if (closed || held !== view) return;
    const before = problem;
    if (result.refused === 'rollback' || result.refused === 'fork') problem = result.refused;
    else if (result.adopted > 0 && (problem === 'rollback' || problem === 'fork')) problem = null;
    if (result.certificatesChanged) changed(true);
    else if (problem !== before) changed();
  }

  function attach(feed: RegistryFeedHooks): () => void {
    const offs = [
      feed.onOpen(() => {
        feedOpen = true;
        followed = false;
        if (hubAccess === 'unreachable' || hubAccess === 'connecting') hubAccess = 'connecting';
        changed();
        background('following the hub', sync);
        // M3: a pending state is settled at each open (posted again if the hub holds no successor of its parent).
        const c = composed;
        if (c !== null) {
          background('settling the pending state', () => c.signer.settle());
          background('delivering', () => c.deliveries.send());
        }
        // M4b: the grants this Mac signed that no machine has acknowledged yet
        background('delivering the grants', () => grants.send());
      }),
      feed.onClose(() => {
        feedOpen = false;
        changed();
      }),
      // A notice at the held head's version is read too: the hub may hold another state there (a recovery's first
      // state, whose base `rereadFrom` reads from; or a fork, refused as one). A notice below it says nothing to follow.
      feed.onState((version) => {
        if (held !== null && held.ready() && version >= held.head().state.version) background('following the hub', sync);
      }),
      feed.onRemoved(() => denied('the feed closed 4403')),
      feed.onCredentialsEnded(() => credentialEnded('Access answered the feed\'s upgrade')),
    ];
    return () => offs.forEach((off) => off());
  }

  // ---- the held chain ----

  /** Holds `view` as the session's, its adoptions telling the session's listeners after they are on disk. */
  function hold(view: HeldOrg | null): void {
    unheld?.();
    unheld = null;
    held = view;
    if (view !== null) unheld = view.onAdopted(() => changed(true));
  }

  /** Writes `anchor` onto the registration as it stands, in the commit queue, while `view` is the held one. */
  function writeAnchor(view: HeldOrg, anchor: Anchor): Promise<void> {
    return commit(async () => {
      if (held !== view || registration === null) return;
      await files.write(REGISTRATION_FILE, { ...registration, anchor });
      registration = { ...registration!, anchor };
    });
  }

  /**
   * A view's anchor saver: until `hold(view)` it keeps the anchor, which whoever holds the view writes with the
   * registration; from then on each adoption writes its anchor (`writeAnchor`).
   */
  function anchorSaver(): { save(anchor: Anchor): Promise<void>; kept(): Anchor | null; hold(view: HeldOrg): void } {
    let kept: Anchor | null = null;
    let mine: HeldOrg | null = null;
    return {
      save: async (anchor) => {
        if (mine === null) kept = anchor;
        else await writeAnchor(mine, anchor);
      },
      kept: () => kept,
      hold: (view) => {
        mine = view;
        hold(view);
      },
    };
  }

  /**
   * The held chain failed its load: the hub's is taken only if it holds the anchored state on its own line. Taking it
   * is a trust change, so it is made in the commit queue, and only while the chain is still closed on the registration
   * it was read for: a re-anchoring that landed first stands.
   */
  async function recoverFromHub(): Promise<void> {
    const reg = registration;
    const cred = credential;
    if (closed || reg === null || cred === null || !hubLive() || problem !== 'held-chain') return;
    const read = await client(reg.hub, cred).chain(0);
    if (closed) return;
    if (!read.ok) return hubFailed(read);
    const served = read.value;
    await commit(async () => {
      if (closed || problem !== 'held-chain' || held !== null || registration === null || !sameTrust(registration, reg)) return;
      const saver = anchorSaver();
      const started = await startHeldOrg({
        files,
        anchor: reg.anchor,
        saveAnchor: saver.save,
        first: { chain: served.chain, transitions: served.transitions, certificates: served.certificates ?? { certs: [], retirements: [] } },
        open,
        log,
      });
      if (!started.ok) return log(`the hub's chain does not hold the anchored state (${started.reason}); closed until a re-anchor`);
      // Closed while chain.json was written: it holds the anchored state on its own line, so the next load takes it.
      if (closed) return;
      const anchor = saver.kept()!;
      try {
        await files.write(REGISTRATION_FILE, { ...registration, anchor });
        registration = { ...registration, anchor };
      } catch (error) {
        // chain.json holds the anchored state on its own line, so the next load takes it and moves the anchor up
        log(`the anchor did not move with the hub's chain: ${(error as Error).message}`);
      }
      saver.hold(started.held);
      problem = null;
      log(`the held chain was taken again from the hub, at version ${started.held.head().state.version}`);
      changed(true);
    });
  }

  // ---- M3: the signer's composition ----

  /** The view the signer reads: the held one, once it holds a verified chain. */
  const heldView = (): HeldOrg | null => (held !== null && held.ready() ? held : null);
  const sessionApi: OrgSession = { current: () => computeCurrent(), onChanged };

  /**
   * Inside the commit queue's turn (a fail-closed store's first write): registration.json gains `signing: true` (the
   * signing store's) or, M4b, `grants: true` (the grants store's).
   */
  async function markRegistration(flag: 'signing' | 'grants' = 'signing'): Promise<void> {
    if (registration === null) throw new Error('no registration to mark');
    await files.write(REGISTRATION_FILE, { ...registration, [flag]: true });
    registration = { ...registration, [flag]: true };
  }

  /** The hub as the signer reaches it: a credential's end or a denial in its answers is the session's, as any read's. */
  function signerHub(): (HubClient & ProvisioningKeyRoutes) | null {
    const reg = registration;
    const cred = credential;
    if (closed || reg === null || reg.signedOut || cred === null || !hubLive()) return null;
    const inner = client(reg.hub, cred);
    const watched = <T>(answer: Promise<HubResult<T>>): Promise<HubResult<T>> =>
      answer.then((result) => {
        if (!result.ok && (result.kind === 'credentials' || result.kind === 'denied') && credential === cred) hubFailed(result);
        return result;
      });
    return {
      me: (signal) => watched(inner.me(signal)),
      state: (signal) => watched(inner.state(signal)),
      chain: (since, signal) => watched(inner.chain(since, signal)),
      postPending: (entry, signal) => watched(inner.postPending(entry, signal)),
      postState: (signed, signal) => watched(inner.postState(signed, signal)),
      pendingOf: (member, signal) => watched(inner.pendingOf(member, signal)),
      mintEnrollment: (body, signal) => watched(inner.mintEnrollment(body, signal)),
      enrollmentKey: (id, signal) => watched(inner.enrollmentKey(id, signal)),
      attempts: (signal) => watched(inner.attempts(signal)),
      attempt: (id, signal) => watched(inner.attempt(id, signal)),
      endAttempt: (id, signal) => watched(inner.endAttempt(id, signal)),
      machines: (signal) => watched(inner.machines(signal)),
      deleteMachine: (name, key, signal) => watched(inner.deleteMachine(name, key, signal)),
      // M4c: the provisioning keys (the create's mint, the hub halves, the view's key list)
      mintProvisioningKey: (body, signal) => watched(inner.mintProvisioningKey(body, signal)),
      renewProvisioningKey: (id, signal) => watched(inner.renewProvisioningKey(id, signal)),
      revokeProvisioningKey: (id, signal) => watched(inner.revokeProvisioningKey(id, signal)),
      provisioningKeys: (signal) => watched(inner.provisioningKeys(signal)),
    };
  }

  /** The signer, the weekly asking and the deliveries over one signing store, once a registration is held. */
  function compose(): void {
    const s = deps.signing;
    if (s === undefined || composed !== null || composing || closed || registration === null || problem === 'directory') return;
    composing = true;
    void (async () => {
      const store = await createSigningStore({ files, commit, registration: () => registration, markRegistration: () => markRegistration('signing'), log });
      if (closed) return;
      const deliveries = createDeliveries({ store, roster: s.roster, onRoster: s.onRoster, link: s.link, view: heldView, timing: deps.timing, now: deps.now, log });
      const signer = createOrgSigner({
        session: sessionApi,
        held: heldView,
        signer: () => stateSigner,
        marked: () => keys?.excludedFromBackupAtCreation === true,
        hub: signerHub,
        store,
        deliveries,
        settled: (slot) => {
          if (slot.hubRow !== undefined) queueRowDelete(slot.hubRow);
          // M4c: a renewal's or a drop's hub half, read off the settled state against its parent
          delegations.settled(slot);
          background('ending what enrollments were left', () => enrollment.sweep());
        },
        attempt: (pub) => ownAttempts.byKey(pub) !== null,
        dropped: enrollmentDropped,
        now: deps.now,
        log,
      });
      const weekly = startWeekly({
        signer: { isRoot: () => signer.isRoot(), maySign: () => maySign(signer), pending: () => signer.pending(), sign: (edit, options) => signer.sign(edit, options), onChanged: (listener) => signer.onChanged(listener) },
        hub: () => (registration?.signedOut === true || credential === null || hubAccess === 'expired' ? 'ended' : feedOpen && followed && problem === null && answering() ? 'following' : 'away'),
        head: () => heldView()?.head() ?? null,
        store,
        focused: s.focused,
        onFocus: s.onFocus,
        notify: s.notify,
        timing: deps.timing,
        now: deps.now,
        log,
      });
      const tell = () => changed();
      composed = { store, signer, deliveries, weekly, offs: [signer.onChanged(tell), deliveries.onChanged(tell), weekly.onChanged(tell)] };
      changed();
      refreshOffer();
      background('settling the pending state', () => signer.settle());
      if (followed) background('ending what enrollments were left', () => enrollment.sweep()); // RW11 H3: what waits can be read now
      background('delivering', () => deliveries.send());
      background('delivering the grants', () => grants.send());
    })()
      .catch((error: unknown) => log(`the signer did not start: ${(error as Error).message}`))
      .finally(() => (composing = false));
  }

  /**
   * The superseded states' revocations as the owner is shown them before signing (Touch ID shows one line, so the Org
   * section's sheet is where the closure is seen): the keys a signature revokes, each revocation and consequence
   * (`lines`), the checks' warnings on that successor, the withheld, named; and `digest`, which names those words, so a
   * confirmation is of exactly them. Null: nothing superseded, or nothing to offer.
   */
  async function shownOffer(view: HeldOrg, f: KeyFacts): Promise<{ shown: NonNullable<typeof offer>; offer: NonNullable<SupersededOffer> } | null> {
    if (view.superseded().length === 0) return null;
    const head = view.head();
    const found = await supersededRevocations(head.state, view.superseded(), { channelKid: f.channelKid, stepUpKid: f.stepUpKid });
    if (found === null) return null;
    const at = now();
    // The successor the signer would draft, so the warnings are the ones its checks find.
    const draft = await successorDraft(head, at);
    found.edit(draft);
    const before = new Set(head.state.revoked.map((r) => r.keyId));
    const superseded = draft.revoked.filter((r) => !before.has(r.keyId)).length;
    const warnings = found.lines.length === 0 ? [] : (await checkSuccessor(head.state, draft, view.superseded(), new Date(at), { certificates: view.certificates() })).filter((x) => x.level === 'warn').map((x) => x.detail);
    const withheld = found.withheld.map((w) => `${describeHolder(head.state, w.holder)} (${w.keyId})`);
    const digest = await digestOf(canonicalize({ lines: found.lines, warnings, withheld }));
    return { shown: { superseded, lines: [...found.lines], warnings, withheld, digest }, offer: found };
  }

  /** The superseded states' revocations as the status shows them (`shownOffer`), recomputed at each change. */
  function refreshOffer(): void {
    const turn = ++offerTurn;
    const view = heldView();
    const f = facts;
    void (async () => {
      const next = view === null || f === null ? null : ((await shownOffer(view, f))?.shown ?? null);
      if (turn !== offerTurn || JSON.stringify(next) === JSON.stringify(offer)) return;
      offer = next;
      changed();
    })().catch((error: unknown) => log(`the superseded offer was not computed: ${(error as Error).message}`));
  }

  /** The keys a rekey retired: destroyed once the held head lists neither of them; until then the status names them. */
  function checkRetired(): Promise<void> {
    const turn = retiredWork.then(async () => {
      if (closed || registration === null) return;
      const ids = await keyFiles.retired(deps.userData);
      const view = heldView();
      if (ids !== null && view !== null && !keysCurrent(view.head(), ids)) {
        await keyFiles.destroyRetired(deps.userData);
        log(`the retired keys of device ${ids.device.slice(0, 8)} were destroyed: the org no longer lists them`);
        retired = null;
      } else retired = ids;
      changed();
    });
    retiredWork = turn.catch(() => {});
    return turn;
  }

  /** Facts of a key set, and its state signer, made before the keys are taken into use. */
  async function prepareKeys(k: DeviceKeys, org: string, member: string): Promise<{ facts: KeyFacts; stateSigner: StateSigner | null; recordSigner: RecordSigner | null }> {
    const entry = await deviceEntry(k);
    return {
      facts: { channelKid: entry.id, stepUpKid: await keyId(k.stepUp.pub), fingerprint: await pairingFingerprint(org, member, entry) },
      stateSigner: deps.signing === undefined ? null : await deps.signing.stateSigner(k),
      recordSigner: deps.grants === undefined ? null : await deps.grants.recordSigner(k),
    };
  }

  function signResult(outcome: SignOutcome): SignResult {
    if (outcome.ok) return outcome;
    const kept = outcome.kept === false ? { kept: false as const } : {}; // board ticket 934 (A34): nothing was signed
    if (outcome.reason === 'refused') return { ok: false, reason: 'refused', detail: outcome.findings.filter((f) => f.level === 'refuse').map((f) => f.detail).join('; '), ...kept };
    return outcome.detail === undefined ? { ok: false, reason: outcome.reason, ...kept } : { ok: false, reason: outcome.reason, detail: outcome.detail, ...kept };
  }

  const notSigning: SignResult = { ok: false, reason: 'not-root', detail: 'this Mac is not signed in to the org' };

  async function resign(): Promise<SignResult> {
    const c = composed;
    if (c === null) return notSigning;
    return signResult(await c.weekly.resign());
  }

  /** `confirmed`: the digest of the offer the owner was shown and confirmed (the status's `offer.digest`). */
  async function revokeSuperseded(confirmed: string): Promise<SignResult> {
    const c = composed;
    const view = heldView();
    const f = facts;
    if (c === null || view === null || f === null) return notSigning;
    const standing = await shownOffer(view, f);
    const edit = standing === null ? null : supersededEdit(standing.offer);
    if (standing === null || edit === null) return { ok: false, reason: 'invalid', detail: 'nothing to revoke: no superseded revocation this Mac can sign' };
    const stale = 'the revocations changed since they were shown: nothing was signed';
    if (standing.shown.digest !== confirmed) return { ok: false, reason: 'stale', detail: stale };
    // Composed again on the head the signer drafts from (the hub's, after its read), and signed only if it still says
    // what the owner confirmed: the same refusal, `stale`, before Touch ID.
    const apply = async (draft: OrgState): Promise<void> => {
      const at = heldView();
      const fresh = at === null ? null : await shownOffer(at, f);
      if (fresh === null || fresh.shown.digest !== confirmed) throw new StaleEdit(stale);
      fresh.offer.edit(draft);
    };
    return signResult(await c.signer.sign({ ...edit, apply }));
  }

  async function discardPending(confirmed: true, hash: string): Promise<DiscardResult> {
    const c = composed;
    if (c === null) return { ok: false, reason: 'none' };
    const file = c.store.get();
    const slotted = file === 'damaged' || file.pending === null || file.pending.hash !== hash ? null : file.pending.signed.state;
    const outcome = await c.signer.discardPending(confirmed, hash);
    changed();
    if (!outcome.ok) return outcome;
    if (slotted !== null) await retireDiscardedEnrollment(slotted);
    background('ending what enrollments were left', () => enrollment.sweep()); // RW11 H3: the one the state listed is free to end now
    // M4c: an unsent delegation's hub key goes with its Discard (a failed revoke leaves a stray key, never a held-up
    // Discard). The `marker` stays in main; the answer keeps its shape.
    await delegations.discarded(outcome.marker);
    return { ok: true, unsent: outcome.unsent, hubVersion: outcome.hubVersion, ...(outcome.forkAt === undefined ? {} : { forkAt: outcome.forkAt }) };
  }

  /**
   * Board ticket 934: an SSH run's enrollment whose candidate the discarded state listed ends with it. Its run said what
   * it knew (`pending`, or `signed-fork`) and ended; nothing else would end the generation, which would poll, and refuse
   * every start, until its token expires. A sheet's enrollment is the open sheet's to cancel.
   */
  async function retireDiscardedEnrollment(discarded: OrgState): Promise<void> {
    const e = enrollment.status();
    const c = e?.candidate ?? null;
    if (e === null || e.owner !== 'ssh' || c === null) return;
    const keys = await Promise.all(discarded.machines.filter((m) => m.ref === c.ref).map((m) => keyId(m.pub)));
    if (!keys.includes(c.keyId)) return;
    const result = enrollment.cancelRun({ generation: e.generation }, BY_GENERATION, 'ssh');
    if (result.ok) log(`enrollment ${e.generation} retired with the discarded state that listed ${c.name}`);
  }

  async function resetSigning(confirmed: true): Promise<void> {
    await composed?.signer.resetSigning(confirmed);
    changed();
  }

  // ---- M4a: the Org page's surface ----

  const selfOf = (reg: RegistrationFile): EditSelf => ({ member: reg.member.id, device: reg.device, ...(deps.local === undefined ? {} : { machine: deps.local }) });

  /** The Org page's view of the held head: read again by the renderer at each `org.changed`. */
  async function view(): Promise<OrgView | null> {
    const reg = registration;
    const v = heldView();
    if (closed || reg === null || v === null) return null;
    // M4b (Fork B): Grant… by the grants' own eligibility of this device's key, while it may sign a record at all
    const grantKid = grantsContext() === null ? null : recordSigner!.kid;
    // M4c: the page shown reads the hub's key list again, once the last read is stale; the delegations join the pending
    // slot (an unsent delegation is in its state alone) and the held chain (a dropped one's last record)
    void delegations.readKeys({ ifStale: true });
    const file = composed?.store.get();
    const slot = file === undefined || file === 'damaged' || file.pending === null ? null : { state: file.pending.signed.state, unsent: file.pending.unsent };
    const history = (id: string) => [...v.since(0).states].reverse().find((s) => s.state.delegations.some((d) => d.id === id))?.state.delegations.find((d) => d.id === id);
    return orgView(v.head().state, selfOf(reg), composed !== null && maySign(composed.signer), v.certificates(), new Date(now()), grantKid, { ...delegations.viewInputs(), slot, history });
  }

  type Refused = Extract<PreviewResult, { ok: false }>;
  /** Why no change is composed at all: this Mac isn't signed in to a held head, isn't a root, or can't sign. */
  function changeStanding(): Refused | null {
    const c = composed;
    if (c === null || registration === null || heldView() === null || !answering()) return { ok: false, reason: 'not-root', detail: 'this Mac is not signed in to the org', findings: [] };
    if (!c.signer.isRoot()) return { ok: false, reason: 'not-root', detail: 'Only a root signs org changes', findings: [] };
    if (keys?.excludedFromBackupAtCreation !== true) return { ok: false, reason: 'unmarked', findings: [] };
    if (c.store.get() === 'damaged') return { ok: false, reason: 'signing', findings: [] };
    return null;
  }

  /**
   * `change` composed on a fresh draft of `head` and checked as the signer checks it before Touch ID: its lines, the
   * checks' warnings, and the digest of `{change, lines, warnings}`, which a confirmation names. A composer's own refusal
   * or a refuse finding reads `refused`; a target the head doesn't hold, `stale`.
   */
  async function shownChange(view: HeldOrg, change: OrgChange): Promise<{ ok: true; edit: ChangeEdit; warnings: string[]; digest: string } | Refused> {
    const reg = registration;
    if (reg === null) return { ok: false, reason: 'not-root', detail: 'this Mac is not signed in to the org', findings: [] };
    const head = view.head();
    const superseded = view.superseded();
    const at = now();
    let edit: ChangeEdit;
    let draft: OrgState;
    try {
      const lists = change.kind === 'machine.drop' ? (deps.grants?.link(change.ref as MachineRef)?.peerCapabilities?.() ?? null) : null;
      edit = await composeChange(head.state, change, selfOf(reg), view.certificates(), { endsRights: lists?.includes('rl2.removal') ?? null });
      draft = await successorDraft(head, at);
      await edit.apply(draft);
    } catch (error) {
      if (error instanceof RefusedEdit) return { ok: false, reason: 'refused', findings: error.findings };
      if (error instanceof StaleEdit) return { ok: false, reason: 'stale', detail: error.message, findings: [] };
      return { ok: false, reason: 'invalid', detail: (error as Error).message, findings: [] };
    }
    const findings = await checkSuccessor(head.state, draft, superseded, new Date(at), { certificates: view.certificates() });
    if (findings.some((f) => f.level === 'refuse')) return { ok: false, reason: 'refused', findings };
    const warnings = findings.filter((f) => f.level === 'warn').map((f) => f.detail);
    return { ok: true, edit, warnings, digest: await digestOf(canonicalize({ change, lines: edit.lines, warnings })) };
  }

  /**
   * M4b: a machine is listed only by an enrollment's approval, which composes it from the key it checked. M4c: a
   * delegation is listed only by the create transaction, which stores its code before it publishes.
   */
  const enrolledOnly = (change: OrgChange): Refused | null =>
    change.kind === 'machine.add' || change.kind === 'machine.replace'
      ? { ok: false, reason: 'invalid', detail: "a machine is enrolled through Enroll, which checks the machine's key: nothing was composed", findings: [] }
      : change.kind === 'delegation.add'
        ? { ok: false, reason: 'invalid', detail: 'a delegation is created through Create…, which stores its code: nothing was composed', findings: [] }
        : null;

  async function preview(raw: OrgChange): Promise<PreviewResult> {
    const standing = changeStanding() ?? enrolledOnly(raw);
    if (standing !== null) return standing;
    const change = normalizeChange(raw);
    const v = heldView()!;
    const shown = await shownChange(v, change);
    if (!shown.ok) return shown;
    return { ok: true, change, lines: [...shown.edit.lines], warnings: shown.warnings, digest: shown.digest };
  }

  /** A preview's refusal as a sign's: `refused` with its findings' words in `detail`. */
  const asSign = (refusal: Refused): SignResult =>
    refusal.reason === 'refused'
      ? { ok: false, reason: 'refused', detail: refusal.findings.filter((f) => f.level === 'refuse').map((f) => f.detail).join('; ') }
      : { ok: false, reason: refusal.reason, ...(refusal.detail === undefined ? {} : { detail: refusal.detail }) };

  async function change(raw: OrgChange, digest: string): Promise<SignResult> {
    const standing = changeStanding() ?? enrolledOnly(raw);
    if (standing !== null) return asSign(standing);
    const c = composed!;
    // Normalizing keeps a previewed change as it was; one sent without the id its preview gave reads `stale` below.
    const change = normalizeChange(raw);
    const stale = 'the change, or the org state it changes, is not the one shown: nothing was signed';
    const v = heldView()!;
    const shown = await shownChange(v, change);
    if (!shown.ok) return asSign(shown);
    if (shown.digest !== digest) return { ok: false, reason: 'stale', detail: stale };
    // M4b: the machine a drop takes out, by the name the sheet showed it under (its lines name it): its hub row goes with
    // the slot, deleted once the signer settles this state.
    const dropped = change.kind === 'machine.drop' ? v.head().state.machines.find((m) => m.ref === change.ref) : undefined;
    // Composed again on the head the signer drafts from (the hub's, after its read), and signed only if it still says
    // what was shown, as `revokeSuperseded` does: `stale` before Touch ID.
    const apply = async (draft: OrgState): Promise<void> => {
      const at = heldView();
      const fresh = at === null ? null : await shownChange(at, change);
      if (fresh !== null && !fresh.ok && fresh.reason === 'refused') throw new RefusedEdit(fresh.findings as Finding[]);
      if (fresh === null || !fresh.ok || fresh.digest !== digest) throw new StaleEdit(stale);
      await fresh.edit.apply(draft);
    };
    const hubRow = dropped === undefined ? {} : { hubRow: { name: dropped.name, ref: dropped.ref, pub: dropped.pub } };
    const result = signResult(await c.signer.sign({ summary: shown.edit.summary, lines: shown.edit.lines, apply, ...hubRow }));
    // Settled at once: its delete was queued in the settlement, and the answer waits for it, so the status it leaves is said.
    if (result.ok && dropped !== undefined) await rowWork;
    // M4c: a renewal's or a drop's hub half, queued in the settlement, likewise
    if (result.ok && (change.kind === 'delegation.renew' || change.kind === 'delegation.drop')) await delegations.idle();
    return result;
  }

  // ---- M4b: a dropped machine's hub row ----

  /** The settled drops' deletes, one at a time, in settlement order. */
  let rowWork: Promise<unknown> = Promise.resolve();
  function queueRowDelete(row: HubRow): void {
    const turn = rowWork.then(() => deleteRow(row));
    rowWork = turn.catch((error: unknown) => log(`deleting the hub's row for ${row.name} failed: ${(error as Error).message}`));
  }

  /** The hub row of a machine just dropped, deleted as `machine drop` deletes it: 200, or 404 for a row already gone. */
  async function deleteRow(row: HubRow): Promise<DropRetryResult> {
    if (listedAgain(row)) return leftAlone(row, `the org lists ${row.name} again: its hub row is that machine's`);
    const hub = signerHub();
    if (hub === null) return offerAgain(row, { ok: false, kind: 'unreachable', detail: 'no hub sign-in' });
    // A sign-out meanwhile took the rows left with it: they were that sign-in's. A cancelled attempt is no sign-out.
    const asked = signIns;
    const ended = () => asked !== signIns || closed;
    const over: DropRetryResult = { ok: false, reason: 'hub', detail: 'the sign-in ended: nothing more is offered' };
    // The rows first: the hub binds a keyed delete to the key the row's enrollment posted, so a row that posted none (one
    // re-enrolled in place and never listed) would be answered `revoked` and left; it is deleted by name, as before.
    const rows = await hub.machines();
    if (ended()) return over;
    if (!rows.ok) return offerAgain(row, rows);
    const held = rows.value.find((r) => machineNameKey(r.name) === machineNameKey(row.name));
    if (held === undefined) return gone(row, 'was already gone');
    if (held.key !== null && (held.key.ref !== row.ref || held.key.pub !== row.pub)) {
      return leftAlone(row, `the hub's row for ${row.name} holds another machine's key: it is that machine's`);
    }
    // The route is keyed by name: once the held head lists the name again (a re-enrollment, adopted with the drop or
    // after it), the row is that machine's, and deleting it would revoke its live credential. Checked again here, just
    // before the send, since the read was an await: on every path (the settlement, its queue, Retry).
    if (listedAgain(row)) return leftAlone(row, `the org lists ${row.name} again: its hub row is that machine's`);
    const deleted = await hub.deleteMachine(row.name, held.key === null ? undefined : { ref: row.ref, pub: row.pub });
    if (ended()) return over;
    if (!deleted.ok) return offerAgain(row, deleted);
    // A keyed 200 is the hub's acknowledgement, not proof of a deletion: under the key-bound precondition it also
    // answers 200 when the row's key no longer matched and it touched nothing. Either way the cleanup is done.
    const said = { deleted: 'was deleted', acknowledged: 'is cleaned up: the hub acknowledged the removal', absent: 'was already gone' }[deleted.value];
    return gone(row, said);
  }
  const listedAgain = (row: HubRow) => (heldView()?.head().state.machines ?? []).some((m) => machineNameKey(m.name) === machineNameKey(row.name));
  /** `row` off the status, if it was there. */
  function unlist(row: HubRow): void {
    const left = hubRowsLeft.filter((r) => r.name !== row.name);
    if (left.length === hubRowsLeft.length) return;
    hubRowsLeft = left;
    changed();
  }
  function gone(row: HubRow, said: string): DropRetryResult {
    log(`the hub's row for ${row.name} ${said}`);
    unlist(row);
    return { ok: true };
  }
  /** Nothing sent, nothing offered again: the row is another machine's. */
  function leftAlone(row: HubRow, why: string): DropRetryResult {
    log(`${why}, and is not deleted`);
    unlist(row);
    return { ok: false, reason: 'none', detail: why };
  }
  function offerAgain(row: HubRow, failed: Exclude<HubResult<unknown>, { ok: true }>): DropRetryResult {
    const why = failed.kind === 'status' ? `${failed.status} ${failed.error ?? 'with no code'}` : failed.kind;
    log(`the hub's row for ${row.name} was not deleted (${why}): it is offered again`);
    hubRowsLeft = [...hubRowsLeft.filter((r) => r.name !== row.name), row];
    changed();
    return failed.kind === 'status' ? { ok: false, reason: 'refused', detail: `the hub answered ${why}` } : { ok: false, reason: 'hub', detail: 'the hub was not reached: try again' };
  }
  /** The route alone, for a row `hubRowsLeft` names; none once the held head lists that name again (re-enrolled since). */
  async function dropRetry(name: string): Promise<DropRetryResult> {
    const row = hubRowsLeft.find((r) => r.name === name);
    if (row === undefined) return { ok: false, reason: 'none', detail: "no dropped machine of that name awaits its hub row's delete" };
    return deleteRow(row);
  }

  /** M4a's pairing: this Mac as the approving device, one at a time, never beside another of the session's attempts. */
  const pairing = createPairing({
    context: () => {
      const reg = registration;
      const v = heldView();
      if (closed || reg === null || v === null || !answering()) return null;
      return { hub: reg.hub, self: selfOf(reg), head: v.head(), maySign: composed !== null && maySign(composed.signer), client: signerHub() };
    },
    busy: () => attempt !== null || signingOut || enrollment.running(),
    sign: async (edit) => (composed === null ? notSigning : signResult(await composed.signer.sign(edit))),
    changed: () => changed(),
    timing: deps.timing,
    now: deps.now,
    log,
  });

  /**
   * RW11 H3: a signed state that carried one enrollment was dropped, since that enrollment ended or another state came first.
   * The open sheet or SSH run it was signed in says so itself; for any other (signed before a restart, in a sheet closed
   * since, or by an SSH run that ended while it waited) the person is told here, and what still stands of it is ended.
   */
  function enrollmentDropped(e: { name: string; ref: string; pub: string; ended: boolean }): void {
    changed();
    if (enrollment.dropped(e.pub, e.ended)) return;
    deps.signing?.notify(`${e.name} was not enrolled: ${e.ended ? 'its enrollment had ended' : 'another change to the org was signed first'}. Enroll it again when you’re ready.`);
    background('ending what enrollments were left', () => enrollment.sweep());
  }

  /** RW11 H3: what a new key for the machine `ref` interrupts: the hub's word and the machine's own, each asked now. */
  async function enrollEffect(ref: string): Promise<EnrollEffect> {
    const hub = signerHub();
    const me = hub === null ? null : await hub.me();
    if (me === null || !me.ok) return { effect: 'unknown', silent: 'hub' };
    if (!me.value.features.includes('attempts')) return { effect: 'stops', older: 'hub' };
    if (ref === deps.local) return { effect: 'works' }; // this Mac's MAWS is this build
    const lists = deps.grants?.link(ref as MachineRef)?.peerCapabilities?.() ?? null;
    if (lists === null) return { effect: 'unknown', silent: 'machine' };
    return lists.includes('rl2.attempt') ? { effect: 'works' } : { effect: 'stops', older: 'machine' };
  }

  /** M4b's enrollment: this Mac as the enrolling admin's device, one at a time, never beside another of the session's attempts. */
  const enrollment = createEnrollment({
    context: () => {
      const reg = registration;
      const v = heldView();
      if (closed || reg === null || v === null || !answering()) return null;
      return { hub: reg.hub, self: selfOf(reg), head: v.head(), certificates: v.certificates(), maySign: composed !== null && maySign(composed.signer), client: signerHub() };
    },
    busy: () => attempt !== null || signingOut || pairing.running(),
    own: ownAttempts,
    waits: async (pub) => (composed === null ? true : waitingStateLists(composed.store, pub)), // unread yet: it may
    sign: async (edit) => (composed === null ? notSigning : signResult(await composed.signer.sign(edit))),
    changed: () => changed(),
    timing: deps.timing,
    now: deps.now,
    log,
  });

  // Board ticket 934: who hears the sign-in end or the session close (the SSH run, which stops, §11)
  const endedListeners = new Set<() => void>();
  const sessionEnded = () => {
    for (const listener of [...endedListeners]) {
      try {
        listener();
      } catch (error) {
        log(`a listener of the sign-in's end failed: ${(error as Error).message}`);
      }
    }
  };
  // Board ticket 934 (Add machine over SSH, A36): the enrollment as the SSH run takes it, its head read again through the
  // feed's own sync, and the signer's slot as the run classifies a stopped run's candidate by it (A34).
  const enrollPort = createEnrollPort({
    enrollment,
    view: () => heldView(),
    hub: () => registration?.hub ?? null,
    slot: () => {
      if (composed === null) return null;
      const file = composed.store.get();
      const pending = composed.signer.pending();
      if (file === 'damaged' || file.pending === null || pending === null) return null;
      // what it waits on, by the signer's facts (Decision Log 42): its hub disabled or the slot held back, a refusal of the
      // hub's other than a lost race the signer judges itself, or neither
      const waits = signerHub() === null || pending.unsent !== null ? 'blocked' : pending.refused !== null && !isRaceRefusal(pending.refused) ? 'refused' : 'retrying';
      return { state: file.pending.signed.state, fork: pending.fork, waits };
    },
    reread: () => sync(),
    onChanged: (listener) => {
      const told = () => listener();
      statusListeners.add(told);
      return () => void statusListeners.delete(told);
    },
    onEnded: (listener) => {
      endedListeners.add(listener);
      return () => void endedListeners.delete(listener);
    },
  });

  // ---- M4c: the delegations ----

  /** M4c's delegations (delegations.ts): the create transaction, its custody, the hub halves and the hub's key list. */
  const delegations = createDelegations({
    context: () => {
      const reg = registration;
      const v = heldView();
      if (closed || reg === null || v === null || !answering()) return null;
      return { hub: reg.hub, self: selfOf(reg), head: v.head(), certificates: v.certificates(), client: signerHub(), signIn: signIns };
    },
    standing: () => {
      const refusal = changeStanding();
      return refusal === null ? null : asSign(refusal);
    },
    busy: () => attempt !== null || signingOut,
    signer: () => composed?.signer ?? null,
    slotState: () => {
      const file = composed?.store.get();
      return file === undefined || file === 'damaged' || file.pending === null ? null : file.pending.signed.state;
    },
    check: async (change) => {
      const v = heldView();
      if (v === null) return notSigning;
      const shown = await shownChange(v, change);
      return shown.ok ? null : asSign(shown);
    },
    stateAt: (version) => heldView()?.since(version - 1).states.find((s) => s.state.version === version)?.state ?? null,
    secrets: deps.delegations?.secrets ?? null,
    destination: deps.delegations?.destination ?? null,
    changed: () => changed(),
    timing: deps.timing,
    now: deps.now,
    log,
  });

  // ---- M4b: the grants ----

  /** The sign-in a grant is made under: answering, a head held, a record signer for this profile's keys. */
  function grantsContext() {
    const reg = registration;
    const v = heldView();
    const signer = recordSigner;
    if (closed || deps.grants === undefined || reg === null || v === null || signer === null || !answering()) return null;
    return { org: reg.org, member: reg.member.id, device: reg.device, head: v.head().state, certificates: v.certificates(), signer, signIn: signIns };
  }
  /** grants.json's store, loaded once, at its first need (a signed-in profile's). */
  let grantsStore: Promise<GrantsStore> | null = null;
  const grantsListeners = new Set<(ref: string) => void>();
  /** The head pushed to a machine before a grant goes there (deliveries.ts), over the grants' links and the held view. */
  const grantsPush = createHeadPush({ link: (ref) => deps.grants?.link(ref) ?? null, view: heldView, timing: deps.timing, log });
  const grants = createGrants({
    context: grantsContext,
    store: () => (grantsStore ??= createGrantsStore({ files, commit: grantsCommit, registration: () => registration, markRegistration: () => markRegistration('grants'), log })),
    local: deps.local ?? null,
    door: deps.grants?.door ?? { act: async () => ({ state: 'refused', reason: 'unavailable' }), grants: async () => ({ ok: false, code: 'unavailable' }) },
    link: (ref) => deps.grants?.link(ref) ?? null,
    roster: () => deps.grants?.roster() ?? [],
    onRoster: (listener) => deps.grants?.onRoster(listener) ?? (() => {}),
    bringTo: (ref, version) => grantsPush.bringTo(ref, version),
    changed: (ref) => {
      for (const listener of [...grantsListeners]) {
        try {
          listener(ref);
        } catch (error) {
          log(`a grants listener failed: ${(error as Error).message}`);
        }
      }
    },
    timing: deps.timing,
    now: deps.now,
    log: deps.log,
  });

  // ---- M7a: the project channels ----

  const channelSession = { current: () => computeCurrent(), onChanged };
  const channels = createChannels({
    session: channelSession,
    store: channelStore(files, log),
    commit: channelCommit,
    socket: deps.channelSocket,
    wake: deps.wake,
    reach: deps.reach,
    ...(deps.channelMachines === undefined
      ? {}
      : { machines: createChannelMachines({ ...deps.channelMachines, session: channelSession, store: machinesStore(files, log), commit: channelCommit, timing: deps.timing, now: deps.now, log: deps.log }) }),
    fetch: deps.fetch,
    timing: deps.timing,
    now: deps.now,
    log: deps.log,
  });

  // ---- startup ----

  async function load(): Promise<void> {
    const check = await files.check();
    if (check === null) return; // never signed in: no keys, no files, no requests
    const read = await files.read(REGISTRATION_FILE);
    if (!isRegistrationFile(read)) {
      if (read !== null) log(`${REGISTRATION_FILE} is malformed; this profile reads as never signed in`);
      return;
    }
    let reg = read;
    registration = reg;
    if (!check.ok) {
      problem = 'directory';
      log(`${files.dir} is refused: ${check.detail}`);
      return;
    }
    // M3: a rekey a crash cut off is finished (or dropped) before the keys are looked for.
    if (reg.rekey !== undefined) {
      const target = reg.rekey.device;
      try {
        reg = await replayRekey(reg);
        registration = reg;
      } catch (error) {
        log(`the rekey to device ${target.slice(0, 8)} was not finished at load (${(error as Error).message}); it is tried again at the next start`);
      }
    }
    if (reg.signedOut) {
      await files.remove(ACCESS_FILE);
    } else {
      const access = await files.read(ACCESS_FILE);
      if (isAccessFile(access) && access.hub === reg.hub) credential = fromAccessFile(access);
      else {
        log(`${ACCESS_FILE} is absent or not this hub's: signed out`);
        registration = { ...reg, signedOut: true };
      }
    }
    if (credential?.kind === 'access' && Date.parse(credential.expires) - timing.TOKEN_SKEW_MS <= now()) hubAccess = 'expired';
    const keyFile = join(deps.userData, 'device', 'keys.json');
    const present = await lstat(keyFile).then(
      () => true,
      () => false,
    );
    if (!present) {
      refused = { code: 'keys', detail: `${keyFile} is gone` };
      log(`${keyFile} is gone: this device can't sign in`);
    } else {
      try {
        const loadedKeys = await loadKeys(deps.userData, keyDeps());
        const prepared = await prepareKeys(loadedKeys, reg.org, reg.member.id);
        keys = loadedKeys;
        facts = prepared.facts;
        stateSigner = prepared.stateSigner;
        recordSigner = prepared.recordSigner;
      } catch (error) {
        refused = { code: 'keys', detail: error instanceof DeviceKeysError ? error.reason : (error as Error).message };
        log(`the device keys don't load: ${(error as Error).message}`);
      }
    }
    const saver = anchorSaver();
    const started = await startHeldOrg({ files, anchor: reg.anchor, saveAnchor: saver.save, open, log });
    if (started.ok) {
      saver.hold(started.held);
      // A crash between chain.json and the anchor left the anchor below the held head: it is moved up.
      const moved = saver.kept();
      if (moved !== null) await writeAnchor(started.held, moved).catch((error: unknown) => log(`the anchor was not moved up at load: ${(error as Error).message}`));
    } else {
      problem = 'held-chain';
      log(`the held org chain fails its check (${started.reason}): closed until the hub's chain holds the anchored state, or a re-anchor`);
    }
  }

  /**
   * The rekey's replay (M3, "New keys"): the file holding the intent's device id is found among keys.json and
   * keys.next.json, the renames completed as far as they got, and step 4 written; with no file holding it (the next keys
   * were lost before step 2) the intent is dropped and the old registration stands.
   */
  async function replayRekey(reg: RegistrationFile): Promise<RegistrationFile> {
    const target = reg.rekey!.device;
    const where = await keyFiles.find(deps.userData, target);
    let next: RegistrationFile;
    if (where === null) {
      next = withoutRekey(reg);
      log(`no key file holds device ${target.slice(0, 8)} a rekey named: the rekey is dropped and device ${reg.device.slice(0, 8)} stands`);
    } else {
      await keyFiles.promote(deps.userData);
      next = { ...withoutRekey(reg), device: target };
      log(`a rekey a crash cut off was finished: device ${reg.device.slice(0, 8)} is now ${target.slice(0, 8)}`);
    }
    await commit(() => files.write(REGISTRATION_FILE, next));
    return next;
  }

  const fromAccessFile = (file: AccessFile): HubCredential =>
    file.kind === 'access' ? { kind: 'access', token: file.token, expires: file.expires, email: file.email } : { kind: 'standin', user: file.user };
  const toAccessFile = (hub: string, cred: HubCredential): AccessFile =>
    cred.kind === 'access' ? { version: 1, hub, kind: 'access', token: cred.token, expires: cred.expires, email: cred.email } : { version: 1, hub, kind: 'standin', user: cred.user };

  // ---- attempts ----

  function loginFor(hub: string): AccessLogin | null {
    const admission = hubAdmission(hub, { packaged: deps.packaged, env: deps.env });
    if (admission === null) return null;
    return admission.kind === 'standin' ? standinLogin(admission.user) : transfer;
  }

  /**
   * Runs `body` as the one attempt: fenced, cancellable, its refusal reported on the status under the attempt's name
   * (`refused.attempt`, so the Org page shows it under the control that sent it).
   */
  function run(what: string, kind: NonNullable<OrgRefusal['attempt']>, body: (signal: AbortSignal, fence: () => void) => Promise<void>, onEnd: () => void): void {
    const controller = new AbortController();
    attempt = controller;
    attemptNo = ++attempts;
    attemptEnded = false;
    const no = attemptNo;
    log(`attempt ${no}: ${what}, pid ${process.pid}`);
    const ended = (how: string) => {
      if (attemptNo === no) endAttempt(how);
    };
    const mine = generation;
    const fence = () => {
      if (generation !== mine || closed) throw new Fenced();
    };
    void body(controller.signal, fence)
      .then(() => ended('done'))
      .catch((error: unknown) => {
        if (error instanceof Fenced || generation !== mine || closed) {
          ended('fenced');
          return;
        }
        if (error instanceof Refusal) refused = { ...error.refusal, attempt: kind };
        else if (error instanceof AccessLoginError) refused = error.reason === 'cancelled' ? undefined : { code: 'access', detail: error.reason, attempt: kind };
        else if (controller.signal.aborted) refused = undefined;
        else {
          refused = { code: 'hub', detail: (error as Error).message, attempt: kind };
          log(`an attempt failed: ${(error as Error).message}`);
        }
        if (refused !== undefined) log(`refused ${refused.code}${refused.detail === undefined ? '' : ` (${refused.detail})`}`);
        ended(refused === undefined ? 'ended' : `refused ${refused.code}`);
      })
      .finally(() => {
        if (attempt === controller) attempt = null;
        if (generation !== mine) return;
        onEnd();
        changed();
      });
  }

  /** `/api/me` must name `org` and `member`, else `not-member` (naming the email Access signed in, when known). */
  async function checkMe(hub: HubClient, cred: HubCredential, org: string, member: string, signal: AbortSignal): Promise<Me> {
    const answer = await meWithGrace(hub, signal);
    const email = (named: string | null | undefined) => named ?? tokenEmail(cred) ?? undefined;
    if (!answer.ok) {
      if (answer.kind === 'denied') refuse('not-member', email(null));
      if (answer.kind === 'credentials') refuse('access', `Access refused the sign-in (${answer.status})`);
      if (answer.kind === 'unreachable') refuse('hub', answer.detail);
      if (answer.kind === 'status') refuse('hub', `${answer.status}${answer.error === null ? '' : ` ${answer.error}`}`);
    }
    if (answer.value.org.id !== org || answer.value.member.id !== member) refuse('not-member', answer.value.member.email);
    return answer.value;
  }

  /** The chain from genesis, verified as one whole run against `pins`. */
  async function pinnedChain(hub: HubClient, org: string, pins: OrgPins, signal: AbortSignal): Promise<{ chain: SignedOrgState[]; transitions: Signed<RootTransition>[]; certificates: Certificates; head: SignedOrgState }> {
    const read = await hub.chain(0, signal);
    if (!read.ok) {
      if (read.kind === 'credentials') refuse('access', `Access answered ${read.status}`);
      if (read.kind === 'denied') refuse('not-member');
      return refuse('hub', read.kind === 'unreachable' ? read.detail : `${read.status}${read.error === null ? '' : ` ${read.error}`}`);
    }
    const served = read.value;
    const verdict = await verifyPinnedChain(served.chain, served.transitions, pins);
    if (!verdict.ok) refuse('chain', verdict.code);
    const run = verdict as Extract<typeof verdict, { ok: true }>;
    if (run.adopted.length !== served.chain.length) refuse('chain', `the run stops at version ${run.head.state.version} of ${served.chain.length}`);
    if (served.head === null || (await stateHash(served.head.state)) !== (await stateHash(run.head.state))) refuse('chain', 'the served head is not the run\'s last state');
    if (run.head.state.org !== org) refuse('chain', `the chain is org ${run.head.state.org}`);
    return { chain: run.adopted, transitions: run.transitions, certificates: served.certificates ?? { certs: [], retirements: [] }, head: run.head };
  }

  function register(text: string): OrgAttempt {
    if (closed || !ready || attempt !== null || signingOut) return { ok: false, reason: { code: 'busy' } };
    const code = decodePairingCode(text.trim());
    if (code === null || loginFor(code.hub) === null) return { ok: false, reason: { code: 'bad-code' } };
    if (registration !== null) {
      if (code.org !== registration.org || code.hub !== registration.hub) return { ok: false, reason: { code: 'other-org' } };
      return signIn();
    }
    if (problem === 'directory') return { ok: false, reason: { code: 'directory' } };
    refused = undefined;
    registering = { step: 'browser', org: code.org, hub: code.hub, fingerprint: null, expires: null };
    changed();
    run(
      `register (org ${code.org})`,
      'register',
      (signal, fence) => registerWith(code, signal, fence),
      () => (registering = null),
    );
    return { ok: true };
  }

  async function registerWith(code: PairingCode, signal: AbortSignal, fence: () => void): Promise<void> {
    const step = (next: Partial<Registering>) => {
      fence();
      registering = { ...registering!, ...next };
      changed();
    };
    const cred = await loginFor(code.hub)!(code.hub, { signal });
    step({ step: 'checking' });
    const hub = client(code.hub, cred);
    const me = await checkMe(hub, cred, code.org, code.member, signal);
    fence();
    let made: DeviceKeys;
    try {
      made = await loadKeys(deps.userData, keyDeps());
    } catch (error) {
      return refuse('keys', error instanceof DeviceKeysError ? error.reason : (error as Error).message);
    }
    const entry = await deviceEntry(made);
    const pins: OrgPins = { roots: code.roots, recoveryPub: code.recoveryPub };
    const first = await pinnedChain(hub, code.org, pins, signal);
    fence();
    let head = first.head;
    const chain = [...first.chain];
    const transitions = [...first.transitions];
    let certificates = first.certificates;
    if (!lists(head, code.member, entry)) {
      const removed = await removedReason(head, code.member, entry);
      if (removed !== null) refuse('removed', removed);
      const mac = await pairingMac(base64urlDecode(code.k), { org: code.org, member: code.member, device: entry });
      const posted = await hub.postPending({ deviceId: entry.id, class: 'native-mac', keyStorage: 'software', channelPub: entry.channelPub, stepUpPub: entry.stepUpPub!, mac }, signal);
      if (!posted.ok) refuse('hub', posted.kind === 'status' ? `${posted.status}${posted.error === null ? '' : ` ${posted.error}`}` : posted.kind);
      const expires = (posted as Extract<typeof posted, { ok: true }>).value.pending.expires;
      step({ step: 'approval', fingerprint: await pairingFingerprint(code.org, code.member, entry), expires });
      log(`posted this device's entry ${entry.id.slice(0, 8)}; waiting for approval until ${expires}`);
      while (!lists(head, code.member, entry)) {
        if (now() >= Date.parse(expires)) refuse('expired');
        await sleep(Math.min(timing.APPROVAL_POLL_MS, Math.max(0, Date.parse(expires) - now())), signal);
        fence();
        const read = await hub.chain(head.state.version, signal);
        fence();
        if (!read.ok) {
          if (read.kind === 'unreachable') continue;
          if (read.kind === 'credentials') refuse('access', `Access answered ${read.status}`);
          if (read.kind === 'denied') refuse('not-member', me.member.email);
          continue;
        }
        const advanced = await advanceHead(head, read.value.chain, read.value.transitions, transitions.map((t) => t.body));
        chain.push(...advanced.adopted);
        transitions.push(...advanced.transitions);
        head = advanced.head;
        if (read.value.certificates !== null) certificates = read.value.certificates;
      }
    }
    const prepared = await prepareKeys(made, code.org, code.member);
    fence();
    // Done: chain.json, access.json, then registration.json, the commit point.
    await commit(async () => {
      fence();
      const dir = await files.ensure();
      if (!dir.ok) refuse('directory', dir.detail);
      const saver = anchorSaver();
      const started = await startHeldOrg({ files, anchor: null, pins, first: { chain, transitions, certificates }, saveAnchor: saver.save, open, log });
      if (!started.ok) refuse('chain', started.reason);
      fence();
      await files.write(ACCESS_FILE, toAccessFile(code.hub, cred));
      fence();
      const reg: RegistrationFile = {
        version: 1,
        hub: code.hub,
        org: code.org,
        member: { id: code.member, email: me.member.email },
        device: entry.id,
        pins,
        anchor: saver.kept()!,
        registered: new Date(now()).toISOString(),
        signedOut: false,
      };
      await files.write(REGISTRATION_FILE, reg);
      const view = (started as Extract<typeof started, { ok: true }>).held;
      try {
        fence();
      } catch (error) {
        // Cancelled while the commit point was being written: take it back, so a cancel writes nothing.
        await files.remove(REGISTRATION_FILE).catch(() => {});
        throw error;
      }
      registration = reg;
      credential = cred;
      keys = made;
      facts = prepared.facts;
      stateSigner = prepared.stateSigner;
      recordSigner = prepared.recordSigner;
      hubAccess = 'connecting';
      problem = null;
      refused = undefined;
      registering = null;
      saver.hold(view);
      log(`registered device ${entry.id.slice(0, 8)} in org ${code.org}, at version ${view.head().state.version}`);
      changed(true);
    });
    compose();
  }

  function signIn(): OrgAttempt {
    if (closed || !ready || attempt !== null || signingOut) return { ok: false, reason: { code: 'busy' } };
    const reg = registration;
    if (reg === null) return { ok: false, reason: { code: 'busy', detail: 'no registration to sign in to' } };
    if (problem === 'directory') return { ok: false, reason: { code: 'directory' } };
    const login = loginFor(reg.hub);
    if (login === null) return { ok: false, reason: { code: 'bad-code', detail: 'this build does not admit the registration\'s hub' } };
    refused = undefined;
    signingIn = true;
    changed();
    run(
      `sign in (org ${reg.org})`,
      'signIn',
      async (signal, fence) => {
        const cred = await login(reg.hub, { signal });
        fence();
        await checkMe(client(reg.hub, cred), cred, reg.org, reg.member.id, signal);
        // Only the marker is this attempt's: the registration is read at the commit's turn, so an anchor an adoption
        // wrote meanwhile stays. A sign-out since then fences it before each write.
        await commit(async () => {
          fence();
          await files.write(ACCESS_FILE, toAccessFile(reg.hub, cred));
          fence();
          await files.write(REGISTRATION_FILE, { ...registration!, signedOut: false });
          fence();
          registration = { ...registration!, signedOut: false };
          credential = cred;
          hubAccess = 'connecting';
          signingIn = false;
          log('signed in to the hub again');
          changed(true);
        });
        if (problem === 'held-chain') background('taking the hub\'s chain', recoverFromHub);
      },
      () => (signingIn = false),
    );
    return { ok: true };
  }

  function reanchor(text: string): OrgAttempt {
    if (closed || !ready || attempt !== null || signingOut || problem !== 'held-chain' || registration === null) return { ok: false, reason: { code: 'busy' } };
    const reg = registration;
    const code = decodePairingCode(text.trim());
    if (code === null || loginFor(code.hub) === null) return { ok: false, reason: { code: 'bad-code' } };
    if (code.org !== reg.org || code.hub !== reg.hub || code.member !== reg.member.id) return { ok: false, reason: { code: 'other-org' } };
    if (keys === null) return { ok: false, reason: { code: 'keys' } };
    const k = keys;
    refused = undefined;
    signingIn = !hubLive();
    changed();
    run(
      `re-anchor (org ${reg.org})`,
      'reanchor',
      async (signal, fence) => {
        const cred = hubLive() ? credential! : await loginFor(code.hub)!(code.hub, { signal });
        fence();
        const hub = client(code.hub, cred);
        await checkMe(hub, cred, code.org, code.member, signal);
        const pins: OrgPins = { roots: code.roots, recoveryPub: code.recoveryPub };
        const first = await pinnedChain(hub, code.org, pins, signal);
        fence();
        const entry = await deviceEntry(k);
        if (entry.id !== reg.device || !lists(first.head, code.member, entry)) refuse('removed', 'the org state doesn\'t list this device with its keys');
        await commit(async () => {
          fence();
          // A recovery that took the hub's chain first stands: there is nothing left to re-anchor.
          if (problem !== 'held-chain' || held !== null || registration === null || !sameTrust(registration, reg)) {
            log('the held chain was opened again before the re-anchor\'s turn; it writes nothing');
            throw new Fenced();
          }
          const saver = anchorSaver();
          const started = await startHeldOrg({ files, anchor: null, pins, first, saveAnchor: saver.save, open, log });
          if (!started.ok) refuse('chain', started.reason);
          fence();
          if (cred !== credential) {
            await files.write(ACCESS_FILE, toAccessFile(reg.hub, cred));
            fence();
          }
          const next: RegistrationFile = { ...registration, pins, anchor: saver.kept()!, signedOut: false };
          await files.write(REGISTRATION_FILE, next);
          fence();
          registration = next;
          credential = cred;
          hubAccess = 'connecting';
          signingIn = false;
          problem = null;
          saver.hold((started as Extract<typeof started, { ok: true }>).held);
          log(`re-anchored at version ${first.head.state.version}`);
          changed(true);
        });
      },
      () => (signingIn = false),
    );
    return { ok: true };
  }

  /**
   * M3's new keys: offered for a key file without the backup mark, or a device the org removed. The old device stays
   * signed in until the held head lists the new entry; then the promotion runs as one transaction (the file's header).
   */
  function rekey(text: string): OrgAttempt {
    if (closed || !ready || attempt !== null || signingOut) return { ok: false, reason: { code: 'busy' } };
    // M4a: a pairing this Mac runs is the session's attempt too, and the two never run side by side.
    if (pairing.running()) return { ok: false, reason: { code: 'busy', detail: 'a pairing is under way: cancel it first' } };
    if (enrollment.running()) return { ok: false, reason: { code: 'busy', detail: 'an enrollment is under way: cancel it first' } };
    const reg = registration;
    if (reg === null || reg.signedOut) return { ok: false, reason: { code: 'busy', detail: 'sign in to the org first' } };
    // A promotion that failed after its intent was written is the next start's to finish: new keys now would replace its own.
    if (reg.rekey !== undefined) return { ok: false, reason: { code: 'busy', detail: 'a rekey is still being finished: restart MAWS' } };
    if (problem === 'directory') return { ok: false, reason: { code: 'directory' } };
    if (heldView() === null) return { ok: false, reason: { code: 'busy', detail: 'no org state is held: re-anchor first' } };
    const code = decodePairingCode(text.trim());
    if (code === null || loginFor(code.hub) === null) return { ok: false, reason: { code: 'bad-code' } };
    if (code.org !== reg.org || code.hub !== reg.hub || code.member !== reg.member.id) return { ok: false, reason: { code: 'other-org' } };
    const old = keys;
    if (old === null) return { ok: false, reason: { code: 'keys' } };
    if (old.excludedFromBackupAtCreation && listed()) return { ok: false, reason: { code: 'busy', detail: 'this Mac\'s keys need no replacing' } };
    refused = undefined;
    rekeying = { step: hubLive() ? 'checking' : 'browser', fingerprint: null, expires: null };
    changed();
    run(
      `rekey (org ${reg.org})`,
      'rekey',
      (signal, fence) => rekeyWith(code, reg, old, signal, fence),
      () => (rekeying = null),
    );
    return { ok: true };
  }

  async function rekeyWith(code: PairingCode, reg: RegistrationFile, old: DeviceKeys, signal: AbortSignal, fence: () => void): Promise<void> {
    const step = (next: Partial<Rekeying>) => {
      fence();
      rekeying = { ...rekeying!, ...next };
      changed();
    };
    const prior = keyWork;
    let release!: () => void;
    keyWork = new Promise((resolve) => (release = resolve));
    let made: DeviceKeys | null = null;
    /** Step 1 is on disk: from here the promotion runs to its end, here or at the next start, whatever ends the attempt. */
    let recorded = false;
    try {
      await prior;
      fence();
      if (keys !== old || registration?.device !== reg.device) refuse('busy', 'this Mac\'s keys changed meanwhile');
      // An attempt ahead of this one may have recorded its intent and then failed to promote: its next keys are the
      // replay's, so none are made over them (the entry guard saw the registration before that intent was written).
      if (registration.rekey !== undefined) refuse('busy', 'a rekey is still being finished: restart MAWS');
      const cred = hubLive() ? credential! : await loginFor(code.hub)!(code.hub, { signal });
      step({ step: 'checking' });
      const hub = client(code.hub, cred);
      const me = await checkMe(hub, cred, code.org, code.member, signal);
      fence();
      try {
        made = await keyFiles.createNext(deps.userData, keyDeps());
      } catch (error) {
        refuse('keys', error instanceof DeviceKeysError ? error.reason : (error as Error).message);
      }
      fence();
      const entry = await deviceEntry(made);
      const startView = heldView();
      if (startView === null) refuse('chain', 'no org state is held');
      if (!lists(startView.head(), code.member, entry)) {
        const removed = await removedReason(startView.head(), code.member, entry);
        if (removed !== null) refuse('removed', removed);
        const mac = await pairingMac(base64urlDecode(code.k), { org: code.org, member: code.member, device: entry });
        const posted = await hub.postPending({ deviceId: entry.id, class: 'native-mac', keyStorage: 'software', channelPub: entry.channelPub, stepUpPub: entry.stepUpPub!, mac }, signal);
        if (!posted.ok) refuse('hub', posted.kind === 'status' ? `${posted.status}${posted.error === null ? '' : ` ${posted.error}`}` : posted.kind);
        const expires = (posted as Extract<typeof posted, { ok: true }>).value.pending.expires;
        step({ step: 'approval', fingerprint: await pairingFingerprint(code.org, code.member, entry), expires });
        log(`posted the new device entry ${entry.id.slice(0, 8)} beside ${reg.device.slice(0, 8)}; waiting for approval until ${expires}`);
        // The held view follows the hub until its head lists the new entry: the old device answers current() meanwhile.
        for (;;) {
          const view = heldView();
          if (view === null) refuse('chain', 'the held org state closed');
          if (lists(view.head(), code.member, entry)) break;
          if (now() >= Date.parse(expires)) refuse('expired');
          await sleep(Math.min(timing.APPROVAL_POLL_MS, Math.max(0, Date.parse(expires) - now())), signal);
          fence();
          await followForApproval(view, hub, signal, me.member.email);
          fence();
        }
      }
      const prepared = await prepareKeys(made, code.org, code.member);
      fence();
      await commit(async () => {
        fence();
        if (registration === null || registration.device !== reg.device || registration.rekey !== undefined) refuse('busy', 'the registration changed meanwhile');
        if ((await keyFiles.find(deps.userData, entry.id)) !== 'next') refuse('keys', 'the new keys are no longer in keys.next.json');
        fence();
        // Step 1, the intent: read, change, write, so a marker another write left stays.
        await files.write(REGISTRATION_FILE, { ...registration, rekey: { device: entry.id } });
        recorded = true;
        registration = { ...registration, rekey: { device: entry.id } };
        if (rekeying !== null) rekeying = { ...rekeying, step: 'promoting' };
        log(`rekey to device ${entry.id.slice(0, 8)} recorded; promoting its keys`);
        // Steps 2 and 3: keys.json to keys.retired.json, keys.next.json to keys.json, each synced.
        await keyFiles.promote(deps.userData);
        // Step 4, from the registration as it stands now (a sign-out's marker set meanwhile is kept).
        const promoted: RegistrationFile = { ...withoutRekey(registration), device: entry.id };
        await files.write(REGISTRATION_FILE, promoted);
        // Merged into the registration as it stands after the write: a sign-out's marker set during it stays in memory
        // (its own queued write puts it on disk).
        registration = { ...withoutRekey(registration), device: entry.id };
        keys = made;
        facts = prepared.facts;
        stateSigner = prepared.stateSigner;
        recordSigner = prepared.recordSigner;
        let ours = true;
        try {
          fence();
        } catch {
          ours = false;
        }
        // A fresh login's token is kept only while the attempt is still the person's (no cancel, no sign-out since).
        if (ours && cred !== credential) {
          await files.write(ACCESS_FILE, toAccessFile(reg.hub, cred));
          credential = cred;
          hubAccess = 'connecting';
        }
        // A cancel already cleared it, and a rekey started since may be showing its own.
        if (ours) rekeying = null;
        log(`rekeyed: device ${reg.device.slice(0, 8)} is now ${entry.id.slice(0, 8)}; the old device stays listed until a root removes it`);
        // Step 5: the session's value is rebuilt with the new identity, and the links re-key.
        changed(true);
      });
      background('checking the retired keys', checkRetired);
    } catch (error) {
      if (!recorded && made !== null) await keyFiles.discardNext(deps.userData).catch((e: unknown) => log(`keys.next.json could not be removed: ${(e as Error).message}`));
      throw error;
    } finally {
      release();
    }
  }

  /** One read of the hub's chain into the held view while a rekey waits for approval (a recovery read from its base). */
  async function followForApproval(view: HeldOrg, hub: HubClient, signal: AbortSignal, email: string): Promise<void> {
    let read = await hub.chain(view.head().state.version, signal);
    if (read.ok) {
      const from = rereadFrom(view, read.value);
      if (from !== null) read = await hub.chain(from, signal);
    }
    if (!read.ok) {
      if (read.kind === 'credentials') refuse('access', `Access answered ${read.status}`);
      if (read.kind === 'denied') refuse('not-member', email);
      return;
    }
    if (held === view) await adopt(view, read.value);
  }

  function cancel(): void {
    if (attempt === null) return;
    endAttempt(`cancelled at ${registering?.step ?? (rekeying !== null ? `rekey ${rekeying.step}` : signingIn ? 'sign-in' : 're-anchor')}`);
    generation++;
    attempt.abort();
    attempt = null;
    registering = null;
    rekeying = null;
    signingIn = false;
    refused = undefined;
    changed();
  }

  function signOut(): Promise<void> {
    if (closed || registration === null) return Promise.resolve();
    // The fence moves now, so every attempt's commit queued before the marker writes nothing more; memory too, so the
    // status reads signed out at once and an anchor written before the marker's turn carries it.
    if (attempt !== null) endAttempt('ended by sign-out');
    generation++;
    signIns++;
    // M3: a sign, settle or discard in flight goes no further (no Touch ID, no slot, no post); a slot already written
    // stays and settles at the next sign-in.
    composed?.signer.fence();
    // M4a: a pairing ends with the sign-in; an approval already in the signer was fenced above. M4b: an enrollment too,
    // and the hub rows left to delete are the sign-in's.
    pairing.cancel();
    enrollment.cancel();
    sessionEnded(); // board ticket 934: the SSH run stops with the sign-in
    hubRowsLeft = [];
    // M4c: a create in flight goes no further and its key pair and token are dropped; the hub's key list was this sign-in's
    delegations.fence();
    // M4b: a grant in flight goes no further (its sign-in is `signIns`', advanced above), and the ledger reads held go
    grants.fence();
    attempt?.abort();
    attempt = null;
    registering = null;
    rekeying = null;
    signingIn = false;
    signingOut = true;
    registration = { ...registration, signedOut: true };
    return commit(async () => {
      try {
        try {
          await files.write(REGISTRATION_FILE, { ...registration!, signedOut: true }); // the commit point
        } catch (error) {
          log(`the sign-out marker could not be written (${(error as Error).message}); the token is removed all the same, which reads signed out`);
        }
        credential = null;
        feedOpen = false;
        hubAccess = 'expired';
        await files.remove(ACCESS_FILE).catch((error: unknown) => log(`${ACCESS_FILE} could not be removed: ${(error as Error).message}`));
      } finally {
        signingOut = false;
      }
      log('signed out');
      changed(true);
    });
  }

  function onChanged(listener: () => void): () => void {
    changeListeners.add(listener);
    return () => void changeListeners.delete(listener);
  }
  // M3: at each change of the session (an adoption, a rewind, new keys) the offer and the retired keys are judged again.
  onChanged(() => {
    refreshOffer();
    if (retired !== null) background('checking the retired keys', checkRetired);
  });

  /**
   * `close`, in M4a's four steps (*Close*): when it resolves nothing more is written under `org/`. Each writer there is
   * one of the owners joined here: the commit queue, the held view's adoption queue, the session's load, and the
   * producers that feed the two queues (the signer's operation, the sync, the deliveries' run, the weekly asking). A new
   * writer joins one of them.
   */
  async function shut(): Promise<void> {
    // 0. M7a: the channels stop, now; their work is joined in step 3, outside the commit queue, and each one's final
    //    snapshot is entered through their own door (`channelCommit`), which closes once they are joined.
    const channelsClosed = channels.close();
    // 1. The fence: an attempt writes nothing more, no producer adopts or queues a write after its next await, the
    //    commit queue takes no new turn, and every held view refuses adoptions (`open`).
    if (attempt !== null) endAttempt('ended by quit');
    generation++;
    attempt?.abort();
    closed = true;
    // 2. The parts stop, each answering its operation in flight; a running pairing is cancelled, and (M4b) a running
    //    enrollment, whose poll in flight is joined with the parts, and the grants, whose sign, read or act in flight is.
    pairing.cancel();
    const enrollmentClosed = enrollment.close();
    sessionEnded(); // board ticket 934: and with the session
    // M4c: a create in flight goes no further, and its key pair, token and code are dropped (it writes nothing of its own)
    const delegationsClosed = delegations.close();
    const grantsClosed = grants
      .close()
      .then(() => grantsPush.close())
      .finally(() => (grantsFenced = true));
    const c = composed;
    c?.offs.forEach((off) => off());
    const parts = c === null ? [enrollmentClosed, delegationsClosed, grantsClosed] : [enrollmentClosed, delegationsClosed, grantsClosed, c.weekly.close(), c.deliveries.close(), c.signer.close()];
    if (tokenTimer !== null) clearTimeout(tokenTimer);
    if (certsTimer !== null) clearInterval(certsTimer);
    if (recoverTimer !== null) clearInterval(recoverTimer);
    unheld?.();
    // 3. The producers in flight, joined from outside the commit queue (which never waits on them): the parts, the
    //    sync and the load; then the held view's adoption queue, a write under way and a link's direct advance
    //    included, once the load can no longer hold another view.
    await Promise.all([...parts, syncing?.catch(() => {}), loaded, channelsClosed]);
    channelsFenced = true;
    await held?.close();
    // 4. The commit queue's tail.
    await commits;
  }

  const loaded = load()
    .catch((error: unknown) => log(`the org files did not load: ${(error as Error).message}`))
    .then(async () => {
      ready = true;
      lastStatus = '';
      changed(true);
      if (problem === 'held-chain') background('taking the hub\'s chain', recoverFromHub);
      if (registration !== null && problem !== 'directory') {
        compose();
        await checkRetired().catch((error: unknown) => log(`the retired keys were not checked: ${(error as Error).message}`));
      }
    });

  return {
    current: () => computeCurrent(),
    onChanged,
    status,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => void statusListeners.delete(listener);
    },
    register,
    signIn,
    reanchor,
    cancel,
    signOut,
    attach,
    loaded,
    resign,
    revokeSuperseded,
    rekey,
    discardPending,
    resetSigning,
    view,
    preview,
    change,
    pairStart: (input) => pairing.start(input),
    pairApprove: (input) => pairing.approve(input),
    pairCancel: () => pairing.cancel(),
    // `org.enroll.*` is the enrollment sheet's path (A36); the SSH run's is `enrollPort`
    enrollStart: (input, asker) => enrollment.start(input, asker, 'sheet'),
    enrollApprove: (input) => enrollment.approve(input, 'sheet'),
    enrollCancel: (input, asker) => enrollment.cancelRun(input, asker, 'sheet'),
    enrollEnd: ({ id }) => enrollment.endAttempt(id),
    enrollEffect: ({ ref }) => enrollEffect(ref),
    enrollPort: () => enrollPort,
    dropRetry,
    delegationCreate: (input) => delegations.create(input),
    delegationRewrite: (input) => delegations.rewrite(input),
    async delegationReadKeys() {
      await delegations.readKeys();
      const { keys, keysFailed } = delegations.viewInputs();
      return { at: keys?.at ?? null, failed: keysFailed };
    },
    delegationRenewHub: (id) => delegations.renewHub(id),
    delegationRevokeHub: (id) => delegations.revokeHub(id),
    grantsView: (input) => grants.view(input),
    departures: [grants.departures],
    grantsSet: (input) => grants.set(input),
    grantsRegrant: (input) => grants.regrant(input),
    onGrants(listener) {
      grantsListeners.add(listener);
      return () => void grantsListeners.delete(listener);
    },
    channelOpen: (project) => channels.open(project),
    channelRelease: (project) => channels.release(project),
    channelSend: (project, text) => channels.send(project, text),
    onChannel: (listener) => channels.onChanged(listener),
    close: () => (closing ??= shut()),
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', aborted);
      resolve();
    }, ms);
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', aborted, { once: true });
  });
}

/** The words a person confirmed, named: base64url SHA-256 of their canonical form. */
async function digestOf(words: string): Promise<string> {
  return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(words))));
}

/** The token's email, for a refusal's detail (decoded, not verified). */
export const tokenEmail = (cred: HubCredential): string | null => (cred.kind === 'access' ? cred.email ?? tokenClaims(cred.token)?.email ?? null : cred.user);
