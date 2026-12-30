import { createHash } from 'node:crypto';
import type { HandlerOp } from '@shared/ipc/client';
import { REMOTE_UPLOAD_PART_BYTES, type SavePart } from '@shared/ipc/schema/files';

const IDLE_MS = 60_000;
type Entry = { device: string; target: string; bytes: Buffer; next: number; until: number; timer: NodeJS.Timeout };

export class IncomingParts {
  constructor(private readonly maxBytes: number) {}
  readonly #held = new Map<string, Entry>();

  accept(who: Pick<HandlerOp, 'member' | 'device'>, target: object, part: SavePart): Buffer | { status: 'more'; offset: number } {
    const { id, sha256, bytes, offset, data } = part;
    if (bytes > this.maxBytes) throw new Error('content too large');
    const key = JSON.stringify([who.member, who.device, id]);
    const identity = createHash('sha256').update(JSON.stringify([target, bytes, sha256])).digest('hex');
    const now = Date.now();
    for (const [k, entry] of this.#held) if (entry.until <= now) this.#drop(k);
    let held = this.#held.get(key);
    if (!held && offset !== 0) throw new Error('the unfinished transfer is gone; try again');
    if (held && (held.target !== identity || held.next !== offset)) throw new Error('the unfinished transfer changed; try again');
    const decoded = Buffer.from(data, 'base64');
    if (decoded.length === 0 || decoded.length !== Math.min(REMOTE_UPLOAD_PART_BYTES, bytes - offset)) throw new Error('incomplete transfer');
    if (!held) {
      const all = [...this.#held.values()];
      if (all.length >= 16 || all.filter((entry) => entry.device === who.device).length >= 2 ||
          all.reduce((sum, entry) => sum + entry.bytes.length, bytes) > 64 * 1024 ** 2) throw new Error('this machine is busy with other transfers; try again shortly');
      held = { device: who.device, target: identity, bytes: Buffer.allocUnsafe(bytes), next: 0, until: now + IDLE_MS, timer: setTimeout(() => this.#drop(key), IDLE_MS).unref() };
      this.#held.set(key, held);
    }
    decoded.copy(held.bytes, offset);
    held.next += decoded.length;
    if (held.next < bytes) {
      held.until = now + IDLE_MS;
      held.timer.refresh();
      return { status: 'more', offset: held.next };
    }
    this.#drop(key);
    if (createHash('sha256').update(held.bytes).digest('hex') !== sha256) throw new Error('the unfinished transfer changed; try again');
    return held.bytes;
  }

  #drop(key: string): void {
    clearTimeout(this.#held.get(key)?.timer);
    this.#held.delete(key);
  }

  dispose(): void {
    for (const key of this.#held.keys()) this.#drop(key);
  }
}