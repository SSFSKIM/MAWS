// The local read again (2026-12-02): the app window's page has no command that writes a line to main's log, so the
// window's console lines that carry PAGE_LOG_PREFIX (src/shared/app/page-log.ts) are written to main's console, which
// log-file.ts keeps in main.log, as ime-trace.ts takes its own lines. Only the window's own page counts: a deliverable's
// frame in the same window can log a line with the same prefix.
import type { WebContents, WebContentsConsoleMessageEventParams } from 'electron';
import { PAGE_LOG_PREFIX } from '@shared/app/page-log';

export type LoggedContents = Pick<WebContents, 'mainFrame'> & {
  on(event: 'console-message', listener: (details: Pick<WebContentsConsoleMessageEventParams, 'message' | 'frame'>) => void): unknown;
};

export function forwardPageLog(contents: LoggedContents, log: (line: string) => void = (line) => console.info(line)): void {
  contents.on('console-message', ({ message, frame }) => {
    if (frame === contents.mainFrame && message.startsWith(PAGE_LOG_PREFIX)) log(message);
  });
}
