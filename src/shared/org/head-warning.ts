// The org state's warning in words (board ticket 1331), one wording for the sidebar's line (sidebar/OrgWarning.tsx) and
// main's notification (main/org/weekly.ts): what is wrong, and the day every Mac stops taking remote requests.
import { formatShortDate } from '../app/date-format';
import type { OrgHeadWarning } from '../ipc/schema/org';

const WRONG: Record<OrgHeadWarning['why'], string> = {
  'sign-in': 'Your org sign-in expired.',
  unsent: 'The org state this Mac signed was not sent.',
  unsigned: 'The org state needs signing again.',
  elsewhere: 'The org state needs signing again, on the Mac that signs it.',
};

export function headWarningText({ why, stops }: OrgHeadWarning, now: number): string {
  const at = Date.parse(stops);
  const day = formatShortDate(at, now);
  return `${WRONG[why]} ${at > now ? `Remote requests stop on ${day}.` : `Remote requests stopped on ${day}.`}`;
}
