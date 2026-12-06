// The hosted store's H4 machine on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M5; Test support): FV2's machine (fleet-machine.ts), the built `mawsd` behind a capturing proxy, with the question's
// switch (`MAWS_QUESTION_STORE`, `1` unless a case says otherwise; Fleet View's switch taken away, so the store's engine
// carries the question kind alone), a sminos home the suite seeds from the pinned set, and sminos's sheet verbs sent to the
// stand-in door (test/support/fake-sminos-cli.mjs) by the plugin's `bin/sminos`. The door's knobs, its log of runs and
// its two barriers are files beside the fleet's (`files`), so the suite changes them while the daemon runs: an earlier
// door, a probe that does not answer, a put's staged exit, the barrier before the put reads the record and the one
// between its append and its print. A run of `sheet put` first passes an entry of the scene's own (`door-entry.mjs`),
// which records what the record's `uploads/` held as the door was entered, before the stand-in reads anything. "The step"
// is the suite's: it writes a record's `state.json` as a session's step would have, by a rename. Every id here is the
// pinned set's or invented in its form.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { readRecord } from '../../src/services/sheet/reader';
import { rewriteState, seedRecord, type StoredState } from '../support/sheet-records';
import { FleetMachine, shellQuoted, type HeldMember, type MachineOptions } from './fleet-machine';

const FAKE_DOOR = resolve(__dirname, '../support/fake-sminos-cli.mjs');

/** One run of the stand-in door, as it logged it. */
export type DoorRun = { args: string[]; stdin: string };

/**
 * The scripted door's entry: for a `sheet put`, one line in `door-entries.jsonl` naming each file of the addressed record's
 * `uploads/` with its bytes' SHA-256, then the stand-in door itself, run in this process with the same arguments.
 */
const doorEntry = (entries: string) => `import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
if (args[0] === 'sheet' && args[1] === 'put') {
  const dir = join(process.env.SMINOS_HOME ?? '', 'sheet', args[3] ?? '', 'uploads');
  let uploads = [];
  try {
    uploads = readdirSync(dir).sort().map((name) => ({ name, sha256: createHash('sha256').update(readFileSync(join(dir, name))).digest('hex') }));
  } catch {}
  appendFileSync(${JSON.stringify(entries)}, JSON.stringify({ args, uploads }) + '\\n');
}
await import(${JSON.stringify(pathToFileURL(FAKE_DOOR).href)});
`;

/** What `uploads/` held as one `sheet put` entered the door. */
export type DoorEntry = { args: string[]; uploads: Array<{ name: string; sha256: string }> };

/**
 * An answer line of a press accepted by the session's step: its question closed with the line's own picks under the
 * line's key, and its outcome pending for the main conversation with the line's own text and picks (the pinned set's
 * `two-surfaces` `after` shape, as `applied` writes one), by `by` at `at`.
 */
export const acceptedLine = (line: { key: string; id: string; picks?: string[]; text?: string }, at: string, by: 'desk' | 'maws') => (state: StoredState): StoredState => {
  const question = state.questions.find((x) => x.id === line.id) as { asker: unknown; header?: string; question: string; revision: number; options: Array<{ label: string }>; askedAt: string; multiSelect: boolean };
  const picks = line.picks ?? [];
  const text = line.text ?? '';
  const snapshot = { askedAt: question.askedAt, asker: question.asker, ...(question.header !== undefined && { header: question.header }), multiSelect: question.multiSelect, options: question.options.map((o) => o.label), question: question.question };
  const places = picks.map((pick) => question.options.findIndex((o) => o.label === pick) + 1);
  const closed = { asker: question.asker, ...(question.header !== undefined && { header: question.header }), question: question.question, revision: question.revision, how: 'answered', at, key: line.key, places, receipt: picks.join(', ') };
  const outcome = { key: line.key, id: line.id, kind: 'answer', revision: question.revision, by, at, acceptedAt: at, recipient: 'main', taken: false, acrossStop: false, images: [], picks, text, question: snapshot };
  return { ...state, questions: state.questions.filter((x) => x.id !== line.id), closed: { ...state.closed, [line.id]: closed }, pending: [...((state.pending as unknown[]) ?? []), outcome] };
};

/** A stored question of the record's shape, asked by the main conversation, with two options. */
export function storedQuestion(n: number, header: string, text: string, references: unknown[] = []): Record<string, unknown> {
  return {
    askedAt: `2026-12-05T10:${String(n % 60).padStart(2, '0')}:00.000Z`,
    asker: 'main',
    callId: `toolu_01Store${String(n).padStart(4, '0')}`,
    header,
    id: `q${n}`,
    multiSelect: false,
    options: [{ label: 'Yes', recommended: true }, { label: 'No' }],
    question: text,
    references,
    revision: 1,
  };
}

/** Questions asked by a step: each added open under its own number, `nextId` past the highest. */
export const askedAll = (...questions: Array<Record<string, unknown>>) => (state: StoredState): StoredState => ({
  ...state,
  questions: [...state.questions, ...questions],
  nextId: Math.max(state.nextId, ...questions.map((q) => Number(String(q.id).slice(1)) + 1)),
});

export type QuestionMachineOptions = { question?: '1' | '0' | null; project?: string; relay?: boolean; env?: Record<string, string | undefined> };

/**
 * A machine whose sheets the store carries. `fleet` is FV2's machine (the daemon, its proxy, sminos's RL10 side), `home`
 * the sminos home its daemon reads.
 */
export class QuestionMachine {
  private constructor(
    readonly fleet: FleetMachine,
    readonly home: string,
  ) {}

  static async create(scratch: string, preload: string, hub: LocalHub, name: string, options: QuestionMachineOptions = {}): Promise<QuestionMachine> {
    // the paths FleetMachine.create makes for `name`, which the launcher's lines name before it runs
    const files = join(scratch, name, 'fleet');
    const at = (file: string) => shellQuoted(join(files, file));
    const launch = `if [ "$1" = sheet ]; then FAKE_SMINOS_DOOR=${at('sheet-door.json')} FAKE_SMINOS_LOG=${at('sheet-runs.jsonl')} FAKE_SMINOS_BARRIER=${at('door-open')} FAKE_SMINOS_PRINT_BARRIER=${at('print-open')} exec ${shellQuoted(process.execPath)} ${at('door-entry.mjs')} "$@"; fi\n`;
    const question = options.question === undefined ? '1' : options.question;
    const machineOptions: MachineOptions = {
      env: { MAWS_FLEET_STORE: undefined, MAWS_QUESTION_STORE: question ?? undefined, ...options.env },
      launch,
      ...(options.project === undefined ? {} : { project: options.project }),
      ...(options.relay === true ? { relay: true } : {}),
    };
    const fleet = await FleetMachine.create(scratch, preload, hub, name, machineOptions);
    if (fleet.files !== files) throw new Error(`the machine's files are at ${fleet.files}, not ${files}`);
    writeFileSync(join(files, 'door-entry.mjs'), doorEntry(join(files, 'door-entries.jsonl')));
    writeFileSync(join(files, 'door-open'), '');
    writeFileSync(join(files, 'print-open'), '');
    return new QuestionMachine(fleet, fleet.env.SMINOS_HOME!);
  }

  get ref(): string {
    return this.fleet.ref;
  }
  get proxy() {
    return this.fleet.proxy;
  }
  log(): string {
    return this.fleet.log();
  }
  put(m: HeldMember): void {
    this.fleet.put(m);
  }

  // --- the sheet's records --------------------------------------------------------------------------------------------

  /** A fixture's record seeded under the home as `as` (its own session unless given), whole before any reader sees it. */
  seed(fixture: string, as?: string, edit: (state: StoredState) => StoredState = (same) => same): string {
    return seedRecord(this.home, fixture, 'before', as, edit);
  }

  /** A step of the session's own: the record's next `state.json`, by a rename. */
  rewrite(session: string, edit: (state: StoredState) => StoredState): void {
    rewriteState(this.home, session, edit);
  }

  state(session: string): StoredState {
    return JSON.parse(readFileSync(join(this.record(session), 'state.json'), 'utf8')) as StoredState;
  }

  record(session: string): string {
    return join(this.home, 'sheet', session);
  }

  async model(session: string): Promise<SheetModel> {
    const read = await readRecord(this.home, session);
    if (read === null || !('model' in read)) throw new Error(`no model of ${session}`);
    return SheetModelSchema.parse(read.model);
  }

  /** The record's press file, line by line. */
  pressFile(session: string): Array<Record<string, unknown>> {
    const path = join(this.record(session), 'press.jsonl');
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
  }

  /** The uploads a press staged in the record (`store-*`). */
  staged(session: string): string[] {
    const dir = join(this.record(session), 'uploads');
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith('store-')).sort() : [];
  }

  /**
   * The session's step, as the suite plays it: each key judged as `judged` says (`laterVerdicts` where `later`), the press
   * file read to its end, `edit` done to the rest.
   */
  step(session: string, judged: Record<string, Record<string, unknown>>, options: { later?: boolean; edit?: (state: StoredState) => StoredState } = {}): void {
    const file = join(this.record(session), 'press.jsonl');
    const size = existsSync(file) ? statSync(file).size : 0;
    const map = options.later === true ? 'laterVerdicts' : 'verdicts';
    this.rewrite(session, (state) => (options.edit ?? ((same) => same))({ ...state, press: { offset: size, skipped: 0 }, [map]: { ...((state[map] as Record<string, unknown>) ?? {}), ...judged } }));
  }

  // --- the door -------------------------------------------------------------------------------------------------------

  /** The door's knobs (fake-sminos-cli.mjs, FAKE_SMINOS_DOOR), read at its next run. */
  door(knobs: Record<string, unknown>): void {
    writeFileSync(join(this.fleet.files, 'sheet-door.json'), JSON.stringify(knobs));
  }

  /** Every run of the door, as it logged it. */
  runs(): DoorRun[] {
    const path = join(this.fleet.files, 'sheet-runs.jsonl');
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as DoorRun) : [];
  }

  /** The door's runs of `sheet put`. */
  puts(): DoorRun[] {
    return this.runs().filter((run) => run.args[1] === 'put');
  }

  /** What each `sheet put` found in the record's `uploads/` as it entered the door, in order. */
  entries(): DoorEntry[] {
    const path = join(this.fleet.files, 'door-entries.jsonl');
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as DoorEntry) : [];
  }

  /** The barrier before a put reads the record (`before`: the judged pair not yet checked), or between its append and its print. */
  hold(barrier: 'before' | 'print'): void {
    rmSync(join(this.fleet.files, barrier === 'before' ? 'door-open' : 'print-open'), { force: true });
  }

  release(barrier: 'before' | 'print'): void {
    writeFileSync(join(this.fleet.files, barrier === 'before' ? 'door-open' : 'print-open'), '');
  }

  /** The door run at the Mac as today, with `lines` on its standard input: the sheet's own `sminos sheet put`. */
  putAtMac(session: string, lines: Array<Record<string, unknown>>): Promise<{ status: number | null; stdout: string }> {
    return new Promise((done, fail) => {
      const child = spawn(this.fleet.env.MAWS_SMINOS_CLI!, ['sheet', 'put', '--session', session], { env: { PATH: this.fleet.env.PATH, SMINOS_HOME: this.home }, stdio: ['pipe', 'pipe', 'ignore'] });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
      child.once('error', fail);
      // `close`, not `exit`: its standard output is read to its end
      child.once('close', (status) => done({ status, stdout }));
      child.stdin.end(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    });
  }
}
