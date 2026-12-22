// The app's one client of the hosted store (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, sections 1, 2 and
// 4): what the hub holds of every other Mac of the person's, read, kept in memory, told to the windows, and pressed.
//
// - Its life is the org session's (section 1). A run begins once the session has a hub, for that member, device and hub,
//   and ends, with everything of it emptied and the windows told, when the session has another or none, or when the hub
//   says it no longer takes this device (a refusal, or the feed's close 4403); the next change of the session may begin
//   another. A new head of the org's state is no change. The kept acts are erased once the session is known to be signed
//   out or removed (`standing`), and at the hub's word of a removal.
// - It reads the kinds of `KINDS`, of every machine but this one, whose index and records are never asked for: this Mac's
//   part of any list comes from its own services.
// - The catching up is the shared copy's (src/shared/store-client/copy.ts): the feed's hints, a re-read every two
//   minutes, at each opening of the feed and at a wake, and a failed read made again.
// - A window asks once for the whole and is then sent what changed, numbered; nothing is sent where nothing moved, and
//   nothing at all before the first ask.
// - An act is written to the file (./acts-file.ts) before it is sent, and leaves it when it is applied or taken back, or
//   when a window has told that it was not (`told`). The retries of an act of unknown arrival live here, with the run.
//
// A kind a Mac does not say, over its link, that it sends reads as switched off there, whatever its copy says (section
// 5): a Mac put back to a build that sends nothing leaves its last copy at the hub. Its last word stands while the link
// is down; a Mac never heard over the link is taken at its copy's word.
//
// Electron-free, and no text of a record or an act is logged.
import { isPressLines, isStoreStub, STORE_CLOCK_MS, STORE_KINDS, type PressFate, type PressLine, type StoreIndexKind, type StoreRead } from '../../../apps/org-protocol/src/index.ts';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import type { Pressed, StorePress } from '@shared/store-host/host';
import { StoreClient, StoreRefused } from '@shared/store-client/client';
import { LiveCopy } from '@shared/store-client/copy';
import type { KindStanding } from '@shared/store-client/parts';
import { pressing, type PressAct, type Pressing } from '@shared/store-client/press';
import type { StoreChange, StoreConnection, StoreHeld, StoreUntold, WindowMachine } from '@shared/store-client/window';
import { receiptOf } from '@shared/task-board/presses';
import type { BoardActLine } from '@shared/task-board/model';
import { WAKE_DROP_MS, type WakeSource } from '../net/wake';
import type { OrgFiles } from '../org/files';
import type { WebSocketLike } from '../org/registry-feed';
import type { OrgSession, SignedIn } from '../org/session';
import type { OrgTiming } from '../org/timing';
import { ActsFile, STORE_ACTS_FILE, type KeptAct } from './acts-file';
import { signedTransport, type Unusable } from './transport';

/** The kinds the app reads and presses. */
export const KINDS: readonly string[] = [STORE_KINDS.task];

export const NOT_CONNECTED = 'Not connected to the hub: nothing was sent.';
export const SIGNED_OUT = 'Signed out: nothing was sent.';
export const CLOCK_OFF = 'This Mac’s clock is off, so the hub takes nothing from it: nothing was sent.';

/** How long after an act a miss by its key is not yet the hub's last word: it may be taken for `STORE_CLOCK_MS` of the
 * hub's clock, which may itself be that far from this Mac's. */
export const MISS_COUNTS_MS = 2 * STORE_CLOCK_MS;
/** The wait before an act's fate that could not be read is asked for again. */
const FATE_RETRY_MS = 30_000;

export type StorePage = { ok: true; type: string; bytes: number; content: Uint8Array } | { ok: false; why: 'gone' | 'failed' };
export type StoreActInput = { machine: string; kind: string; record: string; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: string[] };

export type StoreDeps = {
  session: OrgSession;
  /** Whether this device is known to be in the org: `out` once it is known to be signed out or removed; `unknown` while
   * the session is still being read from the disk, or is being made. */
  standing(): 'in' | 'out' | 'unknown';
  /** Resolved once the session has been read from the disk. */
  loaded: Promise<void>;
  /** This Mac's ref, whose records are never read. */
  local: string;
  files: Pick<OrgFiles, 'ensure' | 'read' | 'write' | 'remove'>;
  wake?: Pick<WakeSource, 'onWake'>;
  /** What each Mac says over its link: the kinds it sends, null while no link to it stands; and that some of it moved. */
  links: { kinds(machine: string): readonly string[] | null; onChanged(listener: () => void): () => void };
  emit(change: StoreChange): void;
  fetch?: typeof fetch;
  socket?: (url: string, headers: Record<string, string>) => WebSocketLike;
  timing?: Partial<OrgTiming>;
  reReadMs?: number;
  now?(): number;
  /** The waits between an act's sends (`pressing`'s). */
  wait?: (ms: number) => Promise<void>;
  log(line: string): void;
};

export interface Store {
  /** What a window is given: the whole, under the number of the last change. */
  held(): StoreHeld;
  press(act: StoreActInput): Promise<Pressed>;
  again(press: string): void;
  cancel(machine: string, press: string): Promise<void>;
  /** One page of a file a record names, from `offset`, at most `ATTACHED_PAGE_BYTES`. */
  file(input: { machine: string; kind: string; record: string; sha256: string; offset: number }): Promise<StorePage>;
  /** A window has told that this act was not applied. */
  told(press: string): void;
  close(): Promise<void>;
}

/** What windows were told of one machine and kind's records: each one's digest. */
type Told = Map<string, string>;
const at = (machine: string, kind: string) => `${machine}\n${kind}`;

/** What became of an answered act of `kind`: `applied`, `refused`, or `unread`, an answer this build does not read. */
function endOf(kind: string, act: KeptAct, fate: Extract<PressFate, { state: 'answered' }>): 'applied' | 'refused' | 'unread' {
  if (!('receipt' in fate)) return 'refused';
  if (kind !== STORE_KINDS.task) return 'unread';
  const press: StorePress<BoardActLine> = { key: act.press, record: act.record, recorded: null, lines: act.lines as unknown as BoardActLine[], standing: fate };
  const verdict = receiptOf(press);
  return verdict === null ? 'unread' : verdict.verdict === 'applied' ? 'applied' : 'refused';
}

const taskOf = (read: StoreRead | undefined): { title: string; state: string } => {
  const body: unknown = read === undefined ? undefined : isStoreStub(read.body) ? read.body : (read.body as { task?: unknown }).task;
  const { title, state } = (typeof body === 'object' && body !== null ? body : {}) as { title?: unknown; state?: unknown };
  return { title: typeof title === 'string' ? title : '', state: typeof state === 'string' ? state : '' };
};

/** An index's entry less the records it names, which are the copy's to reconcile by: a window is sent the records. */
function standingOf(entry: StoreIndexKind): KindStanding {
  const standing: Record<string, unknown> = { ...entry };
  delete standing.form;
  delete standing.records;
  delete standing.streams;
  return standing as unknown as KindStanding;
}

const keyOf = ({ identity, hub }: SignedIn): string => JSON.stringify([identity.org, identity.member, identity.device, identity.channelKey.pub, hub!.url]);

/** One session's life of the client. */
class Run {
  readonly client: StoreClient;
  readonly copy: LiveCopy;
  readonly acts: Pressing;
  connection: StoreConnection = { state: 'connecting' };
  readonly untold = new Map<string, StoreUntold>();
  #answered: string | null = null;
  /** Presses being sent now, and those of unknown arrival this run can send again: neither is judged by a miss. */
  readonly #sending = new Set<string>();
  readonly #unknown = new Set<string>();
  readonly #keys = new WeakMap<PressAct, string>();
  readonly #asking = new Set<string>();
  #judgeAt: ReturnType<typeof setTimeout> | null = null;
  #over = false;

  constructor(
    readonly key: string,
    signedIn: SignedIn,
    readonly file: ActsFile,
    private readonly deps: StoreDeps,
    private readonly on: { changed(): void; removed(): void },
  ) {
    const { identity } = signedIn;
    const transport = signedTransport({
      current: () => {
        const now = this.#over ? null : deps.session.current();
        return now !== null && now.hub !== null && keyOf(now) === key ? now : null;
      },
      on: { answered: () => this.#stands({ state: 'up' }), unusable: (why) => this.#unusable(why), removed: () => this.#removed() },
      fetch: deps.fetch,
      socket: deps.socket,
      timing: deps.timing,
      now: deps.now,
      log: deps.log,
    });
    const client = new StoreClient({
      fetch: transport.fetch,
      // Where the feed cannot be opened the copy reads nothing until its next re-read: read now, which also says why.
      connect: (path) =>
        transport.connect(path).catch((error: unknown) => {
          if (!this.#over && !this.copy.rostered()) void this.copy.refresh();
          throw error;
        }),
    });
    this.client = client;
    this.copy = new LiveCopy(client, {
      reads: (machine) => machine !== deps.local,
      kinds: KINDS,
      // Nothing a read is answered ends the run but the session, or the hub's word of a removal (`on.removed`).
      lost: () => false,
      ended: () => this.#removed(),
      reReadMs: deps.reReadMs,
      log: (line, error) => deps.log(error === undefined ? line : `${line}: ${error instanceof Error ? error.message : String(error)}`),
    });
    this.acts = pressing({
      client,
      session: { member: identity.member, device: identity.device, key: identity.channelKey, certified: null, org: identity.org },
      copy: this.copy,
      now: deps.now,
      wait: deps.wait,
      before: (press, act) => this.#keep(press, act),
    });
    this.copy.subscribe(() => {
      if (this.#over) return;
      this.hearLinks();
      this.judge();
      on.changed();
    });
  }

  now(): number {
    return (this.deps.now ?? Date.now)();
  }

  // ---- The way to the hub --------------------------------------------------------------------------------------------

  #stands(next: StoreConnection): void {
    if (this.#over) return;
    if (next.state === 'up') this.#answered = new Date(this.now()).toISOString();
    const before = this.connection;
    if (before.state === next.state && (before.state !== 'down' || next.state !== 'down' || before.cause === next.cause)) return;
    this.connection = next;
    this.deps.log(next.state === 'down' ? `the hub cannot be used: ${next.cause}` : `the hub ${next.state === 'up' ? 'answers' : next.state}`);
    this.on.changed();
  }

  #unusable(cause: Unusable): void {
    this.#stands({ state: 'down', cause, since: this.#answered });
  }

  #removed(): void {
    if (!this.#over) this.on.removed();
  }

  // ---- Acting --------------------------------------------------------------------------------------------------------

  /** The kinds `machine` sends: its link's word now, else its last one; null where it was never heard. */
  sends(machine: string): readonly string[] | null {
    return this.deps.links.kinds(machine) ?? this.file.kinds(machine);
  }

  /** Whether `machine`'s copy of `kind` is what the Mac sends now. */
  shows(machine: string, kind: string): boolean {
    return this.sends(machine)?.includes(kind) ?? true;
  }

  record(machine: string, kind: string, id: string): StoreRead | undefined {
    return this.copy.records(machine, kind).find((r) => r.envelope.id === id);
  }

  async press(input: StoreActInput): Promise<Pressed> {
    const no = (message: string): Pressed => ({ sent: 'no', message });
    const { machine, kind, record, lines } = input;
    if (machine === this.deps.local) return no('This is this Mac’s own: nothing was sent to the hub.');
    if (!KINDS.includes(kind) || !isPressLines(lines)) return no('Not an act this build sends: nothing was sent.');
    if (this.connection.state !== 'up') return no(this.connection.state === 'down' && this.connection.cause === 'clock' ? CLOCK_OFF : NOT_CONNECTED);
    const entry = this.copy.machines().find((m) => m.ref === machine)?.kinds.find((k) => k.kind === kind);
    if (entry === undefined || !entry.status.on || entry.status.readOnly || !this.shows(machine, kind)) return no('That Mac takes no acts on this now: nothing was sent.');
    if (this.record(machine, kind, record) === undefined) return no('This is no longer in that Mac’s copy: nothing was sent.');
    const act: PressAct = { ...input, bytes: [...input.bytes] };
    const pressed = await this.acts.press(act);
    const key = this.#keys.get(act);
    if (key !== undefined) {
      if (pressed.sent === 'unknown') this.#unknown.add(key);
      this.#sending.delete(key);
      if (pressed.sent === 'no') this.file.drop(key); // the window that pressed is told now, its note still in its field
      this.judge();
    }
    return pressed.sent === 'no' && this.connection.state === 'down' && this.connection.cause === 'clock' ? no(CLOCK_OFF) : pressed;
  }

  /** `pressing`'s `before`: the act is on the disk before anything of it leaves. */
  async #keep(press: string, act: PressAct): Promise<void> {
    if (act.record === null) throw new Error('an act names its record');
    this.#keys.set(act, press);
    this.#sending.add(press);
    const { machine, kind, record, lines } = act;
    const name = this.copy.machines().find((m) => m.ref === machine)?.name ?? machine;
    try {
      await this.file.add({ press, machine, name, kind, record, title: taskOf(this.record(machine, kind, record)).title, lines, at: new Date(this.now()).toISOString() });
    } catch (error) {
      this.deps.log(`an act could not be kept: ${(error as Error).message}`);
      throw new Error('This Mac could not keep a note of the act: nothing was sent.', { cause: error });
    }
  }

  // ---- What became of each act ---------------------------------------------------------------------------------------

  /**
   * Settles each kept act whose end is known: one applied, taken back, or answered in words this build does not read
   * (which its card draws) is forgotten; one refused is told. One the hub knows nothing of is asked for by its key, once
   * its Mac's records are read, and a miss there is an act not applied, told unless its record is closed already.
   */
  judge(): void {
    if (this.#over || !this.copy.rostered()) return;
    for (const act of this.file.acts()) {
      if (this.untold.has(act.press) || this.#sending.has(act.press)) continue;
      const fate = this.copy.fate(act.machine, act.press);
      if (fate?.state === 'answered') this.#end(act, fate);
      else if (fate === null && !this.#unknown.has(act.press)) this.#ask(act);
    }
  }

  #end(act: KeptAct, fate: Extract<PressFate, { state: 'answered' }>): void {
    if (('end' in fate && fate.end === 'cancelled') || endOf(act.kind, act, fate) !== 'refused') return this.file.drop(act.press);
    this.#tell(act, fate);
  }

  #tell(act: KeptAct, fate: StoreUntold['fate']): void {
    this.untold.set(act.press, { ...act, fate });
    this.on.changed();
  }

  #ask(act: KeptAct): void {
    if (this.#asking.has(act.press)) return;
    const machine = this.copy.machines().find((m) => m.ref === act.machine);
    // Its Mac left the org, and what the hub held of it with it.
    if (machine === undefined) return this.#tell(act, null);
    if (machine.store && !machine.indexed) return;
    // Whether the record is closed is read from the copy, which must be whole; a kind no longer listed never will be.
    const lists = machine.kinds.some((k) => k.kind === act.kind);
    if (lists && !this.copy.read(act.machine, act.kind)) return;
    const age = this.now() - Date.parse(act.at);
    if (age >= 0 && age < MISS_COUNTS_MS) return this.#judgeIn(MISS_COUNTS_MS - age);
    this.#asking.add(act.press);
    void this.client
      .fate(act.machine, act.press)
      .then(
        (view) => {
          this.#asking.delete(act.press);
          if (!this.#over) this.copy.noteFate(act.machine, view);
        },
        (error: unknown) => {
          this.#asking.delete(act.press);
          if (this.#over) return;
          if (!(error instanceof StoreRefused && error.error === 'not-found')) return this.#judgeIn(FATE_RETRY_MS);
          const { state } = taskOf(this.record(act.machine, act.kind, act.record));
          if (state !== '' && state !== 'open') this.file.drop(act.press);
          else this.#tell(act, null);
        },
      );
  }

  #judgeIn(ms: number): void {
    if (this.#judgeAt !== null) return;
    this.#judgeAt = setTimeout(() => {
      this.#judgeAt = null;
      this.judge();
    }, ms);
    (this.#judgeAt as { unref?: () => void }).unref?.();
  }

  told(press: string): void {
    if (!this.untold.delete(press)) return;
    this.file.drop(press);
    this.on.changed();
  }

  // ---- What a window reads -------------------------------------------------------------------------------------------

  machines(): WindowMachine[] {
    return this.copy.machines().flatMap((machine) => {
      if (!machine.store) return [];
      const { ref, name, store, heard, silent, indexed } = machine;
      const kinds = machine.kinds.map((entry) => {
        const { kind } = entry;
        return { ...standingOf(entry), status: this.shows(ref, kind) ? entry.status : { ...entry.status, on: false }, loading: !this.copy.read(ref, kind), presses: this.copy.presses(ref, kind) };
      });
      return [{ ref, name, store, heard, silent, indexed, kinds }];
    });
  }

  /** The records a window is shown of `kind`: none of a kind the Mac does not send now. */
  records(machine: string, kind: string): StoreRead[] {
    return this.shows(machine, kind) ? this.copy.records(machine, kind) : [];
  }

  /** Keeps what each linked Mac says it sends, for when its link is down. */
  hearLinks(): void {
    for (const { ref } of this.copy.machines()) {
      const kinds = this.deps.links.kinds(ref);
      if (kinds !== null) this.file.heard(ref, kinds);
    }
  }

  start(): void {
    this.copy.start();
  }

  stop(): void {
    this.#over = true;
    if (this.#judgeAt !== null) clearTimeout(this.#judgeAt);
    this.copy.stop();
  }
}

export function createStore(deps: StoreDeps): Store {
  const log = (line: string) => deps.log(`[store] ${line}`);
  const inner: StoreDeps = { ...deps, log };
  let run: Run | null = null;
  /** What the run in place, or being made, was made for. */
  let made: string | null = null;
  /** The hub said this device is gone: nothing begins before the session changes. */
  let parked = false;
  let closed = false;
  /** The file's work, one step at a time: opened, erased, opened again. */
  let filing: Promise<void> = Promise.resolve();

  // ---- To the windows ------------------------------------------------------------------------------------------------

  let n = 0;
  let asked = false;
  let queued = false;
  let toldConnection = JSON.stringify({ state: 'off' });
  let toldMachines = '[]';
  let toldUntold = '[]';
  let toldRecords = new Map<string, Told>();

  const connection = (): StoreConnection => run?.connection ?? (made === null ? { state: 'off' } : { state: 'connecting' });

  /** Every list of records a window is shown, by machine and kind. */
  function lists(machines: WindowMachine[]): Array<{ machine: string; kind: string; records: StoreRead[] }> {
    return machines.flatMap((m) => m.kinds.map((k) => ({ machine: m.ref, kind: k.kind, records: run!.records(m.ref, k.kind) })));
  }

  /** What moved since the windows were told last, taken as told; null where nothing did. */
  function moved(): StoreChange | null {
    const change: StoreChange = { n: n + 1 };
    let any = false;
    const standing = connection();
    const machines = run?.machines() ?? [];
    const untold = run === null ? [] : [...run.untold.values()];
    const texts = [JSON.stringify(standing), JSON.stringify(machines), JSON.stringify(untold)];
    if (texts[0] !== toldConnection) [toldConnection, change.connection, any] = [texts[0]!, standing, true];
    if (texts[1] !== toldMachines) [toldMachines, change.machines, any] = [texts[1]!, machines, true];
    if (texts[2] !== toldUntold) [toldUntold, change.untold, any] = [texts[2]!, untold, true];
    const next = new Map<string, Told>();
    const records: NonNullable<StoreChange['records']> = [];
    for (const { machine, kind, records: now } of lists(machines)) {
      const before = toldRecords.get(at(machine, kind)) ?? new Map<string, string>();
      const digests: Told = new Map(now.map((r) => [r.envelope.id, r.digest]));
      const put = now.filter((r) => before.get(r.envelope.id) !== r.digest);
      const drop = [...before.keys()].filter((id) => !digests.has(id));
      if (put.length > 0 || drop.length > 0) records.push({ machine, kind, put, drop });
      next.set(at(machine, kind), digests);
    }
    // A kind its machine no longer lists: its records go though the machine stays.
    for (const [key, before] of toldRecords) {
      const [machine, kind] = key.split('\n') as [string, string];
      if (!next.has(key) && before.size > 0 && machines.some((m) => m.ref === machine)) records.push({ machine, kind, put: [], drop: [...before.keys()] });
    }
    toldRecords = next;
    if (records.length > 0) [change.records, any] = [records, true];
    if (!any) return null;
    n = change.n;
    return change;
  }

  function flush(): void {
    queued = false;
    if (closed || !asked) return;
    const change = moved();
    if (change !== null) deps.emit(change);
  }

  /** Tells the windows soon: a read settles in several steps, which are one change. */
  function changed(): void {
    if (queued || !asked) return;
    queued = true;
    setTimeout(flush, 0);
  }

  // ---- Its life ------------------------------------------------------------------------------------------------------

  /** Ends the run in place, or being made. The windows are told at once. */
  function end(): Run | null {
    const ended = run;
    run = null;
    made = null;
    if (ended !== null) {
      ended.stop();
      const done = ended.file.close();
      filing = filing.then(() => done); // the next run reads what this one wrote
    }
    changed();
    return ended;
  }

  function erase(ended: Run | null): void {
    const erased = ended?.file.erase();
    filing = filing.then(() => erased ?? deps.files.remove(STORE_ACTS_FILE)).catch((error: unknown) => log(`the kept acts could not be erased: ${(error as Error).message}`));
  }

  function removed(): void {
    log('the hub no longer takes this device');
    parked = true;
    erase(end());
  }

  /** Brings the run in line with the session. */
  function reconcile(): void {
    if (closed) return;
    const signedIn = deps.session.current();
    if (signedIn === null || signedIn.hub === null) {
      const ended = end();
      // Signed out, or removed by a verified state: nothing of it stays. With the hub's sign-in ended the acts do.
      if (signedIn === null && deps.standing() === 'out') erase(ended);
      return;
    }
    const key = keyOf(signedIn);
    if (made === key || parked) return;
    end();
    made = key;
    changed();
    const { org, member, device } = signedIn.identity;
    filing = filing
      .then(async () => {
        if (closed || made !== key || run !== null) return;
        const file = await ActsFile.open(deps.files, { org, member, device }, log);
        if (closed || made !== key || run !== null) return;
        const next = new Run(key, signedIn, file, inner, { changed, removed });
        run = next;
        next.start();
        changed();
      })
      .catch((error: unknown) => log(`the store’s client could not start: ${(error as Error).message}`));
  }

  const offSession = deps.session.onChanged(() => {
    parked = false;
    reconcile();
  });
  const offLinks = deps.links.onChanged(() => {
    if (run === null) return;
    run.hearLinks();
    changed();
  });
  const offWake = deps.wake?.onWake(({ sleptMs }) => {
    if (sleptMs >= WAKE_DROP_MS) run?.copy.woke();
    else void run?.copy.refresh();
  });
  void deps.loaded.then(reconcile, reconcile);

  return {
    held() {
      if (!asked) {
        asked = true;
        moved();
      } else {
        // What moved and is not told yet goes to the windows first, so the whole is what the last number says.
        flush();
      }
      const machines = run?.machines() ?? [];
      return { n, connection: connection(), machines, records: lists(machines), untold: run === null ? [] : [...run.untold.values()] };
    },
    press: async (act) => (run === null ? { sent: 'no', message: SIGNED_OUT } : run.press(act)),
    again: (press) => run?.acts.again(press),
    async cancel(machine, press) {
      await run?.acts.cancelPress(machine, press);
    },
    async file({ machine, kind, record, sha256, offset }) {
      const named = run?.record(machine, kind, record)?.envelope.bytes.find((b) => b.sha256 === sha256);
      if (run === null || named === undefined || !run.shows(machine, kind) || offset >= named.size) return { ok: false, why: 'gone' };
      try {
        const content = await run.client.fileBytes(machine, sha256, { kind, record }, { offset, length: Math.min(ATTACHED_PAGE_BYTES, named.size - offset) });
        return { ok: true, type: named.type, bytes: named.size, content };
      } catch (error) {
        return { ok: false, why: error instanceof StoreRefused && error.error === 'not-found' ? 'gone' : 'failed' };
      }
    },
    told: (press) => run?.told(press),
    async close() {
      if (closed) return;
      closed = true;
      offSession();
      offLinks();
      offWake?.();
      end();
      await filing;
    },
  };
}
