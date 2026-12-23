// Every sentence the panel's Artifacts tool shows (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M5). The kinds'
// names, the "Edited … by …" line and the record view's notices are the library's (`library/copy.ts`).

import type { StandingWords } from '../../panel/session-standing';

export const ARTIFACTS_TOOL_COPY = {
  title: 'Artifacts',
  scopeLabel: 'Show artifacts of',
  scopes: { session: 'This session', all: 'All' },
  openLibrary: 'Open library',
  // why This session's list is not asked for (the right sidebar's five states), and the way to what the machine does list
  standing: { subject: 'Artifacts', open: 'Open a session to see its artifacts', none: 'It keeps no artifacts here.', unsent: 'artifacts' } satisfies StandingWords,
  showAll: 'Show all artifacts there',
  emptySession: 'Nothing made yet', // the word cut (T546)
  emptyAll: 'No artifacts yet.',
  reading: 'Reading the artifacts',
  failed: 'Could not read the artifacts', // before any answer; after one, `couldNotRefresh` stands over the last good list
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
