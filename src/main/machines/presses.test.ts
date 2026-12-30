// A restart asked of another machine under cuts, quits and that machine's restarts, over the link's own act table, the
// record on a real disk, and a machine this file plays. Of each it holds: how many restarts reached the machine, and what
// the window is told.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_RESTART_ACT, MACHINE_RESTART_CAPABILITY, MACHINE_STOPS_CALL, type Stops } from '@shared/machine/restart';
import type { MachineFacts, PartSays } from '@shared/machine/says';
import type { RestartPress } from '@shared/machine/press';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import type { Bound } from '../keep/binding';
import type { SignedIn } from '../org/session';
import { createMachinePresses, MACHINE_PRESSES_FILE, type MachinePresses } from './presses';
import { ActTable, type ActHandle, type ActRequest } from './remote/acts';
import type { CallResult } from './remote/link';
import { timingOf } from './remote/timing';
import type { MachineWord } from './said';

const T0 = Date.parse('2026-12-30T10:00:00.000Z');
const MINUTE = 60_000;
const STOPPED: PartSays = { is: 'down', why: 'stopped' };
const RECORD: PartSays = { is: 'down', why: 'record' };
const YES: Stops = { can: 'yes', start: 'w1', stops: [{ kind: 'terminal', ptyId: 'p1', session: 's-secret', cwd: '/home/me/secret-folder' }], goesOn: [{ kind: 'session', session: 's-secret' }], known: { stops: true, goesOn: true } };

let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  dir = mkdtempSync(join(tmpdir(), 'maws-presses-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
const settle = () => vi.advanceTimersByTimeAsync(20);

/** The machine: its endpoint's ledger, what `machine.stops` says, and how often it was asked for a restart. */
class Machine {
  stops: Stops | { code: string } = YES;
  how: 'done' | 'silent' | { failed: string } | { refused: string } = 'done';
  readonly asked: Record<string, unknown>[] = [];
  queried = 0;
  readonly ops = new Map<string, Record<string, unknown>>();
  hear(message: DeviceMessage): Record<string, unknown>[] {
    if (message.t === 'act') {
      const { opId, args, action } = message.action;
      expect([action, message.action.stepUp]).toEqual([MACHINE_RESTART_ACT, expect.any(String)]);
      if (this.ops.has(opId)) throw new Error('a second copy of a restart reached the machine');
      this.asked.push(args);
      if (this.how === 'silent') return this.ops.set(opId, { state: 'in-progress' }), [{ t: 'ack', opId, state: 'accepted' }];
      if (typeof this.how === 'object' && 'refused' in this.how) return this.asked.pop(), [{ t: 'ack', opId, state: 'refused', reason: this.how.refused }];
      const outcome = this.how === 'done' ? { state: 'done', result: { taken: true } } : { state: 'failed', error: { code: this.how.failed } };
      this.ops.set(opId, { state: 'done', outcome });
      return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome }];
    }
    if (message.t !== 'query') return [];
    expect(message.executor).toBe('endpoint');
    this.queried += 1;
    return [{ t: 'queried', opId: message.opId, ...(this.ops.get(message.opId) ?? { state: 'not-received', ledger: 'L1' }) }];
  }
  /** Its mawsd ended in the middle: nobody there can say what became of it. */
  restarted(): void {
    for (const [opId, op] of this.ops) if (op.state === 'in-progress') this.ops.set(opId, { state: 'expired' });
  }
}

class CutLink extends FakeLink {
  table!: ActTable;
  override act = (request: ActRequest): ActHandle => this.table.act(request, this.ended());
  override requery = (op: Parameters<ActTable['requery']>[0]): ActHandle => this.table.requery(op, this.ended());
}

class App {
  link: CutLink | null = null;
  loses: 'nothing' | 'going' | 'coming' = 'nothing';
  bound: Bound = { is: 'bound', binding: 'me.keys-1' };
  /** What happens while the person confirms. */
  confirming: () => boolean | Promise<boolean> = () => true;
  word: MachineWord | null = null;
  looks: (() => void) | null = null;
  checks = 0;
  readonly lookedWith: string[][] = [];
  readonly presses: MachinePresses;
  readonly logs: string[] = [];
  readonly #onRemote = new Set<(machines: readonly MachineRef[]) => void>();
  readonly #onBound = new Set<() => void>();

  constructor(readonly machine: Machine, { up = true, part = STOPPED, of = 'chats' as 'chats' | 'terminals', start = 'start-1' } = {}) {
    this.linked(up);
    if (up) this.say({ [of]: part }, start);
    this.presses = createMachinePresses({
      file: join(dir, MACHINE_PRESSES_FILE),
      remote: () => this.link,
      onRemote: (listener) => (this.#onRemote.add(listener), () => void this.#onRemote.delete(listener)),
      bound: () => this.bound,
      boundAt: () => (this.bound.is === 'bound' ? this.bound.binding : null),
      onBound: (listener) => (this.#onBound.add(listener), () => void this.#onBound.delete(listener)),
      word: () => this.word,
      older: async (_machine, chats) => ((this.checks += 1), this.lookedWith.push([...chats]), this.looks?.()),
      changed: () => {},
      now: () => Date.now(),
      log: (line) => void this.logs.push(line),
    });
    for (const listener of [...this.#onRemote]) listener([MINI]);
  }

  linked(up = true): void {
    const link = (this.link = new CutLink());
    link.peers = [MACHINE_RESTART_CAPABILITY, 'rl2.ledger-names'];
    if (!up) link.set('down');
    link.answers.set(MACHINE_STOPS_CALL, () => ('code' in this.machine.stops ? { ok: false, error: { code: this.machine.stops.code } } : { ok: true, output: this.machine.stops }) as CallResult);
    const channel = () => link.peerCapabilities() !== null;
    const sign = async (request: Record<string, unknown>) => ((await this.confirming()) ? { ok: true, action: { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: new Date().toISOString(), ...request, stepUp: 'B'.repeat(86) } } : { ok: false, reason: 'cancelled' });
    link.table = new ActTable({
      machine: MINI,
      signedIn: () => ({ identity: { org: 'org-1', member: 'm1', device: 'd1' }, stepUp: { sign } }) as unknown as SignedIn,
      send: (message) => {
        if (!channel()) return false;
        if (this.loses === 'going') return true;
        for (const answer of this.machine.hear(message)) if (this.loses === 'nothing') setTimeout(() => channel() && link.table.receive(answer as never), 5);
        return true;
      },
      current: channel, peerCapabilities: () => link.peerCapabilities(), timing: timingOf(), now: () => Date.now(), log: () => {},
    });
    if (up) link.table.told({ endpoint: 'L1' });
    for (const listener of [...this.#onRemote]) listener([MINI]);
  }
  cut(): void {
    this.link!.lose();
    this.link!.table.onLost();
  }
  back(): void {
    this.loses = 'nothing';
    if (this.link!.state() !== 'up') this.link!.set('up');
    this.link!.relink([...this.link!.peers]);
    this.link!.table.told({ endpoint: 'L1' });
    this.link!.table.onCurrent();
  }
  #at = 0;
  /** What the machine says of itself next. */
  say(parts: MachineFacts['parts'], start = 'start-1', older: MachineWord['older'] = null): void {
    this.word = { mark: { start, at: Date.now() + (this.#at += 1) }, live: true, parts, older };
    this.presses?.heard();
  }
  rebind(bound: Bound): void {
    this.bound = bound;
    for (const listener of [...this.#onBound]) listener();
  }
  async press(press: RestartPress = 'restart-chats', chats?: string[]) {
    const asked = await this.presses.stops(MINI, press, chats);
    if (!asked.answered || asked.question === null) throw new Error(`no question: ${JSON.stringify(asked)}`);
    return this.answer(asked.question);
  }
  async answer(question: string) {
    const answering = this.presses.restart(MINI, question);
    await settle();
    return answering;
  }
  get stands(): string | null {
    return this.presses.of(MINI)?.map(({ press, stands }) => `${press} ${stands}`).join() ?? null;
  }
  /** What the next start of the app reads. */
  quit(): void {
    this.presses.stop();
    this.link!.set('down');
  }
}
const kept = (): { presses: Record<string, unknown>[] } => JSON.parse(readFileSync(join(dir, MACHINE_PRESSES_FILE), 'utf8'));

describe('the question', () => {
  it('is asked of the machine with the chats that hold terminals there, and hands the window everything but the word that restarts it', async () => {
    const app = new App(new Machine());
    app.machine.stops = { ...YES, quiet: true };
    const asked = await app.presses.stops(MINI, 'end-older-terminals', ['chat-1']);
    expect(app.link!.calls).toEqual([{ name: MACHINE_STOPS_CALL, input: { of: 'terminals', chats: ['chat-1'] } }]);
    expect(asked).toEqual({ answered: true, question: expect.any(String), can: 'yes', quiet: true, stops: [{ kind: 'terminal', terminal: 'p1', session: 's-secret', cwd: '/home/me/secret-folder' }], goesOn: YES.goesOn, known: YES.known });
    await app.answer((asked as { question: string }).question);
    expect(app.machine.asked).toEqual([{ part: 'terminals', start: 'w1', chats: ['chat-1'] }]);
  });

  it('has nothing to press where the machine gives no word for one, or no answer', async () => {
    const app = new App(new Machine());
    app.machine.stops = { ...YES, can: 'nothing', start: undefined };
    expect(await app.presses.stops(MINI, 'restart-chats')).toMatchObject({ answered: true, question: null, can: 'nothing' });
    app.machine.stops = { code: 'grade' };
    expect(await app.presses.stops(MINI, 'restart-chats')).toEqual({ answered: false, why: 'grade' });
    app.link!.peers = [];
    expect(await app.presses.stops(MINI, 'restart-chats')).toEqual({ answered: false, why: 'not-offered' });
    app.cut();
    expect(await app.presses.stops(MINI, 'restart-chats')).toEqual({ answered: false, why: 'offline' });
    expect(app.link!.calls).toHaveLength(2);
  });

  it('one asked under a person or keys that are others as the answer comes is no question', async () => {
    const app = new App(new Machine());
    app.link!.answers.set(MACHINE_STOPS_CALL, () => (app.rebind({ is: 'bound', binding: 'me.keys-2' }), { ok: true, output: YES }));
    expect(await app.presses.stops(MINI, 'restart-chats')).toEqual({ answered: false, why: 'rebound' });
  });

  it('is answered once by its own name: another one’s, or one that was answered, restarts nothing', async () => {
    const app = new App(new Machine());
    const first = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    const second = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    expect(await app.answer(first.question)).toEqual({ is: 'refused', why: 'changed' });
    expect(await app.answer(second.question)).toEqual({ is: 'taken' });
    expect(await app.answer(second.question)).toEqual({ is: 'refused', why: 'changed' });
    expect(app.machine.asked).toHaveLength(1);
  });
});

describe('the binding of the question', () => {
  const OTHERS: [string, Bound][] = [['another person', { is: 'bound', binding: 'you.keys-1' }], ['other keys', { is: 'bound', binding: 'me.keys-2' }], ['nobody', { is: 'none' }], ['one that can’t be read', { is: 'unread' }]];
  it.each(OTHERS)('%s by the press: nothing is sent', async (_, bound) => {
    const app = new App(new Machine());
    const asked = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    app.rebind(bound);
    expect(await app.answer(asked.question)).toEqual({ is: 'refused', why: 'rebound' });
    expect(app.machine.asked).toEqual([]);
    expect(existsSync(join(dir, MACHINE_PRESSES_FILE))).toBe(false);
  });
  it.each(OTHERS)('%s while the person confirms: nothing is sent, and nothing is left written', async (_, bound) => {
    const app = new App(new Machine());
    app.confirming = () => (app.rebind(bound), true);
    expect(await app.press()).toEqual({ is: 'refused', why: 'rebound' });
    expect(app.machine.asked).toEqual([]);
    expect([app.stands, existsSync(join(dir, MACHINE_PRESSES_FILE))]).toEqual([null, false]);
  });
});

describe('the record', () => {
  it('is on the disk before a copy leaves, for its owner alone, and names no session, title, folder or terminal', async () => {
    const app = new App(new Machine());
    const hear = app.machine.hear.bind(app.machine);
    let before = '';
    app.machine.hear = (message) => ((before ||= readFileSync(join(dir, MACHINE_PRESSES_FILE), 'utf8')), hear(message));
    expect(await app.press('restart-chats', ['chat-secret'])).toEqual({ is: 'taken' });
    expect(JSON.parse(before).presses).toEqual([{ ref: MINI, under: 'me.keys-1', press: 'restart-chats', at: new Date(T0).toISOString(), op: { opId: expect.any(String), opCreated: expect.any(String), ledger: 'L1' }, mark: { start: 'start-1', at: T0 + 1 }, taken: false }]);
    expect(before).not.toMatch(/secret|p1|w1/);
    expect(statSync(join(dir, MACHINE_PRESSES_FILE)).mode & 0o777).toBe(0o600);
  });

  it('that can’t be written: nothing is sent, and the window is told so', async () => {
    const app = new App(new Machine());
    rmSync(dir, { recursive: true });
    expect(await app.press()).toEqual({ is: 'refused', why: 'unrecorded' });
    expect([app.machine.asked, app.stands]).toEqual([[], null]);
  });

  it('a person who doesn’t confirm sends nothing, and the question stands', async () => {
    const app = new App(new Machine());
    app.confirming = () => false;
    const asked = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    expect(await app.answer(asked.question)).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    app.confirming = () => true;
    expect(await app.answer(asked.question)).toEqual({ is: 'taken' });
    expect(app.machine.asked).toHaveLength(1);
  });

  it('a channel that ends while the person confirms: nothing goes, then or on the next', async () => {
    const app = new App(new Machine());
    app.confirming = () => (app.cut(), true);
    expect(await app.press()).toEqual({ is: 'refused', why: 'offline' });
    app.back();
    await settle();
    expect([app.machine.asked, app.stands]).toEqual([[], null]);
  });

  it.each(['changed', 'busy', 'no-room', 'no-write', 'older', 'grade', 'read-only', 'state-too-old'])('refused %s there: nothing is under way, and nothing stays written', async (code) => {
    const app = new App(new Machine());
    app.machine.how = { failed: code };
    expect(await app.press()).toEqual({ is: 'refused', why: code });
    expect([app.stands, kept().presses]).toEqual([null, []]);
    app.machine.how = { refused: 'read-only' };
    expect(await app.press()).toEqual({ is: 'refused', why: 'read-only' });
  });

  it('a second press that is refused leaves what is told of the first', async () => {
    const app = new App(new Machine(), { part: RECORD });
    await app.press();
    app.machine.how = { failed: 'busy' };
    expect(await app.press()).toEqual({ is: 'refused', why: 'busy' });
    expect(app.stands).toBe('restart-chats taken');
    expect(kept().presses).toMatchObject([{ taken: true }]);
  });

  it('a failure with no word for it that says that nothing was done is not told as one', async () => {
    const app = new App(new Machine());
    app.machine.how = { failed: 'internal' };
    expect(await app.press()).toEqual({ is: 'sent' });
    expect(app.stands).toBe('restart-chats lost');
  });
});

describe('one press at a time', () => {
  const question = async (app: App, press: RestartPress = 'restart-chats') => ((await app.presses.stops(MINI, press)) as { question: string }).question;
  it('a question that is being confirmed is answered once, and no other press on that part goes meanwhile; not confirmed, it can be again', async () => {
    const app = new App(new Machine());
    let confirm!: (yes: boolean) => void;
    app.confirming = () => new Promise<boolean>((resolve) => (confirm = resolve));
    const first = await question(app);
    const answering = app.presses.restart(MINI, first);
    await settle();
    expect(await app.presses.restart(MINI, first)).toEqual({ is: 'refused', why: 'busy' });
    const second = await question(app);
    expect(await app.presses.restart(MINI, second)).toEqual({ is: 'refused', why: 'busy' });
    confirm(false);
    expect(await answering).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    app.confirming = () => true;
    expect(await app.answer(second)).toEqual({ is: 'taken' });
    expect(app.machine.asked).toHaveLength(1);
  });

  it('nor while nobody has said yet what became of one: its record stays, and it alone is asked about', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    const answering = app.press();
    await settle();
    const written = kept().presses;
    expect(await app.presses.restart(MINI, await question(app))).toEqual({ is: 'refused', why: 'busy' });
    expect(kept().presses).toEqual(written);
    app.cut();
    await answering;
    app.back();
    await settle();
    expect([app.stands, app.machine.asked.length]).toEqual(['restart-chats taken', 1]);
  });

  it('after five minutes without an answer the next one may go, and the first is asked about all the same', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    void app.press();
    await settle();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    app.machine.how = { failed: 'busy' };
    expect(await app.press()).toEqual({ is: 'refused', why: 'busy' });
    expect([app.stands, kept().presses.length]).toEqual(['restart-chats sent', 1]);
    app.machine.how = 'done';
    expect(await app.press()).toEqual({ is: 'taken' });
    expect([app.stands, kept().presses.length]).toEqual(['restart-chats taken', 2]);
    app.quit();
    app.machine.restarted();
    const next = new App(app.machine, { up: false });
    next.back();
    await settle();
    expect([next.stands, kept().presses.length], 'what became of the first is told no more').toEqual(['restart-chats taken', 1]);
  });
});

describe('a lost answer', () => {
  it.each(['going', 'coming'] as const)('of an act lost %s is asked about at the next channel, and never sent again', async (loses) => {
    const app = new App(new Machine());
    app.loses = loses;
    const asked = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    const answering = app.presses.restart(MINI, asked.question);
    await settle();
    app.cut();
    expect(await answering).toEqual({ is: 'sent' });
    expect(app.stands).toBe('restart-chats sent');
    app.back();
    await settle();
    expect(app.machine.asked).toHaveLength(loses === 'going' ? 0 : 1);
    expect(app.stands).toBe(loses === 'going' ? 'restart-chats undone' : 'restart-chats taken');
  });

  it('is asked about after a quit, at the first channel, and the restart is not made twice', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    void app.press();
    await settle();
    app.quit();
    const next = new App(app.machine, { up: false });
    expect(next.stands).toBe('restart-chats sent');
    next.back();
    await settle();
    expect(next.stands).toBe('restart-chats taken');
    expect(app.machine.asked).toHaveLength(1);
    expect(kept().presses).toMatchObject([{ taken: true }]);
  });

  it('is asked about on the machine’s next link where the one it went on was closed', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    void app.press();
    await settle();
    const first = app.link!;
    first.end('closed');
    first.table.close('closed');
    app.linked();
    app.machine.ops.forEach((_, opId) => app.machine.ops.set(opId, { state: 'done', outcome: { state: 'done', result: { taken: true } } }));
    await settle();
    expect([app.stands, app.machine.asked.length]).toEqual(['restart-chats taken', 1]);
  });

  it('that nobody can give any more is told as that, for this run', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    void app.press();
    await settle();
    app.quit();
    app.machine.restarted();
    const next = new App(app.machine, { up: false });
    next.back();
    await settle();
    expect(next.stands).toBe('restart-chats lost');
    expect(kept().presses).toEqual([]);
    next.say({ chats: { is: 'ok' } });
    expect(next.stands, 'a part that is well doesn’t say what became of the press').toBe('restart-chats lost');
    app.machine.how = 'done';
    next.say({ chats: STOPPED });
    await next.press();
    next.say({ chats: { is: 'ok' } });
    expect(next.stands, 'the next press').toBeNull();
  });

  it('written under another person or other keys is dropped and never asked about; while that can’t be told it waits, unshown', async () => {
    const write = async () => {
      const app = new App(new Machine());
      app.loses = 'coming';
      void app.press();
      await settle();
      app.quit();
      return app.machine;
    };
    for (const bound of [{ is: 'bound', binding: 'me.keys-2' }, { is: 'bound', binding: 'you.keys-1' }, { is: 'none' }] as Bound[]) {
      const next = new App(await write(), { up: false });
      next.rebind({ is: 'unread' });
      next.back();
      await settle();
      expect(next.stands).toBeNull();
      expect(kept().presses).toHaveLength(1);
      next.rebind(bound);
      await settle();
      next.rebind({ is: 'bound', binding: 'me.keys-1' });
      await settle();
      expect([next.stands, kept().presses, next.machine.queried]).toEqual([null, [], 0]);
      next.presses.stop();
    }
  });

  it('a damaged file asks about nothing, and takes the next press', async () => {
    writeFileSync(join(dir, MACHINE_PRESSES_FILE), '{"version":1,"presses":[{"ref":7},');
    const app = new App(new Machine());
    expect(app.stands).toBeNull();
    expect(app.logs.join()).toContain('could not be read');
    await app.press();
    expect(kept().presses).toHaveLength(1);
  });
});

describe('a restart that waits for a quiet moment', () => {
  const WAITS: Stops = { ...YES, stops: [], asked: true };
  const waiting = async () => {
    const app = new App(new Machine(), { part: RECORD });
    await app.press();
    app.machine.stops = WAITS;
    return app;
  };
  const looks = (app: App) => app.link!.calls.slice(1);
  const look = async (app: App) => (app.presses.waiting(MINI), await settle(), app.presses.of(MINI)?.[0]);

  it('is asked about while its page is open, once a minute at most, and goes on as long as the machine says that it does', async () => {
    const app = await waiting();
    for (let i = 0; i < 5; i += 1) await look(app);
    expect(looks(app)).toEqual([{ name: MACHINE_STOPS_CALL, input: { of: 'chats' } }]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await look(app)).toMatchObject({ stands: 'taken' });
    expect(looks(app)).toHaveLength(2);
  });

  it.each([['yes', undefined], ['no-room', 'no-room'], ['no-write', 'no-write']] as const)('is over where the machine says %s and no more that one is out: it didn’t happen, and why', async (can, why) => {
    const app = await waiting();
    app.machine.stops = { ...YES, can, ...(can !== 'yes' && { start: undefined }) };
    expect(await look(app)).toEqual({ press: 'restart-chats', at: new Date(T0).toISOString(), stands: 'undone', ...(why && { why }) });
    expect(kept().presses).toEqual([]);
  });

  it('that a full disk ended is asked about further, until there is room for the next press', async () => {
    const app = await waiting();
    app.machine.stops = { ...YES, can: 'no-room', start: undefined };
    await look(app);
    app.machine.stops = YES;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await look(app)).toEqual({ press: 'restart-chats', at: new Date(T0).toISOString(), stands: 'undone' });
    await vi.advanceTimersByTimeAsync(MINUTE);
    await look(app);
    expect(looks(app)).toHaveLength(2);
  });

  it('is left as it is by “nothing”, by an answer that doesn’t come, and by one that nobody can read', async () => {
    const app = await waiting();
    for (const says of [{ ...YES, can: 'nothing', start: undefined }, { code: 'grade' }, { can: 'later' }] as never[]) {
      app.machine.stops = says;
      expect(await look(app)).toMatchObject({ stands: 'taken' });
      await vi.advanceTimersByTimeAsync(MINUTE);
    }
    expect(looks(app)).toHaveLength(3);
    app.say({ chats: { is: 'ok' } });
    expect(app.stands).toBeNull();
  });

  it('is asked about at a new channel once the machine has said how it is, with no page open', async () => {
    const app = await waiting();
    app.cut();
    app.word = { ...app.word!, live: false };
    app.machine.stops = { ...YES, can: 'no-room', start: undefined };
    app.back();
    await settle();
    expect(looks(app)).toEqual([]);
    app.say({ chats: RECORD });
    await settle();
    expect(app.stands).toBe('restart-chats undone');
  });

  it('another start of the machine’s marks ends it only where the machine says that none is out: its clock may have gone back', async () => {
    const app = await waiting();
    app.say({ chats: RECORD }, 'start-2');
    expect(app.stands, 'nothing is told before the machine was asked').toBe('restart-chats taken');
    await settle();
    expect([app.stands, looks(app).length]).toEqual(['restart-chats taken', 1]);
    app.say({ chats: RECORD }, 'start-2');
    await settle();
    expect(looks(app), 'that start was asked about').toHaveLength(1);
    app.machine.stops = { code: 'busy-now' };
    app.say({ chats: RECORD }, 'start-3');
    await settle();
    expect(app.stands, 'no answer').toBe('restart-chats taken');
    app.machine.stops = YES;
    await vi.advanceTimersByTimeAsync(MINUTE);
    await look(app);
    expect(app.stands).toBe('restart-chats forgotten');
  });

  it('that a full disk ended says so no longer once the part has another fault, also where that comes while it is asked about', async () => {
    const full: Stops = { ...YES, can: 'no-room', start: undefined };
    const app = await waiting();
    app.machine.stops = full;
    expect(await look(app)).toMatchObject({ why: 'no-room' });
    app.say({ chats: STOPPED });
    expect(app.presses.of(MINI)![0]).toEqual({ press: 'restart-chats', at: new Date(T0).toISOString(), stands: 'undone' });

    const other = await waiting();
    other.link!.answers.set(MACHINE_STOPS_CALL, () => (other.say({ chats: STOPPED }), { ok: true, output: full }) as CallResult);
    expect(await look(other)).toEqual({ press: 'restart-chats', at: expect.any(String), stands: 'taken' });
  });

  it('is asked about under its own binding alone, and an answer that comes for another press or another person changes nothing', async () => {
    const app = await waiting();
    app.link!.answers.set(MACHINE_STOPS_CALL, () => (app.rebind({ is: 'unread' }), { ok: true, output: YES }) as CallResult);
    await look(app);
    app.rebind({ is: 'bound', binding: 'me.keys-1' });
    expect(app.stands).toBe('restart-chats taken');
    app.rebind({ is: 'unread' });
    await vi.advanceTimersByTimeAsync(MINUTE);
    await look(app);
    expect(looks(app)).toHaveLength(1);
  });

  it('nothing is asked of one that doesn’t wait: a part that stopped, an answer still lost, no press at all', async () => {
    const stopped = new App(new Machine());
    await look(stopped);
    await stopped.press();
    await look(stopped);
    expect(looks(stopped)).toEqual([]);
  });
});

describe('what came of it', () => {
  it('is the machine’s own next statement of that part, never one of before the press', async () => {
    const app = new App(new Machine());
    await app.press();
    app.word = { ...app.word!, parts: { chats: { is: 'ok' } } };
    app.presses.heard();
    expect(app.stands, 'the statement the press was made on').toBe('restart-chats taken');
    app.say({ chats: STOPPED });
    expect(app.stands, 'another part of it moved').toBe('restart-chats taken');
    app.word = { ...app.word!, live: false, mark: { start: 'start-1', at: Date.now() + 99 }, parts: { chats: { is: 'ok' } } };
    app.presses.heard();
    expect(app.stands, 'not of now').toBe('restart-chats taken');
    vi.advanceTimersByTime(100);
    app.say({ terminals: { is: 'ok' }, chats: { is: 'ok' } });
    expect(app.stands).toBeNull();
    expect(kept().presses).toEqual([]);
  });

  it.each([[{ is: 'ok' }], [{ is: 'restarting' }]] as const)('a part that was started and can’t write after that has another fault: the start is told no more (%o)', async (then) => {
    const app = new App(new Machine());
    await app.press();
    app.say({ chats: then });
    app.say({ chats: RECORD });
    expect([app.stands, kept().presses]).toEqual([null, []]);
    await app.press();
    app.say({ chats: { is: 'ok' } });
    app.say({ chats: RECORD });
    expect(app.stands, 'one that was asked for this fault didn’t last').toBe('restart-chats again');
  });

  it('a part that works again and stops within the hour is told as restarted in vain', async () => {
    const app = new App(new Machine());
    await app.press();
    app.say({ chats: { is: 'restarting' } });
    app.say({ chats: STOPPED });
    expect(app.stands).toBe('restart-chats again');
    await app.press();
    app.say({ chats: { is: 'ok' } });
    app.say({ chats: STOPPED });
    expect(app.stands).toBe('restart-chats again');
    app.say({ chats: { is: 'ok' } });
    expect(app.stands).toBeNull();
    await app.press();
    app.say({ chats: { is: 'ok' } });
    vi.setSystemTime(T0 + 61 * MINUTE);
    app.say({ chats: STOPPED });
    expect(app.stands).toBeNull();
  });

  it('a handover that waited is forgotten by a mawsd that started anew, also when the app was closed; a part that had stopped isn’t told so', async () => {
    const app = new App(new Machine(), { part: RECORD });
    await app.press();
    app.say({ chats: RECORD });
    expect(app.stands).toBe('restart-chats taken');
    app.quit();
    const next = new App(app.machine, { up: false });
    next.back();
    next.say({ chats: RECORD }, 'start-2');
    await settle();
    expect(next.stands).toBe('restart-chats forgotten');
    expect(kept().presses).toEqual([]);
    next.say({ chats: STOPPED }, 'start-2');
    await next.press();
    next.say({ chats: STOPPED }, 'start-3');
    await settle();
    expect(next.stands).toBe('restart-chats taken');
  });

  it('older terminals are looked for after the press until none are found, and a look of before it says nothing', async () => {
    const app = new App(new Machine(), { of: 'terminals', part: { is: 'ok' } });
    app.say({ terminals: { is: 'ok' } }, 'start-1', { is: false, asked: T0 - 1 });
    let older = true;
    app.looks = () => app.say({ terminals: { is: 'ok' } }, 'start-1', { is: older, asked: Date.now() });
    await app.press('end-older-terminals');
    expect([app.stands, app.checks]).toEqual(['end-older-terminals taken', 1]);
    older = false;
    await vi.advanceTimersByTimeAsync(3_000);
    expect([app.stands, app.checks]).toEqual([null, 2]);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(app.checks).toBe(2);
    expect(app.lookedWith).toEqual([[], []]);
  });

  it('older terminals of which no answer tells after the press: nobody can say; and the look knows the chats that were named', async () => {
    const app = new App(new Machine(), { of: 'terminals', part: { is: 'ok' } });
    app.say({ terminals: { is: 'ok' } }, 'start-1', { is: true, asked: T0 - 1 });
    app.looks = () => {};
    await app.press('end-older-terminals', ['mine']);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect([app.stands, app.lookedWith[0]]).toEqual(['end-older-terminals lost', ['mine']]);
  });
});

// RW11 H3: ./departures.ts tells it.
describe('a machine that was removed, or enrolled again', () => {
  const mark = { version: 4, hash: 'h', certified: {} };
  const removed = new Map([[MINI as string, { is: 'removed' as const, name: 'mini' }]]);

  it('what was asked of it goes, here and on the disk, with the mark in the same write; what is asked of it since is left', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    void app.press();
    await settle();
    app.cut();
    expect([kept().presses.length, app.presses.departures.mark()]).toEqual([1, null]);
    app.bound = { is: 'unread' }; // nobody can say yet whose it would be
    void app.presses.departures.tell(removed, mark);
    expect([kept(), app.stands]).toEqual([{ version: 1, departures: mark, presses: [] }, null]);

    app.rebind({ is: 'bound', binding: 'me.keys-2' });
    app.back();
    app.say({ chats: STOPPED });
    app.loses = 'coming';
    void app.press();
    await settle();
    app.cut();
    void app.presses.departures.tell(removed, { ...mark, version: 5 });
    expect(kept().presses).toMatchObject([{ under: 'me.keys-2' }]);
    app.quit();
    expect(new App(new Machine(), { up: false }).presses.departures.mark()).toEqual({ ...mark, version: 5 });
  });

  it('a question of it is none any more', async () => {
    const app = new App(new Machine());
    const asked = (await app.presses.stops(MINI, 'restart-chats')) as { question: string };
    app.bound = { is: 'none' };
    void app.presses.departures.tell(removed, mark);
    app.bound = { is: 'bound', binding: 'me.keys-1' };
    expect(await app.answer(asked.question)).toEqual({ is: 'refused', why: 'changed' });
  });

  it('is told again where the disk refuses it', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    void app.press();
    await settle();
    app.cut();
    app.bound = { is: 'none' };
    rmSync(join(dir, MACHINE_PRESSES_FILE));
    mkdirSync(join(dir, MACHINE_PRESSES_FILE, 'in-the-way'), { recursive: true });
    expect(() => void app.presses.departures.tell(removed, mark)).toThrow();
    app.bound = { is: 'bound', binding: 'me.keys-1' };
    expect([app.presses.departures.mark(), app.stands]).toEqual([null, 'restart-chats sent']);
  });
});
