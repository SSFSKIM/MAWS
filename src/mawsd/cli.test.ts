// `mawsd`'s command line (P5 O2 M6; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M6 "The commands"), against the
// daemon in this process (test/support/mawsd-scene.ts: stand-in hosts on real sockets) over its real `machine.sock`, and
// fake unit managers (test/support/fake-units.ts) in a scratch home: what each command prints and exits with, the daemon
// up and down, and the secret-reading commands' path (stdin or a prompt, never argv; sent as `secret`; never logged or
// printed), `enroll`'s here, which `endpoint provision` shares but for its own wait.
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { readOrMintMachineRef } from '@shared/machine/identity-file';
import { fakePack, packProgram } from '../../test/support/fake-pack';
import { FakeManagers } from '../../test/support/fake-units';
import { MemoryLock } from '../../test/support/memory-lock';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { runCli, type CliDeps } from './cli';
import type { EndpointModule } from './endpoint-seam';
import { REQUEST_TIMEOUT_MS } from './machine-client';
import type { UnitProgram } from './units/unit';
import { ADMIT_MS, REDEEM_BUDGET_MS } from '@shared/machine/enroll-budgets';

let scene: MawsdScene;
let managers: FakeManagers;

beforeEach(() => {
  scene = new MawsdScene('maws-cl-');
  managers = new FakeManagers();
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

interface Ran {
  code: number;
  out: string;
  err: string;
}

async function cli(argv: string[], extra: Partial<CliDeps> = {}): Promise<Ran> {
  let out = '';
  let err = '';
  const home = join(scene.root, 'home');
  mkdirSync(home, { recursive: true });
  const code = await runCli(argv, {
    env: { MAWS_USER_DATA: scene.root },
    platform: 'darwin',
    home,
    cwd: scene.root,
    uid: 501,
    user: 'u',
    out: (text) => void (out += text),
    err: (text) => void (err += text),
    stdin: { isTTY: false, read: async () => '', prompt: async () => '' },
    run: managers.run,
    sleep: async () => {},
    now: () => Date.now(),
    self: { runtime: '/opt/maws/node', entry: '/opt/maws/out/main/mawsd.js', electron: false },
    build: 'cli-test',
    installLock: new MemoryLock().lock, // board ticket 934: a Linux pack install's lock, flock(1) in a real one
    ...extra,
  });
  return { code, out, err };
}

class FakeEndpoint implements EndpointModule {
  readonly calls: [string, readonly string[], string | undefined][] = [];
  answer = { code: 0, out: 'done' };
  held: Promise<void> | null = null; // when set, every answer waits for it
  async start(): Promise<void> {}
  async stop(): Promise<void> {}
  status(): unknown {
    return { enrolled: false };
  }
  enrollment(): null {
    return null;
  }
  async cli(command: string, args: readonly string[], secret?: string): Promise<{ code: number; out: string }> {
    this.calls.push([command, args, secret]);
    await this.held;
    return this.answer;
  }
}

describe('mawsd status', () => {
  // O16 M5: the engine host's idle release and its gate, read from its own status through machine.sock
  it('running: a release line after the engine host’s, with the gate’s counts (held ones named only when there are any)', async () => {
    const supervisor = (gate: { armed: number; observed: number; unhealthy: number; absent: number } | undefined, role = 'server', idleMs: number | null = 86_400_000) => ({
      mode: 'detached', pid: 1, startedAt: '2026-10-31T00:00:00.000Z', buildId: 'b', protocol: 3, wire: 'w', liveSessions: 2, rows: 2, idleExitMs: null, idleExitAt: null,
      exitWhenIdle: false, socketPath: null, logPath: null, orphansKilled: 0, release: { role, idleMs, ...(gate && { gate }) },
    });
    let answer: unknown = supervisor({ armed: 0, observed: 1, unhealthy: 0, absent: 0 });
    scene.engineSpawn = { answers: { 'host.supervisorStatus': () => answer } };
    await scene.start({ role: 'server' });
    const line = async () => (await cli(['status'])).out.trimEnd().split('\n');
    const lines = await line();
    expect(lines[4]).toMatch(/^engine host {2}ready · pid \d+ · build \S+ · 2 live$/);
    expect(lines[5]).toBe('release      server, 24 h; gate observed 1, armed 0');
    expect(lines[6]).toBe('pty host     parked');
    answer = supervisor({ armed: 1, observed: 1, unhealthy: 2, absent: 3 }, 'laptop', 600_000);
    expect((await line())[5]).toBe('release      laptop, 10 min; gate observed 1, armed 1, unhealthy 2, absent 3');
    answer = supervisor(undefined, 'laptop', null); // an engine host before O16
    expect((await line())[5]).toBe('release      laptop, never');
    answer = null; // one whose status this build cannot read: no line
    expect((await line())[5]).toBe('pty host     parked');
  });

  it('running, --json: the daemon’s status with its machine ref as `machine`', async () => {
    const daemon = await scene.start();
    const { code, out } = await cli(['status', '--json']);
    expect(code).toBe(0);
    const json = JSON.parse(out) as Record<string, unknown>;
    expect(json).toMatchObject({ running: true, pid: process.pid, kind: 'private', machine: daemon.ref, profile: scene.root, unit: null });
  });

  it('stopped: the unit, the log’s path and the machine ref read from the profile, exit 3', async () => {
    const ref = readOrMintMachineRef(scene.root);
    const { code, out } = await cli(['status']);
    expect(code).toBe(3);
    expect(out).toBe(['mawsd not running', 'unit none', `log ${join(scene.root, 'mawsd', 'mawsd.log')}`, `machine ${ref}`, ''].join('\n'));
    expect(managers.calls).toEqual([]); // a profile with no unit asks no manager

    const json = await cli(['status', '--json', '--label', 'dev.maws.mawsd.e2e-5']);
    expect(json.code).toBe(3);
    expect(JSON.parse(json.out)).toEqual({ running: false, unit: { label: 'dev.maws.mawsd.e2e-5', installed: false, loaded: false }, logPath: join(scene.root, 'mawsd', 'mawsd.log'), machine: ref });
  });

  it('a mawsd directory that is not private counts as unreachable, saying why', async () => {
    mkdirSync(join(scene.root, 'mawsd'), { recursive: true, mode: 0o755 });
    const { code, err } = await cli(['status']);
    expect(code).toBe(3);
    expect(err).toContain(`${join(scene.root, 'mawsd')} is mode 0755, more open than 0700`);
  });
});

describe('mawsd restart', () => {
  it('a private daemon: daemon.restart, and it exits 75', async () => {
    await scene.start();
    const { code, out } = await cli(['restart']);
    expect(code).toBe(0);
    expect(out).toContain(`asked mawsd (pid ${process.pid}) to restart`);
    await until(() => scene.exits.includes(75), 5_000, 'mawsd to exit 75');
    expect(managers.calls).toEqual([]);
  });

  it('a unit daemon: kickstart -k through launchctl', async () => {
    const label = 'dev.maws.mawsd.e2e-6';
    expect((await cli(['install', '--label', label])).code).toBe(0);
    managers.calls.length = 0;
    const { code, out } = await cli(['restart', '--label', label]);
    expect(code).toBe(0);
    expect(managers.changes()).toEqual([`launchctl kickstart -k gui/501/${label}`]);
    expect(out).toContain(`restarted ${label}`);
  });
});

describe('mawsd logs', () => {
  const write = (path: string, text: string) => {
    mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(path, text);
  };

  it('prints the three logs from their files, the daemon down, a rotated generation first', async () => {
    const daemonLog = join(scene.root, 'mawsd', 'mawsd.log');
    const engineLog = join(scene.root, 'supervisor', 'host.log');
    write(`${daemonLog}.1`, 'old daemon line\n');
    write(daemonLog, 'daemon line\n');
    write(engineLog, 'engine line\n');
    const { code, out } = await cli(['logs']);
    expect(code).toBe(0);
    expect(out).toBe(
      [`==> ${daemonLog} <==`, 'old daemon line', 'daemon line', '', `==> ${engineLog} <==`, 'engine line', '', `==> ${join(scene.root, 'mawsd', 'pty-host', 'host.log')} (no log yet) <==`, ''].join('\n'),
    );
    const engine = await cli(['logs', '--host', 'engine']);
    expect(engine).toEqual({ code: 0, out: 'engine line\n', err: '' });
    expect((await cli(['logs', '--host', 'kernel'])).code).toBe(1);
  });

  it('--follow prints what is appended until it is stopped', async () => {
    const daemonLog = join(scene.root, 'mawsd', 'mawsd.log');
    write(daemonLog, 'first\n');
    const stop = new AbortController();
    let out = '';
    const following = cli(['logs', '--host', 'daemon', '--follow'], {
      out: (text) => void (out += text),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))),
      follow: { intervalMs: 10, signal: stop.signal },
    });
    await until(() => out === 'first\n', 2_000, 'the first line');
    appendFileSync(daemonLog, 'second\n');
    await until(() => out === 'first\nsecond\n', 2_000, 'the appended line');
    renameSync(daemonLog, `${daemonLog}.1`); // a rotation, as openSupervisorLog makes it
    writeFileSync(daemonLog, 'after rotation\n');
    await until(() => out.endsWith('after rotation\n'), 2_000, 'the rotated file');
    stop.abort();
    await expect(following).resolves.toMatchObject({ code: 0 });
  });
});

describe('mawsd keys and endpoint, the daemon down', () => {
  it('exit 3', async () => {
    expect((await cli(['keys'])).code).toBe(3);
    expect((await cli(['endpoint', 'revoke'])).code).toBe(3);
  });
});

describe('mawsd enroll, keys and endpoint, through an endpoint module', () => {
  it('enroll sends its code from piped stdin as `secret`, with its flags; the module’s code and output come back; nothing logs the code', async () => {
    const endpoint = new FakeEndpoint();
    endpoint.answer = { code: 4, out: 'hub confirmed; not yet listed in the org state' };
    await scene.start({ endpoint });
    const { code, out, err } = await cli(['enroll', '--name', 'mini', '--replace', '--wait', '--json'], { stdin: { isTTY: false, read: async () => '  CODE-SECRET-2\n', prompt: async () => 'wrong' } });
    expect(code).toBe(4);
    expect(out).toBe('hub confirmed; not yet listed in the org state\n');
    expect(endpoint.calls).toEqual([['enroll', ['--name', 'mini', '--replace', '--wait', '300', '--json'], 'CODE-SECRET-2']]);
    expect(`${out}${err}${scene.logs.join('\n')}`).not.toContain('CODE-SECRET-2');
  });

  // board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A28): without --wait the module may
  // spend its redemption's and its admission's budgets before it answers exit 4, so the request waits that long and the
  // default besides; --wait's seconds come on top. The test's clock runs the request's deadline and the module's answer.
  it('enroll waits for the module as long as its redemption and admission may take, plus --wait’s seconds', async () => {
    const endpoint = new FakeEndpoint();
    endpoint.answer = { code: 4, out: 'hub confirmed; not yet listed in the org state' };
    await scene.start({ endpoint });
    const deadline = REDEEM_BUDGET_MS + ADMIT_MS + REQUEST_TIMEOUT_MS;
    const stdin = { isTTY: false, read: async () => 'CODE-SECRET-6\n', prompt: async () => '' };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // the module answers after `answerAtMs` of the test's clock from the request's arrival
      const enroll = async (args: string[], answerAtMs: number) => {
        endpoint.calls.length = 0;
        endpoint.held = new Promise<void>((done) => setTimeout(done, answerAtMs));
        const ran = cli(['enroll', ...args], { stdin });
        await vi.waitFor(() => expect(endpoint.calls).toHaveLength(1));
        await vi.advanceTimersByTimeAsync(answerAtMs + 1_000);
        return ran;
      };
      expect(await enroll([], 12_000)).toEqual({ code: 4, out: 'hub confirmed; not yet listed in the org state\n', err: '' });
      expect(await enroll([], deadline + 3_000)).toEqual({ code: 1, out: '', err: `mawsd did not answer daemon.endpoint within ${deadline / 1000} s\n` });
      expect((await enroll(['--wait', '5'], deadline + 3_000)).code).toBe(4);
      expect(endpoint.calls).toEqual([['enroll', ['--wait', '5'], 'CODE-SECRET-6']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['approved', 'ended', 'other'])('at the prompt compare the posted key, then report %s without sending the code again', async (end) => {
    const endpoint = new FakeEndpoint();
    const machine = { name: 'studio', ref: 'studio-ref', keyId: 'candidate-id', org: 'northwind' };
    endpoint.answer = { code: 0, out: JSON.stringify({ state: 'waiting', ...machine, canEnd: true }) };
    await scene.start({ endpoint });
    const ran = await cli(['enroll'], {
      stdin: { isTTY: true, read: async () => 'wrong', prompt: async () => 'prompt-secret' },
      sleep: async () => {
        endpoint.answer = { code: 0, out: JSON.stringify(end === 'ended' ? { state: 'empty' } : { state: 'approved', ...machine, keyId: end === 'other' ? 'other' : machine.keyId }) };
      },
    });
    expect(ran.out).toMatch(/compare.*mac/i);
    for (const value of Object.values(machine)) expect(ran.out).toContain(value);
    expect(ran.out).toMatch(/Org.*unverified.*northwind/i);
    expect(ran.out).toMatch(/Ctrl-C.*keep.*run the line again/i);
    expect(ran.code).toBe(end === 'approved' ? 0 : 1);
    expect(ran.out + ran.err).toMatch(end === 'approved' ? /approved/i : /ended|changed/i);
    expect(endpoint.calls.map((c) => c[2])).toEqual(['prompt-secret', undefined]);
    expect(ran.out + ran.err + scene.logs.join('')).not.toContain('prompt-secret');
  });

  it('enroll at a terminal reads its code from a hidden prompt', async () => {
    const endpoint = new FakeEndpoint();
    await scene.start({ endpoint });
    endpoint.answer = { code: 0, out: JSON.stringify({ state: 'approved', name: 'studio', ref: 'ref', keyId: 'key' }) };
    const prompt = vi.fn(async () => 'CODE-SECRET-3');
    const { code } = await cli(['enroll', '--wait', '5'], { stdin: { isTTY: true, read: async () => 'wrong', prompt } });
    expect(code).toBe(0);
    expect(prompt).toHaveBeenCalledOnce();
    expect(endpoint.calls).toEqual([['local-enrollment', ['prompt', '--wait', '5'], 'CODE-SECRET-3']]);
  });

  it('enroll refuses an argument that is not one of its flags, never echoing it, and sends nothing', async () => {
    const endpoint = new FakeEndpoint();
    await scene.start({ endpoint });
    const { code, out, err } = await cli(['enroll', 'CODE-SECRET-4']);
    expect(code).toBe(1);
    expect(`${out}${err}`).not.toContain('CODE-SECRET-4');
    expect(err).toContain('never from the command line');
    expect((await cli(['enroll', '--name'])).code).toBe(1);
    expect((await cli(['endpoint', 'enroll', '--token=CODE-SECRET-5'])).code).toBe(1);
    expect(endpoint.calls).toEqual([]);
  });

  // `endpoint provision` (P5 O14 M1) reads its code as `enroll` does; given no `--wait`, its module waits 300 s by itself,
  // so the request must outlast the 10 s of any other endpoint command
  it('endpoint provision sends its code from piped stdin as `secret`, with its flags, waits past the request’s default with no --wait, and nothing logs the code', async () => {
    const endpoint = new FakeEndpoint();
    endpoint.answer = { code: 0, out: 'provisioned: d1_vm in o, certified under the delegation d1' };
    await scene.start({ endpoint });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      endpoint.held = new Promise<void>((done) => setTimeout(done, REQUEST_TIMEOUT_MS + 1_500));
      const ran = cli(['endpoint', 'provision', '--name', 'd1_vm', '--json'], { stdin: { isTTY: false, read: async () => 'PROVISION-SECRET-1\n', prompt: async () => 'wrong' } });
      await vi.waitFor(() => expect(endpoint.calls).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 2_500);
      const { code, out, err } = await ran;
      expect({ code, out }).toEqual({ code: 0, out: 'provisioned: d1_vm in o, certified under the delegation d1\n' });
      expect(endpoint.calls).toEqual([['provision', ['--name', 'd1_vm', '--json'], 'PROVISION-SECRET-1']]);
      expect(`${out}${err}${scene.logs.join('\n')}`).not.toContain('PROVISION-SECRET-1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keys and any endpoint command pass through to the module', async () => {
    const endpoint = new FakeEndpoint();
    await scene.start({ endpoint });
    endpoint.answer = { code: 0, out: 'machine x\nkey ed25519:abc (file)' };
    expect(await cli(['keys', '--json'])).toEqual({ code: 0, out: 'machine x\nkey ed25519:abc (file)\n', err: '' });
    endpoint.answer = { code: 1, out: 'refusing its state' };
    expect(await cli(['endpoint', 'policy', '--read-only', 'on'])).toEqual({ code: 1, out: '', err: 'refusing its state\n' });
    expect(endpoint.calls).toEqual([
      ['keys', ['--json'], undefined],
      ['policy', ['--read-only', 'on'], undefined],
    ]);
  });

  // `endpoint revoke|grant <file|->` (P5 O10 M10): the daemon reads a file in its own working directory, not the
  // caller's, and has no stdin of its own, so `-` is read here and sent as the request's `secret`, and a relative path is
  // made the caller's.
  it('endpoint revoke and grant send `-`’s stdin as `secret`', async () => {
    const endpoint = new FakeEndpoint();
    await scene.start({ endpoint });
    const state = '{"state":{"version":7}}\n';
    expect((await cli(['endpoint', 'revoke', '-'], { stdin: { isTTY: false, read: async () => state, prompt: async () => 'wrong' } })).code).toBe(0);
    expect((await cli(['endpoint', 'grant', '-'], { stdin: { isTTY: true, read: async () => '{"body":{}}', prompt: async () => 'wrong' } })).code).toBe(0);
    expect(endpoint.calls).toEqual([
      ['revoke', ['-'], state],
      ['grant', ['-'], '{"body":{}}'],
    ]);
  });

  it('endpoint revoke and grant name a file by the caller’s path: a relative one made absolute against its working directory', async () => {
    const endpoint = new FakeEndpoint();
    await scene.start({ endpoint });
    expect((await cli(['endpoint', 'revoke', 'states/next.json'], { cwd: '/home/u/work' })).code).toBe(0);
    expect((await cli(['endpoint', 'grant', '/etc/maws/grant.json'], { cwd: '/home/u/work' })).code).toBe(0);
    expect(endpoint.calls).toEqual([
      ['revoke', ['/home/u/work/states/next.json'], undefined],
      ['grant', ['/etc/maws/grant.json'], undefined],
    ]);
  });

  // `endpoint attest-history` (P5 O14 M4) reads every inventory writer's events from the hub, minutes on a machine with
  // hundreds of writers: its request waits past the 10 s every other endpoint command keeps. P5 O7 M10: `endpoint sync`
  // waits for a read in flight and then its own, each page bounded by the hub client's 30 s, so it waits past the default
  // too. The test's clock runs the three requests' deadlines.
  it('endpoint attest-history and sync wait for the module past the request’s 10 s default; another endpoint command still gives up at 10 s', async () => {
    const endpoint = new FakeEndpoint();
    let release = () => {};
    endpoint.held = new Promise<void>((done) => (release = done));
    endpoint.answer = { code: 0, out: 'verified p/w through 3\n1 verified under mini' };
    await scene.start({ endpoint });
    let attestEnded = false;
    let syncEnded = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const attesting = cli(['endpoint', 'attest-history', '--check']).finally(() => (attestEnded = true));
      const syncing = cli(['endpoint', 'sync', '--json']).finally(() => (syncEnded = true));
      const status = cli(['endpoint', 'status']);
      await vi.waitFor(() => expect(endpoint.calls).toHaveLength(3), { timeout: 4_000 }); // each command has reached the module
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1_500);
      expect(await status).toEqual({ code: 1, out: '', err: `mawsd did not answer daemon.endpoint within ${REQUEST_TIMEOUT_MS / 1000} s\n` });
      expect(attestEnded).toBe(false);
      expect(syncEnded).toBe(false);
      release();
      expect(await attesting).toEqual({ code: 0, out: 'verified p/w through 3\n1 verified under mini\n', err: '' });
      expect((await syncing).code).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('mawsd install and uninstall', () => {
  // MAWS #1048: the unit and the wrappers run its runtime as this program says it is; a runtime --runtime names is
  // taken as the plain Node the usage asks for (a V8 option it lacked would refuse the daemon's start), unless it is
  // this program's own
  it('runs --no-memory-pool where the unit’s runtime is this Electron’s, and nowhere for a runtime --runtime names', async () => {
    const label = 'dev.maws.mawsd.e2e-8';
    const self = { runtime: '/Applications/MAWS.app/Contents/MacOS/MAWS', entry: '/opt/maws/out/main/mawsd.js', electron: true };
    const plist = join(scene.root, 'home', 'Library', 'LaunchAgents', `${label}.plist`);
    const written = () => [plist, join(scene.root, 'mawsd', 'bin', 'mawsd'), join(scene.root, 'mawsd', 'bin', 'maws')].map((file) => readFileSync(file, 'utf8'));
    expect((await cli(['install', '--label', label], { self })).code).toBe(0);
    expect(readFileSync(plist, 'utf8')).toContain('<string>--disable-sigusr1</string>\n\t\t<string>--no-memory-pool</string>\n\t\t<string>/opt/maws/out/main/mawsd.js</string>');
    for (const text of written().slice(1)) expect(text).toContain(`--disable-sigusr1 --no-memory-pool '/opt/maws/out/main/mawsd.js'`);
    expect((await cli(['install', '--label', label, '--runtime', self.runtime], { self })).code).toBe(0); // its own, named
    for (const text of written()) expect(text).toContain('--no-memory-pool');
    expect((await cli(['install', '--label', label, '--runtime', '/rel/node'], { self })).code).toBe(0);
    for (const text of written()) expect(text).not.toContain('--no-memory-pool');
    expect((await cli(['install', '--label', label])).code).toBe(0); // the suite's plain Node
    for (const text of written()) expect(text).not.toContain('--no-memory-pool');
  });

  // devenv/setup.sh installs a delegated machine's daemon through this flag; the installer's own cases do not pass the
  // command line
  it('warns, naming the existing ref and the id, when --delegation-id meets an identity the profile already has; the install still succeeds (O14 residue 9)', async () => {
    const label = 'dev.maws.mawsd.e2e-9';
    const ref = readOrMintMachineRef(scene.root);
    const installed = await cli(['install', '--label', label, '--delegation-id', '0123456789abcdef0123456789abcdef']);
    expect(installed.code).toBe(0);
    expect(installed.err).toContain(ref);
    expect(installed.err).toContain('0123456789abcdef0123456789abcdef');
    expect(installed.err).toContain(join(scene.root, 'machine.json'));
    expect((await cli(['install', '--label', label])).err).toBe(''); // no flag, no warning
  });
});

// Board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A27, Interfaces 2): what the app's
// install over SSH runs, `install --json --unprivileged --if-newer` from a pack: one object on stdout for every outcome,
// a refusal included, and the exit codes kept
describe('mawsd install --json, --if-newer and --unprivileged', () => {
  const home = () => join(scene.root, 'home');
  const linux = (self: UnitProgram) => ({ env: {}, platform: 'linux' as const, self });
  const packed = (commit: string, order: number | null | undefined) => packProgram(fakePack(join(scene.root, 'packs', commit), commit, order === undefined ? {} : { identity: { order } }));
  const FLAGS = ['install', '--json', '--unprivileged', '--if-newer'];
  const json = async (argv: string[], self: UnitProgram) => {
    const ran = await cli(argv, linux(self));
    expect(ran.out.endsWith('\n') && ran.out.trimEnd().split('\n').length === 1, ran.out).toBe(true);
    return { code: ran.code, err: ran.err, answer: JSON.parse(ran.out) as Record<string, unknown> };
  };

  it('answers a first install, an unchanged one and a replaced one', async () => {
    const unitFile = join(home(), '.config', 'systemd', 'user', 'mawsd.service');
    const wrapper = join(home(), '.config', 'MAWS', 'mawsd', 'bin', 'mawsd');
    expect(await json(FLAGS, packed('aaaaaaaa', 1))).toEqual({
      code: 0,
      err: '',
      answer: { ok: true, change: 'installed', release: { release: '0.0.0-aaaaaaaa', previous: null, flipped: true, pruned: [] }, unit: { name: 'mawsd.service', change: 'loaded', file: unitFile }, wrapper, ref: null },
    });
    // the release kept, its running unit restarted onto it (board 934: an interrupted flip's daemon runs the one before)
    expect((await json(FLAGS, packed('aaaaaaaa', 1))).answer).toMatchObject({ ok: true, change: 'same', release: { release: '0.0.0-aaaaaaaa', flipped: false }, unit: { change: 'updated' } });
    expect((await json(FLAGS, packed('bbbbbbbb', 2))).answer).toMatchObject({ ok: true, change: 'replaced', release: { release: '0.0.0-bbbbbbbb', previous: '0.0.0-aaaaaaaa', flipped: true }, unit: { change: 'updated' } });
    expect(managers.calls.filter((call) => call.startsWith('sudo'))).toEqual([]);
  });

  it('answers each refusal as one object, with its reason, and the exit code the text mode has', async () => {
    await json(FLAGS, packed('bbbbbbbb', 2));
    const refused = (reason: string) => ({ ok: false, reason, detail: expect.stringContaining('nothing was changed') });
    expect(await json(FLAGS, packed('aaaaaaaa', 1))).toEqual({ code: 1, err: '', answer: refused('newer') });
    expect((await json(FLAGS, packed('cccccccc', null))).answer).toEqual(refused('incomparable'));
    expect((await json(FLAGS, packed('dddddddd', undefined))).answer).toEqual(refused('incomparable')); // a pack with no identity
    // a release the pack script wrote before builds carried an identity
    const before = packed('eeeeeeee', undefined);
    expect((await json(['install', '--json'], before)).answer).toMatchObject({ ok: true, change: 'replaced' });
    expect((await json(FLAGS, packed('ffffffff', 9))).answer).toEqual(refused('unknown-release'));
  });

  it('answers linger with the user where unprivileged lingering fails, never trying sudo; no user manager and any other failure keep their exit codes', async () => {
    managers.lingerNeedsSudo = true;
    expect(await json(FLAGS, packed('aaaaaaaa', 1))).toEqual({ code: 1, err: '', answer: { ok: false, reason: 'linger', detail: expect.stringContaining('lingering could not be enabled for u'), user: 'u' } });
    expect(managers.calls.filter((call) => call.startsWith('sudo'))).toEqual([]);
    managers.lingerNeedsSudo = false;
    managers.userManager = false;
    expect(await json(FLAGS, packed('aaaaaaaa', 1))).toEqual({ code: 2, err: '', answer: { ok: false, reason: 'no-user-manager', detail: expect.stringContaining('no user manager') } });
    managers.userManager = true;
    // a refused lingering started nothing and left nothing installed: the next install starts the unit afresh
    managers.script('systemctl --user enable --now mawsd.service', { status: 1, stderr: 'Job for mawsd.service failed.' });
    expect(await json(FLAGS, packed('aaaaaaaa', 1))).toEqual({ code: 1, err: '', answer: { ok: false, reason: 'not-running', detail: expect.stringContaining('Job for mawsd.service failed.') } });
    // RW11 H5: `failed` is said only where what ran before runs
    await json(FLAGS, packed('aaaaaaaa', 1));
    managers.script('systemctl --user restart mawsd.service', { status: 1, stderr: 'Job for mawsd.service failed.' });
    expect(await json(FLAGS, packed('bbbbbbbb', 2))).toEqual({ code: 1, err: '', answer: { ok: false, reason: 'failed', detail: expect.stringContaining('Job for mawsd.service failed.') } });
  });
});

// P5 O5 M6 (Interfaces §J): the render runtime's commands, from a pack carrying its pin and the zip beside it (`pnpm
// mawsd:pack --render`); `unzip`, `sudo` and `ldd` faked, the helper's ownership read for real (so here it is never
// root-owned, as on a machine whose sudo cannot set it)
describe('mawsd render', () => {
  const zip = Buffer.from('a zip of electron for linux-x64');
  const sha = createHash('sha256').update(zip).digest('hex');
  const pack = () => {
    const dist = join(scene.root, 'checkout', 'dist', 'mawsd');
    const root = fakePack(dist, 'a1b2c3d4');
    mkdirSync(join(root, 'packaging', 'mawsd'), { recursive: true });
    writeFileSync(join(root, 'packaging', 'mawsd', 'electron.json'), JSON.stringify({ version: '44.13.3', sha256: { [`linux-${process.arch}`]: sha } }));
    writeFileSync(join(dist, `electron-v44.13.3-linux-${process.arch}.zip`), zip);
    return packProgram(root);
  };
  const ran: string[] = [];
  const run: CliDeps['run'] = (command, args, options) => {
    if (command === 'unzip') {
      ran.push(`unzip ${options?.timeoutMs ?? 'default'}`);
      const into = args[args.indexOf('-d') + 1]!;
      for (const name of ['electron', 'chrome-sandbox']) writeFileSync(join(into, name), name);
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sudo' || command === 'ldd') {
      ran.push(`${command} ${args.join(' ')}`);
      return { status: 0, stdout: command === 'ldd' ? '\tlibgtk-3.so.0 => not found\n' : '', stderr: '' };
    }
    return managers.run(command, args);
  };
  const entryName = `44.13.3-${sha.slice(0, 12)}`;
  const renderLock: CliDeps['renderLock'] = async () => () => {}; // a Mac has no flock; the lock's own cases are render-install.test.ts's
  const cacheRoot = () => join(scene.root, 'home', '.local', 'share', 'maws', 'mawsd', 'render');

  it('install from the pack’s zip unpacks it without a download; with the helper not root-owned it publishes nothing and says so (exit 1)', async () => {
    ran.length = 0;
    const installed = await cli(['render', 'install'], { platform: 'linux', self: pack(), run, renderLock });
    expect(installed.code).toBe(1);
    expect(installed.err).toContain('sandbox missing: setting Chromium\'s sandbox helper needs sudo -n to work for u');
    expect(installed.err).toContain('then run mawsd render install again as u, not as root');
    expect(installed.err).toContain(join(cacheRoot(), `.staged-${entryName}`));
    expect(ran[0]).toBe('unzip 300000');
    expect(ran.filter((line) => line.startsWith('sudo'))).toHaveLength(2);
    const status = await cli(['render', 'status', '--json'], { platform: 'linux', self: pack(), run });
    expect(JSON.parse(status.out)).toMatchObject({ state: 'staged', sandbox: 'not configured', missingLibraries: ['libgtk-3.so.0'], reading: { available: false, reason: expect.stringMatching(/^Chromium’s sandbox is not configured on /) } });
    const removed = await cli(['render', 'uninstall'], { platform: 'linux', self: pack(), run, renderLock });
    expect(removed.code).toBe(0);
    expect(removed.out).toBe(`removed .staged-${entryName}\n`);
  });
});

describe('the command line itself', () => {
  it('takes the profile from --profile (resolved against the working directory), else MAWS_USER_DATA, else the default', async () => {
    const ref = readOrMintMachineRef(join(scene.root, 'elsewhere'));
    const { out } = await cli(['status', '--profile', 'elsewhere']);
    expect(out).toContain(`machine ${ref}`);
    const fallback = await cli(['status'], { env: {} });
    expect(fallback.out).toContain(`log ${join(scene.root, 'home', 'Library', 'Application Support', 'MAWS', 'mawsd', 'mawsd.log')}`);
    expect(fallback.out).toContain('unit dev.maws.mawsd · not installed'); // the default profile's unit
  });
});
