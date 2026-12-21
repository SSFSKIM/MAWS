// The mod's copy of the /snooze time grammar, src/shared/triage/when.ts: the engine loads a mod's own files alone, so it
// cannot import that one. The two are held together by one table of cases, src/shared/triage/when-cases.json, run against
// both (src/engine-host/triage-mod.test.ts). Change them together.
//
// Times are local and computed on the calendar, so a day or a week later is the same clock time across a clock change;
// minutes and hours are elapsed time. A clock time already past means its next occurrence, a day without a time 9:00.
// `parseWhen` answers `{ ok: true, until }`, an ISO time or null for "until I wake it", or `{ ok: false }`.

export const WHEN_EXAMPLES = ['45m', '3h', '2d', '16:30', 'tonight', 'tomorrow 9am', 'friday'];
/** What a time that cannot be read is answered with. */
export const unreadableWhen = (text) => `“${text.trim()}” is not a time. Try ${WHEN_EXAMPLES.slice(0, -1).join(', ')} or ${WHEN_EXAMPLES.at(-1)}.`;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MORNING = { hours: 9, minutes: 0 };
const EVENING = { hours: 18, minutes: 0 };
const EVENING_LEAD = 30 * MINUTE; // an evening this close is tomorrow's
const LONGEST_DAYS = 366;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const NO = { ok: false };

export function parseWhen(text, now) {
  const words = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (words === '') return { ok: true, until: null };
  const until = duration(words, now) ?? (words === 'tonight' ? evening(now) : (onDay(words, now) ?? clockAlone(words, now)));
  return until === null || !Number.isFinite(until) ? NO : { ok: true, until: new Date(until).toISOString() };
}

/** The next evening worth waiting for: today's, unless it has passed or is about to. */
function evening(now) {
  const today = at(now, 0, EVENING);
  return today > now + EVENING_LEAD ? today : at(now, 1, EVENING);
}

// `45m`, `3h`, `2d`, `1w`, and their words
function duration(words, now) {
  const match = /^(\d{1,5}) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)$/.exec(words);
  if (match === null) return null;
  const count = Number(match[1]);
  const unit = match[2][0];
  const days = unit === 'w' ? count * 7 : unit === 'd' ? count : unit === 'h' ? count / 24 : count / (24 * 60);
  if (count === 0 || days > LONGEST_DAYS) return null;
  if (unit === 'm') return now + count * MINUTE;
  if (unit === 'h') return now + count * HOUR;
  const then = new Date(now);
  then.setDate(then.getDate() + days);
  return then.getTime();
}

// `tomorrow [time]`, or a weekday with an optional time: its next occurrence, today's while it is still to come
function onDay(words, now) {
  const [day, ...rest] = words.split(' ');
  const said = rest.join(' ').replace(/^at /, '');
  const clock = said === '' ? MORNING : clockOf(said, true);
  if (clock === null) return null;
  if (day === 'tomorrow' || day === 'tmr') return at(now, 1, clock);
  const weekday = day.length < 3 ? -1 : WEEKDAYS.findIndex((name) => name === day || name.slice(0, 3) === day || (day.length === 4 && name.startsWith(day)));
  if (weekday === -1) return null;
  const ahead = (weekday - new Date(now).getDay() + 7) % 7;
  const next = at(now, ahead, clock);
  return next > now ? next : at(now, ahead + 7, clock);
}

function clockAlone(words, now) {
  const clock = clockOf(words.replace(/^at /, ''), false);
  if (clock === null) return null;
  const today = at(now, 0, clock);
  return today > now ? today : at(now, 1, clock);
}

// `16:30`, `9pm`, `9:15 am`; a bare hour only after a day, where it cannot be a count of minutes
function clockOf(words, bareHour) {
  const match = /^(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/.exec(words);
  if (match === null || (match[2] === undefined && match[3] === undefined && !bareHour)) return null;
  const minutes = Number(match[2] ?? 0);
  let hours = Number(match[1]);
  if (minutes > 59) return null;
  if (match[3] === undefined) return hours > 23 ? null : { hours, minutes };
  if (hours < 1 || hours > 12) return null;
  hours = (hours % 12) + (match[3] === 'pm' ? 12 : 0);
  return { hours, minutes };
}

// The next moment that local clock time comes on that day; where it has passed, when it last did. The hour that a clock
// change repeats has each of its times twice: a day counts as past only after the second.
const at = (now, daysAhead, clock) => {
  const moments = momentsOf(now, daysAhead, clock);
  return moments.find((moment) => moment > now) ?? moments.at(-1);
};

// Every moment at which a clock in this zone shows that time on that day, in order: read with the offset of the day before
// and of the day after. A time that a clock change skips is the one the calendar puts it at.
function momentsOf(now, daysAhead, { hours, minutes }) {
  const today = new Date(now);
  const date = [today.getFullYear(), today.getMonth(), today.getDate() + daysAhead];
  const first = new Date(...date, hours, minutes).getTime();
  const shows = (moment) => new Date(moment).getHours() === hours && new Date(moment).getMinutes() === minutes;
  const offsets = [first - DAY, first + DAY].map((moment) => new Date(moment).getTimezoneOffset());
  const moments = offsets.map((offset) => Date.UTC(...date, hours, minutes) + offset * MINUTE).filter(shows);
  return moments.length === 0 ? [first] : moments.sort((a, b) => a - b);
}
