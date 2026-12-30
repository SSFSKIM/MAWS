// UC-7 in the window (the UX wave, U9, M4; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, A13's second
// sentence and M4's "The coverage test's rule"): every renderer source that issues a command still declared unavailable
// on another machine (`REMOTE_UNAVAILABLE`, src/shared/ipc/remote-unavailable.ts) reads the one helper that greys its
// control (src/renderer/src/lane-b/remote-unavailable.ts), or is named in `GUARDED_ELSEWHERE` below with the guard it
// relies on, as `ANSWERED_IN_MAIN` is a declaration test/lane-b/offer-coverage.test.ts reads. A module that names a
// declared command is taken to issue it: a command's name as a literal the compiler's parser reads (quoted or a
// template's text; never a comment), its input's type included. A module reads the helper only by importing a value from
// it.
//
// `reported`: a module this list cannot honestly excuse. It issues the command for a session on another machine with no
// guard; M4's executor reported each to the file's owner rather than fixing it, and its entry goes when that is fixed.
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';

const ROOT = resolve(__dirname, '../..');
const RENDERER = join(ROOT, 'src/renderer/src');
const HELPER = 'lane-b/remote-unavailable.ts';

type Entry = { commands: readonly string[]; guard: string } | { commands: readonly string[]; reported: string };
/** A module's entries: one, or several where its commands differ in what guards them. */
type Entries = Entry | readonly Entry[];
const commandsOf = (entries: Entries | undefined): readonly string[] => (entries === undefined ? [] : 'commands' in entries ? entries.commands : entries.flatMap((entry) => entry.commands));

/** Each renderer module that names a declared command without reading the helper, by its path under src/renderer/src. */
const GUARDED_ELSEWHERE: Readonly<Record<string, Entries>> = {
  // the session's start and setup: intents this window created, which another machine is never asked to make
  'artifacts/session-context.ts': { commands: ['session.start'], guard: 'starts an intent this window made through session.create, which no RL2 machine answers (main refuses it not-open)' },
  'gateway/session-start.ts': { commands: ['session.start'], guard: 'only reached from tools/session-info/RouteSwitch.tsx through switch-route.ts, whose controls read the helper for session.stop' },
  'gateway/switch-route.ts': { commands: ['session.stop'], guard: 'only called from tools/session-info/RouteSwitch.tsx, whose buttons read the helper' },
  'sessions/setup-actions.ts': {
    commands: ['session.start', 'session.intent.patch', 'session.intent.release', 'session.intent.resolveWorktree', 'session.intent.discard'],
    guard: 'acts on intents of useSetup, which come from session.create and session.intent.list, both this Mac’s',
  },
  'sessions/spawn-target.ts': {
    commands: ['session.intent.patch'],
    guard: 'writes where an unstarted chat of useSetup is to start (RW9 F1), an intent this Mac’s own daemon keeps',
  },
  'sessions/prestart.ts': {
    commands: ['session.intent.prestart', 'session.intent.prestart.withdraw'],
    guard: 'the composer asks only for an unstarted New chat of useSetup (a create intent, this Mac’s) with no spawn target, and withdraws when the tab takes one (ticket 851)',
  },
  'sessions/connect.ts': {
    commands: ['session.intent.discard'],
    guard: 'a relaunch’s sweep of empty New chats: its candidates are useSetup’s intents as session.intent.list (this Mac’s) answered them, before any chat of this run exists, and no RL2 machine answers session.create (UX wave U13a)',
  },
  'sessions/remote-spawn.ts': { commands: ['session.intent.discard'], guard: 'discards the New chat tab’s own intent, on this Mac, once the session started on the other machine' },
  'sessions/start-chat.ts': { commands: ['session.intent.discard'], guard: 'as sessions/remote-spawn.ts (RW9 F6)' },
  'composer/dev/ResumeLauncher.tsx': { commands: ['session.launch'], guard: 'a development tool, drawn only under import.meta.env.DEV (app/Diagnostics.tsx)' },
  // the record's acts, from controls a session on another machine is not offered
  'sessions/record-ops.ts': [
    {
      commands: ['session.delete', 'session.intent.get'],
      guard:
        'delete: its dialog opens from "Delete conversation…", which remoteSessionActions never offers, and from the archived dialog’s Delete…, which reads the helper; intent.get: adoptFork, which a fork on another machine skips (forkThere) and the side thread reaches behind side/comment-form.ts and side/BtwView.tsx',
    },
    {
      commands: ['session.takeOver'],
      guard: 'takeOverSession: reached from sessions/HolderActions.tsx, whose Take over here reads the helper and is drawn disabled before any confirmation, and from the session menu’s Take over in MAWS, which remoteSessionActions never offers (ticket 627)',
    },
  ],
  'sessions/DeleteDialog.tsx': { commands: ['session.deletions.preview'], guard: 'the delete dialog: opened only as record-ops.ts’ entry says' },
  'sessions/SessionDialogs.tsx': { commands: ['session.deletions.keep'], guard: 'a manifest’s notice; manifests come from session.deletions.list, which this Mac answers' },
  // the composer's extras, behind the composer's own reads of the helper
  'composer/modes/bash.ts': { commands: ['session.bash'], guard: 'only through composer/editor/submit.ts’ dispatchByMode, behind composer/Composer.tsx’s read of the helper (button and Enter)' },
  'composer/modes/memory.ts': { commands: ['session.memoryAppend'], guard: 'as composer/modes/bash.ts' },
  // the direct tell (ticket 862): lane B's port closes `tell` for any session on another machine, before main's first word too
  'session/controls/lane-b.ts': { commands: ['session.tellAgent'], guard: 'the tell capability is closed for a remote session (TELL_WORDS.elsewhere), and tell() refuses before invoking while it is closed' },
  'composer/frame/bindings.ts': { commands: ['session.applyFlagSettings'], guard: 'liveBindings serve this Mac’s sessions; a session on another machine takes remoteBindings or lane A’s controls, which refuse the added directories (session/controls/lane-b.ts, lane-a.ts)' },
  'customize/connectors/sign-in.ts': {
    commands: ['connectors.signInDynamicServer'],
    guard:
      'startSignInDynamic’s callers: widgets/McpWidget.tsx’s Sign in reads the helper for this command; customize/connectors/ConnectorsSection.tsx signs in through ownSignInSessionOf, whose sessions are the ready ones of this Mac (machineOf === localMachine) (UX wave U11a)',
  },
  'widgets/SkillsWidget.tsx': { commands: ['session.reloadSkills'], guard: 'through widgets/operation.ts’ useOperation, which reads the helper and greys the control' },
  'widgets/plugins/reload.tsx': { commands: ['session.reloadSkills'], guard: 'through widgets/operation.ts’ useOperation, which reads the helper; its controls take that answer' },
  'side/actions.ts': { commands: ['side.thread.open'] /* UX wave U5a: side.sendToMain has no window caller (charter X10) */, guard: 'called only behind side/comment-form.ts’ canSend and side/BtwView.tsx’s canPromote, which read the helper' },
  // what acts on this window, branched before the command
  'session/visibility.ts': { commands: ['session.setVisible'], guard: 'a lane B session on another machine goes to showRemote; only ids with a record are sent, and a terminal session there has none' },
  'stores/replay-diagnostics.ts': { commands: ['session.replay.control'], guard: 'replays this Mac starts (machine: the local one) and its own progress events' },
  'budget/BudgetSheets.tsx': { commands: ['session.stop'], guard: 'its sheet lists this Mac’s engine host’s blocked sessions (engine.budget crosses no link)' },
  'engine-surface/actions.ts': {
    commands: ['session.ui.press', 'session.ui.input', 'session.ui.select', 'session.ui.focus', 'session.ui.scroll'],
    guard: 'a mod’s drawn tree acts; engine-surface/registry.ts reads the helper and draws no tree for a session on another machine',
  },
  'engine-surface/client-frames.ts': { commands: ['session.ui.clientModule'], guard: 'as engine-surface/actions.ts: a mod’s live drawing stands in a tree it drew (the mod client repair’s U5)' },
  'engine-surface/client-instance.ts': { commands: ['session.ui.clientPress', 'session.ui.clientMessage', 'session.ui.clientFault'], guard: 'as engine-surface/client-frames.ts' },
  'sessions/thread-standing.ts': { commands: ['session.launch', 'session.start', 'session.takeOver'], guard: 'names the launches the command client’s guard rules on (the Peers spec, M3); issues none' },
  'app/supervisor-notices.ts': { commands: ['session.start', 'session.takeOver', 'session.launch'], guard: 'names commands to recognise their refusals; issues none' },
  'tools/code/viewer/ExternalRow.tsx': {
    commands: ['files.openExternal'],
    guard: 'issued only when machineFor(appSessionId) is this Mac’s (the named open of UX wave U6c); a session on another machine opens through lane-b/open-copy.ts’ openSessionFile, under that module’s entry',
  },
  'tools/code/follow.ts': { commands: ['files.follow'], guard: 'sent only for a session on this Mac (the module’s own test of the session’s machine), as a read asks by name only there (UX wave U6b-4c)' },
  'test-support/code-disk.ts': { commands: ['files.openExternal', 'files.follow'], guard: 'a test double of main’s files commands for component tests: answers the commands, issues none (UX wave U6c, U6e, U6b-4c)' },
  'stores/folds.ts': { commands: ['ownerChannel.folds'], guard: 'UX wave U2b (M7): read only while transcript/view/TranscriptSlot.tsx enables it, which it does for this Mac’s sessions alone (a session on another machine is given no key)' },
  'composer/editor/submit.ts': {
    commands: ['session.history.append'],
    guard: 'appendHistory returns early on isOverRl2: a session on another machine over RL2, lane B’s or a terminal’s (lane A), keeps its own prompt history (ticket 627)',
  },
};

/**
 * The literal texts of a TypeScript source, read by the compiler's parser so a comment is never one: every quoted string,
 * a template without substitutions, and each fixed part of one with them.
 */
function literalsOf(path: string, source: string): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parsed(path, source));
  return out;
}

const parsed = (path: string, source: string) => ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Whether the module imports a value from the helper: an import declaration, not one of types alone, whose specifier resolves to it. */
function readsHelper(path: string, source: string): boolean {
  return parsed(path, source).statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) return false;
    const bindings = clause.namedBindings;
    if (clause.name === undefined && bindings !== undefined && ts.isNamedImports(bindings) && bindings.elements.every((element) => element.isTypeOnly)) return false;
    const specifier = statement.moduleSpecifier.text;
    return specifier.startsWith('.') && posix.join(posix.dirname(path), specifier).replace(/\.tsx?$/, '') === HELPER.replace(/\.ts$/, '');
  });
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

const DECLARED = new Set(Object.keys(REMOTE_UNAVAILABLE));

type Module = { path: string; source: string; named: string[] };
const moduleOf = (path: string, source: string): Module => ({ path, source, named: [...new Set(literalsOf(path, source).filter((text) => DECLARED.has(text)))].sort() });
const modules = sources(RENDERER).map((file) => moduleOf(relative(RENDERER, file).split(sep).join('/'), readFileSync(file, 'utf8')));

/** Each module that names a declared command without reading the helper or an entry that covers it, as a sentence. */
function unguardedIn(list: readonly Module[], declared: Readonly<Record<string, Entries>>): string[] {
  return list.flatMap(({ path, source, named }) => {
    if (named.length === 0 || path === HELPER || readsHelper(path, source)) return [];
    const missing = named.filter((command) => !commandsOf(declared[path]).includes(command));
    return missing.length === 0 ? [] : [`${path}: issues ${missing.join(', ')} without the helper (lane-b/remote-unavailable.ts) or an entry in GUARDED_ELSEWHERE`];
  });
}

// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): a session's launch goes on in more ways than one, so
// whatever listens to it in the window does so through the one function whose reader answers them all.
const SEAM = 'lane-b/open-launch.ts';
/** The calls in a source that listen to a session's events themselves: `onSessionEvents(…)`, or `on(…)` of either event. */
function listensItself({ path, source }: Pick<Module, 'path' | 'source'>): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const called = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ts.isIdentifier(node.expression) ? node.expression.text : '';
      const [first] = node.arguments;
      if (called === 'onSessionEvents') out.push(called);
      else if (called === 'on' && first !== undefined && ts.isStringLiteral(first) && ['session.eventBatch', 'session.opened'].includes(first.text)) out.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed(path, source));
  return out;
}

describe('every renderer module that hears what a session does', () => {
  it('listens through listenToLaunch (lane-b/open-launch.ts), which says how to join', () => {
    expect(modules.flatMap((module) => (module.path === SEAM ? [] : listensItself(module).map((what) => `${module.path}: ${what}`)))).toEqual([]);
    expect(listensItself(modules.find(({ path }) => path === SEAM)!)).not.toEqual([]); // it finds one that does
  });
});

describe('every renderer module that issues a declared command', () => {
  it('reads the window’s helper, or is declared with the guard it relies on', () => {
    expect(unguardedIn(modules, GUARDED_ELSEWHERE)).toEqual([]);
  });
});
