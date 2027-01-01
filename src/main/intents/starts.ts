// RW9 F6 (docs/doperpowers/specs/2026-12-30-rw9-folder-before-a-chat-design.md, F6): a chat's start on another machine, from
// the press to the chat. It is one act of that machine's (`session.spawn`), and the first message is another, an ordinary
// message (./book.ts) under an id chosen here with the press; so each has an answer of its own.
//
// - The start is written down before it leaves, in the messages' file (./store.ts): its operation, its machine, its tab
//   and that message's id, and no word of it. Whatever becomes of the answer (a lost link, a quit, that machine's own
//   restart), the same operation is asked about, by itself, until its machine says; so there is one chat at most.
// - One start of a tab at a time: another press of it, from whichever window, joins the one that is there.
// - The chat's first message goes by itself only from the page that was pressed in, while nothing came between: `cut` once
//   that page or this app ended, or the machine was out of reach for longer than a message waits for it (GRACE_MS). A cut
//   one brings its words to the chat's box, and the person sends them.
// - One page moves the words into the chat (`take`), and the record goes when it says that they are there for good
//   (`over`), the New chat, whose intent has them until then, being discarded first. A run that ends before that leaves
//   it to the next. Whether the message had left by then is told by its own record, which was on the disk before it did,
//   in the same file, and stays there while the start does (`names`): with one it is asked about, never sent again.
import type { ClientRef } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import type { CommandOutput } from '@shared/ipc/schema';
import type { ChatStart, ChatStartInput } from '@shared/ipc/schema/intent';
import { FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { AppSessionId } from '@shared/graph/ids';
import { GRACE_MS } from '@shared/intent/words';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { ActHandle, ActOutcome, RemoteLink } from '../machines/remote/link';
import { outcomeAsResult } from '../lane-b/remote-outcomes';
import { hasEnded } from './book';
import type { KeptStart } from './store';
import { horizonOf, linkBy, reachOf, type RemoteWayDeps } from './ways';

export interface StartsDeps extends Pick<RemoteWayDeps, 'remote' | 'onRemote' | 'now'> {
  store: { starts(): Promise<KeptStart[]>; saveStarts(now: () => KeptStart[]): Promise<void> };
  changed(start: ChatStart): void;
  gone(tab: string, message: string): void;
  log(line: string): void;
}

type Rec = ChatStart & {
  op: KeptStart['op'] | null; // null: nothing of it has left
  /** The page that was pressed in, whose memory has the words as they were. */
  page: ClientRef | null;
  /** The page that moves the words into the chat. */
  taker: ClientRef | null;
  /** Recheck the wall clock if a timer slept through the loss. */
  check?: () => number;
  off: () => void;
};

type End = Pick<Rec, 'stands'> & Partial<Pick<Rec, 'session' | 'why'>>;

const saidOf = ({ op: _op, page: _page, taker: _taker, check: _check, off: _off, ...said }: Rec): ChatStart => (void [_op, _page, _taker, _check, _off], said);
const keptOf = (rec: Rec): KeptStart[] => {
  if (rec.op === null) return [];
  const { tab, machine, name, message, pressedAt, stands, session, why } = rec;
  return [{ tab, machine, name, message, pressedAt, stands, session, why, op: rec.op }];
};

export class ChatStarts {
  readonly #recs = new Map<string, Rec>();
  #stopped = false;

  constructor(private readonly deps: StartsDeps) {}

  /** What the last run left, and each start whose end it did not know asked about. */
  async start(): Promise<void> {
    for (const kept of await this.deps.store.starts()) {
      const rec: Rec = { ...kept, asking: false, cut: true, page: null, taker: null, off: () => {} };
      this.#recs.set(rec.tab, rec);
      if (rec.stands === 'going') void this.#ask(rec, null);
    }
  }

  stop(): void {
    this.#stopped = true;
    for (const rec of this.#recs.values()) rec.off();
  }

  list(): ChatStart[] {
    return [...this.#recs.values()].map(saidOf);
  }

  /** The chats that are there and whose words are not yet. */
  started(): string[] {
    return [...this.#recs.values()].flatMap(({ session }) => (session === null ? [] : [session]));
  }

  /** Whether a start's message is that one: what became of it is the start's to know, for as long as it stands. */
  names(message: string): boolean {
    return [...this.#recs.values()].some((rec) => rec.message === message);
  }

  /** Taking the chat and handing its message to the book are two IPCs. Keep one deadline through both. */
  sendBy(message: string): number {
    const rec = [...this.#recs.values()].find((start) => start.message === message);
    return rec?.cut ? 0 : rec?.check?.() ?? Infinity;
  }

  /** The press. `joined`: the tab has a start already, and nothing is made; one that came to nothing makes way. */
  begin(input: ChatStartInput, page: ClientRef): { joined: boolean } {
    const { spawn, ...asked } = input;
    const was = this.#recs.get(asked.tab);
    if (was?.stands === 'going' || was?.stands === 'started') return { joined: true };
    was?.off();
    const rec: Rec = { ...asked, stands: 'going', asking: false, cut: false, session: null, why: null, op: null, page, taker: null, off: () => {} };
    this.#recs.set(rec.tab, rec);
    this.#watch(rec, page);
    this.#say(rec);
    const link = this.deps.remote(rec.machine);
    if (link === null) this.#end(rec, { stands: 'not-started', why: { from: 'link', reason: 'offline' } });
    else void this.#run(rec, link, spawn);
    return { joined: false };
  }

  /** A page has the tab, and the chat is there: whether the words are its to move, and whether they go by themselves. */
  take(tab: string, page: ClientRef): CommandOutput<'intent.startTake'> {
    const rec = this.#recs.get(tab);
    if (rec === undefined || rec.stands !== 'started') return { won: false, sends: false };
    rec.check?.();
    if (!rec.cut && rec.page !== null && rec.page.id !== page.id) return { won: false, sends: false }; // the words are the presser's
    if (rec.taker !== null && rec.taker.id !== page.id && !hasEnded(rec.taker)) return { won: false, sends: false };
    rec.taker = page;
    page.onGone(() => {
      if (rec.taker !== page) return;
      rec.taker = null; // another page's to do, which this tells
      this.#say(rec);
    });
    return { won: true, sends: !rec.cut };
  }

  /** The words are where they belong, the person has heard that nothing was started, or lets go of a start that is away for long: its chat, if it comes, is one without a message. */
  over(tab: string): void {
    const rec = this.#recs.get(tab);
    if (rec === undefined || (rec.stands === 'going' && !rec.cut)) return;
    this.#forget(rec);
    void this.#save().catch((error: Error) => this.deps.log(`that a chat's start is over could not be written down: ${error.message}`));
  }

  #forget(rec: Rec): void {
    if (this.#recs.get(rec.tab) !== rec) return;
    rec.off();
    this.#recs.delete(rec.tab);
    this.deps.gone(rec.tab, rec.message);
  }

  #save(): Promise<void> {
    return this.deps.store.saveStarts(() => [...this.#recs.values()].flatMap(keptOf));
  }

  #say(rec: Rec): void {
    if (this.#recs.get(rec.tab) === rec) this.deps.changed(saidOf(rec));
  }

  #end(rec: Rec, to: End): void {
    if (this.#recs.get(rec.tab) !== rec) return;
    Object.assign(rec, { asking: false, ...to });
    if (rec.op !== null) void this.#save().catch((error: Error) => this.deps.log(`the end of a chat's start could not be written down: ${error.message}`));
    this.#say(rec);
  }

  /** What comes between the press and the message: the page's end, and a machine out of reach for too long. */
  #watch(rec: Rec, page: ClientRef): void {
    const reach = reachOf(this.deps, rec.machine);
    const cut = () => {
      if (rec.cut) return;
      rec.cut = true;
      this.#say(rec);
    };
    let away: ReturnType<typeof setTimeout> | null = null;
    let until = Infinity;
    const lost = () => {
      if (rec.cut || away !== null) return;
      until = this.deps.now() + GRACE_MS;
      away = setTimeout(cut, GRACE_MS);
      away.unref?.();
    };
    rec.check = () => {
      if (this.deps.now() >= until) cut();
      return until;
    };
    const look = () => {
      const there = reach.channel();
      if (!there) lost();
      else if (away !== null) {
        rec.check?.();
        clearTimeout(away);
        away = null;
        until = Infinity;
      }
      const asking = !there && rec.op !== null && rec.stands === 'going';
      if (asking === rec.asking || rec.stands !== 'going') return;
      rec.asking = asking;
      this.#say(rec);
    };
    const offs = [reach.onChange(look, lost, cut), page.onGone(cut)];
    rec.off = () => {
      if (away !== null) clearTimeout(away);
      offs.forEach((off) => off());
    };
    look();
  }

  async #run(rec: Rec, link: RemoteLink, args: ChatStartInput['spawn']): Promise<void> {
    const handle = link.act({
      action: 'session.spawn',
      args,
      executor: 'machine',
      stepUp: 'required',
      requires: FOLDER_STARTS_CAPABILITY,
      leaving: async ({ opId, opCreated, ledger }) => {
        if (this.#recs.get(rec.tab) !== rec) throw new Error('the person let go of this start');
        const was = rec.op;
        rec.op = { opId, opCreated, ledger };
        await this.#save().catch((error: Error) => {
          rec.op = was;
          this.deps.log(`a chat's start could not be written down, so it did not go: ${error.message}`);
          throw error;
        });
      },
      noted: ({ ledger }) => {
        if (rec.op !== null) rec.op = { ...rec.op, ledger };
        void this.#save().catch(() => {}); // it stands as it was written: with another name of the ledger, nothing is proven by it
      },
    });
    await this.#ask(rec, handle);
  }

  /** The act's own end, or its operation's, asked over each link of its machine's until one says. */
  async #ask(rec: Rec, handle: ActHandle | null): Promise<void> {
    for (let spent: RemoteLink | null = null; ; ) {
      let outcome: ActOutcome;
      if (handle !== null) {
        spent = this.deps.remote(rec.machine);
        outcome = await handle.outcome;
        handle = null;
      } else {
        if (rec.op === null) return this.#end(rec, { stands: 'not-started', why: { from: 'link', reason: 'offline' } });
        if (!rec.asking) {
          rec.asking = true;
          this.#say(rec);
        }
        const link = await linkBy(this.deps, rec.machine, horizonOf(rec.op), spent);
        if (this.#stopped || this.#recs.get(rec.tab) !== rec) return;
        if (link === null) return this.#end(rec, { stands: 'unknown' });
        spent = link;
        outcome = await link.requery({ ...rec.op, executor: 'machine' }).outcome;
      }
      if (this.#stopped || this.#recs.get(rec.tab) !== rec) return;
      if (outcome.state === 'unknown' && outcome.reason === 'closed') continue; // that link ended; the next one is asked
      return this.#end(rec, this.#endOf(rec, outcome));
    }
  }

  #words(rec: Rec, outcome: ActOutcome): string {
    const said = outcomeAsResult('session.spawn', rec.name, outcome);
    return said.ok ? '' : said.error.message;
  }

  #endOf(rec: Rec, outcome: ActOutcome): End {
    switch (outcome.state) {
      case 'done': {
        const said = outcome.result as CommandOutput<'session.spawn'>;
        if (said.status === 'ok') return { stands: 'started', session: addressOf(rec.machine as MachineRef, said.appSessionId as AppSessionId), why: null };
        return { stands: 'not-started', why: { from: said.folder === true ? 'folder' : 'machine', reason: said.reason } };
      }
      case 'failed':
        return { stands: 'not-started', why: { from: 'machine', reason: ((outcome.error ?? ipcError('internal', 'the start failed')) as { message: string }).message } };
      case 'refused':
        return { stands: 'not-started', why: { from: 'link', reason: outcome.reason, words: this.#words(rec, outcome) } };
      case 'not-sent':
        return { stands: 'not-started', why: { from: 'link', reason: 'not-sent' } };
      default:
        return { stands: 'unknown' };
    }
  }
}
