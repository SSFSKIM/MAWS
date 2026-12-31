// Two private profiles. Each has its own checked-out project, daemon, engine store and test engine.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { currentBuildIdOf } from '../../../src/engine-host/supervisor-files';
import { REPO_ROOT } from '../launch';
import type { LocalOrg } from '../local-org';
import { startProfileDaemon, type ProfileDaemon } from '../profile-daemon';
import { FAKE_TAILNET, freePort } from '../remote-scene';
import { scratchHome } from './source';

const run = promisify(execFile);
const python = process.env.RW_LIFE_PYTHON ?? '/usr/bin/python3';
const tests = join(process.env.RW_SMINOS_ROOT!, 'sminos/tests');
export const read = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : '';
export type Add = (cleanup: () => Promise<unknown>) => void;

export async function until(label: string, ready: () => boolean | Promise<boolean>, ms = 60_000) {
  const end = performance.now() + ms;
  while (!await ready()) {
    if (performance.now() >= end) throw new Error(`No ${label} in ${ms} ms`);
    await wait(80);
  }
}

export class Machine {
  private service?: ChildProcess;
  readonly state: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly product: string;
  constructor(readonly machine: string, readonly daemon: ProfileDaemon, readonly ref: string, readonly port: number, home: string, engine = 'life-engine.py') {
    this.product = join(home, 'product');
    this.state = join(home, 'state');
    this.cwd = join(home, 'repos/life');
    const bin = join(this.state, 'bin');
    for (const path of [this.cwd, bin]) mkdirSync(path, { recursive: true, mode: 0o700 });
    symlinkSync(join(__dirname, engine), join(bin, 'claude'));
    // Peer executors prepend the interpreter's own directory to PATH.
    assert(!existsSync(join(dirname(python), 'claude')));
    this.env = {
      HOME: home, TMPDIR: this.state, PATH: [bin, dirname(python), '/usr/bin', '/bin'].join(':'), LIFE_ROOT: process.env.RW_SMINOS_ROOT!,
      SMINOS_HOME: daemon.sminosHome, CLAUDE_CONFIG_DIR: daemon.claudeConfigDir, MAWS_USER_DATA: daemon.userData,
      DAEMON_HOST: machine, SMINOS_RL10: join(daemon.userData, 'mawsd/endpoint/rl10.json'),
      SMINOS_CHECKOUTS_DIR: join(home, 'repos'), SMINOS_DERIVE_EVERY: '0', WAKE_ENGINE_STATE: this.state,
      SMINOS_DEVCLOUD: join(tests, 'devcloud_standin.py'), SMINOS_TASK: join(tests, 'task_standin.py'),
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1',
    };
    execFileSync('git', ['init', '-q'], { cwd: this.cwd, env: this.env });
  }

  static async enroll(root: string, hub: LocalOrg, name: string, build: string, add: Add, userData = join(root, name)) {
    const home = scratchHome(root, name + '-home');
    const port = await freePort();
    const preload = join(home.HOME, 'listener.cjs');
    writeFileSync(preload, FAKE_TAILNET);
    mkdirSync(userData, { recursive: true });
    const buildRoot = join(home.HOME, 'product');
    symlinkSync(build, buildRoot);
    const daemon = await startProfileDaemon({
      userData, buildRoot, nodeArgs: ['--require', preload],
      env: { ...home, MAWS_MACHINE_NAME: name, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(port) },
    });
    add(() => daemon.stop());
    const { ref } = await daemon.request<{ref: string}>('machine.identity');
    const ran = await hub.enroll(name, code => daemon.cli(['enroll', '--name', name, '--wait', '60', '--json'], code + '\n'));
    const enrolled = JSON.parse(ran.stdout);
    assert(enrolled.enrollment === 'org-listed' && enrolled.ref === ref && enrolled.name === name);
    const machine = new Machine(name, daemon, ref, port, home.HOME);
    add(() => machine.end());
    return machine;
  }

  async end() {
    try { await this.down(); } finally {
      await run(python, ['-IB', join(tests, 'rw2/spawn.py'), 'cleanup'], { cwd: this.cwd, env: this.env });
    }
  }

  private get cli() { return join(this.env.LIFE_ROOT, 'sminos/skills/sminos/scripts/sminos.py'); }

  async ask(args: string[], session?: string, door?: string) {
    const env = { ...this.env, ...(session && { CLAUDE_CODE_SESSION_ID: session }), ...(door && { SMINOS_RL10: door }) };
    const { stdout } = await run(python, ['-B', this.cli, ...args], { cwd: this.cwd, env, timeout: 130_000 });
    return stdout;
  }

  /** What a person types at a prompt on this machine, for an engine of its own. */
  async types(args: string[]) {
    const { stdout } = await run(join(this.state, 'bin/claude'), args, { cwd: this.cwd, env: this.env, timeout: 30_000 });
    return stdout;
  }

  async personStops(session: string) {
    await this.types(['stop', session.slice(0, 8)]);
  }

  async up(source: string) {
    this.env.LIFE_ROOT = source;
    this.service = spawn(python, ['-B', this.cli, 'daemon', 'run'], {
      cwd: this.cwd, env: this.env, detached: true, stdio: ['ignore', 'ignore', 'inherit'],
    });
    await this.online();
  }

  async down() {
    const child = this.service;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
    child.kill();
    const timer = setTimeout(() => process.kill(-child.pid!, 'SIGKILL'), 15_000);
    await exited;
    clearTimeout(timer);
    await until('sminos disconnected', async () => !(await this.detail())?.rl10.connected);
  }

  private async detail() {
    type Info = { endpoint: { detail: null | { hub: { connected: boolean }; rl10: { connected: boolean }; listener: { bound: boolean } } } };
    return (await this.daemon.request<Info>('daemon.status')).endpoint.detail;
  }

  async online() {
    await until(this.machine + ' serving', async () => {
      const d = await this.detail();
      return !!(d?.hub.connected && d.listener.bound && d.rl10.connected && read(join(this.daemon.sminosHome, 'daemon/identity.json')));
    });
    assert.equal(this.daemon.welcome.build, currentBuildIdOf(join(this.product, 'out/main/mawsd.js')));
    assert.equal(JSON.parse(read(join(this.daemon.sminosHome, 'daemon/identity.json'))).ref, this.ref);
  }

  async upgrade(build: string) {
    const pid = this.daemon.pid;
    await this.daemon.restart({ between: () => {
      unlinkSync(this.product);
      symlinkSync(build, this.product);
    } });
    assert.notEqual(this.daemon.pid, pid);
    await this.online();
  }

  transcript(id: string) {
    return join(this.daemon.claudeConfigDir, 'projects', this.cwd.replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
  }

  async writer(add: Add, name = 'writer') {
    const id = randomUUID();
    const child = spawn(process.execPath, [join(REPO_ROOT, 'e2e/support/rw/fate-session.mjs'), this.daemon.claudeConfigDir, this.cwd, id, name, this.state],
      { cwd: this.cwd, env: this.env, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
    add(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const gone = new Promise(resolve => child.once('exit', resolve));
        child.kill();
        await gone;
      }
    });
    await new Promise((resolve, reject) => {
      child.stdout!.once('data', resolve);
      child.once('exit', () => reject(new Error('writer failed to start')));
    });
    execFileSync(python, ['-B', this.cli, 'record'], { cwd: this.cwd, env: this.env,
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: id, transcript_path: this.transcript(id), cwd: this.cwd }) });
    return id;
  }
}
