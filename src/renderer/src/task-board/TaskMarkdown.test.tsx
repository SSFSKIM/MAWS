// A task's body as Markdown under the sheet's link policy (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md
// P14, B.e): a web link goes to the host with its host drawn beside it, every other link does nothing, the app's own
// link handling included, and raw HTML the board does not take is its text.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_ACTIONS, setHostActions, type TranscriptActions } from '../transcript/view/context';
import { TaskMarkdown } from './TaskMarkdown';

describe('TaskMarkdown', () => {
  const app: TranscriptActions = { ...NO_ACTIONS, openExternal: vi.fn(), openFile: vi.fn(), openArtifact: vi.fn(), openArtifactTab: vi.fn(), showOpenArtifactTab: vi.fn(() => false) };
  beforeEach(() => setHostActions(app)); // the app's own actions, which no task's link may reach
  afterEach(() => {
    cleanup();
    setHostActions(NO_ACTIONS);
    vi.clearAllMocks();
  });

  const draw = (markdown: string) => {
    const links: string[] = [];
    const view = render(<TaskMarkdown markdown={markdown} host={{ openLink: (url) => void links.push(url) }} />);
    return { links, view };
  };

  it('sends a web link to the host and draws its host beside it, in the parser’s ASCII form', () => {
    const { links, view } = draw('Open [the console](https://console.harbour-office.example/login) and [this](https://exämple.com/x).');
    fireEvent.click(screen.getByRole('link', { name: 'the console' }));
    expect(links).toEqual(['https://console.harbour-office.example/login']);
    expect([...view.container.querySelectorAll('[data-link-host]')].map((element) => element.textContent)).toEqual(['(console.harbour-office.example)', '(xn--exmple-cua.com)']);
    for (const action of [app.openExternal, app.openFile, app.openArtifact, app.openArtifactTab]) expect(action).not.toHaveBeenCalled();
  });

  it('refuses a mailto: and a path link, and a javascript: one is its text alone: no destination, and nothing happens on a click', () => {
    const { links, view } = draw('[mail](mailto:someone@example.com) [script](javascript:alert(1)) [file](docs/notes.md)');
    for (const name of ['mail', 'file']) expect(screen.getByText(name).closest('[data-link-refused]')).not.toBeNull();
    expect(screen.getByText(/script/).closest('a')).toBeNull(); // the transcript's gate reduced it to its words
    for (const name of ['mail', 'file']) fireEvent.click(screen.getByText(name));
    fireEvent.click(screen.getByText(/script/));
    expect(view.container.querySelectorAll('[href]')).toHaveLength(0);
    expect(view.container.querySelectorAll('[data-link-host]')).toHaveLength(0);
    expect(links).toEqual([]);
    for (const action of [app.openExternal, app.openFile]) expect(action).not.toHaveBeenCalled();
  });

  it('draws raw HTML the board does not take as its text, and loads no remote image', () => {
    // B7's M6: a pair of a listed tag with no attribute but `style` is drawn as its element (TaskMarkdown.html.test.tsx)
    const { view } = draw('<b class="x">bold</b> and **strong** ![shot](https://example.com/x.png)');
    expect(view.container.querySelector('b')).toBeNull();
    expect(view.container.textContent).toContain('<b class="x">bold</b>');
    expect(screen.getByText('strong')).toBeTruthy();
    expect(view.container.querySelector('img[src^="https:"]')).toBeNull();
  });
});
