// An option's HTML preview on the card (the question sheet's C9, its MAWS plan's E2, E9 to E11, §I5 and M2's Proves): the
// marked preview runs in B7's real frame part, handed the preview byte for byte, over a stand-in host that mints
// addresses and never loads them; every other place an agent's text stands draws a tag as its text. In a question with an
// HTML preview the previews stand under the options, pointing shows none, and the option whose preview holds the focus
// stays the one shown.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sealedDocument } from '@shared/sealed-frame/document';
import type { SheetQuestion } from '@shared/sheet/model';
import { FRAME_REPORT_MS, useFrameTheme } from '../sealed-frame';
import { SHEET_WORDS } from './copy';
import { EMPTY_MEMORY, type SheetMemory } from './memory';
import { QuestionCard, type QuestionCardProps } from './QuestionCard';
import { SessionSheet } from './SessionSheet';
import { fixtureHost, type RecordingHost } from './test-support/fixture-host';
import { CLASH, sheetOf } from './test-support/questions';

// A frame's address is taken, never loaded: happy-dom's child frames do not navigate
beforeAll(() => {
  (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true;
});
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once (the suite's DOM never says so)
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SESSION = '5eed0000-0000-4000-8000-0000000000c9';
const SIDEBAR = '<!doctype html>\n<html lang="en"><head><style>p { color: peru; }</style></head><body><p id="mock-sidebar">Direction A</p><script>document.title = "ran";</script></body></html>\n';
const TABS = '<div id="mock-tabs">Direction B</div><script>document.body.dataset.ran = "yes";</script>';
const base = { asker: 'main' as const, askedAt: '2026-12-06T09:30:00.000Z', callId: 'toolu_01Mockups0001', references: [], multiSelect: false, revision: 1 };
// Two directions as running mockups, the first recommended, and a third option whose preview is Markdown
const MOCKUPS: SheetQuestion = {
  ...base, id: 'q8', handle: 'q8', header: 'Settings',
  question: 'Which layout should the settings page take?',
  options: [
    { label: 'Sidebar', description: 'Sections down the left', recommended: true, preview: SIDEBAR, previewFormat: 'html' },
    { label: 'Tabs', description: 'Sections across the top', preview: TABS, previewFormat: 'html' },
    { label: 'Neither', description: 'Keep today’s page', preview: 'Today’s page, **unchanged**.' },
  ],
};

const theme = () => renderHook(() => useFrameTheme()).result.current;
const frameOf = (root: ParentNode = document) => root.querySelector<HTMLIFrameElement>('[data-sheet-preview] iframe');
const shown = () => document.querySelector('[data-sheet-preview]')?.getAttribute('data-sheet-preview');
const option = (label: string) => screen.getByRole('radio', { name: new RegExp(`^${label}`) });
const settle = () => act(async () => {});

function card(question: SheetQuestion, props: Partial<QuestionCardProps> = {}) {
  const handlers = { onDraft: vi.fn(), onDismiss: vi.fn(), onRetract: vi.fn(), onAttach: vi.fn() };
  const host = (props.host as RecordingHost | undefined) ?? fixtureHost({ frame: true });
  const element = (more: Partial<QuestionCardProps> = {}) => <QuestionCard session={SESSION} question={question} draft={undefined} mark="none" busy={false} host={host} {...handlers} {...props} {...more} />;
  const view = render(element());
  return { ...handlers, ...view, host, redraw: (more: Partial<QuestionCardProps>) => view.rerender(element(more)) };
}

describe('an HTML preview (E2, E9)', () => {
  it('is drawn in the frame part, handed the preview byte for byte as option n, under its label; the card holds no element of it', async () => {
    const { container, host } = card(MOCKUPS);
    await waitFor(() => expect(host.frames).toHaveLength(1));
    expect(shown()).toBe('Sidebar'); // the recommended option's, with nothing picked or focused
    expect(host.frames[0]!.document).toBe(sealedDocument(SIDEBAR, theme(), 1));
    const frame = frameOf()!;
    expect(frame.getAttribute('src')).toBe(host.frames[0]!.url);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(within(container.querySelector<HTMLElement>('[data-sheet-preview]')!).getByText('Sidebar')).toBeTruthy(); // the label line stays
    expect(container.querySelector('#mock-sidebar, #mock-tabs, script, style')).toBeNull();
    expect(container.textContent).not.toContain('Direction A');
  });

  it('numbers the frame by the option’s place, from 1', async () => {
    const { host } = card(MOCKUPS, { draft: { revision: 1, picks: ['Tabs'], text: '', images: [] } });
    await waitFor(() => expect(host.frames).toHaveLength(1));
    expect(host.frames[0]!.document).toBe(sealedDocument(TABS, theme(), 2));
  });

  it('draws a tag as its text everywhere else: the question, a label, a description, the context and a Markdown preview; a marker in another form, or on a multi-select question, makes no frame (L7)', async () => {
    const tagged: SheetQuestion = {
      ...base, id: 'q9', handle: 'q9', header: 'Tags',
      question: 'Which one? <div id="in-question">a block</div>',
      context: 'Before the block.\n\n<div id="in-context"><script>window.__ran = 1</script>a block</div>\n\nAfter it.',
      options: [
        { label: '<b id="in-label">Bold</b>', description: '<i id="in-description">leaning</i>', recommended: true, preview: '<div id="in-preview"><script>window.__ran = 2</script>a block</div>' },
        { label: 'Upper', preview: '<div id="upper">a block</div>', previewFormat: 'HTML' },
        { label: 'Spaced', preview: '<div id="spaced">a block</div>', previewFormat: ' html' },
      ],
    };
    const { container, host } = card(tagged);
    await waitFor(() => expect(container.textContent).toContain('<div id="in-preview">'));
    for (const text of ['<div id="in-question">a block</div>', '<b id="in-label">Bold</b>', '<i id="in-description">leaning</i>', '<div id="in-context">']) expect(container.textContent).toContain(text);
    fireEvent.focus(option('Upper'));
    await waitFor(() => expect(container.textContent).toContain('<div id="upper">a block</div>'));
    fireEvent.focus(option('Spaced'));
    await waitFor(() => expect(container.textContent).toContain('<div id="spaced">a block</div>'));
    expect(container.querySelector('#in-question, #in-context, #in-label, #in-description, #in-preview, #upper, #spaced, script, iframe')).toBeNull();
    expect((window as { __ran?: number }).__ran).toBeUndefined();
    expect(host.frameAsks).toEqual([]);
    cleanup();

    const multi: SheetQuestion = { ...MOCKUPS, id: 'q10', handle: 'q10', multiSelect: true };
    const other = card(multi);
    await settle();
    expect(other.container.querySelector('iframe')).toBeNull();
    expect(other.host.frameAsks).toEqual([]);
  });

  it('with a host that has no frame, or one whose frame fails twice, is "Not run here." over its text', async () => {
    const none = card(MOCKUPS, { host: fixtureHost() });
    const notRun = () => none.container.querySelector<HTMLElement>('[data-sheet-not-run]');
    expect(notRun()?.textContent).toBe(`${SHEET_WORDS.notRun}${SIDEBAR}`);
    expect(notRun()!.querySelector('code')!.textContent).toBe(SIDEBAR);
    expect(none.container.querySelector('iframe, #mock-sidebar, script')).toBeNull();
    cleanup();

    vi.useFakeTimers();
    const failing = card(MOCKUPS, { host: fixtureHost({ frame: () => 'none' }) });
    for (let i = 0; i < 4 && failing.container.querySelector('[data-sheet-not-run]') === null; i += 1) {
      await act(async () => void vi.advanceTimersByTime(FRAME_REPORT_MS));
      await act(async () => {});
    }
    expect(failing.host.frameAsks).toHaveLength(2);
    expect(failing.container.querySelector('[data-sheet-not-run] code')!.textContent).toBe(SIDEBAR);
    expect(failing.container.querySelector('iframe')).toBeNull();
  });

  it('whose frame is minted and never reports is asked for twice, each address released, then drawn as its text (L6)', async () => {
    vi.useFakeTimers();
    const { container, host } = card(MOCKUPS);
    await act(async () => {});
    expect(host.frames).toHaveLength(1);
    await act(async () => void vi.advanceTimersByTime(FRAME_REPORT_MS));
    await act(async () => {});
    expect(host.frames).toHaveLength(2);
    await act(async () => void vi.advanceTimersByTime(FRAME_REPORT_MS));
    await act(async () => {});
    expect(host.frames.map((frame) => frame.released)).toEqual([true, true]);
    expect(container.querySelector('[data-sheet-not-run] code')!.textContent).toBe(SIDEBAR);
    expect(container.querySelector('iframe')).toBeNull();
  });
});

describe('a question with an HTML preview (E10, E11)', () => {
  it('stands its previews under the options at every width; one with Markdown previews alone keeps the two columns from 560 px', async () => {
    const { container } = card(MOCKUPS);
    const grid = container.querySelector('[data-sheet-preview]')!.parentElement!;
    expect(grid.className.split(' ')).not.toContain('@min-[560px]:grid-cols-2');
    cleanup();
    const markdown = card(CLASH, { host: fixtureHost({ frame: true }) });
    expect(markdown.container.querySelector('[data-sheet-preview]')!.parentElement!.className.split(' ')).toContain('@min-[560px]:grid-cols-2');
  });

  it('mounts and unmounts nothing as the pointer crosses each option; picking another releases the first frame’s address and mints the second’s', async () => {
    const { host, redraw, onDraft } = card(MOCKUPS);
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://frame.test/1')); // minted and drawn, not only minted
    const first = frameOf()!;
    for (const label of ['Tabs', 'Neither', 'Sidebar', 'Tabs']) {
      fireEvent.pointerEnter(option(label));
      await settle();
      expect(shown()).toBe('Sidebar');
      fireEvent.pointerLeave(option(label));
    }
    await settle();
    expect(frameOf()).toBe(first);
    expect(host.frameAsks).toHaveLength(1);
    expect(host.frames[0]!.released).toBe(false);
    expect(onDraft).not.toHaveBeenCalled();

    redraw({ draft: { revision: 1, picks: ['Tabs'], text: '', images: [] } });
    await waitFor(() => expect(host.frames).toHaveLength(2));
    expect(shown()).toBe('Tabs');
    expect(host.frames[0]!.released).toBe(true);
    expect(host.frames[1]!.document).toBe(sealedDocument(TABS, theme(), 2));
    expect(frameOf()!.getAttribute('src')).toBe(host.frames[1]!.url);
  });

  // E11 on a surface that stays mounted out of view (the branch review of landing 2): the frame part measures inside the
  // surface's scroller, so the surface says when it is unseen
  it('runs no frame while its surface is out of view: none is asked for, one running is released, and one is minted anew in view', async () => {
    const { host, redraw } = card(MOCKUPS, { inView: false });
    await settle();
    expect(host.frameAsks).toEqual([]);
    expect(frameOf()).toBeNull();
    expect(document.querySelector('[data-sheet-not-run]')).toBeNull();
    expect(shown()).toBe('Sidebar'); // the label line stays

    redraw({ inView: true });
    await waitFor(() => expect(host.frames).toHaveLength(1));
    redraw({ inView: false });
    await settle();
    expect(host.frames[0]!.released).toBe(true);
    expect(frameOf()).toBeNull();

    redraw({ inView: true });
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://frame.test/2')); // minted and drawn, not only minted
    expect(frameOf()!.getAttribute('src')).toBe(host.frames[1]!.url);
  });

  it('with Markdown previews alone, pointing shows the pointed option’s preview as before', () => {
    card(CLASH, { host: fixtureHost({ frame: true }) });
    expect(shown()).toBe('Keep the earlier sailing');
    fireEvent.pointerEnter(option('Keep the longer route'));
    expect(shown()).toBe('Keep the longer route');
    fireEvent.pointerLeave(option('Keep the longer route'));
    expect(shown()).toBe('Keep the earlier sailing');
  });
});

// Focus into the preview shown for a focused option: the option stays the one shown while focus is in its frame. Two ways
// a browser may say focus went there: the row's blur naming the frame, or naming nothing with the frame then active.
describe('focus into a preview that is not the picked one’s (E10)', () => {
  let kept: SheetMemory = EMPTY_MEMORY;
  function Consumer({ host }: { host: RecordingHost }) {
    const [memory, setMemory] = useState(EMPTY_MEMORY);
    useEffect(() => {
      kept = memory;
    });
    return <SessionSheet model={sheetOf([MOCKUPS], { session: SESSION })} memory={memory} onMemory={setMemory} host={host} />;
  }
  const send = () => screen.getByRole('button', { name: /^Send/ });

  async function intoTheFrame(enter: (row: HTMLElement, frame: HTMLIFrameElement) => Promise<void>) {
    const host = fixtureHost({ frame: true });
    render(<Consumer host={host} />);
    await waitFor(() => expect(host.frames).toHaveLength(1));
    expect(shown()).toBe('Sidebar');
    const row = option('Tabs');
    act(() => row.focus());
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://frame.test/2')); // minted and drawn, not only minted
    expect(shown()).toBe('Tabs');
    const frame = frameOf()!;
    await enter(row, frame);
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    expect(shown()).toBe('Tabs');
    expect(frameOf()).toBe(frame);
    expect(host.frameAsks).toHaveLength(2);
    expect(host.frames[1]!.released).toBe(false);
    expect(kept.drafts.size).toBe(0);
    expect(send().textContent).toBe(SHEET_WORDS.send(0));

    // focus moved on to the text field: the rule decides again, and the recommended option's preview is shown
    act(() => screen.getByRole('textbox').focus());
    await waitFor(() => expect(shown()).toBe('Sidebar'));
    await waitFor(() => expect(host.frames).toHaveLength(3));
    expect(host.frames[1]!.released).toBe(true);
  }

  it('keeps the option shown when the row’s blur names the frame', async () => {
    await intoTheFrame(async (_row, frame) => act(() => frame.focus()));
  });

  it('keeps the option shown when the row’s blur names nothing and the frame is then the active element, with no focus event of its own', async () => {
    await intoTheFrame(async (row, frame) => {
      act(() => row.blur());
      Object.defineProperty(document, 'activeElement', { configurable: true, get: () => frame });
      await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
      Reflect.deleteProperty(document, 'activeElement');
      act(() => frame.focus());
    });
  });

  // The review of M2: focus in a frame the part then unmounts away from the view falls to the body with no event, and the
  // hold must not outlive it, or the frame scrolled back would be the unpicked option's though nothing holds focus
  it('lets the hold go when the focused frame is unmounted away from the view: back in view, the recommended option’s preview is shown', async () => {
    const watching = new Set<{ callback: IntersectionObserverCallback }>();
    class Observer {
      constructor(readonly callback: IntersectionObserverCallback) {}
      observe() {
        watching.add(this);
      }
      disconnect() {
        watching.delete(this);
      }
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    const see = (near: boolean) => act(() => [...watching].forEach((each) => each.callback([{ isIntersecting: near } as IntersectionObserverEntry], each as unknown as IntersectionObserver)));
    const host = fixtureHost({ frame: true });
    render(<Consumer host={host} />);
    see(true);
    await waitFor(() => expect(host.frames).toHaveLength(1));
    act(() => option('Tabs').focus());
    await settle();
    see(true);
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://frame.test/2')); // minted and drawn, not only minted
    const frame = frameOf()!;
    act(() => frame.focus());
    await settle();
    expect(shown()).toBe('Tabs');
    see(false); // scrolled far away: the part unmounts the focused frame
    await waitFor(() => expect(frameOf()).toBeNull());
    await waitFor(() => expect(shown()).toBe('Sidebar'));
    see(true); // and back
    await waitFor(() => expect(host.frames).toHaveLength(3));
    expect(shown()).toBe('Sidebar');
    expect(host.frames[2]!.document).toBe(sealedDocument(SIDEBAR, theme(), 1));
    expect(kept.drafts.size).toBe(0);
  });

  it('leaves the preview for the option’s own row and back: still that option’s, its frame the same', async () => {
    const host = fixtureHost({ frame: true });
    render(<Consumer host={host} />);
    await waitFor(() => expect(host.frames).toHaveLength(1));
    act(() => option('Tabs').focus());
    await waitFor(() => expect(frameOf()?.getAttribute('src')).toBe('https://frame.test/2')); // minted and drawn, not only minted
    const frame = frameOf()!;
    act(() => frame.focus());
    act(() => option('Tabs').focus());
    await settle();
    act(() => frame.focus());
    await settle();
    expect(shown()).toBe('Tabs');
    expect(frameOf()).toBe(frame);
    expect(host.frameAsks).toHaveLength(2);
  });
});
