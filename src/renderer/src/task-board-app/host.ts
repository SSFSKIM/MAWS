// The app's TaskBoardHost (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q5, Q7; B2's §13, P11,
// P21): what the board's components ask of a MAWS window, answered over the wire's `taskBoard.act` to this machine's
// services. A line goes as the text `lineText` writes for it, one line a call, and the service's reading of it is the
// only one (B2's P10). A new line goes out only for a task that is current (the store's Q5): otherwise no call is made
// and it is answered `failed`. A line this host let go before goes again as it was, current or not, for as long as the
// door has given its act no verdict: changing it would be another line under a used key, and the door answers the same
// line again with its first verdict. A line is kept until a verdict for its key, or a call the door refused whole. A
// call main refused before sending it (no daemon on its link, marked so: @shared/ipc/unsent, from
// src/main/machines/task-board-peer.ts) let nothing go: a line no other call carried is answered `refused` and its key
// forgotten, so the card drops it (B2's `answered`) and the next press builds a new line from the card as it reads once
// it is current again (Q5), its wake choice included. Any other failure, the supervisor's `host_unavailable` for a call
// it sent when its link closed among them, may have reached the door, and keeps the line.
// Whether MAWS wakes a MAWS-run session is read from the board's state each time it is asked, and whether the door takes
// a reopen from the store's reads (`takesReopen`, the Task Board's B6 §28, W19) likewise. A reopen line is gated by that
// and not by `current`: new or let go before, it goes out only while a snapshot read of the link's present generation
// says the door takes it (X2: an older door refuses the whole call, and the line's verdict would be lost); one held so
// stays as it was under its key and goes again once that is so. A link opens in the
// system's browser, as a transcript's does; only an http or https one reaches it.
//
// Made once for the window (`windowTaskBoardHost`), as the local page's is, so a remount of the page forgets no key.
import type { MawsBridge } from '@shared/ipc/schema';
import { isUnsent } from '@shared/ipc/unsent';
import { lineText } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { ipc } from '../ipc/client';
import { taskBoard, useTaskBoard, wakesMawsOf } from '../stores/task-board';
import { BOARD_WORDS, verdictFor, type TaskBoardHost } from '../task-board';
import { TASKS } from './copy';

export interface AppTaskBoardStore {
  current(task: string): boolean; // the store's Q5
  wakesMaws(): boolean; // the board's state's `wakesMaws`, false while off or unknown (Q7)
  takesReopen(): boolean; // the store's word that the door takes a reopen (B6's W19)
}

const theStore: AppTaskBoardStore = { current: taskBoard.current, wakesMaws: () => wakesMawsOf(useTaskBoard.getState()), takesReopen: taskBoard.takesReopen };

// The door is done with a line once it gave its act a verdict, a reopen's among them, or refused the call whole (it
// never will take it)
const settled = (key: string, result: BoardActResult) => (result.ok ? verdictFor(result, key) !== undefined : result.why === 'refused');

const web = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export function appTaskBoardHost(client: MawsBridge = ipc, store: AppTaskBoardStore = theStore): TaskBoardHost {
  // Each key let go and not yet answered: the line it carried, the calls carrying it still out, and whether one may have
  // reached the door
  const unanswered = new Map<string, { line: BoardActLine; out: number; reached: boolean }>();
  // One call of the door with one line's text. A call the wire did not carry, or that passed its budget, is `failed`:
  // nobody knows whether the door took it, so the card offers the same line again. `unsent`: main refused it before any
  // daemon was handed it.
  const call = async (line: BoardActLine): Promise<{ result: BoardActResult; unsent: boolean }> => {
    try {
      const result = await client.invoke('taskBoard.act', { lines: [lineText(line)] });
      if (result.ok) return { result: result.value, unsent: false };
      return { result: { ok: false, why: 'failed', message: result.error.message }, unsent: isUnsent(result.error) };
    } catch (error) {
      return { result: { ok: false, why: 'failed', message: error instanceof Error ? error.message : String(error) }, unsent: false };
    }
  };
  return {
    newKey: () => crypto.randomUUID(),
    async act(line) {
      const before = unanswered.get(line.key);
      // a reopen, new or let go before, goes only to a door known on this link to take it (X2); held, a line let go before
      // stays under its key as it was, and goes again once the door is known to take it
      if ((before?.line ?? line).act === 'reopen' && !store.takesReopen()) return { ok: false, why: 'failed', message: BOARD_WORDS.reopenNotRead };
      if (before === undefined && line.act !== 'reopen' && !store.current(line.task)) return { ok: false, why: 'failed', message: TASKS.notRead };
      const going = before ?? { line, out: 0, reached: false };
      unanswered.set(going.line.key, going);
      going.out += 1;
      const { result, unsent } = await call(going.line);
      going.out -= 1;
      if (!unsent) going.reached = true;
      const never = !going.reached && going.out === 0; // no call carrying it was ever handed to a daemon
      if ((never || settled(going.line.key, result)) && unanswered.get(going.line.key) === going) unanswered.delete(going.line.key);
      return never ? { ok: false, why: 'refused', message: TASKS.unsent } : result;
    },
    current: (task) => store.current(task),
    get wakesMawsSessions() {
      return store.wakesMaws();
    },
    get takesReopen() {
      return store.takesReopen();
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
