// The board on the live connection (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §9; the holder's
// H2): one message kind from the server, `{ "t": "board", "stamp" }`, which carries nothing of any task and tells a tab
// to read. In the chunk beside handler.ts, which makes one of these and calls it at three points only: a connection
// joins once its `paired` has been written, leaves where it ends, and everything stops at the handler's close.
//
// A connection that joins while the board is on is sent the stamp at once (so a tab learns the board is on from its
// first `board` message), and again whenever the stamp moves while it is joined. The stamp is `boardStamp`'s, a `stat`
// of the store's file every BOARD_STAMP_MS, never a read and never a watch: a lost file event would stall a watch. The
// poll runs only while a joined connection is open, reads the switch and the sminos home through the handler's
// accessors at each tick, and with no home stats nothing. One poll is out at a time, so a stamp read before another is
// never sent after it. What it keeps of a connection is its own (the stamp it was last sent): it reads and writes
// nothing of the sheet's snapshot state, and sending does not count as the tab being heard.
import { boardStamp } from '../../services/task-board/stamp';

export const BOARD_STAMP_MS = 500;

export type BoardMessage = { t: 'board'; stamp: string };

export interface BoardLiveDeps {
  boardOn(): boolean;
  home(): string | null;
  stampMs?: number; // a test's
  stamp?(home: string): Promise<string>; // a test's; else boardStamp. Never rejects, as boardStamp does not
}

export interface BoardLive {
  join(connection: object, send: (message: BoardMessage) => void): void; // after the connection's `paired` was written
  leave(connection: object): void; // wherever the connection ends
  close(): void; // the handler's close: nothing is joined or polled after it
}

const NO_STORE = '-'; // boardStamp's own word for a home with no store, said too where there is no home to stat

export function createBoardLive(deps: BoardLiveDeps): BoardLive {
  const stampOf = deps.stamp ?? boardStamp;
  const joined = new Map<object, { send: (message: BoardMessage) => void; told: string | null }>();
  let timer: NodeJS.Timeout | null = null;
  let polling = false;
  let again = false;
  let closed = false;

  const running = () => {
    if (joined.size > 0 && timer === null) {
      timer = setInterval(() => void poll(), deps.stampMs ?? BOARD_STAMP_MS);
      timer.unref();
    } else if (joined.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  async function poll(): Promise<void> {
    if (polling) return void (again = true);
    polling = true;
    try {
      do {
        again = false;
        if (closed || joined.size === 0 || !deps.boardOn()) return;
        const home = deps.home();
        const stamp = home === null ? NO_STORE : await stampOf(home);
        if (closed || !deps.boardOn()) return;
        for (const member of joined.values()) {
          if (member.told === stamp) continue;
          member.told = stamp;
          member.send({ t: 'board', stamp });
        }
      } while (again);
    } finally {
      polling = false;
    }
  }

  return {
    join(connection, send) {
      if (closed || !deps.boardOn()) return; // off: no message, no poll
      joined.set(connection, { send, told: null });
      running();
      void poll(); // its first `board` message, from a stamp read after it joined
    },
    leave(connection) {
      if (!joined.delete(connection)) return;
      running();
    },
    close() {
      closed = true;
      joined.clear();
      running();
    },
  };
}
