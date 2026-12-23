// E4d (Task 3.2): what this window does with main's comment-mode events (E4d execution document, Design §6 and §8): a
// refused pick says the element could not be named; a `picked` opens E3's comment composer through E5's seam on the
// anchor main built, for the tab's session, and says when the crop is missing; a tab's end drops its unsent comments.
// With no sheet over the page, what a refused or unavailable arm says is a line in the tab's chrome, never a toast: the
// toast viewport covers a panel's page, which would freeze it to a still picture (Decision Log 35).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client';
import { useNotices } from '../../../stores/notices';
import { browserTab, T1, T2, T3 } from '../../../test-support/browser';
import { registerCommentComposer } from '../../code/anchor/anchor';
import { noticeText } from '../chrome/Notices';
import { browser, resetBrowser } from '../store';
import { connectBrowserComment } from './connect';
import { COMMENT_COPY } from './copy';
import { registerDock } from './dock';
import { resetCommentMode, useCommentMode } from './store';
import { closeCard, editComment, openCard, passKey, registerCardHost, resetPlaceNotes, setCommentText, useCommentCard } from '../../../side/card/store'; // UX wave U5a
import { useZoom } from '../../../stores/zoom'; // UX wave U6b-5b

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;
const ANCHOR: Anchor = {
  kind: 'browser-element',
  locator: '#increment',
  label: 'button “Increment”',
  pageUrl: 'http://127.0.0.1:4000/comment.html',
  screenshot: { path: '/u/browser/crops/b_000000000001-1-abcd.png', width: 192, height: 60 },
  css: '#increment',
  role: 'button',
  name: 'Increment',
  a11y: 'main > region “A form” > button “Increment”',
  box: { x: 248, y: 312, width: 96, height: 30 },
};

let fake: FakeClient;
let disconnect: () => void;
let unregister: () => void;
const opened = vi.fn();
const toasts = () => useNotices.getState().notices.filter((n) => n.kind === 'toast').map((n) => [n.level, n.text]);
const armed = () => [...useCommentMode.getState().armed];
const notices = () => browser.getState().notices.map(({ appSessionId, tabId, kind }) => ({ appSessionId, tabId, kind }));

beforeEach(() => {
  resetCommentMode();
  resetBrowser();
  browser.setState({
    sessions: new Map([
      [A, { tabs: [browserTab(T1, A)], selected: T1 }],
      [B, { tabs: [browserTab(T2, B)], selected: T2 }],
    ]),
  });
  useNotices.setState({ notices: [] });
  opened.mockReset();
  unregister = registerCommentComposer(opened);
  fake = fakeClient();
  disconnect = connectBrowserComment(fake.client);
});
afterEach(() => {
  disconnect();
  unregister();
  resetBrowser();
});

describe('connectBrowserComment', () => {
  it('a refused pick says in the tab’s chrome that the element could not be named, armed or not (the context menu’s one-shot)', () => {
    fake.event('browser.comment.changed', { tabId: T1, on: true, reason: 'armed' });
    fake.event('browser.comment.changed', { tabId: T1, on: false, reason: 'refused' });
    expect(armed()).toEqual([]);
    fake.event('browser.comment.changed', { tabId: T2, on: false, reason: 'refused' });
    expect(notices()).toEqual([
      { appSessionId: A, tabId: T1, kind: 'commentCannotName' },
      { appSessionId: B, tabId: T2, kind: 'commentCannotName' },
    ]);
    expect(noticeText({ kind: 'commentCannotName' })).toBe(COMMENT_COPY.cannotName);
    expect(toasts()).toEqual([]);
  });

  // P2-E2: the pane holding the tab's view docks the card; the page stays on screen, so a missing crop is a chrome line
  it('a pick on a tab a pane of this window holds opens the card in that pane’s dock, a missing crop said in the chrome', () => {
    const undock = registerDock(T1, 'pane-1');
    try {
      fake.event('browser.comment.picked', { tabId: T1, appSessionId: A, anchor: ANCHOR, crop: 'attached' });
      expect(opened).toHaveBeenLastCalledWith(ANCHOR, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId: 'pane-1' } });
      fake.event('browser.comment.picked', { tabId: T1, appSessionId: A, anchor: ANCHOR, crop: 'tooLarge' });
      fake.event('browser.comment.picked', { tabId: T1, appSessionId: A, anchor: ANCHOR, crop: 'failed' });
      expect(notices()).toEqual([
        { appSessionId: A, tabId: T1, kind: 'commentCropTooLarge' },
        { appSessionId: A, tabId: T1, kind: 'commentCropFailed' },
      ]);
      expect(noticeText({ kind: 'commentCropTooLarge' })).toBe(COMMENT_COPY.cropTooLarge);
      expect(noticeText({ kind: 'commentCropFailed' })).toBe(COMMENT_COPY.cropFailed);
      expect(toasts()).toEqual([]);
      // another tab, no dock: the sheet
      fake.event('browser.comment.picked', { tabId: T2, appSessionId: B, anchor: ANCHOR, crop: 'none' });
      expect(opened).toHaveBeenLastCalledWith(ANCHOR, { appSessionId: B });
    } finally {
      undock();
    }
  });

  // a draft left in its pass and reopened after a change of the factor opens on the element, as the open card stays on it
  it('reopens a saved draft at its pin scaled to the factor now, and a draft from before any change at its own point', () => {
    unregister();
    unregister = registerCommentComposer(openCard);
    const undock = registerDock(T1, 'pane-1');
    const off = registerCardHost('pane-1', { kind: 'browser', subject: T1, holds: 'many' });
    const key = passKey('browser', T1, A);
    const pin = () => useCommentCard.getState().open?.rect ?? null;
    const draft = () => {
      fake.event('browser.comment.picked', { tabId: T1, appSessionId: A, anchor: ANCHOR, crop: 'none', position: { x: 296, y: 342 } });
      const { open } = useCommentCard.getState();
      const id = open!.phase.kind === 'composing' ? open!.phase.comment : '';
      setCommentText(key, id, 'Make it bolder');
      closeCard();
      return id;
    };
    try {
      const first = draft();
      editComment(key, first, 'pane-1');
      expect(pin()).toEqual({ x: 296, y: 342, width: 0, height: 0 }); // the control: reopened at 100 %, its own point
      closeCard();
      useZoom.setState({ factor: 2 });
      editComment(key, first, 'pane-1');
      expect(pin()!.x).toBeCloseTo(148);
      expect(pin()!.y).toBeCloseTo(171);
    } finally {
      useZoom.setState({ factor: 1 });
      off();
      undock();
      useCommentCard.setState({ open: null, passes: new Map() });
    }
  });
});

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, decision 22): a tab's unsent comments end
// with the tab, read from this window's mirror of main's tabs while no pane is mounted.
describe('the end of a tab ends its pass', () => {
  function unsentOn(tabId: string, appSessionId: AppSessionId): string {
    const off = registerCardHost('pane-x', { kind: 'browser', subject: tabId, holds: 'many' });
    openCard(ANCHOR, { appSessionId, placement: { kind: 'card', host: 'browser', hostId: 'pane-x' } });
    const { open } = useCommentCard.getState();
    const key = passKey('browser', tabId, appSessionId);
    if (open?.phase.kind === 'composing') setCommentText(key, open.phase.comment, 'Make it bolder');
    useCommentCard.setState({ open: null }); // the pane went: no host is mounted
    off();
    return key;
  }
  const passes = () => [...useCommentCard.getState().passes.keys()];
  afterEach(() => resetPlaceNotes());

  it('a change that no longer lists the tab ends its pass; a tab still listed keeps its own', () => {
    const one = unsentOn(T1, A);
    const two = unsentOn(T2, B);
    browser.setState((s) => ({ sessions: new Map(s.sessions).set(A, { tabs: [browserTab(T3, A)], selected: T3 }) }));
    expect(passes()).toEqual([two]);
    expect(passes()).not.toContain(one);
  });
});
