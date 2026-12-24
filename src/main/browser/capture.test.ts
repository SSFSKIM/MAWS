import { describe, expect, it, vi } from 'vitest';
import { CommandFailure } from '../ipc/router';
import type { CropImage } from './comment/crop';
import { captureTabView, copyTabScreenshot, type CaptureTarget } from './capture';

// A NativeImage as the encoder reads it, of the given size.
function image(width: number, height: number): CropImage {
  return {
    isEmpty: () => width === 0 || height === 0,
    getSize: () => ({ width, height }),
    resize: (options) => image(options.width, options.height),
    toPNG: () => Buffer.alloc(12, 1),
    toJPEG: () => Buffer.alloc(6, 2),
  };
}

describe('captureTabView (P3-G §D4.1): browser.view.capture for a tab this window holds', () => {
  const win = { id: 1 };
  const other = { id: 2 };
  const target = (overrides: Partial<CaptureTarget> = {}): CaptureTarget => ({
    tabId: 'b_0123456789ab',
    window: win,
    shown: true,
    contents: { isDestroyed: () => false, capturePage: async () => image(1600, 1200) },
    ...overrides,
  });

  const contents = (capturePage: () => Promise<CropImage>) => ({ isDestroyed: () => false, capturePage });

  it('captures the whole view (no rect) and answers the encoded still', async () => {
    const asked: unknown[][] = [];
    const answer = await captureTabView(
      target({
        contents: contents(async (...args: unknown[]) => {
          asked.push(args);
          return image(1600, 1200);
        }),
      }),
      win,
    );
    expect(asked).toEqual([[]]);
    expect(answer).toEqual({ image: expect.objectContaining({ mediaType: 'image/png', width: 1568, height: 1176 }) });
  });

  it('refuses a tab placed in another window, or in none, and a sender with no app window', async () => {
    await expect(captureTabView(target({ window: other }), win)).rejects.toBeInstanceOf(CommandFailure);
    await expect(captureTabView(target({ window: null }), win)).rejects.toMatchObject({ error: { code: 'invalid_input' } });
    await expect(captureTabView(target(), null)).rejects.toBeInstanceOf(CommandFailure);
  });
});

// U12a (the UX wave's U12, l9-browser-delivery-06; Interfaces §D, §K): Copy screenshot, the view at device pixels written
// to the clipboard whole, for the window the tab is placed in only
describe('copyTabScreenshot (U12a): browser.view.copyScreenshot for a tab this window holds', () => {
  const win = { id: 1 };
  const target = (overrides: Partial<CaptureTarget> = {}): CaptureTarget => ({
    tabId: 'b_0123456789ab',
    window: win,
    shown: true,
    contents: { isDestroyed: () => false, capturePage: async () => image(3200, 2400) },
    ...overrides,
  });
  const contents = (capturePage: () => Promise<CropImage>) => ({ isDestroyed: () => false, capturePage });

  it('captures the whole view (no rect) and writes that image, uncapped, once', async () => {
    const asked: unknown[][] = [];
    const captured = image(3200, 2400); // larger than the comment crop's 1568: the clipboard takes it as it is
    const write = vi.fn<(image: CropImage) => Promise<void>>(async () => {});
    const answer = await copyTabScreenshot(
      target({
        contents: contents(async (...args: unknown[]) => {
          asked.push(args);
          return captured;
        }),
      }),
      win,
      write,
    );
    expect(asked).toEqual([[]]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![0]).toBe(captured);
    expect(answer).toEqual({ copied: true });
  });

  it('answers copied: false and writes nothing for a tab not on show, no live view, an empty image, a failed capture or write', async () => {
    const write = vi.fn<(image: CropImage) => Promise<void>>(async () => {});
    const never = contents(() => Promise.reject(new Error('should not capture')));
    expect(await copyTabScreenshot(target({ shown: false, contents: never }), win, write)).toEqual({ copied: false });
    expect(await copyTabScreenshot(target({ contents: null }), win, write)).toEqual({ copied: false });
    expect(await copyTabScreenshot(target({ contents: { isDestroyed: () => true, capturePage: async () => image(10, 10) } }), win, write)).toEqual({ copied: false });
    expect(await copyTabScreenshot(target({ contents: contents(async () => image(0, 0)) }), win, write)).toEqual({ copied: false });
    expect(await copyTabScreenshot(target({ contents: contents(() => Promise.reject(new Error('gone'))) }), win, write)).toEqual({ copied: false });
    expect(write).not.toHaveBeenCalled();
    const failing = vi.fn<(image: CropImage) => Promise<void>>(() => Promise.reject(new Error('clipboard unavailable')));
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await copyTabScreenshot(target(), win, failing)).toEqual({ copied: false });
      expect(warned).toHaveBeenCalledWith('[browser] writing the screenshot to the clipboard failed:', 'clipboard unavailable');
    } finally {
      warned.mockRestore();
    }
  });
});
