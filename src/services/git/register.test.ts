import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef, type EndableClientRef } from '@shared/ipc/client';
import type { CommandName } from '@shared/ipc/schema';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { GitFixture } from '../../../test/support/git-fixture';
import { registerGitHandlers } from './register';
import type { ExecFileFn } from './runner';
import { GitService } from './service';

type Result = { ok: boolean; value?: unknown; error?: { code: string; message: string } };

// The asking page, as main's router hands a handler its ClientRef (src/main/ipc/clients.ts): a reload ends this
// document's ref and the page asks with the next generation's.
describe('main answers git.* on the services bus', () => {
  let repo: GitFixture;
  let dispose: () => void;
  let bus: FakeBus;
  let page: EndableClientRef;
  beforeEach(async () => {
    bus = fakeBus();
    page = endableClientRef('page:7.1');
    repo = await GitFixture.create();
  });
  afterEach(() => {
    dispose();
    repo.dispose();
    vi.restoreAllMocks();
  });

  async function install(options: { execFile?: ExecFileFn } = {}) {
    const service = new GitService({ env: repo.serviceEnv(), ...options });
    dispose = () => service.dispose();
    registerGitHandlers(service, bus);
    return service;
  }
  const invoke = (name: CommandName, input?: unknown) => bus.invoke(name, input, page) as Promise<Result>;

  it('holds watches for the requesting client and releases them when its page navigates or closes', async () => {
    const service = await install();
    const release = vi.spyOn(service, 'release');
    const watch = vi.spyOn(service, 'watch');
    await invoke('git.watch', { directory: repo.root });
    await invoke('git.watch', { directory: repo.root });
    expect(watch.mock.calls.map((call) => call[1])).toEqual(['page:7.1', 'page:7.1']);
    page.end(); // a reload: the new page watches afresh
    page = endableClientRef('page:7.2');
    expect(release).toHaveBeenCalledWith('page:7.1');
    expect(release).toHaveBeenCalledTimes(1); // followed once, however many watches
    await invoke('git.watch', { directory: repo.root });
    expect(watch.mock.calls[2][1]).toBe('page:7.2');
    page.end(); // the page closes
    expect(release).toHaveBeenLastCalledWith('page:7.2');
    expect(release).toHaveBeenCalledTimes(2);
  });

  // UX wave U5b-2: the three reads, answered on the bus; a commit or an against that is not a whole hash (one that reads
  // as an option among them) is refused by the schema before any git runs
  it('answers the three reads, and refuses a revision that is not a whole hash before git runs', async () => {
    const spawn = vi.fn(execFile as unknown as ExecFileFn);
    await install({ execFile: spawn });
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    expect(await invoke('git.branchCommits', { directory: repo.root, limit: 5 })).toMatchObject({ ok: true, value: { base: null, commits: [{ subject: 'initial', pushed: false }] } });
    expect(await invoke('git.commitDiff', { directory: repo.root, commit: head })).toMatchObject({ ok: true, value: { onHead: true, files: [{ path: 'README.md' }] } });
    expect(await invoke('git.changesSince', { directory: repo.root, against: 'HEAD' })).toMatchObject({ ok: true, value: { files: [], untracked: [] } });
    spawn.mockClear();
    for (const bad of [`-${head.slice(1)}`, '--output=/tmp/x', head.slice(0, 12), 'HEAD~1']) {
      expect(await invoke('git.commitDiff', { directory: repo.root, commit: bad }), bad).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      expect(await invoke('git.changesSince', { directory: repo.root, against: bad }), bad).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it('answers timeout when git is killed at its deadline', async () => {
    const hung: ExecFileFn = (_file, _args, _options, callback) => {
      queueMicrotask(() => callback(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' as const, code: null }), '', ''));
    };
    await install({ execFile: hung });
    expect(await invoke('git.status', { directory: repo.root })).toEqual({
      ok: false,
      error: { code: 'timeout', message: `git rev-parse timed out after 10 s in ${repo.root}` },
    });
  });
});
