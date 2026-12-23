// A mod's notification as a toast (the mod client repair, U4): what main raised while MAWS was in front, or could not
// give macOS (`attention.notified` with `mod`). One toast of a mod at a time in a session, but for those it gave a key,
// which replace their own and go when the mod takes them back. Beside another session's it offers to open it.
import { MOD_NOTICE_TEXT_MAX, modNoticeTitle } from '@shared/attention/mod-notice';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { shownHere } from '../app/plugin-toasts';
import { useLayout } from '../stores/layout';
import { toast, useNotices } from '../stores/notices';

export const OPEN_SESSION = 'Open session';
const idOf = (appSessionId: string, source: string, key: string | null): string => `mod-notice:${JSON.stringify([appSessionId, source, key])}`;

export function connectModNotices(client: MawsBridge): () => void {
  const offs = [
    client.on('attention.notified', ({ appSessionId, delivery, mod }) => {
      if (mod === undefined || delivery === 'os') return;
      const id = appSessionId as AppSessionId;
      const actions = shownHere(id) ? [] : [{ label: OPEN_SESSION, run: () => useLayout.getState().openSession(id) }];
      toast({ id: idOf(id, mod.source, mod.key), level: 'info', text: `${modNoticeTitle(mod)}: ${mod.text.slice(0, MOD_NOTICE_TEXT_MAX)}`, actions, dismissible: true });
    }),
    client.on('session.ui.notifyCancelled', ({ appSessionId, source, key }) => {
      if (key !== null) useNotices.getState().dismiss(idOf(appSessionId, source, key));
    }),
  ];
  return () => offs.forEach((off) => off());
}
