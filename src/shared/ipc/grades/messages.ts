// OX9 grades of `messages.*` (`../grades.ts`): what this machine's sessions told the person, for the person at it. No
// remote caller reads or marks it, an owner's other device included, so src/endpoint/by-effect.ts holds a `no-rule` row
// for each.
import type { CommandGrades } from '../grades';

export const grades = {
  'messages.overview': { floor: 'view', byEffect: true },
  'messages.list': { floor: 'view', byEffect: true },
  'messages.read': { floor: 'approve', byEffect: true },
  'messages.reply': { floor: 'converse', byEffect: true },
} as const satisfies CommandGrades<'messages'>;
