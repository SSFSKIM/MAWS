// OX9 grades of `intent.*` (`../grades.ts`): this app's own record of what its person sent, spoken to its own pages and
// answered by no machine, so the routing class `client`, as `remote.*`.
import type { GradeSpec } from '../grades';

export const grades = 'client' as const satisfies GradeSpec;
