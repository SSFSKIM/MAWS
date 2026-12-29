// The machine's `folder` feed (RW9 F1, behind `rl2.folders`; docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md,
// "The wire"): the changes in one folder no session is in, which the sub names by its binding. The machine's services tell
// `folder.changed` for each folder some caller watches, by the folder's id, and (RW9 F4) `folder.git.changed`, a new
// status of the checkout it was bound to, by that one's id; a feed carries its own folder's.
//
// It is one of the machine's member owners' alone (authorize.ts), for a binding this machine made under the member's
// enrollment as it stands. Whether the folder is still that one is the watch's question, asked at each change. When the
// machine's owners or an enrollment may have changed, nothing goes until both are read again, and a feed that no longer
// holds ends `removed`.
import { randomBytes } from 'node:crypto';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import type { FolderAsker } from '@shared/ipc/schema/folder';
import { checkoutIdOf, decodeBinding, idOf } from '@shared/machine/folder-statement';
import type { Subscription } from './subscriptions';

export type FolderFeedsContext = {
  /** The member as they may ask for a folder now; null where they may not, rejected while that can't be told. */
  folderAsker?(member: string): Promise<FolderAsker | null>;
  machine?(): string | null;
  backlogBytes?: number;
};
type Open = { sub: Subscription; id: string; checkout: string; enrollment: string; seq: number; reads: number; held: boolean; stands: boolean /* the first reading said so, and `subbed` went */ };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class FolderFeeds {
  readonly #ctx: FolderFeedsContext;
  readonly #epoch = `folder:${randomBytes(9).toString('base64url')}`;
  readonly #open = new Map<Subscription, Open>();

  constructor(ctx: FolderFeedsContext) {
    this.#ctx = ctx;
  }

  open(sub: Subscription): void {
    const binding = 'folder' in sub.message && sub.message.folder !== undefined ? decodeBinding(sub.message.folder) : null;
    if (binding === null || binding.machine !== this.#ctx.machine?.()) return void sub.end('removed');
    const open: Open = { sub, id: idOf(binding), checkout: checkoutIdOf(binding), enrollment: binding.enrollment, seq: 0, reads: 0, held: false, stands: false };
    this.#open.set(sub, open);
    void this.#read(open);
  }

  close(sub: Subscription): void {
    this.#open.delete(sub);
  }

  stop(): void {
    this.#open.clear();
  }

  accessChanged(): void {
    for (const open of this.#open.values()) {
      open.held = true;
      open.sub.hold();
      void this.#read(open);
    }
  }

  event(owner: string, { name, payload }: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || (name !== 'folder.changed' && name !== 'folder.git.changed') || !isObject(payload)) return;
    for (const open of this.#open.values()) {
      if (payload.id !== (name === 'folder.changed' ? open.id : open.checkout) || !open.stands || open.sub.ended) continue;
      if (open.sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) open.sub.end('behind');
      else open.sub.ev({ epoch: this.#epoch, seq: ++open.seq }, { name, payload });
    }
  }

  /** Whether the member owns the machine under the binding's enrollment; only the latest reading counts, and the first that says so opens the feed. */
  async #read(open: Open): Promise<void> {
    const n = ++open.reads;
    const asker = await (this.#ctx.folderAsker?.(open.sub.channel.member) ?? Promise.resolve(null)).catch(() => undefined);
    if (n !== open.reads || this.#open.get(open.sub) !== open || open.sub.ended) return;
    if (asker === undefined) return void open.sub.end('unavailable');
    if (asker?.enrollment !== open.enrollment) return void open.sub.end('removed');
    if (!open.stands) {
      open.stands = true;
      open.sub.subbed('snapshot', { epoch: this.#epoch, seq: 0 });
    }
    if (open.held) open.sub.unhold();
    open.held = false;
  }
}
