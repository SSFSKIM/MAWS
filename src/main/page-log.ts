// The local read again (2026-12-02): the app window's page has no command that writes a line to main's log, so the
// window's console lines that carry PAGE_LOG_PREFIX (src/shared/app/page-log.ts) are read here, as ime-trace.ts takes
// its own lines, and main writes what they say to its console, which log-file.ts keeps in main.log. Only the window's
// own page counts: a deliverable's frame in the same window can log a line with the same prefix. And only a line main
// knows, worded by main from its parts once each is checked: the page's ids can come from another machine as any
// string, newlines and paths included, which would forge or leak records in main.log. Anything else is dropped.
import type { WebContents, WebContentsConsoleMessageEventParams } from 'electron';
import { firstReadFailedLine, PAGE_LOG_PREFIX } from '@shared/app/page-log';
import { IPC_ERROR_CODES } from '@shared/ipc/errors';

export type LoggedContents = Pick<WebContents, 'mainFrame'> & {
  on(event: 'console-message', listener: (details: Pick<WebContentsConsoleMessageEventParams, 'message' | 'frame'>) => void): unknown;
};

// An app session address: a MachineRef (ref.ts's pattern), `/`, then an id of the same alphabet (a minted id is a UUID),
// each bounded at 64 characters.
const FIRST_READ_FAILED = /^\[page\] transcript: first read of ([A-Za-z0-9_-]{16,64}\/[A-Za-z0-9_-]{1,64}) failed: ([a-z_]{1,32})$/;
const CODES: ReadonlySet<string> = new Set<string>(IPC_ERROR_CODES);

// The line main writes for a page's console line, or null for a line it does not know or whose parts fail their check.
function pageLogLine(message: string): string | null {
  const match = FIRST_READ_FAILED.exec(message);
  if (match === null || !CODES.has(match[2])) return null;
  return firstReadFailedLine(match[1], match[2]);
}

export function forwardPageLog(contents: LoggedContents, log: (line: string) => void = (line) => console.info(line)): void {
  contents.on('console-message', ({ message, frame }) => {
    if (frame !== contents.mainFrame || !message.startsWith(PAGE_LOG_PREFIX)) return;
    const line = pageLogLine(message);
    if (line !== null) log(line);
  });
}
