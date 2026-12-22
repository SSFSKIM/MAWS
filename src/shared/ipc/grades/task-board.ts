// OX9 grades of `taskBoard.*` (`../grades.ts`; the Task Board's B3, M1, docs/doperpowers/plans/
// 2026-11-29-task-board-b3-maws-app.md §16, Q3). Callable by a window on this machine, refused to every caller the
// endpoint carries, an owner's included, until B4 reads what each does for a remote caller: each is graded by effect,
// and src/endpoint/by-effect.ts holds an explicit `no-rule` row for each. Reading the board is `view`. An act is
// `approve`: a Done is the owner's word that something was done in the world and can start a session, nearer an
// approval than a message. Neither routing class fits: `internal` and `client` are fixed sets.
import type { CommandGrades } from '../grades';

export const grades = {
  'taskBoard.state': { floor: 'view', byEffect: true },
  'taskBoard.board': { floor: 'view', byEffect: true },
  'taskBoard.closed': { floor: 'view', byEffect: true },
  'taskBoard.task': { floor: 'view', byEffect: true },
  'taskBoard.act': { floor: 'approve', byEffect: true },
  // B7 (§32): a file's bytes are a read; a staging writes on the machine as an act does
  'taskBoard.file': { floor: 'view', byEffect: true },
  'taskBoard.stage': { floor: 'approve', byEffect: true },
  // B9 (§51): a linked copy's bytes are a read, as a file's
  'taskBoard.linked': { floor: 'view', byEffect: true },
} as const satisfies CommandGrades<'taskBoard'>;
