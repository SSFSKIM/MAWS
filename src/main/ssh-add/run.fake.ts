// The run's world for its tests (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5; the
// root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). Test-only: nothing in
// the product imports it.
//
// The app's side is real: the enrollment (enroll.ts) and the state signer (signer.ts over signing-store.ts, step-up.ts's
// `createStateSigner`) over a held view in a scratch profile, their confirmation composed as src/main/app.ts composes it
// (`sheetConfirmation` over the Touch ID confirmation, the dialog's and Touch ID's functions injected and counted), and
// the port the org session gives the run (enroll-port.ts). The hub is a small model that mints enrollments, keeps each
// one's posted key and judges each post with `verifySuccessor`. The machine is a model too: its facts (in place of the
// probe script M4 proves), and a session scripted from it, whose `enroll` redeems the code as `mawsd enroll` does (its key
// posted under the code's secret) and whose `keys --json` says what it holds. The clock is the run's own: each sleep
// moves it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  base64urlDecode,
  base64urlEncode,
  decodeEnrollmentCodeV2,
  enrollmentMac,
  generateSigningKey,
  keyId,
  NO_CERTIFICATES,
  signOrgState,
  stateHash,
  verifySuccessor,
  type Device,
  type OrgState,
  type SignedOrgState,
  type SigningKey,
} from '../../../apps/org-protocol/src/index.ts';
import type { ClientId } from '@shared/ipc/client';
import type { SshAddStatus } from '@shared/ipc/schema/ssh';
import { sheetConfirmation } from '../device/step-up-sheet';
import { createStateSigner, type StepUpPrompt } from '../device/step-up';
import { createEnrollment, type Enrollment } from '../org/enroll';
import { createEnrollPort, type EnrollPort } from '../org/enroll-port';
import { orgFiles } from '../org/files';
import { startHeldOrg, type HeldOrg } from '../org/held';
import type { EnrollmentKey, HubAttempt, HubClient, HubResult, MintedEnrollment, Served } from '../org/hub-client';
import { heldOrgSession, type SignedIn } from '../org/session';
import { createOwnAttempts, type OwnAttempts } from '../org/own-attempts';
import { createOrgSigner, isRaceRefusal, type OrgSigner, type OrgSignerDeps, type SignOutcome } from '../org/signer';
import { createSigningStore, waitingStateLists, type SigningStore } from '../org/signing-store';
import type { SshAsk, SshPrompt, SshSession, SshTarget } from '../ssh';
import { scriptedSession, type Ran } from './session.fake';
import { openLinks, type Links } from './links';
import type { PackSource } from './packs';
import { createSshAddRun, type SshAddRun } from './run';
import { machineFailure, type Identity, type Installed, type MachineFacts, type Manifest } from './types';

export const ORG = 'org-ssh-add';
export const HUB = 'https://hub.example.test';
export const APP: Identity = { sha: 'a'.repeat(40), order: 200 };
export const WINDOW = 'window-a' as ClientId;
export const OTHER_WINDOW = 'window-b' as ClientId;
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
export const newRef = () => base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

export const MANIFEST: Manifest = {
  version: 1,
  commit: APP.sha,
  committedAt: '2026-12-01T05:14:09.000Z',
  order: APP.order,
  packs: {
    'linux-x64': { file: `mawsd-${APP.sha}-linux-x64.tar.gz`, sha256: 'f'.repeat(64), bytes: 62_000_000, unpackedBytes: 191_000_000, release: '0.0.0-aaaaaaaa-content', glibc: '2.28' },
    'linux-arm64': { file: `mawsd-${APP.sha}-linux-arm64.tar.gz`, sha256: 'e'.repeat(64), bytes: 61_000_000, unpackedBytes: 188_000_000, release: '0.0.0-aaaaaaaa-content', glibc: '2.28' },
  },
};

/** The hub as the enrollment and the signer meet it. `postAnswer`: what the next post answers instead of judging it. */
export class FakeHub implements HubClient {
  mints: Array<{ ttl_s: number; machine?: string; name?: string; attempt?: true }> = [];
  enrollments: MintedEnrollment[] = [];
  keys = new Map<string, EnrollmentKey>();
  posts: SignedOrgState[] = [];
  /** Answers the next post with this, after keeping the state as the hub's when `keep` says so. */
  postAnswer: { answer: HubResult<{ version: number }>; keep: boolean } | null = null;
  /** Holds the next post until released. */
  hold: { armed: boolean; release: (() => void) | null } = { armed: false, release: null };
  /** Holds the next mint until released. */
  holdMint: { armed: boolean; release: (() => void) | null } = { armed: false, release: null };
  constructor(public states: SignedOrgState[]) {}

  /** RW11 H3: a hub that keeps attempts, as desk-hub's does (objects/attempts.ts); one that doesn't answers no mark. */
  keeps = false;
  owner = '';
  kept = new Map<string, HubAttempt>();
  /** The next calls to end an attempt that get no answer. */
  deaf = 0;
  private marked(minted: MintedEnrollment, body: { name?: string; machine?: string; attempt?: true }): MintedEnrollment {
    if (!this.keeps || body.attempt !== true) return minted;
    const name = (body.name ?? body.machine) as string;
    this.kept.set(minted.id, { id: minted.id, name, replaces: body.machine !== undefined, by: this.owner, created: iso(Date.now()), ends: minted.expires, state: 'open' });
    return { ...minted, attempt: true };
  }
  async attempts(): Promise<HubResult<HubAttempt[]>> {
    if (!this.keeps) return { ok: false, kind: 'status', status: 404, error: 'no-endpoint' };
    return { ok: true, value: [...this.kept.values()].filter((a) => a.state !== 'ended' && a.state !== 'listed').map((a) => structuredClone(a)) };
  }
  async attempt(id: string): Promise<HubResult<HubAttempt>> {
    const held = this.kept.get(id);
    if (held === undefined) return { ok: false, kind: 'status', status: 404, error: 'unknown-enrollment' };
    const key = this.keys.get(id);
    if (key !== undefined && held.state === 'open') Object.assign(held, { state: 'posted', ends: iso(Date.now() + 86_400_000), key: { ref: key.ref, pub: key.pub, mac: key.mac } });
    return { ok: true, value: structuredClone(held) };
  }
  async endAttempt(id: string): Promise<HubResult<'ended' | 'listed'>> {
    if (this.deaf > 0) {
      this.deaf--;
      return { ok: false, kind: 'unreachable', detail: 'the link is cut' };
    }
    const held = this.kept.get(id);
    if (held === undefined) return { ok: false, kind: 'status', status: 404, error: 'unknown-enrollment' };
    if (held.state === 'listed') return { ok: true, value: 'listed' };
    Object.assign(held, { state: 'ended', ended: 'member' });
    return { ok: true, value: 'ended' };
  }
  /** What the hub answers a state that lists an ended attempt's key; an open one's is listed with it. */
  private judgedAttempts(signed: SignedOrgState): HubResult<{ version: number }> | null {
    const posted = signed.state.machines.flatMap((m) => [...this.kept.values()].filter((a) => this.keys.get(a.id)?.pub === m.pub));
    if (posted.some((a) => a.state === 'ended')) return { ok: false, kind: 'status', status: 409, error: 'attempt-ended' };
    for (const a of posted) a.state = 'listed';
    return null;
  }

  async mintEnrollment(body: { ttl_s: number; machine?: string; name?: string; attempt?: true }): Promise<HubResult<MintedEnrollment>> {
    this.mints.push(body);
    if (this.holdMint.armed) {
      this.holdMint.armed = false;
      await new Promise<void>((release) => (this.holdMint.release = release));
    }
    const minted = { id: hex(16), expires: iso(Date.now() + body.ttl_s * 1000), token: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))), attempt: false };
    this.enrollments.push(minted);
    return { ok: true, value: this.marked(minted, body) };
  }

  async enrollmentKey(id: string): Promise<HubResult<EnrollmentKey>> {
    const key = this.keys.get(id);
    return key === undefined ? { ok: false, kind: 'status', status: 404, error: 'no-key' } : { ok: true, value: structuredClone(key) };
  }

  async postState(signed: SignedOrgState): Promise<HubResult<{ version: number }>> {
    this.posts.push(signed);
    if (this.hold.armed) {
      this.hold.armed = false;
      await new Promise<void>((release) => (this.hold.release = release));
    }
    const scripted = this.postAnswer;
    if (scripted !== null) {
      this.postAnswer = null;
      if (scripted.keep) this.states.push(signed);
      return scripted.answer;
    }
    const verdict = await verifySuccessor(this.states.at(-1)!, signed, []);
    if (!verdict.ok) return { ok: false, kind: 'status', status: 409, error: verdict.code };
    const refused = this.judgedAttempts(signed);
    if (refused !== null) return refused;
    this.states.push(signed);
    return { ok: true, value: { version: signed.state.version } };
  }

  async chain(since: number): Promise<HubResult<Served>> {
    return { ok: true, value: { chain: this.states.filter((s) => s.state.version > since), head: this.states.at(-1)!, transitions: [], certificates: NO_CERTIFICATES } };
  }

  me(): never {
    throw new Error('unused');
  }
  state(): never {
    throw new Error('unused');
  }
  postPending(): never {
    throw new Error('unused');
  }
  pendingOf(): never {
    throw new Error('unused');
  }
  machines(): never {
    throw new Error('unused');
  }
  deleteMachine(): never {
    throw new Error('unused');
  }
}

/** A machine as the run meets it over SSH. */
export type Machine = {
  os: 'Linux' | 'Darwin';
  arch: string;
  wrapper: boolean;
  running: boolean;
  claude: boolean | null;
  ref: string;
  enrollment: 'none' | 'hub-confirmed' | 'org-listed';
  name: string | null;
  org: string | null;
  key: SigningKey | null;
  delegated: boolean;
  installed: Installed;
  /** What `enroll` does in place of redeeming the code as mawsd does; `redeem()` does what mawsd does. */
  enroll?: (code: string, redeem: () => Promise<void>) => Promise<{ code: number; stdout?: string; stderr?: string } | Error>;
  /** The commit its running mawsd reports in `status`, when it is not the identity's (an identity that does not read). */
  runningCommit?: string;
  /** The probe cannot read the machine's keys (its `keys --json` fails), though its mawsd runs. */
  keysUnread?: boolean;
  /** RW11 H3: its mawsd keeps an enrollment beside the new key until that is approved (`attempt`); an older one replaces it. */
  beside?: boolean;
  attempt?: { name: string; org: string; key: SigningKey };
  /** What `keys --json` answers in place of the machine's own account, read by its count. */
  keys?: (read: number) => { code: number; stdout?: string; stderr?: string } | { failure: unknown } | null;
};

type DroppedEnrollment = Parameters<NonNullable<OrgSignerDeps['dropped']>>[0];
export type Harness = {
  hub: FakeHub;
  held: HeldOrg;
  signer: OrgSigner;
  /** RW11 H3: this Mac's record of the attempts it began, and what the signer dropped because its attempt had ended. */
  own: OwnAttempts;
  dropped: DroppedEnrollment[];
  store: SigningStore;
  enrollment: Enrollment;
  port: EnrollPort;
  run: SshAddRun;
  machine: Machine;
  session: (SshSession & { ran: Ran[] }) | null;
  /** Every session the run opened, and whether each was closed. */
  opens: Array<{ target: SshTarget; closed: boolean }>;
  /** The questions the scripted opening asks, in order, before it answers; each answer is recorded. */
  questions: SshPrompt[];
  answers: Array<string | null>;
  /** The opening fails with this, after its questions. */
  openFailure: { reason: string; technical: string } | null;
  /** The opening never answers until aborted. */
  openHangs: boolean;
  /** The check, in place of the machine's facts read directly (the real probe, say, over the run's session). */
  probeWith: ((session: SshSession, redact: (text: string) => string) => Promise<MachineFacts>) | null;
  /** What a command answers, before the machine's model does; null to leave it to the model. */
  commands: ((command: string) => { code: number; stdout?: string; stderr?: string } | null) | null;
  /** What an aborted opening does before it rejects (its own teardown: the master joined, the askpass files removed). */
  openTeardown: (() => Promise<void>) | null;
  /** What a session's close does before it is closed (the master's teardown). */
  closeTeardown: (() => Promise<void>) | null;
  installs: number;
  /** How many times the manifest was asked for, and whether it fails. */
  manifests: number;
  manifestFails: boolean;
  /** The pack source the run reads (its methods can be replaced per case). */
  packs: PackSource;
  /** The build text each machine's handshake named, by ref (`MachineState.build`, while its RL2 link is up). */
  observed: Map<string, string>;
  installAnswer: ((machine: Machine) => Promise<{ change: 'installed' | 'replaced' | 'same'; release: string; leftover: null }>) | null;
  installHangs: boolean;
  dialogs: number;
  dialogAnswer: number;
  touchIds: StepUpPrompt[];
  /** Every status the run published, and the last one. */
  statuses: SshAddStatus[];
  logs: string[];
  clock: { now: number };
  self: { member: string; device: string };
  members: { OWNER: string; BEA: string };
  online: boolean;
  links: Links;
  /** A successor of the hub's head signed by the admin's device, adopted here. */
  moveHead(edit: (s: OrgState) => void): Promise<void>;
  /** A successor of the hub's head that this Mac does not adopt: the hub is ahead of it. */
  moveHeadOnHubOnly(edit?: (s: OrgState) => void): Promise<void>;
  /** The sign-in ends (the org session's sign-out): the enrollment cancelled and the run told. */
  signOut(): void;
  /** What `mawsd enroll` does with `code` on another machine: its own key posted to the hub under the code's secret. */
  redeemElsewhere(code: string, name: string): Promise<void>;
  /** Waits until `check` holds, on the real clock (the enrollment's poll is real). */
  until(check: () => boolean | Promise<boolean>, what: string, ms?: number): Promise<void>;
  status(): NonNullable<SshAddStatus>;
  cleanup(): void;
};

export const freshMachine = (patch: Partial<Machine> = {}): Machine => ({
  os: 'Linux',
  arch: 'x86_64',
  wrapper: false,
  running: false,
  claude: true,
  ref: newRef(),
  enrollment: 'none',
  name: null,
  org: null,
  key: null,
  delegated: false,
  installed: { state: 'absent' },
  ...patch,
});

/** The machine's facts as the probe reads them (A17). */
export function factsOf(m: Machine, machineKeyId: string | null): MachineFacts {
  const home = m.os === 'Darwin' ? '/Users/dev' : '/home/dev';
  const profile = m.os === 'Darwin' ? `${home}/Library/Application Support/MAWS` : `${home}/.config/MAWS`;
  return {
    os: m.os,
    arch: m.arch,
    user: 'dev',
    home,
    homeWritable: true,
    freeBytes: 40_000_000_000,
    libc: m.os === 'Linux' ? { kind: 'glibc', version: '2.31' } : null,
    userManager: m.os === 'Linux' ? true : null,
    linger: m.os === 'Linux' ? m.running : null,
    unitProfile: m.os === 'Linux' && m.running ? profile : null,
    unitRunningProfile: m.os === 'Linux' && m.running ? profile : null,
    unitUnreadable: null,
    profile,
    wrapper: m.wrapper ? `${profile}/mawsd/bin/mawsd` : null,
    ref: m.wrapper ? m.ref : null,
    installed: m.os === 'Linux' ? m.installed : { state: 'absent' },
    status: m.wrapper ? { running: m.running, commit: !m.running ? null : (m.runningCommit ?? (m.installed.state === 'identified' ? m.installed.identity.sha.slice(0, 8) : null)), ref: m.ref } : null,
    keys: m.wrapper && m.running && m.keysUnread !== true ? { enrollment: m.enrollment, name: m.name, org: m.org, ref: m.ref, delegated: m.delegated, keyId: machineKeyId } : null,
    claude: m.claude,
    unusualPath: null,
    userland32: null,
    diagnostic: null,
  };
}

type Org = { state: OrgState; admin: { device: Device; stepUp: SigningKey }; app: { device: Device; stepUp: SigningKey }; recovery: SigningKey; chain: SignedOrgState[] };

async function org(): Promise<Org & { OWNER: string; BEA: string }> {
  const device = async (id: string) => {
    const channel = await generateSigningKey();
    const stepUp = await generateSigningKey();
    return { stepUp, device: { id, class: 'native-mac' as const, keyStorage: 'software' as const, channelPub: channel.pub, stepUpPub: stepUp.pub } };
  };
  const admin = await device('dev-admin');
  const app = await device('dev-app');
  const bea = await device('dev-bea');
  const recovery = await generateSigningKey();
  const delegation = await generateSigningKey();
  const OWNER = hex(16);
  const BEA = hex(16);
  const state: OrgState = {
    org: ORG,
    version: 1,
    prev: null,
    issued: iso(Date.now() - 10 * DAY),
    root: { keys: [await keyId(admin.stepUp.pub), await keyId(app.stepUp.pub)], recoveryPub: recovery.pub },
    members: [
      { id: OWNER, email: 'owner@example.com', role: 'admin', devices: [admin.device, app.device] },
      { id: BEA, email: 'bea@example.com', role: 'member', devices: [bea.device] },
    ],
    machines: [],
    machineNames: [],
    retired: [],
    revoked: [],
    delegations: [{ id: hex(16), pub: delegation.pub, prefix: 'dc-', expires: iso(Date.now() + 30 * DAY), maxUses: 10, offlineRevokeS: 0, owners: 'org' }],
    projects: [],
  };
  return { state, admin, app, recovery, chain: [await signOrgState(state, [admin.stepUp])], OWNER, BEA };
}

export async function harness(options: { machine?: Partial<Machine>; pollMs?: number } = {}): Promise<Harness> {
  const o = await org();
  const dir = mkdtempSync(join(tmpdir(), 'maws-ssh-add-run-'));
  const files = orgFiles({ userData: dir, log: () => {} });
  await files.ensure();
  const started = await startHeldOrg({ files, anchor: null, saveAnchor: async () => {}, pins: { roots: o.state.root.keys, recoveryPub: o.recovery.pub }, first: { chain: o.chain, transitions: [], certificates: NO_CERTIFICATES }, log: () => {} });
  if (!started.ok) throw new Error(started.reason);
  const held = started.held;
  let commits: Promise<unknown> = Promise.resolve();
  const commit = <T>(body: () => Promise<T>): Promise<T> => {
    const turn = commits.then(body);
    commits = turn.catch(() => {});
    return turn;
  };
  const registration: { signing?: true } = {};
  const store = await createSigningStore({
    files,
    commit,
    registration: () => registration,
    markRegistration: async () => {
      await files.write('registration.json', { signing: true });
      registration.signing = true;
    },
  });
  const session = heldOrgSession({} as SignedIn);
  held.onAdopted(() => session.changed());
  const hub = new FakeHub([...o.chain]);
  hub.owner = o.OWNER;
  // The hub as the org session hands it to the signer: an Access end or a denial in an answer disables it (`signerHub`)
  const signerHub = new Proxy(hub, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (key !== 'postState') return typeof value === 'function' ? value.bind(target) : value;
      return async (signed: SignedOrgState) => {
        const answer = await target.postState(signed);
        if (!answer.ok && (answer.kind === 'credentials' || answer.kind === 'denied')) h.online = false;
        return answer;
      };
    },
  });
  const linksFile = join(dir, 'ssh-machines.json');
  const h = {
    hub,
    held,
    store,
    machine: freshMachine(options.machine),
    session: null,
    opens: [],
    questions: [],
    answers: [],
    openFailure: null,
    openHangs: false,
    probeWith: null,
    commands: null,
    openTeardown: null,
    closeTeardown: null,
    installs: 0,
    manifests: 0,
    manifestFails: false,
    observed: new Map(),
    installAnswer: null,
    installHangs: false,
    dialogs: 0,
    dialogAnswer: 0,
    touchIds: [],
    statuses: [],
    logs: [],
    clock: { now: Date.parse('2026-12-01T12:00:00.000Z') },
    self: { member: o.OWNER, device: o.app.device.id },
    members: { OWNER: o.OWNER, BEA: o.BEA },
    online: true,
    links: openLinks({ file: linksFile, log: (line) => void h.logs.push(line) }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  } as unknown as Harness;

  // The confirmation as src/main/app.ts composes it: the step-up sheet, then Touch ID after its Continue.
  const confirm = sheetConfirmation({
    window: () => null,
    dialog: {
      showMessageBox: (async () => {
        h.dialogs++;
        return { response: h.dialogAnswer, checkboxChecked: false };
      }) as never,
    },
    prompt: async (prompt) => {
      h.touchIds.push(prompt);
      return { ok: true };
    },
  });
  const stateSigner = await createStateSigner({ key: o.app.stepUp, confirm });
  h.own = createOwnAttempts({ files, log: () => {} });
  h.dropped = [];
  h.signer = createOrgSigner({
    session,
    held: () => held,
    signer: () => stateSigner,
    marked: () => true,
    hub: () => (h.online ? signerHub : null),
    store,
    deliveries: { obligation: () => null, send: async () => {} },
    attempt: (pub) => h.own.byKey(pub) !== null,
    dropped: (e) => void h.dropped.push(e),
    log: () => {},
  });
  const result = (outcome: SignOutcome) =>
    outcome.ok
      ? outcome
      : outcome.reason === 'refused'
        ? { ok: false as const, reason: 'refused' as const, detail: outcome.findings.map((f) => f.detail).join('; '), ...(outcome.kept === false ? { kept: false as const } : {}) }
        : { ok: false as const, reason: outcome.reason, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }), ...(outcome.kept === false ? { kept: false as const } : {}) };
  const statusListeners = new Set<() => void>();
  const endedListeners = new Set<() => void>();
  h.enrollment = createEnrollment({
    context: () => ({ hub: HUB, self: h.self, head: held.head(), certificates: held.certificates(), maySign: h.signer.maySign(), client: h.online ? hub : null }),
    busy: () => false,
    own: h.own,
    waits: (pub) => waitingStateLists(store, pub),
    sign: async (edit) => result(await h.signer.sign(edit)),
    changed: () => statusListeners.forEach((l) => l()),
    timing: { ENROLL_POLL_MS: options.pollMs ?? 10 },
    log: () => {},
  });
  h.port = createEnrollPort({
    enrollment: h.enrollment,
    view: () => held,
    hub: () => HUB,
    slot: () => {
      const file = store.get();
      const pending = h.signer.pending();
      if (file === 'damaged' || file.pending === null || pending === null) return null;
      const waits = !h.online || pending.unsent !== null ? 'blocked' : pending.refused !== null && !isRaceRefusal(pending.refused) ? 'refused' : 'retrying';
      return { state: file.pending.signed.state, fork: pending.fork, waits };
    },
    reread: async () => {
      const read = await hub.chain(held.head().state.version);
      if (read.ok) await held.adoptServed(read.value);
    },
    onChanged: (listener) => {
      statusListeners.add(listener);
      return () => void statusListeners.delete(listener);
    },
    onEnded: (listener) => {
      endedListeners.add(listener);
      return () => void endedListeners.delete(listener);
    },
  });
  /** The sign-in ending as the org session ends it: the enrollment cancelled, then the run told. */
  h.signOut = () => {
    h.enrollment.cancel();
    endedListeners.forEach((l) => l());
  };

  const packs: PackSource = {
    manifest: async () => {
      h.manifests++;
      if (h.manifestFails) throw machineFailure('no-pack', {}, 'no pack for this build');
      return MANIFEST;
    },
    fetch: async (arch, onProgress) => {
      onProgress?.({ phase: 'download', done: MANIFEST.packs[`linux-${arch}`].bytes, total: MANIFEST.packs[`linux-${arch}`].bytes });
      return { archive: '/nonexistent/pack.tar.gz', pack: MANIFEST.packs[`linux-${arch}`] };
    },
  };
  h.packs = packs;

  let keysReads = 0;
  const wrapperSession = () => {
    const s = scriptedSession(async (command, stdin) => {
      const answered = h.commands?.(command) ?? null;
      if (answered !== null) return answered;
      const m = h.machine;
      if (command.includes("'keys' '--json'")) {
        const scripted = m.keys?.(++keysReads) ?? null;
        if (scripted !== null) return scripted;
        return { code: 0, stdout: `${JSON.stringify({ enrollment: m.enrollment, ...(m.name === null ? {} : { name: m.name, org: m.org }), ref: m.ref, delegated: m.delegated, ...(m.key === null ? {} : { keyId: await keyId(m.key.pub), heldKeys: 1 }), ...(m.attempt === undefined ? {} : { attempt: { name: m.attempt.name, org: m.attempt.org, keyId: await keyId(m.attempt.key.pub), since: iso(Date.now()) } }) })}\n` };
      }
      if (command.includes("'enroll'")) {
        const code = stdin.toString('utf8').trim();
        const name = /'--name' '([^']*)'/.exec(command)![1]!;
        const redeem = async () => {
          const decoded = decodeEnrollmentCodeV2(code);
          const minted = hub.enrollments.find((e) => e.token === decoded.token)!;
          const key = await generateSigningKey();
          const mac = await enrollmentMac(base64urlDecode(decoded.k), { name, machinePub: key.pub, ref: m.ref, tokenId: minted.id });
          hub.keys.set(minted.id, { machine: name, ref: m.ref, pub: key.pub, mac });
          if (m.beside === true && m.enrollment !== 'none') m.attempt = { name, org: ORG, key };
          else Object.assign(m, { enrollment: 'hub-confirmed', name, org: ORG, key });
        };
        if (m.enroll !== undefined) return m.enroll(code, redeem);
        await redeem();
        return { code: 4, stdout: `${JSON.stringify({ enrollment: 'hub-confirmed', name, org: ORG, ref: m.ref })}\n` };
      }
      if (command.includes("'endpoint' 'sync'")) {
        if (m.enrollment === 'hub-confirmed') m.enrollment = 'org-listed';
        return { code: 0, stdout: '{"enrollment":"org-listed"}\n' };
      }
      return { code: 127, stderr: `not scripted: ${command}` };
    });
    const lost = new Set<(failure: { reason: 'connection-lost'; technical: string }) => void>();
    const record = { closed: false };
    const wrapped = Object.assign(s, {
      onLost: (listener: (failure: { reason: 'connection-lost'; technical: string }) => void) => void lost.add(listener),
      close: async () => {
        await h.closeTeardown?.();
        record.closed = true;
      },
      /** The master ends under the run. */
      drop: () => lost.forEach((l) => l({ reason: 'connection-lost', technical: 'master gone' })),
    });
    return { session: wrapped, record };
  };

  h.run = createSshAddRun({
    port: h.port,
    open: async (target: SshTarget, ask: SshAsk, signal: AbortSignal) => {
      const opened = { target, closed: false };
      h.opens.push(opened);
      for (const question of h.questions) {
        const answer = await ask(question, signal);
        h.answers.push(answer);
        if (answer === null) throw { reason: question.kind === 'host-key' ? 'host-key-refused' : 'cancelled', technical: 'cancelled' };
      }
      if (h.openHangs) {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
        await h.openTeardown?.();
        throw { reason: 'cancelled', technical: 'stopped' };
      }
      if (h.openFailure !== null) throw h.openFailure;
      const { session: s, record } = wrapperSession();
      h.session = s;
      Object.defineProperty(opened, 'closed', { get: () => record.closed });
      return s;
    },
    probe: async (session, redact) => (h.probeWith !== null ? h.probeWith(session, redact) : factsOf(h.machine, h.machine.key === null ? null : await keyId(h.machine.key.pub))),
    packs,
    install: async () => {
      h.installs++;
      if (h.installHangs) await new Promise<never>(() => {});
      if (h.installAnswer !== null) return h.installAnswer(h.machine);
      Object.assign(h.machine, { wrapper: true, running: true, installed: { state: 'identified', identity: APP } });
      return { change: 'installed' as const, release: MANIFEST.packs['linux-x64'].release, leftover: null };
    },
    app: APP,
    links: h.links,
    observedBuild: (ref) => h.observed.get(ref) ?? null,
    now: () => h.clock.now,
    sleep: async (ms) => {
      h.clock.now += ms;
      await new Promise((resolve) => setTimeout(resolve, 1));
    },
    log: (line) => void h.logs.push(line),
  });
  h.run.onChanged((status) => void h.statuses.push(structuredClone(status)));

  const successor = async (edit: (s: OrgState) => void) => {
    const parent = hub.states.at(-1)!;
    const next = structuredClone(parent.state);
    next.version += 1;
    next.prev = await stateHash(parent.state);
    next.issued = iso(Math.max(Date.now(), Date.parse(parent.state.issued)));
    edit(next);
    const signed = await signOrgState(next, [o.admin.stepUp]);
    hub.states.push(signed);
    return signed;
  };
  h.moveHead = async (edit) => {
    const signed = await successor(edit);
    const adopted = await held.adoptServed({ chain: [signed], head: null, transitions: [], certificates: null });
    if (held.head().state.version !== signed.state.version) throw new Error(`the moved head was not adopted: ${JSON.stringify(adopted)}`);
  };
  h.moveHeadOnHubOnly = async (edit = () => {}) => void (await successor(edit));
  h.redeemElsewhere = async (code, name) => {
    const decoded = decodeEnrollmentCodeV2(code);
    const minted = hub.enrollments.find((e) => e.token === decoded.token)!;
    const key = await generateSigningKey();
    const ref = newRef();
    hub.keys.set(minted.id, { machine: name, ref, pub: key.pub, mac: await enrollmentMac(base64urlDecode(decoded.k), { name, machinePub: key.pub, ref, tokenId: minted.id }) });
  };
  h.until = async (check, what, ms = 5_000) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(h.run.status())}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  h.status = () => {
    const s = h.run.status();
    if (s === null) throw new Error('no run');
    return s;
  };
  return h;
}
