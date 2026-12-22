// What still runs in an archived session's space (session tabs, 2026-12-22). The space is kept whole for its return, but the
// session is out of sight, so a shell nobody can see must not stay: once Undo is no longer offered, each of its terminals
// with nothing running in it ends, its tab staying where it is, and starts again in its folder when the space is shown, as
// after a restart. One with a command running is left alone, and looked at again until it is idle. Its web pages need
// nothing here: main lets go of any page that has been in no pane for ten minutes and loads it when it is shown
// (`src/main/browser/memory.ts`). A completed or snoozed session keeps what runs.
import type { AppSessionId } from '@shared/graph/ids';
import { panelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';

/** After an archive, or after an archived session's space was left. */
export const REST_AFTER_MS = 60_000;

const layout = () => useLayout.getState();
const archived = (id: AppSessionId): boolean => useSessions.getState().records.get(id)?.archived === true;
const kept = (id: AppSessionId): boolean => layout().spaces.has(id);
// The toast that offers the last act's Undo (`triage/acts.ts`) stands for as long as the pointer keeps it.
const undoOffered = (): boolean => useNotices.getState().notices.some((notice) => notice.id === 'triage' && notice.actions.length > 0);

export function connectArchivedRest(): () => void {
  const timers = new Map<AppSessionId, ReturnType<typeof setTimeout>>();
  // A look at what runs that is still out. A session that came back ends it, also when it has left again since: what the
  // look saw may have been typed into meanwhile.
  const looking = new Map<AppSessionId, symbol>();
  const cancel = (id: AppSessionId) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  const later = (id: AppSessionId) => {
    cancel(id);
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (!archived(id) || !kept(id)) return; // back, shown, or gone
      if (undoOffered()) return later(id);
      const own = Symbol();
      looking.set(id, own);
      void panelHost.rest(id, () => looking.get(id) === own).then((all) => !all && later(id));
    }, REST_AFTER_MS));
  };
  // Only a session whose space is kept and was open in this run has anything running.
  const look = () => {
    for (const id of layout().spaces.keys()) if (archived(id as AppSessionId) && !timers.has(id as AppSessionId)) later(id as AppSessionId);
    for (const id of timers.keys()) if (!archived(id)) cancel(id);
    for (const id of looking.keys()) if (!archived(id) || !kept(id)) looking.delete(id);
  };
  const offs = [
    useSessions.subscribe((state, before) => state.records !== before.records && look()),
    useLayout.subscribe((state, before) => state.shown !== before.shown && look()),
  ];
  look();
  return () => {
    offs.forEach((off) => off());
    for (const id of [...timers.keys()]) cancel(id);
    looking.clear();
  };
}
