// What a mounted session transcript offers the transcript keys, found by the pane that holds it (UX wave U3b, landing 2,
// M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, Interfaces §I).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANE_KEYS, paneControlsIn, registerPaneControls, type PaneControls } from './pane-controls';

const controlsAt = (root: HTMLElement): PaneControls => ({ root, prompt: () => {}, find: null });
const element = (parent: HTMLElement = document.body) => parent.appendChild(document.createElement('div'));

describe('pane controls', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('are found by the pane that holds their transcript, and by no other', () => {
    const [left, right] = [element(), element()];
    const root = element(element(left));
    const controls = controlsAt(root);
    const off = registerPaneControls(controls);
    expect(paneControlsIn(left)).toBe(controls);
    expect(paneControlsIn(right)).toBeNull();
    off();
    expect(paneControlsIn(left)).toBeNull();
  });

  it('a transcript no longer in the document is found nowhere', () => {
    const pane = element();
    const root = element(pane);
    const off = registerPaneControls(controlsAt(root));
    root.remove();
    expect(paneControlsIn(pane)).toBeNull();
    off();
  });

  it('a disposer removes only what it registered', () => {
    const pane = element();
    const root = element(pane);
    const first = controlsAt(root);
    const second = controlsAt(root);
    const offFirst = registerPaneControls(first);
    const offSecond = registerPaneControls(second);
    offFirst();
    expect(paneControlsIn(pane)).toBe(second);
    offSecond();
  });
});

// Decision 24: a jump pressed with focus in a field leaves the focus where it is; pressed in the transcript or on nothing,
// the row takes it. A field inside the transcript's root (the find bar's field, an inline editor) is a field all the same
// (the landing 2 panel, scalpel-1#1).
describe('where a prompt jump says the keyboard was', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function scene() {
    const pane = element();
    const root = element(pane);
    const controls: PaneControls = { root, prompt: vi.fn(), find: null };
    return { pane, root, controls, from: () => (PANE_KEYS['transcript.previousPrompt'](controls), vi.mocked(controls.prompt).mock.calls.at(-1)?.[1]) };
  }
  const focusable = (parent: HTMLElement, html: string) => {
    parent.insertAdjacentHTML('beforeend', html);
    const el = parent.lastElementChild as HTMLElement;
    el.focus();
    expect(document.activeElement).toBe(el);
    return el;
  };

  it('is the transcript for a row or a control in it, and for nothing focused', () => {
    const { root, from } = scene();
    expect(from()).toBe('transcript');
    focusable(root, '<div tabindex="-1" data-row="">a row</div>');
    expect(from()).toBe('transcript');
    focusable(root, '<button>Copy</button>');
    expect(from()).toBe('transcript');
  });

  it('is elsewhere for a field inside the transcript: the find field, a textarea, editable content', () => {
    const { root, from } = scene();
    focusable(root, '<input aria-label="Find in session" />');
    expect(from()).toBe('elsewhere');
    focusable(root, '<input type="search" />');
    expect(from()).toBe('elsewhere');
    focusable(root, '<textarea></textarea>');
    expect(from()).toBe('elsewhere');
    focusable(root, '<div contenteditable="true" tabindex="0">an inline editor</div>');
    expect(from()).toBe('elsewhere');
    const editor = element(root);
    editor.setAttribute('contenteditable', '');
    focusable(editor, '<p tabindex="-1">inside it</p>');
    expect(from()).toBe('elsewhere');
  });

  it('is elsewhere for the pane’s composer, outside the transcript', () => {
    const { pane, from } = scene();
    focusable(pane, '<textarea aria-label="composer"></textarea>');
    expect(from()).toBe('elsewhere');
  });
});
