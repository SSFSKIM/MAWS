// The attempt this machine holds (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The host"): an
// enrollment under way, in `attempt.json` alone. It has a key and a credential of its own and never speaks for the
// machine: the machine's key, its enrollment and its grants stay as they are until a state this endpoint verified lists its
// ref with the attempt's key.
//
// The change is one durable write, the file marked `taken`; from there it only goes forward. The key, the ledger, the
// enrollment and the org file are written from the file, each write repeatable, and the file goes last, so a start that
// finds the mark (`restore`) finishes them before anything is served. A write that fails under a running endpoint leaves the
// machine part of each: it serves nothing from there (`interrupted`) until a later look finished the change. In memory the change is one step with no await: the
// attempt's key is imported when the attempt is begun or restored, so `Endpoint.#adopted` takes it before it judges the head
// that lists it, and no channel meets a head under which the machine has no key.
//
// The end is the hub's word for this attempt (`GET /machine/enrollment/attempts/<id>`), asked with the attempt's credential
// and then with the one in force. Past its time, every credential refused says the same only at a hub that knows attempts:
// a hub rolled back can still have taken the signed listing. Silence never ends it.
//
// A machine that holds a state of the org the code is of verifies the attempt's chain in its own org view. Any other (not
// enrolled, or enrolled in another org) keeps that chain in the attempt's file, and an attempt that ends takes it with it.
import { importSigningKey, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { ATTEMPT_LIFE_S, MACHINE_DEPARTURE_PATH, MACHINE_KEY_PATH, REDEEM_PATH, machineAttemptPath, type AttemptEnd, type AttemptStanding } from 'desk-hub/protocol';
import { admittedRequest, fetchOrgState, HubError, hubRequest, refusalOf, type Credentials, type HubDeps } from './hub-http';
import { EndpointOrg } from './org-sync';
import { judgedOwner, ownerEvidence } from './state/owner-note';
import type { AttemptFile, Authority, EndpointState } from './state/store';

/** What one look at the attempt found: `taken`, the machine changed over; `unknown`, nobody could be asked. */
export type AttemptWord = 'none' | 'open' | 'taken' | 'ended' | 'unknown';

type Seams = {
  state: EndpointState;
  org: EndpointOrg;
  deps: HubDeps;
  log: (line: string) => void;
  /** Keeps the daemon while a look runs. */
  hold: () => () => void;
  /**
   * The change was written: the key now in force, and the head of another chain than the one held before, if it is one.
   * `resumed`: after `interrupted`, so what followed from the head held may not have been done either.
   */
  switched: (key: SigningKey, head: SignedOrgState | null, resumed: boolean) => void;
  recordsMoved: () => void;
  /** A write of the change failed: neither key speaks for the machine until `switched`. */
  interrupted: () => void;
};

/** The hub refused the attempt's key. */
export class KeyRefused extends Error {
  constructor(status: number, readonly refusal: string) {
    super(`the hub refused the machine's key: ${status} ${refusal}`);
  }
}

const MINUTE = 60_000;
/** Before trusting a refusal at a hub that knows attempts: its life, and an hour for the clocks. */
const OVER_MS = ATTEMPT_LIFE_S * 1000 + 60 * MINUTE;
/** Access may refuse a credential this young at its edge (`admittedRequest`). */
const YOUNG_MS = 2 * MINUTE;
/** How soon a change whose writes failed is tried again. */
const RESUME_MS = 5000;

/** How long until the next look at an attempt begun `age` ago. */
export const lookEvery = (age: number): number => (age < 10 * MINUTE ? 3000 : age < 60 * MINUTE ? MINUTE : 10 * MINUTE);

/** Whether `head` lists the machine's ref with the attempt's key. */
export function listsAttempt(head: OrgState, attempt: AttemptFile, pub: string): boolean {
  const id = attempt.machineKey.keyId;
  return head.machines.some((m) => m.ref === attempt.ref && m.pub === pub) && !head.revoked.some((r) => r.keyId === id) && !head.retired.some((r) => r.keyId === id);
}

export class HeldAttempt {
  readonly #seams: Seams;
  #key: SigningKey | null = null;
  /** The view of a chain kept with the attempt; null where the machine's own view is of that org. */
  #aside: EndpointOrg | null = null;
  #looking: Promise<AttemptWord> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;
  /** A write of the change failed. */
  #interrupted = false;

  constructor(seams: Seams) {
    this.#seams = seams;
  }

  /** A watcher already comparing this key can learn why it disappeared, not just that it did.
   * No credential or hub text is kept, and another key’s watcher gets no answer from it. */
  lastRefusal: { keyId: string; reason: 'ref-taken' | 'name-retired' | 'attempt-ended' | 'attempt-open' | 'key' } | null = null;

  get writing(): boolean {
    return this.#interrupted || this.held?.taken !== undefined;
  }

  get held(): AttemptFile | null {
    return this.#seams.state.attempt;
  }

  /** The start: a change begun is finished, before the endpoint reads which key it holds; an attempt waiting is held again. */
  async restore(): Promise<void> {
    const { state, org, log } = this.#seams;
    const a = state.attempt;
    if (a === null) return;
    if (a.taken !== undefined) {
      this.#write(a);
      state.removeAttempt();
      log(`endpoint: finished the change to the key of ${a.name} that the org state lists`);
      return;
    }
    try {
      this.#key = await importSigningKey(a.machineKey.jwk);
    } catch (error) {
      log(`endpoint: the attempt to enroll as ${a.name} holds no key that imports (${(error as Error).message}); it is dropped`);
      state.removeAttempt();
      return;
    }
    this.#aside = this.#viewOf(a);
    const view = this.#aside ?? org;
    // stopped between the state that lists it and the mark: taken here, where nothing is served yet
    if (!view.ready || this.#removed(a, view.head().state)) return;
    if (listsAttempt(view.head().state, a, this.#key.pub)) {
      await state.checkedOwners(); // before the enrollment they are judged by is replaced
      this.#write(this.#mark(a));
      state.removeAttempt();
      this.#key = null;
      this.#aside = null;
      log(`endpoint: ${a.name} is listed with its new key: changed over at the start`);
    }
  }

  /** Watches the attempt held, if there is one, from now on. */
  start(): void {
    if (this.held !== null) void this.look();
  }

  stop(): void {
    this.#stopped = true;
    this.#quiet();
  }

  /** An attempt begins: on disk before its key is posted. */
  begin(file: AttemptFile, key: SigningKey): void {
    this.#seams.state.setAttempt(file);
    this.#key = key;
    this.#aside = this.#viewOf(file);
    this.#next();
  }

  /** Posts the attempt's key, the same one each time. Throws KeyRefused where the hub refuses it; the attempt is destroyed where that is for good. */
  async post(): Promise<void> {
    const { state, deps } = this.#seams;
    const a = this.held;
    if (a === null || this.#key === null || a.posted !== undefined) return;
    const response = await admittedRequest(deps, a.hub, MACHINE_KEY_PATH, a.credentials, { pub: this.#key.pub, ref: a.ref, mac: a.mac });
    if (response.status === 200 || response.status === 201) {
      await response.body?.cancel();
      const now = this.held;
      if (now?.id === a.id) state.setAttempt({ ...now, posted: new Date(deps.now()).toISOString() });
      return;
    }
    const error = await refusalOf(response);
    // For good: the key or the ref can't be this name's, or the attempt ended. Anything else is asked again.
    if (this.held?.id === a.id && ((response.status === 409 && error !== 'busy') || response.status === 400 || error === 'attempt-ended')) {
      const reason = error === 'ref-taken' || error === 'name-retired' || error === 'attempt-ended' || error === 'attempt-open' ? error : 'key';
      if (this.#destroy(a)) this.lastRefusal = { keyId: a.machineKey.keyId, reason };
    }
    throw new KeyRefused(response.status, error);
  }

  /**
   * The head just adopted into the machine's own view: where it lists the attempt's key, the machine changes over here, in
   * the step that adopted it. True when it did.
   */
  adopted(head: SignedOrgState): boolean {
    const a = this.held;
    if (a === null || this.#key === null || this.#aside !== null || this.#removed(a, head.state) || !listsAttempt(head.state, a, this.#key.pub)) return false;
    return this.#take(a, null);
  }

  /** How the attempt stands, asked now (one at a time), and what follows from it done. */
  look(): Promise<AttemptWord> {
    if (this.held === null) return Promise.resolve('none');
    if (this.#looking !== null) return this.#looking;
    const release = this.#seams.hold();
    this.#quiet();
    this.#looking = this.#look()
      .catch((error: unknown): AttemptWord => {
        this.#seams.log(`endpoint: the attempt to enroll could not be looked at: ${(error as Error).message}`);
        return this.held === null ? 'none' : 'unknown';
      })
      .finally(() => {
        release();
        this.#looking = null;
        this.#next();
      });
    return this.#looking;
  }

  /**
   * Gives the attempt held up, for another code or because the person here leaves: `taken` when a state listed it first,
   * `ended` once the hub ended it (or its own word was heard), `unknown` when the hub said neither; then it is kept.
   */
  async giveUp(): Promise<AttemptWord> {
    const { deps } = this.#seams;
    const word = await this.look();
    const a = this.held;
    if (a === null || a.taken !== undefined) return word;
    let response: Response;
    try {
      response = deps.now() - Date.parse(a.at) < YOUNG_MS ? await this.#admittedEnd(a) : await this.#end(a);
    } catch {
      return 'unknown';
    }
    if (response.status !== 200) return 'unknown';
    const end = await response.json().catch(() => null) as AttemptEnd | null;
    if (end?.state === 'ended') return this.#ended(a, true);
    if (end?.state !== 'listed') return 'unknown';
    await this.#read(a);
    return this.held?.id === a.id ? 'unknown' : this.#gone(a);
  }

  /** Destroys what is held here, whatever the hub says, and tells the hub if it can hear it (another hub's code). */
  drop(): void {
    const tell = this.leaving();
    if (this.held !== null) this.#seams.state.removeAttempt();
    tell();
  }

  /** The same where the caller destroys the file itself (an unenrollment): what is left to do once it has. */
  leaving(): () => void {
    const a = this.held;
    return () => {
      this.#forget();
      if (a !== null)
        void this.#end(a)
          .then(() => this.#end(a, true))
          .catch(() => {});
    };
  }

  async #look(): Promise<AttemptWord> {
    const a = this.held as AttemptFile;
    const { org, state } = this.#seams;
    if (await org.exclusive(async () => (await state.checkedOwners(), this.held === a && this.#resumed(a)))) return 'taken';
    if (this.held?.id !== a.id) return this.#gone(a);
    if (this.held.taken !== undefined) return 'unknown';
    if (a.posted === undefined) {
      try {
        await this.post();
      } catch (error) {
        this.#seams.log(`endpoint: ${(error as Error).message}`);
        if (this.held?.id !== a.id) return 'ended';
      }
    }
    const said = await this.#standing(a);
    if (this.held?.id !== a.id) return this.#gone(a);
    if (said === 'ended') return this.#ended(a, true);
    const expired = said === 'refused' && this.#seams.deps.now() - Date.parse(a.at) > OVER_MS && await this.#knowsAttempts(a).catch(() => false);
    if (this.held?.id !== a.id) return this.#gone(a);
    // Open, and the chain already begun: the hub's word and its chain are of one storage, so there is nothing to read.
    if (said !== 'open' || !(this.#aside ?? this.#seams.org).ready) await this.#read(a);
    if (this.held?.id !== a.id) return this.#gone(a);
    // The Registry may have come back between the refusal and the probe, with a signed listing to adopt.
    if (expired) {
      const again = await this.#standing(a);
      if (this.held?.id !== a.id) return this.#gone(a);
      if (again === 'refused') return this.#ended(a);
    }
    return said === 'open' || said === 'listed' ? 'open' : 'unknown';
  }

  /** Access may already have withdrawn the credential, so ask at the public door where the code went. */
  async #knowsAttempts(a: AttemptFile): Promise<boolean> {
    const response = await hubRequest(this.#seams.deps, a.hub, REDEEM_PATH);
    if (response.status !== 200) return false;
    const answer = await response.json().catch(() => null) as { features?: unknown } | null;
    return Array.isArray(answer?.features) && answer.features.includes('attempts');
  }

  /** What became of `a`, which is held no more. */
  #gone(a: AttemptFile): AttemptWord {
    return this.#seams.state.enrollment?.enrollment === a.id ? 'taken' : 'ended';
  }

  /** The hub's word for the attempt; `refused` when every credential the machine holds for that hub was. */
  async #standing(a: AttemptFile): Promise<AttemptStanding['state'] | 'refused' | 'unknown'> {
    let refused = true;
    for (const credentials of this.#credentials(a)) {
      try {
        const response = await hubRequest(this.#seams.deps, a.hub, machineAttemptPath(a.id), { credentials });
        if (response.status === 200) {
          const { state } = await response.json() as AttemptStanding;
          return state === 'ended' || state === 'open' || state === 'listed' ? state : 'unknown';
        }
        // Access itself refuses a withdrawn service token with its 401 page. A Worker assertion error
        // (e.g. its signing keys are refreshing) or a missing route says nothing about the enrollment.
        refused &&= response.status === 401 ? (await response.text()).includes('Cloudflare Access')
          : response.status === 403 ? await refusalOf(response) === 'not-enrolled'
          : response.status === 404 && await refusalOf(response) === 'unknown-enrollment';
      } catch {
        refused = false;
      }
    }
    return refused ? 'refused' : 'unknown';
  }

  /** The attempt's credential, then the one in force where it is the same hub's: after a win the old is refused, after an end the new. */
  #credentials(a: AttemptFile): Credentials[] {
    const held = this.#seams.state.enrolled ? this.#seams.state.enrollment : null;
    return [a.credentials, ...(held !== null && held.hub === a.hub ? [held.credentials] : [])];
  }

  /** Reads the org's state into the attempt's view, and changes over where it lists the attempt's key. */
  async #read(a: AttemptFile): Promise<void> {
    const { org, deps } = this.#seams;
    const view = this.#aside ?? org;
    for (const credentials of this.#credentials(a)) {
      try {
        const read = await view.sync((since) => fetchOrgState(deps, a.hub, credentials, since));
        this.refused = read.refused;
        break;
      } catch (error) {
        if (!(error instanceof HubError) || (error.status !== 401 && error.status !== 403)) return;
      }
    }
    if (this.#aside === null || !this.#aside.ready) return;
    const head = this.#aside.head();
    await org.exclusive(async () => {
      await this.#seams.state.checkedOwners();
      const held = this.held;
      if (held?.id === a.id && this.#key !== null && !this.#removed(held, head.state) && listsAttempt(head.state, held, this.#key.pub)) this.#take(held, head);
    });
  }

  /** Why the last read of the attempt's chain was refused, for the command that waits on it. */
  refused: string | undefined = undefined;

  /** Gives it up at the hub; `heard`: its end is on disk here, and the hub may let the credential go. */
  #end(a: AttemptFile, heard = false): Promise<Response> {
    return hubRequest(this.#seams.deps, a.hub, machineAttemptPath(a.id, heard), { credentials: a.credentials, method: 'DELETE' });
  }

  async #admittedEnd(a: AttemptFile): Promise<Response> {
    const { deps } = this.#seams;
    const until = Date.parse(a.at) + YOUNG_MS;
    for (;;) {
      const response = await this.#end(a);
      if (response.status !== 401 || deps.now() + 2000 > until) return response;
      await deps.sleep(2000);
    }
  }

  #ended(a: AttemptFile, tell = false): 'ended' | 'unknown' {
    if (this.held?.id === a.id && !this.#destroy(a)) return 'unknown';
    this.#seams.log(`endpoint: the attempt to enroll as ${a.name} in ${a.org} ended; its key is destroyed${this.#seams.state.enrolled ? ', and the machine is as it was' : ''}`);
    if (tell) void this.#end(a, true).catch(() => {});
    return 'ended';
  }

  /** The verified chain accounts for every lost key under its ref, even when the listing itself has aged out
   * of the window. This key can never be listed again. A first enrollment has no in-force file to speak for it. */
  #removed(a: AttemptFile, head: OrgState): boolean {
    const gone = [...head.retired, ...head.revoked].some(({ keyId, holder }) => keyId === a.machineKey.keyId && 'machine' in holder && holder.machine === a.ref);
    if (!gone || this.writing) return false;
    try {
      if (this.#ended(a) === 'ended') void hubRequest(this.#seams.deps, a.hub, MACHINE_DEPARTURE_PATH, { credentials: a.credentials, method: 'DELETE' }).catch(() => {});
    } catch (error) {
      this.#seams.log(`endpoint: the removed attempt could not be cleared: ${(error as Error).message}`);
    }
    return true;
  }

  /** Destroys it, unless the change to it has begun: its file is then all that can finish that, whatever the hub says since. */
  #destroy(a: AttemptFile): boolean {
    if (this.held?.id !== a.id || this.writing) return false;
    this.#seams.state.removeAttempt();
    this.#forget();
    return true;
  }

  #forget(): void {
    this.#key = null;
    this.#aside = null;
    this.refused = undefined;
    this.#interrupted = false;
    this.#quiet();
  }

  /**
   * The machine changes over to the attempt, with no await: the mark, the writes, the file's removal, and what is in memory.
   * Whether it did: where a write failed, nothing is served until a later look finished it (`#resumed`).
   */
  #take(a: AttemptFile, head: SignedOrgState | null): boolean {
    const key = this.#key as SigningKey;
    try {
      this.#write(a.taken === undefined ? this.#mark(a) : a);
      this.#seams.state.removeAttempt();
    } catch (error) {
      this.#seams.log(`endpoint: the change to the new key of ${a.name} could not be written (${(error as Error).message}): nothing is served until it is`);
      if (!this.#interrupted) this.#seams.interrupted();
      this.#interrupted = true;
      this.#next();
      return false;
    }
    const resumed = this.#interrupted;
    this.#forget();
    this.#seams.log(`endpoint: the org state lists ${a.name} with its new key: changed over`);
    this.#seams.switched(key, head, resumed);
    return true;
  }

  /** The change taken up where its writes failed, or where the head that lists the attempt was adopted and nothing followed. */
  #resumed(a: AttemptFile): boolean {
    const view = this.#aside ?? this.#seams.org;
    if (this.#key === null || !view.ready || this.#removed(a, view.head().state) || !(a.taken !== undefined || listsAttempt(view.head().state, a, this.#key.pub))) return false;
    return this.#take(a, this.#aside === null ? null : view.head());
  }

  #mark(a: AttemptFile): AttemptFile {
    const { state, deps } = this.#seams;
    const taken: AttemptFile = { ...a, taken: { at: new Date(deps.now()).toISOString(), grants: sameAuthority(state, a) } };
    state.setAttempt(taken);
    return taken;
  }

  /** The set a marked attempt leaves, from its file alone. Each write is repeatable: what already holds its value stands. */
  #write(a: AttemptFile): void {
    const { state, deps } = this.#seams;
    const taken = a.taken as NonNullable<AttemptFile['taken']>;
    if (state.claimRecords(authorityOf(a), deps.now())) this.#seams.recordsMoved();
    const { keyId: id, jwk, created } = a.machineKey;
    if (state.machineKey?.keyId !== id) state.setMachineKey({ version: 1, keyId: id, jwk, created });
    if (state.ledger?.heldKeys.includes(id) !== true) {
      const kept = taken.grants ? state.ledger : null;
      state.setLedger(kept === null ? { version: 1, heldKeys: [id], grants: {}, highWater: {} } : { ...kept, heldKeys: [...kept.heldKeys, id] });
    }
    if (state.enrollment?.enrollment !== a.id) state.setEnrollment({ version: 1, state: 'org-listed', name: a.name, ref: a.ref, org: a.org, hub: a.hub, enrollment: a.id, credentials: a.credentials, at: taken.at });
    if (a.owner !== undefined) state.joinOwner(a.owner);
    if (a.chain !== undefined) state.setOrg(a.chain);
  }

  /** The view kept with the attempt, unless the machine's own is of its org under the same recovery key. */
  #viewOf(a: AttemptFile): EndpointOrg | null {
    if (a.chain === undefined) return null;
    const { state, deps, log } = this.#seams;
    const id = a.id;
    const held = () => (state.attempt?.id === id ? state.attempt : null);
    return new EndpointOrg(
      {
        get org() {
          return held()?.chain ?? null;
        },
        async adoptOrg(chain, seen, told, first) {
          const { claims } = await ownerEvidence(chain, {}, seen);
          const now = held();
          first?.();
          if (now !== null && now.taken === undefined) {
            const owner = judgedOwner(now.owner ?? null, now, chain, seen, claims);
            state.setAttempt({ ...now, chain, ...(owner !== null && { owner }) });
          }
          told?.();
        },
      },
      { log, now: deps.now },
    );
  }

  #next(): void {
    this.#quiet();
    const a = this.held;
    if (a === null || this.#stopped) return;
    this.#timer = setTimeout(() => void this.look(), this.#interrupted ? RESUME_MS : lookEvery(this.#seams.deps.now() - Date.parse(a.at)));
    this.#timer.unref?.();
  }

  #quiet(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

const authorityOf = (a: AttemptFile): Authority => ({ org: a.org, hub: a.hub, recoveryPub: a.pins.recoveryPub });

/** Whether the machine is enrolled under the authority `of` names: the grants it holds were given under it. */
export function sameAuthority(state: EndpointState, of: { org: string; hub: string; pins: { recoveryPub: string } }): boolean {
  const held = state.enrolled ? state.enrollment : null;
  return held !== null && held.org === of.org && held.hub === of.hub && state.org?.pinned.recoveryPub === of.pins.recoveryPub;
}
