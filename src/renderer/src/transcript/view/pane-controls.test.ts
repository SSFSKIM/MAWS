// What a transcript key does with the focus where it is (../keys.test.ts has the pane it acts on) (UX wave U3b, landing 2,
// M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, Interfaces §I).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANE_KEYS, type PaneControls } from './pane-controls';

const element = (parent: HTMLElement = document.body) => parent.appendChild(document.createElement('div'));

// Decision 24: a jump pressed with focus in a field leaves the focus where it is; pressed in the transcript or on nothing,
// the row takes it. A field inside the transcript's root (the find bar's field, an inline editor) is a field all the same
// (the landing 2 panel, scalpel-1#1).
describe('where a prompt jump says the keyboard was', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function scene() {
    const root = element(element());
    const controls: PaneControls = { root, prompt: vi.fn(), find: null };
    return { root, from: () => (PANE_KEYS['transcript.previousPrompt'](controls), vi.mocked(controls.prompt).mock.calls.at(-1)?.[1]) };
  }
  const focusable = (parent: HTMLElement, html: string) => {
    parent.insertAdjacentHTML('beforeend', html);
    const el = parent.lastElementChild as HTMLElement;
    el.focus();
    expect(document.activeElement).toBe(el);
    return el;
  };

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
});
