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
// - An act is written to the file (./acts-file.ts) before it is sent, and this is the one keeper of its words. It leaves
//   the file when it is applied. One that ended any other way and still has something for the person (refused, answered in
//   words this build does not read, or taken back here with a note) is `untold`: a window is given it with its lines, after
//   a reload too, until one says that it showed it or put the note back (`told`), and none is given it from then on. The
//   retries of an act of unknown arrival live here, with the run.
// - The words of an act taken back return to the device it was taken back on, and to no other. So the act is marked in the
//   file, or written there where it was pressed elsewhere or before a sign-out, before the cancel leaves; and one the file
//   holds that another device took back is forgotten.
//
// A kind a Mac does not say, over its link, that it sends reads as switched off there, whatever its copy says (section
// 5): a Mac put back to a build that sends nothing leaves its last copy at the hub. Its last word stands while the link
// is down; a Mac never heard over the link is taken at its copy's word.
//
// Electron-free, and no text of a record or an act is logged.
import { isPressLines, isStoreStub, STORE_CLOCK_MS, STORE_KINDS, type PressFate, type PressLine, type StoreIndexKind, type StoreRead } from '../../../apps/org-protocol/src/index.ts';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { copiedQuestions, questionsNamed } from '@shared/attention/copied';
import { questionOfItem } from '@shared/attention/sheet-item';
import type { StorePress } from '@shared/store-host/host';
import { StoreClient, StoreRefused } from '@shared/store-client/client';
import { LiveCopy, READ_RETRY_MAX_MS, READ_RETRY_MS, type CopiedPress } from '@shared/store-client/copy';
import type { KindStanding } from '@shared/store-client/parts';
import { pressing, refusalWords, type PressAct, type Pressing } from '@shared/store-client/press';
import type { StoreChange, StoreConnection, StoreHeld, StorePressed, StoreUntold, WindowMachine } from '@shared/store-client/window';
import { readsVerdict } from '@shared/sheet/model';
import { questionLine } from '@shared/sheet/store';
import { receiptOf } from '@shared/task-board/presses';
import type { BoardActLine } from '@shared/task-board/model';
import { WAKE_DROP_MS, type WakeSource } from '../net/wake';
import type { WebSocketLike } from '../org/registry-feed';
import type { OrgSession, SignedIn } from '../org/session';
import type { OrgTiming } from '../org/timing';
import { ActsFile, type ActsFiles, type KeptAct } from './acts-file';
import { signedTransport, type Unusable } from './transport';

/** The kinds the app reads and presses. */
export const KINDS: readonly string[] = [STORE_KINDS.task, STORE_KINDS.question];

export const NOT_CONNECTED = 'Not connected to the hub: nothing was sent.';
export const SIGNED_OUT = 'Signed out: nothing was sent.';
export const CLOCK_OFF = 'This Mac’s clock is off, so the hub takes nothing from it: nothing was sent.';

/** How long after an act a miss by its key is not yet the hub's last word: it may be taken for `STORE_CLOCK_MS` of the
 * hub's clock, which may itself be that far from this Mac's. */
export const MISS_COUNTS_MS = 2 * STORE_CLOCK_MS;
/** How long a refused act waits for the window that pressed to say it showed the refusal, before it is told to all. */
export const REFUSAL_SHOWN_MS = 5_000;

export type StorePage = { ok: true; type: string; bytes: number; content: Uint8Array } | { ok: false; why: 'gone' | 'failed' };
export type StoreActInput = { machine: string; kind: string; record: string; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: string[]; tried?: true };

export type StoreDeps = {
  session: OrgSession;
  /** Whether this device is known to be in the org: `out` once it is known to be signed out or removed, or the hub admits
   * the member no more; `unknown` while
   * the session is still being read from the disk, or is being made. */
  standing(): 'in' | 'out' | 'unknown';
  /** Resolved once the session has been read from the disk. */
  loaded: Promise<void>;
  /** This Mac's ref, whose records are never read. */
  local: string;
  files: ActsFiles;
  wake?: Pick<WakeSource, 'onWake'>;
  /** What each Mac says over its link: the kinds it sends, null while no link to it stands; the Macs
   * there are links to, whatever the hub knows; whether its tasks cannot be read there (its sminos away), and when they
   * last could (null: not known); and that some of it moved. */
  links: { linked(): readonly string[]; kinds(machine: string): readonly string[] | null; unread(machine: string): { since: string | null } | null; onChanged(listener: () => void): () => void };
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

/** An act kept and not settled, as main's own readers take it. `sending`: it is on its way now, so nothing is known of it. */
export type StandingAct = KeptAct & { sending: boolean };

/** What main itself reads of the store (./waits.ts), of what a window is given. */
export interface StoreReading {
  connection(): StoreConnection;
  machines(): WindowMachine[];
  records(machine: string, kind: string): StoreRead[];
  acts(): StandingAct[];
  /** Something of it moved. */
  onChanged(listener: () => void): () => void;
}

export interface Store extends StoreReading {
  /** What a window is given: the whole, under the number of the last change. */
  held(): StoreHeld;
  press(act: StoreActInput): Promise<StorePressed>;
  again(press: string): void;
  cancel(machine: string, press: string): Promise<void>;
  /** One page of a file a record names, from `offset`, at most `ATTACHED_PAGE_BYTES`. */
  file(input: { machine: string; kind: string; record: string; sha256: string; offset: number }): Promise<StorePage>;
  /** A window has shown that this act was not applied, or put its note back; false where it was not this word that let the
   * act go, as another window's had. */
  told(press: string): boolean;
  /** `tried`: this act's lines are about to go over its Mac's link as well, so a Take back must withdraw them there too.
   * `over`: the link said what became of them, so nothing of it is under way, and what the hub says later is not told. */
  note(press: string, note: 'tried' | 'over'): Promise<void>;
  /** A picture of an answer to `machine`, sent up before the press that names it by its hash. */
  upload(machine: string, bytes: Uint8Array): Promise<StoreUploaded>;
  close(): Promise<void>;
}
export type StoreUploaded = { ok: true; sha256: string } | { ok: false; message: string };

/** What windows were told of one machine and kind's records: each one's digest. */
type Told = Map<string, string>;
const at = (machine: string, kind: string) => `${machine}\n${kind}`;

/** What became of an answered act: `applied`, `refused`, `open` (its Mac has it, and says later what came of it), or
 * `unread`, an answer this build does not read. */
function endOf(kind: string, act: Pick<KeptAct, 'press' | 'record' | 'lines'>, fate: Extract<PressFate, { state: 'answered' }>): 'applied' | 'refused' | 'open' | 'unread' {
  if (!('receipt' in fate)) return 'refused';
  if (kind === STORE_KINDS.question) {
    const { sheet } = fate.receipt as { sheet?: unknown };
    if (sheet === 'fell-back' || sheet === 'none') return 'refused';
    if (sheet !== 'appended') return 'unread';
    // One step of the session reads every line of a Send, so its lines are judged together, once each has its verdict.
    const words = act.lines.map((line) => (Object.hasOwn(fate.verdicts, line.key) ? fate.verdicts[line.key]!.verdict : null));
    if (words.includes(null)) return 'open';
    if (!words.every(readsVerdict)) return 'unread';
    return words.every((word) => word === 'applied' || word === 'retracted') ? 'applied' : 'refused';
  }
  if (kind !== STORE_KINDS.task) return 'unread';
  const press: StorePress<BoardActLine> = { key: act.press, record: act.record, recorded: null, lines: act.lines as unknown as BoardActLine[], standing: fate };
  const verdict = receiptOf(press);
  if (verdict === null) return 'unread';
  // a Move to Open of a task that came back by itself meanwhile did all it was for, as its card reads it
  return verdict.verdict === 'applied' || (verdict.act === 'undefer' && verdict.verdict === 'open') ? 'applied' : 'refused';
}

/** Whether a line of an act taken back holds what the person wrote or chose, which goes back to them: a note, a day; an
 * answer's text, choices or pictures. */
const carriesWords = ({ lines }: Pick<KeptAct, 'lines'>): boolean =>
  lines.some((line) => [line.text, line.until].some((words) => typeof words === 'string' && words !== '') || [line.picks, line.images].some((chosen) => Array.isArray(chosen) && chosen.length > 0));

const taskOf = (read: StoreRead | undefined): { title: string; state: string } => {
  const body: unknown = read === undefined ? undefined : isStoreStub(read.body) ? read.body : (read.body as { task?: unknown }).task;
  const { title, state } = (typeof body === 'object' && body !== null ? body : {}) as { title?: unknown; state?: unknown };
  return { title: typeof title === 'string' ? title : '', state: typeof state === 'string' ? state : '' };
};

/** What a kept act is told by: a task's title, or the first question a Send answers. */
function titleOf(kind: string, read: StoreRead | undefined, lines: readonly PressLine[]): string {
  if (kind !== STORE_KINDS.question) return taskOf(read).title;
  const model = read === undefined ? null : (copiedQuestions(read)?.model ?? null);
  const named = new Set(questionsNamed(lines).values());
  const question = model?.open.find((q) => named.has(q.id));
  return question === undefined ? '' : questionLine(question);
}

/** Whether what `act` was for is settled in the copy, so that nothing is lost where the act never arrived: a closed task;
 * a Send none of whose questions waits now, or a take back alone, which holds no words of the owner's. `whole`: the kind's
 * records are all read, so that a sheet missing from them has nothing left to say. */
function settledBeside(act: KeptAct, read: StoreRead | undefined, whole: boolean): boolean {
  if (act.kind !== STORE_KINDS.question) {
    const { state } = taskOf(read);
    return state !== '' && state !== 'open';
  }
  const named = [...questionsNamed(act.lines).values()];
  if (named.length === 0) return true;
  if (read === undefined) return whole;
  const word = copiedQuestions(read)?.word;
  return word !== undefined && !word.items.some((item) => named.includes(questionOfItem(item.id)!.questionId));
}

/** An index's entry less the records it names, which are the copy's to reconcile by: a window is sent the records. */
function standingOf(entry: StoreIndexKind): KindStanding {
  const standing: Record<string, unknown> = { ...entry };
  delete standing.form;
  delete standing.records;
  delete standing.streams;
  delete standing.private;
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
  /** Acts being taken back: the cancel is `out`, or `failed` and the hub's word on it is still to be had. */
  readonly #cancelling = new Map<string, 'out' | 'failed'>();
  /** Presses being sent now, and those of unknown arrival this run can send again: neither is judged by a miss. */
  readonly #sending = new Set<string>();
  readonly #unknown = new Set<string>();
  readonly #keys = new WeakMap<PressAct, string>();
  /** Refused as they came in, their window not heard yet. */
  readonly #refused = new Set<string>();
  /** Acts whose fate is being asked for by the key, or waits to be asked for again. */
  readonly #asking = new Set<string>();
  readonly #askWaits = new Map<string, number>();
  /** Acts the hub knew nothing of: `early` where it might yet have taken one, `last` where not. */
  readonly #missed = new Map<string, 'early' | 'last'>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  #over = false;

  constructor(
    readonly key: string,
    signedIn: SignedIn,
    readonly file: ActsFile,
    private readonly deps: StoreDeps,
    /** `offered`: this act is given to a window as one not applied, which alone it may say it told. `removed` is told also
     * by an answer that comes after the run's end. */
    private readonly on: { changed(): void; removed(): void; offered(press: string): void },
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
      this.judge();
      // A Mac the hub's list does not name has left the org, unless a link to it says the list is behind.
      if (this.copy.rostered()) file.only(new Set([...this.copy.machines().map((m) => m.ref), ...deps.links.linked()]));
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

  #clockOff(): boolean {
    return this.connection.state === 'down' && this.connection.cause === 'clock';
  }

  #removed(): void {
    this.on.removed();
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

  async press(input: StoreActInput): Promise<StorePressed> {
    const no = (message: string): StorePressed => ({ sent: 'no', message });
    const { machine, kind, record, lines } = input;
    if (machine === this.deps.local) return no('This is this Mac’s own: nothing was sent to the hub.');
    if (!KINDS.includes(kind) || !isPressLines(lines)) return no('Not an act this build sends: nothing was sent.');
    if (this.connection.state !== 'up') return no(this.#clockOff() ? CLOCK_OFF : NOT_CONNECTED);
    const entry = this.copy.machines().find((m) => m.ref === machine)?.kinds.find((k) => k.kind === kind);
    if (entry === undefined || !entry.status.on || entry.status.readOnly || !this.shows(machine, kind)) return no('That Mac takes no acts on this now: nothing was sent.');
    if (this.record(machine, kind, record) === undefined) return no('This is no longer in that Mac’s copy: nothing was sent.');
    const act: PressAct = { ...input, bytes: [...input.bytes] };
    const pressed = await this.acts.press(act);
    const key = this.#keys.get(act);
    if (key !== undefined) {
      if (pressed.sent === 'unknown') this.#unknown.add(key);
      this.#sending.delete(key);
      this.on.changed();
      if (pressed.sent === 'no') {
        this.#refuse(key);
        return { sent: 'no', message: this.#clockOff() ? CLOCK_OFF : pressed.message, press: key };
      }
      this.judge();
    }
    return pressed;
  }

  /** An act the hub refused as it came in is the pressing window's to show, which says so (`told`). One that has not, as a
   * window closed meanwhile cannot, leaves it to be told as any other. */
  #refuse(press: string): void {
    this.on.offered(press);
    if (this.#over) return; // it stays in the file, if that stays
    this.#refused.add(press);
    this.#after(REFUSAL_SHOWN_MS, () => {
      const act = this.file.acts().find((a) => a.press === press);
      if (this.#refused.delete(press) && act !== undefined) this.#tell(act, null);
    });
  }

  /** `pressing`'s `before`: the act is on the disk before anything of it leaves. */
  async #keep(press: string, act: PressAct): Promise<void> {
    if (act.record === null) throw new Error('an act names its record');
    this.#keys.set(act, press);
    this.#sending.add(press);
    const { machine, kind, record, lines } = act;
    try {
      await this.file.add(this.#actOf({ press, machine, kind, record, lines, at: new Date(this.now()).toISOString(), ...(act.tried && { tried: true as const }) }));
    } catch (error) {
      this.deps.log(`an act could not be kept: ${(error as Error).message}`);
      throw new Error('This Mac could not keep a note of the act: nothing was sent.', { cause: error });
    }
    this.on.changed(); // it is on its way
  }

  /** An act as the file keeps it, with its Mac's name and its record's title as they are now. */
  #actOf(act: Omit<KeptAct, 'name' | 'title' | 'back'>): KeptAct {
    const name = this.copy.machines().find((m) => m.ref === act.machine)?.name ?? act.machine;
    return { ...act, name, title: titleOf(act.kind, this.record(act.machine, act.kind, act.record), act.lines) };
  }

  /** Takes a press back, whoever made it and wherever. The hub erases its words with it, so they are on this device's disk
   * before the cancel leaves; where they cannot be, none is sent. */
  async cancel(machine: string, press: string): Promise<void> {
    this.#cancelling.set(press, 'out');
    try {
      await this.#keepBack(machine, press);
    } catch (error) {
      this.#cancelling.delete(press);
      this.deps.log(`an act to take back could not be kept: ${(error as Error).message}`);
      throw new Error('This Mac could not keep a note of the act: it was not taken back.', { cause: error });
    }
    try {
      await this.acts.cancelPress(machine, press);
      this.#cancelling.delete(press);
    } catch (error) {
      this.#cancelling.set(press, 'failed'); // the hub may have had it all the same
      throw error;
    } finally {
      this.judge();
    }
  }

  async #keepBack(machine: string, press: string): Promise<void> {
    const kept = this.file.acts().find((act) => act.press === press);
    if (kept !== undefined) return carriesWords(kept) ? this.file.takingBack(press) : undefined;
    for (const kind of KINDS) {
      const found = this.copy.presses(machine, kind).find((held) => held.key === press);
      if (found === undefined || found.standing.state === 'answered') continue;
      const { record, lines, recorded } = found;
      if (record === null || lines === null || !carriesWords({ lines })) return;
      await this.file.add({ ...this.#actOf({ press, machine, kind, record, lines, at: recorded ?? new Date(this.now()).toISOString() }), back: 'added' });
      return;
    }
  }

  // ---- What became of each act ---------------------------------------------------------------------------------------

  /**
   * Settles each kept act whose end is known: one applied, or taken back elsewhere or with nothing written or chosen in it,
   * is forgotten; one its Mac has and has not judged yet stays; any other is told. One the copy knows nothing of is asked
   * for by its key, whatever else reads, and a miss there is an act not applied, told unless its record is closed already.
   * One whose cancel failed is asked for too, since the hub may have had it. One marked as taken back that still stands was
   * not.
   */
  judge(): void {
    if (this.#over || !this.copy.rostered()) return;
    for (const act of this.file.acts()) {
      if (this.untold.has(act.press) || this.#refused.has(act.press)) continue;
      const fate = this.copy.fate(act.machine, act.press);
      // Its Mac may have answered before the hub's own answer to the sending of it is here.
      if (fate?.state === 'answered') this.#end(act, fate);
      else if (this.#cancelling.get(act.press) === 'failed') this.#ask(act);
      else if (fate === null && !this.#sending.has(act.press) && !this.#unknown.has(act.press)) this.#ask(act);
      else if (fate !== null && !this.#cancelling.has(act.press)) this.file.notTakenBack(act.press);
    }
  }

  #end(act: KeptAct, fate: Extract<PressFate, { state: 'answered' }>): void {
    const cancelled = 'end' in fate && fate.end === 'cancelled';
    // One kept only to be taken back, which its Mac answered first, is not this device's to tell.
    if (cancelled ? act.back === undefined || !carriesWords(act) : act.back === 'added') return this.file.drop(act.press);
    const end = cancelled ? 'refused' : endOf(act.kind, act, fate);
    if (end === 'open') return;
    if (end === 'applied') return this.file.drop(act.press);
    this.#tell(act, fate);
  }

  #tell(act: KeptAct, fate: StoreUntold['fate']): void {
    const kept = this.file.acts().find((a) => a.press === act.press);
    if (kept === undefined) return; // told meanwhile
    if (kept.over) return this.file.drop(act.press); // the sheet had it from the Mac's link
    const told = { ...act, fate };
    delete told.back; // the file's own
    this.untold.set(act.press, told);
    this.on.offered(act.press);
    this.on.changed();
  }

  #ask(act: KeptAct): void {
    const { press } = act;
    if (this.#asking.has(press)) return;
    const miss = this.#missed.get(press);
    if (miss === 'last') return this.#miss(act);
    const machine = this.copy.machines().find((m) => m.ref === act.machine);
    // Its Mac left the org, and what the hub held of it with it.
    if (machine === undefined) return this.#tell(act, null);
    const left = this.#early(act);
    if (miss === 'early' && left > 0) return this.#judgeIn(left);
    this.#asking.add(press);
    this.client.fate(act.machine, press).then(
      (view) => {
        this.#asking.delete(press);
        if (this.#over) return;
        if (this.#cancelling.get(press) === 'failed') this.#cancelling.delete(press);
        this.copy.noteFate(act.machine, view);
      },
      (error: unknown) => {
        if (this.#over) return;
        if (error instanceof StoreRefused && error.error === 'not-found') {
          this.#asking.delete(press);
          this.#missed.set(press, left > 0 ? 'early' : 'last');
          return this.judge();
        }
        // Not read: asked for again as any failed read is.
        const wait = this.#askWaits.get(press) ?? READ_RETRY_MS;
        this.#askWaits.set(press, Math.min(2 * wait, READ_RETRY_MAX_MS));
        this.#after(wait, () => {
          this.#asking.delete(press);
          this.judge();
        });
      },
    );
  }

  /** How long the hub might yet take `act`, by this Mac's clock. */
  #early(act: KeptAct): number {
    const age = this.now() - Date.parse(act.at);
    return age >= 0 ? Math.max(0, MISS_COUNTS_MS - age) : 0;
  }

  /** The hub knows nothing of `act` and will not: told, or forgotten where its record is closed, which is judged by the
   * record, or by its absence once its kind is read whole. */
  #miss(act: KeptAct): void {
    const record = this.record(act.machine, act.kind, act.record);
    const machine = this.copy.machines().find((m) => m.ref === act.machine);
    if (record === undefined) {
      if (machine?.store && (!machine.indexed || (machine.kinds.some((k) => k.kind === act.kind) && !this.copy.read(act.machine, act.kind)))) return;
    }
    const whole = machine?.kinds.some((k) => k.kind === act.kind && k.status.on) === true && this.copy.read(act.machine, act.kind);
    if (settledBeside(act, record, whole)) this.file.drop(act.press);
    else this.#tell(act, null);
  }

  #judging = false;
  #judgeIn(ms: number): void {
    if (this.#judging) return;
    this.#judging = true;
    this.#after(ms, () => {
      this.#judging = false;
      this.judge();
    });
  }

  /** Runs `then` in `ms`, unless the run ends first. */
  #after(ms: number, then: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      then();
    }, ms);
    this.#timers.add(timer);
    timer.unref();
  }

  /** A window has told of this act; the file forgets it beside this (`createStore`'s `told`). */
  told(press: string): void {
    this.#refused.delete(press);
    if (this.untold.delete(press)) this.on.changed();
  }

  async note(press: string, note: 'tried' | 'over'): Promise<void> {
    await this.file.note(press, note);
    this.on.changed();
  }

  /** This device's acts not settled, each with whether it is on its way now. One refused as it came in is none. */
  standing(): StandingAct[] {
    return this.file.acts().flatMap((act) => (act.back === 'added' || this.#refused.has(act.press) || this.untold.has(act.press) ? [] : [{ ...act, sending: this.#sending.has(act.press) }]));
  }

  async upload(machine: string, bytes: Uint8Array): Promise<StoreUploaded> {
    if (this.connection.state !== 'up') return { ok: false, message: this.#clockOff() ? CLOCK_OFF : NOT_CONNECTED };
    try {
      return { ok: true, sha256: await this.acts.upload(machine, bytes) };
    } catch (error) {
      return { ok: false, message: refusalWords(error) };
    }
  }

  // ---- What a window reads -------------------------------------------------------------------------------------------

  machines(): WindowMachine[] {
    const acts = new Map(this.file.acts().flatMap((act) => (act.back === 'added' ? [] : [[act.press, act] as const])));
    /** The copy's presses, a sheet's that are of this device's kept acts said to be so, with their lines. */
    const pressesOf = (ref: string, kind: string): CopiedPress[] =>
      this.copy.presses(ref, kind).map((press) => {
        const act = kind === STORE_KINDS.question ? acts.get(press.key) : undefined;
        return act === undefined || act.machine !== ref ? press : { ...press, lines: press.lines ?? act.lines, mine: true, ...(act.tried && { tried: true as const }), ...(act.over && { over: true as const }) };
      });
    return this.copy.machines().flatMap((machine) => {
      if (!machine.store) return [];
      const { ref, name, store, heard, silent, indexed } = machine;
      const kinds = machine.kinds.map((entry) => {
        const { kind } = entry;
        const unread = kind === STORE_KINDS.task ? this.deps.links.unread(ref) : null;
        return { ...standingOf(entry), ...(unread !== null && { unread }), status: this.shows(ref, kind) ? entry.status : { ...entry.status, on: false }, loading: !this.copy.read(ref, kind), presses: pressesOf(ref, kind).filter((press) => this.#gives(kind, press)) };
      });
      return [{ ref, name, store, heard, silent, indexed, kinds }];
    });
  }

  /** Whether a window is given `press`. One answered and not applied only while it waits to be told: a window opened after
   * that would tell it, and give its note back, again. One applied always, for its card says which act the copy does not
   * show yet; and one whose lines the hub does not give, whoever pressed it. Every one on a sheet, whose lines are judged
   * each for itself: an applied line beside a refused one still says that its question waits no more, here (./waits.ts)
   * and on the card, and a window makes no note of one it does not tell (`StorePress.quiet`). */
  #gives(kind: string, { key, record, lines, standing }: CopiedPress): boolean {
    return kind === STORE_KINDS.question || standing.state !== 'answered' || lines === null || this.untold.has(key) || endOf(kind, { press: key, record: record ?? '', lines }, standing) === 'applied';
  }

  /** The records a window is shown of `kind`: none of a kind the Mac does not send now. */
  records(machine: string, kind: string): StoreRead[] {
    return this.shows(machine, kind) ? this.copy.records(machine, kind) : [];
  }

  start(): void {
    this.copy.start();
  }

  stop(): void {
    this.#over = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    this.copy.stop();
  }
}

export function createStore(deps: StoreDeps): Store {
  const log = (line: string) => deps.log(`[store] ${line}`);
  const inner: StoreDeps = { ...deps, log };
  let run: Run | null = null;
  /** What the run in place, or being made, was made for. */
  let made: string | null = null;
  /** The hub said this device is gone: nothing begins, and nothing is kept, before the session changes and has a hub to ask
   * again. */
  let parked = false;
  /** Whether the session has been read from the disk: before, that there is none says nothing. */
  let loaded = false;
  let closed = false;
  /** The session `made` was made for. */
  let making: SignedIn | null = null;
  /**
   * What is kept for the signed-in device, over every run it has: the file belongs to the member's device and not to a way
   * to the hub, so a sign-in at the hub that ends, or a file that does not read yet, loses nothing said meanwhile. Until
   * the file is open, what the links say waits here. `offered`: the acts a window was given as not applied, by any run, and
   * so may say it told; no other leaves the file at a window's word.
   */
  let keeping: { owner: string; file: ActsFile | null; heard: Map<string, readonly string[]>; offered: Set<string> } | null = null;
  /** The file's work, one step at a time: opened, erased, opened again. */
  let filing: Promise<void> = Promise.resolve();
  /** The next try at a file that did not read, and its wait. */
  let reopen: NodeJS.Timeout | null = null;
  let reopenMs = READ_RETRY_MS;

  // ---- To the windows ------------------------------------------------------------------------------------------------

  let n = 0;
  let asked = false;
  let queued = false;
  let toldConnection = JSON.stringify({ state: 'off' });
  let toldMachines = '[]';
  let toldUntold = '[]';
  let toldRecords = new Map<string, Told>();

  const connection = (): StoreConnection => {
    if (run === null) return made === null ? { state: 'off' } : { state: 'connecting' };
    if (run.connection.state !== 'down') return run.connection;
    const kinds = run.file.said();
    return kinds.length === 0 ? run.connection : { ...run.connection, kinds };
  };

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

  const listeners = new Set<() => void>();

  function flush(): void {
    queued = false;
    if (closed) return;
    if (asked) {
      const change = moved();
      if (change !== null) deps.emit(change);
    }
    for (const listener of [...listeners]) listener();
  }

  /** Tells the windows soon: a read settles in several steps, which are one change. */
  function changed(): void {
    if (queued || (!asked && listeners.size === 0)) return;
    queued = true;
    setTimeout(flush, 0);
  }

  // ---- Its life ------------------------------------------------------------------------------------------------------

  /** Ends the run in place, or being made. The windows are told at once. */
  function end(): void {
    run?.stop();
    run = null;
    made = null;
    making = null;
    changed();
  }

  /** Lets go of the file, which stays on the disk. */
  function release(): ActsFile | null {
    if (reopen !== null) clearTimeout(reopen);
    reopen = null;
    const file = keeping?.file ?? null;
    keeping = null;
    return file;
  }

  function erase(): void {
    const erased = release()?.erase();
    filing = filing.then(() => erased ?? ActsFile.wipe(deps.files)).catch((error: unknown) => log(`the kept acts could not be erased: ${(error as Error).message}`));
  }

  function leave(): void {
    const left = release()?.close();
    if (left !== undefined) filing = filing.then(() => left); // the next to open it reads what this one wrote
  }

  /** Keeps what each linked Mac says it sends, for when its link is down. */
  function hear(): void {
    if (keeping === null) return;
    for (const machine of deps.links.linked()) {
      const kinds = deps.links.kinds(machine);
      if (kinds === null) continue;
      if (keeping.file === null) keeping.heard.set(machine, kinds);
      else keeping.file.heard(machine, kinds);
    }
  }

  /** Opens the file of the signed-in device, where another's or none is held. */
  function keep({ org, member, device }: SignedIn['identity']): void {
    const owner = JSON.stringify([org, member, device]);
    if (keeping?.owner === owner) return;
    leave();
    const held: NonNullable<typeof keeping> = { owner, file: null, heard: new Map(), offered: new Set() };
    keeping = held;
    hear();
    reopenMs = READ_RETRY_MS;
    const openFile = () => {
      filing = filing
        .then(async () => {
          if (keeping !== held) return;
          const file = await ActsFile.open(deps.files, { org, member, device }, log);
          if (keeping !== held) return;
          held.file = file;
          for (const [machine, kinds] of held.heard) file.heard(machine, kinds);
          begin();
        })
        .catch((error: unknown) => {
          log(`the kept acts do not read, so the store’s client waits: ${(error as Error).message}`);
          if (closed || keeping !== held) return;
          reopen = setTimeout(openFile, reopenMs);
          reopen.unref();
          reopenMs = Math.min(2 * reopenMs, READ_RETRY_MAX_MS);
        });
    };
    openFile();
  }

  /** Begins the run that is to be, once its file is open. */
  function begin(): void {
    if (closed || run !== null || made === null || making === null || keeping === null || keeping.file === null) return;
    const held = keeping;
    run = new Run(made, making, keeping.file, inner, {
      changed,
      // An answer to an ended run counts while the device it was given to still holds the file, and never for the next.
      removed: () => void (keeping === held && removed()),
      offered: (press) => void held.offered.add(press),
    });
    run.start();
    changed();
  }

  function removed(): void {
    log('the hub no longer takes this device');
    parked = true;
    end();
    erase();
  }

  /** Brings the file and the run in line with the session. */
  function reconcile(): void {
    if (closed || !loaded) return;
    const signedIn = deps.session.current();
    // Signed out, removed by a verified state, or admitted by the hub no more (which the session may hear before this
    // client's own feed does): nothing of it stays.
    if (deps.standing() === 'out') {
      end();
      return erase();
    }
    if (parked && !signedIn?.hub) return;
    parked = false;
    if (signedIn !== null) keep(signedIn.identity);
    // With only the hub's sign-in ended the run ends, and what is kept stays.
    if (signedIn === null || signedIn.hub === null) return end();
    const key = keyOf(signedIn);
    if (made === key) return;
    end();
    made = key;
    making = signedIn;
    changed();
    begin();
  }

  const offSession = deps.session.onChanged(reconcile);
  const offLinks = deps.links.onChanged(() => {
    hear();
    changed();
  });
  const offWake = deps.wake?.onWake(({ sleptMs }) => {
    if (sleptMs >= WAKE_DROP_MS) run?.copy.woke();
    else void run?.copy.refresh();
  });
  const read = () => {
    loaded = true;
    reconcile();
  };
  void deps.loaded.then(read, read);

  return {
    connection,
    machines: () => run?.machines() ?? [],
    records: (machine, kind) => run?.records(machine, kind) ?? [],
    acts: () => run?.standing() ?? [],
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    upload: async (machine, bytes) => run?.upload(machine, bytes) ?? { ok: false, message: SIGNED_OUT },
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
      await run?.cancel(machine, press);
    },
    async file({ machine, kind, record, sha256, offset }) {
      const named = run?.record(machine, kind, record)?.envelope.bytes.find((b) => b.sha256 === sha256);
      if (run === null || named === undefined || !run.shows(machine, kind) || offset >= named.size) return { ok: false, why: 'gone' };
      const of = run;
      try {
        const content = await of.client.fileBytes(machine, sha256, { kind, record }, { offset, length: Math.min(ATTACHED_PAGE_BYTES, named.size - offset) });
        if (run !== of) return { ok: false, why: 'gone' }; // the session ended while it was read
        return { ok: true, type: named.type, bytes: named.size, content };
      } catch (error) {
        return { ok: false, why: error instanceof StoreRefused && error.error === 'not-found' ? 'gone' : 'failed' };
      }
    },
    told(press) {
      if (!keeping?.offered.delete(press)) return false;
      run?.told(press);
      keeping.file?.drop(press);
      return true;
    },
    note: async (press, note) => run?.note(press, note),
    async close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      offSession();
      offLinks();
      offWake?.();
      end();
      if (reopen !== null) clearTimeout(reopen);
      // Signed out, or a sign-out under way, which is known before the session tells of it; and never judged before the
      // session has been read, which its own close waits for too.
      await deps.loaded.catch(() => {});
      if (deps.standing() === 'out') erase();
      // A file being opened takes what the links said meanwhile. It is let go once its writes have ended, so a removal the
      // hub answers until then still erases it.
      await filing;
      await keeping?.file?.close();
      release();
      await filing;
    },
  };
}
