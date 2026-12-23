// What the app's main process tells its windows of the store, and a window's keeping of it (docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 2, "Main to window"). Main holds the one client (src/main/store/); a window
// asks once for what main holds (`StoreHeld`), then is sent what changed (`StoreChange`), each under a number one above
// the last. A window that misses a number asks for the whole again.
//
// `WindowCopy` keeps it with the reading surface the host adapters take of a copy (./hosts/): `machines`, `records`,
// `presses`. H7's components read by identity, so a list is made anew exactly when something of it moved: a record that
// did not move is the same object after a change and after a whole read again, and a list of which nothing moved is the
// same list.
import type { PressFate, PressLine, StoreRead } from 'org-protocol';
import type { Pressed } from '@shared/store-host/host';
import type { CopiedPress } from './copy';
import type { KindStanding, MachineStanding } from './parts';

/**
 * How main stands with the hub. `off`: signed out, or the hub no longer takes this device. `connecting`: no answer yet.
 * `down`: the last try had no answer it could use, with why, and when the hub last answered (null: not since it began):
 * `unreachable`; `clock`, the hub refuses this Mac's requests as signed at another time than now; `refused`, the
 * organization sign-in has ended or the hub does not take the proof. `kinds`, where any: what other Macs last said over
 * their links that they send, so a window with nothing of another Mac's knows whether anything is missing.
 */
export type StoreConnection = { state: 'off' } | { state: 'connecting' } | { state: 'up' } | { state: 'down'; cause: 'unreachable' | 'clock' | 'refused'; since: string | null; kinds?: readonly string[] };

/** One kind of one machine, as a window reads it. `loading`: records its index names have not all been read yet. */
export type WindowKind = KindStanding & { loading: boolean; presses: CopiedPress[] };
/** `indexed`: the machine's index has been read, so `kinds` is its, not yet-unknown. */
export type WindowMachine = Omit<MachineStanding, 'kinds'> & { indexed: boolean; kinds: WindowKind[] };

/** An act of this device's that ended with something for the person no window has given them yet: refused, answered in
 * words this build does not read, or taken back with a note. Its press's key, what it was, and its answer; `fate` null
 * where the hub knows no such press. A window that showed it, or put the note back, says so (`org.store.told`). */
export type StoreUntold = { press: string; machine: string; name: string; kind: string; record: string; title: string; lines: PressLine[]; at: string; fate: Extract<PressFate, { state: 'answered' }> | null };

export type StoreHeld = { n: number; connection: StoreConnection; machines: WindowMachine[]; records: Array<{ machine: string; kind: string; records: StoreRead[] }>; untold: StoreUntold[] };
/** What moved: a member absent did not. `machines` is every machine, in order, so one it does not name is gone with its
 * records; `records` is by machine and kind what to put (added or replaced) and what to drop. */
export type StoreChange = { n: number; connection?: StoreConnection; machines?: WindowMachine[]; records?: Array<{ machine: string; kind: string; put: StoreRead[]; drop: string[] }>; untold?: StoreUntold[] };

/** What main answers a press. A `no` with its `press` is of an act main had kept already: the window that shows the refusal
 * says so (`org.store.told`), or it is told as one not applied, in case that window is gone. */
export type StorePressed = Pressed | { sent: 'no'; message: string; press?: string };

export type WindowPort = {
  read(): Promise<StoreHeld>;
  onChange(listener: (change: StoreChange) => void): () => void;
  log(line: string, error?: unknown): void;
};

/** The wait before a whole that could not be read is asked for again. */
export const WHOLE_RETRY_MS = 1_000;

const at = (machine: string, kind: string) => `${machine}\n${kind}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const NO_RECORDS: StoreRead[] = [];
const NO_PRESSES: CopiedPress[] = [];

export class WindowCopy {
  /** The number of what is held; null until the first whole. */
  #n: number | null = null;
  #connection: StoreConnection = { state: 'connecting' };
  #machines: WindowMachine[] = [];
  #records = new Map<string, StoreRead[]>();
  #presses = new Map<string, CopiedPress[]>();
  #untold: StoreUntold[] = [];
  /** Changes heard while the whole is being read. */
  #ahead: StoreChange[] = [];
  #reading = false;
  /** Raised at every stop: a whole asked for before it is not taken after it. */
  #life = 0;
  #listeners = new Set<() => void>();
  #off: (() => void) | null = null;
  #retry: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly port: WindowPort) {}

  machines = (): WindowMachine[] => this.#machines;
  records = (machine: string, kind: string): StoreRead[] => this.#records.get(at(machine, kind)) ?? NO_RECORDS;
  presses = (machine: string, kind: string): CopiedPress[] => this.#presses.get(at(machine, kind)) ?? NO_PRESSES;
  connection = (): StoreConnection => this.#connection;
  untold = (): StoreUntold[] => this.#untold;
  subscribe = (changed: () => void): (() => void) => {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  };

  start(): void {
    if (this.#off !== null) return;
    this.#off = this.port.onChange((change) => this.#heard(change));
    void this.#whole();
  }

  stop(): void {
    this.#off?.();
    this.#off = null;
    if (this.#retry !== null) clearTimeout(this.#retry);
    this.#retry = null;
    this.#ahead = [];
    this.#life++;
    this.#reading = false;
    // Begun again, it knows nothing before main has answered: the session may have ended since.
    this.#n = null;
    this.#connection = { state: 'connecting' };
    this.#machines = [];
    this.#records = new Map();
    this.#presses = new Map();
    this.#untold = [];
  }

  #heard(change: StoreChange): void {
    if (this.#reading || this.#n === null) return void this.#ahead.push(change);
    if (change.n <= this.#n) return;
    if (change.n > this.#n + 1) {
      this.#ahead.push(change);
      return void this.#whole();
    }
    this.#apply(change);
    this.#tell();
  }

  /** Reads what main holds, then lays over it what was heard past it; read once more where one was missed even so. */
  async #whole(): Promise<void> {
    if (this.#reading) return;
    this.#reading = true;
    const life = this.#life;
    let held: StoreHeld;
    try {
      held = await this.port.read();
    } catch (error) {
      if (life !== this.#life) return;
      this.#reading = false;
      this.port.log('reading what main holds of the store', error);
      this.#retry ??= setTimeout(() => {
        this.#retry = null;
        void this.#whole();
      }, WHOLE_RETRY_MS);
      return;
    }
    if (life !== this.#life) return;
    this.#reading = false;
    this.#n = held.n;
    this.#connection = same(held.connection, this.#connection) ? this.#connection : held.connection;
    this.#stand(held.machines);
    const named = new Set(held.records.map((r) => at(r.machine, r.kind)));
    for (const key of [...this.#records.keys()]) if (!named.has(key)) this.#records.delete(key);
    for (const { machine, kind, records } of held.records) this.#keep(at(machine, kind), records);
    if (!same(held.untold, this.#untold)) this.#untold = held.untold;
    const ahead = this.#ahead.sort((a, b) => a.n - b.n);
    this.#ahead = [];
    for (const change of ahead) {
      if (change.n <= this.#n) continue;
      if (change.n > this.#n + 1) {
        this.#ahead = ahead.filter((c) => c.n > this.#n!);
        void this.#whole();
        break;
      }
      this.#apply(change);
    }
    this.#tell();
  }

  #apply(change: StoreChange): void {
    this.#n = change.n;
    if (change.connection !== undefined) this.#connection = change.connection;
    if (change.machines !== undefined) {
      this.#stand(change.machines);
      const refs = new Set(change.machines.map((m) => m.ref));
      for (const key of [...this.#records.keys()]) if (!refs.has(key.slice(0, key.indexOf('\n')))) this.#records.delete(key);
    }
    for (const { machine, kind, put, drop } of change.records ?? []) {
      const key = at(machine, kind);
      const records = new Map((this.#records.get(key) ?? []).map((r) => [r.envelope.id, r]));
      for (const id of drop) records.delete(id);
      for (const read of put) records.set(read.envelope.id, read);
      this.#records.set(key, [...records.values()]);
    }
    if (change.untold !== undefined) this.#untold = change.untold;
  }

  /** The machines as sent, one that did not move kept as the object it was, and each kind's presses likewise. */
  #stand(machines: WindowMachine[]): void {
    const before = new Map(this.#machines.map((m) => [m.ref, m]));
    const next = machines.map((m) => {
      const held = before.get(m.ref);
      return held !== undefined && same(held, m) ? held : m;
    });
    if (next.length !== this.#machines.length || next.some((m, i) => m !== this.#machines[i])) this.#machines = next;
    const presses = new Map<string, CopiedPress[]>();
    for (const machine of next) {
      for (const kind of machine.kinds) {
        const held = this.#presses.get(at(machine.ref, kind.kind));
        presses.set(at(machine.ref, kind.kind), held !== undefined && same(held, kind.presses) ? held : kind.presses);
      }
    }
    this.#presses = presses;
  }

  /** `records` as the list under `key`, each that did not move the object it was, and the list itself where none did. */
  #keep(key: string, records: StoreRead[]): void {
    const before = this.#records.get(key) ?? [];
    const held = new Map(before.map((r) => [r.envelope.id, r]));
    const next = records.map((r) => {
      const had = held.get(r.envelope.id);
      return had !== undefined && had.digest === r.digest ? had : r;
    });
    if (next.length !== before.length || next.some((r, i) => r !== before[i])) this.#records.set(key, next);
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
