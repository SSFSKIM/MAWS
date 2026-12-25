// The attached-file component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35;
// K29 to K34, Y18, Y31), over a host that records each read and answers it when told: a picture's bytes asked for once
// its place nears the view and a video's at its press, one read a file within a scope, every URL released and every read
// still out ended when the scope ends, and what is drawn while a file loads, once it has, and where it cannot be shown.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileHost, AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedFile as FileRecord } from '@shared/attached-files/kinds';
import { AttachedFile, AttachedFiles, AttachedFileScope, type AttachedFileWords } from './index';

const WORDS: AttachedFileWords = {
  loading: 'Loading…',
  cannotPlay: 'This video can’t be played here.',
  cannotShow: 'This file can’t be shown here.',
  again: 'Try again',
  close: 'Close',
  play: (name) => `Play ${name}`,
  size: (bytes) => `${bytes} bytes`,
};

const PICTURE: FileRecord = { id: 'a'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const VIDEO: FileRecord = { id: 'b'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };

// An IntersectionObserver the test moves: `near()` tells every observer still watching that its place came near
class Observer {
  static watching = new Set<Observer>();
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.target = target;
    Observer.watching.add(this);
  }
  disconnect() {
    Observer.watching.delete(this);
  }
  private target: Element | null = null;
  static near() {
    for (const observer of [...Observer.watching]) observer.callback([{ isIntersecting: true, target: observer.target! } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
  }
}

// A host whose reads wait until the test answers them
function recordingHost() {
  const reads: { id: string; kind: string; signal: AbortSignal; answer(load: AttachedFileLoad): Promise<void> }[] = [];
  const released: string[] = [];
  let made = 0;
  const host: AttachedFileHost = {
    file: (id, kind, signal) =>
      new Promise((resolve) => {
        reads.push({ id, kind, signal, answer: (load) => act(async () => resolve(load)) });
      }),
  };
  const ready = (): AttachedFileLoad => {
    const url = `blob:test/${(made += 1)}`;
    return { ok: true, url, release: () => void released.push(url) };
  };
  return { host, reads, released, ready };
}

beforeEach(() => {
  Observer.watching.clear();
  vi.stubGlobal('IntersectionObserver', Observer);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a placed picture (K29, K30)', () => {
  it('asks for nothing until its place nears the view, then once, and draws the bytes at their own size with its alternative text', async () => {
    const { host, reads, ready } = recordingHost();
    render(<AttachedFile file={PICTURE} host={host} as="placed" alt="the console" words={WORDS} />);
    expect(reads).toEqual([]);
    expect(screen.getByRole('img', { name: 'the console' }).getAttribute('aria-busy')).toBe('true');
    act(() => Observer.near());
    expect(reads.map((read) => [read.id, read.kind])).toEqual([[PICTURE.id, 'image/png']]);
    await reads[0]!.answer(ready());
    const image = screen.getByRole('img', { name: 'the console' });
    expect(image.getAttribute('src')).toBe('blob:test/1');
    expect(image.className).toContain('max-h-[480px]');
    expect(image.closest('button')!.getAttribute('aria-haspopup')).toBe('dialog');
    expect(image.closest('button')!.className).toContain('cursor-zoom-in');
    act(() => Observer.near());
    expect(reads).toHaveLength(1);
  });

  it('closes at full size with one Escape after the keyboard Tabs to its close button, the keyboard back on the picture', async () => {
    const { host, reads, ready } = recordingHost();
    render(<AttachedFile file={PICTURE} host={host} as="placed" alt="the console" words={WORDS} />);
    act(() => Observer.near());
    await reads[0]!.answer(ready());
    const opener = screen.getByRole('button', { name: 'the console' });
    await userEvent.click(opener);
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('says a picture the engine cannot decode by its name (K34), and offers no full size', async () => {
    const { host, reads, ready } = recordingHost();
    const { container } = render(<AttachedFile file={PICTURE} host={host} as="placed" alt="the console" words={WORDS} />);
    act(() => Observer.near());
    await reads[0]!.answer(ready());
    act(() => void screen.getByRole('img', { name: 'the console' }).dispatchEvent(new Event('error')));
    expect(container.querySelector('[data-attached-cannot]')!.textContent).toContain(PICTURE.name);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a video (K31)', () => {
  it('says it cannot be played where the engine cannot play it', async () => {
    const { host, reads, ready } = recordingHost();
    const view = render(<AttachedFile file={VIDEO} host={host} as="tile" words={WORDS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play run.webm' }));
    await reads[0]!.answer(ready());
    fireEvent.error(view.container.querySelector('video')!);
    expect(view.container.querySelector('video')).toBeNull();
    expect(view.container.textContent).toContain('This video can’t be played here.');
    expect(view.container.textContent).toContain('run.webm');
  });
});

describe('a video the surface gives an address for', () => {
  it('plays from it, and one that could not be had or did not play is asked for again at a press', async () => {
    const { host, reads, ready } = recordingHost();
    const streaming: AttachedFileHost = { file: () => Promise.reject(new Error('read whole')), stream: host.file };
    const view = render(<AttachedFile file={VIDEO} host={streaming} as="placed" words={WORDS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play run.webm' }));
    await reads[0]!.answer({ ok: false, why: 'failed' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await reads[1]!.answer(ready());
    fireEvent.error(view.container.querySelector('video')!); // its address ended with mawsd, say
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await reads[2]!.answer(ready());
    expect(view.container.querySelector('video')!.getAttribute('src')).toBe('blob:test/2');
  });
});

describe('a file that cannot be shown (K34)', () => {
  it('is its name and the sentence, where the surface has no host, and where the bytes are gone or could not be read', async () => {
    const none = render(<AttachedFile file={PICTURE} host={null} as="placed" words={WORDS} />);
    expect(none.container.querySelector('[data-attached-cannot]')!.textContent).toBe('console.pngThis file can’t be shown here.');
    none.unmount();
    for (const why of ['gone', 'failed'] as const) {
      const { host, reads } = recordingHost();
      const view = render(<AttachedFile file={VIDEO} host={host} as="tile" words={WORDS} />);
      fireEvent.click(screen.getByRole('button', { name: 'Play run.webm' }));
      await reads[0]!.answer({ ok: false, why });
      expect(view.container.querySelector('[data-attached-cannot]')!.textContent).toBe(`run.webmThis file can’t be shown here.${why === 'failed' ? 'Try again' : ''}`);
      view.unmount();
    }
  });
});

describe('a scope (Y31)', () => {
  it('reads a file once for every place that draws it, and releases every URL and ends every read still out when it ends', async () => {
    const { host, reads, released, ready } = recordingHost();
    const view = render(
      <AttachedFileScope>
        <AttachedFile file={PICTURE} host={host} as="placed" alt="first" words={WORDS} />
        <AttachedFiles files={[PICTURE, VIDEO]} host={host} label="Attached" words={WORDS} />
      </AttachedFileScope>,
    );
    act(() => Observer.near());
    expect(reads.map((read) => read.id)).toEqual([PICTURE.id]);
    await reads[0]!.answer(ready());
    expect([...view.container.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual(['blob:test/1', 'blob:test/1']);
    fireEvent.click(screen.getByRole('button', { name: 'Play run.webm' }));
    expect(reads.map((read) => read.id)).toEqual([PICTURE.id, VIDEO.id]);
    view.unmount();
    expect(released).toEqual(['blob:test/1']);
    expect(reads[1]!.signal.aborted).toBe(true);
    await reads[1]!.answer(ready()); // answered after the scope ended: released at once
    expect(released).toEqual(['blob:test/1', 'blob:test/2']);
  });
});
