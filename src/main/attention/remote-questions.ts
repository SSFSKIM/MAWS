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

/** The most questions kept per machine; past it the oldest go first. Open questions alone stay in a set, so it is a guard. */
export const REMOTE_QUESTIONS_MAX = 1000;

export interface RemoteQuestions {
  /** Whether the machine has a record: this build has had a listed body from it, or accounted for one of its questions. */
  known(machine: MachineRef): boolean;
  has(machine: MachineRef, question: string): boolean;
  /** The machine's record made, empty, if it has none. */
  contact(machine: MachineRef): void;
  /** Questions accounted for, appended after the ones held, the oldest going past the cap. */
  add(machine: MachineRef, question: string): void;
  /** Every question not in `open` leaves the machine's set. */
  retain(machine: MachineRef, open: ReadonlySet<string>): void;
  /** A machine that left the roster: its record dropped. */
  forget(machine: MachineRef): void;
  /** What changed since the last write, written. */
  commit(): void;
}

/** A sheet item's question, the set's key: `<engine session>:<question id>`; null for any other item. */
export function questionOf(id: string): string | null {
  const question = questionOfItem(id);
  return question === null ? null : `${question.session}:${question.questionId}`;
}

const FileSchema = z.strictObject({ version: z.literal(1), machines: z.record(z.string(), z.array(z.string())) });

/** The store over `load` and `save` (false: not written, tried again at the next commit); `max` the cap per machine. In memory when given neither. */
export function createRemoteQuestions(io: { load?(): unknown; save?(value: unknown): boolean } = {}, max = REMOTE_QUESTIONS_MAX): RemoteQuestions {
  const read = FileSchema.safeParse(io.load?.() ?? { version: 1, machines: {} });
  const machines = new Map<string, string[]>(read.success ? Object.entries(read.data.machines) : []);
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
    retain(machine, open) {
      const held = machines.get(machine);
      if (held === undefined) return;
      const kept = held.filter((question) => open.has(question));
      if (kept.length === held.length) return;
      machines.set(machine, kept);
      changed();
    },
    forget(machine) {
      if (machines.delete(machine)) changed();
    },
    commit() {
      if (!dirty) return;
      dirty = io.save?.({ version: 1, machines: Object.fromEntries(machines) }) === false;
    },
  };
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
