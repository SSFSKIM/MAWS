// The folder of a chat in no project, made by the start that sends its first message (the owner's rulings of 2026-12-22,
// charter Decision Log): `<parent>/<yyyy-mm-dd>-<4 base32>`, always new (an exclusive mkdir; a taken name is passed over)
// and never removed by MAWS. The parent is `~/MAWS` for the machine's own profile; any other profile, and every run under
// MAWS_E2E, keeps its chats' folders inside the profile, so nothing of a test or a scratch profile reaches the home.
//
// Trust ("Trust automatically"): MAWS trusts such a folder without asking only in the start that made it, for that exact
// path, while `mayTrustUnasked` holds: a real directory (no link), still empty, directly under the real parent, its own
// trust key. Every other case is asked as any folder is.
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CHAT_FOLDERS_DIR } from '@shared/machine/chat-folder';
import { defaultProfileDir } from '@shared/daemon/profile';
import { normalizePath, type TrustState } from '@shared/sessions/trust';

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

/** Makes the chat's folder and answers its realpath; throws ChatFolderRefused, with nothing made for the chat. */
export async function makeChatFolder(parent: string, name: () => string = chatFolderName): Promise<string> {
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
      return path;
    } catch (error) {
      if (codeOf(error) !== 'EEXIST') throw refused(parent, error);
    }
  }
  throw new ChatFolderRefused(`Could not make a folder for this chat in ${parent}: every name tried is taken`);
}

/** Whether `made`, the folder this start made, may be trusted without asking: read now, any doubt or failure is no. */
export async function mayTrustUnasked(made: string, parent: string, trust: Pick<TrustState, 'trustKey' | 'keyKind' | 'isHome'>): Promise<boolean> {
  try {
    // the key trusted is this folder's alone: a parent kept in git keys every chat's folder by its own root
    if (trust.isHome || trust.keyKind !== 'directory' || trust.trustKey !== normalizePath(made)) return false;
    const [folder, above] = await Promise.all([lstat(made), lstat(parent)]);
    if (!folder.isDirectory() || !above.isDirectory()) return false; // lstat: a link is neither
    if (dirname(made) !== (await realpath(parent)) || (await realpath(made)) !== made) return false;
    return (await readdir(made)).length === 0;
  } catch {
    return false;
  }
}
