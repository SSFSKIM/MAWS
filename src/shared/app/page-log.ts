// The app window's page has no log file of its own: a line it writes to its console with this prefix may reach main's
// log, `<profile>/logs/main.log`, but only as one of the lines main knows and words itself (src/main/page-log.ts), since
// main.log keeps whatever it is given and the page's ids can come from another machine.
export const PAGE_LOG_PREFIX = '[page] ';

/** A transcript's first history read failed: its key (an app session address) and the X2 error's code, nothing else. */
export const firstReadFailedLine = (key: string, code: string): string => `${PAGE_LOG_PREFIX}transcript: first read of ${key} failed: ${code}`;

/** Board 972: a later read of that key succeeded: its key, that failure's code and the whole ms since it, nothing else. */
export const readAfterFailureLine = (key: string, code: string, ms: number): string => `${PAGE_LOG_PREFIX}transcript: ${key} read after ${code} in ${ms} ms`;
