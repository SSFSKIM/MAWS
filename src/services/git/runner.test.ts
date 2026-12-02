import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectCounts } from '@shared/perf/load-probe';
import { GitFixture } from '../../../test/support/git-fixture';
import { createGitReader, createGitRunner, execGit, GitCommandError, gitEnv, GitTimeoutError, NotARepositoryError, spawnGit, type ExecFileFn } from './runner';

// The `GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` pairs an environment carries, in order.
function configOf(env: NodeJS.ProcessEnv): [string, string | undefined][] {
  return Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`]!, env[`GIT_CONFIG_VALUE_${i}`]]);
}

// A stand-in for execFile that answers once, as a git that exited with `code` would.
function answering(stdout: string, stderr: string, code: number | null = 0): ExecFileFn {
  return (_file, _args, _options, callback) => {
    const error = code === 0 ? null : Object.assign(new Error(`Git exited with ${code}`), { code: code ?? undefined });
    queueMicrotask(() => callback(error, stdout, stderr));
  };
}

const SAFETY = [
  ['core.fsmonitor', 'false'],
  ['credential.helper', ''],
  ['log.showSignature', 'false'],
  ['safe.directory', ''],
];

describe('git runner modes keep transport off and hooks per mode', () => {
  const inherited = { PATH: '/usr/bin:/bin', HOME: '/Users/nobody', GIT_DIR: '/elsewhere', GIT_CONFIG_PARAMETERS: "'core.hooksPath=/evil'", FOO: 'bar' };

  it('read is the environment it always was, key for key, and the default', () => {
    const expected = {
      PATH: '/usr/bin:/bin',
      HOME: '/Users/nobody',
      GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '',
      GIT_CONFIG_KEY_2: 'log.showSignature', GIT_CONFIG_VALUE_2: 'false',
      GIT_CONFIG_KEY_3: 'safe.directory', GIT_CONFIG_VALUE_3: '',
      GIT_CONFIG_KEY_4: 'core.hooksPath', GIT_CONFIG_VALUE_4: '/dev/null',
      GIT_CONFIG_COUNT: '5',
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      LC_ALL: 'C',
      GIT_PAGER: 'cat',
      GIT_EXTERNAL_DIFF: '/usr/bin/false',
      GIT_SSH_COMMAND: '/usr/bin/false',
      GIT_ALLOW_PROTOCOL: '',
    };
    expect(gitEnv(inherited, 'read')).toEqual(expected);
    expect(gitEnv(inherited)).toEqual(expected);
  });

  it('checkout is read without core.hooksPath, so worktree add runs checkout hooks', () => {
    const env = gitEnv(inherited, 'checkout');
    expect(configOf(env)).toEqual(SAFETY);
    const read = gitEnv(inherited, 'read');
    delete read.GIT_CONFIG_KEY_4;
    delete read.GIT_CONFIG_VALUE_4;
    expect(env).toEqual({ ...read, GIT_CONFIG_COUNT: '4' });
  });

  it('mutate takes the captured shell environment without its git (but identity), parent-session or launcher variables, and keeps transport off', () => {
    const captured = {
      PATH: '/opt/homebrew/bin:/usr/bin:/bin',
      HOME: '/Users/owner',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      SSH_AUTH_SOCK: '/private/tmp/agent.sock',
      GPG_TTY: '/dev/ttys001',
      GIT_DIR: '/elsewhere/.git',
      GIT_INDEX_FILE: '/elsewhere/index',
      GIT_CONFIG_PARAMETERS: "'core.fsmonitor=true'",
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/evil',
      GIT_ASKPASS: '/usr/local/bin/askpass',
      GIT_EXTERNAL_DIFF: '/usr/local/bin/difftool',
      GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: 'owner@example.com',
      GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z',
      CLAUDE_CODE_SESSION_ID: 'parent', CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1',
      MAWS_E2E: '1', ELECTRON_RUN_AS_NODE: '1',
    };
    const env = gitEnv({ PATH: '/usr/bin:/bin', HOME: '/var/empty', MAWS_GIT: '/opt/git' }, 'mutate', captured);
    expect(env).toMatchObject({ PATH: captured.PATH, HOME: captured.HOME, SSH_AUTH_SOCK: captured.SSH_AUTH_SOCK, GPG_TTY: captured.GPG_TTY });
    expect(env).toMatchObject({ LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }); // the owner's locale, not C
    expect(configOf(env)).toEqual(SAFETY); // no core.hooksPath: the repository's hooks run
    expect(env).toMatchObject({
      GIT_ALLOW_PROTOCOL: '', GIT_SSH_COMMAND: '/usr/bin/false', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_PAGER: 'cat', GIT_EDITOR: 'true',
      GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'owner@example.com', GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: 'owner@example.com',
    });
    // Every other git variable is MAWS's own: nothing inherited redirects the repository, injects configuration, pins a
    // date or replaces a hook's own diff; MAWS sets no external diff here either.
    expect(Object.keys(env).filter((key) => key.startsWith('GIT_')).sort()).toEqual([
      'GIT_ALLOW_PROTOCOL', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_NAME',
      'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_KEY_2', 'GIT_CONFIG_KEY_3',
      'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_1', 'GIT_CONFIG_VALUE_2', 'GIT_CONFIG_VALUE_3', 'GIT_EDITOR',
      'GIT_OPTIONAL_LOCKS', 'GIT_PAGER', 'GIT_SSH_COMMAND', 'GIT_TERMINAL_PROMPT',
    ]);
    for (const name of ['CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'MAWS_E2E', 'MAWS_GIT', 'ELECTRON_RUN_AS_NODE']) expect(env).not.toHaveProperty(name);
    expect(gitEnv({}, 'mutate', {})).not.toHaveProperty('LC_ALL'); // no locale of its own when the shell has none
  });

  it('mutate cannot be asked for without the captured environment', () => {
    // @ts-expect-error: the overloads require `base` for mutate
    expect(() => gitEnv({ PATH: '/usr/bin' }, 'mutate')).toThrow('the mutate mode needs the captured environment');
  });

  describe('against a scratch repository', () => {
    let repo: GitFixture;
    beforeEach(async () => {
      repo = await GitFixture.create();
      await repo.git('config', 'user.name', 'Panel');
      await repo.git('config', 'user.email', 'panel@maws.invalid');
    });
    afterEach(() => repo.dispose());

    const run = (args: string[], env: NodeJS.ProcessEnv) =>
      spawnGit({ binary: '/usr/bin/git', directory: repo.root, args, env, timeoutMs: 10_000, acceptExitCodes: [], execFile: execGit });

    it('runs the repository pre-commit hook under mutate, never under read', async () => {
      const marker = repo.path('hook-ran');
      chmodSync(await repo.write('.git/hooks/pre-commit', `#!/bin/sh\nprintf ran > '${marker}'\n`), 0o755);
      const captured = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo.home };
      await run(['commit', '--allow-empty', '-q', '-m', 'read'], gitEnv(captured, 'read'));
      expect(existsSync(marker)).toBe(false);
      await run(['commit', '--allow-empty', '-q', '-m', 'mutate'], gitEnv({}, 'mutate', captured));
      expect(existsSync(marker)).toBe(true);
      expect((await repo.git('log', '--format=%s')).split('\n')).toEqual(['mutate', 'read', 'initial', '']);
    });

    it('refuses transports under mutate even when the repository allows them', async () => {
      await repo.addBareRemote();
      await repo.git('config', 'protocol.file.allow', 'always');
      const env = gitEnv({}, 'mutate', { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo.home });
      await expect(run(['ls-remote', 'origin'], env)).rejects.toThrow("transport 'file' not allowed");
    });
  });
});

describe('git runner keeps both streams on failure and accepts named exit codes', () => {
  let repo: GitFixture;
  beforeEach(async () => {
    repo = await GitFixture.create();
    await repo.write('new.txt', 'one\ntwo\n');
  });
  afterEach(() => repo.dispose());

  const NO_INDEX = ['diff', '--no-color', '--no-ext-diff', '--no-index', '--', '/dev/null', 'new.txt'];

  it('resolves an accepted exit code with its output and code', async () => {
    const answer = await spawnGit({ binary: '/usr/bin/git', directory: repo.root, args: NO_INDEX, env: gitEnv(repo.serviceEnv()), timeoutMs: 10_000, acceptExitCodes: [1], execFile: execGit });
    expect(answer.exitCode).toBe(1);
    expect(answer.stdout).toContain('+++ b/new.txt');
    expect(answer.stderr).toBe('');
    const read = createGitRunner({ env: repo.serviceEnv() });
    expect(await read(repo.root, NO_INDEX, { acceptExitCodes: [1] })).toBe(answer.stdout);
  });

  it('throws GitCommandError with the exit code and both streams when the code is not accepted', async () => {
    const read = createGitRunner({ env: repo.serviceEnv() });
    const error = await read(repo.root, NO_INDEX).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(error).toMatchObject({ exitCode: 1, stderr: '' });
    expect((error as GitCommandError).stdout).toContain('+two');
  });

  it('keeps the last 256 KiB of each stream on a failure', async () => {
    const big = (tail: string) => `${'x'.repeat(300 * 1024)}${tail}`;
    const error = await spawnGit({
      binary: 'git', directory: '/r', args: ['commit'], env: {}, timeoutMs: 1000, acceptExitCodes: [],
      execFile: answering(big('out-end'), `error: the first line\n${big('err-end')}`, 1),
    }).then(() => null, (e: unknown) => e as GitCommandError);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(error!.stdout).toHaveLength(256 * 1024);
    expect(error!.stdout.endsWith('out-end')).toBe(true);
    expect(error!.stderr).toHaveLength(256 * 1024);
    expect(error!.stderr.endsWith('err-end')).toBe(true);
    expect(error!.message).toBe('git commit failed: the first line'); // named from the whole stream, not its kept end
  });

  it('names the failure from stderr, and only the read runner reads "not a git repository" as no repository', async () => {
    const stderr = 'fatal: not a git repository (or any of the parent directories): .git\n';
    const spawned = await spawnGit({ binary: 'git', directory: '/r', args: ['commit'], env: {}, timeoutMs: 1000, acceptExitCodes: [], execFile: answering('hook said so', stderr, 128) })
      .then(() => null, (e: unknown) => e);
    expect(spawned).toBeInstanceOf(GitCommandError); // a hook's own words are kept, whatever they say
    expect(spawned).toMatchObject({ message: 'git commit failed: not a git repository (or any of the parent directories): .git', exitCode: 128, stdout: 'hook said so' });
    await expect(createGitRunner({ execFile: answering('', stderr, 128) })('/r', ['status'])).rejects.toBeInstanceOf(NotARepositoryError);
  });

  it('honours a per-call timeout', async () => {
    vi.useFakeTimers();
    try {
      const hung: ExecFileFn = () => {};
      const pending = createGitRunner({ execFile: hung })('/r', ['commit'], { timeoutMs: 60_000 });
      let error: unknown = null;
      void pending.catch((e: unknown) => (error = e));
      await vi.advanceTimersByTimeAsync(10_600); // past the default 10 s and its grace
      expect(error).toBeNull();
      await vi.advanceTimersByTimeAsync(50_000);
      expect(error).toBeInstanceOf(GitTimeoutError);
      expect((error as Error).message).toBe('git commit timed out after 60 s in /r');
    } finally {
      vi.useRealTimers();
    }
  });
});

// D21: the prune's listings, read as git writes them.
describe('the streamed git read', () => {
  let repo: GitFixture;
  beforeEach(async () => {
    repo = await GitFixture.create();
  });
  afterEach(() => repo.dispose());

  const all = async (chunks: AsyncIterable<Buffer>) => {
    const parts: Buffer[] = [];
    for await (const chunk of chunks) parts.push(chunk);
    return parts;
  };

  // The final re-review (D25): both of the watcher's routes to git (a run: status, check-ignore; the streamed read: the
  // ignore listings) carry GIT_OPTIONAL_LOCKS=0, so none of its reads writes the index.
  it('carries GIT_OPTIONAL_LOCKS=0 into a run and into a streamed read alike', async () => {
    mkdirSync(repo.path('bin'));
    const git = repo.path('bin/git.sh');
    writeFileSync(git, '#!/bin/sh\nprintf %s "${GIT_OPTIONAL_LOCKS-unset}"\n', { mode: 0o755 });
    const env = { ...repo.serviceEnv(), MAWS_GIT: git, GIT_OPTIONAL_LOCKS: '1' }; // the caller's own value never reaches git
    expect(await createGitRunner({ env })(repo.root, ['status'])).toBe('0');
    expect(Buffer.concat(await all(createGitReader({ env })(repo.root, ['ls-files', '-z']))).toString()).toBe('0');
  });

  it("hands over git's stdout in the pipe's chunks, the same bytes a run answers", async () => {
    mkdirSync(repo.path("it's")); // a quote in the path: the fixture's script interpolates no path
    const listing = repo.path("it's/listing");
    writeFileSync(listing, Array.from({ length: 50_000 }, (_, i) => `d${i % 30}/f${i}.txt\0`).join('')); // 900 KB
    const git = repo.path("it's/git.sh");
    writeFileSync(git, '#!/bin/sh\ncat "$(dirname "$0")/listing"\n', { mode: 0o755 }); // found through $0: no path is written into the script
    const env = { ...repo.serviceEnv(), MAWS_GIT: git };
    const args = ['ls-files', '-z'];
    const chunks = await all(createGitReader({ env })(repo.root, args));
    expect(chunks.length).toBeGreaterThan(1); // more than one pipe's worth
    expect(Buffer.concat(chunks).toString()).toBe(await createGitRunner({ env })(repo.root, args));
  });

  it("throws as a run throws: the command's failure, and no repository for a directory that is none", async () => {
    const read = createGitReader({ env: repo.serviceEnv() });
    const failed = await all(read(repo.root, ['rev-parse', '--verify', 'no-such-ref'])).then(() => null, (e: unknown) => e);
    expect(failed).toBeInstanceOf(GitCommandError);
    expect(failed).toMatchObject({ exitCode: 128 });
    await expect(all(read('/', ['ls-files', '-z']))).rejects.toBeInstanceOf(NotARepositoryError);
  });

  it('ends git at its timeout and throws GitTimeoutError', async () => {
    const hang = repo.path('hang.sh');
    writeFileSync(hang, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    const read = createGitReader({ env: { ...repo.serviceEnv(), MAWS_GIT: hang } });
    const started = Date.now();
    await expect(all(read(repo.root, ['ls-files'], { timeoutMs: 200 }))).rejects.toBeInstanceOf(GitTimeoutError);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

// perf-under-load M0 (Interfaces §A): spawns by binary and, for git, by subcommand, with their wall milliseconds
describe('the load probe\'s spawn counts', () => {
  it('counts each git run by its subcommand past the leading options, failed runs too, and nothing while off', async () => {
    const run = createGitRunner({ execFile: answering('', '', 0) });
    await run('/r', ['status', '--porcelain']); // off: not counted
    const stop = collectCounts();
    await run('/r', ['status', '--porcelain']);
    await run('/r', ['-c', 'diff.autoRefreshIndex=false', 'diff', '--numstat']);
    await run('/r', ['--literal-pathspecs', 'ls-files', '-z']);
    await expect(createGitRunner({ execFile: answering('', 'fatal: bad', 128) })('/r', ['rev-parse', 'HEAD'])).rejects.toBeInstanceOf(GitCommandError);
    const counted = stop();
    expect(counted).toMatchObject({ 'spawn.git': { n: 4 }, 'spawn.git.status': { n: 1 }, 'spawn.git.diff': { n: 1 }, 'spawn.git.ls-files': { n: 1 }, 'spawn.git.rev-parse': { n: 1 } });
    expect(counted['spawn.git.ms']!.n).toBeGreaterThanOrEqual(0);
  });

  it('reads no clock while the probe is off: a run does its own work only', async () => {
    const now = vi.spyOn(performance, 'now');
    await createGitRunner({ execFile: answering('', '', 0) })('/r', ['status', '--porcelain']);
    expect(now).not.toHaveBeenCalled();
    now.mockRestore();
  });
});
