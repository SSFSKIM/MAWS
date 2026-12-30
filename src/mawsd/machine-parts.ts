// What this machine's parts are, for its endpoint to say (X12; docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md).
// Two depths, never mixed: `now()` holds what `mawsd` knows with nothing asked and nothing started, and tells `onChange`
// when a person would act on what changed; `check()` looks at what only a look tells, when a person asked for one. Neither
// ever starts the engine host, the terminal service or an engine: `claude --version` and `claude auth status` are
// processes that answer and end.
// Nothing here is read from a session: what a chat ran into is that chat's, and its readers' alone.
import { execFile } from 'node:child_process';
import { access, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { engineCandidate } from '@shared/engine/binary';
import { claudeConfigDir } from '@shared/engine/config-dir';
import type { HostFacts } from '@shared/host/host-supervisor';
import type { HostState } from '@shared/ipc/schema/common';
import type { PartSays } from '@shared/machine/says';
import { resolveDefaultRoute } from '@shared/settings/defaults';
import { SETTINGS_FILES } from '@shared/settings/paths';
import type { BaseUrlResolution } from '../engine-host/models-cache';
import { registryAbsentOrRead } from '../services/sminos-door';
import { locateCommand, type LocateDeps } from '../services/sheet/locate';

/** A restart shorter than this is told to nobody. */
export const RESTART_TOLD_MS = 10_000;
const STEP_MS = 8_000;

/** sminos as the disk and the service manager show it: whether it has a connection here is the endpoint's to say. */
export interface SminosHere { installed: boolean | null; running: boolean | null; version: string | null; looked?: string }
export interface PartsNow { platform: 'darwin' | 'linux'; maws: { version: string; built: string }; chats: PartSays; terminals: PartSays; claude: PartSays; sminos: SminosHere }
export interface MachineParts {
  now(): PartsNow;
  onChange(listener: () => void): () => void;
  /** One look at a time; who asks while one runs is answered by the next, which starts after they asked. */
  check(): Promise<PartsNow>;
  /** Whether sminos is here, by the disk alone: nothing is started for it, and whether it runs stays as it was known. */
  sminosHere(): Promise<void>;
}

type Host = 'engine-host' | 'pty-host';
export interface Run { status: number | null; stdout: string }
export type Runner = (path: string, args: readonly string[], env: Record<string, string | undefined>, timeoutMs: number) => Promise<Run>;
const runProgram: Runner = (path, args, env, timeoutMs) =>
  new Promise((resolve) => {
    const child = execFile(path, [...args], { env: env as NodeJS.ProcessEnv, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, stdout) => {
      const code = (error as { code?: unknown } | null)?.code;
      resolve({ status: error === null ? 0 : typeof code === 'number' ? code : null, stdout });
    });
    child.stdin?.end(); // nobody answers a question here
  });

export interface MachinePartsDeps {
  platform: 'darwin' | 'linux';
  profileDir: string;
  build: { version: string; builtAt: string };
  env: Record<string, string | undefined>; // mawsd's own
  hosts: { snapshot(host: Host): HostState; parked(host: Host): boolean; facts(host: Host): HostFacts; onState(host: Host, listener: (state: HostState) => void): () => void };
  shell: { read(): Promise<Record<string, string>>; answered(): boolean };
  /** Where the machine's own settings send a chat (engine-host/models-cache.ts). */
  baseUrl(env: Record<string, string>): Promise<BaseUrlResolution>;
  log(line: string): void;
  run?: Runner;
  home?: string;
  now?: () => number;
  locate?: Partial<Pick<LocateDeps, 'underTest' | 'systemRoot'>>;
  restartToldMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
const jsonOf = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
};
const SERVICE = { darwin: 'com.doperpowers.sminos-daemon', linux: 'sminos-daemon.service' } as const;

export function createMachineParts(deps: MachinePartsDeps): MachineParts & { moved(host: Host): void; stop(): void } {
  const now = deps.now ?? Date.now;
  const run = deps.run ?? runProgram;
  const home = deps.home ?? homedir();
  const at = () => new Date(now()).toISOString();
  const listeners = new Set<() => void>();
  let stopped = false;
  const tell = () => {
    if (stopped) return;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        deps.log(`a listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  // --- the two hosts, as their supervisor holds them ----------------------------------------------------------------
  const hostSays = (host: Host): PartSays => {
    const { state } = deps.hosts.snapshot(host);
    if (deps.hosts.parked(host) || state === 'ready') return { is: 'ok' }; // a resting one wakes when it is needed
    if (state !== 'crashed') return { is: 'restarting' };
    const { reason } = deps.hosts.facts(host);
    return { is: 'down', why: reason === 'incompatible' ? 'other-build' : reason === 'held_lock' ? 'no-answer' : 'stopped' };
  };
  const hosts: Record<Host, PartSays> = { 'engine-host': hostSays('engine-host'), 'pty-host': hostSays('pty-host') };
  const waiting: Partial<Record<Host, ReturnType<typeof setTimeout>>> = {};
  const same = (a: PartSays, b: PartSays) => a.is === b.is && a.why === b.why;
  const hostMoved = (host: Host) => {
    const says = hostSays(host);
    const take = (next: PartSays) => {
      clearTimeout(waiting[host]);
      delete waiting[host];
      if (same(hosts[host], next)) return;
      hosts[host] = next;
      tell();
    };
    if (says.is !== 'restarting') return take(says);
    // told once it lasts: until then what stood stands, and a start is nothing's end
    if (hosts[host].is === 'restarting' || waiting[host] !== undefined) return;
    waiting[host] = setTimeout(() => {
      delete waiting[host];
      const later = hostSays(host);
      if (!same(hosts[host], later)) take(later);
    }, deps.restartToldMs ?? RESTART_TOLD_MS);
    waiting[host].unref?.();
  };
  for (const host of ['engine-host', 'pty-host'] as const) if (hosts[host].is === 'restarting') hosts[host] = { is: 'ok' };
  const offs = (['engine-host', 'pty-host'] as const).map((host) => deps.hosts.onState(host, () => hostMoved(host)));

  // --- Claude Code --------------------------------------------------------------------------------------------------
  const unknown = (): PartSays => ({ is: 'unknown', looked: at() });
  let claude: PartSays = { is: 'unknown' }; // nobody looked yet
  async function claudeSays(): Promise<PartSays> {
    const settings = await jsonOf(join(deps.profileDir, SETTINGS_FILES.machine));
    const engine = isRecord(settings) && isRecord(settings.engine) ? settings.engine : {};
    const chosen = typeof engine.binaryPath === 'string' ? engine.binaryPath : null;
    const candidate = await engineCandidate({ binaryPath: chosen, home, env: deps.env, shellEnv: () => deps.shell.read(), shellAnswered: () => deps.shell.answered() });
    if ('error' in candidate) return candidate.settled ? { is: 'missing', looked: at() } : unknown();
    const path = await realpath(candidate.path).catch(() => null);
    if (path === null) return { is: 'missing', looked: at() };
    const shell = await deps.shell.read();
    // The native installer keeps each version under its own name, so most often nothing runs for it
    let version = /[/\\]versions[/\\](\d+\.\d+\.\d+[0-9A-Za-z.+-]*)$/.exec(path)?.[1];
    if (version === undefined) version = /\d+\.\d+\.\d+[0-9A-Za-z.+-]*/.exec((await run(path, ['--version'], shell, STEP_MS)).stdout)?.[0];
    if (version === undefined) return unknown(); // there, and it didn't say what it is: neither well nor missing
    const found = { version, settings: claudeConfigDir(shell, home) === join(home, '.claude') ? 'standard' : 'other' } as const;
    const route = await jsonOf(join(deps.profileDir, SETTINGS_FILES.route));
    const gateway = isRecord(settings) && isRecord(settings.gateway) ? settings.gateway.defaultRoute : undefined;
    const chosenRoute = resolveDefaultRoute(isRecord(route) ? (route as never) : null, (gateway === 'direct' ? 'direct' : 'gateway'));
    if (chosenRoute === 'gateway') return { is: 'ok', looked: at(), ...found, why: 'gateway' };
    if (chosenRoute === 'machine') {
      const base = await deps.baseUrl(shell).catch((): BaseUrlResolution => ({ kind: 'uncertain', why: 'unresolved' }));
      if (base.kind === 'resolved' && base.baseUrl !== null) return { is: 'ok', looked: at(), ...found, why: 'gateway' };
    }
    const answered = await run(path, ['auth', 'status'], shell, STEP_MS); // exits 1 where nobody is signed in
    const said = ((): unknown => {
      try {
        return JSON.parse(answered.stdout) as unknown;
      } catch {
        return null;
      }
    })();
    if (!isRecord(said) || typeof said.loggedIn !== 'boolean') return { is: 'unknown', looked: at(), ...found };
    return { is: said.loggedIn ? 'ok' : 'signed-out', looked: at(), ...found };
  }

  // --- sminos -------------------------------------------------------------------------------------------------------
  let sminos: SminosHere = { installed: null, running: null, version: null };
  async function sminosSays(ask = true): Promise<SminosHere> {
    const shell = await deps.shell.read();
    const configHome = claudeConfigDir(shell, home);
    const service = deps.platform === 'darwin' ? join(home, 'Library', 'LaunchAgents', `${SERVICE.darwin}.plist`) : join(shell.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user', SERVICE.linux);
    const [found, kept] = await Promise.all([locateCommand({ env: deps.env, shell, configHome, ...deps.locate }), exists(service)]);
    const path = 'path' in found ? found.path : null;
    const manifest = path === null ? null : await jsonOf(join(path, '..', '..', '.claude-plugin', 'plugin.json'));
    const version = isRecord(manifest) && typeof manifest.version === 'string' ? manifest.version : null;
    if (!kept) {
      const absent = path === null && 'reason' in found && found.reason === 'not-installed' && (await registryAbsentOrRead(configHome));
      return { installed: path !== null ? true : absent ? false : null, running: path !== null || absent ? false : null, version, looked: at() };
    }
    if (!ask) return { installed: true, running: sminos.running, version, looked: at() };
    const uid = process.getuid?.() ?? 0;
    const asked = deps.platform === 'darwin' ? await run('/bin/launchctl', ['print', `gui/${uid}/${SERVICE.darwin}`], deps.env, STEP_MS) : await run('systemctl', ['--user', 'is-active', SERVICE.linux], deps.env, STEP_MS);
    const state = asked.stdout.trim();
    const running =
      asked.status === null ? null
      : deps.platform === 'darwin' ? asked.status === 0 && /^\s*state = running$/m.test(state)
      : state === 'active' ? true
      : ['inactive', 'failed', 'deactivating', 'unknown'].includes(state) ? false
      : null; // no manager to ask, or one that is starting it
    return { installed: true, running, version, looked: at() };
  }

  const nowSays = (): PartsNow => ({ platform: deps.platform, maws: { version: deps.build.version, built: deps.build.builtAt }, chats: hosts['engine-host'], terminals: hosts['pty-host'], claude, sminos });
  const within = <T>(work: Promise<T>, late: () => T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([work.catch((error: unknown) => (deps.log(`a look failed: ${error instanceof Error ? error.message : String(error)}`), late())), new Promise<T>((resolve) => void (timer = setTimeout(() => resolve(late()), STEP_MS * 2).unref()))]).finally(() => clearTimeout(timer));
  };

  const look = async (): Promise<PartsNow> => {
    [claude, sminos] = await Promise.all([within(claudeSays(), unknown), within(sminosSays(), (): SminosHere => ({ installed: null, running: null, version: null, looked: at() }))]);
    tell();
    return nowSays();
  };
  let running: Promise<PartsNow> | null = null;
  let next: Promise<PartsNow> | null = null;
  const start = (): Promise<PartsNow> => {
    const made = look();
    running = made;
    void made.finally(() => void (running === made && (running = null)));
    return made;
  };

  return {
    now: nowSays,
    onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    check() {
      if (running === null) return start();
      return (next ??= running.then(() => {
        next = null;
        return start();
      }));
    },
    async sminosHere() {
      sminos = await sminosSays(false);
    },
    /** A host rests, or wakes: no change of state says so. */
    moved: hostMoved,
    stop() {
      stopped = true;
      for (const off of offs) off();
      for (const timer of Object.values(waiting)) clearTimeout(timer);
      listeners.clear();
    },
  };
}
