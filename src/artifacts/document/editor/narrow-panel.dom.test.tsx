// P3-F1 (fix 1, docs/doperpowers/ledgers/2026-10-17-P3-F1.md): the document shell in a narrow artifact panel. The rail
// (Comments, History) sits beside the page from a 720 px body up, capped there by the stylesheet, and below that is a
// drawer over the page's right side, closed by Escape unless a reply is being written in it. happy-dom lays nothing out,
// so the geometry the rule reads is given here (a body width, the page frame's top) and the observers the shell follows
// are driven by hand.
import type { Editor } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentSelection } from './comments/plugins';
import { DocumentEditor } from './DocumentEditor';
import type { DocumentHandle } from './host-types';
import { memoryEditorHost, openMemoryHandle, whenSynced } from './memory-host';
import { MemoryHistory } from './history/memory-history';
import { TAB, World, doc, para, until } from './test-world';

const owner = memoryEditorHost({ actor: { kind: 'human' }, name: 'Owner', color: '--author-2' });

// Every ResizeObserver the shell makes, so a test can report a resize as the browser would.
const observers = new Set<{ callback: ResizeObserverCallback; self: ResizeObserver }>();
class FakeResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    observers.add({ callback, self: this as unknown as ResizeObserver });
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    for (const entry of observers) if (entry.self === (this as unknown as ResizeObserver)) observers.delete(entry);
  }
}
const resized = () =>
  act(() => {
    for (const { callback, self } of [...observers]) callback([], self);
  });

// The laid-out geometry: the body is `width` wide at y 40, the toolbar row 37 px.
let width = 1200;
function rect(this: Element): DOMRect {
  if (this.classList.contains('doc-editor-body')) return new DOMRect(0, 40, width, 760);
  if (this.classList.contains('doc-page-frame')) return new DOMRect(0, 77, width, 723);
  if (this.matches('[role="toolbar"][aria-label="Formatting"]')) return new DOMRect(0, 40, width, 37);
  return new DOMRect(0, 0, 0, 0);
}

let world: World | null = null;
let history: MemoryHistory | null = null;
let handles: DocumentHandle[] = [];
beforeEach(() => {
  width = 1200;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rect);
});
afterEach(() => {
  cleanup();
  for (const handle of handles) handle.close();
  handles = [];
  history?.destroy();
  history = null;
  world?.destroy();
  world = null;
  observers.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

let editor: Editor | null = null;
async function mount({ withHistory = false }: { withHistory?: boolean } = {}): Promise<HTMLElement> {
  world = new World(doc(para('p1', 'The owner reviews the launch plan today.')));
  const handle = openMemoryHandle(world.host, { log: () => {} });
  handles.push(handle);
  await whenSynced(handle);
  editor = null;
  history = withHistory ? new MemoryHistory(world.host) : null;
  const { container } = render(<DocumentEditor artifactId="doc1" handle={handle} host={owner} {...(history && { history })} onEditor={(e) => (editor = e)} />);
  await until(() => editor !== null && editor.getText().length > 0, 'the editor to bind');
  // a thread on "launch plan", so the rail has a reply field
  act(() => {
    editor!.commands.setTextSelection({ from: 23, to: 34 });
    commentSelection(editor!, handle.doc, { threadId: 'th1', tabId: TAB, by: { kind: 'human' }, at: 1 });
  });
  return container;
}

const toolbar = () => screen.getByRole('toolbar', { name: 'Formatting' });
const press = (name: string | RegExp) => act(() => fireEvent.click(within(toolbar()).getByRole('button', { name })));
const body = (container: HTMLElement) => container.querySelector<HTMLElement>('.doc-editor-body')!;
const layout = (container: HTMLElement) => body(container).getAttribute('data-rail-layout');
const resizeTo = (next: number) => {
  width = next;
  resized();
};

describe('the rail in the body’s width', () => {
  it('sits beside the page from 720 px up and is a drawer below; with no rail open there is no rail layout', async () => {
    const container = await mount();
    expect(layout(container)).toBeNull();
    press(/^Comments/);
    expect(screen.getByRole('complementary', { name: 'Comments' })).toBeTruthy();
    expect(layout(container)).toBe('beside');
    resizeTo(720);
    expect(layout(container)).toBe('beside');
    resizeTo(719);
    expect(layout(container)).toBe('drawer');
    resizeTo(600);
    expect(layout(container)).toBe('drawer');
    resizeTo(1400);
    expect(layout(container)).toBe('beside');
    press(/^Comments/);
    expect(screen.queryByRole('complementary', { name: 'Comments' })).toBeNull();
    expect(layout(container)).toBeNull();
  });

  it('as a drawer closes on Escape inside it and gives the keyboard back to the page; beside the page Escape leaves it', async () => {
    width = 600;
    const container = await mount();
    press(/^Comments/);
    const rail = screen.getByRole('complementary', { name: 'Comments' });
    act(() => fireEvent.keyDown(within(rail).getByRole('button', { name: 'Close comments' }), { key: 'Escape' }));
    expect(screen.queryByRole('complementary', { name: 'Comments' })).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('[data-editor="live"]'));

    resizeTo(1200);
    press(/^Comments/);
    expect(layout(container)).toBe('beside');
    act(() => fireEvent.keyDown(within(screen.getByRole('complementary', { name: 'Comments' })).getByRole('button', { name: 'Close comments' }), { key: 'Escape' }));
    expect(screen.getByRole('complementary', { name: 'Comments' })).toBeTruthy();
  });

  it('as a drawer leaves an Escape in a reply being written to the reply (the draft is not lost); an empty reply’s closes it', async () => {
    width = 600;
    await mount();
    press(/^Comments/);
    // the reply field is the active card's (the word cut, G385): choosing the card activates it, the drawer staying open
    act(() => fireEvent.click(screen.getByRole('complementary', { name: 'Comments' }).querySelector<HTMLElement>('[data-thread="th1"]')!));
    await until(() => within(screen.getByRole('complementary', { name: 'Comments' })).queryByRole('textbox', { name: 'Reply' }) !== null, 'the active card’s reply field');
    const field = () => within(screen.getByRole('complementary', { name: 'Comments' })).getByRole('textbox', { name: 'Reply' });
    act(() => fireEvent.change(field(), { target: { value: 'Not yet sent' } }));
    act(() => fireEvent.keyDown(field(), { key: 'Escape' }));
    expect((field() as HTMLTextAreaElement).value).toBe('Not yet sent');
    act(() => fireEvent.change(field(), { target: { value: '' } }));
    act(() => fireEvent.keyDown(field(), { key: 'Escape' }));
    expect(screen.queryByRole('complementary', { name: 'Comments' })).toBeNull();
  });

  // F's L241: closing History ends its preview, so the page Escape gives the keyboard back to is the live one, once the
  // preview has gone (the preview's page, focused first, went with it and the focus with it)
  it('as a drawer closes History on Escape while a version is previewed and gives the keyboard back to the live page', async () => {
    // happy-dom renders nothing: a page under `hidden` (the live one while a version is previewed) reads as visible and
    // takes the focus, neither of which a browser's does; this case holds happy-dom to the browser's rule
    const unrendered = (element: Element) => element.closest('[hidden]') !== null;
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(Element.prototype, 'checkVisibility').mockImplementation(function (this: Element) {
      return !unrendered(this);
    });
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      if (!unrendered(this)) focus.call(this, options);
    });
    width = 600;
    const container = await mount({ withHistory: true });
    history!.version('named', undefined, { label: 'Before' });
    press('Version history');
    const rail = () => screen.queryByRole('complementary', { name: 'Version history' });
    await until(() => rail() !== null && within(rail()!).queryAllByRole('button', { name: /^Version Before/ }).length > 0, 'the version list');
    expect(layout(container)).toBe('drawer');
    act(() => fireEvent.click(within(rail()!).getByRole('button', { name: /^Version Before/ })));
    await until(() => container.querySelector('[data-editor="preview"]') !== null && screen.queryByText('Loading the version…') === null, 'the preview');
    act(() => fireEvent.keyDown(within(rail()!).getByRole('checkbox', { name: 'Named only' }), { key: 'Escape' }));
    expect(rail()).toBeNull();
    const live = container.querySelector('[data-editor="live"]');
    await until(() => container.querySelector('[data-editor="preview"]') === null && document.activeElement === live, 'the live page focused once the preview went');
  });
});
