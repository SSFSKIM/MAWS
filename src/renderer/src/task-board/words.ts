// What the list and the card say of a task, as pure functions of what the reader printed (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, "The look", K4 to K14): who asked and in what state, what the card says of
// the asker above its buttons, the history, what became of a closed task, the line under each of the person's acts on
// what was sent, and the days and times. Each says only what the reader said: what was sent is a report of the sending,
// never of a reading (D9), and a session is woken only where sminos answered that it was. Dates and times are written
// by the one display locale's module (src/shared/app/date-format.ts).
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, K45, K47 to K49): a deferral in the
// history, the day a row and a card say of a deferred task, and the days Defer's menu offers, which are the surface's
// own, read when the menu opens, and sent as dates: whether a day has come is the door's to say, never the surface's.
//
// And who closed a task (B8's §47, L38, K54 to K56, K59): one function of a closing, `closerOf`, which the Closed row, a
// closed card's head and the history's entries all ask, so the three never disagree.
//
// The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9, K68 to K72): the line under
// an act asks the outcome's `delivery` first, the reader's judgment of what became of its notice from sminos's own
// delivery (D9: "delivered" is sminos's push, never a reading), and is today's line wherever the read carries none.
import { dateFormats, dateTimeFormat, formatClock, formatDateTime, formatDayTime, formatShortDate } from '@shared/app/date-format';
import { actedAt, setTakesReopen, type BoardCloser, type BoardFile, type BoardLink, type BoardOutcome, type BoardTarget, type BoardTask } from '@shared/task-board/model';
import { BOARD_WORDS as W } from './copy';

/** Who asked (K5): the asker's alias as it was when it assigned, or "session" and the first eight of its id. */
export const askerName = (task: BoardTask): string => task.askers[0]!.alias ?? W.session(task.askers[0]!.session);

/** The subagent that asked, where one did: its name, or its id where sminos gave none. */
export const subagentOf = (task: BoardTask): string | null => {
  const agent = task.askers[0]!.agent;
  return agent === null ? null : (agent.name ?? agent.id);
};

/** The asker's state in one word (K5): running, ended, and stopped for every other (`stopped`, `gone`, `unknown`). */
export const stateWord = (target: BoardTarget): 'running' | 'stopped' | 'ended' => (target.state === 'running' || target.state === 'ended' ? target.state : 'stopped');

/** The project's name the reader gave the task, never its id (P16): null where it gave none. */
export const projectOf = (task: BoardTask): string | null => task.project_name ?? null;

/**
 * What the card says of its asker above the buttons (K10), given the wake's box as drawn (`wakeChoice`'s `box`, null
 * where none is): what the present setting does, and why there is no choice where there is none (P12).
 */
export function askerSentence(task: BoardTask, box: boolean | null): string {
  const asker = askerName(task);
  const { target } = task;
  if (target.runner === 'maws' && target.state === 'gone') return box === true ? W.mawsWoken(asker) : W.maws(asker);
  switch (target.state) {
    case 'running':
      return W.running(asker);
    case 'ended':
      return W.ended(projectOf(task) ?? target.project_name ?? null);
    case 'gone':
      return W.gone(asker);
    case 'unknown':
      return W.unknown(asker);
    case 'stopped':
      if (box !== null) return box ? W.stoppedWoken(asker) : W.stoppedResumes(asker);
      if (target.wake === 'held') return target.why === '' ? W.heldNoWhy(asker) : W.held(asker, target.why);
      if (target.wake === 'woken' && target.thread !== null && target.project === null) return W.noProject(asker);
      return W.stoppedResumes(asker);
  }
}

/**
 * The one faint line under a person's act on what was sent (K13), from what the outcome records as `show --json` gives
 * it: a report of the stored sending, to the session it went to (the asker, or the successor a /clear moved it to,
 * named by its alias only where it is the asker). "Woken" is said only where sminos answered the notice's delivery
 * `woken`; the door's `told` is its decision before the sending and proves no wake, and `owed` is a notice appended
 * whose delivery was not confirmed then (D9). Where nothing was sent, or the sending resolved to `none`, what else the
 * outcome records is said: the ended line (written to the log of the project the conversation ended in, which the
 * outcome does not name), or the start that showed it.
 *
 * B10 (T9): for a sent notice whose outcome carries a `delivery`, what the reader judged became of it: delivered (K68)
 * or woken (K69) at the receipt's time, or the sending's own where it was pushed at once; still waiting (K70); settled
 * with nothing pushed, which says the start that showed the act where one has, since that is what told the asker, and
 * K71 where none has; or no longer owed with nothing kept (K72). `now` says whether a time is today's.
 */
export function sentLine(task: BoardTask, outcome: BoardOutcome, now: number): string {
  const asker = askerName(task);
  const nameOf = (session: string): string => (session === task.askers[0]!.session ? asker : W.session(session));
  const { send } = outcome;
  if (send !== null && send.state === 'sent') {
    if (send.how === 'tell') return W.sentTo(send.agent ?? W.subagent);
    const recipient = nameOf(send.session);
    const delivery = outcome.delivery;
    if (delivery !== undefined && delivery !== null) {
      const at = delivery.at === null ? null : atOf(delivery.at, now);
      switch (delivery.state) {
        case 'delivered':
          return W.delivered(recipient, at);
        case 'woken':
          return W.wokenAt(recipient, at);
        case 'owed':
          return W.waiting(recipient);
        case 'not-delivered':
          return outcome.shown !== null ? W.shownAtStart(nameOf(outcome.shown.session)) : W.notDelivered(recipient);
        case 'unknown':
          return W.noLongerWaiting(recipient);
      }
    }
    if (send.answer === 'woken') return W.woken(recipient);
    if (send.answer === 'owed') return W.owed(recipient);
    return W.sentTo(recipient);
  }
  if (send !== null && send.state === 'due') return W.sending(asker);
  if (outcome.endedLine !== null) return W.endedLine;
  if (outcome.shown !== null) return W.shownAtStart(nameOf(outcome.shown.session));
  if (send !== null) return W.nothingSent(asker); // `none`, and nothing else recorded
  return W.nextStart(asker);
}

/**
 * Who closed a task as done (B8's L38): the person; a session, by the name the board draws for it (its alias, or
 * "session" and the first eight of its id, as an asker's) and its engine session, whose words its note is; or the
 * person's dismissal. A closing with no `by` and no `dismissed` is the person's, which is what every closing written
 * before the set's version 9 is, and what a daemon of before B8b hands on, its model dropping both.
 */
export type Closer = { who: 'person' } | { who: 'session'; name: string; session: string } | { who: 'dismissed' };

export function closerOf(closing: { by?: BoardCloser; dismissed?: boolean }): Closer {
  if (closing.dismissed === true) return { who: 'dismissed' };
  if (closing.by !== undefined) return { who: 'session', name: closing.by.alias ?? W.session(closing.by.session), session: closing.by.session };
  return { who: 'person' };
}

/**
 * What a Closed row and a closed card's head say of how a task closed (K14, B8's K54): for a done, who closed it ("Done
 * by you", "Done by ‹name›", "Dismissed"); a decline and a withdrawal as before.
 */
export function closedHowOf(closing: { how: 'done' | 'declined' | 'withdrawn'; by?: BoardCloser; dismissed?: boolean }): string {
  if (closing.how !== 'done') return W.closedHow[closing.how];
  const closer = closerOf(closing);
  return closer.who === 'dismissed' ? W.dismissed : closer.who === 'session' ? W.doneBy(closer.name) : W.closedHow.done;
}

/**
 * One entry of a card's history (K7): an agent's comment, one of the person's acts with its outcome (a reopen has
 * none), or a withdrawal the person's reopen undid (B6's K27), which is recorded nowhere else. A comment and an act carry
 * their files (the Task Board's B7, K33), none where the card draws no file. B8's M6: a done a session made, or the
 * person's dismissal, that a reopen undid (`closed`, K56), with the outcome that told of it where one did; and an agent's
 * comment carries the outcome its comment names, another session's reopen's, which the history draws what was sent of (K59).
 */
export type HistoryEntry =
  | { kind: 'agent'; seq: number; at: string; who: string; session: string; text: string; isNew: boolean; files: BoardFile[]; links: BoardLink[]; outcome: BoardOutcome | null } // `session`: the engine session that wrote it; `links`: B9's
  | { kind: 'person'; seq: number; at: string; act: BoardOutcome['kind'] | 'reopen'; text: string; outcome: BoardOutcome | null; files?: BoardFile[] } // a reopen carries none
  | { kind: 'deferred'; seq: number; at: string; until: string | null; text: string; outcome: BoardOutcome } // B8's K49: the person's deferral, by its outcome
  | { kind: 'withdrawn'; seq: number; at: string; text: string }
  | { kind: 'closed'; seq: number; at: string; closer: Closer; text: string; outcome: BoardOutcome | null; files: BoardFile[] }; // B8's K56

/**
 * The history in the store's order: the agents' comments, and the person's acts (a comment, a done, a decline), but
 * for the act that closed the task, which `closingOf` draws. An agent's comment after `since` (the `seenSeq` the card's
 * viewing began from) is new (K11). Where the read the card is drawn from says the set's version 6 or more (`set`;
 * B6's W18), the person's reopens too, each with its reason, and before one that undid a withdrawal, that withdrawal
 * with its reason (K27); a done or a decline a reopen undid is already in the history as its outcome. Where the card
 * draws files (`files`: the read allows them, B7's Y23), each comment and act carries its own, a human's comment those of
 * its outcome as the reader gives them, and a comment the store marks wordless is its files alone: its stored text,
 * which stands for older readers, is not the human's (K33). Elsewhere every entry has none and the stored text stands.
 * Each deferral too (B8's K49), by the outcome that told of it, with the day it named and its note: an outcome of a
 * comment's kind that no comment names and whose `deferred` is a record, which the board's service leaves only from a
 * reader that judged it (L14), so over an older sminos the history draws no deferral, as it drew none before.
 * And each closing a reopen has undone that the person did not make (B8's K56): another session's done by the outcome
 * that told of it, whose `by` is the closing's, and a session's own done or the person's dismissal from the task's
 * `closings`, which hold the closings that made no outcome; never from a reopen's `was`, so a closing is one entry
 * however it was undone. They are facts of a step no reader judges (L35), and are drawn whatever the read's `set`.
 * Where the card draws linked copies (`links`: the read allows them, B9's N17), an agent's comment carries its own; elsewhere none.
 */
export function historyOf(task: BoardTask, since: number, set?: number, files = false, links = false): HistoryEntry[] {
  const closing = closingOf(task)?.outcome?.key ?? null;
  const standing = task.closed?.seq ?? null; // the closing that stands is the card's, not the history's
  const entries: HistoryEntry[] = [];
  const told = new Set<string>();
  const filesOf = (holder: { files?: BoardFile[] } | null): BoardFile[] => (files ? (holder?.files ?? []) : []);
  for (const comment of task.comments) {
    const text = files && comment.wordless === true ? '' : comment.text;
    if (comment.by === 'human') {
      const outcome = task.outcomes.find((entry) => entry.key === comment.outcome) ?? null;
      if (outcome !== null) told.add(outcome.key);
      entries.push({ kind: 'person', seq: comment.seq, at: actedAt(comment), act: 'comment', text, outcome, files: filesOf(comment) });
    } else {
      // another session's reopen names the outcome that told of it (B8's L42, K59); an agent's comment otherwise none
      const outcome = comment.outcome === null ? null : (task.outcomes.find((entry) => entry.key === comment.outcome) ?? null);
      if (outcome !== null) told.add(outcome.key);
      entries.push({ kind: 'agent', seq: comment.seq, at: actedAt(comment), who: comment.by.alias ?? W.session(comment.by.session), session: comment.by.session, text, isNew: comment.seq > since, files: filesOf(comment), links: links ? (comment.links ?? []) : [], outcome });
    }
  }
  for (const outcome of task.outcomes) {
    if (told.has(outcome.key) || outcome.key === closing) continue;
    if (outcome.kind === 'done' && outcome.by !== undefined && outcome.by !== null) {
      entries.push({ kind: 'closed', seq: outcome.seq, at: actedAt(outcome), closer: closerOf({ by: outcome.by }), text: outcome.text, outcome, files: filesOf(outcome) });
      continue;
    }
    if (outcome.kind === 'comment') {
      if (outcome.deferred !== undefined && outcome.deferred !== null) entries.push({ kind: 'deferred', seq: outcome.seq, at: actedAt(outcome), until: outcome.deferred.until, text: outcome.text, outcome });
      continue;
    }
    entries.push({ kind: 'person', seq: outcome.seq, at: actedAt(outcome), act: outcome.kind, text: outcome.text, outcome, files: filesOf(outcome) });
  }
  for (const entry of task.closings ?? []) {
    if (entry.seq !== standing) entries.push({ kind: 'closed', seq: entry.seq, at: actedAt(entry), closer: closerOf(entry), text: entry.text, outcome: null, files: [] });
  }
  for (const reopen of setTakesReopen(set) ? (task.reopens ?? []) : []) {
    if (reopen.was.how === 'withdrawn') entries.push({ kind: 'withdrawn', seq: reopen.was.seq, at: actedAt(reopen.was), text: reopen.was.text });
    entries.push({ kind: 'person', seq: reopen.seq, at: actedAt(reopen), act: 'reopen', text: reopen.text, outcome: null });
  }
  return entries.sort((a, b) => a.seq - b.seq);
}

/**
 * What became of a closed task (K14): how, when, its text, and the outcome that closed it, where one did, with the files
 * that outcome carries where the card draws files (B7's K33; none elsewhere). For a done, who closed it (B8's L38), null
 * for a decline and a withdrawal: another session's done has the outcome that told of it, and a session's own done and a
 * dismissal none.
 */
export function closingOf(task: BoardTask, files = false): { how: 'done' | 'declined' | 'withdrawn'; at: string; text: string; outcome: BoardOutcome | null; files: BoardFile[]; closer: Closer | null } | null {
  const { closed } = task;
  if (closed === null) return null;
  const outcome = closed.how === 'withdrawn' ? null : (task.outcomes.find((entry) => entry.seq === closed.seq && entry.kind === closed.how) ?? null);
  return { how: closed.how, at: actedAt(closed), text: closed.text, outcome, files: files ? (outcome?.files ?? []) : [], closer: closed.how === 'done' ? closerOf(closed) : null };
}

/** The closed tasks, newest first (K6): the board's own, beside its order (B6 moved it there for the view's sorts). */
export { closedOrder } from '@shared/task-board/order';

// The calendar day `ms` falls on, in the system's zone, written as the store writes a due date
const dayKey = (ms: number): string => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// A day the store writes YYYY-MM-DD, as the time its first moment has in the system's zone
const dayAt = (day: string): number => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year!, month! - 1, date!).getTime();
};

/**
 * A day as a deferral's words name it (B8's K45, K48): its weekday, month and date ("Thu, Dec 10"), and its year where
 * that is not `now`'s.
 */
export const weekdayOf = (day: string, now: number): string => {
  const at = dayAt(day);
  return dateTimeFormat(new Date(at).getFullYear() === new Date(now).getFullYear() ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(at);
};

/** A day as a row and the history name it (B8's K47, K49): its short date, "Dec 10", with its year where that is not `now`'s. */
export const shortDayOf = (day: string, now: number): string => formatShortDate(dayAt(day), now);

/**
 * What a row and a card say of a deferred task's day (B8's K47, K48), null for a task that is not deferred: a row's line
 * ends "until Dec 10" or "no date", and a card says "Deferred until Thu, Dec 10" or "Deferred, no date".
 */
export function laterDay(task: Pick<BoardTask, 'deferred'>, now: number): { row: string; card: string } | null {
  const deferral = task.deferred;
  if (deferral === undefined || deferral === null) return null;
  return deferral.until === null ? { row: W.noDateRow, card: W.deferredNoDate } : { row: W.untilRow(shortDayOf(deferral.until, now)), card: W.deferredUntil(weekdayOf(deferral.until, now)) };
}

/**
 * The days Defer's menu offers (B8's K45), read from the surface's own clock when the menu opens: Tomorrow, the day after
 * `now`'s, and Next week, the first Monday after it (a Monday's is the Monday a week on), each written YYYY-MM-DD.
 */
export function deferDays(now: number): { tomorrow: string; nextWeek: string } {
  const today = new Date(now);
  const on = (days: number) => dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days).getTime());
  return { tomorrow: on(1), nextWeek: on((8 - today.getDay()) % 7 || 7) };
}

/** A due date (K4, K7): "due" and the day, and whether it has passed (the day before today, in the system's zone). */
export function dueOf(due: string | null, now: number): { text: string; over: boolean } | null {
  if (due === null) return null;
  const [year, month, day] = due.split('-').map(Number);
  return { text: W.due(formatShortDate(new Date(year!, month! - 1, day!).getTime(), now)), over: due < dayKey(now) };
}

/** The day of an event (K6): "today", or its short date. */
export const dayOf = (iso: string, now: number): string => {
  const ms = Date.parse(iso);
  return dayKey(ms) === dayKey(now) ? W.today : formatShortDate(ms, now);
};

/**
 * The time a notice was delivered, in the line under an act (B10's K68, K69): as the history's times are drawn, its
 * clock time where it is today's, else its day and clock time; "today" is left out, the line reading "at 2:02 PM".
 */
export const atOf = (iso: string, now: number): string => {
  const ms = Date.parse(iso);
  return dayKey(ms) === dayKey(now) ? formatClock(ms) : formatDayTime(ms);
};

/** The time of an event (K7, K14): "today" and its clock time, or its day and clock time. */
export const whenOf = (iso: string, now: number): string => {
  const ms = Date.parse(iso);
  return dayKey(ms) === dayKey(now) ? `${W.today} ${formatClock(ms)}` : formatDayTime(ms);
};

/** How long ago a time was, compact (K22): "now" under a minute, then the largest whole unit ("5m", "2h", "3d"). */
export const ageOf = (iso: string, now: number): string => dateFormats().age(now - Date.parse(iso));

/** A time in full, date and time (K23): "Dec 1, 2026, 2:02 PM". */
export const fullOf = (iso: string): string => formatDateTime(Date.parse(iso));

/** A text's length as the door counts it, in code points. */
export const codePointsOf = (text: string): number => [...text].length;

/** A text cut to `max` code points, never inside a pair. */
export const cutTo = (text: string, max: number): string => (codePointsOf(text) <= max ? text : [...text].slice(0, max).join(''));
