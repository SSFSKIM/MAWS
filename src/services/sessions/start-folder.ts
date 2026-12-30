// A start in one certain folder (RW9 F6; docs/protocol/folder-binding.md, "A chat's start"): the folder the person opened
// from another machine, found again as the start began. The engine, and the trust bootstrap before it, start through
// `enter` (../folders/enter.ts): in that folder or not at all. An engine host from before `engine.enter` can't, so with
// one the folder is compared as the launch is asked and again once the engine is ready; another folder put there and
// back in between is what that doesn't see.
//
// A new worktree is another folder than the one opened. Git makes it by the folder's path, so that is compared before and
// after; between the two is the same gap.
//
// Until its first message a chat is no more than that start, whenever its engine starts again (./resume.ts): `startedIn`
// finds its folder once more, by the word in the signed act its record keeps. With a conversation it resumes by path, as
// every session does.
import { ENGINE_ENTER_CAPABILITY } from '@shared/host/socket-protocol';
import type { SessionRecord } from '@shared/graph/session';
import type { SetupPhase } from '@shared/sessions/setup';
import type { StandingFolder } from '../folders/bindings';
import { entering } from '../folders/enter';
import { SetupFailure, type Setup } from './setup-steps';

const FOLDER_UNSURE = 'it can’t be told whether its folder is still the one it was started in';

/** What a caller words by the folder's own reason, asked anew (./spawn.ts). */
export const FOLDER_MOVED = 'another folder is in its place';

export interface StartFolder {
  /** The launch spec's `enter`; undefined where the engine host has none, or the engine starts in a worktree. */
  readonly enter: string[] | undefined;
  /** Fails the start where the folder at the path is another now. */
  stands(phase: SetupPhase): Promise<void>;
}

const ANY: StartFolder = { enter: undefined, stands: async () => {} };

export async function startFolder(s: Pick<Setup, 'hostLists'>, folder: StandingFolder | undefined, worktree: boolean): Promise<StartFolder> {
  if (folder === undefined) return ANY;
  const stands = async (phase: SetupPhase) => {
    if (!(await folder.still())) throw new SetupFailure(phase, FOLDER_MOVED);
  };
  if (worktree || !(await s.hostLists(ENGINE_ENTER_CAPABILITY))) return { enter: undefined, stands };
  const { file, args } = await entering(folder);
  return { enter: [file, ...args], stands };
}

/** A remote start's folder. Null: no word was kept; undefined: not a remote start, or its conversation already began. */
export async function startedIn(s: Pick<Setup, 'folders' | 'sessions'>, record: Pick<SessionRecord, 'appId' | 'launchedBy' | 'directory'>): Promise<StandingFolder | null | undefined> {
  if (!record.launchedBy) return undefined;
  const kept = s.sessions.startFolderOf(record.appId);
  if (kept === undefined) return undefined;
  const act = record.launchedBy.action as { action?: unknown; args?: { folder?: unknown; checkout?: unknown; worktree?: unknown } } | null;
  const args = act?.action === 'session.spawn' && act.args?.worktree === undefined ? act.args : undefined;
  const word = typeof args?.folder === 'string' ? args.folder : kept;
  if (word === null) return null;
  const signedPath = typeof args?.folder === 'string' && typeof args.checkout === 'string' ? args.checkout : record.directory;
  const found = await s.folders?.()?.again(word, record.directory, signedPath);
  if (found === undefined || 'refused' in found) throw new SetupFailure('launching', found?.refused === 'replaced' || found?.refused === 'gone' ? FOLDER_MOVED : FOLDER_UNSURE);
  return found.folder;
}
