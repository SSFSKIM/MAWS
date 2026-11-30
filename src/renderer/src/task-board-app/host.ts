// The app's TaskBoardHost (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q5, Q7; B2's §13, P11,
// P21): what the board's components ask of a MAWS window, answered over the wire's `taskBoard.act` to this machine's
// services. A line goes as the text `lineText` writes for it, one line a call, and the service's reading of it is the
// only one (B2's P10). A new line goes out only for a task that is current (the store's Q5): otherwise no call is made
// and it is answered `failed`. A line this host let go before goes again as it was, current or not, for as long as the
// door has given its act no verdict: changing it would be another line under a used key, and the door answers the same
// line again with its first verdict. A line is kept until a verdict for its key, or a call the door refused whole.
// Whether MAWS wakes a MAWS-run session is read from the board's state each time it is asked. A link opens in the
// system's browser, as a transcript's does; only an http or https one reaches it.
//
// Made once for the window (`windowTaskBoardHost`), as the local page's is, so a remount of the page forgets no key.
import type { MawsBridge } from '@shared/ipc/schema';
import { lineText } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { ipc } from '../ipc/client';
import { taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import type { TaskBoardHost } from '../task-board';
import { TASKS } from './copy';

export interface AppTaskBoardStore {
  current(task: string): boolean; // the store's Q5
  wakesMaws(): boolean; // the board's state's `wakesMaws`, false while off or unknown (Q7)
}

const theStore: AppTaskBoardStore = { current: taskBoard.current, wakesMaws: () => wakesMawsOf(useTaskBoard.getState()) };

// The door is done with a line once it gave its act a verdict, or refused the call whole (it never will take it)
const settled = (key: string, result: BoardActResult) => (result.ok ? result.verdicts.some((verdict) => verdict.key === key) : result.why === 'refused');

const web = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export function appTaskBoardHost(client: MawsBridge = ipc, store: AppTaskBoardStore = theStore): TaskBoardHost {
  const unanswered = new Map<string, BoardActLine>(); // each key let go and not yet answered, with the line it carried
  // One call of the door with one line's text. A call the wire did not carry, or that passed its budget, is `failed`:
  // nobody knows whether the door took it, so the card offers the same line again.
  const call = async (line: BoardActLine): Promise<BoardActResult> => {
    try {
      const result = await client.invoke('taskBoard.act', { lines: [lineText(line)] });
      return result.ok ? result.value : { ok: false, why: 'failed', message: result.error.message };
    } catch (error) {
      return { ok: false, why: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  };
  return {
    newKey: () => crypto.randomUUID(),
    async act(line) {
      const before = unanswered.get(line.key);
      if (before === undefined && !store.current(line.task)) return { ok: false, why: 'failed', message: TASKS.notRead };
      const going = before ?? line;
      unanswered.set(going.key, going);
      const result = await call(going);
      if (settled(going.key, result) && unanswered.get(going.key) === going) unanswered.delete(going.key);
      return result;
    },
    current: (task) => store.current(task),
    get wakesMawsSessions() {
      return store.wakesMaws();
    },
    openLink(url) {
      if (!web(url)) return;
      void client.invoke('layout.openExternal', { url }).catch(() => {});
    },
  };
}

let windowHost: TaskBoardHost | null = null;

/** The window's one host, made at its first use. */
export function windowTaskBoardHost(): TaskBoardHost {
  return (windowHost ??= appTaskBoardHost());
}
