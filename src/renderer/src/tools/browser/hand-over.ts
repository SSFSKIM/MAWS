// The browser tabs of a chat that has started on another machine (RW9 F5; docs/protocol/folder-binding.md, "Pages"): the
// session's from now on, the same pages as they are, never loaded again.
import type { AppSessionId } from '@shared/graph/ids';
import { bareOf, isAddress } from '@shared/machine/address';
import type { MawsBridge } from '@shared/ipc/schema';
import { tabId } from '@shared/ipc/schema/layout';
import { ipc } from '../../ipc/client';
import { useLayout } from '../../stores/layout';
import { browser, sessionTabs } from './store';

/** Called once the session's id is known and before its space takes the chat's, so that its browser finds them at once. */
export function handOverPages(chat: AppSessionId, session: AppSessionId, client: MawsBridge = ipc): void {
  void client.invoke('browser.tabs.handOver', { chat: isAddress(chat) ? bareOf(chat) : chat, appSessionId: session }).then((result) => {
    if (!result.ok) console.warn(`[browser] the chat’s tabs were not given to its session: ${result.error.message}`);
  });
  // a page shown as its own tab names the chat, wherever that tab is
  for (const { tabId: browserTabId } of sessionTabs(browser.getState(), chat).tabs) {
    useLayout.getState().retargetTab(tabId({ kind: 'browser', appSessionId: chat, browserTabId }), { kind: 'browser', appSessionId: session, browserTabId });
  }
}
