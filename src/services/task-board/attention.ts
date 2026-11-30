// The Task Board's attention items on the spine (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19; Q9,
// Q10): each open blocking task whose target has not ended, on the app session the index holds for that target and does
// not hold archived, is an item of that session's sixth list (`AttentionService.setBoardItems`), projected from the
// watch's snapshot at every read the watch takes and at every change of the index (a session that appears, is archived or
// unarchived). A session that no longer has one has its list cleared.
//
// A read that could not be answered (the watch's null) leaves the lists as they were: a board unreadable for a moment
// unmarks no session. Stopping unsubscribes and sets nothing: the marks are left as every other list is, as the
// windows' mirror cached them, and the next load's first snapshot replaces them (the attention service persists no board
// item, so none is restored); a clear here would unmark every session at each release while its tasks still wait. A
// board that is off is never read, so a load with it off feeds none and its snapshot clears them.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { boardItemsOf } from '@shared/attention/board-item';
import type { BoardSnapshot } from '@shared/task-board/model';
import type { BoardWatch } from './watch';

/** What the feed reads of the index: the app session that holds an engine session, whether it is archived, and each change of a session's record. */
export interface BoardItemSessions {
  byEngineId(engineSession: string): AppSessionId | null;
  archived(appSessionId: AppSessionId): boolean;
  onChange(listener: (appSessionId: AppSessionId) => void): () => void;
}

export function feedBoardItems(
  watch: Pick<BoardWatch, 'onRead' | 'snapshot'>,
  set: (appSessionId: AppSessionId, items: AttentionItem[]) => void,
  sessions: BoardItemSessions,
): () => void {
  let snapshot: BoardSnapshot | null = watch.snapshot(); // the last one read
  let told = new Map<AppSessionId, string>(); // each session's list as last set, by its text

  const project = () => {
    if (snapshot === null) return;
    const lists = boardItemsOf(snapshot, (engineSession) => {
      const appSessionId = sessions.byEngineId(engineSession);
      return appSessionId === null || sessions.archived(appSessionId) ? null : appSessionId;
    });
    const now = new Map<AppSessionId, string>();
    for (const [appSessionId, items] of lists) {
      const text = JSON.stringify(items);
      now.set(appSessionId, text);
      if (told.get(appSessionId) !== text) set(appSessionId, items);
    }
    for (const appSessionId of told.keys()) if (!now.has(appSessionId)) set(appSessionId, []);
    told = now;
  };

  const offRead = watch.onRead((read) => {
    if (read === null) return; // unreadable: the marks stand
    snapshot = read;
    project();
  });
  const offSessions = sessions.onChange(() => project());
  project();
  return () => {
    offRead();
    offSessions();
  };
}
