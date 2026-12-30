// The bytes of a list's skills and instructions (RW10 G11, P4): this Mac's, read as the list is pressed and by the marks they
// were looked over under, and on their way to the other machine before the list itself (X10's parts, ./remote/send-parts.ts).
// Nothing is kept: a bundle is made for one press and is gone with it.
import { createHash } from 'node:crypto';
import { BUNDLE_MAX, MACHINE_CUSTOMIZE_FILES_CAPABILITY, MACHINE_CUSTOMIZE_PART, StagedSchema, TEXT_MAX, type FileItem } from '@shared/customized/act-files';
import { amountOf, lookingAt, sentBytes, textOf } from '../../engine-host/customization/files';
import type { RemoteLink } from './remote/link';
import { sendParts } from './remote/send-parts';
import type { Sends } from './setup-list-files';

export interface SetupFiles {
  /** An instruction of this Mac's as it was shown under `mark`; `here`: it is otherwise by now. */
  text(folder: string, key: string, id: string, mark: string): Promise<{ text: string } | { why: 'here' | 'key-here' | 'too-large' | 'unread' }>;
  /** What its skills that are too large to go come to. */
  amounts(folder: string, key: string, ids: readonly string[]): Promise<Record<string, { files: number; bytes: number }>>;
  /** Each item with where its bytes are in the bundles; null in place of one whose files changed here since. */
  pack(folder: string, key: string, all: readonly { item: FileItem; files: Sends }[]): Promise<{ items: (FileItem | null)[]; bundles: Buffer[] }>;
}

/** Small ones go together, so that forty rules aren't forty round trips. */
const TOGETHER = 4 * 1024 * 1024;

export function createSetupFiles(home: string, platform: NodeJS.Platform = process.platform): SetupFiles {
  const at = (folder: string, key: string) => lookingAt({ home, folder, platform }, key);
  return {
    async text(folder, key, id, mark) {
      const l = await at(folder, key);
      const read = l === null ? null : await textOf(l, id, TEXT_MAX);
      if (read?.is === 'text') return read.mark === mark ? { text: read.text } : { why: 'here' };
      if (read?.is === 'key') return { why: 'key-here' };
      return { why: read?.is === 'too-large' || read?.is === 'unread' ? read.is : 'here' };
    },
    async amounts(folder, key, ids) {
      const found: Record<string, { files: number; bytes: number }> = {};
      for (const id of ids) {
        const l = await at(folder, key);
        const amount = l === null ? null : await amountOf(l, id, { files: 20_000 });
        if (amount !== null) found[id] = amount;
      }
      return found;
    },
    async pack(folder, key, all) {
      const bundles: { of: Buffer[]; size: number; items: { at: number; from: number }[] }[] = [];
      const items: (FileItem | null)[] = [];
      for (const [i, { item, files }] of all.entries()) {
        items.push(item);
        if (item.do === 'skill-remove' || item.do === 'text-remove') continue;
        const l = await at(folder, key);
        const read = l === null ? null : await sentBytes(l, files, files.sends).catch(() => null);
        if (read === null) { items[i] = null; continue; }
        const size = read.reduce((sum, { length }) => sum + length, 0);
        if (size === 0) continue;
        let last = bundles.at(-1);
        if (last === undefined || last.size + size > (last.size === 0 ? BUNDLE_MAX : TOGETHER)) bundles.push((last = { of: [], size: 0, items: [] }));
        last.items.push({ at: i, from: last.size });
        last.of.push(...read);
        last.size += size;
      }
      const whole = bundles.map(({ of }) => Buffer.concat(of));
      for (const [b, { items: inIt }] of bundles.entries()) {
        const sha256 = createHash('sha256').update(whole[b]!).digest('hex');
        for (const { at: i, from } of inIt) items[i] = { ...(items[i] as Extract<FileItem, { do: 'skill-put' | 'text-put' }>), bundle: { sha256, from } };
      }
      return { items, bundles: whole };
    },
  };
}

/** Sends them, one after another; null: they are there whole, and otherwise why not. `open`: whether they are still to go, asked before each part. */
export async function sendBundles(link: RemoteLink, bundles: readonly Buffer[], now: () => number, open: () => boolean): Promise<string | null> {
  for (const body of bundles) {
    if (!open()) return 'withdrawn';
    const outcome = await sendParts(link, MACHINE_CUSTOMIZE_FILES_CAPABILITY, body, now, (part) => link.act({ action: MACHINE_CUSTOMIZE_PART, args: { part }, executor: 'endpoint', stepUp: 'never', requires: MACHINE_CUSTOMIZE_FILES_CAPABILITY, atOnce: true, open }), 'stage');
    if (outcome.state === 'done' && outcome.interrupted !== true && StagedSchema.safeParse(outcome.result).success) continue;
    return outcome.state === 'refused' && outcome.reason !== 'interrupted' && outcome.reason !== 'offline' ? outcome.reason : 'files';
  }
  return null;
}
