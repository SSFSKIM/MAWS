// RW6, acceptance 1: a message to a session on another machine under a matrix of cuts, at the seam where main meets the
// machine: the book, lane B's adapter and the link's own act table, over a channel and a machine this file plays. Of every
// cut it holds two things: how often the message ran there, and what the person is told in the end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { endableClientRef, type EndableClientRef } from '@shared/ipc/client';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { record, status } from '../../../test/support/builders';
import { createRemoteLaneA, type LaneACommand } from '../lane-a/remote';
import { createRemoteLaneB, routeLaneB } from '../lane-b/remote';
import { ActTable, type ActHandle, type ActRequest } from '../machines/remote/acts';
import { timingOf } from '../machines/remote/timing';
import type { SignedIn } from '../org/session';
import { IntentBook } from './book';
import { KeptIntentSchema, type IntentStore, type KeptIntent } from './store';
import { fateOfAct, recordActs, remoteWay } from './ways';

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const APP = 'app-1';
const TO = addressOf(MINI, APP as AppSessionId);
const HOUR = 3600_000;

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-27T14:05:00.000Z') }));
afterEach(() => void vi.useRealTimers());
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** The machine: its engine host's ledger, and what it ran. */
class Machine {
  ran: string[] = [];
  names = true;
  wakeResult: unknown = { submitted: true, entered: true, uuid: 'terminal-row' };
  ledger = 'L1';
  /** How a claimed act ends: run and answered, run and its result not kept, or claimed and still at it. */
  how: 'done' | 'unwritten' | 'working' = 'done';
  ops = new Map<string, { state: 'done'; outcome: unknown } | { state: 'in-progress' } | { state: 'tombstone' }>();

  /** Its answers to one message, in order. */
  hear(message: DeviceMessage): Record<string, unknown>[] {
    if (message.t === 'act') {
      const { opId } = message.action;
      if (this.ops.has(opId)) throw new Error('a second copy of an operation reached the machine');
      this.ran.push(String((message.action.args as { content?: unknown }).content ?? message.action.action));
      const outcome = message.action.action === 'sminos.send.waking' ? { state: 'done', result: this.wakeResult } : message.action.action === 'endpoint.mediaPart' ? { state: 'done', result: { status: 'more', offset: 2 * 1024 ** 2 } } : message.action.action === 'sminos.mediaCommit' ? { state: 'done', result: { upload: 'u' } } : this.how === 'unwritten' ? { state: 'unknown', reason: 'unwritten' } : { state: 'done', result: { messageUuid: '11111111-1111-4111-8111-111111111111', disposition: 'sent', queueId: 'q' } };
      this.ops.set(opId, this.how === 'done' ? { state: 'done', outcome } : { state: 'in-progress' });
      return [{ t: 'ack', opId, state: 'accepted' }, ...(this.how === 'working' ? [] : [{ t: 'done', opId, outcome }])];
    }
    if (message.t !== 'query') return [];
    const { opId } = message;
    const op = this.ops.get(opId);
    if (op === undefined) this.ops.set(opId, { state: 'tombstone' });
    if (op === undefined || op.state === 'tombstone') return [{ t: 'queried', opId, state: 'not-received', ...(this.names && { ledger: this.ledger }) }];
    return [{ t: 'queried', opId, ...(op.state === 'done' ? { state: 'done', outcome: op.outcome } : { state: 'in-progress' }) }];
  }
}

/** What is on this Mac's disk, across runs of the app. */
class Disk implements IntentStore {
  waits = () => false;
  text = '[]';
  fails = false;
  /** Holds each write until it is let go, to cut within one. */
  gate: Promise<void> | null = null;
  load = async () => JSON.parse(this.text) as KeptIntent[];
  save = async (now: () => KeptIntent[]) => {
    const text = JSON.stringify(now());
    if (this.gate !== null) await this.gate;
    if (this.fails) throw new Error('disk full');
    this.text = text;
  };
}

/** The link of one run of the app: the fake's surface, its acts the real table's over the cut channel. */
class CutLink extends FakeLink {
  table!: ActTable;
  override act = (request: ActRequest): ActHandle => this.table.act(request, this.ended());
  override requery = (op: Parameters<ActTable['requery']>[0]): ActHandle => this.table.requery(op, this.ended());
}

class App {
  readonly link = new CutLink();
  readonly lane = createRemoteLaneA({ local: LOCAL, emit: () => {}, log: () => {} });
  readonly said = new Map<string, Intent>();
  readonly heard: string[] = [];
  readonly page: EndableClientRef = endableClientRef(`page-${Math.random()}`);
  readonly book: IntentBook;
  /** What the channel loses: nothing, what goes to the machine, or what comes from it. */
  loses: 'nothing' | 'going' | 'coming' = 'nothing';
  engineSession = 'eng-1';
  readonly started: Promise<void>;
  readonly #onRemote = new Set<() => void>();
  #n = 0;

  constructor(readonly machine: Machine, readonly disk: Disk, up = true) {
    if (!up) this.link.set('down');
    Object.assign(this.link, { stoodSince: (pressedAt: number) => this.link.table.stood(pressedAt + 5_000) });
    // link.adopt drains acts before telling consumers that the new channel is current.
    this.link.onChannel((event) => {
      if (event === 'current') this.link.table.onCurrent();
    });
    const channel = () => this.link.peerCapabilities() !== null;
    this.link.table = new ActTable({
      machine: MINI,
      signedIn: () => ({ identity: { org: 'org-1', member: 'm1', device: 'd1' }, stepUp: {} }) as unknown as SignedIn,
      send: (message) => {
        if (!channel()) return false;
        if (this.loses === 'going') return true;
        for (const answer of this.machine.hear(message)) if (this.loses === 'nothing') setTimeout(() => channel() && this.link.table.receive(answer as never), 20);
        return true;
      },
      current: channel,
      peerCapabilities: () => this.link.peerCapabilities(),
      timing: timingOf(),
      now: () => Date.now(),
      log: () => {},
    });
    const tabs = { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: [{ id: `session:${TO}`, kind: 'session', appSessionId: TO, pinned: false }], activeTabId: `session:${TO}` }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
    this.link.answers.set('session.get', () => ({ ok: true, output: record(APP) }));
    const adapter = createRemoteLaneB({
      local: LOCAL,
      layout: { get: (key) => (key === 'main.tabs' ? tabs : null), onChange: () => () => {} },
      remote: (ref) => (ref === MINI ? this.link : null),
      onRemote: (listener) => (this.#onRemote.add(listener as () => void), () => void this.#onRemote.delete(listener as () => void)),
      emit: () => {},
      record: recordActs(() => this.book),
      log: () => {},
    });
    const route = routeLaneB(async () => ({ ok: false, error: { code: 'internal', message: 'not lane B’s' } }) as CommandResult<CommandName>, () => this.link, adapter);
    const way = {
      remote: () => this.link, onRemote: () => () => {}, nameOf: () => 'mini', linked: () => false, now: () => Date.now(),
      route: (name: CommandName, input: unknown, ctx: Parameters<typeof route>[3]) => name.startsWith('laneA.') ? this.lane.dispatch(this.link, name as LaneACommand, input, ctx) : route(MINI, name, input, ctx),
      outcome: (act: string) => adapter.outcome(act),
      conversation: () => this.engineSession, named: () => 'branch-1',
    };
    this.book = new IntentBook({
      store: disk,
      way: (to) => remoteWay(way, to),
      changed: (intent) => {
        this.said.set(intent.id, intent);
        this.heard.push(intent.asking ? 'asking' : intent.stands);
      },
      gone: (id) => (this.said.delete(id), this.heard.push('gone')),
      now: () => Date.now(),
      log: () => {},
    });
    this.started = this.book.start();
  }

  /** The session's stream is live, its machine's ledger told. */
  async opened(): Promise<this> {
    await pass();
    for (const sub of this.link.open()) {
      if (sub.request.session?.id !== APP) continue;
      sub.sink.subbed('snapshot', { epoch: 'L', seq: 0 });
      sub.sink.snapshot({ epoch: 'L', seq: 0 }, { status: { ...status(APP), launchId: 'L', engineSessionId: 'eng-1' } });
    }
    this.#told();
    return this;
  }
  #told(): void {
    if (this.machine.names && this.link.peerCapabilities() !== null) this.link.table.told({ 'engine-host': this.machine.ledger });
  }

  /** Its channel goes: the link reads up for 2 s more, then down. */
  cut(): void {
    clearTimeout(this.#down);
    this.link.lose();
    this.link.table.onLost();
    this.#down = setTimeout(() => this.link.set('down'), 2_000);
  }
  #down: ReturnType<typeof setTimeout> | undefined;
  back(): void {
    clearTimeout(this.#down);
    this.loses = 'nothing';
    if (this.link.state() !== 'up') this.link.set('up'); // no state change in the link's grace
    this.link.relink();
    this.#told();
  }
  quit(): void {
    this.book.stop();
    this.link.table.close('closed');
  }

  /** A press of `text`, as the composer makes one; its id. */
  press(text = 'hello', { draft = null as string | null, id = undefined as string | undefined } = {}): string {
    const asked = id ?? `00000000-0000-4000-8000-${String(++this.#n).padStart(12, '0')}`;
    const begun = this.book.begin({ id: asked, to: TO, pressedAt: Date.now(), conversation: 'eng-1', draft, stored: draft !== null, after: false, files: false, text, doc: { text } }, this.page);
    if (!begun.joined) this.go(begun.id, text);
    return begun.id;
  }
  /** Send again, in the conversation the session is in. */
  again(id: string): boolean {
    return this.book.again(id, this.said.get(id)?.press ?? 0, Date.now(), this.engineSession, this.page).won;
  }
  go(id: string, text = 'hello'): void {
    void this.book.send(id, this.said.get(id)!.press, 'session.send', { appSessionId: TO, content: text }, this.page);
  }
  stands(id: string): string | undefined {
    const intent = this.said.get(id);
    return intent?.why ?? intent?.stands;
  }
}

const running = async (up = true) => {
  const machine = new Machine();
  const disk = new Disk();
  const app = await new App(machine, disk, up).opened();
  return { machine, disk, app, reopen: async () => new App(machine, disk).opened() };
};
const NO_ANSWER = 'Not sent: mini doesn’t answer';
const CANT_SAY = 'mini can’t say whether this arrived';

describe('a message whose machine was out of reach meanwhile', () => {
  const AWAY = 'Not sent: mini was away meanwhile';
  const heard = (machine: Machine) => {
    const hear = vi.spyOn(machine, 'hear');
    return () => hear.mock.calls.filter(([message]) => message.t === 'act').length;
  };

  it('that waited its turn through a sleep doesn’t go by itself, over the same channel', async () => {
    const { app, machine } = await running();
    const acts = heard(machine);
    app.loses = 'coming';
    app.press('first');
    await pass(100);
    const second = app.press('second');
    await pass(100);
    expect(acts()).toBe(1);
    vi.setSystemTime(Date.now() + 7_000);
    app.link.table.slept();
    app.link.sleep();
    expect(app.stands(second)).toBe(AWAY);
    await pass(100_000);
    expect(acts()).toBe(1);
    expect(app.again(second)).toBe(true);
  });

  it('that is the last step of an older press doesn’t go by itself, and can be sent again', async () => {
    const { app, machine } = await running();
    const acts = heard(machine);
    const pressedAt = Date.now();
    app.cut();
    await pass(10_000);
    app.back();
    await pass(100);
    const id = '00000000-0000-4000-8000-000000000077';
    const begun = app.book.begin({ id, to: TO, pressedAt, conversation: 'eng-1', draft: null, stored: false, after: true, files: false, text: 'edited', doc: {} }, app.page);
    expect(begun.refused).toBe(AWAY);
    app.go(id, 'edited');
    await pass(100);
    expect(acts()).toBe(0);
    expect(app.again(id)).toBe(true);
    app.go(id, 'edited');
    await pass(100);
    expect(acts()).toBe(1);
  });
});

describe('a stopped terminal on another machine', () => {
  const id = '00000000-0000-4000-8000-000000000005';
  const text = 'bring it back';
  const input = { appSessionId: TO, text };

  async function terminal(capable = true, record: unknown = null, waking = true) {
    const { app, machine, disk, reopen } = await running();
    app.engineSession = APP; // A terminal's address is its conversation.
    if (capable) app.link.peers.push('rl2.terminal-wakes');
    app.link.table.told({ sminos: machine.ledger });
    const ctx = { client: app.page, target: MINI };
    await app.lane.dispatch(app.link, 'laneA.watch', { appSessionId: APP }, ctx);
    const { sink } = app.link.open().at(-1)!;
    const at = { epoch: 'L', seq: 0 };
    sink.subbed('snapshot', at);
    sink.snapshot(at, {
      kind: 'snapshot', project: 'p', machine: 'mini', session: APP, sub: 'up-1', n: 0,
      body: { rows: [], more: false, subagents: [], streaming: [], presence: { record, bridge: false, launch: null, ...(waking && { wake: true }) } },
    });
    const state = await app.lane.dispatch(app.link, 'laneA.state', { appSessionId: APP }, ctx);
    const heard = vi.spyOn(machine, 'hear');
    const acts = () => heard.mock.calls.flatMap(([message]) => message.t === 'act' ? [message.action] : []);
    const press = (key = id, words = text, shown?: string) => {
      app.book.begin({ id: key, to: TO, pressedAt: Date.now(), conversation: null, draft: null, stored: false, after: false, files: false, text: words, doc: { text: words } }, app.page);
      void app.book.send(key, 1, 'laneA.send', { appSessionId: TO, text: words, shown }, app.page);
    };
    return { app, machine, disk, reopen, press, acts, state, ctx };
  }

  it.each(['stopped', 'ended-unexplained'])('hands over one press, then only an explicit resume for %s', async (why) => {
    const { app, machine, press, acts, state } = await terminal();
    expect(state).toMatchObject({ value: { bridge: 'none', wake: true } });
    machine.wakeResult = { step: 'undelivered', why };
    press();
    await pass(100);
    expect(acts()).toHaveLength(1);
    expect(acts()[0]).toMatchObject({ action: 'sminos.send.waking', args: { session: APP, text } });
    expect(acts()[0]).not.toHaveProperty('context');
    expect(acts()[0]!.args).not.toHaveProperty('resume');
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', code: why, text, why: why === 'stopped' ? 'Not sent: the session was stopped on mini' : 'Not sent: the session has ended on mini' });
    machine.wakeResult = { submitted: true, entered: true, uuid: 'terminal-row' };
    expect(app.again(id)).toBe(true);
    void app.book.send(id, 2, 'laneA.send', input, app.page, { resume: true });
    await pass(100);
    expect(acts()).toHaveLength(2);
    expect(acts()[1]!.args).toEqual({ session: APP, text, resume: true });
    expect(app.said.get(id)).toMatchObject({ stands: 'landed', messageUuid: 'terminal-row' });
  });

  it.each([
    { stands: 'out', entered: true },
    { stands: 'out', entered: false },
    { stands: 'taken', entered: true },
  ])('recovers the same sminos operation after a quit while $stands (entered: $entered)', async ({ stands, entered }) => {
    const { app, machine, disk, reopen, press, acts } = await terminal();
    if (!entered) machine.wakeResult = { step: 'undelivered', why: 'start-failed', said: 'out of room' };
    if (stands === 'taken') machine.wakeResult = { submitted: true };
    else app.loses = 'coming';
    press();
    await pass(100);
    expect(acts()).toHaveLength(1);
    const { action, opId } = acts()[0]!;
    expect(action).toBe('sminos.send.waking');
    // A rolled-back sender knows the terminal delivery by its command, not the new wire action.
    expect(KeptIntentSchema.array().parse(await disk.load())).toMatchObject([{ id, stands, attempt: { name: 'laneA.send', executor: 'sminos', ledger: machine.ledger, opId } }]);
    expect(disk.text).not.toContain(text);
    app.quit();
    if (stands === 'taken') machine.ops.set(opId, { state: 'done', outcome: { state: 'done', result: { entered: true, uuid: 'terminal-row' } } });
    const next = await reopen();
    await pass(stands === 'taken' ? 5100 : 100);
    expect(next.said.get(id)).toMatchObject(entered ? { stands: 'landed', messageUuid: 'terminal-row' } : { stands: 'not-sent', code: 'start-failed', why: expect.stringContaining('out of room') });
    expect(acts()).toHaveLength(1);
  });

  it.each([true, false])('asks for a lost wake, never remakes it (peer rolled back: %s)', async (rollback) => {
    const { app, machine, press, acts } = await terminal();
    app.loses = 'going';
    press();
    await pass(100);
    expect(app.said.get(id)?.stands).toBe('out');
    app.cut();
    if (rollback) app.link.peers = [];
    app.back();
    await pass(100);
    expect(acts()).toHaveLength(0);
    expect([...machine.ops.values()]).toEqual([{ state: 'tombstone' }]);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text });
  });

  it('starts nothing when writing down the operation took five seconds', async () => {
    const { app, disk, press, acts } = await terminal();
    let finish!: () => void;
    disk.gate = new Promise((resolve) => (finish = resolve));
    press();
    await pass(5000);
    finish();
    await pass(100);
    expect(acts()).toEqual([]);
    expect(app.said.get(id)).toMatchObject({ stands: 'not-sent', text });
  });

  it('never wakes for a caption, command or bare IPC send, a missing bridge or an earlier machine', async () => {
    const { app, ctx, press, acts } = await terminal();
    press(id, 'caption', 'L');
    press('00000000-0000-4000-8000-000000000006', ' /compact');
    await app.lane.dispatch(app.link, 'laneA.send', { appSessionId: APP, text }, ctx);
    await pass(5500);
    expect(acts()).toEqual([]);
    for (const other of [await terminal(false), await terminal(true, null, false), await terminal(true, { status: 'idle' })]) {
      expect(other.state).not.toHaveProperty('value.wake');
      other.press();
      await pass(5500);
      expect(other.acts()).toEqual([]);
      expect(other.app.said.get(id)).toMatchObject({ stands: 'not-sent', text });
    }
  });
});

describe('a remote terminal upload under its press', () => {
  const id = '00000000-0000-4000-8000-000000000004';
  const remaining = { text: 'read', doc: { from: 'content', content: 'read', options: { origin: 'reply' } } };
  const file = { name: 'secret.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' };
  const input = { appSessionId: TO, shown: 'L', files: [file] };

  async function upload(caption = true, multipart = false) {
    const { app, machine, disk, reopen } = await running();
    app.link.peers.push('rl2.paced', 'rl2.terminal-media');
    app.link.table.told({ sminos: 'terminal-ledger' });
    await app.lane.dispatch(app.link, 'laneA.watch', { appSessionId: APP }, { client: app.page, target: MINI });
    const sub = app.link.open().at(-1)!;
    const at = { epoch: 'L', seq: 0 };
    sub.sink.subbed('snapshot', at);
    sub.sink.snapshot(at, {
      kind: 'snapshot', project: 'p', machine: 'mini', session: APP, sub: 'up-1', n: 0,
      body: { rows: [], more: false, subagents: [], streaming: [], presence: {
        record: { status: 'idle' }, bridge: true, launch: 'L',
        capabilities: { sminos: '1.159.0', protocol: 1, engine: '2.1.312', ops: ['deliver', 'media'], reads: [], routes: {}, controls: { media: { available: true } } },
      } },
    });
    app.book.begin({ id, to: TO, pressedAt: Date.now(), conversation: null, draft: 'v1', stored: true, after: false, files: true, text: 'secret.pdf', doc: { file } }, app.page);
    app.loses = 'coming';
    const files = multipart ? [{ ...file, data: Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 ** 2)]).toString('base64') }] : input.files;
    const result = app.book.send(id, 1, 'laneA.media', { ...input, files }, app.page, { remaining: caption ? remaining : null });
    await pass(50);
    expect(machine.ran).toEqual([multipart ? 'endpoint.mediaPart' : 'sminos.mediaCommit']);
    return { app, machine, disk, result, reopen };
  }

  it.each([500, 5001])('a cut of %i ms late in a long upload counts from the loss, not the press', async (ms) => {
    const { app, machine, result } = await upload(false, true);
    await pass(5500);
    app.cut();
    await pass(ms);
    app.back();
    await pass(100);
    await result;
    expect(machine.ran).toEqual(ms > 5000 ? ['endpoint.mediaPart'] : ['endpoint.mediaPart', 'sminos.mediaCommit']);
    expect(app.said.get(id)?.stands).toBe(ms > 5000 ? 'not-sent' : 'landed');
  });

  it.each([false, true])('a reply lost across a renderer reload settles only the uploaded files (caption: %s)', async (caption) => {
    const { app, machine, disk } = await upload(caption);
    app.page.end();
    expect(app.said.get(id)?.stands).toBe('out');
    expect(await disk.load()).toMatchObject([{ id, attempt: { executor: 'sminos', ledger: 'terminal-ledger', opId: [...machine.ops.keys()][0] } }]);
    expect(disk.text).not.toMatch(/secret|read|JVBER/);
    app.cut();
    app.back();
    await pass(100);
    expect(app.said.get(id)).toMatchObject(caption ? { stands: 'not-sent', less: true, ...remaining } : { stands: 'landed' });
    expect(machine.ran).toEqual(['sminos.mediaCommit']);
  });

  it('a restart asks the recorded sminos operation, and the caption survives a second restart without its files', async () => {
    const { app, machine, disk, reopen } = await upload();
    app.quit();
    expect(KeptIntentSchema.parse((await disk.load())[0]).attempt).toMatchObject({ name: 'laneA.media', caption: true });
    const next = await reopen();
    // The draft came back before the ledger answered. It must not stay whole once the answer comes.
    next.book.words(id, { of: 'v1', text: 'secret.pdf', doc: { file }, remaining });
    await pass(100);
    expect(next.said.get(id)).toMatchObject({ stands: 'not-sent', less: true, draft: 'v1', ...remaining });
    expect(KeptIntentSchema.parse((await disk.load())[0])).toMatchObject({ stands: 'not-sent', less: true });
    next.quit();
    const last = await reopen();
    await pass(100);
    expect(last.said.get(id)).toMatchObject({ stands: 'not-sent', less: true, draft: 'v1' });
    expect(machine.ran).toEqual(['sminos.mediaCommit']);
  });

  it('the window owes a caption after the files arrived and cannot send it automatically through a later long cut', async () => {
    const { app, machine, result } = await upload();
    app.cut();
    await pass(100);
    app.back();
    await pass(100);
    expect(await result).toMatchObject({ ok: true, value: { state: 'done' } });
    expect(app.said.get(id)).toMatchObject({ less: true, stands: 'out' });
    app.cut();
    await pass(5001);
    app.back();
    void app.book.send(id, 1, 'laneA.send', { appSessionId: TO, shown: 'L', text: 'read' }, app.page);
    await pass(100);
    expect(machine.ran).toEqual(['sminos.mediaCommit']);
    expect(app.said.get(id)).toMatchObject({ less: true, stands: 'not-sent', why: expect.stringMatching(/connection was interrupted/i) });
  });

  it.each([5000, 5001])('checks the commit after %i ms away but permits the caption only within grace', async (ms) => {
    const { app, machine, result } = await upload();
    app.cut();
    await pass(ms);
    app.back();
    await pass(100);
    expect(await result).toMatchObject({ ok: true, value: { state: 'done', result: { upload: 'u', ...(ms > 5000 && { interrupted: true }) } } });
    expect(app.said.get(id)).toMatchObject({ ...remaining, less: true, stands: ms > 5000 ? 'not-sent' : 'out' });
    void app.book.send(id, 1, 'laneA.send', { appSessionId: TO, shown: 'L', text: 'read' }, app.page);
    await pass(100);
    expect(machine.ran).toEqual(ms > 5000 ? ['sminos.mediaCommit'] : ['sminos.mediaCommit', 'sminos.send']);
  });
});

describe('a message to another machine, cut at every point (acceptance 1)', () => {
  it('on a healthy link: it runs once, and is never said to be checked', async () => {
    const { machine, app } = await running();
    const id = app.press();
    await pass(100);
    expect(machine.ran).toEqual(['hello']);
    expect(app.stands(id)).toBe('landed');
    expect(app.heard).not.toContain('asking');
  });

  it.each([
    ['back 4 s after the press: it goes', 4_000, 1, 'landed'],
    ['back 6 s after it: it was said not sent at 5 s, and never goes', 6_000, 0, NO_ANSWER],
  ])('the connection gone just before the press, %s', async (_what, after, ran, end) => {
    const { machine, app } = await running();
    app.cut();
    const id = app.press();
    await pass(4_900 < after ? 4_900 : after);
    expect(machine.ran).toEqual([]);
    if (after > 5_000) await pass(200);
    if (after > 5_000) expect(app.stands(id)).toBe(NO_ANSWER);
    await pass(Math.max(0, after - 5_100));
    app.back();
    await pass(2 * 60_000);
    expect(machine.ran).toHaveLength(ran);
    expect(app.stands(id)).toBe(end);
  });

  it('does not send on a channel that came back past the press’s limit before the Mac’s timers woke', async () => {
    const { app, machine } = await running();
    app.cut();
    const id = app.press();
    await pass();
    vi.setSystemTime(Date.now() + 6_000);
    app.back();
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe(NO_ANSWER);
  });

  it.each([
    ['2 s: it goes again by itself', 2_000, 1, 'landed'],
    ['8 s: it is said not sent, for the machine proves it never came', 8_000, 0, 'Not sent: mini never got it'],
  ])('the copy lost on its way, the link back after %s', async (_what, after, ran, end) => {
    const { machine, app } = await running();
    app.loses = 'going';
    const id = app.press();
    await pass(50);
    app.cut();
    await pass(after);
    if (after > 5_000) expect(app.stands(id)).toBe('out'); // a copy left: no time makes it "not sent"
    app.back();
    await pass(100);
    expect(machine.ran).toHaveLength(ran);
    expect(app.stands(id)).toBe(end);
  });

  it('it ran and its answer was lost: it is checked, however long the machine is away, and never sent again', async () => {
    const { machine, app } = await running();
    app.loses = 'coming';
    const id = app.press();
    await pass(50);
    app.cut();
    await pass(3 * HOUR);
    expect(app.said.get(id)).toMatchObject({ stands: 'out', asking: true });
    app.back();
    await pass(100);
    expect(machine.ran).toEqual(['hello']);
    expect(app.stands(id)).toBe('landed');
  });

  it.each([
    ['it ran', 'coming' as const, 1, 'landed'],
    ['it never came', 'going' as const, 0, 'Not sent: mini never got it'],
  ])('the app quits before the answer, and %s: the next run says so', async (_what, loses, ran, end) => {
    const { machine, disk, app, reopen } = await running();
    app.loses = loses;
    const id = app.press('secret words', { draft: 'v1' });
    await pass(50);
    app.quit();
    await pass(HOUR);
    expect(disk.text).not.toContain('secret');
    const next = await reopen();
    await pass(100);
    expect(machine.ran).toHaveLength(ran);
    expect(next.stands(id)).toBe(end);
    expect(next.said.get(id)).toMatchObject({ draft: 'v1', text: null });
  });

  it('its ledger was lost there meanwhile: nobody can say', async () => {
    const { machine, app } = await running();
    app.loses = 'coming';
    const id = app.press();
    await pass(50);
    app.cut();
    machine.ops.clear();
    machine.ledger = 'L2';
    app.back();
    await pass(100);
    expect(app.stands(id)).toBe(CANT_SAY);
    expect(machine.ran).toHaveLength(1);
  });

  it('the machine ran it and could not write down what came of it: nobody can say', async () => {
    const { machine, app } = await running();
    machine.how = 'unwritten';
    const id = app.press();
    await pass(100);
    expect(app.stands(id)).toBe(CANT_SAY);
  });

  it('the machine is still at it when the link is back: it is checked until it says', async () => {
    const { machine, app } = await running();
    machine.how = 'working';
    const id = app.press();
    await pass(50);
    app.cut();
    app.back();
    await pass(5_000);
    expect(app.said.get(id)).toMatchObject({ stands: 'out', asking: true });
    machine.ops.set([...machine.ops.keys()][0]!, { state: 'done', outcome: { state: 'done', result: { messageUuid: null, disposition: 'queued', queueId: 'q7' } } });
    await pass(20_000);
    expect(app.said.get(id)).toMatchObject({ stands: 'landed', queueId: 'q7' });
  });

  it('the machine never comes back: after 23 h nobody can say, in the run that sent it and in a later one', async () => {
    for (const quits of [false, true]) {
      const { app, disk, machine } = await running();
      app.loses = 'going';
      const id = app.press();
      await pass(50);
      app.cut();
      let now = app;
      if (quits) {
        app.quit();
        now = await new App(machine, disk, false).opened();
      }
      await pass(22 * HOUR);
      expect(now.stands(id)).toBe('out');
      await pass(2 * HOUR);
      expect(now.stands(id)).toBe(CANT_SAY);
    }
  });

  it('allows a short cut while the page is still uploading attachments after the press grace', async () => {
    const { app, machine } = await running();
    const id = '00000000-0000-4000-8000-000000000101';
    app.book.begin({ id, to: TO, pressedAt: Date.now(), conversation: 'eng-1', draft: null, stored: false, after: false, files: true, text: 'caption', doc: null }, app.page);
    await pass(6_000);
    app.cut();
    await pass(500);
    app.back();
    app.go(id, 'caption');
    await pass(100);
    expect(machine.ran).toEqual(['caption']);
  });

  it('the channel goes again as the grace ends, the link not yet saying so: nothing goes on the next one', async () => {
    const { app, machine } = await running();
    app.cut();
    const id = app.press();
    await pass(4_950);
    app.link.set('up');
    app.cut(); // a channel that never carried anything
    await pass(1_000);
    expect(app.stands(id)).toBe(NO_ANSWER);
    app.back();
    await pass(1_000);
    expect(machine.ran).toEqual([]);
  });

  it('the channel changes while the record is written: one copy goes, on the channel current then', async () => {
    const { machine, disk, app } = await running();
    let open!: () => void;
    disk.gate = new Promise((done) => (open = done));
    const id = app.press();
    await pass(50);
    app.cut();
    app.back();
    await pass(50);
    expect(machine.ran).toEqual([]);
    open();
    await pass(100);
    expect(machine.ran).toEqual(['hello']);
    expect(app.stands(id)).toBe('landed');
  });

  it('the conversation is cleared while the record is written: nothing goes', async () => {
    const { machine, disk, app } = await running();
    let open!: () => void;
    disk.gate = new Promise((done) => (open = done));
    const id = app.press();
    await pass(50);
    app.engineSession = 'eng-2';
    open();
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe('Not sent: the conversation was cleared');
  });

  it('the copy that goes again by itself is written down past the 5 s: it doesn’t go', async () => {
    const { machine, disk, app } = await running();
    app.loses = 'going';
    const id = app.press();
    await pass(50);
    app.cut();
    await pass(4_900);
    let open!: () => void;
    disk.gate = new Promise((done) => (open = done));
    app.back();
    await pass(30);
    expect(app.stands(id)).toBe('out');
    await pass(500);
    open();
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe(NO_ANSWER);
  });

  it('a press still in its window as the channel goes just before its 5 s: it doesn’t go on the next one', async () => {
    const { machine, app } = await running();
    const { id, press } = app.book.begin({ id: '00000000-0000-4000-8000-0000000000aa', to: TO, pressedAt: Date.now(), conversation: 'eng-1', draft: null, stored: false, after: false, files: false, text: 'hello', doc: null }, app.page);
    await pass(4_900);
    app.cut(); // the link reads up for 2 s more
    await pass(600);
    app.back();
    void app.book.send(id, press, 'session.send', { appSessionId: TO, content: 'hello' }, app.page);
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe(NO_ANSWER);
  });

  it('the record can’t be written: nothing goes', async () => {
    const { machine, disk, app } = await running();
    disk.fails = true;
    const id = app.press();
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe('Not sent: this Mac couldn’t save it before sending');
  });

  it('answers the press with the refusal even before the window hears the record change', async () => {
    const { app } = await running();
    app.cut();
    await pass(3_000);
    const id = '00000000-0000-4000-8000-0000000000bb';
    const begun = app.book.begin({ id, to: TO, pressedAt: Date.now(), conversation: 'eng-1', draft: null, stored: false, after: false, files: false, text: 'hello', doc: null }, app.page);
    expect(begun).toMatchObject({ id, joined: false, refused: NO_ANSWER });
  });

  it('a press during the cut leaves Sending at the deadline even if its timer wakes a millisecond early', async () => {
    const { app, machine } = await running();
    app.cut(); // the channel is gone, but the link still reads up
    const id = app.press();
    await pass(4_990);
    vi.setSystemTime(Date.now() - 1);
    await pass(10);
    expect(app.stands(id)).toBe('ready');
    await pass(1);
    expect(app.stands(id)).toBe(NO_ANSWER);
    app.back();
    await pass(100);
    expect(machine.ran).toEqual([]);
  });

  it('pressed once the link is said to be down: not sent at once, whatever comes back', async () => {
    const { app, machine } = await running();
    app.cut();
    await pass(3_000);
    const id = app.press();
    expect(app.stands(id)).toBe(NO_ANSWER);
    app.back();
    await pass(10_000);
    expect(machine.ran).toEqual([]);
  });

  it('the app quits while it waits for the connection: nothing of it is kept, and nothing goes', async () => {
    const { machine, disk, app, reopen } = await running();
    app.cut();
    app.press();
    await pass(1_000);
    app.quit();
    expect(disk.text).toBe('[]');
    const next = await reopen();
    await pass(60_000);
    expect(machine.ran).toEqual([]);
    expect(next.said.size).toBe(0);
  });

  it('the window reloads as it waits: main sends it, and the next window reads it', async () => {
    const { machine, app } = await running();
    app.cut();
    const id = app.press();
    await pass(100);
    app.page.end();
    app.back();
    await pass(100);
    expect(machine.ran).toEqual(['hello']);
    expect(app.book.list()).toMatchObject([{ id, stands: 'landed', text: 'hello' }]);
  });
});

it('a terminal’s command whose link closes for good is asked about on the next one, not given up', async () => {
  const answered: { result: unknown }[] = [];
  const handle = { opId: 'A'.repeat(22), opCreated: new Date().toISOString(), progress: () => 'unknown', onProgress: () => () => {}, outcome: Promise.resolve({ state: 'unknown', reason: 'closed' }) } as unknown as ActHandle;
  const way = remoteWay({
    remote: () => null, onRemote: () => () => {}, nameOf: () => 'mini', linked: () => false, now: () => Date.now(), outcome: async () => ({ ok: true, value: null }) as never, conversation: () => null, named: () => null,
    route: async (_name, _input, ctx) => (ctx.attempt!.made(handle), { ok: true, value: { state: 'unknown', why: 'gone' } }) as never,
  }, TO);
  const attempt = { pressedAt: Date.now(), conversation: null, open: () => true, hooks: () => ({}) as never, made: () => {}, out: async () => true };
  answered.push(await way.send('laneA.command', { name: 'compact', args: '' }, attempt, endableClientRef('page')));
  expect(answered).toMatchObject([{ fate: { is: 'later' } }]);
});

describe('Cancel against going out (acceptance 2)', () => {
  it('wins while it waits, and nothing goes when the link is back', async () => {
    const { machine, app } = await running();
    app.cut();
    const id = app.press();
    await pass(1_000);
    expect(await app.book.cancel(id, app.said.get(id)?.press ?? 0)).toBe(true);
    app.back();
    await pass(60_000);
    expect(machine.ran).toEqual([]);
    expect(app.said.has(id)).toBe(false);
  });

  it('wins while its record is written, which then leaves no trace', async () => {
    const { machine, disk, app } = await running();
    let open!: () => void;
    disk.gate = new Promise((done) => (open = done));
    const id = app.press();
    await pass(10);
    expect(await app.book.cancel(id, app.said.get(id)?.press ?? 0)).toBe(true);
    disk.gate = null;
    open();
    await pass(1_000);
    expect(machine.ran).toEqual([]);
    expect(disk.text).toBe('[]');
  });

  it('loses once a copy left, whatever became of it', async () => {
    const { app } = await running();
    app.loses = 'going';
    const id = app.press();
    await pass(50);
    expect(await app.book.cancel(id, app.said.get(id)?.press ?? 0)).toBe(false);
    app.cut();
    await pass(HOUR);
    expect(await app.book.cancel(id, app.said.get(id)?.press ?? 0)).toBe(false);
    expect(app.stands(id)).toBe('out');
  });

  it('passes over one that waited its turn behind another', async () => {
    const { machine, app } = await running();
    machine.how = 'working';
    app.press('first');
    const second = app.press('second');
    await pass(50);
    expect(await app.book.cancel(second, app.said.get(second)?.press ?? 0)).toBe(true);
    await pass(2 * 60_000);
    expect(machine.ran).toEqual(['first']);
  });
});

describe('pressed twice (acceptance 3)', () => {
  it('on one stored draft, by another window: one message', async () => {
    const { machine, app } = await running();
    app.cut();
    const first = app.press('hello', { draft: 'v1' });
    const second = app.press('hello', { draft: 'v1' });
    expect(second).toBe(first);
    app.back();
    await pass(1_000);
    expect(machine.ran).toEqual(['hello']);
    expect(app.press('hello', { draft: 'v1' })).toBe(first); // it landed, and its draft waits for its clear
    app.book.words(first, { draft: null });
    app.book.seen(first);
    expect(app.said.size).toBe(0);
  });

  it('the same words written again: two', async () => {
    const { machine, app } = await running();
    app.press('yes');
    app.press('yes');
    await pass(1_000);
    expect(machine.ran).toEqual(['yes', 'yes']);
  });
});

describe('Send again', () => {
  it('after "can’t say" keeps that doubt: cancelled, or not sent, it can’t be said again', async () => {
    const { machine, disk, app } = await running();
    machine.how = 'unwritten';
    const id = app.press();
    await pass(100);
    app.cut();
    expect(app.again(id)).toBe(true);
    expect(app.again(id)).toBe(false); // the first press has it
    app.go(id);
    await pass(100);
    expect(JSON.parse(disk.text)).toMatchObject([{ id, stands: 'unknown', named: 'branch-1' }]); // a quit now forgets nothing
    expect(await app.book.cancel(id, app.said.get(id)?.press ?? 0)).toBe(true);
    expect(app.stands(id)).toBe(CANT_SAY);
    expect(app.again(id)).toBe(true);
    app.go(id);
    await pass(6_000);
    expect(app.stands(id)).toBe(CANT_SAY);
    expect(machine.ran).toHaveLength(1);
  });

  it('goes only into the conversation the press was made in', async () => {
    const { machine, app } = await running();
    app.cut();
    const id = app.press();
    app.engineSession = 'eng-2'; // cleared there, by another device
    app.back();
    await pass(100);
    expect(machine.ran).toEqual([]);
    expect(app.stands(id)).toBe('Not sent: the conversation was cleared');
    app.engineSession = 'eng-1';
    app.cut();
    app.link.set('up');
    expect(app.again(id)).toBe(true);
    app.go(id);
    app.engineSession = 'eng-3';
    app.back();
    await pass(100);
    expect(machine.ran).toEqual([]); // nor does the next press, into another than it was made in
    expect(app.stands(id)).toBe('Not sent: the conversation was cleared');
  });
});

describe('a Stop and an answer to another machine', () => {
  it('are kept until their end is known, and said by the next run', async () => {
    const { disk, app, machine, reopen } = await running();
    const kept = app.book.act('session.interrupt', TO, null, app.page);
    const op = { opId: 'A'.repeat(22), opCreated: new Date().toISOString(), executor: 'engine-host' as const, ledger: 'L1' };
    await kept.hooks.leaving(op);
    expect(JSON.parse(disk.text)).toMatchObject([{ kind: 'stop', stands: 'out', attempt: { opId: op.opId } }]);
    app.quit();
    machine.ops.clear();
    const next = await reopen();
    await pass(100);
    expect([...next.said.values()]).toMatchObject([{ kind: 'stop', stands: 'not-sent', why: expect.stringContaining('Not stopped') as string }]);
  });

  it.each([
    ['session.interrupt', { state: 'failed', error: { code: 'internal', message: 'host words', issues: { refusal: 'stale-stop' } } }, 'Not stopped: mini couldn’t confirm the turn you stopped was still running; check the session’s queue for messages held back'],
    ['session.interrupt', { state: 'refused', reason: 'context' }, 'Not stopped: mini couldn’t confirm the turn you stopped was still running'],
    ['session.answer', { state: 'done', result: { outcome: 'write_failed' } }, 'Not answered: the session on mini couldn’t take it'],
    ['laneA.answer', { state: 'failed', error: { code: 'not-pending' } }, 'Not answered: the request is no longer pending'],
    ['session.answer', { state: 'done', result: { outcome: 'not_pending' } }, 'Not answered: mini was no longer waiting for it'],
  ] as const)('%s, answered by its ledger to a later run, are said as they ended', (name, outcome, why) => {
    expect(fateOfAct(name, outcome, 'mini')).toMatchObject({ is: 'not-sent', why });
  });

  it('are let go at their end while their window lives, which says it itself', async () => {
    const { disk, app } = await running();
    const kept = app.book.act('session.answer', TO, { request: 'req-1', appearance: 'L:7' }, app.page);
    await kept.hooks.leaving({ opId: 'B'.repeat(22), opCreated: new Date().toISOString(), executor: 'engine-host', ledger: 'L1' });
    kept.ended({ is: 'not-sent', why: 'Not answered', code: null });
    await pass();
    expect(app.said.size).toBe(0);
    expect(disk.text).toBe('[]');
  });
});

describe('what a quit would lose (acceptance 9)', () => {
  it('counts words in memory alone, never stored ones or a message its session has', async () => {
    const { app } = await running();
    app.cut();
    const kept = app.press('kept', { draft: 'v1' });
    app.press('lost');
    expect(app.book.lost()).toEqual({ messages: 1, drafts: 0 });
    app.book.words(kept, { draft: null }); // something new was typed over it
    expect(app.book.lost().messages).toBe(2);
    app.book.unkept(app.page, TO, true);
    expect(app.book.lost().drafts).toBe(1);
    const calm = vi.fn();
    void app.book.calm(1_000).then(calm);
    app.back();
    await pass(200);
    expect(calm).toHaveBeenCalled(); // both landed: nothing to ask
    app.page.end();
    expect(app.book.lost()).toEqual({ messages: 0, drafts: 0 });
  });
});
