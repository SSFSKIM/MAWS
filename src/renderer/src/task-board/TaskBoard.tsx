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
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { checkAttached } from '@shared/attached-files/stage';
import { isDeferred, showsLater, type BoardActLine, type BoardActResult, type BoardRead, type BoardTask } from '@shared/task-board/model';
import type { BoardView } from '@shared/task-board/view';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';
import { actTrouble, again, answered, attach, carriesFiles, checked, detach, hold, opened, press, pressQueued, queue, queuedState, staged, taskMemory, unqueue, viewing, wakeChoice, type BoardMemory } from './memory';
import { NOTE_MAX, TaskCard, type Deferral, type TaskAct } from './TaskCard';
import { ReadNote, TaskList, withFilters, type BoardTab, type BoardUnreadableRead } from './TaskList';
import { cutTo } from './words';

export const BOARD_WIDE_PX = 900; // K1: the board's own width at which the card stands beside the list

export interface TaskBoardProps {
  board: BoardRead | null; // the open tasks as last read, or why they could not be; null before the first read
  trouble?: 'unavailable' | 'failed' | null; // the last read was not had; the board as it was stays
  closed: BoardRead | null; // the closed tasks, once their tab has shown
  closedTrouble?: 'unavailable' | 'failed' | null; // the last read of the closed tasks was not had; those as they were stay
  // the task as the surface last read it, with that read's `seq` and, where its reader printed one, its `set`, and
  // whether that read allows the task's files (B7's Y23) and its linked copies (B9's N17); 'none': the store holds no such task; a read's failure: why
  // sminos could not read it, or `trouble`, the surface's request for it not answered; null: not read yet
  card(task: string): { task: BoardTask; seq: number; set?: number; files?: boolean; links?: boolean } | 'none' | BoardUnreadableRead | { trouble: 'unavailable' | 'failed' } | null;
  chosen: string | null; // the chosen task (null: the list)
  onChoose(task: string | null): void;
  view: BoardView; // each tab's filters and sort, as the surface keeps them (B6's W16, W17)
  onView(view: BoardView): void; // the person changed them
  hrefOf?: (task: string) => string; // a row is an anchor where the surface has addresses
  host: TaskBoardHost;
  memory: BoardMemory;
  // applies `update` at once to the memory as it stands, before it returns (a store's set): what the board sends is
  // decided on what the update found there, so a change another board or a remount made first is never sent over
  onMemory(update: (memory: BoardMemory) => BoardMemory): void;
  onClosedShown?(shown: boolean): void; // the Closed tab shows, or no longer does: the surface reads the closed tasks while it does
  onActed?(task: string): void; // the door answered an act on the task: the surface reads it again
  // what the surface keeps under one pairing, moved on when it lets that go (the page's store's `pairing()`): an answer
  // that lands under another is written nowhere, since the memory it would change is no longer the one it was sent from
  pairing?(): number;
}

const CANNOT = new Set(['not-installed', 'not-runnable', 'old-sminos']);
const appliedFor = (result: BoardActResult, key: string) => result.ok && result.verdicts.some((verdict) => verdict.key === key && verdict.verdict === 'applied');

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

export function TaskBoard(props: TaskBoardProps) {
  const { board, trouble = null, closed, closedTrouble = null, card, chosen, onChoose, view, onView, hrefOf, host, memory, onMemory, onClosedShown, onActed, pairing } = props;
  const [ref, wide] = useWide();
  const now = useNow();
  // the tab as the person last picked it, and the chosen task it was picked with: a task chosen by an address and not
  // open is shown under the Closed tab (P17), and a task that closes while its card is open keeps the tab it was chosen
  // under
  const [picked, setPicked] = useState<{ tab: BoardTab; chosen: string | null } | null>(null);
  const [search, setSearch] = useState('');
  // the seenSeq a viewing began from, by task, where this viewing sent a `seen`: its new comments stay marked (K11)
  const [seenFrom, setSeenFrom] = useState<Readonly<Record<string, number>>>({});
  const viewed = useRef<string | null>(null); // the task whose viewing is the present one
  // A change of the memory as it stands, and what it found there: what to send, whether a file may be read or staged.
  // Decided on the surface's memory and on no render's copy of it, which another board, a remount or a reset may have
  // moved on from; undefined where the surface did not apply it at once
  function transact<T>(step: (current: BoardMemory) => { memory: BoardMemory; found: T }): T | undefined {
    let found: T | undefined;
    onMemory((current) => {
      const next = step(current);
      found = next.found;
      return next.memory;
    });
    return found;
  }
  const seeing = useRef(new Set<string>()); // the tasks a `seen` is out for

  const chosenCard = chosen === null ? null : card(chosen);
  const chosenTask = chosenCard !== null && chosenCard !== 'none' && 'task' in chosenCard ? chosenCard.task : null;
  const later = showsLater(board);
  // a task chosen by an address and deferred is shown under Later (K52), where the board drawn has that tab
  const shownTab: BoardTab =
    picked !== null && picked.chosen === chosen ? picked.tab : chosenTask !== null && chosenTask.state !== 'open' ? 'closed' : chosenTask !== null && later && isDeferred(chosenTask) ? 'later' : (picked?.tab ?? 'open');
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
  const epoch = () => pairing?.() ?? 0;
  useEffect(
    () => () => {
      viewings.current += 1;
    },
    [],
  );
  const begin = (task: string) => {
    viewed.current = task;
    viewings.current += 1;
    onMemory((current) => viewing(current, task));
  };

  // A card chosen by an address begins its viewing too, and writes nothing (P13); the list chosen ends the one there was
  useLayoutEffect(() => {
    if (chosen === null) {
      if (viewed.current !== null) viewings.current += 1;
      viewed.current = null;
    } else if (chosen !== viewed.current) begin(chosen);
  });

  // The `seen` for a task the person opened by an act of their own, naming the read the card draws (`card`, which may
  // be newer than the list's row); kept in the memory once the door applied it, and only by the viewing it went for
  function see(id: string, from: BoardMemory): void {
    const drawn = card(id);
    if (drawn === null || drawn === 'none' || !('task' in drawn) || seeing.current.has(id)) return;
    const { task, seq } = drawn;
    const key = host.newKey();
    const { line } = opened(from, task, seq, key);
    if (line === null) return;
    const during = viewings.current;
    const pairedAt = epoch();
    seeing.current.add(id);
    setSeenFrom((current) => ({ ...current, [id]: task.seenSeq }));
    void host.act(line).then((result) => {
      seeing.current.delete(id);
      if (viewings.current !== during || epoch() !== pairedAt || !appliedFor(result, key)) return;
      onMemory((current) => opened(current, task, seq, key).memory);
      onActed?.(id);
    });
  }

  function chooseRow(task: BoardTask): void {
    let from = memory;
    if (task.id !== chosen) {
      begin(task.id);
      from = viewing(memory, task.id);
    }
    // a row chosen under a tab keeps that tab, the row of the card already shown included: an address chose it, and the
    // press is the person's choice of the tab
    setPicked({ tab, chosen: task.id });
    onChoose(task.id);
    see(task.id, from);
  }

  // A line this board claimed in the memory (its pending line, `sending`), sent
  async function send(line: BoardActLine): Promise<void> {
    const pairedAt = epoch();
    // a line with files goes only over a connection that takes them (Y35): held, it waits under its key as it was
    if (carriesFiles(line) && !host.takesFiles) return onMemory((current) => hold(current, line.key));
    const result = await host.act(line);
    if (epoch() !== pairedAt) return; // the memory the line was pressed in is let go
    // not had while the connection stopped taking files: held, never let go as answered
    if (carriesFiles(line) && !result.ok && result.why === 'failed' && !host.takesFiles) return onMemory((current) => hold(current, line.key));
    // what the door said, kept with the draft in the surface's memory, whichever board, if any, is mounted by then
    onMemory((current) => actTrouble(answered(current, line.key, result), line, result, !result.ok && CANNOT.has(result.why)));
    if (result.ok) onActed?.(line.task);
  }

  function act(task: BoardTask, kind: TaskAct, deferral?: Deferral): void {
    // A Reopen asks the host again at the press whether the door takes one (B6's W19); a reopened task keeps the tab it
    // was chosen under, as a task that closes under its card does (P17), and the list shows it under Open. A Defer and a
    // Move to Open likewise (B8's L16, K52): the task leaves the list it was on, and the list stays
    if (kind === 'reopen' || kind === 'defer' || kind === 'undefer' || kind === 'dismiss') {
      if (kind === 'reopen' ? !host.takesReopen : kind === 'dismiss' ? host.takesDismiss !== true : host.takesDefer !== true) return;
      setPicked({ tab, chosen: task.id });
    }
    pressed(task, kind, deferral);
  }

  // A press's line, built in the memory as it stands under a key minted now, and sent where that press claimed it: a
  // task with an act out, or one waiting for its files, takes no other
  function pressed(task: BoardTask, kind: TaskAct, deferral?: Deferral): void {
    const key = host.newKey();
    const choice = wakeChoice(task, taskMemory(memory, task.id), host.wakesMawsSessions);
    // a reopen, an undefer and a dismissal have nobody to wake; a deferral's wake is the menu's own box where the card draws one (L19)
    const wake = kind === 'reopen' || kind === 'undefer' || kind === 'dismiss' ? null : kind === 'defer' && choice.box !== null ? (deferral?.wake ?? false) : choice.wake;
    const line = transact((current) => {
      const kept = taskMemory(current, task.id);
      if (kept.pending !== null || kept.queued !== null) return { memory: current, found: null };
      // a press while files are checked or attach waits for them (§37), holding what was pressed under its key; a
      // deferral, a Move to Open and a dismissal carry no file, and go at once
      if ((kind === 'done' || kind === 'decline' || kind === 'comment') && kept.files.some((file) => file.state === 'checking' || file.state === 'attaching')) return { memory: queue(current, task, kind, key, wake), found: null };
      const pressing = press(current, task, kind, key, wake, deferral?.until ?? null);
      return { memory: pressing.memory, found: pressing.line };
    });
    if (line) void send(line);
  }

  // The task's line not sent, or held, claimed in the memory as it stands and sent again as it was; nothing where none
  // waits there, or another board's attempt already carries it
  function resend(task: string): void {
    const line = transact((current) => {
      const offered = again(current, task);
      return offered === null ? { memory: current, found: null } : { memory: offered.memory, found: offered.line };
    });
    if (line) void send(line);
  }

  // The held line under `key` claimed to go again by itself (Y35): only while that very line is still held, so a line
  // made not-sent meanwhile waits for the person's Send again, and another key on the task is not taken for it
  function claimHeld(task: string, key: string): BoardActLine | null | undefined {
    return transact((current) => {
      const { pending } = taskMemory(current, task);
      const offered = pending?.key === key && pending.state === 'held' ? again(current, task) : null;
      return offered === null ? { memory: current, found: null } : { memory: offered.memory, found: offered.line };
    });
  }

  // A file chosen on a task's card (K38): its place taken in the task's draft at once, then checked, and staged while it
  // still stands there; one chosen where the connection takes no files, or past the draft's bound, attaches nothing and
  // nothing of it is read
  async function attachFile(id: string, file: Blob, name: string | null): Promise<void> {
    if (host.stage === undefined || host.admit === undefined || !host.takesFiles) return;
    const admitted = host.admit(); // the pairing and the connection it is chosen under, which its staging keeps to
    const ref = host.newKey();
    const placed = transact((current) => {
      const next = attach(current, id, ref, name);
      return { memory: next, found: next !== current };
    });
    if (!placed) return; // the draft is full
    const pairedAt = epoch();
    const check = await checkAttached(file).catch(() => null); // null: its bytes could not be read
    if (epoch() !== pairedAt) return; // the memory it was chosen in is let go
    // staged only where this check moved it to attaching: not where it was taken out meanwhile, on this board or another
    const attaching = transact((current) => {
      const next = checked(current, id, ref, check);
      return { memory: next, found: next !== current && taskMemory(next, id).files.some((entry) => entry.ref === ref && entry.state === 'attaching') };
    });
    if (!attaching) return settleQueued(id);
    // staged only while it still stands in the draft, asked at its turn and at each try as its admission is: a file taken
    // out while the one before it uploads is never sent
    const inDraft = () => transact((current) => ({ memory: current, found: taskMemory(current, id).files.some((entry) => entry.ref === ref) })) === true;
    const result = await host.stage(file, () => admitted() && inDraft());
    if (epoch() !== pairedAt) return;
    onMemory((current) => staged(current, id, ref, result));
    settleQueued(id);
  }

  // The task's waiting press, settled where one of its files' staging ends: sent as it was pressed once its files are
  // staged, let go once one was refused or taken out, each decided in the memory as it stands. It runs from the staging's
  // own end, on the surface's memory, so a press goes though the person has left the board meanwhile; the effect below
  // settles the same for what a render finds, and whichever claims it first sends it
  function settleQueued(id: string): void {
    const line = transact((current) => {
      const ready = queuedState(taskMemory(current, id));
      if (ready === 'drop') return { memory: unqueue(current, id), found: null };
      const going = ready === 'go' ? pressQueued(current, id) : null;
      return going === null ? { memory: current, found: null } : { memory: going.memory, found: going.line };
    });
    if (line) void send(line);
  }

  // What waits on the memory as the last render drew it, each claimed in the memory as it now stands before anything
  // goes: a press whose files are staged goes as it was pressed, under its key, and one whose file was refused or taken
  // out is let go; a held line with files goes as it was once the connection takes files again (its claim the pending
  // line's `sending`, which its attempt leaves held again if files are no longer taken), and a line not sent while they
  // are not is held (Y35). A line claimed here is sent once the effect is done, as an event's would be
  const takesFiles = host.takesFiles;
  useEffect(() => {
    const later = (line: BoardActLine | null | undefined) => {
      if (line) queueMicrotask(() => void send(line));
    };
    for (const [id, kept] of Object.entries(memory.tasks)) {
      const ready = queuedState(kept);
      const waiting = kept.queued?.key;
      if (ready === 'drop') onMemory((current) => (taskMemory(current, id).queued?.key === waiting && queuedState(taskMemory(current, id)) === 'drop' ? unqueue(current, id) : current));
      if (ready === 'go') {
        const line = transact((current) => {
          const going = pressQueued(current, id);
          return going === null || going.line.key !== waiting ? { memory: current, found: null } : { memory: going.memory, found: going.line };
        });
        later(line);
      }
      const pending = kept.pending;
      if (pending === null || !carriesFiles(pending.line)) continue;
      if (!takesFiles && pending.state === 'not-sent') onMemory((current) => (taskMemory(current, id).pending?.key === pending.key && taskMemory(current, id).pending?.state === 'not-sent' ? hold(current, pending.key) : current));
      if (takesFiles && pending.state === 'held') later(claimHeld(id, pending.key));
    }
  });

  const boardCannot = board !== null && !board.ok && CANNOT.has(board.why) ? W.cannot[board.why as keyof typeof W.cannot] : null;

  const cardView = () => {
    if (chosen === null) return null;
    if (chosenCard === 'none') return <p className="m-0 p-6 text-center text-fg-muted">{W.noTask}</p>;
    if (chosenCard !== null && 'trouble' in chosenCard) return <ReadNote trouble={chosenCard.trouble} />;
    if (chosenCard !== null && !('task' in chosenCard)) return <ReadNote read={chosenCard} />;
    if (chosenCard === null) {
      // not read yet: where the list is not beside it, why the board could not be read stands in the card's place
      if (wide) return null;
      if (board !== null && !board.ok) return <ReadNote read={board} />;
      return board === null && trouble !== null ? <ReadNote trouble={trouble} /> : null;
    }
    const { task, set, files, links } = chosenCard;
    const kept = taskMemory(memory, task.id);
    const failed = kept.trouble;
    return (
      <div
        className="min-w-0"
        onPointerDownCapture={() => see(task.id, memory)}
        onKeyDownCapture={() => see(task.id, memory)}
      >
        <TaskCard
          task={task}
          memory={kept}
          host={host}
          current={host.current(task.id)}
          set={set}
          files={files}
          links={links}
          updated={task.updated || kept.seen !== null}
          since={kept.seen !== null ? (seenFrom[task.id] ?? task.seenSeq) : task.seenSeq}
          cannot={failed?.cannot ? failed.message : boardCannot}
          trouble={failed !== null && !failed.cannot ? failed.message : null}
          unanswered={failed === null || !failed.answered}
          canReopen={host.takesReopen}
          canDefer={host.takesDefer === true}
          canDismiss={host.takesDismiss === true}
          canAttach={host.stage !== undefined && host.admit !== undefined && host.takesFiles}
          now={now}
          onNote={(note) => onMemory((current) => ({ ...current, tasks: { ...current.tasks, [task.id]: { ...taskMemory(current, task.id), note: cutTo(note, NOTE_MAX) } } }))}
          onWake={(wake) => onMemory((current) => ({ ...current, tasks: { ...current.tasks, [task.id]: { ...taskMemory(current, task.id), wake } } }))}
          onAct={(kind, deferral) => act(task, kind, deferral)}
          onAgain={() => resend(task.id)}
          onAttach={(file, name) => void attachFile(task.id, file, name)}
          onDetach={(ref) => onMemory((current) => detach(current, task.id, ref))}
          onTag={(tag) => onView(withFilters(view, tab, { tag }))}
        />
      </div>
    );
  };

  const list = (
    <TaskList
      board={board}
      trouble={trouble}
      closed={closed}
      closedTrouble={closedTrouble}
      tab={tab}
      onTab={showTab}
      view={view}
      onView={onView}
      search={search}
      onSearch={setSearch}
      chosen={chosen}
      onRow={chooseRow}
      hrefOf={hrefOf}
      second={memory.second}
      onCloseNote={(task) => onMemory((current) => ({ ...current, second: current.second.filter((note) => note.task !== task) }))}
      now={now}
    />
  );

  // The list and the card each keep their place among the board's children whether it is wide or narrow, so a width
  // crossing the line between them restyles the card and does not mount it again (its pictures, frames and the scroll
  // inside it are kept)
  return (
    <div ref={ref} data-task-board={wide ? 'wide' : 'narrow'} className="flex min-h-0 min-w-0 flex-1 bg-bg text-ui text-fg">
      {(wide || chosen === null) && <div className={wide ? 'flex min-h-0 w-[340px] flex-none flex-col border-r border-border' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>{list}</div>}
      {(wide || chosen !== null) && (
        <div className={wide ? 'flex min-h-0 min-w-0 flex-1 justify-center overflow-y-auto px-6 pt-4 pb-6' : 'min-h-0 min-w-0 flex-1 overflow-y-auto p-3'}>
          <div className={wide ? 'w-full max-w-[640px] self-start' : 'min-w-0'}>{cardView()}</div>
        </div>
      )}
    </div>
  );
}
