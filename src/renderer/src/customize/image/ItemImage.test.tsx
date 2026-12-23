// UX wave U11c M1 (docs/doperpowers/plans/2026-11-14-ux-wave-U11c-customize.md, §C; C6, C7): the one image of every row
// and card. The directory's icon is drawn only as an image of the image data main answers; any other answer, a miss or
// a failed read keeps the tile.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandName, PreloadBridge } from '@shared/ipc/schema';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { ItemImage } from './ItemImage';

const ICON = `https://api.anthropic.com/api/directory/plugin-icons/${'0a'.repeat(32)}/256.png`;
const PNG_DATA = 'data:image/png;base64,iVBORw0KGgo=';

let asked: string[];
let answer: (url: string) => Promise<{ ok: true; value: { dataUrl: string | null } } | { ok: false; error: { code: 'internal'; message: string } }>;

beforeEach(() => {
  asked = [];
  answer = async () => ({ ok: true, value: { dataUrl: PNG_DATA } });
  window.maws = {
    localMachine: TEST_MACHINE,
    invoke: (async (name: CommandName, input: unknown) => {
      if (name !== 'catalog.icon') throw new Error(`unexpected ${name}`);
      const { url } = input as { url: string };
      asked.push(url);
      return answer(url);
    }) as PreloadBridge['invoke'],
    on: (() => () => {}) as PreloadBridge['on'],
    pathForFile: () => '',
  } as PreloadBridge;
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

const draw = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ItemImage kind="plugin" seed="berth-notes" iconUrl={ICON} size="row" />
    </QueryClientProvider>,
  );
const image = () => document.querySelector<HTMLElement>('[data-item-image]')!;

describe('the item’s image', () => {
  it('keeps the tile when main answers no icon, when the read fails, and when the answer is not image data', async () => {
    for (const next of [
      async () => ({ ok: true as const, value: { dataUrl: null } }),
      async () => ({ ok: false as const, error: { code: 'internal' as const, message: 'no' } }),
      async () => ({ ok: true as const, value: { dataUrl: 'https://evil.example/x.png' } }),
    ]) {
      asked = [];
      answer = next;
      draw();
      await waitFor(() => expect(asked).toEqual([ICON]));
      await act(async () => {});
      expect(image().getAttribute('data-item-image')).toBe('tile');
      expect(image().querySelector('img')).toBeNull();
      cleanup();
    }
  });

  it('an SVG icon is only an image of its data: its script and external reference neither run nor load', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="window.__itemIconRan=1"><script>window.__itemIconRan=1</script><image href="https://evil.example/x.png" width="10" height="10"/></svg>';
    const hostile = `data:image/svg+xml;base64,${btoa(svg)}`;
    answer = async () => ({ ok: true, value: { dataUrl: hostile } });
    const fetched = vi.spyOn(window, 'fetch');
    draw();
    await waitFor(() => expect(image().getAttribute('data-item-image')).toBe('icon'));
    expect(image().querySelector('img')!.getAttribute('src')).toBe(hostile);
    expect(image().querySelectorAll('svg, script, object, embed, iframe, image')).toHaveLength(0);
    expect((window as { __itemIconRan?: number }).__itemIconRan).toBeUndefined();
    expect(fetched).not.toHaveBeenCalled();
    fetched.mockRestore();
  });
});
