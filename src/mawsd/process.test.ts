// The built `mawsd` as a process (P5 O2 M5; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M5's Proves, the last
// item): `out/main/mawsd.js` under plain Node with a scratch profile and a scratch HOME, spawning the built engine host.
// An app-side connection is welcomed by the spawned engine host; `daemon.restart` ends mawsd with 75, and the next mawsd
// (started here as a unit would restart it) adopts the same engine host. Skipped without a build, as the bundle guard is;
// class 1a builds first.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RawApp, until } from '../../test/support/mawsd-scene';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';

const MAWSD = resolve(__dirname, '../../out/main/mawsd.js');
vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 }); // the teardown waits up to 12 s for an engine host's exit

let scratch: string | null = null;
const children: ChildProcess[] = [];
const pids: number[] = [];

// An engine host drains on SIGTERM and writes into the scratch `supervisor/` as it goes, so the scratch is removed only
// once every process the case started has exited (ENOTEMPTY otherwise, six times on unit 3/4 through 2026-11-06, the
// last two after the rm's retries alone); one still running after 10 s is killed.
afterEach(async () => {
  const signalled = pids.splice(0).filter((pid) => {
    try {
      process.kill(pid, 'SIGTERM');
      return true;
    } catch {
      return false; // gone
    }
  });
  const exits = children.splice(0).map((child) => {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    const exited = new Promise<void>((done) => child.once('exit', () => done()));
    child.kill('SIGKILL');
    return exited;
  });
  await Promise.all([...signalled.map((pid) => gone(pid, 10_000)), ...exits]);
  if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  scratch = null;
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function gone(pid: number, ms: number): Promise<void> {
  for (const end = Date.now() + ms; alive(pid) && Date.now() < end; ) await new Promise((wake) => setTimeout(wake, 50));
  if (!alive(pid)) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    return; // gone meanwhile
  }
  for (const end = Date.now() + 2_000; alive(pid) && Date.now() < end; ) await new Promise((wake) => setTimeout(wake, 50));
}

function run(profile: string, entry = MAWSD): { child: ChildProcess; exited: Promise<number | null>; output: () => string } {
  let output = '';
  const child = spawn(process.execPath, ['--disable-sigusr1', entry, 'run', '--private', '--dir', join(profile, 'mawsd')], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(profile, 'home'), MAWS_USER_DATA: profile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.stdout!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  child.stderr!.on('data', (chunk: Buffer) => void (output += chunk.toString()));
  const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
  return { child, exited, output: () => output };
}

const log = (profile: string) => {
  try {
    return readFileSync(join(profile, 'mawsd', 'mawsd.log'), 'utf8');
  } catch {
    return '';
  }
};

// P5 O3-D M5b (D47): the built mawsd claims the spine, so an app's hello lists machine.spine, as this build's main does
const THIS_APP = { capabilities: [...PEER_CAPABILITIES.app] };

// The nth mawsd over the profile serves (the log is the profile's, across runs)
async function served(profile: string, mawsd: ReturnType<typeof run>, nth: number): Promise<void> {
  const machineSock = join(profile, 'mawsd', 'machine.sock');
  const serving = () => log(profile).split('\n').filter((line) => line.includes(' serving;')).length;
  await until(() => serving() >= nth || mawsd.child.exitCode !== null, 20_000, `mawsd to serve:\n${mawsd.output()}\n${log(profile)}`);
  expect(mawsd.child.exitCode, `${mawsd.output()}\n${log(profile)}`).toBeNull();
  expect(existsSync(machineSock)).toBe(true);
}

describe.skipIf(!existsSync(MAWSD))('the built mawsd under plain Node', () => {
  it('an app is welcomed by the engine host it spawned; daemon.restart exits 75 and the next mawsd adopts the same engine host', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maws-mp-'));
    const profile = scratch;
    const first = run(profile);
    await served(profile, first, 1);
    const token = () => readFileSync(join(profile, 'mawsd', 'mawsd.token'), 'utf8').trim();

    const app = await RawApp.connect(join(profile, 'mawsd', 'engine-host.sock'), token(), THIS_APP); // P5 O3-D M5b: an app of this build
    expect(app.first, log(profile)).toMatchObject({ t: 'welcome' });
    const enginePid = app.first!.pid as number;
    pids.push(enginePid);
    expect(enginePid).not.toBe(first.child.pid);
    expect(alive(enginePid)).toBe(true);
    app.leave();

    const machine = await RawApp.connect(join(profile, 'mawsd', 'machine.sock'), token());
    expect(machine.welcomed()).toBe(true);
    const status = await machine.request('daemon.status');
    expect(status).toMatchObject({ ok: true, value: { pid: first.child.pid, kind: 'private', hosts: { 'engine-host': { pid: enginePid } } } });
    expect(await machine.request('daemon.restart')).toMatchObject({ ok: true });
    await expect(first.exited).resolves.toBe(75);
    expect(alive(enginePid)).toBe(true); // mawsd never stops a session's host

    const second = run(profile); // as the unit restarts it
    await served(profile, second, 2);
    expect(second.child.pid).not.toBe(first.child.pid);
    const back = await RawApp.connect(join(profile, 'mawsd', 'engine-host.sock'), token(), THIS_APP);
    expect(back.first, log(profile)).toMatchObject({ t: 'welcome', pid: enginePid });
    back.destroy();
    machine.destroy();
    second.child.kill('SIGTERM');
    await expect(second.exited).resolves.toBe(0);
  });

  // P5 O2 (the bundle swap): the bundle mawsd runs from replaced under it, the old one moved aside and a new build put at
  // its path, whose engine-host chunk has another name, as a macOS upgrade does to /Applications/MAWS.app
  it('spawns no engine host once its bundle was replaced, and keeps serving with the reason logged', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'maws-ms-'));
    const profile = join(scratch, 'profile');
    const bundle = join(scratch, 'MAWS.app');
    mkdirSync(profile);
    cpSync(dirname(MAWSD), join(bundle, 'out', 'main'), { recursive: true });
    symlinkSync(resolve(__dirname, '../../node_modules'), join(bundle, 'node_modules')); // zod, as the bundle's own
    const daemon = run(profile, join(bundle, 'out', 'main', 'mawsd.js'));
    await served(profile, daemon, 1);

    renameSync(bundle, join(scratch, 'MAWS-old.app'));
    cpSync(join(scratch, 'MAWS-old.app'), bundle, { recursive: true, verbatimSymlinks: true });
    const main = join(bundle, 'out', 'main');
    appendFileSync(join(main, 'mawsd.js'), '\n// another build\n');
    for (const chunk of readdirSync(main).filter((name) => /^index-.+\.js$/.test(name))) renameSync(join(main, chunk), join(main, `index-next-${chunk.slice(6)}`));

    const token = readFileSync(join(profile, 'mawsd', 'mawsd.token'), 'utf8').trim();
    const machine = await RawApp.connect(join(profile, 'mawsd', 'machine.sock'), token);
    const status = await machine.request('daemon.status'); // it wakes the engine host
    expect(status, log(profile)).toMatchObject({ ok: true, value: { pid: daemon.child.pid, hosts: { 'engine-host': { state: 'parked', pid: null } } } });
    expect(log(profile)).toMatch(/\[hosts\] spawned nothing: mawsd's bundle was replaced: .+\/MAWS\.app\/out\/main\/mawsd\.js is build [0-9a-f]{16}, this mawsd runs build [0-9a-f]{16}; the next app to attach restarts mawsd\n/);
    expect(log(profile)).not.toContain('Cannot find module');
    expect(existsSync(join(profile, 'supervisor', 'host.lock'))).toBe(false); // no engine host ever started
    expect(daemon.child.exitCode).toBeNull();
    machine.destroy();
    daemon.child.kill('SIGTERM');
    await expect(daemon.exited).resolves.toBe(0);
  });
});
