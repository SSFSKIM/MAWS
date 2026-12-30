// The sheet questions of other machines this app has accounted for (the question sheet's C6.2, Z8: the owner's ruling of
// 2026-11-30, "Notify once per question"; docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md). Per
// machine, the questions whose item the notifier met, told or quiet, each keyed by its engine session and question id
// (`questionOf`), oldest first, kept across the app's restarts in `<userData>/attention/remote-questions.json`. A
// machine's record exists from its first contact, an empty set included, so a machine with no record is one this build
// has never heard a listed body from. The file is a few kilobytes, read once and written whole, as the browser's tabs file
// is (../browser/persist.ts): one that cannot be read starts the store empty, which is "nothing remembered".
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as z from 'zod';
import { questionOfItem } from '@shared/attention/sheet-item';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import type { MachineRef } from '@shared/machine/ref';
import { readMark, type DepartureStore, type Mark } from '../machines/departures';

/** The most questions kept per machine, the set's one bound (none leaves it for being absent); past it the oldest accounted go first. */
export const REMOTE_QUESTIONS_MAX = 1000;

export interface RemoteQuestions {
  /** Whether the machine has a record: this build has had a listed body from it, or accounted for one of its questions. */
  known(machine: MachineRef): boolean;
  has(machine: MachineRef, question: string): boolean;
  /** The machine's record made, empty, if it has none. */
  contact(machine: MachineRef): void;
  /** A question accounted for, appended after the ones held (one held already keeps its place), the oldest going past the cap. */
  add(machine: MachineRef, question: string): void;
  /** A machine that left the roster: its record dropped. */
  forget(machine: MachineRef): void;
  /** What changed since the last write, written. */
  commit(): void;
  /** RW11 H3: a machine removed, or enrolled again, has none. */
  readonly departures: DepartureStore;
}

/** A sheet item's question, the set's key: `<engine session>:<question id>`; null for any other item. */
export function questionOf(id: string): string | null {
  const question = questionOfItem(id);
  return question === null ? null : `${question.session}:${question.questionId}`;
}

/** The mark's place among the machines, no machine's ref: a build from before it reads the file as it was, and carries it. */
const MARK = '@mark';

const FileSchema = z.strictObject({ version: z.literal(1), machines: z.record(z.string(), z.array(z.string())) });

/** The store over `load` and `save` (false: not written, tried again at the next commit); `max` the cap per machine. In memory when given neither. */
export function createRemoteQuestions(io: { load?(): unknown; save?(value: unknown): boolean } = {}, max = REMOTE_QUESTIONS_MAX): RemoteQuestions {
  const read = FileSchema.safeParse(io.load?.() ?? { version: 1, machines: {} });
  const machines = new Map<string, string[]>(read.success ? Object.entries(read.data.machines) : []);
  let mark: Mark | null = readMark(machines.get(MARK)?.[0]);
  machines.delete(MARK);
  let dirty = false;
  const changed = () => void (dirty = true);
  return {
    known: (machine) => machines.has(machine),
    has: (machine, question) => machines.get(machine)?.includes(question) === true,
    contact(machine) {
      if (machines.has(machine)) return;
      machines.set(machine, []);
      changed();
    },
    add(machine, question) {
      const held = machines.get(machine) ?? [];
      if (held.includes(question)) return;
      machines.set(machine, [...held, question].slice(-max));
      changed();
    },
    forget(machine) {
      if (machines.delete(machine)) changed();
    },
    commit,
    departures: {
      name: 'the questions remembered',
      mark: () => mark,
      tell(told, next) {
        for (const machine of told.keys()) machines.delete(machine);
        mark = next;
        changed();
        commit();
      },
    },
  };
  function commit(): void {
    if (!dirty) return;
    dirty = io.save?.({ version: 1, machines: { ...Object.fromEntries(machines), ...(mark !== null && { [MARK]: [JSON.stringify(mark)] }) } }) === false;
  }
}

/** The store kept in `file`; a write that fails is logged and tried again at the next change. */
export function openRemoteQuestions(file: string): RemoteQuestions {
  return createRemoteQuestions({
    load() {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as unknown;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[attention] cannot read ${file}; nothing remembered of other machines' questions`, error);
        return undefined;
      }
    },
    save(value) {
      try {
        mkdirSync(dirname(file), { recursive: true });
        atomicWriteFileSync(file, JSON.stringify(value));
        return true;
      } catch (error) {
        console.error(`[attention] cannot write ${file}: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    },
  });
}
