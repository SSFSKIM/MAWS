// RW10 G10: the side threads on other machines this window draws beside their chats, told to main (`remote.showing`), which
// follows each as it follows a tab's session (src/main/lane-b/remote-interest.ts). What is told is what is drawn: the pane
// publishes its thread only while it draws it, and a comment's card its own, so a pane closed, turned to another thread or
// off screen names it no more; the window's end is main's to see.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { SHOWN_THREADS_MAX } from '@shared/ipc/schema/remote';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useCommentCard } from './card/store';
import { sideChildrenShown, useSidePane } from './store';

export function followShownThreads(client: MawsBridge = ipc): () => void {
  // the first is said even when it names none: a page loaded again begins with what the one before it was still saying
  let told: string | null = null;
  const tell = () => {
    const drawn = new Set<AppSessionId>(sideChildrenShown().values());
    const card = useCommentCard.getState().shownThread;
    if (card !== null) drawn.add(card.child);
    const threads = [...drawn].filter((id) => isAddress(id) && machineOf(id) !== client.localMachine).slice(0, SHOWN_THREADS_MAX);
    if (threads.join('\n') === told) return;
    told = threads.join('\n');
    void client.invoke('remote.showing', { threads }).then((result) => {
      if (!result.ok) console.warn('[side] remote.showing failed', result.error.message);
    });
  };
  const offs = [useSidePane.subscribe(tell), useCommentCard.subscribe(tell)];
  tell();
  return () => {
    offs.forEach((off) => off());
    if (told !== '') void client.invoke('remote.showing', { threads: [] });
  };
}
