// What the page reads of the summaries (§P; F8): the sessions the overview lists, by C3's overview's own filter, and the
// browser tab's title, the place with the count of open questions before it: the sum of `SheetSummary.open` (open
// questions with no queued answer) across the sessions the page shows. On the Task
// Board (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md K18) the title is "Tasks", with the count of open
// blocking tasks before it.
import type { SheetSummary } from '@shared/sheet/model';
import { listed, SHEET_WORDS } from '../../../src/renderer/src/sheet';
import { BOARD, MESSAGES, PAGE } from './copy';
import type { Place } from './route';

export { listed }; // the overview's own rule (C8: a record that fell back included)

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
