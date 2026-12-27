// The hosted store's H5 machine on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// M7; Test support): FV2's machine (fleet-machine.ts), the built `mawsd` behind a capturing proxy, with the message's
// switch (`MAWS_MESSAGE_STORE`, on; Fleet View's switch taken away, so the store's engine
// carries the message kind alone and "the bytes uploaded" are its own), and sminos's `words act` sent to the stand-in door
// (test/support/fake-sminos-cli.mjs) by the plugin's `bin/sminos`. Its log of runs is a file beside the fleet's
// (`files`); the replies the door kept are in the sminos home it is run with. sminos's side of RL10 sends a `host`
// message as sminos frames one and asks `press?` through FV2's machine (`host`, `ask`).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { FleetMachine, shellQuoted, type MachineOptions } from './fleet-machine';

const FAKE_DOOR = resolve(__dirname, '../support/fake-sminos-cli.mjs');

/** One run of `sminos words act` (not `--set`), as the stand-in door logged it: `parent`, the session variable it kept. */
export type WordsRun = { args: string[]; stdin: string; parent: string | null };
/** A reply the door kept: its signed line (the line less `press`) and the verdict it first printed. */
export type KeptReply = { signed: string; verdict: Record<string, unknown> };

/** `printOpen`: the door prints only while the file of that name is among the machine's files, so a suite can end the daemon after it kept a reply. */
export type MessageMachineOptions = { project?: string; relay?: boolean; env?: Record<string, string | undefined>; launch?: string; printOpen?: string };

/** A machine whose messages the store carries. `fleet` is FV2's machine: the daemon, its proxy, sminos's RL10 side. */
export class MessageMachine {
  private constructor(readonly fleet: FleetMachine) {}

  static async create(scratch: string, preload: string, hub: LocalHub, name: string, options: MessageMachineOptions = {}): Promise<MessageMachine> {
    // the paths FleetMachine.create makes for `name`, which the launcher's lines name before it runs
    const files = join(scratch, name, 'fleet');
    const at = (file: string) => shellQuoted(join(files, file));
    const printed = options.printOpen === undefined ? '' : `FAKE_SMINOS_PRINT_BARRIER=${at(options.printOpen)} `;
    const launch = `${options.launch ?? ''}if [ "$1" = words ] || [ "$1" = sheet ]; then FAKE_SMINOS_LOG=${at('words-runs.jsonl')} ${printed}exec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_DOOR)} "$@"; fi\n`;
    const machineOptions: MachineOptions = {
      env: { MAWS_FLEET_STORE: undefined, MAWS_MESSAGE_STORE: '1', ...options.env },
      launch,
      ...(options.project === undefined ? {} : { project: options.project }),
      ...(options.relay === true ? { relay: true } : {}),
    };
    const fleet = await FleetMachine.create(scratch, preload, hub, name, machineOptions);
    if (fleet.files !== files) throw new Error(`the machine's files are at ${fleet.files}, not ${files}`);
    return new MessageMachine(fleet);
  }

  get ref(): string {
    return this.fleet.ref;
  }
  get name(): string {
    return this.fleet.name;
  }
  get proxy() {
    return this.fleet.proxy;
  }
  log(): string {
    return this.fleet.log();
  }

  // --- the door -------------------------------------------------------------------------------------------------------

  /** Every run of `sminos words act` but `--set`, as it logged it. */
  runs(): WordsRun[] {
    const path = join(this.fleet.files, 'words-runs.jsonl');
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as WordsRun)
      .filter((run) => run.args[0] === 'words' && !run.args.includes('--set'));
  }

  /** The replies the door kept, by key. */
  kept(): Record<string, KeptReply> {
    const path = join(this.fleet.env.SMINOS_HOME!, 'words', 'kept.json');
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, KeptReply>) : {};
  }
}
