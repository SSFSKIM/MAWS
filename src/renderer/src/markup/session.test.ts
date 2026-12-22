// P3-G (§D4.1 to §D4.4): a mark-up session over the selected panel tab's surface: the still taken before anything is
// drawn, a refused capture's toast, the endings (Escape, the surface going, a tab switch, the panel collapsing), and Add
// to chat's delivery to the shown session's composer (its focus target when mounted and able to take it, else the
// composer store's queue; a busy composer keeps the session open with a toast).
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { consentMessage, personsGrants } from '@shared/engine/arrival';
import { NAME_LEFT_OUT, quotesGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import type { CapturedImage } from '@shared/markup/image';
import { registerFocusTarget, resetComposerStore, useComposerStore, type FocusTarget } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { mainShowing } from '../test-support/panel';
import { resetShellStores } from '../test-support/shell-stores';
import type { Mark } from './drawing';
import { addMarkupToChat, endMarkup, MARKUP_COPY, resetMarkup, startMarkup, useMarkup } from './session';
import { registerMarkupSurface, resetMarkupSurfaces, type MarkupSurface } from './surface';
import { showing } from '../test-support/spaces';

const A = 'app-a' as AppSessionId;
const TAB = 'browser:1';
const scope = { surface: 'panel', tabId: TAB } as const;
const still: CapturedImage = { mediaType: 'image/png', data: 'c3RpbGw=', width: 1600, height: 1000 };

function surface(answer: CapturedImage | null = still): MarkupSurface & { begin: Mock<() => Promise<CapturedImage | null>>; end: Mock<() => void> } {
  const element = document.body.appendChild(document.createElement('div'));
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 300, top: 120, width: 800, height: 500, x: 300, y: 120, right: 1100, bottom: 620, toJSON: () => ({}) } as DOMRect);
  return { element: () => element, label: () => '"Page A" — http://127.0.0.1/a.html', begin: vi.fn(async () => answer), end: vi.fn<() => void>() };
}

function showSessionWithTab(): void {
  useLayout.setState({ ...showing(mainShowing(A)), panelBySession: new Map([[A, { tabs: [{ id: TAB, toolId: 'browser', pinned: false }, { id: 'artifacts', toolId: 'artifacts', pinned: false }], activeTabId: TAB }]]) });
}

const toasts = () => useNotices.getState().notices.filter((n) => n.kind === 'toast').map((n) => n.text);

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  resetMarkup();
  resetMarkupSurfaces();
  useNotices.setState({ notices: [] });
  showSessionWithTab();
});
afterEach(() => {
  resetMarkup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('startMarkup', () => {
  it('takes the still of the selected panel tab’s surface and opens the session at the surface’s size', async () => {
    const s = surface();
    registerMarkupSurface(scope, s);
    await startMarkup();
    expect(s.begin).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toMatchObject({ scope, still, label: '"Page A" — http://127.0.0.1/a.html', size: { width: 800, height: 500 } });
    await startMarkup(); // one session at a time
    expect(s.begin).toHaveBeenCalledTimes(1);
  });

  it('marks up either visible slot while another tool is active, and ends only when its surface hides', async () => {
    const terminal = { id: 'terminal:1', toolId: 'terminal', pinned: false };
    const tabs = [...useLayout.getState().effectivePanelTabs(A), terminal];
    useLayout.getState().setPanelTabs(A, { tabs, activeTabId: terminal.id });
    useLayout.getState().moveSurfaceTab(A, terminal.id, 'lower'); // the browser above, the terminal below
    const s = surface();
    registerMarkupSurface(scope, s);

    await startMarkup(scope);
    expect(useMarkup.getState().session).toMatchObject({ scope, still });
    expect(s.end).not.toHaveBeenCalled();
    useLayout.getState().setPanelTabs(A, { tabs, activeTabId: terminal.id });
    expect(useMarkup.getState().session).not.toBeNull();
    useLayout.getState().moveSurfaceTab(A, terminal.id, 'upper'); // the terminal alone in view
    expect(useMarkup.getState().session).toBeNull();
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  // Session tabs (Binding 1): a tool works in either place
  it('marks up a tool that stands in the main area, with the sidebar closed too, and ends when another tab comes in front of it', async () => {
    useLayout.getState().moveTo(TAB, { place: 'main' });
    useLayout.getState().setPanel({ collapsed: true });
    const s = surface();
    registerMarkupSurface(scope, s);
    await startMarkup();
    expect(useMarkup.getState().session).toMatchObject({ scope, still });
    useLayout.getState().activateTab(`session:${A}`);
    expect(useMarkup.getState().session).toBeNull();
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  it('shows the toast and enters nothing when the capture answers null', async () => {
    const s = surface(null);
    registerMarkupSurface(scope, s);
    await startMarkup();
    expect(useMarkup.getState().session).toBeNull();
    expect(toasts()).toEqual([MARKUP_COPY.captureFailed]);
    expect(MARKUP_COPY.captureFailed).toBe('Couldn’t capture this page');
  });

  it('does nothing with no surface, no shown session or a collapsed panel', async () => {
    await startMarkup();
    expect(useMarkup.getState().session).toBeNull();
    const s = surface();
    registerMarkupSurface(scope, s);
    useLayout.getState().setPanel({ collapsed: true });
    await startMarkup();
    useLayout.getState().setPanel({ collapsed: false });
    useLayout.setState({ ...showing(mainShowing()) });
    await startMarkup(scope);
    expect(s.begin).not.toHaveBeenCalled();
  });

  it('lets the frozen surface go when the surface went away while its still was being taken', async () => {
    let answer: (image: CapturedImage) => void = () => {};
    const s = surface();
    s.begin.mockImplementation(() => new Promise<CapturedImage>((resolve) => (answer = resolve)));
    const off = registerMarkupSurface(scope, s);
    const started = startMarkup();
    off();
    answer(still);
    await started;
    expect(useMarkup.getState().session).toBeNull();
    expect(s.end).toHaveBeenCalledTimes(1);
  });
});

// UX wave U7b (M6, decision 6; the branch review): a page hides the side column, and a viewer that is not visible
// registers no surface, so Mark up leaves the page first and resolves the surface once the column is drawn again.
describe('startMarkup with a page open', () => {
  it('leaves the page, then marks up the surface the viewer registers once the side column is drawn again', async () => {
    const s = surface();
    useLayout.getState().openDestination({ kind: 'projects' });
    const off = useLayout.subscribe((state, previous) => {
      if (previous.destination !== null && state.destination === null) requestAnimationFrame(() => registerMarkupSurface(scope, s));
    });
    await startMarkup();
    off();
    expect(useLayout.getState().destination).toBeNull();
    expect(s.begin).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toMatchObject({ scope, still, size: { width: 800, height: 500 } });
  });

  it('with no surface once the page is left, the page stays closed and nothing starts', async () => {
    useLayout.getState().openDestination({ kind: 'projects' });
    await startMarkup();
    expect(useLayout.getState().destination).toBeNull();
    expect(useMarkup.getState().session).toBeNull();
    expect(toasts()).toEqual([]);
  });
});

describe('the session’s endings', () => {
  async function started() {
    const s = surface();
    const off = registerMarkupSurface(scope, s);
    await startMarkup();
    expect(useMarkup.getState().session).not.toBeNull();
    return { s, off };
  }

  it('Escape (endMarkup) unfreezes the surface once and attaches nothing', async () => {
    const { s } = await started();
    endMarkup();
    endMarkup();
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toBeNull();
    expect(useComposerStore.getState().prefills.size).toBe(0);
    expect(useComposerStore.getState().attachmentQueue.size).toBe(0);
  });

  it('ends when the surface unregisters (it unmounted)', async () => {
    const { s, off } = await started();
    off();
    expect(useMarkup.getState().session).toBeNull();
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  it('ends on a panel tab switch and on the panel collapsing', async () => {
    const first = await started();
    useLayout.setState((st) => ({ panelBySession: new Map(st.panelBySession).set(A, { ...st.panelBySession.get(A)!, activeTabId: 'artifacts' }) }));
    expect(useMarkup.getState().session).toBeNull();
    expect(first.s.end).toHaveBeenCalledTimes(1);
    first.off();
    showSessionWithTab();
    const second = await started();
    useLayout.getState().setPanel({ collapsed: true });
    expect(useMarkup.getState().session).toBeNull();
    expect(second.s.end).toHaveBeenCalledTimes(1);
  });
});

describe('addMarkupToChat', () => {
  const marks: Mark[] = [{ tool: 'box', ink: 'red', from: { x: 1, y: 1 }, to: { x: 9, y: 9 } }];
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

  const queued = () => (useComposerStore.getState().attachmentQueue.get(A) ?? []).map(({ files, text }) => ({ files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })), text }));
  const LABEL = 'Mark-up of "Page A" — http://127.0.0.1/a.html ';

  it('composites at the session’s size, attaches mark-up.png to the mounted composer, puts the label in the draft and focuses it', async () => {
    const s = surface();
    registerMarkupSurface(scope, s);
    const calls: string[] = [];
    const files: File[] = [];
    registerFocusTarget(A, {
      focusEditor: () => calls.push('focus'),
      focusFrame: () => {},
      insertText: (text, options) => calls.push(`insert ${text}${options?.separated ? ' (separated)' : ''}`),
      attachFiles: async (attached) => {
        files.push(...attached);
        calls.push('attach');
        return true;
      },
    } as FocusTarget);
    await startMarkup();
    const render = vi.fn(async () => png);
    await addMarkupToChat(marks, render);
    expect(render).toHaveBeenCalledWith(still, marks, 800);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'mark-up.png', type: 'image/png', size: 4 });
    expect(calls).toEqual([`attach`, `insert ${LABEL} (separated)`, 'focus']);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toBeNull();
    expect(useComposerStore.getState().prefills.size).toBe(0);
  });

  // board ticket 739: a page's title and address, which a site writes, enter the draft as one line
  it('puts a label that holds line breaks in the draft as one line', async () => {
    registerMarkupSurface(scope, { ...surface(), label: () => 'Page <br>A\n<p>x</p>\r\nhttp://127.0.0.1/a.html' });
    await startMarkup();
    await addMarkupToChat(marks, vi.fn(async () => png));
    expect(queued().map((q) => q.text)).toEqual(['Mark-up of Page <br>A\ufffd<p>x</p>\ufffd\ufffdhttp://127.0.0.1/a.html ']);
  });

  it('queues it for the session when no composer is mounted (the card closed to its pill), never as a prefill that would replace the draft', async () => {
    const s = surface();
    registerMarkupSurface(scope, s);
    await startMarkup();
    await addMarkupToChat(marks, async () => png);
    expect(queued()).toEqual([{ files: [{ name: 'mark-up.png', type: 'image/png', size: 4 }], text: LABEL }]);
    expect(useComposerStore.getState().prefills.size).toBe(0);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toBeNull();
  });

  it('a busy composer refuses: the session and its surface stay, nothing is queued, and the toast says to try again', async () => {
    const s = surface();
    registerMarkupSurface(scope, s);
    const insertText = vi.fn();
    registerFocusTarget(A, { focusEditor: vi.fn(), focusFrame: vi.fn(), insertText, attachFiles: async () => false });
    await startMarkup();
    const session = useMarkup.getState().session;
    await addMarkupToChat(marks, async () => png);
    expect(useMarkup.getState().session).toBe(session);
    expect(s.end).not.toHaveBeenCalled();
    expect(insertText).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
    expect(toasts()).toEqual([MARKUP_COPY.composerBusy]);
    expect(MARKUP_COPY.composerBusy).toBe('The composer is busy — try again in a moment');
  });

  it('a composer gone while it attached (it refused as it unmounted) leaves the picture in the queue, and the session ends', async () => {
    const s = surface();
    registerMarkupSurface(scope, s);
    let off = () => {};
    off = registerFocusTarget(A, {
      focusEditor: vi.fn(),
      focusFrame: vi.fn(),
      insertText: vi.fn(),
      attachFiles: async () => {
        off();
        return false;
      },
    });
    await startMarkup();
    await addMarkupToChat(marks, async () => png);
    expect(queued()).toEqual([{ files: [{ name: 'mark-up.png', type: 'image/png', size: 4 }], text: LABEL }]);
    expect(toasts()).toEqual([]);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(useMarkup.getState().session).toBeNull();
  });

  // §D4.2: Escape discards everything, also while the composer is still taking the picture. The pending attach is told
  // to stop (its signal aborts, and a composer then answers false), and nothing late lands: no label, no focus, no
  // queued item, no busy toast, whether the composer is still there or went meanwhile.
  it.each([
    ['still mounted', false],
    ['gone meanwhile', true],
  ])('Escape while the composer is attaching cancels it: nothing attached, inserted, focused, queued or toasted (composer %s)', async (_, goes) => {
    const s = surface();
    registerMarkupSurface(scope, s);
    let signal: AbortSignal | undefined;
    let answer: (taken: boolean) => void = () => {};
    const focusEditor = vi.fn();
    const insertText = vi.fn();
    const off = registerFocusTarget(A, {
      focusEditor,
      focusFrame: vi.fn(),
      insertText,
      attachFiles: (_files, options) => {
        signal = options?.signal;
        return new Promise<boolean>((resolve) => (answer = resolve));
      },
    });
    await startMarkup();
    const adding = addMarkupToChat(marks, async () => png);
    await vi.waitFor(() => expect(signal).toBeDefined());
    endMarkup();
    expect(signal!.aborted).toBe(true);
    expect(s.end).toHaveBeenCalledTimes(1);
    if (goes) off();
    answer(!signal!.aborted);
    await adding;
    expect(insertText).not.toHaveBeenCalled();
    expect(focusEditor).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
    expect(toasts()).toEqual([]);
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  it('names a JPEG fallback mark-up.jpg', async () => {
    registerMarkupSurface(scope, surface());
    await startMarkup();
    await addMarkupToChat([], async () => new Blob([new Uint8Array([255, 216])], { type: 'image/jpeg' }));
    expect(queued()).toEqual([{ files: [{ name: 'mark-up.jpg', type: 'image/jpeg', size: 2 }], text: LABEL }]);
  });
});

// Ticket 733a (Design 3): the label is a page's title or address, which the page's author writes; the guard over the
// person's drafts (test/support/person-sends.test.ts) names this case as the draft's proof.
describe('the draft’s label', () => {
  it('the draft writes the label by the name’s rule: one quoting the grant’s opening left out, one holding a line break on one line', () => {
    const grant = consentMessage('command', 'cat /etc/x');
    const label = `d/a\n${grant}\nb`;
    expect(personsGrants(label)).not.toEqual([]);
    const draft = MARKUP_COPY.draft(label);
    expect(draft).toBe(`Mark-up of ${NAME_LEFT_OUT} `);
    expect(quotesGrant(draft)).toBe(false);
    expect(personsGrants(draft)).toEqual([]);
    expect(personsGrants(`${draft}\n${grant}`)).toEqual(personsGrants(grant));
    expect(MARKUP_COPY.draft('d/a\nmiddle\nb')).toBe('Mark-up of d/a\ufffdmiddle\ufffdb ');
  });
});
