// OX9 grades of `triage.*` (`../grades.ts`): one person's own view of their sessions, kept on the machine they sit at.
// A window there reads and writes it; no remote caller does, an owner's other device included, so src/endpoint/by-effect.ts
// holds a `no-rule` row for each.
import type { CommandGrades } from '../grades';

export const grades = {
  'triage.list': { floor: 'view', byEffect: true },
  'triage.act': { floor: 'approve', byEffect: true },
  'triage.undo': { floor: 'approve', byEffect: true },
  'triage.completeAll': { floor: 'approve', byEffect: true },
  'triage.undoAll': { floor: 'approve', byEffect: true },
  'triage.takeHidden': { floor: 'approve', byEffect: true },
  'triage.folders': { floor: 'view', byEffect: true },
  'triage.terminalMod': { floor: 'view', byEffect: true },
  'triage.setTerminalMod': { floor: 'approve', byEffect: true },
} as const satisfies CommandGrades<'triage'>;
