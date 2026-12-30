// A time as a machine's page and what is asked of the machine say it.
import { formatClock, formatDayTime } from '../app/date-format';

const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();
/** "9:41 AM" today, "Dec 22, 9:41 AM" before. */
export const atTime = (at: number, now: number): string => (sameDay(at, now) ? formatClock(at) : formatDayTime(at));
