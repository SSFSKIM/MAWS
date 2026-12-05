// The machine's channels service (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions;
// Interfaces, "The machine's side"): the part of this machine that runs `sminos channel show`, `sminos channel act` and
// `sminos channel act --set` for Fleet View's two kinds of the hosted store, which reach it in process through mawsd's
// seam (src/mawsd/fleet-seam.ts). It registers no command on the bus.
//
// The board's service in small: the command `locateCommand` finds (MAWS_SMINOS_CLI or the enabled user plugin, never the
// PATH), run with no shell, the parent session's variables removed and SMINOS_HOME set (../task-board/cli.ts: the door
// refuses a caller that is a session, exit 3), each call bounded whole, finding the command included (`showMs`, `actMs`,
// `setMs`). No call rejects, and none interprets what sminos said: `show` answers the parsed object, `act` the exit and
// the output, and the kinds read them. The log gets an exit code and a cause, never what sminos printed.
//
// The door's set is asked of the door itself, never inferred from sminos's version number. It is kept by the token of
// the sminos that answered (its manifest's version, else the command file's identity), so the door is run for `--set`
// once a sminos and asked again when the installed sminos changes; an answer that says nothing (`unknown`) is not kept.
// `act` is given the token whose set admitted its line (FV2's M3) and runs the door only where the sminos it finds is
// that one: a sminos changed between the admission and the run (an older door rolled back in) runs nothing, and the
// press is admitted again against the door there now.
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { FLEET_TIMING, type FleetTiming } from '@shared/fleet/timing';
import type { FleetActRun, FleetDoorSet } from '@shared/fleet/source';
import { locateCommand, type LocateDeps } from '../sheet/locate';
import { boardEnvironment, runBoard, type BoardRun } from '../task-board/cli';

export interface ChannelsService {
  show(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }>;
  act(line: string, token: string): Promise<FleetActRun>;
  doorSet(): Promise<FleetDoorSet>;
  stop(): void;
}
// token: the installed sminos's version as its manifest states it, so a changed sminos is a changed door

export interface ChannelsServiceDeps {
  home: Promise<string>; // the sminos home, as the board's service gets it
  shell: Promise<Record<string, string>>; // the login shell's environment
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
  timing?: Partial<Pick<FleetTiming, 'showMs' | 'actMs' | 'setMs'>>;
  /** The daemon's log: an exit code and a cause, never what sminos printed. */
  log?: (line: string) => void;
}

const NOT_INSTALLED = 'not-installed';
/** A channel's id as an argument: nothing an argument parser could take for an option. */
const CHANNEL_ARG = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

type Located = { path: string; env: Record<string, string>; token: string };
type Found = { is: 'found'; at: Located } | { is: 'none' } | { is: 'unknown' };

/** The token of the sminos at `command`, a path already resolved: its plugin's manifest's version beside the launcher (`<plugin>/bin/sminos`), else the command file's identity. */
async function tokenOf(command: string): Promise<string> {
  try {
    const manifest = JSON.parse(await readFile(join(dirname(dirname(command)), '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: unknown };
    if (typeof manifest.version === 'string') return `sminos ${manifest.version}`;
  } catch {
    // no manifest: a command named in MAWS_SMINOS_CLI, or one laid out otherwise
  }
  const st = await stat(command, { bigint: true }).catch(() => null);
  return st === null ? command : `${command}\0${st.ino}:${st.mtimeNs}:${st.size}`;
}

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const why = (run: BoardRun): string => (!run.started ? 'not started' : run.timedOut ? 'timed out' : run.overflowed ? 'output too large' : run.code === null ? 'no exit code' : `exit ${run.code}`);

export function createChannelsService(deps: ChannelsServiceDeps): ChannelsService {
  const timing = { showMs: FLEET_TIMING.showMs, actMs: FLEET_TIMING.actMs, setMs: FLEET_TIMING.setMs, ...deps.timing };
  const log = deps.log ?? (() => {});
  for (const input of [deps.home, deps.shell, deps.configHome]) input.catch(() => {}); // each awaited only when a call runs
  let stopped = false;
  let kept: Extract<FleetDoorSet, { token: string }> | null = null; // the door's last definite answer, by its token

  async function find(): Promise<Found> {
    const inputs = await Promise.all([deps.shell, deps.configHome, deps.home]).catch(() => null);
    if (inputs === null) return { is: 'unknown' };
    const [shell, configHome, home] = inputs;
    const env = boardEnvironment(shell);
    const found = await locateCommand({ env: deps.env, shell: env, configHome, ...deps.locate });
    if ('reason' in found) return { is: 'none' };
    // resolved once, so the file whose token is proved is the file run: a link retargeted after this runs nothing new
    const path = await realpath(found.path).catch(() => null);
    if (path === null) return { is: 'none' };
    return { is: 'found', at: { path, env: { ...env, SMINOS_HOME: home }, token: await tokenOf(path) } };
  }

  /** One run within `ms`, finding the command included; null where there is no command to run or the bound passed first. */
  async function run(at: Located, args: readonly string[], input: string, deadline: number): Promise<BoardRun | null> {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    return runBoard({ path: at.path, env: at.env }, args, input, left);
  }

  return {
    async show(id) {
      if (stopped || !CHANNEL_ARG.test(id)) return { ok: false };
      const deadline = Date.now() + timing.showMs;
      try {
        const found = await find();
        if (found.is !== 'found') return { ok: false };
        const ran = await run(found.at, ['channel', 'show', id, '--json'], '', deadline);
        if (ran === null) return { ok: false };
        if (ran.started && !ran.timedOut && !ran.overflowed && ran.code === 0) {
          const shown = parsed(ran.stdout);
          if (isObj(shown)) return { ok: true, shown };
          log(`channels: \`sminos channel show\` printed no object (${Buffer.byteLength(ran.stdout)} bytes)`);
          return { ok: false };
        }
        log(`channels: \`sminos channel show\` failed: ${why(ran)}`);
        return { ok: false };
      } catch (error) {
        log(`channels: \`sminos channel show\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { ok: false };
      }
    },

    async act(line, token) {
      if (stopped) return { started: false };
      const deadline = Date.now() + timing.actMs;
      try {
        const found = await find();
        if (found.is !== 'found') return { started: false };
        if (found.at.token !== token) {
          log('channels: `sminos channel act` not run: the installed sminos is not the one whose set admitted the line');
          return { started: false };
        }
        const ran = await run(found.at, ['channel', 'act'], line.endsWith('\n') ? line : `${line}\n`, deadline);
        if (ran === null || !ran.started) return { started: false };
        if (ran.timedOut) return { started: true, timedOut: true, code: null, stdout: '' };
        if (ran.overflowed) return { started: true, timedOut: false, code: null, stdout: '' };
        return { started: true, timedOut: false, code: ran.code, stdout: ran.stdout };
      } catch (error) {
        log(`channels: \`sminos channel act\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { started: false };
      }
    },

    async doorSet() {
      if (stopped) return { is: 'unknown' };
      const deadline = Date.now() + timing.setMs;
      try {
        const found = await find();
        if (found.is === 'unknown') return { is: 'unknown' };
        if (found.is === 'none') return { is: 'none', token: NOT_INSTALLED };
        const { token } = found.at;
        if (kept?.token === token) return kept;
        const ran = await run(found.at, ['channel', 'act', '--set'], '', deadline);
        if (ran === null || !ran.started || ran.timedOut || ran.overflowed) return { is: 'unknown' };
        if (ran.code === 2) return (kept = { is: 'none', token }); // a sminos with no door: argparse's exit for a verb it does not know
        const said = ran.code === 0 ? parsed(ran.stdout) : undefined;
        if (isObj(said) && said.v === 1 && said.door === 'channel-act' && Number.isInteger(said.set) && (said.set as number) >= 1 && Array.isArray(said.acts) && said.acts.every((act) => typeof act === 'string')) {
          return (kept = { is: 'set', set: said.set as number, acts: [...(said.acts as string[])], token });
        }
        log(`channels: \`sminos channel act --set\` answered no set: ${why(ran)}`);
        return { is: 'unknown' };
      } catch (error) {
        log(`channels: \`sminos channel act --set\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { is: 'unknown' };
      }
    },

    stop() {
      stopped = true;
    },
  };
}
