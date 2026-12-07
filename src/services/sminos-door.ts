// One of sminos's one-line doors, as the machine's services run it (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// M1 and M3, where the channel door's client began; docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M4,
// which runs the words door the same way): the command `locateCommand` finds (MAWS_SMINOS_CLI or the enabled user plugin,
// never the PATH), run with no shell, the parent session's variables removed and SMINOS_HOME set (../task-board/cli.ts:
// a door refuses a caller that is a session, exit 3), each call bounded whole, finding the command included. No call
// rejects, and none interprets what sminos said: `act` answers the exit and the output, and the kinds read them. The log
// gets an exit code and a cause, never what sminos printed.
//
// The door's set is asked of the door itself (`<verb> --set`), never inferred from sminos's version number. It is kept by
// the token of the sminos that answered (its manifest's version, else the command file's identity), so the door is run
// for `--set` once a sminos and asked again when the installed sminos changes; an answer that says nothing (`unknown`)
// is not kept. `act` is given the token whose set admitted its line and runs the door only where the sminos it finds is
// that one: a sminos changed between the admission and the run (an older door rolled back in) runs nothing, and the
// press is admitted again against the door there now.
//
// Absence is told from what could not be read (`Found`): a door's `none` can end a press (`old-door`), so it is said
// only where nothing is installed for certain, or where `--set` exits 2; an installation that could not be read is
// `unknown` to the words door, a wait (the channel door keeps FV2's `none`, `DoorSpec.unreadable`).
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { locateCommand, sminosToken, type LocateDeps } from './sheet/locate';
import { boardEnvironment, runBoard, type BoardRun } from './task-board/cli';

/** What one run of the door came to, uninterpreted. */
export type DoorRun = { started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string };
/** The door's set as `--set` says it, by the token of the sminos that answered; `unknown` where nothing could be told. */
export type DoorSet = { is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' };

export interface SminosDoorDeps {
  home: Promise<string>; // the sminos home, as the board's service gets it
  shell: Promise<Record<string, string>>; // the login shell's environment
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
  /** The daemon's log: an exit code and a cause, never what sminos printed. */
  log?: (line: string) => void;
}

/**
 * Which door: its verb (`['channel', 'act']`), the name its `--set` line gives (`door`), the log's label, and its bounds.
 * `unreadable`: what `doorSet` answers where the installation could not be read (`Found`'s `unreadable`); the words door
 * waits (`unknown`), the channel door keeps FV2's `none`.
 */
export type DoorSpec = { verb: readonly [string, string]; name: string; label: string; actMs: number; setMs: number; unreadable: 'unknown' | 'none' };

export type Located = { path: string; env: Record<string, string>; token: string };
/**
 * `none`: confirmed absence, the locator positively finding nothing installed (no plugin registry, or one that names no
 * enabled sminos). `unreadable`: what is installed could not be told (a command named that is not absolute, a registry
 * that cannot be read or is out of shape, a path that does not resolve). `unknown`: the inputs could not be had.
 */
export type Found = { is: 'found'; at: Located } | { is: 'none' } | { is: 'unreadable' } | { is: 'unknown' };

export interface SminosDoor {
  /** The command as it is installed now, resolved once, with the environment it runs under and its token. */
  find(): Promise<Found>;
  /** One run within the deadline (epoch ms); null where the bound passed first. */
  run(at: Located, args: readonly string[], input: string, deadline: number): Promise<BoardRun | null>;
  act(line: string, token: string, stands: () => boolean): Promise<DoorRun>;
  doorSet(): Promise<DoorSet>;
  stopped(): boolean;
  stop(): void;
}

export const NOT_INSTALLED = 'not-installed';

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
export const why = (run: BoardRun): string => (!run.started ? 'not started' : run.timedOut ? 'timed out' : run.overflowed ? 'output too large' : run.code === null ? 'no exit code' : `exit ${run.code}`);

/**
 * Whether the locator's "not installed" is confirmed: the plugin registry is not there, or reads as the registry it
 * reads (version 2, with its `plugins`). A registry there that cannot be read, or reads out of shape, proves nothing.
 */
async function registryAbsentOrRead(configHome: string): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(join(configHome, 'plugins', 'installed_plugins.json'), 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
  }
  const registry = parsed(text);
  return isObj(registry) && registry.version === 2 && isObj(registry.plugins);
}

export function sminosDoor(deps: SminosDoorDeps, door: DoorSpec): SminosDoor {
  const log = deps.log ?? (() => {});
  const command = `\`sminos ${door.verb.join(' ')}\``;
  const setCommand = `\`sminos ${door.verb.join(' ')} --set\``;
  for (const input of [deps.home, deps.shell, deps.configHome]) input.catch(() => {}); // each awaited only when a call runs
  let stopped = false;
  let kept: Extract<DoorSet, { token: string }> | null = null; // the door's last definite answer, by its token

  async function find(): Promise<Found> {
    const inputs = await Promise.all([deps.shell, deps.configHome, deps.home]).catch(() => null);
    if (inputs === null) return { is: 'unknown' };
    const [shell, configHome, home] = inputs;
    const env = boardEnvironment(shell);
    const found = await locateCommand({ env: deps.env, shell: env, configHome, ...deps.locate });
    if ('reason' in found) return found.reason === 'not-installed' && (deps.locate?.underTest === true || (await registryAbsentOrRead(configHome))) ? { is: 'none' } : { is: 'unreadable' };
    // resolved once, so the file whose token is proved is the file run: a link retargeted after this runs nothing new
    const path = await realpath(found.path).catch(() => null);
    if (path === null) return { is: 'unreadable' };
    return { is: 'found', at: { path, env: { ...env, SMINOS_HOME: home }, token: await sminosToken(path) } };
  }

  async function run(at: Located, args: readonly string[], input: string, deadline: number): Promise<BoardRun | null> {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    return runBoard({ path: at.path, env: at.env }, args, input, left);
  }

  return {
    find,
    run,

    async act(line, token, stands) {
      if (stopped) return { started: false };
      const deadline = Date.now() + door.actMs;
      try {
        const found = await find();
        if (found.is !== 'found') return { started: false };
        if (found.at.token !== token) {
          log(`${door.label}: ${command} not run: the installed sminos is not the one whose set admitted the line`);
          return { started: false };
        }
        if (!stands()) return { started: false }; // the caller's launch look, with no await from here to the spawn
        const ran = await run(found.at, door.verb, line.endsWith('\n') ? line : `${line}\n`, deadline);
        if (ran === null || !ran.started) return { started: false };
        if (ran.timedOut) return { started: true, timedOut: true, code: null, stdout: '' };
        if (ran.overflowed) return { started: true, timedOut: false, code: null, stdout: '' };
        return { started: true, timedOut: false, code: ran.code, stdout: ran.stdout };
      } catch (error) {
        log(`${door.label}: ${command} could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { started: false };
      }
    },

    async doorSet() {
      if (stopped) return { is: 'unknown' };
      const deadline = Date.now() + door.setMs;
      try {
        const found = await find();
        if (found.is === 'unknown') return { is: 'unknown' };
        if (found.is === 'none' || (found.is === 'unreadable' && door.unreadable === 'none')) return { is: 'none', token: NOT_INSTALLED };
        if (found.is === 'unreadable') {
          log(`${door.label}: ${setCommand} not run: the installed sminos could not be read`);
          return { is: 'unknown' };
        }
        const { token } = found.at;
        if (kept?.token === token) return kept;
        const ran = await run(found.at, [...door.verb, '--set'], '', deadline);
        if (ran === null || !ran.started || ran.timedOut || ran.overflowed) return { is: 'unknown' };
        if (ran.code === 2) return (kept = { is: 'none', token }); // a sminos with no door: argparse's exit for a verb it does not know
        const said = ran.code === 0 ? parsed(ran.stdout) : undefined;
        if (isObj(said) && said.v === 1 && said.door === door.name && Number.isInteger(said.set) && (said.set as number) >= 1 && Array.isArray(said.acts) && said.acts.every((act) => typeof act === 'string')) {
          return (kept = { is: 'set', set: said.set as number, acts: [...(said.acts as string[])], token });
        }
        log(`${door.label}: ${setCommand} answered no set: ${why(ran)}`);
        return { is: 'unknown' };
      } catch (error) {
        log(`${door.label}: ${setCommand} could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { is: 'unknown' };
      }
    },

    stopped: () => stopped,
    stop() {
      stopped = true;
    },
  };
}
