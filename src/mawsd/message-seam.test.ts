// The `message` kind's switch (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS2; M3's "What it
// proves", the seam's own suite): read once where the daemon builds the endpoint's extras, by H3's rule to the letter,
// with the empty mark in the daemon's profile directory that says the kind was on here once. M4: the words door each
// call of which loads the spine as an event, and answers a failure, never a throw, while the spine cannot be loaded.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpineRoot } from '../services/spine-root';
import type { WordsService } from '../services/words/service';
import { MESSAGE_STORE_DEFAULT_ON, MESSAGE_STORE_MARKER, messageExtras as extras, wordsDoor, type MessageSeamOwn } from './message-seam';

function spineOf(parts: { words?: Partial<WordsService> } | 'refused') {
  const ensure = vi.fn((reason: string) => {
    void reason;
    return parts === 'refused' ? Promise.reject(new Error('refused')) : Promise.resolve(parts as unknown as SpineRoot);
  });
  return { ensure };
}
/** The switch as the seam reads it, over a spine that must not be loaded: the door is checked on its own below. */
function messageExtras(own: Omit<MessageSeamOwn, 'spine'>, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { message?: { on: boolean } } {
  const spine = spineOf({});
  const made = extras({ ...own, spine }, env, log);
  expect(spine.ensure).not.toHaveBeenCalled();
  return made.message === undefined ? {} : { message: { on: made.message.on } };
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const profile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-message-seam-'));
  dirs.push(dir);
  return dir;
};
const marker = (at: string) => join(at, MESSAGE_STORE_MARKER);

describe('messageExtras', () => {
  it('hands nothing over and writes nothing where MAWS_MESSAGE_STORE is unset and the kind was never on here', () => {
    expect(MESSAGE_STORE_DEFAULT_ON).toBe(false);
    const at = profile();
    const log = vi.fn();
    expect(messageExtras({ profile: at }, {}, log)).toEqual({});
    expect(existsSync(marker(at))).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it('on `1` writes the mark, empty, and gives the kind on', () => {
    const at = profile();
    expect(messageExtras({ profile: at }, { MAWS_MESSAGE_STORE: '1' }, vi.fn())).toEqual({ message: { on: true } });
    expect(readFileSync(marker(at), 'utf8')).toBe('');
  });

  it('on `0`, or unset where the mark stands, gives the kind off, and writes no mark', () => {
    const fresh = profile();
    expect(messageExtras({ profile: fresh }, { MAWS_MESSAGE_STORE: '0' }, vi.fn())).toEqual({ message: { on: false } });
    expect(existsSync(marker(fresh))).toBe(false);
    const once = profile();
    messageExtras({ profile: once }, { MAWS_MESSAGE_STORE: '1' }, vi.fn());
    expect(messageExtras({ profile: once }, {}, vi.fn())).toEqual({ message: { on: false } });
    expect(messageExtras({ profile: once }, { MAWS_MESSAGE_STORE: '1' }, vi.fn())).toEqual({ message: { on: true } });
  });

  it('gives the kind off where the mark cannot be written, and says why by its code alone', () => {
    const at = join(profile(), 'no-such-profile'); // its directory is not there: the write fails
    const log = vi.fn();
    expect(messageExtras({ profile: at }, { MAWS_MESSAGE_STORE: '1' }, log)).toEqual({ message: { on: false } });
    expect(existsSync(marker(at))).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain('ENOENT');
    expect(log.mock.calls[0]![0]).not.toContain(at);
  });

  it('takes any other value as unset, and says so once', () => {
    const at = profile();
    const log = vi.fn();
    expect(messageExtras({ profile: at }, { MAWS_MESSAGE_STORE: 'yes' }, log)).toEqual({});
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain('MAWS_MESSAGE_STORE');
    writeFileSync(marker(at), '');
    expect(messageExtras({ profile: at }, { MAWS_MESSAGE_STORE: 'true' }, vi.fn())).toEqual({ message: { on: false } });
  });

  it('with the constant true, gives the kind on where the switch is unset, whether or not the mark is there', () => {
    const fresh = profile();
    expect(messageExtras({ profile: fresh, defaultOn: true }, {}, vi.fn())).toEqual({ message: { on: true } });
    expect(readFileSync(marker(fresh), 'utf8')).toBe(''); // and writes it, as `1` does
    const once = profile();
    writeFileSync(marker(once), '');
    expect(messageExtras({ profile: once, defaultOn: true }, {}, vi.fn())).toEqual({ message: { on: true } });
    expect(messageExtras({ profile: once, defaultOn: true }, { MAWS_MESSAGE_STORE: '0' }, vi.fn())).toEqual({ message: { on: false } });
  });
});

describe('wordsDoor (M4)', () => {
  it('hands the words service’s answers on as they are, each call loading the spine as an event', async () => {
    const words = {
      act: vi.fn(async () => ({ started: true as const, timedOut: false, code: 0, stdout: 'said\n' })),
      doorSet: vi.fn(async () => ({ is: 'set' as const, set: 1, acts: ['reply'], token: 't' })),
    };
    const spine = spineOf({ words });
    const door = wordsDoor(spine);
    const stands = () => true;
    expect(await door.doorSet()).toEqual({ is: 'set', set: 1, acts: ['reply'], token: 't' });
    expect(await door.act('{"v":1}', 't', stands)).toEqual({ started: true, timedOut: false, code: 0, stdout: 'said\n' });
    expect(words.act).toHaveBeenCalledWith('{"v":1}', 't', stands);
    expect(spine.ensure.mock.calls).toEqual([['event'], ['event']]);
  });

  it('answers a failure, never a throw, while the spine cannot be loaded, lacks the service, or the service throws', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    for (const spine of [spineOf('refused'), spineOf({}), spineOf({ words: { act: boom, doorSet: boom } })]) {
      const door = wordsDoor(spine);
      expect(await door.doorSet()).toEqual({ is: 'unknown' });
      expect(await door.act('{}', 't', () => true)).toEqual({ started: false });
    }
  });

  it('is the door the kind is given, made with no spine loaded', () => {
    const spine = spineOf({});
    const made = extras({ profile: profile(), spine }, { MAWS_MESSAGE_STORE: '1' }, vi.fn());
    expect(made.message?.on).toBe(true);
    expect(typeof made.message?.door.act).toBe('function');
    expect(spine.ensure).not.toHaveBeenCalled();
  });
});
