// OX9 grades of `fleet.*` (`../grades.ts`; docs/doperpowers/specs/2026-12-27-fleet-page-design.md). No other machine's
// app calls any of them: main's projection is for its own windows (`client`), the door and what was written are main's
// alone (`internal`), and where the person put a session is their own view, kept on the machine they sit at, so
// src/endpoint/by-effect.ts holds a `no-rule` row for each of those two.
import type { CommandGrades } from '../grades';

export const grades = {
  'fleet.read': 'client',
  'fleet.watch': 'client',
  'fleet.channel': 'client',
  'fleet.fate': 'client',
  'fleet.write': 'client',
  'fleet.kept': { floor: 'view', byEffect: true },
  'fleet.stand': { floor: 'approve', byEffect: true },
  'fleet.press': 'internal',
  'fleet.pressed': 'internal',
  'fleet.channels': 'internal',
  'fleet.keep': 'internal',
} as const satisfies CommandGrades<'fleet'>;
