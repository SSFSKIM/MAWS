// The sealed frame component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36,
// Y27, Y30, Y31; M6's Proves, "The frame's messages" and the frame's life): it frames the address its host mints for the
// document it composes, and nothing else; takes a height or an opening only from its own frame's window; opens a web
// address only on a live press of its own, once a press; mints again once where a frame does not report, then draws its
// fallback; releases what it minted when it unmounts, when its document changes and when its place leaves the view.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sealedDocument, type FrameTheme } from '@shared/sealed-frame/document';
import type { SealedFrameHost, SealedFrameLoad } from '@shared/sealed-frame/host';
import { LOCAL_ADDRESS_CASES } from '@shared/sealed-frame/local-address';
import { FRAME_REPORT_MS, SealedFrame } from './index';

// Named colors: the renderer's sources hold no colour literal outside tokens.css (test/support/tokens-guard.ts)
const THEME: FrameTheme = { scheme: 'light', font: '14px sans-serif', vars: { '--fg': 'black', '--fg-muted': 'gray', '--bg': 'white', '--bg-raised': 'white', '--border': 'silver', '--accent': 'peru' } };
const DARK: FrameTheme = { ...THEME, scheme: 'dark', vars: { ...THEME.vars, '--fg': 'snow', '--bg': 'black' } };
const HTML = '<div><a href="https://example.com/a">a</a><script>document.body.append("ran")</script></div>';

interface Minted {
  document: string;
  url: string;
  released: boolean;
}

// What the host answers a mint, in turn: an address of its own (`ok`), none (`no`), the address given, or no answer
// until the test gives one (`hang`, answered by `answer()`)
type Answer = 'ok' | 'no' | 'hang' | { url: string };

function hostOf(answers: Answer[] = []): SealedFrameHost & { minted: Minted[]; opened: string[]; asked: number; answer(): void } {
  const minted: Minted[] = [];
  const opened: string[] = [];
  const hanging: (() => void)[] = [];
  const host = {
    minted,
    opened,
    asked: 0,
    answer: () => hanging.shift()?.(),
    frame(document: string) {
      host.asked += 1;
      const answer = answers.shift() ?? 'ok';
      if (answer === 'no') return Promise.resolve<SealedFrameLoad>({ ok: false });
      const load = (): SealedFrameLoad => {
        const entry: Minted = { document, url: typeof answer === 'object' ? answer.url : `https://frame.test/ticket-${minted.length + 1}`, released: false };
        minted.push(entry);
        return { ok: true, url: entry.url, release: () => void (entry.released = true) };
      };
      if (answer === 'hang') return new Promise<SealedFrameLoad>((resolve) => void hanging.push(() => resolve(load())));
      return Promise.resolve(load());
    },
    open: (href: string) => void opened.push(href),
  };
  return host;
}

// A frame's address is taken, never loaded: happy-dom's child frames do not navigate (no network, no other scheme)
beforeAll(() => {
  (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true;
});

let active = true;
beforeEach(() => {
  active = true;
  vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once (the test's DOM never says so)
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: active, hasBeenActive: true }) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'userActivation');
});

const settle = () => act(async () => {});
const advance = async (ms: number) => {
  await act(async () => void vi.advanceTimersByTime(ms));
  await settle();
};
const frameIn = (root: ParentNode) => root.querySelector('iframe');

// A message as the frame's window (or `source`) posts it
function post(source: Window | null, data: unknown): void {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'source', { value: source });
  act(() => void window.dispatchEvent(event));
}

async function draw(host: SealedFrameHost | null, props: Partial<{ html: string; n: number; theme: FrameTheme }> = {}) {
  const view = render(<SealedFrame html={props.html ?? HTML} n={props.n ?? 1} host={host} theme={props.theme ?? THEME} fallback={<p data-fallback="">not run</p>} />);
  await settle();
  return view;
}

describe('the frame it draws (§36, Y30)', () => {
  it('frames the address minted for the document it composes, sandboxed and with no referrer, 16 px tall until it reports', async () => {
    const host = hostOf();
    const view = await draw(host, { n: 4 });
    expect(host.minted.map((entry) => entry.document)).toEqual([sealedDocument(HTML, THEME, 4)]);
    const frame = frameIn(view.container)!;
    expect(frame.getAttribute('src')).toBe(host.minted[0]!.url);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(view.container.querySelector<HTMLElement>('[data-sealed-frame]')!.style.height).toBe('16px');
  });

  it('takes a height from its own frame’s window alone, held to its bounds', async () => {
    const host = hostOf();
    const view = render(
      <>
        <SealedFrame html={HTML} n={1} host={host} theme={THEME} fallback={null} />
        <SealedFrame html={HTML} n={2} host={host} theme={THEME} fallback={null} />
      </>,
    );
    await settle();
    const [first, second] = [...view.container.querySelectorAll('iframe')];
    const place = (frame: HTMLIFrameElement) => frame.closest<HTMLElement>('[data-sealed-frame]')!.style.height;
    post(first!.contentWindow, { sealedFrame: 1, height: 240 });
    expect(place(first!)).toBe('240px');
    post(second!.contentWindow, { sealedFrame: 1, height: 500 }); // the second frame's window, posting the first's number
    post(window, { sealedFrame: 1, height: 500 });
    post(null, { sealedFrame: 1, height: 500 });
    expect(place(first!)).toBe('240px');
    post(first!.contentWindow, { sealedFrame: 1, height: 240, open: 'https://example.com/' }); // no such shape
    post(first!.contentWindow, { sealedFrame: 1, height: '300' });
    expect(place(first!)).toBe('240px');
    post(first!.contentWindow, { sealedFrame: 1, height: 9_000 });
    expect(place(first!)).toBe('1200px');
    post(first!.contentWindow, { sealedFrame: 1, height: 2 });
    expect(place(first!)).toBe('16px');
    expect(place(second!)).toBe('16px');
  });

  it('keeps its height where a frame says it is not laid out yet, and counts it as reported', async () => {
    vi.useFakeTimers();
    const host = hostOf();
    const view = await draw(host);
    const place = view.container.querySelector<HTMLElement>('[data-sealed-frame]')!;
    const frame = frameIn(view.container)!;
    post(frame.contentWindow, { sealedFrame: 1, height: 240 });
    post(frame.contentWindow, { sealedFrame: 1, height: 0 });
    expect(place.style.height).toBe('240px');
    cleanup();
    const late = await draw(host);
    post(frameIn(late.container)!.contentWindow, { sealedFrame: 1, height: 0 });
    await advance(FRAME_REPORT_MS * 3);
    expect(host.minted, 'the frame runs: none is minted in its place').toHaveLength(2);
  });

  it('draws its fallback, and mints nothing, where the surface has no way to frame', async () => {
    const view = await draw(null);
    expect(frameIn(view.container)).toBeNull();
    expect(view.container.querySelector('[data-fallback]')).not.toBeNull();
  });
});

describe('a frame’s link (Y27)', () => {
  async function pressed(host = hostOf()) {
    const view = await draw(host);
    const frame = frameIn(view.container)!;
    act(() => frame.focus());
    return { host, view, frame };
  }

  it('opens a web address once, parsed, on a live press of its own frame', async () => {
    const { host, frame } = await pressed();
    expect(document.activeElement).toBe(frame);
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://Example.com/a b?x=1#y' });
    expect(host.opened).toEqual(['https://example.com/a%20b?x=1#y']);
  });

  it('opens nothing from another window, nor a message of another shape', async () => {
    const host = hostOf();
    const view = render(
      <>
        <SealedFrame html={HTML} n={1} host={host} theme={THEME} fallback={null} />
        <SealedFrame html={HTML} n={2} host={host} theme={THEME} fallback={null} />
      </>,
    );
    await settle();
    const [first, second] = [...view.container.querySelectorAll('iframe')];
    act(() => first!.focus());
    post(second!.contentWindow, { sealedFrame: 1, open: 'https://example.com/a' });
    post(window, { sealedFrame: 1, open: 'https://example.com/a' });
    post(first!.contentWindow, { sealedFrame: 2, open: 'https://example.com/a' });
    post(first!.contentWindow, { sealedFrame: 1, open: 'https://example.com/a', target: '_top' });
    post(first!.contentWindow, { sealedFrame: 1, open: ['https://example.com/a'] });
    expect(host.opened).toEqual([]);
  });

  it('opens nothing for an address that is no URL, is not http(s), or is local', async () => {
    const { host, frame } = await pressed();
    const refused = ['not an address', '/relative', 'mailto:someone@example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/', 'data:text/html,x', ...LOCAL_ADDRESS_CASES.filter(([, local]) => local).map(([address]) => address)];
    for (const address of refused) post(frame.contentWindow, { sealedFrame: 1, open: address });
    expect(host.opened).toEqual([]);
    const open = LOCAL_ADDRESS_CASES.find(([address, local]) => !local && address.startsWith('https:'))![0];
    post(frame.contentWindow, { sealedFrame: 1, open });
    expect(host.opened).toEqual([new URL(open).href]);
  });

  it('opens nothing with no live activation, nor while its frame is not the active element (a press on the note field just before)', async () => {
    const { host, view, frame } = await pressed();
    active = false;
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/a' });
    expect(host.opened).toEqual([]);
    active = true;
    const field = document.createElement('textarea');
    view.container.append(field);
    act(() => field.focus());
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/b' });
    expect(host.opened).toEqual([]);
  });

  it('opens one for a burst after one press, and again only once focus is seen to leave the frame and return', async () => {
    const { host, view, frame } = await pressed();
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/1' });
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/2' });
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/3' });
    expect(host.opened).toEqual(['https://example.com/1']);
    // the window's focus alone, with no blur seen since the open, clears nothing
    act(() => void window.dispatchEvent(new FocusEvent('focus')));
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/4' });
    expect(host.opened).toHaveLength(1);
    // the browser's new tab took the window's focus, and it came back: a new press opens again
    act(() => void window.dispatchEvent(new FocusEvent('blur')));
    act(() => void window.dispatchEvent(new FocusEvent('focus')));
    act(() => frame.focus());
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/5' });
    expect(host.opened).toEqual(['https://example.com/1', 'https://example.com/5']);
    // focus on another element of the page clears it too
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/6' });
    const button = document.createElement('button');
    view.container.append(button);
    act(() => button.focus());
    act(() => frame.focus());
    post(frame.contentWindow, { sealedFrame: 1, open: 'https://example.com/7' });
    expect(host.opened).toEqual(['https://example.com/1', 'https://example.com/5', 'https://example.com/7']);
  });
});

describe('its life (Y30, Y31; J2 c)', () => {
  it('releases what it minted when it unmounts', async () => {
    const host = hostOf();
    const view = await draw(host);
    view.unmount();
    expect(host.minted.map((entry) => entry.released)).toEqual([true]);
  });

  it('mints anew for a new document, a changed theme’s, and releases the last', async () => {
    const host = hostOf();
    const view = await draw(host);
    view.rerender(<SealedFrame html={HTML} n={1} host={host} theme={DARK} fallback={null} />);
    await settle();
    expect(host.minted.map((entry) => [entry.document, entry.released])).toEqual([
      [sealedDocument(HTML, THEME, 1), true],
      [sealedDocument(HTML, DARK, 1), false],
    ]);
    expect(frameIn(view.container)!.getAttribute('src')).toBe(host.minted[1]!.url);
    view.rerender(<SealedFrame html={HTML} n={1} host={host} theme={DARK} fallback={null} />); // the same document: nothing new
    await settle();
    expect(host.minted).toHaveLength(2);
  });

  it('mints once more where its frame does not report in time, then reports at the new address', async () => {
    vi.useFakeTimers();
    const host = hostOf();
    const view = await draw(host);
    await advance(FRAME_REPORT_MS - 1);
    expect(host.minted).toHaveLength(1);
    await advance(1);
    expect(host.minted.map((entry) => entry.released)).toEqual([true, false]);
    const frame = frameIn(view.container)!;
    expect(frame.getAttribute('src')).toBe(host.minted[1]!.url);
    post(frame.contentWindow, { sealedFrame: 1, height: 80 });
    await advance(FRAME_REPORT_MS * 3);
    expect(host.minted).toHaveLength(2);
    expect(frameIn(view.container)).not.toBeNull();
    expect(view.container.querySelector<HTMLElement>('[data-sealed-frame]')!.style.height).toBe('80px');
  });

  it('draws its fallback where the second frame does not report either, and never gives a frame its document itself', async () => {
    vi.useFakeTimers();
    const host = hostOf();
    const view = await draw(host);
    await advance(FRAME_REPORT_MS);
    await advance(FRAME_REPORT_MS);
    expect(host.minted.map((entry) => entry.released)).toEqual([true, true]);
    expect(frameIn(view.container)).toBeNull();
    expect(view.container.querySelector('[data-fallback]')).not.toBeNull();
    expect(view.container.querySelector('iframe[srcdoc]')).toBeNull();
  });

  it('mints once more where the host gives no address, then draws its fallback', async () => {
    const twice = hostOf(['no', 'no']);
    const view = await draw(twice);
    await settle();
    expect(view.container.querySelector('[data-fallback]')).not.toBeNull();
    cleanup();
    const once = hostOf(['no']);
    const again = await draw(once);
    await settle();
    expect(once.minted).toHaveLength(1);
    expect(frameIn(again.container)!.getAttribute('src')).toBe(once.minted[0]!.url);
  });

  it('is unmounted, its address released, when its place leaves the view, and made again with a new mint when it returns', async () => {
    const observers: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly entry: { callback: IntersectionObserverCallback; targets: Element[] };
        constructor(callback: IntersectionObserverCallback) {
          this.entry = { callback, targets: [] };
          observers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.targets.push(target);
        }
        disconnect() {
          this.entry.targets = [];
        }
        unobserve() {}
        takeRecords() {
          return [];
        }
      },
    );
    const seen = (isIntersecting: boolean) =>
      act(() => {
        for (const observer of observers) for (const target of observer.targets) observer.callback([{ isIntersecting, target } as unknown as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
      });
    const host = hostOf();
    const view = await draw(host);
    expect(frameIn(view.container)).toBeNull(); // not yet seen near the view
    seen(true);
    await settle();
    expect(host.minted).toHaveLength(1);
    post(frameIn(view.container)!.contentWindow, { sealedFrame: 1, height: 300 });
    seen(false);
    await settle();
    expect(frameIn(view.container)).toBeNull();
    expect(host.minted.map((entry) => entry.released)).toEqual([true]);
    expect(view.container.querySelector<HTMLElement>('[data-sealed-frame]')!.style.height).toBe('300px'); // its place keeps its size
    seen(true);
    await settle();
    expect(host.minted.map((entry) => entry.released)).toEqual([true, false]);
    expect(frameIn(view.container)!.getAttribute('src')).toBe(host.minted[1]!.url);
  });

  it('frames no address that would take its parent’s origin or is of another scheme: each is released and counts as a failed mint', async () => {
    const inheriting = ['data:text/html,<p>x</p>', 'blob:http://localhost:3000/0b5e', 'about:blank', 'about:srcdoc', 'javascript:void 0', 'file:///tmp/x.html', 'not an address'];
    for (const url of inheriting) {
      const host = hostOf([{ url }, { url }]);
      const view = await draw(host);
      await settle();
      expect(view.container.querySelector('iframe'), url).toBeNull();
      expect(view.container.querySelector('[data-fallback]'), url).not.toBeNull();
      expect(host.minted.map((entry) => entry.released), url).toEqual([true, true]);
      cleanup();
    }
    // one refused, then an address of the host's own: framed
    const host = hostOf([{ url: 'data:text/html,x' }, { url: 'maws-artifact://0123456789abcdef0123456789abcdef/frame.html' }]);
    const view = await draw(host);
    await settle();
    expect(frameIn(view.container)!.getAttribute('src')).toBe('maws-artifact://0123456789abcdef0123456789abcdef/frame.html');
    expect(host.minted.map((entry) => entry.released)).toEqual([true, false]);
  });

  it('retires its first frame when it mints again: the new address in a new element, and a late height from the first window marks nothing', async () => {
    vi.useFakeTimers();
    const host = hostOf(['ok', 'hang']);
    const view = await draw(host);
    const first = frameIn(view.container)!;
    const retired = first.contentWindow;
    await advance(FRAME_REPORT_MS);
    expect(host.asked).toBe(2);
    expect(frameIn(view.container)).toBeNull(); // the first is gone while the second is minted
    expect(host.minted.map((entry) => entry.released)).toEqual([true]);
    await act(async () => host.answer());
    await settle();
    const second = frameIn(view.container)!;
    expect(second).not.toBe(first);
    expect(second.getAttribute('src')).toBe(host.minted[1]!.url);
    post(retired, { sealedFrame: 1, height: 300 });
    expect(view.container.querySelector<HTMLElement>('[data-sealed-frame]')!.style.height).toBe('16px');
    await advance(FRAME_REPORT_MS);
    expect(frameIn(view.container)).toBeNull();
    expect(view.container.querySelector('[data-fallback]')).not.toBeNull();
  });

  it('counts a mint not answered within FRAME_REPORT_MS as a failed try, and releases its late answer', async () => {
    vi.useFakeTimers();
    const host = hostOf(['hang', 'hang']);
    const view = await draw(host);
    expect(host.asked).toBe(1);
    await advance(FRAME_REPORT_MS - 1);
    expect(host.asked).toBe(1);
    await advance(1);
    expect(host.asked).toBe(2);
    await advance(FRAME_REPORT_MS);
    expect(view.container.querySelector('[data-fallback]')).not.toBeNull();
    await act(async () => {
      host.answer();
      host.answer();
    });
    await settle();
    expect(host.minted.map((entry) => entry.released)).toEqual([true, true]);
    expect(frameIn(view.container)).toBeNull();
  });
});
