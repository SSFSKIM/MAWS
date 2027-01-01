// RW9 F6: a chat's start on another machine under cuts, quits and that machine's restarts, over the link's own act table,
// the messages' file on a real disk, and a machine this file plays. Of each it holds: how many chats there are, what the
// person's page is told, and whether the first message may go by itself.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { endableClientRef } from '@shared/ipc/client';
import type { ChatStart, ChatStartInput } from '@shared/ipc/schema/intent';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import { ActTable, type ActHandle, type ActRequest } from '../machines/remote/acts';
import type { RemoteLink } from '../machines/remote/link';
import { timingOf } from '../machines/remote/timing';
import type { SignedIn } from '../org/session';
import { ChatStarts } from './starts';
import { startIntents } from './index';
import { intentStore, type KeptIntent } from './store';

const CHAT = addressOf(MINI, 'app-new' as AppSessionId);
const MESSAGE = '11111111-1111-4111-8111-111111111111';
const INPUT: ChatStartInput = { tab: 'tab-1', machine: MINI, name: 'mini', message: MESSAGE, pressedAt: 0, spawn: { checkout: '/home/me/secret-folder', permission_mode: 'default', folder: 'w.w', until: 'ready' } };

const apps: App[] = [];
// Every write of every store made here, `startIntents`' own among them
const writes = new Set<Promise<void>>();
vi.mock('./store', async (original) => {
  const real = await original<typeof import('./store')>();
  const kept = (writing: Promise<void>) => {
    writes.add(writing);
    return writing.finally(() => writes.delete(writing));
  };
  return {
    ...real,
    intentStore: (...of: Parameters<typeof real.intentStore>) => {
      const store = real.intentStore(...of);
      const { save, saveStarts } = store;
      store.save = (now, sync) => kept(save(now, sync));
      store.saveStarts = (now) => kept(saveStarts(now));
      return store;
    },
  };
});
let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-starts-'))));
afterEach(async () => {
  // A reported outcome and even the rename can precede the last fsync. Stop the producers, then drain
  // what they had asked for before removing the directory (a restart test has two stores).
  for (const app of apps.splice(0)) {
    app.starts.stop();
    app.link?.table.close('closed');
  }
  while (writes.size > 0) await Promise.allSettled(writes);
  rmSync(dir, { recursive: true, force: true });
});

/** The machine: its services' ledger, and the chats it started. */
class Machine {
  chats = 0;
  how: 'done' | 'working' | { refused: string; folder?: true } = 'done';
  /** Who asks is not the member who started it, or may no longer see it. */
  tells = true;
  readonly ops = new Map<string, Record<string, unknown>>();
  hear(message: DeviceMessage): Record<string, unknown>[] {
    if (message.t === 'act') {
      const { opId } = message.action;
      if (this.ops.has(opId)) throw new Error('a second copy of a start reached the machine');
      if (this.how === 'working') {
        this.chats += 1;
        this.ops.set(opId, { state: 'in-progress' });
        return [{ t: 'ack', opId, state: 'accepted' }];
      }
      if (this.how === 'done') this.chats += 1;
      const outcome = { state: 'done', result: this.how === 'done' ? { status: 'ok', appSessionId: 'app-new' } : { status: 'refused', reason: this.how.refused, ...(this.how.folder && { folder: true }) } };
      this.ops.set(opId, { state: 'done', outcome });
      return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome }];
    }
    if (message.t !== 'query') return [];
    const { opId } = message;
    if (!this.tells) return [{ t: 'queried', opId, state: 'refused', reason: 'grade' }];
    return [{ t: 'queried', opId, ...(this.ops.get(opId) ?? { state: 'not-received', ledger: 'L1' }) }];
  }
  /** Its own ledger settles what it was at, as it starts again. */
  restarted(): void {
    for (const [opId, op] of this.ops) if (op.state === 'in-progress') this.ops.set(opId, { state: 'done', outcome: { state: 'done', result: { status: 'ok', appSessionId: 'app-new' } } });
  }
}

const sign = async (request: Record<string, unknown>) => ({ ok: true, action: { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: new Date().toISOString(), ...request, stepUp: 'B'.repeat(86) } });

class CutLink extends FakeLink {
  table!: ActTable;
  override act = (request: ActRequest): ActHandle => this.table.act(request, this.ended());
  override requery = (op: Parameters<ActTable['requery']>[0]): ActHandle => this.table.requery(op, this.ended());
}

class App {
  link: CutLink | null = null;
  loses: 'nothing' | 'going' | 'coming' = 'nothing';
  lost = 0;
  readonly page = endableClientRef(`page-${Math.random()}`);
  readonly said: ChatStart[] = [];
  readonly gone: string[] = [];
  readonly store = intentStore(join(dir, 'intents.json'), () => {});
  readonly starts: ChatStarts;
  readonly #onRemote = new Set<() => void>();

  constructor(readonly machine: Machine, up = true) {
    apps.push(this);
    this.linked(up);
    this.starts = new ChatStarts({
      store: this.store,
      remote: () => this.link as RemoteLink | null,
      onRemote: (listener) => (this.#onRemote.add(listener as () => void), () => void this.#onRemote.delete(listener as () => void)),
      now: () => Date.now(),
      changed: (start) => void this.said.push(start),
      gone: (tab) => void this.gone.push(tab),
      log: () => {},
    });
  }

  /** The machine's link, made anew. */
  linked(up = true): void {
    const link = (this.link = new CutLink());
    link.peers = ['rl2.executor.machine', 'rl2.folders.start', 'rl2.ledger-names'];
    if (!up) link.set('down');
    const channel = () => link.peerCapabilities() !== null;
    link.table = new ActTable({
      machine: MINI as MachineRef,
      signedIn: () => ({ identity: { org: 'org-1', member: 'm1', device: 'd1' }, stepUp: { sign } }) as unknown as SignedIn,
      send: (message) => {
        if (!channel()) return false;
        if (this.loses === 'going') return (this.lost += 1), true;
        for (const answer of this.machine.hear(message)) if (this.loses === 'nothing') setTimeout(() => channel() && link.table.receive(answer as never), 5);
        return true;
      },
      current: channel,
      peerCapabilities: () => link.peerCapabilities(),
      timing: timingOf(),
      now: () => Date.now(),
      log: () => {},
    });
    if (up) link.table.told({ machine: 'L1' });
    for (const listener of [...this.#onRemote]) listener();
  }
  cut(): void {
    this.link!.lose();
    this.link!.table.onLost();
  }
  back(): void {
    this.loses = 'nothing';
    if (this.link!.state() !== 'up') this.link!.set('up');
    this.link!.relink([...this.link!.peers]);
    this.link!.table.told({ machine: 'L1' });
    this.link!.table.onCurrent();
  }
  get now(): ChatStart | undefined {
    return this.starts.list()[0];
  }
}
const file = () => JSON.parse(readFileSync(join(dir, 'intents.json'), 'utf8')) as { intents: { id: string }[]; starts?: Record<string, unknown>[] };
const until = (read: () => unknown, value: unknown) => expect.poll(read, { timeout: 5_000, interval: 5 }).toEqual(value);

describe('a chat’s start on another machine', () => {
  it('is on the disk before it leaves, with no word and no path, and stays there with its message until the words are the chat’s', async () => {
    const app = new App(new Machine());
    let atMachine: unknown = null;
    const hear = app.machine.hear.bind(app.machine);
    app.machine.hear = (message) => ((atMachine ??= file()), hear(message));
    expect(app.starts.begin(INPUT, app.page)).toEqual({ joined: false });
    expect(app.said[0]).toMatchObject({ tab: 'tab-1', stands: 'going', message: MESSAGE }); // said in the press's own step
    await until(() => app.now?.stands, 'started');
    expect((atMachine as ReturnType<typeof file>).starts).toEqual([expect.objectContaining({ tab: 'tab-1', stands: 'going', op: expect.objectContaining({ ledger: 'L1' }) })]);
    expect(JSON.stringify(atMachine)).not.toContain('secret-folder');
    expect(app.now).toMatchObject({ session: CHAT, cut: false });
    expect(app.starts.take('tab-1', app.page)).toEqual({ won: true, sends: true });

    await app.store.save(() => [{ id: MESSAGE, kind: 'message', stands: 'out', machine: 'mini' } as unknown as KeptIntent], true);
    expect(file()).toMatchObject({ intents: [{ id: MESSAGE }], starts: [{ message: MESSAGE, stands: 'started', session: CHAT }] });
    expect(app.gone).toEqual([]);
    app.starts.over('tab-1');
    expect(app.gone).toEqual(['tab-1']);
    await until(() => file().starts, undefined);
    expect(file()).toMatchObject({ intents: [{ id: MESSAGE }] });
  });

  it('joins a second press, from this page or another, and starts one chat', async () => {
    const app = new App(new Machine());
    app.starts.begin(INPUT, app.page);
    expect(app.starts.begin({ ...INPUT, message: '22222222-2222-4222-8222-222222222222' }, endableClientRef('other'))).toEqual({ joined: true });
    await until(() => app.now?.stands, 'started');
    expect(app.starts.begin(INPUT, app.page)).toEqual({ joined: true });
    expect(app.machine.chats).toBe(1);
    expect(app.now?.message).toBe(MESSAGE);
  });

  it('whose answer a short cut loses is asked about, and its message still goes by itself', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    app.starts.begin(INPUT, app.page);
    await until(() => app.machine.chats, 1);
    app.cut();
    await until(() => app.now?.asking, true);
    app.back();
    await until(() => app.now?.stands, 'started');
    expect(app.machine.chats).toBe(1);
    expect(app.starts.take('tab-1', app.page)).toEqual({ won: true, sends: true });
  });

  it('is asked about on a machine that went back to a version without such starts, and settled by its ledger', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    app.starts.begin(INPUT, app.page);
    await until(() => app.machine.chats, 1);
    app.cut();
    app.link!.peers = ['rl2.executor.machine', 'rl2.ledger-names'];
    app.back();
    await until(() => app.now?.stands, 'started');
    expect(app.machine.chats).toBe(1);
  });

  it('starts nothing once its machine was away for 5 s, and can be pressed again', async () => {
    const app = new App(new Machine());
    app.cut();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      app.starts.begin(INPUT, app.page);
      await until(() => app.now?.stands, 'going');
      await new Promise((resolve) => setTimeout(resolve, 20)); // confirmed, and waiting for a channel
      vi.setSystemTime(Date.now() + 5_001);
      app.back();
      await until(() => app.now?.stands, 'not-started');
      expect(app.now?.why).toEqual({ from: 'link', reason: 'offline', words: 'Not started: mini doesn’t answer' });
      expect(app.machine.chats).toBe(0);
      expect(app.starts.begin(INPUT, app.page)).toEqual({ joined: false });
      await until(() => app.machine.chats, 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('that never came is known not to have been', async () => {
    const app = new App(new Machine());
    app.loses = 'going';
    app.starts.begin(INPUT, app.page);
    await until(() => app.lost, 1);
    app.cut();
    app.back();
    await until(() => app.now?.stands, 'not-started');
    expect(app.now?.why).toEqual({ from: 'link', reason: 'not-sent' });
    app.starts.over('tab-1');
    expect(app.starts.begin(INPUT, app.page)).toEqual({ joined: false });
    await until(() => app.machine.chats, 1);
  });

  it('after a quit is asked about, and the chat it started waits for the person’s own Send', async () => {
    const machine = new Machine();
    machine.how = 'working';
    const first = new App(machine);
    first.starts.begin(INPUT, first.page);
    await until(() => machine.chats, 1);
    first.starts.stop();
    const second = new App(machine, false);
    await second.starts.start();
    expect(second.now).toMatchObject({ stands: 'going', cut: true, message: MESSAGE });
    machine.restarted(); // and that machine's host too
    second.back();
    await until(() => second.now?.stands, 'started');
    expect(machine.chats).toBe(1);
    expect(second.starts.take('tab-1', second.page)).toEqual({ won: true, sends: false });
    // a page that ended before it was done with it leaves it to the next, which is told
    const told = second.said.length;
    second.page.end();
    expect(second.said.length).toBe(told + 1);
    expect(second.starts.take('tab-1', endableClientRef('next'))).toEqual({ won: true, sends: false });
    second.starts.over('tab-1');
    await until(() => file().starts, undefined);
  });

  it('is asked about over the next link when its own ends', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    app.starts.begin(INPUT, app.page);
    await until(() => app.machine.chats, 1);
    const old = app.link!;
    old.end('closed');
    old.table.close('closed');
    app.loses = 'nothing';
    app.linked();
    await until(() => app.now?.stands, 'started');
    expect(app.machine.chats).toBe(1);
  });

  it('is never said not to have been to one its machine doesn’t tell: another member by now, or one who lost the right', async () => {
    const app = new App(new Machine());
    app.loses = 'coming';
    app.starts.begin(INPUT, app.page);
    await until(() => app.machine.chats, 1);
    app.machine.tells = false;
    app.cut();
    app.back();
    await until(() => app.now?.stands, 'unknown');
    expect(app.machine.chats).toBe(1);
  });

  it('says whose word a refusal is', async () => {
    const app = new App(new Machine());
    app.machine.how = { refused: 'replaced', folder: true };
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.stands, 'not-started');
    expect(app.now?.why).toEqual({ from: 'folder', reason: 'replaced' });
    app.starts.over('tab-1');
    app.machine.how = { refused: 'untrusted' };
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.why, { from: 'machine', reason: 'untrusted' });
    app.starts.over('tab-1');
    app.link!.peers = ['rl2.executor.machine'];
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.why, { from: 'link', reason: 'not-offered', words: expect.any(String) });
  });

  it('makes way for the next press once it came to nothing, and can be let go only while its machine is away for long', async () => {
    const app = new App(new Machine());
    app.machine.how = { refused: 'untrusted' };
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.stands, 'not-started');
    app.machine.how = 'working';
    expect(app.starts.begin(INPUT, app.page)).toEqual({ joined: false });
    expect(app.gone).toEqual([]);
    app.starts.over('tab-1');
    expect(app.now?.stands).toBe('going');
    app.page.end();
    app.starts.over('tab-1');
    expect(app.now).toBeUndefined();
  });

  it('goes nowhere where it can’t be written down', async () => {
    const app = new App(new Machine());
    rmSync(dir, { recursive: true, force: true });
    const blocked = vi.spyOn(app.store, 'saveStarts').mockRejectedValue(new Error('disk full'));
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.stands, 'not-started');
    expect(app.machine.chats).toBe(0);
    blocked.mockRestore();
  });
});

describe('whether its first message goes by itself', () => {
  it.each(['before admission', 'after admission'])('does not restart the five seconds when the first message crosses into the book (%s)', async (back) => {
    const app = new App(new Machine());
    const commands = new Map<string, (input: unknown, ctx: { client: typeof app.page }) => unknown>();
    const call = (name: string, input: unknown) => commands.get(name)!(input, { client: app.page });
    const route = vi.fn();
    const intents = startIntents({
      userData: dir, local: 'LocalMachineRef0000000' as MachineRef, here: {} as never,
      remote: { remote: () => app.link, onRemote: () => () => {}, nameOf: () => 'mini', route, outcome: vi.fn(), conversation: () => 'eng', named: () => null, linked: () => false },
      register: (name, handler) => void commands.set(name, handler as never),
      emit: () => {}, log: () => {}, notify: () => {},
    });
    try {
      await call('intent.startChat', INPUT);
      await until(() => intents.starting(), [CHAT]);
      vi.useFakeTimers({ toFake: ['Date'] });
      app.cut();
      vi.setSystemTime(Date.now() + 1_000);
      expect(await call('intent.startTake', { tab: INPUT.tab })).toEqual({ won: true, sends: true });
      const begin = () => call('intent.begin', { id: MESSAGE, to: CHAT, pressedAt: Date.now(), conversation: 'eng', draft: null, stored: false, after: false, files: false, text: 'first' });
      if (back === 'after admission') await begin();
      vi.setSystemTime(Date.now() + 4_500);
      app.back();
      if (back === 'before admission') await begin();
      await intents.book.send(MESSAGE, 1, 'session.send', { appSessionId: CHAT, content: 'first' }, app.page);
      expect(route).not.toHaveBeenCalled();
      expect(intents.book.list()).toMatchObject([{ stands: 'not-sent', text: 'first' }]);
    } finally {
      vi.useRealTimers();
      intents.stop();
      await intents.book.written(MESSAGE);
    }
  });

  it('not once the page that was pressed in has ended, nor for a page that is not that one', async () => {
    const app = new App(new Machine());
    app.starts.begin(INPUT, app.page);
    await until(() => app.now?.stands, 'started');
    const other = endableClientRef('other');
    expect(app.starts.take('tab-1', other)).toEqual({ won: false, sends: false });
    app.page.end();
    expect(app.starts.take('tab-1', other)).toEqual({ won: true, sends: false });
  });

  it('not once the machine was out of reach for longer than a message waits', async () => {
    vi.useFakeTimers();
    try {
      const app = new App(new Machine());
      app.machine.how = 'working';
      app.starts.begin(INPUT, app.page);
      await vi.waitFor(() => expect(app.machine.chats).toBe(1));
      app.cut();
      await vi.advanceTimersByTimeAsync(4_900);
      expect(app.now?.cut).toBe(false);
      app.back();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(app.now?.cut).toBe(false); // however long the start takes
      app.cut();
      await vi.advanceTimersByTimeAsync(5_001);
      expect(app.now?.cut).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('keeps the words in the box when the Mac slept through the cut (already reconnected: %s)', async (back) => {
    vi.useFakeTimers();
    try {
      const app = new App(new Machine());
      app.starts.begin(INPUT, app.page);
      await vi.waitFor(() => expect(app.now?.stands).toBe('started'));
      app.cut();
      vi.setSystemTime(Date.now() + 6_000); // no timer fired, and the link still reads up
      if (back) app.back();
      expect(app.starts.take('tab-1', app.page)).toEqual({ won: true, sends: false });
      expect(app.now?.cut).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
