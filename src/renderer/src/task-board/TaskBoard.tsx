// The board (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13, "The look", K1; P11, P13, P17, P21):
// the list and the chosen task's card. It measures its own box, never the window: at 900 px of its own width and more
// the list stands at 340 px with the card beside it in a column of at most 640 px; below, the list stands alone and a
// chosen task's card takes its place, so it lays out alike under the page's bar and beside the app's sidebar. The
// chosen task is the surface's (`chosen`, and `onChoose` for a choice), and so is the view, each tab's filters and sort
// (`view`, and `onView` for a change; the Task Board's B6, W16), which the surface keeps; the tab and the search are the
// board's own, and no surface keeps them.
//
// What the person does goes through the surface's host and the memory's pure functions: a press builds its line from
// the task as the card shows it under a key minted at the press (a Reopen on a closed card among them, offered while
// the host says the door takes one: B6's W19), the door's answer is applied to the memory, and a
// line not sent is offered again as it was. A `seen` goes only for a deliberate act of the person's (P13): the press of
// a row, or a pointer press or a key inside a card; `opened` is called from those two places and from nowhere else, so
// a surface that mounts the board at an address writes nothing by doing so. A viewing begins when the person chooses a
// card, by a row or by an address, and writes nothing.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, Y32, Y35): a file chosen on a
// card takes its place in the task's draft at the choice, in the order chosen, and the draft's bound is held there, so
// a file past it is never read; then it is checked (its first bytes' kind, its size against that kind's bound) before a
// byte of it is sent, and staged through the host while it still stands in the draft; what the staging answered lands
// in that task's draft, whichever card shows by then; a file taken out of the draft before its turn is never staged. A
// press while files are checked or attaching waits for them, holding what was pressed under the key minted at the press,
// and goes as that from the end of their staging, the board left meanwhile or not. A line with files is sent only while
// the host says the connection takes files: otherwise it is held unsent under its key, and goes as it was, by itself,
// once the host says so again; a resend that finds files no longer taken is held again, and tried again at the next.
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, K43, K52; L16, L19, L20): the
// tabs are Open, Later and Closed where the board read drawn carries deferrals (`showsLater`), and the two they were
// elsewhere, a picked Later reading as Open there. A card reached by an address whose task is deferred opens under
// Later. A Defer's choice and a Move to Open are pressed only while the host says the connection takes them
// (`takesDefer`), and a task deferred or moved back under its card keeps the tab it was chosen under. A deferral's wake
// is the menu's own box where the card draws one, and elsewhere what any act's line carries there.
//
// B8's M6 (§47, L39): Dismiss is pressed only while the host says the connection takes a dismissal (`takesDismiss`), and
// a task dismissed under its card keeps the tab it was chosen under (the composite's R27).
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, S2, S3, S12; Z7): the board
// takes one board, as every mount of today gives it (`OneBoardProps`), or several machines' parts (`BoardPartsProps`),
// and inside, one board with no machine is one part. A task is known by its key (`taskKey`: `<ref>/<id>`, or the id
// alone on a board of one), which the memory, the chosen card and every row are kept by; a line names the task's own id,
// and is sent through the host of the part its key names, whichever card is chosen. A part with a door's host acts as
// one board does. A part with a store's host draws its presses from the part (./press-words.ts), whoever made them.
//
// H7's M3: on a store's part a press builds its line as a door's act does and hands it to the host's `press`, the act
// pending (`sending`) until that settles; recorded, or of unknown arrival, what the line carried leaves the field and the
// press is drawn from the part's presses from then on; refused at the hub's intake, it is a call refused whole. Take back
// and Send again are the host's `cancel` and `again`, and change nothing of the memory by themselves. Each answered press
// is folded once, by its mark, at the first render that finds it answered, whichever card is chosen (memory.ts's `fold`).
// A `seen` is a press of its own (S11): once a viewing, kept at once whatever the hub answers, and never drawn or folded.
//
// The Fleet page (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"): a surface may lay the board out itself
// (`layout`), the list as it likes and the card over it. The list then stays at the tab the person left it at, whatever
// task an address opens, and the card is put away once an act that settles the task, or defers it, was taken: by the door,
// or by a store's hub. One that was not taken leaves the card open, which says why.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import { checkAttached } from '@shared/attached-files/stage';
import { copyBehind, type PartCopy, type StoreMachine, type StorePress } from '@shared/store-host/host';
import { isDeferred, showsLater, type BoardActLine, type BoardActResult, type BoardRead, type BoardTask } from '@shared/task-board/model';
import { awaiting, refOfKey, taskKey } from '@shared/task-board/presses';
import type { BoardView } from '@shared/task-board/view';
import { BOARD_WORDS as W } from './copy';
import type { StoreBoardHost, TaskBoardHost } from './host';
import { appliedInCopy, drawnPress } from './press-words';
import { actTrouble, again, answered, attach, carriesFiles, checked, closePress, dayBack, detach, fold, hold, opened, press, pressMark, pressQueued, queue, queuedState, recorded, settlePress, staged, taskMemory, unqueue, verdictFor, viewing, wakeChoice, type BoardMemory } from './memory';
import { keyRef, type BoardPart, type BoardPartsProps, type BoardStub, type TaskRef } from './parts';
import { NOTE_MAX, StubCard, TaskCard, type Deferral, type TaskAct } from './TaskCard';
import { behindOf, Reading, ReadNote, TaskList, withFilters, type BoardTab, type BoardUnreadableRead, type ListPart, type RowFlag, type TaskListProps, FLAG_RANK } from './TaskList';
import { cutTo } from './words';

export const BOARD_WIDE_PX = 900; // K1: the board's own width at which the card stands beside the list

/** One board's props, as every mount of today gives them (H7's S12: they are not edited). */
export interface OneBoardProps {
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble?: 'unavailable' | 'failed' | null; // the last read was not had; the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble?: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; those as they were stay
  // the task as the surface last read it, with that read's `seq` and, where its reader printed one, its `set`, and
  // whether that read allows the task's files (B7's Y23) and its linked copies (B9's N17); 'none': the store holds no such task; a read's failure: why
  // sminos could not read it, or `trouble`, the surface's request for it not answered; null: not read yet
  card(task: string): { task: BoardTask; seq: number; set?: number; files?: boolean; links?: boolean; namesDeferral?: boolean } | 'none' | BoardUnreadableRead | { trouble: 'unavailable' | 'failed' } | null;
  chosen: string | null; // the chosen task (null: the list)
  onChoose(task: string | null): void;
  view: BoardView; // each tab's filters and sort, as the surface keeps them (B6's W16, W17)
  onView(view: BoardView): void; // the person changed them
  hrefOf?: (task: string) => string; // a row is an anchor where the surface has addresses
  host: TaskBoardHost;
  memory: BoardMemory;
  // applies `update` at once to the memory as it stands, before it returns (a store's set): what the board sends is
  // decided on what the update found there, so a change another board or a remount made first is never sent over. A
  // mount keeps its memory in a ref or an external store, never in a `useState` setter, whose updater React may run at
  // the next render: the board throws at an act whose update did not run (ONMEMORY_DEFERRED)
  onMemory(update: (memory: BoardMemory) => BoardMemory): void;
  onClosedShown?(shown: boolean): void; // the Closed tab shows, or no longer does: the surface reads the closed tasks while it does
  onActed?(task: string): void; // the door answered an act on the task: the surface reads it again
  // what the surface keeps under one pairing, moved on when it lets that go (the page's store's `pairing()`): an answer
  // that lands under another is written nowhere, since the memory it would change is no longer the one it was sent from
  pairing?(): number;
  left?: LeftStore; // as `BoardPartsProps.left`
  layout?: BoardLayout; // as `BoardPartsProps.layout`
  // never given: it tells the union's two members apart, so a mount of one board, which names no `parts`, types its
  // callbacks (`onChoose`, `hrefOf`) as this member's without an annotation of its own
  parts?: never;
}

/** How the list was left: the tab picked, with the chosen task it was picked with, and the search. */
export interface ListLeft { picked: { tab: BoardTab; chosen: string | null } | null; search: string }
/** Where a surface that takes the board away and draws it again keeps that; none: each mount starts anew. */
export interface LeftStore { getState(): ListLeft; setState(left: ListLeft): void }

/** What a surface that lays the board out itself draws (`layout`). */
export interface BoardLayoutProps {
  list: TaskListProps;
  chosen: string | null; // the chosen task's key
  children: ReactNode; // its card, or what stands in its place while it is not read; null with none chosen
  title: string | null; // the chosen task's, once it is read
  onClose(): void; // the card is put away
}
export type BoardLayout = ComponentType<BoardLayoutProps>;

/** The board's props: one board, or several machines' parts (H7's S12). */
export type TaskBoardProps = OneBoardProps | BoardPartsProps;

const CANNOT = new Set(['not-installed', 'not-runnable', 'old-sminos']);
const appliedFor = (result: BoardActResult, key: string) => result.ok && result.verdicts.some((verdict) => verdict.key === key && verdict.verdict === 'applied');
const PUTS_AWAY: ReadonlySet<string> = new Set(['done', 'decline', 'dismiss', 'defer']); // the acts after which nothing is left to do on a task
const NO_STUBS: readonly BoardStub[] = [];
const NO_PRESSES: readonly StorePress<BoardActLine>[] = [];
/** What the board throws where a mount's `onMemory` did not apply an update before it returned (a `useState` setter). */
export const ONMEMORY_DEFERRED = 'TaskBoard: onMemory must apply each update before it returns (keep the memory in a ref or an external store, not a useState setter)';

/** A host that draws from a store's copy (H7's S1): it presses where a door's acts. */
const isStore = (host: TaskBoardHost | StoreBoardHost): host is StoreBoardHost => 'press' in host;

// One machine's board as the board works with it: a mount of one board is one part with no machine
type Part = Omit<BoardPart, 'machine' | 'trouble' | 'closedTrouble' | 'unread'> & { machine: StoreMachine | null; trouble: 'unavailable' | 'failed' | null; closedTrouble: 'unavailable' | 'failed' | null; unread: number };

const holdsAny = ({ board, closed, stubs }: Part): boolean => (board?.ok === true && board.board.tasks.length > 0) || (closed?.ok === true && closed.board.tasks.length > 0) || stubs.length > 0;

// The board's own width, measured where it lays out; wide until measured
function useWide(): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width === null || width >= BOARD_WIDE_PX];
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

// KS10: why no act can be sent to a part from here, in the acts' place on its cards
function partCannot(machine: StoreMachine | null, copy: PartCopy | null): string | null {
  if (machine === null || copy === null) return null;
  return copy.gone ? W.partGone(machine.name) : !copy.on ? W.partOff(machine.name) : copy.readOnly ? W.partReadOnly(machine.name) : null;
}

export function TaskBoard(props: TaskBoardProps) {
  const many = props.parts !== undefined;
  const { view, onView, memory, onMemory, onClosedShown, layout: Layout } = props;
  const hub = many ? (props.hub ?? null) : null;
  const tells = many && props.tellsRefusals === true;
  const parts: readonly Part[] = many
    ? props.parts.map((part) => ({ ...part, trouble: part.trouble ?? null, closedTrouble: part.closedTrouble ?? null, unread: part.unread ?? 0 }))
    : [{ machine: null, board: props.board, trouble: props.trouble ?? null, closed: props.closed, closedTrouble: props.closedTrouble ?? null, card: props.card, stubs: NO_STUBS, unread: 0, host: props.host, presses: NO_PRESSES, copy: null, pairing: props.pairing }];
  // a task's key, and the task it names (S3): on a board of one, its id
  const home = parts.find((part) => part.home === true)?.machine?.ref ?? null; // H8: the part whose tasks are keyed by their ids alone
  const chosen = many ? (props.chosen === null ? null : taskKey(props.chosen.machine === home ? null : props.chosen.machine, props.chosen.task)) : props.chosen;
  const refOf = (key: string): TaskRef => ({ machine: refOfKey(key).machine ?? home ?? '', task: refOfKey(key).task });
  const onChoose = (key: string | null) => (many ? props.onChoose(key === null ? null : refOf(key)) : props.onChoose(key));
  const onActed = (key: string) => (many ? props.onActed?.(refOf(key)) : props.onActed?.(key));
  const parentHref = props.hrefOf;
  const hrefOf = parentHref === undefined ? undefined : many ? (key: string) => (parentHref as (task: TaskRef) => string)(refOf(key)) : (parentHref as (task: string) => string);
  const partOf = (key: string): Part | undefined => {
    const { machine } = refOfKey(key);
    return many ? parts.find((part) => keyRef(part) === machine) : parts[0];
  };
  const idOf = (key: string) => refOfKey(key).task;

  const [ref, wide] = useWide();
  const now = useNow();
  // the tab as the person last picked it, and the chosen task it was picked with: a task chosen by an address and not
  // open is shown under the Closed tab (P17), and a task that closes while its card is open keeps the tab it was chosen
  // under
  const [picked, setPicked] = useState<ListLeft['picked']>(() => props.left?.getState().picked ?? null);
  const [search, setSearch] = useState(() => props.left?.getState().search ?? '');
  const { left } = props;
  useEffect(() => left?.setState({ picked, search }), [left, picked, search]);
  // the seenSeq a viewing began from, by task key, where this viewing sent a `seen`: its new comments stay marked (K11)
  const [seenFrom, setSeenFrom] = useState<Readonly<Record<string, number>>>({});
  const viewed = useRef<string | null>(null); // the task whose viewing is the present one
  // A change of the memory as it stands, and what it found there: what to send, whether a file may be read or staged.
  // Decided on the surface's memory and on no render's copy of it, which another board, a remount or a reset may have
  // moved on from. A surface that did not apply the update before `onMemory` returned breaks its contract: it would
  // leave the act claimed and unsent, so it is refused loudly instead
  function transact<T>(step: (current: BoardMemory) => { memory: BoardMemory; found: T }): T {
    const ran: { found: T }[] = [];
    let open = true; // a run after `onMemory` returned is one the act was refused for: it leaves the memory as it is
    onMemory((current) => {
      if (!open) return current;
      const next = step(current);
      ran.push({ found: next.found });
      return next.memory;
    });
    open = false;
    if (ran.length === 0) throw new Error(ONMEMORY_DEFERRED);
    return ran[ran.length - 1]!.found; // the run the surface applied, its last
  }
  const seeing = useRef(new Set<string>()); // the tasks a `seen` is out for, by key

  const chosenPart = chosen === null ? undefined : partOf(chosen);
  const chosenCard = chosen === null || chosenPart === undefined ? null : chosenPart.card(idOf(chosen));
  const chosenTask = chosenCard !== null && chosenCard !== 'none' && 'task' in chosenCard ? chosenCard.task : null;
  const later = parts.some((part) => showsLater(part.board));
  // a task chosen by an address and deferred is shown under Later (K52), where the board drawn has that tab
  const shownTab: BoardTab =
    Layout !== undefined ? (picked?.tab ?? 'open') : picked !== null && picked.chosen === chosen ? picked.tab : chosenTask !== null && chosenTask.state !== 'open' ? 'closed' : chosenTask !== null && later && isDeferred(chosenTask) ? 'later' : (picked?.tab ?? 'open');
  const tab: BoardTab = shownTab === 'later' && !later ? 'open' : shownTab;
  const showTab = (next: BoardTab) => setPicked({ tab: next, chosen });

  // The surface reads the closed tasks while their tab shows, and is told when it no longer does, the board let go included
  const closedShown = useRef(onClosedShown);
  useEffect(() => {
    closedShown.current = onClosedShown;
  });
  useEffect(() => {
    closedShown.current?.(tab === 'closed');
  }, [tab]);
  useEffect(() => () => closedShown.current?.(false), []);

  // Each viewing's number, moved on at every end of one: another task chosen, none chosen (the list, Back), the board
  // unmounted. A `seen` answered after its viewing ended is kept by none; nor is any answer that lands under another
  // pairing than the one it was sent under, which a surface lets go of at once, before the board leaves the screen
  const viewings = useRef(0);
  const epoch = (part: Part) => part.pairing?.() ?? 0;
  useEffect(
    () => () => {
      viewings.current += 1;
    },
    [],
  );
  const begin = (key: string) => {
    viewed.current = key;
    viewings.current += 1;
    onMemory((current) => viewing(current, key));
  };

  // A card chosen by an address begins its viewing too, and writes nothing (P13); the list chosen ends the one there was
  useLayoutEffect(() => {
    if (chosen === null) {
      if (viewed.current !== null) viewings.current += 1;
      viewed.current = null;
    } else if (chosen !== viewed.current) begin(chosen);
  });

  // The `seen` for a task the person opened by an act of their own, naming the read the card draws (`card`, which may
  // be newer than the list's row); kept in the memory once the door applied it, and only by the viewing it went for. On a
  // store's part (S11) it is kept at once, whatever the hub answers, so it goes once a viewing: it takes no pending slot,
  // and nothing of it is drawn
  function see(key: string, from: BoardMemory): void {
    const part = partOf(key);
    if (part === undefined) return;
    const { host } = part;
    const drawn = part.card(idOf(key));
    if (drawn === null || drawn === 'none' || !('task' in drawn) || seeing.current.has(key)) return;
    const { task, seq } = drawn;
    const lineKey = host.newKey();
    const { line } = opened(from, task, seq, lineKey, key);
    if (line === null) return;
    if (isStore(host)) {
      const sent = transact((current) => {
        const next = opened(current, task, seq, lineKey, key);
        return { memory: next.memory, found: next.line };
      });
      if (!sent) return;
      seeing.current.add(key);
      setSeenFrom((current) => ({ ...current, [key]: task.seenSeq }));
      void host.press(sent).then(() => seeing.current.delete(key));
      return;
    }
    const during = viewings.current;
    const pairedAt = epoch(part);
    seeing.current.add(key);
    setSeenFrom((current) => ({ ...current, [key]: task.seenSeq }));
    void host.act(line).then((result) => {
      seeing.current.delete(key);
      if (viewings.current !== during || epoch(part) !== pairedAt || !appliedFor(result, lineKey)) return;
      onMemory((current) => opened(current, task, seq, lineKey, key).memory);
      onActed(key);
    });
  }

  function chooseRow(key: string): void {
    let from = memory;
    if (key !== chosen) {
      begin(key);
      from = viewing(memory, key);
    }
    // a row chosen under a tab keeps that tab, the row of the card already shown included: an address chose it, and the
    // press is the person's choice of the tab
    setPicked({ tab, chosen: key });
    onChoose(key);
    see(key, from);
  }

  // An act the surface's own layout puts the card away after: only the viewing it was pressed in
  function settled(key: string, line: BoardActLine, during: number): void {
    if (Layout !== undefined && PUTS_AWAY.has(line.act) && viewings.current === during && viewed.current === key) onChoose(null);
  }

  // A line this board claimed in the memory under the task's key (its pending line, `sending`), sent through the host
  // of the part the key names: a door's act, or a store's press
  async function send(key: string, line: BoardActLine): Promise<void> {
    const part = partOf(key);
    if (part === undefined) return;
    const { host } = part;
    const pairedAt = epoch(part);
    const during = viewings.current;
    // a line with files goes only over a connection that takes them (Y35): held, it waits under its key as it was
    if (carriesFiles(line) && !host.takesFiles) return onMemory((current) => hold(current, line.key, key));
    if (isStore(host)) return sendPress(key, part, host, line);
    const result = await host.act(line);
    if (epoch(part) !== pairedAt) return; // the memory the line was pressed in is let go
    // not had while the connection stopped taking files: held, never let go as answered
    if (carriesFiles(line) && !result.ok && result.why === 'failed' && !host.takesFiles) return onMemory((current) => hold(current, line.key, key));
    // what the door said, kept with the draft in the surface's memory, whichever board, if any, is mounted by then
    onMemory((current) => actTrouble(answered(current, line.key, result, key), line, result, !result.ok && CANNOT.has(result.why), key));
    if (result.ok) onActed(key);
    if (verdictFor(result, line.key)?.verdict === 'applied') settled(key, line, during);
  }

  // H7's M3: a line pressed at a store's hub. Recorded, or of unknown arrival, the pending act ends and what the line
  // carried leaves the field (the press is the part's from then on); refused at the hub's intake (`no`), it is a door's
  // call refused whole: the pending act ends, the field is as it was, a deferral's day goes back to its menu, and the
  // hub's words are the task's trouble
  async function sendPress(key: string, part: Part, host: StoreBoardHost, line: BoardActLine): Promise<void> {
    const pairedAt = epoch(part);
    const during = viewings.current;
    const sent = await host.press(line);
    if (epoch(part) !== pairedAt) return; // the memory the line was pressed in is let go
    if (sent.sent !== 'no') {
      onMemory((current) => recorded(current, line.key, key));
      return sent.sent === 'recorded' ? settled(key, line, during) : undefined;
    }
    const result: BoardActResult = { ok: false, why: 'refused', message: sent.message };
    onMemory((current) => dayBack(actTrouble(answered(current, line.key, result, key), line, result, false, key), key, line));
  }

  function act(key: string, task: BoardTask, kind: TaskAct, deferral?: Deferral, names = false): void {
    const part = partOf(key);
    if (part === undefined) return;
    const { host } = part;
    // A Reopen asks the host again at the press whether the door takes one (B6's W19); a reopened task keeps the tab it
    // was chosen under, as a task that closes under its card does (P17), and the list shows it under Open. A Defer and a
    // Move to Open likewise (B8's L16, K52): the task leaves the list it was on, and the list stays
    if (kind === 'reopen' || kind === 'defer' || kind === 'undefer' || kind === 'dismiss') {
      if (kind === 'reopen' ? !host.takesReopen : kind === 'dismiss' ? host.takesDismiss !== true : host.takesDefer !== true) return;
      setPicked({ tab, chosen: key });
    }
    pressed(key, part, task, kind, deferral, names);
  }

  // A press's line, built in the memory as it stands under a key minted now, and sent where that press claimed it: a
  // task with an act out, or one waiting for its files, takes no other. The line is the door's on a store's part too
  function pressed(key: string, part: Part, task: BoardTask, kind: TaskAct, deferral?: Deferral, names = false): void {
    const { host } = part;
    const lineKey = host.newKey();
    const choice = wakeChoice(task, taskMemory(memory, key), host.wakesMawsSessions);
    // a reopen, an undefer and a dismissal have nobody to wake; a deferral's wake is the menu's own box where the card draws one (L19)
    const wake = kind === 'reopen' || kind === 'undefer' || kind === 'dismiss' ? null : kind === 'defer' && choice.box !== null ? (deferral?.wake ?? false) : choice.wake;
    const line = transact((current) => {
      const kept = taskMemory(current, key);
      if (kept.pending !== null || kept.queued !== null) return { memory: current, found: null };
      // a press while files are checked or attach waits for them (§37), holding what was pressed under its key; a
      // deferral, a Move to Open and a dismissal carry no file, and go at once
      if ((kind === 'done' || kind === 'decline' || kind === 'comment') && kept.files.some((file) => file.state === 'checking' || file.state === 'attaching')) return { memory: queue(current, task, kind, lineKey, wake, key), found: null };
      const pressing = press(current, task, kind, lineKey, wake, deferral?.until ?? null, key, names);
      return { memory: pressing.memory, found: pressing.line };
    });
    if (line) void send(key, line);
  }

  // The task's line not sent, or held, claimed in the memory as it stands and sent again as it was; nothing where none
  // waits there, or another board's attempt already carries it
  function resend(key: string): void {
    const line = transact((current) => {
      const offered = again(current, key);
      return offered === null ? { memory: current, found: null } : { memory: offered.memory, found: offered.line };
    });
    if (line) void send(key, line);
  }

  // The held line under `lineKey` claimed to go again by itself (Y35): only while that very line is still held, so a
  // line made not-sent meanwhile waits for the person's Send again, and another key on the task is not taken for it
  function claimHeld(key: string, lineKey: string): BoardActLine | null | undefined {
    return transact((current) => {
      const { pending } = taskMemory(current, key);
      const offered = pending?.key === lineKey && pending.state === 'held' ? again(current, key) : null;
      return offered === null ? { memory: current, found: null } : { memory: offered.memory, found: offered.line };
    });
  }

  // A file chosen on a task's card (K38): its place taken in the task's draft at once, then checked, and staged while it
  // still stands there; one chosen where the connection takes no files, or past the draft's bound, attaches nothing and
  // nothing of it is read
  async function attachFile(key: string, file: Blob, name: string | null): Promise<void> {
    const part = partOf(key);
    if (part === undefined) return;
    const { host } = part;
    if (host.stage === undefined || host.admit === undefined || !host.takesFiles) return;
    const admitted = host.admit(); // the pairing and the connection it is chosen under, which its staging keeps to
    const ref = host.newKey();
    const placed = transact((current) => {
      const next = attach(current, key, ref, name);
      return { memory: next, found: next !== current };
    });
    if (!placed) return; // the draft is full
    const pairedAt = epoch(part);
    const check = await checkAttached(file).catch(() => null); // null: its bytes could not be read
    if (epoch(part) !== pairedAt) return; // the memory it was chosen in is let go
    // staged only where this check moved it to attaching: not where it was taken out meanwhile, on this board or another
    const attaching = transact((current) => {
      const next = checked(current, key, ref, check);
      return { memory: next, found: next !== current && taskMemory(next, key).files.some((entry) => entry.ref === ref && entry.state === 'attaching') };
    });
    if (!attaching) return settleQueued(key);
    // staged only while it still stands in the draft, asked at its turn and at each try as its admission is: a file taken
    // out while the one before it uploads is never sent
    const inDraft = () => transact((current) => ({ memory: current, found: taskMemory(current, key).files.some((entry) => entry.ref === ref) })) === true;
    const result = await host.stage(file, () => admitted() && inDraft());
    if (epoch(part) !== pairedAt) return;
    onMemory((current) => staged(current, key, ref, result));
    settleQueued(key);
  }

  // The task's waiting press, settled where one of its files' staging ends: sent as it was pressed once its files are
  // staged, let go once one was refused or taken out, each decided in the memory as it stands. It runs from the staging's
  // own end, on the surface's memory, so a press goes though the person has left the board meanwhile; the effect below
  // settles the same for what a render finds, and whichever claims it first sends it
  function settleQueued(key: string): void {
    const line = transact((current) => {
      const ready = queuedState(taskMemory(current, key));
      if (ready === 'drop') return { memory: unqueue(current, key), found: null };
      const going = ready === 'go' ? pressQueued(current, key) : null;
      return going === null ? { memory: current, found: null } : { memory: going.memory, found: going.line };
    });
    if (line) void send(key, line);
  }

  // What waits on the memory as the last render drew it, each claimed in the memory as it now stands before anything
  // goes: a press whose files are staged goes as it was pressed, under its key, and one whose file was refused or taken
  // out is let go; a held line with files goes as it was once the connection takes files again (its claim the pending
  // line's `sending`, which its attempt leaves held again if files are no longer taken), and a line not sent while they
  // are not is held (Y35). A line claimed here is sent once the effect is done, as an event's would be, through the host
  // of the part its key names, whichever card is chosen (S3)
  useEffect(() => {
    const later = (key: string, line: BoardActLine | null | undefined) => {
      if (line) queueMicrotask(() => void send(key, line));
    };
    for (const [key, kept] of Object.entries(memory.tasks)) {
      const part = partOf(key);
      if (part === undefined) continue;
      const takesFiles = part.host.takesFiles;
      const ready = queuedState(kept);
      const waiting = kept.queued?.key;
      if (ready === 'drop') onMemory((current) => (taskMemory(current, key).queued?.key === waiting && queuedState(taskMemory(current, key)) === 'drop' ? unqueue(current, key) : current));
      if (ready === 'go') {
        const line = transact((current) => {
          const going = pressQueued(current, key);
          return going === null || going.line.key !== waiting ? { memory: current, found: null } : { memory: going.memory, found: going.line };
        });
        later(key, line);
      }
      const pending = kept.pending;
      if (pending === null || !carriesFiles(pending.line)) continue;
      if (!takesFiles && pending.state === 'not-sent') onMemory((current) => (taskMemory(current, key).pending?.key === pending.key && taskMemory(current, key).pending?.state === 'not-sent' ? hold(current, pending.key, key) : current));
      if (takesFiles && pending.state === 'held') later(key, claimHeld(key, pending.key));
    }
  });

  // Each answered press of a store's part folded once, by its mark, whichever card is chosen, the person's memory as it
  // stands deciding (S5): a press answered while its card is not mounted is folded here at the next render; and an applied
  // one the copy now shows is marked so, whichever card is chosen. Only a press
  // the render's memory would fold reaches the surface, so one never folded (a `seen`) asks for no change at every render
  useEffect(() => {
    for (const part of parts) {
      if (part.machine === null || !isStore(part.host)) continue;
      const { ref } = part.machine;
      for (const entry of part.presses) {
        const mark = pressMark(ref, entry.key);
        const at = taskKey(ref, entry.record);
        if (fold(memory, mark, at, entry) !== memory) onMemory((current) => fold(current, mark, at, entry));
        // an applied act retires its acknowledgment the first time the copy shows it, for good (M3): the task's next act
        // may move the copy on in a way that no longer reads as this one's
        if (memory.presses?.[mark] !== 'shown') {
          const drawn = part.card(entry.record);
          if (drawn !== null && drawn !== 'none' && 'task' in drawn && appliedInCopy(entry, drawn.task)) onMemory((current) => settlePress(current, mark));
        }
      }
    }
  });

  // The Mac a card names on its id line, where the board has more than one part (ux-wave)
  const labelOf = (part: Part) => (parts.length > 1 ? (part.machine?.name ?? null) : null);
  // A press of the owner's that still needs them, by task, drawn on its row (ux-wave): one whose arrival is not known
  // over one not applied whose note stands on its card, and that over one whose answer cannot be read, which may have
  // applied it
  const flagsOf = (part: Part): ReadonlyMap<string, RowFlag> => {
    const flags = new Map<string, RowFlag>();
    if (part.machine === null) return flags;
    for (const entry of part.presses) {
      const drawn = drawnPress(entry, part.machine.name, memory.presses?.[pressMark(part.machine.ref, entry.key)], null, now);
      const flag: RowFlag | null = drawn?.is === 'unknown' ? 'not-confirmed' : drawn?.is === 'not-applied' ? (drawn.unread ? 'unread' : 'not-applied') : null;
      const had = flags.get(entry.record);
      if (flag !== null && (had === undefined || FLAG_RANK[flag] < FLAG_RANK[had])) flags.set(entry.record, flag);
    }
    return flags;
  };
  // What the list draws of each part, what the owner already did among it (S6)
  // A store's part draws a task whose `seen` this viewing pressed as no longer updated on its row (S11: "Updated" clears
  // at once), its copy saying so only once its Mac has applied the press and synced; but not where the copy has moved
  // past the `seq` that `seen` named (S11: the task's `agentSeq`), whose newer update the person has not seen
  const seenOff = (part: Part): BoardRead | null => {
    const { board, machine } = part;
    if (machine === null || !isStore(part.host) || board === null || !board.ok) return board;
    const seen = (task: BoardTask) => task.updated && (memory.tasks[taskKey(machine.ref, task.id)]?.seen ?? -1) >= task.agentSeq;
    return board.board.tasks.some(seen) ? { ...board, board: { ...board.board, tasks: board.board.tasks.map((task) => (seen(task) ? { ...task, updated: false } : task)) } } : board;
  };
  const listParts: ListPart[] = parts.map((part) => ({
    machine: part.machine,
    home: part.home,
    board: seenOff(part),
    trouble: part.trouble,
    closed: part.closed,
    closedTrouble: part.closedTrouble,
    stubs: part.stubs,
    unread: part.unread,
    copy: part.copy,
    awaiting: part.presses.length === 0 || !part.board?.ok ? new Map() : awaiting(part.presses, part.board.board.tasks),
    flags: flagsOf(part),
  }));
  // KS3: a part's line under a card's head, where its copy is behind, or (H8) the hub cannot be used
  const behindOfPart = (part: Part) => {
    const { machine, copy } = part;
    if (machine === null || copy === null || copy.gone) return null;
    if (hub !== null) return { text: hub.card };
    return copyBehind(copy, now) ? behindOf(machine.name, copy, now, 'card') : null;
  };

  const cardView = () => {
    if (chosen === null || chosenPart === undefined) return null;
    const part = chosenPart;
    const { board, trouble, host } = part;
    if (chosenCard === 'none') return <p className="m-0 p-6 text-center text-fg-muted">{W.noTask(part.machine?.name ?? null)}</p>;
    if (chosenCard !== null && 'trouble' in chosenCard) return <ReadNote trouble={chosenCard.trouble} />;
    if (chosenCard !== null && 'stub' in chosenCard) return <StubCard stub={chosenCard.stub} mac={part.machine?.name ?? null} behind={behindOfPart(part)} label={labelOf(part)} popup={Layout !== undefined} />;
    if (chosenCard !== null && !('task' in chosenCard)) return <ReadNote read={chosenCard} />;
    if (chosenCard === null) {
      // not read yet: where the list is not beside it, why the board could not be read stands in the card's place
      if (wide && Layout === undefined) return null;
      if (board !== null && !board.ok) return <ReadNote read={board} />;
      if (board !== null && Layout !== undefined) return <Reading />; // a popup is never empty
      return board !== null ? null : trouble !== null ? <ReadNote trouble={trouble} /> : <Reading />;
    }
    const { task, set, files, links, namesDeferral } = chosenCard;
    const key = chosen;
    const kept = taskMemory(memory, key);
    const failed = kept.trouble;
    const boardCannot = board !== null && !board.ok && CANNOT.has(board.why) ? W.cannot[board.why as keyof typeof W.cannot] : null;
    const cannot = failed?.cannot ? failed.message : (partCannot(part.machine, part.copy) ?? boardCannot);
    const machineRef = part.machine?.ref ?? null; // a press's mark is its machine's and its key (S4)
    return (
      <div className={Layout === undefined ? 'min-w-0' : 'flex min-h-0 min-w-0 flex-1 flex-col'} onPointerDownCapture={() => see(key, memory)} onKeyDownCapture={() => see(key, memory)}>
        <TaskCard
          scope={key}
          popup={Layout !== undefined}
          task={task}
          memory={kept}
          host={host}
          current={host.current(task.id)}
          set={set}
          files={files}
          links={links}
          updated={task.updated || kept.seen !== null}
          since={kept.seen !== null ? (seenFrom[key] ?? task.seenSeq) : task.seenSeq}
          cannot={cannot}
          paused={isStore(host) ? (hub?.acts ?? null) : null}
          trouble={failed !== null && !failed.cannot ? failed.message : null}
          unanswered={failed === null || !failed.answered}
          canReopen={host.takesReopen}
          canDefer={host.takesDefer === true}
          canDismiss={host.takesDismiss === true}
          canAttach={host.stage !== undefined && host.admit !== undefined && host.takesFiles}
          now={now}
          mac={part.machine?.name ?? null}
          behind={behindOfPart(part)}
          label={labelOf(part)}
          presses={part.presses.filter((entry) => entry.record === task.id)}
          markOf={(pressKey) => (machineRef === null ? undefined : memory.presses?.[pressMark(machineRef, pressKey)])}
          onCancelPress={isStore(host) ? (pressKey) => host.cancel(pressKey) : undefined}
          onAgainPress={isStore(host) ? (pressKey) => host.again(pressKey) : undefined}
          onClosePress={(pressKey) => {
            if (machineRef !== null) onMemory((current) => closePress(current, pressMark(machineRef, pressKey)));
          }}
          onNote={(note) => onMemory((current) => ({ ...current, tasks: { ...current.tasks, [key]: { ...taskMemory(current, key), note: cutTo(note, NOTE_MAX) } } }))}
          onWake={(wake) => onMemory((current) => ({ ...current, tasks: { ...current.tasks, [key]: { ...taskMemory(current, key), wake } } }))}
          onAct={(kind, deferral) => act(key, task, kind, deferral, isStore(host) || namesDeferral === true)} // H8's T7: a store's press always names the deferral shown
          onAgain={() => resend(key)}
          onAttach={(file, name) => void attachFile(key, file, name)}
          onDetach={(ref) => onMemory((current) => detach(current, key, ref))}
          onTag={(tag) => {
            onView(withFilters(view, tab, { tag }));
            if (Layout !== undefined) onChoose(null); // the list it narrows is under the card
          }}
        />
      </div>
    );
  };

  const list: TaskListProps = {
    parts: listParts,
    machine: many ? props.machine : null,
    onMachine: many ? props.onMachine : undefined,
    tab,
    onTab: showTab,
    view,
    onView,
    search,
    onSearch: setSearch,
    chosen,
    onRow: chooseRow,
    hrefOf,
    hubLine: hub?.list ?? null,
    second: tells ? memory.second.filter((note) => refOfKey(note.task).machine === null) : memory.second,
    onCloseNote: (key) => onMemory((current) => ({ ...current, second: current.second.filter((note) => note.task !== key) })),
    now,
  };
  if (Layout !== undefined) return <Layout list={list} chosen={chosen} title={chosenTask?.title ?? (chosenCard !== null && chosenCard !== 'none' && 'stub' in chosenCard ? chosenCard.stub.title : null)} onClose={() => onChoose(null)}>{cardView()}</Layout>;

  // The list and the card each keep their place among the board's children whether it is wide or narrow, so a width
  // crossing the line between them restyles the card and does not mount it again (its pictures, frames and the scroll
  // inside it are kept)
  return (
    <div ref={ref} data-task-board={wide ? 'wide' : 'narrow'} className="flex min-h-0 min-w-0 flex-1 bg-bg text-ui text-fg">
      {(wide || chosen === null) && <div className={wide ? 'flex min-h-0 w-[340px] flex-none flex-col border-r border-border' : 'flex min-h-0 min-w-0 flex-1 flex-col'}><TaskList {...list} /></div>}
      {(wide || chosen !== null) && (
        <div className={wide ? 'flex min-h-0 min-w-0 flex-1 justify-center overflow-y-auto px-6 pt-4 pb-6' : 'min-h-0 min-w-0 flex-1 overflow-y-auto p-3'}>
          {chosen === null && parts.some(holdsAny) && <p className="m-auto text-fg-muted">{W.choose}</p>}
          <div className={chosen === null ? 'hidden' : wide ? 'w-full max-w-[640px] self-start' : 'min-w-0'}>{cardView()}</div>
        </div>
      )}
    </div>
  );
}
