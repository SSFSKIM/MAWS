// The hosted store's H3 machine on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md,
// M5; Test support): Fleet View's machine (fleet-machine.ts: the built `mawsd` on a scratch profile, enrolled through a
// capturing proxy in front of desk-hub's Worker in Miniflare, a `FakeSminos` restating on RL10 the sessions the suite
// holds, with their access) with the board's kind switched on (`MAWS_STORE_TASKS=1`) in place of Fleet View's two, and
// the board's stand-in (test/support/fake-sminos-board.mjs) as its sminos: an installed command's launcher beside the
// pinned set's manifest, so the door's version is read as from an installed plugin.
//
// The stand-in decides nothing: a door's run replays a step of the pin that the suite staged, and the suite writes the
// store itself for what an agent or the asker does, as a door's step writes it (the file replaced whole). Its readers
// print every time moved by the machine's shift (`shift`), the pin's day made today unless a case says otherwise; its
// barrier (`hold`) keeps a door's run between writing the store and printing its verdict. Everything the stand-in was
// handed is in `heard()`. The Task Board's B9 (J11): a linked copy put in the store's files as sminos puts one
// (`<sha256>.linked`), its record as a task's `links` names it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES, TASK_BOARD_SET, heardCalls, stageStep } from '../support/task-board-records';
import { FleetMachine, shellQuoted, until } from './fleet-machine';

/** The session that asked every task of the pin's steps. */
export const PIN_ASKER = '5eed0000-0000-4000-8000-0000000000a1';
/** A moment after every time the pin's steps hold (they run 16:00 to 16:25 on the day the set was written). */
export const PIN_NOW = Date.parse('2026-11-27T16:30:00.000Z');

/** A store of the board as the set holds it: what the stand-in reads, and what a door's step writes. */
export type BoardStore = { v: 1; version: 1; seq: number; nextId: number; tasks: Record<string, BoardTask>; applied: Record<string, unknown>; successors: Record<string, unknown> };
export type BoardTask = Record<string, unknown> & { id: string; title: string; body: string; state: string; class: string; revision: number };
/** A file of a task as the store records it. */
export type BoardFile = { bytes: number; id: string; kind: string; name: string };
/** A linked copy of a task as the store records it (B9). */
export type BoardLinkRecord = { path: string; id: string; kind: string; bytes: number; at: string };

const KINDS: Record<string, string> = { '.png': 'image/png', '.mp4': 'video/mp4', '.webm': 'video/webm' };

// The set's serialization of a document (sorted members, one space of indent, a newline), as the door writes one
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value === null || typeof value !== 'object' ? value : Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])]));
const documentText = (value: unknown) => `${JSON.stringify(sorted(value), null, 1)}\n`;

/** A step's store as the pin holds it, parsed: a fresh copy at each call. */
export const pinStore = (step: string, side: 'before' | 'after'): BoardStore => JSON.parse(readFileSync(join(TASK_BOARD_FIXTURES, step, side, 'tasks', 'state.json'), 'utf8')) as BoardStore;

export class TaskMachine {
  private constructor(
    /** The daemon, its enrollment, its proxy and sminos's side of RL10. */
    readonly machine: FleetMachine,
    /** The sminos home the board's store is under. */
    readonly home: string,
    private readonly knobs: string,
  ) {}

  /** A machine under `scratch`, its proxy in front of `hub`, the board's kind on; not started, not enrolled. */
  static async create(scratch: string, preload: string, hub: LocalHub, name: string): Promise<TaskMachine> {
    const machine = await FleetMachine.create(scratch, preload, hub, name);
    const home = machine.env.SMINOS_HOME!;
    const knobs = join(machine.profile, 'board');
    for (const dir of [join(home, 'tasks', 'files'), join(knobs, 'bin'), join(knobs, 'types', 'tasks')]) mkdirSync(dir, { recursive: true });
    // The launcher names the stand-in's knobs itself: the command runs with the login shell's environment, not the daemon's
    const launcher = join(knobs, 'bin', 'sminos');
    const knob = (variable: string, file: string) => `${variable}=${shellQuoted(join(knobs, file))}`;
    writeFileSync(
      launcher,
      `#!/bin/sh\n${knob('FAKE_SMINOS_BOARD_HEARD', 'heard.jsonl')} ${knob('FAKE_SMINOS_TARGETS', 'targets.json')} ${knob('FAKE_SMINOS_BOARD_SHIFT', 'shift')} ${knob('FAKE_SMINOS_BOARD_HOLD', 'hold')} ${knob('FAKE_SMINOS_BOARD_RECEIPTS', 'receipts.json')} exec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_SMINOS_BOARD)} "$@"\n`,
    );
    chmodSync(launcher, 0o755);
    copyFileSync(join(TASK_BOARD_SET, 'MANIFEST.json'), join(knobs, 'types', 'tasks', 'MANIFEST.json')); // the door's version: the pin's
    const env = machine.env;
    delete env.MAWS_FLEET_STORE;
    Object.assign(env, { MAWS_SMINOS_CLI: launcher, MAWS_STORE_TASKS: '1', MAWS_TASK_BOARD: '1', MAWS_TASK_BOARD_WAKE: '0' });
    const made = new TaskMachine(machine, home, knobs);
    made.shift(Date.now() - PIN_NOW);
    return made;
  }

  get ref(): string {
    return this.machine.ref;
  }

  get name(): string {
    return this.machine.name;
  }

  // --- the board's store, as a door's step or an agent's verb writes it --------------------------------------------

  /** The store replaced whole, as the door replaces it. */
  write(store: BoardStore): void {
    const temporary = join(this.home, 'tasks', '.state.json.next');
    writeFileSync(temporary, documentText(store), { mode: 0o600 });
    renameSync(temporary, join(this.home, 'tasks', 'state.json'));
  }

  /** The store as it stands. */
  store(): BoardStore {
    return JSON.parse(readFileSync(join(this.home, 'tasks', 'state.json'), 'utf8')) as BoardStore;
  }

  /** The store's file as it stands, byte for byte. */
  storeText(): string {
    return readFileSync(join(this.home, 'tasks', 'state.json'), 'utf8');
  }

  /** The files a step's side holds, put in the store's files where they are not. */
  pinFiles(step: string, side: 'before' | 'after'): void {
    const from = join(TASK_BOARD_FIXTURES, step, side, 'tasks', 'files');
    if (existsSync(from)) for (const name of readdirSync(from)) copyFileSync(join(from, name), join(this.home, 'tasks', 'files', name));
  }

  /** A file of the suite's own put in the store's files, as `sminos task stage` puts one; its record, as a task names it. */
  file(path: string, name: string): BoardFile {
    const bytes = readFileSync(path);
    const id = createHash('sha256').update(bytes).digest('hex');
    copyFileSync(path, join(this.home, 'tasks', 'files', `${id}${extname(path)}`));
    return { bytes: bytes.length, id, kind: KINDS[extname(path)]!, name };
  }

  /** B9 (J11): `bytes` put in the store's files as a linked copy, as sminos copies a linked file; its record, as a task's `links` names it. */
  linked(bytes: Buffer, path: string, kind: string, at: string): BoardLinkRecord {
    const id = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(join(this.home, 'tasks', 'files', `${id}.linked`), bytes, { mode: 0o600 });
    return { path, id, kind, bytes: bytes.length, at };
  }

  /**
   * H8 (T1): sminos's receipt that the notice of the outcome `key` reached `session` in `project`, its file replaced whole
   * as sminos replaces it, nothing of the board's store written; the stand-in's reader prints the delivery from then on.
   */
  receipt(project: string, session: string, key: string, at: string): void {
    const shift = Number(readFileSync(join(this.knobs, 'shift'), 'utf8')); // the reader moves every time it prints
    writeFileSync(join(this.knobs, 'receipts.json'), JSON.stringify({ [key]: { state: 'delivered', at: new Date(Date.parse(at) - shift).toISOString(), answer: 'sent' } }));
    const delivered = join(this.home, 'projects', project, 'delivered');
    mkdirSync(delivered, { recursive: true });
    writeFileSync(join(delivered, '.tmp-receipt'), `${JSON.stringify({ v: 1, notices: { writer: { '1': { outcome: 'sent', at } } } })}\n`, { mode: 0o600 });
    renameSync(join(delivered, '.tmp-receipt'), join(delivered, `${session}.notices.json`));
  }

  /** Every time the stand-in's readers print moved by `ms`. */
  shift(ms: number): void {
    writeFileSync(join(this.knobs, 'shift'), String(ms));
  }

  /** What the stand-in's reader prints for `args` over the store as it stands, with this machine's shift. */
  printed(...args: string[]): Record<string, unknown> {
    const ran = spawnSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', ...args, '--json'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', SMINOS_HOME: this.home, FAKE_SMINOS_TARGETS: join(this.knobs, 'targets.json'), FAKE_SMINOS_BOARD_SHIFT: join(this.knobs, 'shift') },
    });
    if (ran.status !== 0) throw new Error(`the stand-in's reader exited ${ran.status}: ${ran.stderr}`);
    return JSON.parse(ran.stdout) as Record<string, unknown>;
  }

  /** The task `id` as `sminos task list --all --json` prints it now. */
  printedTask(id: string): Record<string, unknown> {
    const task = (this.printed('list', '--all').tasks as Array<Record<string, unknown>>).find((t) => t.id === id);
    if (task === undefined) throw new Error(`the stand-in prints no task ${id}`);
    return task;
  }

  // --- the door ----------------------------------------------------------------------------------------------------

  /** A step of the pin staged for the door's next run, after any staged before it. */
  stage(step: string): void {
    stageStep(this.home, step);
  }

  /** The door's bindings of the pin's keys forgotten, so a step staged again binds afresh. */
  unbind(): void {
    rmSync(join(this.home, 'tasks.next', 'bindings.json'), { force: true });
  }

  /** The barrier armed: the door's next run that meets its step waits between writing the store and printing. */
  hold(): void {
    rmSync(join(this.knobs, 'hold.at'), { force: true });
    writeFileSync(join(this.knobs, 'hold'), '');
  }

  /** The key of the line waiting at the barrier, once one is. */
  at(): Promise<string> {
    return until(() => (existsSync(join(this.knobs, 'hold.at')) ? readFileSync(join(this.knobs, 'hold.at'), 'utf8') : null), 'a line at the door’s barrier');
  }

  release(): void {
    rmSync(join(this.knobs, 'hold'), { force: true });
  }

  // --- what the stand-in was handed ----------------------------------------------------------------------------------

  /** Every run of the stand-in's own verbs, in order: its arguments, and the door's standard input. */
  heard(): { argv: string[]; stdin: string }[] {
    return heardCalls(join(this.knobs, 'heard.jsonl'));
  }

  /** What each run of the door was handed, in order. */
  acts(): string[] {
    return this.heard()
      .filter((call) => call.argv.join(' ') === 'task act')
      .map((call) => call.stdin);
  }

  /** How many times the board was read whole (`sminos task list --all --json`): the kind's reads. */
  wholeReads(): number {
    return this.heard().filter((call) => call.argv.join(' ') === 'task list --all --json').length;
  }
}
