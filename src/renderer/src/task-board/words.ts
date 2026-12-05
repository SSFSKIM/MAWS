// What the list and the card say of a task, as pure functions of what the reader printed (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, "The look", K4 to K14): who asked and in what state, what the card says of
// the asker above its buttons, the history, what became of a closed task, the line under each of the person's acts on
// what was sent, and the days and times. Each says only what the reader said: what was sent is a report of the sending,
// never of a reading (D9), and a session is woken only where sminos answered that it was. Dates and times are written
// by the one display locale's module (src/shared/app/date-format.ts).
import { dateFormats, formatClock, formatDateTime, formatDayTime, formatShortDate } from '@shared/app/date-format';
import { setTakesReopen, type BoardFile, type BoardOutcome, type BoardTarget, type BoardTask } from '@shared/task-board/model';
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
 */
export function sentLine(task: BoardTask, outcome: BoardOutcome): string {
  const asker = askerName(task);
  const nameOf = (session: string): string => (session === task.askers[0]!.session ? asker : W.session(session));
  const { send } = outcome;
  if (send !== null && send.state === 'sent') {
    if (send.how === 'tell') return W.sentTo(send.agent ?? W.subagent);
    const recipient = nameOf(send.session);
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
 * One entry of a card's history (K7): an agent's comment, one of the person's acts with its outcome (a reopen has
 * none), or a withdrawal the person's reopen undid (B6's K27), which is recorded nowhere else. A comment and an act carry
 * their files (the Task Board's B7, K33), none where the card draws no file.
 */
export type HistoryEntry =
  | { kind: 'agent'; seq: number; at: string; who: string; session: string; text: string; isNew: boolean; files: BoardFile[] } // `session`: the engine session that wrote it
  | { kind: 'person'; seq: number; at: string; act: BoardOutcome['kind'] | 'reopen'; text: string; outcome: BoardOutcome | null; files?: BoardFile[] } // a reopen carries none
  | { kind: 'withdrawn'; seq: number; at: string; text: string };

/**
 * The history in the store's order: the agents' comments, and the person's acts (a comment, a done, a decline), but
 * for the act that closed the task, which `closingOf` draws. An agent's comment after `since` (the `seenSeq` the card's
 * viewing began from) is new (K11). Where the read the card is drawn from says the set's version 6 or more (`set`;
 * B6's W18), the person's reopens too, each with its reason, and before one that undid a withdrawal, that withdrawal
 * with its reason (K27); a done or a decline a reopen undid is already in the history as its outcome. Where the card
 * draws files (`files`: the read allows them, B7's Y23), each comment and act carries its own, a human's comment those of
 * its outcome as the reader gives them, and a comment the store marks wordless is its files alone: its stored text,
 * which stands for older readers, is not the human's (K33). Elsewhere every entry has none and the stored text stands.
 */
export function historyOf(task: BoardTask, since: number, set?: number, files = false): HistoryEntry[] {
  const closing = closingOf(task)?.outcome?.key ?? null;
  const entries: HistoryEntry[] = [];
  const told = new Set<string>();
  const filesOf = (holder: { files?: BoardFile[] } | null): BoardFile[] => (files ? (holder?.files ?? []) : []);
  for (const comment of task.comments) {
    const text = files && comment.wordless === true ? '' : comment.text;
    if (comment.by === 'human') {
      const outcome = task.outcomes.find((entry) => entry.key === comment.outcome) ?? null;
      if (outcome !== null) told.add(outcome.key);
      entries.push({ kind: 'person', seq: comment.seq, at: comment.at, act: 'comment', text, outcome, files: filesOf(comment) });
    } else {
      entries.push({ kind: 'agent', seq: comment.seq, at: comment.at, who: comment.by.alias ?? W.session(comment.by.session), session: comment.by.session, text, isNew: comment.seq > since, files: filesOf(comment) });
    }
  }
  for (const outcome of task.outcomes) {
    if (told.has(outcome.key) || outcome.key === closing || outcome.kind === 'comment') continue;
    entries.push({ kind: 'person', seq: outcome.seq, at: outcome.at, act: outcome.kind, text: outcome.text, outcome, files: filesOf(outcome) });
  }
  for (const reopen of setTakesReopen(set) ? (task.reopens ?? []) : []) {
    if (reopen.was.how === 'withdrawn') entries.push({ kind: 'withdrawn', seq: reopen.was.seq, at: reopen.was.at, text: reopen.was.text });
    entries.push({ kind: 'person', seq: reopen.seq, at: reopen.at, act: 'reopen', text: reopen.text, outcome: null });
  }
  return entries.sort((a, b) => a.seq - b.seq);
}

/**
 * What became of a closed task (K14): how, when, its text, and the person's outcome that closed it, where one did, with
 * the files that outcome carries where the card draws files (B7's K33; none elsewhere).
 */
export function closingOf(task: BoardTask, files = false): { how: 'done' | 'declined' | 'withdrawn'; at: string; text: string; outcome: BoardOutcome | null; files: BoardFile[] } | null {
  const { closed } = task;
  if (closed === null) return null;
  const outcome = closed.how === 'withdrawn' ? null : (task.outcomes.find((entry) => entry.seq === closed.seq && entry.kind === closed.how) ?? null);
  return { how: closed.how, at: closed.at, text: closed.text, outcome, files: files ? (outcome?.files ?? []) : [] };
}

/** The closed tasks, newest first (K6): the board's own, beside its order (B6 moved it there for the view's sorts). */
export { closedOrder } from '@shared/task-board/order';

// The calendar day `ms` falls on, in the system's zone, written as the store writes a due date
const dayKey = (ms: number): string => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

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
