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
import type { AttentionItem } from '@shared/graph/attention';
import type { PreloadBridge } from '@shared/ipc/schema';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set';
import { machineSettingsDefaults } from '@shared/settings/defaults';
import type { MachineState } from '@shared/ipc/schema/machines'; // the UX wave, U9 (M3)
import { REGISTRY } from '@shared/ipc/registry';
import { addressingOf, bareOf } from '@shared/machine/address';
import type { TabSet } from '@shared/ipc/schema/layout'; // E9
import { digest, humanTurn, item, record, status } from '../../../../test/support/builders'; // C12: digest; E11 F2b: item
import { loadJournal } from '../../../../test/support/fixtures'; // UX wave U10b: the plugin sites' recorded answers
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address'; // P5 O7 M2
import { project, remoteRow } from '../../../../test/support/builders'; // P5 O7 M2; M4: project
import { PLACEHOLDER_BOTH, PLACEHOLDER_ENTER, REATTACHING_STOP_REMOTE, TERMINAL_KEEPS_NO_QUEUE } from './submit/submit-state'; // P5 O16 M3b fix wave 2; UX wave U4a: the placeholders and the terminal's refusal
import { useMachines } from '../stores/machines'; // P5 O7 M2
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session'; // P5 O7 M2
import { ALL_OPEN, remoteSessionState } from '../lane-b/test-support/remote-session'; // P5 O7 M2
import { resetRemoteDrafts } from './editor/drafts'; // P5 O7 M2
import { resetRemoteUploads } from './editor/remote-uploads'; // P5 O7 M4
import { rememberRemoteDraft } from './editor/drafts'; // P5 O7 M4
import { readerRowsOf, resetReaderRows } from '../lane-b/reader-rows'; // P5 O8 M6a
import { READER } from '../sessions/share/copy'; // board 525
import { resetReader } from '../sessions/share/reader'; // board 525
import { firstSendPending, queueFirstSend, resetRemoteSpawn, restoreHeldAttempts, SPAWN_WORDS, takeFirstSend, useRemoteSpawn } from '../sessions/remote-spawn'; // P5 O7 M4
import { resetPrestarts } from '../sessions/prestart'; // ticket 851, M3
import { resetTypingResume } from '../sessions/typing-resume'; // board 951
import { DRAFT_CLAIM, HOME_CHECKOUT } from '@shared/ipc/schema/session';
import { useDialogs } from '../sessions/dialogs'; // P5 O7 M9
import { connectKeys } from '../keymap/dispatcher';
import { bindingsOf, useKeyChord } from '../keymap/useKeyChord';
import { itemFor, permission } from '../request-card/test-requests';
import { useAttention } from '../stores/attention';
import { insertComposerText, isStarting, prefillComposer, queueComposerAttachment, requestChipWidget, resetComposerStore, useComposerStore } from '../stores/composer';
import type { Draft } from '@shared/ipc/schema/session'; // P3-G
import { useHosts } from '../stores/hosts'; // UX wave U4a M3
import { hostStatus, supervisorStatus } from '../test-support/host-status'; // UX wave U4a M3
import { HOST_UPDATING } from './queue/host-wire'; // UX wave U4a M3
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
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a'; // the UX wave, U9 (S-01): a terminal session's Stop; UX wave U4a
import { laneAState } from '../lane-a/test-support/lane-a-state'; // the UX wave, U9; UX wave U4a
import { DockedCardFrame } from './docked/DockedCardFrame';
import { dockCard, resetDockedCards } from './docked/registry';
import { docOf, hardBreak, mentionNode, pastedNode, paragraph, textNode, type ComposerDoc } from './editor/doc';
import { attachPasted, type AttachOutcome } from './attach-pasted'; // UX wave U6b-5a
import { attachedIn } from '../test-support/attach'; // UX wave U6b-5a
import { ON_THIS_MAC, STALE_UPLOADS } from './editor/remote-uploads'; // P5 O7 M4 (fix wave 1); M8: STALE_UPLOADS
import { UPLOAD_KEPT_MS } from '@shared/ipc/schema/files'; // P5 O7 M8
import { REMOTE_UPLOAD_REFUSED_WORDS } from '@shared/ipc/schema/remote'; // P5 O7 M8
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable'; // P5 O7 M8 review
import { forgetSubmissions } from './editor/controller'; // M4c re-review: a reload's fresh modules
import { resetEffectiveEfforts } from './effective-effort'; // W3
import { registerSlashWidget } from './mentions/widgets'; // W3
import { closeWidgetDialog, openWidgetDialog, useWidgetDialog, WidgetDialogHost } from './WidgetDialog'; // W3; P2-B M6: the host and its open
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

// P5 O6 M2: `A` and `B` are the page's ids (addresses); `fake`, installed as `window.maws`, stands for main, so what it is
// asked, answers and emits holds the bare `A_ID` and `B_ID`. The builders make main's values; the page's are lifted.
const A_ID = 'app-a' as AppSessionId;
const B_ID = 'app-b' as AppSessionId;
const A = at(A_ID);
const B = at(B_ID);
const addressing = addressingOf(REGISTRY);
const pageRecord = (id: AppSessionId, over?: Partial<SessionRecord>) => addressing.output('session.get').lift(record(bareOf(id), over), TEST_MACHINE)!;
const pageStatus = (id: AppSessionId, compact?: Parameters<typeof status>[1]) => addressing.output('engine.sessions').lift([status(bareOf(id), compact)], TEST_MACHINE)[0]!;
const pageItem = (item: AttentionItem) => addressing.output('attention.list').lift([item], TEST_MACHINE)[0]!;
let fake: FakeClient;
let disconnect: () => void;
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
    'session.applyFlagSettings': undefined,
    'session.answer': { outcome: 'delivered' },
    'layout.pickFiles': { files: [{ path: '/work/picked', name: 'picked', bytes: 0, mediaType: 'inode/directory', data: null }] },
    'session.setPermissionMode': { effective: 'default', refusal: 'auto_mode_model', error: 'model does not support auto' },
  });
  window.maws = preloadOf(fake);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect = connectKeys();
});
afterEach(() => {
  disconnect();
  cleanup();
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

type TiptapElement = HTMLElement & { editor: { commands: { insertContent(text: string): boolean; setTextSelection(at: number): boolean; blur(): boolean; clearContent(): boolean; setContent(content: unknown): boolean }; getJSON(): JSONContent; getText(): string; isFocused: boolean } };
const composerOf = (index: 0 | 1) => screen.getByRole('region', { name: `pane ${index}` });
const editorOf = (index: 0 | 1 = 0) => within(composerOf(index)).getByRole('textbox', { name: 'Message', hidden: true }) as TiptapElement;
const type = (text: string, index: 0 | 1 = 0) => act(() => void editorOf(index).editor.commands.insertContent(text));
const key = (target: HTMLElement, init: KeyboardEventInit) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
const primary = (index: 0 | 1 = 0) => composerOf(index).querySelector<HTMLButtonElement>('[data-submit-state]')!;
// The submit control greyed: disabled, or, with a reason, drawn aria-disabled and keeping Tab (ticket 815)
const greyed = (control: HTMLButtonElement): boolean => control.disabled || control.getAttribute('aria-disabled') === 'true';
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
  it('marks only the editor root as the key sink; the control, the chips, the toolbar and the queue are pane content', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    const sinks = composerOf(0).querySelectorAll('[data-key-sink]');
    expect(sinks).toHaveLength(1);
    expect(sinks[0].contains(editorOf())).toBe(true);
    for (const outside of [primary(), within(composerOf(0)).getByRole('toolbar', { name: 'Composer tools' }), plusOf()]) expect(sinks[0].contains(outside)).toBe(false);
  });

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

  it('stops from the button with the box empty during a turn: the plain stop that holds waiting steers (W10)', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(accessibleDescription(primary())).toBe('Stop the running turn · ⌘.');
    await userEvent.setup().click(primary());
    await waitFor(() => expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true }]));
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
    busy(A);
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true }])); // nothing waits: the square's stop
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
    await waitFor(() => expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true }]));
  });

  // decision 30: under an engine host of another build Esc on a next-step first row says the line and stops nothing
  it('says the updating sentence on Esc over a next-step row an engine host of another build cannot send now', async () => {
    useHosts.setState({ supervisor: hostStatus({ supervisor: supervisorStatus({ wire: 'w-older' }), matches: 'wire' }) });
    try {
      busy(A);
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
      act(() => editorOf().focus());
      const steer = { messageUuid: '44444444-4444-4444-8444-444444444444', content: 'now', createdAt: '2026-09-29T09:59:00.000Z' };
      act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [], paused: false, pauseReason: null, steers: [steer] }));
      await key(editorOf(), { key: 'Escape' });
      expect(screen.getByRole('status', { name: 'Stack notice' }).textContent).toBe(HOST_UPDATING);
      expect(invoked('session.steer.sendNow')).toEqual([]);
      expect(invoked('session.interrupt')).toEqual([]);
    } finally {
      useHosts.setState({ supervisor: hostStatus() });
    }
  });

  // UX wave U4a (l3-input-04): ↑ in an empty box takes back the newest waiting message; with none, it walks history
  it('↑ in an empty box asks for the newest waiting message’s take-back, and walks history when none waits', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => editorOf().focus());
    const later: QueueEntry = { queueId: 'q-1', appSessionId: A_ID, content: 'later', createdAt: '2026-09-29T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [later], paused: false, pauseReason: null }));
    await key(editorOf(), { key: 'ArrowUp' });
    await waitFor(() => expect(invoked('session.drafts.set')).toEqual([expect.objectContaining({ appSessionId: A_ID, replaces: DRAFT_CLAIM })])); // the stage, under the claim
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
      busy(A);
      await key(editorOf(), { key: 'Escape' });
      await key(editorOf(), { key: 'Escape' });
      expect(useWidgetDialog.getState().open).toBeNull(); // a turn running: Esc interrupts (W1)
      await waitFor(() => expect(invoked('session.interrupt')).toHaveLength(2));
    } finally {
      off();
      closeWidgetDialog();
    }
  });

  it('reads Stop with an empty editor and Send with text while a first entry is submitting and no turn is open yet', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    const submitting: QueueEntry = { queueId: 'q-1', appSessionId: A_ID, content: 'first', createdAt: '2026-09-29T10:00:00.000Z', state: 'submitting', messageUuid: null, submittedAt: '2026-09-29T10:00:00.000Z', uncertain: false, steer: false };
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => fake.event('session.queue', { appSessionId: A_ID, entries: [submitting], paused: false, pauseReason: null }));
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await type('second');
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(accessibleDescription(primary())).toBe('Sends at the next step · Enter · ⌘Enter queues for later'); // UX wave U4a
    expect(within(composerOf(0)).queryByRole('button', { name: 'Stop' })).toBeNull(); // W10: nothing beside it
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

  // UX wave U1b (M3, proof i; decisions 1 and 14): a request waits in the transcript, never in the composer's place. The
  // editor stays shown and takes text, a send queues during the turn, Stop stands, ⌘L focuses the editor, and the
  // composer neither reads the request nor says it is paused.
  it('stays free beside a waiting request: shown, takes text, ⌘Enter queues and Stop stands, ⌘L focuses it, nothing says paused', async () => {
    busy(A);
    useLayout.setState((s) => ({ ...showing({ ...s.main, panes: [{ tabs: [{ id: `session:${A}`, kind: 'session', appSessionId: A, pinned: false }], activeTabId: `session:${A}` }], focusedPane: 0, splitRatio: 0.5 }) }) as never);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    // one request read already (the dock took the oldest read one), one not read yet (the dock read it first)
    const read = permission({ requestId: 'req-a' as never, at: '2026-09-29T09:00:00.000Z' });
    const [first, unread] = [pageItem(itemFor(read, A_ID)), pageItem(itemFor(permission({ requestId: 'req-b' as never, at: '2026-09-29T09:01:00.000Z' }), A_ID))];
    act(() => useAttention.setState({ bySession: new Map([[A, [first, unread]]]), requests: new Map([[first.id, read]]), version: 1 }));
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(composerOf(0).querySelector('[data-composer-draft]')!.hasAttribute('hidden')).toBe(false);
    expect(composerOf(0).querySelector('[data-request-card], [data-docked-frame]')).toBeNull();
    expect(composerOf(0).textContent).not.toMatch(/Composer paused|more waiting/);
    expect(useComposerStore.getState().focusTargets.get(A)!.draftShown?.()).toBe(true);
    await key(document.body, { key: 'l', code: 'KeyL', metaKey: true });
    await waitFor(() => expect(editorOf().editor.isFocused).toBe(true));
    await type('after the turn');
    await key(editorOf(), { key: 'Enter', code: 'Enter', metaKey: true });
    await waitFor(() => expect(invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'after the turn' }]));
    expect(invoked('session.answer')).toEqual([]);
    expect(invoked('attention.request')).toEqual([]); // the composer reads no request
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

  it('docks a foreign card ahead of any request, hides the editor the same way, and answers Enter through its own onAccept', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await type('still here');
    const onAccept = vi.fn();
    const undock = dockCard(A, { id: 'c10:trust', render: () => <DockedCardFrame appSessionId={A} title="Trust this folder?" onAccept={onAccept} onDecline={null}>Trust?</DockedCardFrame> });
    const frame = await within(composerOf(0)).findByRole('group', { name: 'Trust this folder?' });
    expect(composerOf(0).querySelector('[data-composer-draft]')!.hasAttribute('hidden')).toBe(true);
    act(() => frame.focus());
    await key(frame, { key: 'Enter' });
    expect(onAccept).toHaveBeenCalledTimes(1);
    act(() => undock());
    await waitFor(() => expect(composerOf(0).querySelector('[data-composer-draft]')!.hasAttribute('hidden')).toBe(false));
    expect(editorOf().editor.getText()).toBe('still here');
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

  // P2-B M6 (§5.10): "Use in chat" from a dialog widget closes it and inserts at the composer's caret, the text after the
  // caret kept after the insertion, though the dialog holds the keyboard when the widget asks
  it('a dialog widget’s insertion lands at the caret the editor had when the dialog opened', async () => {
    const off = registerSlashWidget('skills', {
      title: 'Skills',
      component: ({ appSessionId, close }) => (
        <button
          type="button"
          onClick={() => {
            close();
            insertComposerText(appSessionId, '/frontend-design:frontend-design ');
          }}
        >
          Use in chat
        </button>
      ),
    });
    try {
      live(A);
      mount([{ index: 0, id: A }], <WidgetDialogHost />);
      await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
      await type('make the landing page calmer');
      const editor = editorOf(); // the dialog hides the rest of the page from queries by role
      act(() => editor.focus());
      await waitFor(() => expect(editor.editor.isFocused).toBe(true));
      act(() => {
        editor.editor.commands.setTextSelection(6); // after `make ` (the paragraph opens at 1)
      });
      act(() => openWidgetDialog(A, 'skills', ''));
      const use = await screen.findByRole('button', { name: 'Use in chat' });
      await waitFor(() => expect(editor.editor.isFocused).toBe(false)); // the dialog holds the keyboard
      fireEvent.click(use);
      expect(editor.editor.getText()).toBe('make /frontend-design:frontend-design the landing page calmer');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(invoked('session.send')).toEqual([]); // inserted, not sent
    } finally {
      off();
      closeWidgetDialog();
    }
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

  // P2-F wave S (S-chip; the sitting's A1.6): after a set_model on a live session the chip names the model asked for,
  // marked as the selector marks its row, until an init frame reports running it
  it('the model chip names a model asked for and not yet reported, marked setting…, until the engine reports it', async () => {
    const direct = { mode: 'direct' as const, baseUrl: null, verified: 'direct' as const, autoModeServer: 'unknown' as const, localLane: null };
    live(A, { status: { model: { requested: 'haiku', resolved: 'claude-sonnet' }, gateway: direct } });
    mount([{ index: 0, id: A }]);
    const chip = () => within(composerOf(0)).getByRole('button', { name: /^Model / });
    await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5, setting…'));
    expect(chip().textContent).toBe('Haiku 5.5setting…');
    live(A, { status: { model: { requested: 'haiku', resolved: 'claude-haiku-5-5' }, gateway: direct } }); // the next turn's init frame
    await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5'));
    expect(chip().textContent).toBe('Haiku 5.5');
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

    it('a choice on a session with no ready process is named, marked, while the session starts for it', async () => {
      live(A, { status: { process: 'exited', model: { requested: 'sonnet', resolved: 'claude-sonnet' }, gateway: direct } });
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet'));
      await choose(/^Haiku/);
      await waitFor(() => expect(fake.pending('session.acquire')).toBe(1)); // the start is held
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5, setting…'));
      await act(() => fake.reply('session.acquire', { status: 'failed', appSessionId: A_ID, message: 'The session did not become ready.', resources: { worktree: null, record: 'kept', transcript: 'kept' } }));
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Sonnet')); // nothing applied: the request is gone
    });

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

    it('a model chosen before the engine has reported any is marked until it does', async () => {
      live(A, { status: { model: { requested: null, resolved: null }, gateway: direct } });
      mount([{ index: 0, id: A }]);
      await choose(/^Haiku/);
      await waitFor(() => expect(fake.pending('session.setModel')).toBe(1));
      await act(() => fake.reply('session.setModel', SET));
      live(A, { status: { model: { requested: 'haiku', resolved: null }, gateway: direct } }); // the host's status after the answer
      await waitFor(() => expect(chip().getAttribute('aria-label')).toBe('Model Haiku 5.5, setting…'));
      live(A, { status: { model: { requested: 'haiku', resolved: 'claude-haiku-5-5' }, gateway: direct } }); // the first init frame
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
      // UX wave U4a (decision 19): the name, the effort drawn muted, the whole display name and the alias as the tooltip
      expect(within(chip()).getByText('Sonnet relay').className).not.toContain('text-fg-muted');
      expect(within(chip()).getByText('High').className).toContain('text-fg-muted');
      expect(accessibleDescription(chip())).toBe('Sonnet relay · sonnet-relay');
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
  it.each([['acceptEdits', 'Accept edits'], ['plan', 'Plan'], ['bypassPermissions', 'Bypass permissions'], ['default', 'Manual']] as const)('names the refused-auto fallback %s by its label and lets the notice be dismissed', async (mode, label) => {
    live(A, { status: { permissionMode: { requested: 'auto', effective: mode, refusal: 'auto_mode_model' } } });
    mount([{ index: 0, id: A }]);
    const note = within(composerOf(0)).getByRole('note', { name: 'Permission mode notice' });
    expect(note.textContent).toContain(`Auto mode isn't available for this session. Using ${label} instead.`);
    expect(within(composerOf(0)).getByRole('button', { name: /^Permission mode / }).getAttribute('aria-label')).toBe(`Permission mode ${label} · This model does not support auto mode`);
    await userEvent.click(within(note).getByRole('button', { name: 'Dismiss' }));
    expect(within(composerOf(0)).queryByRole('note', { name: 'Permission mode notice' })).toBeNull();
  });

  // The owner's ruling (2026-10-30): an unseen error is the notice above the frame, in its own words; seen or dismissed
  // it retires, and no notice stays behind
  it('shows an unseen API error in its own words as its notice, and nothing once it is seen or dismissed', () => {
    live(A);
    const words = 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.';
    const error = pageItem(item(A_ID, 'error', '2026-10-08T10:00:00.000Z', { summary: words, request: { requestId: null, toolUseId: null, taskId: null, agentId: null } }));
    useAttention.setState((s) => ({ bySession: new Map(s.bySession).set(A, [error]), version: s.version + 1 }));
    mount([{ index: 0, id: A }]);
    expect(within(composerOf(0)).getByText(words)).toBeTruthy();
    for (const state of ['confirmed', 'retired'] as const) {
      act(() => useAttention.setState((s) => ({ bySession: new Map(s.bySession).set(A, [{ ...error, state }]), version: s.version + 1 })));
      expect(within(composerOf(0)).queryByText(words)).toBeNull();
    }
  });

  it('renews the route’s catalogue when the process becomes ready, not at each mount of a ready session', async () => {
    live(A, { status: { process: 'initializing' } });
    const view = mount([{ index: 0, id: A }]);
    await waitFor(() => expect(invoked('engine.models')).toHaveLength(1));
    live(A); // ready: the launch's initialize has updated the route's catalogue
    await waitFor(() => expect(invoked('engine.models')).toHaveLength(2));
    view.unmount();
    mount([{ index: 0, id: A }]); // a tab switch back: the cached catalogue stands
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(invoked('engine.models')).toHaveLength(2);
  });

  it('keeps `!` enabled while busy as Run, and the control says it runs now inside the turn', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await type('!ls');
    await waitFor(() => expect(primary().textContent).toBe('Run'));
    expect(greyed(primary())).toBe(false);
    expect(accessibleDescription(primary())).toBe('Runs now; the model sees the output in this turn · Enter');
    expect(primary().getAttribute('aria-description')).toBe('Runs now; the model sees the output in this turn');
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
    await waitFor(() => expect(invoked('session.applyFlagSettings')).toEqual([{ appSessionId: A_ID, settings: { permissions: { additionalDirectories: ['/work/app-a/extra', '/work/picked'] } } }]));
    await waitFor(() => expect(invoked('session.listPermissionRules')).toHaveLength(3)); // read at the change, and again afterwards
    await user.click(chip);
    await waitFor(() => expect(invoked('session.listModels')).toHaveLength(1)); // the mode menu reads the models as it opens
  });

  // P2-A M3 review (acceptance 5): on a session with no ready process the chosen directory starts it first, shown beside
  // the "+". The word cut (C20): a spinner named by the wait's words, which the "+" carries as its description (its tooltip
  // on pointing or focus); the menu item says no wait, only a real refusal.
  it('Add directory… on an exited session shows a spinner named Starting… after the choice while the session starts, then adds it', async () => {
    live(A, { status: { process: 'exited' } });
    mount([{ index: 0, id: A }]);
    const user = userEvent.setup();
    expect(await addDirectoryState(user)).toBeNull(); // offered: the choice starts the session
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: 'Add directory…' }));
    await waitFor(() => expect(invoked('session.acquire')).toEqual([{ appSessionId: A_ID, reason: 'chip' }])); // after the picker answered
    expect(invoked('layout.pickFiles')).toHaveLength(1);
    const phase = composerOf(0).querySelector('[data-add-directory-phase]');
    expect(phase?.textContent).toBe(''); // no words beside the "+"
    expect(await within(composerOf(0)).findByRole('progressbar', { name: 'Starting…' })).toBeTruthy();
    expect(within(composerOf(0)).getByRole('button', { name: 'Add files, photos or commands', description: 'Starting…' })).toBe(plusOf());
    expect(await addDirectoryState(user)).toBe(''); // greyed while it starts, with no words of its own
    expect(invoked('session.applyFlagSettings')).toEqual([]);
    await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: A_ID, launched: true, joined: false }));
    await waitFor(() => expect(invoked('session.applyFlagSettings')).toEqual([{ appSessionId: A_ID, settings: { permissions: { additionalDirectories: ['/work/app-a/extra', '/work/picked'] } } }]));
    await waitFor(() => expect(composerOf(0).querySelector('[data-add-directory-phase]')).toBeNull());
  });

  it('integrates message tools and submit in the writing surface and keeps the session target beside it', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    const toolbar = within(composerOf(0)).getByRole('toolbar', { name: 'Composer tools' });
    await waitFor(() => expect(within(toolbar).getByRole('button', { name: /^Context window/ })).toBeTruthy());
    const labels = within(toolbar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
    const box = composerOf(0).querySelector('[data-composer-box]')!;
    expect(box.contains(toolbar)).toBe(true);
    expect(box.querySelector('[data-submit-state]')).not.toBeNull();
    const scope = within(composerOf(0)).getByRole('group', { name: 'Session location' });
    expect(within(scope).getByRole('button', { name: /^Location / })).toBeTruthy();
    expect(labels).toEqual(['Add files, photos or commands', expect.stringMatching(/^Permission mode /), 'Dictate', expect.stringMatching(/^Model /), expect.stringMatching(/^Context window/)]);
  });

  it('offers a task prompt without inserting draft text before the first send', async () => {
    stubIntent();
    mount([{ index: 0, id: A }]);
    const editor = await within(composerOf(0)).findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(editor.querySelector('[data-placeholder]')?.getAttribute('data-placeholder')).toMatch(/task/i));
    expect(editor.textContent).toBe('');
  });

  // W10 (C9): on an unstarted tab Add directory… patches the intent, and the project row lists the directories read-only
  it('adds a directory to an unstarted tab’s intent from the "+" menu, listed in the project row’s tooltip and menu', async () => {
    const stub = stubIntent({ additionalDirectories: ['/work/other'] });
    mount([{ index: 0, id: A }]);
    const user = userEvent.setup();
    await user.click(plusOf());
    await user.click(await screen.findByRole('menuitem', { name: 'Add directory…' }));
    await waitFor(() => expect(stub.patch).toHaveBeenCalledWith({ additionalDirectories: ['/work/other', '/work/picked'] }));
    expect(invoked('session.applyFlagSettings')).toEqual([]);
  });

  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D11 and §H): a new chat's "+" menu offers Tools
  // once its machine's spine has answered a set, and writes the choice through the intent; a fork offers none and asks
  // nothing, and a spine that answers without a set (one that predates the choice) draws none.
  describe('the Tools submenu of an unstarted tab', () => {
    const toolsItem = () => screen.queryByRole('menuitem', { name: 'Tools' });

    it('is offered for a new chat whose spine knows the choice, and patches the intent', async () => {
      const stub = stubIntent();
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(fake.pending('machineSettings.get')).toBe(1));
      expect(fake.machines('machineSettings.get')).toEqual([TEST_MACHINE]);
      await act(() => fake.reply('machineSettings.get', machineAnswer(FULL_MAWS_TOOL_SET)));
      const user = userEvent.setup();
      await user.click(plusOf());
      act(() => screen.getByRole('menuitem', { name: 'Tools' }).focus());
      await user.keyboard('{ArrowRight}');
      await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Auxiliary' }));
      await waitFor(() => expect(stub.patch).toHaveBeenCalledWith({ mawsTools: { ...FULL_MAWS_TOOL_SET, auxiliary: false } }));
    });

    it('is not offered on a spine that predates the choice', async () => {
      stubIntent();
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(fake.pending('machineSettings.get')).toBe(1));
      await act(() => fake.reply('machineSettings.get', machineAnswer()));
      await userEvent.setup().click(plusOf());
      await screen.findByRole('menuitem', { name: /^Plugins/ });
      expect(toolsItem()).toBeNull();
    });

    it('is not offered for a fork, which asks its spine nothing', async () => {
      stubIntent({ kind: 'fork' });
      mount([{ index: 0, id: A }]);
      await userEvent.setup().click(plusOf());
      await screen.findByRole('menuitem', { name: /^Plugins/ });
      expect(toolsItem()).toBeNull();
      expect(invoked('machineSettings.get')).toEqual([]);
    });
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
  it('a plugin’s fill enters the draft and sends nothing by itself', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    let filled = false;
    act(() => void (filled = promptPort().fill('the plugin’s words', 'replace')));
    expect(filled).toBe(true);
    await settle();
    expect(editorOf().editor.getText()).toBe('the plugin’s words');
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.steer')).toEqual([]);
  });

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

  it('sends a draft of several lines on Enter, during a turn as at the next step', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(fake.pending('session.queue.list')).toBe(0));
    act(() => void editorOf().editor.commands.setContent(docOf([paragraph(textNode('one'), hardBreak(), textNode('two'), hardBreak(), textNode('three'))])));
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(invoked('session.steer')).toEqual([{ appSessionId: A_ID, content: 'one\ntwo\nthree', priority: 'next' }]));
  });

  it('the empty box reads both keys while a turn runs, and its own words otherwise', async () => {
    live(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(placeholder()).not.toBeNull());
    expect(placeholder()).not.toBe(PLACEHOLDER_BOTH);
    busy(A);
    await waitFor(() => expect(placeholder()).toBe(PLACEHOLDER_BOTH));
    expect(PLACEHOLDER_BOTH).toBe('Enter to send, ⌘Enter to queue for later');
    live(A);
    await waitFor(() => expect(placeholder()).not.toBe(PLACEHOLDER_BOTH));
  });

  it('an unstarted New chat starts on Enter whatever the line count, and on ⌘Enter as on Enter', async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    act(() => void editorOf().editor.commands.setContent(docOf([paragraph(textNode('one'), hardBreak(), textNode('two'), hardBreak(), textNode('three'))])));
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Enter' });
    expect(stub.start).toHaveBeenCalledWith({ content: 'one\ntwo\nthree', display: 'one\ntwo\nthree' });
    await stub.answer({ ok: false, error: 'refused for the test' });
    await waitFor(() => expect(isStarting(useComposerStore.getState(), A)).toBe(false));
    await cmdEnter();
    await waitFor(() => expect(stub.start).toHaveBeenCalledTimes(2));
    await stub.answer({ ok: false, error: 'refused for the test' }); // settled: no submission of A outlives the test
    await waitFor(() => expect(isStarting(useComposerStore.getState(), A)).toBe(false));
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

    it('sends ⌘Enter with no turn running', async () => {
      terminalTurn(false);
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(editorOf()).toBeTruthy());
      expect(placeholder()).not.toBe(PLACEHOLDER_ENTER);
      act(() => editorOf().focus());
      await type('now');
      await cmdEnter();
      await waitFor(() => expect(fake.invoked('laneA.send')).toEqual([{ appSessionId: A_ID, text: 'now' }]));
      await act(() => fake.reply('laneA.send', { key: { writer: 'maws/m', seq: 2 }, state: 'entered', uuid: 'row-2' }));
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
    expect(invoked('session.interrupt')).toEqual([{ appSessionId: B_ID, cancelEngineQueued: false, holdEngineQueued: true }]); // the plain stop holds waiting steers (W1)
    act(() => editorOf(0).focus()); // focus moves to pane 0: C5's pane corrects focusedPane on focusin
    expect(currentSet(useLayout.getState().main).focusedPane).toBe(0);
    await key(editorOf(0), { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toEqual([
      { appSessionId: B_ID, cancelEngineQueued: false, holdEngineQueued: true },
      { appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true },
    ]);

    live(A); // idle
    await key(editorOf(0), { key: '.', code: 'Period', metaKey: true });
    expect(invoked('session.interrupt')).toHaveLength(2);
    view.unmount();
    expect(bindingsOf('composer.stop')).toHaveLength(0);
  });

  it('holds one registration however many composers mount and unmount', async () => {
    busy(A);
    tabs(0);
    const first = mount([{ index: 0, id: A }], <ComposerAppKeys />);
    const second = render(
      <QueryClientProvider client={queryClient}>
        <Composer appSessionId={B} paneIndex={1} />
      </QueryClientProvider>,
    );
    expect(bindingsOf('composer.stop')).toHaveLength(1);
    second.unmount();
    expect(bindingsOf('composer.stop')).toHaveLength(1);
    first.unmount();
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
    expect(invoked('session.interrupt')).toEqual([{ appSessionId: A_ID, cancelEngineQueued: false, holdEngineQueued: true }]);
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

  // The closing menu's timer gives the keyboard back with nothing holding it, and the editor's focus lands a frame later.
  // With ⇧⌘M pressed in that frame (the case above's order under load), Tiptap's late focus pulled the focus out of the
  // mode menu, which closed; the frame now yields to a menu opened since the call.
  it('a chord pressed in the frame before a closed menu’s keyboard reaches the editor keeps its menu', async () => {
    live(A);
    live(B);
    tabs(1);
    mount([{ index: 0, id: A }, { index: 1, id: B }], <ComposerAppKeys />);
    act(() => editorOf(1).focus());
    await chord(...EFFORT);
    expect(await screen.findByText('effort view')).toBeTruthy();
    const frames: FrameRequestCallback[] = [];
    const held = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    onTestFinished(() => held.mockRestore());
    await chord(...EFFORT); // closed with the keyboard in it: it is left on the body
    await act(() => new Promise((resolve) => setTimeout(resolve, 10))); // Radix's unmount timer: the close gives the keyboard back
    expect(frames).toHaveLength(1); // the return asked for, its frame still to come
    act(() => editorOf(1).focus()); // as the case above
    await chord(...MODE); // in the frame after the close
    act(() => frames.splice(0).forEach((frame) => frame(performance.now()))); // the frame comes
    expect(useComposerStore.getState().modeMenus.has(B)).toBe(true);
    expect(within(document.body).getByRole('menu', { name: 'Permission mode' })).toBeTruthy();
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

    it('after a model is chosen the effort view is on screen: ⇧⌘I opens the list again, and ⇧⌘E closes the menu', async () => {
      live(A);
      tabs(0);
      mount([{ index: 0, id: A }], <ComposerAppKeys />);
      act(() => editorOf(0).focus());
      await chord(...MODEL);
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Haiku/ }));
      await waitFor(() => expect(fake.pending('session.setModel')).toBe(1));
      await act(() => fake.reply('session.setModel', { ok: true, error: null, code: null }));
      await waitFor(() => expect(shownView()).toBe('effort')); // a pick returns to the effort view
      await chord(...MODEL);
      await waitFor(() => expect(shownView()).toBe('model'));
      expect(useComposerStore.getState().chipWidgets.get(A)).toMatchObject({ name: 'model' });
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Sonnet/ }));
      await waitFor(() => expect(fake.pending('session.setModel')).toBe(1));
      await act(() => fake.reply('session.setModel', { ok: true, error: null, code: null }));
      await waitFor(() => expect(shownView()).toBe('effort'));
      await chord(...EFFORT); // the effort view on screen: closed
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
  it.each([
    ['model', MODEL],
    ['effort', EFFORT],
    ['mode', MODE],
  ] as const)('in the float’s bar, the %s menu’s chord leaves the menu state as it was and calls no open callback', async (_, pressed) => {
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
    await chord(pressed[0], pressed[1]);
    await chord(pressed[0], pressed[1]);
    await act(async () => {});
    expect(useComposerStore.getState().chipWidgets).toBe(chipWidgets);
    expect(useComposerStore.getState().modeMenus).toBe(modeMenus);
    expect(invoked('session.listModels'), 'no chip opened to read the engine’s models').toEqual([]);
  });
});

// UX wave U10b (O-43; §F.3, H11): in the float's bar nothing is drawn under the box: a plugin's band stands above the
// frame as in a pane, and its hint under the frame is not drawn.
describe('the composer as the float’s bar (UX wave U10b)', () => {
  const ENGINE = { tree: { type: 'engine', ref: 0 }, props: {}, rewritten: false, hooked: false };
  // The render answers pass3/mods-surface-render-sites recorded, by component (the first of each).
  function recorded(): Record<string, unknown> {
    const asked = new Map<string, string>();
    const out: Record<string, unknown> = {};
    for (const row of loadJournal('pass3', 'mods-surface-render-sites')) {
      const f = row.frame as { type?: string; request_id?: string; request?: { subtype?: string; component?: string }; response?: { request_id?: string; response?: unknown } };
      if (row.direction === 'out' && f.type === 'control_request' && f.request?.subtype === 'ui_render') asked.set(f.request_id!, f.request.component!);
      if (row.direction === 'in' && f.type === 'control_response' && asked.has(f.response!.request_id!)) out[asked.get(f.response!.request_id!)!] ??= f.response!.response;
    }
    return out;
  }
  // every site's render asked so far, answered as the fixture did
  async function answerSites(): Promise<void> {
    const answers = recorded();
    let answered = 0;
    await waitFor(() => expect(fake.pending('session.ui.render')).toBeGreaterThan(0));
    while (fake.pending('session.ui.render') > 0) {
      const input = fake.invoked('session.ui.render')[answered] as { component: string };
      answered += 1;
      await act(() => fake.reply('session.ui.render', answers[input.component] ?? ENGINE));
    }
  }

  it.each([
    ['in a pane', false],
    ['in the bar', true],
  ])('%s a plugin’s band stands above the frame, and its hint is drawn under it only in a pane', async (_, bar) => {
    live(A, { status: { uiSurface: { clientId: 'maws-main' } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Pane index={0}>
          <ComposerBarContext.Provider value={bar}>
            <Composer appSessionId={A} paneIndex={0} />
          </ComposerBarContext.Provider>
        </Pane>
      </QueryClientProvider>,
    );
    await answerSites();
    expect(await within(composerOf(0)).findByRole('region', { name: 'From plugins' })).toBeTruthy();
    expect(composerOf(0).querySelector('[data-plugin-hint]') !== null).toBe(!bar);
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

  it('asks nothing while another machine is chosen', async () => {
    stubIntent({}, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    expect(invoked('session.intent.prestart')).toEqual([]);
  });

  it('picking another machine after typing withdraws by the token its request carried and keeps the draft', async () => {
    stubIntent({}, {}, chosen);
    mount([{ index: 0, id: A }]);
    await type('build it');
    const { token } = invoked('session.intent.prestart')[0] as { token: string };
    await act(() => fake.reply('session.intent.prestart', { status: 'started', token }));
    act(() => useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY }));
    await waitFor(() => expect(invoked('session.intent.prestart.withdraw')).toEqual([{ appSessionId: A_ID, token }]));
    expect(editorOf().editor.getText()).toBe('build it');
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
    useSessions.setState({ projects: new Map(useSessions.getState().projects).set(P, project(P, 0, { name: 'app', directory: '/repo', org: { key: KEY, name: 'app', source: 'remote', smnsId: null } })) });
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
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

  it('after a timeout offers Check again, which asks after the same start rather than starting another', async () => {
    stubIntent({ permissionMode: 'acceptEdits' }, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    await act(() => fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout'));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((x) => x.label)])).toEqual([[SPAWN_WORDS.unconfirmed('mini'), ['Check again']]]));
    await type(' and test it');
    act(() => useNotices.getState().notices[0].actions[0].run());
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect(within(composerOf(0)).getByRole('status', { name: 'Starting' }).textContent).toBe(SPAWN_WORDS.checking('mini', true));
    expect(invoked('session.spawn')).toEqual([
      { checkout: '/srv/app', permission_mode: 'acceptEdits', brief: 'build it' },
      { checkout: '/srv/app', permission_mode: 'acceptEdits', brief: 'build it' },
    ]);
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' })); // settled: the next try starts afresh
    await waitFor(() => expect(within(composerOf(0)).queryByRole('status', { name: 'Starting' })).toBeNull());
    expect(editorOf().editor.getText()).toBe('build it and test it'); // the edit stayed
  });

  // M4's milestone review: a reload keeps the start the tab was checking on, so its next Send goes to that attempt
  it('after a reload checks on the held start rather than starting on this Mac', async () => {
    const stub = stubIntent({ permissionMode: 'acceptEdits' }, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    await act(() => fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout'));
    cleanup(); // the page reloads
    useRemoteSpawn.setState({ chosen: new Map() });
    restoreHeldAttempts();
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    expect(within(composerOf(0)).getByRole('status', { name: 'Starting' }).textContent).toBe(SPAWN_WORDS.checking('mini', false));
    expect(invoked('session.spawn')).toHaveLength(2);
    expect(stub.start).not.toHaveBeenCalled();
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' }));
  });

  // the milestone re-review: the target is kept before the first spawn is asked, so a reload while it is out keeps it
  it('after a reload during the first start, sends to that machine again and never starts on this Mac', async () => {
    const stub = stubIntent({ permissionMode: 'acceptEdits' }, {}, chosen);
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY });
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(1));
    cleanup(); // the page reloads before mini answers: a new page's modules, with only the window's session storage
    useRemoteSpawn.setState({ chosen: new Map(), spawning: new Map() });
    useComposerStore.setState({ starting: new Set() });
    forgetSubmissions();
    restoreHeldAttempts();
    mount([{ index: 0, id: A }]);
    await type('build it');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.spawn')).toBe(2));
    expect(invoked('session.spawn')).toHaveLength(2);
    expect(stub.start).not.toHaveBeenCalled();
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' }));
    await act(() => fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' }));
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

  // W3 (B6): the composer has no edit mode; a draft written before W3 may still carry one, which loads as plain text
  it('a draft that carries the retired edit mode restores its text and nothing of the edit', async () => {
    const doc = { ...docOf([paragraph(textNode('kept in the intent'))]), attrs: { attachments: [], editing: { messageUuid: 'u-1', seenCursor: 'u-1' } } };
    stubIntent({ draft: { doc, attachments: [], updatedAt: '2026-09-29T10:00:00.000Z' } });
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf().editor.getText()).toBe('kept in the intent'));
    expect(composerOf(0).querySelector('[data-edit-mode]')).toBeNull();
    expect(useComposerStore.getState().inlineEdits.size).toBe(0);
    expect(invoked('session.drafts.set')).toEqual([]);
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

  it("shows C10's setup phases on the submit control while the setup runs, then the held message's reason", async () => {
    const stub = stubIntent();
    mount([{ index: 0, id: A }]);
    await type('go');
    await key(editorOf(), { key: 'Enter' });
    act(() => stub.set({ message: { content: 'go', display: 'go' } }));
    await stub.answer({ ok: true });
    for (const phase of ['Creating worktree one…', 'Trusting /repo…', 'Starting…']) {
      act(() => stub.setPhase(phase));
      await waitFor(() => expect(accessibleDescription(primary())).toBe(phase));
      expect(primary().textContent).toBe('Starting…');
      expect(greyed(primary())).toBe(true);
    }
    act(() => stub.setPhase(null));
    await waitFor(() => expect(accessibleDescription(primary())).toBe('Your first message is with the setup above'));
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

  // New chat (2026-10-01, the owner's ruling): the chip only reads; worktrees and branches are no longer listed in it
  it('the location chip names the directory, the path in its tooltip and popover, and offers no worktree or branch choice', async () => {
    const repo = '/Users/owner/code/repo';
    stubIntent({ location: { kind: 'directory', path: repo } });
    mount([{ index: 0, id: A }]);
    const chip = within(composerOf(0)).getByRole('button', { name: `Location ${repo}` });
    expect(chip.textContent).toBe('repo'); // the name; the path is the tooltip and the popover's first line; W9 (H2): no branch, no placeholder
    expect([chip.getAttribute('aria-label'), accessibleDescription(chip)]).toEqual([`Location ${repo}`, `${repo} · Where this session will run`]);
    const user = userEvent.setup();
    await user.click(chip);
    const popover = screen.getByRole('dialog', { name: 'Location' });
    expect(within(popover).getByText(repo)).toBeTruthy();
    expect(within(popover).queryByRole('menuitemradio')).toBeNull();
    expect(within(popover).queryByRole('textbox')).toBeNull(); // no new-worktree name, no branch search
  });

  it('holds `!` and `#` until the session starts, and hides the queue', async () => {
    stubIntent();
    mount([{ index: 0, id: A }]);
    await type('!ls');
    await waitFor(() => expect(accessibleDescription(primary())).toBe('Available once the session starts'));
    expect(greyed(primary())).toBe(true);
    expect(within(composerOf(0)).queryByRole('region', { name: 'Queued messages' })).toBeNull();
    expect(invoked('session.queue.list')).toEqual([{ appSessionId: A_ID }]); // read, but an unstarted session lists nothing
  });
});

// P2-A start (2026-10-09; the execution document §5.4, superseding C12's send-to-resume): Send on a session with a
// record and no ready process acquires it through the human seam, then sends; the text stays in the locked editor until
// the host accepts it. `!` and `#` acquire too. Archived and foreign-held sessions refuse with their words.
describe('Send on a session with a record and no ready process', () => {
  const exitedBy = (appSessionId: AppSessionId, reason: 'budget' | 'stop' | 'crash') =>
    live(appSessionId, { status: { process: 'exited', exit: { code: 0, signal: null, reason, at: '2026-09-29T14:02:00.000Z', release: null } } });
  const READY = { status: 'ready', appSessionId: A_ID, launched: true, joined: false };
  beforeEach(() => useSetup.setState({ cards: new Map() }));

  it.each(['budget', 'stop', 'crash'] as const)('an exited session (%s) starts on Send: the text stays locked until the host accepts it, then clears and is recorded', async (reason) => {
    exitedBy(A, reason);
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

  it('a trust card holds the message: nothing is sent, the editor and its draft keep the text', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() }));
    await waitFor(() => expect(useSetup.getState().cards.get(A)).toMatchObject({ kind: 'trust', message: { content: 'carry on', display: 'carry on' } }));
    expect(editorOf().editor.getText()).toBe('carry on');
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.history.append')).toEqual([]);
    await waitFor(() => expect(JSON.stringify(invoked('session.drafts.set').at(-1))).toContain('carry on'), { timeout: 3_000 });
    expect(useNotices.getState().notices).toEqual([]);
  });

  it('a refusal says why with Retry, and the text stays', async () => {
    exitedBy(A, 'stop');
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => fake.reply('session.acquire', { status: 'missing_directory', appSessionId: A_ID, directory: '/work/gone' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([['Directory not found: /work/gone', ['Retry']]]));
    expect(editorOf().editor.getText()).toBe('carry on');
    expect(invoked('session.send')).toEqual([]);
  });

  it('an archived session and a foreign-held one refuse Send with their words', () => {
    exitedBy(A, 'stop');
    live(B, { status: { process: 'exited' }, record: { holder: { kind: 'terminal', pid: 42 } } });
    useSessions.getState().applyDigest(digest(A, { phase: 'exited', availability: 'archived' }), TEST_MACHINE);
    useSessions.getState().applyDigest(digest(B, { phase: 'foreign', availability: 'foreign_held' }), TEST_MACHINE);
    mount([{ index: 0, id: A }, { index: 1, id: B }]);
    for (const [pane, words] of [[0, 'Archived · unarchive it to continue'], [1, 'Held by terminal · 42']] as const) {
      expect(accessibleDescription(primary(pane))).toBe(words);
      expect(greyed(primary(pane))).toBe(true);
    }
  });

  it('a start in flight reads Starting… and Send stays enabled to join it', async () => {
    exitedBy(A, 'stop');
    useSessions.getState().applyDigest(digest(A, { phase: 'exited', availability: 'starting' }), TEST_MACHINE);
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await waitFor(() => expect(greyed(primary())).toBe(false));
    expect(primary().textContent).toBe('Starting…');
    expect(primary().getAttribute('aria-description')).toBe('Sends once the session has started');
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

// P2-F (L116): the seam's state refusal comes before the size pre-check, so an oversized Enter on a session that can
// neither send nor start (no record; its process ended or starting) keeps the draft quietly, as a normal one does
// P5 O7 M2: a lane B session on another machine, its commands carried over that machine's RL2 link by main's adapter.
// A send says "Sending to <machine>…" while on its way (A4's hold can take a minute), clears the draft only once the
// machine took it, and on an error keeps the text with main's words and Send again. P5 O8 M6a: the draft is the member's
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
  const onMachine = (capabilities?: string[]) =>
    useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'this Mac', local: true, state: 'up', since: '2026-12-02T09:00:00.000Z', generation: 1, carrier: 'socket', ...(capabilities && { capabilities }) }]);
  beforeEach(() => {
    useSetup.setState({ cards: new Map() });
    resetTypingResume();
    onMachine(['rl2.speculative-acquire']);
  });
  afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map() }));

  // perf-under-load M14's confirming review: a machine whose reader does not know `speculative` (an older daemon, an
  // older endpoint) is asked nothing at the keystroke, since it would drop the flag or refuse the request; Send acquires
  it.each([
    ['a machine that does not list it', ['rl2.git-reads']],
    ['a machine whose capabilities are not known yet', undefined],
  ])('the keystroke asks nothing of %s', async (_, capabilities) => {
    onMachine(capabilities);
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

  it.each([
    ['a refusal', (f: FakeClient) => f.reply('session.acquire', { status: 'missing_directory', appSessionId: A_ID, directory: '/work/gone' })],
    ['a trust card', (f: FakeClient) => f.reply('session.acquire', { status: 'needs_trust', appSessionId: A_ID, trust: trustState() })],
    ['a failed command', (f: FakeClient) => f.fail('session.acquire', 'the engine host is not available')],
    // a prompt retained behind an earlier refusal (a card's): the keystroke's acquisition is refused and forwards nothing
    ['a retained prompt', (f: FakeClient) => f.reply('session.acquire', { status: 'refused', appSessionId: A_ID, reason: 'busy', message: 'A prompt is waiting in this session · open it to send or discard the prompt first' })],
  ])('%s at the keystroke shows nothing and docks nothing; the text stays', async (_, answer) => {
    releasedAt(RELEASED_AT);
    mount([{ index: 0, id: A }]);
    await type('carry on');
    await waitFor(() => expect(fake.pending('session.acquire')).toBe(1));
    await act(() => answer(fake));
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
    window.maws = preloadOf(remote);
  });

  it('says “Sending to <machine>…” while a send is on its way, and clears the text once the machine took it', async () => {
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(within(composerOf(0)).getByRole('status', { name: 'Sending' }).textContent).toBe('Sending to mini…');
    expect(editorOf().editor.getText()).toBe('over there');
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(within(composerOf(0)).queryByRole('status', { name: 'Sending' })).toBeNull();
    expect(remote.invoked('session.history.append')).toEqual([]); // the prompt history is the machine's; its link offers no write
  });

  it('keeps the text on main’s error, with its words and Send again', async () => {
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    await act(() => remote.fail('session.send', 'Not sent: mini is offline', 'host_unavailable'));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([['Not sent: mini is offline', ['Send again']]]));
    expect(editorOf().editor.getText()).toBe('over there');
    expect(within(composerOf(0)).queryByRole('status', { name: 'Sending' })).toBeNull();
  });

  // Board 525: another member's session refuses the words at the member's grade (View): the refusal says so with whom to
  // ask and no Send again, and the composer closes, its line naming Converse and the owner, the editor read-only
  it('closes on another member’s session once the machine refused a send at the member’s grade, naming Converse and the owner', async () => {
    resetReader();
    const ana = { id: 'member-ana', email: 'ana@example.test', name: 'Ana' };
    useSessions.setState({ listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r', { owners: [ana.id], mine: false }), appId: R }]]), members: new Map([[ana.id, ana]]), member: 'member-me' });
    mount([{ index: 0, id: R }]);
    await type('over there');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    await act(() => remote.fail('session.send', 'session.send: refused grade by machine mini', 'internal', { refusal: 'grade' }));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([[READER.notSent('Ana'), []]]));
    expect(within(composerOf(0)).getByRole('status', { name: 'Your access' }).textContent).toBe(READER.cantTalk('Ana'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toContain(READER.cantTalk('Ana'));
    await waitFor(() => expect(editorOf().getAttribute('contenteditable')).toBe('false'));
    expect(editorOf().editor.getText()).toBe('over there'); // the words stay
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

  it('disables Stop and Send with UC-7.5’s sentence while the machine is offline, and Enter sends nothing', async () => {
    runningWithLinkDown({ since: new Date(Date.now() - 5 * 60_000).toISOString(), generation: 1 });
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toContain('Stop is unavailable while mini is offline.');
    await type('kept for later');
    await waitFor(() => expect(primary().textContent).toBe('Send'));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toContain('Send is unavailable while mini is offline.');
    await key(editorOf(), { key: 'Enter' });
    expect(remote.invoked('session.send')).toEqual([]);
    expect(remote.invoked('session.steer')).toEqual([]);
    expect(remote.invoked('session.interrupt')).toEqual([]);
    expect(editorOf().editor.getText(), 'the draft stays').toBe('kept for later');
  });

  it('closes the model and mode chips with the overlay’s reason', async () => {
    const reason = 'mini refused this device (grade)';
    act(() => applyRemoteSession(remoteSessionState(R, { controls: { ...ALL_OPEN, model: { available: false, reason }, mode: { available: false, reason } } })));
    mount([{ index: 0, id: R }]);
    expect(accessibleDescription(within(composerOf(0)).getByRole('button', { name: /^Model / }))).toBe(reason);
    expect(accessibleDescription(within(composerOf(0)).getByRole('button', { name: /^Permission mode/ }))).toBe(reason);
  });

  // P5 O16 M3b fix wave 2: re-attaching after its machine's engine host was replaced, the session's Stop would be
  // session.stop, which its machine's link does not carry: disabled, saying so, and nothing is asked of the machine
  it('a re-attaching session there: Stop disabled with its reason, nothing sent', async () => {
    act(() => {
      useSessions.setState({ engine: new Map(useSessions.getState().engine).set(R, addressing.output('engine.sessions').lift([{ ...status('app-r', { process: 'initializing' }), holder: { pid: 4100, holderId: 'L-1', adopted: true } }], OTHER_MACHINE)[0]!) });
    });
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(primary().dataset.submitState).toBe('end'));
    expect(primary().textContent).toBe('Stop');
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toBe(REATTACHING_STOP_REMOTE);
    expect(remote.invoked('session.stop')).toEqual([]);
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
    expect(within(composerOf(0)).getByRole('status', { name: 'Sending' }).textContent).toBe('Sending to mini…');
    act(() => remote.event('remote.upload', { appSessionId: 'app-r', file: 0, name: 'notes.txt', sent: 1, parts: 1 }, OTHER_MACHINE));
    expect(within(composerOf(0)).getByRole('status', { name: 'notes.txt upload' }).textContent).toBe('Uploading 1 of 1');
    await act(() => remote.reply('files.upload', { status: 'ok', paths: ['/work/app-r/.claude/desk-uploads/app-r/u.0.txt'] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'look\n\n@.claude/desk-uploads/app-r/u.0.txt' }]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
    expect(within(composerOf(0)).queryByRole('list', { name: 'attachments' })).toBeNull();
  });

  it('keeps the text and the file when its upload fails, with the words and Send again, and sends nothing', async () => {
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('look');
    queueComposerAttachment(R, { files: [new File(['hi'], 'notes.txt', { type: 'text/plain' })], text: '' });
    await waitFor(() => expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt'));
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.fail('files.upload', 'Not sent: mini is offline', 'host_unavailable'));
    await waitFor(() => expect(useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)])).toEqual([['Not sent: mini is offline', ['Send again']]]));
    expect(remote.invoked('session.send')).toEqual([]);
    expect(editorOf().editor.getText().trim()).toBe('look');
    expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('notes.txt');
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

  it('sends the document a spawn handed to a session in a worktree relative to that worktree', async () => {
    const uploaded = idleInWorktree();
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    rememberRemoteDraft(R, docOf([paragraph(textNode('read this'))], [{ id: 'h2', kind: 'file', name: 'notes.txt', mediaType: 'text/plain', bytes: 2, data: 'aGk=', persisted: true }]));
    queueFirstSend(R);
    mount([{ index: 0, id: R }]);
    await waitFor(() => expect(remote.pending('files.upload')).toBe(1));
    await act(() => remote.reply('files.upload', { status: 'ok', paths: [uploaded] }));
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(remote.invoked('session.send')).toEqual([{ appSessionId: 'app-r', content: 'read this\n\n@.claude/desk-uploads/app-r/u.0.txt' }]);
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
  const noticesOf = () => useNotices.getState().notices.map((n) => [n.text, n.actions.map((a) => a.label)]);

  it('sends a dropped PDF as a document too: its upload named in the send’s uploads, its mention kept in the text', async () => {
    await dropPdf();
    expect(remote.invoked('session.send')).toEqual([PDF_SEND]);
    await act(() => remote.reply('session.send', { messageUuid: null, disposition: 'sent', queueId: 'q-1' }));
    await waitFor(() => expect(editorOf().editor.getText()).toBe(''));
  });

  it('shows the machine’s refusal of a send for its upload as a send error with Send again, which sends the file up again', async () => {
    await dropPdf();
    await act(() => remote.fail('session.send', REMOTE_UPLOAD_REFUSED_WORDS, 'invalid_input', { refusal: 'malformed', uploads: 'refused' }));
    await waitFor(() => expect(noticesOf()).toEqual([[REMOTE_UPLOAD_REFUSED_WORDS, ['Send again']]]));
    expect(editorOf().editor.getText().trim()).toBe('read');
    expect(within(composerOf(0)).getByRole('list', { name: 'attachments' }).textContent).toContain('paper.pdf');
    act(() => useNotices.getState().notices[0].actions[0].run());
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
      await act(() => remote.fail('session.send', 'Not sent: mini is offline', 'host_unavailable'));
      await waitFor(() => expect(noticesOf()).toEqual([['Not sent: mini is offline', ['Send again']]]));
      now.mockReturnValue(Date.now() + UPLOAD_KEPT_MS + 1);
      act(() => useNotices.getState().notices[0].actions[0].run());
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

  // P5 O7 M8 ("The offer audit and its contract"): `!` and `#` are declared not offered on another machine: typed into a
  // ready session's box, Run and Save to memory are greyed with the declared words, and Enter dispatches nothing
  it.each([
    ['!ls', 'Run', 'session.bash'],
    ['#remember this', 'Save to memory', 'session.memoryAppend'],
  ] as const)('greys %s’s %s with the declared reason, and Enter runs nothing', async (typed, label, command) => {
    mount([{ index: 0, id: R }]);
    await type(typed);
    await waitFor(() => expect(primary().textContent).toBe(label));
    expect(greyed(primary())).toBe(true);
    expect(accessibleDescription(primary())).toBe(REMOTE_UNAVAILABLE[command]);
    await key(editorOf(), { key: 'Enter' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(remote.invoked(command)).toEqual([]);
    expect(editorOf().editor.getText()).not.toBe('');
  });

  // P5 O7 M8 (the e2e's first run): the refused Enter went read-only for its flight, which in Chromium drops the focus
  // to the page, and a refusal never took it back: the person's next keys (select-all, Backspace) reached nothing and
  // the box stayed in its greyed mode. The keyboard comes back to the box, and clearing it is a plain Send again.
  it('gives the keyboard back to the box after the greyed Enter, so clearing the text leaves `!`', async () => {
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

  // P5 O7 M8 review (the architect's option (a)): a send naming a PDF is a `session.send` even while a turn runs (a steer
  // carries no uploads), so it waits for the turn: the control says “Sends after this turn”, not the next-step steer
  it('says a send carrying a PDF while a turn runs goes after the turn, and a plain one at the next step', async () => {
    const s = useSessions.getState();
    useSessions.setState({ engine: new Map(s.engine).set(R, addressing.output('engine.sessions').lift([status('app-r', { engineState: 'running', turn: humanTurn })], OTHER_MACHINE)[0]!) });
    window.maws = { ...preloadOf(remote), pathForFile: () => '' } as PreloadBridge;
    mount([{ index: 0, id: R }]);
    await type('read');
    await waitFor(() => expect(primary().getAttribute('aria-description')).toBe('Sends at the next step'));
    queueComposerAttachment(R, { files: [new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' })], text: '' });
    await waitFor(() => expect(primary().getAttribute('aria-description')).toBe('Sends after this turn'));
    expect(accessibleDescription(primary())).toBe('Sends after this turn · Enter');
    expect(greyed(primary())).toBe(false);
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

describe('an oversized draft on a session the seam refuses by state', () => {
  it.each(['exited', 'starting'] as const)('Enter on a session %s with no record keeps the draft, with no warning and nothing dispatched', async (process) => {
    useSessions.setState({ engine: new Map(useSessions.getState().engine).set(A, { ...pageStatus(A), process }) });
    mount([{ index: 0, id: A }]);
    const oversized = 'x'.repeat(1024 * 1024 + 1);
    await type(oversized);
    await key(editorOf(), { key: 'Enter' });
    await act(async () => {});
    expect(editorOf().editor.getText()).toBe(oversized);
    expect(useNotices.getState().notices).toEqual([]);
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.steer')).toEqual([]);
    expect(invoked('session.history.append')).toEqual([]);
  });

  it('a ready session, and one with a record that would start, refuse it with the size warning before any dispatch or start', async () => {
    live(A);
    live(B, { status: { process: 'exited' } });
    mount([{ index: 0, id: A }, { index: 1, id: B }]);
    const oversized = 'x'.repeat(1024 * 1024 + 1);
    for (const pane of [0, 1] as const) {
      await type(oversized, pane);
      await key(editorOf(pane), { key: 'Enter' });
    }
    await waitFor(() => expect(useNotices.getState().notices.filter((n) => n.text.startsWith('Message too large'))).toHaveLength(2));
    expect(editorOf(0).editor.getText()).toBe(oversized);
    expect(editorOf(1).editor.getText()).toBe(oversized);
    expect(invoked('session.send')).toEqual([]);
    expect(invoked('session.steer')).toEqual([]);
    expect(invoked('session.acquire')).toEqual([]);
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

  it('a click-started capture still asking for permission ends when the window loses focus; its late start is dropped and the next click starts afresh', async () => {
    live(A);
    focusTabs(0, [A]);
    mount([{ index: 0, id: A }], <DictationKeys />);
    act(() => editorOf(0).focus());
    clickMic();
    expect(invoked('voice.start')).toHaveLength(1);
    const first = captureId();
    blurWindow();
    expect(invoked('voice.cancel')).toEqual([{ captureId: first }]);
    expect(dictationStatus(0)).toBeNull();
    voice({ kind: 'started', captureId: first, locale: 'en-US' });
    voice({ kind: 'partial', captureId: first, text: 'hello' });
    expect(dictationStatus(0)).toBeNull();
    expect(editorOf(0).editor.getText()).toBe('');
    expect(invoked('voice.stop')).toEqual([]);
    expect(invoked('voice.cancel')).toHaveLength(1);
    clickMic(); // idle again: a click starts a new capture rather than stopping the cancelled one
    expect(invoked('voice.start')).toEqual([{ captureId: first, locale: null }, { captureId: expect.not.stringMatching(first), locale: null }]);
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

  it('a key hold losing focus is cancelled once, though the key’s own route and the input-loss route both fire', async () => {
    live(A);
    focusTabs(0, [A]);
    mount([{ index: 0, id: A }], <DictationKeys />);
    act(() => editorOf(0).focus());
    await key(editorOf(0), altSpace);
    voice({ kind: 'started', captureId: captureId(), locale: 'en-US' });
    voice({ kind: 'partial', captureId: captureId(), text: 'hello' });
    blurWindow();
    expect(invoked('voice.cancel')).toEqual([{ captureId: captureId() }]);
    expect(editorOf(0).editor.getText()).toBe('');
    await keyUp(altSpace); // the key's latch is gone: its later release does nothing
    expect(invoked('voice.stop')).toEqual([]);
  });
});
// E9 end

// Add to chat (tools/code/add-line-to-chat.ts) puts a source quote at the end of the owning session's draft and gives it
// the keyboard, so it reaches only a box the person can see and edit: never one under the open Overview (whose Enter
// would send and Escape interrupt unseen), while a side conversation beside it stays in reach; and a New chat's box
// before its first send, which the first send then carries.
describe('Add to chat into the owning composer', () => {
  const addTo = (id: AppSessionId, text = 'File "/repo/a.ts" line 1\nconst a = 1') => {
    let added = false;
    act(() => void (added = useComposerStore.getState().focusTargets.get(id)!.addReference!('a.ts:1', text)));
    return added;
  };
  const chipIn = (index: 0 | 1) => within(composerOf(index)).queryByRole('button', { name: 'a.ts:1' });

  it('adds nothing to, and never focuses, a main composer the open Overview covers; a side conversation in view takes it', async () => {
    live(A);
    live(B);
    render(
      <QueryClientProvider client={queryClient}>
        <section data-region="main" aria-label="Main">
          <Pane index={0}>
            <Composer appSessionId={A} paneIndex={0} />
          </Pane>
          <div data-overview-host>
            <button type="button">Overview board</button>
          </div>
        </section>
        <section data-region="panel" aria-label="Side column">
          <Pane index={1}>
            <Composer appSessionId={B} paneIndex={1} />
          </Pane>
        </section>
      </QueryClientProvider>,
    );
    await type('draft in main', 0);
    act(() => useLayout.setState({ overviewOpen: true }));
    const board = screen.getByRole('button', { name: 'Overview board' });
    act(() => board.focus());
    await waitFor(() => expect(addTo(B)).toBe(true)); // the side conversation, beside the Overview, takes it
    expect(chipIn(1)).not.toBeNull();
    act(() => board.focus());
    expect(addTo(A)).toBe(false);
    expect(chipIn(0)).toBeNull();
    expect(editorOf(0).editor.getText()).toBe('draft in main');
    expect(document.activeElement).toBe(board); // the keyboard stays on the Overview
    act(() => useLayout.setState({ overviewOpen: false }));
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
        if (name === 'session.send' && sendAnswer === null) return new Promise((resolve) => (sendAnswer = resolve as (value: unknown) => void));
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
  });

  it('Esc and ⌘. that fail say so the same way, in one notice', async () => {
    busy(A);
    focusOn(A);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    await act(() => stops.fail('session.interrupt', 'the engine did not answer', 'timeout'));
    await waitFor(() => expect(notices()).toEqual(['Not stopped: the engine did not answer']));
    await key(editorOf(), { key: '.', code: 'Period', metaKey: true });
    await act(() => stops.fail('session.interrupt', 'the engine did not answer again', 'timeout'));
    await waitFor(() => expect(notices(), 'the one notice, said again').toEqual(['Not stopped: the engine did not answer again']));
  });

  it('reads “Stopping…”, disabled, once the Stop has been out 300 ms, and Stop again once it settles', async () => {
    busy(A);
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await act(async () => primary().click());
    expect(primary().textContent, 'not before 300 ms: on this Mac the act normally settles first').toBe('Stop');
    await waitFor(() => expect(primary().textContent).toBe('Stopping…'), { timeout: 2_000 });
    expect(greyed(primary())).toBe(true);
    await act(() => stops.reply('session.interrupt', { stillQueued: [], cancelled: [] }));
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    expect(greyed(primary())).toBe(false);
    expect(notices(), 'a Stop that worked says nothing').toEqual([]);
  });

  it('for a terminal session on this Mac, a refused Stop shows the same notice: “Not stopped: ” and the bridge’s words', async () => {
    live(A, { record: { holder: { kind: 'terminal', pid: 42 } } });
    act(() => applyLaneAState(A, laneAState(A, { turn: { running: true, unknown: false } })));
    try {
      mount([{ index: 0, id: A }]);
      await waitFor(() => expect(primary().textContent).toBe('Stop'));
      await act(async () => primary().click());
      await act(() => stops.reply('laneA.interrupt', { state: 'refused', code: 'busy', message: 'the terminal is busy' }));
      await waitFor(() => expect(notices()).toEqual(['Not stopped: the terminal is busy']));
    } finally {
      resetLaneAStore();
    }
  });

  it('sends no second interrupt from Esc or ⌘. while a Stop has been out past 300 ms', async () => {
    busy(A);
    focusOn(A);
    mount([{ index: 0, id: A }], <ComposerAppKeys />);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await act(async () => primary().click());
    await waitFor(() => expect(primary().textContent).toBe('Stopping…'), { timeout: 2_000 });
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    await key(editorOf(), { key: '.', code: 'Period', metaKey: true });
    expect(stops.calls.filter((c) => c === 'invoke session.interrupt'), 'the one Stop out').toHaveLength(1);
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

    it('shows main’s sentence as it is, for a refusal and for the pending sentence of a Stop whose outcome is not known', async () => {
      mount([{ index: 0, id: R }]);
      await waitFor(() => expect(primary().textContent).toBe('Stop'));
      await act(async () => primary().click());
      await act(() => stops.fail('session.interrupt', 'Not stopped: mini is offline', 'host_unavailable', { refusal: 'offline' }));
      await waitFor(() => expect(notices()).toEqual(['Not stopped: mini is offline']));
      await act(async () => primary().click());
      await act(() => stops.fail('session.interrupt', 'mini took the request but hasn’t confirmed it', 'timeout'));
      await waitFor(() => expect(notices()).toEqual(['mini took the request but hasn’t confirmed it']));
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
      await waitFor(() => expect(accessibleDescription(primary())).toContain('Stop is unavailable while mini is offline.'));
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

  it('is one polite region, visually hidden and empty, mounted with the composer', async () => {
    mode(A, 'default');
    mount([{ index: 0, id: A }]);
    await waitFor(() => expect(editorOf()).toBeTruthy());
    expect(composerOf(0).querySelectorAll('[data-mode-announcement]')).toHaveLength(1);
    expect(region().getAttribute('aria-live')).toBe('polite');
    expect(said()).toBe('');
  });

  it('the answer before the chip’s mode: said when the chip shows it', async () => {
    mode(A, 'default');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    expect(held).toHaveLength(1);
    await answer(0, taken('acceptEdits'));
    expect(said(), 'the chip still shows Manual').toBe('');
    mode(A, 'acceptEdits');
    await waitFor(() => expect(said()).toBe('Permission mode: Accept edits'));
  });

  it('the chip’s mode before the answer: said when the answer comes', async () => {
    mode(A, 'acceptEdits');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    mode(A, 'plan');
    expect(said(), 'not answered yet').toBe('');
    await answer(0, taken('plan'));
    await waitFor(() => expect(said()).toBe('Permission mode: Plan'));
  });

  it('a refused answer says the mode in force at once', async () => {
    mode(A, 'plan');
    mount([{ index: 0, id: A }]);
    await shiftTab(); // asks for Auto
    await answer(0, { effective: 'plan', refusal: 'auto_mode_model', error: 'model does not support auto' });
    expect(said()).toBe('Permission mode: Plan');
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

  it('a report of another mode before the answer reaches the chip is not this press’s', async () => {
    mode(A, 'acceptEdits');
    mount([{ index: 0, id: A }]);
    await shiftTab(); // asks for Plan
    mode(A, 'default'); // a report that is not this press's answer (a change made elsewhere)
    await answer(0, taken('plan'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(said(), 'Manual is not what the press changed').toBe('');
    mode(A, 'plan');
    await waitFor(() => expect(said()).toBe('Permission mode: Plan'));
  });

  it('a press after the prior one was answered, before the chip shows its mode: both are said', async () => {
    mode(A, 'default');
    mount([{ index: 0, id: A }]);
    await shiftTab();
    await answer(0, taken('acceptEdits'));
    await shiftTab(); // the chip still shows Manual: it asks for Accept edits again
    expect(held).toHaveLength(2);
    mode(A, 'acceptEdits');
    await waitFor(() => expect(said(), 'the first press, answered, is not superseded').toBe('Permission mode: Accept edits'));
    const first = region().firstChild;
    await answer(1, taken('acceptEdits'));
    await waitFor(() => expect(region().firstChild).not.toBe(first));
    expect(said()).toBe('Permission mode: Accept edits');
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

  // Decision Log 10 (vii), as amended: presses answered with one mode before the chip shows it are one change heard once
  it('two presses answered with the same mode before the chip shows it are said once', async () => {
    mode(A, 'default');
    mount([{ index: 0, id: A }]);
    const written: Node[] = [];
    const observer = new MutationObserver((records) => records.forEach((record) => written.push(...record.addedNodes)));
    observer.observe(region(), { childList: true, subtree: true });
    try {
      await shiftTab();
      await answer(0, taken('acceptEdits'));
      await shiftTab(); // the chip still shows Manual: Accept edits asked again
      await answer(1, taken('acceptEdits'));
      expect(said(), 'both answered, the chip not yet').toBe('');
      mode(A, 'acceptEdits');
      await waitFor(() => expect(said()).toBe('Permission mode: Accept edits'));
      mode(A, 'acceptEdits'); // a render more: nothing is left waiting to be said
      await act(async () => {});
      expect(written.filter((node) => node.nodeName === 'SPAN'), 'one sentence').toHaveLength(1);
    } finally {
      observer.disconnect();
    }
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
