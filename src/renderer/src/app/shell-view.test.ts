import { beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { EMPTY_STRIP, type Strip, type TabRef } from '@shared/ipc/schema/layout';
import { useLayout } from '../stores/layout';
import { useSessions, type ListedSession } from '../stores/sessions';
import { A, B, resetPanelStores, sessionTab } from '../test-support/panel';
import { cardColumnNow } from './shell-view';
import { showing } from '../test-support/spaces';

// A split's two panes, each showing one tab, focus on `focused`. A column placed or not is what pads the main area, so a
// focus move inside a split must not change it while a session is in view (ticket 692: the press that moved focus also moved the
// pane's header out from under the pointer).
const document: TabRef = { id: 'diagnostics', kind: 'diagnostics', pinned: false };
const split = (left: TabRef, right: TabRef, focused: 0 | 1): Strip => ({ ...EMPTY_STRIP, panes: [{ tabs: [left], activeTabId: left.id }, { tabs: [right], activeTabId: right.id }], focusedPane: focused });
const WIDE = 1440;
const column = (main: Strip) => {
  useLayout.setState({ ...showing(main, A) });
  const { session, sessionTab: speaks, placed, shown } = cardColumnNow(useLayout.getState(), WIDE);
  return { session, speaks, placed, shown };
};
const SPEAKS_OF = (session: AppSessionId) => ({ session, speaks: true, placed: true, shown: true });

describe('cardColumnNow across the panes of a split', () => {
  beforeEach(() => {
    resetPanelStores();
    useSessions.setState({ records: new Map([[A, {} as SessionRecord], [B, {} as SessionRecord]]), listed: new Map() });
  });

  it('a session with no record has no column, but another machine’s terminal session that is only listed', () => {
    useSessions.setState({ records: new Map() });
    expect(column(split(sessionTab(A), document, 1))).toMatchObject({ speaks: false, placed: false, shown: false });
    useSessions.setState({ listed: new Map([[A, { lane: 'A' } as ListedSession]]) });
    expect(column(split(sessionTab(A), document, 1))).toEqual(SPEAKS_OF(A));
  });

  // Session tabs (Binding 2): the cards are of the session whose space is shown; a guest beside it brings none of its own.
  it('two sessions: the one whose space is shown, whichever pane has the focus and whichever pane it is in', () => {
    for (const main of [split(sessionTab(A), sessionTab(B), 0), split(sessionTab(A), sessionTab(B), 1), split(sessionTab(B), sessionTab(A), 0), split(sessionTab(B), sessionTab(A), 1)]) expect(column(main)).toEqual(SPEAKS_OF(A));
  });

  it('a guest in view with the space’s own chat behind it: no column', () => {
    expect(column({ ...EMPTY_STRIP, panes: [{ tabs: [sessionTab(A), sessionTab(B)], activeTabId: sessionTab(B).id }] })).toMatchObject({ session: null, placed: false, shown: false });
  });

  // The right sidebar (Binding 1): the cards are the shown space's, whatever tab of it is in front
  it('documents in front of the space’s own chat: its cards still', () => {
    const other: TabRef = { id: 'channel:p', kind: 'channel', project: 'p', pinned: false };
    expect(column({ ...split(document, other, 0), panes: [{ tabs: [sessionTab(A), document], activeTabId: document.id }, { tabs: [other], activeTabId: other.id }] })).toEqual(SPEAKS_OF(A));
  });
});
