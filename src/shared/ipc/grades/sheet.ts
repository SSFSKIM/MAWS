// OX9 grades of `sheet.*` (`../grades.ts`; the question sheet's C3, M2, docs/doperpowers/plans/
// 2026-11-23-question-sheet-c3-maws-app.md §D). Callable by a window on this machine, refused to every caller the
// endpoint carries, an owner's included, until C6 reads what each does for a remote caller: each is graded by effect,
// and src/endpoint/by-effect.ts holds an explicit `no-rule` row for each. Reading a sheet is `view`; appending an inbox
// line, or an image a line will name, `converse`. Neither routing class fits: `internal` and `client` are fixed sets.
import type { CommandGrades } from '../grades';

export const grades = {
  'sheet.list': { floor: 'view', byEffect: true },
  'sheet.read': { floor: 'view', byEffect: true },
  'sheet.picture': { floor: 'view', byEffect: true },
  'sheet.body': { floor: 'view', byEffect: true },
  'sheet.put': { floor: 'converse', byEffect: true },
  'sheet.uploadPart': { floor: 'converse', byEffect: true },
  'sheet.upload': { floor: 'converse', byEffect: true },
  // C9, Track V (E4): a video's bytes, for a window of this machine alone: by effect with a `no-rule` row, which no
  // remote caller passes, and offered by no row of the endpoint
  'sheet.file': { floor: 'view', byEffect: true },
  // C11: a session's previous questions, for a window of this machine alone, as a video's bytes are
  'sheet.closed': { floor: 'view', byEffect: true },
  'sheet.closedQuestion': { floor: 'view', byEffect: true },
  'sheet.closedBody': { floor: 'view', byEffect: true },
  // C6.1 (N6): by effect with a rule, not plainly `view`, so the app's link sends neither until C6.2's adapter asks the
  // capability first
  'sheet.view': { floor: 'view', byEffect: true },
  'sheet.lookup': { floor: 'view', byEffect: true },
  'sheet.session': 'internal', // the endpoint's read of the index, as it asks machine.op
  'sheet.cards': 'internal', // C6.3: the phone's cut of a view, the endpoint's for a `cards` subscription it admitted
  'sheet.cardsBody': 'internal', // C6.3: an open question's reference's body, the endpoint's for a call it admitted
} as const satisfies CommandGrades<'sheet'>;
