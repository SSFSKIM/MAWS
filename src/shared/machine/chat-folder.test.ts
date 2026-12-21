import { describe, expect, it } from 'vitest';
import type { SetupIntent } from '../sessions/intent';
import { awaitsChatFolder, inChatFolder } from './chat-folder';
import { coversHome } from './machine-home';

const HOME = '/Users/kim';

describe('the folder of a chat in no project', () => {
  it('is told by its shape, itself and all inside it; its parent and any other folder there are not one', () => {
    for (const path of [`${HOME}/MAWS/2026-12-22-a2b7/repo/src`, `${HOME}/maws/2026-12-22-a2b7`, '/tmp/profile/MAWS/2026-12-22-zz77']) {
      expect([path, inChatFolder(path)]).toEqual([path, true]);
    }
    for (const path of ['', `${HOME}/MAWS`, `${HOME}/MAWS/app`, `${HOME}/MAWS/2026-12-22-a2b7x`, `${HOME}/MAWS/.claude/worktrees/2026-12-22-a2b7`, `${HOME}/NOTMAWS/2026-12-22-a2b7`]) expect([path, inChatFolder(path)]).toEqual([path, false]);
  });

  // the coordinator's limit (2026-12-22): a remote member's reach is what it was while these chats worked in the home
  it('is out of a remote member’s reach as the home is, and the folders beside it are not', () => {
    for (const root of [`${HOME}/MAWS/2026-12-22-a2b7`, `${HOME}/MAWS/2026-12-22-a2b7/repo`]) expect([root, coversHome(root, HOME)]).toEqual([root, true]);
    for (const root of [`${HOME}/MAWS`, `${HOME}/MAWS/app`, `${HOME}/app`]) expect([root, coversHome(root, HOME)]).toEqual([root, false]);
  });

  it('is awaited by this machine’s own new chat in no project alone', () => {
    const chat: Pick<SetupIntent, 'kind' | 'projectId' | 'location' | 'launchedBy'> = { kind: 'create', projectId: null, location: { kind: 'directory', path: HOME } };
    expect(awaitsChatFolder(chat, `${HOME}/`)).toBe(true);
    expect(awaitsChatFolder({ ...chat, location: null }, HOME)).toBe(false); // no project chosen yet
    expect(awaitsChatFolder({ ...chat, location: { kind: 'directory', path: `${HOME}/MAWS/2026-12-22-a2b7` } }, HOME)).toBe(false); // made already
    expect(awaitsChatFolder({ ...chat, kind: 'fork' }, HOME)).toBe(false);
    expect(awaitsChatFolder({ ...chat, projectId: 'p-home' as never }, HOME)).toBe(false); // the home, added as a project
    expect(awaitsChatFolder({ ...chat, launchedBy: { member: 'm', device: 'd', opId: 'o', action: null } as never }, HOME)).toBe(false); // another machine's `~`
  });
});
