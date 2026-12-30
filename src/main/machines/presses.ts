// The restarts this app asks of another machine (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-
// design.md, "The restart"): the question first, then the one act, and what became of it until the machine says it itself.
//
// - A question is main's: it keeps the word the machine gave for what was shown, and the person, the machine and its keys
//   it was asked under (../keep/binding.ts). The window names the question. By another binding nothing is sent, asked again
//   in the step in which a copy would go, after the person confirmed.
// - The act goes at once or not at all, and never by itself again. It is written down before a copy leaves, in
//   `machine-presses.json` (0600): which press, when, its operation, its binding and the mark of the machine's statement it
//   was made on. Nothing of what was shown. One that can't be written isn't sent.
// - One at a time of a part: while one is being confirmed, or for five minutes nobody has said what became of one, the
//   next is refused here. After that it may go, and the first is asked about all the same.
// - One whose answer was lost is asked about at the machine's next channel, also after a quit, and never sent again.
// - What the machine took ends with its own next statement of that part. Until then the window is told that it was asked,
//   and `@shared/machine/condition` says what that means.
// - A restart of chats waits there for its moment and may be given up, which no statement says. So the machine is asked now
//   and then whether one is still out: while its page is open and at a new channel, once a minute at most. The same tells
//   whether a mawsd that started anew forgot it: another start of the marks may be a clock that went back.
// - What is written of another person, or under other keys than the machine's now, goes unshown; while that can't be told
//   yet it waits. What was asked of a machine removed or enrolled again while this app was away goes too (./departures.ts,
//   RW11 H3): only what was asked of it as it stands now is left.
import * as fs from 'node:fs';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { isRestart, namedOf, NOT_YET, partOf, type Pressed, type RestartAnswer, type RestartPress, type StopsAnswer } from '@shared/machine/press';
import { UNDER_WAY_MS } from '@shared/machine/condition';
import type { DepartureMark } from '@shared/machine/departures';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { MACHINE_RESTART_ACT, MACHINE_RESTART_CAPABILITY, MACHINE_STOPS_CALL, RESTART_REFUSALS, StopsSchema, type RestartArgs, type StopsInput } from '@shared/machine/restart';
import type { MachineSays, PartSays } from '@shared/machine/says';
import type { Bound } from '../keep/binding';
import { readMark, type DepartureStore } from './departures';
import type { ActHandle, ActOutcome, LeavingOp } from './remote/acts';
import type { RemoteLink } from './remote/link';
import type { MachineWord } from './said';

export const MACHINE_PRESSES_FILE = 'machine-presses.json';
const STOPS_MS = 15_000;
/** After it took the end of the older terminals, a machine is looked at until it has none: its feed says nothing of them. */
const OLDER_LOOKS_MS = [0, 2_000, 5_000, 15_000, 60_000, 180_000] as const;
/** The codes of a failed act by which the machine did nothing: the part's refusals, and those that every act there gets. */
const NOTHING_DONE: readonly string[] = [...RESTART_REFUSALS, 'grade', 'read-only', 'state-too-old'];
const LOOK_MS = 60_000;
/** A part that stops again within this of its restart was restarted in vain. */
const LASTS_MS = 3_600_000;

export interface MachinePressesDeps {
  file: string;
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  bound(machine: MachineRef): Bound;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  onBound(listener: () => void): () => void;
  /** What the machine says of itself (./said.ts), and a look now at the terminals of an older service there. */
  word(machine: MachineRef): MachineWord | null;
  older(machine: MachineRef, chats: readonly string[]): Promise<void>;
  changed(): void;
  now(): number;
  log(line: string): void;
}
export interface MachinePresses {
  /** What is to be told of what was asked of the machine; undefined: nothing. */
  of(machine: MachineRef): Pressed[] | undefined;
  stops(machine: MachineRef, press: RestartPress, chats?: readonly string[]): Promise<StopsAnswer>;
  restart(machine: MachineRef, question: string): Promise<RestartAnswer>;
  /** The machine's page is open on a restart that waits there, or was given up. */
  waiting(machine: MachineRef): void;
  /** What the machines say of themselves is another. */
  heard(): void;
  readonly departures: DepartureStore;
  stop(): void;
}

type Mark = MachineSays['mark'];
type Question = { id: string; under: string; press: RestartPress; args: RestartArgs };
type Rec = {
  machine: MachineRef; under: string; press: RestartPress; at: number; op: Omit<LeavingOp, 'executor'>; mark: Mark | null;
  /** `worked`: the machine said that the part is well since; told to nobody, but for a part that stops again. */
  stands: Pressed['stands'] | 'worked';
  /** The machine said that it is at it. */
  begun: boolean;
  /** What was wrong with the part as it was asked for, of this run alone. */
  of?: PartSays['why'];
  /** Its act, or the question what became of it, is out. */
  asking: boolean;
  /** Why it was given up while it waited, `null` with no reason said; undefined: it wasn't. */
  gaveUp?: Pressed['why'] | null;
  /** When it was last asked whether it still waits, and the last start of the machine's marks that was asked about. */
  looked?: number;
  start?: string;
  /** The chats it was asked for, of this run alone. */
  chats?: readonly string[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOp = (op: unknown): op is Rec['op'] => isRecord(op) && typeof op.opId === 'string' && typeof op.opCreated === 'string' && Number.isFinite(Date.parse(op.opCreated)) && (op.ledger === null || typeof op.ledger === 'string');
const isMark = (mark: unknown): mark is Mark => isRecord(mark) && typeof mark.start === 'string' && typeof mark.at === 'number';
const keyOf = (machine: MachineRef, press: RestartPress): string => `${machine} ${partOf(press)}`; // one at a time of a part, as the machine has it
const codeOf = (error: unknown): string | null => (isRecord(error) && typeof error.code === 'string' ? error.code : null);

function readKept(file: string, log: (line: string) => void): { recs: Rec[]; mark: DepartureMark | null } {
  const recs: Rec[] = [];
  let mark: DepartureMark | null = null;
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.presses)) throw new Error('not a version 1 list');
    mark = readMark(data.departures);
    for (const one of data.presses as unknown[]) {
      if (!isRecord(one) || !MachineRefSchema.safeParse(one.ref).success || typeof one.under !== 'string' || typeof one.press !== 'string' || !isRestart(one.press) || typeof one.at !== 'string' || !Number.isFinite(Date.parse(one.at)) || !isOp(one.op)) continue;
      const machine = one.ref as MachineRef;
      recs.push({ machine, under: one.under, press: one.press, at: Date.parse(one.at), op: one.op, mark: isMark(one.mark) ? one.mark : null, stands: one.taken === true ? 'taken' : 'sent', begun: false, asking: false });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${file} could not be read (${(error as Error).message}); what was asked of the machines before is not known`);
  }
  return { recs, mark };
}

export function createMachinePresses(deps: MachinePressesDeps): MachinePresses {
  const { log } = deps;
  const was = readKept(deps.file, log);
  let mark = was.mark; // RW11 H3: how far of the org's machines this was told, in the same file
  let recs = was.recs; // a part's last one is what is told of it; those before it are here until it is known what became of them
  const questions = new Map<MachineRef, Question>();
  const confirming = new Set<string>(); // the parts for which a question is being confirmed
  const links = new Map<MachineRef, { link: RemoteLink; off(): void }>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** Those with a new channel, whose statement on it is still to come. */
  const fresh = new Set<MachineRef>();
  let asked = 0;
  let stopped = false;

  // ---- The file: what isn't over ----

  function write(): void {
    const presses = recs.filter(({ stands }) => stands === 'sent' || stands === 'taken').map(({ machine, under, press, at, op, mark, stands }) => ({ ref: machine, under, press, at: new Date(at).toISOString(), op, mark, taken: stands === 'taken' }));
    atomicWriteFileSync(deps.file, `${JSON.stringify({ version: 1, ...(mark !== null && { departures: mark }), presses })}\n`);
  }
  function keep(): void {
    try {
      write();
    } catch (error) {
      log(`${deps.file} could not be written: ${(error as Error).message}`); // it says more than is so: what it asks about is answered, and what is another's isn't shown
    }
  }
  function put(rec: Rec, stands: Rec['stands']): void {
    rec.stands = stands;
    keep();
  }
  function drop(rec: Rec): void {
    recs = recs.filter((one) => one !== rec);
    keep();
  }
  const lastOf = (key: string): Rec | undefined => recs.findLast((rec) => keyOf(rec.machine, rec.press) === key);
  const holds = (rec: Rec): boolean => !stopped && recs.includes(rec);
  /** What came before the part's last press is told no more once that one is told of itself. */
  function settle(rec: Rec): void {
    const key = keyOf(rec.machine, rec.press);
    const last = lastOf(key);
    if (last === undefined || last.stands === 'sent') return;
    const left = recs.filter((one) => one === last || one.stands === 'sent' || keyOf(one.machine, one.press) !== key);
    if (left.length === recs.length) return;
    recs = left;
    keep();
  }
  const boundNow = (machine: MachineRef, under: string): boolean => {
    const bound = deps.bound(machine);
    return bound.is === 'bound' && bound.binding === under;
  };

  let shown = '';
  function tell(): void {
    if (stopped) return;
    const now = JSON.stringify([...new Set(recs.map(({ machine }) => machine))].map((machine) => [machine, of(machine)]));
    if (now === shown) return;
    shown = now;
    deps.changed();
  }
  function of(machine: MachineRef): Pressed[] | undefined {
    const told = recs.filter((rec) => rec.machine === machine && rec === lastOf(keyOf(machine, rec.press)) && rec.stands !== 'worked' && boundNow(machine, rec.under));
    return told.length === 0 ? undefined : told.map(({ press, at, stands, gaveUp }) => ({ press, at: new Date(at).toISOString(), stands: stands as Pressed['stands'], ...(stands === 'undone' && gaveUp && { why: gaveUp }) }));
  }

  // ---- What came of it: the machine's own word ----

  function read(rec: Rec): void {
    const word = deps.word(rec.machine);
    if (word === null || !word.live || rec.stands === 'sent') return; // of one nobody answered for, the ledger speaks first
    if (rec.press === 'end-older-terminals') {
      if (word.older !== null && !word.older.is && word.older.asked >= rec.at) drop(rec);
      return;
    }
    if (rec.mark !== null && word.mark.start === rec.mark.start && word.mark.at <= rec.mark.at) return; // what it was made on
    const says = word.parts[partOf(rec.press)];
    const was = rec.stands;
    if (says?.is === 'ok') {
      if (was === 'taken') put(rec, 'worked');
      else if (was !== 'worked' && was !== 'lost') drop(rec); // of one that is lost it says nothing
    } else if (says?.is === 'restarting') rec.begun = true;
    else if (says?.is === 'down') {
      if (rec.of === 'stopped' && says.why === 'record' && was !== 'lost') return drop(rec); // it was started, and can't write now: another fault, for which nothing was asked yet
      if (was === 'worked' && deps.now() - rec.at > LASTS_MS) drop(rec);
      else if (was === 'worked' || (was === 'taken' && rec.begun)) put(rec, 'again');
    }
    if (rec.gaveUp && says?.why !== 'record') rec.gaveUp = null; // why that fault couldn't be mended
  }
  function heard(): void {
    if (stopped) return;
    for (const rec of recs) read(rec);
    tell();
    for (const { machine, press } of recs) if (press === 'restart-chats') void lookAt(machine, true);
    for (const machine of [...fresh]) if (deps.word(machine)?.live === true && fresh.delete(machine)) void lookAt(machine);
  }
  /** `anew`: only for a start of the machine's marks that nobody asked about yet, whenever it was asked last. */
  async function lookAt(machine: MachineRef, anew = false): Promise<void> {
    const rec = lastOf(keyOf(machine, 'restart-chats'));
    const word = deps.word(machine);
    const waits = () => rec !== undefined && holds(rec) && (rec.stands === 'taken' || (rec.stands === 'undone' && !!rec.gaveUp)) && deps.word(machine)?.parts.chats?.why === 'record';
    if (rec === undefined || !waits() || word?.live !== true) return;
    const { start } = word.mark;
    const other = rec.stands === 'taken' && rec.mark !== null && start !== rec.mark.start;
    if (anew && (!other || rec.start === start)) return;
    const link = deps.remote(machine);
    if (link === null || link.peerCapabilities()?.includes(MACHINE_RESTART_CAPABILITY) !== true || !boundNow(machine, rec.under)) return;
    if (!anew && rec.looked !== undefined && deps.now() - rec.looked < LOOK_MS) return;
    rec.looked = deps.now();
    rec.start = start;
    const input: StopsInput = { of: 'chats' };
    const answer = await link.call(MACHINE_STOPS_CALL, input, { oneChannel: true, timeoutMs: STOPS_MS }).catch(() => null);
    const stops = answer?.ok === true ? StopsSchema.safeParse(answer.output) : null;
    if (stops?.success !== true || !waits() || !boundNow(machine, rec.under)) return;
    const { can, asked: out } = stops.data;
    if (can === 'nothing') return; // its next statement says the end
    if (out === true) {
      if (other) {
        rec.mark = word.mark; // the same MAWS, whose clock went back
        keep();
      }
      return;
    }
    if (other) {
      put(rec, 'forgotten');
      return tell();
    }
    rec.gaveUp = NOT_YET.find((why) => why === can) ?? null;
    put(rec, 'undone');
    tell();
  }
  function look(): void {
    if (stopped) return;
    const left = recs.filter(({ machine, under }) => {
      const bound = deps.bound(machine);
      return bound.is === 'unread' || (bound.is === 'bound' && bound.binding === under);
    });
    const gone = left.length < recs.length;
    recs = left;
    if (gone) keep();
    for (const machine of links.keys()) askAll(machine);
    tell(); // what waited for its binding may be shown now
  }
  async function untilNoneOlder(rec: Rec): Promise<void> {
    for (const ms of OLDER_LOOKS_MS) {
      if (ms > 0) {
        await new Promise<void>((done) => {
          const timer = setTimeout(() => (timers.delete(timer), done()), ms);
          timer.unref?.();
          timers.add(timer);
        });
      }
      if (!holds(rec) || rec.stands !== 'taken') return;
      await deps.older(rec.machine, rec.chats ?? []);
      if (!holds(rec)) return;
      read(rec);
      tell();
    }
    if (!holds(rec) || rec.stands !== 'taken' || (deps.word(rec.machine)?.older?.asked ?? 0) >= rec.at) return;
    put(rec, 'lost'); // no answer since has said it
    tell();
  }

  // ---- What the ledger says of the act ----

  /** `told`: the person was told that it left, so its end is told too. One that wasn't leaves nothing but what was before it. */
  function end(rec: Rec, outcome: ActOutcome, told: boolean): RestartAnswer {
    rec.asking = false;
    if (!holds(rec)) return { is: 'sent' };
    const code = outcome.state === 'failed' ? codeOf(outcome.error) : null;
    const why = outcome.state === 'refused' ? outcome.reason : outcome.state === 'not-sent' ? 'offline' : code !== null && NOTHING_DONE.includes(code) ? code : null;
    if (why !== null && !told) drop(rec);
    else if (why !== null) put(rec, 'undone');
    else if (outcome.state === 'done') put(rec, 'taken');
    else if (outcome.state !== 'unknown' || outcome.reason !== 'closed') put(rec, 'lost'); // else its link ended, and the machine's next one is asked
    settle(rec);
    if (rec.stands === 'taken' && rec.press === 'end-older-terminals') void untilNoneOlder(rec);
    if (holds(rec)) read(rec);
    if (rec.stands === 'sent') askAll(rec.machine);
    tell();
    return why !== null ? { is: 'refused', why } : { is: outcome.state === 'done' ? 'taken' : 'sent' };
  }
  async function ask(rec: Rec, link: RemoteLink): Promise<void> {
    rec.asking = true;
    const under = await deps.boundAt(rec.machine);
    if (!holds(rec) || under !== rec.under) return void (rec.asking = false); // it is another's, which `look` puts away once that is known
    end(rec, await link.requery({ ...rec.op, executor: 'endpoint' }).outcome, true);
  }
  function askAll(machine: MachineRef): void {
    const link = links.get(machine)?.link;
    if (link === undefined || link.ended() !== null || link.peerCapabilities() === null) return;
    for (const rec of recs) if (rec.machine === machine && rec.stands === 'sent' && !rec.asking) void ask(rec, link);
  }

  const departures: DepartureStore = {
    name: 'what was asked of the machines',
    mark: () => mark,
    tell(gone, next) {
      const before = { recs, mark };
      recs = recs.filter(({ machine, under }) => !gone.has(machine) || boundNow(machine, under));
      mark = next;
      try {
        write();
      } catch (error) {
        ({ recs, mark } = before);
        throw error;
      }
      for (const [machine, { under }] of [...questions]) if (gone.has(machine) && !boundNow(machine, under)) questions.delete(machine);
      tell();
    },
  };

  function came(machine: MachineRef): void {
    fresh.add(machine);
    askAll(machine);
  }

  const offs = [
    deps.onRemote((machines) => {
      if (stopped) return;
      for (const [machine, { link, off }] of [...links]) {
        if (machines.includes(machine) && deps.remote(machine) === link) continue;
        off();
        links.delete(machine);
      }
      for (const machine of machines) {
        const link = deps.remote(machine);
        if (link === null || links.has(machine)) continue;
        links.set(machine, { link, off: link.onChannel((event) => event === 'current' && came(machine)) });
        came(machine);
      }
    }),
    deps.onBound(look),
  ];

  return {
    of,
    async stops(machine, press, chats) {
      questions.delete(machine);
      const link = deps.remote(machine);
      const peers = link?.peerCapabilities() ?? null;
      if (link === null || peers === null) return { answered: false, why: 'offline' };
      if (!peers.includes(MACHINE_RESTART_CAPABILITY)) return { answered: false, why: 'not-offered' };
      const under = await deps.boundAt(machine);
      if (under === null) return { answered: false, why: 'rebound' };
      const held = chats === undefined || chats.length === 0 ? {} : { chats: [...chats] };
      const input: StopsInput = { of: partOf(press), ...held };
      const answer = await link.call(MACHINE_STOPS_CALL, input, { oneChannel: true, timeoutMs: STOPS_MS }).catch(() => null);
      if (answer?.ok !== true) return { answered: false, why: answer?.error.code ?? 'offline' };
      const stops = StopsSchema.safeParse(answer.output);
      if (!stops.success) return { answered: false, why: 'unreadable' };
      if ((await deps.boundAt(machine)) !== under) return { answered: false, why: 'rebound' };
      const { can, start, quiet, stops: ends, goesOn, known } = stops.data;
      const question = can === 'yes' && start !== undefined ? String((asked += 1)) : null;
      if (question !== null) questions.set(machine, { id: question, under, press, args: { part: partOf(press), start: start!, ...held } });
      return { answered: true, question, can, ...(quiet && { quiet }), stops: ends.map(namedOf), goesOn: goesOn.map(namedOf), known };
    },
    async restart(machine, question) {
      const held = questions.get(machine);
      if (held?.id !== question) return { is: 'refused', why: 'changed' };
      const { under, press, args } = held;
      const key = keyOf(machine, press);
      const last = lastOf(key);
      if (confirming.has(key) || (last?.stands === 'sent' && deps.now() - last.at < UNDER_WAY_MS)) return { is: 'refused', why: 'busy' };
      if (!boundNow(machine, under)) return { is: 'refused', why: 'rebound' };
      const link = deps.remote(machine);
      if (link === null || link.peerCapabilities() === null) return { is: 'refused', why: 'offline' };
      confirming.add(key);
      let rec: Rec | null = null;
      let told = false;
      const handle: ActHandle = link.act({
        action: MACHINE_RESTART_ACT, args, executor: 'endpoint', stepUp: 'required', requires: MACHINE_RESTART_CAPABILITY, atOnce: true,
        open: () => boundNow(machine, under),
        leaving: async ({ opId, opCreated, ledger }) => {
          const next: Rec = { machine, under, press, at: deps.now(), op: { opId, opCreated, ledger }, mark: deps.word(machine)?.mark ?? null, stands: 'sent', begun: false, asking: true, of: deps.word(machine)?.parts[partOf(press)]?.why, ...(args.chats && { chats: args.chats }) };
          const were = recs;
          recs = [...recs, next];
          try {
            write();
          } catch (error) {
            recs = were;
            throw error;
          }
          confirming.delete(key); // its record keeps the next one away from here on
          rec = next;
          tell();
        },
        noted: ({ ledger }) => {
          if (rec === null) return;
          rec.op = { ...rec.op, ledger };
          keep(); // where it can't, another name of the ledger proves nothing by it
        },
      });
      const ended = handle.outcome.then((outcome): RestartAnswer => {
        if (rec === null) confirming.delete(key);
        const refused = outcome.state === 'refused' ? outcome.reason : null;
        if (refused !== 'step-up-cancelled' && questions.get(machine) === held) questions.delete(machine);
        if (rec !== null) {
          const answer = end(rec, outcome, told);
          return answer.is === 'refused' && answer.why === 'withdrawn' ? { is: 'refused', why: 'rebound' } : answer;
        }
        return { is: 'refused', why: refused === 'withdrawn' ? 'rebound' : (refused ?? 'offline') }; // no copy left
      });
      const lost = new Promise<RestartAnswer>((resolve) => {
        handle.onProgress((progress) => {
          if (rec === null || progress !== 'unknown') return;
          told = true;
          resolve({ is: 'sent' });
        });
      });
      return Promise.race([ended, lost]);
    },
    waiting: (machine) => void lookAt(machine),
    heard,
    departures,
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      for (const { off } of links.values()) off();
      offs.forEach((off) => off());
    },
  };
}
