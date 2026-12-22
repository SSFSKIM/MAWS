// The reader's projection in main (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3, §4, §5; M1's "the
// projection" and "the target"): main's peers over stand-ins for what it reads (the listing `mawsd` answers, the mirror's
// records, the reader's held listings, main's remote lane B records, the org state's names). Rows of another machine,
// and a machine's name, are shapes one machine's sminos cannot print: written here by hand (`row`).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import type { OrgRows, RemoteRow } from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import type { SminosRow, WireListingRead } from '@shared/peers/model';
import type { SessionRecord } from '@shared/graph/session';
import { startPeers, type PeersDeps } from './index';
import { joinsOf, targetOf, withHistory, type RemoteRecord } from './projection';
import { RECORDED } from '@shared/peers/fixtures';
import { cutRow, PeersReadSchema } from '@shared/peers/model';

const LOCAL = 'local-machine-ref-0001' as MachineRef;
const STREAM_WAIT_MS = 125_000; // the listing read's own budget, as main gives it
const VM = 'vm-machine-ref-000002' as MachineRef;
const MAC2 = 'mac2-machine-ref-0003' as MachineRef;
const ids = (n: number) => `6d000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LEAD = ids(1);
const HELPER = ids(2);
const FAR = ids(3);
const SUB = ids(4);

function row(fields: Partial<SminosRow> & { session: string }): SminosRow {
  return { alias: fields.session.slice(-4), former: [], kind: 'seat', opened: 'spawned', thread: 't', origin: { kind: 'terminal' }, state: 'idle', machine: 'thismac', local: true, charge: 'work', seat: null, ...fields };
}
const by = (spawner: string | null, extra: Partial<SminosRow> = {}): Partial<SminosRow> => ({ origin: { kind: 'sminos-spawn', spawnerSession: spawner }, ...extra });
const listingRow = (machine: MachineRef, session: string, lane: 'A' | 'B' = 'A'): RemoteRow => ({ machine, session, lane, state: 'idle', title: 't', owners: [], project: null, orgKey: null, availability: lane === 'A' ? 'foreign_held' : null, revision: 1, issued: '2026-12-04T00:00:00.000Z', mine: true });
const record = (appId: string, engineSessionId: string | null, continuedFrom?: string[]) => ({ appId, engineSessionId, ...(continuedFrom ? { continuedFrom } : {}) }) as unknown as SessionRecord;

function client(id: string): ClientRef & { end(): void } {
  const listeners = new Set<() => void>();
  let gone = false;
  return {
    id: id as ClientRef['id'],
    onGone(listener) {
      if (gone) listener();
      else listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    end() {
      gone = true;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** main's peers over stand-ins the test moves. `list` asks as a window does, with the session watched first. */
function scene() {
  let live: SminosRow[] = [];
  let listingGate: Promise<void> | null = null;
  let seenGate: Promise<void> | null = null;
  let unreachable = false;
  let connected = true;
  let history: SminosRow[] = [];
  let listingAnswer: WireListingRead | null = null;
  let freshAnswer: WireListingRead | null = null;
  let sendAnswer: unknown = { outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' };
  let seenAnswer = false;
  const records: SessionRecord[] = [];
  const recordListeners = new Set<(id: string, r: SessionRecord | null) => void>();
  let held: RemoteRow[] = [];
  let member: string | null = 'member-a';
  const rowsListeners = new Set<() => void>();
  const remote: RemoteRecord[] = [];
  const remoteListeners = new Set<() => void>();
  const sessionListeners = new Set<() => void>();
  const listingListeners = new Set<() => void>();
  const streamingListeners = new Set<() => void>();
  const emitted: { revision: number; reader: boolean }[] = [];
  const calls: { name: string; input: unknown }[] = [];
  const handlers = new Map<string, (input: never, context: never) => unknown>();
  const head = { state: { machines: [{ name: 'vm-b', ref: VM }, { name: 'mac-c', ref: MAC2 }], machineNames: [{ name: 'vm-b', ref: VM }, { name: 'mac-c', ref: MAC2 }], revoked: [], retired: [] } };
  const certificates = { certs: [], retirements: [] };
  const deps: PeersDeps = {
    local: LOCAL,
    invoke: (async (name: string, input: unknown) => {
      calls.push({ name, input });
      if (unreachable) return { ok: false, error: { code: 'unavailable', message: 'mawsd at /Users/someone/.maws/mawsd.sock is gone' } };
      if (name === 'peers.listing' && listingGate !== null) await listingGate;
      if (name === 'peers.listing') return { ok: true, value: listingAnswer ?? { ok: true, readAt: 'now', sminos: '1.83.0', rows: live } };
      if (name === 'peers.fresh') return { ok: true, value: freshAnswer ?? { ok: true, readAt: 'now', sminos: '1.83.0', rows: live } };
      if (name === 'peers.history') return { ok: true, value: { ok: true, readAt: 'now', sminos: '1.83.0', rows: history } };
      if (name === 'peers.send') return sendAnswer === 'gone' ? { ok: false, error: { code: 'timeout', message: 'no answer' } } : { ok: true, value: sendAnswer };
      if (name === 'peers.seen' && seenGate !== null) await seenGate;
      if (name === 'peers.seen') return { ok: true, value: { seen: seenAnswer } };
      return { ok: true, value: undefined };
    }) as PeersDeps['invoke'],
    onListingChanged: (l) => (listingListeners.add(l), () => void listingListeners.delete(l)),
    onStreaming: (l) => (streamingListeners.add(l), () => void streamingListeners.delete(l)),
    streaming: () => connected,
    streamWaitMs: STREAM_WAIT_MS,
    view: {
      records: () => records,
      on: ((event: string, l: (id: string, r: SessionRecord | null) => void) => {
        if (event === 'record') recordListeners.add(l);
        return () => void recordListeners.delete(l);
      }) as PeersDeps['view']['on'],
    },
    rows: { rows: (): OrgRows => ({ machines: [VM, MAC2], rows: member === null ? [] : held, complete: true, pending: [], members: [], member }), onRows: (l) => (rowsListeners.add(l), () => void rowsListeners.delete(l)) },
    session: { current: () => (member === null ? null : ({ view: { head: () => head, certificates: () => certificates } } as never)), onChanged: (l) => (sessionListeners.add(l), () => void sessionListeners.delete(l)) },
    remote: { records: () => remote, onRecords: (l) => (remoteListeners.add(l), () => void remoteListeners.delete(l)) },
    emit: (payload) => void emitted.push(payload),
    register: ((name: string, handler: (input: never, context: never) => unknown) => void handlers.set(name, handler)) as PeersDeps['register'],
    log: () => {},
  };
  const peers = startPeers(deps);
  const reader = client('reader');
  const each = (set: Set<() => void>) => () => [...set].forEach((l) => l());
  return {
    peers,
    calls,
    emitted,
    handlers,
    setLive: (rows: SminosRow[]) => void (live = rows),
    setHistory: (rows: SminosRow[]) => void (history = rows),
    setListing: (answer: WireListingRead) => void (listingAnswer = answer),
    setFresh: (answer: WireListingRead) => void (freshAnswer = answer),
    setSend: (answer: unknown) => void (sendAnswer = answer),
    setSeen: (seen: boolean) => void (seenAnswer = seen),
    /** A window's wake; `session`: the engine session it drew the peer with, by default its record's now. */
    wake: (machine: MachineRef, bare: string, text = 'are you there?', session = records.find((r) => r.appId === bare)?.engineSessionId ?? ids(99)) =>
      handlers.get('peers.wake')!({ appSessionId: bare, session, text } as never, { client: reader, target: machine } as never) as Promise<{ outcome: string; words: string; id: string | null }>,
    receipt: (machine: MachineRef, bare: string, id: string) => handlers.get('peers.receipt')!({ appSessionId: bare, id } as never, { client: reader, target: machine } as never) as Promise<{ seen: boolean }>,
    standing: (machine: MachineRef, bare: string) => handlers.get('peers.standing')!({ appSessionId: bare } as never, { client: reader, target: machine } as never) as Promise<{ standing: string }>,
    addRecord(r: SessionRecord) {
      records.push(r);
      for (const l of [...recordListeners]) l(r.appId, r);
    },
    /** The record of `r.appId` as it is now, in its place. */
    moveRecord(r: SessionRecord) {
      records[records.findIndex((had) => had.appId === r.appId)] = r;
      for (const l of [...recordListeners]) l(r.appId, r);
    },
    setHeld(rows: RemoteRow[]) {
      held = rows;
      each(rowsListeners)();
    },
    signIn(id: string | null) {
      member = id;
      each(sessionListeners)();
      each(rowsListeners)();
    },
    addRemote(r: RemoteRecord) {
      remote.push(r);
      each(remoteListeners)();
    },
    dropRemote() {
      remote.length = 0;
      each(remoteListeners)();
    },
    listingChanged: each(listingListeners),
    /** `mawsd` streams again. */
    streaming() {
      connected = true;
      each(streamingListeners)();
    },
    /** main's link to `mawsd` is down: what main sends waits for the next. */
    disconnect: () => void (connected = false),
    /** Holds the next listings until the returned release. */
    gateListing() {
      let open!: () => void;
      listingGate = new Promise<void>((resolve) => (open = resolve));
      return () => {
        listingGate = null;
        open();
      };
    },
    /** Holds the next receipts' answers until the returned release. */
    gateSeen() {
      let open!: () => void;
      seenGate = new Promise<void>((resolve) => (open = resolve));
      return () => {
        seenGate = null;
        open();
      };
    },
    unreachable: () => void (unreachable = true),
    watch: (machine: MachineRef, bare: string, on = true) => handlers.get('peers.watch')!({ on, appSessionId: bare } as never, { client: reader, target: machine } as never),
    list(machine: MachineRef, bare: string) {
      handlers.get('peers.watch')!({ on: true, appSessionId: bare } as never, { client: reader, target: machine } as never);
      return peers.list(machine, bare);
    },
  };
}

const aliasesOf = (read: Awaited<ReturnType<ReturnType<typeof scene>['list']>>) => (read.ok ? read.spawned.map((peer) => peer.alias) : null);

describe('the projection', () => {
  it('shows this Mac’s spawned seats through the mirror, with their targets, and its spawner', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead', origin: { kind: 'human' } }), row({ session: HELPER, alias: 'helper', ...by(LEAD) }), row({ session: SUB, alias: 'sub', ...by(HELPER) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', HELPER));
    s.addRecord(record('app-sub', SUB));
    const read = await s.list(LOCAL, 'app-lead');
    expect(read).toMatchObject({ ok: true, spawner: null, spawned: [{ alias: 'helper', target: `${LOCAL}/app-helper`, machine: LOCAL, local: true, sameMachine: true, spawned: 1, thread: true, state: 'idle' }] });
    expect(await s.list(LOCAL, 'app-helper')).toMatchObject({ ok: true, spawner: { kind: 'peer', peer: { alias: 'lead', target: `${LOCAL}/app-lead` } } });
  });

  it('drops a row of this Mac the mirror holds no record of, from the list and from every count', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(LEAD) }), row({ session: SUB, alias: 'sub', ...by(HELPER) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', HELPER));
    expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'helper', spawned: 0 }] });
  });

  it('joins a record by its continued ids, and finds a session only by MAWS’s own id for it', async () => {
    const s = scene();
    const before = ids(9);
    s.setLive([row({ session: before, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(before) })]);
    s.addRecord(record('app-lead', LEAD, [before]));
    s.addRecord(record('app-helper', HELPER));
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual(['helper']);
    expect(await s.list(LOCAL, LEAD)).toMatchObject({ ok: true, spawner: null, spawned: [] }); // an engine id is not an appSessionId
  });

  it('shows another machine’s row only through a listing held for this reader: member A sees it, member B has no row and no count', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: FAR, alias: 'far', machine: 'vm-b', local: false, ...by(LEAD, { by_machine: 'thismac' }) }), row({ session: SUB, alias: 'sub', machine: 'vm-b', local: false, ...by(FAR) })]);
    s.addRecord(record('app-lead', LEAD));
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual([]); // no listing held
    s.setHeld([listingRow(VM, FAR), listingRow(VM, SUB)]);
    expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'far', target: `${VM}/${FAR}`, machine: VM, sameMachine: false, local: false, spawned: 1 }] });
    s.signIn('member-b');
    s.setHeld([listingRow(VM, FAR)]); // B holds `far` and not `sub`
    expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'far', spawned: 0 }] });
    s.setHeld([]);
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual([]);
  });

  it('drops a row whose machine name maps to no ref, and one that maps to more than one', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: FAR, alias: 'far', machine: 'unknown-name', local: false, ...by(LEAD, { by_machine: 'thismac' }) })]);
    s.addRecord(record('app-lead', LEAD));
    s.setHeld([listingRow(VM, FAR)]);
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual([]);
  });

  it('answers the same withheld for a published null, a spawner the reader may not see, and a spawner with no row on its machine', async () => {
    const s = scene();
    const hidden = ids(7);
    s.setLive([
      row({ session: ids(5), alias: 'nulled', ...by(null) }),
      row({ session: hidden, alias: 'private-spawner', machine: 'vm-b', local: false }),
      row({ session: ids(6), alias: 'unseen', ...by(hidden, { by_machine: 'vm-b' }) }),
      row({ session: ids(8), alias: 'dangling', ...by(ids(99)) }),
    ]);
    for (const n of [5, 6, 8]) s.addRecord(record(`app-${n}`, ids(n)));
    for (const n of [5, 6, 8]) expect(await s.list(LOCAL, `app-${n}`), String(n)).toEqual({ ok: true, revision: expect.any(Number), readAt: 'now', spawner: { kind: 'withheld' }, spawned: [] });
  });

  it('reads withheld for a recorded row whose spawner a real sminos made private after the spawn, and names it nowhere', async () => {
    const s = scene();
    const rows = RECORDED.private.map(cutRow).filter((r): r is SminosRow => r !== null);
    const hidden = rows.find((r) => r.alias === 'hidden')!;
    const orphan = rows.find((r) => r.alias === 'orphan')!;
    expect(orphan.origin).toEqual({ kind: 'sminos-spawn', spawnerSession: null });
    s.setLive(rows);
    s.addRecord(record('app-hidden', hidden.session));
    s.addRecord(record('app-orphan', orphan.session));
    const read = await s.list(LOCAL, 'app-orphan');
    expect(read).toMatchObject({ ok: true, spawner: { kind: 'withheld' }, spawned: [] });
    expect(JSON.stringify(read)).not.toContain('hidden');
    expect(aliasesOf(await s.list(LOCAL, 'app-hidden'))).toEqual([]);
  });

  it('shows another machine’s session MAWS runs there, found by its appSessionId through main’s remote record, with its spawned seats', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'mac-lead', machine: 'mac-c', local: false, kind: 'interactive' }), row({ session: FAR, alias: 'seat', machine: 'mac-c', local: false, ...by(LEAD) })]);
    s.setHeld([listingRow(MAC2, 'remote-app', 'B'), listingRow(MAC2, FAR)]);
    expect(aliasesOf(await s.list(MAC2, 'remote-app'))).toEqual([]); // no remote record: no binding to its engine id
    s.addRemote({ machine: MAC2, appSessionId: 'remote-app', engineSessionId: LEAD, continuedFrom: [] });
    expect(await s.list(MAC2, 'remote-app')).toMatchObject({ ok: true, spawned: [{ alias: 'seat', target: `${MAC2}/${FAR}`, sameMachine: true }] });
    expect(await s.list(MAC2, FAR)).toMatchObject({ ok: true, spawner: { kind: 'peer', peer: { alias: 'mac-lead', target: `${MAC2}/remote-app` } } });
    s.dropRemote(); // its last tab closed: the record goes, and the row with it
    expect(await s.list(MAC2, FAR)).toMatchObject({ ok: true, spawner: { kind: 'withheld' } });
  });

  it('shows another machine’s continued session MAWS runs there only once sminos lists its current id, never through the id it continued', async () => {
    const s = scene();
    const now = ids(10);
    s.setLive([row({ session: LEAD, alias: 'mac-lead', machine: 'mac-c', local: false, kind: 'interactive' }), row({ session: FAR, alias: 'seat', machine: 'mac-c', local: false, ...by(LEAD) })]);
    s.setHeld([listingRow(MAC2, 'remote-app', 'B'), listingRow(MAC2, FAR)]);
    s.addRemote({ machine: MAC2, appSessionId: 'remote-app', engineSessionId: now, continuedFrom: [LEAD] });
    // sminos still lists the id before the continuation: that row has no listing of its own, and shows nothing
    expect(await s.list(MAC2, 'remote-app')).toEqual({ ok: true, revision: expect.any(Number), readAt: 'now', spawner: null, spawned: [] });
    s.setLive([row({ session: now, alias: 'mac-lead', machine: 'mac-c', local: false, kind: 'interactive', former: [LEAD] }), row({ session: FAR, alias: 'seat', machine: 'mac-c', local: false, ...by(LEAD) })]);
    expect(aliasesOf(await s.list(MAC2, 'remote-app'))).toEqual(['seat']); // the current row's own `former` keeps what it spawned
  });

  it('puts the ended after the rest, newest first', async () => {
    const s = scene();
    const kid = (n: number, state: string, at: string) => row({ session: ids(n), alias: `k${n}`, state, first_joined: at, ...by(LEAD) });
    s.setLive([row({ session: LEAD, alias: 'lead' }), kid(11, 'retired', '2026-12-04T10:00:01.000Z'), kid(12, 'busy', '2026-12-04T10:00:02.000Z'), kid(13, 'retired', '2026-12-04T10:00:03.000Z'), kid(14, 'idle', '2026-12-04T10:00:04.000Z')]);
    for (const n of [1, 11, 12, 13, 14]) s.addRecord(record(`app-${n}`, ids(n)));
    const read = await s.list(LOCAL, 'app-1');
    expect(read.ok && read.spawned.map((p) => [p.alias, p.state])).toEqual([['k12', 'working'], ['k14', 'idle'], ['k13', 'ended'], ['k11', 'ended']]);
  });

  it('keeps a released row, which reads stopped, among the started as stopped and never under ended', async () => {
    const s = scene();
    const kid = (n: number, extra: Partial<SminosRow>) => row({ session: ids(n), alias: `k${n}`, first_joined: `2026-12-04T10:00:0${n - 30}.000Z`, ...by(LEAD), ...extra });
    s.setLive([row({ session: LEAD, alias: 'lead' }), kid(31, { state: 'stopped', released: true }), kid(32, { state: 'retired' }), kid(33, { state: 'idle' })]);
    for (const n of [1, 31, 32, 33]) s.addRecord(record(`app-${n}`, ids(n)));
    const read = await s.list(LOCAL, 'app-1');
    expect(read.ok && read.spawned.map((p) => [p.alias, p.state, p.released])).toEqual([['k31', 'stopped', true], ['k33', 'idle', false], ['k32', 'ended', false]]);
  });

  it('reads the history only for a local spawner in no live row, and takes only this machine’s rows from it', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', HELPER));
    await s.list(LOCAL, 'app-helper');
    await s.list(LOCAL, 'app-lead');
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(0);
    const ended = ids(20);
    s.setLive([row({ session: HELPER, alias: 'helper', ...by(ended) })]);
    s.setHistory([row({ session: ended, alias: 'person', state: 'gone', kind: 'interactive' }), row({ session: ids(21), alias: 'far', machine: 'vm-b', local: false })]);
    s.addRecord(record('app-ended', ended));
    expect(await s.list(LOCAL, 'app-helper')).toMatchObject({ ok: true, spawner: { kind: 'peer', peer: { alias: 'person', state: 'ended' } } });
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(1);
  });

  it('reads the history for a seat of another machine whose spawner, named on this Mac by `by_machine`, has ended here', async () => {
    const s = scene();
    const ended = ids(20);
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: FAR, alias: 'far', machine: 'vm-b', local: false, ...by(ended, { by_machine: 'ThisMac' }) }), row({ session: SUB, alias: 'sub', machine: 'vm-b', local: false, ...by(HELPER, { by_machine: 'mac-c' }) })]);
    s.setHistory([row({ session: ended, alias: 'person', state: 'gone', kind: 'interactive' })]);
    s.addRecord(record('app-ended', ended));
    s.setHeld([listingRow(VM, FAR), listingRow(VM, SUB)]);
    expect(await s.list(VM, SUB)).toMatchObject({ ok: true, spawner: { kind: 'withheld' } }); // its spawner is another machine's: no history
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(0);
    expect(await s.list(VM, FAR)).toMatchObject({ ok: true, spawner: { kind: 'peer', peer: { alias: 'person', state: 'ended', target: `${LOCAL}/app-ended` } } });
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(1);
  });

  it('takes no spawn from the history’s own rows, whose publication may have changed since: an ended row’s spawner reads withheld', async () => {
    const s = scene();
    const child = ids(22);
    s.setLive([row({ session: LEAD, alias: 'lead' })]);
    s.setHistory([row({ session: child, alias: 'child', state: 'gone', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-child', child));
    const read = await s.list(LOCAL, 'app-child');
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(1);
    expect(read).toMatchObject({ ok: true, spawner: { kind: 'withheld' }, spawned: [] });
    expect(JSON.stringify(read)).not.toContain('lead');
  });

  // The closing review's sweep#5: a history row is set beside the live rows of this machine only, so another machine's
  // live row of the same id leaves the collision in sight of the derivation, which withholds an edge over it.
  it('keeps this machine’s ended row from the history beside another machine’s live row of the same id', () => {
    const far = row({ session: SUB, alias: 'far', machine: 'vm-b', local: false });
    const ended = row({ session: SUB, alias: 'person', state: 'retired', kind: 'interactive' });
    expect(withHistory([far], [ended]).map((r) => [r.machine, r.session])).toEqual([['vm-b', SUB], ['thismac', SUB]]);
    expect(withHistory([row({ session: SUB, alias: 'here' })], [ended]).map((r) => r.alias)).toEqual(['here']); // this machine's live row stays
  });

  it('answers the listing’s failure in its words', async () => {
    const s = scene();
    s.setListing({ ok: false, why: 'too-old', detail: 'Peers needs sminos 1.83.0 or newer.' });
    s.addRecord(record('app-lead', LEAD));
    expect(await s.list(LOCAL, 'app-lead')).toEqual({ ok: false, revision: expect.any(Number), why: 'too-old', detail: 'Peers needs sminos 1.83.0 or newer.' });
  });

  it('answers a fixed reason, never the route’s own words, when `mawsd` does not answer', async () => {
    const s = scene();
    s.addRecord(record('app-lead', LEAD));
    s.unreachable();
    const read = await s.list(LOCAL, 'app-lead');
    expect(read).toEqual({ ok: false, revision: expect.any(Number), why: 'failed', detail: 'MAWS could not reach the listing.' });
    expect(JSON.stringify(read)).not.toContain('/Users');
  });
});

describe('the target', () => {
  const joins = (held: RemoteRow[]) => joinsOf({ local: LOCAL, records: [], held, remote: [], refOf: (name) => (name === 'vm-b' ? VM : name === 'mac-c' ? MAC2 : null) });

  it('opens each of two machines’ sessions of one id on its own machine', () => {
    const made = joins([listingRow(VM, FAR), listingRow(MAC2, FAR)]);
    expect(targetOf(made, row({ session: FAR, machine: 'vm-b', local: false }))).toEqual({ target: `${VM}/${FAR}`, machine: VM });
    expect(targetOf(made, row({ session: FAR, machine: 'mac-c', local: false }))).toEqual({ target: `${MAC2}/${FAR}`, machine: MAC2 });
  });

  it('has no row with the intended machine’s listing absent, whatever another machine holds', () => {
    expect(targetOf(joins([listingRow(MAC2, FAR)]), row({ session: FAR, machine: 'vm-b', local: false }))).toBeNull();
  });

  it('keeps the intended machine’s target with its listing held, the machine offline (the held listing is all it reads)', () => {
    expect(targetOf(joins([listingRow(VM, FAR)]), row({ session: FAR, machine: 'vm-b', local: false }))).toEqual({ target: `${VM}/${FAR}`, machine: VM });
  });
});

describe('the revision', () => {
  it('stamps an answer worked out before a member change below the raise, which says the reader may have shrunk', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' })]);
    s.addRecord(record('app-lead', LEAD));
    const pending = s.list(LOCAL, 'app-lead'); // its revision taken as the ask began
    s.signIn('member-b');
    const answer = await pending;
    expect(answer.revision).toBeLessThan(s.peers.revision());
    expect(s.emitted.at(-1)).toEqual({ revision: s.peers.revision(), reader: true });
  });

  it('raises with `reader` when a share is withdrawn from the same member, and without it when one is granted, after which the next answer has the peer', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: FAR, alias: 'far', machine: 'vm-b', local: false, ...by(LEAD, { by_machine: 'thismac' }) })]);
    s.addRecord(record('app-lead', LEAD));
    const before = s.peers.revision();
    s.setHeld([listingRow(VM, FAR)]);
    expect(s.emitted.at(-1)).toEqual({ revision: before + 1, reader: false });
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual(['far']);
    const answered = s.peers.revision();
    const pending = s.list(LOCAL, 'app-lead');
    s.setHeld([]); // the share withdrawn, the same member
    expect((await pending).revision).toBe(answered);
    expect(s.emitted.at(-1)).toEqual({ revision: answered + 1, reader: true });
  });

  it('raises at a record entering the mirror after the listing, and the next answer has the peer with no new read', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual([]);
    const before = s.peers.revision();
    s.addRecord(record('app-helper', HELPER));
    expect(s.emitted.at(-1)).toEqual({ revision: before + 1, reader: false });
    expect(aliasesOf(await s.list(LOCAL, 'app-lead'))).toEqual(['helper']);
  });

  it('raises at a listing change, a remote record leaving (with `reader`), and `mawsd` streaming again', () => {
    const s = scene();
    s.listingChanged();
    expect(s.emitted.at(-1)).toEqual({ revision: 1, reader: false });
    s.addRemote({ machine: MAC2, appSessionId: 'x', engineSessionId: LEAD, continuedFrom: [] });
    expect(s.emitted.at(-1)).toEqual({ revision: 2, reader: false });
    s.dropRemote();
    expect(s.emitted.at(-1)).toEqual({ revision: 3, reader: true });
    s.streaming();
    expect(s.emitted.at(-1)).toEqual({ revision: 4, reader: false });
  });
});

// The closing review's scalpel-1#2: a spawner made private redacts its child's published origin while every held listing
// stays, so the listing's change alone says nothing of the reader; main says it once it reads the redaction.
describe('a publication withdrawn', () => {
  it('raises with `reader` when a row the listing keeps no longer publishes the spawner it did, so a window drops what it holds', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', HELPER));
    expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'helper' }] });
    expect(s.emitted.filter((e) => e.reader)).toEqual([]);
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(null) })]); // the spawner made private
    s.listingChanged();
    expect(s.emitted.at(-1)).toMatchObject({ reader: false });
    const stale = await s.list(LOCAL, 'app-lead');
    expect(s.emitted.at(-1)).toMatchObject({ reader: true });
    expect(stale.revision).toBeLessThan(s.emitted.at(-1)!.revision); // dropped by the window, which asks again
    const again = await s.list(LOCAL, 'app-lead');
    expect(again).toMatchObject({ ok: true, spawned: [] });
    expect(again.revision).toBe(s.emitted.at(-1)!.revision);
  });

  it('raises no `reader` for a publication gained, nor for a row that leaves the listing', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(null) })]);
    s.addRecord(record('app-lead', LEAD));
    await s.list(LOCAL, 'app-lead');
    s.setLive([row({ session: LEAD, alias: 'lead' }), row({ session: HELPER, alias: 'helper', ...by(LEAD) })]);
    await s.list(LOCAL, 'app-lead');
    s.setLive([row({ session: LEAD, alias: 'lead' })]);
    await s.list(LOCAL, 'app-lead');
    expect(s.emitted.filter((e) => e.reader)).toEqual([]);
  });
});

describe('the hold and the signals', () => {
  const ctx = (c: ClientRef, target: MachineRef = LOCAL) => ({ client: c, target }) as never;
  const holds = (s: ReturnType<typeof scene>) => s.calls.filter((c) => c.name === 'peers.hold').map((c) => (c.input as { on: boolean }).on);

  it('holds while some window watches, lets go with the last, and at a window’s end; asks again when mawsd streams', async () => {
    const s = scene();
    const one = client('w1');
    const two = client('w2');
    const watch = s.handlers.get('peers.watch')!;
    watch({ on: true, appSessionId: 'a' } as never, ctx(one));
    watch({ on: true, appSessionId: 'b' } as never, ctx(two));
    expect(holds(s)).toEqual([true]);
    s.streaming();
    expect(holds(s)).toEqual([true, true]);
    watch({ on: false, appSessionId: 'a' } as never, ctx(one));
    expect(holds(s)).toEqual([true, true]);
    two.end();
    expect(holds(s)).toEqual([true, true, false]);
    s.streaming();
    expect(holds(s)).toEqual([true, true, false]);
  });

  it('marks the listing dirty for a turn end and an arrival while it holds, and for nothing while it does not', async () => {
    const s = scene();
    const dirty = () => s.calls.filter((c) => c.name === 'peers.dirty').map((c) => c.input);
    s.handlers.get('peers.touch')!({ appSessionId: 'a' } as never, ctx(client('w')));
    s.addRecord(record('app-x', ids(30)));
    expect(dirty()).toEqual([]);
    s.handlers.get('peers.watch')!({ on: true, appSessionId: 'a' } as never, ctx(client('w')));
    s.handlers.get('peers.touch')!({ appSessionId: 'a' } as never, ctx(client('w')));
    s.addRecord(record('app-y', ids(31)));
    s.setHeld([listingRow(VM, ids(32)), listingRow(MAC2, 'lane-b-app', 'B')]);
    expect(dirty()).toEqual([{ why: 'turn-ended' }, { why: 'arrival', session: ids(31) }, { why: 'arrival', session: ids(32) }, { why: 'arrival' }]);
  });

  it('reads nothing for an ask while no window watches, and starts no history read once the last watch has gone', async () => {
    const s = scene();
    const ended = ids(20);
    s.setLive([row({ session: HELPER, alias: 'helper', ...by(ended) })]);
    s.addRecord(record('app-helper', HELPER));
    const unwatched = await s.peers.list(LOCAL, 'app-helper');
    expect(unwatched).toEqual({ ok: false, revision: expect.any(Number), why: 'not-watching', detail: 'Peers are read only for a session a window watches.' });
    expect(PeersReadSchema.safeParse(unwatched).success).toBe(true); // the wire carries it to the window
    expect(s.calls.filter((c) => c.name === 'peers.listing')).toHaveLength(0);
    const release = s.gateListing();
    const pending = s.list(LOCAL, 'app-helper'); // its spawner in no live row: it would read the history
    s.watch(LOCAL, 'app-helper', false);
    release();
    expect(await pending).toMatchObject({ ok: true });
    expect(s.calls.filter((c) => c.name === 'peers.history')).toHaveLength(0);
  });

  // The closing review's scalpel-2#5: a read asked while main's link to `mawsd` is down would wait in the link's queue
  // and go out at the next, ahead of the hold's release, and run with no window watching. It is not sent.
  it('sends no listing read while `mawsd` does not stream, and asks again only through the raise its streaming makes', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' })]);
    s.addRecord(record('app-lead', LEAD));
    s.disconnect();
    const asked = s.list(LOCAL, 'app-lead');
    s.watch(LOCAL, 'app-lead', false); // the last window lets go before the link is back
    s.streaming();
    const read = await asked;
    expect(read.revision).toBeLessThan(s.emitted.at(-1)!.revision); // dropped by any window that still asks
    expect(s.calls.filter((c) => c.name === 'peers.listing' || c.name === 'peers.history')).toEqual([]);
  });

  it('answers once `mawsd` streams for a read asked before it did, and the window’s next ask reads', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead' })]);
    s.addRecord(record('app-lead', LEAD));
    s.disconnect();
    let answered = false;
    const asked = s.list(LOCAL, 'app-lead').then((read) => ((answered = true), read));
    await Promise.resolve();
    expect(answered).toBe(false); // it waits, as a read queued for the link did: no failure drawn while `mawsd` starts
    s.streaming();
    expect((await asked).revision).toBeLessThan(s.emitted.at(-1)!.revision);
    expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true });
    expect(s.calls.filter((c) => c.name === 'peers.listing')).toHaveLength(1);
  });

  // The fix check on scalpel-2#5: a `mawsd` that never streams again leaves no ask waiting for good (the window keeps the
  // key as asking, and would ask nothing more); past the listing read's own budget it is a failure the window draws with
  // Try again, and the streaming, when it comes, raises and the next ask reads.
  describe('with a `mawsd` that does not stream again', () => {
    afterEach(() => void vi.useRealTimers());

    it('answers a failure, stamped at its revision, once the listing read’s budget has passed, having sent nothing', async () => {
      vi.useFakeTimers();
      const s = scene();
      s.setLive([row({ session: LEAD, alias: 'lead' })]);
      s.addRecord(record('app-lead', LEAD));
      s.disconnect();
      const before = s.peers.revision();
      let read: Awaited<ReturnType<typeof s.list>> | null = null;
      void s.list(LOCAL, 'app-lead').then((answer) => void (read = answer));
      await vi.advanceTimersByTimeAsync(STREAM_WAIT_MS - 1);
      expect(read).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(read).toEqual({ ok: false, revision: before, why: 'failed', detail: 'MAWS could not reach the listing.' });
      expect(s.calls.filter((c) => c.name === 'peers.listing')).toEqual([]);
      s.streaming();
      expect(s.emitted.at(-1)!.revision).toBeGreaterThan(before); // the window asks again
      expect(await s.list(LOCAL, 'app-lead')).toMatchObject({ ok: true });
      expect(s.calls.filter((c) => c.name === 'peers.listing')).toHaveLength(1);
    });
  });

  it('starts no history read once the link went down under the listing’s read', async () => {
    const s = scene();
    s.setLive([row({ session: HELPER, alias: 'helper', ...by(ids(20)) })]); // its spawner in no live row: it would read the history
    s.addRecord(record('app-helper', HELPER));
    const release = s.gateListing();
    const asked = s.list(LOCAL, 'app-helper');
    s.disconnect();
    release();
    await new Promise((resolve) => setTimeout(resolve, 0)); // the listing's answer in, the history read next
    s.streaming();
    expect((await asked).revision).toBeLessThan(s.emitted.at(-1)!.revision);
    expect(s.calls.filter((c) => c.name === 'peers.history')).toEqual([]);
  });

  it('sends no arrival for a session the kept listing already has', async () => {
    const s = scene();
    s.setLive([row({ session: ids(40) })]);
    s.handlers.get('peers.watch')!({ on: true, appSessionId: 'a' } as never, ctx(client('w')));
    s.addRecord(record('app-a', LEAD));
    await s.list(LOCAL, 'app-a');
    s.addRecord(record('app-40', ids(40)));
    expect(s.calls.filter((c) => c.name === 'peers.dirty').map((c) => c.input)).toEqual([{ why: 'arrival', session: LEAD }]);
  });
});

describe('the standing (M3)', () => {
  const fresh = (rows: SminosRow[]): WireListingRead => ({ ok: true, readAt: 'later', sminos: '1.83.0', rows });

  it('answers from a read made for the ask, never the kept listing, and holds nothing: a thread retired since the last read is ended', async () => {
    const s = scene();
    s.setLive([row({ session: HELPER, alias: 'helper', state: 'stopped' })]);
    s.addRecord(record('app-helper', HELPER));
    expect(await s.list(LOCAL, 'app-helper')).toMatchObject({ ok: true }); // the kept listing reads it stopped
    s.watch(LOCAL, 'app-helper', false);
    s.setFresh(fresh([row({ session: HELPER, alias: 'helper', state: 'retired' })]));
    const holds = s.calls.filter((c) => c.name === 'peers.hold').length;
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'ended' });
    expect(s.calls.filter((c) => c.name === 'peers.fresh')).toHaveLength(1);
    expect(s.calls.filter((c) => c.name === 'peers.hold')).toHaveLength(holds);
  });

  it('reads stopped and live by the row’s state, through a continued id too', async () => {
    const s = scene();
    const before = ids(9);
    s.addRecord(record('app-helper', HELPER));
    s.addRecord(record('app-lead', LEAD, [before]));
    s.setFresh(fresh([row({ session: HELPER, state: 'stopped' }), row({ session: before, state: 'busy' })]));
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'stopped' });
    expect(await s.standing(LOCAL, 'app-lead')).toEqual({ standing: 'live' });
    s.setFresh(fresh([row({ session: HELPER, state: 'gone' })]));
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'ended' });
  });

  it('is ended for a session the read has no row of, and unknown when the read failed or main has no record to name', async () => {
    const s = scene();
    s.addRecord(record('app-helper', HELPER));
    s.setFresh(fresh([row({ session: LEAD })]));
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'ended' });
    expect(await s.standing(LOCAL, 'app-nobody')).toEqual({ standing: 'unknown' });
    s.setFresh({ ok: false, why: 'failed', detail: 'sminos exited 1' });
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'unknown' });
    s.unreachable();
    expect(await s.standing(LOCAL, 'app-helper')).toEqual({ standing: 'unknown' });
  });

  // The closing review's scalpel-3#4: an id this record continued from that another record has reopened as its own is
  // that record's conversation, and its standing is never this record's.
  it('takes no standing from a continued id another record holds as its current session', async () => {
    const s = scene();
    const before = ids(9);
    s.addRecord(record('app-a', HELPER, [before]));
    s.addRecord(record('app-b', before)); // the session A continued from, reopened as B
    s.setFresh(fresh([row({ session: before, state: 'idle' })]));
    expect(await s.standing(LOCAL, 'app-a')).toEqual({ standing: 'ended' }); // A's own has no row
    expect(await s.standing(LOCAL, 'app-b')).toEqual({ standing: 'live' });
  });

  // The closing review's scalpel-3#5: a state word newer than this MAWS admits no launch.
  it('is unknown for a state word MAWS does not know, and reads each one it knows', async () => {
    const s = scene();
    s.addRecord(record('app-helper', HELPER));
    const of = async (state: string) => {
      s.setFresh(fresh([row({ session: HELPER, state })]));
      return (await s.standing(LOCAL, 'app-helper')).standing;
    };
    for (const state of ['paused', 'vacant', 'constructor', '']) expect(await of(state)).toBe('unknown');
    expect([await of('busy'), await of('idle'), await of('waiting'), await of('stopped'), await of('retired'), await of('gone')]).toEqual(['live', 'live', 'live', 'stopped', 'ended', 'ended']);
  });

  it('reads another machine’s thread only through a listing held for the reader, on its own machine', async () => {
    const s = scene();
    s.setFresh(fresh([row({ session: FAR, machine: 'vm-b', local: false, state: 'stopped' })]));
    expect(await s.standing(VM, FAR)).toEqual({ standing: 'ended' }); // no listing held: no row this reader may see
    s.setHeld([listingRow(VM, FAR)]);
    expect(await s.standing(VM, FAR)).toEqual({ standing: 'stopped' });
    expect(await s.standing(MAC2, FAR)).toEqual({ standing: 'ended' });
  });
});

describe('the wake (M4)', () => {
  // a stopped seat of this Mac, which the reader sees through its record
  function stopped() {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead', origin: { kind: 'human' } }), row({ session: HELPER, alias: 'helper', state: 'stopped', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', HELPER));
    return s;
  }
  const sends = (s: ReturnType<typeof scene>) => s.calls.filter((call) => call.name === 'peers.send');

  it('sends `peers.send` for a thread of this Mac the reader may see, naming the session from main’s own record, and answers what it came to', async () => {
    const s = stopped();
    expect(await s.wake(LOCAL, 'app-helper', 'carry on')).toEqual({ outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' });
    expect(sends(s)).toEqual([{ name: 'peers.send', input: { session: HELPER, text: 'carry on' } }]);
  });

  it('sends no `peers.send` for a row with no thread, a row of another machine, a session it has no record of, or one with no row', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead', thread: null }), row({ session: FAR, alias: 'far', local: false, machine: 'vm-b' })]);
    s.addRecord(record('app-lead', LEAD));
    s.setHeld([listingRow(VM, FAR)]);
    s.addRecord(record('app-gone', SUB)); // a record whose session has no row
    for (const [machine, bare] of [[LOCAL, 'app-lead'], [VM, FAR], [LOCAL, 'app-nobody'], [LOCAL, 'app-gone']] as const) {
      expect(await s.wake(machine, bare)).toMatchObject({ outcome: 'refused', id: null });
    }
    expect(sends(s)).toEqual([]);
  });

  it('sends none for a thread that fails the projection: its row is another record’s, not the target’s', async () => {
    const s = stopped();
    s.addRecord(record('app-other', SUB, [HELPER])); // a second record that continued from the same session
    expect(await s.wake(LOCAL, 'app-other')).toMatchObject({ outcome: 'refused' });
    expect(sends(s)).toEqual([]);
  });

  // A session the record continued from can be reopened as a record of its own, which main learns of only later: the
  // wake sends only to the session the record holds now, as it holds it once every read is in (§9).
  it('sends none to a session the record continued from, whatever the listing says of it', async () => {
    const s = scene();
    s.setLive([row({ session: LEAD, alias: 'lead', origin: { kind: 'human' } }), row({ session: HELPER, alias: 'helper', state: 'stopped', ...by(LEAD) })]);
    s.addRecord(record('app-lead', LEAD));
    s.addRecord(record('app-helper', SUB, [HELPER])); // it holds SUB now; sminos still lists the one before
    expect(await s.wake(LOCAL, 'app-helper')).toMatchObject({ outcome: 'refused', id: null });
    expect(sends(s)).toEqual([]);
  });

  it('sends none when the record moves to another session while the listing is read', async () => {
    const s = stopped();
    const release = s.gateListing();
    const woke = s.wake(LOCAL, 'app-helper');
    await Promise.resolve();
    s.moveRecord(record('app-helper', SUB, [HELPER]));
    release();
    expect(await woke).toMatchObject({ outcome: 'refused', id: null });
    expect(sends(s)).toEqual([]);
  });

  // A `/clear` binds the same app id to another conversation: the wake sends only to the engine session the record held
  // when the owner asked, even where the one it holds after the reads is also a thread the projection gives it.
  it('sends none when the record is bound to another session during the reads, both of them threads it may wake', async () => {
    const s = stopped();
    s.setLive([row({ session: LEAD, alias: 'lead', origin: { kind: 'human' } }), row({ session: HELPER, alias: 'helper', state: 'stopped', ...by(LEAD) }), row({ session: SUB, alias: 'helper', state: 'stopped', ...by(LEAD) })]);
    const release = s.gateListing();
    const woke = s.wake(LOCAL, 'app-helper');
    await Promise.resolve();
    s.moveRecord(record('app-helper', SUB));
    release();
    expect(await woke).toMatchObject({ outcome: 'refused', id: null });
    expect(sends(s)).toEqual([]);
  });

  // The closing review's sweep#1: a `/clear` that bound the record to another thread before main heard the ask leaves
  // the window asking for the conversation it drew; main sends to no other.
  it('sends none when the record was bound to another thread before main heard the ask, the window having drawn the one before', async () => {
    const s = stopped();
    s.setLive([row({ session: LEAD, alias: 'lead', origin: { kind: 'human' } }), row({ session: HELPER, alias: 'helper', state: 'stopped', ...by(LEAD) }), row({ session: SUB, alias: 'helper', state: 'stopped', ...by(LEAD) })]);
    s.moveRecord(record('app-helper', SUB));
    expect(await s.wake(LOCAL, 'app-helper', 'carry on', HELPER)).toMatchObject({ outcome: 'refused', id: null });
    expect(sends(s)).toEqual([]);
    expect(await s.wake(LOCAL, 'app-helper', 'carry on', SUB)).toMatchObject({ outcome: 'pending' }); // the conversation it draws now
    expect(sends(s)).toEqual([{ name: 'peers.send', input: { session: SUB, text: 'carry on' } }]);
  });

  it('answers unknown, never refused, when its way to `mawsd` fails under a send that may have run', async () => {
    const s = stopped();
    s.setSend('gone');
    expect(await s.wake(LOCAL, 'app-helper')).toMatchObject({ outcome: 'unknown', id: null });
  });

  it('sends nothing when the listing cannot be read', async () => {
    const s = stopped();
    s.setListing({ ok: false, why: 'failed', detail: 'sminos could not list the sessions (exit 1).' });
    expect(await s.wake(LOCAL, 'app-helper')).toMatchObject({ outcome: 'refused' });
    expect(sends(s)).toEqual([]);
  });

  it('asks `mawsd` for a receipt by the session the message was sent to, and answers it', async () => {
    const s = stopped();
    await s.wake(LOCAL, 'app-helper');
    expect(await s.receipt(LOCAL, 'app-helper', 'ebd5fd84')).toEqual({ seen: false });
    s.setSeen(true);
    expect(await s.receipt(LOCAL, 'app-helper', 'ebd5fd84')).toEqual({ seen: true });
    expect(s.calls.filter((call) => call.name === 'peers.seen').map((call) => call.input)).toEqual([{ session: HELPER, id: 'ebd5fd84' }, { session: HELPER, id: 'ebd5fd84' }]);
    expect(await s.receipt(VM, FAR, 'ebd5fd84')).toEqual({ seen: false }); // another machine's: nothing asked
    expect(s.calls.filter((call) => call.name === 'peers.seen')).toHaveLength(2);
  });

  // A window learns of a message only from a wake main made for that peer: it cannot test a record's transcript for an
  // id, and an answer stands only while the session still belongs to the peer it was sent for.
  it('asks nothing for an id main sent to no one, or to another peer, or a session that now belongs to another record', async () => {
    const s = stopped();
    s.setSeen(true);
    expect(await s.receipt(LOCAL, 'app-helper', 'ebd5fd84')).toEqual({ seen: false }); // no wake made it
    await s.wake(LOCAL, 'app-helper');
    expect(await s.receipt(LOCAL, 'app-lead', 'ebd5fd84')).toEqual({ seen: false }); // made for another peer
    s.moveRecord(record('app-helper', SUB));
    s.addRecord(record('app-split', HELPER)); // the session reopened as a record of its own
    expect(await s.receipt(LOCAL, 'app-helper', 'ebd5fd84')).toEqual({ seen: false });
    expect(s.calls.filter((call) => call.name === 'peers.seen')).toEqual([]);
  });

  it('answers not seen when the session becomes another record’s while `mawsd` reads its transcript', async () => {
    const s = stopped();
    s.setSeen(true);
    await s.wake(LOCAL, 'app-helper');
    const release = s.gateSeen();
    const asked = s.receipt(LOCAL, 'app-helper', 'ebd5fd84');
    await Promise.resolve();
    s.moveRecord(record('app-helper', SUB));
    s.addRecord(record('app-split', HELPER));
    release();
    expect(await asked).toEqual({ seen: false });
  });

  it('still asks for a message to a session the peer has since continued from', async () => {
    const s = stopped();
    s.setSeen(true);
    await s.wake(LOCAL, 'app-helper');
    s.moveRecord(record('app-helper', SUB, [HELPER]));
    expect(await s.receipt(LOCAL, 'app-helper', 'ebd5fd84')).toEqual({ seen: true });
    expect(s.calls.filter((call) => call.name === 'peers.seen').map((call) => call.input)).toEqual([{ session: HELPER, id: 'ebd5fd84' }]);
  });
});
