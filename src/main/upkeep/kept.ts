// What was asked of another machine's MAWS over SSH, as this Mac keeps it until the machine itself has said what became of it
// (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Update": written down before SSH opens).
//
// - One per machine and binding, in `machine-upkeep.json` (0600): under whom and which keys, which act, both builds, when, and the last
//   step it reached. Nothing of what was shown, and no name. One that can't be written isn't begun, and doesn't go on to the
//   step from which it can't be taken back.
// - A quit before that step ended it: this Mac still held what the machine needed, so nothing began there. After it, the
//   machine alone can say. The build asked for settles it whenever it answers; another one only once the installer there can
//   flip nothing any more.
// - A press after one whose end nobody told keeps that one written beside it until its own last piece goes: before that a
//   quit leaves nothing of the new one to tell, and the first is still open.
// - Of another person, or under other keys, nothing is shown and nothing settled. What never began there is put away then;
//   what may still be going on waits for its own binding.
// - A start and a restart are told by the start that a `mawsd` names, never by its build.
// - What was asked of a machine that was removed or enrolled again while this app was away goes too (../machines/departures.ts,
//   RW11 H3): only what was asked of it as it stands now is left.
import * as fs from 'node:fs';
import * as z from 'zod';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { UPDATE_LASTS_MS } from '@shared/daemon/confirmed';
import { sameCommit } from '@shared/machine/build';
import type { DepartureMark } from '@shared/machine/departures';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { BuildSchema, UPKEEP_ACTS, type Build, type Upkeep } from '@shared/machine/update';
import type { Bound } from '../keep/binding';
import { readMark, type DepartureStore } from '../machines/departures';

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
/** `before`: the one whose place this one takes once it lets go. */
type Rec = z.infer<typeof RecSchema> & { going: boolean; settled: { stands: 'done' | 'undone' | 'other' | 'lost'; build: Build | null } | null; before?: Rec };

export interface KeptUpkeepDeps {
  file: string;
  heard(machine: MachineRef): Heard | null;
  bound(machine: MachineRef): Bound;
  changed(): void;
  now(): number;
  log(line: string): void;
}
export interface OpenRecord {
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
  begin(machine: MachineRef, under: string, asked: Asked): OpenRecord;
  /** Puts away what is over: one nobody knows the end of yet stays until the machine says it. */
  dismiss(machine: MachineRef): void;
  /** What the machines say, or who is here, is another. */
  look(): void;
  readonly departures: DepartureStore;
  stop(): void;
}

const letGo = ({ step }: Pick<Rec, 'step'>): boolean => step === 'let-go' || step === 'in';

const keyOf = (machine: MachineRef, under: string): string => `${machine} ${under}`;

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
    // the one asked for names its commit, so one that can't is another; one that could and doesn't may be any
    if (heard.commit === null && !heard.older) return { stands: 'lost', build: null };
    const same = heard.commit !== null ? sameCommit(heard.commit, rec.from?.commit) : heard.version === null || rec.from?.version == null || heard.version === rec.from.version;
    return { stands: same ? 'undone' : 'other', build };
  }
  if (heard.start !== null && rec.start !== null) return heard.start !== rec.start ? { stands: 'done', build: null } : late ? { stands: 'undone', build: null } : null;
  if (heard.start === null && !heard.older && !late) return null; // it can say it, and is about to
  if (heard.since < Date.parse(rec.last)) return late ? { stands: 'lost', build: null } : null;
  return { stands: rec.act === 'start' ? 'done' : 'lost', build: null };
}

export function createKeptUpkeep(deps: KeptUpkeepDeps): KeptUpkeep {
  const { log, now } = deps;
  let recs = new Map<string, Rec>();
  let mark: DepartureMark | null = null; // RW11 H3: how far of the org's machines this was told, in the same file
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  try {
    const data = z.object({ version: z.literal(1), asked: z.array(z.unknown()), departures: z.unknown().optional() }).parse(JSON.parse(fs.readFileSync(deps.file, 'utf8')));
    mark = readMark(data.departures);
    for (const one of data.asked) {
      const read = RecSchema.safeParse(one);
      if (!read.success) continue;
      const key = keyOf(read.data.ref, read.data.under);
      if (letGo(read.data) || !recs.has(key)) recs.set(key, { ...read.data, going: false, settled: null }); // nothing began of one that didn't let go, so the one before it is what there is to tell
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${deps.file} could not be read (${(error as Error).message.split('\n')[0]}); what was asked of the machines before is not known`);
  }

  function write(): void {
    const open = [...recs.values()].flatMap((rec) => (rec.before !== undefined && !letGo(rec) ? [rec.before, rec] : [rec]));
    const asked = open.filter(({ settled }) => settled === null).map((rec) => RecSchema.strip().parse(rec));
    atomicWriteFileSync(deps.file, `${JSON.stringify({ version: 1, ...(mark !== null && { departures: mark }), asked })}\n`);
  }
  function keep(): void {
    try {
      write();
    } catch (error) {
      log(`${deps.file} could not be written: ${(error as Error).message}`); // it says more than is so, and the machine settles that again
    }
  }

  /** The key of what whoever is here now asked of it; null: nobody, or that can't be told. */
  function here(machine: MachineRef): string | null {
    const bound = deps.bound(machine);
    return bound.is === 'bound' ? keyOf(machine, bound.binding) : null;
  }
  function of(machine: MachineRef): Upkeep | undefined {
    const rec = recs.get(here(machine) ?? '');
    if (rec === undefined) return undefined;
    const { act, at, to, going, settled, step, went } = rec;
    if (settled !== null) return { act, at, to, stands: settled.stands, build: settled.build, quiet: null, until: null };
    if (!letGo(rec)) return { act, at, to, stands: going ? 'going' : 'closed', build: null, quiet: null, until: null };
    return { act, at, to, stands: going ? 'going' : step === 'in' ? 'in' : 'unknown', build: null, quiet: went, until: new Date(until(rec)).toISOString() };
  }

  let shown = '';
  function tell(): void {
    if (stopped) return;
    const all = JSON.stringify([...new Set([...recs.values()].map(({ ref }) => ref))].map((machine) => [machine, of(machine)]));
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
    for (const [key, rec] of [...recs]) {
      const bound = deps.bound(rec.ref);
      const its = bound.is === 'bound' && bound.binding === rec.under;
      const open = letGo(rec) && rec.settled === null;
      if (rec.going || bound.is === 'unread') continue;
      if (!its && !open) moved = recs.delete(key);
      else if (its && open) {
        const heard = deps.heard(rec.ref);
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

  const departures: DepartureStore = {
    name: 'what was asked of the machines over SSH',
    mark: () => mark,
    tell(gone, next) {
      const before = { recs, mark };
      recs = new Map([...recs].filter(([key, { ref }]) => !gone.has(ref) || key === here(ref)));
      mark = next;
      try {
        write();
      } catch (error) {
        ({ recs, mark } = before);
        throw error;
      }
      look();
    },
  };

  return {
    of,
    begin(machine, under, asked) {
      const key = keyOf(machine, under);
      const prior = recs.get(key);
      const at = new Date(now()).toISOString();
      const rec: Rec = { ref: machine, under, act: asked.act, at, from: asked.from, to: asked.to, start: asked.start, step: 'asked', last: at, went: null, going: true, settled: null, ...(prior !== undefined && prior.settled === null && letGo(prior) && { before: prior }) };
      const back = () => (prior === undefined ? recs.delete(key) : recs.set(key, prior));
      recs.set(key, rec);
      try {
        write();
      } catch (error) {
        back();
        throw error;
      }
      look();
      const holds = () => recs.get(key) === rec;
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
      const key = here(machine) ?? '';
      const rec = recs.get(key);
      if (rec === undefined || rec.going || (letGo(rec) && rec.settled === null)) return;
      recs.delete(key);
      keep();
      look();
    },
    look,
    departures,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
    },
  };
}
