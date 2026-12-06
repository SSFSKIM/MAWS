// The hosted store's H5 machine on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md,
// M7; Test support): FV2's machine (fleet-machine.ts), the built `mawsd` behind a capturing proxy, with the message's
// switch (`MAWS_MESSAGE_STORE`, `1` unless a case says otherwise; Fleet View's switch taken away, so the store's engine
// carries the message kind alone and "the bytes uploaded" are its own), and sminos's `words act` sent to the stand-in door
// (test/support/fake-sminos-cli.mjs) by the plugin's `bin/sminos`. The door's knobs, its log of runs and its print
// barrier are files beside the fleet's (`files`), so the suite changes them while the daemon runs; the replies the door
// kept are in the sminos home it is run with. sminos's side of RL10 sends a `host` message as sminos frames one and asks
// `press?` through FV2's machine (`host`, `ask`). Where a case also turns the question kind on (the count, MS14), the
// sheet's verbs go to the same stand-in and a record is seeded into the home from the pinned set (`seed`).
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { seedRecord, type StoredState } from '../support/sheet-records';
import { FleetMachine, shellQuoted, type MachineOptions } from './fleet-machine';

const FAKE_DOOR = resolve(__dirname, '../support/fake-sminos-cli.mjs');

/** One run of `sminos words act` (not `--set`), as the stand-in door logged it: `parent`, the session variable it kept. */
export type WordsRun = { args: string[]; stdin: string; parent: string | null };
/** A reply the door kept: its signed line (the line less `press`) and the verdict it first printed. */
export type KeptReply = { signed: string; verdict: Record<string, unknown> };

export type MessageMachineOptions = { message?: '1' | '0' | null; project?: string; relay?: boolean; env?: Record<string, string | undefined> };

/** A machine whose messages the store carries. `fleet` is FV2's machine: the daemon, its proxy, sminos's RL10 side. */
export class MessageMachine {
  private constructor(readonly fleet: FleetMachine) {}

  static async create(scratch: string, preload: string, hub: LocalHub, name: string, options: MessageMachineOptions = {}): Promise<MessageMachine> {
    // the paths FleetMachine.create makes for `name`, which the launcher's lines name before it runs
    const files = join(scratch, name, 'fleet');
    const at = (file: string) => shellQuoted(join(files, file));
    const launch = `if [ "$1" = words ] || [ "$1" = sheet ]; then FAKE_SMINOS_DOOR=${at('words-door.json')} FAKE_SMINOS_LOG=${at('words-runs.jsonl')} FAKE_SMINOS_PRINT_BARRIER=${at('print-open')} FAKE_SMINOS_DIE=${at('die')} exec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_DOOR)} "$@"; fi\n`;
    const message = options.message === undefined ? '1' : options.message;
    const machineOptions: MachineOptions = {
      env: { MAWS_FLEET_STORE: undefined, MAWS_MESSAGE_STORE: message ?? undefined, ...options.env },
      launch,
      ...(options.project === undefined ? {} : { project: options.project }),
      ...(options.relay === true ? { relay: true } : {}),
    };
    const fleet = await FleetMachine.create(scratch, preload, hub, name, machineOptions);
    if (fleet.files !== files) throw new Error(`the machine's files are at ${fleet.files}, not ${files}`);
    writeFileSync(join(files, 'print-open'), '');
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

  /** The endpoint's state directory. */
  get stateDir(): string {
    return join(this.fleet.profile, 'mawsd', 'endpoint');
  }

  // --- the journal ----------------------------------------------------------------------------------------------------

  /** Every line of the message journal's files, every enrollment's, parsed; none where it has no directory. */
  journal(): Array<Record<string, unknown>> {
    const root = join(this.stateDir, 'messages');
    if (!existsSync(root)) return [];
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.jsonl'))
      .flatMap((path) => readFileSync(join(root, path), 'utf8').split('\n').filter(Boolean))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  /**
   * The journaled message of `writer` at `seq` made to have been journaled at `at`, its file written again in place while
   * the daemon is stopped: the journal reads its files when the daemon starts.
   */
  journaledAt(writer: string, seq: number, at: string): void {
    const root = join(this.stateDir, 'messages');
    for (const path of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((p) => p.endsWith('.jsonl'))) {
      const file = join(root, path);
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const place = lines.findIndex((line) => ((m) => m.writer === writer && m.seq === seq)(JSON.parse(line) as Record<string, unknown>));
      if (place < 0) continue;
      lines[place] = JSON.stringify({ ...(JSON.parse(lines[place]!) as Record<string, unknown>), journaled: at });
      writeFileSync(file, `${lines.join('\n')}\n`);
      return;
    }
    throw new Error(`no journaled message of ${writer} at ${seq}`);
  }

  /** A record of the pinned set's fixture seeded into the sminos home as `as`, whole before any reader sees it. */
  seed(fixture: string, as: string, edit: (state: StoredState) => StoredState): void {
    seedRecord(this.fleet.env.SMINOS_HOME!, fixture, 'before', as, edit);
  }

  /** The older road's durable mark for `writer` in `project` (`hosts.json`): the last `host` message it told. */
  hostsMark(project: string, writer: string): number | null {
    const path = join(this.stateDir, 'hosts.json');
    if (!existsSync(path)) return null;
    return (JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, number>>)[project]?.[writer] ?? null;
  }

  // --- the door -------------------------------------------------------------------------------------------------------

  /** The door's knobs (fake-sminos-cli.mjs, FAKE_SMINOS_DOOR: `wordsVerdict`, `wordsAct`, `words`), read at its next run. */
  door(knobs: Record<string, unknown>): void {
    writeFileSync(join(this.fleet.files, 'words-door.json'), JSON.stringify(knobs));
  }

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

  /** The barrier between the door's keeping of a reply and its print: a run waits there until `release`. */
  hold(): void {
    rmSync(join(this.fleet.files, 'print-open'), { force: true });
  }

  release(): void {
    writeFileSync(join(this.fleet.files, 'print-open'), '');
  }

  /** The run waiting at the barrier ended with nothing printed (exit 137, as a run killed with its daemon). */
  die(): void {
    writeFileSync(join(this.fleet.files, 'die'), '');
  }

  /** Whether the run told to `die` has taken the word (the door removes the file as it exits). */
  get dead(): boolean {
    return !existsSync(join(this.fleet.files, 'die'));
  }
}
