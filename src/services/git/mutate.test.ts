import { chmodSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitFixture } from '../../../test/support/git-fixture';
import { createMutatingRunner } from './mutate';
import { GitCommandError, type ExecFileFn } from './runner';

describe('mutating runner refuses subcommands off the allowlist', () => {
  it.each([
    ['push', 'origin'], ['reset', '--hard'], ['-c', 'core.hooksPath=/x', 'commit'], [],
  ].map((args) => ({ args })))(
    'refuses $args before reading the environment or spawning', async ({ args }) => {
      const execFile = vi.fn<ExecFileFn>((_file, _args, _options, callback) => queueMicrotask(() => callback(null, '', '')));
      const captured = vi.fn(async () => ({ PATH: '/usr/bin' }));
      const run = createMutatingRunner({ env: {}, captured, execFile });
      await expect(run('/repo', args, { timeoutMs: 1000 })).rejects.toThrow(/not an allowed mutation/);
      expect(execFile).not.toHaveBeenCalled();
      expect(captured).not.toHaveBeenCalled();
    },
  );
});

describe('mutating runner against a scratch repository', () => {
  let repo: GitFixture;
  beforeEach(async () => {
    repo = await GitFixture.create();
    await repo.git('config', 'user.name', 'Panel');
    await repo.git('config', 'user.email', 'panel@maws.invalid');
  });
  afterEach(() => repo.dispose());

  // Git runs a commit hook with its stdout sent to git's stderr, so a hook's words arrive on stderr whichever stream it
  // wrote; the error keeps both, which is what the panel's notice joins.
  it('commits with the hook seeing the captured environment, and a hook failing on stdout alone keeps its words and HEAD', async () => {
    const seen = repo.path('hook-env');
    chmodSync(await repo.write('.git/hooks/pre-commit', `#!/bin/sh\nprintf '%s' "$FROM_SHELL" > '${seen}'\n`), 0o755);
    const captured = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo.home, FROM_SHELL: 'login shell', GIT_DIR: '/nonexistent/.git' };
    const run = createMutatingRunner({ env: {}, captured: async () => captured });
    await repo.write('a.txt', 'a\n');
    await run(repo.root, ['add', '--', ':(top,literal)a.txt'], { timeoutMs: 10_000 });
    await run(repo.root, ['commit', '-m', 'From the panel\n\nbody kept whole'], { timeoutMs: 60_000 });
    expect(readFileSync(seen, 'utf8')).toBe('login shell');
    expect(await repo.git('log', '-1', '--format=%B')).toBe('From the panel\n\nbody kept whole\n\n');

    const head = await repo.git('rev-parse', 'HEAD');
    chmodSync(await repo.write('.git/hooks/pre-commit', '#!/bin/sh\necho nope\nexit 1\n'), 0o755);
    await repo.write('a.txt', 'b\n');
    await run(repo.root, ['add', '--', ':(top,literal)a.txt'], { timeoutMs: 10_000 });
    const error = await run(repo.root, ['commit', '-m', 'refused'], { timeoutMs: 60_000 }).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(error).toMatchObject({ exitCode: 1, message: 'git commit failed: nope' });
    const { stdout, stderr } = error as GitCommandError;
    expect(`${stdout}${stderr}`).toContain('nope');
    expect(await repo.git('rev-parse', 'HEAD')).toBe(head);
  });

  it('authors the commit as the captured shell says, its date pin dropped', async () => {
    const captured = {
      PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo.home,
      GIT_AUTHOR_NAME: 'Shell Owner', GIT_AUTHOR_EMAIL: 'shell@maws.invalid', GIT_COMMITTER_NAME: 'Shell Committer', GIT_COMMITTER_EMAIL: 'committer@maws.invalid',
      GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z',
    };
    const run = createMutatingRunner({ env: {}, captured: async () => captured });
    await repo.write('a.txt', 'a\n');
    await run(repo.root, ['add', '--', ':(top,literal)a.txt'], { timeoutMs: 10_000 });
    await run(repo.root, ['commit', '-m', 'by the shell identity'], { timeoutMs: 60_000 });
    expect((await repo.git('log', '-1', '--format=%an <%ae>|%cn <%ce>|%ad', '--date=format:%Y')).trim())
      .toBe(`Shell Owner <shell@maws.invalid>|Shell Committer <committer@maws.invalid>|${new Date().getFullYear()}`);
  });

  it("lets a hook's own git diff run as in a terminal: no external diff of MAWS's or the shell's, the owner's locale", async () => {
    const diffOut = repo.path('hook-diff');
    const seen = repo.path('hook-env');
    chmodSync(await repo.write('.git/hooks/pre-commit', [
      '#!/bin/sh',
      `git diff --cached > '${diffOut}' || exit 1`,
      `printf '%s|%s' "\${GIT_EXTERNAL_DIFF-unset}" "\${LC_ALL-unset}" > '${seen}'`,
      '',
    ].join('\n')), 0o755);
    const captured = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo.home, LC_ALL: 'en_US.UTF-8', GIT_EXTERNAL_DIFF: '/usr/bin/false' };
    const run = createMutatingRunner({ env: {}, captured: async () => captured });
    await repo.write('README.md', 'hello\nfrom the hook\n');
    await run(repo.root, ['add', '--', ':(top,literal)README.md'], { timeoutMs: 10_000 });
    await run(repo.root, ['commit', '-m', 'hook diffed'], { timeoutMs: 60_000 });
    expect((await repo.git('log', '-1', '--format=%s')).trim()).toBe('hook diffed');
    expect(readFileSync(diffOut, 'utf8')).toContain('+from the hook');
    expect(readFileSync(seen, 'utf8')).toBe('unset|en_US.UTF-8');
  });
});
