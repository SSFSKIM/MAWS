import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { NO_ACTIONS, TranscriptProvider, turnFileLinks, useTranscriptContext, type TranscriptActions } from '../context';
import { openArtifactMention } from './Link';
import { Markdown } from './Markdown';
import { accessibleDescription } from '../../../test-support/accessible-text'; // ticket 815

afterEach(cleanup);

function renderWith(markdown: string, storeKey?: string, opts: { tab?: boolean } = {}) {
  const actions: TranscriptActions = {
    ...NO_ACTIONS, openExternal: vi.fn(), openFile: vi.fn(), openArtifact: vi.fn(), ...(opts.tab !== false && { openArtifactTab: vi.fn() }),
  };
  function WithActions() {
    const context = useTranscriptContext();
    return (
      <TranscriptProvider value={{ ...context, actions, ...(storeKey !== undefined && { storeKey }) }}>
        <Markdown markdown={markdown} live={false} />
      </TranscriptProvider>
    );
  }
  const view = render(<WithActions />);
  return { actions, container: view.container };
}

describe('markdown links and images', () => {
  it('a web link opens externally through the action, never by navigation', () => {
    const { actions } = renderWith('See [the docs](https://example.com/docs).');
    const link = screen.getByRole('link', { name: 'the docs' });
    expect([link.getAttribute('title'), accessibleDescription(link)]).toEqual([null, 'https://example.com/docs']); // ticket 815: its address the tip
    const click = fireEvent.click(link);
    expect(click).toBe(false); // default prevented
    expect(actions.openExternal).toHaveBeenCalledWith('https://example.com/docs', null);
  });

  // UX wave U6b-4b (R3, decision 13): ⌘ reaches the opener as a third argument, so a loopback link of a session on this
  // Mac can open in the system browser; a plain click passes none, as before
  it('a ⌘-click on a web link asks the opener for the system browser; a plain click asks nothing more', () => {
    const session = 'TestMachineRef00000000/app-web';
    const { actions } = renderWith('Running at [localhost:5173](http://localhost:5173/).', session);
    const link = screen.getByRole('link', { name: 'localhost:5173' });
    fireEvent.click(link, { metaKey: true });
    fireEvent.click(link);
    expect(vi.mocked(actions.openExternal).mock.calls).toEqual([['http://localhost:5173/', session, { external: true }], ['http://localhost:5173/', session]]);
  });

  it('a scheme-less link is a path chip that opens the file, with a line when the path names one', () => {
    const { actions } = renderWith('Open [x.ts](src/renderer/x.ts) and [y](src/y.ts#L42).');
    fireEvent.click(screen.getByRole('button', { name: 'x.ts' }));
    expect(actions.openFile).toHaveBeenCalledWith('src/renderer/x.ts', undefined, null, { main: false });
    fireEvent.click(screen.getByRole('button', { name: 'y' }));
    expect(actions.openFile).toHaveBeenCalledWith('src/y.ts', 42, null, { main: false });
  });

  // A range or a column after the line, as agents and editors write them: the file opens at the first line named
  it('a path link naming a line range or a column opens the file at its first line', () => {
    const forms = ['#L42-L50', '#L42-50', '#L42C3', '#L42C3-L50C7', ':42-50', ':42:3'];
    const { actions } = renderWith(forms.map((form, i) => `[f${i}](src/f${i}.ts${form})`).join(' '));
    forms.forEach((_, i) => fireEvent.click(screen.getByRole('button', { name: `f${i}` })));
    expect(vi.mocked(actions.openFile).mock.calls).toEqual(forms.map((_, i) => [`src/f${i}.ts`, 42, null, { main: false }]));
  });

  // UX wave U6b-4b (R1, L1): where the window turned the form on, an inline `file:` link with an empty host is the path
  // link of its rest: the same line, the same session, and ⌘ for the main area; a `file:` link with a host is its text
  it('a file: link with no host is the path link of its path, with its line; ⌘-click asks for the main area', () => {
    turnFileLinks(true);
    try {
      const { actions } = renderWith('Open [x.ts](file:///work/x.ts#L12), [y](FILE:///work/y.ts:7), [l](file://localhost/work/l.ts) and [h](file://host/work/h.ts).', 'app-local-session');
      const link = screen.getByRole('button', { name: 'x.ts' });
      expect([link.dataset.chip, accessibleDescription(link)]).toEqual(['path', '/work/x.ts']);
      fireEvent.click(link);
      fireEvent.click(screen.getByRole('button', { name: 'y' }), { metaKey: true });
      fireEvent.click(screen.getByRole('button', { name: 'l' }));
      expect(vi.mocked(actions.openFile).mock.calls).toEqual([['/work/x.ts', 12, 'app-local-session', { main: false }], ['/work/y.ts', 7, 'app-local-session', { main: true }], ['/work/l.ts', undefined, 'app-local-session', { main: false }]]);
      expect(screen.queryByRole('button', { name: 'h' })).toBeNull();
      expect(screen.getByText('h').closest('[data-chip], a')).toBeNull();
    } finally {
      turnFileLinks(false);
    }
  });

  // The owner's report (files agents link do not open when pressed): the chip of an image whose source is a path is
  // pressed as that path's link is, through the same openFile with the row's session and ⌘ for the main area; it stays a
  // chip, now a button. A web address's chip opens nothing.
  it('an image chip of a path opens the file as its path link does; a web image’s chip opens nothing', () => {
    const session = 'app-local-session';
    const { container, actions } = renderWith('![shot](/abs/a.png), ![alt](name.png) and ![web](https://example.com/d.png)', session);
    const [shot, alt, web] = [...container.querySelectorAll<HTMLElement>('[data-chip="image"]')];
    expect([shot.tagName, shot.getAttribute('type'), shot.className, shot.dataset.path, alt.dataset.path]).toEqual(['BUTTON', 'button', 'transcript-chip', '/abs/a.png', 'name.png']);
    fireEvent.click(shot);
    fireEvent.click(alt, { metaKey: true });
    expect(vi.mocked(actions.openFile).mock.calls).toEqual([['/abs/a.png', undefined, session, { main: false }], ['name.png', undefined, session, { main: true }]]);
    expect([web.tagName, web.dataset.path]).toEqual(['SPAN', undefined]);
    fireEvent.click(web);
    expect(actions.openFile).toHaveBeenCalledTimes(2);
    expect(actions.openExternal).not.toHaveBeenCalled();
  });

  it('an image chip inside a path link opens the image alone, by a click and by the keyboard', () => {
    const { container, actions } = renderWith('[![shot](/abs/a.png)](src/x.ts)');
    const image = container.querySelector<HTMLElement>('button[data-chip="image"]')!;
    fireEvent.click(image);
    fireEvent.keyDown(image, { key: 'Enter' });
    fireEvent.keyDown(image, { key: ' ' });
    expect(vi.mocked(actions.openFile).mock.calls).toEqual([['/abs/a.png', undefined, null, { main: false }]]);
  });

  it('an inline data image renders as an image', () => {
    const { container } = renderWith('![dot](data:image/png;base64,iVBORw0KGgo=)');
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  // P3-F wave S (F14, the owner's obs 2): an artifact the agent names opens in MAWS with a click
  describe('an artifact link (maws-artifact:<id>)', () => {
    const ARTIFACT = '0b4f3c1e-6a2d-4c8e-9f1a-2b3c4d5e6f70';
    const SESSION = 'app-links' as AppSessionId;

    it('is a chip whose click opens the artifact in the row session’s panel, and whose ⌘-click opens its main tab', () => {
      const { actions } = renderWith(`See [the plan](maws-artifact:${ARTIFACT}).`, SESSION);
      const chip = screen.getByRole('button', { name: 'the plan' });
      fireEvent.click(chip);
      expect(actions.openArtifact).toHaveBeenCalledWith(SESSION, ARTIFACT);
      expect(actions.openArtifactTab).not.toHaveBeenCalled();
      fireEvent.click(chip, { metaKey: true });
      expect(actions.openArtifactTab).toHaveBeenCalledWith(ARTIFACT);
      expect(actions.openArtifact).toHaveBeenCalledTimes(1);
    });

    // decision 8: Enter and Space are a click on the link, so whatever handles the click handles the key; a held key opens
    // once; ⌘Enter is a ⌘-click
    it('opens on Enter and on Space as a click does, once for a held key, and in its main tab on ⌘Enter', () => {
      const { actions } = renderWith(`See [the plan](maws-artifact:${ARTIFACT}).`, SESSION);
      const link = screen.getByRole('button', { name: 'the plan' });
      link.focus();
      expect(fireEvent.keyDown(link, { key: 'Enter' }), 'Enter: default prevented').toBe(false);
      expect(fireEvent.keyDown(link, { key: ' ' }), 'Space: default prevented, so the transcript does not scroll').toBe(false);
      expect(vi.mocked(actions.openArtifact).mock.calls).toEqual([[SESSION, ARTIFACT], [SESSION, ARTIFACT]]);
      expect(fireEvent.keyDown(link, { key: 'Enter', repeat: true }), 'a repeat: default prevented').toBe(false);
      expect(fireEvent.keyDown(link, { key: ' ', repeat: true })).toBe(false);
      expect(actions.openArtifact).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(link, { key: 'Enter', metaKey: true });
      expect(vi.mocked(actions.openArtifactTab!).mock.calls).toEqual([[ARTIFACT]]);
      expect(fireEvent.keyDown(link, { key: 'a' }), 'another key is left alone').toBe(true);
      expect(actions.openArtifact).toHaveBeenCalledTimes(2);
    });

    // decision 8, first clause (the adversarial review's first finding): the keymap's dispatcher listens on the window in
    // the capture phase and prevents the default of a key it ran a binding for, without stopping it; the link then
    // leaves the key alone, so an app chord on Enter or Space does not also open the focused link
    it('leaves alone a key an earlier listener consumed, and opens on the same key once none does', () => {
      const { actions } = renderWith(`See [the plan](maws-artifact:${ARTIFACT}).`, SESSION);
      const link = screen.getByRole('button', { name: 'the plan' });
      const clicks = vi.fn();
      link.addEventListener('click', clicks);
      const consume = (event: KeyboardEvent) => event.preventDefault();
      window.addEventListener('keydown', consume, true);
      try {
        for (const key of [{ key: 'Enter' }, { key: ' ' }, { key: 'Enter', metaKey: true }]) fireEvent.keyDown(link, key);
        expect(clicks).not.toHaveBeenCalled();
        expect(actions.openArtifact).not.toHaveBeenCalled();
        expect(actions.openArtifactTab).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', consume, true);
      }
      for (const key of [{ key: 'Enter' }, { key: ' ' }, { key: 'Enter', metaKey: true }]) fireEvent.keyDown(link, key);
      expect(clicks).toHaveBeenCalledTimes(3);
      expect(actions.openArtifact).toHaveBeenCalledTimes(2);
      expect(actions.openArtifactTab).toHaveBeenCalledTimes(1);
    });

    // decision 12: a click that ends a selection touching the link opens nothing; a plain click, and the keyboard
    // whatever is selected, open
    it('opens nothing on a click that ends a selection in its text; a plain click and the keyboard open', () => {
      const { actions } = renderWith(`See [the long plan](maws-artifact:${ARTIFACT}).`, SESSION);
      const link = screen.getByRole('button', { name: 'the long plan' });
      const selection = document.getSelection()!;
      const range = document.createRange();
      range.setStart(link.firstChild!, 2);
      range.setEnd(link.firstChild!, 6);
      selection.removeAllRanges();
      selection.addRange(range);
      try {
        expect(selection.isCollapsed).toBe(false);
        fireEvent.click(link, { detail: 1 });
        expect(actions.openArtifact, 'the click that ends a drag').not.toHaveBeenCalled();
        fireEvent.keyDown(link, { key: 'Enter' });
        expect(actions.openArtifact, 'the keyboard').toHaveBeenCalledTimes(1);
        // a selection elsewhere in the page does not hold the link's click
        const other = document.body.appendChild(document.createElement('p'));
        other.textContent = 'words elsewhere';
        const elsewhere = document.createRange();
        elsewhere.selectNodeContents(other);
        selection.removeAllRanges();
        selection.addRange(elsewhere);
        fireEvent.click(link, { detail: 1 });
        other.remove();
        expect(actions.openArtifact, 'a selection elsewhere').toHaveBeenCalledTimes(2);
        selection.removeAllRanges();
        fireEvent.click(link, { detail: 1 });
        expect(actions.openArtifact, 'a plain click').toHaveBeenCalledTimes(3);
      } finally {
        selection.removeAllRanges();
      }
    });

    // P3-F wave S (F14 review 2): where nothing can open it (the desk's actions, a mount with no main tab to give), the
    // link is its text, as before the scheme was kept
    it('with no openArtifactTab action is its text, never a chip that does nothing', () => {
      const { container, actions } = renderWith(`See [the plan](maws-artifact:${ARTIFACT}).`, SESSION, { tab: false });
      expect(container.querySelector('button, a, [role="button"]')).toBeNull();
      expect(actions.openArtifact).not.toHaveBeenCalled();
      expect(container.textContent).toContain('See the plan.');
    });
  });
});

// UX wave U6d (Interfaces §F): the one rule both click sites call, the transcript's link and a mod surface's capture
describe('openArtifactMention', () => {
  const ARTIFACT = '0b4f3c1e-6a2d-4c8e-9f1a-2b3c4d5e6f70';
  const SESSION = 'app-links' as AppSessionId;
  const REMOTE = 'OtherMachineRef0000000/session-r' as AppSessionId;
  const actionsWith = (shown: boolean | undefined) => ({
    ...NO_ACTIONS, openArtifact: vi.fn(), openArtifactTab: vi.fn(), ...(shown !== undefined && { showOpenArtifactTab: vi.fn(() => shown) }),
  });

  it('with no session opens the main tab, ⌘ or not, and asks nothing of an open tab', () => {
    const actions = actionsWith(true);
    openArtifactMention(actions, null, { artifactId: ARTIFACT }, false);
    openArtifactMention(actions, null, { artifactId: ARTIFACT, at: { tab: 't2' } }, true);
    expect(actions.openArtifactTab.mock.calls).toEqual([[ARTIFACT], [ARTIFACT, { tab: 't2' }]]);
    expect(actions.showOpenArtifactTab).not.toHaveBeenCalled();
    expect(actions.openArtifact).not.toHaveBeenCalled();
  });

  it('with ⌘ opens the main tab, on the session’s machine when its id is an address', () => {
    const actions = actionsWith(false);
    openArtifactMention(actions, SESSION, { artifactId: ARTIFACT }, true);
    openArtifactMention(actions, REMOTE, { artifactId: ARTIFACT, at: { slide: 's1' } }, true);
    expect(actions.openArtifactTab.mock.calls).toEqual([[ARTIFACT], [ARTIFACT, { slide: 's1' }, 'OtherMachineRef0000000']]);
    expect(actions.showOpenArtifactTab).not.toHaveBeenCalled();
  });

  it('without ⌘ shows the open main tab when there is one, else opens beside the chat; a mount without the action opens beside the chat', () => {
    const shown = actionsWith(true);
    openArtifactMention(shown, REMOTE, { artifactId: ARTIFACT, at: { block: 'b7' } }, false);
    expect(vi.mocked(shown.showOpenArtifactTab!).mock.calls).toEqual([[REMOTE, ARTIFACT, { block: 'b7' }]]);
    expect(shown.openArtifact).not.toHaveBeenCalled();
    for (const actions of [actionsWith(false), actionsWith(undefined)]) {
      openArtifactMention(actions, SESSION, { artifactId: ARTIFACT }, false);
      openArtifactMention(actions, SESSION, { artifactId: ARTIFACT, at: { version: 2 } }, false);
      expect(actions.openArtifact.mock.calls).toEqual([[SESSION, ARTIFACT], [SESSION, ARTIFACT, undefined, { version: 2 }]]);
      expect(actions.openArtifactTab).not.toHaveBeenCalled();
    }
  });
});
