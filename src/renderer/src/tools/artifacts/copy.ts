// Every sentence the panel's Artifacts tool shows (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M5). The kinds'
// names, the "Edited … by …" line and the record view's notices are the library's (`library/copy.ts`).

export const ARTIFACTS_TOOL_COPY = {
  title: 'Artifacts',
  scopeLabel: 'Show artifacts of',
  scopes: { session: 'This session', all: 'All' },
  openLibrary: 'Open library',
  noSession: 'Open a session to see its artifacts',
  emptySession: 'Nothing made yet', // the word cut (T546)
  emptyAll: 'No artifacts yet.',
  reading: 'Reading…', // the word cut (T548): the quiet spinner's name while the list is first read
  couldNotList: (message: string) => `Couldn’t read the artifacts: ${message}`,
  couldNotRefresh: (message: string) => `Couldn’t refresh the artifacts: ${message}`, // the last good list stays below
  retry: 'Try again',
  ownTab: 'Open in its own tab',
  back: 'Back to list', // the word cut (T556): the record bar's chevron, its name and tooltip
  // M6b: the panel summary's Artifacts section
  summary: (n: number, latestTitle: string) => `${n} ${n === 1 ? 'artifact' : 'artifacts'} · ${latestTitle}`,
  nothingYet: 'Nothing made yet',
  open: 'Open',
} as const;
