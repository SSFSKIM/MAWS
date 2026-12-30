// OX9 grades of `folder.*` (`../grades.ts`; M4's rubric in docs/doperpowers/plans/2026-10-27-p5-o1-seams.md). RW9 F1: reads
// of a folder no session is in, so no session's rank gives them: the endpoint's rows ask for one of the machine's member
// owners before the grade is read (src/endpoint/offers.ts), and the machine judges the folder itself.
import { TERMINAL_ACT } from '@shared/files/outside';
import type { CommandGrades } from '../grades';
import { grades as pty } from './pty';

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
  'folder.entry': 'list', // RW9 F6: says whether the folder stands; the start is `session.spawn`'s right
  'folder.trust': 'list', // the same read as the setup trust card, for member owners only
  'folder.asked': 'internal', // the endpoint's, with who asks
  // RW9 F3: a machine's own right, since no session's rank speaks of it: the terminal's, as a save outside a session's
  // folders takes. Whoever owns the machine holds it, and a read-only machine refuses it
  'folder.write': pty[TERMINAL_ACT],
  'folder.writePart': pty[TERMINAL_ACT],
  'folder.acted': pty[TERMINAL_ACT], // `machine.op` claims acts alone; no row offers it
  'folder.place': 'internal', // the same
} as const satisfies CommandGrades<'folder'>;
