// Fleet View FV2's test support (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, "Test support"): the
// inputs of the reader of src/endpoint/fleet/, each a stand-in a suite edits. `FakeRecords` is the endpoint's records as
// `rl10.members` holds them, telling `onSeen` as Members does; `FakeSource` is mawsd's `FleetSource`, with a listing and
// each channel's `channel show` object a suite writes, every call counted, and a gate to hold `fresh()` where a test needs
// a moment inside it. Every id, host and text here is invented; hosts end in `.test`.
import type { FleetActRun, FleetDoorSet, FleetListing, FleetSource } from '@shared/fleet/source';
import type { SeenWhat } from '../../src/endpoint/rl10/members';
import type { Access } from '../../src/endpoint/sources';
import type { FleetRecords } from '../../src/endpoint/fleet/reader';

export const OWNER = 'a'.repeat(32);
export const OTHER = 'b'.repeat(32);
export const THIRD = 'c'.repeat(32);
export const HERE = 'mac-a.test';

export const sid = (n: number) => `5e550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const tid = (n: number) => `7d000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const cid = (n: number) => `c0ffee00-0000-8000-8000-${String(n).padStart(12, '0')}`;
export const app = (n: number) => `a99a0000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A row of `sminos list --org --json` for session `n` of this machine, as sminos prints one (fields beyond F3's among it). */
export function row(n: number, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    session: sid(n), alias: `seat-${n}`, short: sid(n).slice(0, 8), machine: HERE, local: true, project: 'work', project_id: 'p-1', project_kind: 'hub',
    kind: 'seat', opened: 'spawned', thread: tid(n), former: [], origin: { kind: 'terminal' }, by_machine: null, first_joined: '2026-12-04T10:00:00Z',
    seat: { created: '2026-12-04T10:00:00Z', brief: 'a brief' }, state: 'idle', state_age: 10, released: false, charge: `works on ${n}`, charge_age: 20,
    status: 'reading', summary: { doing: `summary of ${n}` }, summary_age: 30, channels: [], owners: [OWNER], cwd: '/scratch/work', engine: { kind: 'claude' },
    ...fields,
  };
}

/** What the endpoint holds of session `n` (a member frame, as `readMember` takes one). */
export type FakeMember = {
  session: string; alias: string; project: string; lane: 'A' | 'B'; state: string; title?: string; owners: string[]; access?: Access; channels?: string[]; launch?: string;
};
export const member = (n: number, fields: Partial<FakeMember> = {}): FakeMember => ({ session: sid(n), alias: `seat-${n}`, project: 'work', lane: 'A', state: 'idle', owners: ['@machine'], channels: [], ...fields });

/** The endpoint's records as the reader reads them (`rl10.members`), telling `onSeen` as Members does. */
export class FakeRecords implements FleetRecords {
  readonly members = new Map<string, FakeMember>();
  readonly apps = new Map<string, string>();
  readonly #seen = new Set<(what: SeenWhat) => void>();

  sessions(): string[] {
    return [...this.members.keys()];
  }
  get(session: string) {
    const m = this.members.get(session);
    return m === undefined ? null : { ...m, cwd: '/scratch', ownersProof: [], origin: { kind: 'terminal' } };
  }
  recordOf(session: string) {
    const m = this.members.get(session);
    return m === undefined ? null : { session, lane: m.lane, owners: m.owners, ...(m.access === undefined ? {} : { access: m.access }) };
  }
  appSessionId(session: string): string | null {
    return this.apps.get(session) ?? null;
  }
  onSeen(listener: (what: SeenWhat) => void): () => void {
    this.#seen.add(listener);
    return () => this.#seen.delete(listener);
  }
  tell(what: SeenWhat): void {
    for (const listener of this.#seen) listener(what);
  }
  /** A member frame taken (`frame`, or a first one). */
  put(m: FakeMember): void {
    this.members.set(m.session, m);
    this.tell('frame');
  }
  drop(session: string): void {
    this.members.delete(session);
    this.apps.delete(session);
    this.tell('gone');
  }
  join(session: string, appSessionId: string): void {
    this.apps.set(session, appSessionId);
    this.tell('joined');
  }
  /** sminos linked: a restatement opened and done. */
  link(): void {
    this.tell('opened');
    this.tell('done');
  }
}

/** A channel's `channel show <id> --json` as sminos prints one, naming `threads` as members, leads and requests. */
export function shown(id: string, name: string, threads: string[] = [], fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, name, lead: threads[0] ?? null,
    members: threads.map((thread, i) => ({ alias: `member-${i}`, session: `5e55${i}`, thread, machine: HERE })),
    requests: threads.map((thread, i) => ({ id: `${String(i).padStart(2, '0')}${'e'.repeat(30)}`, op: 'add', thread, session: `5e55${i}`, target: `member-${i}`, by: 'x', ts: '2026-12-04T10:00:00Z', state: 'applied', reason: null, machine: HERE, mine: true })),
    pool: [{ machine: HERE, live: threads.length, stopped: 0, by_hand: false }],
    ...(threads.length === 0 ? {} : { lead_event: { thread: threads[0], writer: `${HERE}/human`, seq: 1, ts: '2026-12-04T10:00:00Z' } }),
    pins: [],
    ...fields,
  };
}

/** mawsd's `FleetSource`, scripted: the listing, each channel's show, and the door's set, each run counted. */
export class FakeSource implements FleetSource {
  rows: unknown[] = [];
  /** `fresh()` answers this failure, where set. */
  failing: string | null = null;
  readonly shows = new Map<string, unknown>();
  /** Channels whose show fails. */
  readonly unshowable = new Set<string>();
  door: FleetDoorSet = { is: 'set', set: 1, acts: ['add', 'remove', 'pin', 'unpin', 'retire', 'create'], token: '1.84.0' };
  freshCalls = 0;
  channelCalls: string[] = [];
  doorCalls = 0;
  /** Where set, `fresh()` awaits it after taking its rows (a listing begun before a change, answered after it). */
  gate: Promise<void> | null = null;
  /** Where set, `channel()` awaits it before answering. */
  showGate: Promise<void> | null = null;
  /** Called at the start of each `fresh()`. */
  onFresh: (() => void) | null = null;
  readAt: () => string = () => new Date().toISOString();

  async fresh(): Promise<FleetListing> {
    this.freshCalls += 1;
    this.onFresh?.();
    const rows = structuredClone(this.rows);
    const failing = this.failing;
    const readAt = this.readAt();
    if (this.gate !== null) await this.gate;
    return failing === null ? { ok: true, readAt, rows } : { ok: false, why: failing };
  }
  async channel(id: string): Promise<{ ok: true; shown: unknown } | { ok: false }> {
    this.channelCalls.push(id);
    const answer = this.unshowable.has(id) || !this.shows.has(id) ? ({ ok: false } as const) : { ok: true as const, shown: structuredClone(this.shows.get(id)) };
    if (this.showGate !== null) await this.showGate;
    return answer;
  }
  async act(): Promise<FleetActRun> {
    return { started: false };
  }
  async doorSet(): Promise<FleetDoorSet> {
    this.doorCalls += 1;
    return this.door;
  }
}

/** A promise and the function that settles it. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}
