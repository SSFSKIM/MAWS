// What a mounted session transcript offers the transcript keys, found by the pane that holds it (UX wave U3b, landing 2,
// M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, Interfaces §I).
import { afterEach, describe, expect, it } from 'vitest';
import { paneControlsIn, registerPaneControls, type PaneControls } from './pane-controls';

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
