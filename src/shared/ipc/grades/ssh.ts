// OX9 grades of `ssh.*` (`../grades.ts`). Board ticket 934 (Add machine over SSH,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, Interfaces 6): this Mac's own SSH client and the run that
// adds a machine through it, answered by the local app and by no machine, so the routing class `client`. Uniform, so a
// new command inherits it.
import type { GradeSpec } from '../grades';

export const grades = 'client' as const satisfies GradeSpec;
