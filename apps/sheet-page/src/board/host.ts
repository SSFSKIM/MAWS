// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// what the board's components ask of a surface, answered through the page's requests (../api.ts), each of which carries
// the credential only on a proven connection. A new line goes out only for a task that is current, its card drawn from
// a read of the connection it would go out on (the board's store says), as the sheet's host sends nothing on a model
// that is not fresh: otherwise it makes no request and is answered `failed`. A line this host let go before goes again
// as it was, current or not, for as long as its act is unanswered: changing it would be another line under a used key,
// and the door answers the same line again with its first verdict. A line is kept only while the door has given its act
// no verdict, and only within one pairing (the store's `pairing()`, which moves at a pairing's change and at a proven
// revocation, never at an ordinary reconnect): a line answered, or kept under another pairing, is a new line again.
// Whether MAWS wakes a MAWS-run session is read from the board's last read each time it is asked. A key is a UUID in
// lower case from getRandomValues, which a page that is no secure context has (T21). A link opens in a new tab that has
// no opener.
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import type { TaskBoardHost } from '../../../../src/renderer/src/task-board';
import type { BoardApi } from '../api';
import { BOARD } from '../copy';

const HEX = '0123456789abcdef';

/** A version 4 UUID in lower case, from 16 random bytes. */
function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  let hex = '';
  for (const byte of bytes) hex += HEX[byte >> 4]! + HEX[byte & 15]!;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The door is done with a line once it gave its act a verdict, or refused the call whole (it never will take it)
const settled = (key: string, result: BoardActResult) => (result.ok ? result.verdicts.some((verdict) => verdict.key === key) : result.why === 'refused');

export function pageBoardHost(deps: {
  api: Pick<BoardApi, 'act'>;
  current(task: string): boolean; // the board's store's P21
  pairing(): number; // the board's store's pairing, which a line is kept under
  wakesMaws(): boolean; // the board's last snapshot read's word, false where absent (P12)
  open?: (url: string, target: string, features: string) => unknown;
}): TaskBoardHost {
  const unanswered = new Map<string, BoardActLine>(); // each key let go and not yet answered, with the line it carried
  let under = deps.pairing();
  return {
    newKey,
    async act(line): Promise<BoardActResult> {
      if (deps.pairing() !== under) {
        unanswered.clear(); // a pairing's lines are not another's
        under = deps.pairing();
      }
      const before = unanswered.get(line.key);
      if (before === undefined && !deps.current(line.task)) return { ok: false, why: 'failed', message: BOARD.notRead };
      const going = before ?? line;
      unanswered.set(going.key, going);
      const result = await deps.api.act([going]);
      if (settled(going.key, result) && unanswered.get(going.key) === going) unanswered.delete(going.key);
      return result;
    },
    current: (task) => deps.current(task),
    get wakesMawsSessions() {
      return deps.wakesMaws();
    },
    openLink: (url) => void (deps.open ? deps.open(url, '_blank', 'noopener,noreferrer') : window.open(url, '_blank', 'noopener,noreferrer')),
  };
}
