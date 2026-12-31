// The host Mac's half of RW8's two-Mac check: a private daemon with its engine host and terminal producer, for one
// attempt at a time, asked for over a Unix socket in a directory of this user's own (scripts/rw-two-macs.sh takes it to
// the app's Mac through SSH). Nothing is enrolled beforehand: each attempt's daemon starts empty and joins that
// attempt's own hub with a code, so no login, key or org outlives an attempt.
//   node two-macs-host.cjs FILE        bundled by paired-stage.cjs; FILE is `hostFile` below
// It ends, with everything it started, on SIGTERM, when its time is up, or when the process that started it is gone.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { daemonPaths } from '@shared/daemon/files';
import { launchEnvironment } from '../../../e2e/support/scratch-env';
import { currentBuildIdOf } from '../../../src/engine-host/supervisor-files';
import { reachMachine, type MachineLink } from '../../../src/mawsd/machine-client';
import { hostDeps, stopHosts } from '../remote-bench-agent';
import { writeScratchShellHome } from '../shell-home';
import { appHost, prepareApp } from './app-host';
import { depthHost, prepareDepth } from './depth-paired';
import { begin, clear, own } from './leftovers';
import { check, fixtureRequest, ownedDepth, pairedEndpoint, producerPython, withCleanup } from './paired';
import { pressureHost } from './route-transfer';
import { freezeTree } from './night-freeze';
import { nightKeysHost } from './night-keys-host';
import { faultAt, nightSlots, pairCells, runFile } from './two-macs';
import { control, rl10Pin, verifyPin } from './x2';

export const hostFile = z.strictObject({
  run: runFile, tree: z.string(), pin: z.string(), sminos: z.string(), sminosPin: z.string(),
  ledger: z.string(), minutes: z.int().min(1).max(190),
});
type HostFile = z.infer<typeof hostFile>;
type Add = (step: () => Promise<unknown>) => void;
const machineName = 'B'; // remote-scene.ts, `B_NAME`

/** The daemon's view of this Mac's network: its tailnet IPv4 address alone. A relayed attempt needs no way in from the
 * network, so its listener is on this Mac's loopback and only the advertised address is the real one. */
export const interfacesPreload = (address: string, direct: boolean) => `const os = require('node:os');
const address = ${JSON.stringify(address)};
os.networkInterfaces = () => ({ tailnet: [{ address, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: address + '/32' }] });
${direct ? '' : `const net = require('node:net');
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === address) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};
`}`;

/** The daemon's own no to one command. A driver may expect it (a session it just started has no status yet), so it is an
 * answer to that command and not the attempt's end. */
export class Refused extends Error {}

const boot = z.strictObject({ key: z.string(), ordinal: z.int().nonnegative(), collection: z.string() });

async function start(config: HostFile, payload: unknown, add: Add, python: string) {
  const { run, tree, sminos } = config;
  const { key, ordinal, collection } = boot.parse(payload);
  const diagnostic = nightSlots().find(slot => slot.key === key);
  const cell = diagnostic?.cell ?? pairCells().find((c) => c.key === key);
  check(cell && ordinal < cell.count && collection === run.collection);
  const barrier = collection + ':' + cell.key + '#' + ordinal;

  // Every scratch directory is written into the ledger as it is made, so what a killed helper leaves is still found.
  begin(config.ledger);
  add(async () => check((await clear(config.ledger)).left.length === 0));
  process.env.RW_LEDGER = config.ledger;
  const scratch = own(realpathSync(mkdtempSync('/tmp/mrb-')));
  const sminosHome = own(realpathSync(mkdtempSync('/tmp/mws-')));
  const userData = join(scratch, 'p'), claudeConfigDir = join(userData, 'claude-config');
  mkdirSync(claudeConfigDir, { recursive: true, mode: 0o700 });
  const paths = daemonPaths(userData, scratch);
  const app = prepareApp(scratch, cell), prepared = prepareDepth(scratch, cell, barrier);
  const preload = join(scratch, 'interfaces.cjs');
  writeFileSync(preload, interfacesPreload(run.address, process.platform === 'darwin' && (key.includes('/direct/') || diagnostic?.part === 'recovery')), { mode: 0o600 });
  const args = ['--require', preload, ...app.nodeArgs, ...(prepared.preload ? ['--require', prepared.preload] : [])];
  const env = Object.assign(launchEnvironment({
    PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch, SHELL: '/bin/sh', LANG: 'en_US.UTF-8',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...writeScratchShellHome(join(scratch, 'shell-home')).env,
  }, userData, sminosHome), app.env, prepared.env, { MAWS_MACHINE_NAME: machineName, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(run.port) });

  const entry = join(tree, 'out/main/mawsd.js'), build = currentBuildIdOf(entry);
  const daemon = spawn(process.execPath, [...args, entry, 'run', '--private', '--dir', paths.dir], { cwd: scratch, env, stdio: 'ignore' });
  const stopped = new Promise<void>((resolve) => { daemon.once('error', () => resolve()); daemon.once('close', () => resolve()); });
  add(async () => {
    if (daemon.exitCode === null) daemon.kill('SIGTERM');
    const timer = setTimeout(() => daemon.kill('SIGKILL'), 9000);
    try { await stopped; } finally { clearTimeout(timer); }
    check((await stopHosts(userData, hostDeps())).length === 0);
  });
  let link: MachineLink | undefined;
  for (const until = performance.now() + 45_000; !link && performance.now() < until && daemon.exitCode === null; await wait(100)) {
    const reached = await reachMachine(paths, { build: 'rw-two-macs' });
    if (reached.ok) link = reached.link;
  }
  if (!link) throw new Error('the daemon did not answer');
  const machine = link;
  add(async () => machine.close());
  const endpoint = pairedEndpoint(daemon.pid, machine.welcome, build);
  const request = async (name: string, input?: unknown) => {
    const answer = await machine.request(name, input, 30_000);
    if (!answer.ok) throw new Refused(name + ' was refused: ' + answer.error.code);
    return answer.value;
  };
  await request('session.list', {}); // loads the spine and wakes the engine host

  /** The daemon's own command line, for the two commands the scene needs. */
  const cli = (command: string[], input = '') => new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, [entry, ...command], { cwd: scratch, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.once('error', () => done({ status: null, stdout, stderr }));
    child.once('close', (status) => done({ status, stdout, stderr }));
    child.stdin.end(input);
  });
  const x = control(spawn(python, ['-B', join(sminos, 'sminos/tests/rw2/producer.py')], {
    cwd: userData, env: { PATH: process.env.PATH, HOME: sminosHome, TMPDIR: userData, PYTHONNOUSERSITE: '1' },
  }));
  add(x.close);
  const application = appHost(scratch, claudeConfigDir);
  const apps = new Set<string>(), seats = new Set<string>(), projects = new Set<string>(), started = new Set<string>();
  add(() => Promise.allSettled([...started].map((appSessionId) => request('session.stop', { appSessionId, reason: 'stop' }))));
  const bound = {
    endpoint, userData, sminosHome, claudeConfigDir, machine: machineName, rl10Path: join(paths.endpoint, 'rl10.json'),
  };
  let thaw: (() => void) | undefined;
  let cwd = '';
  let workspace: ReturnType<typeof depthHost> | undefined, pressure: ReturnType<typeof pressureHost> | undefined;

  return {
    boot: { ...endpoint, userData, sminosHome, claudeConfigDir },
    async dispatch(op: string, input: Record<string, unknown>): Promise<object> {
      switch (op) {
        case 'freeze':
          check(diagnostic?.part === 'recovery' && !thaw);
          thaw = await freezeTree(daemon);
          add(async () => thaw?.());
          return {};
        case 'thaw': {
          check(thaw);
          const resume = thaw;
          thaw = undefined;
          resume();
          return {};
        }
        case 'load': return { load: +loadavg()[0]!.toFixed(2) };
        case 'status': return { value: await cli(['endpoint', 'status', '--json']) };
        case 'enroll': {
          const { code } = z.strictObject({ code: z.string().max(8192) }).parse(input);
          return { value: await cli(['enroll', '--name', machineName, '--wait', '60', '--json'], code) };
        }
        case 'start': {
          check(!cwd && Object.entries(bound).every(([name, value]) => JSON.stringify(input[name]) === JSON.stringify(value)));
          const result = await x.ask('start', { ...input, endpoint: await rl10Pin(endpoint, bound.rl10Path, request) });
          cwd = z.string().regex(/^\/(?:private\/)?tmp\/rw2-[a-z0-9_]{8}\/work$/).parse(result.cwd);
          own(dirname(cwd));
          check(realpathSync(cwd) === cwd);
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({
            hasCompletedOnboarding: true, projects: { [cwd]: { hasTrustDialogAccepted: true } },
          }), { mode: 0o600 });
          workspace = depthHost({ scratch, cwd, ordinal, barrier, cell, claudeConfigDir });
          add(workspace.close);
          if (cell.scene.quiet) { pressure = pressureHost(cwd, ordinal); add(pressure.close); }
          return result;
        }
        case 'request': {
          const { name, params } = z.strictObject({ name: z.string(), params: z.unknown().optional() }).parse(input);
          if (name === 'night.keys.prepare' || name === 'night.keys.verify') {
            check(diagnostic?.part === 'keys' && cwd && params === undefined);
            return { value: await nightKeysHost(cwd, name) };
          }
          fixtureRequest(name, params, cwd, name.startsWith('session.drafts.') ? seats : apps, projects);
          const session = z.object({ appSessionId: z.string() });
          if (name === 'session.start') started.add(session.parse(params).appSessionId);
          const value = await request(name, params);
          if (name === 'session.stop') started.delete(session.parse(params).appSessionId);
          if (name === 'session.projects.add') projects.add(z.object({ id: z.string() }).parse(value).id);
          if (name === 'session.create') for (const set of [seats, apps]) set.add(session.parse(value).appSessionId);
          return { value };
        }
        case 'application': {
          const { method, args: given } = z.strictObject({
            method: z.enum(['stamp', 'start', 'trace', 'arm', 'reads', 'emit']), args: z.array(z.unknown()),
          }).parse(input);
          if (method === 'start' || method === 'arm') check(typeof given[0] === 'string' && apps.has(given[0]));
          return { value: await Reflect.apply(application[method], application, given) };
        }
        case 'x2': {
          const { name, params } = z.strictObject({
            name: z.enum(['terminal', 'request', 'update', 'member', 'arm', 'status', 'release', 'finish', 'stream', 'endStream']),
            params: z.record(z.string(), z.unknown()),
          }).parse(input);
          if (name === 'member') check(params.cwd === cwd && typeof params.app === 'string' && apps.has(params.app));
          const result = await x.ask(name, params);
          if (name === 'terminal') seats.add(z.string().parse(result.engine));
          return result;
        }
        case 'depth':
          check(workspace);
          ownedDepth(input, cell.scene.owner === 'A' ? seats : apps, apps);
          return { value: await workspace.depth(input as Parameters<typeof workspace.depth>[0]) };
        case 'bulk-start': check(pressure); return { value: await pressure.prepare() };
        case 'bulk-stop': check(pressure); await pressure.close(); return {};
        case 'bulk-verify': {
          const { session, name, length, index } = z.strictObject({ session: z.string(), name: z.string(), length: z.int(), index: z.int().nonnegative() }).parse(input);
          check(pressure && apps.has(session));
          return { value: await pressure.verify(session, name, length, index) };
        }
        default: throw new Error('no such request');
      }
    },
  };
}

const envelope = z.strictObject({ id: z.int().positive(), op: z.string(), input: z.record(z.string(), z.unknown()).default({}) });
type Slot = Pick<Awaited<ReturnType<typeof start>>, 'boot' | 'dispatch'>;

/** One connection is one attempt: its first request boots it, and its end, asked for or not, ends all it started. */
export async function serveSlot(socket: Socket, open: (input: unknown, add: Add) => Promise<Slot>, say: (line: string) => void) {
  const reply = (id: number, body: object) => { if (socket.writable) socket.write(JSON.stringify({ ...body, id, ok: true }) + '\n'); };
  let closing = 0;
  try {
    await withCleanup(async (add) => {
      let slot: Slot | undefined, last = 0;
      const lines = createInterface({ input: socket, crlfDelay: Infinity });
      socket.once('close', () => lines.close()); // a destroyed socket says no `end`, which is all readline waits for
      for await (const line of lines) {
        const { id, op, input } = envelope.parse(JSON.parse(line));
        check(id === ++last && (op === 'close' || (op === 'boot') === !slot));
        if (op === 'close') { closing = id; return; }
        if (slot) reply(id, await slot.dispatch(op, input).catch((error: unknown) => {
          if (error instanceof Refused) return { refused: error.message };
          throw error;
        }));
        else { slot = await open(input, add); reply(id, { value: slot.boot }); }
      }
    });
    if (closing) reply(closing, {});
    say(closing ? 'attempt ended' : 'attempt ended: its connection went');
  } catch (error) {
    // The other side learns only that it failed; why stays in this Mac's log.
    say('attempt failed: ' + (error instanceof Error && error.name === 'AbortError' ? 'connection went' : faultAt(error)));
  } finally { socket.end(); }
}

export async function serve(file = process.argv[2]) {
  const config = hostFile.parse(JSON.parse(readFileSync(file!, 'utf8')));
  const { run, minutes } = config;
  const say = (line: string) => process.stdout.write(new Date().toISOString().slice(11, 19) + 'Z ' + line + '\n');
  verifyPin(config.tree, config.pin);
  verifyPin(config.sminos, config.sminosPin);
  const python = producerPython();
  const home = lstatSync(dirname(run.socket));
  check(home.uid === process.getuid!() && (home.mode & 0o077) === 0 && !existsSync(run.socket));
  check((await clear(config.ledger)).left.length === 0); // what an earlier helper left

  let busy: Promise<void> | null = null, current: Socket | undefined;
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy());
    if (busy) return void socket.destroy();
    current = socket;
    busy = serveSlot(socket, (input, add) => start(config, input, add, python), say).finally(() => { busy = null; });
  });
  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(run.socket, done); });
  chmodSync(run.socket, 0o600);
  say('ready');
  const parent = process.ppid;
  await new Promise<void>((end) => {
    const timers = [setTimeout(() => stop('time is up'), minutes * 60_000), setInterval(() => { if (process.ppid !== parent) stop('its starter is gone'); }, 2000)];
    const stop = (why: string) => { say('ending: ' + why); timers.forEach((t) => clearTimeout(t)); end(); };
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(signal, () => stop(signal));
  });
  server.close();
  current?.destroy();
  await busy;
  const { left } = await clear(config.ledger);
  for (const line of left) say('STILL RUNNING ' + line);
  rmSync(run.socket, { force: true });
  say('ended');
  process.exitCode = left.length ? 1 : 0;
  process.exit();
}
