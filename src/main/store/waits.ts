// What waits on another Mac that is offline, and which road each of its questions is on (docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 6): the link while the Mac is awake, its copy at the hub while the app shows
// it offline. Main judges it here, once for the badge, the notifier and every window; src/main/lane-b/remote-attention.ts
// hands over what the link says of a machine and says what comes of it.
//
// - While the machine is not shown offline nothing is added, but for a record with a Send of this device's still under way:
//   its sheet stays the store's until each of its presses has the Mac's receipt that the line is in the record, or has
//   ended, for a minute at most (`RETURN_HOLD_MS`). Then what is still only waiting at the hub is taken back, and the
//   sheet and the items are the link's.
// - While it is shown offline, `waitsOfRecord` (src/shared/attention/offline.ts) says of each record which questions wait,
//   and a board item follows the copy Tasks draws. What the copy holds can be answered while the hub is in reach, and for
//   a minute past it (`HUB_OUT_MS`).
// - A question whose answer is under way is in no list, whichever road tells of it.
//
// Electron-free, and it holds no record: everything is read anew from the store and the link's words at each look.
import type { MachineRef } from '@shared/machine/ref';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { RemoteRow } from '@shared/ipc/schema/org';
import { copiedBoardItems, copiedQuestions, QUESTION, questionsNamed, TASK, type CopiedQuestions } from '@shared/attention/copied';
import { taskOfItem } from '@shared/attention/board-item';
import { waitsOfRecord, type LinkWord } from '@shared/attention/offline';
import { questionOfItem } from '@shared/attention/sheet-item';
import { sheetTakes } from '@shared/sheet/store-host';
import type { CopiedPress } from '@shared/store-client/copy';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partCopyOf } from '@shared/store-client/parts';
import type { StandingAct, StoreReading } from './store';

/** How long after a Mac is back a press of this device's without its receipt keeps its sheet from the link. */
export const RETURN_HOLD_MS = 60_000;
/** How long the hub may be out of reach before what only it could answer greys with the rest. */
export const HUB_OUT_MS = 60_000;

/** One machine's attention as the link has it: its items by the row each stands on, and the sheet items no row places. `up`:
 * the link stands and has said, since it last came up, what waits there (or its channel has no feed that would). */
export type LinkSaid = { greyed: boolean; up: boolean; sessions: ReadonlyMap<string, readonly AttentionItem[]>; unplaced: readonly AttentionItem[] };
/** A question record whose sheet the store draws now: its storage session, the row it stands on, the questions the copy
 * still lists that the link's later word settled, and those that wait which only the link has. */
export type StoredSheet = { session: string; row: string; settled: string[]; beside: string[] };
export type Waiting = { sessions: Map<string, AttentionItem[]>; answerable: ReadonlySet<string>; stored: StoredSheet[] };

export interface StoreWaits {
  /** The machine's attention with what the store adds; null where it adds nothing, and the link's stands as it is. */
  over(machine: MachineRef, link: LinkSaid): Waiting | null;
  /** The rows of sessions with something here and no listing of their own, as `over` last found them. */
  rows(): RemoteRow[];
  /** `rows` moved: heard after the look that moved them has ended. */
  onRows(listener: () => void): () => void;
  onChanged(listener: () => void): () => void;
  /** The machine left the roster. */
  forget(machine: MachineRef): void;
  close(): void;
}

export interface StoreWaitsDeps {
  store: StoreReading & { cancel(machine: string, press: string): Promise<void> };
  words(machine: MachineRef): ReadonlyMap<string, LinkWord>;
  onWords(listener: (machine: MachineRef) => void): () => void;
  laneOf(machine: MachineRef, session: string): 'A' | 'B' | null;
  /** The signed-in member, whose rows these are. */
  member(): string | null;
  now?(): number;
  log(line: string): void;
}

/** What is kept of a machine between two looks. */
type Of = {
  /** When it came back, or was first seen awake with something under way; null while its link is not up. */
  back: number | null;
  /** Presses whose minute has passed: their sheets are the link's. */
  released: Set<string>;
  cancelling: Set<string>;
  /** Presses seen not to be in the record yet, so that their receipt is news. */
  open: Set<string>;
  /** Questions answered by a line just put in the record: the link's list may not have heard yet. By item id, until when. */
  landed: Map<string, number>;
  /** Of an answered press: the record's digest as it was when its receipt was first seen. */
  digests: Map<string, string | undefined>;
  /** Every task the copy ever held a record of in this run. */
  tasks: Set<string>;
};

type Under = { act: StandingAct | null; press: CopiedPress | null; record: string; named: string[] };

export function createStoreWaits(deps: StoreWaitsDeps): StoreWaits {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const machines = new Map<MachineRef, Of>();
  const listeners = new Set<() => void>();
  const standIns = new Map<MachineRef, RemoteRow[]>();
  const rowListeners = new Set<() => void>();
  let rowsMoved = false;
  function stand(machine: MachineRef, rows: RemoteRow[]): void {
    if (JSON.stringify(standIns.get(machine) ?? []) === JSON.stringify(rows)) return;
    if (rows.length > 0) standIns.set(machine, rows);
    else standIns.delete(machine);
    if (rowsMoved) return;
    rowsMoved = true;
    queueMicrotask(() => {
      rowsMoved = false;
      if (!closed) for (const listener of [...rowListeners]) listener();
    });
  }
  /** Since when the hub has not answered; null while it does. */
  let out: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = Infinity;
  let closed = false;

  const tell = () => {
    if (closed) return;
    for (const listener of [...listeners]) listener();
  };
  /** Looked at again at `when`: the end of a wait, which no change announces. */
  const again = (when: number) => {
    if (when >= due || closed) return;
    if (timer !== null) clearTimeout(timer);
    due = when;
    timer = setTimeout(() => {
      timer = null;
      due = Infinity;
      tell();
    }, Math.max(0, when - now()) + 1);
    timer.unref();
  };

  const heard = () => {
    const { state } = store.connection();
    if (state === 'up') out = null;
    else out ??= now();
    tell();
  };
  if (store.connection().state !== 'up') out = now();
  const offs = [store.onChanged(heard), deps.onWords(tell)];

  const inReach = (): boolean => {
    if (out === null) return true;
    const until = out + HUB_OUT_MS;
    if (now() >= until) return false;
    again(until);
    return true;
  };

  const ofMachine = (machine: MachineRef): Of => {
    let of = machines.get(machine);
    if (of === undefined) machines.set(machine, (of = { back: null, released: new Set(), cancelling: new Set(), open: new Set(), landed: new Map(), digests: new Map(), tasks: new Set() }));
    return of;
  };

  /** Every press on the machine's questions the copy shows, this device's kept acts among them, each once. */
  function presses(machine: MachineRef): Under[] {
    const shown = store.machines().find((m) => m.ref === machine)?.kinds.find((k) => k.kind === QUESTION)?.presses ?? [];
    const acts = new Map(store.acts().flatMap((act) => (act.machine === machine && act.kind === QUESTION ? [[act.press, act] as const] : [])));
    const all: Under[] = [];
    for (const press of shown) {
      const act = acts.get(press.key) ?? null;
      acts.delete(press.key);
      if (press.record !== null) all.push({ act, press, record: press.record, named: [...questionsNamed(press.lines ?? act?.lines ?? []).values()] });
    }
    for (const act of acts.values()) all.push({ act, press: null, record: act.record, named: [...questionsNamed(act.lines).values()] });
    return all;
  }

  /** Where a press stands: on its way or at the hub or its Mac (`open`), of unknown arrival, in the record, or over. */
  function standing({ press, act }: Under): 'open' | 'unknown' | 'landed' | 'over' {
    if (act?.over) return 'over'; // by the link's word, whatever the hub still says
    if (press === null) return act?.sending === true ? 'open' : 'unknown';
    const { standing: at } = press;
    if (at.state === 'waiting' || at.state === 'handed') return 'open';
    if (at.state === 'unknown') return 'unknown';
    return at.state === 'answered' && 'receipt' in at && at.receipt.sheet === 'appended' ? 'landed' : 'over';
  }

  /** The questions of a press in the record that its lines still speak for: all but one whose line had another verdict than
   * applied. */
  function spokenFor({ press, act, named }: Under): string[] {
    const at = press?.standing;
    if (at?.state !== 'answered' || !('verdicts' in at)) return named;
    return [...questionsNamed(press?.lines ?? act?.lines ?? [])].flatMap(([key, id]) => {
      const verdict = Object.hasOwn(at.verdicts, key) ? at.verdicts[key]!.verdict : undefined;
      return verdict === undefined || verdict === 'applied' ? [id] : [];
    });
  }

  /** Keeps what is news of each press for later looks: one that was not in the record and now is. */
  function follow(of: Of, all: readonly Under[]): void {
    for (const under of all) {
      const key = under.press?.key ?? under.act!.press;
      const at = standing(under);
      if (at === 'open' || at === 'unknown') of.open.add(key);
      else if (of.open.delete(key) && at === 'landed') for (const id of spokenFor(under)) of.landed.set(`${under.record}:${id}`, now() + RETURN_HOLD_MS);
    }
  }

  const rowFor = (machine: MachineRef, { keeper, row }: CopiedQuestions): string => (deps.laneOf(machine, keeper) === 'A' ? keeper : row);

  function offline(machine: MachineRef, link: LinkSaid): Waiting | null {
    const of = ofMachine(machine);
    of.back = null;
    of.released.clear();
    of.cancelling.clear();
    const entry = store.machines().find((m) => m.ref === machine);
    const all = presses(machine);
    follow(of, all);
    const unlisted: RemoteRow[] = [];
    const questions = entry === undefined || !entry.store ? null : partCopyOf(entry, QUESTION);
    const tasks = entry === undefined || !entry.store ? null : partCopyOf(entry, TASK);
    const readsQuestions = questions !== null && questions.on && !questions.gone;
    const readsTasks = tasks !== null && tasks.on && !tasks.gone;
    if (!readsQuestions && !readsTasks) {
      stand(machine, []);
      return null;
    }

    const reachable = inReach();
    const answerable = new Set<string>();
    const stored: StoredSheet[] = [];
    /** What stands in the place of each record's items, and of every board item: by record, then row and items. */
    const instead = new Map<string, { row: string; items: AttentionItem[] }>();

    if (readsQuestions) {
      const words = deps.words(machine);
      const linked = new Map<string, { row: string | null; items: AttentionItem[] }>();
      const put = (item: AttentionItem, row: string | null) => {
        const session = questionOfItem(item.id)?.session;
        if (session === undefined) return;
        const held = linked.get(session);
        if (held === undefined) return void linked.set(session, { row, items: [item] });
        held.items.push(item);
        held.row ??= row;
      };
      for (const [row, items] of link.sessions) for (const item of items) put(item, row);
      for (const item of link.unplaced) put(item, null);

      const reads = new Map(store.records(machine, QUESTION).map((read) => [read.envelope.id, read]));
      const takes = sheetTakes(questions).takes && reachable;
      for (const session of new Set([...linked.keys(), ...reads.keys()])) {
        const read = reads.get(session);
        const copy = read === undefined ? null : copiedQuestions(read);
        const theirs = linked.get(session);
        const waits = waitsOfRecord(theirs?.items ?? [], words.get(session) ?? null, copy?.word ?? null);
        const away = new Set<string>();
        let own = false;
        for (const under of all) {
          if (under.record !== session) continue;
          const at = standing(under);
          if (under.act !== null && (at === 'open' || at === 'unknown')) own = true;
          if (at === 'open') for (const id of under.named) away.add(id);
          else if (at === 'landed' && !caughtUp(of, under, read?.digest, entry!.kinds.find((k) => k.kind === QUESTION)?.listed ?? null)) for (const id of spokenFor(under)) away.add(id);
        }
        const items = waits.items.filter((item) => !away.has(questionOfItem(item.id)!.questionId));
        const row = theirs?.row ?? (copy === null ? null : rowFor(machine, copy));
        if (row === null) continue; // the link's alone, which no row places
        instead.set(session, { row, items });
        if (takes) for (const item of items) if (waits.held.has(item.id)) answerable.add(item.id);
        if (copy === null) continue;
        if (own || (copy.word.archived !== true && (waits.held.size > 0 || !waits.linkLater))) {
          const beside = items.filter((item) => !waits.held.has(item.id)).map((item) => questionOfItem(item.id)!.questionId);
          stored.push({ session, row, settled: waits.settled, beside });
        }
        if ((items.length > 0 || own) && deps.laneOf(machine, row) === null) unlisted.push(standIn(machine, row, copy));
      }
    }

    const board = new Map<string, AttentionItem[]>();
    if (readsTasks) {
      const records = store.records(machine, TASK);
      const entryPresses = boardPresses({ presses: (_ref, kind) => entry!.kinds.find((k) => k.kind === kind)?.presses ?? [] }, machine);
      const { items, held } = copiedBoardItems(records, copiedBoard(records, tasks), entryPresses);
      for (const id of held) of.tasks.add(id);
      for (const item of items) {
        const row = [item.appSessionId as string, item.sessionId as string].find((id) => deps.laneOf(machine, id) !== null || link.sessions.has(id));
        if (row === undefined) continue; // Tasks lists it; no session of this app's to mark
        board.set(row, [...(board.get(row) ?? []), row === item.appSessionId ? item : { ...item, appSessionId: row as AppSessionId }]);
        if (reachable) answerable.add(item.id);
      }
    }

    // The link's order, each record's items where its first stood; what the link never listed after them, in the copy's.
    const sessions = new Map<string, AttentionItem[]>();
    const add = (row: string, items: readonly AttentionItem[]) => {
      if (items.length > 0) sessions.set(row, [...(sessions.get(row) ?? []), ...items.map((item) => (item.appSessionId === row ? item : { ...item, appSessionId: row as AppSessionId }))]);
    };
    const taken = (session: string) => {
      const waits = instead.get(session);
      instead.delete(session);
      if (waits !== undefined) add(waits.row, waits.items);
    };
    const replaced = new Set(instead.keys());
    for (const [row, items] of link.sessions) {
      for (const item of items) {
        const question = questionOfItem(item.id);
        const task = taskOfItem(item.id);
        if (question !== null && replaced.has(question.session)) taken(question.session);
        else if (task !== null && of.tasks.has(task) && readsTasks) continue;
        else add(row, [item]);
      }
    }
    for (const session of [...instead.keys()]) taken(session);
    for (const [row, items] of board) add(row, items);
    stand(machine, unlisted);
    return { sessions, answerable, stored };
  }

  /** Whether the copy has moved past an appended line, so that a question it lists waits indeed: its body is another than
   * when the receipt was first seen, or was listed again well after the Mac gave it (the Mac's clock against the hub's). */
  function caughtUp(of: Of, { press }: Under, digest: string | undefined, listed: string | null): boolean {
    const { key, standing: at } = press!;
    if (!of.digests.has(key)) of.digests.set(key, digest);
    if (of.digests.get(key) !== digest) return true;
    return at.state === 'answered' && listed !== null && Date.parse(listed) > Date.parse(at.at) + 60_000;
  }

  /** The machine is not shown offline: the link's, but for the records with a press of this device's not settled yet. Until
   * the link is up nothing is let go: at a start of the app, and through a short drop, the Mac is not back. */
  function awake(machine: MachineRef, link: LinkSaid): Waiting | null {
    stand(machine, []);
    if (!machines.has(machine) && !store.acts().some((act) => act.machine === machine && act.kind === QUESTION)) return null;
    const all = presses(machine);
    const of = ofMachine(machine);
    const back = link.up ? (of.back ??= now()) : (of.back = null);
    follow(of, all);

    const entry = store.machines().find((m) => m.ref === machine);
    // a Mac whose index is not read yet has not said that it sends none
    const off = entry !== undefined && entry.indexed && !partCopyOf(entry, QUESTION).on;
    const holding = new Map<string, Set<string>>();
    for (const under of all) {
      if (under.act === null) continue; // another device's: as any answer given elsewhere, the link tells of it
      const at = standing(under);
      if (at !== 'open' && at !== 'unknown') continue;
      const key = under.act.press;
      const until = back === null ? Infinity : Math.max(back, Date.parse(under.act.at) || 0) + RETURN_HOLD_MS;
      if (!of.released.has(key) && (back === null || (!off && now() < until))) {
        if (back !== null) again(until);
        const ids = holding.get(under.record) ?? new Set<string>();
        if (at === 'open') for (const id of under.named) ids.add(id);
        holding.set(under.record, ids);
        continue;
      }
      of.released.add(key);
      if (back !== null) takeBack(machine, of, under);
    }

    const landed = (id: string): boolean => {
      const question = questionOfItem(id);
      const until = question === null ? undefined : of.landed.get(`${question.session}:${question.questionId}`);
      if (until === undefined) return false;
      if (now() >= until) return false;
      again(until);
      return true;
    };
    const listed = new Set([...link.sessions.values()].flat().flatMap((item) => {
      const question = questionOfItem(item.id);
      return question === null ? [] : [`${question.session}:${question.questionId}`];
    }));
    // the link's list has heard of a line once its question has left it: from then what it lists is so
    for (const [key, until] of of.landed) if (!listed.has(key) || now() >= until) of.landed.delete(key);
    if (holding.size === 0 && of.landed.size === 0) {
      if (of.open.size === 0) machines.delete(machine);
      return null;
    }

    const reads = new Map(store.records(machine, QUESTION).map((read) => [read.envelope.id, read]));
    const words = deps.words(machine);
    const stored: StoredSheet[] = [];
    for (const [session, ids] of holding) {
      const read = reads.get(session);
      const copy = read === undefined ? null : copiedQuestions(read);
      if (copy === null) continue; // nothing to draw it from: the link's
      const items = [...link.sessions].flatMap(([row, of]) => of.filter((item) => questionOfItem(item.id)?.session === session).map((item) => ({ row, item })));
      const waits = waitsOfRecord(items.map(({ item }) => item), words.get(session) ?? null, copy.word);
      const beside = waits.items.filter((item) => !waits.held.has(item.id)).map((item) => questionOfItem(item.id)!.questionId).filter((id) => !ids.has(id));
      stored.push({ session, row: items[0]?.row ?? rowFor(machine, copy), settled: waits.settled, beside });
    }
    const sessions = new Map<string, AttentionItem[]>();
    for (const [row, items] of link.sessions) {
      const kept = items.filter((item) => {
        const question = questionOfItem(item.id);
        return question === null || (!landed(item.id) && holding.get(question.session)?.has(question.questionId) !== true);
      });
      if (kept.length > 0) sessions.set(row, kept);
    }
    return { sessions, answerable: new Set(), stored };
  }

  /** A press that only waits at the hub is taken back when its sheet returns to the link: its words go back to their
   * field, and it must not arrive after them. One the hub cannot be asked of now is asked again when it answers. A press with
   * a take back in it is left, an edit's among them: cancelled, it would let through an answer the owner withdrew. */
  function takeBack(machine: MachineRef, of: Of, { press, act }: Under): void {
    if (press === null || press.standing.state !== 'waiting' || of.cancelling.has(press.key) || store.connection().state !== 'up') return;
    const lines = press.lines ?? act?.lines ?? [];
    if (lines.some((line) => line.kind === 'retract')) return;
    of.cancelling.add(press.key);
    void store.cancel(machine, press.key).catch((error: unknown) => {
      of.cancelling.delete(press.key);
      deps.log(`taking back a press after ${RETURN_HOLD_MS / 1000} s: ${(error as Error).message}`);
      again(now() + 5_000);
    });
  }

  /** A row for a session no listing names: its title the question it asks, its state none the app can know. */
  function standIn(machine: MachineRef, row: string, copy: CopiedQuestions): RemoteRow {
    const member = deps.member();
    return {
      machine,
      session: row,
      lane: copy.ownRow ? 'B' : 'A',
      state: 'idle',
      title: copy.line ?? 'Question',
      owners: member === null ? [] : [member],
      project: null,
      orgKey: null,
      availability: copy.ownRow ? null : 'foreign_held',
      revision: 0,
      issued: copy.word.items[0]?.createdAt ?? new Date(0).toISOString(),
      mine: true,
    };
  }

  return {
    over: (machine, link) => (closed ? null : link.greyed ? offline(machine, link) : awake(machine, link)),
    rows: () => [...standIns.values()].flat(),
    onRows(listener) {
      rowListeners.add(listener);
      return () => void rowListeners.delete(listener);
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    forget(machine) {
      machines.delete(machine);
      stand(machine, []);
    },
    close() {
      closed = true;
      if (timer !== null) clearTimeout(timer);
      for (const off of offs) off();
      listeners.clear();
      rowListeners.clear();
      machines.clear();
      standIns.clear();
    },
  };
}
