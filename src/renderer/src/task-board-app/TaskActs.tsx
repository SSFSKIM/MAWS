// Open and Done under a task on a session's cards (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md; the picture's
// "Task for you"). Done is the Tasks page's own (../task-board/TaskBoard.tsx): the same line under a key minted at the
// press, the board's one memory, the window's one host, the same wake choice, said here since the card draws no box. A
// task the person began a note or attached a file for has no Done here: it would send words this card does not show. The
// pointer's press counts once the block has stood where it is (../request-card/steady-press.ts), since a task that goes
// leaves the next one in its place.
import { useRef } from 'react';
import type { BoardActLine, BoardTask } from '@shared/task-board/model';
import { CardButton, Muted } from '../request-card/controls';
import { useSteadyPress } from '../request-card/steady-press';
import { cardOf, taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { again, answered, BOARD_WORDS, press, taskMemory, wakeChoice, type TaskMemory } from '../task-board';
import { actTrouble } from '../task-board/memory';
import { TASKS } from './copy';
import { windowTaskBoardHost } from './host';

const CANNOT = new Set(['not-installed', 'not-runnable', 'old-sminos']); // the page's: no act can be sent at all

async function send(id: string, line: BoardActLine): Promise<void> {
  const result = await windowTaskBoardHost().act(line);
  taskBoard.remember((memory) => actTrouble(answered(memory, line.key, result, id), line, result, !result.ok && CANNOT.has(result.why), id));
  if (result.ok) taskBoard.acted(id);
}

const drafted = (kept: TaskMemory) => kept.note.trim() !== '' || kept.files.length > 0 || kept.queued !== null;

function markDone(task: BoardTask): void {
  const host = windowTaskBoardHost();
  const key = host.newKey();
  let line: BoardActLine | null = null;
  taskBoard.remember((memory) => {
    line = null;
    const kept = taskMemory(memory, task.id);
    if (kept.pending !== null || drafted(kept)) return memory;
    const pressed = press(memory, task, 'done', key, wakeChoice(task, kept, host.wakesMawsSessions).wake);
    line = pressed.line;
    return pressed.memory;
  });
  if (line !== null) void send(task.id, line);
}

function sendAgain(id: string): void {
  let line: BoardActLine | null = null;
  taskBoard.remember((memory) => {
    const offered = again(memory, id);
    line = offered?.line ?? null;
    return offered?.memory ?? memory;
  });
  if (line !== null) void send(id, line);
}

// Why the last act on the task was not applied, where it was not
function refusedWords({ trouble, verdict }: TaskMemory): string | null {
  if (trouble !== null) return trouble.message;
  if (verdict?.verdict === 'stale') return BOARD_WORDS.stale[verdict.act];
  return verdict?.verdict === 'refused' ? BOARD_WORDS.keyReused : null;
}

/** `task` null: the board has not been read yet, so there is nothing to mark done. */
export function TaskActs({ task, onOpen }: { task: BoardTask | null; onOpen(): void }) {
  const block = useRef<HTMLDivElement>(null);
  const id = task?.id ?? '';
  const kept = useTaskBoard((s) => taskMemory(s.memory, id));
  const current = useTaskBoard((s) => cardOf(s, id)?.current ?? false);
  const wakesMaws = useTaskBoard(wakesMawsOf);
  const steady = useSteadyPress(block, `${id}\n${task?.revision ?? ''}`);
  const { pending } = kept;
  const unsent = pending !== null && pending.state !== 'sending';
  const words = refusedWords(kept);
  const done = task !== null && !drafted(kept) && !unsent;
  const wakes = done && wakeChoice(task, kept, wakesMaws).wake === true;
  return (
    <div ref={block} data-decision-buttons="" className="flex min-w-0 flex-col gap-1.5 px-2.5 pt-1">
      {words !== null && <p role="alert" className="m-0 text-ui-sm text-danger">{words}</p>}
      <div className="flex min-w-0 items-center gap-1.5">
        <CardButton className="text-ui-sm" onClick={onOpen}>
          {TASKS.openLine}
        </CardButton>
        {done && (
          <CardButton
            className="text-ui-sm"
            disabled={pending !== null}
            unavailable={current ? null : TASKS.notRead}
            onPointerDown={steady.onPointerDown}
            onClick={(event) => steady.read(event) !== 'unsteady' && markDone(task)}
          >
            {BOARD_WORDS.done}
          </CardButton>
        )}
        {unsent && (
          <CardButton className="text-ui-sm" onClick={() => sendAgain(id)}>
            {BOARD_WORDS.sendAgain}
          </CardButton>
        )}
        {wakes && <Muted className="min-w-0 truncate">{TASKS.doneWakes}</Muted>}
      </div>
    </div>
  );
}
