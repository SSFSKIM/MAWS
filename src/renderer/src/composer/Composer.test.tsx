import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { JSONContent } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { accessibleDescription } from '../test-support/accessible-text';
import userEvent from '@testing-library/user-event';
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { QueueEntry } from '@shared/engine/session-state-store';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { AutoModeRefusalCode, PermissionMode } from '@shared/graph/enums'; // UX wave U6b-5a
import type { OrgKey } from '@shared/machine/org-key'; // P5 O7 M4
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set';
import { machineSettingsDefaults } from '@shared/settings/defaults';
import type { MachineState } from '@shared/ipc/schema/machines'; // the UX wave, U9 (M3)
import { REGISTRY } from '@shared/ipc/registry';
import { addressingOf, bareOf } from '@shared/machine/address';
import type { TabSet } from '@shared/ipc/schema/layout'; // E9
import { digest, humanTurn, record, status } from '../../../../test/support/builders'; // C12: digest
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address'; // P5 O7 M2
import { project, remoteRow } from '../../../../test/support/builders'; // P5 O7 M2; M4: project
import { PLACEHOLDER_ENTER, TERMINAL_KEEPS_NO_QUEUE } from './submit/submit-state'; // UX wave U4a: the placeholder and the terminal's refusal
import { useMachines } from '../stores/machines'; // P5 O7 M2
import type { Intent } from '@shared/ipc/schema/intent';
import { applyRemoteSession, resetRemoteLaneBStore, useRemoteLaneB } from '../lane-b/remote-session'; // P5 O7 M2
import { ALL_OPEN, remoteSessionState } from '../lane-b/test-support/remote-session'; // P5 O7 M2
import { connectIntents } from '../intents/connect'; // RW6
import { ipc } from '../ipc/client'; // RW6
import { forgetSubmissions, giveBackWords, takeOutReturned } from './editor/controller';
import { resetRemoteDrafts } from './editor/drafts'; // P5 O7 M2
import { resetRemoteUploads } from './editor/remote-uploads'; // P5 O7 M4
import { rememberRemoteDraft } from './editor/drafts'; // P5 O7 M4
import { readerRowsOf, resetReaderRows } from '../lane-b/reader-rows'; // P5 O8 M6a
import { READER } from '../sessions/share/copy'; // board 525
import { resetReader } from '../sessions/share/reader'; // board 525
import { folderStandingOf, forgetFolders, placeOf, sayFolder } from '../ipc/place';
import { openChosenFolder } from '../sessions/chosen-folder'; // RW9
import { BEFORE_CHAT, folderNotice } from '../sessions/folder-words';
import type { ChatStart } from '@shared/ipc/schema/intent'; // RW9 F6
import { FOLDERS_CAPABILITY, FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { setChatReader } from '../sessions/chat-member';
import { connectStarts, resetStarts } from '../sessions/start-chat';
import { applyStart } from '../stores/starts';
import { unconfirmed } from '../sessions/spawn-target';
import { firstSendPending, queueFirstSend, resetRemoteSpawn, SPAWN_WORDS, takeFirstSend, useRemoteSpawn } from '../sessions/remote-spawn'; // P5 O7 M4
import { resetPrestarts } from '../sessions/prestart'; // ticket 851, M3
import { resetTypingResume } from '../sessions/typing-resume'; // board 951
import { DRAFT_CLAIM, HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { useDialogs } from '../sessions/dialogs'; // P5 O7 M9
import { connectKeys } from '../keymap/dispatcher';
import { bindingsOf, useKeyChord } from '../keymap/useKeyChord';
import { insertComposerText, isStarting, prefillComposer, queueComposerAttachment, requestChipWidget, resetComposerStore, useComposerStore } from '../stores/composer';
import type { Draft } from '@shared/ipc/schema/session'; // P3-G
import { useHosts } from '../stores/hosts'; // UX wave U4a M3
import { hostStatus } from '../test-support/host-status'; // UX wave U4a M3
import { STACK_WORDS } from './queue/stack'; // UX wave U4a M3
import { resetTakeBack } from './queue/take-back'; // UX wave U4a M3
import { addMarkupToChat, MARKUP_COPY, resetMarkup, startMarkup, useMarkup } from '../markup/session'; // P3-G
import { registerMarkupSurface, resetMarkupSurfaces } from '../markup/surface'; // P3-G
import { MarkupLayer } from '../markup/MarkupLayer'; // P3-G
import { mainShowing } from '../test-support/panel'; // P3-G
import { useLayout } from '../stores/layout';
import { useNotices } from '../stores/notices';
import { resetQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript'; // UX wave U2b
import { builder } from '../transcript/model/test-events'; // UX wave U2b
import { resetShellStores } from '../test-support/shell-stores';
import { resetCatalogStore } from '../stores/catalog';
import { Composer, FILES_FOR_ANOTHER_MACHINE } from './Composer';
import { ComposerAppKeys } from './ComposerAppKeys';
import { ComposerBarContext } from './frame/bar'; // UX wave U10b (M7)
import { resetStops } from '../lane-b/stop-act'; // the UX wave, U9 (S-01)
import { applyRemoteTerminal, resetTerminalRecords } from '../lane-a/terminal-records';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a'; // the UX wave, U9 (S-01): a terminal session's Stop; UX wave U4a
import { resetUploadFollows } from '../lane-a/uploads';
import { resetLaneAWatches } from '../lane-a/watches';
import { laneAState } from '../lane-a/test-support/lane-a-state'; // the UX wave, U9; UX wave U4a
import { DockedCardFrame } from './docked/DockedCardFrame';
import { dockCard, resetDockedCards } from './docked/registry';
import { docOf, mentionNode, pastedNode, paragraph, textNode, type ComposerDoc } from './editor/doc';
import { attachPasted, type AttachOutcome } from './attach-pasted'; // UX wave U6b-5a
import { attachedIn } from '../test-support/attach'; // UX wave U6b-5a
import { ON_THIS_MAC, STALE_UPLOADS } from './editor/remote-uploads'; // P5 O7 M4 (fix wave 1); M8: STALE_UPLOADS
import { UPLOAD_KEPT_MS } from '@shared/ipc/schema/files'; // P5 O7 M8
import { REMOTE_UPLOAD_REFUSED_WORDS } from '@shared/ipc/schema/remote'; // P5 O7 M8
import { resetEffectiveEfforts } from './effective-effort'; // W3
import { registerSlashWidget } from './mentions/widgets'; // W3
import { closeWidgetDialog, useWidgetDialog } from './WidgetDialog'; // W3
import { registerSetupIntentHook, type HookResult, type SetupIntentHook, type SetupIntentPatch } from './setup-intent';
import { currentSet } from '../stores/layout-model';
import { preloadOf } from '../test-support/preload-of';
import { useSetup } from '../sessions/store'; // P2-A
import { trustState } from '../test-support/setup-intents'; // P2-A
import { DictationKeys } from './dictation/DictationKeys'; // E9
import { modelSelector } from '../widgets/ModelSelector'; // P2-F S chip (review)
import { resetModelRequests } from '../widgets/model'; // P2-F S chip (review)
import { resetDictationStore, useDictationStore } from './dictation/store'; // E9
import { showing } from '../test-support/spaces';

// Board ticket 741: the characters the one-writer rule's fold (shared/engine/grant.ts `neutraliseGrant`) goes over, the
// function itself passed through unchanged
const fold = vi.hoisted(() => ({ characters: 0 }));
vi.mock('@shared/engine/grant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/engine/grant')>();
  return { ...actual, neutraliseGrant: (text: string, work?: { steps: number }) => ((fold.characters += text.length), actual.neutraliseGrant(text, work)) };
});

// RW6: when a message's line takes its words from the box: not at all, unless a case is about that step, so how long a run
// takes to answer never decides where a case finds the words
const lineStep = vi.hoisted(() => ({ after: 60_000 }));
vi.mock('@shared/intent/words', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/intent/words')>();
  return { ...actual, get LINE_AFTER_MS() { return lineStep.after; } };
});

// P5 O6 M2: `A` and `B` are the page's ids (addresses); `fake`, installed as `window.maws`, stands for main, so what it is
// asked, answers and emits holds the bare `A_ID` and `B_ID`. The builders make main's values; the page's are lifted.
const A_ID = 'app-a' as AppSessionId;
const B_ID = 'app-b' as AppSessionId;
const A = at(A_ID);
const B = at(B_ID);
const addressing = addressingOf(REGISTRY);
const pageRecord = (id: AppSessionId, over?: Partial<SessionRecord>) => addressing.output('session.get').lift(record(bareOf(id), over), TEST_MACHINE)!;
const pageStatus = (id: AppSessionId, compact?: Parameters<typeof status>[1]) => addressing.output('engine.sessions').lift([status(bareOf(id), compact)], TEST_MACHINE)[0]!;
let fake: FakeClient;
let disconnect: () => void;
let offIntents = () => {}; // RW6: main's records followed, where a case has a message's line
let queryClient: QueryClient;

const rules = { state: { rules: [], workspaceDirectories: ['/work/app-a/extra'], originalCwd: '/work/app-a', managedOnly: false } };
beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  resetEffectiveEfforts(); // W3
  resetQueueStore();
  resetCatalogStore();
  resetDockedCards();
  useNotices.setState({ notices: [] });
  useHosts.setState({ supervisor: hostStatus() }); // UX wave U4a M3: an engine host of this build serves (decision 30)
  fake = fakeClient({
    'session.queue.list': { entries: [], paused: false, pauseReason: null },
    'session.history.list': { entries: [] },
    'session.drafts.get': null,
    'session.drafts.set': undefined,
    'session.history.append': undefined,
    'session.send': { messageUuid: null, disposition: 'sent', queueId: 'q-1' },
    'session.steer': { messageUuid: '11111111-1111-4111-8111-111111111111' },
    'session.interrupt': { stillQueued: [], cancelled: [] },
    'session.listModels': {
      models: [
        { value: 'default', resolvedModel: 'claude-sonnet', displayName: 'Default (recommended)', description: '' },
        { value: 'sonnet', resolvedModel: 'claude-sonnet', displayName: 'Sonnet', description: 'fast', supportedEffortLevels: ['low', 'high'] },
        { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku', description: '' },
      ],
    },
    'session.listPermissionRules': rules,
    // C10's catalogue per route (`engine.models`): an entry names a resolved id through `resolvedModel`, as initialize's do
    // (UX wave U4a, decision 19: the chip names the row's display name, so the two routes' rows differ by it); Haiku's row says what `haiku` runs, so
    // the chip can tell a request for it from the model reported (exact ids, the review of S-chip)
    'engine.models': (input: { gateway?: string }) => ({
      models: [
        { value: input.gateway === 'direct' ? 'sonnet' : 'claude/sonnet-relay', resolvedModel: 'claude-sonnet', displayName: input.gateway === 'direct' ? 'Sonnet' : 'Sonnet relay' },
        { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku' },
      ],
      source: 'cached',
      at: '2026-09-29T09:00:00.000Z',
    }),
    'session.addDirectory': { saved: true },
    'session.answer': { outcome: 'delivered' },
    'layout.pickFiles': { files: [{ path: '/work/picked', name: 'picked', bytes: 0, mediaType: 'inode/directory', data: null }] },
    'session.setPermissionMode': { effective: 'default', refusal: 'auto_mode_model', error: 'model does not support auto' },
  });
  window.maws = preloadOf(fake);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect = connectKeys();
  offIntents = connectIntents(ipc);
});
afterEach(() => {
  disconnect();
  cleanup();
  offIntents();
  lineStep.after = 60_000;
  resetTakeBack(); // a take-back left in hand holds the next test's box
  registerSetupIntentHook(() => null);
  delete (window as { maws?: PreloadBridge }).maws;
  vi.useRealTimers();
});

function live(appSessionId: AppSessionId, over: { status?: Partial<EngineSessionStatus>; record?: Partial<SessionRecord> } = {}) {
  const s = useSessions.getState();
  useSessions.setState({
    records: new Map(s.records).set(appSessionId, pageRecord(appSessionId, over.record)),
    engine: new Map(s.engine).set(appSessionId, { ...pageStatus(appSessionId), ...over.status }),
    recordsVersion: s.recordsVersion + 1,
  });
}
// RW6: what a Stop pressed on `appSessionId` as it stands is bound to
const shown = (appSessionId: AppSessionId) => {
  const { launchId, turn } = useSessions.getState().engine.get(appSessionId)!;
  return { launchId, turnId: turn!.id };
};
const busy = (appSessionId: AppSessionId) => live(appSessionId, { status: pageStatus(appSessionId, { engineState: 'running', turn: humanTurn }) });

function Pane({ index, children }: { index: 0 | 1; children: ReactNode }) {
  return (
    <section data-pane={index} aria-label={`pane ${index}`} onFocusCapture={() => useLayout.getState().focusPane(index)}>
      {children}
    </section>
  );
}

function mount(panes: { index: 0 | 1; id: AppSessionId }[], extra: ReactNode = null) {
  return render(
    <QueryClientProvider client={queryClient}>
      {panes.map(({ index, id }) => (
        <Pane key={index} index={index}>
          <Composer appSessionId={id} paneIndex={index} />
        </Pane>
      ))}
      {extra}
    </QueryClientProvider>,
  );
}

type TiptapElement = HTMLElement & { editor: { commands: { insertContent(text: string): boolean; setTextSelection(at: number): boolean; blur(): boolean; clearContent(): boolean; setContent(content: unknown): boolean }; getJSON(): JSONContent; getText(): string; isFocused: boolean; isEditable: boolean } };
const composerOf = (index: 0 | 1) => screen.getByRole('region', { name: `pane ${index}` });
const editorOf = (index: 0 | 1 = 0) => within(composerOf(index)).getByRole('textbox', { name: 'Message', hidden: true }) as TiptapElement;
const type = (text: string, index: 0 | 1 = 0) => act(() => void editorOf(index).editor.commands.insertContent(text));
const key = (target: HTMLElement, init: KeyboardEventInit) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
const primary = (index: 0 | 1 = 0) => composerOf(index).querySelector<HTMLButtonElement>('[data-submit-state]')!;
// The submit control greyed: disabled, or, with a reason, drawn aria-disabled and keeping Tab (ticket 815)
const greyed = (control: HTMLButtonElement): boolean => control.disabled || control.getAttribute('aria-disabled') === 'true';
// RW6: the lines of the messages that are not in the conversation yet, or did not go
const lineOf = (index: 0 | 1 = 0) => within(composerOf(index)).queryByRole('region', { name: 'Messages being sent' });
const lineButton = (name: string, index: 0 | 1 = 0) => within(lineOf(index)!).getByRole('button', { name });
const invoked = (name: Parameters<FakeClient['invoked']>[0]) => fake.invoked(name);
// Board ticket 421: the machine's spine's answer, with its default set when it knows the choice
const machineAnswer = (mawsTools?: typeof FULL_MAWS_TOOL_SET) => ({ settings: machineSettingsDefaults(), version: 1, ...(mawsTools && { mawsTools }) });
const plusOf = (index: 0 | 1 = 0) => within(composerOf(index)).getByRole('button', { name: 'Add files, photos or commands' });
// W10 (C9): the "+" menu's Add directory…, its disabled reason (null when enabled), the menu closed again
async function addDirectoryState(user = userEvent.setup()): Promise<string | null> {
  await user.click(plusOf());
  const item = await screen.findByRole('menuitem', { name: /^Add directory…/ });
  const reason = item.getAttribute('aria-disabled') === 'true' ? item.textContent!.replace('Add directory…', '') : null;
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return reason;
}

describe("composer DOM under C5's dispatcher", () => {
  it('is one Send: idle it sends, during a turn Enter and the button steer with priority next; no menu, no ⌥ relabel, no Stop beside it (W10)', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await type('hello');
    expect(primary().textContent).toBe('Send');
    expect(accessibleDescription(primary())).toBe('Send · Enter');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'hello' }]));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));

    busy(A);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await type('fold this in');
    act(() => editorOf().focus());
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(accessibleDescription(primary())).toBe('Sends at the next step · Enter · ⌘Enter queues for later'); // UX wave U4a
    expect(primary().dataset.glyph).toBe('queue'); // UX wave U4a: the queue mark
    expect(primary().getAttribute('aria-description')).toBe('Sends at the next step');
    // ⌥ held changes nothing, and nothing sits beside the button
    await act(async () => void editorOf().dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true })));
    expect(primary().textContent).toBe('Send');
    await act(async () => void editorOf().dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false, bubbles: true })));
    expect(within(composerOf(0)).queryByRole('button', { name: 'More ways to send' })).toBeNull();
    expect(within(composerOf(0)).queryByRole('button', { name: 'Stop' })).toBeNull();
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.steer')).toEqual([{ appSessionId: A_ID, content: 'fold this in', priority: 'next' }]));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));

    await type('and this');
    await userEvent.setup().click(primary());
    await waitFor(() => expect(invoked('session.steer')).toHaveLength(2));
    expect(invoked('session.steer')[1]).toEqual({ appSessionId: A_ID, content: 'and this', priority: 'next' });
    expect(invoked('session.send')).toHaveLength(1);
    expect(invoked('session.history.append').map((i) => (i as { display: string }).display)).toEqual(['hello', 'fold this in', 'and this']);
  });

  // UX wave U4a (decision 14; l3-input-01): Esc while a turn runs is Send now on the stack's first row, and the square's
  // stop when nothing waits; idle it is not the composer's
  it('Esc while a turn runs sends the first waiting message now, or stops holding what waits; it leaves Esc alone when idle', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    expect(invoked('session.interrupt')).toEqual([]); // idle: not the composer's
    act(() => busy(A)); // drawn: a Stop is bound to the turn on screen (RW6)
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(A) }])); // nothing waits: the square's stop
    const uncertain: QueueEntry = { queueId: 'q-0', appSessionId: A_ID, content: 'maybe sent', createdAt: '2026-09-29T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: true, steer: false };
    const held: QueueEntry = { ...uncertain, queueId: 'q-1', content: 'later', uncertain: false };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [uncertain, held], paused: false, pauseReason: null }));
    await key(editorOf(), { key: 'Escape' });
    // the uncertain one waits for the human; while the turn runs the after-the-turn row goes at the next step, then is sent now (UX wave U4b, decision 15)
    await waitFor(() => expect(invoked('session.queue.promote')).toEqual([{ appSessionId: A_ID, queueId: 'q-1', priority: 'next' }]));
    const promoted = '55555555-5555-4555-8555-555555555555';
    await fake.reply('session.queue.promote', { messageUuid: promoted });
    await waitFor(() => expect(invoked('session.steer.sendNow')).toEqual([{ appSessionId: A_ID, messageUuid: promoted }]));
    await fake.reply('session.steer.sendNow', { outcome: 'delivering' });
    const steer = { messageUuid: '44444444-4444-4444-8444-444444444444', content: 'look at b too', createdAt: '2026-09-29T09:59:00.000Z' };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [held], paused: false, pauseReason: null, steers: [steer] }));
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(invoked('session.steer.sendNow')).toHaveLength(2));
    expect(invoked('session.steer.sendNow')[1]).toEqual({ appSessionId: A_ID, messageUuid: steer.messageUuid }); // the next step's row comes first
    await fake.reply('session.steer.sendNow', { outcome: 'delivering' });
    expect(invoked('session.interrupt')).toHaveLength(1);
  });

  // UX wave U4a (decision 14): one press held down acts once; its repeats, arriving as the row leaves and the message's
  // turn starts, stop nothing; a fresh press with nothing waiting stops
  it('acts on a fresh Esc only: a held one sends once and its repeats stop nothing', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => editorOf().focus());
    const steer = { messageUuid: '44444444-4444-4444-8444-444444444444', content: 'now', createdAt: '2026-09-29T09:59:00.000Z' };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [], paused: false, pauseReason: null, steers: [steer] }));
    await key(editorOf(), { key: 'Escape' });
    await key(editorOf(), { key: 'Escape', repeat: true });
    await fake.reply('session.steer.sendNow', { outcome: 'delivering' });
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [], paused: false, pauseReason: null, steers: [] })); // the row leaves
    await key(editorOf(), { key: 'Escape', repeat: true });
    busy(A); // the message's own turn
    await key(editorOf(), { key: 'Escape', repeat: true });
    expect(invoked('session.steer.sendNow')).toHaveLength(1);
    expect(invoked('session.interrupt')).toEqual([]);
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(A) }]));
  });

  it('Edit with text in the box says the box holds a draft and takes nothing back', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    const later: QueueEntry = { queueId: 'q-1', appSessionId: A_ID, content: 'later', createdAt: '2026-09-29T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [later], paused: false, pauseReason: null }));
    await type('a draft');
    const user = userEvent.setup();
    await user.click(within(composerOf(0)).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('status', { name: 'Stack notice' }).textContent).toBe(STACK_WORDS.boxHoldsDraft);
    expect(invoked('session.drafts.set').filter((input) => (input as { replaces?: string }).replaces === DRAFT_CLAIM)).toEqual([]);
    expect(invoked('session.queue.remove')).toEqual([]);
  });

  // W3 (B7, charter §5.4 as amended 2026-10-01): the terminal's Esc Esc, with no turn running, on an empty editor
  it('Esc Esc on an empty editor with no turn running opens the rewind picker; one Esc, text, or a turn running does not', async () => {
    const off = registerSlashWidget('rewind', { title: 'Rewind', component: () => <p>picker</p> });
    try {
      live(A);
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
      act(() => editorOf().focus());
      await key(editorOf(), { key: 'Escape' });
      expect(useWidgetDialog.getState().open).toBeNull();
      await key(editorOf(), { key: 'Escape' });
      expect(useWidgetDialog.getState().open).toMatchObject({ appSessionId: A, name: 'rewind' }); // the app's floating dialog
      act(() => closeWidgetDialog());
      await type('a draft');
      await key(editorOf(), { key: 'Escape' });
      await key(editorOf(), { key: 'Escape' });
      expect(useWidgetDialog.getState().open).toBeNull(); // the draft is not empty
      act(() => editorOf().editor.commands.clearContent());
      act(() => busy(A));
      await key(editorOf(), { key: 'Escape' });
      await key(editorOf(), { key: 'Escape' });
      expect(useWidgetDialog.getState().open).toBeNull(); // a turn running: Esc interrupts (W1)
      await waitFor(() => expect(invoked('session.interrupt')).toHaveLength(2));
    } finally {
      off();
      closeWidgetDialog();
    }
  });

  it('resumes a paused queue from the control, and says so when the host refuses', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    const queued: QueueEntry = { queueId: 'q-1', appSessionId: A_ID, content: 'later', createdAt: '2026-09-29T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [queued], paused: true, pauseReason: 'interrupt' }));
    await waitFor(() => expect(primary().textContent).toBe('Resume'));
    await userEvent.setup().click(primary());
    await waitFor(() => expect(fake.pending('session.queue.setPaused')).toBe(1));
    await fake.fail('session.queue.setPaused', 'the queue store is unavailable');
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['the queue store is unavailable']));
    // l2-transcript-15 (b46e2ea63): fresh text after Stop sends now, without resuming older held messages.
    await type('one more');
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(accessibleDescription(primary())).toBe('Sends this now · Enter');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'one more' }]));
    expect(invoked('session.steer')).toEqual([]);
  });

  it('keeps Enter in the editor from any request.accept handler, and ⌘Enter sends only from the editor', async () => {
    live(A);
    const accepted = vi.fn();
    // a pane-scoped Enter owned by the pane that holds the composer: it would receive any Enter from inside it that C5's
    // dispatcher does not refuse
    function CountingPane({ children }: { children: ReactNode }) {
      const ref = useRef<HTMLElement>(null);
      useKeyChord('request.accept', accepted, { within: ref });
      return (
        <section ref={ref} data-pane={0} aria-label="pane 0">
          {children}
        </section>
      );
    }
    render(
      <QueryClientProvider client={queryClient}>
        <CountingPane>
          <Composer appSessionId={A} paneIndex={0} />
        </CountingPane>
      </QueryClientProvider>,
    );
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    // a key whose target is inside the editor's sink but is no text entry and no button: only the sink refuses it
    const sink = composerOf(0).querySelector<HTMLElement>('[data-key-sink="composer"]')!;
    await key(sink, { key: 'Enter' });
    expect(accepted).not.toHaveBeenCalled();
    await key(composerOf(0), { key: 'Enter' }); // the same key outside the sink, focus still in the pane: the pane's
    expect(accepted).toHaveBeenCalledTimes(1);
    await type('from the button');
    act(() => primary().focus());
    await key(primary(), { key: 'Enter', metaKey: true });
    expect(invoked('session.send')).toEqual([]); // composer.send is delivered only inside the editor's sink
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(invoked('session.send')).toHaveLength(1));
  });

  // The O9 sitting (item 8): the Mode menu, open when an approval docked, jumped to the window's top corner, its anchor
  // hidden with the toolbar. Every toolbar menu closes as a card takes the draft's place, and stays closed after. UX wave
  // U1b: only a card another child docks takes it now (a trust card here).
  it('closes a toolbar menu open when a card docks, and leaves it closed when the card goes', async () => {
    live(A);
    const offModel = registerSlashWidget('model', { title: 'Model', placement: 'modelChip', component: () => <p>model list</p> });
    onTestFinished(offModel);
    mount([{ index: 0, id: A }]);
    const user = userEvent.setup();
    const toolbar = within(composerOf(0)).getByRole('toolbar', { name: 'Composer tools' });
    const menus = [
      { open: () => user.click(within(toolbar).getByRole('button', { name: /^Permission mode/ })), shown: () => screen.queryByRole('menu', { name: 'Permission mode' }) },
      { open: () => user.click(within(toolbar).getByRole('button', { name: 'Add files, photos or commands' })), shown: () => screen.queryByRole('menuitem', { name: 'Slash commands' }) },
      { open: () => user.click(within(toolbar).getByRole('button', { name: /^Model / })), shown: () => screen.queryByText('model list') },
    ];
    for (const menu of menus) {
      await menu.open();
      await waitFor(() => expect(menu.shown()).not.toBeNull());
      const undock = dockCard(A, { id: 'c10:trust', render: () => <DockedCardFrame appSessionId={A} title="Trust this folder?" onAccept={() => {}} onDecline={null}>Trust?</DockedCardFrame> });
      await within(composerOf(0)).findByRole('group', { name: 'Trust this folder?' });
      await waitFor(() => expect(menu.shown()).toBeNull());
      act(() => undock());
      await waitFor(() => expect(composerOf(0).querySelector('[data-composer-draft]')!.hasAttribute('hidden')).toBe(false));
      expect(menu.shown()).toBeNull();
    }
  });

  it('inserts text for C11 at the caret without replacing the document, at the caret it left when focus went elsewhere, and at the end when it never had one', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await type('one three');
    act(() => {
      editorOf().editor.commands.setTextSelection(5); // after `one `
    });
    // never focused since the document was set: no caret of the human's, so the end
    act(() => insertComposerText(A, ' four'));
    expect(editorOf().editor.getText()).toBe('one three four');
    act(() => {
      editorOf().editor.commands.setTextSelection(5);
    });
    act(() => editorOf().focus());
    await waitFor(() => expect(editorOf().editor.isFocused).toBe(true));
    act(() => insertComposerText(A, 'two '));
    expect(editorOf().editor.getText()).toBe('one two three four');
    act(() => primary().focus()); // focus leaves the editor, the caret after `two `
    await waitFor(() => expect(editorOf().editor.isFocused).toBe(false));
    act(() => insertComposerText(A, 'and '));
    expect(editorOf().editor.getText()).toBe('one two and three four');
  });

  // board ticket 739: the handle inserts text as text, never as markup the editor parses; a line break in it (a person's
  // reply a failed notification kept) stays a line break
  it('inserts text as text: markup stays as written and a line break stays one', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    const lines = () => (editorOf().editor.getJSON().content ?? []).map((p: JSONContent) => (p.content ?? []).map((n: JSONContent) => (n.type === 'text' ? n.text : `[${n.type}]`)).join(''));
    act(() => queueComposerAttachment(A, { files: [], text: 'a <p>b</p><br>c' }));
    await waitFor(() => expect(lines()).toEqual(['a <p>b</p><br>c']));
    act(() => editorOf().editor.commands.clearContent());
    act(() => queueComposerAttachment(A, { files: [], text: 'one\ntwo' }));
    await waitFor(() => expect(lines()).toEqual(['one[hardBreak]two']));
  });

  it('the model chip names its model from the route’s engine.models catalogue before any menu opens, and never lists models on mount', async () => {
    const direct = { mode: 'direct' as const, baseUrl: null, verified: 'direct' as const, autoModeServer: 'unknown' as const, localLane: null };
    live(A, { status: { model: { requested: null, resolved: 'claude-sonnet' }, gateway: direct } });
    const view = mount([{ index: 0, id: A }]);
    const chip = () => within(composerOf(0)).getByRole('button', { name: /^Model / });
    await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet'));
    expect(invoked('engine.models')).toContainEqual({ refresh: false, gateway: 'direct', cwd: '/work/app-a' }); // the session's own route and directory
    expect(invoked('session.listModels')).toEqual([]); // the engine is not asked on mount
    view.unmount();
    // an exited session names it from the route its record kept
    useSessions.setState({ engine: new Map(), records: new Map([[A, pageRecord(A, { model: { requested: null, resolved: 'claude-sonnet' } })]]) });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet relay'));
    expect(invoked('engine.models')).toContainEqual({ refresh: false, gateway: 'gateway', cwd: '/work/app-a' });
  });

  // UX wave U8c-2 (M4 decision 1): the composer's folder (its `@` list, its git watch, the catalogue it names models from)
  // is the agent's folder the record says, ahead of the engine's status folder, which a session MAWS runs reports a turn late.
  it('reads its folder from the record, not from the engine’s status folder', async () => {
    const direct = { mode: 'direct' as const, baseUrl: null, verified: 'direct' as const, autoModeServer: 'unknown' as const, localLane: null };
    const W1 = '/work/app-a/.claude/worktrees/w1';
    live(A, { status: { cwd: '/work/app-a', gateway: direct }, record: { agentFolder: { checkout: W1, cwd: `${W1}/src`, branch: 'w1', linked: true } } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(invoked('engine.models')).toContainEqual({ refresh: false, gateway: 'direct', cwd: `${W1}/src` }));
    expect(invoked('engine.models')).not.toContainEqual(expect.objectContaining({ cwd: '/work/app-a' }));
    expect(invoked('git.watch')).toContainEqual({ directory: `${W1}/src`, shown: true }); // perf-under-load M19: shown, its host drawn
  });

  // 2026-12-23 (that plan's Decision Log 26)
  it('says before the first message where it runs once the worktree is gone, and goes on naming the worktree', async () => {
    const W1 = '/work/app-a/.claude/worktrees/w1';
    live(A, { record: { directory: '/work/app-a', holder: { kind: 'none' }, agentFolder: { checkout: W1, cwd: '', branch: 'feat/x', linked: true } } });
    mount([{ index: 0, id: A }]);
    const note = await waitFor(() => within(composerOf(0)).getByRole('note', { name: 'Where it runs' }));
    expect(note.textContent).toContain('This worktree was removed. A message you send now runs in');
    expect(note.textContent).toContain('/work/app-a.');
    expect(within(composerOf(0)).getByRole('button', { name: `Location ${W1}` }).textContent).toContain('feat/x');
    expect(invoked('git.watch')).toContainEqual({ directory: '/work/app-a', shown: true });
  });

  it('takes a folder deleted inside a checkout for no more than that: the checkout is asked itself', async () => {
    live(A, { record: { directory: '/work/app-a', holder: { kind: 'none' }, agentFolder: { checkout: '/work/app-a', cwd: '/work/app-a/dist', branch: 'main', linked: false } } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(invoked('git.watch')).toContainEqual({ directory: '/work/app-a/dist', shown: true }));
    await act(() => fake.fail('git.watch', "git rev-parse failed: cannot change to '/work/app-a/dist': No such file or directory"));
    await waitFor(() => expect(invoked('git.watch')).toContainEqual({ directory: '/work/app-a', shown: true }));
    expect(within(composerOf(0)).queryByRole('note', { name: 'Where it runs' })).toBeNull();
    await act(() => fake.fail('git.watch', "git rev-parse failed: cannot change to '/work/app-a': No such file or directory"));
    await waitFor(() => expect(within(composerOf(0)).getByRole('note', { name: 'Where it runs' }).textContent).toContain('This folder is no longer there'));
  });

  // The review of S-chip: the chip and the selector hold one rule on every path, through the request the selector holds
  // (widgets/model.ts): a dormant choice while its session starts, a request with nothing reported yet, and Default.
  describe('the model chip beside the real selector', () => {
    const direct = { mode: 'direct' as const, baseUrl: null, verified: 'direct' as const, autoModeServer: 'unknown' as const, localLane: null };
    let offs: (() => void)[] = [];
    beforeEach(() => {
      offs = [
        registerSlashWidget('model', { title: 'Model', placement: 'modelChip', component: modelSelector('model') }),
        registerSlashWidget('effort', { title: 'Effort', placement: 'modelChip', component: modelSelector('effort') }),
      ];
    });
    afterEach(() => {
      offs.forEach((off) => off());
      resetModelRequests();
    });
    const chip = () => within(composerOf(0)).getByRole('button', { name: /^Model / });
    const choose = async (name: RegExp) => {
      act(() => requestChipWidget(A, 'model', ''));
      fireEvent.click(await screen.findByRole('menuitemradio', { name }));
    };
    const SET = { ok: true, error: null, code: null };

    // S-R2-r2-i1: the report the session last made predates the choice, so it acknowledges nothing until set_model is accepted
    it('choosing the model the session last reported is marked while the session starts for it, until set_model is accepted', async () => {
      live(A, { status: { process: 'exited', model: { requested: null, resolved: 'claude-haiku-5-5' }, gateway: direct } });
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5'));
      await choose(/^Haiku/);
      await waitFor(() => expect(fake.pending('session.acquire')).toBe(1)); // the start is held
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5, setting…'));
      live(A, { status: { process: 'ready', model: { requested: null, resolved: 'claude-haiku-5-5' }, gateway: direct } });
      await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: A_ID, launched: true, joined: false }));
      await waitFor(() => expect(fake.pending('session.setModel')).toBe(1));
      expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5, setting…'); // acquired, set_model in flight
      live(A, { status: { model: { requested: 'haiku', resolved: 'claude-haiku-5-5' }, gateway: direct } }); // the host's status after the answer
      await act(() => fake.reply('session.setModel', SET));
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5'));
    });
  });

  // W3 (C4): the chip names the effort get_settings applied, and opens the selector C11 registers in its own menu, as
  // `/model` from the editor does
  it('the model chip reads the model’s name and effort and opens the registered selector, from the chip and from `/model`', async () => {
    live(A, { status: { model: { requested: null, resolved: 'claude-sonnet' } } });
    const off = registerSlashWidget('model', { title: 'Model', placement: 'modelChip', component: ({ args }) => <p>selector {args || '(none)'}</p> });
    const offEffort = registerSlashWidget('effort', { title: 'Effort', placement: 'modelChip', component: () => <p>effort view</p> });
    try {
      mount([{ index: 0, id: A }]);
      const chip = () => within(composerOf(0)).getByRole('button', { name: /^Model / });
      await waitFor(() => expect(fake.pending('session.getSettings')).toBe(1));
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet relay')); // the relay's row names it (the stub catalogue); the effort is not known yet
      await act(() => fake.reply('session.getSettings', { effective: {}, sources: [], applied: { model: 'claude-sonnet', effort: 'high', advisor: null, ultracode: false } }));
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet relay High'));
      expect(invoked('session.getSettings')).toEqual([{ appSessionId: A_ID }]); // once, at ready
      await userEvent.click(chip());
      expect(await screen.findByText('selector (none)')).toBeTruthy();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByText('selector (none)')).toBeNull());
      act(() => void useComposerStore.getState().focusTargets.get(A)!.openWidget!('model', 'opus'));
      expect(await screen.findByText('selector opus')).toBeTruthy(); // `/model opus` opens in the chip's menu, never in the box
      expect(within(composerOf(0)).queryByText('selector opus')).toBeNull();
    } finally {
      off();
      offEffort();
    }
  });

  // W3 (C5): the host fell back from a refused auto (requested auto, the fallback effective, the refusal): the dock says so
  // in Claude Desktop's words, the chip shows the mode with the refusal, and the note can be put away
  it('names the refused-auto fallback by its label and lets the notice be dismissed', async () => {
    live(A, { status: { permissionMode: { requested: 'auto', effective: 'acceptEdits', refusal: 'auto_mode_model' } } });
    mount([{ index: 0, id: A }]);
    const note = within(composerOf(0)).getByRole('note', { name: 'Permission mode notice' });
    expect(note.textContent).toContain("Auto mode isn't available for this session. Using Accept edits instead.");
    expect(within(composerOf(0)).getByRole('button', { name: /^Permission mode / }).getAttribute('aria-label')).toBe('Permission mode Accept edits · This model does not support auto mode');
    await userEvent.click(within(note).getByRole('button', { name: 'Dismiss' }));
    expect(within(composerOf(0)).queryByRole('note', { name: 'Permission mode notice' })).toBeNull();
  });

  it.each([true, null])('checks current reach before adding locally, warning for co-owners or unknown reach (%s)', async (coOwners) => {
    live(A);
    const { usePolicies } = await import('../stores/policies');
    usePolicies.setState({ reads: new Map([[TEST_MACHINE, { machine: TEST_MACHINE, ok: true, supported: true, policies: [{ session: A_ID, access: 'private', shares: [], policyRev: 1 }] }]]) });
    try {
      mount([{ index: 0, id: A }]);
      const user = userEvent.setup();
      await user.click(plusOf());
      await user.click(await screen.findByRole('menuitem', { name: 'Add directory…' }));
      await waitFor(() => expect(fake.pending('org.policy.get')).toBe(1));
      await act(() => fake.reply('org.policy.get', coOwners === null ? { ok: false, machine: TEST_MACHINE, reason: 'unavailable' } : { ok: true, supported: true, machine: TEST_MACHINE, policies: [{ session: A_ID, access: 'private', shares: [], policyRev: 2, coOwners }] }));
      expect((await screen.findByRole('dialog')).textContent).toContain(coOwners === null ? 'Anyone who can read this chat' : 'People who can read this chat');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(invoked('session.addDirectory')).toEqual([]);
    } finally {
      usePolicies.setState({ reads: new Map() });
    }
  });

  it('shows the engine’s effective mode with the refusal in words, and the "+" menu’s Add directory… adds to the engine’s directories', async () => {
    live(A, { status: { permissionMode: { requested: 'auto', effective: 'default', refusal: 'auto_mode_model' } } });
    mount([{ index: 0, id: A }]);
    const chip = within(composerOf(0)).getByRole('button', { name: /^Permission mode Manual/ });
    expect(chip.getAttribute('aria-label')).toBe('Permission mode Manual · This model does not support auto mode');
    expect(invoked('session.listPermissionRules')).toEqual([]); // no engine read on mount
    expect(invoked('session.listModels')).toEqual([]);
    expect(within(composerOf(0)).queryByRole('button', { name: 'Add a directory' })).toBeNull(); // W10: no `+ dir` chip
    const user = userEvent.setup();
    await user.click(within(composerOf(0)).getByRole('button', { name: /^Location/ }));
    await waitFor(() => expect(invoked('session.listPermissionRules')).toHaveLength(1)); // read as the popover opens
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Location' })).getByRole('list', { name: 'Additional directories' }).textContent).toContain('/work/app-a/extra'));
    await user.keyboard('{Escape}');
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: 'Add directory…' }));
    await waitFor(() => expect(invoked('layout.pickFiles')).toEqual([{ kind: 'directory', directory: '/work/app-a', multiple: false }]));
    await waitFor(() => expect(invoked('session.addDirectory')).toEqual([{ appSessionId: A_ID, directory: '/work/picked' }]));
    await waitFor(() => expect(invoked('session.listPermissionRules')).toHaveLength(2)); // the window refreshes after the host applied it
    await user.click(chip);
    await waitFor(() => expect(invoked('session.listModels')).toHaveLength(1)); // the mode menu reads the models as it opens
  });
});

// UX wave U4a (l3-input-08, l3-input-03): Enter always sends, ⌘Enter keeps a message for after the running turn, and
// the empty box says which key does what while a turn runs
// UX wave U2b (M2; A14, decision 16): the view's switch is one line above the composer, mounted directly after the mods'
// band, while MAWS draws the session's to-human view in force; absent otherwise.
describe('the view’s switch above the composer', () => {
  afterEach(() => useTranscriptStore.getState().drop(A));
  const inForce = (on: boolean) => useTranscriptStore.getState().setToHumanView(A, { lane: on, tailMessage: false });

  it('stands above the frame while the view is in force, reads the view to switch to, and goes when the view leaves force', async () => {
    live(A);
    const b = builder();
    b.turn('u1', 'Count the files');
    b.text('m1', 0, '<message>Three files.</message>');
    b.end(['u1']);
    const events = b.events;
    await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) }));
    act(() => inForce(true));
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    const line = composerOf(0).querySelector('[data-view-switch]')!;
    expect(line.textContent).toBe('to-human view · full transcript ›');
    expect(line.compareDocumentPosition(editorOf()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(composerOf(0)).getByRole('button', { name: 'full transcript ›' }));
    expect(useTranscriptStore.getState().entries[A]?.state.ui.view).toBe('transcript');
    expect(composerOf(0).querySelector('[data-view-switch]')?.textContent).toBe('to-human view · report only ›');
    act(() => inForce(false));
    expect(composerOf(0).querySelector('[data-view-switch]')).toBeNull();
  });
});

describe('sending from the box', () => {
  // board ticket 741: the fold goes over the whole wire text, a pasted body included, so it runs once at the send and
  // never on an edit; what the box reads on an edit (its mode, whether it holds anything) the fold cannot change
  it('folds nothing while the person types beside a paste, and folds the wire text at the send', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    const body = 'a pasted line\n'.repeat(200);
    act(() => void editorOf().editor.commands.setContent(docOf([paragraph(textNode('see'), pastedNode({ id: 'p1', kind: 'text', name: 'Pasted text #1', lines: 200, text: body }))])));
    act(() => editorOf().focus());
    fold.characters = 0;
    for (const letter of ' and fix it') await type(letter);
    expect(greyed(primary())).toBe(false);
    expect(fold.characters).toBe(0);
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.send')).toHaveLength(1));
    expect((invoked('session.send')[0] as { content: string }).content).toContain(body);
    expect(fold.characters).toBeGreaterThan(body.length);
  });

  const placeholder = () => editorOf().querySelector('[data-placeholder]')?.getAttribute('data-placeholder') ?? null;
  const cmdEnter = () => key(editorOf(), { key: 'Enter', code: 'Enter', metaKey: true });

  it('⌘Enter during a turn sends for after it and clears the draft; idle, ⌘Enter and Enter send alike', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => editorOf().focus());
    await type('idle one');
    await cmdEnter();
    await waitFor(() => expect(invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'idle one' }]));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await type('idle two');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.send')).toHaveLength(2));
    expect(invoked('session.send')[1]).toEqual({ appSessionId: A_ID, content: 'idle two' });
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));

    busy(A);
    await type('after the turn');
    await cmdEnter();
    await waitFor(() => expect(invoked('session.send')).toHaveLength(3));
    expect(invoked('session.send')[2]).toEqual({ appSessionId: A_ID, content: 'after the turn' });
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(invoked('session.steer')).toEqual([]);
    expect(invoked('session.history.append').map((i) => (i as { display: string }).display)).toEqual(['idle one', 'idle two', 'after the turn']);
  });

  // UX wave U6e (board ticket 675; the architect's bound for an engine plugin's text): a plugin's fill and its
  // suggestion only enter the draft; the person's press is what sends it
  const promptPort = () => useComposerStore.getState().focusTargets.get(A)!.prompt!;
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
  it('a plugin’s suggestion that Tab takes enters the draft and sends nothing', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    let shown = false;
    act(() => void (shown = promptPort().suggest('the plugin’s idea')));
    expect(shown).toBe(true);
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Tab' });
    await settle();
    expect(editorOf().editor.getText()).toBe('the plugin’s idea');
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.steer')).toEqual([]);
  });

  describe('a terminal session', () => {
    const terminalTurn = (running: boolean) => {
      live(A, { status: { process: 'exited' }, record: { holder: { kind: 'terminal', pid: 4242 } } });
      act(() => applyLaneAState(A, laneAState(A, { turn: { running, unknown: false } })));
    };
    afterEach(() => resetLaneAStore());

    // The Environment card names it the same way (panel/summary/Summary.test.tsx)
    it('at rest names the model its transcript last asked for', async () => {
      const at = new Date(Date.now() - 3_600_000).toISOString();
      const fact = <T,>(value: T) => ({ value, at, launchId: 'transcript' });
      live(A, { record: { holder: { kind: 'none' }, model: { requested: null, resolved: null }, effort: null } });
      useSessions.setState({ engine: new Map() });
      mount([{ index: 0, id: A }]);
      expect(within(composerOf(0)).getByRole('button', { name: 'Model Model' }), 'nothing known yet').toBeTruthy();
      await waitFor(() => expect(fake.invoked('session.observedFacts')).toEqual([{ appSessionId: A_ID }]));
      await act(() => fake.reply('session.observedFacts', { version: 1, appSessionId: A_ID, engineSessionId: null, writtenAt: at, source: 'journal', launches: [], engineVersion: null, model: fact('claude-opus-5-6'), effort: fact('medium'), mode: null, outputStyle: null, plugins: null, contextUsage: null, complete: true }));
      expect((await within(composerOf(0)).findByRole('button', { name: 'Model Opus 5.6 Medium' })).textContent).toBe('Opus 5.6Medium');
    });

    it('reads Enter alone while its turn runs, and refuses ⌘Enter there with the sentence, the draft kept and nothing sent', async () => {
      terminalTurn(true);
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(placeholder()).toBe(PLACEHOLDER_ENTER));
      act(() => editorOf().focus());
      await type('for later');
      await cmdEnter();
      await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([[TERMINAL_KEEPS_NO_QUEUE, []]]));
      expect(fake.invoked('laneA.send')).toEqual([]);
      expect(editorOf().editor.getText()).toBe('for later');
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: A_ID, text: 'for later' }]));
      await act(() => fake.reply('laneA.send', { key: { writer: 'maws/m', seq: 1 }, state: 'entered', uuid: 'row-1' })); // settled: no submission of A outlives the test
      await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    });
  });
});

describe('one Stop handler for every pane', () => {
  const tabs = (focusedPane: 0 | 1) =>
    useLayout.setState((s) => ({
      ...showing({
        ...s.main,
        panes: [
          { tabs: [{ id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false }], activeTabId: `session:${A}` },
          { tabs: [{ id: `session:${B}`, kind: 'session', appSessionId: B, pinned: false }], activeTabId: `session:${B}` },
        ],
        focusedPane,
        splitRatio: 0.5,
      }, A),
    }));

  it('interrupts the focused pane’s session from its editor, whichever composer mounted last, and nothing for an idle one', async () => {
    busy(A);
    busy(B);
    tabs(1);
    const view = mount([{ index: 1, id: B }, { index: 0, id: A }], <ComposerAppKeys />); // pane 1 first: registration order against focus
    expect(bindingsOf('composer.stop')).toHaveLength(1);
    act(() => editorOf(1).focus());
    await key(editorOf(1), { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([{ appSessionId: B_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(B) }]); // the plain stop holds waiting steers (W1)
    act(() => editorOf(0).focus()); // focus moves to pane 0: C5's pane corrects focusedPane on focusin
    expect(currentSet(useLayout.getState().main).focusedPane).toBe(0);
    await key(editorOf(0), { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([
      { appSessionId: B_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(B) },
      { appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(A) },
    ]);

    live(A); // idle
    await key(editorOf(0), { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toHaveLength(2);
    view.unmount();
    expect(bindingsOf('composer.stop')).toHaveLength(0);
  });

  // UX wave U7b (§N, the second table): ⌘. finds no session in front behind a page, as with a Customize tab in front;
  // behind the Settings dialog the session is on screen and is stopped, as today.
  it('⌘. interrupts nothing behind a page, and the working session behind the Settings dialog', async () => {
    busy(A);
    tabs(0);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    act(() => useLayout.getState().openDestination({ kind: 'projects' }));
    await key(document.body, { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([]);
    act(() => useLayout.getState().closeDestination());
    act(() => useLayout.getState().openSettings());
    await key(document.body, { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(A) }]);
  });

  it('calls nothing for an unstarted focused session, and ⌘L focuses the focused pane’s editor', async () => {
    tabs(0);
    mount([{ index: 0, id: A }], <ComposerAppKeys />); // no status, no record: nothing to interrupt
    await key(document.body, { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([]);
    await key(document.body, { key: 'l', code: 'KeyL', metaKey: true });
    await waitFor(() => expect(editorOf(0).editor.isFocused).toBe(true));
  });
});

// UX wave U4a M5 (decision 21; Acceptance 13): ⇧⌘I, ⇧⌘E and ⇧⌘M, registered once beside ⌘. and ⌘L, ask for the model
// list, the effort view and the mode menu of the focused pane's session; a chord pressed while its menu is open closes
// it; nothing for a pane that shows no session, or while a card holds the composer's place.
describe('the three menu chords', () => {
  const tabs = (focusedPane: 0 | 1) =>
    useLayout.setState((s) => ({
      ...showing({
        ...s.main,
        panes: [
          { tabs: [{ id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false }], activeTabId: `session:${A}` },
          { tabs: [{ id: `session:${B}`, kind: 'session', appSessionId: B, pinned: false }], activeTabId: `session:${B}` },
        ],
        focusedPane,
        splitRatio: 0.5,
      }, A),
    }));
  const chord = (code: string, keyName: string) => key((document.activeElement as HTMLElement | null) ?? document.body, { key: keyName, code, metaKey: true, shiftKey: true });
  const MODEL = ['KeyI', 'I'] as const;
  const EFFORT = ['KeyE', 'E'] as const;
  const MODE = ['KeyM', 'M'] as const;
  let offs: (() => void)[] = [];
  beforeEach(() => {
    offs = [
      registerSlashWidget('model', { title: 'Model', placement: 'modelChip', component: () => <p>model list</p> }),
      registerSlashWidget('effort', { title: 'Effort', placement: 'modelChip', component: () => <p>effort view</p> }),
    ];
  });
  afterEach(() => offs.forEach((off) => off()));

  it('each chord asks for its menu on the focused pane’s session, and a second press closes it', async () => {
    live(A);
    live(B);
    tabs(1);
    mount([{ index: 0, id: A }, { index: 1, id: B }], <ComposerAppKeys />);
    expect(bindingsOf('composer.modelMenu')).toHaveLength(1);
    act(() => editorOf(1).focus());
    await chord(...MODEL);
    expect(useComposerStore.getState().chipWidgets.get(B)).toMatchObject({ name: 'model', args: '' });
    expect(useComposerStore.getState().chipWidgets.has(A)).toBe(false);
    expect(await screen.findByText('model list')).toBeTruthy();
    await chord(...EFFORT); // another menu of the chip: it moves there, with the keyboard asked for on the slider
    expect(useComposerStore.getState().chipWidgets.get(B)).toMatchObject({ name: 'effort', focus: 'slider' });
    await chord(...EFFORT); // pressed while its menu is open: closed
    expect(useComposerStore.getState().chipWidgets.has(B)).toBe(false);
    await waitFor(() => expect(screen.queryByText('effort view')).toBeNull());
    act(() => editorOf(1).focus());
    await chord(...MODE);
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(true);
    expect(await within(document.body).findByRole('menu', { name: 'Permission mode' })).toBeTruthy();
    await chord(...MODE);
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(false);
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Permission mode' })).toBeNull());
  });

  // A chip's menu gives the keyboard back when it closes, in Radix's unmount timer (0 ms). A menu opened before that timer
  // runs (another chord, or the same chord pressed in the case above before the timer ran under load) holds the keyboard
  // by then, and the closing menu takes it from there no more: before, the editor's focus closed the new menu at once.
  it('a chord opens its menu over another chip’s open menu, and the menu stays open once the first has closed', async () => {
    live(A);
    live(B);
    tabs(1);
    mount([{ index: 0, id: A }, { index: 1, id: B }], <ComposerAppKeys />);
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    act(() => editorOf(1).focus());
    await chord(...EFFORT);
    expect(await screen.findByText('effort view')).toBeTruthy();
    await chord(...MODE); // from the open effort menu
    await settle();
    expect(useComposerStore.getState().chipWidgets.has(B)).toBe(false);
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(true);
    expect(await within(document.body).findByRole('menu', { name: 'Permission mode' })).toBeTruthy();
    await chord(...MODEL); // and back, from the open mode menu
    await settle();
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(false);
    expect(useComposerStore.getState().chipWidgets.get(B)).toMatchObject({ name: 'model' });
    expect(await screen.findByText('model list')).toBeTruthy();
    // the flaky order of the case above, forced: the effort menu closed, ⇧⌘M pressed before its timer gave the keyboard back
    await chord(...MODEL);
    await chord(...EFFORT);
    expect(await screen.findByText('effort view')).toBeTruthy();
    await chord(...EFFORT);
    act(() => editorOf(1).focus());
    act(() => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'M', code: 'KeyM', metaKey: true, shiftKey: true })));
    await settle();
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(true);
  });

  // the selector moves between its views itself (its model row, its Back button, a pick): the chord follows the view on
  // screen, not the request that opened the menu
  describe('beside the real selector', () => {
    let real: (() => void)[] = [];
    beforeEach(() => {
      real = [
        registerSlashWidget('model', { title: 'Model', placement: 'modelChip', component: modelSelector('model') }),
        registerSlashWidget('effort', { title: 'Effort', placement: 'modelChip', component: modelSelector('effort') }),
      ];
    });
    afterEach(() => {
      real.forEach((off) => off());
      resetModelRequests();
    });
    const shownView = () => document.querySelector('[data-model-selector]')?.getAttribute('data-model-selector') ?? null;
    const chip = () => within(composerOf(0)).getByRole('button', { name: /^Model / });

    it('after a pointer goes to the model list, ⇧⌘E opens effort with the slider focused and ⇧⌘I closes the list', async () => {
      live(A, { status: { model: { requested: 'sonnet', resolved: 'claude-sonnet' } } });
      tabs(0);
      mount([{ index: 0, id: A }], <ComposerAppKeys />);
      await userEvent.click(chip());
      const selected = await screen.findByRole('menuitemradio', { checked: true });
      await waitFor(() => expect(document.activeElement).toBe(selected));
      expect(screen.getByRole('slider', { name: 'Effort' })).toBeTruthy();
      await userEvent.keyboard('{ArrowDown}');
      expect(document.activeElement?.getAttribute('role')).toBe('menuitemradio');
      expect(document.activeElement).not.toBe(selected);
      expect(invoked('session.setModel')).toEqual([]);
      await waitFor(() => expect(useComposerStore.getState().chipViews.get(A)).toBe('model'));
      await chord(...EFFORT);
      await waitFor(() => expect(shownView()).toBe('effort'));
      expect(useComposerStore.getState().chipWidgets.get(A)).toMatchObject({ name: 'effort', focus: 'slider' });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'Effort' })));
      await userEvent.click(screen.getByRole('button', { name: /· Select model$/ }));
      await waitFor(() => expect(shownView()).toBe('model'));
      await chord(...MODEL); // the list on screen: closed, not reopened
      expect(useComposerStore.getState().chipWidgets.has(A)).toBe(false);
      await waitFor(() => expect(shownView()).toBeNull());
    });
  });

  it('asks for nothing when the focused pane shows no session, or a card holds the composer’s place', async () => {
    live(A);
    useLayout.setState((s) => ({ ...showing({ ...s.main, panes: [{ tabs: [{ id: 'diagnostics', kind: 'diagnostics', pinned: false }], activeTabId: 'diagnostics' }], focusedPane: 0, splitRatio: 0.5 }, A) }) as never);
    const view = mount([{ index: 0, id: A }], <ComposerAppKeys />);
    for (const pressed of [MODEL, EFFORT, MODE]) await key(document.body, { key: pressed[1], code: pressed[0], metaKey: true, shiftKey: true });
    expect(useComposerStore.getState().chipWidgets.size).toBe(0);
    expect(useComposerStore.getState().modeMenus.size).toBe(0);
    view.unmount();
    tabs(0);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    const undock = dockCard(A, { id: 'c10:trust', render: () => <DockedCardFrame appSessionId={A} title="Trust this folder?" onAccept={() => {}} onDecline={null}>Trust?</DockedCardFrame> });
    await within(composerOf(0)).findByRole('group', { name: 'Trust this folder?' });
    for (const pressed of [MODEL, EFFORT, MODE]) await key(document.body, { key: pressed[1], code: pressed[0], metaKey: true, shiftKey: true });
    expect(useComposerStore.getState().chipWidgets.size).toBe(0);
    expect(useComposerStore.getState().modeMenus.size).toBe(0);
    act(() => undock());
  });

  // UX wave U10b (O-43; §F.3, M7 decision 5, ruled 2026-11-15 as F5): in the float's bar the toolbar is mounted and
  // hidden, so its menus have no place. A chord pressed with the keyboard in the bar leaves the composer store's menu
  // state as it was, and no chip opens to read the engine's lists (the open callback).
  it('in the float’s bar, a menu’s chord leaves the menu state as it was and calls no open callback', async () => {
    live(A);
    tabs(0);
    render(
      <QueryClientProvider client={queryClient}>
        <Pane index={0}>
          <ComposerBarContext.Provider value>
            <Composer appSessionId={A} paneIndex={0} />
          </ComposerBarContext.Provider>
        </Pane>
        <ComposerAppKeys />
      </QueryClientProvider>,
    );
    act(() => editorOf(0).focus());
    const { chipWidgets, modeMenus } = useComposerStore.getState();
    for (const pressed of [MODEL, EFFORT, MODE]) await chord(pressed[0], pressed[1]);
    await act(async () => {});
    expect(useComposerStore.getState().chipWidgets).toBe(chipWidgets);
    expect(useComposerStore.getState().modeMenus).toBe(modeMenus);
    expect(invoked('session.listModels'), 'no chip opened to read the engine’s models').toEqual([]);
  });
});

// A stub of C10's hook over a small mutable intent: `start` answers when the test says.
function stubIntent(over: Partial<SetupIntentHook['intent']> = {}, options: Partial<SetupIntentHook['options']> = {}, project?: SetupIntentHook['project']) {
  let resolveStart: ((r: HookResult) => void) | null = null;
  const state = {
    intent: { kind: 'create' as const, location: { kind: 'directory' as const, path: '/repo' }, additionalDirectories: [], model: null, effort: null, permissionMode: null, message: null, draft: null, ...over } as SetupIntentHook['intent'],
    listeners: new Set<() => void>(),
    phase: null as string | null,
  };
  const patch = vi.fn<(p: SetupIntentPatch) => Promise<HookResult>>(async () => ({ ok: true }));
  const start = vi.fn(() => new Promise<HookResult>((resolve) => (resolveStart = resolve)));
  const set = (next: Partial<SetupIntentHook['intent']>) => {
    state.intent = { ...state.intent, ...next };
    state.listeners.forEach((l) => l());
  };
  // read through useSyncExternalStore, as C10's hook reads its stores: a render that read `state` directly would be
  // memoized by the React Compiler (vitest's `renderer-compiled`) and never see a later `set`
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => void state.listeners.delete(listener);
  };
  function useStub(): SetupIntentHook {
    const intent = useSyncExternalStore(subscribe, () => state.intent);
    const phase = useSyncExternalStore(subscribe, () => state.phase);
    return { intent, options: { models: [], autoModeNote: null, ...options }, phase, patch, start, ...(project && { project }) }; // P5 O7 M4: the project row's facts
  }
  registerSetupIntentHook((id) => (id === A ? useStub() : null)); // a hook, registered as C10's is
  const setPhase = (phase: string | null) => {
    state.phase = phase;
    state.listeners.forEach((l) => l());
  };
  return { patch, start, set, setPhase, answer: (r: HookResult) => act(async () => resolveStart?.(r)) };
}

// Ticket 851, M3 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, D8, D10): an unstarted New chat's composer asks
// the spine to prestart its engine on the first edit that leaves the box non-empty, only while the tab starts on this
// machine; picking another machine withdraws by the token it was given and leaves the draft alone.
describe('the prestart of an unstarted New chat', () => {
  const P = at('p-app' as ProjectId);
  const KEY = 'repo:github.com/acme/app' as OrgKey;
  const chosen = { projectId: P, label: 'app', path: '/repo', branch: null, worktree: null, choose: async () => ({ ok: true }) as const, newProject: async () => ({ ok: true }) as const, setWorktree: async () => ({ ok: true }) as const };
  beforeEach(() => {
    resetRemoteSpawn();
    resetPrestarts();
    useSessions.setState({ projects: new Map(useSessions.getState().projects).set(P, project(P, 0, { name: 'app', directory: '/repo', org: { key: KEY, name: 'app', source: 'remote', smnsId: null } })) });
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
  });
  afterEach(() => resetPrestarts());

  it('asks once on the first edit, not for a restored draft, and not again within 10 s', async () => {
    stubIntent({ draft: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'kept from before' }] }] }, attachments: [], updatedAt: '2026-11-24T00:00:00.000Z' } }, {}, chosen);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('kept from before'));
    expect(invoked('session.intent.prestart')).toEqual([]);
    await type(' and more');
    expect(invoked('session.intent.prestart')).toEqual([{ appSessionId: A_ID, token: expect.any(String) }]);
    await type(' still typing');
    expect(invoked('session.intent.prestart')).toHaveLength(1);
  });

  it('picking another machine after typing withdraws by the token its request carried and keeps the draft, and typing on asks nothing here', async () => {
    stubIntent({}, {}, chosen);
    mount([{ index: 0, id: A }]);
    await type('build it');
    const { token } = invoked('session.intent.prestart')[0] as { token: string };
    await act(() => fake.reply('session.intent.prestart', { status: 'started', token }));
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY }));
    await waitFor(() => expect(invoked('session.intent.prestart.withdraw')).toEqual([{ appSessionId: A_ID, token }]));
    expect(editorOf().editor.getText()).toBe('build it');
    await type(' there');
    expect(invoked('session.intent.prestart')).toHaveLength(1);
  });
});

// P5 O7 M4 ("The machine menu", "`session.spawn`"): a New chat tab whose machine menu chose another machine starts there:
// Send makes one `session.spawn` on that machine with the composer's mode and the text as the brief, never C10's start;
// the composer says it is starting there, and a refusal keeps the text with the words a person can act on.
describe('a New chat tab started on another machine', () => {
  const P = at('p-app' as ProjectId);
  const KEY = 'repo:github.com/acme/app' as OrgKey;
  const chosen = { projectId: P, label: 'app', path: '/repo', branch: null, worktree: null, choose: async () => ({ ok: true }) as const, newProject: async () => ({ ok: true }) as const, setWorktree: async () => ({ ok: true }) as const };
  beforeEach(() => {
    resetRemoteSpawn();
    forgetFolders();
    useSessions.setState({ projects: new Map(useSessions.getState().projects).set(P, project(P, 0, { name: 'app', directory: '/repo', org: { key: KEY, name: 'app', source: 'remote', smnsId: null } })) });
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: [] }]);
  });

  // RW9 F1: a folder opened there that is no project of that machine: the person is told what starting adds before it starts
  const target = { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/site', key: null, label: 'site', folder: { path: '/srv/site', id: 'i', binding: 'f1.x' } };
  const standing = (over: object = {}) => ({ status: 'open', binding: 'f1.x', id: 'i', path: '/srv/site', name: 'site', repository: null, tools: true, ...over });
  const answerFolder = async (answer: object) => {
    await waitFor(() => expect(fake.pending('folder.open')).toBe(1));
    await act(() => fake.reply('folder.open', answer));
  };
  const answerProjects = async (projects: object[]) => {
    await waitFor(() => expect(fake.pending('session.projects.list')).toBe(1));
    await act(() => fake.reply('session.projects.list', { projects, revision: 1 }));
  };
  const said = () => useNotices.getState().notices.map((n) => n.text);
  const notStarting = () => waitFor(() => expect(within(composerOf(0)).queryByRole('status', { name: 'Starting' })).toBeNull());

  it('also waits for the open on an older machine that can check a folder but not bind a start', async () => {
    stubIntent({}, {}, chosen);
    useMachines.setState((s) => ({ machines: new Map([...s.machines].map(([ref, machine]) => [ref, { ...machine, capabilities: [FOLDERS_CAPABILITY] }])) }));
    act(() => useRemoteSpawn.getState().choose(A, { ...target, folder: undefined }));
    act(() => void openChosenFolder(A, {}, fake.client));
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    expect(invoked('session.spawn')).toEqual([]);
    await answerFolder(standing());
    await answerProjects([project(P, 0, { name: 'site', directory: '/srv/site' })]);
    await answerFolder({ status: 'refused', reason: 'replaced' });
    await notStarting();
    expect([invoked('session.spawn'), editorOf().editor.getText()]).toEqual([[], 'build it']);
  });

  it('sends nothing once the opened folder is another, though it is a project there, and keeps the text', async () => {
    stubIntent({}, {}, chosen);
    act(() => useRemoteSpawn.getState().choose(A, target));
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await answerProjects([project(P, 0, { name: 'site', directory: '/srv/site' })]);
    await answerFolder({ status: 'refused', reason: 'replaced' });
    await waitFor(() => expect(said()).toEqual([folderNotice('replaced', 'mini').title]));
    expect([fake.invoked('folder.open'), fake.machines('folder.open')]).toEqual([[{ binding: 'f1.x' }], [OTHER_MACHINE]]);
    expect(folderStandingOf(A)).toEqual({ at: 'refused', reason: 'replaced' }); // Files says it too
    expect([invoked('session.spawn'), editorOf().editor.getText()]).toEqual([[], 'build it']);
    // no answer is no proof either
    await notStarting();
    act(() => sayFolder(A, target, null)); // RW9 F2: Send waits for the folder till then
    await key(editorOf(), { key: 'Enter' });
    await answerProjects([project(P, 0, { name: 'site', directory: '/srv/site' })]);
    await waitFor(() => expect(fake.pending('folder.open')).toBe(1));
    await act(() => fake.fail('folder.open', 'folder.open: machine mini is not reachable', 'host_unavailable'));
    await waitFor(() => expect(said()).toContain(folderNotice('unreached', 'mini').title));
    expect(invoked('session.spawn')).toEqual([]);
    await notStarting();
  });

  it('says a Git worktree there can’t be started in, before anything is added', async () => {
    stubIntent({}, {}, chosen);
    act(() => useRemoteSpawn.getState().choose(A, target));
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await answerProjects([]);
    await answerFolder(standing({ repository: { top: '/srv/site', branch: 'x', head: null, index: null, linked: true } }));
    await waitFor(() => expect(said()).toEqual([BEFORE_CHAT.worktree('mini')]));
    expect([useDialogs.getState().open, invoked('session.spawn')]).toEqual([null, []]);
    await notStarting();
  });

  it('checks on a start already out without asking after the folder', async () => {
    stubIntent({}, {}, chosen);
    act(() => useRemoteSpawn.getState().choose(A, target));
    unconfirmed.set(A, { target, input: { checkout: '/srv/site', permission_mode: 'default', brief: 'build it' }, attempt: 0, open: true, unknown: false });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect([invoked('folder.open'), invoked('session.projects.list')]).toEqual([[], []]);
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' }));
    await notStarting();
    unconfirmed.delete(A);
  });

  it('asks before it starts in an opened folder that is no project there, and starts in one that is', async () => {
    stubIntent({}, {}, chosen);
    act(() => useRemoteSpawn.getState().choose(A, target));
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await answerProjects([]);
    await answerFolder(standing());
    await waitFor(() => expect(useDialogs.getState().open).toMatchObject({ kind: 'remoteSetup', request: { kind: 'add', tab: A, target } }));
    expect(invoked('session.spawn')).toEqual([]);
    expect(editorOf().editor.getText()).toBe('build it');
    const { open } = useDialogs.getState();
    if (open?.kind === 'remoteSetup' && open.request.kind === 'add') open.request.then();
    await answerProjects([project(P, 0, { name: 'site', directory: '/srv/site' })]);
    await answerFolder(standing()); // asked again, the sheet having stood open meanwhile
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    act(() => useDialogs.setState({ open: null }));
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' })); // settled, so nothing is left starting
    await waitFor(() => expect(within(composerOf(0)).queryByRole('status', { name: 'Starting' })).toBeNull());
  });

  // RW9 F6: a machine that starts a chat in the folder that is open: what became of the Send stands above the box
  describe('on a machine that starts a chat in the open folder', () => {
    const line = () => within(composerOf(0)).queryByRole('status', { name: 'Starting' });
    const starts = (over: Partial<ChatStart>): ChatStart => ({ tab: A, machine: OTHER_MACHINE, name: 'mini', message: 'm1', pressedAt: 1, stands: 'going', asking: false, cut: false, session: null, why: null, ...over });
    let off: () => void;
    let setup: ReturnType<typeof stubIntent>;
    beforeEach(() => {
      useMachines.setState((s) => ({ machines: new Map([...s.machines].map(([ref, machine]) => [ref, { ...machine, capabilities: [FOLDER_STARTS_CAPABILITY] }])) }));
      resetStarts();
      off = connectStarts(fake.client);
      setup = stubIntent({}, {}, chosen);
      act(() => useRemoteSpawn.getState().choose(A, target));
      mount([{ index: 0, id: A }]);
    });
    afterEach(() => {
      off();
      resetStarts();
    });
    const says = (over: Partial<ChatStart>) => act(() => applyStart(starts(over)));

    it('starts in it with nothing added and no text in the start, the words readable and not to be changed meanwhile', async () => {
      await type('build it');
      await key(editorOf(), { key: 'Enter' });
      expect(line()?.textContent).toBe('Starting on mini…');
      await waitFor(() => expect(fake.pending('folder.entry')).toBe(1));
      await act(() => fake.reply('folder.entry', { status: 'stands', word: 'w.w' }));
      await waitFor(() => expect(fake.pending('intent.startChat')).toBe(1));
      expect(invoked('intent.startChat')).toEqual([expect.objectContaining({ tab: A, spawn: { checkout: '/srv/site', permission_mode: expect.any(String), folder: 'w.w', until: 'ready' } })]);
      await act(() => fake.reply('intent.startChat', { joined: false }));
      expect([editorOf().editor.getText(), editorOf().editor.isEditable]).toEqual(['build it', false]);
      await key(editorOf(), { key: 'Enter' }); // a second press is no second start
      expect([invoked('intent.startChat').length, invoked('folder.open'), invoked('session.projects.list'), invoked('session.spawn')]).toEqual([1, [], [], []]);
    });

    it('says why nothing was started, with the one press that helps, and gives the box back', async () => {
      await type('build it');
      says({ stands: 'not-started', why: { from: 'folder', reason: 'repository-replaced' } });
      expect(line()?.textContent).toContain('Not started. ');
      says({ stands: 'not-started', why: { from: 'link', reason: 'not-sent', words: 'Not sent: mini never received it' } });
      expect(line()?.textContent).toBe('Not started: mini doesn’t answerTry again');
      expect(editorOf().editor.isEditable).toBe(true);
      await userEvent.setup().click(within(line()!).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(fake.pending('folder.entry')).toBe(1));
      expect(line()?.textContent).toBe('Starting on mini…');
      await act(() => fake.reply('folder.entry', { status: 'refused', reason: 'gone' }));
      // the folder's word is the place's to say, and closes Send; no second line says it
      await waitFor(() => expect(line()).toBeNull());
      expect([folderStandingOf(A), greyed(primary())]).toEqual([{ at: 'refused', reason: 'gone' }, true]);
      expect(editorOf().editor.getText()).toBe('build it');
    });

    it('asks for the trust first, then starts by the same Send', async () => {
      await type('build it');
      says({ stands: 'not-started', why: { from: 'machine', reason: 'untrusted' } });
      await userEvent.setup().click(within(line()!).getByRole('button', { name: 'Review trust…' }));
      const { open } = useDialogs.getState();
      expect(open).toMatchObject({ kind: 'remoteSetup', request: { kind: 'trust', tab: A, target } });
      act(() => {
        useRemoteSpawn.getState().choose(A, { ...target, trust: 'accepted' });
        if (open?.kind === 'remoteSetup' && open.request.kind === 'trust') open.request.then?.();
        useDialogs.setState({ open: null });
      });
      await waitFor(() => expect(fake.pending('folder.entry')).toBe(1));
      await act(() => fake.reply('folder.entry', { status: 'stands', word: 'w.w' }));
      await waitFor(() => expect(invoked('intent.startChat')).toEqual([expect.objectContaining({ spawn: expect.objectContaining({ trust: 'accepted' }) })]));
      await act(() => fake.reply('intent.startChat', { joined: false }));
    });

    it('starts no other by itself where nobody can say what became of the first', async () => {
      await type('build it');
      says({ stands: 'unknown' });
      expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('true');
      await key(editorOf(), { key: 'Enter' });
      expect(invoked('folder.entry')).toEqual([]);
      await userEvent.setup().click(within(line()!).getByRole('button', { name: 'Start a new session on mini' }));
      await waitFor(() => expect(fake.pending('folder.entry')).toBe(1));
      await act(() => fake.reply('folder.entry', { status: 'refused', reason: 'gone' }));
    });

    it.each(['going', 'unknown', 'none'] as const)('Enter with the link down never goes through a legacy spawn (%s)', async (stands) => {
      act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null }));
      await type('look around');
      if (stands !== 'none') says({ stands, asking: true, cut: true });
      act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', since: new Date().toISOString(), generation: 1 }]));
      await key(editorOf(), { key: 'Enter' });
      if (fake.pending('session.spawn')) await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' }));
      expect([invoked('session.spawn'), invoked('intent.startChat'), editorOf().editor.getText()]).toEqual([[], [], 'look around']);
    });

    it('checks the old attempt after an upgrade but binds an explicit fresh start', async () => {
      unconfirmed.set(A, { target, input: { checkout: '/srv/site', permission_mode: 'default', brief: 'first' }, attempt: 0, open: true, unknown: true });
      await type('build it');
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
      await act(() => fake.fail('session.spawn', 'Unconfirmed', 'internal', { refusal: 'unknown' }));
      const notice = useNotices.getState().notices.at(-1)!;
      const again = notice.kind === 'toast' ? notice.actions.find((a) => a.label === SPAWN_WORDS.startNew('mini')) : undefined;
      await act(async () => again!.run());
      expect(fake.pending('folder.entry')).toBe(1);
      await act(() => fake.reply('folder.entry', { status: 'stands', word: 'w.w' }));
      await waitFor(() => expect(invoked('intent.startChat')).toMatchObject([{ spawn: { folder: 'w.w' } }]));
      expect(unconfirmed.get(A)?.open).not.toBe(true);
      await act(() => fake.reply('intent.startChat', { joined: false }));
    });

    it('a reconnect to an older peer does not lose an outstanding start either', async () => {
      act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null }));
      await type('look around');
      says({ asking: true, cut: true });
      act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: new Date().toISOString(), carrier: 'relay', generation: 2, capabilities: [] }]));
      await key(editorOf(), { key: 'Enter' });
      if (fake.pending('session.spawn')) await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' }));
      expect(invoked('session.spawn')).toEqual([]);
    });

    it('a project start with a spawn grant needs no folder right, but losing that right on a binding never falls back to a project', async () => {
      act(() => useMachines.setState((s) => ({ machines: new Map([...s.machines].map(([ref, machine]) => [ref, { ...machine, owner: false, rights: ['spawn'] }])) })));
      const refused = async () => {
        act(() => void openChosenFolder(A, {}, fake.client));
        await answerFolder({ status: 'refused', reason: 'owners-only' });
      };
      await type('build it');
      await refused();
      await key(editorOf(), { key: 'Enter' });
      expect([invoked('folder.entry'), invoked('intent.startChat'), invoked('session.spawn')]).toEqual([[], [], []]);
      act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY }));
      await refused();
      expect(placeOf(A).at).toBe('none');
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(fake.pending('intent.startChat')).toBe(1));
      expect(invoked('intent.startChat')).toEqual([expect.objectContaining({ spawn: { checkout: '/srv/app', permission_mode: expect.any(String), until: 'ready' } })]);
      expect(invoked('folder.entry')).toEqual([]);
      await act(() => fake.reply('intent.startChat', { joined: false }));
    });

    it('keeps a large first file on disk after Enter is blocked during a cut, including an edit and closing the box', async () => {
      const bytes = 6 * 1024 * 1024;
      await type('read it');
      queueComposerAttachment(A, { files: [new File([new Uint8Array(bytes)], 'paper.pdf', { type: 'application/pdf' })], text: '' });
      await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('paper.pdf'));
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(fake.pending('folder.entry')).toBe(1));
      await act(() => fake.reply('folder.entry', { status: 'stands', word: 'w.w' }));
      await waitFor(() => expect(fake.pending('intent.startChat')).toBe(1));
      await act(() => fake.reply('intent.startChat', { joined: false }));
      const saved = () => (setup.patch.mock.calls.at(-1)?.[0].draft?.doc as JSONContent)?.attrs?.attachments?.[0]?.data?.length;
      expect(saved()).toBe(bytes * 4 / 3);
      says({ asking: true, cut: true });
      vi.useFakeTimers();
      await key(editorOf(), { key: 'Enter' });
      await act(() => vi.advanceTimersByTimeAsync(800));
      expect.soft(saved()).toBe(bytes * 4 / 3);
      await type(' please');
      cleanup(); // quit before the next debounce
      expect(saved()).toBe(bytes * 4 / 3);
      expect(JSON.stringify((setup.patch.mock.calls.at(-1)?.[0].draft?.doc as JSONContent)?.content)).toContain('please');
      expect(invoked('intent.startChat')).toHaveLength(1);
    });

    it('gives the box back while the machine is away for long, and its Send still starts no second', async () => {
      await type('build it');
      says({ asking: true, cut: true });
      expect(line()?.textContent).toContain('It isn’t known yet whether the chat started on mini');
      await type(' now');
      expect(editorOf().editor.getText()).toContain('now');
      await key(editorOf(), { key: 'Enter' });
      expect(invoked('folder.entry')).toEqual([]);
    });
  });

  // RW9 F2: the chat's middle says what became of the folder; nothing starts in another one of its name meanwhile
  it('sends nothing into a folder that isn’t the one opened, or whose machine left, keeps what is typed, and sends once it is right', async () => {
    const stub = stubIntent({}, {}, chosen);
    act(() => useRemoteSpawn.getState().choose(A, target));
    mount([{ index: 0, id: A }]);
    await type('build it');
    const send = () => primary();
    const held = async (words: string) => {
      expect(send().getAttribute('aria-disabled')).toBe('true');
      expect(accessibleDescription(send())).toContain(words);
      await key(editorOf(), { key: 'Enter' });
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
      expect([invoked('session.spawn'), invoked('session.projects.list'), stub.start.mock.calls]).toEqual([[], [], []]);
      expect(editorOf().editor.getText()).toBe('build it');
    };
    act(() => sayFolder(A, target, { at: 'refused', reason: 'replaced' }));
    await held('Another folder is in its place now');
    act(() => sayFolder(A, target, null));
    act(() => useMachines.getState().applyRoster([]));
    await held('mini is no longer one of your machines');
    act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 2, carrier: 'relay', capabilities: [] }]));
    expect(send().getAttribute('aria-disabled')).not.toBe('true');
    await key(editorOf(), { key: 'Enter' });
    await answerProjects([]);
    await answerFolder(standing());
    await waitFor(() => expect(useDialogs.getState().open).not.toBeNull());
    act(() => useDialogs.setState({ open: null }));
  });

  // Board ticket 421 (D11): `session.spawn` carries no set, so a chat that will start on another machine offers no Tools
  it('offers no Tools submenu while another machine is chosen, and offers it again once this one is', async () => {
    stubIntent({}, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('machineSettings.get')).toBe(1));
    await act(() => fake.reply('machineSettings.get', machineAnswer(FULL_MAWS_TOOL_SET)));
    const user = userEvent.setup();
    await user.click(plusOf());
    await screen.findByRole('menuitem', { name: /^Plugins/ });
    expect(screen.queryByRole('menuitem', { name: 'Tools' })).toBeNull();
    await user.keyboard('{Escape}');
    act(() => useRemoteSpawn.setState({ chosen: new Map() }));
    await user.click(plusOf());
    expect(await screen.findByRole('menuitem', { name: 'Tools' })).toBeTruthy();
  });

  it('does not reopen a previous writer’s trust card from the refusal notice', async () => {
    stubIntent({}, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' }));
    const notice = useNotices.getState().notices[0];
    const review = notice.kind === 'toast' ? notice.actions.find((a) => a.label === 'Review trust…') : undefined;
    try {
      act(() => setChatReader('other'));
      act(() => review!.run());
      expect(useDialogs.getState().open).toBeNull();
    } finally {
      act(() => setChatReader(undefined));
      useDialogs.setState({ open: null });
    }
  });

  it('starts in the stricter mode that is offered after a refusal, and not for another account', async () => {
    const stub = stubIntent({ permissionMode: 'acceptEdits' }, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    await act(() => fake.fail('session.spawn', 'refused', 'internal', { refusal: 'ceiling' }));
    const notice = useNotices.getState().notices[0];
    const offered = notice.kind === 'toast' ? notice.actions.find((a) => a.label === 'Start in Manual') : undefined;
    const modes = () => stub.patch.mock.calls.flatMap(([patch]) => (patch.permissionMode === undefined ? [] : [patch.permissionMode]));
    try {
      act(() => setChatReader('other'));
      await act(async () => offered!.run());
      expect([modes(), invoked('session.spawn').length]).toEqual([[], 1]);
    } finally {
      act(() => setChatReader(undefined));
    }
  });

  it('spawns on the chosen machine with the composer’s mode, says so while it runs, and keeps the text on a refusal', async () => {
    const stub = stubIntent({ permissionMode: 'acceptEdits' }, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect(invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'acceptEdits', brief: 'build it' }]);
    expect(fake.machines('session.spawn')).toEqual([OTHER_MACHINE]);
    expect(stub.start).not.toHaveBeenCalled();
    expect(within(composerOf(0)).getByRole('status', { name: 'Starting' }).textContent).toBe('Starting on mini…');
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['This project isn’t trusted on mini yet; review its trust there to start it']));
    expect(editorOf().editor.getText()).toBe('build it');
    expect(within(composerOf(0)).queryByRole('status', { name: 'Starting' })).toBeNull();
    expect(invoked('session.history.append')).toEqual([]);
    // P5 O7 M9: the refusal offers that machine's trust card; accepted, the same Send goes again with the trust
    const notice = useNotices.getState().notices[0];
    const review = notice.kind === 'toast' ? notice.actions.find((a) => a.label === 'Review trust…') : undefined;
    act(() => review!.run());
    const open = useDialogs.getState().open;
    expect(open).toMatchObject({ kind: 'remoteSetup', request: { kind: 'trust', tab: A, target: { machine: OTHER_MACHINE, checkout: '/srv/app' } } });
    act(() => {
      useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY, trust: 'accepted' });
      if (open?.kind === 'remoteSetup' && open.request.kind === 'trust') open.request.then?.();
      useDialogs.setState({ open: null });
    });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect(invoked('session.spawn').at(-1)).toEqual({ checkout: '/srv/app', permission_mode: 'acceptEdits', brief: 'build it', trust: 'accepted' });
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' })); // settled, so nothing is left starting
    await waitFor(() => expect(within(composerOf(0)).queryByRole('status', { name: 'Starting' })).toBeNull());
  });

  // 2026-11-06 (the machine first): a New chat tab with no project here starts on another machine once a place there is
  // chosen (its home here), and its Send waits while none is
  it('starts on the machine with no local project once a place there is chosen, and waits while none is', async () => {
    const none = { ...chosen, projectId: null, label: null, path: null };
    const stub = stubIntent({ permissionMode: 'default', location: null }, {}, none);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: null, key: null });
    mount([{ index: 0, id: A }]);
    await type('look around');
    await key(editorOf(), { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(invoked('session.spawn')).toEqual([]);
    expect(editorOf().editor.getText()).toBe('look around');
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null, label: 'No project' }));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect(invoked('session.spawn')).toEqual([{ checkout: HOME_CHECKOUT, permission_mode: 'default', brief: 'look around' }]);
    expect(stub.start).not.toHaveBeenCalled();
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'unknown-checkout' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toContain(SPAWN_WORDS.noHome('mini')));
  });

  // M4c fix wave 1 (review finding 2): this Mac's files are not offered, and a mention of one never goes to the machine
  it('offers none of this Mac’s files once another machine is chosen, and refuses to start with a mention of one', async () => {
    const stub = stubIntent({}, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('@no');
    await act(() => new Promise((resolve) => setTimeout(resolve, 200))); // past the search's debounce
    expect(invoked('git.lsFiles')).toEqual([]);
    act(() => void editorOf().editor.commands.setContent(docOf([paragraph(textNode('read '), mentionNode({ id: 'notes.txt', label: 'notes.txt', kind: 'file' }))])));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual([ON_THIS_MAC(['notes.txt'], 'mini')]));
    expect(invoked('session.spawn')).toEqual([]);
    expect(stub.start).not.toHaveBeenCalled();
    expect(editorOf().editor.getText()).toContain('read');
  });

  it('takes a file for the chosen machine, and back on this Mac refuses to start without it', async () => {
    const stub = stubIntent({}, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    queueComposerAttachment(A, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    act(() => useRemoteSpawn.getState().choose(A, null));
    await type('read it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toEqual([FILES_FOR_ANOTHER_MACHINE(['notes.txt'])]));
    expect(stub.start).not.toHaveBeenCalled();
    expect(isStarting(useComposerStore.getState(), A)).toBe(false);
    expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt');
  });
});

describe('unstarted send holds a starting state', () => {
  it('starts through C10 in the same tick, refuses a second Enter and a keystroke while starting, and keeps the text on a refusal', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await type('first message');
    const editor = editorOf();
    act(() => editor.focus());
    act(() => void editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    // before any microtask: the gate is set and C10 has the message
    expect(isStarting(useComposerStore.getState(), A)).toBe(true);
    expect(stub.start).toHaveBeenCalledWith({ content: 'first message', display: 'first message' });
    await waitFor(() => expect(primary().textContent).toBe('Starting…'));
    expect(greyed(primary())).toBe(true);
    expect(await addDirectoryState()).toBe('Session is starting…'); // W10: the "+" menu's item is gated as every chip is
    expect(accessibleDescription(within(composerOf(0)).getByRole('button', { name: /^Location/ }))).toContain('Session is starting…');
    await key(editor, { key: 'Enter' });
    expect(editor.getAttribute('contenteditable')).toBe('false'); // read-only: a keystroke changes nothing
    expect(stub.start).toHaveBeenCalledTimes(1);
    expect(editor.editor.getText()).toBe('first message');

    await stub.answer({ ok: false, error: 'missing_directory: /repo is gone' });
    await waitFor(() => expect(isStarting(useComposerStore.getState(), A)).toBe(false));
    expect(editor.editor.getText()).toBe('first message');
    expect(greyed(primary())).toBe(false);
    expect(await addDirectoryState()).toBeNull();
    expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([['missing_directory: /repo is gone', ['Retry']]]);
  });

  it('clears on an accepted start and stays gated while C10 holds the message, until it lets go', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await type('go');
    await key(editorOf(), { key: 'Enter' });
    act(() => stub.set({ message: { content: 'go', display: 'go' } }));
    await stub.answer({ ok: true });
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(invoked('session.history.append')).toEqual([{ appSessionId: A_ID, display: 'go', pastedContents: {}, project: '/repo' }]);
    expect(accessibleDescription(primary())).toBe('Your first message is with the setup above');
    expect(greyed(primary())).toBe(true);
    expect(await addDirectoryState()).toBe('Your first message is with the setup above');
    act(() => stub.set({ message: null }));
    await type('again');
    await waitFor(() => expect(greyed(primary())).toBe(false));
  });

  it('keeps its draft in the intent, never in C4’s drafts, and prefills through it', async () => {
    const stub = stubIntent({ draft: { doc: docOf([paragraph(textNode('kept in the intent'))]), attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('kept in the intent'));
    vi.useFakeTimers();
    for (const c of ['a', 'b', 'c', 'd', 'e']) {
      await type(c);
      act(() => void vi.advanceTimersByTime(100));
    }
    expect(stub.patch).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(750));
    expect(stub.patch).toHaveBeenCalledTimes(1);
    expect(stub.patch.mock.calls[0][0]).toMatchObject({ draft: { doc: { type: 'doc' } } });
    act(() => prefillComposer(A, { text: 'handed back' }));
    act(() => void vi.advanceTimersByTime(800));
    expect(stub.patch).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(stub.patch.mock.calls[1][0])).toContain('handed back');
    expect(invoked('session.drafts.set')).toEqual([]);
    expect(invoked('session.drafts.get')).toEqual([]);
  });

  it('restores no draft while C10 holds the first message (its intent may still carry the sent text)', async () => {
    const draft = { doc: docOf([paragraph(textNode('the sent text'))]), attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' };
    stubIntent({ draft, message: { content: 'the sent text', display: 'the sent text' } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(accessibleDescription(primary())).toBe('Your first message is with the setup above'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0))); // the draft's load has answered
    expect(editorOf().editor.getText()).toBe('');
  });

  it('writes no draft while starting, and none after an accepted start (C10 holds the message and refuses a patch meanwhile)', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    vi.useFakeTimers();
    await type('sent before the pause'); // a draft write is pending (750 ms)
    act(() => void vi.advanceTimersByTime(300));
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    expect(stub.start).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(2_000));
    expect(stub.patch).not.toHaveBeenCalled(); // the submission cancelled the pending write
    act(() => stub.set({ message: { content: 'sent before the pause', display: 'sent before the pause' } }));
    await stub.answer({ ok: true });
    act(() => void vi.advanceTimersByTime(2_000));
    expect(editorOf().editor.getText()).toBe('');
    expect(stub.patch).not.toHaveBeenCalled(); // no `patch({ draft: null })`: the intent's draft is left alone
  });

  it('writes the kept text again after a refused start', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    vi.useFakeTimers();
    await type('kept');
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    await stub.answer({ ok: false, error: 'invalid: bad location' });
    expect(stub.patch).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(800));
    expect(stub.patch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(stub.patch.mock.calls[0][0])).toContain('kept');
  });

  // W2 (C3): with no status line, the setup's phase shows in the composer's dock above the frame, before the record
  // exists and after (the record exists from the launch, before C3's first status), and only while it runs.
  it('the setup phase shows in the composer’s dock above the frame while it runs, before and after the record exists', async () => {
    const stub = stubIntent();
    const view = mount([{ index: 0, id: A }]);
    const setup = () => within(composerOf(0)).queryByRole('status', { name: 'Setup' });
    expect(setup()).toBeNull(); // nothing at rest: the unstarted tab is the heading and the frame
    act(() => stub.setPhase('Creating worktree one…'));
    await waitFor(() => expect(setup()?.textContent).toBe('Creating worktree one…'));
    expect(setup()!.compareDocumentPosition(composerOf(0).querySelector('[data-composer-frame]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => stub.setPhase(null));
    await waitFor(() => expect(setup()).toBeNull());
    view.unmount();
    useSessions.setState({ records: new Map([[A, pageRecord(A)]]), engine: new Map() });
    mount([{ index: 0, id: A }]);
    act(() => stub.setPhase('Starting…'));
    await waitFor(() => expect(setup()?.textContent).toBe('Starting…'));
    act(() => stub.setPhase(null));
    await waitFor(() => expect(setup()).toBeNull());
  });

  // C10's M6 finding: a failed setup keeps its tab and its intent, and C3 keeps the failed launch's exited status for
  // the id; with no record the tab is still unstarted (C5's pane rule), so the composer stays bound to the intent.
  it('binds the intent on a failed setup’s retained tab (an exited status, no record): editable chips, Send, and its draft in the intent', async () => {
    const stub = stubIntent();
    const s = useSessions.getState();
    useSessions.setState({ engine: new Map(s.engine).set(A, { ...pageStatus(A), process: 'exited' }) });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    const location = within(composerOf(0)).getByRole('button', { name: /^Location/ });
    expect([location.getAttribute('aria-label'), accessibleDescription(location)]).toEqual(['Location /repo', '/repo · Where this session will run']); // its tip's words, its description too (ticket 815)
    expect(await addDirectoryState()).toBeNull();
    vi.useFakeTimers();
    await type('after the failure');
    expect(primary().textContent).toBe('Send');
    expect(greyed(primary())).toBe(false);
    act(() => void vi.advanceTimersByTime(800));
    expect(stub.patch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(stub.patch.mock.calls[0][0])).toContain('after the failure');
    expect(invoked('session.drafts.set')).toEqual([]);
    vi.useRealTimers();
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    expect(stub.start).toHaveBeenCalledWith({ content: 'after the failure', display: 'after the failure' });
    await stub.answer({ ok: true }); // the session-owned flight outlives unmount; settle this test's start
  });

  // The C7/C10 seam: a chip opened on the intent's frame reads nothing from the engine, so the live frame that replaces
  // it at launch does not read either until a chip opens there; a read at launch would race C10's first message.
  it('reads no engine lists at launch for a chip opened while unstarted, only when one opens on the live frame', async () => {
    stubIntent();
    mount([{ index: 0, id: A }]);
    const user = userEvent.setup();
    await user.click(within(composerOf(0)).getByRole('button', { name: /^Location/ }));
    await user.keyboard('{Escape}');
    await user.click(within(composerOf(0)).getByRole('button', { name: /^Permission mode/ }));
    await user.keyboard('{Escape}');
    live(A);
    await waitFor(() => expect(within(composerOf(0)).getByRole('button', { name: /^Context window/ })).toBeTruthy()); // the live frame (its ring) replaced the intent's
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(invoked('session.listPermissionRules')).toEqual([]);
    expect(invoked('session.listModels')).toEqual([]);
    await user.click(within(composerOf(0)).getByRole('button', { name: /^Location/ }));
    await waitFor(() => expect(invoked('session.listPermissionRules')).toHaveLength(1));
  });
});

// P2-A start (2026-10-09; the execution document §5.4, superseding C12's send-to-resume): Send on a session with a
// record and no ready process acquires it through the human seam, then sends; the text stays in the locked editor until
// the host accepts it. `!` and `#` acquire too. Archived and foreign-held sessions refuse with their words.
describe('Send on a session with a record and no ready process', () => {
  const exitedBy = (appSessionId: AppSessionId, reason: 'budget' | 'stop') =>
    live(appSessionId, { status: { process: 'exited', exit: { code: 0, signal: null, reason, at: '2026-09-29T14:02:00.000Z', release: null } } });
  const READY = { status: 'ready', appSessionId: A_ID, launched: true, joined: false };
  beforeEach(() => useSetup.setState({ cards: new Map() }));

  it('an exited session (budget) starts on Send: the text stays locked until the host accepts it, then clears and is recorded', async () => {
    exitedBy(A, 'budget');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await waitFor(() => expect(greyed(primary())).toBe(false));
    expect(primary().getAttribute('aria-description')).toBe('Starts this session');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    expect(invoked('session.acquire')).toEqual([{ appSessionId: A_ID, reason: 'send' }]);
    expect(editorOf().editor.getText()).toBe('carry on');
    await act(() => fake.reply('session.acquire', READY));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'carry on' }]);
    expect(invoked('session.history.append')).toEqual([{ appSessionId: A_ID, display: 'carry on', pastedContents: {} }]);
  });

  // the card may be declined, so the box is not cleared as a send the host accepted clears it
  it('a trust card holds the message: nothing is sent, and the editor keeps the text', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() }));
    await waitFor(() => expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'trust', message: { content: 'carry on', display: 'carry on' } }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20))); // the submission has settled
    expect(editorOf().editor.getText()).toBe('carry on');
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.history.append')).toEqual([]);
  });

  // RW6: nothing was tried yet, so the words are still a draft and nothing repeats them
  it('a refusal says why, and the text stays', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'missing_directory', appSessionId: A_ID, directory: '/work/gone' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([['Directory not found: /work/gone', []]]));
    expect(editorOf().editor.getText()).toBe('carry on');
    expect([lineOf(), fake.intents.intents.size]).toEqual([null, 0]);
    expect(invoked('session.send')).toEqual([]);
  });

  // RW6: while the engine starts the box is already free, and until the message is handed over it can be taken back
  it('a message whose engine is starting stands in its line; Cancel gives its words back before what was typed since, and nothing goes', async () => {
    lineStep.after = 0;
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(lineOf()?.textContent).toContain('carry on'));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await type('with the tests');
    await act(async () => lineButton('Cancel').click());
    await waitFor(() => expect(editorOf().editor.getText()).toMatch(/^carry on\s+with the tests$/));
    expect(lineOf()).toBeNull();
    await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: A_ID, launched: true, joined: false }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(invoked('session.send')).toEqual([]);
  });

  it('a trust card met after the box was freed has its message back in the box', async () => {
    lineStep.after = 0;
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(lineOf()?.textContent).toContain('carry on'));
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe('carry on'));
    expect(lineOf()).toBeNull();
    expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'trust', message: { content: 'carry on' } });
  });

  it('`!` acquires before it runs; a trust card it meets carries no message and the text stays', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('!ls');
    await waitFor(() => expect(greyed(primary())).toBe(false));
    expect(primary().getAttribute('aria-description')).toBe('Starts this session');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() }));
    await waitFor(() => expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'trust', message: null }));
    expect(editorOf().editor.getText()).toBe('!ls');
    expect(invoked('session.bash')).toEqual([]);
    expect(invoked('session.send')).toEqual([]);
  });

  it('`!` on an exited session runs once the acquisition answers ready', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('!ls');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', READY));
    await waitFor(() => expect(invoked('session.bash')).toEqual([{ appSessionId: A_ID, command: 'ls' }]));
    await act(() => fake.reply('session.bash', { commandUuid: '22222222-2222-4222-8222-222222222222' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });
});
// P2-A end

// P5 O7 M2: a lane B session on another machine, its commands carried over that machine's RL2 link by main's adapter.
// RW6: a send on its way (A4's hold can take a minute), and one that did not go, is its line's. P5 O8 M6a: the draft is the member's
// own on the machine (`session.drafts.*`), or in this app's memory where the machine offers none.
// Board 951 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "Typing resumes", DL-18): the first
// keystroke in a released session's composer acquires the session, once per release, through Send's path; a refusal is
// not shown at the keystroke (Send reports it as before), and nothing but a released session is acquired by typing
describe('typing in a released session (board 951)', () => {
  const RELEASED_AT = '2026-12-02T10:00:00.000Z';
  const READY = { status: 'ready', appSessionId: A_ID, launched: true, joined: false };
  let revision = 0;
  const releasedAt = (at: string) => {
    live(A, { status: { process: 'exited', exit: { code: 0, signal: null, reason: 'budget', at, release: null } } });
    useSessions.getState().applyDigest(digest(A, { phase: 'idle', released: { at, reason: 'idle', limitKiB: null }, revision: (revision += 1) }), TEST_MACHINE); // a later digest is kept
  };
  // the session's machine reads `speculative` (main lists it for this Mac from its daemon's welcome)
  const onMachine = (capabilities: string[]) =>
    useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'this Mac', local: true, state: 'up', since: '2026-12-02T09:00:00.000Z', generation: 1, carrier: 'socket', capabilities }]);
  beforeEach(() => {
    useSetup.setState({ cards: new Map() });
    resetTypingResume();
    onMachine(['rl2.speculative-acquire']);
  });
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map() }));

  // perf-under-load M14's confirming review: a machine whose reader does not know `speculative` (an older daemon, an
  // older endpoint) is asked nothing at the keystroke, since it would drop the flag or refuse the request; Send acquires
  it('the keystroke asks nothing of a machine that does not list it, until it does', async () => {
    onMachine(['rl2.git-reads']);
    releasedAt(RELEASED_AT);
    mount([{ index: 0, id: A }]);
    await type('carry on');
    expect(invoked('session.acquire')).toEqual([]);
    onMachine(['rl2.speculative-acquire']); // it says so later: the next keystroke of the same release asks
    await type('!');
    await waitFor(() => expect(invoked('session.acquire')).toHaveLength(1));
  });

  it('the first keystroke acquires the session once; typing on does not; a later release acquires again', async () => {
    releasedAt(RELEASED_AT);
    mount([{ index: 0, id: A }]);
    await type('c');
    await waitFor(() => expect(invoked('session.acquire')).toEqual([{ appSessionId: A_ID, reason: 'send', options: { requireEmptyMessage: true, speculative: true } }])); // never a retained prompt; nothing of it shown before Send
    await type('arry on');
    expect(invoked('session.acquire')).toHaveLength(1);
    await act(() => fake.reply('session.acquire', READY));
    act(() => releasedAt('2026-12-02T11:00:00.000Z'));
    await type('!');
    await waitFor(() => expect(invoked('session.acquire')).toHaveLength(2));
    await type('!');
    expect(invoked('session.acquire')).toHaveLength(2);
  });

  it('a trust card at the keystroke shows nothing and docks nothing; the text stays', async () => {
    releasedAt(RELEASED_AT);
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() }));
    expect(useNotices.getState().notices).toEqual([]);
    expect(useSetup.getState().cards.get(A)).toBeUndefined();
    expect(editorOf().editor.getText()).toBe('carry on');
    expect(invoked('session.send')).toEqual([]);
  });

  it('a live session, an exited one that was not released, and an unstarted New chat acquire nothing by typing', async () => {
    live(A);
    live(B, { status: { process: 'exited', exit: { code: 0, signal: null, reason: 'stop', at: RELEASED_AT, release: null } } });
    mount([{ index: 0, id: A }, { index: 1, id: B }]);
    await type('still here', 0);
    await type('stopped by hand', 1);
    expect(invoked('session.acquire')).toEqual([]);
    cleanup();
    useSessions.setState({ records: new Map(), engine: new Map(), digests: new Map() });
    stubIntent();
    mount([{ index: 0, id: A }]);
    await type('a new chat');
    expect(invoked('session.acquire')).toEqual([]);
  });
});

describe('attachments to a remote terminal', () => {
  const R = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
  const report = (capabilities: string[]) => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities }]);
  beforeEach(() => {
    resetRemoteLaneBStore();
    report(['rl2.terminal-media']);
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', availability: 'foreign_held' }), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
    applyLaneAState(R, laneAState(R, { engineSessionId: 'eng-r', link: { state: 'up', refusal: null, carrier: 'relay', member: 'm', clientClass: 'native-mac', rights: [], reason: null } }));
    window.maws!.pathForFile = () => '/Users/me/notes.txt';
  });
  afterEach(() => {
    resetUploadFollows();
    resetLaneAWatches();
    resetLaneAStore();
    forgetSubmissions();
  });
  const drop = (file: File) => fireEvent.drop(editorOf().closest('[data-key-sink="composer"]')!, { dataTransfer: { files: [file] } });

  it('lets a stopped remote terminal take a message, but not a command or file', async () => {
    report(['rl2.terminal-wakes', 'rl2.terminal-media']);
    applyLaneAState(R, laneAState(R, { engineSessionId: 'eng-r', bridge: 'none', launch: null, wake: true, ops: [], controls: {}, reason: 'the session is not running' }));
    mount([{ index: 0, id: R }]);
    await type('carry on');
    expect(greyed(primary())).toBe(false);
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('laneA.send')).toEqual([{ appSessionId: 'eng-r', text: 'carry on' }]));
    expect(fake.machines('laneA.send')).toEqual([OTHER_MACHINE]);
    await act(() => fake.reply('laneA.send', { state: 'entered', key: null }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    drop(new File(['%PDF-'], 'one.pdf', { type: 'application/pdf' }));
    await type('/rename next');
    await key(editorOf(), { key: 'Enter' });
    expect(invoked('laneA.send')).toHaveLength(1);
    expect([...invoked('laneA.command'), ...invoked('laneA.media'), ...invoked('session.acquire')]).toEqual([]);
  });

  it('never sends a local path or stages a generic upload for a dropped or picked file', async () => {
    mount([{ index: 0, id: R }]);
    await type('look');
    drop(new File(['hi'], 'notes.txt', { type: 'text/plain' }));
    const user = userEvent.setup();
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: /files|PDFs/i }));
    await waitFor(() => expect(invoked('layout.pickFiles')).toHaveLength(1));
    expect(editorOf().editor.getText().trim()).toBe('look');
    expect(within(composerOf(0)).queryByRole('list', { name: 'attachments' })).toBeNull();
    expect(useNotices.getState().notices.map((n) => n.text)).toContainEqual(expect.stringMatching(/images.*PDFs/));
  });

  it('explains why an older host cannot take a photo and refuses a drop there too', async () => {
    report([]);
    mount([{ index: 0, id: R }]);
    await userEvent.setup().click(plusOf());
    const photos = await screen.findByRole('menuitem', { name: 'Photos…' });
    expect(photos.getAttribute('aria-disabled')).toBe('true');
    drop(new File(['%PDF-'], 'one.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toContainEqual(expect.stringMatching(/update MAWS on mini/i)));
    expect(within(composerOf(0)).queryByRole('list', { name: 'attachments' })).toBeNull();
  });

  it('a closed upload control accepts queued text, but never discards a queued drawing', async () => {
    report([]);
    mount([{ index: 0, id: R }]);
    const text = { files: [], text: 'read this' };
    const drawing = { files: [new File(['drawing'], 'drawing.png', { type: 'image/png' })], text: 'Drawing A' };
    act(() => {
      queueComposerAttachment(R, text);
      queueComposerAttachment(R, drawing);
    });
    await waitFor(() => expect(useNotices.getState().notices.map((n) => n.text)).toContainEqual(expect.stringMatching(/update MAWS on mini/i)));
    await act(async () => {});
    expect(useComposerStore.getState().attachmentQueue.get(R)).toEqual([drawing]);
    expect(editorOf().editor.getText().trim()).toBe('read this');
  });

  it('blocks a partial send until both a dropped batch and an open picker finish reading', async () => {
    const picker = fakeClient();
    const bridge = window.maws!;
    window.maws = { ...bridge, invoke: ((name, input, target) => name === 'layout.pickFiles'
      ? picker.client.invoke('layout.pickFiles', input as never)
      : bridge.invoke(name, input, target)) as PreloadBridge['invoke'] };
    mount([{ index: 0, id: R }]);
    await type('read');
    const first = new File(['%PDF-'], 'first.pdf', { type: 'application/pdf' });
    const second = new File(['%PDF-'], 'second.pdf', { type: 'application/pdf' });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    vi.spyOn(second, 'arrayBuffer').mockImplementation(async () => { await gate; return first.arrayBuffer(); });
    fireEvent.drop(editorOf().closest('[data-key-sink="composer"]')!, { dataTransfer: { files: [first, second] } });
    const strip = () => within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent;
    await waitFor(() => expect(strip()).toContain('first.pdf'));
    await key(editorOf(), { key: 'Enter' });
    expect(invoked('intent.begin')).toEqual([]);
    expect(useNotices.getState().notices.map((n) => n.text)).toContainEqual(expect.stringMatching(/finish loading/i));
    const user = userEvent.setup();
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: /files|PDFs/i }));
    await waitFor(() => expect(picker.pending('layout.pickFiles')).toBe(1));
    finish();
    await waitFor(() => expect(strip()).toContain('second.pdf'));
    await key(editorOf(), { key: 'Enter' });
    expect(invoked('intent.begin')).toEqual([]);
    await act(() => picker.reply('layout.pickFiles', { files: [{ path: '/picked.pdf', name: 'picked.pdf', bytes: 5, mediaType: 'application/pdf', data: 'JVBERi0=' }] }));
    await waitFor(() => expect(strip()).toContain('picked.pdf'));
    expect(editorOf().editor.getText().trim()).toBe('read');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('laneA.media')).toMatchObject([{ files: [{ name: 'first.pdf' }, { name: 'second.pdf' }, { name: 'picked.pdf' }] }]));
    await act(() => fake.reply('laneA.media', { state: 'refused', code: 'busy', message: 'busy' }));
  });

  async function attachAndSend() {
    mount([{ index: 0, id: R }]);
    await type('read');
    drop(new File(['%PDF-'], 'one.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('one.pdf'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('laneA.media')).toEqual([{ appSessionId: 'eng-r', shown: 'launch-1', files: [{ name: 'one.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' }] }]));
    expect(fake.machines('laneA.media')).toEqual([OTHER_MACHINE]);
    expect([...invoked('session.acquire'), ...invoked('files.upload'), ...invoked('laneA.send')]).toEqual([]);
  }

  it('takes the picker’s selection when the prior send settles while the picker is open', async () => {
    const picker = fakeClient();
    const bridge = window.maws!;
    window.maws = { ...bridge, invoke: ((name, input, target) => name === 'layout.pickFiles'
      ? picker.client.invoke('layout.pickFiles', input as never)
      : bridge.invoke(name, input, target)) as PreloadBridge['invoke'] };
    await attachAndSend();
    const user = userEvent.setup();
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: /Images and PDFs/i }));
    await waitFor(() => expect(picker.pending('layout.pickFiles')).toBe(1));
    await act(() => fake.reply('laneA.media', { state: 'done', result: { upload: 'up-1' } }));
    await waitFor(() => expect(invoked('laneA.send')).toHaveLength(1));
    await act(() => fake.reply('laneA.send', { state: 'entered', key: null }));
    await act(() => picker.reply('layout.pickFiles', { files: [{ path: '/picked.pdf', name: 'picked.pdf', bytes: 5, mediaType: 'application/pdf', data: 'JVBERi0=' }] }));
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('picked.pdf'));
  });

  it('sends no words after an unconfirmed remote upload and keeps both on its line', async () => {
    await attachAndSend();
    await act(() => fake.reply('laneA.media', { state: 'unknown', why: 'gone' }));
    await waitFor(() => expect(lineOf()?.textContent).toMatch(/check the transcript/i));
    expect([...fake.intents.intents.values()]).toMatchObject([{ stands: 'unknown', doc: { doc: { attrs: { attachments: [{ name: 'one.pdf' }] } } } }]);
    expect(invoked('laneA.send')).toEqual([]);
  });

  it('a confirmed upload after a long cut leaves the caption for a new press', async () => {
    await attachAndSend();
    await act(() => fake.reply('laneA.media', { state: 'done', result: { upload: 'up-1', interrupted: true } }));
    expect(invoked('laneA.send')).toEqual([]);
    await waitFor(() => expect(lineOf()?.textContent).toMatch(/connection was interrupted/i));
    expect([...fake.intents.intents.values()]).toMatchObject([{ stands: 'not-sent', less: true, text: 'read', doc: { doc: { attrs: { attachments: [] } } } }]);
    expect(invoked('intent.send')).toMatchObject([{ name: 'laneA.media', remaining: { text: 'read', doc: { doc: { attrs: { attachments: [] } } } } }]);
  });

  it('once the upload went, Send again retries only the refused words', async () => {
    await attachAndSend();
    await act(() => fake.reply('laneA.media', { state: 'done', result: { upload: 'up-1' } }));
    await waitFor(() => expect(invoked('laneA.send')).toEqual([{ appSessionId: 'eng-r', text: 'read', shown: 'launch-1' }]));
    await act(() => fake.reply('laneA.send', { state: 'refused', key: null, code: 'busy', reason: 'busy' }));
    await waitFor(() => expect(lineOf()?.textContent).toMatch(/images or PDFs went/i));
    expect([...fake.intents.intents.values()]).toMatchObject([{ stands: 'not-sent', less: true, doc: { doc: { attrs: { attachments: [] } } } }]);
    await act(async () => lineButton('Send again').click());
    await waitFor(() => expect(invoked('laneA.send')).toHaveLength(2));
    expect(invoked('laneA.send')[1]).toMatchObject({ text: 'read', shown: 'launch-1' });
    expect(invoked('laneA.media')).toHaveLength(1);
    await act(() => fake.reply('laneA.send', { state: 'entered', key: { writer: 'maws/m', seq: 1 }, uuid: 'row-1' }));
  });
});

describe('a lane B session on another machine', () => {
  const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  let remote: FakeClient;
  beforeEach(() => {
    resetRemoteLaneBStore();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
    const s = useSessions.getState();
    useSessions.setState({
      listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]),
      listedMachines: new Set([OTHER_MACHINE]),
      records: new Map(s.records).set(R, addressing.output('session.get').lift(record('app-r'), OTHER_MACHINE)!),
      engine: new Map(s.engine).set(R, addressing.output('engine.sessions').lift([status('app-r')], OTHER_MACHINE)[0]!),
      recordsVersion: s.recordsVersion + 1,
    });
    resetRemoteDrafts();
    resetReaderRows(); // P5 O8 M6a
    resetRemoteUploads(); // P5 O7 M4
    resetRemoteSpawn(); // P5 O7 M4
    resetStops();
    remote = fakeClient({ 'session.queue.list': { entries: [], paused: false, pauseReason: null }, 'session.history.list': { entries: [] }, 'session.history.append': undefined, 'session.interrupt': { stillQueued: [], cancelled: [] }, 'session.drafts.get': null, 'session.drafts.set': undefined });
    serve(remote);
  });
  const noticesOf = () => useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)]);
  const serve = (by: FakeClient) => {
    offIntents();
    window.maws = preloadOf(by);
    offIntents = connectIntents(ipc);
  };

  it('recalls a queued prompt when the remote append lands after release, even if older reads finish last', async () => {
    lineStep.after = 0;
    remote = fakeClient({ 'session.queue.list': { entries: [], paused: true, pauseReason: 'interrupt' }, 'session.drafts.get': null, 'session.drafts.set': undefined });
    serve(remote);
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'queued', queueId: 'q-1' }));
    const older = remote.pending('session.history.list');
    expect(older).toBeGreaterThan(0);
    await act(() => remote.reply('session.history.append', undefined));
    expect(remote.pending('session.history.list')).toBe(older + 1);
    const entry = { sessionId: 'eng-app-r', display: 'over there', pastedContents: {}, source: 'maws', at: '2026-12-30T10:00:00.000Z' };
    await act(() => remote.reply('session.history.list', { entries: [entry] }, older));
    for (let i = 0; i < older; i++) await act(() => remote.reply('session.history.list', { entries: [] }));
    await key(editorOf(), { key: 'ArrowUp' });
    expect(editorOf().editor.getText()).toBe('over there');
  });

  it('asks the local picker for upload bytes, never passing the other machine’s directory', async () => {
    mount([{ index: 0, id: R }]);
    const user = userEvent.setup();
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: 'Files…' }));
    await waitFor(() => expect(remote.invoked('layout.pickFiles')).toHaveLength(1));
    expect(remote.invoked('layout.pickFiles')).toEqual([{ kind: 'files', multiple: true, directory: null, upload: true }]);
    await act(() => remote.reply('layout.pickFiles', { files: [{ path: '/Users/me/log', name: 'log', data: 'YWJj', bytes: 3, mediaType: null }] }));
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('log'));
    expect(editorOf().editor.getText()).not.toContain('/Users/me');
  });

  it('keeps the words while the machine has not answered, and clears them once it took the message', async () => {
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    const leaving = () => document.querySelector('[data-leaving-words]')?.textContent ?? null;
    expect(leaving()).toBe('over there');
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(leaving()).toBeNull());
    expect(editorOf().editor.getText()).toBe('');
    expect(lineOf()).toBeNull();
    expect(remote.invoked('session.history.append')).toEqual([{ appSessionId: 'app-r', conversation: 'eng-app-r', display: 'over there', pastedContents: {} }]);
  });

  // Board 525: another member's session refuses the words at the member's grade (View): the refusal says so with whom to
  // ask, and the composer closes, naming Converse and the owner, the editor read-only
  it('closes on another member’s session once the machine refused a send at the member’s grade, naming Converse and the owner', async () => {
    resetReader();
    const ana = { id: 'member-ana', email: 'ana@example.test', name: 'Ana' };
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r', { owners: [ana.id], mine: false }), appId: R }]]), members: new Map([[ana.id, ana]]), member: 'member-me' });
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    await act(() => remote.fail('session.send', 'session.send: refused grade by machine mini', 'internal', { refusal: 'grade' }));
    await waitFor(() => expect(lineOf()?.textContent).toContain(READER.notSent('Ana')));
    expect(lineOf()!.textContent).toContain('over there'); // the words, beside why
    expect(useNotices.getState().notices).toEqual([]);
    expect(within(composerOf(0)).getByRole('status', { name: 'Your access' }).textContent).toBe(READER.cantTalk('Ana'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toContain(READER.cantTalk('Ana'));
    await waitFor(() => expect(editorOf().getAttribute('contenteditable')).toBe('false'));
    resetReader();
  });

  // The overlay rule: a link down closes nothing for a minute (A4 holds the act), so while the machine reconnects a running
  // turn keeps its Stop, and Stop reaches main's hold. The UX wave (U9, M3; the ticket on a pane kept through a link's loss): once the machine is offline, Send and Stop
  // are disabled with UC-7.5's sentence, and nothing is sent.
  const runningWithLinkDown = (roster: Pick<MachineState, 'since' | 'generation'>) =>
    act(() => {
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', ...roster }]);
      useSessions.setState({ engine: new Map(useSessions.getState().engine).set(R, addressing.output('engine.sessions').lift([status('app-r', { engineState: 'running', turn: humanTurn })], OTHER_MACHINE)[0]!) });
      applyRemoteSession(remoteSessionState(R, { stream: 'paused', link: { state: 'down', carrier: null, refusal: null, member: 'member-1', rights: [] } }));
    });
  it('keeps Stop on a running turn while the machine reconnects', async () => {
    runningWithLinkDown({ since: new Date().toISOString(), generation: 1 });
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(greyed(primary())).toBe(false);
    await act(async () => primary().click());
    await waitFor(() => expect(remote.invoked('session.interrupt')).toHaveLength(1));
  });

  // RW6 (docs/doperpowers/specs/2026-12-28-rw6-wait-report.md): main as it answers a press while the machine can't be reached:
  // the record is ended in the step in which it is made, and may wait
  const unreached = () => {
    remote = fakeClient({
      'session.queue.list': { entries: [], paused: false, pauseReason: null }, 'session.history.list': { entries: [] }, 'session.drafts.get': null, 'session.drafts.set': undefined,
      'intent.begin': ({ id, to, text, doc, draft, pressedAt }: Intent) => {
        remote.intents.add({ id, to, text, doc, draft, pressedAt, machine: 'mini', stands: 'not-sent', why: 'Not sent: mini doesn’t answer', code: 'offline', waitable: true });
        return { id, joined: false, press: 1 };
      },
    });
    serve(remote);
  };
  const OFFLINE = { since: new Date(Date.now() - 5 * 60_000).toISOString(), generation: 1 };

  // the defect: Send stays closed, or its press does nothing without a word, and nobody can choose to wait
  it('takes a message while the machine is offline: its line says that it didn’t go, and offers to wait; Stop stays closed', async () => {
    unreached();
    runningWithLinkDown(OFFLINE);
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toContain('Stop is unavailable while mini doesn’t answer.');
    await type('kept for later');
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(greyed(primary())).toBe(false);
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(lineOf()?.textContent).toContain('Not sent: mini doesn’t answer'));
    expect(lineButton('Send when mini is back')).toBeTruthy();
    expect(editorOf().editor.getText()).toBe('');
    expect([remote.invoked('session.send'), remote.invoked('session.steer'), remote.invoked('intent.send'), noticesOf()]).toEqual([[], [], [], []]);
  });

  it('takes one on a view kept from before while the machine is offline, and none on it while the link is up', async () => {
    unreached();
    runningWithLinkDown(OFFLINE);
    act(() => useRemoteLaneB.setState({ views: new Map([[R, { state: 'last-known', reason: 'route', missing: [], verifies: true, kept: true }]]) }));
    mount([{ index: 0, id: R }]);
    await type('kept for later');
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(greyed(primary())).toBe(false);
    act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: new Date().toISOString(), generation: 2, carrier: 'relay' }]));
    await waitFor(() => expect(greyed(primary())).toBe(true));
    await key(editorOf(), { key: 'Enter' });
    expect(remote.invoked('intent.begin')).toEqual([]);
    expect(noticesOf(), 'a press never does nothing without a word').toEqual([['Catching up with mini…', []]]);
  });

  it('drains text-only insertions into a remote terminal without a file upload', async () => {
    useSessions.setState({ records: new Map(), engine: new Map(), listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r', { lane: 'A' }), appId: R }]]) });
    applyLaneAState(R, laneAState(R));
    mount([{ index: 0, id: R }]);
    await type('here');
    act(() => queueComposerAttachment(R, { files: [], text: 'adopt this' }));
    await waitFor(() => expect(editorOf().editor.getText()).toContain('adopt this'));
    expect(noticesOf()).toEqual([]);
    resetLaneAStore();
  });

  it('follows a remote terminal’s late folder for mentions and the branch without making it an app session', async () => {
    useSessions.setState({ records: new Map(), engine: new Map(), listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r', { lane: 'A' }), appId: R }]]) });
    applyLaneAState(R, laneAState(R));
    mount([{ index: 0, id: R }]);
    await type('@notes');
    expect(remote.invoked('git.lsFiles')).toEqual([]);
    const folder = (branch: string) => act(() => applyRemoteTerminal({ appSessionId: R, standing: 'held', record: record(R, { agentFolder: { checkout: '/srv/site', cwd: '/srv/site/src', branch, linked: true } }) }));
    folder('terminal-work');
    await waitFor(() => expect(remote.invoked('git.lsFiles')).toContainEqual({ directory: '/srv/site/src', query: 'notes', limit: 30 }));
    expect(composerOf(0).textContent).toContain('terminal-work');
    folder('next-checkout');
    await waitFor(() => expect(composerOf(0).textContent).toContain('next-checkout'));
    expect(useSessions.getState().records.has(R)).toBe(false);
    expect(remote.invoked('session.acquire')).toEqual([]);
    resetTerminalRecords();
    resetLaneAStore();
  });

  // the defect: a terminal's Send stays closed by its own port, which can't act while the link is down
  it.each([['offline', OFFLINE], ['reconnecting', { since: new Date().toISOString(), generation: 1 }]])('takes one for a terminal session there too, its machine %s', async (_phase, roster) => {
    unreached();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', ...roster }]);
    useSessions.setState((s) => ({ records: new Map([...s.records].filter(([id]) => id !== R)), engine: new Map(), listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r', { lane: 'A' }), appId: R }]]), recordsVersion: s.recordsVersion + 1 }));
    act(() => applyLaneAState(R, laneAState(R, { link: { state: 'down', refusal: null, carrier: null, member: null, clientClass: null, rights: [], reason: 'mini doesn’t answer' } })));
    mount([{ index: 0, id: R }]);
    await type('kept for later');
    await waitFor(() => expect(greyed(primary())).toBe(false));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(lineOf()?.textContent).toContain('Not sent: mini doesn’t answer'));
    expect(noticesOf()).toEqual([]);
    resetLaneAStore();
  });

  // the defect: a file or a command is taken as if it could wait, or Enter does nothing and says nothing
  it.each(['a file', 'a command'])('keeps Send closed with its reason for %s while the machine is offline, and Enter says it', async (what) => {
    unreached();
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    runningWithLinkDown(OFFLINE);
    mount([{ index: 0, id: R }]);
    if (what === 'a file') {
      await type('look');
      queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
      await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    } else await type('/deploy to staging');
    await waitFor(() => expect(accessibleDescription(primary())).toContain('Send is unavailable while mini doesn’t answer.'));
    expect(greyed(primary())).toBe(true);
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(noticesOf()).toEqual([['Send is unavailable while mini doesn’t answer.', []]]));
    expect(remote.invoked('intent.begin')).toEqual([]);
    expect(editorOf().editor.getText().trim(), 'the draft stays').toBe(what === 'a file' ? 'look' : '/deploy to staging');
  });

  // P5 O7 M4 ("What a drop sends", "Uploads in parts"): a file goes up to the machine first, once, its parts shown on its
  // tile; then one send carries the text with the file's path there as a mention relative to the working directory
  it('uploads a dropped file before the message, which mentions its path on the machine', async () => {
    window.maws = { ...preloadOf(remote), pathForFile: () => '/Users/me/notes.txt' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('look');
    queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    expect(editorOf().editor.getText().trim()).toBe('look'); // no local path mentioned
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    expect(remote.invoked('files.upload')).toEqual([{ appSessionId: 'app-r', files: [{ name: 'notes.txt', bytes: 'aGk=' }] }]);
    act(() => remote.event('remote.upload', { appSessionId: 'app-r', file: 0, name: 'notes.txt', sent: 1, parts: 1 }, OTHER_MACHINE));
    expect(within(composerOf(0)).getByRole('status', { name: 'notes.txt upload' }).textContent).toBe('Uploading 1 of 1');
    await act(() => remote.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.0.txt'] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'look\n\n@.claude/desk-uploads/app-r/u.0.txt' }]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(within(composerOf(0)).queryByRole('list', { name: 'attachments' })).toBeNull();
  });

  it('keeps the text and the file when its upload fails, with the words, and sends nothing', async () => {
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('look');
    queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.fail('files.upload', 'Not sent: mini doesn’t answer', 'host_unavailable'));
    await waitFor(() => expect(noticesOf()).toEqual([['Not sent: mini doesn’t answer', []]]));
    expect(remote.invoked('session.send')).toEqual([]);
    expect(editorOf().editor.getText().trim()).toBe('look');
    expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt');
  });

  it('says on its line that an upload failed once the box is free; Edit gives the text and the file back before what was typed since', async () => {
    lineStep.after = 0;
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('look');
    queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(lineOf()?.textContent).toContain('Sending…'));
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await waitFor(() => expect(within(composerOf(0)).queryByRole('list', { name: 'attachments' })).toBeNull());
    await type('and next');
    await act(() => remote.fail('files.upload', 'mini doesn’t answer', 'host_unavailable'));
    await waitFor(() => expect(lineOf()?.textContent).toContain('Not sent: mini doesn’t answer'));
    expect([noticesOf(), remote.invoked('session.send')]).toEqual([[], []]);
    await act(async () => lineButton('Edit').click());
    await waitFor(() => expect(editorOf().editor.getText()).toMatch(/^look\s+and next$/));
    expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt');
    expect(lineOf()).toBeNull();
  });

  // P5 O7 M4 (the M4b report's order for a spawn with attachments): the session a New chat tab spawned is handed that
  // tab's document; its composer, once open, sends it once through the remote path: the files up, then one message
  // M4c fix wave 1 (review finding 3): an idle worktree session (no engine status) runs in its worktree, where main
  // writes the uploads, so the mention is relative to the worktree, not to the checkout it was made from. The record is
  // the index's shape: a session in a worktree has its directory inside it (UX wave U8c-2: the selector's `cwd` is the
  // record's directory)
  const idleInWorktree = () => {
    const WT = '/work/app-r/.claude/worktrees/feature';
    const s = useSessions.getState();
    const engine = new Map(s.engine);
    engine.delete(R);
    useSessions.setState({ engine, records: new Map(s.records).set(R, addressing.output('session.get').lift({ ...record('app-r'), directory: WT, worktree: { path: WT, branch: 'feature' } }, OTHER_MACHINE)!), recordsVersion: s.recordsVersion + 1 });
    return `${WT}/.claude/desk-uploads/app-r/u.0.txt`;
  };

  it('mentions an upload to an idle worktree session relative to its worktree', async () => {
    const uploaded = idleInWorktree();
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('look');
    queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.reply('files.upload', { status: 'ok', paths: [uploaded] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'look\n\n@.claude/desk-uploads/app-r/u.0.txt' }]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });

  it('sends the document a spawn handed it once it opens: its file goes up, then one message names it', async () => {
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    const notes = { id: 'h1', kind: 'file' as const, name: 'notes.txt', mediaType: 'text/plain', bytes: 2, data: 'aGk=', persisted: true };
    rememberRemoteDraft(R, docOf([paragraph(textNode('read this'))], [notes]));
    queueFirstSend(R);
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.0.txt'] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'read this\n\n@.claude/desk-uploads/app-r/u.0.txt' }]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(takeFirstSend(R)).toBe(false);
  });

  // UX wave U6e (board ticket 675; the check on the architect's bound for an engine plugin's fill): the first send of a
  // spawned session goes with no press of the person's, once the handed document is restored. A plugin's fill that lands
  // first must not go out in the document's place.
  it('the first send of a spawned session never sends a plugin’s fill that landed before the handed document', async () => {
    rememberRemoteDraft(R, docOf([paragraph(textNode('read this'))], []));
    queueFirstSend(R);
    mount([{ index: 0, id: R }]);
    let filled = false;
    act(() => void (filled = useComposerStore.getState().focusTargets.get(R)?.prompt?.fill('the plugin’s words', 'replace') ?? false));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    expect(JSON.stringify(remote.invoked('session.send'))).not.toContain('the plugin’s words');
    // the fill was refused while the document waited to go, and the document went as handed
    expect(filled).toBe(false);
    await waitFor(() => expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'read this' }]));
    expect(firstSendPending(R)).toBe(false);
    // the send answered, so no submission of this session is left in flight for the cases after it
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });

  // UX wave U6b-5a (Decision Log 14 (v)): an attach to a spawned session's box waits for its first send, which goes as
  // handed; the block is never sent without a press. The box cannot send until the session's send is available.
  const docNow = () => (editorOf().editor as unknown as { getJSON(): ComposerDoc }).getJSON();
  it('never adds a file reference to an automatic first send while waiting for capability', async () => {
    rememberRemoteDraft(R, docOf([paragraph(textNode('handed draft'))], []));
    queueFirstSend(R);
    act(() => applyRemoteSession(remoteSessionState(R, { controls: { ...ALL_OPEN, send: { available: false, reason: 'not yet' } } })));
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('handed draft'));
    const add = useComposerStore.getState().focusTargets.get(R)!.addReference!;
    act(() => expect(add('a.ts:1', '/tmp/a.ts:1')).toBe(false));
    act(() => applyRemoteSession(remoteSessionState(R)));
    await waitFor(() => expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'handed draft' }]));
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    act(() => expect(add('a.ts:1', '/tmp/a.ts:1')).toBe(true));
    expect(remote.invoked('session.send')).toHaveLength(1);
  });

  it('an attach to a spawned session waits for its first send, which goes without the block; the box takes the block after', async () => {
    rememberRemoteDraft(R, docOf([paragraph(textNode('read this'))], []));
    queueFirstSend(R);
    act(() => applyRemoteSession(remoteSessionState(R, { controls: { ...ALL_OPEN, send: { available: false, reason: 'not yet' } } })));
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('read this'));
    const watch: { outcome: AttachOutcome | null } = { outcome: null };
    void attachPasted(R, 'npm test').then((said) => (watch.outcome = said));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 300))));
    expect(attachedIn(docNow())).toEqual([]); // not put in before the first send
    expect(remote.invoked('session.send')).toEqual([]);
    expect(watch.outcome).toBeNull();
    act(() => applyRemoteSession(remoteSessionState(R))); // the session can take a message now
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'read this' }]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(watch.outcome).not.toBeNull());
    expect(['taken', 'added']).toContain(watch.outcome!.kind);
    expect(attachedIn(docNow())).toHaveLength(1);
    expect(editorOf().editor.getText()).not.toContain('read this');
    expect(remote.invoked('session.send')).toHaveLength(1);
  });

  // P5 O7 M8 ("The attachment"): a dropped PDF reaches the model as a document block, as a local drop's does: its upload
  // is named in the send's `uploads` (main drops them for a machine that doesn't read them), its mention kept in the text
  const dropPdf = async () => {
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('read');
    queueComposerAttachment(R, { files: [new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('paper.pdf'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.0.pdf'] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
  };
  const PDF_SEND = { appSessionId: 'app-r', content: 'read\n\n@.claude/desk-uploads/app-r/u.0.pdf', uploads: [{ uploadId: 'u.0.pdf', as: 'document' }] };

  it('sends a dropped PDF as a document too: its upload named in the send’s uploads, its mention kept in the text', async () => {
    await dropPdf();
    expect(remote.invoked('session.send')).toEqual([PDF_SEND]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });

  // RW6: from 300 ms the message's line has the words, whatever becomes of them, and the box is the next message's
  describe('a message whose line stands', () => {
    let kept: unknown; // the draft its machine keeps
    beforeEach(() => {
      lineStep.after = 0;
      kept = null;
      remote = fakeClient({ 'session.queue.list': { entries: [], paused: false, pauseReason: null }, 'session.history.list': { entries: [] }, 'session.drafts.get': () => kept, 'session.drafts.set': (input: unknown) => void (kept = (input as { draft: unknown }).draft) });
      serve(remote);
    });
    afterEach(forgetSubmissions); // the sends these leave out are not the next box's
    const messages = () => [...remote.intents.intents.values()];
    async function sent(text = 'over there') {
      const view = mount([{ index: 0, id: R }]);
      await type(text);
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(remote.pending('session.send')).toBe(1));
      await waitFor(() => expect(lineOf()?.textContent).toContain(text));
      return view;
    }

    // a frame that shows the words twice, or nowhere, is what the person would see as a flicker
    it('takes the words from the box in one step, and the box is free: the same words go again as another message', async () => {
      mount([{ index: 0, id: R }]);
      await type('over there');
      const frames: string[] = [];
      const look = () => frames.push([editorOf().editor.getText(), lineOf()?.querySelector('[data-row-text]')?.textContent ?? ''].join('|'));
      const watch = new MutationObserver(() => void setTimeout(look, 0)); // after the step's microtasks, before the next paint
      watch.observe(composerOf(0), { childList: true, subtree: true, characterData: true });
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(frames.at(-1)).toBe('|over there'));
      watch.disconnect();
      expect(new Set(frames.filter((frame) => frame !== 'over there|'))).toEqual(new Set(['|over there']));
      await type('over there');
      await key(editorOf(), { key: 'Enter' });
      await waitFor(() => expect(remote.invoked('session.send')).toHaveLength(2));
      expect(messages().map(({ text }) => text)).toEqual(['over there', 'over there']);
    });

    it('says its machine is being asked, with nothing to press, and says why once nobody can say; Send again sends its own words', async () => {
      await sent();
      act(() => remote.intents.set(messages()[0]!.id, { asking: true, machine: 'mini' }));
      expect(lineOf()!.textContent).toContain('Checking whether mini got this…');
      expect(within(lineOf()!).queryAllByRole('button')).toEqual([]);
      await type('something else');
      await act(() => remote.fail('session.send', 'mini can’t say whether this arrived', 'timeout', { unknown: 'expired' }));
      await waitFor(() => expect(within(lineOf()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Send again', 'Dismiss']));
      expect(noticesOf()).toEqual([]);
      await act(async () => lineButton('Send again').click());
      await waitFor(() => expect(remote.invoked('session.send')).toHaveLength(2));
      expect(remote.invoked('session.send')[1]).toMatchObject({ content: 'over there' });
      expect(editorOf().editor.getText()).toBe('something else');
    });

    // the defect: main has let the words go, the store never had them, and the box drops them for the draft it still reads
    it('gives its words back to a box that is still reading its draft, which may not hold them', async () => {
      remote = fakeClient({ 'session.queue.list': { entries: [], paused: false, pauseReason: null }, 'session.history.list': { entries: [] }, 'session.drafts.set': undefined });
      serve(remote);
      mount([{ index: 0, id: R }]);
      act(() => remote.intents.add({ id: '00000000-0000-4000-8000-000000000009', to: R, stands: 'not-sent', text: 'never stored', draft: 'v-9' }));
      await waitFor(() => expect(lineOf()?.textContent).toContain('never stored'));
      await act(async () => lineButton('Edit').click());
      while (remote.pending('session.drafts.get') > 0) await act(() => remote.reply('session.drafts.get', null));
      await waitFor(() => expect(editorOf().editor.getText()).toBe('never stored'));
    });

    // the defect: the message a card held has gone, and stays in the box above what was typed since, to be sent again
    it('leaves a box it came back to with what was typed since alone, once it has gone after all', async () => {
      mount([{ index: 0, id: R }]);
      await type('newer');
      const came = docOf([paragraph(textNode('older'))]);
      act(() => void giveBackWords(remote.client, R, came, null));
      expect(editorOf().editor.getText()).toContain('older');
      expect(takeOutReturned(R, (doc) => doc !== came)).toBe(false);
      act(() => void takeOutReturned(R, (doc) => doc === came));
      expect(editorOf().editor.getText()).toBe('newer');
    });

    it('keeps the words as the stored draft its record names, which no box opened meanwhile takes for one, and clears it once the session has them', async () => {
      const view = await sent();
      await waitFor(() => expect(JSON.stringify(kept)).toContain('over there'));
      expect(messages()[0]!.draft).toBe((kept as { updatedAt: string }).updatedAt);
      view.unmount();
      resetRemoteDrafts(); // this run's memory of the draft gone, as after a reload
      mount([{ index: 0, id: R }]);
      await waitFor(() => expect(lineOf()?.textContent).toContain('over there'));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(editorOf().editor.getText()).toBe('');
      await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
      await waitFor(() => expect(kept).toBeNull());
    });

    it('stores what is typed next over it, telling main first that the message’s words are stored no more', async () => {
      await sent();
      await waitFor(() => expect(JSON.stringify(kept)).toContain('over there'));
      await type('next thought');
      await waitFor(() => expect(JSON.stringify(kept)).toContain('next thought'));
      expect(messages()[0]!.draft).toBeNull();
      await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(JSON.stringify(kept)).toContain('next thought'); // the message's end clears its own words alone
      expect(editorOf().editor.getText()).toBe('next thought');
    });
  });

  it('says on its line that the machine refused a send for its upload; Send again sends the file up again', async () => {
    await dropPdf();
    await act(() => remote.fail('session.send', REMOTE_UPLOAD_REFUSED_WORDS, 'invalid_input', { refusal: 'malformed', uploads: 'refused' }));
    await waitFor(() => expect(lineOf()?.textContent).toContain(REMOTE_UPLOAD_REFUSED_WORDS));
    expect([editorOf().editor.getText(), noticesOf()]).toEqual(['', []]);
    await act(async () => lineButton('Send again').click());
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1)); // the refused upload forgotten: it goes up afresh
    await act(() => remote.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/v.0.pdf'] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send').at(-1)).toEqual({ ...PDF_SEND, content: 'read\n\n@.claude/desk-uploads/app-r/v.0.pdf', uploads: [{ uploadId: 'v.0.pdf', as: 'document' }] });
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });

  it('warns before a send names an upload that went up more than a day ago, and sends it all the same', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      await dropPdf();
      await act(() => remote.fail('session.send', 'Not sent: mini doesn’t answer', 'host_unavailable'));
      await waitFor(() => expect(lineOf()?.textContent).toContain('Not sent: mini doesn’t answer'));
      now.mockReturnValue(Date.now() + UPLOAD_KEPT_MS + 1);
      await act(async () => lineButton('Send again').click());
      await waitFor(() => expect(remote.pending('session.send')).toBe(1));
      expect(noticesOf()).toEqual([[STALE_UPLOADS(['paper.pdf']), []]]);
      expect(remote.invoked('files.upload')).toHaveLength(1); // a warning, not a block
      expect(remote.invoked('session.send')).toEqual([PDF_SEND, PDF_SEND]);
      await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
      await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    } finally {
      now.mockRestore();
    }
  });

  function composerRights(capabilities: string[], rights: ('spawn' | 'shell' | 'machine-admin')[] = []) {
    act(() => useMachines.setState((s) => ({ machines: new Map([...s.machines].map(([ref, m]) => [ref, { ...m, capabilities, rights }])) })));
  }

  it('names the machine and folder before Run and never offers a lost result as a second command', async () => {
    composerRights(['rl2.composer-acts'], ['shell']);
    const engine = new Map(useSessions.getState().engine);
    engine.set(R, { ...engine.get(R)!, cwd: '/actual' });
    useSessions.setState({ engine });
    mount([{ index: 0, id: R }]);
    await type('!pwd');
    await waitFor(() => expect(document.body.textContent).toContain('Bash · mini'));
    expect(document.body.textContent).toContain('/actual');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.bash')).toBe(1));
    expect(remote.invoked('session.bash')).toMatchObject([{ cwd: '/actual' }]);
    await act(() => remote.fail('session.bash', 'checking', 'timeout', { pending: 'command1' }));
    await waitFor(() => expect(remote.pending('remote.outcome')).toBe(1));
    await waitFor(() => expect(noticesOf()).toEqual([[expect.stringContaining('checking'), []]]));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await act(() => remote.reply('remote.outcome', { ok: false, error: { code: 'timeout', message: 'mini can’t say whether the command ran', issues: { unknown: 'lost' } } }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await waitFor(() => expect(noticesOf()).toEqual([[expect.stringContaining('mini can’t say whether the command ran: !pwd'), []]]));
    await key(editorOf(), { key: 'ArrowUp' });
    await waitFor(() => expect(editorOf().editor.getText()).toBe('!pwd'));
    expect(remote.invoked('session.bash')).toHaveLength(1);
  });

  it('keeps an uncertain note and the checking notice out of the next reader’s session', async () => {
    const { forgetUnsent } = await import('../lane-b/access-forget');
    composerRights(['rl2.composer-acts']);
    mount([{ index: 0, id: R }]);
    await type('#a private note');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.memoryAppend')).toBe(1));
    await act(() => remote.fail('session.memoryAppend', 'checking', 'timeout', { pending: 'note1' }));
    await waitFor(() => expect(remote.pending('remote.outcome')).toBe(1));
    try {
      act(() => { setChatReader('other'); forgetUnsent(); });
      await act(() => remote.reply('remote.outcome', { ok: false, error: { code: 'timeout', message: 'lost', issues: { unknown: 'lost' } } }));
      expect(noticesOf()).toEqual([]);
      expect(useComposerStore.getState().uncertain.has(R)).toBe(false);
    } finally {
      act(() => setChatReader(undefined));
    }
  });

  it('says why a member without shell cannot run a command', async () => {
    composerRights(['rl2.composer-acts']);
    mount([{ index: 0, id: R }]);
    await type('!pwd');
    await waitFor(() => expect(accessibleDescription(primary())).toMatch(/shell.*mini/));
    expect(greyed(primary())).toBe(true);
  });

  it('greys Save to memory on an older machine, and Enter runs nothing', async () => {
    composerRights([]);
    mount([{ index: 0, id: R }]);
    await type('#remember this');
    await waitFor(() => expect(primary().textContent).toBe('Save to memory'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toMatch(/Update MAWS on mini/);
    await key(editorOf(), { key: 'Enter' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(remote.invoked('session.memoryAppend')).toEqual([]);
    expect(editorOf().editor.getText()).not.toBe('');
  });

  // P5 O7 M8 (the e2e's first run): the refused Enter went read-only for its flight, which in Chromium drops the focus
  // to the page, and a refusal never took it back: the person's next keys (select-all, Backspace) reached nothing and
  // the box stayed in its greyed mode. The keyboard comes back to the box, and clearing it is a plain Send again.
  it('gives the keyboard back to the box after the greyed Enter, so clearing the text leaves `!`', async () => {
    composerRights([]);
    mount([{ index: 0, id: R }]);
    const box = editorOf();
    // Chromium's blur of a contenteditable that stops being editable (jsdom keeps the focus there)
    const chromium = new MutationObserver(() => { if (box.getAttribute('contenteditable') === 'false') box.blur(); });
    chromium.observe(box, { attributes: true, attributeFilter: ['contenteditable'] });
    try {
      box.focus();
      await type('!ls');
      await waitFor(() => expect(primary().textContent).toBe('Run'));
      await key(box, { key: 'Enter' });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(remote.invoked('session.bash')).toEqual([]);
      expect(box.editor.isFocused).toBe(true);
      expect(box.editor.getText()).toBe('!ls');
      act(() => void box.editor.commands.clearContent());
      await waitFor(() => expect(primary().textContent).toBe('Send'));
    } finally {
      chromium.disconnect();
    }
  });

  // P5 O8 M6a: the member's own draft on the machine, which a relaunch loads back
  it('keeps the draft on the machine, and loads it back from there after a relaunch', async () => {
    let kept: unknown = null;
    remote = fakeClient({ 'session.drafts.get': () => kept, 'session.drafts.set': ({ draft }: { draft: unknown }) => void (kept = draft) });
    window.maws = preloadOf(remote);
    const view = mount([{ index: 0, id: R }]);
    await waitFor(() => expect(remote.invoked('session.drafts.get')).toHaveLength(1));
    await type('half a thought');
    view.unmount(); // the draft is written on unmount
    await waitFor(() => expect(JSON.stringify(kept)).toContain('half a thought'));
    expect(readerRowsOf(R)).toBe('kept');
    resetRemoteDrafts(); // a relaunch: this run's memory gone
    resetReaderRows();
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('half a thought'));
    expect(remote.invoked('session.drafts.get')).toEqual([{ appSessionId: 'app-r' }, { appSessionId: 'app-r' }]);
  });

  // P5 O7 M2, kept by P5 O8 M6a for a machine older than M6a: its drafts are in this app's memory for the run
  it('keeps the draft in this app’s memory where the machine offers no drafts, asking it nothing more', async () => {
    remote = fakeClient();
    window.maws = preloadOf(remote);
    const view = mount([{ index: 0, id: R }]);
    await waitFor(() => expect(remote.pending('session.drafts.get')).toBe(1));
    await act(() => remote.fail('session.drafts.get', 'session.drafts.get: refused not-offered by machine mini', 'internal', { refusal: 'not-offered' }));
    await type('half a thought');
    view.unmount();
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('half a thought'));
    expect(remote.invoked('session.drafts.get')).toHaveLength(1);
    expect(remote.invoked('session.drafts.set')).toEqual([]);
  });
});

// P5 O16 M3b fix wave 1: a session a successor engine host adopted, whose engine has not answered its re-initialize: the
// composer's control reads Stop with the editor empty, and its click ends the session (session.stop), not an interrupt
describe('a re-attaching session', () => {
  it('offers Stop, which ends the session through session.stop', async () => {
    live(A, { status: { process: 'initializing', holder: { pid: 4100, holderId: 'L-1', adopted: true } } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(primary().dataset.submitState).toBe('end'));
    expect(primary().textContent).toBe('Stop');
    expect(greyed(primary())).toBe(false);
    await userEvent.setup().click(primary());
    await waitFor(() => expect(invoked('session.stop')).toEqual([{ appSessionId: A_ID, reason: 'stop' }]));
    expect(invoked('session.interrupt')).toEqual([]);
  });
});

// E9 start: push-to-talk dictation through the composer (E9 execution document, Design §6 to §8): the one app-level hold
// resolves the focused pane's session, writes into that composer only, and shows its state in that toolbar; the
// toolbar's microphone toggles a capture for its own session on click (the owner's ruling, 2026-10-06).
describe('dictation into the focused pane’s composer', () => {
  const focusTabs = (focusedPane: 0 | 1, ids: AppSessionId[]) =>
    useLayout.setState((s) => ({
      ...showing({
        ...s.main,
        panes: ids.map((id) => ({ tabs: [{ id: `session:${id}`, kind: 'session' as const, appSessionId: id, pinned: false }], activeTabId: `session:${id}` })) as TabSet['panes'], // one or two
        focusedPane,
        splitRatio: 0.5,
      }),
    }));
  const altSpace = { code: 'Space', key: ' ', altKey: true };
  const keyUp = (init: KeyboardEventInit) => act(async () => void document.body.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init })));
  const voice = (payload: Record<string, unknown>) => act(() => fake.event('voice.event', payload));
  const captureId = () => (invoked('voice.start')[0] as { captureId: string }).captureId;
  const dictationStatus = (index: 0 | 1) => within(composerOf(index)).queryByRole('status', { name: 'Dictation' });
  const trustCard = () => <DockedCardFrame appSessionId={A} title="Trust this folder?" onAccept={() => {}} onDecline={null}>Trust?</DockedCardFrame>;

  beforeEach(() => {
    resetDictationStore();
    // `composer.dictate` ships unbound (the owner's ruling, 2026-10-06); the hold cases bind ⌥Space as Settings › Keyboard would
    disconnect();
    disconnect = connectKeys(window, () => ({ 'composer.dictate': 'Alt+Space' }));
  });
  afterEach(() => resetDictationStore());

  it('holding ⌥Space in pane 1 writes greyed partials there only, and the release settles the final', async () => {
    live(A);
    live(B);
    focusTabs(1, [A, B]);
    mount([{ index: 0, id: A }, { index: 1, id: B }], <DictationKeys />);
    act(() => editorOf(1).focus());
    await key(editorOf(1), altSpace);
    await key(editorOf(1), { ...altSpace, repeat: true });
    expect(invoked('voice.start')).toEqual([{ captureId: expect.any(String), locale: null }]);
    expect(dictationStatus(1)?.textContent).toBe('Asking for permission…');

    voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
    expect(dictationStatus(1)?.textContent).toBe('Listening…');
    expect(dictationStatus(0)).toBeNull();
    voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
    voice({ kind: 'partial', captureId: captureId(), text: 'hello world' });
    expect(editorOf(1).editor.getText()).toBe('hello world');
    expect([...editorOf(1).querySelectorAll('.text-fg-muted')].map((el) => el.textContent)).toEqual(['hello world']);
    expect(editorOf(0).editor.getText()).toBe('');

    await keyUp(altSpace);
    expect(invoked('voice.stop')).toEqual([{ captureId: captureId() }]);
    expect(dictationStatus(1)?.textContent).toBe('Finishing…');
    voice({ kind: 'final', captureId: captureId(), text: 'Hello world.', timedOut: false });
    expect(editorOf(1).editor.getText()).toBe('Hello world.');
    expect(editorOf(1).querySelectorAll('.text-fg-muted')).toHaveLength(0);
    expect(dictationStatus(1)).toBeNull();
  });

  // scale-review C scalpel-5#1: a side thread's composer in the panel's Side pane is no pane's active tab; the hold
  // follows the composer that holds focus, else the focused pane's
  it('holding ⌥Space in a composer outside the focused pane (a side thread’s) writes there, not into the focused pane’s', async () => {
    live(A);
    live(B);
    focusTabs(0, [A]); // the layout's focused pane shows A; B's composer stands for the thread's in the Side pane
    mount([{ index: 0, id: A }, { index: 1, id: B }], <DictationKeys />);
    act(() => editorOf(1).focus());
    await key(editorOf(1), altSpace);
    voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
    voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
    expect(dictationStatus(1)?.textContent).toBe('Listening…');
    expect(editorOf(1).editor.getText()).toBe('hello');
    expect(editorOf(0).editor.getText()).toBe('');
    await keyUp(altSpace);
    voice({ kind: 'final', captureId: captureId(), text: 'Hello.', timedOut: false });
    expect(editorOf(1).editor.getText()).toBe('Hello.');
  });

  it('a card over the box refuses: the notice shows in the dock and nothing starts', async () => {
    live(A);
    focusTabs(0, [A]);
    dockCard(A, { id: 'c10:trust', render: trustCard });
    mount([{ index: 0, id: A }], <DictationKeys />);
    await within(composerOf(0)).findByRole('group', { name: 'Trust this folder?' });
    await key(document.body, altSpace);
    expect(invoked('voice.start')).toEqual([]);
    expect(within(composerOf(0)).getByRole('note', { name: 'Dictation notice' }).textContent).toContain('Dictation needs a composer that can take text');
  });

  it('a card docking mid-capture keeps the words heard so far and cancels on main', async () => {
    live(A);
    focusTabs(0, [A]);
    mount([{ index: 0, id: A }], <DictationKeys />);
    act(() => editorOf(0).focus());
    await key(editorOf(0), altSpace);
    voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
    voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
    act(() => void dockCard(A, { id: 'c10:trust', render: trustCard }));
    await waitFor(() => expect(invoked('voice.cancel')).toEqual([{ captureId: captureId() }]));
    expect(editorOf(0).editor.getText()).toBe('hello');
    expect(useDictationStore.getState().capture).toBeNull();
  });

  // Loss of input ends a capture whatever started it (Design §8): a click-started capture has no key whose release the
  // dispatcher could report, so the window's blur and a hidden document cancel it under a native permission dialog or
  // after a switch to another app.
  const blurWindow = () => act(() => void window.dispatchEvent(new Event('blur')));
  const hideDocument = () =>
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      try {
        document.dispatchEvent(new Event('visibilitychange'));
      } finally {
        delete (document as { visibilityState?: unknown }).visibilityState;
      }
    });
  const micOf = (index: 0 | 1) => within(composerOf(index)).getByRole('button', { name: 'Dictate' });
  const clickMic = (index: 0 | 1 = 0) => fireEvent.click(micOf(index));

  it('a click on a pane’s microphone dictates into that pane, not the focused one, and a second click settles the final', async () => {
    live(A);
    live(B);
    focusTabs(1, [A, B]);
    mount([{ index: 0, id: A }, { index: 1, id: B }], <DictationKeys />);
    act(() => editorOf(1).focus());
    clickMic(0);
    expect(invoked('voice.start')).toEqual([{ captureId: expect.any(String), locale: null }]);
    expect(dictationStatus(0)?.textContent).toBe('Asking for permission…');
    expect(micOf(0).getAttribute('aria-pressed')).toBe('true');
    expect(micOf(1).getAttribute('aria-pressed')).toBe('false');

    voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
    voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
    expect(editorOf(0).editor.getText()).toBe('hello');
    expect(editorOf(1).editor.getText()).toBe('');

    clickMic(0);
    expect(invoked('voice.stop')).toEqual([{ captureId: captureId() }]);
    expect(dictationStatus(0)?.textContent).toBe('Finishing…');
    clickMic(0); // finishing: ignored
    expect(invoked('voice.start')).toHaveLength(1);
    expect(invoked('voice.stop')).toHaveLength(1);
    voice({ kind: 'final', captureId: captureId(), text: 'Hello world.', timedOut: false });
    expect(editorOf(0).editor.getText()).toBe('Hello world.');
    expect(dictationStatus(0)).toBeNull();
    expect(micOf(0).getAttribute('aria-pressed')).toBe('false');
  });

  for (const [name, lose] of [['the window loses focus', blurWindow], ['the document is hidden', hideDocument]] as const) {
    it(`a listening click-started capture ends when ${name}: cancelled on main and its words removed`, async () => {
      live(A);
      focusTabs(0, [A]);
      mount([{ index: 0, id: A }], <DictationKeys />);
      act(() => editorOf(0).focus());
      clickMic();
      voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
      voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
      expect(editorOf(0).editor.getText()).toBe('hello');
      lose();
      expect(invoked('voice.cancel')).toEqual([{ captureId: captureId() }]);
      expect(editorOf(0).editor.getText()).toBe('');
      expect(dictationStatus(0)).toBeNull();
    });
  }
});
// E9 end

// Add to chat (tools/code/add-line-to-chat.ts) puts a source quote at the end of the owning session's draft and gives it
// the keyboard, so it reaches only a box the person can see and edit: never one the side column stands over (whose Enter
// would send and Escape interrupt unseen), while the conversation in that column stays in reach; and a New chat's box
// before its first send, which the first send then carries.
describe('Add to chat into the owning composer', () => {
  const addTo = (id: AppSessionId, text = 'File "/repo/a.ts" line 1\nconst a = 1') => {
    let added = false;
    act(() => void (added = useComposerStore.getState().focusTargets.get(id)!.addReference!('a.ts:1', text)));
    return added;
  };
  const chipIn = (index: 0 | 1) => within(composerOf(index)).queryByRole('button', { name: 'a.ts:1' });

  it('adds nothing to, and never focuses, a main composer under a maximized side column; the conversation in the column takes it', async () => {
    live(A);
    live(B);
    render(
      <QueryClientProvider client={queryClient}>
        <button type="button">Elsewhere</button>
        <section data-region="main" aria-label="Main">
          <Pane index={0}>
            <Composer appSessionId={A} paneIndex={0} />
          </Pane>
        </section>
        <section data-region="panel" aria-label="Side column">
          <Pane index={1}>
            <Composer appSessionId={B} paneIndex={1} />
          </Pane>
        </section>
      </QueryClientProvider>,
    );
    await type('draft in main', 0);
    const main = document.querySelector<HTMLElement>('[data-region="main"]')!;
    main.inert = true; // as the shell makes it there
    const board = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => board.focus());
    await waitFor(() => expect(addTo(B)).toBe(true));
    expect(chipIn(1)).not.toBeNull();
    act(() => board.focus());
    expect(addTo(A)).toBe(false);
    expect(chipIn(0)).toBeNull();
    expect(editorOf(0).editor.getText()).toBe('draft in main');
    expect(document.activeElement).toBe(board); // the keyboard stays where it was
    main.inert = false;
    expect(addTo(A)).toBe(true); // in view again, the same box takes it at once
    await waitFor(() => expect(chipIn(0)).not.toBeNull()); // its chip's view renders after the transaction
    expect(composerOf(0).contains(document.activeElement)).toBe(true);
  });

  it('takes a quote into a New chat before its first send, which carries it; a card, a start or a held message refuses, and a plugin’s fill stays refused', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await type('check this');
    await waitFor(() => expect(addTo(A)).toBe(true));
    await waitFor(() => expect(chipIn(0)).not.toBeNull());
    let filled = true;
    act(() => void (filled = useComposerStore.getState().focusTargets.get(A)!.prompt!.fill('the plugin’s words', 'append')));
    expect(filled).toBe(false); // the engine's prompt requests keep their rights: none into an unstarted tab
    const undock = dockCard(A, { id: 'c10:trust', render: () => <DockedCardFrame appSessionId={A} title="Trust this folder?" onAccept={() => {}} onDecline={null}>Trust?</DockedCardFrame> });
    await within(composerOf(0)).findByRole('group', { name: 'Trust this folder?' });
    expect(addTo(A, 'under the card')).toBe(false);
    act(() => undock());
    await waitFor(() => expect(within(composerOf(0)).queryByRole('group', { name: 'Trust this folder?' })).toBeNull());
    await key(editorOf(), { key: 'Enter' });
    expect(stub.start).toHaveBeenCalledTimes(1);
    expect(stub.start).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('const a = 1') }));
    expect(addTo(A, 'while starting')).toBe(false);
    await stub.answer({ ok: false, error: 'missing_directory: /repo is gone' });
    await waitFor(() => expect(isStarting(useComposerStore.getState(), A)).toBe(false));
    act(() => stub.set({ message: { content: 'check this', display: 'check this' } }));
    await waitFor(() => expect(editorOf().getAttribute('contenteditable')).toBe('false'));
    expect(addTo(A, 'while held')).toBe(false);
    expect(JSON.stringify(editorOf().editor.getJSON())).not.toMatch(/under the card|while starting|while held/);
  });
});

// P3-G (§D4.3, the M4 review's rulings): Mark-up's composite reaches the session's draft additively. With no composer
// mounted it waits in the composer store's queue, which the next composer of the session drains into its restored draft;
// a composer that is busy (a send in flight) refuses it, and the mark-up session stays open with its drawing.
describe('P3-G: a mark-up attached to the session’s draft', () => {
  const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const LABEL = 'Mark-up of "Page A" — http://127.0.0.1/a.html ';
  const shot = { id: 'a1', kind: 'image', name: 'shot.png', mediaType: 'image/png', bytes: 3, data: 'YWJj', persisted: true };
  const markupPng = () => new File([PNG], 'mark-up.png', { type: 'image/png' });
  const stripNames = () => within(within(composerOf(0)).getByRole('list', { name: 'attachments' })).getAllByRole('listitem').map((item) => within(item).getByRole('button').getAttribute('aria-label')!.replace('Remove ', ''));
  let stored: Draft | null;
  let sendAnswer: ((value: unknown) => void) | null;

  beforeEach(() => {
    // happy-dom decodes no images: the controller's downscale gets a 4 × 4 bitmap and re-encodes it as the same bytes
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 4, close: () => {} }));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext() {
          return { drawImage: () => {} };
        }
        async convertToBlob(options?: { type?: string }) {
          return new Blob([PNG], { type: options?.type ?? 'image/png' });
        }
      },
    );
    stored = { doc: { ...docOf([paragraph(textNode('keep this thought'))]), attrs: { attachments: [shot] } }, attachments: [], updatedAt: '2026-10-13T00:00:00.000Z' };
    sendAnswer = null;
    const base = preloadOf(fake); // main's side
    window.maws = {
      ...base,
      pathForFile: () => '',
      invoke: (async (name: string, input: { draft?: Draft | null }) => {
        if (name === 'session.drafts.get') return { ok: true, value: stored };
        if (name === 'session.drafts.set') {
          stored = input.draft ?? null;
          return { ok: true, value: undefined };
        }
        if (name === 'intent.send' && sendAnswer === null) return new Promise((resolve) => (sendAnswer = (value) => resolve({ ok: true, value } as never))); // RW6: the message's end is its command's own
        return base.invoke(name as never, input as never);
      }) as PreloadBridge['invoke'],
    } as PreloadBridge;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetMarkup();
    resetMarkupSurfaces();
  });

  it('a draft of text and an image kept across an unmount takes the queued mark-up beside it when the composer mounts again', async () => {
    live(A);
    const first = mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('keep this thought'));
    expect(stripNames()).toEqual(['shot.png']);
    first.unmount();

    queueComposerAttachment(A, { files: [markupPng()], text: LABEL });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(stripNames()).toEqual(['shot.png', 'mark-up.png']));
    expect(editorOf().editor.getText()).toBe(`keep this thought ${LABEL}`); // a space between, the draft's text kept
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
  });

  it('a composer with a send in flight refuses Add to chat: the session stays with its drawing and the toast says so; once the send settles it takes it', async () => {
    live(A);
    useLayout.setState({ ...showing(mainShowing(A)), panelBySession: new Map([[A, { tabs: [{ id: 'browser:1', toolId: 'browser', pinned: false }], activeTabId: 'browser:1' }]]) });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('keep this thought'));
    await key(editorOf(), { key: 'Enter' }); // the send stays in flight: the editor is busy
    await waitFor(() => expect(sendAnswer).not.toBeNull());

    const element = document.body.appendChild(document.createElement('div'));
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 300, x: 0, y: 0, right: 400, bottom: 300, toJSON: () => ({}) } as DOMRect);
    const end = vi.fn();
    registerMarkupSurface(
      { surface: 'panel', tabId: 'browser:1' },
      { element: () => element, label: () => '"Page A" — http://127.0.0.1/a.html', begin: async () => ({ mediaType: 'image/png', data: 'iVBORw==', width: 400, height: 300 }), end },
    );
    await act(() => startMarkup());
    const session = useMarkup.getState().session;
    expect(session).not.toBeNull();
    const picture = async () => new Blob([PNG], { type: 'image/png' });

    await act(() => addMarkupToChat([], picture));
    expect(useMarkup.getState().session).toBe(session);
    expect(end).not.toHaveBeenCalled();
    expect(useNotices.getState().notices.filter((n) => n.kind === 'toast').map((n) => n.text)).toEqual([MARKUP_COPY.composerBusy]);
    expect(MARKUP_COPY.composerBusy).toBe('The composer is busy — try again in a moment');
    expect(stripNames()).toEqual(['shot.png']);
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);

    await act(async () => sendAnswer!({ ok: true, value: { messageUuid: null, disposition: 'sent', queueId: 'q-1' } }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    await act(() => addMarkupToChat([], picture));
    expect(useMarkup.getState().session).toBeNull();
    expect(end).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(stripNames()).toEqual(['mark-up.png']));
    expect(editorOf().editor.getText()).toBe(LABEL);
  });

  // The re-review's case: submit, close the card, Add to chat (queued), reopen the card before the send settles. The
  // reopened composer joins the flight and refuses the queued picture; once the flight settles it takes it, with nothing
  // unmounted or queued since.
  it('a queued mark-up a composer refused while its send was in flight is taken once the send settles', async () => {
    live(A);
    const first = mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('keep this thought'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(sendAnswer).not.toBeNull());
    first.unmount();

    queueComposerAttachment(A, { files: [markupPng()], text: LABEL });
    mount([{ index: 0, id: A }]); // joins the flight: busy
    await act(() => new Promise((resolve) => setTimeout(resolve, 20))); // its registration's drain was refused
    expect(editorOf().getAttribute('contenteditable')).toBe('false'); // busy
    expect(stripNames()).toEqual(['shot.png']);
    expect(useComposerStore.getState().attachmentQueue.get(A)).toHaveLength(1);

    await act(async () => sendAnswer!({ ok: true, value: { messageUuid: null, disposition: 'sent', queueId: 'q-1' } }));
    await waitFor(() => expect(stripNames()).toEqual(['mark-up.png']));
    expect(editorOf().editor.getText()).toBe(LABEL);
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
  });

  // §D4.2: Escape discards everything, including a picture the composer is still converting when it is pressed.
  it('Escape while the composer is still converting the picture attaches nothing: no image, no label, nothing queued', async () => {
    let decode: (() => void) | null = null;
    vi.stubGlobal('createImageBitmap', () => new Promise((resolve) => (decode = () => resolve({ width: 4, height: 4, close: () => {} }))));
    live(A);
    useLayout.setState({ ...showing(mainShowing(A)), panelBySession: new Map([[A, { tabs: [{ id: 'browser:1', toolId: 'browser', pinned: false }], activeTabId: 'browser:1' }]]) });
    mount([{ index: 0, id: A }], <MarkupLayer />);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('keep this thought'));

    const element = document.body.appendChild(document.createElement('div'));
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 300, x: 0, y: 0, right: 400, bottom: 300, toJSON: () => ({}) } as DOMRect);
    const end = vi.fn();
    registerMarkupSurface(
      { surface: 'panel', tabId: 'browser:1' },
      { element: () => element, label: () => '"Page A" — http://127.0.0.1/a.html', begin: async () => ({ mediaType: 'image/png', data: 'iVBORw==', width: 400, height: 300 }), end },
    );
    await act(() => startMarkup());
    expect(screen.getByRole('region', { name: 'Mark-up' })).toBeTruthy();

    const adding = addMarkupToChat([], async () => new Blob([PNG], { type: 'image/png' }));
    await waitFor(() => expect(decode).not.toBeNull()); // the composer is converting the picture
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(useMarkup.getState().session).toBeNull();
    expect(end).toHaveBeenCalledTimes(1);

    await act(async () => {
      decode!();
      await adding;
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(stripNames()).toEqual(['shot.png']);
    expect(editorOf().editor.getText()).toBe('keep this thought');
    expect(useComposerStore.getState().attachmentQueue.has(A)).toBe(false);
    expect(useNotices.getState().notices.filter((n) => n.kind === 'toast')).toEqual([]);
  });
});

// The UX wave, U9 (S-01; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, M3): a failed Stop, Esc or ⌘.
// shows one notice, in words by route: on this Mac "Not stopped: " and the error; for a session on another machine
// main's own sentence (UC-7.5), as it is. A Stop out for more than 300 ms reads "Stopping…" and is disabled until it settles.
describe('a Stop that fails says so (S-01)', () => {
  let stops: FakeClient;
  const notices = () => useNotices.getState().notices.map((n) => n.text);
  const focusOn = (id: AppSessionId) =>
    useLayout.setState((s) => ({
      ...showing({ ...s.main, panes: [{ tabs: [{ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false }], activeTabId: `session:${id}` }], focusedPane: 0, splitRatio: 0.5 }), // UX wave U13a: one strip
    }));
  beforeEach(() => {
    resetStops();
    // main's answers, but an interrupt waits for the test
    stops = fakeClient({ 'session.queue.list': { entries: [], paused: false, pauseReason: null }, 'session.history.list': { entries: [] }, 'session.drafts.get': null, 'session.drafts.set': undefined, 'session.history.append': undefined });
    window.maws = preloadOf(stops);
  });

  it('on this Mac, a refused Stop shows one notice: “Not stopped: ” and the error', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await act(async () => primary().click());
    await act(() => stops.fail('session.interrupt', 'engine-host exited before answering session.interrupt', 'host_unavailable'));
    await waitFor(() => expect(notices()).toEqual(['Not stopped: engine-host exited before answering session.interrupt']));
    // RW6: one nobody answered in time may have stopped it
    await act(async () => primary().click());
    await act(() => stops.fail('session.interrupt', 'This Mac was too busy to answer', 'timeout'));
    await waitFor(() => expect(notices()).toEqual(['Can’t say whether it stopped: This Mac was too busy to answer']));
  });

  it('reads “Stopping…”, disabled, once a Stop has been out 300 ms, Esc and ⌘. sending no second one, and Stop again once it settles', async () => {
    busy(A);
    focusOn(A);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await act(async () => primary().click());
    await waitFor(() => expect(primary().textContent).toBe('Stopping…'), { timeout: 2_000 });
    expect(greyed(primary())).toBe(true);
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    await key(editorOf(), { key: '.', code: 'Period', metaKey: true });
    expect(stops.invoked('session.interrupt'), 'the one Stop out, the button’s, which holds waiting steers (W10)').toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true, presented: shown(A) }]);
    await act(() => stops.reply('session.interrupt', { stillQueued: [], cancelled: [] }));
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(greyed(primary())).toBe(false);
  });

  describe('on another machine', () => {
    const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    beforeEach(() => {
      resetRemoteLaneBStore();
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-13T09:00:00.000Z', generation: 1, carrier: 'relay' }]);
      const s = useSessions.getState();
      useSessions.setState({
        listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]),
        listedMachines: new Set([OTHER_MACHINE]),
        records: new Map(s.records).set(R, addressing.output('session.get').lift(record('app-r'), OTHER_MACHINE)!),
        engine: new Map(s.engine).set(R, addressing.output('engine.sessions').lift([status('app-r', { engineState: 'running', turn: humanTurn })], OTHER_MACHINE)[0]!),
        recordsVersion: s.recordsVersion + 1,
      });
      resetRemoteDrafts();
      resetReaderRows();
    });

    it('shows main’s sentence as it is, for a refusal and for a Stop still asked about, which its end corrects', async () => {
      mount([{ index: 0, id: R }]);
      await waitFor(() => expect(primary().textContent).toBe('Stop'));
      await act(async () => primary().click());
      await act(() => stops.fail('session.interrupt', 'Not stopped: mini doesn’t answer', 'host_unavailable', { refusal: 'offline' }));
      await waitFor(() => expect(notices()).toEqual(['Not stopped: mini doesn’t answer']));
      await act(async () => primary().click());
      const checking = 'Checking whether mini got your Stop…';
      await act(() => stops.fail('session.interrupt', checking, 'timeout', { pending: 'act-1' }));
      await waitFor(() => expect(notices()).toEqual([checking]));
      await act(() => stops.reply('remote.outcome', { ok: false, error: { code: 'host_unavailable', message: 'Not stopped: mini never got it', issues: { refusal: 'not-sent' } } }));
      await waitFor(() => expect(notices()).toEqual(['Not stopped: mini never got it']));
      await act(async () => primary().click());
      await act(() => stops.fail('session.interrupt', checking, 'timeout', { pending: 'act-2' }));
      await waitFor(() => expect(notices()).toEqual([checking]));
      await act(() => stops.reply('remote.outcome', { ok: true, value: { stillQueued: [], cancelled: [] } }));
      await waitFor(() => expect(notices()).toEqual([]));
    });

    it('reads “Stopping…” at the press, past the machine’s answer, until the turn is seen to end', async () => {
      focusOn(R);
      mount([{ index: 0, id: R }], <ComposerAppKeys />);
      await waitFor(() => expect(primary().textContent).toBe('Stop'));
      await act(async () => primary().click());
      expect(primary().textContent).toBe('Stopping…');
      await act(() => stops.reply('session.interrupt', { stillQueued: [], cancelled: [] }));
      expect(primary().textContent, 'answered, its turn still seen to run').toBe('Stopping…');
      act(() => editorOf().focus());
      await key(editorOf(), { key: '.', code: 'Period', metaKey: true });
      expect(stops.invoked('session.interrupt'), 'nor does the shortcut ask again').toHaveLength(1);
      const turn = (running: boolean) => act(() => useSessions.setState((s) => ({ engine: new Map(s.engine).set(R, addressing.output('engine.sessions').lift([status('app-r', running ? { engineState: 'running', turn: humanTurn } : {})], OTHER_MACHINE)[0]!) })));
      turn(false);
      expect(primary().textContent).toBe('Send');
      turn(true);
      expect(primary().textContent, 'the next turn’s own Stop').toBe('Stop');
    });

    it('sends no interrupt from Esc or ⌘. in the machine’s offline phase, as the button sends none', async () => {
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'down', since: '2026-11-13T09:00:00.000Z', generation: 0 }]);
      focusOn(R);
      mount([{ index: 0, id: R }], <ComposerAppKeys />);
      await waitFor(() => expect(accessibleDescription(primary())).toContain('Stop is unavailable while mini doesn’t answer.'));
      act(() => editorOf().focus());
      await key(editorOf(), { key: 'Escape' });
      await key(editorOf(), { key: '.', code: 'Period', metaKey: true });
      expect(stops.calls.filter((c) => c === 'invoke session.interrupt'), 'nothing sent to an offline machine').toEqual([]);
    });
  });
});

// UX wave U6b-5a (M1, decision 5; sequence S4): a change of the permission mode with ⇧Tab is said once per press, in the
// composer's polite live region, with the mode the chip shows once the change is answered; a refusal says the mode in
// force; a later press supersedes an earlier one; a press while the chip takes no change says nothing.
describe('the mode said aloud', () => {
  type ModeAnswer = { effective: PermissionMode; refusal: AutoModeRefusalCode | null; error: string | null };
  let held: ((value: unknown) => void)[] = [];
  // `session.setPermissionMode` held open until the test answers it; every other command as the suite's fake answers it
  beforeEach(() => {
    held = [];
    const bridge = window.maws!;
    window.maws = {
      ...bridge,
      invoke: ((name: string, input: unknown, target?: unknown) =>
        name === 'session.setPermissionMode' ? new Promise<unknown>((resolve) => held.push(resolve)) : (bridge.invoke as (n: string, i: unknown, t?: unknown) => Promise<unknown>)(name, input, target)) as PreloadBridge['invoke'],
    };
  });
  const answer = (nth: number, value: ModeAnswer) => act(async () => {
    held[nth]!({ ok: true, value });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const taken = (effective: PermissionMode): ModeAnswer => ({ effective, refusal: null, error: null });
  const mode = (id: AppSessionId, effective: PermissionMode, requested: PermissionMode = effective) => act(() => live(id, { status: { permissionMode: { requested, effective, refusal: null } } }));
  const region = (index: 0 | 1 = 0) => composerOf(index).querySelector<HTMLElement>('[data-mode-announcement]')!;
  const said = (index: 0 | 1 = 0) => region(index).textContent;
  const shiftTab = async (index: 0 | 1 = 0) => {
    act(() => editorOf(index).focus()); // the chord is the box's: it answers only with the keyboard in it
    await key(editorOf(index), { key: 'Tab', code: 'Tab', shiftKey: true });
  };

  it('the chip’s mode before the answer: said when the answer comes', async () => {
    mode(A, 'acceptEdits');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    mode(A, 'plan');
    expect(said(), 'not answered yet').toBe('');
    await answer(0, taken('plan'));
    await waitFor(() => expect(said()).toBe('Permission mode: Plan'));
  });

  it('a taken answer naming another mode than the one asked (a fallback): that mode is said once the chip shows it', async () => {
    mode(A, 'plan');
    mount([{ index: 0, id: A }]);
    await shiftTab(); // asks for Auto
    await answer(0, taken('default')); // the engine set the fallback, and its answer says so
    expect(said()).toBe('');
    mode(A, 'default', 'auto');
    await waitFor(() => expect(said()).toBe('Permission mode: Manual'));
  });

  it('two presses before the first is answered: only the last is said', async () => {
    mode(A, 'default');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    await shiftTab();
    expect(held).toHaveLength(2);
    await answer(0, { effective: 'default', refusal: null, error: 'refused for the test' }); // the first, superseded
    expect(said(), 'a superseded press says nothing, even refused').toBe('');
    await answer(1, taken('acceptEdits'));
    mode(A, 'acceptEdits');
    await waitFor(() => expect(said()).toBe('Permission mode: Accept edits'));
  });

  it('a repeat of one sentence is written again', async () => {
    mode(A, 'plan');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    await answer(0, { effective: 'plan', refusal: 'auto_mode_model', error: 'model does not support auto' });
    expect(said()).toBe('Permission mode: Plan');
    const first = region().firstChild;
    await shiftTab();
    await answer(1, { effective: 'plan', refusal: 'auto_mode_model', error: 'model does not support auto' });
    expect(said()).toBe('Permission mode: Plan');
    expect(region().firstChild, 'a new node, which a screen reader hears again').not.toBe(first);
  });

  it('a press while the chip takes no change asks nothing and says nothing; the same reader hears a press that changes the mode', async () => {
    live(A, { status: { process: 'exited' }, record: { holder: { kind: 'terminal', pid: 4242 } } }); // a terminal session: its mode is the terminal's
    act(() => applyLaneAState(A, laneAState(A, { turn: { running: false, unknown: false } })));
    mode(B, 'default');
    try {
      mount([{ index: 0, id: A }, { index: 1, id: B }]);
      await waitFor(() => expect(accessibleDescription(within(composerOf(0)).getByRole('button', { name: /^Permission mode/ }))).not.toBe('')); // its reason has come
      await shiftTab(0);
      expect(held).toHaveLength(0);
      expect(said(0)).toBe('');
      await shiftTab(1);
      await answer(0, taken('acceptEdits'));
      mode(B, 'acceptEdits');
      await waitFor(() => expect(said(1)).toBe('Permission mode: Accept edits'));
      expect(said(0)).toBe('');
    } finally {
      resetLaneAStore();
    }
  });
});
