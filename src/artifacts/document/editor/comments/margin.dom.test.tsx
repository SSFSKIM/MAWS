// The margin in DocumentEditor (happy-dom; P4-B1, docs/doperpowers/plans/2026-10-20-p4-b1-margin-comments.md D1 to
// D5, D9 to D12; the prior art's P1 to P6, R1 to R6, N1 to N6, Z1 to Z3, Z5, K1, K4 and the activation table). The
// geometry is a stub (margin-test-support.ts): the scene names each passage's first line box and each card's height,
// and the suite reads the transforms the layout wrote. The threads come from the editor's own Comment command. The stack's
// arithmetic is margin-layout.test.ts's and margin-tiers.test.ts's; cards beside their passages, an agent's reply, the view
// states and a resolve in the app are e2e/document-margin.spec.ts's.
import type { Editor, JSONContent } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ICON_GAP_PX, MARGIN_CARD_INSET_PX } from '../../../comments/margin-layout';
import { ICON_PX } from '../../../comments/margin-tiers';
import type { CommentsView } from '../../../comments/view';
import { addTab } from '../../tabs';
import { addThread, getThread } from '../../threads';
import { DocumentEditor, type DocumentRail } from '../DocumentEditor';
import type { DocumentHandle } from '../host-types';
import { memoryEditorHost, openMemoryHandle, whenSynced } from '../memory-host';
import { TAB, World, doc, para, until } from '../test-world';
import { MARGIN_SETTLE_QUIET_MS } from './margin-settle';
import { resetScene, resized, resizedInFrame, scene, stubCoords, stubGeometry, topOf, unstubGeometry } from './margin-test-support';
import { activeThread, commentSelection } from './plugins';
import type { CommentOverlayProps, CommentedPassage, DocumentComments } from './surface';
import { findPos, now, owner as ownerActor, select } from './test-support';

let world: World | null = null;
let handles: DocumentHandle[] = [];
beforeEach(() => {
  resetScene();
  stubGeometry();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  unstubGeometry();
  for (const handle of handles) handle.close();
  handles = [];
  world?.destroy();
  world = null;
});

const owner = memoryEditorHost({ actor: { kind: 'human' }, name: 'Owner', color: '--author-2' });

interface Mounted {
  editor: () => Editor;
  handle: DocumentHandle;
  opened: CommentedPassage[];
  overlay: () => CommentOverlayProps | null;
  rerender(props: Partial<{ rail: DocumentRail; commentsView: CommentsView }>): void;
  rails: DocumentRail[];
}

const content = () => doc(para('p1', 'The plan ships quarterly with design review notes.'), para('p2', 'Owners track the budget closely.'), para('p3', 'Third paragraph keeps going here.'));

async function mount(content: JSONContent, initial: { commentsView?: CommentsView } = {}): Promise<Mounted> {
  world = new World(content);
  const handle = openMemoryHandle(world.host, { log: () => {} });
  handles.push(handle);
  await whenSynced(handle);
  let current: Editor | null = null;
  const opened: CommentedPassage[] = [];
  let overlay: CommentOverlayProps | null = null;
  const comments: DocumentComments = {
    opened: (passage) => opened.push(passage),
    overlay: (props) => {
      overlay = props;
      return <div data-testid="overlay" data-comment-card="" data-placement={props.placement ?? 'frame'} />; // the card's attribute, as P2's host draws it
    },
  };
  const rails: DocumentRail[] = [];
  let props: { rail: DocumentRail; commentsView: CommentsView } = { rail: null, commentsView: initial.commentsView ?? 'expand' };
  // the host holds the rail (the tab's state): the editor's report becomes the prop, as DocumentPanel does. It goes
  // through the host's own state, so it renders inside the act that caused it: a `rerender` (an act of its own) called
  // from the editor's effect would end the running act's queue early and leave the rest of its updates unwrapped.
  function RailHost({ rail: given, commentsView, pass }: { rail: DocumentRail; commentsView: CommentsView; pass: number }): JSX.Element {
    const [held, setHeld] = useState({ pass, rail: given });
    if (held.pass !== pass) setHeld({ pass, rail: given }); // each `rerender` of the case passes its rail anew
    return (
      <DocumentEditor
        artifactId="doc1"
        handle={handle}
        host={owner}
        onEditor={(e) => {
          current = e;
          if (e) stubCoords(e); // P4-B1: the margin anchors through coordsAtPos
        }}
        comments={comments}
        rail={held.pass === pass ? held.rail : given}
        onRailChange={(rail) => {
          rails.push(rail);
          props = { ...props, rail };
          setHeld({ pass, rail });
        }}
        commentsView={commentsView}
        onCommentsViewChange={() => {}}
      />
    );
  }
  let view: ReturnType<typeof render> | null = null;
  let passes = 0;
  const element = (): JSX.Element => <RailHost rail={props.rail} commentsView={props.commentsView} pass={(passes += 1)} />;
  view = render(element());
  await until(() => current !== null && current.getText().length > 0, 'the editor to bind');
  return {
    editor: () => current!,
    handle,
    opened,
    overlay: () => overlay,
    rerender: (next) => {
      props = { ...props, ...next };
      view!.rerender(element());
    },
    rails,
  };
}

/** A thread on `needle` written from the editor, its line placed at `top` in the scene. */
function comment(m: Mounted, id: string, needle: string, top: number, body = `About ${needle}`): void {
  scene.lines.set(id, { top, height: 20 });
  act(() => {
    select(m.editor(), needle);
    commentSelection(m.editor(), m.handle.doc, { threadId: id, tabId: TAB, by: ownerActor, at: now(), body });
    m.editor().commands.setActiveThread(id); // as the editor's Comment command draws the new thread
  });
}
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 80))); // use-threads' quiet moment (the panel's)
const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
// P4-B1 (the follow-up wave): past the edits' quiet, by when the pass they owe has run (margin-settle.ts; happy-dom has no
// idle callback, so the pass is a task of its own right after the quiet)
const afterEdits = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, MARGIN_SETTLE_QUIET_MS + 50)));
const type =(m: Mounted, text: string, at: string) => act(() => m.editor().view.dispatch(m.editor().state.tr.insertText(text, findPos(m.editor(), at))));
const margin = () => screen.queryByRole('region', { name: 'Comments' });
const entry = (id: string) => document.querySelector<HTMLElement>(`[data-margin-entry="${id}"]`);
const relayouts = () => Number(margin()?.getAttribute('data-relayouts') ?? 0);
// ⌃⌘ and a key, as the keyboard sends it (activation.dom.test.tsx's: Ctrl off a Mac, one ctrlKey here)
const chord = (editor: Editor, key: string): boolean => {
  const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, metaKey: /Mac/.test(navigator.platform), bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
};
const plainClick = (m: Mounted, needle: string) => {
  const pos = findPos(m.editor(), needle);
  act(() => {
    m.editor().commands.setTextSelection(pos);
    m.editor().view.someProp('handleClick', (f) => f(m.editor().view, pos, new MouseEvent('click', { bubbles: true })));
  });
};

describe('placement (P1 to P6) and the stack (L1, L2)', () => {
  // P4-B1: the anchor is the character after the passage's first position (`coordsAtPos(from, 1)`), so a passage that
  // starts at a soft wrap anchors on the line its first character is drawn on, not at the end of the line above
  it('anchors a passage starting at a soft wrap on its first character’s line (P6)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'keeps going', 400);
    await settle();
    scene.lines.set('t1', { top: 420, beforeTop: 400, height: 20 }); // before the position: the line above's end
    type(m, ' ', 'Owners');
    await afterEdits();
    expect(topOf(entry('t1'))).toBe(420 - scene.columnTop + MARGIN_CARD_INSET_PX);
  });
});

describe('re-layout (R1 to R6)', () => {
  // P4-B1 (the follow-up wave): an edit owes the pass rather than running it in the frame that paints the edit; the card
  // follows its line once the edits pause
  it('an edit moves the card with its line once the edits pause, not in the edit’s frame, without animation (R1), and a scroll runs no layout (R4)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'track the budget', 300);
    await settle();
    const before = relayouts();
    scene.lines.set('t1', { top: 320, height: 20 }); // the line moved down one line
    act(() => m.editor().view.dispatch(m.editor().state.tr.insertText('X', findPos(m.editor(), 'The plan'))));
    await frame();
    expect(relayouts(), 'nothing measured in the edit’s frame').toBe(before);
    expect(topOf(entry('t1'))).toBe(300 - scene.columnTop + MARGIN_CARD_INSET_PX);
    await afterEdits();
    expect(topOf(entry('t1'))).toBe(320 - scene.columnTop + MARGIN_CARD_INSET_PX);
    expect(margin()!.hasAttribute('data-animate')).toBe(false);
    const after = relayouts();
    expect(after).toBe(before + 1);
    const scroller = document.querySelector('.ds-doc')!;
    fireEvent.scroll(scroller);
    await frame();
    expect(relayouts()).toBe(after);
  });

  // P4-B1 (the follow-up wave): the human's own changes re-lay at once, and settle what the edits owed
  it('a frame resize, a card’s resize, a font load and a view change re-lay at once, settling a pass the edits owed', async () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    try {
      const m = await mount(content());
      comment(m, 't1', 'track the budget', 300);
      await settle();
      let line = 300;
      const edit = async () => {
        line += 20;
        scene.lines.set('t1', { top: line, height: 20 });
        type(m, 'X', 'The plan');
        await frame();
      };
      const at = () => topOf(entry('t1'));
      const fresh = () => line - scene.columnTop + MARGIN_CARD_INSET_PX;
      await edit();
      const passes0 = relayouts();
      resized((target) => target.classList.contains('doc-page-frame')); // the window or the panel resized
      await frame();
      expect([relayouts() - passes0, at()]).toEqual([1, fresh()]);
      await edit();
      scene.heights.set('t1', 90); // a reply field growing
      resized((target) => (target as HTMLElement).dataset.marginEntry !== undefined);
      expect([relayouts() - passes0, at()]).toEqual([2, fresh()]);
      await edit();
      act(() => void fonts.dispatchEvent(new Event('loadingdone')));
      expect([relayouts() - passes0, at()]).toEqual([3, fresh()]);
      await edit();
      expect(relayouts() - passes0).toBe(3);
      m.rerender({ commentsView: 'minimize' });
      expect(margin()!.dataset.marginTier).toBe('icons');
      expect(relayouts() - passes0).toBeGreaterThanOrEqual(4);
      expect(at()).toBe(fresh());
      const passes1 = relayouts();
      await afterEdits();
      expect(relayouts(), 'no pass left owed').toBe(passes1);
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it('a tab switch shows only that tab’s open threads (R5)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    await settle();
    act(() => void addTab(m.handle.doc, { title: 'Second', id: 'tab2' }));
    addThread(m.handle.doc, { threadId: 'tx', tabId: 'tab2', blockId: 'tab2-block', quote: 'elsewhere', anchor: { kind: 'block' }, by: ownerActor, at: now(), body: 'On the other tab' });
    await settle();
    expect(entry('t1')).not.toBeNull();
    expect(entry('tx')).toBeNull();
  });
});

describe('the tiers (N1 to N6) and the view states', () => {
  // Ticket 760: the panel floated, the body widens out of the drawer's range; the frame whose observer reports it paints the
  // cards, not the docked panel's off, and the column says which widths it drew them from
  it('draws the tier a resize brings in the frame that reports it, with the widths it read', async () => {
    scene.bodyWidth = 600;
    await mount(content());
    const column = () => document.querySelector<HTMLElement>('.doc-margin');
    expect([column()!.dataset.marginTier, column()!.dataset.marginMeasured]).toEqual(['off', '600 1400 816']);
    scene.bodyWidth = 1400;
    resizedInFrame();
    expect([column()!.dataset.marginTier, column()!.dataset.marginMeasured]).toEqual(['cards', '1400 1400 816']);
  });

  // P4-B1 (N2 on LC-1 item 7): Docs' Minimize stacked three threads on adjacent lines as three icons 46 px apart, the
  // first at its line + 4; none merged
  it('three threads on adjacent lines give three icons stacked by the icon gap; a click opens the overlaid card, active (N2)', async () => {
    const m = await mount(content(), { commentsView: 'minimize' });
    comment(m, 't1', 'ships quarterly', 140);
    comment(m, 't2', 'design review', 160);
    comment(m, 't3', 'track the budget', 180);
    await settle();
    act(() => void m.editor().commands.setActiveThread('t1')); // the pin on the first: the stack walks down from it
    act(() => void m.editor().commands.setActiveThread(null));
    expect(margin()!.dataset.marginTier).toBe('icons');
    const icons = within(margin()!).getAllByRole('button', { name: /^Comment by/ });
    expect(icons).toHaveLength(3);
    expect(icons.map((icon) => icon.textContent)).toEqual(['', '', '']);
    const first = 140 - scene.columnTop + MARGIN_CARD_INSET_PX;
    expect(['t1', 't2', 't3'].map((id) => topOf(entry(id)))).toEqual([first, first + ICON_PX + ICON_GAP_PX, first + 2 * (ICON_PX + ICON_GAP_PX)]);
    act(() => fireEvent.click(icons[0]!));
    expect(activeThread(m.editor().state)).toBe('t1');
    expect(margin()!.querySelector('.doc-margin-overlay [data-thread="t1"]')).not.toBeNull();
    act(() => fireEvent.keyDown(within(margin()!.querySelector<HTMLElement>('.doc-margin-overlay')!).getByRole('group'), { key: 'j' }));
    expect(activeThread(m.editor().state)).toBe('t2'); // J reaches the next icon's thread
    expect(margin()!.querySelector('.doc-margin-overlay [data-thread="t2"]')).not.toBeNull();
    act(() => fireEvent.click(within(entry('t2')!).getByRole('button', { name: /^Comment by/ }))); // the open card's icon closes it
    expect(activeThread(m.editor().state)).toBeNull();
  });
});

describe('resolve, orphans, the panel (Z1 to Z3, Z5) and the rail state (D5)', () => {
  it('a passage deleted whole takes its card out; the thread stays open as an orphan in the panel; undo brings the card back (Z3)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    await settle();
    const from = findPos(m.editor(), 'ships quarterly');
    act(() => m.editor().view.dispatch(m.editor().state.tr.delete(from, from + 'ships quarterly'.length)));
    await settle();
    expect(entry('t1')).toBeNull();
    expect(getThread(m.handle.doc, 't1')?.status).toBe('open');
    m.rerender({ rail: 'comments' });
    const panel = screen.getByRole('complementary', { name: 'Comments' });
    expect(within(panel).queryByText('The commented passage was removed.')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: /^Deleted \(/ }));
    expect(within(panel).getByText('The commented passage was removed.')).toBeDefined();
    m.rerender({ rail: null });
    act(() => void m.editor().commands.undo());
    await settle();
    expect(entry('t1')).not.toBeNull();
  });

  // P4-B1 (the activation table): an All comments item chosen while the margin would host closes the panel; the margin
  // returns with that thread active and the rail state is margin
  it('choosing an item in the panel closes it and the margin returns with that thread active (D5)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    comment(m, 't2', 'track the budget', 300);
    await settle();
    m.rerender({ rail: 'comments' });
    await settle();
    const panel = screen.getByRole('complementary', { name: 'Comments' });
    act(() => fireEvent.click(within(panel.querySelector<HTMLElement>('[data-thread="t1"]')!).getByRole('button', { name: /^Show/ })));
    await settle();
    expect(screen.queryByRole('complementary', { name: 'Comments' })).toBeNull();
    expect(margin()).not.toBeNull();
    expect(activeThread(m.editor().state)).toBe('t1');
    expect(entry('t1')!.hasAttribute('data-active')).toBe(true);
    expect(m.rails.slice(-2)).toEqual([null, 'margin']);
  });

  // the word cut (G385): the reply field is the active card's only, so R on an inactive panel card activates it; the
  // panel closes as the margin takes the thread, and the margin's card takes the keyboard to its field in its place
  it('R on an inactive panel card hands the thread to the margin, whose card takes the keyboard to its reply field (G385)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    comment(m, 't2', 'track the budget', 300);
    await settle();
    m.rerender({ rail: 'comments' });
    await settle();
    const card = screen.getByRole('complementary', { name: 'Comments' }).querySelector<HTMLElement>('[data-thread="t1"]')!;
    expect(card.getAttribute('aria-current')).toBeNull();
    expect(within(card).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    act(() => card.focus());
    act(() => void fireEvent.keyDown(card, { key: 'r' }));
    await settle();
    expect(screen.queryByRole('complementary', { name: 'Comments' })).toBeNull();
    expect(activeThread(m.editor().state)).toBe('t1');
    await until(() => document.activeElement === within(entry('t1')!).queryByRole('textbox', { name: 'Reply' }), 'the margin card’s reply field focused');
    // asked once: the editor drops the request once the field has the keyboard, so the card drawn again (the margin is
    // not drawn while the panel is, and returns with the thread still active) takes nothing with no new gesture
    act(() => (document.activeElement as HTMLElement).blur());
    m.rerender({ rail: 'comments' });
    await settle();
    expect(margin(), 'the margin unmounted under the panel').toBeNull();
    m.rerender({ rail: null });
    await settle();
    expect(activeThread(m.editor().state)).toBe('t1');
    const field = within(entry('t1')!).getByRole('textbox', { name: 'Reply' });
    expect(document.activeElement).not.toBe(field);
  });

  // the word cut (G385), the whole-branch review's fix wave: the reply field is the active card's only, and a deleted
  // passage's thread has no passage to activate, so choosing its panel card makes that card the active one (the editor's
  // active thread with no selection): a click or R brings its reply field, which takes the keyboard, and the reply posts
  it('a click or R on an orphan’s panel card makes it the active card, its reply field taking the keyboard (G385)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    comment(m, 't2', 'track the budget', 300);
    await settle();
    for (const needle of ['ships quarterly', 'track the budget']) {
      const from = findPos(m.editor(), needle);
      act(() => m.editor().view.dispatch(m.editor().state.tr.delete(from, from + needle.length)));
    }
    await settle();
    m.rerender({ rail: 'comments' });
    await settle();
    const panel = screen.getByRole('complementary', { name: 'Comments' });
    fireEvent.click(within(panel).getByRole('button', { name: /^Deleted \(/ }));
    const card = (id: string) => panel.querySelector<HTMLElement>(`[data-thread="${id}"]`)!;
    expect(within(card('t1')).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    act(() => fireEvent.click(card('t1')));
    await settle();
    expect(activeThread(m.editor().state)).toBe('t1');
    expect(card('t1').getAttribute('aria-current')).toBe('true');
    const field = within(card('t1')).getByRole('textbox', { name: 'Reply' });
    expect(document.activeElement).toBe(field);
    act(() => fireEvent.change(field, { target: { value: 'Was this cut on purpose?' } }));
    act(() => void fireEvent.keyDown(within(card('t1')).getByRole('textbox', { name: 'Reply' }), { key: 'Enter' }));
    expect(getThread(m.handle.doc, 't1')!.messages.map((message) => message.body)).toContain('Was this cut on purpose?');
    expect(screen.getByRole('complementary', { name: 'Comments' })).toBe(panel); // the panel stays: the margin cannot draw it

    act(() => card('t2').focus());
    act(() => void fireEvent.keyDown(card('t2'), { key: 'r' }));
    await settle();
    expect(activeThread(m.editor().state)).toBe('t2');
    expect(within(card('t1')).queryByRole('textbox', { name: 'Reply' })).toBeNull();
    expect(document.activeElement).toBe(within(card('t2')).getByRole('textbox', { name: 'Reply' }));
  });

  // P4-B1 (review finding 2, with finding 3): the panel decides from its own layout whether the margin would host (the
  // margin is not drawn while the panel is), so a body narrowed under the panel keeps it open on a choice, as the drawer
  it('choosing an item in a panel narrowed to the drawer keeps it open (D5, N3)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    await settle();
    m.rerender({ rail: 'comments' });
    await settle();
    scene.bodyWidth = 600;
    m.rerender({}); // the rail's layout re-reads the body after the editor draws
    const panel = screen.getByRole('complementary', { name: 'Comments' });
    act(() => fireEvent.click(within(panel.querySelector<HTMLElement>('[data-thread="t1"]')!).getByRole('button', { name: /^Show/ })));
    await settle();
    expect(screen.getByRole('complementary', { name: 'Comments' })).toBe(panel);
  });

  // P4-B1 (X36's draft rule: a hidden card keeps its draft, one draft per thread): the reply drafts are the editor's,
  // so the margin and the panel draw the same draft and neither unmounting loses it
  it('keeps a reply typed in a margin card across the panel’s round trip, the panel showing the same draft (Z5, X36)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    await settle();
    const field = () => within(entry('t1')!).getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement;
    act(() => fireEvent.change(field(), { target: { value: 'Half a reply' } }));
    m.rerender({ rail: 'comments' });
    await settle();
    const panel = screen.getByRole('complementary', { name: 'Comments' });
    expect((within(panel.querySelector<HTMLElement>('[data-thread="t1"]')!).getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement).value).toBe('Half a reply');
    m.rerender({ rail: null });
    expect(field().value).toBe('Half a reply');
  });
});

describe('the activation table and the keys', () => {
  // P4-B1 (review finding 4): with no margin to host it (Hide, a narrow body), a chord's activation opens the panel as a
  // click's does; the caret's never (D5)
  it('a chord activating a passage with the margin hidden opens the panel; the caret does not', async () => {
    const m = await mount(content(), { commentsView: 'hide' });
    comment(m, 't1', 'ships quarterly', 140);
    act(() => void m.editor().commands.setActiveThread(null));
    await settle();
    m.rails.length = 0;
    act(() => m.editor().commands.setTextSelection(findPos(m.editor(), 'ships quarterly') + 2)); // the caret into the passage
    expect(activeThread(m.editor().state)).toBe('t1');
    expect(m.rails).not.toContain('comments');
    act(() => m.editor().commands.setTextSelection(findPos(m.editor(), 'The plan')));
    act(() => void m.editor().commands.setActiveThread(null));
    act(() => void chord(m.editor(), 'n'));
    act(() => void chord(m.editor(), 'c'));
    expect(activeThread(m.editor().state)).toBe('t1');
    expect(m.rails[m.rails.length - 1]).toBe('comments');
  });

  it('a click on a card activates it; a click on plain text clears it; J and K move; U returns to the text (K1, K3)', async () => {
    const m = await mount(content());
    comment(m, 't1', 'ships quarterly', 140);
    comment(m, 't2', 'track the budget', 300);
    await settle();
    plainClick(m, 'Third');
    expect(activeThread(m.editor().state)).toBeNull();
    const card1 = within(entry('t1')!).getByRole('group', { name: /^You: About ships quarterly \(1 of 2\)/ });
    fireEvent.click(card1);
    expect(activeThread(m.editor().state)).toBe('t1');
    fireEvent.keyDown(card1, { key: 'j' });
    expect(activeThread(m.editor().state)).toBe('t2');
    const card2 = within(entry('t2')!).getByRole('group');
    fireEvent.keyDown(card2, { key: 'k' });
    expect(activeThread(m.editor().state)).toBe('t1');
    fireEvent.keyDown(card1, { key: 'u' });
    expect(document.activeElement).toBe(m.editor().view.dom);
    expect(activeThread(m.editor().state)).toBe('t1'); // U keeps the thread in the cards tier
  });

  // P4-B1: in the icon tier the compose card sits in the entry's overlay beside the dot; the entry carries data-compose
  // as in the cards tier, so one selector finds the hosted card in both
  it('the compose card is hosted in the icon tier’s overlay, its entry marked as the cards tier’s is', async () => {
    const m = await mount(content(), { commentsView: 'minimize' });
    comment(m, 't1', 'ships quarterly', 140);
    await settle();
    expect(margin()!.dataset.marginTier).toBe('icons');
    act(() => m.overlay()!.hosting?.('t1'));
    expect(entry('t1')!.hasAttribute('data-compose')).toBe(true);
    expect(entry('t1')!.querySelector('.doc-margin-overlay [data-testid="overlay"]')).not.toBeNull();
    expect(margin()!.querySelector('[data-margin-entry][data-compose] [data-comment-card]')).not.toBeNull();
    act(() => m.overlay()!.hosting?.(null));
    expect(entry('t1')!.hasAttribute('data-compose')).toBe(false);
  });

  it('the Add comment button sits at the selection head’s line while text is selected and the editor focused (C1)', async () => {
    const m = await mount(content());
    act(() => m.editor().view.dom.focus());
    expect(within(margin()!).queryByRole('button', { name: 'Add comment' })).toBeNull();
    vi.spyOn(m.editor().view, 'coordsAtPos').mockReturnValue({ top: 250, bottom: 270, left: 100, right: 100 });
    act(() => void select(m.editor(), 'track the budget'));
    const add = within(margin()!).getByRole('button', { name: 'Add comment' });
    expect(topOf(add)).toBe(250 - scene.columnTop);
    fireEvent.click(add);
    expect(document.activeElement).toBe(m.editor().view.dom);
    expect(m.opened).toHaveLength(1);
    expect(m.opened[0]!.quote).toBe('track the budget');
  });
});
