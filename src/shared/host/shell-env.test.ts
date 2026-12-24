import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginShell, loginShell, parseNulSeparatedEnv, runShellCapture, SHELL_CAPTURE_TIMEOUT_MS, SHELL_FAILED_KEPT_MS, SHELL_MEMORY_FILE } from './shell-env';

let dir: string;
beforeEach(() => {
  vi.restoreAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'maws-shell-env-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// A stand-in for `$SHELL`, invoked as `<shell> -ilc 'env -0'`: it ignores the flags and runs the body.
let made = 0;
function fakeShell(body: string): string {
  const path = join(dir, `shell-${++made}.sh`); // never written over: one may still be running
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

// Real shells under a loaded full suite can take seconds to start: each capture gets the production 5 s timeout and each
// case room for two of them (M5 review).
describe('login-shell environment capture (X6)', { timeout: 15_000 }, () => {
  it('parses NUL-separated pairs so multi-line values and = in values survive', () => {
    const text = 'PATH=/a:/b\0MULTI=line one\nline two\0EQ=a=b=c\0\0EMPTY=\0';
    expect(parseNulSeparatedEnv(text)).toEqual({ PATH: '/a:/b', MULTI: 'line one\nline two', EQ: 'a=b=c', EMPTY: '' });
  });

  it('tolerates a chatty rc file by scanning for the first NUL-terminated pair', () => {
    const text = 'Welcome to the shell!\nfortune of the day\nPATH=/a\0HOME=/h\0';
    expect(parseNulSeparatedEnv(text)).toEqual({ PATH: '/a', HOME: '/h' });
  });

  it('runs the shell as a login shell with env -0 and returns its exports', async () => {
    const shell = fakeShell('echo "flags: $*" >&2; MAWS_CAPTURED=yes; export MAWS_CAPTURED; exec env -0');
    const env = await runShellCapture({ shell, timeoutMs: SHELL_CAPTURE_TIMEOUT_MS });
    expect(env.MAWS_CAPTURED).toBe('yes');
    expect(env.PATH).toEqual(expect.any(String));
  });

  it('passes -ilc and the env -0 command to the shell', async () => {
    const shell = fakeShell('printf "ARGS=%s\\0PATH=/x\\0" "$*"');
    const env = await runShellCapture({ shell, timeoutMs: SHELL_CAPTURE_TIMEOUT_MS });
    expect(env.ARGS).toBe('-ilc env -0');
  });

  it('ends a shell that hangs, one that ignores SIGTERM included', async () => {
    await expect(runShellCapture({ shell: fakeShell("trap '' TERM; sleep 30"), timeoutMs: 300 })).rejects.toThrow(/timed out/);
  });

  it('gives an rc file that reads its input the end of it', async () => {
    await expect(runShellCapture({ shell: fakeShell("trap '' TERM; read line && exec env -0"), timeoutMs: SHELL_CAPTURE_TIMEOUT_MS })).rejects.toThrow(/exited 1/);
  });

  it('takes an answer with no PATH as a failure', async () => {
    await expect(runShellCapture({ shell: fakeShell('printf "ONLY=x\\0"'), timeoutMs: SHELL_CAPTURE_TIMEOUT_MS })).rejects.toThrow(/no PATH/);
  });
});

// A shell that answers when it is told to, and says each time it was started: a busy Mac's, without the wait
describe('the one owner of the login shell’s environment', { timeout: 30_000 }, () => {
  const HOST = { PATH: '/usr/bin:/bin', HOME: '/h' };
  let clock: number;
  let shellNow: string;
  beforeEach(() => {
    clock = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  const starts = () => (existsSync(join(dir, 'starts')) ? readFileSync(join(dir, 'starts'), 'utf8').trim().split('\n').length : 0);
  /** Waits to be let go, then prints `pairs`. */
  const slowShell = (...pairs: string[]) =>
    void (shellNow = fakeShell(`echo x >> '${dir}/starts'\nwhile [ ! -e '${dir}/go' ]; do sleep 0.05; done\nprintf '%s\\0' ${pairs.map((pair) => `'${pair}'`).join(' ')}`));
  const letGo = () => writeFileSync(join(dir, 'go'), '');
  const memory = () => join(dir, SHELL_MEMORY_FILE);
  const owner = (file: string | null = null) => new LoginShell({ shell: () => shellNow, host: () => (file === null ? HOST : { ...HOST, CLAUDE_CONFIG_DIR: '/inherited' }), file: () => file, now: () => clock });

  it('gives what is known while the shell is slow, and the shell’s own answer once it has spoken, from the one shell', async () => {
    slowShell('PATH=/mine', 'KEY=x');
    const shell = owner();
    const told = vi.fn();
    shell.onAnswer(told);
    expect(await Promise.all([shell.read(50), shell.read(50)])).toEqual([HOST, HOST]);
    clock += SHELL_CAPTURE_TIMEOUT_MS;
    expect(await shell.read()).toEqual(HOST); // its wait is over: nobody waits it out again
    expect(shell.answered()).toBe(false);
    letGo();
    await vi.waitFor(() => expect(told).toHaveBeenCalledOnce(), { timeout: 20_000 });
    expect(await shell.read()).toEqual({ PATH: '/mine', KEY: 'x' });
    expect(shell.answered()).toBe(true);
    expect(starts()).toBe(1);
  });

  it('remembers the PATH and the folders for the next start, for the person alone and with nothing else of theirs', async () => {
    slowShell('PATH=/mine', 'SMINOS_HOME=/s', 'ANTHROPIC_API_KEY=k');
    letGo();
    await owner(memory()).read(20_000);
    expect(JSON.parse(readFileSync(memory(), 'utf8'))).toEqual({ PATH: '/mine', SMINOS_HOME: '/s' });
    expect(statSync(memory()).mode & 0o777).toBe(0o600);
    rmSync(join(dir, 'go'));
    const next = owner(memory());
    expect(await next.read(50)).toEqual({ ...HOST, PATH: '/mine', SMINOS_HOME: '/s' }); // CLAUDE_CONFIG_DIR, which the host has and the shell unset, stays unset
    letGo();
    await vi.waitFor(() => expect(next.answered()).toBe(true), { timeout: 20_000 });
    slowShell('PATH=/newer');
    next.askAgain();
    await vi.waitFor(async () => expect(await next.read()).toEqual({ PATH: '/newer' }), { timeout: 20_000 });
    expect(JSON.parse(readFileSync(memory(), 'utf8'))).toEqual({ PATH: '/newer' });
  });

  it('tells that a lasting value was wrong once the shell names another, and never for its PATH', async () => {
    writeFileSync(memory(), JSON.stringify({ PATH: '/old', CLAUDE_CONFIG_DIR: '/old/config' }));
    slowShell('PATH=/mine', 'CLAUDE_CONFIG_DIR=/config');
    const [wrong, right] = [owner(memory()), owner(memory())];
    const moved = vi.fn();
    wrong.onMoved(moved);
    clock = -SHELL_CAPTURE_TIMEOUT_MS;
    const given = wrong.lasting();
    clock = 0;
    expect((await given).CLAUDE_CONFIG_DIR).toBe('/old/config');
    letGo();
    await vi.waitFor(() => expect(moved).toHaveBeenCalledOnce(), { timeout: 20_000 });
    const still = vi.fn();
    right.onMoved(still);
    expect((await right.read(50)).CLAUDE_CONFIG_DIR).toBe('/config'); // what the first learnt, before its own shell spoke
    await right.lasting();
    await vi.waitFor(() => expect(right.answered()).toBe(true), { timeout: 20_000 });
    expect(still).not.toHaveBeenCalled();
  });

  it('asks a shell that failed again after a minute, and not before', async () => {
    shellNow = fakeShell(`echo x >> '${dir}/starts'; exit 3`);
    const shell = owner();
    const told = vi.fn();
    shell.onAnswer(told);
    expect(await shell.read(20_000)).toEqual(HOST);
    expect([shell.answered(), told.mock.calls.length]).toEqual([true, 1]); // it says no more: what is missing now is missing
    slowShell('PATH=/mine');
    letGo();
    clock += SHELL_FAILED_KEPT_MS - 1;
    expect(await shell.read(20_000)).toEqual(HOST);
    clock += 1;
    expect(await shell.read(20_000)).toEqual({ PATH: '/mine' });
    expect(starts()).toBe(2);
  });

  it('asks again once after a client came back, the last answer standing meanwhile', async () => {
    slowShell('PATH=/first');
    letGo();
    const shell = owner();
    await shell.read(20_000);
    rmSync(join(dir, 'go'));
    slowShell('PATH=/second');
    shell.askAgain();
    expect(await shell.read(50)).toEqual({ PATH: '/first' });
    shell.askAgain(); // one is running: it is that asking
    letGo();
    await vi.waitFor(async () => expect(await shell.read()).toEqual({ PATH: '/second' }), { timeout: 20_000 });
    await shell.read();
    expect(starts()).toBe(2);
  });
});

// P5 O2 M8 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M8 "The login-shell capture under a unit"): a unit's
// environment is minimal and may carry no SHELL, so the capture's shell is $SHELL, else the passwd entry's, else the
// platform's default.
describe('the login shell the capture runs', () => {
  it('is $SHELL when it is set', () => {
    expect(loginShell({ SHELL: '/usr/bin/fish' }, 'linux', () => '/bin/bash')).toBe('/usr/bin/fish');
  });

  it('is the passwd entry’s shell when $SHELL is unset or empty', () => {
    expect(loginShell({}, 'linux', () => '/bin/bash')).toBe('/bin/bash');
    expect(loginShell({ SHELL: '' }, 'darwin', () => '/opt/homebrew/bin/zsh')).toBe('/opt/homebrew/bin/zsh');
  });

  it('is /bin/zsh on macOS and /bin/sh on Linux when neither names one', () => {
    expect(loginShell({}, 'darwin', () => null)).toBe('/bin/zsh');
    expect(loginShell({}, 'linux', () => null)).toBe('/bin/sh');
    expect(loginShell({ SHELL: '' }, 'linux', () => '')).toBe('/bin/sh');
  });

  it('reads the passwd entry of this process’s user by default', () => {
    expect(loginShell({}, 'linux')).toMatch(/^\//);
  });
});
