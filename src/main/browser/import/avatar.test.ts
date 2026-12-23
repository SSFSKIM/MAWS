// cua board #90 (its spec's "The avatar and the profile popover"): the Google profile picture read in place under the
// profile's admission, capped and never through a symlink, and made the 64 px PNG the record's avatar rides on.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { avatarPng, PICTURE_MAX_BYTES, readChromePicture, type AvatarImage } from './avatar';

describe('readChromePicture', () => {
  let root: string;
  let chrome: string;
  const picture = () => join(chrome, 'Default', 'Google Profile Picture.png');
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-cua90-avatar-')));
    chrome = join(root, 'Chrome');
    mkdirSync(join(chrome, 'Default'), { recursive: true });
    writeFileSync(join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1', gaia_picture_file_name: 'Google Profile Picture.png' } } } }));
    writeFileSync(picture(), 'picture');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('answers missing when the named file is gone', async () => {
    rmSync(picture());
    expect(await readChromePicture(chrome, 'Default')).toEqual({ ok: false, error: 'missing' });
  });

  it('refuses a picture over the cap, and one that is a symlink (O_NOFOLLOW), without reading it', async () => {
    writeFileSync(picture(), Buffer.alloc(PICTURE_MAX_BYTES + 1));
    expect(await readChromePicture(chrome, 'Default')).toEqual({ ok: false, error: 'tooLarge' });
    const elsewhere = join(root, 'elsewhere.png');
    writeFileSync(elsewhere, 'x');
    rmSync(picture());
    symlinkSync(elsewhere, picture());
    expect(await readChromePicture(chrome, 'Default')).toEqual({ ok: false, error: 'unreadable' });
  });

  it('refuses a profile directory whose real path left the Chrome folder (admitted())', async () => {
    const moved = join(root, 'moved-profile');
    renameSync(join(chrome, 'Default'), moved);
    symlinkSync(moved, join(chrome, 'Default'));
    expect(await readChromePicture(chrome, 'Default')).toEqual({ ok: false, error: 'unreadable' });
  });
});

// A stand-in for Electron's NativeImage that records what was asked of it.
function fakeImage(width: number, height: number, log: string[] = []): AvatarImage {
  return {
    isEmpty: () => width === 0 || height === 0,
    getSize: () => ({ width, height }),
    crop: (rect) => {
      log.push(`crop ${rect.x},${rect.y} ${rect.width}x${rect.height}`);
      return fakeImage(rect.width, rect.height, log);
    },
    resize: (options) => {
      log.push(`resize ${options.width}x${options.height} ${options.quality}`);
      return fakeImage(options.width, options.height, log);
    },
    toPNG: () => Buffer.from(`png ${width}x${height}`),
  };
}

describe('avatarPng', () => {
  it('crops a picture that is not square to its centred square first', () => {
    const log: string[] = [];
    avatarPng(Buffer.from('bytes'), () => fakeImage(120, 80, log));
    expect(log).toEqual(['crop 20,0 80x80', 'resize 64x64 best']);
    log.length = 0;
    avatarPng(Buffer.from('bytes'), () => fakeImage(80, 121, log));
    expect(log).toEqual(['crop 0,20 80x80', 'resize 64x64 best']);
  });

  it('answers null for bytes that decode to nothing', () => {
    expect(avatarPng(Buffer.from('not an image'), () => fakeImage(0, 0))).toBeNull();
  });
});
