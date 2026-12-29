// What the app says of a folder on another machine before a chat starts in it (RW9 F1; ../ipc/place.ts for the states).
import type { FolderReason } from '@shared/machine/folder-binding';
import type { NoFolder } from '../ipc/place';

export interface FolderNotice {
  title: string;
  detail?: string;
  /** The one press that opens the folder at that path again; absent where that can't help. `open`: also a folder macOS protects. `take`: the folder is the same, and what is at its path is taken as it is now. */
  again?: { label: string; open?: true; take?: true };
}

const OPEN_AGAIN = { label: 'Open again' } as const;

/** Why there is no folder to work in, or why it isn't given, as a tool shows it in place of its content. */
export function folderNotice(what: FolderReason | NoFolder, machine: string): FolderNotice {
  switch (what) {
    case 'choose':
      return { title: 'No folder yet', detail: `Choose a project or a folder on ${machine} to see its files.` };
    case 'home':
      return { title: 'No folder yet', detail: `This chat starts in ${machine}’s home folder. MAWS doesn’t show the files of a whole home folder.` };
    case 'older':
      return { title: `Can’t show files on ${machine} yet`, detail: `Update MAWS on ${machine} to open a folder there before a chat starts.` };
    case 'opening':
      return { title: `Opening the folder on ${machine}` };
    case 'unreached':
      return { title: `Can’t reach ${machine}`, detail: 'The folder opens when it is back.', again: { label: 'Try again' } };
    case 'refused':
    case 'unreadable':
      return { title: `${machine} can’t read this folder right now`, again: { label: 'Try again' } };
    case 'owners-only':
      return { title: `Only ${machine}’s owners can open a folder there` };
    case 'enrollment': // nothing the person did, and nothing wrong with the folder
      return { title: `Who can use ${machine} changed`, detail: 'Open the folder again to go on with it.', again: OPEN_AGAIN };
    case 'gone':
      return { title: `This folder isn’t on ${machine} any more`, detail: 'It was moved or deleted. Choose another, or look again.', again: { label: 'Look again' } };
    case 'replaced':
      return { title: 'Another folder is here now', detail: 'The one you opened was moved or deleted, and this one has its name.', again: { label: 'Open this one' } };
    case 'unconfirmed':
      return { title: 'Is this still your folder?', detail: `It has the same name and place, but ${machine} can’t tell for sure since it restarted.`, again: { label: 'Yes, open it' } };
    case 'protected':
      return { title: 'macOS protects this folder', detail: `Opening it may show a privacy prompt on ${machine}, which someone there has to answer.`, again: { label: 'Open it', open: true } };
    case 'outside-home':
      return { title: `${machine} opens only folders in its home folder` };
    case 'symlink-escape':
      return { title: 'This folder links out of the home folder', detail: 'Choose the folder it points to.' };
    case 'no-folder':
      return { title: `There is no folder there on ${machine}`, detail: 'Choose another, or look again.', again: { label: 'Look again' } };
    case 'out-of-reach':
      return { title: 'No files shown here', detail: 'A chat can start in this folder, but MAWS doesn’t show the files of a whole home folder or of its own folders.' };
    case 'repository-replaced':
      return { title: 'Another repository is here now', detail: 'The one you opened was moved or deleted.', again: { ...OPEN_AGAIN, take: true } };
    case 'repository-new':
      return { title: 'This folder is a Git repository now', detail: 'It wasn’t one when you opened it.', again: { ...OPEN_AGAIN, take: true } };
    case 'no-repository':
      return { title: 'Not a git repository' };
  }
}

export const BEFORE_CHAT = {
  /** A tool that has nothing to show of a folder on another machine until the chat starts. */
  tool: (tool: string, machine: string) => `${tool} isn’t here yet for a folder on ${machine}`,
  toolDetail: 'It opens once the chat starts.',
  updateFor: (tool: string, machine: string) => `Update MAWS on ${machine} to use ${tool} in a folder there before a chat starts.`,
  /** `repository`: the name of the folder the repository's top is. */
  wholeRepository: (repository: string) => `All of ${repository}, the Git repository this folder is in`,
  save: (machine: string) => `Update MAWS on ${machine} to save files there before a chat starts`,
  act: (machine: string) => `Not on ${machine} before the chat starts yet`,
  elsewhereNow: (file: string, now: string) => `This file is on ${file}, and this chat is set to ${now} now`,
  openFolder: 'Open folder…',
  openTitle: (machine: string) => `Open a folder on ${machine}`,
  openAct: 'open a folder', // follows "Can’t": the shared words of an older machine
  open: 'Open',
  openHint: 'Go into the folder you want, then open it',
  start: (machine: string) => `Start in this folder on ${machine}?`,
  // the folder is registered as a project there, and a project's name and place are in lists other people of the organization read
  adds: (machine: string) => `Starting here adds the folder as a project on ${machine}. People in your organization can see its name and where it is.`,
  addAndStart: 'Add and start',
  worktree: (machine: string) => `A chat can’t start in a Git worktree on ${machine} yet`,
  filedElsewhere: (machine: string, place: string) => `${machine} keeps this folder in the project at ${place}. A chat can’t start in the folder itself yet`,
} as const;
