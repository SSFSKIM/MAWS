// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// what the board's components ask of a surface, answered through the page's requests (../api.ts), each of which carries
// the credential only on a proven connection. A new line goes out only for a task that is current, read on the
// connection it would go out on (the board's store says), as the sheet's host sends nothing on a model that is not
// fresh: otherwise it makes no request and is answered `failed`. A line this host sent before goes again as it was sent,
// current or not: changing it would be another line under a used key, and the door answers the same line again with
// its first verdict. Whether MAWS wakes a MAWS-run session is read from the board's last read each time it is asked.
// A key is a UUID in lower case from getRandomValues, which a page that is no secure context has (T21). A link opens
// in a new tab that has no opener.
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

export function pageBoardHost(deps: {
  api: Pick<BoardApi, 'act'>;
  current(task: string): boolean; // the board's store's P21
  wakesMaws(): boolean; // the board's last snapshot read's word, false where absent (P12)
  open?: (url: string, target: string, features: string) => unknown;
}): TaskBoardHost {
  const sent = new Map<string, BoardActLine>(); // each key a request was made under, with the line it carried
  return {
    newKey,
    act(line): Promise<BoardActResult> {
      const before = sent.get(line.key);
      if (before === undefined && !deps.current(line.task)) return Promise.resolve({ ok: false, why: 'failed', message: BOARD.notRead });
      const going = before ?? line;
      sent.set(going.key, going);
      return deps.api.act([going]);
    },
    current: (task) => deps.current(task),
    get wakesMawsSessions() {
      return deps.wakesMaws();
    },
    openLink: (url) => void (deps.open ? deps.open(url, '_blank', 'noopener,noreferrer') : window.open(url, '_blank', 'noopener,noreferrer')),
  };
}
