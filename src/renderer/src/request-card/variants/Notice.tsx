// An attention item that is not a request (an error, an interrupted turn, auto mode unavailable, a held peer message):
// its summary and its age, and for `auto_mode_unavailable` the remedy X1 names. Nothing to answer: these retire on the
// next human turn or by C3's expiry, and auto mode unavailable as soon as the session's mode leaves auto (the remedy
// pressed, or the mode changed any other way; the attention service). Never takes keys, never blocks the editor.
// E11 F2b (plan 2.4): an outcome says when it happened ("2 weeks ago"), not how long it waited; an error offers Dismiss,
// and shown in its opened session (`seenHere`: the composer's notice) for two continuous seconds while the window is in
// front it counts as seen (L102's dwell). The owner's ruling (2026-10-30): an error is only ever an unseen one, its
// summary the error itself (an API error in the engine's words); seen or dismissed, it retires, and the transcript alone
// shows what happened (the session's own last-seen mark usually retires it first; the dwell remains for when it has not).
import { useEffect } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import { waits } from '@shared/attention/kinds';
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels';
import { useNow } from '../../app/use-now';
import { useShown } from '../../app/shown';
import { isWindowActive, onWindowActivity } from '../../app/window-active'; // ticket 979
import { ipc } from '../../ipc/client';
import { useRemoteUnavailable } from '../../lane-b/remote-unavailable'; // P5 O7 M8
import { itemAge } from '../../sidebar/derive';
import { toast } from '../../stores/notices';
import { CardButton, Muted } from '../controls';

const acknowledge = ({ appSessionId, id }: Pick<AttentionItem, 'appSessionId' | 'id'>, how: 'seen' | 'dismissed') =>
  void ipc.invoke('attention.acknowledge', { appSessionId, attentionId: id, how });

const toManual = (appSessionId: AttentionItem['appSessionId']) =>
  void ipc.invoke('session.setPermissionMode', { appSessionId, mode: 'default' }).then((result) => {
    if (!result.ok) toast({ level: 'danger', text: result.error.message, actions: [], dismissible: true });
  });

// L102's dwell (the owner's ruling at P2-F's sitting, "2초 확인 후 해제"): seen after this long shown continuously in
// front; a glance that turns away keeps the card in Needs you.
export const SEEN_DWELL_MS = 2_000;

// Seen: shown for SEEN_DWELL_MS while the document is visible and the window has focus (the in-app browser holding the
// keys included), counted from mount or from when the window comes forward; the document hiding or the window going
// behind restarts the count. Keyed by the item's identity, so the same item re-read from the store does not restart it.
function useSeenWhileInFront({ appSessionId, id }: AttentionItem, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      if (!isWindowActive()) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        return;
      }
      timer ??= setTimeout(() => {
        if (isWindowActive()) acknowledge({ appSessionId, id }, 'seen');
        else timer = null;
      }, SEEN_DWELL_MS);
    };
    check();
    const off = onWindowActivity(check);
    return () => {
      if (timer !== null) clearTimeout(timer);
      off();
    };
  }, [appSessionId, id, enabled]);
}

export function NoticeBody({ item, seenHere = false }: { item: AttentionItem; seenHere?: boolean }) {
  const now = useNow();
  const isError = item.kind === 'error';
  // P5 O7 M8: an error of a session on another machine can't be acknowledged from here yet (lane-b/remote-unavailable.ts):
  // it isn't counted as seen, and Dismiss is greyed, saying why
  const unavailable = useRemoteUnavailable(item.appSessionId, 'attention.acknowledge');
  const shown = useShown(); // the composer stays mounted under a side column or a page that covers it
  useSeenWhileInFront(item, seenHere && shown && isError && unavailable === null && waits(item));
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-fg">{item.summary}</p>
      <Muted>{itemAge(item, now)}</Muted>
      {item.kind === 'auto_mode_unavailable' && (
        <CardButton className="self-start" onClick={() => toManual(item.appSessionId)}>
          Switch to {PERMISSION_MODE_LABELS.default} mode
        </CardButton>
      )}
      {isError && item.state !== 'retired' && (
        <CardButton className="self-start" unavailable={unavailable} onClick={() => acknowledge(item, 'dismissed')}>
          Dismiss
        </CardButton>
      )}
    </div>
  );
}
