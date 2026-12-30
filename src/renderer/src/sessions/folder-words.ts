// What the app says of a folder on another machine before a chat starts in it (RW9 F1; ../ipc/place.ts for the states).
// RW9 F2: the same in one line with one press, for the chat's middle (`placeWords`; ./place-state.ts for the states).
import type { LinkPhase } from '@shared/ipc/remote-unavailable';
import { linkingWords, silentWords } from '@shared/machine/condition';
import type { FolderReason } from '@shared/machine/folder-binding';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session';
import type { NoFolder } from '../ipc/place';
import { fromHome, type PlaceState } from './place-state';
import type { StillRunning } from './place-work';

export interface FolderNotice {
  title: string;
  detail?: string;
  /** The one press that opens the folder at that path again; absent where that can't help. `open`: also a folder macOS protects. `take`: the folder is the same, and what is at its path is taken as it is now. */
  again?: { label: string; open?: true; take?: true };
  /** The press that helps instead: the folder is somewhere else now, and the person says where. */
  choose?: { label: string };
}

const OPEN_AGAIN = { label: 'Open again' } as const;
const CHOOSE_ANOTHER = { label: 'Choose another…' } as const;

/** Why there is no folder to work in, or why it isn't given, as a tool shows it in place of its content. `silent`: what is said of a machine no answer came from (app/machine-mark.ts's `silentWordsNow`), for who knows more than its name. */
export function folderNotice(what: FolderReason | NoFolder, machine: string, silent = silentWords(machine)): FolderNotice {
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
      return { title: silent, detail: 'The folder opens when it is back.', again: { label: 'Try again' } };
    case 'refused':
    case 'unreadable':
      return { title: `${machine} can’t read this folder right now`, again: { label: 'Try again' } };
    case 'owners-only':
      return { title: `Only ${machine}’s owners can open a folder there` };
    case 'enrollment': // nothing the person did, and nothing wrong with the folder
      return { title: `Who can use ${machine} changed`, detail: 'Open the folder again to go on with it.', again: OPEN_AGAIN };
    case 'gone':
      return { title: `This folder isn’t on ${machine} any more`, detail: 'It was moved or deleted. If it comes back, it opens again here.', choose: CHOOSE_ANOTHER };
    case 'replaced':
      return { title: 'Another folder is here now', detail: 'The one you opened was moved or deleted, and this one has its name.', again: { label: 'Open this one' } };
    case 'unconfirmed':
      return { title: 'Is this still your folder?', detail: `It has the same name and place, but ${machine} can’t tell for sure since it restarted.`, again: { label: 'Yes, open it' } };
    case 'protected':
      return { title: 'macOS protects this folder', detail: `Opening it may show a privacy prompt on ${machine}, which someone there has to answer.`, again: { label: 'Open it', open: true } };
    case 'outside-home':
      return { title: `${machine} opens only folders in its home folder`, choose: CHOOSE_ANOTHER };
    case 'symlink-escape':
      return { title: 'This folder links out of the home folder', detail: 'Choose the folder it points to.', choose: CHOOSE_ANOTHER };
    case 'no-folder':
      return { title: `There is no folder there on ${machine}`, choose: CHOOSE_ANOTHER };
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

export interface PlaceWords {
  words: string;
  /** The rest of them, which keeps its room where a long path has none: the machine. */
  on?: string;
  /** What the one press does: opens the folder at that path again, asks for another, or lets the chat go. */
  act: { does: 'again'; label: string; open?: true } | { does: 'choose' | 'discard'; label: string } | null;
}

/** The place in one line: where it is while nothing is wrong, else what is, with the one press that helps. */
export function placeWords(state: PlaceState): PlaceWords {
  const { name } = state;
  const where: PlaceWords = state.path === null || state.path === HOME_CHECKOUT ? { words: state.path === null ? '' : `${name}’s home folder`, act: null } : { words: fromHome(state.path), on: ` on ${name}`, act: null };
  switch (state.is) {
    case 'here':
    case 'waiting':
      return where;
    case 'away':
      return { words: state.words, act: null }; // waiting is what helps
    case 'left':
      return { words: state.words, act: state.signIn ? null : { does: 'discard', label: 'Discard' } };
    case 'no':
      break;
  }
  const { again, choose } = folderNotice(state.what, name);
  const act: PlaceWords['act'] = again !== undefined ? { does: 'again', ...again } : choose !== undefined ? { does: 'choose', ...choose } : null;
  const say = (words: string): PlaceWords => ({ words, act });
  switch (state.what) {
    case 'choose': // a machine alone, or the one a folder was on that this Mac's member before had open
      return { words: `No folder on ${name} yet`, act: state.older === true ? null : { does: 'choose', label: BEFORE_CHAT.openFolder } };
    case 'home':
    case 'opening':
    case 'out-of-reach': // a chat starts there all the same, and Files says why it shows nothing
      return where;
    case 'older':
      return say(`Update MAWS on ${name} to open this folder`);
    case 'unconfirmed':
      return say('Is this still your folder?');
    case 'replaced':
      return say('Another folder is in its place now');
    case 'outside-home':
      return say(`This isn’t in ${name}’s home folder`);
    case 'protected':
      return say(`macOS protects this folder on ${name}`);
    default:
      return say(folderNotice(state.what, name).title);
  }
}

/** What Discard ends of what runs there, a sentence each. */
export function runningWords({ running, unreached }: StillRunning): string[] {
  const machines = [...new Set(running.map(({ machine }) => machine))];
  const ends = machines.map((machine) => {
    const there = running.filter((one) => one.machine === machine);
    const [first, second] = there.map(({ program }) => program);
    if (there.length === 1) return `${first ?? 'A program'} is still running in a terminal on ${machine}, and stops.`;
    if (there.length === 2 && first !== null && second !== null && first !== second) return `${first} and ${second} are still running in terminals on ${machine}, and stop.`;
    return `${there.length} programs are still running in terminals on ${machine}, and stop.`;
  });
  return [...ends, ...unreached.map((machine) => `${silentWords(machine)}. Anything still running in a terminal there stops when it’s back.`)];
}

export const PLACE = {
  /** Under a tree drawn before its machine went away. */
  asOf: (machine: string) => `From before ${machine} stopped answering`,
  // a row, a menu and a card
  row: (folder: string, machine: string) => `${folder} on ${machine}`,
  openOn: (machine: string) => `Open folder on ${machine}`,
  openFolder: 'Open folder',
  // Discard: what goes, and that the folder doesn't
  discardTitle: (folder: string, machine: string) => `Discard this chat in ${folder} on ${machine}?`,
  discardDraft: 'What you wrote is lost.',
  discardKeeps: (machine: string) => `The folder on ${machine} stays as it is.`,
} as const;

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
  /** A link on its way, as what a tool waits for. */
  connecting: (machine: string, phase: LinkPhase) => (linkingWords(phase, machine) ?? `Connecting to ${machine}`).replace(/…$/, ''),
  ownersOnly: (machine: string) => `Only ${machine}’s owners can open a folder there`,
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
