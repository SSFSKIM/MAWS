// A chat in no project works in a folder of its own (the owner's ruling of 2026-12-22, charter Decision Log):
// `~/MAWS/<yyyy-mm-dd>-<4 base32>`, made at Send (src/services/sessions/chat-folders.ts). What the readers of a path share:
// such a folder, and anything inside it, is no project to discovery and is out of a remote member's reach as the home
// is (machine-home.ts). It is told by its shape alone, wherever `MAWS` stands, since a scratch profile keeps its chats'
// folders inside itself; trust is never read from the shape (the start checks the folder it made).
import type { Location } from '../sessions/intent';

export const CHAT_FOLDERS_DIR = 'MAWS';

const NAME = '\\d{4}-\\d{2}-\\d{2}-[a-z2-7]{4}';
const IN_CHAT_FOLDER = new RegExp(`/${CHAT_FOLDERS_DIR}/${NAME}(?:/|$)`, 'i'); // APFS keeps a `~/maws` made before under its own case

export const inChatFolder = (path: string): boolean => IN_CHAT_FOLDER.test(path);

// The person's "No project" choice before Send, when the chat has no folder yet: its location names this place under the
// parent, where nothing is ever made, so it is told apart from a location someone named (the home included) and what is
// read of it (settings, trust) is what a new folder there has. Main alone writes it (`session.intent.patch` with
// `projectId: null`), refuses it from a caller, and moves the location to the folder the first message's start makes.
const AWAITED = '.new-chat';
export const awaitedChatFolder = (parent: string): string => `${parent}/${AWAITED}`;
export const isAwaitedChatFolder = (path: string): boolean => path.endsWith(`/${CHAT_FOLDERS_DIR}/${AWAITED}`);
export const awaitsChatFolder = (location: Location | null): boolean => location?.kind === 'directory' && isAwaitedChatFolder(location.path);
