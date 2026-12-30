// The app's enrollment (P5 O8 M4b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "The enrollment"
// and Proves; Interfaces §R): the code this Mac makes for a machine, the polling of its posted key, each answer judged
// with `verifyEnrollmentMac` under the code's secret and the name, the candidate frozen at its first good answer, and
// the approval bound to the candidate the person compared, signed through the signer with its liveness guard read while
// Touch ID is open.
//
// Composed as pairing.test.ts composes the pairing: the held view is held.ts over real files in a temporary profile,
// the signer is signer.ts over signing-store.ts, the Touch ID step is step-up.ts's `createStateSigner` with an injected
// confirmation, and the hub is a small model that mints enrollments, keeps each one's posted key, and judges each post
// with `verifySuccessor`. The machine's side is `enrollmentMac` under the code's own secret. No test raises a prompt.
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

vi.mock('electron', () => ({ systemPreferences: { promptTouchID: () => Promise.reject(new Error('no system prompt in the suites')) } }));

import type { ClientId } from '@shared/ipc/client';
import { OrgEnrollingStatusSchema, type OrgEnrollingStatus, type SignResult } from '@shared/ipc/schema/org';
import { createStateSigner, type Confirmation, type StepUpPrompt } from '../device/step-up';
import { createEnrollment, ENROLL_TTL_S, REPLACED_KEY_S, type Enrollment, type EnrollmentContext, type EnrollmentDeps } from './enroll';
import { orgFiles, SIGNING_FILE, type OrgFiles, type SigningFile } from './files';
import { startHeldOrg, type HeldOrg } from './held';
import type { EnrollmentKey, HubAttempt, HubClient, HubResult, MintedEnrollment, Served } from './hub-client';
import { createOwnAttempts, type OwnAttempts } from './own-attempts';
import { heldOrgSession, type SignedIn } from './session';
import { createOrgSigner, type OrgSigner, type OrgSignerDeps, type SignOutcome } from './signer';
import { createSigningStore, waitingStateLists } from './signing-store';

const ORG = 'org-enroll';
const HUB = 'https://hub.example.test';
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
const newRef = () => base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

type DroppedEnrollment = Parameters<NonNullable<OrgSignerDeps['dropped']>>[0];
type TestDevice = { device: Device; channel: SigningKey; stepUp: SigningKey };
async function newDevice(id: string): Promise<TestDevice> {
  const channel = await generateSigningKey();
  const stepUp = await generateSigningKey();
  return { channel, stepUp, device: { id, class: 'native-mac', keyStorage: 'software', channelPub: channel.pub, stepUpPub: stepUp.pub } };
}

/** A machine's key as `mawsd enroll` posts it under the code: its MAC under the code's secret (or `k`, a wrong one). */
async function machineKey(code: string, id: string, input: { name: string; ref: string; pub: string; k?: Uint8Array }): Promise<EnrollmentKey> {
  const k = input.k ?? base64urlDecode(decodeEnrollmentCodeV2(code).k);
  return { machine: input.name, ref: input.ref, pub: input.pub, mac: await enrollmentMac(k, { name: input.name, machinePub: input.pub, ref: input.ref, tokenId: id }) };
}

/** The hub as the enrollment and the signer meet it: minted enrollments, each one's posted key, and the chain. */
class FakeHub implements HubClient {
  mints: Array<{ ttl_s: number; machine?: string; name?: string; attempt?: true }> = [];
  enrollments: MintedEnrollment[] = [];
  keys = new Map<string, EnrollmentKey>();
  reads: string[] = [];
  /** Answers the next key reads, one each, before the posted keys are served. */
  answers: Array<HubResult<EnrollmentKey>> = [];
  /** The next key read is held until the suite releases it. */
  /** What happens at the hub just before a signed state arrives. */
  arriving: (() => void) | null = null;
  hold: { armed: boolean; release: (() => void) | null } = { armed: false, release: null };
  mintAnswer: HubResult<MintedEnrollment> | null = null;
  posts: SignedOrgState[] = [];
  constructor(public states: SignedOrgState[]) {}

  /** RW11 H3: a hub that keeps attempts, as desk-hub's does (objects/attempts.ts); one that doesn't answers no mark. */
  keeps = false;
  kept = new Map<string, HubAttempt>();
  /** The next calls to end an attempt that get no answer. */
  deaf = 0;
  private marked(minted: MintedEnrollment, body: { name?: string; machine?: string; attempt?: true }): MintedEnrollment {
    if (!this.keeps || body.attempt !== true) return minted;
    const name = (body.name ?? body.machine) as string;
    this.kept.set(minted.id, { id: minted.id, name, replaces: body.machine !== undefined, by: OWNER, created: iso(Date.now()), ends: minted.expires, state: 'open' });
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
    Object.assign(held, { state: 'ended', ended: 'member', ender: BEA });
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
    if (this.mintAnswer !== null) return this.mintAnswer;
    const minted = { id: hex(16), expires: iso(Date.now() + body.ttl_s * 1000), token: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))), attempt: false };
    this.enrollments.push(minted);
    return { ok: true, value: this.marked(minted, body) };
  }

  async enrollmentKey(id: string): Promise<HubResult<EnrollmentKey>> {
    this.reads.push(id);
    if (this.hold.armed) {
      this.hold.armed = false;
      await new Promise<void>((release) => (this.hold.release = release));
    }
    const answer = this.answers.shift();
    if (answer !== undefined) return answer;
    const key = this.keys.get(id);
    return key === undefined ? { ok: false, kind: 'status', status: 404, error: 'no-key' } : { ok: true, value: structuredClone(key) };
  }

  async postState(signed: SignedOrgState): Promise<HubResult<{ version: number }>> {
    this.posts.push(signed);
    this.arriving?.();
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

const OWNER = hex(16);
const BEA = hex(16);
const MINI = newRef();
const GONE = newRef();

const profiles: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(profiles.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5 }))); // a cancelled run writes its end after `cancel` returns
});

type Harness = {
  hub: FakeHub;
  held: HeldOrg;
  signer: OrgSigner;
  /** RW11 H3: this Mac's record of the attempts it began, and what the signer dropped because its attempt had ended. */
  own: OwnAttempts;
  dropped: DroppedEnrollment[];
  enrollment: Enrollment;
  miniKey: SigningKey;
  /** Every status the enrollment announced, as JSON: none may carry the code, its token or its secret. */
  statuses: string[];
  prompts: StepUpPrompt[];
  answer: Confirmation;
  during: (() => Promise<void> | void) | null;
  online: boolean;
  maySign: boolean;
  self: EnrollmentContext['self'];
  signedIn: boolean;
  busy: boolean;
  disk(): SigningFile | null;
  files: OrgFiles;
  /** What `h.enrollment` was made of, for a test that makes it again: another clock, or the app opened again. */
  deps: EnrollmentDeps;
};

// The org: OWNER, an admin, with the admin's device and this app's (both roots); BEA, a member. `mini` is OWNER's
// machine; the name `gone` stays bound to GONE's ref, a machine dropped before; `dc-` is a delegation's prefix.
async function harness(timing: { ENROLL_POLL_MS?: number } = {}): Promise<Harness> {
  const admin = await newDevice('dev-admin');
  const app = await newDevice('dev-app');
  const bea = await newDevice('dev-bea');
  const recovery = await generateSigningKey();
  const miniKey = await generateSigningKey();
  const delegation = await generateSigningKey();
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
    machines: [{ name: 'mini', ref: MINI, pub: miniKey.pub, owners: [OWNER] }],
    machineNames: [{ name: 'mini', ref: MINI }],
    retired: [],
    revoked: [],
    delegations: [{ id: hex(16), pub: delegation.pub, prefix: 'dc-', expires: iso(Date.now() + 30 * DAY), maxUses: 10, offlineRevokeS: 0, owners: 'org' }],
    projects: [],
  };
  const g = await signOrgState(state, [admin.stepUp]);
  // `gone` enrolled at version 2, dropped (its key retired) at 3: its name stays bound to GONE
  const goneKey = await generateSigningKey();
  const successor = async (parent: SignedOrgState, edit: (s: OrgState) => void | Promise<void>) => {
    const next = structuredClone(parent.state);
    next.version += 1;
    next.prev = await stateHash(parent.state);
    await edit(next);
    return signOrgState(next, [admin.stepUp]);
  };
  const v2 = await successor(g, (s) => {
    s.machines.push({ name: 'gone', ref: GONE, pub: goneKey.pub, owners: [OWNER] });
    s.machineNames.push({ name: 'gone', ref: GONE });
  });
  const v3 = await successor(v2, async (s) => {
    s.machines = s.machines.filter((m) => m.ref !== GONE);
    s.retired.push({ keyId: await keyId(goneKey.pub), pub: goneKey.pub, notAfter: s.issued, holder: { machine: GONE } });
  });
  const dir = await mkdtemp(join(tmpdir(), 'maws-enroll-'));
  profiles.push(dir);
  const files = orgFiles({ userData: dir, log: () => {} });
  expect(await files.ensure()).toEqual({ ok: true });
  const started = await startHeldOrg({ files, anchor: null, saveAnchor: async () => {}, pins: { roots: state.root.keys, recoveryPub: recovery.pub }, first: { chain: [g, v2, v3], transitions: [], certificates: NO_CERTIFICATES }, log: () => {} });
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
  const hub = new FakeHub([g, v2, v3]);
  const h = {
    hub,
    held,
    files,
    miniKey,
    statuses: [] as string[],
    prompts: [] as StepUpPrompt[],
    answer: { ok: true } as Confirmation,
    during: null as Harness['during'],
    online: true,
    maySign: true,
    self: { member: OWNER, device: app.device.id },
    signedIn: true,
    busy: false,
    disk: () => {
      try {
        return JSON.parse(readFileSync(join(dir, 'org', SIGNING_FILE), 'utf8')) as SigningFile;
      } catch {
        return null;
      }
    },
  } as Harness;
  const stateSigner = await createStateSigner({
    key: app.stepUp,
    confirm: async (prompt) => {
      h.prompts.push(prompt);
      await h.during?.();
      return h.answer;
    },
  });
  h.own = createOwnAttempts({ files, log: () => {} });
  h.dropped = [];
  h.signer = createOrgSigner({
    session,
    held: () => held,
    signer: () => stateSigner,
    marked: () => true,
    hub: () => (h.online ? hub : null),
    store,
    deliveries: { obligation: () => null, send: async () => {} },
    attempt: (pub) => h.own.byKey(pub) !== null,
    dropped: (e) => void h.dropped.push(e),
    log: () => {},
  });
  const result = (outcome: SignOutcome): SignResult => {
    if (outcome.ok) return outcome;
    const detail = outcome.reason === 'refused' ? outcome.findings.map((f) => f.detail).join('; ') : outcome.detail;
    return { ok: false, reason: outcome.reason, ...(detail === undefined ? {} : { detail }), ...(outcome.kept === false ? { kept: false as const } : {}) };
  };
  h.deps = {
    context: () => (h.signedIn ? { hub: HUB, self: h.self, head: held.head(), certificates: held.certificates(), maySign: h.maySign && h.signer.maySign(), client: h.online ? hub : null } : null),
    busy: () => h.busy,
    own: h.own,
    waits: (pub) => waitingStateLists(store, pub),
    sign: async (edit) => result(await h.signer.sign(edit)),
    changed: () => void h.statuses.push(JSON.stringify(h.enrollment.status())),
    timing: { ENROLL_POLL_MS: 10, ...timing },
    log: () => {},
  };
  h.enrollment = createEnrollment(h.deps);
  return h;
}

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An enrollment started, its code, token and secret checked against every status announced from then on. */
// The windows that ask: the one whose sheet starts each enrollment here, and another.
const WINDOW = 'window-a' as ClientId;
const OTHER = 'window-b' as ClientId;

async function started(h: Harness, name: string, replace?: string) {
  // `same`: a name whose machine is gone is asked about first (RW11 H3), which each test that means another says itself.
  const answer = await h.enrollment.start({ name, ...(replace === undefined ? { same: true as const } : { replace }) }, WINDOW, 'sheet');
  if (!answer.ok) throw new Error(`refused: ${JSON.stringify(answer)}`);
  const code = decodeEnrollmentCodeV2(answer.code);
  const id = h.hub.enrollments.at(-1)!.id;
  const clean = () => {
    for (const text of [...h.statuses, JSON.stringify(h.enrollment.status())]) {
      expect(text).not.toContain(answer.code);
      expect(text).not.toContain(code.k);
      expect(text).not.toContain(code.token);
      // Each is what `org.changed` carries as the status's `enrolling`.
      OrgEnrollingStatusSchema.parse(JSON.parse(text));
    }
  };
  /** The machine posts its key under this enrollment. */
  const post = async (input: { name?: string; ref?: string; pub?: string; k?: Uint8Array } = {}) => {
    const key = await machineKey(answer.code, id, { name: input.name ?? name, ref: input.ref ?? newRef(), pub: input.pub ?? (await generateSigningKey()).pub, ...(input.k === undefined ? {} : { k: input.k }) });
    h.hub.keys.set(id, key);
    return key;
  };
  return { ...answer, code, text: answer.code, id, clean, post };
}

const status = (h: Harness): NonNullable<OrgEnrollingStatus> => {
  const s = h.enrollment.status();
  if (s === null) throw new Error('no enrollment');
  return s;
};

describe('starting an enrollment', () => {
  it("mints a token for an hour and makes a code that decodes with this head's roots, its recovery key, the name and 32 random bytes, shown once and never in a status", async () => {
    const h = await harness();
    const enroll = await started(h, 'box');
    const head = h.held.head().state;
    expect(h.hub.mints).toEqual([{ ttl_s: ENROLL_TTL_S, attempt: true, name: 'box' }]);
    expect(ENROLL_TTL_S).toBe(3600);
    expect(enroll.code).toEqual({ hub: HUB, token: h.hub.enrollments[0].token, roots: head.root.keys, recoveryPub: head.root.recoveryPub, k: enroll.code.k, machine: 'box' });
    expect(base64urlDecode(enroll.code.k)).toHaveLength(32);
    expect(enroll.expires).toBe(h.hub.enrollments[0].expires);
    expect(status(h)).toEqual({ generation: 1, name: 'box', replace: null, expires: enroll.expires, candidate: null, problem: null, owner: 'sheet', beside: false, ended: null, ender: null, holder: null });
    await pause(30);
    enroll.clean();
    h.enrollment.cancel();
    expect(h.enrollment.status()).toBeNull();
  });

  it("a re-enrollment names the machine it replaces: the mint's `machine` is its name, the code's too", async () => {
    const h = await harness();
    const enroll = await started(h, 'mini', MINI);
    expect(h.hub.mints).toEqual([{ ttl_s: 3600, attempt: true, machine: 'mini' }]);
    expect(enroll.code.machine).toBe('mini');
    expect(status(h)).toMatchObject({ name: 'mini', replace: MINI });
    h.enrollment.cancel();
  });

  it("refuses before any mint: a non-admin, a Mac that can't sign, a name out of grammar, listed, or under a prefix, a re-enrollment of no machine, while one runs, while another attempt runs, and with no hub", async () => {
    const h = await harness();
    h.self = { member: BEA, device: 'dev-bea' };
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-admin' });
    h.self = { member: OWNER, device: 'dev-app' };
    h.maySign = false;
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toEqual({ ok: false, reason: 'not-root', detail: "This Mac can't sign: enroll from an admin's Mac that does" });
    h.maySign = true;
    expect(await h.enrollment.start({ name: 'hub' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'shape' });
    expect(await h.enrollment.start({ name: 'a/b' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'shape' });
    expect(await h.enrollment.start({ name: 'Mini' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'machine-name-taken' });
    expect(await h.enrollment.start({ name: 'DC-vm9' }, WINDOW, 'sheet')).toEqual({ ok: false, reason: 'prefix-names-machine', detail: 'DC-vm9 falls under the delegation prefix dc-' }); // the sheet's line says the rest (U11a board 540)
    expect(await h.enrollment.start({ name: 'box', replace: newRef() }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'no-machine' });
    expect(await h.enrollment.start({ name: 'other', replace: MINI }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'shape' });
    h.busy = true;
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'busy' });
    h.busy = false;
    h.online = false;
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toEqual({ ok: false, reason: 'hub', detail: 'the hub sign-in has ended' }); // the sheet's line says to sign in again
    h.signedIn = false;
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-root' });
    expect(h.hub.mints).toEqual([]);
    h.signedIn = true;
    h.online = true;
    await started(h, 'box');
    expect(await h.enrollment.start({ name: 'box2' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'busy' });
    expect(h.hub.mints).toHaveLength(1);
    h.enrollment.cancel();
    // a start after the last one ended is a new generation
    await started(h, 'box');
    expect(status(h).generation).toBe(2);
    h.enrollment.cancel();
  });

  it("a window's cancel names the run it owns: a stale generation cancels nothing and says why, the current one cancels; null names only that window's own start or the run it made", async () => {
    const h = await harness();
    await started(h, 'box');
    expect(h.enrollment.cancelRun({ generation: 2 }, WINDOW, 'sheet')).toEqual({ ok: false, reason: 'not-current', detail: 'enrollment 2 is not the one running (1 is): nothing was cancelled' });
    expect(h.enrollment.cancelRun({ generation: null }, OTHER, 'sheet')).toEqual({ ok: false, reason: 'not-current', detail: 'no start of this window’s is under way: nothing was cancelled' });
    expect(status(h).generation).toBe(1);
    expect(h.enrollment.cancelRun({ generation: 1 }, OTHER, 'sheet')).toEqual({ ok: true }); // a numbered cancel names its run exactly, whoever sends it
    expect(h.enrollment.status()).toBeNull();
    expect(h.enrollment.cancelRun({ generation: 1 }, WINDOW, 'sheet')).toEqual({ ok: false, reason: 'not-current', detail: 'enrollment 1 is not the one running (none is): nothing was cancelled' });

    // a start being minted: its window's null cancels it, and it never starts; a generation never cancels a mint
    h.hub.mintAnswer = null;
    const pending = h.enrollment.start({ name: 'box' }, WINDOW, 'sheet');
    expect(h.enrollment.cancelRun({ generation: 1 }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-current' });
    expect(h.enrollment.cancelRun({ generation: null }, WINDOW, 'sheet')).toEqual({ ok: true });
    expect(await pending).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(h.enrollment.status()).toBeNull();
    expect(h.enrollment.running()).toBe(false);
  });

  // The re-review's cancel-ownership probes (fix wave 3): a null cancel is its sender's own, never the slot's.
  it("a window refused busy cancels nothing with its null: the other window's mint goes on", async () => {
    const h = await harness();
    const first = h.enrollment.start({ name: 'box' }, WINDOW, 'sheet');
    const second = h.enrollment.start({ name: 'box2' }, OTHER, 'sheet'); // refused at once: the first's mint holds the slot
    // its window closes before that answer shows, while the first's token is still being minted
    expect(h.enrollment.cancelRun({ generation: null }, OTHER, 'sheet')).toMatchObject({ ok: false, reason: 'not-current' });
    expect(await second).toMatchObject({ ok: false, reason: 'busy' });
    expect(await first).toMatchObject({ ok: true });
    expect(status(h)).toMatchObject({ generation: 1, name: 'box' });
    h.enrollment.cancel();
  });

  it("a window's null after its run was published cancels that run, while it is still the current one", async () => {
    const h = await harness();
    await started(h, 'box'); // main has answered and published generation 1; the sheet hasn't shown it yet
    expect(h.enrollment.cancelRun({ generation: null }, WINDOW, 'sheet')).toEqual({ ok: true });
    expect(h.enrollment.status()).toBeNull();
    expect(h.enrollment.running()).toBe(false);
    // once another run is the current one, the first window's null reaches nothing
    expect((await h.enrollment.start({ name: 'box' }, OTHER, 'sheet')).ok).toBe(true);
    expect(h.enrollment.cancelRun({ generation: null }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-current' });
    expect(status(h).generation).toBe(2);
    h.enrollment.cancel();
  });
});

describe('the polling', () => {
  it('the open code sheet shows a posted key promptly, before the normal five-second watch', async () => {
    const h = await harness({ ENROLL_POLL_MS: 5_000 });
    h.hub.keeps = true;
    const enrollment = await started(h, 'box');
    const key = await enrollment.post();
    await until(() => status(h).candidate?.ref === key.ref, 'the comparison for the code just entered', 2_000);
  });

  it("`404 no-key` keeps polling; a key whose MAC isn't under the code's secret, or posted under another name, is not this enrollment's; the first good one is frozen with its key id", async () => {
    const h = await harness();
    const enroll = await started(h, 'box');
    await until(() => h.hub.reads.length >= 2, 'two reads of no key');
    expect(status(h)).toMatchObject({ candidate: null, problem: null });
    await enroll.post({ k: crypto.getRandomValues(new Uint8Array(32)) });
    const reads = h.hub.reads.length;
    await until(() => h.hub.reads.length >= reads + 2, 'two reads of a wrong MAC');
    await enroll.post({ name: 'other' });
    const more = h.hub.reads.length;
    await until(() => h.hub.reads.length >= more + 2, 'two reads of another name');
    expect(status(h)).toMatchObject({ candidate: null, problem: null });

    const key = await enroll.post({ name: 'BOX' });
    await until(() => status(h).candidate !== null, 'the candidate');
    const candidate = status(h).candidate!;
    expect(candidate).toMatchObject({ name: 'BOX', ref: key.ref, keyId: await keyId(key.pub) });
    expect(candidate.digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(status(h).problem).toBeNull();
    expect(new Set(h.hub.reads)).toEqual(new Set([enroll.id]));
    enroll.clean();
    h.enrollment.cancel();
  });

  it('another key posted after the candidate was frozen ends it `key-changed`, and the approval reads `stale`', async () => {
    const h = await harness();
    const enroll = await started(h, 'box');
    const key = await enroll.post();
    await until(() => status(h).candidate !== null, 'the candidate');
    const shown = status(h);
    // the same ref and a valid MAC, another key: the machine (or one that learned the code) posted again
    await enroll.post({ ref: key.ref });
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h)).toMatchObject({ problem: 'key-changed', candidate: shown.candidate });
    expect(await h.enrollment.approve({ generation: shown.generation, digest: shown.candidate!.digest }, 'sheet')).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.prompts).toEqual([]);
    expect(h.hub.posts).toEqual([]);
  });

  it('`503 hub-updating` and no answer keep polling; `403 not-yours` and `404 unknown-enrollment` end it', async () => {
    const h = await harness();
    await started(h, 'box');
    h.hub.answers.push({ ok: false, kind: 'status', status: 503, error: 'hub-updating' }, { ok: false, kind: 'unreachable', detail: 'down' });
    await until(() => h.hub.reads.length >= 3, 'polling past both');
    expect(status(h).problem).toBeNull();
    h.hub.answers.push({ ok: false, kind: 'status', status: 403, error: 'not-yours' });
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h).problem).toBe('not-yours');
    const reads = h.hub.reads.length;
    await pause(40);
    expect(h.hub.reads.length, 'no read after the end').toBe(reads);
    h.enrollment.cancel();

    await started(h, 'box');
    h.hub.answers.push({ ok: false, kind: 'status', status: 404, error: 'unknown-enrollment' });
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h)).toMatchObject({ generation: 2, problem: 'unknown-enrollment' });
  });

  it("a name the state binds to another ref ends it at the candidate (`machine-names`); a name bound to the key's own ref is enrolled again", async () => {
    const h = await harness();
    const wrong = await started(h, 'gone');
    await wrong.post();
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h)).toMatchObject({ problem: 'machine-names', candidate: null });
    h.enrollment.cancel();

    const right = await started(h, 'gone');
    await right.post({ ref: GONE });
    await until(() => status(h).candidate !== null, 'the candidate');
    expect(await h.enrollment.approve({ generation: status(h).generation, digest: status(h).candidate!.digest }, 'sheet')).toEqual({ ok: true, version: 4 });
    expect(h.held.head().state.machineNames.filter((n) => n.name === 'gone')).toEqual([{ name: 'gone', ref: GONE }]);
  });

  it('expiry ends it, and its approval reads `stale`', async () => {
    const h = await harness();
    const now = { at: Date.now() };
    h.enrollment = createEnrollment({ ...h.deps, sign: async () => ({ ok: true, version: 99 }), now: () => now.at });
    const enroll = await started(h, 'box');
    await enroll.post();
    await until(() => status(h).candidate !== null, 'the candidate');
    now.at = Date.parse(enroll.expires);
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h).problem).toBe('expired');
    expect(await h.enrollment.approve({ generation: 1, digest: status(h).candidate!.digest }, 'sheet')).toMatchObject({ ok: false, reason: 'stale' });
    // a start after it, its token being minted: the ended run's window clears that run alone, never the new start
    const next = h.enrollment.start({ name: 'box' }, WINDOW, 'sheet');
    expect(h.enrollment.cancelRun({ generation: 1 }, WINDOW, 'sheet')).toEqual({ ok: true });
    expect(await next).toMatchObject({ ok: true });
    expect(status(h)).toMatchObject({ generation: 2, problem: null });
  });

  it('close cancels it and resolves once the poll in flight has ended', async () => {
    const h = await harness();
    const enroll = await started(h, 'box');
    h.hub.hold.armed = true;
    await enroll.post();
    await until(() => h.hub.hold.release !== null, 'the held read');
    let closed = false;
    const closing = h.enrollment.close().then(() => (closed = true));
    await pause(20);
    expect(closed, 'the read is still out').toBe(false);
    expect(h.enrollment.status()).toBeNull();
    h.hub.hold.release!();
    await closing;
    expect(h.enrollment.status()).toBeNull();
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'busy' });
  });
});

describe('approving', () => {
  it('a new machine: listed under the enrolling member, its name bound to its ref, signed once, accepted, held; the enrollment done', async () => {
    const h = await harness();
    const enroll = await started(h, 'box');
    const key = await enroll.post();
    await until(() => status(h).candidate !== null, 'the candidate');
    const { generation, candidate } = status(h);
    expect(await h.enrollment.approve({ generation, digest: candidate!.digest }, 'sheet')).toEqual({ ok: true, version: 4 });
    expect(h.prompts).toHaveLength(1);
    const head = h.held.head().state;
    expect(head.machines.find((m) => m.name === 'box')).toEqual({ name: 'box', ref: key.ref, pub: key.pub, owners: [OWNER] });
    expect(head.machineNames).toContainEqual({ name: 'box', ref: key.ref });
    expect(h.hub.posts).toHaveLength(1);
    expect(h.enrollment.status()).toBeNull();
    enroll.clean();
  });

  it("a re-enrollment: the machine's new key under its ref, the old one retired, its owners kept", async () => {
    const h = await harness();
    const enroll = await started(h, 'mini', MINI);
    const key = await enroll.post({ ref: MINI });
    await until(() => status(h).candidate !== null, 'the candidate');
    const { generation, candidate } = status(h);
    expect(await h.enrollment.approve({ generation, digest: candidate!.digest }, 'sheet')).toEqual({ ok: true, version: 4 });
    const head = h.held.head().state;
    expect(head.machines).toEqual([{ name: 'mini', ref: MINI, pub: key.pub, owners: [OWNER] }]);
    expect(head.retired.filter((r) => 'machine' in r.holder && r.holder.machine === MINI)).toEqual([{ keyId: await keyId(h.miniKey.pub), pub: h.miniKey.pub, notAfter: head.issued, holder: { machine: MINI } }]);
  });

  it('naming an old generation or another digest reads `stale`', async () => {
    const h = await harness();
    const first = await started(h, 'box');
    await first.post();
    await until(() => status(h).candidate !== null, 'the candidate');
    const old = status(h);
    expect(await h.enrollment.approve({ generation: old.generation, digest: 'A'.repeat(43) }, 'sheet')).toMatchObject({ ok: false, reason: 'stale' });
    h.enrollment.cancel();
    const second = await started(h, 'box');
    await second.post();
    await until(() => status(h).candidate !== null, 'the second candidate');
    expect(await h.enrollment.approve({ generation: old.generation, digest: status(h).candidate!.digest }, 'sheet')).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.prompts).toEqual([]);
    expect(h.hub.posts).toEqual([]);
  });

  it('reads the key again at approval, and refuses one changed since it was shown', async () => {
    const h = await harness({ ENROLL_POLL_MS: 300 });
    const enroll = await started(h, 'box');
    const key = await enroll.post();
    await until(() => status(h).candidate !== null, 'the candidate', 5_000);
    const { generation, candidate } = status(h);
    const reads = h.hub.reads.length;
    await enroll.post({ ref: key.ref });
    expect(await h.enrollment.approve({ generation, digest: candidate!.digest }, 'sheet')).toMatchObject({ ok: false, reason: 'stale' });
    expect(h.hub.reads.length).toBe(reads + 1);
    expect(status(h).problem).toBe('key-changed');
    expect(h.prompts).toEqual([]);
  });

  for (const ending of ['a cancel', 'an expiry'] as const) {
    it(`${ending} while the confirmation is held open, then answered yes: no state signature, no slot, no post`, async () => {
      const h = await harness();
      const now = { at: Date.now() };
      h.enrollment = createEnrollment({ ...h.deps, now: () => now.at });
      const enroll = await started(h, 'box');
      await enroll.post();
      await until(() => status(h).candidate !== null, 'the candidate');
      const { generation, candidate } = status(h);
      const sign = vi.spyOn(crypto.subtle, 'sign');
      let signsAtYes = -1;
      h.during = () => {
        if (ending === 'a cancel') h.enrollment.cancel();
        else now.at = Date.parse(enroll.expires);
        signsAtYes = sign.mock.calls.length;
      };
      const result = await h.enrollment.approve({ generation, digest: candidate!.digest }, 'sheet');
      expect(result).toMatchObject({ ok: false, reason: 'cancelled' });
      expect(h.prompts).toHaveLength(1);
      expect(signsAtYes).toBeGreaterThanOrEqual(0);
      expect(sign.mock.calls.length).toBe(signsAtYes);
      expect(h.disk()?.pending ?? null).toBeNull();
      expect(h.hub.posts).toEqual([]);
      expect(h.held.head().state.version).toBe(3);
    });
  }
});

// Add machine over SSH (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, A36 and §11):
// an enrollment carries its owner, and main enforces it.
describe('the owner of an enrollment (A36)', () => {
  /** An enrollment `owner` started, its key posted and frozen. */
  async function candidateOf(h: Harness, owner: 'sheet' | 'ssh', asker: ClientId = WINDOW) {
    const answer = await h.enrollment.start({ name: 'box' }, asker, owner);
    if (!answer.ok) throw new Error(`refused: ${JSON.stringify(answer)}`);
    const id = h.hub.enrollments.at(-1)!.id;
    h.hub.keys.set(id, await machineKey(answer.code, id, { name: 'box', ref: newRef(), pub: (await generateSigningKey()).pub }));
    await until(() => status(h).candidate !== null, 'the candidate');
    return { generation: answer.generation, digest: status(h).candidate!.digest };
  }

  it("an SSH run's enrollment is neither approved nor cancelled by the sheet's commands: nothing is signed or cancelled", async () => {
    const h = await harness();
    const shown = await candidateOf(h, 'ssh');
    h.enrollment.matched(shown.generation, shown.digest);
    expect(await h.enrollment.approve(shown, 'sheet')).toMatchObject({ ok: false, reason: 'stale', kept: false });
    expect(h.enrollment.cancelRun({ generation: shown.generation }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-current' });
    expect(h.enrollment.cancelRun({ generation: null }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'not-current' });
    expect(h.prompts).toEqual([]);
    expect(status(h)).toMatchObject({ generation: shown.generation, owner: 'ssh', candidate: { digest: shown.digest } });
    expect(h.enrollment.cancelRun({ generation: shown.generation }, WINDOW, 'ssh')).toEqual({ ok: true });
    expect(h.enrollment.status()).toBeNull();
  });

  it("an SSH run's approval is refused until it recorded the match for that very candidate", async () => {
    const h = await harness();
    const shown = await candidateOf(h, 'ssh');
    expect(await h.enrollment.approve(shown, 'ssh')).toMatchObject({ ok: false, reason: 'stale', kept: false });
    h.enrollment.matched(shown.generation, 'A'.repeat(43));
    h.enrollment.matched(shown.generation + 1, shown.digest);
    expect(await h.enrollment.approve(shown, 'ssh')).toMatchObject({ ok: false, reason: 'stale', kept: false });
    expect(h.prompts).toEqual([]);
    h.enrollment.matched(shown.generation, shown.digest);
    expect(await h.enrollment.approve(shown, 'ssh')).toEqual({ ok: true, version: 4 });
    expect(h.prompts).toHaveLength(1);
  });
});

// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The app"): beside a hub that keeps attempts.
describe('an enrollment as an attempt (RW11 H3)', () => {
  const keeping = async (timing?: { ENROLL_POLL_MS?: number }) => {
    const h = await harness(timing);
    h.hub.keeps = true;
    return h;
  };
  const candidate = async (h: Harness, enroll: { post(input?: { ref?: string }): Promise<EnrollmentKey> }, ref?: string) => {
    const key = await enroll.post(ref === undefined ? {} : { ref });
    await until(() => status(h).candidate !== null, 'the candidate');
    return { key, shown: { generation: status(h).generation, digest: status(h).candidate!.digest } };
  };
  const ended = (h: Harness, id: string) => until(() => h.hub.kept.get(id)?.state === 'ended', 'the attempt’s end at the hub');

  it('its id is on disk before its code is shown; closing the sheet ends it at the hub, and forgets it', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    expect(status(h).beside).toBe(true);
    expect(await h.files.read('attempts.json')).toMatchObject({ attempts: [{ id: enroll.id, hub: HUB, name: 'box' }] });
    expect(JSON.stringify(await h.files.read('attempts.json'))).not.toContain(enroll.code.token);
    h.enrollment.cancel();
    await ended(h, enroll.id);
    await until(async () => (await h.own.all()).length === 0, 'its forgetting');
  });

  it('ended while the hub could not be reached: kept, and ended at the next sign-in by the app opened again', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    h.hub.deaf = 1;
    h.enrollment.cancel();
    await until(() => h.hub.deaf === 0, 'the unanswered end');
    await pause(10);
    expect(h.hub.kept.get(enroll.id)?.state).toBe('open');
    const own = createOwnAttempts({ files: h.files, log: () => {} });
    const opened = createEnrollment({ ...h.deps, own });
    await opened.sweep();
    expect(h.hub.kept.get(enroll.id)?.state).toBe('ended');
    expect(await own.all()).toEqual([]);
  });

  it('the sweep leaves the one that runs, and one whose signed state waits', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    await h.enrollment.sweep();
    expect(h.hub.kept.get(enroll.id)?.state).toBe('open');
    const { key } = await candidate(h, enroll);
    const own = createOwnAttempts({ files: h.files, log: () => {} });
    await createEnrollment({ ...h.deps, own, waits: async (pub) => pub === key.pub }).sweep();
    expect(h.hub.kept.get(enroll.id)?.state).toBe('posted');
    h.enrollment.cancel();
  });

  it('a name whose machine is gone is asked about before any code: another computer gets a free name, the same one goes on', async () => {
    const h = await keeping();
    expect(await h.enrollment.start({ name: 'gone' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'name-bound', suggest: 'gone-2' });
    expect(h.enrollment.checkName({ name: 'gone', ref: newRef() })).toMatchObject({ reason: 'name-bound' });
    expect(h.enrollment.checkName({ name: 'gone', ref: GONE })).toBeNull();
    expect(h.hub.mints).toEqual([]);
    expect(await h.enrollment.start({ name: 'gone', same: true }, WINDOW, 'sheet')).toMatchObject({ ok: true });
    h.enrollment.cancel();
  });

  it('a name another enrollment holds: whose and since when, ended by hand, and the start then goes through', async () => {
    const h = await keeping();
    const other: HubAttempt = { id: 'f'.repeat(32), name: 'box', replaces: false, by: BEA, created: iso(Date.now() - 60_000), ends: iso(Date.now() + DAY), state: 'posted' };
    h.hub.kept.set(other.id, other);
    h.hub.mintAnswer = { ok: false, kind: 'status', status: 409, error: 'attempt-open' };
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({
      ok: false,
      reason: 'attempt-open',
      underWay: { id: other.id, by: 'bea@example.com', since: other.created, mine: false },
    });
    expect(await h.enrollment.endAttempt(other.id)).toEqual({ ok: true, state: 'ended' });
    h.hub.mintAnswer = null;
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: true });
    h.enrollment.cancel();
  });

  it('its time is the attempt’s once the key is posted, and somebody else’s end shows as one', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    await candidate(h, enroll);
    expect(Date.parse(status(h).expires)).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    Object.assign(h.hub.kept.get(enroll.id)!, { state: 'ended', ended: 'machine' });
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h)).toMatchObject({ problem: 'ended', ended: 'machine', ender: null });
    h.enrollment.cancel();
    const second = await started(h, 'box');
    await h.hub.endAttempt(second.id);
    await until(() => status(h).problem !== null, 'the end by Bea');
    expect(status(h)).toMatchObject({ problem: 'ended', ended: 'member', ender: { name: 'Bea', you: false } });
  });

  it('a machine refused for its identity or its name says so while the code is shown', async () => {
    const h = await keeping();
    for (const [code, holder] of [['ref-taken', 'mini'], ['name-retired', undefined]] as const) {
      const enroll = await started(h, 'box');
      Object.assign(h.hub.kept.get(enroll.id)!, { problem: { code, ...(holder === undefined ? {} : { holder }) } });
      await until(() => status(h).problem !== null, 'the refusal');
      expect(status(h)).toMatchObject({ problem: code, holder: holder ?? null, candidate: null });
      h.enrollment.cancel();
    }
  });

  it('a new key for a listed machine: the old one counts for 25 hours after the signing, since the machine works on until it hears', async () => {
    const h = await keeping();
    const enroll = await started(h, 'mini', MINI);
    const { shown } = await candidate(h, enroll, MINI);
    expect(await h.enrollment.approve(shown, 'sheet')).toEqual({ ok: true, version: 4 });
    const head = h.held.head().state;
    const retired = head.retired.find((r) => r.pub === h.miniKey.pub)!;
    expect(Date.parse(retired.notAfter) - Date.parse(head.issued)).toBe(REPLACED_KEY_S * 1000);
    expect(h.hub.kept.get(enroll.id)?.state).toBe('listed');
    await until(async () => (await h.own.all()).length === 0, 'its forgetting');
  });

  it('listed as the poll sees it before the approval has its answer: forgotten all the same', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const { shown } = await candidate(h, enroll);
    const { sign, waits } = h.deps;
    let signing = true;
    h.deps.waits = async (pub) => signing || waits(pub);
    h.deps.sign = async (edit) => {
      const answer = await sign(edit);
      await until(() => h.enrollment.status() === null, 'the poll’s end of it');
      await pause(20); // its forgetting, held off by the state that waits
      signing = false;
      return answer;
    };
    expect(await h.enrollment.approve(shown, 'sheet')).toMatchObject({ ok: true });
    await until(async () => (await h.own.all()).length === 0, 'its forgetting');
  });

  // The race main asked to be proven: the day ends at the hub between the signature and its arrival (a slow connection).
  it('ended at the hub between the signature and its arrival: the hub decides, nothing is left waiting here, and the sheet says it ended', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const { key, shown } = await candidate(h, enroll);
    h.hub.arriving = () => void Object.assign(h.hub.kept.get(enroll.id)!, { state: 'ended', ended: 'time' });
    expect(await h.enrollment.approve(shown, 'sheet')).toMatchObject({ ok: false, reason: 'enroll-ended', kept: false });
    h.hub.arriving = null;
    expect(h.dropped).toEqual([{ name: 'box', ref: key.ref, pub: key.pub, ended: true }]);
    expect(h.disk()?.pending).toBeNull();
    expect(h.held.head().state.version).toBe(3);
    expect(status(h)).toMatchObject({ problem: 'ended', ended: 'time' });
    // and the next enrollment isn't stopped by it
    h.enrollment.cancel();
    const again = await started(h, 'box');
    const next = await candidate(h, again);
    expect(await h.enrollment.approve(next.shown, 'sheet')).toEqual({ ok: true, version: 4 });
  });

  it('ended by somebody else while its signed state waits: it stays known as this Mac’s until that state is refused, and dropped', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const { key, shown } = await candidate(h, enroll);
    vi.spyOn(h.hub, 'postState').mockResolvedValue({ ok: false, kind: 'unreachable', detail: 'the link is cut' });
    expect(await h.enrollment.approve(shown, 'sheet')).toMatchObject({ ok: false, reason: 'hub' });
    Object.assign(h.hub.kept.get(enroll.id)!, { state: 'ended', ended: 'member', ender: BEA });
    await until(() => status(h).problem === 'ended', 'the end');
    await pause(30);
    expect(await h.own.all()).toMatchObject([{ id: enroll.id, pub: key.pub }]);
    vi.restoreAllMocks();
    await h.signer.settle();
    expect(h.dropped).toMatchObject([{ pub: key.pub, ended: true }]);
    expect(h.disk()?.pending).toBeNull();
    await h.enrollment.sweep(); // as the session does after a drop
    expect(await h.own.all()).toEqual([]);
  });

  it('closed while its signed state is being written: the state stands, and the attempt isn’t ended under it', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const { key, shown } = await candidate(h, enroll);
    vi.spyOn(h.hub, 'postState').mockResolvedValue({ ok: false, kind: 'unreachable', detail: 'the link is cut' });
    const write = h.files.write.bind(h.files);
    let release!: () => void;
    let writing = false;
    vi.spyOn(h.files, 'write').mockImplementation(async (name, value) => {
      await write(name, value);
      if (name !== SIGNING_FILE || (value as SigningFile).pending === null || writing) return;
      writing = true; // renamed into place, and not yet answered
      await new Promise<void>((r) => (release = r));
    });
    const approval = h.enrollment.approve(shown, 'sheet');
    await until(() => writing, 'the slot’s write');
    h.enrollment.cancel();
    await pause(20);
    release();
    await approval;
    await pause(20);
    expect(h.disk()?.pending?.signed.state.machines.some((m) => m.pub === key.pub)).toBe(true);
    expect(h.hub.kept.get(enroll.id)?.state).toBe('posted');
    expect(await h.own.all()).toHaveLength(1);
  });

  it('no code is shown and no key approved that isn’t written down here', async () => {
    const h = await keeping();
    const write = h.files.write.bind(h.files);
    let full = true;
    vi.spyOn(h.files, 'write').mockImplementation(async (name, value) => {
      if (full && name === 'attempts.json') throw new Error('no space left on device');
      await write(name, value);
    });
    expect(await h.enrollment.start({ name: 'box' }, WINDOW, 'sheet')).toMatchObject({ ok: false, reason: 'refused', detail: expect.stringContaining('no space left') });
    await ended(h, h.hub.enrollments[0].id);
    full = false;
    const enroll = await started(h, 'box');
    full = true;
    await enroll.post();
    await pause(50);
    expect(status(h)).toMatchObject({ candidate: null, problem: null });
    full = false;
    await until(() => status(h).candidate !== null, 'the candidate, once it is written');
    h.enrollment.cancel();
  });

  it('asleep past the code’s hour, with a key posted before it: the day the hub gives counts, and it is approved', async () => {
    const h = await keeping({ ENROLL_POLL_MS: 40 });
    let ahead = 0;
    h.enrollment = createEnrollment({ ...h.deps, now: () => Date.now() + ahead });
    const enroll = await started(h, 'box');
    await enroll.post();
    ahead = 2 * 3_600_000;
    await until(() => status(h).candidate !== null, 'the candidate');
    expect(h.hub.kept.get(enroll.id)?.state).toBe('posted');
    expect(status(h).problem).toBeNull();
    h.enrollment.cancel();
    // and one whose hour passed with no key is over, as the hub says
    ahead = 0;
    const late = await started(h, 'box');
    ahead = 2 * 3_600_000;
    await until(() => status(h).problem !== null, 'the end');
    expect(status(h).problem).toBe('expired');
    await ended(h, late.id);
  });

  it('a name for another computer under a delegation’s prefix: a free one outside it, or none, never a search without end', async () => {
    const h = await keeping();
    const { state } = h.held.head();
    const under = (prefixes: string[]) => ({ ...h.held.head(), state: { ...state, delegations: prefixes.map((prefix) => ({ ...state.delegations[0], prefix })) } });
    const asked = (prefixes: string[]) => createEnrollment({ ...h.deps, context: () => ({ ...h.deps.context()!, head: under(prefixes) }) }).checkName({ name: 'gone', ref: newRef() });
    expect(asked(['gone-'])).toMatchObject({ reason: 'name-bound', suggest: 'gone2' });
    const none = asked(['gone-', ...Array.from({ length: 10 }, (_, n) => `gone${n}`)]);
    expect(none).toMatchObject({ reason: 'name-bound' });
    expect(none).not.toHaveProperty('suggest');
  });

  it('a state dropped later is told by whoever still waits for it, else by a notification; an SSH run’s that is over ends', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const { key } = await candidate(h, enroll);
    expect(h.enrollment.dropped('another', true)).toBe(false);
    expect(h.enrollment.dropped(key.pub, true)).toBe(true); // the open sheet's status says the end
    expect(h.enrollment.dropped(key.pub, false)).toBe(false); // another state came first: only this tells it
    h.enrollment.cancel();
    const answer = await h.enrollment.start({ name: 'box' }, WINDOW, 'ssh');
    if (!answer.ok) throw new Error(answer.reason);
    const id = h.hub.enrollments.at(-1)!.id;
    const posted = await machineKey(answer.code, id, { name: 'box', ref: newRef(), pub: (await generateSigningKey()).pub });
    h.hub.keys.set(id, posted);
    await until(() => status(h).candidate !== null, 'the candidate');
    expect(h.enrollment.dropped(posted.pub, false)).toBe(false);
    expect(h.enrollment.status()).toBeNull();
    await ended(h, id);
  });

  it('signing out with a key shown ends the enrollment at the hub', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    await candidate(h, enroll);
    h.enrollment.cancel(); // what the session does, and then in the same step:
    h.signedIn = false;
    await ended(h, enroll.id);
  });

  it('a machine refused because its computer is being enrolled as another: the sheet says as what, and offers to end that one', async () => {
    const h = await keeping();
    const enroll = await started(h, 'box');
    const other: HubAttempt = { id: 'f'.repeat(32), name: 'studio', replaces: false, by: BEA, created: iso(Date.now() - 60_000), ends: iso(Date.now() + DAY), state: 'redeemed', ref: newRef() };
    Object.assign(h.hub.kept.get(enroll.id)!, { problem: { code: 'held', holder: 'studio', attempt: other.id } });
    await pause(40);
    expect(status(h).problem).toBeNull(); // that one is over: the code can be used again
    h.hub.kept.set(other.id, other);
    await until(() => status(h).problem !== null, 'the refusal');
    expect(status(h)).toMatchObject({ problem: 'held', holder: 'studio', underWay: { id: other.id, by: 'bea@example.com', since: other.created, mine: false } });
    await ended(h, enroll.id);
    expect(h.hub.kept.get(other.id)!.state).toBe('redeemed');
    expect(await h.enrollment.attemptsOf(other.ref!)).toMatchObject([{ id: other.id, email: 'bea@example.com' }]);
  });
});
