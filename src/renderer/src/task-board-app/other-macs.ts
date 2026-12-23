// The window's store of the tasks of the person's other Macs (the hosted store's H8, docs/doperpowers/plans/2026-12-22-
// hosted-store-h8-app.md, sections 2 to 5). Main holds the one client of the hub; this keeps what main tells
// (`WindowCopy`), reads it as the board's parts are read, counts it for the sidebar's row, and sends what the person
// presses. It has no key, asks the hub nothing, and never holds this Mac's own tasks, which are ../stores/task-board.ts's.
//
// - A Mac is here where its index at the hub names the task kind, whether it is on, off now or gone; a Mac that never sent
//   tasks is not, so with none the page and the row are as before there were others.
// - A Mac whose records are not all read yet has no board and adds nothing to the count (`loading`).
// - Main is the one keeper of an act's words (section 4). One that ended and left something for the person is `untold`:
//   given with its line, after a reload too, until a window says it gave them it (`org.store.told`). One refused, or
//   answered in words this build does not read, is shown on its task's card where that is on screen, else by a notice that
//   stays until the person dismisses it. One taken back raises no notice: its note goes back into its field, or stands on
//   the card where the field holds another. While nothing can be shown, the window hidden or its notices held, it is left
//   for later. What was told here is drawn from here, for the window's life, since main gives it to none from then on.
import { create } from 'zustand';
import type { PressLine, StoreRead } from 'org-protocol';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Pressed, StorePress } from '@shared/store-host/host';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partCopyOf } from '@shared/store-client/parts';
import { WindowCopy, type StoreConnection, type StoreUntold, type WindowMachine } from '@shared/store-client/window';
import type { CopiedBoard } from '@shared/task-board/copied';
import { orgStanding } from '@shared/org/standing';
import { boardCounts } from '@shared/task-board/counts';
import type { BoardActLine } from '@shared/task-board/model';
import { awaited, refOfKey, taskKey } from '@shared/task-board/presses';
import { fold, notAppliedWhy, pressMark, unfold, type PartCopy, type TaskRef } from '../task-board';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { taskBoard, useTaskBoard } from '../stores/task-board';
import { openTaskBoard } from '../main/task-board';
import { notAppliedNotice, untoldLine, untoldPress } from './not-applied';

/** The store's kind this page reads (`STORE_KINDS.task`). */
export const TASK = 'task';

/** One other Mac's tasks. The same object while nothing of them moved. */
export interface OtherMac {
  ref: string;
  name: string;
  copy: PartCopy; // as the hub's index says; whether the Mac can be reached is the page's, from its link
  loading: boolean;
  read: CopiedBoard;
  presses: readonly StorePress<BoardActLine>[];
}
export type Counts = { open: number; blocking: number };
export interface OtherMacs {
  connection: StoreConnection;
  macs: readonly OtherMac[];
  counts: Counts | null; // over every Mac that is on and read whole; null where none is on
}

const NONE: OtherMacs = { connection: { state: 'off' }, macs: [], counts: null };
export const useOtherMacs = create<OtherMacs>()(() => NONE);

/** What the row counts of a part (section 3): its open tasks less those a press of the person's already closed; and its
 *  stubs, one with a notice among the blocking. */
function countsOf({ read, presses }: OtherMac): Counts {
  const tasks = read.board.ok ? read.board.board.tasks : [];
  const { open, blocking } = boardCounts(tasks, awaited(presses, tasks));
  const stubs = read.stubs.filter((stub) => stub.blocking || stub.state === 'open');
  return { open: open + stubs.length, blocking: blocking + stubs.filter((stub) => stub.blocking).length };
}

/** A part's presses as its cards draw them: what is under way and what was applied as the copy has it, and one that was not
 *  applied only from what this window told of it (`kept`), with its line, one the hub never had among them. Any other was
 *  another window's or an earlier run's to show, is another device's, or is not told yet. */
function pressesOf(presses: readonly StorePress<BoardActLine>[], kept: readonly StoreUntold[]): readonly StorePress<BoardActLine>[] {
  const own = new Set(kept.map((act) => act.press));
  return [...presses.filter((press) => !own.has(press.key) && (press.standing.state !== 'answered' || notAppliedWhy(press, '') === 'applied')), ...kept.map((act) => untoldPress(act))];
}

export interface OtherMacsDeps {
  visible?(): boolean; // the window is visible; the document's own by default
  watchVisibility?(listener: () => void): () => void;
  now?(): number;
}
const documentVisible = () => document.visibilityState === 'visible';
const documentVisibility = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};

interface Controller {
  copy: WindowCopy;
  client: MawsBridge;
  shown(card: TaskRef | null): void;
  press(act: OtherAct): Promise<Pressed>;
  told(press: string): Promise<boolean>;
}
export type OtherAct = { machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null; lines: PressLine[]; bytes: string[]; tried?: true };
let controller: Controller | null = null;
/** Who reads more of the copy than the tasks drawn here: another Mac's question sheets (../tools/sheet/stored.ts). */
const listeners = new Set<() => void>();
const tellListeners = () => {
  for (const listener of [...listeners]) listener();
};
const OFF: StoreConnection = { state: 'off' };
let generation = 0;

const NO_PRESSES: ReturnType<WindowCopy['presses']> = [];
const GONE: Extract<Pressed, { sent: 'no' }> = { sent: 'no', message: 'Signed out: nothing was sent.' };
const failed = (what: string) => (error: unknown) => console.warn(`[other-macs] ${what}`, error);

/** What the page and its hosts ask of the store. */
export const otherMacs = {
  /** The copy a host reads: main's as last told. */
  machines: (): readonly WindowMachine[] => controller?.copy.machines() ?? [],
  records: (machine: string, kind: string): StoreRead[] => controller?.copy.records(machine, kind) ?? [],
  presses: (machine: string, kind: string) => controller?.copy.presses(machine, kind) ?? NO_PRESSES,
  connection: (): StoreConnection => controller?.copy.connection() ?? OFF,
  untold: (): readonly StoreUntold[] => controller?.copy.untold() ?? [],
  /** Something of the copy moved, or the window began or ended keeping one. */
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** The window has given the person what became of this act; false where another had. */
  told: (press: string): Promise<boolean> => controller?.told(press) ?? Promise.resolve(false),
  /** A picture of an answer to `machine`, sent up before the press that names it; rejects with the reason. */
  async upload(machine: string, bytes: Uint8Array): Promise<string> {
    const result = await controller?.client.invoke('org.store.upload', { machine, content: new Uint8Array(bytes) });
    if (result === undefined) throw new Error(GONE.message);
    if (!result.ok) throw new Error(result.error.message);
    if (!result.value.ok) throw new Error(result.value.message);
    return result.value.sha256;
  },
  /** The card on screen, or null: a refusal of its task needs no notice. */
  shown: (card: TaskRef | null): void => controller?.shown(card),
  press: (act: OtherAct): Promise<Pressed> => controller?.press(act) ?? Promise.resolve(GONE),
  /** Notes at main that a press's lines go over its Mac's link as well, or what the link said of them ended it; rejects where
   * that could not be kept. */
  async note(press: string, note: 'tried' | 'over'): Promise<void> {
    const result = await controller?.client.invoke('org.store.note', { press, note });
    if (result?.ok === false) throw new Error(result.error.message);
  },
  /** Raised as the window is emptied: an act still out then writes nothing into the memory of what follows (`BoardPart.pairing`). */
  generation: (): number => generation,
  again: (press: string): void => void controller?.client.invoke('org.store.again', { press }).then((result) => result.ok || failed('sending again')(result.error), failed('sending again')),
  async cancel(machine: string, press: string): Promise<void> {
    const result = await controller?.client.invoke('org.store.cancel', { machine, press });
    if (result?.ok === false) throw new Error(result.error.message);
  },
};

export function connectOtherMacs(client: MawsBridge, deps: OtherMacsDeps = {}): () => void {
  const visible = deps.visible ?? documentVisible;
  const now = deps.now ?? Date.now;
  const opened = now();
  let card: TaskRef | null = null;
  let out = false; // signed out, as the org's own word has it: nothing main still holds of another Mac is drawn
  /** The acts not applied that this window has told, or is about to, by their press's key; each once, whatever main says. */
  const refused = new Map<string, StoreUntold>();
  /** Refused as they came in: their card's memory holds the hub's words and the note already. */
  const atOnce = new Set<string>();
  /** The acts told by a notice, by its id. */
  const notices = new Map<string, StoreUntold>();
  let parts = new Map<string, { of: readonly unknown[]; mac: OtherMac }>();

  const copy = new WindowCopy({
    async read() {
      const result = await client.invoke('org.store.read', undefined);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
    onChange: (listener) => client.on('org.store.changed', (change) => listener(change)),
    log: (line, error) => console.warn(`[other-macs] ${line}`, error),
  });

  /** Tells main that this window gave the person what `press` left them; false where main had let it go already, at another
   * window's word. */
  const told = async (press: string): Promise<boolean> => {
    const result = await client.invoke('org.store.told', { press }).catch((error: unknown) => ({ ok: false as const, error }));
    if (!result.ok) failed('telling main')(result.error);
    return !result.ok || result.value;
  };
  const chosen = (machine: string, task: string) => card?.machine === machine && card.task === task;
  /** Drawn, with neither Settings nor the Overview's window over it. */
  const onScreen = (machine: string, task: string) => visible() && chosen(machine, task) && useLayout.getState().settings === null && !useLayout.getState().overviewOpen;
  /** A notice's Open: the task's card, from whatever the window shows; the Overview, which stays over a page, closes. */
  const open = (act: StoreUntold) => {
    useLayout.getState().setOverviewOpen(false);
    openTaskBoard(act.record, act.machine);
  };

  /** Gives back the note of an act taken back, and only then tells main: a window that goes between leaves it to the next.
   * Where the field holds something else its card says what was sent, so it waits for that card or for the field; and while
   * the call that pressed it is out, for that call's end (`fold`). The memory's next change asks again. Two windows may
   * both have put it back; the one main hears second takes it out again. */
  function putBack(act: StoreUntold): void {
    const mark = pressMark(act.machine, act.press);
    const at = taskKey(act.machine, act.record);
    const before = useTaskBoard.getState().memory;
    const after = fold(before, mark, at, untoldPress(act));
    const kept = after.presses?.[mark];
    if (kept === undefined || (kept === 'folded' && !chosen(act.machine, act.record))) return;
    const during = generation;
    refused.set(act.press, act);
    taskBoard.remember(() => after);
    void told(act.press).then((first) => {
      if (!first && generation === during) taskBoard.remember((memory) => unfold(memory, mark, at, before, after));
    });
  }

  /** Tells each act main has to tell, once it can be seen: a hidden window has shown nobody anything, and neither has a
   * notice while notices are held (a mod's dialog), so one with no card on screen waits for the hold's end. */
  function tell(): void {
    if (out || !visible()) return;
    for (const act of copy.untold()) {
      if (act.kind !== TASK || refused.has(act.press)) continue;
      if (act.fate !== null && 'end' in act.fate && act.fate.end === 'cancelled') {
        putBack(act);
        continue;
      }
      // A `seen` is no act of the person's to hear of (H7's S11).
      const shown = untoldLine(act)?.act === 'seen' || onScreen(act.machine, act.record);
      if (!shown && useNotices.getState().toastHolds > 0) continue;
      refused.set(act.press, act);
      if (!shown) {
        const id = `not-applied-${act.press}`;
        notices.set(id, act);
        useNotices.getState().toast({ id, level: 'warning', text: notAppliedNotice(act, opened, now()), actions: [{ label: 'Open', run: () => open(act) }], dismissible: true, durationMs: Infinity });
      }
      void told(act.press);
    }
  }

  /** A notice goes once its task's card is on screen: the card says the same, and stands until the person closes it. */
  function retire(): void {
    for (const [id, act] of [...notices]) {
      if (!onScreen(act.machine, act.record)) continue;
      notices.delete(id);
      useNotices.getState().dismiss(id);
    }
  }

  function draw(): void {
    const next = new Map<string, { of: readonly unknown[]; mac: OtherMac }>();
    for (const machine of out ? [] : copy.machines()) {
      const kind = machine.kinds.find((entry) => entry.kind === TASK);
      if (!machine.store || kind === undefined) continue;
      const records = copy.records(machine.ref, TASK);
      const presses = copy.presses(machine.ref, TASK);
      const kept = [...refused.values()].filter((act) => act.machine === machine.ref && !atOnce.has(act.press));
      const of = [machine, records, presses, ...kept];
      const before = parts.get(machine.ref);
      if (before !== undefined && before.of.length === of.length && before.of.every((value, i) => value === of[i])) {
        next.set(machine.ref, before);
        continue;
      }
      const status = partCopyOf(machine, TASK);
      next.set(machine.ref, { of, mac: { ref: machine.ref, name: machine.name, copy: status, loading: kind.loading, read: copiedBoard(records, status), presses: pressesOf(boardPresses(copy, machine.ref), kept) } });
    }
    parts = next;
    const macs = [...next.values()].map(({ mac }) => mac);
    const held = useOtherMacs.getState();
    const same = macs.length === held.macs.length && macs.every((mac, i) => mac === held.macs[i]);
    if (same && held.connection === copy.connection()) return;
    const on = macs.filter((mac) => mac.copy.on && !mac.copy.gone);
    const counts = on.filter((mac) => !mac.loading).map(countsOf);
    const sum = on.length === 0 ? null : { open: counts.reduce((n, c) => n + c.open, 0), blocking: counts.reduce((n, c) => n + c.blocking, 0) };
    useOtherMacs.setState({ connection: copy.connection(), ...(!same && { macs, counts: sum }) });
  }

  const moved = () => {
    tell();
    retire();
    draw();
    tellListeners();
  };

  /** Signed out, or out of the org: nothing of another Mac's stays in the window. */
  function empty(): void {
    generation += 1;
    draw(); // the parts first, so no board folds a press of theirs into the memory again
    refused.clear();
    atOnce.clear();
    for (const id of notices.keys()) useNotices.getState().dismiss(id);
    notices.clear();
    // this Mac's tasks are kept by their ids alone (`BoardPart.home`), and no press is of this Mac's
    const theirs = (key: string) => refOfKey(key).machine !== null;
    taskBoard.remember((memory) =>
      memory.presses === undefined && !Object.keys(memory.tasks).some(theirs)
        ? memory
        : { tasks: Object.fromEntries(Object.entries(memory.tasks).filter(([key]) => !theirs(key))), second: memory.second.filter((note) => !theirs(note.task)) },
    );
  }

  const mine: Controller = {
    copy,
    client,
    told,
    shown(next) {
      card = next;
      if (next !== null) moved(); // one that waited for its card, or for a hold's end, is on screen now
    },
    async press(act) {
      if (act.record === null) return { sent: 'no', message: 'An act names its task: nothing was sent.' };
      const during = generation;
      const result = await client.invoke('org.store.press', { ...act, record: act.record }).catch((error: unknown) => ({ ok: false as const, error: { message: error instanceof Error ? error.message : String(error) } }));
      if (!result.ok) return { sent: 'no', message: result.error.message };
      const pressed = result.value;
      if (pressed.sent !== 'no') return pressed;
      if (pressed.press === undefined || generation !== during) return { sent: 'no', message: pressed.message };
      // a sheet keeps the hub's words and the answer itself, in the memory of the surface that sent it
      if (act.kind !== TASK) void told(pressed.press);
      else {
        // The card draws the hub's words. Where it is not on screen main tells of it as of any other, and nothing is lost.
        atOnce.add(pressed.press);
        if (onScreen(act.machine, act.record) || act.lines[0]?.act === 'seen') void told(pressed.press);
      }
      return { sent: 'no', message: pressed.message };
    },
  };
  controller = mine;
  const offs = [
    copy.subscribe(moved),
    client.on('org.changed', (status) => {
      const was = out;
      out = orgStanding(status) === 'out';
      if (out && !was) empty();
      else if (was && !out) moved();
    }),
    (deps.watchVisibility ?? documentVisibility)(moved),
    useTaskBoard.subscribe((state, before) => {
      if (state.memory !== before.memory && copy.untold().some((act) => act.kind === TASK && !refused.has(act.press))) moved();
    }),
    // Settings or the Overview closed over a card: what it says is on screen again
    useLayout.subscribe((state, before) => {
      if (state.settings !== before.settings || state.overviewOpen !== before.overviewOpen) moved();
    }),
    useNotices.subscribe((state, before) => {
      if (before.toastHolds > 0 && state.toastHolds === 0) moved();
    }),
  ];
  copy.start();

  return () => {
    for (const off of offs) off();
    copy.stop();
    if (controller !== mine) return;
    controller = null;
    useOtherMacs.setState(NONE);
    tellListeners();
  };
}
