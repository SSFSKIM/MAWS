// What a session on another machine can't do yet (P5 O7 M8, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md,
// M8 "The offer audit and its contract", Interfaces §U). Every command the renderer issues for a session reaches another
// machine only if a row of the machine's offer table takes it (src/endpoint/offers.ts), or main's adapters answer it
// themselves (the lane B adapter's substitutes, src/main/lane-b/remote.ts; lane A's adapter, which takes every
// `laneA.*`, src/main/lane-a/remote.ts). The rest are here, each with the words its control shows, drawn disabled, for a
// session on another machine. test/lane-b/offer-coverage.test.ts holds the set to the rule: every command addressed by
// an app session that crosses a machine link is offered, handled, or here, and none is both offered and here.
//
// What is here, and why (the offer audit's rule, m8-2a: a session's own read is offered when it is harmless to other
// clients; anything per member, anything that acts on the asking client, anything with effects on other clients, and
// anything of another lane's surface is declared):
// - the session's lifecycle and its record, which the machine's own app runs (launch, stop, start, take over, delete, the
//   setup intent, replays): a remote session starts from "+ Session" and resumes by a send;
// - changing the working directory;
// - what is kept per window (visibility, the mods' surfaces and their panes, a pane's answer);
// - what acts on the asking client (open or reveal a file on the machine);
// - the owner channel, attention's acknowledgement, the side thread's send to the main conversation, and
//   the mods' listing and override (machine-wide: they name no one session's surface).
//
// The UX wave (U9, UC-7; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §3): an act offered
// since then leaves the set and names the capability a machine's endpoint lists once it serves it (`REMOTE_NEEDS`), and
// one function words, for every act, why its control is disabled and why it ended without its effect (UC-7.5).
import { OUTSIDE_ACTS, OUTSIDE_FILES_CAPABILITY, outsideOffer } from '@shared/files/outside';
import { orgOldWords, readOnlyWords, silentWords } from '@shared/machine/condition';
import { WAITED_SENDS_CAPABILITY } from '@shared/sessions/waited';
import { PRESSED_WAKES_CAPABILITY } from '@shared/sessions/waking';
import { gradeOf } from './grades';
import { RESULTS_CAPABILITY } from './schema/history';
import { PLACES_CAPABILITY, PLACES_FIND_CAPABILITY } from '../graph/history-place';
import { FOLDER_ASKS, type FolderAsk } from './schema/folder';
import type { CommandName } from './schema';

const routeSwitch = (machine: string) => `The route is switched on ${machine}: the session starts again for it.`;
const modWindows = (machine: string) => `Mods draw in ${machine}’s own windows.`;
const NOT_YET = 'Not on another machine yet';
const notYet = (what: string) => `${NOT_YET}: ${what}`;

/** Each command a session on another machine can't take, with the words its control shows. */
export const REMOTE_UNAVAILABLE: Readonly<Partial<Record<CommandName, string>>> = {
  // the session's lifecycle and record
  'session.launch': notYet('start it again by sending a message, or start a new session with + Session'),
  'session.stop': routeSwitch('that machine'),
  'session.start': notYet('start a session there with + Session'),
  'session.takeOver': notYet('taking over a session another process holds'),
  'session.deletions.keep': notYet('deleting a session'),
  'session.renameSession': notYet('renaming a session'),
  'session.intent.get': notYet('setting up a new session; use + Session'),
  'session.intent.patch': notYet('setting up a new session; use + Session'),
  'session.intent.release': notYet('setting up a new session; use + Session'),
  'session.intent.discard': notYet('setting up a new session; use + Session'),
  'session.intent.resolveWorktree': notYet('setting up a new session; use + Session'),
  'session.intent.prestart': notYet('setting up a new session; use + Session'), // ticket 851, M3
  'session.intent.prestart.withdraw': notYet('setting up a new session; use + Session'),
  'session.replay.launch': notYet('replays'),
  'session.replay.control': notYet('replays'),
  // the composer's extras
  'session.setCwd': notYet('changing the working directory'),
  // per window (P5 O8 M6a: a member's drafts are offered, kept per member on the machine)
  'session.setVisible': notYet('the machine’s own windows'),
  'session.ui.render': modWindows('that machine'),
  'session.ui.renderSite': modWindows('that machine'), // UX wave U2b: as session.ui.render
  'session.ui.press': modWindows('that machine'),
  'session.ui.input': modWindows('that machine'),
  'session.ui.select': modWindows('that machine'),
  'session.ui.focus': modWindows('that machine'),
  'session.ui.scroll': modWindows('that machine'),
  'session.ui.panes': modWindows('that machine'),
  'session.ui.paneShow': modWindows('that machine'),
  'session.ui.paneFocus': modWindows('that machine'),
  'session.ui.close': modWindows('that machine'),
  'session.ui.promptEdit': modWindows('that machine'),
  'session.ui.answer': modWindows('that machine'),
  'session.ui.held': modWindows('that machine'), // the mod client repair's U2, to `clientFault`
  'session.ui.claimNotification': modWindows('that machine'),
  'session.ui.reply': modWindows('that machine'),
  'session.ui.draftEdit': modWindows('that machine'),
  'session.ui.clientModule': modWindows('that machine'),
  'session.ui.clientPress': modWindows('that machine'),
  'session.ui.clientMessage': modWindows('that machine'),
  'session.ui.clientFault': modWindows('that machine'),
  // on the asking client
  'files.openExternal': notYet('opening a file there; open a copy here instead'),
  'files.reveal': notYet('showing a file in that machine’s Finder'),
  'files.follow': notYet('following a link to a file outside that session’s folders'), // UX wave U6b-4c (R1, Q6)
  // the owner channel, attention, the side thread, the mods
  'ownerChannel.state': notYet('the owner channel'),
  'ownerChannel.answered': notYet('the owner channel'),
  'ownerChannel.cancel': notYet('the owner channel'),
  'ownerChannel.markRead': notYet('the owner channel'),
  'side.sendToMain': notYet('sending a side answer to the main conversation'),
  'mods.setFoldSummaries': notYet('the mods that machine runs'), // UX wave U2b: that machine's own switch
};

/** The capability an endpoint lists once it serves the session acts the UX wave offers (UC-7.4). */
export const SESSION_ACTS_CAPABILITY = 'rl2.session-acts';
/**
 * RW10 G10: the capability of an endpoint that takes a word for one of a session's agents, Fast (`session.applyFlagSettings`,
 * that one flag alone), Reload skills, and a plan's answer that names the mode after it.
 */
export const RUN_ACTS_CAPABILITY = 'rl2.run-acts';
export const COMPOSER_ACTS_CAPABILITY = 'rl2.composer-acts';
export const ADD_DIRECTORY_CAPABILITY = 'rl2.add-directory';
export const DELETE_CONVERSATION_CAPABILITY = 'rl2.delete-conversation';
export const REMOVE_WORKTREE_CAPABILITY = 'rl2.remove-worktree';
export const WORKTREE_FORK_CAPABILITY = 'rl2.worktree-fork';
/** RW10 G10: the capability of an endpoint that opens a side thread for another machine's caller (`side.thread.open`), as it forks. */
export const SIDE_THREADS_CAPABILITY = 'rl2.side-threads';
/** The capability an endpoint lists once it offers sending a waiting message now (the UX wave, U4b; UC-7.6). */
export const SEND_NOW_CAPABILITY = 'rl2.send-now';
/**
 * The capability an endpoint lists once it answers which record its index keeps of a session a terminal holds, and serves
 * that record's reads and acts to whom the terminal session's own record admits
 * (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md).
 */
export const TERMINAL_RECORDS_CAPABILITY = 'rl2.terminal-records';
/** RW10 G9: read and conditionally write a member's terminal draft; relay a dismissal where sminos offers it too. */
export const TERMINAL_TOOLS_CAPABILITY = 'rl2.terminal-tools';
/**
 * The commands such an endpoint serves by that record's app session id, for a caller the terminal session's own record
 * admits (src/endpoint/offers.ts' TERMINAL_ROWS): each is answered by the machine's services or its stores. One that
 * reaches an engine process MAWS runs, or changes the session itself, is never one, and stays refused.
 */
export const TERMINAL_RECORD_COMMANDS = [
  'session.get', 'session.observedFacts', 'session.capabilities', 'session.fates',
  'files.list', 'files.read', 'files.watch', 'files.unwatch', 'files.write', 'files.writePart', 'files.writeOutsidePart',
  'scm.status', 'scm.push.plan', 'scm.pr.plan', 'scm.remote.last', 'scm.pr.state',
  'scm.stage', 'scm.unstage', 'scm.discard', 'scm.commit', 'scm.push', 'scm.pr.create', 'scm.remote.cancel',
  'git.status', 'git.branches', 'git.diff', 'git.log', 'git.watch', 'git.unwatch', 'git.lsFiles',
  'git.worktree.list', 'git.worktree.status', 'git.worktree.branch',
  'git.branchCommits', 'git.commitDiff', 'git.changesSince',
  'fs.tasks', 'artifacts.list',
] as const satisfies readonly CommandName[];
const BY_RECORD: ReadonlySet<string> = new Set<string>([...TERMINAL_RECORD_COMMANDS, ...OUTSIDE_ACTS]);
/** Of those, what an artifact's, a terminal's and an outside file's commands say of sessions is under that id too. */
const TAGGED = ['artifacts.', 'library.', 'pty.'];
/** Whether another machine knows a terminal session by its record's app session id in `name`'s input and answer. */
export const servedByTerminalRecord = (name: string): boolean => BY_RECORD.has(name) || TAGGED.some((namespace) => name.startsWith(namespace));
/**
 * RW10 X8: the capability an endpoint lists once its `attention` feed and `session.search` take `terminal: true`
 * (docs/protocol/whose-session.md).
 */
export const WHOSE_SESSION_CAPABILITY = 'rl2.whose-session';
/**
 * RW10 G1: the capability an endpoint lists once it serves `attention.request` for a terminal session's request, by the
 * app session its feed groups it under. A device asks for terminal sessions' items (`rl2.whose-session`) only of one that
 * lists this too, since it could show such an item and neither draw nor answer it.
 */
export const TERMINAL_REQUESTS_CAPABILITY = 'rl2.terminal-requests';
/** The capability an endpoint lists once it opens a folder before any chat runs in it (RW9 F1; ./schema/folder.ts). */
export const FOLDERS_CAPABILITY = 'rl2.folders';
/** RW9 F3: and once a file in one can be saved there. */
export const FOLDER_WRITES_CAPABILITY = 'rl2.folders.write';
export const SAVE_PARTS_CAPABILITY = 'rl2.save-parts';
/** And once it reads the checkout such a folder is in (RW9 F4). */
export const FOLDER_GIT_CAPABILITY = 'rl2.folders.git';
/** A trust card read by binding, including a registered location outside the machine's home. */
export const FOLDER_TRUST_CAPABILITY = 'rl2.folders.trust';
export const folderNeeds = (name: string): string => {
  if (name === 'folder.trust') return FOLDER_TRUST_CAPABILITY;
  return name.startsWith('folder.git.') ? FOLDER_GIT_CAPABILITY : FOLDERS_CAPABILITY;
};
/** RW9 F6: and once a chat starts in one, as `session.spawn`'s `folder` and `until` say (./schema/session.ts). */
export const FOLDER_STARTS_CAPABILITY = 'rl2.folders.start';
/** The capability an endpoint lists once it opens a terminal in such a folder (RW9 F5; ./schema/pty.ts). */
export const FOLDER_TERMINALS_CAPABILITY = 'rl2.folder-terminals';
/** RW10 G11: Send to can sign in through this Mac's browser. */
export const DELIVERY_CONNECT_CAPABILITY = 'rl2.delivery-connect';
/** And once it tells a session's owner what became of the messages the session sent (RW10 G7; ../sessions/fates.ts). */
export const FATES_CAPABILITY = 'rl2.fates';
/** The capability an endpoint lists once it serves the question sheet to a native device (the question sheet's C6.1, §P8). */
export const SHEET_CAPABILITY = 'rl2.sheet';
export const SHEET_PICTURES_CAPABILITY = 'rl2.sheet-pictures';
export const SPACES_CAPABILITY = 'rl2.spaces';
export const CHAT_MOD_CAPABILITY = 'rl2.chat-mod';

/**
 * A command a machine takes only when its endpoint's handshake lists the capability named: the device sends it to no
 * other (src/main/lane-b/remote.ts), and an act made over the link carries it as its `requires`. A child that offers a
 * command later adds its own entry with its own capability (UC-7.6).
 */
export const REMOTE_NEEDS: Readonly<Partial<Record<CommandName, string>>> = {
  'spaces.create': SPACES_CAPABILITY,
  'spaces.update': SPACES_CAPABILITY,
  'spaces.delete': SPACES_CAPABILITY,
  'spaces.instructions': SPACES_CAPABILITY,
  'spaces.setInstructions': SPACES_CAPABILITY,
  'mods.list': CHAT_MOD_CAPABILITY,
  'mods.setSessionOverride': CHAT_MOD_CAPABILITY,
  'session.delete': DELETE_CONVERSATION_CAPABILITY,
  'session.deletions.preview': DELETE_CONVERSATION_CAPABILITY,
  'session.worktree.preview': REMOVE_WORKTREE_CAPABILITY,
  'session.worktree.remove': REMOVE_WORKTREE_CAPABILITY,
  'session.archive': SESSION_ACTS_CAPABILITY,
  'session.update': SESSION_ACTS_CAPABILITY, // an unarchive alone: the endpoint's row takes no other patch
  'session.rename': SESSION_ACTS_CAPABILITY,
  'session.list': SESSION_ACTS_CAPABILITY, // the archived sessions' read
  'attention.acknowledge': SESSION_ACTS_CAPABILITY,
  'session.steer.cancel': SESSION_ACTS_CAPABILITY,
  'maws.pane.answer': SESSION_ACTS_CAPABILITY,
  'session.fork': SESSION_ACTS_CAPABILITY, // in place, the machine's owners' (M2)
  'artifacts.undelete': 'rl2.artifact-undelete', // UX wave U10b (M4, §C.3): the undo of an agent's delete, the owners'
  'session.send.waking': PRESSED_WAKES_CAPABILITY, // RW10 G2: main's own (src/main/lane-b/remote.ts)
  'session.send.waited': WAITED_SENDS_CAPABILITY, // RW6: main's own (src/main/intents/)
  'session.steer.sendNow': SEND_NOW_CAPABILITY, // U4b: offered later than the session acts, so a capability of its own
  'session.addDirectory': ADD_DIRECTORY_CAPABILITY,
  'session.bash': COMPOSER_ACTS_CAPABILITY,
  'session.memoryAppend': COMPOSER_ACTS_CAPABILITY,
  'session.tellAgent': RUN_ACTS_CAPABILITY,
  'session.applyFlagSettings': RUN_ACTS_CAPABILITY,
  'session.reloadSkills': RUN_ACTS_CAPABILITY,
  'side.thread.open': SIDE_THREADS_CAPABILITY, // the machine's owners', as a fork is
  // UX wave U5b-2 (M8): the branch read, the commit read and the working-tree read (GIT_READS_CAPABILITY,
  // ./schema/git.ts); reads, so no ACT_WORDS row
  'git.branchCommits': 'rl2.git-reads',
  'git.commitDiff': 'rl2.git-reads',
  'git.changesSince': 'rl2.git-reads',
  // UX wave U6f (§C): the open, the chooser's listing, the pick and the save of a file outside a session's folders there
  ...(Object.fromEntries(OUTSIDE_ACTS.map((name) => [name, OUTSIDE_FILES_CAPABILITY])) as Record<(typeof OUTSIDE_ACTS)[number], string>),
  'session.terminalDraft.get': TERMINAL_TOOLS_CAPABILITY,
  'session.terminalDraft.set': TERMINAL_TOOLS_CAPABILITY,
  'session.terminalRecord': TERMINAL_RECORDS_CAPABILITY, // main's own read (src/main/lane-b/remote-terminal.ts)
  'ownerChannel.folds': 'rl2.folds',
  'delivery.connect': DELIVERY_CONNECT_CAPABILITY,
  'connectors.signInDynamicServer': 'rl2.dynamic-sign-in',
  'session.history.append': 'rl2.prompt-history',
  'session.fates': FATES_CAPABILITY, // RW10 G7: a read, so no ACT_WORDS row
  // The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q2): a session's
  // sheet on another machine, read, fetched, answered and listed through main's adapter (src/main/lane-b/remote-sheet.ts);
  // reads and the one act, so no ACT_WORDS row
  'sheet.view': SHEET_CAPABILITY,
  'sheet.lookup': SHEET_CAPABILITY,
  'sheet.body': SHEET_CAPABILITY,
  'sheet.picture': SHEET_PICTURES_CAPABILITY,
  'sheet.put': SHEET_CAPABILITY,
  'sheet.uploadPart': SHEET_PICTURES_CAPABILITY,
  'sheet.list': SHEET_CAPABILITY,
  // RW9 F1: a folder before a chat, through main's adapter (src/main/lane-b/remote-folders.ts); reads, so no ACT_WORDS row
  ...(Object.fromEntries(FOLDER_ASKS.map((name) => [name, folderNeeds(name)])) as Record<FolderAsk, string>),
  'history.result': RESULTS_CAPABILITY,
  'history.find': PLACES_FIND_CAPABILITY,
  'history.window': PLACES_CAPABILITY,
  'folder.entry': FOLDER_STARTS_CAPABILITY, // RW9 F6
  'files.writePart': SAVE_PARTS_CAPABILITY,
  'files.writeOutsidePart': SAVE_PARTS_CAPABILITY,
  'folder.writePart': SAVE_PARTS_CAPABILITY,
  'folder.write': FOLDER_WRITES_CAPABILITY, // RW9 F3
  // RW9 F5: a terminal in one, through main's adapter (src/main/lane-b/remote-pty.ts)
  'pty.spawnIn': FOLDER_TERMINALS_CAPABILITY,
  'pty.listBefore': FOLDER_TERMINALS_CAPABILITY,
  'pty.handOver': FOLDER_TERMINALS_CAPABILITY,
  'pty.endBefore': FOLDER_TERMINALS_CAPABILITY,
};

/**
 * How an act reads in a sentence. `act` follows "Can’t" and, capitalised, opens "… is unavailable" ("fork"); `done`
 * follows "Not" ("forked"). `closes`: the act is closed with the phase's words while its machine's link connects or
 * reconnects (the menu acts); without it the act is held under the link's hold, as Send and Stop are. `noun` (the UX
 * wave, U6f): what opens "… is unavailable" where the act, capitalised, does not ("Open File", not "Open a file").
 */
export type ActWords = { act: string; done: string; closes?: true; noun?: string };

/** UC-7.5's words per act. A pane's answer has none yet (U12 adds its). */
export const ACT_WORDS: Readonly<Partial<Record<CommandName, ActWords>>> = {
  'spaces.create': { act: 'create a Space', done: 'created', closes: true },
  'spaces.update': { act: 'change a Space', done: 'changed', closes: true },
  'spaces.delete': { act: 'delete a Space', done: 'deleted', closes: true },
  'spaces.setInstructions': { act: 'save instructions', done: 'saved', closes: true },
  'mods.list': { act: 'read To-human', done: 'read', closes: true },
  'mods.setSessionOverride': { act: 'change To-human', done: 'changed', closes: true },
  'session.fork': { act: 'fork', done: 'forked', closes: true },
  'delivery.connect': { act: 'sign in', done: 'signed in', closes: true },
  'connectors.signInDynamicServer': { act: 'sign in', done: 'signed in', closes: true },
  'session.delete': { act: 'delete a conversation', done: 'deleted', closes: true },
  'session.worktree.remove': { act: 'remove a worktree', done: 'removed', closes: true },
  'side.thread.open': { act: 'open a side thread', done: 'opened', closes: true, noun: 'A side thread' }, // RW10 G10
  'session.archive': { act: 'archive', done: 'archived', closes: true },
  'session.update': { act: 'unarchive', done: 'unarchived', closes: true },
  'session.rename': { act: 'rename', done: 'renamed', closes: true },
  'attention.acknowledge': { act: 'dismiss', done: 'dismissed' },
  'session.interrupt': { act: 'stop', done: 'stopped' },
  'session.send': { act: 'send', done: 'sent' },
  'session.steer': { act: 'send', done: 'sent' },
  'session.send.waited': { act: 'send', done: 'sent' },
  'session.send.waking': { act: 'send', done: 'sent' }, // RW10 G2
  'artifacts.undelete': { act: 'restore', done: 'restored' }, // UX wave U10b (M4)
  // U4b (docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, Interfaces D; the owner's card 1, built at
  // its default): a waiting message taken back (Edit, ↑ and Delete pass their own labels) and sent now
  'session.steer.cancel': { act: 'take back', done: 'taken back' },
  'session.steer.sendNow': { act: 'send now', done: 'sent now' },
  'session.addDirectory': { act: 'add a folder', done: 'added', noun: 'Adding a folder', closes: true },
  'session.bash': { act: 'run a shell command', done: 'run', noun: 'Running a shell command', closes: true },
  'session.memoryAppend': { act: 'save a memory note', done: 'saved', noun: 'Saving a memory note', closes: true },
  'session.tellAgent': { act: 'write to this agent', done: 'sent', noun: 'Writing to this agent' },
  'session.applyFlagSettings': { act: 'change Fast', done: 'changed', noun: 'Fast' },
  'session.reloadSkills': { act: 'reload skills', done: 'reloaded', noun: 'Reload skills' },
  // UX wave U6f (decision 12, §D): a file outside a session's folders opened, saved, chosen with Open File… and listed
  'files.readOutside': { act: 'open this file', done: 'opened', noun: 'Opening this file' },
  'files.writeOutside': { act: 'save this file', done: 'saved', noun: 'Saving this file' },
  // RW9 F3: a session's file, and one in a folder no session is in
  'files.write': { act: 'save this file', done: 'saved', noun: 'Saving this file' },
  'folder.write': { act: 'save this file', done: 'saved', noun: 'Saving this file' },
  'files.chooseOutside': { act: 'open a file', done: 'opened', noun: 'Open File', closes: true },
  'files.listOutside': { act: 'list a folder', done: 'listed', noun: 'Listing a folder' },
};

export type LinkPhase = 'up' | 'connecting' | 'reconnecting' | 'offline' | 'removed';

/** RW5: the acts on something that waits in the session, which may have been settled since it was last seen. */
const ANSWERS: ReadonlySet<CommandName> = new Set<CommandName>(['maws.ask.answer', 'maws.pane.answer', 'session.answer', 'session.ui.answer', 'session.steer.cancel', 'session.steer.sendNow']);

/** What the window knows of a session's machine when it draws a control. */
export type RemoteStanding = {
  machine: string; // the machine's name
  phase: LinkPhase;
  capabilities: readonly string[] | null; // the roster's list; null while none is known (the link is not up)
  shell?: boolean;
  admin?: boolean;
  manages?: boolean;
  owner: boolean | null; // MachineState.owner; null while not known
  away?: string; // RW11 H1: why the machine is away, for a sentence's reason (condition.ts's `awayReason`); without it, that it doesn't answer
  kept?: string; // RW5: why no Send, Stop or answer goes while the tab shows what was kept of the session (view-words.ts's `keptWords`)
};

const capitalised = (text: string) => (text === '' ? text : `${text[0]!.toUpperCase()}${text.slice(1)}`);

/**
 * UC-7.5's first table: the sentence a control issuing `command` is disabled with, or null. `label` stands for the act
 * where ACT_WORDS has no row or the control's own label differs. The first row that applies answers: the command is
 * declared; the machine's build does not list its capability; the machine is offline; its link connects or reconnects
 * (an act that `closes`); a fork, a side thread, or an undelete (U10b), by a member known not to own the machine; an outside act
 * (U6f) for a person the roster does not say owns it, unknown included, since this build offers it to owners alone. The
 * `removed` phase is main's to word. RW5: an answer, while what asks for it is drawn from what was kept of the session.
 */
export function disabledWords(command: CommandName, standing: RemoteStanding, label?: string, needs = REMOTE_NEEDS[command]): string | null {
  if (command === 'session.stop') return routeSwitch(standing.machine);
  if (command.startsWith('session.ui.')) return modWindows(standing.machine);
  const declared = REMOTE_UNAVAILABLE[command];
  if (declared !== undefined) return declared;
  const words = ACT_WORDS[command];
  const act = label ?? words?.act;
  const { machine, phase, capabilities } = standing;
  if (needs !== undefined && capabilities !== null && !capabilities.includes(needs)) return `Can’t ${act ?? 'do this'} on ${machine} yet. Update MAWS on ${machine} and try again.`;
  if (phase === 'offline' && act !== undefined) return `${label === undefined && words?.noun !== undefined ? words.noun : capitalised(act)} is unavailable while ${standing.away ?? silentWords(machine)}.`;
  if (words?.closes === true && phase === 'connecting') return `Connecting to ${machine}…`;
  if (words?.closes === true && phase === 'reconnecting') return `Reconnecting to ${machine}…`;
  if (needs === CHAT_MOD_CAPABILITY) {
    if (standing.manages !== true) return 'Only the chat’s owners can change To-human.';
    if (standing.kept !== undefined) return standing.kept;
    if (phase !== 'up' || capabilities === null) return `Waiting for ${machine}…`;
  }
  if (command === 'session.addDirectory') {
    if (standing.owner !== true) return `Only ${machine}’s owners can add a folder there.`;
    if (standing.manages === false) return 'Only the session’s owners can add a folder.';
    if (standing.kept !== undefined) return standing.kept;
  }
  if (command === 'session.bash' && standing.shell === false) return `You need shell access on ${machine} to run a command there.`;
  if (command === 'session.memoryAppend' && standing.manages === false) return 'Only the session’s owners can save a memory note.';
  if (standing.kept !== undefined && (ANSWERS.has(command) || needs === COMPOSER_ACTS_CAPABILITY)) return standing.kept;
  if (command === 'session.delete' && standing.owner === false) return `Only ${machine}’s owners can delete a conversation there.`;
  if (command === 'session.worktree.remove' && standing.owner === false) return `Only ${machine}’s owners can remove a worktree there.`;
  if ((command === 'session.fork' || command === 'side.thread.open') && standing.owner === false) return `Only ${machine}’s owners can ${command === 'session.fork' ? 'fork a session' : 'open a side thread'} there.`;
  if (command === 'artifacts.undelete' && standing.owner === false) return `Only ${machine}’s owners can restore an artifact there.`; // UX wave U10b
  if ((OUTSIDE_ACTS as readonly string[]).includes(command) && !outsideOffer(standing.owner)) return `Only ${machine}’s owners can ${act} there.`; // UX wave U6f (decision 13)
  return null;
}

/** The rank a `grade` refusal of `command` was made at: a by-effect command's offered form (an unarchive takes `manage`). */
function refusedAt(command: CommandName): string | undefined {
  if (command === 'session.update') return 'manage';
  if (command === 'session.applyFlagSettings') return 'converse'; // RW10 G10: Fast alone
  const grade = gradeOf(command);
  return typeof grade === 'object' ? grade.floor : grade;
}

/**
 * What follows "Not <done>: " for the machine's or the link's refusal `refusal` (UC-7.5's second table). The question
 * sheet's C6.2 (Z17): exported for a refused Send of a sheet, whose note says "Not sent: " itself.
 */
export function refusalReason(command: CommandName, machine: string, refusal: string, detail?: { mode?: string }): string {
  switch (refusal) {
    case 'offline':
      return silentWords(machine);
    case 'not-sent': // asked, the machine says it never came and has given it up
      return `${machine} never got it`;
    case 'not-offered':
      return `update MAWS on ${machine} and try again`;
    case 'owners-only':
      return `only ${machine}’s owners can`;
    // UX wave U6f (decision 18): a read or a save of a file outside the folders would enter a folder macOS protects there
    case 'no-folder':
      return `there is no folder there on ${machine}`;
    case 'outside-home':
    case 'symlink-escape':
      return `choose a folder inside the home folder on ${machine}`;
    case 'protected':
      if (command === 'session.addDirectory') return `open the private folder on ${machine} first`;
      return `the file is in a folder macOS protects on ${machine}`;
    case 'grade': {
      if (command === 'session.bash') return `you need shell access on ${machine} and permission to send messages in this session`;
      const grade = refusedAt(command);
      if (grade === 'spawn') return `you can’t start sessions on ${machine}`;
      if (grade === 'manage') return 'only the session’s owners can';
      return 'you can read this session but not act on it';
    }
    case 'step-up':
      return 'the confirmation was cancelled';
    case 'read-only':
      return readOnlyWords(machine);
    case 'ceiling':
      return detail?.mode === undefined ? `${machine} refused it (ceiling)` : `${machine} doesn’t start sessions in ${detail.mode} from another machine`;
    case 'unavailable':
    case 'restart':
    case 'busy':
      return `${machine} is busy; try again in a moment`;
    case 'state-too-old':
      return orgOldWords(machine);
    // U4b (decision 14): the device's own word, never on the link, for an act the endpoint accepted and an earlier engine
    // host, still serving the session after an update, refused `unavailable` (it has no handler for the command)
    case 'host-older':
      return `the engine host on ${machine} is finishing an update; this works once it has handed the session over`;
    default:
      return `${machine} refused it (${refusal})`;
  }
}

/** `Not <done>` for `command`; a command with no words is named by itself. */
const notDone = (command: CommandName) => `Not ${ACT_WORDS[command]?.done ?? command}`;

/**
 * UC-7.5's second table: the sentence of an act that ended without its effect. `refusal` is the machine's or the link's
 * code; `detail.mode` the permission mode a `ceiling` refusal names, when the device knows it. Main words it (a
 * command with an ACT_WORDS row); the window shows it as it is.
 */
export function refusalWords(command: CommandName, machine: string, refusal: string, detail?: { mode?: string }): string {
  return `${notDone(command)}: ${refusalReason(command, machine, refusal, detail)}`;
}

/**
 * RW6: an act whose end is not known, said as that, never as done or as failed: `asking`, the machine is still being asked;
 * `gone`, nobody can say any more. An endpoint's word that it has an act (`accepted`) is not said: it proves nothing of
 * the session. An answer has its own words (its card's, and main's `unconfirmedAnswer`).
 */
export function unsureWords(command: CommandName, machine: string, standing: 'asking' | 'gone'): string {
  const asking = standing === 'asking';
  if (command === 'session.send' || command === 'session.steer' || command === 'session.send.waited' || command === 'session.send.waking') return asking ? `Checking whether ${machine} got this…` : `${machine} can’t say whether this arrived. Check the conversation before sending it again.`;
  if (command === 'session.bash') return asking ? `Checking whether the command ran on ${machine}…` : `${machine} can’t say whether the command ran`;
  if (command === 'session.memoryAppend') return asking ? `Checking whether the note was saved on ${machine}…` : `${machine} can’t say whether the note was saved`;
  if (command === 'session.interrupt') return asking ? `Checking whether ${machine} got your Stop…` : `${machine} can’t say whether your Stop arrived`;
  if (command === 'side.thread.open' && !asking) return `${machine} can’t say whether the side thread opened. Look among this chat’s side threads before you open another.`;
  return asking ? `${machine} hasn’t confirmed this yet` : `${machine} can’t say whether this was done`;
}

/** The same for an act the machine ran and that failed: `Not <done>: <the machine's own sentence>`. */
export function failureWords(command: CommandName, sentence: string): string {
  return `${notDone(command)}: ${sentence}`;
}
