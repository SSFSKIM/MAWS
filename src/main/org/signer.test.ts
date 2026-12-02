// The app as the org's signer (P5 O8 M3, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M3's "Who signs, and
// with what", "The signing file", "The pending slot" and Proves; Interfaces §K): who may sign, the composed successor,
// the checks before Touch ID and the package's verdict after it, and the durable pending slot with its delivery
// obligation, its exposure, its settling and its discard, all through the one signing store.
//
// Real signatures and the package's own verifiers throughout: the held view is held.ts over real files in a temporary
// profile, the store is signing-store.ts over the same files and a commit queue, the Touch ID step is step-up.ts's
// `createStateSigner` with an injected confirmation, and the hub is a small model that judges each post with
// `verifySuccessor` as the Registry does. No test raises a system prompt.
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalize,
  endorseDevice,
  generateSigningKey,
  keyId,
  NO_CERTIFICATES,
  signOrgState,
  signTransition,
  stateHash,
  verifySuccessor,
  type Device,
  type OrgState,
  type RevokedKey,
  type RootTransition,
  type Signed,
  type SignedOrgState,
  type SigningKey,
} from '../../../apps/org-protocol/src/index.ts';

vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('no system prompt in the suites')) } }));

import { createStateSigner, type Confirmation, type StepUpPrompt } from '../device/step-up';
import { CHAIN_FILE, orgFiles, SIGNING_FILE, type Anchor, type Obligation, type OrgFiles, type Pending, type SigningFile } from './files';
import { startHeldOrg, type HeldOrg } from './held';
import type { HubClient, HubResult, Served } from './hub-client';
import { heldOrgSession, type SignedIn } from './session';
import { createOrgSigner, noChangeEdit, StaleEdit, type Edit, type OrgSigner, type SignerDeliveries } from './signer';
import { createSigningStore, SigningDamaged, type SigningStore } from './signing-store';
import { startWeekly } from './weekly';

const ORG = 'org-signer';
const DAY = 86_400_000;
const NOW = Date.parse('2026-10-28T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const memberId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

type TestDevice = { device: Device; channel: SigningKey; stepUp: SigningKey };
async function newDevice(id: string): Promise<TestDevice> {
  const channel = await generateSigningKey();
  const stepUp = await generateSigningKey();
  return { channel, stepUp, device: { id, class: 'native-mac', keyStorage: 'software', channelPub: channel.pub, stepUpPub: stepUp.pub } };
}

// The org: the deployment admin's device and this Mac's under the owner, two more devices a revocation can end, and
// the recovery key. Made once; each test signs its own genesis over them.
const OWNER = memberId();
let keys: { admin: TestDevice; app: TestDevice; old: TestDevice; older: TestDevice; recovery: SigningKey } | null = null;
async function org() {
  keys ??= { admin: await newDevice('dev-admin'), app: await newDevice('dev-app'), old: await newDevice('dev-old'), older: await newDevice('dev-older'), recovery: await generateSigningKey() };
  return keys;
}

async function genesis(options: { appRoot: boolean; issued: string }): Promise<SignedOrgState> {
  const { admin, app, old, older, recovery } = await org();
  const roots = [await keyId(admin.stepUp.pub), ...(options.appRoot ? [await keyId(app.stepUp.pub)] : [])];
  const state: OrgState = {
    org: ORG,
    version: 1,
    prev: null,
    issued: options.issued,
    root: { keys: roots, recoveryPub: recovery.pub },
    members: [{ id: OWNER, email: 'owner@example.com', role: 'admin', devices: [admin.device, app.device, old.device, older.device] }],
    machines: [],
    machineNames: [],
    retired: [],
    revoked: [],
    delegations: [],
    projects: [],
  };
  return signOrgState(state, [admin.stepUp]);
}

/**
 * The deployment admin's successor of `head` (a `refresh`, unless `edit` changes it), issued a minute before the app's
 * clock: the same no-change state at the same instant would be the app's own state, signed by another root.
 */
async function adminSuccessor(head: SignedOrgState, edit: (s: OrgState) => void = () => {}): Promise<SignedOrgState> {
  const state = structuredClone(head.state);
  state.version += 1;
  state.prev = await stateHash(head.state);
  state.issued = iso(Math.max(NOW - 60_000, Date.parse(head.state.issued)));
  edit(state);
  return signOrgState(state, [(await org()).admin.stepUp]);
}

/** The edit that removes `device` and revokes both its keys: a state that ends keys, so it carries an obligation. */
async function removeDevice(which: 'old' | 'older'): Promise<Edit> {
  const { device } = (await org())[which];
  const revoked: RevokedKey[] = [
    { keyId: await keyId(device.channelPub), holder: { member: OWNER, device: device.id, class: device.class, key: 'channel' } },
    { keyId: await keyId(device.stepUpPub!), holder: { member: OWNER, device: device.id, class: device.class, key: 'step-up' } },
  ];
  return {
    summary: `remove device ${device.id}`,
    lines: [`Remove ${device.id} of owner@example.com and revoke its keys`],
    apply(draft) {
      for (const m of draft.members) m.devices = m.devices.filter((d) => d.id !== device.id);
      draft.revoked.push(...revoked);
    },
  };
}

/**
 * The hub, as far as the signer meets it: a chain that takes a post the package's `verifySuccessor` accepts against its
 * head (409 with the verdict otherwise, as `OrgChain.submit` answers), and serves its chain after a version.
 */
class FakeHub implements HubClient {
  states: SignedOrgState[];
  posts: SignedOrgState[] = [];
  reads = 0;
  /** Root transitions the hub keeps beside its chain, served with every read. */
  transitions: Signed<RootTransition>[] = [];
  /**
   * `unreachable`: no answer, nothing taken; `lost-answer`: taken, and its answer lost; `purged`: a courtesy refusal;
   * `lying`: a 201 for a post it never kept.
   */
  mode: 'accept' | 'unreachable' | 'lost-answer' | 'purged' | 'lying' = 'accept';
  /** Runs at each post before it is judged (an admin's state landing first, a look at the profile's files). */
  beforePost: ((signed: SignedOrgState) => Promise<void> | void) | null = null;

  constructor(states: SignedOrgState[]) {
    this.states = [...states];
  }

  async postState(signed: SignedOrgState): Promise<HubResult<{ version: number }>> {
    this.posts.push(signed);
    await this.beforePost?.(signed);
    if (this.mode === 'unreachable') return { ok: false, kind: 'unreachable', detail: 'the hub is down' };
    if (this.mode === 'purged') return { ok: false, kind: 'status', status: 409, error: 'key-purged' };
    if (this.mode === 'lying') return { ok: true, value: { version: signed.state.version } };
    const verdict = await verifySuccessor(this.states.at(-1)!, signed, this.transitions);
    if (!verdict.ok) return { ok: false, kind: 'status', status: 409, error: verdict.code };
    this.states.push(signed);
    if (this.mode === 'lost-answer') return { ok: false, kind: 'unreachable', detail: 'the answer was lost' };
    return { ok: true, value: { version: signed.state.version } };
  }

  async chain(since: number): Promise<HubResult<Served>> {
    this.reads++;
    if (this.mode === 'unreachable') return { ok: false, kind: 'unreachable', detail: 'the hub is down' };
    return { ok: true, value: { chain: this.states.filter((s) => s.state.version > since), head: this.states.at(-1)!, transitions: this.transitions, certificates: NO_CERTIFICATES } };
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
  mintEnrollment(): never {
    throw new Error('unused');
  }
  enrollmentKey(): never {
    throw new Error('unused');
  }
  machines(): never {
    throw new Error('unused');
  }
  deleteMachine(): never {
    throw new Error('unused');
  }
  pendingOf(): never {
    throw new Error('unused');
  }
}

/** Task 5's deliveries as the signer meets them: an obligation for each state that ends keys, owed to two machines. */
function fakeDeliveries(onObligation: () => void = () => {}): SignerDeliveries & { sends: number } {
  return {
    sends: 0,
    async obligation(signed, parent): Promise<Obligation | null> {
      onObligation();
      const ended = (s: OrgState) => new Set([...s.revoked, ...s.retired].map((r) => r.keyId));
      const before = ended(parent);
      if (![...ended(signed.state)].some((kid) => !before.has(kid))) return null;
      return { hash: await stateHash(signed.state), signed, owed: ['m-one', 'm-two'], known: {}, probed: {}, tooLarge: [] };
    },
    async send() {
      this.sends++;
    },
  };
}

const profiles: string[] = [];
afterEach(async () => {
  await Promise.all(profiles.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

type Options = { appRoot?: boolean; marked?: boolean; issued?: string; hub?: boolean };

/** Everything one profile's signer is composed of, as org-session.ts composes it (Task 6). */
type Harness = {
  dir: string;
  files: OrgFiles;
  /** Every write to the profile's org files, in order: the store's and the registration flag's. */
  writes: Array<{ name: string; value: unknown }>;
  /** `chain`: every chain.json write fails (a full disk under the held view's adoption). */
  faults: { chain: boolean };
  /** Runs inside each write before it reaches the disk: a test holds a write open here and acts meanwhile. */
  gates: { write: ((name: string, value: unknown) => Promise<void> | void) | null; written: ((name: string, value: unknown) => void) | null };
  hub: FakeHub;
  /** The hub the signer is given: `null` while `hub` is false. */
  online: boolean;
  held: HeldOrg;
  store: SigningStore;
  signer: OrgSigner;
  deliveries: ReturnType<typeof fakeDeliveries>;
  /** Each slot the signer's settlement callback heard of, in order (this start's). */
  settled: Pending[];
  prompts: StepUpPrompt[];
  /** What the person answers; `during` runs while they are asked. */
  answer: Confirmation;
  during: (() => Promise<void> | void) | null;
  registration: { signing?: true };
  genesis: SignedOrgState;
  /** A next start of the same profile: the files read again, a new held view, store and signer. */
  restart(): Promise<Harness>;
  disk(): SigningFile | null;
};

async function harness(options: Options = {}): Promise<Harness> {
  const g = await genesis({ appRoot: options.appRoot ?? true, issued: options.issued ?? iso(NOW - 10 * DAY) });
  const dir = await mkdtemp(join(tmpdir(), 'maws-signer-'));
  profiles.push(dir);
  const base = orgFiles({ userData: dir, log: () => {} });
  expect(await base.ensure()).toEqual({ ok: true });
  const writes: Harness['writes'] = [];
  const faults = { chain: false };
  const gates: Harness['gates'] = { write: null, written: null };
  const files: OrgFiles = {
    ...base,
    write: async (name, value) => {
      if (faults.chain && name === CHAIN_FILE) throw new Error('disk full');
      await gates.write?.(name, value);
      writes.push({ name, value: structuredClone(value) });
      await base.write(name, value);
      // after the file is on disk: a write that commits and then throws (a directory sync that fails after the rename)
      gates.written?.(name, value);
    },
  };
  let anchor: Anchor | null = null;
  const saveAnchor = async (next: Anchor) => void (anchor = next);
  const started = await startHeldOrg({ files, anchor: null, saveAnchor, pins: { roots: g.state.root.keys, recoveryPub: g.state.root.recoveryPub }, first: { chain: [g], transitions: [], certificates: NO_CERTIFICATES }, log: () => {} });
  if (!started.ok) throw new Error(started.reason);
  const hub = new FakeHub([g]);
  const registration: { signing?: true } = {};
  const shared = { dir, files, writes, faults, gates, hub, registration, genesis: g, prompts: [] as StepUpPrompt[] };

  async function compose(held: HeldOrg, online: boolean): Promise<Harness> {
    let commits: Promise<unknown> = Promise.resolve();
    const commit = <T>(body: () => Promise<T>): Promise<T> => {
      const turn = commits.then(body);
      commits = turn.catch(() => {});
      return turn;
    };
    const store = await createSigningStore({
      files,
      commit,
      registration: () => registration,
      // In the commit queue's turn, as the session's is: registration.json read, changed and written.
      markRegistration: async () => {
        await files.write('registration.json', { signing: true });
        registration.signing = true;
      },
    });
    const session = heldOrgSession({} as SignedIn);
    held.onAdopted(() => session.changed());
    const h: Harness = {
      ...shared,
      online,
      held,
      store,
      deliveries: fakeDeliveries(),
      settled: [],
      answer: { ok: true },
      during: null,
      signer: null as unknown as OrgSigner,
      async restart() {
        const again = await startHeldOrg({ files, anchor, saveAnchor, log: () => {} });
        if (!again.ok) throw new Error(again.reason);
        return compose(again.held, h.online);
      },
      disk: () => {
        try {
          return JSON.parse(readFileSync(join(dir, 'org', SIGNING_FILE), 'utf8')) as SigningFile;
        } catch {
          return null;
        }
      },
    };
    const stateSigner = await createStateSigner({
      key: (await org()).app.stepUp,
      confirm: async (prompt) => {
        h.prompts.push(prompt);
        await h.during?.();
        return h.answer;
      },
    });
    h.signer = createOrgSigner({
      session,
      held: () => held,
      signer: () => stateSigner,
      marked: () => options.marked ?? true,
      hub: () => (h.online ? hub : null),
      store,
      deliveries: { obligation: (signed, parent) => h.deliveries.obligation(signed, parent), send: () => h.deliveries.send() },
      settled: (slot) => void h.settled.push(structuredClone(slot)),
      now: () => NOW,
      log: () => {},
    });
    return h;
  }
  return compose(started.held, options.hub ?? true);
}

describe('who signs', () => {
  it('refuses `not-root` without a root key, and `unmarked` for an unmarked device the head lists as a root, signing nothing in either', async () => {
    const outsider = await harness({ appRoot: false });
    expect(outsider.signer.isRoot()).toBe(false);
    expect(outsider.signer.maySign()).toBe(false);
    expect(await outsider.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'not-root' });

    const unmarked = await harness({ marked: false });
    expect(unmarked.signer.isRoot()).toBe(true);
    expect(unmarked.signer.maySign()).toBe(false);
    expect(await unmarked.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'unmarked' });

    for (const h of [outsider, unmarked]) {
      expect(h.prompts).toEqual([]);
      expect(h.hub.posts).toEqual([]);
      expect(h.disk()).toBeNull();
    }
  });
});

describe('following a recovery before a sign', () => {
  it('takes a recovery from below the held head before anything is shown, so a root the recovery removed is refused `not-root`', async () => {
    const h = await harness();
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 2 });
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 3 });
    const { admin, recovery } = await org();
    // The recovery key rewinds the org to version 1 with the deployment admin the one root: the app's key is no longer.
    const t = await signTransition({ org: ORG, fromVersion: 1, newRootKeys: [admin.stepUp.pub], issued: iso(NOW) }, recovery.privateKey, recovery.pub);
    const recovered = await adminSuccessor(h.genesis, (s) => void (s.root.keys = s.root.keys.slice(0, 1)));
    h.hub.states = [h.genesis, recovered];
    h.hub.transitions = [t];

    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'not-root', kept: false });
    expect(h.prompts).toHaveLength(2);
    expect(h.hub.posts).toHaveLength(2);
    expect(h.held.head()).toEqual(recovered);
    expect(h.signer.isRoot()).toBe(false);
  });
});

describe('the composed successor', () => {
  it('is the head plus one: its version, prev the head\'s hash, and issued now', async () => {
    const h = await harness();
    expect(h.signer.maySign()).toBe(true);
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 2 });
    const [posted] = h.hub.posts;
    expect(posted.state.version).toBe(2);
    expect(posted.state.prev).toBe(await stateHash(h.genesis.state));
    expect(posted.state.issued).toBe(iso(NOW));
    expect(canonicalize({ ...posted.state, version: 1, prev: null, issued: h.genesis.state.issued })).toBe(canonicalize(h.genesis.state));
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0].summary).toBe('re-sign the org state (no change)');
    // Accepted and adopted: the held head is the signed state, and nothing is pending.
    expect(h.held.head()).toEqual(posted);
    expect(h.signer.pending()).toBeNull();
  });

  it('is never issued before a head issued in the future', async () => {
    const ahead = iso(NOW + DAY);
    const h = await harness({ issued: ahead });
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 2 });
    expect(h.hub.posts[0].state.issued).toBe(ahead);
  });

  it('is signed on the hub\'s head when the hub moved past the held one, so no fork is made', async () => {
    const h = await harness();
    h.hub.states.push(await adminSuccessor(h.genesis));
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 3 });
    expect(h.held.head().state.version).toBe(3);
  });
});

describe('the checks and the verdict', () => {
  it('runs the checks before Touch ID: a refusal ends the attempt with its findings and no prompt', async () => {
    const h = await harness();
    const emptied: Edit = { summary: 'empty the roots', lines: [], apply: (draft) => void (draft.root.keys = []) };
    const outcome = await h.signer.sign(emptied);
    expect(outcome).toMatchObject({ ok: false, reason: 'refused', findings: [{ level: 'refuse', code: 'empty-roots' }] });
    expect(h.prompts).toEqual([]);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('refuses `invalid` when the signed state fails verifySuccessor, keeping and sending nothing', async () => {
    const h = await harness();
    // The checks run every rule but the signatures (M4a's `successorProblems`), so only a signature fails here: a new
    // device of the owner endorsed by a key no device of theirs holds, which the package refuses once it is signed.
    const fresh = await newDevice('dev-fresh');
    const stranger = await generateSigningKey();
    const endorsement = await endorseDevice(ORG, OWNER, fresh.device, stranger.privateKey, stranger.pub);
    const forged: Edit = { summary: 'pair a device', lines: [], apply: (draft) => void draft.members[0].devices.push({ ...fresh.device, endorsement }) };
    expect(await h.signer.sign(forged)).toEqual({ ok: false, reason: 'invalid', detail: 'unknown-signer', kept: false });
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
    expect(h.signer.pending()).toBeNull();
  });

  it('keeps nothing when the head moved while the person was asked', async () => {
    const h = await harness();
    h.during = async () => void (await h.held.adoptServed({ chain: [await adminSuccessor(h.genesis)], head: null, transitions: [], certificates: null }));
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'invalid', detail: 'not-head', kept: false });
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('calls the caller\'s gate once everything before Touch ID has passed, and asks nothing when it says no', async () => {
    const h = await harness();
    const seen: Array<{ reads: number; prompts: number }> = [];
    const closed = await h.signer.sign(noChangeEdit(), { beforePrompt: async () => (seen.push({ reads: h.hub.reads, prompts: h.prompts.length }), false) });
    expect(closed).toEqual({ ok: false, reason: 'cancelled', detail: 'not asked', kept: false });
    expect(seen).toEqual([{ reads: 1, prompts: 0 }]); // after the hub's chain was read
    expect(h.prompts).toEqual([]);
    expect(h.disk()).toBeNull();

    expect(await h.signer.sign(noChangeEdit(), { beforePrompt: async () => true })).toEqual({ ok: true, version: 2 });
    expect(h.prompts).toHaveLength(1);
  });

  it('refuses `stale`, asking nothing, when the edit finds what it would sign is no longer what the person was shown', async () => {
    const h = await harness();
    const moved: Edit = { ...noChangeEdit(), apply: () => Promise.reject(new StaleEdit('the revocations changed since they were shown')) };
    expect(await h.signer.sign(moved)).toEqual({ ok: false, reason: 'stale', detail: 'the revocations changed since they were shown', kept: false });
    expect(h.prompts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('names the checks\' warnings in Touch ID\'s own line, where the prompt\'s text never reaches the person', async () => {
    const h = await harness();
    // This Mac removes `old` (version 2); the recovery key then rewinds to version 1, where `old` is listed again with
    // its keys current: the removal's revocations are on the discarded branch, so a no-change successor warns twice.
    expect(await h.signer.sign(await removeDevice('old'))).toEqual({ ok: true, version: 2 });
    const { admin, app, recovery } = await org();
    const t = await signTransition({ org: ORG, fromVersion: 1, newRootKeys: [admin.stepUp.pub, app.stepUp.pub], issued: iso(NOW) }, recovery.privateKey, recovery.pub);
    h.hub.states = [h.genesis, await adminSuccessor(h.genesis)];
    h.hub.transitions = [t];
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 3 });
    expect(h.prompts.map((p) => p.summary)).toEqual(['remove device dev-old', 're-sign the org state (no change), with 2 warnings shown in Settings › Org']);
    expect(h.prompts[1].text).toContain('was revoked on the branch the recovery discarded');
  });

  it('refuses `cancelled` when the person declines, keeping nothing', async () => {
    const h = await harness();
    h.answer = { ok: false, reason: 'cancelled' };
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'cancelled', kept: false });
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });
});

// M4a ("Endorsement inside one Touch ID", and pairing's liveness guard): a device of this Mac's own member is endorsed
// with its step-up key inside the same Touch ID that signs the state, and an edit whose `live()` turns false (a
// pairing cancelled or expired) endorses, signs, slots and posts nothing, whenever it turns.
describe('endorsement and liveness', () => {
  /** The owner's new device, appended unendorsed; `endorse` names it, `live` guards it. */
  async function pairOwn(options: { endorse?: boolean; live?: () => boolean } = {}): Promise<{ edit: Edit; fresh: TestDevice }> {
    const fresh = await newDevice('dev-paired');
    const edit: Edit = {
      summary: 'pair device dev-paired to owner@example.com',
      lines: ['Pair dev-paired (native-mac) to owner@example.com, endorsed by this Mac'],
      ...(options.endorse === false ? {} : { endorse: [{ member: OWNER, device: fresh.device.id }] }),
      ...(options.live === undefined ? {} : { live: options.live }),
      apply: (draft) => void draft.members[0].devices.push(structuredClone(fresh.device)),
    };
    return { edit, fresh };
  }

  it("endorses this Mac's member's new device with its step-up key inside the one Touch ID, and the hub accepts it", async () => {
    const h = await harness();
    const { edit, fresh } = await pairOwn();
    expect(await h.signer.sign(edit)).toEqual({ ok: true, version: 2 });
    expect(h.prompts).toHaveLength(1);
    const listed = h.hub.posts[0].state.members[0].devices.find((d) => d.id === fresh.device.id)!;
    expect(listed.endorsement?.kid).toBe(await keyId((await org()).app.stepUp.pub));
    expect(await verifySuccessor(h.genesis, h.hub.posts[0], [])).toEqual({ ok: true });
    expect(h.held.head().state.members[0].devices.map((d) => d.id)).toContain(fresh.device.id);
  });

  it('refuses the same device unendorsed before Touch ID, since the checks see no endorsement promised', async () => {
    const h = await harness();
    const { edit } = await pairOwn({ endorse: false });
    expect(await h.signer.sign(edit)).toMatchObject({ ok: false, reason: 'refused', findings: [{ level: 'refuse', code: 'endorsement-missing' }] });
    expect(h.prompts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('asks nothing for an edit no longer live before Touch ID: `stale`', async () => {
    const h = await harness();
    const { edit } = await pairOwn({ live: () => false });
    expect(await h.signer.sign(edit)).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.prompts).toEqual([]);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('endorses, signs, slots and posts nothing when it ends while Touch ID is open and the person then says yes', async () => {
    const h = await harness();
    let live = true;
    const { edit } = await pairOwn({ live: () => live });
    h.during = () => void (live = false); // the pairing cancelled, or expired, while the prompt is up
    const signs = vi.spyOn(crypto.subtle, 'sign');
    try {
      expect(await h.signer.sign(edit)).toMatchObject({ ok: false, reason: 'cancelled' });
      expect(signs).not.toHaveBeenCalled();
    } finally {
      signs.mockRestore();
    }
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
    expect(h.signer.pending()).toBeNull();
  });

  it('keeps and posts nothing when it ends after Touch ID and before the slot is written: `stale`', async () => {
    const h = await harness();
    let live = true;
    const { edit } = await pairOwn({ live: () => live });
    // Between the signature and the slot's write the signer awaits the verdict and the delivery obligation.
    h.deliveries = fakeDeliveries(() => void (live = false));
    expect(await h.signer.sign(edit)).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
    expect(h.signer.pending()).toBeNull();
  });

  it("keeps and posts nothing when it ends during the first write's registration mark, the last await before the slot: `stale`", async () => {
    const h = await harness();
    let live = true;
    const { edit } = await pairOwn({ live: () => live });
    // signing.json's first write marks registration.json first (fail-closed), an await inside the slot's update.
    let release!: () => void;
    let marking!: () => void;
    const marked = new Promise<void>((resolve) => (marking = resolve));
    h.gates.write = (name) => (name === 'registration.json' ? new Promise<void>((resolve) => ((release = resolve), marking())) : undefined);
    const outcome = h.signer.sign(edit);
    await marked;
    live = false; // the pairing cancelled, or expired, while the mark is written
    release();
    expect(await outcome).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.hub.posts).toEqual([]);
    expect(h.signer.pending()).toBeNull();
    // No slot was written. The mark stays, and the file it promises is written with it, so the next start reads it.
    expect(h.disk()).toMatchObject({ pending: null, deliveries: [] });
    expect(h.registration.signing).toBe(true);
    expect((await h.restart()).store.get()).not.toBe('damaged');
  });

  it('once the slot is written, the proposal is durable: a later end of the pairing withdraws nothing', async () => {
    const h = await harness({ hub: false });
    let live = true;
    const { edit } = await pairOwn({ live: () => live });
    expect(await h.signer.sign(edit)).toMatchObject({ ok: false, reason: 'hub' });
    live = false;
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: false });
    h.online = true;
    await h.signer.settle();
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
  });
});

describe('the pending slot', () => {
  it('writes the slot and its delivery obligation in one write before any send, exposure before the post, and clears the slot at 201', async () => {
    const h = await harness();
    const atPost: Array<SigningFile | null> = [];
    h.hub.beforePost = () => void atPost.push(h.disk());
    const edit = await removeDevice('old');
    expect(await h.signer.sign(edit)).toEqual({ ok: true, version: 2 });
    const signed = h.hub.posts[0];
    const hash = await stateHash(signed.state);

    // The registration's flag first, then the slot and the obligation together in signing.json's first write.
    const names = h.writes.map((w) => w.name).filter((n) => n === 'registration.json' || n === SIGNING_FILE);
    expect(names.slice(0, 2)).toEqual(['registration.json', SIGNING_FILE]);
    const first = h.writes.find((w) => w.name === SIGNING_FILE)!.value as SigningFile;
    expect(first.pending).toEqual({ signed, parent: await stateHash(h.genesis.state), hash: await stateHash(signed.state), exposed: { hub: false, machines: [] }, unsent: null });
    expect(first.deliveries).toEqual([{ hash, signed, owed: ['m-one', 'm-two'], known: {}, probed: {}, tooLarge: [] }]);

    // At the post, the file on disk already says the hub may hold it.
    expect(atPost).toHaveLength(1);
    expect(atPost[0]!.pending!.exposed.hub).toBe(true);

    // At 201 the slot clears; the obligation settles apart (its machines haven't acknowledged), and its sending starts.
    expect(h.disk()!.pending).toBeNull();
    expect(h.disk()!.deliveries.map((o) => o.hash)).toEqual([hash]);
    await vi.waitFor(() => expect(h.deliveries.sends).toBeGreaterThan(0));
  });

  it('reports no success when the hub took the state but the held view could not adopt it, and settles it once it can', async () => {
    const h = await harness();
    h.hub.beforePost = () => void (h.faults.chain = true);
    const outcome = await h.signer.sign(noChangeEdit());
    expect(outcome).toMatchObject({ ok: false, reason: 'hub' });
    expect((outcome as { detail: string }).detail).toContain('not adopted');
    expect(h.held.head().state.version).toBe(1);
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: false });

    h.faults.chain = false;
    await h.signer.settle();
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
  });

  it('reports no success for a 201 whose hub then serves another state at that version', async () => {
    const h = await harness();
    const theirs = await adminSuccessor(h.genesis);
    h.hub.mode = 'lying';
    h.hub.beforePost = () => void (h.hub.states.length === 1 && h.hub.states.push(theirs));
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    expect(h.held.head()).toEqual(theirs);
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: true });
  });

  it('signs nothing while a state is pending', async () => {
    const h = await harness({ hub: false });
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: false, fork: false });
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'pending', kept: false });
    expect(h.prompts).toHaveLength(1);
  });

  it('refuses `busy` while another sign is in flight', async () => {
    const h = await harness();
    let release!: () => void;
    h.during = () => new Promise<void>((resolve) => (release = resolve));
    const first = h.signer.sign(noChangeEdit());
    await vi.waitFor(() => expect(h.prompts).toHaveLength(1));
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'busy', kept: false });
    release();
    expect(await first).toEqual({ ok: true, version: 2 });
  });

  it('settles a slot a crash left before its post at the next start: the hub holds no successor, so the same bytes are posted again', async () => {
    const h = await harness({ hub: false });
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    const kept = h.disk()!.pending!;
    expect(kept.exposed.hub).toBe(false);

    h.online = true;
    const next = await h.restart();
    await next.signer.settle();
    expect(next.hub.posts.map((s) => canonicalize(s))).toEqual([canonicalize(kept.signed)]);
    expect(next.held.head().state.version).toBe(2);
    expect(next.disk()!.pending).toBeNull();
    expect(next.signer.pending()).toBeNull();
  });

  it('settles a slot whose post was taken but whose answer was never recorded: the hub\'s chain holds it, so it is adopted and cleared', async () => {
    const h = await harness();
    h.hub.mode = 'lost-answer';
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: false });

    h.hub.mode = 'accept';
    const next = await h.restart();
    await next.signer.settle();
    expect(next.hub.posts).toHaveLength(1);
    expect(next.held.head().state.version).toBe(2);
    expect(next.disk()!.pending).toBeNull();
  });

  it('reads `pending-fork` when an exposed proposal meets `not-head`, and never clears it by itself', async () => {
    const h = await harness();
    const theirs = await adminSuccessor(h.genesis);
    h.hub.beforePost = () => void (h.hub.states.length === 1 && h.hub.states.push(theirs));
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'hub', detail: 'not-head' });
    expect(h.held.head()).toEqual(theirs);
    await vi.waitFor(() => expect(h.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: true }));

    await h.signer.settle();
    await h.signer.settle();
    const next = await h.restart();
    await next.signer.settle();
    expect(next.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: true });
    expect(next.hub.posts).toHaveLength(1);
    expect(await next.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'pending', kept: false });
    expect(next.prompts).toHaveLength(1);
  });

  // A sibling of the pending state arrives (the feed, a link's handshake) and the held view adopts it, moving its head
  // in memory, while one of the slot's writes is held open: the slot's first write (before the post captures the head
  // it plans on), or the exposure write (after it). Either way the proposal is not posted, and reads as the fork it is.
  it.each([
    { write: 'the slot\'s first write', exposed: false },
    { write: 'the exposure write', exposed: true },
  ])('posts nothing when a sibling is adopted during $write: the proposal reads as the fork it now is', async ({ exposed }) => {
    const h = await harness();
    const theirs = await adminSuccessor(h.genesis);
    h.gates.write = async (name, value) => {
      if (name !== SIGNING_FILE || (value as SigningFile).pending?.exposed.hub !== exposed) return;
      h.gates.write = null;
      h.hub.states.push(theirs);
      await h.held.adoptServed({ chain: [theirs], head: null, transitions: [], certificates: null });
    };
    const outcome = await h.signer.sign(noChangeEdit());
    expect(outcome).toMatchObject({ ok: false, reason: 'hub' });
    expect(h.hub.posts).toEqual([]);
    expect(h.held.head()).toEqual(theirs);
    await vi.waitFor(() => expect(h.signer.pending()).toMatchObject({ version: 2, exposed, fork: true }));
  });

  it('a settle posts nothing for a slot whose parent is no longer the held head (a sibling adopted with no hub read)', async () => {
    const h = await harness({ hub: false });
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    const theirs = await adminSuccessor(h.genesis);
    h.hub.states.push(theirs);
    h.online = true;
    // The settle's read of the hub brings the sibling; the hub's head is not the parent, so nothing is posted.
    await h.signer.settle();
    expect(h.hub.posts).toEqual([]);
    expect(h.held.head()).toEqual(theirs);
    await vi.waitFor(() => expect(h.signer.pending()).toMatchObject({ version: 2, exposed: false, fork: true }));
  });

  it('still names a rejected proposal the hub kept and serves later', async () => {
    const h = await harness();
    const theirs = await adminSuccessor(h.genesis);
    h.hub.beforePost = () => void (h.hub.states.length === 1 && h.hub.states.push(theirs));
    await h.signer.sign(noChangeEdit());
    const proposal = h.hub.posts[0];
    // The hub kept the bytes it refused, and serves them at their version now.
    h.hub.states[1] = proposal;
    await h.signer.settle();
    expect(h.held.head()).toEqual(theirs);
    expect(h.disk()!.pending!.signed).toEqual(proposal);
    await vi.waitFor(() => expect(h.signer.pending()).toMatchObject({ version: 2, fork: true }));
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: false, reason: 'held' });
    expect(h.disk()!.pending!.signed).toEqual(proposal);
  });
});

describe('a sign-out or close while a sign is in flight', () => {
  it('during the edit (after the last standing check): no Touch ID is asked', async () => {
    const h = await harness();
    let release!: () => void;
    let applying!: () => void;
    const applied = new Promise<void>((resolve) => (applying = resolve));
    const held: Edit = { ...noChangeEdit(), apply: () => new Promise<void>((resolve) => ((release = resolve), applying())) };
    const outcome = h.signer.sign(held);
    await applied;
    h.signer.fence(); // the session's sign-out
    release();
    expect(await outcome).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.prompts).toEqual([]);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('during Touch ID: what was signed is neither kept nor sent', async () => {
    const h = await harness();
    h.during = () => h.signer.fence();
    expect(await h.signer.sign(await removeDevice('old'))).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
    expect(h.signer.pending()).toBeNull();
  });

  it('a close during Touch ID: nothing kept or sent either', async () => {
    const h = await harness();
    // close() answers the sign in flight, so it is joined after the sign rather than awaited inside it.
    let closing: Promise<void> | undefined;
    h.during = () => void (closing = h.signer.close());
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false });
    expect(closing).toBeDefined();
    await closing;
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()).toBeNull();
  });

  it('during the exposure write: nothing is posted; the slot stays, and the next sign-in\'s settle posts the same bytes', async () => {
    const h = await harness();
    h.gates.write = (name, value) => {
      if (name !== SIGNING_FILE || (value as SigningFile).pending?.exposed.hub !== true) return;
      h.gates.write = null;
      h.signer.fence();
    };
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.hub.posts).toEqual([]);
    const kept = h.disk()!.pending!;
    expect(kept.exposed.hub).toBe(true);
    expect(h.held.head().state.version).toBe(1);

    await h.signer.settle();
    expect(h.hub.posts.map((s) => canonicalize(s))).toEqual([canonicalize(kept.signed)]);
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
  });

  it('a settle\'s post fenced the same way, and a discard after the owner confirmed it', async () => {
    const h = await harness({ hub: false });
    await h.signer.sign(noChangeEdit());
    h.online = true;
    h.gates.write = (name, value) => {
      if (name !== SIGNING_FILE || (value as SigningFile).pending?.exposed.hub !== true) return;
      h.gates.write = null;
      h.signer.fence();
    };
    await h.signer.settle();
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).not.toBeNull();

    // A discard whose hub read a sign-out overtakes discards nothing.
    h.hub.mode = 'purged';
    const hash = h.signer.pending()!.hash;
    const read = h.hub.chain.bind(h.hub);
    h.hub.chain = async (since) => {
      h.signer.fence();
      return read(since);
    };
    expect(await h.signer.discardPending(true, hash)).toEqual({ ok: false });
    expect(h.disk()!.pending).not.toBeNull();
    expect(h.disk()!.abandoned).toEqual([]);
  });
});

describe('discarding a pending proposal', () => {
  it('is refused while the hub\'s chain holds the state', async () => {
    const h = await harness();
    h.hub.mode = 'lost-answer';
    await h.signer.sign(noChangeEdit());
    h.hub.mode = 'accept';
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: false, reason: 'held' });
    expect(h.disk()!.abandoned).toEqual([]);
    // Held by the hub, so adopted: the slot settles as the hub's.
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
  });

  it('happens only on the owner\'s confirmation, and moves the obligation to `abandoned` with where it may be held', async () => {
    const h = await harness();
    const theirs = await adminSuccessor(h.genesis);
    h.hub.beforePost = () => void (h.hub.states.length === 1 && h.hub.states.push(theirs));
    await h.signer.sign(await removeDevice('old'));
    const hash = await stateHash(h.hub.posts[0].state);
    expect(h.disk()!.deliveries.map((o) => o.hash)).toEqual([hash]);

    expect(await h.signer.discardPending(false as unknown as true, h.signer.pending()!.hash)).toMatchObject({ ok: false });
    expect(h.disk()!.pending).not.toBeNull();

    // Exposed at the hub, which holds the admin's version 2: a fork the Org section words with its warning.
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: true, unsent: false, hubVersion: 2, forkAt: 2, marker: null });
    const file = h.disk()!;
    expect(file.pending).toBeNull();
    expect(file.deliveries).toEqual([]);
    expect(file.abandoned).toEqual([{ hash, version: 2, hub: true, machines: [] }]);
    expect(h.signer.pending()).toBeNull();
    // The next sign is a successor of the hub's head.
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 3 });
  });

  it('also clears a slot the hub keeps refusing for another reason, which settling would post forever', async () => {
    const h = await harness();
    h.hub.mode = 'purged';
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'hub', detail: '409 key-purged' });
    await h.signer.settle();
    expect(h.hub.posts).toHaveLength(2);
    expect(h.signer.pending()).toMatchObject({ version: 2, exposed: true, fork: false });
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: true, unsent: false, hubVersion: 1, marker: null });
    expect(h.disk()!.abandoned).toEqual([{ hash: await stateHash(h.hub.posts[0].state), version: 2, hub: true, machines: [] }]);
  });

  it('names the hub\'s refusal of a slot that settling posts again, from a fresh start too, so the owner can discard it', async () => {
    const h = await harness();
    h.hub.mode = 'purged';
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'hub', detail: '409 key-purged' });
    expect(h.signer.pending()).toMatchObject({ version: 2, fork: false, refused: '409 key-purged' });

    const next = await h.restart();
    expect(next.signer.pending()).toMatchObject({ version: 2, refused: null }); // nothing heard from the hub this run
    await next.signer.settle();
    expect(next.hub.posts).toHaveLength(2);
    expect(next.signer.pending()).toMatchObject({ version: 2, fork: false, exposed: true, refused: '409 key-purged' });

    // A slot only waiting for a hub it can't reach is not refused.
    const offline = await harness({ hub: false });
    await offline.signer.sign(noChangeEdit());
    await offline.signer.settle();
    expect(offline.signer.pending()).toMatchObject({ version: 2, refused: null });
  });

  it('reads a slot never exposed as unsent, adopts the hub\'s chain first, and accepts no version below that floor after it', async () => {
    const h = await harness({ hub: false });
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    // Meanwhile the deployment admin signs versions 2 and 3 at the hub.
    const two = await adminSuccessor(h.genesis);
    const three = await adminSuccessor(two);
    h.hub.states.push(two, three);
    h.online = true;

    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: true, unsent: true, hubVersion: 3, forkAt: 2, marker: null });
    expect(h.held.head()).toEqual(three);
    // The floor is max(the slot's parent version, the hub's head): an older chain is refused as a rollback.
    expect(await h.held.adoptServed({ chain: [], head: h.genesis, transitions: [], certificates: null })).toMatchObject({ adopted: 0, refused: 'rollback' });
    expect(await h.held.adoptServed({ chain: [], head: two, transitions: [], certificates: null })).toMatchObject({ adopted: 0, refused: 'rollback' });
    expect(h.held.head()).toEqual(three);
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 4 });
  });

  it('is refused `stale` when the confirmation named another proposal than the slot holds, and the slot stays', async () => {
    const h = await harness();
    h.hub.mode = 'purged';
    await h.signer.sign(noChangeEdit());
    const slot = h.disk()!.pending!;
    // The slot keeps its state's stateHash from its write; the status names it so, and the confirmation carries it back.
    expect(slot.hash).toBe(await stateHash(slot.signed.state));
    expect(h.signer.pending()!.hash).toBe(slot.hash);
    const reads = h.hub.reads;
    expect(await h.signer.discardPending(true, await stateHash(h.genesis.state))).toEqual({ ok: false, reason: 'stale' });
    expect(h.hub.reads).toBe(reads); // refused before the hub is read
    expect(h.disk()!.pending).toEqual(slot);
    expect(h.disk()!.abandoned).toEqual([]);
    expect(h.signer.pending()).toMatchObject({ version: 2 });
  });

  it('is refused while the hub can\'t be read, since only the hub says it doesn\'t hold the state', async () => {
    const h = await harness({ hub: false });
    await h.signer.sign(noChangeEdit());
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: false, reason: 'hub' });
    h.online = true;
    h.hub.mode = 'unreachable';
    expect(await h.signer.discardPending(true, h.signer.pending()!.hash)).toEqual({ ok: false, reason: 'hub' });
    expect(h.disk()!.pending).not.toBeNull();
  });
});

describe('an unsent slot (M4c: `Edit.hold`, `publishHeld`)', () => {
  const HOLD = { kind: 'delegation' as const, id: 'dlg-held' };
  const heldEdit = (base: Edit = noChangeEdit(), id = HOLD.id): Edit => ({ ...base, hold: { kind: 'delegation', id } });

  /** A held sign that must succeed: its slot's stored hash, which its answer carries. */
  async function signHeld(h: Harness, edit: Edit = heldEdit()): Promise<string> {
    const outcome = await h.signer.sign(edit);
    const slot = h.disk()!.pending!;
    expect(outcome).toEqual({ ok: true, version: slot.signed.state.version, hash: slot.hash });
    return slot.hash;
  }

  /** Each signing.json write's slot as (marker, hub exposure), in order. */
  const slotWrites = (h: Harness) =>
    h.writes
      .filter((w) => w.name === SIGNING_FILE)
      .map((w) => (w.value as SigningFile).pending)
      .map((p) => (p === null ? null : { unsent: p.unsent, hub: p.exposed.hub }));

  it('is a sign through the same checks and Touch ID that keeps the slot with its marker, posts nothing, and answers its hash', async () => {
    const h = await harness();
    const outcome = await h.signer.sign(heldEdit(await removeDevice('old')));
    const slot = h.disk()!.pending!;
    expect(outcome).toEqual({ ok: true, version: 2, hash: slot.hash });
    expect(slot.hash).toBe(await stateHash(slot.signed.state));
    expect(slot.unsent).toEqual(HOLD);
    expect(slot.exposed).toEqual({ hub: false, machines: [] });
    // The marker came with the slot and its obligation, in the one write.
    expect(slotWrites(h)).toEqual([{ unsent: HOLD, hub: false }]);
    expect(h.disk()!.deliveries.map((o) => o.hash)).toEqual([slot.hash]);
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.held.head().state.version).toBe(1);
    expect(h.signer.pending()).toEqual({ version: 2, exposed: false, fork: false, hash: slot.hash, refused: null, unsent: HOLD });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.deliveries.sends).toBe(0);
  });

  it('stays unposted through a feed\'s reopen and another signing attempt, which answers `pending`', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    await h.signer.settle();
    await h.signer.settle();
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'pending', kept: false });
    expect(await h.signer.sign(heldEdit(await removeDevice('old'), 'dlg-other'))).toEqual({ ok: false, reason: 'pending', kept: false });
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: HOLD, exposed: { hub: false, machines: [] } });
  });

  it('is judged a fork as any slot when the hub moves on, and is still not posted', async () => {
    const h = await harness();
    await signHeld(h);
    h.hub.states.push(await adminSuccessor(h.genesis));
    await h.signer.settle();
    expect(h.held.head().state.version).toBe(2);
    expect(h.signer.pending()).toMatchObject({ version: 2, fork: true, exposed: false, unsent: HOLD });
    expect(h.hub.posts).toEqual([]);
  });

  it('survives a crash before publishHeld\'s write: a fresh signer over the same file finds the marker, and its settlement at startup posts nothing', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    const next = await h.restart();
    expect(next.signer.pending()).toMatchObject({ version: 2, hash, exposed: false, unsent: HOLD });
    await next.signer.settle();
    expect(next.hub.posts).toEqual([]);
    expect(next.held.head().state.version).toBe(1);
    expect(next.disk()!.pending).toMatchObject({ hash, unsent: HOLD, exposed: { hub: false, machines: [] } });
    expect(next.settled).toEqual([]);
  });

  // Custody: the run that held the slot holds its delegation's key pair in memory, and only that run may publish it.
  const ENDED_RUN = 'this slot was held by a run that has ended: only Discard';
  const raw = (h: Harness) => readFileSync(join(h.dir, 'org', SIGNING_FILE), 'utf8');

  it('refuses publishHeld from a fresh signer over the same file (a relaunch): the slot is Discard-only, and its marker stays', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    const next = await h.restart();
    const before = raw(next);
    expect(await next.signer.publishHeld(hash)).toEqual({ ok: false, reason: 'stale', detail: ENDED_RUN });
    expect(raw(next)).toBe(before);
    expect(next.disk()!.pending).toMatchObject({ hash, unsent: HOLD });
    expect(next.hub.posts).toEqual([]);
  });

  it('refuses publishHeld after a sign-out and a sign-in of the same member, changing nothing', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    h.signer.fence(); // the sign-out; the same signer serves the next sign-in
    const before = raw(h);
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: false, reason: 'stale', detail: ENDED_RUN });
    expect(raw(h)).toBe(before);
    expect(h.hub.posts).toEqual([]);
  });

  it('refuses publishHeld for a slot whose write a sign-out overtook: the run that held it ended with it', async () => {
    const h = await harness();
    // The sign-out lands while the held slot is being written: the write was decided before it, so the slot is kept.
    h.gates.write = (name, value) => {
      if (name !== SIGNING_FILE || (value as SigningFile).pending?.unsent === null) return;
      h.gates.write = null;
      h.signer.fence();
    };
    const outcome = await h.signer.sign(heldEdit());
    const hash = h.disk()!.pending!.hash;
    expect(outcome).toMatchObject({ ok: true, hash });
    const before = raw(h);
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: false, reason: 'stale', detail: ENDED_RUN });
    expect(raw(h)).toBe(before);
    expect(h.hub.posts).toEqual([]);
  });

  it('forgets a held slot at its Discard: the same bytes held again by no sign are not this run\'s to publish', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    const slot = h.disk()!.pending!;
    expect(await h.signer.discardPending(true, hash)).toMatchObject({ ok: true, marker: HOLD });
    // The same slot back in the file (its hash the same), written by nothing that held it in this run.
    await h.store.update((f) => ({ next: { ...f, pending: slot }, value: undefined }));
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: false, reason: 'stale', detail: ENDED_RUN });
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: HOLD });
    expect(h.hub.posts).toEqual([]);
  });

  it('keeps the weekly asking not due, so a focus asks nothing', async () => {
    const h = await harness();
    let focus: () => void = () => {};
    const notes: string[] = [];
    const weeklyOf = () =>
      startWeekly({
        signer: h.signer,
        head: () => h.held.head(),
        store: h.store,
        focused: () => true,
        onFocus: (listener) => ((focus = listener), () => {}),
        notify: (text) => void notes.push(text),
        now: () => NOW,
        log: () => {},
      });
    // The head is ten days old: due while nothing is pending.
    const before = weeklyOf();
    expect(before.due()).toBe(true);
    await before.close();

    await signHeld(h);
    const weekly = weeklyOf();
    expect(weekly.due()).toBe(false);
    focus();
    await weekly.close();
    expect(h.prompts).toHaveLength(1);
    expect(h.hub.posts).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('publishHeld clears the marker in one write, then posts through the normal path, and the slot settles as any slot', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    const atPost: SigningFile[] = [];
    h.hub.beforePost = () => void atPost.push(h.disk()!);
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: true, version: 2, published: true }); // its own word that it cleared the marker
    // The marker cleared first, in a write of its own; then exposure, before the POST; then the settled slot.
    expect(slotWrites(h)).toEqual([{ unsent: HOLD, hub: false }, { unsent: null, hub: false }, { unsent: null, hub: true }, null]);
    expect(atPost.map((f) => f.pending && { hash: f.pending.hash, unsent: f.pending.unsent, hub: f.pending.exposed.hub })).toEqual([{ hash, unsent: null, hub: true }]);
    expect(h.hub.posts).toHaveLength(1);
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
    expect(h.signer.pending()).toBeNull();
    expect(h.settled.map((s) => ({ hash: s.hash, unsent: s.unsent }))).toEqual([{ hash, unsent: null }]);
  });

  it('discards through Discard as any slot: hash-bound, recorded as never exposed, and answering the marker it held', async () => {
    const h = await harness();
    const hash = await signHeld(h, heldEdit(await removeDevice('old')));
    expect(await h.signer.discardPending(true, hash)).toEqual({ ok: true, unsent: true, hubVersion: 1, marker: HOLD });
    expect(h.disk()!.pending).toBeNull();
    expect(h.disk()!.deliveries).toEqual([]);
    expect(h.disk()!.abandoned).toEqual([{ hash, version: 2, hub: false, machines: [] }]);
    expect(h.hub.posts).toEqual([]);
    expect(h.settled).toEqual([]);
  });

  it('publishHeld publishes nothing for a discarded slot, a replaced one, or one already published, and changes nothing', async () => {
    const h = await harness();
    const first = await signHeld(h);
    expect(await h.signer.discardPending(true, first)).toMatchObject({ ok: true, marker: HOLD });
    const raw = () => readFileSync(join(h.dir, 'org', SIGNING_FILE), 'utf8');

    // Discarded: no slot, and no word of having published it (fix wave 2: a slot gone is no proof of publication).
    let before = raw();
    const discarded = await h.signer.publishHeld(first);
    expect(discarded).toMatchObject({ ok: false, reason: 'stale' });
    expect(discarded.published).toBeUndefined();
    expect(raw()).toBe(before);

    // Replaced: another held slot, which keeps its own marker.
    const second = await signHeld(h, heldEdit(await removeDevice('old'), 'dlg-two'));
    expect(second).not.toBe(first);
    before = raw();
    const replaced = await h.signer.publishHeld(first);
    expect(replaced).toMatchObject({ ok: false, reason: 'stale' });
    expect(replaced.published).toBeUndefined();
    expect(raw()).toBe(before);
    expect(h.disk()!.pending).toMatchObject({ hash: second, unsent: { kind: 'delegation', id: 'dlg-two' } });
    expect(h.hub.posts).toEqual([]);

    // Already published (the hub out of reach, so it stays an ordinary pending slot): a second publish changes nothing.
    h.online = false;
    expect(await h.signer.publishHeld(second)).toMatchObject({ ok: false, reason: 'hub', published: true }); // cleared, then the post failed
    expect(h.disk()!.pending).toMatchObject({ hash: second, unsent: null, exposed: { hub: false, machines: [] } });
    before = raw();
    const again = await h.signer.publishHeld(second);
    expect(again).toMatchObject({ ok: false, reason: 'stale' });
    expect(again.published).toBeUndefined(); // this call cleared nothing
    expect(raw()).toBe(before);
    expect(h.hub.posts).toEqual([]);
  });

  it("a marker-clearing write that commits and then throws: the store read back says it cleared, so it is published and posted (branch fix wave, R2)", async () => {
    const h = await harness();
    const hash = await signHeld(h);
    h.gates.written = (name, value) => {
      const pending = (value as SigningFile).pending;
      if (name === SIGNING_FILE && pending?.unsent === null && !pending.exposed.hub) {
        h.gates.written = null;
        throw new Error('the directory sync failed after the rename');
      }
    };
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: true, version: 2, published: true });
    expect(h.hub.posts).toHaveLength(1);
    expect(h.held.head().state.version).toBe(2);
    expect(h.settled.map((s) => s.hash)).toEqual([hash]);
  });

  it("a marker-clearing write that throws before it commits publishes nothing: the slot stays held (branch fix wave, R2)", async () => {
    const h = await harness();
    const hash = await signHeld(h);
    h.gates.write = (name, value) => {
      const pending = (value as SigningFile).pending;
      if (name === SIGNING_FILE && pending?.unsent === null && !pending.exposed.hub) throw new Error('disk full');
    };
    const outcome = await h.signer.publishHeld(hash);
    expect(outcome).toMatchObject({ ok: false, reason: 'signing' });
    expect(outcome).not.toHaveProperty('published');
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: HOLD });
  });

  it('a crash after publishHeld\'s write and before its post leaves an ordinary pending slot that the next start\'s settlement posts', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    // The app quits at the exposure write: the marker's clearing is on disk, and no POST was made.
    h.gates.write = (name, value) => {
      if (name === SIGNING_FILE && (value as SigningFile).pending?.exposed.hub === true) throw new Error('the app quit');
    };
    // the marker is cleared: the outcome says it published (fix wave 2), though nothing was posted
    expect(await h.signer.publishHeld(hash)).toMatchObject({ ok: false, reason: 'signing', published: true });
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: null, exposed: { hub: false, machines: [] } });
    const kept = h.disk()!.pending!.signed;

    h.gates.write = null;
    const next = await h.restart();
    expect(next.signer.pending()).toMatchObject({ hash, unsent: null });
    await next.signer.settle();
    expect(next.hub.posts.map((s) => canonicalize(s))).toEqual([canonicalize(kept)]);
    expect(next.held.head().state.version).toBe(2);
    expect(next.disk()!.pending).toBeNull();
    expect(next.settled.map((s) => s.hash)).toEqual([hash]);
  });

  it('a post that throws after the marker cleared (not a failure the post path answers): the outcome still says published, and the slot settles as an ordinary one', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    // The hub client throws at the POST, after the marker's write and the exposure's: past every failure `postOnce` answers.
    h.hub.beforePost = () => {
      throw new Error('the hub client threw');
    };
    expect(await h.signer.publishHeld(hash)).toEqual({ ok: false, reason: 'signing', detail: 'the hub client threw', published: true });
    expect(slotWrites(h)).toEqual([{ unsent: HOLD, hub: false }, { unsent: null, hub: false }, { unsent: null, hub: true }]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: null });
    expect(h.held.head().state.version).toBe(1);
    // An ordinary pending slot: the next settlement sends it again, and it settles.
    h.hub.beforePost = null;
    await h.signer.settle();
    expect(h.hub.posts).toHaveLength(2);
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
    expect(h.settled.map((s) => s.hash)).toEqual([hash]);
  });

  it('a store found damaged at the exposure write, after the marker cleared: the outcome still says published', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    h.gates.write = (name, value) => {
      if (name === SIGNING_FILE && (value as SigningFile).pending?.exposed.hub === true) throw new SigningDamaged();
    };
    expect(await h.signer.publishHeld(hash)).toMatchObject({ ok: false, reason: 'signing', published: true });
    expect(h.hub.posts).toEqual([]);
  });

  it('a sign-out or a close during the held sign\'s Touch ID keeps nothing', async () => {
    const out = await harness();
    out.during = () => out.signer.fence();
    expect(await out.signer.sign(heldEdit())).toMatchObject({ ok: false, reason: 'not-root' });

    const closed = await harness();
    let closing: Promise<void> | undefined;
    closed.during = () => void (closing = closed.signer.close());
    expect(await closed.signer.sign(heldEdit())).toMatchObject({ ok: false });
    await closing;

    for (const h of [out, closed]) {
      expect(h.prompts).toHaveLength(1);
      expect(h.disk()).toBeNull();
      expect(h.hub.posts).toEqual([]);
      expect(h.signer.pending()).toBeNull();
    }
  });

  it('a sign-out before publishHeld\'s turn changes nothing: the slot stays held', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    // A settle holds the signer's turn on a hub read; the publish waits behind it, and the sign-out lands meanwhile.
    let release!: () => void;
    const read = h.hub.chain.bind(h.hub);
    h.hub.chain = async (since) => {
      await new Promise<void>((resolve) => (release = resolve));
      return read(since);
    };
    const settling = h.signer.settle();
    await vi.waitFor(() => expect(release).toBeDefined());
    const publishing = h.signer.publishHeld(hash);
    h.signer.fence();
    release();
    await settling;
    expect(await publishing).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: HOLD });
  });

  it('a sign-out between publishHeld\'s write and its post posts nothing; the slot is an ordinary pending one for the next sign-in', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    h.gates.write = (name, value) => {
      const p = (value as SigningFile).pending;
      if (name !== SIGNING_FILE || p === null || p.unsent !== null) return;
      h.gates.write = null;
      h.signer.fence();
    };
    expect(await h.signer.publishHeld(hash)).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: null, exposed: { hub: false, machines: [] } });
    expect(h.signer.pending()).toMatchObject({ hash, unsent: null, exposed: false });

    // The next sign-in's settle posts it, and it settles as any slot.
    await h.signer.settle();
    expect(h.hub.posts).toHaveLength(1);
    expect(h.held.head().state.version).toBe(2);
    expect(h.disk()!.pending).toBeNull();
    expect(h.settled.map((s) => s.hash)).toEqual([hash]);
  });

  it('a close between publishHeld\'s write and its post posts nothing; the next start settles the slot', async () => {
    const h = await harness();
    const hash = await signHeld(h);
    let closing: Promise<void> | undefined;
    h.gates.write = (name, value) => {
      const p = (value as SigningFile).pending;
      if (name !== SIGNING_FILE || p === null || p.unsent !== null) return;
      h.gates.write = null;
      closing = h.signer.close();
    };
    expect(await h.signer.publishHeld(hash)).toMatchObject({ ok: false });
    await closing;
    expect(h.hub.posts).toEqual([]);
    expect(h.disk()!.pending).toMatchObject({ hash, unsent: null, exposed: { hub: false, machines: [] } });

    const next = await h.restart();
    await next.signer.settle();
    expect(next.hub.posts).toHaveLength(1);
    expect(next.disk()!.pending).toBeNull();
    expect(next.settled.map((s) => s.hash)).toEqual([hash]);
  });
});

describe('the signing file', () => {
  it('fails closed once written: missing or unreadable, every sign is refused `signing` until resetSigning', async () => {
    const h = await harness();
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 2 });
    expect(h.registration.signing).toBe(true);

    await rm(join(h.dir, 'org', SIGNING_FILE));
    const missing = await h.restart();
    expect(missing.store.get()).toBe('damaged');
    expect(missing.signer.maySign()).toBe(false);
    expect(await missing.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'signing', kept: false });
    expect(missing.prompts).toHaveLength(1);

    writeFileSync(join(h.dir, 'org', SIGNING_FILE), '{"version": 1, "pending": "half a wri', { mode: 0o600 });
    const unreadable = await h.restart();
    expect(unreadable.store.get()).toBe('damaged');
    expect(await unreadable.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'signing', kept: false });

    await unreadable.signer.resetSigning(true);
    expect(unreadable.store.get()).toEqual({ version: 1, pending: null, deliveries: [], abandoned: [], lastAsked: null, lastNotified: null });
    expect(unreadable.signer.maySign()).toBe(true);
    expect(await unreadable.signer.sign(noChangeEdit())).toEqual({ ok: true, version: 3 });
  });

  it('keeps a weekly date written while a pending state is being written: one store, nothing lost', async () => {
    const h = await harness({ hub: false });
    let dated: Promise<void> | null = null;
    h.during = () => {
      dated = h.store.update((file) => ((file.lastAsked = iso(NOW)), { next: file, value: undefined }));
    };
    expect(await h.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'hub' });
    await dated;
    const file = (await h.restart()).store.get() as SigningFile;
    expect(file.lastAsked).toBe(iso(NOW));
    expect(file.pending?.signed.state.version).toBe(2);
  });

  it('keeps an acknowledgement written while a new pending state is being written: one store, nothing lost', async () => {
    const h = await harness();
    expect(await h.signer.sign(await removeDevice('old'))).toEqual({ ok: true, version: 2 });
    const first = h.disk()!.deliveries[0].hash;

    // Machine one acknowledges the first state just as the second is slotted.
    h.online = false;
    let acked: Promise<void> | null = null;
    h.deliveries = fakeDeliveries(() => {
      acked = h.store.update((file) => {
        const o = file.deliveries.find((x) => x.hash === first)!;
        o.owed = o.owed.filter((ref) => ref !== 'm-one');
        return { next: file, value: undefined };
      });
    });
    expect(await h.signer.sign(await removeDevice('older'))).toMatchObject({ ok: false, reason: 'hub' });
    await acked;
    const file = (await h.restart()).store.get() as SigningFile;
    expect(file.deliveries.map((o) => [o.hash === first, o.owed])).toEqual([
      [true, ['m-two']],
      [false, ['m-one', 'm-two']],
    ]);
    expect(file.pending?.signed.state.version).toBe(3);
  });
});

// Add machine over SSH (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, A34): a
// refusal is proof that nothing was signed only when it came before the slot was written, and then it says so with
// `kept: false`; a refusal after the slot holds the proposal (the hub's) carries no such word.
describe('kept: false, on every refusal before the slot is written', () => {
  it('not a root, unmarked, the checks refusing, an edit no longer live, the person declining, a slot already pending, another sign in flight', async () => {
    const outsider = await harness({ appRoot: false });
    expect(await outsider.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'not-root', kept: false });
    const unmarked = await harness({ marked: false });
    expect(await unmarked.signer.sign(noChangeEdit())).toMatchObject({ ok: false, reason: 'unmarked', kept: false });
    const h = await harness();
    const emptied: Edit = { summary: 'empty the roots', lines: [], apply: (draft) => void (draft.root.keys = []) };
    expect(await h.signer.sign(emptied)).toMatchObject({ ok: false, reason: 'refused', kept: false });
    expect(await h.signer.sign({ ...noChangeEdit(), live: () => false })).toMatchObject({ ok: false, reason: 'stale', kept: false });
    h.answer = { ok: false, reason: 'cancelled' };
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'cancelled', kept: false });
    h.answer = { ok: true };
    let release!: () => void;
    h.during = () => new Promise<void>((resolve) => (release = resolve));
    const first = h.signer.sign(noChangeEdit());
    await vi.waitFor(() => expect(h.prompts).toHaveLength(2));
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'busy', kept: false });
    release();
    expect(await first).toEqual({ ok: true, version: 2 });
    expect(h.disk()?.pending ?? null).toBeNull();
  });

  it('a slot already pending refuses `pending` with kept: false, while the hub refusing the kept state says nothing of it', async () => {
    const h = await harness({ hub: false });
    const kept = await h.signer.sign(noChangeEdit());
    expect(kept).toMatchObject({ ok: false, reason: 'hub' });
    expect(kept).not.toHaveProperty('kept');
    expect(h.signer.pending()).toMatchObject({ version: 2 });
    expect(await h.signer.sign(noChangeEdit())).toEqual({ ok: false, reason: 'pending', kept: false });
  });

  it("a hub's not-head after the slot was written carries no kept", async () => {
    const h = await harness();
    h.hub.beforePost = () => void (h.hub.states.length === 1 && h.hub.states.push(theirs));
    const theirs = await adminSuccessor(h.genesis);
    const outcome = await h.signer.sign(noChangeEdit());
    expect(outcome).toEqual({ ok: false, reason: 'hub', detail: 'not-head' });
  });
});
