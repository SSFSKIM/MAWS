import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { summary, sessionIdFor } from '../../../test/support/index-fixture';
import { ScratchRepo } from '../../../test/support/scratch-repo';
import { SessionHarness } from '../../../test/support/session-harness';

describe('worktree removal from a session on another machine', () => {
  let h: SessionHarness;
  let app: AppSessionId;
  let repo: ScratchRepo;
  let path: string;
  let file: string;
  beforeEach(async () => {
    h = await new SessionHarness().start();
    h.host.ptyHost = async () => ({ ptys: [], elsewhere: [] });
    repo = await ScratchRepo.create({ sentinels: false });
    await repo.fixture.addBareRemote();
    path = await repo.addManagedWorktree('notes');
    file = path + '/README.md';
    app = h.index.sessions.upsertFromSummary(summary({ directory: path, sessionId: sessionIdFor(0x1234) })).record.appId;
    h.index.sessions.update(app, { worktree: { path, branch: 'worktree-notes' } });
  });
  afterEach(() => { h.dispose(); repo.dispose(); });

  it('refuses an edit to the same dirty file at the same count; only an acknowledged discard removes it, leaving branch and session', async () => {
    await repo.commitIn(path, 'another');
    writeFileSync(file, 'before');
    const shown = await h.service.checkWorktree(app);
    expect(shown).toMatchObject({ path, dirty: 1, unpushed: 1, running: 0, terminals: 0 });
    writeFileSync(file, 'after!');
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/changed/);
    expect(readFileSync(file, 'utf8')).toBe('after!');
    const fresh = await h.service.checkWorktree(app);
    await expect(h.service.removeWorktree(app, fresh, false)).rejects.toThrow(/discard/i);
    expect(readFileSync(file, 'utf8')).toBe('after!');
    expect(await h.service.removeWorktree(app, fresh, true)).toEqual({ removed: true });
    expect(existsSync(path)).toBe(false);
    expect(await repo.hasBranch('worktree-notes')).toBe(true);
    expect(h.index.sessions.get(app)).toMatchObject({ archived: false });
  });

  it('refuses a changed index, ignored file, untracked bytes, a push and even a new idle session', async () => {
    const clean = await h.service.checkWorktree(app);
    writeFileSync(path + '/draft', 'draft1');
    const draft = await h.service.checkWorktree(app);
    writeFileSync(path + '/draft', 'draft2');
    await expect(h.service.removeWorktree(app, draft, true)).rejects.toThrow(/changed/);
    await repo.git('-C', path, 'add', 'draft');
    const staged = await h.service.checkWorktree(app);
    writeFileSync(path + '/draft', 'draft3');
    await repo.git('-C', path, 'add', 'draft');
    await expect(h.service.removeWorktree(app, staged, true)).rejects.toThrow(/changed/);
    await repo.git('-C', path, 'commit', '-qm', 'draft');
    const unpushed = await h.service.checkWorktree(app);
    await repo.git('-C', path, 'push', '-q', 'origin', 'worktree-notes');
    await expect(h.service.removeWorktree(app, unpushed, false)).rejects.toThrow(/changed/);
    const pushed = await h.service.checkWorktree(app);
    writeFileSync(repo.path('.git/info/exclude'), 'local\n');
    writeFileSync(path + '/local', 'scratch');
    await expect(h.service.removeWorktree(app, pushed, false)).rejects.toThrow(/changed/);
    const ignored = await h.service.checkWorktree(app);
    expect(ignored.ignored).toBe(1);
    h.index.sessions.upsertFromSummary(summary({ directory: path, sessionId: sessionIdFor(0x1235) }));
    await expect(h.service.removeWorktree(app, ignored, true)).rejects.toThrow(/changed/);
    await expect(h.service.removeWorktree(app, clean, true)).rejects.toThrow(/changed/);
    expect(existsSync(file)).toBe(true);
  });

  it('checks the live process table, registry and MAWS terminals again before removing', async () => {
    const shown = await h.service.checkWorktree(app);
    h.host.ptyHost = async () => ({ ptys: [{ ptyId: 'pty1', cwd: path, alive: true, pid: 12345 }], elsewhere: [] });
    await expect(h.service.removeWorktree(app, shown, false)).rejects.toThrow(/changed/);
    const held = await h.service.checkWorktree(app);
    expect(held.terminals).toBe(1);
    await expect(h.service.removeWorktree(app, held, true)).rejects.toThrow(/using/);
    h.host.ptyHost = async () => ({ ptys: [], elsewhere: [] });
    h.host.reserve('other', { cwd: path });
    h.host.hold(sessionIdFor(0x1236), { kind: 'terminal', pid: 444 }, path);
    expect((await h.service.checkWorktree(app)).running).toBe(2);
    await expect(h.service.removeWorktree(app, shown, false)).rejects.toThrow(/changed/);
    expect(existsSync(file)).toBe(true);
  });

  it('rejects a different checkout and a main checkout even if the record claims it is a worktree', async () => {
    const shown = await h.service.checkWorktree(app);
    const other = await repo.addManagedWorktree('other');
    await expect(h.service.removeWorktree(app, { ...shown, path: other }, false)).rejects.toThrow(/changed/);
    h.index.sessions.update(app, { worktree: { path: repo.root, branch: 'main' } });
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/checkout/);
    expect(await repo.worktreePaths()).toEqual(expect.arrayContaining([repo.root, path, other]));
  });
});
