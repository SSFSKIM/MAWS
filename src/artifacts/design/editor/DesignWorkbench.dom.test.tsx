// P3-E1 M3 (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M3; parent Decision Log 20): the workbench over
// a replica, under happy-dom: a frame drag, a rename or an inspector draft beside other writers (another replica's edits,
// the gesture hold, the board held, missing or deleted, the replica turned read-only) writes only what it owns, a board
// frame's keys, a pasted text, the screen chrome in register with the boards, and a link's reveal. Boards mounted, moved,
// resized, listed and undone through the app are e2e/design.spec.ts's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyV1, diffV1, newDoc, onUpdate, stateVector, transact, type Doc } from '../../yjs';
import * as Y from '../../yjs/slides';
import { readSlide } from '../../slides/model';
import { DeckSession } from '../../slides/editor/session';
import { design, heldPeer, type BoardSeed } from '../fixtures/support';
import { boardFrame, boardOrder, MISSING_SOURCE_KEY } from '../model';
import { deleteBoard, setBoardFrame } from '../writers';
import { DesignWorkbench } from './DesignWorkbench';
import { DesignView } from './viewport';

const BOARDS: BoardSeed[] = [
  { id: 'b1', at: { x: 0, y: 0, w: 390, h: 844 }, title: 'Phone' },
  { id: 'b2', at: { x: 500, y: 0, w: 1440, h: 1024 }, title: 'Desktop' },
  { id: 'b3', at: { x: 2100, y: 0, w: 1080, h: 8192 }, title: 'Poster' },
];

afterEach(cleanup);

const ASSET_URL = () => null;
function mount(options: { doc?: Doc; readOnly?: boolean; holdRemote?: (on: boolean) => void } = {}) {
  const doc = options.doc ?? design(BOARDS);
  const session = new DeckSession(doc, 0, { holdRemote: options.holdRemote });
  const view = new DesignView();
  view.setRoom({ w: 1000, h: 800 });
  view.setViewport({ zoom: 1, x: 0, y: 0 });
  const utils = render(<DesignWorkbench session={session} view={view} assetUrl={ASSET_URL} system={null} readOnly={options.readOnly ?? false} />);
  const world = utils.container.querySelector<HTMLElement>('[data-design-world]')!;
  /** The same workbench, read-only now (the replica turned so). */
  const turnReadOnly = () => utils.rerender(<DesignWorkbench session={session} view={view} assetUrl={ASSET_URL} system={null} readOnly />);
  return { doc, session, view, world, turnReadOnly, ...utils };
}
/** Another replica of `doc`, and how its edits reach `doc`. */
function remoteOf(doc: Doc) {
  const remote = newDoc();
  applyV1(remote, diffV1(doc));
  return { remote, toLocal: () => act(() => applyV1(doc, diffV1(remote, stateVector(doc)), 'remote')) };
}
/** A paste event carrying `data` by type, as the pasteboard gives it. */
function paste(target: HTMLElement, data: Record<string, string>) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { types: Object.keys(data), getData: (type: string) => data[type] ?? '' } });
  act(() => void target.dispatchEvent(event));
}

const title = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-board-title="${id}"]`)!;
const press = (el: Element, x: number, y: number, extra: Record<string, unknown> = {}) => fireEvent.pointerDown(el, { button: 0, buttons: 1, clientX: x, clientY: y, pointerId: 1, ...extra });
const drag = (world: HTMLElement, x: number, y: number) => fireEvent.pointerMove(world, { buttons: 1, clientX: x, clientY: y, pointerId: 1 });
const release = (world: HTMLElement, x: number, y: number) => fireEvent.pointerUp(world, { button: 0, clientX: x, clientY: y, pointerId: 1 });
const openMenu = (trigger: HTMLElement) => fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });

describe('board frames', () => {
  it('with a frame selected: arrows nudge it, ⌫ deletes the board, Escape from an element climbs to its board', () => {
    const { container, doc, session, view, world } = mount();
    fireEvent.click(title(container, 'b2'));
    world.focus();
    fireEvent.keyDown(world, { key: 'ArrowRight', shiftKey: true });
    expect(boardFrame(doc, 'b2')!.x).toBe(510);
    fireEvent.keyDown(world, { key: 'Backspace' });
    expect(boardOrder(doc)).toEqual(['b1', 'b3']);
    act(() => {
      session.show('b1');
      session.select(['title']);
    });
    expect(view.snapshot().frame).toBeNull();
    fireEvent.keyDown(world, { key: 'Escape' }); // the element's own Escape: the selection climbs out (C's)
    fireEvent.keyDown(world, { key: 'Escape' }); // nothing selected: the board's frame
    expect(view.snapshot().frame).toBe('b1');
  });
});

// U6a (the UX wave's U6, collisions: ⇧⌘D is View ▸ Review): the world's ⌘D duplicates the board; with Shift down
// the key is left to the menu.
describe('⌘D on a board', () => {
  const pressed = (target: Element, init: Record<string, unknown>) => {
    let kept = false;
    act(() => void (kept = fireEvent.keyDown(target, init)));
    return kept;
  };
  const passes = (target: Element) => {
    const reached = vi.fn();
    document.addEventListener('keydown', reached);
    const kept = ['d', 'D'].map((key) => pressed(target, { key, metaKey: true, shiftKey: true }));
    document.removeEventListener('keydown', reached);
    return { kept, reached: reached.mock.calls.length };
  };

  it('in the world, with a frame selected: ⌘D duplicates it, ⇧⌘D does nothing and passes', () => {
    const { container, doc, world } = mount();
    fireEvent.click(title(container, 'b2'));
    world.focus();
    expect(passes(world)).toEqual({ kept: [true, true], reached: 2 });
    expect(boardOrder(doc)).toHaveLength(3);
    expect(pressed(world, { key: 'd', metaKey: true })).toBe(false);
    expect(boardOrder(doc)).toHaveLength(4);
  });
});

describe('the board list', () => {
  it('renames a board in place', () => {
    const { doc } = mount();
    openMenu(screen.getByRole('button', { name: 'Board Desktop options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: 'Rename board' });
    fireEvent.change(field, { target: { value: 'Landing' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(Y.slideScalars(doc, 'b2').title).toBe('Landing');
  });

  it('(M6 final review) a rename opened before the replica turned read-only, the board held or missing, or writes held, commits nothing by Enter or blur', () => {
    for (const [turn, commit] of [['readOnly', 'blur'], ['held', 'Enter'], ['missing', 'blur'], ['holdWrites', 'Enter']] as const) {
      const { doc, session, turnReadOnly } = mount();
      const { remote, toLocal } = remoteOf(doc);
      openMenu(screen.getByRole('button', { name: 'Board Desktop options' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
      const field = screen.getByRole('textbox', { name: 'Rename board' });
      fireEvent.change(field, { target: { value: 'Landing' } });
      if (turn === 'readOnly') turnReadOnly();
      else if (turn === 'holdWrites') act(() => session.holdWrites(true));
      else {
        transact(remote, () => {
          if (turn === 'held') Y.setSlideKey(remote, 'b2', 'held', { source: '<section id="b2"><blink>x</blink></section>', reasons: ['an unknown tag <blink>'] });
          else Y.setSlideKey(remote, 'b2', MISSING_SOURCE_KEY, true);
        });
        toLocal();
      }
      const now = screen.queryByRole('textbox', { name: 'Rename board' });
      if (now) {
        if (commit === 'Enter') fireEvent.keyDown(now, { key: 'Enter' });
        else fireEvent.blur(now);
      }
      expect(Y.slideScalars(doc, 'b2').title, `${turn}, ${commit}`).toBe('Desktop');
      expect(session.undo.canUndo(), `${turn}, ${commit}: nothing on the undo stack`).toBe(false);
      cleanup();
    }
  });
});

describe('a read-only design', () => {
  it('read-only: a title drag selects but moves nothing; no handles, no Add board', () => {
    const { container, doc, world, view } = mount({ readOnly: true });
    press(title(container, 'b2'), 500, 0);
    drag(world, 600, 0);
    release(world, 600, 0);
    expect(view.snapshot().frame).toBe('b2');
    expect(boardFrame(doc, 'b2')!.x).toBe(500);
    expect(container.querySelector('[data-board-handle]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add board' })).toBeNull();
  });
});

describe('a frame gesture beside other writers (task review fix wave)', () => {
  it('an east resize writes only the width, measured from the board’s current place: a remote move mid-drag stays', () => {
    const { container, doc, world } = mount();
    const { remote, toLocal } = remoteOf(doc);
    fireEvent.click(title(container, 'b1'));
    press(container.querySelector('[data-board-handle="e"]')!, 390, 400);
    drag(world, 400, 400);
    setBoardFrame(remote, 'b1', { x: 50, y: 60 }, 'remote');
    toLocal();
    drag(world, 410, 400);
    release(world, 410, 400);
    expect(boardFrame(doc, 'b1')).toEqual({ x: 50, y: 60, w: 410, h: 844 });
  });

  it('a drag stops writing, and ends, once the replica turns read-only mid-drag', () => {
    const { container, doc, world, turnReadOnly } = mount();
    press(title(container, 'b2'), 0, 0);
    drag(world, 40, 0);
    expect(boardFrame(doc, 'b2')!.x).toBe(540);
    turnReadOnly();
    drag(world, 100, 0);
    release(world, 100, 0);
    expect(boardFrame(doc, 'b2')!.x).toBe(540);
  });

  it('a drag stops writing once its board turns held, goes missing or is deleted, or the session stops taking writes', () => {
    for (const turn of ['held', 'missing', 'deleted', 'holdWrites'] as const) {
      const { container, doc, world, session } = mount();
      const { remote, toLocal } = remoteOf(doc);
      press(title(container, 'b2'), 0, 0);
      drag(world, 40, 0);
      if (turn === 'holdWrites') session.holdWrites(true);
      else {
        transact(remote, () => {
          if (turn === 'held') Y.setSlideKey(remote, 'b2', 'held', { source: '<section id="b2"><blink>x</blink></section>', reasons: ['an unknown tag <blink>'] });
          else if (turn === 'missing') Y.setSlideKey(remote, 'b2', MISSING_SOURCE_KEY, true);
        });
        if (turn === 'deleted') deleteBoard(remote, 'b2', 'remote');
        toLocal();
      }
      drag(world, 100, 0);
      release(world, 100, 0);
      if (turn === 'deleted') expect(boardOrder(doc), turn).not.toContain('b2');
      else expect(boardFrame(doc, 'b2')!.x, turn).toBe(540);
      expect(container.querySelector('[data-deck-notice]')!.textContent, turn).toBe('');
      cleanup();
    }
  });
});

// P4-B2 (docs/doperpowers/plans/2026-10-21-p4-b2-slides-boards.md D17): a board's frame drag holds the replica's remote
// frames from its first move to its drop, as the overlay's gestures do, and its drop writes again the frame keys it
// owns that a held write moved; nothing on a board the flush held, emptied of its file or deleted. The agent is the
// fixtures' `heldPeer` (its writes buffered while held, applied merged at the release).
describe('a frame drag under the gesture hold (P4-B2 D17)', () => {
  const OWNER = 0x100;
  const HIGHER = 0x7fff0000;
  const LOWER = 0x10;

  it('holds the agent’s writes from the first move to the drop; the owner’s position wins whatever the clientIDs, the agent’s size stands', () => {
    for (const clientId of [HIGHER, LOWER]) {
      const doc = design(BOARDS, OWNER);
      const peer = heldPeer(doc, clientId);
      const { container, world } = mount({ doc, holdRemote: peer.holdRemote });
      press(title(container, 'b2'), 0, 0);
      expect(peer.holds, 'a press is no drag yet').toEqual([]);
      drag(world, 40, 0);
      expect(peer.holds).toEqual([true]);
      peer.write((agent) => setBoardFrame(agent, 'b2', { x: 900, w: 1280 }));
      expect(peer.buffered()).toBe(1);
      drag(world, 80, 0);
      expect(boardFrame(doc, 'b2')).toEqual({ x: 580, y: 0, w: 1440, h: 1024 });
      release(world, 80, 0);
      expect(peer.holds, `agent ${clientId}`).toEqual([true, false]);
      expect(boardFrame(doc, 'b2'), `agent ${clientId}`).toEqual({ x: 580, y: 0, w: 1280, h: 1024 });
      applyV1(peer.agent, diffV1(doc, stateVector(peer.agent)));
      expect(boardFrame(peer.agent, 'b2'), `the agent’s replica, agent ${clientId}`).toEqual({ x: 580, y: 0, w: 1280, h: 1024 });
      cleanup();
    }
  });

  it('writes nothing on a board the flush held, emptied of its file or deleted', () => {
    for (const turn of ['held', 'missing', 'deleted'] as const) {
      const doc = design(BOARDS, OWNER);
      const peer = heldPeer(doc, HIGHER);
      const { container, world, session } = mount({ doc, holdRemote: peer.holdRemote });
      press(title(container, 'b2'), 0, 0);
      drag(world, 40, 0);
      peer.write((agent) => setBoardFrame(agent, 'b2', { x: 900 }));
      peer.write((agent) => {
        if (turn === 'held') Y.setSlideKey(agent, 'b2', 'held', { source: '<section id="b2"><blink>x</blink></section>', reasons: ['an unknown tag <blink>'] });
        else if (turn === 'missing') Y.setSlideKey(agent, 'b2', MISSING_SOURCE_KEY, true);
        else deleteBoard(agent, 'b2');
      });
      drag(world, 80, 0);
      let own = 0;
      const off = onUpdate(doc, (_update, origin) => {
        if (origin === session.origin) own += 1;
      });
      release(world, 80, 0);
      off();
      expect(own, turn).toBe(0);
      expect(peer.holds, turn).toEqual([true, false]);
      if (turn === 'deleted') expect(boardOrder(doc), turn).not.toContain('b2');
      else expect(boardFrame(doc, 'b2')!.x, turn).toBe(900);
      cleanup();
    }
  });

  it('a frame drag the world unmounts in ends: the hold released, the drag over', () => {
    const doc = design(BOARDS, OWNER);
    const peer = heldPeer(doc, HIGHER);
    const { container, world, session, unmount } = mount({ doc, holdRemote: peer.holdRemote });
    press(title(container, 'b2'), 0, 0);
    drag(world, 40, 0);
    expect(session.snapshot().dragging).toBe(true);
    unmount();
    expect(peer.holds).toEqual([true, false]);
    expect(session.snapshot().dragging).toBe(false);
  });
});

describe('plain text pasted on a board (task review fix wave)', () => {
  it('lands on a phone board readable: at the board’s screen type, fitted and centred, its text whole, selected', () => {
    const { doc, world, session } = mount();
    world.focus();
    paste(world, { 'text/plain': 'Launch week\nShip it' });
    const added = readSlide(doc, 'b1').children.find((c) => c.tag === 'p' && c.id !== 'body')!;
    expect(added.style['font-size']).toBeUndefined();
    expect([added.style.width, added.style.left]).toEqual(['312px', '39px']);
    expect(added.text).toEqual([{ type: 'p', inline: [{ text: 'Launch week', marks: {} }, { br: true }, { text: 'Ship it', marks: {} }] }]);
    expect(session.snapshot().selection).toEqual([added.id]);
  });

  it('leaves MAWS’s own and HTML slide markup to C’s paste, as authored', () => {
    const { doc, world } = mount();
    world.focus();
    paste(world, { 'text/html': '<section id="clip"><p id="note" style="position:absolute; left:10px; top:10px; width:100px; font-size:20px">Hi</p></section>', 'text/plain': 'Hi' });
    const note = readSlide(doc, 'b1').children.find((c) => c.tag === 'p' && c.id !== 'body')!;
    expect([note.style.width, note.style['font-size']]).toEqual(['100px', '20px']);
  });

  it('pastes nothing on a read-only replica', () => {
    const { doc, world } = mount({ readOnly: true });
    world.focus();
    paste(world, { 'text/plain': 'Nope' });
    expect(readSlide(doc, 'b1').children.map((c) => c.id)).toEqual(['title', 'body']);
  });
});

describe('a gesture outside the world (post-fix gate: a pan crossing into the board list)', () => {
  // The world takes pointer capture, but a drag must not depend on it holding: the mini's pan stopped once the pointer
  // crossed the world's edge into the board list. Moves and the release are followed wherever the pointer goes.
  it('a pan keeps following the pointer past the world’s edge, and its release there ends it', () => {
    const { container, view, world } = mount();
    const ground = container.querySelector('[data-design-ground]')!;
    const rail = screen.getByRole('navigation', { name: 'Boards' });
    press(ground, 60, 300);
    drag(world, 20, 270);
    fireEvent.pointerMove(rail, { buttons: 1, clientX: -20, clientY: 240, pointerId: 1 });
    expect(view.snapshot().viewport).toEqual({ zoom: 1, x: -80, y: -60 });
    fireEvent.pointerUp(rail, { button: 0, clientX: -20, clientY: 240, pointerId: 1 });
    fireEvent.pointerMove(document.body, { buttons: 0, clientX: 500, clientY: 500, pointerId: 1 });
    expect(view.snapshot().viewport).toEqual({ zoom: 1, x: -80, y: -60 }); // ended at the release: no more pan
    expect(world.hasAttribute('data-panning')).toBe(false);
  });
});

/**
 * An element's box on the world's screen, from the inline geometry happy-dom keeps: its own left, top, width and height
 * plus every translation between it and the world (a scaled ancestor makes it unreadable: NaN).
 */
function screenBox(el: HTMLElement): { left: number; top: number; width: number; height: number } {
  let [x, y] = [Number.parseFloat(el.style.left) || 0, Number.parseFloat(el.style.top) || 0];
  for (let a = el.parentElement; a && !a.hasAttribute('data-design-world'); a = a.parentElement) {
    const t = a.style.transform;
    if (!t) continue;
    const m = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(t);
    if (!m) return { left: NaN, top: NaN, width: NaN, height: NaN };
    x += Number(m[1]);
    y += Number(m[2]);
  }
  return { left: x, top: y, width: Number.parseFloat(el.style.width), height: Number.parseFloat(el.style.height) };
}

describe('the screen chrome in register with the boards (M6: the pan a transform, titles out of the boards’ layer)', () => {
  it('through a pan and a zoom: the layer’s transform, and every title, the frame, its handles and the active overlay over their board', () => {
    const { container, view } = mount();
    fireEvent.click(title(container, 'b2'));
    for (const v of [
      { zoom: 0.5, x: -40, y: 30 },
      { zoom: 0.5, x: 120, y: -60 }, // a pan alone
      { zoom: 0.25, x: 120, y: -60 }, // a zoom alone
    ]) {
      act(() => view.setViewport(v));
      expect(container.querySelector<HTMLElement>('[data-design-layer]')!.style.transform).toBe(`translate(${v.x}px, ${v.y}px) scale(${v.zoom})`);
      const at = (b: (typeof BOARDS)[number]) => ({ left: v.x + b.at.x * v.zoom, top: v.y + b.at.y * v.zoom, width: b.at.w * v.zoom });
      for (const b of BOARDS) {
        const t = screenBox(title(container, b.id));
        expect({ left: t.left, top: t.top, width: t.width }, b.id).toEqual(at(b));
      }
      const desktop = { ...at(BOARDS[1]!), height: BOARDS[1]!.at.h * v.zoom };
      expect(screenBox(container.querySelector<HTMLElement>('[data-active-board="b2"]')!)).toEqual(desktop);
      expect(screenBox(container.querySelector<HTMLElement>('[data-frame-outline="b2"]')!)).toEqual(desktop);
      expect(screenBox(container.querySelector<HTMLElement>('[data-board-handle="e"]')!.parentElement!)).toEqual(desktop);
    }
  });
});

describe('the board inspector beside other writers (design-workbench fix wave)', () => {
  it('(scalpel-2#1) a frame or name draft pending when the replica turns read-only, the board held or missing, or writes held, commits nothing on blur', () => {
    for (const [turn, field] of [['readOnly', 'Board width'], ['held', 'Board name'], ['missing', 'Board width'], ['holdWrites', 'Board name']] as const) {
      const { container, doc, session, turnReadOnly } = mount();
      const { remote, toLocal } = remoteOf(doc);
      fireEvent.click(title(container, 'b1'));
      fireEvent.change(screen.getByRole('textbox', { name: field }), { target: { value: field === 'Board width' ? '834' : 'Phone, tall' } });
      if (turn === 'readOnly') turnReadOnly();
      else if (turn === 'holdWrites') act(() => session.holdWrites(true));
      else {
        transact(remote, () => {
          if (turn === 'held') Y.setSlideKey(remote, 'b1', 'held', { source: '<section id="b1"><blink>x</blink></section>', reasons: ['an unknown tag <blink>'] });
          else Y.setSlideKey(remote, 'b1', MISSING_SOURCE_KEY, true);
        });
        toLocal();
      }
      fireEvent.blur(screen.getByRole('textbox', { name: field })); // as disabling the focused field fires it
      expect(boardFrame(doc, 'b1')!.w, `${turn}, ${field}`).toBe(390);
      expect(Y.slideScalars(doc, 'b1').title, `${turn}, ${field}`).toBe('Phone');
      expect(session.undo.canUndo(), `${turn}, ${field}: nothing on the undo stack`).toBe(false);
      // the refused draft is dropped, not kept for a later blur to commit: the field shows the board's value again
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: field }).value, `${turn}, ${field}: the field`).toBe(field === 'Board width' ? '390' : 'Phone');
      cleanup();
    }
  });
});

// P4-B4 (the link grammar; "Opening at a place"): a link's `#slide=` names a design's board: it is selected and brought
// into view, as a shown thread's board is; a board the design does not have changes nothing; each reveal is taken once
describe('a board a link names', () => {
  it('is selected and brought into view; one the design does not have changes nothing', () => {
    const { session, view, rerender } = mount();
    const revealed = vi.fn();
    const at = (slide: string, serial: number) => rerender(<DesignWorkbench session={session} view={view} assetUrl={ASSET_URL} system={null} readOnly={false} reveal={{ serial, location: { slide } }} onRevealed={revealed} />);
    act(() => at('b3', 1)); // the poster, out of the 1000 × 800 room at zoom 1
    expect(session.snapshot().currentSlide).toBe('b3');
    expect(view.snapshot().frame).toBe('b3');
    const { zoom, x } = view.snapshot().viewport!;
    expect(x + 2100 * zoom).toBeLessThan(1000); // its left edge now inside the room
    act(() => at('gone', 2));
    expect(session.snapshot().currentSlide).toBe('b3');
    expect(view.snapshot().frame).toBe('b3');
    expect(revealed.mock.calls).toEqual([[1], [2]]);
  });
});
