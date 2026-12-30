// The composer (C7 execution document, "Composer public surface", "Submit control and queue", "Composer frame",
// "Unstarted sessions and the docked host"; M4): what C7 renders in C5's `composer` slot for a live, exited or
// unstarted session. The queued list, then the frame over the live or the intent binding: the attachment strip, the
// box with M3's editor and the submit control, the toolbar (W2: the location with it). When a card another child docks
// (C10's trust, relay-down and failed-start cards) needs the human, it takes the place of the box and the toolbar (they
// stay mounted and hidden, so the editor keeps its document, history and undo) and the docked frame takes focus when the
// pane held it; when it retires, focus goes back to the editor. UX wave U1b: a request never does; it is drawn in the
// session's transcript, and above the frame the composer shows only the oldest notice that names no request.
//
// Every submission ends in the editor's `onSubmit`, decided here through `submitState`: an unstarted session's first
// send goes to C10's `start` under the synchronous `starting` gate; a live one sends (C3 decides sent or queued), and
// while a turn runs (W10, charter §4.2 as amended 2026-10-01) Send is a steer with priority `next` the engine delivers
// at the turn's next tool boundary; `!` and `#` run through their modes. UX wave U4a (l3-input-08, l3-input-03): Enter
// sends whatever the line count, and ⌘Enter keeps the message for after a running turn (`when: 'after'`, which the seam
// sends and the host's queue holds; a terminal session refuses it during its turn); the empty box says so.
//
// Esc in the editor interrupts and sends now: the held head (a `now` promote), else whatever `next` steer waits (the
// engine starts it once the turn is interrupted), else it just stops; an open `@` or `/` list takes it before the composer does, and with no turn
// running a second Esc within a moment on an empty editor opens the rewind picker (W3, B7). The Stop button and ⌘. are the plain stop: `session.interrupt` with `holdEngineQueued`, which first
// holds every waiting `next` steer in MAWS's queue, so nothing runs until Resume or Send now and the queue reads
// paused because you interrupted. ⌘. and ⌘L are not registered here: `ComposerAppKeys` holds the one app-level handler.
//
// W3 (B6): a bubble's Edit edits the bubble in place (`InlineEdit.tsx`, over `resubmit-seam.ts`); the composer has no
// edit mode. Only once a rewind hid the edited bubble with its turn and the resend still waits (it failed, or the
// rewind was confirmed late) does the composer's dock carry the resubmit's line, with Send or Retry.
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { HOME_CHECKOUT, type Draft } from '@shared/ipc/schema/session';
import { ipc } from '../ipc/client';
import { useCommand } from '../ipc/query';
import { useKeyChord } from '../keymap/useKeyChord';
import { RequestCard } from '../request-card/RequestCard';
import { nextMode, type ModeBinding } from '../statusline';
import { VisuallyHidden } from 'radix-ui'; // UX wave U6b-5a
import type { PermissionMode } from '@shared/graph/enums'; // UX wave U6b-5a
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels'; // UX wave U6b-5a
import { useAttention, selectPendingOf } from '../stores/attention';
import { clearStackNotice, inlineEditOf, isStarting, memoryTargetOf, registerFocusTarget, resubmitRecordOf, setStarting, showStackNotice, useComposerStore } from '../stores/composer';
import { available } from '../keymap/shell-navigation';
import { takeIntoBox } from './attach-pasted'; // UX wave U6b-5a
import { toast, useNotices } from '../stores/notices';
import { useSessionQueue } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { gitAnswerOf } from '../sessions/branch-label'; // W9 (H2)
import { availabilityIn, useAvailability } from '../sessions/availability'; // P2-A
import { heldWords, useSessionControls } from '../session/controls/controls-for'; // P5 O9 M4
import { holderWords } from '../sessions/holder-words'; // P2-A
import { DictationNotice } from './dictation/MicControl'; // E9
import { IntentLines } from '../intents/IntentLines'; // RW6
import { PendingUploads } from './PendingUploads'; // P5 O9 M7
import { useDockedCards } from './docked/registry';
import { noticeOf } from './docked/swap';
import { attachmentsOf, emptyDoc, type ComposerDoc } from './editor/doc';
import { boxOf, sentDraftOf, sessionDrafts, type DraftPort, type EditorHandle, type Submitted } from './editor/controller';
import { isEmptyDoc } from './editor/drafts'; // P5 O7 M2; ticket 851, M3: isEmptyDoc
import { useRemoteLaneA } from '../lane-a/remote-session';
import { isRemoteLaneB, useIsRemoteLaneB } from '../lane-b/remote-session'; // P5 O7 M2
import { useReaderClosed } from '../sessions/share/reader'; // board 525
import { remoteUnavailableOf, useRemoteUnavailable } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { CloseIcon } from '../ui/icons';
import { useMachines } from '../stores/machines';
import { useLinkPhase, useMachineMark } from '../app/machine-mark'; // P5 O7 M2
import { offlineActs, outOfReach, remoteStandingOf, useRemoteStanding } from '../lane-b/remote-standing'; // the UX wave, U9 (the ticket on a pane kept through a link's loss)
import { followStop, useStopping } from '../lane-b/stop-act'; // the UX wave, U9 (S-01)
import { Editor } from './editor/Editor';
import { draftState, serializeDraft, type Serialized } from './editor/serialize';
import { plainWaitedText } from '@shared/sessions/waited'; // RW6
import { acquireBeforeMode, precheck, submitMessage, submitSerialized, warn, type Dispatch } from './editor/submit'; // P2-0: X22 for human prompts; P2-A: acquireBeforeMode
import { fileMentionsOf, ON_THIS_MAC } from './editor/remote-uploads'; // P5 O7 M4 (fix wave 1)
import { opensFolders } from '../ipc/place';
import { checkToStart } from '../sessions/chosen-folder'; // RW9 F1
import { BEFORE_CHAT, placeWords } from '../sessions/folder-words';
import { holdsSend, placeStateOf, usePlaceState } from '../sessions/place-state'; // RW9 F2
import { isProjectThere } from '../sessions/remote-setup';
import { checksLegacyStart, startIsOut } from '../sessions/spawn-target';
import { firstSendPending, sendFirstOnce, setSpawning, SPAWN_WORDS, spawnOnMachine, spawnTargetOf, stricterMode, useSpawning, useSpawnTarget } from '../sessions/remote-spawn'; // P5 O7 M4: the machine menu's spawn
import { submitRemoteMode } from './modes/remote';
import { sameChatReader } from '../sessions/chat-member';
import { fitsFirstMessage, openedForStart, startChat, startsInFolders } from '../sessions/start-chat'; // RW9 F6
import { START_WORDS, StartLine, UnsentLine } from '../sessions/StartLine';
import { holdsWords, startOf, useChatStart } from '../stores/starts';
import { openDialog } from '../sessions/dialogs'; // P5 O7 M9: the machine's trust card
import { startNoticeId } from '../sessions/store'; // P2-A
import { leftThisMachine, notePrestartEdit } from '../sessions/prestart'; // ticket 851, M3
import { noteReleasedEdit } from '../sessions/typing-resume'; // board 951
import { useEffectiveEffort } from './effective-effort'; // W3
import { autoFallbackNotice } from '@shared/sessions/models'; // W3
import { workingFolder } from '@shared/sessions/working-folder';
import { GONE, isFolderMissing, useGone } from '../sessions/gone-folder';
import { useLastRun } from '../sessions/observed';
import { OfferButton } from '../sessions/GoneFolder';
import { ResubmitLine } from './InlineEdit'; // W3 (B6)
import { endedBindings, intentBindings, withLastRun, workspaceDirectoriesOf, type FrameBindings } from './frame/bindings';
import { ContextRing } from './frame/ContextRing';
import { RunningMarkers } from './frame/RunningMarkers';
import { Frame } from './frame/Frame';
import { ComposerBarContext } from './frame/bar'; // UX wave U10b (O-43, §F.3)
import { PluginBand, PluginHint } from './frame/PluginSites'; // R2
import { PluginStatusLine } from './frame/PluginStatusLine'; // mod client repair, U3
import { useGitWatch, type GitWatch } from './frame/git-watch';
import { QueueList } from './queue/QueueList';
import { firstToSend, newestToTake, STACK_WORDS, stackRows, type TakenRow } from './queue/stack'; // UX wave U4a M3
import { readOf, refusalsNow, sendNowRefusal, stackActs, takeBackRefusal } from './queue/stack-acts'; // UX wave U4a M3
import { attachTakeBackBox, carryForward, retryTakeBackLoad, TAKE_BACK_WORDS, takeBack, takingBack } from './queue/take-back'; // UX wave U4a M3
import { cancelInlineEdit, sendInlineEdit } from './resubmit-seam'; // W3 (B6)
import { routeOf, useListModels, useModelCatalogue, type Route } from './list-models';
import { heldModel, useModelRequests } from '../widgets/model'; // P2-F S chip (review)
import { locationPath, useSetupIntent, type SetupIntentHook } from './setup-intent';
import { useMachineMawsTools } from '../settings-tab/maws-tools-default'; // board ticket 421
import { awaitedMessage, isBusy, PLACEHOLDER_BOTH, PLACEHOLDER_ENTER, submitState } from './submit/submit-state';
import { SubmitControl } from './submit/SubmitControl';
import { useTerminalRecords } from '../lane-a/terminal-records';
import { ViewSwitch } from '../owner/view/Switch'; // UX wave U2b
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
const attentionStore = readable(useAttention); // perf-under-load M7: read while shown (`useWhileShown`)
const terminalStore = readable(useTerminalRecords);
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

// P5 O7 M4: a New chat tab back on this Mac with files dropped for another machine, which have no path here.
export const FILES_FOR_ANOTHER_MACHINE = (names: readonly string[]): string => `${names.join(', ')} can go only to another machine; remove ${names.length === 1 ? 'it' : 'them'}, or choose that machine again`;

// W3 (B7): how close two Escs must come to count as the terminal's Esc Esc.
export const ESC_ESC_MS = 800;
const NO_LASTING: ReadonlySet<string> = new Set(); // UX wave U4a M3: the keys never act on a submission's row

export interface ComposerProps {
  appSessionId: AppSessionId;
  paneIndex: 0 | 1;
  client?: MawsBridge; // tests
}

// The session's C3 status: the shell's store (fed by `session.status` events), read once on mount when the store has
// none yet (a composer mounted after the last event), never over an event that arrived meanwhile.
function useSessionStatus(appSessionId: AppSessionId, client: MawsBridge) {
  const status = useWhileShown(sessionsStore, (s) => s.engine.get(appSessionId) ?? null);
  useEffect(() => {
    if (useSessions.getState().engine.has(appSessionId)) return;
    let live = true;
    void client.invoke('session.status', { appSessionId }).then((result) => {
      if (live && result.ok && !useSessions.getState().engine.has(appSessionId)) useSessions.getState().applyStatus({ appSessionId, status: result.value }, machineOf(appSessionId));
    });
    return () => void (live = false);
  }, [appSessionId, client]);
  return status;
}

// Where the draft lives: C10's intent while the session is unstarted (C4's drafts table has no row for it), C4's drafts
// otherwise. The port is created once per editor and reads the current hook, so a session that starts while its tab is
// open moves to C4's drafts without a remount.
function useDraftPort(appSessionId: AppSessionId, hook: SetupIntentHook | null, client: MawsBridge): DraftPort {
  const current = useRef(hook);
  useLayoutEffect(() => void (current.current = hook));
  return useMemo(() => {
    const drafts = sessionDrafts(client, appSessionId);
    return {
      // While C10 holds an accepted first message its intent's draft may still be the sent text: nothing to restore.
      load: async () => (current.current ? (current.current.intent.message !== null ? null : current.current.intent.draft) : drafts.load()),
      took: (loaded) => drafts.took?.(current.current ? null : loaded), // RW6: started from the intent, the session's own store holds none yet
      whole: (doc: ComposerDoc) => current.current !== null && startOf(appSessionId) !== undefined && fitsFirstMessage(doc),
      clearsOnSend: () => current.current === null, // C10 holds an accepted first message; its intent's draft is left alone
      save: async (draft: Draft | null, replaces?: string | null) => {
        const intent = current.current;
        if (!intent) return drafts.save(draft, replaces);
        const start = startOf(appSessionId);
        if (holdsWords(start) && !start!.cut) return true; // RW9 F6: the start stored them, files and all, and nobody has changed them since
        const result = await intent.patch({ draft });
        if (!result.ok) console.warn('[composer] the unstarted session kept no draft', result.error);
        return result.ok;
      },
    };
  }, [appSessionId, client]);
}

// UX wave U6b-5a (M1, decision 5; sequence S4): a change of the permission mode with ⇧Tab is said once per press, as
// "Permission mode: <the chip's label>". A refusal says the mode in force at once. A taken change is said when the chip
// shows the mode the engine answered it with (`effective`, which is the fallback when the engine set another than the
// one asked; the mode asked where the binding names none), on the first render at or after the answer: a report of any
// other mode meanwhile is not this press's. A later press supersedes an earlier one only while that one is unanswered; an
// answered press still waiting for the chip is said when the chip shows its mode. A press while the chip takes no change
// asks nothing and says nothing. Only ⇧Tab writes here: the chip's menu says its own selection, and a change the engine
// makes by itself is no one's press.
function useModeAnnouncement(mode: ModeBinding): { said: { press: number; text: string } | null; cycle(): void } {
  const [said, setSaid] = useState<{ press: number; text: string } | null>(null);
  const [answered, setAnswered] = useState(0); // a render after each taken answer, so the chip is read then
  const presses = useRef(0);
  // the presses not yet said, in order: unanswered (`shows` null) or taken and waiting for the chip to show `shows`
  const waiting = useRef<{ press: number; shows: PermissionMode | null }[]>([]);
  const shown = useRef(mode.value);
  useLayoutEffect(() => void (shown.current = mode.value));
  useEffect(() => {
    const due = waiting.current.filter((press) => press.shows !== null && press.shows === mode.value);
    if (due.length === 0) return;
    waiting.current = waiting.current.filter((press) => !due.includes(press));
    setSaid({ press: due.at(-1)!.press, text: modeSentence(mode.value) });
  }, [mode.value, answered]);
  const cycle = () => {
    if (mode.disabled !== null) return;
    const asked = nextMode(mode.value, mode.autoUnavailable === null);
    presses.current += 1;
    const press = presses.current;
    waiting.current = [...waiting.current.filter((earlier) => earlier.shows !== null), { press, shows: null }]; // an unanswered press is superseded
    void mode.set(asked).then((result) => {
      if (!waiting.current.some((entry) => entry.press === press)) return; // superseded by a later press
      if (!result.ok) {
        waiting.current = waiting.current.filter((entry) => entry.press !== press);
        setSaid({ press, text: modeSentence(shown.current) });
        return;
      }
      const shows = result.effective ?? asked;
      waiting.current = waiting.current.map((entry) => (entry.press === press ? { press, shows } : entry));
      setAnswered((n) => n + 1);
    });
  };
  return { said, cycle };
}

const modeSentence = (mode: PermissionMode | null): string => `Permission mode: ${PERMISSION_MODE_LABELS[mode ?? 'auto']}`; // the chip's label

// The live chips' reads: C3's models and permission rules, each a control request to the engine, read once a chip that
// shows it has opened (never per mount), the route's model catalogue for the model chip's name (a host read, from the
// first render), and git's answer for the location chip's branch (W9, H2: a status, or that the folder is no repository).
function useLiveReads(
  appSessionId: AppSessionId,
  want: { models: boolean; rules: boolean },
  directory: string | null,
  git: GitWatch | null,
  route: Route | null,
  status: EngineSessionStatus | null,
  client: MawsBridge,
) {
  const ready = status?.process === 'ready';
  const models = useListModels(appSessionId, want.models);
  const modelNames = useModelCatalogue(machineOf(appSessionId), route, ready, directory);
  const effort = useEffectiveEffort(appSessionId, status, client); // W3: get_settings once per ready and per change
  const rules = useCommand('session.listPermissionRules', { appSessionId }, { enabled: want.rules, staleTime: 10_000 });
  const asked = useModelRequests((s) => heldModel(s, appSessionId, status)) ?? null; // P2-F S chip (review): the selector's request
  return {
    models,
    modelNames,
    asked,
    ...(effort !== undefined && { effort }),
    directories: rules.data ? workspaceDirectoriesOf(rules.data.state.workspaceDirectories) : null,
    git: gitAnswerOf(git),
    refresh: () => void rules.refetch(),
  };
}

export function Composer({ appSessionId, paneIndex, client = ipc }: ComposerProps) {
  const hook = useSetupIntent(appSessionId);
  const bar = useContext(ComposerBarContext); // UX wave U10b (O-43, §F.3): the float's bar, the box alone
  const record = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId) ?? null);
  const status = useSessionStatus(appSessionId, client);
  // Unstarted while C10 has an intent and C3 no status; the binding swaps when the status appears, without a remount.
  // C10: also while there is no record (C5's pane rule): a failed setup keeps its tab, and C3 the failed launch's
  // exited status for the id.
  const setup = status === null || record === null ? hook : null;
  const unstarted = setup !== null;
  // The running setup's phase, in words, shown in the composer's dock while it runs (W2: no status line carries it).
  const phase = setup?.phase ?? null;
  const queue = useSessionQueue(appSessionId, client);
  const starting = useComposerStore((s) => isStarting(s, appSessionId));
  const handle = useRef<EditorHandle>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<ComposerDoc>(emptyDoc);
  // R2: a plugin's suggested prompt (the engine's `ui_prompt_suggest`), the empty box's placeholder until taken, typed
  // over, or a turn starts
  const [suggestion, setSuggestion] = useState<string | null>(null);
  // W3 (B6): a rewound edit whose resend still waits (its bubble left with the rewound turn) shows its line in the dock
  const resubmit = useComposerStore((s) => resubmitRecordOf(s, appSessionId));
  const rewoundEdit = useComposerStore((s) => (inlineEditOf(s, appSessionId) !== null && resubmitRecordOf(s, appSessionId).state === 'rewound_awaiting_send' ? inlineEditOf(s, appSessionId) : null));

  // ---- what the frame binds to ------------------------------------------------------------------------------------
  const location = setup?.intent.location ?? null; // New chat: null until a project is chosen
  // UX wave U8c-2 (M4 decision 1): the agent's folder the record says, which follows the agent on every route; the
  // engine's status folder (a turn late, a session MAWS runs only) only while the window holds no record
  // 2026-12-22: a chat in no project has no folder yet either, so a mention of a file keeps its whole path
  // 2026-12-23: once the session's checkout is gone, the folder its next message runs in, where its files are found and
  // saved; the foot goes on naming the checkout that is gone, with nothing of this one's git
  // A remote terminal’s index record supplies its folder, never its lifecycle.
  const terminal = useWhileShown(terminalStore, (s) => s.sessions.get(appSessionId)?.record ?? null);
  const folder = record ?? terminal;
  const here = folder ? workingFolder(folder) : null;
  const known = useGone(setup ? null : record);
  const cwd = setup ? (location === null || setup.project?.ownFolder === true ? '' : locationPath(location)) : (known?.runsIn ?? here?.cwd ?? status?.cwd ?? '');
  const repo = useGitWatch(appSessionId, setup ? null : cwd || null, client);
  // The agent's folder may be one deleted inside a checkout that stands, which says nothing of the checkout: asked itself then
  const inside = !setup && here !== null && cwd === here.cwd && here.cwd !== here.path && isFolderMissing(repo?.error);
  const around = useGitWatch(appSessionId, inside ? here.path : null, client);
  const gone = useGone(setup ? null : record, inside ? around : cwd === here?.path ? repo : null);
  const [opened, setOpened] = useState({ models: false, rules: false });
  const ready = status?.process === 'ready';
  const reads = useLiveReads(appSessionId, { models: ready && opened.models, rules: ready && opened.rules }, setup ? null : cwd || null, repo, routeOf(status, record), status, client);
  // W3: an unstarted tab names what the engine will use, the user's own settings included (read only): the model and
  // effort from the settings of the machine it starts on, as the setup hook reads them (none known for another machine);
  // the mode seed this machine's, which a spawn on another machine sends as its mode (sessions/remote-spawn.ts)
  const userDefaults = useCommand('settings.userEngineDefaults', undefined, { enabled: unstarted, staleTime: 30_000 }).data ?? null;
  const launchDefaults = setup?.options.defaults ?? null;
  const startDefaults = setup ? { model: launchDefaults?.model ?? null, effortLevel: launchDefaults?.effortLevel ?? null, defaultMode: userDefaults?.defaultMode ?? null } : userDefaults;
  const availability = useAvailability(appSessionId); // P2-A: what the chips and the submit control may start
  // P5 O9 M4: a started session's chips and controls are its port's (lane B: today's live bindings over this frame); a
  // session no port drives is read-only, its chips refused with who holds it
  const controls = useSessionControls(appSessionId, { client, frame: { status, reads, availability } });
  // P5 O7 M4: a New chat tab whose machine menu chose another machine spawns there on Send (sessions/remote-spawn.ts)
  const setupProject = setup?.project?.projectId ?? null;
  const projectKey = useWhileShown(sessionsStore, (s) => (setupProject === null ? null : (s.projects.get(setupProject)?.org?.key ?? null)));
  const spawnTarget = useSpawnTarget(appSessionId, projectKey);
  // Board ticket 421 (D11, §H): the Tools submenu only where its choice is honoured: a new chat's intent, on a spine that
  // knows the choice (read once, for such an intent alone), starting on this machine and not spawned on another
  const toolsDefault = useMachineMawsTools(setup?.intent.kind === 'create' ? machineOf(appSessionId) : null, client);
  const tools = { honoured: toolsDefault != null, elsewhere: spawnTarget !== null };
  // Ticket 851, M3 (D8, D10): an unstarted New chat on this machine asks its spine to prestart the engine as the person
  // types; a pick of another machine withdraws it, the draft left as it is
  const spawnsElsewhere = spawnTarget !== null;
  const prestarts = setup !== null && setup.intent.kind === 'create' && !spawnsElsewhere;
  useEffect(() => {
    if (spawnsElsewhere) leftThisMachine(appSessionId, client);
  }, [spawnsElsewhere, appSessionId, client]);
  const portBindings: FrameBindings = setup ? intentBindings(setup, { starting }, startDefaults, tools) : controls ? controls.bindings() : endedBindings(heldWords(appSessionId));
  // Nobody here runs it, or its bridge has not said yet: what it last ran, as the Environment card names it
  const bridged = !setup && (controls?.turn() ?? null) !== null;
  const recorded = bridged ? null : (record?.model.resolved ?? record?.model.requested ?? null);
  const lastRun = useLastRun(appSessionId, { enabled: !setup && !ready && !(bridged && portBindings.model.name !== null), own: recorded });
  const ownBindings = reads.asked === null ? withLastRun(portBindings, lastRun, reads.modelNames ?? []) : portBindings;
  const bindings: FrameBindings = gone === null ? ownBindings : { ...ownBindings, location: { path: gone.path, branch: gone.branch, note: GONE.title(gone) } };
  // P5 O9 M5: a session another process runs and the port drives (lane A): its turn is that process's, and Send and Stop
  // go by the port's capabilities
  const elsewhere = setup ? null : (controls?.turn() ?? null);
  const driven = elsewhere && controls ? { running: elsewhere.running, send: controls.capability('send'), stop: controls.capability('interrupt') } : null;
  // W3 (C5): the engine refused auto and the host set the fallback (requested auto, a refusal, another effective mode)
  const permission = status?.permissionMode ?? null;
  const modeNote = setup ? setup.options.autoModeNote : permission && permission.requested === 'auto' && permission.effective !== 'auto' && permission.refusal !== null ? autoFallbackNotice(permission.effective) : null;
  const [dismissedNote, setDismissedNote] = useState<string | null>(null);

  // ---- the submit control's state ------------------------------------------------------------------------------
  const draft = useMemo(() => draftState(doc), [doc]); // board ticket 741: no fold of the wire text on an edit
  const messageHeld = setup !== null && setup.intent.message !== null;
  // board 525: another member's session that refused the member's words at their grade: closed, saying whom to ask
  const readerClosed = useReaderClosed(appSessionId);
  const { name: machineName, local } = useMachineMark(appSessionId);
  // P5 O7 M4: a lane B session on another machine takes its files as uploads to that machine (remote-uploads.ts), and so
  // does a New chat tab whose machine menu chose another machine (sessions/remote-spawn.ts), where Send spawns it
  const remoteB = useIsRemoteLaneB(appSessionId);
  const remoteA = useRemoteLaneA(appSessionId);
  const terminalMedia = !setup && remoteA ? controls?.capability('media') : undefined;
  const spawnAt = setup ? spawnTarget : null;
  const spawning = useSpawning(appSessionId);
  const start = useChatStart(appSessionId);
  const asksAfter = start?.stands === 'going'; // RW9 F6: also once the box is the person's again (its machine is away)
  // RW9 F2: nothing is sent into a folder there that isn't the one shown, or can't be told: the chat's middle says why
  const placed = usePlaceState(appSessionId);
  const awaitingPeer = useMachines((s) => spawnAt !== null && s.machines.get(spawnAt.machine)?.capabilities === undefined);
  const peerPhase = useLinkPhase(spawnAt?.machine ?? machineOf(appSessionId));
  const placeClosed = placed !== null && holdsSend(placed) ? placeWords(placed).words : awaitingPeer && spawnAt !== null ? BEFORE_CHAT.connecting(spawnAt.name, peerPhase) : null;
  const uploadsTo = setup ? (spawnAt?.name ?? null) : remoteA || remoteB ? machineName : null;
  // P2-A: a record with no ready process sends by acquiring it (C12's send-to-resume, for every eligible record): its
  // availability decides the control, and a terminal or job holding it is named
  const holder = record?.holder ?? null;
  const heldBy = holder !== null && (holder.kind === 'terminal' || holder.kind === 'background_job') ? holderWords(holder) : null;
  // P5 O7 M8: why `!` and `#` are greyed for a session on another machine (the mode's command not offered there)
  const bashCwd = status?.process === 'ready' ? status.cwd : cwd;
  const bashUnavailable = useRemoteUnavailable(appSessionId, 'session.bash') ?? (remoteB && !bashCwd ? 'The working folder isn’t known.' : null);
  const memoryUnavailable = useRemoteUnavailable(appSessionId, 'session.memoryAppend');
  const stopping = useStopping(appSessionId, driven ? driven.running : isBusy(status, queue.entries)); // the UX wave, U9 (S-01)
  const standing = useRemoteStanding(appSessionId);
  const linkOffline = offlineActs(standing); // the UX wave, U9 (the ticket on a pane kept through a link's loss): Send and Stop closed offline
  // RW6: a message that can wait for its machine; the wire text is made only while that is out of reach
  const waits = outOfReach(standing, driven !== null) && attachmentsOf(doc).length === 0 && (draft.empty || plainWaitedText(serializeDraft(doc, { sessionId: null, cwd: '' }).text));
  const decision = submitState({
    status,
    // C10: the setup phase; 2026-11-06: on another machine, its place there (none chosen yet: Send waits)
    intent: unstarted ? { starting: starting || asksAfter, messageHeld, phase: setup.phase ?? null, noProject: spawnAt !== null ? spawnAt.checkout === null : setup.intent.location === null } : null,
    queue,
    empty: draft.empty,
    mode: draft.mode,
    availability, // P2-A
    heldBy, // P2-A
    driven, // P5 O9 M5
    // board 525; RW9 F2; F6: the line above the box has the press that starts another all the same
    closed: readerClosed ?? (start?.stands === 'unknown' ? START_WORDS.unknown(start.name) : placeClosed),
    stopping, // the UX wave, U9 (S-01)
    offline: linkOffline, // the UX wave, U9 (the ticket on a pane kept through a link's loss)
    waits, // RW6
    remote: isRemoteLaneB(appSessionId), // P5 O16 M3b fix wave 2
    modeUnavailable: draft.mode === 'bash' ? bashUnavailable : draft.mode === 'memory' ? memoryUnavailable : null, // P5 O7 M8
    // P5 O7 M8 review: a remote send naming PDFs goes as `session.send`, after the running turn (editor/remote-uploads.ts)
    sendsDocuments: isRemoteLaneB(appSessionId) && attachmentsOf(doc).some((a) => a.kind === 'document'),
  });

  // ---- the docked swap: a card another child docks, and the notice above the frame (UX wave U1b, decision 14) ---------
  const cards = useDockedCards(appSessionId);
  const items = useWhileShown(attentionStore, (s) => selectPendingOf(s, appSessionId));
  const notice = useMemo(() => noticeOf(items), [items]);
  const card = cards[0] ?? null;
  const docked = card !== null;

  // ---- focus: the one app-level ⌘L and the docked frame's return go through this -----------------------------------------
  const rootRef = useRef<HTMLElement>(null);
  // R2: what the engine's prompt requests read, as of the latest render
  const promptState = useRef({ docked: false, readOnly: false, busy: false, disabled: false /* E9: the editor itself is read-only */ });
  useEffect(
    () =>
      registerFocusTarget(appSessionId, {
        focusEditor: () => handle.current?.focus(),
        focusFrame: () => {
          const frame = rootRef.current?.querySelector<HTMLElement>('[data-docked-frame]');
          if (frame) frame.focus();
          else handle.current?.focus();
        },
        addReference: (label, text) => {
          // The handed draft goes automatically as soon as its remote session accepts a send.
          if (firstSendPending(appSessionId)) return false;
          const element = rootRef.current;
          // Only a box in view that takes typing: an unstarted New chat's included (its first send carries the quote).
          if (!element?.isConnected || element.dataset.composer !== appSessionId || !available(element) || bar || promptState.current.docked || promptState.current.disabled) return false;
          const state = useComposerStore.getState();
          if (takingBack(appSessionId) || inlineEditOf(state, appSessionId) || state.prefills.has(appSessionId) || isStarting(state, appSessionId)) return false;
          return handle.current?.addReference(label, text) ?? false;
        },
        insertText: (text, options) => handle.current?.insertText(text, options),
        attachFiles: async (files, options) => (await handle.current?.attachFiles(files, options)) ?? false, // P3-G: Mark-up's Add to chat; registering drains the store's attachment queue
        openWidget: (name, args) => handle.current?.openWidget(name, args) ?? false, // C11: openComposerWidget
        draftShown: () => !promptState.current.docked && !bar, // UX wave U4a M5: the menu chords ask for nothing under a card; U10b (F5): nor in the bar
        empty: () => handle.current?.serialize().empty ?? true, // UX wave U1b (§F): a prompt's ⌘↩ yields to a draft
        // UX wave U6b-5a (decision 8): an attached block, where this composer's box stands (a card over it, its pane covered)
        attachPasted: (block, by, signal, atPress) => takeIntoBox(handle.current, block, by, { element: rootRef.current, covered: () => promptState.current.docked, held: () => takingBack(appSessionId) }, signal, atPress),
        // R2: the engine's prompt requests on a plugin's behalf (engine-surface/asks.ts)
        prompt: {
          read: () => handle.current?.promptBox() ?? { text: '', cursor: 0 },
          fill: (text, mode, dress) => {
            const { docked: covered, readOnly } = promptState.current;
            if (covered || readOnly || !handle.current) return false; // a card holds the box, or it takes no typing
            if (firstSendPending(appSessionId)) return false; // UX wave U6e: the box sends a handed document by itself
            const filled = handle.current.fill(text, mode, dress);
            if (filled) setSuggestion(null);
            return filled;
          },
          suggest: (text) => {
            const { busy } = promptState.current;
            if (busy || text.trim() === '' || !(handle.current?.serialize().empty ?? false)) return false; // the box holds text, or a turn runs
            if (firstSendPending(appSessionId)) return false; // UX wave U6e: as a fill
            setSuggestion(text);
            return true;
          },
        },
        // E9: dictation at the editor's caret (composer/dictation/). An unstarted session takes it (a first prompt is the
        // common case to dictate); a card over the box or a read-only editor does not, and the editor refuses itself
        // while a submission is in flight.
        dictation: {
          begin: (onEnded) => {
            const { docked: covered, disabled } = promptState.current;
            if (covered || disabled || !handle.current) return null;
            return handle.current.beginDictation(onEnded);
          },
        },
      }),
    [appSessionId, bar],
  );

  // ⇧Tab in the editor cycles the permission mode (C5's composer-scoped `composer.cycleMode`); UX wave U6b-5a: and the
  // change is said in the live region (`useModeAnnouncement`)
  const mode = bindings.mode;
  const modeNow = useRef('default');
  useLayoutEffect(() => void (modeNow.current = mode.value ?? 'default'));
  const announcement = useModeAnnouncement(mode);
  useKeyChord('composer.cycleMode', announcement.cycle, { within: boxRef });

  // ---- submissions ---------------------------------------------------------------------------------------------
  const drafts = useDraftPort(appSessionId, setup, client);
  const sessionId = status?.engineSessionId ?? record?.engineSessionId ?? null; // the conversation shown
  const startAnew = useRef(false); // P5 O7 M4: the next spawn is the person's "Start a new session"

  // UX wave U4a: `when` is ⌘Enter's keep-for-after, which a message to a started session carries (an unstarted one, `!`
  // and `#` do as Enter does)
  // RW11 H2: the person's press where another machine starts no chat in the mode they picked; as it is, where they have
  // picked a stricter one since
  const stricter = (refused: string) => {
    const to = stricterMode(refused, modeNow.current);
    const current = sameChatReader();
    if (to === null) handle.current?.submit();
    else void setup?.patch({ permissionMode: to }).then((result) => result.ok && current() && handle.current?.submit());
  };
  const onSubmit = async (s: Serialized, when?: 'after'): Promise<Submitted> => {
    const retry = () => handle.current?.submit(when);
    if (setup) {
      // read synchronously: a second Enter in the same tick, or before C10 answers, starts nothing
      const where = setup.intent.location; // New chat: Send waits for a project
      // P5 O7 M4: another machine chosen: one `session.spawn` there, the tab moving to its session once it answers. P5 O7
      // M9: read at submit, not from the render: the trust card's Send again runs as its choice lands, before a render.
      // 2026-11-06: there, Send waits for a place on that machine, whatever this Mac's intent holds
      let at = spawnTargetOf(appSessionId, projectKey);
      const fresh = startAnew.current; // the person's "Start a new session"
      startAnew.current = false;
      // Enter submits independently of the button. A cut gives the person the box back, not another start.
      const last = startOf(appSessionId)?.stands;
      if (last === 'going' || last === 'started' || (last === 'unknown' && !fresh)) return false;
      // A link down no longer names its peer's capabilities: that isn't evidence of a legacy peer.
      if (at !== null && useMachines.getState().machines.get(at.machine)?.capabilities === undefined) return false;
      if (holdsSend(placeStateOf(appSessionId))) return false; // RW9 F2: said by the button, and in the chat's middle
      if ((at === null ? where === null : at.checkout === null) || isStarting(useComposerStore.getState(), appSessionId) || setup.intent.message !== null || s.mode !== 'send' || s.empty) return false;
      setStarting(appSessionId, true);
      if (at !== null) {
        const current = sameChatReader();
        const tryAgain = (anew = false) => {
          if (!current()) return;
          startAnew.current = anew;
          retry();
        };
        try {
          const doc = handle.current?.doc() ?? emptyDoc();
          // a mention of this Mac's file names nothing there (a drop's own became its upload): said, the draft kept
          const local = fileMentionsOf(doc);
          if (local.length > 0) {
            warn(ON_THIS_MAC(local, at.name));
            return false;
          }
          if (attachmentsOf(doc).length === 0 && !precheck(s)) return false; // the text is the brief; attachments go up
          // RW9 F6: a machine that starts a chat in the folder that is open there; one from before that goes on below
          if (startsInFolders(at.machine) && !checksLegacyStart(appSessionId, at, fresh)) {
            await startChat({ from: appSessionId, target: at, doc, intent: setup.intent, mode: bindings.mode.value ?? 'default', own: userDefaults?.defaultMode ?? 'auto', keep: (draft) => setup.patch({ draft }) }, client);
            return false; // the words stay where they are until the chat has them
          }
          if (at.folder === undefined && at.checkout !== HOME_CHECKOUT && opensFolders(at.machine) && (fresh || !startIsOut(appSessionId, at))) {
            setSpawning(appSessionId, SPAWN_WORDS.starting(at.name));
            const opened = await openedForStart(appSessionId, at).finally(() => setSpawning(appSessionId, null));
            if (!current()) return false;
            if (typeof opened === 'string') {
              warn(opened);
              return false;
            }
            at = opened;
          }
          // RW9 F1: a new start in a folder opened there goes only while it is still that folder, asked last. One that is no
          // project of that machine is added as one first, the person told, and this Send comes again
          if (at.folder !== undefined && (fresh || !startIsOut(appSessionId, at))) {
            const again = () => tryAgain(fresh);
            const known = await isProjectThere(at, client);
            if (!current()) return false;
            const check = await checkToStart(appSessionId, at, client);
            if (!current() || check === 'changed') return false;
            if (!check.ok) {
              warn(check.words, check.retry ? again : undefined);
              return false;
            }
            if (!known && check.linked) {
              warn(BEFORE_CHAT.worktree(at.name));
              return false;
            }
            if (!known) {
              openDialog({ kind: 'remoteSetup', request: { kind: 'add', tab: appSessionId, target: at, then: again } });
              return false;
            }
          }
          const spawned = await spawnOnMachine({ from: appSessionId, target: at, s, doc, intent: setup.intent, mode: bindings.mode.value ?? 'default', own: userDefaults?.defaultMode ?? 'auto', fresh }, client);
          if (!current()) return false;
          if (spawned.started && spawned.note !== undefined) toast({ level: 'info', text: spawned.note, actions: [], dismissible: true });
          if (spawned.started) return true;
          // a start the machine took but hasn't confirmed: the try checks on it (the same op), it never starts another;
          // only the person's explicit choice, offered once a check still can't confirm it, starts anew
          if (spawned.startNew) {
            const id = toast({
              level: 'warning',
              text: spawned.words,
              actions: [
                { label: SPAWN_WORDS.checkAgain, run: () => (useNotices.getState().dismiss(id), tryAgain()) },
                { label: SPAWN_WORDS.startNew(at.name), run: () => (useNotices.getState().dismiss(id), tryAgain(true)) },
              ],
              dismissible: true,
            });
          } else if (spawned.trust) {
            // P5 O7 M9: the machine refused an untrusted checkout: its trust card, then this Send again, which reads the
            // tab's target as the card left it (the accepted trust)
            const target = at;
            warn(spawned.words, () => {
              if (current()) openDialog({ kind: 'remoteSetup', request: { kind: 'trust', tab: appSessionId, target, then: tryAgain } });
            }, undefined, SPAWN_WORDS.reviewTrust);
          } else if (spawned.ceiling !== undefined) {
            const { ceiling } = spawned;
            const to = stricterMode(ceiling, modeNow.current);
            warn(spawned.words, () => void (current() && stricter(ceiling)), undefined, to === null ? 'Retry' : SPAWN_WORDS.startIn(to));
          } else warn(spawned.words, spawned.again === null ? undefined : tryAgain, undefined, spawned.again === 'check' ? SPAWN_WORDS.checkAgain : 'Retry');
          return false;
        } finally {
          setStarting(appSessionId, holdsWords(startOf(appSessionId)));
        }
      }
      // P5 O7 M4: a file held for another machine has no path here: say so rather than start without it
      const elsewhere = attachmentsOf(handle.current?.doc() ?? emptyDoc()).filter((a) => a.kind === 'file');
      if (where === null || elsewhere.length > 0) {
        setStarting(appSessionId, false);
        if (where === null) return false; // this Mac: no project chosen (checked above, read again for the type)
        toast({ level: 'warning', text: FILES_FOR_ANOTHER_MACHINE(elsewhere.map((a) => a.name)), actions: [], dismissible: true });
        return false;
      }
      try {
        const start: Dispatch = async () => {
          const result = await setup.start({ content: s.content, display: s.display });
          return result.ok ? null : result.error;
        };
        return await submitSerialized(client, appSessionId, s, 'send', null, { dispatch: start, project: locationPath(where), retry });
      } finally {
        setStarting(appSessionId, false);
      }
    }
    // P2-0: the human seam owns steer-or-send, the acquisition (P2-A) and state refusals. The submit-state table above
    // still draws the button; `!` and `#` keep their existing mode gating and dispatch.
    if (s.mode === 'send') {
      if (controls === null || s.empty) return false;
      const doc = handle.current?.doc() ?? emptyDoc();
      // the UX wave, U9 (the ticket on a pane kept through a link's loss): Send is closed offline, but (RW6) for what can wait
      const standing = remoteStandingOf(appSessionId);
      const closed = offlineActs(standing);
      if (closed !== null && !(outOfReach(standing, driven !== null) && attachmentsOf(doc).length === 0 && plainWaitedText(s.text))) {
        warn(closed.send, undefined, startNoticeId(appSessionId));
        return false;
      }
      const draft = sentDraftOf(appSessionId);
      return submitMessage(client, { appSessionId, s, doc, cwd, controls, conversation: sessionId, draft, box: boxOf(client, appSessionId, doc, draft?.version ?? null), ...(when !== undefined && { when }) });
    }
    const modeUnavailable = remoteUnavailableOf(appSessionId, s.mode === 'bash' ? 'session.bash' : 'session.memoryAppend'); // P5 O7 M8: Enter, as the button
    const decided = submitState({ status, intent: null, queue, empty: s.empty, mode: s.mode, availability: availabilityIn(useSessions.getState(), appSessionId), heldBy, driven, modeUnavailable, closed: readerClosed });
    if (!decided.enabled) return false;
    // P2-A: `!` and `#` on a record with no ready process acquire it first; a card they meet docks without their text,
    // which stays in the draft (never sent to the model as a prompt by the card's continuation)
    if (!remoteB && useSessions.getState().engine.get(appSessionId)?.process !== 'ready' && record !== null && !(await acquireBeforeMode(client, appSessionId, retry))) return false;
    const target = memoryTargetOf(useComposerStore.getState(), appSessionId);
    if (remoteB) return submitRemoteMode(client, appSessionId, s, target, bashCwd);
    return submitSerialized(client, appSessionId, s, 'send', target, { retry });
  };

  // The plain stop (the Stop button): nothing runs after it (W1). The UX wave, U9 (S-01): followed, so a failed one says so
  // and one on its way past 300 ms (at once on another machine) reads "Stopping…"
  // RW8: pressed while a message is on its way and no turn open, it is for that message, as this frame shows it
  const stop = () => followStop(appSessionId, (checking) => controls?.interrupt({ cancelEngineQueued: false, holdEngineQueued: true }, checking, awaitedMessage(status, queue.entries)));
  // Lane A's Esc: the bridge holds no MAWS queue, so it just interrupts
  const interrupt = () => followStop(appSessionId, (checking) => controls?.interrupt({ cancelEngineQueued: false }, checking));
  // P5 O16 M3b fix wave 1: the re-attaching session's Stop ends the session (its ladder), as the slow notice says
  const end = () =>
    void client.invoke('session.stop', { appSessionId, reason: 'stop' }).then((result) => {
      if (!result.ok) toast({ level: 'warning', text: result.error.message, actions: [], dismissible: true });
    });
  const onPrimary = () => {
    if (decision.primary === 'stop') return stop();
    if (decision.primary === 'end') return end();
    if (decision.primary === 'resume')
      return void controls?.queue()?.setPaused({ paused: false }).then((result) => {
        if (!result.ok) toast({ level: 'warning', text: result.error.message, actions: [], dismissible: true }); // as the queued list does
      });
    handle.current?.submit();
  };

  // UX wave U4a (l3-input-01; decision 14): Esc while a turn runs is Send now on the stack's first row that can be sent
  // (an uncertain entry waits for the human's own decision), which stops nothing, and the square's stop, holding what
  // waits, when no row can be. A Send now refused here (a session on another machine, an engine host of another build)
  // says its sentence in the stack and stops nothing; ⌘. and the square still stop. Not busy, Esc is not the composer's
  // (W3: but two of them on an empty editor open the rewind picker, below).
  const escapeTurn = (): boolean => {
    // P5 O9 M5: the bridge holds no MAWS queue, so Esc on a running lane A turn just interrupts
    if (driven) {
      if (!driven.running) return false;
      interrupt();
      return true;
    }
    const current = useSessions.getState().engine.get(appSessionId) ?? null;
    if (current?.process !== 'ready' || !isBusy(current, queue.entries)) return false;
    const rows = stackRows(queue, NO_LASTING, readOf(appSessionId));
    const first = firstToSend(rows);
    if (first === null) {
      stop();
      return true;
    }
    const refused = sendNowRefusal(refusalsNow(appSessionId), first);
    if (refused !== null) showStackNotice(appSessionId, refused);
    else void stackActs(appSessionId, controls).sendNow(first, rows.filter((row) => row.kind === 'next').map((row) => row.key));
    return true;
  };

  // UX wave U4a (l3-input-04): ↑ in an empty box takes back the newest waiting message (an answer is skipped); with none,
  // history walks. A take-back refused here says its sentence and takes nothing back; one in hand takes the key.
  const takeBackDeps = useMemo(() => ({ client, controls: () => controls?.queue() ?? null }), [client, controls]);
  const takeBackRow = (row: TakenRow) => {
    if (takingBack(appSessionId)) return;
    if (!(handle.current?.serialize().empty ?? false)) return showStackNotice(appSessionId, STACK_WORDS.boxHoldsDraft, row.key);
    const refused = takeBackRefusal(refusalsNow(appSessionId), row);
    if (refused !== null) return showStackNotice(appSessionId, refused, row.key);
    void takeBack(appSessionId, row, takeBackDeps);
  };
  const onTakeBack = (): boolean => {
    if (unstarted || driven) return false;
    if (takingBack(appSessionId)) return true;
    const newest = newestToTake(stackRows(queue, NO_LASTING, readOf(appSessionId)));
    if (newest === null) return false;
    takeBackRow(newest);
    return true;
  };

  // W3 (B7, charter §5.4 as amended 2026-10-01): with no turn running, Esc twice within a moment on an empty editor of
  // a started session opens the rewind picker (`/rewind`), the terminal's Esc Esc; a turn running keeps W1's Esc.
  const lastEscape = useRef(0);
  const onEscape = (): boolean => {
    if (escapeTurn()) return true;
    const empty = handle.current?.serialize().empty ?? false;
    if (unstarted || !empty) {
      lastEscape.current = 0;
      return false;
    }
    const now = Date.now();
    if (now - lastEscape.current > ESC_ESC_MS) {
      lastEscape.current = now;
      return false;
    }
    lastEscape.current = 0;
    return handle.current?.openWidget('rewind') ?? false;
  };

  // UX wave U4a (decision 13): the session's box is held read-only while a take-back of it is in hand
  const [holding, setHolding] = useState(false);
  useEffect(
    () =>
      attachTakeBackBox(appSessionId, {
        load: (doc) => (promptState.current.docked ? false : (handle.current?.load(doc) ?? false)), // a card holds the box
        replace: (doc) => handle.current?.replaceDoc(doc),
        hold: setHolding,
        settleLater: (replaces, taken) => handle.current?.settleWith(replaces, taken),
        settled: () => handle.current?.clearSettle(),
      }),
    [appSessionId],
  );
  // The editor is read-only while C10 holds the first send (starting, or its message retained behind a card).
  const editorDisabled = readerClosed ?? (setup && (starting || messageHeld) ? decision.reason : null) ?? (holding ? TAKE_BACK_WORDS.taking : null); // board 525: or the member's grade there
  // R2: the prompt requests' view of the composer, and a suggestion gone once a turn runs or the box holds text
  const working = driven ? driven.running : isBusy(status, queue.entries); // P5 O9 M5: a driven session's turn is its holder's
  useLayoutEffect(() => {
    promptState.current = { docked, readOnly: editorDisabled !== null || setup !== null, busy: working, disabled: editorDisabled !== null };
  });
  // E9: a card taking the box's place mid-dictation keeps the words heard so far and ends the capture
  useEffect(() => {
    if (docked) handle.current?.settleDictation();
  }, [docked]);
  // UX wave U4a (decision 13, step 4): a take-back's load the box refused is tried again at its next change of state
  useEffect(() => retryTakeBackLoad(appSessionId), [appSessionId, docked, editorDisabled, draft.empty]);
  if (suggestion !== null && (working || !draft.empty)) setSuggestion(null); // typed over, or a turn started: gone
  // UX wave U4a (Interfaces I): while a turn runs the empty box names the keys: both where ⌘Enter queues, Enter alone on
  // a terminal session, which keeps no queue
  const placeholder = decision.queues ? PLACEHOLDER_BOTH : driven?.running ? PLACEHOLDER_ENTER : null;
  useEffect(() => handle.current?.refreshPlaceholder(), [suggestion, placeholder]);
  // P5 O7 M4: a session the machine menu spawned with attachments sends the document it was handed (its draft) once,
  // when it can take a message: its files go up, then one message names their paths (sessions/remote-spawn.ts)
  const takesMessages = !setup && controls !== null && controls.capability('send').available;
  useEffect(() => {
    // UX wave U6e (board ticket 675): taken only as it goes, so a plugin's fill or suggestion is refused until then
    if (takesMessages) sendFirstOnce(appSessionId, () => handle.current);
  }, [takesMessages, appSessionId]);

  return (
    <section ref={rootRef} aria-label="Composer" data-composer={appSessionId} data-pane-index={paneIndex} className="flex min-w-0 flex-col gap-2">
      {/* UX wave U6b-5a (M1, Interfaces §F): mounted for the composer's whole life, so a sentence written to it is read; a
          sentence is a node of its own, so the same sentence written again is read again */}
      <VisuallyHidden.Root data-mode-announcement="" aria-live="polite">
        {announcement.said && <span key={announcement.said.press}>{announcement.said.text}</span>}
      </VisuallyHidden.Root>
      {/* W2: the setup's phase in the dock above the frame, only while it runs (Claude Desktop's dock notices) */}
      {phase !== null && (
        <p role="status" aria-label="Setup" className="m-0 text-ui-sm text-fg-muted">
          {phase}
        </p>
      )}
      {/* P5 O7 M4: a New chat tab's session starting on another machine (the sheet and Touch ID come first) */}
      {spawning !== null && (
        <p role="status" aria-label="Starting" className="m-0 text-ui-sm text-fg-muted">
          {spawning}
        </p>
      )}
      {unstarted ? <StartLine appSessionId={appSessionId} retry={() => handle.current?.submit()} anew={() => ((startAnew.current = true), handle.current?.submit())} mode={bindings.mode.value ?? 'default'} stricter={stricter} /> : <UnsentLine appSessionId={appSessionId} />}
      {/* board 525: why the member's words don't go to another member's session, and whom to ask */}
      {readerClosed !== null && (
        <p role="status" aria-label="Your access" className="m-0 text-ui-sm text-fg-muted">
          {readerClosed}
        </p>
      )}
      {/* W3 (C5): Claude Desktop's notice when the engine refused auto and MAWS set the fallback, or an unstarted tab's
          note on its model and mode (C10's autoModeNote) */}
      {modeNote !== null && modeNote !== dismissedNote && (
        <p role="note" aria-label="Permission mode notice" className="m-0 flex items-start gap-2 text-ui-sm text-fg-muted">
          <span className="min-w-0 flex-1">{modeNote}</span>
          <button type="button" aria-label="Dismiss" className="-my-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2" onClick={() => setDismissedNote(modeNote)}>
            <CloseIcon className="size-4" />
          </button>
        </p>
      )}
      {!unstarted && <QueueList appSessionId={appSessionId} queue={queue} busy={isBusy(status, queue.entries)} client={client} onTakeBack={takeBackRow} />}
      {/* RW6: the messages that are not in the conversation yet, or did not go, each with its words */}
      {!unstarted && <IntentLines appSessionId={appSessionId} client={client} />}
      {/* P5 O9 M7: the images and PDFs lane A handed to the bridge, each with its state */}
      {!unstarted && <PendingUploads appSessionId={appSessionId} />}
      {rewoundEdit && <ResubmitLine resubmit={resubmit} onSend={() => void sendInlineEdit(client, appSessionId)} onLeave={() => cancelInlineEdit(appSessionId)} />}
      {notice && <RequestCard key={notice.id} item={notice} request={null} placement="docked" paneIndex={paneIndex} />}
      {/* R2: a plugin's band above the frame, only while a plugin draws one */}
      {!unstarted && <PluginBand appSessionId={appSessionId} working={working} />}
      {/* UX wave U2b: the to-human view's switch, after the band, only while MAWS draws the view in force */}
      {!unstarted && <ViewSwitch appSessionId={appSessionId} />}
      {/* E9: the dictation notice is the toolbar's; while a card hides the toolbar, or in the bar, it shows here */}
      {(docked || bar) && <DictationNotice appSessionId={appSessionId} client={client} />}
      {/* where the next message runs, said before it is sent: only for a session no process holds, which a message starts */}
      {gone !== null && record?.holder.kind === 'none' && !record.archived && (
        <div role="note" aria-label="Where it runs" className="m-0 flex items-center gap-2 text-ui-sm text-fg-muted">
          <span className="min-w-0 flex-1 wrap-anywhere">{`${GONE.title(gone)}. ${GONE.runs(gone)}`}</span>
          {gone.offer?.here === false && <OfferButton appSessionId={appSessionId} gone={gone} />}
        </div>
      )}
      <Frame
        appSessionId={appSessionId}
        bar={bar}
        unstarted={unstarted}
        machine={local ? 'This Mac' : machineName}
        docked={
          card ? <div key={`card:${card.id}`}>{card.render()}</div> : null
        }
        // C10 seam: only a chip opened on the live frame asks for the engine's lists (the intent's frame shows none of them),
        // so the launch never reads what an unstarted chip opened, racing C10's first message
        onOpen={(what) => !unstarted && setOpened((o) => (o[what] ? o : { ...o, [what]: true }))}
        bindings={terminalMedia === undefined ? bindings : { ...bindings, terminalMedia }}
        cwd={cwd}
        dirty={gone === null && (repo?.status?.dirty ?? false)}
        ring={unstarted ? null : <ContextRing appSessionId={appSessionId} />}
        running={unstarted ? null : <><PluginStatusLine appSessionId={appSessionId} /><RunningMarkers appSessionId={appSessionId} /></>}
        attachments={attachmentsOf(doc)}
        editorHandle={handle}
        editor={
          // UX wave U4a (decision 15): the next key in the box clears the stack's notice line (before the key's own act)
          <div ref={boxRef} onKeyDownCapture={() => clearStackNotice(appSessionId)}>
            <Editor
              appSessionId={appSessionId}
              cwd={cwd}
              bashCwd={bashCwd}
              additionalDirectories={bindings.directories.value}
              sessionId={sessionId}
              disabled={editorDisabled}
              drafts={drafts}
              handle={handle}
              client={client}
              onDocChange={setDoc}
              onEdit={prestarts ? (edited) => notePrestartEdit(appSessionId, { empty: isEmptyDoc(edited) }, client) : setup === null ? () => noteReleasedEdit(appSessionId, client) : undefined /* board 951: a released session's first keystroke acquires it */}
              onEscape={onEscape}
              onTakeBack={onTakeBack}
              onStage={(stage) => void carryForward(appSessionId, stage, takeBackDeps)}
              onSubmit={onSubmit}
              suggestion={suggestion}
              onSuggestionTaken={() => setSuggestion(null)}
              placeholder={placeholder}
              uploadsTo={uploadsTo}
              terminalMedia={terminalMedia}
              searchesFiles={spawnAt === null}
              marksPress={!unstarted && !local /* what becomes of it is a round trip away */}
              tellsMods
            />
          </div>
        }
        submit={<SubmitControl decision={decision} onPrimary={onPrimary} />}
      />
      {/* R2: a plugin's hint under the frame, only while a plugin draws one; none in the bar (U10b, H11) or under a card that asks */}
      {!unstarted && !bar && !docked && <PluginHint appSessionId={appSessionId} isDraft={!draft.empty} isWorking={working} />}
    </section>
  );
}
