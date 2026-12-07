// A day as the pin writes it, and the calendar's rule for one (the Task Board's B8, §41): the model's, and read too by
// the notice reader in test/support/task-notice.ts, which the live rigs load. It imports nothing, so a rig's Playwright
// config loads it whatever resolves a path alias there (the page's rig loads root modules through Node's own resolver,
// which knows no `@shared/`).

/** YYYY-MM-DD, as the pin writes a day. Whether it has come is never the model's to say. */
export const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** Whether a YYYY-MM-DD is a day the calendar has: what a `defer` line's `until` is held to before the door sees it. */
export const isCalendarDay = (value: string): boolean => {
  if (!DATE.test(value) || Number(value.slice(0, 4)) < 1) return false;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
};
