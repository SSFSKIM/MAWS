// The pictures under a message to the person: which of its links are read at all, and what is drawn of them. The read
// itself is tools/code/picture-file.test.ts's.
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageView } from '../../../owner/view/Message';
import { assistantPresentation } from '../../../owner/to-human/Presenter';
import { Disclosures, NO_ACTIONS, TranscriptProvider, turnFileLinks, type TranscriptContextValue } from '../context';
import { body } from '../rows/Row';
import type { Row } from '../../model/rows';
import { forgetPictures, PicturesOf } from './pictures';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const readPicture = vi.fn<(session: string, path: string) => Promise<string | null>>();
const openFile = vi.fn();

// The size a source is found to have, as the browser says it once it is decoded
class Decoded {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 1600;
  naturalHeight = 900;
  set src(src: string) {
    queueMicrotask(() => (src === PNG ? this.onload : this.onerror)?.());
  }
}

beforeEach(() => {
  vi.stubGlobal('Image', Decoded);
  turnFileLinks(true);
  readPicture.mockReset().mockResolvedValue(PNG);
  openFile.mockReset();
});
afterEach(() => {
  cleanup();
  forgetPictures();
  turnFileLinks(false);
  vi.unstubAllGlobals();
});

function draw(drawing: ReactNode, row: string | null = 'row-1') {
  const value: TranscriptContextValue = { storeKey: 'app-1', variant: 'session', actions: { ...NO_ACTIONS, readPicture, openFile }, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't' };
  return render(<TranscriptProvider value={value}><PicturesOf value={row}>{drawing}</PicturesOf></TranscriptProvider>).container;
}
const asked = () => readPicture.mock.calls.map(([, path]) => path);
const drawnIn = (root: HTMLElement) => [...root.querySelectorAll('[data-picture]')].map((picture) => picture.getAttribute('data-picture'));
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

describe('the pictures a message links', () => {
  it('are drawn under it at a bounded height in their proportions, its links kept, and a press opens the file', async () => {
    const root = draw(<MessageView text={'The chart: [chart](/work/out/chart.png), ![map](</work/out/my map.jpg>) and [again](/work/out/chart.png).'} />);
    await waitFor(() => expect(drawnIn(root)).toEqual(['/work/out/chart.png', '/work/out/my map.jpg']));
    const picture = root.querySelector<HTMLElement>('[data-picture]')!;
    expect(picture.style).toMatchObject({ width: '640px', aspectRatio: '1600 / 900' });
    expect(root.querySelectorAll('[data-chip]')).toHaveLength(3);
    fireEvent.click(picture);
    expect(openFile).toHaveBeenCalledWith('/work/out/chart.png', undefined, 'app-1', { main: false });
  });

  it('are none of what is no local picture: a web address, a path of no folder, code, another file', async () => {
    const root = draw(<MessageView text={'![w](https://example.com/w.png) [r](out/r.png) `/work/a.png` [d](/work/notes.md)\n\n```\n![c](/work/c.png)\n```'} />);
    await settled();
    expect(asked()).toEqual([]);
    expect(drawnIn(root)).toEqual([]);
    expect(root.querySelector('img')).toBeNull();
  });

  it('leave the message as it is where the file cannot be read or drawn', async () => {
    readPicture.mockImplementation(async (_, path) => (path.includes('gone') ? null : 'data:image/png;base64,AAAA'));
    const root = draw(<MessageView text="[gone](/work/gone.png) and [broken](/work/broken.png)" />);
    await waitFor(() => expect(asked()).toHaveLength(2));
    await settled();
    expect(root.querySelector('.transcript-pictures')).toBeNull();
    expect(root.querySelectorAll('[data-chip="path"]')).toHaveLength(2);
  });

  it('are drawn once the transcript file holds the message, which is a moment after it is shown', async () => {
    readPicture.mockResolvedValueOnce(null);
    const root = draw(<MessageView text="[chart](/elsewhere/chart.png)" />);
    await waitFor(() => expect(drawnIn(root)).toEqual(['/elsewhere/chart.png']), { timeout: 5000 });
  });

  it('come from the message in a text and not from the words around it', async () => {
    const text = 'I drew [a draft](/work/draft.png).\n\n<message>\nHere it is: [the chart](/work/chart.png)\n</message>';
    const root = draw(assistantPresentation(text)!.render({ live: false }));
    await waitFor(() => expect(drawnIn(root)).toEqual(['/work/chart.png']));
    expect(asked()).toEqual(['/work/chart.png']);
  });

  it('are not read for words outside a whole message, and are read once for a row drawn again', async () => {
    draw(<MessageView text="[chart](/work/chart.png)" />, null);
    await settled();
    expect(asked()).toEqual([]);
    cleanup();
    const first = draw(<MessageView text="[chart](/work/chart.png)" />);
    await waitFor(() => expect(drawnIn(first)).toHaveLength(1));
    cleanup();
    expect(drawnIn(draw(<MessageView text="[chart](/work/chart.png)" />)), 'in the first frame').toHaveLength(1);
    expect(asked()).toHaveLength(1);
  });
});

describe('a subagent’s message', () => {
  it('names the subagent, which a press opens, and shows its picture', async () => {
    const openSubagent = vi.fn();
    const agent = { taskId: 'a1', agentId: 'a1', toolUseId: null, name: 'Draw the chart', glyph: 0, kind: 'agent', subagentType: null };
    const row = { id: 'relayed:e1', turnId: null, at: '2026-12-24T10:00:00.000Z', kind: 'relayed', direction: 'from', task: 'Draw the chart', agent, text: '[chart](/work/chart.png)' } as unknown as Row;
    const value: TranscriptContextValue = { storeKey: 'app-1', variant: 'session', actions: { ...NO_ACTIONS, readPicture, openSubagent }, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't' };
    const root = render(<TranscriptProvider value={value}><PicturesOf value={row.id}>{body(row)}</PicturesOf></TranscriptProvider>).container;
    fireEvent.click([...root.querySelectorAll('button')].find((button) => button.textContent === 'Draw the chart')!);
    expect(openSubagent).toHaveBeenCalledWith(agent);
    await waitFor(() => expect(drawnIn(root)).toEqual(['/work/chart.png']));
  });
});
