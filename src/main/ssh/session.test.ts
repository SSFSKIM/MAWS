// The SSH session under a fake `ssh` (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3,
// A11, A12, A13, A33; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): the argument lists the master, the evaluation and the channels are given, the questions relayed
// and answered, a stop at any moment, and a master that goes away. The real `ssh` against real sshds is
// session.sshd.test.ts, on macOS.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { shutdownSteps } from '../lifecycle/shutdown';
import { endSshNow, openSshSession, SshTimeout, sshEnvironment } from './session';
import { writeFakeSsh, type FakeScenario } from './ssh.fake';
import type { SshAsk, SshPrompt, SshTarget } from './types';

const BUILD_BOX: SshTarget = { kind: 'alias', alias: 'build-box' };
const TYPED: SshTarget = { kind: 'typed', user: 'dev', host: 'build-box.example.com', port: 2222 };
const FIRST_CONTACT = [
  "The authenticity of host 'build-box.example.com (192.0.2.10)' can't be established.",
  'ED25519 key fingerprint is: SHA256:J0ND03+k3y00h8Re+qhZfCydBhltqjg+NjMat9PP5uc',
  'This key is not known by any other names.',
  'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
].join('\n');

const evaluation = (over: Record<string, string> = {}) =>
  Object.entries({ user: 'dev', hostname: 'build-box.example.com', port: '22', stricthostkeychecking: 'ask', userknownhostsfile: '/scratch/known_hosts /scratch/known_hosts2', ...over })
    .map(([key, value]) => `${key} ${value}\n`)
    .join('');

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function rig(scenario: FakeScenario) {
  const root = mkdtempSync(join(tmpdir(), 'maws-sf-'));
  const fakeDir = join(root, 'fake');
  const tmpDir = join(root, 'tmp');
  for (const dir of [fakeDir, tmpDir]) mkdirSync(dir);
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const fake = writeFakeSsh(fakeDir, scenario);
  const deps = { program: fake.program, configFile: null, spawn, env: { ...process.env, ...fake.env }, tmpDir };
  const entries = () =>
    readFileSync(fake.log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { pid: number; argv?: string[]; asked?: string; answer?: { code: number; out: string }; answered?: unknown; command?: string; stdin?: string; refused?: string; request?: string; proxy?: number });
  const leftovers = () => readdirSync(tmpDir);
  cleanups.unshift(() => {
    for (const entry of entries()) {
      if (running(entry.pid)) stop(entry.pid); // a failed case's master
      if (entry.proxy !== undefined && running(entry.proxy)) stop(entry.proxy); // a proxy that outlived its master
    }
  });
  const alive = () => entries().filter((entry) => entry.argv !== undefined && running(entry.pid)).map((entry) => entry.argv!.join(' '));
  return { deps, entries, leftovers, alive };
}

function stop(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // gone already
  }
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const never = new AbortController().signal;
const answering =
  (...answers: Array<string | null>): SshAsk & { asked: SshPrompt[] } => {
    const asked: SshPrompt[] = [];
    const ask = async (prompt: SshPrompt) => {
      asked.push(prompt);
      return answers.shift() ?? null;
    };
    return Object.assign(ask, { asked });
  };

const isMaster = (argv: string[] | undefined) => argv !== undefined && argv.includes('-M') && !argv.includes('-G');
const socketOf = (argv: string[]) => argv[argv.indexOf('-S') + 1]!;

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const within = <T>(ms: number, promise: Promise<T>) =>
  Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms))]);
const PASSPHRASE = "Enter passphrase for key '/Users/dev/.ssh/id_ed25519': ";
const PASSWORD = "dev@build-box.example.com's password: ";
const SENTINEL = 'sentinel-answer-7f3a';

describe('openSshSession under a fake ssh', { timeout: 20_000 }, () => {
  it('evaluates the master’s own command, then passes the floor the evaluation calls for, for each value', async () => {
    for (const [value, floor] of [
      ['true', 'yes'],
      ['false', 'ask'],
      ['ask', 'ask'],
      ['accept-new', 'ask'],
      ['off', 'ask'],
    ] as const) {
      const { deps, entries } = rig({ evaluation: evaluation({ stricthostkeychecking: value, port: '2222' }) });
      const session = await openSshSession(TYPED, deps, answering(), never);
      const lists = entries().flatMap((entry) => (entry.argv ? [entry.argv] : []));
      const master = lists.find(isMaster)!;
      const evaluated = lists.find((argv) => argv.includes('-G'))!;
      expect(master.filter((arg) => arg.startsWith('StrictHostKeyChecking='))).toEqual([`StrictHostKeyChecking=${floor}`]);
      const check = master.indexOf(`StrictHostKeyChecking=${floor}`) - 1; // the host check's block, up to `--`
      expect(evaluated).toEqual(['-G', ...master.slice(0, check), ...master.slice(master.indexOf('--'))]);
      expect(master.slice(check, master.indexOf('--'))).toEqual(['-o', `StrictHostKeyChecking=${floor}`, '-o', 'NoHostAuthenticationForLocalhost=no', '-o', 'VerifyHostKeyDNS=no']);
      expect(evaluated).toEqual(expect.arrayContaining(['-N', '-T', '-p', '2222', '-M', '-S']));
      expect(master.slice(-2)).toEqual(['--', 'dev@build-box.example.com']);
      expect(session.resolved).toEqual({ hostname: 'build-box.example.com', user: 'dev', port: 2222, proxyJump: null, floor, keepsHostKeys: true });
      await session.close();
    }
  });

  it('passes NoHostAuthenticationForProxyCommand=no only to an ssh whose evaluation lists the option (Apple’s)', async () => {
    for (const [listed, passed] of [[true, true], [false, false]] as const) {
      const { deps, entries } = rig({ evaluation: evaluation(listed ? { nohostauthenticationforproxycommand: 'yes' } : {}) });
      const session = await openSshSession(TYPED, deps, answering(), never);
      const master = entries().flatMap((entry) => (entry.argv ? [entry.argv] : [])).find(isMaster)!;
      expect(master.includes('NoHostAuthenticationForProxyCommand=no')).toBe(passed);
      await session.close();
    }
  });

  it('reads ssh’s version once, first, and passes ForkAfterAuthentication=no to the evaluation and the master only from 8.7 on', async () => {
    for (const [version, fork] of [
      ['OpenSSH_10.5p1, LibreSSL 3.3.6\n', true],
      ['OpenSSH_8.7p1, OpenSSL 1.1.1k  25 Mar 2021\n', true],
      ['OpenSSH_8.6p1, LibreSSL 3.3.5\n', false],
      ['something that is not a version\n', false],
    ] as const) {
      const { deps, entries } = rig({ evaluation: evaluation(), version });
      const session = await openSshSession(BUILD_BOX, deps, answering(), never);
      const lists = entries().flatMap((entry) => (entry.argv ? [entry.argv] : []));
      expect(lists[0]).toEqual(['-V']);
      expect(lists.filter((argv) => argv.includes('-V'))).toHaveLength(1);
      for (const list of [lists.find((argv) => argv.includes('-G'))!, lists.find(isMaster)!]) {
        expect(list).toContain('BatchMode=no');
        expect(list.includes('ForkAfterAuthentication=no')).toBe(fork);
      }
      await session.close();
    }
  });

  it('takes a -V that failed for an older ssh, whatever it printed', async () => {
    const { deps, entries } = rig({ evaluation: evaluation(), version: 'OpenSSH_10.5p1, LibreSSL 3.3.6\n', versionExit: 255 });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const lists = entries().flatMap((entry) => (entry.argv ? [entry.argv] : []));
    for (const list of [lists.find((argv) => argv.includes('-G'))!, lists.find(isMaster)!]) expect(list).not.toContain('ForkAfterAuthentication=no');
    await session.close();
  });

  it('stops while it reads the version and joins it, even when it ignores SIGTERM, and starts nothing after', async () => {
    const { deps, entries, leftovers } = rig({ evaluation: evaluation(), versionHang: true });
    const stop = new AbortController();
    const opening = openSshSession(BUILD_BOX, deps, answering(), stop.signal);
    while (!entries().some((entry) => entry.argv?.includes('-V'))) await settle(10);
    await settle(200); // its SIGTERM handler is in place
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
    expect(running(entries().find((entry) => entry.argv?.includes('-V'))!.pid)).toBe(false);
    expect(entries().some((entry) => entry.argv?.includes('-G') || isMaster(entry.argv))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('reads a jump host and a known_hosts that keeps nothing from the evaluation', async () => {
    const { deps } = rig({ evaluation: evaluation({ proxyjump: 'jump-1', userknownhostsfile: '/dev/null' }) });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    expect(session.resolved).toMatchObject({ proxyJump: 'jump-1', keepsHostKeys: false });
    await session.close();
  });

  it('runs channels through the master: nothing forwarded, `--` before the destination, stdin in, the exit code out', async () => {
    const { deps, entries } = rig({
      evaluation: evaluation(),
      channels: { "'/home/dev/bin/mawsd' 'keys' '--json'": { stdout: '{"ref":"m-1"}\n', code: 4 } },
    });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const socket = socketOf(entries().find((entry) => isMaster(entry.argv))!.argv!);
    const progress: number[] = [];
    const [keys, piped] = await Promise.all([
      session.run({ program: '/home/dev/bin/mawsd', args: ['keys', '--json'] }),
      session.run(
        { sh: 'cat' },
        {
          stdin: (async function* () {
            yield new TextEncoder().encode('one ');
            yield new TextEncoder().encode('two');
          })(),
          onProgress: (bytes) => progress.push(bytes),
        },
      ),
    ]);
    expect(keys).toEqual({ code: 4, stdout: '{"ref":"m-1"}\n', stderr: '' });
    expect(piped).toEqual({ code: 0, stdout: 'one two', stderr: '' });
    expect(progress).toEqual([4, 7]);
    expect(await session.run({ script: 'uname -s\n' })).toMatchObject({ code: 0, stdout: 'uname -s\n' });
    const channel = entries().find((entry) => entry.argv?.at(-1) === "'/home/dev/bin/mawsd' 'keys' '--json'")!.argv!;
    expect(channel).toEqual([
      '-F', '/dev/null', '-S', socket, '-o', 'ControlMaster=no', '-o', 'BatchMode=yes', '-o', 'ProxyCommand=/usr/bin/false',
      '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-T', '--', 'build-box', "'/home/dev/bin/mawsd' 'keys' '--json'",
    ]);
    expect(entries().filter((entry) => entry.command === 'sh').map((entry) => entry.stdin)).toEqual(['uname -s\n']);
    await session.close();
  });

  it('fails a command whose stdin source fails, with that error, and the session still runs the next', async () => {
    const { deps } = rig({ evaluation: evaluation(), channels: { "sh -c 'cat >/dev/null'": { code: 0, holdMs: 60_000 } } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const broken = new Error('the pack could not be read');
    const source = (async function* () {
      yield new TextEncoder().encode('part');
      throw broken;
    })();
    await expect(session.run({ sh: 'cat >/dev/null' }, { stdin: source })).rejects.toBe(broken);
    expect(await session.run({ sh: 'true' })).toMatchObject({ code: 0 });
    await session.close();
  });

  it('takes a remote exit of 255 as the command’s while the master lives', async () => {
    const { deps } = rig({ evaluation: evaluation(), channels: { "sh -c 'exit 255'": { code: 255 } } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    expect(await session.run({ sh: 'exit 255' })).toEqual({ code: 255, stdout: '', stderr: '' });
    await session.close();
  });

  it('relays each question with its kind and origin, writes the answer back, and marks a question asked again', async () => {
    const password = "dev@build-box.example.com's password: ";
    const { deps, entries } = rig({
      evaluation: evaluation({ userknownhostsfile: '/dev/null' }),
      questions: [
        { text: FIRST_CONTACT, expect: 'yes' },
        { text: password },
        { text: password, expect: 'right' },
      ],
    });
    const ask = answering('yes', 'wrong', 'right');
    const session = await openSshSession(BUILD_BOX, deps, ask, never);
    expect(ask.asked).toEqual([
      expect.objectContaining({ kind: 'host-key', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, fingerprint: 'SHA256:J0ND03+k3y00h8Re+qhZfCydBhltqjg+NjMat9PP5uc', kept: false }),
      { kind: 'password', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, again: false },
      { kind: 'password', origin: { kind: 'host', host: 'build-box.example.com', destination: true }, again: true },
    ]);
    expect(entries().flatMap((entry) => (entry.answer ? [entry.answer] : []))).toEqual([
      { code: 0, out: 'yes' },
      { code: 0, out: 'wrong' },
      { code: 0, out: 'right' },
    ]);
    await session.close();
  });

  it('ends a refused first contact `host-key-refused`, and any other cancelled question `cancelled`, leaving nothing', async () => {
    const refused = rig({ evaluation: evaluation(), questions: [{ text: FIRST_CONTACT, expect: 'yes', failWith: 'Host key verification failed.\n' }] });
    await expect(openSshSession(BUILD_BOX, refused.deps, answering(null), never)).rejects.toMatchObject({ reason: 'host-key-refused' });
    expect(refused.leftovers()).toEqual([]);

    const cancelled = rig({ evaluation: evaluation(), questions: [{ text: "Enter passphrase for key '/Users/dev/.ssh/id_ed25519': ", expect: 'x' }] });
    await expect(openSshSession(BUILD_BOX, cancelled.deps, answering(null), never)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(cancelled.leftovers()).toEqual([]);
  });

  it('names why the master failed, and leaves nothing', async () => {
    const { deps, leftovers, alive } = rig({ evaluation: evaluation(), master: { fail: 'ssh: connect to host 192.0.2.10 port 22: Connection refused\n' } });
    await expect(openSshSession(BUILD_BOX, deps, answering(), never)).rejects.toEqual({
      reason: 'refused-port',
      technical: 'ssh: connect to host 192.0.2.10 port 22: Connection refused',
    });
    expect(leftovers()).toEqual([]);
    expect(alive()).toEqual([]);
  });

  it('fails an evaluation ssh refuses, with what it said, and starts no master', async () => {
    const { deps, entries, leftovers } = rig({ evaluation: '', evaluationExit: 255, evaluationStderr: '/scratch/config line 3: Bad configuration option: frobnicate\n' });
    await expect(openSshSession(BUILD_BOX, deps, answering(), never)).rejects.toEqual({ reason: 'connection-lost', technical: '/scratch/config line 3: Bad configuration option: frobnicate' });
    expect(entries().some((entry) => isMaster(entry.argv))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('asks one question at a time: the second waits for the first’s answer', async () => {
    const { deps } = rig({ evaluation: evaluation(), questions: [{ parallel: ['(dev@build-box.example.com) First code: ', '(dev@build-box.example.com) Second code: '] }] });
    const order: string[] = [];
    const gate: { release: (() => void) | null } = { release: null };
    const ask: SshAsk = async (prompt) => {
      const text = prompt.kind === 'challenge' ? prompt.text : '';
      order.push(`ask ${text}`);
      if (order.length === 1) await new Promise<void>((resolve) => (gate.release = resolve));
      order.push(`answer ${text}`);
      return 'ok';
    };
    const opening = openSshSession(BUILD_BOX, deps, ask, never);
    while (gate.release === null) await settle(10);
    await settle(300); // both helpers have long since connected, in whichever order
    expect(order).toHaveLength(1);
    gate.release!();
    const session = await opening;
    const [first, second] = [order[0]!.slice(4), order[2]!.slice(4)];
    expect(new Set([first, second])).toEqual(new Set(['First code: ', 'Second code: ']));
    expect(order).toEqual([`ask ${first}`, `answer ${first}`, `ask ${second}`, `answer ${second}`]);
    await session.close();
  });

  it('withdraws a notice when its helper goes away', async () => {
    const { deps } = rig({ evaluation: evaluation(), questions: [{ notice: 'Confirm user presence for key ED25519-SK SHA256:x', forMs: 1_500 }] });
    const notices: Array<{ prompt: SshPrompt; withdrawn: AbortSignal }> = [];
    const session = await openSshSession(
      BUILD_BOX,
      deps,
      (prompt, withdrawn) => {
        notices.push({ prompt, withdrawn });
        return new Promise(() => {}); // a notice is never answered
      },
      never,
    );
    expect(notices.map((notice) => notice.prompt)).toEqual([{ kind: 'notice', text: 'Confirm user presence for key ED25519-SK SHA256:x' }]);
    const { withdrawn } = notices[0]!;
    if (!withdrawn.aborted) await new Promise((resolve) => withdrawn.addEventListener('abort', resolve));
    expect(withdrawn.aborted).toBe(true);
    await session.close();
  });

  it('ends the opening `cancelled` when a security key’s notice is cancelled: a touch afterwards signs in nothing', async () => {
    const { deps, leftovers, alive } = rig({ evaluation: evaluation(), questions: [{ notice: 'Confirm user presence for key ED25519-SK SHA256:x', forMs: 5_000 }] });
    const opening = openSshSession(BUILD_BOX, deps, async (prompt) => (prompt.kind === 'notice' ? null : 'yes'), never);
    await expect(within(4_000, opening)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(leftovers()).toEqual([]);
    expect(alive()).toEqual([]);
  });

  it('stops while the master connects: rejected `cancelled`, no process, no socket, no directory (A33)', async () => {
    const { deps, leftovers, alive, entries } = rig({ evaluation: evaluation(), master: { hang: true } });
    const stop = new AbortController();
    const opening = openSshSession(BUILD_BOX, deps, answering(), stop.signal);
    while (!entries().some((entry) => isMaster(entry.argv))) await settle(10);
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
    expect(alive()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('stops while a question waits: the question withdrawn, nothing left (A33)', async () => {
    const { deps, leftovers, alive } = rig({ evaluation: evaluation(), questions: [{ text: FIRST_CONTACT, expect: 'yes' }] });
    const stop = new AbortController();
    const question: { withdrawn: AbortSignal | null } = { withdrawn: null };
    const opening = openSshSession(
      BUILD_BOX,
      deps,
      (_prompt, withdrawn) => {
        question.withdrawn = withdrawn;
        return new Promise(() => {});
      },
      stop.signal,
    );
    while (question.withdrawn === null) await settle(10);
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
    expect(question.withdrawn!.aborted).toBe(true);
    expect(alive()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('refuses at once when the stop came first, and makes nothing', async () => {
    const { deps, entries, leftovers } = rig({ evaluation: evaluation() });
    const stop = new AbortController();
    stop.abort();
    await expect(openSshSession(BUILD_BOX, deps, answering(), stop.signal)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(entries()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('stops during the allocation of its directory: nothing made, nothing started', async () => {
    const { deps, entries, leftovers } = rig({ evaluation: evaluation() });
    const stop = new AbortController();
    const opening = openSshSession(BUILD_BOX, deps, answering(), stop.signal);
    stop.abort(); // while mkdtemp is in flight
    await expect(opening).rejects.toEqual({ reason: 'cancelled', technical: '' });
    expect(entries()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('fails a directory it cannot make as a failure, not a raw error', async () => {
    const { deps } = rig({ evaluation: evaluation() });
    await expect(openSshSession(BUILD_BOX, { ...deps, tmpDir: join(deps.tmpDir, 'missing') }, answering(), never)).rejects.toMatchObject({ reason: 'connection-lost' });
  });

  it('stops at any moment of the opening and leaves nothing, whenever the stop lands', async () => {
    for (const delay of [0, 1, 2, 5, 10, 20, 40, 80, 160]) {
      const { deps, leftovers, alive } = rig({ evaluation: evaluation(), master: { hang: true } });
      const stop = new AbortController();
      const opening = openSshSession(BUILD_BOX, deps, answering(), stop.signal);
      setTimeout(() => stop.abort(), delay);
      await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
      expect(alive()).toEqual([]);
      expect(leftovers()).toEqual([]);
    }
  });

  it('stops during the evaluation and joins it before rejecting, even when it ignores SIGTERM', async () => {
    const { deps, entries, leftovers } = rig({ evaluation: '', evaluationHang: true });
    const stop = new AbortController();
    const opening = openSshSession(BUILD_BOX, deps, answering(), stop.signal);
    while (!entries().some((entry) => entry.argv?.includes('-G'))) await settle(10);
    await settle(200); // its SIGTERM handler is in place
    stop.abort();
    await expect(opening).rejects.toMatchObject({ reason: 'cancelled' });
    const evaluation_ = entries().find((entry) => entry.argv?.includes('-G'))!;
    expect(running(evaluation_.pid)).toBe(false);
    expect(entries().some((entry) => isMaster(entry.argv))).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('ends the opening at the first cancelled question, though ssh would go on and sign in another way', async () => {
    const { deps, alive, leftovers } = rig({ evaluation: evaluation(), questions: [{ text: PASSPHRASE }, { text: PASSWORD }] });
    const ask = answering(null, 'would-sign-in');
    await expect(openSshSession(BUILD_BOX, deps, ask, never)).rejects.toMatchObject({ reason: 'cancelled' });
    expect(ask.asked.map((prompt) => prompt.kind)).toEqual(['passphrase']);
    expect(alive()).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('ends a first contact refused by Cancel or by an explicit no `host-key-refused`, though ssh would go on', async () => {
    for (const answer of [null, 'no', ' No ']) {
      const { deps, alive } = rig({ evaluation: evaluation(), questions: [{ text: FIRST_CONTACT }] });
      await expect(openSshSession(BUILD_BOX, deps, answering(answer), never)).rejects.toMatchObject({ reason: 'host-key-refused' });
      expect(alive()).toEqual([]);
    }
    const refused = rig({ evaluation: evaluation(), questions: [{ text: FIRST_CONTACT, expect: 'yes', failWith: 'Host key verification failed.\n' }] });
    await expect(openSshSession(BUILD_BOX, refused.deps, answering('no'), never)).rejects.toMatchObject({ reason: 'host-key-refused' });
  });

  it('keeps every answer out of the technical text once one was given: the matched words, or the exit', async () => {
    const matched = rig({
      evaluation: evaluation(),
      questions: [{ text: PASSWORD, expect: 'other', echo: true, failWith: `Received disconnect: ${SENTINEL}\ndev@build-box.example.com: Permission denied (publickey,password).\n` }],
    });
    const failed = await openSshSession(BUILD_BOX, matched.deps, answering(SENTINEL), never).catch((error: unknown) => error);
    expect(failed).toEqual({ reason: 'auth', technical: 'Permission denied' });

    const unmatched = rig({ evaluation: evaluation(), questions: [{ text: PASSWORD, expect: 'other', echo: true, failWith: `odd: ${SENTINEL}\n` }] });
    expect(await openSshSession(BUILD_BOX, unmatched.deps, answering(SENTINEL), never).catch((error: unknown) => error)).toEqual({ reason: 'connection-lost', technical: 'ssh exited 255' });

    const later = rig({ evaluation: evaluation(), questions: [{ text: '(dev@build-box.example.com) Code: ', echo: true }], master: { dieAfterMs: 200 } });
    const session = await openSshSession(BUILD_BOX, later.deps, answering(SENTINEL), never);
    const lost = await new Promise<{ technical: string }>((resolve) => session.onLost(resolve));
    expect(lost.technical).not.toContain(SENTINEL);
    await session.close();
  });

  it('keeps the last lines ssh printed while no password, passphrase or challenge was answered', async () => {
    const { deps } = rig({
      evaluation: evaluation(),
      questions: [{ text: FIRST_CONTACT, expect: 'yes' }],
      master: { fail: 'Banner line\nssh: connect to host 192.0.2.10 port 22: Connection refused\n' },
    });
    expect(await openSshSession(BUILD_BOX, deps, answering('yes'), never).catch((error: unknown) => error)).toEqual({
      reason: 'refused-port',
      technical: 'Banner line\nssh: connect to host 192.0.2.10 port 22: Connection refused',
    });
  });

  it('closes, and fails an opening, in bounded time when a proxy ignores SIGTERM and holds the master’s stderr, and the proxy does not outlive it', async () => {
    const proxiesAlive = (r: ReturnType<typeof rig>) => r.entries().flatMap((entry) => (entry.proxy !== undefined && running(entry.proxy) ? [entry.proxy] : []));
    const live = rig({ evaluation: evaluation(), master: { proxy: true } });
    const session = await openSshSession(BUILD_BOX, live.deps, answering(), never);
    await within(8_000, session.close());
    expect(live.leftovers()).toEqual([]);
    await expect.poll(() => proxiesAlive(live), { timeout: 2_000 }).toEqual([]);
    const failing = rig({ evaluation: evaluation(), master: { proxy: true, fail: 'ssh: connect to host 192.0.2.10 port 22: Connection refused\n' } });
    await expect(within(8_000, openSshSession(BUILD_BOX, failing.deps, answering(), never))).rejects.toMatchObject({ reason: 'refused-port' });
    expect(failing.leftovers()).toEqual([]);
    await expect.poll(() => proxiesAlive(failing), { timeout: 2_000 }).toEqual([]);
  });

  it('fails a command whose output passed the limit instead of handing back a clipped stdout', async () => {
    const big = 'x'.repeat(4 * 1024 * 1024 + 10);
    const { deps } = rig({ evaluation: evaluation(), channels: { "sh -c 'big'": { code: 0, stdout: big }, "sh -c 'big255'": { code: 255, stdout: big } } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    await expect(session.run({ sh: 'big' })).rejects.toThrow(/more than/);
    await expect(session.run({ sh: 'big255' })).rejects.toThrow(/more than/); // the command's own 255, with the master alive
    await session.close();
  });

  it('reports a master that went away, and a channel then fails `connection-lost` without running its command', async () => {
    const { deps, entries } = rig({ evaluation: evaluation(), master: { dieAfterMs: 200 } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const lost = new Promise((resolve) => session.onLost(resolve));
    expect(await lost).toMatchObject({ reason: 'connection-lost' });
    await expect(session.run({ sh: 'touch ran' })).rejects.toMatchObject({ reason: 'connection-lost' });
    expect(entries().some((entry) => entry.command === "sh -c 'touch ran'")).toBe(false);
    await session.close();
  });

  it('finds a master gone from a channel’s own failure', async () => {
    const { deps, entries } = rig({ evaluation: evaluation() });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const master = entries().find((entry) => isMaster(entry.argv))!;
    process.kill(master.pid, 'SIGKILL');
    const lost: unknown[] = [];
    session.onLost((failure) => lost.push(failure));
    await expect(session.run({ sh: 'touch ran' })).rejects.toMatchObject({ reason: 'connection-lost' });
    expect(entries().some((entry) => entry.command === "sh -c 'touch ran'")).toBe(false);
    expect(lost).toHaveLength(1);
    await session.close();
  });

  it('ends a command that outlives its time, and the session still runs the next', async () => {
    const { deps } = rig({ evaluation: evaluation(), channels: { "sh -c 'sleep 60'": { code: 0, holdMs: 60_000 } } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    await expect(session.run({ sh: 'sleep 60' }, { timeoutMs: 200 })).rejects.toBeInstanceOf(SshTimeout);
    expect(await session.run({ sh: 'true' })).toMatchObject({ code: 0 });
    await session.close();
  });

  it('closes by asking the master to exit, which is not a loss, and leaves nothing', async () => {
    const { deps, entries, leftovers, alive } = rig({ evaluation: evaluation() });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    const lost: unknown[] = [];
    session.onLost((failure) => lost.push(failure));
    await session.close();
    await session.close();
    const socket = socketOf(entries().find((entry) => isMaster(entry.argv))!.argv!);
    expect(entries().find((entry) => entry.argv?.includes('-O'))!.argv).toEqual(['-F', '/dev/null', '-S', socket, '-O', 'exit', '--', 'build-box']);
    expect(entries().some((entry) => entry.request === 'exit')).toBe(true);
    expect(lost).toEqual([]);
    expect(alive()).toEqual([]);
    expect(leftovers()).toEqual([]);
    await expect(session.run({ sh: 'true' })).rejects.toMatchObject({ reason: 'connection-lost' });
  });
});

describe('the quit (A33): ended at once, whatever a slow close did', { timeout: 20_000 }, () => {
  // Electron's `app` as the shutdown list sees it: will-quit with a preventable event, and exit()
  function quitting(boundMs: number) {
    const app = Object.assign(new EventEmitter(), { exited: false, exit: () => void (app.exited = true) });
    const steps = shutdownSteps(app, boundMs);
    const quit = () => app.emit('will-quit', { preventDefault: () => {} });
    return { app, steps, quit };
  }

  it('a slow close preempted by the bound still leaves no ssh process and no askpass directory at the exit', async () => {
    const { deps, leftovers, alive, entries } = rig({ evaluation: evaluation(), channels: { "sh -c 'slow'": { code: 0, stdout: 'x', holdMs: 10_000 } } });
    const session = await openSshSession(BUILD_BOX, deps, answering(), never);
    void session.run({ sh: 'slow' }).catch(() => undefined); // a channel under way
    while (!entries().some((entry) => entry.command === "sh -c 'slow'")) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(leftovers()).toHaveLength(1);
    const { app, steps, quit } = quitting(200);
    steps.add('ssh add', () => new Promise<void>(() => {})); // the run's close, slower than the bound
    steps.last('ssh add, at once', endSshNow);
    quit();
    await expect.poll(() => app.exited, { timeout: 2_000 }).toBe(true);
    // at the exit itself, synchronously: nothing left to wait for
    expect(leftovers()).toEqual([]);
    await expect.poll(() => alive(), { timeout: 1_000 }).toEqual([]);
  });
});

describe('sshEnvironment (A11)', () => {
  it('takes SSH_AUTH_SOCK from the login shell only when the app has none', () => {
    expect(sshEnvironment({ PATH: '/usr/bin' }, { SSH_AUTH_SOCK: '/agent/a', OTHER: 'x' })).toEqual({ PATH: '/usr/bin', SSH_AUTH_SOCK: '/agent/a' });
    expect(sshEnvironment({ SSH_AUTH_SOCK: '/agent/app' }, { SSH_AUTH_SOCK: '/agent/shell' })).toEqual({ SSH_AUTH_SOCK: '/agent/app' });
    expect(sshEnvironment({ PATH: '/usr/bin' }, {})).toEqual({ PATH: '/usr/bin' });
  });
});
