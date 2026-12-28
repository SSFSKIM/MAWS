// The words of snoozing, completing and coming back, one set for the sidebar, the Projects surfaces and the composer
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md).
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { formatClock, formatDayTime, formatWeekdayClock } from '@shared/app/date-format';
import { evening, nextWeek, tomorrowMorning } from '@shared/triage/when';
import { displayTitle, listedTitle } from '../sessions/title';
import { useSessions } from '../stores/sessions';

export const PLACE_WORDS = { attention: 'Needs attention', working: 'Working', snoozed: 'Snoozed', completed: 'Completed' } as const;
export const QUIET_WORDS = 'Quiet for 3 days';
export const NO_PROJECT_WORDS = 'No project';

export const ACT_WORDS = { snooze: 'Snooze', complete: 'Complete', archive: 'Archive', wake: 'Wake now', reopen: 'Reopen', toWorking: 'Move to Working' } as const;
export const ACT_KEYS = { snooze: '⌃S', complete: '⌃X', archive: '⌃X' } as const;

export const UNTIL_WOKEN = 'Until I wake it';

const dayOf = (at: number): string => new Date(at).toDateString();
function dayAfter(now: number): number {
  const day = new Date(now);
  day.setDate(day.getDate() + 1);
  return day.getTime();
}
/** A snooze's end: 6:00 PM, tomorrow 9:00 AM, Mon 9:00 AM, Jan 14, 9:00 AM. */
export function wakeWords(at: number, now: number): string {
  if (dayOf(at) === dayOf(now)) return formatClock(at);
  if (dayOf(at) === dayOf(dayAfter(now))) return `tomorrow ${formatClock(at)}`;
  return at - now < 6 * 86_400_000 ? formatWeekdayClock(at) : formatDayTime(at);
}
/** Beside a snoozed row's title; nothing for one that waits to be woken. */
export const rowWake = (wakesAt: number | null, now: number): string => (wakesAt === null ? '' : wakeWords(wakesAt, now));

export interface SnoozeChoice { label: string; until: number; hint: string }
export function snoozeChoices(now: number): SnoozeChoice[] {
  const hour = 3_600_000;
  const choice = (label: string, until: number, hint = wakeWords(until, now)): SnoozeChoice => ({ label, until, hint });
  return [
    choice('In 1 hour', now + hour),
    choice('In 3 hours', now + 3 * hour),
    ...(dayOf(evening(now)) === dayOf(now) ? [choice('This evening', evening(now))] : []), // past it, the next one is tomorrow's
    choice('Tomorrow', tomorrowMorning(now), formatClock(tomorrowMorning(now))),
    choice('Next week', nextWeek(now), formatWeekdayClock(nextWeek(now))),
  ];
}

/** The session's title as its row draws it. */
export function titleOf(id: AppSessionId): string {
  const { records, listed } = useSessions.getState();
  const record = records.get(id);
  const listing = listed.get(id);
  return record !== undefined ? displayTitle(record) : listing !== undefined ? listedTitle(listing) : 'This session';
}

export const TOLD = {
  snoozed: (title: string, until: number | null, now: number) => (until === null ? `“${title}” snoozed until you wake it` : `“${title}” snoozed until ${wakeWords(until, now)}`),
  completed: (title: string) => `“${title}” completed`,
  alreadyCompleted: (title: string) => `“${title}” is completed already`,
  // `n` of its members; `stays`: the lead itself waits for the person
  teamCompleted: (title: string, n: number, stays: boolean) => {
    const members = n === 1 ? '1 session' : `${n} sessions`;
    return stays ? `${members} of “${title}”’s team completed. “${title}” waits for you, so it stays.` : n === 0 ? `“${title}” completed` : `“${title}” and ${members} of its team completed`;
  },
  teamStays: (title: string) => `“${title}” waits for you, so it stays.`,
  teamChanged: (title: string) => `Something in “${title}”’s team has changed since, so nothing was undone`,
  back: (title: string) => `“${title}” is back`,
  toWorking: (title: string) => `“${title}” moved to Working`,
  archived: (title: string) => `“${title}” archived`,
  undo: 'Undo ⌘Z',
  changedSince: (title: string) => `“${title}” has changed since, so nothing was undone`,
  waits: 'It waits for your answer. Answer it, or snooze it.',
  failed: 'It stopped on an error. Reply to it, or snooze it.',
  nothingNew: 'Nothing in it needs you now.',
  older: 'MAWS’s background service is of an older build. Restart MAWS to snooze and complete sessions.',
} as const;

// What a session in a terminal waits for. The engine's registry says a dialog by its own short name; a job says what it
// needs in its agent's words, which stand as they are.
const HELD_WAITS: Readonly<Record<string, string>> = { 'permission prompt': 'Asks for your permission', 'input needed': 'Waits for your answer', 'dialog open': 'Waits for your answer' };
export const heldWords = (what: string | null | undefined): string | null => (what == null ? null : (HELD_WAITS[what] ?? what));

/** What a request asks, in a line: its own words, a command's as what it would run. */
export const requestWords = (item: Pick<AttentionItem, 'kind' | 'summary'>): string => (item.kind === 'permission' ? item.summary.replace(/^Bash: /, 'Run: ') : item.summary);
