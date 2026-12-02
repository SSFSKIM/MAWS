// The app window's page has no log file of its own: a line it writes to its console with this prefix is written to main's
// console, and so to `<profile>/logs/main.log` (src/main/page-log.ts). A diagnostic of a few ids and codes, never a
// transcript's text or a path, since main.log keeps whatever it is given.
export const PAGE_LOG_PREFIX = '[page] ';
