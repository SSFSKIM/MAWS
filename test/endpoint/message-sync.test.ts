// The hosted store's `message` kind syncing (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M3;
// acceptance 5's records, 6's notices, 8's bytes and count, and 9 but for its last sentence, on H2's double of the hub,
// with M3's "What it proves"): the store's engine as the endpoint builds it, over a real state directory, given the kind
// over the endpoint's records as a stand-in (question-support.ts) and the journal in that state directory, fed as RL10
// feeds it. "The hub holds" is read from the double; "the bytes uploaded" are every list and records body the machine
// sent it, searched for literal strings, each search shown first to find its strings in a control.
//
// The kind's words door here fails any call, which no sync makes; that a stamp, a read, a reconnect and a slow pass load
// no spine through the real seam is counted in M4's suite (message-press.test.ts).
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STORE_LIST_MAX_STREAMS, type StoreRecord } from 'org-protocol';
import { MESSAGE_KEPT_MS } from '../../src/shared/message-store/records';
import { journalFileName, type HostMessage } from '../../src/endpoint/message/journal';
import { MessageKind } from '../../src/endpoint/message/kind';
import { EndpointState } from '../../src/endpoint/state/store';
import type { MessageBody } from '../../src/shared/message-store/records';
import type { WordsDoor } from '../../src/shared/message-store/reply';
import { OTHER, OWNER, type FakeMember } from './fleet-support';
import { QuestionRecordsFake } from './question-support';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const KIND = 'message';
/** The words door, which only a press asks (M4's suite counts its loads): no list here may reach it. */
const NO_DOOR: WordsDoor = {
  doorSet: () => Promise.reject(new Error('a sync asked the words door')),
  act: () => Promise.reject(new Error('a sync ran the words door')),
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PROJECT = '7a1d2c3b-2222-4222-8222-222222222222';
const TERMINAL = '5e0c1f2a-1111-4111-8111-111111111111'; // a terminal session (lane A)
const RUN = '6f1d2e3b-4444-4444-8444-444444444444'; // a session MAWS runs (lane B)
const SECRET = '8a2b3c4d-5555-4555-8555-555555555555'; // a session that is private
const writer = (session: string) => `mini/${session}`;
const ASK = 'Tests pass. ***Can I push to main?*** The diff is small.';

const seat = (session: string, fields: Partial<FakeMember> = {}): FakeMember => ({ session, alias: `seat-${session.slice(0, 4)}`, project: PROJECT, lane: 'A', state: 'idle', owners: ['@machine'], ...fields });

/** One machine: its state enrolled, the hub's double, the endpoint's records and a clock; `start` is one daemon over that state. */
async function machine(options: { hub?: StoreHub; stateDir?: string } = {}) {
  const dirs = scratch(cleanups as Array<() => void>, 'maws-message-');
  const stateDir = options.stateDir ?? join(dirs, 'endpoint');
  if (options.stateDir === undefined) await enrolledState(stateDir, ENROLLED);
  const hub = options.hub ?? new StoreHub();
  const records = new QuestionRecordsFake();
  /** `gate`: where set, the next owner lookup awaits it, and takes it, so one lookup alone is held. */
  const owners: { value: string[]; stands: boolean; gate: Promise<void> | null } = { value: [OWNER], stands: true, gate: null };
  const clock = { value: Date.now() };
  /** What the hub's welcome on the present connection listed, as the endpoint's hub link holds it. */
  const welcome: { value: readonly string[] } = { value: [] };
  const lines: string[] = [];
  const start = (on = true, pruneEveryMs?: number) => {
    let d: ReturnType<typeof daemon> | null = null;
    const kind = new MessageKind({
      on,
      door: NO_DOOR,
      records: { recordOf: (session) => records.recordOf(session), projectOf: () => PROJECT, linked: () => records.linked(), onSeen: (listener) => records.onSeen(listener) },
      machineName: () => 'mini',
      machineOwners: () => {
        const at = owners.value;
        const gate = owners.gate;
        owners.gate = null;
        return { owners: (gate ?? Promise.resolve()).then(() => at), stands: () => owners.stands && owners.value === at };
      },
      journalDir: () => {
        const state = d?.state.current;
        const of = state?.storeOf() ?? null;
        return of === null ? null : state!.messageJournalDir(of);
      },
      removeJournal: () => d?.state.current.removeMessages(),
      hubReads: () => welcome.value.includes('store-waits'),
      now: () => clock.value,
      ...(pruneEveryMs === undefined ? {} : { pruneEveryMs }),
      log: (line) => void lines.push(line),
    });
    let reads = 0;
    const read = kind.kind.read;
    const counted = { ...kind.kind, read: () => (reads++, read()) };
    d = daemon(stateDir, hub, [counted]);
    kind.start();
    const stop = async () => {
      kind.stop();
      await d!.stop();
    };
    cleanups.push(stop);
    /** The hub link welcomed, as the endpoint's: what it lists is read by the kind before the relay's ask. */
    const connect = () => {
      welcome.value = hub.welcomeCapabilities();
      kind.hubMoved();
      return d!.connect();
    };
    const drop = () => {
      d!.drop();
      welcome.value = [];
      kind.hubMoved();
    };
    return { d, kind, stop, connect, drop, reads: () => reads };
  };
  /** A `host` message as RL10 hands it over, with MS6's two tests as the link reads them (news unless said, private by the record held). */
  const take = (kind: MessageKind, message: HostMessage, news = true) => kind.take(message, { news, private: records.recordOf(String(message.session))?.access === 'private' });
  return { stateDir, hub, records, owners, clock, welcome, lines, start, take };
}
type Machine = Awaited<ReturnType<typeof machine>>;

/** A `host` message of `session` at `seq`, written a minute before `at`. */
function host(at: number, session: string, seq: number, over: Record<string, unknown> = {}, project = PROJECT): HostMessage {
  return { project, session, event: { kind: 'message', writer: writer(session), seq, text: `Report ${seq}.`, from: `alias-${session.slice(0, 4)}`, ts: new Date(at - 60_000).toISOString(), src: `toolu_${seq}`, ...over } };
}

const held = (hub: StoreHub) => hub.records(KIND).map((r) => r.record);
const heldOf = (hub: StoreHub, id: string) => held(hub).find((r) => r.envelope.id === id);
const idOf = (session: string, seq: number, project = PROJECT) => `${project}/${writer(session)}/${seq}`;
const streamsOf = (hub: StoreHub) => {
  const list = hub.list(KIND);
  return list?.form === 'streams' ? list.streams.map((s) => s.writer) : [];
};
/** Every list and records body the machine sent, as one text. */
const uploaded = (hub: StoreHub) => JSON.stringify(hub.seen.filter((s) => s.call === 'list' || s.call === 'records').map((s) => s.body));
const lists = (hub: StoreHub) => hub.calls('list').filter((c) => (c.body as { kind?: string } | null)?.kind === KIND).length;

/** A machine whose sminos restated, its daemon started and connected, and its first list taken. */
async function synced(m: Machine, on = true) {
  const started = m.start(on);
  m.records.link();
  started.connect();
  await until(() => m.hub.list(KIND) !== null, 'the first list');
  await started.d.idle();
  return started;
}

describe('acceptance 5: a message reaches the hub', () => {
  it('sends a terminal session’s message and a lane B session’s, each in its stream, whose its session’s owners, with its body', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    m.records.put(seat(RUN, { lane: 'B', owners: [OWNER, OTHER] }));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    m.take(kind, host(at, TERMINAL, 1));
    m.take(kind, host(at, RUN, 4, { src: null }));
    await until(() => held(m.hub).length === 2, 'both messages');
    await d.idle();
    const terminal = heldOf(m.hub, idOf(TERMINAL, 1))!;
    const said = new Date(at - 60_000).toISOString();
    expect(terminal.envelope).toEqual({
      v: 1,
      kind: KIND,
      id: idOf(TERMINAL, 1),
      stream: { project: PROJECT, writer: writer(TERMINAL), seq: 1 },
      whose: { of: 'session', session: TERMINAL, project: PROJECT, owners: [OWNER] },
      lapses: new Date(at - 60_000 + 30 * DAY).toISOString(),
      bytes: [],
    });
    expect(terminal.body).toEqual({ v: 1, project: PROJECT, session: TERMINAL, from: 'alias-5e0c', text: 'Report 1.', at: said, src: 'toolu_1' } satisfies MessageBody);
    const run = heldOf(m.hub, idOf(RUN, 4))!;
    expect(run.envelope.whose).toEqual({ of: 'session', session: RUN, project: PROJECT, owners: [OWNER, OTHER].sort() });
    expect(run.body).toMatchObject({ session: RUN, src: null });
    expect(m.hub.list(KIND)!.status).toEqual({ on: true, readOnly: false, set: null, private: [] });
    expect(streamsOf(m.hub)).toEqual([writer(TERMINAL), writer(RUN)].sort());
  });
});

describe('acceptance 6, on the double: a notice for an ask, none for a report', () => {
  it('carries the bold-italic notice, its line and alias, on an ask alone; not on a report, a ⚠ Critical one, a backlog or one sent again', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    m.take(kind, host(at, TERMINAL, 1, { text: ASK, from: 'release-train' }));
    m.take(kind, host(at, TERMINAL, 2, { text: 'Done, the tests pass.' }));
    m.take(kind, host(at, TERMINAL, 3, { text: '⚠ Critical: the build is red.' }));
    m.take(kind, host(at, TERMINAL, 4, { text: '***Merge it?***' }), false); // at or below the older road's mark
    await until(() => held(m.hub).length === 4, 'four messages');
    expect(heldOf(m.hub, idOf(TERMINAL, 1))!.envelope.notice).toEqual({ id: 'bold-italic', line: 'Can I push to main?', alias: 'release-train' });
    for (const seq of [2, 3, 4]) expect(heldOf(m.hub, idOf(TERMINAL, seq))!.envelope.notice).toBeUndefined();
    // the same message sent again by sminos changes nothing, and another at that number is passed by
    const listed = lists(m.hub);
    m.take(kind, host(at, TERMINAL, 1, { text: ASK, from: 'release-train' }));
    m.take(kind, host(at, TERMINAL, 2, { text: '***Another?***' }));
    m.records.tell('frame');
    await d.idle();
    expect(lists(m.hub)).toBe(listed);
    expect(heldOf(m.hub, idOf(TERMINAL, 2))!.envelope.notice).toBeUndefined();
  });

  it('keeps no notice past a day from the journaling: the stamp moves at the next pass, and the hub is not asked to change', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    m.take(kind, host(m.clock.value, TERMINAL, 1, { text: ASK }));
    await until(() => heldOf(m.hub, idOf(TERMINAL, 1))?.envelope.notice !== undefined, 'the message with its notice');
    await d.idle();
    const stamp = await kind.kind.stamp();
    m.clock.value += 23 * HOUR;
    expect(await kind.kind.stamp()).toBe(stamp);
    m.clock.value += 2 * HOUR;
    expect(await kind.kind.stamp()).not.toBe(stamp);
    const read = await kind.kind.read();
    expect(read?.form === 'streams' && read.streams[0]!.records[0]!.envelope.notice).toBeUndefined();
    await d.idle();
  });
});

describe('acceptance 8, on the double: nothing of a private session leaves', () => {
  it('sends neither the text, the alias, the session nor the writer of a private session’s ask, counts it for its owners, and carries no notice', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    m.records.put(seat(SECRET, { access: 'private', owners: [OWNER, OTHER] }));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    const secret = { text: 'The key is ***under the mat*** today.', from: 'hidden-alias' };
    m.take(kind, host(at, SECRET, 1, secret));
    // the control: the same words under a session that is not private
    m.take(kind, host(at, TERMINAL, 1, { ...secret, from: 'open-alias' }));
    await until(() => held(m.hub).length === 1 && m.hub.list(KIND)!.status.private.length === 1, 'the count and the control');
    await d.idle();
    const text = uploaded(m.hub);
    for (const literal of [secret.text, 'open-alias', TERMINAL, writer(TERMINAL)]) expect(text).toContain(literal);
    for (const literal of ['hidden-alias', SECRET, writer(SECRET)]) expect(text).not.toContain(literal);
    expect(text.split(secret.text).length - 1).toBe(1); // the control's text, once
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER, OTHER].sort(), count: 1, notices: [] }]);
  });

  it('leaves a stream out once its session turns private, brings it back made public, and a message journaled while private carries no notice', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    m.take(kind, host(at, TERMINAL, 1));
    await until(() => streamsOf(m.hub).length === 1, 'the stream');
    m.records.put(seat(TERMINAL, { access: 'private' }));
    await until(() => streamsOf(m.hub).length === 0, 'the stream left out');
    expect(held(m.hub)).toEqual([]);
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 1, notices: [] }]);
    m.take(kind, host(at, TERMINAL, 2, { text: ASK }));
    await until(() => m.hub.list(KIND)!.status.private[0]?.count === 2, 'the second counted');
    m.records.put(seat(TERMINAL));
    await until(() => held(m.hub).length === 2, 'both back');
    await d.idle();
    expect(heldOf(m.hub, idOf(TERMINAL, 2))!.envelope.notice).toBeUndefined();
    expect(m.hub.list(KIND)!.status.private).toEqual([]);
  });

  it('counts the messages of a set’s private sessions: two sessions of one owner set, one private with three messages, count three', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    m.records.put(seat(SECRET, { access: 'private' }));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    for (const seq of [1, 2, 3]) m.take(kind, host(at, SECRET, seq));
    m.take(kind, host(at, TERMINAL, 1));
    await until(() => m.hub.list(KIND)!.status.private[0]?.count === 3 && held(m.hub).length === 1, 'the count');
    await d.idle();
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 3, notices: [] }]);
  });
});

describe('acceptance 9, on the double: the hub holds what the Mac would send now', () => {
  it('keeps no message older than thirty days, and drops one at a stamp once its thirty days pass', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    m.take(kind, host(at, TERMINAL, 1, { ts: new Date(at - 30 * DAY - 1).toISOString() }));
    m.take(kind, host(at, TERMINAL, 2, { ts: new Date(at - 29 * DAY).toISOString() }));
    await until(() => held(m.hub).length === 1, 'the younger one');
    expect(heldOf(m.hub, idOf(TERMINAL, 2))).toBeDefined();
    m.clock.value += DAY + 1;
    m.records.tell('frame'); // a pass, as the slow one would ask
    await until(() => streamsOf(m.hub).length === 0, 'the stream gone');
    await d.idle();
  });

  it('leaves out a session sminos stops reporting, and brings its messages back when reported again, the one held a day with no notice', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    m.take(kind, host(m.clock.value, TERMINAL, 1, { text: ASK }));
    await until(() => heldOf(m.hub, idOf(TERMINAL, 1))?.envelope.notice !== undefined, 'the first, with its notice');
    m.records.drop(TERMINAL);
    await until(() => streamsOf(m.hub).length === 0, 'the stream left out');
    m.clock.value += 24 * HOUR;
    m.take(kind, host(m.clock.value, TERMINAL, 2, { text: '***Still there?***' })); // an hour before the return
    m.clock.value += HOUR;
    m.records.put(seat(TERMINAL));
    await until(() => held(m.hub).length === 2, 'both back');
    await d.idle();
    expect(heldOf(m.hub, idOf(TERMINAL, 1))!.envelope.notice).toBeUndefined();
    expect(heldOf(m.hub, idOf(TERMINAL, 2))!.envelope.notice).toEqual({ id: 'bold-italic', line: 'Still there?', alias: 'alias-5e0c' });
  });

  it('does not send a message of a session the endpoint holds no record of, and sends it with its notice once the record arrives', async () => {
    const m = await machine();
    const { kind, d } = await synced(m);
    m.take(kind, host(m.clock.value, TERMINAL, 1, { text: ASK }));
    await d.idle();
    expect(held(m.hub)).toEqual([]);
    expect(m.hub.list(KIND)!.status.private).toEqual([]);
    m.records.put(seat(TERMINAL));
    await until(() => held(m.hub).length === 1, 'the message');
    expect(heldOf(m.hub, idOf(TERMINAL, 1))!.envelope.notice).toMatchObject({ id: 'bold-italic', line: 'Can I push to main?' });
    await d.idle();
  });

  it('gives no list from a journal whose files cannot be read, and the hub’s copy stands', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const first = await synced(m);
    m.take(first.kind, host(m.clock.value, TERMINAL, 1));
    m.take(first.kind, host(m.clock.value, TERMINAL, 2));
    await until(() => held(m.hub).length === 2, 'the messages');
    await first.d.idle();
    await first.stop();
    first.drop();
    const state = first.d.state.current;
    const file = join(state.messageJournalDir(state.storeOf()!), journalFileName(PROJECT));
    const [one, two] = fs.readFileSync(file, 'utf8').split('\n');
    fs.writeFileSync(file, `${one}\n{"torn\n${two}\n`);
    const before = lists(m.hub);
    const again = m.start();
    m.records.link();
    again.connect();
    await sleep(100);
    await again.d.idle();
    expect(await again.kind.kind.stamp()).toBeNull();
    expect(lists(m.hub)).toBe(before);
    expect(held(m.hub).length).toBe(2);
    expect(m.lines.filter((line) => line.includes('cannot be read'))).toHaveLength(1);
  });

  it('gives no list where more sent streams than a list may name are kept, and the hub’s copy stands', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const first = await synced(m);
    m.take(first.kind, host(m.clock.value, TERMINAL, 1));
    await until(() => held(m.hub).length === 1, 'the first stream');
    await first.d.idle();
    await first.stop();
    first.drop();
    // the journal's files written as it writes them, one stream a session, over two projects (2,000 a project at most)
    const state = first.d.state.current;
    const dir = state.messageJournalDir(state.storeOf()!);
    const journaled = new Date(m.clock.value).toISOString();
    const projects = ['8b2c3d4e-6666-4666-8666-666666666666', '9c3d4e5f-7777-4777-8777-777777777777'];
    const each = Math.ceil(STORE_LIST_MAX_STREAMS / 2); // with the first stream, one more than a list may name
    for (const [p, project] of projects.entries()) {
      const lines: string[] = [];
      for (let i = 0; i < each; i++) {
        const session = `${String(p)}${String(i).padStart(7, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
        m.records.members.set(session, seat(session, { project }));
        lines.push(JSON.stringify({ v: 1, project, writer: writer(session), seq: 1, session, from: '', text: 'Hello.', at: journaled, src: null, journaled, notice: null }));
      }
      fs.writeFileSync(join(dir, journalFileName(project)), `${lines.join('\n')}\n`, { mode: 0o600 });
    }
    const before = lists(m.hub);
    const again = m.start();
    m.records.link();
    again.connect();
    await until(() => again.reads() >= 1, 'a read');
    await again.d.idle();
    expect(lists(m.hub)).toBe(before);
    expect(held(m.hub).length).toBe(1);
    expect(m.lines.filter((line) => line.includes('more than a list may name'))).toHaveLength(1);
  });
});

describe('the stamp and the read (MS8)', () => {
  it('sends its list on a second engine’s new link with no read, over the same state directory and an unchanged journal', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const first = await synced(m);
    m.take(first.kind, host(m.clock.value, TERMINAL, 1, { text: ASK }));
    await until(() => held(m.hub).length === 1, 'the message');
    await first.d.idle();
    await first.stop();
    first.drop();
    const before = lists(m.hub);
    const again = m.start();
    again.connect();
    await until(() => lists(m.hub) > before, 'the list on the new link');
    await again.d.idle();
    expect(again.reads()).toBe(0);
  });

  it('answers no stamp while sminos restates, nor on a hub whose welcome does not list `store-waits`', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind } = await synced(m);
    expect(await kind.kind.stamp()).not.toBeNull();
    m.records.tell('opened');
    expect(await kind.kind.stamp()).toBeNull();
    m.records.tell('done');
    expect(await kind.kind.stamp()).not.toBeNull();
    m.welcome.value = ['audience', 'store'];
    expect(await kind.kind.stamp()).toBeNull();
  });

  it('sends nothing to a hub whose welcome does not list `store-waits`, so the kind never syncs on that link', async () => {
    const hub = new StoreHub();
    hub.readsWaits = false;
    const m = await machine({ hub });
    m.records.put(seat(TERMINAL));
    const started = m.start();
    m.records.link();
    started.connect();
    m.take(started.kind, host(m.clock.value, TERMINAL, 1, { text: ASK }));
    await sleep(100);
    await started.d.idle();
    expect(hub.list(KIND)).toBeNull();
    expect(started.d.engine.syncs(KIND)).toBe(false);
  });

  it('makes the read null where the session turned private between its stamp call and its step', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    m.take(kind, host(m.clock.value, TERMINAL, 1));
    await until(() => held(m.hub).length === 1, 'the message');
    await d.idle();
    expect(await kind.kind.stamp()).not.toBeNull();
    let release!: () => void;
    m.owners.gate = new Promise<void>((resolve) => (release = resolve));
    const read = kind.kind.read();
    m.records.members.set(TERMINAL, seat(TERMINAL, { access: 'private' })); // no telling: the step must see it itself
    release();
    expect(await read).toBeNull();
  });

  it('makes the read null, and drops nothing, where a message’s thirty days end while it awaits the owners', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    const at = m.clock.value;
    m.take(kind, host(at, TERMINAL, 1, { ts: new Date(at - 30 * DAY + HOUR).toISOString() })); // lapses in an hour; no notice
    await until(() => held(m.hub).length === 1, 'the message');
    await d.idle();
    expect(heldOf(m.hub, idOf(TERMINAL, 1))!.envelope.notice).toBeUndefined();
    expect(await kind.kind.stamp()).not.toBeNull();
    const state = d.state.current;
    const file = join(state.messageJournalDir(state.storeOf()!), journalFileName(PROJECT));
    const before = fs.readFileSync(file, 'utf8');
    let release!: () => void;
    m.owners.gate = new Promise<void>((resolve) => (release = resolve));
    const read = kind.kind.read();
    m.clock.value += 2 * HOUR;
    release();
    expect(await read).toBeNull();
    expect(fs.readFileSync(file, 'utf8')).toBe(before); // the read changed nothing: the next stamp call drops it
    await until(() => streamsOf(m.hub).length === 0, 'the stream dropped at the next pass');
    await d.idle();
  });

  it('binds nothing to a stamp call begun before a newer one, finishing during the newer one’s read', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = await synced(m);
    m.take(kind, host(m.clock.value, TERMINAL, 1));
    await until(() => held(m.hub).length === 1, 'the message');
    await d.idle();
    let releaseOld!: () => void;
    m.owners.gate = new Promise<void>((resolve) => (releaseOld = resolve));
    const old = kind.kind.stamp(); // the link before's, held at its owners
    const fresh = await kind.kind.stamp();
    expect(fresh).not.toBeNull();
    let releaseRead!: () => void;
    m.owners.gate = new Promise<void>((resolve) => (releaseRead = resolve));
    const read = kind.kind.read();
    releaseOld();
    expect(await old).toBeNull();
    releaseRead();
    const answer = await read;
    expect(answer?.form === 'streams' && answer.streams.map((s) => s.records.map((r: StoreRecord) => r.envelope.id))).toEqual([[idOf(TERMINAL, 1)]]);
  });
});

describe('acceptance 7, the engine’s word: the kind syncs once a list of it sent on the present link was answered', () => {
  it('is not synced before that answer, is once it came, and is not once the link ended', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const started = m.start();
    const listed = m.hub.hold('list', KIND);
    started.connect();
    expect(started.d.engine.syncs(KIND)).toBe(false);
    m.records.link();
    await listed.reached;
    expect(started.d.engine.syncs(KIND)).toBe(false);
    listed.release();
    await until(() => started.d.engine.syncs(KIND), 'the kind synced');
    started.drop();
    expect(started.d.engine.syncs(KIND)).toBe(false);
  });
});

// The branch review: what lapsed leaves the disk by the journal's own clock, whatever the hub link is.
describe('the journal drops what lapsed with no hub linked', () => {
  const fileOf = (m: Machine, d: ReturnType<Machine['start']>['d']) => {
    const state = d.state.current;
    return join(state.messageJournalDir(state.storeOf()!), journalFileName(PROJECT));
  };

  it('drops a message past its thirty days at the next take, no link named', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = m.start();
    m.take(kind, host(m.clock.value, TERMINAL, 1));
    const file = fileOf(m, d);
    expect(fs.readFileSync(file, 'utf8')).toContain('Report 1.');
    m.clock.value += MESSAGE_KEPT_MS;
    m.take(kind, host(m.clock.value, TERMINAL, 2));
    const text = fs.readFileSync(file, 'utf8');
    expect(text).not.toContain('Report 1.');
    expect(text).toContain('Report 2.');
    expect(m.hub.calls('list')).toEqual([]); // no link was named
  });

  it('drops it on the kind’s own timer, with nothing taken and no link named', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const { kind, d } = m.start(true, 20);
    m.take(kind, host(m.clock.value, TERMINAL, 1));
    const file = fileOf(m, d);
    expect(fs.existsSync(file)).toBe(true);
    m.clock.value += MESSAGE_KEPT_MS;
    await until(() => !fs.existsSync(file), 'the lapsed message gone from the files');
    expect(m.hub.calls('list')).toEqual([]);
    kind.stop();
  });
});

describe('a kind built off (MS2)', () => {
  it('sends nothing to a hub whose welcome does not list `store-waits`, and empties its journal all the same', async () => {
    const hub = new StoreHub();
    hub.readsWaits = false;
    const m = await machine({ hub });
    const state = EndpointState.open(m.stateDir);
    const dir = state.messageJournalDir(state.storeOf()!);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(join(m.stateDir, 'messages'), 0o700);
    fs.writeFileSync(join(dir, journalFileName(PROJECT)), '', { mode: 0o600 });
    const off = m.start(false);
    expect(fs.existsSync(join(m.stateDir, 'messages'))).toBe(false);
    m.records.link();
    off.connect();
    await sleep(100);
    await off.d.idle();
    expect(await off.kind.kind.stamp()).toBeNull();
    expect(await off.kind.kind.read()).toBeNull();
    expect(lists(hub)).toBe(0);
    expect(hub.list(KIND)).toBeNull();
  });

  it('sends a list that says so, the hub drops what it held, and its journal holds no message', async () => {
    const m = await machine();
    m.records.put(seat(TERMINAL));
    const first = await synced(m);
    m.take(first.kind, host(m.clock.value, TERMINAL, 1));
    await until(() => held(m.hub).length === 1, 'the message');
    await first.d.idle();
    await first.stop();
    first.drop();
    const state = first.d.state.current;
    const dir = state.messageJournalDir(state.storeOf()!);
    expect(fs.existsSync(dir)).toBe(true);
    const off = m.start(false);
    expect(fs.existsSync(join(m.stateDir, 'messages'))).toBe(false);
    off.connect();
    await until(() => m.hub.list(KIND)?.status.on === false, 'the list that says off');
    await off.d.idle();
    expect(streamsOf(m.hub)).toEqual([]);
    expect(held(m.hub)).toEqual([]);
    m.take(off.kind, host(m.clock.value, TERMINAL, 2));
    expect(fs.existsSync(join(m.stateDir, 'messages'))).toBe(false);
  });
});
