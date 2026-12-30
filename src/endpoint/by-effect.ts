// The grade of a by-effect command, read from its input (O10 M5; RL §5.5, "including indirect paths"; P5 Decision Logs 36
// and 43). One row for every by-effect command of the composed registry, a rule or an explicit `no-rule`
// (test/endpoint/by-effect.test.ts fails when the registry gains a by-effect name this table lacks), and lane A's
// `sminos.command`, graded as the slash command it runs, and `sminos.send`, graded by its text (O9 M1). A rule answers
// the grade its input's effect takes; the endpoint holds it to the command's floor where the two are both session ranks. `no-rule` is refused remotely (`no-rule`) until
// someone reads what the command does for a remote caller.
//
// Words are graded by their slash command (RL §5.5): text that doesn't start with `/` takes `converse`, as do the
// session-only `/model`, `/effort`, `/fast` and the read-only `/cost`, `/context`, `/status`, `/help`; `/compact`,
// `/clear`, `/rewind`, `/resume` and every other command take `manage`. A command is read behind leading whitespace and
// in every text block of a structured message, the highest grade winning, so neither hides one.
import type { Grade, SessionRank } from '@shared/ipc/grades';
import { managesSession } from '@shared/sessions/plan-next-mode';

export const NO_RULE = 'no-rule';

/**
 * What a rule may read beyond the input: the event that opened a pending broker request (`session.pendingRequest`), and
 * (P5 O7 M5a) the asker's standing on an artifact the input names besides its target, by the `artifact` rule.
 */
export type EffectReads = {
  /** The `kind` of the event that opened the request (`question.requested`, `permission.requested`, …), or null when none is pending. */
  pendingKind(appSessionId: string, requestId: string): Promise<string | null>;
  /** Whether the asker holds `grade` on the artifact (the machine's owners every one; an unknown one nobody else). */
  holdsArtifactId(artifactId: string, grade: SessionRank): Promise<boolean>;
};

/** A rule's refusal of the request outright (P5 O7 M5a: what its effect reads is not the asker's). */
export type EffectRefusal = { refused: 'grade' | 'malformed' };

export type EffectRule = (input: Readonly<Record<string, unknown>>, reads: EffectReads) => Grade | typeof NO_RULE | EffectRefusal | Promise<Grade | typeof NO_RULE | EffectRefusal>;

/** Slash commands that change only this session's model or effort, or only read: `converse` (RL §5.5). */
const CONVERSE_COMMANDS: ReadonlySet<string> = new Set(['model', 'effort', 'fast', 'cost', 'context', 'status', 'help']);

/** A slash command's grade by its name (`model`, or `/model`): `converse` for the session-only and read-only ones, else `manage`. */
export function slashGrade(name: string): SessionRank {
  const bare = name.replace(/^\//, '').split(/\s/, 1)[0];
  return CONVERSE_COMMANDS.has(bare) ? 'converse' : 'manage';
}

function textOf(text: string): SessionRank {
  const trimmed = text.trimStart();
  return trimmed.startsWith('/') ? slashGrade(trimmed.slice(1)) : 'converse';
}

/** The grade of a message's content (a string, or content blocks): the highest of its text blocks'. */
export function textGrade(content: unknown): SessionRank {
  if (typeof content === 'string') return textOf(content);
  if (!Array.isArray(content)) return 'manage';
  let grade: SessionRank = 'converse';
  for (const block of content) {
    const text = (block as { type?: unknown; text?: unknown } | null)?.type === 'text' ? (block as { text?: unknown }).text : undefined;
    if (typeof text === 'string' && textOf(text) === 'manage') grade = 'manage';
  }
  return grade;
}

const words: EffectRule = (input) => textGrade(input.content);

/** Event kinds whose answer only says something back: a question, or a MAWS ask (E1 M4b). Every other request executes. */
export const QUESTION_REQUESTS: ReadonlySet<string> = new Set(['question.requested', 'maws.ask.opened']);

/**
 * An answer takes the pending request's grade: a question `converse`; a permission, plan, dialog or elicitation `approve`.
 * RW10 G10: a plan's answer that names the next mode, or clears the conversation, takes what the chip and `/clear` take.
 */
const answer: EffectRule = async (input, reads) => {
  const kind = (input.answer as { kind?: unknown } | undefined)?.kind;
  if (kind !== 'question') return managesSession(input.answer as object) ? 'manage' : 'approve';
  const pending = await reads.pendingKind(input.appSessionId as string, input.requestId as string);
  return pending === null || QUESTION_REQUESTS.has(pending) ? 'converse' : 'approve';
};

/** A resume under the stored spec, or one that overrides only its model or effort: `converse` (P5 Decision Log 36). */
const acquire: EffectRule = (input) => {
  const options = input.options;
  if (options === undefined) return 'converse';
  if (typeof options !== 'object' || options === null) return 'manage';
  return Object.keys(options).every((key) => key === 'model' || key === 'effort') ? 'converse' : 'manage';
};

/** `session.applyFlagSettings` with Fast and nothing else: on, off, or back to the default. */
export const isFastAlone = (input: unknown): boolean => {
  const settings = (input as { settings?: unknown } | null)?.settings;
  if (typeof settings !== 'object' || settings === null || Object.keys(settings).join() !== 'fastMode') return false;
  const { fastMode } = settings as { fastMode?: unknown };
  return fastMode === null || typeof fastMode === 'boolean';
};

export const BY_EFFECT: Readonly<Record<string, EffectRule | typeof NO_RULE>> = {
  'session.send': words,
  'session.send.waking': words, // RW10 G2
  'session.steer': words,
  'session.queue.edit': words,
  'side.sendToMain': words,
  // A release: the queue can change between this read and the host's release, and no fence binds them, so it takes
  // what any entry could (a content fence in the host would let it take its entries' grade: debt).
  'session.queue.promote': () => 'manage',
  'session.queue.setPaused': (input) => (input.paused === true ? 'converse' : 'manage'),
  'session.answer': answer,
  // P5 O9 M2: main's local lane A driver (main-owned until O3), graded as O10's lane A rows: an answer by its kind (the
  // driver refuses one that does not fit its request's), a command as the slash command it runs.
  'laneA.answer': (input) => ((input.answer as { kind?: unknown } | undefined)?.kind === 'question' ? 'converse' : 'approve'),
  'laneA.command': (input) => (typeof input.name === 'string' ? slashGrade(input.name) : 'manage'),
  'session.acquire': acquire,
  // A project or path file `manage`; the user's own memory, machine-wide, `machine-admin` (P5 Decision Log 36).
  'session.memoryAppend': (input) => ((input.target as { kind?: unknown } | undefined)?.kind === 'user' ? 'machine-admin' : 'manage'),
  // A text-only edit at the floor; a keyed edit's effect (a submission, a shortcut) is unknown until a probe (P5 DL 43).
  'session.ui.promptEdit': (input) => (input.key === undefined ? 'converse' : NO_RULE),
  // Run a plugin callback the caller names: O7 adds rules for what it uses.
  'session.ui.press': NO_RULE,
  'session.ui.input': NO_RULE,
  'session.ui.select': NO_RULE,
  'session.ui.draftEdit': (input) => (input.key === undefined ? 'converse' : NO_RULE), // the mod client repair's U2: as promptEdit
  'session.ui.clientPress': NO_RULE,
  'session.ui.clientMessage': NO_RULE,
  // RW10 G10: its row takes Fast alone (offers.ts), as `/fast` is graded; any other flag has no rule.
  'session.applyFlagSettings': (input) => (isFastAlone(input) ? 'converse' : NO_RULE),
  // The UX wave (U9, M1): offered as an unarchive alone (its row's `accepts`, offers.ts); whatever the patch, it takes the
  // record's owners' rank, never lower (a reader's own fields are `session.reader.update`, offered at `list`).
  'session.update': () => 'manage',
  // Lane A: the slash command the bridge runs, and a person's message graded by its text (sminos refuses a `/` text
  // itself, but the endpoint grades it right on its own; a text that is no string is graded as the most it could be).
  'sminos.command': (input) => (typeof input.name === 'string' ? slashGrade(input.name) : 'manage'),
  'sminos.send': (input) => (typeof input.text === 'string' ? textGrade(input.text) : 'manage'),
  // P5 O7 M5a: an asset copied from `from` into `to` (the target, `manage`, the write): the store checks only that both
  // are live, so the copy also reads `from`, which the asker must hold `view` on, as the `artifact` rule ranks it.
  'artifacts.copyAsset': async (input, reads) => {
    if (typeof input.from !== 'string') return { refused: 'malformed' };
    return (await reads.holdsArtifactId(input.from, 'view')) ? 'manage' : { refused: 'grade' };
  },
  // P5 O7 M5c (A13): a page's lease, on the artifact the lease was opened on: the two that run the owner's connector tools
  // (within the grants the owner declared for that artifact) take `converse`, as driving the session's agent to call the
  // same tool does; the rest only open, declare, watch, show or end the lease, at the floor.
  'connectors.open': () => 'view',
  'connectors.declare': () => 'view',
  'connectors.call': () => 'converse',
  'connectors.watch': () => 'view',
  'connectors.unwatch': () => 'view',
  'connectors.refresh': () => 'converse',
  'connectors.visibility': () => 'view',
  'connectors.close': () => 'view',
  // P5 O7 M5b: a document read open (the endpoint's stream row, offers.ts): an `edit` writes the artifact, `manage`; a
  // `view` reads it and shows presence, at the floor.
  'documents.open': (input) => (input.mode === 'edit' ? 'manage' : 'view'),
  // P5 O17 M9a: a screencast read open (the endpoint's stream row): one that controls the tab (naming its grant) acts on
  // the page as a person, `approve` (R2); one that only views it, at the floor.
  'browser.screencast': (input) => (input.control === undefined ? 'view' : 'approve'),
  // The question sheet's C3 M2 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §D) and C6.1 (§P5, N6):
  // the view, its lookups and a body read the session at `view`; a put is `converse` whatever its lines say (an answer,
  // a dismissal or a retraction, and nothing in a line raises it). `sheet.list`'s row carries its own grade, so its rule
  // is never read; the whole model (`sheet.read`) and an upload are offered to nobody (N11, N13).
  'sheet.list': NO_RULE,
  'sheet.read': NO_RULE,
  'sheet.picture': () => 'view',
  'sheet.body': () => 'view',
  'sheet.put': () => 'converse',
  'sheet.upload': NO_RULE,
  'sheet.uploadPart': () => 'converse',
  // The question sheet's C9, Track V (E4): a video's bytes are this machine's windows' alone, offered to nobody
  'sheet.file': NO_RULE,
  // C11: a session's previous questions are this machine's alone (its §8.4), offered to nobody
  'sheet.closed': NO_RULE,
  'sheet.closedQuestion': NO_RULE,
  'sheet.closedBody': NO_RULE,
  'sheet.view': () => 'view',
  'sheet.lookup': () => 'view',
  // The Task Board's B3 M1 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16, HR1): the board's reads
  // and its door, offered to no remote caller until B4 reads what each does for one.
  'taskBoard.state': NO_RULE,
  'taskBoard.board': NO_RULE,
  'taskBoard.closed': NO_RULE,
  'taskBoard.task': NO_RULE,
  'taskBoard.act': NO_RULE,
  // The Task Board's B7 (M2, J4): a file's bytes and a staging, offered to no remote caller until B4
  'taskBoard.file': NO_RULE,
  'taskBoard.stage': NO_RULE,
  // The Task Board's B9 (M2, J10): a linked copy's bytes, offered to no remote caller until B4
  'taskBoard.linked': NO_RULE,
  // The attention sidebar: one person's view of their sessions, theirs alone at the machine they sit at
  'messages.overview': NO_RULE,
  'messages.list': NO_RULE,
  'messages.read': NO_RULE,
  'messages.reply': NO_RULE,
  'triage.list': NO_RULE,
  'triage.act': NO_RULE,
  'triage.undo': NO_RULE,
  'triage.takeHidden': NO_RULE,
  'triage.folders': NO_RULE,
  'triage.terminalMod': NO_RULE,
  'triage.setTerminalMod': NO_RULE,
  'triage.completeAll': NO_RULE,
  'triage.undoAll': NO_RULE,
  'fleet.kept': NO_RULE,
  'fleet.stand': NO_RULE,
};
