// What this machine's parts are (machine-parts.ts): what is told with nothing asked, what a look finds, and what starts for it.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostState } from '@shared/ipc/schema/common';
import type { BaseUrlResolution } from '../engine-host/models-cache';
import { createMachineParts, type MachinePartsDeps, type Run } from './machine-parts';

type Host = 'engine-host' | 'pty-host';
type Reason = 'incompatible' | 'held_lock' | null;
let dir: string;
let home: string;
const runs: string[] = [];
let answers: Record<string, Run | Promise<Run>>;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'machine-parts-')));
  home = join(dir, 'home');
  mkdirSync(home);
  runs.length = 0;
  answers = { 'auth status': { status: 0, stdout: '{"loggedIn": true, "email": "someone@example.com"}' } };
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function file(path: string, text = '', mode = 0o644): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}
/** Claude Code as its installer leaves it. */
function installed(version = '2.1.358'): void {
  const at = file(join(home, '.local/share/claude/versions', version), '#!/bin/sh\n', 0o755);
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  symlinkSync(at, join(home, '.local/bin/claude'));
}

function scene(over: Partial<MachinePartsDeps> = {}) {
  const states: Record<Host, HostState['state']> = { 'engine-host': 'restarting', 'pty-host': 'restarting' };
  const parked: Record<Host, boolean> = { 'engine-host': true, 'pty-host': true };
  let reason: Reason = null;
  const heard: Record<Host, Array<() => void>> = { 'engine-host': [], 'pty-host': [] };
  const parts = createMachineParts({
    platform: 'darwin',
    profileDir: dir,
    build: { version: '1.24.0', builtAt: '2026-12-29T00:00:00.000Z' },
    env: {},
    hosts: {
      snapshot: (host) => ({ state: states[host], pid: null, restarts: 0, revision: 0 }),
      parked: (host) => parked[host],
      facts: () => ({ reason }) as never,
      onState: (host, listener) => (heard[host].push(listener as never), () => {}),
    },
    shell: { read: async () => ({ PATH: join(dir, 'bin') }), answered: () => true },
    baseUrl: async (): Promise<BaseUrlResolution> => ({ kind: 'resolved', baseUrl: null, gatewayKeys: [], gatewayFingerprint: '' }),
    log: () => {},
    home,
    locate: { underTest: false, systemRoot: join(dir, 'root') },
    run: async (path, args) => {
      const asked = path === '/bin/launchctl' || path === 'systemctl' ? path : args.join(' ');
      runs.push(asked);
      return answers[asked] ?? { status: 1, stdout: '' };
    },
    ...over,
  });
  let told = 0;
  parts.onChange(() => (told += 1));
  const go = (host: Host, state: HostState['state'], why: Reason = null) => {
    parked[host] = false;
    states[host] = state;
    reason = why;
    for (const listener of heard[host]) listener();
  };
  return { parts, go, parked, told: () => told };
}

describe('the two hosts, with nothing asked', () => {
  it('a resting host is well, and its waking and resting are told to nobody', () => {
    const s = scene();
    expect(s.parts.now()).toMatchObject({ chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'unknown' } });
    s.go('engine-host', 'starting');
    s.go('engine-host', 'ready');
    s.parked['engine-host'] = true;
    s.parts.moved('engine-host');
    expect(s.told()).toBe(0);
    expect(runs).toEqual([]);
  });

  it('one that wakes slowly from its rest is no restart, and one that never comes has stopped', () => {
    vi.useFakeTimers();
    const s = scene();
    for (const host of ['engine-host', 'pty-host'] as const) {
      s.parked[host] = false;
      s.parts.moved(host);
      s.go(host, 'starting');
      vi.advanceTimersByTime(14_000);
    }
    s.go('engine-host', 'ready');
    expect([s.told(), s.parts.now().chats.is]).toEqual([0, 'ok']);
    s.go('pty-host', 'restarting');
    vi.advanceTimersByTime(14_000);
    expect(s.told()).toBe(0);
    s.go('pty-host', 'crashed');
    expect(s.parts.now().terminals).toEqual({ is: 'down', why: 'stopped' });
  });

  it('tells a restart only once it lasts, and a host that stopped at once, by why', () => {
    vi.useFakeTimers();
    const s = scene();
    s.go('engine-host', 'ready');
    s.go('engine-host', 'restarting');
    vi.advanceTimersByTime(9_000);
    s.go('engine-host', 'ready');
    vi.advanceTimersByTime(60_000);
    expect(s.told()).toBe(0);
    s.go('engine-host', 'restarting');
    vi.advanceTimersByTime(10_000);
    expect(s.parts.now().chats).toEqual({ is: 'restarting' });
    s.go('engine-host', 'crashed');
    expect(s.parts.now()).toMatchObject({ chats: { is: 'down', why: 'stopped' }, terminals: { is: 'ok' } });
    s.go('pty-host', 'crashed', 'incompatible');
    expect(s.parts.now().terminals).toEqual({ is: 'down', why: 'other-build' });
    s.go('pty-host', 'crashed', 'held_lock');
    expect(s.parts.now().terminals).toEqual({ is: 'down', why: 'no-answer' });
    expect(s.told()).toBe(4);
  });

  it('one that restarts for long and then rests is well again', () => {
    vi.useFakeTimers();
    const s = scene();
    s.go('engine-host', 'ready');
    s.go('engine-host', 'restarting');
    vi.advanceTimersByTime(10_000);
    s.parked['engine-host'] = true;
    s.parts.moved('engine-host');
    expect(s.parts.now().chats).toEqual({ is: 'ok' });
  });
});

describe('a look', () => {
  it('reads the version from the file the installer keeps, asks the sign-in, and answers nothing of who signed in', async () => {
    installed();
    const said = await scene().parts.check();
    expect(said.claude).toMatchObject({ is: 'ok', version: '2.1.358', settings: 'standard', looked: expect.any(String) });
    expect(runs).toEqual(['auth status']);
    expect(JSON.stringify(said)).not.toMatch(/example|home/);
  });

  it('nobody signed in; an answer nobody can read is not known, and never signed out', async () => {
    installed();
    answers['auth status'] = { status: 1, stdout: '{"loggedIn": false}' };
    const s = scene();
    expect((await s.parts.check()).claude.is).toBe('signed-out');
    answers['auth status'] = { status: 1, stdout: "error: unknown command 'auth'" };
    expect((await s.parts.check()).claude).toMatchObject({ is: 'unknown', version: '2.1.358' });
  });

  it('says which settings folder it looked in', async () => {
    installed();
    const said = await scene({ shell: { read: async () => ({ PATH: '', CLAUDE_CONFIG_DIR: join(home, 'work') }), answered: () => true } }).parts.check();
    expect(said.claude.settings).toBe('other');
  });

  it('not installed, and not known while the shell that would say where it is hasn’t', async () => {
    expect((await scene().parts.check()).claude.is).toBe('missing');
    expect((await scene({ shell: { read: async () => ({ PATH: '' }), answered: () => false } }).parts.check()).claude.is).toBe('unknown');
  });

  it('calls neither a sign-in nor sminos missing while the shell that may name another place for them hasn’t answered', async () => {
    installed();
    const registry = (configHome: string) => file(join(configHome, 'plugins/installed_plugins.json'), '{"version":2,"plugins":{}}');
    registry(join(home, '.claude'));
    answers['auth status'] = { status: 1, stdout: '{"loggedIn": false}' };
    let answered = false;
    const { parts } = scene({ shell: { read: async () => ({ PATH: '' }), answered: () => answered } });
    expect(await parts.check()).toMatchObject({ claude: { is: 'unknown', version: '2.1.358' }, sminos: { installed: null, running: null } });
    answered = true;
    expect(await parts.check()).toMatchObject({ claude: { is: 'signed-out' }, sminos: { installed: false, running: false } });
  });

  it('asks no sign-in where chats go through the gateway, by MAWS’s setting or the machine’s own', async () => {
    installed();
    file(join(dir, 'machine-route.json'), '{"version":1,"defaultRoute":"gateway"}');
    expect((await scene().parts.check()).claude).toMatchObject({ is: 'ok', why: 'gateway' });
    rmSync(join(dir, 'machine-route.json'));
    expect((await scene({ baseUrl: async () => ({ kind: 'resolved', baseUrl: 'http://127.0.0.1:9000', gatewayKeys: [], gatewayFingerprint: '' }) }).parts.check()).claude).toMatchObject({ is: 'ok', why: 'gateway' });
    expect(runs).toEqual([]);
  });

  it('takes the Claude Code chosen in the machine’s settings, and asks one whose file names no version', async () => {
    const chosen = file(join(dir, 'chosen/claude'), '#!/bin/sh\n', 0o755);
    file(join(dir, 'machine-settings.json'), JSON.stringify({ version: 1, engine: { binaryPath: chosen } }));
    answers['--version'] = { status: 0, stdout: '2.1.300 (Claude Code)\n' };
    expect((await scene().parts.check()).claude).toMatchObject({ is: 'ok', version: '2.1.300' });
    expect(runs).toEqual(['--version', 'auth status']);
  });

  it('who asks while one runs gets the next, which began after they asked', async () => {
    installed();
    const s = scene();
    let end!: (run: Run) => void;
    answers['auth status'] = new Promise((resolve) => (end = resolve));
    const first = s.parts.check();
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    const [second, third] = [s.parts.check(), s.parts.check()]; // a sign-in ended meanwhile
    answers['auth status'] = { status: 0, stdout: '{"loggedIn":true}' };
    end({ status: 1, stdout: '{"loggedIn":false}' });
    expect((await first).claude.is).toBe('signed-out');
    expect((await second).claude.is).toBe('ok');
    expect((await third).claude.is).toBe('ok');
    expect(runs).toHaveLength(2);
  });

  it('one that waited starts none where nobody who waited still may', async () => {
    installed();
    const s = scene();
    let end!: (run: Run) => void;
    answers['auth status'] = new Promise((resolve) => (end = resolve));
    const first = s.parts.check();
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    let may = true;
    const waited = s.parts.check(async () => (may ? () => true : null));
    may = false;
    end({ status: 0, stdout: '{"loggedIn":true}' });
    await first;
    expect((await waited).claude.is).toBe('ok');
    expect(runs).toHaveLength(1);
    const [no, yes] = [s.parts.check(async () => null), s.parts.check(async () => () => true)];
    await Promise.all([no, yes]);
    expect(runs, 'the first may not, and the one who waited for it may').toHaveLength(2);
  });

  it('what one who waited may do is read again where it moved while the others’ was read', async () => {
    installed();
    const s = scene();
    let may = true;
    let read = 0;
    let slow!: () => void;
    const other = new Promise<void>((resolve) => (slow = resolve));
    const running = s.parts.check(async () => null);
    const waited = s.parts.check(async () => ((read += 1), may ? () => may : null));
    const second = s.parts.check(async () => (await other, null));
    await vi.waitFor(() => expect(read).toBe(1));
    may = false;
    slow();
    await Promise.all([running, waited, second]);
    expect([read, runs]).toEqual([2, []]);
  });

  it('a stop ends the look that runs, whatever it had started, and starts none that waited', async () => {
    const pids = join(dir, 'pids');
    const chosen = file(join(dir, 'chosen/claude'), `#!/bin/sh\necho $$ >> ${pids}\n/bin/sh -c 'echo $$ >> ${pids}; exec /bin/sleep 60'\necho done\n`, 0o755);
    file(join(dir, 'machine-settings.json'), JSON.stringify({ version: 1, engine: { binaryPath: chosen } }));
    const s = scene({ run: undefined, stepMs: 60_000 });
    const all = () => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').map(Number) : []);
    const looking = s.parts.check();
    const waited = s.parts.check();
    await vi.waitFor(() => expect(all()).toHaveLength(2), 5_000);
    s.parts.stop();
    await Promise.all([looking, waited]);
    await vi.waitFor(() => { for (const pid of all()) expect(() => process.kill(pid, 0)).toThrow(); }, 5_000);
    expect(all()).toHaveLength(2);
  });

  it('what didn’t end by itself said nothing, whatever it printed, and is gone before the next look', async () => {
    const pids = join(dir, 'pids');
    const chosen = file(join(dir, 'chosen/claude'), `#!/bin/sh\necho $$ >> ${pids}\nif [ "$1" = --version ]; then echo 2.1.300; else echo '{"loggedIn": false}'; exec /bin/sleep 60; fi\n`, 0o755);
    file(join(dir, 'machine-settings.json'), JSON.stringify({ version: 1, engine: { binaryPath: chosen } }));
    const s = scene({ run: undefined, stepMs: 700 });
    expect((await s.parts.check()).claude).toMatchObject({ is: 'unknown', version: '2.1.300' });
    const all = readFileSync(pids, 'utf8').trim().split('\n').map(Number);
    expect(all).toHaveLength(2);
    for (const pid of all) expect(() => process.kill(pid, 0)).toThrow();
  });

  it('sminos: not known, absent, installed with no service, its service stopped and running', async () => {
    const s = scene();
    const registry = join(home, '.claude/plugins/installed_plugins.json');
    file(registry, '{"version":7}');
    expect((await s.parts.check()).sminos).toMatchObject({ installed: null, running: null });
    file(registry, '{"version":2,"plugins":{}}');
    expect((await s.parts.check()).sminos).toMatchObject({ installed: false });
    const plugin = join(home, '.claude/plugins/cache/sminos/2.151.0');
    file(join(plugin, 'bin/sminos'), '#!/bin/sh\n', 0o755);
    file(join(plugin, '.claude-plugin/plugin.json'), '{"version":"2.151.0"}');
    file(registry, JSON.stringify({ version: 2, plugins: { 'sminos@x': [{ scope: 'user', installPath: plugin }] } }));
    file(join(home, '.claude/settings.json'), '{"enabledPlugins":{"sminos@x":true}}');
    expect((await s.parts.check()).sminos).toMatchObject({ installed: true, running: false, version: '2.151.0' });
    expect(runs).toEqual([]);
    file(join(home, 'Library/LaunchAgents/com.doperpowers.sminos-daemon.plist'));
    answers['/bin/launchctl'] = { status: 113, stdout: '' };
    expect((await s.parts.check()).sminos).toMatchObject({ installed: true, running: false });
    await s.parts.sminosHere(Date.now() - 30_000);
    expect(s.parts.now().sminos, 'its time to come over, and a look within it found its service stopped').toMatchObject({ running: false, looked: expect.any(String) });
    await s.parts.sminosHere(Date.now() + 1_000);
    expect(s.parts.now().sminos, 'it was here since that look').toMatchObject({ installed: true, running: null });
    answers['/bin/launchctl'] = { status: 0, stdout: 'x = {\n\tstate = running\n}' };
    expect((await s.parts.check()).sminos).toMatchObject({ installed: true, running: true });
  });

  it('sminos on Linux: what its manager says, and not known where there is none to ask', async () => {
    file(join(home, '.config/systemd/user/sminos-daemon.service'));
    const s = scene({ platform: 'linux' });
    for (const [state, running] of [['active', true], ['inactive', false], ['failed', false], ['activating', null], ['', null]] as const) {
      answers.systemctl = { status: state === 'active' ? 0 : 3, stdout: `${state}\n` };
      expect((await s.parts.check()).sminos.running, state).toBe(running);
    }
  });
});
