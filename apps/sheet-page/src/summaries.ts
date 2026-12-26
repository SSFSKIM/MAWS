// What the page reads of the summaries (§P; F8): the sessions the overview lists, by C3's overview's own filter, and the
// browser tab's title, the place with the count of open questions before it: the sum of `SheetSummary.open` (open
// questions with no queued answer) across the sessions the page shows. On the Task
// Board (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md K18) the title is "Tasks", with the count of open
// blocking tasks before it.
import type { OpenAsk } from '@shared/sheet/asks';
import { keeperOf, type SheetSummary } from '@shared/sheet/model';
import { listed, SHEET_WORDS } from '../../../src/renderer/src/sheet';
import { BOARD, MESSAGES, PAGE } from './copy';
import type { Place } from './route';

export { listed }; // the overview's own rule (C8: a record that fell back included)

/** Whether an ask is of the session a summary is of, under either address the record has. */
const isOf = (summary: SheetSummary, ask: OpenAsk): boolean => ask.session === keeperOf(summary) || ask.session === summary.session;

/**
 * The summaries with the open questions asked with the tool before the sheet counted in, one line a session: on its
 * record's where it has one, else on a line of its own. A session that raised one runs, whatever its summary last said.
 */
export function withAsks(sessions: readonly SheetSummary[], asks: readonly OpenAsk[]): readonly SheetSummary[] {
  if (asks.length === 0) return sessions;
  const added = (summary: SheetSummary, own: readonly OpenAsk[]): SheetSummary => ({
    ...summary,
    live: true,
    open: summary.open + own.reduce((sum, ask) => sum + ask.questions.length, 0),
    oldestAskedAt: own.reduce((oldest, { askedAt }) => (oldest === null || askedAt < oldest ? askedAt : oldest), summary.oldestAskedAt),
  });
  const joined = sessions.map((summary) => {
    const own = asks.filter((ask) => isOf(summary, ask));
    return own.length === 0 ? summary : added(summary, own);
  });
  const alone = new Map<string, OpenAsk[]>();
  for (const ask of asks) if (!sessions.some((summary) => isOf(summary, ask))) alone.set(ask.session, [...(alone.get(ask.session) ?? []), ask]);
  const none = { appSessionId: null, live: true, seq: 0, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false };
  return [...joined, ...[...alone].map(([session, own]) => added({ ...none, session, title: own[0]!.title }, own))];
}

/** Whether an ask stands at a session's address: the address names its session, or the record of it. */
export const isAskAt = (ask: Pick<OpenAsk, 'session'>, address: string, summary: SheetSummary | undefined): boolean =>
  ask.session === address || (summary !== undefined && (ask.session === keeperOf(summary) || ask.session === summary.session));

export const titleNameOf = (summary: SheetSummary): string => summary.title ?? SHEET_WORDS.overview.untitled(summary.session);

/**
 * The summary of the sheet at an address (the question sheet's C8, N20): the one whose record is `storage` (the model's
 * session) where the tab holds a model; else the one whose session, or whose keeper, the address names.
 */
export function summaryAt(sessions: readonly SheetSummary[] | null, address: string, storage?: string): SheetSummary | undefined {
  if (sessions === null) return undefined;
  if (storage !== undefined) return sessions.find((entry) => entry.session === storage);
  return sessions.find((entry) => entry.session === address) ?? sessions.find((entry) => entry.keeper === address);
}

// `blocking`: the open blocking tasks of the board's last read, null where none was read; `storage`, the session of the
// model on screen (C8: the place may be its keeper's address); `unread`, the messages not read yet, on Messages
export function titleOf(place: Place, sessions: readonly SheetSummary[] | null, blocking: number | null = null, storage?: string, unread = 0): string {
  const counted = (n: number, rest: string) => (n > 0 ? `(${n}) ${rest}` : rest);
  if (place.at === 'board') return counted(blocking ?? 0, BOARD.name);
  if (place.at === 'messages') return counted(unread, MESSAGES.name);
  if (sessions === null) return PAGE.name;
  if (place.at === 'overview') return counted(sessions.filter(listed).reduce((sum, summary) => sum + summary.open, 0), PAGE.name);
  const summary = summaryAt(sessions, place.session, storage);
  return summary === undefined ? PAGE.name : counted(summary.open, `${titleNameOf(summary)} · ${PAGE.name}`);
}
