// RW6, acceptance 4, 5 and 7 as main has them: a message that waits for its machine, over what the machine states, a
// machine this file plays, and the disk of one Mac across runs of the app. Of every case: how often the message entered the
// conversation there, what the person is told, and whether its words are still on this Mac's disk.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { endableClientRef } from '@shared/ipc/client';
import type { AppSessionId } from '@shared/graph/ids';
import type { Intent } from '@shared/ipc/schema/intent';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { SessionStated, Standing } from '@shared/sessions/stated';
import type { Waited, WaitedOutcome } from '@shared/sessions/waited';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { keptDisk, memoryStore, type KeptDisk } from '../../../test/support/kept-memory';
import { createKept, type Kept } from '../keep';
import type { Account } from '../keep/binding';
import { ActTable, type ActHandle, type ActRequest } from '../machines/remote/acts';
import { ownerOf } from '../machines/remote/owner';
import { timingOf } from '../machines/remote/timing';
import { heldOrgSession, type SignedIn } from '../org/session';
import { createStatedSessions, type StatedSessions } from '../sessions/stated';
import { IntentBook } from './book';
import type { IntentStore, KeptIntent } from './store';
import { messagesKept } from './waits';
import { remoteWay } from './ways';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const APP = 'app-1' as AppSessionId;
const TO = addressOf(MINI, APP);
const HOUR = 3600_000;
const ROW = '11111111-1111-4111-8111-111111111111';
const PEERS = ['rl2.executor.machine', 'rl2.stated', 'rl2.feeds', 'rl2.ledger-names', 'rl2.waited-sends'];

const BACK = 'mini is back. Send this now?';
const MOVED = 'The conversation may have moved on since you wrote this';
const LATE = 'Not sent: mini wasn’t back within 24 hours';
const NO_ANSWER = 'Not sent: mini doesn’t answer';
const NO_LONGER = 'Not sent: it no longer waits for mini';
const STANDING = 'Not sent: who can use this session has changed';
const CANT_SAY = 'mini can’t say whether this arrived';

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-27T14:05:00.000Z') }));
afterEach(() => void vi.useRealTimers());
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

/** X: its session, and what its endpoint, services and engine host make of a message that waited, in one step here. */
class Machine {
  entered: string[] = [];
  started = 0;
  lane: 'A' | 'B' = 'B';
  point: { name: string | null; mark: string | null } = { name: 'branch', mark: 'row-1' };
  standing: Standing | null = { yours: true, mark: 'm1' };
  /** What it says instead of taking the message. */
  says: WaitedOutcome | null = null;
  /** The operations that come here are lost on the way, or its answers are. */
  loses: 'nothing' | 'going' | 'coming' = 'nothing';
  waits = true;
  /** Each operation ends with nobody knowing whether it ran. */
  fails = false;
  ledger = 'L1';
  ops = new Map<string, unknown>();
  asked: Waited[] = [];
  history: unknown[] = [];

  stated(): SessionStated {
    return { appSessionId: APP, standing: this.standing, conversation: this.point, ...(this.waits && { waits: true as const }) };
  }
  hear(message: DeviceMessage): Record<string, unknown>[] {
    if (message.t === 'act') {
      const { opId, action, args } = message.action;
      if (action === 'session.history.append') {
        this.history.push(args);
        return [{ t: 'ack', opId, state: 'refused', reason: 'unavailable' }];
      }
      if (action !== 'session.send.waited') throw new Error(`${action} came to the machine`);
      const waited = args as Waited;
      this.asked.push(waited);
      if (this.fails) return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome: { state: 'failed', error: { code: 'internal', message: '' } } }];
      const moved = waited.point.name !== this.point.name || waited.point.mark !== this.point.mark;
      const said: WaitedOutcome =
        this.says ?? (this.standing?.yours !== true || this.standing.mark !== waited.standing ? { outcome: 'not-sent', why: 'standing' } : moved ? { outcome: 'not-sent', why: 'moved' } : { outcome: 'sent', messageUuid: ROW });
      if (said.outcome === 'sent') {
        this.entered.push(waited.text);
        this.point = { name: this.point.name, mark: `row-${this.entered.length + 1}` };
      }
      this.ops.set(opId, { state: 'done', result: said });
      return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome: { state: 'done', result: said } }];
    }
    if (message.t !== 'query') return [];
    const outcome = this.ops.get(message.opId);
    return [{ t: 'queried', opId: message.opId, ...(outcome === undefined ? { state: 'not-received', ledger: this.ledger } : { state: 'done', outcome }) }];
  }
}

/** This Mac's disk: the records, and the words. */
class Disk implements IntentStore {
  text = '[]';
  fails = false;
  gate: Promise<void> | null = null;
  /** The file of the records doesn't read. */
  partial = false;
  readonly kept: KeptDisk = keptDisk();
  load = async () => (this.partial ? [] : (JSON.parse(this.text) as KeptIntent[]));
  /** The next write takes its place, and is said to have failed. */
  lies = false;
  /** `fails` of the next write alone. */
  once = false;
  onSaved: (() => void) | null = null;
  mark: IntentStore['mark'] = null;
  waits = (id: string) => (JSON.parse(this.text) as KeptIntent[]).some((one) => one.id === id && 'wait' in one && (one.stands === 'waits' || one.stands === 'out'));
  save = async (now: () => KeptIntent[]) => {
    const text = JSON.stringify(now());
    if (this.gate !== null) await this.gate;
    if (this.fails) {
      this.fails = !this.once;
      throw new Error('disk full');
    }
    this.text = text;
    this.onSaved?.();
    if (!this.lies) return;
    this.lies = false;
    this.fails = true;
    throw new Error('not synced');
  };
  get words(): string[] {
    return [...this.kept.files.values()].map(({ value }) => (JSON.parse(value.toString()) as { goes: string }).goes);
  }
}

class CutLink extends FakeLink {
  table!: ActTable;
  override act = (request: ActRequest): ActHandle => this.table.act(request, this.ended());
  override requery = (op: Parameters<ActTable['requery']>[0]): ActHandle => this.table.requery(op, this.ended());
}

const signedInAs = (member: string, pub = 'pub-1'): SignedIn =>
  ({ identity: { org: 'org-1', member, device: 'd1' }, view: { head: () => ({ state: { machines: [{ ref: MINI, pub }] } }), certificates: () => ({ certs: [], retirements: [] }) }, stepUp: {} }) as unknown as SignedIn;

class App {
  readonly log: string[] = [];
  readonly link = new CutLink();
  readonly said = new Map<string, Intent>();
  readonly page = endableClientRef(`page-${Math.random()}`);
  readonly session: ReturnType<typeof heldOrgSession>;
  readonly stated: StatedSessions;
  readonly kept: Kept;
  readonly book: IntentBook;
  account: Account = 'in';
  #n = 0;

  constructor(readonly machine: Machine, readonly disk: Disk, up = true, member = 'm1') {
    this.session = heldOrgSession(signedInAs(member));
    this.link.peers = [...PEERS];
    if (!up) this.link.set('down');
    const channel = () => this.link.peerCapabilities() !== null;
    this.link.table = new ActTable({
      machine: MINI,
      signedIn: () => this.session.current(),
      send: (message) => {
        if (!channel()) return false;
        if (this.machine.loses === 'going') return true;
        for (const answer of this.machine.hear(message)) if (this.machine.loses === 'nothing') setTimeout(() => channel() && this.link.table.receive(answer as never), 20);
        return true;
      },
      current: channel,
      peerCapabilities: () => this.link.peerCapabilities(),
      timing: timingOf(),
      now: () => Date.now(),
      log: () => {},
    });
    this.link.answers.set('endpoint.stated', (input) => ({ ok: true, output: { stated: (input.sessions as unknown[]).map(() => this.machine.stated()) } }));
    const remote = () => this.link;
    this.stated = createStatedSessions({ remote, log: () => {} });
    this.kept = createKept({ dir: '/kept', ensure: async () => true, keychain: {} as never, session: this.session, account: () => this.account, loaded: Promise.resolve(), stated: this.stated, remote, onRemote: () => () => {}, now: () => Date.now(), log: () => {}, store: memoryStore(disk.kept) });
    const way = { remote, onRemote: () => () => {}, nameOf: () => 'mini', linked: () => false, now: () => Date.now(), route: async () => ({ ok: false as const, error: { code: 'internal' as const, message: 'an ordinary send' } }), outcome: async () => ({ ok: false as const, error: { code: 'internal' as const, message: '' } }), conversation: () => null, named: () => null };
    this.book = new IntentBook({
      store: disk,
      way: (to) => remoteWay(way, to),
      waits: messagesKept({ kept: this.kept, stated: this.stated, remote, local: LOCAL }),
      changed: (intent) => void this.said.set(intent.id, intent),
      gone: (id) => void this.said.delete(id),
      now: () => Date.now(),
      log: (line) => void this.log.push(line),
    });
    void this.book.start();
    if (up) this.#told();
  }
  #told(): void {
    this.link.table.told({ 'engine-host': this.machine.ledger });
    this.link.tellLedgers({ 'engine-host': this.machine.ledger });
  }
  /** Its session is open in a window here: the feed says what X states of it. */
  async opened(): Promise<this> {
    this.says();
    await pass();
    return this;
  }
  says(): void {
    this.stated.fed(MINI, APP, this.machine.lane, this.machine.stated());
  }
  down(): void {
    this.link.lose();
    this.link.table.onLost();
    this.stated.fed(MINI, APP, this.machine.lane, null);
    this.link.set('down');
  }
  back(): void {
    this.link.set('up');
    this.link.relink();
    this.link.table.onCurrent();
    this.#told();
  }
  quit(): void {
    this.book.stop();
    this.kept.stop();
    this.link.table.close('closed');
  }
  /** A message pressed with X away, in a view that was given `rows`. */
  press(text = 'hello', rows: string[] | null = ['row-0', 'row-1'], conversation: string | null = null): string {
    const id = `00000000-0000-4000-8000-${String(++this.#n).padStart(12, '0')}`;
    this.book.begin({ id, to: TO, pressedAt: Date.now(), conversation, draft: null, stored: false, after: false, files: false, text, doc: conversation === null ? { text } : { from: 'box', doc: { type: 'doc' } }, rows }, this.page);
    return id;
  }
  wait = (id: string, goes = 'hello') => this.book.wait(id, this.said.get(id)?.press ?? 0, goes);
  cancel = (id: string) => this.book.cancel(id, this.said.get(id)?.press ?? 0);
  edit = (id: string) => this.book.close(id, this.said.get(id)?.press ?? 0, 'edit', this.page);
  stands(id: string): string | undefined {
    const intent = this.said.get(id);
    return intent?.why ?? intent?.stands;
  }
}

async function running({ lane = 'B' as 'A' | 'B' } = {}) {
  const machine = new Machine();
  machine.lane = lane;
  const disk = new Disk();
  const app = await new App(machine, disk).opened();
  return { machine, disk, app, reopen: (up = false, member?: string) => new App(machine, disk, up, member) };
}
/** One message waiting for X, which is away. */
async function waiting(options: { lane?: 'A' | 'B'; rows?: string[] | null } = {}) {
  const all = await running(options);
  all.app.down();
  const id = all.app.press('hello', options.rows);
  await pass();
  expect(await all.app.wait(id)).toBe(true);
  await pass(HOUR);
  return { ...all, id };
}

/** The next run, started with X away: the last one kept a copy of the conversation, as its machine's word let it. */
async function reopened(options: { lane?: 'A' | 'B' } = {}) {
  const l = await running(options);
  await l.app.kept.store.put({ kind: 'copy', machine: MINI, session: APP, lane: options.lane ?? 'B', id: '' }, l.app.kept.under(MINI, APP)!, Buffer.from('{}'));
  l.app.quit();
  const app = l.reopen();
  await pass();
  return { ...l, app };
}

describe('after a start with X away, over the copy of the conversation', () => {
  it('the first inventory finishes after sign-in and the press, with no channel to announce it', async () => {
    const { app, disk, reopen } = await reopened();
    app.quit();
    const inventory = pending<void>();
    disk.kept.inventory = inventory.promise;
    const next = reopen();
    await pass();
    const id = next.press('hello', null);
    await pass();
    expect(next.said.get(id)?.waitable).toBe(false);
    inventory.resolve();
    await pass();
    expect(next.said.get(id)?.waitable).toBe(true);
    expect(await next.wait(id)).toBe(true);
  });

  it('the words of a cancelled message come back after the inventory and the account', async () => {
    const { app, disk, reopen } = await reopened();
    const id = app.press();
    await pass();
    expect(await app.wait(id)).toBe(true);
    expect(await app.cancel(id)).toBe(true);
    app.quit();
    const read = pending<void>();
    disk.kept.gate = read.promise;
    const next = reopen();
    await pass();
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', text: null, waitable: false });
    read.resolve();
    await pass();
    expect(next.said.get(id)).toMatchObject({ text: 'hello', waitable: true });
    expect(await next.wait(id)).toBe(true);
  });

  it('a fresh draft read supplies the words a record was missing, but a partial message cannot wait', async () => {
    const { app, disk, reopen } = await reopened();
    const id = app.press();
    await pass();
    expect(await app.wait(id)).toBe(true);
    expect(await app.cancel(id)).toBe(true);
    app.book.words(id, { draft: 'v1' });
    await pass();
    app.quit();
    const read = pending<void>();
    disk.kept.gate = read.promise;
    const next = reopen();
    await pass();
    next.book.words(id, { of: 'v1', text: 'hello' });
    await pass();
    expect(next.said.get(id)).toMatchObject({ text: 'hello', waitable: true });
    next.book.words(id, { less: true });
    read.resolve();
    await pass();
    expect(next.said.get(id)?.waitable).toBe(false);
    expect(await next.wait(id)).toBe(false);
  });

  it.each(['A', 'B'] as const)('a message waits under what the copy was kept under, and asks when X is back (%s)', async (lane) => {
    const { app, machine, disk, reopen } = await reopened({ lane });
    const id = app.press('hello', null);
    await pass();
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: NO_ANSWER, waitable: true });
    expect(await app.wait(id)).toBe(true);
    expect(app.said.get(id)).toMatchObject({ stands: 'waits' });
    app.quit();
    const next = reopen();
    await pass();
    expect(next.said.get(id)).toMatchObject({ stands: 'waits' });
    next.back();
    await pass(1_000);
    expect(next.stands(id)).toBe(BACK);
    expect(machine.entered).toEqual([]);
    expect([...disk.kept.files.values()].map(({ header }) => header.kind).sort()).toEqual(['copy', 'message']);
  });

  it('X says that it is another’s too: the words are off the disk, and nothing went', async () => {
    const { app, machine, disk } = await reopened();
    const id = app.press('hello', null);
    await pass();
    expect(await app.wait(id)).toBe(true);
    machine.standing = { yours: true, mark: 'm2' }; // it was shared meanwhile, and is the person's alone again
    app.back();
    await pass(1_000);
    expect(app.stands(id)).toBe(STANDING);
    expect([machine.entered, disk.kept.files.size]).toEqual([[], 0]);
  });

  it.each<[string, (l: Awaited<ReturnType<typeof reopened>>) => void | Promise<void>]>([
    ['there is no copy', async ({ app }) => void (await app.kept.store.drop(() => true))],
    ['X has said since that it can’t tell', ({ app, machine }) => { machine.standing = null; app.says(); app.down(); }],
    ['nobody knows yet who is signed in', ({ app }) => void (app.account = 'unread')],
  ])('is not offered where %s', async (_what, so) => {
    const l = await reopened();
    await so(l);
    const id = l.app.press('hello', null);
    await pass();
    expect(l.app.said.get(id)).toMatchObject({ stands: 'not-sent', waitable: false });
    expect(await l.app.wait(id)).toBe(false);
  });

  it('is offered no more once the copy made room for others', async () => {
    const { app } = await reopened();
    const id = app.press('hello', null);
    await pass();
    expect(app.said.get(id)).toMatchObject({ waitable: true });
    await app.kept.store.drop(({ kind }) => kind === 'copy');
    await pass();
    expect(app.said.get(id)).toMatchObject({ waitable: false });
  });

  it('nor to another person, whose start deletes the copy', async () => {
    const l = await reopened();
    l.app.quit();
    const app = l.reopen(false, 'm2');
    await pass();
    const id = app.press('hello', null);
    await pass();
    expect(app.said.get(id)).toMatchObject({ waitable: false });
    expect(l.disk.kept.files.size).toBe(0);
  });
});

describe('“Send when X is back”', () => {
  it('one shared Keychain check retries a transient no without another press, and rechecks whose session it is', async () => {
    const { app, disk, machine } = await running();
    app.down();
    disk.kept.keychain = 'locked';
    const usable = vi.spyOn(app.kept.store, 'usable');
    const id = app.press();
    const second = app.press();
    await pass();
    expect(usable).toHaveBeenCalledTimes(1);
    expect(app.said.get(id)?.waitable).toBe(false);
    const probe = pending<boolean>();
    usable.mockReturnValueOnce(probe.promise);
    await pass(60_000);
    expect(usable).toHaveBeenCalledTimes(2);
    machine.standing = { yours: false, mark: null };
    app.says();
    disk.kept.keychain = 'open';
    probe.resolve(true);
    await pass();
    expect(app.said.get(id)?.waitable).toBe(false);
    expect(await app.wait(id)).toBe(false);
    machine.standing = { yours: true, mark: 'm2' };
    app.says();
    expect([id, second].map((one) => app.said.get(one)?.waitable)).toEqual([true, true]);
    expect(await app.wait(id)).toBe(true);
  });

  it('unlock rechecks a no even when the probe is still answering', async () => {
    const { app, disk } = await running();
    app.down();
    disk.kept.keychain = 'locked';
    const probe = pending<boolean>();
    vi.spyOn(app.kept.store, 'usable').mockReturnValueOnce(probe.promise);
    const id = app.press();
    await pass();
    expect(app.said.get(id)?.waitable).toBe(false);
    disk.kept.keychain = 'open';
    app.book.unlocked();
    probe.resolve(false);
    await pass();
    expect(app.said.get(id)?.waitable).toBe(true);
  });

  it('a locked read of a cancelled line is retried even with X still away', async () => {
    const { app, disk, reopen } = await reopened();
    const id = app.press();
    await pass();
    expect(await app.wait(id)).toBe(true);
    expect(await app.cancel(id)).toBe(true);
    app.quit();
    disk.kept.keychain = 'locked';
    const next = reopen();
    await pass();
    expect(next.said.get(id)).toMatchObject({ text: null, waitable: false });
    disk.kept.keychain = 'open';
    await pass(61_000);
    expect(next.said.get(id)).toMatchObject({ text: 'hello', waitable: true });
  });

  it('does not keep asking about a dismissed line', async () => {
    const { app, disk } = await running();
    app.down();
    disk.kept.keychain = 'locked';
    const usable = vi.spyOn(app.kept.store, 'usable');
    const id = app.press();
    await pass();
    expect(await app.edit(id)).toBe(true);
    usable.mockClear();
    await pass(120_000);
    expect(usable).not.toHaveBeenCalled();
  });

  it('read access returning is not fresh evidence that the session is still mine alone', async () => {
    const { app, disk } = await running();
    const owner = ownerOf(app.link);
    const view = owner.view({ session: APP, first: () => true, changed: () => {} });
    view.revoke(true);
    owner.unbar(APP);
    app.down();
    const id = app.press();
    await pass();
    expect(app.said.get(id)?.waitable).toBe(false);
    expect(await app.wait(id)).toBe(false);
    expect(disk.words).toEqual([]);
    app.says();
    await pass();
    expect(app.said.get(id)?.waitable).toBe(true);
  });

  it('access moves while there is nothing yet on disk to follow for the machine', async () => {
    const { app } = await running();
    const owner = ownerOf(app.link);
    const view = owner.view({ session: APP, first: () => true, changed: () => {} });
    app.down();
    const id = app.press();
    await pass();
    expect(app.said.get(id)?.waitable).toBe(true);
    view.revoke(true);
    expect(app.said.get(id)?.waitable).toBe(false);
    expect(await app.wait(id)).toBe(false);
    app.says(); // a fresh positive statement is not enough while access is still closed
    expect(app.said.get(id)?.waitable).toBe(false);
    owner.unbar(APP);
    expect(app.said.get(id)?.waitable).toBe(true);
  });

  it('logs the changed condition alone, not the words, the account, the address or the refusal text', async () => {
    const { app, machine } = await running();
    app.down();
    app.account = 'unread';
    const id = app.press('secret /path');
    await pass();
    app.account = 'in';
    machine.standing = { yours: false, mark: null };
    app.says();
    app.says();
    app.book.end(id, 1, { is: 'not-sent', why: 'secret /path', code: 'private' }, app.page);
    expect(app.log).toEqual(['wait: account-unread', 'wait: not-exclusive', 'wait: other-refusal']);
  });

  it('is offered once X can’t be reached and the Keychain answered, and the message then says until when it waits', async () => {
    const { app } = await running();
    app.down();
    const id = app.press();
    await pass();
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: NO_ANSWER, waitable: true });
    expect(await app.wait(id)).toBe(true);
    expect(app.said.get(id)).toMatchObject({ stands: 'waits', until: Date.now() + 24 * HOUR, why: null });
  });

  it.each<[string, (l: Awaited<ReturnType<typeof running>>) => void]>([
    ['its session is another’s too', ({ machine }) => (machine.standing = { yours: false, mark: null })],
    ['X can’t say whose it is', ({ machine }) => (machine.standing = null)],
    ['its engine host is an older one', ({ machine }) => (machine.waits = false)],
    ['the Keychain can’t be used', ({ disk }) => (disk.kept.keychain = 'locked')],
  ])('is not offered where %s', async (_what, so) => {
    const l = await running();
    so(l);
    l.app.says();
    l.app.down();
    const id = l.app.press();
    await pass(1_000);
    expect(l.app.said.get(id)).toMatchObject({ stands: 'not-sent', waitable: false });
    expect(await l.app.wait(id)).toBe(false);
    expect(l.disk.words).toEqual([]);
  });

  it('leaves the message not sent where its words couldn’t be kept', async () => {
    const { app, disk } = await running();
    app.down();
    const id = app.press();
    await pass();
    disk.kept.refuses = true;
    expect(await app.wait(id)).toBe(false);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: 'Not sent: this Mac couldn’t keep it', text: 'hello' });
  });

  it('never has a file of the records say what the message says', async () => {
    const { disk } = await waiting();
    expect(disk.text).toContain('"waits"');
    expect(disk.text).not.toContain('hello');
  });
});

describe('X is back (acceptance 4)', () => {
  it.each(['sent', 'indented', 'refused', 'paste'])('a plain composer prompt enters history only on confirmation, never delaying the send (%s)', async (what) => {
    const { app, machine } = await running();
    app.link.peers.push('rl2.prompt-history');
    app.down();
    const id = app.press(what === 'paste' ? 'look [Pasted text #1]' : 'hello', undefined, 'original');
    await pass();
    const goes = what === 'indented' ? '  hello' : 'hello';
    expect(await app.wait(id, what === 'paste' ? 'look <pasted_content>body</pasted_content>' : goes)).toBe(true);
    if (what === 'refused') machine.says = { outcome: 'not-sent', why: 'moved' };
    app.back();
    await pass(10);
    expect(machine.history).toEqual([]);
    await pass(1_000);
    expect(app.stands(id)).toBe(what === 'refused' ? MOVED : 'landed');
    expect(machine.history).toEqual(what === 'sent' || what === 'indented' ? [{ appSessionId: APP, conversation: 'original', display: goes, pastedContents: {} }] : []);
  });

  it('and nothing happened there: it goes once, into that conversation, and its words are off the disk', async () => {
    const { app, machine, disk, id } = await waiting();
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual(['hello']);
    expect(machine.asked).toEqual([{ appSessionId: APP, text: 'hello', point: { name: 'branch', mark: 'row-1' }, standing: 'm1', until: expect.any(Number) }]);
    expect(app.said.get(id)).toMatchObject({ stands: 'landed', messageUuid: ROW, back: false });
    expect(disk.words).toEqual([]);
  });

  it('after the app was quit and opened again, with no tab open: it goes once', async () => {
    const { app, machine, reopen, id } = await waiting();
    app.quit();
    await pass(HOUR);
    const next = reopen();
    await pass(HOUR);
    expect(next.said.get(id)).toMatchObject({ stands: 'waits', text: 'hello' });
    next.back();
    await pass(1_000);
    expect(machine.entered).toEqual(['hello']);
    expect(next.stands(id)).toBe('landed');
  });

  it.each<[string, (m: Machine) => void, string]>([
    ['a turn ran', (m) => (m.point = { name: 'branch', mark: 'row-9' }), MOVED],
    ['it was cleared or rewound', (m) => (m.point = { name: 'other', mark: 'row-1' }), MOVED],
    ['someone stopped it', (m) => (m.says = { outcome: 'not-sent', why: 'stopped' }), 'The session was stopped on mini. Send this now?'],
    ['it can’t be started', (m) => (m.says = { outcome: 'not-sent', why: 'start' }), 'mini couldn’t start the session. Send this now?'],
    ['its engine host went back to an older one', (m) => (m.waits = false), BACK],
  ])('and %s: nothing is sent, and the person is asked, also once it could go', async (_what, so, why) => {
    const { app, machine, disk, id } = await waiting();
    so(machine);
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
    expect(app.said.get(id)).toMatchObject({ stands: 'asks', why, back: true, text: 'hello' });
    expect(disk.words).toEqual(['hello']);
    // away and back, now as it was: what came back to the person is never sent by itself
    Object.assign(machine, { says: null, waits: true, point: { name: 'branch', mark: 'row-1' } });
    app.down();
    await pass(60_000);
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
    expect(app.said.get(id)?.stands).toBe('asks');
  });

  it('after more than 24 h: it was over at its time, though this Mac slept past it', async () => {
    const { app, machine, disk, id } = await waiting();
    vi.setSystemTime(Date.now() + 24 * HOUR); // no timer ran meanwhile
    app.back();
    await pass(1_000);
    expect(machine.asked).toEqual([]);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: LATE, back: true, text: 'hello' });
    expect(disk.words).toEqual(['hello']);
  });

  it('and it was written while a turn ran, or its view hadn’t the last row: X is asked nothing, the person is', async () => {
    const { app, machine, id } = await waiting({ rows: ['row-0'] });
    app.back();
    await pass(60_000);
    expect(machine.asked).toEqual([]);
    expect(app.stands(id)).toBe(BACK);
  });

  it('a terminal’s session: it only ever asks', async () => {
    const { app, machine, id } = await waiting({ lane: 'A' });
    app.back();
    await pass(60_000);
    expect(app.stands(id)).toBe(BACK);
    app.down();
    await pass(60_000);
    expect(app.said.get(id)).toMatchObject({ stands: 'waits', why: null });
    app.back();
    await pass(60_000);
    expect(app.stands(id)).toBe(BACK);
    expect(machine.asked).toEqual([]);
  });

  it('three for one conversation: the first goes, the others ask', async () => {
    const { app, machine } = await running();
    app.down();
    const ids = [app.press('one')];
    for (const text of ['two', 'three']) {
      await pass(10);
      ids.push(app.press(text));
    }
    await pass();
    for (const [i, id] of [...ids.entries()].reverse()) expect(await app.wait(id, ['one', 'two', 'three'][i]!)).toBe(true); // however late it was chosen
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual(['one']);
    expect(ids.map((id) => app.stands(id))).toEqual(['landed', MOVED, MOVED]);
  });

  it('three, and nobody can say what became of the first: the others ask all the same, though nothing moved there', async () => {
    const { app, machine } = await running();
    app.down();
    const ids = ['one', 'two', 'three'].map((text) => app.press(text));
    await pass();
    for (const [i, id] of ids.entries()) expect(await app.wait(id, ['one', 'two', 'three'][i]!)).toBe(true);
    machine.fails = true;
    app.back();
    await pass(5 * 60_000);
    expect(machine.asked.map(({ text }) => text)).toEqual(['one']);
    expect(ids.map((id) => app.said.get(id)?.stands)).toEqual(['unknown', 'asks', 'asks']);
  });

  it('the connection is another by the time the words were read: nothing goes before X has spoken on that one', async () => {
    const { app, machine, disk, reopen } = await waiting();
    app.quit();
    disk.kept.keychain = 'locked';
    const next = reopen(true);
    await pass(10_000);
    disk.kept.keychain = 'open';
    let free!: () => void;
    disk.kept.gate = new Promise((resolve) => (free = resolve));
    await pass(60_000); // it is being read now, to go
    next.down();
    next.link.answers.set('endpoint.stated', () => ({ ok: false, error: { code: 'unavailable' } }));
    next.back();
    free();
    await pass(10_000);
    expect(machine.asked).toEqual([]);
  });

  it('nothing goes before X has said whose the session is, and what its ledger is called', async () => {
    const { app, machine, id } = await waiting();
    app.link.answers.set('endpoint.stated', () => ({ ok: false, error: { code: 'unavailable' } }));
    app.back();
    await pass(10_000);
    expect(machine.asked).toEqual([]);
    expect(app.stands(id)).toBe('waits');
    app.link.answers.set('endpoint.stated', () => ({ ok: true, output: { stated: [machine.stated()] } }));
    await pass(2 * 60_000);
    expect(machine.entered).toEqual(['hello']);
  });
});

describe('the connection or X fails as it goes', () => {
  it('the operation never came: X’s ledger proves it, and it is tried again, once', async () => {
    const { app, machine, id } = await waiting();
    machine.loses = 'going';
    app.back();
    await pass(1_000);
    expect(app.said.get(id)?.stands).toBe('out');
    app.down();
    machine.loses = 'nothing';
    await pass(60_000);
    app.back();
    await pass(60_000);
    expect(machine.entered).toEqual(['hello']);
    expect(app.stands(id)).toBe('landed');
  });

  it('it went and the answer was lost, and the app quit: the next run hears that it went, and sends nothing', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.loses = 'coming';
    app.back();
    await pass(1_000);
    app.quit();
    machine.loses = 'nothing';
    const next = reopen(true);
    await pass(60_000);
    expect(machine.entered).toEqual(['hello']);
    expect(next.stands(id)).toBe('landed');
    expect(disk.words).toEqual([]);
  });

  it('X’s ledger is another one: nobody can say, nothing goes again, and the words are here', async () => {
    const { app, machine, id } = await waiting();
    machine.loses = 'going';
    app.back();
    await pass(1_000);
    app.down();
    machine.loses = 'nothing';
    machine.ledger = 'L2';
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
    expect(app.said.get(id)).toMatchObject({ stands: 'unknown', why: CANT_SAY, text: 'hello' });
  });

  it('X couldn’t decide just then: it is tried again a little later each time, and goes', async () => {
    const { app, machine, id } = await waiting();
    machine.says = { outcome: 'not-sent', why: 'again' };
    app.back();
    await pass(10_000);
    const tries = machine.asked.length;
    expect(tries).toBeGreaterThan(2);
    await pass(10 * 60_000);
    expect(machine.asked.length).toBeLessThan(tries + 15);
    machine.says = null;
    await pass(60_000);
    expect(machine.entered).toEqual(['hello']);
    expect(app.stands(id)).toBe('landed');
  });
});

describe('Cancel and Edit against going out (acceptance 5)', () => {
  it('Cancel before X is back: it never goes, in this run or the next, and keeps its words', async () => {
    const { app, machine, reopen, id } = await waiting();
    expect(await app.cancel(id)).toBe(true);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: NO_LONGER, text: 'hello', back: false });
    app.quit();
    const next = reopen(true);
    await pass(60_000);
    expect(machine.asked).toEqual([]);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', why: NO_LONGER, text: 'hello' });
  });

  it('Cancel while its record is being written as it goes: Cancel wins, and nothing left', async () => {
    const { app, machine, disk, id } = await waiting();
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    app.back();
    await pass(10);
    const won = app.cancel(id);
    free();
    disk.gate = null;
    await pass(60_000);
    expect(await won).toBe(true);
    expect(machine.asked).toEqual([]);
    expect(app.stands(id)).toBe(NO_LONGER);
  });

  it('Cancel after a copy went: it lost, and is told so', async () => {
    const { app, machine, id } = await waiting();
    app.back();
    await pass(10);
    expect(machine.entered).toEqual(['hello']);
    expect(await app.cancel(id)).toBe(false);
    await pass(100);
    expect(app.stands(id)).toBe('landed');
  });

  it('Cancel that the disk refuses: a crash right after sends nothing, for the words are off it', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    disk.fails = true;
    expect(await app.cancel(id)).toBe(true);
    expect(app.book.lost().messages).toBe(1); // in memory alone: a quit asks
    disk.fails = false;
    const next = reopen(true); // the first run died without another word
    await pass(5 * 60_000);
    expect(machine.asked).toEqual([]);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', text: null });
  });

  it('Cancel that neither the record nor the words can take: it says so, and the message waits as before', async () => {
    const { app, disk, id } = await waiting();
    disk.fails = disk.kept.stuck = true;
    expect(await app.cancel(id)).toBe('unsaved');
    expect(app.said.get(id)).toMatchObject({ stands: 'waits', why: null });
    disk.fails = disk.kept.stuck = false;
    expect(await app.cancel(id)).toBe(true);
    expect(app.stands(id)).toBe(NO_LONGER);
  });

  it('Cancel that the disk refuses, of words that can’t be read now: they are not deleted unseen', async () => {
    const { app, disk, reopen, id } = await waiting();
    app.quit();
    disk.kept.keychain = 'locked';
    const next = reopen();
    await pass(1_000);
    disk.fails = true;
    expect(await next.cancel(id)).toBe('unsaved');
    expect(disk.words).toEqual(['hello']);
    expect(next.said.get(id)?.stands).toBe('waits');
  });

  it('it asks, and the disk refused that: no later run sends it by itself', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.says = { outcome: 'not-sent', why: 'moved' };
    app.back();
    disk.fails = false;
    await pass(10);
    disk.fails = true;
    await pass(1_000);
    expect(app.stands(id)).toBe(MOVED);
    expect(app.book.lost().messages).toBe(1);
    machine.says = null;
    disk.fails = false;
    reopen(true); // the first run died
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
  });

  it('chosen again after a Cancel, and the disk refuses that: the words that were safe are still on it', async () => {
    const { app, disk, reopen, id } = await waiting();
    expect(await app.cancel(id)).toBe(true);
    disk.fails = true;
    expect(await app.wait(id)).toBe(false);
    expect(app.said.get(id)?.stands).toBe('not-sent');
    const next = reopen(); // the first run died
    await pass(1_000);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
  });

  it('chosen again, and what was refused is on the disk all the same: no later run sends it', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    expect(await app.cancel(id)).toBe(true);
    disk.lies = true;
    expect(await app.wait(id)).toBe(false);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
    expect(app.book.lost().messages).toBe(1); // in memory alone: a quit asks
    disk.fails = false;
    reopen(true); // the first run died
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
  });

  it('chosen for the first time, and refused though it is there, words that can’t be deleted and all: it waits', async () => {
    const { app, disk } = await running();
    app.down();
    const id = app.press();
    await pass();
    disk.lies = disk.kept.stuck = true;
    expect(await app.wait(id)).toBe(true);
    expect(app.said.get(id)).toMatchObject({ stands: 'waits', why: null });
  });

  it('Cancel as it is on its way, and only the first of the two writes gets to the disk: no later run sends it', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    app.back();
    await pass(10);
    expect(app.said.get(id)?.stands).toBe('out');
    const won = app.cancel(id);
    disk.onSaved = () => (disk.fails = true);
    disk.gate = null;
    free();
    await pass(100);
    expect(await won).toBe(true);
    disk.onSaved = null;
    disk.fails = false;
    reopen(true); // the first run died
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
  });

  it('chosen for the first time, and one write is refused: the disk has nothing of it, as before', async () => {
    const { app, disk } = await running();
    app.down();
    const id = app.press();
    await pass();
    disk.fails = true;
    disk.once = true;
    expect(await app.wait(id)).toBe(false);
    await pass(100);
    expect([disk.text, disk.words]).toEqual(['[]', []]);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
  });

  it.each(['at once', 'after a Cancel'])('Edit %s whose write is refused, so its words are in memory alone: they come back if its window ends before they are in its box', async (when) => {
    const { app, disk, id } = await waiting();
    disk.fails = true;
    if (when !== 'at once') expect(await app.cancel(id)).toBe(true);
    expect(await app.edit(id)).toBe(true);
    expect(app.said.get(id)).toBeUndefined();
    app.page.end();
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
  });

  it('Edit, and its window ends before that was written: the line and its words stay', async () => {
    const { app, disk, id } = await waiting();
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    const won = app.edit(id);
    app.page.end();
    disk.gate = null;
    disk.fails = true;
    free();
    await pass(100);
    expect(await won).toBe(false);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
  });

  it('a person’s word on what main just said waits until that is written', async () => {
    const { app, disk, id } = await waiting({ lane: 'A' });
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    app.back();
    await pass(100);
    expect(app.stands(id)).toBe(BACK);
    const won = app.book.written(id).then(() => app.edit(id));
    disk.gate = null;
    free();
    await pass(100);
    expect(await won).toBe(true);
  });

  it('X is away again while the disk is refusing that it asks: its words are with it still, and it doesn’t wait with none', async () => {
    const { app, machine, disk, id } = await waiting({ lane: 'A' });
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    app.back();
    await pass(100);
    expect(app.stands(id)).toBe(BACK);
    app.down();
    await pass(100);
    disk.fails = true;
    free();
    disk.gate = null;
    await pass(1_000);
    expect(app.said.get(id)).toMatchObject({ stands: 'asks', text: 'hello', until: null });
    expect(app.book.lost().messages).toBe(1);
    expect(machine.asked).toEqual([]);
  });

  it('a record the disk refused is written once it takes it', async () => {
    const { app, disk, id } = await waiting();
    disk.fails = true;
    await app.cancel(id);
    disk.fails = false;
    await pass(10_000);
    expect((JSON.parse(disk.text) as KeptIntent[]).find((one) => one.id === id)).toBeUndefined();
  });

  it('Edit pressed as its record is being written to go: Edit wins, and nothing left', async () => {
    const { app, machine, disk, id } = await waiting();
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    app.back();
    await pass(10);
    expect(app.said.get(id)?.stands).toBe('out');
    const won = app.edit(id);
    free();
    disk.gate = null;
    await pass(60_000);
    expect(await won).toBe(true);
    expect(machine.asked).toEqual([]);
  });

  it('a quit while the choice is still being written: the words are nowhere yet, so it asks', async () => {
    const { app, disk } = await running();
    app.down();
    const id = app.press();
    await pass();
    let free!: () => void;
    disk.gate = new Promise((resolve) => (free = resolve));
    const won = app.wait(id);
    await pass(10);
    expect(app.book.lost().messages).toBe(1);
    free();
    expect(await won).toBe(true);
    expect(app.book.lost().messages).toBe(0);
  });

  it('one that nobody could speak for, pressed again as the app quits: the next run still says that it may be there', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.fails = true;
    app.back();
    await pass(1_000);
    expect(app.stands(id)).toBe(CANT_SAY);
    app.book.again(id, app.said.get(id)!.press, Date.now(), null, app.page);
    app.book.words(id, { draft: 'v1' }); // a write of the whole book
    await pass(10);
    app.quit();
    const next = reopen();
    await pass(10);
    expect(next.said.get(id)).toMatchObject({ stands: 'unknown', why: CANT_SAY });
    expect(disk.words).toEqual(['hello']);
  });

  it('Edit: the words stay on the disk until the box has them, and come back if the window dies first', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    expect(await app.edit(id)).toBe(true);
    expect(app.said.has(id)).toBe(false);
    expect(app.book.list()).toEqual([]);
    expect(disk.words).toEqual(['hello']);
    app.quit();
    const next = reopen(true);
    await pass(60_000);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'hello' });
    expect(machine.asked).toEqual([]);
    expect(await next.edit(id)).toBe(true);
    next.book.boxed(id);
    await pass();
    expect(disk.words).toEqual([]);
    expect(next.said.has(id)).toBe(false);
  });
});

describe('what this Mac keeps, and what takes it away (acceptance 7)', () => {
  const says = (app: App, machine: Machine, standing: Standing) => {
    machine.standing = standing;
    app.back();
  };
  it.each<[string, (l: { app: App; machine: Machine }) => void]>([
    ['the session was shared', ({ app, machine }) => says(app, machine, { yours: false, mark: null })],
    ['it was shared and taken back while this Mac was away', ({ app, machine }) => says(app, machine, { yours: true, mark: 'm2' })],
    ['X was enrolled anew', ({ app }) => app.session.set(signedInAs('m1', 'pub-2'))],
  ])('%s: the words are off the disk at once, nothing goes, and the person has them still', async (_what, so) => {
    const { app, machine, disk, id } = await waiting();
    so({ app, machine });
    await pass(1_000);
    expect(disk.words).toEqual([]);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', why: STANDING, back: true, text: 'hello' });
    app.back();
    await pass(5 * 60_000);
    expect(machine.entered).toEqual([]);
    expect(app.book.lost().messages).toBe(1);
  });

  it.each<[string, (app: App) => void]>([
    ['the person signed out', (app) => ((app.account = 'out'), app.session.set(null))],
    ['another person signed in', (app) => app.session.set(signedInAs('m2'))],
  ])('%s: the words and the record are gone', async (_what, so) => {
    const { app, machine, disk, id } = await waiting();
    so(app);
    await pass();
    expect(disk.words).toEqual([]);
    expect(app.said.has(id)).toBe(false);
    expect(JSON.parse(disk.text)).toEqual([]);
    app.back();
    await pass(60_000);
    expect(machine.asked).toEqual([]);
  });

  it('another person signs in after its words were deleted: what may have left is known still, and says nothing', async () => {
    const { app, machine, disk, id } = await waiting();
    machine.loses = 'coming';
    app.back();
    await pass(1_000);
    app.down();
    machine.standing = { yours: false, mark: null };
    app.back();
    await pass(100);
    expect(disk.words).toEqual([]);
    app.session.set(signedInAs('m2'));
    await pass(10);
    expect(app.said.get(id)).toMatchObject({ stands: 'out', text: null, doc: null });
  });

  it('another person is signed in at the start: nothing of it is shown to them, and it is gone', async () => {
    const { app, disk, reopen, id } = await waiting();
    app.quit();
    const next = reopen(false, 'm2');
    const shown: unknown[] = [];
    for (let i = 0; i < 20; i += 1) {
      shown.push(next.said.get(id)?.text ?? null);
      await pass(1);
    }
    expect(new Set(shown)).toEqual(new Set([null]));
    expect(disk.words).toEqual([]);
    expect(next.said.has(id)).toBe(false);
  });

  it('its words went with its person, and the app ended before it wrote that down: the next one sees nothing of it', async () => {
    const { app, disk, reopen, id } = await waiting();
    app.quit();
    disk.kept.files.clear();
    const next = reopen(false, 'm2');
    await pass(1_000);
    expect(next.said.get(id)).toBeUndefined();
    expect(disk.text).toBe('[]');
  });

  it('nobody can keep a message on what X said to somebody else', async () => {
    const { app } = await running();
    app.down();
    app.session.set(signedInAs('m2'));
    const id = app.press();
    await pass(10);
    expect(app.said.get(id)?.waitable).toBe(false);
  });

  it('a known revocation wins while the account is unread, even if read access returns before it resolves', async () => {
    const { app, disk, id, machine } = await waiting();
    const owner = ownerOf(app.link);
    const view = owner.view({ session: APP, first: () => true, changed: () => {} });
    app.account = 'unread';
    app.session.changed();
    expect(disk.words).toEqual(['hello']);
    view.revoke(true);
    owner.unbar(APP);
    app.account = 'in';
    app.session.changed();
    app.back();
    await pass(1_000);
    expect(machine.entered).toEqual([]);
    expect(disk.words).toEqual([]);
    expect(app.stands(id)).toBe(STANDING);
  });

  it('X ended this Mac’s access to it altogether: the words are off the disk', async () => {
    const { app, disk, id } = await waiting();
    app.link.end('removed');
    await pass(10);
    expect(disk.words).toEqual([]);
    expect(app.stands(id)).toBe(STANDING);
  });

  it('its time ran out while the app was closed: the next run says so, with its words', async () => {
    const { app, reopen, id } = await waiting();
    app.quit();
    await pass(25 * HOUR);
    const next = reopen();
    await pass(1_000);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', why: LATE, text: 'hello' });
  });

  it('the file of the records doesn’t read: the words are kept, and it is said that nobody knows', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    app.quit();
    disk.partial = true;
    const next = reopen(true);
    await pass(5 * 60_000);
    expect(next.said.get(id)).toMatchObject({ stands: 'unknown', why: CANT_SAY, text: 'hello', to: TO });
    expect(disk.words).toEqual(['hello']);
    expect(machine.asked).toEqual([]);
  });

  it('of one that may have left only the plain record reads: its words are with it again', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.loses = 'coming';
    app.back();
    await pass(1_000);
    app.quit();
    const [{ wait: _wait, ...plain }] = JSON.parse(disk.text) as [KeptIntent & { wait: unknown }];
    void _wait;
    disk.text = JSON.stringify([plain]);
    disk.partial = true;
    disk.load = async () => JSON.parse(disk.text) as KeptIntent[];
    const next = reopen();
    await pass(1_000);
    expect(next.said.get(id)).toMatchObject({ stands: 'out', text: 'hello' });
    expect(disk.words).toEqual(['hello']);
    next.quit();
    // and what X says of it then is of a message with its words, though it says so before they were found
    const [op] = machine.ops.keys();
    machine.ops.set(op!, { state: 'done', result: { outcome: 'not-sent', why: 'moved' } });
    machine.loses = 'nothing';
    disk.text = JSON.stringify([plain]);
    const last = reopen(true);
    await pass(1_000);
    expect(last.said.get(id)).toMatchObject({ stands: 'asks', why: MOVED, text: 'hello' });
  });

  it('a message that may have left is never made sendable by a deletion', async () => {
    const { app, machine, disk, id } = await waiting();
    machine.loses = 'coming';
    app.back();
    await pass(1_000);
    app.down();
    machine.standing = { yours: false, mark: null };
    app.back(); // X says who can use it has changed; what became of the message it hasn't said yet
    await pass(100);
    expect(disk.words).toEqual([]);
    expect(app.said.get(id)?.stands).toBe('out');
    machine.loses = 'nothing';
    app.down();
    app.back();
    await pass(1_000);
    expect(app.stands(id)).toBe('landed');
    expect(machine.entered).toHaveLength(1);
  });

  it('X can’t tell whose it is for a moment: nothing goes, nothing is deleted, and it goes once X can', async () => {
    const { app, machine, disk, id } = await waiting();
    machine.standing = null;
    app.back();
    await pass(10_000);
    expect(machine.asked).toEqual([]);
    expect(disk.words).toEqual(['hello']);
    machine.standing = { yours: true, mark: 'm1' };
    await pass(2 * 60_000);
    expect(app.stands(id)).toBe('landed');
  });

  it('unlock in the last minute: the machine is ready before the words are read', async () => {
    const { app, disk, machine, reopen, id } = await waiting();
    app.quit();
    await pass(23 * HOUR - 30_000);
    disk.kept.keychain = 'locked';
    const next = reopen(true);
    await pass(500);
    expect(next.said.get(id)).toMatchObject({ stands: 'waits', text: null });
    const opening = pending<void>();
    disk.kept.gate = opening.promise;
    disk.kept.keychain = 'open';
    next.book.unlocked();
    await pass(500);
    expect(machine.entered).toEqual([]);
    opening.resolve();
    await pass(1_000);
    expect(machine.entered).toEqual(['hello']);
    expect(next.stands(id)).toBe('landed');
  });

  it('the Keychain is locked in the next run: nothing goes and nothing is lost, and it goes once it opens', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    app.quit();
    disk.kept.keychain = 'locked';
    const next = reopen(true);
    await pass(60_000);
    expect(machine.asked).toEqual([]);
    expect(next.said.get(id)).toMatchObject({ stands: 'waits', text: null });
    disk.kept.keychain = 'open';
    await pass(2 * 60_000);
    expect(machine.entered).toEqual(['hello']);
  });
});

// RW11 H3: ../machines/departures.ts tells it.
describe('X is no longer the machine it was', () => {
  const mark = { version: 4, hash: 'h', certified: {} };

  it('removed: what waited goes with its words, the person hears how many, and no later run or link sends it', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    const second = app.press('again');
    await pass();
    await app.wait(second, 'again');
    await pass(HOUR);
    expect(await app.book.departed(new Map([[MINI as string, { is: 'removed', name: 'mini' }]]), mark)).toEqual(new Map([[MINI, 2]]));
    await pass();
    expect([app.said.has(id), app.said.has(second), disk.words, disk.mark]).toEqual([false, false, [], mark]);
    app.back();
    await pass(HOUR);
    app.quit();
    const next = reopen(true);
    await pass(HOUR);
    expect([next.said.size, machine.asked]).toEqual([0, []]);
  });

  it('removed, and its words were off the disk first: the person hears of it all the same', async () => {
    const { app } = await waiting();
    app.session.set(signedInAs('m1', 'pub-2'));
    await pass();
    expect((await app.book.departed(new Map([[MINI as string, { is: 'removed', name: 'mini' }]]), mark)).get(MINI)).toBe(1);
  });

  it('removed: words that are nowhere but here stay with their window, and one that landed is no loss', async () => {
    const { app } = await running();
    app.down();
    const id = app.press('only here');
    await pass(HOUR);
    expect(await app.book.departed(new Map([[MINI as string, { is: 'removed', name: 'mini' }]]), mark)).toEqual(new Map());
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text: 'only here' });
  });

  it('removed: a message nobody can say arrived, and one whose waiting the person ended, stay with their words for this run, off the disk', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.loses = 'going';
    app.back();
    await pass(1_000);
    app.down();
    machine.loses = 'nothing';
    machine.ledger = 'L2';
    app.back();
    await pass(5 * 60_000);
    app.down();
    const second = app.press('no more');
    await pass();
    await app.wait(second, 'no more');
    await pass();
    expect(await app.cancel(second)).toBe(true);
    expect(await app.book.departed(new Map([[MINI as string, { is: 'removed', name: 'mini' }]]), mark)).toEqual(new Map());
    await pass();
    expect([app.said.get(id), app.said.get(second)]).toMatchObject([{ stands: 'unknown', text: 'hello' }, { stands: 'not-sent', text: 'no more' }]);
    expect(app.book.lost().messages).toBe(2); // so a quit asks first
    expect(disk.words).toEqual([]);
    app.quit();
    expect(reopen(true).said.size).toBe(0);
  });

  it('removed, then enrolled: a message pressed again there, or that waits again, is on the disk as any is', async () => {
    const { app, machine, disk, reopen, id } = await waiting();
    machine.loses = 'going';
    app.back();
    await pass(1_000);
    app.down();
    machine.loses = 'nothing';
    machine.ledger = 'L2';
    app.back();
    await pass(5 * 60_000);
    app.down();
    const waits = app.press('waits');
    await pass(HOUR);
    await app.book.departed(new Map([[MINI as string, { is: 'removed', name: 'mini' }]]), mark);
    expect([app.said.get(id)!.stands, app.said.get(waits)!.stands]).toEqual(['unknown', 'not-sent']);
    expect(app.book.again(id, app.said.get(id)!.press, Date.now(), null, app.page).won).toBe(true);
    expect(await app.wait(waits, 'waits')).toBe(true);
    await pass();
    expect(disk.words.length).toBe(1);
    app.quit();
    const next = reopen(true);
    await pass(10);
    expect([next.said.get(id)?.stands, next.said.get(waits)?.stands]).toEqual(['unknown', 'out']); // the machine is there: it goes
  });

  it('enrolled again: the words are off the disk, the line says so, and it goes to nobody', async () => {
    const { app, machine, disk, id } = await waiting();
    app.session.set(signedInAs('m1', 'pub-2'));
    expect(await app.book.departed(new Map([[MINI as string, { is: 'enrolled', name: 'mini' }]]), mark)).toEqual(new Map());
    await pass();
    expect([app.stands(id), disk.words]).toEqual([STANDING, []]);
    app.back();
    await pass(HOUR);
    expect(machine.asked).toEqual([]);
  });
});
