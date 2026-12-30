import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { summary, sessionIdFor } from '../../../test/support/index-fixture';
import { ScratchRepo } from '../../../test/support/scratch-repo';
import { SessionHarness } from '../../../test/support/session-harness';

// Delay metadata reads from the real tree. A preview must not open ignored build products.
const gate = vi.hoisted(() => ({ checking: null as null | ((path: string) => Promise<void>), opened: [] as string[] }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    lstat: async (...args: Parameters<typeof fs.lstat>) => {
      if (gate.checking) await gate.checking(String(args[0]));
      return fs.lstat(...args);
    },
    open: (...args: Parameters<typeof fs.open>) => {
      gate.opened.push(String(args[0]));
      return fs.open(...args);
    },
  };
});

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
    h.trustDirectory(repo.root);
    await repo.fixture.addBareRemote();
    path = await repo.addManagedWorktree('notes');
    file = path + '/README.md';
    app = h.index.sessions.upsertFromSummary(summary({ directory: path, sessionId: sessionIdFor(0x1234) })).record.appId;
    h.index.sessions.update(app, { worktree: { path, branch: 'worktree-notes' } });
  });
  afterEach(() => { gate.checking = null; gate.opened = []; vi.useRealTimers(); h.dispose(); repo.dispose(); });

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

  it('keeps detached commits until a branch, tag or remote holds them, including a ref lost after preview', async () => {
    await repo.git('-C', path, 'checkout', '--detach');
    await repo.commitIn(path, 'one');
    await repo.commitIn(path, 'two');
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/2 commits .*no branch.*Put them on one/);
    await repo.git('-C', path, 'branch', 'rescued');
    const shown = await h.service.checkWorktree(app);
    expect(shown.branch).toBeNull();
    await repo.git('branch', '-D', 'rescued');
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/2 commits .*no branch/);
    expect(existsSync(file)).toBe(true);
    await repo.git('-C', path, 'tag', 'saved');
    expect(await h.service.removeWorktree(app, shown, false)).toEqual({ removed: true });
  });

  it('keeps the replayed commits and remaining steps of a paused rebase', async () => {
    await repo.commitIn(path, 'one');
    await repo.commitIn(path, 'two');
    await repo.commitIn(repo.root, 'new-base');
    await repo.git('-C', path, '-c', 'sequence.editor=sed -i.bak -e "1s/^pick /edit /"', 'rebase', '-i', 'main');
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/1 commit .*no branch/);
    await repo.git('-C', path, 'branch', 'rescued');
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/rebase/i);
    await repo.git('-C', path, 'rebase', '--continue');
    expect(existsSync(path + '/two')).toBe(true);
  });

  it('keeps the progress of a bisect even at a clean, reachable commit', async () => {
    for (const name of ['one', 'two', 'three', 'four']) await repo.commitIn(path, name);
    await repo.git('-C', path, 'bisect', 'start', 'HEAD', 'HEAD~4');
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/bisect/i);
    expect(await repo.git('-C', path, 'bisect', 'log')).toContain('bisect start');
    await repo.git('-C', path, 'bisect', 'reset');
    expect((await h.service.checkWorktree(app)).branch).toBe('worktree-notes');
  });

  it('checks trust on preview and removal before status can run a repository filter', async () => {
    const marker = h.work + '/filtered';
    writeFileSync(path + '/.gitattributes', 'README.md filter=marker\n');
    await repo.git('config', 'filter.marker.clean', `printf ran >> "${marker}"; cat`);
    utimesSync(file, 1_600_000_000, 1_600_000_000);
    const shown = await h.service.checkWorktree(app);
    expect(existsSync(marker)).toBe(true);
    unlinkSync(marker);
    h.trustDirectory();
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/trust/);
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/trust/);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(file)).toBe(true);
  });

  it('counts working and launch folders, and notices one archived session replacing another', async () => {
    h.index.sessions.upsertFromSummary(summary({ directory: repo.root, newestCwd: path }));
    const launched = { directory: path, relocatedCwd: repo.root, newestCwd: repo.root };
    const first = h.index.sessions.upsertFromSummary(summary(launched)).record;
    h.index.sessions.update(first.appId, { archived: true });
    const shown = await h.service.checkWorktree(app);
    expect(shown.other).toBe(2);
    h.index.sessions.upsertFromSummary(summary({ sessionId: first.engineSessionId!, directory: repo.root, newestCwd: repo.root, size: 200 }));
    const next = h.index.sessions.upsertFromSummary(summary(launched)).record;
    h.index.sessions.update(next.appId, { archived: true });
    expect((await h.service.checkWorktree(app)).other).toBe(2);
    await expect(h.service.removeWorktree(app, shown, false)).rejects.toThrow(/changed/);
    expect(existsSync(file)).toBe(true);
  });

  it('follows the same terminal shell into the worktree after preview, not its launch folder', async () => {
    const shell = spawn('/bin/sh', [], { cwd: h.work, env: { TARGET: path } });
    try {
      await once(shell, 'spawn');
      h.host.ptyHost = async () => ({ ptys: [{ ptyId: 'pty1', cwd: h.work, alive: true, pid: shell.pid }], elsewhere: [] });
      const shown = await h.service.checkWorktree(app);
      expect(shown.terminals).toBe(0);
      const changed = once(shell.stdout, 'data');
      shell.stdin.write('cd "$TARGET" && pwd\n');
      expect(String((await changed)[0]).trim()).toBe(path);
      await expect(h.service.removeWorktree(app, shown, false)).rejects.toThrow(/changed/);
      const held = await h.service.checkWorktree(app);
      expect(held.terminals).toBe(1);
      await expect(h.service.removeWorktree(app, held, true)).rejects.toThrow(/using/);
    } finally {
      shell.stdin.end();
      await once(shell, 'close');
    }
  });

  it('fails closed when the terminal is reported alive but its current directory is unknown', async () => {
    h.host.ptyHost = async () => ({ ptys: [{ ptyId: 'pty1', cwd: h.work, alive: true, pid: 2147483647 }], elsewhere: [] });
    await expect(h.service.checkWorktree(app)).rejects.toThrow(/terminal/);
  });

  it('reads ignored build output concurrently in a stable order, including the last file', async () => {
    writeFileSync(repo.path('.git/info/exclude'), 'build/\n');
    const out = path + '/build/chunks';
    mkdirSync(out, { recursive: true });
    for (let n = 0; n < 100; n++) writeFileSync(out + '/' + n, String(n));
    const shown = await h.service.checkWorktree(app);
    expect(shown.ignored).toBe(100);
    let active = 0;
    let peak = 0;
    gate.checking = async (name) => {
      if (!name.startsWith(out + '/')) return;
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, name.endsWith('/0') ? 30 : 1));
      active--;
    };
    expect(await h.service.checkWorktree(app)).toEqual(shown);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThan(100);
    gate.checking = null;
    expect(gate.opened.filter((file) => file.startsWith(out + '/'))).toEqual([]);
    writeFileSync(out + '/99', 'xx');
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/changed/);
  });

  it('refuses a scan that exceeds its deadline rather than continuing a discard', async () => {
    writeFileSync(file, 'changed');
    const shown = await h.service.checkWorktree(app);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    gate.checking = async (name) => { if (name === file) vi.advanceTimersByTime(300_000); };
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/too long|timed out/);
    expect(existsSync(file)).toBe(true);
  });

  it('notices a further edit while waiting for the terminal check after reading files', async () => {
    writeFileSync(file, 'first');
    const shown = await h.service.checkWorktree(app);
    h.host.ptyHost = async () => {
      writeFileSync(file, 'later');
      return { ptys: [], elsewhere: [] };
    };
    await expect(h.service.removeWorktree(app, shown, true)).rejects.toThrow(/changed/);
    expect(readFileSync(file, 'utf8')).toBe('later');
  });

  it('checks the live process table and registry again before removing', async () => {
    const shown = await h.service.checkWorktree(app);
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
