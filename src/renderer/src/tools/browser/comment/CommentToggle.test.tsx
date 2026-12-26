// E4d (Task 3.1): the chrome's Comment toggle (E4d execution document, Design §2): greyed with its reason while there is
// no page, pressed by the page's confirmation whatever answer follows it, and no Escape but a plain one in the chrome
// leaving the mode. Arming, disarming and the chrome's Escape are e2e/browser-comment.spec.ts's; main's half of the
// agent's hold is src/main/browser/comment/mode.test.ts's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { browserTab, T1 } from '../../../test-support/browser';
import { installFakeMain, ok } from '../../../test-support/code';
import { COMMENT_COPY } from './copy';
import { CommentToggle } from './CommentToggle';
import { resetCommentMode, setCommentArmed, setCommentMode } from './store';

const A = 'app-a' as AppSessionId;

let main: ReturnType<typeof installFakeMain>;
beforeEach(() => {
  resetCommentMode();
  main = installFakeMain((name, input) => (name === 'browser.comment.set' ? ok({ on: input.on, reason: 'ok' }) : ok()));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: unknown }).maws;
});

// The toggle as the chrome mounts it: inside the chrome's root, beside another control of the chrome.
function show(tab: BrowserTab) {
  render(
    <div>
      <div data-browser-chrome="">
        <input aria-label="Address" />
        <CommentToggle tab={tab} appSessionId={A} surface="panel" />
      </div>
      <textarea aria-label="Elsewhere" />
    </div>,
  );
}

const toggle = () => screen.getByRole<HTMLButtonElement>('button', { name: COMMENT_COPY.toggle });
const sets = () => main.callsOf('browser.comment.set');

describe('the Comment toggle', () => {
  it.each([
    ['suspended', { suspended: true }],
    ['an empty tab', { url: '' }],
  ] satisfies [string, Partial<BrowserTab>][])('is greyed with nothing to pick on, saying why: %s', (_, over) => {
    show(browserTab(T1, A, over));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: COMMENT_COPY.toggle, description: COMMENT_COPY.toggleNoPage }).getAttribute('aria-disabled')).toBe('true');
  });

  it('an arming answer that arrives after the confirmation does not unpress it', async () => {
    let answer!: (value: unknown) => void;
    main = installFakeMain(() => new Promise((resolve) => (answer = resolve)) as never);
    show(browserTab(T1, A));
    const asked = setCommentMode(T1, true);
    act(() => setCommentArmed(T1, true));
    answer(ok({ on: false, reason: 'arming' }));
    await act(() => asked);
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
  });

  it('an Escape with a modifier, outside the chrome, or while not armed leaves the mode alone', () => {
    show(browserTab(T1, A));
    fireEvent.keyDown(toggle(), { key: 'Escape' });
    act(() => setCommentArmed(T1, true));
    fireEvent.keyDown(toggle(), { key: 'Escape', shiftKey: true });
    fireEvent.keyDown(toggle(), { key: 'Escape', metaKey: true });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Elsewhere' }), { key: 'Escape' });
    fireEvent.keyDown(toggle(), { key: 'Enter' });
    expect(sets()).toEqual([]);
  });
});
