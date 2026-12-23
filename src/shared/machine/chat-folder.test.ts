import { describe, expect, it } from 'vitest';
import { awaitedChatFolder, awaitsChatFolder, inChatFolder } from './chat-folder';
import { coversHome } from './machine-home';

const HOME = '/Users/someone';

describe('the folder of a chat in no project', () => {
  it('is told by its shape, itself and all inside it; its parent and any other folder there are not one', () => {
    for (const path of [`${HOME}/MAWS/2026-12-22-a2b7/repo/src`, `${HOME}/maws/2026-12-22-a2b7`, '/tmp/profile/MAWS/2026-12-22-zz77']) {
      expect([path, inChatFolder(path)]).toEqual([path, true]);
    }
    for (const path of ['', `${HOME}/MAWS`, `${HOME}/MAWS/app`, `${HOME}/MAWS/2026-12-22-a2b7x`, `${HOME}/MAWS/.claude/worktrees/2026-12-22-a2b7`, `${HOME}/NOTMAWS/2026-12-22-a2b7`]) expect([path, inChatFolder(path)]).toEqual([path, false]);
  });

  // the coordinator's limit (2026-12-22): a remote member's reach is what it was while these chats worked in the home
  it('is out of a remote member’s reach as the home is, its parent `~/MAWS` with it, and the folders beside it are not', () => {
    for (const root of [`${HOME}/MAWS/2026-12-22-a2b7`, `${HOME}/MAWS/2026-12-22-a2b7/repo`, `${HOME}/MAWS`, `${HOME}/maws`]) expect([root, coversHome(root, HOME)]).toEqual([root, true]);
    for (const root of [`${HOME}/MAWS/app`, `${HOME}/app`, `${HOME}/code/MAWS`, `${HOME}/MAWS2`]) expect([root, coversHome(root, HOME)]).toEqual([root, false]);
  });

  it('is awaited at a place of its own, which is neither the home nor any folder made', () => {
    const awaited = awaitedChatFolder(`${HOME}/MAWS`);
    expect(awaitsChatFolder({ kind: 'directory', path: awaited })).toBe(true);
    expect(inChatFolder(awaited)).toBe(false);
    for (const path of [HOME, `${HOME}/MAWS`, `${HOME}/MAWS/2026-12-22-a2b7`]) expect(awaitsChatFolder({ kind: 'directory', path })).toBe(false);
    expect(awaitsChatFolder(null)).toBe(false); // no project chosen yet
  });
});
