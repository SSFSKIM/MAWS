import { describe, expect, it, vi } from 'vitest';
import type { ContextMenuParams } from 'electron';
import type { BrowserTab } from '@shared/browser/tab';
import { commentMenuExtra } from './menu';

vi.mock('electron', () => ({ clipboard: {}, Menu: {} }));

const params = { x: 250, y: 125, linkURL: '', srcURL: '', mediaType: 'none', isEditable: false, selectionText: '', editFlags: {} } as unknown as ContextMenuParams;
const tab = (over: Partial<BrowserTab> = {}) => ({ tabId: 'b_aaaaaaaaaaaa', control: 'idle', suspended: false, loadError: null, crashed: null, zoom: 1, canGoBack: false, canGoForward: false, ...over }) as BrowserTab;

describe('the context menu\'s Comment (Design §7)', () => {
  it('reads the page\'s zoom at click time through the resolver, the tab\'s mirror when the page has none', () => {
    const pickAt = vi.fn();
    let live: number | undefined = 1.5;
    const zoomOf = vi.fn(() => live);
    const [item] = commentMenuExtra(pickAt, zoomOf)(params, tab({ zoom: 1.25 }));
    expect(zoomOf).not.toHaveBeenCalled(); // not at popup time
    (item.click as () => void)();
    expect(zoomOf).toHaveBeenCalledExactlyOnceWith('b_aaaaaaaaaaaa');
    expect(pickAt).toHaveBeenLastCalledWith('b_aaaaaaaaaaaa', 250 / 1.5, 125 / 1.5);
    live = undefined;
    (item.click as () => void)();
    expect(pickAt).toHaveBeenLastCalledWith('b_aaaaaaaaaaaa', 200, 100);
  });
});
