// The hosted store's `inbox` kind (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): this Mac's Messages page,
// whose records and read marks are the spine's Messages service's, reached through mawsd's seam. The kind adds what only
// the endpoint knows: who the machine's one owner is, without which a reply's words are not told, since nothing on the
// machine says who wrote them; and who may press, which press-check.ts judges by the target named here.
//
// Every record is the machine's owners' (`whose: machine`), which the hub resolves, so the stamp holds no member: the
// source's mark, the one owner, and the records' own version. Null where the owners cannot be read.
//
// A press is a `read`, which marks what it names, any number of times the same; or a `reply`, which goes through the words
// door as the `message` kind's does (../message/door.ts) and is kept under its message before its receipt, so a press
// handed again after a daemon died between the two is kept then, from the door's kept verdict; or a `file`, which sends
// one file a message links as a record of a kind of its own (./files.ts).
//
// Nothing here logs content.
import { createHash } from 'node:crypto';
import type { Press } from 'org-protocol';
import { inboxActOf, type ReadReceipt } from '@shared/inbox-store/press';
import { INBOX_KIND, INBOX_PROJECTION } from '@shared/inbox-store/records';
import type { InboxSource } from '@shared/inbox-store/source';
import type { WordsDoor } from '@shared/message-store/reply';
import { replyDoor } from '../message/door';
import type { DoorAnswer, DoorContext, KindAdmit, KindRead, StoreKind } from '../store/kind';
import { MessageFiles, type MessageFilesDeps } from './files';

export type InboxKindDeps = {
  /** `false`: built and off, so the hub drops what it held. */
  on: boolean;
  source: InboxSource;
  door: WordsDoor;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** Where the files sent from messages are kept (./files.ts). */
  filesPlace: MessageFilesDeps['place'];
  now(): number;
  log(line: string): void;
};

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null }, records: [] };

export class InboxKind {
  readonly kind: StoreKind;
  readonly files: MessageFiles;
  readonly #deps: InboxKindDeps;
  readonly #door: ReturnType<typeof replyDoor>;
  readonly #watchers = new Set<() => void>();
  /** What the latest stamp was made of: a read answers from that alone. */
  #bound: { mark: string; owner: string | null } | null = null;

  constructor(deps: InboxKindDeps) {
    this.#deps = deps;
    this.#door = replyDoor({ kind: INBOX_KIND, door: deps.door, now: deps.now, log: deps.log });
    this.files = new MessageFiles({ on: deps.on, source: deps.source, place: deps.filesPlace, now: deps.now, log: deps.log });
    this.kind = {
      name: INBOX_KIND,
      form: 'whole',
      stamp: () => this.#stamp(),
      watch: (changed) => this.#watch(changed),
      read: () => this.#read(),
      stub: () => ({ title: 'Messages', state: 'inbox' }), // a record is split long before the bound a stub is for
      open: async () => null,
      admit: (press) => this.#admit(press),
      door: (press, ctx) => this.#run(press, ctx),
    };
  }

  /** The org's head or its certificates moved: the machine may have another number of owners. */
  headMoved(): void {
    for (const changed of [...this.#watchers]) changed();
  }

  #watch(changed: () => void): () => void {
    if (!this.#deps.on) return () => {};
    const stop = this.#deps.source.watch(changed);
    this.#watchers.add(changed);
    return () => {
      stop();
      this.#watchers.delete(changed);
    };
  }

  /** The machine's one owner, null where it has more; undefined where its owners cannot be read. */
  async #owner(): Promise<string | null | undefined> {
    const read = this.#deps.machineOwners();
    const owners = await read.owners.catch(() => null);
    return owners === null || owners.length === 0 || !read.stands() ? undefined : owners.length === 1 ? owners[0]! : null;
  }

  async #stamp(): Promise<string | null> {
    if (!this.#deps.on) return 'off';
    this.#bound = null;
    const owner = await this.#owner();
    if (owner === undefined) return null;
    const mark = this.#deps.source.mark();
    this.#bound = { mark, owner };
    return createHash('sha256').update(JSON.stringify([INBOX_KIND, INBOX_PROJECTION, mark, owner])).digest('hex');
  }

  async #read(): Promise<KindRead | null> {
    if (!this.#deps.on) return OFF_READ;
    const bound = this.#bound;
    if (bound === null) return null;
    const read = await this.#deps.source.read({ owner: bound.owner });
    // the source has told of a mark that moved since the stamp, and a head that moved tells too: the next pass reads
    if (read === null || read.mark !== bound.mark || (await this.#owner()) !== bound.owner) return null;
    return { form: 'whole', status: { on: true, set: null }, records: read.records };
  }

  async #admit(press: Press): Promise<KindAdmit> {
    if (!this.#deps.on) return { ok: false, refusal: 'switched-off' };
    const act = inboxActOf(press);
    if (act === null) return { ok: false, refusal: 'malformed' };
    if (act.act !== 'reply') return { ok: true, target: { of: 'machine' }, stands: () => true };
    return this.#door.admit({ of: 'converse', session: act.line.session, machine: true });
  }

  async #run(press: Press, ctx: DoorContext): Promise<DoorAnswer> {
    const act = inboxActOf(press);
    if (act === null) return { is: 'refusal', refusal: 'malformed' };
    const { source } = this.#deps;
    if (act.act === 'read') {
      const read = await source.saw(act.line.names, () => ctx.holds(), Date.parse(ctx.recorded));
      if (read === null) return { is: 'wait', why: 'not-marked' };
      return { is: 'receipt', receipt: { v: 1, key: act.line.key, act: 'read', read } satisfies ReadReceipt };
    }
    if (act.act === 'file') return this.files.run(press, act.line, ctx);
    const { line, message } = act;
    return this.#door.run(press, line, ctx, {
      may: () => true,
      async settle(verdict) {
        if (verdict.verdict === 'applied') {
          const held = verdict.delivery === 'held' && verdict.hold !== 'lane'; // MAWS starts again a session it stopped itself
          const kept = await source.replied({ key: line.key, message, session: line.session, text: line.text, state: held ? 'held' : 'sent', why: held ? verdict.words : null });
          if (!kept) return { is: 'wait', why: 'not-kept' };
        }
        return { is: 'receipt', receipt: verdict };
      },
    });
  }
}
