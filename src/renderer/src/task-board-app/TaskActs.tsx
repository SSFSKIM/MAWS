// Done on a task outside its card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md; the picture's "Task for
// you"): under a task on a session's cards, with Open. It is the board's own (../task-board/TaskBoard.tsx): the same line
// under a key minted at the press, the board's one memory, the window's one host, the same wake choice, said here since no
// box is drawn. A task the person began a note or attached a file for has no Done here: it would send words that are not
// shown. Another Mac's goes to its copy as from its card, and is taken back or sent again there. The pointer's press counts
// once the block has stood where it is (../request-card/steady-press.ts), since a task that goes leaves the next one in
// its place.
import { useRef, type MouseEvent, type RefObject } from 'react';
import type { BoardActLine, BoardTask } from '@shared/task-board/model';
import { taskKey } from '@shared/task-board/presses';
import { CardButton, Muted } from '../request-card/controls';
import { useSteadyPress } from '../request-card/steady-press';
import { cardOf, taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { again, answered, BOARD_WORDS, press, taskMemory, wakeChoice, type TaskMemory } from '../task-board';
import { actTrouble, recorded } from '../task-board/memory';
import { TASKS } from './copy';
import { windowTaskBoardHost } from './host';
import { otherMacs } from './other-macs';
import { otherMacHost } from './other-macs-host';

const CANNOT = new Set(['not-installed', 'not-runnable', 'old-sminos']); // the page's: no act can be sent at all

async function send(id: string, line: BoardActLine): Promise<void> {
  const result = await windowTaskBoardHost().act(line);
  taskBoard.remember((memory) => actTrouble(answered(memory, line.key, result, id), line, result, !result.ok && CANNOT.has(result.why), id));
  if (result.ok) taskBoard.acted(id);
}

// To another Mac's copy, as the board sends it: once recorded it is the copy's to show, and what the hub refused stays here
async function sendThere(mac: string, key: string, line: BoardActLine): Promise<void> {
  const during = otherMacs.generation();
  const sent = await otherMacHost(mac).press(line);
  if (otherMacs.generation() !== during) return; // signed out: the memory the line was pressed in is let go
  if (sent.sent !== 'no') return taskBoard.remember((memory) => recorded(memory, line.key, key));
  const result = { ok: false, why: 'refused', message: sent.message } as const;
  taskBoard.remember((memory) => actTrouble(answered(memory, line.key, result, key), line, result, false, key));
}

const drafted = (kept: TaskMemory) => kept.note.trim() !== '' || kept.files.length > 0 || kept.queued !== null;

function markDone(task: BoardTask, key: string, mac: string | null): void {
  const host = mac === null ? windowTaskBoardHost() : otherMacHost(mac);
  const lineKey = host.newKey();
  let line: BoardActLine | null = null;
  taskBoard.remember((memory) => {
    line = null;
    const kept = taskMemory(memory, key);
    if (kept.pending !== null || drafted(kept)) return memory;
    const pressed = press(memory, task, 'done', lineKey, wakeChoice(task, kept, host.wakesMawsSessions).wake, null, key);
    line = pressed.line;
    return pressed.memory;
  });
  if (line !== null) void (mac === null ? send(task.id, line) : sendThere(mac, key, line));
}

function sendAgain(key: string, mac: string | null): void {
  let line: BoardActLine | null = null;
  taskBoard.remember((memory) => {
    const offered = again(memory, key);
    line = offered?.line ?? null;
    return offered?.memory ?? memory;
  });
  if (line !== null) void (mac === null ? send(key, line) : sendThere(mac, key, line));
}

// Why the last act on the task was not applied, where it was not
function refusedWords({ trouble, verdict }: TaskMemory): string | null {
  if (trouble !== null) return trouble.message;
  if (verdict?.verdict === 'stale') return BOARD_WORDS.stale[verdict.act];
  return verdict?.verdict === 'refused' ? BOARD_WORDS.keyReused : null;
}

/** Done, Send again or neither, for `task` (null: not read yet, or nothing to mark), with why the last act did not take. */
export function useTaskDone(block: RefObject<HTMLElement | null>, task: BoardTask | null, mac: string | null = null) {
  const key = task === null ? '' : taskKey(mac, task.id);
  const kept = useTaskBoard((s) => taskMemory(s.memory, key));
  const current = useTaskBoard((s) => mac !== null || (cardOf(s, key)?.current ?? false));
  const here = useTaskBoard(wakesMawsOf);
  const wakesMaws = mac === null ? here : otherMacHost(mac).wakesMawsSessions;
  const steady = useSteadyPress(block, `${key}\n${task?.revision ?? ''}`);
  const { pending } = kept;
  const unsent = pending !== null && pending.state !== 'sending';
  const done = task !== null && !drafted(kept) && !unsent;
  const button = done ? (
    <CardButton
      className="text-ui-sm"
      disabled={pending !== null}
      unavailable={current ? null : TASKS.notRead}
      onPointerDown={steady.onPointerDown}
      onClick={(event: MouseEvent<HTMLButtonElement>) => steady.read(event) !== 'unsteady' && markDone(task, key, mac)}
    >
      {BOARD_WORDS.done}
    </CardButton>
  ) : unsent ? (
    <CardButton className="text-ui-sm" onClick={() => sendAgain(key, mac)}>
      {BOARD_WORDS.sendAgain}
    </CardButton>
  ) : null;
  return { button, trouble: refusedWords(kept), wakes: done && wakeChoice(task, kept, wakesMaws).wake === true };
}

/** `task` null: the board has not been read yet, so there is nothing to mark done. */
export function TaskActs({ task, onOpen, mac = null }: { task: BoardTask | null; onOpen(): void; mac?: string | null }) {
  const block = useRef<HTMLDivElement>(null);
  const { button, trouble, wakes } = useTaskDone(block, task, mac);
  return (
    <div ref={block} data-decision-buttons="" className="flex min-w-0 flex-col gap-1.5 px-2.5 pt-1">
      {trouble !== null && <p role="alert" className="m-0 text-ui-sm text-danger">{trouble}</p>}
      <div className="flex min-w-0 items-center gap-1.5">
        <CardButton className="text-ui-sm" onClick={onOpen}>
          {TASKS.openLine}
        </CardButton>
        {button}
        {wakes && <Muted className="min-w-0 truncate">{TASKS.doneWakes}</Muted>}
      </div>
    </div>
  );
}
