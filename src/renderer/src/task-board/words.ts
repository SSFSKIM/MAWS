// What the list and the card say of a task, as pure functions of what the reader printed (docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, "The look", K4 to K14): who asked and in what state, what the card says of
// the asker above its buttons, the history, what became of a closed task, the line under each of the person's acts on
// what was sent, and the days and times. Each says only what the reader said: what was sent is a report of the sending,
// never of a reading (D9), and a session is woken only where the door said it was (`told`). Dates and times are written
// by the one display locale's module (src/shared/app/date-format.ts).
import { formatClock, formatDayTime, formatShortDate } from '@shared/app/date-format';
import type { BoardOutcome, BoardTarget, BoardTask, BoardVerdict } from '@shared/task-board/model';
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

/** How the door told an act's asker, where this surface holds its verdict: the outcome's key and the verdict's `told`. */
export type Told = { outcome: string; told: string } | null;
export const toldOf = (verdict: BoardVerdict | null): Told => (verdict !== null && 'told' in verdict && 'outcome' in verdict ? { outcome: verdict.outcome, told: verdict.told } : null);

/**
 * The one faint line under a person's act on what was sent (K13), from the outcome's `send` as `show --json` gives it.
 * "Woken" is said only where the door's own verdict said it woke the asker; a notice otherwise reads as sent.
 */
export function sentLine(task: BoardTask, outcome: BoardOutcome, told: Told = null): string {
  const asker = askerName(task);
  const { send } = outcome;
  if (send === null) {
    if (outcome.endedLine !== null) return W.endedLine(projectOf(task) ?? task.target.project_name ?? null);
    if (outcome.shown !== null) return W.shownAtStart(asker);
    return W.nextStart(asker);
  }
  if (send.state === 'due') return W.sending(asker);
  if (send.state === 'none') return W.nothingSent(asker);
  if (send.how === 'tell') return W.sentTo(send.agent ?? W.subagent);
  return told?.outcome === outcome.key && told.told === 'wake' ? W.woken(asker) : W.sentTo(asker);
}

/** One entry of a card's history (K7): an agent's comment, or one of the person's acts with its outcome. */
export type HistoryEntry =
  | { kind: 'agent'; seq: number; at: string; who: string; text: string; isNew: boolean }
  | { kind: 'person'; seq: number; at: string; act: BoardOutcome['kind']; text: string; outcome: BoardOutcome | null };

/**
 * The history in the store's order: the agents' comments, and the person's acts (a comment, a done, a decline), but
 * for the act that closed the task, which `closingOf` draws. An agent's comment after `since` (the `seenSeq` the card's
 * viewing began from) is new (K11).
 */
export function historyOf(task: BoardTask, since: number): HistoryEntry[] {
  const closing = closingOf(task)?.outcome?.key ?? null;
  const entries: HistoryEntry[] = [];
  const told = new Set<string>();
  for (const comment of task.comments) {
    if (comment.by === 'human') {
      const outcome = task.outcomes.find((entry) => entry.key === comment.outcome) ?? null;
      if (outcome !== null) told.add(outcome.key);
      entries.push({ kind: 'person', seq: comment.seq, at: comment.at, act: 'comment', text: comment.text, outcome });
    } else {
      entries.push({ kind: 'agent', seq: comment.seq, at: comment.at, who: comment.by.alias ?? W.session(comment.by.session), text: comment.text, isNew: comment.seq > since });
    }
  }
  for (const outcome of task.outcomes) {
    if (told.has(outcome.key) || outcome.key === closing || outcome.kind === 'comment') continue;
    entries.push({ kind: 'person', seq: outcome.seq, at: outcome.at, act: outcome.kind, text: outcome.text, outcome });
  }
  return entries.sort((a, b) => a.seq - b.seq);
}

/** What became of a closed task (K14): how, when, its text, and the person's outcome that closed it, where one did. */
export function closingOf(task: BoardTask): { how: 'done' | 'declined' | 'withdrawn'; at: string; text: string; outcome: BoardOutcome | null } | null {
  const { closed } = task;
  if (closed === null) return null;
  const outcome = closed.how === 'withdrawn' ? null : (task.outcomes.find((entry) => entry.seq === closed.seq && entry.kind === closed.how) ?? null);
  return { how: closed.how, at: closed.at, text: closed.text, outcome };
}

/** The closed tasks, newest first (K6). */
export const closedOrder = (tasks: readonly BoardTask[]): BoardTask[] => [...tasks].sort((a, b) => (b.closed?.seq ?? 0) - (a.closed?.seq ?? 0));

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

/** A text's length as the door counts it, in code points. */
export const codePointsOf = (text: string): number => [...text].length;

/** A text cut to `max` code points, never inside a pair. */
export const cutTo = (text: string, max: number): string => (codePointsOf(text) <= max ? text : [...text].slice(0, max).join(''));
