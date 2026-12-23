// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, M4, X-216, Interfaces §G): the window
// tells a tab's page that its comment card opened, with the open comment's css, whenever the card shows a composing
// comment of that tab's pass or moves to another; and retires each opening it told with that tab's close, on the store's
// transition, when that card is no longer the window's open card.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient, type FakeClient } from '../../../../../../test/support/fake-client';
import { closeCard, enterThread, openCard, registerCardHost, setCommentText, useCommentCard } from '../../../side/card/store';
import { T1, T2 } from '../../../test-support/browser';
import { watchPageCard } from './page-card';

const A = 'app-a' as AppSessionId;
const element = (css: string): Anchor => ({ kind: 'browser-element', locator: css, label: `button “${css}”`, pageUrl: 'http://127.0.0.1:4000/comment.html', css, role: 'button', name: css });
const FIRST = element('#increment');
const SECOND = element('#decrement');

let fake: FakeClient;
let unwatch: () => void;
const offs: (() => void)[] = [];
const host = (hostId: string, subject: string, kind: 'browser' | 'artifact-page' = 'browser') => offs.push(registerCardHost(hostId, { kind, subject, holds: 'many' }));
const pick = (anchor: Anchor, hostId = 'dock-1') => openCard(anchor, { appSessionId: A, placement: { kind: 'card', host: 'browser', hostId } });
const told = () => fake.invoked('browser.comment.card');

beforeEach(() => {
  useCommentCard.setState({ open: null, passes: new Map(), notes: new Map() });
  fake = fakeClient({ 'browser.comment.card': undefined });
  unwatch = watchPageCard(fake.client);
  host('dock-1', T1);
});
afterEach(() => {
  unwatch();
  offs.splice(0).forEach((off) => off());
  useCommentCard.setState({ open: null, passes: new Map(), notes: new Map() });
});

describe('the card’s opening, told to its tab’s page', () => {
  it('tells the page the open comment’s css when the card opens on it, once however the text changes', () => {
    pick(FIRST);
    const { open } = useCommentCard.getState();
    if (open?.phase.kind === 'composing') setCommentText(open.phase.pass, open.phase.comment, 'Make it bolder');
    expect(told()).toEqual([{ tabId: T1, open: { css: '#increment' } }]);
  });
});

describe('the card’s closing, retiring the opening told', () => {
  it('a move to another comment of the same tab is the new opening only; the last close retires it', () => {
    pick(FIRST);
    pick(SECOND);
    closeCard();
    expect(told()).toEqual([
      { tabId: T1, open: { css: '#increment' } },
      { tabId: T1, open: { css: '#decrement' } },
      { tabId: T1, open: null },
    ]);
  });

  it('a card replaced by another tab’s tells the first tab’s page its card closed, then the second its opening', () => {
    host('dock-2', T2);
    pick(FIRST);
    pick(SECOND, 'dock-2');
    closeCard();
    expect(told()).toEqual([
      { tabId: T1, open: { css: '#increment' } },
      { tabId: T1, open: null },
      { tabId: T2, open: { css: '#decrement' } },
      { tabId: T2, open: null },
    ]);
  });

  it('the card turning into its side thread is the same card, still open in the strip: the page is told its close when it goes', () => {
    pick(FIRST);
    enterThread(useCommentCard.getState().open!.serial, 'app-child' as AppSessionId, 'Make it bolder');
    expect(told()).toEqual([{ tabId: T1, open: { css: '#increment' } }]);
    closeCard();
    expect(told().at(-1)).toEqual({ tabId: T1, open: null });
  });

  it('a card replaced by one that is not a browser page’s retires the opening told', () => {
    pick(FIRST);
    host('page-1', 'artifact-1', 'artifact-page');
    openCard({ kind: 'artifact-element', locator: '#e1', label: 'h1', pageUrl: 'maws-artifact://artifact-1/1/index.html' }, { appSessionId: A, placement: { kind: 'card', host: 'artifact-page', hostId: 'page-1' } });
    expect(told().at(-1)).toEqual({ tabId: T1, open: null });
  });
});
