// OX9 grades of `folder.*` (`../grades.ts`; M4's rubric in docs/doperpowers/plans/2026-10-27-p5-o1-seams.md). RW9 F1: reads
// of a folder no session is in, so no session's rank gives them: the endpoint's rows ask for one of the machine's member
// owners before the grade is read (src/endpoint/offers.ts), and the machine judges the folder itself.
import type { CommandGrades } from '../grades';

export const grades = {
  'folder.open': 'list',
  'folder.list': 'list',
  'folder.read': 'list',
  'folder.watch': 'list',
  'folder.unwatch': 'list',
  'folder.git.watch': 'list', // RW9 F4
  'folder.git.unwatch': 'list',
  'folder.git.diff': 'list',
  'folder.git.changesSince': 'list',
  'folder.git.commitDiff': 'list',
  'folder.git.branchCommits': 'list',
  'folder.asked': 'internal', // the endpoint's, with who asks
} as const satisfies CommandGrades<'folder'>;
