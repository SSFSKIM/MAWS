// The sheet's Markdown and its link policy (the composite's §8.2, third rule; the C3 plan's §G, "Markdown"): a web link
// goes to the host, a path link naming one of the question's own references opens it in the card, and every other link
// does nothing, the app's own link handling included. MAWS issue 1073: a path link naming no reference, where the host opens
// paths (the app), is the transcript's own path link, opened for the session the sheet is of; where it opens none (C4's
// page, desk-web) it is refused, its title naming the app.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTIONS, setHostActions, turnFileLinks, type TranscriptActions } from '../transcript/view/context';
import { SHEET_WORDS } from './copy';
import { SheetMarkdown, sheetLinkAction } from './SheetMarkdown';
import { fixtureHost, type FixtureHostOptions } from './test-support/fixture-host';
import { IMAGE_REFERENCE, TEXT_REFERENCE } from './test-support/references';

const REFERENCES = [TEXT_REFERENCE, IMAGE_REFERENCE];

describe('sheetLinkAction', () => {
  it.each([
    ['https://example.com/a', { kind: 'open', url: 'https://example.com/a' }],
    ['HTTP://example.com/', { kind: 'open', url: 'HTTP://example.com/' }],
    ['src/auth.ts', { kind: 'reference', reference: TEXT_REFERENCE }],
    ['src/auth.ts#L41', { kind: 'reference', reference: TEXT_REFERENCE }],
    ['src/auth.ts:41', { kind: 'reference', reference: TEXT_REFERENCE }],
    ['src/auth.ts#L40-L42', { kind: 'reference', reference: TEXT_REFERENCE }], // a range, read as the transcript's link reads it
    ['src/auth.ts:40:3', { kind: 'reference', reference: TEXT_REFERENCE }], // a column
    ['maws-path:src/auth.ts', { kind: 'reference', reference: TEXT_REFERENCE }],
    ['/work/harbour/docs/berth.png', { kind: 'reference', reference: IMAGE_REFERENCE }],
    ['maws-path:/work/harbour/docs/berth.png', { kind: 'reference', reference: IMAGE_REFERENCE }],
    ['src/other.ts', null],
    ['maws-path:src/other.ts', null],
    ['mailto:someone@example.com', null],
    ['maws-artifact:5f0c7a52-0000-4000-8000-000000000001', null],
    ['maws-image:docs/berth.png', { kind: 'reference', reference: IMAGE_REFERENCE }], // an image whose source is a path (MAWS issue 1073)
    ['maws-image:https://example.com/x.png', null],
    ['file:///work/harbour/src/auth.ts', null],
    ['javascript:alert(1)', null],
    ['', null],
  ])('%s', (url, action) => {
    expect(sheetLinkAction(url, REFERENCES)).toEqual(action);
  });
});

describe('SheetMarkdown', () => {
  const app: TranscriptActions = { ...NO_ACTIONS, openExternal: vi.fn(), openFile: vi.fn(), openArtifact: vi.fn(), openArtifactTab: vi.fn(), showOpenArtifactTab: vi.fn(() => false) };
  beforeEach(() => setHostActions(app)); // the app's own actions, which no sheet link may reach
  afterEach(() => {
    cleanup();
    setHostActions(NO_ACTIONS);
    vi.clearAllMocks();
  });

  const draw = (markdown: string) => {
    const host = fixtureHost();
    const onReference = vi.fn();
    render(<SheetMarkdown markdown={markdown} references={REFERENCES} host={host} onReference={onReference} />);
    return { host, onReference };
  };
  const nothingOfTheApp = () => {
    for (const action of [app.openExternal, app.openFile, app.openArtifact, app.openArtifactTab, app.showOpenArtifactTab]) expect(action).not.toHaveBeenCalled();
  };

  it('sends a web link to the host and nowhere else', () => {
    const { host, onReference } = draw('See [the docs](https://example.com/docs).');
    fireEvent.click(screen.getByRole('link', { name: 'the docs' }));
    expect(host.links).toEqual(['https://example.com/docs']);
    expect(onReference).not.toHaveBeenCalled();
    nothingOfTheApp();
  });

  it("opens a path link naming one of the question's references in the card", () => {
    const { host, onReference } = draw('Read [the auth module](src/auth.ts#L41).');
    fireEvent.click(screen.getByText('the auth module'));
    expect(onReference).toHaveBeenCalledWith(TEXT_REFERENCE);
    expect(host.links).toEqual([]);
    nothingOfTheApp();
  });

  it('does nothing for a path to another file, a mailto: link or an artifact link', () => {
    const { host, onReference } = draw('[other](src/other.ts) [mail](mailto:someone@example.com) [deck](maws-artifact:5f0c7a52-0000-4000-8000-000000000001)');
    for (const name of ['other', 'mail', 'deck']) fireEvent.click(screen.getByText(name));
    expect(host.links).toEqual([]);
    expect(onReference).not.toHaveBeenCalled();
    nothingOfTheApp();
  });

  it('gives a refused link no destination a middle click, a menu or a drag could follow; an allowed one keeps its own', () => {
    render(<SheetMarkdown markdown={'[site](https://example.com/a) [ref](src/auth.ts) [other](src/other.ts) [mail](mailto:someone@example.com) [deck](maws-artifact:5f0c7a52-0000-4000-8000-000000000001) ![shot](https://example.com/x.png)'} references={REFERENCES} host={fixtureHost()} onReference={() => {}} />);
    expect([...document.querySelectorAll('[href]')].map((element) => element.getAttribute('href'))).toEqual(['https://example.com/a']);
    for (const name of ['other', 'mail', 'deck']) expect(screen.getByText(name).closest('[href]')).toBeNull();
  });

  it("decodes a path once, the same way for the policy and the drawn link", () => {
    const spaced = { ...TEXT_REFERENCE, path: 'docs/my notes.md', abs: '/work/harbour/docs/my notes.md' };
    const percent = { ...TEXT_REFERENCE, path: 'docs/100%25.md', abs: '/work/harbour/docs/100%25.md' };
    expect(sheetLinkAction('docs/my%20notes.md', [spaced])).toEqual({ kind: 'reference', reference: spaced });
    const onReference = vi.fn();
    render(<SheetMarkdown markdown={'[mine](docs/100%2525.md)'} references={[percent]} host={fixtureHost()} onReference={onReference} />);
    fireEvent.click(screen.getByText('mine'));
    expect(onReference).toHaveBeenCalledWith(percent); // `%2525` decoded once names the file `100%25.md`
  });

  it('tells the host when ⌘ was held on a web link, which then leaves the app', () => {
    const openLink = vi.fn();
    render(<SheetMarkdown markdown="[atlas](https://github.com/harbor/atlas/pull/7)" references={[]} host={{ ...fixtureHost(), openLink }} onReference={() => {}} />);
    fireEvent.click(screen.getByRole('link', { name: 'atlas' }));
    fireEvent.click(screen.getByRole('link', { name: 'atlas' }), { metaKey: true });
    expect(openLink.mock.calls).toEqual([['https://github.com/harbor/atlas/pull/7'], ['https://github.com/harbor/atlas/pull/7', { external: true }]]);
  });

  it('draws the Markdown without raw HTML', () => {
    const { container } = render(<SheetMarkdown markdown={'<b>bold</b> and **strong**'} references={[]} host={fixtureHost()} onReference={() => {}} />);
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>bold</b>'); // a tag is its literal text
    expect(screen.getByText('strong')).toBeTruthy();
  });
});

// MAWS issue 1073: a path link naming none of the question's references opens as the transcript's path link does (as a task
// card's has since B7c), through the host, for the session the sheet is of
describe('a path link naming no reference', () => {
  const app: TranscriptActions = { ...NO_ACTIONS, openExternal: vi.fn(), openFile: vi.fn(), openArtifact: vi.fn(), openArtifactTab: vi.fn(), showOpenArtifactTab: vi.fn(() => false) };
  beforeAll(() => turnFileLinks(true)); // as the window's entry turns it on: an inline `file:` link with an empty host is a path link
  afterAll(() => turnFileLinks(false));
  beforeEach(() => {
    setHostActions(app); // the app's own actions, which no sheet link may reach
    vi.stubGlobal('IntersectionObserver', undefined);
  });
  afterEach(() => {
    cleanup();
    setHostActions(NO_ACTIONS);
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const draw = (markdown: string, options: FixtureHostOptions = { openPath: true }, asker: { agent?: string; conversation?: string } = {}) => {
    const host = fixtureHost(options);
    const onReference = vi.fn();
    const view = render(<SheetMarkdown markdown={markdown} references={REFERENCES} host={host} onReference={onReference} {...asker} />);
    return { host, onReference, view };
  };
  const pathLink = (root: ParentNode, path: string) => root.querySelector(`[data-chip="path"][data-path="${path}"]`) as HTMLElement;
  const nothingOfTheApp = () => {
    for (const action of [app.openExternal, app.openFile, app.openArtifact, app.openArtifactTab, app.showOpenArtifactTab]) expect(action).not.toHaveBeenCalled();
  };

  describe('in the app', () => {
    it('hands the host the path and the line the transcript reads, #L42 and :42, absolute, file:///, ~/ and relative, and nothing of the app’s actions', () => {
      const { host, view } = draw('[a](/abs/x.md) [b](/abs/x.ts#L42) [c](src/y.ts:42) [d](file:///abs/z.html) [e](~/notes/h.md) [f](docs/my%20notes.md)');
      for (const path of ['/abs/x.md', '/abs/x.ts', 'src/y.ts', '/abs/z.html', '~/notes/h.md', 'docs/my notes.md']) fireEvent.click(pathLink(view.container, path));
      expect(host.paths).toEqual([
        { path: '/abs/x.md', line: undefined, main: false },
        { path: '/abs/x.ts', line: 42, main: false },
        { path: 'src/y.ts', line: 42, main: false },
        { path: '/abs/z.html', line: undefined, main: false },
        { path: '~/notes/h.md', line: undefined, main: false },
        { path: 'docs/my notes.md', line: undefined, main: false },
      ]);
      expect(view.container.querySelectorAll('[data-link-refused]')).toHaveLength(0);
      expect(view.container.querySelectorAll('[href]')).toHaveLength(0); // never an anchor a middle click or a drag could follow
      expect(host.links).toEqual([]);
      nothingOfTheApp();
    });

    it('opens from the keyboard, and in the main area at a Command-click, as the transcript’s path link does', () => {
      const { host, view } = draw('Read [the notes](/abs/notes.md).');
      const link = pathLink(view.container, '/abs/notes.md');
      expect(link.getAttribute('role')).toBe('button');
      fireEvent.keyDown(link, { key: 'Enter' });
      fireEvent.click(link, { metaKey: true });
      expect(host.paths).toEqual([
        { path: '/abs/notes.md', line: undefined, main: false },
        { path: '/abs/notes.md', line: undefined, main: true },
      ]);
    });

    it('opens an image whose source is a path as the transcript’s image chip does; one with a scheme stays refused', () => {
      const { host, view } = draw('![the shot](/abs/shots/x.png) ![web](https://example.com/z.png)');
      fireEvent.click(screen.getByRole('button', { name: /the shot/ }));
      expect(host.paths).toEqual([{ path: '/abs/shots/x.png', line: undefined, main: false }]);
      expect(screen.getByText('web').closest('[data-link-refused]')).not.toBeNull();
      expect(view.container.querySelectorAll('img')).toHaveLength(0); // nothing is loaded
    });

    it('names the subagent that asked and the conversation it asked in, so the open is read as a link of its text', () => {
      const { host, view } = draw('[a](/abs/x.md)', { openPath: true }, { agent: 'a1b2c3', conversation: '5eed0000-0000-4000-8000-0000000000aa' });
      fireEvent.click(pathLink(view.container, '/abs/x.md'));
      expect(host.paths).toEqual([{ path: '/abs/x.md', line: undefined, main: false, agent: 'a1b2c3', conversation: '5eed0000-0000-4000-8000-0000000000aa' }]);
    });

    it('opens a reference named with a line range as that reference, not the file as it is now', () => {
      const { host, onReference } = draw('[the lines](src/auth.ts#L40-L42)');
      fireEvent.click(screen.getByText('the lines'));
      expect(onReference).toHaveBeenCalledWith(TEXT_REFERENCE);
      expect(host.paths).toEqual([]);
    });

    it('gives an image naming a reference inside a link its own press: the reference opens, the link does not', () => {
      const { host, onReference, view } = draw('[![the berth](docs/berth.png)](/abs/other.md)');
      fireEvent.click(screen.getByText('the berth'));
      fireEvent.keyDown(screen.getByText('the berth'), { key: 'Enter' });
      expect(onReference.mock.calls).toEqual([[IMAGE_REFERENCE], [IMAGE_REFERENCE]]);
      expect(host.paths).toEqual([]);
      fireEvent.click(pathLink(view.container, '/abs/other.md'));
      expect(host.paths.map(({ path }) => path)).toEqual(['/abs/other.md']);
    });

    it('opens a link naming a reference as that reference, in the card, as before', () => {
      const { host, onReference } = draw('Read [the auth module](src/auth.ts#L41) and ![the berth](docs/berth.png).');
      fireEvent.click(screen.getByText('the auth module'));
      fireEvent.click(screen.getByText('the berth'));
      expect(onReference.mock.calls).toEqual([[TEXT_REFERENCE], [IMAGE_REFERENCE]]);
      expect(host.paths).toEqual([]);
      nothingOfTheApp();
    });

    it('where the session is not held here, opens an absolute or ~/ path and refuses a relative one, its title saying so', () => {
      const { host, view } = draw('[abs](/abs/x.md) [home](~/notes/h.md) [rel](docs/notes.md) [line](src/y.ts:42) ![shot](shots/x.png)', { openPath: true, sessionHeld: false });
      fireEvent.click(pathLink(view.container, '/abs/x.md'));
      fireEvent.click(pathLink(view.container, '~/notes/h.md'));
      for (const name of ['rel', 'line', 'shot']) {
        const link = screen.getByText(name).closest('[data-link-refused]')!;
        expect(link).not.toBeNull();
        expect(link.getAttribute('title')).toBe(SHEET_WORDS.sessionNotHere);
        expect(link.getAttribute('href')).toBeNull();
        fireEvent.click(link);
      }
      expect(host.paths.map(({ path }) => path)).toEqual(['/abs/x.md', '~/notes/h.md']);
      nothingOfTheApp();
    });

    it('leaves a web link, a mailto: and an artifact link as they were', () => {
      const { host, view } = draw('[web](https://example.com/a) [mail](mailto:someone@example.com) [deck](maws-artifact:5f0c7a52-0000-4000-8000-000000000001)');
      fireEvent.click(screen.getByRole('link', { name: 'web' }));
      expect(host.links).toEqual(['https://example.com/a']);
      for (const name of ['mail', 'deck']) {
        const link = screen.getByText(name).closest('[data-link-refused]')!;
        expect(link).not.toBeNull();
        expect(link.getAttribute('title')).toBeNull();
      }
      expect(view.container.querySelectorAll('[data-chip="path"]')).toHaveLength(0);
      expect(host.paths).toEqual([]);
      nothingOfTheApp();
    });
  });

  describe('on a surface that opens no path (C4’s page, desk-web)', () => {
    it('is refused with no destination, its title saying it opens in the app, an image’s path as well; a press does nothing', () => {
      const { host, onReference } = draw('[notes](/abs/notes.md) [rel](docs/notes.md) ![shot](/abs/shot.png)', {});
      for (const name of ['notes', 'rel', 'shot']) {
        const link = screen.getByText(name).closest('[data-link-refused]')!;
        expect(link).not.toBeNull();
        expect(link.getAttribute('title')).toBe(SHEET_WORDS.opensInApp);
        expect(link.getAttribute('href')).toBeNull();
        fireEvent.click(link);
      }
      expect(host.paths).toEqual([]);
      expect(host.links).toEqual([]);
      expect(onReference).not.toHaveBeenCalled();
      nothingOfTheApp();
    });

    it('still opens a link naming a reference in the card', () => {
      const { onReference } = draw('[the auth module](src/auth.ts)', {});
      fireEvent.click(screen.getByText('the auth module'));
      expect(onReference).toHaveBeenCalledWith(TEXT_REFERENCE);
    });
  });
});
