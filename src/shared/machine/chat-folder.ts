// A chat in no project works in a folder of its own (the owner's ruling of 2026-12-22, charter Decision Log):
// `~/MAWS/<yyyy-mm-dd>-<4 base32>`, made at Send (src/services/sessions/chat-folders.ts). What the readers of a path share:
// such a folder, and anything inside it, is no project to discovery and is out of a remote member's reach as the home
// is (machine-home.ts). It is told by its shape alone, wherever `MAWS` stands, since a scratch profile keeps its chats'
// folders inside itself; trust is never read from the shape (the start checks the folder it made).
import type { SetupIntent } from '../sessions/intent';
import { normalizePath } from '../sessions/trust';

export const CHAT_FOLDERS_DIR = 'MAWS';

const NAME = '\\d{4}-\\d{2}-\\d{2}-[a-z2-7]{4}';
const IN_CHAT_FOLDER = new RegExp(`/${CHAT_FOLDERS_DIR}/${NAME}(?:/|$)`, 'i'); // APFS keeps a `~/maws` made before under its own case

export const inChatFolder = (path: string): boolean => IN_CHAT_FOLDER.test(path);

// An unstarted chat this machine's person set to "No project", its folder not made yet: its location is the home. A
// session another machine asked for (`launchedBy`) keeps the home it named (HOME_CHECKOUT), and so does a fork.
export function awaitsChatFolder(intent: Pick<SetupIntent, 'kind' | 'projectId' | 'location' | 'launchedBy'>, home: string): boolean {
  return intent.kind === 'create' && intent.projectId === null && intent.launchedBy === undefined && intent.location?.kind === 'directory' && normalizePath(intent.location.path) === normalizePath(home);
}
