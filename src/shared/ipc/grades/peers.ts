// OX9 grades of `peers.*` (`../grades.ts`; docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces). No
// other machine's app calls any of them: a window's four are this app's own projection for its reader (`client`,
// answered by main for a session of any machine), and the machine's listing, its hold and its signals are main's alone
// (`internal`). Both routing classes are held by no caller, so the endpoint refuses each, and none needs a by-effect row.
import type { CommandGrades } from '../grades';

export const grades = {
  'peers.list': 'client',
  'peers.watch': 'client',
  'peers.touch': 'client',
  'peers.standing': 'client', // M3
  'peers.wake': 'client', // M4
  'peers.receipt': 'client', // M4
  'peers.listing': 'internal',
  'peers.fresh': 'internal',
  'peers.history': 'internal',
  'peers.hold': 'internal',
  'peers.dirty': 'internal',
  'peers.send': 'internal', // M4
  'peers.seen': 'internal', // M4
} as const satisfies CommandGrades<'peers'>;
