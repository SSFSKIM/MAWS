// The folder of a chat in no project, made by the start that sends its first message (the owner's rulings of 2026-12-22,
// charter Decision Log): `<parent>/<yyyy-mm-dd>-<4 base32>`, always new (an exclusive mkdir; a taken name is passed over)
// and never removed by MAWS. The parent is `~/MAWS` for the machine's own profile; any other profile, and every run under
// MAWS_E2E, keeps its chats' folders inside the profile, so nothing of a test or a scratch profile reaches the home.
//
// Trust ("Trust automatically"): MAWS trusts such a folder without asking only in the start that made it, while
// `mayTrustUnasked` holds: the folder about to be launched in is the very one made (its device, inode and birth, as its
// parent's), a real directory (no link), still empty, its own trust key. Every other case is asked as any folder is.
import { realpathSync, type BigIntStats } from 'node:fs';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CHAT_FOLDERS_DIR, inChatFolder } from '@shared/machine/chat-folder';
import { defaultProfileDir } from '@shared/daemon/profile';
import type { TrustState } from '@shared/sessions/trust';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const TRIES = 50;

const realOf = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

export function chatFoldersParent(at: { profile: string; env: NodeJS.ProcessEnv; home: string; platform: NodeJS.Platform }): string {
  const own = at.env.MAWS_E2E === undefined && realOf(at.profile) === realOf(defaultProfileDir(at.platform, at.env, at.home));
  return join(own ? at.home : at.profile, CHAT_FOLDERS_DIR);
}

export function chatFolderName(now: Date = new Date(), random: () => number = Math.random): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const tail = Array.from({ length: 4 }, () => BASE32[Math.floor(random() * 32)]).join('');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${tail}`;
}

// Why no folder could be made, in the words the composer shows.
export class ChatFolderRefused extends Error {}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? '';
const refused = (parent: string, error: unknown): ChatFolderRefused => {
  const why = { EACCES: 'MAWS may not write there', EPERM: 'MAWS may not write there', EROFS: 'the disk is read-only', ENOSPC: 'the disk is full' }[codeOf(error)];
  return new ChatFolderRefused(`Could not make a folder for this chat in ${parent}: ${why ?? (error instanceof Error ? error.message : String(error))}`);
};

// A directory as itself, not its path: an inode can be given again once its directory is gone, its birth cannot.
type Identity = Pick<BigIntStats, 'dev' | 'ino' | 'birthtimeNs'>;
const directoryAt = async (path: string): Promise<Identity | null> => {
  const at = await lstat(path, { bigint: true }); // a link is no directory here
  return at.isDirectory() ? { dev: at.dev, ino: at.ino, birthtimeNs: at.birthtimeNs } : null;
};
const same = (a: Identity | null, b: Identity | null): boolean => a !== null && b !== null && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;

/** The folder one start made, held by that start alone (never persisted, never sent): `folder` null, it is not trusted unasked. */
export interface MadeFolder {
  path: string; // its realpath
  folder: Identity | null;
  parent: Identity | null;
}

/** Makes the chat's folder; throws ChatFolderRefused, with nothing made for the chat. */
export async function makeChatFolder(parent: string, name: () => string = chatFolderName): Promise<MadeFolder> {
  let real: string;
  try {
    await mkdir(parent).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error;
    });
    const at = await lstat(parent);
    if (at.isSymbolicLink()) throw new ChatFolderRefused(`Could not make a folder for this chat: ${parent} is a link to another place, not a folder`);
    if (!at.isDirectory()) throw new ChatFolderRefused(`Could not make a folder for this chat: ${parent} is a file, not a folder`);
    real = await realpath(parent);
  } catch (error) {
    throw error instanceof ChatFolderRefused ? error : refused(parent, error);
  }
  for (let i = 0; i < TRIES; i += 1) {
    const path = join(real, name());
    try {
      await mkdir(path);
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw refused(parent, error);
      continue;
    }
    const [folder, above] = await Promise.all([directoryAt(path), directoryAt(real)]).catch(() => [null, null]);
    return { path, folder, parent: above };
  }
  throw new ChatFolderRefused(`Could not make a folder for this chat in ${parent}: every name tried is taken`);
}

/** Whether `cwd`, where the start is about to launch, is the folder it made and may be trusted unasked: read now, any doubt is no. */
export async function mayTrustUnasked(made: MadeFolder, cwd: string, trust: Pick<TrustState, 'trustKey' | 'keyKind' | 'isHome'>): Promise<boolean> {
  try {
    // the key trusted is this folder's alone (a parent kept in git keys every chat's folder by its own root), and is the
    // launch's own directory, a realpath: nothing on the way to it is a link
    if (trust.isHome || trust.keyKind !== 'directory' || trust.trustKey !== cwd || !inChatFolder(cwd)) return false;
    const [folder, above, entries] = [await directoryAt(cwd), await directoryAt(dirname(cwd)), await readdir(cwd)];
    return same(folder, made.folder) && same(above, made.parent) && entries.length === 0;
  } catch {
    return false;
  }
}
