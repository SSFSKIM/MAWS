// What was asked of another machine's MAWS over SSH, as this Mac keeps it until the machine itself has said what became of it
// (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Update": written down before SSH opens).
//
// - One per machine, in `machine-upkeep.json` (0600): under whom and which keys, which act, both builds, when, and the last
//   step it reached. Nothing of what was shown, and no name. One that can't be written isn't begun, and doesn't go on to the
//   step from which it can't be taken back.
// - A quit before that step ended it: this Mac still held what the machine needed, so nothing began there. After it, the
//   machine alone can say. The build asked for settles it whenever it answers; another one only once the installer there can
//   flip nothing any more.
// - A start and a restart are told by the start that a `mawsd` names, never by its build.
import * as fs from 'node:fs';
import * as z from 'zod';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { UPDATE_LASTS_MS } from '@shared/daemon/confirmed';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { BuildSchema, UPKEEP_ACTS, type Build, type Upkeep } from '@shared/machine/update';
import type { Bound } from '../keep/binding';

export const UPKEEP_FILE = 'machine-upkeep.json';
/** Beyond the installer's ten minutes: the last piece's way there, its unpacking, and the service's start. */
export const UPDATE_MARGIN_MS = 120_000;
/** The same for a start and a restart: their script waits for the lock and for the service manager. */
export const SERVICE_LASTS_MS = 180_000;
/** Once the machine said that it is in, an older build that answers is a channel of before for no longer than this. */
const SETTLES_MS = 120_000;

/** What of the machine is heard now, over the link; null: nothing. `older`: it can't say its start. */
export interface Heard { since: number; commit: string | null; version: string | null; older: boolean; start: string | null }
export interface Asked { act: Upkeep['act']; from: Build | null; to: Build | null; start: string | null }
const STEPS = ['asked', 'checked', 'copying', 'let-go', 'in'] as const;
type Step = (typeof STEPS)[number];

const RecSchema = z.strictObject({
  ref: MachineRefSchema, under: z.string(), act: z.enum(UPKEEP_ACTS), at: z.iso.datetime(), from: BuildSchema.nullable(), to: BuildSchema.nullable(), start: z.string().nullable(),
  step: z.enum(STEPS), last: z.iso.datetime(), // when it reached that step
  went: z.iso.datetime().nullable(), // when it could begin there: a silence since then is this act's doing
});
type Rec = z.infer<typeof RecSchema> & { going: boolean; settled: { stands: 'done' | 'undone' | 'other' | 'lost'; build: Build | null } | null };

export interface KeptUpkeepDeps {
  file: string;
  heard(machine: MachineRef): Heard | null;
  bound(machine: MachineRef): Bound;
  changed(): void;
  now(): number;
  log(line: string): void;
}
export interface Record_ {
  /** Throws where it can't be written. */
  step(step: Exclude<Step, 'asked' | 'in'>): void;
  /** The run ended after it let go. */
  end(how: 'in' | 'unknown'): void;
  /** It was refused and changed nothing: what was open before it is again. */
  drop(): void;
}
export interface KeptUpkeep {
  of(machine: MachineRef): Upkeep | undefined;
  /** Throws where it can't be written. */
  begin(machine: MachineRef, under: string, asked: Asked): Record_;
  dismiss(machine: MachineRef): void;
  /** What the machines say, or who is here, is another. */
  look(): void;
  stop(): void;
}

const letGo = ({ step }: Pick<Rec, 'step'>): boolean => step === 'let-go' || step === 'in';
export const sameCommit = (a: string | null | undefined, b: string | null | undefined): boolean => typeof a === 'string' && typeof b === 'string' && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));

/** When an older build, or the same start, is an answer. */
function until({ act, step, last }: Rec): number {
  if (step === 'in') return Date.parse(last) + SETTLES_MS;
  return Date.parse(last) + (act === 'update' ? UPDATE_LASTS_MS + UPDATE_MARGIN_MS : SERVICE_LASTS_MS);
}

function settledBy(rec: Rec, heard: Heard, now: number): Rec['settled'] {
  const build = { version: heard.version, commit: heard.commit };
  const late = now >= until(rec);
  if (rec.act === 'update') {
    if (sameCommit(heard.commit, rec.to?.commit)) return { stands: 'done', build };
    if (!late) return null;
    return { stands: heard.commit === null || rec.from?.commit == null || sameCommit(heard.commit, rec.from.commit) ? 'undone' : 'other', build };
  }
  if (heard.start !== null && rec.start !== null) return heard.start !== rec.start ? { stands: 'done', build: null } : late ? { stands: 'undone', build: null } : null;
  if (heard.start === null && !heard.older && !late) return null; // it can say it, and is about to
  if (heard.since < Date.parse(rec.last)) return late ? { stands: 'lost', build: null } : null;
  return { stands: rec.act === 'start' ? 'done' : 'lost', build: null };
}

export function createKeptUpkeep(deps: KeptUpkeepDeps): KeptUpkeep {
  const { log, now } = deps;
  const recs = new Map<MachineRef, Rec>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  try {
    const data = z.object({ version: z.literal(1), asked: z.array(z.unknown()) }).parse(JSON.parse(fs.readFileSync(deps.file, 'utf8')));
    for (const one of data.asked) {
      const read = RecSchema.safeParse(one);
      if (read.success) recs.set(read.data.ref, { ...read.data, going: false, settled: null });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${deps.file} could not be read (${(error as Error).message.split('\n')[0]}); what was asked of the machines before is not known`);
  }

  function write(): void {
    const asked = [...recs.values()].filter(({ settled }) => settled === null).map(({ going: _going, settled: _settled, ...rec }) => rec);
    atomicWriteFileSync(deps.file, `${JSON.stringify({ version: 1, asked })}\n`);
  }
  function keep(): void {
    try {
      write();
    } catch (error) {
      log(`${deps.file} could not be written: ${(error as Error).message}`); // it says more than is so, and the machine settles that again
    }
  }

  function of(machine: MachineRef): Upkeep | undefined {
    const rec = recs.get(machine);
    if (rec === undefined) return undefined;
    const bound = deps.bound(machine);
    if (bound.is !== 'bound' || bound.binding !== rec.under) return undefined;
    const { act, at, to, going, settled, step, went } = rec;
    if (settled !== null) return { act, at, to, stands: settled.stands, build: settled.build, quiet: null, until: null };
    if (!letGo(rec)) return { act, at, to, stands: going ? 'going' : 'closed', build: null, quiet: null, until: null };
    return { act, at, to, stands: going ? 'going' : step === 'in' ? 'in' : 'unknown', build: null, quiet: went, until: new Date(until(rec)).toISOString() };
  }

  let shown = '';
  function tell(): void {
    if (stopped) return;
    const all = JSON.stringify([...recs.keys()].map((machine) => [machine, of(machine)]));
    if (all === shown) return;
    shown = all;
    deps.changed();
  }
  function look(): void {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    let moved = false;
    let next = Infinity;
    for (const [machine, rec] of [...recs]) {
      const bound = deps.bound(machine);
      if (!rec.going && (bound.is === 'none' || (bound.is === 'bound' && bound.binding !== rec.under))) moved = recs.delete(machine);
      else if (!rec.going && rec.settled === null && letGo(rec) && bound.is === 'bound') {
        const heard = deps.heard(machine);
        if (heard !== null && (rec.settled = settledBy(rec, heard, now())) !== null) moved = true;
        else if (until(rec) > now()) next = Math.min(next, until(rec));
      }
    }
    if (moved) keep();
    if (next !== Infinity) {
      timer = setTimeout(look, next - now());
      timer.unref?.();
    }
    tell();
  }

  return {
    of,
    begin(machine, under, asked) {
      const prior = recs.get(machine);
      const at = new Date(now()).toISOString();
      const rec: Rec = { ref: machine, under, act: asked.act, at, from: asked.from, to: asked.to, start: asked.start, step: 'asked', last: at, went: null, going: true, settled: null };
      const back = () => (prior === undefined ? recs.delete(machine) : recs.set(machine, prior));
      recs.set(machine, rec);
      try {
        write();
      } catch (error) {
        back();
        throw error;
      }
      look();
      const holds = () => recs.get(machine) === rec;
      return {
        step(step) {
          const was = { step: rec.step, last: rec.last, went: rec.went };
          const last = new Date(now()).toISOString();
          Object.assign(rec, { step, last, went: step === 'let-go' ? last : null });
          try {
            write();
          } catch (error) {
            Object.assign(rec, was);
            throw error;
          }
          tell();
        },
        end(how) {
          rec.going = false;
          if (how === 'in') Object.assign(rec, { step: 'in', last: new Date(now()).toISOString() });
          keep();
          if (holds()) look();
        },
        drop() {
          if (holds()) back();
          keep();
          look();
        },
      };
    },
    dismiss(machine) {
      if (recs.get(machine)?.going !== false) return;
      recs.delete(machine);
      keep();
      look();
    },
    look,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    },
  };
}
