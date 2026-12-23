// X36, the shared comment card (P4-B1, docs/doperpowers/plans/2026-10-20-p4-b1-margin-comments.md D6; the P4 spec's
// §4.3, binding on the card): the compacted inactive form and the active form with the reply field, the draft held by
// the host, the keys on a focused card (the prior art’s K1 to K3), and read-only.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shared/artifacts/actor';
import type { DeckThreadState } from '../slides/threads';
import commentsCss from './comments.css?raw';
import tokensCss from '../../renderer/src/styles/tokens.css?raw';
import { accessibleText } from '../../renderer/src/test-support/accessible-text';
import { ThreadCard, type ThreadCardProps, type ThreadCardThread } from './ThreadCard';

afterEach(cleanup);

// The deck's thread state is a card's thread as it is (B2's popover passes it unconverted): a type-level check.
const deckThread = (thread: DeckThreadState): ThreadCardThread => thread;
void deckThread;

const HUMAN: Actor = { kind: 'human' };
const SESSION = { kind: 'session', appSessionId: 'a1111111-1111-4111-8111-111111111111' } as Actor;

const message = (n: number, by: Actor = n % 2 ? SESSION : HUMAN) => ({ id: `m${n}`, by, at: n, body: `Message ${n} about the plan.` });
const thread = (over: Partial<ThreadCardThread> = {}): ThreadCardThread => ({
  id: 'th1',
  quote: 'ships quarterly',
  status: 'open',
  orphan: false,
  messages: [message(0, HUMAN)],
  createdBy: HUMAN,
  createdAt: 1,
  ...over,
});

function handlers() {
  const callback = () => vi.fn<() => void>();
  const text = () => vi.fn<(text: string) => void>();
  return { onActivate: callback(), onReply: text(), onResolve: callback(), onReopen: callback(), onDraftChange: text(), onNext: callback(), onPrevious: callback(), onExit: callback() };
}

function show(props: Partial<ThreadCardProps> = {}) {
  const on = handlers();
  const view = render(<ThreadCard thread={thread()} active={false} compact draft="" {...on} {...props} />);
  return { on, view, card: () => screen.getByRole('group') };
}

// A host that holds the draft and the active thread, as the margin and the panel do.
function Host() {
  const [active, setActive] = useState(false);
  const [draft, setDraft] = useState('');
  return (
    <>
      <button type="button" onClick={() => setActive(true)}>
        Activate by the caret
      </button>
      <ThreadCard
        thread={thread()}
        active={active}
        compact
        draft={draft}
        onDraftChange={setDraft}
        onActivate={() => setActive(true)}
        onReply={() => {}}
        onResolve={() => {}}
        onReopen={() => {}}
        onExit={() => setActive(false)}
      />
    </>
  );
}

const bodies = (card: HTMLElement) => within(card).queryAllByRole('listitem').map((item) => item.querySelector('.thread-card-body')?.textContent);

describe('the card’s forms', () => {
  it('compacts an inactive thread to its first message and the two latest replies, the rest counted between', () => {
    const messages = [0, 1, 2, 3, 4, 5].map((n) => message(n));
    const { card, view } = show({ thread: thread({ messages }) });
    expect(bodies(card())).toEqual(['Message 0 about the plan.', 'Message 4 about the plan.', 'Message 5 about the plan.']);
    expect(card().querySelector('.thread-card-more')?.textContent).toBe('3 more replies');
    expect(within(card()).queryByRole('textbox', { name: 'Reply' })).toBeNull();

    view.rerender(<ThreadCard thread={thread({ messages: messages.slice(0, 4) })} active={false} compact draft="" {...handlers()} />);
    expect(card().querySelector('.thread-card-more')?.textContent).toBe('1 more reply');
    view.rerender(<ThreadCard thread={thread({ messages: messages.slice(0, 3) })} active={false} compact draft="" {...handlers()} />);
    expect(bodies(card())).toHaveLength(3);
    expect(card().querySelector('.thread-card-more')).toBeNull();
  });

  // the word cut (G385): a card that does not compact (the panel's) shows every message, and its reply field only once
  // it is active, as every other card
  it('shows every message when active, or when the host does not compact; the reply field only when active', () => {
    const messages = [0, 1, 2, 3, 4, 5].map((n) => message(n));
    const { card, view } = show({ thread: thread({ messages }), active: true });
    expect(bodies(card())).toHaveLength(6);
    expect(card().querySelector('.thread-card-more')).toBeNull();
    expect(within(card()).getByRole('textbox', { name: 'Reply' })).toBeTruthy();
    view.rerender(<ThreadCard thread={thread({ messages })} active={false} compact={false} draft="" {...handlers()} />);
    expect(bodies(card())).toHaveLength(6);
    expect(within(card()).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    view.rerender(<ThreadCard thread={thread({ messages })} active compact={false} draft="" {...handlers()} />);
    expect(within(card()).getByRole('textbox', { name: 'Reply' })).toBeTruthy();
  });

  it('offers Resolve on an open thread, Reopen and no reply field on a resolved one', () => {
    const { card, on, view } = show({ active: true });
    act(() => fireEvent.click(within(card()).getByRole('button', { name: 'Resolve' })));
    expect(on.onResolve).toHaveBeenCalledOnce();
    view.rerender(<ThreadCard thread={thread({ status: 'resolved' })} active compact draft="" {...on} />);
    expect(within(card()).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    act(() => fireEvent.click(within(card()).getByRole('button', { name: 'Reopen' })));
    expect(on.onReopen).toHaveBeenCalledOnce();
  });

  it('read-only: no reply field, Resolve and Reopen disabled', () => {
    const { card, view } = show({ active: true, readOnly: true });
    expect(within(card()).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    expect((within(card()).getByRole('button', { name: 'Resolve' }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<ThreadCard thread={thread({ status: 'resolved' })} active compact readOnly draft="" {...handlers()} />);
    expect((within(card()).getByRole('button', { name: 'Reopen' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a click on the card', () => {
  it('focuses the reply field when the click activates it, not when the host activates it otherwise', () => {
    render(<Host />);
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Activate by the caret' })));
    const field = within(screen.getByRole('group')).getByRole('textbox', { name: 'Reply' });
    expect(document.activeElement).not.toBe(field);
    cleanup();

    render(<Host />);
    act(() => fireEvent.click(screen.getByRole('group').querySelector('.thread-card-body')!));
    expect(document.activeElement).toBe(within(screen.getByRole('group')).getByRole('textbox', { name: 'Reply' }));
  });
});

describe('the draft', () => {
  it('posts on Enter, trimmed, and clears; Shift+Enter and a composition’s Enter do not post; nor does a blank draft', () => {
    const { card, on, view } = show({ active: true, draft: '  Monthly works.  ' });
    const field = () => within(card()).getByRole('textbox', { name: 'Reply' });
    act(() => fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true }));
    act(() => fireEvent.keyDown(field(), { key: 'Enter', isComposing: true }));
    expect(on.onReply).not.toHaveBeenCalled();
    act(() => fireEvent.keyDown(field(), { key: 'Enter' }));
    expect(on.onReply).toHaveBeenCalledWith('Monthly works.');
    expect(on.onDraftChange).toHaveBeenCalledWith('');
    view.rerender(<ThreadCard thread={thread()} active compact draft="   " {...on} />);
    // the word cut (G385): the send is a glyph named Reply, greyed with its reason and still focusable
    const send = within(card()).getByRole('button', { name: 'Reply' });
    expect(send.getAttribute('aria-disabled')).toBe('true');
    expect(send.querySelector('svg')).not.toBeNull();
    expect(accessibleText(send).trim()).toBe('');
    act(() => fireEvent.click(send));
    expect(on.onReply).toHaveBeenCalledOnce();
    act(() => fireEvent.keyDown(field(), { key: 'Enter' }));
    expect(on.onReply).toHaveBeenCalledOnce();
  });
});

describe('the keys on a focused card', () => {
  const press = (target: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    act(() => void target.dispatchEvent(event));
    return event.defaultPrevented;
  };

  it('R on an inactive compacted card activates it, as a click does, and focuses the reply field once it is active', () => {
    render(<Host />);
    const card = screen.getByRole('group');
    card.focus();
    expect(within(card).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    expect(press(card, 'r')).toBe(true);
    expect(card.getAttribute('aria-current')).toBe('true');
    expect(document.activeElement).toBe(within(card).getByRole('textbox', { name: 'Reply' }));
  });

  // the word cut (G385), the whole-branch review's fix wave: a reply asked of a card is answered once it is active; an
  // active card that cannot reply (resolved, read-only) drops it, so no later reopen hands the keyboard to its field
  it('a reply asked of an active card that cannot reply is dropped, the keyboard left where it was; an inactive card keeps it', () => {
    const elsewhere = document.body.appendChild(document.createElement('input'));
    elsewhere.focus();
    const onReplyTaken = vi.fn();
    const { on, view } = show({ thread: thread({ status: 'resolved' }), active: false, replyAsked: 1, onReplyTaken });
    expect(onReplyTaken).not.toHaveBeenCalled();
    view.rerender(<ThreadCard thread={thread({ status: 'resolved' })} active compact draft="" replyAsked={1} onReplyTaken={onReplyTaken} {...on} />);
    expect(onReplyTaken).toHaveBeenCalledOnce();
    view.rerender(<ThreadCard thread={thread()} active compact readOnly draft="" replyAsked={2} onReplyTaken={onReplyTaken} {...on} />);
    expect(onReplyTaken).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('E resolves an open thread and reopens a resolved one; not read-only', () => {
    const { card, on, view } = show();
    expect(press(card(), 'e')).toBe(true);
    expect(on.onResolve).toHaveBeenCalledOnce();
    view.rerender(<ThreadCard thread={thread({ status: 'resolved' })} active={false} compact draft="" {...on} />);
    press(card(), 'e');
    expect(on.onReopen).toHaveBeenCalledOnce();
    view.rerender(<ThreadCard thread={thread()} active={false} compact readOnly draft="" {...on} />);
    expect(press(card(), 'e')).toBe(false);
    expect(on.onResolve).toHaveBeenCalledOnce();
  });

  it('work from the card’s buttons, not from a text field, not with a modifier, not when the host gave no handler', () => {
    const { card, on } = show({ active: true, onNext: undefined });
    press(within(card()).getByRole('button', { name: 'Resolve' }), 'j');
    expect(press(card(), 'j')).toBe(false);
    press(within(card()).getByRole('button', { name: 'Resolve' }), 'k');
    expect(on.onPrevious).toHaveBeenCalledOnce();
    const field = within(card()).getByRole('textbox', { name: 'Reply' });
    for (const key of ['r', 'e', 'k', 'u']) press(field, key);
    for (const modifier of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) press(card(), 'e', { [modifier]: true });
    expect(on.onResolve).not.toHaveBeenCalled();
    expect(on.onPrevious).toHaveBeenCalledOnce();
    expect(on.onExit).not.toHaveBeenCalled();
  });
});

// the literal-colour check is theme.dom.test.tsx's, over this sheet too
describe('comments.css', () => {
  it('reads only app tokens', () => {
    const tokens = new Set([...tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(([, name]) => name));
    const css = commentsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const reads = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name);
    expect(reads.length).toBeGreaterThan(0);
    for (const name of reads) expect(tokens, name).toContain(name);
  });
});
