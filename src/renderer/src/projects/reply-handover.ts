// What was written in a reply's field and not sent is the session's draft: once the session is brought before the person it
// is in its composer, before what was written there, and out of the field (RW10 G3).
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { giveBackWords } from '../composer/editor/controller';
import { prefillToDoc } from '../composer/editor/recall';
import { tabOnScreen, useLayout } from '../stores/layout';
import { takeReply } from './reply';

const inFront = (): AppSessionId | null => {
  const tab = tabOnScreen(useLayout.getState());
  return tab?.kind === 'session' ? tab.appSessionId : null;
};

export function connectReplyHandOver(client: MawsBridge): () => void {
  let front = inFront();
  return useLayout.subscribe(() => {
    const now = inFront();
    if (now === front) return;
    front = now;
    const words = now === null ? null : takeReply(now);
    if (now !== null && words !== null) void giveBackWords(client, now, prefillToDoc({ text: words }), null);
  });
}
