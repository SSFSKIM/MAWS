// The bytes of the skills and instructions of a list that is about to come (RW10 G11, P4; behind `rl2.machine-customize-
// files`; the items that name them, src/shared/customized/act-files.ts). They come in X10's parts, each bundle whole and of
// its digest before it counts, and wait in a private file beside the endpoint's ledger for the list that names it.
//
// - A bundle is its sender's alone, by member and device: a list can name none of anybody else's, nor learn that it is here.
// - Nothing in it is read, and nothing of it is written anywhere else, before the list with its touch has been taken.
// - It goes once a list of its sender's is over, after a while without one, and at the next start. One that never became
//   whole is dropped with its parts (src/shared/transfer/incoming.ts).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { CustomizeArgs } from '@shared/customized/act';
import { BUNDLE_MAX, BUNDLES_MAX, isFileItem, type CustomizePartArgs } from '@shared/customized/act-files';
import { IncomingParts } from '@shared/transfer/incoming';

/** From the last one's end to the list: the person confirms it in between. */
const WAITS_MS = 10 * 60_000;
type Sender = { member: string; device: string };
type Held = { of: string; file: string; bytes: number; timer: NodeJS.Timeout | null };

export class CustomizeFiles {
  readonly #parts = new IncomingParts(BUNDLE_MAX);
  readonly #held = new Map<string, Held>();

  /** `dir`: the folder of the endpoint's ledger. */
  constructor(private readonly dir: () => string) {}

  #folder(): string { return join(this.dir(), 'customize-files'); }

  /** At the start: what the last process held is nobody's. */
  sweep(): void {
    fs.rmSync(this.#folder(), { recursive: true, force: true });
  }

  take(who: Sender, { part }: CustomizePartArgs): { status: 'more'; offset: number } | { status: 'staged' } {
    const whole = this.#parts.accept(who, { for: 'customize' }, part);
    if (!Buffer.isBuffer(whole)) return whole;
    const of = JSON.stringify([who.member, who.device]);
    const id = this.#id(who, part.sha256);
    const prior = this.#held.get(id);
    if (prior !== undefined) {
      prior.timer?.refresh(); // the same sender and digest, possibly in a list at work
      return { status: 'staged' };
    }
    if ([...this.#held.values()].reduce((sum, { bytes }) => sum + bytes, whole.length) > BUNDLES_MAX) throw new Error('this machine is busy with other transfers; try again shortly');
    const file = join(this.#folder(), id);
    fs.mkdirSync(this.#folder(), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
      try { fs.writeFileSync(fd, whole); } finally { fs.closeSync(fd); }
    } catch (error) {
      fs.rmSync(file, { force: true });
      throw error;
    }
    this.#held.set(id, { of, file, bytes: whole.length, timer: setTimeout(() => this.#drop(id), WAITS_MS).unref() });
    return { status: 'staged' };
  }

  /** Where each item's bytes are, or null: not all of them are here. */
  of(who: Sender, items: CustomizeArgs['items']): (string | undefined)[] | null {
    const claimed = new Set<Held>();
    const files: (string | undefined)[] = [];
    for (const item of items) {
      const bundle = 'bundle' in item ? item.bundle : undefined;
      const held = bundle === undefined ? undefined : this.#held.get(this.#id(who, bundle.sha256));
      const size = item.do === 'run-put' ? item.script?.size ?? 0 : !isFileItem(item) ? 0 : item.do === 'skill-put' ? item.files.reduce((sum, file) => sum + file.size, 0) : item.do === 'text-put' ? item.size : 0;
      if (bundle !== undefined && (held === undefined || bundle.from + size > held.bytes || !fs.existsSync(held.file))) return null;
      if (held !== undefined) claimed.add(held);
      files.push(held?.file);
    }
    // Only a complete list takes them. A plugin ahead of them may take much longer than the wait for a list.
    for (const held of claimed) {
      if (held.timer !== null) clearTimeout(held.timer);
      held.timer = null;
    }
    return files;
  }

  /** A list of theirs is over: what they sent for it goes. */
  over({ member, device }: Sender): void {
    const of = JSON.stringify([member, device]);
    for (const [id, held] of this.#held) if (held.of === of) this.#drop(id);
  }

  #id({ member, device }: Sender, sha256: string): string {
    return createHash('sha256').update(JSON.stringify([member, device, sha256])).digest('base64url');
  }

  #drop(id: string): void {
    const held = this.#held.get(id);
    if (held === undefined) return;
    if (held.timer !== null) clearTimeout(held.timer);
    this.#held.delete(id);
    fs.rmSync(held.file, { force: true });
  }
}
