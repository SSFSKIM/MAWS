import { describe, expect, it, vi } from 'vitest';
import { NativeMenus, toNodes } from '../bookmarks/menu';
import type { LoadedAction } from './actions';
import { actionMenu, puzzleMenu } from './menu';

const PROBE = 'nenbjdahllkkbfanbpfmmdacjencdfpg';
const PLAIN = 'ofmpefonpiifpjlopbcacdiahhnegimn';
const loaded = (extensionId: string, name: string, more: Partial<LoadedAction> = {}): LoadedAction => ({
  extensionId, name, title: name, hasPopup: false, hasOptions: false, popupUrl: null, optionsUrl: null, iconPath: null, path: '/ext', ...more,
});
const probe = loaded(PROBE, 'MAWS probe extension', { title: 'MAWS probe', hasPopup: true, hasOptions: true });
const plain = loaded(PLAIN, 'Plain');

function handlers() {
  return { open: vi.fn(), options: vi.fn(), manage: vi.fn() };
}

describe('the puzzle menu', () => {
  it('each item does what its button and menu do, through the seam by id path', () => {
    const on = handlers();
    const menus = new NativeMenus({ e2e: true });
    const present = () => menus.present(puzzleMenu([probe, plain], on), { window: {} as never, x: 0, y: 0 });
    present();
    expect(menus.seam.pick([`action:${PROBE}`])).toBe(true);
    present();
    expect(menus.seam.pick([`action:${PLAIN}`])).toBe(false);
    expect(menus.seam.pick(['options', `options:${PROBE}`])).toBe(true);
    present();
    expect(menus.seam.pick(['manage'])).toBe(true);
    expect(on.open).toHaveBeenCalledWith(PROBE);
    expect(on.options).toHaveBeenCalledWith(PROBE);
    expect(on.manage).toHaveBeenCalledTimes(1);
  });
});

describe('an action\'s context menu', () => {
  it('puts the background failure first and disabled, including an extension that declares a popup', () => {
    const failed = { ...probe, inert: 'Loaded · background failed: unsupported API' };
    expect(toNodes(actionMenu(failed, handlers()))[0]).toEqual({ id: 'inert', label: failed.inert, enabled: false });
    const menus = new NativeMenus({ e2e: true });
    const on = handlers();
    menus.present(puzzleMenu([failed], on), { window: {} as never, x: 0, y: 0 });
    expect(menus.seam.pick([`action:${PROBE}`])).toBe(false);
    expect(on.open).not.toHaveBeenCalled();
  });
});
