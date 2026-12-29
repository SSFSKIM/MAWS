// The handlers of the action table (C5 execution document, Keyboard runtime). `runAction` is the one entry point for
// menu events (`layout.action`), the ⌘K palette, the renderer's key dispatcher and every button that mirrors an
// action. C5 registers the shell's handlers; later children register theirs (C10 `session.new`). An action with no
// handler renders disabled everywhere: in the page through `useActionEnabled`, in the application menu through the
// enabled set the dispatcher reports to main.
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { TabRef } from '@shared/ipc/schema/layout';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { ActionId } from '@shared/keymap/actions';
import type { Location } from '@shared/sessions/intent';
import { askEditorHostClose, scopeOfTab } from '../panel/editor-host'; // P3-G
import { panelHost } from '../panel/host';
import { askBeforeRemoval } from '../shell/removal';
import { markFocusOnMount, useComposerStore } from '../stores/composer';
import { placeOf as viewedPlace, useLayout } from '../stores/layout';
import { NEW_CHAT } from '../sessions/title';
import { currentSet, locateTab, toRef } from '../stores/layout-model';
import { conversationsInView, heldTabs, isOwnChat, placeOfTab, sessionOfSpace, shownKey, spaceKeys, tabOf, type Held, type PlaceName, type SpaceKey } from '../stores/spaces';
import { surfaceSession } from '../panel/surface-model';
import { focusPaneElement, focusSideElement, paneDomId } from '../main/pane-dom';
import { useMachines } from '../stores/machines';
import { selectListRecords, useSessions, type SessionsState } from '../stores/sessions';
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
import { localProjectOfSet, rowOfFolder, rowOfListed, selectOrgIndex, sessionSetKey, type RowKey } from '../stores/org-projects'; // P5 O6 M5
import { machineKey } from '@shared/machine/org-key';
import { newChatElsewhere, registrySpawnTarget } from '../sidebar/registry-new-chat'; // U13a: New chat's place elsewhere
import { ipc } from '../ipc/client';
import { create } from 'zustand';
import { HOME_CHECKOUT } from '@shared/ipc/schema/session'; // RW9 F2
import { workTabs } from '../sessions/place-work';
import { useSetup } from '../sessions/store';
import { createHandlerRegistry } from './registry';
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

export type ActionHandler = (arg: number | null) => void | Promise<void>;

const registry = createHandlerRegistry<ActionId, [number | null]>('actions');

export const registerAction = (id: ActionId, handler: ActionHandler): (() => void) => registry.register(id, handler);
export const runAction = (id: ActionId, arg: number | null = null): void => registry.run(id, arg);
export const isActionEnabled = (id: ActionId): boolean => registry.has(id);
export const enabledActions = (): ActionId[] => registry.ids();
export const subscribeActions = (listener: () => void): (() => void) => registry.subscribe(listener);
export const useActionEnabled = (id: ActionId): boolean => registry.useEnabled(id);

// ---- new sessions -------------------------------------------------------------------------------------------------------
// The owner's design (charter §19, 2026-09-28): no modal sheet. "+" and "New chat" ask the registered creator for an
// app session id with a setup intent and no engine process (C10's `session.create`; in launch mode `scenario` the
// stub's), and the shell opens that unstarted session's tab. A project id cannot ride the numeric `layout.action` arg,
// so the "+" buttons call `createSession(projectId)` directly. W5: a worktree group's "+" in the sidebar names the
// checkout as the location, which the creator puts on the intent (a creator without intents ignores it). New chat
// (2026-10-01): `session.new` (⌘N, File › New chat, the ⌘K palette) is registered with the creator, so it is available
// wherever a session can be made; U13a: it is `newChat`, as every New chat control is.
export type SessionCreator = (projectId: ProjectId | null, location?: Location | null) => Promise<AppSessionId | null>;

const creators = createHandlerRegistry<'create', [ProjectId | null, (Location | null)?]>('session creator');

export const registerSessionCreator = (fn: SessionCreator): (() => void) => {
  const offs = [creators.register('create', fn), registerAction('session.new', async () => void (await newChat()))];
  return () => offs.forEach((off) => off());
};
export const isSessionCreatorRegistered = (): boolean => creators.has('create');
export const useSessionCreatorRegistered = (): boolean => creators.useEnabled('create');

// C12: answers the new session's id (null when none was made), so the Worktrees… dialog can set its location. The project
// registry: `registry`, the registry project a New chat with no project here is opened in (sidebar/registry-new-chat.ts),
// the unstarted session's before its tab opens (panel sweep#3), so its tab names that project's row. ticket 497 (UX wave U13a;
// session tabs, 2026-12-22): a chat is a space from the start. What the person looks at (the store's `placeOf`) is read at
// the call and again at the answer; a chat whose answer finds them elsewhere gets its space, not shown (the next New chat
// goes to it), takes nothing away, and its composer takes the keyboard when they go to it.
// UX wave U10b (M8, ruled 2026-11-15): `front`, the place in front when the person pressed, for a caller that waited
// before calling (the Library's card, on a Space's folder); it stands in for the read at the call.
export type ViewedPlace = ReturnType<typeof viewedPlace>;
export async function createSession(projectId: ProjectId | null, opts: { location?: Location; registry?: string; front?: ViewedPlace } = {}): Promise<AppSessionId | null> {
  const front = opts.front ?? viewedPlace(useLayout.getState());
  const appSessionId = await makeChat(projectId, opts);
  if (appSessionId !== null) showChat(appSessionId, front); // C12
  return appSessionId;
}

/** A chat made with no space yet, for a start that stays where the person is (a project's list); `showChat` opens it. */
export async function makeChat(projectId: ProjectId | null, opts: { location?: Location; registry?: string } = {}): Promise<AppSessionId | null> {
  const creator = creators.get('create') as SessionCreator | undefined;
  if (!creator) return null; // C12
  let appSessionId: AppSessionId | null;
  try {
    appSessionId = await (opts.location ? creator(projectId, opts.location) : creator(projectId));
  } catch (error) {
    console.error('[actions] session creator failed', error);
    return null; // C12
  }
  if (appSessionId === null) return null; // C12
  useSessions.getState().addUnstarted(appSessionId, { projectId, createdAt: new Date().toISOString(), ...(opts.registry !== undefined && { registry: opts.registry }) });
  return appSessionId;
}

/** Goes to an unstarted chat's space while the person still looks at `front`; else only makes it. */
export function showChat(appSessionId: AppSessionId, front: ViewedPlace): void {
  // W9 (H3): the composer takes the keyboard as it mounts, so typing goes on without a click (Claude Desktop's and T3's
  // new thread); marked before anything could render its composer
  markFocusOnMount(appSessionId);
  if (viewedPlace(useLayout.getState()) === front) useLayout.getState().openSession(appSessionId);
  else useLayout.getState().openTab({ kind: 'session', appSessionId }, { activate: false });
}

// ---- New chat (UX wave U13a: its section's rule 6, O-01 "New chat"; the plan's Interfaces §E) ------------------------------
// The one way an empty chat is asked for: every New chat control calls `newChat`. It brings back an empty chat of the
// place it would start one in rather than make a second, and closes the other empty chats. `createSession`
// stays underneath for a creation that carries something (the Worktrees dialog's checkout, the Library's prompt).

// What `sessions/` tells the shell about a chat (registered by its composition in launch mode `index`; with none, as in
// mode `scenario`, no chat is empty and each press makes one).
export interface EmptyChats {
  isEmpty(appSessionId: AppSessionId): boolean;
  /** Whether nothing was typed in it and nothing of it is starting: what ⌘W closes without asking. */
  isBlank(appSessionId: AppSessionId): boolean;
  /** Discards the chat's intent and asks nothing. false: main refused, and the person has been told why. */
  discard(appSessionId: AppSessionId): Promise<boolean>;
}

let emptyChats: EmptyChats | null = null;

export function registerEmptyChats(port: EmptyChats): () => void {
  emptyChats = port;
  return () => {
    if (emptyChats === port) emptyChats = null;
  };
}

export interface NewChatOptions {
  row?: RowKey | null; // null: with no project; left out: the place in front's
  carries?: true; // the caller has words for the chat, so it never shares another press's
}

// Where a chat for a row starts: in its folder on this Mac that is not hidden; else, for a registry project, on a
// machine that has the project, as the row's "+" starts it there; else with no project ("Choose a project").
type Place = { kind: 'here'; projectId: ProjectId } | { kind: 'elsewhere'; target: Parameters<typeof newChatElsewhere>[0] } | { kind: 'none' };

function placeOf(row: RowKey | null): Place {
  if (row === null) return { kind: 'none' };
  const sessions = useSessions.getState();
  const project = localProjectOfSet(sessions, row, ipc.localMachine);
  if (project !== undefined && !project.hidden) return { kind: 'here', projectId: project.id };
  const registered = selectOrgIndex(sessions, ipc.localMachine).orgs.get(row)?.registry;
  const target = registered === undefined ? null : registrySpawnTarget(registered, useMachines.getState().machines);
  return target === null ? { kind: 'none' } : { kind: 'elsewhere', target };
}

// Whether a chat is for the place a press resolves to: made for it, or given it since (a project chosen in it).
// RW9 F2: one set to another machine is for its place there, never for this Mac's project it was made in.
function isFor(appSessionId: AppSessionId, place: Place): boolean {
  const { projectId, there } = unstartedTitleOf(appSessionId);
  if (place.kind === 'here') return projectId === place.projectId;
  if (projectId !== null || (place.kind === 'none' && there != null && there.path !== null)) return false;
  const registry = there !== undefined ? there.registry : useSessions.getState().unstarted.get(appSessionId)?.registry;
  return place.kind === 'elsewhere' ? registry === place.target.registry : registry === undefined;
}

// The tabs of a session's space that are its own work: not its chat, nor a tool shown in every session.
export function workOf(session: AppSessionId, state: Held = useLayout.getState()): TabRef[] {
  const everywhere = new Set([...state.panelPinned, ...state.mainPins].map((ref) => ref.id));
  return heldTabs(state).flatMap(({ space, tab }) => (space !== session || isOwnChat(space, tab) || everywhere.has(tab.id) ? [] : [tab]));
}
const isGuest = (session: AppSessionId, state: Held): boolean => heldTabs(state).some(({ space, tab }) => space !== session && tab.kind === 'session' && tab.appSessionId === session);
// RW9 F2: a folder on another machine is open beside a chat set to it where a tool that shows it is in every session, as by
// one of the chat's own. Read from the intent, which a relaunch has before anything else knows of the choice.
const SHOWS_THE_FOLDER: ReadonlySet<string> = new Set(['files', 'source-control', 'review']); // RW9 F4: the last two
function showsFolderThere(session: AppSessionId, state: Held): boolean {
  if (![...state.panelPinned, ...state.mainPins].some((ref) => ref.toolId !== undefined && SHOWS_THE_FOLDER.has(ref.toolId))) return false;
  const checkout = useSetup.getState().intents.get(session)?.elsewhere?.checkout;
  return checkout != null && checkout !== HOME_CHECKOUT;
}
/** Whether something stands beside the chat that is its own: a tab, or its folder on another machine. */
export const hasBeside = (session: AppSessionId, state: Held = useLayout.getState()): boolean => workOf(session, state).length > 0 || showsFolderThere(session, state);
/** Nothing goes with the chat when it goes. */
export const chatAlone = (session: AppSessionId, state: Held = useLayout.getState()): boolean => !hasBeside(session, state) && !isGuest(session, state);

// Every space's, shown or not. A chat with a terminal or a page beside it is somebody's work, however little was typed.
function emptyChatsKept(): AppSessionId[] {
  const port = emptyChats;
  if (port === null) return [];
  return spaceKeys(useLayout.getState()).flatMap((key) => {
    const session = sessionOfSpace(key);
    return session !== null && port.isEmpty(session) && chatAlone(session) ? [session] : [];
  });
}

// The chat's space is shown and its composer takes the keyboard: at once when it is in view already, else as it mounts.
function bringForward(appSessionId: AppSessionId): void {
  const layout = useLayout.getState();
  const mounted = layout.shown === appSessionId && conversationsInView(layout).includes(appSessionId);
  layout.goToChat(appSessionId);
  const composer = mounted ? useComposerStore.getState().focusTargets.get(appSessionId) : undefined;
  if (composer) composer.focusFrame();
  else markFocusOnMount(appSessionId);
}

async function pressNewChat({ row }: NewChatOptions): Promise<AppSessionId | null> {
  const place = placeOf(row === undefined ? currentRow() : row);
  const found = emptyChatsKept();
  const same = found.find((id) => isFor(id, place));
  if (same !== undefined) {
    bringForward(same);
    for (const id of found) if (id !== same) closeEmptyChat(id);
    return same;
  }
  const created = place.kind === 'elsewhere' ? await newChatElsewhere(place.target) : await createSession(place.kind === 'here' ? place.projectId : null);
  // after the arrival, so a new chat takes the front from an empty one beside it before that one is closed
  if (created !== null) for (const id of found) closeEmptyChat(id);
  return created;
}

let pressing: Promise<AppSessionId | null> | null = null;

/** A New chat, from any control: the chat brought forward or made, null when none could be made. A press while an
    earlier one waits for its chat is that press, but for one that carries words: they are its own chat's. */
export function newChat(opts: NewChatOptions = {}): Promise<AppSessionId | null> {
  if (opts.carries) return pressNewChat(opts);
  if (pressing !== null) return pressing;
  const press = pressNewChat(opts).finally(() => {
    if (pressing === press) pressing = null;
  });
  pressing = press;
  return press;
}

/** Closes an empty chat for the person: checked again and its space taken away in one run, and only then discarded; put
    back, still not shown, if main refuses. A chat that is shown, in view or no longer empty and alone is left. */
export function closeEmptyChat(appSessionId: AppSessionId): void {
  const port = emptyChats;
  const layout = useLayout.getState();
  if (port === null || layout.shown === appSessionId || !port.isEmpty(appSessionId) || !spaceKeys(layout).includes(appSessionId) || !chatAlone(appSessionId)) return;
  const held = layout.spaces.get(appSessionId);
  layout.dropSession(appSessionId);
  // as it was, its pin among it; a visit meanwhile has made it one already
  const putBack = () => {
    const now = useLayout.getState();
    if (held !== undefined && !spaceKeys(now).includes(appSessionId)) useLayout.setState({ spaces: new Map(now.spaces).set(appSessionId, held) });
  };
  port.discard(appSessionId).then(
    (discarded) => (discarded ? useSessions.getState().dropUnstarted(appSessionId) : putBack()),
    (error: unknown) => {
      console.error('[actions] discarding an empty chat failed; its space is back', error);
      putBack();
    },
  );
}

// ---- closing tabs -------------------------------------------------------------------------------------------------------
// A guard per tab kind, asked before a tab of that kind closes; the tab closes only on true. A tool is asked by the panel
// host (`beforeClose`), in either place. C10's `session` guard is asked before an unstarted chat is discarded, and asks
// about a draft itself. Every close the user makes (the strips' controls, a middle-click, Delete, ⌘W) goes through
// `requestCloseTab`; the layout store's `closeTab` stays the unguarded transition underneath.
export type CloseGuard = (ref: TabRef) => Promise<boolean>;

const closeGuards = createHandlerRegistry<TabRef['kind'], [TabRef]>('close guard');

export const registerCloseGuard = (kind: TabRef['kind'], guard: CloseGuard): (() => void) => closeGuards.register(kind, guard);

async function guardAllows(space: SpaceKey, ref: TabRef): Promise<boolean> {
  // P3-G (§D2.3): an editor registered in the tab (X32) is asked first; its veto stops before the kind's guard.
  const editor = askEditorHostClose(scopeOfTab(space, ref));
  if (editor !== null && !(await editor)) return false;
  const guard = closeGuards.get(ref.kind) as CloseGuard | undefined;
  if (!guard) return true;
  try {
    return await guard(ref);
  } catch (error) {
    console.error(`[actions] close guard for ${ref.kind} failed; keeping the tab`, error);
    return false;
  }
}

// A session with no record yet: an unstarted chat, which leaves nothing to reopen.
export const isUnstarted = (appSessionId: AppSessionId): boolean => !useSessions.getState().records.has(appSessionId);

// Whether the keyboard is in a tab or in what it shows. Captured before a guard's sheet displaces focus. Selection alone
// does not own the keyboard: a middle-close in one pane must leave the other pane's editor alone.
function holdsKeyboard(id: string, place: PlaceName, pane: 0 | 1): boolean {
  const focused = document.activeElement;
  if (focused === null || focused === document.body) return false;
  // A portaled tab menu carries its originating tab's ownership outside the row.
  const owner = focused.closest('[data-tab-id]')?.getAttribute('data-tab-id') ?? focused.closest('[data-tab-focus-owner]')?.getAttribute('data-tab-focus-owner');
  if (owner !== undefined && owner !== null) return owner === id;
  if (place === 'side') return focused.closest('[data-side-group]')?.querySelector('[role="tab"][aria-selected="true"]')?.closest('[data-tab-id]')?.getAttribute('data-tab-id') === id;
  return focused.closest('[role="tabpanel"]')?.closest('[data-pane]')?.getAttribute('data-pane') === String(pane) && currentSet(useLayout.getState().main).panes[pane]?.activeTabId === id;
}

/** Closes a tab of the shown space, in either place, as the person asked. The session's own chat never closes: its space is left for the one shown before (`leaveChat`). */
export async function requestCloseTab(id: string): Promise<void> {
  const before = useLayout.getState();
  const space = shownKey(before);
  const place = placeOfTab(before, space, id);
  const ref = tabOf(before, space, id);
  if (place === null || ref === null) return;
  if (isOwnChat(space, ref) && ref.kind === 'session') return leaveChat(ref.appSessionId);
  const pane = (locateTab(before.main, id)?.pane ?? 0) as 0 | 1;
  const restore = holdsKeyboard(id, place, pane);
  if (ref.kind === 'tool') {
    if (!(await panelHost.closeTab(id))) return;
  } else {
    // another session's conversation leaves nothing behind: its draft and its queue are its own space's
    if (ref.kind !== 'session' && !(await guardAllows(space, ref))) return;
    useLayout.getState().closeTab(id, { at: space });
  }
  if (restore) returnKeyboard(place, pane);
}

/**
 * ⌘W on a session's own chat: the space shown before this one. A chat not started yet with nothing typed and nothing
 * beside it goes with it; any other keeps its space, and its row in the sidebar.
 */
export async function leaveChat(appSessionId: AppSessionId): Promise<void> {
  const layout = useLayout.getState();
  if (isUnstarted(appSessionId) && (emptyChats?.isBlank(appSessionId) ?? true) && chatAlone(appSessionId)) {
    if (!(await discardChat(appSessionId))) return;
  } else layout.goBackFrom(appSessionId);
  returnKeyboard('main', 0);
}

/** Discards an unstarted chat and its space, asked about first where there is a draft or a tool at work; false: it stays,
    with everything beside it. The tools end as the space goes, once nothing can refuse any more. */
export async function discardChat(appSessionId: AppSessionId): Promise<boolean> {
  const removal = await askBeforeRemoval(appSessionId);
  if (removal === null) return false;
  try {
    const said = workTabs(appSessionId); // RW9 F2: what runs in these is said in the guard's own question (`sessions/place-work.ts`)
    for (const tab of workOf(appSessionId)) if (tab.kind === 'tool' && !removal.asked.has(tab.id) && !said.has(tab.id) && !(await panelHost.mayClose(tab.id))) return false;
    if (!(await guardAllows(appSessionId, toRef({ kind: 'session', appSessionId })))) return false;
    useLayout.getState().dropSession(appSessionId);
    useSessions.getState().dropUnstarted(appSessionId);
    return true;
  } finally {
    removal.end();
  }
}

// Wait for React to replace the tab and its content, a split that collapsed or another space's included. The restore only
// places the focus the close let fall: focus that another surface took within that frame (a page opened at once, a
// dialog, a click elsewhere) stays there (P3-F, tracker rows 200 and 264).
function returnKeyboard(place: PlaceName, pane: 0 | 1): void {
  requestAnimationFrame(() => {
    const target = currentSet(useLayout.getState().main).panes.length === 1 ? 0 : pane;
    if (!focusLeftTo(pane, target)) return;
    if (place === 'side' && focusSideElement()) return;
    focusPaneElement(target);
  });
}

// Whether focus is still the close's to place: fallen to the page, or still inside the pane it closed in, the one it
// goes to, or the right sidebar.
function focusLeftTo(...panes: Array<0 | 1>): boolean {
  const now = document.activeElement;
  if (now === null || now === document.body) return true;
  return [...panes.map(paneDomId), 'region-panel'].some((id) => document.getElementById(id)?.contains(now) ?? false);
}

// ---- unstarted titles ---------------------------------------------------------------------------------------------------
// What the tabs, the sidebar and the toolbar call a session with no record yet. C10 registers its `unstartedTitle` over its
// intent store; until then C5 answers from `sessions.unstarted`: "New chat" and the project it was created in. The
// registered function is called during render and must not call hooks; when what it would answer changes, its
// registrant calls `unstartedTitlesChanged` (New chat, 2026-10-01: the project row chooses the project after the tab
// opened). `projectId` is the project the unstarted session is in, for New chat's preselection.
export { NEW_CHAT }; // W11: one string, `sessions/title.ts`, for the control and an untitled session's title
export interface UnstartedTitleAnswer {
  title: string;
  project: string | null;
  projectId: ProjectId | null;
  /** RW9 F2: the place on another machine it is to start in, which is none of this Mac's projects (`projectId` null then); `path` null: none chosen there yet. */
  there?: { machine: MachineRef; path: string | null; registry?: string };
}
export type UnstartedTitle = (appSessionId: AppSessionId) => UnstartedTitleAnswer | null;

const unstartedTitles = createHandlerRegistry<'title', [AppSessionId]>('unstarted title');
// a hook by name, so the React Compiler never memoizes its call away
const useTitleRevision = create<{ n: number }>()(() => ({ n: 0 }));

/** Moves whenever what the unstarted titles say, or the project one is in, changes. */
export const useUnstartedRevision = (): number => useTitleRevision((s) => s.n);

export const registerUnstartedTitle = (fn: UnstartedTitle): (() => void) => unstartedTitles.register('title', fn);
export const unstartedTitlesChanged = (): void => useTitleRevision.setState((s) => ({ n: s.n + 1 }));

// The answer: the registrant's, else C5's own from `sessions.unstarted`. `revision` is an input so that a memoizing
// compiler (the React Compiler runs over the renderer) computes it again when the registrant announces a change.
function answerOf(appSessionId: AppSessionId, registered: UnstartedTitle | undefined, fallback: Omit<UnstartedTitleAnswer, 'title'>, revision: number): UnstartedTitleAnswer {
  void revision;
  return registered?.(appSessionId) ?? { title: NEW_CHAT, ...fallback };
}

function fallbackOf(appSessionId: AppSessionId): Omit<UnstartedTitleAnswer, 'title'> {
  const { unstarted, projects } = useSessions.getState();
  const projectId = unstarted.get(appSessionId)?.projectId ?? null;
  return { projectId, project: projectId ? (projects.get(projectId)?.name ?? null) : null };
}

export const unstartedTitleOf = (appSessionId: AppSessionId): UnstartedTitleAnswer =>
  answerOf(appSessionId, unstartedTitles.get('title') as UnstartedTitle | undefined, fallbackOf(appSessionId), useTitleRevision.getState().n);

export function useUnstartedTitle(appSessionId: AppSessionId): UnstartedTitleAnswer {
  const projectId = useSessions((s) => s.unstarted.get(appSessionId)?.projectId ?? null);
  const project = useSessions((s) => (projectId ? (s.projects.get(projectId)?.name ?? null) : null));
  const registered = unstartedTitles.useHandler('title') as UnstartedTitle | undefined;
  const revision = useTitleRevision((s) => s.n);
  return answerOf(appSessionId, registered, { projectId, project }, revision);
}

// The project an unstarted session sits under until its record exists (`sessionRow`): C10's registered answer, else
// C5's own.
export const unstartedProjectOf = (appSessionId: AppSessionId): ProjectId | null => unstartedTitleOf(appSessionId).projectId;

// ---- the current project (UX wave U13a; its section's rules 4 and 5, the plan's Interfaces §D) --------------------------
// The session in front is the one whose card column and side surfaces the window shows (`surfaceSession`), and the
// current project is the sidebar row it sits under. It decides the title bar's chip, where New chat starts and the
// project Customize is opened for. A page or a dialog changes neither.

type RowState = Pick<SessionsState, 'projects' | 'registry' | 'listed' | 'unstarted'> & { records: ReadonlyMap<AppSessionId, SessionRecord> }; // perf-under-load M7: the list's records

// The row a session sits under (rule 5), what the shell filed a session's tabs by before U13a, unchanged: its record's
// project's row (a hidden project's included, so that the chip can bring it back), a machine's own row for a session in
// no listed project, else the project chosen in its unstarted chat. `revision` is an input so that a memoizing compiler
// asks again when the unstarted titles change.
function rowOf(appSessionId: AppSessionId, state: RowState, loaded: ReadonlySet<MachineRef>, revision: number): RowKey | null | undefined {
  void revision;
  if (!loaded.has(machineOf(appSessionId))) return undefined;
  // a listed session with no record read, of either lane, sits where its listing's row is (the branch review: lane A's
  // opener reads no record; `sessionSetKey` knows a listing only for lane B)
  const listing = state.records.has(appSessionId) ? undefined : state.listed.get(appSessionId);
  if (listing !== undefined) return rowOfListed(selectOrgIndex(state, ipc.localMachine), listing) ?? listing.orgKey ?? machineKey(listing.machine);
  const retention = currentTabRetention();
  const unstarted = !state.records.has(appSessionId) && (retention ? retention.retains(appSessionId) : state.unstarted.has(appSessionId));
  const there = unstarted ? unstartedTitleOf(appSessionId).there : undefined; // RW9 F2
  if (there !== undefined) return rowOfFolder(state, ipc.localMachine, there);
  return sessionSetKey(state, ipc.localMachine, appSessionId, () => (unstarted ? unstartedProjectOf(appSessionId) : undefined));
}

// What `sessionRow` reads, for a reader outside React that must hear its answer change (the branch review: a drag's
// targets): the sessions, the machines' loads and the unstarted titles.
export function subscribeSessionRows(listener: () => void): () => void {
  const offs = [useSessions.subscribe(listener), useMachines.subscribe(listener), useTitleRevision.subscribe(listener)];
  return () => offs.forEach((off) => off());
}

/** The row a session sits under (rule 5): its project's, a machine's own, or the project chosen in an unstarted chat.
    null: an unstarted chat with no project. undefined: its machine has not answered in this run, or it is not known. */
export const sessionRow = (appSessionId: AppSessionId): RowKey | null | undefined =>
  rowOf(appSessionId, useSessions.getState(), useMachines.getState().loaded, useTitleRevision.getState().n);

const rowOrNone = (row: RowKey | null | undefined): RowKey | null => row ?? null;

export function currentRow(): RowKey | null {
  const session = surfaceSession(useLayout.getState());
  return session === null ? null : rowOrNone(sessionRow(session));
}

export function useCurrentRow(): RowKey | null {
  const session = useLayout(surfaceSession);
  const loaded = useMachines((s) => s.loaded);
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const registry = useWhileShown(sessionsStore, (s) => s.registry);
  const records = useWhileShown(sessionsStore, (s) => selectListRecords(s).records); // perf-under-load M7: a record's row, which no append moves
  const listed = useWhileShown(sessionsStore, (s) => s.listed);
  const unstarted = useWhileShown(sessionsStore, (s) => s.unstarted);
  const revision = useTitleRevision((s) => s.n);
  return session === null ? null : rowOrNone(rowOf(session, { projects, registry, records, listed, unstarted }, loaded, revision));
}

/** `sessionRow` of each session, as a hook (the project a guest's header names, `main/session-place.ts`). */
export function useSessionRows(appSessionIds: readonly AppSessionId[]): (RowKey | null | undefined)[] {
  const loaded = useMachines((s) => s.loaded);
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const registry = useWhileShown(sessionsStore, (s) => s.registry);
  const records = useWhileShown(sessionsStore, (s) => selectListRecords(s).records); // perf-under-load M7: a record's row, which no append moves
  const listed = useWhileShown(sessionsStore, (s) => s.listed);
  const unstarted = useWhileShown(sessionsStore, (s) => s.unstarted);
  const revision = useTitleRevision((s) => s.n);
  return appSessionIds.map((id) => rowOf(id, { projects, registry, records, listed, unstarted }, loaded, revision));
}

// New chat's preselection (2026-10-01): the current project's folder on this Mac, unless it is hidden from the sidebar
// (W11). None for a machine's row, a project with no folder here or no current project (U13a: New chat's place, which
// may then be another machine's).
export function focusedProject(): ProjectId | null {
  const place = placeOf(currentRow());
  return place.kind === 'here' ? place.projectId : null;
}

// ---- tab retention ------------------------------------------------------------------------------------------------------
// C10's seventh ask of C5: an unstarted session has no record, so without a say from C10 a relaunch would drop its tab
// (hydration keeps only tabs whose record exists) though its draft persists, and a rollback that removes a provisional
// record would close the tab before its failure card can offer recovery. C10 registers once: hydration waits for
// `ready` (its intent snapshot's first answer) and keeps a record-less session tab `retains` claims; `session.removed`
// closes a tab only when `retains` says no. Unregistered, the default rules stand. 2026-10-31: `ready` says whether that
// answer held the intents; a failed read is asked again, never taken as none, and `known` resolves once they are held,
// until when the local machine's tabs are kept (ipc/events.ts).
export interface TabRetention {
  ready: Promise<boolean>;
  known: Promise<void>;
  retains(appSessionId: string): boolean;
}

let retention: TabRetention | null = null;

export function registerTabRetention(r: TabRetention): () => void {
  retention = r;
  return () => {
    if (retention === r) retention = null;
  };
}

export const currentTabRetention = (): TabRetention | null => retention;
